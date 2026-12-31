import Dexie, { type Table } from 'dexie'
import { adoptKeptFields } from '@/sync/choreFields'
import type { Category, Chore, CompletionEvent, Tombstone, User } from '@/types'
import type {
  ContactLink, Interaction, PeopleTombstone, Person, PersonCircle, PersonDate,
} from '@/people/types'

class LastGlanceDB extends Dexie {
  categories!: Table<Category, number>
  chores!: Table<Chore, number>
  completionEvents!: Table<CompletionEvent, number>
  tombstones!: Table<Tombstone, string>
  users!: Table<User, number>
  // People mode (v14). Synced on their own roads (lastglance-people.json and
  // the lastglance-people vault app), never in the chore payload.
  people!: Table<Person, number>
  interactions!: Table<Interaction, number>
  personDates!: Table<PersonDate, number>
  personCircles!: Table<PersonCircle, number>
  peopleTombstones!: Table<PeopleTombstone, string>
  contactLinks!: Table<ContactLink, string>

  constructor() {
    super('lastglance')
    this.version(1).stores({
      categories: '++id, sort_order',
      chores: '++id, category_id',
      completionEvents: '++id, chore_id, completed_at',
    })

    this.version(2)
      .stores({ chores: '++id, category_id, sort_order' })
      .upgrade(tx =>
        tx.table('chores').toCollection().modify((chore: Chore) => {
          if ((chore as { sort_order?: number }).sort_order === undefined) {
            chore.sort_order = chore.id
          }
        })
      )

    this.version(3)
      .stores({})
      .upgrade(tx =>
        tx.table('chores').toCollection().modify((chore: Chore) => {
          if ((chore as { notify_when_overdue?: boolean }).notify_when_overdue === undefined) {
            chore.notify_when_overdue = false
          }
        })
      )

    // Adds parent_category_id index to support subcategories and efficient cascade deletes.
    this.version(4)
      .stores({ categories: '++id, sort_order, parent_category_id' })

    // Adds sync_id fields and tombstones table.
    this.version(5)
      .stores({
        categories: '++id, sort_order, parent_category_id, sync_id',
        chores: '++id, category_id, sort_order, sync_id',
        completionEvents: '++id, chore_id, completed_at, sync_id',
        tombstones: 'id',
      })
      .upgrade(async tx => {
        const now = new Date().toISOString()

        // Step 1: assign sync_ids to all categories and build local_id → sync_id map
        const catSyncIdMap = new Map<number, string>()
        const categories = await tx.table('categories').toArray()
        for (const cat of categories) {
          const sync_id = crypto.randomUUID()
          catSyncIdMap.set(cat.id as number, sync_id)
          await tx.table('categories').update(cat.id as number, { sync_id, updated_at: now })
        }

        // Step 2: resolve parent_sync_id for each category
        for (const cat of categories) {
          const parent_sync_id = cat.parent_category_id != null
            ? (catSyncIdMap.get(cat.parent_category_id as number) ?? null)
            : null
          await tx.table('categories').update(cat.id as number, { parent_sync_id })
        }

        // Step 3: assign sync_ids and category_sync_id to chores
        const chores = await tx.table('chores').toArray()
        for (const chore of chores) {
          const category_sync_id = chore.category_id != null
            ? (catSyncIdMap.get(chore.category_id as number) ?? null)
            : null
          await tx.table('chores').update(chore.id as number, {
            sync_id: crypto.randomUUID(),
            category_sync_id,
          })
        }

        // Step 4: assign sync_ids to completion events
        await tx.table('completionEvents').toCollection().modify((evt: CompletionEvent) => {
          evt.sync_id = crypto.randomUUID()
        })
      })

    // Adds seasonal_start and seasonal_end fields.
    this.version(6)
      .stores({})
      .upgrade(tx =>
        tx.table('chores').toCollection().modify((chore: Chore) => {
          if ((chore as { seasonal_start?: string | null }).seasonal_start === undefined) {
            chore.seasonal_start = null
          }
          if ((chore as { seasonal_end?: string | null }).seasonal_end === undefined) {
            chore.seasonal_end = null
          }
        })
      )

    // Re-derives category_sync_id from category_id for all chores, fixing cases
    // where updateChore was called with a new category_id but category_sync_id
    // was not updated alongside it.
    this.version(7)
      .stores({})
      .upgrade(async tx => {
        const categories = await tx.table('categories').toArray()
        const catSyncIdMap = new Map<number, string>(
          categories.map((c: Category) => [c.id as number, c.sync_id as string])
        )
        const chores = await tx.table('chores').toArray()
        for (const chore of chores) {
          const category_sync_id = chore.category_id != null
            ? (catSyncIdMap.get(chore.category_id as number) ?? null)
            : null
          await tx.table('chores').update(chore.id as number, { category_sync_id })
        }
      })

    // Adds users table; adds assigned_user_sync_ids to chores;
    // adds completed_by_user_sync_id to completionEvents.
    this.version(8)
      .stores({
        users: '++id, sync_id',
        chores: '++id, category_id, sort_order, sync_id',
        completionEvents: '++id, chore_id, completed_at, sync_id',
      })
      .upgrade(async tx => {
        await tx.table('chores').toCollection().modify((chore: Chore) => {
          if ((chore as { assigned_user_sync_ids?: string[] }).assigned_user_sync_ids === undefined) {
            chore.assigned_user_sync_ids = []
          }
        })
        await tx.table('completionEvents').toCollection().modify((evt: CompletionEvent) => {
          if ((evt as { completed_by_user_sync_id?: string | null }).completed_by_user_sync_id === undefined) {
            evt.completed_by_user_sync_id = null
          }
        })
      })

    // One-time dedup: remove duplicate user rows that share the same sync_id,
    // keeping the most recently updated one. Cleans up damage from the bug
    // where createUser() was called without a sync_id on every roster sync.
    this.version(9)
      .stores({})
      .upgrade(async tx => {
        const users = await tx.table('users').toArray()
        const bySyncId = new Map<string, typeof users>()
        for (const u of users) {
          const key = u.sync_id ?? ''
          const group = bySyncId.get(key) ?? []
          group.push(u)
          bySyncId.set(key, group)
        }
        const toDelete: number[] = []
        for (const group of bySyncId.values()) {
          if (group.length <= 1) continue
          group.sort((a: { updated_at?: string }, b: { updated_at?: string }) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
          for (const u of group.slice(1)) toDelete.push(u.id as number)
        }
        if (toDelete.length) await tx.table('users').bulkDelete(toDelete)
      })

    // Backfill icons for seed categories and chores that were seeded before
    // icons were added to those records.
    this.version(10)
      .stores({})
      .upgrade(async tx => {
        const catIconPatch: Record<string, string> = {
          '00000000-0000-0000-0000-000000000001': 'Home',
          '00000000-0000-0000-0000-000000000004': 'Coins',
        }
        const choreIconPatch: Record<string, string> = {
          '00000000-0000-0000-0000-000000000011': 'Droplets',
          '00000000-0000-0000-0000-000000000012': 'Bath',
          '00000000-0000-0000-0000-000000000013': 'BrushCleaning',
          '00000000-0000-0000-0000-000000000014': 'Container',
          '00000000-0000-0000-0000-000000000021': 'Cross',
          '00000000-0000-0000-0000-000000000022': 'Activity',
          '00000000-0000-0000-0000-000000000023': 'Eye',
          '00000000-0000-0000-0000-000000000031': 'Gauge',
          '00000000-0000-0000-0000-000000000032': 'Droplets',
          '00000000-0000-0000-0000-000000000041': 'DollarSign',
          '00000000-0000-0000-0000-000000000042': 'Banknote',
          '00000000-0000-0000-0000-000000000043': 'CreditCard',
        }
        const categories = await tx.table('categories').toArray()
        for (const cat of categories) {
          const icon = catIconPatch[cat.sync_id as string]
          if (icon) {
            await tx.table('categories').update(cat.id as number, { icon })
          }
        }
        const chores = await tx.table('chores').toArray()
        for (const chore of chores) {
          const icon = choreIconPatch[chore.sync_id as string]
          if (icon) {
            await tx.table('chores').update(chore.id as number, { icon })
          }
        }
      })

    // Re-run the icon patch unconditionally to fix installs where v10 ran with
    // the !chore.icon guard and skipped records that already had a stale
    // placeholder icon (e.g. 'House' or 'PiggyBank' on every Home/Finances chore).
    this.version(11)
      .stores({})
      .upgrade(async tx => {
        const catIconPatch: Record<string, string> = {
          '00000000-0000-0000-0000-000000000001': 'Home',
          '00000000-0000-0000-0000-000000000004': 'Coins',
        }
        const choreIconPatch: Record<string, string> = {
          '00000000-0000-0000-0000-000000000011': 'Droplets',
          '00000000-0000-0000-0000-000000000012': 'Bath',
          '00000000-0000-0000-0000-000000000013': 'BrushCleaning',
          '00000000-0000-0000-0000-000000000014': 'Container',
          '00000000-0000-0000-0000-000000000021': 'Cross',
          '00000000-0000-0000-0000-000000000022': 'Activity',
          '00000000-0000-0000-0000-000000000023': 'Eye',
          '00000000-0000-0000-0000-000000000031': 'Gauge',
          '00000000-0000-0000-0000-000000000032': 'Droplets',
          '00000000-0000-0000-0000-000000000041': 'DollarSign',
          '00000000-0000-0000-0000-000000000042': 'Banknote',
          '00000000-0000-0000-0000-000000000043': 'CreditCard',
        }
        const categories = await tx.table('categories').toArray()
        for (const cat of categories) {
          const icon = catIconPatch[cat.sync_id as string]
          if (icon) await tx.table('categories').update(cat.id as number, { icon })
        }
        const chores = await tx.table('chores').toArray()
        for (const chore of chores) {
          const icon = choreIconPatch[chore.sync_id as string]
          if (icon) await tx.table('chores').update(chore.id as number, { icon })
        }
      })

    // Adds assigned_user_sync_ids to categories (mirrors chores) so categories
    // and subcategories can be assigned to users for the "Mine" filter.
    this.version(12)
      .stores({})
      .upgrade(tx =>
        tx.table('categories').toCollection().modify((cat: Category) => {
          if ((cat as { assigned_user_sync_ids?: string[] }).assigned_user_sync_ids === undefined) {
            cat.assigned_user_sync_ids = []
          }
        })
      )

    // Adds the free-text details field to chores (issue #271).
    this.version(13)
      .stores({})
      .upgrade(tx =>
        tx.table('chores').toCollection().modify((chore: Chore) => {
          if ((chore as { details?: string | null }).details === undefined) {
            chore.details = null
          }
        })
      )

    // Adds the People mode tables. Create-only: existing chore data is
    // untouched. People keep their own tombstones so person deletions never
    // ride in the chore sync payload; contactLinks is device-local.
    this.version(14)
      .stores({
        people: '++id, &sync_id, circle_sync_id',
        interactions: '++id, &sync_id, *person_sync_ids, occurred_at',
        personDates: '++id, &sync_id, person_sync_id',
        personCircles: '++id, &sync_id, sort_order',
        peopleTombstones: 'id',
        contactLinks: 'person_sync_id',
      })

    // Adds the pinned flag to chores: pinned chores also show in the Pinned
    // row (wide layout) or the Pinned tab (narrow layout).
    this.version(15)
      .stores({})
      .upgrade(tx =>
        tx.table('chores').toCollection().modify((chore: Chore) => {
          if ((chore as { pinned?: boolean }).pinned === undefined) {
            chore.pinned = false
          }
        })
      )

    // On every open rather than in a version's upgrade, so a field added later
    // needs no version of its own to be covered. Reads only, once there is
    // nothing left to move. A failure must not keep the app from its data.
    this.on('ready', async () => {
      try {
        const kept = await this.chores.filter(c => !!c.sync_extra).toArray()
        for (const c of kept) if (adoptKeptFields(c)) await this.chores.put(c)
      } catch (err) {
        console.warn('[lastglance] adopting kept chore fields failed:', err)
      }
    }, true)

    this.on('populate', async () => {
      const catIds = (await this.categories.bulkAdd(
        SEED_CATEGORIES.map((cat) => ({
          ...cat,
          parent_sync_id: null,
          assigned_user_sync_ids: [],
          updated_at: SEED_TIMESTAMP,
        })) as unknown as Category[],
        { allKeys: true }
      )) as unknown as number[]

      await this.chores.bulkAdd(
        SEED_CHORES.map(({ _catIndex, ...rest }, i) => ({
          ...rest,
          sort_order: i,
          category_id: catIds[_catIndex],
          category_sync_id: SEED_CATEGORIES[_catIndex].sync_id,
        })) as unknown as Chore[]
      )
    })
  }
}

// Stable timestamp and sync_ids for seed data — every fresh install produces
// identical records so cross-device merges deduplicate instead of doubling.
export const SEED_TIMESTAMP = '2024-01-01T00:00:00.000Z'

export const SEED_CAT_SYNC_IDS = [
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000003',
  '00000000-0000-0000-0000-000000000004',
]

export const SEED_CHORE_SYNC_IDS = [
  '00000000-0000-0000-0000-000000000011',
  '00000000-0000-0000-0000-000000000012',
  '00000000-0000-0000-0000-000000000013',
  '00000000-0000-0000-0000-000000000014',
  '00000000-0000-0000-0000-000000000021',
  '00000000-0000-0000-0000-000000000022',
  '00000000-0000-0000-0000-000000000023',
  '00000000-0000-0000-0000-000000000031',
  '00000000-0000-0000-0000-000000000032',
  '00000000-0000-0000-0000-000000000041',
  '00000000-0000-0000-0000-000000000042',
  '00000000-0000-0000-0000-000000000043',
]

const SEED_SYNC_IDS = new Set<string>([...SEED_CAT_SYNC_IDS, ...SEED_CHORE_SYNC_IDS])

// A seed row is "pristine" while it still carries the frozen seed timestamp:
// the user has never edited it. Any edit bumps updated_at (see updateChore /
// updateCategory), so this reliably tells untouched sample data apart from a row
// the user actually changed. Used to keep pristine sample data local-only so a
// freshly-installed device never pushes its stale seed copy and overwrites
// another device's edits to the same seed sync_id on the vault (issue: sample
// task edits don't sync).
export function isPristineSeed(row: { sync_id?: string; updated_at?: string }): boolean {
  return !!row.sync_id && SEED_SYNC_IDS.has(row.sync_id) && row.updated_at === SEED_TIMESTAMP
}

/** isPristineSeed for a sync-payload row (`id`, `updatedAt`). */
export function isPristineSeedRow(row: { id?: unknown; updatedAt?: unknown } | null | undefined): boolean {
  return !!row && typeof row.id === 'string' && SEED_SYNC_IDS.has(row.id) && row.updatedAt === SEED_TIMESTAMP
}

const SEED_CATEGORIES: Omit<Category, 'id' | 'parent_sync_id' | 'updated_at' | 'assigned_user_sync_ids'>[] = [
  { name: 'Home',     sort_order: 0, icon: 'Home',       sync_id: '00000000-0000-0000-0000-000000000001' },
  { name: 'Health',   sort_order: 1, icon: 'HeartPulse', sync_id: '00000000-0000-0000-0000-000000000002' },
  { name: 'Vehicle',  sort_order: 2, icon: 'Car',        sync_id: '00000000-0000-0000-0000-000000000003' },
  { name: 'Finances', sort_order: 3, icon: 'Coins',      sync_id: '00000000-0000-0000-0000-000000000004' },
]

const SEED_CHORES: (Omit<Chore, 'id' | 'category_id' | 'sort_order' | 'category_sync_id'> & { _catIndex: number })[] = [
  { name: 'Mop kitchen',        _catIndex: 0, icon: 'Droplets',   sync_id: '00000000-0000-0000-0000-000000000011', target_cadence_days: 14,  notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Clean bathrooms',    _catIndex: 0, icon: 'Bath',      sync_id: '00000000-0000-0000-0000-000000000012', target_cadence_days: 7,   notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Vacuum',             _catIndex: 0, icon: 'BrushCleaning', sync_id: '00000000-0000-0000-0000-000000000013', target_cadence_days: 7,   notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Take out trash',     _catIndex: 0, icon: 'Container',  sync_id: '00000000-0000-0000-0000-000000000014', target_cadence_days: 3,   notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Dentist cleaning',   _catIndex: 1, icon: 'Cross',      sync_id: '00000000-0000-0000-0000-000000000021', target_cadence_days: 180, notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Annual physical',    _catIndex: 1, icon: 'Activity',   sync_id: '00000000-0000-0000-0000-000000000022', target_cadence_days: 365, notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Eye exam',           _catIndex: 1, icon: 'Eye',        sync_id: '00000000-0000-0000-0000-000000000023', target_cadence_days: 365, notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Oil change',         _catIndex: 2, icon: 'Gauge',      sync_id: '00000000-0000-0000-0000-000000000031', target_cadence_days: 90,  notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Wash car',           _catIndex: 2, icon: 'Droplets',   sync_id: '00000000-0000-0000-0000-000000000032', target_cadence_days: 30,  notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Review budget',      _catIndex: 3, icon: 'DollarSign', sync_id: '00000000-0000-0000-0000-000000000041', target_cadence_days: 30,  notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Check bank statements', _catIndex: 3, icon: 'Banknote', sync_id: '00000000-0000-0000-0000-000000000042', target_cadence_days: 30, notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
  { name: 'Check credit score',  _catIndex: 3, icon: 'CreditCard', sync_id: '00000000-0000-0000-0000-000000000043', target_cadence_days: 90,  notify_when_overdue: false, auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null, details: null, pinned: false, assigned_user_sync_ids: [], created_at: SEED_TIMESTAMP, updated_at: SEED_TIMESTAMP },
]

export const db = new LastGlanceDB()
