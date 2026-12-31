import { useState, useEffect, useRef } from 'react'
import { X, Pin } from 'lucide-react'
import dayjs from 'dayjs'
import type { Chore, ChoreWithLastCompletion, CompletionEvent } from '@/types'
import { logCompletion, getCompletionHistory, deleteCompletion, updateCompletionNote, updateChore } from '@/db/queries'
import { CompletionRow } from '@/components/CompletionRow/CompletionRow'
import { formatDate, formatMonthShort, weekdayAtOffset } from '@/utils/datetime'
import { completionsLabel } from '@/utils/completionsLabel'
import { getMeUserSyncId } from '@/multiuser/settings'
import { useUsersContext } from '@/multiuser/UsersContext'
import { formatElapsed } from '@/utils/cadence'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { onWidthChange } from '@/utils/viewport'
import { DateTimePicker } from '@/components/DateTimePicker/DateTimePicker'
import { DueControls, DueStatus } from './DueControls'
import { useIntents } from '@/intents/IntentsContext'
import { emitCreateIntent } from '@/intents/emitter'
import { useTranslation } from 'react-i18next'

interface Props {
  chore: ChoreWithLastCompletion
  onClose: () => void
  onLogged: () => void
  // A change that keeps the modal open (pinning) and needs the lists re-read.
  onChanged?: () => void
}

type SendState = 'idle' | 'saving' | 'done' | 'error'

