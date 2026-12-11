/**
 * A small "flowing document" layout engine on top of pdf-lib.
 * Paragraphs (with mixed bold/italic/size/colour runs), bullets, tables and
 * images are wrapped into lines and poured onto pages with margins and page
 * breaks. Tamil text is drawn with the bundled Noto Sans Tamil font (shaped by
 * fontkit), everything else with the 14 standard PDF fonts.
 *
 * Pure: no DOM. Used by Word/Excel/PowerPoint/Text -> PDF.
 */
import fontkit from '@pdf-lib/fontkit'
import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib'
import type { Bytes, ExtraFonts } from './pdf.ts'
import { syllables } from './pdf.ts'

export type RGB = [number, number, number]
export type Family = 'sans' | 'serif' | 'mono'

export interface RunStyle {
  size: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: RGB
  highlight?: RGB
  family?: Family
}

export interface ImageData {
  bytes: Bytes
  type: 'png' | 'jpeg'
  /** Natural size in points. */
  width: number
  height: number
}

export type Run = { text: string; style: RunStyle } | { image: ImageData; width: number; height: number }

export interface Para {
  kind: 'para'
  runs: Run[]
  align?: 'left' | 'center' | 'right' | 'justify'
  indentLeft?: number
  indentRight?: number
  /** Extra indent for the first line (negative = hanging). */
  firstLine?: number
  spaceBefore?: number
  spaceAfter?: number
  /** Line height as a multiple of the font size (1.0 = tight). */
  lineHeight?: number
  /** Bullet or number drawn in the hanging indent. */
  bullet?: { text: string; style: RunStyle }
  pageBreakBefore?: boolean
  shade?: RGB
}

export interface Cell {
  blocks: Block[]
  colSpan?: number
  shade?: RGB
  vAlign?: 'top' | 'middle' | 'bottom'
}

export interface Table {
  kind: 'table'
  rows: { cells: Cell[] }[]
  /** Column widths in points (scaled down if wider than the page). */
  widths: number[]
  borders?: boolean
  borderColor?: RGB
  /** Left/right padding inside cells, points. */
  cellPadding?: number
  /** Top/bottom padding inside cells; defaults to cellPadding. */
  cellPaddingY?: number
  indent?: number
}

export interface ImageBlock {
  kind: 'image'
  image: ImageData
  width: number
  height: number
  align?: 'left' | 'center' | 'right'
}

export type Block = Para | Table | ImageBlock | { kind: 'pagebreak' }

export interface PageSetup {
  width: number
  height: number
  margin: { top: number; right: number; bottom: number; left: number }
}

export const A4: PageSetup = { width: 595.28, height: 841.89, margin: { top: 56, right: 56, bottom: 56, left: 56 } }

const STD: Record<Family, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
}

/** Characters the standard fonts lack that have a safe plain-text stand-in. */
const SUBSTITUTE: Record<string, string> = {
  '₹': 'Rs.',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  '​': '',
  '‑': '-',
  '−': '-',
  '←': '<-',
  '→': '->',
  '≤': '<=',
  '≥': '>=',
  '✓': 'v',
  '✔': 'v',
  '●': '•',
  '▪': '•',
  '■': '•',
  '': '•', // Symbol-font bullet used by Word
  '': '•',
  '': '>',
  '': 'v',
}

const isTamilCp = (cp: number) => (cp >= 0x0b80 && cp <= 0x0bff) || cp === 0x200c || cp === 0x200d

interface FontRef {
  font: PDFFont
  has: (cp: number) => boolean
  tamil: boolean
}

/** A measured piece of one line: same font + style. */
interface Piece {
  text: string
  font: FontRef
  style: RunStyle
  width: number
  /** Trailing spaces belong to the piece but don't count at a line end. */
  spaceWidth: number
  image?: { data: ImageData; width: number; height: number }
}

interface Line {
  pieces: Piece[]
  width: number
  ascent: number
  height: number
  indent: number
  avail: number
  last: boolean
}

export class FlowWriter {
  readonly doc: PDFDocument
  private extra: ExtraFonts
  private fonts = new Map<string, Promise<FontRef>>()
  private images = new Map<ImageData, Promise<PDFImage>>()
  private page!: PDFPage
  private y = 0
  setup: PageSetup
  /** Characters that no font could draw (replaced with "?"). */
  missing = new Set<string>()
  pageCount = 0

