import { Capacitor } from '@capacitor/core'

// How long the size has to hold still. The status bar comes back after the
// rotation itself, in a resize of its own, and a redraw before that is lost.
const SETTLE_MS = 300

/** Draws an element again once a rotation or a fold has settled.
 *
 *  Android's WebView (seen on 134) can keep showing the wordmark cut off after
 *  a turn to landscape and back. The layout is right and only the drawing is
 *  stale, so nothing on the page notices; a change of opacity has it drawn
 *  again. 0.99 for two frames is not visible. Returns a cleanup; does nothing
 *  outside the Android app. */
export function redrawAfterRotation(el: HTMLElement): () => void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return () => {}
  let width = window.innerWidth
  let turned = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0

  const redraw = () => {
    turned = false
    cancelAnimationFrame(frame)
    el.style.opacity = '0.99'
    // Two frames, as the first callback runs before the 0.99 has been painted.
    // Keep it short: on an emulator, 0.99 held for 1.5 s and then cleared cut
    // the wordmark off again every time, and up to 500 ms never did.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { el.style.opacity = '' })
    })
  }
  const onResize = () => {
    // The keyboard and the status bar change the height alone: that starts
    // nothing, but it does put off a redraw already on its way.
    if (window.innerWidth !== width) turned = true
    width = window.innerWidth
    if (!turned) return
    clearTimeout(timer)
    timer = setTimeout(redraw, SETTLE_MS)
  }

  window.addEventListener('resize', onResize)
  return () => {
    window.removeEventListener('resize', onResize)
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    el.style.opacity = ''
  }
}
