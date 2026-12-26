import type { RecordKind, VaultRecord } from './types'

export const kinds: RecordKind[] = ['login', 'card', 'note', 'secret']
export const kindName: Record<RecordKind, string> = { login: 'Login', card: 'Payment card', note: 'Secure note', secret: 'Developer secret' }
export const kindPlural: Record<RecordKind, string> = { login: 'Logins', card: 'Cards', note: 'Notes', secret: 'Secrets' }

export function draft(kind: RecordKind, extra: Partial<VaultRecord> = {}): VaultRecord {
  return { id: '', kind, title: '', tags: [], customFields: [], createdAt: '', updatedAt: '', ...extra }
}
/** The value people come to an item for, and what to call it. */
export function primary(record: VaultRecord) {
  if (record.kind === 'login') return { label: 'password', value: record.password }
  if (record.kind === 'card') return { label: 'card number', value: record.number }
  if (record.kind === 'secret') return { label: 'secret', value: record.value }
  return { label: 'note', value: undefined }
}
/** Imported items can carry any text as a website, so only real web addresses become links. */
export function webAddress(value: string) {
  try { const url = new URL(value); return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined } catch { return undefined }
}
