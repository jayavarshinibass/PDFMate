import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatBytes, type Bytes } from '../lib/pdf'
import { saveFile } from '../lib/files'
import { cleanFileName, splitExt } from '../lib/names'
import { openForRender, renderThumb } from '../lib/render'
import { IconBack, IconEdit, IconLock, IconUpload } from './icons'
import ThemeButton from './ThemeButton'
import { playFileDrop } from './fileDrop'
import { playSaveFly } from './saveFly'
import { Capacitor } from '@capacitor/core'
import { takeHandOver } from '../lib/incoming'

/** Top bar shared by every screen: logo, optional back button, extra links, theme switch. */
export function TopBar(props: { onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="topbar-in">
        {props.onBack && (
          <button className="icon-btn back-btn" onClick={props.onBack} aria-label="Back to all tools">
            <IconBack />
          </button>
        )}
        {props.onBack ? (
          // Logo also goes home; the back button is the accessible control, so hide this one from AT
          <button className="brand" onClick={props.onBack} tabIndex={-1} aria-hidden="true">
            <img src="./favicon.svg" alt="" width={30} height={30} />
            <span>PDFMate</span>
          </button>
        ) : (
          <div className="brand">
            <img src="./favicon.svg" alt="" width={30} height={30} />
            <span>PDFMate</span>
          </div>
        )}
        {props.children}
        <ThemeButton />
      </div>
    </header>
  )
}

export function ToolShell(props: {
  title: string
  subtitle: string
  onBack: () => void
  children: ReactNode
  /** a small animated scene that acts out the tool (ToolArt) */
  art?: ReactNode
}) {
  return (
    <div className="page">
      <TopBar onBack={props.onBack} />
      <div className="tool">
        <div className="tool-hero">
          {props.art}
          <h1>{props.title}</h1>
          <p>{props.subtitle}</p>
        </div>
        <div className="tool-body">{props.children}</div>
      </div>
    </div>
  )
}

/** Does a dropped file match an <input accept> string like "application/pdf,.pdf,image/*"? */
function matchesAccept(f: File, accept: string) {
  const name = f.name.toLowerCase()
  return accept
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .some((a) => (a.startsWith('.') ? name.endsWith(a) : a.endsWith('/*') ? f.type.startsWith(a.slice(0, -1)) : f.type === a))
}

/** Only the most recently shown big picker takes window drops. */
const dropStack: symbol[] = []

