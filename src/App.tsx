import { useCallback, useEffect, useRef, useState } from 'react'
import { Conflicts } from './Conflicts'
import { GeneratorScreen } from './GeneratorScreen'
import { Health } from './Health'
import { HistoryScreen } from './HistoryScreen'
import { isDuplicateRecord, parseProviderImport } from './providerImport'
import { RecordEditor } from './RecordEditor'
import { draft, kindName } from './records'
import { PasswordChange, Settings } from './Settings'
import { activeHeader, getMeta, nameKey, setMeta } from './storage'
import type { NewVaultRecord, VaultRecord, VaultState } from './types'
import { Icon, Modal } from './ui'
import { Unlock } from './Unlock'
import { VaultSession } from './vault'
import { VaultScreen } from './VaultScreen'

type SyncFolder = FileSystemDirectoryHandle & { requestPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState> }
type DirectoryPickerWindow = Window & { showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<SyncFolder> }
type ImportPreview = { fileName: string; provider: string; records: NewVaultRecord[]; duplicates: number; skipped: number }

const screens = { vault: 'Vault', generator: 'Generator', health: 'Health', history: 'History', settings: 'Settings' }
type Screen = keyof typeof screens
const emptyState: VaultState = { records: [], revisions: [], warnings: [] }
const backupReminderDays = 14
const folderKey = (session: VaultSession) => `sync-folder:${session.getHeader().vaultId}`
const exportKey = (session: VaultSession) => `last-export:${session.getHeader().vaultId}`
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

