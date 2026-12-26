import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { passphrase, password, type PasswordOptions } from './generator'
import { Conflicts } from './Conflicts'
import { Health } from './Health'
import { activeHeader, getMeta, localHeaders, setActiveVault, setMeta } from './storage'
import { VaultSession } from './vault'
import { generateTotp, totpSettings } from './totp'
import { isDuplicateRecord, parseProviderImport } from './providerImport'
import type { NewVaultRecord, RecordKind, VaultHeader, VaultRecord, VaultState } from './types'

type SyncFolder = FileSystemDirectoryHandle & { requestPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState> }
type DirectoryPickerWindow = Window & { showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<SyncFolder> }

const screens = {
  vault: { label: 'Vault', heading: 'Your vault' },
  generator: { label: 'Generator', heading: 'Password generator' },
  health: { label: 'Health', heading: 'Password health' },
  history: { label: 'History', heading: 'Encrypted history' },
  settings: { label: 'Settings', heading: 'Vault settings' },
}
type Screen = keyof typeof screens
const emptyState: VaultState = { records: [], revisions: [], warnings: [] }
const kinds: RecordKind[] = ['login', 'card', 'note', 'secret']
const kindName: Record<RecordKind, string> = { login: 'Login', card: 'Payment card', note: 'Secure note', secret: 'Developer secret' }
const backupReminderDays = 14
const nameKey = (vaultId: string) => `vault-name:${vaultId}`
const folderKey = (session: VaultSession) => `sync-folder:${session.getHeader().vaultId}`
const exportKey = (session: VaultSession) => `last-export:${session.getHeader().vaultId}`
const initialGenerator: PasswordOptions = { length: 20, lower: true, upper: true, numbers: true, symbols: true }

