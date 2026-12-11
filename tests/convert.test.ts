// Run with: npm test
// Office <-> PDF conversion. The office-sample.* fixtures were made by real Microsoft Word, Excel
// and PowerPoint (author metadata removed), so the readers are checked against genuine files.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { parseXml, attr, rid, kid, textOf, escapeXml } from '../src/lib/xml.ts'
import { unzip, readText, makeZip, resolvePart } from '../src/lib/zip.ts'
import { formatValue, parseCsv, csvToSheet, readXlsx, colName, cellRef } from '../src/lib/sheet.ts'
import { readDocx } from '../src/lib/docx.ts'
import { docxToPdf, xlsxToPdf, csvToPdf, textToPdf, decodeText } from '../src/lib/toPdf.ts'
import { pptxToPdf } from '../src/lib/pptx.ts'
import { buildDocx, buildXlsx, buildPptx, safeSheetNames } from '../src/lib/officeWrite.ts'
import { groupLines, toParagraphs, toRows, toCellValue, pageToText, type TItem } from '../src/lib/fromPdf.ts'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
const fonts = {
  tamil: readFileSync(new URL('../src/assets/fonts/NotoSansTamil-Regular.ttf', import.meta.url)),
  tamilBold: readFileSync(new URL('../src/assets/fonts/NotoSansTamil-Bold.ttf', import.meta.url)),
}

async function pdfText(bytes: Uint8Array): Promise<string[]> {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent()
    pages.push(c.items.map((t) => ('str' in t ? t.str : '')).join(''))
  }
  return pages
}

// ------------------------------------------------------------------ xml / zip

test('xml: entities, namespaces, CDATA and comments', () => {
  const x = parseXml('<?xml version="1.0"?><!-- c --><a:root xmlns:a="u"><a:t x="1 &amp; 2">A &lt;b&gt; &#x0B95;&#2965;</a:t><![CDATA[<raw>]]></a:root>')
  const t = kid(x, 't')
  assert.equal(attr(t, 'x'), '1 & 2')
  assert.equal(textOf(t), 'A <b> கக')
  assert.ok(textOf(x).endsWith('<raw>'))
  assert.equal(escapeXml('a<b>&"\u0001'), 'a&lt;b&gt;&amp;&quot;')
})

test('xml: rid() reads the namespaced id even when a plain id is present', () => {
  const el = parseXml('<p:sldId xmlns:p="p" xmlns:r="r" id="256" r:id="rId2"/>')
  assert.equal(attr(el, 'id'), '256')
  assert.equal(rid(el, 'id'), 'rId2')
})

test('zip: round trip and relative part paths', () => {
  const z = makeZip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': '<doc>தமிழ்</doc>' })
  const files = unzip(z)
  assert.equal(readText(files, 'word/document.xml'), '<doc>தமிழ்</doc>')
  assert.equal(resolvePart('word/document.xml', 'media/image1.png'), 'word/media/image1.png')
  assert.equal(resolvePart('ppt/slides/slide1.xml', '../media/a.jpg'), 'ppt/media/a.jpg')
  assert.equal(resolvePart('ppt/slides/slide1.xml', '/ppt/media/a.jpg'), 'ppt/media/a.jpg')
  assert.throws(() => unzip(new Uint8Array([1, 2, 3])), /damaged|not a real Office file/)
})

// ------------------------------------------------------------------ number formats / csv

test('formatValue: Excel number formats', () => {
  const cases: [number, string, string][] = [
    [0.85, '0%', '85%'],
    [0.123, '0.00%', '12.30%'],
    [1234567.25, '#,##0.00', '1,234,567.25'],
    [1234567.25, '#,##,##0.00', '12,34,567.25'],
    [-2500, '#,##0;\\(#,##0\\)', '(2,500)'],
    [-2500, '#,##0', '-2,500'],
    [0, '0.00', '0.00'],
    [3.14159, 'General', '3.14159'],
    [12345.678, '0.00E+00', '1.23E+04'],
    [46100, 'dd/mm/yyyy', '19/03/2026'],
    [46100, 'd-mmm-yy', '19-Mar-26'],
    [1500, '"Rs. "#,##0', 'Rs. 1,500'],
    [1234567, '#,##0,', '1,235'],
  ]
  for (const [v, f, want] of cases) assert.equal(formatValue(v, f), want, `${v} with ${f}`)
})

