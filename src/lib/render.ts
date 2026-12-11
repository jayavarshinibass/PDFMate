/** Browser-side helpers that use pdf.js (rendering) and canvas. */
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { jpegPagesToPdf, type Bytes, type ExtraFonts, type ImageInput } from './pdf'
import { setJpegDpi } from './idcard'
import {
  coverCrop,
  GOOD_QUALITY,
  highestQualityUnder,
  nextSmallerScale,
  pickBest,
  PDF_QUALITIES,
  PDF_SCALES,
  sharperScaleFits,
} from './target'
import tamilUrl from '../assets/fonts/NotoSansTamil-Regular.ttf?url'
import tamilBoldUrl from '../assets/fonts/NotoSansTamil-Bold.ttf?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type { PDFDocumentProxy }

/** Open a PDF for rendering. pdf.js takes ownership of the buffer, so pass a copy. */
export async function openForRender(
  bytes: Bytes,
  password?: string,
  opts: { fontNames?: boolean } = {},
): Promise<PDFDocumentProxy> {
  // fontExtraProperties makes pdf.js keep each font's real name (e.g. "Bamini")
  return pdfjs.getDocument({ data: bytes.slice(), password, fontExtraProperties: !!opts.fontNames }).promise
}

/** pdf.js error for a missing or wrong password. */
export function passwordProblem(e: unknown): 'need' | 'wrong' | null {
  if (!(e instanceof Error) || e.name !== 'PasswordException') return null
  const code = (e as Error & { code?: number }).code
  return code === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? 'wrong' : 'need'
}

/** Render one page (1-based) to a canvas at a given CSS width. */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  cssWidth: number,
  extraRotation = 0,
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNumber)
  const base = page.getViewport({ scale: 1, rotation: page.rotate + extraRotation })
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const viewport = page.getViewport({
    scale: (cssWidth / base.width) * dpr,
    rotation: page.rotate + extraRotation,
  })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  await page.render({ canvas, viewport }).promise
  return canvas
}

export async function renderThumb(doc: PDFDocumentProxy, pageNumber: number, width = 160) {
  const canvas = await renderPage(doc, pageNumber, width)
  return canvas.toDataURL('image/jpeg', 0.8)
}

export function canvasToBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Bytes> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) return reject(new Error('Could not encode image.'))
        resolve(new Uint8Array(await blob.arrayBuffer()))
      },
      type,
      quality,
    )
  })
}

export const COMPRESS_LEVELS = {
  low: { label: 'Small file (lower quality)', scale: 1.0, quality: 0.5 },
  medium: { label: 'Balanced', scale: 1.5, quality: 0.65 },
  high: { label: 'Better quality', scale: 2.0, quality: 0.8 },
} as const

export type CompressLevel = keyof typeof COMPRESS_LEVELS

/**
 * Compress by re-rendering each page as a JPEG image.
 * Works well for scanned documents and photo-heavy PDFs.
 * Note: text in the output is no longer selectable.
 */
export async function compressPdf(
  bytes: Bytes,
  level: CompressLevel,
  onProgress?: (done: number, total: number) => void,
): Promise<Bytes> {
  const { scale, quality } = COMPRESS_LEVELS[level]
  const doc = await openForRender(bytes)
  const pages: { jpeg: Bytes; widthPt: number; heightPt: number }[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const pt = page.getViewport({ scale: 1, rotation: page.rotate })
    const viewport = page.getViewport({ scale, rotation: page.rotate })
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, viewport }).promise
    pages.push({ jpeg: await canvasToBytes(canvas, 'image/jpeg', quality), widthPt: pt.width, heightPt: pt.height })
    canvas.width = canvas.height = 0 // free memory on phones
    onProgress?.(i, doc.numPages)
  }
  await doc.loadingTask.destroy()
  return jpegPagesToPdf(pages)
}

/**
 * Read any image the browser understands (jpg, png, webp, heic on iOS...),
 * fix camera rotation, downscale huge photos and return JPEG bytes.
 */
export async function prepareImage(file: File, maxSide = 2400): Promise<ImageInput> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * ratio)
  const h = Math.round(bitmap.height * ratio)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff' // transparent PNGs get a white background
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  const bytes = await canvasToBytes(canvas, 'image/jpeg', 0.9)
  // Page size in points: treat the image as 150 DPI so "fit" pages are a sensible size
  return { bytes, type: 'jpg', width: (w * 72) / 150, height: (h * 72) / 150 }
}

/** Turn a canvas grey in place (scanned certificates get noticeably smaller). */
function toGrayscale(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
    d[i] = d[i + 1] = d[i + 2] = y
  }
  ctx.putImageData(img, 0, 0)
}