function App() {
  const [hasVault, setHasVault] = useState<boolean | null>(null)
  const [session, setSession] = useState<VaultSession | null>(null)
  const [state, setState] = useState<VaultState>(emptyState)
  const [screen, setScreen] = useState<Screen>('vault')
  const [notice, setNotice] = useState('')
  const [editor, setEditor] = useState<{ kind: RecordKind; record?: VaultRecord } | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [importReview, setImportReview] = useState<{ fileName: string; provider: string; records: NewVaultRecord[]; duplicates: number; skipped: number } | null>(null)
  const [syncFolder, setSyncFolder] = useState<SyncFolder>()
  // undefined while loading, null when this vault was never exported from this device.
  const [lastExport, setLastExport] = useState<string | null>()
  const [vaultName, setVaultName] = useState('')
  const [reminderHidden, setReminderHidden] = useState(false)
  const providerFileInput = useRef<HTMLInputElement>(null)
  const inactivity = useRef<number>()

  // Everything holding decrypted data must be dropped here, including open dialogs.
  const lock = useCallback((message = '') => {
    session?.lock()
    setSession(null); setState(emptyState); setEditor(null); setImportReview(null); setChangingPassword(false); setNotice(message)
  }, [session])

  useEffect(() => { activeHeader().then((header) => setHasVault(Boolean(header))) }, [])
  useEffect(() => {
    if (!session) return
    const reset = () => {
      window.clearTimeout(inactivity.current)
      inactivity.current = window.setTimeout(() => lock('Vault locked after five minutes of inactivity.'), 5 * 60 * 1000)
    }
    const events = ['pointerdown', 'keydown', 'touchstart']
    events.forEach((name) => window.addEventListener(name, reset))
    reset()
    return () => { events.forEach((name) => window.removeEventListener(name, reset)); window.clearTimeout(inactivity.current) }
  }, [session, lock])

  useEffect(() => {
    setSyncFolder(undefined); setLastExport(undefined); setVaultName(''); setReminderHidden(false)
    if (!session) return
    let active = true
    void Promise.all([getMeta<SyncFolder>(folderKey(session)), getMeta<string>(exportKey(session)), getMeta<string>(nameKey(session.getHeader().vaultId))]).then(([folder, exported, name]) => {
      if (active) { setSyncFolder(folder); setLastExport(exported ?? null); setVaultName(name ?? '') }
    })
    return () => { active = false }
  }, [session])

  const unlock = async (masterPassword: string) => {
    const next = await VaultSession.unlock(masterPassword)
    setSession(next); setState(next.getState()); setNotice('Vault unlocked locally. Nothing was sent to a server.')
  }
  const setup = async (masterPassword: string) => {
    const next = await VaultSession.create(masterPassword)
    setSession(next); setState(next.getState()); setHasVault(true); setNotice('Vault created. Keep your master password safe—there is no recovery path.')
  }
  const renameVault = async (name: string) => {
    if (!session) return
    await setMeta(nameKey(session.getHeader().vaultId), name)
    setVaultName(name); setNotice(name ? `This vault is now called “${name}” on this device.` : 'Vault name removed.')
  }
  const refresh = () => { if (session) setState(session.getState()) }
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value) } catch { setNotice('Could not copy to the clipboard.'); return }
    setNotice('Copied to clipboard. It will be cleared after 30 seconds, or when you next return to this window.')
    const clear = async () => {
      // Browsers only allow clipboard access from the focused window.
      if (!document.hasFocus()) { window.addEventListener('focus', () => { void clear() }, { once: true }); return }
      try {
        // Compare first so a later copy by the user is never overwritten.
        if (await navigator.clipboard.readText() === value) await navigator.clipboard.writeText('')
      } catch { setNotice('The clipboard could not be cleared automatically. Copy something else to replace the copied secret.') }
    }
    window.setTimeout(() => { void clear() }, 30_000)
  }
  const prepareProviderImport = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) { setNotice('Choose an export file smaller than 10 MB.'); return }
    try {
      const parsed = parseProviderImport(file.name, await file.text())
      const seen: NewVaultRecord[] = [...state.records]
      const records: NewVaultRecord[] = []
      let duplicates = 0
      for (const record of parsed.records) {
        if (seen.some((existing) => isDuplicateRecord(record, existing))) duplicates += 1
        else { records.push(record); seen.push(record) }
      }
      setImportReview({ fileName: file.name, provider: parsed.provider, records, duplicates, skipped: parsed.skipped })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not read this provider export.')
    }
  }
  const importProviderRecords = async () => {
    if (!session || !importReview) return
    const count = importReview.records.length
    await session.upsertMany(importReview.records)
    refresh(); setImportReview(null)
    setNotice(`Imported ${count} item${count === 1 ? '' : 's'} as one encrypted revision. Delete the plaintext export file from your device.`)
  }
  const sync = async (chooseFolder = false) => {
    if (!session) return
    let directory = chooseFolder ? undefined : syncFolder
    if (directory) {
      // Resolves without a prompt while the browser still remembers the permission.
      if (await directory.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error(`Allow access to “${directory.name}” to sync, or choose another folder in Settings.`)
    } else {
      const picker = (window as DirectoryPickerWindow).showDirectoryPicker
      if (!picker) throw new Error('Folder sync needs Chromium desktop. Use encrypted export/import in this browser.')
      directory = await picker({ mode: 'readwrite' })
    }
    try { await session.sync(directory) } catch (error) {
      if (directory !== syncFolder || !(error instanceof DOMException) || error.name !== 'NotFoundError') throw error
      await setMeta(folderKey(session), undefined); setSyncFolder(undefined)
      throw new Error(`The sync folder “${directory.name}” could not be found. Click Sync folder to choose it again.`)
    }
    // Remembered only after a successful sync, so a wrong folder is never kept.
    await setMeta(folderKey(session), directory); setSyncFolder(directory)
    refresh(); setNotice(`Encrypted repository synchronized. Folder: “${directory.name}”.`)
  }
  const download = async () => {
    if (!session) return
    const content = await session.export()
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    anchor.download = 'pocket-vault-export.json'; anchor.click(); URL.revokeObjectURL(anchor.href)
    const exportedAt = new Date().toISOString()
    await setMeta(exportKey(session), exportedAt); setLastExport(exportedAt)
    setNotice('Encrypted vault export downloaded.')
  }
  const backupDue = isBackupDue(state, lastExport)
  if (hasVault === null) return <main className="loading">Opening Pocket Vault…</main>
  if (!session) return <UnlockScreen hasVault={hasVault} onUnlock={unlock} onSetup={setup} onImport={async (file, master) => {
    const next = await VaultSession.importAndUnlock(file, master); setSession(next); setState(next.getState()); setHasVault(true); setNotice('Encrypted vault imported and unlocked.')
  }} />
  return <main className="app-shell">
    <aside className="sidebar"><div className="brand"><img src="/vault.svg" /> <span>Pocket Vault</span></div>
      <nav>{(Object.keys(screens) as Screen[]).map((item) => <button key={item} className={screen === item ? 'active' : ''} onClick={() => setScreen(item)}>{screens[item].label}</button>)}</nav>
      <div className="sidebar-bottom"><button onClick={() => providerFileInput.current?.click()}>Import passwords</button><input ref={providerFileInput} type="file" accept=".csv,.json,text/csv,application/json" aria-label="Choose provider export" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void prepareProviderImport(file) }} /><button onClick={() => sync().catch((error) => setNotice(error.message))}>Sync folder</button><button onClick={() => download().catch((error) => setNotice(error.message))}>Encrypted export</button><button className="quiet" onClick={() => lock()}>Lock vault</button></div>
    </aside>
    <section className="content"><header><div><p className="eyebrow">{vaultName || 'Local-first personal alpha'}</p><h1>{screens[screen].heading}</h1></div><div className="status">● Encrypted locally</div></header>
      {notice && <div className="notice"><span>{notice}</span><button onClick={() => setNotice('')}>×</button></div>}
      {backupDue && !reminderHidden && <div className="warning backup-reminder" role="status"><span>{lastExport ? `Your last backup was on ${new Date(lastExport).toLocaleDateString()}, and the vault has changed since.` : 'This vault has never been exported from this device.'} Pocket Vault has no recovery service.</span><button className="copy" onClick={() => download().catch((error) => setNotice(error.message))}>Export now</button><button className="copy" onClick={() => setReminderHidden(true)}>Later</button></div>}
      {state.warnings.map((warning) => <div className="warning" key={warning}>{warning}</div>)}
      {screen === 'vault' && <Conflicts records={state.records} onResolve={(id, keep) => { session.resolveConflict(id, keep).then(() => { refresh(); setNotice('Conflict resolved. Sync your folder to share the result.') }).catch((error) => setNotice(error.message)) }} />}
      {screen === 'vault' && <Vault records={state.records} onCopy={copy} onCreate={(kind) => setEditor({ kind })} onEdit={(record) => setEditor({ kind: record.kind, record })} />}
      {screen === 'generator' && <Generator onUse={(value) => { setEditor({ kind: 'login', record: draft('login', { password: value }) }); setScreen('vault') }} onCopy={copy} />}
      {screen === 'health' && <Health records={state.records} onEdit={(record) => setEditor({ kind: record.kind, record })} />}
      {screen === 'history' && <History state={state} onRestore={(id) => { session.restore(id).then(() => { refresh(); setNotice('A new restoring revision was created.') }).catch((error) => setNotice(error.message)) }} />}
      {screen === 'settings' && <Settings vaultName={vaultName} onRename={(name) => { renameVault(name).catch((error) => setNotice(error.message)) }} folderName={syncFolder?.name} lastExport={lastExport} onChooseFolder={() => { sync(true).catch((error) => setNotice(error.message)) }} onChangePassword={() => setChangingPassword(true)} />}
    </section>
    {importReview && <ImportReviewDialog preview={importReview} onClose={() => setImportReview(null)} onImport={() => importProviderRecords().catch((error) => setNotice(error instanceof Error ? error.message : 'Could not import records.'))} />}
    {editor && <RecordEditor editor={editor} onClose={() => setEditor(null)} onSave={async (record) => { await session.upsert(record); refresh(); setEditor(null); setNotice('Encrypted revision saved locally.') }} onDelete={editor.record?.id ? async () => { if (!window.confirm(`Delete “${editor.record!.title}”? Its encrypted history will remain available for restoration.`)) return; await session.remove(editor.record!.id); refresh(); setEditor(null); setNotice('Record deleted. Its earlier encrypted revisions remain in history.') } : undefined} onCopy={copy} />}
    {changingPassword && <PasswordChangeDialog onClose={() => setChangingPassword(false)} onChange={async (current, next) => { await session.changeMasterPassword(current, next); setChangingPassword(false); setNotice('Master password changed locally. Sync your folder before locking this device.') }} />}
  </main>
}

