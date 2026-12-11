/**
 * Word (.docx) reader: turns WordprocessingML into layout blocks for flow.ts.
 * Covers what most everyday documents use: paragraphs and headings with their
 * styles, bold/italic/underline/colour/size, alignment, indents and spacing,
 * bullet and numbered lists, tables (with merged cells and shading), pictures,
 * text boxes, page breaks and the page size/margins.
 * Not covered: headers/footers, footnotes, charts, SmartArt, WordArt, EMF/WMF pictures.
 */
import { attr, descendants, elements, kid, kids, local, path, textOf, rid, type XmlEl } from './xml.ts'
import { readXml, rels, unzip, type ZipFiles } from './zip.ts'
import { hexColor, imageSize, type Block, type Cell, type Family, type ImageData, type PageSetup, type Para, type RGB, type Run, type RunStyle } from './flow.ts'
import type { Bytes } from './pdf.ts'

const twip = (v: string | undefined, d = 0) => (v === undefined || v === '' ? d : parseFloat(v) / 20)
const EMU = 12700

const HIGHLIGHT: Record<string, RGB> = {
  yellow: [1, 1, 0],
  green: [0, 1, 0],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
  blue: [0, 0, 1],
  red: [1, 0, 0],
  darkBlue: [0, 0, 0.55],
  darkCyan: [0, 0.55, 0.55],
  darkGreen: [0, 0.5, 0],
  darkMagenta: [0.55, 0, 0.55],
  darkRed: [0.55, 0, 0],
  darkYellow: [0.5, 0.5, 0],
  lightGray: [0.83, 0.83, 0.83],
  darkGray: [0.5, 0.5, 0.5],
  black: [0, 0, 0],
}

export function familyOf(font: string | undefined): Family | undefined {
  if (!font) return undefined
  const f = font.toLowerCase()
  if (/courier|consolas|mono|menlo|lucida console/.test(f)) return 'mono'
  if (/times|cambria|georgia|garamond|book antiqua|palatino|serif|minion|baskerville/.test(f) && !/sans/.test(f)) return 'serif'
  return 'sans'
}

const on = (el: XmlEl | undefined) => {
  if (!el) return undefined
  const v = attr(el, 'val')
  return v === undefined || !['0', 'false', 'off', 'none'].includes(v)
}

/** Run properties as a partial style (only what is set). */
interface RProps extends Partial<RunStyle> {
  caps?: boolean
  hidden?: boolean
  vert?: 'super' | 'sub'
  font?: string
}

function readRPr(rPr: XmlEl | undefined, theme: Record<string, string>): RProps {
  const p: RProps = {}
  if (!rPr) return p
  const b = on(kid(rPr, 'b'))
  if (b !== undefined) p.bold = b
  const i = on(kid(rPr, 'i'))
  if (i !== undefined) p.italic = i
  const u = kid(rPr, 'u')
  if (u) p.underline = attr(u, 'val') !== 'none'
  const s = on(kid(rPr, 'strike')) || on(kid(rPr, 'dstrike'))
  if (s !== undefined) p.strike = s
  const sz = attr(kid(rPr, 'sz'), 'val')
  if (sz) p.size = parseFloat(sz) / 2
  const color = kid(rPr, 'color')
  if (color) {
    const c = hexColor(attr(color, 'val'))
    if (c) p.color = c
  }
  const hl = attr(kid(rPr, 'highlight'), 'val')
  if (hl && HIGHLIGHT[hl]) p.highlight = HIGHLIGHT[hl]
  const shd = hexColor(attr(kid(rPr, 'shd'), 'fill'))
  if (shd && !p.highlight) p.highlight = shd
  const caps = on(kid(rPr, 'caps'))
  if (caps !== undefined) p.caps = caps
  const hidden = on(kid(rPr, 'vanish'))
  if (hidden !== undefined) p.hidden = hidden
  const va = attr(kid(rPr, 'vertAlign'), 'val')
  if (va === 'superscript') p.vert = 'super'
  else if (va === 'subscript') p.vert = 'sub'
  const fonts = kid(rPr, 'rFonts')
  if (fonts) {
    const f = attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi')
    const th = attr(fonts, 'asciiTheme') ?? attr(fonts, 'hAnsiTheme')
    p.font = f ?? (th ? theme[th.startsWith('major') ? 'major' : 'minor'] : undefined)
  }
  return p
}

