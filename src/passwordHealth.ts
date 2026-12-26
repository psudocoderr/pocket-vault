import type { VaultRecord } from './types'

const common = /password|passw0rd|qwerty|letmein|iloveyou|123456|abc123/i

// ponytail: simple rules, not a cracking estimate; use zxcvbn if these miss too much to justify its size.
export function weakReason({ password = '', username = '' }: Pick<VaultRecord, 'password' | 'username'>) {
  if (password.length < 12) return `Only ${password.length} character${password.length === 1 ? '' : 's'} long`
  if (/^\d+$/.test(password)) return 'Only numbers'
  if (new Set(password).size < 6) return 'Too few different characters'
  if (common.test(password)) return 'Contains a common password'
  const name = username.split('@')[0].toLowerCase()
  if (name.length >= 4 && password.toLowerCase().includes(name)) return 'Contains the username'
  return undefined
}

export function checkHealth(records: VaultRecord[]) {
  // A conflict copy normally shares its original's password, so it is not a reuse.
  const logins = records.filter((record) => record.kind === 'login' && record.password && !record.conflictOf)
  const byPassword = new Map<string, VaultRecord[]>()
  for (const record of logins) byPassword.set(record.password!, [...(byPassword.get(record.password!) ?? []), record])
  return {
    checked: logins.length,
    reused: [...byPassword.values()].filter((group) => group.length > 1),
    weak: logins.flatMap((record) => { const reason = weakReason(record); return reason ? [{ record, reason }] : [] }),
  }
}
