import { useEffect, useRef, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, readFile } from '../lib/files'
import { OCR_LANGS, type OcrLang } from '../lib/ocr'
import type { FromPdf, Output, PdfInfo, ToPdf } from '../lib/convert'
import { CAD_FORMAT_GROUPS, CAD_SCALES, CAD_UNITS, DEFAULT_CAD_VERSION, cadVersion, type CadUnit } from '../lib/cad'

export type ConvertMode = { from: FromPdf } | { to: ToPdf }

// The converters are big (Office readers, layout engine); load them only when a convert tool opens.
const loadConvert = () => import('../lib/convert')

const FROM_TEXT: Record<FromPdf, { title: string; subtitle: string; button: string; hint: string }> = {
  word: {
    title: 'PDF to Word',
    subtitle: 'Turn a PDF into an editable Word file. Scanned pages are read in Tamil and English.',
    button: 'Convert to Word',
    hint: 'You get editable paragraphs, headings and bullet lists. Pictures and exact page design are not copied, so check the layout in Word.',
  },
  excel: {
    title: 'PDF to Excel',
    subtitle: 'Pull tables and lists from a PDF into an Excel sheet, one sheet per page.',
    button: 'Convert to Excel',
    hint: 'Columns are found from where the text sits. Numbers like 1,25,000.50 become real numbers you can add up; roll numbers like 00123 stay as text.',
  },
  ppt: {
    title: 'PDF to PowerPoint',
    subtitle: 'Make a slide from every page, ready to present.',
    button: 'Convert to PowerPoint',
    hint: 'Each page becomes a picture on its own slide, so it looks exactly like the PDF. The text on the slides cannot be edited.',
  },
  jpg: {
    title: 'PDF to JPG',
    subtitle: 'Save every page as a picture to share on WhatsApp or upload to a form.',
    button: 'Convert to pictures',
    hint: 'One page gives one picture. Several pages come in a single .zip file.',
  },
  cad: {
    title: 'PDF to AutoCAD',
    subtitle: 'Turn a drawing PDF into an AutoCAD file you can edit, for any AutoCAD from 2000 to today.',
    button: 'Convert to AutoCAD',
    hint: 'Lines, curves, circles and text become real AutoCAD objects you can select, measure and edit. You get a .dxf drawing, which AutoCAD opens directly (File › Open, choose DXF) and can save as .dwg. Works on PDFs saved from CAD or drawing apps; scanned drawings are pictures and have no lines inside.',
  },
  text: {
    title: 'PDF to Text',
    subtitle: 'Copy all the text out of a PDF as a plain .txt file. Tamil stays Unicode.',
    button: 'Get the text',
    hint: 'Good for copying a notice or form into a message, or for searching. Layout and pictures are left out.',
  },
}

const TO_PDF_ACCEPT: Record<ToPdf, string> = {
  // the old binary formats are let in so the tool can explain how to convert them
  word: '.docx,.doc,.odt,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  excel: '.xlsx,.csv,.xls,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv',
  ppt: '.pptx,.ppt,.odp,application/vnd.openxmlformats-officedocument.presentationml.presentation',
  text: '.txt,.text,.md,.log,.csv,text/plain',
}

const TO_TEXT: Record<ToPdf, { title: string; subtitle: string; label: string; drop: string; hint: string }> = {
  word: {
    title: 'Word to PDF',
    subtitle: 'Turn .docx documents into a PDF. Tamil text stays sharp.',
    label: 'Choose Word file',
    drop: 'a .docx file',
    hint: 'Headings, lists, tables, pictures and Tamil are kept. Headers, footers, footnotes and charts are not shown yet.',
  },
  excel: {
    title: 'Excel to PDF',
    subtitle: 'Print .xlsx or .csv sheets to a neat PDF that fits the page width.',
    label: 'Choose Excel or CSV file',
    drop: 'an .xlsx or .csv file',
    hint: 'Each sheet starts on a new page. Wide sheets turn sideways and shrink to fit. Charts and pictures are not shown.',
  },
  ppt: {
    title: 'PowerPoint to PDF',
    subtitle: 'Turn .pptx slides into a PDF to share or print.',
    label: 'Choose PowerPoint file',
    drop: 'a .pptx file',
    hint: 'Text, shapes, pictures and tables are drawn. Charts, SmartArt, video and animations are not shown.',
  },
  text: {
    title: 'Text to PDF',
    subtitle: 'Turn a .txt file into a clean A4 PDF. Tamil works too.',
    label: 'Choose text file',
    drop: 'a .txt file',
    hint: 'Old Windows text files are read correctly too.',
  },
}

