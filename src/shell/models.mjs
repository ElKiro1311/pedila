// The model picker's rules: what each model costs (on your network, free, in a plan or paid), which family it is
// of and what kind, how a provider's models are filtered, sorted, grouped and found, and in what order the
// providers go. No dependencies other than the language and the formats, so that the tests can load it as is.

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
  if (pv.planModels && pv.planModels.has(m.id)) { return 'plan' } // (known from its quota: it spends no balance)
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

// A few answers per model are asked for many times on each repaint (500 models, a dozen filters): they're kept,
// by the model's id and name, up to a limit (a catalog read again brings the same ones).
const CACHE_MAX = 5000
const remember = (map, k, make) => {
  let v = map.get(k)
  if (v === undefined) {
    if (map.size >= CACHE_MAX) { map.clear() }
    v = make()
    map.set(k, v)
  }
  return v
}

/** The vendor an aggregator puts in front of a model's name ("anthropic" in "anthropic/claude-…"), or ''. */
export const vendorOf = m => { const i = m.id.indexOf('/'); return i > 0 && i < m.id.length - 1 ? m.id.slice(0, i) : '' }

// ── Families: who makes each model, from its name ──────────────────────────────────────────────────────
// Each one: the name people know it by, who makes it, the words of a model's name that say it's one of them,
// the names aggregators put in front of their models that are only that family's ("anthropic/…": `vendors`)
// and the maker's names in front of its other models too ("microsoft/…" is Phi and WizardLM: `makers`, only
// to take them off the front of a name). In this order: a name that says two of them (a Llama tuned by NVIDIA,
// "…-nemotron"; a Mistral of Dolphin's) goes with the first one.
const FAMILIES = [
  { key: 'nemotron', label: 'Nemotron', lab: 'NVIDIA', re: /nemotron/, vendors: [], makers: ['nvidia'] },
  { key: 'hermes', label: 'Hermes', lab: 'Nous Research', re: /(^|[^a-z])hermes/, vendors: [], makers: ['nousresearch', 'nous'] },
  { key: 'dolphin', label: 'Dolphin', lab: 'Cognitive Computations', re: /dolphin/, vendors: [], makers: ['cognitivecomputations'] },
  { key: 'deepseek', label: 'DeepSeek', lab: 'DeepSeek', re: /deepseek/, vendors: ['deepseek', 'deepseek-ai'] },
  { key: 'qwen', label: 'Qwen', lab: 'Alibaba', re: /qwen|qwq|qvq/, vendors: ['qwen'], makers: ['alibaba'] },
  { key: 'glm', label: 'GLM', lab: 'Z.ai', re: /(^|[^a-z])(chat)?glm/, vendors: ['z-ai', 'zai', 'zai-org', 'zhipuai'], makers: ['thudm'] },
  { key: 'claude', label: 'Claude', lab: 'Anthropic', re: /claude/, vendors: ['anthropic'] },
  // (Not a quantized model's "-GPTQ": the word has to end there.)
  { key: 'gpt', label: 'GPT', lab: 'OpenAI', re: /(^|[^a-z])(chat)?gpt($|[^a-z])/, vendors: [] },
  { key: 'openai', label: 'OpenAI', lab: 'OpenAI', re: /^o[1-9]($|[^a-z0-9])|(^|[^a-z])(openai|codex)($|[^a-z])|dall-?e|whisper|(^|[^a-z])tts-\d|(^|[^a-z])sora|text-embedding-(3|ada)/, vendors: ['openai'] },
  { key: 'gemma', label: 'Gemma', lab: 'Google', re: /gemma/, vendors: [] },
  { key: 'gemini', label: 'Gemini', lab: 'Google', re: /gemini/, vendors: [] },
  { key: 'google', label: 'Google', lab: 'Google', re: /imagen|(^|[^a-z])veo-?\d|lyria/, vendors: ['google'] },
  { key: 'grok', label: 'Grok', lab: 'xAI', re: /grok/, vendors: ['x-ai', 'xai', 'grok'] },
  { key: 'kimi', label: 'Kimi', lab: 'Moonshot AI', re: /kimi|moonshot/, vendors: ['kimi'], makers: ['moonshotai', 'moonshot'] },
  { key: 'minimax', label: 'MiniMax', lab: 'MiniMax', re: /minimax|(^|[^a-z])abab/, vendors: ['minimax'] },
  { key: 'mimo', label: 'MiMo', lab: 'Xiaomi', re: /(^|[^a-z])mimo/, vendors: ['xiaomimimo'], makers: ['xiaomi'] },
  { key: 'llama', label: 'Llama', lab: 'Meta', re: /llama/, vendors: [] },
  { key: 'meta', label: 'Meta', lab: 'Meta', re: /muse-?spark/, vendors: ['meta', 'meta-llama', 'facebook'] },
  { key: 'mistral', label: 'Mistral', lab: 'Mistral AI', re: /mistral|mixtral|codestral|devstral|magistral|ministral|pixtral|voxtral/, vendors: ['mistralai', 'mistral'] },
  { key: 'ernie', label: 'ERNIE', lab: 'Baidu', re: /ernie/, vendors: [], makers: ['baidu'] },
  { key: 'hunyuan', label: 'Hunyuan', lab: 'Tencent', re: /hunyuan|(^|[^a-z])hy-?\d/, vendors: [], makers: ['tencent'] },
  { key: 'longcat', label: 'LongCat', lab: 'Meituan', re: /longcat/, vendors: ['meituan-longcat'], makers: ['meituan'] },
  { key: 'step', label: 'Step', lab: 'StepFun', re: /(^|[^a-z])step-?\d/, vendors: ['stepfun', 'stepfun-ai'] },
  { key: 'seed', label: 'Seed', lab: 'ByteDance', re: /(^|[^a-z])(seed|doubao)/, vendors: ['bytedance-seed'], makers: ['bytedance'] },
  // (Not "inkling": a word has to start there.)
  { key: 'kling', label: 'Kling', lab: 'Kuaishou', re: /(^|[^a-z])kling/, vendors: ['kling'], makers: ['kwaivgi', 'kuaishou'] },
  { key: 'ling', label: 'Ling', lab: 'inclusionAI', re: /(^|[^a-z])ling-?\d/, vendors: [], makers: ['inclusionai'] },
  { key: 'phi', label: 'Phi', lab: 'Microsoft', re: /(^|[^a-z])phi-?\d/, vendors: [], makers: ['microsoft'] },
  { key: 'command', label: 'Command', lab: 'Cohere', re: /(^|[^a-z])(command|aya)($|[^a-z])/, vendors: [], makers: ['cohere', 'coherelabs'] },
  { key: 'granite', label: 'Granite', lab: 'IBM', re: /granite/, vendors: ['ibm-granite'], makers: ['ibm'] },
  { key: 'jamba', label: 'Jamba', lab: 'AI21', re: /jamba/, vendors: [], makers: ['ai21', 'ai21labs'] },
  { key: 'sonar', label: 'Sonar', lab: 'Perplexity', re: /(^|[^a-z])sonar/, vendors: [], makers: ['perplexity', 'perplexity-ai'] },
  { key: 'amazon', label: 'Amazon', lab: 'Amazon', re: /(^|[^a-z])(nova-|amazon)/, vendors: ['amazon'] },
  { key: 'solar', label: 'Solar', lab: 'Upstage', re: /(^|[^a-z])solar/, vendors: [], makers: ['upstage'] },
  { key: 'olmo', label: 'OLMo', lab: 'Ai2', re: /olmo|tulu/, vendors: [], makers: ['allenai'] },
  { key: 'lfm', label: 'LFM', lab: 'Liquid AI', re: /(^|[^a-z])lfm/, vendors: ['liquid', 'liquidai'] },
  { key: 'aion', label: 'Aion', lab: 'AionLabs', re: /(^|[^a-z])aion/, vendors: ['aion-labs'] },
  { key: 'jev', label: 'Jev', lab: 'Typesafe', re: /(^|[^a-z])jev-?\d/, vendors: ['typesafe'] },
  { key: 'inkling', label: 'Inkling', lab: 'Thinking Machines', re: /inkling/, vendors: ['thinkingmachines'] },
  { key: 'venice', label: 'Venice', lab: 'Venice', re: /(^|[^a-z])venice/, vendors: [] }
].map(f => ({ makers: [], ...f }))
const FAMILY = new Map(FAMILIES.map(f => [f.key, f]))
const famCache = new Map()
/** Is this vendor (in lowercase) the family's, or its maker's? */
const madeBy = (f, vendor) => f.vendors.includes(vendor) || f.makers.includes(vendor)

