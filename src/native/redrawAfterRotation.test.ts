import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({ name: 'android' }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.name !== 'web', getPlatform: () => platform.name },
}))

import { redrawAfterRotation } from './redrawAfterRotation'

// The page's window, and an element that records every opacity it is given.
function page() {
  const win = Object.assign(new EventTarget(), { innerWidth: 393 })
  vi.stubGlobal('window', win)
  const seen: string[] = []
  const el = { style: { set opacity(v: string) { seen.push(v) } } } as unknown as HTMLElement
  return { el, seen, resize: (width: number) => { win.innerWidth = width; win.dispatchEvent(new Event('resize')) } }
}

describe('redrawAfterRotation', () => {
  beforeEach(() => {
    platform.name = 'android'
    vi.useFakeTimers()
    // Node has no frames; these run on the fake clock.
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('draws once per turn, after the status bar has come back, and leaves no style', () => {
    const p = page()
    redrawAfterRotation(p.el)
    p.resize(393)
    vi.advanceTimersByTime(1000)
    expect(p.seen).toEqual([]) // the keyboard: height only
    p.resize(851)
    vi.advanceTimersByTime(1000)
    expect(p.seen).toEqual(['0.99', ''])
    p.resize(393)
    vi.advanceTimersByTime(250)
    p.resize(393) // the bar, taking its height
    vi.advanceTimersByTime(250)
    expect(p.seen).toHaveLength(2)
    vi.advanceTimersByTime(1000)
    expect(p.seen).toEqual(['0.99', '', '0.99', ''])
  })

  it('still draws when the phone is turned there and back at once', () => {
    const p = page()
    redrawAfterRotation(p.el)
    p.resize(851)
    p.resize(393)
    vi.advanceTimersByTime(1000)
    expect(p.seen).toEqual(['0.99', ''])
  })

  it('stops with its cleanup, and does nothing off Android', () => {
    const p = page()
    const stop = redrawAfterRotation(p.el)
    p.resize(851)
    stop()
    p.seen.length = 0
    vi.advanceTimersByTime(1000)
    platform.name = 'ios'
    redrawAfterRotation(p.el)
    p.resize(393)
    vi.advanceTimersByTime(1000)
    expect(p.seen).toEqual([])
  })
})
