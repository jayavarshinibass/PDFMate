// Run with: npm test
// PDF -> AutoCAD DXF: real pdf.js operator lists in, a DXF for every AutoCAD version out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync } from 'node:fs'
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  CAD_VERSIONS,
  CAD_FORMAT_GROUPS,
  cadVersion,
  shapesFromOperators,
  textShape,
  writeDxf,
  dxfText,
  aciColor,
  type CadPage,
  type OpsTable,
  type Pt,
} from '../src/lib/cad.ts'

/** A small "plan": a room outline, a dashed red line, a circle, text and a rotated label. */
async function drawingPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([400, 300])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.drawRectangle({ x: 50, y: 50, width: 200, height: 100, borderColor: rgb(0, 0, 0), borderWidth: 1 })
  page.drawLine({ start: { x: 50, y: 200 }, end: { x: 350, y: 200 }, color: rgb(1, 0, 0), thickness: 0.5, dashArray: [4, 2] })
  page.drawCircle({ x: 300, y: 100, size: 30, borderColor: rgb(0, 0, 1), borderWidth: 1 })
  page.drawRectangle({ x: 0, y: 0, width: 400, height: 300, color: rgb(1, 1, 1) }) // white background-like fill drawn last: ignored
  page.drawRectangle({ x: 60, y: 60, width: 20, height: 20, color: rgb(0.5, 0.5, 0.5) }) // grey fill: kept
  page.drawText('LIVING 4500 x 3000', { x: 60, y: 160, size: 10, font })
  page.drawText('100% ^ok', { x: 360, y: 60, size: 8, font, rotate: degrees(90) })
  return doc.save()
}

async function readCad(bytes: Uint8Array): Promise<CadPage[]> {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const pages: CadPage[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const vp = page.getViewport({ scale: 1, rotation: page.rotate })
    const t = vp.transform as [number, number, number, number, number, number]
    const toPage = ([x, y]: Pt): Pt => [t[0] * x + t[2] * y + t[4], vp.height - (t[1] * x + t[3] * y + t[5])]
    const ol = await page.getOperatorList()
    const shapes = shapesFromOperators(ol.fnArray, ol.argsArray, OPS as unknown as OpsTable, toPage)
    for (const it of (await page.getTextContent()).items) {
      if (!('str' in it)) continue
      const s = textShape(it.str, it.transform as [number, number, number, number, number, number], t, vp.height)
      if (s) shapes.push(s)
    }
    pages.push({ width: vp.width, height: vp.height, shapes })
  }
  return pages
}

/** DXF -> list of [code, value] pairs. */
function pairs(dxf: string): [number, string][] {
  const lines = dxf.split('\r\n')
  const out: [number, string][] = []
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([Number(lines[i]), lines[i + 1]])
  return out
}

test('cad: versions cover AutoCAD 2000 to today, grouped by file format', () => {
  assert.equal(CAD_VERSIONS[0].id, '2000')
  assert.equal(cadVersion('2000').code, 'AC1015')
  assert.equal(cadVersion('2004').code, 'AC1018')
  assert.equal(cadVersion('2009').code, 'AC1021')
  assert.equal(cadVersion('2012').code, 'AC1024')
  assert.equal(cadVersion('2017').code, 'AC1027')
  assert.equal(cadVersion('2025').code, 'AC1032')
  assert.equal(cadVersion('nonsense').id, '2018')
  assert.equal(CAD_FORMAT_GROUPS.length, 6)
  assert.equal(new Set(CAD_VERSIONS.map((v) => v.id)).size, CAD_VERSIONS.length)
})

