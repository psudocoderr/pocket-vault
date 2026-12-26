import { totpSettings } from './totp'
import type { NewVaultRecord } from './types'

export type ProviderImportResult = { records: NewVaultRecord[]; skipped: number; provider: 'Chrome CSV' | 'Bitwarden JSON' }

const maxImportItems = 10_000

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function string(value: unknown) { return typeof value === 'string' ? value : '' }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
function titleOrFallback(name: string, url: string, index: number) {
  const clean = name.trim()
  if (clean) return clean
  try { return new URL(url).hostname || `Imported login ${index + 1}` } catch { return `Imported login ${index + 1}` }
}

function parseCsv(source: string) {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const input = source.replace(/^\uFEFF/, '')
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') { field += '"'; index += 1 }
      else if (character === '"') quoted = false
      else field += character
    } else if (character === '"' && field.length === 0) quoted = true
    else if (character === ',') { row.push(field); field = '' }
    else if (character === '\n' || character === '\r') {
      row.push(field); field = ''
      if (row.some((cell) => cell.length > 0)) rows.push(row)
      row = []
      if (character === '\r' && input[index + 1] === '\n') index += 1
    } else field += character
  }
  if (quoted) throw new Error('The CSV file has an unterminated quoted field.')
  row.push(field)
  if (row.some((cell) => cell.length > 0)) rows.push(row)
  return rows
}

function parseChromeCsv(source: string): ProviderImportResult {
  const rows = parseCsv(source)
  const headers = rows.shift()?.map((header) => header.trim().toLowerCase()) ?? []
  const column = (...names: string[]) => headers.findIndex((header) => names.includes(header))
  const nameColumn = column('name', 'title')
  const urlColumn = column('url', 'website', 'website url')
  const usernameColumn = column('username', 'user name', 'email')
  const passwordColumn = column('password')
  const notesColumn = column('notes')
  if (passwordColumn < 0 || (urlColumn < 0 && usernameColumn < 0)) {
    throw new Error('This CSV does not look like a Chrome password export (expected URL, username, and password columns).')
  }
  if (rows.length > maxImportItems) throw new Error(`The file contains more than ${maxImportItems.toLocaleString()} rows.`)

  let skipped = 0
  const records = rows.flatMap((cells, index) => {
    const url = urlColumn < 0 ? '' : (cells[urlColumn] ?? '').trim()
    const username = usernameColumn < 0 ? '' : (cells[usernameColumn] ?? '').trim()
    const password = cells[passwordColumn] ?? ''
    if (!url && !username && !password) { skipped += 1; return [] }
    return [{
      kind: 'login' as const,
      title: titleOrFallback(nameColumn < 0 ? '' : cells[nameColumn] ?? '', url, index),
      url,
      username,
      password,
      notes: notesColumn < 0 ? '' : cells[notesColumn] ?? '',
      tags: [],
      customFields: [],
    }]
  })
  if (!records.length) throw new Error('No login records were found in this CSV.')
  return { records, skipped, provider: 'Chrome CSV' }
}

function mapBitwardenTotp(value: unknown) {
  const source = string(value).trim()
  if (!source) return undefined
  try {
    const { secret, digits, period, hash } = totpSettings(source)
    if (secret && digits === 6 && period === 30 && hash === 'SHA-1') return secret
  } catch { /* Keep unsupported authenticators as they are instead of losing them. */ }
  return source
}

