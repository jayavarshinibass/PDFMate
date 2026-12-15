import { useState, type CSSProperties } from 'react'

/**
 * A small scene at the top of each tool that acts out what the tool does: pages merging, a stack
 * splitting, a page squeezing smaller, one format turning into another, digits being masked...
 * Plays once (about 1.3 s) when the tool opens; tap to play again. CSS only (transform + opacity),
 * so it costs no library and works offline. Reduced motion shows the finished picture, still.
 *
 * Placement uses the individual `translate` / `rotate` / `scale` properties (vars --x --y --r --s);
 * motion uses `transform` keyframes, so the two never fight.
 */
export type Fmt = 'pdf' | 'word' | 'excel' | 'ppt' | 'jpg' | 'text' | 'cad'
export type ArtKind =
  | 'merge'
  | 'split'
  | 'compress'
  | 'images'
  | 'edit'
  | 'organize'
  | 'mask'
  | 'ocr'
  | 'tamilfont'
  | 'unlock'
  | 'protect'
  | 'watermark'
  | 'numbers'
  | 'clean'
  | 'form'
  | 'scan'
  | 'idcard'
  | 'photo'
  | { from: Fmt; to: Fmt }

const FMT: Record<Fmt, { label: string; color: string }> = {
  pdf: { label: 'PDF', color: '#d5343a' },
  word: { label: 'W', color: '#2b5cb8' },
  excel: { label: 'X', color: '#1d7044' },
  ppt: { label: 'P', color: '#c4502a' },
  jpg: { label: 'JPG', color: '#b8860b' },
  text: { label: 'TXT', color: '#4b5563' },
  cad: { label: 'CAD', color: '#0e7490' },
}

const css = (v: Record<string, string | number>) => v as CSSProperties

function Page(props: { className?: string; tag?: string; style?: CSSProperties; lines?: number }) {
  return (
    <span className={`ab ap ${props.className ?? ''}`} style={props.style}>
      {Array.from({ length: props.lines ?? 4 }, (_, i) => (
        <i key={i} />
      ))}
      {props.tag && <b>{props.tag}</b>}
    </span>
  )
}

function Card({ fmt, className, style }: { fmt: Fmt; className?: string; style?: CSSProperties }) {
  const f = FMT[fmt]
  return (
    <span className={`ab ap card ${className ?? ''}`} style={{ ...style, ...css({ '--c': f.color }) }}>
      <em>{f.label}</em>
      <i />
      <i />
    </span>
  )
}

/** A padlock: body + shackle; `open` lifts the shackle. */
function Lock({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <span className={`ab lk ${className ?? ''}`} style={style}>
      <span className="lk-shackle" />
      <span className="lk-body" />
    </span>
  )
}

