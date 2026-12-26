import { type FormEvent, useState } from 'react'
import { Modal, PasswordField } from './ui'

export function Settings({ vaultName, onRename, folderName, lastExport, reminderDays, onChooseFolder, onExport, onImport, onChangePassword }: {
  vaultName: string; onRename: (name: string) => void; folderName?: string; lastExport?: string | null; reminderDays: number
  onChooseFolder: () => void; onExport: () => void; onImport: () => void; onChangePassword: () => void
}) {
  return <div className="page settings">
    <h1>Settings</h1>
    <section><div><h2>Backup</h2><p>{lastExport ? `Last exported from this device on ${new Date(lastExport).toLocaleString()}.` : 'Never exported from this device.'} You get a reminder when the vault has changed and the last backup is more than {reminderDays} days old.</p></div><button className="primary" onClick={onExport}>Export encrypted backup</button></section>
    <section><div><h2>Sync folder</h2><p>{folderName ? <>This device syncs with <b>{folderName}</b>.</> : 'No folder chosen on this device yet.'} Pick a folder your cloud drive keeps in sync. Only encrypted files are written there.</p></div><button onClick={onChooseFolder}>{folderName ? 'Choose another folder' : 'Choose folder and sync'}</button></section>
    <section><div><h2>Import from another app</h2><p>Bring in a Chrome password CSV or an unencrypted Bitwarden JSON export. You can review it before anything is saved.</p></div><button onClick={onImport}>Import passwords</button></section>
    <section><div><h2>Vault name</h2><p>Helps you tell vaults apart on this device. It is not encrypted, because it is shown before you unlock, and it is not synced or exported.</p></div>
      <form key={vaultName} onSubmit={(event) => { event.preventDefault(); onRename(String(new FormData(event.currentTarget).get('name')).trim()) }}><input name="name" aria-label="Vault name" placeholder="Personal" maxLength={40} defaultValue={vaultName} /><button>Save name</button></form></section>
    <section><div><h2>Master password</h2><p>Older backups keep opening with the password they were made with.</p></div><button onClick={onChangePassword}>Change master password</button></section>
  </div>
}

export function PasswordChange({ onClose, onChange }: { onClose: () => void; onChange: (current: string, next: string) => Promise<void> }) {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('')
    if (next !== confirm) { setError('New master passwords do not match.'); return }
    setBusy(true)
    try { await onChange(current, next) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not change the master password.') } finally { setBusy(false) }
  }
  return <Modal label="Change master password" onClose={onClose}><form onSubmit={submit}>
    <header><h2>Change master password</h2></header>
    <div className="fields">
      <PasswordField label="Current master password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required />
      <PasswordField label="New master password" autoComplete="new-password" hint="At least 12 characters." minLength={12} value={next} onChange={(event) => setNext(event.target.value)} required />
      <PasswordField label="Confirm new password" autoComplete="new-password" minLength={12} value={confirm} onChange={(event) => setConfirm(event.target.value)} required />
    </div>
    <footer>{error && <p className="error" role="alert">{error}</p>}<span className="spacer" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Changing…' : 'Change password'}</button></footer>
  </form></Modal>
}
