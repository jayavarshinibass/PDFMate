/** Word / Excel / CSV / Text -> PDF. Pure (no DOM); fonts are passed in. */
import { PDFDocument } from 'pdf-lib'
import { A4, FlowWriter, type Block } from './flow.ts'
import { readDocx } from './docx.ts'
import { csvToSheet, readXlsx, sheetsToBlocks } from './sheet.ts'
import type { Bytes, ExtraFonts } from './pdf.ts'

export interface ConvertResult {
  bytes: Bytes
  pages: number
  /** Parts of the file that could not be shown, for a short honest note. */
  skipped: string[]
}

async function render(blocks: Block[], setup = A4, extra: ExtraFonts, title: string): Promise<ConvertResult & { missing: string[] }> {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setCreator('PDFMate')
  doc.setProducer('PDFMate')
  const w = new FlowWriter(doc, setup, extra)
  await w.add(blocks)
  if (!w.pageCount) w.newPage()
  return { bytes: await doc.save(), pages: w.pageCount, skipped: [], missing: [...w.missing] }
}

const missingNote = (m: string[]) => (m.length ? [`${m.length} special character${m.length > 1 ? 's' : ''} (${m.slice(0, 5).join(' ')})`] : [])

export async function docxToPdf(bytes: Bytes, extra: ExtraFonts = {}, title = 'Document'): Promise<ConvertResult> {
  const { blocks, setup, skipped } = readDocx(bytes)
  const r = await render(blocks, setup, extra, title)
  return { ...r, skipped: [...skipped, ...missingNote(r.missing)] }
}

export async function xlsxToPdf(bytes: Bytes, extra: ExtraFonts = {}, title = 'Spreadsheet'): Promise<ConvertResult> {
  const wb = readXlsx(bytes)
  if (!wb.sheets.length) throw new Error('This workbook has no cells with data to print.')
  const { setup, blocks } = sheetsToBlocks(wb.sheets)
  const r = await render(blocks, setup, extra, title)
  return { ...r, skipped: [...wb.skipped, ...missingNote(r.missing)] }
}

/** Decode text files: UTF-8 (with or without BOM) or UTF-16; falls back to Windows-1252. */
export function decodeText(bytes: Bytes): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    // Not UTF-8: old Windows "ANSI" text. Decoded by hand because some runtimes treat the
    // windows-1252 label as plain Latin-1 and lose the curly quotes, dashes and the euro sign.
    let s = ''
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      s += b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80] : String.fromCharCode(b)
    }
    return s
  }
}

const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'

export async function csvToPdf(bytes: Bytes, extra: ExtraFonts = {}, title = 'Table'): Promise<ConvertResult> {
  const sheet = csvToSheet(decodeText(bytes), title)
  if (!sheet.rows.length) throw new Error('This file has no rows to print.')
  const { setup, blocks } = sheetsToBlocks([sheet])
  const r = await render(blocks, setup, extra, title)
  return { ...r, skipped: missingNote(r.missing) }
}

export async function textToPdf(bytes: Bytes, extra: ExtraFonts = {}, title = 'Text'): Promise<ConvertResult> {
  const text = decodeText(bytes).replace(/\r\n?/g, '\n')
  if (!text.trim()) throw new Error('This text file is empty.')
  // keep the author's line breaks; a monospace look only for code-like files
  const blocks: Block[] = text.split('\n').map((line) => ({
    kind: 'para' as const,
    runs: [{ text: line.replace(/\t/g, '    '), style: { size: 11 } }],
    lineHeight: 1.35,
  }))
  const r = await render(blocks, { ...A4, margin: { top: 54, right: 54, bottom: 54, left: 54 } }, extra, title)
  return { ...r, skipped: missingNote(r.missing) }
}