function UnlockScreen({ hasVault, onUnlock, onSetup, onImport }: { hasVault: boolean; onUnlock: (password: string) => Promise<void>; onSetup: (password: string) => Promise<void>; onImport: (file: File, password: string) => Promise<void> }) {
  const [master, setMaster] = useState(''); const [confirm, setConfirm] = useState(''); const [file, setFile] = useState<File>(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const [vaults, setVaults] = useState<Array<VaultHeader & { name?: string }>>([]); const [active, setActive] = useState('')
  useEffect(() => { void Promise.all([localHeaders().then((all) => Promise.all(all.map(async (header) => ({ ...header, name: await getMeta<string>(nameKey(header.vaultId)) })))), activeHeader()]).then(([all, current]) => { setVaults(all); setActive(current?.vaultId ?? '') }) }, [])
  const choose = async (vaultId: string) => { await setActiveVault(vaultId); setActive(vaultId); setError('') }
  const submit = async (event: FormEvent) => { event.preventDefault(); setError(''); setBusy(true); try { if (file) await onImport(file, master); else if (hasVault) await onUnlock(master); else { if (master !== confirm) throw new Error('Master passwords do not match.'); await onSetup(master) } } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open vault.') } finally { setBusy(false) } }
  return <main className="unlock"><section className="unlock-card"><div className="brand large"><img src="/vault.svg" /><span>Pocket Vault</span></div><p className="eyebrow">A local-first password vault</p><h1>{file ? 'Import encrypted vault' : hasVault ? 'Unlock your vault' : 'Create your vault'}</h1><p className="muted">Your master password is never stored or sent over the network.</p><form onSubmit={submit}>{!file && vaults.length > 1 && <label>Vault on this device<select value={active} disabled={busy} onChange={(event) => { void choose(event.target.value) }}>{vaults.map((vault) => <option key={vault.vaultId} value={vault.vaultId}>{vault.name || vault.vaultId.slice(0, 6)}{vault.updatedAt && ` · password set ${new Date(vault.updatedAt).toLocaleString()}`}</option>)}</select></label>}<label>Master password<input autoFocus type="password" autoComplete="current-password" value={master} onChange={(event) => setMaster(event.target.value)} minLength={12} required /></label>{!hasVault && !file && <label>Confirm master password<input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={12} required /></label>}<button className="primary" disabled={busy}>{busy ? 'Working securely…' : file ? 'Import and unlock' : hasVault ? 'Unlock vault' : 'Create encrypted vault'}</button></form>{error && <p className="error">{error}</p>}<label className="file-button">{hasVault ? 'Import a different encrypted vault' : 'Import an encrypted vault instead'}<input type="file" accept="application/json,.json" onChange={(event: ChangeEvent<HTMLInputElement>) => setFile(event.target.files?.[0])} /></label>{file && <button className="link" onClick={() => setFile(undefined)}>Use {hasVault ? 'local' : 'new'} vault instead</button>} {!hasVault && <p className="warning"><strong>No recovery:</strong> losing this password means losing access to the vault.</p>}</section></main>
}

function Vault({ records, onCopy, onCreate, onEdit }: { records: VaultRecord[]; onCopy: (value: string) => void; onCreate: (kind: RecordKind) => void; onEdit: (record: VaultRecord) => void }) {
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState<RecordKind | 'all'>('all')
  const filtered = useMemo(() => records.filter((record) => (filter === 'all' || record.kind === filter) && `${record.title} ${record.username ?? ''} ${record.url ?? ''} ${record.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())), [records, filter, query])
  return <><div className="toolbar"><input aria-label="Search vault" placeholder="Search decrypted vault…" value={query} onChange={(event) => setQuery(event.target.value)} /><select value={filter} onChange={(event) => setFilter(event.target.value as RecordKind | 'all')}><option value="all">All item types</option>{kinds.map((kind) => <option key={kind} value={kind}>{kindName[kind]}</option>)}</select><details><summary className="primary">New item</summary><div className="menu">{kinds.map((kind) => <button key={kind} onClick={() => onCreate(kind)}>{kindName[kind]}</button>)}</div></details></div><div className="records">{filtered.length ? filtered.map((record) => <article className="record" key={record.id} onClick={() => onEdit(record)}><div className="record-icon">{record.kind[0].toUpperCase()}</div><div className="record-body"><strong>{record.title}</strong><span>{record.username || record.url || record.holder || record.tags.join(', ') || kindName[record.kind]}</span></div>{record.totpSecret && <TotpCode secret={record.totpSecret} onCopy={onCopy} />} {primary(record) && <button className="copy" onClick={(event) => { event.stopPropagation(); onCopy(primary(record)!) }}>Copy</button>}</article>) : <div className="empty"><h2>No matching items</h2><p>Create a login, card, secure note, or developer secret. Everything is encrypted before it is stored.</p></div>}</div></>
}

function Generator({ onUse, onCopy }: { onUse: (value: string) => void; onCopy: (value: string) => void }) {
  const [mode, setMode] = useState<'password' | 'passphrase'>('password'); const [options, setOptions] = useState(initialGenerator); const [value, setValue] = useState(() => password(initialGenerator)); const [count, setCount] = useState(5); const [separator, setSeparator] = useState('-'); const regenerate = () => setValue(mode === 'password' ? password(options) : passphrase(count, separator, true, true))
  useEffect(() => { setValue(mode === 'password' ? password(options) : passphrase(count, separator, true, true)) }, [mode, options, count, separator])
  const alphabet = (options.lower ? 24 : 0) + (options.upper ? 24 : 0) + (options.numbers ? 8 : 0) + (options.symbols ? 24 : 0)
  const lastGroup = [options.lower, options.upper, options.numbers, options.symbols].filter(Boolean).length === 1
  return <div className="generator"><div className="mode-tabs"><button className={mode === 'password' ? 'active' : ''} onClick={() => setMode('password')}>Random password</button><button className={mode === 'passphrase' ? 'active' : ''} onClick={() => setMode('passphrase')}>Passphrase</button></div><output>{value}</output><div className="generator-actions"><button onClick={regenerate}>Regenerate</button><button onClick={() => onCopy(value)}>Copy</button><button className="primary" onClick={() => onUse(value)}>Use in new login</button></div>{mode === 'password' ? <div className="options"><label>Length <b>{options.length}</b><input type="range" min="12" max="64" value={options.length} onChange={(event) => setOptions({ ...options, length: Number(event.target.value) })} /></label>{(['lower', 'upper', 'numbers', 'symbols'] as const).map((key) => <label className="check" key={key}><input type="checkbox" checked={options[key]} disabled={options[key] && lastGroup} onChange={() => setOptions({ ...options, [key]: !options[key] })} /> Include {key === 'lower' ? 'lowercase' : key === 'upper' ? 'uppercase' : key}</label>)}<p>Estimated entropy: <b>{Math.floor(options.length * Math.log2(alphabet || 1))} bits</b></p></div> : <div className="options"><label>Words <b>{count}</b><input type="range" min="4" max="8" value={count} onChange={(event) => setCount(Number(event.target.value))} /></label><label>Separator<input value={separator} maxLength={2} onChange={(event) => setSeparator(event.target.value)} /></label><p>Five random words are memorable while retaining strong entropy.</p></div>}</div>
}

function History({ state, onRestore }: { state: VaultState; onRestore: (id: string) => void }) { return <div className="history">{state.revisions.length ? state.revisions.map((revision) => <article key={revision.id}><div><strong>{new Date(revision.createdAt).toLocaleString()}</strong><span>{revision.changes.length} protected change{revision.changes.length === 1 ? '' : 's'} · {revision.id.slice(0, 8)}</span></div><button onClick={() => onRestore(revision.id)}>Restore records</button></article>) : <div className="empty"><h2>No revisions yet</h2><p>Every edit becomes an encrypted revision and can be restored here.</p></div>}</div> }

function Settings({ vaultName, onRename, folderName, lastExport, onChooseFolder, onChangePassword }: { vaultName: string; onRename: (name: string) => void; folderName?: string; lastExport?: string | null; onChooseFolder: () => void; onChangePassword: () => void }) {
  return <div className="settings-card"><h2>Vault name</h2><p>Helps you tell vaults apart on this device. It is not encrypted, because it is shown before you unlock, and it is not synced or exported.</p><form key={vaultName} className="sensitive" onSubmit={(event) => { event.preventDefault(); onRename(String(new FormData(event.currentTarget).get('name')).trim()) }}><input name="name" aria-label="Vault name" placeholder="Personal" maxLength={40} defaultValue={vaultName} /><button>Save name</button></form><h2>Master password</h2><p>Changing it re-encrypts only the vault key. Your records and revision history keep their existing encryption.</p><button className="primary" onClick={onChangePassword}>Change master password</button><h2>Sync folder</h2><p>{folderName ? <>This device syncs with <b>{folderName}</b>.</> : 'No folder chosen on this device yet.'}</p><button onClick={onChooseFolder}>{folderName ? 'Choose another folder' : 'Choose folder and sync'}</button><h2>Backup reminder</h2><p>{lastExport ? `Last exported from this device on ${new Date(lastExport).toLocaleString()}.` : 'Never exported from this device.'} You are reminded when the vault has changed and the last export is more than {backupReminderDays} days old. Pocket Vault has no recovery service.</p></div>
}

function PasswordChangeDialog({ onClose, onChange }: { onClose: () => void; onChange: (current: string, next: string) => Promise<void> }) {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [confirm, setConfirm] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => { event.preventDefault(); setError(''); if (next !== confirm) { setError('New master passwords do not match.'); return } setBusy(true); try { await onChange(current, next) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not change the master password.') } finally { setBusy(false) } }
  return <div className="modal-backdrop"><form className="dialog" onSubmit={submit}><h2>Change master password</h2><p className="muted">After changing it, sync the encrypted folder before locking this device.</p><label>Current master password<input autoFocus type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required /></label><label>New master password<input type="password" autoComplete="new-password" minLength={12} value={next} onChange={(event) => setNext(event.target.value)} required /></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength={12} value={confirm} onChange={(event) => setConfirm(event.target.value)} required /></label>{error && <p className="error">{error}</p>}<footer><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Updating…' : 'Change password'}</button></footer></form></div>
}

function ImportReviewDialog({ preview, onClose, onImport }: {
  preview: { fileName: string; provider: string; records: NewVaultRecord[]; duplicates: number; skipped: number }
  onClose: () => void
  onImport: () => void
}) {
  return <div className="modal-backdrop"><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="import-heading">
    <h2 id="import-heading">Review {preview.provider} import</h2>
    <p className="muted">{preview.fileName}</p>
    <p><strong>{preview.records.length}</strong> item{preview.records.length === 1 ? '' : 's'} ready to import.</p>
    {preview.duplicates > 0 && <p>{preview.duplicates} duplicate{preview.duplicates === 1 ? '' : 's'} already in this vault or repeated in the file will be skipped.</p>}
    {preview.skipped > 0 && <p>{preview.skipped} unsupported or empty row{preview.skipped === 1 ? '' : 's'} will be skipped.</p>}
    {preview.records.length > 0 && <ul className="import-list">{preview.records.slice(0, 8).map((record, index) => <li key={index}>{record.title} <span>({record.kind})</span></li>)}</ul>}
    {preview.records.length > 8 && <p className="muted">and {preview.records.length - 8} more</p>}
    <p className="warning">Provider exports contain readable secrets. This import stays in your browser. Delete the export file after importing.</p>
    <footer><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!preview.records.length} onClick={onImport}>Import {preview.records.length} item{preview.records.length === 1 ? '' : 's'}</button></footer>
  </section></div>
}

function TotpCode({ secret, onCopy }: { secret: string; onCopy: (value: string) => void }) {
  const [code, setCode] = useState('')
  const [remaining, setRemaining] = useState(30)
  const [invalid, setInvalid] = useState('')

  useEffect(() => {
    let active = true
    const update = async () => {
      const timestamp = Date.now()
      try {
        const { period } = totpSettings(secret)
        setRemaining(period - Math.floor(timestamp / 1000) % period)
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
  return <div className="totp-code"><strong aria-label="Current authenticator code">{code || '------'}</strong><span>{remaining}s left</span><button type="button" disabled={!code} onClick={(event) => { event.stopPropagation(); onCopy(code) }}>Copy code</button></div>
}

function RecordEditor({ editor, onClose, onSave, onDelete, onCopy }: { editor: { kind: RecordKind; record?: VaultRecord }; onClose: () => void; onSave: (record: Omit<VaultRecord, 'id' | 'createdAt' | 'updatedAt'> & Partial<Pick<VaultRecord, 'id' | 'createdAt'>>) => Promise<void>; onDelete?: () => Promise<void>; onCopy: (value: string) => void }) {
  const [form, setForm] = useState<VaultRecord>(editor.record ?? draft(editor.kind)); const [tags, setTags] = useState(form.tags.join(', ')); const [reveal, setReveal] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<void>) => { setError(''); setBusy(true); try { await action() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not store this change.') } finally { setBusy(false) } }
  const set = (key: keyof VaultRecord, value: string) => setForm({ ...form, [key]: value })
  const submit = async (event: FormEvent) => { event.preventDefault(); if (!form.title.trim()) return; await run(() => onSave({ ...form, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean), customFields: form.customFields })) }
  const sensitive = (label: string, key: 'password' | 'totpSecret' | 'number' | 'cvc' | 'pin' | 'value') => <label>{label}<div className="sensitive"><input type={reveal ? 'text' : 'password'} value={form[key] ?? ''} onChange={(event) => set(key, event.target.value)} /><button type="button" onClick={() => setReveal(!reveal)}>{reveal ? 'Hide' : 'Reveal'}</button>{form[key] && <button type="button" onClick={() => onCopy(form[key] ?? '')}>Copy</button>}</div></label>
  return <div className="modal-backdrop" role="presentation"><form className="editor" onSubmit={submit}><header><div><p className="eyebrow">Encrypted {kindName[editor.kind]}</p><h2>{editor.record?.id ? 'Edit item' : `New ${kindName[editor.kind].toLowerCase()}`}</h2></div><button type="button" className="icon" onClick={onClose}>×</button></header><div className="form-grid"><label>Title<input autoFocus value={form.title} onChange={(event) => set('title', event.target.value)} required /></label>{editor.kind === 'login' && <><label>Website URL<input type="url" value={form.url ?? ''} onChange={(event) => set('url', event.target.value)} /></label><label>Username or email<input value={form.username ?? ''} onChange={(event) => set('username', event.target.value)} /></label>{sensitive('Password', 'password')}<div className="wide"><label>Authenticator setup key (Base32)<div className="sensitive"><input type={reveal ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={form.totpSecret ?? ''} onChange={(event) => set('totpSecret', event.target.value)} placeholder="Optional" /><button type="button" onClick={() => setReveal(!reveal)}>{reveal ? 'Hide' : 'Reveal'}</button></div></label><p className="muted">Stored encrypted with this login. Enter the setup key from your authenticator provider.</p>{form.totpSecret && <TotpCode secret={form.totpSecret} onCopy={onCopy} />}</div></>}{editor.kind === 'card' && <><label>Cardholder<input value={form.holder ?? ''} onChange={(event) => set('holder', event.target.value)} /></label>{sensitive('Card number', 'number')}<label>Expiry<input placeholder="MM/YY" value={form.expiry ?? ''} onChange={(event) => set('expiry', event.target.value)} /></label>{sensitive('CVC', 'cvc')}{sensitive('PIN', 'pin')}</>}{editor.kind === 'secret' && sensitive('Secret value', 'value')}<label>Tags<input placeholder="work, personal" value={tags} onChange={(event) => setTags(event.target.value)} /></label><section className="wide custom-fields"><span>Custom fields</span>{form.customFields.map((field, index) => <div className="custom-row" key={index}><input aria-label="Custom field label" placeholder="Label" value={field.label} onChange={(event) => setForm({ ...form, customFields: form.customFields.map((item, position) => position === index ? { ...item, label: event.target.value } : item) })} /><input aria-label="Custom field value" placeholder="Value" value={field.value} onChange={(event) => setForm({ ...form, customFields: form.customFields.map((item, position) => position === index ? { ...item, value: event.target.value } : item) })} /><button type="button" onClick={() => setForm({ ...form, customFields: form.customFields.filter((_, position) => position !== index) })}>Remove</button></div>)}<button type="button" className="add-field" onClick={() => setForm({ ...form, customFields: [...form.customFields, { label: '', value: '' }] })}>+ Add protected field</button></section><label className="wide">Notes<textarea rows={4} value={form.notes ?? ''} onChange={(event) => set('notes', event.target.value)} /></label></div>{error && <p className="error" role="alert">{error}</p>}<footer>{onDelete && <button type="button" className="danger" disabled={busy} onClick={() => { void run(onDelete) }}>Delete item</button>}<span className="footer-spacer" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>Save encrypted revision</button></footer></form></div>
}

function isBackupDue({ revisions }: VaultState, lastExport: string | null | undefined) {
  if (lastExport === undefined || !revisions.length) return false
  // Revisions are sorted newest first. Without any export, count from the first change.
  if (lastExport && revisions[0].createdAt <= lastExport) return false
  const since = lastExport ?? revisions[revisions.length - 1].createdAt
  return Date.now() - Date.parse(since) > backupReminderDays * 86_400_000
}
function draft(kind: RecordKind, extra: Partial<VaultRecord> = {}): VaultRecord { return { id: extra.id ?? '', kind, title: '', tags: [], customFields: [], createdAt: extra.createdAt ?? '', updatedAt: '', ...extra } }
function primary(record: VaultRecord) { return record.kind === 'login' ? record.password : record.kind === 'card' ? record.number : record.kind === 'secret' ? record.value : undefined }
export default App
