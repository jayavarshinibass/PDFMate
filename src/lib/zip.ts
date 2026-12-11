/** Zip helpers for Office files (fflate, MIT). Pure, runs in Node and the browser. */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { parseXml, type XmlEl } from './xml.ts'
import type { Bytes } from './pdf.ts'

export type ZipFiles = Record<string, Uint8Array>

export function unzip(bytes: Bytes): ZipFiles {
  try {
    return unzipSync(bytes)
  } catch {
    throw new Error('This file is damaged or is not a real Office file.')
  }
}

export function readText(files: ZipFiles, path: string): string | null {
  const f = files[path]
  return f ? strFromU8(f) : null
}

export function readXml(files: ZipFiles, path: string): XmlEl | null {
  const t = readText(files, path)
  return t === null ? null : parseXml(t)
}

/** Resolve a relationship target relative to the part that owns it. */
export function resolvePart(fromPart: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const base = fromPart.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') base.pop()
    else if (seg !== '.') base.push(seg)
  }
  return base.join('/')
}

/** Relationships of a part: id -> { target path, type, external }. */
export function rels(files: ZipFiles, part: string): Map<string, { path: string; type: string; external: boolean }> {
  const dir = part.split('/').slice(0, -1).join('/')
  const name = part.split('/').pop()
  const xml = readXml(files, `${dir ? dir + '/' : ''}_rels/${name}.rels`)
  const out = new Map<string, { path: string; type: string; external: boolean }>()
  if (!xml) return out
  for (const r of xml.children) {
    if (typeof r === 'string') continue
    const external = r.attrs.TargetMode === 'External'
    out.set(r.attrs.Id, {
      path: external ? r.attrs.Target : resolvePart(part, r.attrs.Target),
      type: r.attrs.Type?.split('/').pop() ?? '',
      external,
    })
  }
  return out
}

/** Build a zip from text and binary parts. [Content_Types].xml first, as Office prefers. */
export function makeZip(parts: Record<string, string | Uint8Array>): Bytes {
  const z: Zippable = {}
  const order = Object.keys(parts).sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0))
  for (const k of order) {
    const v = parts[k]
    const data = typeof v === 'string' ? strToU8(v) : v
    // images are already compressed; store them to save time
    z[k] = [data, { level: typeof v === 'string' ? 6 : 0 }]
  }
  return zipSync(z)
}
