/**
 * Remove the text drawn with certain fonts from a PDF's pages, keeping
 * everything else byte-for-byte. Used after converting old Tamil fonts, so
 * the old "jkpo;" text is really gone instead of hidden under a patch.
 *
 * Works on the page content streams: finds text-showing operators (Tj, TJ,
 * ', ") that run while one of the target fonts is selected (Tf) and drops
 * them. Pure pdf-lib, so it is unit-tested in Node.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream } from 'pdf-lib'
import type { Bytes } from './pdf'

/* ------------------------------------------------------------ tokenizer */

type Tok =
  | { t: 'op'; v: string; s: number; e: number }
  | { t: 'name'; v: string; s: number; e: number }
  | { t: 'num' | 'str' | 'hex' | 'other'; v: string; s: number; e: number }
  | { t: 'open' | 'close'; v: string; s: number; e: number }

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20])
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))

/** Tokenize a content stream (given as a latin1 string, so offsets = bytes). */
export function tokenize(src: string): Tok[] {
  const toks: Tok[] = []
  let i = 0
  const n = src.length
  const code = (k: number) => src.charCodeAt(k)
  while (i < n) {
    const c = code(i)
    if (WS.has(c)) {
      i++
      continue
    }
    const s = i
    const ch = src[i]
    if (ch === '%') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++
      continue
    }
    if (ch === '(') {
      let depth = 0
      for (; i < n; i++) {
        const x = src[i]
        if (x === '\\') i++
        else if (x === '(') depth++
        else if (x === ')' && --depth === 0) break
      }
      i++
      toks.push({ t: 'str', v: src.slice(s, i), s, e: i })
      continue
    }
    if (ch === '<' && src[i + 1] === '<') {
      i += 2
      toks.push({ t: 'open', v: '<<', s, e: i })
      continue
    }
    if (ch === '>' && src[i + 1] === '>') {
      i += 2
      toks.push({ t: 'close', v: '>>', s, e: i })
      continue
    }
    if (ch === '<') {
      while (i < n && src[i] !== '>') i++
      i++
      toks.push({ t: 'hex', v: src.slice(s, i), s, e: i })
      continue
    }
    if (ch === '[' || ch === '{') {
      i++
      toks.push({ t: 'open', v: ch, s, e: i })
      continue
    }
    if (ch === ']' || ch === '}') {
      i++
      toks.push({ t: 'close', v: ch, s, e: i })
      continue
    }
    if (ch === '/') {
      i++
      while (i < n && !WS.has(code(i)) && !DELIM.has(code(i))) i++
      toks.push({ t: 'name', v: src.slice(s + 1, i), s, e: i })
      continue
    }
    if (ch === ')' || ch === '>') {
      i++ // stray delimiter: keep as-is
      toks.push({ t: 'other', v: ch, s, e: i })
      continue
    }
    while (i < n && !WS.has(code(i)) && !DELIM.has(code(i))) i++
    const word = src.slice(s, i)
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      toks.push({ t: 'num', v: word, s, e: i })
      continue
    }
    toks.push({ t: 'op', v: word, s, e: i })
    if (word === 'ID') {
      // Inline image data: binary until whitespace + "EI" + whitespace/end
      i++ // single whitespace after ID
      while (i < n && !(WS.has(code(i)) && src[i + 1] === 'E' && src[i + 2] === 'I' && (i + 3 >= n || WS.has(code(i + 3))))) i++
      toks.push({ t: 'other', v: '', s: s + 2, e: i })
    }
  }
  return toks
}

/**
 * Remove text-showing operators that use any of `fontNames` (resource
 * names like "F1"). Returns the new content and how many were removed.
 */
export function stripTextOps(src: string, fontNames: Set<string>): { out: string; removed: number } {
  const toks = tokenize(src)
  const cuts: { s: number; e: number; replace: string }[] = []
  const fontStack: (string | null)[] = []
  let font: string | null = null
  let operandStart = -1 // index of first operand token since last operator
  let depth = 0
  let removed = 0
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k]
    if (tk.t === 'open') depth++
    if (tk.t === 'close') depth = Math.max(0, depth - 1)
    if (tk.t !== 'op' || depth > 0) {
      if (operandStart < 0) operandStart = k
      continue
    }
    const ops = operandStart >= 0 ? toks.slice(operandStart, k) : []
    switch (tk.v) {
      case 'q':
        fontStack.push(font)
        break
      case 'Q':
        font = fontStack.length ? fontStack.pop()! : font
        break
      case 'Tf': {
        const nameTok = ops.find((o) => o.t === 'name')
        font = nameTok ? nameTok.v : font
        break
      }
      case 'Tj':
      case 'TJ':
      case "'":
      case '"':
        if (font && fontNames.has(font) && operandStart >= 0) {
          const s = toks[operandStart].s
          let replace = ''
          if (tk.v === "'") replace = 'T*'
          if (tk.v === '"') {
            const nums = ops.filter((o) => o.t === 'num')
            replace = nums.length >= 2 ? `${nums[0].v} Tw ${nums[1].v} Tc T*` : 'T*'
          }
          cuts.push({ s, e: tk.e, replace })
          removed++
        }
        break
    }
    operandStart = -1
  }
  let out = ''
  let pos = 0
  for (const c of cuts) {
    out += src.slice(pos, c.s) + c.replace
    pos = c.e
  }
  out += src.slice(pos)
  return { out, removed }
}

