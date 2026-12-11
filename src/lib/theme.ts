/** Light / dark theme. The first paint is handled by the inline script in index.html; this keeps it in sync. */
export type ThemePref = 'system' | 'light' | 'dark'

const KEY = 'pdfmate-theme'
const BG = { light: '#f6f6f7', dark: '#0e0e11' } as const
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* storage blocked: follow the phone */
  }
  return 'system'
}

function resolve(pref: ThemePref): 'light' | 'dark' {
  return pref === 'system' ? (media().matches ? 'dark' : 'light') : pref
}

function apply(pref: ThemePref, animate: boolean) {
  const root = document.documentElement
  const theme = resolve(pref)
  if (root.dataset.theme === theme) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (animate && !reduce) {
    root.classList.add('theme-switching')
    window.setTimeout(() => root.classList.remove('theme-switching'), 260)
  }
  root.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG[theme])
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, pref)
  } catch {
    /* ignore */
  }
  apply(pref, true)
}

/** Follow the phone's dark-mode switch while the preference is "system". */
export function watchSystemTheme() {
  const m = media()
  const on = () => {
    if (getThemePref() === 'system') apply('system', true)
  }
  m.addEventListener('change', on)
  return () => m.removeEventListener('change', on)
}
