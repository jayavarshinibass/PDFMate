// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanFileName, splitExt } from '../src/lib/names.ts'

test('splitExt keeps the real extension', () => {
  assert.deepEqual(splitExt('report.final.pdf'), ['report.final', '.pdf'])
  assert.deepEqual(splitExt('Fees-jpg.zip'), ['Fees-jpg', '.zip'])
  assert.deepEqual(splitExt('README'), ['README', ''])
  assert.deepEqual(splitExt('.pdf'), ['.pdf', ''])
})

test('cleanFileName: what the user types becomes a safe name', () => {
  assert.equal(cleanFileName('Admission 2026', '.pdf', 'x'), 'Admission 2026.pdf')
  assert.equal(cleanFileName('மதிப்பெண் சான்றிதழ்', '.pdf', 'x'), 'மதிப்பெண் சான்றிதழ்.pdf')
  assert.equal(cleanFileName('Notice.pdf', '.pdf', 'x'), 'Notice.pdf', 'typed extension is not doubled')
  assert.equal(cleanFileName('a/b\\c:d*e?"f<g>h|i', '.docx', 'x'), 'a b c d e f g h i.docx')
  assert.equal(cleanFileName('  ..hidden.. ', '.pdf', 'x'), 'hidden.pdf')
  assert.equal(cleanFileName('line one\nline\ttwo', '.txt', 'x'), 'line one line two.txt')
  assert.equal(cleanFileName('   ', '.pdf', 'merged'), 'merged.pdf', 'empty falls back')
  assert.equal(cleanFileName('///', '.pdf', 'merged'), 'merged.pdf')
  assert.equal(cleanFileName('CON', '.pdf', 'x'), 'CON_.pdf', 'Windows reserved name')
  assert.equal([...cleanFileName('த'.repeat(300), '.pdf', 'x')].length, 124)
})
