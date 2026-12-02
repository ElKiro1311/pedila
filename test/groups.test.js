'use strict'
// The chat list's groups (pinned, today, yesterday…): which group each chat goes to, which ones a collapsed
// group hides and how each connection's collapsed groups are saved.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Settings, sanitize, defaults, GROUP_ID, COLLAPSED_MAX } = require('../src/main/settings')

const load = async () => ({ ...(await import('../src/shell/groups.mjs')), i18n: await import('../src/shell/i18n.mjs') })
// Local times, as the screen sees them (the tests pass in any time zone).
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()

test('groups: each chat goes to its day, with ids that don’t change from one day to the next', async () => {
  const { chatGroup } = await load()
  const now = at(2026, 12, 1, 15, 41)
  const id = ms => chatGroup(ms, now).id
  assert.equal(id(at(2026, 12, 1, 0, 0)), 'today')
  assert.equal(id(at(2026, 12, 1, 23, 59)), 'today')
  assert.equal(id(at(2026, 12, 2, 9)), 'today') // ahead of this PC's clock
  assert.equal(id(at(2026, 11, 30, 23, 59)), 'yesterday')
  assert.equal(id(at(2026, 11, 30, 0, 0)), 'yesterday')
  assert.equal(id(at(2026, 11, 29, 23, 59)), 'week')
  assert.equal(id(at(2026, 11, 25, 0, 0)), 'week')
  assert.equal(id(at(2026, 11, 24, 23, 59)), 'm:2026-11')
  assert.equal(id(at(2026, 1, 3)), 'm:2026-01')
  assert.equal(id(at(2025, 12, 31)), 'y:2025')
  assert.equal(id(0), 'older')
  // The next day, yesterday's group is still called 'yesterday' (a collapsed one stays collapsed).
  assert.equal(chatGroup(at(2026, 12, 1, 10), at(2026, 12, 2, 8)).id, 'yesterday')
  // New year: the last days of December go to the last 7 days, the rest of December to its year.
  const jan2 = at(2027, 1, 2, 10)
  assert.equal(chatGroup(at(2026, 12, 29), jan2).id, 'week')
  assert.equal(chatGroup(at(2026, 12, 20), jan2).id, 'y:2026')
})

test('groups: a day of 23 or 25 hours (daylight saving) still has its yesterday', async () => {
  const { chatGroup } = await load()
  // The day after each clock change of 2026-27 in three zones: New York (back on November 1, forward on March 14),
  // Madrid (October 25, March 28) and Sydney (forward on October 4, back on April 4). The zone is set here, so
  // the test also catches a fixed 24-hour day on a PC in a zone without daylight saving (Node applies TZ at once).
  const zones = { 'America/New_York': [[2026, 11, 2], [2027, 3, 15]], 'Europe/Madrid': [[2026, 10, 26], [2027, 3, 29]], 'Australia/Sydney': [[2026, 10, 5], [2027, 4, 5]] }
  const before = process.env.TZ
  const system = Intl.DateTimeFormat().resolvedOptions().timeZone
  try {
    for (const [zone, days] of Object.entries(zones)) {
      process.env.TZ = zone
      for (const [y, m, d] of days) {
        const where = `${zone} ${y}-${m}-${d}`
        // The day before really had 23 or 25 hours (otherwise the zone didn't apply and this proves nothing).
        assert.notEqual(new Date(y, m - 1, d).getTime() - new Date(y, m - 1, d - 1).getTime(), 86400000, where)
        const now = new Date(y, m - 1, d, 0, 30).getTime()
        assert.equal(chatGroup(new Date(y, m - 1, d - 1, 0, 30).getTime(), now).id, 'yesterday', where)
        assert.equal(chatGroup(new Date(y, m - 1, d - 1, 0, 0).getTime(), now).id, 'yesterday', where)
        assert.equal(chatGroup(new Date(y, m - 1, d - 2, 23, 30).getTime(), now).id, 'week', where)
        assert.equal(chatGroup(new Date(y, m - 1, d - 6, 0, 0).getTime(), now).id, 'week', where)
        assert.notEqual(chatGroup(new Date(y, m - 1, d - 7, 23, 59).getTime(), now).id, 'week', where)
      }
    }
  } finally {
    // Deleting TZ alone leaves the last zone in place (Node 24): setting it again is what changes it.
    process.env.TZ = before === undefined ? system : before
    if (before === undefined) { delete process.env.TZ }
  }
  assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, system, 'the zone is the one from before')
})

