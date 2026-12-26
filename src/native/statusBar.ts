import { Capacitor } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'

// Sync the native status bar with the app's light/dark theme. No-op in the
// browser/PWA, and any plugin error is swallowed (non-fatal cosmetic concern).
//
// On Android, targetSdk 36 forces edge-to-edge (Android 15+), where
// setBackgroundColor is ignored. So instead of coloring the bar we make it
// transparent and overlay the WebView, letting the app's own background paint
// behind it — paired with viewport-fit=cover + env(safe-area-inset-top) padding
// in the layout so content isn't drawn under the bar.
export async function applyStatusBarTheme(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    // Style.Dark = light icons (for a dark bar); Style.Light = dark icons.
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light })
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setOverlaysWebView({ overlay: true })
    }
  } catch {
    // Plugin unavailable or transient failure — leave the OS default.
  }
}

// Whether the screen itself is on its side. Never the page's own shape: showing
// the bar takes its height from the page, which on a near-square screen (the
// Clicks Communicator's: 360x378 without the bar, 360x354 with it) turns the
// page landscape, and hiding it turns the page back, forever. WebKit before
// 16.4 has no screen.orientation; there the bar covers the page and does not
// resize it, so the page's shape is safe.
function screenIsLandscape(): boolean {
  const type = window.screen.orientation?.type
  return type ? type.startsWith('landscape') : window.matchMedia('(orientation: landscape)').matches
}

// The bar is worth hiding only where its height is missed: a phone on its side.
// An unfolded phone or a tablet has the room, and on the iPhone Duo's inner
// screen hiding it moves the safe area under the page. Both sizes have to be
// short: the keyboard takes the page's height and never the screen's, and a
// screen just unfolded can still report the size it had.
const SHORT_SIDE = 500
function hidesBar(): boolean {
  const { width, height } = window.screen
  return screenIsLandscape() && Math.min(width, height) <= SHORT_SIDE && window.innerHeight <= SHORT_SIDE
}

// On the iPhone Duo the orientation changed up to 380 ms after the resize of
// the same fold, so what is read during one can be out of date.
const SETTLE_MS = 500

// Hide the status bar on a phone in landscape for a full-screen view; show it
// everywhere else. Follows rotations and folds, looks once more when they have
// settled, and returns a cleanup function. No-op on web.
export function initFullScreenInLandscape(): () => void {
  if (!Capacitor.isNativePlatform()) return () => {}
  let hidden: boolean | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const apply = () => {
    const hide = hidesBar()
    if (hide === hidden) return
    hidden = hide
    ;(hide ? StatusBar.hide() : StatusBar.show()).catch(() => {})
  }
  const onChange = () => {
    apply()
    clearTimeout(timer)
    timer = setTimeout(apply, SETTLE_MS)
  }
  apply()
  // Both: a fold can change the screen's shape with no rotation.
  window.addEventListener('resize', onChange)
  window.screen.orientation?.addEventListener('change', onChange)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('resize', onChange)
    window.screen.orientation?.removeEventListener('change', onChange)
  }
}
