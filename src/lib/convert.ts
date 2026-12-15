/**
 * Convert PDF <-> Word, Excel, PowerPoint, JPG and text, in the browser.
 * Loaded on demand (dynamic import) so the home screen stays light.
 */
import { OPS } from 'pdfjs-dist'
import type { Bytes } from './pdf'
import { canvasToBytes, loadTamilFonts, openForRender, passwordProblem, type PDFDocumentProxy } from './render'
import { ocrPdfPage, stopOcr, type OcrLang } from './ocr'
import { extractItems, groupLines, ocrToItems, pageToText, toParagraphs, toRows, type TLine } from './fromPdf'
import { buildDocx, buildPptx, buildXlsx, type DocPage, type XSheet } from './officeWrite'
import { makeZip } from './zip'
import { csvToPdf, docxToPdf, textToPdf, xlsxToPdf } from './toPdf'
import { pptxToPdf } from './pptx'
import { LOCKED_MESSAGE } from './pdfCrypt'
import { cadVersion, dxfBytes, shapesFromOperators, textShape, writeDxf, type CadPage, type CadUnit, type OpsTable, type Pt } from './cad'

export type FromPdf = 'word' | 'excel' | 'ppt' | 'jpg' | 'text' | 'cad'
export type ToPdf = 'word' | 'excel' | 'ppt' | 'text'

export interface Output {
  bytes: Bytes
  name: string
  mime: string
  note: string
}

export const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  jpg: 'image/jpeg',
  png: 'image/png',
  txt: 'text/plain',
  dxf: 'application/dxf',
}

/** "Fee Notice (final).docx" -> "Fee Notice final". Keeps Tamil letters. */
export function baseName(original: string): string {
  return (
    original
      .replace(/\.[a-z0-9]{1,5}$/i, '')
      .replace(/[^\p{L}\p{M}\p{N}\- _]+/gu, '')
      .replace(/\s+/g, ' ')
      .trim() || 'document'
  )
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// ============================== PDF -> something ==============================

/** A page with fewer real characters than this, and a picture on it, is treated as a scan. */
export const SCAN_BELOW_CHARS = 40
const IMAGE_OPS = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat])

export interface PdfInfo {
  doc: PDFDocumentProxy
  pages: number
  /** 1-based numbers of pages that have no real text (scans or photos). */
  scanned: number[]
}

export async function openPdf(bytes: Bytes): Promise<PdfInfo> {
  let doc: PDFDocumentProxy
  try {
    doc = await openForRender(bytes, undefined, { fontNames: true })
  } catch (e) {
    if (passwordProblem(e)) throw new Error(LOCKED_MESSAGE)
    throw new Error('Could not open this PDF. It may be damaged.')
  }
  const scanned: number[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const tc = await page.getTextContent()
    const chars = tc.items.reduce((k, it) => k + ('str' in it ? it.str.trim().length : 0), 0)
    // little text is not enough: a short page ("Thank you") or a blank one is not a scan
    if (chars < SCAN_BELOW_CHARS && (await page.getOperatorList()).fnArray.some((f) => IMAGE_OPS.has(f))) scanned.push(n)
  }
  return { doc, pages: doc.numPages, scanned }
}

export interface FromPdfOptions {
  /** Read scanned pages with OCR (otherwise they come out empty). */
  ocr: boolean
  lang: OcrLang
  /** Image output. */
  imageType: 'jpg' | 'png'
  dpi: number
  /** PDF to AutoCAD: release id ("2010"), units and 1:N scale. */
  cadVersion?: string
  cadUnit?: CadUnit
  cadScale?: number
}

type Progress = (message: string) => void

interface PageLines {
  width: number
  height: number
  lines: TLine[]
}

