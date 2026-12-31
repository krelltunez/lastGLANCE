import { useState } from 'react'
import { AlarmClockOff, CalendarClock } from 'lucide-react'
import dayjs from 'dayjs'
import { useTranslation } from 'react-i18next'
import type { Chore } from '@/types'
import { SNOOZE_DAYS } from '@/people/home'
import { activePlan, activeSnooze, isAllDay, NO_PLAN, NO_SNOOZE, planPatch, SNOOZE_MAX_DAYS, snoozePatch, type DueFields } from '@/utils/choreDue'
import { formatDate, formatDateTime } from '@/utils/datetime'
import { DateTimePicker } from '@/components/DateTimePicker/DateTimePicker'

// The two ways to say when a chore is due from its log sheet
// (src/utils/choreDue.ts): a planned date when it has no cadence, a snooze when
// it has one. The sheet owns the fields, since the chore it was opened with
// does not change under it.

type Save = (patch: Partial<Chore>) => Promise<void>

/** The line under "Last done": what is set, and the way to end it. */
export function DueStatus({ chore, onSave }: { chore: DueFields; onSave: Save }) {
  const { t } = useTranslation()
  const plan = activePlan(chore)
  const snooze = activeSnooze(chore)
  if (!plan && !snooze) return null
  const text = plan
    ? t('logModal.plannedFor', { date: isAllDay(plan) ? formatDate(plan) : formatDateTime(plan) })
    : t('logModal.snoozedUntil', { date: formatDate(snooze!) })
  return (
    <p data-due-status className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
      {text}
      {' · '}
      <button
        onClick={() => { void onSave(plan ? NO_PLAN : NO_SNOOZE) }}
        className="text-green-500 dark:text-green-400 hover:underline"
      >
        {plan ? t('logModal.planClear') : t('logModal.unsnooze')}
      </button>
    </p>
  )
}

const OUTLINE = 'w-full flex items-center justify-center gap-2 py-2 rounded-xl text-sm font-medium border transition-colors'
const NEUTRAL = 'text-slate-500 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:text-slate-700 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700/60'
const PANEL = 'rounded-xl border border-slate-200 dark:border-slate-700/60 p-3 space-y-3'
const CHIP = 'px-2.5 py-1 rounded-lg text-xs font-medium border bg-slate-100 dark:bg-slate-700/60 border-slate-200 dark:border-slate-600/40 text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors'

/** The button beside "send to dayGLANCE", and what it opens. */
export function DueControls({ chore, onSave }: { chore: DueFields; onSave: Save }) {
  if (!chore.target_cadence_days) return <PlanControl chore={chore} onSave={onSave} />
  // Never done, it has no due date to put off.
  return chore.last_completed_at ? <SnoozeControl chore={chore} onSave={onSave} /> : null
}

function PlanControl({ chore, onSave }: { chore: DueFields; onSave: Save }) {
  const { t } = useTranslation()
  const plan = activePlan(chore)
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')

  function start() {
    // The date it has, or today, now. One already past starts over.
    const at = plan && !dayjs(plan).isBefore(dayjs(), 'day') ? plan : dayjs().toISOString()
    setDate(dayjs(at).format('YYYY-MM-DD'))
    setTime(isAllDay(at) ? '' : dayjs(at).format('HH:mm'))
    setOpen(true)
  }

  async function save() {
    await onSave(planPatch(time ? dayjs(`${date}T${time}`).toISOString() : date, chore.last_completed_at))
    setOpen(false)
  }

  if (!open) {
    return (
      <button data-plan-open onClick={start} className={`${OUTLINE} ${NEUTRAL}`}>
        <CalendarClock size={14} />
        {plan ? t('logModal.planChange') : t('logModal.planLabel')}
      </button>
    )
  }
  return (
    <div data-plan-panel className={PANEL}>
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('logModal.planLabel')}</p>
      <DateTimePicker
        date={date}
        time={time}
        onDateChange={setDate}
        onTimeChange={setTime}
        minDate={dayjs().format('YYYY-MM-DD')}
        maxDate={null}
        defaultOpen
        noTimeHint={t('dateTimePicker.allDayHint')}
      />
      <div className="flex gap-2">
        <button onClick={() => setOpen(false)} className={`${OUTLINE} ${NEUTRAL}`}>{t('logModal.cancel')}</button>
        <button
          data-plan-save
          onClick={() => { void save() }}
          disabled={!date}
          className={`${OUTLINE} text-green-500 dark:text-green-400 border-green-400/40 hover:bg-green-400/10 hover:border-green-400/60 disabled:opacity-50`}
        >
          {t('logModal.planSave')}
        </button>
      </div>
    </div>
  )
}

function SnoozeControl({ chore, onSave }: { chore: DueFields; onSave: Save }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const customDays = /^\d+$/.test(custom) ? Number(custom) : 0
  const valid = customDays >= 1 && customDays <= SNOOZE_MAX_DAYS

  async function snooze(days: number) {
    await onSave(snoozePatch(chore, days))
    setCustom('')
    setOpen(false)
  }

  return (
    <div className="space-y-2">
      <button data-snooze-open onClick={() => setOpen(v => !v)} aria-expanded={open} className={`${OUTLINE} ${NEUTRAL}`}>
        <AlarmClockOff size={14} />
        {t('people.snooze.notNow')}
      </button>
      {open && (
        <div data-snooze-panel className={PANEL}>
          <p className="text-xs text-slate-400 dark:text-slate-500">{t('logModal.snoozeHint')}</p>
          <div className="flex flex-wrap gap-1.5">
            {SNOOZE_DAYS.map(days => (
              <button key={days} data-snooze-days={days} onClick={() => { void snooze(days) }} className={CHIP}>
                {t(`people.snooze.d${days}`)}
              </button>
            ))}
          </div>
          <form className="flex flex-wrap items-center gap-x-2 gap-y-1" onSubmit={e => { e.preventDefault(); if (valid) void snooze(customDays) }}>
            {/* A label, not a placeholder: the field is too narrow for it. */}
            <label htmlFor="snooze-custom-days" className="w-full text-xs text-slate-500 dark:text-slate-400">
              {t('logModal.snoozeCustom')}
            </label>
            <input
              id="snooze-custom-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={SNOOZE_MAX_DAYS}
              value={custom}
              onChange={e => setCustom(e.target.value)}
              className="flex-1 min-w-0 bg-slate-100 dark:bg-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 border border-slate-200 dark:border-slate-600 focus:outline-none focus:ring-2 focus:ring-green-400"
            />
            <button data-snooze-custom type="submit" disabled={!valid} className={CHIP}>{t('logModal.snoozeApply')}</button>
          </form>
        </div>
      )}
    </div>
  )
}
