import { useEffect, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { removeAnimated } from '../components/removeFly'
import { FilePicker, ResultCard, Status, ToolShell, usePageThumbs, useTask } from '../components/ui'
import { IconRotate, IconTrash } from '../components/icons'
import { isPdf, outName, readFile } from '../lib/files'
import { organizePdf, type Bytes, type PagePlan } from '../lib/pdf'

export default function OrganizeTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<{ name: string; bytes: Bytes } | null>(null)
  const [plan, setPlan] = useState<PagePlan[]>([])
  const [result, setResult] = useState<Bytes | null>(null)
  const { thumbs, count } = usePageThumbs(file?.bytes ?? null, 160)
  const task = useTask()

  // Initialise the plan once the page count is known
  useEffect(() => {
    if (count) setPlan(Array.from({ length: count }, (_, i) => ({ src: i, rotate: 0 })))
  }, [count, file])

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    setPlan([])
    setResult(null)
    setFile({ name: f.name, bytes: await readFile(f) })
  }

  function update(fn: (p: PagePlan[]) => PagePlan[]) {
    setResult(null)
    setPlan(fn)
  }
  const rotate = (i: number) =>
    update((p) => p.map((x, j) => (j === i ? { ...x, rotate: (x.rotate + 90) % 360 } : x)))
  const remove = (i: number) => update((p) => p.filter((_, j) => j !== i))
  const move = (i: number, dir: -1 | 1) =>
    update((p) => {
      const j = i + dir
      if (j < 0 || j >= p.length) return p
      const n = [...p]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })

  const changed = plan.length !== count || plan.some((p, i) => p.src !== i || p.rotate !== 0)

  return (
    <ToolShell art={<ToolArt kind="organize" label="Pages being put back in order" />} title="Organize pages" subtitle="Rotate, delete and reorder pages" onBack={onBack}>
      {!file ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <div className="file-bar">
            <strong className="ellipsis">{file.name}</strong>
            <span className="muted">
              {plan.length} of {count} pages
            </span>
            <button className="link" onClick={() => setFile(null)}>
              Change
            </button>
          </div>
          <div className="page-grid">
            {plan.map((p, i) => (
              <div key={`${p.src}-${i}`} className="page-card">
                <div className="page-img">
                  {thumbs[p.src] ? (
                    <img src={thumbs[p.src]} alt={`Page ${p.src + 1}`} style={{ transform: `rotate(${p.rotate}deg) scale(${p.rotate % 180 ? 0.72 : 1})` }} />
                  ) : (
                    <span className="spinner" />
                  )}
                </div>
                <div className="page-meta">
                  <span>{i + 1}</span>
                  {p.src !== i && <span className="muted">(was {p.src + 1})</span>}
                </div>
                <div className="page-actions">
                  <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move left">
                    ‹
                  </button>
                  <button className="icon-btn" onClick={() => rotate(i)} aria-label="Rotate">
                    <IconRotate />
                  </button>
                  <button className="icon-btn danger" onClick={(e) => removeAnimated(e, '.page-card', () => remove(i))} disabled={plan.length === 1} aria-label="Delete">
                    <IconTrash />
                  </button>
                  <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === plan.length - 1} aria-label="Move right">
                    ›
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="row sticky-actions">
            <button
              className="btn secondary"
              onClick={() => update(() => Array.from({ length: count }, (_, i) => ({ src: i, rotate: 0 })))}
              disabled={!changed}
            >
              Reset
            </button>
            <button
              className="btn"
              disabled={!changed || !!task.busy}
              onClick={() => task.run('Saving changes…', async () => setResult(await organizePdf(file.bytes, plan)))}
            >
              Apply changes
            </button>
          </div>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {result && file && <ResultCard bytes={result} name={outName(file.name, 'organized')} note={`${plan.length} pages`} />}
    </ToolShell>
  )
}
