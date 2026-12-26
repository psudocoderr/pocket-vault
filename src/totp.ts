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

/** Creates an RFC 6238 TOTP code using the interoperable SHA-1, 30-second defaults. */
export async function generateTotp(secret: string, timestamp = Date.now(), digits = 6, period = 30) {
  if (![6, 8].includes(digits) || !Number.isInteger(period) || period < 1) {
    throw new Error('Unsupported authenticator code settings.')
  }
  const decoded = decodeBase32(secret)
  const keyBytes = new ArrayBuffer(decoded.byteLength)
  new Uint8Array(keyBytes).set(decoded)
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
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
