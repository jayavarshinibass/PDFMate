/**
 * ID card copy on A4: front and back of an Aadhaar / PAN / voter ID / licence at real card size
 * (ID-1: 85.6 x 53.98 mm), ready for a print or Xerox shop. Pure pdf-lib.
 */
import { PDFDocument, rgb, type PDFImage } from 'pdf-lib'
import type { Bytes } from './pdf.ts'

const MM = 72 / 25.4
export const CARD = { w: 85.6 * MM, h: 53.98 * MM }
const A4 = { w: 595.28, h: 841.89 }
const GAP = 8 * MM
const MARGIN = 14 * MM

export interface CardLayout {
  /** back below the front, or next to it (fold in the middle) */
  layout: 'stack' | 'side'
  /** how many sets on the page */
  copies: 1 | 2 | 4
  /** thin grey line around each card, to cut along */
  cutLines: boolean
}

/** Where each card goes (PDF points, origin bottom-left). Exported for tests. */
export function cardPositions(hasBack: boolean, opts: Pick<CardLayout, 'layout' | 'copies'>) {
  const set = !hasBack
    ? { w: CARD.w, h: CARD.h }
    : opts.layout === 'side'
      ? { w: CARD.w * 2 + GAP, h: CARD.h }
      : { w: CARD.w, h: CARD.h * 2 + GAP }
  // sets go in a grid: as many columns as fit, filled row by row from the top
  const cols = Math.max(1, Math.min(opts.copies, Math.floor((A4.w - 2 * MARGIN + GAP) / (set.w + GAP))))
  const rows = Math.ceil(opts.copies / cols)
  if (rows * set.h + (rows - 1) * GAP * 1.5 > A4.h - 2 * MARGIN) throw new Error('That many copies do not fit on one A4 page.')
  const gridW = cols * set.w + (cols - 1) * GAP
  const left = (A4.w - gridW) / 2
  const out: { side: 'front' | 'back'; x: number; y: number }[] = []
  for (let n = 0; n < opts.copies; n++) {
    const c = n % cols
    const r = Math.floor(n / cols)
    const x = left + c * (set.w + GAP)
    const top = A4.h - MARGIN - r * (set.h + GAP * 1.5)
    out.push({ side: 'front', x, y: top - CARD.h })
    if (hasBack) {
      if (opts.layout === 'side') out.push({ side: 'back', x: x + CARD.w + GAP, y: top - CARD.h })
      else out.push({ side: 'back', x, y: top - CARD.h * 2 - GAP })
    }
  }
  return out
}

/** front/back: JPEG bytes of the straightened card (any size; drawn at real card size). */
export async function cardsToA4(front: Bytes, back: Bytes | null, opts: CardLayout): Promise<Bytes> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([A4.w, A4.h])
  const img: Record<'front' | 'back', PDFImage | null> = {
    front: await doc.embedJpg(front),
    back: back ? await doc.embedJpg(back) : null,
  }
  for (const p of cardPositions(!!back, opts)) {
    const image = img[p.side]
    if (!image) continue
    page.drawImage(image, { x: p.x, y: p.y, width: CARD.w, height: CARD.h })
    if (opts.cutLines) {
      page.drawRectangle({ x: p.x, y: p.y, width: CARD.w, height: CARD.h, borderColor: rgb(0.72, 0.72, 0.75), borderWidth: 0.5, borderDashArray: [3, 2] })
    }
  }
  doc.setTitle('ID card copy')
  doc.setProducer('PDFMate')
  doc.setCreator('PDFMate')
  return doc.save()
}

/** Set the DPI written in a JPEG's JFIF header (some portals check it). Adds the header if missing. */
export function setJpegDpi(jpeg: Bytes, dpi: number): Bytes {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg
  const d = Math.max(1, Math.min(65535, Math.round(dpi)))
  const isJfif = jpeg[2] === 0xff && jpeg[3] === 0xe0 && String.fromCharCode(...jpeg.subarray(6, 10)) === 'JFIF'
  if (isJfif) {
    const out = jpeg.slice()
    out[13] = 1 // units: dots per inch
    out[14] = d >> 8
    out[15] = d & 255
    out[16] = d >> 8
    out[17] = d & 255
    return out
  }
  const app0 = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 255, d >> 8, d & 255, 0, 0])
  const out = new Uint8Array(jpeg.length + app0.length)
  out.set(jpeg.subarray(0, 2))
  out.set(app0, 2)
  out.set(jpeg.subarray(2), 2 + app0.length)
  return out
}
