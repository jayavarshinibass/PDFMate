/**
 * Aadhaar masking in the browser: find numbers with pdf.js, then build a
 * new PDF where every page that has something hidden is re-drawn as an
 * image with the mask painted in. The original digits are not in the file
 * any more (not just covered), and document info/bookmarks/attachments of
 * the original are not carried over.
 */
import { PDFDocument } from 'pdf-lib'
import type { Bytes } from './pdf'
import { boxesFor, findSensitive, joinPieces, KIND_LABELS, type ItemBox, type MaskBox, type SensitiveKind, type TextPiece } from './redact'
import { canvasToBytes, type PDFDocumentProxy } from './render'
import { pickColors, textRunGeometry } from './textedit'

export interface Found {
  id: string
  page: number // 1-based
  kind: SensitiveKind
  label: string
  /** safe preview, e.g. "XXXX XXXX 9012" */
  masked: string
  boxes: MaskBox[]
  /** false if we know it's on the page but couldn't place a box */
  located: boolean
  source: 'text' | 'form' | 'ocr'
}

export interface PageInfo {
  page: number
  width: number
  height: number
  hasText: boolean
  /** characters of real text; scans have (almost) none and need OCR */
  textChars: number
}

/** Pages with less real text than this are read with OCR. */
export const OCR_BELOW_CHARS = 40

type Annotation = { rect?: number[]; fieldValue?: unknown; contentsObj?: { str?: string }; alternativeText?: string }

function annotationStrings(a: Annotation): string[] {
  const v = a.fieldValue
  return [...(Array.isArray(v) ? v : [v]), a.contentsObj?.str, a.alternativeText].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  )
}

let measureCtx: CanvasRenderingContext2D | null = null

/** Width of every prefix of `str`, measured in a font like the PDF's. */
function measurePrefixes(str: string, family: string | undefined): number[] | undefined {
  try {
    measureCtx ??= document.createElement('canvas').getContext('2d')
    if (!measureCtx) return undefined
    const f = (family || '').toLowerCase()
    const css = /mono|courier/.test(f) ? '"Courier New", monospace' : /serif/.test(f) && !/sans/.test(f) ? '"Times New Roman", serif' : 'Helvetica, Arial, sans-serif'
    measureCtx.font = `100px ${css}`
    const out = [0]
    for (let i = 1; i <= str.length; i++) out.push(measureCtx.measureText(str.slice(0, i)).width)
    return out
  } catch {
    return undefined
  }
}

/** Find sensitive numbers on every page (text and form fields/comments). */
export async function scanPdf(doc: PDFDocumentProxy, kinds: SensitiveKind[]): Promise<{ pages: PageInfo[]; found: Found[] }> {
  const pages: PageInfo[] = []
  const found: Found[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const vp = page.getViewport({ scale: 1, rotation: page.rotate })
    const tc = await page.getTextContent()
    const pieces: TextPiece[] = []
    const geom: (ItemBox | null)[] = []
    for (const it of tc.items) {
      if (!('str' in it)) continue
      pieces.push({ str: it.str, hasEOL: it.hasEOL })
      const g = textRunGeometry(it.transform, it.width, vp.transform)
      geom.push(
        g
          ? { baseX: g.baseX, baseY: g.baseY, size: g.size, width: it.width, prefix: /\d/.test(it.str) ? measurePrefixes(it.str, tc.styles[it.fontName]?.fontFamily) : undefined }
          : null,
      )
    }
    const { text, map } = joinPieces(pieces)
    const textChars = text.replace(/\s/g, '').length
    pages.push({ page: n, width: vp.width, height: vp.height, hasText: textChars > 0, textChars })

    findSensitive(text, kinds).forEach((m, i) => {
      const { boxes, located } = boxesFor(m.maskStart, m.maskEnd, map, pieces, geom)
      found.push({ id: `${n}:t${i}`, page: n, kind: m.kind, label: KIND_LABELS[m.kind], masked: m.masked, boxes, located, source: 'text' })
    })

    // Form fields and comments can hold numbers too: hide the whole field
    const annots = (await page.getAnnotations()) as Annotation[]
    annots.forEach((a, ai) => {
      for (const s of annotationStrings(a)) {
        const ms = findSensitive(s, kinds)
        if (!ms.length || !a.rect) continue
        const t = vp.transform // PDF space -> display points
        const at = (x: number, y: number) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]
        const [x1, y1] = at(a.rect[0], a.rect[1])
        const [x2, y2] = at(a.rect[2], a.rect[3])
        const box = { x: Math.min(x1, x2) - 1, y: Math.min(y1, y2) - 1, w: Math.abs(x2 - x1) + 2, h: Math.abs(y2 - y1) + 2 }
        found.push({ id: `${n}:a${ai}`, page: n, kind: ms[0].kind, label: `${KIND_LABELS[ms[0].kind]} (form field)`, masked: ms[0].masked, boxes: [box], located: true, source: 'form' })
        break
      }
    })
  }
  return { pages, found }
}

