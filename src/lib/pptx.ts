/**
 * PowerPoint (.pptx) -> PDF, one page per slide.
 * Draws backgrounds, the master/layout artwork, text boxes and placeholders
 * (with sizes, bullets, colours and alignment inherited from the master),
 * pictures, filled/outlined rectangles and ellipses, lines, tables and groups.
 * Not drawn: charts, SmartArt, video/audio, WordArt effects, 3D, animations.
 */
import { PDFDocument, rgb, type PDFPage } from 'pdf-lib'
import { attr, descendants, elements, kid, kids, local, path, textOf, rid, type XmlEl } from './xml.ts'
import { readXml, rels, unzip, type ZipFiles } from './zip.ts'
import { FlowWriter, hexColor, imageSize, type ImageData, type Para, type RGB, type Run, type RunStyle } from './flow.ts'
import { familyOf } from './docx.ts'
import type { Bytes, ExtraFonts } from './pdf.ts'

const EMU = 12700
const emu = (v: string | undefined, d = 0) => (v === undefined ? d : parseFloat(v) / EMU)

// ---------- colours ----------
function hsl([r, g, b]: RGB): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}
function fromHsl([h, s, l]: [number, number, number]): RGB {
  if (s === 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number) => {
    t = (t + 1) % 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)]
}

const PRESET: Record<string, string> = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080', orange: 'FFA500' }

interface Theme {
  colors: Record<string, string>
  major?: string
  minor?: string
}

interface SlideCtx {
  files: ZipFiles
  theme: Theme
  clrMap: Record<string, string>
  writer: FlowWriter
  page: PDFPage
  slideH: number
  slideNo: number
  skipped: Set<string>
  images: Map<string, ImageData | null>
}

function colorFrom(el: XmlEl | undefined, ctx: SlideCtx, phClr?: RGB): RGB | undefined {
  if (!el) return undefined
  const c = elements(el)[0] && ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr'].includes(local(el.name)) ? el : elements(el).find((e) => /Clr$/.test(local(e.name)))
  if (!c) return undefined
  const n = local(c.name)
  let base: RGB | undefined
  if (n === 'srgbClr') base = hexColor(attr(c, 'val'))
  else if (n === 'sysClr') base = hexColor(attr(c, 'lastClr')) ?? (attr(c, 'val') === 'window' ? [1, 1, 1] : [0, 0, 0])
  else if (n === 'prstClr') base = hexColor(PRESET[attr(c, 'val') ?? ''])
  else if (n === 'scrgbClr') base = [parseFloat(attr(c, 'r') ?? '0') / 100000, parseFloat(attr(c, 'g') ?? '0') / 100000, parseFloat(attr(c, 'b') ?? '0') / 100000]
  else if (n === 'schemeClr') {
    const v = attr(c, 'val') ?? ''
    if (v === 'phClr') base = phClr
    else base = hexColor(ctx.theme.colors[ctx.clrMap[v] ?? v])
  }
  if (!base) return undefined
  let [h, s, l] = hsl(base)
  let out = base
  for (const m of elements(c)) {
    const mv = parseFloat(attr(m, 'val') ?? '100000') / 100000
    const mn = local(m.name)
    if (mn === 'lumMod') l *= mv
    else if (mn === 'lumOff') l += mv
    else if (mn === 'satMod') s *= mv
    else if (mn === 'tint') l = l + (1 - l) * (1 - mv)
    else if (mn === 'shade') l *= mv
    else continue
    out = fromHsl([h, Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, l))])
    ;[h, s, l] = hsl(out)
  }
  return out
}

// ---------- shapes & inheritance ----------
interface Xfrm {
  x: number
  y: number
  w: number
  h: number
}

/** Maps child coordinates of a group to slide coordinates. */
type Tf = (x: Xfrm) => Xfrm
const identity: Tf = (x) => x

function readXfrm(x: XmlEl | undefined): Xfrm | null {
  const off = kid(x, 'off')
  const ext = kid(x, 'ext')
  if (!off || !ext) return null
  return { x: emu(attr(off, 'x')), y: emu(attr(off, 'y')), w: emu(attr(ext, 'cx')), h: emu(attr(ext, 'cy')) }
}

interface Ph {
  type: string
  idx?: string
}

