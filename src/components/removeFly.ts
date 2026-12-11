/**
 * Removing a file or page: a little bin pops up on the button you pressed, the item lifts, tilts and
 * drops into it, the lid shuts, and the items after it slide up into the gap (FLIP). ~0.4 s, because
 * removing is something people do often. Transform/opacity only; reduced motion = a short fade.
 *
 * Usage: onClick={(e) => removeAnimated(e, '.list-item', () => setItems(...))}
 * The state change (commit) runs when the item has gone, inside flushSync so the gap can be measured.
 */
import type { MouseEvent } from 'react'
import { flushSync } from 'react-dom'

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)'
const FLY_MS = 380

const BIN_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<g class="rf-lid"><path d="M4 7h16"/><path d="M9.5 7V4.8c0-.4.3-.8.8-.8h3.4c.5 0 .8.4.8.8V7"/></g>' +
  '<path d="M6 7.5l1 11.7c.1.9.8 1.6 1.7 1.6h6.6c.9 0 1.6-.7 1.7-1.6l1-11.7"/><path d="M10 11v6M14 11v6"/></svg>'

export function removeAnimated(e: MouseEvent<HTMLElement>, itemSelector: string, commit: () => void) {
  const button = e.currentTarget
  const item = button.closest<HTMLElement>(itemSelector)
  const parent = item?.parentElement
  if (!item || !parent || typeof document === 'undefined') return commit()
  // one at a time per list: index-based lists must not shift under a second click
  if (parent.dataset.removing) return
  parent.dataset.removing = '1'

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const others = Array.from(parent.children).filter((c) => c !== item) as HTMLElement[]
  const before = others.map((c) => c.getBoundingClientRect())

  const finish = () => {
    item.style.visibility = 'hidden'
    try {
      flushSync(commit)
    } finally {
      delete parent.dataset.removing
    }
    // if React kept this node for another item, give it back clean
    if (item.isConnected) {
      item.getAnimations().forEach((x) => x.cancel())
      item.style.removeProperty('visibility')
      item.style.removeProperty('position')
      item.style.removeProperty('z-index')
      item.style.removeProperty('pointer-events')
    }
    if (reduce) return
    // FLIP: everything after the gap slides from where it was
    const now = Array.from(parent.children) as HTMLElement[]
    now.forEach((el, k) => {
      const old = before[k]
      if (!old) return
      const r = el.getBoundingClientRect()
      const dx = old.left - r.left
      const dy = old.top - r.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 260, easing: EASE_OUT })
    })
  }

  if (reduce) {
    item.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).onfinish = finish
    return
  }

  // the bin, sitting on the pressed button
  const b = button.getBoundingClientRect()
  const bin = document.createElement('div')
  bin.className = 'rf-bin'
  bin.setAttribute('aria-hidden', 'true')
  bin.innerHTML = BIN_SVG // fixed markup, no user text
  bin.style.left = `${b.left + b.width / 2}px`
  bin.style.top = `${b.top + b.height / 2}px`
  document.body.append(bin)
  const lid = bin.querySelector<SVGGElement>('.rf-lid')!
  bin.animate([{ opacity: 0, transform: 'translate(-50%, -50%) scale(0.5)' }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' }], {
    duration: 170,
    easing: EASE_OUT,
    fill: 'both',
  })
  lid.animate([{ transform: 'rotate(0deg)' }, { transform: 'translateY(-2px) rotate(-28deg)' }], { duration: 170, easing: EASE_OUT, fill: 'forwards' })

  // the item: lift, tilt, then drop into the bin
  const r = item.getBoundingClientRect()
  const dx = b.left + b.width / 2 - (r.left + r.width / 2)
  const dy = b.top + b.height / 2 - (r.top + r.height / 2)
  const end = Math.max(0.06, Math.min(0.2, 30 / Math.max(r.width, r.height)))
  // lift above its neighbours; boxes already placed on a page (absolute) keep their position
  if (getComputedStyle(item).position === 'static') item.style.position = 'relative'
  item.style.zIndex = '5'
  item.style.pointerEvents = 'none'
  item.animate(
    [
      { transform: 'none', opacity: 1, easing: EASE_OUT },
      { transform: 'translateY(-6px) rotate(-2deg) scale(0.97)', opacity: 1, offset: 0.25, easing: EASE_IN_OUT },
      { transform: `translate(${dx * 0.85}px, ${dy * 0.85}px) rotate(10deg) scale(${end * 1.6})`, opacity: 1, offset: 0.82 },
      { transform: `translate(${dx}px, ${dy}px) rotate(14deg) scale(${end})`, opacity: 0 },
    ],
    { duration: FLY_MS, fill: 'forwards' },
  ).onfinish = () => {
    // lid shuts with a small bump, then the bin goes
    lid.animate([{ transform: 'translateY(-2px) rotate(-28deg)' }, { transform: 'rotate(0deg)' }], { duration: 150, easing: EASE_IN_OUT, fill: 'forwards' })
    bin.animate(
      [
        { transform: 'translate(-50%, -50%) scale(1)' },
        { transform: 'translate(-50%, -50%) scale(1.12, 0.9)' },
        { transform: 'translate(-50%, -50%) scale(1)' },
      ],
      { duration: 220, easing: EASE_IN_OUT, composite: 'replace' },
    )
    bin.animate([{ opacity: 1 }, { opacity: 0 }], { delay: 300, duration: 200, fill: 'forwards' }).onfinish = () => bin.remove()
    finish()
  }
}
