/**
 * Core PDF operations built on pdf-lib.
 * Everything here is pure (bytes in -> bytes out) and has no browser
 * dependencies, so it can be unit-tested with plain Node.
 */
// fontkit's Indic (Tamil) shaper needs the regenerator runtime as a global
import regeneratorRuntime from 'regenerator-runtime/runtime.js'
import fontkit from '@pdf-lib/fontkit'
import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
} from 'pdf-lib'
import { LOCKED_MESSAGE, PasswordError, unlockPdf } from './pdfCrypt.ts'

;(globalThis as { regeneratorRuntime?: unknown }).regeneratorRuntime ??= regeneratorRuntime

export type Bytes = Uint8Array

/**
 * Open a PDF with pdf-lib. Files that only have print/copy restrictions (no opening password) are
 * decrypted on the fly; files that need a password get a clear message pointing to Unlock PDF.
 * (pdf-lib on its own would copy their still-encrypted pages and give blank or broken output.)
 */
export async function loadPdf(bytes: Bytes, opts: { updateMetadata?: boolean } = {}): Promise<PDFDocument> {
  const doc = await PDFDocument.load(bytes, { ...opts, ignoreEncryption: true })
  if (!doc.isEncrypted) return doc
  try {
    const plain = await unlockPdf(bytes)
    return await PDFDocument.load(plain.bytes, opts)
  } catch (e) {
    if (e instanceof PasswordError) throw new Error(LOCKED_MESSAGE)
    throw e
  }
}

const load = (bytes: Bytes) => loadPdf(bytes)

export async function getPageCount(bytes: Bytes): Promise<number> {
  return (await load(bytes)).getPageCount()
}

/** Merge several PDFs (in the given order) into one. */
export async function mergePdfs(files: Bytes[]): Promise<Bytes> {
  if (files.length < 2) throw new Error('Select at least 2 PDF files to merge.')
  const out = await PDFDocument.create()
  for (const f of files) {
    const src = await load(f)
    const pages = await out.copyPages(src, src.getPageIndices())
    pages.forEach((p) => out.addPage(p))
  }
  return out.save()
}

/**
 * Parse a range string like "1-3, 5, 8-10" into groups of 0-based page indices.
 * Each comma-separated part becomes one group (one output file).
 */
export function parseRanges(input: string, pageCount: number): number[][] {
  const parts = input.split(',').map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0) throw new Error('Enter page numbers, e.g. 1-3, 5')
  return parts.map((part) => {
    const m = part.match(/^(\d+)\s*(?:-\s*(\d+))?$/)
    if (!m) throw new Error(`"${part}" is not a valid page range.`)
    const start = Number(m[1])
    const end = m[2] ? Number(m[2]) : start
    if (start < 1 || end > pageCount || start > end) {
      throw new Error(`"${part}" is outside 1-${pageCount}.`)
    }
    return Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i)
  })
}

/** Copy the given 0-based page indices into a new PDF. */
export async function extractPages(bytes: Bytes, indices: number[]): Promise<Bytes> {
  const src = await load(bytes)
  const out = await PDFDocument.create()
  const pages = await out.copyPages(src, indices)
  pages.forEach((p) => out.addPage(p))
  return out.save()
}

export async function splitPdf(bytes: Bytes, groups: number[][]): Promise<Bytes[]> {
  const results: Bytes[] = []
  for (const g of groups) results.push(await extractPages(bytes, g))
  return results
}

export interface PagePlan {
  /** 0-based index of the page in the source document */
  src: number
  /** extra clockwise rotation to apply: 0, 90, 180 or 270 */
  rotate: number
}

/** Re-order, rotate and drop pages. Pages not in `plan` are deleted. */
export async function organizePdf(bytes: Bytes, plan: PagePlan[]): Promise<Bytes> {
  if (plan.length === 0) throw new Error('A PDF needs at least one page.')
  const src = await load(bytes)
  const out = await PDFDocument.create()
  const pages = await out.copyPages(src, plan.map((p) => p.src))
  pages.forEach((page, i) => {
    const current = page.getRotation().angle
    page.setRotation(degrees((((current + plan[i].rotate) % 360) + 360) % 360))
    out.addPage(page)
  })
  return out.save()
}

export interface ImageInput {
  bytes: Bytes
  type: 'jpg' | 'png'
  width: number
  height: number
}

const A4: [number, number] = [595.28, 841.89]

/** Build a PDF with one image per page. */
export async function imagesToPdf(
  images: ImageInput[],
  pageSize: 'a4' | 'fit' = 'a4',
): Promise<Bytes> {
  if (images.length === 0) throw new Error('Select at least one image.')
  const out = await PDFDocument.create()
  for (const img of images) {
    const embedded = img.type === 'png' ? await out.embedPng(img.bytes) : await out.embedJpg(img.bytes)
    if (pageSize === 'fit') {
      const page = out.addPage([img.width, img.height])
      page.drawImage(embedded, { x: 0, y: 0, width: img.width, height: img.height })
    } else {
      // Portrait or landscape A4, whichever matches the image better
      const landscape = img.width > img.height
      const [pw, ph] = landscape ? [A4[1], A4[0]] : A4
      const margin = 24
      const scale = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height)
      const w = img.width * scale
      const h = img.height * scale
      const page = out.addPage([pw, ph])
      page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h })
    }
  }
  return out.save()
}