test('cad: reads lines, rectangles, circles, fills and text from a real PDF', async () => {
  const [page] = await readCad(await drawingPdf())
  const polys = page.shapes.filter((s) => s.kind === 'poly')
  const circles = page.shapes.filter((s) => s.kind === 'circle')
  const texts = page.shapes.filter((s) => s.kind === 'text')

  const room = polys.find((s) => s.kind === 'poly' && s.closed && s.layer === 'PDF_LINES')
  assert.ok(room && room.kind === 'poly')
  assert.equal(room.pts.length, 4)
  const xs = room.pts.map((p) => p[0]).sort((a, b) => a - b)
  const ys = room.pts.map((p) => p[1]).sort((a, b) => a - b)
  assert.deepEqual([Math.round(xs[0]), Math.round(xs[3]), Math.round(ys[0]), Math.round(ys[3])], [50, 250, 50, 150]) // y up, as in the PDF

  const dashed = polys.find((s) => s.kind === 'poly' && s.dashed)
  assert.ok(dashed && dashed.kind === 'poly', 'dashed line kept as dashed')
  assert.equal(dashed.color, '#ff0000')
  assert.equal(dashed.pts.length, 2)

  assert.equal(circles.length, 1)
  const c = circles[0]
  assert.ok(c.kind === 'circle')
  assert.ok(Math.abs(c.c[0] - 300) < 0.5 && Math.abs(c.c[1] - 100) < 0.5 && Math.abs(c.r - 30) < 0.5)

  const fills = polys.filter((s) => s.layer === 'PDF_FILLS')
  assert.equal(fills.length, 1, 'white fill skipped, grey fill kept')

  const living = texts.find((s) => s.kind === 'text' && s.str.startsWith('LIVING'))
  assert.ok(living && living.kind === 'text')
  assert.ok(Math.abs(living.at[0] - 60) < 0.5 && Math.abs(living.at[1] - 160) < 0.5 && Math.abs(living.h - 10) < 0.5)
  assert.equal(living.rot, 0)
  const turned = texts.find((s) => s.kind === 'text' && s.str.includes('100%'))
  assert.ok(turned && turned.kind === 'text' && Math.abs(turned.rot - 90) < 0.01)
})

test('cad: writes a well-formed DXF for every AutoCAD version', async () => {
  const pages = await readCad(await drawingPdf())
  const outDir = process.env.CAD_OUT
  if (outDir) mkdirSync(outDir, { recursive: true })
  for (const g of CAD_FORMAT_GROUPS) {
    const { text, counts } = writeDxf([...pages, ...pages], { code: g.code, unit: 'mm', scale: 50 })
    if (outDir) writeFileSync(`${outDir}/${g.code}.dxf`, text)
    const p = pairs(text)
    assert.ok(text.endsWith('  0\r\nEOF\r\n'))
    assert.deepEqual(p[p.findIndex(([c, v]) => c === 9 && v === '$ACADVER') + 1], [1, g.code])
    // sections in order
    const sections = p.filter((_, i) => i > 0 && p[i - 1][0] === 0 && p[i - 1][1] === 'SECTION').map(([, v]) => v)
    assert.deepEqual(sections, ['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS'])
    // every handle unique, and below $HANDSEED
    const body = p.slice(p.findIndex(([c, v]) => c === 2 && v === 'CLASSES'))
    const handles = body.filter(([c]) => c === 5 || c === 105).map(([, v]) => parseInt(v, 16))
    assert.equal(new Set(handles).size, handles.length)
    const seed = parseInt(p[p.findIndex(([c, v]) => c === 9 && v === '$HANDSEED') + 1][1], 16)
    assert.ok(Math.max(...handles) < seed)
    // every pointer points at something that exists
    const known = new Set(handles)
    for (const [c, v] of body) if ((c === 330 || c === 350 || c === 340 || c === 390) && v !== '0') assert.ok(known.has(parseInt(v, 16)), `${c} -> ${v}`)
    // true colour only from 2004 on
    assert.equal(p.some(([c]) => c === 420), g.code !== 'AC1015')
    assert.equal(counts.circles, 2)
    // scale 1:50 in mm: the 200 pt wide room is 200 * 25.4/72 * 50 = 3527.78 mm
    const lw = p.findIndex(([c, v]) => c === 0 && v === 'LWPOLYLINE')
    assert.ok(lw > 0)
    const circle = p.findIndex(([c, v]) => c === 0 && v === 'CIRCLE')
    const r = Number(p.slice(circle).find(([c]) => c === 40)![1])
    assert.ok(Math.abs(r - 30 * (25.4 / 72) * 50) < 0.01)
  }
})

test('cad: text is escaped for AutoCAD; old versions get \\U+ codes', () => {
  assert.equal(dxfText('50%% off ^ ok', true), '50%%% off ^  ok')
  assert.equal(dxfText('அ1', false), '\\U+0B851')
  assert.equal(dxfText('அ1', true), 'அ1')
  assert.equal(aciColor('#ff0000'), 1)
  assert.equal(aciColor('#000000'), 7)
  assert.equal(aciColor('#0000fe'), 5)
})