export function LogModal({ chore: opened, onClose, onLogged, onChanged }: Props) {
  // The planned date or snooze set in here, over the chore as it was opened.
  const [due, setDue] = useState<Partial<Chore>>({})
  const chore = { ...opened, ...due }
  const { t } = useTranslation()
  const { users, multiUserEnabled } = useUsersContext()
  const { isConfigured } = useIntents()
  const [note, setNote] = useState('')
  const [backdateDate, setBackdateDate] = useState('')
  const [backdateTime, setBackdateTime] = useState('')
  const [saving, setSaving] = useState(false)
  const [sendState, setSendState] = useState<SendState>('idle')
  const [completions, setCompletions] = useState<CompletionEvent[]>([])
  const [pinned, setPinned] = useState(chore.pinned)
  const heatmapRef = useRef<HTMLDivElement>(null)
  useEscapeKey(onClose)

  useEffect(() => {
    getCompletionHistory(chore.id, 1000).then(c => setCompletions(c))
  }, [chore.id])

  useEffect(() => {
    if (!heatmapRef.current) return
    const id = requestAnimationFrame(() => {
      if (heatmapRef.current)
        heatmapRef.current.scrollLeft = heatmapRef.current.scrollWidth
    })
    return () => cancelAnimationFrame(id)
  }, [completions])

  // The strip shows its newest weeks. A fold or a rotation narrows it, and it
  // would then keep the old offset and show the oldest ones.
  useEffect(() => {
    const el = heatmapRef.current
    if (!el) return
    return onWidthChange(el, () => { el.scrollLeft = el.scrollWidth })
  }, [])

  async function handleLog() {
    setSaving(true)
    try {
      await logCompletion(chore.id, {
        note: note.trim() || undefined,
        completedAt: backdateDate
          ? dayjs(backdateTime ? `${backdateDate}T${backdateTime}` : `${backdateDate}T12:00`).toISOString()
          : undefined,
        completedByUserSyncId: getMeUserSyncId(),
      })
      onLogged()
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: number) {
    await deleteCompletion(id)
    const updated = await getCompletionHistory(chore.id, 1000)
    setCompletions(updated)
  }

  async function togglePinned() {
    const next = !pinned
    setPinned(next)
    try {
      await updateChore(chore.id, { pinned: next })
      onChanged?.()
    } catch {
      setPinned(!next)
    }
  }

  async function handleDue(patch: Partial<Chore>) {
    await updateChore(chore.id, patch)
    setDue(d => ({ ...d, ...patch }))
    // What a completion announces: the lists, reminders, toasts and widgets re-read.
    window.dispatchEvent(new CustomEvent('lg:chore-logged'))
  }

  async function handleSendToDayGlance() {
    if (sendState !== 'idle') return
    setSendState('saving')
    try {
      const ok = await emitCreateIntent(chore)
      setSendState(ok ? 'done' : 'error')
      setTimeout(() => setSendState('idle'), 2000)
    } catch {
      setSendState('error')
      setTimeout(() => setSendState('idle'), 2000)
    }
  }

  const elapsedText = formatElapsed(t, chore.elapsed_days, chore.last_completed_at)
  const stats = computeStats(completions)
  const heatmap = buildHeatmap(completions)

  const titleRow = (
    <div className="flex items-start justify-between gap-2">
      <div>
        <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">{chore.name}</h2>
        <p className="text-sm text-slate-400 dark:text-slate-400 mt-0.5">{t('logModal.lastDone', { elapsed: elapsedText })}</p>
        <DueStatus chore={chore} onSave={handleDue} />
      </div>
      <div className="flex items-center gap-3 shrink-0 mt-0.5">
        <button
          onClick={togglePinned}
          className={`transition-colors ${pinned ? 'text-green-400 hover:text-green-300' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'}`}
          aria-label={pinned ? t('logModal.unpin') : t('logModal.pin')}
          aria-pressed={pinned}
          data-tooltip={pinned ? t('logModal.unpin') : t('logModal.pin')}
        >
          <Pin size={17} fill={pinned ? 'currentColor' : 'none'} />
        </button>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors">
          <X size={18} />
        </button>
      </div>
    </div>
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center app-safe-bottom bg-black/40 dark:bg-black/60 backdrop-blur-sm"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div data-log-sheet className="
        w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/50 shadow-2xl
        rounded-t-2xl max-h-sheet overflow-hidden flex flex-col stacked:overflow-y-auto
        sm:rounded-2xl sm:max-w-xl
        lg:max-w-5xl lg:max-h-dialog lg:flex-row
      ">

        {/* Stacked with too little height for both halves (`stacked`, see
            utils/viewport.ts): the pinned form would leave the history no room,
            or be cut off itself with its calendar open, so the whole sheet
            scrolls as one and only this title row stays. */}
        <div className="hidden stacked:block sticky top-0 z-10 shrink-0 px-6 pt-4 pb-3 short:pt-3 short:pb-2 bg-white dark:bg-slate-800">{titleRow}</div>

        {/* ── Left / top: log form ── */}
        <div className="flex flex-col p-6 gap-4 stacked:pt-1 short:pb-4 short:gap-3 overflow-y-auto stacked:overflow-visible min-h-0 shrink-0 lg:w-72 lg:border-r lg:border-slate-100 dark:lg:border-slate-700/60 lg:self-stretch">
          <div className="stacked:hidden">{titleRow}</div>

          {chore.details && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-400 dark:text-slate-500 mb-1.5">{t('logModal.detailsLabel')}</p>
              {/* pre-wrap keeps the author's own line breaks and bullet lines; the
                  cap stops a long detail from crowding out the log form. */}
              <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words max-h-32 overflow-y-auto rounded-lg bg-slate-50 dark:bg-slate-700/40 border border-slate-100 dark:border-slate-700/60 px-3 py-2">
                {chore.details}
              </p>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">{t('logModal.noteLabel')}</label>
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder={t('logModal.notePlaceholder')}
                className="w-full bg-slate-100 dark:bg-slate-700 rounded-lg px-3 py-2 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 border border-slate-200 dark:border-slate-600 focus:outline-none focus:ring-2 focus:ring-green-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">{t('logModal.backdateLabel')}</label>
              <DateTimePicker
                date={backdateDate}
                time={backdateTime}
                onDateChange={setBackdateDate}
                onTimeChange={setBackdateTime}
                maxDate={dayjs().format('YYYY-MM-DD')}
              />
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
            >
              {t('logModal.cancel')}
            </button>
            <button
              data-log-submit
              onClick={handleLog}
              disabled={saving}
              className="flex-1 py-2.5 rounded-xl text-sm font-medium text-green-400 border border-green-400/40 hover:text-green-300 hover:bg-green-400/10 hover:border-green-400/60 disabled:opacity-50 transition-colors"
            >
              {saving ? t('logModal.logging') : t('logModal.logDone')}
            </button>
          </div>

          <DueControls chore={chore} onSave={handleDue} />

          {isConfigured && (
            <button
              onClick={handleSendToDayGlance}
              disabled={sendState !== 'idle'}
              className={`w-full py-2 rounded-xl text-sm font-medium border transition-colors disabled:opacity-50 ${
                sendState === 'done'
                  ? 'text-green-400 border-green-400/40 bg-green-400/10'
                  : sendState === 'error'
                  ? 'text-red-400 border-red-400/40 bg-red-400/10'
                  : 'text-blue-400 border-blue-400/40 hover:text-blue-300 hover:bg-blue-400/10 hover:border-blue-400/60'
              }`}
            >
              {sendState === 'done' ? t('logModal.sendDone') : sendState === 'error' ? t('logModal.sendError') : t('logModal.sendLabel')}
            </button>
          )}
        </div>

        {/* ── Right / bottom: history ──
            The log form above is shrink-0 (pinned, never clipped); this column is
            flex-1 min-h-0, so its single overflow-y-auto region below absorbs the
            leftover height and scrolls the heatmap + full completion list together
            as one continuous list — no nested/tiny scrollers, no height measuring. */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 stacked:flex-none border-t border-slate-100 dark:border-slate-700/60 lg:border-t-0 bg-slate-50 dark:bg-slate-900/60">

          <div className="shrink-0 flex divide-x divide-slate-100 dark:divide-slate-700/60 border-b border-slate-100 dark:border-slate-700/60">
            <StatCell label={t('logModal.statTotal')} value={String(completions.length)} />
            <StatCell label={t('logModal.statAvgInterval')} value={stats.avgDays == null ? t('logModal.noTarget') : t('logModal.targetDays', { n: stats.avgDays })} />
            <StatCell label={t('logModal.statTarget')} value={chore.target_cadence_days ? t('logModal.targetDays', { n: chore.target_cadence_days }) : t('logModal.noTarget')} />
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto stacked:flex-none stacked:overflow-visible">
            <div className="px-5 pt-4 pb-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-400 dark:text-slate-500 mb-3">{t('logModal.pastYear')}</p>
              <div ref={heatmapRef} data-year-strip className="overflow-x-auto scrollbar-none">
                <Heatmap weeks={heatmap} />
              </div>
            </div>

            <div className="px-5 pb-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-400 dark:text-slate-500 mb-2">
                {completions.length > 0 ? t('logModal.historyWithCount', { count: completions.length }) : t('logModal.history')}
              </p>
              {completions.length === 0 ? (
                <p className="text-sm text-slate-400 dark:text-slate-600 py-4 text-center">{t('logModal.noCompletions')}</p>
              ) : (
                <div>
                  {completions.map((evt, i) => {
                    const prev = completions[i + 1]
                    const gapDays = prev
                      ? dayjs(evt.completed_at).diff(dayjs(prev.completed_at), 'day')
                      : null
                    return (
                      <div key={evt.id}>
                        <CompletionRow
                          evt={evt}
                          onDelete={() => handleDelete(evt.id)}
                          onEditNote={async (note) => {
                            await updateCompletionNote(evt.id, note)
                            setCompletions(prev => prev.map(c => c.id === evt.id ? { ...c, note } : c))
                          }}
                          userName={multiUserEnabled && evt.completed_by_user_sync_id
                            ? (users.find(u => u.sync_id === evt.completed_by_user_sync_id)?.name ?? null)
                            : null}
                        />
                        {gapDays !== null && gapDays > 0 && (
                          <GapMarker days={gapDays} target={chore.target_cadence_days} />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex-1 py-3 px-4 text-center min-w-0">
      <p className="text-lg font-bold text-slate-800 dark:text-slate-100 tabular-nums truncate">{value}</p>
      <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5 truncate">{label}</p>
    </div>
  )
}

function GapMarker({ days, target }: { days: number; target: number | null }) {
  const { t } = useTranslation()
  const overdue = target !== null && days > target
  return (
    <div className="flex items-center gap-2 py-1 pl-2">
      <div className={`w-px h-4 rounded-full ${overdue ? 'bg-red-300 dark:bg-red-800' : 'bg-slate-200 dark:bg-slate-700'}`} />
      <span className={`text-xs tabular-nums ${overdue ? 'text-red-400 dark:text-red-500' : 'text-slate-400 dark:text-slate-600'}`}>
        {t('logModal.daysLater', { count: days })}
      </span>
    </div>
  )
}

// ── Heatmap ───────────────────────────────────────────────────────────────────

type HeatDay = { date: string; count: number; isFuture: boolean }

function Heatmap({ weeks }: { weeks: HeatDay[][] }) {
  const { t } = useTranslation()
  const today = dayjs().format('YYYY-MM-DD')
  const months = getMonthLabels(weeks)
  // Rows are weekdays in the locale's own week order — Sunday-first in en,
  // Monday-first elsewhere — because that is what startOf('week') produces
  // below. Label every other row (Mon/Wed/Fri) wherever those land, rather
  // than assuming fixed row indices.
  const dayLabels = Array.from({ length: 7 }, (_, i) => {
    const { weekday, narrow } = weekdayAtOffset(i)
    return weekday === 1 || weekday === 3 || weekday === 5 ? narrow : ''
  })

  return (
    <div className="inline-flex flex-col gap-1 select-none">
      <div className="flex gap-[3px] mb-0.5 ml-5">
        {weeks.map((_w, wi) => (
          <div key={wi} className="w-[11px] text-[9px] text-slate-400 dark:text-slate-600 text-center leading-none">
            {months.get(wi) ?? ''}
          </div>
        ))}
      </div>
      <div className="flex gap-[3px]">
        <div className="flex flex-col gap-[3px] mr-1">
          {dayLabels.map((l, i) => (
            <div key={i} className="h-[11px] w-3 text-[9px] text-slate-400 dark:text-slate-600 text-right leading-[11px]">{l}</div>
          ))}
        </div>
        {weeks.map((week, wi) => (
          <div key={wi} className="flex flex-col gap-[3px]">
            {week.map((day, di) => (
              <div
                key={di}
                data-tooltip={day.isFuture ? undefined : formatDate(day.date)}
                data-tooltip-detail={day.isFuture ? undefined : completionsLabel(t, day.count)}
                className="w-[11px] h-[11px] rounded-[2px]"
                style={{ backgroundColor: cellColor(day, today) }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function cellColor(day: HeatDay, today: string): string {
  if (day.isFuture) return 'transparent'
  if (day.date === today && day.count === 0) return '#1e3a2f'
  if (day.count === 0) return '#2d3f55'
  if (day.count === 1) return '#16a34a'
  return '#4ade80'
}

function getMonthLabels(weeks: HeatDay[][]): Map<number, string> {
  const labels = new Map<number, string>()
  let last = -1
  weeks.forEach((week, wi) => {
    const m = dayjs(week[0].date).month()
    if (m !== last) { labels.set(wi, formatMonthShort(week[0].date)); last = m }
  })
  return labels
}

function buildHeatmap(completions: CompletionEvent[]): HeatDay[][] {
  const byDate = new Map<string, number>()
  for (const c of completions) {
    const d = dayjs(c.completed_at).format('YYYY-MM-DD')
    byDate.set(d, (byDate.get(d) ?? 0) + 1)
  }
  const today = dayjs()
  const start = today.subtract(51, 'week').startOf('week')
  const weeks: HeatDay[][] = []
  let cur = start
  for (let w = 0; w < 52; w++) {
    const week: HeatDay[] = []
    for (let d = 0; d < 7; d++) {
      const date = cur.format('YYYY-MM-DD')
      week.push({ date, count: byDate.get(date) ?? 0, isFuture: cur.isAfter(today) })
      cur = cur.add(1, 'day')
    }
    weeks.push(week)
  }
  return weeks
}

function computeStats(completions: CompletionEvent[]) {
  if (completions.length < 2) return { avgDays: null }
  const gaps = completions.slice(0, -1).map((c, i) =>
    dayjs(c.completed_at).diff(dayjs(completions[i + 1].completed_at), 'day')
  )
  const avg = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)
  // The unit is formatted by the caller through the locale ("21d", "21日",
  // "21T"); a literal "d" here showed in every language.
  return { avgDays: avg }
}