/** Build a PDF from pre-rendered JPEG page images (used by compress). */
export async function jpegPagesToPdf(
  pages: { jpeg: Bytes; widthPt: number; heightPt: number }[],
): Promise<Bytes> {
  const out = await PDFDocument.create()
  for (const p of pages) {
    const img = await out.embedJpg(p.jpeg)
    const page = out.addPage([p.widthPt, p.heightPt])
    page.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt })
  }
  return out.save()
}

/**
 * Overlays are positioned in the "display frame": the page as the user sees it
 * (after the page's own /Rotate is applied), in PDF points, origin top-left.
 */
export type Overlay =
  | {
      kind: 'text'
      page: number
      x: number
      y: number
      text: string
      size: number
      color: [number, number, number]
      /** default: sans */
      font?: FontKey
      /** shrink the text (down to 60%) if it would be wider than this, in points */
      maxWidth?: number
      /**
       * Also store the text as /ActualText, so PDF readers that support it
       * copy Tamil in the right order (கொ, not ெகா).
       */
      actualText?: boolean
    }
  | {
      kind: 'image'
      page: number
      x: number
      y: number
      w: number
      h: number
      png: Bytes
    }
  | {
      /** filled rectangle, used to cover original text when it is edited */
      kind: 'rect'
      page: number
      x: number
      y: number
      w: number
      h: number
      color: [number, number, number]
    }

export type FontKey = 'sans' | 'sansBold' | 'serif' | 'serifBold' | 'mono' | 'monoBold'

const STANDARD_FONTS: Record<FontKey, StandardFonts> = {
  sans: StandardFonts.Helvetica,
  sansBold: StandardFonts.HelveticaBold,
  serif: StandardFonts.TimesRoman,
  serifBold: StandardFonts.TimesRomanBold,
  mono: StandardFonts.Courier,
  monoBold: StandardFonts.CourierBold,
}

/** Ratio of font size from the top of a line box to the text baseline. */
export const BASELINE_RATIO = 0.85

/** Convert a display-frame point to raw PDF user space for a rotated page. */
export function displayToPdf(
  dx: number,
  dy: number,
  rotation: number,
  W: number,
  H: number,
): { x: number; y: number } {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: dy, y: dx }
    case 180:
      return { x: W - dx, y: dy }
    case 270:
      return { x: W - dy, y: H - dx }
    default:
      return { x: dx, y: H - dy }
  }
}

/** Size of a page as the user sees it (width/height swap for 90/270). */
export function displaySize(W: number, H: number, rotation: number): { w: number; h: number } {
  return rotation % 180 === 0 ? { w: W, h: H } : { w: H, h: W }
}

/** Unicode fonts for scripts the built-in PDF fonts can't draw. */
export interface ExtraFonts {
  tamil?: Bytes
  tamilBold?: Bytes
}

const isTamil = (cp: number) => (cp >= 0x0b80 && cp <= 0x0bff) || cp === 0x200c || cp === 0x200d

/** True if the text needs the Tamil font (so the caller knows to load it). */
export const needsTamilFont = (text: string) => [...text].some((ch) => isTamil(ch.codePointAt(0)!))

const UNSUPPORTED_TEXT =
  'Some characters can\'t be written yet. Use English or Tamil letters, numbers and common symbols.'

/**
 * Split text into runs that can each be drawn with one font. Tamil goes to
 * the Tamil font; everything else uses the standard font when it can.
 * Spaces, digits and punctuation stay with the run before them.
 */
export function splitByFont(text: string, stdHas: (cp: number) => boolean, tamilHas: (cp: number) => boolean) {
  const runs: { tamil: boolean; text: string }[] = []
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    let tamil: boolean | null
    if (isTamil(cp)) {
      if (!tamilHas(cp)) throw new Error(UNSUPPORTED_TEXT)
      tamil = true
    }
    else if (stdHas(cp) && tamilHas(cp)) tamil = null // works in either: keep with neighbour
    else if (stdHas(cp)) tamil = false
    else if (tamilHas(cp)) tamil = true
    else throw new Error(UNSUPPORTED_TEXT)
    const last = runs[runs.length - 1]
    if (last && (tamil === null || last.tamil === tamil)) last.text += ch
    else runs.push({ tamil: tamil ?? false, text: ch })
  }
  return runs
}

/**
 * Split text into Tamil syllables (grapheme clusters), keeping the
 * conjuncts க்ஷ and ஸ்ரீ whole so they still render as one ligature.
 * Non-Tamil text stays in word-sized pieces.
 */