export type MaskStyle = 'xxxx' | 'black'

/**
 * Build the masked PDF. `masks` maps 1-based page numbers to boxes in
 * display points. Pages with masks (or every page, with allAsImages or an
 * encrypted original) are rasterised; the rest are copied unchanged.
 */
export async function buildMaskedPdf(
  bytes: Bytes,
  doc: PDFDocumentProxy,
  masks: Map<number, MaskBox[]>,
  opts: { style: MaskStyle; allAsImages?: boolean },
  onProgress?: (msg: string) => void,
): Promise<Bytes> {
  let src: PDFDocument | null = null
  try {
    src = await PDFDocument.load(bytes) // throws for encrypted (e-Aadhaar) files
  } catch {
    src = null // encrypted: every page is redrawn from pdf.js instead
  }
  const out = await PDFDocument.create()
  for (let n = 1; n <= doc.numPages; n++) {
    onProgress?.(`page ${n} of ${doc.numPages}`)
    const boxes = masks.get(n) ?? []
    if (src && !opts.allAsImages && boxes.length === 0) {
      const [copied] = await out.copyPages(src, [n - 1])
      out.addPage(copied)
      continue
    }
    const page = await doc.getPage(n)
    const pt = page.getViewport({ scale: 1, rotation: page.rotate })
    const scale = Math.min(2.5, 2600 / Math.max(pt.width, pt.height)) // ~180 DPI, capped for phones
    const viewport = page.getViewport({ scale, rotation: page.rotate })
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, viewport }).promise
    for (const b of boxes) paintMask(ctx, b, scale, opts.style)
    const jpeg = await canvasToBytes(canvas, 'image/jpeg', 0.92)
    canvas.width = canvas.height = 0
    const img = await out.embedJpg(jpeg)
    const p = out.addPage([pt.width, pt.height])
    p.drawImage(img, { x: 0, y: 0, width: pt.width, height: pt.height })
  }
  return out.save()
}

function paintMask(ctx: CanvasRenderingContext2D, b: MaskBox, k: number, style: MaskStyle) {
  const x = Math.floor(b.x * k)
  const y = Math.floor(b.y * k)
  const w = Math.ceil(b.w * k)
  const h = Math.ceil(b.h * k)
  if (style === 'black' || !b.text) {
    ctx.fillStyle = '#000'
    ctx.fillRect(x, y, w, h)
    return
  }
  // "XXXX XXXX" in the page's own colours, like UIDAI's masked Aadhaar
  let bg: [number, number, number] = [1, 1, 1]
  let fg: [number, number, number] = [0.07, 0.07, 0.07]
  try {
    const x0 = Math.max(0, x - 2)
    const y0 = Math.max(0, y - 2)
    const sw = Math.min(ctx.canvas.width - x0, w + 4)
    const sh = Math.min(ctx.canvas.height - y0, h + 4)
    if (sw > 2 && sh > 2) ({ bg, fg } = pickColors(ctx.getImageData(x0, y0, sw, sh).data, sw, sh))
  } catch {
    // keep defaults
  }
  const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`
  ctx.fillStyle = css(bg)
  ctx.fillRect(x, y, w, h)
  let size = (b.size ?? b.h / 1.25) * k
  ctx.font = `${size}px Helvetica, Arial, sans-serif`
  const tw = ctx.measureText(b.text).width
  if (tw > w * 0.96) {
    size *= (w * 0.96) / tw
    ctx.font = `${size}px Helvetica, Arial, sans-serif`
  }
  ctx.fillStyle = css(fg)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'center'
  ctx.fillText(b.text, x + w / 2, y + 0.95 * (b.size ?? b.h / 1.25) * k)
}

/** Re-read a saved file and count full numbers still readable in it. */
export async function countLeftovers(doc: PDFDocumentProxy, kinds: SensitiveKind[]): Promise<number> {
  const { found } = await scanPdf(doc, kinds)
  return found.length
}
