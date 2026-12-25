// electron-builder.config.cjs, checked without running electron-builder: CI's
// pull-request path never packages, so a malformed config would first meet
// reality at release time. After dayGLANCE's electron/builderConfigSchema.test.ts
// (krelltunez/dayGLANCE@8d72008), which validates against electron-builder's own
// schema for the same reason (an artifactName inside a target entry killed a
// release build with an error pointing at the wrong key).

import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DEEP_LINK_SCHEME } from './deepLink';

const require = createRequire(import.meta.url);
const root = path.resolve(__dirname, '..');

/** A bare specifier's package name: '@scope/name' or 'name'. */
const packageOf = (spec: string) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');

/**
 * The packages main loads at run time: every value import (not `import type`)
 * in electron/*.ts outside the tests, other than electron, node builtins and
 * billing (shipped in part, checked on its own), with their dependencies and
 * peer dependencies followed transitively (optional peers only when installed).
 *
 * `dynamic` adds the packages loaded with `import('name')`: the in-app updater
 * loads electron-updater that way (appUpdater.ts), and ships only in direct
 * builds. `skip` leaves out the modules whose names start with it, as the Mac
 * App Store build leaves out appUpdater*.
 *
 * A dependency is found the way Node finds it, nested copy first. A nested
 * copy (builder-util-runtime's own sax) is named by its path, as the config
 * lists it: electron-builder leaves a nested node_modules out of its parent's
 * pattern (the packaged updater failed to load without builder-util-runtime's sax).
 */
