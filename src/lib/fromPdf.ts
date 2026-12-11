/**
 * Read a PDF page's positioned text and rebuild structure from it:
 * lines -> paragraphs (for Word) and lines -> columns (for Excel).
 * The analysis functions are pure; extractItems() works with any pdf.js page
 * (browser or Node legacy build).
 */
import type { PDFPageProxy } from 'pdfjs-dist'
import { textRunGeometry } from './textedit.ts'
import type { Matrix } from './ocrLayer.ts'
import type { OcrPage } from './ocrLayer.ts'
import type { DocPara, DocRun, XCell } from './officeWrite.ts'

export interface TItem {
  str: string
  /** Baseline start, points, origin top-left of the page as seen. */
  x: number
  y: number
  w: number
  size: number
  bold?: boolean
  italic?: boolean
}

export interface TLine {
  items: TItem[]
  x0: number
  x1: number
  y: number
  size: number
}

export interface PageText {
  width: number
  height: number
  items: TItem[]
}

/** Positioned text items of one page (fonts are loaded first so bold/italic names are known). */
export async function extractItems(page: PDFPageProxy): Promise<PageText> {
  const vp = page.getViewport({ scale: 1, rotation: page.rotate })
  await page.getOperatorList()
  const tc = await page.getTextContent()
  const items: TItem[] = []
  for (const it of tc.items) {
    if (!('str' in it) || !it.str) continue
    const g = textRunGeometry(it.transform as Matrix, it.width, vp.transform as Matrix)
    if (!g) continue
    let bold = false
    let italic = false
    try {
      if (page.commonObjs.has(it.fontName)) {
        const f = page.commonObjs.get(it.fontName)
        const name = String(f?.name ?? '')
        bold = !!(f?.bold || f?.black) || /bold|black|heavy|semibold|demi/i.test(name)
        italic = !!f?.italic || /italic|oblique/i.test(name)
      }
    } catch {
      // font details are optional
    }
    items.push({ str: it.str, x: g.baseX, y: g.baseY, w: it.width, size: g.size, bold, italic })
  }
  return { width: vp.width, height: vp.height, items }
}

/** OCR result (pixels) -> the same item form (points). */
export function ocrToItems(ocr: OcrPage, pxPerPoint: number): TItem[] {
  const items: TItem[] = []
  for (const line of ocr.lines) {
    const lineSize = (line.y1 - line.y0) / pxPerPoint
    for (const w of line.words) {
      if (!w.text.trim()) continue
      items.push({
        str: w.text,
        x: w.x0 / pxPerPoint,
        y: (line.baseline ? (line.baseline.y0 + line.baseline.y1) / 2 : line.y1 - (line.y1 - line.y0) * 0.22) / pxPerPoint,
        w: (w.x1 - w.x0) / pxPerPoint,
        size: Math.max(6, Math.min(48, lineSize * 0.8)),
      })
    }
  }
  return items
}

/** Group items into lines (top to bottom, left to right). */
export function groupLines(items: TItem[]): TLine[] {
  // Whitespace-only items carry no text, and Office's PDFs use very wide ones to bridge column
  // gaps; spaces are worked out from the gaps instead.
  const sorted = items.filter((it) => it.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x)
  const lines: TLine[] = []
  for (const it of sorted) {
    // same line: baselines within ~40% of the text size
    const line = lines.find((l) => Math.abs(l.y - it.y) < Math.max(2, Math.min(l.size, it.size) * 0.4))
    if (line) {
      line.items.push(it)
      line.x0 = Math.min(line.x0, it.x)
      line.x1 = Math.max(line.x1, it.x + it.w)
      line.size = Math.max(line.size, it.size)
    } else {
      lines.push({ items: [it], x0: it.x, x1: it.x + it.w, y: it.y, size: it.size })
    }
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x)
  return lines.sort((a, b) => a.y - b.y)
}

/** Text of a line with spaces (and tabs for wide gaps) where the items are apart. */
export function lineText(line: TLine, tabs = false): string {
  let out = ''
  let prevEnd: number | null = null
  for (const it of line.items) {
    if (prevEnd !== null) {
      const gap = it.x - prevEnd
      // never split a letter from its vowel sign or other combining mark (Tamil "க" + "ொ")
      const needSpace = !/\s$/.test(out) && !/^[\s\p{M}]/u.test(it.str)
      if (tabs && gap > it.size * 2) out = out.replace(/\s+$/, '') + '\t'
      else if (gap > it.size * 0.15 && needSpace) out += ' '
    }
    out += it.str
    prevEnd = it.x + it.w
  }
  return out.replace(/ {2,}/g, ' ').trimEnd()
}

