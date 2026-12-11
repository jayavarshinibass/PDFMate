/**
 * Excel (.xlsx) and CSV reader -> printable tables for flow.ts.
 * Reads cell values (shared strings, numbers, dates, booleans, formula
 * results), number formats, bold text, fill colours, alignment, column widths,
 * merged cells and hidden rows/columns. Charts and pictures are not drawn.
 */
import { attr, descendants, kid, kids, textOf, rid, type XmlEl } from './xml.ts'
import { readXml, rels, unzip } from './zip.ts'
import { hexColor, type Block, type Cell, type PageSetup, type RGB } from './flow.ts'
import type { Bytes } from './pdf.ts'

export interface SheetCell {
  text: string
  bold?: boolean
  italic?: boolean
  color?: RGB
  fill?: RGB
  align?: 'left' | 'center' | 'right'
  colSpan?: number
  /** Covered by a merge (draw nothing). */
  hidden?: boolean
  numeric?: boolean
  /** Font size relative to the workbook's normal font (1 = normal). */
  scale?: number
}

export interface Sheet {
  name: string
  rows: SheetCell[][]
  /** Column widths in points. */
  widths: number[]
}

/** "BC12" -> [row 11, col 54] (0-based). */
export function cellRef(ref: string): [number, number] {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.replace(/\$/g, '').toUpperCase())
  if (!m) return [0, 0]
  let col = 0
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64)
  return [parseInt(m[2], 10) - 1, col - 1]
}

export function colName(c: number): string {
  let s = ''
  c++
  while (c > 0) {
    const r = (c - 1) % 26
    s = String.fromCharCode(65 + r) + s
    c = Math.floor((c - 1) / 26)
  }
  return s
}

const BUILTIN_FORMATS: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00',
  12: '# ?/?', 13: '# ??/??', 14: 'dd-mm-yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'dd-mm-yyyy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** Excel serial date -> Date parts (1900 system, with the Lotus leap-year bug). */
export function serialToDate(serial: number, date1904 = false) {
  const days = Math.floor(serial) + (date1904 ? 1462 : 0)
  const ms = Math.round((serial - Math.floor(serial)) * 86400) * 1000
  // 25569 = days from 1899-12-30 to 1970-01-01
  const d = new Date((days - 25569) * 86400000 + ms)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }
}

function isDateFormat(fmt: string): boolean {
  const clean = fmt.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')
  return /[dmyhs]/i.test(clean) && !/[#0?]/.test(clean.replace(/[.,]0+/g, ''))
}

function formatDate(serial: number, fmt: string, date1904: boolean): string {
  const t = serialToDate(serial, date1904)
  const ampm = /AM\/PM|A\/P/i.test(fmt)
  const clean = fmt.replace(/\[[^\]]*\]/g, '').replace(/;.*$/, '')
  let out = ''
  const tokens = clean.match(/"[^"]*"|\\.|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|AM\/PM|A\/P|\.0+|./gi) ?? []
  // "m" after h or before s means minutes
  tokens.forEach((tok, i) => {
    const low = tok.toLowerCase()
    const prev = tokens.slice(0, i).reverse().find((x) => /^[hdysm]/i.test(x))?.toLowerCase()
    const next = tokens.slice(i + 1).find((x) => /^[hdysm]/i.test(x))?.toLowerCase()
    const minute = (low === 'm' || low === 'mm') && (prev?.startsWith('h') || next?.startsWith('s'))
    const hour12 = ampm ? ((t.h + 11) % 12) + 1 : t.h
    if (tok.startsWith('"')) out += tok.slice(1, -1)
    else if (tok.startsWith('\\')) out += tok.slice(1)
    else if (low === 'yyyy') out += t.y
    else if (low === 'yy') out += pad(t.y % 100)
    else if (minute) out += low === 'mm' ? pad(t.mi) : t.mi
    else if (low === 'mmmm') out += MONTHS_LONG[t.m]
    else if (low === 'mmm') out += MONTHS[t.m]
    else if (low === 'mm') out += pad(t.m + 1)
    else if (low === 'm') out += t.m + 1
    else if (low === 'dddd') out += DAYS[t.wd]
    else if (low === 'ddd') out += DAYS[t.wd].slice(0, 3)
    else if (low === 'dd') out += pad(t.d)
    else if (low === 'd') out += t.d
    else if (low === 'hh') out += pad(hour12)
    else if (low === 'h') out += hour12
    else if (low === 'ss') out += pad(t.s)
    else if (low === 's') out += t.s
    else if (low === 'am/pm') out += t.h < 12 ? 'AM' : 'PM'
    else if (low === 'a/p') out += t.h < 12 ? 'A' : 'P'
    else if (low.startsWith('.0')) out += ''
    else out += tok
  })
  return out
}

