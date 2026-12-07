// Protocol feature negotiation (glance-apps/glance-intents#24), both halves.
//
// RECEIVING: each poll announces what this device's intents package accepts
// before it reads anything (beginReceive), on that transport:
//   • WebDAV: GLANCE/capabilities/app.lastglance/<device id>.json, a sibling of
//     the configured events folder, sealed with the intents key when WebDAV
//     intents encryption is on. With encryption on and no key cached, nothing
//     is written: a record never goes out in plaintext in place of a sealed one.
//   • iCloud: the same path in the shared dayGLANCE container, plain, as the
//     iCloud transport's intents are.
//   • GLANCEvault: the server's capabilities endpoint, through the vault client
//     (its brake and meter), sealed with the vault intents key; nothing without it.
//   • Direct Access: no store (one file, no folder to list), so nothing.
// A failed write never stops the poll; it is retried on the next one, and
// until then senders only see fewer records, which keeps them conservative.
//
// SENDING: before a create carries a field an older dayGLANCE would refuse,
// lastGLANCE reads dayGLANCE's records on every transport the create goes out
// on, and keeps the field only if the package's rule allows it
// (featuresAvailable: at least one record in the last 15 days, and every one
// of them lists the feature). Anything it cannot read, Direct Access included,
// means today's payload.

import {
  PROTOCOL_FEATURES,
  SOURCE_APPS,
  beginReceive,
  capabilitiesDir,
  deriveEnvelopeKey,
  featuresAvailable,
  parseVaultCapabilityList,
  readCapabilityRecords,
  type AnnounceResult,
  type CapabilityStore,
  type CreatePayload,
  type DeriveKey,
  type OpenedCapabilityRecord,
  type Receiver,
} from '@glance-apps/intents'
import { createVaultClient, type VaultClient } from '@glance-apps/sync'
import type { ICloudBridge } from '@/native/icloud'
import { icloudBridge as defaultICloudBridge } from '@/native/icloud'
import { shellFetchImpl } from '@/sync/shellFetch'
import { getIntentsConfig, isIntentsConfigured, type IntentsConfig } from './config'
import { getConn, type VaultConn } from './dbTransport'
import { ICLOUD_EVENTS_PATH } from './icloudIntents'
import { loadIntentsRootKey } from './intentsKeyStore'
import type { TransportName } from './outbox'
import { loadVaultIntentsRootKey } from './vaultIntentsKeyStore'
import { buildAuthHeader, ensureFolder, getFileOrNull, listFilesStrict, putFile } from './webdav'

export const SELF_APP: string = SOURCE_APPS.LASTGLANCE
export const DAYGLANCE_APP: string = SOURCE_APPS.DAYGLANCE

type LoadKey = () => Promise<CryptoKey | null>
const keyFn = (rootKey: CryptoKey): DeriveKey => (salt) => deriveEnvelopeKey(rootKey, salt)

/**
 * The folder holding `app`'s records, beside the configured events folder:
 * "GLANCE/events" gives "GLANCE/capabilities/<app>", as in every other app.
 */
