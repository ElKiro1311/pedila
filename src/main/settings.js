'use strict'
// Settings in %APPDATA%\Pedila\settings.json. Atomic saving (tmp + rename); on loading, unknown keys are
// removed, values are brought into their range and an unreadable file is renamed to .broken and the
// defaults are used.
const fs = require('node:fs')
const path = require('node:path')
const { tr } = require('./i18n')

// 'tema' = the chosen theme's color; the others replace it. (These names are saved in settings.json: they
// stay in Spanish.)
const ACCENTS = ['tema', 'oro', 'violeta', 'turquesa', 'ambar', 'rosa', 'azul']
// Color palettes; each one has a light and a dark mode. "clasico" is the one of the earlier 0.x versions.
const PALETTES = ['mensajera', 'clasico', 'egeo', 'anfora', 'olivo', 'claude']
// Mode: the system's, dark or light.
const THEMES = ['system', 'dark', 'light']
// 'auto' = the system's language. Settings saved before 0.16 have none: those versions were only in Spanish.
const LANGUAGES = ['auto', 'en', 'es']
const PET_SIZES = ['pequena', 'normal', 'grande']
// The pet the app brings: Pedila, the messenger (drawn for it); the others are chosen from the Petdex
// catalog.
const DEFAULT_PET = 'pedila'
const SLUG = /^[a-z0-9][a-z0-9-]{0,100}$/
// Widths the chat list and the right panel can have (the screen uses the same ones).
const SIDE_WIDTH = [240, 520]
const PANEL_WIDTH = [240, 680]

// What can be ordered or hidden (the screen uses the same names).
const LAYOUT_CONNS = ['local', 'server']
const LAYOUT_CARDS = ['ahora', 'tareas', 'chat', 'uso', 'cuotas', 'modelos', 'conexiones']
// How the panel is seen: everything in less space, or with every detail.
const PANEL_VIEWS = ['simple', 'advanced']
const LAYOUT_SHOW = ['attach', 'model', 'reason', 'readonly', 'hint', 'suggestions', 'search', 'version', 'usageButton']
// The chat list's groups that can be collapsed (src/shell/groups.mjs gives these ids): the chats Hermes is at
// work in right now, the pinned chats, today, yesterday, the last 7 days, a month ('m:2026-10'), a year
// ('y:2025') and the ones with no date.
const GROUP_ID = /^(?:active|pinned|today|yesterday|week|older|m:\d{4}-(?:0[1-9]|1[0-2])|y:\d{4})$/
// How many each connection keeps, the last ones added (the screen turns the months of an earlier year into
// that year, so there are a few dozen at most).
const COLLAPSED_MAX = 64
// The model picker of each connection: favorite models, the last ones chosen, the order of its columns (the
// providers), the providers hidden and whether Hermes's default was chosen on purpose for new chats (then
// Pedila doesn't propose a model on your network instead). How many of each list it keeps:
const PICKER_MAX = { favorites: 60, recent: 8, order: 60, hidden: 60 }

const emptyPicker = () => ({ favorites: [], recent: [], order: [], hidden: [], hermesDefault: false })

function defaultLayout() {
  return {
    conns: LAYOUT_CONNS.slice(),
    connsHidden: [],
    cards: LAYOUT_CARDS.slice(),
    // The cards that are shown in the panel's advanced view and in the simple one (`cards` gives the order).
    cardsChats: LAYOUT_CARDS.slice(),
    cardsSimple: LAYOUT_CARDS.slice(),
    swap: false,
    show: Object.fromEntries(LAYOUT_SHOW.map(k => [k, true]))
  }
}

/**
 * A list with only known names, no repeats and, if it's an order, with all of them (the missing ones at the
 * end).
 */
function idList(v, known, complete) {
  const out = Array.isArray(v) ? [...new Set(v.filter(x => known.includes(x)))] : []
  if (complete) { for (const k of known) { if (!out.includes(k)) { out.push(k) } } }
  return out
}

