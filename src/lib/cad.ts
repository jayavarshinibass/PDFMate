/**
 * PDF -> AutoCAD drawing (DXF), any AutoCAD format from 2000 to the current one.
 *
 * The lines, curves, circles, filled shapes and text of each page are read from pdf.js'
 * operator list and written as real CAD entities (LINE, LWPOLYLINE, CIRCLE, TEXT), so they
 * can be selected, measured and edited in AutoCAD. Scanned pages are pictures and have no
 * lines to convert.
 *
 * Everything here is pure (no DOM) so it is unit tested in Node; the caller passes pdf.js'
 * OPS table and the page's operator list.
 */

export type Pt = [number, number]
type Matrix = [number, number, number, number, number, number]

// ------------------------------------------------------------------ versions

/**
 * AutoCAD keeps one file format for several releases. 2018 is still the current format
 * (AutoCAD 2018 up to today's releases all write AC1032).
 */
const FORMATS: { code: string; releases: string[] }[] = [
  { code: 'AC1015', releases: ['2000', '2000i', '2002'] },
  { code: 'AC1018', releases: ['2004', '2005', '2006'] },
  { code: 'AC1021', releases: ['2007', '2008', '2009'] },
  { code: 'AC1024', releases: ['2010', '2011', '2012'] },
  { code: 'AC1027', releases: ['2013', '2014', '2015', '2016', '2017'] },
  { code: 'AC1032', releases: ['2018', '2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026', '2027'] },
]

export interface CadVersion {
  /** Release, e.g. "2010". */
  id: string
  label: string
  /** DXF $ACADVER, e.g. "AC1024". */
  code: string
  /** "AutoCAD 2010 format" - the format family this release reads and writes. */
  format: string
}

export const CAD_VERSIONS: CadVersion[] = FORMATS.flatMap((f) =>
  f.releases.map((r) => ({ id: r, label: `AutoCAD ${r}`, code: f.code, format: `AutoCAD ${f.releases[0]} format` })),
)

export const CAD_FORMAT_GROUPS = FORMATS.map((f) => ({
  code: f.code,
  title: `AutoCAD ${f.releases[0]} – ${f.releases[f.releases.length - 1]}${f.code === 'AC1032' ? ' and newer' : ''}`,
  versions: CAD_VERSIONS.filter((v) => v.code === f.code),
}))

export const DEFAULT_CAD_VERSION = '2018'

export function cadVersion(id: string): CadVersion {
  return CAD_VERSIONS.find((v) => v.id === id) ?? CAD_VERSIONS.find((v) => v.id === DEFAULT_CAD_VERSION)!
}

export type CadUnit = 'mm' | 'in' | 'pt'
export const CAD_UNITS: { id: CadUnit; label: string }[] = [
  { id: 'mm', label: 'Millimetres' },
  { id: 'in', label: 'Inches' },
  { id: 'pt', label: 'PDF points' },
]
/** Drawing scales offered: 1:N. Real size = size on paper × N. */
export const CAD_SCALES = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000]

const UNIT_PER_PT: Record<CadUnit, number> = { mm: 25.4 / 72, in: 1 / 72, pt: 1 }
/** $INSUNITS: 4 = millimetres, 1 = inches, 0 = unitless. */
const INSUNITS: Record<CadUnit, number> = { mm: 4, in: 1, pt: 0 }

// ------------------------------------------------------------------ shapes

export type Layer = 'PDF_LINES' | 'PDF_FILLS' | 'PDF_TEXT' | 'PDF_PAGE'

interface Style {
  layer: Layer
  /** "#rrggbb", or null for "by layer". */
  color: string | null
  dashed?: boolean
}

export type Shape =
  | (Style & { kind: 'poly'; pts: Pt[]; closed: boolean })
  | (Style & { kind: 'circle'; c: Pt; r: number })
  | (Style & { kind: 'text'; at: Pt; h: number; rot: number; str: string })

/** One page in PDF points, origin bottom-left, y up (the CAD way round). */
export interface CadPage {
  width: number
  height: number
  shapes: Shape[]
}

// ------------------------------------------------------------------ reading pdf.js operators

