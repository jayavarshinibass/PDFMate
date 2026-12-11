import { useState, type CSSProperties } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, usePageThumbs, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { formatBytes, getPageCount, needsTamilFont, type Bytes } from '../lib/pdf'
import {
  addPageNumbers,
  addWatermark,
  numberLabel,
  type NumberFormat,
  type NumberPosition,
  type WatermarkOptions,
} from '../lib/pageTools'
import { loadTamilFonts } from '../lib/render'

type PdfFile = { name: string; bytes: Bytes; pages: number }

function usePdfPick(task: ReturnType<typeof useTask>, onNew: () => void) {
  const [file, setFile] = useState<PdfFile | null>(null)
  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    onNew()
    await task.run('Opening…', async () => {
      const bytes = await readFile(f)
      setFile({ name: f.name, bytes, pages: await getPageCount(bytes) })
    })
  }
  return { file, pick, clear: () => (setFile(null), onNew()) }
}

function FileBar({ file, onChange }: { file: PdfFile; onChange: () => void }) {
  return (
    <div className="file-bar">
      <strong className="ellipsis">{file.name}</strong>
      <span className="muted">
        {file.pages} page{file.pages === 1 ? '' : 's'} · {formatBytes(file.bytes.length)}
      </span>
      <button className="link" onClick={onChange}>
        Change
      </button>
    </div>
  )
}

/* --------------------------------------------------------------- Watermark */

const COLORS: { id: string; label: string; rgb: [number, number, number] }[] = [
  { id: 'grey', label: 'Grey', rgb: [0.45, 0.45, 0.5] },
  { id: 'red', label: 'Red', rgb: [0.82, 0.13, 0.16] },
  { id: 'blue', label: 'Blue', rgb: [0.15, 0.3, 0.72] },
]
const QUICK = ['COPY', 'CONFIDENTIAL', 'SAMPLE', 'Only for KYC', 'நகல்']

