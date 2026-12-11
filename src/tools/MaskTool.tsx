import { useEffect, useMemo, useRef, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { removeAnimated } from '../components/removeFly'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { buildMaskedPdf, countLeftovers, OCR_BELOW_CHARS, scanPdf, type Found, type MaskStyle, type PageInfo } from '../lib/mask'
import { ocrPdfPage, stopOcr, type OcrProgress } from '../lib/ocr'
import { scanOcrPage, type OcrPage } from '../lib/ocrLayer'
import { imagesToPdf, type Bytes } from '../lib/pdf'
import { KIND_LABELS, type MaskBox, type SensitiveKind } from '../lib/redact'
import { openForRender, passwordProblem, prepareImage, renderPage, type PDFDocumentProxy } from '../lib/render'

type Manual = MaskBox & { id: string; page: number }
type OcrCache = Map<number, { ocr: OcrPage; pxPerPoint: number }>
const ALL_KINDS: SensitiveKind[] = ['aadhaar', 'vid', 'pan', 'mobile']

export default function MaskTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<{ name: string; bytes: Bytes } | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [needPassword, setNeedPassword] = useState<'need' | 'wrong' | null>(null)
  const [password, setPassword] = useState('')
  const [kinds, setKinds] = useState<SensitiveKind[]>(['aadhaar', 'vid'])
  const [scan, setScan] = useState<{ pages: PageInfo[]; found: Found[] } | null>(null)
  const [off, setOff] = useState<Set<string>>(new Set()) // found items the user un-ticked
  const [manual, setManual] = useState<Manual[]>([])
  const [style, setStyle] = useState<MaskStyle>('xxxx')
  const [allAsImages, setAllAsImages] = useState(false)
  const [pageNum, setPageNum] = useState(1)
  const [pageImg, setPageImg] = useState('')
  const [boxWidth, setBoxWidth] = useState(0)
  const [drawMode, setDrawMode] = useState(false)
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [result, setResult] = useState<{ bytes: Bytes; leftovers: number } | null>(null)
  const [progress, setProgress] = useState('')
  const [ocrMsg, setOcrMsg] = useState('')
  const ocrCache = useRef<OcrCache>(new Map())
  const boxRef = useRef<HTMLDivElement>(null)
  const task = useTask()

  const info = scan?.pages[pageNum - 1]
  const scale = info ? boxWidth / info.width : 1

  function reset() {
    setDoc(null)
    setScan(null)
    setOff(new Set())
    setManual([])
    setResult(null)
    setPageNum(1)
    setNeedPassword(null)
    setPassword('')
    setDrawMode(false)
    setOcrMsg('')
    ocrCache.current = new Map()
  }

  useEffect(() => () => void stopOcr(), [])

  async function open(bytes: Bytes, pw?: string) {
    try {
      const d = await openForRender(bytes, pw)
      setDoc(d)
      setNeedPassword(null)
    } catch (e) {
      const p = passwordProblem(e)
      if (!p) throw e
      setNeedPassword(p)
    }
  }

  async function pick([f]: File[]) {
    reset()
    await task.run('Opening…', async () => {
      let bytes: Bytes
      if (isPdf(f)) bytes = await readFile(f)
      else if (f.type.startsWith('image/')) bytes = await imagesToPdf([await prepareImage(f)], 'fit')
      else throw new Error('Choose a PDF or a photo of the card.')
      setFile({ name: isPdf(f) ? f.name : f.name.replace(/\.[^.]+$/, ''), bytes })
      await open(bytes)
    })
  }

  // Scan whenever the document or the chosen number types change.
  // Scanned pages (photos, scanner PDFs) are read with offline OCR once.
  useEffect(() => {
    if (!doc) return
    let cancelled = false
    const cache = ocrCache.current
    ;(async () => {
      const s = await scanPdf(doc, kinds)
      if (cancelled) return
      setScan(s)
      setResult(null)
      const todo = s.pages.filter((p) => p.textChars < OCR_BELOW_CHARS && !cache.has(p.page))
      for (const [i, p] of todo.entries()) {
        const label = todo.length > 1 ? `Reading scanned page ${i + 1} of ${todo.length}` : 'Reading the scan'
        const show = (m: OcrProgress) => !cancelled && setOcrMsg(`${label}… ${m.status === 'Reading text' ? `${Math.round(m.progress * 100)}%` : ''}`)
        show({ status: '', progress: 0 })
        const r = await ocrPdfPage(doc, p.page, 'eng', show)
        cache.set(p.page, { ocr: r.ocr, pxPerPoint: r.pxPerPoint })
        if (cancelled) return
      }
      setOcrMsg('')
      const fromScan = [...cache].flatMap(([n, r]) => scanOcrPage(n, r.ocr, r.pxPerPoint, kinds))
      if (fromScan.length) setScan({ pages: s.pages, found: [...s.found, ...fromScan].sort((a, b) => a.page - b.page) })
    })().catch((e) => {
      if (cancelled) return
      setOcrMsg('')
      task.setError(e instanceof Error ? e.message : 'Could not read this PDF')
    })
    return () => {
      cancelled = true
    }
  }, [doc, kinds]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [scan])

  useEffect(() => {
    if (!doc || !boxWidth) return
    let cancelled = false
    renderPage(doc, pageNum, boxWidth).then((c) => !cancelled && setPageImg(c.toDataURL('image/jpeg', 0.9)))
    return () => {
      cancelled = true
    }
  }, [doc, pageNum, boxWidth])

  const active = useMemo(() => (scan?.found ?? []).filter((f) => !off.has(f.id)), [scan, off])
  const total = active.length + manual.length
  const unlocated = active.filter((f) => !f.located)
  const scanned = scan ? scan.pages.some((p) => p.textChars < OCR_BELOW_CHARS) : false

  function toggle(id: string) {
    setResult(null)
    setOff((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  /* ---- drawing manual boxes (points, display frame) ---- */
  function pt(e: React.PointerEvent) {
    const r = boxRef.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }
  function down(e: React.PointerEvent) {
    if (!drawMode) return
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    const p = pt(e)
    setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })
  }
  function move(e: React.PointerEvent) {
    if (!draft) return
    const p = pt(e)
    setDraft({ ...draft, x1: p.x, y1: p.y })
  }
  function up() {
    if (!draft) return
    const x = Math.min(draft.x0, draft.x1)
    const y = Math.min(draft.y0, draft.y1)
    const w = Math.abs(draft.x1 - draft.x0)
    const h = Math.abs(draft.y1 - draft.y0)
    setDraft(null)
    if (w < 4 || h < 4) return
    setManual((m) => [...m, { id: crypto.randomUUID(), page: pageNum, x, y, w, h }])
    setResult(null)
  }

  async function save() {
    if (!file || !doc) return
    await task.run('Masking…', async () => {
      setProgress('')
      const masks = new Map<number, MaskBox[]>()
      const add = (page: number, b: MaskBox) => masks.set(page, [...(masks.get(page) ?? []), b])
      for (const f of active) f.boxes.forEach((b) => add(f.page, b))
      for (const m of manual) add(m.page, { x: m.x, y: m.y, w: m.w, h: m.h })
      const bytes = await buildMaskedPdf(file.bytes, doc, masks, { style, allAsImages }, (m) => setProgress(` ${m}`))
      setProgress(' checking the saved file')
      const check = await openForRender(bytes)
      let leftovers = await countLeftovers(check, kinds)
      // Scanned pages have no text to re-check: read the saved pages again with OCR
      for (const n of ocrCache.current.keys()) {
        setProgress(` checking page ${n} again`)
        const r = await ocrPdfPage(check, n, 'eng')
        leftovers += scanOcrPage(n, r.ocr, r.pxPerPoint, kinds).length
      }
      await check.loadingTask.destroy()
      setResult({ bytes, leftovers })
    })
  }

  const pageFound = active.filter((f) => f.page === pageNum)
  const pageOff = (scan?.found ?? []).filter((f) => f.page === pageNum && off.has(f.id))
  const pageManual = manual.filter((m) => m.page === pageNum)
  const box = (b: MaskBox) => ({ left: b.x * scale, top: b.y * scale, width: b.w * scale, height: b.h * scale })

  return (
    <ToolShell art={<ToolArt kind="mask" label="The first 8 Aadhaar digits being hidden" />} title="Mask Aadhaar" subtitle="Hide the first 8 digits before you share a copy. Works offline." onBack={onBack}>
      {!file ? (
        <>
          <FilePicker label="Choose Aadhaar PDF or photo" accept="application/pdf,.pdf,image/*" onFiles={pick} />
          <p className="hint">
            Your file never leaves this phone. Masked copies show only the last 4 digits, like UIDAI's “masked Aadhaar”.
          </p>
        </>
      ) : needPassword ? (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault()
            task.run('Opening…', () => open(file.bytes, password))
          }}
        >
          <strong>This PDF is password protected</strong>
          <p className="hint">
            For e-Aadhaar downloaded from UIDAI, the password is the first 4 letters of your name in CAPITALS followed by
            your year of birth, e.g. <code>SURE1990</code>.
          </p>
          <input autoFocus type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" />
          {needPassword === 'wrong' && <p className="error-text">Wrong password, try again.</p>}
          <div className="row">
            <button type="button" className="btn secondary" onClick={() => (reset(), setFile(null))}>
              Cancel
            </button>
            <button className="btn" disabled={!password || !!task.busy}>
              Open
            </button>
          </div>
        </form>
      ) : doc && scan ? (
        <>
          <div className="file-bar">
            <strong className="ellipsis">{file.name}</strong>
            <button className="link" onClick={() => (reset(), setFile(null))}>
              Change
            </button>
          </div>

          <div className="panel">
            <span className="muted">Find and hide</span>
            <div className="chips">
              {ALL_KINDS.map((k) => (
                <button
                  key={k}
                  className={`chip ${kinds.includes(k) ? 'on' : ''}`}
                  onClick={() => setKinds((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))}
                  aria-pressed={kinds.includes(k)}
                >
                  {kinds.includes(k) ? '✓ ' : ''}
                  {KIND_LABELS[k]}
                </button>
              ))}
            </div>

            {ocrMsg ? (
              <p className="hint">
                <span className="spinner" /> {ocrMsg}
              </p>
            ) : null}
            {scan.found.length > 0 ? (
              <ul className="found-list">
                {scan.found.map((f) => (
                  <li key={f.id}>
                    <label className="check">
                      <input type="checkbox" checked={!off.has(f.id)} onChange={() => toggle(f.id)} />
                      <span>
                        <strong className="mono">{f.masked}</strong>
                        <span className="muted">
                          {' '}
                          · {f.label} · page {f.page}
                        </span>
                        {!f.located && <span className="error-text"> · couldn't place it, use Draw box</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              !ocrMsg && (
                <p className="hint">
                  {scanned
                    ? 'Read the scan but found no number. If you can see one (blurry photo?), cover the first 8 digits with “Draw box”.'
                    : 'No numbers found. If you can see one on the page, cover it with “Draw box”.'}
                </p>
              )
            )}
            {scanned && scan.found.some((f) => f.source === 'ocr') && (
              <p className="hint">Numbers read from a scan: check that each box covers the digits. Adjust with “Draw box” if needed.</p>
            )}
          </div>

          <div className="row">
            <button className={`btn secondary ${drawMode ? 'active' : ''}`} onClick={() => setDrawMode((d) => !d)}>
              ▭ {drawMode ? 'Drawing… (tap to stop)' : 'Draw box'}
            </button>
            <div className="segmented grow" role="radiogroup" aria-label="Mask style">
              <button className={style === 'xxxx' ? 'on' : ''} onClick={() => (setStyle('xxxx'), setResult(null))}>
                XXXX
              </button>
              <button className={style === 'black' ? 'on' : ''} onClick={() => (setStyle('black'), setResult(null))}>
                ■ Black
              </button>
            </div>
          </div>
          {drawMode && <p className="hint">Drag on the page to cover anything else, like a photo or QR code.</p>}

          <div
            ref={boxRef}
            className={`page-canvas ${drawMode ? 'placing' : ''}`}
            style={{ height: info && boxWidth ? info.height * scale : undefined, touchAction: drawMode ? 'none' : 'pan-y' }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
          >
            {pageImg && <img src={pageImg} alt={`Page ${pageNum}`} draggable={false} />}
            {pageFound.flatMap((f) =>
              f.boxes.map((b, i) => (
                <button
                  key={`${f.id}-${i}`}
                  className={`mask-box ${style} ${b.text ? '' : 'solid'}`}
                  style={box(b)}
                  onClick={() => !drawMode && toggle(f.id)}
                  aria-label={`Masked: ${f.masked}. Tap to keep visible`}
                >
                  {style === 'xxxx' && b.text && <MaskText box={b} />}
                </button>
              )),
            )}
            {pageOff.flatMap((f) =>
              f.boxes.map((b, i) => (
                <button
                  key={`${f.id}-off-${i}`}
                  className="mask-box off"
                  style={box(b)}
                  onClick={() => !drawMode && toggle(f.id)}
                  aria-label={`Not masked: ${f.masked}. Tap to mask`}
                />
              )),
            )}
            {pageManual.map((m) => (
              <div key={m.id} className="mask-box solid" style={box(m)}>
                <button
                  className="mask-del"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => removeAnimated(e, '.mask-box', () => (setManual((all) => all.filter((x) => x.id !== m.id)), setResult(null)))}
                  aria-label="Remove box"
                >
                  ×
                </button>
              </div>
            ))}
            {draft && (
              <div
                className="mask-box draft"
                style={box({ x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), w: Math.abs(draft.x1 - draft.x0), h: Math.abs(draft.y1 - draft.y0) })}
              />
            )}
          </div>

          {doc.numPages > 1 && (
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
          )}

          <label className="check">
            <input type="checkbox" checked={allAsImages} onChange={(e) => (setAllAsImages(e.target.checked), setResult(null))} />
            Save every page as an image (safest: removes all hidden text and form data)
          </label>
          <p className="hint">
            Pages with masks are saved as images, so the hidden digits are really removed, not just covered. QR codes and
            photos are not changed. Cover them with “Draw box” if you need to.
          </p>
          {unlocated.length > 0 && (
            <p className="status error">
              {unlocated.length} number(s) found but not placed on the page. Cover them with “Draw box” before saving.
            </p>
          )}

          <button className="btn wide" disabled={total === 0 || !!task.busy || !!ocrMsg} onClick={save}>
            Mask &amp; save ({total})
          </button>
        </>
      ) : null}

      <Status busy={task.busy && task.busy + progress} error={task.error} />
      {result && file && (
        <>
          <ResultCard
            bytes={result.bytes}
            name={outName(file.name, 'masked')}
            note={
              result.leftovers === 0 ? (
                <span className="ok-text">{off.size ? '✓ ticked numbers removed' : '✓ checked: no full numbers left'}</span>
              ) : (
                <span className="error-text">{result.leftovers} still readable</span>
              )
            }
          />
          {result.leftovers > 0 && (
            <p className="status error">
              The saved file still has {result.leftovers} readable number(s), probably ones you un-ticked. Tick them or
              turn on “Save every page as an image”, then save again.
            </p>
          )}
        </>
      )}
    </ToolShell>
  )
}

/** "XXXX XXXX" squeezed to fit its box, exactly like the saved file draws it. */
function MaskText({ box: b }: { box: MaskBox }) {
  const size = b.size ?? b.h / 1.25
  // Helvetica advance widths: X 0.667, space 0.278, digits/other ~0.556
  const est = [...(b.text ?? '')].reduce((w, ch) => w + (ch === 'X' ? 0.667 : ch === ' ' ? 0.278 : 0.556), 0) * size
  const fit = est > b.w * 0.96
  return (
    <svg width="100%" height="100%" viewBox={`0 0 ${b.w} ${b.h}`} preserveAspectRatio="none" aria-hidden>
      <text
        x={b.w / 2}
        y={0.95 * size}
        fontSize={size}
        textAnchor="middle"
        fill="currentColor"
        {...(fit ? { textLength: b.w * 0.94, lengthAdjust: 'spacingAndGlyphs' } : {})}
      >
        {b.text}
      </text>
    </svg>
  )
}
