// Demo mode (only in development, PEDILA_DEMO=1): made-up data to review the design without touching any
// Hermes or showing real chats.
const listeners = new Set()
const emit = evt => setTimeout(() => { for (const l of listeners) { l(evt) } }, 0)
const ok = value => Promise.resolve({ ok: true, value })
const now = Date.now()
let settings = {
  schema: 1,
  language: 'auto',
  look: { palette: 'mensajera', theme: 'system', accent: 'tema', textSize: 100 },
  server: { urls: ['http://192.168.1.50:9119'], enabled: true },
  local: { enabled: true },
  lastConnection: 'local',
  notify: { enabled: true, done: true, needs: true, failed: true, minDurationSec: 10, sound: true },
  pet: { visible: true, size: 'normal', slug: 'pedila' },
  window: { bounds: null, maximized: false, closeToTray: true, openAtLogin: false, panelView: 'simple' },
  updates: { url: '', auto: true, autoInstall: true },
  hermes: { autoUpdate: true },
  list: { collapsed: { local: [], server: [] } },
  serverSignedIn: false
}
const sessions = {
  local: [
    { id: 'd1', title: 'Lentil recipe for 4', preview: "Here's a simple recipe…", lastActive: now - 3 * 60e3, messages: 6, model: 'qwen3-32b', running: false },
    { id: 'd2', title: 'Backup plan', preview: 'I checked your disks and…', lastActive: now - 26 * 3600e3, messages: 12, model: 'qwen3-32b', running: false },
    { id: 'd3', title: 'Compare two monitors', preview: 'The 240 Hz one is for you if…', lastActive: now - 4 * 86400e3, messages: 4, model: 'gemma-3-27b', running: false }
  ],
  server: []
}
const transcript = [
  { role: 'user', text: 'Can you give me a lentil recipe for 4 people?' },
  { role: 'assistant', reasoning: "The user wants a simple recipe. I'll look for a classic Spanish version.", blocks: [
    { type: 'tool', name: 'web_search', args: 'lentil stew recipe 4 people', input: { query: 'lentil stew recipe 4 people' }, done: true, summary: '5 results', output: "1. Grandma's lentil stew — example.com\n2. Lentils with chorizo — example.org\n3. …", seconds: 2.4 },
    { type: 'tool', name: 'terminal', args: 'ls recipes/', input: { command: 'ls recipes/' }, done: true, error: true, output: "ls: cannot access 'recipes/': No such file or directory\n(finished with code 2)", seconds: 0.2 },
    { type: 'tool', name: 'write_file', args: 'recipes/lentils.md', input: { path: 'C:\\Users\\demo\\recipes\\lentils.md', content: '# Lentil stew\n\n- 400 g of lentils\n- 1 chorizo\n- 2 carrots\n' }, done: true, output: 'Written: 5 lines', seconds: 0.1 },
    { type: 'tool', name: 'patch', args: 'recipes/lentils.md', input: { path: 'C:\\Users\\demo\\recipes\\lentils.md', old_string: '- 1 chorizo', new_string: '- 1 chorizo (or none, for the vegetarian version)' }, done: true, output: 'Change applied', seconds: 0.1 },
    { type: 'text', text: 'Sure! **Lentil stew** for 4:\n\n| Ingredient | Amount |\n|---|---|\n| Brown lentils | 400 g |\n| Chorizo | 1 |\n| Carrots | 2 |\n\n1. Fry the onion and the pepper gently.\n2. Add the lentils and cover with water.\n3. Cook for **35 minutes** over medium heat.\n\n```bash\n# timer\nsleep 2100 && echo "Lentils ready!"\n```' }
  ] },
  { role: 'user', text: 'Draw me a picture of the dish.' },
  { role: 'assistant', blocks: [
    { type: 'tool', name: 'image_generate', args: 'a steaming bowl of Spanish lentil stew', done: true, summary: 'image ready', seconds: 30.4 },
    { type: 'text', text: 'Here you are:\n\nMEDIA:C:\\Users\\demo\\AppData\\Local\\hermes\\cache\\generated\\images\\lentils.png\n\nA steaming plate of lentils.' }
  ] }
]

