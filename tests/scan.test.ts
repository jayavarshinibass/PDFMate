import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { applyH, detectQuad, enhance, homography, warp, type Img, type Pt, type Quad } from '../src/lib/scan.ts'
import { CARD, cardPositions, cardsToA4, setJpegDpi } from '../src/lib/idcard.ts'

/** A photo: dark table, a tilted white sheet with a soft shadow across it and a few dark text lines. */
function photo(w: number, h: number, corners: Pt[]): Img {
  const data = new Uint8ClampedArray(w * h * 4)
  const inside = (x: number, y: number) => {
    let sign = 0
    for (let i = 0; i < 4; i++) {
      const a = corners[i]
      const b = corners[(i + 1) % 4]
      const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
      if (c !== 0) {
        if (sign && Math.sign(c) !== sign) return false
        sign = Math.sign(c)
      }
    }
    return true
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      let v = 60 + ((x * 7 + y * 3) % 11) // table texture
      if (inside(x, y)) {
        v = 235 - (x / w) * 70 // paper with a shadow getting darker to the right
        if (y % 20 < 3 && x % 40 < 30) v -= 140 // text
      }
      data[o] = v
      data[o + 1] = v
      data[o + 2] = v - 8
      data[o + 3] = 255
    }
  return { data, width: w, height: h }
}

test('finds a tilted sheet of paper on a table', () => {
  const w = 400
  const h = 300
  const truth = [
    { x: 70, y: 40 },
    { x: 330, y: 60 },
    { x: 340, y: 270 },
    { x: 50, y: 250 },
  ]
  const q = detectQuad(photo(w, h, truth))
  q.forEach((p, i) => {
    assert.ok(Math.abs(p.x * w - truth[i].x) < 10 && Math.abs(p.y * h - truth[i].y) < 10, `corner ${i}: ${p.x * w},${p.y * h}`)
  })
})

test('homography maps the corners exactly', () => {
  const from = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 50 },
    { x: 0, y: 50 },
  ]
  const to = [
    { x: 10, y: 20 },
    { x: 210, y: 5 },
    { x: 230, y: 140 },
    { x: 0, y: 120 },
  ]
  const H = homography(from, to)
  from.forEach((p, i) => {
    const r = applyH(H, p.x, p.y)
    assert.ok(Math.abs(r.x - to[i].x) < 1e-6 && Math.abs(r.y - to[i].y) < 1e-6)
  })
})

test('warp straightens the sheet, and clean-up makes the paper white and keeps the ink', () => {
  const w = 400
  const h = 300
  const truth = [
    { x: 70, y: 40 },
    { x: 330, y: 60 },
    { x: 340, y: 270 },
    { x: 50, y: 250 },
  ]
  const img = photo(w, h, truth)
  const q = truth.map((p) => ({ x: (p.x + 0.5) / w, y: (p.y + 0.5) / h })) as Quad
  const flat = warp(img, q, 260, 210)
  assert.equal(flat.width, 260)
  const at = (im: Img, x: number, y: number) => im.data[(y * im.width + x) * 4]
  // no table left in the corners: it's all paper (bright) or ink
  assert.ok(at(flat, 2, 10) > 150 && at(flat, 257, 207) > 100)
  for (const mode of ['clean', 'gray', 'bw'] as const) {
    const e = enhance(flat, mode)
    const paperRight = at(e, 250, 110) // the shadowed side
    assert.ok(paperRight >= 240, `${mode}: shadowed paper turns white (${paperRight})`)
    let darkest = 255
    for (let x = 0; x < 260; x++) for (let y = 0; y < 30; y++) darkest = Math.min(darkest, at(e, x, y))
    assert.ok(darkest < 90, `${mode}: ink stays dark (${darkest})`)
  }
  const bw = enhance(flat, 'bw')
  assert.ok([...bw.data].every((v, i) => i % 4 === 3 || v === 0 || v === 255), 'pure black and white')
})

test('ID cards: real card size, inside the page, never overlapping', () => {
  assert.ok(Math.abs(CARD.w - 242.65) < 0.1 && Math.abs(CARD.h - 153.01) < 0.1)
  for (const layout of ['stack', 'side'] as const)
    for (const copies of [1, 2, 4] as const)
      for (const back of [true, false]) {
        const ps = cardPositions(back, { layout, copies })
        assert.equal(ps.length, copies * (back ? 2 : 1))
        for (const p of ps) assert.ok(p.x >= 20 && p.y >= 20 && p.x + CARD.w <= 575 && p.y + CARD.h <= 822, `${layout} ${copies} inside`)
        for (let i = 0; i < ps.length; i++)
          for (let j = i + 1; j < ps.length; j++) {
            const a = ps[i]
            const b = ps[j]
            const apart = a.x + CARD.w <= b.x + 0.01 || b.x + CARD.w <= a.x + 0.01 || a.y + CARD.h <= b.y + 0.01 || b.y + CARD.h <= a.y + 0.01
            assert.ok(apart, `${layout} ${copies}: cards ${i} and ${j} overlap`)
          }
      }
})

test('ID card PDF is one A4 page; JPEG DPI is written', async () => {
  const jpg = new Uint8Array(readFileSync(new URL('./fixtures/tiny.jpg', import.meta.url)))
  const pdf = await cardsToA4(jpg, jpg, { layout: 'stack', copies: 2, cutLines: true })
  const doc = await PDFDocument.load(pdf)
  assert.equal(doc.getPageCount(), 1)
  assert.equal(Math.round(doc.getPage(0).getWidth()), 595)
  const d = setJpegDpi(jpg, 300)
  const isJfif = d[2] === 0xff && d[3] === 0xe0
  assert.ok(isJfif)
  assert.equal(d[13], 1)
  assert.equal((d[14] << 8) | d[15], 300)
  assert.equal((d[16] << 8) | d[17], 300)
})