function phOf(sp: XmlEl): Ph | null {
  const ph = descendants(kid(sp, 'nvSpPr') ?? kid(sp, 'nvPicPr') ?? kid(sp, 'nvGraphicFramePr'), 'ph')[0]
  if (!ph) return null
  return { type: attr(ph, 'type') ?? 'body', idx: attr(ph, 'idx') }
}

function findPh(tree: XmlEl | undefined, ph: Ph): XmlEl | undefined {
  const all = descendants(tree, 'sp')
  const withPh = all.map((s) => ({ s, p: phOf(s) })).filter((x) => x.p)
  const norm = (t: string) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t)
  return (
    (ph.idx !== undefined ? withPh.find((x) => x.p!.idx === ph.idx)?.s : undefined) ??
    withPh.find((x) => x.p!.type === ph.type)?.s ??
    withPh.find((x) => norm(x.p!.type) === norm(ph.type))?.s
  )
}

interface Layers {
  /** lstStyle-like elements from lowest to highest priority. */
  styles: XmlEl[]
  bodyPrs: XmlEl[]
  xfrm: Xfrm | null
}

function levelProps(styles: XmlEl[], lvl: number) {
  return styles.map((s) => kid(s, `lvl${lvl + 1}pPr`)).filter((e): e is XmlEl => !!e)
}

// ---------- text ----------
const WINGDINGS: Record<string, string> = { 'Ø': '>', '§': '▪', 'ü': '✓', 'q': '□', 'v': '❖', 'ª': '•', 'n': '■', 'l': '●', 'à': '→' }

function autoNum(type: string, n: number): string {
  const letters = (k: number) => {
    let s = ''
    while (k > 0) {
      k--
      s = String.fromCharCode(97 + (k % 26)) + s
      k = Math.floor(k / 26)
    }
    return s
  }
  const roman = (k: number) => {
    const m: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
    let s = ''
    for (const [v, r] of m)
      while (k >= v) {
        s += r
        k -= v
      }
    return s
  }
  let core = String(n)
  if (type.startsWith('alphaLc')) core = letters(n)
  else if (type.startsWith('alphaUc')) core = letters(n).toUpperCase()
  else if (type.startsWith('romanLc')) core = roman(n)
  else if (type.startsWith('romanUc')) core = roman(n).toUpperCase()
  if (type.endsWith('ParenBoth')) return `(${core})`
  if (type.endsWith('ParenR')) return `${core})`
  if (type.endsWith('Period')) return `${core}.`
  if (type.endsWith('Plain')) return core
  return `${core}.`
}

/**
 * `refColor` is the text colour from the shape's style (fontRef). PowerPoint lets it win over the
 * inherited master/layout list styles, but not over the shape's own list style, paragraph or run.
 */
