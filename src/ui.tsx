import { type CSSProperties, type InputHTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { generateTotp, totpSettings } from './totp'
import type { RecordKind } from './types'

const paths = {
  vault: 'M12 3 6 8v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8zM12 9.5v.01',
  generator: 'M8 20a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM11 13l8-9M15.500 8l3 2.500',
  health: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.500-7-10V6zM9 12l2 2 4-4',
  history: 'M4 12a8 8 0 1 0 2.500-5.800L4 8.500M4 4v4.500h4.500M12 8v4l3 2',
  settings: 'M4 7h16M4 12h16M4 17h16M8 5v4M15 10v4M10 15v4',
  sync: 'M5 10a7 7 0 0 1 12-3l2 2M19 5v4h-4M19 14a7 7 0 0 1-12 3l-2-2M5 19v-4h4',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z',
  back: 'M14 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6 6 18',
}
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>
}

/** A key tag: its colour is the item type, its letter the item. */
export function Tag({ kind, title, large }: { kind: RecordKind; title: string; large?: boolean }) {
  return <span className={`tag tag-${kind}${large ? ' tag-large' : ''}`} aria-hidden="true">{[...title.trim()][0]?.toUpperCase()}</span>
}

export function Characters({ value }: { value: string }) {
  return <>{[...value].map((character, index) => <span key={index} className={/\d/.test(character) ? 'digit' : /\p{L}|\s/u.test(character) ? undefined : 'symbol'}>{character}</span>)}</>
}

export type Copy = (value: string) => Promise<boolean>
export function CopyButton({ value, what, onCopy }: { value: string; what: string; onCopy: Copy }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  return <button type="button" className="small" aria-label={`Copy ${what}`} onClick={async () => setCopied(await onCopy(value))}>{copied ? 'Copied' : 'Copy'}</button>
}

export function Field({ label, hint, children, ...input }: { label: string; hint?: string; children?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <div className="control"><input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />{children}</div>
    {hint && <p className="hint" id={`${id}-hint`}>{hint}</p>}
  </div>
}
export function PasswordField({ children, ...field }: Parameters<typeof Field>[0]) {
  const [shown, setShown] = useState(false)
  return <Field {...field} className="mono" type={shown ? 'text' : 'password'} spellCheck={false}>
    <button type="button" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>{children}
  </Field>
}

export function Modal({ label, className = '', onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector('input')?.focus()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className={`modal ${className}`} aria-label={label}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }}>{children}</dialog>
}

export function TotpCode({ secret, onCopy }: { secret: string; onCopy?: Copy }) {
  const [code, setCode] = useState('')
  const [time, setTime] = useState({ left: 30, period: 30 })
  const [invalid, setInvalid] = useState('')
  useEffect(() => {
    let active = true
    const update = async () => {
      const timestamp = Date.now()
      try {
        const { period } = totpSettings(secret)
        setTime({ left: period - Math.floor(timestamp / 1000) % period, period })
        const next = await generateTotp(secret, timestamp)
        if (active) { setCode(next); setInvalid('') }
      } catch (error) {
        if (active) { setCode(''); setInvalid(error instanceof Error ? error.message : 'Could not generate a code.') }
      }
    }
    void update()
    const timer = window.setInterval(() => { void update() }, 1000)
    return () => { active = false; window.clearInterval(timer) }
  }, [secret])

  if (invalid) return <p className="error">{invalid}</p>
  const half = Math.ceil(code.length / 2)
  return <div className="totp-code">
    <strong aria-label="Current authenticator code"><span>{code.slice(0, half)}</span><span>{code.slice(half)}</span></strong>
    <span className="countdown"><i className="ring" style={{ '--left': time.left / time.period } as CSSProperties} />{time.left}s left</span>
    {onCopy && code && <CopyButton value={code} what="code" onCopy={onCopy} />}
  </div>
}
