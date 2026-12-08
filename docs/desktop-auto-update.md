# Desktop in-app updates

The direct-download desktop builds update themselves: they find a newer
release on GitHub, download it in the background, and install it when the app
restarts or quits. Before this, a desktop user was told a version existed and
had to download and run the installer by hand, which on Windows meant doing
that for every release.

This is a port of dayGLANCE's updater (its `docs/desktop-auto-update.md`),
adapted to lastGLANCE's structure and with the same rules. This page is the
design, the rules that are load-bearing, and what a release has to carry for
it to work.

## What the user sees

- **Automatic (the default).** About 15 seconds after launch, and every six
  hours after that, the app asks GitHub for the latest release. A newer one is
  downloaded in the background. When it is ready, the corner card says
  "lastGLANCE x.y.z is ready to install" with a **Details** button, which
  opens **Settings › About**, where **Restart to update** is. The user does
  not have to press it: the update also installs the next time the app quits.
  The tray menu gains "Restart to update (x.y.z)" too, for someone whose
  window stays closed to the tray.
- **Download updates automatically, off.** The app still checks and still
  says a version exists, but fetches nothing until the user presses
  **Download update** in Settings › About.
- **A `.deb`** is the same up to the install. It belongs to the system's
  package manager, so the app downloads the new package and hands it to `apt`,
  which asks for the user's password. That happens when the user presses
  **Restart to update** (or the tray item) and never on quit: a password
  prompt appearing as the app closes is one nobody expects. Dismissing the
  prompt changes nothing; the update stays ready.
- **Check for updates** runs a check on demand and says "up to date" or what
  it found. A failure of something the user asked for is shown, with one line
  of the reason and a link to the release page. A failure of a check the app
  made on its own is logged and not shown (a laptop opened offline is not an
  error to report); it is retried after 15 minutes instead of six hours.
- **Dismissing the card** hides it for that version, as the release notice
  always did; a newer version shows it again. Settings › About still offers
  the update.

## Which builds

| Build | Updates itself | Why |
|---|---|---|
| Windows (NSIS installer) | yes | per-user install, no elevation needed |
| macOS, direct (dmg/zip) | yes | signed and notarized; installs from the zip |
| Linux AppImage | yes | one file the user owns, replaced in place |
| Linux .deb | yes, with the system's password prompt | downloaded by the app, installed by `apt` through `pkexec`, on request only |
| Linux, anything else (an unpacked directory, a repackaged build) | no | nothing the app can safely replace |
| Mac App Store | no, and the code is not in the build | the store delivers updates and allows no other mechanism |
| Web, Docker, mobile | no | not installers |

The direct builds that do not update themselves keep the notice they have
always had: a look at the latest published GitHub release with a download
for this OS (`electron/updateCheck.ts`, `src/hooks/useUpdateNotice.ts`),
shown as the corner card with a **Download** link. The Mac App Store build
shows neither.

## The pieces

| Where | What |
|---|---|
| `electron/appUpdaterController.ts` | Every decision, with no Electron import: which builds update (`updateMode`), the state machine (`reduceUpdate`), and the controller that is the only caller of the library. Tested with a scripted updater. |
| `electron/appUpdater.ts` | Binds the controller to `electron-updater`, the IPC channels (`updater:*`, main window only), the schedule, and the quit handshake. |
| `electron/appUpdaterDeb.ts` | The `.deb`: whether this is one (asked of dpkg), and the install through `apt` behind `pkexec`. No Electron import. |
| `electron/main.ts` | Loads `appUpdater.js` dynamically, lends it the main window and the settings file, and adds the tray item. |
| `electron/backgroundMode.ts` | `autoDownloadUpdates` in `desktop-settings.json` (default on). |
| `electron/preload.cts`, `src/native/desktop.ts` | `window.lastGlanceDesktop.updater`, held to the bridge contract. |
| `src/hooks/useAppUpdates.ts` | The page's side: mirrors the snapshot, and decides between the updater and the release notice (`chooseUpdateCard`). |
| `src/components/UpdateNotice/` | The corner card, for either source. |
| `src/components/DesktopUpdateSection/` | Settings › About: the notice for each state, the check, the switch. |
| `electron-builder.config.cjs` | `publish` (the feed), `nsis.artifactName`, the updater's runtime packages, and the Mac App Store exclusions. |
| `scripts/update-metadata-lib.mjs`, `scripts/verify-update-metadata.mjs` | The release-side check, run by CI. |
| `.github/workflows/release-desktop.yml` | Verifies and uploads the feed files with the installers. |

