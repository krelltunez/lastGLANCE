// The Electron desktop shell's bridge, as the renderer sees it
// (docs/desktop-app.md, section 2). The shell's preload (electron/preload.cts)
// exposes one object, `window.lastGlanceDesktop`; on web, Android and iOS there
// is none and `desktopBridge()` is null.
//
// The desktop app is not a Capacitor shell: `Capacitor.isNativePlatform()` and
// `isNativeShell()` stay false there, and each module that needs the shell
// asks `desktopBridge()` explicitly, as modules ask `headlessBridge()` for the
// Android headless refresh. The bridge grows one group per phase, each group
// shaped like the plugin contract it stands in for.

import type { DueWindow } from '@/utils/choreDue'

export type DesktopPlatform = 'darwin' | 'win32' | 'linux'

export interface DesktopInfo {
  platform: DesktopPlatform
  /** The desktop app's version (package.json). */
  version: string
  /** The Mac App Store build: sandboxed, and the only gated desktop build. */
  isMAS: boolean
  /** The OS protects secrets here; false on Linux without a keyring. */
  secureStorage: boolean
}

export interface DesktopShell {
  /** The translated Windows/Linux application menu (macOS keeps the native one). */
  setMenuLabels(labels: Record<string, string>): void
  /** The resolved theme, so the next launch's window paints the right color first. */
  setTheme(dark: boolean): void
  /** Leave native fullscreen; a no-op when the window is not fullscreen. */
  exitFullscreen(): void
  /** One line in the app's log file (lastglance-startup.log), for support. */
  log(message: string): void
  /** Background mode (docs/desktop-app.md, section 7). keepRunning applies on Windows and Linux. */
  getBackgroundSettings(): Promise<DesktopBackgroundSettings | null>
  setBackgroundSettings(patch: Partial<DesktopBackgroundSettings>): Promise<DesktopBackgroundSettings>
  /** The machine woke, the screen unlocked, or the window was shown; returns the unsubscribe. */
  onWake(listener: (why: unknown) => void): () => void
  /** The OS clock (24-hour or not) and first day of the week (0 = Sunday); null where it cannot say. */
  systemFormats(): Promise<{ hour24: boolean | null; weekStart: number | null }>
  /** A newer release with a download for this OS, or null (always null on the MAS build). */
  latestRelease(): Promise<{ version: string; url: string } | null>
  /** The global shortcuts ('' for none); the popup one exists on macOS and Windows only. */
  getShortcuts(): Promise<DesktopShortcuts | null>
  /** Register (or clear, with '') one; `ok` is false when another app holds it. */
  setShortcut(kind: 'popup' | 'window', accelerator: string): Promise<DesktopShortcuts & { ok: boolean }>
}

export interface DesktopShortcuts {
  popup: string
  window: string
  popupSupported: boolean
}

export interface DesktopBackgroundSettings {
  keepRunning: boolean
  openAtLogin: boolean
}

/** A response from the main process, or why no response came (refused, timeout, network). */
export type DesktopHttpResult =
  | { status: number; statusText: string; body: string; headers: Record<string, string> }
  | { error: string }

/** Whether the main process will refuse a URL, and whether a grant could unlock it. */
export type DesktopHttpInspect =
  | { blocked: false }
  | { blocked: true; canGrant: true; origin: string; addresses: string[] }
  | { blocked: true; canGrant: false; origin: string; reason: string }

export interface DesktopHttpGrant {
  origin: string
  grantedAt: string
  addresses: string[]
}

/**
 * The renderer's HTTP (docs/desktop-app.md, section 4), made by the main
 * process with no CORS. A private network address is refused until the user
 * grants its origin through `grant`, which shows a native confirmation.
 */
export interface DesktopHttp {
  request(method: string, url: string, headers: Record<string, string>, body: string | null): Promise<DesktopHttpResult>
  inspect(url: string): Promise<DesktopHttpInspect>
  /** The permission dialog; `labels` is its translated text. */
  grant(url: string, labels: Record<string, string>): Promise<{ ok: boolean; reason?: string }>
  grants(): Promise<DesktopHttpGrant[]>
  revoke(origin: string): Promise<{ ok: boolean }>
}

/**
 * GLANCEvault's real-time push, read by the main process: the VaultSse
 * contract of src/native/vaultSse.ts, as the phone shells implement it.
 */
