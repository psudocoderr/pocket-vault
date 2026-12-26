import { type FormEvent, useEffect, useRef, useState } from 'react'
import { activeHeader, getMeta, localHeaders, nameKey, setActiveVault } from './storage'
import type { VaultHeader } from './types'
import { PasswordField } from './ui'

export function Unlock({ hasVault, message, onUnlock, onSetup, onImport }: { hasVault: boolean; message?: string; onUnlock: (password: string) => Promise<void>; onSetup: (password: string) => Promise<void>; onImport: (file: File, password: string) => Promise<void> }) {
  const [master, setMaster] = useState(''); const [confirm, setConfirm] = useState('')
  const [file, setFile] = useState<File>()
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const [vaults, setVaults] = useState<Array<VaultHeader & { name?: string }>>([]); const [active, setActive] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    void Promise.all([
      localHeaders().then((all) => Promise.all(all.map(async (header) => ({ ...header, name: await getMeta<string>(nameKey(header.vaultId)) })))),
      activeHeader(),
    ]).then(([all, current]) => { setVaults(all); setActive(current?.vaultId ?? '') })
  }, [])
  const creating = !hasVault && !file
  const name = vaults.find((vault) => vault.vaultId === active)?.name
  const choose = async (vaultId: string) => { await setActiveVault(vaultId); setActive(vaultId); setError('') }
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true)
    try {
      if (file) await onImport(file, master)
      else if (hasVault) await onUnlock(master)
      else { if (master !== confirm) throw new Error('Master passwords do not match.'); await onSetup(master) }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open the vault.') } finally { setBusy(false) }
  }
  return <main className="unlock"><section className="unlock-tag">
    <p className="unlock-name">{(!file && name) || 'Pocket Vault'}</p>
    <h1>{file ? 'Import encrypted vault' : hasVault ? 'Unlock your vault' : 'Create your vault'}</h1>
    {message && <p className="muted" role="status">{message}</p>}
    {file && <p className="muted">Enter the master password that was used for {file.name}.</p>}
    {creating && <p className="muted">Your passwords are encrypted and stay on this device. One master password opens them.</p>}
    <form onSubmit={submit}>
      {!file && vaults.length > 1 && <div className="field"><label htmlFor="vault-picker">Vault on this device</label><select id="vault-picker" value={active} disabled={busy} onChange={(event) => { void choose(event.target.value) }}>{vaults.map((vault) => <option key={vault.vaultId} value={vault.vaultId}>{vault.name || vault.vaultId.slice(0, 6)}{vault.updatedAt && ` · password set ${new Date(vault.updatedAt).toLocaleString()}`}</option>)}</select></div>}
      <PasswordField label="Master password" autoFocus autoComplete={creating ? 'new-password' : 'current-password'} hint={creating ? 'At least 12 characters. A few unrelated words work well.' : undefined} value={master} onChange={(event) => setMaster(event.target.value)} minLength={12} required />
      {creating && <PasswordField label="Confirm master password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={12} required />}
      {creating && <p className="warning">Nobody can reset this password. If you lose it, you lose the vault.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Opening…' : file ? 'Import and unlock' : hasVault ? 'Unlock vault' : 'Create vault'}</button>
    </form>
    <input ref={fileInput} type="file" hidden accept="application/json,.json" onChange={(event) => { setFile(event.target.files?.[0]); setError('') }} />
    <button className="link" onClick={() => { if (file) { setFile(undefined); if (fileInput.current) fileInput.current.value = '' } else fileInput.current?.click() }}>{file ? 'Cancel import' : hasVault ? 'Import a different encrypted vault' : 'I already have an encrypted backup'}</button>
  </section></main>
}
