import { useState } from 'react'
import ToolArt from '../components/ToolArt'
import { PasswordField } from '../components/crop'
import { FilePicker, ResultCard, Status, ToolShell, useTask } from '../components/ui'
import { isPdf, outName, readFile } from '../lib/files'
import { formatBytes, type Bytes } from '../lib/pdf'
import { isLocked, PasswordError, protectPdf, unlockPdf } from '../lib/pdfCrypt'

type PdfFile = { name: string; bytes: Bytes }

function FileBar({ file, onChange }: { file: PdfFile; onChange: () => void }) {
  return (
    <div className="file-bar">
      <strong className="ellipsis">{file.name}</strong>
      <span className="muted">{formatBytes(file.bytes.length)}</span>
      <button className="link" onClick={onChange}>
        Change
      </button>
    </div>
  )
}

/* ------------------------------------------------------------------ Unlock */

export function UnlockTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<PdfFile | null>(null)
  const [need, setNeed] = useState<'need' | 'wrong' | null>(null)
  const [password, setPassword] = useState('')
  const [result, setResult] = useState<{ bytes: Bytes; onlyRestrictions: boolean } | null>(null)
  const [notLocked, setNotLocked] = useState(false)
  const task = useTask()

  function reset() {
    setFile(null)
    setNeed(null)
    setPassword('')
    setResult(null)
    setNotLocked(false)
    task.setError('')
  }

  async function attempt(bytes: Bytes, pw: string) {
    try {
      const r = await unlockPdf(bytes, pw)
      if (!r.wasLocked) setNotLocked(true)
      else setResult({ bytes: r.bytes, onlyRestrictions: r.onlyRestrictions })
      setNeed(null)
    } catch (e) {
      if (e instanceof PasswordError) setNeed(pw ? 'wrong' : 'need')
      else throw e
    }
  }

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    reset()
    const bytes = await readFile(f)
    setFile({ name: f.name, bytes })
    await task.run('Checking…', () => attempt(bytes, ''))
  }

  return (
    <ToolShell
      art={<ToolArt kind="unlock" label="A padlock opening on a PDF" />}
      title="Unlock PDF"
      subtitle="Remove the password and print/copy limits, so the file opens straight away"
      onBack={onBack}
    >
      {!file ? (
        <>
          <FilePicker label="Choose a locked PDF" accept="application/pdf,.pdf" onFiles={pick} />
          <p className="hint">
            You need the password once. PDFMate can't guess or break passwords; it only removes them from files you can
            already open.
          </p>
        </>
      ) : (
        <FileBar file={file} onChange={reset} />
      )}

      {file && need && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault()
            if (password) task.run('Unlocking…', () => attempt(file.bytes, password))
          }}
        >
          <strong>Type this PDF's password</strong>
          <PasswordField label="Password" value={password} onChange={setPassword} invalid={need === 'wrong'} autoFocus />
          {need === 'wrong' && <p className="error-text">That password is not right. Check capital letters and try again.</p>}
          <p className="hint">
            e-Aadhaar: first 4 letters of your name in CAPITALS + year of birth, e.g. <code>SURE1990</code>. Bank
            statements often use your date of birth or customer ID; check the e-mail they came with.
          </p>
          <button className="btn wide" disabled={!password || !!task.busy}>
            Unlock PDF
          </button>
        </form>
      )}

      {notLocked && <p className="ok-text">✓ This PDF has no password or limits. You can use it as it is.</p>}
      <Status busy={task.busy} error={task.error} />
      {file && result && (
        <>
          <ResultCard
            bytes={result.bytes}
            name={outName(file.name, 'unlocked')}
            note={<span className="ok-text">✓ {result.onlyRestrictions ? 'print & copy limits removed' : 'password removed'}</span>}
          />
          <p className="hint">The new copy opens without a password. Keep it safe: anyone with this file can now read it.</p>
        </>
      )}
    </ToolShell>
  )
}

/* ----------------------------------------------------------------- Protect */

function strength(pw: string): { label: string; ok: boolean } {
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((r) => r.test(pw)).length
  if (pw.length < 6) return { label: 'Too short: use 6 or more characters', ok: false }
  if (pw.length >= 10 && kinds >= 3) return { label: 'Strong', ok: true }
  if (pw.length >= 8 && kinds >= 2) return { label: 'Good', ok: true }
  return { label: 'Weak: mix letters and numbers, or make it longer', ok: true }
}

export function ProtectTool({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<PdfFile | null>(null)
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [restrict, setRestrict] = useState(false)
  const [result, setResult] = useState<Bytes | null>(null)
  const task = useTask()

  async function pick([f]: File[]) {
    if (!isPdf(f)) return task.setError('Please choose a PDF file.')
    task.setError('')
    setResult(null)
    const bytes = await readFile(f)
    if (await isLocked(bytes).catch(() => false))
      return task.setError('This PDF already has a password. Remove it with “Unlock PDF” first, then add a new one.')
    setFile({ name: f.name, bytes })
  }

  const s = strength(pw)
  const mismatch = again.length > 0 && again !== pw
  const ready = !!file && s.ok && pw === again

  return (
    <ToolShell
      art={<ToolArt kind="protect" label="A padlock closing on a PDF" />}
      title="Protect PDF"
      subtitle="Add a password, so only people who know it can open the file"
      onBack={onBack}
    >
      {!file ? (
        <FilePicker label="Choose a PDF" accept="application/pdf,.pdf" onFiles={pick} />
      ) : (
        <>
          <FileBar file={file} onChange={() => (setFile(null), setResult(null))} />
          <div className="panel">
            <PasswordField label="Password" value={pw} onChange={(v) => (setPw(v), setResult(null))} autoComplete="new-password" />
            {pw && <p className={s.ok ? 'hint' : 'error-text'}>{s.label}</p>}
            <PasswordField
              label="Type it again"
              value={again}
              onChange={(v) => (setAgain(v), setResult(null))}
              autoComplete="new-password"
              invalid={mismatch}
            />
            {mismatch && <p className="error-text">The two passwords are different.</p>}
            <label className="check">
              <input type="checkbox" checked={restrict} onChange={(e) => (setRestrict(e.target.checked), setResult(null))} />
              Also block printing, copying and editing
            </label>
            {restrict && (
              <p className="hint">
                Adobe Reader, Chrome and most apps follow this, but some apps ignore it. The password itself always works.
              </p>
            )}
          </div>
          <p className="warn-text">
            ⚠ If you forget this password, nobody can open the file, not even PDFMate. Keep the original or write the
            password down.
          </p>
          <button
            className="btn wide"
            disabled={!ready || !!task.busy}
            onClick={() =>
              task.run('Locking…', async () => setResult(await protectPdf(file.bytes, { password: pw, restrict })))
            }
          >
            Add password
          </button>
        </>
      )}
      <Status busy={task.busy} error={task.error} />
      {file && result && (
        <ResultCard bytes={result} name={outName(file.name, 'protected')} note={<span className="ok-text">🔒 AES-256 password</span>} />
      )}
    </ToolShell>
  )
}