export function syllables(text: string): string[] {
  const seg = new Intl.Segmenter('ta', { granularity: 'grapheme' })
  const out: string[] = []
  for (const { segment } of seg.segment(text)) {
    const prev = out[out.length - 1]
    const isTamil = /[\u0B80-\u0BFF]/.test(segment)
    if (prev !== undefined && ((prev === 'க்' && segment.startsWith('ஷ')) || (prev === 'ஸ்' && segment === 'ரீ'))) {
      out[out.length - 1] = prev + segment
    } else if (prev !== undefined && !isTamil && !/[\u0B80-\u0BFF]/.test(prev)) {
      out[out.length - 1] = prev + segment // keep Latin/digits/spaces together
    } else {
      out.push(segment)
    }
  }
  return out
}

export async function applyOverlays(bytes: Bytes, overlays: Overlay[], extra: ExtraFonts = {}): Promise<Bytes> {
  const doc = await load(bytes)
  const fonts = new Map<string, Promise<{ font: PDFFont; has: (cp: number) => boolean }>>()
  const getFont = (key: string, make: () => Promise<PDFFont>) => {
    if (!fonts.has(key)) {
      fonts.set(
        key,
        make().then((font) => {
          const set = new Set(font.getCharacterSet())
          return { font, has: (cp: number) => set.has(cp) }
        }),
      )
    }
    return fonts.get(key)!
  }
  const stdFont = (key: FontKey) => getFont(key, () => doc.embedFont(STANDARD_FONTS[key]))
  const tamilFont = (bold: boolean) => {
    const data = (bold && extra.tamilBold) || extra.tamil
    if (!data) return null
    doc.registerFontkit(fontkit)
    // subset: true records the shaped glyphs actually used (conjuncts like க்ஷ),
    // so their widths and copy/search text are correct; it also keeps files small
    return getFont(data === extra.tamil ? 'tamil' : 'tamilBold', () => doc.embedFont(data, { subset: true }))
  }

  const pages = doc.getPages()
  // Cover-up rectangles go first so they never hide new text or signatures
  const ordered = [...overlays.filter((o) => o.kind === 'rect'), ...overlays.filter((o) => o.kind !== 'rect')]
  for (const o of ordered) {
    const page = pages[o.page]
    if (!page) continue
    const rot = ((page.getRotation().angle % 360) + 360) % 360
    const box = page.getMediaBox()
    // anchor = bottom-left corner of the item as the user sees it
    const anchorY = o.kind === 'text' ? o.y + o.size * BASELINE_RATIO : o.y + o.h
    const at = (dx: number) => {
      const p = displayToPdf(dx, anchorY, rot, box.width, box.height)
      return { x: p.x + box.x, y: p.y + box.y }
    }
    if (o.kind === 'rect') {
      page.drawRectangle({ ...at(o.x), width: o.w, height: o.h, color: rgb(...o.color), rotate: degrees(rot) })
    } else if (o.kind === 'text') {
      const key = o.font ?? 'sans'
      const std = await stdFont(key)
      const tamil = await tamilFont(key.endsWith('Bold'))
      const runs = splitByFont(o.text, std.has, tamil ? tamil.has : () => false)
      let size = o.size
      if (o.maxWidth) {
        const width = runs.reduce((w, r) => w + (r.tamil ? tamil! : std).font.widthOfTextAtSize(r.text, o.size), 0)
        if (width > o.maxWidth) size = Math.max(o.size * 0.6, (o.size * o.maxWidth) / width)
      }
      // /Span /PMATn BDC ... EMC, with /PMATn << /ActualText (...) >> in the
      // page's /Properties.
      const beginActualText = (text: string) => {
        const { Resources } = page.node.normalizedEntries()
        let props = Resources.lookupMaybe(PDFName.of('Properties'), PDFDict)
        if (!props) {
          props = doc.context.obj({})
          Resources.set(PDFName.of('Properties'), props)
        }
        const key = PDFName.of(`PMAT${props.keys().length}`)
        props.set(key, doc.context.obj({ ActualText: PDFHexString.fromText(text) }))
        page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of('Span'), key]))
      }
      // Draw each same-font run after the previous one, along the line
      let dx = o.x
      for (const run of runs) {
        const { font } = run.tamil ? tamil! : std
        // With ActualText, draw syllable by syllable (a span each): readers
        // pair the logical text with its glyphs reliably only for short spans.
        const pieces = o.actualText ? syllables(run.text) : [run.text]
        for (const piece of pieces) {
          if (o.actualText) beginActualText(piece)
          try {
            page.drawText(piece, { ...at(dx), size, font, color: rgb(...o.color), rotate: degrees(rot) })
          } catch {
            throw new Error(UNSUPPORTED_TEXT)
          }
          if (o.actualText) page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent))
          dx += font.widthOfTextAtSize(piece, size)
        }
      }
    } else {
      const img = await doc.embedPng(o.png)
      page.drawImage(img, { ...at(o.x), width: o.w, height: o.h, rotate: degrees(rot) })
    }
  }
  return doc.save()
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}
