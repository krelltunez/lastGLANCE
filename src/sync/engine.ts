import {
  createSyncEngine,
  mergeArrayById,
  pruneTombstones,
  initSessionKey,
  setupEncryptionKey,
  clearEncryptionKey,
  AUTO_BACKUP_INTERVALS,
} from '@glance-apps/sync'
import type { SyncEngine, SyncStatus, SyncErrorCode, BackupFrequency } from '@glance-apps/sync'
import { db } from '@/db/client'
import type { Category, Chore, CompletionEvent, User } from '@/types'
import { buildAuthHeader, ensureFolder, forgetEnsuredFolders } from '@/intents/webdav'
import { browserDirectFetch, hasNativeHttp, nativeHttpFetch, webdavDirect } from './nativeHttp'
import { DB_ROOT_KEY_HOOKS, FILE_SYNC_KEY_HOOKS } from './nativeKeyHooks'
import type { SyncPayload, SyncSettings } from './types'
import { getMultiUserEnabled, setMultiUserEnabled } from '@/multiuser/settings'
import { getSyncFolder } from './syncFolder'
import { buildPeoplePayload } from '@/people/sync/apply'
import type { PeoplePayload } from '@/people/sync/types'
import { applyLaterChoreFields, carryLaterFields, laterChoreFields, unknownChoreFields, withUnknownFields } from './choreFields'
import { isDurationMinutes } from '@/utils/choreDuration'
import { isInstant, isPlannedAt } from '@/utils/choreDue'

// On Android the spread hooks route key storage to the Keystore-backed
// SecureStore instead of IndexedDB (issue #210); elsewhere they spread to
// nothing and the package keeps its IndexedDB path. The two configs must stay
// separate: the package uses the same hook names for the file-tier session
// key and the vault root key, so sharing one pair would cross the tiers.
export const CRYPTO_CONFIG = { cryptoDBName: 'lastglance-crypto', ...FILE_SYNC_KEY_HOOKS }
export const DB_CRYPTO_CONFIG = { cryptoDBName: 'lastglance-crypto', ...DB_ROOT_KEY_HOOKS }
export { DEFAULT_SYNC_FOLDER, SYNC_FOLDER_KEY } from './syncFolder'

export { initSessionKey, setupEncryptionKey, clearEncryptionKey }

// buildPayload: read all Dexie tables, map to sync shapes
export const buildPayload = async (): Promise<SyncPayload> => {
  const [categories, chores, completionEvents, tombstoneRows, users] = await Promise.all([
    db.categories.toArray(),
    db.chores.toArray(),
    db.completionEvents.toArray(),
    db.tombstones.toArray(),
    db.users.toArray(),
  ])

  const tombstones: Record<string, string> = {}
  for (const t of tombstoneRows) {
    if (uuidRe.test(t.id)) tombstones[t.id] = t.deleted_at
  }

  const choreMap = new Map(chores.map(c => [c.id!, c.sync_id]))

  const settings: SyncSettings = {
    multiUserEnabled: getMultiUserEnabled(),
  }

  return {
    categories: categories.map(c => ({
      id: c.sync_id,
      name: c.name,
      sortOrder: c.sort_order,
      icon: c.icon,
      parentId: c.parent_sync_id,
      assignedUserSyncIds: c.assigned_user_sync_ids ?? [],
      updatedAt: c.updated_at,
    })),
    // Fields this version does not know ride along beneath its own, and the
    // later fields always write their key (choreFields.ts).
    chores: chores.map(c => withUnknownFields({
      id: c.sync_id,
      name: c.name,
      categorySyncId: c.category_sync_id,
      sortOrder: c.sort_order,
      targetCadenceDays: c.target_cadence_days,
      notifyWhenOverdue: c.notify_when_overdue,
      autoScheduleToDayglance: c.auto_schedule_to_dayglance,
      preferredScheduleBehavior: c.preferred_schedule_behavior,
      seasonalStart: c.seasonal_start ?? null,
      seasonalEnd: c.seasonal_end ?? null,
      details: c.details ?? null,
      pinned: c.pinned ?? false,
      icon: c.icon,
      assignedUserSyncIds: c.assigned_user_sync_ids ?? [],
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      ...laterChoreFields(c),
    }, c)),
    completionEvents: completionEvents.flatMap(e => {
      const choreSyncId = choreMap.get(e.chore_id) ?? ''
      if (!uuidRe.test(e.sync_id) || !uuidRe.test(choreSyncId)) return []
      // updatedAt falls back to completedAt for rows written before the field
      // existed, so note edits (which bump updated_at) win the merge while
      // untouched events keep their original timestamp.
      return [{ id: e.sync_id, choreSyncId, completedAt: e.completed_at, updatedAt: e.updated_at ?? e.completed_at, note: e.note, source: e.source, completedByUserSyncId: e.completed_by_user_sync_id ?? null }]
    }),
    users: users.map(u => ({
      id: u.sync_id,
      name: u.name,
      updatedAt: u.updated_at,
    })),
    settings,
    tombstones,
  }
}

