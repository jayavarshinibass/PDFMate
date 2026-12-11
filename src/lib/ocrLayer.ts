/**
 * OCR results -> data we can use, and an invisible text layer for PDFs.
 * Pure (no browser APIs), so it is unit-tested in Node.
 *
 * The text layer works like Tesseract's own PDF output: an invisible
 * (render mode 3) "glyph-less" font whose character codes ARE the Unicode
 * code units. Copy, search and screen readers get the text in logical
 * order, which matters for Tamil (கொ stays கொ, not ெகா), and any script works
 * without embedding a real font.
 */
import type { Found } from './mask'
import { boxesFor, findSensitive, joinPieces, KIND_LABELS, type ItemBox, type SensitiveKind, type TextPiece } from './redact.ts'
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames, PDFRef, PDFString, type PDFPage } from 'pdf-lib'

export interface OcrBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface OcrWord extends OcrBox {
  text: string
  /** 0-100 */
  conf: number
  /** x offset (px, from x0) where each UTF-16 unit starts, plus the end: length text.length + 1 */
  prefix?: number[]
}

export interface OcrLine extends OcrBox {
  words: OcrWord[]
  baseline?: OcrBox
}

export interface OcrPage {
  /** size of the image that was read, in pixels */
  width: number
  height: number
  lines: OcrLine[]
  /** the page's text, lines separated by \n and paragraphs by a blank line */
  text: string
  /** average word confidence 0-100 (0 if nothing was read) */
  confidence: number
}

/**
 * Tesseract's Tamil model puts a zero-width non-joiner after almost every
 * pulli (பள்ளிக்‌). It is invisible but breaks search and copy-paste, so drop it.
 */
export function cleanOcrText(s: string): string {
  return s.replace(/‌/g, '').normalize('NFC')
}

/* Minimal shape of tesseract.js's `blocks` output that we use */
type TBox = { x0: number; y0: number; x1: number; y1: number }
type TSymbol = { text: string; bbox: TBox }
type TWord = { text: string; confidence: number; bbox: TBox; symbols?: TSymbol[] }
type TLine = { bbox: TBox; baseline?: TBox & { has_baseline?: boolean }; words: TWord[] }
export type TesseractBlock = { paragraphs: { lines: TLine[] }[] }

/** Where each character of a word starts, from Tesseract's per-symbol boxes. */
function wordPrefix(text: string, w: TWord): number[] | undefined {
  const syms = (w.symbols ?? []).map((s) => ({ text: cleanOcrText(s.text), box: s.bbox })).filter((s) => s.text)
  if (!syms.length || syms.map((s) => s.text).join('') !== text) return undefined
  const width = w.bbox.x1 - w.bbox.x0
  const out: number[] = []
  for (const s of syms) {
    const a = Math.max(0, s.box.x0 - w.bbox.x0)
    const b = Math.max(a, s.box.x1 - w.bbox.x0)
    for (let i = 0; i < s.text.length; i++) out.push(a + ((b - a) * i) / s.text.length)
  }
  out.push(width)
  for (let i = 1; i < out.length; i++) out[i] = Math.min(width, Math.max(out[i], out[i - 1]))
  return out
}

/** Convert tesseract.js `blocks` output into our OcrPage. */
export function pageFromBlocks(blocks: TesseractBlock[] | null | undefined, width: number, height: number): OcrPage {
  const lines: OcrLine[] = []
  const paras: string[] = []
  let confSum = 0
  let confN = 0
  for (const block of blocks ?? []) {
    for (const para of block.paragraphs) {
      const texts: string[] = []
      for (const line of para.lines) {
        const words: OcrWord[] = []
        for (const w of line.words) {
          const text = cleanOcrText(w.text).trim()
          if (!text) continue
          words.push({ ...w.bbox, text, conf: w.confidence, prefix: wordPrefix(text, w) })
          confSum += w.confidence
          confN++
        }
        if (!words.length) continue
        const bl = line.baseline
        lines.push({ ...line.bbox, words, baseline: bl && bl.has_baseline !== false ? { x0: bl.x0, y0: bl.y0, x1: bl.x1, y1: bl.y1 } : undefined })
        texts.push(words.map((w) => w.text).join(' '))
      }
      if (texts.length) paras.push(texts.join('\n'))
    }
  }
  return { width, height, lines, text: paras.join('\n\n'), confidence: confN ? Math.round(confSum / confN) : 0 }
}