export interface TargetResult {
  bytes: Bytes
  fits: boolean
  /** the original was already small enough and is returned untouched */
  untouched?: boolean
  /** PDF: render scale used (1 = 72 DPI) */
  scale?: number
  quality?: number
  width?: number
  height?: number
}

/**
 * Compress a PDF so it is at most `maxBytes`, as sharp as possible.
 * Each try renders every page once at one scale and encodes it at a few
 * JPEG qualities, then picks the best quality that fits. Usually 1-3 tries.
 */
export async function compressPdfToTarget(
  bytes: Bytes,
  maxBytes: number,
  opts: { grayscale?: boolean } = {},
  onProgress?: (msg: string) => void,
): Promise<TargetResult> {
  if (bytes.length <= maxBytes && !opts.grayscale) return { bytes, fits: true, untouched: true }

  const doc = await openForRender(bytes)
  try {
    let index = PDF_SCALES.indexOf(1.3) // ~94 DPI: sharp enough for text, a good first guess
    const tried = new Set<number>()
    const fits: TargetResult[] = []
    let smallest: TargetResult | null = null // fallback if nothing fits

    for (let attempt = 1; index >= 0 && !tried.has(index); attempt++) {
      tried.add(index)
      const scale = PDF_SCALES[index]
      const pages: { jpegs: Bytes[]; widthPt: number; heightPt: number }[] = []
      for (let i = 1; i <= doc.numPages; i++) {
        onProgress?.(`try ${attempt}, page ${i} of ${doc.numPages}`)
        const page = await doc.getPage(i)
        const pt = page.getViewport({ scale: 1, rotation: page.rotate })
        const viewport = page.getViewport({ scale, rotation: page.rotate })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvas, viewport }).promise
        if (opts.grayscale) toGrayscale(canvas)
        const jpegs: Bytes[] = []
        for (const q of PDF_QUALITIES) jpegs.push(await canvasToBytes(canvas, 'image/jpeg', q))
        canvas.width = canvas.height = 0 // free memory on phones
        pages.push({ jpegs, widthPt: pt.width, heightPt: pt.height })
      }

      // Best quality at this scale whose real PDF fits
      let fitted: TargetResult | null = null
      let lowest: Bytes | null = null
      for (let qi = 0; qi < PDF_QUALITIES.length; qi++) {
        const total = pages.reduce((n, p) => n + p.jpegs[qi].length, 0)
        const isLast = qi === PDF_QUALITIES.length - 1
        if (total > maxBytes && !isLast) continue // can't fit: skip building it
        const pdf = await jpegPagesToPdf(pages.map((p) => ({ jpeg: p.jpegs[qi], widthPt: p.widthPt, heightPt: p.heightPt })))
        if (pdf.length <= maxBytes) {
          fitted = { bytes: pdf, fits: true, scale, quality: PDF_QUALITIES[qi] }
          break
        }
        if (isLast) lowest = pdf
      }

      if (fitted) {
        fits.push(fitted)
        // Lots of room left at top quality? A sharper scale may fit too.
        const roomy = fitted.quality === PDF_QUALITIES[0] && sharperScaleFits(index, fitted.bytes.length, maxBytes)
        // Fits only at blocky quality? One step less sharp may look cleaner.
        const blocky = (fitted.quality ?? 0) < GOOD_QUALITY && index + 1 < PDF_SCALES.length
        if (roomy && !tried.has(index - 1)) index -= 1
        else if (blocky && !tried.has(index + 1)) index += 1
        else break
      } else {
        if (lowest && (!smallest || lowest.length < smallest.bytes.length)) {
          smallest = { bytes: lowest, fits: false, scale, quality: PDF_QUALITIES[PDF_QUALITIES.length - 1] }
        }
        if (fits.length) break // a sharper scale already fit
        index = nextSmallerScale(index, lowest?.length ?? Infinity, maxBytes)
      }
    }
    return pickBest(fits) ?? smallest ?? { bytes, fits: false, untouched: true }
  } finally {
    await doc.loadingTask.destroy()
  }
}

/** Share of the photo's height taken by a name/date strip with this many lines. */
export const captionStrip = (lines: number) => (lines ? Math.min(0.32, 0.03 + 0.11 * lines) : 0)

/**
 * Make a JPG photo/signature that fits a portal's size range.
 * With width+height it is centre-cropped and resized to exactly that size;
 * otherwise it keeps its shape and is scaled down only if needed.
 */