// Deduplicate an array by a string key field, keeping the last occurrence.
// Prevents bloated/corrupt sync files from causing O(N²) merge behaviour.
function dedupeById<T extends Record<string, unknown>>(arr: T[], idField: string): T[] {
  const seen = new Map<string, T>()
  for (const item of arr) seen.set(item[idField] as string, item)
  return Array.from(seen.values())
}

// Repairs pins lost to a build that predates the field. A build without
// `pinned` applies a remote chore's other fields and its updatedAt but drops the
// flag, so after it upgrades its copy matches the pinned one's timestamp while
// reading unpinned. mergeArrayById keeps local on a tie and sees no change, so
// the pin would never come back. A real pin or unpin always stamps a new
// updatedAt, so a tie that differs only in `pinned` can only be that loss:
// pinned on either side wins, and whichever side lacked it is marked changed so
// the repair is applied locally and uploaded.
type ChoreRow = Record<string, unknown>
export function reconcilePinTies(local: ChoreRow[], remote: ChoreRow[]): {
  local: ChoreRow[]; remote: ChoreRow[]; localChanged: boolean; remoteChanged: boolean
} {
  const remoteById = new Map(remote.map(c => [c.id as string, c]))
  const fixedRemote = new Map<string, ChoreRow>()
  let localChanged = false
  let remoteChanged = false
  const nextLocal = local.map(l => {
    const r = remoteById.get(l.id as string)
    if (!r || l.updatedAt !== r.updatedAt) return l
    const lp = l.pinned === true
    const rp = r.pinned === true
    if (lp === rp) return l
    if (!rp) { fixedRemote.set(r.id as string, { ...r, pinned: true }); remoteChanged = true; return l }
    localChanged = true
    return { ...l, pinned: true }
  })
  const nextRemote = fixedRemote.size ? remote.map(r => fixedRemote.get(r.id as string) ?? r) : remote
  return { local: nextLocal, remote: nextRemote, localChanged, remoteChanged }
}

