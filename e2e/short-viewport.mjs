#!/usr/bin/env node
// Short viewports and folds, measured in a real browser: jsdom has no layout,
// so the unit tests cannot see a button pushed off the screen. The harshest
// shape is the Clicks Communicator's, a normal phone's width and half its
// height; every foldable is an easier version of it.
//
//   - at each short size, in every language: the header stays small and fits,
//     the floating buttons are one row, reminders stay on the screen, and the
//     log sheet, its clock, search and the journal can all be used;
//   - across a fold, which is a resize with the page mounted: a half-filled
//     form keeps its text, the clock redraws, the year strip still shows its
//     newest weeks, the open tab is on screen and no cards overlap;
//   - at a phone's full height, under each kind of status bar: the logo clears
//     it, with no band of empty space between them in the phone apps;
//   - in each pose of an iPhone Duo and on an iPhone on its side: nothing to
//     press is under the strip at the side, and the forms fit above the keys.
//
// Usage: npm run test:short-viewport. Starts its own dev server. CHROME_PATH
// names a Chromium; without it playwright-core looks for its own.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { readdirSync } from 'node:fs'

const SHORT = [[360, 427], [393, 465], [365, 365], [844, 390]]
const DUO_OUTER = [466, 678]
const FOLD_COVER = { width: 393, height: 851 }
const FOLD_INNER = { width: 1092, height: 984 }
// [name, width, height, insets top/right/bottom/left], as the simulator gives them.
const SIDE_STRIP = [
  ['Duo folded', 466, 678, 0, 84, 34, 0],
  ['Duo folded, on its left', 678, 466, 0, 84, 34, 0],
  ['Duo folded, on its right', 678, 466, 0, 0, 34, 84],
  ['Duo open', 951, 669, 0, 84, 34, 0],
  ['Duo open, upright', 669, 951, 82, 0, 34, 0],
  ['iPhone on its side', 852, 393, 0, 59, 21, 59],
]
// The same with the keyboard up: what is left of the page's height.
const KEYBOARD = [[466, 306, 84], [678, 168, 84]]
const LOCALES = readdirSync(new URL('../public/locales/', import.meta.url), { withFileTypes: true })
  .filter(d => d.isDirectory()).map(d => d.name)

const failures = []
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

const server = await createServer({ server: { port: 5197, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
await server.listen()
const url = 'http://localhost:5197/'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] })

async function open(width, height, locale = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true })
  await context.addInitScript(lng => {
    localStorage.setItem('lg-welcome-dismissed', '1')
    localStorage.setItem('i18nextLng', lng)
  }, locale)
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => check(false, `page error: ${e.message}`))
  await page.goto(url)
  await page.locator('[data-cat-tab-id]').first().waitFor({ state: 'attached', timeout: 60000 })
  return { context, page }
}

/** Every chore long overdue and announced, with a year of history behind it; or, with no cadence, just the history. */
async function makeOverdue(page, cadence = 2) {
  await page.evaluate(async cadence => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('lastglance'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
    })
    const tx = db.transaction(['chores', 'completionEvents'], 'readwrite')
    const store = tx.objectStore('chores')
    store.getAll().onsuccess = e => {
      for (const c of e.target.result) {
        store.put({ ...c, notify_when_overdue: true, target_cadence_days: cadence, seasonal_start: null, seasonal_end: null })
      }
      const events = tx.objectStore('completionEvents')
      events.clear()
      for (const c of e.target.result) {
        for (let d = 10; d < 360; d += 10) {
          events.add({ sync_id: crypto.randomUUID(), chore_id: c.id, completed_at: new Date(Date.now() - d * 864e5).toISOString(), note: null, source: 'manual', completed_by_user_sync_id: null })
        }
      }
    }
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error) })
    db.close()
  }, cadence)
  await page.reload()
  await page.locator(cadence ? '[data-toast]' : '[data-chore-row]:visible').last().waitFor()
  await settle(page)
}

