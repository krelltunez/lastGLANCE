// When a chore comes due, in one place: the cadence, or the two things a user
// can set over it.
//
//  - A PLANNED DATE, on a chore without a cadence: a one-time due date, a day
//    ("YYYY-MM-DD", all day) or an instant (ISO).
//  - A SNOOZE, on a chore with a cadence: its due date put off to an instant.
//
// Either one gives the chore a due window (dueWindow): from when it was set to
// when it is due. Its status runs across that window instead of the cadence:
// green to amber, "due now" at the end, then amber to red. Without one, the
// status is elapsed / cadence as it always was (cadence.ts).
//
// Doing the chore ends both. logCompletion clears the fields, and a completion
// newer than the moment they were set voids them here as well: a completion
// synced from a device too old to know the fields clears nothing.
//
// electron/deckModel.ts repeats windowRatio for the Stream Deck, which ages
// chores with the window closed; deckModel.test.ts holds the two equal.

import dayjs, { type Dayjs } from 'dayjs'
import type { Chore } from '@/types'
import { ATTENTION_RATIO, getFillRatio } from './cadence'

export type DueFields = Pick<Chore, 'target_cadence_days' | 'planned_at' | 'planned_set_at' | 'snoozed_until' | 'snoozed_at'> & {
  last_completed_at: string | null
}
export type DueStatusFields = DueFields & { elapsed_days: number | null }

/** Instants are ISO strings: the window travels in the widget snapshot. */
export interface DueWindow {
  from: string
  /** When it turns overdue: the instant, or the end of the day for an all-day plan. */
  due: string
  /** The local day it is due, YYYY-MM-DD. */
  day: string
  /** Days past due at which it is fully red: the cadence, or a week for a plan. */
  redAfterDays: number
}

const DAY_MS = 86_400_000
const PLAN_RED_AFTER_DAYS = 7
/** An all-day plan reminds at this hour of its day. */
const ALL_DAY_REMINDER_HOUR = 9
export const SNOOZE_MAX_DAYS = 365

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export const isAllDay = (at: string): boolean => DAY_RE.test(at)

/** A planned date this app wrote or can read: a real day, or an instant. */
export function isPlannedAt(v: unknown): v is string {
  if (typeof v !== 'string') return false
  if (isAllDay(v)) return dayjs(v).format('YYYY-MM-DD') === v
  return isInstant(v)
}
export const isInstant = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && dayjs(v).isValid()

const doneSince = (c: DueFields, setAt: string | null | undefined): boolean =>
  !!c.last_completed_at && !!setAt && Date.parse(c.last_completed_at) >= Date.parse(setAt)

/** The chore's planned date, or null when it has none, has a cadence, or was done since. */
export function activePlan(c: DueFields): string | null {
  if (c.target_cadence_days || !c.planned_at || !isPlannedAt(c.planned_at)) return null
  return doneSince(c, c.planned_set_at) ? null : c.planned_at
}

const cadenceDue = (c: DueFields): Dayjs | null =>
  c.target_cadence_days && c.last_completed_at ? dayjs(c.last_completed_at).add(c.target_cadence_days, 'day') : null

/** When the chore's snooze ends, or null when it has none, was done since, or the cadence alone is later. */
export function activeSnooze(c: DueFields): string | null {
  const natural = cadenceDue(c)
  if (!natural || !c.snoozed_until || !isInstant(c.snoozed_until)) return null
  if (doneSince(c, c.snoozed_at) || !dayjs(c.snoozed_until).isAfter(natural)) return null
  return c.snoozed_until
}

export function dueWindow(c: DueFields): DueWindow | null {
  const plan = activePlan(c)
  if (plan) {
    const due = isAllDay(plan) ? dayjs(plan).add(1, 'day') : dayjs(plan)
    return {
      from: c.planned_set_at ?? due.toISOString(),
      due: due.toISOString(),
      day: dayjs(plan).format('YYYY-MM-DD'),
      redAfterDays: PLAN_RED_AFTER_DAYS,
    }
  }
  const until = activeSnooze(c)
  if (until) {
    return { from: c.snoozed_at ?? until, due: until, day: dayjs(until).format('YYYY-MM-DD'), redAfterDays: c.target_cadence_days! }
  }
  return null
}

