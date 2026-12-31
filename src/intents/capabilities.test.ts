import dayjs from 'dayjs'
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import {
  ACCEPTED_FEATURES, PROTOCOL_FEATURES, SOURCE_APPS, deriveEnvelopeKey, deriveIntentsRootKey,
  openCapabilityRecord, sealCapabilityRecord, type CapabilityStore, type DeriveKey,
} from '@glance-apps/intents'
import { createVaultClient, getVaultStats, isVaultRateLimited, resetVaultDiagnostics } from '@glance-apps/sync'
import type { ICloudBridge } from '@/native/icloud'
import { DEFAULT_CONFIG, type IntentsConfig } from './config'
import {
  announceICloud, announceVault, announceWebdav, availableFeatures, capabilitiesFolder, featuresUsedBy,
  icloudCapabilityStore, negotiateCreateFields, readerFor, resetCapabilityCache, vaultCapabilityStore,
  webdavCapabilityStore, RECORDS_CACHE_MS, type TargetReader,
} from './capabilities'
import { emitCreateIntent, type EmitDeps } from './emitter'
import type { OutboxIntent, TransportName } from './outbox'
import type { ChoreWithLastCompletion } from '@/types'

// ─────────────────────────────────────────────────────────────────────────────
// Protocol feature negotiation (glance-apps/glance-intents#24): lastGLANCE
// announces as a receiver on each poll, and as a sender drops any create field
// dayGLANCE's devices have not all announced they accept.
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(() => {
  if (!(globalThis as { crypto?: Crypto }).crypto) {
    ;(globalThis as { crypto?: Crypto }).crypto = webcrypto as unknown as Crypto
  }
})

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-07T12:00:00Z')
const KIND = PROTOCOL_FEATURES.CREATE_SOURCE_ENTITY_KIND
const UNTIMED = PROTOCOL_FEATURES.CREATE_DURATION_UNTIMED

function memStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, String(v)) } }
}
let storage: ReturnType<typeof memStorage>
beforeEach(() => {
  storage = memStorage()
  resetCapabilityCache()
  resetVaultDiagnostics()
})

const CONFIG: IntentsConfig = {
  ...DEFAULT_CONFIG, enabled: true, webdavUrl: 'https://dav.example/files', webdavUsername: 'u', webdavPassword: 'p',
}

/** A dayGLANCE device's record, as its own announce would write it. */
function record(features: readonly string[], ageDays: number, deviceId = `dev-${Math.random().toString(36).slice(2, 12)}`, deriveKey?: DeriveKey) {
  return sealCapabilityRecord({ v: 1, device_id: deviceId, features: [...features], written_at: new Date(NOW.getTime() - ageDays * DAY).toISOString() }, deriveKey)
}

/** An in-memory CapabilityStore. */
function memStore(initial: Record<string, string[]> = {}): CapabilityStore & { data: Map<string, Map<string, string>> } {
  const data = new Map<string, Map<string, string>>()
  for (const [app, recs] of Object.entries(initial)) data.set(app, new Map(recs.map((r, i) => [`d${i}`, r])))
  return {
    data,
    async readRecords(app) { return [...(data.get(app)?.values() ?? [])] },
    async writeRecord(app, deviceId, rec) {
      if (!data.has(app)) data.set(app, new Map())
      data.get(app)!.set(deviceId, rec)
    },
  }
}

describe('capabilitiesFolder', () => {
  it('sits beside the configured events folder', () => {
    expect(capabilitiesFolder('GLANCE/events', SOURCE_APPS.DAYGLANCE)).toBe('GLANCE/capabilities/app.dayglance')
    expect(capabilitiesFolder('/GLANCE/events/', SOURCE_APPS.LASTGLANCE)).toBe('GLANCE/capabilities/app.lastglance')
    expect(capabilitiesFolder('shared/GLANCE/events', SOURCE_APPS.DAYGLANCE)).toBe('shared/GLANCE/capabilities/app.dayglance')
    expect(capabilitiesFolder('events', SOURCE_APPS.DAYGLANCE)).toBe('capabilities/app.dayglance')
  })
})