function sanitizeLayout(raw) {
  const d = defaultLayout()
  if (!isObj(raw)) { return d }
  const cardsChats = Array.isArray(raw.cardsChats) ? idList(raw.cardsChats, LAYOUT_CARDS, false) : d.cardsChats
  const l = {
    conns: idList(raw.conns, LAYOUT_CONNS, true),
    connsHidden: idList(raw.connsHidden, LAYOUT_CONNS, false),
    cards: idList(raw.cards, LAYOUT_CARDS, true),
    cardsChats,
    // Settings from before there were two views: the cards that were hidden stay hidden in both.
    cardsSimple: Array.isArray(raw.cardsSimple) ? idList(raw.cardsSimple, LAYOUT_CARDS, false) : cardsChats.slice(),
    swap: bool(raw.swap, false),
    show: {}
  }
  // At least one connection always stays in sight.
  if (l.connsHidden.length >= LAYOUT_CONNS.length) { l.connsHidden = [] }
  const show = isObj(raw.show) ? raw.show : {}
  for (const k of LAYOUT_SHOW) { l.show[k] = bool(show[k], true) }
  return l
}

function defaults() {
  return {
    schema: 1,
    language: 'auto',
    look: { palette: 'mensajera', theme: 'system', accent: 'tema', textSize: 100 },
    // Addresses of your server's `hermes dashboard` (filled in in Settings → Server).
    server: { urls: [], enabled: true },
    local: { enabled: true },
    lastConnection: 'local',
    models: { local: null, server: null },
    notify: { enabled: true, done: true, needs: true, failed: true, minDurationSec: 10, sound: true, chime: true, badge: true },
    // Reasoning level of new chats: '' = the one Hermes has.
    chat: { reasoning: '' },
    // Quick phrases inserted by typing "/" at the beginning.
    snippets: [
      { name: tr('Summarize'), text: tr('Sum up what came before in 5 short points.') },
      { name: tr('Explain simply'), text: tr('Explain it to me as if I knew nothing about it, step by step.') },
      { name: tr('Review'), text: tr('Go over what you did and tell me whether anything could fail.') }
    ],
    shortcut: { enabled: true },
    // Address of a folder with version.json to look for new versions ('' = don't look).
    // autoInstall: install them by itself when Pedila has been unused for 10 min (and Hermes isn't
    // working).
    updates: { url: '', auto: true, autoInstall: true },
    // Hermes: update it by itself (the installations Hermes knows how to update) after 10 min unused.
    hermes: { autoUpdate: true },
    pet: { visible: true, size: 'normal', slug: DEFAULT_PET },
    // sidePanel: the right panel with usage and parameters, and panelView how it's seen. sideWidth / panelWidth:
    // the width of the chat list and of the panel in pixels, adjusted by dragging their line (null = the
    // default). The simple view has a width of its own.
    window: { bounds: null, maximized: false, closeToTray: true, openAtLogin: false, sidePanel: true, panelView: 'simple', sideWidth: null, panelWidth: null, panelWidthSimple: null },
    // Layout: order and visibility of the tabs, the panel's cards and the buttons; swap = chat list on the
    // right and panel on the left.
    layout: defaultLayout(),
    // The chat list: the groups (pinned, today, yesterday…) collapsed in each connection's list.
    list: { collapsed: { local: [], server: [] } },
    // The model picker of each connection (see PICKER_MAX).
    picker: { local: emptyPicker(), server: emptyPicker() },
    secrets: { server: null }
  }
}

/** Known group ids, without repeats (the last one counts); if there are too many, the last ones added. */
function groupIds(v) {
  if (!Array.isArray(v)) { return [] }
  const out = []
  for (const x of v) {
    if (typeof x !== 'string' || !GROUP_ID.test(x)) { continue }
    const i = out.indexOf(x)
    if (i >= 0) { out.splice(i, 1) }
    out.push(x)
  }
  return out.slice(-COLLAPSED_MAX)
}

/** A connection's model picker: provider names and models as Hermes gives them, without repeats, the last ones that fit. */
function sanitizePicker(raw) {
  const p = emptyPicker()
  if (!isObj(raw)) { return p }
  const name = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max
  const models = (v, max) => {
    const seen = new Set()
    const out = []
    for (const x of Array.isArray(v) ? v : []) {
      if (!isObj(x) || !name(x.provider, 100) || !name(x.model, 200)) { continue }
      const k = x.provider + '\n' + x.model
      if (!seen.has(k)) { seen.add(k); out.push({ provider: x.provider, model: x.model }) }
    }
    return out
  }
  const names = v => [...new Set((Array.isArray(v) ? v : []).filter(x => name(x, 100)))]
  // The favorites keep the ones added last; the recent ones and the order, the first ones (newest first).
  p.favorites = models(raw.favorites).slice(-PICKER_MAX.favorites)
  p.recent = models(raw.recent).slice(0, PICKER_MAX.recent)
  p.order = names(raw.order).slice(0, PICKER_MAX.order)
  p.hidden = names(raw.hidden).slice(0, PICKER_MAX.hidden)
  p.hermesDefault = raw.hermesDefault === true
  return p
}