// mergePayloads: synchronous merge of local and remote payloads
export const mergePayloads = (
  local: unknown,
  remote: unknown,
): { data: unknown; localChanged: boolean; remoteChanged: boolean } => {
  const l = (local ?? { chores: [], categories: [], completionEvents: [], users: [], settings: { multiUserEnabled: false }, tombstones: {} }) as SyncPayload
  const r = (remote ?? { chores: [], categories: [], completionEvents: [], users: [], settings: { multiUserEnabled: false }, tombstones: {} }) as SyncPayload

  const rawTombstones: Record<string, string> = { ...l.tombstones, ...r.tombstones }
  const allTombstones: Record<string, string> = {}
  for (const [k, v] of Object.entries(rawTombstones)) {
    if (uuidRe.test(k)) allTombstones[k] = v
  }
  const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
  const tombstones = pruneTombstones(allTombstones, cutoff)

  type R = Record<string, unknown>
  const lCats   = dedupeById(l.categories       as unknown as R[] ?? [], 'id')
  const rCats   = dedupeById(r.categories       as unknown as R[] ?? [], 'id')
  const pins = reconcilePinTies(
    dedupeById(l.chores as unknown as R[] ?? [], 'id'),
    dedupeById(r.chores as unknown as R[] ?? [], 'id'),
  )
  const lChores = pins.local
  const rChores = pins.remote
  // Events merge on updatedAt (note edits bump it); payloads from clients
  // predating the field carry only completedAt, so normalize before merging —
  // mergeArrayById reads exactly the configured timestampField.
  const fillUpdatedAt = (e: R): R => ({ ...e, updatedAt: e.updatedAt ?? e.completedAt })
  const lEvts   = dedupeById((l.completionEvents as unknown as R[] ?? []).filter((e: R) => uuidRe.test(e.id as string) && uuidRe.test(e.choreSyncId as string)).map(fillUpdatedAt), 'id')
  const rEvts   = dedupeById((r.completionEvents as unknown as R[] ?? []).filter((e: R) => uuidRe.test(e.id as string) && uuidRe.test(e.choreSyncId as string)).map(fillUpdatedAt), 'id')
  const lUsers  = dedupeById(l.users            as unknown as R[] ?? [], 'id')
  const rUsers  = dedupeById(r.users            as unknown as R[] ?? [], 'id')

  const catMerge  = mergeArrayById(lCats,   rCats,   tombstones, null, { idField: 'id', timestampField: 'updatedAt' })
  const choreMerge = mergeArrayById(lChores, rChores, tombstones, null, { idField: 'id', timestampField: 'updatedAt' })
  // The winning copy keeps the later fields only the other copy has: a copy
  // without one came from a device that never knew it (choreFields.ts).
  const lById = new Map(lChores.map(c => [c.id as string, c]))
  const rById = new Map(rChores.map(c => [c.id as string, c]))
  let carriedLocal = false, carriedRemote = false
  choreMerge.merged = choreMerge.merged.map((m: R) => {
    const fromRemote = rById.get(m.id as string) === m
    const { record, changed } = carryLaterFields(m, fromRemote ? lById.get(m.id as string) : rById.get(m.id as string))
    if (changed) { if (fromRemote) carriedRemote = true; else carriedLocal = true }
    return record
  })
  const evtMerge  = mergeArrayById(lEvts,   rEvts,   tombstones, null, { idField: 'id', timestampField: 'updatedAt' })
  const userMerge = mergeArrayById(lUsers,  rUsers,  tombstones, null, { idField: 'id', timestampField: 'updatedAt' })

  // Settings: OR the multiUserEnabled flag (if either side turned it on, keep it on)
  const mergedSettings: SyncSettings = {
    multiUserEnabled: !!(l.settings?.multiUserEnabled || r.settings?.multiUserEnabled),
  }
  const settingsLocalChanged = !!(r.settings?.multiUserEnabled && !l.settings?.multiUserEnabled)
  const settingsRemoteChanged = !!(l.settings?.multiUserEnabled && !r.settings?.multiUserEnabled)

  return {
    data: {
      categories: catMerge.merged,
      chores: choreMerge.merged,
      completionEvents: evtMerge.merged,
      users: userMerge.merged,
      settings: mergedSettings,
      tombstones,
    } as unknown as SyncPayload,
    localChanged: catMerge.localChanged || choreMerge.localChanged || pins.localChanged || evtMerge.localChanged || userMerge.localChanged || settingsLocalChanged || carriedLocal,
    remoteChanged: catMerge.remoteChanged || choreMerge.remoteChanged || pins.remoteChanged || evtMerge.remoteChanged || userMerge.remoteChanged || settingsRemoteChanged || carriedRemote,
  }
}

