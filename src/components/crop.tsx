import { useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react'
import type { CropRect, Pt, Quad } from '../lib/scan'

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))

/** Position of a pointer inside an element, as fractions 0..1. */
function fracOf(e: { clientX: number; clientY: number }, el: HTMLElement): Pt {
  const r = el.getBoundingClientRect()
  return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
}

const CORNER_NAMES = ['top-left', 'top-right', 'bottom-right', 'bottom-left']

/**
 * A photo with four draggable corner handles: drag each one onto a corner of the page or card.
 * Corners are fractions of the picture (0..1), clockwise from the top-left.
 */
export function QuadCrop(props: { src: string; quad: Quad; onChange: (q: Quad) => void; label?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState(-1)
  const q = props.quad
  const move = (i: number, p: Pt) => {
    const next = [...q] as Quad
    next[i] = p
    props.onChange(next)
  }
  const onKey = (i: number) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (!d) return
    e.preventDefault()
    move(i, { x: clamp(q[i].x + d[0]), y: clamp(q[i].y + d[1]) })
  }
  return (
    <div className="qc" ref={box}>
      <img src={props.src} alt={props.label ?? 'Photo to crop'} draggable={false} />
      <svg className="qc-shade" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        <path fillRule="evenodd" d={`M0 0H1V1H0Z M${q.map((p) => `${p.x} ${p.y}`).join(' L')}Z`} />
        <polygon points={q.map((p) => `${p.x},${p.y}`).join(' ')} vectorEffect="non-scaling-stroke" />
      </svg>
      {q.map((p, i) => (
        <button
          key={i}
          type="button"
          className={`qc-handle ${drag === i ? 'on' : ''}`}
          style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
          aria-label={`Move the ${CORNER_NAMES[i]} corner (arrow keys)`}
          onKeyDown={onKey(i)}
          onPointerDown={(e: RPointerEvent) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setDrag(i)
          }}
          onPointerMove={(e) => drag === i && box.current && move(i, fracOf(e, box.current))}
          onPointerUp={() => setDrag(-1)}
          onPointerCancel={() => setDrag(-1)}
        />
      ))}
    </div>
  )
}

/**
 * A crop box with a fixed shape (passport photo, signature): drag it to move, drag the corner to
 * resize. Everything is in fractions of the picture.
 */
export function RectCrop(props: {
  src: string
  imgW: number
  imgH: number
  aspect: number
  rect: CropRect
  onChange: (r: CropRect) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const start = useRef<{ p: Pt; r: CropRect; mode: 'move' | 'size' } | null>(null)
  const { rect: r, imgW, imgH, aspect } = props

  const sized = (w: number, from: CropRect): CropRect => {
    // keep the shape: h follows w; stay inside the picture
    let nw = clamp(w, 0.08, 1)
    let nh = (nw * imgW) / aspect / imgH
    if (nh > 1) {
      nh = 1
      nw = (nh * imgH * aspect) / imgW
    }
    return { x: clamp(from.x, 0, 1 - nw), y: clamp(from.y, 0, 1 - nh), w: nw, h: nh }
  }
  const down = (mode: 'move' | 'size') => (e: RPointerEvent) => {
    if (!box.current) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { p: fracOf(e, box.current), r, mode }
  }
  const moveTo = (e: RPointerEvent) => {
    const s = start.current
    if (!s || !box.current) return
    const p = fracOf(e, box.current)
    const dx = p.x - s.p.x
    const dy = p.y - s.p.y
    if (s.mode === 'move') props.onChange({ ...s.r, x: clamp(s.r.x + dx, 0, 1 - s.r.w), y: clamp(s.r.y + dy, 0, 1 - s.r.h) })
    else {
      // grow by whichever direction moved more, in pixels
      const grow = Math.abs(dx * imgW) > Math.abs(dy * imgH * aspect) ? dx : (dy * imgH * aspect) / imgW
      props.onChange(sized(s.r.w + grow, s.r))
    }
  }
  const end = () => (start.current = null)
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01
    const k = e.key
    if (k === '+' || k === '=' || k === '-') {
      e.preventDefault()
      return props.onChange(sized(r.w + (k === '-' ? -step : step), r))
    }
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k]
    if (!d) return
    e.preventDefault()
    props.onChange({ ...r, x: clamp(r.x + d[0], 0, 1 - r.w), y: clamp(r.y + d[1], 0, 1 - r.h) })
  }
  const pct = (v: number) => `${v * 100}%`
  return (
    <div className="rc" ref={box}>
      <img src={props.src} alt="Photo to crop" draggable={false} />
      <div
        className="rc-box"
        role="slider"
        tabIndex={0}
        aria-label="Crop area: drag to move, drag the corner to resize (arrow keys move, + and − resize)"
        aria-valuenow={Math.round(r.w * 100)}
        style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}
        onPointerDown={down('move')}
        onPointerMove={moveTo}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={onKey}
      >
        <span className="rc-grid" />
        <span className="rc-size" onPointerDown={down('size')} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={end} />
      </div>
    </div>
  )
}

/** A password box with a show/hide toggle. */
export function PasswordField(props: {
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete?: string
  invalid?: boolean
  onEnter?: () => void
  autoFocus?: boolean
}) {
  const [show, setShow] = useState(false)
  return (
    <label className="field grow">
      <span className="muted">{props.label}</span>
      <span className="pw-row">
        <input
          type={show ? 'text' : 'password'}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && props.onEnter?.()}
          autoComplete={props.autoComplete ?? 'off'}
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={props.invalid || undefined}
          autoFocus={props.autoFocus}
        />
        <button type="button" className="link pw-eye" onClick={() => setShow((s) => !s)} aria-pressed={show}>
          {show ? 'Hide' : 'Show'}
        </button>
      </span>
    </label>
  )
}