test('groups: a date out of range neither breaks the list nor makes a group that can’t be saved', async () => {
  const { chatGroup } = await load()
  const now = at(2026, 12, 1, 15)
  // A last use in nanoseconds (out of range for a date): with today, like any date ahead of the clock.
  assert.deepEqual(chatGroup(1764600000000000000, now), { id: 'today', label: 'Today' })
  assert.deepEqual(chatGroup(1e20, now), { id: 'today', label: 'Today' })
  assert.deepEqual(chatGroup(-1e20, now), { id: 'older', label: 'Older' })
  assert.deepEqual(chatGroup(NaN, now), { id: 'older', label: 'Older' })
  // A real date, but before the year 1000 (a year settings.json doesn't take): with the older ones.
  assert.deepEqual(chatGroup(-6e13, now), { id: 'older', label: 'Older' })
  assert.deepEqual(chatGroup(-6.3e13, now), { id: 'older', label: 'Older' })
  assert.equal(chatGroup(new Date(1000, 0, 1).getTime(), now).id, 'y:1000')
  for (const ms of [1764600000000000000, 1e20, -1e20, NaN, Infinity, -Infinity, -6e13, -6.3e13, -8.64e15]) { assert.match(chatGroup(ms, now).id, GROUP_ID, String(ms)) }
})

test('collapsed groups: when the year changes, the collapsed months become their year, collapsed', async () => {
  const { normalizeCollapsed, chatGroup, listGroups, COLLAPSED_MAX: SHELL_MAX } = await load()
  assert.equal(SHELL_MAX, COLLAPSED_MAX)
  const jan = at(2027, 1, 1, 9)
  assert.deepEqual(normalizeCollapsed(['pinned', 'm:2026-03', 'today', 'm:2026-11', 'm:2027-01', 'y:2025', 'm:2025-12'], jan), ['pinned', 'today', 'y:2026', 'm:2027-01', 'y:2025'])
  // The same year: nothing changes (also a month ahead of the clock).
  const same = ['pinned', 'm:2026-03', 'm:2026-12', 'y:2024', 'm:2027-02']
  assert.deepEqual(normalizeCollapsed(same, at(2026, 12, 31, 23)), same)
  // Repeats: the last one counts; and at most as many as settings.json keeps, the last ones.
  assert.deepEqual(normalizeCollapsed(['today', 'pinned', 'today'], jan), ['pinned', 'today'])
  const many = Array.from({ length: 80 }, (_, i) => `y:${1900 + i}`)
  assert.deepEqual(normalizeCollapsed(many, jan), many.slice(-COLLAPSED_MAX))
  // The 11 months of 2026 that were collapsed on December 30 stay out of sight on January 1, as "2026".
  const rows = Array.from({ length: 11 }, (_, i) => ({ id: 'c' + i, ms: at(2026, 11 - i, 10) }))
  const months = rows.map(r => chatGroup(r.ms, at(2026, 12, 30)).id)
  assert.equal(new Set(months).size, 11)
  const after = listGroups(rows, { now: jan, collapsed: new Set(normalizeCollapsed(months, jan)) })
  assert.deepEqual(after.map(g => [g.id, g.collapsed, g.hidden]), [['y:2026', true, 11]])
  // What the screen saves is what settings.json keeps, and the other way round.
  assert.deepEqual(sanitize({ list: { collapsed: { local: normalizeCollapsed(many, jan) } } }).list.collapsed.local, normalizeCollapsed(many, jan))
})

test('groups: their names in English and in Spanish', async () => {
  const { chatGroup, listGroups, i18n } = await load()
  const now = at(2026, 12, 1, 15)
  const names = () => [at(2026, 12, 1), at(2026, 11, 30), at(2026, 11, 27), at(2026, 10, 5), at(2025, 5, 1), 0].map(ms => chatGroup(ms, now).label)
  assert.deepEqual(names(), ['Today', 'Yesterday', 'Last 7 days', 'October', '2025', 'Older'])
  assert.equal(listGroups([{ id: 'a', pinned: true, ms: now }], { now })[0].label, '📌 Pinned')
  try {
    i18n.setLang('es')
    assert.deepEqual(names(), ['Hoy', 'Ayer', 'Últimos 7 días', 'Octubre', '2025', 'Anteriores'])
    assert.equal(listGroups([{ id: 'a', pinned: true, ms: now }], { now })[0].label, '📌 Fijados')
  } finally {
    i18n.setLang('en')
  }
})

