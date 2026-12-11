// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { stripFontText, stripTextOps } from '../src/lib/stripText.ts'

const F = new Set(['F2'])

test('removes only text drawn in the target font', () => {
  const src = 'BT /F1 12 Tf 10 10 Td (Hello) Tj /F2 12 Tf (jkpo;) Tj [(a) -20 (b\\)c)] TJ ET'
  const { out, removed } = stripTextOps(src, F)
  assert.equal(removed, 2)
  assert.equal(out, 'BT /F1 12 Tf 10 10 Td (Hello) Tj /F2 12 Tf   ET')
})

test('q/Q restores the font; nested and escaped parens are handled', () => {
  const src = 'q BT /F2 9 Tf (a(b)c\\(d) Tj ET Q BT (English) Tj ET'
  // after Q the font goes back to "none", so (English) stays
  assert.equal(stripTextOps(src, F).out, 'q BT /F2 9 Tf  ET Q BT (English) Tj ET')
})

test("' and \" keep their line move", () => {
  const src = "BT /F2 10 Tf (x) ' 1 2 (y) \" ET"
  assert.equal(stripTextOps(src, F).out, 'BT /F2 10 Tf T* 1 Tw 2 Tc T* ET')
})

test('inline image data that happens to contain "Tj" is not touched', () => {
  const src = 'BT /F2 10 Tf ET BI /W 2 /H 1 /BPC 8 /CS /G ID (Tj) Tj\nEI BT /F1 10 Tf (keep) Tj ET'
  const { out, removed } = stripTextOps(src, F)
  assert.equal(out, src) // the "(Tj) Tj" bytes are image data, not a text operator
  assert.equal(removed, 0)
  // the font is graphics state: it survives ET/BT, so this text IS in F2
  assert.equal(stripTextOps('BT /F2 9 Tf ET BT (still F2) Tj ET', F).out, 'BT /F2 9 Tf ET BT  ET')
})

test('stripFontText: real PDF, only the target font disappears', async () => {
  const d = await PDFDocument.create()
  const helv = await d.embedFont(StandardFonts.Helvetica)
  const times = await d.embedFont(StandardFonts.TimesRoman)
  const p = d.addPage([300, 200])
  p.drawText('Keep this English', { x: 10, y: 150, size: 12, font: helv })
  p.drawText('jkpo;ehL muR', { x: 10, y: 120, size: 12, font: times })
  p.drawText('Also keep', { x: 10, y: 90, size: 12, font: helv })
  const { bytes, removedByPage } = await stripFontText(await d.save(), new Map([[0, new Set(['Times-Roman'])]]))
  assert.equal(removedByPage.get(0), 1)
  const doc = await getDocument({ data: bytes, verbosity: 0 }).promise
  const tc = await (await doc.getPage(1)).getTextContent()
  const text = tc.items.map((i) => ('str' in i ? i.str : '')).join('|')
  assert.ok(text.includes('Keep this English') && text.includes('Also keep'), text)
  assert.ok(!text.includes('jkpo'), text)
})
