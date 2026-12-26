import { useState } from 'react'
import { Check, Pencil, Trash2, GripVertical, Bell, Leaf, FileText, Pin } from 'lucide-react'
import type { ChoreWithLastCompletion } from '@/types'
import { getFillRatio, getCadenceColor, formatElapsed, formatNextDue } from '@/utils/cadence'
import { logCompletion } from '@/db/queries'
import { getMeUserSyncId } from '@/multiuser/settings'
import { ICON_REGISTRY } from '@/icons/registry'
import { useIntents } from '@/intents/IntentsContext'
import { emitCreateIntent } from '@/intents/emitter'
import { useUsersContext } from '@/multiuser/UsersContext'
import { Trans, useTranslation } from 'react-i18next'

interface Props {
  chore: ChoreWithLastCompletion
  // Set when the row is drawn in Pinned rather than its own category: names
  // the category it lives in, in place of the pin marker.
  categoryName?: string
  editMode: boolean
  onTap: (chore: ChoreWithLastCompletion) => void
  onEdit: () => void
  onDelete: () => void
  onRefresh: () => void
  onDragHandlePointerDown?: (e: React.PointerEvent) => void
  isDragging?: boolean
}

type LogState = 'idle' | 'saving' | 'done'
type SendState = 'idle' | 'saving' | 'done' | 'error'