/**
 * The family of a model, as a key: one of FAMILIES' ('qwen', 'claude'…), '@vendor' for an aggregator's vendor that
 * isn't one of them ("orcarouter/pod" → '@orcarouter', "microsoft/wizardlm-…" → '@microsoft'), or 'other'. By the
 * words of its name first (a free route such as APInex's "free/deepseek-…" is a DeepSeek), then by its vendor,
 * when that one only makes that family. A file's path (llama.cpp) goes by the file's name, as it's shown: the
 * folders it's in ("…/llama.cpp/models/…") say nothing about it.
 */
export function familyOf(m) {
  return remember(famCache, `${m.id}\n${m.name || ''}`, () => {
    const id = modelName(m.id)
    const vendor = vendorOf({ id }).toLowerCase()
    const bare = vendor ? id.slice(vendor.length + 1) : id
    const name = m.name && m.name !== m.id ? modelName(m.name) : ''
    const hay = `${bare} ${name}`.toLowerCase()
    const byName = FAMILIES.find(f => f.re.test(hay))
    if (byName) { return byName.key }
    if (!vendor) { return 'other' }
    const byVendor = FAMILIES.find(f => f.vendors.includes(vendor))
    return byVendor ? byVendor.key : '@' + vendor
  })
}

/**
 * What a family is called: "Qwen"; an aggregator's vendor, by its maker's name if it's a known one ("Microsoft")
 * or as it writes it; the rest, "Others".
 */
