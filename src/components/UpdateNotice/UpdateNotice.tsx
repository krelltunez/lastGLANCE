import { ArrowDownToLine, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { UpdateCard } from '@/hooks/useAppUpdates'

// A small card in the corner when a newer desktop version is waiting on the
// user (useAppUpdates). From the release notice (useUpdateNotice), Download
// opens the release page in the browser. From the in-app updater (an update
// on offer, ready to install, or installing), Details opens Settings at About,
// where the updater's section finishes it (docs/desktop-auto-update.md).
export function UpdateNotice({ card, onDismiss, onOpenUpdater }: {
  card: UpdateCard
  onDismiss: () => void
  onOpenUpdater: () => void
}) {
  const { t } = useTranslation()
  const text = card.source === 'release' || card.phase === 'available'
    ? t('update.available', { version: card.version })
    : t(card.phase === 'ready' ? 'update.ready' : 'update.installing', { version: card.version })
  const button = 'shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold bg-green-500 text-white hover:bg-green-400 transition-colors'
  return (
    <div
      role="status"
      data-update-card={card.source}
      className="fixed bottom-4 right-[calc(env(safe-area-inset-right)+1rem)] z-[70] max-w-xs flex items-center gap-3 pl-4 pr-2 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg"
    >
      <ArrowDownToLine size={16} className="text-green-500 dark:text-green-400 shrink-0" />
      <p className="text-sm text-slate-700 dark:text-slate-200 flex-1 min-w-0">{text}</p>
      {card.source === 'release'
        ? <button onClick={() => { window.open(card.url, '_blank'); onDismiss() }} className={button}>{t('update.download')}</button>
        : <button onClick={onOpenUpdater} className={button}>{t('update.details')}</button>}
      <button
        onClick={onDismiss}
        aria-label={t('update.dismiss')}
        className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
      >
        <X size={14} />
      </button>
    </div>
  )
}
