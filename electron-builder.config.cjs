// electron-builder config for the lastGLANCE desktop app (docs/desktop-app.md,
// section 11). After dayGLANCE's electron-builder.config.cjs
// (krelltunez/dayGLANCE@8d72008), whose comments explain the lessons kept here.
//
// Signing is driven by the environment:
//
//   Developer ID (release-desktop.yml, or locally with these set):
//     CSC_LINK, CSC_KEY_PASSWORD      the Developer ID Application .p12
//     APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID  for notarization
//   With no CSC_LINK, macOS builds are ad-hoc signed by the afterPack hook (an
//   "unidentified developer" prompt instead of a hard "damaged" block).
//
//   Mac App Store (npm run build:electron:mas, built locally and uploaded with
//   Transporter; docs/releasing-desktop.md): the "Apple Distribution" (or "3rd
//   Party Mac Developer Application") and "Mac Installer Distribution"
//   certificates in the login keychain, and the provisioning profile at
//   electron/lastglance.mas.provisionprofile (git-ignored) or wherever
//   MAC_PROVISIONING_PROFILE points.

const { readdirSync } = require('node:fs');
const path = require('node:path');

// The shipped languages, read from where i18n loads them, so a new locale
// reaches the macOS bundle metadata with nothing else to remember.
const SHIPPED_LANGUAGES = readdirSync(path.join(__dirname, 'public', 'locales'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

// Apple's spelling where it differs from ours (CFBundleLocalizations only).
const APPLE_LANGUAGE_IDS = { 'zh-CN': 'zh-Hans' };

const hasCert = Boolean(process.env.CSC_LINK);
// The MAS script is the only thing that sets LASTGLANCE_APP_ID, so it marks a
// MAS build. Such a build signs from the keychain (no CSC_LINK) and must never
// inherit the ad-hoc `identity: null` below, which would skip signing.
const isMasBuild = process.env.LASTGLANCE_APP_ID === 'com.lastglance';

// The MCP bridge (docs/mcp-and-stream-deck.md, section 5) rides along into
// Resources/mcp-bridge on direct macOS and Windows builds, where "Set up
// Claude Desktop" points Claude at it (mcpDesktopConfig.ts, bridgeScriptPath).
// Never on the Mac App Store build (the app must not install or run code
// there), never on Linux (no Claude Desktop; an AppImage's path changes every
// launch). extraResources is per platform, so each declares it: a platform
// that forgets ships a button pointing at nothing (dayGLANCE's Windows build
// once did; the handler now refuses with bridge_missing).
const MCP_BRIDGE_RESOURCE = { from: 'node_modules/@glance-apps/mcp-bridge', to: 'mcp-bridge' };

// CFBundleVersion for App Store uploads, which must strictly increase:
// YYYYMMDD.HHMM from the build time (BUILD_NUMBER overrides). The marketing
// version stays package.json's. Set on MAS builds only.
function masBuildVersion() {
  if (process.env.BUILD_NUMBER) return process.env.BUILD_NUMBER;
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.${p(d.getHours())}${p(d.getMinutes())}`;
}

/** @type {import('electron-builder').Configuration} */
// Packages main imports at run time, with everything they import in turn: the
// MCP host kit and the SDK it serves (docs/mcp-and-stream-deck.md, 4.1), and
// the Stream Deck listener's WebSocket server (6.1).
const MAIN_RUNTIME_PACKAGES = [
  '@glance-apps/mcp-host',
  '@modelcontextprotocol/server',
  '@modelcontextprotocol/node',
  '@modelcontextprotocol/core',
  '@hono/node-server',
  'hono',
  'zod',
  // The Stream Deck listener (streamDeckServer.ts). Its two optional native
  // peers (bufferutil, utf-8-validate) are not installed and not needed.
  'ws',
];

// The in-app updater's library (electron/appUpdater.ts loads it dynamically;
// docs/desktop-auto-update.md) with everything it loads in turn. Direct builds
// only: the Mac App Store delivers its own updates and rejects an app that
// carries another mechanism, so the store package has none of it.
// builderConfig.test.ts holds these lists to the library's dependency closure.
const UPDATER_RUNTIME_PACKAGES = [
  'electron-updater',
  'builder-util-runtime',
  'debug',
  'ms',
  'fs-extra',
  'graceful-fs',
  'jsonfile',
  'universalify',
  'js-yaml',
  'argparse',
  'lazy-val',
  'lodash.escaperegexp',
  'lodash.isequal',
  'tiny-typed-emitter',
];
// The versions npm nested inside a package rather than at the top level
// (electron-updater's semver, builder-util-runtime's sax). A `node_modules/x/**/*`
// pattern does not reach a node_modules folder inside x, so each is copied by
// a file set of its own: without sax the packaged updater did not load.
const UPDATER_NESTED_PACKAGES = [
  'electron-updater/node_modules/semver',
  'builder-util-runtime/node_modules/sax',
];

module.exports = {
  // com.lastglance.app matches Android. The MAS build switches to
  // com.lastglance, the iOS bundle id, for Universal Purchase. appId is global
  // (there is no per-target override), hence the environment switch.
  appId: process.env.LASTGLANCE_APP_ID || 'com.lastglance.app',
  ...(isMasBuild ? { buildVersion: masBuildVersion() } : {}),
  productName: 'lastGLANCE',
  copyright: 'Copyright © 2026 GLANCE Apps',
  afterPack: './scripts/codesign-ad-hoc.cjs',
  // Notarizes a Developer ID build; a no-op without CSC_LINK and for MAS.
  afterSign: './scripts/notarize.cjs',
  // No native runtime dependency ships (see files), so there is nothing for
  // @electron/rebuild to compile.
  npmRebuild: false,
  directories: {
    buildResources: 'electron/resources',
    output: 'dist-app',
  },
  // The renderer is one Vite bundle, so its dependencies are already inside
  // dist/ and node_modules is left out. Main is compiled by tsc, not bundled,
  // so what main imports ships beside it: MAIN_RUNTIME_PACKAGES, the MCP
  // server's closure (docs/mcp-and-stream-deck.md, 4.1). builderConfig.test.ts
  // computes that closure from main's imports and holds this list to it.
  // Sourcemaps stay out of the package.
  // lastglance:// (docs/desktop-app.md, section 8): CFBundleURLTypes on macOS,
  // the registry on Windows (NSIS), and the .desktop MimeType on Linux, which
  // the deb registers on install and an AppImage only once integrated.
  protocols: [{ name: 'lastGLANCE', schemes: ['lastglance'] }],
  //
  // The one exception is @glance-apps/billing's main-process half (MAS billing,
  // electron/billingConfig.ts), which imports only electron and node builtins.
  files: [
    'dist/**/*',
    'dist-electron/**/*',
    '!**/*.map',
    '!node_modules/**/*',
    'node_modules/@glance-apps/billing/package.json',
    'node_modules/@glance-apps/billing/dist/electron-main/**/*',
    ...MAIN_RUNTIME_PACKAGES.map((name) => `node_modules/${name}/**/*`),
    ...(isMasBuild ? [] : UPDATER_RUNTIME_PACKAGES.map((name) => `node_modules/${name}/**/*`)),
    ...(isMasBuild ? [] : UPDATER_NESTED_PACKAGES.map((rel) => ({ from: `node_modules/${rel}`, to: `node_modules/${rel}`, filter: ['**/*'] }))),
    // The Claude Desktop setup is left out of the Mac App Store build
    // (docs/mcp-and-stream-deck.md, section 7: the app must not install or run
    // code there). Top-level negations: a per-target files array is a separate
    // matcher whose negations do not compose (dayGLANCE's finding).
    //
    // The in-app updater (electron/appUpdater*.ts) is excluded the same way,
    // with the library it drives: the Mac App Store delivers its own updates.
    // main.ts loads the module dynamically, so its absence is a no-op
    // (docs/desktop-auto-update.md).
    ...(isMasBuild ? [
      '!dist-electron/mcpDesktopSetup*',
      '!dist-electron/mcpDesktopConfig*',
      '!dist-electron/appUpdater*',
      '!**/node_modules/electron-updater/**',
    ] : []),
  ],
  // Where the in-app updater looks for a newer version: this repository's
  // GitHub releases. Declaring it does two things at build time, and neither
  // is an upload (CI passes --publish never; the release job attaches the
  // files). It writes resources/app-update.yml into the app, which is how the
  // packaged updater knows the feed, and it writes the update metadata beside
  // the installers: latest.yml (Windows), latest-mac.yml, latest-linux.yml and
  // latest-linux-arm64.yml. Those name each installer with its size and
  // sha512, and the release must carry them or installed apps cannot update
  // (docs/releasing-desktop.md).
  //
  // null for the Mac App Store build: no feed is written into that bundle.
  publish: isMasBuild ? null : { provider: 'github', owner: 'krelltunez', repo: 'lastGLANCE' },
  // The tray icons (section 7), outside the asar so nativeImage reads them
  // from process.resourcesPath/tray.
  extraResources: [{ from: 'electron/resources/tray', to: 'tray' }],
  mac: {
    // mas options merge over these and arrays concatenate, so a mas section
    // could not take the bridge back out: it is left out here instead.
    extraResources: isMasBuild ? [] : [MCP_BRIDGE_RESOURCE],
    // null: ad-hoc (no certificate); undefined: electron-builder picks the
    // Developer ID identity when CSC_LINK is set.
    identity: hasCert || isMasBuild ? undefined : null,
    hardenedRuntime: hasCert,
    // Notarization is the afterSign hook's job (scripts/notarize.cjs).
    notarize: false,
    entitlements: 'electron/entitlements.mac.plist',
    entitlementsInherit: 'electron/entitlements.mac.plist',
    category: 'public.app-category.productivity',
    icon: 'electron/resources/icon-mac.png',
    // Only the shipped languages' .lproj folders survive; Apple reads the
    // folders as the app's languages (dayGLANCE's listing once claimed 50+).
    electronLanguages: SHIPPED_LANGUAGES,
    extendInfo: {
      CFBundleLocalizations: SHIPPED_LANGUAGES.map((l) => APPLE_LANGUAGE_IDS[l] || l),
      // Export compliance, as the iOS app declares it (ios/App/App/Info.plist).
      // Without it every Mac App Store upload waits in App Store Connect for
      // the encryption question to be answered by hand. The MAS build's
      // Info.plist takes these keys too: electron-builder lays mas's options
      // over mac's, so an extendInfo under mas would add to this one, and win
      // on a key they share (seen in a mas build's Info.plist, 26.18).
      ITSAppUsesNonExemptEncryption: false,
    },
    target: [
      { target: 'dmg', arch: ['x64', 'arm64'] },
      { target: 'zip', arch: ['x64', 'arm64'] },
    ],
  },
  // The Mac App Store build: sandboxed, so no Hardened Runtime; a universal
  // .pkg (the script passes --mac mas --universal).
  mas: {
    type: 'distribution',
    hardenedRuntime: false,
    entitlements: 'electron/entitlements.mas.plist',
    entitlementsInherit: 'electron/entitlements.mas.inherit.plist',
    provisioningProfile: process.env.MAC_PROVISIONING_PROFILE || 'electron/lastglance.mas.provisionprofile',
    category: 'public.app-category.productivity',
  },
  win: {
    extraResources: [MCP_BRIDGE_RESOURCE],
    icon: 'electron/resources/icon.png',
    target: [{ target: 'nsis' }],
  },
  nsis: {
    // No spaces in the installer's name, and that is load-bearing for updates.
    // The default is "lastGLANCE Setup 3.3.2.exe". GitHub renames an uploaded
    // asset with spaces (to lastGLANCE.Setup.3.3.2.exe), while latest.yml,
    // written at build time, would name it lastGLANCE-Setup-3.3.2.exe: the
    // updater would then ask for a file the release does not have. This
    // pattern is the name the release assets have always ended up with, so the
    // file, latest.yml and the published asset agree, and existing download
    // links keep working.
    artifactName: '${productName}.Setup.${version}.${ext}',
  },
  // The AppImage's own options: forces the arch into every AppImage name (x64
  // otherwise loses its suffix and gets downloaded onto ARM), without renaming
  // the deb, which keeps Debian's name_version_arch.deb.
  appImage: {
    artifactName: '${productName}-${version}-${arch}.${ext}',
  },
  linux: {
    // category is REQUIRED (no mapping exists for the mac category; the app
    // lands in "Other"), icon avoids the generic Electron icon, and the
    // description becomes the launcher tooltip.
    category: 'Office',
    description: 'When did you last...? A last-done tracker for the things that matter.',
    // A folder of NxN.png, not one PNG: electron-builder installs each file as
    // it is under hicolor/<its size>/apps and resizes nothing. The 1024px
    // icon.png landed in hicolor/1024x1024, a folder the theme's index does not
    // list, so a desktop found no icon for the menu entry, the dock or the
    // window (dayGLANCE's 512px icon was found). scripts/gen-desktop-icons.mjs
    // writes the folder.
    icon: 'electron/resources/icons',
    // Names the installed .desktop file for desktopName (package.json,
    // lastglance.desktop) and writes the same name as StartupWMClass, which is what
    // Electron gives the running window as its X11 class and Wayland app_id.
    // Without it StartupWMClass was the productName, which differs in case, so
    // a desktop could not tie the window to its menu entry.
    syncDesktopName: true,
    desktop: {
      entry: {
        Keywords: 'chores;tracker;household;habits;people;contacts;journal;',
      },
    },
    // Required by the deb target, which fails the build without it. Public
    // project contact: it ships inside every package.
    maintainer: 'GLANCE Apps <hello@glance-apps.com>',
    // The arch list is explicit: the default is only the build host's arch.
    // Cross-packaging arm64 on x64 is sound while no runtime dependency is
    // native (none ship; see files above).
    target: [
      { target: 'AppImage', arch: ['x64', 'arm64'] },
      { target: 'deb', arch: ['x64', 'arm64'] },
    ],
  },
};