  constructor(doc: PDFDocument, setup: PageSetup = A4, extra: ExtraFonts = {}) {
    this.doc = doc
    this.setup = setup
    this.extra = extra
    if (extra.tamil) doc.registerFontkit(fontkit)
  }

  // ---------- fonts ----------
  private getFont(key: string, make: () => Promise<PDFFont>, tamil: boolean): Promise<FontRef> {
    if (!this.fonts.has(key)) {
      this.fonts.set(
        key,
        make().then((font) => {
          const set = new Set(font.getCharacterSet())
          return { font, has: (cp: number) => set.has(cp), tamil }
        }),
      )
    }
    return this.fonts.get(key)!
  }

  private stdFont(s: RunStyle) {
    const fam = s.family ?? 'sans'
    const idx = (s.bold ? 1 : 0) + (s.italic ? 2 : 0)
    return this.getFont(`${fam}${idx}`, () => this.doc.embedFont(STD[fam][idx]), false)
  }

  private tamilFont(bold: boolean): Promise<FontRef> | null {
    const data = (bold && this.extra.tamilBold) || this.extra.tamil
    if (!data) return null
    return this.getFont(data === this.extra.tamil ? 'tamil' : 'tamilBold', () => this.doc.embedFont(data, { subset: true }), true)
  }