/** Text lines of every page: real text where there is some, OCR for scans when allowed. */
async function readPages(info: PdfInfo, opts: FromPdfOptions, progress: Progress, stopped: () => boolean): Promise<{ pages: PageLines[]; ocrPages: number; emptyScans: number }> {
  const pages: PageLines[] = []
  let ocrPages = 0
  let emptyScans = 0
  for (let n = 1; n <= info.pages; n++) {
    if (stopped()) throw new Error('Stopped.')
    const label = info.pages > 1 ? ` page ${n} of ${info.pages}` : ''
    const page = await info.doc.getPage(n)
    const vp = page.getViewport({ scale: 1, rotation: page.rotate })
    if (info.scanned.includes(n)) {
      if (opts.ocr) {
        const r = await ocrPdfPage(info.doc, n, opts.lang, (m) =>
          progress(`${label}${label ? ' · ' : ' '}${m.status}${m.status === 'Reading text' ? ` ${Math.round(m.progress * 100)}%` : '…'}`),
        )
        ocrPages++
        pages.push({ width: vp.width, height: vp.height, lines: groupLines(ocrToItems(r.ocr, r.pxPerPoint)) })
      } else {
        emptyScans++
        pages.push({ width: vp.width, height: vp.height, lines: [] })
      }
    } else {
      progress(label)
      const t = await extractItems(page)
      pages.push({ width: t.width, height: t.height, lines: groupLines(t.items) })
    }
    page.cleanup()
  }
  return { pages, ocrPages, emptyScans }
}

function readNote(ocrPages: number, emptyScans: number): string {
  const parts: string[] = []
  if (ocrPages) parts.push(`${plural(ocrPages, 'scanned page')} read with OCR, check the words`)
  if (emptyScans) parts.push(`${plural(emptyScans, 'scanned page')} left empty`)
  return parts.join(' · ')
}

/** Render pages to pictures. */
async function renderPictures(info: PdfInfo, dpi: number, type: 'jpg' | 'png', progress: Progress, stopped: () => boolean, quality = 0.88) {
  const out: { bytes: Bytes; width: number; height: number; pageW: number; pageH: number }[] = []
  for (let n = 1; n <= info.pages; n++) {
    if (stopped()) throw new Error('Stopped.')
    progress(info.pages > 1 ? ` page ${n} of ${info.pages}` : '')
    const page = await info.doc.getPage(n)
    const base = page.getViewport({ scale: 1, rotation: page.rotate })
    // keep phones safe: at most ~5000 px on the long side
    const scale = Math.min(dpi / 72, 5000 / Math.max(base.width, base.height))
    const viewport = page.getViewport({ scale, rotation: page.rotate })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff' // JPEG has no transparency: pages are white paper
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, viewport }).promise
    const bytes = await canvasToBytes(canvas, type === 'png' ? MIME.png : MIME.jpg, type === 'png' ? undefined : quality)
    out.push({ bytes, width: canvas.width, height: canvas.height, pageW: base.width, pageH: base.height })
    canvas.width = canvas.height = 0
    page.cleanup()
  }
  return out
}