export function ChoreRow({ chore, categoryName, editMode, onTap, onEdit, onDelete, onRefresh, onDragHandlePointerDown, isDragging }: Props) {
  const { t } = useTranslation()
  const { users, multiUserEnabled } = useUsersContext()
  const [logState, setLogState] = useState<LogState>('idle')
  const [sendState, setSendState] = useState<SendState>('idle')
  const { isConfigured } = useIntents()

  const hasCadence = chore.target_cadence_days !== null
  const ratio = hasCadence && chore.elapsed_days !== null
    ? getFillRatio(chore.elapsed_days, chore.target_cadence_days!)
    : null
  const fillColor = ratio !== null ? getCadenceColor(ratio) : '#64748b'
  const fillWidth = ratio !== null ? `${Math.min(ratio * 100, 100)}%` : '0%'
  const elapsedText = formatElapsed(t, chore.elapsed_days, chore.last_completed_at)
  const nextDue = formatNextDue(t, chore.target_cadence_days, chore.elapsed_days, chore.last_completed_at)

  const ChoreIcon = chore.icon ? ICON_REGISTRY[chore.icon] : null
  // In Pinned the subtitle also carries the category name, so it wraps on some
  // tiles and not others. There the name stays on one line, the subtitle is
  // capped at two, and the tile fills its grid cell; the grid makes every row
  // as tall as its tallest tile, so all tiles match (see PinnedSection).
  const uniform = categoryName !== undefined

  async function handleSendToDayGlance(e: React.MouseEvent) {
    e.stopPropagation()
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

  async function handleQuickLog(e: React.MouseEvent) {
    e.stopPropagation()
    if (logState !== 'idle') return
    setLogState('saving')
    try {
      await logCompletion(chore.id, { completedByUserSyncId: getMeUserSyncId() })
      setLogState('done')
      onRefresh()
      setTimeout(() => setLogState('idle'), 1500)
    } catch {
      setLogState('idle')
    }
  }

  if (editMode) {
    return (
      <div
        className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/40 transition-opacity"
        style={{ opacity: isDragging ? 0.4 : 1 }}
      >
        <div
          className="shrink-0 cursor-grab active:cursor-grabbing text-slate-300 dark:text-slate-600 hover:text-slate-400 dark:hover:text-slate-500 -ml-1"
          style={{ touchAction: 'none' }}
          onPointerDown={onDragHandlePointerDown}
        >
          <GripVertical size={14} />
        </div>
        {ChoreIcon && (
          <ChoreIcon size={14} className="text-slate-400 dark:text-slate-500 shrink-0" />
        )}
        <span className="text-sm text-slate-700 dark:text-slate-300 truncate flex-1 min-w-0">{chore.name}</span>
        {chore.target_cadence_days != null && (
          <span className="text-xs text-slate-400 dark:text-slate-600 shrink-0">
            {t('choreRow.everyNDays', { n: chore.target_cadence_days })}
          </span>
        )}
        {chore.seasonal_start && (
          <span data-tooltip={t('choreRow.seasonalRange', { start: chore.seasonal_start, end: chore.seasonal_end })}>
            <Leaf size={11} className="text-green-400/60" />
          </span>
        )}
        <button
          onClick={onEdit}
          className="p-1.5 rounded-lg text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
          aria-label={t('choreRow.editAriaLabel', { name: chore.name })}
        >
          <Pencil size={13} />
        </button>
        <button
          onClick={onDelete}
          className="p-1.5 rounded-lg text-slate-400 dark:text-slate-500 hover:text-red-500 dark:hover:text-red-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
          aria-label={t('choreRow.deleteAriaLabel', { name: chore.name })}
        >
          <Trash2 size={13} />
        </button>
      </div>
    )
  }

  return (
    <div
      data-chore-row
      onClick={() => onTap(chore)}
      className={`${uniform ? 'h-full ' : ''}relative overflow-hidden rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/40 cursor-pointer group transition-colors hover:border-slate-300 dark:hover:border-slate-600/60`}
      role="button"
      aria-label={t('choreRow.choreLabel', { name: chore.name, elapsed: elapsedText })}
    >
      {/* Left accent stripe */}
      <div
        className="absolute inset-y-0 left-0 w-1 rounded-l-xl"
        style={{ backgroundColor: fillColor, opacity: ratio !== null ? 0.9 : 0.3 }}
      />

      {/* Background fill */}
      <div
        className="absolute inset-y-0 left-0 transition-all duration-700 ease-out"
        style={{ width: fillWidth, backgroundColor: fillColor, opacity: 0.1 }}
      />

      {/* Content */}
      <div className={`${uniform ? 'h-full ' : ''}relative flex items-center gap-3 pl-5 pr-4 py-3.5`}>
        {ChoreIcon && (
          <ChoreIcon
            size={22}
            className="shrink-0"
            style={{ color: ratio !== null ? fillColor : '#94a3b8', opacity: ratio !== null ? 1 : 0.6 }}
          />
        )}

        <div className="flex-1 min-w-0">
          <p className={`text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-slate-900 dark:group-hover:text-white transition-colors leading-snug flex items-center gap-1.5 ${uniform ? 'flex-nowrap' : 'flex-wrap'}`}>
            <span className="truncate min-w-0">{chore.name}</span>
            {chore.pinned && categoryName === undefined && (
              <span className="shrink-0 inline-flex" data-tooltip={t('choreRow.pinned')}>
                <Pin size={10} className="text-slate-400 dark:text-slate-500 opacity-50" />
              </span>
            )}
            {chore.notify_when_overdue && <Bell size={10} className="shrink-0 text-slate-400 dark:text-slate-500 opacity-50" />}
            {/* Details live behind a tap on the row, so the marker is what says
                there is anything to find; hovering reads it without the trip. */}
            {chore.details && (
              <span className="shrink-0 inline-flex" data-tooltip={chore.details}>
                <FileText size={10} className="text-slate-400 dark:text-slate-500 opacity-50" />
              </span>
            )}
            {multiUserEnabled && chore.assigned_user_sync_ids.length > 0 && chore.assigned_user_sync_ids.map(sid => {
              const u = users.find(u => u.sync_id === sid)
              return u ? (
                <span key={sid} className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-slate-200 dark:bg-slate-600 text-[9px] font-bold text-slate-500 dark:text-slate-300 shrink-0" data-tooltip={u.name}>
                  {u.name.charAt(0).toUpperCase()}
                </span>
              ) : null
            })}
          </p>
          <p className={`text-xs text-slate-400 dark:text-slate-500 tabular-nums mt-0.5${uniform ? ' line-clamp-2' : ''}`}>
            {categoryName !== undefined && (
              <span className="text-slate-500 dark:text-slate-400">{categoryName} · </span>
            )}
            {nextDue ? (
              <Trans i18nKey="nextDue.combined" values={{ elapsed: elapsedText, due: nextDue }} components={{ 1: <span className="italic" /> }} />
            ) : (
              elapsedText
            )}
          </p>
        </div>

        {/* Send to dayGLANCE button */}
        {isConfigured && hasCadence && ratio !== null && ratio >= 1 && (
          <button
            onClick={handleSendToDayGlance}
            disabled={sendState === 'saving'}
            aria-label={t('choreRow.sendAriaLabel', { name: chore.name })}
            className={`
              shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium
              transition-all duration-200 border
              ${sendState === 'done'
                ? 'bg-green-500/20 border-green-500/40 text-green-500 dark:text-green-400'
                : sendState === 'error'
                  ? 'bg-red-500/20 border-red-500/40 text-red-500 dark:text-red-400'
                  : 'text-blue-500 dark:text-blue-400 border-blue-400/50 hover:bg-blue-400/10'}
            `}
          >
            {sendState === 'done' ? t('choreRow.sendDone') : sendState === 'error' ? t('choreRow.sendError') : t('choreRow.sendLabel')}
          </button>
        )}

        {/* Quick-log button */}
        <button
          onClick={handleQuickLog}
          disabled={logState === 'saving'}
          aria-label={t('choreRow.quickLogAriaLabel', { name: chore.name })}
          className={`
            shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium
            transition-all duration-200 border
            ${logState === 'done'
              ? 'bg-green-500/20 border-green-500/40 text-green-500 dark:text-green-400'
              : 'bg-slate-100 dark:bg-slate-700/60 border-slate-200 dark:border-slate-600/40 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-500/60'}
          `}
        >
          <Check size={12} strokeWidth={2.5} />
          <span>{logState === 'done' ? t('choreRow.logDone') : logState === 'saving' ? t('choreRow.logSaving') : t('choreRow.logIdle')}</span>
        </button>
      </div>
    </div>
  )
}
