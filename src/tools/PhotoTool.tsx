import { useEffect, useRef, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { RectCrop } from '../components/crop'
import { centredRect, type CropRect } from '../lib/scan'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { formatBytes } from '../lib/pdf'
import { loadPhoto } from '../lib/photo'
import { captionStrip, imageToTarget } from '../lib/render'
import { KB } from '../lib/target'

/**
 * Exam / job form photo & signature maker: crop to the exact shape, size in pixels or cm,
 * KB range, DPI, and an optional name + date strip. Presets are common sizes only: every
 * notification has its own rules, so the user is told to check theirs.
 */
type Unit = 'px' | 'cm'
interface Preset {
  id: string
  label: string
  w: number
  h: number
  unit: Unit
  minKb: number
  maxKb: number
  sign?: boolean
}
const PRESETS: Preset[] = [
  { id: 'pass', label: 'Passport photo 3.5 × 4.5 cm', w: 3.5, h: 4.5, unit: 'cm', minKb: 20, maxKb: 50 },
  { id: 'p200', label: 'Photo 200 × 230 px', w: 200, h: 230, unit: 'px', minKb: 20, maxKb: 50 },
  { id: 'p350', label: 'Photo 350 × 450 px', w: 350, h: 450, unit: 'px', minKb: 20, maxKb: 100 },
  { id: 's140', label: 'Signature 140 × 60 px', w: 140, h: 60, unit: 'px', minKb: 10, maxKb: 20, sign: true },
  { id: 's35', label: 'Signature 3.5 × 1.5 cm', w: 3.5, h: 1.5, unit: 'cm', minKb: 10, maxKb: 20, sign: true },
]
const DPIS = [100, 200, 300]

const todayText = () => {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

export default function PhotoTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [pic, setPic] = useState<{ url: string; w: number; h: number } | null>(null)
  const [preset, setPreset] = useState('pass')
  const [unit, setUnit] = useState<Unit>('cm')
  const [wText, setW] = useState('3.5')
  const [hText, setH] = useState('4.5')
  const [dpi, setDpi] = useState(200)
  const [minKb, setMinKb] = useState('20')
  const [maxKb, setMaxKb] = useState('50')
  const [gray, setGray] = useState(false)
  const [caption, setCaption] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState(todayText)
  const [rect, setRect] = useState<CropRect | null>(null)
  const [result, setResult] = useState<(Awaited<ReturnType<typeof imageToTarget>> & { url: string }) | null>(null)
  const task = useTask()

  // free preview images
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result])
  useEffect(() => () => void (pic && URL.revokeObjectURL(pic.url)), [pic])

  const toPx = (v: number) => Math.round(unit === 'cm' ? (v / 2.54) * dpi : v)
  const W = toPx(Number(wText))
  const H = toPx(Number(hText))
  const max = Number(maxKb) * KB
  const min = minKb.trim() ? Number(minKb) * KB : 0
  const lines = caption ? [name, date].filter((l) => l.trim()) : []
  const photoH = H * (1 - captionStrip(lines.length)) // the strip sits under the photo
  const aspect = W / Math.max(1, photoH)
  const error =
    !(W >= 20 && H >= 20) ? 'Enter the width and height.'
    : W > 5000 || H > 5000 ? 'That is too big; check the unit (px or cm).'
    : !(max >= KB) ? 'Enter a maximum size in KB.'
    : !(min >= 0) || min > max ? 'Minimum must be smaller than maximum.'
    : ''

  // keep the crop box the right shape whenever the size or strip changes
  const shapeKey = `${aspect.toFixed(4)}|${pic?.url}`
  const lastShape = useRef('')
  useEffect(() => {
    if (!pic || !isFinite(aspect) || lastShape.current === shapeKey) return
    lastShape.current = shapeKey
    setRect(centredRect(pic.w, pic.h, aspect))
    setResult(null)
  }, [shapeKey, pic, aspect])

  const edited = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPreset('custom')
    setResult(null)
  }
  function choose(p: Preset) {
    setPreset(p.id)
    setUnit(p.unit)
    setW(String(p.w))
    setH(String(p.h))
    setMinKb(String(p.minKb))
    setMaxKb(String(p.maxKb))
    if (p.sign) setCaption(false)
    setResult(null)
  }
  function switchUnit(u: Unit) {
    if (u === unit) return
    const conv = (v: string) => {
      const n = Number(v)
      if (!(n > 0)) return v
      return u === 'cm' ? String(+((n / dpi) * 2.54).toFixed(2)) : String(Math.round((n / 2.54) * dpi))
    }
    setW(conv(wText))
    setH(conv(hText))
    setUnit(u)
    setPreset('custom')
  }

  async function pick([f]: File[]) {
    if (!f.type.startsWith('image/')) return task.setError('Please choose a photo (JPG or PNG).')
    setResult(null)
    await task.run('Opening…', async () => {
      const p = await loadPhoto(f, 1200)
      setFile(f)
      setPic({ url: p.url, w: p.img.width, h: p.img.height })
    })
  }

  async function run() {
    if (!file || !rect || error) return
    await task.run('Making the photo…', async () => {
      const out = await imageToTarget(file, {
        maxBytes: max,
        minBytes: min || undefined,
        width: W,
        height: H,
        grayscale: gray,
        crop: rect,
        caption: lines,
        dpi,
      })
      setResult({ ...out, url: URL.createObjectURL(new Blob([out.bytes as BlobPart], { type: 'image/jpeg' })) })
    })
  }

  const isSign = PRESETS.find((p) => p.id === preset)?.sign
  const base = file ? file.name.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'photo' : 'photo'

  return (
    <ToolShell
      art={<ToolArt kind="photo" label="A photo being cropped to passport size with a name and date strip" />}
      title="Exam photo & signature"
      subtitle="Crop, resize and fit the KB limit of exam and job forms, with name and date if needed"
      onBack={onBack}
    >
      {!file || !pic ? (
        <FilePicker label="Choose a photo or signature" accept="image/*" onFiles={pick} />
      ) : (
        <>
          <div className="file-bar">
            <strong className="ellipsis">{file.name}</strong>
            <span className="muted">{formatBytes(file.size)}</span>
            <button className="link" onClick={() => (setFile(null), setPic(null), setResult(null))}>
              Change
            </button>
          </div>
          {rect && (
            <>
              <RectCrop src={pic.url} imgW={pic.w} imgH={pic.h} aspect={aspect} rect={rect} onChange={(r) => (setRect(r), setResult(null))} />
              <p className="hint">Drag the box over the face (or signature). Drag its corner to make it bigger or smaller.</p>
            </>
          )}
        </>
      )}

      <div className="panel">
        <div className="chips">
          {PRESETS.map((p) => (
            <button key={p.id} className={`chip ${preset === p.id ? 'on' : ''}`} onClick={() => choose(p)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="row end">
          <label className="grow field">
            <span className="muted">Width</span>
            <input inputMode="decimal" value={wText} onChange={(e) => edited(setW)(e.target.value)} />
          </label>
          <label className="grow field">
            <span className="muted">Height</span>
            <input inputMode="decimal" value={hText} onChange={(e) => edited(setH)(e.target.value)} />
          </label>
          <select value={unit} onChange={(e) => switchUnit(e.target.value as Unit)} aria-label="Unit">
            <option value="cm">cm</option>
            <option value="px">px</option>
          </select>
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
          <label className="field">
            <span className="muted">DPI</span>
            <select value={dpi} onChange={(e) => (setDpi(Number(e.target.value)), setResult(null))}>
              {DPIS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
        </div>
        {!isSign && (
          <label className="check">
            <input type="checkbox" checked={caption} onChange={(e) => (setCaption(e.target.checked), setResult(null))} />
            Print name and date below the photo
          </label>
        )}
        {caption && !isSign && (
          <div className="row end">
            <label className="grow field">
              <span className="muted">Name</span>
              <input value={name} onChange={(e) => (setName(e.target.value), setResult(null))} placeholder="As in the application" />
            </label>
            <label className="field">
              <span className="muted">Date</span>
              <input value={date} onChange={(e) => (setDate(e.target.value), setResult(null))} style={{ width: 130 }} />
            </label>
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={gray} onChange={(e) => (setGray(e.target.checked), setResult(null))} />
          Black &amp; white
        </label>
        {error ? (
          <p className="error-text">{error}</p>
        ) : (
          <p className="hint">
            Makes a JPG of exactly {W} × {H} px{unit === 'cm' ? ` (${wText} × ${hText} cm at ${dpi} DPI)` : ''}. Sizes differ
            between exams: check your notification for the exact size, KB limit and whether name/date are needed.
          </p>
        )}
      </div>

      <button className="btn wide" disabled={!file || !rect || !!task.busy || !!error} onClick={run}>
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
            name={`${base}-${result.width}x${result.height}.jpg`}
            note={
              <>
                {result.width}×{result.height} px · {dpi} DPI ·{' '}
                {result.fits && !result.tooSmall ? (
                  <span className="ok-text">✓ fits</span>
                ) : (
                  <span className="error-text">{result.tooSmall ? 'below minimum' : 'over maximum'}</span>
                )}
              </>
            }
          />
          {result.tooSmall && (
            <p className="status error">
              Even at full quality it is only {formatBytes(result.bytes.length)}. Use a clearer photo, or a bigger size if the
              form allows.
            </p>
          )}
          {!result.fits && <p className="status error">Couldn't get it under {Math.round(max / KB)} KB. Try “Black &amp; white”.</p>}
          <img className="result-preview" src={result.url} alt="Result preview" />
        </>
      )}
    </ToolShell>
  )
}
