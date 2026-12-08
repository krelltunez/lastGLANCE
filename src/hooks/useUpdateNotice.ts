import { useCallback, useEffect, useState } from 'react'
import { desktopBridge } from '@/native/desktop'

// The desktop app's "update available" notice (docs/desktop-app.md, section
// 11): asks main every 6 hours and on return to the app; main answers with a
// newer release that has a download for this OS, or null. Dismissing hides
// that version for good; a newer one shows again. Off the desktop, and on the
// Mac App Store build, there is never anything to show.
//
// Since the in-app updater (docs/desktop-auto-update.md) this is its fallback,
// and useAppUpdates.ts decides when it runs (`active`): in a build that does
// not update itself, and beside the updater while the updater's feed is not
// answering, so a broken feed costs the in-app install and not the news that a
// version exists.

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
const FIRST_CHECK_MS = 15 * 1000
const DISMISSED_KEY = 'lg_update_dismissed'

export interface UpdateNotice {
  version: string
  url: string
}

/** The version the user dismissed, from the notice or the updater; both share it. */
export function dismissedVersion(): string | null {
  try { return localStorage.getItem(DISMISSED_KEY) } catch { return null }
}

/** Remember (or, with null, forget) a dismissed version. */
export function setDismissedVersion(version: string | null): void {
  try {
    if (version) localStorage.setItem(DISMISSED_KEY, version)
    else localStorage.removeItem(DISMISSED_KEY)
  } catch { /* this session only */ }
}

export function useUpdateNotice(active = true): { update: UpdateNotice | null; dismiss: () => void } {
  const [update, setUpdate] = useState<UpdateNotice | null>(null)

  useEffect(() => {
    const desktop = desktopBridge()
    if (!active || !desktop || desktop.info.isMAS) { setUpdate(null); return }
    let live = true
    const check = () => {
      desktop.shell.latestRelease().then((r) => {
        if (!live) return
        setUpdate(r && r.version !== dismissedVersion() ? r : null)
      }).catch(() => {})
    }
    const first = setTimeout(check, FIRST_CHECK_MS)
    const every = setInterval(check, CHECK_EVERY_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      clearTimeout(first)
      clearInterval(every)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [active])

  const dismiss = useCallback(() => {
    setUpdate((u) => {
      if (u) setDismissedVersion(u.version)
      return null
    })
  }, [])

  return { update, dismiss }
}
