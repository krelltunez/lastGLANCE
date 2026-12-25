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

// Hide the status bar in landscape for a full-screen view; show it in portrait.
// Follows rotations and folds, and returns a cleanup function. No-op on web.
export function initFullScreenInLandscape(): () => void {
  if (!Capacitor.isNativePlatform()) return () => {}
  let hidden: boolean | null = null
  const apply = () => {
    const landscape = screenIsLandscape()
    if (landscape === hidden) return
    hidden = landscape
    ;(landscape ? StatusBar.hide() : StatusBar.show()).catch(() => {})
  }
  apply()
  // Both: a fold can change the screen's shape with no rotation.
  window.addEventListener('resize', apply)
  window.screen.orientation?.addEventListener('change', apply)
  return () => {
    window.removeEventListener('resize', apply)
    window.screen.orientation?.removeEventListener('change', apply)
  }
}
