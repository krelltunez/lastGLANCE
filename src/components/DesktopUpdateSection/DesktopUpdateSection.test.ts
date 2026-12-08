import { describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DesktopUpdateSnapshot } from '@/native/desktop'
import type { AppUpdates } from '@/hooks/useAppUpdates'
import { Segmented } from '@/components/SettingsPanel/controls'
import { DesktopUpdateSection } from './DesktopUpdateSection'
import { updateSectionView } from './updateSectionView'

// Settings → About in a desktop build that updates itself
// (docs/desktop-auto-update.md): the notice for each state of the updater,
// the manual check, and the automatic-download switch. After dayGLANCE's
// DesktopUpdateSection.test.jsx, rendered without a DOM.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars ? `${key}(${Object.values(vars).join(',')})` : key),
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}))

const snapshot = (over: Partial<DesktopUpdateSnapshot> = {}): DesktopUpdateSnapshot => ({
  supported: true, installsOnQuit: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null,
  checkFailed: false, autoDownload: true, currentVersion: '3.3.2', releaseUrl: 'https://example.test/r', ...over,
})

function updates(snap: DesktopUpdateSnapshot | null, over: Partial<AppUpdates> = {}): AppUpdates {
  return {
    supported: true, snapshot: snap, card: null, dismissedVersion: null,
    check: vi.fn(), download: vi.fn(), install: vi.fn(), setAutoDownload: vi.fn(), dismiss: vi.fn(), undismiss: vi.fn(),
    ...over,
  }
}
const html = (snap: DesktopUpdateSnapshot | null, over: Partial<AppUpdates> = {}) =>
  renderToStaticMarkup(createElement(DesktopUpdateSection, { updates: updates(snap, over) }))

// Walks an element tree the component returned, without a DOM.
function findAll(node: ReactNode, match: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(n => findAll(n, match))
  if (!isValidElement(node)) return []
  const el = node as ReactElement<Record<string, unknown>>
  return [...(match(el) ? [el] : []), ...findAll(el.props.children as ReactNode, match)]
}
const click = (u: AppUpdates, attr: string) => {
  const tree = DesktopUpdateSection({ updates: u })
  const [node] = findAll(tree, el => el.type === 'button' && el.props[attr] !== undefined)
  expect(node, attr).toBeDefined()
  ;(node.props.onClick as () => void)()
}

describe('which parts of the section a snapshot shows', () => {
  it('a notice for a state that says or asks something, nothing while idle or current', () => {
    expect(updateSectionView(snapshot({ phase: 'available', version: '3.4.0' }), null)).toMatchObject({ notice: 'available', dismissible: true, busy: false })
    expect(updateSectionView(snapshot({ phase: 'downloading', version: '3.4.0' }), null)).toMatchObject({ notice: 'downloading', dismissible: false, busy: true })
    expect(updateSectionView(snapshot({ phase: 'ready', version: '3.4.0' }), null)).toMatchObject({ notice: 'ready', dismissible: true })
    expect(updateSectionView(snapshot({ phase: 'error', version: '3.4.0' }), null)).toMatchObject({ notice: 'error', dismissible: false })
    expect(updateSectionView(snapshot({ phase: 'idle' }), null)).toMatchObject({ notice: null, status: null })
    expect(updateSectionView(snapshot({ phase: 'current' }), null)).toMatchObject({ notice: null, status: 'current' })
    expect(updateSectionView(snapshot({ phase: 'checking' }), null)).toMatchObject({ notice: null, status: 'checking', busy: true })
  })
  it('an install the package manager is running is shown, dismissed or not, and nothing else can be started', () => {
    const installing = snapshot({ phase: 'installing', version: '3.4.0', installsOnQuit: false })
    expect(updateSectionView(installing, null)).toMatchObject({ notice: 'installing', dismissible: false, busy: true })
    expect(updateSectionView(installing, '3.4.0')).toMatchObject({ notice: 'installing', busy: true })
  })
  it('a dismissed .deb update does not claim to install on quit: it waits', () => {
    expect(updateSectionView(snapshot({ phase: 'ready', version: '3.4.0', installsOnQuit: false }), '3.4.0')).toMatchObject({ notice: null, status: 'ready' })
    expect(updateSectionView(snapshot({ phase: 'ready', version: '3.4.0', installsOnQuit: true }), '3.4.0')).toMatchObject({ notice: null, status: 'installsOnQuit' })
  })
  it('a dismissed version drops to the status line, and only that version', () => {
    expect(updateSectionView(snapshot({ phase: 'ready', version: '3.4.0' }), '3.4.0')).toMatchObject({ notice: null, status: 'installsOnQuit' })
    expect(updateSectionView(snapshot({ phase: 'available', version: '3.4.0' }), '3.4.0')).toMatchObject({ notice: null, status: 'available' })
    expect(updateSectionView(snapshot({ phase: 'ready', version: '3.5.0' }), '3.4.0')).toMatchObject({ notice: 'ready', status: null })
  })
  it('a download or a failure is shown even for a dismissed version', () => {
    expect(updateSectionView(snapshot({ phase: 'downloading', version: '3.4.0' }), '3.4.0').notice).toBe('downloading')
    expect(updateSectionView(snapshot({ phase: 'error', version: '3.4.0' }), '3.4.0').notice).toBe('error')
  })
})

