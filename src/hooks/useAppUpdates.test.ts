import { describe, expect, it, vi } from 'vitest'
import type { DesktopBridge, DesktopUpdater, DesktopUpdateSnapshot } from '@/native/desktop'
import {
  chooseUpdateCard, createUpdaterMirror, desktopUpdaterPossible, releaseNoticeActive, updateCardFromSnapshot,
  type UpdaterMirrorState,
} from './useAppUpdates'

// One of two paths tells the desktop app about a newer version
// (docs/desktop-auto-update.md): the in-app updater where the build has one,
// the release notice elsewhere and while the updater's feed is not answering,
// and neither in the Mac App Store build. After dayGLANCE's
// useAppUpdates.test.jsx; this repository renders no hooks under test, so the
// hook's parts are tested here and the hook only wires them.

const snapshot = (over: Partial<DesktopUpdateSnapshot> = {}): DesktopUpdateSnapshot => ({
  supported: true, installsOnQuit: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null,
  checkFailed: false, autoDownload: true, currentVersion: '3.3.2', releaseUrl: 'https://example.test/releases/latest', ...over,
})

/** A stand-in for the preload's updater API, with the main process's pushes fireable. */
function fakeUpdaterApi(initial: unknown) {
  const listeners = new Set<(s: unknown) => void>()
  const api = {
    get: vi.fn(async () => initial),
    check: vi.fn(async () => snapshot({ phase: 'current', checkedAt: 5 })),
    download: vi.fn(async () => snapshot({ phase: 'downloading', version: '3.4.0', percent: 0 })),
    install: vi.fn(async () => true),
    setAutoDownload: vi.fn(async (value: boolean) => snapshot({ autoDownload: value })),
    onState: vi.fn((cb: (s: unknown) => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }),
  }
  return { api: api as unknown as DesktopUpdater & typeof api, push: (s: unknown) => listeners.forEach((cb) => cb(s)), listeners }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('what the corner card shows for an updater snapshot', () => {
  it('a version waiting on the user: to download it, or to restart', () => {
    expect(updateCardFromSnapshot(snapshot({ phase: 'available', version: '3.4.0' }), null))
      .toEqual({ source: 'updater', version: '3.4.0', phase: 'available' })
    expect(updateCardFromSnapshot(snapshot({ phase: 'ready', version: '3.4.0' }), null)).toMatchObject({ version: '3.4.0', phase: 'ready' })
  })
  it('a .deb’s install in progress: it is waiting on their password', () => {
    expect(updateCardFromSnapshot(snapshot({ phase: 'installing', version: '3.4.0', installsOnQuit: false }), null))
      .toMatchObject({ version: '3.4.0', source: 'updater', phase: 'installing' })
  })
  it('nothing while it downloads, checks, fails, or is current', () => {
    for (const phase of ['idle', 'checking', 'downloading', 'current', 'error'] as const) {
      expect(updateCardFromSnapshot(snapshot({ phase, version: '3.4.0' }), null), phase).toBeNull()
    }
  })
  it('nothing for a version the user dismissed, and something again for the next one', () => {
    expect(updateCardFromSnapshot(snapshot({ phase: 'ready', version: '3.4.0' }), '3.4.0')).toBeNull()
    expect(updateCardFromSnapshot(snapshot({ phase: 'ready', version: '3.5.0' }), '3.4.0')).not.toBeNull()
  })
  it('nothing from a build that does not update itself, or before any answer', () => {
    expect(updateCardFromSnapshot(snapshot({ supported: false, phase: 'ready', version: '3.4.0' }), null)).toBeNull()
    expect(updateCardFromSnapshot(null, null)).toBeNull()
  })
})

describe('when the release notice runs', () => {
  it('always where there is no updater', () => {
    expect(releaseNoticeActive(false, null)).toBe(true)
  })
  it('not beside a working updater, and not before the main process has answered', () => {
    expect(releaseNoticeActive(true, snapshot())).toBe(false)
    expect(releaseNoticeActive(null, null)).toBe(false)
  })
  it('beside the updater while its feed is not answering', () => {
    expect(releaseNoticeActive(true, snapshot({ checkFailed: true }))).toBe(true)
  })
})

describe('one card from the two paths', () => {
  const notice = { version: '3.4.0', url: 'https://github.com/krelltunez/lastGLANCE/releases/tag/v3.4.0' }
  it('nothing until the main process has said which this build is', () => {
    expect(chooseUpdateCard(null, null, notice, null)).toBeNull()
  })
  it('a build with no updater: the release notice, unless dismissed', () => {
    expect(chooseUpdateCard(false, null, notice, null)).toEqual({ source: 'release', ...notice })
    expect(chooseUpdateCard(false, null, notice, '3.4.0')).toBeNull()
  })
  it('the updater’s card where it has something waiting', () => {
    expect(chooseUpdateCard(true, snapshot({ phase: 'ready', version: '3.4.0' }), null, null)).toMatchObject({ source: 'updater' })
  })
  it('what the updater has ready outranks the notice', () => {
    expect(chooseUpdateCard(true, snapshot({ phase: 'ready', version: '3.4.0', checkFailed: true }), { ...notice, version: '3.5.0' }, null))
      .toMatchObject({ source: 'updater', version: '3.4.0' })
  })
  it('the notice where the updater’s feed is not answering', () => {
    expect(chooseUpdateCard(true, snapshot({ checkFailed: true }), notice, null)).toMatchObject({ source: 'release', version: '3.4.0' })
  })
})

describe('whether a window could have an updater', () => {
  const bridge = (over: Record<string, unknown>) => ({ info: { platform: 'win32', version: '3.3.2', isMAS: false, secureStorage: true }, ...over }) as unknown as DesktopBridge
  it('needs the desktop bridge with an updater, and not the Mac App Store build', () => {
    expect(desktopUpdaterPossible(null)).toBe(false)
    expect(desktopUpdaterPossible(bridge({ updater: fakeUpdaterApi(snapshot()).api }))).toBe(true)
    expect(desktopUpdaterPossible(bridge({ updater: fakeUpdaterApi(snapshot()).api, info: { platform: 'darwin', isMAS: true } }))).toBe(false)
    expect(desktopUpdaterPossible(bridge({}))).toBe(false)
  })
})

describe('the page’s copy of the updater', () => {
  const start = (initial: unknown) => {
    const fake = fakeUpdaterApi(initial)
    const states: UpdaterMirrorState[] = []
    const mirror = createUpdaterMirror(fake.api, (s) => states.push(s))
    return { fake, states, mirror, last: () => states[states.length - 1] }
  }

  it('subscribes before it asks, then takes the answer', async () => {
    const { fake, last } = start(snapshot({ phase: 'ready', version: '3.4.0' }))
    expect(fake.api.onState).toHaveBeenCalledTimes(1)
    expect(fake.api.onState.mock.invocationCallOrder[0]).toBeLessThan(fake.api.get.mock.invocationCallOrder[0])
    await flush()
    expect(last()).toMatchObject({ supported: true, snapshot: { phase: 'ready', version: '3.4.0' } })
  })

  it('follows the main process’s pushes', async () => {
    const { fake, last } = start(snapshot())
    await flush()
    fake.push(snapshot({ phase: 'downloading', version: '3.4.0', percent: 40 }))
    expect(last().snapshot?.percent).toBe(40)
    fake.push({ not: 'a snapshot' })
    expect(last().snapshot?.percent).toBe(40)
  })

  it('a build that does not update itself (an unpacked directory) says so', async () => {
    const { last } = start(snapshot({ supported: false }))
    await flush()
    expect(last().supported).toBe(false)
  })

  it('a build with nothing behind the channel has no updater', async () => {
    const fake = fakeUpdaterApi(snapshot())
    fake.api.get = vi.fn(async () => { throw new Error("No handler registered for 'updater:get'") })
    const states: UpdaterMirrorState[] = []
    createUpdaterMirror(fake.api, (s) => states.push(s))
    await flush()
    expect(states[states.length - 1].supported).toBe(false)
  })

  it('an answer that is not a snapshot (a window main does not answer) is no updater', async () => {
    const { last } = start(null)
    await flush()
    expect(last().supported).toBe(false)
  })

  it('sends the user’s requests and shows what the main process answers', async () => {
    const { fake, mirror, last } = start(snapshot({ phase: 'available', version: '3.4.0' }))
    await flush()
    await mirror.download()
    expect(fake.api.download).toHaveBeenCalledTimes(1)
    expect(last().snapshot?.phase).toBe('downloading')
    await mirror.check()
    expect(last().snapshot?.phase).toBe('current')
    const pending = mirror.setAutoDownload(false)
    // Shown at once, then whatever main applied.
    expect(last().snapshot?.autoDownload).toBe(false)
    await pending
    expect(fake.api.setAutoDownload).toHaveBeenCalledWith(false)
    expect(last().snapshot?.autoDownload).toBe(false)
    await mirror.install()
    expect(fake.api.install).toHaveBeenCalledTimes(1)
    expect(last().snapshot?.autoDownload).toBe(false)
  })

  it('a request that fails changes nothing', async () => {
    const { fake, mirror, last } = start(snapshot({ phase: 'available', version: '3.4.0' }))
    await flush()
    fake.api.download = vi.fn(async () => { throw new Error('gone') })
    await expect(mirror.download()).resolves.toBeNull()
    expect(last().snapshot?.phase).toBe('available')
  })

  it('stops listening when stopped, and reports nothing after', async () => {
    const { fake, mirror, states } = start(snapshot())
    await flush()
    expect(fake.listeners.size).toBe(1)
    const seen = states.length
    mirror.stop()
    expect(fake.listeners.size).toBe(0)
    await mirror.check()
    expect(states.length).toBe(seen)
  })
})