export interface DesktopVaultSse {
  start(options: { vaultUrl: string; vaultToken: string; accountId: string }): Promise<void>
  stop(): Promise<void>
  /** Every reader message ({type:'open'|'frame'|'closed'|'error'}); returns the unsubscribe. */
  onMessage(listener: (message: unknown) => void): () => void
}

/** The SecureStore contract of src/native/secureStore.ts, over Electron's safeStorage. */
export interface DesktopSecureStore {
  get(options: { key: string }): Promise<{ value: string | null }>
  set(options: { key: string; value: string }): Promise<void>
  delete(options: { key: string }): Promise<void>
}

type DirectAccessReadResult = { kind: 'absent' | 'downloading' | 'error' | 'text'; text?: string; error?: string }
type DirectAccessFolderStatus = { configured: boolean; name: string | null; path: string | null; reachable: boolean }

/**
 * Direct Access: the ANDROID folder contract of src/native/directAccess.ts
 * (electron/directAccess.ts), plus a change event from the folder watcher.
 */
export interface DesktopDirectAccess {
  status(): Promise<DirectAccessFolderStatus>
  pickFolder(): Promise<DirectAccessFolderStatus | { cancelled: true }>
  disconnect(): Promise<void>
  read(): Promise<DirectAccessReadResult>
  write(options: { text: string }): Promise<{ ok: boolean }>
  deleteFile(): Promise<{ ok: boolean }>
  listFiles(options: { rel: string }): Promise<{ names: string[] | null }>
  readFile(options: { rel: string }): Promise<DirectAccessReadResult>
  writeFile(options: { rel: string; text: string }): Promise<{ ok: boolean }>
  deleteFileAt(options: { rel: string }): Promise<{ ok: boolean }>
  makeDir(options: { rel: string }): Promise<{ ok: boolean }>
  /** The folder's snapshot or People file changed on disk; returns the unsubscribe. */
  onChanged(listener: () => void): () => void
}

/** Exports and the pre-restore copy (src/utils/exportFile.ts; electron/files.ts). */
export interface DesktopFiles {
  /** The native save dialog; `saved` is false when the user cancelled. */
  saveText(options: { filename: string; text: string }): Promise<{ saved: boolean }>
  /** Written silently to the app's backups folder. */
  stash(options: { filename: string; text: string }): Promise<void>
}

/**
 * iCloud Drive on macOS (electron/icloud.ts): the ICloudPluginType of
 * src/native/icloud.ts, as the iOS shell implements it, with `onChanged` for
 * its "changed" event. Off macOS `available` is false.
 */
export interface DesktopICloud {
  available(): Promise<{ available: boolean }>
  readFile(options: { path: string; container?: string; allowStale?: boolean }): Promise<DirectAccessReadResult>
  writeFile(options: { path: string; text: string; container?: string; atomic?: boolean }): Promise<{ ok: boolean; error?: string }>
  listFiles(options: { path: string; container?: string }): Promise<{ names: string[] | null }>
  deleteFile(options: { path: string; container?: string }): Promise<{ ok: boolean }>
  makeDir(options: { path: string; container?: string }): Promise<{ ok: boolean }>
  onChanged(listener: () => void): () => void
}

/** A reminder as the main process schedules it (electron/reminderScheduler.ts). */
export interface DesktopReminder {
  id: number
  title: string
  body: string
  at: number
  /** The deep-link token a click opens. */
  open: string | null
  actions: { id: string; title: string; open?: string; command?: { action: string; payload: Record<string, unknown> } }[]
  extra: Record<string, unknown>
}

/** The reminder scheduler in main (docs/desktop-app.md, section 7). */
export interface DesktopNotifications {
  checkPermissions(): Promise<{ display: string }>
  schedule(list: DesktopReminder[]): Promise<number>
  cancel(ids: number[]): Promise<void>
  pending(): Promise<DesktopReminder[]>
}

/** The widget plugin's desktop half: the snapshot the tray shows, and deep links. */
export interface DesktopWidget {
  /** The widget snapshot (src/native/snapshot.ts), as the phones' widgets get it. */
  updateSnapshot(json: string): void
  consumeDeepLink(): Promise<{ deepLink: string | null }>
  /** A deep link is waiting; returns the unsubscribe. */
  onDeepLink(listener: () => void): () => void
}

/** A due chore as the tray shows it (electron/trayModel.ts). */
export interface DesktopTrayChore {
  syncId: string
  name: string
  icon: string | null
  categoryName: string | null
  state: 'overdue' | 'soon' | 'fresh' | 'none'
  lastCompletedAt: string | null
  elapsedDays: number | null
  targetCadenceDays: number | null
  ratio: number | null
  color: string | null
  dueWindow: DueWindow | null
}