function textParas(ctx: SlideCtx, txBody: XmlEl, layers: Layers, defaultColor: RGB | undefined, scale: number, lnReduce: number, refColor?: RGB): Para[] {
  const paras: Para[] = []
  const counters: number[] = []
  const own = kid(txBody, 'lstStyle')
  const styles = own ? [...layers.styles, own] : layers.styles
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr')
    const lvl = parseInt(attr(pPr, 'lvl') ?? '0', 10)
    const lps = [...levelProps(styles, lvl), ...(pPr ? [pPr] : [])]
    const get = (name: string) => {
      for (let i = lps.length - 1; i >= 0; i--) {
        const v = attr(lps[i], name)
        if (v !== undefined) return v
      }
      return undefined
    }
    const getKid = (name: string) => {
      for (let i = lps.length - 1; i >= 0; i--) {
        const v = kid(lps[i], name)
        if (v) return v
      }
      return undefined
    }
    const defRPrs = lps.map((l) => kid(l, 'defRPr')).filter((e): e is XmlEl => !!e)
    // the shape's own layers: its lstStyle level and the paragraph's pPr
    const ownLps = [...(own ? levelProps([own], lvl) : []), ...(pPr ? [pPr] : [])]
    const ownDefRPrs = ownLps.map((l) => kid(l, 'defRPr')).filter((e): e is XmlEl => !!e)
    const style = (rPr: XmlEl | undefined): RunStyle => {
      const chain = [...defRPrs, ...(rPr ? [rPr] : [])]
      const a = (n: string) => {
        for (let i = chain.length - 1; i >= 0; i--) {
          const v = attr(chain[i], n)
          if (v !== undefined) return v
        }
        return undefined
      }
      const k = (n: string) => {
        for (let i = chain.length - 1; i >= 0; i--) {
          const v = kid(chain[i], n)
          if (v) return v
        }
        return undefined
      }
      const latin = attr(k('latin'), 'typeface')
      const face = latin === '+mj-lt' ? ctx.theme.major : latin === '+mn-lt' ? ctx.theme.minor : latin
      const baseline = parseFloat(a('baseline') ?? '0')
      let size = (parseFloat(a('sz') ?? '1800') / 100) * scale
      if (baseline) size *= 0.65
      let fill = k('solidFill')
      if (refColor) {
        fill = undefined
        for (const e of [...ownDefRPrs, ...(rPr ? [rPr] : [])].reverse()) if ((fill = kid(e, 'solidFill'))) break
      }
      return {
        size: Math.max(4, size),
        bold: a('b') === '1' || a('b') === 'true',
        italic: a('i') === '1' || a('i') === 'true',
        underline: !!a('u') && a('u') !== 'none',
        strike: !!a('strike') && a('strike') !== 'noStrike',
        color: (fill && colorFrom(fill, ctx)) ?? refColor ?? defaultColor ?? [0, 0, 0],
        family: familyOf(face),
      }
    }
    const runs: Run[] = []
    for (const r of elements(p)) {
      const n = local(r.name)
      if (n === 'r') runs.push({ text: textOf(kid(r, 't')), style: style(kid(r, 'rPr')) })
      else if (n === 'br') runs.push({ text: '\n', style: style(kid(r, 'rPr')) })
      else if (n === 'fld') {
        const t = attr(r, 'type') === 'slidenum' ? String(ctx.slideNo) : textOf(kid(r, 't'))
        runs.push({ text: t, style: style(kid(r, 'rPr')) })
      }
    }
    const endStyle = style(kid(p, 'endParaRPr'))
    const hasText = runs.some((r) => 'text' in r && r.text.trim())
    if (!runs.length) runs.push({ text: '', style: endStyle })
    const size = runs.reduce((m, r) => Math.max(m, 'text' in r ? r.style.size : 0), 0) || endStyle.size

    const algn = get('algn')
    const marL = emu(get('marL'), 0)
    const indent = emu(get('indent'), 0)
    const lnSpc = getKid('lnSpc')
    let lineHeight = 1.2
    if (lnSpc) {
      const pct = attr(kid(lnSpc, 'spcPct'), 'val')
      const pts = attr(kid(lnSpc, 'spcPts'), 'val')
      if (pct) lineHeight = 1.2 * (parseFloat(pct) / 100000)
      else if (pts) lineHeight = parseFloat(pts) / 100 / size
    }
    lineHeight *= 1 - lnReduce
    const spacing = (el: XmlEl | undefined) => {
      if (!el) return 0
      const pts = attr(kid(el, 'spcPts'), 'val')
      const pct = attr(kid(el, 'spcPct'), 'val')
      return pts ? parseFloat(pts) / 100 : pct ? (parseFloat(pct) / 100000) * size : 0
    }
    const para: Para = {
      kind: 'para',
      runs,
      align: algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' || algn === 'dist' ? 'justify' : 'left',
      indentLeft: marL,
      firstLine: indent,
      lineHeight: Math.max(0.7, lineHeight),
      spaceBefore: spacing(getKid('spcBef')),
      spaceAfter: spacing(getKid('spcAft')),
    }
    // bullets: the nearest level that says something wins
    let bullet: { kind: 'none' } | { kind: 'char'; ch: string; font?: string } | { kind: 'num'; type: string; start: number } = { kind: 'none' }
    for (let i = lps.length - 1; i >= 0; i--) {
      const l = lps[i]
      if (kid(l, 'buNone')) break
      const ch = kid(l, 'buChar')
      if (ch) {
        let fontFace: string | undefined
        for (let j = i; j >= 0; j--) {
          const f = attr(kid(lps[j], 'buFont'), 'typeface')
          if (f) {
            fontFace = f
            break
          }
        }
        bullet = { kind: 'char', ch: attr(ch, 'char') ?? '•', font: fontFace }
        break
      }
      const an = kid(l, 'buAutoNum')
      if (an) {
        bullet = { kind: 'num', type: attr(an, 'type') ?? 'arabicPeriod', start: parseInt(attr(an, 'startAt') ?? '1', 10) }
        break
      }
    }
    if (bullet.kind !== 'num') counters.length = Math.min(counters.length, lvl)
    if (hasText && bullet.kind === 'char') {
      const isSym = /wingdings|symbol|webdings/i.test(bullet.font ?? '')
      const ch = isSym ? WINGDINGS[bullet.ch] ?? '•' : bullet.ch
      para.bullet = { text: ch, style: { ...(runs[0] as { style: RunStyle }).style, underline: false, bold: false } }
    } else if (hasText && bullet.kind === 'num') {
      counters.length = lvl + 1
      counters[lvl] = (counters[lvl] ?? bullet.start - 1) + 1
      para.bullet = { text: autoNum(bullet.type, counters[lvl]), style: { ...(runs[0] as { style: RunStyle }).style, underline: false } }
    }
    if (para.bullet && (para.firstLine ?? 0) >= 0) {
      para.indentLeft = Math.max(marL, size * 1.2)
      para.firstLine = -Math.min(para.indentLeft, size * 1.2)
    }
    paras.push(para)
  }
  // drop trailing empty paragraphs (they only add height)
  while (paras.length > 1 && paras[paras.length - 1].runs.every((r) => 'text' in r && !r.text)) paras.pop()
  return paras
}

