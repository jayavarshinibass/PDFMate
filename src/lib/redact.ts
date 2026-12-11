/**
 * Finding Aadhaar / VID / PAN / mobile numbers in page text and working out
 * exactly which part of the page to hide. Pure logic, unit-tested in Node.
 *
 * Masking rule (same as UIDAI's "masked Aadhaar"): keep only the last 4
 * characters visible, hide everything before them.
 */

export type SensitiveKind = 'aadhaar' | 'vid' | 'pan' | 'mobile'

export const KIND_LABELS: Record<SensitiveKind, string> = {
  aadhaar: 'Aadhaar number',
  vid: 'Virtual ID (VID)',
  pan: 'PAN',
  mobile: 'Mobile number',
}

/* ----------------------------------------------------------- Verhoeff */
// Aadhaar's last digit is a Verhoeff check digit. Checking it means random
// 12-digit numbers (bank accounts, phone + code...) are not flagged.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 7, 6, 8, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9]

export function verhoeffValid(digits: string): boolean {
  let c = 0
  const r = [...digits].reverse()
  for (let i = 0; i < r.length; i++) c = D[c][P[i % 8][Number(r[i])]]
  return c === 0
}

/** The check digit to append to `digits` (used to build test numbers). */
export function verhoeffDigit(digits: string): string {
  let c = 0
  const r = [...digits].reverse()
  for (let i = 0; i < r.length; i++) c = D[c][P[(i + 1) % 8][Number(r[i])]]
  return String(INV[c])
}

/* ----------------------------------------------------------- matching */

export interface Match {
  kind: SensitiveKind
  /** [start, end) in the searched text */
  start: number
  end: number
  /** [maskStart, maskEnd) = the part to hide (everything but the last 4) */
  maskStart: number
  maskEnd: number
  /** e.g. "XXXX XXXX 9012", safe to show on screen */
  masked: string
}

const SEP = '[ \\u00A0\\-]?'
const NOT_AFTER_DIGIT = `(?<!\\d${SEP})`
const NOT_BEFORE_DIGIT = `(?!${SEP}\\d)`
const PATTERNS: Record<SensitiveKind, RegExp> = {
  // 2xxx xxxx xxxx (Aadhaar never starts with 0 or 1)
  aadhaar: new RegExp(`${NOT_AFTER_DIGIT}[2-9]\\d{3}${SEP}\\d{4}${SEP}\\d{4}${NOT_BEFORE_DIGIT}`, 'g'),
  vid: new RegExp(`${NOT_AFTER_DIGIT}\\d{4}${SEP}\\d{4}${SEP}\\d{4}${SEP}\\d{4}${NOT_BEFORE_DIGIT}`, 'g'),
  pan: /(?<![A-Za-z0-9])[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z](?![A-Za-z0-9])/g,
  mobile: new RegExp(`(?<![\\d+])(?:(?:\\+91|91|0)[ \\-]?)?[6-9]\\d{4}${SEP}\\d{5}${NOT_BEFORE_DIGIT}`, 'g'),
}

const isMaskable = (ch: string) => /[0-9A-Za-z]/.test(ch)

/** Find sensitive numbers in `text`. Overlaps are resolved longest-first. */
export function findSensitive(text: string, kinds: SensitiveKind[]): Match[] {
  const found: Match[] = []
  for (const kind of kinds) {
    for (const m of text.matchAll(PATTERNS[kind])) {
      const raw = m[0]
      const digits = raw.replace(/\D/g, '')
      if (kind === 'aadhaar' && !verhoeffValid(digits)) continue
      const start = m.index!
      const end = start + raw.length
      // Hide every letter/digit except the last 4
      const alnum = [...raw].map((ch, i) => (isMaskable(ch) ? i : -1)).filter((i) => i >= 0)
      const keep = alnum[alnum.length - 4]
      const maskStart = start + alnum[0]
      const maskEnd = start + alnum[alnum.length - 5] + 1 // right after the last hidden char
      const masked = [...raw].map((ch, i) => (i < keep && isMaskable(ch) ? 'X' : ch)).join('')
      found.push({ kind, start, end, maskStart, maskEnd, masked })
    }
  }
  // A VID contains 12 digits that might also look like an Aadhaar: keep the longest
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const out: Match[] = []
  for (const f of found) {
    const last = out[out.length - 1]
    if (last && f.start < last.end) continue
    out.push(f)
  }
  return out
}