export async function convertFromPdf(
  target: FromPdf,
  info: PdfInfo,
  fileName: string,
  opts: FromPdfOptions,
  progress: Progress,
  stopped: () => boolean,
): Promise<Output> {
  const base = baseName(fileName)

  if (target === 'jpg') {
    const pics = await renderPictures(info, opts.dpi, opts.imageType, progress, stopped)
    const ext = opts.imageType
    if (pics.length === 1) return { bytes: pics[0].bytes, name: `${base}.${ext}`, mime: MIME[ext], note: `${pics[0].width} × ${pics[0].height} px` }
    progress(' packing the pictures')
    const parts: Record<string, Bytes> = {}
    const digits = String(pics.length).length
    pics.forEach((p, i) => (parts[`${base}-page-${String(i + 1).padStart(digits, '0')}.${ext}`] = p.bytes))
    return { bytes: makeZip(parts), name: `${base}-${ext}.zip`, mime: MIME.zip, note: `${plural(pics.length, 'picture')} in a zip` }
  }

  if (target === 'ppt') {
    const pics = await renderPictures(info, 150, 'jpg', progress, stopped, 0.85)
    progress(' making the slides')
    const first = pics[0]
    const bytes = buildPptx(
      pics.map((p) => ({ jpeg: p.bytes, width: p.width, height: p.height })),
      first.pageW,
      first.pageH,
    )
    return { bytes, name: `${base}.pptx`, mime: MIME.pptx, note: `${plural(pics.length, 'slide')} · each page is a picture` }
  }

  if (target === 'cad') return pdfToCad(info, base, opts, progress, stopped)

  const { pages, ocrPages, emptyScans } = await readPages(info, opts, progress, stopped)
  const note = readNote(ocrPages, emptyScans)

  if (target === 'word') {
    progress(' building the Word file')
    const docPages: DocPage[] = pages.map((p) => ({ width: p.width, height: p.height, paras: toParagraphs(p.lines, p.width) }))
    if (!docPages.some((p) => p.paras.length)) throw new Error(emptyScans ? 'This PDF is scanned. Turn on "Read scanned pages" to get the text.' : 'No text found in this PDF.')
    return { bytes: buildDocx(docPages), name: `${base}.docx`, mime: MIME.docx, note: note || `${plural(pages.length, 'page')}, editable text` }
  }

  if (target === 'excel') {
    progress(' building the Excel file')
    const sheets: XSheet[] = pages.map((p, i) => {
      const rows = toRows(p.lines)
      // a first line that is all bold is a header
      const bold = p.lines[0]?.items.every((it) => it.bold) ? [0] : []
      return { name: `Page ${i + 1}`, rows, boldRows: bold }
    })
    if (!sheets.some((s) => s.rows.length)) throw new Error(emptyScans ? 'This PDF is scanned. Turn on "Read scanned pages" to get the tables.' : 'No text found in this PDF.')
    return { bytes: buildXlsx(sheets), name: `${base}.xlsx`, mime: MIME.xlsx, note: note || `${plural(sheets.length, 'sheet')}, one per page` }
  }

  // text
  // pages are separated by a blank line
  const text = pages
    .map((p) => pageToText(p.lines).trim())
    .filter(Boolean)
    .join('\n\n')
  if (!text) throw new Error(emptyScans ? 'This PDF is scanned. Turn on "Read scanned pages" to get the text.' : 'No text found in this PDF.')
  // a byte-order mark helps old Windows Notepad show Tamil correctly
  const bytes = new TextEncoder().encode('﻿' + text)
  return { bytes, name: `${base}.txt`, mime: MIME.txt, note: note || 'Unicode text' }
}

