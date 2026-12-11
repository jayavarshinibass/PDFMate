/**
 * Camera scanning maths, no dependencies, no DOM (works on plain RGBA buffers, so it is
 * unit-tested in Node): find the paper in a photo, straighten it (perspective warp), and clean
 * it up (white paper, darker ink, or pure black & white).
 */
export interface Img {
  data: Uint8ClampedArray
  width: number
  height: number
}
export interface Pt {
  x: number
  y: number
}
/** top-left, top-right, bottom-right, bottom-left; 0..1 of the image size */
export type Quad = [Pt, Pt, Pt, Pt]

export const FULL_QUAD: Quad = [
  { x: 0.04, y: 0.04 },
  { x: 0.96, y: 0.04 },
  { x: 0.96, y: 0.96 },
  { x: 0.04, y: 0.96 },
]

function luminance(img: Img): Uint8Array {
  const { data, width, height } = img
  const out = new Uint8Array(width * height)
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8
  return out
}

/** Box blur (radius r) of a single-channel image, via a summed-area table. */
function boxBlur(src: Uint8Array | Float32Array, w: number, h: number, r: number): Float32Array {
  const sat = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += src[y * w + x]
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row
    }
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r)
    const y1 = Math.min(h, y + r + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(w, x + r + 1)
      const s = sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0]
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0))
    }
  }
  return out
}

function otsu(values: ArrayLike<number>): number {
  const hist = new Float64Array(256)
  for (let i = 0; i < values.length; i++) hist[Math.max(0, Math.min(255, Math.round(values[i])))]++
  const total = values.length
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]
  let sumB = 0
  let wB = 0
  let best = 0
  let threshold = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (!wB) continue
    const wF = total - wB
    if (!wF) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) ** 2
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}

/**
 * Find the paper (or card) in a photo. Best on a small copy (~400 px). The paper is the biggest
 * blob that is brighter (or darker) than its surroundings and doesn't fill the whole frame;
 * its corners are the blob's extreme points. Falls back to a frame just inside the edges.
 */
export function detectQuad(img: Img): Quad {
  const { width: w, height: h } = img
  if (w < 8 || h < 8) return FULL_QUAD
  const blurred = boxBlur(luminance(img), w, h, Math.max(1, Math.round(Math.min(w, h) / 100)))
  const t = otsu(blurred)
  let best: { area: number; quad: Quad } | null = null
  for (const bright of [true, false]) {
    const seen = new Uint8Array(w * h)
    const inMask = (i: number) => (bright ? blurred[i] > t : blurred[i] <= t)
    const stack = new Int32Array(w * h)
    for (let start = 0; start < w * h; start++) {
      if (seen[start] || !inMask(start)) continue
      let top = 0
      const visit = (j: number) => {
        if (!seen[j] && inMask(j)) {
          seen[j] = 1
          stack[top++] = j
        }
      }
      visit(start)
      let area = 0
      let tl = Infinity
      let br = -Infinity
      let tr = -Infinity
      let bl = Infinity
      const c: Pt[] = [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ]
      let edges = 0
      while (top) {
        const i = stack[--top]
        const x = i % w
        const y = (i - x) / w
        area++
        if (x === 0) edges |= 1
        if (y === 0) edges |= 2
        if (x === w - 1) edges |= 4
        if (y === h - 1) edges |= 8
        const s = x + y
        const d = x - y
        if (s < tl) [tl, c[0]] = [s, { x, y }]
        if (d > tr) [tr, c[1]] = [d, { x, y }]
        if (s > br) [br, c[2]] = [s, { x, y }]
        if (d < bl) [bl, c[3]] = [d, { x, y }]
        if (x > 0) visit(i - 1)
        if (x < w - 1) visit(i + 1)
        if (y > 0) visit(i - w)
        if (y < h - 1) visit(i + w)
      }
      const frac = area / (w * h)
      // background touches all four sides; tiny blobs are text or noise
      if (edges === 15 || frac < 0.08 || frac > 0.97) continue
      if (!best || area > best.area) {
        best = { area, quad: c.map((p) => ({ x: (p.x + 0.5) / w, y: (p.y + 0.5) / h })) as Quad }
      }
    }
  }
  if (!best || quadArea(best.quad) < 0.06) return FULL_QUAD
  return best.quad
}

export function quadArea(q: Quad): number {
  let a = 0
  for (let i = 0; i < 4; i++) {
    const p = q[i]
    const n = q[(i + 1) % 4]
    a += p.x * n.y - n.x * p.y
  }
  return Math.abs(a) / 2
}

/** Width/height of the straightened page, from the quad's edge lengths (in pixels of the photo). */
export function quadSize(q: Quad, w: number, h: number): { w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h)
  return { w: Math.max(d(q[0], q[1]), d(q[3], q[2])), h: Math.max(d(q[0], q[3]), d(q[1], q[2])) }
}

/** 3x3 homography (row-major, h8 = 1) that maps the 4 `from` points onto the 4 `to` points. */
export function homography(from: Pt[], to: Pt[]): number[] {
  const A: number[][] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < 8; c++) {
    let p = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    ;[A[c], A[p]] = [A[p], A[c]]
    const div = A[c][c] || 1e-12
    for (let k = c; k < 9; k++) A[c][k] /= div
    for (let r = 0; r < 8; r++) {
      if (r === c) continue
      const f = A[r][c]
      if (f) for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]
    }
  }
  return [...A.map((row) => row[8]), 1]
}

export function applyH(H: number[], x: number, y: number): Pt {
  const z = H[6] * x + H[7] * y + H[8]
  return { x: (H[0] * x + H[1] * y + H[2]) / z, y: (H[3] * x + H[4] * y + H[5]) / z }
}