function parseBitwardenJson(source: string): ProviderImportResult {
  let parsed: unknown
  try { parsed = JSON.parse(source) } catch { throw new Error('The JSON file could not be read.') }
  const root = asObject(parsed)
  if (!root) throw new Error('This JSON file does not look like a Bitwarden export.')
  if (root.encrypted === true) throw new Error('Password-protected Bitwarden exports are not supported yet. Export an unencrypted JSON file, then delete it after import.')
  if (!Array.isArray(root.items)) throw new Error('This JSON file does not contain a Bitwarden items list.')
  if (root.items.length > maxImportItems) throw new Error(`The file contains more than ${maxImportItems.toLocaleString()} items.`)

  const folders = new Map(array(root.folders).flatMap((value) => {
    const folder = asObject(value)
    return folder && typeof folder.id === 'string' && typeof folder.name === 'string' ? [[folder.id, folder.name] as const] : []
  }))
  let skipped = 0
  const records: NewVaultRecord[] = []
  for (const [index, value] of root.items.entries()) {
    const item = asObject(value)
    if (!item || typeof item.name !== 'string') { skipped += 1; continue }
    const tags = typeof item.folderId === 'string' && folders.has(item.folderId) ? [folders.get(item.folderId)!] : []
    const fields = array(item.fields).flatMap((value) => {
      const field = asObject(value)
      return field && typeof field.name === 'string' && typeof field.value === 'string'
        ? [{ label: field.name, value: field.value }]
        : []
    })
    const notes = string(item.notes)

    if (item.type === 1) {
      const login = asObject(item.login) ?? {}
      const [url = '', ...otherUrls] = array(login.uris).map((value) => string(asObject(value)?.uri)).filter(Boolean)
      records.push({
        kind: 'login',
        title: titleOrFallback(item.name, url, index),
        url,
        username: string(login.username),
        password: string(login.password),
        totpSecret: mapBitwardenTotp(login.totp),
        notes,
        tags,
        customFields: [...otherUrls.map((value, position) => ({ label: `Website ${position + 2}`, value })), ...fields],
      })
      continue
    }
    if (item.type === 2) {
      records.push({ kind: 'note', title: item.name.trim() || `Imported note ${index + 1}`, notes, tags, customFields: fields })
      continue
    }
    if (item.type === 3) {
      const card = asObject(item.card) ?? {}
      const month = typeof card.expMonth === 'number' ? String(card.expMonth) : string(card.expMonth)
      const year = typeof card.expYear === 'number' ? String(card.expYear) : string(card.expYear)
      records.push({
        kind: 'card',
        title: item.name.trim() || `Imported card ${index + 1}`,
        holder: string(card.cardholderName),
        number: string(card.number),
        expiry: month && year ? `${month.padStart(2, '0')}/${year.slice(-2)}` : '',
        cvc: string(card.code),
        notes,
        tags,
        customFields: fields,
      })
      continue
    }
    skipped += 1
  }
  if (!records.length) throw new Error('No supported login, secure note, or payment card items were found in this Bitwarden export.')
  return { records, skipped, provider: 'Bitwarden JSON' }
}

export function parseProviderImport(fileName: string, source: string): ProviderImportResult {
  if (fileName.toLowerCase().endsWith('.csv')) return parseChromeCsv(source)
  if (fileName.toLowerCase().endsWith('.json')) return parseBitwardenJson(source)
  throw new Error('Choose a Chrome CSV or Bitwarden JSON export file.')
}

export function isDuplicateRecord(candidate: NewVaultRecord, existing: NewVaultRecord) {
  const normalize = (value: string | undefined) => (value ?? '').trim().toLowerCase()
  if (candidate.kind !== existing.kind || normalize(candidate.title) !== normalize(existing.title)) return false
  if (candidate.kind === 'login') {
    return normalize(candidate.url) === normalize(existing.url)
      && normalize(candidate.username) === normalize(existing.username)
      && (candidate.password ?? '') === (existing.password ?? '')
      && (candidate.totpSecret ?? '') === (existing.totpSecret ?? '')
  }
  if (candidate.kind === 'note') return (candidate.notes ?? '') === (existing.notes ?? '')
  if (candidate.kind === 'card') {
    return normalize(candidate.holder) === normalize(existing.holder)
      && (candidate.number ?? '') === (existing.number ?? '')
      && (candidate.expiry ?? '') === (existing.expiry ?? '')
  }
  return (candidate.value ?? '') === (existing.value ?? '')
}
