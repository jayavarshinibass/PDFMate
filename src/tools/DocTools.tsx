import { useState } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, usePageThumbs, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { formatBytes, needsTamilFont, type Bytes } from '../lib/pdf'
import { cleanPdf, fillForm, inspectPdf, readForm, type FormField, type HiddenDetails } from '../lib/pageTools'
import { loadTamilFonts } from '../lib/render'

type PdfFile = { name: string; bytes: Bytes }

function FileBar({ file, onChange }: { file: PdfFile; onChange: () => void }) {
  return (
    <div className="file-bar">
      <strong className="ellipsis">{file.name}</strong>
      <span className="muted">{formatBytes(file.bytes.length)}</span>
      <button className="link" onClick={onChange}>
        Change
      </button>
    </div>
  )
}

/* ---------------------------------------------------------- Hidden details */

function nothingHidden(d: HiddenDetails, comments: boolean) {
  return !d.info.length && !d.xmp && !d.attachments && !d.scripts && (!comments || !d.comments)
}

export function CleanTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<PdfFile | null>(null)
  const [found, setFound] = useState<HiddenDetails | null>(null)
  const [comments, setComments] = useState(false)
  const [result, setResult] = useState<{ bytes: Bytes; after: HiddenDetails } | null>(null)
  const task = useTask()

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    setResult(null)
    setFound(null)
    await task.run('Looking inside…', async () => {
      const bytes = await readFile(f)
      const d = await inspectPdf(bytes)
      setFile({ name: f.name, bytes })
      setFound(d)
    })
  }

  async function run() {
    if (!file) return
    await task.run('Removing…', async () => {
      const bytes = await cleanPdf(file.bytes, { comments })
      setResult({ bytes, after: await inspectPdf(bytes) })
    })
  }

  const extras = found
    ? [
        found.xmp && 'Hidden XMP details (often the same author and software, again)',
        found.attachments > 0 && `${found.attachments} attached file${found.attachments === 1 ? '' : 's'} inside the PDF`,
        found.scripts && 'Scripts that run when the PDF opens',
        found.comments > 0 && `${found.comments} comment${found.comments === 1 ? '' : 's'} or highlight${found.comments === 1 ? '' : 's'}`,
      ].filter((x): x is string => !!x)
    : []

  return (
    <ToolShell
      art={<ToolArt kind="clean" label="Author, software and date tags being wiped off a PDF" />}
      title="Remove hidden details"
      subtitle="See and remove the author name, software, dates and other details saved inside a PDF"
      onBack={onBack}
    >
      {!file || !found ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <FileBar file={file} onChange={() => (setFile(null), setFound(null), setResult(null))} />
          {nothingHidden(found, true) ? (
            <p className="ok-text">✓ Nothing hidden found. This PDF has no author, software or date details.</p>
          ) : (
            <div className="panel">
              <strong>Found inside this PDF</strong>
              {found.info.length > 0 && (
                <dl className="meta-list">
                  {found.info.map((r) => (
                    <div key={r.label}>
                      <dt>{r.label}</dt>
                      <dd className={needsTamilFont(r.value) ? 'tamil' : ''}>{r.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {extras.length > 0 && (
                <ul className="meta-extra">
                  {extras.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              )}
              {found.comments > 0 && (
                <label className="check">
                  <input type="checkbox" checked={comments} onChange={(e) => (setComments(e.target.checked), setResult(null))} />
                  Also remove comments and highlights
                </label>
              )}
              <p className="hint">The pages themselves stay exactly the same. Form boxes and links are kept.</p>
            </div>
          )}
          {!nothingHidden(found, true) && (
            <button className="btn wide" disabled={!!task.busy} onClick={run}>
              Remove hidden details
            </button>
          )}
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {file && result && (
        <ResultCard
          bytes={result.bytes}
          name={outName(file.name, 'clean')}
          note={
            nothingHidden(result.after, comments) ? (
              <span className="ok-text">✓ no hidden details left</span>
            ) : (
              <span className="error-text">some details could not be removed</span>
            )
          }
        />
      )}
    </ToolShell>
  )
}

/* -------------------------------------------------------------------- Forms */

type Values = Record<string, string | boolean>

function FieldInput({ f, value, onChange }: { f: FormField; value: string | boolean; onChange: (v: string | boolean) => void }) {
  const id = `ff-${f.name}`
  if (f.kind === 'checkbox')
    return (
      <label className="check ff-row" htmlFor={id}>
        <input id={id} type="checkbox" checked={value === true} disabled={f.readOnly} onChange={(e) => onChange(e.target.checked)} />
        {f.label}
      </label>
    )
  if (f.kind === 'radio')
    return (
      <fieldset className="ff-row ff-radio" id={id}>
        <legend className="muted">{f.label}</legend>
        <div className="chips">
          {f.options!.map((o) => (
            <button key={o} type="button" role="radio" aria-checked={value === o} className={`chip ${value === o ? 'on' : ''}`} disabled={f.readOnly} onClick={() => onChange(value === o ? '' : o)}>
              {o}
            </button>
          ))}
        </div>
      </fieldset>
    )
  return (
    <label className="field ff-row" htmlFor={id}>
      <span className="muted">{f.label}</span>
      {f.kind === 'dropdown' || f.kind === 'list' ? (
        <select id={id} value={String(value)} disabled={f.readOnly} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {f.options!.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : f.multiline ? (
        <textarea id={id} rows={3} value={String(value)} readOnly={f.readOnly} maxLength={f.maxLength} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} value={String(value)} readOnly={f.readOnly} maxLength={f.maxLength} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  )
}

export function FormTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<PdfFile | null>(null)
  const [form, setForm] = useState<Awaited<ReturnType<typeof readForm>> | null>(null)
  const [values, setValues] = useState<Values>({})
  const [flatten, setFlatten] = useState(false)
  const [result, setResult] = useState<Bytes | null>(null)
  const [focus, setFocus] = useState('')
  const task = useTask()
  const { thumbs } = usePageThumbs(form?.fields.length ? (file?.bytes ?? null) : null, 640)

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    setResult(null)
    setForm(null)
    await task.run('Finding the boxes…', async () => {
      const bytes = await readFile(f)
      const r = await readForm(bytes)
      setFile({ name: f.name, bytes })
      setForm(r)
      setValues(Object.fromEntries(r.fields.map((x) => [x.name, x.value])))
    })
  }

  const set = (name: string) => (v: string | boolean) => {
    setValues((s) => ({ ...s, [name]: v }))
    setResult(null)
  }
  const jump = (name: string) => {
    setFocus(name)
    const el = document.getElementById(`ff-${name}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    ;(el?.matches('input,select,textarea') ? el : el?.querySelector('button'))?.focus({ preventScroll: true })
  }
  const usesTamil = !!form?.fields.some((f) => f.kind === 'text' && needsTamilFont(String(values[f.name] ?? '')))

  async function run() {
    if (!file || !form) return
    await task.run('Filling the form…', async () => {
      const extra = usesTamil ? await loadTamilFonts() : {}
      setResult(await fillForm(file.bytes, values, { flatten }, extra))
    })
  }

  const pagesWithFields = form ? [...new Set(form.fields.flatMap((f) => f.boxes.map((b) => b.page)))].sort((a, b) => a - b) : []

  return (
    <ToolShell
      art={<ToolArt kind="form" label="Boxes on a form being filled in and ticked" />}
      title="Fill PDF form"
      subtitle="Type into the boxes of an application form and tick the checkboxes, right on your phone"
      onBack={onBack}
    >
      {!file || !form ? (
        <FilePicker label="Choose a PDF form" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <FileBar file={file} onChange={() => (setFile(null), setForm(null), setResult(null))} />
          {form.hadXfa && (
            <p className="hint">
              ⚠ This form was made with Adobe LiveCycle (XFA). We fill its normal boxes; a few government forms only show
              their answers in Adobe Reader.
            </p>
          )}
          {!form.fields.length ? (
            <div className="panel">
              <strong>This PDF has no boxes to fill</strong>
              <p className="hint">
                It's a printed form without fillable fields. Open it in <b>Edit &amp; Sign</b> and use “Add text” to type
                on it anywhere.
              </p>
            </div>
          ) : (
            <div className="ff-layout">
              <div className="ff-pages">
                {pagesWithFields.map((p) => (
                  <div className="ff-page" key={p} style={{ aspectRatio: `${form.pageSizes[p].w} / ${form.pageSizes[p].h}` }}>
                    {thumbs[p] && <img src={thumbs[p]} alt={`Page ${p + 1}`} />}
                    {form.fields.flatMap((f) =>
                      f.boxes
                        .filter((b) => b.page === p)
                        .map((b, i) => {
                          const sz = form.pageSizes[p]
                          const filled = values[f.name] !== '' && values[f.name] !== false
                          return (
                            <button
                              key={`${f.name}-${i}`}
                              type="button"
                              className={`ff-box ${filled ? 'filled' : ''} ${focus === f.name ? 'on' : ''}`}
                              style={{ left: `${(b.x / sz.w) * 100}%`, top: `${(b.y / sz.h) * 100}%`, width: `${(b.w / sz.w) * 100}%`, height: `${(b.h / sz.h) * 100}%` }}
                              onClick={() => jump(f.name)}
                              aria-label={`Go to ${f.label}`}
                              tabIndex={-1}
                            />
                          )
                        }),
                    )}
                    <span className="ff-pno">Page {p + 1}</span>
                  </div>
                ))}
              </div>
              <div className="panel ff-fields" onFocus={(e) => setFocus(e.target.id.replace(/^ff-/, ''))}>
                <strong>
                  {form.fields.length} box{form.fields.length === 1 ? '' : 'es'} to fill
                </strong>
                {form.fields.map((f) => (
                  <FieldInput key={f.name} f={f} value={values[f.name] ?? ''} onChange={set(f.name)} />
                ))}
              </div>
            </div>
          )}
          {form.fields.length > 0 && (
            <>
              {usesTamil && (
                <p className="hint">Tamil answers are printed onto the page in a Tamil font, so those boxes can't be changed later.</p>
              )}
              <label className="check">
                <input type="checkbox" checked={flatten} onChange={(e) => (setFlatten(e.target.checked), setResult(null))} />
                Lock the answers (the boxes become normal text that can't be changed)
              </label>
              <button className="btn wide" disabled={!!task.busy} onClick={run}>
                Save filled form
              </button>
            </>
          )}
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {file && result && <ResultCard bytes={result} name={outName(file.name, 'filled')} />}
    </ToolShell>
  )
}
