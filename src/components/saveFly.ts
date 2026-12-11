/**
 * "It went to your downloads": on Save, the result's file tile flies in an arc to a little
 * download badge at the top-right (where browsers show downloads). The badge gulps it, a ring
 * fills, the arrow turns into a tick and a note slides out. Plain DOM + Web Animations
 * (transform/opacity, plus a tiny SVG ring), never blocks input, cleans itself up.
 *
 * Returns finish(ok): call it when saving really ended, so a failure shows as "Not saved".
 * Text goes in with textContent only.
 */
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)'
const FLY_MS = 640

let current: { root: HTMLElement; timer: number } | null = null

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (text) e.textContent = text
  return e
}

export function playSaveFly(from: Element | null, fileName: string, native: boolean): (ok: boolean) => void {
  if (typeof document === 'undefined') return () => {}
  if (current) {
    window.clearTimeout(current.timer)
    current.root.remove()
    current = null
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const root = el('div', 'sf')
  root.setAttribute('aria-hidden', 'true')
  const dock = el('div', 'sf-dock')
  dock.innerHTML =
    '<svg class="sf-ring" viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" pathLength="1"/></svg>' +
    '<svg class="sf-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5 12 15.5l5-5M5 20h14"/></svg>' +
    '<svg class="sf-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17.5 19 7"/></svg>'
  const tip = el('div', 'sf-tip')
  const tipTitle = el('b', '', native ? 'Choose where to save' : 'Saved to Downloads')
  tip.append(tipTitle, el('span', '', fileName))
  root.append(tip, dock)
  document.body.append(root)

  const ring = dock.querySelector<SVGCircleElement>('.sf-ring circle')!
  const arrow = dock.querySelector<SVGElement>('.sf-arrow')!
  const check = dock.querySelector<SVGElement>('.sf-check')!
  const opts = (delay: number, duration: number, easing = EASE_OUT): KeyframeAnimationOptions => ({ delay, duration, easing, fill: 'both' })

  dock.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }], opts(0, reduce ? 200 : 260))

  // the flying tile: a copy of the result's icon, moved on two axes with different easing = an arc
  const arrive = reduce || !from ? 120 : FLY_MS
  if (from && !reduce) {
    const r = from.getBoundingClientRect()
    const d = dock.getBoundingClientRect()
    const dx = d.left + d.width / 2 - (r.left + r.width / 2)
    const dy = d.top + d.height / 2 - (r.top + r.height / 2)
    const x = el('div', 'sf-x')
    x.style.left = `${r.left}px`
    x.style.top = `${r.top}px`
    const y = el('div', 'sf-y')
    const tile = from.cloneNode(true) as HTMLElement
    tile.style.width = `${r.width}px`
    tile.style.height = `${r.height}px`
    tile.style.margin = '0'
    y.append(tile)
    x.append(y)
    root.insertBefore(x, dock)
    x.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${dx}px)` }], opts(0, FLY_MS, 'cubic-bezier(0.45, 0, 0.6, 1)'))
    // up fast first (ease-out on Y) while X lags behind: the tile rises and curves into the corner
    y.animate(
      [
        { transform: 'translateY(0) scale(1) rotate(0deg)', opacity: 1, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
        { transform: `translateY(${dy * 0.8}px) scale(0.85) rotate(-8deg)`, opacity: 1, offset: 0.55, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' },
        { transform: `translateY(${dy * 0.98}px) scale(0.5) rotate(-2deg)`, opacity: 1, offset: 0.88 },
        { transform: `translateY(${dy}px) scale(0.32) rotate(0deg)`, opacity: 0 },
      ],
      opts(0, FLY_MS, 'linear'),
    )
  }

  // gulp, fill the ring, arrow -> tick, note slides out
  dock.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { delay: arrive - 40, duration: 380, easing: EASE_IN_OUT })
  arrow.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(4px)' }, { transform: 'translateY(0)' }], { delay: arrive - 40, duration: 380, easing: EASE_IN_OUT })
  ring.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], opts(arrive, 460, EASE_IN_OUT))
  arrow.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.6)' }], opts(arrive + 440, 160))
  check.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }], opts(arrive + 480, 260))
  tip.animate([{ opacity: 0, transform: 'translateX(10px)' }, { opacity: 1, transform: 'translateX(0)' }], opts(arrive + 380, 260))

  const total = arrive + 2300
  root.animate([{ opacity: 1 }, { opacity: 0 }], { delay: total - 260, duration: 260, fill: 'forwards' })
  const timer = window.setTimeout(() => {
    root.remove()
    if (current?.root === root) current = null
  }, total)
  current = { root, timer }

  return (ok: boolean) => {
    if (ok || !root.isConnected) return
    root.classList.add('sf-fail')
    check.querySelector('path')?.setAttribute('d', 'M7 7l10 10M17 7 7 17') // tick becomes a cross
    tipTitle.textContent = 'Not saved'
  }
}
