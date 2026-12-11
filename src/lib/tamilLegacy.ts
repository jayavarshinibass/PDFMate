/**
 * Old (pre-Unicode) Tamil fonts → Unicode Tamil.
 *
 * Fonts like Bamini put Tamil glyphs on English keyboard positions, so the
 * stored text looks like "jkpo;" instead of "தமிழ்". TSCII uses bytes 128-255
 * (shown as "¾Á¢ú"). Both store vowel signs in *visual* order: கொ is stored
 * as ெ + க + ா. Converting means mapping each code to Tamil and then moving
 * the vowel signs to where Unicode wants them.
 *
 * Tables written for PDFMate (no third-party code). Pure logic, unit-tested.
 */

export type LegacyEncoding = 'bamini' | 'tscii'

export const ENCODING_NAMES: Record<LegacyEncoding, string> = {
  bamini: 'Bamini',
  tscii: 'TSCII',
}

/* -------------------------------------------------------------- Bamini */

const BAMINI: Record<string, string> = {
  // vowels
  m: 'அ', M: 'ஆ', ',': 'இ', '<': 'ஈ', c: 'உ', C: 'ஊ', v: 'எ', V: 'ஏ', I: 'ஐ', x: 'ஒ', X: 'ஓ', xs: 'ஔ', '/': 'ஃ',
  // consonants
  f: 'க', q: 'ங', r: 'ச', Q: 'ஞ', l: 'ட', z: 'ண', j: 'த', e: 'ந', g: 'ப', k: 'ம',
  a: 'ய', u: 'ர', y: 'ல', t: 'வ', o: 'ழ', s: 'ள', w: 'ற', d: 'ன',
  // grantha
  '[': 'ஜ', '\\': 'ஷ', ']': 'ஸ', '`': 'ஹ',
  // vowel signs and pulli
  h: 'ா', p: 'ி', P: 'ீ', n: 'ெ', N: 'ே', i: 'ை', ';': '்',
  // consonant + i / ii ligatures; ரி / ரீ use the short (kaal-shaped) ர
  b: 'டி', B: 'டீ', hp: 'ரி', hP: 'ரீ',
  // consonant + u
  F: 'கு', R: 'சு', L: 'டு', Z: 'ணு', J: 'து', E: 'நு', G: 'பு', K: 'மு',
  A: 'யு', U: 'ரு', Y: 'லு', T: 'வு', O: 'ழு', S: 'ளு', W: 'று', D: 'னு',
  // consonant + uu (some take "h" as the uu mark, some "}" or "+"; fonts vary, so accept all)
  '$': 'கூ', '#': 'சூ', 'R+': 'சூ', '^': 'டூ', Zh: 'ணூ', 'Z}': 'ணூ', Jh: 'தூ', 'J}': 'தூ', 'E}': 'நூ',
  'G+': 'பூ', '%': 'மூ', 'A+': 'யூ', '&': 'ரூ', Yh: 'லூ', 'Y}': 'லூ', 'T+': 'வூ', '*': 'ழூ',
  Sh: 'ளூ', 'S+': 'ளூ', Wh: 'றூ', 'W}': 'றூ', 'D}': 'னூ',
  // u / uu marks after grantha letters (ஜு ஜூ ...)
  '{': 'ு', _: 'ூ',
  // punctuation that moved because "," is இ
  '>': ',',
  // ஸ்ரீ is drawn as ஸ் + a kaal-shaped ர + ீ
  '];hP': 'ஸ்ரீ',
}

/* --------------------------------------------------------------- TSCII */
// TSCII 1.7. Keys are the byte values; see tsciiKey() for how they arrive.

const TSCII_BYTES: Record<number, string> = {
  0x82: 'ஸ்ரீ', 0x83: 'ஜ', 0x84: 'ஷ', 0x85: 'ஸ', 0x86: 'ஹ', 0x87: 'க்ஷ',
  0x88: 'ஜ்', 0x89: 'ஷ்', 0x8a: 'ஸ்', 0x8b: 'ஹ்', 0x8c: 'க்ஷ்',
  0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”',
  0x99: 'ஙு', 0x9a: 'ஞு', 0x9b: 'ஙூ', 0x9c: 'ஞூ',
  0xa1: 'ா', 0xa2: 'ி', 0xa3: 'ீ', 0xa4: 'ு', 0xa5: 'ூ', 0xa6: 'ெ', 0xa7: 'ே', 0xa8: 'ை', 0xa9: '©', 0xaa: 'ௗ',
  0xab: 'அ', 0xac: 'ஆ', 0xad: 'இ', 0xae: 'ஈ', 0xaf: 'உ', 0xb0: 'ஊ', 0xb1: 'எ', 0xb2: 'ஏ', 0xb3: 'ஐ',
  0xb4: 'ஒ', 0xb5: 'ஓ', 0xb6: 'ஔ', 0xb7: 'ஃ',
  0xca: 'டி', 0xcb: 'டீ',
}
const CONSONANTS = 'கஙசஞடணதநபமயரலவழளறன'
;[...CONSONANTS].forEach((c, i) => {
  TSCII_BYTES[0xb8 + i] = c
  TSCII_BYTES[0xec + i] = c + '்'
})
// u / uu ligatures (ங and ஞ live at 0x99-0x9C)
;[...'கசடணதநபமயரலவழளறன'].forEach((c, i) => {
  TSCII_BYTES[0xcc + i] = c + 'ு'
  TSCII_BYTES[0xdc + i] = c + 'ூ'
})

