import { describe, expect, it } from 'vitest'
import { authenticHeader, createVault, open, rewrapVaultKey, seal, unlockVault } from './crypto'
import { passphrase, password } from './generator'
import { generateTotp } from './totp'
import { mergeRevisions, validHeader, validRevision } from './vault'
import type { Change, Revision, VaultRecord } from './types'

describe('vault cryptography', () => {
  it('unwraps a newly created vault only with the master password', async () => {
    const { header, vaultKey } = await createVault('correct horse battery staple')
    const unlocked = await unlockVault(header, 'correct horse battery staple')
    expect([...unlocked]).toEqual([...vaultKey])
    await expect(unlockVault(header, 'wrong password')).rejects.toThrow('Incorrect master password')
  })

  it('authenticates encrypted records and supports master-password changes', async () => {
    const created = await createVault('correct horse battery staple')
    const encrypted = await seal({ password: 'never-in-plaintext-storage' }, created.vaultKey, `${created.header.vaultId}:test`)
    await expect(open(encrypted, created.vaultKey, `${created.header.vaultId}:wrong`)).rejects.toThrow()
    expect(await open(encrypted, created.vaultKey, `${created.header.vaultId}:test`)).toEqual({ password: 'never-in-plaintext-storage' })
    const updated = await rewrapVaultKey(created.header, 'correct horse battery staple', 'new master password phrase')
    await expect(unlockVault(created.header, 'new master password phrase')).rejects.toThrow()
    expect(await unlockVault(updated, 'new master password phrase')).toHaveLength(32)
    expect(authenticHeader(updated, created.vaultKey)).toBe(true)
  })

  it('rejects headers that were altered or never tagged', async () => {
    const { header, vaultKey } = await createVault('correct horse battery staple')
    expect(authenticHeader(header, vaultKey)).toBe(true)
    for (const altered of [{ updatedAt: '2099-01-01T00:00:00.000Z' }, { salt: 'AAAA' }, { wrappedVaultKey: 'AAAA.AAAA' }, { kdf: { ...header.kdf, opsLimit: 1 } }, { tag: undefined }]) {
      expect(authenticHeader({ ...header, ...altered }, vaultKey)).toBe(false)
    }
  })
})

describe('time-based one-time passwords', () => {
  it('matches the RFC 6238 SHA-1 test vector', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    await expect(generateTotp(secret, 59_000, 8)).resolves.toBe('94287082')
    await expect(generateTotp(secret, 59_000)).resolves.toBe('287082')
  })

  it('normalizes spaces and padding in Base32 secrets', async () => {
    await expect(generateTotp('GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ====', 59_000, 8)).resolves.toBe('94287082')
  })

  it('follows the settings in an otpauth link', async () => {
    // RFC 6238 test vectors for SHA-256 and SHA-512.
    await expect(generateTotp('otpauth://totp/A?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA&algorithm=SHA256&digits=8', 59_000)).resolves.toBe('46119246')
    await expect(generateTotp('otpauth://totp/A?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA&algorithm=SHA512&digits=8', 59_000)).resolves.toBe('90693936')
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    await expect(generateTotp(`otpauth://totp/A?secret=${secret}&period=60`, 119_000)).resolves.toBe('287082')
  })

  it('refuses authenticator types it cannot generate', async () => {
    for (const source of ['steam://ABCDEFGH', 'otpauth://hotp/A?secret=GEZDGNBV&counter=1', 'otpauth://totp/A?secret=GEZDGNBV&algorithm=MD5', 'otpauth://totp/A?secret=GEZDGNBV&digits=20']) {
      await expect(generateTotp(source)).rejects.toThrow('not supported')
    }
  })

  it('rejects malformed secrets', async () => {
    await expect(generateTotp('not a secret!')).rejects.toThrow('valid Base32')
  })
})

describe('password generation', () => {
  it('uses the requested random-password policy', () => {
    const value = password({ length: 28, lower: true, upper: true, numbers: true, symbols: true })
    expect(value).toHaveLength(28)
    expect(value).toMatch(/[a-z]/)
    expect(value).toMatch(/[A-Z]/)
    expect(value).toMatch(/[2-9]/)
    expect(value).toMatch(/[^A-Za-z0-9]/)
  })
  it('creates a five-word passphrase from the bundled word list', () => {
    expect(passphrase()).toEqual(expect.stringMatching(/^\p{L}+(-\p{L}+){4}$/u))
  })
})

