import { useEffect, useRef, useState } from 'react'

/**
 * The home screen's signature: a 3D PDF that drops in, opens on its spine, fans its pages and
 * writes itself, while other file types fly in around it. Pure CSS 3D (transforms + opacity only),
 * so it costs no library, works offline and runs off the main thread.
 *
 * - Desktop: the document leans toward the mouse (smoothed, stops when settled).
 * - Tap / click: plays the opening again.
 * - Reduced motion: shown already open, nothing moves.
 */
export default function HeroDoc() {
  const [run, setRun] = useState(0)
  const stage = useRef<HTMLButtonElement>(null)
  const tilt = useRef<HTMLDivElement>(null)

  // lean toward the pointer, only for a real mouse and only when motion is welcome
  useEffect(() => {
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)')
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (!fine.matches || reduce.matches || !tilt.current) return
    const el = tilt.current
    let tx = 0
    let ty = 0
    let x = 0
    let y = 0
    let frame = 0
    const tick = () => {
      // critically damped follow: quick to start, no overshoot
      x += (tx - x) * 0.09
      y += (ty - y) * 0.09
      el.style.transform = `rotateX(${y.toFixed(2)}deg) rotateY(${x.toFixed(2)}deg)`
      frame = Math.abs(tx - x) + Math.abs(ty - y) > 0.02 ? requestAnimationFrame(tick) : 0
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const r = stage.current?.getBoundingClientRect()
      if (!r) return
      // distance from the document's centre, softened so the far side of the page still works
      const dx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2)))
      const dy = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2)))
      tx = dx * 14
      ty = -dy * 10
      if (!frame) frame = requestAnimationFrame(tick)
    }
    const leave = () => {
      tx = 0
      ty = 0
      if (!frame) frame = requestAnimationFrame(tick)
    }
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
      cancelAnimationFrame(frame)
    }
  }, [])

  return (
    <button ref={stage} type="button" className="doc-stage" onClick={() => setRun((n) => n + 1)} aria-label="A PDF opening. Tap to play it again.">
      <div className="doc-tilt" ref={tilt}>
        <div className="doc-float">
          {/* key: a new run remounts the document, which restarts every keyframe */}
          <div className="doc" key={run} aria-hidden="true">
            <div className="doc-page">
              <div className="dp-head">
                <span className="dp-seal" />
                <span className="dp-title tamil">தமிழ்நாடு அரசு</span>
              </div>
              <span className="dp-line w90" />
              <span className="dp-line w75" />
              <span className="dp-line w85" />
              <span className="dp-table">
                <i />
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="dp-line w60" />
              <span className="dp-line w80" />
              <svg className="dp-sign" viewBox="0 0 120 34" fill="none">
                <path d="M4 24c8-14 14-18 17-12s-6 16-2 14 10-20 15-18-2 15 3 14 8-12 12-11 1 9 5 9 9-7 14-7 4 6 9 5 12-4 20-6" pathLength="1" />
              </svg>
              <span className="dp-stamp">✓ Saved</span>
            </div>
            <div className="doc-leaf leaf-3">
              <span className="face front" />
              <span className="face back" />
            </div>
            <div className="doc-leaf leaf-2">
              <span className="face front" />
              <span className="face back" />
            </div>
            <div className="doc-leaf leaf-1">
              <span className="face front" />
              <span className="face back" />
            </div>
            <div className="doc-cover">
              <span className="face front">
                <span className="dc-badge">PDF</span>
                <span className="dc-title">PDFMate</span>
                <span className="dc-rule" />
                <span className="dc-sub">Private · Offline</span>
              </span>
              <span className="face back" />
            </div>
          </div>
          <span className="doc-chip chip-docx" key={`w${run}`} aria-hidden="true">DOCX</span>
          <span className="doc-chip chip-xlsx" key={`x${run}`} aria-hidden="true">XLSX</span>
          <span className="doc-chip chip-jpg" key={`j${run}`} aria-hidden="true">JPG</span>
        </div>
        <span className="doc-shadow" aria-hidden="true" key={`s${run}`} />
      </div>
    </button>
  )
}
