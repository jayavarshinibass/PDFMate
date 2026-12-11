import { useEffect, useRef, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { QuadCrop } from '../components/crop'
import { removeAnimated } from '../components/removeFly'
import { IconRotate, IconTrash } from '../components/icons'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { jpegPagesToPdf, type Bytes } from '../lib/pdf'
import { findPage, loadPhoto, straighten, type Photo } from '../lib/photo'
import type { Enhance, Quad } from '../lib/scan'

type ScanPage = Photo & { id: number; quad: Quad; turns: number }

const MODES: { id: Enhance; label: string; hint: string }[] = [
  { id: 'clean', label: 'Clean', hint: 'White paper, sharp ink. Best for most papers.' },
  { id: 'gray', label: 'Grey', hint: 'Like a photocopy. Good for certificates with stamps.' },
  { id: 'bw', label: 'Black & white', hint: 'Pure black text on white. Sharpest for printed text and photocopies.' },
  { id: 'original', label: 'Photo', hint: 'Keeps the colours exactly as photographed.' },
]

const A4 = { w: 595.28, h: 841.89 }

let nextId = 1

export default function ScanTool({ onBack }: { onBack: () => void }) {
  const [pages, setPages] = useState<ScanPage[]>([])
  const [editing, setEditing] = useState<number | null>(null)
  const [mode, setMode] = useState<Enhance>('clean')
  const [result, setResult] = useState<{ bytes: Bytes; name: string } | null>(null)
  const task = useTask()
  const camera = useRef<HTMLInputElement>(null)

  // free preview images when the tool closes
  const live = useRef(pages)
  useEffect(() => {
    live.current = pages
  })
  useEffect(() => () => live.current.forEach((p) => URL.revokeObjectURL(p.url)), [])

  async function add(files: File[]) {
    const pics = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name))
    if (!pics.length) return task.setError('Please choose photos (JPG or PNG).')
    setResult(null)
    await task.run('Finding the page edges…', async () => {
      for (const f of pics) {
        const photo = await loadPhoto(f)
        const quad = findPage(photo.img)
        setPages((ps) => [...ps, { ...photo, id: nextId++, quad, turns: 0 }])
      }
    })
  }

  const update = (id: number, change: Partial<ScanPage>) => {
    setPages((ps) => ps.map((p) => (p.id === id ? { ...p, ...change } : p)))
    setResult(null)
  }

  async function makePdf() {
    await task.run('Making your PDF…', async () => {
      const out: { jpeg: Bytes; widthPt: number; heightPt: number }[] = []
      for (const p of pages) {
        const s = await straighten(p.img, p.quad, { mode, turns: p.turns })
        // fit on A4 (landscape if the page is wider than tall), keeping the page's own shape
        const land = s.width > s.height
        const pw = land ? A4.h : A4.w
        const ph = land ? A4.w : A4.h
        const k = Math.min(pw / s.width, ph / s.height)
        out.push({ jpeg: s.jpeg, widthPt: s.width * k, heightPt: s.height * k })
      }
      setResult({ bytes: await jpegPagesToPdf(out), name: `scan-${new Date().toISOString().slice(0, 10)}.pdf` })
    })
  }

  const cameraInput = (
    <input
      ref={camera}
      type="file"
      accept="image/*"
      capture="environment"
      hidden
      onChange={(e) => {
        const files = Array.from(e.target.files ?? [])
        e.target.value = ''
        if (files.length) add(files)
      }}
    />
  )

  const edit = pages.find((p) => p.id === editing)
  if (edit)
    return (
      <ToolShell title="Adjust the corners" subtitle="Drag each blue dot onto a corner of the paper" onBack={() => setEditing(null)}>
        <QuadCrop src={edit.url} quad={edit.quad} onChange={(q) => update(edit.id, { quad: q })} label="Scanned photo" />
        <div className="row">
          <button className="btn secondary" onClick={() => update(edit.id, { quad: findPage(edit.img) })}>
            Find edges again
          </button>
          <button className="btn secondary" onClick={() => update(edit.id, { quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] })}>
            Whole photo
          </button>
          <button className="btn" onClick={() => setEditing(null)}>
            Done
          </button>
        </div>
      </ToolShell>
    )

  return (
    <ToolShell
      art={<ToolArt kind="scan" label="A tilted photo of a paper being straightened into a clean page" />}
      title="Scan to PDF"
      subtitle="Photograph papers with your camera; we straighten them, whiten the paper and make one PDF"
      onBack={onBack}
    >
      {cameraInput}
      {!pages.length ? (
        <>
          <div className="scan-start">
            <button className="btn pick-btn" onClick={() => camera.current?.click()}>
              📷 Take a photo
            </button>
          </div>
          <FilePicker label="Choose photos" accept="image/*" multiple onFiles={add} variant="big" what="photos" />
          <p className="hint">
            Tips: put the paper on a dark table, keep all four corners in the photo, and use daylight. Nothing is uploaded.
          </p>
        </>
      ) : (
        <>
          <div className="scan-grid">
            {pages.map((p, i) => (
              <figure className="page-card scan-card" key={p.id}>
                <button className="scan-thumb" onClick={() => setEditing(p.id)} aria-label={`Page ${i + 1}: adjust corners`}>
                  <img src={p.url} alt="" style={{ rotate: `${p.turns * 90}deg` }} />
                  <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" style={{ rotate: `${p.turns * 90}deg` }}>
                    <polygon points={p.quad.map((q) => `${q.x},${q.y}`).join(' ')} vectorEffect="non-scaling-stroke" />
                  </svg>
                </button>
                <figcaption>
                  <span>Page {i + 1}</span>
                  <button className="icon-btn" aria-label={`Turn page ${i + 1}`} onClick={() => update(p.id, { turns: (p.turns + 1) % 4 })}>
                    <IconRotate />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Remove page ${i + 1}`}
                    onClick={(e) =>
                      removeAnimated(e, '.scan-card', () => {
                        URL.revokeObjectURL(p.url)
                        setPages((ps) => ps.filter((x) => x.id !== p.id))
                        setResult(null)
                      })
                    }
                  >
                    <IconTrash />
                  </button>
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="hint">Tap a page to move its corners.</p>
          <div className="row">
            <button className="btn secondary" onClick={() => camera.current?.click()}>
              📷 Add a photo
            </button>
            <FilePicker label="Add from gallery" accept="image/*" multiple onFiles={add} variant="small" />
          </div>
          <div className="chips" role="radiogroup" aria-label="Look">
            {MODES.map((m) => (
              <button key={m.id} role="radio" aria-checked={mode === m.id} className={`chip ${mode === m.id ? 'on' : ''}`} onClick={() => (setMode(m.id), setResult(null))}>
                {m.label}
              </button>
            ))}
          </div>
          <p className="hint">{MODES.find((m) => m.id === mode)!.hint}</p>
          <button className="btn wide" disabled={!!task.busy} onClick={makePdf}>
            Make PDF ({pages.length} page{pages.length === 1 ? '' : 's'})
          </button>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {result && <ResultCard bytes={result.bytes} name={result.name} />}
    </ToolShell>
  )
}
