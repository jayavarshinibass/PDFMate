/**
 * Browser side of camera scanning: decode a photo, find the page, straighten and clean it, and
 * encode the result as JPEG. The maths lives in scan.ts (pure, unit-tested).
 */
import { canvasToBytes } from './render'
import type { Bytes } from './pdf'
import { detectQuad, enhance, quadSize, rotateQuarter, warp, type Enhance, type Img, type Quad } from './scan'

export interface Photo {
  /** the decoded picture, camera rotation applied, at most `maxSide` pixels */
  img: Img
  /** a small preview to show on screen */
  url: string
}

function toCanvas(img: Img) {
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  c.getContext('2d')!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0)
  return c
}

/** Draw a bitmap into a canvas no bigger than maxSide and read its pixels. */
function pixels(source: ImageBitmap | HTMLCanvasElement, maxSide: number): Img {
  const r = Math.min(1, maxSide / Math.max(source.width, source.height))
  const w = Math.max(1, Math.round(source.width * r))
  const h = Math.max(1, Math.round(source.height * r))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h)
  return { data: d.data, width: w, height: h }
}

export async function loadPhoto(file: Blob, maxSide = 2200): Promise<Photo> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const img = pixels(bitmap, maxSide)
    const preview = pixels(bitmap, 900)
    const blob = await new Promise<Blob>((ok, fail) => toCanvas(preview).toBlob((b) => (b ? ok(b) : fail(new Error('Could not read this photo.'))), 'image/jpeg', 0.85))
    return { img, url: URL.createObjectURL(blob) }
  } finally {
    bitmap.close()
  }
}

/** Find the paper / card (works on a small copy, so it's quick). */
export function findPage(img: Img): Quad {
  const small = pixels(toCanvas(img), 420)
  return detectQuad(small)
}

/**
 * Straighten the area inside `quad`, clean it and return a JPEG.
 * `aspect` (width ÷ height) forces a shape, e.g. an ID card; otherwise the photo's own proportions are used.
 */
export async function straighten(
  photo: Img,
  quad: Quad,
  opts: { mode: Enhance; turns?: number; aspect?: number; maxSide?: number; quality?: number },
): Promise<{ jpeg: Bytes; width: number; height: number }> {
  let { w, h } = quadSize(quad, photo.width, photo.height)
  if (opts.aspect) {
    // keep the area, change the shape
    const area = w * h
    w = Math.sqrt(area * opts.aspect)
    h = w / opts.aspect
  }
  const cap = (opts.maxSide ?? 2000) / Math.max(w, h)
  if (cap < 1) {
    w *= cap
    h *= cap
  }
  const flat = warp(photo, quad, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)))
  const out = rotateQuarter(enhance(flat, opts.mode), opts.turns ?? 0)
  const jpeg = await canvasToBytes(toCanvas(out), 'image/jpeg', opts.quality ?? (opts.mode === 'bw' ? 0.7 : 0.82))
  return { jpeg, width: out.width, height: out.height }
}