/** The pdf.js OPS numbers this reader uses (pass pdf.js' own OPS object). */
export interface OpsTable {
  save: number
  restore: number
  transform: number
  setLineWidth: number
  setDash: number
  setGState: number
  setStrokeRGBColor: number
  setFillRGBColor: number
  setStrokeTransparent: number
  setFillTransparent: number
  paintFormXObjectBegin: number
  paintFormXObjectEnd: number
  constructPath: number
  stroke: number
  closeStroke: number
  fill: number
  eoFill: number
  fillStroke: number
  eoFillStroke: number
  closeFillStroke: number
  closeEOFillStroke: number
  endPath: number
}

/** pdf.js path buffer codes (DrawOPS). */
const D_MOVE = 0
const D_LINE = 1
const D_CURVE = 2
const D_QUAD = 3
const D_CLOSE = 4

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** m1 × m2 in PDF order: apply m2 first, then m1 (same as pdf.js Util.transform). */
export function mul(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

const apply = (m: Matrix, x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

type Seg = { kind: 'L'; to: Pt } | { kind: 'C'; c1: Pt; c2: Pt; to: Pt }
interface SubPath {
  start: Pt
  segs: Seg[]
  closed: boolean
}

/** Decode one pdf.js path buffer into sub-paths, every point through `m`. */
export function decodePath(buf: ArrayLike<number>, m: Matrix): SubPath[] {
  const subs: SubPath[] = []
  let cur: SubPath | null = null
  let last: Pt = [0, 0]
  for (let k = 0; k < buf.length; ) {
    const op = buf[k++]
    if (op === D_MOVE) {
      last = apply(m, buf[k], buf[k + 1])
      k += 2
      cur = { start: last, segs: [], closed: false }
      subs.push(cur)
    } else if (op === D_LINE) {
      const to = apply(m, buf[k], buf[k + 1])
      k += 2
      if (!cur) subs.push((cur = { start: last, segs: [], closed: false }))
      cur.segs.push({ kind: 'L', to })
      last = to
    } else if (op === D_CURVE) {
      const c1 = apply(m, buf[k], buf[k + 1])
      const c2 = apply(m, buf[k + 2], buf[k + 3])
      const to = apply(m, buf[k + 4], buf[k + 5])
      k += 6
      if (!cur) subs.push((cur = { start: last, segs: [], closed: false }))
      cur.segs.push({ kind: 'C', c1, c2, to })
      last = to
    } else if (op === D_QUAD) {
      // quadratic -> cubic
      const q = apply(m, buf[k], buf[k + 1])
      const to = apply(m, buf[k + 2], buf[k + 3])
      k += 4
      if (!cur) subs.push((cur = { start: last, segs: [], closed: false }))
      const c1: Pt = [last[0] + (2 / 3) * (q[0] - last[0]), last[1] + (2 / 3) * (q[1] - last[1])]
      const c2: Pt = [to[0] + (2 / 3) * (q[0] - to[0]), to[1] + (2 / 3) * (q[1] - to[1])]
      cur.segs.push({ kind: 'C', c1, c2, to })
      last = to
    } else if (op === D_CLOSE) {
      if (cur) {
        cur.closed = true
        last = cur.start
        cur = null
      }
    } else {
      break // unknown code: stop rather than read garbage
    }
  }
  return subs.filter((s) => s.segs.length > 0)
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

function bezier(p0: Pt, c1: Pt, c2: Pt, p1: Pt, t: number): Pt {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return [a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1]]
}

/** A sub-path of four curves that is a circle (how PDFs draw circles) -> centre and radius. */
export function asCircle(s: SubPath): { c: Pt; r: number } | null {
  const curves = s.segs.filter((g) => g.kind === 'C') as Extract<Seg, { kind: 'C' }>[]
  const lines = s.segs.filter((g) => g.kind === 'L')
  if (curves.length !== 4) return null
  // allow one closing line back to the start
  if (lines.length > 1 || (lines.length === 1 && dist((lines[0] as { to: Pt }).to, s.start) > 1e-3 * (1 + Math.abs(s.start[0])))) return null
  const ends: Pt[] = [s.start, ...curves.map((c) => c.to)]
  const c: Pt = [(ends[0][0] + ends[1][0] + ends[2][0] + ends[3][0]) / 4, (ends[0][1] + ends[1][1] + ends[2][1] + ends[3][1]) / 4]
  const r = dist(ends[0], c)
  if (r < 0.05) return null
  const tol = r * 0.015
  let prev = ends[0]
  for (const cv of curves) {
    if (Math.abs(dist(cv.to, c) - r) > tol) return null
    if (Math.abs(dist(bezier(prev, cv.c1, cv.c2, cv.to, 0.5), c) - r) > tol) return null
    prev = cv.to
  }
  if (dist(prev, ends[0]) > tol) return null
  return { c, r }
}

/** Sub-path -> points (curves flattened finely enough for drawings). */
export function flatten(s: SubPath): { pts: Pt[]; closed: boolean } {
  const pts: Pt[] = [s.start]
  let last = s.start
  for (const g of s.segs) {
    if (g.kind === 'L') {
      pts.push(g.to)
    } else {
      const len = dist(last, g.c1) + dist(g.c1, g.c2) + dist(g.c2, g.to)
      const n = Math.max(4, Math.min(64, Math.ceil(Math.sqrt(len) * 2)))
      for (let i = 1; i <= n; i++) pts.push(bezier(last, g.c1, g.c2, g.to, i / n))
    }
    last = g.to
  }
  // drop repeated points
  const out: Pt[] = []
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 1e-4) out.push(p)
  let closed = s.closed
  if (out.length > 2 && dist(out[0], out[out.length - 1]) < 1e-3) {
    out.pop()
    closed = true
  }
  return { pts: out, closed: closed && out.length > 2 }
}

interface GState {
  ctm: Matrix
  stroke: string | null
  fill: string | null
  dashed: boolean
}

/**
 * Walk a page's operator list and collect its line work.
 * `toPage` maps a point from PDF page space to CAD page space (points, y up).
 */
export function shapesFromOperators(fnArray: ArrayLike<number>, argsArray: unknown[], OPS: OpsTable, toPage: (p: Pt) => Pt): Shape[] {
  const shapes: Shape[] = []
  const stack: GState[] = []
  let gs: GState = { ctm: IDENTITY, stroke: '#000000', fill: '#000000', dashed: false }
  const strokeOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  const fillOps = new Set([OPS.fill, OPS.eoFill])

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i] as unknown[]
    switch (fn) {
      case OPS.save:
        stack.push({ ...gs })
        break
      case OPS.restore:
        if (stack.length) gs = stack.pop()!
        break
      case OPS.transform:
        gs.ctm = mul(gs.ctm, args as Matrix)
        break
      case OPS.paintFormXObjectBegin: {
        stack.push({ ...gs })
        const m = args?.[0] as Matrix | null
        if (m && m.length === 6) gs.ctm = mul(gs.ctm, Array.from(m) as Matrix)
        break
      }
      case OPS.paintFormXObjectEnd:
        if (stack.length) gs = stack.pop()!
        break
      case OPS.setStrokeRGBColor:
        gs.stroke = typeof args?.[0] === 'string' ? (args[0] as string) : gs.stroke
        break
      case OPS.setFillRGBColor:
        gs.fill = typeof args?.[0] === 'string' ? (args[0] as string) : gs.fill
        break
      case OPS.setStrokeTransparent:
        gs.stroke = null
        break
      case OPS.setFillTransparent:
        gs.fill = null
        break
      case OPS.setDash: {
        const arr = args?.[0]
        gs.dashed = Array.isArray(arr) && arr.some((v) => typeof v === 'number' && v > 0)
        break
      }
      case OPS.setGState: {
        // [[key, value], ...]: only the dash pattern matters here
        const entries = args?.[0]
        if (Array.isArray(entries))
          for (const e of entries)
            if (Array.isArray(e) && e[0] === 'D' && Array.isArray(e[1])) gs.dashed = Array.isArray(e[1][0]) && (e[1][0] as number[]).some((v) => v > 0)
        break
      }
      case OPS.constructPath: {
        const paint = args?.[0] as number
        const buf = (args?.[1] as unknown[] | undefined)?.[0] as ArrayLike<number> | null | undefined
        if (!buf || !buf.length) break
        const strokes = strokeOps.has(paint)
        const fills = fillOps.has(paint)
        if (!strokes && !fills) break // endPath: a clip, not drawn
        const color = strokes ? gs.stroke : gs.fill
        if (color === null) break
        // white fills are paper-coloured backgrounds and masks, not drawing
        if (fills && /^#f[a-f0-9]f[a-f0-9]f[a-f0-9]$/i.test(color)) break
        const style: Style = { layer: strokes ? 'PDF_LINES' : 'PDF_FILLS', color, dashed: strokes && gs.dashed }
        const m: Matrix = gs.ctm
        for (const sub of decodePath(buf, m)) {
          const mapped: SubPath = {
            start: toPage(sub.start),
            closed: sub.closed,
            segs: sub.segs.map((g) => (g.kind === 'L' ? { kind: 'L', to: toPage(g.to) } : { kind: 'C', c1: toPage(g.c1), c2: toPage(g.c2), to: toPage(g.to) })),
          }
          const circle = asCircle(mapped)
          if (circle) {
            shapes.push({ ...style, kind: 'circle', c: circle.c, r: circle.r })
            continue
          }
          const { pts, closed } = flatten(mapped)
          if (pts.length >= 2) shapes.push({ ...style, kind: 'poly', pts, closed })
        }
        break
      }
    }
  }
  return shapes
}

