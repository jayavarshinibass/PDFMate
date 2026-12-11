// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boxesFor, charSpan, findSensitive, joinPieces, verhoeffDigit, verhoeffValid } from '../src/lib/redact.ts'

// Made-up numbers with a valid check digit (not real people)
const aadhaar = (first11: string) => first11 + verhoeffDigit(first11)
const A = aadhaar('23456789012') // 12 digits, valid
const fmt = (d: string) => d.replace(/(\d{4})(?=\d)/g, '$1 ')

test('Verhoeff check digit', () => {
  assert.equal(verhoeffValid(A), true)
  const wrong = A.slice(0, 11) + ((Number(A[11]) + 1) % 10)
  assert.equal(verhoeffValid(wrong), false)
  assert.equal(verhoeffValid('2363'), true) // classic textbook example: 236 -> 3
})

test('finds Aadhaar in common formats and masks all but last 4', () => {
  for (const s of [fmt(A), A, A.replace(/(\d{4})(?=\d)/g, '$1-')]) {
    const [m] = findSensitive(`Aadhaar No: ${s}.`, ['aadhaar'])
    assert.ok(m, `missed ${s}`)
    assert.equal(m.masked.replace(/\D/g, '').length, 4)
    assert.ok(m.masked.endsWith(A.slice(8)))
    assert.ok(m.masked.startsWith('XXXX'))
  }
  assert.equal(findSensitive(`Aadhaar No: ${fmt(A)}`, ['aadhaar'])[0].masked, `XXXX XXXX ${A.slice(8)}`)
})

test('ignores numbers that are not Aadhaar', () => {
  const bad = A.slice(0, 11) + ((Number(A[11]) + 1) % 10)
  assert.equal(findSensitive(`A/c ${bad}`, ['aadhaar']).length, 0) // checksum fails
  assert.equal(findSensitive(`1${A.slice(1)}`, ['aadhaar']).length, 0) // starts with 1
  assert.equal(findSensitive(`99${A}`, ['aadhaar']).length, 0) // part of a longer number
  assert.equal(findSensitive('XXXX XXXX 1234', ['aadhaar']).length, 0) // already masked
})

test('VID wins over an Aadhaar-looking part inside it', () => {
  const vid = `9${A.slice(0, 11)}${A.slice(8)}`.slice(0, 16)
  const ms = findSensitive(`VID : ${fmt(vid)}`, ['aadhaar', 'vid'])
  assert.equal(ms.length, 1)
  assert.equal(ms[0].kind, 'vid')
  assert.equal(ms[0].masked, `XXXX XXXX XXXX ${vid.slice(12)}`)
})

test('PAN and mobile', () => {
  assert.equal(findSensitive('PAN: ABCPE1234F', ['pan'])[0].masked, 'XXXXXX234F')
  assert.equal(findSensitive('Mob +91 98765 43210', ['mobile'])[0].masked, '+XX XXXXX X3210')
  assert.equal(findSensitive('Mob 9876543210', ['mobile'])[0].masked, 'XXXXXX3210')
  assert.equal(findSensitive('Pin 600028', ['mobile']).length, 0)
})

test('number split across pdf.js items is found and boxed per item', () => {
  const pieces = [{ str: 'Aadhaar: ' }, { str: fmt(A).slice(0, 9) }, { str: fmt(A).slice(9), hasEOL: true }, { str: 'next line' }]
  const { text, map } = joinPieces(pieces)
  const [m] = findSensitive(text, ['aadhaar'])
  assert.ok(m)
  const geom = [
    { baseX: 10, baseY: 100, size: 10, width: 45 },
    { baseX: 55, baseY: 100, size: 10, width: 50 },
    { baseX: 105, baseY: 100, size: 10, width: 22 },
    null,
  ]
  const { boxes, located } = boxesFor(m.maskStart, m.maskEnd, map, pieces, geom)
  assert.equal(located, true)
  // first 8 digits live entirely in item 1 ("2345 6789")
  assert.equal(boxes.length, 1)
  assert.equal(boxes[0].text, 'XXXX XXXX')
  assert.ok(boxes[0].x < 55 && boxes[0].x + boxes[0].w > 105) // whole item, padded
  // never matched across a line break
  assert.equal(findSensitive(joinPieces([{ str: A.slice(0, 6), hasEOL: true }, { str: A.slice(6) }]).text, ['aadhaar']).length, 0)
})

test('charSpan treats spaces as narrower', () => {
  const [a, b] = charSpan('1234 5678', 0, 4)
  assert.equal(a, 0)
  assert.ok(b > 4 / 9 && b < 0.5)
})

test('charSpan uses measured widths when given', () => {
  // "Mo 98": wide M, narrow space -> the digits start further right than a naive guess
  const prefix = [0, 83, 139, 167, 223, 279]
  assert.deepEqual(charSpan('Mo 98', 3, 5, prefix), [167 / 279, 1])
  // bad measurement -> falls back to the estimate
  assert.deepEqual(charSpan('ab', 0, 1, [0, 0, 0]), [0, 0.5])
})
