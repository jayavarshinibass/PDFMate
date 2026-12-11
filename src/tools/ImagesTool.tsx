import { useEffect, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { removeAnimated } from '../components/removeFly'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { IconTrash } from '../components/icons'
import { imagesToPdf, type Bytes } from '../lib/pdf'
import { prepareImage } from '../lib/render'

interface Img {
  id: string
  file: File
  preview: string
}

export default function ImagesTool({ onBack }: { onBack: () => void }) {
  const [imgs, setImgs] = useState<Img[]>([])
  const [size, setSize] = useState<'a4' | 'fit'>('a4')
  const [result, setResult] = useState<Bytes | null>(null)
  const task = useTask()

  // free preview URLs when leaving the screen
  useEffect(() => () => imgs.forEach((i) => URL.revokeObjectURL(i.preview)), []) // eslint-disable-line

  function add(files: File[]) {
    setResult(null)
    const ok = files.filter((f) => f.type.startsWith('image/'))
    if (ok.length < files.length) task.setError('Some files were skipped because they are not images.')
    setImgs((cur) => [
      ...cur,
      ...ok.map((file) => ({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) })),
    ])
  }

  function move(i: number, dir: -1 | 1) {
    setResult(null)
    setImgs((cur) => {
      const j = i + dir
      if (j < 0 || j >= cur.length) return cur
      const n = [...cur]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })
  }

  async function build() {
    await task.run('Creating PDF…', async () => {
      const prepared = []
      for (const img of imgs) prepared.push(await prepareImage(img.file))
      setResult(await imagesToPdf(prepared, size))
    })
  }

  return (
    <ToolShell art={<ToolArt kind="images" label="Photos dropping into a PDF page" />} title="Images to PDF" subtitle="Turn photos and scans into a PDF" onBack={onBack}>
      {imgs.length === 0 ? (
        <FilePicker label="Choose images (or take photos)" accept="image/*" multiple onFiles={add} />
      ) : (
        <>
          <div className="page-grid">
            {imgs.map((img, i) => (
              <div key={img.id} className="page-card">
                <div className="page-img">
                  <img src={img.preview} alt={img.file.name} />
                </div>
                <div className="page-meta">
                  <span>{i + 1}</span>
                </div>
                <div className="page-actions">
                  <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move left">
                    ‹
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={(e) =>
                      removeAnimated(e, '.page-card', () => {
                        setResult(null)
                        URL.revokeObjectURL(img.preview)
                        setImgs((c) => c.filter((x) => x.id !== img.id))
                      })
                    }
                    aria-label="Remove"
                  >
                    <IconTrash />
                  </button>
                  <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === imgs.length - 1} aria-label="Move right">
                    ›
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="segmented">
            <button className={size === 'a4' ? 'on' : ''} onClick={() => { setSize('a4'); setResult(null) }}>
              A4 pages
            </button>
            <button className={size === 'fit' ? 'on' : ''} onClick={() => { setSize('fit'); setResult(null) }}>
              Fit to image
            </button>
          </div>
          <div className="row">
            <FilePicker label="+ Add more" accept="image/*" multiple onFiles={add} variant="small" />
            <button className="btn" onClick={build} disabled={!!task.busy}>
              Create PDF
            </button>
          </div>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {result && <ResultCard bytes={result} name="images.pdf" note={`${imgs.length} pages`} />}
    </ToolShell>
  )
}
