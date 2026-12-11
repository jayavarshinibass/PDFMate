/**
 * Page numbers, watermarks, removing hidden details, and filling PDF forms.
 * Pure pdf-lib (bytes in, bytes out), unit-tested in Node. Tamil text is shaped with the
 * bundled Noto Sans Tamil through fontkit, the same way Edit & Sign does it.
 */
import fontkit from '@pdf-lib/fontkit'
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFString,
  PDFTextField,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib'
import { applyOverlays, loadPdf, needsTamilFont, splitByFont, type Bytes, type ExtraFonts, type Overlay } from './pdf.ts'

const load = (bytes: Bytes) => loadPdf(bytes, { updateMetadata: false })

/** The page as the user sees it: crop box, its rotation, and display size. */
function frame(page: PDFPage) {
  const rot = ((page.getRotation().angle % 360) + 360) % 360
  const box = page.getCropBox()
  const w = rot % 180 === 0 ? box.width : box.height
  const h = rot % 180 === 0 ? box.height : box.width
  /** display point (origin top-left, y down) -> PDF user space */
  const toPdf = (dx: number, dy: number) => {
    const W = box.width
    const H = box.height
    const p =
      rot === 90 ? { x: dy, y: dx } : rot === 180 ? { x: W - dx, y: dy } : rot === 270 ? { x: W - dy, y: H - dx } : { x: dx, y: H - dy }
    return { x: p.x + box.x, y: p.y + box.y }
  }
  /** PDF user space -> display point */
  const toDisplay = (x: number, y: number) => {
    const W = box.width
    const H = box.height
    const px = x - box.x
    const py = y - box.y
    return rot === 90 ? { x: py, y: px } : rot === 180 ? { x: W - px, y: py } : rot === 270 ? { x: H - py, y: W - px } : { x: px, y: H - py }
  }
  return { rot, w, h, toPdf, toDisplay }
}

/** Fonts for a line of English and/or Tamil text: one run per font. */
async function textRuns(doc: PDFDocument, text: string, extra: ExtraFonts, bold = false) {
  const std = await doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica)
  const stdSet = new Set(std.getCharacterSet())
  let tamil: PDFFont | null = null
  const data = (bold && extra.tamilBold) || extra.tamil
  if (data && needsTamilFont(text)) {
    doc.registerFontkit(fontkit)
    tamil = await doc.embedFont(data, { subset: true })
  }
  const tamilSet = tamil ? new Set(tamil.getCharacterSet()) : new Set<number>()
  return splitByFont(text, (cp) => stdSet.has(cp), (cp) => tamilSet.has(cp)).map((r) => ({ text: r.text, font: r.tamil ? tamil! : std }))
}

const widthOf = (runs: { text: string; font: PDFFont }[], size: number) => runs.reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0)

// ---------------------------------------------------------------------------------------------
// Page numbers
// ---------------------------------------------------------------------------------------------
export type NumberPosition = 'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left'
export type NumberFormat = 'n' | 'page-n' | 'n-of-total' | 'page-n-of-total'
export interface NumberOptions {
  position: NumberPosition
  format: NumberFormat
  /** the number printed on the first numbered page */
  start?: number
  /** leave the first page (a cover) without a number */
  skipFirst?: boolean
  size?: number
}

export function numberLabel(format: NumberFormat, n: number, total: number): string {
  if (format === 'page-n') return `Page ${n}`
  if (format === 'n-of-total') return `${n} / ${total}`
  if (format === 'page-n-of-total') return `Page ${n} of ${total}`
  return String(n)
}

export async function addPageNumbers(bytes: Bytes, opts: NumberOptions): Promise<Bytes> {
  const doc = await load(bytes)
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = doc.getPages()
  const size = opts.size ?? 11
  const first = opts.skipFirst ? 1 : 0
  const start = opts.start ?? 1
  const total = start + (pages.length - first) - 1
  pages.forEach((page, i) => {
    if (i < first) return
    const f = frame(page)
    const label = numberLabel(opts.format, start + i - first, total)
    const width = font.widthOfTextAtSize(label, size)
    const margin = Math.max(18, Math.min(36, f.h * 0.045))
    const [v, hAlign] = opts.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right']
    const dx = hAlign === 'left' ? margin : hAlign === 'right' ? f.w - margin - width : (f.w - width) / 2
    const dy = v === 'top' ? margin + size * 0.75 : f.h - margin
    page.drawText(label, { ...f.toPdf(dx, dy), size, font, color: rgb(0.2, 0.2, 0.22), rotate: degrees(f.rot) })
  })
  return doc.save()
}