  /** Split text into same-font runs, substituting characters no font has. */
  private async fontRuns(text: string, style: RunStyle): Promise<{ text: string; font: FontRef }[]> {
    const std = await this.stdFont(style)
    const tamilP = this.tamilFont(!!style.bold)
    const tamil = tamilP ? await tamilP : null
    const out: { text: string; font: FontRef }[] = []
    const push = (s: string, f: FontRef) => {
      const last = out[out.length - 1]
      if (last && last.font === f) last.text += s
      else out.push({ text: s, font: f })
    }
    for (const ch of text) {
      const cp = ch.codePointAt(0)!
      if (isTamilCp(cp) && tamil?.has(cp)) {
        push(ch, tamil)
      } else if (std.has(cp)) {
        // spaces/punctuation between Tamil words stay in the Tamil run (fewer pieces)
        const last = out[out.length - 1]
        if (last?.font === tamil && tamil && /[\s.,;:!?()'"-]/.test(ch) && tamil.has(cp)) push(ch, tamil)
        else push(ch, std)
      } else if (tamil?.has(cp)) {
        push(ch, tamil)
      } else if (SUBSTITUTE[ch] !== undefined && [...SUBSTITUTE[ch]].every((c) => std.has(c.codePointAt(0)!))) {
        if (SUBSTITUTE[ch]) push(SUBSTITUTE[ch], std)
      } else if (ch === '\t') {
        push('    ', std)
      } else if (cp < 0x20) {
        // control characters: drop
      } else {
        this.missing.add(ch)
        push('?', std)
      }
    }
    return out
  }

  // ---------- measuring ----------
  private async pieces(runs: Run[]): Promise<Piece[]> {
    const out: Piece[] = []
    for (const run of runs) {
      if ('image' in run) {
        out.push({
          text: '',
          font: await this.stdFont({ size: 10 }),
          style: { size: run.height },
          width: run.width,
          spaceWidth: 0,
          image: { data: run.image, width: run.width, height: run.height },
        })
        continue
      }
      if (!run.text) continue
      for (const fr of await this.fontRuns(run.text, run.style)) {
        // break into words, each keeping its trailing spaces
        for (const word of fr.text.match(/[^ ]+ *| +/g) ?? []) {
          const trimmed = word.replace(/ +$/, '')
          const w = fr.font.font.widthOfTextAtSize(word, run.style.size)
          const tw = trimmed ? fr.font.font.widthOfTextAtSize(trimmed, run.style.size) : 0
          out.push({ text: word, font: fr.font, style: run.style, width: w, spaceWidth: w - tw })
        }
      }
    }
    return out
  }

  /** Break a too-long word into chunks that fit (by grapheme). */
  private splitWord(p: Piece, max: number): Piece[] {
    const parts: Piece[] = []
    let cur = ''
    const graphemes = p.font.tamil ? syllables(p.text) : [...new Intl.Segmenter().segment(p.text)].map((s) => s.segment)
    for (const g of graphemes) {
      const next = cur + g
      if (cur && p.font.font.widthOfTextAtSize(next, p.style.size) > max) {
        parts.push(this.measureText(p, cur))
        cur = g
      } else cur = next
    }
    if (cur) parts.push(this.measureText(p, cur))
    return parts
  }

  private measureText(p: Piece, text: string): Piece {
    const w = p.font.font.widthOfTextAtSize(text, p.style.size)
    const t = text.replace(/ +$/, '')
    return { ...p, text, width: w, spaceWidth: w - (t ? p.font.font.widthOfTextAtSize(t, p.style.size) : 0) }
  }

  /** Lay out a paragraph into lines for a given width. */
  async lines(para: Para, width: number): Promise<Line[]> {
    const left = para.indentLeft ?? 0
    const right = para.indentRight ?? 0
    const first = para.firstLine ?? 0
    const lh = para.lineHeight ?? 1.2
    let ps = await this.pieces(para.runs)
    const defaultSize = (para.runs.find((r) => 'text' in r) as { style: RunStyle } | undefined)?.style.size ?? 11
    const lines: Line[] = []
    let cur: Piece[] = []
    let curW = 0
    const availFor = (n: number) => Math.max(20, width - left - right - (n === 0 ? first : 0))
    const finish = (last: boolean) => {
      const sizes = cur.map((p) => (p.image ? 0 : p.style.size))
      const maxSize = Math.max(defaultSize * (cur.length ? 0 : 1), ...sizes, 0) || defaultSize
      const imgH = Math.max(0, ...cur.map((p) => p.image?.height ?? 0))
      const textH = maxSize * lh
      const ascent = Math.max(imgH, maxSize * 0.8 + (textH - maxSize) / 2)
      const height = Math.max(textH, imgH + maxSize * 0.25)
      const trailing = cur.length ? cur[cur.length - 1].spaceWidth : 0
      lines.push({
        pieces: cur,
        width: curW - trailing,
        ascent,
        height,
        indent: left + (lines.length === 0 ? first : 0),
        avail: availFor(lines.length),
        last,
      })
      cur = []
      curW = 0
    }
    // explicit line breaks come through as "\n" inside text
    const queue = [...ps]
    ps = []
    while (queue.length) {
      const p = queue.shift()!
      if (p.text.includes('\n')) {
        const [a, ...rest] = p.text.split('\n')
        if (a) queue.unshift(this.measureText(p, a))
        // marker piece for a forced break
        const breakP: Piece = { ...p, text: '\n', width: 0, spaceWidth: 0 }
        const after = rest.join('\n')
        if (after) queue.splice(a ? 1 : 0, 0, breakP, this.measureText(p, after))
        else queue.splice(a ? 1 : 0, 0, breakP)
        continue
      }
      const avail = availFor(lines.length)
      if (p.text === '\n' && !p.image) {
        finish(false)
        continue
      }
      const wNoSpace = p.width - p.spaceWidth
      if (curW + wNoSpace <= avail || cur.length === 0) {
        if (cur.length === 0 && wNoSpace > avail && !p.image && p.text.trim()) {
          const parts = this.splitWord(p, avail)
          queue.unshift(...parts.slice(1))
          cur.push(parts[0])
          curW += parts[0].width
          if (parts.length > 1) finish(false)
          continue
        }
        if (p.image && p.width > avail) {
          const k = avail / p.width
          p.image = { ...p.image, width: p.image.width * k, height: p.image.height * k }
          p.width = avail
        }
        cur.push(p)
        curW += p.width
      } else {
        finish(false)
        queue.unshift(p)
      }
    }
    if (cur.length || lines.length === 0) finish(true)
    else lines[lines.length - 1].last = true
    return lines
  }

  // ---------- pages ----------
  newPage() {
    this.page = this.doc.addPage([this.setup.width, this.setup.height])
    this.y = this.setup.height - this.setup.margin.top
    this.pageCount++
  }

  private get contentWidth() {
    return this.setup.width - this.setup.margin.left - this.setup.margin.right
  }

  private get bottom() {
    return this.setup.margin.bottom
  }

  private ensure(h: number) {
    if (!this.page) this.newPage()
    const atTop = this.y >= this.setup.height - this.setup.margin.top - 0.5
    if (this.y - h < this.bottom && !atTop) this.newPage()
  }

  private beginActualText(text: string) {
    const { Resources } = this.page.node.normalizedEntries()
    let props = Resources.lookupMaybe(PDFName.of('Properties'), PDFDict)
    if (!props) {
      props = this.doc.context.obj({})
      Resources.set(PDFName.of('Properties'), props)
    }
    const key = PDFName.of(`PMAT${props.keys().length}`)
    props.set(key, this.doc.context.obj({ ActualText: PDFHexString.fromText(text) }))
    this.page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of('Span'), key]))
  }

  private async image(data: ImageData) {
    if (!this.images.has(data)) {
      this.images.set(data, data.type === 'png' ? this.doc.embedPng(data.bytes) : this.doc.embedJpg(data.bytes))
    }
    return this.images.get(data)!
  }

  /** Draw one laid-out line with its top at `top`, starting at x. */
  private async drawLine(line: Line, x: number, top: number, align: Para['align']) {
    const page = this.page
    const baseline = top - line.ascent
    let dx = x + line.indent
    let gap = 0
    const free = line.avail - line.width
    if (align === 'center') dx += free / 2
    else if (align === 'right') dx += free
    else if (align === 'justify' && !line.last) {
      const spaces = line.pieces.slice(0, -1).filter((p) => p.spaceWidth > 0).length
      if (spaces > 0 && free > 0 && free < line.avail * 0.4) gap = free / spaces
    }
    for (let i = 0; i < line.pieces.length; i++) {
      const p = line.pieces[i]
      const isLast = i === line.pieces.length - 1
      if (p.image) {
        const img = await this.image(p.image.data)
        page.drawImage(img, { x: dx, y: baseline, width: p.image.width, height: p.image.height })
        dx += p.width
        continue
      }
      const text = isLast ? p.text.replace(/ +$/, '') : p.text
      const w = isLast ? p.width - p.spaceWidth : p.width
      const color = p.style.color ? rgb(...p.style.color) : rgb(0, 0, 0)
      if (p.style.highlight && text) {
        page.drawRectangle({ x: dx, y: baseline - p.style.size * 0.22, width: w, height: p.style.size * 1.1, color: rgb(...p.style.highlight) })
      }
      if (text) {
        if (p.font.tamil) {
          // draw syllable by syllable with ActualText so copy/search gives correct Tamil
          let sx = dx
          for (const syl of syllables(text)) {
            this.beginActualText(syl)
            page.drawText(syl, { x: sx, y: baseline, size: p.style.size, font: p.font.font, color })
            page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent))
            sx += p.font.font.widthOfTextAtSize(syl, p.style.size)
          }
        } else {
          page.drawText(text, { x: dx, y: baseline, size: p.style.size, font: p.font.font, color })
        }
      }
      const thick = Math.max(0.5, p.style.size / 18)
      if (p.style.underline && text.trim()) {
        page.drawLine({ start: { x: dx, y: baseline - p.style.size * 0.12 }, end: { x: dx + w, y: baseline - p.style.size * 0.12 }, thickness: thick, color })
      }
      if (p.style.strike && text.trim()) {
        page.drawLine({ start: { x: dx, y: baseline + p.style.size * 0.3 }, end: { x: dx + w, y: baseline + p.style.size * 0.3 }, thickness: thick, color })
      }
      dx += w + (p.spaceWidth > 0 && !isLast ? gap : 0)
    }
  }

  private async drawBullet(para: Para, line: Line, x: number, top: number) {
    if (!para.bullet) return
    const runs = await this.fontRuns(para.bullet.text, para.bullet.style)
    let bx = x + (para.indentLeft ?? 0) + (para.firstLine ?? 0)
    const baseline = top - line.ascent
    const color = para.bullet.style.color ? rgb(...para.bullet.style.color) : rgb(0, 0, 0)
    for (const r of runs) {
      this.page.drawText(r.text, { x: bx, y: baseline, size: para.bullet.style.size, font: r.font.font, color })
      bx += r.font.font.widthOfTextAtSize(r.text, para.bullet.style.size)
    }
  }

  /** Paragraph in the main flow, breaking across pages as needed. */
  private async addPara(para: Para, x = this.setup.margin.left, width = this.contentWidth) {
    if (para.pageBreakBefore && this.page && this.pageCount > 0) this.newPage()
    const lines = await this.lines(para, width)
    const before = para.spaceBefore ?? 0
    if (!this.page) this.newPage()
    const atTop = this.y >= this.setup.height - this.setup.margin.top - 0.5
    if (!atTop) this.y -= before
    lines.forEach((l, i) => {
      if (i === 0 && para.bullet) l.indent = (para.indentLeft ?? 0) + Math.max(0, para.firstLine ?? 0)
    })
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      this.ensure(line.height)
      if (para.shade) {
        this.page.drawRectangle({ x: x + (para.indentLeft ?? 0), y: this.y - line.height, width: width - (para.indentLeft ?? 0) - (para.indentRight ?? 0), height: line.height, color: rgb(...para.shade) })
      }
      if (i === 0) await this.drawBullet(para, line, x, this.y)
      await this.drawLine(line, x, this.y, para.align)
      this.y -= line.height
    }
    this.y -= para.spaceAfter ?? 0
  }

  private async addImage(b: ImageBlock) {
    if (!this.page) this.newPage()
    const maxW = this.contentWidth
    const maxH = this.setup.height - this.setup.margin.top - this.setup.margin.bottom
    const k = Math.min(1, maxW / b.width, maxH / b.height)
    const w = b.width * k
    const h = b.height * k
    this.ensure(h)
    const free = maxW - w
    const x = this.setup.margin.left + (b.align === 'center' ? free / 2 : b.align === 'right' ? free : 0)
    this.page.drawImage(await this.image(b.image), { x, y: this.y - h, width: w, height: h })
    this.y -= h + 6
  }

  /** Cell blocks flattened to lines (nested tables become tab-separated text). */
  private async cellLines(cell: Cell, width: number) {
    const out: { line: Line; para: Para; first: boolean }[] = []
    const flat: Para[] = []
    for (const b of cell.blocks) {
      if (b.kind === 'para') flat.push(b)
      else if (b.kind === 'table') {
        for (const row of b.rows) {
          const runs: Run[] = []
          row.cells.forEach((c, ci) => {
            for (const cb of c.blocks) if (cb.kind === 'para') runs.push(...cb.runs)
            if (ci < row.cells.length - 1) runs.push({ text: '  |  ', style: { size: 9 } })
          })
          flat.push({ kind: 'para', runs })
        }
      } else if (b.kind === 'image') flat.push({ kind: 'para', runs: [{ image: b.image, width: b.width, height: b.height }] })
    }
    if (!flat.length) flat.push({ kind: 'para', runs: [{ text: '', style: { size: 10 } }] })
    for (const para of flat) {
      const lines = await this.lines(para, width)
      lines.forEach((line, i) => {
        if (i === 0 && para.bullet) line.indent = (para.indentLeft ?? 0) + Math.max(0, para.firstLine ?? 0)
        out.push({ line, para, first: i === 0 })
      })
      // paragraph spacing inside cells, kept small
      const last = out[out.length - 1]
      if (last && para.spaceAfter) last.line = { ...last.line, height: last.line.height + Math.min(para.spaceAfter, 6) }
    }
    return out
  }

  private async addTable(t: Table) {
    if (!this.page) this.newPage()
    const pad = t.cellPadding ?? 4
    const padY = t.cellPaddingY ?? pad
    const avail = this.contentWidth - (t.indent ?? 0)
    const total = t.widths.reduce((a, b) => a + b, 0) || 1
    const k = total > avail ? avail / total : 1
    const widths = t.widths.map((w) => w * k)
    const x0 = this.setup.margin.left + (t.indent ?? 0)
    const border = rgb(...(t.borderColor ?? [0.6, 0.6, 0.6]))
    this.y -= 2
    for (const row of t.rows) {
      // geometry of each cell in this row
      let col = 0
      const cells: { x: number; w: number; cell: Cell; lines: Awaited<ReturnType<FlowWriter['cellLines']>> }[] = []
      for (const cell of row.cells) {
        const span = Math.max(1, cell.colSpan ?? 1)
        const w = widths.slice(col, col + span).reduce((a, b) => a + b, 0) || widths[widths.length - 1] || 50
        const x = x0 + widths.slice(0, col).reduce((a, b) => a + b, 0)
        cells.push({ x, w, cell, lines: await this.cellLines(cell, Math.max(10, w - pad * 2)) })
        col += span
      }
      const pos = cells.map(() => 0)
      let firstFragment = true
      // draw the row in fragments if it does not fit on one page
      while (firstFragment || cells.some((c, i) => pos[i] < c.lines.length)) {
        const fullH = Math.max(...cells.map((c, i) => c.lines.slice(pos[i]).reduce((h, l) => h + l.line.height, 0))) + padY * 2
        const pageH = this.setup.height - this.setup.margin.top - this.setup.margin.bottom
        if (this.y - fullH < this.bottom && this.y < this.setup.height - this.setup.margin.top - 1 && fullH <= pageH) {
          this.newPage()
        }
        const room = this.y - this.bottom - padY * 2
        const take = cells.map((c, i) => {
          let h = 0
          let n = 0
          while (pos[i] + n < c.lines.length && h + c.lines[pos[i] + n].line.height <= room) h += c.lines[pos[i] + n++].line.height
          if (n === 0 && pos[i] < c.lines.length && this.y >= this.setup.height - this.setup.margin.top - 1) n = 1 // always progress
          return n
        })
        const heights = cells.map((c, i) => c.lines.slice(pos[i], pos[i] + take[i]).reduce((h, l) => h + l.line.height, 0))
        const rowH = Math.max(...heights, 8) + padY * 2
        const top = this.y
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i]
          if (c.cell.shade) this.page.drawRectangle({ x: c.x, y: top - rowH, width: c.w, height: rowH, color: rgb(...c.cell.shade) })
          let ly = top - padY
          const vA = c.cell.vAlign ?? 'top'
          if (vA !== 'top' && pos[i] + take[i] >= c.lines.length) ly -= (rowH - padY * 2 - heights[i]) * (vA === 'middle' ? 0.5 : 1)
          for (const { line, para, first } of c.lines.slice(pos[i], pos[i] + take[i])) {
            if (first) await this.drawBullet(para, line, c.x + pad, ly)
            await this.drawLine(line, c.x + pad, ly, para.align)
            ly -= line.height
          }
          if (t.borders !== false) {
            this.page.drawRectangle({ x: c.x, y: top - rowH, width: c.w, height: rowH, borderColor: border, borderWidth: 0.5 })
          }
          pos[i] += take[i]
        }
        this.y -= rowH
        firstFragment = false
        if (cells.some((c, i) => pos[i] < c.lines.length)) this.newPage()
      }
    }
    this.y -= 6
  }

  async add(blocks: Block[]) {
    for (const b of blocks) {
      if (b.kind === 'para') await this.addPara(b)
      else if (b.kind === 'table') await this.addTable(b)
      else if (b.kind === 'image') await this.addImage(b)
      else if (b.kind === 'pagebreak') this.newPage()
    }
  }

  /** Draw a paragraph in a fixed box (for slides). Returns the height used. */
  async drawInBox(paras: Para[], box: { x: number; y: number; w: number; h: number }, vAlign: 'top' | 'middle' | 'bottom' = 'top') {
    if (!this.page) this.newPage()
    const all: { line: Line; para: Para; first: boolean; before: number; after: number }[] = []
    for (const para of paras) {
      const ls = await this.lines(para, box.w)
      ls.forEach((line, i) => {
        if (i === 0 && para.bullet) line.indent = (para.indentLeft ?? 0) + Math.max(0, para.firstLine ?? 0)
        all.push({ line, para, first: i === 0, before: i === 0 ? para.spaceBefore ?? 0 : 0, after: i === ls.length - 1 ? para.spaceAfter ?? 0 : 0 })
      })
    }
    const total = all.reduce((h, l) => h + l.line.height + l.before + l.after, 0)
    // top of box in PDF coordinates = page height - box.y
    let top = this.setup.height - box.y
    if (vAlign === 'middle') top -= Math.max(0, (box.h - total) / 2)
    else if (vAlign === 'bottom') top -= Math.max(0, box.h - total)
    for (const l of all) {
      top -= l.before
      if (l.first) await this.drawBullet(l.para, l.line, box.x, top)
      await this.drawLine(l.line, box.x, top, l.para.align)
      top -= l.line.height + l.after
    }
    return total
  }

  get currentPage() {
    if (!this.page) this.newPage()
    return this.page
  }

  embedImage(data: ImageData) {
    return this.image(data)
  }
}

/** Natural size (pixels) of a PNG or JPEG from its header. */
export function imageSize(bytes: Bytes): { type: 'png' | 'jpeg'; w: number; h: number } | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return { type: 'png', w: dv.getUint32(16), h: dv.getUint32(20) }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++
        continue
      }
      const m = bytes[i + 1]
      const len = (bytes[i + 2] << 8) | bytes[i + 3]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { type: 'jpeg', h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8] }
      }
      i += 2 + len
    }
  }
  return null
}

/** Hex colour like "1F4E79" -> RGB 0..1, or undefined for "auto"/bad input. */
export function hexColor(hex: string | undefined): RGB | undefined {
  if (!hex || !/^[0-9a-fA-F]{6}$/.test(hex)) return undefined
  const n = parseInt(hex, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
