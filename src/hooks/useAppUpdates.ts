import { useCallback, useEffect, useRef, useState } from 'react'
import { desktopBridge, type DesktopBridge, type DesktopUpdater, type DesktopUpdateSnapshot } from '@/native/desktop'
import { dismissedVersion as readDismissedVersion, setDismissedVersion, useUpdateNotice, type UpdateNotice } from './useUpdateNotice'

// How the app learns that a newer version exists, and, in the desktop builds
// that can, how it installs it (docs/desktop-auto-update.md).
//
// Two paths:
//
//  - The in-app updater (direct-download desktop builds: Windows, macOS, the
//    Linux AppImage and .deb). The main process owns it
//    (electron/appUpdater.ts); this hook mirrors its snapshot and exposes the
//    four things the page can ask for.
//  - The release notice the desktop app has always had (useUpdateNotice.ts):
//    a look at the latest GitHub release every six hours, shown as a card
//    with a link to it. It runs where there is no updater.
//
// The notice is also the updater's fallback: while the updater's last check
// got no answer from its feed (offline, or a release published without its
// update files), the notice runs as well, so a broken feed costs the in-app
// install and not the news that a version exists.
//
// Neither runs in the Mac App Store build (the store delivers its updates and
// allows no other mechanism, nor a link to another download), and the tray
// popup does not mount this hook. Either way the result is `card`, the corner
// card's content; `source` says which path it came from.

export type UpdateCard =
  | { source: 'updater'; version: string; phase: 'available' | 'ready' | 'installing' }
  | { source: 'release'; version: string; url: string }

/** Whether this window could have an updater behind it. The main process has the final say. */
export function desktopUpdaterPossible(bridge: DesktopBridge | null = desktopBridge()): boolean {
  return !__MAS_BUILD__ && !!bridge && bridge.info.isMAS !== true && typeof bridge.updater?.get === 'function'
}

export function isUpdateSnapshot(value: unknown): value is DesktopUpdateSnapshot {
  return !!value && typeof value === 'object' && typeof (value as { supported?: unknown }).supported === 'boolean'
}

/**
 * What the corner card shows for an updater snapshot: a version that is
 * waiting on the user (to download it, or to restart) and that they have not
 * dismissed. A download in progress asks nothing of them, so it shows nothing;
 * an install in progress is theirs (a .deb's is waiting on their password).
 */
export function updateCardFromSnapshot(snapshot: DesktopUpdateSnapshot | null, dismissed: string | null): UpdateCard | null {
  if (!snapshot?.supported) return null
  const { phase, version } = snapshot
  if (phase !== 'available' && phase !== 'ready' && phase !== 'installing') return null
  if (!version || version === dismissed) return null
  return { source: 'updater', version, phase }
}

/**
 * Whether the release notice runs: always where there is no updater, and
 * beside the updater while its feed is not answering. Not before the main
 * process has said which this build is.
 */
export function releaseNoticeActive(supported: boolean | null, snapshot: DesktopUpdateSnapshot | null): boolean {
  if (supported === false) return true
  return supported === true && snapshot?.checkFailed === true
}

/** One answer for the card: what the updater has waiting, else the notice. */
export function chooseUpdateCard(
  supported: boolean | null,
  snapshot: DesktopUpdateSnapshot | null,
  notice: UpdateNotice | null,
  dismissed: string | null,
): UpdateCard | null {
  // Until the main process has answered, nothing is known either way.
  if (supported === null) return null
  const fromUpdater = supported ? updateCardFromSnapshot(snapshot, dismissed) : null
  const fromNotice: UpdateCard | null = notice && notice.version !== dismissed ? { source: 'release', version: notice.version, url: notice.url } : null
  return fromUpdater ?? fromNotice
}

export interface UpdaterMirrorState {
  /** Whether this build updates itself: null until the main process answers. */
  supported: boolean | null
  snapshot: DesktopUpdateSnapshot | null
}