export function capabilitiesFolder(eventsFolder: string, app: string): string {
  const parent = eventsFolder.replace(/^\/+|\/+$/g, '').split('/').slice(0, -1).join('/')
  const own = capabilitiesDir(app).replace(/^GLANCE\//, '').replace(/\/$/, '')
  return parent ? `${parent}/${own}` : own
}

// ── stores ───────────────────────────────────────────────────────────────────

export interface WebdavStoreDeps {
  list?: typeof listFilesStrict
  get?: typeof getFileOrNull
  put?: typeof putFile
  ensure?: typeof ensureFolder
}

/** A CapabilityStore over the WebDAV intents connection. */
export function webdavCapabilityStore(config: IntentsConfig, deps: WebdavStoreDeps = {}): CapabilityStore {
  const { list = listFilesStrict, get = getFileOrNull, put = putFile, ensure = ensureFolder } = deps
  const auth = buildAuthHeader(config.webdavUsername, config.webdavPassword)
  return {
    async readRecords(app) {
      const folder = capabilitiesFolder(config.folderPath, app)
      const records: string[] = []
      for (const name of await list(config.webdavUrl, folder, auth)) {
        const text = await get(config.webdavUrl, folder, name, auth)
        if (text !== null) records.push(text)
      }
      return records
    },
    async writeRecord(app, deviceId, record) {
      const folder = capabilitiesFolder(config.folderPath, app)
      // Cached once the folder is confirmed, so this is one probe per server.
      await ensure(config.webdavUrl, folder, auth)
      await put(config.webdavUrl, folder, `${deviceId}.json`, record, auth)
    },
  }
}

/** A CapabilityStore over the shared dayGLANCE iCloud container, where the iCloud events folder lives. */
export function icloudCapabilityStore(bridge: ICloudBridge): CapabilityStore {
  // The capabilities folder is relative to the same root as the events folder.
  const root = ICLOUD_EVENTS_PATH.replace(/GLANCE\/events\/$/, '')
  return {
    async readRecords(app) {
      const dir = root + capabilitiesDir(app)
      const names = await bridge.list(dir, 'dayglance')
      if (names === null) throw new Error('iCloud unavailable')
      const records: string[] = []
      for (const name of names.filter((n) => n.endsWith('.json'))) {
        const r = await bridge.read(dir + name, { container: 'dayglance' })
        if (r.kind === 'text' && r.text) records.push(r.text)
        // A record listed but not here yet may be an older device's: rather
        // than leave it out of the count, the read fails, and the send keeps
        // today's payload until it arrives. A removed one is simply gone.
        else if (r.kind !== 'absent') throw new Error(r.error ?? `capability record ${r.kind}`)
      }
      return records
    },
    async writeRecord(app, deviceId, record) {
      const dir = root + capabilitiesDir(app)
      let ok = await bridge.write(dir + `${deviceId}.json`, record, { container: 'dayglance' })
      if (!ok) {
        await bridge.makeDir(dir, 'dayglance')
        ok = await bridge.write(dir + `${deviceId}.json`, record, { container: 'dayglance' })
      }
      if (!ok) throw new Error('capabilities iCloud write failed')
    },
  }
}

/**
 * A CapabilityStore over GLANCEvault, through the vault client: a braked call
 * stays off the wire, a limiter 429 arms the brake, and the per-app device cap
 * is a quota error that does not. The list is validated here, since the client
 * passes it through as is.
 */
export function vaultCapabilityStore(client: Pick<VaultClient, 'capabilitiesList' | 'capabilitiesPut'>, accountId: string): CapabilityStore {
  return {
    async readRecords(app) {
      return parseVaultCapabilityList(await client.capabilitiesList(app, accountId))
    },
    async writeRecord(app, deviceId, record) {
      await client.capabilitiesPut(app, deviceId, accountId, record)
    },
  }
}

/** The vault client for a connection, on the same fetch the vault engines use. */
export function capabilitiesVaultClient(conn: VaultConn): VaultClient {
  return createVaultClient({ vaultUrl: conn.vaultUrl, vaultToken: conn.vaultToken, fetchImpl: shellFetchImpl() })
}

// ── announcing, one per transport ────────────────────────────────────────────

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export interface AnnounceDeps {
  storage?: StorageLike
  now?: Date
  /** Replaces the transport's store (tests). */
  store?: CapabilityStore | null
  loadKey?: LoadKey
}

// One warning per transport per session: a server without the endpoint yet,
// or a store that is down, fails on every poll until it is back.
const warned = new Set<string>()

async function announce(
  transport: string,
  store: CapabilityStore | null,
  deriveKey: DeriveKey | undefined,
  deps: AnnounceDeps,
): Promise<Receiver | null> {
  try {
    const receiver = await beginReceive({
      app: SELF_APP,
      transport,
      store,
      storage: deps.storage ?? localStorage,
      ...(deriveKey ? { deriveKey } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    })
    const a: AnnounceResult = receiver.announce
    if (a.status === 'failed' && !warned.has(transport)) {
      warned.add(transport)
      console.warn(`[intent/capabilities] ${transport}: announce failed, retrying next poll:`, (a.error as Error)?.message ?? a.error)
    }
    return receiver
  } catch (err) {
    // No storage for the device id: announce nothing, and let the poll go on.
    console.warn(`[intent/capabilities] ${transport}: not announced:`, (err as Error)?.message ?? err)
    return null
  }
}

/** Before a WebDAV poll. */
export async function announceWebdav(config: IntentsConfig, deps: AnnounceDeps = {}): Promise<Receiver | null> {
  if (!isIntentsConfigured(config)) return null
  let store = deps.store !== undefined ? deps.store : webdavCapabilityStore(config)
  let deriveKey: DeriveKey | undefined
  if (config.encryptionEnabled) {
    const rootKey = await (deps.loadKey ?? loadIntentsRootKey)().catch(() => null)
    if (rootKey) deriveKey = keyFn(rootKey)
    else store = null
  }
  return announce('webdav', store, deriveKey, deps)
}

/** Before an iCloud poll. */
export function announceICloud(bridge: ICloudBridge, deps: AnnounceDeps = {}): Promise<Receiver | null> {
  return announce('icloud', deps.store !== undefined ? deps.store : icloudCapabilityStore(bridge), undefined, deps)
}

/** Before a GLANCEvault poll. */
export async function announceVault(conn: VaultConn | null, deps: AnnounceDeps & { client?: VaultClient } = {}): Promise<Receiver | null> {
  if (!conn) return null
  const rootKey = await (deps.loadKey ?? loadVaultIntentsRootKey)().catch(() => null)
  const store = !rootKey ? null
    : deps.store !== undefined ? deps.store
    : vaultCapabilityStore(deps.client ?? capabilitiesVaultClient(conn), conn.accountId)
  return announce('vault', store, rootKey ? keyFn(rootKey) : undefined, deps)
}

/** Before a Direct Access cycle: no store, so nothing is announced there. */
export function announceDirectAccess(deps: AnnounceDeps = {}): Promise<Receiver | null> {
  return announce('direct-access', null, undefined, deps)
}

// ── sending ──────────────────────────────────────────────────────────────────

/** A transport's store and key, or null where dayGLANCE's records can't be read. */
export interface TargetReader {
  store: CapabilityStore
  deriveKey?: DeriveKey
}

export interface ReaderDeps {
  getConfig?: () => IntentsConfig
  getVaultConn?: () => VaultConn | null
  bridge?: () => ICloudBridge | null
  loadKey?: LoadKey
  loadVaultKey?: LoadKey
}

/** Where to read dayGLANCE's records for one delivery target. */
export async function readerFor(target: TransportName, deps: ReaderDeps = {}): Promise<TargetReader | null> {
  switch (target) {
    case 'webdav': {
      const config = (deps.getConfig ?? getIntentsConfig)()
      if (!isIntentsConfigured(config)) return null
      if (!config.encryptionEnabled) return { store: webdavCapabilityStore(config) }
      const rootKey = await (deps.loadKey ?? loadIntentsRootKey)().catch(() => null)
      return rootKey ? { store: webdavCapabilityStore(config), deriveKey: keyFn(rootKey) } : null
    }
    case 'vault': {
      const conn = (deps.getVaultConn ?? getConn)()
      if (!conn) return null
      const rootKey = await (deps.loadVaultKey ?? loadVaultIntentsRootKey)().catch(() => null)
      return rootKey ? { store: vaultCapabilityStore(capabilitiesVaultClient(conn), conn.accountId), deriveKey: keyFn(rootKey) } : null
    }
    case 'icloud': {
      const bridge = (deps.bridge ?? defaultICloudBridge)()
      return bridge ? { store: icloudCapabilityStore(bridge) } : null
    }
    case 'directAccess':
      // One bookmarked file: no folder to list, so no records to read.
      return null
  }
}

export interface FeatureCheckDeps {
  reader?: (target: TransportName) => Promise<TargetReader | null>
  now?: () => Date
  timeoutMs?: number
}

/** How long one read of a transport's records answers sends (a pass can send many). */
export const RECORDS_CACHE_MS = 5 * 60 * 1000
/**
 * The longest a send waits for a transport's records: a send from the app
 * awaits this, and a slow server must not hold it up. Past it the read counts
 * as failed, so the send is today's payload.
 */
export const RECORDS_READ_TIMEOUT_MS = 5 * 1000

interface CachedRecords {
  at: number
  records: Promise<(OpenedCapabilityRecord | null)[] | null>
}
const recordsCache = new Map<TransportName, CachedRecords>()

/** Tests: forget every cached read. */
export function resetCapabilityCache(): void {
  recordsCache.clear()
}

// dayGLANCE's opened records on one target, or null when they can't be read.
function recordsOn(target: TransportName, deps: FeatureCheckDeps, now: number): Promise<(OpenedCapabilityRecord | null)[] | null> {
  const hit = recordsCache.get(target)
  if (hit && now - hit.at < RECORDS_CACHE_MS) return hit.records
  const read = (async () => {
    const reader = await (deps.reader ?? readerFor)(target)
    if (!reader) return null
    return readCapabilityRecords(reader.store, DAYGLANCE_APP, reader.deriveKey)
  })().catch(() => null)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deps.timeoutMs ?? RECORDS_READ_TIMEOUT_MS) })
  const records = Promise.race([read, timeout]).finally(() => clearTimeout(timer))
  recordsCache.set(target, { at: now, records })
  return records
}