function Scene({ kind }: { kind: ArtKind }) {
  if (typeof kind === 'object') {
    return (
      <>
        <Card fmt={kind.from} className="art-in" style={css({ '--x': '-52px', '--fx': '-12px', '--at': '80ms' })} />
        <span className="ab cv-line" />
        <span className="ab ap cv-ghost" />
        <Card fmt={kind.to} className="art-in cv-to" style={css({ '--x': '52px', '--fx': '-16px', '--fs': 0.85, '--at': '820ms' })} />
      </>
    )
  }
  switch (kind) {
    case 'merge':
      return (
        <>
          <Page className="art-in m-pg" tag="1" style={css({ '--x': '-5px', '--y': '-3px', '--r': '-4deg', '--fx': '-50px', '--fr': '-8deg', '--at': '80ms' })} />
          <Page className="art-in m-pg" tag="2" style={css({ '--x': '5px', '--y': '3px', '--r': '3deg', '--fx': '50px', '--fr': '8deg', '--at': '260ms' })} />
          <span className="ab art-pill art-pop" style={css({ '--x': '40px', '--y': '30px', '--at': '820ms' })}>
            1 file
          </span>
        </>
      )
    case 'split':
      return (
        <>
          <span className="ab s-cut" style={css({ '--x': '-28px' })} />
          <span className="ab s-cut" style={css({ '--x': '28px' })} />
          <Page className="art-move" tag="1" style={css({ '--x': '-56px', '--r': '-5deg', '--fx': '56px', '--fr': '5deg', '--at': '420ms' })} />
          <Page className="art-move" tag="3" style={css({ '--x': '56px', '--r': '5deg', '--fx': '-56px', '--fr': '-5deg', '--at': '420ms' })} />
          <Page tag="2" />
        </>
      )
    case 'compress':
      return (
        <>
          <span className="ab c-arrow art-move" style={css({ '--x': '-36px', '--ar': '-45deg', '--fx': '-14px', '--at': '380ms' })} />
          <span className="ab c-arrow art-move" style={css({ '--x': '36px', '--ar': '135deg', '--fx': '14px', '--at': '380ms' })} />
          <Page className="art-move c-page" style={css({ '--s': 0.74, '--fs': 1.35, '--at': '380ms' })} />
          <span className="ab art-pill grey art-out" style={css({ '--y': '42px', '--at': '420ms' })}>
            4.8 MB
          </span>
          <span className="ab art-pill art-pop" style={css({ '--y': '42px', '--at': '880ms' })}>
            190 KB
          </span>
        </>
      )
    case 'images':
      return (
        <>
          <Page className="art-in" lines={0} tag="PDF" style={css({ '--at': '60ms' })} />
          <span className="ab photo art-in" style={css({ '--y': '-12px', '--r': '-4deg', '--fx': '-62px', '--fy': '-18px', '--fr': '-20deg', '--at': '300ms' })} />
          <span className="ab photo art-in" style={css({ '--y': '2px', '--r': '5deg', '--fx': '64px', '--fy': '-22px', '--fr': '22deg', '--at': '440ms' })} />
          <span className="ab photo art-in" style={css({ '--y': '16px', '--r': '-2deg', '--fx': '-58px', '--fy': '26px', '--fr': '-14deg', '--at': '580ms' })} />
        </>
      )
    case 'edit':
      return (
        <span className="ab ap wide art-in" style={css({ '--at': '60ms' })}>
          <i />
          <span className="e-row">
            <i className="e-old art-out" style={css({ '--at': '420ms' })} />
            <i className="e-new" />
          </span>
          <i />
          <svg className="e-sign" viewBox="0 0 120 34" fill="none">
            <path d="M4 24c8-14 14-18 17-12s-6 16-2 14 10-20 15-18-2 15 3 14 8-12 12-11 1 9 5 9 9-7 14-7 4 6 9 5 12-4 20-6" pathLength="1" />
          </svg>
        </span>
      )
    case 'organize':
      return (
        <>
          <Page className="small o-hop" tag="3" lines={3} style={css({ '--x': '52px' })} />
          <Page className="small art-move" tag="1" lines={3} style={css({ '--x': '-52px', '--fx': '52px', '--at': '380ms' })} />
          <Page className="small art-move" tag="2" lines={3} style={css({ '--fx': '52px', '--fr': '90deg', '--at': '520ms' })} />
        </>
      )
    case 'mask':
      return (
        <span className="ab mk-card art-in" style={css({ '--at': '60ms' })}>
          <span className="mk-photo" />
          <span className="mk-lines">
            <i />
            <i />
          </span>
          <span className="mk-num">
            <span className="mk-hide">
              1234 5678
              <span className="mk-bar" />
              <span className="mk-x">XXXX XXXX</span>
            </span>{' '}
            9012
          </span>
        </span>
      )
    case 'ocr':
      return (
        <span className="ab ap wide o-page art-in" style={css({ '--at': '60ms' })}>
          {['தமிழ்நாடு', 'Tamil + English', 'Copy ✓'].map((t, i) => (
            <span className="o-row" key={t}>
              <i className="art-out" style={css({ '--at': `${520 + i * 220}ms` })} />
              <b className="art-in" style={css({ '--fy': '0px', '--fs': 1, '--at': `${520 + i * 220}ms` })}>{t}</b>
            </span>
          ))}
          <span className="o-beam" />
        </span>
      )
    case 'unlock':
      return (
        <>
          <Page className="art-in" lines={5} style={css({ '--x': '-18px', '--at': '60ms' })} />
          <Lock className="lk-opens art-out" style={css({ '--x': '-18px', '--y': '6px', '--at': '1000ms' })} />
          <span className="ab art-pill art-pop" style={css({ '--x': '46px', '--y': '22px', '--at': '1080ms' })}>
            Opened
          </span>
        </>
      )
    case 'protect':
      return (
        <>
          <Page className="art-in" lines={5} style={css({ '--x': '-18px', '--at': '60ms' })} />
          <Lock className="lk-closes art-in" style={css({ '--x': '-18px', '--y': '6px', '--fy': '-34px', '--fs': 1, '--at': '300ms', '--d': '520ms' })} />
          <span className="ab art-pill art-pop" style={css({ '--x': '50px', '--y': '22px', '--at': '1000ms' })}>
            AES-256
          </span>
        </>
      )
    case 'watermark':
      return (
        <span className="ab ap wide art-in wm-page" style={css({ '--at': '60ms' })}>
          <i />
          <i />
          <i />
          <i />
          <i />
          <span className="wm-stamp">COPY</span>
        </span>
      )
    case 'numbers':
      return (
        <>
          {[-52, 0, 52].map((x, i) => (
            <span key={x} className="ab ap small art-in pn-art" style={css({ '--x': `${x}px`, '--at': `${60 + i * 90}ms` })}>
              <i />
              <i />
              <i />
              <em className="art-pop" style={css({ '--at': `${620 + i * 160}ms` })}>
                {i + 1}
              </em>
            </span>
          ))}
        </>
      )
    case 'clean':
      return (
        <>
          <Page className="art-in" lines={5} style={css({ '--x': '-40px', '--at': '60ms' })} />
          {['Author', 'Made with', 'Date'].map((t, i) => (
            <span key={t} className="ab art-pill grey cl-tag art-out" style={css({ '--x': '28px', '--y': `${-24 + i * 24}px`, '--at': `${560 + i * 140}ms` })}>
              {t}
            </span>
          ))}
          <span className="ab art-pill art-pop" style={css({ '--x': '28px', '--at': '1040ms' })}>
            Clean ✓
          </span>
        </>
      )
    case 'form':
      return (
        <span className="ab ap wide art-in fm-page" style={css({ '--at': '60ms' })}>
          {[0, 1].map((r) => (
            <span className="fm-row" key={r}>
              <span className="fm-box">
                <i className="fm-ink" style={css({ '--at': `${420 + r * 260}ms` })} />
              </span>
            </span>
          ))}
          <span className="fm-row">
            <span className="fm-check">
              <svg viewBox="0 0 12 12" fill="none">
                <path d="M2.5 6.5 5 9l4.5-6" pathLength="1" />
              </svg>
            </span>
            <i />
          </span>
        </span>
      )
    case 'scan':
      return (
        <>
          <Page className="art-move sc-page" lines={5} style={css({ '--x': '-26px', '--fr': '-14deg', '--fs': 0.82, '--fx': '-6px', '--at': '360ms' })} />
          <span className="ab sc-frame" style={css({ '--x': '-26px' })} />
          <span className="ab art-pill art-pop" style={css({ '--x': '48px', '--y': '22px', '--at': '1000ms' })}>
            PDF
          </span>
        </>
      )
    case 'idcard':
      return (
        <>
          <Page className="art-in" lines={0} style={css({ '--s': 1.5, '--at': '60ms' })} />
          <span className="ab idc art-in" style={css({ '--y': '-15px', '--fx': '-70px', '--fy': '-10px', '--fr': '-16deg', '--at': '320ms' })}>
            <span className="idc-face" />
            <i />
            <i />
          </span>
          <span className="ab idc back art-in" style={css({ '--y': '15px', '--fx': '70px', '--fy': '10px', '--fr': '16deg', '--at': '500ms' })}>
            <i />
            <i />
            <i />
          </span>
        </>
      )
    case 'photo':
      return (
        <>
          <span className="ab ph art-in" style={css({ '--at': '60ms' })}>
            <span className="ph-head" />
            <span className="ph-body" />
          </span>
          <span className="ab ph-crop" />
          <span className="ab ph-strip art-pop" style={css({ '--y': '35px', '--at': '900ms' })}>
            NAME · 01/01
          </span>
          <span className="ab art-pill art-pop" style={css({ '--x': '62px', '--y': '-24px', '--at': '1100ms' })}>
            48 KB
          </span>
        </>
      )
    case 'tamilfont':
      return (
        <>
          <span className="ab tf-box art-in" style={css({ '--y': '-8px', '--at': '60ms' })}>
            <span className="tf-old">
              {'jkpo;'.split('').map((c, i) => (
                <span key={i} className="tf-ch" style={css({ '--at': `${380 + i * 60}ms` })}>
                  {c}
                </span>
              ))}
            </span>
            <span className="tf-new tamil art-in" style={css({ '--fy': '10px', '--at': '760ms' })}>
              தமிழ்
            </span>
          </span>
          <span className="ab art-pill grey art-out" style={css({ '--y': '36px', '--at': '600ms' })}>
            Bamini
          </span>
          <span className="ab art-pill art-pop" style={css({ '--y': '36px', '--at': '960ms' })}>
            Unicode
          </span>
        </>
      )
  }
}

export default function ToolArt({ kind, label }: { kind: ArtKind; label: string }) {
  const [run, setRun] = useState(0)
  return (
    <button type="button" className="tool-art" onClick={() => setRun((n) => n + 1)} aria-label={`${label}. Tap to play the animation again.`}>
      <span className="art" key={run} aria-hidden="true">
        <Scene kind={kind} />
      </span>
    </button>
  )
}