interface PProps {
  align?: Para['align']
  indentLeft?: number
  indentRight?: number
  firstLine?: number
  spaceBefore?: number
  spaceAfter?: number
  line?: { value: number; rule: 'auto' | 'exact' | 'atLeast' }
  pageBreakBefore?: boolean
  shade?: RGB
  numId?: string
  ilvl?: number
  contextual?: boolean
}

function readPPr(pPr: XmlEl | undefined): PProps {
  const p: PProps = {}
  if (!pPr) return p
  const jc = attr(kid(pPr, 'jc'), 'val')
  if (jc) p.align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' || jc === 'distribute' ? 'justify' : 'left'
  const ind = kid(pPr, 'ind')
  if (ind) {
    const l = attr(ind, 'left') ?? attr(ind, 'start')
    const r = attr(ind, 'right') ?? attr(ind, 'end')
    if (l !== undefined) p.indentLeft = twip(l)
    if (r !== undefined) p.indentRight = twip(r)
    if (attr(ind, 'hanging') !== undefined) p.firstLine = -twip(attr(ind, 'hanging'))
    else if (attr(ind, 'firstLine') !== undefined) p.firstLine = twip(attr(ind, 'firstLine'))
  }
  const sp = kid(pPr, 'spacing')
  if (sp) {
    if (attr(sp, 'before') !== undefined && attr(sp, 'beforeAutospacing') !== '1') p.spaceBefore = twip(attr(sp, 'before'))
    if (attr(sp, 'after') !== undefined && attr(sp, 'afterAutospacing') !== '1') p.spaceAfter = twip(attr(sp, 'after'))
    if (attr(sp, 'beforeAutospacing') === '1') p.spaceBefore = 14
    if (attr(sp, 'afterAutospacing') === '1') p.spaceAfter = 14
    const line = attr(sp, 'line')
    if (line) {
      const rule = (attr(sp, 'lineRule') ?? 'auto') as 'auto' | 'exact' | 'atLeast'
      p.line = { value: parseFloat(line), rule }
    }
  }
  const pb = on(kid(pPr, 'pageBreakBefore'))
  if (pb !== undefined) p.pageBreakBefore = pb
  const shd = hexColor(attr(kid(pPr, 'shd'), 'fill'))
  if (shd) p.shade = shd
  const numPr = kid(pPr, 'numPr')
  if (numPr) {
    const id = attr(kid(numPr, 'numId'), 'val')
    if (id !== undefined) p.numId = id
    const lvl = attr(kid(numPr, 'ilvl'), 'val')
    if (lvl !== undefined) p.ilvl = parseInt(lvl, 10)
  }
  const ctx = on(kid(pPr, 'contextualSpacing'))
  if (ctx !== undefined) p.contextual = ctx
  return p
}

interface Style {
  type: string
  basedOn?: string
  r: RProps
  p: PProps
  tableBorders?: boolean
  cellMar?: XmlEl
}

interface Level {
  fmt: string
  text: string
  start: number
  p: PProps
  r: RProps
}

interface Ctx {
  files: ZipFiles
  rels: ReturnType<typeof rels>
  styles: Map<string, Style>
  defaultR: RProps
  defaultP: PProps
  defaultParaStyle?: string
  numbering: Map<string, { abs: string; overrides: Map<number, number> }>
  abstract: Map<string, Map<number, Level>>
  counters: Map<string, number[]>
  theme: Record<string, string>
  images: Map<string, ImageData | null>
  skipped: Set<string>
  /** Paragraph properties of the table style around the cell being read. */
  tableP?: PProps
}

function styleChain(ctx: Ctx, id: string | undefined): Style[] {
  const out: Style[] = []
  const seen = new Set<string>()
  while (id && !seen.has(id)) {
    seen.add(id)
    const s = ctx.styles.get(id)
    if (!s) break
    out.unshift(s)
    id = s.basedOn
  }
  return out
}