export function FilePicker(props: {
  label: string
  accept: string
  multiple?: boolean
  onFiles: (files: File[]) => void
  variant?: 'big' | 'small'
  /** Words for the drop hint, e.g. "a .docx file" (guessed from accept when left out). */
  what?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const big = props.variant !== 'small'
  const [dragging, setDragging] = useState(false)
  const [dropErr, setDropErr] = useState('')
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  // Files opened with / shared to PDFMate, or dropped on the home screen, land in the first picker
  useEffect(() => {
    const { accept, multiple, onFiles } = latest.current
    const files = takeHandOver((f) => matchesAccept(f, accept))
    if (!files) return
    const chosen = multiple ? files : files.slice(0, 1)
    playFileDrop(chosen)
    onFiles(chosen)
  }, [])

  // Drag & drop anywhere on the window (desktop). Phones just use the button.
  useEffect(() => {
    if (!big) return
    const me = Symbol('picker')
    dropStack.push(me)
    let depth = 0
    const isTop = () => dropStack[dropStack.length - 1] === me
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
    const enter = (e: DragEvent) => {
      if (!isTop() || !hasFiles(e)) return
      depth++
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (!isTop() || !hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const over = (e: DragEvent) => {
      if (isTop() && hasFiles(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (!isTop() || !hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      const { accept, multiple, onFiles } = latest.current
      const all = Array.from(e.dataTransfer?.files ?? [])
      const ok = all.filter((f) => matchesAccept(f, accept))
      if (!ok.length) {
        setDropErr(all.length ? 'That file type does not work here.' : '')
        return
      }
      setDropErr('')
      const chosen = multiple ? ok : ok.slice(0, 1)
      playFileDrop(chosen)
      onFiles(chosen)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      dropStack.splice(dropStack.indexOf(me), 1)
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [big])

  const input = (
    <input
      ref={ref}
      type="file"
      hidden
      accept={props.accept}
      multiple={props.multiple}
      onChange={(e) => {
        const files = Array.from(e.target.files ?? [])
        e.target.value = '' // allow picking the same file again
        if (files.length) {
          playFileDrop(files)
          props.onFiles(files)
        }
      }}
    />
  )

  if (!big)
    return (
      <>
        {input}
        <button className="btn secondary" onClick={() => ref.current?.click()}>
          {props.label}
        </button>
      </>
    )

  const what = props.what ?? (props.accept.includes('pdf') ? (props.accept.includes('image') ? 'files' : props.multiple ? 'PDFs' : 'a PDF') : props.multiple ? 'images' : 'an image')
  return (
    <div className="picker">
      {input}
      <button className="btn pick-btn" onClick={() => ref.current?.click()}>
        <IconUpload />
        {props.label}
      </button>
      <p className="pick-sub">
        <span className="pointer-only">or drop {what} here · </span>
        <IconLock /> Stays on this device
      </p>
      {dropErr && <p className="error-text">{dropErr}</p>}
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <IconUpload />
            Drop {what} to start
          </div>
        </div>
      )}
    </div>
  )
}

/** Shows a finished file with size and a Save/Share button. */
/** Short type label for a result: "PDF", "DOCX", "ZIP"... */
function fileLabel(name: string, mime?: string) {
  const ext = /\.([a-z0-9]{2,4})$/i.exec(name)?.[1]
  if (ext) return ext.toUpperCase().replace('JPEG', 'JPG')
  return mime === 'image/jpeg' ? 'JPG' : mime?.startsWith('text/') ? 'TXT' : 'PDF'
}

export function ResultCard(props: { bytes: Bytes; name: string; note?: ReactNode; mime?: string; preview?: string }) {
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  // the name can be changed before saving; the extension stays so the file still opens
  const [origBase, ext] = splitExt(props.name)
  const [base, setBase] = useState(origBase)
  const [lastName, setLastName] = useState(props.name)
  if (lastName !== props.name) {
    // a new result came in: start from its suggested name again
    setLastName(props.name)
    setBase(origBase)
  }
  const finalName = cleanFileName(base, ext, origBase)
  return (
    <div className="result">
      {props.preview ? (
        <img className="result-icon" src={props.preview} alt="" />
      ) : (
        <div className={`result-icon ft-${fileLabel(props.name, props.mime).toLowerCase()}`}>{fileLabel(props.name, props.mime)}</div>
      )}
      <div className="result-info">
        <label className="name-field" title="Tap to rename">
          <input
            value={base}
            onChange={(e) => setBase(e.target.value)}
            onBlur={() => setBase(splitExt(finalName)[0])}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={origBase}
            aria-label="File name"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            enterKeyHint="done"
          />
          {ext && <span className="name-ext">{ext}</span>}
          <IconEdit className="name-pen" />
        </label>
        <span className="muted">
          {formatBytes(props.bytes.length)}
          {props.note ? <> · {props.note}</> : null}
        </span>
        {err && <span className="error-text">{err}</span>}
      </div>
      <button
        className="btn"
        disabled={saving}
        onClick={async (e) => {
          setSaving(true)
          setErr('')
          // the file tile flies to the download badge in the top-right corner
          const tile = e.currentTarget.closest('.result')?.querySelector('.result-icon') ?? null
          const finish = playSaveFly(tile, finalName, Capacitor.isNativePlatform())
          try {
            await saveFile(props.bytes, finalName, props.mime)
            finish(true)
          } catch (e) {
            finish(false)
            setErr(e instanceof Error ? e.message : 'Could not save file')
          } finally {
            setSaving(false)
          }
        }}
      >
        {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  )
}

export function Status(props: { busy?: string; error?: string }) {
  if (props.busy)
    return (
      <div className="status">
        <span className="spinner" /> {props.busy}
      </div>
    )
  if (props.error) return <div className="status error">{props.error}</div>
  return null
}

/** Render thumbnails for every page of a PDF, progressively. */
export function usePageThumbs(bytes: Bytes | null, width = 160) {
  const [thumbs, setThumbs] = useState<string[]>([])
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!bytes) {
      setThumbs([])
      setCount(0)
      return
    }
    let cancelled = false
    ;(async () => {
      const doc = await openForRender(bytes)
      if (cancelled) return
      setCount(doc.numPages)
      setThumbs([])
      for (let i = 1; i <= doc.numPages; i++) {
        const url = await renderThumb(doc, i, width)
        if (cancelled) break
        setThumbs((t) => [...t, url])
      }
      await doc.loadingTask.destroy()
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [bytes, width])
  return { thumbs, count }
}

/** Small helper for running an async action with busy + error state. */
export function useTask() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(label)
    setError('')
    try {
      return await fn()
    } catch (e) {
      console.error(e)
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy('')
    }
  }
  return { busy, error, setError, run }
}
