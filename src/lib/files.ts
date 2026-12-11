/** Reading picked files and saving results, on the web and inside the Android app. */
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { Bytes } from './pdf'

export async function readFile(file: File): Promise<Bytes> {
  return new Uint8Array(await file.arrayBuffer())
}

export function isPdf(file: File) {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
}

function toBase64(bytes: Bytes): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

/** Make a safe output file name like "report-merged.pdf". */
export function outName(original: string, suffix: string) {
  const base = original.replace(/\.pdf$/i, '').replace(/[^\w\- ]+/g, '').trim() || 'document'
  return `${base}-${suffix}.pdf`
}

/**
 * Save a result.
 * - Android/iOS app: writes to the app cache and opens the share sheet, so the
 *   user can save to Files/Drive or send on WhatsApp/Gmail.
 * - Browser: normal download.
 */
export async function saveFile(bytes: Bytes, fileName: string, mime = 'application/pdf'): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const res = await Filesystem.writeFile({
      path: fileName,
      data: toBase64(bytes),
      directory: Directory.Cache,
    })
    await Share.share({ title: fileName, url: res.uri, dialogTitle: 'Save or share file' })
    return
  }
  const blob = new Blob([bytes as BlobPart], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
