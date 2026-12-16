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

test('picker: the cost filters, and how many models each filter would show', async () => {
  const { filterPasses, facetCounts } = await load()
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('all', c)), [true, true, true, true])
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('free', c)), [true, true, false, false])
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('local', c)), [true, false, false, false])
  assert.deepEqual(['local', 'free', 'plan', 'paid'].map(c => filterPasses('paid', c)), [false, false, true, true])
  const providers = [
    { id: 'home', local: true, models: [m('qwen3-32b'), m('gemma-3-27b-uncensored')] },
    { id: 'or', local: false, models: [m('qwen/qwen3-coder:free'), m('anthropic/claude-sonnet-5-5'), m('openai/gpt-5.5')] },
    { id: 'go', local: false, plan: true, models: [m('glm-5.3'), m('qwen3.8-coder-free')] }
  ]
  const none = { filter: 'all', families: new Set(), traits: new Set(), match: null }
  let c = facetCounts(providers, none)
  assert.deepEqual(c.cost, { all: 7, free: 4, local: 2, paid: 3 })
  assert.deepEqual(Object.fromEntries(c.families), { qwen: 3, gemma: 1, claude: 1, gpt: 1, glm: 1 })
  assert.deepEqual(c.traits, { uncensored: 1, code: 2 })
  // Each filter counts with the others as they are, but not with itself: a family chosen doesn't hide the rest
  // of the families (choosing another one adds its models); a kind chosen counts in the rest of the kinds.
  c = facetCounts(providers, { ...none, filter: 'free', families: new Set(['qwen']) })
  assert.deepEqual(c.cost, { all: 3, free: 3, local: 1, paid: 0 })
  assert.deepEqual(Object.fromEntries(c.families), { qwen: 3, gemma: 1 })
  assert.deepEqual(c.traits, { uncensored: 0, code: 2 })
  c = facetCounts(providers, { ...none, traits: new Set(['code']) })
  assert.deepEqual(c.cost, { all: 2, free: 2, local: 0, paid: 0 })
  assert.deepEqual(c.traits, { uncensored: 0, code: 2 })
  // The search counts too.
  const { matcher } = await load()
  c = facetCounts(providers, { ...none, match: matcher('claude') })
  assert.deepEqual(c.cost, { all: 1, free: 0, local: 0, paid: 1 })
})