const isObj = v => v && typeof v === 'object' && !Array.isArray(v)
const pick = (v, list, d) => (list.includes(v) ? v : d)
const bool = (v, d) => (typeof v === 'boolean' ? v : d)
const clampInt = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d)

function validUrl(u) {
  try {
    const p = new URL(u)
    return (p.protocol === 'http:' || p.protocol === 'https:') && !p.username && !p.password ? p.origin : null
  } catch { return null }
}

function sanitize(raw) {
  const d = defaults()
  if (!isObj(raw)) { return d }
  const s = d
  s.language = pick(raw.language, LANGUAGES, raw.language === undefined ? 'es' : 'auto')
  const look = isObj(raw.look) ? raw.look : {}
  // Settings from before 0.5 (without a palette): they move to the new theme and pet, like a new
  // installation.
  const upgrade = isObj(raw.look) && look.palette === undefined
  s.look.palette = pick(look.palette, PALETTES, d.look.palette)
  s.look.theme = pick(look.theme, THEMES, d.look.theme)
  s.look.accent = upgrade ? 'tema' : pick(look.accent, ACCENTS, d.look.accent)
  s.look.textSize = clampInt(look.textSize, 80, 140, d.look.textSize)
  const server = isObj(raw.server) ? raw.server : {}
  const urls = Array.isArray(server.urls) ? server.urls.map(validUrl).filter(Boolean).slice(0, 4) : []
  s.server.urls = urls.length ? [...new Set(urls)] : d.server.urls
  s.server.enabled = bool(server.enabled, true)
  s.local.enabled = bool(isObj(raw.local) ? raw.local.enabled : undefined, true)
  s.lastConnection = pick(raw.lastConnection, ['local', 'server'], 'local')
  const models = isObj(raw.models) ? raw.models : {}
  for (const c of ['local', 'server']) {
    const m = models[c]
    s.models[c] = isObj(m) && typeof m.model === 'string' && m.model && m.model.length <= 200 && typeof m.provider === 'string' && m.provider.length <= 100
      ? { model: m.model, provider: m.provider, local: Boolean(m.local) } : null
  }
  const n = isObj(raw.notify) ? raw.notify : {}
  for (const k of ['enabled', 'done', 'needs', 'failed', 'sound', 'chime', 'badge']) { s.notify[k] = bool(n[k], d.notify[k]) }
  const chat = isObj(raw.chat) ? raw.chat : {}
  // The same levels the 🧠 button offers (Hermes takes them all).
  s.chat.reasoning = pick(chat.reasoning, ['', 'low', 'medium', 'high', 'xhigh', 'max'], '')
  if (Array.isArray(raw.snippets)) {
    s.snippets = raw.snippets.filter(x => isObj(x) && typeof x.name === 'string' && typeof x.text === 'string' && x.name.trim() && x.text.trim())
      .slice(0, 60).map(x => ({ name: x.name.trim().slice(0, 40), text: x.text.slice(0, 4000) }))
  }
  s.shortcut.enabled = bool(isObj(raw.shortcut) ? raw.shortcut.enabled : undefined, true)
  const up = isObj(raw.updates) ? raw.updates : {}
  s.updates.url = typeof up.url === 'string' && up.url ? (validUrl(up.url) ? up.url.replace(/[/]+$/, '') : '') : ''
  s.updates.auto = bool(up.auto, true)
  s.updates.autoInstall = bool(up.autoInstall, true)
  s.hermes.autoUpdate = bool(isObj(raw.hermes) ? raw.hermes.autoUpdate : undefined, true)
  s.notify.minDurationSec = clampInt(n.minDurationSec, 0, 3600, d.notify.minDurationSec)
  const pet = isObj(raw.pet) ? raw.pet : {}
  s.pet.visible = bool(pet.visible, true)
  s.pet.size = pick(pet.size, PET_SIZES, 'normal')
  s.pet.slug = typeof pet.slug === 'string' && SLUG.test(pet.slug) && !(upgrade && pet.slug === 'code-default') ? pet.slug : DEFAULT_PET
  const w = isObj(raw.window) ? raw.window : {}
  const b = isObj(w.bounds) ? w.bounds : null
  s.window.bounds = b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width >= 600 && b.height >= 420
    ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } : null
  s.window.maximized = bool(w.maximized, false)
  s.window.closeToTray = bool(w.closeToTray, true)
  s.window.openAtLogin = bool(w.openAtLogin, false)
  s.window.sidePanel = bool(w.sidePanel, true)
  s.window.sideWidth = clampInt(w.sideWidth, SIDE_WIDTH[0], SIDE_WIDTH[1], null)
  s.window.panelWidth = clampInt(w.panelWidth, PANEL_WIDTH[0], PANEL_WIDTH[1], null)
  s.window.panelWidthSimple = clampInt(w.panelWidthSimple, PANEL_WIDTH[0], PANEL_WIDTH[1], null)
  s.window.panelView = pick(w.panelView, PANEL_VIEWS, 'simple')
  s.layout = sanitizeLayout(raw.layout)
  const list = isObj(raw.list) ? raw.list : {}
  const collapsed = isObj(list.collapsed) ? list.collapsed : {}
  for (const c of ['local', 'server']) { s.list.collapsed[c] = groupIds(collapsed[c]) }
  const picker = isObj(raw.picker) ? raw.picker : {}
  for (const c of ['local', 'server']) { s.picker[c] = sanitizePicker(picker[c]) }
  const sec = isObj(raw.secrets) ? raw.secrets : {}
  s.secrets.server = typeof sec.server === 'string' && sec.server.length < 20000 ? sec.server : null
  return s
}

