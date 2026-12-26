import { describe, expect, it } from 'vitest'
import { isDuplicateRecord, parseProviderImport } from './providerImport'

describe('provider exports', () => {
  it('imports Chrome CSV rows with commas, quotes, and multiline notes intact', () => {
    const csv = 'name,url,username,password,notes\r\n"Bank, personal",https://bank.test,user,"first""quoted"" password","line one\nline two"\r\n'
    const result = parseProviderImport('chrome-passwords.csv', csv)
    expect(result.provider).toBe('Chrome CSV')
    expect(result.records).toEqual([expect.objectContaining({
      kind: 'login', title: 'Bank, personal', url: 'https://bank.test', username: 'user',
      password: 'first"quoted" password', notes: 'line one\nline two',
    })])
  })

  it('maps Bitwarden logins, TOTP secrets, notes, cards, and folder tags', () => {
    const result = parseProviderImport('bitwarden.json', JSON.stringify({
      folders: [{ id: 'work', name: 'Work' }],
      items: [
        { type: 1, name: 'Mail', folderId: 'work', login: { username: 'me', password: 'pw', uris: [{ uri: 'https://mail.test' }], totp: 'otpauth://totp/Mail?secret=JBSWY3DPEHPK3PXP' } },
        { type: 2, name: 'Recovery', notes: 'codes' },
        { type: 3, name: 'Travel card', card: { cardholderName: 'Alex', number: '4111', expMonth: '3', expYear: '2031', code: '123' } },
        { type: 4, name: 'Identity', identity: {} },
      ],
    }))
    expect(result.records).toHaveLength(3)
    expect(result.skipped).toBe(1)
    expect(result.records[0]).toMatchObject({ kind: 'login', title: 'Mail', totpSecret: 'JBSWY3DPEHPK3PXP', tags: ['Work'] })
    expect(result.records[1]).toMatchObject({ kind: 'note', notes: 'codes' })
    expect(result.records[2]).toMatchObject({ kind: 'card', holder: 'Alex', expiry: '03/31', cvc: '123' })
  })

  it('rejects protected Bitwarden exports and malformed provider files', () => {
    expect(() => parseProviderImport('vault.json', JSON.stringify({ encrypted: true, items: [] }))).toThrow('Password-protected')
    expect(() => parseProviderImport('vault.json', '{')).toThrow('could not be read')
    expect(() => parseProviderImport('passwords.csv', 'foo,bar\nx,y')).toThrow('does not look like a Chrome')
  })

  it('detects exact login duplicates without treating a changed password as one', () => {
    const base = { kind: 'login' as const, title: 'Mail', url: 'https://mail.test', username: 'me', password: 'pw', tags: [], customFields: [] }
    expect(isDuplicateRecord(base, base)).toBe(true)
    expect(isDuplicateRecord({ ...base, password: 'new' }, base)).toBe(false)
  })

  it('does not drop distinct notes or cards that share a title', () => {
    const note = { kind: 'note' as const, title: 'Recovery', notes: 'first copy', tags: [], customFields: [] }
    const card = { kind: 'card' as const, title: 'Travel card', number: '4111', expiry: '03/31', tags: [], customFields: [] }
    expect(isDuplicateRecord({ ...note, notes: 'second copy' }, note)).toBe(false)
    expect(isDuplicateRecord({ ...card, number: '5555' }, card)).toBe(false)
  })
})

describe('Bitwarden details that need special handling', () => {
  const login = (value: object) => parseProviderImport('export.json', JSON.stringify({ items: [{ type: 1, name: 'Site', login: value }] })).records[0]
  it('keeps every website of a login', () => {
    const record = login({ uris: [{ uri: 'https://one.test' }, { uri: 'https://two.test' }, { uri: 'https://three.test' }] })
    expect(record.url).toBe('https://one.test')
    expect(record.customFields).toEqual([{ label: 'Website 2', value: 'https://two.test' }, { label: 'Website 3', value: 'https://three.test' }])
  })
  it('keeps non-standard authenticator settings and simplifies standard ones', () => {
    const custom = 'otpauth://totp/Site?secret=GEZDGNBV&digits=8&period=60'
    expect(login({ totp: custom }).totpSecret).toBe(custom)
    expect(login({ totp: 'steam://ABCDEFGH' }).totpSecret).toBe('steam://ABCDEFGH')
    expect(login({ totp: 'otpauth://totp/Site?secret=GEZDGNBV&digits=6&period=30&algorithm=SHA1' }).totpSecret).toBe('GEZDGNBV')
  })
})