function toStyle(r: RProps): RunStyle {
  let size = r.size ?? 11
  if (r.vert) size *= 0.65
  return {
    size,
    bold: r.bold,
    italic: r.italic,
    underline: r.underline,
    strike: r.strike,
    color: r.color,
    highlight: r.highlight,
    family: familyOf(r.font),
  }
}

function roman(n: number): string {
  const map: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
  let s = ''
  for (const [v, r] of map)
    while (n >= v) {
      s += r
      n -= v
    }
  return s
}

function letters(n: number): string {
  let s = ''
  while (n > 0) {
    n--
    s = String.fromCharCode(97 + (n % 26)) + s
    n = Math.floor(n / 26)
  }
  return s
}

export function formatNumber(n: number, fmt: string): string {
  switch (fmt) {
    case 'decimal':
      return String(n)
    case 'decimalZero':
      return n < 10 ? `0${n}` : String(n)
    case 'lowerLetter':
      return letters(n)
    case 'upperLetter':
      return letters(n).toUpperCase()
    case 'lowerRoman':
      return roman(n)
    case 'upperRoman':
      return roman(n).toUpperCase()
    case 'none':
      return ''
    default:
      return String(n)
  }
}

/** Bullet glyphs from Symbol/Wingdings fonts -> plain characters. */
function bulletChar(text: string): string {
  if (!text) return '•'
  const cp = text.codePointAt(0)!
  if (cp >= 0xf000 && cp <= 0xf0ff) {
    const low = cp - 0xf000
    if (low === 0x6f || low === 0x71) return 'o'
    if (low === 0xa7 || low === 0x6e) return '▪'
    if (low === 0xd8 || low === 0xe0) return '>'
    if (low === 0xfc) return '✓'
    return '•'
  }
  if (text === '§' || text === '▪' || text === '■') return '▪'
  return text
}

function listLabel(ctx: Ctx, numId: string, ilvl: number): { text: string; level: Level } | null {
  const num = ctx.numbering.get(numId)
  if (!num || numId === '0') return null
  const levels = ctx.abstract.get(num.abs)
  const level = levels?.get(ilvl)
  if (!level) return null
  let counts = ctx.counters.get(numId)
  if (!counts) {
    counts = []
    ctx.counters.set(numId, counts)
  }
  for (let l = 0; l <= ilvl; l++) {
    if (counts[l] === undefined) counts[l] = (num.overrides.get(l) ?? levels?.get(l)?.start ?? 1) - (l === ilvl ? 1 : 0)
  }
  counts[ilvl]++
  counts.length = ilvl + 1 // deeper levels restart
  if (level.fmt === 'bullet') return { text: bulletChar(level.text), level }
  const text = level.text.replace(/%(\d)/g, (_, d: string) => {
    const l = parseInt(d, 10) - 1
    const lv = levels?.get(l)
    return formatNumber(counts![l] ?? lv?.start ?? 1, l === ilvl ? level.fmt : lv?.fmt ?? 'decimal')
  })
  return { text, level }
}

function imageFromRel(ctx: Ctx, rid: string | undefined): ImageData | null {
  if (!rid) return null
  if (ctx.images.has(rid)) return ctx.images.get(rid)!
  const rel = ctx.rels.get(rid)
  let img: ImageData | null = null
  if (rel && !rel.external) {
    const bytes = ctx.files[rel.path]
    const info = bytes ? imageSize(bytes) : null
    if (bytes && info) img = { bytes, type: info.type, width: info.w * 0.75, height: info.h * 0.75 }
    else if (bytes) ctx.skipped.add(`pictures in ${rel.path.split('.').pop()?.toUpperCase()} format`)
  }
  ctx.images.set(rid, img)
  return img
}

