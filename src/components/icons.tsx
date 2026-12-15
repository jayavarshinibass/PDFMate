import type { ReactNode, SVGProps } from 'react'

/** 24px line icons (1.75 stroke, currentColor). Drawn for PDFMate; no icon font, works offline. */
function Svg(props: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  const { children, ...rest } = props
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

type P = SVGProps<SVGSVGElement>

export const IconMerge = (p: P) => (
  <Svg {...p}>
    <path d="M8 3h7l4 4v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M15 3v4h4" />
    <path d="M4 7v13a1 1 0 0 0 1 1h10" />
  </Svg>
)

export const IconSplit = (p: P) => (
  <Svg {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <path d="M8.1 7.5 20 17" />
    <path d="M8.1 16.5 20 7" />
  </Svg>
)

export const IconOrganize = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <path d="M17 14v6M14 17h6" />
  </Svg>
)

export const IconEdit = (p: P) => (
  <Svg {...p}>
    <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3z" />
    <path d="m14.5 7.5 3 3" />
    <path d="M13 20h7" />
  </Svg>
)

export const IconImage = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="9" cy="10" r="1.75" />
    <path d="m20.5 16-4.5-4.5L6 19.5" />
  </Svg>
)

export const IconShield = (p: P) => (
  <Svg {...p}>
    <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3z" />
    <path d="M9 12h6" />
  </Svg>
)

export const IconScan = (p: P) => (
  <Svg {...p}>
    <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
    <path d="M8 9h8M8 12h8M8 15h5" />
  </Svg>
)

export const IconCompress = (p: P) => (
  <Svg {...p}>
    <path d="M4 14h6v6M20 10h-6V4" />
    <path d="m4 20 6-6M20 4l-6 6" />
  </Svg>
)

/** Tamil letter "த" set in the bundled Tamil font, sized to sit with the line icons. */
export const IconTamil = () => (
  <span className="tamil glyph-icon" aria-hidden="true">
    த
  </span>
)

export const IconBack = (p: P) => (
  <Svg {...p}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
)

export const IconChevron = (p: P) => (
  <Svg {...p}>
    <path d="m9 18 6-6-6-6" />
  </Svg>
)

export const IconUpload = (p: P) => (
  <Svg {...p}>
    <path d="M12 15V4" />
    <path d="m7 9 5-5 5 5" />
    <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
  </Svg>
)

export const IconLock = (p: P) => (
  <Svg {...p}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </Svg>
)

export const IconWifiOff = (p: P) => (
  <Svg {...p}>
    <path d="m3 3 18 18" />
    <path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4.2-2.6M19 13a10 10 0 0 0-2.1-1.6M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5" />
    <path d="M12 20h.01" />
  </Svg>
)

export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
)

export const IconTrash = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h16M10 11v6M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
    <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
  </Svg>
)

export const IconRotate = (p: P) => (
  <Svg {...p}>
    <path d="M20 12a8 8 0 1 1-2.3-5.7" />
    <path d="M20 4v5h-5" />
  </Svg>
)

export const IconType = (p: P) => (
  <Svg {...p}>
    <path d="M5 7V5h14v2M12 5v14M9 19h6" />
  </Svg>
)

export const IconSignature = (p: P) => (
  <Svg {...p}>
    <path d="M3 17c3-1 4.5-9 7-9s-1 9 1.5 9S15 12 16.5 12s.5 5 2 5 2.5-1 2.5-1" />
    <path d="M3 21h18" />
  </Svg>
)

export const IconSun = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
  </Svg>
)

export const IconMoon = (p: P) => (
  <Svg {...p}>
    <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
  </Svg>
)

export const IconAuto = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none" />
  </Svg>
)

/**
 * A page with a short format label ("W", "X", "P", "JPG", "TXT", "PDF"), for the convert tools.
 * The letters are drawn as text in the app's own font, so they stay crisp at any size.
 */
export const IconFormat = ({ label, ...p }: P & { label: string }) => (
  <Svg {...p}>
    <path d="M6 2.75h8.5L19 7.25V20a1.25 1.25 0 0 1-1.25 1.25H6A1.25 1.25 0 0 1 4.75 20V4A1.25 1.25 0 0 1 6 2.75z" />
    <path d="M14.5 2.75V7.25H19" />
    <text
      x="11.6"
      y={label.length > 1 ? 16.9 : 17.4}
      textAnchor="middle"
      fill="currentColor"
      stroke="none"
      fontSize={label.length > 2 ? 6.4 : label.length > 1 ? 8 : 10}
      fontWeight={800}
      fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
      letterSpacing={label.length > 2 ? -0.5 : 0}
    >
      {label}
    </text>
  </Svg>
)

export const IconUnlock = (p: P) => (
  <Svg {...p}>
    <rect x="4.5" y="10.5" width="15" height="10.5" rx="2" />
    <path d="M8 10.5V7a4 4 0 0 1 7.6-1.7" />
    <path d="M12 14.5v2.5" />
  </Svg>
)

export const IconProtect = (p: P) => (
  <Svg {...p}>
    <path d="M7 3h7l4 4v4" />
    <path d="M7 3a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h4" />
    <rect x="13" y="15" width="8" height="6" rx="1.2" />
    <path d="M15 15v-1.5a2 2 0 0 1 4 0V15" />
  </Svg>
)

export const IconWatermark = (p: P) => (
  <Svg {...p}>
    <path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M8.5 16.5 15.5 9.5" />
    <path d="M9.5 12.5l2-2M12.5 15.5l2-2" />
  </Svg>
)

export const IconNumbers = (p: P) => (
  <Svg {...p}>
    <path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M9 8h6M9 11h4" />
    <path d="M11.2 15.5l.8-.6V18.5M11 18.5h2" />
  </Svg>
)

export const IconClean = (p: P) => (
  <Svg {...p}>
    <path d="M7 3h7l4 4v4" />
    <path d="M7 3a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h3" />
    <path d="m13 21 7-7-3-3-7 7 3 3z" />
    <path d="M12.5 20.5 20 21" />
  </Svg>
)

export const IconForm = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <rect x="7" y="6.5" width="3" height="3" rx="0.5" />
    <path d="M12.5 8h4.5" />
    <rect x="7" y="13" width="3" height="3" rx="0.5" />
    <path d="m7.6 14.5.8.8 1.5-1.8" />
    <path d="M12.5 14.5h4.5" />
  </Svg>
)

export const IconCamera = (p: P) => (
  <Svg {...p}>
    <path d="M4 8a2 2 0 0 1 2-2h1.5l1.5-2h6l1.5 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    <path d="M9.5 10.5h5v5h-5z" />
  </Svg>
)

export const IconIdCard = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="8.5" cy="11" r="2" />
    <path d="M5.5 16c.6-1.4 1.7-2 3-2s2.4.6 3 2" />
    <path d="M14 10h4M14 13h3" />
  </Svg>
)

export const IconPortrait = (p: P) => (
  <Svg {...p}>
    <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
    <circle cx="12" cy="10" r="2.6" />
    <path d="M7.5 17c.9-2 2.5-3 4.5-3s3.6 1 4.5 3" />
  </Svg>
)

export const IconSearch = (p: P) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </Svg>
)

export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
)