export function familyLabel(key) {
  if (FAMILY.has(key)) { return FAMILY.get(key).label }
  if (!key.startsWith('@')) { return tr('Others') }
  const maker = FAMILIES.find(f => madeBy(f, key.slice(1)))
  return maker ? maker.lab : key.slice(1)
}

/** Who makes it ("Alibaba"), or '' when it's the same as its name or nobody knows. */
export const familyLab = key => { const f = FAMILY.get(key); return f && f.lab !== f.label ? f.lab : '' }

/**
 * What to take off the front of a model's name inside its family's group: its vendor, when it's that family's
 * ("anthropic/" under Claude) or its maker's ("google/" under Gemini, "openai/" under GPT, "meta-llama/" under
 * Llama, "microsoft/" under Phi). Another one says something and stays: APInex's "free/", a tuner's name.
 */
export function stripOf(m, key) {
  const v = vendorOf(m)
  if (!v) { return '' }
  const lower = v.toLowerCase()
  if (key === '@' + lower) { return v }
  const f = FAMILY.get(key)
  if (!f) { return '' }
  if (madeBy(f, lower)) { return v }
  const maker = FAMILIES.find(x => madeBy(x, lower))
  return maker && f.lab && maker.lab === f.lab ? v : ''
}

// ── Kinds: what a model's name says it is ──────────────────────────────────────────────────────────────
// Only what the name says in so many words: a model whose name doesn't say it may be one too.
export const TRAITS = ['uncensored', 'code']
const TRAIT_RE = {
  uncensored: /uncensored|heretic|abliterat|unfiltered/,
  // (Not an encoder's or a decoder's name: "cross-encoder/…" is no model for coding.)
  code: /(?<!(?:^|[^a-z])(?:en|de))coder|codex|(^|[^a-z])code($|[^a-z])|devstral|codestral|starcoder|codegemma|codellama|deepcoder|(^|[^a-z])swe-/
}
// The words and phrases a search also finds each kind by, in both languages.
const KIND_WORDS = {
  uncensored: ['uncensored', 'censura', 'sin censura'],
  code: ['code', 'coding', 'coder', 'programar', 'programacion', 'codigo', 'for coding', 'para programar']
}
const traitCache = new Map()

/** What each kind is called. */
export const traitLabel = key => ({ uncensored: tr('Uncensored'), code: tr('For coding') }[key] || '')

/** Its help text. */
export const traitTitle = key => ({
  uncensored: tr('Models whose name says they answer without the usual refusals ("uncensored", "heretic", "abliterated")'),
  code: tr('Models made for programming, by their name ("coder", "codex", "devstral"…)')
}[key] || '')

/** The kinds a model's name says it is (a set of TRAITS' keys). A file's path goes by the file's name. */
export function traitsOf(m) {
  return remember(traitCache, `${m.id}\n${m.name || ''}`, () => {
    const hay = `${modelName(m.id)} ${modelName(m.name || '')}`.toLowerCase()
    return new Set(TRAITS.filter(k => TRAIT_RE[k].test(hay)))
  })
}

