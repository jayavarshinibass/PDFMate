import { useState } from 'react'
import ToolArt from '../components/ToolArt'
import { removeAnimated } from '../components/removeFly'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, readFile } from '../lib/files'
import { formatBytes, getPageCount, mergePdfs, type Bytes } from '../lib/pdf'

interface Item {
  id: string
  name: string
  bytes: Bytes
  pages: number
}

export default function MergeTool({ onBack }: { onBack: () => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [result, setResult] = useState<Bytes | null>(null)
  const task = useTask()

  async function add(files: File[]) {
    setResult(null)
    await task.run('Reading files…', async () => {
      const added: Item[] = []
      for (const f of files) {
        if (!isPdf(f)) throw new Error(`${f.name} is not a PDF.`)
        const bytes = await readFile(f)
        added.push({ id: crypto.randomUUID(), name: f.name, bytes, pages: await getPageCount(bytes) })
      }
      setItems((cur) => [...cur, ...added])
    })
  }

  function move(i: number, dir: -1 | 1) {
    setResult(null)
    setItems((cur) => {
      const next = [...cur]
      const j = i + dir
      if (j < 0 || j >= next.length) return cur
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  return (
    <ToolShell art={<ToolArt kind="merge" label="Two PDFs joining into one" />} title="Merge PDF" subtitle="Combine PDFs into one file, in your order" onBack={onBack}>
      {items.length === 0 ? (
        <FilePicker label="Choose PDF files" accept="application/pdf,.pdf" multiple onFiles={add} />
      ) : (
        <>
          <ul className="list">
            {items.map((it, i) => (
              <li key={it.id} className="list-item">
                <span className="badge">{i + 1}</span>
                <div className="grow">
                  <strong className="ellipsis">{it.name}</strong>
                  <span className="muted">
                    {it.pages} pages · {formatBytes(it.bytes.length)}
                  </span>
                </div>
                <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                  ↑
                </button>
                <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move down">
                  ↓
                </button>
                <button
                  className="icon-btn danger"
                  onClick={(e) =>
                    removeAnimated(e, '.list-item', () => {
                      setResult(null)
                      setItems((c) => c.filter((x) => x.id !== it.id))
                    })
                  }
                  aria-label="Remove"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <FilePicker label="+ Add more" accept="application/pdf,.pdf" multiple onFiles={add} variant="small" />
            <button
              className="btn"
              disabled={items.length < 2 || !!task.busy}
              onClick={() => task.run('Merging…', async () => setResult(await mergePdfs(items.map((i) => i.bytes))))}
            >
              Merge {items.length} files
            </button>
          </div>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {result && <ResultCard bytes={result} name="merged.pdf" note={`${items.reduce((s, i) => s + i.pages, 0)} pages`} />}
    </ToolShell>
  )
}
