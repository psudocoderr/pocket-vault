import { authenticHeader, createVault, open, randomId, rewrapVaultKey, seal, tagHeader, unlockVault } from './crypto'
import { activeHeader, deviceId, getMeta, headerFor, revisionsFor, saveDeviceId, saveHeader, saveRevision, setMeta } from './storage'
import type { Change, EncryptedRevision, NewVaultRecord, Revision, VaultHeader, VaultRecord, VaultState } from './types'

const headerFile = 'vault.header.json'
const revisionDirectory = 'revisions'
const now = () => new Date().toISOString()
const notExport = 'This file is not a Pocket Vault export.'
type LastSync = { headerUpdatedAt?: string; ids: string[] }

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0
function parse(json: string): unknown { try { return JSON.parse(json) } catch { return undefined } }
export function validHeader(value: unknown): value is VaultHeader {
  const header = value as Partial<VaultHeader> | null
  return !!header && typeof header === 'object' && header.magic === 'pocket-vault' && header.formatVersion === 1
    && text(header.vaultId) && text(header.salt) && text(header.wrappedVaultKey)
    && header.kdf?.algorithm === 'argon2id' && Number.isFinite(header.kdf.opsLimit) && Number.isFinite(header.kdf.memLimit)
}
export function validRevision(value: unknown): value is EncryptedRevision {
  const revision = value as Partial<EncryptedRevision> | null
  return !!revision && typeof revision === 'object' && text(revision.id) && text(revision.vaultId) && text(revision.blob)
}
async function writeFile(handle: FileSystemFileHandle, value: unknown) {
  // createWritable() writes to a swap file and replaces the target on close, so an interrupted write leaves the old file intact.
  const writer = await handle.createWritable(); await writer.write(JSON.stringify(value)); await writer.close()
}

export class VaultSession {
  private state: VaultState = { records: [], revisions: [], warnings: [] }
  private heads = new Set<string>()
  private revisionById = new Map<string, Revision>()
  private locked = false
  private constructor(private header: VaultHeader, private vaultKey: Uint8Array, private localDeviceId: string) {}

  static async create(masterPassword: string) {
    const { header, vaultKey } = await createVault(masterPassword)
    await saveHeader(header)
    const id = (await deviceId()) ?? await randomId()
    await saveDeviceId(id)
    return new VaultSession(header, vaultKey, id)
  }
  static async unlock(masterPassword: string) {
    const stored = await activeHeader()
    if (!stored) throw new Error('No local vault was found. Create or import one first.')
    const vaultKey = await unlockVault(stored, masterPassword)
    // The password just proved this header good, so vaults from before header tags get one here.
    const header = tagHeader(stored, vaultKey)
    if (header.tag !== stored.tag) await saveHeader(header)
    const id = (await deviceId()) ?? await randomId()
    await saveDeviceId(id)
    const session = new VaultSession(header, vaultKey, id)
    await session.hydrate()
    return session
  }
  static async importAndUnlock(file: File, masterPassword: string) {
    const data = parse(await file.text()) as { header?: unknown; revisions?: unknown } | undefined
    if (!data || !validHeader(data.header) || !Array.isArray(data.revisions)) throw new Error(notExport)
    const vaultKey = await unlockVault(data.header, masterPassword)
    const imported = tagHeader(data.header, vaultKey)
    // A backup may predate a master-password change on this device, so the newer header wins.
    const local = await headerFor(imported.vaultId)
    if (local?.tag && !authenticHeader(local, vaultKey)) throw new Error('This export does not match the vault with the same ID on this device.')
    const keepLocal = !!local && (local.updatedAt ?? '') > (imported.updatedAt ?? '')
    const header = keepLocal ? local : imported
    await saveHeader(header)
    // Revisions are immutable: never replace one this device already has.
    const existing = new Set((await revisionsFor(header.vaultId)).map((item) => item.id))
    await Promise.all(data.revisions.filter(validRevision).filter((item) => item.vaultId === header.vaultId && !existing.has(item.id)).map(saveRevision))
    const id = (await deviceId()) ?? await randomId()
    await saveDeviceId(id)
    const session = new VaultSession(header, vaultKey, id)
    await session.hydrate()
    if (keepLocal) session.state.warnings.push('This backup is older than the vault on this device. Its items were merged, and your current master password still applies.')
    return session
  }
  getHeader() { return this.header }
  getState() { return { ...this.state, records: [...this.state.records], revisions: [...this.state.revisions] } }
  // Locking wipes the key, so work still in progress must stop instead of using the blanked one.
  private assertUnlocked() { if (this.locked) throw new Error('The vault was locked before this finished.') }
  lock() { this.locked = true; this.vaultKey.fill(0); this.state = { records: [], revisions: [], warnings: [] }; this.revisionById.clear(); this.heads.clear() }

