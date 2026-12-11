/**
 * Files handed to PDFMate from outside: "Open with" / "Share to" on Android, or dropped on the
 * home screen. They wait here until the chosen tool's file picker takes them.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

interface IncomingEntry {
  path: string
  name: string
  mime: string
}
interface IncomingFilesPlugin {
  take(): Promise<{ files: IncomingEntry[] }>
  addListener(event: 'files', cb: (data: { files: IncomingEntry[] }) => void): Promise<PluginListenerHandle>
}
const Incoming = registerPlugin<IncomingFilesPlugin>('IncomingFiles')

const MIME_BY_EXT: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

async function toFile(e: IncomingEntry): Promise<File> {
  const blob = await (await fetch(Capacitor.convertFileSrc(e.path))).blob()
  const ext = /\.([a-z0-9]+)$/i.exec(e.name)?.[1]?.toLowerCase() ?? ''
  return new File([blob], e.name, { type: e.mime || MIME_BY_EXT[ext] || blob.type })
}

/** Call once at start-up: `onFiles` gets everything opened or shared into the app. */
export function listenForIncoming(onFiles: (files: File[]) => void): () => void {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('IncomingFiles')) return () => {}
  const deliver = async (entries: IncomingEntry[]) => {
    const files = (await Promise.all(entries.map((e) => toFile(e).catch(() => null)))).filter((f): f is File => !!f)
    if (files.length) onFiles(files)
  }
  let handle: PluginListenerHandle | null = null
  let stopped = false
  Incoming.addListener('files', (d) => void deliver(d.files)).then((h) => {
    if (stopped) h.remove()
    else handle = h
    // anything that arrived before we were listening (e.g. the file the app was opened with)
    return Incoming.take().then((r) => deliver(r.files))
  })
  return () => {
    stopped = true
    handle?.remove()
  }
}

/* ---- hand-over to the next file picker that opens ---- */
let waiting: File[] | null = null

export function handOver(files: File[]) {
  waiting = files
}

/** The first file picker that mounts takes the waiting files (only the kinds it accepts). */
export function takeHandOver(accepts: (f: File) => boolean): File[] | null {
  if (!waiting) return null
  const ok = waiting.filter(accepts)
  waiting = null
  return ok.length ? ok : null
}

export const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
export const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)