test('groups: pinned first, then by day; a collapsed one only keeps the open chat in sight', async () => {
  const { listGroups } = await load()
  const now = at(2026, 12, 1, 15)
  const rows = [
    { id: 't1', ms: at(2026, 12, 1, 14) },
    { id: 'p1', pinned: true, ms: at(2026, 12, 1, 13) },
    { id: 't2', ms: at(2026, 12, 1, 9) },
    { id: 'y1', ms: at(2026, 11, 30, 20) },
    { id: 'p2', pinned: true, ms: at(2026, 10, 2) },
    { id: 'y2', ms: at(2026, 11, 30, 8) },
    { id: 'o1', ms: at(2026, 10, 4) }
  ]
  const shape = gs => gs.map(g => `${g.id}:${g.rows.map(r => r.id).join(',')}${g.collapsed ? ` [${g.hidden}/${g.total}${g.busy ? ' busy' : ''}]` : ''}`)
  assert.deepEqual(shape(listGroups(rows, { now })), ['pinned:p1,p2', 'today:t1,t2', 'yesterday:y1,y2', 'm:2026-10:o1'])
  // Collapsed: nothing in sight but the open chat; the header counts the others.
  const collapsed = new Set(['today', 'pinned', 'm:2026-10'])
  assert.deepEqual(shape(listGroups(rows, { now, collapsed, openId: 't2' })), ['pinned: [2/2]', 'today:t2 [1/2]', 'yesterday:y1,y2', 'm:2026-10: [1/1]'])
  // Hermes working on a hidden chat shows on the header; on the open one (in sight) it doesn't.
  const busy = r => r.id === 't1' || r.id === 'y1'
  assert.deepEqual(shape(listGroups(rows, { now, collapsed, openId: 't2', busy })), ['pinned: [2/2]', 'today:t2 [1/2 busy]', 'yesterday:y1,y2', 'm:2026-10: [1/1]'])
  assert.deepEqual(shape(listGroups(rows, { now, collapsed, openId: 't1', busy })), ['pinned: [2/2]', 'today:t1 [1/2]', 'yesterday:y1,y2', 'm:2026-10: [1/1]'])
  // A search shows every match: nothing is collapsed and the headers aren't buttons.
  const found = listGroups(rows.filter(r => r.id !== 'y2'), { now, collapsed, searching: true })
  assert.deepEqual(shape(found), ['pinned:p1,p2', 'today:t1,t2', 'yesterday:y1', 'm:2026-10:o1'])
  assert.ok(found.every(g => !g.collapsible && !g.collapsed && g.hidden === 0))
  assert.ok(listGroups(rows, { now }).every(g => g.collapsible))
  assert.deepEqual(listGroups([], { now, collapsed }), [])
})

test('groups: what Hermes is at work in goes first, in "Active now", pinned or not', async () => {
  const { listGroups, normalizeCollapsed, i18n } = await load()
  const now = at(2026, 12, 1, 15)
  const rows = [
    { id: 't1', ms: at(2026, 12, 1, 14) },
    { id: 'p1', pinned: true, ms: at(2026, 12, 1, 13) },
    { id: 't2', ms: at(2026, 12, 1, 9) },
    { id: 'y1', ms: at(2026, 11, 30, 20) },
    { id: 'o1', ms: at(2026, 10, 4) }
  ]
  const shape = gs => gs.map(g => `${g.id}:${g.rows.map(r => r.id).join(',')}${g.collapsed ? ` [${g.hidden}/${g.total}${g.busy ? ' busy' : ''}]` : ''}`)
  // Nothing at work: the list as before.
  assert.deepEqual(shape(listGroups(rows, { now })), ['pinned:p1', 'today:t1,t2', 'yesterday:y1', 'm:2026-10:o1'])
  assert.deepEqual(shape(listGroups(rows, { now, active: () => 0 })), shape(listGroups(rows, { now })))
  // At work: on top, the last one to start first, whatever its day; a pinned one leaves "Pinned" while it works.
  const since = { t2: 100, p1: 300, o1: 200 }
  const active = r => since[r.id] || 0
  assert.deepEqual(shape(listGroups(rows, { now, active })), ['active:p1,o1,t2', 'today:t1', 'yesterday:y1'])
  // The ones that started together: in the list's order (the newest first). A plain true counts too.
  assert.deepEqual(shape(listGroups(rows, { now, active: r => (['y1', 't1'].includes(r.id) ? 5 : 0) })), ['active:t1,y1', 'pinned:p1', 'today:t2', 'm:2026-10:o1'])
  assert.deepEqual(shape(listGroups(rows, { now, active: r => r.id === 'o1' || r.id === 't2' })), ['active:t2,o1', 'pinned:p1', 'today:t1', 'yesterday:y1'])
  // Its place doesn't depend on its last use (Hermes keeps touching it while it works).
  const touched = rows.map(r => (r.id === 't2' ? { ...r, ms: now } : r)).sort((a, b) => b.ms - a.ms)
  assert.deepEqual(shape(listGroups(touched, { now, active })), ['active:p1,o1,t2', 'today:t1', 'yesterday:y1'])
  // Collapsed: only the open chat stays in sight, and the header says Hermes works in what it hides.
  const shut = new Set(['active', 'today'])
  assert.deepEqual(shape(listGroups(rows, { now, active, collapsed: shut, openId: 'o1' })), ['active:o1 [2/3 busy]', 'today: [1/1]', 'yesterday:y1'])
  // Searching: the matches at work are on top too, and nothing can be collapsed.
  const found = listGroups(rows.filter(r => r.id !== 't2'), { now, active, collapsed: shut, searching: true })
  assert.deepEqual(shape(found), ['active:p1,o1', 'today:t1', 'yesterday:y1'])
  assert.ok(found.every(g => !g.collapsible && !g.collapsed))
  // Its name in both languages.
  assert.equal(listGroups(rows, { now, active })[0].label, 'Active now')
  try {
    i18n.setLang('es')
    assert.equal(listGroups(rows, { now, active })[0].label, 'Activos ahora')
  } finally {
    i18n.setLang('en')
  }
  // A collapsed "Active now" is saved like any other group, and stays when the year changes.
  assert.deepEqual(sanitize({ list: { collapsed: { local: ['active', 'today', 'activ', 'Active'] } } }).list.collapsed.local, ['active', 'today'])
  assert.deepEqual(normalizeCollapsed(['active', 'm:2026-11'], at(2027, 1, 1, 9)), ['active', 'y:2026'])
})

