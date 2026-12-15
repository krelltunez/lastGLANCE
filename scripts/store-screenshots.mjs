// Store-listing content renders, English or Japanese: the unframed captures
// the screenshot kit's framers take as input (store-assets/README.md).
//
// The app runs in the language asked for (i18next's cached `i18nextLng` plus
// the browser locale, so dates and numbers format that way too), over demo
// data written in it: chores, categories, people, circles and notes. The two
// languages' data match row for row (the same cadences, the same days since,
// the same contacts), and keep the rules the English set was built under: no
// medical content (the 4+ age rating), dated relative to the run, and a colour
// spread that shows green, amber and red honestly.
//
// Usage:
//   npx vite --port 5173                                  # the app, in another terminal
//   STORE_LANG=en node scripts/store-screenshots.mjs [phone|tablet|mac|all]
//
// STORE_LANG is en or ja (the default). Output: store-assets/store-renders/<lang>/,
// at the kit's content-area sizes:
//   iphone-*  1600 x 3084   (400 x 771 @ 4)
//   pixel-*   1600 x 3220   (400 x 805 @ 4)
//   tablet-*  2752 x 2064   (1376 x 1032 @ 2)
//   mac-*     2880 x 1800   (1280 x 800 @ 2.25; needs the MAS dev server, below)
//
// The Mac shots need the MAS renderer:
//   LASTGLANCE_MAS_BUILD=1 npx vite --mode electron --port 5174
//   MAC_URL=http://localhost:5174/ node scripts/store-screenshots.mjs mac

import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const LANG = process.env.STORE_LANG ?? 'ja'
if (!['en', 'ja'].includes(LANG)) throw new Error(`STORE_LANG=${LANG}: en or ja`)
const STRINGS = JSON.parse(readFileSync(`public/locales/${LANG}/translation.json`, 'utf8'))
// The app's own wording, so a renamed string is found in both languages.
const t = (key, vars = {}) => key.split('.').reduce((o, k) => o?.[k], STRINGS)
  .replace(/\{\{(\w+)\}\}/g, (_, v) => vars[v])

const WHAT = process.argv[2] ?? 'all'
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5173/'
const MAC_URL = process.env.MAC_URL ?? 'http://localhost:5174/'
const OUT = resolve(process.env.OUT_DIR ?? `store-assets/store-renders/${LANG}`)
mkdirSync(OUT, { recursive: true })

