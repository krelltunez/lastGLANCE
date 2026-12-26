import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const bar = vi.hoisted(() => ({ hide: vi.fn(), show: vi.fn() }))
const platform = vi.hoisted(() => ({ name: 'android' }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => platform.name } }))
vi.mock('@capacitor/status-bar', () => ({ StatusBar: bar, Style: {} }))

import { initFullScreenInLandscape } from './statusBar'

// A device whose bar takes its height from the page, as Android's does. Each
// show or hide that changes the page's height answers with a resize, and with
// a change of (orientation) when the page's shape crosses over.
const BAR = 24
function device(width: number, height: number) {
  const target = new EventTarget()
  const orientation = Object.assign(new EventTarget(), { type: '' })
  const mq = Object.assign(new EventTarget(), { matches: false })
  const d = { width, height, shown: true, calls: 0, keyboard: 0 }
  const screen = { width, height, orientation }
  const settle = () => {
    orientation.type = d.width > d.height ? 'landscape-primary' : 'portrait-primary'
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
    type: (keyboard: number) => { d.keyboard = keyboard; settle() },
  })
}

describe('initFullScreenInLandscape', () => {
  beforeEach(() => { vi.clearAllMocks(); platform.name = 'android' })
  afterEach(() => { vi.unstubAllGlobals() })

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

  it('leaves the bar to the native side on iOS', () => {
    const d = device(851, 393)
    platform.name = 'ios'
    initFullScreenInLandscape()()
    expect(d.calls).toBe(0)
  })
})