/* ------------------------------------------- page text <-> positions */

export interface TextPiece {
  str: string
  hasEOL?: boolean
}

/**
 * Join pdf.js text items into one searchable string, remembering which
 * item/character every position came from. Line breaks become "\n" so a
 * number can never be matched across two lines.
 */
export function joinPieces(pieces: TextPiece[]) {
  let text = ''
  const map: ({ item: number; ch: number } | null)[] = []
  pieces.forEach((p, item) => {
    for (let ch = 0; ch < p.str.length; ch++) {
      text += p.str[ch]
      map.push({ item, ch })
    }
    if (p.hasEOL) {
      text += '\n'
      map.push(null)
    }
  })
  return { text, map }
}

/** Relative width of a character, for placing boxes inside a text item. */
function weight(ch: string) {
  if (ch === ' ' || ch === ' ') return 0.5
  if (ch === '-') return 0.6
  return 1
}

/**
 * [from, to) fraction of an item's width taken by characters [a, b).
 * `prefix[i]` = measured width of str.slice(0, i) (any unit); without it,
 * a rough estimate is used.
 */
export function charSpan(str: string, a: number, b: number, prefix?: number[]): [number, number] {
  if (prefix && prefix.length === str.length + 1 && prefix[str.length] > 0) {
    const total = prefix[str.length]
    return [prefix[a] / total, prefix[b] / total]
  }
  const w = [...str].map(weight)
  const total = w.reduce((s, x) => s + x, 0) || 1
  const before = w.slice(0, a).reduce((s, x) => s + x, 0)
  const inside = w.slice(a, b).reduce((s, x) => s + x, 0)
  return [before / total, (before + inside) / total]
}

export interface ItemBox {
  /** baseline start + size in display points (from textRunGeometry) */
  baseX: number
  baseY: number
  size: number
  width: number
  /** measured width of each prefix of the item's text (see charSpan) */
  prefix?: number[]
}

export interface MaskBox {
  x: number
  y: number
  w: number
  h: number
  /** replacement text to draw (e.g. "XXXX XXXX "), when known */
  text?: string
  size?: number
}

/**
 * Boxes (display points) covering text positions [from, to). One box per
 * text item the range touches. Boxes are padded a little so no edge of a
 * hidden digit stays visible; covering a sliver of the next character is
 * the safe direction to be wrong in.
 */
export function boxesFor(
  from: number,
  to: number,
  map: ({ item: number; ch: number } | null)[],
  pieces: TextPiece[],
  geom: (ItemBox | null)[],
): { boxes: MaskBox[]; located: boolean } {
  const byItem = new Map<number, { a: number; b: number }>()
  for (let i = from; i < to; i++) {
    const m = map[i]
    if (!m) continue
    const r = byItem.get(m.item)
    if (r) r.b = m.ch + 1
    else byItem.set(m.item, { a: m.ch, b: m.ch + 1 })
  }
  const boxes: MaskBox[] = []
  let located = byItem.size > 0
  for (const [item, { a, b }] of byItem) {
    const g = geom[item]
    if (!g) {
      located = false
      continue
    }
    const str = pieces[item].str
    const [f0, f1] = charSpan(str, a, b, g.prefix)
    const charW = g.width / Math.max(1, str.length)
    // Extra room on the left (usually a space or ':' there); less on the
    // right, where the first visible digit may sit right next to the box.
    const x0 = g.baseX + g.width * f0 - Math.max(0.8, charW * (g.prefix ? 0.3 : 0.45))
    const x1 = g.baseX + g.width * f1 + Math.max(0.4, charW * (g.prefix ? 0.1 : 0.18))
    const top = g.baseY - g.size * 0.95
    const h = g.size * 1.25
    boxes.push({
      x: x0,
      y: top,
      w: x1 - x0,
      h,
      size: g.size,
      text: [...str.slice(a, b)].map((ch) => (isMaskable(ch) ? 'X' : ch)).join(''),
    })
  }
  return { boxes, located }
}