const settle = page => page.waitForTimeout(500)
const openLog = async page => {
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('[data-chore-row]')].find(e => e.offsetWidth > 0)
    row.click()
  })
  await page.locator('[data-log-sheet]').waitFor()
  await settle(page)
}
/** On the screen, whole, once scrolled to. */
const reachable = (page, locator) => locator.evaluate(async el => {
  el.scrollIntoView({ block: 'center' })
  await new Promise(r => requestAnimationFrame(r))
  const r = el.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return r.top >= 0 && r.bottom <= innerHeight + 1 && el.contains(hit)
})
/** Seen where it is, from its top edge to its bottom one, with nothing over it. */
const uncovered = locator => locator.evaluate(el => {
  const r = el.getBoundingClientRect()
  return [r.top + 4, r.bottom - 4].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)))
})
const inside = (page, locator) => locator.evaluate(el => {
  const r = el.getBoundingClientRect()
  return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
})
const stripAtEnd = page => page.locator('[data-year-strip]').evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 2)

async function shortScreen([w, h]) {
  const at = `${w}x${h}`
  const { context, page } = await open(w, h)
  await makeOverdue(page)

  const fabs = await page.locator('[data-fabs] button').evaluateAll(els => els.map(e => e.getBoundingClientRect()).map(r => r.top + r.height / 2))
  check(fabs.length >= 4 && Math.max(...fabs) - Math.min(...fabs) < 2, `${at}: the floating buttons are one row`)
  const toasts = page.locator('[data-toast]:visible')
  check(await toasts.count() === 1 && await inside(page, toasts.first()), `${at}: one reminder shows, whole`)
  // The rest wait behind it: close them all to reach the page.
  while (await toasts.count()) { await toasts.last().locator('button').last().click(); await page.waitForTimeout(350) }

  await openLog(page)
  check(await reachable(page, page.locator('[data-log-submit]')), `${at}: the log button can be reached`)
  check(await reachable(page, page.locator('[data-log-sheet] [data-completion]').last()), `${at}: the oldest completion can be reached`)
  await page.locator('[data-date-trigger]').click()
  check(await reachable(page, page.locator('[data-log-submit]')), `${at}: the log button can be reached with the calendar open`)
  await page.locator('[data-date-today]').click()
  await page.locator('[data-time-trigger]').click()
  check(await inside(page, page.locator('[data-clock-picker]')), `${at}: the clock fits`)
  await page.keyboard.press('Escape')
  await page.locator('[data-clock-picker]').waitFor({ state: 'detached' })
  await page.locator('[data-snooze-open]').click()
  check(await reachable(page, page.locator('[data-snooze-custom]')), `${at}: the snooze can be reached`)
  await page.locator('[data-snooze-days="3"]').click()
  check(await reachable(page, page.locator('[data-due-status]:visible button')), `${at}: a snoozed chore says so, and can be un-snoozed`)
  await page.keyboard.press('Escape')
  await page.locator('[data-log-sheet]').waitFor({ state: 'detached' })

  await makeOverdue(page, null)
  await openLog(page)
  await page.locator('[data-plan-open]').click()
  check(await reachable(page, page.locator('[data-plan-save]')), `${at}: a planned date can be saved with its calendar open`)
  await page.locator('[data-plan-save]').click()
  check(await reachable(page, page.locator('[data-due-status]:visible button')), `${at}: a planned chore says so, and can be cleared`)
  await page.keyboard.press('Escape')
  await page.locator('[data-log-sheet]').waitFor({ state: 'detached' })
  await page.waitForTimeout(500)

  await page.evaluate(() => dispatchEvent(new Event('lg:open-search')))
  await page.locator('[data-search-panel] input').fill('a')
  check(await inside(page, page.locator('[data-search-panel]')), `${at}: search results fit`)
  await page.keyboard.press('Escape')
  await page.locator('[data-search-panel]').waitFor({ state: 'detached' })

  await page.keyboard.press('j')
  const journal = page.locator('[data-journal-scroll]')
  await journal.waitFor({ state: 'attached' })
  // Until its entries load, the sheet is only as tall as its filters.
  await journal.locator('.sticky').first().waitFor()
  check(await journal.evaluate(el => el.clientHeight) >= h * 0.7, `${at}: the journal scrolls in most of the screen`)
  await context.close()
}

