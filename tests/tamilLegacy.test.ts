// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { convertLegacy, detectEncoding, encodingFromFontName } from '../src/lib/tamilLegacy.ts'

test('Bamini words', () => {
  const cases: [string, string][] = [
    ['jkpo;', 'தமிழ்'],
    ['tzf;fk;', 'வணக்கம்'],
    ['nfhL', 'கொடு'], // ெ + க + ா + டு -> கொடு
    ['Nfhit', 'கோவை'],
    ['nfsutk;', 'கௌரவம்'],
    ['];hP', 'ஸ்ரீ'],
    ['f;N\\kk;', 'க்ஷேமம்'],
    ['Mrphpau;', 'ஆசிரியர்'], // ரி uses the short ர
    ['fy;Yhhp', 'கல்லூரி'],
    ['gs;spf;$lk;', 'பள்ளிக்கூடம்'],
    ['ntt;NtW', 'வெவ்வேறு'], // must NOT become வௌ
    ['njspT', 'தெளிவு'], // ெ + ள + ி stays தெளி, not ௌ
    ['jkpo;ehL muR> nrd;id - 600 009.', 'தமிழ்நாடு அரசு, சென்னை - 600 009.'],
    ['ngau;: KUfd;; taJ 45!', 'பெயர்: முருகன்; வயது 45!'],
    ['[dthp', 'ஜனவரி'],
  ]
  for (const [bamini, unicode] of cases) assert.equal(convertLegacy(bamini, 'bamini'), unicode, bamini)
})

test('TSCII words (as text extraction shows them, Windows-1252)', () => {
  const cases: [string, string][] = [
    ['¾Á¢ú', 'தமிழ்'],
    ['Å½ì¸õ', 'வணக்கம்'],
    ['¦¸¡Î', 'கொடு'],
    ['§¸¡¨Å', 'கோவை'],
    ['¦¸ªÃÅõ', 'கௌரவம்'],
    ['\u0082', 'ஸ்ரீ'], // byte 0x82 as a raw control character
    ['‚', 'ஸ்ரீ'], // same byte as Windows-1252 shows it
    ['«·Ð', 'அஃது'],
  ]
  for (const [tscii, unicode] of cases) assert.equal(convertLegacy(tscii, 'tscii'), unicode, tscii)
})

test('plain English is left alone by TSCII and detected as not-Tamil', () => {
  assert.equal(convertLegacy('Hello World 2024', 'tscii'), 'Hello World 2024')
  assert.equal(detectEncoding('Government of Tamil Nadu, Chennai 600 009'), null)
  assert.equal(detectEncoding('Name: Ravi; Age: 45; City: Madurai'), null)
})

test('detects Bamini and TSCII from the text', () => {
  assert.equal(detectEncoding('jkpo;ehL muR> nrd;id - 600 009. tzf;fk;'), 'bamini')
  assert.equal(detectEncoding('¾Á¢ú¿¡Î «ÃÍ'), 'tscii')
})

test('detects encoding from PDF font names', () => {
  assert.equal(encodingFromFontName('ABCDEF+Bamini'), 'bamini')
  assert.equal(encodingFromFontName('Baamini-Bold'), 'bamini')
  assert.equal(encodingFromFontName('TSC_Avarangal'), 'tscii')
  assert.equal(encodingFromFontName('Helvetica'), null)
  assert.equal(encodingFromFontName(undefined), null)
})

// ---- writing Unicode Tamil back into PDFs ----
import { readFileSync } from 'node:fs'
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib'
import { applyOverlays, syllables } from '../src/lib/pdf.ts'

test('syllables keeps conjunct ligatures and Latin runs together', () => {
  assert.deepEqual(syllables('துறை, சென்னை - 600'), ['து', 'றை', ', ', 'செ', 'ன்', 'னை', ' - 600'])
  assert.deepEqual(syllables('க்ஷேமம் ஸ்ரீ'), ['க்ஷே', 'ம', 'ம்', ' ', 'ஸ்ரீ'])
})

test('actualText stores the logical text for every syllable', async () => {
  const d = await PDFDocument.create()
  d.addPage([300, 100])
  const fonts = { tamil: readFileSync(new URL('../src/assets/fonts/NotoSansTamil-Regular.ttf', import.meta.url)) }
  const out = await applyOverlays(
    await d.save(),
    [{ kind: 'text', page: 0, x: 10, y: 10, text: 'சென்னை 600', size: 12, color: [0, 0, 0], actualText: true }],
    fonts,
  )
  const props = (await PDFDocument.load(out)).getPage(0).node.Resources()!.lookup(PDFName.of('Properties'), PDFDict)
  const texts = props.values().map((v) => (v as PDFDict).get(PDFName.of('ActualText'))!.toString())
  assert.equal(texts.length, 4) // செ ன் னை " 600"
  assert.ok(texts.every((t) => t.startsWith('<FEFF'))) // UTF-16 text strings
})