// ── Chores ───────────────────────────────────────────────────────────────────
// Icons are names that survive the app's ICON_REGISTRY dedup (see
// seed-demo-screenshots.mjs), so every row shows one.
const JA_CATS = [
  { k: 'home', name: '家', icon: 'Home' },
  { k: 'clean', name: '掃除', icon: 'Brush', parent: 'home' },
  { k: 'kitchen', name: 'キッチン', icon: 'CookingPot', parent: 'home' },
  { k: 'maint', name: 'メンテナンス', icon: 'Wrench', parent: 'home' },
  { k: 'health', name: '健康', icon: 'HeartPulse' },
  { k: 'fitness', name: '運動', icon: 'Dumbbell', parent: 'health' },
  { k: 'vehicle', name: '車', icon: 'Car' },
  { k: 'finances', name: 'お金', icon: 'Coins' },
  { k: 'garden', name: '庭', icon: 'Flower' },
  { k: 'pets', name: 'ペット', icon: 'Bone' },
]
// [categoryKey, name, icon, cadenceDays, lastDoneDaysAgo, notifyWhenOverdue]
// Only the three the nudge shot shows have notify on: with more, the toast
// stack covers the dashboard in every other shot (the English set's rule).
const JA_CHORES = [
  ['clean', '掃除機がけ', 'Fan', 7, 2],
  ['clean', '床の拭き掃除', 'Droplets', 14, 11],
  ['clean', 'お風呂掃除', 'Bath', 7, 13, true],
  ['clean', '洗濯', 'Shirt', 7, 1],
  ['clean', 'シーツの交換', 'BedDouble', 14, 24, true],
  ['kitchen', 'キッチン掃除', 'CookingPot', 10, 1],
  ['kitchen', '調理台を拭く', 'Droplet', 3, 0],
  ['kitchen', 'ゴミ出し', 'Trash2', 3, 2],
  ['maint', 'エアコンのフィルター掃除', 'AirVent', 30, 38],
  ['maint', '電気ケトルの湯あか取り', 'Coffee', 60, 41],
  ['maint', '換気扇の掃除', 'Fan', 90, 64],
  ['fitness', '朝のトレーニング', 'Dumbbell', 2, 1],
  ['fitness', '夕方の散歩', 'Footprints', 1, 0],
  ['fitness', 'サイクリング', 'Bike', 7, 5],
  ['fitness', 'ストレッチ', 'Activity', 2, 2],
  ['vehicle', '洗車', 'Droplets', 30, 12],
  ['vehicle', 'オイル交換', 'Fuel', 120, 71],
  ['vehicle', 'タイヤの空気圧チェック', 'Gauge', 30, 50, true],
  ['finances', '家計簿の見直し', 'BadgeDollarSign', 30, 6],
  ['finances', '公共料金の支払い', 'Banknote', 30, 3],
  ['finances', '通帳の記帳', 'BookOpen', 30, 28],
  ['garden', '植木の水やり', 'Droplet', 3, 1],
  ['garden', '芝刈り', 'Leaf', 7, 6],
  ['garden', '草むしり', 'Flower2', 21, 9],
  ['garden', '落ち葉掃き', 'Leaf', 7, 4],
  ['garden', '雨どいの掃除', 'Home', 180, 52],
  ['pets', '猫のごはん', 'Fish', 1, 0],
  ['pets', '猫トイレの掃除', 'Cat', 2, 1],
  ['pets', '猫のブラッシング', 'Brush', 14, 13],
]
// Notes on the history the detail shots open. Most completions carry none,
// as a real history would.
const JA_CHORE_NOTES = {
  '芝刈り': [
    '雨のあと初めての芝刈り。ふちも整えた。', '刈った芝は堆肥へ',
    '刈り高を一段上げた', '暑いので朝のうちに', '隣の分も少しだけ',
  ],
  '洗車': [
    'ワックスまで', '雨の前に急いで', '室内も掃除機をかけた', 'ガソリンスタンドの洗車機で',
  ],
}

async function seedChores(page) {
  return page.evaluate(async ({ cats, chores, notes }) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('lastglance')
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
    const tx = db.transaction(['categories', 'chores', 'completionEvents'], 'readwrite')
    const catStore = tx.objectStore('categories')
    const choreStore = tx.objectStore('chores')
    const evtStore = tx.objectStore('completionEvents')
    const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    await req(catStore.clear()); await req(choreStore.clear()); await req(evtStore.clear())

    const now = Date.now()
    const DAY = 86400000
    const uuid = () => crypto.randomUUID()
    const iso = (ms) => new Date(ms).toISOString()

    // One activity level shared by every chore, in irregular blocks, so busy
    // and quiet stretches line up in the header grid without a periodic stripe.
    const gf = new Array(382)
    for (let d = 0; d <= 381;) {
      const len = 3 + Math.floor(Math.random() * 16)
      const r = Math.random()
      const level = r < 0.18 ? 0.02 + Math.random() * 0.08
        : r < 0.45 ? 0.20 + Math.random() * 0.30
          : r < 0.80 ? 0.50 + Math.random() * 0.45
            : 0.95 + Math.random() * 0.55
      for (let i = 0; i < len && d <= 381; i++, d++) gf[d] = Math.max(0, level * (0.65 + Math.random() * 0.7))
    }

    const catId = {}, catSync = {}
    for (const c of [...cats.filter(c => !c.parent), ...cats.filter(c => c.parent)]) {
      const sync = uuid(); catSync[c.k] = sync
      catId[c.k] = await req(catStore.add({
        sync_id: sync, name: c.name, sort_order: cats.indexOf(c), icon: c.icon,
        parent_sync_id: c.parent ? catSync[c.parent] : null,
        parent_category_id: c.parent ? catId[c.parent] : null,
        assigned_user_sync_ids: [], updated_at: iso(now),
      }))
    }

    let total = 0, order = 0
    for (const [catKey, name, icon, cadence, last, notify] of chores) {
      const choreId = await req(choreStore.add({
        sync_id: uuid(), name, category_id: catId[catKey], category_sync_id: catSync[catKey],
        sort_order: order++, target_cadence_days: cadence, notify_when_overdue: !!notify,
        auto_schedule_to_dayglance: false, preferred_schedule_behavior: null,
        seasonal_start: null, seasonal_end: null, details: null, icon,
        assigned_user_sync_ids: [], created_at: iso(now - 400 * DAY), updated_at: iso(now),
      }))
      const pool = notes[name] ?? []
      let n = 0
      const mk = async (ms) => {
        const at = new Date(ms)
        at.setHours(7 + Math.floor(Math.random() * 14), Math.floor(Math.random() * 60), 0, 0)
        // Notes land on most of a noted chore's recent entries, then thin out.
        const note = pool.length && (n < 2 || Math.random() < 0.3) ? pool[n % pool.length] : null
        n++
        await req(evtStore.add({
          sync_id: uuid(), chore_id: choreId, completed_at: iso(Math.min(at.getTime(), now - 60000)),
          note, source: 'manual', completed_by_user_sync_id: null,
        }))
        total++
      }
      await mk(now - last * DAY)
      const base = Math.min(0.9, Math.max(0.03, 1 / cadence))
      const phase = Math.random() * Math.PI * 2
      for (let d = last + 1; d <= 380; d++) {
        const intensity = 0.35 + 0.85 * (0.5 + 0.5 * Math.sin(d / 26 + phase)) + (Math.random() - 0.5) * 0.35
        const p = Math.min(0.95, Math.max(0, base * intensity * gf[d] * 1.4))
        if (Math.random() < p) {
          await mk(now - d * DAY)
          if (Math.random() < 0.22) await mk(now - d * DAY)
        }
      }
    }
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })
    return { chores: chores.length, events: total }
  }, { cats: CATS, chores: CHORES, notes: CHORE_NOTES })
}

