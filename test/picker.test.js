'use strict'
// The model picker: what each model costs, the filters, the search, the vendor groups, the providers' order,
// favorites and recent ones; how the main process reads Hermes's model.options, and how its preferences are
// kept in settings.json.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { modelProvider } = require('../src/main/connection')
const { Settings, sanitize, sanitizePicker, PICKER_MAX } = require('../src/main/settings')

const load = () => import('../src/shell/models.mjs')
const m = (id, extra = {}) => ({ id, name: id, free: null, price: null, ...extra })

test('picker: what a model costs, from its price, its name or its provider', async () => {
  const { costOf } = await load()
  const cloud = { local: false, plan: false }
  const plan = { local: false, plan: true }
  assert.equal(costOf({ local: true }, m('qwen3-32b', { free: false, price: { input: '$1', output: '$2' } })), 'local')
  // A known price wins over the name.
  assert.equal(costOf(cloud, m('x-free', { free: false, price: { input: '$1', output: '$2' } })), 'paid')
  assert.equal(costOf(cloud, m('anything', { free: true })), 'free')
  assert.equal(costOf(plan, m('glm-5.3', { free: false, price: { input: '$1', output: '$2' } })), 'plan')
  // Without a price: the conventions of each aggregator.
  for (const id of ['deepseek/deepseek-v4.1-flash:free', 'glm-5.3-flash-free', 'GLM-5.3-Flash-Free', 'free/glm-5.3-flash', 'orcarouter/free', 'model.free']) {
    assert.equal(costOf(cloud, m(id)), 'free', id)
  }
  for (const id of ['freedom-7b', 'carefree', 'glm-5.3', 'freeish/x']) {
    assert.equal(costOf(cloud, m(id)), 'paid', id)
  }
  // The name may say it even if the id doesn't (OpenRouter calls them "Model (free)").
  assert.equal(costOf(cloud, { id: 'abc', name: 'ABC (free)' }), 'free')
  assert.equal(costOf(cloud, { id: 'abc', name: 'ABC [Free]' }), 'free')
  assert.equal(costOf(cloud, { id: 'abc', name: 'ABC free' }), 'free')
  assert.equal(costOf(cloud, { id: 'abc', name: 'Freebird' }), 'paid')
  // Openference's free ones, from Pedila's quota plugin.
  assert.equal(costOf({ ...cloud, freeModels: new Set(['Qwen3.8-Coder']) }, m('Qwen3.8-Coder')), 'free')
  assert.equal(costOf(plan, m('kimi-k3')), 'plan')
  assert.equal(costOf(cloud, m('kimi-k3')), 'paid')
})

test('picker: the filters, and how many each one shows', async () => {
  const { filterPasses, filterCounts } = await load()
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('all', c)), [true, true, true, true])
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('free', c)), [true, true, false, false])
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('local', c)), [true, false, false, false])
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('paid', c)), [false, false, true, true])
  const providers = [
    { id: 'home', local: true, models: [m('a'), m('b')] },
    { id: 'or', local: false, models: [m('x:free'), m('y'), m('z')] },
    { id: 'go', local: false, plan: true, models: [m('g1'), m('g2-free')] }
  ]
  assert.deepEqual(filterCounts(providers), { all: 7, free: 4, local: 2, paid: 3 })
  assert.deepEqual(filterCounts(providers, new Set(['or'])), { all: 4, free: 3, local: 2, paid: 1 })
})

test('picker: the search finds by model, provider and cost, in both languages and without accents', async () => {
  const { matcher } = await load()
  assert.equal(matcher('  '), null)
  const or = { id: 'openrouter', name: 'OpenRouter', local: false }
  const q = s => matcher(s)(or, m('z-ai/glm-5.3-air:free'))
  assert.equal(q('glm air'), true)
  assert.equal(q('GLM openrouter'), true)
  assert.equal(q('gratis'), true)
  assert.equal(q('free glm'), true)
  assert.equal(q('glm pago'), false)
  assert.equal(matcher('pago')(or, m('anthropic/claude-sonnet-5-5')), true)
  assert.equal(matcher('kimi')(or, m('anthropic/claude-sonnet-5-5')), false)
  assert.equal(matcher('gemma')({ id: 'h', name: 'Mi servidor', local: true }, m('gemma-3')), true)
  assert.equal(matcher('servidor')({ id: 'h', name: 'Mi Sérvidor', local: true }, m('gemma-3')), true)
})

