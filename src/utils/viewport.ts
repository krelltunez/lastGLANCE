// The viewport shapes the layout answers to besides width, and the one way to
// follow a box that changes size. Tailwind reads the queries for its `short:`
// and `stacked:` variants; src/index.css repeats SHORT_VIEWPORT's number.

/** A screen about half a phone's height (the Clicks Communicator, a flip
 *  phone's cover, a phone on its side), or a phone with its keyboard up. */
export const SHORT_VIEWPORT = '(max-height: 500px)'

/** Too little height for two panes one above the other. From 1024px of width
 *  (lg) they stand side by side instead. */
export const STACKED_VIEWPORT = '(max-width: 1023.98px) and (max-height: 760px)'

/** Calls back when the element's width changes, not on the first measurement.
 *  A fold, a rotation or a resized window all happen with the page mounted, so
 *  anything placed from a measurement has to take it again. Returns a cleanup. */
export function onWidthChange(el: HTMLElement, cb: () => void): () => void {
  let last: number | null = null
  const obs = new ResizeObserver(() => {
    const width = el.clientWidth
    if (last !== null && width !== last) cb()
    last = width
  })
  obs.observe(el)
  return () => obs.disconnect()
}

/** Keeps the field being typed in on the screen when the viewport changes size:
 *  a sheet that loses height keeps its scroll offset, which can leave the field
 *  below its edge. Returns a cleanup. */
export function keepFocusedFieldInView(): () => void {
  let frame = 0
  const onResize = () => {
    cancelAnimationFrame(frame)
    // After the layout for the new size, and whatever re-rendered for it.
    frame = requestAnimationFrame(() => {
      const el = document.activeElement
      if (el?.matches('input, textarea, select')) el.scrollIntoView({ block: 'nearest' })
    })
  }
  window.addEventListener('resize', onResize)
  return () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', onResize)
  }
}
