// Unlock/Protect: fixtures were locked by pypdf and MuPDF (test oracles only, not shipped).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PDFDocument, PDFRawStream, PDFName, PDFArray, decodePDFRawStream } from 'pdf-lib'
import { md5, rc4 } from '../src/lib/cipher.ts'
import { PasswordError, isLocked, protectPdf, unlockPdf } from '../src/lib/pdfCrypt.ts'

const dir = new URL('./fixtures/locked/', import.meta.url)
const fixture = (n: string) => new Uint8Array(readFileSync(new URL(`locked-${n}.pdf`, dir)))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

/** All page content as text (both literal and hex-encoded Tj strings are searched). */
async function pageText(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes) // throws if still encrypted
  let out = ''
  for (const page of doc.getPages()) {
    const c = page.node.lookup(PDFName.of('Contents'))
    const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c]
    for (const s of streams) if (s instanceof PDFRawStream) out += new TextDecoder('latin1').decode(decodePDFRawStream(s).decode())
  }
  return { doc, out }
}
const hasText = (out: string, text: string) => out.includes(text) || out.toLowerCase().includes(hex(new TextEncoder().encode(text)))

test('md5 and rc4 match the standard test vectors', () => {
  assert.equal(hex(md5(new Uint8Array(0))), 'd41d8cd98f00b204e9800998ecf8427e')
  assert.equal(hex(md5(new TextEncoder().encode('abc'))), '900150983cd24fb0d6963f7d28e17f72')
  assert.equal(hex(md5(new TextEncoder().encode('a'.repeat(1000)))), 'cabe45dcc9ae5b66ba86600cca6b8ba8')
  assert.equal(hex(rc4(new TextEncoder().encode('Key'), new TextEncoder().encode('Plaintext'))), 'bbf316e8d940af0ad3')
})

for (const name of ['rc4-40', 'rc4-128', 'aes-128', 'aes-256', 'aes-256-r5', 'mupdf-objstm', 'mupdf-rc4-objstm']) {
  test(`unlock ${name} with the open password and with the owner password`, async () => {
    const locked = fixture(name)
    assert.equal(await isLocked(locked), true)
    await assert.rejects(unlockPdf(locked), (e) => e instanceof PasswordError && e.kind === 'need')
    await assert.rejects(unlockPdf(locked, 'nope'), (e) => e instanceof PasswordError && e.kind === 'wrong')
    for (const pw of ['abc123', 'owner9']) {
      const r = await unlockPdf(locked, pw)
      assert.equal(r.wasLocked, true)
      assert.equal(await isLocked(r.bytes), false)
      const { doc, out } = await pageText(r.bytes)
      assert.equal(doc.getPageCount(), 2)
      assert.ok(hasText(out, 'PDFMate secret page 1'), 'page 1 text readable')
      assert.ok(hasText(out, 'PDFMate secret page 2'), 'page 2 text readable')
      assert.equal(doc.getTitle(), 'Secret title')
    }
  })
}

test('a restriction-only PDF unlocks without a password', async () => {
  const r = await unlockPdf(fixture('restrict-only'))
  assert.equal(r.onlyRestrictions, true)
  const { out } = await pageText(r.bytes)
  assert.ok(hasText(out, 'PDFMate secret page 2'))
})

test('a PDF without a password comes back untouched', async () => {
  const plain = await (await PDFDocument.create()).save()
  const r = await unlockPdf(plain)
  assert.equal(r.bytes, plain)
  assert.equal(r.wasLocked, false)
})

test('protect (AES-256) then unlock round-trips, wrong password is refused', async () => {
  const plain = (await unlockPdf(fixture('aes-128'), 'abc123')).bytes
  for (const restrict of [false, true]) {
    const locked = await protectPdf(plain, { password: 'தமிழ் pass 1', restrict })
    assert.equal(await isLocked(locked), true)
    await assert.rejects(unlockPdf(locked, 'wrong'), (e) => e instanceof PasswordError && e.kind === 'wrong')
    const r = await unlockPdf(locked, 'தமிழ் pass 1')
    const { doc, out } = await pageText(r.bytes)
    assert.ok(hasText(out, 'PDFMate secret page 1'))
    assert.equal(doc.getTitle(), 'Secret title')
  }
  await assert.rejects(protectPdf(fixture('aes-128'), { password: 'x' }), /already has a password/)
})

test('other tools: restricted PDFs just work, locked ones say to use Unlock PDF', async () => {
  const { mergePdfs, getPageCount } = await import('../src/lib/pdf.ts')
  const merged = await mergePdfs([fixture('restrict-only'), fixture('restrict-only')])
  const { out } = await pageText(merged)
  assert.ok(hasText(out, 'PDFMate secret page 1'), 'pages are decrypted, not copied scrambled')
  assert.equal(await getPageCount(merged), 4)
  await assert.rejects(mergePdfs([fixture('aes-256'), fixture('restrict-only')]), /Unlock PDF/)
})