/** Group digits: western (1,234,567) or Indian (12,34,567). */
function group(intPart: string, indian: boolean): string {
  if (!indian) return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  if (intPart.length <= 3) return intPart
  const last3 = intPart.slice(-3)
  return intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3
}

/** Format a number with an Excel number format (common cases). */
export function formatValue(v: number, fmt: string, date1904 = false): string {
  if (!fmt || fmt === 'General') {
    if (Number.isInteger(v)) return String(v)
    const s = String(parseFloat(v.toPrecision(11)))
    return s.includes('e') ? v.toExponential(4) : s
  }
  if (fmt === '@') return String(v)
  // pick the section for positive/negative/zero
  const sections = fmt.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
  let sec = sections[0]
  if (v < 0 && sections.length > 1) {
    sec = sections[1]
    v = -v
  } else if (v === 0 && sections.length > 2) sec = sections[2]
  if (isDateFormat(sec)) return formatDate(v, sec, date1904)
  const lit = (s: string) => s.replace(/\[[^\]]*\]/g, (m) => (/^\[\$([^-\]]*)/.exec(m)?.[1] ?? '')).replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/_.|\*./g, '')
  const body = sec.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, (m) => '\u0000'.repeat(m.length))
  const firstNum = body.search(/[0#?]/)
  if (firstNum < 0) return lit(sec)
  let lastNum = -1
  for (let i = body.length - 1; i >= 0; i--) if (/[0#?.,E]/i.test(body[i]) && /[0#?]/.test(body.slice(firstNum, i + 1))) { lastNum = i; break }
  const prefix = lit(sec.slice(0, firstNum))
  const numFmt = sec.slice(firstNum, lastNum + 1)
  const suffix = lit(sec.slice(lastNum + 1))
  const pct = (numFmt.match(/%/g) ?? []).length + (suffix.match(/%/g) ?? []).length
  let x = v * Math.pow(100, pct)
  // a single-section format shows a minus sign itself; an explicit negative section does not
  const negative = x < 0
  x = Math.abs(x)
  if (/E[+-]/i.test(numFmt)) {
    const dec = /\.(0+)/.exec(numFmt)?.[1].length ?? 0
    const e = x.toExponential(dec).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2')
    return (negative ? '-' : '') + prefix + e + suffix
  }
  // trailing commas scale by 1000
  const scale = /,+$/.exec(numFmt.replace(/%/g, ''))
  if (scale) x /= Math.pow(1000, scale[0].length)
  const decimals = /\.([0#?]+)/.exec(numFmt)?.[1] ?? ''
  const minDec = (decimals.match(/0/g) ?? []).length
  let s = x.toFixed(decimals.length)
  if (decimals.length > minDec) s = s.replace(new RegExp(`0{1,${decimals.length - minDec}}$`), '').replace(/\.$/, '')
  const [ip0, fp] = s.split('.')
  const intDigits = (/^[^.]*/.exec(numFmt)?.[0].match(/0/g) ?? []).length
  const ip = ip0 === '0' && intDigits === 0 ? '' : ip0
  const grouped = /[0#?],[0#?]/.test(numFmt) ? group(ip, /#,##,##|0,00,0|##,##,/.test(numFmt)) : ip
  const num = grouped + (fp ? '.' + fp : '')
  const isZero = !/[1-9]/.test(num)
  return (negative && !isZero ? '-' : '') + prefix + num + suffix
}

interface XfStyle {
  fmt: string
  bold?: boolean
  italic?: boolean
  color?: RGB
  fill?: RGB
  align?: SheetCell['align']
  scale?: number
}

function colorOf(el: XmlEl | undefined, theme: string[]): RGB | undefined {
  if (!el) return undefined
  const rgbHex = attr(el, 'rgb')
  if (rgbHex) return hexColor(rgbHex.slice(-6))
  const th = attr(el, 'theme')
  if (th !== undefined && theme[parseInt(th, 10)]) return hexColor(theme[parseInt(th, 10)])
  return undefined
}

export interface Workbook {
  sheets: Sheet[]
  skipped: string[]
}

export function readXlsx(bytes: Bytes): Workbook {
  const files = unzip(bytes)
  const wbPath = 'xl/workbook.xml'
  const wb = readXml(files, wbPath)
  if (!wb) throw new Error('This does not look like an Excel workbook (.xlsx).')
  const date1904 = attr(kid(wb, 'workbookPr'), 'date1904') === '1' || attr(kid(wb, 'workbookPr'), 'date1904') === 'true'
  const wbRels = rels(files, wbPath)
  const skipped = new Set<string>()

  // theme colours (Excel theme index order: lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink)
  const theme: string[] = []
  for (const r of wbRels.values()) {
    if (r.type === 'theme') {
      const cs = descendants(readXml(files, r.path) ?? undefined, 'clrScheme')[0]
      const get = (n: string) => {
        const e = kid(cs, n)
        const c = e && (kid(e, 'srgbClr') ?? kid(e, 'sysClr'))
        return c ? attr(c, 'val') === 'windowText' ? '000000' : attr(c, 'lastClr') ?? attr(c, 'val') ?? '' : ''
      }
      theme.push(get('lt1'), get('dk1'), get('lt2'), get('dk2'), ...['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map(get))
    }
  }

  let shared: string[] = []
  const xfs: XfStyle[] = []
  for (const r of wbRels.values()) {
    if (r.type === 'sharedStrings') {
      const sst = readXml(files, r.path)
      shared = kids(sst ?? undefined, 'si').map((si) => {
        const direct = kid(si, 't')
        // rich text: concatenate runs, skipping phonetic hints
        return direct ? textOf(direct) : kids(si, 'r').map((rr) => textOf(kid(rr, 't'))).join('')
      })
    } else if (r.type === 'styles') {
      const st = readXml(files, r.path)
      const numFmts = new Map<number, string>()
      for (const nf of kids(kid(st ?? undefined, 'numFmts'), 'numFmt')) numFmts.set(parseInt(attr(nf, 'numFmtId') ?? '0', 10), attr(nf, 'formatCode') ?? 'General')
      const fonts = kids(kid(st ?? undefined, 'fonts'), 'font').map((f) => ({
        bold: !!kid(f, 'b') && attr(kid(f, 'b'), 'val') !== '0',
        italic: !!kid(f, 'i') && attr(kid(f, 'i'), 'val') !== '0',
        color: colorOf(kid(f, 'color'), theme),
        size: parseFloat(attr(kid(f, 'sz'), 'val') ?? '11') || 11,
      }))
      const baseSize = fonts[0]?.size ?? 11
      const fills = kids(kid(st ?? undefined, 'fills'), 'fill').map((f) => {
        const pf = kid(f, 'patternFill')
        if (!pf || attr(pf, 'patternType') !== 'solid') return undefined
        return colorOf(kid(pf, 'fgColor'), theme)
      })
      for (const xf of kids(kid(st ?? undefined, 'cellXfs'), 'xf')) {
        const id = parseInt(attr(xf, 'numFmtId') ?? '0', 10)
        const font = fonts[parseInt(attr(xf, 'fontId') ?? '0', 10)]
        const h = attr(kid(xf, 'alignment'), 'horizontal')
        xfs.push({
          fmt: numFmts.get(id) ?? BUILTIN_FORMATS[id] ?? 'General',
          bold: font?.bold,
          italic: font?.italic,
          color: font?.color && font.color.some((c) => c > 0.02) ? font.color : undefined,
          fill: fills[parseInt(attr(xf, 'fillId') ?? '0', 10)],
          align: h === 'center' || h === 'centerContinuous' ? 'center' : h === 'right' ? 'right' : h === 'left' ? 'left' : undefined,
          scale: font && font.size !== baseSize ? Math.min(3, Math.max(0.5, font.size / baseSize)) : undefined,
        })
      }
    }
  }

  const sheets: Sheet[] = []
  for (const s of kids(kid(wb, 'sheets'), 'sheet')) {
    if (attr(s, 'state') === 'hidden' || attr(s, 'state') === 'veryHidden') continue
    const rel = wbRels.get(rid(s, 'id') ?? '')
    if (!rel) continue
    const ws = readXml(files, rel.path)
    if (!ws) continue
    if (rel.type === 'chartsheet' || ws.name.endsWith('chartsheet')) {
      skipped.add('chart sheets')
      continue
    }
    const wsRels = rels(files, rel.path)
    for (const r of wsRels.values()) if (r.type === 'drawing') skipped.add('charts and pictures')

    const grid = new Map<number, Map<number, SheetCell>>()
    let maxR = -1
    let maxC = -1
    const hiddenRows = new Set<number>()
    for (const row of kids(kid(ws, 'sheetData'), 'row')) {
      const rIdx = parseInt(attr(row, 'r') ?? '0', 10) - 1
      if (attr(row, 'hidden') === '1' || attr(row, 'hidden') === 'true') hiddenRows.add(rIdx)
      let nextCol = 0
      for (const c of kids(row, 'c')) {
        const ref = attr(c, 'r')
        const [ri, ci] = ref ? cellRef(ref) : [rIdx, nextCol]
        nextCol = ci + 1
        const t = attr(c, 't') ?? 'n'
        const v = kid(c, 'v')
        const xf = xfs[parseInt(attr(c, 's') ?? '0', 10)] ?? { fmt: 'General' }
        let text = ''
        let numeric = false
        let isNumber = false
        if (t === 's') text = shared[parseInt(textOf(v), 10)] ?? ''
        else if (t === 'inlineStr') text = descendants(kid(c, 'is'), 't').map(textOf).join('')
        else if (t === 'str' || t === 'e') text = textOf(v)
        else if (t === 'b') text = textOf(v) === '1' ? 'TRUE' : 'FALSE'
        else if (t === 'd') text = textOf(v).replace('T', ' ').replace(/(\.\d+)?Z?$/, '')
        else if (v) {
          const num = parseFloat(textOf(v))
          if (Number.isFinite(num)) {
            text = formatValue(num, xf.fmt, date1904)
            isNumber = true
            numeric = !isDateFormat(xf.fmt)
          } else text = textOf(v)
        }
        if (!text && !xf.fill) continue
        if (!grid.has(ri)) grid.set(ri, new Map())
        grid.get(ri)!.set(ci, { text, bold: xf.bold, italic: xf.italic, color: xf.color, fill: xf.fill, align: xf.align ?? (isNumber ? 'right' : undefined), numeric, scale: xf.scale })
        if (text) {
          maxR = Math.max(maxR, ri)
          maxC = Math.max(maxC, ci)
        }
      }
    }
    if (maxR < 0) continue

    // column widths and hidden columns
    const widths: number[] = []
    const hiddenCols = new Set<number>()
    const defW = parseFloat(attr(kid(ws, 'sheetFormatPr'), 'defaultColWidth') ?? '') || parseFloat(attr(kid(ws, 'sheetFormatPr'), 'baseColWidth') ?? '8') + 0.71
    for (let c = 0; c <= maxC; c++) widths[c] = defW
    for (const col of kids(kid(ws, 'cols'), 'col')) {
      const min = parseInt(attr(col, 'min') ?? '1', 10) - 1
      const max = parseInt(attr(col, 'max') ?? '1', 10) - 1
      for (let c = min; c <= Math.min(max, maxC); c++) {
        if (attr(col, 'hidden') === '1' || attr(col, 'hidden') === 'true') hiddenCols.add(c)
        if (attr(col, 'width')) widths[c] = parseFloat(attr(col, 'width')!)
      }
    }

    // merges: horizontal spans become colSpan; covered cells are hidden
    const merges: { r0: number; c0: number; r1: number; c1: number }[] = []
    for (const m of kids(kid(ws, 'mergeCells'), 'mergeCell')) {
      const [a, b] = (attr(m, 'ref') ?? '').split(':')
      if (!a || !b) continue
      const [r0, c0] = cellRef(a)
      const [r1, c1] = cellRef(b)
      merges.push({ r0, c0, r1, c1 })
    }

    const rows: SheetCell[][] = []
    const keepCols = [...Array(maxC + 1).keys()].filter((c) => !hiddenCols.has(c))
    for (let r = 0; r <= maxR; r++) {
      if (hiddenRows.has(r)) continue
      const rowMap = grid.get(r)
      const row: SheetCell[] = keepCols.map((c) => rowMap?.get(c) ?? { text: '' })
      for (const m of merges) {
        if (r < m.r0 || r > m.r1) continue
        const i0 = keepCols.indexOf(m.c0)
        if (i0 < 0) continue
        const span = keepCols.filter((c) => c >= m.c0 && c <= m.c1).length
        if (r === m.r0) {
          row[i0] = { ...row[i0], colSpan: span }
        } else row[i0] = { ...row[i0], text: '' }
        for (let k = 1; k < span; k++) if (row[i0 + k]) row[i0 + k] = { text: '', hidden: true }
      }
      rows.push(row)
    }
    // Excel width units (characters) -> points
    const pts = keepCols.map((c) => Math.max(12, (widths[c] * 7 + 5) * 0.75))
    sheets.push({ name: attr(s, 'name') ?? `Sheet${sheets.length + 1}`, rows, widths: pts })
  }
  return { sheets, skipped: [...skipped] }
}

/** Parse CSV/TSV text (quotes, escaped quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const firstLine = text.split(/\r?\n/, 1)[0]
  const delim = ['\t', ';', ',', '|'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else q = false
      } else cell += ch
    } else if (ch === '"' && cell === '') q = true
    else if (ch === delim) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim()))
}

export function csvToSheet(text: string, name: string): Sheet {
  const raw = parseCsv(text)
  const cols = Math.max(0, ...raw.map((r) => r.length))
  const rows = raw.map((r, ri) =>
    [...Array(cols).keys()].map((c) => {
      const t = (r[c] ?? '').trim()
      const numeric = /^-?[\d,]+(\.\d+)?%?$/.test(t)
      return { text: t, numeric, align: numeric ? 'right' : undefined, bold: ri === 0 ? true : undefined } as SheetCell
    }),
  )
  // width from content (approx. 5.5pt per character at 10pt)
  const widths = [...Array(cols).keys()].map((c) => Math.min(220, Math.max(36, ...rows.slice(0, 200).map((r) => r[c].text.length * 5.6 + 10))))
  return { name, rows, widths }
}

/**
 * Lay sheets out as table blocks. Wide sheets go landscape and the text gets
 * smaller (down to 6pt) so columns fit the page width.
 */
export function sheetsToBlocks(sheets: Sheet[]): { setup: PageSetup; blocks: Block[]; landscape: boolean } {
  const portrait: PageSetup = { width: 595.28, height: 841.89, margin: { top: 36, right: 30, bottom: 36, left: 30 } }
  const landscape: PageSetup = { width: 841.89, height: 595.28, margin: { top: 30, right: 30, bottom: 30, left: 30 } }
  const widest = Math.max(...sheets.map((s) => s.widths.reduce((a, b) => a + b, 0)))
  const avP = portrait.width - 60
  const isLand = widest > avP * 1.05
  const setup = isLand ? landscape : portrait
  const avail = setup.width - setup.margin.left - setup.margin.right
  const blocks: Block[] = []
  sheets.forEach((sh, i) => {
    if (i > 0) blocks.push({ kind: 'pagebreak' })
    if (sheets.length > 1) blocks.push({ kind: 'para', runs: [{ text: sh.name, style: { size: 13, bold: true } }], spaceAfter: 8 })
    const total = sh.widths.reduce((a, b) => a + b, 0)
    const k = Math.min(1, avail / total)
    const size = Math.max(6, 10 * Math.max(k, 0.6))
    const widths = sh.widths.map((w) => w * k)
    const rows = sh.rows.map((r) => ({
      cells: r
        .filter((c) => !c.hidden)
        .map(
          (c): Cell => ({
            colSpan: c.colSpan,
            shade: c.fill,
            vAlign: 'middle',
            blocks: [
              {
                kind: 'para',
                align: c.align ?? 'left',
                lineHeight: 1.15,
                runs: [{ text: c.text, style: { size: size * (c.scale ?? 1), bold: c.bold, italic: c.italic, color: c.color } }],
              },
            ],
          }),
        ),
    }))
    blocks.push({ kind: 'table', rows, widths, borders: true, borderColor: [0.75, 0.75, 0.78], cellPadding: Math.max(2, 3 * k) })
  })
  return { setup, blocks, landscape: isLand }
}
