import { useEffect, useRef, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { buildSearchablePdf, ocrPdfPage, OCR_LANGS, pageTextLength, stopOcr, type OcrLang, type PdfPageOcr } from '../lib/ocr'
import { joinPagesText } from '../lib/ocrLayer'
import { imagesToPdf, type Bytes } from '../lib/pdf'
import { PDFDocument } from 'pdf-lib'
import { openForRender, passwordProblem, prepareImage, type PDFDocumentProxy } from '../lib/render'
import { LOCKED_MESSAGE } from '../lib/pdfCrypt'

const LOW_CONFIDENCE = 70

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export default function OcrTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<{ name: string; bytes: Bytes } | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [textChars, setTextChars] = useState<number[]>([]) // per page: real text already there
  const [lang, setLang] = useState<OcrLang>('tam+eng')
  const [readAll, setReadAll] = useState(false)
  const [pages, setPages] = useState<Map<number, PdfPageOcr>>(new Map())
  const [pageNum, setPageNum] = useState(1)
  const [result, setResult] = useState<{ bytes: Bytes; name: string; mime: string; note: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [progress, setProgress] = useState('')
  const stop = useRef(false)
  const task = useTask()

  useEffect(() => () => void stopOcr(), [])
  useEffect(() => () => void doc?.loadingTask.destroy(), [doc])

  function reset() {
    setFile(null)
    setDoc(null)
    setPages(new Map())
    setResult(null)
    setTextChars([])
    setPageNum(1)
  }

  async function pick(files: File[]) {
    reset()
    await task.run('Opening…', async () => {
      let bytes: Bytes
      let name: string
      if (files.length === 1 && isPdf(files[0])) {
        bytes = await readFile(files[0])
        name = files[0].name
        try {
          await PDFDocument.load(bytes, { updateMetadata: false })
        } catch (e) {
          if (e instanceof Error && /encrypt/i.test(e.message)) throw new Error(LOCKED_MESSAGE)
          throw new Error('Could not open this PDF. It may be damaged.')
        }
      } else {
        const images = files.filter((f) => f.type.startsWith('image/'))
        if (!images.length) throw new Error('Choose one PDF, or one or more photos.')
        const prepared = []
        for (const [i, f] of images.entries()) {
          setProgress(images.length > 1 ? ` photo ${i + 1} of ${images.length}` : '')
          prepared.push(await prepareImage(f, 3000)) // keep detail: small text needs pixels
        }
        bytes = await imagesToPdf(prepared, 'a4')
        name = images[0].name.replace(/\.[^.]+$/, '') + '.pdf'
      }
      let d: PDFDocumentProxy
      try {
        d = await openForRender(bytes)
      } catch (e) {
        if (passwordProblem(e)) throw new Error(LOCKED_MESSAGE)
        throw e
      }
      const chars: number[] = []
      for (let n = 1; n <= d.numPages; n++) chars.push(await pageTextLength(d, n))
      setFile({ name, bytes })
      setDoc(d)
      setTextChars(chars)
    })
    setProgress('')
  }

  const hasText = textChars.map((c) => c >= 40)
  const withText = hasText.filter(Boolean).length
  const todo = textChars.map((_, i) => i + 1).filter((n) => readAll || !hasText[n - 1])
  const done = [...pages.keys()].sort((a, b) => a - b)
  const allText = joinPagesText(done.map((n) => ({ page: n, text: pages.get(n)!.ocr.text })))
  const current = pages.get(done[pageNum - 1])

  async function read() {
    if (!doc || !file) return
    stop.current = false
    setResult(null)
    setCopied(false)
    const out = new Map<number, PdfPageOcr>()
    await task.run('Reading…', async () => {
      for (const [i, n] of todo.entries()) {
        if (stop.current) break
        const label = todo.length > 1 ? ` page ${i + 1} of ${todo.length}` : ''
        setProgress(label)
        const r = await ocrPdfPage(doc, n, lang, (m) =>
          setProgress(`${label}${label ? ' · ' : ' '}${m.status}${m.status === 'Reading text' ? ` ${Math.round(m.progress * 100)}%` : '…'}`),
        )
        out.set(n, r)
        setPages(new Map(out))
      }
      if (!out.size) return
      setProgress(' making the PDF searchable')
      const sp = await buildSearchablePdf(file.bytes, out)
      const stopped = stop.current && out.size < todo.length
      setResult({
        bytes: sp.bytes,
        name: outName(file.name, 'searchable'),
        mime: 'application/pdf',
        note: `${sp.words} words searchable${stopped ? ` (stopped after ${out.size} of ${todo.length} pages)` : ''}`,
      })
    })
    setProgress('')
    setPageNum(1)
  }

  function saveText() {
    if (!file) return
    setResult({ bytes: new TextEncoder().encode(allText), name: file.name.replace(/\.pdf$/i, '') + '-text.txt', mime: 'text/plain', note: 'Unicode text' })
  }

  return (
    <ToolShell art={<ToolArt kind="ocr" label="A scan being read into text" />} title="Scan to Text" subtitle="Read Tamil & English from scans and photos. Works offline." onBack={onBack}>
      {!file || !doc ? (
        <>
          <FilePicker label="Choose scanned PDF or photos" accept="application/pdf,.pdf,image/*" multiple onFiles={pick} />
          <p className="hint">
            Copy the text from a photo of a certificate, notice or book page, or make a scanned PDF searchable. Nothing is
            uploaded: the Tamil and English reader runs on this phone.
          </p>
        </>
      ) : (
        <>
          <div className="file-bar">
            <strong className="ellipsis">{file.name}</strong>
            <button className="link" onClick={reset} disabled={!!task.busy}>
              Change
            </button>
          </div>

          <div className="panel">
            <span className="muted">Language in the document</span>
            <div className="segmented" role="radiogroup" aria-label="Language">
              {OCR_LANGS.map((l) => (
                <button key={l.id} className={lang === l.id ? 'on' : ''} aria-pressed={lang === l.id} onClick={() => setLang(l.id)} disabled={!!task.busy}>
                  {l.label}
                </button>
              ))}
            </div>
            <span className="muted small">
              {doc.numPages} page{doc.numPages > 1 ? 's' : ''}
              {withText > 0 && ` · ${withText} already ha${withText > 1 ? 've' : 's'} text`}
            </span>
            {withText > 0 && (
              <label className="check">
                <input type="checkbox" checked={readAll} onChange={(e) => setReadAll(e.target.checked)} disabled={!!task.busy} />
                Read those pages too (only if their text copies out wrong)
              </label>
            )}
          </div>

          {task.busy ? (
            <button className="btn secondary wide" onClick={() => (stop.current = true)}>
              Stop after this page
            </button>
          ) : (
            <button className="btn wide" disabled={todo.length === 0} onClick={read}>
              {todo.length === 0 ? 'All pages already have text' : `Read text (${todo.length} page${todo.length > 1 ? 's' : ''})`}
            </button>
          )}

          {current && (
            <>
              <div className="panel">
                <div className="row">
                  <span className="muted grow">
                    Page {done[pageNum - 1]} · {current.ocr.confidence}% sure
                  </span>
                  {done.length > 1 && (
                    <>
                      <button className="icon-btn" disabled={pageNum <= 1} onClick={() => setPageNum((p) => p - 1)} aria-label="Previous page">
                        ‹
                      </button>
                      <button className="icon-btn" disabled={pageNum >= done.length} onClick={() => setPageNum((p) => p + 1)} aria-label="Next page">
                        ›
                      </button>
                    </>
                  )}
                </div>
                <div className="converted tamil">{current.ocr.text || <span className="muted">(no text found on this page)</span>}</div>
                {current.ocr.text && current.ocr.confidence < LOW_CONFIDENCE && (
                  <p className="hint">Some words may be wrong: the photo may be blurry, dark or tilted. A sharper, straight photo reads better.</p>
                )}
              </div>
              <div className="row">
                <button className="btn secondary grow" disabled={!allText} onClick={async () => setCopied(await copy(allText))}>
                  {copied ? '✓ Copied' : 'Copy all text'}
                </button>
                <button className="btn secondary grow" disabled={!allText || !!task.busy} onClick={saveText}>
                  Save .txt
                </button>
              </div>
            </>
          )}
        </>
      )}

      <Status busy={task.busy && task.busy + progress} error={task.error} />
      {result && <ResultCard bytes={result.bytes} name={result.name} mime={result.mime} note={result.note} />}
      {result?.mime === 'application/pdf' && (
        <p className="hint">The PDF looks exactly the same, but now you can search it, select text and copy it.</p>
      )}
    </ToolShell>
  )
}
