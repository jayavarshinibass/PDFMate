import { useEffect, useRef, useState } from 'react'
import ToolArt from '../components/ToolArt'
import { PasswordField, QuadCrop } from '../components/crop'
import { IconRotate } from '../components/icons'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, readFile } from '../lib/files'
import { CARD, cardsToA4, type CardLayout } from '../lib/idcard'
import type { Bytes } from '../lib/pdf'
import { findPage, loadPhoto, straighten, type Photo } from '../lib/photo'
import { openForRender, passwordProblem, renderPage } from '../lib/render'
import type { Enhance, Quad } from '../lib/scan'

type Which = 'front' | 'back'
type Side = Photo & { quad: Quad; turns: number }
type Pending = { which: Which; bytes: Bytes; problem: 'need' | 'wrong' }

const CARD_ASPECT = CARD.w / CARD.h

/** A card-shaped box in the middle of a picture, for PDFs where edge-finding has nothing to go on. */
function middleCard(img: Photo['img']): Quad {
  const w = Math.min(0.8, (0.8 * img.height * CARD_ASPECT) / img.width)
  const h = (w * img.width) / CARD_ASPECT / img.height
  const x = (1 - w) / 2
  const y = (1 - h) / 2
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]
}

async function pdfToPhoto(bytes: Bytes, password?: string): Promise<Photo> {
  const doc = await openForRender(bytes, password)
  try {
    const canvas = await renderPage(doc, 1, 1100)
    const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not read this PDF.'))), 'image/png'))
    return await loadPhoto(blob, 2400)
  } finally {
    await doc.loadingTask.destroy()
  }
}

