import { useEffect, useRef, useState } from 'react'
import SignaturePad, { type Signature } from '../components/SignaturePad'
import ToolArt from '../components/ToolArt'
import { removeAnimated } from '../components/removeFly'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { IconEdit, IconSignature, IconType } from '../components/icons'
import { isPdf, outName, readFile } from '../lib/files'
import { applyOverlays, BASELINE_RATIO, needsTamilFont, type Bytes, type FontKey, type Overlay } from '../lib/pdf'
import { dataUrlToBytes, loadTamilFonts, openForRender, renderPage, type PDFDocumentProxy } from '../lib/render'
import { CSS_FONTS, cssColor, guessFont, pickColors, textRunGeometry, type RGB, type TextRun } from '../lib/textedit'

type Item =
  | { id: string; kind: 'text'; page: number; x: number; y: number; text: string; size: number; color: string }
  | { id: string; kind: 'image'; page: number; x: number; y: number; w: number; h: number; dataUrl: string }

/** A run of text that already exists in the PDF */
type Run = TextRun & { key: string; str: string; font: FontKey }
type TextEdit = { run: Run; page: number; text: string; bg: RGB; fg: RGB }

// Characters we can draw: built-in PDF fonts (WinAnsi) + the bundled Tamil font
const UNSUPPORTED_CHAR = /[^\n\u0B80-\u0BFF\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2020\u2021\u2022\u2026\u2030\u20AC\u20B9\u2122]/
const ZERO_WIDTH_JOINERS = ['\u200C', '\u200D'] // used inside some Tamil words
const findUnsupported = (text: string) => [...text].find((ch) => !ZERO_WIDTH_JOINERS.includes(ch) && UNSUPPORTED_CHAR.test(ch))

const COLORS: Record<string, [number, number, number]> = {
  '#111111': [0.07, 0.07, 0.07],
  '#1a3fbf': [0.1, 0.25, 0.75],
  '#d93f3f': [0.85, 0.25, 0.25],
}