// ── People ───────────────────────────────────────────────────────────────────
// Family name first, as a Japanese contact list shows it; family members by
// how you would address them. Chosen so そろそろ連絡 holds three people, as
// the English shot did: two past their cadence and one whose "they got in
// touch" is unanswered (母). A last contact that was mutual keeps a random
// history from adding a "three reach-outs in a row" line, which wraps to two
// lines in Japanese and pushes 近日の予定 off the screen.
const JA_CIRCLES = [
  { k: 'family', name: '家族', icon: 'Home' },
  { k: 'close', name: '親しい友人', icon: 'Heart' },
  { k: 'friends', name: '友人', icon: 'Users' },
  { k: 'work', name: '仕事', icon: 'Briefcase' },
]
// [circle, name, nickname, cadenceDays|null, channel, lastDaysAgo, lastDirection]
const JA_PEOPLE = [
  ['family', '母', null, 7, 'call', 9, 'inbound'],
  ['family', '父', null, 7, 'call', 3, 'outbound'],
  ['family', '佐藤 キヨ', 'おばあちゃん', 14, 'call', 4, 'outbound'],
  ['family', '佐藤 健太', null, 14, 'text', 6, 'mutual'],
  ['close', '中村 さくら', null, 14, 'in_person', 5, 'mutual'],
  ['close', '高橋 翔', null, 10, 'text', 5, 'mutual'],
  ['close', '小林 美咲', null, 21, 'video', 26, 'mutual'],
  ['friends', '伊藤 結衣', null, 30, 'email', 41, 'mutual'],
  ['friends', '山本 大輔', null, 30, 'text', 12, 'inbound'],
  ['friends', '加藤 七海', null, 45, 'call', 19, 'inbound'],
  ['friends', '渡辺 拓也', null, 60, 'email', 22, 'outbound'],
  ['work', '吉田 直樹', null, 30, 'email', 16, 'outbound'],
  ['work', '森 亮', null, null, 'in_person', 3, 'mutual'],
]
// [personName, kind, label|null, daysFromToday, year|null]
const JA_DATES = [
  ['佐藤 キヨ', 'birthday', null, 8, 1948],
  ['小林 美咲', 'birthday', null, 14, 1989],
  ['山本 大輔', 'birthday', null, 19, 1986],
  ['佐藤 健太', 'anniversary', null, 24, 2011],
  ['父', 'birthday', null, 47, 1956],
  ['中村 さくら', 'birthday', null, 88, 1991],
  ['高橋 翔', 'birthday', null, 160, null],
]
// [names, daysAgo, channel, direction, note]: contacts with several people.
const JA_GROUPS = [
  [['中村 さくら', '小林 美咲', '山本 大輔'], 33, 'in_person', 'mutual', 'さくらの家で夕食'],
  [['母', '父', '佐藤 健太'], 52, 'in_person', 'mutual', '日曜のお昼ごはん'],
]
const JA_PEOPLE_NOTES = [
  '新しい仕事の話を聞いた', '駅前でお茶', '旅行の写真を送った', '年末の帰省の相談',
  'ちょっと近況報告', '誕生日に電話', '引っ越しの話', '会社の近くでランチ', 'おすすめの本を教わった',
]