// ---------- drawing ----------
function pdfY(ctx: SlideCtx, y: number, h: number) {
  return ctx.slideH - y - h
}

function imageFrom(ctx: SlideCtx, relMap: ReturnType<typeof rels>, rid: string | undefined): ImageData | null {
  if (!rid) return null
  const rel = relMap.get(rid)
  if (!rel || rel.external) return null
  if (ctx.images.has(rel.path)) return ctx.images.get(rel.path)!
  const bytes = ctx.files[rel.path]
  const info = bytes ? imageSize(bytes) : null
  const img = bytes && info ? { bytes, type: info.type, width: info.w * 0.75, height: info.h * 0.75 } : null
  if (bytes && !info) ctx.skipped.add(`pictures in ${rel.path.split('.').pop()?.toUpperCase()} format`)
  ctx.images.set(rel.path, img)
  return img
}

async function drawFillAndLine(ctx: SlideCtx, spPr: XmlEl | undefined, styleEl: XmlEl | undefined, box: Xfrm, geom: string) {
  let fill: RGB | undefined
  let line: RGB | undefined
  let lineW = 0.75
  if (kid(spPr, 'noFill')) fill = undefined
  else if (kid(spPr, 'solidFill')) fill = colorFrom(kid(spPr, 'solidFill'), ctx)
  else if (kid(spPr, 'gradFill')) {
    const stops = descendants(kid(spPr, 'gradFill'), 'gs')
    fill = colorFrom(stops[Math.floor(stops.length / 2)] ?? stops[0], ctx)
  } else if (styleEl && attr(kid(styleEl, 'fillRef'), 'idx') !== '0') fill = colorFrom(kid(styleEl, 'fillRef'), ctx)
  const ln = kid(spPr, 'ln')
  if (ln && kid(ln, 'noFill')) line = undefined
  else if (ln && kid(ln, 'solidFill')) line = colorFrom(kid(ln, 'solidFill'), ctx)
  else if (styleEl && attr(kid(styleEl, 'lnRef'), 'idx') !== '0' && !(ln && kid(ln, 'noFill'))) line = colorFrom(kid(styleEl, 'lnRef'), ctx)
  if (ln && attr(ln, 'w')) lineW = Math.max(0.25, emu(attr(ln, 'w')))
  if (!fill && !line) return
  const y = pdfY(ctx, box.y, box.h)
  const color = fill ? rgb(...fill) : undefined
  const borderColor = line ? rgb(...line) : undefined
  if (geom === 'ellipse') {
    ctx.page.drawEllipse({ x: box.x + box.w / 2, y: y + box.h / 2, xScale: box.w / 2, yScale: box.h / 2, color, borderColor, borderWidth: line ? lineW : 0 })
  } else if (geom === 'line' || geom === 'straightConnector1') {
    if (line) ctx.page.drawLine({ start: { x: box.x, y: y + box.h }, end: { x: box.x + box.w, y }, thickness: lineW, color: borderColor })
  } else if (geom === 'roundRect') {
    // SVG coordinates (y down from the slide top); pdf-lib flips them from the origin given
    const r = Math.min(box.w, box.h) * 0.16
    const { x, y: t, w, h } = box
    const d = `M ${x + r} ${t} H ${x + w - r} Q ${x + w} ${t} ${x + w} ${t + r} V ${t + h - r} Q ${x + w} ${t + h} ${x + w - r} ${t + h} H ${x + r} Q ${x} ${t + h} ${x} ${t + h - r} V ${t + r} Q ${x} ${t} ${x + r} ${t} Z`
    ctx.page.drawSvgPath(d, { x: 0, y: ctx.slideH, color, borderColor, borderWidth: line ? lineW : 0 })
  } else {
    ctx.page.drawRectangle({ x: box.x, y, width: box.w, height: box.h, color, borderColor, borderWidth: line ? lineW : 0 })
  }
}

