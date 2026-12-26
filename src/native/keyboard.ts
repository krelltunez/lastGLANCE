import { Capacitor } from '@capacitor/core'
import { Keyboard } from '@capacitor/keyboard'

// The keyboard plugin is there so that only the app moves the page for the keys
// (capacitor.config.ts), and it also takes away the bar with Done on it. Put it
// back: the number pad has no return key, so that bar is how it is closed.
// iPhone and iPad only; the plugin is not built into the Android app.
export function keepKeyboardDoneBar(): void {
  if (Capacitor.getPlatform() !== 'ios') return
  Keyboard.setAccessoryBarVisible({ isVisible: true }).catch(() => {})
}
