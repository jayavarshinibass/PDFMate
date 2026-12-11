import { useState } from 'react'
import ToolArt from '../components/ToolArt'
import { FilePicker, ResultCard, Status, ToolShell, usePageThumbs, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { getPageCount, parseRanges, splitPdf, type Bytes } from '../lib/pdf'

type Mode = 'ranges' | 'each'

export default function SplitTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<{ name: string; bytes: Bytes; pages: number } | null>(null)
  const [mode, setMode] = useState<Mode>('ranges')
  const [ranges, setRanges] = useState('')
  const [results, setResults] = useState<{ name: string; bytes: Bytes; label: string }[]>([])
  const { thumbs } = usePageThumbs(file?.bytes ?? null, 110)
  const count = file?.pages ?? 0
  const task = useTask()

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    setResults([])
    await task.run('Reading file…', async () => {
      const bytes = await readFile(f)
      setFile({ name: f.name, bytes, pages: await getPageCount(bytes) })
    })
  }

  async function split() {
    if (!file) return
    await task.run('Splitting…', async () => {
      const groups =
        mode === 'each'
          ? Array.from({ length: count }, (_, i) => [i])
          : parseRanges(ranges, count)
      const outs = await splitPdf(file.bytes, groups)
      setResults(
        outs.map((bytes, i) => {
          const g = groups[i]
          const label = g.length === 1 ? `page ${g[0] + 1}` : `pages ${g[0] + 1}-${g[g.length - 1] + 1}`
          return { bytes, label, name: outName(file.name, label.replace(/\s+/g, '-')) }
        }),
      )
    })
  }

  return (
    <ToolShell art={<ToolArt kind="split" label="A stack of pages splitting into separate pages" />} title="Split PDF" subtitle="Pull out pages or split into separate files" onBack={onBack}>
      {!file ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <div className="file-bar">
            <strong className="ellipsis">{file.name}</strong>
            <span className="muted">{count} pages</span>
            <button className="link" onClick={() => setFile(null)}>
              Change
            </button>
          </div>
          <div className="thumb-strip">
            {thumbs.map((t, i) => (
              <figure key={i} className="thumb small">
                <img src={t} alt={`Page ${i + 1}`} />
                <figcaption>{i + 1}</figcaption>
              </figure>
            ))}
          </div>
          <div className="segmented">
            <button className={mode === 'ranges' ? 'on' : ''} onClick={() => setMode('ranges')}>
              By page ranges
            </button>
            <button className={mode === 'each' ? 'on' : ''} onClick={() => setMode('each')}>
              Every page
            </button>
          </div>
          {mode === 'ranges' ? (
            <label className="field">
              <span>Page ranges (each part becomes a file)</span>
              <input
                value={ranges}
                onChange={(e) => setRanges(e.target.value)}
                placeholder="e.g. 1-3, 5"
                inputMode="numeric"
              />
            </label>
          ) : (
            <p className="muted">Creates {count} files, one per page.</p>
          )}
          <button className="btn wide" onClick={split} disabled={!!task.busy || (mode === 'ranges' && !ranges.trim())}>
            Split PDF
          </button>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {results.map((r) => (
        <ResultCard key={r.name} bytes={r.bytes} name={r.name} note={r.label} />
      ))}
    </ToolShell>
  )
}