// ── English data ─────────────────────────────────────────────────────────────
// The Japanese rows above, in English, row for row: the uploaded English
// frames' names and numbers (Mum got in touch 9d ago; Priya Raman 41d; Grandma
// Rose's birthday in 8 days, turning 78; tire pressure 20 days overdue). The
// People screens show a person's name, so Grandma Rose is her name here.
const EN_CATS = [
  { k: 'home', name: 'Home', icon: 'Home' },
  { k: 'clean', name: 'Cleaning', icon: 'Brush', parent: 'home' },
  { k: 'kitchen', name: 'Kitchen', icon: 'CookingPot', parent: 'home' },
  { k: 'maint', name: 'Maintenance', icon: 'Wrench', parent: 'home' },
  { k: 'health', name: 'Health', icon: 'HeartPulse' },
  { k: 'fitness', name: 'Fitness', icon: 'Dumbbell', parent: 'health' },
  { k: 'vehicle', name: 'Vehicle', icon: 'Car' },
  { k: 'finances', name: 'Finances', icon: 'Coins' },
  { k: 'garden', name: 'Garden', icon: 'Flower' },
  { k: 'pets', name: 'Pets', icon: 'Bone' },
]
const EN_CHORES = [
  ['clean', 'Vacuum', 'Fan', 7, 2],
  ['clean', 'Mop floors', 'Droplets', 14, 11],
  ['clean', 'Clean bathrooms', 'Bath', 7, 13, true],
  ['clean', 'Do laundry', 'Shirt', 7, 1],
  ['clean', 'Change bed sheets', 'BedDouble', 14, 24, true],
  ['kitchen', 'Clean kitchen', 'CookingPot', 10, 1],
  ['kitchen', 'Wipe counters', 'Droplet', 3, 0],
  ['kitchen', 'Take out trash', 'Trash2', 3, 2],
  ['maint', 'Clean AC filter', 'AirVent', 30, 38],
  ['maint', 'Descale kettle', 'Coffee', 60, 41],
  ['maint', 'Clean range hood', 'Fan', 90, 64],
  ['fitness', 'Morning workout', 'Dumbbell', 2, 1],
  ['fitness', 'Evening walk', 'Footprints', 1, 0],
  ['fitness', 'Bike ride', 'Bike', 7, 5],
  ['fitness', 'Stretch', 'Activity', 2, 2],
  ['vehicle', 'Wash car', 'Droplets', 30, 12],
  ['vehicle', 'Oil change', 'Fuel', 120, 71],
  ['vehicle', 'Check tire pressure', 'Gauge', 30, 50, true],
  ['finances', 'Review budget', 'BadgeDollarSign', 30, 6],
  ['finances', 'Pay bills', 'Banknote', 30, 3],
  ['finances', 'Check bank statements', 'BookOpen', 30, 28],
  ['garden', 'Water plants', 'Droplet', 3, 1],
  ['garden', 'Mow lawn', 'Leaf', 7, 6],
  ['garden', 'Weed garden', 'Flower2', 21, 9],
  ['garden', 'Rake leaves', 'Leaf', 7, 4],
  ['garden', 'Clean gutters', 'Home', 180, 52],
  ['pets', 'Feed cats', 'Fish', 1, 0],
  ['pets', 'Clean litter box', 'Cat', 2, 1],
  ['pets', 'Brush cats', 'Brush', 14, 13],
]
const EN_CHORE_NOTES = {
  'Mow lawn': [
    'First cut since the rain. Edges too.', 'Left the clippings this time',
    'Raised the blade a notch', 'Early, before the heat', "Did the neighbour's strip too",
  ],
  'Wash car': [
    'Waxed it too', 'Beat the rain', 'Vacuumed inside too', 'Car wash at the gas station',
  ],
}
const EN_CIRCLES = [
  { k: 'family', name: 'Family', icon: 'Home' },
  { k: 'close', name: 'Close friends', icon: 'Heart' },
  { k: 'friends', name: 'Friends', icon: 'Users' },
  { k: 'work', name: 'Work', icon: 'Briefcase' },
]
const EN_PEOPLE = [
  ['family', 'Mum', null, 7, 'call', 9, 'inbound'],
  ['family', 'Dad', null, 7, 'call', 3, 'outbound'],
  ['family', 'Grandma Rose', null, 14, 'call', 4, 'outbound'],
  ['family', 'Tom & Elena', null, 14, 'text', 6, 'mutual'],
  ['close', 'Hannah Cole', null, 14, 'in_person', 5, 'mutual'],
  ['close', 'Ben Okafor', null, 10, 'text', 5, 'mutual'],
  ['close', 'Sarah Whitlock', null, 21, 'video', 26, 'mutual'],
  ['friends', 'Priya Raman', null, 30, 'email', 41, 'mutual'],
  ['friends', 'Marcus Bell', null, 30, 'text', 12, 'inbound'],
  ['friends', 'Leah Park', null, 45, 'call', 19, 'inbound'],
  ['friends', 'Dan Murphy', null, 60, 'email', 22, 'outbound'],
  ['work', 'Greg Lawson', null, 30, 'email', 16, 'outbound'],
  ['work', 'Sam Ortiz', null, null, 'in_person', 3, 'mutual'],
]
const EN_DATES = [
  ['Grandma Rose', 'birthday', null, 8, 1948],
  ['Sarah Whitlock', 'birthday', null, 14, 1989],
  ['Marcus Bell', 'birthday', null, 19, 1986],
  ['Tom & Elena', 'anniversary', null, 24, 2011],
  ['Dad', 'birthday', null, 47, 1956],
  ['Hannah Cole', 'birthday', null, 88, 1991],
  ['Ben Okafor', 'birthday', null, 160, null],
]
const EN_GROUPS = [
  [['Hannah Cole', 'Sarah Whitlock', 'Marcus Bell'], 33, 'in_person', 'mutual', "Dinner at Hannah's"],
  [['Mum', 'Dad', 'Tom & Elena'], 52, 'in_person', 'mutual', 'Sunday lunch'],
]
const EN_PEOPLE_NOTES = [
  'Heard about the new job', 'Coffee by the station', 'Sent the trip photos', 'Planned the holidays',
  'Quick catch-up', 'Birthday call', 'Talked about the move', 'Lunch near the office', 'Got a book recommendation',
]