/** The snapshot's Reach out row (src/native/peopleSnapshot.ts). */
export interface DesktopTrayPerson {
  syncId: string
  name: string
  ratio: number | null
  color: string
  detail: string
}

/** The snapshot's Coming up row; `on` is the local day, YYYY-MM-DD. */
export interface DesktopTrayDate {
  personSyncId: string
  name: string
  label: string
  on: string
}

export interface DesktopTrayState {
  due: DesktopTrayChore[]
  /** Every chore, for the popup's search. */
  chores: DesktopTrayChore[]
  counts: { overdue: number; soon: number }
  reachOut: DesktopTrayPerson[]
  comingUp: DesktopTrayDate[]
  ready: boolean
  /** The assistant indicator, as in Settings. */
  assistant?: DesktopAssistantIndicator
}

/** The tray popup's calls (src/tray/); main answers them only from the popup window. */
export interface DesktopTray {
  state(): Promise<DesktopTrayState | null>
  complete(syncId: string): void
  /** Show the app, at `chore:<id>`, `person:<id>`, `log:<id>` or `people` when given one it shows, or at `settings:integrations`. */
  open(token: string | null): void
  hide(): void
  onState(listener: (state: unknown) => void): () => void
  /** The popup was just shown; returns the unsubscribe. */
  onShown(listener: () => void): () => void
}

/** A write from outside the window (electron/commandQueue.ts): handleIntent's vocabulary. */
export interface DesktopCommand {
  clientId: string
  action: string
  payload: Record<string, unknown>
  source: 'tray' | 'notification' | 'streamdeck'
  at: string
}

/** The command queue (docs/desktop-app.md, section 10): taken, applied, then acknowledged. */
export interface DesktopCommands {
  take(): Promise<DesktopCommand[]>
  ack(ids: string[]): Promise<void>
  /** A command was queued; returns the unsubscribe. */
  onQueued(listener: () => void): () => void
}

/**
 * In-app purchases on the Mac App Store build (docs/desktop-app.md, section 9):
 * @glance-apps/billing's ElectronBillingApi, which createElectronRendererAdapter
 * drives. Every other desktop build answers as entitled.
 */
export interface DesktopBilling {
  subscriptionStatus(): Promise<{ active: boolean; productId: string | null }>
  subscriptionPurchase(productId: string): Promise<void>
  subscriptionRestore(): Promise<void>
  subscriptionPrices(): Promise<{ yearly: string | null; lifetime: string | null; yearlyTrialDays?: number | null } | null>
  onSubscriptionEvent(listener: (event: never) => void): () => void
  onSubscriptionPricesReady(listener: (prices: never) => void): () => void
}

/** MCP's read tiers (docs/mcp-and-stream-deck.md, 4.4). */
export type DesktopMcpReadTier = 'off' | 'chores' | 'chores_people'

export interface DesktopListenerStatus {
  running: boolean
  /** A bind failure to show (the port is taken), else null. */
  error: string | null
}

/** The Settings view of the local integrations (electron/localIntegrations.ts, integrationsView). */
export interface DesktopLocalIntegrationsView {
  streamDeck: { enabled: boolean; port: number; status: DesktopListenerStatus }
  mcp: {
    readTier: DesktopMcpReadTier
    writesEnabled: boolean
    token: string | null
    port: number
    portOverride: number | null
    endpoint: string
    status: DesktopListenerStatus
    /** Repeated overruns of the write rate limit turned changes off until restart. */
    writesPaused: boolean
  }
  /** The assistant indicator (electron/localIntegrations.ts, assistantIndicator). */
  assistant: DesktopAssistantIndicator
}

/** Red, blue, green, or none: changes paused, changes to undo, server running, off. */
export type DesktopAssistantIndicator = 'off' | 'on' | 'undo' | 'paused'

/** A Settings change; the consent flags are set only by a consent dialog's Accept. */
export type DesktopIntegrationsAction =
  | { type: 'set-mcp-read-tier'; tier: DesktopMcpReadTier; consentConfirmed?: boolean; peopleConsentConfirmed?: boolean }
  | { type: 'set-mcp-writes'; enabled: boolean; writesConsentConfirmed?: boolean }
  | { type: 'rotate-token' }
  | { type: 'set-mcp-port'; port: number | null }
  | { type: 'set-stream-deck'; enabled: boolean }

