import { useState, type ComponentType } from 'react'
import { getThemePref, setThemePref, type ThemePref } from '../lib/theme'
import { IconAuto, IconMoon, IconSun } from './icons'

const THEMES: { pref: ThemePref; label: string; Icon: ComponentType }[] = [
  { pref: 'system', label: 'Auto', Icon: IconAuto },
  { pref: 'light', label: 'Light', Icon: IconSun },
  { pref: 'dark', label: 'Dark', Icon: IconMoon },
]

/** Cycles Auto (follow phone) → Light → Dark. */
export default function ThemeButton() {
  const [pref, setPref] = useState<ThemePref>(getThemePref)
  const i = THEMES.findIndex((t) => t.pref === pref)
  const cur = THEMES[i]
  const next = THEMES[(i + 1) % THEMES.length]
  return (
    <button
      className="icon-btn theme-btn"
      aria-label={`Theme: ${cur.label}. Switch to ${next.label}`}
      title={`Theme: ${cur.label}`}
      onClick={() => {
        setThemePref(next.pref)
        setPref(next.pref)
      }}
    >
      <cur.Icon />
      <span className="theme-label">{cur.label}</span>
    </button>
  )
}