const DATA = {
  ja: {
    CATS: JA_CATS, CHORES: JA_CHORES, CHORE_NOTES: JA_CHORE_NOTES, CIRCLES: JA_CIRCLES, PEOPLE: JA_PEOPLE,
    DATES: JA_DATES, GROUPS: JA_GROUPS, PEOPLE_NOTES: JA_PEOPLE_NOTES,
    locale: 'ja-JP', zone: 'Asia/Tokyo',
    // The chores and tabs the shots open, by their names in this data.
    loaded: '朝のトレーニング', history: '芝刈り', historyTab: '庭', homeTab: '家', cadence: '掃除機がけ',
    macHistory: '洗車',
  },
  en: {
    CATS: EN_CATS, CHORES: EN_CHORES, CHORE_NOTES: EN_CHORE_NOTES, CIRCLES: EN_CIRCLES, PEOPLE: EN_PEOPLE,
    DATES: EN_DATES, GROUPS: EN_GROUPS, PEOPLE_NOTES: EN_PEOPLE_NOTES,
    locale: 'en-US', zone: 'America/Denver',
    loaded: 'Morning workout', history: 'Mow lawn', historyTab: 'Garden', homeTab: 'Home', cadence: 'Vacuum',
    macHistory: 'Wash car',
  },
}[LANG]
const { CATS, CHORES, CHORE_NOTES, CIRCLES, PEOPLE, DATES, GROUPS, PEOPLE_NOTES } = DATA

