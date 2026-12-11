/**
 * "Exam portal ready" helpers: hit an exact file-size limit.
 * Pure logic (no browser APIs) so it can be unit-tested in Node.
 */

/**
 * Portals write limits like "200 KB" but some count 1 KB = 1000 bytes and
 * others 1024. We use 1000, the stricter one, so the file passes either way.
 */
export const KB = 1000

/** "200", "200kb", "1.5 MB" -> bytes. Plain numbers are KB. Returns null if invalid. */
export function parseSize(input: string): number | null {
  const m = input.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(kb|k|mb|m)?$/)
  if (!m) return null
  const n = Number(m[1]) * (m[2]?.startsWith('m') ? 1000 * KB : KB)
  return n >= 1 * KB ? Math.floor(n) : null
}

/** 200000 -> "200 KB", 1500000 -> "1.5 MB" (same units the user typed). */
export function formatLimit(bytes: number): string {
  return bytes >= 1000 * KB ? `${+(bytes / (1000 * KB)).toFixed(2)} MB` : `${+(bytes / KB).toFixed(1)} KB`
}

/**
 * Find the highest JPEG quality whose output fits in `maxBytes`.
 * `encode` must be (roughly) increasing in size with quality.
 * Returns the best fitting result, or the smallest one with fits=false.
 */
export async function highestQualityUnder<T extends { size: number }>(
  encode: (quality: number) => Promise<T>,
  maxBytes: number,
  { lo = 0.1, hi = 0.95, steps = 7 } = {},
): Promise<{ result: T; quality: number; fits: boolean }> {
  const top = await encode(hi)
  if (top.size <= maxBytes) return { result: top, quality: hi, fits: true }
  const bottom = await encode(lo)
  if (bottom.size > maxBytes) return { result: bottom, quality: lo, fits: false }
  let best = { result: bottom, quality: lo }
  let a = lo
  let b = hi
  for (let i = 0; i < steps; i++) {
    const q = (a + b) / 2
    const r = await encode(q)
    if (r.size <= maxBytes) {
      best = { result: r, quality: q }
      a = q
    } else {
      b = q
    }
  }
  return { ...best, fits: true }
}

/** Render scales tried for PDFs (1 = 72 DPI). Higher = sharper and bigger. */
export const PDF_SCALES = [2, 1.6, 1.3, 1.1, 0.9, 0.75, 0.6, 0.5, 0.4]
/** JPEG qualities tried at each scale, best first. */
export const PDF_QUALITIES = [0.8, 0.65, 0.52, 0.4, 0.3]
/** JPEG quality below this shows blocky artefacts around text. */
export const GOOD_QUALITY = 0.45
/** Below this scale (~65 DPI) small text gets hard to read. */
export const READABLE_SCALE = 0.9

/**
 * File size grows roughly with the square of the render scale.
 * Given the size we got at `scale`, guess the next scale index worth trying.
 * Returns -1 when there is no smaller scale left.
 */
export function nextSmallerScale(index: number, gotBytes: number, maxBytes: number): number {
  const scale = PDF_SCALES[index]
  const wanted = scale * Math.sqrt(maxBytes / gotBytes) * 0.92
  for (let i = index + 1; i < PDF_SCALES.length; i++) {
    if (PDF_SCALES[i] <= wanted) return i
  }
  return index + 1 < PDF_SCALES.length ? PDF_SCALES.length - 1 : -1
}

/** Would the next sharper scale probably still fit? */
export function sharperScaleFits(index: number, gotBytes: number, maxBytes: number): boolean {
  if (index === 0) return false
  const ratio = PDF_SCALES[index - 1] / PDF_SCALES[index]
  return gotBytes * ratio * ratio * 1.08 <= maxBytes
}

/**
 * Pick the final PDF result: the sharpest one with clean (non-blocky) quality,
 * else simply the sharpest one that fits.
 */
export function pickBest<T extends { scale?: number; quality?: number }>(fits: T[]): T | null {
  const byScale = [...fits].sort((a, b) => (b.scale ?? 0) - (a.scale ?? 0))
  return byScale.find((r) => (r.quality ?? 0) >= GOOD_QUALITY) ?? byScale[0] ?? null
}

/** Centre crop (sx, sy, sw, sh) of a w×h image to the aspect ratio tw:th. */
export function coverCrop(w: number, h: number, tw: number, th: number) {
  const target = tw / th
  if (w / h > target) {
    const sw = Math.round(h * target)
    return { sx: Math.round((w - sw) / 2), sy: 0, sw, sh: h }
  }
  const sh = Math.round(w / target)
  return { sx: 0, sy: Math.round((h - sh) / 2), sw: w, sh }
}

/** Ready-made limits. Portals differ, so users can always edit them. */
export const PDF_PRESETS = [100, 200, 300, 500, 1000, 2000].map((kb) => kb * KB)

export const IMAGE_PRESETS = [
  { id: 'photo', label: 'Photo', minKb: 20, maxKb: 50 },
  { id: 'sign', label: 'Signature', minKb: 10, maxKb: 20 },
  { id: 'doc', label: 'Document scan', minKb: 50, maxKb: 300 },
] as const