const DEMO_PET = { slug: 'pedila', name: 'Pedila', author: '', kind: 'character', url: 'assets/pets/pedila/sprite.webp', bundled: true, own: true }
const DEMO_CATALOG = [
  { slug: 'code-default', name: 'codux', kind: 'object', author: 'duxphp' },
  { slug: 'torty', name: 'Torty', kind: 'creature', author: 'petdex' },
  { slug: 'pan-chan', name: 'Pan-chan', kind: 'character', author: 'petdex' },
  { slug: 'you', name: 'You', kind: 'character', author: 'petdex' }
].map(p => ({ ...p, installed: false, preview: `https://assets.petdex.dev/pets/${p.slug}/preview.webp` }))

/** What was spent, shared out among some models (the first one the most). */
const used = (names, ...spans) => {
  const one = x => {
    const parts = names.map((_n, i) => 1 / (2 ** i))
    const sum = parts.reduce((a, b) => a + b, 0)
    const models = x.tokens ? names.map((model, i) => ({ model, tokens: Math.round(x.tokens * parts[i] / sum), input: Math.round(x.tokens * parts[i] / sum * 0.8), output: Math.round(x.tokens * parts[i] / sum * 0.2), cache: x.tokens * 5, calls: Math.round(x.calls * parts[i] / sum), cost: x.cost * parts[i] / sum })) : []
    return { ...x, cache: x.tokens * 12, models, others: null }
  }
  const [day, week, month] = spans.map(one)
  return { day, week, month }
}