function validateSyncPayload(data: SyncPayload): void {
  const isoRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
  const mmddRe = /^\d{2}-\d{2}$/
  for (const c of (data.categories ?? [])) {
    if (!uuidRe.test(c.id)) throw new Error('invalid category id')
    if (typeof c.name !== 'string' || c.name.length === 0 || c.name.length > 500) throw new Error('invalid category name')
    if (typeof c.sortOrder !== 'number') throw new Error('invalid category sortOrder')
    if (!isoRe.test(c.updatedAt)) throw new Error('invalid category updatedAt')
  }
  for (const c of (data.chores ?? [])) {
    if (!uuidRe.test(c.id)) throw new Error('invalid chore id')
    if (typeof c.name !== 'string' || c.name.length === 0 || c.name.length > 500) throw new Error('invalid chore name')
    if (typeof c.sortOrder !== 'number') throw new Error('invalid chore sortOrder')
    if (!isoRe.test(c.createdAt)) throw new Error('invalid chore createdAt')
    if (!isoRe.test(c.updatedAt)) throw new Error('invalid chore updatedAt')
    if (c.seasonalStart != null && !mmddRe.test(c.seasonalStart)) throw new Error('invalid chore seasonalStart')
    if (c.seasonalEnd != null && !mmddRe.test(c.seasonalEnd)) throw new Error('invalid chore seasonalEnd')
    if (c.pinned != null && typeof c.pinned !== 'boolean') throw new Error('invalid chore pinned')
    if (c.durationMinutes != null && !isDurationMinutes(c.durationMinutes)) throw new Error('invalid chore durationMinutes')
    if (c.plannedAt != null && !isPlannedAt(c.plannedAt)) throw new Error('invalid chore plannedAt')
    for (const k of ['plannedSetAt', 'snoozedUntil', 'snoozedAt'] as const) {
      if (c[k] != null && !isInstant(c[k])) throw new Error(`invalid chore ${k}`)
    }
  }
  for (const e of (data.completionEvents ?? [])) {
    if (!uuidRe.test(e.id)) throw new Error('invalid completionEvent id')
    if (!uuidRe.test(e.choreSyncId)) throw new Error('invalid completionEvent choreSyncId')
    if (!isoRe.test(e.completedAt)) throw new Error('invalid completionEvent completedAt')
    if (e.updatedAt != null && !isoRe.test(e.updatedAt)) throw new Error('invalid completionEvent updatedAt')
    if (e.source !== 'manual' && e.source !== 'dayglance') throw new Error('invalid completionEvent source')
    if (e.completedByUserSyncId != null && !uuidRe.test(e.completedByUserSyncId)) throw new Error('invalid completionEvent completedByUserSyncId')
  }
  for (const u of (data.users ?? [])) {
    if (!uuidRe.test(u.id)) throw new Error('invalid user id')
    if (typeof u.name !== 'string' || u.name.length === 0 || u.name.length > 100) throw new Error('invalid user name')
    if (!isoRe.test(u.updatedAt)) throw new Error('invalid user updatedAt')
  }
  for (const [syncId, deletedAt] of Object.entries(data.tombstones ?? {})) {
    if (!uuidRe.test(syncId)) throw new Error('invalid tombstone id')
    if (!isoRe.test(deletedAt)) throw new Error('invalid tombstone deletedAt')
  }
}

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Strip records with non-UUID ids written by pre-dedup builds.
function sanitizePayload(data: SyncPayload): SyncPayload {
  const result = { ...data }

  if (data.completionEvents?.length) {
    const bad = data.completionEvents.filter(e => !uuidRe.test(e.id) || !uuidRe.test(e.choreSyncId))
    if (bad.length) {
      for (const e of bad) console.warn('[lastglance] sanitizePayload: dropping legacy completionEvent', JSON.stringify(e))
      result.completionEvents = data.completionEvents.filter(e => uuidRe.test(e.id) && uuidRe.test(e.choreSyncId))
    }
  }

  if (data.tombstones && Object.keys(data.tombstones).length) {
    const badKeys = Object.keys(data.tombstones).filter(k => !uuidRe.test(k))
    if (badKeys.length) {
      for (const k of badKeys) console.warn('[lastglance] sanitizePayload: dropping legacy tombstone', k, data.tombstones![k])
      const clean = { ...data.tombstones }
      for (const k of badKeys) delete clean[k]
      result.tombstones = clean
    }
  }

  return result
}