The library is [electron-updater](https://www.electron.build/auto-update),
reading GitHub releases. Its integrity check is the sha512 in the feed file:
a download that does not match is refused. On macOS, Squirrel additionally
requires the new build to carry the same code signature as the running one.
The Windows build is not code signed, so there the sha512 over HTTPS from
GitHub is the whole check; signing the Windows build would add a publisher
check with no code change (electron-builder writes `publisherName` into the
app's feed config, and the updater then enforces it).

### The library is shipped by name

The package ships no `node_modules` wholesale (`!node_modules/**/*`): main's
runtime packages are listed one by one, and `builderConfig.test.ts` holds
the list to the dependency closure of what main imports, the dynamic
`import('./appUpdater.js')` included. electron-updater brings its own
dependencies, all listed. Two of them are nested copies
(`electron-updater/node_modules/semver`,
`builder-util-runtime/node_modules/sax`), and electron-builder leaves a nested
`node_modules` out of its parent's `node_modules/x/**/*` pattern even when it
is named: they are shipped as FileSets (`{ from, to, filter }`). Without them
the library fails to load in the packaged app, which no test before packaging
would see; `scripts/verify-mas-compileout.mjs --direct` checks a built
artifact for them.

## The release side

The updater reads `latest*.yml` from the release GitHub marks as **latest**,
then downloads the installer that file names. electron-builder writes those
files beside the installers at build time:

| File | For |
|---|---|
| `latest.yml` | Windows |
| `latest-mac.yml` | macOS, both architectures |
| `latest-linux.yml` | Linux x64 |
| `latest-linux-arm64.yml` | Linux arm64 |

Rules, each of which has bitten some project that shipped an updater:

- **The feed files are release assets.** A release published without them
  cannot update anyone. CI uploads them with the installers, plus the
  `.blockmap` files that let an update download only the changed blocks.
- **The names in the feed must be the names of the assets, byte for byte.**
  The feed is written before the upload, and GitHub rewrites an uploaded name
  it does not like: electron-builder's default `lastGLANCE Setup 3.3.2.exe`
  is published as `lastGLANCE.Setup.3.3.2.exe` while the feed would say
  `lastGLANCE-Setup-3.3.2.exe`. `nsis.artifactName` now produces the dotted
  name directly, which is also the name the assets have always had, so
  download links did not change. **Never rename an asset on a release, and
  never replace one by hand**: the feed records its size and checksum.
- **The feed goes up last.** When the tag's release already exists (the
  Android release, say) it may be published already, so the workflow uploads
  the installers first and the feed files after them: an app that reads the
  feed finds every file it names. A draft is invisible, so a new release goes
  live when a person publishes it, as before.
- **The release marked "latest" must be a desktop release.** The updater asks
  GitHub for the latest release and looks for the feed there. Anything else
  published into this repository (an Android-only release) must have **Set as
  the latest release** unticked, or every desktop app's check fails until the
  next desktop release. Failing is quiet and recoverable (the release notice
  takes over, below), but it is still a period with no in-app updates.
- **electron-builder must not upload.** Now that a feed is configured, a tag
  build would try to publish on its own; `build:electron:release` passes
  `--publish never` and the release job attaches the files.

`scripts/verify-update-metadata.mjs` holds a build to all of that. `--build`
runs on each build host after electron-builder: the feed files that platform
writes exist, every file they name exists under a name GitHub keeps, sizes and
checksums match, the version is `package.json`'s, the feed names something the
platform's updater can install (a zip per architecture on macOS; on Linux the
AppImage and the `.deb` of the feed's architecture), and the packaged app
contains `app-update.yml`. `--release` runs over the assembled artifacts
before the release is touched and requires all four feeds. Either failing
stops the workflow.

## Rules that are load-bearing

- **The Mac App Store build contains no updater.** Not gated at run time:
  absent. `electron-builder.config.cjs` excludes `dist-electron/appUpdater*`
  and `node_modules/electron-updater` and writes no feed when
  `LASTGLANCE_APP_ID` marks a store build, and `main.ts` loads the module with
  a dynamic `import()` whose "module not found" is the design. So everything
  that touches the updater lives in a file named `appUpdater*`, and nothing
  else may import those statically: that would compile, pass every
  direct-build test, and crash the store build at launch.
  `electron/updatePackaging.test.ts` guards both, and
  `scripts/verify-mas-compileout.mjs` asserts it against a built artifact. The
  page also checks `__MAS_BUILD__`, so the store build never asks.
- **A downloaded update stays ready.** The background checks keep running
  while an update waits. They must not take the Restart button away, whether
  they find the same version, nothing, or fail.
- **A failure is shown only when the user asked.** A background check that
  fails returns to where it was. A background download that fails falls back
  to offering the update, so the next step is the user's and its failure is
  then shown.
- **On macOS a restart waits for Squirrel.Mac, and its failure is shown.**
  electron-updater reports the update downloaded as soon as the zip is on
  disk, then hands it to Squirrel.Mac (Electron's own autoUpdater), which
  fetches it from a loopback server, checks its code signature against the
  running app's and stages it. Only then can `quitAndInstall` restart; before
  that the library's call just waits, and after a Squirrel error it waits for
  ever. A locally built app (signed ad hoc) can be satisfied by no other
  build, so Squirrel refuses every release for it; a release build updates
  from a release. The controller listens to Squirrel too (`stager`): a press
  before it is done shows "Installing…" and restarts when it is; a press
  after it failed asks it again; a failure while the user waits, or no
  restart within `STAGE_WAIT_MS`, goes back to ready with the reason and the
  release link. Squirrel's own log is
  `~/Library/Caches/com.lastglance.app.ShipIt/ShipIt_stderr.log`.
- **A feed that does not answer falls back to the release notice.** While the
  last check got no answer (`checkFailed`), the page runs the old notice as
  well (`releaseNoticeActive`). A broken feed then costs the in-app install,
  not the news that a version exists. Without this, a release published
  without its feed files would silence every updating app.
- **The quit for an update is announced by Electron, not assumed.** The main
  window hides instead of closing while lastGLANCE keeps running in the
  background. `appUpdater.ts` sets `isQuitting` from Electron's
  `before-quit-for-update` event, which fires when the quit really starts.
  It is not set before calling `quitAndInstall`, which can decline without
  throwing.
- **On Linux the kind of install is established, not read from the app's
  files.** electron-updater picks its Linux class from
  `resources/package-type`, which the deb target writes into the directory
  the AppImage is built from as well. `updateMode` decides from outside: the
  `APPIMAGE` environment variable is an AppImage; otherwise `dpkg-query -S`
  on the running executable (`/opt/lastGLANCE/lastglance`) answering with the
  `lastglance` package is the installed `.deb`; anything else does not update
  itself. `appUpdater.ts` then constructs the class by name.
- **A `.deb` is installed by this code, not by the library, and only when the
  user asks.** electron-updater checks, downloads and verifies; its own
  install is not used, because it runs synchronously (the app freezes behind
  the password prompt) and through a shell. `appUpdaterDeb.ts` runs
  `pkexec apt-get install -y <file>` asynchronously, arguments as arguments.
  `autoInstallOnAppQuit` is off for a `.deb`, and the snapshot says so
  (`installsOnQuit: false`), which changes the wording on the page.
- **What runs as root is checked and found by rules of its own.** The file is
  hashed against the release's checksum again immediately before it is handed
  to `apt`. `pkexec`, `apt-get` and `dpkg-query` are looked for in a fixed
  list of system directories and never on `PATH`, so a directory the user can
  write to cannot supply the program that asks for their password.
- **A dismissed password prompt is not a failure.** `pkexec` exits 126 for
  it; the update goes back to ready with nothing reported. A real failure
  also leaves it ready, with one line of the reason beside the Restart button.
- **The page asks; the main process decides.** Only the main window is
  answered on the `updater:*` channels, and the page never supplies a URL or
  a version: the feed is baked into the build.

## Testing it

Unit tests cover the decisions (`electron/appUpdaterController.test.ts`), the
`.deb` install (`electron/appUpdaterDeb.test.ts`), the packaging
(`electron/updatePackaging.test.ts`, `electron/builderConfig.test.ts`), the
page (`src/hooks/useAppUpdates.test.ts`,
`src/components/DesktopUpdateSection/DesktopUpdateSection.test.ts`,
`src/components/UpdateNotice/UpdateNotice.test.ts`) and the release check
(`scripts/update-metadata-lib.test.js`).

### Against a local feed, without a release

A development run can be pointed at a folder served over loopback. It is
ignored in a packaged app, and accepts loopback addresses only.

1. Put a feed in a folder: an installer (any file will do for the download
   path), and the feed file for your platform (`latest.yml`, `latest-mac.yml`
   or `latest-linux.yml`) naming it with its real size and base64 sha512, and
   a `version` higher than `package.json`'s.
2. Serve it: `python3 -m http.server 8765 --bind 127.0.0.1` in that folder.
3. Run the app: `LASTGLANCE_UPDATE_FEED=http://127.0.0.1:8765/ npm run dev:electron`
   (on Linux also set `APPIMAGE` to the path of any file, to stand in for the
   AppImage being replaced).

The updater's milestones and errors go to `lastglance-startup.log` in the
app's data folder, on every platform and in release builds too. That file is
the first thing to ask for when a user reports an update that did not happen.

### The real thing

An updater can only be proven by updating. The first release that contains
it (call it N) has to be installed by hand like every release before it; the
test is N+1.

1. Dispatch `release-desktop.yml` by hand on the branch. No release is
   touched; it builds every platform and runs `verify-update-metadata --build`
   on each, which is the first check that the Windows and macOS feeds are
   right.
2. Release N as usual. Install it on Windows, on a Mac, as an AppImage, and
   as a `.deb`.
3. Release N+1. Within six hours of it being published (or at once with
   **Check for updates**), each of those should download it and offer the
   restart. On each: restart from the button, and separately quit with an
   update waiting and reopen. The `.deb` differs on purpose: the button brings
   the system's password prompt and the app reopens updated; dismissing the
   prompt leaves the update ready; quitting installs nothing.
4. On Windows also check the window closed to the tray (the tray menu's item),
   and a start at login.
