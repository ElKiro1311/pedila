// The chat list's groups: the pinned chats first, then by day (today, yesterday, the last 7 days, each month
// of this year, earlier years). Any group can be collapsed; a collapsed group only keeps the open chat in
// sight. No dependencies other than the language, so that the tests can load it as is.

import { tr, locale } from './i18n.mjs'

const DAY = 86400000
const startOfDay = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }

/**
 * The group of a chat last used at `ms` (milliseconds; 0 = no date): { id, label }. The id doesn't change
 * from one day to the next (yesterday's group is always 'yesterday'), so a collapsed group stays collapsed:
 * 'today', 'yesterday', 'week' (the 5 days before them), 'm:2026-10' (a month of this year), 'y:2025' (an
 * earlier year) or 'older' (no date). The ids are saved in settings.json: GROUP_ID in src/main/settings.js
 * has to accept every one of them.
 */
export function chatGroup(ms, now = Date.now()) {
  if (!ms) { return { id: 'older', label: tr('Older') } }
  const today = startOfDay(now)
  const day = startOfDay(ms)
  // A date ahead of this PC's clock counts as today, and so does one too far ahead to be a date at all
  // (nanoseconds, say).
  if (day >= today || (!Number.isFinite(day) && ms > 0)) { return { id: 'today', label: tr('Today') } }
  if (!Number.isFinite(day)) { return { id: 'older', label: tr('Older') } }
  // Half a day of margin: with daylight saving changes a day lasts 23 or 25 hours.
  if (day >= startOfDay(today - DAY / 2)) { return { id: 'yesterday', label: tr('Yesterday') } }
  if (day > today - 6.5 * DAY) { return { id: 'week', label: tr('Last 7 days') } }
  const d = new Date(ms)
  const year = d.getFullYear()
  // Before the year 1000 it can only be a wrong date, and its id couldn't be saved (settings.json takes 4 digits).
  if (year < 1000) { return { id: 'older', label: tr('Older') } }
  if (year !== new Date(now).getFullYear()) { return { id: `y:${year}`, label: String(year) } }
  const month = new Intl.DateTimeFormat(locale(), { month: 'long' }).format(d)
  return { id: `m:${year}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: month.charAt(0).toLocaleUpperCase(locale()) + month.slice(1) }
}

// How many collapsed groups each list keeps (the same limit as settings.json).
export const COLLAPSED_MAX = 64

/**
 * The collapsed groups as they can be now. When the year changes, a month of the year before ('m:2026-11')
 * no longer has a group of its own: its chats go to that year's group ('y:2026'), which stays collapsed
 * too. Without repeats (the last one counts) and at most COLLAPSED_MAX, the last ones.
 */
export function normalizeCollapsed(ids, now = Date.now()) {
  const year = new Date(now).getFullYear()
  const out = []
  for (const raw of ids) {
    const m = /^m:(\d{4})-\d{2}$/.exec(raw)
    const id = m && Number(m[1]) < year ? `y:${m[1]}` : raw
    const i = out.indexOf(id)
    if (i >= 0) { out.splice(i, 1) }
    out.push(id)
  }
  return out.slice(-COLLAPSED_MAX)
}

/**
 * The groups of a chat list, in order. `rows` come newest first, each one with { id, pinned, ms }.
 * Options:
 * - collapsed: the ids of the collapsed groups (a Set);
 * - openId: the chat open now. It stays in sight inside a collapsed group, so that a new chat doesn't vanish
 *   into a collapsed "Today";
 * - busy(row): whether Hermes is working on that chat;
 * - searching: a search shows every match, so nothing is collapsed (and the groups can't be collapsed).
 * Each group: { id, label, rows (the ones shown), total, collapsed, collapsible, hidden (how many are out of
 * sight), busy (Hermes is working on one of those) }.
 */
export function listGroups(rows, { collapsed = new Set(), openId = null, busy = () => false, searching = false, now = Date.now() } = {}) {
  const groups = new Map()
  const add = (g, r) => {
    if (!groups.has(g.id)) { groups.set(g.id, { ...g, all: [] }) }
    groups.get(g.id).all.push(r)
  }
  for (const r of rows) { if (r.pinned) { add({ id: 'pinned', label: tr('📌 Pinned') }, r) } }
  for (const r of rows) { if (!r.pinned) { add(chatGroup(r.ms, now), r) } }
  return [...groups.values()].map(({ all, ...g }) => {
    const shut = !searching && collapsed.has(g.id)
    const out = shut ? all.filter(r => r.id !== openId) : []
    return { ...g, rows: shut ? all.filter(r => r.id === openId) : all, total: all.length, collapsed: shut, collapsible: !searching, hidden: out.length, busy: out.some(r => Boolean(busy(r))) }
  })
}
