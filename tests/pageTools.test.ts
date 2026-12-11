import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PDFDocument, PDFName, PDFRawStream, PDFArray, StandardFonts, degrees, decodePDFRawStream } from 'pdf-lib'
import { addPageNumbers, addWatermark, cleanPdf, fillForm, inspectPdf, numberLabel, pdfDateText, readForm } from '../src/lib/pageTools.ts'

const font = (n: string) => new Uint8Array(readFileSync(new URL(`../src/assets/fonts/${n}`, import.meta.url)))
const extra = { tamil: font('NotoSansTamil-Regular.ttf'), tamilBold: font('NotoSansTamil-Bold.ttf') }
const hex = (s: string) => Array.from(new TextEncoder().encode(s), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()

async function contentOf(doc: PDFDocument, i: number) {
  const c = doc.getPage(i).node.lookup(PDFName.of('Contents'))
  const list = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c]
  return list.map((s) => (s instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(s).decode()) : '')).join('\n')
}
async function makePdf(n: number, rotate = 0) {
  const doc = await PDFDocument.create()
  for (let i = 0; i < n; i++) doc.addPage([595, 842]).setRotation(degrees(rotate))
  doc.setTitle('Fee list')
  doc.setAuthor('Office Clerk')
  doc.setCreator('Microsoft Word')
  return doc.save()
}

test('page number labels', () => {
  assert.equal(numberLabel('n', 3, 9), '3')
  assert.equal(numberLabel('page-n', 3, 9), 'Page 3')
  assert.equal(numberLabel('n-of-total', 3, 9), '3 / 9')
  assert.equal(numberLabel('page-n-of-total', 3, 9), 'Page 3 of 9')
})

test('page numbers: cover skipped, counting from the next page, totals right', async () => {
  const out = await addPageNumbers(await makePdf(4), { position: 'bottom-center', format: 'page-n-of-total', skipFirst: true })
  const doc = await PDFDocument.load(out)
  assert.ok(!(await contentOf(doc, 0)).includes(hex('Page')), 'cover has no number')
  assert.ok((await contentOf(doc, 1)).includes(hex('Page 1 of 3')))
  assert.ok((await contentOf(doc, 3)).includes(hex('Page 3 of 3')))
  assert.equal(doc.getTitle(), 'Fee list') // our save does not touch the document details
})

test('page numbers on a rotated page are drawn turned with the page', async () => {
  const out = await addPageNumbers(await makePdf(1, 90), { position: 'bottom-right', format: 'n' })
  const c = await contentOf(await PDFDocument.load(out), 0)
  // rotated 90: text matrix has a quarter turn (cos 0, sin 1)
  const m = /(\S+) (\S+) (\S+) (\S+) ([\d.]+) ([\d.]+) Tm/.exec(c)!
  assert.ok(Math.abs(Number(m[1])) < 1e-9 && Number(m[2]) === 1 && Number(m[3]) === -1, 'quarter turn')
  // display bottom-right of a 90° page = high x and high y in PDF space
  assert.ok(Number(m[5]) > 540 && Number(m[6]) > 780)
})

test('watermark: tiled English and Tamil text, see-through', async () => {
  const out = await addWatermark(await makePdf(2), { text: 'For KYC only – நகல்', size: 28, opacity: 0.2, color: [0.8, 0.1, 0.1], layout: 'tile', angle: 45 }, extra)
  const doc = await PDFDocument.load(out)
  const c = await contentOf(doc, 1)
  assert.ok((c.match(/ Tj/g) ?? []).length >= 10, 'many repeats')
  assert.match(c, /\/GS-?\w+ gs/) // opacity graphics state
  const fonts = doc.getPage(0).node.Resources()!.lookup(PDFName.of('Font'))
  assert.ok(String(fonts).includes('NotoSansTamil') || out.length > 20000, 'Tamil font embedded')
  await assert.rejects(addWatermark(await makePdf(1), { text: '  ', size: 20, opacity: 0.3, color: [0, 0, 0], layout: 'center', angle: 0 }), /Type the watermark/)
})

test('hidden details: found, then removed without adding new ones', async () => {
  const src = await makePdf(1)
  const before = await inspectPdf(src)
  const labels = Object.fromEntries(before.info.map((i) => [i.label, i.value]))
  assert.equal(labels.Author, 'Office Clerk')
  assert.equal(labels['Made with'], 'Microsoft Word')
  const after = await inspectPdf(await cleanPdf(src))
  assert.deepEqual(after.info, [])
  assert.equal(after.xmp, false)
  assert.equal(pdfDateText("D:20240312101500+05'30'"), '12 Mar 2024, 10:15')
})

test('forms: read boxes and fill text, Tamil, tick boxes and choices', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const form = doc.getForm()
  const name = form.createTextField('applicant_name')
  name.addToPage(page, { x: 100, y: 700, width: 300, height: 24 })
  const town = form.createTextField('town')
  town.addToPage(page, { x: 100, y: 650, width: 300, height: 24 })
  const agree = form.createCheckBox('agree')
  agree.addToPage(page, { x: 100, y: 600, width: 16, height: 16 })
  const dist = form.createDropdown('district')
  dist.addOptions(['Chennai', 'Madurai'])
  dist.addToPage(page, { x: 100, y: 550, width: 200, height: 24 })
  const src = await doc.save()

  const { fields } = await readForm(src)
  assert.deepEqual(fields.map((f) => f.name), ['applicant_name', 'town', 'agree', 'district'])
  assert.equal(fields[0].label, 'Applicant name')
  const b = fields[0].boxes[0] // top-left frame: 842 - 724 = 118 (pdf-lib adds a half-point border)
  assert.ok(b.page === 0 && Math.abs(b.x - 100) <= 1 && Math.abs(b.y - 118) <= 1 && Math.abs(b.w - 300) <= 1 && Math.abs(b.h - 24) <= 1)
  assert.deepEqual(fields[3].options, ['Chennai', 'Madurai'])

  const out = await fillForm(src, { applicant_name: 'R. Kumar', town: 'மதுரை', agree: true, district: 'Madurai' }, {}, extra)
  const back = await readForm(out)
  const v = Object.fromEntries(back.fields.map((f) => [f.name, f.value]))
  assert.equal(v.applicant_name, 'R. Kumar')
  assert.equal(v.agree, true)
  assert.equal(v.district, 'Madurai')
  assert.equal(v.town, undefined, 'the Tamil box is printed onto the page instead')
  const filled = await PDFDocument.load(out)
  const c = await contentOf(filled, 0)
  assert.match(c, /ActualText|PMAT/)
  const annots = filled.getPage(0).node.lookup(PDFName.of('Annots')) as PDFArray
  assert.ok(annots.asArray().every((r) => filled.context.lookup(r) !== undefined), 'no dangling box left on the page')

  const flat = await fillForm(src, { applicant_name: 'R. Kumar' }, { flatten: true })
  assert.equal((await readForm(flat)).fields.length, 0)
})

test('fonts used by the tests exist', () => {
  assert.ok(extra.tamil.length > 1000 && StandardFonts.Helvetica)
})