interface Source {
  tree: XmlEl
  rels: ReturnType<typeof rels>
  /** Placeholder layers (layout, master) used for inheritance. */
  layoutTree?: XmlEl
  masterTree?: XmlEl
  masterStyles?: XmlEl
  isSlide: boolean
}

async function drawShape(ctx: SlideCtx, src: Source, sp: XmlEl, tf: Tf) {
  const n = local(sp.name)
  if (n === 'grpSp') {
    const gx = kid(kid(sp, 'grpSpPr'), 'xfrm')
    const off = readXfrm(gx)
    const chOff = kid(gx, 'chOff')
    const chExt = kid(gx, 'chExt')
    let inner = tf
    if (off && chOff && chExt) {
      const cx = emu(attr(chOff, 'x'))
      const cy = emu(attr(chOff, 'y'))
      const cw = emu(attr(chExt, 'cx')) || 1
      const ch = emu(attr(chExt, 'cy')) || 1
      const sx = off.w / cw
      const sy = off.h / ch
      inner = (x) => tf({ x: off.x + (x.x - cx) * sx, y: off.y + (x.y - cy) * sy, w: x.w * sx, h: x.h * sy })
    }
    for (const c of elements(sp)) await drawShape(ctx, src, c, inner)
    return
  }
  if (!['sp', 'pic', 'graphicFrame', 'cxnSp'].includes(n)) {
    if (n === 'AlternateContent') {
      const choice = kid(sp, 'Choice') ?? kid(sp, 'Fallback')
      for (const c of elements(choice)) await drawShape(ctx, src, c, tf)
    }
    return
  }
  const ph = phOf(sp)
  // layout/master placeholders are prompts ("Click to add title"): never drawn
  if (ph && !src.isSlide) return
  // hidden shapes
  if (attr(descendants(sp, 'cNvPr')[0], 'hidden') === '1') return

  const layoutPh = ph && src.layoutTree ? findPh(src.layoutTree, ph) : undefined
  const masterPh = ph && src.masterTree ? findPh(src.masterTree, ph) : undefined
  const spPr = kid(sp, 'spPr') ?? kid(sp, 'grpSpPr')
  const xfrm =
    readXfrm(kid(spPr, 'xfrm')) ??
    readXfrm(kid(sp, 'xfrm')) ??
    readXfrm(kid(kid(layoutPh, 'spPr'), 'xfrm')) ??
    readXfrm(kid(kid(masterPh, 'spPr'), 'xfrm'))
  if (!xfrm) return
  const box = tf(xfrm)

  if (n === 'pic') {
    const blip = descendants(kid(sp, 'blipFill'), 'blip')[0]
    const img = imageFrom(ctx, src.rels, rid(blip, 'embed'))
    if (img) ctx.page.drawImage(await ctx.writer.embedImage(img), { x: box.x, y: pdfY(ctx, box.y, box.h), width: box.w, height: box.h })
    else if (descendants(sp, 'videoFile').length || descendants(sp, 'audioFile').length) ctx.skipped.add('video and audio')
    return
  }
  if (n === 'graphicFrame') {
    const gd = descendants(sp, 'graphicData')[0]
    const tbl = kid(gd, 'tbl')
    if (tbl) await drawTable(ctx, tbl, box)
    else if (descendants(gd, 'chart').length) ctx.skipped.add('charts')
    else if (descendants(gd, 'relIds').length) ctx.skipped.add('SmartArt diagrams')
    return
  }

  const geom = attr(kid(spPr, 'prstGeom'), 'prst') ?? (n === 'cxnSp' ? 'line' : 'rect')
  const styleEl = kid(sp, 'style')
  await drawFillAndLine(ctx, spPr, styleEl, box, geom)

  const txBody = kid(sp, 'txBody')
  if (!txBody) return
  // inheritance layers
  const styles: XmlEl[] = []
  const type = ph?.type
  const ms = src.masterStyles
  if (ms) {
    if (type === 'title' || type === 'ctrTitle') styles.push(...[kid(ms, 'titleStyle')].filter((e): e is XmlEl => !!e))
    else if (ph && !['dt', 'ftr', 'sldNum'].includes(type!)) styles.push(...[kid(ms, 'bodyStyle')].filter((e): e is XmlEl => !!e))
    else styles.push(...[kid(ms, 'otherStyle')].filter((e): e is XmlEl => !!e))
  }
  for (const p of [masterPh, layoutPh]) {
    const ls = kid(kid(p, 'txBody'), 'lstStyle')
    if (ls) styles.push(ls)
  }
  const bodyPrs = [kid(kid(masterPh, 'txBody'), 'bodyPr'), kid(kid(layoutPh, 'txBody'), 'bodyPr'), kid(txBody, 'bodyPr')].filter((e): e is XmlEl => !!e)
  const bp = (name: string) => {
    for (let i = bodyPrs.length - 1; i >= 0; i--) {
      const v = attr(bodyPrs[i], name)
      if (v !== undefined) return v
    }
    return undefined
  }
  const auto = descendants(kid(txBody, 'bodyPr'), 'normAutofit')[0]
  const scale = auto ? parseFloat(attr(auto, 'fontScale') ?? '100000') / 100000 : 1
  const lnReduce = auto ? parseFloat(attr(auto, 'lnSpcReduction') ?? '0') / 100000 : 0
  const fontRef = kid(styleEl, 'fontRef')
  const refColor = fontRef ? colorFrom(fontRef, ctx) : undefined
  const defaultColor = colorFrom({ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [] }, ctx)
  const paras = textParas(ctx, txBody, { styles, bodyPrs, xfrm }, defaultColor, scale, lnReduce, refColor)
  if (!paras.some((p) => p.runs.some((r) => 'text' in r && r.text.trim()))) return
  const l = emu(bp('lIns'), 7.2)
  const r = emu(bp('rIns'), 7.2)
  const t = emu(bp('tIns'), 3.6)
  const b = emu(bp('bIns'), 3.6)
  const anchor = bp('anchor') ?? 't'
  const wrapNone = bp('wrap') === 'none'
  const vert = bp('vert')
  if (vert && vert !== 'horz') ctx.skipped.add('vertical text')
  const inner = { x: box.x + l, y: box.y + t, w: Math.max(10, box.w - l - r), h: Math.max(4, box.h - t - b) }
  if (wrapNone) {
    const extra = 2000
    const al = paras[0]?.align
    if (al === 'center') inner.x -= extra / 2
    else if (al === 'right') inner.x -= extra
    inner.w += extra
  }
  await ctx.writer.drawInBox(paras, inner, anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top')
}

async function drawTable(ctx: SlideCtx, tbl: XmlEl, box: Xfrm) {
  const widths = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => emu(attr(g, 'w')))
  const tblPr = kid(tbl, 'tblPr')
  const firstRow = attr(tblPr, 'firstRow') === '1'
  const band = attr(tblPr, 'bandRow') === '1'
  const accent = hexColor(ctx.theme.colors.accent1) ?? [0.27, 0.45, 0.77]
  const tint = (c: RGB, k: number): RGB => [c[0] + (1 - c[0]) * k, c[1] + (1 - c[1]) * k, c[2] + (1 - c[2]) * k]
  let y = box.y
  const rows = kids(tbl, 'tr')
  for (let ri = 0; ri < rows.length; ri++) {
    const tr = rows[ri]
    const rowH = emu(attr(tr, 'h'), 20)
    let x = box.x
    let ci = 0
    // measure: rows grow to fit their text, like PowerPoint
    const cells = kids(tr, 'tc')
    const header = firstRow && ri === 0
    const made: { tc: XmlEl; x: number; w: number; paras: Para[] }[] = []
    for (const tc of cells) {
      const span = parseInt(attr(tc, 'gridSpan') ?? '1', 10)
      const w = widths.slice(ci, ci + span).reduce((a, b) => a + b, 0)
      if (attr(tc, 'hMerge') !== '1' && attr(tc, 'vMerge') !== '1') {
        const txBody = kid(tc, 'txBody')
        const color: RGB | undefined = header ? [1, 1, 1] : undefined
        const paras = txBody ? textParas(ctx, txBody, { styles: [], bodyPrs: [], xfrm: null }, color ?? colorFrom({ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [] }, ctx), 1, 0) : []
        if (header) paras.forEach((p) => p.runs.forEach((r) => 'text' in r && (r.style = { ...r.style, bold: true })))
        made.push({ tc, x, w, paras })
      }
      x += w
      ci += span
    }
    let h = rowH
    for (const m of made) {
      let th = 0
      for (const p of m.paras) for (const l of await ctx.writer.lines(p, Math.max(10, m.w - 14.4))) th += l.height
      h = Math.max(h, th + 7.2)
    }
    for (const m of made) {
      const tcPr = kid(m.tc, 'tcPr')
      let fill = kid(tcPr, 'noFill') ? undefined : colorFrom(kid(tcPr, 'solidFill'), ctx)
      if (!fill && !kid(tcPr, 'noFill')) fill = header ? accent : band ? tint(accent, (ri - (firstRow ? 1 : 0)) % 2 === 0 ? 0.8 : 0.9) : undefined
      ctx.page.drawRectangle({ x: m.x, y: pdfY(ctx, y, h), width: m.w, height: h, color: fill ? rgb(...fill) : undefined, borderColor: rgb(1, 1, 1), borderWidth: fill ? 1 : 0 })
      if (!fill) ctx.page.drawRectangle({ x: m.x, y: pdfY(ctx, y, h), width: m.w, height: h, borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.5 })
      const anchor = attr(tcPr, 'anchor')
      await ctx.writer.drawInBox(m.paras, { x: m.x + 7.2, y: y + 3.6, w: Math.max(10, m.w - 14.4), h: h - 7.2 }, anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top')
    }
    y += h
  }
}

async function drawBackground(ctx: SlideCtx, sources: Source[], w: number, h: number) {
  for (const s of sources) {
    const bg = path(s.tree, 'bg')
    if (!bg) continue
    const bgPr = kid(bg, 'bgPr')
    const bgRef = kid(bg, 'bgRef')
    if (bgPr) {
      const blip = descendants(kid(bgPr, 'blipFill'), 'blip')[0]
      if (blip) {
        const img = imageFrom(ctx, s.rels, rid(blip, 'embed'))
        if (img) {
          ctx.page.drawImage(await ctx.writer.embedImage(img), { x: 0, y: 0, width: w, height: h })
          return
        }
      }
      const fill = kid(bgPr, 'solidFill') ?? (kid(bgPr, 'gradFill') ? descendants(kid(bgPr, 'gradFill'), 'gs')[0] : undefined)
      const c = colorFrom(fill, ctx)
      if (c) ctx.page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: rgb(...c) })
      return
    }
    if (bgRef) {
      const c = colorFrom(bgRef, ctx)
      if (c) ctx.page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: rgb(...c) })
      return
    }
  }
}