export type DesktopIntegrationsResult =
  | { ok: true; view: DesktopLocalIntegrationsView }
  | { ok: false; error: string; view: DesktopLocalIntegrationsView | null }

/** The MCP server and Stream Deck switches (docs/mcp-and-stream-deck.md, section 3); main answers only the main window. */
export interface DesktopLocalIntegrations {
  get(): Promise<DesktopLocalIntegrationsView | null>
  transition(action: DesktopIntegrationsAction): Promise<DesktopIntegrationsResult>
  /** The view changed (a transition, a listener started or failed); returns the unsubscribe. */
  onStatus(listener: (view: unknown) => void): () => void
}

/**
 * The page's half of the MCP request bridge (electron/mcpRendererBridge.ts):
 * main asks {id, method, params}, the page answers {id, ok, data | error}.
 * Main takes answers from the main window only.
 */
export interface DesktopMcp {
  /** Returns the unsubscribe. */
  onRequest(listener: (request: unknown) => void): () => void
  respond(response: Record<string, unknown>): void
}

/** What assistants changed this session (electron/mcpJournal.ts): one group per item. */
export interface DesktopMcpJournalSnapshot {
  total: number
  groups: { key: string; label: string; count: number; latestSeq: number }[]
  entries: { seq: number; at: string; tool: string; summary: string; groupKey: string }[]
}

export interface DesktopMcpUndoResult {
  ok: boolean
  undone?: number
  skipped?: { kind: string; reason: string }[]
  error?: string
}

/** The MCP write journal, and undo (docs/mcp-and-stream-deck.md, 4.5). Main answers the main window only. */
export interface DesktopMcpJournal {
  get(): Promise<DesktopMcpJournalSnapshot | null>
  /** Undo one item's changes (a group key), or every change with null. */
  undo(groupKey: string | null): Promise<DesktopMcpUndoResult>
  /** Returns the unsubscribe. */
  onChanged(listener: (snapshot: unknown) => void): () => void
}

/** What "Set up Claude Desktop" did (electron/mcpDesktopSetup.ts). */
export type DesktopClaudeSetupResult =
  | { ok: true; action: 'created' | 'merged'; path: string; backupPath: string | null }
  | { ok: false; reason: 'unsupported_platform' | 'bridge_missing' | 'unreadable' | 'unparseable' | 'write_failed' | 'invalid_sender'; path?: string; manualEntry?: string; error?: string }

/** The Claude Desktop setup (docs/mcp-and-stream-deck.md, section 5). Not on the Mac App Store build. */
export interface DesktopMcpSetup {
  claudeDesktop(): Promise<DesktopClaudeSetupResult>
}

/** Where the in-app updater is (electron/appUpdaterController.ts, UpdatePhase). */
export type DesktopUpdatePhase =
  | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing' | 'current' | 'error'

/** The in-app updater's state, as main reports it (electron/appUpdaterController.ts, UpdateSnapshot). */
export interface DesktopUpdateSnapshot {
  /** This build updates itself. False means the page keeps its release notice. */
  supported: boolean
  /** A downloaded update goes in when the app quits; false for a .deb, which waits for the user. */
  installsOnQuit: boolean
  phase: DesktopUpdatePhase
  /** The newer version, once one is known. */
  version: string | null
  /** Download progress, 0 to 100. */
  percent: number | null
  /** One line of the failure. */
  error: string | null
  /** When a check last completed (epoch ms). */
  checkedAt: number | null
  /** The last check got no answer from the feed: the page runs the release notice as well. */
  checkFailed: boolean
  autoDownload: boolean
  currentVersion: string
  /** The release page for `version`, or the releases list. */
  releaseUrl: string
}

/**
 * The in-app updater of the direct-download builds (docs/desktop-auto-update.md;
 * electron/appUpdater.ts). Main answers the main window only, and the Mac App
 * Store build has nothing behind these channels.
 */
export interface DesktopUpdater {
  get(): Promise<DesktopUpdateSnapshot | null>
  check(): Promise<DesktopUpdateSnapshot | null>
  download(): Promise<DesktopUpdateSnapshot | null>
  /** False when nothing is ready to install. */
  install(): Promise<boolean>
  setAutoDownload(value: boolean): Promise<DesktopUpdateSnapshot | null>
  /** The snapshot changed; returns the unsubscribe. */
  onState(listener: (snapshot: unknown) => void): () => void
}