/* ------------------------------------------------------- pdf-lib side */

const latin1 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return s
}
const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)
const baseName = (n: string) => n.replace(/^[A-Z]{6}\+/, '')

function streamBytes(stream: PDFStream): Uint8Array {
  return stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents()
}

/** Resource names (F1, F2...) in `resources` whose BaseFont is one of `targets`, with that BaseFont. */
function fontResourceNames(doc: PDFDocument, resources: PDFDict | undefined, targets: Set<string>): Map<string, string> {
  const out = new Map<string, string>()
  const fonts = resources?.lookupMaybe(PDFName.of('Font'), PDFDict)
  if (!fonts) return out
  for (const [key, val] of fonts.entries()) {
    const dict = doc.context.lookup(val)
    if (!(dict instanceof PDFDict)) continue
    const base = dict.lookupMaybe(PDFName.of('BaseFont'), PDFName)
    if (base && targets.has(baseName(base.decodeText()))) out.set(key.decodeText(), baseName(base.decodeText()))
  }
  return out
}

/**
 * Remove all text drawn with fonts whose BaseFont (without subset prefix)
 * is in `targets`, on the given 0-based pages. Returns the new PDF, how many
 * operators were removed per page, and which fonts were found and stripped.
 */
export async function stripFontText(
  bytes: Bytes,
  targetsByPage: Map<number, Set<string>>,
): Promise<{ bytes: Bytes; removedByPage: Map<number, number>; strippedByPage: Map<number, Set<string>> }> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const removedByPage = new Map<number, number>()
  const strippedByPage = new Map<number, Set<string>>()
  const pages = doc.getPages()
  const doneForms = new Set<string>()
  for (const [index, targets] of targetsByPage) {
    const page = pages[index]
    if (!page || !targets.size) continue
    const resources = page.node.Resources()
    let removed = 0
    const stripped = new Set<string>()

    // Page content (a single stream or an array of streams, which share state)
    const contents = page.node.Contents()
    const streams: PDFStream[] = []
    if (contents instanceof PDFStream) streams.push(contents)
    else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const s = contents.lookup(i)
        if (s instanceof PDFStream) streams.push(s)
      }
    }
    const names = fontResourceNames(doc, resources, targets)
    if (streams.length && names.size) {
      const joined = streams.map((s) => latin1(streamBytes(s))).join('\n')
      const r = stripTextOps(joined, new Set(names.keys()))
      if (r.removed) {
        removed += r.removed
        names.forEach((base) => stripped.add(base))
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(bytesOf(r.out))))
      }
    }

    // Form XObjects used by the page can contain text too
    const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict)
    for (const [, val] of xobjects?.entries() ?? []) {
      if (!(val instanceof PDFRef) || doneForms.has(val.toString())) continue
      const form = doc.context.lookup(val)
      if (!(form instanceof PDFStream) || form.dict.lookupMaybe(PDFName.of('Subtype'), PDFName)?.decodeText() !== 'Form') continue
      doneForms.add(val.toString())
      const formRes = form.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources
      const formNames = fontResourceNames(doc, formRes, targets)
      if (!formNames.size) continue
      const r = stripTextOps(latin1(streamBytes(form)), new Set(formNames.keys()))
      if (!r.removed) continue
      removed += r.removed
      formNames.forEach((base) => stripped.add(base))
      const dict = form.dict.clone(doc.context)
      dict.delete(PDFName.of('Filter'))
      dict.delete(PDFName.of('DecodeParms'))
      dict.delete(PDFName.of('Length'))
      const next = doc.context.flateStream(bytesOf(r.out), Object.fromEntries([...dict.entries()].map(([k, v]) => [k.decodeText(), v])))
      doc.context.assign(val, next)
    }
    removedByPage.set(index, removed)
    strippedByPage.set(index, stripped)
  }
  return { bytes: await doc.save(), removedByPage, strippedByPage }
}