// applyPayload: write merged data back to Dexie (two-pass for categories)
export const applyPayload = async (rawData: unknown, { allowEmpty }: { allowEmpty: boolean }): Promise<void> => {
  const data = sanitizePayload(rawData as SyncPayload)
  if (!allowEmpty && !data?.chores?.length && !data?.categories?.length && !data?.completionEvents?.length && !data?.users?.length) return
  validateSyncPayload(data)

  // Apply synced settings to localStorage (device-local "me" is NOT overwritten)
  if (typeof data.settings?.multiUserEnabled === 'boolean') {
    setMultiUserEnabled(data.settings.multiUserEnabled)
  }

  // A tombstone deletes only what it is newer than: the rule mergePayloads
  // (mergeArrayById) already applies. Treating every tombstoned id as dead
  // here deleted rows the merge had just kept, such as a restored backup whose
  // ids an earlier restore elsewhere had tombstoned (#337).
  const tombstones = data.tombstones ?? {}
  const deletedAfter = (syncId: string, updatedAt: string | null | undefined): boolean => {
    const deletedAt = tombstones[syncId]
    return deletedAt != null && new Date(deletedAt).getTime() > new Date(updatedAt || 0).getTime()
  }
  // Ids the payload carries a live copy of; a tombstone never removes these.
  const live = new Set<string>()

  await db.transaction('rw', [db.categories, db.chores, db.completionEvents, db.tombstones, db.users], async () => {
    // ── Bulk-fetch existing records into Maps for O(1) lookup ──
    const [existingCats, existingChores, existingEvents, existingUsers] = await Promise.all([
      db.categories.toArray(),
      db.chores.toArray(),
      db.completionEvents.toArray(),
      db.users.toArray(),
    ])
    const catBySyncId    = new Map(existingCats.map(c => [c.sync_id,  c]))
    const choreBySyncId  = new Map(existingChores.map(c => [c.sync_id, c]))
    const eventBySyncId  = new Map(existingEvents.map(e => [e.sync_id, e]))
    const userBySyncId   = new Map(existingUsers.map(u => [u.sync_id,  u]))

    // ── CATEGORIES pass 1: upsert by sync_id ──
    // `id` is Dexie's auto-increment key, assigned on insert, so the accumulators
    // hold the entity minus `id`; the bulkAdd casts back (Dexie fills it in).
    const catsToAdd: Omit<Category, 'id'>[] = []
    const catsToUpdate: Array<[number, object]> = []
    for (const cat of (data.categories ?? [])) {
      if (deletedAfter(cat.id, cat.updatedAt)) continue
      live.add(cat.id)
      const existing = catBySyncId.get(cat.id)
      if (existing) {
        catsToUpdate.push([existing.id!, {
          name: cat.name, sort_order: cat.sortOrder, icon: cat.icon,
          parent_sync_id: cat.parentId, updated_at: cat.updatedAt,
          assigned_user_sync_ids: cat.assignedUserSyncIds ?? [],
        }])
      } else {
        catsToAdd.push({
          sync_id: cat.id, name: cat.name, sort_order: cat.sortOrder,
          icon: cat.icon, parent_sync_id: cat.parentId,
          parent_category_id: undefined, updated_at: cat.updatedAt,
          assigned_user_sync_ids: cat.assignedUserSyncIds ?? [],
        })
      }
    }
    await Promise.all(catsToUpdate.map(([id, fields]) => db.categories.update(id, fields)))
    await db.categories.bulkAdd(catsToAdd as Category[])

    // ── CATEGORIES pass 2: resolve parent_sync_id → parent_category_id ──
    // Re-fetch after inserts so new categories are in the map
    const allCatsAfterUpsert = await db.categories.toArray()
    const catBySync2 = new Map(allCatsAfterUpsert.map(c => [c.sync_id, c]))
    const parentUpdates: Array<[number, object]> = []
    for (const cat of (data.categories ?? [])) {
      if (!cat.parentId || !live.has(cat.id)) continue
      const child = catBySync2.get(cat.id)
      if (!child) continue
      const parent = catBySync2.get(cat.parentId)
      if (parent) {
        parentUpdates.push([child.id!, { parent_category_id: parent.id }])
      } else {
        parentUpdates.push([child.id!, { parent_category_id: undefined, parent_sync_id: null }])
      }
    }
    await Promise.all(parentUpdates.map(([id, fields]) => db.categories.update(id, fields)))

    // ── Delete tombstoned categories ──
    const catTombstoneIds = existingCats
      .filter(c => !live.has(c.sync_id) && deletedAfter(c.sync_id, c.updated_at))
      .map(c => c.id!)
    await db.categories.bulkDelete(catTombstoneIds)

    // ── CHORES: upsert by sync_id ──
    // Re-fetch categories (tombstones may have been deleted) for category_id resolution
    const allCatsForChores = await db.categories.toArray()
    const catMapForChores = new Map(allCatsForChores.map(c => [c.sync_id, c]))
    const choresToAdd: Omit<Chore, 'id'>[] = []
    const choresToUpdate: Array<[number, object]> = []
    for (const chore of (data.chores ?? [])) {
      if (deletedAfter(chore.id, chore.updatedAt)) continue
      live.add(chore.id)
      const category_id = chore.categorySyncId ? catMapForChores.get(chore.categorySyncId)?.id : undefined
      const existing = choreBySyncId.get(chore.id)
      if (existing) {
        choresToUpdate.push([existing.id!, {
          name: chore.name,
          category_id: category_id ?? existing.category_id,
          category_sync_id: chore.categorySyncId,
          sort_order: chore.sortOrder,
          target_cadence_days: chore.targetCadenceDays,
          notify_when_overdue: chore.notifyWhenOverdue,
          auto_schedule_to_dayglance: chore.autoScheduleToDayglance,
          preferred_schedule_behavior: chore.preferredScheduleBehavior,
          seasonal_start: chore.seasonalStart ?? null,
          seasonal_end: chore.seasonalEnd ?? null,
          details: chore.details ?? null,
          pinned: chore.pinned ?? existing.pinned ?? false,
          icon: chore.icon,
          assigned_user_sync_ids: chore.assignedUserSyncIds ?? [],
          updated_at: chore.updatedAt,
          ...applyLaterChoreFields(chore, existing).columns,
          sync_extra: unknownChoreFields(chore),
        }])
      } else {
        if (!category_id) continue  // category was deleted; skip rather than store category_id: 0
        choresToAdd.push({
          sync_id: chore.id, name: chore.name, category_id,
          category_sync_id: chore.categorySyncId,
          sort_order: chore.sortOrder,
          target_cadence_days: chore.targetCadenceDays,
          notify_when_overdue: chore.notifyWhenOverdue,
          auto_schedule_to_dayglance: chore.autoScheduleToDayglance,
          preferred_schedule_behavior: chore.preferredScheduleBehavior,
          seasonal_start: chore.seasonalStart ?? null,
          seasonal_end: chore.seasonalEnd ?? null,
          details: chore.details ?? null,
          pinned: chore.pinned ?? false,
          icon: chore.icon,
          assigned_user_sync_ids: chore.assignedUserSyncIds ?? [],
          created_at: chore.createdAt, updated_at: chore.updatedAt,
          ...applyLaterChoreFields(chore, undefined).columns,
          ...(unknownChoreFields(chore) && { sync_extra: unknownChoreFields(chore) }),
        })
      }
    }
    await Promise.all(choresToUpdate.map(([id, fields]) => db.chores.update(id, fields)))
    await db.chores.bulkAdd(choresToAdd as Chore[])

    // ── Delete tombstoned chores ──
    const choreTombstoneIds = existingChores
      .filter(c => !live.has(c.sync_id) && deletedAfter(c.sync_id, c.updated_at))
      .map(c => c.id!)
    await db.chores.bulkDelete(choreTombstoneIds)

    // ── COMPLETION EVENTS: insert new; update notes on existing ──
    // Events are immutable EXCEPT the note, which updateCompletionNote can edit
    // after the fact (bumping updated_at). For an event we already hold, adopt
    // the incoming note when the incoming updatedAt is strictly newer — the
    // same last-write-wins rule mergePayloads applies, re-applied here because
    // applyMergedPayload also receives raw remote payloads on pull.
    // Re-fetch chores after upsert for chore_id resolution
    const allChoresForEvents = await db.chores.toArray()
    const choreMapForEvents = new Map(allChoresForEvents.map(c => [c.sync_id, c]))
    const eventsToAdd: Omit<CompletionEvent, 'id'>[] = []
    const eventNoteUpdates: Array<[number, object]> = []
    for (const evt of (data.completionEvents ?? [])) {
      if (deletedAfter(evt.id, evt.updatedAt ?? evt.completedAt)) continue
      live.add(evt.id)
      const existing = eventBySyncId.get(evt.id)
      if (existing) {
        const incomingUpdated = evt.updatedAt ?? evt.completedAt
        const localUpdated = existing.updated_at ?? existing.completed_at
        if (new Date(incomingUpdated).getTime() > new Date(localUpdated).getTime()) {
          eventNoteUpdates.push([existing.id!, { note: evt.note, updated_at: incomingUpdated }])
        }
        continue
      }
      const chore = choreMapForEvents.get(evt.choreSyncId)
      if (!chore) continue  // chore was deleted; skip orphaned events
      eventsToAdd.push({
        sync_id: evt.id, chore_id: chore.id!,
        completed_at: evt.completedAt, updated_at: evt.updatedAt ?? evt.completedAt,
        note: evt.note, source: evt.source,
        completed_by_user_sync_id: evt.completedByUserSyncId ?? null,
      })
    }
    await Promise.all(eventNoteUpdates.map(([id, fields]) => db.completionEvents.update(id, fields)))
    await db.completionEvents.bulkAdd(eventsToAdd as CompletionEvent[])

    // ── Delete tombstoned completion events ──
    const evtTombstoneIds = existingEvents
      .filter(e => !live.has(e.sync_id) && deletedAfter(e.sync_id, e.updated_at ?? e.completed_at))
      .map(e => e.id!)
    await db.completionEvents.bulkDelete(evtTombstoneIds)

    // ── USERS: upsert by sync_id ──
    const usersToAdd: Omit<User, 'id'>[] = []
    const usersToUpdate: Array<[number, object]> = []
    for (const user of (data.users ?? [])) {
      if (deletedAfter(user.id, user.updatedAt)) continue
      live.add(user.id)
      const existing = userBySyncId.get(user.id)
      if (existing) {
        usersToUpdate.push([existing.id!, { name: user.name, updated_at: user.updatedAt }])
      } else {
        usersToAdd.push({ sync_id: user.id, name: user.name, updated_at: user.updatedAt })
      }
    }
    await Promise.all(usersToUpdate.map(([id, fields]) => db.users.update(id, fields)))
    await db.users.bulkAdd(usersToAdd as User[])

    // ── Delete tombstoned users ──
    const userTombstoneIds = existingUsers
      .filter(u => !live.has(u.sync_id) && deletedAfter(u.sync_id, u.updated_at))
      .map(u => u.id!)
    await db.users.bulkDelete(userTombstoneIds)

    // ── Persist tombstones ──
    await db.tombstones.bulkPut(
      Object.entries(data.tombstones ?? {}).map(([id, deleted_at]) => ({ id, deleted_at }))
    )
  })

  // Notify UI to refresh
  window.dispatchEvent(new CustomEvent('lg:sync-applied'))
  window.dispatchEvent(new CustomEvent('lg:chore-logged'))
}