/** A pdf.js text item -> a TEXT shape. `vp` is the page viewport transform (scale 1). */
export function textShape(str: string, itemTransform: Matrix, vp: Matrix, pageHeight: number): Shape | null {
  // eslint-disable-next-line no-control-regex
  const clean = str.replace(/[\u0000-\u001f\u007f]/g, '').trimEnd()
  if (!clean.trim()) return null
  const m = mul(vp, itemTransform)
  const h = Math.hypot(m[2], m[3])
  if (!(h > 0.2)) return null
  // viewport space is y down; CAD is y up
  const rot = (Math.atan2(-m[1], m[0]) * 180) / Math.PI
  return { kind: 'text', layer: 'PDF_TEXT', color: null, at: [m[4], pageHeight - m[5]], h, rot: Math.round(rot * 1000) / 1000 || 0, str: clean }
}

// ------------------------------------------------------------------ DXF writer

/** Nearest of AutoCAD's basic colour numbers. Black -> 7 so it shows on black and white screens. */
export function aciColor(hex: string): number {
  const v = parseInt(hex.slice(1), 16)
  const r = (v >> 16) & 255
  const g = (v >> 8) & 255
  const b = v & 255
  const pal: [number, number, number, number][] = [
    [1, 255, 0, 0],
    [2, 255, 255, 0],
    [3, 0, 255, 0],
    [4, 0, 255, 255],
    [5, 0, 0, 255],
    [6, 255, 0, 255],
    [7, 0, 0, 0],
    [7, 255, 255, 255],
    [8, 128, 128, 128],
    [9, 192, 192, 192],
    [30, 255, 127, 0],
    [94, 0, 127, 0],
    [174, 0, 0, 127],
    [14, 127, 0, 0],
  ]
  let best = 7
  let bestD = Infinity
  for (const [n, pr, pg, pb] of pal) {
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2
    if (d < bestD) {
      bestD = d
      best = n
    }
  }
  return best
}

