const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(secret: string): Uint8Array {
  const normalized = secret.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) {
    throw new Error('Enter a valid Base32 authenticator secret.')
  }

  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (const character of normalized) {
    buffer = (buffer << 5) | base32Alphabet.indexOf(character)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >>> bits) & 0xff)
    }
  }
  if (!bytes.length) throw new Error('The authenticator secret is too short.')
  return new Uint8Array(bytes)
}

const hashes: Record<string, string> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }

/** Reads a plain Base32 setup key (SHA-1, 6 digits, 30 seconds) or an otpauth://totp/ link carrying its own settings. */
export function totpSettings(source: string) {
  const value = source.trim()
  if (!value.includes('://')) return { secret: value, digits: 6, period: 30, hash: 'SHA-1' }
  const params = new URLSearchParams(value.split('?')[1]?.split('#')[0])
  const digits = Number(params.get('digits') || 6)
  const period = Number(params.get('period') || 30)
  const hash = hashes[(params.get('algorithm') || 'SHA1').toUpperCase().replace('-', '')]
  if (!/^otpauth:\/\/totp[/?]/i.test(value) || !hash || ![6, 7, 8].includes(digits) || !Number.isInteger(period) || period < 1) {
    throw new Error('This authenticator type is not supported.')
  }
  return { secret: params.get('secret') ?? '', digits, period, hash }
}

/** Creates an RFC 6238 TOTP code. */
export async function generateTotp(source: string, timestamp = Date.now(), digitsOverride?: number) {
  const { secret, period, hash, ...settings } = totpSettings(source)
  const digits = digitsOverride ?? settings.digits
  const decoded = decodeBase32(secret)
  const keyBytes = new ArrayBuffer(decoded.byteLength)
  new Uint8Array(keyBytes).set(decoded)
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign'])
  const counter = BigInt(Math.floor(timestamp / 1000 / period))
  const message = new Uint8Array(8)
  new DataView(message.buffer).setBigUint64(0, counter, false)
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
  const offset = digest[digest.length - 1] & 0x0f
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff)
  return String(binary % (10 ** digits)).padStart(digits, '0')
}