test('picker: which models pass the filters (families: any of them; kinds: all of them)', async () => {
  const { modelPasses, matcher } = await load()
  const or = { id: 'or', local: false }
  const f = (extra = {}) => ({ filter: 'all', families: new Set(), traits: new Set(), match: null, ...extra })
  const coder = m('qwen/qwen3-coder:free')
  const venice = m('venice-uncensored-coder')
  assert.equal(modelPasses(or, coder, f()), true)
  assert.equal(modelPasses(or, coder, f({ filter: 'paid' })), false)
  assert.equal(modelPasses(or, coder, f({ families: new Set(['claude', 'qwen']) })), true)
  assert.equal(modelPasses(or, coder, f({ families: new Set(['claude']) })), false)
  assert.equal(modelPasses(or, coder, f({ traits: new Set(['code']) })), true)
  assert.equal(modelPasses(or, coder, f({ traits: new Set(['code', 'uncensored']) })), false)
  assert.equal(modelPasses(or, venice, f({ traits: new Set(['code', 'uncensored']) })), true)
  assert.equal(modelPasses(or, coder, f({ match: matcher('alibaba') })), true)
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

test("picker: a model's family, by its name or its vendor", async () => {
  const { familyOf, familyLabel, familyLab } = await load()
  const fam = id => familyOf(m(id))
  const cases = {
    qwen: ['qwen/qwen3.8-flash', 'Qwen3.8-Coder', '/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'qwq-32b', 'qwen4-35b-a3b-uncensored'],
    claude: ['anthropic/claude-sonnet-5-5', 'claude-haiku-5-5'],
    gpt: ['openai/gpt-5.5', 'gpt-oss-120b', 'chatgpt-4o-latest', 'openai-gpt-53-codex'],
    openai: ['o3-mini', 'openai/tts-1-hd', 'openai/text-embedding-3-small', 'text-embedding-ada-002', 'openai/whisper-1', 'codex-auto-review'],
    jev: ['jev-1.14', 'typesafe/jev-1.13'],
    deepseek: ['deepseek/deepseek-v4.1-flash:free', 'free/deepseek-r3', 'DeepSeek-V4.1-Flash-1017-Free', 'deepseek-chat'],
    glm: ['z-ai/glm-5.3-air:free', 'GLM-5.3-Flash-Free', 'olafangensan-glm-4.7-flash-heretic'],
    gemma: ['google/gemma-4-27b-it:free', 'e2ee-gemma-4-26b-a4b-uncensored-p'],
    gemini: ['google/gemini-3.1-pro'],
    google: ['google/imagen-4.0-generate-001'],
    kimi: ['moonshotai/kimi-k3', 'kimi-k2.7-code'],
    // "inkling" has "kling" inside: it isn't Kuaishou's.
    inkling: ['inkling-2-mini', 'thinkingmachines/inkling:free'],
    kling: ['kling/kling-v3', 'kling-3-turbo'],
    llama: ['meta-llama/llama-4.1-maverick:free', 'llama-3.3-70b'],
    meta: ['meta/muse-spark-1.3'],
    mistral: ['mistralai/mistral-medium-4', 'devstral-small', 'mixtral-8x22b'],
    // A name that says two families goes with the first one of the table: an NVIDIA tune of Llama is a Nemotron.
    nemotron: ['nvidia/llama-3.1-nemotron-ultra-253b'],
    hermes: ['nousresearch/hermes-4-405b'],
    venice: ['venice-uncensored'],
    ling: ['inclusionai/ling-3.0-flash:free', 'ling-3.2-air'],
    phi: ['microsoft/phi-4'],
    // By its vendor, when its name doesn't say it.
    amazon: ['amazon/ergo-1.0', 'amazon/nova-pro-v1']
  }
  // A quantized model ("-GPTQ") isn't a GPT, and a file's path goes by the file, not by its folders.
  cases.mistral.push('TheBloke/Mistral-7B-Instruct-v0.2-GPTQ', '/home/u/llama.cpp/models/Mistral-Small-3.2-24B-Q4_K_M.gguf')
  cases.llama.push('hugging-quants/Meta-Llama-3.1-8B-Instruct-GPTQ-INT4')
  cases.gemma.push('gemma-2-9b-it-GPTQ')
  cases.gpt.push('gpt4o')
  for (const [want, ids] of Object.entries(cases)) {
    for (const id of ids) { assert.equal(fam(id), want, id) }
  }
  // An aggregator's vendor that isn't in the table is a family by itself; a name without any, "other".
  assert.equal(fam('poolside/laguna-s-2.1:free'), '@poolside')
  assert.equal(familyLabel('@poolside'), 'poolside')
  // A maker's vendor whose models aren't all of one family: its other models go by its name, not as that family.
  assert.equal(fam('microsoft/wizardlm-2-8x22b'), '@microsoft')
  assert.equal(familyLabel('@microsoft'), 'Microsoft')
  assert.equal(fam('nvidia/cosmos-reason1-7b'), '@nvidia')
  assert.equal(fam('moonshotai/moonlight-16b-a3b'), '@moonshotai')
  assert.equal(fam('models/7B/ggml-model-f16.gguf'), 'other')
  for (const id of ['cat-jam-free', 'Auto', 'luceloop-26b-fast']) { assert.equal(fam(id), 'other', id) }
  assert.equal(familyLabel('qwen'), 'Qwen')
  assert.equal(familyLab('qwen'), 'Alibaba')
  // Who makes it isn't repeated when it's the family's own name.
  assert.equal(familyLab('deepseek'), '')
  assert.equal(familyLab('other'), '')
  // The name Hermes shows counts too.
  assert.equal(familyOf({ id: 'model-7', name: 'Claude Opus' }), 'claude')
})

test('picker: the kinds a model says it is, and the search by family, maker and kind', async () => {
  const { traitsOf, matcher } = await load()
  const kinds = id => [...traitsOf(m(id))].sort()
  assert.deepEqual(kinds('qwen3.8-27b-heretic'), ['uncensored'])
  assert.deepEqual(kinds('venice-uncensored-1-2'), ['uncensored'])
  assert.deepEqual(kinds('e2ee-deepseek-v4-1-flash-1017-abliterated'), ['uncensored'])
  assert.deepEqual(kinds('qwen/qwen3.8-coder:free'), ['code'])
  assert.deepEqual(kinds('openai/gpt-5.3-codex'), ['code'])
  assert.deepEqual(kinds('kimi-k2.7-code'), ['code'])
  assert.deepEqual(kinds('devstral-small'), ['code'])
  assert.deepEqual(kinds('qwen3-coder-uncensored'), ['code', 'uncensored'])
  assert.deepEqual(kinds('infly/opencoder-8b-instruct'), ['code'])
  assert.deepEqual(kinds('defog/sqlcoder-7b-2'), ['code'])
  // Only the words: "codestral" yes, "decode", "barcode", an encoder or a decoder no; nor a folder called "code".
  for (const id of ['glm-5.3', 'decode-7b', 'barcode-reader', 'unicode-1', 'cross-encoder/ms-marco-MiniLM-L-6-v2', 'some-decoder-7b', '/home/u/code/models/gemma-3-27b-it-Q4_K_M.gguf']) {
    assert.deepEqual(kinds(id), [], id)
  }
  const or = { id: 'openrouter', name: 'OpenRouter', local: false }
  const finds = (q, id) => matcher(q)(or, m(id))
  assert.equal(finds('alibaba', 'qwen/qwen3.8-flash'), true)
  assert.equal(finds('anthropic', 'claude-haiku-5-5'), true)
  assert.equal(finds('sin censura', 'qwen3.8-27b-heretic'), true)
  assert.equal(finds('programar', 'qwen3.8-coder'), true)
  assert.equal(finds('para programar', 'qwen3.8-coder'), true)
  assert.equal(finds('coding', 'glm-5.3'), false)
  // Those words go whole (or their start, from four letters on), never a piece of one: "thinking" is the
  // thinking models, not Thinking Machines' Inkling, and "pro" the Pro ones, not the ones for programming.
  assert.equal(finds('alib', 'qwen3.8-flash'), true)
  assert.equal(finds('thinking', 'qwen3-vl-30b-a3b-thinking'), true)
  assert.equal(finds('thinking', 'inkling-2-mini'), false)
  assert.equal(finds('think', 'inkling-2-mini'), false)
  assert.equal(finds('thinking machines', 'inkling-2-mini'), true)
  assert.equal(finds('pro', 'qwen3.8-coder'), false)
  assert.equal(finds('pro', 'google/gemini-3.1-pro'), true)
  assert.equal(finds('nous', 'hermes-4-405b'), true)
  assert.equal(finds('research', 'hermes-4-405b'), false)
  assert.equal(finds('nous research', 'hermes-4-405b'), true)
})

test('picker: the orders, and a big column in groups by family', async () => {
  const { sortModels, arrange, GROUP_MIN, stripOf, shortName, sortFamilies } = await load()
  const ids = list => list.map(x => x.id)
  const list = [m('glm-5.10'), m('glm-5.9'), m('Alpha'), m('beta')]
  assert.deepEqual(ids(sortModels(list, 'hermes')), ['glm-5.10', 'glm-5.9', 'Alpha', 'beta'])
  // By name: numbers as numbers (5.9 before 5.10), without minding capitals.
  assert.deepEqual(ids(sortModels(list, 'name')), ['Alpha', 'beta', 'glm-5.9', 'glm-5.10'])
  // By use: the most tokens first, the rest as they came; without the figures, as they came.
  const usage = new Map([['beta', 50], ['glm-5.9', 900]])
  assert.deepEqual(ids(sortModels(list, 'used', { usage })), ['glm-5.9', 'beta', 'glm-5.10', 'Alpha'])
  assert.deepEqual(ids(sortModels(list, 'used')), ids(list))
  assert.equal(GROUP_MIN, 10)
  const big = [
    m('anthropic/claude-sonnet-5-5'), m('openai/gpt-5.5'), m('odd-model'), m('anthropic/claude-haiku-5-5'), m('openai/gpt-5.5-mini'),
    m('qwen/qwen3.8-flash'), m('anthropic/claude-opus-5-5'), m('openai/gpt-oss-120b'), m('qwen/qwen3.8-coder'), m('another-odd')
  ]
  const g = arrange(big, { sort: 'hermes' })
  // In the order of their first model; the ones nobody knows, last.
  assert.deepEqual(g.map(x => [x.key, ids(x.models)]), [
    ['claude', ['anthropic/claude-sonnet-5-5', 'anthropic/claude-haiku-5-5', 'anthropic/claude-opus-5-5']],
    ['gpt', ['openai/gpt-5.5', 'openai/gpt-5.5-mini', 'openai/gpt-oss-120b']],
    ['qwen', ['qwen/qwen3.8-flash', 'qwen/qwen3.8-coder']],
    ['other', ['odd-model', 'another-odd']]
  ])
  // By name: the groups by their name and, inside, by the name shown (without "anthropic/").
  assert.deepEqual(arrange(big, { sort: 'name' }).map(x => [x.key, ids(x.models)[0]]), [
    ['claude', 'anthropic/claude-haiku-5-5'], ['gpt', 'openai/gpt-5.5'], ['qwen', 'qwen/qwen3.8-coder'], ['other', 'another-odd']
  ])
  // By use: the family used most first, even the unknown ones.
  const used = new Map([['another-odd', 5000], ['openai/gpt-5.5-mini', 10]])
  assert.deepEqual(arrange(big, { sort: 'used', usage: used }).map(x => x.key), ['other', 'gpt', 'claude', 'qwen'])
  // The same with Hermes giving them in another order: by name, the groups by their name, not by their first
  // model; inside one, the name without its vendor ("openai/gpt-a" before "gpt-b", as OrcaRouter has them).
  const big2 = ['qwen/qwen3.8-flash', 'openai/gpt-a', 'odd-model', 'anthropic/claude-sonnet-5-5', 'gpt-b', 'qwen/qwen3.8-coder',
    'anthropic/claude-haiku-5-5', 'openai/gpt-c', 'another-odd', 'qwen/qwen3-max'].map(id => m(id))
  assert.deepEqual(arrange(big2, { sort: 'name' }).map(x => x.key), ['claude', 'gpt', 'qwen', 'other'])
  assert.deepEqual(ids(arrange(big2, { sort: 'name' })[1].models), ['openai/gpt-a', 'gpt-b', 'openai/gpt-c'])
  // By use, among the ones with the same use, the unknown ones still last.
  assert.deepEqual(arrange(big2, { sort: 'used', usage: new Map([['openai/gpt-a', 10]]) }).map(x => x.key), ['gpt', 'qwen', 'claude', 'other'])
  // Not grouped: asked so, too few models, a single family, or nearly one family per model.
  assert.deepEqual(arrange(big, { group: false }).map(x => x.key), [''])
  assert.deepEqual(arrange(big.slice(0, 9)).map(x => x.key), [''])
  assert.deepEqual(arrange(Array.from({ length: 12 }, (_, i) => m(`qwen3-${i}b`))).map(x => x.key), [''])
  const mixed = ['claude-a', 'gpt-b', 'qwen-c', 'glm-d', 'kimi-e', 'grok-f', 'gemma-g', 'llama-h', 'phi-4', 'mistral-j', 'claude-k', 'gpt-l'].map(id => m(id))
  assert.deepEqual(arrange(mixed).map(x => x.key), [''])
  // Three models for every two families is enough (nineteen of eleven, as an aggregator's free ones).
  const three = Array.from({ length: 19 }, (_, i) => m(`${['claude', 'gpt', 'qwen', 'glm', 'kimi', 'grok', 'gemma', 'llama', 'mistral', 'gemini', 'deepseek'][i % 11]}-${i}`))
  assert.equal(arrange(three).length, 11)
  assert.deepEqual(arrange(three.slice(0, 16)).map(x => x.key), [''])
  // What goes off the front of a name in its family's group: its vendor only if it's the family's.
  assert.equal(stripOf(m('anthropic/claude-haiku-5-5'), 'claude'), 'anthropic')
  assert.equal(stripOf(m('free/deepseek-r3'), 'deepseek'), '')
  assert.equal(stripOf(m('poolside/laguna-s'), '@poolside'), 'poolside')
  // Its maker's name goes too; a tuner's stays.
  assert.equal(stripOf(m('google/gemini-3.1-pro'), 'gemini'), 'google')
  assert.equal(stripOf(m('openai/gpt-5.5'), 'gpt'), 'openai')
  assert.equal(stripOf(m('meta-llama/llama-4.1-maverick:free'), 'llama'), 'meta-llama')
  assert.equal(stripOf(m('kimi/kimi-k2.6'), 'kimi'), 'kimi')
  assert.equal(stripOf(m('microsoft/phi-4'), 'phi'), 'microsoft')
  assert.equal(stripOf(m('microsoft/wizardlm-2-8x22b'), '@microsoft'), 'microsoft')
  assert.equal(stripOf(m('obsidian/gemma-4-26B-A4B'), 'gemma'), '')
  assert.equal(stripOf(m('anthropic/claude-haiku-5-5'), 'gpt'), '')
  assert.equal(shortName(m('anthropic/claude-haiku-5-5'), 'anthropic'), 'claude-haiku-5-5')
  assert.equal(shortName(m('openai/gpt-5.5')), 'openai/gpt-5.5')
  assert.equal(shortName(m('/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf')), 'Qwen3-VL-8B-Instruct-Q4_K_M')
  assert.equal(shortName({ id: 'x', name: 'Nice name' }), 'Nice name')
  // The families of the panel: by name, the unknown ones last.
  assert.deepEqual(sortFamilies(['other', 'qwen', '@poolside', 'claude', 'glm']), ['claude', 'glm', '@poolside', 'qwen', 'other'])
})

test('picker: the order and filters as they were left, and what is not valid', async () => {
  const { readOrganize } = await load()
  const start = { sort: 'hermes', group: true, panel: true, families: [], traits: [] }
  for (const bad of [null, undefined, 'x', 7, [], { sort: 'price', group: 'no', panel: 0, families: 'qwen', traits: {} }]) {
    assert.deepEqual(readOrganize(bad), start, JSON.stringify(bad))
  }
  assert.deepEqual(readOrganize({ sort: 'used', group: false, panel: false, families: ['qwen', 'qwen', '@poolside', 'BAD KEY', 7, '../x'], traits: ['code', 'price', 'code'] }),
    { sort: 'used', group: false, panel: false, families: ['qwen', '@poolside'], traits: ['code'] })
  assert.equal(readOrganize({ families: Array.from({ length: 80 }, (_, i) => `f${i}`) }).families.length, 60)
  // Any vendor's family, as familyOf writes it (Cloudflare's "@cf/…" is '@@cf').
  assert.deepEqual(readOrganize({ families: ['@@cf', '@poolside', '@bad key', '@a/b', '@'] }).families, ['@@cf', '@poolside'])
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
  // Command Code is sold as a subscription (its credits renew every month): its models spend the plan, with or without windows.
  const cc = modelProvider({ slug: 'commandcode', name: 'Command Code', api_url: 'https://api.commandcode.ai/provider/v1', models: ['glm-5.3'] })
  assert.equal(cc.plan, true)
  assert.equal(costOf(cc, cc.models[0]), 'plan')
  // AnyRouter is pay-as-you-go (not a plan), but a model that Hermes prices at zero is free.
  const ar = modelProvider({ slug: 'anyrouter', name: 'AnyRouter', api_url: 'https://anyrouter.dev/api/v1', models: ['gpt-5.6', 'some-free-model', 'unpriced'],
    pricing: { 'gpt-5.6': { input: '1.00', output: '8.00', free: false }, 'some-free-model': { input: '0', output: '0', free: true } } })
  assert.deepEqual([ar.paid, ar.plan], ['anyrouter', false])
  assert.deepEqual(ar.models.map(m => costOf(ar, m)), ['paid', 'free', 'paid'])
  // OpenScale is pay-as-you-go unless its quota says that an Unlimited plan covers the key: then only the plan's model is "plan".
  const os = modelProvider({ slug: 'openscale', name: 'OpenScale', api_url: 'https://api.openscale.so/v1', models: ['deepseek/deepseek-v4.1-flash', 'z-ai/glm-5.3-flash'],
    pricing: { 'deepseek/deepseek-v4.1-flash': { input: '0.06', output: '0.24', free: false } } })
  assert.deepEqual([os.paid, os.plan], ['openscale', false])
  assert.deepEqual(os.models.map(m => costOf(os, m)), ['paid', 'paid'])
  assert.deepEqual(os.models.map(m => costOf({ ...os, planModels: new Set(['deepseek/deepseek-v4.1-flash']) }, m)), ['plan', 'paid'])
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
