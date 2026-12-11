/**
 * Minimal, valid Office Open XML writers: .docx, .xlsx and .pptx.
 * Pure (no DOM), so they are unit-tested in Node and checked against real Office.
 */
import { escapeXml as x } from './xml.ts'
import { makeZip } from './zip.ts'
import type { Bytes } from './pdf.ts'
import { colName } from './sheet.ts'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'

// ============================== Word ==============================

export interface DocRun {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  /** Font size in points. */
  size?: number
  /** "RRGGBB" */
  color?: string
}

export interface DocPara {
  runs: DocRun[]
  align?: 'left' | 'center' | 'right' | 'justify'
  /** Points. */
  indentLeft?: number
  spaceBefore?: number
  spaceAfter?: number
  heading?: 1 | 2 | 3
  bullet?: boolean
  pageBreakBefore?: boolean
}

export interface DocPage {
  width: number
  height: number
  paras: DocPara[]
}

const tw = (pt: number) => Math.round(pt * 20)
const hasTamil = (s: string) => /[஀-௿]/.test(s)

function runXml(r: DocRun): string {
  const props: string[] = []
  // Tamil is a "complex script" in Word: give it a font that has Tamil (Nirmala UI ships with Windows)
  props.push('<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Nirmala UI"/>')
  if (r.bold) props.push('<w:b/><w:bCs/>')
  if (r.italic) props.push('<w:i/><w:iCs/>')
  if (r.underline) props.push('<w:u w:val="single"/>')
  if (r.color && /^[0-9A-Fa-f]{6}$/.test(r.color) && r.color.toUpperCase() !== '000000') props.push(`<w:color w:val="${r.color.toUpperCase()}"/>`)
  if (r.size) {
    const hp = Math.max(2, Math.round(r.size * 2))
    props.push(`<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>`)
  }
  if (hasTamil(r.text)) props.push('<w:lang w:bidi="ta-IN"/>')
  // tabs and line breaks become real Word elements
  const parts = r.text.split(/(\t|\n)/)
  const body = parts
    .map((p) => (p === '\t' ? '<w:tab/>' : p === '\n' ? '<w:br/>' : p ? `<w:t xml:space="preserve">${x(p)}</w:t>` : ''))
    .join('')
  return `<w:r><w:rPr>${props.join('')}</w:rPr>${body}</w:r>`
}

function paraXml(p: DocPara, sectPr = ''): string {
  const pPr: string[] = []
  if (p.heading) pPr.push(`<w:pStyle w:val="Heading${p.heading}"/>`)
  else if (p.bullet) pPr.push('<w:pStyle w:val="ListParagraph"/>')
  if (p.pageBreakBefore) pPr.push('<w:pageBreakBefore/>')
  if (p.bullet) pPr.push('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')
  pPr.push(`<w:spacing w:before="${tw(p.spaceBefore ?? 0)}" w:after="${tw(p.spaceAfter ?? 4)}"/>`)
  if (p.indentLeft && !p.bullet) pPr.push(`<w:ind w:left="${tw(p.indentLeft)}"/>`)
  if (p.align && p.align !== 'left') pPr.push(`<w:jc w:val="${p.align === 'justify' ? 'both' : p.align}"/>`)
  // a section's settings live in the pPr of its last paragraph (after everything else)
  return `<w:p><w:pPr>${pPr.join('')}${sectPr}</w:pPr>${p.runs.map(runXml).join('')}</w:p>`
}

export function buildDocx(pages: DocPage[]): Bytes {
  if (!pages.length) pages = [{ width: 595.28, height: 841.89, paras: [] }]
  const sectXml = (pg: DocPage) =>
    `<w:sectPr><w:pgSz w:w="${tw(pg.width)}" w:h="${tw(pg.height)}"${pg.width > pg.height ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`
  const sameSize = (a: DocPage, b: DocPage) => Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2
  const body: string[] = []
  pages.forEach((pg, i) => {
    const paras: DocPara[] = pg.paras.length ? pg.paras : [{ runs: [] }]
    const next = pages[i + 1]
    // a page of a different size starts a new section (which also starts a new page)
    const endsSection = next && !sameSize(pg, next)
    const afterSection = i > 0 && !sameSize(pages[i - 1], pg)
    paras.forEach((p, j) => {
      const q = j === 0 && i > 0 && !afterSection ? { ...p, pageBreakBefore: true } : p
      body.push(paraXml(q, endsSection && j === paras.length - 1 ? sectXml(pg) : ''))
    })
  })
  const sect = sectXml(pages[pages.length - 1])
  const document = `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}"><w:body>${body.join('')}${sect}</w:body></w:document>`
  const styles = `${XML}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Nirmala UI"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-IN" w:bidi="ta-IN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="40"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>
</w:styles>`
  const numbering = `${XML}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`
  return makeZip({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/></Relationships>`,
    'word/document.xml': document,
    'word/styles.xml': styles,
    'word/numbering.xml': numbering,
    ...docProps(),
  })
}

function docProps(): Record<string, string> {
  return {
    'docProps/core.xml': `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>PDFMate</dc:creator></cp:coreProperties>`,
    'docProps/app.xml': `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>PDFMate</Application></Properties>`,
  }
}

// ============================== Excel ==============================

export type XCell = string | number | null

export interface XSheet {
  name: string
  rows: XCell[][]
  /** Rows (0-based) to show in bold, e.g. a header. */
  boldRows?: number[]
}

/** Excel sheet names: max 31 chars, no []:*?/\ and unique. */
export function safeSheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((n, i) => {
    let s = n.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`
    let k = 2
    const base = s
    while (used.has(s.toLowerCase())) s = `${base.slice(0, 28)} (${k++})`
    used.add(s.toLowerCase())
    return s
  })
}