// The words a search finds each family's models by: its name, who makes it and, when the maker's name has more
// than one word, each of them except the ones many models have in their names ("thinking" means the thinking
// models, "research" the deep research ones). A phrase ("nous research") is taken by a search as one word.
const SHARED_WORDS = new Set(['ai', 'research', 'thinking'])
const FAMILY_WORDS = new Map(FAMILIES.map(f => {
  const lab = fold(f.lab)
  return [f.key, [...new Set([fold(f.label), lab, ...lab.split(' ').filter(w => !SHARED_WORDS.has(w))])]]
}))
const FAMILY_PHRASES = [...new Set([...FAMILY_WORDS.values()].flat())].filter(w => w.includes(' '))

/**
 * A search: every word has to be in the model's id or name, the provider's name or its cost ("gratis", "free",
 * "local"…), or be one of its family's words or of its kinds' ("qwen", "alibaba", "nous research", "sin
 * censura", "coding"). Those go as whole words, or the start of one from four letters on ("alib"), never a
 * piece of one: "thinking" is still the thinking models, not every one of Thinking Machines, and "pro" the Pro
 * ones, not every one for programming. null when the search is empty.
 */
export function matcher(q) {
  const text = fold(q).replace(/\s+/g, ' ').trim()
  if (!text) { return null }
  const kindWords = Object.fromEntries(TRAITS.map(k => [k, [...new Set([...KIND_WORDS[k], fold(traitLabel(k))])]]))
  // The phrases first ("thinking machines", "sin censura"), as a single word each; then the rest, word by word.
  const phrases = [...new Set([...FAMILY_PHRASES, ...Object.values(kindWords).flat().filter(w => w.includes(' '))])].sort((a, b) => b.length - a.length)
  let rest = ` ${text} `
  const terms = []
  for (const p of phrases) {
    while (rest.includes(` ${p} `)) { terms.push(p); rest = rest.replace(` ${p} `, ' ') }
  }
  terms.push(...rest.split(' ').filter(Boolean))
  const isWord = (t, w) => w === t || (t.length >= 4 && !w.includes(' ') && w.startsWith(t))
  return (pv, m, cost = costOf(pv, m)) => {
    const hay = fold(`${m.id} ${m.name || ''} ${pv.name || ''} ${pv.id} ${COST_WORDS[cost] || ''} ${costLabel(cost)}`)
    const words = [...(FAMILY_WORDS.get(familyOf(m)) || []), ...[...traitsOf(m)].flatMap(k => kindWords[k])]
    return terms.every(t => hay.includes(t) || words.some(w => isWord(t, w)))
  }
}

/** The name to show (inside a vendor's group, without "vendor/" in front). */
export function shortName(m, vendor = '') {
  // A file's path (llama.cpp) goes as the file's name: "/models/Qwen3-8B-Q4_K_M.gguf" → "Qwen3-8B-Q4_K_M".
  const name = modelName(m.name && m.name !== m.id ? m.name : m.id)
  return vendor && name.startsWith(vendor + '/') ? name.slice(vendor.length + 1) : name
}

// ── Filters, order and groups ─────────────────────────────────────────────────────────────────────────
/**
 * What the picker shows: `filter` (one of FILTERS), `families` (a set: a model of any of them), `traits` (a set:
 * a model of all of them) and `match` (a search, or null). Does this model pass? `cost` if it's known already.
 */
export function modelPasses(pv, m, f, cost = costOf(pv, m)) {
  if (!filterPasses(f.filter, cost)) { return false }
  if (f.families && f.families.size && !f.families.has(familyOf(m))) { return false }
  if (f.traits && f.traits.size) { const t = traitsOf(m); for (const k of f.traits) { if (!t.has(k)) { return false } } }
  return !f.match || f.match(pv, m, cost)
}

/**
 * How many models each choice would show, with the rest of the filters as they are (the search counts too):
 * `cost` for each of FILTERS, `families` (key → how many, only the families with some) and `traits` (key → how
 * many). Only the providers given (the hidden ones aren't, unless they're shown).
 */
export function facetCounts(providers, f) {
  const out = { cost: { all: 0, free: 0, local: 0, paid: 0 }, families: new Map(), traits: Object.fromEntries(TRAITS.map(k => [k, 0])) }
  const wanted = f.traits ? [...f.traits] : []
  for (const pv of providers) {
    for (const m of pv.models) {
      const cost = costOf(pv, m)
      if (f.match && !f.match(pv, m, cost)) { continue }
      const fam = familyOf(m)
      const kinds = traitsOf(m)
      const costOk = filterPasses(f.filter, cost)
      const famOk = !f.families || !f.families.size || f.families.has(fam)
      // Kinds go all together: a model counts only if it's of every kind chosen.
      const kindsOk = wanted.every(k => kinds.has(k))
      if (famOk && kindsOk) {
        out.cost.all++
        for (const k of ['free', 'local', 'paid']) { if (filterPasses(k, cost)) { out.cost[k]++ } }
      }
      if (costOk && kindsOk) { out.families.set(fam, (out.families.get(fam) || 0) + 1) }
      // A kind counts what choosing it too would show.
      if (costOk && famOk && kindsOk) {
        for (const k of TRAITS) { if (kinds.has(k)) { out.traits[k]++ } }
      }
    }
  }
  return out
}

