import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCoalescedNotify } from './coalescedNotify'

describe('createCoalescedNotify', () => {
  const seen: string[] = []
  const originalWindow = (globalThis as { window?: unknown }).window

  beforeEach(() => {
    vi.useFakeTimers()
    seen.length = 0
    const target = new EventTarget()
    for (const name of ['a', 'b']) target.addEventListener(name, () => seen.push(name))
    ;(globalThis as { window?: unknown }).window = target
  })

  afterEach(() => {
    vi.useRealTimers()
    ;(globalThis as { window?: unknown }).window = originalWindow
  })

  it('sends one dispatch per window, however many notifies it absorbs', () => {
    const n = createCoalescedNotify(['a', 'b'], 1000)
    for (let i = 0; i < 500; i++) n.notify()
    expect(seen).toEqual([])
    vi.advanceTimersByTime(1000)
    expect(seen).toEqual(['a', 'b'])
    n.notify()
    vi.advanceTimersByTime(1000)
    expect(seen).toEqual(['a', 'b', 'a', 'b'])
  })

  it('flush sends a pending dispatch at once, and only once', () => {
    const n = createCoalescedNotify(['a'], 1000)
    n.notify()
    n.flush()
    expect(seen).toEqual(['a'])
    vi.advanceTimersByTime(5000)
    expect(seen).toEqual(['a'])
  })

  it('flush with nothing pending sends nothing', () => {
    createCoalescedNotify(['a'], 1000).flush()
    expect(seen).toEqual([])
  })
})