/** Runs of one paragraph (and any text boxes found inside, returned separately). */
function readRuns(ctx: Ctx, p: XmlEl, base: RProps, out: Run[], boxes: XmlEl[], breaks: { page: boolean }) {
  for (const el of elements(p)) {
    const n = local(el.name)
    if (n === 'r') {
      const rPr = kid(el, 'rPr')
      const charStyle = attr(kid(rPr, 'rStyle'), 'val')
      const chain = styleChain(ctx, charStyle).map((s) => s.r)
      const props: RProps = Object.assign({}, base, ...chain, readRPr(rPr, ctx.theme))
      if (props.hidden) continue
      const style = toStyle(props)
      const push = (text: string) => {
        if (props.caps) text = text.toUpperCase()
        const last = out[out.length - 1]
        if (last && 'text' in last && last.style === style) last.text += text
        else out.push({ text, style })
      }
      for (const c of elements(el)) {
        const cn = local(c.name)
        if (cn === 't') push(textOf(c))
        else if (cn === 'tab' || cn === 'ptab') push('\t')
        else if (cn === 'br') {
          if (attr(c, 'type') === 'page') breaks.page = true
          else push('\n')
        } else if (cn === 'cr') push('\n')
        else if (cn === 'noBreakHyphen') push('-')
        else if (cn === 'sym') {
          const ch = attr(c, 'char')
          if (ch) push(bulletChar(String.fromCodePoint(parseInt(ch, 16) < 0xf000 ? parseInt(ch, 16) + 0xf000 : parseInt(ch, 16))))
        } else if (cn === 'drawing' || cn === 'pict' || cn === 'object') {
          for (const box of descendants(c, 'txbxContent')) boxes.push(box)
          const blip = descendants(c, 'blip')[0]
          const vimg = descendants(c, 'imagedata')[0]
          const img = imageFromRel(ctx, blip ? rid(blip, 'embed') : vimg ? rid(vimg, 'id') : undefined)
          if (img) {
            const ext = descendants(c, 'extent')[0]
            let w = img.width
            let h = img.height
            if (ext && attr(ext, 'cx')) {
              w = parseFloat(attr(ext, 'cx')!) / EMU
              h = parseFloat(attr(ext, 'cy')!) / EMU
            }
            out.push({ image: img, width: w, height: h })
          } else if (descendants(c, 'chart').length) ctx.skipped.add('charts')
        } else if (cn === 'AlternateContent') {
          const choice = kid(c, 'Choice') ?? kid(c, 'Fallback')
          if (choice) readRuns(ctx, { ...el, children: [{ name: 'w:r', attrs: {}, children: [...(rPr ? [rPr] : []), ...choice.children] }] }, base, out, boxes, breaks)
        }
      }
    } else if (['hyperlink', 'ins', 'smartTag', 'fldSimple', 'customXml', 'bdo', 'dir'].includes(n)) {
      readRuns(ctx, el, base, out, boxes, breaks)
    } else if (n === 'sdt') {
      const content = kid(el, 'sdtContent')
      if (content) readRuns(ctx, content, base, out, boxes, breaks)
    } else if (n === 'AlternateContent') {
      const choice = kid(el, 'Choice') ?? kid(el, 'Fallback')
      if (choice) readRuns(ctx, choice, base, out, boxes, breaks)
    }
    // w:del, w:moveFrom, bookmarks, proofErr: ignored
  }
}

