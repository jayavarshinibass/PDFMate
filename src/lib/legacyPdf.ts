/**
 * Find old-Tamil-font text in a PDF, convert it to Unicode, and either
 * export the text or rebuild the PDF with real (searchable) Tamil text.
 */
import { applyOverlays, BASELINE_RATIO, type Bytes, type FontKey, type Overlay } from './pdf'
import { loadTamilFonts, type PDFDocumentProxy } from './render'
import { stripFontText } from './stripText'
import { convertLegacy, detectEncoding, encodingFromFontName, hasUnicodeTamil, type LegacyEncoding } from './tamilLegacy'
import { guessFont, pickColors, textRunGeometry, type RGB, type TextRun } from './textedit'

export interface FontInfo {
  id: string // pdf.js internal font id
  name: string // real font name if known, e.g. "Bamini"
  letters: number
  sample: string
  /** our guess; null = looks like normal text */
  guess: LegacyEncoding | null
  /** guessed from the font name (more reliable) rather than the text */
  byName: boolean
}

interface Item {
  font: string
  str: string
  eol: boolean
  geom: TextRun | null
  width: number
  style: FontKey
}

export interface Segment {
  font: string
  str: string
  /** text position + area covered, display points; null if not upright text */
  geom: (TextRun & { width: number }) | null
  style: FontKey
  eolAfter: boolean
}

export interface Analysis {
  fonts: FontInfo[]
  pages: { width: number; height: number; segments: Segment[] }[]
}

/** Read every page: which fonts are used, and the text runs drawn with them. */
export async function analyze(doc: PDFDocumentProxy, onProgress?: (msg: string) => void): Promise<Analysis> {
  const fontText = new Map<string, { name: string; text: string; letters: number }>()
  const pages: Analysis['pages'] = []
  for (let n = 1; n <= doc.numPages; n++) {
    onProgress?.(`page ${n} of ${doc.numPages}`)
    const page = await doc.getPage(n)
    const vp = page.getViewport({ scale: 1, rotation: page.rotate })
    await page.getOperatorList() // loads the fonts so we can read their names
    const tc = await page.getTextContent()
    const items: Item[] = []
    for (const it of tc.items) {
      if (!('str' in it)) continue
      let name = ''
      let bold = false
      try {
        if (page.commonObjs.has(it.fontName)) {
          const f = page.commonObjs.get(it.fontName)
          name = String(f?.name ?? f?.loadedName ?? '')
          bold = !!(f?.bold || f?.black) || /bold|black|heavy/i.test(name)
        }
      } catch {
        // name is optional
      }
      const g = textRunGeometry(it.transform, it.width, vp.transform)
      items.push({ font: it.fontName, str: it.str, eol: it.hasEOL, geom: g, width: it.width, style: guessFont(tc.styles[it.fontName]?.fontFamily, bold) })
      const ft = fontText.get(it.fontName) ?? { name, text: '', letters: 0 }
      if (ft.text.length < 4000) ft.text += it.str + ' '
      ft.letters += it.str.replace(/\s/g, '').length
      fontText.set(it.fontName, ft)
    }
    pages.push({ width: vp.width, height: vp.height, segments: mergeItems(items) })
  }

  const fonts: FontInfo[] = [...fontText.entries()]
    .filter(([, f]) => f.letters > 0)
    .map(([id, f]) => {
      const fromName = encodingFromFontName(f.name)
      const guess = hasUnicodeTamil(f.text) ? null : fromName ?? detectEncoding(f.text)
      return { id, name: f.name.replace(/^[A-Z]{6}\+/, '') || id, letters: f.letters, sample: f.text.trim().slice(0, 60), guess, byName: !!fromName }
    })
    .sort((a, b) => Number(!!b.guess) - Number(!!a.guess) || b.letters - a.letters)
  return { fonts, pages }
}

/**
 * Join neighbouring items of the same font on the same line, so a vowel
 * sign stored before its consonant is never split from it.
 */
function mergeItems(items: Item[]): Segment[] {
  const out: Segment[] = []
  for (const it of items) {
    const last = out[out.length - 1]
    const sameLine =
      last && !last.eolAfter && last.font === it.font && last.geom && it.geom &&
      Math.abs(last.geom.baseY - it.geom.baseY) < it.geom.size * 0.3 &&
      it.geom.baseX >= last.geom.baseX
    if (sameLine && last.geom && it.geom) {
      last.str += it.str
      const g = last.geom
      const pad = g.box.x + g.box.w - (g.baseX + g.width) // right padding of the old box
      const right = Math.max(g.baseX + g.width, it.geom.baseX + it.width)
      g.width = right - g.baseX
      g.box = { ...g.box, w: right + pad - g.box.x }
      last.eolAfter = it.eol
    } else {
      out.push({ font: it.font, str: it.str, geom: it.geom ? { ...it.geom, box: { ...it.geom.box }, width: it.width } : null, style: it.style, eolAfter: it.eol })
    }
  }
  return out
}