test('groups: every id the list gives can be saved, and nothing else', async () => {
  const { chatGroup, listGroups } = await load()
  const now = at(2026, 12, 1, 15)
  const ids = new Set(['pinned', ...listGroups([{ id: 'p', pinned: true, ms: now }, { id: 'a', ms: now }], { now, active: r => (r.id === 'a' ? 1 : 0) }).map(g => g.id)])
  assert.ok(ids.has('active'))
  for (let d = 0; d < 800; d++) { ids.add(chatGroup(now - d * 86400000, now).id) }
  ids.add(chatGroup(0, now).id)
  for (const id of ids) { assert.match(id, GROUP_ID, id) }
  assert.ok(ids.size > 15)
  for (const bad of ['', 'Today', 'm:2026-13', 'm:2026-00', 'm:2026-1', 'y:26', 'pinned ', '__proto__', 'x'.repeat(500)]) { assert.doesNotMatch(bad, GROUP_ID, JSON.stringify(bad)) }
})

test('collapsed groups: in settings.json, each connection with its own', () => {
  assert.deepEqual(defaults().list, { collapsed: { local: [], server: [] } })
  assert.deepEqual(sanitize({}).list, defaults().list) // settings from before 0.24
  const l = sanitize({ list: { collapsed: { local: ['today', 'pinned', 'today', 'Today', 7, null, 'm:2026-11'], server: 'today', claude: ['today'] } } }).list
  assert.deepEqual(l, { collapsed: { local: ['pinned', 'today', 'm:2026-11'], server: [] } })
  assert.deepEqual(sanitize({ list: [] }).list, defaults().list)
  assert.deepEqual(sanitize({ list: { collapsed: ['today'] } }).list, defaults().list)
  // Too many: the newest stay (the last ones).
  const many = Array.from({ length: 100 }, (_, i) => `y:${1900 + i}`)
  const kept = sanitize({ list: { collapsed: { local: many } } }).list.collapsed.local
  assert.equal(kept.length, COLLAPSED_MAX)
  assert.equal(kept.at(-1), 'y:1999')
  assert.ok(!kept.includes('y:1900'))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pedila-grupos-'))
  try {
    const st = new Settings(dir)
    st.patch({ list: { collapsed: { local: ['today', 'pinned'] } } })
    st.patch({ list: { collapsed: { server: ['yesterday'] } } })
    // Other settings don't touch them.
    st.patch({ window: { sidePanel: false }, layout: { swap: true } })
    assert.deepEqual(st.publicView().list.collapsed, { local: ['today', 'pinned'], server: ['yesterday'] })
    st.patch({ list: { collapsed: { local: [] } } })
    st.patch({ list: { other: 1 } })
    const again = new Settings(dir).load()
    assert.deepEqual(again.list, { collapsed: { local: [], server: ['yesterday'] } })
    assert.equal(again.window.sidePanel, false)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
