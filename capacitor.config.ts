import type { CapacitorConfig } from '@capacitor/cli'
import { KeyboardResize } from '@capacitor/keyboard'

const config: CapacitorConfig = {
  // Android uses this as the applicationId. The iOS bundle identifier is set
  // to com.lastglance in the Xcode project (ios/App/App.xcodeproj).
  appId: 'com.lastglance.app',
  appName: 'lastGLANCE',
  // Vite emits the production build here; `cap sync` copies it into the
  // native projects' web assets.
  webDir: 'dist',
  android: {
    // Every plugin but the keyboard's, which is for iOS (see below). Here
    // index.html's interactive-widget=resizes-content already does its work,
    // and it would put a listener of its own on the window's insets. A new
    // plugin has to be added to this list to reach Android.
    includePlugins: [
      '@capacitor/app',
      '@capacitor/filesystem',
      '@capacitor/local-notifications',
      '@capacitor/share',
      '@capacitor/status-bar',
    ],
    // WebView remote debugging (chrome://inspect). OFF by default so shipped
    // builds are not inspectable — an inspectable production WebView would let
    // anyone with a USB cable read localStorage (sync credentials, passphrase
    // material). Enable ONLY for a throwaway internal test build via
    // `./build-android.sh --release --webview-debug` (sets CAP_WEBVIEW_DEBUG=1);
    // never promote such a build to production.
    webContentsDebuggingEnabled: process.env.CAP_WEBVIEW_DEBUG === '1',
  },
  ios: {
    // Same gate, same hazard as Android above, for Release/TestFlight builds:
    // Capacitor's iOS default (inspectable in Debug builds only) is right, so
    // the key is set ONLY when CAP_WEBVIEW_DEBUG=1 was exported at `cap sync`
    // time — an explicit false here would also kill Xcode-Run inspection.
    // The synced value persists until the next sync, so a Release build
    // (every Archive) made from a config synced with the flag would ship an
    // inspectable WebView. The App target's "Refuse an inspectable Release
    // build" phase (scripts/ios-release-config-guard.sh) fails that build, so
    // such an archive cannot be produced, for TestFlight or the App Store.
    ...(process.env.CAP_WEBVIEW_DEBUG === '1' ? { webContentsDebuggingEnabled: true } : {}),
  },
  plugins: {
    // Route fetch/XHR through the native HTTP stack so WebDAV/Nextcloud sync
    // works without a CORS proxy inside the native WebView.
    CapacitorHttp: {
      enabled: true,
    },
    // Initial status bar appearance (brand defaults to dark); the app then
    // keeps it in sync with the live theme via src/native/statusBar.ts.
    // overlaysWebView draws the app background behind a transparent bar
    // (required on Android 15 / targetSdk 36, which ignores a bar color).
    StatusBar: {
      style: 'DARK',
      overlaysWebView: true,
    },
    // iOS only. The plugin is here to stop WebKit panning the page for the
    // keyboard. The WebView is made shorter by the app itself, in
    // ios/App/App/BridgeViewController.swift, so not by the plugin as well.
    Keyboard: { resize: KeyboardResize.None },
    // Notification status-bar icon + accent. smallIcon points at the monochrome
    // contribution-grid drawable (res/drawable/ic_stat_notify); without it the
    // plugin falls back to a generic info glyph. iconColor tints the icon/accent
    // with the brand green.
    LocalNotifications: {
      smallIcon: 'ic_stat_notify',
      iconColor: '#22c55e',
    },
  },
}

export default config
