/** Find tools on the home screen from whatever words people type: names, descriptions and everyday words. */

export type Searchable = { id: string; name: string; desc: string; tag?: string; group?: string }

/** Words people use for a tool that its name and description don't already say. */
const KEYWORDS: Record<string, string> = {
  merge: 'combine join append attach together add pdfs one file',
  split: 'extract separate cut pages range divide break',
  compress: 'reduce size shrink small smaller kb mb optimize upload limit portal',
  'pdf-word': 'docx doc word convert editable ms office',
  'word-pdf': 'docx doc word convert ms office',
  'pdf-jpg': 'image picture photo png jpeg export convert pages',
  images: 'photo jpg jpeg png picture convert gallery',
  edit: 'sign signature text annotate write change note modify',
  organize: 'rotate delete remove reorder arrange sort move pages',
  mask: 'aadhaar aadhar uid hide cover kyc privacy redact blur',
  ocr: 'ocr text recognize read extract tamil english copy',
  tamilfont: 'bamini tscii unicode font tamil convert legacy old',
  scan: 'camera scanner photo document capture straighten',
  photo: 'passport photo signature resize crop kb size upsc tnpsc ssc neet application',
  idcard: 'aadhaar aadhar pan licence license driving id card front back xerox photocopy',
  form: 'fill application form fields checkbox type',
  unlock: 'password remove decrypt open restriction unprotect',
  protect: 'password lock encrypt secure',
  watermark: 'stamp copy kyc confidential text',
  numbers: 'page number numbering pagination footer header',
  clean: 'metadata author privacy hidden remove properties',
  'pdf-excel': 'xlsx xls spreadsheet sheet table csv',
  'excel-pdf': 'xlsx xls csv spreadsheet sheet table',
  'pdf-ppt': 'pptx ppt powerpoint slides presentation',
  'ppt-pdf': 'pptx ppt powerpoint slides presentation',
  'pdf-text': 'txt text plain copy extract notepad',
  'text-pdf': 'txt text plain notepad',
  'pdf-cad': 'dwg dxf autocad cad drawing plan engineering',
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const words = (s: string) => norm(s).split(' ').filter(Boolean)

/** True when a and b differ by at most one letter added, removed, swapped or changed. */
function nearlySame(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (i === a.length && i === b.length) return true
  const restA = a.slice(i + 1)
  const restB = b.slice(i + 1)
  return (
    restA === restB || // changed
    a.slice(i) === b.slice(i + 1) || // added in b
    a.slice(i + 1) === b.slice(i) || // removed in b
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) // swapped
  )
}

/** How well one typed word matches a list of words: 0 = not at all. */
function wordScore(q: string, list: string[]): number {
  let best = 0
  for (const w of list) {
    if (w === q) return 3
    if (w.startsWith(q)) best = Math.max(best, 2)
    else if (q.length >= 3 && w.includes(q)) best = Math.max(best, 1)
    // one typo, in the whole word or in the start of it ("comprss", "pasword", "aadar")
    else if (q.length >= 4 && w.length >= 3 && [-1, 0, 1].some((d) => nearlySame(q, w.slice(0, q.length + d))))
      best = Math.max(best, 0.5)
  }
  return best
}

/**
 * Tools that match every word typed, best first. Words in the name count most,
 * then the tag, then everyday keywords and the description. An empty query
 * returns every tool in its usual order.
 */
export function searchTools<T extends Searchable>(tools: T[], query: string): T[] {
  const qWords = words(query)
  if (!qWords.length) return tools
  const phrase = qWords.join(' ')
  const scored: { t: T; score: number; i: number }[] = []
  tools.forEach((t, i) => {
    const name = words(t.name)
    const tag = words(t.tag ?? '')
    const rest = words(`${t.desc} ${KEYWORDS[t.id] ?? ''} ${t.group ?? ''}`)
    let score = 0
    for (const q of qWords) {
      const s = Math.max(wordScore(q, name) * 3, wordScore(q, tag) * 2, wordScore(q, rest))
      if (!s) return // every word must match somewhere
      score += s
    }
    const fullName = norm(t.name)
    if (fullName === phrase) score += 20
    else if (fullName.startsWith(phrase)) score += 10
    else if (fullName.includes(phrase)) score += 6
    scored.push({ t, score, i })
  })
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.t)
}
