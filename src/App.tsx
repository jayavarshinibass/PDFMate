import { useEffect, useRef, useState, type ComponentType } from 'react'
import { App as CapApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import MergeTool from './tools/MergeTool'
import SplitTool from './tools/SplitTool'
import OrganizeTool from './tools/OrganizeTool'
import EditTool from './tools/EditTool'
import ImagesTool from './tools/ImagesTool'
import CompressTool from './tools/CompressTool'
import MaskTool from './tools/MaskTool'
import TamilFontTool from './tools/TamilFontTool'
import OcrTool from './tools/OcrTool'
import ConvertTool, { type ConvertMode } from './tools/ConvertTool'
import { ProtectTool, UnlockTool } from './tools/PasswordTools'
import { PageNumbersTool, WatermarkTool } from './tools/StampTools'
import { CleanTool, FormTool } from './tools/DocTools'
import ScanTool from './tools/ScanTool'
import IdCardTool from './tools/IdCardTool'
import PhotoTool from './tools/PhotoTool'
import { watchSystemTheme } from './lib/theme'
import { TopBar } from './components/ui'
import HeroDoc from './components/HeroDoc'
import { handOver, isImageFile, isPdfFile, listenForIncoming } from './lib/incoming'
import { searchTools } from './lib/toolSearch'
import {
  IconCamera,
  IconCheck,
  IconClean,
  IconClose,
  IconCompress,
  IconEdit,
  IconForm,
  IconFormat,
  IconIdCard,
  IconImage,
  IconLock,
  IconMerge,
  IconNumbers,
  IconOrganize,
  IconPortrait,
  IconProtect,
  IconScan,
  IconSearch,
  IconShield,
  IconSplit,
  IconTamil,
  IconUnlock,
  IconWatermark,
  IconWifiOff,
} from './components/icons'

type ToolProps = { onBack: () => void }
type Group = 'organize' | 'protect' | 'convert' | 'tamil' | 'exams'
type Tool = {
  id: string
  name: string
  desc: string
  tag?: string
  Icon: ComponentType
  hue: string
  group: Group
  Comp: ComponentType<ToolProps>
}

/** Which tools can start from a file someone opened with / shared to PDFMate. */
const TAKES: Record<string, 'pdf' | 'image' | 'both'> = {
  merge: 'pdf', split: 'pdf', compress: 'pdf', 'pdf-word': 'pdf', 'pdf-jpg': 'pdf', edit: 'pdf', organize: 'pdf',
  unlock: 'pdf', protect: 'pdf', watermark: 'pdf', numbers: 'pdf', clean: 'pdf', form: 'pdf',
  'pdf-excel': 'pdf', 'pdf-ppt': 'pdf', 'pdf-text': 'pdf', 'pdf-cad': 'pdf',
  mask: 'both', ocr: 'both', idcard: 'both',
  images: 'image', scan: 'image', photo: 'image',
}

/** A convert tool: the card icon shows the format you get, coloured by the non-PDF format. */
function convertTool(id: string, name: string, desc: string, mode: ConvertMode, label: string, hue: string): Tool {
  const Icon = () => <IconFormat label={label} />
  const Comp = ({ onBack }: ToolProps) => <ConvertTool mode={mode} onBack={onBack} />
  return { id, name, desc, Icon, hue, group: 'convert', Comp }
}

const TOOLS: Tool[] = [
  {
    id: 'merge',
    name: 'Merge PDF',
    desc: 'Join several PDFs into one file, in the order you choose.',
    Icon: IconMerge,
    hue: 'red',
    group: 'organize',
    Comp: MergeTool,
  },
  {
    id: 'split',
    name: 'Split PDF',
    desc: 'Pull out single pages or page ranges as new PDFs.',
    Icon: IconSplit,
    hue: 'blue',
    group: 'organize',
    Comp: SplitTool,
  },
  {
    id: 'compress',
    name: 'Compress',
    desc: 'Shrink PDFs and photos to fit exam and job portal limits.',
    tag: 'Exams',
    Icon: IconCompress,
    hue: 'teal',
    group: 'organize',
    Comp: CompressTool,
  },
  convertTool(
    'pdf-word',
    'PDF to Word',
    'Turn a PDF into an editable Word file, even scanned Tamil pages.',
    { from: 'word' },
    'W',
    'word',
  ),
  convertTool('word-pdf', 'Word to PDF', 'Make a PDF from a .docx document, Tamil included.', { to: 'word' }, 'PDF', 'word'),
  convertTool('pdf-jpg', 'PDF to JPG', 'Save every page as a picture to share or upload.', { from: 'jpg' }, 'JPG', 'img'),
  {
    id: 'images',
    name: 'Images to PDF',
    desc: 'Turn photos and scans into one clean PDF.',
    Icon: IconImage,
    hue: 'violet',
    group: 'convert',
    Comp: ImagesTool,
  },
  {
    id: 'edit',
    name: 'Edit & Sign',
    desc: 'Change existing text, add notes and sign documents.',
    Icon: IconEdit,
    hue: 'amber',
    group: 'protect',
    Comp: EditTool,
  },
  {
    id: 'organize',
    name: 'Organize PDF',
    desc: 'Rotate, delete and reorder pages with a tap.',
    Icon: IconOrganize,
    hue: 'green',
    group: 'organize',
    Comp: OrganizeTool,
  },
  {
    id: 'mask',
    name: 'Mask Aadhaar',
    desc: 'Hide the first 8 Aadhaar digits before you share a copy.',
    tag: 'India',
    Icon: IconShield,
    hue: 'sky',
    group: 'protect',
    Comp: MaskTool,
  },
  {
    id: 'ocr',
    name: 'Scan to Text',
    desc: 'Read Tamil and English text from scans and photos.',
    tag: 'Tamil',
    Icon: IconScan,
    hue: 'lime',
    group: 'tamil',
    Comp: OcrTool,
  },
  {
    id: 'tamilfont',
    name: 'Tamil Font Fix',
    desc: 'Convert old Bamini and TSCII text to Unicode Tamil.',
    tag: 'Tamil',
    Icon: IconTamil,
    hue: 'pink',
    group: 'tamil',
    Comp: TamilFontTool,
  },
  {
    id: 'scan',
    name: 'Scan to PDF',
    desc: 'Photograph papers; we straighten them and whiten the page.',
    tag: 'Camera',
    Icon: IconCamera,
    hue: 'teal',
    group: 'tamil',
    Comp: ScanTool,
  },
  {
    id: 'photo',
    name: 'Exam Photo & Sign',
    desc: 'Crop and resize photos and signatures to the exact size and KB.',
    tag: 'Exams',
    Icon: IconPortrait,
    hue: 'violet',
    group: 'exams',
    Comp: PhotoTool,
  },
  {
    id: 'idcard',
    name: 'ID Card Copy',
    desc: 'Front and back of Aadhaar, PAN or licence on one A4 page.',
    tag: 'India',
    Icon: IconIdCard,
    hue: 'sky',
    group: 'exams',
    Comp: IdCardTool,
  },
  {
    id: 'form',
    name: 'Fill PDF Form',
    desc: 'Type into application form boxes and tick checkboxes.',
    Icon: IconForm,
    hue: 'blue',
    group: 'exams',
    Comp: FormTool,
  },
  {
    id: 'unlock',
    name: 'Unlock PDF',
    desc: 'Remove a known password and print or copy limits.',
    Icon: IconUnlock,
    hue: 'amber',
    group: 'protect',
    Comp: UnlockTool,
  },
  {
    id: 'protect',
    name: 'Protect PDF',
    desc: 'Lock a PDF with a password before you send it.',
    Icon: IconProtect,
    hue: 'red',
    group: 'protect',
    Comp: ProtectTool,
  },
  {
    id: 'watermark',
    name: 'Watermark',
    desc: 'Stamp “Only for KYC” or “COPY” across every page.',
    Icon: IconWatermark,
    hue: 'pink',
    group: 'protect',
    Comp: WatermarkTool,
  },
  {
    id: 'numbers',
    name: 'Page Numbers',
    desc: 'Add “Page 1 of 10” to the top or bottom of each page.',
    Icon: IconNumbers,
    hue: 'green',
    group: 'organize',
    Comp: PageNumbersTool,
  },
  {
    id: 'clean',
    name: 'Remove Hidden Details',
    desc: 'See and wipe the author, software and dates saved inside.',
    Icon: IconClean,
    hue: 'slate',
    group: 'protect',
    Comp: CleanTool,
  },
  convertTool(
    'pdf-excel',
    'PDF to Excel',
    'Pull tables from a PDF into rows and columns you can edit.',
    { from: 'excel' },
    'X',
    'excel',
  ),
  convertTool('excel-pdf', 'Excel to PDF', 'Print .xlsx and .csv sheets to a neat PDF.', { to: 'excel' }, 'PDF', 'excel'),
  convertTool('pdf-ppt', 'PDF to PowerPoint', 'Make a slide from every page, ready to present.', { from: 'ppt' }, 'P', 'ppt'),
  convertTool('ppt-pdf', 'PowerPoint to PDF', 'Turn .pptx slides into a PDF to share or print.', { to: 'ppt' }, 'PDF', 'ppt'),
  convertTool('pdf-text', 'PDF to Text', 'Copy all the text out of a PDF as a .txt file.', { from: 'text' }, 'TXT', 'slate'),
  convertTool('text-pdf', 'Text to PDF', 'Turn a .txt file into a clean A4 PDF.', { to: 'text' }, 'PDF', 'slate'),
  convertTool(
    'pdf-cad',
    'PDF to AutoCAD',
    'Turn drawing PDFs into editable AutoCAD files, version 2000 to today.',
    { from: 'cad' },
    'CAD',
    'cad',
  ),
]

const FILTERS: { id: Group | 'all'; title: string }[] = [
  { id: 'all', title: 'All tools' },
  { id: 'convert', title: 'Convert' },
  { id: 'organize', title: 'Organize & shrink' },
  { id: 'protect', title: 'Edit & protect' },
  { id: 'exams', title: 'ID & exams' },
  { id: 'tamil', title: 'Tamil & scans' },
]

/** Shortcuts shown in the top bar on wide screens: a tool id, or a filter to show. */
const NAV: ({ tool: string } | { filter: Group; title: string })[] = [
  { tool: 'merge' },
  { tool: 'compress' },
  { filter: 'convert', title: 'Convert PDF' },
  { tool: 'ocr' },
]

export default function App() {
  const [active, setActive] = useState<string | null>(null)
  const [filter, setFilter] = useState<Group | 'all'>('all')
  const [query, setQuery] = useState('')
  const searchBox = useRef<HTMLInputElement>(null)
  // files opened with / shared to / dropped on PDFMate, waiting for the user to pick a tool
  const [incoming, setIncoming] = useState<File[] | null>(null)
  const chooserOpen = useRef(false)
  useEffect(() => {
    chooserOpen.current = !!incoming
  })

  useEffect(() => watchSystemTheme(), [])

  // "/" or Ctrl+K jumps to the tool search on the home screen
  useEffect(() => {
    if (active || incoming) return
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable="true"]')
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault()
        searchBox.current?.focus()
        searchBox.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, incoming])

  // Android hardware back button: close tool, or exit on home screen
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const sub = CapApp.addListener('backButton', () => {
      if (chooserOpen.current) return setIncoming(null)
      setActive((cur) => {
        if (cur === null) CapApp.exitApp()
        return null
      })
    })
    return () => {
      sub.then((s) => s.remove())
    }
  }, [])

  // "Open with PDFMate" / "Share to PDFMate" on Android
  useEffect(
    () =>
      listenForIncoming((files) => {
        setIncoming(files)
        setActive(null)
      }),
    [],
  )
  // Dropping files on the home screen (desktop) asks what to do with them
  useEffect(() => {
    if (active || incoming) return
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => isPdfFile(f) || isImageFile(f))
      if (files.length) setIncoming(files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [active, incoming])

  const tool = TOOLS.find((t) => t.id === active)
  if (tool) return <tool.Comp onBack={() => setActive(null)} />

  if (incoming) {
    const pdfs = incoming.filter(isPdfFile).length
    const kind = pdfs === incoming.length ? 'pdf' : pdfs === 0 ? 'image' : null
    const fits = TOOLS.filter((t) => {
      const takes = TAKES[t.id]
      if (!takes || !kind) return false
      return (takes === 'both' || takes === kind) && (incoming.length < 2 || ['merge', 'images', 'scan'].includes(t.id))
    })
    return (
      <div className="page">
        <TopBar onBack={() => setIncoming(null)} />
        <div className="home chooser">
          <div className="tool-hero">
            <h1>What do you want to do?</h1>
            <ul className="chooser-files">
              {incoming.map((f, i) => (
                <li key={i} className="ellipsis">
                  {f.name}
                </li>
              ))}
            </ul>
          </div>
          {fits.length ? (
            <main className="tool-grid">
              {fits.map((t) => (
                <button
                  key={t.id}
                  className="tool-card"
                  onClick={() => {
                    handOver(incoming)
                    setIncoming(null)
                    setActive(t.id)
                  }}
                >
                  <span className={`tool-icon hue-${t.hue}`}>
                    <t.Icon />
                  </span>
                  <strong className="tool-name">{t.name}</strong>
                  <span className="tool-desc">{t.desc}</span>
                </button>
              ))}
            </main>
          ) : (
            <p className="status error">Open PDFs and photos separately: choose only PDFs, or only photos.</p>
          )}
        </div>
      </div>
    )
  }

  const searching = query.trim() !== ''
  const groupTitle = (g: Group) => FILTERS.find((f) => f.id === g)?.title
  // a search looks through every tool, whatever category is picked
  const shown = searching
    ? searchTools(
        TOOLS.map((t) => ({ ...t, group: groupTitle(t.group) })),
        query,
      ).map((m) => TOOLS.find((t) => t.id === m.id)!)
    : TOOLS.filter((t) => filter === 'all' || t.group === filter)
  return (
    <div className="page">
      <TopBar>
        <nav className="nav-links" aria-label="Popular tools">
          {NAV.map((n) =>
            'tool' in n ? (
              <button key={n.tool} className="nav-link" onClick={() => setActive(n.tool)}>
                {TOOLS.find((x) => x.id === n.tool)!.name}
              </button>
            ) : (
              <button
                key={n.filter}
                className="nav-link"
                onClick={() => {
                  setQuery('')
                  setFilter(n.filter)
                  document.querySelector('.filters')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
              >
                {n.title}
              </button>
            ),
          )}
        </nav>
      </TopBar>
      <div className="home">
        <header className="hero with-doc">
          <HeroDoc />
          <div className="hero-copy">
            <h1>Every PDF tool you need, private and offline</h1>
            <p>
              Merge, compress, convert to and from Word, Excel and PowerPoint, sign, mask Aadhaar and read Tamil scans. Everything
              runs on your device, so your files never get uploaded anywhere.
            </p>
            <ul className="trust-row" aria-label="Privacy">
              <li>
                <IconWifiOff /> Works offline
              </li>
              <li>
                <IconLock /> No uploads
              </li>
              <li>
                <IconCheck /> Free, no sign-up
              </li>
            </ul>
          </div>
        </header>

        <div role="search" className="tool-search">
          <label className="search-box">
            <IconSearch />
            <span className="sr-only">Search tools</span>
            <input
              ref={searchBox}
              type="search"
              enterKeyHint="go"
              autoComplete="off"
              spellCheck={false}
              placeholder="Search: compress, Aadhaar, Word…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searching && shown[0]) setActive(shown[0].id)
                if (e.key === 'Escape') setQuery('')
              }}
            />
            {searching ? (
              <button
                type="button"
                className="search-clear"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('')
                  searchBox.current?.focus()
                }}
              >
                <IconClose />
              </button>
            ) : (
              <kbd className="search-key" aria-hidden="true">/</kbd>
            )}
          </label>
          <p className="search-count" aria-live="polite">
            {searching && shown.length > 0 && `${shown.length} ${shown.length === 1 ? 'tool' : 'tools'} found`}
          </p>
        </div>

        {!searching && (
          <div className="filters" role="tablist" aria-label="Tool categories">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                role="tab"
                aria-selected={filter === f.id}
                className={`filter ${filter === f.id ? 'on' : ''}`}
                onClick={() => setFilter(f.id)}
              >
                {f.title}
              </button>
            ))}
          </div>
        )}

        {searching && !shown.length && (
          <div className="search-empty">
            <p>
              No tool matches “{query.trim()}”. Try a simpler word like <em>pdf</em>, <em>photo</em> or <em>convert</em>.
            </p>
            <button type="button" className="filter" onClick={() => setQuery('')}>
              Show all tools
            </button>
          </div>
        )}

        <main className="tool-grid">
          {shown.map((t) => (
            <button key={t.id} className="tool-card" onClick={() => setActive(t.id)}>
              {t.tag && <span className="card-tag">{t.tag}</span>}
              <span className={`tool-icon hue-${t.hue}`}>
                <t.Icon />
              </span>
              <strong className="tool-name">{t.name}</strong>
              <span className="tool-desc">{t.desc}</span>
            </button>
          ))}
        </main>
      </div>
      <footer className="site-foot">
        <span>© PDFMate</span>
        <span>Your files never leave this device</span>
      </footer>
    </div>
  )
}