function App() {
  const [hasVault, setHasVault] = useState<boolean | null>(null)
  const [session, setSession] = useState<VaultSession | null>(null)
  const [state, setState] = useState<VaultState>(emptyState)
  const [screen, setScreen] = useState<Screen>('vault')
  const [selectedId, setSelectedId] = useState<string>()
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [editing, setEditing] = useState<VaultRecord | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [importReview, setImportReview] = useState<ImportPreview | null>(null)
  const [syncFolder, setSyncFolder] = useState<SyncFolder>()
  // undefined while loading, null when this vault was never exported from this device.
  const [lastExport, setLastExport] = useState<string | null>()
  const [vaultName, setVaultName] = useState('')
  const [reminderHidden, setReminderHidden] = useState(false)
  const providerFileInput = useRef<HTMLInputElement>(null)
  const inactivity = useRef<number>()

  const notify = (text: string) => setNotice({ text })
  const fail = (error: unknown) => {
    // Closing the browser's folder picker is a choice, not a failure.
    if (error instanceof DOMException && error.name === 'AbortError') return
    setNotice({ text: error instanceof Error ? error.message : 'That did not work. Try again.', error: true })
  }

  // Everything holding decrypted data must be dropped here, including open dialogs.
  const lock = useCallback((message = '') => {
    session?.lock()
    setSession(null); setState(emptyState); setEditing(null); setImportReview(null); setChangingPassword(false)
    setSelectedId(undefined); setScreen('vault'); setNotice(message ? { text: message } : null)
  }, [session])

  useEffect(() => { activeHeader().then((header) => setHasVault(Boolean(header))) }, [])
  useEffect(() => {
    if (!notice || notice.error || !session) return
    const timer = window.setTimeout(() => setNotice(null), 8000)
    return () => window.clearTimeout(timer)
  }, [notice, session])
  useEffect(() => {
    if (!session) return
    const reset = () => {
      window.clearTimeout(inactivity.current)
      inactivity.current = window.setTimeout(() => lock('Locked after five minutes without activity.'), 5 * 60 * 1000)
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

  const start = (next: VaultSession) => { setSession(next); setState(next.getState()); setHasVault(true); setNotice(null) }
  const refresh = () => { if (session) setState(session.getState()) }
  const renameVault = async (name: string) => {
    if (!session) return
    await setMeta(nameKey(session.getHeader().vaultId), name)
    setVaultName(name); notify(name ? `This vault is now called “${name}” on this device.` : 'Vault name removed.')
  }
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value) } catch { fail(new Error('Could not copy to the clipboard.')); return false }
    notify('Copied. The clipboard is cleared after 30 seconds, or when you next return to this window.')
    const clear = async () => {
      // Browsers only allow clipboard access from the focused window.
      if (!document.hasFocus()) { window.addEventListener('focus', () => { void clear() }, { once: true }); return }
      try {
        // Compare first so a later copy by the user is never overwritten.
        if (await navigator.clipboard.readText() === value) await navigator.clipboard.writeText('')
      } catch { fail(new Error('The clipboard could not be cleared automatically. Copy something else to replace the copied secret.')) }
    }
    window.setTimeout(() => { void clear() }, 30_000)
    return true
  }
  const prepareProviderImport = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) { fail(new Error('Choose an export file smaller than 10 MB.')); return }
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
    } catch (error) { fail(error) }
  }
  const importProviderRecords = async () => {
    if (!session || !importReview) return
    const count = importReview.records.length
    await session.upsertMany(importReview.records)
    refresh(); setImportReview(null); setScreen('vault')
    notify(`Imported ${plural(count, 'item')}. Now delete the export file, because anyone can read the passwords in it.`)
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
    refresh(); notify(`Synced with “${directory.name}”.`)
  }
  const download = async () => {
    if (!session) return
    const content = await session.export()
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    anchor.download = 'pocket-vault-export.json'; anchor.click(); URL.revokeObjectURL(anchor.href)
    const exportedAt = new Date().toISOString()
    await setMeta(exportKey(session), exportedAt); setLastExport(exportedAt)
    notify('Encrypted backup downloaded.')
  }
  const save = async (record: NewVaultRecord) => {
    if (!session) return
    const before = new Set(state.records.map((item) => item.id))
    await session.upsert(record)
    const next = session.getState()
    const added = next.records.find((item) => !before.has(item.id))
    setState(next); setEditing(null); notify('Saved.')
    if (!record.id && added) { setSelectedId(added.id); setScreen('vault') }
  }
  const remove = async (record: VaultRecord) => {
    if (!session || !window.confirm(`Delete “${record.title}”? You can still restore it from History.`)) return
    await session.remove(record.id)
    refresh(); setEditing(null); setSelectedId(undefined); notify(`Deleted “${record.title}”. You can restore it from History.`)
  }

  if (hasVault === null) return <main className="unlock" aria-busy="true" />
  if (!session) return <Unlock hasVault={hasVault} message={notice?.text}
    onUnlock={async (master) => start(await VaultSession.unlock(master))}
    onSetup={async (master) => start(await VaultSession.create(master))}
    onImport={async (file, master) => { start(await VaultSession.importAndUnlock(file, master)); notify('Encrypted vault imported.') }} />

  const chooseImport = () => providerFileInput.current?.click()
  const runSync = (chooseFolder = false) => { sync(chooseFolder).catch(fail) }
  const runExport = () => { download().catch(fail) }
  const backupDue = isBackupDue(state, lastExport)
  return <div className="app">
    <aside className="rail">
      <div className="brand"><img src="/vault.svg" alt="" /><span className="vault-name">{vaultName || 'Pocket Vault'}</span></div>
      <nav aria-label="Main">{(Object.keys(screens) as Screen[]).map((item) => <button key={item} aria-current={screen === item ? 'page' : undefined} onClick={() => { setScreen(item); if (item === 'vault') setSelectedId(undefined) }}><Icon name={item} />{screens[item]}</button>)}</nav>
      <div className="rail-actions"><button onClick={() => runSync()}><Icon name="sync" />Sync folder</button><button onClick={() => lock()}><Icon name="lock" />Lock vault</button></div>
    </aside>
    <main className="main">
      <div className="banners">
        {backupDue && !reminderHidden && <div className="warning backup-reminder" role="status"><span>{lastExport ? `Your last backup was on ${new Date(lastExport).toLocaleDateString()}, and the vault has changed since.` : 'This vault has never been exported from this device.'} Without a backup, a lost device means a lost vault.</span><button className="small" onClick={runExport}>Export now</button><button className="small" onClick={() => setReminderHidden(true)}>Later</button></div>}
        {state.warnings.map((warning) => <div className="warning" key={warning}>{warning}</div>)}
        {screen === 'vault' && <Conflicts records={state.records} onResolve={(id, keep) => { session.resolveConflict(id, keep).then(() => { refresh(); notify('Conflict resolved. Sync your folder to share the result.') }).catch(fail) }} />}
      </div>
      {screen === 'vault' && <VaultScreen records={state.records} selectedId={selectedId} onSelect={setSelectedId} onCopy={copy} onCreate={(kind) => setEditing(draft(kind))} onEdit={setEditing} onImport={chooseImport} />}
      {screen === 'generator' && <GeneratorScreen onCopy={copy} onUse={(value) => { setEditing(draft('login', { password: value })); setScreen('vault') }} />}
      {screen === 'health' && <Health records={state.records} onEdit={setEditing} />}
      {screen === 'history' && <HistoryScreen revisions={state.revisions} onRestore={(id) => { session.restore(id).then(() => { refresh(); notify('Restored. You can find it in your vault.') }).catch(fail) }} />}
      {screen === 'settings' && <Settings vaultName={vaultName} onRename={(name) => { renameVault(name).catch(fail) }} folderName={syncFolder?.name} lastExport={lastExport} reminderDays={backupReminderDays} onChooseFolder={() => runSync(true)} onExport={runExport} onImport={chooseImport} onChangePassword={() => setChangingPassword(true)} />}
    </main>
    <input ref={providerFileInput} type="file" accept=".csv,.json,text/csv,application/json" aria-label="Choose provider export" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void prepareProviderImport(file) }} />
    {notice && <div className={`notice${notice.error ? ' notice-error' : ''}`} role={notice.error ? 'alert' : 'status'}><span>{notice.text}</span><button aria-label="Dismiss" onClick={() => setNotice(null)}><Icon name="close" /></button></div>}
    {importReview && <ImportReview preview={importReview} onClose={() => setImportReview(null)} onImport={() => { importProviderRecords().catch((error) => { setImportReview(null); fail(error) }) }} />}
    {editing && <RecordEditor record={editing} onClose={() => setEditing(null)} onSave={save} onDelete={editing.id ? () => remove(editing) : undefined} />}
    {changingPassword && <PasswordChange onClose={() => setChangingPassword(false)} onChange={async (current, next) => { await session.changeMasterPassword(current, next); setChangingPassword(false); notify('Master password changed on this device. Sync your folder before you lock it.') }} />}
  </div>
}

