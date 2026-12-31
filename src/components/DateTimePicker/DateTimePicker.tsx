import { useState, useMemo } from 'react'
import { ChevronLeft, ChevronRight, Clock, CalendarDays } from 'lucide-react'
import dayjs from 'dayjs'
import { formatDate, formatMonthYear, formatTime, weekdayMinLabels } from '@/utils/datetime'
import { ClockTimePicker } from '@/components/ClockTimePicker/ClockTimePicker'
import { useTranslation } from 'react-i18next'

interface Props {
  date: string
  time: string
  onDateChange: (d: string) => void
  onTimeChange: (t: string) => void
  // The last day that can be picked: today when left out, none when null.
  maxDate?: string | null
  minDate?: string
  defaultOpen?: boolean
  // What a date with no time means here, when it is not noon.
  noTimeHint?: string
}

type DayCell = {
  date: string
  day: number
  currentMonth: boolean
  isToday: boolean
  isDisabled: boolean
}

export function DateTimePicker({ date, time, onDateChange, onTimeChange, maxDate, minDate, defaultOpen = false, noTimeHint }: Props) {
  const { t } = useTranslation()
  // Column headers must follow the same week order startOf('week') uses when
  // building the grid below — Sunday-first in en, Monday-first elsewhere.
  const dayLabels = weekdayMinLabels()
  const today = dayjs().format('YYYY-MM-DD')
  const limit = maxDate === undefined ? today : maxDate
  const [open, setOpen] = useState(defaultOpen)
  const [timeOpen, setTimeOpen] = useState(false)
  const [viewDate, setViewDate] = useState(() => date ? dayjs(date) : dayjs())

  const cells = useMemo<DayCell[]>(() => {
    const startOfGrid = viewDate.startOf('month').startOf('week')
    const result: DayCell[] = []
    for (let i = 0; i < 42; i++) {
      const d = startOfGrid.add(i, 'day')
      const ds = d.format('YYYY-MM-DD')
      result.push({
        date: ds,
        day: d.date(),
        currentMonth: d.month() === viewDate.month(),
        isToday: ds === today,
        isDisabled: (limit !== null && ds > limit) || (minDate !== undefined && ds < minDate),
      })
    }
    const needsSixthRow = result.slice(35).some(c => c.currentMonth)
    return needsSixthRow ? result : result.slice(0, 35)
  }, [viewDate, today, limit, minDate])

  function select(cell: DayCell) {
    if (cell.isDisabled) return
    onDateChange(cell.date)
    setViewDate(dayjs(cell.date))
  }

  function clear() {
    onDateChange('')
    onTimeChange('')
    setOpen(false)
  }

  const displayLabel = date
    ? `${formatDate(date)}${time ? ` · ${formatTime(`${date}T${time}`)}` : ''}`
    : null

  return (
    <div className="space-y-1.5">
      {/* Trigger */}
      <button
        type="button"
        data-date-trigger
        onClick={() => setOpen(o => !o)}
        className={`
          w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm border transition-colors text-left
          ${open
            ? 'bg-slate-100 dark:bg-slate-700 border-green-400/40 text-slate-800 dark:text-slate-100'
            : date
              ? 'bg-slate-100 dark:bg-slate-700 border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-500'
              : 'bg-slate-100 dark:bg-slate-700 border-slate-200 dark:border-slate-600 text-slate-400 dark:text-slate-500 hover:border-slate-300 dark:hover:border-slate-500'}
        `}
      >
        <CalendarDays size={14} className={date ? 'text-green-400' : 'text-slate-400 dark:text-slate-500'} />
        <span className="flex-1">{displayLabel ?? t('dateTimePicker.setDate')}</span>
        {date && (
          <span
            role="button"
            onClick={e => { e.stopPropagation(); clear() }}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors text-xs px-1"
          >
            ✕
          </span>
        )}
      </button>

      {/* Calendar */}
      {open && (
        <div className="bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700/60 overflow-hidden">
          {/* Month nav */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800">
            <button
              onClick={() => setViewDate(v => v.subtract(1, 'month'))}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              {formatMonthYear(viewDate)}
            </span>
            <button
              onClick={() => setViewDate(v => v.add(1, 'month'))}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          {/* Day header */}
          <div className="grid grid-cols-7 px-3 pt-3 pb-1">
            {dayLabels.map(l => (
              <div key={l} className="text-center text-xs font-medium text-slate-400 dark:text-slate-600">{l}</div>
            ))}
          </div>

          {/* Day grid */}
          <div className="grid grid-cols-7 px-3 pb-3 gap-y-0.5">
            {cells.map((cell, i) => {
              const isSelected = cell.date === date
              return (
                <button
                  key={i}
                  onClick={() => select(cell)}
                  disabled={cell.isDisabled}
                  className={`
                    relative flex items-center justify-center h-8 rounded-lg text-sm transition-colors
                    ${cell.isDisabled
                      ? 'text-slate-300 dark:text-slate-800 cursor-not-allowed'
                      : isSelected
                        ? 'bg-green-400/20 text-green-500 dark:text-green-400 font-semibold ring-1 ring-inset ring-green-400/50'
                        : cell.currentMonth
                          ? 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          : 'text-slate-400 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800'}
                  `}
                >
                  {cell.day}
                  {cell.isToday && !isSelected && (
                    <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-green-400/60" />
                  )}
                </button>
              )
            })}
          </div>

          {/* Time row */}
          <div className="flex items-center gap-3 px-4 py-3 border-t border-slate-100 dark:border-slate-800">
            <Clock size={13} className="text-slate-400 dark:text-slate-500 shrink-0" />
            <span className="text-xs text-slate-400 dark:text-slate-500">{t('dateTimePicker.time')}</span>
            <button
              type="button"
              data-time-trigger
              onClick={() => setTimeOpen(true)}
              disabled={!date}
              className="flex-1 text-sm text-slate-700 dark:text-slate-200 text-right focus:outline-none disabled:text-slate-300 dark:disabled:text-slate-700 disabled:cursor-not-allowed"
            >
              {time ? formatTime(`${date}T${time}`) : '--:--'}
            </button>
            {time && (
              <button
                onClick={() => onTimeChange('')}
                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors shrink-0"
              >
                {t('dateTimePicker.clearTime')}
              </button>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-100 dark:border-slate-800">
            <button
              onClick={clear}
              className="text-xs text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
            >
              {t('dateTimePicker.clear')}
            </button>
            <button
              data-date-today
              onClick={() => { onDateChange(today); setViewDate(dayjs()); onTimeChange('') }}
              className="text-xs text-green-500 dark:text-green-400 hover:text-green-400 dark:hover:text-green-300 transition-colors font-medium"
            >
              {t('dateTimePicker.today')}
            </button>
          </div>
        </div>
      )}

      {date && !time && open && (
        <p className="text-xs text-slate-400 dark:text-slate-600">{noTimeHint ?? t('dateTimePicker.noTimeHint')}</p>
      )}

      {timeOpen && (
        <ClockTimePicker
          value={time || '12:00'}
          onChange={onTimeChange}
          onClose={() => setTimeOpen(false)}
        />
      )}
    </div>
  )
}