describe('DesktopUpdateSection', () => {
  it('renders nothing where the build does not update itself, or before the first answer', () => {
    expect(html(snapshot(), { supported: false })).toBe('')
    expect(html(snapshot(), { supported: null })).toBe('')
    expect(html(null)).toBe('')
  })

  it('idle: the check button and the switch, no notice', () => {
    const out = html(snapshot())
    expect(out).toContain('data-desktop-update-check')
    expect(out).toContain('settings.updateAutoDownload')
    expect(out).toMatch(/role="radio" aria-checked="true"[^>]*><span[^>]*>settings\.on</)
    expect(out).not.toContain('data-desktop-update-notice')
  })

  it('available: the version, the running version, a download button and the release link', () => {
    const out = html(snapshot({ phase: 'available', version: '3.4.0' }))
    expect(out).toContain('data-desktop-update-notice="available"')
    expect(out).toContain('settings.updateAvailable(3.4.0)')
    expect(out).toContain('settings.updateCurrentVersion(3.3.2)')
    expect(out).toContain('data-desktop-update-download')
    expect(out).toContain('href="https://example.test/r"')
    expect(out).toContain('data-desktop-update-dismiss')
  })

  it('downloading: progress, the check button disabled, nothing to dismiss', () => {
    const out = html(snapshot({ phase: 'downloading', version: '3.4.0', percent: 42 }))
    expect(out).toContain('settings.updateDownloading(3.4.0,42)')
    expect(out).toMatch(/role="progressbar"[^>]*aria-valuenow="42"/)
    expect(out).toContain('width:42%')
    expect(out).toMatch(/data-desktop-update-check="true"[^>]*disabled/)
    expect(out).not.toContain('data-desktop-update-dismiss')
  })

  it('ready: a restart button, and that it installs on quit anyway', () => {
    const out = html(snapshot({ phase: 'ready', version: '3.4.0' }))
    expect(out).toContain('settings.updateReady(3.4.0)')
    expect(out).toContain('settings.updateReadyHint')
    expect(out).not.toContain('settings.updateReadyHintPackage')
    expect(out).not.toContain('data-desktop-update-install-failed')
    expect(out).toContain('data-desktop-update-restart')
    expect(out).toContain('settings.updateAutoDownloadHint')
    expect(out).not.toContain('settings.updateAutoDownloadHintPackage')
  })

  it('installing, where restarting installs it for itself (macOS): that it restarts when ready, no word of a password', () => {
    const out = html(snapshot({ phase: 'installing', version: '3.4.0' }))
    expect(out).toContain('settings.updateInstalling(3.4.0)')
    expect(out).toContain('settings.updateInstallingHintRestart')
    expect(out).not.toMatch(/settings\.updateInstallingHint</)
    expect(out).not.toContain('data-desktop-update-restart')
  })

  it('a failed restart (macOS): the reason and the release page, no word of a .deb', () => {
    const out = html(snapshot({ phase: 'ready', version: '3.4.0', error: 'Code signature did not pass validation' }))
    expect(out).toContain('settings.updateInstallFailedRestart')
    expect(out).not.toMatch(/settings\.updateInstallFailed</)
    expect(out).toMatch(/data-desktop-update-error="true">Code signature did not pass validation</)
    expect(out).toContain('data-desktop-update-restart')
  })

  describe('a .deb, which the system installs behind its password prompt', () => {
    const deb = (over: Partial<DesktopUpdateSnapshot>) => snapshot({ version: '3.4.0', installsOnQuit: false, ...over })

    it('ready: says the system will ask for a password, and never that it installs on quit', () => {
      const out = html(deb({ phase: 'ready' }))
      expect(out).toContain('settings.updateReadyHintPackage')
      expect(out).not.toMatch(/settings\.updateReadyHint</)
      expect(out).toContain('data-desktop-update-restart')
      expect(out).toContain('settings.updateAutoDownloadHintPackage')
      expect(out).not.toMatch(/settings\.updateAutoDownloadHint</)
    })

    it('installing: says to enter the password, with nothing to press', () => {
      const out = html(deb({ phase: 'installing' }))
      expect(out).toContain('data-desktop-update-notice="installing"')
      expect(out).toContain('settings.updateInstallingHint<')
      expect(out).not.toContain('data-desktop-update-restart')
      expect(out).not.toContain('data-desktop-update-dismiss')
      expect(out).toMatch(/data-desktop-update-check="true"[^>]*disabled/)
    })

    it('a failed install: still ready to try again, with apt’s reason and the release page', () => {
      const out = html(deb({ phase: 'ready', error: 'E: Could not get lock /var/lib/dpkg/lock-frontend' }))
      expect(out).toContain('data-desktop-update-notice="ready"')
      expect(out).toContain('settings.updateInstallFailed<')
      expect(out).toMatch(/data-desktop-update-error="true">E: Could not get lock \/var\/lib\/dpkg\/lock-frontend</)
      expect(out).toContain('data-desktop-update-restart')
      expect(out).toContain('href="https://example.test/r"')
    })

    it('dismissed: one quiet line that it is ready, not that it installs on quit', () => {
      const out = html(deb({ phase: 'ready' }), { dismissedVersion: '3.4.0' })
      expect(out).not.toContain('data-desktop-update-notice')
      expect(out).toContain('settings.updateReady(3.4.0)')
      expect(out).not.toContain('settings.updateInstallsOnQuit')
    })
  })

  it('error: the failure, its one line, a retry and the release page', () => {
    const out = html(snapshot({ phase: 'error', version: '3.4.0', error: 'sha512 checksum mismatch' }))
    expect(out).toContain('settings.updateFailed')
    expect(out).toMatch(/data-desktop-update-error="true">sha512 checksum mismatch</)
    expect(out).toContain('data-desktop-update-retry')
    expect(out).toContain('href="https://example.test/r"')
  })

  it('up to date: says so, with when it last checked', () => {
    const out = html(snapshot({ phase: 'current', checkedAt: Date.UTC(2026, 11, 4, 12, 0) }))
    expect(out).toContain('settings.updateUpToDate')
    expect(out).toContain('settings.updateLastChecked(')
    expect(out).toContain('2026')
  })

  it('a dismissed ready version is one quiet line, and the switch shows off when it is off', () => {
    const out = html(snapshot({ phase: 'ready', version: '3.4.0', autoDownload: false }), { dismissedVersion: '3.4.0' })
    expect(out).not.toContain('data-desktop-update-notice')
    expect(out).toContain('settings.updateInstallsOnQuit(3.4.0)')
    expect(out).toMatch(/role="radio" aria-checked="true"[^>]*><span[^>]*>settings\.off</)
  })

  describe('what the buttons do', () => {
    it('Download asks for the download', () => {
      const u = updates(snapshot({ phase: 'available', version: '3.4.0' }))
      click(u, 'data-desktop-update-download')
      expect(u.download).toHaveBeenCalledTimes(1)
    })

    it('Restart asks for the install', () => {
      const u = updates(snapshot({ phase: 'ready', version: '3.4.0' }))
      click(u, 'data-desktop-update-restart')
      expect(u.install).toHaveBeenCalledTimes(1)
    })

    it('Dismiss remembers the version', () => {
      const u = updates(snapshot({ phase: 'ready', version: '3.4.0' }))
      click(u, 'data-desktop-update-dismiss')
      expect(u.dismiss).toHaveBeenCalledWith('3.4.0')
    })

    it('Check for updates forgets a dismissal, so what it finds is shown', () => {
      const u = updates(snapshot({ phase: 'available', version: '3.4.0' }), { dismissedVersion: '3.4.0' })
      click(u, 'data-desktop-update-check')
      expect(u.undismiss).toHaveBeenCalledTimes(1)
      expect(u.check).toHaveBeenCalledTimes(1)
    })

    it('Try again downloads a known version, and checks when none is known', () => {
      const known = updates(snapshot({ phase: 'error', version: '3.4.0', error: 'x' }))
      click(known, 'data-desktop-update-retry')
      expect(known.download).toHaveBeenCalledTimes(1)
      expect(known.check).not.toHaveBeenCalled()
      const unknown = updates(snapshot({ phase: 'error', version: null, error: 'x' }))
      click(unknown, 'data-desktop-update-retry')
      expect(unknown.check).toHaveBeenCalledTimes(1)
    })

    it('the switch sets automatic downloads', () => {
      const u = updates(snapshot({ autoDownload: true }))
      const [segmented] = findAll(DesktopUpdateSection({ updates: u }), el => el.type === Segmented)
      ;(segmented.props.onChange as (v: string) => void)('off')
      expect(u.setAutoDownload).toHaveBeenCalledWith(false)
    })
  })
})
