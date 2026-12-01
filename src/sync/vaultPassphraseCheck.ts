// Checks a passphrase against the GLANCEvault account BEFORE it is used.
//
// The passphrase prompt used to hand the entry straight to the engines. A
// wrong one derived a root key, cached it on the device, and only then failed
// the account's key check (KEY_MISMATCH), which reached nothing but the
// console: the prompt closed, no cycle ran, and the person saw nothing happen.
// The cached wrong key then failed every later cycle until it was dropped.
//
// This reads the account's salt and its key verifier row (the engine's
// __glance_keycheck), derives the root key the same way the package does, and
// tries to decrypt the verifier. Nothing is written, cached or registered.
//
//  - 'match':    the verifier decrypts; the passphrase is right.
//  - 'mismatch': the verifier exists and does not decrypt; the passphrase is
//                wrong for this account. The prompt says so and stays open.
//  - 'unknown':  nothing to check against (a fresh account with no salt or no
//                verifier yet, which this device will establish), or the check
//                could not finish (network, timeout). The prompt proceeds as it
//                always has; the cycle reports any failure itself.

import { createVaultClient, decryptEntity, KEYCHECK_ENTITY_ID } from '@glance-apps/sync'

export type VaultPassphraseCheck = 'match' | 'mismatch' | 'unknown'

export interface VaultPassphraseCheckInput {
  vaultUrl: string
  vaultToken: string
  accountId: string
}

// The package's DB-tier derivation (dbCrypto.js deriveRootBits + importRootKey):
// PBKDF2-SHA-256, 310 000 iterations, 32 bytes, imported as an HKDF base key.
// vaultPassphraseCheck.test.ts holds this equal to setupDbRootKey's key.
const PBKDF2_ITERATIONS = 310_000
const ROOT_KEY_BITS = 256

export async function deriveVaultRootKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    ROOT_KEY_BITS,
  )
  return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
}

async function check(
  passphrase: string,
  input: VaultPassphraseCheckInput,
  app: string,
  fetchImpl: typeof fetch | undefined,
): Promise<VaultPassphraseCheck> {
  const client = createVaultClient({ vaultUrl: input.vaultUrl, vaultToken: input.vaultToken, fetchImpl })
  const salt = await client.getSalt(input.accountId)
  if (!salt) return 'unknown'
  const row = await client.getRow(app, KEYCHECK_ENTITY_ID, input.accountId) as { envelope?: string; deleted?: boolean } | null
  if (!row || row.deleted || !row.envelope) return 'unknown'
  const rootKey = await deriveVaultRootKey(passphrase, salt)
  try {
    await decryptEntity(row.envelope, KEYCHECK_ENTITY_ID, rootKey)
    return 'match'
  } catch (err) {
    // Only an authentication failure says "wrong key"; anything else (a
    // malformed row) proves nothing about the passphrase.
    return (err as { code?: string })?.code === 'ROW_DECRYPT_FAILED' ? 'mismatch' : 'unknown'
  }
}

export async function checkVaultPassphrase(
  passphrase: string,
  input: VaultPassphraseCheckInput,
  { app = 'lastglance', fetchImpl, timeoutMs = 15_000 }: { app?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<VaultPassphraseCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<VaultPassphraseCheck>(resolve => { timer = setTimeout(() => resolve('unknown'), timeoutMs) })
  try {
    return await Promise.race([check(passphrase, input, app, fetchImpl).catch((): VaultPassphraseCheck => 'unknown'), timeout])
  } finally {
    clearTimeout(timer)
  }
}
