import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  activePlan, activeSnooze, choreIsDue, choreNeedsAttention, choreRatio, daysOverdue, dueWindow, isPlannedAt, planPatch,
  reminderAt, reminderIsDue, snoozePatch, type DueStatusFields,
} from './choreDue'

const zone = process.env.TZ
beforeAll(() => { process.env.TZ = 'America/Denver' })
afterAll(() => { process.env.TZ = zone })

const NOW = new Date(2026, 10, 10, 12, 0)
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()
const later = (days: number) => new Date(NOW.getTime() + days * DAY)
const chore = (over: Partial<DueStatusFields> = {}): DueStatusFields =>
  ({ target_cadence_days: null, last_completed_at: null, elapsed_days: null, ...over })
const every = (cadence: number, doneDaysAgo: number, over: Partial<DueStatusFields> = {}) =>
  chore({ target_cadence_days: cadence, last_completed_at: ago(doneDaysAgo), elapsed_days: doneDaysAgo, ...over })

describe('a chore with neither', () => {
  it('runs on its cadence, as it always did', () => {
    expect(choreRatio(every(10, 5), NOW)).toBe(0.5)
    expect(choreIsDue(every(10, 10), NOW)).toBe(true)
    expect(choreRatio(chore({ last_completed_at: ago(384), elapsed_days: 384 }), NOW)).toBeNull()
    expect(choreRatio(chore({ target_cadence_days: 7 }), NOW)).toBeNull()
  })
})

describe('a planned date', () => {
  it('gives a chore without a cadence a status, done before or never', () => {
    const plan = planPatch(later(10).toISOString(), ago(384), NOW)
    for (const c of [chore({ last_completed_at: ago(384), elapsed_days: 384, ...plan }), chore(plan)]) {
      expect(choreRatio(c, NOW)).toBe(0)
      expect(choreNeedsAttention(c, later(5))).toBe(false)
      expect(choreNeedsAttention(c, later(8))).toBe(true)
      expect(choreIsDue(c, later(9.99))).toBe(false)
      expect(choreIsDue(c, later(10))).toBe(true)
    }
  })

  it('set to now is due at once', () => {
    expect(choreRatio(chore(planPatch(NOW.toISOString(), null, NOW)), NOW)).toBe(1)
  })

  it('for a whole day needs attention that day and is overdue only once it passes', () => {
    const c = chore(planPatch('2026-11-10', null, NOW))
    expect(choreIsDue(c, new Date(2026, 10, 10, 23, 59))).toBe(false)
    expect(choreNeedsAttention(c, NOW)).toBe(true)
    expect(choreIsDue(c, new Date(2026, 10, 11, 0, 0))).toBe(true)
    expect(daysOverdue(c, new Date(2026, 10, 12, 8, 0))).toBe(2)
  })

  it('reminds at its time, or at nine on an all-day one', () => {
    expect(reminderAt(chore(planPatch('2026-11-12', null, NOW)))!.toDate()).toEqual(new Date(2026, 10, 12, 9, 0))
    expect(reminderAt(chore(planPatch(later(1).toISOString(), null, NOW)))!.toDate()).toEqual(later(1))
    const c = chore(planPatch('2026-11-12', null, NOW))
    expect(reminderIsDue(c, new Date(2026, 10, 12, 8, 59))).toBe(false)
    expect(reminderIsDue(c, new Date(2026, 10, 12, 9, 0))).toBe(true)
    expect(daysOverdue(c, new Date(2026, 10, 12, 9, 0))).toBe(0)
  })

  it('ends once the chore is done, and does nothing on a chore with a cadence', () => {
    const plan = planPatch('2026-11-20', ago(30), NOW)
    expect(activePlan(chore({ last_completed_at: ago(30), ...plan }))).toBe('2026-11-20')
    expect(activePlan(chore({ last_completed_at: later(1).toISOString(), ...plan }))).toBeNull()
    expect(activePlan(every(7, 30, plan))).toBeNull()
  })

  it('holds when set in the morning after logging "today", which is kept as noon', () => {
    const noon = NOW.toISOString()
    const morning = new Date(2026, 10, 10, 9, 0)
    expect(activePlan(chore({ last_completed_at: noon, ...planPatch('2026-11-20', noon, morning) }))).toBe('2026-11-20')
  })

  it('is a real day or an instant', () => {
    for (const v of ['2026-11-20', '2026-11-20T09:00:00.000Z', '2026-11-20T09:00:00-07:00']) expect(isPlannedAt(v), v).toBe(true)
    for (const v of ['2026-02-31', '2026-11-20Tx', 'soon', '', null, 5]) expect(isPlannedAt(v), String(v)).toBe(false)
  })
})

describe('a snooze', () => {
  it('counts from today when overdue, and leaves the chore quiet until then', () => {
    const c = every(7, 17)
    expect(choreIsDue(c, NOW)).toBe(true)
    const s = { ...c, ...snoozePatch(c, 3, NOW) }
    expect(activeSnooze(s)).toBe(later(3).toISOString())
    expect(choreNeedsAttention(s, NOW)).toBe(false)
    expect(choreIsDue(s, later(3))).toBe(true)
    expect(reminderAt(s)!.toDate()).toEqual(later(3))
    // Fully red a cadence past due, as without a snooze.
    expect(choreRatio(s, later(10))).toBe(2)
  })

  it('counts from the due date when that is still ahead, and again from a snooze', () => {
    const c = every(7, 5)
    const once = { ...c, ...snoozePatch(c, 3, NOW) }
    expect(activeSnooze(once)).toBe(later(5).toISOString())
    expect(activeSnooze({ ...once, ...snoozePatch(once, 7, NOW) })).toBe(later(12).toISOString())
  })

  it('ends once the chore is done, so the next due date is the cadence from then', () => {
    const c = every(1, 3)
    const s = { ...c, ...snoozePatch(c, 14, NOW) }
    expect(dueWindow({ ...s, last_completed_at: later(1).toISOString() })).toBeNull()
  })

  it('gives way to a cadence made longer than it, or removed', () => {
    const c = every(7, 7)
    const s = { ...c, ...snoozePatch(c, 3, NOW) }
    expect(activeSnooze({ ...s, target_cadence_days: 90 })).toBeNull()
    expect(activeSnooze({ ...s, target_cadence_days: null })).toBeNull()
  })
})