test('csv: quotes, embedded newlines, semicolons, BOM-free decode', () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\n1,"two\nlines",3\n'), [['a', 'b, c', 'say "hi"'], ['1', 'two\nlines', '3']])
  assert.deepEqual(parseCsv('x;y;z\n1;2;3'), [['x', 'y', 'z'], ['1', '2', '3']])
  const sh = csvToSheet('Name,Amount\nSelvi,"1,250"\n', 'T')
  assert.equal(sh.rows[1][1].align, 'right')
  assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0xe0, 0xae, 0x95])), 'க')
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x95, 0x0b])), 'க')
  assert.equal(decodeText(new Uint8Array([0x93, 0x52, 0x73, 0x94])), '“Rs”') // windows-1252
})

test('sheet helpers: column names and refs', () => {
  assert.equal(colName(0), 'A')
  assert.equal(colName(27), 'AB')
  assert.deepEqual(cellRef('AB12'), [11, 27])
  assert.deepEqual(safeSheetNames(['Page 1', 'a/b', 'a/b', 'x'.repeat(40)]), ['Page 1', 'a b', 'a b (2)', 'x'.repeat(31)])
})

// ------------------------------------------------------------------ real Office files -> PDF

test('Word file made by Microsoft Word -> PDF keeps text, lists, table, Tamil and the page break', async () => {
  const { blocks, setup, skipped } = readDocx(fixture('office-sample.docx'))
  assert.equal(Math.round(setup.width), 612) // US Letter, as saved
  assert.deepEqual(skipped, [])
  const table = blocks.find((b) => b.kind === 'table')
  assert.ok(table && table.kind === 'table')
  assert.equal(table.rows.length, 4)
  assert.equal(table.cellPaddingY, 0) // Word's default cell margins
  const cellPara = table.rows[1].cells[0].blocks[0]
  assert.ok(cellPara.kind === 'para' && cellPara.spaceAfter === 0, 'Table Grid style removes the space after')

  const r = await docxToPdf(fixture('office-sample.docx'), fonts)
  assert.equal(r.pages, 2, 'same page count as Word')
  const [p1, p2] = await pdfText(r.bytes)
  for (const s of ['Admission Notice 2026', 'Class 10 board exam', 'Original mark sheet', '1.', 'Submit before the last date', 'Fee (Rs.)', '8,750']) assert.ok(p1.includes(s), s)
  assert.ok(p1.includes('•'))
  assert.ok(p2.includes('Second page starts here'))
  assert.deepEqual(r.skipped, [])
})

test('Excel file made by Microsoft Excel -> PDF formats numbers like Excel', async () => {
  const wb = readXlsx(fixture('office-sample.xlsx'))
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Fees', 'Notes'])
  const fees = wb.sheets[0]
  const text = fees.rows.map((r) => r.map((c) => c.text))
  assert.equal(text[0][0], 'Fee collection 2026')
  assert.equal(fees.rows[0][0].colSpan, 5)
  assert.ok((fees.rows[0][0].scale ?? 1) > 1.2, 'title font is bigger')
  assert.deepEqual(text[2], ['00123', 'Selvarani', '19/03/2026', '125,000.50', '85%'])
  assert.equal(fees.rows[2][2].align, 'right', 'dates are right-aligned like numbers')
  assert.equal(text[5][3], '1,457,567.75', 'cached formula result')
  assert.ok(fees.rows[1][0].bold && fees.rows[1][0].fill)
  assert.deepEqual(wb.sheets[1].rows[1].map((c) => c.text), ['3.14159', '(2,500)'])

  const r = await xlsxToPdf(fixture('office-sample.xlsx'), fonts)
  assert.equal(r.pages, 2)
  const pages = await pdfText(r.bytes)
  assert.ok(pages[0].includes('1,234,567.25') && pages[0].includes('100%'))
  assert.ok(pages[1].includes('(2,500)'))
})