describe('receiving: announce on each transport', () => {
  it('WebDAV: writes this device\'s plain record beside the events folder, creating the folder first', async () => {
    const files = new Map<string, string>()
    const ensure = vi.fn(async () => {})
    const store = webdavCapabilityStore(CONFIG, {
      ensure,
      put: async (_base, folder, name, content) => { files.set(`${folder}/${name}`, content) },
      list: async (_base, folder) => [...files.keys()].filter((k) => k.startsWith(folder + '/')).map((k) => k.slice(folder.length + 1)),
      get: async (_base, folder, name) => files.get(`${folder}/${name}`) ?? null,
    })
    const r = await announceWebdav(CONFIG, { store, storage, now: NOW })
    expect(r?.announce).toEqual({ status: 'written' })
    expect(ensure).toHaveBeenCalledWith(CONFIG.webdavUrl, 'GLANCE/capabilities/app.lastglance', expect.any(String))
    const [path] = files.keys()
    expect(path).toBe(`GLANCE/capabilities/app.lastglance/${r!.deviceId}.json`)
    expect(await openCapabilityRecord(files.get(path)!)).toMatchObject({ readable: true, features: [...ACCEPTED_FEATURES] })
    expect(await store.readRecords(SOURCE_APPS.LASTGLANCE)).toEqual([files.get(path)])
  })

  it('WebDAV: sealed with the intents key when encryption is on, and nothing at all without the key', async () => {
    const rootKey = await deriveIntentsRootKey('pass', new Uint8Array(16))
    const store = memStore()
    const sealed = await announceWebdav({ ...CONFIG, encryptionEnabled: true }, { store, storage, now: NOW, loadKey: async () => rootKey })
    expect(sealed?.announce).toEqual({ status: 'written' })
    const [blob] = await store.readRecords(SOURCE_APPS.LASTGLANCE)
    expect(JSON.parse(blob)).toMatchObject({ encrypted: true })
    expect(await openCapabilityRecord(blob, (salt) => deriveEnvelopeKey(rootKey, salt))).toMatchObject({ readable: true })

    const keyless = memStore()
    const r = await announceWebdav({ ...CONFIG, encryptionEnabled: true }, { store: keyless, storage: memStorage(), loadKey: async () => null })
    expect(r?.announce).toEqual({ status: 'no-store' })
    expect(keyless.data.size).toBe(0)
  })

  it('WebDAV: nothing when the integration is off', async () => {
    expect(await announceWebdav({ ...CONFIG, enabled: false }, { storage })).toBeNull()
  })

  it('a failed write never throws, and is retried on the next poll', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing: CapabilityStore = { readRecords: async () => [], writeRecord: async () => { throw new Error('507') } }
    const r = await announceWebdav(CONFIG, { store: failing, storage, now: NOW })
    expect(r?.announce.status).toBe('failed')
    const store = memStore()
    expect((await announceWebdav(CONFIG, { store, storage, now: NOW }))?.announce).toEqual({ status: 'written' })
    warn.mockRestore()
  })

  it('iCloud: the shared dayGLANCE container, plain, making the folder on a first write', async () => {
    const files = new Map<string, string>()
    const dirs = new Set<string>()
    const bridge = {
      write: vi.fn(async (path: string, text: string, opts?: { container?: string }) => {
        expect(opts?.container).toBe('dayglance')
        const dir = path.slice(0, path.lastIndexOf('/') + 1)
        if (!dirs.has(dir)) return false
        files.set(path, text)
        return true
      }),
      makeDir: vi.fn(async (path: string) => { dirs.add(path); return true }),
      list: async (path: string) => [...files.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length)),
      read: async (path: string) => (files.has(path) ? { kind: 'text' as const, text: files.get(path) } : { kind: 'absent' as const }),
    } as unknown as ICloudBridge
    const r = await announceICloud(bridge, { storage, now: NOW })
    expect(r?.announce).toEqual({ status: 'written' })
    expect(bridge.makeDir).toHaveBeenCalledWith('GLANCE/capabilities/app.lastglance/', 'dayglance')
    const [path] = files.keys()
    expect(path).toBe(`GLANCE/capabilities/app.lastglance/${r!.deviceId}.json`)
    expect(JSON.parse(files.get(path)!)).toMatchObject({ v: 1, features: [...ACCEPTED_FEATURES] })
  })

  it('iCloud: a record still downloading fails the read, so a send keeps today\'s payload', async () => {
    const bridge = {
      list: async () => ['a.json'],
      read: async () => ({ kind: 'downloading' as const }),
    } as unknown as ICloudBridge
    await expect(icloudCapabilityStore(bridge).readRecords(SOURCE_APPS.DAYGLANCE)).rejects.toThrow()
    const away = { list: async () => null } as unknown as ICloudBridge
    await expect(icloudCapabilityStore(away).readRecords(SOURCE_APPS.DAYGLANCE)).rejects.toThrow()
  })

  describe('GLANCEvault, through the vault client', () => {
    const CONN = { vaultUrl: 'https://vault.example/', vaultToken: 'tok', accountId: 'house 1' }

    function fakeVault({ status, body }: { status?: number; body?: unknown } = {}) {
      const records = new Map<string, string>()
      const calls: { method: string; url: string }[] = []
      const respond = (code: number, json: unknown) => ({ ok: code >= 200 && code < 300, status: code, json: async () => json }) as Response
      const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({ method: init.method ?? 'GET', url })
        if (status) return respond(status, body)
        if (init.method === 'PUT') {
          const { record: rec } = JSON.parse(init.body as string)
          records.set(url, rec)
          return respond(200, { serverMtime: NOW.toISOString() })
        }
        return respond(200, { records: [...records.values()] })
      }) as unknown as typeof fetch
      return { client: createVaultClient({ vaultUrl: CONN.vaultUrl, vaultToken: CONN.vaultToken, fetchImpl }), records, calls }
    }

    it('writes a record sealed with the vault intents key', async () => {
      const rootKey = await deriveIntentsRootKey('vault pass', new Uint8Array(16))
      const vault = fakeVault()
      const r = await announceVault(CONN, { client: vault.client, loadKey: async () => rootKey, storage, now: NOW })
      expect(r?.announce).toEqual({ status: 'written' })
      expect(vault.calls[0]).toEqual({ method: 'PUT', url: `https://vault.example/capabilities/app.lastglance/${r!.deviceId}` })
      const [blob] = vault.records.values()
      expect(await openCapabilityRecord(blob, (salt) => deriveEnvelopeKey(rootKey, salt))).toMatchObject({ readable: true })
      expect(getVaultStats().requests.byMethod).toMatchObject({ capabilitiesPut: 1 })
    })

    it('writes nothing without the vault intents key, or without a connection', async () => {
      const vault = fakeVault()
      expect((await announceVault(CONN, { client: vault.client, loadKey: async () => null, storage }))?.announce).toEqual({ status: 'no-store' })
      expect(vault.calls).toEqual([])
      expect(await announceVault(null, { storage })).toBeNull()
    })

    it('a limiter 429 arms the brake; the device cap does not', async () => {
      const rootKey = await deriveIntentsRootKey('vault pass', new Uint8Array(16))
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const cap = fakeVault({ status: 429, body: { error: 'quota exceeded', quota: 'capability-devices', limit: 64, used: 64, requested: 1 } })
      expect((await announceVault(CONN, { client: cap.client, loadKey: async () => rootKey, storage }))?.announce.status).toBe('failed')
      expect(isVaultRateLimited()).toBe(false)

      const limited = fakeVault({ status: 429, body: { error: 'too many requests' } })
      expect((await announceVault(CONN, { client: limited.client, loadKey: async () => rootKey, storage: memStorage() }))?.announce.status).toBe('failed')
      expect(isVaultRateLimited()).toBe(true)
      warn.mockRestore()
    })

    it('refuses a list response of any other shape', async () => {
      const client = { capabilitiesList: async () => ({ rows: [] }), capabilitiesPut: async () => ({ serverMtime: '' }) }
      await expect(vaultCapabilityStore(client as never, 'house 1').readRecords(SOURCE_APPS.DAYGLANCE)).rejects.toThrow()
    })
  })
})

