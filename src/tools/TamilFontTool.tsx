import { useEffect, useMemo, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { analyze, buildUnicodePdf, convertedText, type Analysis, type Choices } from '../lib/legacyPdf'
import type { Bytes } from '../lib/pdf'
import { openForRender, passwordProblem, type PDFDocumentProxy } from '../lib/render'
import { convertLegacy, detectEncoding, ENCODING_NAMES, type LegacyEncoding } from '../lib/tamilLegacy'
import baminiKeyboard from '../assets/help/bamini-keyboard.jpg'
import { LOCKED_MESSAGE } from '../lib/pdfCrypt'

type Tab = 'pdf' | 'text'
const ENCODINGS = Object.keys(ENCODING_NAMES) as LegacyEncoding[]

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export default function TamilFontTool({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('pdf')
  return (
    <ToolShell art={<ToolArt kind="tamilfont" label="Bamini letters turning into Unicode Tamil" />} title="Tamil Font Fix" subtitle="Old Bamini / TSCII text → proper Unicode Tamil you can copy & search" onBack={onBack}>
      <div className="segmented" role="tablist">
        <button role="tab" aria-selected={tab === 'pdf'} className={tab === 'pdf' ? 'on' : ''} onClick={() => setTab('pdf')}>
          PDF
        </button>
        <button role="tab" aria-selected={tab === 'text'} className={tab === 'text' ? 'on' : ''} onClick={() => setTab('text')}>
          Paste text
        </button>
      </div>
      {tab === 'pdf' ? <PdfFix /> : <TextFix />}
    </ToolShell>
  )
}

/* ------------------------------------------------------------- help */

/** Old-font text people meet often, shown with what it really says (converted live, so always right). */
const EXAMPLES = ['jkpo;', 'jkpo;ehL muR', 'nrd;id', 'gs;spf; fy;tpj; Jiw']

function BaminiHelp({ onTry }: { onTry?: (text: string) => void }) {
  return (
    <details className="help">
      <summary>What is Bamini? See the keyboard</summary>
      <p>
        Bamini is an old Tamil font. It does not store real Tamil letters: it shows Tamil shapes on top of English
        keys. So the text looks right on screen, but when you copy it, search it or open it on a phone without the
        font, you see English letters like <span className="mono">jkpo;</span> instead of <span className="tamil">தமிழ்</span>.
      </p>
      <p>The keyboard below shows which English key stands for which Tamil letter:</p>
      <div className="help-figure">
        <img
          src={baminiKeyboard}
          width={677}
          height={235}
          alt="Bamini Tamil keyboard. Each English key has a Tamil letter: j is த, k is ம, p is the ி vowel sign, o is ழ, the semicolon is the dot ் (pulli), h is ா, e is ந, L is டு, m is அ, u is ர, R is சு."
          loading="lazy"
        />
      </div>
      <p className="muted small">Swipe sideways to see the whole keyboard.</p>
      <p>
        For example, <span className="mono">j</span> + <span className="mono">k</span> + <span className="mono">p</span> + <span className="mono">o</span> + <span className="mono">;</span> is
        த + ம + ி + ழ + ் = <span className="tamil">தமிழ்</span>.
      </p>
      <ul className="help-examples">
        {EXAMPLES.map((e) => (
          <li key={e}>
            <span className="mono">{e}</span>
            <span aria-hidden="true">→</span>
            <span className="tamil">{convertLegacy(e, 'bamini')}</span>
            {onTry && (
              <button className="link" onClick={() => onTry(e)} aria-label={`Try ${e}`}>
                Try
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">
        You do not need to learn this: PDFMate converts it for you. If your text looks like the left side, it is Bamini
        (or TSCII, another old font). Paste it or choose the PDF and you get the right side.
      </p>
    </details>
  )
}

/* ------------------------------------------------------------------ PDF */

function PdfFix() {
  const [file, setFile] = useState<{ name: string; bytes: Bytes } | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [choices, setChoices] = useState<Choices>({})
  const [pageNum, setPageNum] = useState(1)
  const [result, setResult] = useState<{ bytes: Bytes; name: string; mime: string; note: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [progress, setProgress] = useState('')
  const task = useTask()

  useEffect(() => () => void doc?.loadingTask.destroy(), [doc])

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    setAnalysis(null)
    setResult(null)
    await task.run('Reading fonts…', async () => {
      const bytes = await readFile(f)
      let d: PDFDocumentProxy
      try {
        d = await openForRender(bytes, undefined, { fontNames: true })
      } catch (e) {
        if (passwordProblem(e)) throw new Error(LOCKED_MESSAGE)
        throw e
      }
      const a = await analyze(d, (m) => setProgress(` ${m}`))
      setFile({ name: f.name, bytes })
      setDoc(d)
      setAnalysis(a)
      setChoices(Object.fromEntries(a.fonts.map((ft) => [ft.id, ft.guess])))
      setPageNum(1)
    })
    setProgress('')
  }

  const pagesText = useMemo(() => (analysis ? convertedText(analysis, choices) : []), [analysis, choices])
  const legacyCount = analysis ? analysis.fonts.filter((f) => choices[f.id]).length : 0
  const allText = pagesText.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join('\n\n')

  function choose(id: string, enc: LegacyEncoding | null) {
    setChoices((c) => ({ ...c, [id]: enc }))
    setResult(null)
  }

  async function savePdf() {
    if (!file || !doc || !analysis) return
    await task.run('Building Unicode PDF…', async () => {
      setProgress('')
      const out = await buildUnicodePdf(file.bytes, doc, analysis, choices, (m) => setProgress(` ${m}`))
      setResult({
        bytes: out.bytes,
        name: outName(file.name, 'unicode'),
        mime: 'application/pdf',
        note: `${out.converted} lines converted${out.skipped ? `, ${out.skipped} rotated lines left as they were` : ''}`,
      })
    })
    setProgress('')
  }

  function saveText() {
    if (!file) return
    const base = file.name.replace(/\.pdf$/i, '')
    setResult({ bytes: new TextEncoder().encode(allText), name: `${base}-unicode.txt`, mime: 'text/plain', note: 'Unicode text' })
  }

  if (!file || !analysis || !doc) {
    return (
      <>
        <FilePicker label="Choose a PDF with old Tamil fonts" accept="application/pdf,.pdf" onFiles={pick} />
        <p className="hint">
          Old government orders, books and DTP files often use Bamini or TSCII fonts. Their text copies out as
          gibberish like “jkpo;”. This turns it into real Tamil: “தமிழ்”.
        </p>
        <BaminiHelp />
        <Status busy={task.busy && task.busy + progress} error={task.error} />
      </>
    )
  }

  return (
    <>
      <div className="file-bar">
        <strong className="ellipsis">{file.name}</strong>
        <button className="link" onClick={() => (setFile(null), setAnalysis(null), setDoc(null), setResult(null))}>
          Change
        </button>
      </div>

      <div className="panel">
        <span className="muted">Fonts in this PDF</span>
        {analysis.fonts.length === 0 && <p className="hint">No text found. This may be a scanned PDF: use “Scan to Text” to read it.</p>}
        <ul className="font-list">
          {analysis.fonts.map((f) => (
            <li key={f.id} className={choices[f.id] ? 'on' : ''}>
              <div className="row">
                <strong className="ellipsis grow">{f.name}</strong>
                <select value={choices[f.id] ?? ''} onChange={(e) => choose(f.id, (e.target.value || null) as LegacyEncoding | null)} aria-label={`Encoding for ${f.name}`}>
                  <option value="">Normal text (keep)</option>
                  {ENCODINGS.map((enc) => (
                    <option key={enc} value={enc}>
                      Convert: {ENCODING_NAMES[enc]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sample mono">{f.sample}</div>
              {choices[f.id] && <div className="sample tamil">→ {convertLegacy(f.sample, choices[f.id]!)}</div>}
              {f.guess && <span className="muted small">{f.byName ? 'Detected from the font name' : 'Detected from the text, please check the preview'}</span>}
            </li>
          ))}
        </ul>
        {legacyCount === 0 && analysis.fonts.length > 0 && (
          <p className="hint">No old Tamil fonts detected. If a font above shows gibberish, pick its type from the list.</p>
        )}
      </div>

      <div className="panel">
        <div className="row">
          <span className="muted grow">
            Converted text · page {pageNum} of {analysis.pages.length}
          </span>
          {analysis.pages.length > 1 && (
            <>
              <button className="icon-btn" disabled={pageNum <= 1} onClick={() => setPageNum((p) => p - 1)} aria-label="Previous page">
                ‹
              </button>
              <button className="icon-btn" disabled={pageNum >= analysis.pages.length} onClick={() => setPageNum((p) => p + 1)} aria-label="Next page">
                ›
              </button>
            </>
          )}
        </div>
        <div className="converted tamil">{pagesText[pageNum - 1] || <span className="muted">(no text on this page)</span>}</div>
      </div>

      <div className="row">
        <button className="btn secondary grow" disabled={!legacyCount} onClick={async () => setCopied(await copy(allText))}>
          {copied ? '✓ Copied' : 'Copy all text'}
        </button>
        <button className="btn secondary grow" disabled={!legacyCount} onClick={saveText}>
          Save .txt
        </button>
      </div>
      <button className="btn wide" disabled={!legacyCount || !!task.busy} onClick={savePdf}>
        Save as Unicode PDF
      </button>
      <p className="hint">
        The Unicode PDF looks the same, with the old-font text redrawn in Noto Sans Tamil so it can be copied and
        searched. Check the result: spacing can differ slightly from the old font.
      </p>

      <Status busy={task.busy && task.busy + progress} error={task.error} />
      {result && <ResultCard bytes={result.bytes} name={result.name} mime={result.mime} note={result.note} />}
    </>
  )
}

/* ---------------------------------------------------------- paste text */

function TextFix() {
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<'auto' | LegacyEncoding>('auto')
  const [copied, setCopied] = useState(false)
  const detected = mode === 'auto' ? detectEncoding(input) : null
  const enc = mode === 'auto' ? detected : mode
  const output = enc ? convertLegacy(input, enc) : ''

  return (
    <>
      <label className="field">
        <span className="muted">Paste old-font text (e.g. from a Bamini Word file)</span>
        <textarea rows={6} value={input} onChange={(e) => (setInput(e.target.value), setCopied(false))} placeholder="jkpo;ehL muR" />
      </label>
      <div className="row">
        <span className="muted">Font type</span>
        <select className="grow" value={mode} onChange={(e) => setMode(e.target.value as 'auto' | LegacyEncoding)}>
          <option value="auto">Auto-detect{mode === 'auto' && detected ? ` (${ENCODING_NAMES[detected]})` : ''}</option>
          {ENCODINGS.map((e) => (
            <option key={e} value={e}>
              {ENCODING_NAMES[e]}
            </option>
          ))}
        </select>
      </div>
      {input.trim() && !enc && <p className="hint">Couldn’t tell the font type. Choose Bamini or TSCII above.</p>}
      <label className="field">
        <span className="muted">Unicode Tamil</span>
        <textarea className="tamil" rows={6} readOnly value={output} placeholder="தமிழ்நாடு அரசு" />
      </label>
      <button className="btn wide" disabled={!output} onClick={async () => setCopied(await copy(output))}>
        {copied ? '✓ Copied' : 'Copy Unicode text'}
      </button>
      <BaminiHelp
        onTry={(t) => {
          setInput(t)
          setMode('auto')
          setCopied(false)
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      />
    </>
  )
}