test('PowerPoint file made by Microsoft PowerPoint -> PDF keeps slides, bullets, shapes and table', async () => {
  const r = await pptxToPdf(fixture('office-sample.pptx'), fonts)
  assert.equal(r.slides, 3)
  const doc = await getDocument({ data: r.bytes.slice(), verbosity: 0 }).promise
  const page = await doc.getPage(1)
  assert.deepEqual(page.view.map(Math.round), [0, 0, 960, 540], '16:9 slide size')
  const [s1, s2, s3] = await pdfText(r.bytes)
  assert.ok(s1.includes('School Annual Day 2026') && s1.includes('Chennai'))
  for (const s of ['Programme', 'Welcome address', 'Cultural events', 'Vote of thanks', '•']) assert.ok(s2.includes(s), s)
  for (const s of ['Orange box with text', 'Event', 'Hall B']) assert.ok(s3.includes(s), s)
})

// ------------------------------------------------------------------ our writers round-trip

test('buildDocx -> readDocx -> PDF round trip', async () => {
  const bytes = buildDocx([
    {
      width: 595.28,
      height: 841.89,
      paras: [
        { runs: [{ text: 'Report card', bold: true, size: 18 }], heading: 1 },
        { runs: [{ text: 'Name: ' }, { text: 'கொ. செல்வராணி', italic: true }] },
        { runs: [{ text: 'First point' }], bullet: true },
      ],
    },
    { width: 595.28, height: 841.89, paras: [{ runs: [{ text: 'Page two & <more>', color: 'C00000' }], align: 'center' }] },
  ])
  const { blocks } = readDocx(bytes)
  const paras = blocks.filter((b) => b.kind === 'para')
  assert.equal(paras.length, 4)
  const h = paras[0]
  assert.ok(h.kind === 'para' && 'text' in h.runs[0] && h.runs[0].style.bold && h.runs[0].style.size === 18)
  const b = paras[2]
  assert.ok(b.kind === 'para' && b.bullet?.text === '•')
  const last = paras[3]
  assert.ok(last.kind === 'para' && last.pageBreakBefore && last.align === 'center')
  assert.ok('text' in last.runs[0] && last.runs[0].text === 'Page two & <more>')

  const r = await docxToPdf(bytes, fonts)
  assert.equal(r.pages, 2)
  assert.deepEqual(r.skipped, [])
})

test('buildXlsx -> readXlsx round trip keeps numbers, text IDs and bold header', () => {
  const bytes = buildXlsx([
    { name: 'Page 1', rows: [['Roll', 'Name', 'Marks'], ['007', 'Arun', 91.5], ['008', 'தமிழ்', null]], boldRows: [0] },
    { name: 'Page 2', rows: [['only', 1]] },
  ])
  const wb = readXlsx(bytes)
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Page 1', 'Page 2'])
  const rows = wb.sheets[0].rows
  assert.deepEqual(rows.map((r) => r.map((c) => c.text)), [['Roll', 'Name', 'Marks'], ['007', 'Arun', '91.5'], ['008', 'தமிழ்', '']])
  assert.ok(rows[0][0].bold && !rows[1][0].bold)
  assert.ok(rows[1][2].numeric && !rows[1][0].numeric)
})

test('buildPptx: one picture per slide, converts back to a PDF of the same size', async () => {
  const jpeg = fixture('tiny.jpg')
  const bytes = buildPptx([{ jpeg, width: 64, height: 36 }, { jpeg, width: 64, height: 36 }], 960, 540)
  const files = unzip(bytes)
  assert.ok(files['ppt/slides/slide2.xml'] && files['ppt/media/page1.jpg'])
  const r = await pptxToPdf(bytes, fonts)
  assert.equal(r.slides, 2)
  const doc = await getDocument({ data: r.bytes.slice(), verbosity: 0 }).promise
  assert.deepEqual((await doc.getPage(2)).view.map(Math.round), [0, 0, 960, 540])
})

