import { useEffect, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { formatBytes, type Bytes } from '../lib/pdf'
import {
  COMPRESS_LEVELS,
  compressPdf,
  compressPdfToTarget,
  imageToTarget,
  type CompressLevel,
  type TargetResult,
} from '../lib/render'
import { formatLimit, IMAGE_PRESETS, KB, parseSize, PDF_PRESETS, READABLE_SCALE } from '../lib/target'

type Tab = 'pdf' | 'image'

export default function CompressTool({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('pdf')
  return (
    <ToolShell art={<ToolArt kind="compress" label="A PDF being squeezed to a smaller size" />} title="Compress" subtitle="Fit exam & job portal size limits, or just make files smaller" onBack={onBack}>
      <div className="segmented" role="tablist">
        <button role="tab" aria-selected={tab === 'pdf'} className={tab === 'pdf' ? 'on' : ''} onClick={() => setTab('pdf')}>
          PDF
        </button>
        <button role="tab" aria-selected={tab === 'image'} className={tab === 'image' ? 'on' : ''} onClick={() => setTab('image')}>
          Photo / Signature
        </button>
      </div>
      {tab === 'pdf' ? <PdfCompress /> : <ImageCompress />}
    </ToolShell>
  )
}

/* ------------------------------------------------------------------ PDF */

function PdfCompress() {
  const [file, setFile] = useState<{ name: string; bytes: Bytes } | null>(null)
  const [mode, setMode] = useState<'target' | 'level'>('target')
  const [limitText, setLimitText] = useState('200')
  const [unit, setUnit] = useState<'KB' | 'MB'>('KB')
  const [grayscale, setGrayscale] = useState(false)
  const [level, setLevel] = useState<CompressLevel>('medium')
  const [result, setResult] = useState<(TargetResult & { limit?: number }) | null>(null)
  const [progress, setProgress] = useState('')
  const task = useTask()

  const limit = parseSize(`${limitText} ${unit}`)

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    setResult(null)
    setFile({ name: f.name, bytes: await readFile(f) })
  }

  function choosePreset(bytes: number) {
    const mb = bytes >= 1000 * KB
    setUnit(mb ? 'MB' : 'KB')
    setLimitText(String(mb ? bytes / (1000 * KB) : bytes / KB))
    setResult(null)
  }

  async function run() {
    if (!file) return
    await task.run('Compressing…', async () => {
      setProgress('')
      if (mode === 'level') {
        const out = await compressPdf(file.bytes, level, (d, t) => setProgress(` page ${d} of ${t}`))
        setResult({ bytes: out, fits: true })
      } else {
        if (!limit) throw new Error('Enter a size limit, e.g. 200 KB.')
        const out = await compressPdfToTarget(file.bytes, limit, { grayscale }, (m) => setProgress(` ${m}`))
        setResult({ ...out, limit })
      }
    })
  }

  const saved = file && result ? Math.round((1 - result.bytes.length / file.bytes.length) * 100) : 0

  if (!file) return <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />

  return (
    <>
      <div className="file-bar">
        <strong className="ellipsis">{file.name}</strong>
        <span className="muted">{formatBytes(file.bytes.length)}</span>
        <button className="link" onClick={() => setFile(null)}>
          Change
        </button>
      </div>

      <div className="options">
        <label className={`option ${mode === 'target' ? 'on' : ''}`}>
          <input type="radio" name="mode" checked={mode === 'target'} onChange={() => (setMode('target'), setResult(null))} />
          <span>
            Fit under a size limit <span className="tag">Exam portals</span>
          </span>
        </label>
        <label className={`option ${mode === 'level' ? 'on' : ''}`}>
          <input type="radio" name="mode" checked={mode === 'level'} onChange={() => (setMode('level'), setResult(null))} />
          Choose quality level
        </label>
      </div>

      {mode === 'target' ? (
        <div className="panel">
          <div className="chips">
            {PDF_PRESETS.map((b) => (
              <button key={b} className={`chip ${limit === b ? 'on' : ''}`} onClick={() => choosePreset(b)}>
                {formatLimit(b)}
              </button>
            ))}
          </div>
          <div className="row end">
            <label className="grow field">
              <span className="muted">Maximum size</span>
              <input
                inputMode="decimal"
                value={limitText}
                onChange={(e) => (setLimitText(e.target.value), setResult(null))}
                aria-invalid={!limit}
              />
            </label>
            <select value={unit} onChange={(e) => (setUnit(e.target.value as 'KB' | 'MB'), setResult(null))} aria-label="Unit">
              <option>KB</option>
              <option>MB</option>
            </select>
          </div>
          <label className="check">
            <input type="checkbox" checked={grayscale} onChange={(e) => (setGrayscale(e.target.checked), setResult(null))} />
            Black &amp; white (smaller, good for certificates and mark sheets)
          </label>
          {limit && file.bytes.length <= limit && !grayscale && (
            <p className="ok-text">✓ This file is already under {formatLimit(limit)}. You can upload it as it is.</p>
          )}
        </div>
      ) : (
        <div className="options">
          {(Object.keys(COMPRESS_LEVELS) as CompressLevel[]).map((k) => (
            <label key={k} className={`option ${level === k ? 'on' : ''}`}>
              <input type="radio" name="level" checked={level === k} onChange={() => (setLevel(k), setResult(null))} />
              {COMPRESS_LEVELS[k].label}
            </label>
          ))}
        </div>
      )}

      <p className="hint">
        Pages are saved as images, so text can't be selected in the compressed file. Check the exact
        limit in your exam notification.
      </p>
      <button className="btn wide" disabled={!!task.busy || (mode === 'target' && !limit)} onClick={run}>
        {mode === 'target' && limit ? `Compress to under ${formatLimit(limit)}` : 'Compress'}
      </button>

      <Status busy={task.busy && task.busy + progress} error={task.error} />
      {result && (
        <>
          <ResultCard
            bytes={result.bytes}
            name={outName(file.name, result.untouched ? 'original' : 'compressed')}
            note={
              result.limit ? (
                result.fits ? (
                  <span className="ok-text">✓ under {formatLimit(result.limit)}</span>
                ) : (
                  <span className="error-text">still over {formatLimit(result.limit)}</span>
                )
              ) : saved > 0 ? (
                `${saved}% smaller`
              ) : (
                'not smaller'
              )
            }
          />
          {result.limit && !result.fits && (
            <p className="status error">
              Couldn't get this PDF under {formatLimit(result.limit)} while keeping it readable. The smallest we can
              make is {formatBytes(result.bytes.length)}. Try “Black &amp; white”, remove extra pages with Organize,
              or split it into parts.
            </p>
          )}
          {result.fits && result.scale !== undefined && result.scale < READABLE_SCALE && (
            <p className="hint">⚠ To fit this limit the pages are low resolution. Open it and check the text is readable before uploading.</p>
          )}
          {!result.limit && saved <= 0 && (
            <p className="hint">This PDF is already well optimised. Try "Small file", or keep the original.</p>
          )}
        </>
      )}
    </>
  )
}

/* ------------------------------------------------------- Photo / Signature */

function ImageCompress() {
  const [file, setFile] = useState<File | null>(null)
  const [preset, setPreset] = useState<string>('photo')
  const [minKb, setMinKb] = useState('20')
  const [maxKb, setMaxKb] = useState('50')
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [grayscale, setGrayscale] = useState(false)
  const [result, setResult] = useState<(Awaited<ReturnType<typeof imageToTarget>> & { url: string }) | null>(null)
  const task = useTask()

  // Free the preview image when it's replaced
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result])

  const max = Number(maxKb) * KB
  const min = minKb.trim() ? Number(minKb) * KB : 0
  const w = width.trim() ? Math.round(Number(width)) : 0
  const h = height.trim() ? Math.round(Number(height)) : 0
  const sizeError =
    !(max >= KB) ? 'Enter a maximum size in KB.'
    : !(min >= 0) || min > max ? 'Minimum must be smaller than maximum.'
    : (w > 0) !== (h > 0) || w < 0 || h < 0 || w > 5000 || h > 5000 ? 'Enter both width and height in pixels, or leave both empty.'
    : ''

  function choosePreset(p: (typeof IMAGE_PRESETS)[number]) {
    setPreset(p.id)
    setMinKb(String(p.minKb))
    setMaxKb(String(p.maxKb))
    setResult(null)
  }
  const edited = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPreset('custom')
    setResult(null)
  }

  async function run() {
    if (!file || sizeError) return
    await task.run('Resizing…', async () => {
      const out = await imageToTarget(file, {
        maxBytes: max,
        minBytes: min || undefined,
        width: w || undefined,
        height: h || undefined,
        grayscale,
      })
      const url = URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: 'image/jpeg' }))
      setResult({ ...out, url })
    })
  }

  const base = file ? file.name.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'image' : 'image'

  return (
    <>
      {!file ? (
        <FilePicker
          label="Choose a photo or signature"
          accept="image/*"
          onFiles={([f]) => {
            if (!f.type.startsWith('image/')) return task.setError('Please choose an image (JPG or PNG).')
            setFile(f)
            setResult(null)
          }}
        />
      ) : (
        <div className="file-bar">
          <strong className="ellipsis">{file.name}</strong>
          <span className="muted">{formatBytes(file.size)}</span>
          <button className="link" onClick={() => (setFile(null), setResult(null))}>
            Change
          </button>
        </div>
      )}

      <div className="panel">
        <div className="chips">
          {IMAGE_PRESETS.map((p) => (
            <button key={p.id} className={`chip ${preset === p.id ? 'on' : ''}`} onClick={() => choosePreset(p)}>
              {p.label} {p.minKb}–{p.maxKb} KB
            </button>
          ))}
        </div>
        <div className="row end">
          <label className="grow field">
            <span className="muted">Min KB</span>
            <input inputMode="numeric" value={minKb} onChange={(e) => edited(setMinKb)(e.target.value)} placeholder="optional" />
          </label>
          <label className="grow field">
            <span className="muted">Max KB</span>
            <input inputMode="numeric" value={maxKb} onChange={(e) => edited(setMaxKb)(e.target.value)} />
          </label>
        </div>
        <div className="row end">
          <label className="grow field">
            <span className="muted">Width px</span>
            <input inputMode="numeric" value={width} onChange={(e) => edited(setWidth)(e.target.value)} placeholder="any" />
          </label>
          <label className="grow field">
            <span className="muted">Height px</span>
            <input inputMode="numeric" value={height} onChange={(e) => edited(setHeight)(e.target.value)} placeholder="any" />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={grayscale} onChange={(e) => (setGrayscale(e.target.checked), setResult(null))} />
          Black &amp; white
        </label>
        {sizeError ? <p className="error-text">{sizeError}</p> : (
          <p className="hint">
            Saved as JPG. {w && h ? `Cropped from the centre to exactly ${w}×${h} px. ` : ''}Use the sizes from your exam
            notification.
          </p>
        )}
      </div>

      <button className="btn wide" disabled={!file || !!task.busy || !!sizeError} onClick={run}>
        Make JPG {min ? `${Math.round(min / KB)}–` : 'under '}
        {Math.round(max / KB) || '?'} KB
      </button>

      <Status busy={task.busy} error={task.error} />
      {result && (
        <>
          <ResultCard
            bytes={result.bytes}
            mime="image/jpeg"
            preview={result.url}
            name={`${base}-${Math.round(result.bytes.length / KB)}kb.jpg`}
            note={
              <>
                {result.width}×{result.height} px ·{' '}
                {result.fits && !result.tooSmall ? (
                  <span className="ok-text">✓ fits {min ? `${Math.round(min / KB)}–` : 'under '}{Math.round(max / KB)} KB</span>
                ) : (
                  <span className="error-text">{result.tooSmall ? 'below minimum' : 'over maximum'}</span>
                )}
              </>
            }
          />
          {result.tooSmall && (
            <p className="status error">
              Even at full quality this image is only {formatBytes(result.bytes.length)}. Use a clearer or bigger
              photo{w && h ? ', or larger pixel dimensions if the portal allows' : ''}.
            </p>
          )}
          {!result.fits && (
            <p className="status error">
              Couldn't get it under {Math.round(max / KB)} KB at {result.width}×{result.height} px. Try “Black &amp;
              white”, or smaller pixel dimensions if the portal allows.
            </p>
          )}
          <img className="result-preview" src={result.url} alt="Result preview" />
        </>
      )}
    </>
  )
}