/** Lines, curves and text of every page -> one AutoCAD DXF drawing in the chosen version. */
async function pdfToCad(info: PdfInfo, base: string, opts: FromPdfOptions, progress: Progress, stopped: () => boolean): Promise<Output> {
  const version = cadVersion(opts.cadVersion ?? '')
  const pages: CadPage[] = []
  let emptyScans = 0
  for (let n = 1; n <= info.pages; n++) {
    if (stopped()) throw new Error('Stopped.')
    progress(info.pages > 1 ? ` page ${n} of ${info.pages}` : '')
    const page = await info.doc.getPage(n)
    const vp = page.getViewport({ scale: 1, rotation: page.rotate })
    const t = vp.transform as [number, number, number, number, number, number]
    // PDF space -> page as seen (y down) -> CAD (y up)
    const toPage = ([x, y]: Pt): Pt => [t[0] * x + t[2] * y + t[4], vp.height - (t[1] * x + t[3] * y + t[5])]
    const ol = await page.getOperatorList()
    const shapes = shapesFromOperators(ol.fnArray, ol.argsArray, OPS as unknown as OpsTable, toPage)
    const tc = await page.getTextContent()
    for (const it of tc.items) {
      if (!('str' in it)) continue
      const s = textShape(it.str, it.transform as [number, number, number, number, number, number], t, vp.height)
      if (s) shapes.push(s)
    }
    if (!shapes.length && info.scanned.includes(n)) emptyScans++
    pages.push({ width: vp.width, height: vp.height, shapes })
    page.cleanup()
  }
  if (!pages.some((p) => p.shapes.length))
    throw new Error(emptyScans ? 'This PDF is a scan (a picture of the drawing), so it has no lines to convert. PDF to AutoCAD needs a PDF saved from a CAD program or drawing app.' : 'No lines or text found in this PDF.')
  progress(' writing the drawing')
  const dxf = writeDxf(pages, { code: version.code, unit: opts.cadUnit ?? 'mm', scale: opts.cadScale ?? 1 })
  const c = dxf.counts
  const parts = [`${version.label} (${version.code})`, plural(c.lines + c.fills, 'line'), c.circles ? plural(c.circles, 'circle') : '', c.texts ? plural(c.texts, 'text') : '']
  if (emptyScans) parts.push(`${plural(emptyScans, 'scanned page')} left empty`)
  return { bytes: dxfBytes(dxf.text), name: `${base} AutoCAD ${version.id}.dxf`, mime: MIME.dxf, note: parts.filter(Boolean).join(' · ') }
}

export function stopReading() {
  return stopOcr()
}

// ============================== something -> PDF ==============================

/** Helpful words for formats the "to PDF" tools cannot read. */
const OLD_FORMATS: Record<string, string> = {
  doc: 'Old .doc files are not supported. Open it in Word, WPS or Google Docs and save it as .docx first.',
  xls: 'Old .xls files are not supported. Open it in Excel, WPS or Google Sheets and save it as .xlsx first.',
  ppt: 'Old .ppt files are not supported. Open it in PowerPoint, WPS or Google Slides and save it as .pptx first.',
  odt: 'OpenDocument files are not supported yet. Save it as .docx first.',
  ods: 'OpenDocument files are not supported yet. Save it as .xlsx first.',
  odp: 'OpenDocument files are not supported yet. Save it as .pptx first.',
}

export async function convertToPdf(kind: ToPdf, file: File, progress: Progress): Promise<Output> {
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? '').toLowerCase()
  if (OLD_FORMATS[ext]) throw new Error(OLD_FORMATS[ext])
  const bytes = new Uint8Array(await file.arrayBuffer())
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  if ((kind === 'word' || kind === 'ppt' || (kind === 'excel' && ext !== 'csv')) && !isZip) {
    // .docx/.xlsx/.pptx are zip files; anything else here is the old binary format or not an Office file
    const old = kind === 'word' ? 'doc' : kind === 'excel' ? 'xls' : 'ppt'
    throw new Error(bytes[0] === 0xd0 && bytes[1] === 0xcf ? OLD_FORMATS[old] : 'This is not a real Office file, or it is damaged.')
  }
  progress(' loading fonts')
  const fonts = await loadTamilFonts()
  progress(' laying out the pages')
  const title = baseName(file.name)
  const r =
    kind === 'word'
      ? await docxToPdf(bytes, fonts, title)
      : kind === 'excel'
        ? ext === 'csv'
          ? await csvToPdf(bytes, fonts, title)
          : await xlsxToPdf(bytes, fonts, title)
        : kind === 'ppt'
          ? await pptxToPdf(bytes, fonts).then((x) => ({ bytes: x.bytes, pages: x.slides, skipped: x.skipped }))
          : await textToPdf(bytes, fonts, title)
  const skipped = r.skipped.length ? ` · not shown: ${r.skipped.join(', ')}` : ''
  return { bytes: r.bytes, name: `${title}.pdf`, mime: MIME.pdf, note: `${plural(r.pages, kind === 'ppt' ? 'slide' : 'page')}${skipped}` }
}