export interface DesktopBridge {
  info: DesktopInfo
  shell: DesktopShell
  http: DesktopHttp
  vaultSse: DesktopVaultSse
  secureStore: DesktopSecureStore
  directAccess: DesktopDirectAccess
  files: DesktopFiles
  icloud: DesktopICloud
  commands: DesktopCommands
  notifications: DesktopNotifications
  widget: DesktopWidget
  tray: DesktopTray
  billing: DesktopBilling
  localIntegrations: DesktopLocalIntegrations
  mcp: DesktopMcp
  mcpJournal: DesktopMcpJournal
  mcpSetup: DesktopMcpSetup
  updater: DesktopUpdater
}

/**
 * Every bridge method, as `group.method`. The allowlist that
 * electron/bridgeContract.test.ts holds equal to the preload's exposure and to
 * the interfaces above, as HEADLESS_BRIDGE_METHODS is held to HeadlessBridge.kt.
 */
export const DESKTOP_BRIDGE_METHODS = [
  'shell.setMenuLabels',
  'shell.setTheme',
  'shell.exitFullscreen',
  'shell.log',
  'shell.getBackgroundSettings',
  'shell.setBackgroundSettings',
  'shell.onWake',
  'shell.systemFormats',
  'shell.latestRelease',
  'shell.getShortcuts',
  'shell.setShortcut',
  'http.request',
  'http.inspect',
  'http.grant',
  'http.grants',
  'http.revoke',
  'vaultSse.start',
  'vaultSse.stop',
  'vaultSse.onMessage',
  'secureStore.get',
  'secureStore.set',
  'secureStore.delete',
  'directAccess.status',
  'directAccess.pickFolder',
  'directAccess.disconnect',
  'directAccess.read',
  'directAccess.write',
  'directAccess.deleteFile',
  'directAccess.listFiles',
  'directAccess.readFile',
  'directAccess.writeFile',
  'directAccess.deleteFileAt',
  'directAccess.makeDir',
  'directAccess.onChanged',
  'files.saveText',
  'files.stash',
  'icloud.available',
  'icloud.readFile',
  'icloud.writeFile',
  'icloud.listFiles',
  'icloud.deleteFile',
  'icloud.makeDir',
  'icloud.onChanged',
  'commands.take',
  'commands.ack',
  'commands.onQueued',
  'notifications.checkPermissions',
  'notifications.schedule',
  'notifications.cancel',
  'notifications.pending',
  'widget.updateSnapshot',
  'widget.consumeDeepLink',
  'widget.onDeepLink',
  'tray.state',
  'tray.complete',
  'tray.open',
  'tray.hide',
  'tray.onState',
  'tray.onShown',
  'billing.subscriptionStatus',
  'billing.subscriptionPurchase',
  'billing.subscriptionRestore',
  'billing.subscriptionPrices',
  'billing.onSubscriptionEvent',
  'billing.onSubscriptionPricesReady',
  'localIntegrations.get',
  'localIntegrations.transition',
  'localIntegrations.onStatus',
  'mcp.onRequest',
  'mcp.respond',
  'mcpJournal.get',
  'mcpJournal.undo',
  'mcpJournal.onChanged',
  'mcpSetup.claudeDesktop',
  'updater.get',
  'updater.check',
  'updater.download',
  'updater.install',
  'updater.setAutoDownload',
  'updater.onState',
] as const

declare global {
  interface Window {
    lastGlanceDesktop?: unknown
  }
}

const PLATFORMS: readonly string[] = ['darwin', 'win32', 'linux']

function isDesktopBridge(value: unknown): value is DesktopBridge {
  if (!value || typeof value !== 'object') return false
  const b = value as Partial<DesktopBridge>
  return !!b.info && PLATFORMS.includes(b.info.platform as string) && typeof b.shell?.setTheme === 'function'
}

/** The desktop shell's bridge, or null anywhere else (web, PWA, Android, iOS). */
export function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  const candidate = window.lastGlanceDesktop
  return isDesktopBridge(candidate) ? candidate : null
}

export function isDesktop(): boolean {
  return desktopBridge() !== null
}

export function isDesktopMac(): boolean {
  return desktopBridge()?.info.platform === 'darwin'
}

/** A line in the desktop app's log file; a no-op anywhere else. Never throws. */
export function desktopLog(message: string): void {
  try { desktopBridge()?.shell.log?.(message) } catch { /* best-effort */ }
}