const BULLET = /^\s*([•●▪■◦○\-–*]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+/

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** Runs of a line, merging neighbours with the same look. */
function lineRuns(line: TLine, bodySize: number): DocRun[] {
  const runs: DocRun[] = []
  let prevEnd: number | null = null
  for (const it of line.items) {
    let text = it.str
    if (prevEnd !== null) {
      const gap = it.x - prevEnd
      if (gap > it.size * 2) text = '\t' + text.trimStart()
      else if (gap > it.size * 0.15 && !/^\s/.test(text)) text = ' ' + text
    }
    prevEnd = it.x + it.w
    const size = Math.abs(it.size - bodySize) < 0.8 ? undefined : Math.round(it.size * 2) / 2
    const last = runs[runs.length - 1]
    if (last && !!last.bold === !!it.bold && !!last.italic === !!it.italic && last.size === size) last.text += text
    else runs.push({ text, bold: it.bold || undefined, italic: it.italic || undefined, size })
  }
  return runs
}

/**
 * Rebuild paragraphs from lines: lines that continue the same block of text
 * are joined; a bigger gap, a new bullet, a change of size or a short last
 * line starts a new paragraph. Big bold text becomes a heading.
 */
export function toParagraphs(lines: TLine[], pageWidth: number): DocPara[] {
  if (!lines.length) return []
  const bodySize = median(lines.flatMap((l) => l.items.map((i) => i.size))) || 11
  const leftMargin = median(lines.map((l) => l.x0))
  const rightEdge = Math.max(...lines.map((l) => l.x1))
  const textWidth = Math.max(50, rightEdge - Math.min(...lines.map((l) => l.x0)))
  const paras: DocPara[] = []
  let cur: { para: DocPara; last: TLine; lines: number } | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const text = lineText(line)
    if (!text.trim()) continue
    const runs = lineRuns(line, bodySize)
    const gap = cur ? line.y - cur.last.y : 0
    const normalGap = Math.max(line.size, cur?.last.size ?? 0) * 1.6
    const sizeChange = cur ? Math.abs(line.size - cur.last.size) > Math.max(1, cur.last.size * 0.12) : false
    const prevShort = cur ? cur.last.x1 < leftMargin + textWidth * 0.72 : false
    const centred = Math.abs((line.x0 + line.x1) / 2 - pageWidth / 2) < pageWidth * 0.04 && line.x0 > leftMargin + textWidth * 0.12
    const bullet = BULLET.test(text)
    const startsNew = !cur || gap > normalGap || gap < 0 || sizeChange || bullet || centred || prevShort || /\t/.test(runs.map((r) => r.text).join(''))
    if (startsNew) {
      const allBold = line.items.every((it) => it.bold)
      const big = line.size >= bodySize * 1.25
      const heading: DocPara['heading'] = big && line.size >= bodySize * 1.7 ? 1 : big ? 2 : allBold && text.length < 80 && !bullet ? 3 : undefined
      const para: DocPara = {
        runs,
        align: centred ? 'center' : undefined,
        indentLeft: !centred && line.x0 - leftMargin > 8 ? Math.round(line.x0 - leftMargin) : undefined,
        spaceBefore: cur && gap > normalGap ? Math.min(18, Math.round(gap - line.size * 1.2)) : 0,
      }
      // symbol bullets become a real Word list item; numbered items keep their typed numbers
      const sym = /^\s*[•●▪■◦○]\s*/.exec(text)
      if (sym) {
        let cut = sym[0].length
        while (cut > 0 && runs.length) {
          const r0 = runs[0]
          if (r0.text.length <= cut) {
            cut -= r0.text.length
            runs.shift()
          } else {
            r0.text = r0.text.slice(cut).replace(/^\s+/, '')
            cut = 0
          }
        }
        if (runs.some((r) => r.text.trim())) {
          para.bullet = true
          para.indentLeft = undefined
        }
      }
      if (heading) {
        para.heading = heading
        // keep the real size; the heading style only adds the outline level
        para.runs = runs.map((r) => ({ ...r, size: r.size ?? Math.round(line.size * 2) / 2, bold: true }))
      }
      paras.push(para)
      cur = { para, last: line, lines: 1 }
    } else if (cur) {
      // continue the paragraph: join with a space (or nothing after a hyphen)
      const prev = cur.para.runs[cur.para.runs.length - 1]
      if (prev && /[A-Za-z]-$/.test(prev.text)) prev.text = prev.text.slice(0, -1)
      else if (prev) prev.text += ' '
      const first = runs[0]
      if (prev && first && !!prev.bold === !!first.bold && !!prev.italic === !!first.italic && prev.size === first.size) {
        prev.text += first.text
        cur.para.runs.push(...runs.slice(1))
      } else cur.para.runs.push(...runs)
      cur.last = line
      cur.lines++
    }
  }
  return paras
}

