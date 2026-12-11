/** File-name helpers (pure, unit tested). */

/** "report.final.pdf" -> ["report.final", ".pdf"]; no extension -> [name, ""]. */
export function splitExt(name: string): [string, string] {
  const m = /^(.*?)(\.[a-z0-9]{1,5})$/i.exec(name)
  return m && m[1] ? [m[1], m[2]] : [name, '']
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/**
 * Make a name the user typed safe to save on Android, Windows, macOS and Linux. Keeps Tamil and
 * other letters; removes characters file systems refuse. `ext` is the fixed extension (".pdf").
 * Returns `fallback` when nothing usable is left.
 */
export function cleanFileName(typed: string, ext: string, fallback: string): string {
  let base = typed.normalize('NFC')
  // if they typed the extension too ("Notice.pdf"), don't double it
  if (ext && base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length)
  // control characters (tabs, new lines pasted in) become spaces
  base = [...base].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('')
  base = base
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
  // keep names short enough for every file system (counted in characters, Tamil included)
  if ([...base].length > 120) base = [...base].slice(0, 120).join('').trim()
  if (RESERVED.test(base)) base += '_'
  return (base || fallback) + ext
}
