# Releasing the desktop app

How to ship the lastGLANCE desktop app for macOS, Windows and Linux. The design
is in [desktop-app.md](desktop-app.md), sections 9 and 11. The Android and iOS
releases are unchanged and share the version: `package.json` is the single
source.

There are two kinds of desktop build:

| Build | How it ships | Billing |
|---|---|---|
| **Direct**: macOS (Developer ID), Windows, Linux | CI, attached to the GitHub release for a `v*` tag | Free, ungated |
| **Mac App Store** | Built on a Mac, uploaded with Transporter | Gated: the iOS app's products, under Universal Purchase |

## 1. One-time setup

### GitHub secrets (direct macOS build)

Under the repository's Settings → Secrets and variables → Actions. Without them
the macOS build is still produced, but ad-hoc signed: it opens only after
right-click → Open, and Gatekeeper warns.

| Secret | What it is |
|---|---|
| `CSC_LINK` | The **Developer ID Application** certificate and key, exported from Keychain Access as a `.p12`, then base64-encoded (`base64 -i cert.p12 \| pbcopy`) |
| `CSC_KEY_PASSWORD` | The password chosen when exporting the `.p12` |
| `APPLE_ID` | The Apple ID email of the developer account |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password from appleid.apple.com, for the notary service |
| `APPLE_TEAM_ID` | The 10-character Team ID |

These can be the same team's values that dayGLANCE's release workflow uses.

### Apple and RevenueCat (Mac App Store build)

- **Apple Developer, App ID `com.lastglance`:**
  - enable macOS for the App ID;
  - check that both iCloud containers, `iCloud.com.lastglance` and
    `iCloud.com.dayglance`, are assigned to it (the iOS app already uses them);
  - create a **Mac App Store** provisioning profile for it, download it, and save
    it as `electron/lastglance.mas.provisionprofile`. That path is git-ignored;
    `MAC_PROVISIONING_PROFILE` can point elsewhere.
- **Certificates in the Mac's login keychain:** "Apple Distribution" (or "3rd
  Party Mac Developer Application") to sign the app, and "Mac Installer
  Distribution" (or "3rd Party Mac Developer Installer") to sign the `.pkg`.
- **App Store Connect:** add the macOS platform to the existing lastGLANCE app
  record. Universal Purchase then carries `lastglance_pro_annual` and
  `lastglance_pro_lifetime` to the Mac.
- **RevenueCat:** the iOS App Store app's configuration covers Mac receipts
  under Universal Purchase, as it does for dayGLANCE. The Mac app uses the iOS
  public key (`electron/billingConfig.ts`).

## 2. Before tagging

1. Bump `version` in `package.json` as for any release.
2. Run the checks: `npm run lint`, `npm test`, and the desktop smoke test
   (`npm run build:electron:dir && npm run test:electron-smoke`; under
   `xvfb-run` on Linux).
3. To try a packaging change first, run **Release desktop** from the Actions tab
   (Run workflow). A manual run builds all three platforms and uploads the
   files to the run, without touching any release.

## 3. Direct builds

Push the version tag, as for the Android release:

```bash
git tag v3.1.0
```

```bash
git push origin v3.1.0
```

`release-desktop.yml` then builds:

- macOS: `dmg` and `zip`, for Apple silicon and Intel, signed and notarized
  when the secrets are set;
- Windows: the NSIS installer (`.exe`), not code-signed, so SmartScreen warns
  on first run;
- Linux: `AppImage` and `deb`, for x64 and arm64.