/**
 * Turn lines into table rows: find column starts shared by many lines, then
 * put each text chunk in the column it starts in. Numbers become numbers.
 */
export function toRows(lines: TLine[]): XCell[][] {
  // split each line into chunks at wide gaps
  const chunked = lines.map((l) => {
    const chunks: { x: number; x1: number; text: string }[] = []
    for (const it of l.items) {
      const last = chunks[chunks.length - 1]
      if (last && it.x - last.x1 < Math.max(it.size * 1.2, 6)) {
        last.text += (it.x - last.x1 > it.size * 0.15 && !/\s$/.test(last.text) && !/^\p{M}/u.test(it.str) ? ' ' : '') + it.str
        last.x1 = it.x + it.w
      } else chunks.push({ x: it.x, x1: it.x + it.w, text: it.str })
    }
    return chunks.map((c) => ({ ...c, text: c.text.trim() })).filter((c) => c.text)
  })
  // Columns are x-ranges that chunks share. Only lines with several chunks shape them, so a title
  // spanning the table does not glue columns together. Ranges (not start points) keep
  // right-aligned numbers in the same column as their header.
  const cols: { x0: number; x1: number }[] = []
  for (const c of chunked.filter((cs) => cs.length > 1).flat().sort((a, b) => a.x - b.x)) {
    const col = cols.find((k) => c.x < k.x1 + 2 && c.x1 > k.x0 - 2)
    if (col) {
      col.x0 = Math.min(col.x0, c.x)
      col.x1 = Math.max(col.x1, c.x1)
    } else cols.push({ x0: c.x, x1: c.x1 })
  }
  cols.sort((a, b) => a.x0 - b.x0)
  for (let i = 1; i < cols.length; i++) {
    if (cols[i].x0 < cols[i - 1].x1 + 2) {
      cols[i - 1].x1 = Math.max(cols[i - 1].x1, cols[i].x1)
      cols.splice(i--, 1)
    }
  }
  const colOf = (c: { x: number; x1: number }, alone: boolean) => {
    let best = -1
    let bestOverlap = 0
    cols.forEach((k, i) => {
      const o = Math.min(c.x1, k.x1) - Math.max(c.x, k.x0)
      if (o > bestOverlap) {
        best = i
        bestOverlap = o
      }
    })
    if (best >= 0 && !alone) return best
    // a line on its own (a title) goes where it starts
    let left = 0
    cols.forEach((k, i) => {
      if (k.x0 <= c.x + 2) left = i
    })
    return left
  }
  const rows = chunked.map((chunks) => {
    const row: XCell[] = []
    for (const c of chunks) {
      let ci = colOf(c, chunks.length === 1)
      while (row[ci] !== undefined && row[ci] !== null) ci++
      row[ci] = toCellValue(c.text)
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null
    return row
  })
  // drop columns that are empty everywhere
  const width = Math.max(0, ...rows.map((r) => r.length))
  const used = [...Array(width).keys()].filter((c) => rows.some((r) => r[c] !== null && r[c] !== undefined))
  return rows.map((r) => used.map((c) => r[c] ?? null))
}

/** "1,23,456.50" -> 123456.5, "(2,500)" -> -2500; IDs with leading zeros stay text. */
export function toCellValue(text: string): XCell {
  const t = text.trim()
  if (/^-?(\d{1,3}(,\d{2,3})+|\d+)(\.\d+)?$/.test(t) && !/^-?0\d/.test(t) && t.replace(/\D/g, '').length <= 15) {
    return parseFloat(t.replace(/,/g, ''))
  }
  if (/^\(\d[\d,]*(\.\d+)?\)$/.test(t)) return -parseFloat(t.replace(/[(),]/g, ''))
  return t
}

/** Plain text of a page with paragraphs separated by blank lines. */
export function pageToText(lines: TLine[]): string {
  const out: string[] = []
  let prev: TLine | null = null
  for (const l of lines) {
    const t = lineText(l, true)
    if (!t.trim()) continue
    if (prev && l.y - prev.y > Math.max(l.size, prev.size) * 1.8) out.push('')
    out.push(t)
    prev = l
  }
  return out.join('\n')
}
