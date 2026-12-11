// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { applyOverlays } from '../src/lib/pdf.ts'
import { guessFont, multiply, pickColors, textRunGeometry } from '../src/lib/textedit.ts'

test('multiply matches pdf.js Util.transform', () => {
  assert.deepEqual(multiply([1, 0, 0, 1, 0, 0], [2, 0, 0, 2, 5, 6]), [2, 0, 0, 2, 5, 6])
  assert.deepEqual(multiply([1, 0, 0, -1, 0, 300], [12, 0, 0, 12, 50, 100]), [12, 0, 0, -12, 50, 200])
})

test('textRunGeometry: upright run on a 200x300 page', () => {
  const vp = [1, 0, 0, -1, 0, 300] // scale-1 viewport, no rotation
  const g = textRunGeometry([12, 0, 0, 12, 50, 100], 80, vp)!
  assert.equal(g.size, 12)
  assert.equal(g.baseX, 50)
  assert.equal(g.baseY, 200) // 300 - 100, measured from the top
  assert.ok(g.box.y < 200 - 12 * 0.9) // covers the ascenders
  assert.ok(g.box.y + g.box.h > 200 + 12 * 0.2) // and the descenders
  assert.ok(g.box.w >= 80)
})

test('textRunGeometry skips rotated and empty runs', () => {
  const vp = [1, 0, 0, -1, 0, 300]
  assert.equal(textRunGeometry([0, 12, -12, 0, 50, 100], 80, vp), null) // vertical text
  assert.equal(textRunGeometry([12, 0, 0, 12, 50, 100], 0, vp), null)
})

test('guessFont', () => {
  assert.equal(guessFont('sans-serif', false), 'sans')
  assert.equal(guessFont('serif', true), 'serifBold')
  assert.equal(guessFont('monospace', false), 'mono')
  assert.equal(guessFont(undefined, true), 'sansBold')
})

test('pickColors finds background and text colour', () => {
  const w = 10, h = 6
  const px = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) px.set([250, 245, 200, 255], i * 4) // cream paper
  px.set([20, 40, 160, 255], (3 * w + 4) * 4) // one blue text pixel inside
  const { bg, fg } = pickColors(px, w, h)
  assert.deepEqual(bg.map((v) => Math.round(v * 255)), [250, 245, 200])
  assert.deepEqual(fg.map((v) => Math.round(v * 255)), [20, 40, 160])
})

test('overlays: rect cover-up + replacement text in every font', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([200, 300])
  const src = await doc.save()
  const out = await applyOverlays(src, [
    { kind: 'text', page: 0, x: 10, y: 10, text: 'New', size: 12, color: [0, 0, 0], font: 'serifBold' },
    { kind: 'rect', page: 0, x: 10, y: 10, w: 50, h: 15, color: [1, 1, 1] },
    { kind: 'text', page: 0, x: 10, y: 40, text: 'Mono', size: 12, color: [0, 0, 0], font: 'mono' },
  ])
  const res = await PDFDocument.load(out)
  assert.equal(res.getPageCount(), 1)
  assert.ok(out.length > src.length)
})

// ---- Tamil ----
import { readFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { splitByFont } from '../src/lib/pdf.ts'

const tamilFonts = {
  tamil: readFileSync(new URL('../src/assets/fonts/NotoSansTamil-Regular.ttf', import.meta.url)),
  tamilBold: readFileSync(new URL('../src/assets/fonts/NotoSansTamil-Bold.ttf', import.meta.url)),
}

async function blankPdf() {
  const d = await PDFDocument.create()
  d.addPage([300, 200])
  return d.save()
}

async function extractText(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const tc = await (await doc.getPage(1)).getTextContent()
  return tc.items.map((i) => ('str' in i ? i.str : '')).join('')
}

test('splitByFont keeps spaces/digits with their neighbour', () => {
  const std = (cp: number) => cp < 0x100
  const tamil = (cp: number) => (cp >= 0x0b80 && cp <= 0x0bff) || (cp >= 0x20 && cp <= 0x40)
  assert.deepEqual(splitByFont('Total: 500 மொத்தம் OK', std, tamil), [
    { tamil: false, text: 'Total: 500 ' },
    { tamil: true, text: 'மொத்தம் ' },
    { tamil: false, text: 'OK' },
  ])
  assert.throws(() => splitByFont('你好', std, tamil), /Tamil letters/)
})

test('Tamil text is written and reads back correctly', async () => {
  const text = 'வணக்கம் தமிழ்நாடு கொ ஸ்ரீ'
  const out = await applyOverlays(
    await blankPdf(),
    [{ kind: 'text', page: 0, x: 10, y: 20, text, size: 14, color: [0, 0, 0], font: 'sansBold' }],
    tamilFonts,
  )
  const got = (await extractText(out)).normalize('NFC')
  for (const word of ['வணக்கம்', 'தமிழ்நாடு', 'ஸ்ரீ']) assert.ok(got.includes(word), `missing ${word} in ${got}`)
  // Known PDF limitation: split vowel signs copy out in visual order (கொ -> ெகா)
  assert.ok(got.includes('ெகா'))
})

test('mixed English + Tamil in one line', async () => {
  const out = await applyOverlays(
    await blankPdf(),
    [{ kind: 'text', page: 0, x: 10, y: 20, text: 'Name: முருகன் (Chennai) ₹500', size: 12, color: [0, 0, 0], font: 'serif' }],
    tamilFonts,
  )
  const got = await extractText(out)
  for (const part of ['Name:', 'முருகன்', '(Chennai)', '₹500']) assert.ok(got.includes(part), `missing ${part} in ${got}`)
})

test('Tamil without the Tamil font, or other scripts, give a friendly error', async () => {
  const o = (text: string) => [{ kind: 'text' as const, page: 0, x: 1, y: 1, text, size: 12, color: [0, 0, 0] as [number, number, number] }]
  await assert.rejects(applyOverlays(await blankPdf(), o('வணக்கம்')), /English or Tamil/)
  await assert.rejects(applyOverlays(await blankPdf(), o('你好'), tamilFonts), /English or Tamil/)
})