test('picker: a big catalog goes grouped by vendor; a small one, as is', async () => {
  const { vendorGroups, shortName } = await load()
  const small = [m('a/x'), m('b/y')]
  assert.deepEqual(vendorGroups(small), [{ vendor: '', models: small }])
  const big = [m('loose'), ...Array.from({ length: 16 }, (_, i) => m(`${i % 2 ? 'openai' : 'anthropic'}/m${i}`))]
  const g = vendorGroups(big)
  assert.deepEqual(g.map(x => [x.vendor, x.models.length]), [['', 1], ['anthropic', 8], ['openai', 8]])
  // Without vendors in most names, no groups.
  const plain = Array.from({ length: 20 }, (_, i) => m(i < 10 ? `v/m${i}` : `m${i}`))
  assert.deepEqual(vendorGroups(plain).map(x => x.vendor), [''])
  assert.equal(shortName(m('openai/gpt-5.5'), 'openai'), 'gpt-5.5')
  assert.equal(shortName(m('openai/gpt-5.5')), 'openai/gpt-5.5')
  assert.equal(shortName(m('/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf')), 'Qwen3-VL-8B-Instruct-Q4_K_M')
  assert.equal(shortName({ id: 'x', name: 'Nice name' }), 'Nice name')
})

test("picker: the providers' order, the saved one first", async () => {
  const { orderProviders } = await load()
  const pv = (id, extra = {}) => ({ id, local: false, models: [m('p')], ...extra })
  const list = [pv('paid1'), pv('free1', { models: [m('x:free')] }), pv('home', { local: true }), pv('paid2'), pv('free2', { models: [m('y-free')] })]
  assert.deepEqual(orderProviders(list).map(p => p.id), ['home', 'free1', 'free2', 'paid1', 'paid2'])
  // The order you left (dragging) wins; the ones it doesn't know go after; the gone ones are ignored.
  assert.deepEqual(orderProviders(list, ['paid2', 'gone', 'home', 'paid2']).map(p => p.id), ['paid2', 'home', 'free1', 'free2', 'paid1'])
})

test('picker: favorites and the recent ones', async () => {
  const { pushRecent, toggleFavorite, modelKey } = await load()
  let r = []
  for (const x of ['a', 'b', 'c', 'b']) { r = pushRecent(r, { provider: 'p', model: x }) }
  assert.deepEqual(r.map(x => x.model), ['b', 'c', 'a'])
  for (let i = 0; i < 12; i++) { r = pushRecent(r, { provider: 'q', model: 'm' + i }) }
  assert.equal(r.length, 8)
  assert.equal(r[0].model, 'm11')
  assert.deepEqual(pushRecent('garbage', { provider: 'p', model: 'x' }), [{ provider: 'p', model: 'x' }])
  let f = toggleFavorite([], { provider: 'p', model: 'x' })
  f = toggleFavorite(f, { provider: 'p', model: 'y' })
  assert.deepEqual(f.map(x => x.model), ['x', 'y'])
  assert.deepEqual(toggleFavorite(f, { provider: 'p', model: 'x' }).map(x => x.model), ['y'])
  // The same model of another provider is another favorite.
  assert.equal(toggleFavorite(f, { provider: 'q', model: 'x' }).length, 3)
  assert.notEqual(modelKey('a', 'b c'), modelKey('a b', 'c'))
})

test("picker: Hermes's model.options as the screen gets it", () => {
  const p = modelProvider({
    slug: 'home', name: 'Home', aliases: ['custom:home', 'home', 7], api_url: 'http://127.0.0.1:8080/v1', is_current: true,
    models: ['qwen3-32b', { id: 'big', name: 'Big one' }, 'x'.repeat(201)],
    pricing: { 'qwen3-32b': { input: '$0.10', output: '$0.20', free: false } },
    capabilities: { big: { fast: true, reasoning: true } },
    limit: { scope: 'models', models: { big: '2026-12-05T21:00:00Z' } },
    unavailable_models: ['qwen3-32b']
  })
  assert.deepEqual([p.id, p.name, p.aliases, p.local, p.current, p.plan], ['home', 'Home', ['custom:home', 'home'], true, true, false])
  assert.deepEqual(p.models.map(x => x.id), ['qwen3-32b', 'big'])
  assert.deepEqual(p.models[0], { id: 'qwen3-32b', name: 'qwen3-32b', free: false, price: { input: '$0.10', output: '$0.20' }, fast: false, reasoning: false, locked: true, limitedUntil: null })
  assert.deepEqual([p.models[1].name, p.models[1].fast, p.models[1].reasoning, p.models[1].limitedUntil], ['Big one', true, true, '2026-12-05T21:00:00Z'])
  // A plan with usage windows; free models by Hermes; a whole account rate-limited.
  const go = modelProvider({
    slug: 'opencode-go', name: 'OpenCode Go', models: ['glm-5.3', 'minimax-free'], usage_free_models: ['minimax-free'],
    usage: { windows: [{ label: '5 h', used_percent: 12.5, resets_at: '2026-12-05T20:00:00Z' }] }, limit: { scope: 'account' }
  })
  assert.deepEqual([go.plan, go.limitedUntil, go.usage], [true, '?', [{ label: '5 h', used: 12.5, resetsAt: '2026-12-05T20:00:00Z' }]])
  assert.deepEqual(go.models.map(x => x.free), [null, true])
  // A model called like Object's keys reads nothing of Object.
  const odd = modelProvider({ slug: 'o', models: ['constructor', '__proto__'], pricing: {}, capabilities: {} })
  assert.deepEqual(odd.models.map(x => [x.id, x.price, x.fast]), [['constructor', null, false], ['__proto__', null, false]])
  assert.deepEqual(modelProvider(null).models, [])
})