function readParagraph(ctx: Ctx, p: XmlEl, prevStyle: { id?: string; para?: Para }): Block[] {
  const pPr = kid(p, 'pPr')
  const styleId = attr(kid(pPr, 'pStyle'), 'val') ?? ctx.defaultParaStyle
  const chain = styleChain(ctx, styleId)
  // Inside a table, the table style's paragraph settings sit above the document defaults. For
  // paragraphs in the default (Normal) style they also win over Normal, as Word does: that is why
  // "Table Grid" cells have no space after even though Normal has.
  const tp = ctx.tableP ?? {}
  const isDefault = styleId === ctx.defaultParaStyle
  const pp: PProps = isDefault
    ? Object.assign({}, ctx.defaultP, ...chain.map((s) => s.p), tp, readPPr(pPr))
    : Object.assign({}, ctx.defaultP, tp, ...chain.map((s) => s.p), readPPr(pPr))
  const baseR: RProps = Object.assign({}, ctx.defaultR, ...chain.map((s) => s.r))
  const runs: Run[] = []
  const boxes: XmlEl[] = []
  const breaks = { page: false }
  readRuns(ctx, p, baseR, runs, boxes, breaks)

  const markR: RProps = Object.assign({}, baseR, readRPr(kid(pPr, 'rPr'), ctx.theme))
  const size = toStyle(markR).size
  if (!runs.some((r) => 'text' in r)) runs.unshift({ text: '', style: toStyle(markR) })

  // headings: Word's built-in heading styles get bold if the style didn't say otherwise
  let lineHeight = 1.15
  if (pp.line) {
    if (pp.line.rule === 'auto') lineHeight = Math.max(0.8, (pp.line.value / 240) * 1.15)
    else {
      const pt = pp.line.value / 20
      lineHeight = pp.line.rule === 'exact' ? Math.max(0.6, pt / size) : Math.max(1.15, pt / size)
    }
  }
  const para: Para = {
    kind: 'para',
    runs,
    align: pp.align,
    indentLeft: pp.indentLeft,
    indentRight: pp.indentRight,
    firstLine: pp.firstLine,
    spaceBefore: pp.spaceBefore ?? 0,
    spaceAfter: pp.spaceAfter ?? 0,
    lineHeight,
    pageBreakBefore: pp.pageBreakBefore,
    shade: pp.shade,
  }
  if (pp.numId) {
    const label = listLabel(ctx, pp.numId, pp.ilvl ?? 0)
    if (label && label.text) {
      const lvp = label.level.p
      if (readPPr(pPr).indentLeft === undefined && lvp.indentLeft !== undefined) para.indentLeft = lvp.indentLeft
      if (readPPr(pPr).firstLine === undefined && lvp.firstLine !== undefined) para.firstLine = lvp.firstLine
      if ((para.firstLine ?? 0) >= 0 && !para.indentLeft) {
        para.indentLeft = 18 * ((pp.ilvl ?? 0) + 1)
        para.firstLine = -18
      }
      const bStyle = toStyle(Object.assign({}, markR, label.level.r))
      para.bullet = { text: label.text, style: { ...bStyle, underline: false } }
    }
  }
  // contextual spacing: no gap between paragraphs of the same style
  if (pp.contextual && prevStyle.id === styleId && prevStyle.para) {
    prevStyle.para.spaceAfter = 0
    para.spaceBefore = 0
  }
  prevStyle.id = styleId
  prevStyle.para = para

  const out: Block[] = [para]
  if (breaks.page) out.push({ kind: 'pagebreak' })
  for (const box of boxes) out.push(...readBody(ctx, box))
  return out
}

function tableHasBorders(ctx: Ctx, tblPr: XmlEl | undefined): boolean {
  const b = kid(tblPr, 'tblBorders')
  if (b) return elements(b).some((e) => !['none', 'nil'].includes(attr(e, 'val') ?? 'none'))
  const sid = attr(kid(tblPr, 'tblStyle'), 'val')
  for (const s of styleChain(ctx, sid)) if (s.tableBorders !== undefined) return s.tableBorders
  return false
}

