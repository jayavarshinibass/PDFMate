// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, degrees } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  addTextLayer,
  cleanOcrText,
  fixDigitLookalikes,
  invert,
  pageFromBlocks,
  scanOcrPage,
  type Matrix,
  type TesseractBlock,
} from '../src/lib/ocrLayer.ts'

const ZWNJ = '‌'

/** A word the way tesseract.js reports it, with one symbol per character group. */
function word(text: string, x0: number, y0: number, x1: number, y1: number, conf = 90) {
  const parts = text.match(/\d|./gu) ?? []
  const step = (x1 - x0) / parts.length
  return {
    text,
    confidence: conf,
    bbox: { x0, y0, x1, y1 },
    symbols: parts.map((p, i) => ({ text: p, bbox: { x0: x0 + step * i, y0, x1: x0 + step * (i + 1), y1 } })),
  }
}
function line(y0: number, y1: number, words: ReturnType<typeof word>[]) {
  const x0 = words[0].bbox.x0
  const x1 = words[words.length - 1].bbox.x1
  return { bbox: { x0, y0, x1, y1 }, baseline: { x0, y0: y1 - 8, x1, y1: y1 - 8, has_baseline: true }, words }
}

// 1000 x 600 px "scan"
const BLOCKS: TesseractBlock[] = [
  {
    paragraphs: [
      { lines: [line(40, 90, [word(`பள்ளிக்${ZWNJ}`, 50, 40, 250, 90), word('கொ.', 270, 40, 340, 90)])] },
      {
        lines: [
          line(140, 180, [
            word(`ஆதார்${ZWNJ}`, 50, 140, 160, 180),
            word('எண்:', 175, 140, 250, 180),
            word('2345', 270, 145, 350, 175),
            word('6789', 365, 145, 445, 175),
            word('0124', 460, 145, 540, 175),
          ]),
          line(220, 260, [word('Mobile:', 50, 220, 170, 260, 60), word('98765432IO', 185, 225, 385, 255, 60)]),
        ],
      },
    ],
  },
]

test('cleanOcrText drops the ZWNJ Tesseract adds after pulli', () => {
  assert.equal(cleanOcrText(`பள்ளிக்${ZWNJ} கல்வித்${ZWNJ}`), 'பள்ளிக் கல்வித்')
})

test('pageFromBlocks: text, paragraphs, confidence and character positions', () => {
  const p = pageFromBlocks(BLOCKS, 1000, 600)
  assert.equal(p.text, 'பள்ளிக் கொ.\n\nஆதார் எண்: 2345 6789 0124\nMobile: 98765432IO')
  assert.equal(p.lines.length, 3)
  assert.equal(p.confidence, Math.round((90 * 7 + 60 * 2) / 9))
  const w = p.lines[1].words[2]
  assert.deepEqual(w.prefix, [0, 20, 40, 60, 80])
})

test('digit look-alikes are fixed only in number-like words', () => {
  assert.equal(fixDigitLookalikes('98765432IO'), '9876543210')
  assert.equal(fixDigitLookalikes('2S45'), '2545')
  assert.equal(fixDigitLookalikes('Mobile:'), 'Mobile:')
  assert.equal(fixDigitLookalikes('ABCPE1234F'), 'ABCPE1234F') // PAN keeps its letters
  assert.equal(fixDigitLookalikes('BOSS'), 'BOSS')
})

test('invert undoes a rotated, scaled matrix', () => {
  const m: Matrix = [0, 2, -2, 0, 100, 50]
  const inv = invert(m)
  const x = 7,
    y = 3
  const px = m[0] * x + m[2] * y + m[4]
  const py = m[1] * x + m[3] * y + m[5]
  assert.ok(Math.abs(inv[0] * px + inv[2] * py + inv[4] - x) < 1e-9)
  assert.ok(Math.abs(inv[1] * px + inv[3] * py + inv[5] - y) < 1e-9)
})

async function extract(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes, verbosity: 0 }).promise
  const tc = await (await doc.getPage(1)).getTextContent()
  return tc.items.filter((i) => 'str' in i) as { str: string; hasEOL: boolean; transform: number[]; width: number }[]
}

for (const rotation of [0, 90]) {
  test(`invisible text layer reads back in logical order (rotate ${rotation})`, async () => {
    const ocr = pageFromBlocks(BLOCKS, 1000, 600)
    const d = await PDFDocument.create()
    const p = d.addPage([500, 300]) // 2 px per point
    if (rotation) p.setRotation(degrees(rotation))
    const words = addTextLayer(d, p, ocr, [0.5, 0, 0, -0.5, 0, 300])
    assert.equal(words, 9)
    const items = await extract(await d.save())
    const text = items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('')
    assert.equal(text.replace(/\n+/g, '\n').trim(), 'பள்ளிக் கொ.\nஆதார் எண்: 2345 6789 0124\nMobile: 98765432IO')
    assert.ok(!text.includes('ெகா'), 'கொ must not be split into visual order')
    // the word "2345" starts where it is in the scan: x 270 px -> 135 pt
    const aad = items.find((i) => i.str.includes('2345'))!
    const x = aad.transform[4] + (aad.str.indexOf('2345') / aad.str.length) * aad.width
    assert.ok(Math.abs(x - 135) < 2, `x=${x}`)
  })
}

test('text layer: nothing to write leaves the page untouched', async () => {
  const d = await PDFDocument.create()
  const p = d.addPage([100, 100])
  assert.equal(addTextLayer(d, p, pageFromBlocks([], 10, 10), [1, 0, 0, -1, 0, 100]), 0)
  assert.equal((await extract(await d.save())).length, 0)
})

test('scanOcrPage: Aadhaar on a scan is found and only the first 8 digits are boxed', () => {
  const ocr = pageFromBlocks(BLOCKS, 1000, 600)
  const found = scanOcrPage(1, ocr, 2, ['aadhaar', 'mobile'])
  const aad = found.find((f) => f.kind === 'aadhaar')!
  assert.ok(aad, 'aadhaar found')
  assert.equal(aad.masked, 'XXXX XXXX 0124')
  assert.equal(aad.source, 'ocr')
  assert.ok(aad.located)
  const xs = aad.boxes.map((b) => [b.x, b.x + b.w])
  const left = Math.min(...xs.map((v) => v[0]))
  const right = Math.max(...xs.map((v) => v[1]))
  assert.ok(left <= 135 && left > 125, `starts at the first digit (${left})`) // 270 px / 2
  assert.ok(right >= 222.5 && right < 230, `ends after 6789, before 0124 (${right})`) // 445 px / 2, next word at 230
  for (const b of aad.boxes) assert.ok(b.y <= 72.5 && b.y + b.h >= 87.5, 'covers the digit height')
  assert.deepEqual(aad.boxes.map((b) => b.text), ['XXXX', 'XXXX'], 'one box per digit group, none for the gap')
  // the misread mobile number is still found, after fixing I->1, O->0
  const mob = found.find((f) => f.kind === 'mobile')!
  assert.equal(mob.masked, 'XXXXXX3210')
})