async function seedPeople(page) {
  return page.evaluate(async ({ circles, people, dates, notes, groups }) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('lastglance')
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
    const stores = ['people', 'interactions', 'personDates', 'personCircles']
    const tx = db.transaction(stores, 'readwrite')
    const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    for (const n of stores) await req(tx.objectStore(n).clear())
    const DAY = 86400000, now = Date.now()
    const iso = (ms) => new Date(ms).toISOString()
    const uuid = () => crypto.randomUUID()
    const pick = (a) => a[Math.floor(Math.random() * a.length)]

    const circleSync = {}
    circles.forEach((c, i) => {
      circleSync[c.k] = uuid()
      tx.objectStore('personCircles').add({ sync_id: circleSync[c.k], name: c.name, icon: c.icon, sort_order: i, updated_at: iso(now) })
    })
    const ps = {}
    for (const [circle, name, nickname, cadence, channel] of people) {
      ps[name] = uuid()
      tx.objectStore('people').add({
        sync_id: ps[name], name, nickname, circle_sync_id: circleSync[circle],
        target_cadence_days: cadence, preferred_channel: channel, details: null,
        archived: false, snoozed_until: null, notify_when_overdue: false,
        add_to_dayglance_when_overdue: false, send_to_lifeglance: false,
        owner_user_sync_id: null, created_at: iso(now - 400 * DAY), updated_at: iso(now),
      })
    }
    const today = new Date(); today.setHours(12, 0, 0, 0)
    for (const [name, kind, label, inDays, year] of dates) {
      const d = new Date(today.getTime() + inDays * DAY)
      tx.objectStore('personDates').add({
        sync_id: uuid(), person_sync_id: ps[name], kind, label,
        month: d.getMonth() + 1, day: d.getDate(), year, remind_days_before: kind === 'birthday' ? 3 : 0,
        updated_at: iso(now),
      })
    }
    let total = 0
    const at = (daysAgo) => {
      const t = new Date(now - daysAgo * DAY)
      t.setHours(8 + Math.floor(Math.random() * 13), Math.floor(Math.random() * 60), 0, 0)
      return iso(Math.min(t.getTime(), now - 60000))
    }
    const add = (ids, daysAgo, channel, direction, note = null) => {
      tx.objectStore('interactions').add({
        sync_id: uuid(), person_sync_ids: ids, occurred_at: at(daysAgo), channel,
        direction, note, source: 'manual', updated_at: iso(now),
      })
      total++
    }
    const dirs = ['outbound', 'outbound', 'outbound', 'inbound', 'inbound', 'mutual']
    const chans = ['in_person', 'call', 'video', 'text', 'email']
    for (const [, name, , cadence, channel, last, lastDir] of people) {
      const id = ps[name]
      add([id], last, channel, lastDir, Math.random() < 0.5 ? pick(notes) : null)
      const start = last
      const step = cadence ?? 20
      for (let d = start + step; d <= 365;) {
        add([id], d, Math.random() < 0.7 ? channel : pick(chans), pick(dirs), Math.random() < 0.3 ? pick(notes) : null)
        d += Math.max(1, Math.round(step * (0.6 + Math.random() * 0.9)))
      }
    }
    for (const [names, daysAgo, channel, direction, note] of groups) add(names.map(n => ps[n]), daysAgo, channel, direction, note)
    await new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })
    return { people: people.length, interactions: total }
  }, { circles: CIRCLES, people: PEOPLE, dates: DATES, notes: PEOPLE_NOTES, groups: GROUPS })
}

// ── Driving the app ──────────────────────────────────────────────────────────
async function newPage(browser, { width, height, dsf, mobile }, init) {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: dsf, colorScheme: 'dark',
    isMobile: mobile, hasTouch: mobile, locale: DATA.locale, timezoneId: DATA.zone,
  })
  await ctx.addInitScript((lang) => {
    // Seeded Math.random, so every run draws the same history.
    let seed = 0x1a57
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    localStorage.setItem('i18nextLng', lang)
    localStorage.setItem('theme', 'dark')
    localStorage.setItem('lg-welcome-dismissed', '1')
    // The floating buttons collapsed to + and the show-more chevron, as in
    // the English set.
    localStorage.setItem('lg-fabs-collapsed', '1')
  }, LANG)
  if (Array.isArray(init)) await ctx.addInitScript(init[0], init[1])
  const page = await ctx.newPage()
  page.on('pageerror', e => console.log('PAGEERROR:', e.message))
  return { ctx, page }
}