function readTable(ctx: Ctx, tbl: XmlEl): Block[] {
  const tblPr = kid(tbl, 'tblPr')
  const widths = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => twip(attr(g, 'w'), 72))
  const rows: { cells: Cell[] }[] = []
  const tstyle = styleChain(ctx, attr(kid(tblPr, 'tblStyle'), 'val'))
  // cell margins: the table's own, else its style's, else Word's default (0.08" sides, none above/below)
  const mar = (side: string, alt: string, dflt: number) => {
    for (const m of [kid(tblPr, 'tblCellMar'), ...tstyle.map((s) => s.cellMar).reverse()]) {
      const el = kid(m, side) ?? kid(m, alt)
      if (el && (attr(el, 'type') ?? 'dxa') === 'dxa') return twip(attr(el, 'w'), dflt)
    }
    return dflt
  }
  const padX = (mar('left', 'start', 5.4) + mar('right', 'end', 5.4)) / 2
  const padY = (mar('top', 'top', 0) + mar('bottom', 'bottom', 0)) / 2
  const outerP = ctx.tableP
  ctx.tableP = Object.assign({}, ...tstyle.map((s) => s.p))
  for (const tr of kids(tbl, 'tr')) {
    const cells: Cell[] = []
    for (const tc of [...kids(tr, 'tc'), ...kids(tr, 'sdt').flatMap((s) => kids(kid(s, 'sdtContent'), 'tc'))]) {
      const tcPr = kid(tc, 'tcPr')
      const span = parseInt(attr(kid(tcPr, 'gridSpan'), 'val') ?? '1', 10)
      const vMerge = kid(tcPr, 'vMerge')
      const continued = vMerge && (attr(vMerge, 'val') ?? 'continue') === 'continue'
      const va = attr(kid(tcPr, 'vAlign'), 'val')
      cells.push({
        blocks: continued ? [] : readBody(ctx, tc),
        colSpan: span,
        shade: hexColor(attr(kid(tcPr, 'shd'), 'fill')),
        vAlign: va === 'center' ? 'middle' : va === 'bottom' ? 'bottom' : 'top',
      })
    }
    if (cells.length) rows.push({ cells })
  }
  ctx.tableP = outerP
  if (!rows.length) return []
  const cols = Math.max(...rows.map((r) => r.cells.reduce((n, c) => n + (c.colSpan ?? 1), 0)))
  while (widths.length < cols) widths.push(widths[widths.length - 1] ?? 72)
  const indent = twip(attr(kid(tblPr, 'tblInd'), 'w'), 0)
  return [{ kind: 'table', rows, widths, borders: tableHasBorders(ctx, tblPr), indent: Math.max(0, indent), cellPadding: padX, cellPaddingY: padY }]
}

function readBody(ctx: Ctx, body: XmlEl): Block[] {
  const out: Block[] = []
  const prev: { id?: string; para?: Para } = {}
  for (const el of elements(body)) {
    const n = local(el.name)
    if (n === 'p') out.push(...readParagraph(ctx, el, prev))
    else if (n === 'tbl') {
      out.push(...readTable(ctx, el))
      prev.id = undefined
    } else if (n === 'sdt') {
      const c = kid(el, 'sdtContent')
      if (c) out.push(...readBody(ctx, c))
    } else if (n === 'customXml' || n === 'ins') out.push(...readBody(ctx, el))
    else if (n === 'AlternateContent') {
      const choice = kid(el, 'Choice') ?? kid(el, 'Fallback')
      if (choice) out.push(...readBody(ctx, choice))
    }
  }
  return out
}

export interface DocxResult {
  blocks: Block[]
  setup: PageSetup
  /** Things in the file that could not be shown (for an honest note). */
  skipped: string[]
}