export default function EditTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<{ name: string; bytes: Bytes } | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [pageNum, setPageNum] = useState(1)
  const [pageImg, setPageImg] = useState('')
  const [pageSize, setPageSize] = useState({ w: 1, h: 1 }) // display frame, points
  const [boxWidth, setBoxWidth] = useState(0)
  const [items, setItems] = useState<Item[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = useState<'none' | 'text' | 'sign' | 'edit'>('none')
  const [runs, setRuns] = useState<{ page: number; list: Run[] }>({ page: 0, list: [] })
  const [edits, setEdits] = useState<Record<string, TextEdit>>({})
  const [editing, setEditing] = useState<{ run: Run; value: string; error?: string } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [text, setText] = useState('')
  const [size, setSize] = useState(14)
  const [color, setColor] = useState('#111111')
  const [signature, setSignature] = useState<Signature | null>(null)
  const [showPad, setShowPad] = useState(false)
  const [result, setResult] = useState<Bytes | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null)
  const task = useTask()

  const scale = boxWidth / pageSize.w // CSS px per PDF point

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    await task.run('Opening…', async () => {
      const bytes = await readFile(f)
      const d = await openForRender(bytes)
      setFile({ name: f.name, bytes })
      setDoc(d)
      setPageNum(1)
      setItems([])
      setEdits({})
      setEditing(null)
      setMode('none')
      setResult(null)
    })
  }

  // Track the width available for the page preview
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [doc])

  // Render current page
  useEffect(() => {
    if (!doc || !boxWidth) return
    let cancelled = false
    ;(async () => {
      const page = await doc.getPage(pageNum)
      const vp = page.getViewport({ scale: 1, rotation: page.rotate })
      const canvas = await renderPage(doc, pageNum, boxWidth)
      if (cancelled) return
      canvasRef.current = canvas
      setPageSize({ w: vp.width, h: vp.height })
      setPageImg(canvas.toDataURL('image/jpeg', 0.9))

      // Find the existing text runs so they can be tapped and edited
      const tc = await page.getTextContent()
      if (cancelled) return
      const list: Run[] = []
      tc.items.forEach((it, i) => {
        if (!('str' in it) || !it.str.trim()) return
        const g = textRunGeometry(it.transform, it.width, vp.transform)
        if (!g) return
        let bold = false
        try {
          if (page.commonObjs.has(it.fontName)) {
            const f = page.commonObjs.get(it.fontName)
            bold = !!(f?.bold || f?.black)
          }
        } catch {
          // font info is optional
        }
        list.push({ ...g, key: `${pageNum - 1}:${i}`, str: it.str, font: guessFont(tc.styles[it.fontName]?.fontFamily, bold) })
      })
      setRuns({ page: pageNum, list })
    })()
    return () => {
      cancelled = true
    }
  }, [doc, pageNum, boxWidth])

  function toPoints(e: React.PointerEvent | React.MouseEvent) {
    const r = boxRef.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }

  function onPageClick(e: React.MouseEvent) {
    if (drag.current) return
    const p = toPoints(e)
    if (mode === 'text' && text.trim()) {
      const id = crypto.randomUUID()
      setItems((c) => [...c, { id, kind: 'text', page: pageNum - 1, x: p.x, y: p.y - size / 2, text: text.trim(), size, color }])
      setSelected(id)
      setText('')
      setMode('none')
      setResult(null)
    } else if (mode === 'sign' && signature) {
      const w = Math.min(160, pageSize.w * 0.4)
      const h = (w * signature.height) / signature.width
      const id = crypto.randomUUID()
      setItems((c) => [...c, { id, kind: 'image', page: pageNum - 1, x: p.x - w / 2, y: p.y - h / 2, w, h, dataUrl: signature.dataUrl }])
      setSelected(id)
      setMode('none')
      setResult(null)
    } else {
      setSelected(null)
    }
  }

  function startDrag(e: React.PointerEvent, it: Item) {
    e.stopPropagation()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    const p = toPoints(e)
    drag.current = { id: it.id, dx: p.x - it.x, dy: p.y - it.y }
    setSelected(it.id)
  }
  function onDrag(e: React.PointerEvent) {
    const d = drag.current
    if (!d) return
    const p = toPoints(e)
    setResult(null)
    setItems((c) =>
      c.map((it) =>
        it.id === d.id
          ? { ...it, x: Math.max(0, Math.min(pageSize.w - 10, p.x - d.dx)), y: Math.max(0, Math.min(pageSize.h - 10, p.y - d.dy)) }
          : it,
      ),
    )
  }
  function endDrag() {
    // keep the flag for one tick so the click that follows a drag is ignored
    setTimeout(() => (drag.current = null), 0)
  }

  /** Read background + text colour of a run from the rendered page. */
  function sampleColors(run: Run): { bg: RGB; fg: RGB } {
    const fallback: { bg: RGB; fg: RGB } = { bg: [1, 1, 1], fg: [0.07, 0.07, 0.07] }
    const c = canvasRef.current
    if (!c) return fallback
    const k = c.width / pageSize.w // canvas px per point
    const x0 = Math.max(0, Math.floor((run.box.x - 1) * k))
    const y0 = Math.max(0, Math.floor((run.box.y - 1) * k))
    const x1 = Math.min(c.width, Math.ceil((run.box.x + run.box.w + 1) * k))
    const y1 = Math.min(c.height, Math.ceil((run.box.y + run.box.h + 1) * k))
    if (x1 - x0 < 3 || y1 - y0 < 3) return fallback
    try {
      const data = c.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data
      return pickColors(data, x1 - x0, y1 - y0)
    } catch {
      return fallback
    }
  }

  function openEditor(run: Run) {
    setSelected(null)
    setEditing({ run, value: edits[run.key]?.text ?? run.str })
  }

  function applyEdit() {
    if (!editing) return
    const { run, value } = editing
    const bad = findUnsupported(value)
    if (bad) {
      setEditing({ ...editing, error: `"${bad}" can't be written yet. Use English or Tamil letters, numbers and common symbols.` })
      return
    }
    setResult(null)
    setEdits((all) => {
      const next = { ...all }
      if (value === run.str) delete next[run.key] // back to the original
      else {
        const prev = all[run.key]
        const { bg, fg } = prev ? { bg: prev.bg, fg: prev.fg } : sampleColors(run)
        next[run.key] = { run, page: prev?.page ?? pageNum - 1, text: value, bg, fg }
      }
      return next
    })
    setEditing(null)
  }

  function restoreEdit(key: string) {
    setResult(null)
    setEdits((all) => {
      const next = { ...all }
      delete next[key]
      return next
    })
    setEditing(null)
  }

  function resizeSelected(factor: number) {
    setResult(null)
    setItems((c) =>
      c.map((it) => {
        if (it.id !== selected) return it
        if (it.kind === 'text') return { ...it, size: Math.max(6, Math.min(72, Math.round(it.size * factor))) }
        return { ...it, w: it.w * factor, h: it.h * factor }
      }),
    )
  }

  async function save() {
    if (!file) return
    await task.run('Saving PDF…', async () => {
      const edited: Overlay[] = Object.values(edits).flatMap(({ run, page, text, bg, fg }) => [
        { kind: 'rect', page, ...run.box, color: bg } as Overlay,
        ...(text.trim()
          ? [{ kind: 'text', page, x: run.baseX, y: run.baseY - run.size * BASELINE_RATIO, text, size: run.size, color: fg, font: run.font } as Overlay]
          : []),
      ])
      const added: Overlay[] = items.map((it) =>
        it.kind === 'text'
          ? { kind: 'text', page: it.page, x: it.x, y: it.y, text: it.text, size: it.size, color: COLORS[it.color] }
          : { kind: 'image', page: it.page, x: it.x, y: it.y, w: it.w, h: it.h, png: dataUrlToBytes(it.dataUrl) },
      )
      const all = [...edited, ...added]
      const tamil = all.some((o) => o.kind === 'text' && needsTamilFont(o.text))
      setResult(await applyOverlays(file.bytes, all, tamil ? await loadTamilFonts() : {}))
    })
  }

  const pageItems = items.filter((i) => i.page === pageNum - 1)
  const pageEdits = Object.values(edits).filter((e) => e.page === pageNum - 1)
  const pageRuns = runs.page === pageNum ? runs.list : []
  const changeCount = items.length + Object.keys(edits).length

  return (
    <ToolShell art={<ToolArt kind="edit" label="A line of text being changed and a signature being drawn" />} title="Edit text & sign" subtitle="Change existing text, add notes and sign documents" onBack={onBack}>
      {!doc || !file ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <div className="toolbar">
            <div className="row">
              <input
                className="grow"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setMode(e.target.value.trim() ? 'text' : 'none')
                }}
                placeholder="Type text, then tap on the page"
              />
              <select value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Font size">
                {[10, 12, 14, 18, 24, 32].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <div className="swatches">
                {Object.keys(COLORS).map((c) => (
                  <button key={c} className={`swatch ${color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Color ${c}`} />
                ))}
              </div>
            </div>
            <div className="row">
              <button className={`btn secondary ${mode === 'edit' ? 'active' : ''}`} onClick={() => setMode(mode === 'edit' ? 'none' : 'edit')}>
                <IconEdit /> Edit text
              </button>
              <button className={`btn secondary ${mode === 'text' ? 'active' : ''}`} onClick={() => setMode('text')} disabled={!text.trim()}>
                <IconType /> Place text
              </button>
              <button
                className={`btn secondary ${mode === 'sign' ? 'active' : ''}`}
                onClick={() => (signature ? setMode('sign') : setShowPad(true))}
              >
                <IconSignature /> {signature ? 'Place signature' : 'Create signature'}
              </button>
              {signature && (
                <button className="link" onClick={() => setShowPad(true)}>
                  Redraw
                </button>
              )}
            </div>
            {mode === 'edit' ? (
              <p className="hint">
                {pageRuns.length
                  ? 'Tap any highlighted text to change it. Leave it empty to erase it.'
                  : 'No editable text on this page. It may be a scanned image.'}
              </p>
            ) : (
              mode !== 'none' && <p className="hint">Tap on the page where you want the {mode === 'text' ? 'text' : 'signature'}.</p>
            )}
          </div>

          <div
            ref={boxRef}
            className={`page-canvas ${mode === 'text' || mode === 'sign' ? 'placing' : ''}`}
            style={{ height: boxWidth ? pageSize.h * scale : undefined }}
            onClick={onPageClick}
            onPointerMove={onDrag}
            onPointerUp={endDrag}
          >
            {pageImg && <img src={pageImg} alt={`Page ${pageNum}`} draggable={false} />}
            {pageEdits.map(({ run, text, bg, fg }) => (
              <div
                key={run.key}
                className={`text-patch ${mode === 'edit' ? 'editable' : ''}`}
                style={{ left: run.box.x * scale, top: run.box.y * scale, width: run.box.w * scale, height: run.box.h * scale, background: cssColor(bg) }}
                onClick={(e) => {
                  e.stopPropagation()
                  if (mode === 'edit') openEditor(run)
                }}
              >
                <span
                  className="overlay-text"
                  style={{
                    position: 'absolute',
                    left: (run.baseX - run.box.x) * scale,
                    top: (run.baseY - run.size * BASELINE_RATIO - run.box.y) * scale,
                    fontSize: run.size * scale,
                    height: run.size * scale,
                    color: cssColor(fg),
                    fontFamily: CSS_FONTS[run.font].family,
                    fontWeight: CSS_FONTS[run.font].weight,
                  }}
                >
                  {text}
                </span>
              </div>
            ))}
            {mode === 'edit' &&
              pageRuns
                .filter((r) => !edits[r.key])
                .map((r) => (
                  <button
                    key={r.key}
                    className="text-hit"
                    style={{ left: r.box.x * scale, top: r.box.y * scale, width: r.box.w * scale, height: r.box.h * scale }}
                    onClick={(e) => {
                      e.stopPropagation()
                      openEditor(r)
                    }}
                    aria-label={`Edit "${r.str}"`}
                  />
                ))}
            {pageItems.map((it) => (
              <div
                key={it.id}
                className={`overlay ${selected === it.id ? 'selected' : ''}`}
                style={{
                  left: it.x * scale,
                  top: it.y * scale,
                  ...(it.kind === 'image' ? { width: it.w * scale, height: it.h * scale } : {}),
                }}
                onPointerDown={(e) => startDrag(e, it)}
                onClick={(e) => e.stopPropagation()}
              >
                {it.kind === 'text' ? (
                  <span
                    className="overlay-text"
                    // line-height 1 + Arial/Helvetica puts the baseline ~BASELINE_RATIO down,
                    // which matches where the PDF text is drawn
                    style={{ fontSize: it.size * scale, color: it.color, height: it.size * scale }}
                  >
                    {it.text}
                  </span>
                ) : (
                  <img src={it.dataUrl} alt="Signature" draggable={false} />
                )}
                {selected === it.id && (
                  <div className="overlay-tools" onPointerDown={(e) => e.stopPropagation()}>
                    <button onClick={() => resizeSelected(0.85)} aria-label="Smaller">−</button>
                    <button onClick={() => resizeSelected(1.18)} aria-label="Bigger">+</button>
                    <button
                      className="danger"
                      onClick={(e) =>
                        removeAnimated(e, '.overlay', () => {
                          setItems((c) => c.filter((x) => x.id !== it.id))
                          setSelected(null)
                          setResult(null)
                        })
                      }
                      aria-label="Delete"
                    >
                      ×
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="row pager">
            <button className="icon-btn" disabled={pageNum <= 1} onClick={() => setPageNum((p) => p - 1)} aria-label="Previous page">
              ‹
            </button>
            <span>
              Page {pageNum} / {doc.numPages}
            </span>
            <button className="icon-btn" disabled={pageNum >= doc.numPages} onClick={() => setPageNum((p) => p + 1)} aria-label="Next page">
              ›
            </button>
          </div>

          <div className="row sticky-actions">
            <button className="btn secondary" onClick={() => { setDoc(null); setFile(null); setEdits({}); setEditing(null) }}>
              Change file
            </button>
            <button className="btn" onClick={save} disabled={changeCount === 0 || !!task.busy}>
              Save PDF ({changeCount})
            </button>
          </div>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {result && file && <ResultCard bytes={result} name={outName(file.name, 'edited')} />}
      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Edit text</h2>
            <p className="hint">Original: “{editing.run.str}”</p>
            <input
              autoFocus
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value, error: undefined })}
              onKeyDown={(e) => e.key === 'Enter' && applyEdit()}
              placeholder="Leave empty to erase"
            />
            {editing.error && <p className="error-text">{editing.error}</p>}
            <div className="row">
              {edits[editing.run.key] && (
                <button className="link" onClick={() => restoreEdit(editing.run.key)}>
                  Restore original
                </button>
              )}
              <button className="btn secondary" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button className="btn" onClick={applyEdit}>
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
      {showPad && (
        <SignaturePad
          onCancel={() => setShowPad(false)}
          onDone={(s) => {
            setSignature(s)
            setShowPad(false)
            setMode('sign')
          }}
        />
      )}
    </ToolShell>
  )
}
