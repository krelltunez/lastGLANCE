import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import { encryptEntity, KEYCHECK_ENTITY_ID, KEYCHECK_PAYLOAD, setupDbRootKey } from '@glance-apps/sync'
import { checkVaultPassphrase } from './vaultPassphraseCheck'

const CFG = { vaultUrl: 'https://vault.test', vaultToken: 'tok', accountId: 'acct' }
const RIGHT = 'correct horse battery staple'
const salt = new Uint8Array(16).map((_, i) => i + 1)
let envelope = ''

// The verifier the engine writes, made by the package's own derivation: a check
// that derives differently than setupDbRootKey would report every right
// passphrase as wrong, so these cases hold the two equal.
beforeAll(async () => {
  await setupDbRootKey(RIGHT, salt, { cryptoDBName: 'passphrase-check-test' })
  envelope = await encryptEntity(KEYCHECK_PAYLOAD, KEYCHECK_ENTITY_ID)
})

type Vault = { salt?: Uint8Array | null; row?: object | null; fail?: boolean; hang?: boolean }

function fakeFetch(vault: Vault): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    if (vault.hang) return new Promise<Response>(() => {})
    if (vault.fail) throw new TypeError('network down')
    const url = String(input)
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (url.includes('/salt/')) return vault.salt ? json(200, { salt: Buffer.from(vault.salt).toString('base64') }) : json(404, { error: 'not found' })
    if (url.includes(KEYCHECK_ENTITY_ID)) return vault.row ? json(200, vault.row) : json(404, { error: 'not found' })
    return json(404, {})
  }) as typeof fetch
}

const run = (passphrase: string, vault: Vault, timeoutMs?: number) =>
  checkVaultPassphrase(passphrase, CFG, { fetchImpl: fakeFetch(vault), timeoutMs })

describe('checkVaultPassphrase', () => {
  it('matches the passphrase the verifier was written with', async () => {
    expect(await run(RIGHT, { salt, row: { entityId: KEYCHECK_ENTITY_ID, envelope, seq: 1 } })).toBe('match')
  })

  it('reports a different passphrase as a mismatch', async () => {
    expect(await run('wrong passphrase', { salt, row: { entityId: KEYCHECK_ENTITY_ID, envelope, seq: 1 } })).toBe('mismatch')
  })

  it('has nothing to check against on a fresh account', async () => {
    expect(await run('anything', { salt: null })).toBe('unknown')
    expect(await run('anything', { salt, row: null })).toBe('unknown')
    expect(await run('anything', { salt, row: { entityId: KEYCHECK_ENTITY_ID, envelope, deleted: true } })).toBe('unknown')
  })

  it('does not block on a network failure or a vault that never answers', async () => {
    expect(await run(RIGHT, { fail: true })).toBe('unknown')
    expect(await run(RIGHT, { hang: true }, 50)).toBe('unknown')
  })
})