async function headerInEveryLanguage() {
  const { context, page } = await open(360, 427)
  for (const lng of LOCALES) {
    await context.addInitScript(l => localStorage.setItem('i18nextLng', l), lng)
    await page.reload()
    await page.locator('[data-cat-tab-id]').first().waitFor({ state: 'attached' })
    const m = await page.evaluate(() => {
      const header = document.querySelector('header')
      const [left, right] = [header.children[0], header.children[1]].map(e => e.getBoundingClientRect())
      const nav = header.querySelector('nav > div').getBoundingClientRect()
      return { height: header.offsetHeight, gap: right.left - Math.max(left.right, nav.right), over: document.documentElement.scrollWidth - innerWidth, right: right.right }
    })
    check(m.height <= 80 && m.gap >= 0 && m.right <= 360 && m.over <= 0, `360x427 ${lng}: the header is ${m.height}px and nothing in it meets (gap ${Math.round(m.gap)}px)`)
  }
  await context.close()
}

// The page's top inset: none (Android's WebView before 140 starts the page
// below the bar), Android's bar, an iPhone's with a button, a notch, an island.
async function underTheStatusBar() {
  const { context, page } = await open(393, 851)
  const cdp = await context.newCDPSession(page)
  const gap = async inset => {
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: inset, topMax: inset } })
    await settle(page)
    return page.locator('header h1').evaluate((el, top) => Math.round(el.getBoundingClientRect().top - top), inset)
  }
  check(await gap(0) === 24, 'web: the logo keeps its margin from the top of the page')
  await page.evaluate(() => document.documentElement.classList.add('native'))
  for (const inset of [0, 20, 24, 47, 52, 59]) {
    const px = await gap(inset)
    check(px >= 6 && px <= 8, `app, ${inset}px inset: the logo starts ${px}px below the status bar`)
  }
  await context.close()
}

const setInsets = async (page, [top, right, bottom, left]) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, topMax: top, right, rightMax: right, bottom, bottomMax: bottom, left, leftMax: left } })
  await page.evaluate(() => document.documentElement.classList.add('native'))
  await settle(page)
}
/** What can be pressed on the screen but lies outside the safe area. */
const underTheEdges = (page, root, [top, right, bottom, left]) => page.evaluate(([sel, t, r, b, l]) =>
  [...document.querySelectorAll(sel)].flatMap(e => [...e.querySelectorAll('button, input, select, textarea, a')])
    .filter(e => e.offsetWidth > 0 && getComputedStyle(e).pointerEvents !== 'none')
    .map(e => [e.getAttribute('aria-label') || e.textContent.trim() || e.tagName, e.getBoundingClientRect()])
    .filter(([, q]) => q.top < t - 1 || q.left < l - 1 || q.right > innerWidth - r + 1 || q.bottom > innerHeight - b + 1)
    .map(([name]) => name), [root, top, right, bottom, left])

