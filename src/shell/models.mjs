// The model picker's rules: what each model costs (on your network, free, in a plan or paid), how a provider's
// models are grouped and found, and in what order the providers go. No dependencies other than the language and the
// formats, so that the tests can load it as is.

import { tr } from './i18n.mjs'
import { modelName } from './fmt.mjs'

// A name that says the model is free: OpenRouter's ":free", OrcaRouter's and OpenCode's "-free", Openference's
// "-Free", APInex's "free/…", OrcaRouter's own "orcarouter/free" router and a name such as "Model (free)".
const FREE_NAME = /(?:^|[/:._\s()[\]-])free(?:$|[/:._\s()[\]-])/i

export const COSTS = ['local', 'free', 'plan', 'paid']

/** What each cost is called (asked when it's shown: the language is set after this module loads). */
export const costLabel = kind => ({ local: tr('Local'), free: tr('Free'), plan: tr('Plan'), paid: tr('Paid') }[kind] || '')

/** Its help text. */
export const costTitle = kind => ({
  local: tr('On your network: it runs on your own hardware and costs nothing'),
  free: tr('Free: it spends no balance (it may have a daily limit)'),
  plan: tr("Included in a subscription you pay for: it spends your plan's quota"),
  paid: tr('Paid: it spends your balance with this provider')
}[kind] || '')

// The words a search also finds each cost by, in both languages (whichever the person writes in).
const COST_WORDS = { local: 'local', free: 'free gratis', plan: 'plan', paid: 'paid pago' }

/**
 * What a model costs: 'local' (the provider is on your network), 'free', 'plan' (it spends a subscription's quota)
 * or 'paid'. A known price wins over the name; without one, the name, then the provider's kind.
 */
export function costOf(pv, m) {
  if (pv.local) { return 'local' }
  if (m.free === true) { return 'free' }
  if (m.free === false && m.price) { return pv.plan ? 'plan' : 'paid' }
  if (FREE_NAME.test(m.id) || FREE_NAME.test(m.name || '') || (pv.freeModels && pv.freeModels.has(m.id))) { return 'free' }
  return pv.plan ? 'plan' : 'paid'
}

/** Which costs each filter lets through ('all' lets everything through). */
export const FILTERS = {
  all: null,
  free: ['free', 'local'],
  local: ['local'],
  paid: ['paid', 'plan']
}

export const filterPasses = (filter, cost) => !FILTERS[filter] || FILTERS[filter].includes(cost)

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * A search: every word has to be in the model's id or name, the provider's name, or its cost ("gratis",
 * "free", "local"…). null when the search is empty.
 */
export function matcher(q) {
  const terms = fold(q).split(/\s+/).filter(Boolean)
  if (!terms.length) { return null }
  return (pv, m, cost = costOf(pv, m)) => {
    const hay = fold(`${m.id} ${m.name || ''} ${pv.name || ''} ${pv.id} ${COST_WORDS[cost] || ''} ${costLabel(cost)}`)
    return terms.every(t => hay.includes(t))
  }
}

/**
 * A big catalog (an aggregator such as OpenRouter or OrcaRouter, whose names mostly come as "vendor/model") is
 * shown grouped by vendor, in the order Hermes gives them; the names without a vendor go first. A small one, or
 * one whose names have no vendor, stays as a single group with vendor ''.
 */
export function vendorGroups(models, min = 15) {
  const vendorOf = m => { const i = m.id.indexOf('/'); return i > 0 && i < m.id.length - 1 ? m.id.slice(0, i) : '' }
  const withVendor = models.filter(m => vendorOf(m)).length
  if (models.length < min || withVendor < models.length * 0.6) { return [{ vendor: '', models }] }
  const groups = new Map()
  const loose = []
  for (const m of models) {
    const v = vendorOf(m)
    if (!v) { loose.push(m); continue }
    if (!groups.has(v)) { groups.set(v, []) }
    groups.get(v).push(m)
  }
  return [...(loose.length ? [{ vendor: '', models: loose }] : []), ...[...groups].map(([vendor, list]) => ({ vendor, models: list }))]
}

/** The name to show inside a vendor's group: without "vendor/" in front. */
export function shortName(m, vendor = '') {
  // A file's path (llama.cpp) goes as the file's name: "/models/Qwen3-8B-Q4_K_M.gguf" → "Qwen3-8B-Q4_K_M".
  const name = modelName(m.name && m.name !== m.id ? m.name : m.id)
  return vendor && name.startsWith(vendor + '/') ? name.slice(vendor.length + 1) : name
}

/**
 * The providers in the order the person left them (dragging their columns); the ones not in that order go after,
 * the ones on your network first, then the ones with free models, then the rest (each in Hermes's order).
 */
export function orderProviders(providers, saved = []) {
  const ids = new Set(providers.map(p => p.id))
  const known = [...new Set(saved.filter(id => ids.has(id)))]
  const rank = p => (p.local ? 0 : p.models.some(m => costOf(p, m) === 'free') ? 1 : 2)
  const rest = providers.map((p, i) => ({ p, i })).filter(x => !known.includes(x.p.id))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map(x => x.p)
  return [...known.map(id => providers.find(p => p.id === id)), ...rest]
}

/** How many models each filter shows (for its chip). */
export function filterCounts(providers, hidden = new Set()) {
  const out = { all: 0, free: 0, local: 0, paid: 0 }
  for (const pv of providers) {
    if (hidden.has(pv.id)) { continue }
    for (const m of pv.models) {
      const c = costOf(pv, m)
      out.all++
      for (const f of ['free', 'local', 'paid']) { if (filterPasses(f, c)) { out[f]++ } }
    }
  }
  return out
}

/** The key of a model of a provider, for favorites and the recent ones. */
export const modelKey = (provider, model) => `${provider}\n${model}`

/**
 * The recent ones after choosing `pick` ({ provider, model }): it goes first, without repeats, at most `max`.
 */
export function pushRecent(list, pick, max = 8) {
  const k = modelKey(pick.provider, pick.model)
  return [{ provider: pick.provider, model: pick.model }, ...(Array.isArray(list) ? list : []).filter(x => x && modelKey(x.provider, x.model) !== k)].slice(0, max)
}

/** Adds or takes away a favorite. */
export function toggleFavorite(list, pick, max = 60) {
  const k = modelKey(pick.provider, pick.model)
  const cur = Array.isArray(list) ? list.filter(Boolean) : []
  return cur.some(x => modelKey(x.provider, x.model) === k)
    ? cur.filter(x => modelKey(x.provider, x.model) !== k)
    : [...cur, { provider: pick.provider, model: pick.model }].slice(-max)
}