/** The orders of a column: as Hermes gives them, by name, or the ones used most first. */
export const SORTS = ['hermes', 'name', 'used']
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Models in an order: 'hermes' (as they come), 'name' (A to Z by `nameOf`, what's shown, numbers as numbers:
 * glm-5.10 after glm-5.9) or 'used' (most tokens first, by `usage`: model id → tokens; the ones not used after,
 * as they come).
 */
export function sortModels(models, sort, { usage = null, nameOf = m => shortName(m) } = {}) {
  const at = models.map((m, i) => ({ m, i }))
  if (sort === 'name') {
    for (const x of at) { x.k = nameOf(x.m) }
    at.sort((a, b) => collator.compare(a.k, b.k) || a.i - b.i)
  } else if (sort === 'used' && usage) {
    for (const x of at) { x.t = usage.get(x.m.id) || 0 }
    at.sort((a, b) => b.t - a.t || a.i - b.i)
  }
  return at.map(x => x.m)
}

/** A column is grouped by family from this many models on (fewer go better in a single list). */
export const GROUP_MIN = 10

/** Families in the panel's order: by their name, the models nobody knows ('other') last. */
export const sortFamilies = keys => [...keys].sort((a, b) => (a === 'other') - (b === 'other') || collator.compare(familyLabel(a), familyLabel(b)))

/**
 * A column's models, sorted and, with `group`, in groups by family: [{ key, models }]. Only when that helps:
 * `min` models or more, of two families or more, and three models for every two families at least (a dozen
 * models of ten families would be nearly a heading per model); if not, a single group with key ''. The groups go
 * in the order of their first model, by their name with 'name', or the most used first with 'used'; the models
 * nobody knows ('other') go last, except by use. Inside a family's group a model's vendor ("anthropic/") isn't in
 * the name that's sorted.
 */
export function arrange(models, { sort = 'hermes', group = true, usage = null, min = GROUP_MIN } = {}) {
  const fams = new Map()
  for (const m of models) {
    const k = familyOf(m)
    if (!fams.has(k)) { fams.set(k, []) }
    fams.get(k).push(m)
  }
  if (!group || models.length < min || fams.size < 2 || fams.size * 3 > models.length * 2) { return [{ key: '', models: sortModels(models, sort, { usage }) }] }
  const groups = [...fams].map(([key, list], i) => ({ key, i, models: sortModels(list, sort, { usage, nameOf: m => shortName(m, stripOf(m, key)) }) }))
  const last = g => (g.key === 'other' ? 1 : 0)
  if (sort === 'name') {
    groups.sort((a, b) => last(a) - last(b) || collator.compare(familyLabel(a.key), familyLabel(b.key)) || a.i - b.i)
  } else if (sort === 'used' && usage) {
    const used = g => g.models.reduce((s, m) => s + (usage.get(m.id) || 0), 0)
    for (const g of groups) { g.t = used(g) }
    groups.sort((a, b) => b.t - a.t || last(a) - last(b) || a.i - b.i)
  } else {
    groups.sort((a, b) => last(a) - last(b) || a.i - b.i)
  }
  return groups.map(g => ({ key: g.key, models: g.models }))
}

/**
 * The picker's order and filters as they were left (stored by the screen): what isn't valid goes back to how
 * it starts (as Hermes gives them, grouped, with the filters' panel open and no family or kind chosen).
 */
export function readOrganize(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  // A family's key: one of FAMILIES', 'other', or '@' and a vendor as familyOf writes it (Cloudflare's is "@cf").
  const keys = v => [...new Set((Array.isArray(v) ? v : []).filter(k => typeof k === 'string' && /^(@[^\s/]{1,80}|[a-z0-9][a-z0-9._-]{0,59})$/.test(k)))]
  return {
    sort: SORTS.includes(o.sort) ? o.sort : 'hermes',
    group: o.group !== false,
    panel: o.panel !== false,
    families: keys(o.families).slice(0, 60),
    traits: keys(o.traits).filter(k => TRAITS.includes(k))
  }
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
