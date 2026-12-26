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

// The bar is worth hiding only where its height is missed: a phone on its side.
// An unfolded phone or a tablet has the room. Judged by the screen itself, never
// by the page: the keyboard takes the page's height, and so does showing the
// bar, which on a near-square screen (the Clicks Communicator's: 360x378
// without the bar, 360x354 with it) turns the page landscape, and hiding it
// turns the page back, forever.
const SHORT_SIDE = 500
function hidesBar(): boolean {
  const { width, height, orientation } = window.screen
  return orientation.type.startsWith('landscape') && Math.min(width, height) <= SHORT_SIDE
}

// Hide the status bar on a phone in landscape for a full-screen view; show it
// everywhere else. Follows rotations and folds, and returns a cleanup function.
// Android only: on iOS the same rule is in BridgeViewController.swift, as the
// page cannot tell there. Just after an iPhone Duo unfolds, its orientation is
// out of date, and with the keyboard up the bar was hidden there.
export function initFullScreenInLandscape(): () => void {
  if (Capacitor.getPlatform() !== 'android') return () => {}
  let hidden: boolean | null = null
  const apply = () => {
    const hide = hidesBar()
    if (hide === hidden) return
    hidden = hide
    ;(hide ? StatusBar.hide() : StatusBar.show()).catch(() => {})
  }
  apply()
  // Both: a fold can change the screen's shape with no rotation.
  window.addEventListener('resize', apply)
  window.screen.orientation.addEventListener('change', apply)
  return () => {
    window.removeEventListener('resize', apply)
    window.screen.orientation.removeEventListener('change', apply)
  }
}