const HIDE_TOASTS = '[class*="z-[60]"]{display:none!important}'
async function hide(page, css) { await page.addStyleTag({ content: css }) }

async function settlePointer(page) {
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await page.waitForTimeout(250)
}

async function loadSeeded(browser, size, { url = BASE_URL, toasts = false, init } = {}) {
  const { ctx, page } = await newPage(browser, size, init)
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.waitForTimeout(1500) // first run creates the database and its default rows
  const a = await seedChores(page)
  const b = await seedPeople(page)
  console.log('seeded', JSON.stringify(a), JSON.stringify(b))
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByText(DATA.loaded).first().waitFor({ state: 'attached', timeout: 15000 })
  await page.waitForTimeout(2200) // the header grid's load wave
  if (!toasts) await hide(page, HIDE_TOASTS)
  await settlePointer(page)
  return { ctx, page }
}

async function switchMode(page, mode, waitText, toasts = false) {
  await page.evaluate((m) => localStorage.setItem('lg-mode', m), mode)
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByText(waitText).first().waitFor({ state: 'attached', timeout: 15000 })
  await page.waitForTimeout(2200)
  if (!toasts) await hide(page, HIDE_TOASTS)
  await settlePointer(page)
}

// On a phone each top-level category is a tab; a wider screen shows them all.
async function openTab(page, tab) {
  const t = page.getByRole('tab', { name: tab, exact: true }).or(page.getByRole('button', { name: tab, exact: true })).first()
  if (await t.isVisible().catch(() => false)) { await t.click(); await page.waitForTimeout(700) }
}

async function openChore(page, name, tab) {
  if (tab) await openTab(page, tab)
  await page.getByRole('button', { name: new RegExp(name) }).first().click()
  await page.getByText(t('logModal.pastYear')).waitFor({ timeout: 10000 })
  await page.waitForTimeout(600)
  await settlePointer(page)
}

async function closeOverlay(page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  await settlePointer(page)
}

async function shot(page, name) {
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log('  ', name)
}

// playwright-core ships no browser: CHROME_PATH, else the one playwright-core
// resolves (PLAYWRIGHT_BROWSERS_PATH, or its managed download).
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--no-sandbox'],
})

// ── Phones: one pass per device, the same five shots ────────────────────────
const PHONES = {
  iphone: { width: 400, height: 771, dsf: 4, mobile: true },
  pixel: { width: 400, height: 805, dsf: 4, mobile: true },
}
if (WHAT === 'phone' || WHAT === 'all') {
  for (const [dev, size] of Object.entries(PHONES)) {
    console.log(dev)
    {
      const { ctx, page } = await loadSeeded(browser, size)
      await shot(page, `${dev}-01-dash`)

      await openChore(page, DATA.history, DATA.historyTab)
      await shot(page, `${dev}-02-history`)
      await closeOverlay(page)

      await openTab(page, DATA.homeTab)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.getByRole('button', { name: t('app.editCategoriesChores') }).first().click()
      await page.waitForTimeout(500)
      await page.getByRole('button', { name: t('choreRow.editAriaLabel', { name: DATA.cadence }) }).first().click()
      await page.getByText(t('choreForm.editChore')).first().waitFor({ timeout: 8000 })
      await page.waitForTimeout(500)
      await settlePointer(page)
      await shot(page, `${dev}-04-cadence`)
      await closeOverlay(page)

      await switchMode(page, 'people', t('people.home.reachOut'))
      await shot(page, `${dev}-03-people`)
      await ctx.close()
    }
    {
      // The nudge: the same dashboard with the overdue toasts left up.
      const { ctx, page } = await loadSeeded(browser, size, { toasts: true })
      await page.waitForTimeout(1500)
      await shot(page, `${dev}-05-overdue`)
      await ctx.close()
    }
  }
}