export function readDocx(bytes: Bytes): DocxResult {
  const files = unzip(bytes)
  // the main part is usually word/document.xml; follow the package rels to be sure
  const pkg = rels(files, '')
  let main = 'word/document.xml'
  for (const r of readXml(files, '_rels/.rels')?.children ?? []) {
    if (typeof r !== 'string' && r.attrs.Type?.endsWith('/officeDocument')) main = r.attrs.Target.replace(/^\//, '')
  }
  void pkg
  const doc = readXml(files, main)
  const body = path(doc ?? undefined, 'body')
  if (!doc || !body) throw new Error('This does not look like a Word document (.docx).')

  const docRels = rels(files, main)
  const ctx: Ctx = {
    files,
    rels: docRels,
    styles: new Map(),
    defaultR: { size: 10 },
    defaultP: {},
    numbering: new Map(),
    abstract: new Map(),
    counters: new Map(),
    theme: {},
    images: new Map(),
    skipped: new Set(),
  }

  // theme fonts (Calibri / Calibri Light in modern Word)
  for (const r of docRels.values()) {
    if (r.type === 'theme') {
      const th = readXml(files, r.path)
      const fs = descendants(th ?? undefined, 'fontScheme')[0]
      const major = attr(path(fs, 'majorFont', 'latin'), 'typeface')
      const minor = attr(path(fs, 'minorFont', 'latin'), 'typeface')
      if (major) ctx.theme.major = major
      if (minor) ctx.theme.minor = minor
    }
  }

  for (const r of docRels.values()) {
    if (r.type === 'styles') {
      const st = readXml(files, r.path)
      const dd = kid(st ?? undefined, 'docDefaults')
      Object.assign(ctx.defaultR, readRPr(path(dd, 'rPrDefault', 'rPr'), ctx.theme))
      Object.assign(ctx.defaultP, readPPr(path(dd, 'pPrDefault', 'pPr')))
      for (const s of kids(st ?? undefined, 'style')) {
        const id = attr(s, 'styleId')
        if (!id) continue
        const type = attr(s, 'type') ?? 'paragraph'
        const tb = kid(kid(s, 'tblPr'), 'tblBorders')
        const style: Style = {
          type,
          basedOn: attr(kid(s, 'basedOn'), 'val'),
          r: readRPr(kid(s, 'rPr'), ctx.theme),
          p: readPPr(kid(s, 'pPr')),
          tableBorders: tb ? elements(tb).some((e) => !['none', 'nil'].includes(attr(e, 'val') ?? 'none')) : undefined,
          cellMar: kid(kid(s, 'tblPr'), 'tblCellMar'),
        }
        // built-in headings without explicit bold still look bold in Word
        ctx.styles.set(id, style)
        if (type === 'paragraph' && attr(s, 'default') === '1') ctx.defaultParaStyle = id
      }
    } else if (r.type === 'numbering') {
      const nb = readXml(files, r.path)
      for (const a of kids(nb ?? undefined, 'abstractNum')) {
        const levels = new Map<number, Level>()
        for (const l of kids(a, 'lvl')) {
          levels.set(parseInt(attr(l, 'ilvl') ?? '0', 10), {
            fmt: attr(kid(l, 'numFmt'), 'val') ?? 'decimal',
            text: attr(kid(l, 'lvlText'), 'val') ?? '',
            start: parseInt(attr(kid(l, 'start'), 'val') ?? '1', 10),
            p: readPPr(kid(l, 'pPr')),
            r: readRPr(kid(l, 'rPr'), ctx.theme),
          })
        }
        ctx.abstract.set(attr(a, 'abstractNumId') ?? '', levels)
      }
      for (const n of kids(nb ?? undefined, 'num')) {
        const overrides = new Map<number, number>()
        for (const o of kids(n, 'lvlOverride')) {
          const st = attr(kid(o, 'startOverride'), 'val')
          if (st) overrides.set(parseInt(attr(o, 'ilvl') ?? '0', 10), parseInt(st, 10))
        }
        ctx.numbering.set(attr(n, 'numId') ?? '', { abs: attr(kid(n, 'abstractNumId'), 'val') ?? '', overrides })
      }
    }
  }

  const sect = kid(body, 'sectPr')
  const pgSz = kid(sect, 'pgSz')
  const pgMar = kid(sect, 'pgMar')
  const setup: PageSetup = {
    width: twip(attr(pgSz, 'w'), 595.28),
    height: twip(attr(pgSz, 'h'), 841.89),
    margin: {
      top: Math.max(18, twip(attr(pgMar, 'top'), 72)),
      right: Math.max(18, twip(attr(pgMar, 'right'), 72)),
      bottom: Math.max(18, twip(attr(pgMar, 'bottom'), 72)),
      left: Math.max(18, twip(attr(pgMar, 'left'), 72)),
    },
  }
  if (setup.width < 144 || setup.height < 144) Object.assign(setup, { width: 595.28, height: 841.89 })

  const blocks = readBody(ctx, body)
  if (descendants(body, 'footnoteReference').length) ctx.skipped.add('footnotes')
  for (const r of docRels.values()) if (r.type === 'header' || r.type === 'footer') ctx.skipped.add('headers and footers')
  return { blocks, setup, skipped: [...ctx.skipped] }
}