/** Text of several pages, with a header per page when there's more than one. */
export function joinPagesText(pages: { page: number; text: string }[]): string {
  if (pages.length === 1) return pages[0].text
  return pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join('\n\n')
}

/* ------------------------------------------------------- text layer */

/** Affine matrix [a b c d e f], PDF convention: x' = a x + c y + e, y' = b x + d y + f */
export type Matrix = [number, number, number, number, number, number]

export function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m
  const det = a * d - b * c
  if (!det) throw new Error('Matrix cannot be inverted')
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

// Tesseract's GlyphLessFont (Apache-2.0, tesseract-ocr/tesseract src/api/pdf_ttf.h):
// one empty glyph, 500 units wide. Every character code is drawn with it.
const GLYPHLESS_TTF =
  'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA='
const GLYPH_WIDTH = 0.5 // em; /DW 500

const TO_UNICODE = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end
`

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const fontRefs = new WeakMap<PDFDocument, PDFRef>()

function glyphlessFont(doc: PDFDocument): PDFRef {
  const cached = fontRefs.get(doc)
  if (cached) return cached
  const ctx = doc.context
  const ttf = base64ToBytes(GLYPHLESS_TTF)
  const fontFile = ctx.register(ctx.stream(ttf, { Length1: ttf.length }))
  const gidMap = new Uint8Array(65536 * 2)
  for (let i = 1; i < gidMap.length; i += 2) gidMap[i] = 1 // every CID -> glyph 1
  const cidToGid = ctx.register(ctx.flateStream(gidMap))
  const toUnicode = ctx.register(ctx.stream(TO_UNICODE))
  const descriptor = ctx.register(
    ctx.obj({
      Type: 'FontDescriptor',
      FontName: 'GlyphLessFont',
      Flags: 5,
      FontBBox: [0, 0, 500, 1000],
      ItalicAngle: 0,
      Ascent: 1000,
      Descent: -1,
      CapHeight: 1000,
      StemV: 80,
      FontFile2: fontFile,
    }),
  )
  const cidFont = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: 'GlyphLessFont',
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
      FontDescriptor: descriptor,
      DW: 500,
      CIDToGIDMap: cidToGid,
    }),
  )
  const ref = ctx.register(
    ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [cidFont], ToUnicode: toUnicode }),
  )
  fontRefs.set(doc, ref)
  return ref
}

function utf16Hex(s: string): PDFHexString {
  let hex = ''
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0')
  return PDFHexString.of(hex)
}

const r = (n: number) => PDFNumber.of(Math.round(n * 1000) / 1000)
const op = (name: string, args: (PDFNumber | PDFName | PDFHexString)[] = []) => PDFOperator.of(name as PDFOperatorNames, args)

/**
 * Draw the OCR text invisibly on `page`. `toPdf` maps image pixels (as in
 * ocr.width/height) to the page's user space; pdf.js gives this as the
 * inverse of the viewport transform the page was rendered with.
 * Returns the number of words written.
 */
export function addTextLayer(doc: PDFDocument, page: PDFPage, ocr: OcrPage, toPdf: Matrix): number {
  if (!ocr.lines.length) return 0
  const fontName = page.node.newFontDictionary('GlyphLessFont', glyphlessFont(doc))
  const [ma, mb, mc, md] = toPdf
  const ops: PDFOperator[] = [op(PDFOperatorNames.BeginText), op(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(3)])]
  let words = 0
  for (const line of ocr.lines) {
    const size = Math.max(1, line.y1 - line.y0) // px; the font box spans the whole line
    const bl = line.baseline
    const slope = bl && bl.x1 !== bl.x0 ? (bl.y1 - bl.y0) / (bl.x1 - bl.x0) : 0
    const baseAt = (x: number) => (bl ? bl.y0 + slope * (x - bl.x0) : line.y1)
    const descent = bl ? Math.max(0, line.y1 - Math.max(bl.y0, bl.y1)) : 0
    line.words.forEach((w, i) => {
      const next = line.words[i + 1]
      const text = next ? `${w.text} ` : w.text // a real space between words, for copy & search
      const target = next ? Math.max(w.x1 - w.x0, next.x0 - w.x0) : w.x1 - w.x0
      const natural = text.length * GLYPH_WIDTH * size
      if (target <= 0 || natural <= 0) return
      const bottom = Math.min(line.y1, baseAt(w.x0) + descent)
      // text space -> image px: x along the line, y up (= -y in the image)
      const [e, f] = apply(toPdf, w.x0, bottom)
      ops.push(
        op(PDFOperatorNames.SetFontAndSize, [fontName, r(size)]),
        op(PDFOperatorNames.SetTextHorizontalScaling, [r((100 * target) / natural)]),
        op(PDFOperatorNames.SetTextMatrix, [r(ma), r(mb), r(-mc), r(-md), r(e), r(f)]),
        op(PDFOperatorNames.ShowText, [utf16Hex(text)]),
      )
      words++
    })
  }
  ops.push(op(PDFOperatorNames.EndText))
  if (words) page.pushOperators(...ops)
  return words
}

/* ------------------------------------------------- reading numbers */

/**
 * OCR often reads a digit as a look-alike letter (0/O, 1/l, 5/S, 8/B).
 * In words that are mostly digits, swap them back. The length never
 * changes, so character positions stay valid.
 */
export function fixDigitLookalikes(word: string): string {
  const digits = (word.match(/\d/g) ?? []).length
  if (digits < 3 || digits < word.replace(/[\s\-–:.,]/g, '').length * 0.7) return word
  return word.replace(/[OoDQ]/g, '0').replace(/[Il|]/g, '1').replace(/[Ss]/g, '5').replace(/B/g, '8').replace(/Z/g, '2')
}

/**
 * Find numbers in OCR output of a scanned page. Boxes come from the
 * words' (and, where known, each character's) position in the scan.
 * `pxPerPoint` = image pixels per display point.
 */
export function scanOcrPage(n: number, ocr: OcrPage, pxPerPoint: number, kinds: SensitiveKind[]): Found[] {
  const k = pxPerPoint
  const pieces: TextPiece[] = []
  const geom: (ItemBox | null)[] = []
  for (const line of ocr.lines) {
    line.words.forEach((w, i) => {
      // digits are about 0.72 em tall; use that as the "font size"
      const size = Math.max(w.y1 - w.y0, (line.y1 - line.y0) * 0.5) / 0.72 / k
      const next = line.words[i + 1]
      pieces.push({ str: fixDigitLookalikes(w.text), hasEOL: !next })
      geom.push({ baseX: w.x0 / k, baseY: w.y1 / k, size, width: (w.x1 - w.x0) / k, prefix: w.prefix })
      if (next) {
        pieces.push({ str: ' ' })
        geom.push({ baseX: w.x1 / k, baseY: w.y1 / k, size, width: Math.max(0, next.x0 - w.x1) / k })
      }
    })
  }
  const { text, map } = joinPieces(pieces)
  return findSensitive(text, kinds).map((m, i) => {
    const { boxes, located } = boxesFor(m.maskStart, m.maskEnd, map, pieces, geom)
    return {
      id: `${n}:o${i}`,
      page: n,
      kind: m.kind,
      label: `${KIND_LABELS[m.kind]} (read from scan)`,
      masked: m.masked,
      // the gap between two words hides nothing, and its padded box would clip the "X"s next to it
      boxes: boxes.filter((b) => b.text?.trim()),
      located,
      source: 'ocr' as const,
    }
  })
}