// What every backup snapshot holds: the chore payload plus a `people` section,
// so the automatic backups (hourly/daily/weekly, local and in the WebDAV
// backups/ folder) and the pre-restore safety snapshot carry People too (issue
// #424). Only for backups: the sync file stays buildPayload, because an older
// build's mergePayloads would drop a `people` key it doesn't know (see
// src/people/sync/fileEngine.ts). restoreFromBackup reads either.
export const buildBackupPayload = async (): Promise<SyncPayload & { people: PeoplePayload }> => {
  const [payload, people] = await Promise.all([buildPayload(), buildPeoplePayload()])
  return { ...payload, people }
}

const BACKUP_LS_KEY = (freq: BackupFrequency) => `lastglance_backup_last_${freq}`
export const REMOTE_BACKUPS_ENABLED_KEY = 'lastglance_remote_backups_enabled'

export function getRemoteBackupsEnabled(): boolean {
  return localStorage.getItem(REMOTE_BACKUPS_ENABLED_KEY) === 'true'
}

export function setRemoteBackupsEnabled(enabled: boolean): void {
  localStorage.setItem(REMOTE_BACKUPS_ENABLED_KEY, String(enabled))
}

const _backupInProgress = new WeakSet<SyncEngine>()

export async function runAutoBackups(engine: SyncEngine): Promise<void> {
  if (!getRemoteBackupsEnabled()) return
  if (_backupInProgress.has(engine)) return
  _backupInProgress.add(engine)
  try {
    const now = Date.now()
    for (const freq of ['hourly', 'daily', 'weekly'] as BackupFrequency[]) {
      const lastRun = parseInt(localStorage.getItem(BACKUP_LS_KEY(freq)) ?? '0', 10)
      if (now - lastRun >= AUTO_BACKUP_INTERVALS[freq] * 1000) {
        try {
          await engine.runBackup(freq)
          localStorage.setItem(BACKUP_LS_KEY(freq), String(now))
        } catch {
          // backup failures are non-fatal
        }
      }
    }
  } finally {
    _backupInProgress.delete(engine)
  }
}

