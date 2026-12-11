import { useEffect, useRef, useState } from 'react'

export interface Signature {
  dataUrl: string
  width: number
  height: number
}

/** Draw a signature with finger/mouse. Returns a trimmed transparent PNG. */
export default function SignaturePad(props: { onDone: (s: Signature) => void; onCancel: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)
  const [empty, setEmpty] = useState(true)
  const [color, setColor] = useState('#111111')

  useEffect(() => {
    const c = canvasRef.current!
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const rect = c.getBoundingClientRect()
    c.width = rect.width * dpr
    c.height = rect.height * dpr
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 2.5
  }, [])

  function point(e: React.PointerEvent) {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function down(e: React.PointerEvent) {
    canvasRef.current!.setPointerCapture(e.pointerId)
    drawing.current = true
    last.current = point(e)
  }
  function move(e: React.PointerEvent) {
    if (!drawing.current || !last.current) return
    const ctx = canvasRef.current!.getContext('2d')!
    const p = point(e)
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.moveTo(last.current.x, last.current.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    last.current = p
    setEmpty(false)
  }
  function up() {
    drawing.current = false
    last.current = null
  }

  function clear() {
    const c = canvasRef.current!
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setEmpty(true)
  }

  function done() {
    const c = canvasRef.current!
    const ctx = c.getContext('2d')!
    const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height)
    let minX = width, minY = height, maxX = 0, maxY = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 10) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return
    const pad = 6
    minX = Math.max(0, minX - pad)
    minY = Math.max(0, minY - pad)
    maxX = Math.min(width - 1, maxX + pad)
    maxY = Math.min(height - 1, maxY + pad)
    const w = maxX - minX + 1
    const h = maxY - minY + 1
    const out = document.createElement('canvas')
    out.width = w
    out.height = h
    out.getContext('2d')!.drawImage(c, minX, minY, w, h, 0, 0, w, h)
    props.onDone({ dataUrl: out.toDataURL('image/png'), width: w, height: h })
  }

  return (
    <div className="modal-backdrop" onClick={props.onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Draw your signature</h2>
        <canvas
          ref={canvasRef}
          className="sig-canvas"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        <div className="row">
          <div className="swatches">
            {['#111111', '#1a3fbf'].map((c) => (
              <button
                key={c}
                className={`swatch ${color === c ? 'on' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
                aria-label={c === '#111111' ? 'Black ink' : 'Blue ink'}
              />
            ))}
          </div>
          <button className="btn secondary" onClick={clear}>
            Clear
          </button>
          <button className="btn secondary" onClick={props.onCancel}>
            Cancel
          </button>
          <button className="btn" onClick={done} disabled={empty}>
            Use
          </button>
        </div>
      </div>
    </div>
  )
}