  private async hydrate() {
    const encrypted = await revisionsFor(this.header.vaultId)
    if (this.locked) return
    const revisions: Revision[] = []
    const warnings: string[] = []
    for (const item of encrypted) {
      try { revisions.push(await open<Revision>(item.blob, this.vaultKey, `${this.header.vaultId}:revision:${item.id}`)) }
      catch { warnings.push(`Could not authenticate revision ${item.id}. It was ignored.`) }
    }
    this.state = { records: mergeRevisions(revisions), revisions: revisions.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), warnings }
    this.revisionById = new Map(revisions.map((item) => [item.id, item]))
    this.heads = calculateHeads(revisions)
  }
  async upsert(record: NewVaultRecord) {
    const existing = record.id ? this.state.records.find((item) => item.id === record.id) : undefined
    const stamped: VaultRecord = { ...record, id: record.id || await randomId(), createdAt: existing?.createdAt || record.createdAt || now(), updatedAt: now() }
    await this.commit([{ type: 'upsert', record: stamped }])
  }

  async upsertMany(records: NewVaultRecord[]) {
    if (!records.length) return
    const changes: Change[] = await Promise.all(records.map(async (record) => ({
      type: 'upsert',
      record: { ...record, id: await randomId(), createdAt: now(), updatedAt: now() },
    })))
    await this.commit(changes)
  }
  async remove(recordId: string) {
    if (!this.state.records.some((record) => record.id === recordId)) throw new Error('This record no longer exists.')
    await this.commit([{ type: 'delete', recordId }])
  }
  async changeMasterPassword(currentPassword: string, nextPassword: string) {
    this.header = await rewrapVaultKey(this.header, currentPassword, nextPassword)
    await saveHeader(this.header)
  }
  async restore(revisionId: string) {
    const revision = this.revisionById.get(revisionId)
    if (!revision) throw new Error('Revision no longer exists.')
    const changes = revision.changes.filter((change): change is Extract<Change, { type: 'upsert' }> => change.type === 'upsert')
    if (!changes.length) throw new Error('This revision has no restorable records.')
    await this.commit(changes.map((change) => ({ type: 'upsert', record: { ...change.record, updatedAt: now() } })))
  }
  async resolveConflict(copyId: string, keep: 'copy' | 'original' | 'both') {
    const copy = this.state.records.find((record) => record.id === copyId)
    if (!copy?.conflictOf) throw new Error('This conflict was already resolved.')
    const { conflictOf, ...rest } = copy
    const title = rest.title.replace(conflictSuffix, '')
    if (keep === 'both') return this.commit([{ type: 'upsert', record: { ...rest, title: `${title} (2)`, updatedAt: now() } }])
    const changes: Change[] = [{ type: 'delete', recordId: copyId }]
    if (keep === 'copy') changes.unshift({ type: 'upsert', record: { ...rest, id: conflictOf, title, updatedAt: now() } })
    await this.commit(changes)
  }
  private async commit(changes: Change[]) {
    const revision: Revision = { id: await randomId(), parents: [...this.heads], createdAt: now(), deviceId: this.localDeviceId, changes }
    this.assertUnlocked()
    const blob = await seal(revision, this.vaultKey, `${this.header.vaultId}:revision:${revision.id}`)
    await saveRevision({ id: revision.id, vaultId: this.header.vaultId, blob })
    await this.hydrate()
  }
  async export() {
    return JSON.stringify({ header: this.header, revisions: await revisionsFor(this.header.vaultId) }, null, 2)
  }
  async sync(directory: FileSystemDirectoryHandle) {
    const vaultId = this.header.vaultId
    const warnings: string[] = []
    const last = await getMeta<LastSync>(`last-sync:${vaultId}`)
    const headerHandle = await directory.getFileHandle(headerFile, { create: true })
    const existingText = await (await headerHandle.getFile()).text()
    this.assertUnlocked()
    const parsedHeader = parse(existingText)
    const remoteHeader = validHeader(parsedHeader) ? parsedHeader : undefined
    if (remoteHeader && remoteHeader.vaultId !== vaultId) throw new Error('The selected folder belongs to a different vault.')
    if (existingText && !remoteHeader) warnings.push('The vault header in the sync folder was damaged. It was replaced with this device\u2019s copy.')
    const remoteIsNewer = !!remoteHeader && (remoteHeader.updatedAt ?? '') > (this.header.updatedAt ?? '')
    if (remoteHeader && remoteIsNewer && authenticHeader(remoteHeader, this.vaultKey)) {
      this.header = remoteHeader
      await saveHeader(remoteHeader)
    } else if (JSON.stringify(remoteHeader) !== JSON.stringify(this.header)) {
      if (remoteIsNewer) warnings.push('The vault header in the sync folder could not be verified. It was replaced with this device\u2019s copy. If you changed the master password on another device, unlock and sync that device again.')
      if (remoteHeader && last?.headerUpdatedAt && (remoteHeader.updatedAt ?? '') < last.headerUpdatedAt) {
        warnings.push('The vault header in the sync folder was older than at the last sync. The folder may have been rolled back; the header was updated from this device.')
      }
      await writeFile(headerHandle, this.header)
    }

    const revisions = await directory.getDirectoryHandle(revisionDirectory, { create: true })
    const local = new Map((await revisionsFor(vaultId)).map((revision) => [revision.id, revision]))
    const inFolder = new Set<string>()
    const damaged = new Set<string>()
    for await (const file of revisions.values()) {
      if (file.kind !== 'file' || !file.name.endsWith('.pvr')) continue
      const id = file.name.slice(0, -4)
      const envelope = parse(await (await (file as FileSystemFileHandle).getFile()).text())
      this.assertUnlocked()
      if (!validRevision(envelope) || envelope.id !== id) { damaged.add(id); continue }
      if (envelope.vaultId !== vaultId) continue
      if (!local.has(id)) {
        // Revisions are immutable: only accept new ones, and only if they authenticate with this vault's key.
        try { await open<Revision>(envelope.blob, this.vaultKey, `${vaultId}:revision:${id}`) } catch { damaged.add(id); continue }
        await saveRevision(envelope)
        local.set(id, envelope)
      }
      inFolder.add(id)
    }
    for (const [id, revision] of local) {
      if (!inFolder.has(id)) await writeFile(await revisions.getFileHandle(`${id}.pvr`, { create: true }), revision)
    }

    const repaired = [...damaged].filter((id) => local.has(id)).length
    const unreadable = damaged.size - repaired
    const missing = existingText ? (last?.ids ?? []).filter((id) => !inFolder.has(id) && !damaged.has(id)).length : 0
    if (repaired) warnings.push(`${repaired} damaged revision file${repaired === 1 ? ' was' : 's were'} repaired from this device.`)
    if (unreadable) warnings.push(`${unreadable} unreadable revision file${unreadable === 1 ? ' was' : 's were'} ignored. Sync again once your drive has finished uploading.`)
    if (missing) warnings.push(`${missing} revision${missing === 1 ? '' : 's'} from the last sync ${missing === 1 ? 'was' : 'were'} missing from the folder. It may have been rolled back to an older copy; ${missing === 1 ? 'it was' : 'they were'} restored from this device.`)
    await setMeta<LastSync>(`last-sync:${vaultId}`, { headerUpdatedAt: this.header.updatedAt, ids: [...local.keys()] })
    await this.hydrate()
    this.state.warnings.push(...warnings)
  }
}