test('csv and plain text -> PDF', async () => {
  const c = await csvToPdf(new TextEncoder().encode('Name,Fee\nSelvi,"1,250"\nகுமார்,900\n'), fonts)
  assert.equal(c.pages, 1)
  assert.ok((await pdfText(c.bytes))[0].includes('1,250'))
  const long = Array.from({ length: 140 }, (_, i) => `Line ${i + 1}`).join('\n')
  const t = await textToPdf(new TextEncoder().encode(long), fonts)
  assert.ok(t.pages >= 2)
  const all = (await pdfText(t.bytes)).join('')
  assert.ok(all.includes('Line 1') && all.includes('Line 140'))
})

// ------------------------------------------------------------------ PDF -> Word / Excel analysis

const item = (str: string, x: number, y: number, size = 11, bold = false): TItem => ({ str, x, y, w: str.length * size * 0.5, size, bold })

test('toParagraphs: joins wrapped lines, finds headings, bullets and centred text', () => {
  const lines = groupLines([
    item('Annual Report', 220, 60, 20, true),
    item('This paragraph wraps across two lines because it is long enough to', 72, 100),
    item('reach the right margin of the page.', 72, 114),
    item('• First point', 72, 150),
    item('• Second point', 72, 164),
    item('Centred', 280, 200),
  ])
  const paras = toParagraphs(lines, 595)
  const texts = paras.map((p) => p.runs.map((r) => r.text).join(''))
  assert.equal(texts[0], 'Annual Report')
  assert.ok(paras[0].heading)
  assert.ok(texts.some((t) => t.startsWith('This paragraph wraps') && t.endsWith('the page.')), texts.join(' | '))
  const bullets = paras.filter((p) => p.bullet)
  assert.deepEqual(bullets.map((p) => p.runs.map((r) => r.text).join('')), ['First point', 'Second point'])
  assert.equal(paras.at(-1)?.align, 'center')
})

test('toRows: column detection and number cells', () => {
  const lines = groupLines([
    item('Roll', 50, 100), item('Name', 150, 100), item('Amount', 400, 100),
    item('00123', 50, 114), item('Selvarani', 150, 114), item('1,25,000.50', 400, 114),
    item('00124', 50, 128), item('Arun Kumar', 150, 128), item('(2,500)', 400, 128),
  ])
  const rows = toRows(lines)
  assert.deepEqual(rows, [
    ['Roll', 'Name', 'Amount'],
    ['00123', 'Selvarani', 125000.5],
    ['00124', 'Arun Kumar', -2500],
  ])
  assert.equal(toCellValue('007'), '007')
  assert.equal(toCellValue('12,34,567'), 1234567)
  assert.equal(toCellValue('9876543210123456789'), '9876543210123456789')
  assert.equal(pageToText(lines).split('\n').length, 3)
})

test('toRows: real Office PDF layout (wide space items, right-aligned numbers, Tamil vowel signs)', () => {
  // item positions taken from Excel's own PDF export of the fixture workbook
  const it = (str: string, x: number, w: number, y: number, size = 11): TItem => ({ str, x, y, w, size })
  const lines = groupLines([
    it('Fee collection 2026', 53, 113, 80, 14),
    it('Roll No', 53, 33, 100), it(' ', 86, 16, 100), it('Name', 102, 27, 100), it(' ', 129, 101, 100), it('Date', 230, 22, 100), it(' ', 251, 50, 100), it('Amount', 301, 36, 100),
    it('00123', 53, 28, 116), it(' ', 81, 21, 116), it('Selvarani', 102, 41, 116), it(' ', 143, 103, 116), it('19-03-2026', 245, 52, 116), it(' ', 297, 43, 116), it('125,000.50', 340, 51, 116),
    it('00125', 53, 28, 132), it('க', 102, 10, 132), it('ொ', 121, 8, 132), it('.', 129, 3, 132), it('செல்வராணி', 134, 77, 132), it('21-03-2026', 245, 52, 132), it('1,234,567.25', 332, 59, 132),
  ])
  assert.deepEqual(toRows(lines), [
    ['Fee collection 2026', null, null, null],
    ['Roll No', 'Name', 'Date', 'Amount'],
    ['00123', 'Selvarani', '19-03-2026', 125000.5],
    ['00125', 'கொ. செல்வராணி', '21-03-2026', 1234567.25],
  ])
  assert.ok(pageToText(lines).includes('கொ. செல்வராணி'))
})