const num = (v: number) => {
  if (!Number.isFinite(v)) return '0.0'
  const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0')
  return s === '-0.0' ? '0.0' : s
}

const TAMIL = /[஀-௿]/

/**
 * Text for a DXF TEXT entity. `%%` starts AutoCAD control codes and `^` a caret code, so both
 * are escaped. Before AutoCAD 2007 DXF is not UTF-8: other letters go as \U+XXXX.
 */
export function dxfText(s: string, utf8: boolean): string {
  let out = ''
  for (const ch of s.replace(/%%/g, '%%%').replace(/\^/g, '^ ')) {
    const cp = ch.codePointAt(0)!
    if (cp < 0x80 || utf8) out += ch
    else if (cp <= 0xffff) out += `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
    else out += '?'
  }
  return out
}

export interface DxfOptions {
  /** DXF $ACADVER, e.g. "AC1024". */
  code: string
  unit: CadUnit
  /** 1:N drawing scale. */
  scale: number
  /** Gap between pages, as a share of the widest page. */
  gap?: number
}

export interface DxfResult {
  text: string
  entities: number
  counts: { lines: number; circles: number; texts: number; fills: number }
}

/** Write the pages as one DXF drawing, pages side by side left to right. */
export function writeDxf(pages: CadPage[], opts: DxfOptions): DxfResult {
  const ver = Number(opts.code.slice(2))
  const r2004 = ver >= 1018
  const utf8 = ver >= 1021
  const k = UNIT_PER_PT[opts.unit] * (opts.scale > 0 ? opts.scale : 1)
  const maxW = Math.max(1, ...pages.map((p) => p.width))
  const gap = maxW * (opts.gap ?? 0.1)

  const out: string[] = []
  const gi = (code: number, value: number) => out.push(String(code).padStart(3, ' '), String(Math.round(value)))
  const gf = (code: number, value: number) => out.push(String(code).padStart(3, ' '), num(value))
  const gs = (code: number, value: string) => out.push(String(code).padStart(3, ' '), value)

  let next = 1
  const handle = () => (next++).toString(16).toUpperCase()

  // fixed handles
  const H = {
    vportTable: handle(),
    vport: handle(),
    ltypeTable: handle(),
    ltByBlock: handle(),
    ltByLayer: handle(),
    ltCont: handle(),
    ltDashed: handle(),
    layerTable: handle(),
    styleTable: handle(),
    styleStd: handle(),
    styleTamil: handle(),
    viewTable: handle(),
    ucsTable: handle(),
    appidTable: handle(),
    appidAcad: handle(),
    dimTable: handle(),
    dimStd: handle(),
    brTable: handle(),
    brModel: handle(),
    brPaper: handle(),
    blkModel: handle(),
    endModel: handle(),
    blkPaper: handle(),
    endPaper: handle(),
    rootDict: handle(),
    groupDict: handle(),
    plotDict: handle(),
    plotNormal: handle(),
  }
  const LAYERS: { name: string; color: number; handle: string }[] = [
    { name: '0', color: 7, handle: handle() },
    { name: 'PDF_LINES', color: 7, handle: handle() },
    { name: 'PDF_FILLS', color: 8, handle: handle() },
    { name: 'PDF_TEXT', color: 7, handle: handle() },
    { name: 'PDF_PAGE', color: 9, handle: handle() },
  ]

  // ---- entities first (to know the extents and the handle seed)
  const ent: string[] = []
  const e = {
    i: (code: number, v: number) => ent.push(String(code).padStart(3, ' '), String(Math.round(v))),
    f: (code: number, v: number) => ent.push(String(code).padStart(3, ' '), num(v)),
    s: (code: number, v: string) => ent.push(String(code).padStart(3, ' '), v),
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const grow = (x: number, y: number) => {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const counts = { lines: 0, circles: 0, texts: 0, fills: 0 }
  let entities = 0

  const head = (type: string, st: Style, subclass: string) => {
    e.s(0, type)
    e.s(5, handle())
    e.s(330, H.brModel)
    e.s(100, 'AcDbEntity')
    e.s(8, st.layer)
    if (st.dashed) e.s(6, 'DASHED')
    if (st.color) {
      const hex = st.color.toLowerCase()
      if (hex !== '#000000') {
        e.i(62, aciColor(hex))
        if (r2004) e.i(420, parseInt(hex.slice(1), 16))
      }
    }
    e.s(100, subclass)
    entities++
  }

  let offsetX = 0
  for (const page of pages) {
    const X = (x: number) => (x + offsetX) * k
    const Y = (y: number) => y * k
    // page edge, on its own layer so it can be hidden
    const frame: Shape = {
      kind: 'poly',
      layer: 'PDF_PAGE',
      color: null,
      closed: true,
      pts: [
        [0, 0],
        [page.width, 0],
        [page.width, page.height],
        [0, page.height],
      ],
    }
    for (const sh of [frame, ...page.shapes]) {
      if (sh.kind === 'poly') {
        if (sh.layer === 'PDF_FILLS') counts.fills++
        else if (sh.layer === 'PDF_LINES') counts.lines++
        if (sh.pts.length === 2 && !sh.closed) {
          head('LINE', sh, 'AcDbLine')
          const [a, b] = sh.pts
          e.f(10, X(a[0]))
          e.f(20, Y(a[1]))
          e.f(30, 0)
          e.f(11, X(b[0]))
          e.f(21, Y(b[1]))
          e.f(31, 0)
          grow(X(a[0]), Y(a[1]))
          grow(X(b[0]), Y(b[1]))
        } else {
          head('LWPOLYLINE', sh, 'AcDbPolyline')
          e.i(90, sh.pts.length)
          e.i(70, sh.closed ? 1 : 0)
          e.f(43, 0)
          for (const p of sh.pts) {
            e.f(10, X(p[0]))
            e.f(20, Y(p[1]))
            grow(X(p[0]), Y(p[1]))
          }
        }
      } else if (sh.kind === 'circle') {
        counts.circles++
        head('CIRCLE', sh, 'AcDbCircle')
        e.f(10, X(sh.c[0]))
        e.f(20, Y(sh.c[1]))
        e.f(30, 0)
        e.f(40, sh.r * k)
        grow(X(sh.c[0]) - sh.r * k, Y(sh.c[1]) - sh.r * k)
        grow(X(sh.c[0]) + sh.r * k, Y(sh.c[1]) + sh.r * k)
      } else {
        counts.texts++
        head('TEXT', sh, 'AcDbText')
        e.f(10, X(sh.at[0]))
        e.f(20, Y(sh.at[1]))
        e.f(30, 0)
        e.f(40, sh.h * k)
        e.s(1, dxfText(sh.str, utf8))
        if (sh.rot) e.f(50, sh.rot)
        e.s(7, TAMIL.test(sh.str) ? 'PDFMATE_TAMIL' : 'Standard')
        e.s(100, 'AcDbText')
        grow(X(sh.at[0]), Y(sh.at[1]))
      }
    }
    offsetX += page.width + gap
  }
  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0

  // ---- header
  gs(0, 'SECTION')
  gs(2, 'HEADER')
  gs(9, '$ACADVER')
  gs(1, opts.code)
  if (r2004) {
    gs(9, '$ACADMAINTVER')
    gi(70, 0)
  }
  gs(9, '$DWGCODEPAGE')
  gs(3, 'ANSI_1252')
  gs(9, '$INSBASE')
  gf(10, 0)
  gf(20, 0)
  gf(30, 0)
  gs(9, '$EXTMIN')
  gf(10, minX)
  gf(20, minY)
  gf(30, 0)
  gs(9, '$EXTMAX')
  gf(10, maxX)
  gf(20, maxY)
  gf(30, 0)
  gs(9, '$LIMMIN')
  gf(10, minX)
  gf(20, minY)
  gs(9, '$LIMMAX')
  gf(10, maxX)
  gf(20, maxY)
  gs(9, '$LTSCALE')
  gf(40, 1)
  gs(9, '$TEXTSTYLE')
  gs(7, 'Standard')
  gs(9, '$CLAYER')
  gs(8, '0')
  gs(9, '$INSUNITS')
  gi(70, INSUNITS[opts.unit])
  gs(9, '$MEASUREMENT')
  gi(70, opts.unit === 'in' ? 0 : 1)
  gs(9, '$HANDSEED')
  gs(5, (next + 1).toString(16).toUpperCase())
  gs(0, 'ENDSEC')

  // ---- classes (the two object types used in OBJECTS)
  gs(0, 'SECTION')
  gs(2, 'CLASSES')
  for (const [dxf, cpp] of [
    ['ACDBDICTIONARYWDFLT', 'AcDbDictionaryWithDefault'],
    ['ACDBPLACEHOLDER', 'AcDbPlaceHolder'],
  ]) {
    gs(0, 'CLASS')
    gs(1, dxf)
    gs(2, cpp)
    gs(3, 'ObjectDBX Classes')
    gi(90, 0)
    if (r2004) gi(91, 0)
    gi(280, 0)
    gi(281, 0)
  }
  gs(0, 'ENDSEC')

  // ---- tables
  gs(0, 'SECTION')
  gs(2, 'TABLES')
  const table = (name: string, h: string, count: number) => {
    gs(0, 'TABLE')
    gs(2, name)
    gs(5, h)
    gs(330, '0')
    gs(100, 'AcDbSymbolTable')
    gi(70, count)
  }
  const record = (type: string, h: string, owner: string, sub: string, name: string) => {
    gs(0, type)
    gs(type === 'DIMSTYLE' ? 105 : 5, h)
    gs(330, owner)
    gs(100, 'AcDbSymbolTableRecord')
    gs(100, sub)
    gs(2, name)
    gi(70, 0)
  }

  // VPORT: open zoomed to the drawing
  table('VPORT', H.vportTable, 1)
  record('VPORT', H.vport, H.vportTable, 'AcDbViewportTableRecord', '*Active')
  const w = Math.max(1e-6, maxX - minX)
  const hgt = Math.max(1e-6, maxY - minY)
  gf(10, 0)
  gf(20, 0)
  gf(11, 1)
  gf(21, 1)
  gf(12, (minX + maxX) / 2)
  gf(22, (minY + maxY) / 2)
  gf(13, 0)
  gf(23, 0)
  gf(14, 10 * k)
  gf(24, 10 * k)
  gf(15, 10 * k)
  gf(25, 10 * k)
  gf(16, 0)
  gf(26, 0)
  gf(36, 1)
  gf(17, 0)
  gf(27, 0)
  gf(37, 0)
  gf(40, Math.max(hgt, w / 1.6) * 1.08)
  gf(41, 1.6)
  gf(42, 50)
  gf(43, 0)
  gf(44, 0)
  gf(50, 0)
  gf(51, 0)
  gi(71, 0)
  gi(72, 1000)
  gi(73, 1)
  gi(74, 3)
  gi(75, 0)
  gi(76, 0)
  gi(77, 0)
  gi(78, 0)
  gs(0, 'ENDTAB')

  // LTYPE
  table('LTYPE', H.ltypeTable, 4)
  for (const [h, name, desc] of [
    [H.ltByBlock, 'ByBlock', ''],
    [H.ltByLayer, 'ByLayer', ''],
    [H.ltCont, 'Continuous', 'Solid line'],
  ]) {
    record('LTYPE', h, H.ltypeTable, 'AcDbLinetypeTableRecord', name)
    gs(3, desc)
    gi(72, 65)
    gi(73, 0)
    gf(40, 0)
  }
  // dashes 3 mm long on paper, in drawing units
  const dash = ((3 * 72) / 25.4) * k
  record('LTYPE', H.ltDashed, H.ltypeTable, 'AcDbLinetypeTableRecord', 'DASHED')
  gs(3, 'Dashed __ __ __')
  gi(72, 65)
  gi(73, 2)
  gf(40, dash * 1.5)
  gf(49, dash)
  gi(74, 0)
  gf(49, -dash / 2)
  gi(74, 0)
  gs(0, 'ENDTAB')

  // LAYER
  table('LAYER', H.layerTable, LAYERS.length)
  for (const l of LAYERS) {
    record('LAYER', l.handle, H.layerTable, 'AcDbLayerTableRecord', l.name)
    gi(62, l.color)
    gs(6, 'Continuous')
    gi(370, -3)
    gs(390, H.plotNormal)
  }
  gs(0, 'ENDTAB')

  // STYLE: a TrueType font; Tamil text gets a font that has Tamil letters
  table('STYLE', H.styleTable, 2)
  for (const [h, name, font] of [
    [H.styleStd, 'Standard', 'arial.ttf'],
    [H.styleTamil, 'PDFMATE_TAMIL', 'Nirmala.ttc'],
  ]) {
    record('STYLE', h, H.styleTable, 'AcDbTextStyleTableRecord', name)
    gf(40, 0)
    gf(41, 1)
    gf(50, 0)
    gi(71, 0)
    gf(42, 2.5)
    gs(3, font)
    gs(4, '')
  }
  gs(0, 'ENDTAB')

  table('VIEW', H.viewTable, 0)
  gs(0, 'ENDTAB')
  table('UCS', H.ucsTable, 0)
  gs(0, 'ENDTAB')

  table('APPID', H.appidTable, 1)
  record('APPID', H.appidAcad, H.appidTable, 'AcDbRegAppTableRecord', 'ACAD')
  gs(0, 'ENDTAB')

  table('DIMSTYLE', H.dimTable, 1)
  gs(100, 'AcDbDimStyleTable')
  gi(71, 0)
  record('DIMSTYLE', H.dimStd, H.dimTable, 'AcDbDimStyleTableRecord', 'Standard')
  gs(0, 'ENDTAB')

  table('BLOCK_RECORD', H.brTable, 2)
  for (const [h, name] of [
    [H.brModel, '*Model_Space'],
    [H.brPaper, '*Paper_Space'],
  ]) {
    gs(0, 'BLOCK_RECORD')
    gs(5, h)
    gs(330, H.brTable)
    gs(100, 'AcDbSymbolTableRecord')
    gs(100, 'AcDbBlockTableRecord')
    gs(2, name)
  }
  gs(0, 'ENDTAB')
  gs(0, 'ENDSEC')

  // ---- blocks
  gs(0, 'SECTION')
  gs(2, 'BLOCKS')
  for (const [bh, eh, owner, name, paper] of [
    [H.blkModel, H.endModel, H.brModel, '*Model_Space', false],
    [H.blkPaper, H.endPaper, H.brPaper, '*Paper_Space', true],
  ] as const) {
    gs(0, 'BLOCK')
    gs(5, bh)
    gs(330, owner)
    gs(100, 'AcDbEntity')
    if (paper) gi(67, 1)
    gs(8, '0')
    gs(100, 'AcDbBlockBegin')
    gs(2, name)
    gi(70, 0)
    gf(10, 0)
    gf(20, 0)
    gf(30, 0)
    gs(3, name)
    gs(1, '')
    gs(0, 'ENDBLK')
    gs(5, eh)
    gs(330, owner)
    gs(100, 'AcDbEntity')
    if (paper) gi(67, 1)
    gs(8, '0')
    gs(100, 'AcDbBlockEnd')
  }
  gs(0, 'ENDSEC')

  // ---- entities
  gs(0, 'SECTION')
  gs(2, 'ENTITIES')
  for (const x of ent) out.push(x)
  gs(0, 'ENDSEC')

  // ---- objects
  gs(0, 'SECTION')
  gs(2, 'OBJECTS')
  gs(0, 'DICTIONARY')
  gs(5, H.rootDict)
  gs(330, '0')
  gs(100, 'AcDbDictionary')
  gi(281, 1)
  gs(3, 'ACAD_GROUP')
  gs(350, H.groupDict)
  gs(3, 'ACAD_PLOTSTYLENAME')
  gs(350, H.plotDict)
  gs(0, 'DICTIONARY')
  gs(5, H.groupDict)
  gs(330, H.rootDict)
  gs(100, 'AcDbDictionary')
  gi(281, 1)
  gs(0, 'ACDBDICTIONARYWDFLT')
  gs(5, H.plotDict)
  gs(330, H.rootDict)
  gs(100, 'AcDbDictionary')
  gi(281, 1)
  gs(3, 'Normal')
  gs(350, H.plotNormal)
  gs(100, 'AcDbDictionaryWithDefault')
  gs(340, H.plotNormal)
  gs(0, 'ACDBPLACEHOLDER')
  gs(5, H.plotNormal)
  gs(330, H.plotDict)
  gs(0, 'ENDSEC')
  gs(0, 'EOF')

  return { text: out.join('\r\n') + '\r\n', entities, counts }
}

/** DXF text -> file bytes: UTF-8 from AutoCAD 2007 on, plain ASCII before (other letters are escaped). */
export function dxfBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}