It adds the files to the GitHub release for the tag. If that release already
exists (the Android APK's, say), the files are uploaded to it and it stays as
it is; otherwise a draft release is created with them. Write or finish the
release notes there (no em dashes, per CLAUDE.md), and publish.

### Update files

The direct builds update themselves from the release GitHub marks as latest
([desktop-auto-update.md](desktop-auto-update.md)). With the installers the
workflow uploads the feed files (`latest.yml`, `latest-mac.yml`,
`latest-linux.yml`, `latest-linux-arm64.yml`) and the `.blockmap` files, after
checking them with `scripts/verify-update-metadata.mjs` (`--build` on each
build host, `--release` before the release is touched). Into a release that
already exists, the installers go up first and the feed files last, so an app
reading the feed finds every file it names. Within six hours of publishing,
desktop users on an older version download the update and are offered a
restart.

- **The release marked "latest" must be a desktop release.** When publishing a
  release with no desktop files (Android only), untick **Set as the latest
  release**, or every desktop app's update check fails until the next desktop
  release (they fall back to the "is available" notice meanwhile).
- **Never rename, replace or re-upload an asset by hand.** The feed records
  each file's name, size and checksum; a renamed or rebuilt file breaks the
  update for everyone. To fix a release, run the workflow again.

Where the updater cannot run (an unpacked or repackaged build), or while its
feed does not answer, users still see the "lastGLANCE x.y.z is available"
notice: the app checks for the latest published release that has a download
for their OS. A release without desktop files is never announced to them.

### The Stream Deck plugin

The same workflow packs the Stream Deck plugin and adds
`com.lastglance.streamdeck.streamDeckPlugin` to the release. Its version is its
own, not the app's: when the plugin changed, bump `Version` in
`stream-deck-plugin/com.lastglance.streamdeck.sdPlugin/manifest.json` (four
parts, `1.0.1.0`) and `version` in `stream-deck-plugin/package.json` before
tagging.

The Marketplace takes only DRM-protected plugins, and the manifest is what
turns DRM on: `SDKVersion` 3, `UUID` equal to the plugin's identifier, and
`Software.MinimumVersion` 6.9 or later (it is 7.1). Maker Console encrypts the
files when it processes the upload, so the plugin must never read its own
`manifest.json` at runtime or write into its `.sdPlugin` folder (the SDK's
`logs/` is made at runtime and is fine). The GitHub release's
`.streamDeckPlugin` stays unprotected. To publish it on the Elgato
Marketplace, a manual step:

1. Download the `.streamDeckPlugin` from the release and install it on a Mac or
   PC with Stream Deck 7.1 or later; check a Chore key against the running app.
2. Submit it at the Elgato Marketplace's maker portal as a new version of
   lastGLANCE, with the release notes (no em dashes) and, for a new action,
   screenshots of its keys.

## 4. Mac App Store build

On a Mac with the certificates and the provisioning profile from section 1:

```bash
npm ci
```

```bash
npm run build:electron:mas
```

This builds the universal `.pkg` in `dist-app/mas-universal/`, as
`com.lastglance`, sandboxed, with both iCloud containers and in-app purchases.
Its build number is `YYYYMMDD.HHMM`, so every upload is higher than the last
(`BUILD_NUMBER` overrides). Its `Info.plist` answers the export compliance
question (`ITSAppUsesNonExemptEncryption`, false, as for iOS), so the build
does not wait in App Store Connect for it. Before uploading, check it carries nothing the
store build must not (the Claude Desktop setup, docs/mcp-and-stream-deck.md,
section 7):

```bash
node scripts/verify-mas-compileout.mjs --mas dist-app/mas-universal/lastGLANCE.app
```

Then:

1. Upload the `.pkg` with **Transporter**.
2. In App Store Connect, add the build to the macOS version, with the release
   notes (no em dashes), and submit it for review. TestFlight for Mac works
   with the same build.
3. App Review needs a way past the paywall: the reviewer code, as for iOS
   (`npm run reviewer-code`).

## 5. After release

- Download the macOS `dmg` on a Mac that has never run the app. It should open
  without a Gatekeeper warning (signed builds only).
- Check the release has the four `latest*.yml` files and is marked latest.
- On an install of the previous version (Windows, macOS, AppImage, `.deb`),
  use Settings → About → **Check for updates**: it should download the
  release and offer **Restart to update**, and the app should reopen on the
  new version. If it does not, ask for `lastglance-startup.log` from the app's
  data folder.
- In Settings → Integrations → On this computer, turn on AI assistants and
  use **Set up Claude Desktop** (macOS or Windows direct build): Claude Desktop,
  restarted, should list the lastGLANCE tools. The tray popup's dot turns
  green, and blue after an assistant change.
- With Stream Deck on, install the release's `.streamDeckPlugin`: a Chore key
  should show the chore and mark it done.
- On the Mac App Store build, check that the paywall shows App Store prices,
  that a purchase or restore unlocks, and that iCloud reaches both containers
  (desktop-app.md, section 6).
