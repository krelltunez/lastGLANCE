import { useTranslation } from 'react-i18next'
import { Download, ExternalLink, RefreshCw, X } from 'lucide-react'
import type { AppUpdates } from '@/hooks/useAppUpdates'
import { Field, Segmented } from '@/components/SettingsPanel/controls'
import { formatDateTime } from '@/utils/datetime'
import { updateSectionView } from './updateSectionView'

// Settings → About, in the desktop builds that update themselves (Windows,
// macOS, the Linux AppImage and .deb; docs/desktop-auto-update.md): what the
// updater is doing, the button that finishes it, a manual check, and whether
// new versions download on their own. The main process owns all of it
// (electron/appUpdater.ts); this shows the snapshot useAppUpdates mirrors and
// sends the user's four requests.

const primaryButton = 'shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold bg-green-500 text-white hover:bg-green-400 disabled:opacity-50 transition-colors flex items-center gap-1.5'
const secondaryButton = 'shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-600 disabled:opacity-50 transition-colors flex items-center gap-1.5'
const noticeTitle = 'text-sm font-medium text-slate-700 dark:text-slate-200'
const noticeHint = 'mt-1 text-xs text-slate-500 dark:text-slate-400'
const errorLine = 'mt-1 text-[11px] font-mono break-words text-slate-400 dark:text-slate-500'

export function DesktopUpdateSection({ updates }: { updates: AppUpdates }) {
  const { t } = useTranslation()
  const snapshot = updates.snapshot
  if (updates.supported !== true || !snapshot) return null

  const view = updateSectionView(snapshot, updates.dismissedVersion)
  const { version, percent } = snapshot
  // A .deb: the system installs it and asks for a password, so it goes in
  // when the user restarts to update and never on quit.
  const viaPackageManager = snapshot.installsOnQuit === false

  // A check the user asks for shows what it finds, a dismissed version included.
  const checkNow = () => {
    updates.undismiss()
    updates.check()
  }
  const retry = () => (version ? updates.download() : checkNow())

  const releaseLink = (
    <a
      href={snapshot.releaseUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="text-xs font-medium text-green-600 dark:text-green-400 hover:underline flex items-center gap-1"
    >
      <ExternalLink size={12} />
      {t('settings.updateReleaseNotes')}
    </a>
  )

  // In the app's language and with the user's clock (src/utils/datetime.ts).
  const checkedAt = snapshot.checkedAt ? formatDateTime(snapshot.checkedAt) : null
  const statusText = view.status && {
    checking: t('settings.updateChecking'),
    current: t('settings.updateUpToDate'),
    installsOnQuit: t('settings.updateInstallsOnQuit', { version }),
    ready: t('settings.updateReady', { version }),
    available: t('settings.updateAvailable', { version }),
  }[view.status]

  const onOff = [
    { value: 'on' as const, label: t('settings.on') },
    { value: 'off' as const, label: t('settings.off') },
  ]

  return (
    <div className="space-y-4" data-desktop-update={snapshot.phase}>
      <Field label={t('settings.updates')}>
        <div className="space-y-3">
          {view.notice && (
            <div data-desktop-update-notice={view.notice} className="p-3 rounded-lg border border-green-400/30 bg-green-400/10">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  {view.notice === 'available' && (
                    <>
                      <div className={noticeTitle}>{t('settings.updateAvailable', { version })}</div>
                      <div className={noticeHint}>{t('settings.updateCurrentVersion', { version: snapshot.currentVersion })}</div>
                      <div className="flex items-center gap-3 mt-2 flex-wrap">
                        <button type="button" data-desktop-update-download onClick={() => updates.download()} className={primaryButton}>
                          <Download size={14} />
                          {t('settings.updateDownload')}
                        </button>
                        {releaseLink}
                      </div>
                    </>
                  )}
                  {view.notice === 'downloading' && (
                    <>
                      <div className={noticeTitle} aria-live="polite">
                        {t('settings.updateDownloading', { version, percent: percent ?? 0 })}
                      </div>
                      <div
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent ?? 0}
                        className="mt-2 h-1.5 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700"
                      >
                        <div className="h-full bg-green-500 transition-[width] duration-300" style={{ width: `${percent ?? 0}%` }} />
                      </div>
                    </>
                  )}
                  {view.notice === 'ready' && (
                    <>
                      <div className={noticeTitle}>{t('settings.updateReady', { version })}</div>
                      <div className={noticeHint}>{t(viaPackageManager ? 'settings.updateReadyHintPackage' : 'settings.updateReadyHint')}</div>
                      {snapshot.error && (
                        <>
                          <div className={noticeHint} data-desktop-update-install-failed>{t(viaPackageManager ? 'settings.updateInstallFailed' : 'settings.updateInstallFailedRestart')}</div>
                          <div className={errorLine} data-desktop-update-error>{snapshot.error}</div>
                        </>
                      )}
                      <div className="flex items-center gap-3 mt-2 flex-wrap">
                        <button type="button" data-desktop-update-restart onClick={() => updates.install()} className={primaryButton}>
                          <RefreshCw size={14} />
                          {t('settings.updateRestart')}
                        </button>
                        {releaseLink}
                      </div>
                    </>
                  )}
                  {view.notice === 'installing' && (
                    <>
                      <div className={noticeTitle} aria-live="polite">{t('settings.updateInstalling', { version })}</div>
                      <div className={noticeHint}>{t(viaPackageManager ? 'settings.updateInstallingHint' : 'settings.updateInstallingHintRestart')}</div>
                    </>
                  )}
                  {view.notice === 'error' && (
                    <>
                      <div className={noticeTitle}>{t('settings.updateFailed')}</div>
                      <div className={noticeHint}>{t('settings.updateFailedHint')}</div>
                      {snapshot.error && <div className={errorLine} data-desktop-update-error>{snapshot.error}</div>}
                      <div className="flex items-center gap-3 mt-2 flex-wrap">
                        <button type="button" data-desktop-update-retry onClick={retry} className={primaryButton}>
                          <RefreshCw size={14} />
                          {t('settings.updateRetry')}
                        </button>
                        {releaseLink}
                      </div>
                    </>
                  )}
                </div>
                {view.dismissible && version && (
                  <button
                    type="button"
                    data-desktop-update-dismiss
                    onClick={() => updates.dismiss(version)}
                    className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                    title={t('update.dismiss')}
                    aria-label={t('update.dismiss')}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 flex-wrap">
            <button type="button" data-desktop-update-check onClick={checkNow} disabled={view.busy} className={secondaryButton}>
              <RefreshCw size={14} className={view.status === 'checking' ? 'animate-spin' : ''} />
              {t('settings.updateCheck')}
            </button>
            <div className="text-xs text-slate-400 dark:text-slate-500 min-w-0" data-desktop-update-status={view.status || ''} aria-live="polite">
              {statusText && <div>{statusText}</div>}
              {checkedAt && view.status !== 'checking' && <div>{t('settings.updateLastChecked', { time: checkedAt })}</div>}
            </div>
          </div>
        </div>
      </Field>
      <Field label={t('settings.updateAutoDownload')}>
        <Segmented<'on' | 'off'>
          label={t('settings.updateAutoDownload')}
          value={snapshot.autoDownload ? 'on' : 'off'}
          onChange={(v) => updates.setAutoDownload(v === 'on')}
          options={onOff}
        />
        <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
          {t(viaPackageManager ? 'settings.updateAutoDownloadHintPackage' : 'settings.updateAutoDownloadHint')}
        </p>
      </Field>
    </div>
  )
}
