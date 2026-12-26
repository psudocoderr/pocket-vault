import { describe, expect, it } from 'vitest'
import { checkHealth, weakReason } from './passwordHealth'
import type { VaultRecord } from './types'

const login = (id: string, password: string, extra: Partial<VaultRecord> = {}): VaultRecord => ({ id, kind: 'login', title: id, password, tags: [], customFields: [], createdAt: '', updatedAt: '', ...extra })

describe('password health', () => {
  it('explains why a password is weak', () => {
    expect(weakReason({ password: 'x7$Kq' })).toBe('Only 5 characters long')
    expect(weakReason({ password: '4839201748392017' })).toBe('Only numbers')
    expect(weakReason({ password: 'abababababababab' })).toBe('Too few different characters')
    expect(weakReason({ password: 'MyPassword2026!' })).toBe('Contains a common password')
    expect(weakReason({ password: 'samira-2026-login', username: 'Samira@example.test' })).toBe('Contains the username')
  })
  it('accepts random passwords and passphrases', () => {
    expect(weakReason({ password: 'v8#Tq2!mZr6^Lw9@', username: 'samira' })).toBeUndefined()
    expect(weakReason({ password: 'Orbit-Velvet-Canyon-Maple-Drift-47' })).toBeUndefined()
  })
  it('groups reused passwords and ignores conflict copies, empty passwords, and other items', () => {
    const strong = 'v8#Tq2!mZr6^Lw9@'
    const result = checkHealth([
      login('a', strong), login('b', strong), login('c', 'Orbit-Velvet-Canyon-Maple'), login('c2', 'Orbit-Velvet-Canyon-Maple', { conflictOf: 'c' }),
      login('d', ''), login('e', ''), login('f', strong, { kind: 'secret' }),
    ])
    expect(result.checked).toBe(3)
    expect(result.reused.map((group) => group.map((record) => record.id))).toEqual([['a', 'b']])
    expect(result.weak).toEqual([])
  })
})
