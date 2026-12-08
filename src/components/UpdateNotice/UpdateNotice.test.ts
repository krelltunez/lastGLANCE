import { describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { UpdateNotice } from './UpdateNotice'
import type { UpdateCard } from '@/hooks/useAppUpdates'

// The corner card: the release notice's link to the release page, or the
// in-app updater's pointer to Settings → About (docs/desktop-auto-update.md).
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, vars?: Record<string, unknown>) => (vars ? `${key}(${Object.values(vars).join(',')})` : key) }),
}))

function findAll(node: ReactNode, match: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(n => findAll(n, match))
  if (!isValidElement(node)) return []
  const el = node as ReactElement<Record<string, unknown>>
  return [...(match(el) ? [el] : []), ...findAll(el.props.children as ReactNode, match)]
}

const render = (card: UpdateCard) => renderToStaticMarkup(createElement(UpdateNotice, { card, onDismiss: () => {}, onOpenUpdater: () => {} }))

describe('UpdateNotice', () => {
  it('the release notice: the version and a download of the release page', () => {
    const out = render({ source: 'release', version: '3.4.0', url: 'https://example.test/r' })
    expect(out).toContain('data-update-card="release"')
    expect(out).toContain('update.available(3.4.0)')
    expect(out).toContain('update.download')
    expect(out).not.toContain('update.details')
  })

  it('the updater: what is waiting, and Details rather than a download page', () => {
    expect(render({ source: 'updater', version: '3.4.0', phase: 'available' })).toContain('update.available(3.4.0)')
    expect(render({ source: 'updater', version: '3.4.0', phase: 'ready' })).toContain('update.ready(3.4.0)')
    const installing = render({ source: 'updater', version: '3.4.0', phase: 'installing' })
    expect(installing).toContain('update.installing(3.4.0)')
    expect(installing).toContain('update.details')
    expect(installing).not.toContain('update.download')
  })

  it('Details opens the updater, and the X dismisses', () => {
    const onOpenUpdater = vi.fn()
    const onDismiss = vi.fn()
    const tree = UpdateNotice({ card: { source: 'updater', version: '3.4.0', phase: 'ready' }, onDismiss, onOpenUpdater })
    const [details, close] = findAll(tree, el => el.type === 'button')
    ;(details.props.onClick as () => void)()
    expect(onOpenUpdater).toHaveBeenCalledTimes(1)
    ;(close.props.onClick as () => void)()
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
