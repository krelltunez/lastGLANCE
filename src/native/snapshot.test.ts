import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Category, ChoreWithLastCompletion } from '@/types'

// buildSnapshot reads the database and the device's settings; both are stood in
// for here, so what is tested is which chores the widgets, the desktop tray and
// the Stream Deck are handed.
const data = vi.hoisted(() => ({
  categories: [] as Category[],
  chores: new Map<number, ChoreWithLastCompletion[]>(),
}))

vi.mock('@/db/queries', () => ({
  getCategories: async () => data.categories,
  getChoresForCategory: async (id: number) => data.chores.get(id) ?? [],
  getAllCompletionCounts: async () => new Map<string, number>(),
}))
vi.mock('@/multiuser/settings', () => ({ getMeUserSyncId: () => null, getMultiUserEnabled: () => false }))
vi.mock('@/people/queries', () => ({ getPeople: async () => [], getAllPersonDates: async () => [] }))
vi.mock('@/people/settings', () => ({ isReciprocityShown: () => false }))
vi.mock('./widgetBridge', () => ({ pushWidgetSnapshot: async () => {} }))
// The People block has its own tests (peopleSnapshot.test.ts) and needs the app's strings.
vi.mock('./peopleSnapshot', () => ({ buildPeopleSnapshot: () => ({}) }))

import { buildSnapshot } from './snapshot'

function category(id: number, name: string): Category {
  return { id, name, sort_order: id, sync_id: `cat-${id}`, parent_sync_id: null, updated_at: '2026-10-01T00:00:00.000Z', assigned_user_sync_ids: [] }
}

function chore(id: number, name: string, extra: Partial<ChoreWithLastCompletion> = {}): ChoreWithLastCompletion {
  return {
    id, name, category_id: 1, sort_order: id, target_cadence_days: 7, notify_when_overdue: false,
    auto_schedule_to_dayglance: false, preferred_schedule_behavior: null, seasonal_start: null, seasonal_end: null,
    details: null, pinned: false, created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-02T00:00:00.000Z',
    sync_id: `chore-${id}`, category_sync_id: 'cat-1', assigned_user_sync_ids: [],
    // Done 30 days ago on a weekly cadence: overdue, whatever the season.
    last_completed_at: '2026-11-05T12:00:00.000Z', elapsed_days: 30, ...extra,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  // 5 December, local noon.
  vi.setSystemTime(new Date(2026, 11, 5, 12))
  data.categories = [category(1, 'Garden')]
})
afterEach(() => { vi.useRealTimers() })

describe('buildSnapshot', () => {
  it('leaves out a chore that is out of season, as the app does, and does not count it', async () => {
    data.chores.set(1, [
      chore(1, 'Vacuum'),
      // Out of season in December, overdue and pinned all the same.
      chore(2, 'Mow lawn', { seasonal_start: '04-01', seasonal_end: '10-31', pinned: true }),
      // A season that wraps the new year: in season from November to February.
      chore(3, 'Shovel', { seasonal_start: '11-01', seasonal_end: '02-28', pinned: true }),
      // Half a season is no season: always shown.
      chore(4, 'Rake', { seasonal_start: '09-01', seasonal_end: null }),
    ])
    const snap = await buildSnapshot()
    expect(snap.chores.map(c => [c.name, c.state, c.pinned])).toEqual([
      ['Vacuum', 'overdue', false],
      ['Shovel', 'overdue', true],
      ['Rake', 'overdue', false],
    ])
    expect(snap.counts).toEqual({ overdue: 3, soon: 0 })
  })

  it('lists a seasonal chore while it is in season', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12))
    data.chores.set(1, [chore(2, 'Mow lawn', { seasonal_start: '04-01', seasonal_end: '10-31', pinned: true })])
    const snap = await buildSnapshot()
    expect(snap.chores.map(c => [c.name, c.pinned])).toEqual([['Mow lawn', true]])
    expect(snap.counts.overdue).toBe(1)
  })
})
