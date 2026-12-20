# "pedila" plugin for Hermes

The [Pedila](https://github.com/ElKiro1311/pedila) app installs it from its panel ("Quotas → Turn on quotas").
It serves `GET /api/plugins/pedila/cuotas` on Hermes's web page: what's left of each paid API connected to that
Hermes. (The route keeps its Spanish name, "quotas": the installed versions of the app ask for it.)

| API | What it gives |
|---|---|
| OpenRouter | credit balance; the key's limit, spending (day, week, month) and reset |
| Venice | USD, DIEM and included-credit balances; plan; next DIEM reset; limits per model |
| OpenCode Go | % used of the 5-hour, weekly and monthly windows, and when they reset; with decimals if they can be worked out (see below) |
| OpenCode Zen | OpenCode doesn't publish the balance: only what Hermes has spent with it |
| DeepSeek | balance (granted and topped up) and whether it's enough to use the API |
| Openference | credit balance and plan; with a paid plan, % used of its windows and when they reset; the free models and until when they're free |
| OrcaRouter | the same as OpenRouter (its API copies OpenRouter's `/key` and `/credits`, under `/api/v1`) |
| APInex | USD balance, requests per minute and what the key spent (`/v1/balance`); the daily free tokens of the `free/*` models, or a subscription's, with what's left and when they reset (`/v1/subscription`) |
| Command Code | what is left of the month's credits and of any extra balance (`/alpha/billing/credits`), % used of the 5-hour, weekly and monthly windows with when they reset, and the plan, which gives the month's total (`/alpha/billing/subscriptions`) |
| AnyRouter | USD balance, the plan's monthly credit used and when it expires, top-up balance and the daily free requests (`/api/v1/credits`); the plan's name (`/api/v1/me`, only the plan is kept). It's a custom provider in Hermes (`providers.anyrouter`, `https://anyrouter.dev/api/v1`); `anyrouter.top` is another service and isn't read |
| OpenScale | USD balance, what was spent in 24 hours and whether an Unlimited plan covers the key (`/api/cli/balance`); the requests and tokens of the last 30 days (`/api/cli/usage`). It's what OpenScale's own CLI asks `app.openscale.so` for, with the same key. A custom provider in Hermes (`https://api.openscale.so/v1`) |
| Refuseless | USD balance, what is held for requests in progress, what is available, the key's remaining budget and what the key spent (`/v1/credits`); what it spent in the last 30 days (`/v1/credits?since=`). A custom provider in Hermes (`https://api.refuseless.com/v1`) |

A provider may have several keys (`hermes auth add`, Hermes's credential pool): each one comes out as a quota of its
own, with which one Hermes uses now and which ones are resting until their limit resets. They're called after
their label (`--label`), except the first one and the ones Hermes named by itself.

OpenCode Go gives its usage in whole numbers rounded down (0% until it gets to 1%). The plugin works the
decimals out from the tokens Hermes records for each model and the price and the monthly limit of each model
that OpenCode publishes (`/zen/go/v1/models`, without a key): the 5-hour window is 20% of the month and the
week 50%. They're only given when they agree with OpenCode's whole number (they don't if the account is also used
from somewhere else, or if OpenCode changes its limits).

Hermes doesn't record which key each thing was spent with. `recorder.py` notes it down: after each answer, it adds up
by hour the model, the tokens and a fingerprint of the key (the first 16 hex digits of its SHA-256, never the key) in
`plugin-data/pedila/usage.db`, for 40 days. No text of any chat is kept. To do that it wraps some of Hermes's
functions (`agent.turn_usage.add_session_usage`, `agent.aux_accounting.record_aux_usage` and the ones that send the
auxiliary calls and the cache keep-alives), which go on doing the same. What it couldn't note down (from before, from
a process that hasn't loaded it yet) is said apart, as not known with which key. If a Hermes doesn't have those
functions, what Hermes spent is said once, for all the keys. Where the web page and the gateway are separate
processes (a server), the gateway notes it down from its next start on.

Openference doesn't document an address for its balance: the plugin asks the one its own web page uses
(`/api/user/me`), which takes the API key too and might change without notice. That answer also has personal data:
only the numbers and the plan's name are taken from it.

`plugin_api.py` is the fixed part (the one Hermes loads once); the calculation is in `quotas_core.py`, which
is loaded again by itself when it changes: a new version of the plugin takes effect without restarting Hermes
(from 1.2.0 on; going from 1.0.x takes one restart).

Also, for each one, what Hermes spent in 24 h, 7 and 30 days, in all and model by model (tokens, what was read from
the cache, calls and estimated cost), taken from its own records. Hermes records the first and the last call of each
chat and model: a chat longer than that time counts in proportion, so it's approximate.

The AI on one's own network (llama.cpp, Ollama, LM Studio… at an address of this machine, of the local network or of a
VPN such as Tailscale or ZeroTier) has no quota, but what Hermes used of it is given the same way (`local`), provider by
provider: 24 h, 7 and 30 days, model by model. It's told apart by the address Hermes recorded for each call and named
after the provider config.yaml has there; the same provider at two addresses counts as one if it has the same name.
Nothing is asked of it: it all comes from Hermes's records, and the addresses don't go out in the answer (except to name
one that isn't among config.yaml's providers). A proxy on one's own network counts as local, whatever is behind it;
Ollama's cloud models ("…-cloud") don't.

Only the APIs that have a key show up. The keys don't leave Hermes: the plugin uses them to ask the provider and
returns numbers. A key is only sent, over https, to the address Hermes uses it at: if a provider goes through a proxy
or a mirror, it isn't asked about. Reading them changes nothing in Hermes (it doesn't count or rotate them). All it
stores is the usage by key. It adds no tools, hooks or prompt text.

By hand: `hermes plugins install ElKiro1311/pedila/hermes-plugin/pedila --enable`.
