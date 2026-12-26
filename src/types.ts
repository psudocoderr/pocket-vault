export type RecordKind = 'login' | 'card' | 'note' | 'secret'

export type VaultRecord = {
  id: string
  kind: RecordKind
  title: string
  username?: string
  password?: string
  totpSecret?: string
  url?: string
  holder?: string
  number?: string
  expiry?: string
  cvc?: string
  pin?: string
  value?: string
  notes?: string
  tags: string[]
  customFields: Array<{ label: string; value: string }>
  /** Set on a conflict copy: the id of the record it competes with. Cleared when the conflict is resolved. */
  conflictOf?: string
  createdAt: string
  updatedAt: string
}

export type NewVaultRecord = Omit<VaultRecord, 'id' | 'createdAt' | 'updatedAt'> & Partial<Pick<VaultRecord, 'id' | 'createdAt'>>

export type Change =
  | { type: 'upsert'; record: VaultRecord }
  | { type: 'delete'; recordId: string }

export type Revision = {
  id: string
  parents: string[]
  createdAt: string
  deviceId: string
  changes: Change[]
}

export type EncryptedRevision = { id: string; vaultId: string; blob: string }

export type VaultHeader = {
  magic: 'pocket-vault'
  formatVersion: 1
  vaultId: string
  updatedAt?: string
  salt: string
  kdf: { algorithm: 'argon2id'; opsLimit: number; memLimit: number }
  wrappedVaultKey: string
  /** Keyed hash of the header under the vault key. Missing on vaults last unlocked before it was introduced. */
  tag?: string
}

export type VaultState = {
  records: VaultRecord[]
  revisions: Revision[]
  warnings: string[]
}