// Windows-1252 shows bytes 0x80-0x9F as these characters (that's what
// PDF text extraction and old .txt files give us)
const CP1252_HIGH: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e,
  0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
}

/** The TSCII byte a character stands for, or null if it's plain ASCII etc. */
function tsciiByte(ch: string): number | null {
  const cp = ch.codePointAt(0)!
  if (cp === 0x2219) return 0xb7 // some files use "∙" for ஃ
  if (cp >= 0x80 && cp <= 0xff) return cp
  return CP1252_HIGH[cp] ?? null
}

/* -------------------------------------------------------------- engine */

const C = '[\\u0B95-\\u0BB9]' // any Tamil consonant
const PREBASE = /([\u0BC6\u0BC7\u0BC8])([\u0B95-\u0BB9])/g // vowel signs e/ee/ai typed before the consonant
const AU = new RegExp(`(${C})\\u0BC6\\u0BB3(?![\\u0BBE-\\u0BCD\\u0BD7])`, 'g') // கெள -> கௌ (Bamini)

function tokenizeBamini(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    let hit = ''
    for (let len = 4; len >= 1 && !hit; len--) {
      const key = text.slice(i, i + len)
      if (key.length === len && Object.hasOwn(BAMINI, key)) hit = key
    }
    if (hit) {
      out += BAMINI[hit]
      i += hit.length
    } else {
      out += text[i] // digits, spaces, punctuation stay as they are
      i += 1
    }
  }
  return out
}

function tokenizeTscii(text: string): string {
  let out = ''
  for (const ch of text) {
    const b = tsciiByte(ch)
    out += b !== null && TSCII_BYTES[b] !== undefined ? TSCII_BYTES[b] : ch
  }
  return out
}

/** Move visually-ordered vowel signs to Unicode order and combine split vowels. */
export function reorder(visual: string, encoding: LegacyEncoding): string {
  let s = visual.replace(PREBASE, '$2$1')
  if (encoding === 'bamini') {
    s = s.replace(AU, '$1\u0BCC') // -> au sign
    // ";" is the pulli key, so a real semicolon after a word ending in pulli
    // arrives as a second pulli. Two pullis in a row never happen in Tamil.
    s = s.replace(/\u0BCD\u0BCD/g, '\u0BCD;')
  }
  // ெ+ா = ொ, ே+ா = ோ, ெ+ௗ = ௌ (NFC composes these canonical pairs)
  return s.normalize('NFC')
}

export function convertLegacy(text: string, encoding: LegacyEncoding): string {
  const visual = encoding === 'bamini' ? tokenizeBamini(text) : tokenizeTscii(text)
  return reorder(visual, encoding)
}

/* ----------------------------------------------------------- detection */

/** Guess the encoding from a PDF font name like "ABCDEF+Bamini" or "TSC_Avarangal". */
export function encodingFromFontName(name: string | undefined): LegacyEncoding | null {
  const n = (name ?? '').replace(/^[A-Z]{6}\+/, '').toLowerCase()
  if (/bamini|baamini/.test(n)) return 'bamini'
  if (/^tsc|tscii/.test(n)) return 'tscii'
  return null
}

/**
 * Guess whether a sample of text is legacy Tamil, from the text alone.
 * - TSCII: most letters are in the 128-255 range.
 * - Bamini: ";" (pulli) shows up inside words all the time, which almost
 *   never happens in English.
 */
export function detectEncoding(sample: string): LegacyEncoding | null {
  const letters = [...sample].filter((ch) => !/\s|\d/.test(ch))
  if (letters.length < 3) return null
  const high = letters.filter((ch) => tsciiByte(ch) !== null && TSCII_BYTES[tsciiByte(ch)!] !== undefined).length
  if (high / letters.length > 0.4) return 'tscii'
  const midWordPulli = (sample.match(/[A-Za-z[\]`\\];[A-Za-z[\]`\\]/g) ?? []).length
  const pulli = (sample.match(/;/g) ?? []).length
  if (midWordPulli >= 2 && pulli / letters.length > 0.04) return 'bamini'
  if (midWordPulli >= 1 && letters.length < 30 && pulli / letters.length > 0.08) return 'bamini'
  return null
}

/** True if the string already contains Unicode Tamil. */
export const hasUnicodeTamil = (s: string) => /[஀-௿]/.test(s)