export function buildXlsx(sheets: XSheet[]): Bytes {
  if (!sheets.length) sheets = [{ name: 'Sheet1', rows: [] }]
  const names = safeSheetNames(sheets.map((s) => s.name))
  const parts: Record<string, string> = {}
  sheets.forEach((sh, i) => {
    const cols = Math.max(1, ...sh.rows.map((r) => r.length))
    const widths = [...Array(cols).keys()].map((c) => Math.min(60, Math.max(8, ...sh.rows.slice(0, 500).map((r) => String(r[c] ?? '').length + 2))))
    const bold = new Set(sh.boldRows ?? [])
    const rowsXml = sh.rows
      .map((row, ri) => {
        const cells = row
          .map((v, ci) => {
            if (v === null || v === undefined || v === '') return ''
            const ref = `${colName(ci)}${ri + 1}`
            const s = bold.has(ri) ? ' s="1"' : ''
            if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`
            return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${x(String(v))}</t></is></c>`
          })
          .join('')
        return cells ? `<row r="${ri + 1}">${cells}</row>` : ''
      })
      .join('')
    const colsXml = `<cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    parts[`xl/worksheets/sheet${i + 1}.xml`] = `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}">${colsXml}<sheetData>${rowsXml}</sheetData></worksheet>`
  })
  const wbSheets = names.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
  const wbRels = names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
  const n = names.length
  return makeZip({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${wbSheets}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}">${wbRels}<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...parts,
    ...docProps(),
  })
}

// ============================== PowerPoint ==============================

export interface SlideImage {
  jpeg: Bytes
  /** Picture size in pixels (for aspect ratio). */
  width: number
  height: number
}

const EMU = 12700

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="PDFMate"><a:themeElements><a:clrScheme name="PDFMate"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="D5343A"/></a:accent1><a:accent2><a:srgbClr val="2F62E0"/></a:accent2><a:accent3><a:srgbClr val="1F8A52"/></a:accent3><a:accent4><a:srgbClr val="D0710F"/></a:accent4><a:accent5><a:srgbClr val="7447D8"/></a:accent5><a:accent6><a:srgbClr val="0F8584"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="PDFMate"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="PDFMate"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

/** Slide size must be 1in..56in in PowerPoint. */
const clampEmu = (v: number) => Math.min(51206400, Math.max(914400, Math.round(v)))

export function buildPptx(slides: SlideImage[], slideW: number, slideH: number): Bytes {
  const cx = clampEmu(slideW * EMU)
  const cy = clampEmu(slideH * EMU)
  const parts: Record<string, string | Uint8Array> = {}
  slides.forEach((s, i) => {
    const n = i + 1
    // fit the picture inside the slide, centred
    const k = Math.min(cx / s.width, cy / s.height)
    const w = Math.round(s.width * k)
    const h = Math.round(s.height * k)
    const ox = Math.round((cx - w) / 2)
    const oy = Math.round((cy - h) / 2)
    parts[`ppt/media/page${n}.jpg`] = s.jpeg
    parts[`ppt/slides/slide${n}.xml`] = `${XML}<p:sld ${NS}><p:cSld><p:spTree>${EMPTY_TREE}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${ox}" y="${oy}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
    parts[`ppt/slides/_rels/slide${n}.xml.rels`] = `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/image" Target="../media/page${n}.jpg"/></Relationships>`
  })
  const sldIds = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')
  const presRels = slides.map((_, i) => `<Relationship Id="rId${i + 2}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')
  const n = slides.length
  return makeZip({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    'ppt/presentation.xml': `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>${presRels}<Relationship Id="rId${n + 2}" Type="${REL}/theme" Target="theme/theme1.xml"/></Relationships>`,
    'ppt/slideMasters/slideMaster1.xml': `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`,
    'ppt/slideLayouts/slideLayout1.xml': `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/theme/theme1.xml': THEME,
    ...parts,
    ...docProps(),
  })
}