export interface UpdaterMirror {
  stop(): void
  check(): Promise<unknown>
  download(): Promise<unknown>
  install(): Promise<unknown>
  setAutoDownload(value: boolean): Promise<unknown>
}

/**
 * The page's copy of the main process's updater: subscribes before asking, so
 * a change between the two is not lost, and takes each answer the main process
 * gives. No React here, so it is tested without a DOM.
 */
export function createUpdaterMirror(api: DesktopUpdater, onChange: (state: UpdaterMirrorState) => void): UpdaterMirror {
  let live = true
  let state: UpdaterMirrorState = { supported: null, snapshot: null }
  const set = (next: UpdaterMirrorState) => {
    if (!live) return
    state = next
    onChange(state)
  }
  const accept = (value: unknown) => {
    if (isUpdateSnapshot(value)) set({ supported: value.supported, snapshot: value })
  }
  const unsubscribe = api.onState?.(accept)
  api.get()
    .then((value) => {
      if (isUpdateSnapshot(value)) accept(value)
      else set({ ...state, supported: false })
    })
    // No listener behind the channel: this build has no updater.
    .catch(() => set({ ...state, supported: false }))

  const call = (request: () => Promise<unknown>): Promise<unknown> =>
    request()
      .then((value) => {
        if (isUpdateSnapshot(value)) set({ ...state, snapshot: value })
        return value
      })
      .catch(() => null)

  return {
    stop() { live = false; unsubscribe?.() },
    check: () => call(() => api.check()),
    download: () => call(() => api.download()),
    install: () => call(() => api.install()),
    setAutoDownload(value: boolean) {
      if (state.snapshot) set({ ...state, snapshot: { ...state.snapshot, autoDownload: value } })
      return call(() => api.setAutoDownload(value))
    },
  }
}

export interface AppUpdates extends UpdaterMirrorState {
  check(): void
  download(): void
  install(): void
  setAutoDownload(value: boolean): void
  /** The version the user dismissed (the card, or the notice in Settings). */
  dismissedVersion: string | null
  dismiss(version: string): void
  /** A check the user asks for shows what it finds, a dismissed version included. */
  undismiss(): void
  /** The corner card's content, or null. */
  card: UpdateCard | null
}

export function useAppUpdates(): AppUpdates {
  const possible = desktopUpdaterPossible()
  const [mirrored, setMirrored] = useState<UpdaterMirrorState>({ supported: possible ? null : false, snapshot: null })
  const mirror = useRef<UpdaterMirror | null>(null)

  useEffect(() => {
    if (!possible) return
    const api = desktopBridge()!.updater
    const m = createUpdaterMirror(api, setMirrored)
    mirror.current = m
    return () => { m.stop(); if (mirror.current === m) mirror.current = null }
  }, [possible])

  const [dismissed, setDismissed] = useState<string | null>(readDismissedVersion)
  const dismiss = useCallback((version: string) => {
    setDismissedVersion(version)
    setDismissed(version)
  }, [])
  const undismiss = useCallback(() => {
    setDismissedVersion(null)
    setDismissed(null)
  }, [])

  // The release notice, where there is no updater or its feed is not answering.
  const notice = useUpdateNotice(releaseNoticeActive(mirrored.supported, mirrored.snapshot))

  const card = chooseUpdateCard(mirrored.supported, mirrored.snapshot, notice.update, dismissed)

  const check = useCallback(() => { void mirror.current?.check() }, [])
  const download = useCallback(() => { void mirror.current?.download() }, [])
  const install = useCallback(() => { void mirror.current?.install() }, [])
  const setAutoDownload = useCallback((value: boolean) => { void mirror.current?.setAutoDownload(value) }, [])

  return {
    ...mirrored, check, download, install, setAutoDownload,
    dismissedVersion: dismissed, dismiss, undismiss, card,
  }
}
