import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const bar = vi.hoisted(() => ({ hide: vi.fn(), show: vi.fn() }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } }))
vi.mock('@capacitor/status-bar', () => ({ StatusBar: bar, Style: {} }))

import { initFullScreenInLandscape } from './statusBar'

// A device whose bar takes its height from the page, as Android's does. Each
// show or hide that changes the page's height answers with a resize, and with
// a change of (orientation) when the page's shape crosses over.
const BAR = 24
function device(width: number, height: number, hasOrientation = true) {
  const target = new EventTarget()
  const orientation = Object.assign(new EventTarget(), { type: '' })
  const mq = Object.assign(new EventTarget(), { matches: false })
  const d = { width, height, shown: true, calls: 0, keyboard: 0 }
  const screen = { width, height, ...(hasOrientation ? { orientation } : {}) }
  const settle = (staleType = false) => {
    if (!staleType) orientation.type = d.width > d.height ? 'landscape-primary' : 'portrait-primary'
    Object.assign(screen, { width: d.width, height: d.height })
    Object.assign(target, { innerHeight: d.height - (d.shown ? BAR : 0) - d.keyboard })
    const landscape = d.width > d.height - (d.shown ? BAR : 0)
    const crossed = landscape !== mq.matches
    mq.matches = landscape
    if (crossed) mq.dispatchEvent(new Event('change'))
    target.dispatchEvent(new Event('resize'))
  }
  const set = (shown: boolean) => async () => {
    if (++d.calls > 20) return
    if (d.shown === shown) return
    d.shown = shown
    settle()
  }
  bar.show.mockImplementation(set(true))
  bar.hide.mockImplementation(set(false))
  settle()
  vi.stubGlobal('window', Object.assign(target, { screen, matchMedia: () => mq }))
  return Object.assign(d, { resize: (w: number, h: number) => { d.width = w; d.height = h; settle() },
    // The size first, and the orientation only later, with or without an event.
    resizeStale: (w: number, h: number) => { d.width = w; d.height = h; settle(true) },
    orient: (type: string) => { orientation.type = type },
    type: (keyboard: number) => { d.keyboard = keyboard; settle() },
  })
}

describe('initFullScreenInLandscape', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('leaves the bar alone on a near-square portrait screen it would turn landscape', () => {
    const d = device(360, 378)
    const stop = initFullScreenInLandscape()
    expect(d.shown).toBe(true)
    expect(d.calls).toBe(1)
    stop()
  })

  it('hides it on a phone turned on its side, and shows it upright again', () => {
    const d = device(393, 851)
    const stop = initFullScreenInLandscape()
    d.resize(851, 393)
    expect(d.shown).toBe(false)
    d.resize(393, 851)
    expect(d.shown).toBe(true)
    expect(d.calls).toBe(3)
    stop()
    d.resize(851, 393)
    expect(d.shown).toBe(true)
  })

  it('leaves it on an unfolded screen on its side, with the keyboard up too', () => {
    const d = device(669, 951)
    initFullScreenInLandscape()
    d.resize(951, 669)
    expect(d.shown).toBe(true)
    d.type(340)
    expect(d.shown).toBe(true)
  })

  it('looks again once a turn has settled, with no event for the late orientation', () => {
    const d = device(393, 851)
    initFullScreenInLandscape()
    d.resizeStale(851, 393)
    d.orient('landscape-primary')
    expect(d.shown).toBe(true)
    vi.advanceTimersByTime(500)
    expect(d.shown).toBe(false)
    d.resizeStale(393, 427)
    expect(d.shown).toBe(false)
    d.orient('portrait-primary')
    vi.advanceTimersByTime(500)
    expect(d.shown).toBe(true)
  })

  it('goes by the page where there is no screen.orientation', () => {
    const d = device(851, 393, false)
    initFullScreenInLandscape()()
    expect(d.shown).toBe(false)
  })
})
