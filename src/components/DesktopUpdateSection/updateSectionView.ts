import type { DesktopUpdateSnapshot } from '@/native/desktop'

// The rules of Settings → About's update section (DesktopUpdateSection.tsx),
// apart from the component so they are tested without rendering.

export interface UpdateSectionView {
  /** The highlighted box, for a state that has something to say or to ask. */
  notice: 'available' | 'downloading' | 'ready' | 'installing' | 'error' | null
  /** The quiet line beside the Check button. */
  status: 'checking' | 'current' | 'ready' | 'installsOnQuit' | 'available' | null
  dismissible: boolean
  busy: boolean
}

/**
 * Which of the section's parts a snapshot shows. Pure, so the rules are
 * tested without rendering:
 *
 *  - `notice`: the highlighted box, for a state that has something to say or
 *    to ask (an update on offer, a download running, a restart, a failure).
 *    Dismissing hides it for that version only, and only where it was asking.
 *  - `status`: the quiet line beside the Check button. A dismissed update
 *    that is ready says what happens to it: it installs on quit, or (a .deb,
 *    whose install asks for a password) it waits, and a check brings its
 *    Restart button back.
 */
export function updateSectionView(snapshot: Pick<DesktopUpdateSnapshot, 'phase' | 'version' | 'installsOnQuit'>, dismissedVersion: string | null): UpdateSectionView {
  const { phase, version } = snapshot
  const dismissed = !!version && version === dismissedVersion
  let notice: UpdateSectionView['notice'] = null
  if (phase === 'downloading' || phase === 'installing' || phase === 'error') notice = phase
  else if ((phase === 'available' || phase === 'ready') && !dismissed) notice = phase

  let status: UpdateSectionView['status'] = null
  if (phase === 'checking') status = 'checking'
  else if (phase === 'current') status = 'current'
  else if (phase === 'ready' && dismissed) status = snapshot.installsOnQuit === false ? 'ready' : 'installsOnQuit'
  else if (phase === 'available' && dismissed) status = 'available'

  return {
    notice,
    status,
    dismissible: notice === 'available' || notice === 'ready',
    busy: phase === 'checking' || phase === 'downloading' || phase === 'installing',
  }
}