// ── Tablets: dashboard and People, landscape ────────────────────────────────
if (WHAT === 'tablet' || WHAT === 'all') {
  console.log('tablet')
  const size = { width: 1376, height: 1032, dsf: 2, mobile: true }
  const { ctx, page } = await loadSeeded(browser, size)
  await shot(page, 'tablet-01-dash')
  await switchMode(page, 'people', t('people.home.reachOut'))
  await shot(page, 'tablet-02-people')
  await ctx.close()
}

// ── Mac: the MAS renderer under a stand-in desktop shell ────────────────────
// The page runs outside Electron, so window.lastGlanceDesktop is a stand-in:
// macOS, the MAS build, an active purchase (no paywall), and the local
// integrations on with the assistant reading Chores and People, changes
// allowed. Every other bridge method resolves to nothing, and every on*
// listener is a no-op that returns its unsubscribe. The main window's widget
// snapshot is kept, for the menu bar popup.
function desktopStandIn(trayJson) {
  const integrations = {
    streamDeck: { enabled: true, port: 7901, status: { running: true, error: null } },
    mcp: {
      readTier: 'chores_people', writesEnabled: true, token: 'lg_3f9c2a71d84e0b6c5e4f',
      port: 7900, portOverride: null, endpoint: 'http://127.0.0.1:7900/mcp',
      status: { running: true, error: null }, writesPaused: false,
    },
    assistant: 'on',
  }
  const known = {
    'shell.systemFormats': async () => ({ hour24: null, weekStart: null }),
    'billing.subscriptionStatus': async () => ({ active: true, productId: 'lifetime' }),
    'localIntegrations.get': async () => integrations,
    'widget.updateSnapshot': (json) => { window.__lgSnapshot = json },
    'tray.state': async () => {
      // The real derivation, served by the dev server from electron/.
      const m = await import('/electron/trayModel.ts')
      return m.trayState(m.parseTraySnapshot(trayJson), new Map())
    },
  }
  const group = (g) => new Proxy({}, {
    get(_, k) {
      if (typeof k !== 'string' || k === 'then') return undefined
      if (known[`${g}.${k}`]) return known[`${g}.${k}`]
      if (k.startsWith('on')) return () => () => {}
      return async () => null
    },
  })
  const info = { platform: 'darwin', version: '3.4.0', isMAS: true, secureStorage: true }
  window.lastGlanceDesktop = new Proxy({ info }, {
    get(t, k) {
      if (k === 'info') return info
      if (typeof k !== 'string' || k === 'then') return undefined
      return (t[k] ??= group(k))
    },
  })
}

if (WHAT === 'mac' || WHAT === 'all') {
  console.log('mac')
  const size = { width: 1280, height: 800, dsf: 2.25, mobile: false }
  const { ctx, page } = await loadSeeded(browser, size, { url: MAC_URL, init: [desktopStandIn, null] })
  await shot(page, 'mac-01-dashboard')
  // The popup's snapshot comes from this window, as on a real Mac.
  await page.waitForFunction(() => typeof window.__lgSnapshot === 'string', null, { timeout: 15000 })
  const trayJson = await page.evaluate(() => window.__lgSnapshot)

  await openChore(page, DATA.macHistory)
  await shot(page, 'mac-04-history')
  await closeOverlay(page)

  await page.getByRole('button', { name: t('app.settings') }).first().click()
  await page.getByRole('dialog').first().waitFor({ timeout: 8000 })
  await page.getByRole('button', { name: new RegExp(t('settings.integrations')) }).first().click()
  await page.waitForTimeout(600)
  // Integrations scrolled to "On this computer", as in the English frame.
  await page.getByText(t('localIntegrations.title'), { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(400)
  await settlePointer(page)
  await shot(page, 'mac-05-ai-assistant')
  await closeOverlay(page)

  await switchMode(page, 'people', t('people.home.reachOut'))
  await shot(page, 'mac-02-people')
  await ctx.close()

  // The menu bar popup at its real size, 380 x 560, over the same snapshot.
  {
    const { ctx: c2, page: p2 } = await newPage(browser, { width: 380, height: 560, dsf: 2.25, mobile: false },
      [desktopStandIn, trayJson])
    await p2.goto(MAC_URL + '?tray=1', { waitUntil: 'networkidle' })
    await p2.waitForTimeout(2000)
    await settlePointer(p2)
    await shot(p2, 'mac-03-tray-popup')
    await c2.close()
  }
}

await browser.close()
