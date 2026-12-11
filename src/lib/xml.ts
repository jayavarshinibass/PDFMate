/**
 * Tiny XML reader/writer for Office files (docx/xlsx/pptx).
 * Pure TypeScript, no DOM, so it also runs in Node tests.
 * Handles elements, attributes, text, CDATA and the standard + numeric entities.
 * Namespace prefixes are kept as written ("w:p"); use local() to ignore them.
 */

export interface XmlEl {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
}
export type XmlNode = XmlEl | string

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m
    }
    return ENTITIES[e] ?? m
  })
}

export function escapeXml(s: string): string {
  return (
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // characters XML 1.0 does not allow at all
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  )
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g

export function parseXml(src: string): XmlEl {
  const root: XmlEl = { name: '#root', attrs: {}, children: [] }
  const stack: XmlEl[] = [root]
  let i = 0
  const n = src.length
  if (src.charCodeAt(0) === 0xfeff) i = 1
  while (i < n) {
    const lt = src.indexOf('<', i)
    const top = stack[stack.length - 1]
    if (lt < 0) {
      const t = src.slice(i)
      if (t) top.children.push(decodeEntities(t))
      break
    }
    if (lt > i) top.children.push(decodeEntities(src.slice(i, lt)))
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4)
      i = end < 0 ? n : end + 3
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9)
      top.children.push(src.slice(lt + 9, end < 0 ? n : end))
      i = end < 0 ? n : end + 3
    } else if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const end = src.indexOf('>', lt)
      i = end < 0 ? n : end + 1
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt)
      const name = src.slice(lt + 2, end).trim()
      // pop to the matching element (tolerates sloppy nesting)
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k
          break
        }
      }
      i = end < 0 ? n : end + 1
    } else {
      // find the end of the tag, skipping '>' inside quoted attribute values
      let j = lt + 1
      let q = ''
      for (; j < n; j++) {
        const c = src[j]
        if (q) {
          if (c === q) q = ''
        } else if (c === '"' || c === "'") q = c
        else if (c === '>') break
      }
      let body = src.slice(lt + 1, j)
      const selfClose = body.endsWith('/')
      if (selfClose) body = body.slice(0, -1)
      const sp = body.search(/\s/)
      const name = sp < 0 ? body : body.slice(0, sp)
      const attrs: Record<string, string> = {}
      if (sp >= 0) {
        for (const m of body.slice(sp).matchAll(ATTR)) attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? '')
      }
      const el: XmlEl = { name, attrs, children: [] }
      top.children.push(el)
      if (!selfClose) stack.push(el)
      i = j + 1
    }
  }
  const first = root.children.find((c): c is XmlEl => typeof c !== 'string')
  return first ?? root
}

/** Local name without the namespace prefix: "w:p" -> "p". */
export const local = (name: string) => name.slice(name.indexOf(':') + 1)

export const elements = (el: XmlEl | undefined): XmlEl[] =>
  el ? el.children.filter((c): c is XmlEl => typeof c !== 'string') : []

/** Direct children with this local name. */
export const kids = (el: XmlEl | undefined, name: string): XmlEl[] => elements(el).filter((c) => local(c.name) === name)

/** First direct child with this local name. */
export const kid = (el: XmlEl | undefined, name: string): XmlEl | undefined => elements(el).find((c) => local(c.name) === name)

/** Follow a path of local names: path(doc, 'body', 'sectPr'). */
export function path(el: XmlEl | undefined, ...names: string[]): XmlEl | undefined {
  let cur = el
  for (const nm of names) cur = kid(cur, nm)
  return cur
}

/** All descendants with this local name (document order). */
export function descendants(el: XmlEl | undefined, name: string, out: XmlEl[] = []): XmlEl[] {
  for (const c of elements(el)) {
    if (local(c.name) === name) out.push(c)
    descendants(c, name, out)
  }
  return out
}

/** Attribute by local name ("w:val" or "val"). */
export function attr(el: XmlEl | undefined, name: string): string | undefined {
  if (!el) return undefined
  if (name in el.attrs) return el.attrs[name]
  for (const k in el.attrs) if (local(k) === name) return el.attrs[k]
  return undefined
}

/**
 * A relationship id ("r:id", "r:embed"...). Never falls back to an un-prefixed attribute of the same
 * local name, because elements like <p:sldId id="256" r:id="rId2"/> carry both.
 */
export function rid(el: XmlEl | undefined, name = 'id'): string | undefined {
  if (!el) return undefined
  for (const k in el.attrs) if (k.includes(':') && local(k) === name) return el.attrs[k]
  return undefined
}

/** Concatenated text of an element and its descendants. */
export function textOf(el: XmlNode | undefined): string {
  if (el === undefined) return ''
  if (typeof el === 'string') return el
  return el.children.map(textOf).join('')
}
