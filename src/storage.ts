import Dexie, { type Table } from 'dexie'
import type { EncryptedRevision, VaultHeader } from './types'

type Meta = { key: string; value: unknown }
class VaultDatabase extends Dexie {
  headers!: Table<VaultHeader, string>
  revisions!: Table<EncryptedRevision, string>
  meta!: Table<Meta, string>
  constructor() {
    super('pocket-vault')
    this.version(1).stores({ headers: 'vaultId', revisions: 'id,vaultId', meta: 'key' })
  }
}
export const db = new VaultDatabase()

export async function activeHeader() {
  const id = await db.meta.get('active-vault')
  return id?.value ? db.headers.get(String(id.value)) : undefined
}
export async function headerFor(vaultId: string) { return db.headers.get(vaultId) }
export async function localHeaders() { return db.headers.toArray() }
export async function setActiveVault(vaultId: string) { await db.meta.put({ key: 'active-vault', value: vaultId }) }
export async function saveHeader(header: VaultHeader) {
  await db.transaction('rw', db.headers, db.meta, async () => {
    await db.headers.put(header)
    await db.meta.put({ key: 'active-vault', value: header.vaultId })
  })
}
export async function saveRevision(revision: EncryptedRevision) { await db.revisions.put(revision) }
export async function revisionsFor(vaultId: string) { return db.revisions.where('vaultId').equals(vaultId).toArray() }
export async function deviceId() {
  const found = await db.meta.get('device-id')
  return typeof found?.value === 'string' ? found.value : undefined
}
export async function saveDeviceId(value: string) { await db.meta.put({ key: 'device-id', value }) }
export const nameKey = (vaultId: string) => `vault-name:${vaultId}`
export async function getMeta<T>(key: string) { return (await db.meta.get(key))?.value as T | undefined }
export async function setMeta<T>(key: string, value: T) { await db.meta.put({ key, value }) }