export default function IdCardTool({ onBack }: { onBack: () => void }) {
  const [sides, setSides] = useState<Record<Which, Side | null>>({ front: null, back: null })
  const [noBack, setNoBack] = useState(false)
  const [editing, setEditing] = useState<Which | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [password, setPassword] = useState('')
  const [lastPdf, setLastPdf] = useState<{ bytes: Bytes; password?: string } | null>(null)
  const [layout, setLayout] = useState<CardLayout['layout']>('stack')
  const [copies, setCopies] = useState<CardLayout['copies']>(1)
  const [cutLines, setCutLines] = useState(true)
  const [look, setLook] = useState<Enhance>('original')
  const [result, setResult] = useState<Bytes | null>(null)
  const task = useTask()

  const live = useRef(sides)
  useEffect(() => {
    live.current = sides
  })
  useEffect(
    () => () => {
      for (const s of Object.values(live.current)) if (s) URL.revokeObjectURL(s.url)
    },
    [],
  )

  function setSide(which: Which, side: Side | null) {
    setSides((s) => {
      const old = s[which]
      if (old && old !== side && old.url !== side?.url) URL.revokeObjectURL(old.url)
      return { ...s, [which]: side }
    })
    setResult(null)
  }

  async function openPdf(which: Which, bytes: Bytes, pw?: string) {
    try {
      const photo = await pdfToPhoto(bytes, pw)
      setPending(null)
      setPassword('')
      setLastPdf({ bytes, password: pw })
      setSide(which, { ...photo, quad: middleCard(photo.img), turns: 0 })
      setEditing(which) // a PDF page holds more than the card: go straight to choosing the card
    } catch (e) {
      const p = passwordProblem(e)
      if (!p) throw e
      setPending({ which, bytes, problem: pw ? 'wrong' : p })
    }
  }

  const pick = (which: Which) => async ([f]: File[]) => {
    await task.run('Opening…', async () => {
      if (isPdf(f)) return openPdf(which, await readFile(f))
      if (!f.type.startsWith('image/')) throw new Error('Choose a photo or PDF of the card.')
      const photo = await loadPhoto(f)
      setSide(which, { ...photo, quad: findPage(photo.img), turns: 0 })
    })
  }

  async function make() {
    const front = sides.front
    if (!front) return
    await task.run('Making the A4 page…', async () => {
      const shot = async (s: Side) =>
        (await straighten(s.img, s.quad, { mode: look, turns: s.turns, aspect: s.turns % 2 ? 1 / CARD_ASPECT : CARD_ASPECT, maxSide: 1400, quality: 0.9 })).jpeg
      const back = !noBack && sides.back ? await shot(sides.back) : null
      setResult(await cardsToA4(await shot(front), back, { layout, copies, cutLines }))
    })
  }

  const edit = editing && sides[editing]
  if (editing && edit)
    return (
      <ToolShell title={`Mark the ${editing} of the card`} subtitle="Drag the four dots onto the corners of the card" onBack={() => setEditing(null)}>
        <QuadCrop src={edit.url} quad={edit.quad} onChange={(q) => setSide(editing, { ...edit, quad: q })} label={`Card ${editing}`} />
        <div className="row">
          <button className="btn secondary" onClick={() => setSide(editing, { ...edit, quad: findPage(edit.img) })}>
            Find edges again
          </button>
          <button className="btn" onClick={() => setEditing(null)}>
            Done
          </button>
        </div>
      </ToolShell>
    )

  const slot = (which: Which) => {
    const s = sides[which]
    const title = which === 'front' ? 'Front side' : 'Back side'
    if (s)
      return (
        <figure className="id-slot">
          <button className="scan-thumb" onClick={() => setEditing(which)} aria-label={`${title}: adjust corners`}>
            <img src={s.url} alt="" style={{ rotate: `${s.turns * 90}deg` }} />
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" style={{ rotate: `${s.turns * 90}deg` }}>
              <polygon points={s.quad.map((q) => `${q.x},${q.y}`).join(' ')} vectorEffect="non-scaling-stroke" />
            </svg>
          </button>
          <figcaption>
            <span>{title}</span>
            <button className="icon-btn" aria-label={`Turn the ${which}`} onClick={() => setSide(which, { ...s, turns: (s.turns + 1) % 4 })}>
              <IconRotate />
            </button>
            <button className="link" onClick={() => setSide(which, null)}>
              Change
            </button>
          </figcaption>
        </figure>
      )
    return (
      <div className="id-slot empty">
        <strong>{title}</strong>
        <FilePicker label={`Choose ${which}`} accept="image/*,application/pdf,.pdf" onFiles={pick(which)} variant="small" />
        {which === 'back' && lastPdf && (
          <button className="link" onClick={() => task.run('Opening…', () => openPdf('back', lastPdf.bytes, lastPdf.password))}>
            Use the same PDF (e-Aadhaar)
          </button>
        )}
      </div>
    )
  }

  return (
    <ToolShell
      art={<ToolArt kind="idcard" label="Front and back of an ID card placed on an A4 sheet" />}
      title="ID card copy"
      subtitle="Front and back of Aadhaar, PAN, voter ID or licence on one A4 page, at real card size"
      onBack={onBack}
    >
      {pending ? (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault()
            if (password) task.run('Opening…', () => openPdf(pending.which, pending.bytes, password))
          }}
        >
          <strong>This PDF is password protected</strong>
          <p className="hint">
            e-Aadhaar: first 4 letters of your name in CAPITALS + year of birth, e.g. <code>SURE1990</code>.
          </p>
          <PasswordField label="Password" value={password} onChange={setPassword} invalid={pending.problem === 'wrong'} autoFocus />
          {pending.problem === 'wrong' && <p className="error-text">Wrong password, try again.</p>}
          <div className="row">
            <button type="button" className="btn secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button className="btn" disabled={!password || !!task.busy}>
              Open
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="id-slots">
            {slot('front')}
            {!noBack && slot('back')}
          </div>
          <label className="check">
            <input type="checkbox" checked={noBack} onChange={(e) => (setNoBack(e.target.checked), setResult(null))} />
            Only the front (no back side)
          </label>
          <p className="hint">Take each photo on a dark surface, straight from above. Tap a side to fix its corners.</p>

          <div className="panel">
            {!noBack && (
              <div className="segmented" role="radiogroup" aria-label="Where the back goes">
                {(
                  [
                    ['stack', 'Back below front'],
                    ['side', 'Back next to front'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} role="radio" aria-checked={layout === id} className={layout === id ? 'on' : ''} onClick={() => (setLayout(id), setResult(null))}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            <span className="muted">Copies on the page</span>
            <div className="chips">
              {([1, 2, 4] as const).map((n) => (
                <button key={n} className={`chip ${copies === n ? 'on' : ''}`} onClick={() => (setCopies(n), setResult(null))}>
                  {n}
                </button>
              ))}
            </div>
            <div className="chips" role="radiogroup" aria-label="Look">
              {(
                [
                  ['original', 'Colour'],
                  ['gray', 'Grey (Xerox)'],
                ] as const
              ).map(([id, label]) => (
                <button key={id} role="radio" aria-checked={look === id} className={`chip ${look === id ? 'on' : ''}`} onClick={() => (setLook(id), setResult(null))}>
                  {label}
                </button>
              ))}
            </div>
            <label className="check">
              <input type="checkbox" checked={cutLines} onChange={(e) => (setCutLines(e.target.checked), setResult(null))} />
              Dotted cut lines
            </label>
          </div>
          <p className="hint">Print at “Actual size” (100%), not “Fit to page”, so the card comes out 8.56 × 5.4 cm.</p>
          <button className="btn wide" disabled={!sides.front || !!task.busy} onClick={make}>
            Make A4 page
          </button>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {result && <ResultCard bytes={result} name="id-card-copy.pdf" />}
    </ToolShell>
  )
}