class Settings {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json')
    this.data = defaults()
  }

  load() {
    try {
      // Without the BOM some editors add (Notepad, PowerShell 5): otherwise the settings would be lost.
      this.data = sanitize(JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^﻿/, '')))
    } catch (e) {
      if (e.code !== 'ENOENT') {
        try { fs.renameSync(this.file, this.file + '.broken') } catch {}
      }
      this.data = defaults()
    }
    return this.data
  }

  save() {
    const tmp = this.file + '.tmp'
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    fs.renameSync(tmp, this.file)
  }

  /** Applies a partial patch from the interface (never touches `secrets`). */
  patch(partial) {
    if (!isObj(partial)) { return this.data }
    const next = JSON.parse(JSON.stringify(this.data))
    for (const key of ['look', 'server', 'notify', 'pet', 'window', 'models', 'chat', 'shortcut', 'updates', 'hermes', 'layout']) {
      if (isObj(partial[key])) { next[key] = { ...next[key], ...partial[key] } }
    }
    // Each connection's collapsed groups go on their own: a patch with one of them leaves the other as it was.
    if (isObj(partial.list) && isObj(partial.list.collapsed)) {
      next.list = { ...next.list, collapsed: { ...next.list.collapsed, ...partial.list.collapsed } }
    }
    // The model picker the same way, and each of its lists on its own (favorites, recent, order, hidden).
    if (isObj(partial.picker)) {
      for (const c of ['local', 'server']) {
        if (isObj(partial.picker[c])) { next.picker = { ...next.picker, [c]: { ...next.picker[c], ...partial.picker[c] } } }
      }
    }
    if (partial.lastConnection !== undefined) { next.lastConnection = partial.lastConnection }
    if (partial.language !== undefined) { next.language = partial.language }
    if (Array.isArray(partial.snippets)) { next.snippets = partial.snippets }
    next.secrets = this.data.secrets
    this.data = sanitize(next)
    this.save()
    return this.data
  }

  /** What the interface can see (no secrets). */
  publicView() {
    const { secrets, ...rest } = this.data
    return { ...JSON.parse(JSON.stringify(rest)), serverSignedIn: Boolean(secrets.server) }
  }
}

module.exports = { Settings, sanitize, sanitizePicker, PICKER_MAX, defaults, defaultLayout, LAYOUT_CARDS, PANEL_VIEWS, ACCENTS, PALETTES, THEMES, LANGUAGES, PET_SIZES, DEFAULT_PET, SLUG, SIDE_WIDTH, PANEL_WIDTH, GROUP_ID, COLLAPSED_MAX }