/** The window's place on the cadence scale: below 1 before it is due, 1 when due, 2 when fully red. */
export function windowRatio(w: DueWindow, now: Date = new Date()): number {
  const from = Date.parse(w.from), due = Date.parse(w.due), at = now.getTime()
  if (at >= due) return 1 + (at - due) / DAY_MS / w.redAfterDays
  // The due day itself always needs attention, however short the window is.
  const floor = dayjs(now).format('YYYY-MM-DD') === w.day ? ATTENTION_RATIO : 0
  // Below 1 even once rounded, so a rounded ratio never calls it due early.
  return Math.min(0.99, Math.max(floor, due > from ? (at - from) / (due - from) : 0))
}

/** A chore's status on the cadence scale (1 is due), or null when nothing says when it is due. */
export function choreRatio(c: DueStatusFields, now: Date = new Date()): number | null {
  const w = dueWindow(c)
  if (w) return windowRatio(w, now)
  if (!c.target_cadence_days || c.elapsed_days == null) return null
  return getFillRatio(c.elapsed_days, c.target_cadence_days)
}

export type ChoreState = 'fresh' | 'soon' | 'overdue' | 'none'
export function ratioState(ratio: number | null): ChoreState {
  if (ratio === null) return 'none'
  if (ratio >= 1) return 'overdue'
  return ratio >= ATTENTION_RATIO ? 'soon' : 'fresh'
}

export const choreIsDue = (c: DueStatusFields, now?: Date): boolean => ratioState(choreRatio(c, now)) === 'overdue'
export const choreNeedsAttention = (c: DueStatusFields, now?: Date): boolean => (choreRatio(c, now) ?? 0) >= ATTENTION_RATIO

/** When a reminder for the chore is due, or null when nothing says when it is due. */
export function reminderAt(c: DueFields): Dayjs | null {
  const plan = activePlan(c)
  if (plan && isAllDay(plan)) return dayjs(plan).hour(ALL_DAY_REMINDER_HOUR)
  const w = dueWindow(c)
  return w ? dayjs(w.due) : cadenceDue(c)
}

/** Whether the in-app reminder should show: from reminderAt on, or past the cadence as it always was. */
export function reminderIsDue(c: DueStatusFields, now: Date = new Date()): boolean {
  if (!dueWindow(c)) return choreIsDue(c, now)
  return !reminderAt(c)!.isAfter(now)
}

/** Whole days past due, for the reminder's text. */
export function daysOverdue(c: DueStatusFields, now: Date = new Date()): number {
  const w = dueWindow(c)
  if (w) return Math.max(0, dayjs(now).startOf('day').diff(dayjs(w.day), 'day'))
  return Math.max(0, Math.floor((c.elapsed_days ?? 0) - (c.target_cadence_days ?? 0)))
}

// ── Setting them ────────────────────────────────────────────────────────────

type PlanPatch = Pick<Chore, 'planned_at' | 'planned_set_at'>
type SnoozePatch = Pick<Chore, 'snoozed_until' | 'snoozed_at'>
export const NO_PLAN: PlanPatch = { planned_at: null, planned_set_at: null }
export const NO_SNOOZE: SnoozePatch = { snoozed_until: null, snoozed_at: null }

// After the last completion even when that is later than now: one logged for
// "today" with no time is kept as noon, which in the morning is still to come,
// and would otherwise void what is set right after it.
function setStamp(lastCompletedAt: string | null, now: Date): string {
  const last = lastCompletedAt ? Date.parse(lastCompletedAt) : 0
  return new Date(Math.max(now.getTime(), last + 1)).toISOString()
}

export function planPatch(at: string, lastCompletedAt: string | null, now: Date = new Date()): PlanPatch {
  return { planned_at: at, planned_set_at: setStamp(lastCompletedAt, now) }
}

/** Puts the due date off by `days`, counted from today or the current due date, whichever is later. */
export function snoozePatch(c: DueFields, days: number, now: Date = new Date()): SnoozePatch {
  const due = dayjs(activeSnooze(c) ?? cadenceDue(c) ?? now)
  const base = due.isAfter(now) ? due : dayjs(now)
  return { snoozed_until: base.add(days, 'day').toISOString(), snoozed_at: setStamp(c.last_completed_at, now) }
}
