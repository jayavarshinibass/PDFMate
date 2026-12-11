/**
 * Offline OCR in the browser: Tesseract (WebAssembly) in a web worker,
 * with Tamil + English models bundled in the app (see vite.config.ts).
 * Nothing is downloaded and no page leaves the device.
 */
import { createWorker, OEM, type Worker } from 'tesseract.js'
import { PDFDocument } from 'pdf-lib'
import type { Bytes } from './pdf'
import { addTextLayer, invert, pageFromBlocks, type Matrix, type OcrPage, type TesseractBlock } from './ocrLayer'
import type { PDFDocumentProxy } from './render'

export type OcrLang = 'tam+eng' | 'eng' | 'tam'
export const OCR_LANGS: { id: OcrLang; label: string }[] = [
  { id: 'tam+eng', label: 'தமிழ் + English' },
  { id: 'eng', label: 'English' },
  { id: 'tam', label: 'தமிழ்' },
]

export interface OcrProgress {
  /** e.g. "Loading Tamil model" / "Reading text" */
  status: string
  /** 0-1 within the current step */
  progress: number
}

let onProgress: ((p: OcrProgress) => void) | null = null
let engine: Promise<{ worker: Worker; lang: OcrLang }> | null = null

const asset = (name: string) => new URL(`ocr/${name}`, document.baseURI).href

// Same check as wasm-feature-detect: does this WebView support WASM SIMD?
function hasSimd(): boolean {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]))
  } catch {
    return false
  }
}

const STATUS: Record<string, string> = {
  'loading tesseract core': 'Starting OCR',
  'initializing tesseract': 'Starting OCR',
  'loading language traineddata': 'Loading language model',
  'initializing api': 'Starting OCR',
  'recognizing text': 'Reading text',
}

async function getWorker(lang: OcrLang): Promise<Worker> {
  if (engine) {
    const e = await engine.catch(() => null)
    if (e && e.lang === lang) return e.worker
    if (e) {
      engine = e.worker.reinitialize(lang, OEM.LSTM_ONLY).then(() => ({ worker: e.worker, lang }))
      return (await engine).worker
    }
  }
  engine = createWorker(lang, OEM.LSTM_ONLY, {
    workerPath: asset('worker.min.js'),
    corePath: asset(hasSimd() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
    langPath: asset('').replace(/\/$/, ''),
    gzip: true,
    cacheMethod: 'none', // the models are already on the device
    logger: (m: { status: string; progress: number }) => onProgress?.({ status: STATUS[m.status] ?? 'Working', progress: m.progress }),
    errorHandler: () => {},
  }).then((worker) => ({ worker, lang }))
  try {
    return (await engine).worker
  } catch (e) {
    engine = null
    throw new Error(`Could not start OCR on this device (${e instanceof Error ? e.message : String(e)}).`)
  }
}

/** Free the OCR worker's memory (~100 MB) when a tool closes. */
export async function stopOcr() {
  const e = await engine?.catch(() => null)
  engine = null
  await e?.worker.terminate()
}

/** Read the text in an image/canvas. */
export async function ocrImage(image: HTMLCanvasElement, lang: OcrLang, progress?: (p: OcrProgress) => void): Promise<OcrPage> {
  onProgress = progress ?? null
  try {
    const worker = await getWorker(lang)
    const { data } = await worker.recognize(image, {}, { blocks: true, text: false })
    return pageFromBlocks(data.blocks as unknown as TesseractBlock[], image.width, image.height)
  } finally {
    onProgress = null
  }
}

export interface PdfPageOcr {
  ocr: OcrPage
  /** image pixel -> display point (the frame MaskTool and pdf.js viewports use at scale 1) */
  pxPerPoint: number
  /** image pixel -> PDF user space (for the text layer) */
  toPdf: Matrix
}

/** Render one PDF page sharp enough for OCR (~250-300 DPI) and read it. */
export async function ocrPdfPage(doc: PDFDocumentProxy, pageNumber: number, lang: OcrLang, progress?: (p: OcrProgress) => void): Promise<PdfPageOcr> {
  const page = await doc.getPage(pageNumber)
  const base = page.getViewport({ scale: 1, rotation: page.rotate })
  const scale = Math.min(300 / 72, 3000 / Math.max(base.width, base.height))
  const viewport = page.getViewport({ scale, rotation: page.rotate })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, viewport }).promise
  try {
    const ocr = await ocrImage(canvas, lang, progress)
    return { ocr, pxPerPoint: scale, toPdf: invert(viewport.transform as Matrix) }
  } finally {
    canvas.width = canvas.height = 0 // release memory right away on phones
  }
}

/** Characters of real text on a page (0 = scan/photo). */
export async function pageTextLength(doc: PDFDocumentProxy, pageNumber: number): Promise<number> {
  const tc = await (await doc.getPage(pageNumber)).getTextContent()
  return tc.items.reduce((n, it) => n + ('str' in it ? it.str.trim().length : 0), 0)
}

/** Add invisible OCR text to the original pages. Everything else is kept as it was. */
export async function buildSearchablePdf(bytes: Bytes, pages: Map<number, PdfPageOcr>): Promise<{ bytes: Bytes; words: number }> {
  const pdf = await PDFDocument.load(bytes)
  let words = 0
  for (const [n, r] of pages) words += addTextLayer(pdf, pdf.getPage(n - 1), r.ocr, r.toPdf)
  return { bytes: await pdf.save(), words }
}