export async function pptxToPdf(bytes: Bytes, extra: ExtraFonts = {}): Promise<{ bytes: Bytes; slides: number; skipped: string[] }> {
  const files = unzip(bytes)
  const presPath = 'ppt/presentation.xml'
  const pres = readXml(files, presPath)
  if (!pres) throw new Error('This does not look like a PowerPoint file (.pptx).')
  const sz = kid(pres, 'sldSz')
  const W = emu(attr(sz, 'cx'), 720)
  const H = emu(attr(sz, 'cy'), 540)
  const presRels = rels(files, presPath)
  const doc = await PDFDocument.create()
  const writer = new FlowWriter(doc, { width: W, height: H, margin: { top: 0, right: 0, bottom: 0, left: 0 } }, extra)
  const skipped = new Set<string>()
  const images = new Map<string, ImageData | null>()
  let slideNo = 0
  for (const id of kids(kid(pres, 'sldIdLst'), 'sldId')) {
    const rel = presRels.get(rid(id, 'id') ?? '')
    if (!rel) continue
    const slide = readXml(files, rel.path)
    if (!slide) continue
    slideNo++
    if (attr(slide, 'show') === '0') continue
    const sRels = rels(files, rel.path)
    const layoutPath = [...sRels.values()].find((r) => r.type === 'slideLayout')?.path
    const layout = layoutPath ? readXml(files, layoutPath) : null
    const lRels = layoutPath ? rels(files, layoutPath) : new Map()
    const masterPath = [...lRels.values()].find((r) => r.type === 'slideMaster')?.path
    const master = masterPath ? readXml(files, masterPath) : null
    const mRels = masterPath ? rels(files, masterPath) : new Map()
    const themePath = [...mRels.values()].find((r) => r.type === 'theme')?.path
    const themeXml = themePath ? readXml(files, themePath) : null
    const theme: Theme = { colors: {} }
    const cs = descendants(themeXml ?? undefined, 'clrScheme')[0]
    for (const c of elements(cs)) {
      const v = elements(c)[0]
      theme.colors[local(c.name)] = local(v?.name ?? '') === 'sysClr' ? attr(v, 'lastClr') ?? '000000' : attr(v, 'val') ?? ''
    }
    const fs = descendants(themeXml ?? undefined, 'fontScheme')[0]
    theme.major = attr(path(fs, 'majorFont', 'latin'), 'typeface')
    theme.minor = attr(path(fs, 'minorFont', 'latin'), 'typeface')
    const clrMapEl = kid(master ?? undefined, 'clrMap')
    const clrMap: Record<string, string> = { ...(clrMapEl?.attrs ?? { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }) }
    const ovr = descendants(kid(slide, 'clrMapOvr'), 'overrideClrMapping')[0]
    if (ovr) Object.assign(clrMap, ovr.attrs)

    writer.newPage()
    const ctx: SlideCtx = { files, theme, clrMap, writer, page: writer.currentPage, slideH: H, slideNo, skipped, images }
    ctx.page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) })
    const slideTree = path(slide, 'cSld', 'spTree')
    const layoutTree = path(layout ?? undefined, 'cSld', 'spTree')
    const masterTree = path(master ?? undefined, 'cSld', 'spTree')
    const masterStyles = kid(master ?? undefined, 'txStyles')
    const mk = (tree: XmlEl | undefined, r: ReturnType<typeof rels>, isSlide: boolean, container: XmlEl | null): Source | null =>
      tree && container ? { tree: kid(container, 'cSld')!, rels: r, layoutTree, masterTree, masterStyles, isSlide } : null
    const srcSlide = mk(slideTree, sRels, true, slide)
    const srcLayout = mk(layoutTree, lRels, false, layout)
    const srcMaster = mk(masterTree, mRels, false, master)
    await drawBackground(ctx, [srcSlide, srcLayout, srcMaster].filter((s): s is Source => !!s), W, H)
    const showMaster = attr(slide, 'showMasterSp') !== '0' && attr(layout ?? undefined, 'showMasterSp') !== '0'
    if (srcMaster && showMaster) for (const sp of elements(masterTree)) await drawShape(ctx, { ...srcMaster, tree: srcMaster.tree }, sp, identity)
    if (srcLayout && attr(slide, 'showMasterSp') !== '0') for (const sp of elements(layoutTree)) await drawShape(ctx, srcLayout, sp, identity)
    if (srcSlide) for (const sp of elements(slideTree)) await drawShape(ctx, srcSlide, sp, identity)
  }
  if (!writer.pageCount) throw new Error('This presentation has no slides to show.')
  return { bytes: await doc.save(), slides: writer.pageCount, skipped: [...skipped, ...(writer.missing.size ? ['some special characters'] : [])] }
}