describe('sending: which negotiated features dayGLANCE takes', () => {
  const plainReader = (store: CapabilityStore) => async (): Promise<TargetReader> => ({ store })
  const now = () => NOW

  it('none without any record: dayGLANCE devices that predate negotiation', async () => {
    const r = await availableFeatures(['webdav'], [KIND, UNTIMED], { reader: plainReader(memStore()), now })
    expect([...r]).toEqual([])
  })

  it('both when every dayGLANCE device in the last 15 days lists them', async () => {
    const store = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND, UNTIMED], 1), await record([KIND, UNTIMED], 14)] })
    const r = await availableFeatures(['webdav'], [KIND, UNTIMED], { reader: plainReader(store), now })
    expect([...r].sort()).toEqual([KIND, UNTIMED].sort())
  })

  it('only what every device lists: one device without a feature holds it back alone', async () => {
    const store = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND, UNTIMED], 1), await record([KIND], 3)] })
    const r = await availableFeatures(['webdav'], [KIND, UNTIMED], { reader: plainReader(store), now })
    expect([...r]).toEqual([KIND])
  })

  it('a device silent for more than 15 days no longer counts', async () => {
    const store = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND, UNTIMED], 1), await record([], 16)] })
    const r = await availableFeatures(['webdav'], [KIND, UNTIMED], { reader: plainReader(store), now })
    expect([...r].sort()).toEqual([KIND, UNTIMED].sort())
  })

  it('a record this device cannot open counts as supporting nothing', async () => {
    const otherKey = await deriveIntentsRootKey('another passphrase', new Uint8Array(16))
    const store = memStore({
      [SOURCE_APPS.DAYGLANCE]: [await record([KIND], 1), await record([KIND], 1, 'dev-sealed01', (salt) => deriveEnvelopeKey(otherKey, salt))],
    })
    expect([...await availableFeatures(['webdav'], [KIND], { reader: plainReader(store), now })]).toEqual([])
  })

  it('pools every target, each opened with its own key', async () => {
    const vaultKey = await deriveIntentsRootKey('vault pass', new Uint8Array(16))
    const dav = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND], 1)] })
    const vault = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND], 2, 'dev-vault001', (salt) => deriveEnvelopeKey(vaultKey, salt))] })
    const reader = async (t: TransportName): Promise<TargetReader | null> =>
      t === 'webdav' ? { store: dav } : { store: vault, deriveKey: (salt) => deriveEnvelopeKey(vaultKey, salt) }
    expect([...await availableFeatures(['webdav', 'vault'], [KIND], { reader, now })]).toEqual([KIND])

    // An old device on either target holds the feature back for both.
    await vault.writeRecord(SOURCE_APPS.DAYGLANCE, 'old', await record([], 1))
    resetCapabilityCache()
    expect([...await availableFeatures(['webdav', 'vault'], [KIND], { reader, now })]).toEqual([])
  })

  it('none when any target can\'t be read, Direct Access included', async () => {
    const store = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND], 1)] })
    const failing: CapabilityStore = { readRecords: async () => { throw new Error('offline') }, writeRecord: async () => {} }
    const reader = async (t: TransportName): Promise<TargetReader | null> => (t === 'webdav' ? { store } : { store: failing })
    expect([...await availableFeatures(['webdav', 'vault'], [KIND], { reader, now })]).toEqual([])
    expect(await readerFor('directAccess')).toBeNull()
    resetCapabilityCache()
    expect([...await availableFeatures(['webdav', 'directAccess'], [KIND], { reader: (t) => (t === 'webdav' ? plainReader(store)() : readerFor(t)), now })]).toEqual([])
  })

  it('a read that takes too long counts as failed, so the send is not held up', async () => {
    const reader = async (): Promise<TargetReader | null> => new Promise(() => {})
    const started = Date.now()
    expect([...await availableFeatures(['vault'], [KIND], { reader, now, timeoutMs: 20 })]).toEqual([])
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('reads each target once per few minutes, however many sends ask', async () => {
    const store = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND], 1)] })
    const reader = vi.fn(plainReader(store))
    let at = NOW
    for (let i = 0; i < 5; i++) await availableFeatures(['webdav'], [KIND], { reader, now: () => at })
    expect(reader).toHaveBeenCalledTimes(1)
    at = new Date(NOW.getTime() + RECORDS_CACHE_MS + 1)
    await availableFeatures(['webdav'], [KIND], { reader, now: () => at })
    expect(reader).toHaveBeenCalledTimes(2)
  })
})