function ImportReview({ preview, onClose, onImport }: { preview: ImportPreview; onClose: () => void; onImport: () => void }) {
  return <Modal label={`Review ${preview.provider} import`} onClose={onClose}>
    <header><h2>Review {preview.provider} import</h2></header>
    <div className="fields">
      <p><strong>{preview.records.length}</strong> item{preview.records.length === 1 ? '' : 's'} ready to import.</p>
      {preview.duplicates > 0 && <p>{plural(preview.duplicates, 'duplicate')} already in this vault or repeated in the file will be skipped.</p>}
      {preview.skipped > 0 && <p>{plural(preview.skipped, 'unsupported or empty row')} will be skipped.</p>}
      {preview.records.length > 0 && <ul className="import-list">{preview.records.slice(0, 8).map((record, index) => <li key={index}><i className={`dot tag-${record.kind}`} />{record.title} <span className="muted">{kindName[record.kind]}</span></li>)}</ul>}
      {preview.records.length > 8 && <p className="muted">and {preview.records.length - 8} more</p>}
      <p className="warning">Anyone can read the passwords in {preview.fileName}. Delete it once the import is done.</p>
    </div>
    <footer><span className="spacer" /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!preview.records.length} onClick={onImport}>Import {plural(preview.records.length, 'item')}</button></footer>
  </Modal>
}

function isBackupDue({ revisions }: VaultState, lastExport: string | null | undefined) {
  if (lastExport === undefined || !revisions.length) return false
  // Revisions are sorted newest first. Without any export, count from the first change.
  if (lastExport && revisions[0].createdAt <= lastExport) return false
  const since = lastExport ?? revisions[revisions.length - 1].createdAt
  return Date.now() - Date.parse(since) > backupReminderDays * 86_400_000
}
export default App