const DPI = [
  { id: 150, label: 'Normal' },
  { id: 300, label: 'Sharp' },
] as const

export default function ConvertTool({ mode, onBack }: { mode: ConvertMode; onBack: () => void }) {
  return 'from' in mode ? <FromPdfTool target={mode.from} onBack={onBack} /> : <ToPdfTool kind={mode.to} onBack={onBack} />
}

// ------------------------------------------------------------------ PDF -> X

function FromPdfTool({ target, onBack }: { target: FromPdf; onBack: () => void }) {
  const text = FROM_TEXT[target]
  const [file, setFile] = useState<{ name: string } | null>(null)
  const [info, setInfo] = useState<PdfInfo | null>(null)
  const [ocr, setOcr] = useState(true)
  const [lang, setLang] = useState<OcrLang>('tam+eng')
  const [imageType, setImageType] = useState<'jpg' | 'png'>('jpg')
  const [dpi, setDpi] = useState<number>(150)
  const [cadId, setCadId] = useState(DEFAULT_CAD_VERSION)
  const [cadUnit, setCadUnit] = useState<CadUnit>('mm')
  const [cadScale, setCadScale] = useState(1)
  const [result, setResult] = useState<Output | null>(null)
  const [progress, setProgress] = useState('')
  const stop = useRef(false)
  const task = useTask()

  useEffect(() => () => void info?.doc.loadingTask.destroy(), [info])
  useEffect(
    () => () => {
      stop.current = true
      void loadConvert().then((c) => c.stopReading())
    },
    [],
  )

  function reset() {
    setFile(null)
    setInfo(null)
    setResult(null)
  }

  async function pick(files: File[]) {
    const f = files[0]
    if (!f) return
    reset()
    await task.run('Opening…', async () => {
      if (!isPdf(f)) throw new Error('Choose a PDF file.')
      const { openPdf } = await loadConvert()
      const i = await openPdf(await readFile(f))
      setFile({ name: f.name })
      setInfo(i)
    })
  }

  const usesText = target === 'word' || target === 'excel' || target === 'text'
  const scanned = info?.scanned.length ?? 0
  const allScanned = !!info && scanned === info.pages

  async function convert() {
    if (!info || !file) return
    stop.current = false
    setResult(null)
    await task.run('Converting…', async () => {
      const { convertFromPdf } = await loadConvert()
      const out = await convertFromPdf(target, info, file.name, { ocr, lang, imageType, dpi, cadVersion: cadId, cadUnit, cadScale }, (m) => setProgress(m), () => stop.current)
      setResult(out)
    })
    setProgress('')
  }

  async function stopNow() {
    stop.current = true
    const { stopReading } = await loadConvert()
    await stopReading()
  }

  return (
    <ToolShell art={<ToolArt kind={{ from: 'pdf', to: target }} label={text.title} />} title={text.title} subtitle={text.subtitle} onBack={onBack}>
      {!file || !info ? (
        <>
          <FilePicker label="Choose PDF file" accept="application/pdf,.pdf" onFiles={pick} />
          <p className="hint">{text.hint}</p>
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
            <span className="muted small">
              {info.pages} page{info.pages > 1 ? 's' : ''}
              {usesText && scanned > 0 && (allScanned ? ' · scanned, no text inside' : ` · ${scanned} scanned`)}
            </span>

            {usesText && scanned > 0 && (
              <>
                <label className="check">
                  <input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} disabled={!!task.busy} />
                  Read scanned pages (Tamil &amp; English, takes longer)
                </label>
                {ocr && (
                  <div className="segmented" role="radiogroup" aria-label="Language in the scan">
                    {OCR_LANGS.map((l) => (
                      <button key={l.id} className={lang === l.id ? 'on' : ''} aria-pressed={lang === l.id} onClick={() => setLang(l.id)} disabled={!!task.busy}>
                        {l.label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {target === 'cad' && (
              <>
                <label className="field">
                  <span className="muted">AutoCAD version</span>
                  <select value={cadId} onChange={(e) => (setCadId(e.target.value), setResult(null))} disabled={!!task.busy}>
                    {CAD_FORMAT_GROUPS.map((g) => (
                      <optgroup key={g.code} label={g.title}>
                        {g.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <span className="muted small">
                  Saved in the {cadVersion(cadId).format} ({cadVersion(cadId).code}). It opens in AutoCAD {cadId} and every newer version.
                </span>
                <span className="muted">Units</span>
                <div className="segmented" role="radiogroup" aria-label="Units">
                  {CAD_UNITS.map((u) => (
                    <button key={u.id} className={cadUnit === u.id ? 'on' : ''} aria-pressed={cadUnit === u.id} onClick={() => (setCadUnit(u.id), setResult(null))} disabled={!!task.busy}>
                      {u.label}
                    </button>
                  ))}
                </div>
                <label className="field">
                  <span className="muted">Drawing scale</span>
                  <select value={cadScale} onChange={(e) => (setCadScale(Number(e.target.value)), setResult(null))} disabled={!!task.busy}>
                    {CAD_SCALES.map((s) => (
                      <option key={s} value={s}>
                        1 : {s}
                        {s === 1 ? ' (size on paper)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {cadUnit !== 'pt' && (
                  <span className="muted small">
                    {cadScale === 1
                      ? 'Sizes are as printed on the paper.'
                      : `Sizes are multiplied by ${cadScale}, so a 10 mm line on paper becomes ${10 * cadScale} mm, the real size for a 1:${cadScale} plan.`}
                  </span>
                )}
              </>
            )}

            {target === 'jpg' && (
              <>
                <span className="muted">Picture type</span>
                <div className="segmented" role="radiogroup" aria-label="Picture type">
                  {(['jpg', 'png'] as const).map((t) => (
                    <button key={t} className={imageType === t ? 'on' : ''} aria-pressed={imageType === t} onClick={() => setImageType(t)} disabled={!!task.busy}>
                      {t === 'jpg' ? 'JPG (smaller)' : 'PNG (exact)'}
                    </button>
                  ))}
                </div>
                <span className="muted">Quality</span>
                <div className="segmented" role="radiogroup" aria-label="Quality">
                  {DPI.map((d) => (
                    <button key={d.id} className={dpi === d.id ? 'on' : ''} aria-pressed={dpi === d.id} onClick={() => setDpi(d.id)} disabled={!!task.busy}>
                      {d.label} · {d.id} dpi
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {task.busy ? (
            <button className="btn secondary wide" onClick={stopNow}>
              Stop
            </button>
          ) : (
            <button className="btn wide" onClick={convert}>
              {text.button}
            </button>
          )}
        </>
      )}

      <Status busy={task.busy && task.busy + progress} error={task.error} />
      {result && <ResultCard bytes={result.bytes} name={result.name} mime={result.mime} note={result.note} />}
      {result && <p className="hint">{text.hint}</p>}
    </ToolShell>
  )
}

// ------------------------------------------------------------------ X -> PDF

function ToPdfTool({ kind, onBack }: { kind: ToPdf; onBack: () => void }) {
  const text = TO_TEXT[kind]
  const [file, setFile] = useState<{ name: string } | null>(null)
  const [result, setResult] = useState<Output | null>(null)
  const [progress, setProgress] = useState('')
  const task = useTask()

  async function pick(files: File[]) {
    const f = files[0]
    if (!f) return
    setFile({ name: f.name })
    setResult(null)
    await task.run('Converting…', async () => {
      const { convertToPdf } = await loadConvert()
      setResult(await convertToPdf(kind, f, (m) => setProgress(m)))
    })
    setProgress('')
  }

  return (
    <ToolShell art={<ToolArt kind={{ from: kind, to: 'pdf' }} label={text.title} />} title={text.title} subtitle={text.subtitle} onBack={onBack}>
      {!file ? (
        <>
          <FilePicker label={text.label} accept={TO_PDF_ACCEPT[kind]} what={text.drop} onFiles={pick} />
          <p className="hint">{text.hint}</p>
        </>
      ) : (
        <>
          <div className="file-bar">
            <strong className="ellipsis">{file.name}</strong>
            <button
              className="link"
              onClick={() => {
                setFile(null)
                setResult(null)
                task.setError('')
              }}
              disabled={!!task.busy}
            >
              Change
            </button>
          </div>
        </>
      )}
      <Status busy={task.busy && task.busy + progress} error={task.error} />
      {result && <ResultCard bytes={result.bytes} name={result.name} mime={result.mime} note={result.note} />}
      {result && <p className="hint">{text.hint}</p>}
    </ToolShell>
  )
}