// ---------------------------------------------------------------------------------------------
// Watermark
// ---------------------------------------------------------------------------------------------
export interface WatermarkOptions {
  text: string
  /** font size in points */
  size: number
  /** 0..1 */
  opacity: number
  color: [number, number, number]
  /** one big mark in the middle, or repeated all over the page (harder to crop out) */
  layout: 'center' | 'tile'
  /** counter-clockwise degrees as the user sees the page: 45 = diagonal */
  angle: number
}

export async function addWatermark(bytes: Bytes, opts: WatermarkOptions, extra: ExtraFonts = {}): Promise<Bytes> {
  const text = opts.text.trim()
  if (!text) throw new Error('Type the watermark text first.')
  const doc = await load(bytes)
  const runs = await textRuns(doc, text, extra, true)
  const size = opts.size
  const width = widthOf(runs, size)
  const t = (opts.angle * Math.PI) / 180
  // along the text and "down" from it, in display coordinates (y down)
  const along = { x: Math.cos(t), y: -Math.sin(t) }
  const down = { x: Math.sin(t), y: Math.cos(t) }

  for (const page of doc.getPages()) {
    const f = frame(page)
    const drawCentredAt = (cx: number, cy: number) => {
      // start so that the text is centred on (cx, cy), baseline a bit below the middle
      let x = cx - (width / 2) * along.x + size * 0.35 * down.x
      let y = cy - (width / 2) * along.y + size * 0.35 * down.y
      for (const r of runs) {
        page.drawText(r.text, {
          ...f.toPdf(x, y),
          size,
          font: r.font,
          color: rgb(...opts.color),
          opacity: opts.opacity,
          rotate: degrees(f.rot + opts.angle),
        })
        const adv = r.font.widthOfTextAtSize(r.text, size)
        x += adv * along.x
        y += adv * along.y
      }
    }
    if (opts.layout === 'center') {
      drawCentredAt(f.w / 2, f.h / 2)
      continue
    }
    // tile: a rotated grid that covers the whole page
    const stepA = width + size * 2.5
    const stepD = size * 4.5
    const reach = Math.hypot(f.w, f.h) / 2 + width
    const ni = Math.ceil(reach / stepA) + 1
    const nj = Math.ceil(reach / stepD) + 1
    for (let j = -nj; j <= nj; j++) {
      for (let i = -ni; i <= ni; i++) {
        const offset = j % 2 ? stepA / 2 : 0 // brick pattern
        const cx = f.w / 2 + (i * stepA + offset) * along.x + j * stepD * down.x
        const cy = f.h / 2 + (i * stepA + offset) * along.y + j * stepD * down.y
        if (cx < -width / 2 || cx > f.w + width / 2 || cy < -width / 2 || cy > f.h + width / 2) continue
        drawCentredAt(cx, cy)
      }
    }
  }
  return doc.save()
}

// ---------------------------------------------------------------------------------------------
// Hidden details (metadata) and clean-up
// ---------------------------------------------------------------------------------------------
export interface HiddenDetails {
  /** label -> value, only the ones present */
  info: { label: string; value: string }[]
  xmp: boolean
  attachments: number
  scripts: boolean
  comments: number
  pages: number
}

const INFO_LABELS: Record<string, string> = {
  Title: 'Title',
  Author: 'Author',
  Subject: 'Subject',
  Keywords: 'Keywords',
  Creator: 'Made with',
  Producer: 'PDF made by',
  CreationDate: 'Created',
  ModDate: 'Last changed',
}

/** "D:20240312101500+05'30'" -> "12 Mar 2024, 10:15" */
export function pdfDateText(s: string): string {
  const m = /D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s)
  if (!m) return s
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const [, y, mo = '01', d = '01', h, mi] = m
  const date = `${Number(d)} ${months[Number(mo) - 1] ?? mo} ${y}`
  return h ? `${date}, ${h}:${mi ?? '00'}` : date
}

const textOf = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : '')

function embeddedFileCount(doc: PDFDocument): number {
  const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)
  const tree = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict)
  if (!tree) return 0
  let count = 0
  const walk = (node: PDFDict, depth: number) => {
    if (depth > 20) return
    const leaf = node.lookupMaybe(PDFName.of('Names'), PDFArray)
    if (leaf) count += Math.floor(leaf.size() / 2)
    const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray)
    kids?.asArray().forEach((k) => {
      const kid = doc.context.lookup(k)
      if (kid instanceof PDFDict) walk(kid, depth + 1)
    })
  }
  walk(tree, 0)
  return count
}

