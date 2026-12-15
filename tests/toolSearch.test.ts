import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchTools } from '../src/lib/toolSearch.ts'

const TOOLS = [
  { id: 'merge', name: 'Merge PDF', desc: 'Join several PDFs into one file, in the order you choose.' },
  { id: 'compress', name: 'Compress', desc: 'Shrink PDFs and photos to fit exam and job portal limits.', tag: 'Exams' },
  { id: 'pdf-word', name: 'PDF to Word', desc: 'Turn a PDF into an editable Word file.' },
  { id: 'word-pdf', name: 'Word to PDF', desc: 'Make a PDF from a .docx document.' },
  { id: 'mask', name: 'Mask Aadhaar', desc: 'Hide the first 8 Aadhaar digits.', tag: 'India' },
  { id: 'idcard', name: 'ID Card Copy', desc: 'Front and back of Aadhaar, PAN or licence on one A4 page.', tag: 'India' },
  { id: 'unlock', name: 'Unlock PDF', desc: 'Remove a known password and print or copy limits.' },
  { id: 'protect', name: 'Protect PDF', desc: 'Lock a PDF with a password before you send it.' },
  { id: 'pdf-cad', name: 'PDF to AutoCAD', desc: 'Turn drawing PDFs into editable AutoCAD files.' },
]
const ids = (q: string) => searchTools(TOOLS, q).map((t) => t.id)

test('empty query keeps every tool in order', () => {
  assert.deepEqual(ids('  '), TOOLS.map((t) => t.id))
})

test('name matches come first and word order picks the direction', () => {
  assert.equal(ids('word to pdf')[0], 'word-pdf')
  assert.equal(ids('pdf to word')[0], 'pdf-word')
  assert.equal(ids('merge')[0], 'merge')
})

test('everyday words find tools their names do not mention', () => {
  assert.equal(ids('reduce size')[0], 'compress')
  assert.deepEqual(ids('password').sort(), ['protect', 'unlock'])
  assert.equal(ids('dwg')[0], 'pdf-cad')
  assert.equal(ids('docx').length, 2)
})

test('aadhaar finds both Aadhaar tools, mask first', () => {
  assert.deepEqual(ids('aadhaar'), ['mask', 'idcard'])
})

test('small typos and partial words still match', () => {
  assert.equal(ids('comprss')[0], 'compress')
  assert.equal(ids('pasword').length, 2)
  assert.equal(ids('aadhar')[0], 'mask')
  assert.equal(ids('compre')[0], 'compress')
})

test('nonsense finds nothing', () => {
  assert.deepEqual(ids('zzqx'), [])
})