export function WatermarkTool({ onBack }: { onBack: () => void }) {
  const task = useTask()
  const [result, setResult] = useState<Bytes | null>(null)
  const { file, pick, clear } = usePdfPick(task, () => setResult(null))
  const [text, setText] = useState('Only for KYC')
  const [layout, setLayout] = useState<WatermarkOptions['layout']>('center')
  const [color, setColor] = useState('grey')
  const [opacity, setOpacity] = useState(0.25)
  const [size, setSize] = useState(54)
  const [angle, setAngle] = useState(45)
  const { thumbs } = usePageThumbs(file?.bytes ?? null, 300)
  const changed = <T,>(set: (v: T) => void) => (v: T) => (set(v), setResult(null))
  const rgb = COLORS.find((c) => c.id === color)!.rgb

  async function run() {
    if (!file) return
    await task.run('Adding watermark…', async () => {
      const extra = needsTamilFont(text) ? await loadTamilFonts() : {}
      setResult(await addWatermark(file.bytes, { text, size, opacity, color: rgb, layout, angle }, extra))
    })
  }

  // CSS preview on the first page: the size is relative to an A4 width (595 pt)
  const mark: CSSProperties = {
    color: `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`,
    opacity,
    fontSize: `${(size / 595) * 100}cqw`,
    rotate: `${-angle}deg`,
  }

  return (
    <ToolShell
      art={<ToolArt kind="watermark" label="A diagonal COPY stamp appearing across a page" />}
      title="Watermark"
      subtitle="Stamp text like “Only for KYC” across every page, so a shared copy can't be misused"
      onBack={onBack}
    >
      {!file ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <FileBar file={file} onChange={clear} />
          <div className="stamp-layout">
            <div className="stamp-preview" aria-hidden="true">
              {thumbs[0] ? <img src={thumbs[0]} alt="" /> : <div className="stamp-blank" />}
              <div className={`wm-layer ${layout}`}>
                {(layout === 'tile' ? Array.from({ length: 12 }) : [0]).map((_, i) => (
                  <span key={i} className={needsTamilFont(text) ? 'tamil' : ''} style={mark}>
                    {text || ' '}
                  </span>
                ))}
              </div>
            </div>
            <div className="panel grow">
              <label className="field">
                <span className="muted">Watermark text</span>
                <input value={text} onChange={(e) => changed(setText)(e.target.value)} maxLength={80} />
              </label>
              <div className="chips">
                {QUICK.map((q) => (
                  <button key={q} className={`chip ${text === q ? 'on' : ''} ${needsTamilFont(q) ? 'tamil' : ''}`} onClick={() => changed(setText)(q)}>
                    {q}
                  </button>
                ))}
              </div>
              <div className="segmented" role="radiogroup" aria-label="Layout">
                {(
                  [
                    ['center', 'One, in the middle'],
                    ['tile', 'All over the page'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} role="radio" aria-checked={layout === id} className={layout === id ? 'on' : ''} onClick={() => changed(setLayout)(id)}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="chips" role="radiogroup" aria-label="Colour">
                {COLORS.map((c) => (
                  <button key={c.id} role="radio" aria-checked={color === c.id} className={`chip ${color === c.id ? 'on' : ''}`} onClick={() => changed(setColor)(c.id)}>
                    <span className="swatch" style={{ background: `rgb(${c.rgb.map((v) => Math.round(v * 255)).join(',')})` }} /> {c.label}
                  </button>
                ))}
              </div>
              <label className="field">
                <span className="muted">Size · {size} pt</span>
                <input type="range" min={18} max={120} value={size} onChange={(e) => changed(setSize)(Number(e.target.value))} />
              </label>
              <label className="field">
                <span className="muted">See-through · {Math.round(opacity * 100)}%</span>
                <input type="range" min={0.08} max={0.8} step={0.01} value={opacity} onChange={(e) => changed(setOpacity)(Number(e.target.value))} />
              </label>
              <label className="field">
                <span className="muted">Angle · {angle}°</span>
                <input type="range" min={-90} max={90} step={5} value={angle} onChange={(e) => changed(setAngle)(Number(e.target.value))} />
              </label>
            </div>
          </div>
          <button className="btn wide" disabled={!text.trim() || !!task.busy} onClick={run}>
            Add watermark to {file.pages} page{file.pages === 1 ? '' : 's'}
          </button>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {file && result && <ResultCard bytes={result} name={outName(file.name, 'watermarked')} />}
    </ToolShell>
  )
}

/* ------------------------------------------------------------ Page numbers */

const POSITIONS: { id: NumberPosition; label: string }[] = [
  { id: 'top-left', label: 'Top left' },
  { id: 'top-center', label: 'Top middle' },
  { id: 'top-right', label: 'Top right' },
  { id: 'bottom-left', label: 'Bottom left' },
  { id: 'bottom-center', label: 'Bottom middle' },
  { id: 'bottom-right', label: 'Bottom right' },
]
const FORMATS: NumberFormat[] = ['n', 'page-n', 'n-of-total', 'page-n-of-total']

export function PageNumbersTool({ onBack }: { onBack: () => void }) {
  const task = useTask()
  const [result, setResult] = useState<Bytes | null>(null)
  const { file, pick, clear } = usePdfPick(task, () => setResult(null))
  const [position, setPosition] = useState<NumberPosition>('bottom-center')
  const [format, setFormat] = useState<NumberFormat>('page-n-of-total')
  const [start, setStart] = useState('1')
  const [skipFirst, setSkipFirst] = useState(false)
  const { thumbs } = usePageThumbs(file?.bytes ?? null, 200)
  const changed = <T,>(set: (v: T) => void) => (v: T) => (set(v), setResult(null))

  const startN = Number(start)
  const startOk = Number.isInteger(startN) && startN >= 0 && startN <= 99999
  const pages = file?.pages ?? 0
  const total = startN + pages - (skipFirst ? 1 : 0) - 1
  const [v, h] = position.split('-')

  return (
    <ToolShell
      art={<ToolArt kind="numbers" label="Page numbers appearing at the foot of each page" />}
      title="Page numbers"
      subtitle="Number every page, e.g. “Page 3 of 12”, for projects, records and court papers"
      onBack={onBack}
    >
      {!file ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <FileBar file={file} onChange={clear} />
          <div className="thumb-strip" aria-label="Preview">
            {thumbs.slice(0, 6).map((t, i) => {
              const numbered = !(skipFirst && i === 0)
              return (
                <figure className="thumb pn-thumb" key={i}>
                  <span className="pn-page">
                    <img src={t} alt="" />
                    {numbered && startOk && (
                      <b className={`pn-label ${v} ${h}`}>{numberLabel(format, startN + i - (skipFirst ? 1 : 0), total)}</b>
                    )}
                  </span>
                  <figcaption>{i + 1}</figcaption>
                </figure>
              )
            })}
          </div>
          <div className="panel">
            <span className="muted">Where</span>
            <div className="pn-grid" role="radiogroup" aria-label="Position on the page">
              {POSITIONS.map((p) => (
                <button key={p.id} role="radio" aria-checked={position === p.id} aria-label={p.label} title={p.label} className={position === p.id ? 'on' : ''} onClick={() => changed(setPosition)(p.id)}>
                  <i />
                </button>
              ))}
            </div>
            <span className="muted">Style</span>
            <div className="chips">
              {FORMATS.map((f) => (
                <button key={f} className={`chip ${format === f ? 'on' : ''}`} onClick={() => changed(setFormat)(f)}>
                  {numberLabel(f, 1, Math.max(pages, 1))}
                </button>
              ))}
            </div>
            <div className="row end">
              <label className="field">
                <span className="muted">First number</span>
                <input inputMode="numeric" value={start} onChange={(e) => changed(setStart)(e.target.value)} aria-invalid={!startOk} style={{ width: 110 }} />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={skipFirst} onChange={(e) => changed(setSkipFirst)(e.target.checked)} />
              No number on the first page (cover page)
            </label>
          </div>
          <button
            className="btn wide"
            disabled={!startOk || !!task.busy}
            onClick={() =>
              task.run('Numbering pages…', async () =>
                setResult(await addPageNumbers(file.bytes, { position, format, start: startN, skipFirst })),
              )
            }
          >
            Add page numbers
          </button>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {file && result && <ResultCard bytes={result} name={outName(file.name, 'numbered')} />}
    </ToolShell>
  )
}