/** Straighten: the quad of `src` becomes a `outW` x `outH` image (bilinear sampling). */
export function warp(src: Img, quad: Quad, outW: number, outH: number): Img {
  const { width: w, height: h, data } = src
  const corners = quad.map((p) => ({ x: p.x * w - 0.5, y: p.y * h - 0.5 }))
  const H = homography(
    [
      { x: 0, y: 0 },
      { x: outW - 1, y: 0 },
      { x: outW - 1, y: outH - 1 },
      { x: 0, y: outH - 1 },
    ],
    corners,
  )
  const out = new Uint8ClampedArray(outW * outH * 4)
  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      const z = H[6] * u + H[7] * v + H[8]
      let x = (H[0] * u + H[1] * v + H[2]) / z
      let y = (H[3] * u + H[4] * v + H[5]) / z
      x = Math.max(0, Math.min(w - 1.001, x))
      y = Math.max(0, Math.min(h - 1.001, y))
      const x0 = x | 0
      const y0 = y | 0
      const fx = x - x0
      const fy = y - y0
      const i00 = (y0 * w + x0) * 4
      const i10 = i00 + 4
      const i01 = i00 + w * 4
      const i11 = i01 + 4
      const o = (v * outW + u) * 4
      for (let ch = 0; ch < 3; ch++) {
        const top = data[i00 + ch] + (data[i10 + ch] - data[i00 + ch]) * fx
        const bottom = data[i01 + ch] + (data[i11 + ch] - data[i01 + ch]) * fx
        out[o + ch] = top + (bottom - top) * fy
      }
      out[o + 3] = 255
    }
  }
  return { data: out, width: outW, height: outH }
}

export type Enhance = 'original' | 'clean' | 'gray' | 'bw'

/**
 * Make a scan look like a scan. The paper's own brightness is estimated from a blurred, small copy,
 * then every pixel is divided by it: shadows and yellow light go, paper turns white, ink stays dark.
 * 'bw' turns that into pure black and white (smallest files, best for text).
 */
export function enhance(img: Img, mode: Enhance): Img {
  if (mode === 'original') return img
  const { width: w, height: h, data } = img
  const L = luminance(img)
  // background at 1/8 scale, smoothed, then read back with bilinear interpolation
  const s = 8
  const sw = Math.max(1, Math.ceil(w / s))
  const sh = Math.max(1, Math.ceil(h / s))
  const small = new Float32Array(sw * sh)
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      // the brightest of each block is paper (ink is darker): a robust local white point
      let m = 0
      for (let yy = y * s; yy < Math.min(h, y * s + s); yy++) for (let xx = x * s; xx < Math.min(w, x * s + s); xx++) m = Math.max(m, L[yy * w + xx])
      small[y * sw + x] = m
    }
  }
  const bg = boxBlur(small, sw, sh, Math.max(2, Math.round(Math.min(sw, sh) / 24)))
  const bgAt = (x: number, y: number) => {
    const fx = Math.min(sw - 1.001, Math.max(0, x / s - 0.5))
    const fy = Math.min(sh - 1.001, Math.max(0, y / s - 0.5))
    const x0 = fx | 0
    const y0 = fy | 0
    const ax = fx - x0
    const ay = fy - y0
    const a = bg[y0 * sw + x0]
    const b = bg[y0 * sw + Math.min(sw - 1, x0 + 1)]
    const c = bg[Math.min(sh - 1, y0 + 1) * sw + x0]
    const d = bg[Math.min(sh - 1, y0 + 1) * sw + Math.min(sw - 1, x0 + 1)]
    return (a + (b - a) * ax) * (1 - ay) + (c + (d - c) * ax) * ay
  }
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const o = i * 4
      const paper = Math.max(40, bgAt(x, y))
      const k = 255 / paper
      if (mode === 'bw') {
        const v = L[i] * k < 175 ? 0 : 255
        out[o] = out[o + 1] = out[o + 2] = v
      } else if (mode === 'gray') {
        const v = curve(L[i] * k)
        out[o] = out[o + 1] = out[o + 2] = v
      } else {
        out[o] = curve(data[o] * k)
        out[o + 1] = curve(data[o + 1] * k)
        out[o + 2] = curve(data[o + 2] * k)
      }
      out[o + 3] = 255
    }
  }
  return { data: out, width: w, height: h }
}

/** after whitening: near-white becomes white, ink a little darker */
function curve(v: number): number {
  if (v >= 235) return 255
  return Math.max(0, Math.min(255, (v - 25) * (255 / 210)))
}

/** Turn a picture by quarter turns clockwise (1 = 90°, 2 = 180°, 3 = 270°). */
export function rotateQuarter(img: Img, turns: number): Img {
  const t = ((turns % 4) + 4) % 4
  if (!t) return img
  const { width: w, height: h, data } = img
  const W = t === 2 ? w : h
  const H = t === 2 ? h : w
  const out = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [nx, ny] = t === 1 ? [h - 1 - y, x] : t === 2 ? [w - 1 - x, h - 1 - y] : [y, w - 1 - x]
      const s = (y * w + x) * 4
      const d = (ny * W + nx) * 4
      out[d] = data[s]
      out[d + 1] = data[s + 1]
      out[d + 2] = data[s + 2]
      out[d + 3] = data[s + 3]
    }
  return { data: out, width: W, height: H }
}

export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

/** The largest centred rectangle of shape `aspect` (width ÷ height, in pixels) inside a w×h picture, as fractions. */
export function centredRect(imgW: number, imgH: number, aspect: number, fill = 0.9): CropRect {
  let w = fill
  let h = (w * imgW) / aspect / imgH
  if (h > fill) {
    h = fill
    w = (h * imgH * aspect) / imgW
  }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h }
}