export function resetEnsuredFolder(): void {
  forgetEnsuredFolders()
}

export interface SyncWebdavConfig {
  webdavUrl: string
  username: string
  appPassword: string
}

export function getSyncWebdavConfig(engine: SyncEngine | null): SyncWebdavConfig | null {
  const config = engine?.getConfig() as Record<string, unknown> | null
  if (!config?.enabled) return null
  // Support both generic WebDAV (webdavUrl) and Nextcloud (nextcloudUrl) provider shapes
  const webdavUrl = (config.webdavUrl ?? config.nextcloudUrl) as string | undefined
  const username = config.username as string | undefined
  const appPassword = config.appPassword as string | undefined
  if (!webdavUrl || !username || !appPassword) return null
  return { webdavUrl, username, appPassword }
}

export async function ensureSyncFolder(engine: SyncEngine): Promise<void> {
  const config = engine.getConfig() as Record<string, unknown> | null
  if (!config?.enabled || !config.webdavUrl) return
  const webdavUrl = config.webdavUrl as string
  const username = (config.username as string) ?? ''
  const appPassword = (config.appPassword as string) ?? ''
  if (!webdavUrl || !username) return
  // ensureFolder self-throttles via a persisted "folder exists" cache, so this
  // is safe to call on every sync trigger (reload, tab focus) without re-MKCOLing.
  try {
    const url = new URL(webdavUrl)
    const baseUrl = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`
    const folder = getSyncFolder()
    await ensureFolder(baseUrl, folder, buildAuthHeader(username, appPassword))
  } catch {
    // non-fatal — if we can't create the folder the sync will surface its own error
  }
}

interface EngineCallbacks {
  onStatusChange: (status: SyncStatus) => void
  onError: (msg: string | null, code: SyncErrorCode | null, isHardStop: boolean) => void
  onLastSyncedChange: (iso: string) => void
  onPassphraseRequired: () => void
}

export function createEngine(proxyUrl: string | undefined, callbacks: EngineCallbacks): SyncEngine {
  const appFolderName = getSyncFolder()
  // If this device has never synced, seed the last-synced timestamp so the
  // engine skips the conflict-dialog path (which lastGLANCE doesn't implement)
  // and goes straight to the normal CRDT merge on first contact with the server.
  const KEY_LAST_SYNCED = 'lastglance-cloud-sync-last-synced'
  if (!localStorage.getItem(KEY_LAST_SYNCED)) {
    localStorage.setItem(KEY_LAST_SYNCED, new Date(Date.now() - 60_000).toISOString())
  }
  const engine = createSyncEngine({
    storageKeyPrefix: 'lastglance',
    cryptoDBName: 'lastglance-crypto',
    ...FILE_SYNC_KEY_HOOKS,
    autoBackupDBName: 'lastglance-auto-backups',
    syncFilename: 'lastglance-sync.json',
    appFolderName,
    backupFilenamePrefix: 'lastglance-backup-',
    appId: 'lastglance',
    appName: 'lastGLANCE',
    proxyUrl,
    // On native (Capacitor) route WebDAV through the native HTTP stack so sync
    // works without the CORS proxy. In the browser use a direct fetch when
    // VITE_WEBDAV_DIRECT is enabled. Takes priority over proxyUrl in the engine,
    // so leaving it undefined keeps the proxy path.
    electronProxyFetch: hasNativeHttp ? nativeHttpFetch : webdavDirect ? browserDirectFetch : undefined,
    buildPayload,
    buildBackupPayload,
    applyPayload,
    mergePayloads,
    onFirstSyncReload: () => {
      window.dispatchEvent(new CustomEvent('lg:sync-applied'))
      window.dispatchEvent(new CustomEvent('lg:chore-logged'))
    },
    ...callbacks,
  })

  // Patch the generic webdav auto-backup provider's directory resolution:
  // - keep backups nested under the sync folder ({syncFolder}/backups/, the
  //   nextcloud-provider/dayGLANCE convention) rather than the WebDAV root;
  // - Koofr configs carry no webdavUrl (its WebDAV root is fixed) but fall back
  //   to this provider, which would otherwise build "undefined/..." URLs.
  const webdavBackup = engine.autoBackupProviders.webdav as unknown as Record<string, unknown>
  webdavBackup._getBackupDirUrl = (providerConfig: Record<string, string>) => {
    const base = providerConfig.webdavUrl
      ?? (providerConfig.provider === 'koofr' ? 'https://app.koofr.net/dav/Koofr' : undefined)
    if (!base) throw new Error('WebDAV URL is not configured')
    return `${base.replace(/\/+$/, '')}/${appFolderName}/backups/`
  }

  return engine
}
