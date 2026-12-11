// Run with: npm test   (uses Node's built-in test runner)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, degrees } from 'pdf-lib'
import {
  applyOverlays,
  displayToPdf,
  extractPages,
  getPageCount,
  imagesToPdf,
  mergePdfs,
  organizePdf,
  parseRanges,
  splitPdf,
} from '../src/lib/pdf.ts'

async function makePdf(pages: number, rotate = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([200 + i, 300])
    p.setRotation(degrees(rotate))
  }
  return doc.save()
}

test('merge keeps all pages in order', async () => {
  const out = await mergePdfs([await makePdf(2), await makePdf(3)])
  const doc = await PDFDocument.load(out)
  assert.equal(doc.getPageCount(), 5)
  assert.equal(doc.getPage(2).getWidth(), 200) // first page of second file
})

test('merge needs 2 files', async () => {
  await assert.rejects(mergePdfs([await makePdf(1)]))
})

test('parseRanges', () => {
  assert.deepEqual(parseRanges('1-3, 5', 6), [[0, 1, 2], [4]])
  assert.throws(() => parseRanges('0-2', 5))
  assert.throws(() => parseRanges('4-2', 5))
  assert.throws(() => parseRanges('abc', 5))
  assert.throws(() => parseRanges('7', 5))
})

test('split and extract', async () => {
  const src = await makePdf(5)
  const parts = await splitPdf(src, [[0, 1], [4]])
  assert.equal(await getPageCount(parts[0]), 2)
  assert.equal(await getPageCount(parts[1]), 1)
  const ex = await PDFDocument.load(await extractPages(src, [3]))
  assert.equal(ex.getPage(0).getWidth(), 203)
})

test('organize reorders, rotates, deletes', async () => {
  const out = await organizePdf(await makePdf(3, 90), [
    { src: 2, rotate: 90 },
    { src: 0, rotate: 270 },
  ])
  const doc = await PDFDocument.load(out)
  assert.equal(doc.getPageCount(), 2)
  assert.equal(doc.getPage(0).getWidth(), 202)
  assert.equal(doc.getPage(0).getRotation().angle, 180)
  assert.equal(doc.getPage(1).getRotation().angle, 0)
})

test('displayToPdf maps corners for every rotation', () => {
  const W = 200, H = 300
  // top-left of the visible page
  assert.deepEqual(displayToPdf(0, 0, 0, W, H), { x: 0, y: 300 })
  assert.deepEqual(displayToPdf(0, 0, 90, W, H), { x: 0, y: 0 })
  assert.deepEqual(displayToPdf(0, 0, 180, W, H), { x: 200, y: 0 })
  assert.deepEqual(displayToPdf(0, 0, 270, W, H), { x: 200, y: 300 })
})

test('overlays: text + png signature are written', async () => {
  // 1x1 transparent PNG
  const png = Uint8Array.from(
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
  )
  const src = await makePdf(2, 90)
  const out = await applyOverlays(src, [
    { kind: 'text', page: 0, x: 20, y: 20, text: 'Hello Chennai', size: 14, color: [0, 0, 0] },
    { kind: 'image', page: 1, x: 10, y: 10, w: 50, h: 20, png },
  ])
  assert.ok(out.length > src.length)
  assert.equal(await getPageCount(out), 2)
})

test('overlays: non-latin text gives a friendly error', async () => {
  await assert.rejects(
    applyOverlays(await makePdf(1), [
      { kind: 'text', page: 0, x: 1, y: 1, text: 'வணக்கம்', size: 12, color: [0, 0, 0] },
    ]),
    /English or Tamil/,
  )
})

test('images to pdf (A4 and fit)', async () => {
  const png = Uint8Array.from(
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
  )
  const a4 = await PDFDocument.load(await imagesToPdf([{ bytes: png, type: 'png', width: 400, height: 300 }], 'a4'))
  assert.equal(Math.round(a4.getPage(0).getWidth()), 842) // landscape A4
  const fit = await PDFDocument.load(await imagesToPdf([{ bytes: png, type: 'png', width: 400, height: 300 }], 'fit'))
  assert.equal(fit.getPage(0).getWidth(), 400)
})
