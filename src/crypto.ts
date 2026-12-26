import sodium from 'libsodium-wrappers-sumo'
import type { VaultHeader } from './types'

const text = new TextEncoder()
const read = new TextDecoder()
const KEY_BYTES = 32

export async function ready() { await sodium.ready; return sodium }

function b64(bytes: Uint8Array) { return sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL) }
function unb64(value: string) { return sodium.from_base64(value, sodium.base64_variants.ORIGINAL) }

export async function randomId() {
  await ready()
  return b64(sodium.randombytes_buf(18)).replace(/[+/=]/g, '').slice(0, 22)
}

async function derive(masterPassword: string, salt: Uint8Array, opsLimit: number, memLimit: number) {
  await ready()
  return sodium.crypto_pwhash(
    KEY_BYTES, masterPassword, salt, opsLimit, memLimit, sodium.crypto_pwhash_ALG_ARGON2ID13,
  )
}

export async function seal(value: unknown, key: Uint8Array, aad: string) {
  await ready()
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    text.encode(JSON.stringify(value)), text.encode(aad), null, nonce, key,
  )
  return `${b64(nonce)}.${b64(ciphertext)}`
}

export async function open<T>(blob: string, key: Uint8Array, aad: string): Promise<T> {
  await ready()
  const [nonceText, ciphertextText] = blob.split('.')
  if (!nonceText || !ciphertextText) throw new Error('Invalid encrypted data.')
  const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null, unb64(ciphertextText), text.encode(aad), unb64(nonceText), key,
  )
  return JSON.parse(read.decode(plaintext)) as T
}

/** Lets a device that holds the vault key check a header without knowing the master password that wrapped it. */
export function tagHeader(header: VaultHeader, vaultKey: Uint8Array): VaultHeader {
  const fields = ['pocket-vault:header:v1', header.vaultId, header.updatedAt ?? '', header.salt, header.kdf.opsLimit, header.kdf.memLimit, header.wrappedVaultKey]
  return { ...header, tag: b64(sodium.crypto_generichash(32, text.encode(JSON.stringify(fields)), vaultKey)) }
}
export function authenticHeader(header: VaultHeader, vaultKey: Uint8Array) {
  return header.tag !== undefined && header.tag === tagHeader(header, vaultKey).tag
}

export async function createVault(masterPassword: string): Promise<{ header: VaultHeader; vaultKey: Uint8Array }> {
  if (masterPassword.length < 12) throw new Error('Use a master password of at least 12 characters.')
  await ready()
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)
  const opsLimit = 3
  const memLimit = 64 * 1024 * 1024
  const masterKey = await derive(masterPassword, salt, opsLimit, memLimit)
  const vaultKey = sodium.randombytes_buf(KEY_BYTES)
  const vaultId = await randomId()
  const wrappedVaultKey = await seal({ key: b64(vaultKey) }, masterKey, `${vaultId}:wrapped-key:v1`)
  sodium.memzero(masterKey)
  return {
    header: tagHeader({ magic: 'pocket-vault', formatVersion: 1, vaultId, updatedAt: new Date().toISOString(), salt: b64(salt), kdf: { algorithm: 'argon2id', opsLimit, memLimit }, wrappedVaultKey }, vaultKey),
    vaultKey,
  }
}

export async function unlockVault(header: VaultHeader, masterPassword: string) {
  if (header.magic !== 'pocket-vault' || header.formatVersion !== 1 || header.kdf.algorithm !== 'argon2id') {
    throw new Error('This is not a supported Pocket Vault repository.')
  }
  const masterKey = await derive(masterPassword, unb64(header.salt), header.kdf.opsLimit, header.kdf.memLimit)
  try {
    const wrapped = await open<{ key: string }>(header.wrappedVaultKey, masterKey, `${header.vaultId}:wrapped-key:v1`)
    return unb64(wrapped.key)
  } catch {
    throw new Error('Incorrect master password or modified vault header.')
  } finally {
    sodium.memzero(masterKey)
  }
}

export async function rewrapVaultKey(header: VaultHeader, currentPassword: string, nextPassword: string) {
  if (nextPassword.length < 12) throw new Error('Use a master password of at least 12 characters.')
  const vaultKey = await unlockVault(header, currentPassword)
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)
  const masterKey = await derive(nextPassword, salt, 3, 64 * 1024 * 1024)
  const wrappedVaultKey = await seal({ key: b64(vaultKey) }, masterKey, `${header.vaultId}:wrapped-key:v1`)
  sodium.memzero(masterKey)
  const next = tagHeader({ ...header, updatedAt: new Date().toISOString(), salt: b64(salt), kdf: { algorithm: 'argon2id', opsLimit: 3, memLimit: 64 * 1024 * 1024 }, wrappedVaultKey }, vaultKey)
  sodium.memzero(vaultKey)
  return next
}