describe('negotiateCreateFields', () => {
  const fields = { title: 'Mop', due: '2026-12-07', all_day: true, duration: 25, source_entity_id: 'c1', source_entity_kind: 'chore' as const }

  it('names the features a create would use', () => {
    expect(featuresUsedBy(fields).sort()).toEqual([KIND, UNTIMED].sort())
    expect(featuresUsedBy({ ...fields, due: '2026-12-07T09:00:00-07:00', all_day: false, source_entity_kind: undefined })).toEqual([])
    expect(featuresUsedBy({ title: 'x', duration: 10 })).toEqual([UNTIMED])
  })

  it('drops exactly the fields whose feature is missing', async () => {
    const store = memStore({ [SOURCE_APPS.DAYGLANCE]: [await record([KIND], 1)] })
    const out = await negotiateCreateFields(fields, ['webdav'], { reader: async () => ({ store }), now: () => NOW })
    expect(out).toEqual({ title: 'Mop', due: '2026-12-07', all_day: true, source_entity_id: 'c1', source_entity_kind: 'chore' })
    resetCapabilityCache()
    const none = await negotiateCreateFields(fields, ['webdav'], { reader: async () => null })
    expect(none).toEqual({ title: 'Mop', due: '2026-12-07', all_day: true, source_entity_id: 'c1' })
  })

  it('leaves a timed duration, and a create that needs nothing, alone without reading anything', async () => {
    const reader = vi.fn(async () => null)
    const timed = { title: 'Mop', due: '2026-12-07T09:00:00-07:00', all_day: false, duration: 25, source_entity_id: 'c1' }
    expect(await negotiateCreateFields(timed, ['webdav'], { reader })).toBe(timed)
    expect(reader).not.toHaveBeenCalled()
  })
})