async function sideStrip([name, w, h, ...insets]) {
  const { context, page } = await open(w, h)
  await setInsets(page, insets)
  const clear = async (root, what, edges = insets) => {
    const under = await underTheEdges(page, root, edges)
    check(under.length === 0, `${name}: ${what} clear of the edges${under.length ? ` (not: ${under.join(', ')})` : ''}`)
  }
  await clear('header', 'the header is')
  // The home indicator's height is the floating buttons' to share.
  await clear('[data-fabs]', 'the floating buttons are', [insets[0], insets[1], 0, insets[3]])
  for (const lng of LOCALES) {
    await context.addInitScript(l => localStorage.setItem('i18nextLng', l), lng)
    await page.reload()
    await page.locator('[data-cat-tab-id]').first().waitFor({ state: 'attached' })
    const m = await page.evaluate(() => {
      document.documentElement.classList.add('native')
      const header = document.querySelector('header')
      const [a, b] = [header.children[0], header.children[1]].map(e => e.getBoundingClientRect())
      const kids = [...header.children[0].children].filter(e => e.offsetWidth).map(e => e.getBoundingClientRect().right)
      return { gap: b.left - Math.max(a.right, ...kids), over: document.documentElement.scrollWidth - innerWidth }
    })
    if (m.gap < 0 || m.over > 0) check(false, `${name} ${lng}: the header's halves meet (gap ${Math.round(m.gap)}px, over ${m.over}px)`)
  }
  await page.evaluate(() => dispatchEvent(new Event('lg:new-chore')))
  await page.locator('[data-chore-form]').waitFor()
  await clear('[data-chore-form-ends]', "Add chore's buttons are")
  await page.keyboard.press('Escape')
  await page.locator('[data-chore-form]').waitFor({ state: 'detached' })
  await openLog(page)
  await page.locator('[data-date-trigger]').click()
  await page.locator('[data-date-today]').click()
  await page.locator('[data-time-trigger]').click()
  await clear('[data-clock-picker]', 'the clock is')
  await page.keyboard.press('Escape')
  await page.locator('[data-clock-picker]').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.locator('[data-log-sheet]').waitFor({ state: 'detached' })
  await page.evaluate(() => dispatchEvent(new Event('lg:open-search')))
  await page.locator('[data-search-panel] input').fill('a')
  // Its results scroll inside it, so the panel is what has to fit.
  check(await page.locator('[data-search-panel]').evaluate((e, [t, r, b, l]) => {
    const q = e.getBoundingClientRect()
    return q.top >= t && q.left >= l && q.right <= innerWidth - r && q.bottom <= innerHeight - b
  }, insets), `${name}: search is clear of the edges`)
  await page.keyboard.press('Escape')
  await context.close()
}

async function aboveTheKeys() {
  const { context, page } = await open(466, 678)
  await setInsets(page, [0, 84, 34, 0])
  await page.evaluate(() => dispatchEvent(new Event('lg:new-chore')))
  await page.locator('[data-chore-form]').waitFor()
  for (const [w, h, right] of KEYBOARD) {
    await page.setViewportSize({ width: w, height: h })
    await setInsets(page, [0, right, 0, 0])
    const under = await underTheEdges(page, '[data-chore-form-ends]', [0, right, 0, 0])
    check(under.length === 0, `keyboard up at ${w}x${h}: Add chore's buttons show${under.length ? ` (not: ${under.join(', ')})` : ''}`)
    const field = page.locator('[data-chore-form] input').first()
    await field.focus()
    check(await reachable(page, field), `keyboard up at ${w}x${h}: and so does the field`)
  }
  // An iPhone on its side: too little for the buttons to stay pinned.
  await page.setViewportSize({ width: 852, height: 114 })
  await setInsets(page, [0, 59, 0, 59])
  await page.keyboard.press('Escape')
  await page.locator('[data-chore-form]').waitFor({ state: 'detached' })
  // Its first field has the focus from the start, whether the keyboard comes up
  // for it or was up already.
  for (const [from, how] of [[393, 'before the keyboard'], [114, 'with the keyboard up']]) {
    await page.setViewportSize({ width: 852, height: from })
    await page.evaluate(() => dispatchEvent(new Event('lg:new-chore')))
    const first = page.locator('[data-chore-form] input').first()
    await first.waitFor()
    await page.setViewportSize({ width: 852, height: 114 })
    await settle(page)
    check(await uncovered(first), `852x114, opened ${how}: Add chore's first field shows`)
    if (from === 393) {
      await page.keyboard.press('Escape')
      await page.locator('[data-chore-form]').waitFor({ state: 'detached' })
    }
  }
  const all = page.locator('[data-chore-form] input, [data-chore-form] textarea, [data-chore-form-ends] button')
  const lost = []
  for (const el of await all.all()) if (!await reachable(page, el)) lost.push(await el.evaluate(e => e.placeholder || e.textContent || e.tagName))
  check(await all.count() > 4 && lost.length === 0, `keyboard up at 852x114: every field and button can be reached${lost.length ? ` (not: ${lost.join(', ')})` : ''}`)
  const field = page.locator('[data-chore-form] input[type=number]').first()
  await page.setViewportSize({ width: 852, height: 393 })
  await field.focus()
  await page.setViewportSize({ width: 852, height: 114 })
  await settle(page)
  check(await uncovered(field), 'keyboard coming up at 852x114: the field being typed in shows')
  await context.close()
}