/**
 * The subset of `features` every dayGLANCE device on every one of `targets`
 * accepts, by the package's rule over all of their records together. Empty
 * when any target can't be read, Direct Access included.
 */
export async function availableFeatures(
  targets: readonly TransportName[],
  features: readonly string[],
  deps: FeatureCheckDeps = {},
): Promise<Set<string>> {
  if (features.length === 0 || targets.length === 0) return new Set()
  const now = (deps.now ?? (() => new Date()))()
  const perTarget = await Promise.all(targets.map((t) => recordsOn(t, deps, now.getTime())))
  if (perTarget.some((r) => r === null)) return new Set()
  const records = perTarget.flat() as (OpenedCapabilityRecord | null)[]
  return new Set(features.filter((f) => featuresAvailable(records, [f], now)))
}


/** A create's due carries a time (and is not all day): the only case today's receivers take a duration with. */
export function isTimedDue(fields: Pick<CreatePayload, 'due' | 'all_day'>): boolean {
  return typeof fields.due === 'string' && fields.due.includes('T') && fields.all_day !== true
}

/** The negotiated features a create's fields would use. */
export function featuresUsedBy(fields: Partial<CreatePayload>): string[] {
  const used: string[] = []
  if (fields.source_entity_kind !== undefined) used.push(PROTOCOL_FEATURES.CREATE_SOURCE_ENTITY_KIND)
  if (fields.duration !== undefined && !isTimedDue(fields)) used.push(PROTOCOL_FEATURES.CREATE_DURATION_UNTIMED)
  return used
}

/**
 * A create's fields as they may go out on `targets`: each field that needs a
 * negotiated feature dayGLANCE's devices there don't all accept is dropped, so
 * the create is exactly today's payload. Fields that need nothing pass as they are.
 */
export async function negotiateCreateFields<T extends Partial<CreatePayload>>(
  fields: T,
  targets: readonly TransportName[],
  deps: FeatureCheckDeps = {},
): Promise<T> {
  const used = featuresUsedBy(fields)
  if (used.length === 0) return fields
  const ok = await availableFeatures(targets, used, deps)
  const out = { ...fields }
  if (!ok.has(PROTOCOL_FEATURES.CREATE_SOURCE_ENTITY_KIND)) delete out.source_entity_kind
  if (used.includes(PROTOCOL_FEATURES.CREATE_DURATION_UNTIMED) && !ok.has(PROTOCOL_FEATURES.CREATE_DURATION_UNTIMED)) delete out.duration
  return out
}
