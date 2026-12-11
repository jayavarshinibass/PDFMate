/**
 * "Your file went in": when files are picked or dropped, paper cards fall from the top of the
 * screen, land on a slot and slide down into it, then a tick pops. Plain DOM on <body>, so it
 * keeps playing while the tool underneath swaps from the picker to the file view. Never blocks
 * input (pointer-events: none) and removes itself after ~1.4 s. CSS lives in index.css (.fd*).
 *
 * File names go in with textContent only, never as HTML.
 */
const COLORS: Record<string, string> = {
  pdf: '#d5343a',
  doc: '#2b5cb8',
  docx: '#2b5cb8',
  odt: '#2b5cb8',
  xls: '#1d7044',
  xlsx: '#1d7044',
  ods: '#1d7044',
  csv: '#1d7044',
  ppt: '#c4502a',
  pptx: '#c4502a',
  odp: '#c4502a',
  jpg: '#b8860b',
  jpeg: '#b8860b',
  png: '#b8860b',
  webp: '#b8860b',
  heic: '#b8860b',
  bmp: '#b8860b',
  gif: '#b8860b',
  txt: '#4b5563',
}

const FALL_MS = 820
const STAGGER_MS = 90
let current: { el: HTMLElement; timer: number } | null = null

function el(tag: string, cls: string, text?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (text) e.textContent = text
  return e
}

export function playFileDrop(files: File[]) {
  if (!files.length || typeof document === 'undefined') return
  // a new pick replaces one still playing
  if (current) {
    window.clearTimeout(current.timer)
    current.el.remove()
    current = null
  }

  const shown = files.slice(0, 3)
  const end = FALL_MS + (shown.length - 1) * STAGGER_MS
  const root = el('div', 'fd')
  root.setAttribute('aria-hidden', 'true')
  root.style.setProperty('--fd-end', `${end}ms`)

  const plate = el('div', 'fd-plate')
  plate.append(el('span', 'fd-hole'))
  const done = el('span', 'fd-done', files.length > 1 ? `✓ ${files.length} files added` : '✓ Added')
  plate.append(done)

  // the well is clipped at the slot line, so a card sliding past it disappears "into" the slot
  const well = el('div', 'fd-well')
  shown.forEach((f, i) => {
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1] ?? (f.type.split('/')[1] || 'file')).toLowerCase()
    const card = el('div', 'fd-card')
    card.style.setProperty('--i', String(i))
    card.style.setProperty('--c', COLORS[ext] ?? '#4b5563')
    card.style.setProperty('--dx', `${(i - (shown.length - 1) / 2) * 16}px`)
    card.style.setProperty('--rot', `${[-7, 6, -3][i]}deg`)
    card.append(el('b', 'fd-ext', ext.toUpperCase().slice(0, 4)))
    card.append(el('span', 'fd-name', f.name))
    for (let k = 0; k < 3; k++) card.append(el('i', 'fd-line'))
    well.append(card)
  })
  if (files.length > 3) plate.append(el('span', 'fd-more', `+${files.length - 3}`))

  root.append(plate, well)
  document.body.append(root)
  const timer = window.setTimeout(() => {
    root.remove()
    if (current?.el === root) current = null
  }, end + 650)
  current = { el: root, timer }
}
