/**
 * Pure helpers for editing text that already exists in a PDF.
 *
 * PDFs don't store "paragraphs" you can rewrite safely (fonts are usually
 * subset and re-encoded), so editing works like this:
 *   1. pdf.js tells us where each run of text is drawn (getTextContent).
 *   2. On save we paint over the original run with the page's background
 *      colour and draw the new text at the same baseline, size and colour.
 * No browser APIs here, so everything is unit-testable in Node.
 */
import type { FontKey } from './pdf'

export type RGB = [number, number, number] // 0..1

type Matrix = number[] // [a, b, c, d, e, f]

/** Same as pdf.js Util.transform: m1 × m2. */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

/** How far above / below the baseline a line of text reaches, as a ratio of font size. */
const ASCENT = 0.92
const DESCENT = 0.26

export interface TextRun {
  /** baseline start, display frame (points, origin top-left) */
  baseX: number
  baseY: number
  size: number
  /** area to cover so the original text disappears */
  box: { x: number; y: number; w: number; h: number }
}

/**
 * Turn a pdf.js text item into display-frame geometry.
 * `viewportTransform` must come from a scale-1 viewport with the page's rotation.
 * Returns null for runs we can't edit cleanly (vertical/rotated/empty).
 */
export function textRunGeometry(
  itemTransform: Matrix,
  width: number,
  viewportTransform: Matrix,
): TextRun | null {
  const m = multiply(viewportTransform, itemTransform)
  const size = Math.hypot(m[2], m[3])
  // Only upright, left-to-right text as the user sees it
  const upright = m[0] > 0 && m[3] < 0 && Math.abs(m[1]) < m[0] * 0.02 && Math.abs(m[2]) < size * 0.02
  if (!upright || size < 1 || width <= 0) return null
  const baseX = m[4]
  const baseY = m[5]
  const pad = Math.max(0.5, size * 0.04)
  return {
    baseX,
    baseY,
    size,
    box: {
      x: baseX - pad,
      y: baseY - size * ASCENT - pad,
      w: width + pad * 2,
      h: size * (ASCENT + DESCENT) + pad * 2,
    },
  }
}

/** Pick the closest of pdf-lib's standard fonts. */
export function guessFont(fontFamily: string | undefined, bold: boolean): FontKey {
  const f = (fontFamily || '').toLowerCase()
  const family = /mono|courier|consol/.test(f) ? 'mono' : /serif/.test(f) && !/sans/.test(f) ? 'serif' : 'sans'
  return (bold ? `${family}Bold` : family) as FontKey
}

/**
 * Guess background and text colour from rendered pixels (RGBA) of a region
 * slightly bigger than the text box. Background = median of the region's
 * border, text = the pixel that differs most from the background.
 */
export function pickColors(rgba: ArrayLike<number>, w: number, h: number): { bg: RGB; fg: RGB } {
  const border: number[][] = [[], [], []]
  const px = (x: number, y: number) => {
    const i = (y * w + x) * 4
    return [rgba[i], rgba[i + 1], rgba[i + 2]]
  }
  for (let x = 0; x < w; x++) {
    for (const y of [0, h - 1]) px(x, y).forEach((v, c) => border[c].push(v))
  }
  for (let y = 1; y < h - 1; y++) {
    for (const x of [0, w - 1]) px(x, y).forEach((v, c) => border[c].push(v))
  }
  const median = (a: number[]) => {
    const s = [...a].sort((p, q) => p - q)
    return s.length ? s[s.length >> 1] : 255
  }
  const bg = border.map(median)

  let best = bg
  let bestDist = -1
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = px(x, y)
      const d = (p[0] - bg[0]) ** 2 + (p[1] - bg[1]) ** 2 + (p[2] - bg[2]) ** 2
      if (d > bestDist) {
        bestDist = d
        best = p
      }
    }
  }
  // Nothing stands out (e.g. text not rendered): use black or white for contrast
  if (bestDist < 40 ** 2) {
    const light = bg[0] + bg[1] + bg[2] > 382
    best = light ? [17, 17, 17] : [255, 255, 255]
  }
  const toRgb = (p: number[]) => p.map((v) => Math.round((v / 255) * 1000) / 1000) as RGB
  return { bg: toRgb(bg), fg: toRgb(best) }
}

export const cssColor = ([r, g, b]: RGB) =>
  `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`

// "PDFMate Tamil" (index.css) is the same font the saved PDF uses for Tamil
const SANS = 'Helvetica, Arial, "PDFMate Tamil", sans-serif'
const SERIF = '"Times New Roman", Times, "PDFMate Tamil", serif'
const MONO = '"Courier New", Courier, "PDFMate Tamil", monospace'

export const CSS_FONTS: Record<FontKey, { family: string; weight: number }> = {
  sans: { family: SANS, weight: 400 },
  sansBold: { family: SANS, weight: 700 },
  serif: { family: SERIF, weight: 400 },
  serifBold: { family: SERIF, weight: 700 },
  mono: { family: MONO, weight: 400 },
  monoBold: { family: MONO, weight: 700 },
}