function mainRuntimeClosure({ dynamic = false, skip }: { dynamic?: boolean; skip?: string } = {}): Set<string> {
  const sources = readdirSync(path.join(root, 'electron'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !(skip && f.startsWith(skip)))
    .map((f) => readFileSync(path.join(root, 'electron', f), 'utf-8'));
  const seeds = sources
    .flatMap((src) => [
      ...[...src.matchAll(/^import (?!type )[^'"]*from '([^'.][^']*)'/gm)].map((m) => m[1]),
      ...(dynamic ? [...src.matchAll(/\bimport\('([^'.][^']*)'\)/g)].map((m) => m[1]) : []),
    ])
    .filter((spec) => spec !== 'electron' && !spec.startsWith('node:'))
    .map(packageOf)
    .filter((name) => name !== '@glance-apps/billing');
  const top = path.join(root, 'node_modules');
  const resolve = (name: string, fromDir: string): string => {
    for (let dir = fromDir; dir.startsWith(top); dir = path.dirname(dir)) {
      const candidate = path.join(dir, 'node_modules', name);
      if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    }
    return path.join(top, name);
  };
  const closure = new Set<string>();
  const visited = new Set<string>();
  const queue = seeds.map((name) => path.join(top, name));
  while (queue.length) {
    const dir = queue.shift()!;
    if (visited.has(dir)) continue;
    visited.add(dir);
    // Each by its path under node_modules: a nested copy is listed on its
    // own, since electron-builder does not carry it with its parent.
    closure.add(path.relative(top, dir).split(path.sep).join('/'));
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf-8'));
    // An optional peer (ws's native accelerators) is loaded only if installed; one that is not is not a dependency.
    const optional = new Set(Object.entries(pkg.peerDependenciesMeta ?? {}).filter(([, m]) => (m as { optional?: boolean }).optional).map(([n]) => n));
    const peers = Object.keys(pkg.peerDependencies ?? {}).filter((n) => !optional.has(n) || existsSync(path.join(resolve(n, dir), 'package.json')));
    queue.push(...[...Object.keys(pkg.dependencies ?? {}), ...peers].map((n) => resolve(n, dir)));
  }
  return closure;
}

function loadConfig() {
  delete require.cache[require.resolve('../electron-builder.config.cjs')];
  return require('../electron-builder.config.cjs');
}

/**
 * The node_modules entries of `files`, as patterns. A nested node_modules is
 * shipped as a FileSet (`{ from, to, filter }`), because electron-builder
 * leaves it out of its parent's `node_modules/x/**\/*`: it counts here as the
 * same `node_modules/<path>/**\/*` pattern.
 */
function shippedModules(files: Array<string | { from: string; to: string; filter?: string[] }>): string[] {
  return files
    .map((f) => (typeof f === 'string' ? f : f.from === f.to && f.filter?.join() === '**/*' ? `${f.from}/**/*` : ''))
    .filter((f) => f.startsWith('node_modules/'));
}

describe('electron-builder.config.cjs', () => {
  const config = loadConfig();

  it('validates against electron-builder’s own schema', () => {
    const Ajv = require('ajv');
    const schema = require('app-builder-lib/scheme.json');
    const check = new Ajv({ allErrors: true, strict: false, verbose: true }).compile(schema);
    const ok = check(config);
    const detail = (check.errors ?? [])
      .map((e: { instancePath?: string; dataPath?: string; message?: string }) => `${e.instancePath ?? e.dataPath} ${e.message}`)
      .join('\n');
    expect(ok, detail).toBe(true);
  });

  it('target entries carry only target and arch, the keys the schema allows', () => {
    for (const platform of ['mac', 'win', 'linux']) {
      for (const t of (config[platform]?.target ?? []) as Record<string, unknown>[]) {
        for (const key of Object.keys(t)) {
          expect(['target', 'arch'], `${platform}.target has illegal key "${key}"`).toContain(key);
        }
      }
    }
  });

  it('builds both architectures on macOS and Linux, spelled out', () => {
    // An omitted arch means the build host's only: Linux shipped x64-only
    // that way in dayGLANCE for three releases.
    for (const platform of ['mac', 'linux']) {
      for (const t of config[platform].target as { target: string; arch: string[] }[]) {
        expect(t.arch, `${platform} ${t.target}`).toEqual(['x64', 'arm64']);
      }
    }
  });

  it('ships the renderer bundle and main, and of node_modules only what main imports at run time', () => {
    expect(config.files).toEqual(expect.arrayContaining(['dist/**/*', 'dist-electron/**/*', '!**/*.map', '!node_modules/**/*']));
    const shipped = shippedModules(config.files);
    // @glance-apps/billing ships only its main half, which may import nothing
    // that would then be missing from the package.
    expect(shipped).toEqual(expect.arrayContaining(['node_modules/@glance-apps/billing/package.json', 'node_modules/@glance-apps/billing/dist/electron-main/**/*']));
    const src = readFileSync(path.join(root, 'node_modules/@glance-apps/billing/dist/electron-main/index.js'), 'utf-8');
    const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
    expect(imports.every((m) => m === 'electron' || m.startsWith('node:'))).toBe(true);

    // Every other package main imports ships whole, with everything it imports
    // in turn (dependencies, and peer dependencies, which npm installs): a
    // package left out is a crash at run time that no test before packaging sees.
    const whole = shipped
      .filter((f: string) => !f.startsWith('node_modules/@glance-apps/billing/'))
      .map((f: string) => /^node_modules\/(.+)\/\*\*\/\*$/.exec(f)?.[1] ?? f);
    expect([...whole].sort()).toEqual([...mainRuntimeClosure({ dynamic: true })].sort());
  });

  it('ships the in-app updater’s library only in direct builds, and the Mac App Store build only what the rest of main imports', () => {
    expect(config.files).toContain('node_modules/electron-updater/**/*');
    process.env.LASTGLANCE_APP_ID = 'com.lastglance';
    try {
      const mas = loadConfig();
      const whole = shippedModules(mas.files)
        .filter((f: string) => !f.startsWith('node_modules/@glance-apps/billing/'))
        .map((f: string) => /^node_modules\/(.+)\/\*\*\/\*$/.exec(f)?.[1] ?? f);
      expect([...whole].sort()).toEqual([...mainRuntimeClosure({ skip: 'appUpdater' })].sort());
      expect(whole).not.toContain('electron-updater');
    } finally {
      delete process.env.LASTGLANCE_APP_ID;
    }
  });

  it('ships the MCP bridge on direct macOS and Windows builds, where the setup points Claude at it', () => {
    const bridge = { from: 'node_modules/@glance-apps/mcp-bridge', to: 'mcp-bridge' };
    expect(config.mac.extraResources).toEqual([bridge]);
    expect(config.win.extraResources).toEqual([bridge]);
    expect(config.linux.extraResources).toBeUndefined();
    // The version shipped knows lastGLANCE: --app lastglance, which the entry passes.
    const pkg = JSON.parse(readFileSync(path.join(root, bridge.from, 'package.json'), 'utf-8'));
    expect(pkg.version).toBe('0.2.0');
    expect(readFileSync(path.join(root, bridge.from, 'src/apps.js'), 'utf-8')).toContain("id: 'lastglance'");
    expect(existsSync(path.join(root, bridge.from, 'bridge.js'))).toBe(true);
  });

  it('points at icons that exist', () => {
    for (const icon of [config.mac.icon, config.win.icon, config.linux.icon]) {
      expect(existsSync(path.join(root, icon)), icon).toBe(true);
    }
  });

  it('gives Linux its icon in sizes the icon theme has', () => {
    // electron-builder installs each PNG as it is under hicolor/<size>x<size>/apps.
    // A size the hicolor theme's index does not list is never looked in: the
    // one 1024px PNG shipped that way, and no Linux desktop showed an icon.
    const HICOLOR_APP_SIZES = [16, 22, 24, 32, 36, 48, 64, 72, 96, 128, 192, 256, 512];
    const dir = path.join(root, config.linux.icon);
    expect(statSync(dir).isDirectory(), 'linux.icon is a folder of NxN.png').toBe(true);
    const sizes = readdirSync(dir).map((name) => {
      const size = Number(/^(\d+)x\1\.png$/.exec(name)?.[1]);
      expect(HICOLOR_APP_SIZES, name).toContain(size);
      // Width and height, from the PNG's IHDR: the file is installed under its name's size.
      const png = readFileSync(path.join(dir, name));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], name).toEqual([size, size]);
      return size;
    });
    // A panel's small icon, a menu's, and one large enough for an app grid.
    for (const size of [16, 48, 256]) expect(sizes).toContain(size);
  });

  it('lists every shipped locale in the macOS bundle', () => {
    const locales = readdirSync(path.join(root, 'public/locales')).sort();
    expect(config.mac.electronLanguages).toEqual(locales);
    expect(config.mac.extendInfo.CFBundleLocalizations).toContain('zh-Hans');
  });

  it('answers the export compliance question in the bundle, as the iOS app does', () => {
    // Left out, each Mac App Store upload sits in App Store Connect until the
    // question is answered by hand.
    expect(config.mac.extendInfo.ITSAppUsesNonExemptEncryption).toBe(false);
    expect(readFileSync(path.join(root, 'ios/App/App/Info.plist'), 'utf-8')).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
    // The MAS build's Info.plist is mac's extendInfo with mas's laid over it
    // (seen in a mas build's Info.plist, electron-builder 26.18): the flag
    // arrives from mac unless a mas entry says otherwise.
    process.env.LASTGLANCE_APP_ID = 'com.lastglance';
    try {
      const mas = loadConfig();
      const info = { ...mas.mac.extendInfo, ...(mas.mas.extendInfo ?? {}) };
      expect(info.ITSAppUsesNonExemptEncryption).toBe(false);
    } finally {
      delete process.env.LASTGLANCE_APP_ID;
    }
  });

  it('gives the deb the metadata it fails without', () => {
    expect(config.linux.maintainer).toMatch(/<.+@.+>/);
    expect(config.linux.category).toBeTruthy();
  });

  it('ships the tray icons main loads', () => {
    expect(config.extraResources).toEqual([{ from: 'electron/resources/tray', to: 'tray' }]);
    for (const name of ['trayTemplate.png', 'trayTemplate@2x.png', 'tray.png', 'tray@2x.png']) {
      expect(existsSync(path.join(root, 'electron/resources/tray', name)), name).toBe(true);
    }
  });

  it('signs ad-hoc without a certificate, and notarizes through the afterSign hook', () => {
    expect(config.mac.identity).toBeNull();
    expect(config.mac.hardenedRuntime).toBe(false);
    expect(config.mac.notarize).toBe(false);
    expect(config.afterSign).toBe('./scripts/notarize.cjs');
    expect(existsSync(path.join(root, 'scripts/notarize.cjs'))).toBe(true);
    for (const f of [config.mac.entitlements, config.mas.entitlements, config.mas.entitlementsInherit]) {
      expect(existsSync(path.join(root, f)), f).toBe(true);
    }
  });

  it('with a Developer ID certificate, signs with Hardened Runtime', () => {
    process.env.CSC_LINK = 'x';
    try {
      const signed = loadConfig();
      expect(signed.mac.identity).toBeUndefined();
      expect(signed.mac.hardenedRuntime).toBe(true);
    } finally {
      delete process.env.CSC_LINK;
    }
  });

  it('the MAS build takes the iOS bundle id, a rising build number, and a keychain identity', () => {
    process.env.LASTGLANCE_APP_ID = 'com.lastglance';
    try {
      const mas = loadConfig();
      expect(mas.appId).toBe('com.lastglance');
      expect(mas.mac.identity).toBeUndefined();
      expect(mas.buildVersion).toMatch(/^\d{8}\.\d{4}$/);
      expect(mas.mas.hardenedRuntime).toBe(false);
      expect(mas.mas.provisioningProfile).toBe('electron/lastglance.mas.provisionprofile');
      // No bridge on MAS: the mac options it merges over carry none.
      expect(mas.mac.extraResources).toEqual([]);
      expect(mas.mas.extraResources).toBeUndefined();
      // The Claude Desktop setup stays out of the MAS package, at the top level where negations compose.
      expect(mas.files).toEqual(expect.arrayContaining(['!dist-electron/mcpDesktopSetup*', '!dist-electron/mcpDesktopConfig*']));
      expect(mas.mas.files).toBeUndefined();
    } finally {
      delete process.env.LASTGLANCE_APP_ID;
    }
    expect(config.buildVersion).toBeUndefined();
    expect(config.files.some((f: unknown) => typeof f === 'string' && f.includes('mcpDesktop'))).toBe(false);   // direct builds carry it
  });

  it('gives the MAS app the sandbox, both iCloud containers, and nothing it does not use', () => {
    const plist = readFileSync(path.join(root, 'electron/entitlements.mas.plist'), 'utf-8');
    for (const key of [
      'com.apple.security.app-sandbox', 'com.apple.security.network.client', 'com.apple.security.network.server',
      'com.apple.security.files.user-selected.read-write', 'com.apple.security.files.bookmarks.app-scope',
      'iCloud.com.lastglance', 'iCloud.com.dayglance', 'CloudDocuments',
    ]) expect(plist, key).toContain(key);
    // Apple Pay's entitlement fails App Store validation on macOS. The server
    // entitlement is the MCP and Stream Deck listeners', on 127.0.0.1 only.
    expect(plist).not.toContain('<key>com.apple.security.in-app-payments</key>');
    const inherit = readFileSync(path.join(root, 'electron/entitlements.mas.inherit.plist'), 'utf-8');
    expect(inherit).toContain('com.apple.security.inherit');
  });

  it('keeps the provisioning profile out of git', () => {
    expect(readFileSync(path.join(root, '.gitignore'), 'utf-8')).toContain('electron/*.provisionprofile');
  });

  it('registers the lastglance:// scheme the app handles', () => {
    expect(config.protocols).toEqual([{ name: 'lastGLANCE', schemes: [DEEP_LINK_SCHEME] }]);
  });

  it('keeps the Android application id for direct builds', () => {
    expect(config.appId).toBe('com.lastglance.app');
  });
});