export async function imageToTarget(
  file: File,
  opts: {
    maxBytes: number
    minBytes?: number
    width?: number
    height?: number
    grayscale?: boolean
    /** part of the picture to use, as fractions 0..1 of its width/height (default: centre crop) */
    crop?: { x: number; y: number; w: number; h: number }
    /** lines printed on a white strip at the bottom (name and date for exam photos) */
    caption?: string[]
    /** written into the JPEG header so print sizes in cm come out right */
    dpi?: number
  },
): Promise<TargetResult & { tooSmall?: boolean }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const fixed = !!(opts.width && opts.height)
    const lines = (opts.caption ?? []).map((l) => l.trim()).filter(Boolean)
    const stripFrac = captionStrip(lines.length)
    // canvas only uses a web font once it has loaded (the bundled Tamil font, for Tamil names)
    if (lines.length) await document.fonts?.load('700 20px "PDFMate Tamil"', lines.join(' ')).catch(() => {})
    const c = opts.crop
    const crop = c
      ? {
          sx: Math.round(c.x * bitmap.width),
          sy: Math.round(c.y * bitmap.height),
          sw: Math.max(1, Math.round(c.w * bitmap.width)),
          sh: Math.max(1, Math.round(c.h * bitmap.height)),
        }
      : fixed
        ? coverCrop(bitmap.width, bitmap.height, opts.width!, Math.round(opts.height! * (1 - stripFrac)))
        : { sx: 0, sy: 0, sw: bitmap.width, sh: bitmap.height }
    let w = fixed ? opts.width! : bitmap.width
    let h = fixed ? opts.height! : bitmap.height
    const cap = 1600 / Math.max(w, h) // photos straight from a phone camera are huge
    if (!fixed && cap < 1) {
      w = Math.round(w * cap)
      h = Math.round(h * cap)
    }

    const draw = (dw: number, dh: number) => {
      const canvas = document.createElement('canvas')
      canvas.width = dw
      canvas.height = dh
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff' // transparent PNG signatures get a white background
      ctx.fillRect(0, 0, dw, dh)
      ctx.imageSmoothingQuality = 'high'
      const strip = Math.round(dh * stripFrac)
      ctx.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, dw, dh - strip)
      if (strip) {
        // name / date strip: black text centred on white, each line shrunk to fit the width
        ctx.fillStyle = '#000'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const lineH = strip / lines.length
        lines.forEach((text, i) => {
          let size = lineH * 0.72
          const font = (px: number) => `700 ${px}px Arial, "PDFMate Tamil", sans-serif`
          ctx.font = font(size)
          const wide = ctx.measureText(text).width
          if (wide > dw * 0.94) size *= (dw * 0.94) / wide
          ctx.font = font(size)
          ctx.fillText(text, dw / 2, dh - strip + lineH * (i + 0.5))
        })
      }
      if (opts.grayscale) toGrayscale(canvas)
      return canvas
    }
    const encoder = (canvas: HTMLCanvasElement) => async (q: number) => {
      let bytes = await canvasToBytes(canvas, 'image/jpeg', q)
      if (opts.dpi) bytes = setJpegDpi(bytes, opts.dpi)
      return { bytes, size: bytes.length }
    }

    for (let i = 0; i < 10; i++) {
      const canvas = draw(w, h)
      const r = await highestQualityUnder(encoder(canvas), opts.maxBytes)
      if (r.fits || fixed || Math.max(w, h) < 120) {
        let { bytes } = r.result
        let quality = r.quality
        // Under the minimum even at our top quality: use full quality
        if (r.fits && opts.minBytes && bytes.length < opts.minBytes) {
          const full = await encoder(canvas)(1).then((r) => r.bytes)
          if (full.length <= opts.maxBytes) {
            bytes = full
            quality = 1
          }
        }
        return {
          bytes,
          fits: r.fits,
          quality,
          width: w,
          height: h,
          tooSmall: !!opts.minBytes && bytes.length < opts.minBytes,
        }
      }
      // Too big even at low quality: shrink the picture and try again
      const shrink = Math.min(0.85, Math.sqrt(opts.maxBytes / r.result.size) * 0.95)
      w = Math.max(1, Math.round(w * shrink))
      h = Math.max(1, Math.round(h * shrink))
    }
    throw new Error('Could not make this image small enough.')
  } finally {
    bitmap.close()
  }
}

let tamilFonts: Promise<ExtraFonts> | null = null

/** Load the bundled Tamil fonts (once; they ship inside the app, no network). */
export function loadTamilFonts(): Promise<ExtraFonts> {
  const get = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer())
  tamilFonts ??= Promise.all([get(tamilUrl), get(tamilBoldUrl)])
    .then(([tamil, tamilBold]) => ({ tamil, tamilBold }))
    .catch((e) => {
      tamilFonts = null // allow a retry
      throw e
    })
  return tamilFonts
}

export function dataUrlToBytes(dataUrl: string): Bytes {
  const b64 = dataUrl.split(',')[1]
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