function calculateHeads(revisions: Revision[]) {
  const parents = new Set(revisions.flatMap((revision) => revision.parents))
  return new Set(revisions.filter((revision) => !parents.has(revision.id)).map((revision) => revision.id))
}
function isAncestor(ancestor: string, child: string, map: Map<string, Revision>): boolean {
  const pending = [...(map.get(child)?.parents ?? [])]
  const seen = new Set<string>()
  while (pending.length) {
    const current = pending.pop()!
    if (current === ancestor) return true
    if (!seen.has(current)) { seen.add(current); pending.push(...(map.get(current)?.parents ?? [])) }
  }
  return false
}
export function mergeRevisions(revisions: Revision[]) {
  const sorted = [...revisions].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const byId = new Map(sorted.map((revision) => [revision.id, revision]))
  const values = new Map<string, VaultRecord>()
  const sources = new Map<string, string>()
  const tombstones = new Map<string, string>()
  for (const revision of sorted) for (const change of revision.changes) {
    if (change.type === 'delete') {
      const current = values.get(change.recordId)
      const prior = sources.get(change.recordId)
      if (current && prior && !related(prior, revision.id, byId)) {
        const conflictId = `${change.recordId}-conflict-${revision.id.slice(0, 6)}`
        values.set(conflictId, conflictRecord(current, conflictId, change.recordId))
        sources.set(conflictId, prior)
      }
      values.delete(change.recordId)
      sources.set(change.recordId, revision.id)
      tombstones.set(change.recordId, revision.id)
      continue
    }
    const prior = sources.get(change.record.id)
    const current = values.get(change.record.id)
    const deletedBy = tombstones.get(change.record.id)
    if (deletedBy && !related(deletedBy, revision.id, byId)) {
      const conflictId = `${change.record.id}-conflict-${revision.id.slice(0, 6)}`
      values.set(conflictId, conflictRecord(change.record, conflictId, change.record.id))
      sources.set(conflictId, revision.id)
    } else if (current && prior && !related(prior, revision.id, byId)) {
      const conflictId = `${change.record.id}-conflict-${revision.id.slice(0, 6)}`
      values.set(conflictId, conflictRecord(change.record, conflictId, change.record.id))
      sources.set(conflictId, revision.id)
    } else {
      values.set(change.record.id, change.record)
      sources.set(change.record.id, revision.id)
      tombstones.delete(change.record.id)
    }
  }
  return [...values.values()].sort((a, b) => a.title.localeCompare(b.title))
}

function related(first: string, second: string, revisions: Map<string, Revision>) {
  return first === second || isAncestor(first, second, revisions) || isAncestor(second, first, revisions)
}
export const conflictSuffix = / \(conflict copy\)$/
function conflictRecord(record: VaultRecord, id: string, conflictOf: string): VaultRecord {
  return { ...record, id, conflictOf, title: `${record.title} (conflict copy)` }
}