export type Choices = Record<string, LegacyEncoding | null>

/** Converted plain text of every page. */
export function convertedText(a: Analysis, choices: Choices): string[] {
  return a.pages.map((p) =>
    p.segments
      .map((s) => {
        const enc = choices[s.font]
        return (enc ? convertLegacy(s.str, enc) : s.str) + (s.eolAfter ? '\n' : '')
      })
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .trim(),
  )
}

/**
 * Rebuild the PDF: the old-font text is removed from the page and drawn
 * again in Unicode Tamil at the same place, so it can be copied, searched
 * and read aloud. If a font can't be removed (unusual PDFs), its text is
 * covered with the page's background colour instead.
 */
export async function buildUnicodePdf(
  bytes: Bytes,
  doc: PDFDocumentProxy,
  a: Analysis,
  choices: Choices,
  onProgress?: (msg: string) => void,
): Promise<{ bytes: Bytes; converted: number; skipped: number; covered: number }> {
  const nameOf = new Map(a.fonts.map((f) => [f.id, f.name]))
  const targets = new Map<number, Set<string>>()
  a.pages.forEach((p, i) => {
    const names = new Set(p.segments.filter((s) => choices[s.font]).map((s) => nameOf.get(s.font) ?? ''))
    names.delete('')
    if (names.size) targets.set(i, names)
  })
  onProgress?.('removing old text')
  const stripped = await stripFontText(bytes, targets)

  const overlays: Overlay[] = []
  let converted = 0
  let skipped = 0
  let covered = 0
  for (let n = 1; n <= a.pages.length; n++) {
    const segs = a.pages[n - 1].segments.filter((s) => choices[s.font] && s.str.trim())
    if (!segs.length) continue
    onProgress?.(`page ${n} of ${a.pages.length}`)
    const canvas = await renderForColours(doc, n)
    const k = canvas.width / a.pages[n - 1].width
    for (const s of segs) {
      if (!s.geom) {
        skipped++
        continue
      }
      const text = convertLegacy(s.str, choices[s.font]!)
      const { box, baseX, baseY, size, width } = s.geom
      const box2 = { ...box, w: Math.max(box.w, width + size * 0.1) }
      const { bg, fg } = sample(canvas, box2, k)
      // Old text still there (font couldn't be removed)? Cover it.
      if (!stripped.strippedByPage.get(n - 1)?.has(nameOf.get(s.font) ?? '')) {
        overlays.push({ kind: 'rect', page: n - 1, ...box2, color: bg })
        covered++
      }
      overlays.push({ kind: 'text', page: n - 1, x: baseX, y: baseY - size * BASELINE_RATIO, text, size, color: fg, font: s.style, maxWidth: width * 1.04, actualText: true })
      converted++
    }
    canvas.width = canvas.height = 0
  }
  onProgress?.('saving')
  const out = await applyOverlays(stripped.bytes, overlays, await loadTamilFonts())
  return { bytes: out, converted, skipped, covered }
}

async function renderForColours(doc: PDFDocumentProxy, n: number) {
  const page = await doc.getPage(n)
  const viewport = page.getViewport({ scale: 1.5, rotation: page.rotate })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, viewport }).promise
  return canvas
}

function sample(canvas: HTMLCanvasElement, b: { x: number; y: number; w: number; h: number }, k: number): { bg: RGB; fg: RGB } {
  const x0 = Math.max(0, Math.floor((b.x - 1) * k))
  const y0 = Math.max(0, Math.floor((b.y - 1) * k))
  const x1 = Math.min(canvas.width, Math.ceil((b.x + b.w + 1) * k))
  const y1 = Math.min(canvas.height, Math.ceil((b.y + b.h + 1) * k))
  if (x1 - x0 < 3 || y1 - y0 < 3) return { bg: [1, 1, 1], fg: [0.07, 0.07, 0.07] }
  try {
    return pickColors(canvas.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data, x1 - x0, y1 - y0)
  } catch {
    return { bg: [1, 1, 1], fg: [0.07, 0.07, 0.07] }
  }
}