describe('retention', () => {
  it('the vault TTL never goes under the package\'s 30 days, and the Direct Access set keeps 30', async () => {
    const { intentTtlMs, DEFAULT_DB_INTENTS_CONFIG } = await import('./dbConfig')
    const { DEFAULT_RETENTION_MS, DEFAULT_RETENTION_DAYS } = await import('./eventSet')
    const { INTENT_RETENTION_MS } = await import('@glance-apps/intents')
    expect(INTENT_RETENTION_MS).toBe(30 * DAY)
    expect(intentTtlMs(DEFAULT_DB_INTENTS_CONFIG)).toBe(INTENT_RETENTION_MS)
    expect(intentTtlMs({ ...DEFAULT_DB_INTENTS_CONFIG, ttlMs: 7 * DAY })).toBe(INTENT_RETENTION_MS)
    expect(intentTtlMs({ ...DEFAULT_DB_INTENTS_CONFIG, ttlMs: 45 * DAY })).toBe(45 * DAY)
    expect(intentTtlMs({ ...DEFAULT_DB_INTENTS_CONFIG, ttlMs: Number.NaN })).toBe(INTENT_RETENTION_MS)
    expect(DEFAULT_RETENTION_MS).toBe(INTENT_RETENTION_MS)
    expect(DEFAULT_RETENTION_DAYS).toBe(30)
  })
})

describe('the chore auto-schedule send', () => {
  const chore = {
    id: 1, sync_id: 'chore-1', name: 'Water the plants', duration_minutes: 20, assigned_user_sync_ids: [],
  } as unknown as ChoreWithLastCompletion

  // The send is remembered for the duplicate-send warning (sentToDayglance.ts).
  beforeEach(() => {
    const m = memStorage()
    ;(globalThis as { localStorage?: Storage }).localStorage = { ...m, removeItem: () => {} } as unknown as Storage
  })

  function deps(negotiate: EmitDeps['negotiate']) {
    const enqueued: OutboxIntent[] = []
    const d: EmitDeps = { targets: () => ['webdav'], negotiate, enqueue: async (intent) => { enqueued.push(intent) }, flush: async () => {} }
    return { d, enqueued }
  }

  it('carries the link kind and the chore\'s length once dayGLANCE takes them', async () => {
    const { d, enqueued } = deps(async (f) => f)
    expect(await emitCreateIntent(chore, d)).toBe(true)
    expect(enqueued[0].payload).toMatchObject({ all_day: true, duration: 20, source_entity_kind: 'chore', source_entity_id: 'chore-1' })
  })

  it('is today\'s payload until then', async () => {
    const { d, enqueued } = deps((f, t) => negotiateCreateFields(f, t, { reader: async () => null }))
    expect(await emitCreateIntent(chore, d)).toBe(true)
    expect(enqueued[0].payload).not.toHaveProperty('duration')
    expect(enqueued[0].payload).not.toHaveProperty('source_entity_kind')
  })
  it('goes to the planned date, at its time when it has one, and to today once that day is past', async () => {
    const { d, enqueued } = deps(async (f) => f)
    const planned = (planned_at: string) => ({ ...chore, target_cadence_days: null, last_completed_at: null, planned_at, planned_set_at: '2026-01-01T00:00:00.000Z' }) as ChoreWithLastCompletion
    await emitCreateIntent(planned('2099-01-05'), d)
    await emitCreateIntent(planned('2099-01-05T16:00:00.000Z'), d)
    await emitCreateIntent(planned('2026-01-02'), d)
    expect(enqueued[0].payload).toMatchObject({ due: '2099-01-05', all_day: true })
    expect(enqueued[1].payload).toMatchObject({ all_day: false, duration: 20 })
    expect(Date.parse((enqueued[1].payload as { due: string }).due)).toBe(Date.parse('2099-01-05T16:00:00.000Z'))
    expect(enqueued[2].payload).toMatchObject({ due: dayjs().format('YYYY-MM-DD'), all_day: true })
  })
})