test("picker: a plan is a subscription, never a pay-as-you-go API with a spending limit", async () => {
  const { costOf } = await load()
  // OpenRouter with a key that has a spending limit: Hermes gives its "API key quota" window, but each message
  // still spends the balance.
  const or = modelProvider({
    slug: 'openrouter', name: 'OpenRouter', api_url: 'https://openrouter.ai/api/v1', models: ['anthropic/claude-sonnet-5-5', 'z-ai/glm-5.3:free'],
    pricing: { 'anthropic/claude-sonnet-5-5': { input: '$3.00', output: '$15.00', free: false } },
    usage: { windows: [{ label: 'API key quota', used_percent: 12.5 }] }
  })
  assert.equal(or.plan, false)
  assert.deepEqual(or.models.map(m => costOf(or, m)), ['paid', 'free'])
  assert.deepEqual(or.usage, [{ label: 'API key quota', used: 12.5, resetsAt: null }])
  // A subscription without a paid kind of its own (Codex, a Nous plan) is a plan by its windows.
  const codex = modelProvider({ slug: 'openai-codex', name: 'Codex', models: ['gpt-5.6'], usage: { windows: [{ label: 'Week', used_percent: 40 }] } })
  assert.equal(codex.plan, true)
  assert.equal(costOf(codex, codex.models[0]), 'plan')
  // Codex is ChatGPT's subscription even before Hermes has its usage (just after starting, or stale numbers).
  const fresh = modelProvider({ slug: 'openai-codex', name: 'Codex', models: ['gpt-5.6'] })
  assert.equal(costOf(fresh, fresh.models[0]), 'plan')
  // Claude with an API key (no windows) spends a balance.
  const key = modelProvider({ slug: 'anthropic', name: 'Anthropic', models: ['claude-sonnet-5-5'] })
  assert.equal(costOf(key, key.models[0]), 'paid')
  // Nous's free trial row: no prices, and its mark says it's free.
  const nous = modelProvider({ slug: 'nous', name: 'Nous · free tier', free_tier_row: true, models: ['nous/welcome'] })
  assert.equal(costOf(nous, nous.models[0]), 'free')
})