const COMMENT_TYPES = new Set(['Text', 'FreeText', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Ink', 'Square', 'Circle', 'Line', 'Polygon', 'PolyLine', 'Stamp', 'Caret', 'FileAttachment', 'Sound', 'Popup'])
function annotsOf(doc: PDFDocument, page: PDFPage) {
  const arr = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
  return (arr?.asArray() ?? []).map((ref) => {
    const d = doc.context.lookup(ref)
    const sub = d instanceof PDFDict ? d.lookup(PDFName.of('Subtype')) : undefined
    return { ref, subtype: sub instanceof PDFName ? sub.decodeText() : '' }
  })
}

export async function inspectPdf(bytes: Bytes): Promise<HiddenDetails> {
  const doc = await load(bytes)
  const info: HiddenDetails['info'] = []
  const infoDict = doc.context.trailerInfo.Info ? doc.context.lookup(doc.context.trailerInfo.Info) : undefined
  if (infoDict instanceof PDFDict) {
    for (const [k, v] of infoDict.entries()) {
      const key = k.decodeText()
      const raw = textOf(v instanceof PDFRef ? doc.context.lookup(v) : v).trim()
      if (!raw) continue
      const value = key.endsWith('Date') ? pdfDateText(raw) : raw
      info.push({ label: INFO_LABELS[key] ?? key, value })
    }
  }
  const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)
  const scripts =
    !!names?.get(PDFName.of('JavaScript')) ||
    !!doc.catalog.get(PDFName.of('AA')) ||
    (() => {
      const oa = doc.catalog.lookup(PDFName.of('OpenAction'))
      return oa instanceof PDFDict && oa.lookup(PDFName.of('S')) === PDFName.of('JavaScript')
    })()
  let comments = 0
  for (const page of doc.getPages()) comments += annotsOf(doc, page).filter((a) => COMMENT_TYPES.has(a.subtype)).length
  return {
    info,
    xmp: !!doc.catalog.get(PDFName.of('Metadata')),
    attachments: embeddedFileCount(doc),
    scripts,
    comments,
    pages: doc.getPageCount(),
  }
}

/** Remove author/software/dates, XMP, attachments, scripts (and comments if asked). Pages are kept as they are. */
export async function cleanPdf(bytes: Bytes, opts: { comments?: boolean } = {}): Promise<Bytes> {
  const doc = await load(bytes)
  const ctx = doc.context
  if (ctx.trailerInfo.Info) {
    if (ctx.trailerInfo.Info instanceof PDFRef) ctx.delete(ctx.trailerInfo.Info)
    ctx.trailerInfo.Info = undefined
  }
  const cat = doc.catalog
  for (const k of ['Metadata', 'PieceInfo', 'AA', 'SpiderInfo']) cat.delete(PDFName.of(k))
  const oa = cat.lookup(PDFName.of('OpenAction'))
  if (oa instanceof PDFDict && oa.lookup(PDFName.of('S')) === PDFName.of('JavaScript')) cat.delete(PDFName.of('OpenAction'))
  const names = cat.lookupMaybe(PDFName.of('Names'), PDFDict)
  names?.delete(PDFName.of('EmbeddedFiles'))
  names?.delete(PDFName.of('JavaScript'))
  for (const page of doc.getPages()) {
    for (const k of ['Metadata', 'PieceInfo', 'AA']) page.node.delete(PDFName.of(k))
    const annots = annotsOf(doc, page)
    const keep = annots.filter((a) => a.subtype !== 'FileAttachment' && !(opts.comments && COMMENT_TYPES.has(a.subtype)))
    if (keep.length !== annots.length) {
      if (keep.length) page.node.set(PDFName.of('Annots'), ctx.obj(keep.map((a) => a.ref)))
      else page.node.delete(PDFName.of('Annots'))
    }
  }
  return doc.save()
}

// ---------------------------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------------------------
export interface FieldBox {
  page: number
  /** display frame of that page, points, origin top-left */
  x: number
  y: number
  w: number
  h: number
}
export interface FormField {
  name: string
  label: string
  kind: 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list'
  value: string | boolean
  options?: string[]
  multiline?: boolean
  maxLength?: number
  readOnly: boolean
  boxes: FieldBox[]
}

/** "applicant_name_1" -> "Applicant name 1" */
function prettyName(name: string) {
  const last = name.split('.').pop() ?? name
  const s = last.replace(/\[\d+\]$/, '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : name
}

export async function readForm(bytes: Bytes): Promise<{ fields: FormField[]; pageSizes: { w: number; h: number }[]; hadXfa: boolean }> {
  const doc = await load(bytes)
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
  const hadXfa = !!acro?.get(PDFName.of('XFA'))
  const pages = doc.getPages()
  const frames = pages.map(frame)
  // which page each widget sits on
  const widgetPage = new Map<PDFDict, number>()
  pages.forEach((page, i) => {
    const arr = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
    arr?.asArray().forEach((r) => {
      const d = doc.context.lookup(r)
      if (d instanceof PDFDict) widgetPage.set(d, i)
    })
  })
  const fields: FormField[] = []
  for (const field of doc.getForm().getFields()) {
    let kind: FormField['kind']
    let value: string | boolean = ''
    let options: string[] | undefined
    let multiline: boolean | undefined
    let maxLength: number | undefined
    if (field instanceof PDFTextField) {
      kind = 'text'
      value = field.getText() ?? ''
      multiline = field.isMultiline()
      maxLength = field.getMaxLength()
    } else if (field instanceof PDFCheckBox) {
      kind = 'checkbox'
      value = field.isChecked()
    } else if (field instanceof PDFRadioGroup) {
      kind = 'radio'
      value = field.getSelected() ?? ''
      options = field.getOptions()
    } else if (field instanceof PDFDropdown) {
      kind = 'dropdown'
      value = field.getSelected()[0] ?? ''
      options = field.getOptions()
    } else if (field instanceof PDFOptionList) {
      kind = 'list'
      value = field.getSelected()[0] ?? ''
      options = field.getOptions()
    } else continue // buttons and signatures are not filled here
    const tu = field.acroField.dict.lookup(PDFName.of('TU'))
    const boxes: FieldBox[] = []
    for (const w of field.acroField.getWidgets()) {
      const page = widgetPage.get(w.dict)
      if (page === undefined) continue
      const r = w.getRectangle()
      const a = frames[page].toDisplay(r.x, r.y)
      const b = frames[page].toDisplay(r.x + r.width, r.y + r.height)
      boxes.push({ page, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })
    }
    fields.push({ name: field.getName(), label: textOf(tu).trim() || prettyName(field.getName()), kind, value, options, multiline, maxLength, readOnly: field.isReadOnly(), boxes })
  }
  // reading order: page, then top to bottom, then left to right
  const key = (f: FormField) => (f.boxes[0] ? f.boxes[0].page * 1e6 + Math.round(f.boxes[0].y) * 1e3 + f.boxes[0].x : 9e9)
  fields.sort((a, b) => key(a) - key(b))
  return { fields, pageSizes: frames.map((f) => ({ w: f.w, h: f.h })), hadXfa }
}

/**
 * Fill a form. Text that needs Tamil can't use the form's own (Latin) font, so those boxes
 * are printed onto the page with our shaped Tamil font instead (they stop being editable).
 */
export async function fillForm(bytes: Bytes, values: Record<string, string | boolean>, opts: { flatten?: boolean } = {}, extra: ExtraFonts = {}): Promise<Bytes> {
  const doc = await load(bytes)
  const form = doc.getForm()
  const { fields } = await readForm(bytes)
  const byName = new Map(fields.map((f) => [f.name, f]))
  const printed: Overlay[] = []
  for (const [name, value] of Object.entries(values)) {
    const info = byName.get(name)
    if (!info || info.readOnly) continue
    const field = form.getField(name)
    if (field instanceof PDFTextField && typeof value === 'string') {
      const text = info.maxLength ? value.slice(0, info.maxLength) : value
      if (needsTamilFont(text)) {
        // print it onto the page in the box, then drop the box
        for (const b of info.boxes) {
          const size = Math.max(6, Math.min(12, b.h * 0.62))
          printed.push({ kind: 'text', page: b.page, x: b.x + 2, y: b.y + (b.h - size) / 2, text, size, color: [0, 0, 0], maxWidth: b.w - 4, actualText: true })
        }
        form.removeField(field)
      } else field.setText(text)
    } else if (field instanceof PDFCheckBox) {
      if (value === true) field.check()
      else field.uncheck()
    } else if ((field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList) && typeof value === 'string') {
      if (value) field.select(value)
      else field.clear()
    }
  }
  if (printed.length) {
    // pdf-lib's removeField can leave the removed box listed on its page: drop dangling entries
    for (const page of doc.getPages()) {
      const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
      if (!annots) continue
      const alive = annots.asArray().filter((r) => !(r instanceof PDFRef) || doc.context.lookup(r) !== undefined)
      if (alive.length !== annots.size()) page.node.set(PDFName.of('Annots'), doc.context.obj(alive))
    }
  }
  form.updateFieldAppearances(await doc.embedFont(StandardFonts.Helvetica))
  if (opts.flatten) form.flatten()
  const saved = await doc.save({ updateFieldAppearances: false })
  return printed.length ? applyOverlays(saved, printed, extra) : saved
}
