import { createContext, useContext, useState, useCallback, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Bell, Check, Loader } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export interface ToastOptions {
  title: string
  body?: string
  type?: 'default' | 'success' | 'warning'
  duration?: number
  // Identity of the chore an overdue toast is about, when there is one. Warning
  // toasts persist until acted on, but the fact they announce can go stale: a
  // completion made on another device (or in dayGLANCE) lands via sync/intents
  // AFTER the toast fired from the pre-sync local read. dismissWhere uses this
  // to retract a toast whose chore is no longer overdue.
  choreId?: number
  onAction?: () => Promise<void> | void
  onDetails?: () => void
  onSendToDayGlance?: () => Promise<boolean>
}

interface ToastItem extends ToastOptions {
  id: string
  // Set by dismissWhere; the card notices and runs its normal exit animation,
  // so a programmatic retraction looks the same as a user dismissal.
  exiting?: boolean
}

interface ToastContextValue {
  showToast: (opts: ToastOptions) => void
  // Retract every visible toast matching the predicate (with the exit
  // animation). Used by the overdue-toast reconciler in useNotifications.
  dismissWhere: (pred: (toast: ToastOptions) => boolean) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

// Provider + hook live together by design; the fast-refresh hint doesn't apply.
// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}

const MAX_TOASTS = 4

type SendState = 'idle' | 'saving' | 'done' | 'error'

function WarningActions({ onAction, onDetails, onSendToDayGlance, onExit }: {
  onAction?: () => Promise<void> | void
  onDetails?: () => void
  onSendToDayGlance?: () => Promise<boolean>
  onExit: () => void
}) {
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [sendState, setSendState] = useState<SendState>('idle')

  async function handleDone() {
    if (saving) return
    setSaving(true)
    try { await onAction?.() } finally { onExit() }
  }

  function handleDetails() {
    onDetails?.()
    onExit()
  }

  async function handleSendToDayGlance() {
    if (sendState !== 'idle') return
    setSendState('saving')
    try {
      const ok = await onSendToDayGlance!()
      setSendState(ok ? 'done' : 'error')
    } catch {
      setSendState('error')
    }
  }

  return (
    <div className="mt-2.5 flex items-center gap-3">
      {onSendToDayGlance && (
        <button
          onClick={handleSendToDayGlance}
          disabled={sendState === 'saving'}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50 ${
            sendState === 'done'
              ? 'text-green-500 dark:text-green-400 border-green-400/50'
              : sendState === 'error'
                ? 'text-red-500 dark:text-red-400 border-red-400/50'
                : 'text-blue-500 dark:text-blue-400 border-blue-400/50 hover:bg-blue-400/10'
          }`}
        >
          {sendState === 'saving' ? (
            <Loader size={11} className="animate-spin" />
          ) : sendState === 'done' ? (
            t('toast.sendDone')
          ) : sendState === 'error' ? (
            t('toast.sendError')
          ) : (
            t('toast.sendLabel')
          )}
        </button>
      )}
      <button
        onClick={handleDone}
        disabled={saving}
        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-amber-500 dark:text-amber-400 border border-amber-400/50 hover:bg-amber-400/10 disabled:opacity-50 transition-colors"
      >
        {saving ? <Loader size={11} className="animate-spin" /> : <Check size={11} strokeWidth={2.5} />}
        {t('toast.done')}
      </button>
      {onDetails && (
        <button
          onClick={handleDetails}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 dark:text-slate-500 border border-slate-300 dark:border-slate-600 hover:text-slate-600 dark:hover:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500 transition-colors"
        >
          {t('toast.details')}
        </button>
      )}
    </div>
  )
}

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: () => void }) {
  const { t } = useTranslation()
  const duration = toast.type === 'warning' ? null : (toast.duration ?? 4000)
  const [exiting, setExiting] = useState(false)

  const exit = useCallback(() => {
    setExiting(true)
    setTimeout(onDismiss, 250)
  }, [onDismiss])

  useEffect(() => {
    if (duration === null) return
    const timer = setTimeout(exit, duration)
    return () => clearTimeout(timer)
  }, [duration, exit])

  // Programmatic retraction (dismissWhere): animate out like a user dismissal.
  useEffect(() => {
    if (toast.exiting) exit()
  }, [toast.exiting, exit])

  const Icon = toast.type === 'success' ? Check : Bell
  const iconColor =
    toast.type === 'success' ? 'text-green-400' :
    toast.type === 'warning' ? 'text-amber-400' :
    'text-slate-400'

  return (
    <div
      data-toast
      className={`flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/80 w-72 max-w-full transition-all duration-200 ${
        exiting ? 'opacity-0 translate-x-3' : 'opacity-100 translate-x-0'
      }`}
    >
      <div className={`shrink-0 mt-0.5 ${iconColor}`}>
        <Icon size={15} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-slate-800 dark:text-slate-100 leading-snug truncate">
          {toast.title}
        </p>
        {toast.body && (
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{toast.body}</p>
        )}
        {toast.type === 'warning' && (
          <WarningActions onAction={toast.onAction} onDetails={toast.onDetails} onSendToDayGlance={toast.onSendToDayGlance} onExit={exit} />
        )}
      </div>
      <button
        onClick={exit}
        className="shrink-0 mt-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
        aria-label={t('toast.dismiss')}
      >
        <X size={13} />
      </button>
    </div>
  )
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const showToast = useCallback((opts: ToastOptions) => {
    setToasts(prev => {
      const next = [...prev, { ...opts, id: crypto.randomUUID() }]
      return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next
    })
  }, [])

  // Mark matches as exiting rather than removing them, so each card runs its
  // exit animation and then removes itself through the normal dismiss path.
  const dismissWhere = useCallback((pred: (toast: ToastOptions) => boolean) => {
    setToasts(prev => prev.map(t => (pred(t) && !t.exiting ? { ...t, exiting: true } : t)))
  }, [])

  function dismiss(id: string) {
    setToasts(prev => prev.filter(t => t.id !== id))
  }

  return (
    <ToastContext.Provider value={{ showToast, dismissWhere }}>
      {children}
      {createPortal(
        // Bottom-anchored to the LEFT of the FAB column (fixed bottom-6
        // right-6, w-16 — see Ribbon.tsx): right-28 = the FABs' 24px inset +
        // 64px width + a 24px gap, so stacked toasts rise beside the buttons
        // instead of covering them (they sit at z-[60], above the FABs' z-40,
        // so overlap means blocked taps). max-w guards the 288px card on
        // narrow phones: never wider than the viewport minus the FAB column
        // and a matching left inset.
        // On a short viewport the FABs are one row along the bottom, so toasts
        // sit above it, and only the newest shows: four stacked cards are
        // taller than the screen. The ones under it wait their turn.
        <div className="fixed z-[60] flex flex-col gap-2 items-end bottom-6 right-[calc(env(safe-area-inset-right)+7rem)] max-w-[calc(100vw-env(safe-area-inset-left)-env(safe-area-inset-right)-136px)] short:right-[calc(env(safe-area-inset-right)+1rem)] short:max-w-[calc(100vw-env(safe-area-inset-left)-env(safe-area-inset-right)-2rem)] short:bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] short:[&>*:not(:last-child)]:hidden">
          {toasts.map(toast => (
            <ToastCard key={toast.id} toast={toast} onDismiss={() => dismiss(toast.id)} />
          ))}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}
