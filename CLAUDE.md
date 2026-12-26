# CLAUDE.md

Working notes for AI-assisted sessions in this repo.

## Maintainer context

- **Timezone: America/Denver (Mountain Time).** Phrase all time-of-day
  references ("today", "tonight", deadlines) in Mountain Time, not UTC.
- Release notes must contain **no em dashes**.

## Conventions

- Versioning: `versionName` from package.json; Android `versionCode` is derived
  as `major*1000000 + minor*10000 + patch*100` (see android/app/build.gradle),
  leaving +100 headroom per patch for pre-release `APP_VERSION_CODE` overrides.
- Release builds: `./build-android.sh --release` produces both the sideload APK
  and the Play `.aab`. Upload the bundle once, then promote it between tracks;
  do not rebuild per track.
- Play listing is FREE (locked by Google; cannot become paid). Monetization is
  in-app via Play Billing. The GitHub sideload APK ships without the paywall
  (dayGLANCE-style split).
- `npm run audit` (CI runs it before lint): `npm audit` over the app's and the
  Stream Deck plugin's lockfiles, failing on any advisory not yet fixed or
  triaged in `scripts/audit-check.mjs` (copied from dayGLANCE's). Fix in range
  or with an `overrides` entry first; an ACK entry needs a reason and a review
  date. npm 10 crashes (`reading 'edgesOut'`) resolving some changes to this
  tree; `npx npm@11 install` writes the same lockfile format without it.
- `npm run audit:deprecated` (CI runs it after the audit): asks the registry
  whether any package version those lockfiles pin is deprecated, failing on one
  not triaged in `scripts/deprecation-check.mjs` (the same engine in all four
  GLANCE apps). An install from a warm cache prints no deprecations, so this is
  where a new one shows up. Move off it first; an ALLOW entry names one exact
  version, where it comes from, a reason and a review date.
- Release builds intentionally keep `minifyEnabled false` — do NOT enable R8 or
  `shrinkResources` (decided 2026-07). The native shell is thin (all product
  logic is JS assets R8 never touches, so obfuscation buys ~nothing), Capacitor
  plugin bridges rely on reflection that breaks at runtime only, and the widgets
  resolve the ~1.7k `ic_lucide_*` drawables by name (`getIdentifier`), which
  resource shrinking would strip.

## Short viewports and folds

The harshest screen is the Clicks Communicator's: a phone's width and half its
height (360 x 427). A fold is a resize with the page mounted.

- `short:` (max-height 500px, `src/utils/viewport.ts`) is the family's one
  height breakpoint, registered with `addVariant` in `tailwind.config.ts`, never
  under `screens`. `sm:` and `lg:` win over it. `stacked:` is the log sheet's,
  for its two halves one above the other.
- Sheets take their height from `max-h-sheet` / `max-h-dialog`, never a `vh`.
- The safe area has four sides. The iPhone Duo's camera and clock are a strip
  at the side, even upright: the page has `app-safe-x`, a modal's overlay
  `app-safe-bottom` (all four sides), and anything else `fixed` adds the insets.
- On iOS `BridgeViewController.swift` shrinks the page above the keyboard, by
  SwiftUI's measure of the room and never by the keyboard's own reports, which
  are wrong while a Duo unfolds. The keyboard plugin only stops WebKit panning.
  It is left out of Android by `includePlugins`, so a new plugin has to be added
  to that list.
- Nothing is measured once: use `useMediaQuery` or `onWidthChange`.
- `npm run test:short-viewport` (CI runs it) measures it in Chromium, across
  every language and a fold. Extend it when a change touches a sheet, the
  header, the floating buttons or anything placed from a measurement.

## Google Play (learned the hard way, 2026-07)

- **NEVER create a Play app entry as Free unless it will stay free forever.**
  Free→paid is impossible once the app has been published to ANY track — even
  internal testing counts. Paid→free is allowed (also one-way). New GLANCE app
  entries must be created as PAID; testers install paid apps free via
  Setup → License testing.
- The closed-testing requirement (12 testers opted in for 14 days) is per-app
  and restarts for any new app entry / package name.
- lastGLANCE (`com.lastglance.app`) is locked FREE on Play; monetization is an
  in-app Play Billing unlock. lifeGLANCE reported locked free as well (verify:
  the lock only applies once published to a track). dayGLANCE is free by
  design with its own in-app paywall.

## Headless refresh (the launcher's REFRESH at a dead process)

`android/.../launcher/LauncherRefreshWorker.kt` boots the web bundle in a
WebView with no Activity and no Capacitor bridge; main.tsx runs
`src/headless/headlessRefresh.ts` for it. Design and outcomes:
`docs/launcher-integration.md`, "The headless refresh". The rules:

- **An allowlist.** The run reaches native code only through
  `HEADLESS_BRIDGE_METHODS` (`src/headless/headlessMode.ts`), kept equal to
  `HeadlessBridge.kt`. A module the run needs that calls a Capacitor plugin gets
  a `headlessBridge()` branch (secureStore, nativeHttp, the vault engines'
  `fetchImpl`, launcherBridge are the ones today); anything else stays out of
  the root. `headlessRefresh.scenarios.test.ts` fails on a method outside the list.
- **Same origin, same storage.** The WebView loads `assets/public` at
  `https://localhost`, Capacitor's origin, which is what shares IndexedDB and
  localStorage with the app. Do not move either side off it.
- **No service worker.** The headless page has no Capacitor bridge, so
  `Capacitor.isNativePlatform()` is false there; `src/native/serviceWorker.ts`
  treats it as a native shell anyway. A worker it registered served the app a
  stale bundle after the next Play update (a blank first launch, 2.14.0).
- **Signal-abort.** `MainActivity.onCreate` destroys a run in flight before the
  bridge loads; the root checks `headlessShouldAbort` between phases.
- **Launcher writes are applied, then pushed.** After its roads the run applies
  the launcher's queued writes with the app's own handlers and ledger
  (`src/intents/launcherQueue.ts`), each acknowledged to the native queue only
  once handled, and runs the roads again when any changed something. The
  receiver schedules a run when a write reaches a dead app, outside the floor
  and with no run in flight (`HeadlessRefreshPolicy.runForWrite`).
- **The run registers its vault engines while it applies the writes.** The
  data layer marks what it saves through the dirty trackers, and the vault
  pushes only marked rows; with no engine registered the writes were saved here
  and never pushed (2.13.0 until the fix, re-pushed once by
  `src/sync/launcherWritesRepair.ts`). The file roads diff whole payloads and
  cannot show this, so the scenario that checks it fakes the vault engines.

## Desktop in-app updates

The direct-download desktop builds update themselves from this repository's
GitHub releases with electron-updater (`docs/desktop-auto-update.md`, ported
from dayGLANCE). The rules that are load-bearing:

- **The Mac App Store build contains no updater.** Everything that touches it
  is in `electron/appUpdater*.ts`, which `electron-builder.config.cjs` excludes
  from the store build together with the `electron-updater` package, and
  `main.ts` loads it with a dynamic `import()`. Never import those modules
  statically from anything else: it compiles, passes every direct-build test,
  and crashes the store build at launch. `electron/updatePackaging.test.ts`
  guards it.
- **The decisions are in `appUpdaterController.ts`**, with no Electron import,
  and it is the only caller of the library. A downloaded update stays ready
  through the background checks; a failure is shown only when the user asked
  for the operation; a feed that does not answer sets `checkFailed`, and the
  page then falls back to the release notice (`src/hooks/useAppUpdates.ts`).
- **The names in `latest*.yml` must be the release assets' names, byte for
  byte.** The feed is written before the upload and GitHub rewrites a name
  with a space, which is why `nsis.artifactName` exists. A new target or a
  changed `artifactName` goes through `scripts/verify-update-metadata.mjs`
  (run by `release-desktop.yml` on every build host and again before the
  release is touched); extend `scripts/update-metadata-lib.mjs` with it. The
  workflow uploads the feed files after the installers.
- **The library ships by name.** The package excludes `node_modules` and lists
  main's runtime packages; `builderConfig.test.ts` holds the list to the
  closure of what main imports. A nested copy (`builder-util-runtime/
  node_modules/sax`) must be a FileSet: a
  `node_modules/x/**/*` pattern does not carry it, and the packaged library
  then fails to load. `scripts/verify-mas-compileout.mjs --direct` checks a
  built artifact.
- **On Linux the AppImage replaces itself; a `.deb` is installed by `apt`,
  on request.** `electron/appUpdaterDeb.ts` decides it is the installed
  `.deb` by asking dpkg who owns the executable, and installs the download
  with `pkexec apt-get`, not with the library's install. It never installs on
  quit (a password prompt as the app closes), it hashes the file again before
  the step that runs as root, and it finds `pkexec` and `apt-get` in fixed
  system directories, never on `PATH`. Keep all three.