// Sample model list (as the main process gives it): the home server, aggregators with free models (":free",
// "-free", "free/"), a plan with its usage, paid APIs, a model your plan doesn't include and one rate-limited.
const demoModel = (id, extra = {}) => ({ id, name: id, free: null, price: null, fast: false, reasoning: false, locked: false, limitedUntil: null, ...extra })
const demoProvider = (id, name, models, extra = {}) => ({ id, name, aliases: [id, 'custom:' + id], local: false, own: false, paid: '', plan: false, current: false, warning: '', limitedUntil: null, usage: [], models: models.map(m => (typeof m === 'string' ? demoModel(m) : demoModel(m[0], m[1]))), ...extra })
const priced = (input, output) => ({ free: false, price: { input, output } })
const DEMO_MODELS = {
  paid: ['openrouter', 'opencode-go', 'venice', 'deepseek', 'openference'],
  current: { model: 'qwen3-32b', provider: 'home', local: true },
  providers: [
    demoProvider('home', 'My server', ['qwen3-32b', 'gemma-3-27b', '/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'qwen3-8b'], { local: true, own: true, current: true }),
    demoProvider('openrouter', 'OpenRouter', [
      ['anthropic/claude-sonnet-5-5', priced('$3.00', '$15.00')], ['anthropic/claude-haiku-5-5', priced('$1.00', '$5.00')],
      ['deepseek/deepseek-v4.1-flash', priced('$0.14', '$0.28')], 'deepseek/deepseek-v4.1-flash:free', 'deepseek/deepseek-r3:free',
      ['google/gemini-3.1-pro', priced('$1.25', '$10.00')], ['google/gemini-3.1-flash', priced('$0.15', '$0.60')], 'google/gemma-4-27b-it:free',
      'meta-llama/llama-4.1-maverick:free', ['mistralai/mistral-medium-4', priced('$0.40', '$2.00')], ['moonshotai/kimi-k3', priced('$0.60', '$2.50')],
      ['openai/gpt-5.5', priced('$1.25', '$10.00')], ['openai/gpt-5.5-mini', priced('$0.25', '$2.00')], 'openai/gpt-oss-120b:free',
      ['qwen/qwen3.8-flash', priced('$0.05', '$0.40')], 'qwen/qwen3.8-coder:free', ['x-ai/grok-5-fast', priced('$0.20', '$0.50')],
      ['z-ai/glm-5.3', priced('$0.60', '$2.20')], 'z-ai/glm-5.3-air:free'
    ], { paid: 'openrouter' }),
    demoProvider('opencode-go', 'OpenCode Go', ['glm-5.3', 'glm-5.3-flash', 'kimi-k3', 'qwen3.8-coder', 'deepseek-v4.1', 'minimax-m3', 'minimax-m3-free', ['claude-haiku-5-5', { locked: true }]], {
      paid: 'opencode-go', plan: true, usage: [{ label: '5 h', used: 2, resetsAt: new Date(now + 95 * 60e3).toISOString() }, { label: 'week', used: 1, resetsAt: new Date(now + 4 * 86400e3).toISOString() }]
    }),
    demoProvider('openference', 'Openference', ['GLM-5.3-Flash-Free', 'DeepSeek-V4.1-Flash-1017-Free', 'Qwen3.8-Coder', 'GLM-5.3', 'Kimi-K3'], { paid: 'openference' }),
    demoProvider('venice', 'Venice', ['venice-uncensored', 'gemma-4-uncensored', ['deepseek-v4-flash', { limitedUntil: new Date(now + 40 * 60e3).toISOString() }], 'qwen3-235b', 'llama-4.1-70b'], { paid: 'venice' }),
    demoProvider('deepseek', 'DeepSeek', [['deepseek-chat', priced('$0.27', '$1.10')], ['deepseek-reasoner', { ...priced('$0.55', '$2.19'), reasoning: true }]], { paid: 'deepseek' }),
    demoProvider('apinex', 'APInex', ['free/glm-5.3-flash', 'free/qwen3.8-flash', 'glm-5.3']),
    demoProvider('orcarouter', 'OrcaRouter', ['orcarouter/free', 'deepseek-v4.1-flash-free', 'glm-5.3-flash-free', 'kimi-k3', 'qwen3.8-max'])
  ]
}

export const demoApi = {
  init: () => ok({ version: '0.2.0', demo: true, hour12: true, pet: DEMO_PET, dark: matchMedia('(prefers-color-scheme: dark)').matches, settings, connections: [{ id: 'local', name: 'This PC', state: 'ready', detail: '' }, { id: 'server', name: 'Server', state: 'login', detail: '' }] }),
  sessions: conn => (conn === 'server' ? Promise.resolve({ ok: false, error: 'You need to sign in', needLogin: true }) : ok(sessions[conn])),
  transcript: (conn, sid) => {
    // As in Hermes: reading a stored chat also brings out its last task list.
    if (sid === 'd1') { emit({ conn, sid, kind: 'todos', history: true, revision: 3, todos: [{ id: '1', content: 'Look for a classic lentil recipe', status: 'completed' }, { id: '2', content: 'Adjust the amounts for 4 people', status: 'completed' }, { id: '3', content: 'Draw the dish', status: 'completed' }] }) }
    return ok(sid === 'd1' ? transcript : [])
  },
  attach: () => ok({ running: false }),
  newChat: () => ok({ sid: 'd' + Math.floor(Math.random() * 1e6) }),
  send: (conn, sid, text) => {
    const plan = (a, b, c) => ({ kind: 'todos', revision: a === 'completed' ? (c === 'completed' ? 4 : 2) : 1, todos: [
      { id: '1', content: "Check the disks' free space", status: a },
      { id: '2', content: 'Go over the biggest folders', status: b },
      { id: '2a', content: 'Old backups', status: b, parent: '2' },
      { id: '3', content: 'Sum up how everything is', status: c }
    ] })
    demoApi._plan = plan
    const steps = [
      [200, { kind: 'turn-start' }],
      [350, plan('in_progress', 'pending', 'pending')],
      [500, { kind: 'reasoning', text: "I'll look at the state of the system before answering. " }],
      [700, { kind: 'subagent', phase: 'start', id: 's1', goal: 'Look for big files on the disks', index: 0, count: 2 }],
      [750, { kind: 'subagent', phase: 'spawn_requested', id: 's2', goal: 'Check the backups', index: 1, count: 2 }],
      [800, { kind: 'subagent', phase: 'tool', id: 's1', goal: 'Look for big files on the disks', index: 0, count: 2, tool: 'terminal', tools: 2 }],
      [900, { kind: 'tool', phase: 'start', id: 't1', name: 'terminal', args: 'df -h /' }],
      [1600, { kind: 'prompt', key: 'l:demo', promptKind: 'approval', command: 'df -h /', description: "Read the disks' free space", choices: ['once', 'session', 'always', 'deny'] }]
    ]
    for (const [ms, e] of steps) { setTimeout(() => emit({ conn, sid, ...e }), ms) }
    demoApi._pending = { conn, sid, text }
    return ok({ status: 'streaming' })
  },
  stop: (conn, sid) => { emit({ conn, sid, kind: 'complete', text: '', outcome: 'interrupted' }); return ok({ status: 'interrupted' }) },
  answer: (conn, key) => {
    const p = demoApi._pending || {}
    emit({ conn, kind: 'prompt-done', key, sid: p.sid })
    const reply = 'Your disks are fine: **2.1 TB free** out of 8 TB. Nothing to worry about for now.'
    let t = 300
    setTimeout(() => emit({ conn, sid: p.sid, kind: 'tool', phase: 'complete', id: 't1', name: 'terminal', summary: 'Filesystem Size Used Avail Use% / 8.0T 5.9T 2.1T 74%', seconds: 0.4 }), t)
    const plan = demoApi._plan
    if (plan) {
      setTimeout(() => emit({ conn, sid: p.sid, ...plan('completed', 'in_progress', 'pending') }), t + 20)
      setTimeout(() => emit({ conn, sid: p.sid, kind: 'subagent', phase: 'complete', id: 's1', goal: 'Look for big files on the disks', index: 0, count: 2, status: 'completed', tools: 3, seconds: 4.2 }), t + 40)
      setTimeout(() => emit({ conn, sid: p.sid, kind: 'subagent', phase: 'start', id: 's2', goal: 'Check the backups', index: 1, count: 2 }), t + 60)
      setTimeout(() => emit({ conn, sid: p.sid, kind: 'subagent', phase: 'complete', id: 's2', goal: 'Check the backups', index: 1, count: 2, status: 'completed', tools: 1, seconds: 1.5 }), t + 900)
      setTimeout(() => emit({ conn, sid: p.sid, ...plan('completed', 'completed', 'completed') }), t + 950)
      t += 1000
    }
    for (const word of reply.split(/(?<= )/)) { t += 60; setTimeout(() => emit({ conn, sid: p.sid, kind: 'delta', text: word }), t) }
    setTimeout(() => emit({ conn, sid: p.sid, kind: 'usage', used: 13425, max: 98304 }), t + 50)
    setTimeout(() => emit({ conn, sid: p.sid, kind: 'complete', text: reply, outcome: 'completed', ms: 4000 }), t + 120)
    return ok({ ok: true })
  },
  models: () => ok(DEMO_MODELS),
  // What has been used of each model (the picker's "The ones you use most").
  modelUsage: () => ok([
    { model: 'qwen3-32b', input: 2900000, output: 410000, tasks: [] }, { model: 'glm-5.3', input: 1800000, output: 220000, tasks: [] },
    { model: 'anthropic/claude-sonnet-5-5', input: 950000, output: 61000, tasks: [] }, { model: 'gemma-3-27b', input: 1150000, output: 64000, tasks: [] },
    { model: 'openai/gpt-5.5', input: 540000, output: 60000, tasks: [] },
    { model: 'kimi-k3', input: 420000, output: 38000, tasks: [] }, { model: 'deepseek/deepseek-v4.1-flash:free', input: 260000, output: 21000, tasks: [] },
    { model: 'qwen3.8-coder', input: 90000, output: 12000, tasks: [] }
  ]),
  login: () => ok({ ok: false, error: "There's no signing in in the demo." }),
  logout: () => ok(true),
  retry: () => ok(true),
  settings: patch => {
    for (const [k, v] of Object.entries(patch || {})) {
      if (k === 'picker' && v && typeof v === 'object') {
        // As the main process does: each connection's lists (favorites, recent…) one by one.
        const p = { ...settings.picker }
        for (const [c, lists] of Object.entries(v)) { p[c] = { ...(p[c] || {}), ...lists } }
        settings.picker = p
      } else {
        settings[k] = typeof v === 'object' && v && !Array.isArray(v) ? { ...settings[k], ...v } : v
      }
    }
    return ok(settings)
  },
  viewing: () => ok(true),
  petsSearch: ({ q = '', kind = '' } = {}) => { const items = DEMO_CATALOG.filter(p => (!kind || p.kind === kind) && (!q || p.name.toLowerCase().includes(q.toLowerCase()))); return ok({ total: items.length, all: DEMO_CATALOG.length, kinds: { character: 2, creature: 1, object: 1 }, items }) },
  petsInstalled: () => ok([DEMO_PET]),
  petUse: slug => (slug === 'pedila' ? ok(DEMO_PET) : Promise.resolve({ ok: false, error: "Pets aren't downloaded in the demo." })),
  archived: () => ok([]),
  search: (conn, q) => ok(sessions[conn].filter(s => s.preview.toLowerCase().includes(q.toLowerCase())).map(s => ({ id: s.id, snippet: s.preview, role: 'assistant' }))),
  mutate: (conn, sid, op, value) => {
    const list = sessions[conn]
    const i = list.findIndex(s => s.id === sid)
    if (op === 'delete' || op === 'archive') { if (i >= 0) { list.splice(i, 1) } } else if (i >= 0 && op === 'pin') { list[i].pinned = value } else if (i >= 0 && op === 'rename') { list[i].title = value }
    return ok({ ok: true })
  },
  attachImage: () => ok({ ok: true }),
  subagents: () => ok(null),
  // Sample quotas: "This PC" with the plugin installed (and the AI of the home server); the server without it.
  quotas: conn => ok(conn === 'local'
    ? { state: 'ok', outdated: false, onDisk: '', restart: false, paid: ['openrouter', 'opencode-go'], localModels: [{ name: 'My server', models: ['qwen3-32b', 'gemma-3-27b'] }], data: { version: '1.6.0', shell: '1.2.0', fetchedAt: new Date(now - 40e3).toISOString(), local: [
      { name: 'My server', spent: used(['qwen3-32b', 'gemma-3-27b', 'Qwen3-VL-8B-Instruct-Q4_K_M', 'qwen3-8b'], { tokens: 1400000, calls: 310, cost: 0 }, { tokens: 13500000, calls: 2300, cost: 0 }, { tokens: 38800000, calls: 6970, cost: 0 }) }
    ], providers: [
      { kind: 'openrouter', name: 'OpenRouter', ok: true, error: '', noApi: false, balance: 7.42, creditsTotal: 10, creditsUsed: 2.58, freeTier: false, keyLimit: { limit: 5, remaining: 3.9, reset: 'daily' }, keyUsage: { total: 2.58, day: 1.1, week: 1.9, month: 2.58 }, spent: used(['deepseek/deepseek-v4.1-flash', 'qwen/qwen3.8-flash'], { tokens: 412000, calls: 37, cost: 1.08 }, { tokens: 1650000, calls: 140, cost: 1.87 }, { tokens: 2310000, calls: 201, cost: 2.55 }) },
      { kind: 'venice', name: 'Venice', ok: true, error: '', noApi: false, usd: 0.099, bundled: 58.51, diem: 0, tier: 'paid', nextEpoch: new Date(now + 61 * 60e3).toISOString(), access: true, keyExpires: null, modelLimits: [{ model: 'venice-uncensored', rpm: 50, rpd: 0, tpm: 1000000 }], spent: used(['venice-uncensored', 'gemma-4-uncensored', 'deepseek-v4-flash'], { tokens: 2090000, calls: 12, cost: 0 }, { tokens: 2120000, calls: 14, cost: 0 }, { tokens: 3170000, calls: 20, cost: 0 }) },
      { kind: 'opencode-go', name: 'OpenCode Go', ok: true, error: '', noApi: false, account: { id: 'a1', n: 1, of: 2, active: true, resting: false, until: null, hidden: 0 }, plan: 'go', unpriced: [], catalog: true, windows: [{ id: 'rolling', label: '5 h', percent: 2, estimate: 2.5351, cost: 2.53, tokens: 680000, calls: 94, resetsAt: new Date(now + 95 * 60e3).toISOString() }, { id: 'weekly', label: 'week', percent: 1, estimate: 1.014, cost: 2.53, tokens: 680000, calls: 94, resetsAt: new Date(now + 4 * 86400e3).toISOString() }, { id: 'monthly', label: 'month', percent: 0, estimate: 0.507, cost: 2.53, tokens: 680000, calls: 94, resetsAt: new Date(now + 19 * 86400e3).toISOString() }], spent: used(['glm-5.3-flash', 'glm-5.3', 'claude-haiku-5-5'], { tokens: 680000, calls: 94, cost: 2.53 }, { tokens: 680000, calls: 94, cost: 2.53 }, { tokens: 680000, calls: 94, cost: 2.53 }) },
      // A second key for the same API, in reserve (`hermes auth add`).
      { kind: 'opencode-go', name: 'OpenCode Go · spare', ok: true, error: '', noApi: false, account: { id: 'b2', n: 2, of: 2, active: false, resting: false, until: null, hidden: 0 }, plan: null, unpriced: [], catalog: null, spent: used(['glm-5.3-flash'], { tokens: 0, calls: 0, cost: 0 }, { tokens: 210000, calls: 31, cost: 0.6 }, { tokens: 1900000, calls: 260, cost: 5.1 }), windows: [{ id: 'rolling', label: '5 h', percent: 0, estimate: null, resetsAt: new Date(now + 5 * 3600e3).toISOString() }, { id: 'weekly', label: 'week', percent: 12, estimate: null, resetsAt: new Date(now + 4 * 86400e3).toISOString() }, { id: 'monthly', label: 'month', percent: 41, estimate: null, resetsAt: new Date(now + 9 * 86400e3).toISOString() }] },
      { kind: 'deepseek', name: 'DeepSeek', ok: true, error: '', noApi: false, available: true, balances: [{ currency: 'USD', total: 4.21, granted: 0, toppedUp: 4.21 }], spent: used(['deepseek-flash'], { tokens: 91000, calls: 9, cost: 0.04 }, { tokens: 91000, calls: 9, cost: 0.04 }, { tokens: 91000, calls: 9, cost: 0.04 }) },
      { kind: 'openference', name: 'Openference', ok: true, error: '', noApi: false, balance: 0, creditsTotal: 0, planName: 'Free', subscribed: false, expiresAt: null, active: true, windows: [], usage: { requests: 8, tokens: 25529, cost: 0 }, freeModels: [{ model: 'GLM-5.3-Flash-Free', until: '2026-12-04' }, { model: 'DeepSeek-V4.1-Flash-1017-Free', until: '2026-12-31' }, { model: 'Qwen3.8-Coder', until: '2026-12-20' }], spent: used(['DeepSeek-V4.1-Flash-1017-Free', 'GLM-5.3-Flash-Free'], { tokens: 3430000, calls: 669, cost: 0 }, { tokens: 3430000, calls: 669, cost: 0 }, { tokens: 3430000, calls: 669, cost: 0 }) }
    ] } }
    : { state: 'missing', paid: ['venice'], localModels: [] }),
  quotasUpdate: () => ok({ ok: true, restart: false }),
  hermesWorking: () => ok(false),
  hermesRestart: () => new Promise(r => setTimeout(() => r({ ok: true, value: true }), 600)),
  quotasInstall: () => ok({ ok: false, scan: 'caution', findings: ['Reads environment variables with keys (to ask for the balance).', 'Makes network requests to openrouter.ai and api.venice.ai.'] }),
  media: () => ok('assets/icon.png'),
  // What the made-up Hermes is at work in (session.active_list): "Backup plan", started elsewhere. From the
  // console, with `(await import('./demo.js')).demoApi`: `_active = [...]` changes it and
  // `_emit({ conn: 'local', kind: 'sessions-changed' })` says so.
  _active: [{ id: 'd2', status: 'working', title: 'Backup plan' }],
  _emit: evt => emit(evt),
  active: conn => ok(conn === 'local' ? demoApi._active : []),
  usage: () => ok({ chats: 3, messages: 22, input: 5120000, output: 98000, today: { chats: 2, messages: 8, input: 1062000, output: 28000 }, week: { chats: 9, messages: 40, input: 4210000, output: 105000 }, last: { at: now - 3 * 60e3, id: 'd1', title: 'Lentil recipe for 4' }, days: Array.from({ length: 30 }, (_, i) => ({ date: `day ${i + 1}`, chats: i % 4, messages: i % 4 * 3, input: i % 4 * 9000, output: i % 4 * 700 })), models: [{ model: 'qwen3-32b', input: 2900000, output: 410000, tasks: [{ task: 'compression', tokens: 820000 }, { task: 'title_generation', tokens: 4100 }] }, { model: 'gemma-3-27b', input: 1150000, output: 64000, tasks: [] }, { model: '/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf', input: 66000, output: 34000, tasks: [{ task: 'vision', tokens: 100000 }] }, { model: 'qwen3-8b', input: 3000, output: 400, tasks: [] }], modelsFrom: 'hermes' }),
  exportChat: () => ok({ saved: false }),
  // In the demo, "Check for updates" finds a sample version (it installs nothing).
  updateCheck: () => ok({ available: true, version: '0.99.0-beta', notes: 'Sample version of the demo mode.' }),
  updateInstall: () => new Promise(r => setTimeout(() => r({ ok: true, value: false }), 600)),
  openLogs: () => ok(true),
  testNotify: () => ok(true),
  // Sample Hermes versions: the PC's can update itself; the server's runs in Docker.
  hermesUpdates: () => ok({
    local: { version: '0.23.0', latest: '0.23.2', available: true, canApply: true, method: 'git', checkedAt: now, busy: false, why: 'watching', applying: null, lastResult: null },
    server: { version: '0.23.1', latest: '0.23.2', available: true, canApply: false, method: 'managed-runtime', checkedAt: now, busy: false, why: 'server', applying: null, lastResult: null }
  }),
  hermesCheck: conn => demoApi.hermesUpdates().then(r => ({ ok: true, value: r.value[conn] })),
  hermesUpdate: () => Promise.resolve({ ok: false, error: 'Nothing is updated in the demo.' }),
  uiState: () => ok(true),
  // Changing the model or the effort of a chat already started: in the demo it's simply accepted.
  chatOptions: (conn, sid, o) => ok(o ? { applied: 'now', model: o.model || null, effort: o.reasoning || null } : { model: null, effort: null }),
  onEvent: cb => { listeners.add(cb); return () => listeners.delete(cb) }
}