describe('revision merging', () => {
  const record = (title: string): VaultRecord => ({ id: 'record-1', kind: 'login', title, tags: [], customFields: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' })
  it('preserves concurrent edits as a conflict copy', () => {
    const merged = mergeRevisions([
      { id: 'root', parents: [], createdAt: '2026-01-01T00:00:00.000Z', deviceId: 'a', changes: [{ type: 'upsert', record: record('Original') }] },
      { id: 'left', parents: ['root'], createdAt: '2026-01-02T00:00:00.000Z', deviceId: 'a', changes: [{ type: 'upsert', record: record('Laptop edit') }] },
      { id: 'right', parents: ['root'], createdAt: '2026-01-03T00:00:00.000Z', deviceId: 'b', changes: [{ type: 'upsert', record: record('Desktop edit') }] },
    ])
    expect(merged).toHaveLength(2)
    expect(merged.map((item) => item.title)).toContain('Desktop edit (conflict copy)')
    expect(merged.map((item) => item.title)).toContain('Laptop edit')
  })
  it('preserves an edit when another device concurrently deletes the record', () => {
    const merged = mergeRevisions([
      { id: 'root', parents: [], createdAt: '2026-01-01T00:00:00.000Z', deviceId: 'a', changes: [{ type: 'upsert', record: record('Original') }] },
      { id: 'edit', parents: ['root'], createdAt: '2026-01-02T00:00:00.000Z', deviceId: 'a', changes: [{ type: 'upsert', record: record('Kept edit') }] },
      { id: 'delete', parents: ['root'], createdAt: '2026-01-03T00:00:00.000Z', deviceId: 'b', changes: [{ type: 'delete', recordId: 'record-1' }] },
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].title).toBe('Kept edit (conflict copy)')
  })

  const day = (n: number) => `2026-01-0${n}T00:00:00.000Z`
  const other = (title: string): VaultRecord => ({ ...record(title), id: 'record-2' })
  const rev = (id: string, parents: string[], n: number, ...changes: Change[]): Revision => ({ id, parents, createdAt: day(n), deviceId: 'a', changes })
  const put = (item: VaultRecord): Change => ({ type: 'upsert', record: item })
  const del: Change = { type: 'delete', recordId: 'record-1' }
  const titles = (revisions: Revision[]) => mergeRevisions(revisions).map((item) => item.title)

  it('returns nothing for an empty history', () => {
    expect(mergeRevisions([])).toEqual([])
  })
  it('lets a descendant edit replace its ancestor without a conflict', () => {
    expect(titles([rev('root', [], 1, put(record('Original'))), rev('edit', ['root'], 2, put(record('Edited'))), rev('again', ['edit'], 3, put(record('Edited twice')))])).toEqual(['Edited twice'])
  })
  it('removes a record deleted by a descendant revision', () => {
    expect(titles([rev('root', [], 1, put(record('Original'))), rev('delete', ['root'], 2, del)])).toEqual([])
  })
  it('recreates a record when a descendant upserts after a delete', () => {
    expect(titles([rev('root', [], 1, put(record('Original'))), rev('delete', ['root'], 2, del), rev('restore', ['delete'], 3, put(record('Restored')))])).toEqual(['Restored'])
  })
  it('preserves an edit that arrives after a concurrent delete', () => {
    const merged = mergeRevisions([rev('root', [], 1, put(record('Original'))), rev('delete', ['root'], 2, del), rev('edit', ['root'], 3, put(record('Late edit')))])
    expect(merged.map((item) => item.title)).toEqual(['Late edit (conflict copy)'])
    expect(merged[0].id).toBe('record-1-conflict-edit')
  })
  it('does not flag concurrent edits to different records', () => {
    expect(titles([rev('root', [], 1, put(record('A')), put(other('B'))), rev('left', ['root'], 2, put(record('A edited'))), rev('right', ['root'], 3, put(other('B edited')))])).toEqual(['A edited', 'B edited'])
  })
  it('applies a merge revision on top of both branches', () => {
    const merged = titles([rev('root', [], 1, put(record('Original'))), rev('left', ['root'], 2, put(record('Left'))), rev('right', ['root'], 3, put(record('Right'))), rev('merge', ['left', 'right'], 4, put(record('Resolved')))])
    expect(merged).toEqual(['Resolved', 'Right (conflict copy)'])
  })
  it('gives the same result regardless of input order', () => {
    const history = [rev('root', [], 1, put(record('Original'))), rev('left', ['root'], 2, put(record('Left'))), rev('right', ['root'], 3, put(record('Right'))), rev('delete', ['left'], 4, del)]
    expect(mergeRevisions([...history].reverse())).toEqual(mergeRevisions(history))
  })
  it('breaks timestamp ties by revision id', () => {
    const tied = [rev('b', ['root'], 2, put(record('From b'))), rev('a', ['root'], 2, put(record('From a'))), rev('root', [], 1, put(record('Original')))]
    expect(titles(tied)).toEqual(['From a', 'From b (conflict copy)'])
  })
  it('links a conflict copy to the record it competes with', () => {
    const merged = mergeRevisions([rev('root', [], 1, put(record('Original'))), rev('left', ['root'], 2, put(record('Left'))), rev('right', ['root'], 3, put(record('Right')))])
    expect(merged.map((item) => item.conflictOf)).toEqual([undefined, 'record-1'])
  })
  it('returns records sorted by title', () => {
    expect(titles([rev('root', [], 1, put(record('Zebra')), put(other('Apple')))])).toEqual(['Apple', 'Zebra'])
  })
})

describe('repository validation', () => {
  it('accepts a real header and rejects damaged or foreign ones', async () => {
    const { header } = await createVault('correct horse battery staple')
    expect(validHeader(JSON.parse(JSON.stringify(header)))).toBe(true)
    for (const broken of [null, 'text', {}, { ...header, magic: 'other' }, { ...header, formatVersion: 2 }, { ...header, wrappedVaultKey: '' }, { ...header, kdf: { ...header.kdf, opsLimit: 'x' } }, { ...header, salt: undefined }]) {
      expect(validHeader(broken)).toBe(false)
    }
  })
  it('rejects revision files that are missing fields', () => {
    expect(validRevision({ id: 'a', vaultId: 'v', blob: 'n.c' })).toBe(true)
    for (const broken of [null, [], { id: 'a', vaultId: 'v' }, { id: '', vaultId: 'v', blob: 'n.c' }, { id: 'a', vaultId: 'v', blob: 5 }]) expect(validRevision(broken)).toBe(false)
  })
})