test('picker: with several accounts, the quota of the one with the most room, and its name', () => {
  const pool = modelProvider({
    slug: 'openai-codex', name: 'Codex', models: ['gpt-5.6'],
    usage: {
      accounts: [
        { id: 'a1', label: 'work', windows: [{ label: 'Session', used_percent: 100 }, { label: 'Week', used_percent: 70 }] },
        { id: 'a2', label: 'home', windows: [{ label: 'Session', used_percent: 4 }, { label: 'Week', used_percent: 30 }] },
        { id: 'a3', label: 'empty', windows: [] }
      ]
    }
  })
  assert.deepEqual(pool.usage, [
    { label: 'Session', used: 4, resetsAt: null, account: 'home', accountNo: 2 },
    { label: 'Week', used: 30, resetsAt: null, account: 'home', accountNo: 2 }
  ])
  assert.equal(pool.plan, true)
  // Without labels, its place in the list (Hermes's id may be an opaque one: it isn't shown).
  const unnamed = modelProvider({
    slug: 'openai-codex', models: ['gpt-5.6'],
    usage: { accounts: [{ id: 'f3a9c1', label: '', windows: [] }, { id: '7be20d', label: '', windows: [{ label: 'Session', used_percent: 100 }] }, { id: '0c55e1', windows: [{ label: 'Session', used_percent: 12 }] }] }
  })
  assert.deepEqual(unnamed.usage, [{ label: 'Session', used: 12, resetsAt: null, account: '', accountNo: 3 }])
  assert.equal(JSON.stringify(unnamed).includes('0c55e1'), false)
  // An account Hermes benched (cooldown) isn't the one a message goes through, however little it shows.
  const benched = modelProvider({
    slug: 'openai-codex', models: ['gpt-5.6'],
    usage: { accounts: [{ label: 'work', state: 'limited', windows: [{ label: 'Session', used_percent: 10 }] }, { label: 'home', state: 'ready', windows: [{ label: 'Session', used_percent: 92 }] }] }
  })
  assert.deepEqual(benched.usage.map(w => [w.used, w.account]), [[92, 'home']])
  // All benched: still the one with the most room.
  const allBenched = modelProvider({
    slug: 'openai-codex', models: ['gpt-5.6'],
    usage: { accounts: [{ label: 'a', state: 'limited', windows: [{ label: 'Session', used_percent: 100 }] }, { label: 'b', state: 'limited', windows: [{ label: 'Session', used_percent: 60 }] }] }
  })
  assert.deepEqual(allBenched.usage.map(w => w.account), ['b'])
  // Claude's "Opus week" caps only Opus: it doesn't decide the account, and it's marked as a single family's.
  const claude = modelProvider({
    slug: 'anthropic', models: ['claude-opus-5-5'],
    usage: {
      accounts: [
        { label: 'one', windows: [{ label: 'Current week', used_percent: 30, scope: 'account' }, { label: 'Opus week', used_percent: 100, scope: 'model' }] },
        { label: 'two', windows: [{ label: 'Current week', used_percent: 95, scope: 'account' }] }
      ]
    }
  })
  assert.deepEqual(claude.usage, [
    { label: 'Current week', used: 30, resetsAt: null, account: 'one', accountNo: 1 },
    { label: 'Opus week', used: 100, resetsAt: null, modelOnly: true, account: 'one', accountNo: 1 }
  ])
  assert.equal(claude.plan, true)
  // A single account: its windows, without its name.
  const one = modelProvider({ slug: 'openai-codex', models: ['gpt-5.6'], usage: { accounts: [{ label: 'work', windows: [{ label: 'Week', used_percent: 70 }] }] } })
  assert.deepEqual(one.usage, [{ label: 'Week', used: 70, resetsAt: null }])
})

test("picker: its preferences in settings.json, cleaned and merged list by list", () => {
  const empty = { favorites: [], recent: [], order: [], hidden: [], hermesDefault: false }
  assert.deepEqual(sanitize({}).picker, { local: empty, server: empty })
  assert.equal(sanitizePicker({ hermesDefault: 'yes' }).hermesDefault, false)
  assert.equal(sanitizePicker({ hermesDefault: true }).hermesDefault, true)
  const p = sanitizePicker({
    favorites: [{ provider: 'a', model: 'x' }, { provider: 'a', model: 'x' }, { provider: '', model: 'y' }, 'junk', { provider: 'b', model: 'z'.repeat(201) }],
    recent: Array.from({ length: 12 }, (_, i) => ({ provider: 'p', model: 'm' + i })),
    order: ['a', 'a', 5, 'b'],
    hidden: 'nope'
  })
  assert.deepEqual(p.favorites, [{ provider: 'a', model: 'x' }])
  assert.deepEqual(p.recent.map(x => x.model), ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'])
  assert.deepEqual([p.order, p.hidden], [['a', 'b'], []])
  assert.equal(sanitizePicker({ favorites: Array.from({ length: 70 }, (_, i) => ({ provider: 'p', model: 'f' + i })) }).favorites[0].model, 'f10')
  assert.equal(PICKER_MAX.favorites, 60)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pedila-selector-'))
  try {
    const st = new Settings(dir)
    st.patch({ picker: { local: { favorites: [{ provider: 'a', model: 'x' }] } } })
    st.patch({ picker: { local: { recent: [{ provider: 'b', model: 'y' }] }, server: { hidden: ['venice'] } } })
    st.patch({ picker: { local: { hermesDefault: true } } })
    const again = new Settings(dir).load().picker
    assert.deepEqual(again.local.favorites, [{ provider: 'a', model: 'x' }])
    assert.deepEqual(again.local.recent, [{ provider: 'b', model: 'y' }])
    assert.deepEqual([again.local.hermesDefault, again.server.hermesDefault], [true, false])
    assert.deepEqual(again.server.hidden, ['venice'])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