async function duoOuter([w, h]) {
  const { context, page } = await open(w, h)
  await makeOverdue(page)
  while (await page.locator('[data-toast]').count()) { await page.locator('[data-toast] button:last-child').last().click(); await page.waitForTimeout(350) }
  await openLog(page)
  await page.locator('[data-date-trigger]').click()
  check(await reachable(page, page.locator('[data-log-submit]')), `${w}x${h}: the log button can be reached with the calendar open`)
  check(await reachable(page, page.locator('[data-log-sheet] [data-completion]').last()), `${w}x${h}: and so can the oldest completion`)
  await context.close()
}

async function fold() {
  const { context, page } = await open(FOLD_INNER.width, FOLD_INNER.height)
  await makeOverdue(page)
  while (await page.locator('[data-toast]').count()) { await page.locator('[data-toast] button:last-child').last().click(); await page.waitForTimeout(350) }
  const to = async size => { await page.setViewportSize(size); await settle(page) }

  await openLog(page)
  const note = page.locator('[data-log-sheet] input[type=text]').first()
  await note.fill('half a note')
  await to(FOLD_COVER)
  check(await note.inputValue() === 'half a note', 'fold: the half-written note is kept')
  check(await stripAtEnd(page), 'fold: the year strip still shows its newest weeks')
  await page.locator('[data-date-trigger]').click()
  await page.locator('[data-date-today]').click()
  await page.locator('[data-time-trigger]').click()
  const face = () => page.locator('[data-clock-picker] svg[width]').filter({ has: page.locator('line') }).last().evaluate(e => e.clientWidth)
  const closed = await face()
  await to(FOLD_INNER)
  check(await face() > closed, 'unfold: the open clock redraws at the larger size')
  check(await inside(page, page.locator('[data-clock-picker]')), 'unfold: and fits')
  await page.keyboard.press('Escape')
  check(await note.inputValue() === 'half a note', 'unfold: the note is still there')
  await page.keyboard.press('Escape')

  // A form folded with the cursor in its last field.
  await page.evaluate(() => dispatchEvent(new Event('lg:new-chore')))
  const field = page.locator('.fixed input[type=number], .fixed input[inputmode=numeric]').last()
  await field.fill('30')
  await to({ width: 393, height: 465 })
  check(await field.evaluate(el => {
    const r = el.getBoundingClientRect()
    return document.activeElement === el && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  }), 'fold: the field being typed in stays on the screen')
  check(await field.inputValue() === '30', 'fold: with what was typed')
  await page.keyboard.press('Escape')
  await to(FOLD_INNER)

  const lastTabShows = () => page.locator('[data-cat-tab-id]').last().evaluate(e => {
    const r = e.getBoundingClientRect()
    return r.left >= 0 && r.right <= innerWidth + 1
  })
  // The last tab, opened where every tab fits and the strip has no need to scroll.
  await to({ width: 900, height: 984 })
  await page.locator('[data-cat-tab-id]').last().click()
  await settle(page)
  await to({ width: 320, height: 851 })
  check(await lastTabShows(), 'fold: the open tab is on the screen')
  // Out to the wide layout and back.
  await to(FOLD_INNER)
  const overlaps = await page.evaluate(() => {
    const r = [...document.querySelectorAll('[data-cat-card-id]')].map(e => e.getBoundingClientRect())
    return r.length < 2 || r.some((a, i) => a.height === 0 || r.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1))
  })
  check(!overlaps, 'unfold: the category cards do not overlap')
  await to(FOLD_COVER)
  check(await lastTabShows(), 'fold from the wide layout: so is it')
  await context.close()
}

try {
  // The first load compiles the app; the rest then run side by side.
  await headerInEveryLanguage()
  await Promise.all([...SHORT.map(shortScreen), duoOuter(DUO_OUTER), fold(), underTheStatusBar(), ...SIDE_STRIP.map(sideStrip), aboveTheKeys()])
} catch (e) {
  check(false, `stopped: ${e.message}`)
} finally {
  await browser.close()
  await server.close()
}
console.log(failures.length ? `\n${failures.length} failed` : '\nAll good')
process.exit(failures.length ? 1 : 0)
