/**
 * Command Code plan catalog — model discovery and mapping.
 *
 * Pure module: no Cordis, no DSH, no I/O beyond the two fetchers, so every
 * parsing and mapping rule below is unit-testable with plain `node --test`.
 *
 * It answers three questions:
 *
 *   1. Which models does Command Code serve right now, and on which wire
 *      protocol does each one live?
 *   2. Which of those are inside the subscription tier the user selected?
 *   3. What does `llm-pi-ai` need to hear about each model — context window,
 *      input modalities, whether reasoning may be sent at all?
 *
 * Two upstream sources are joined:
 *
 *   - `GET /provider/v1/models` — the live, authoritative list. Each entry
 *     carries `id`, `name`, `context_length` and, since the gateway update of
 *     2026-09, `supported_endpoints`. That last field is the *routing truth*:
 *     a Claude model sent to `/chat/completions` is rejected with 400, and an
 *     id-prefix heuristic only approximates the same answer.
 *   - The plan docs page — the official per-model capability catalog
 *     (`reasoning` / `vision` / `caps` / `minPlanName`), which the models
 *     endpoint does not expose at all. It is embedded in the page's React
 *     Server Components payload, so it is read from there.
 *
 * The docs catalog is an *enrichment*: if it cannot be fetched or parsed, the
 * live list alone still produces a serviceable route set, minus capability
 * metadata and tier filtering. Callers report that as a degraded sync.
 */

/** Live model list (OpenAI-shaped `{ data: [...] }`). */
import { pricingSnapshot } from './model-economics.js'

export const DEFAULT_SOURCE_URL = 'https://api.commandcode.ai/provider/v1/models'
/**
 * Plan page carrying the capability catalog.
 *
 * The GOAT and Pro pages publish the same array; the Max page publishes a
 * different payload with no catalog in it at all. `plans.js` owns the
 * per-tier candidate list and the fallback, which is why the default here is
 * the page that always answers.
 */
export const DEFAULT_CATALOG_URL = 'https://commandcode.ai/docs/plans/goat'
/** Chat base: everything under `/provider/v1` speaks one of the chat protocols. */
export const DEFAULT_BASE_URL = 'https://api.commandcode.ai/provider/v1'
/** API root. Usage and search live on `/alpha/*`, outside the chat base. */
export const DEFAULT_ALPHA_BASE_URL = 'https://api.commandcode.ai'
/** Credential reference the generated routes resolve their key through. */
export const DEFAULT_API_KEY_ENV = 'COMMANDCODE_API_KEY'

/**
 * Safe capability fallbacks for a model the live list or plan catalog does not
 * describe. Command Code's official pi provider uses the same conservative
 * output cap (32,768 tokens) and context fallback (131,072 tokens) until the
 * models endpoint starts publishing per-model output limits.
 */
export const DEFAULT_MAX_TOKENS = 32_768
export const DEFAULT_CONTEXT_WINDOW = 131_072

/**
 * Selectable subscription tiers, cheapest first.
 *
 * Go is deliberately absent. Command Code refuses third-party harness API
 * calls for that subscription (`upgrade_required`, HTTP 403), so publishing a
 * Go route would only offer models that cannot answer.
 */
export const PLANS = ['goat', 'pro', 'max']

/** Display names for the tiers, in the vendor's own spelling. */
export const PLAN_TITLES = { go: 'Go', goat: 'GOAT', pro: 'Pro', max: 'Max' }

/**
 * Tiers this plugin used to publish. They are not selectable and never
 * generated again; their names stay known so an upgrade can recognise and
 * clean up routes written by an earlier release instead of treating them as
 * the reader's custom configuration.
 */
export const RETIRED_PLANS = ['go']
export const RETIRED_PLAN_TITLES = { go: 'Go' }
export const GENERATED_PLANS = [...PLANS, ...RETIRED_PLANS]

/**
 * Tiers the settings card offers, cheapest first.
 *
 * Go is selectable again, but through the experimental `commandcode-go`
 * provider adapter rather than the standard Provider API routes: the vendor
 * still refuses third-party Provider API calls on Go (`upgrade_required`), so
 * `PLANS` keeps listing only the standard tiers that sync may publish. The
 * host routes a `plan: 'go'` sync to the Go compatibility runtime.
 */
export const GO_PLAN = 'go'
export const SELECTABLE_PLANS = [GO_PLAN, ...PLANS]

/**
 * Tier membership, expressed the way the official pages express it: a tier
 * *includes* every model whose `minPlanName` it is at or above. `max` is the
 * top tier, so it admits every catalog entry including ones naming a tier
 * this build has never heard of.
 *
 * The catalog still uses `Go` as the base floor for models every paid tier
 * grants. Even though Go is no longer a selectable plugin tier, GOAT, Pro and
 * Max must keep including those entries.
 */
const PLAN_MIN = {
  goat: new Set(['Go', 'GOAT']),
  pro: new Set(['Go', 'GOAT', 'Pro']),
  max: null,
}

/** Every `minPlanName` the catalog is known to use, including the Go floor. */
const KNOWN_MIN_PLANS = new Set(['Go', 'GOAT', 'Pro', 'Max'])

/** Position of each known catalog floor, cheapest first. */
const TIER_RANK = { Go: 0, GOAT: 1, Pro: 2, Max: 3 }

/**
 * Highest catalog floor each selectable tier admits. A model whose floor is
 * `Go` (0) is included by every paid tier even though Go itself is retired.
 */
const PLAN_MAX_FLOOR = { goat: 1, pro: 2, max: 3 }

/**
 * The three wire protocols a `llm-pi-ai` route can declare, keyed by the route
 * slot this module sorts models into. `suffix` is the generated provider name's
 * tail: `commandcode-<plan>-<suffix>`. `endpoint` is the gateway path the
 * protocol belongs to — the same string `supported_endpoints` publishes — which
 * is what lets a sync say why a channel came out empty instead of only that it
 * did.
 */
export const ROUTES = {
  openai: { protocol: 'openai-completions', suffix: 'autosync', endpoint: '/chat/completions' },
  anthropic: { protocol: 'anthropic-messages', suffix: 'anthropic', endpoint: '/messages' },
  responses: { protocol: 'openai-responses', suffix: 'responses', endpoint: '/responses' },
}

/** Route slots in the order a sync creates them. */
export const ROUTE_ORDER = ['openai', 'anthropic', 'responses']

/** The `llm-pi-ai` provider key one tier's route is written to. */
export function providerKey(plan, route) {
  const entry = ROUTES[route]
  if (entry === undefined) throw new TypeError(`unknown route ${JSON.stringify(route)}`)
  return `commandcode-${plan}-${entry.suffix}`
}

/** The wire protocol one route slot speaks. */
export function routeProtocol(route) {
  const entry = ROUTES[route]
  if (entry === undefined) throw new TypeError(`unknown route ${JSON.stringify(route)}`)
  return entry.protocol
}

/**
 * The `baseURL` one route must be given.
 *
 * The field is read by the *protocol's own SDK*, and the two SDKs disagree
 * about what it names:
 *
 *   - OpenAI-shaped clients (`openai-completions`, `openai-responses`) treat it
 *     as the versioned API root and append only the operation path
 *     (`/chat/completions`, `/responses`). Command Code's `…/provider/v1` is
 *     exactly right for those.
 *   - The Anthropic client treats it as the host root and appends
 *     `/v1/messages` itself. Handed the same `…/provider/v1` it asks for
 *     `…/provider/v1/v1/messages`, which no gateway registers — Command Code
 *     answers that path with `404 Not found. Check the docs for available
 *     routes.` and the model is unusable while the route looks correctly
 *     configured.
 *
 * So a trailing `/v1` is dropped for `anthropic-messages` and only there. Only
 * that exact segment is touched: a gateway mounted at another version, or at a
 * bare root, passes through unchanged, and the value stays idempotent — the
 * listing URL the adapter builds for this protocol (`{base}/v1/models`) lands
 * back on the gateway's real `/provider/v1/models`.
 *
 * @param route - the route slot (`openai`, `anthropic`, `responses`).
 * @param base - the configured chat base URL.
 * @returns the base URL to write onto that route.
 */
export function routeBaseURL(route, base) {
  const value = String(base ?? '').trim().replace(/\/+$/, '')
  if (routeProtocol(route) !== 'anthropic-messages') return value
  return value.replace(/\/v1$/i, '')
}

/**
 * The URL a request on this route actually reaches, SDK path and all.
 *
 * This is the other half of {@link routeBaseURL}: the base each protocol wants
 * *plus* the path its own client appends. Stating it here is what lets the
 * plugin check its own work — a route is only usable if this URL answers, and
 * nothing downstream of the LLM adapter can tell a wrong URL from an
 * unreachable one (the adapter reports both as a message, never as a status).
 *
 * @param route - the route slot (`openai`, `anthropic`, `responses`).
 * @param base - the base URL written onto that route.
 * @returns the absolute request URL for that route.
 */
export function routeRequestURL(route, base) {
  const value = routeBaseURL(route, base)
  const suffix = routeProtocol(route) === 'anthropic-messages' ? '/v1/messages' : ROUTES[route].endpoint
  return `${value}${suffix}`
}

/** Lowercase, punctuation-free form used to match ids against catalog slugs. */
export function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Which route one model belongs on.
 *
 * `supported_endpoints` from the live list decides whenever it is present,
 * because it is the gateway stating its own terms. The order below matters:
 * a model served on both chat and messages endpoints is taken as OpenAI-shaped
 * — that is the wider protocol and the one whose request shape the model's
 * non-Anthropic siblings share. The catalog's `vendor` and an id prefix are
 * only reached for a gateway that predates the field.
 *
 * @param model - live-list entry (`id`, optional `supportedEndpoints`).
 * @param catalogEntry - matching catalog entry, when one was found.
 * @returns the route slot to sort this model into.
 */
export function routeForModel(model, catalogEntry) {
  const id = String(model?.id ?? '')
  const endpoints = Array.isArray(model?.supportedEndpoints) ? model.supportedEndpoints : []
  if (endpoints.length > 0) {
    // Official Command Code routing: Claude answers on native Messages, GPT on
    // Responses, and every other family prefers Chat Completions when offered.
    // A model advertising `/messages` alongside `/chat/completions` (DeepSeek
    // V4, Kimi K3, Ergo, GLM-5.3 Flash) is not Claude and stays on Chat.
    // Messages-only models (including unknown future Claude ids) use Anthropic.
    const claude = /^claude(?:[-._/]|$)/i.test(id)
    if (endpoints.includes('/messages') && (claude || !endpoints.includes('/chat/completions') && !endpoints.includes('/responses'))) {
      return 'anthropic'
    }
    if (/^gpt-/i.test(id) && endpoints.includes('/responses')) return 'responses'
    if (endpoints.includes('/chat/completions')) return 'openai'
    if (endpoints.includes('/responses')) return 'responses'
    if (endpoints.includes('/messages')) return 'anthropic'
    return undefined
  }
  if (catalogEntry?.vendor === 'Anthropic' || /^claude(?:[-._/]|$)/i.test(id)) return 'anthropic'
  if (/^gpt-/i.test(id)) return 'responses'
  return 'openai'
}

/**
 * Parse the live `/provider/v1/models` body.
 *
 * @param payload - parsed JSON.
 * @returns one normalized entry per model, in vendor order.
 * @throws {TypeError} when the body is not the documented `{ data: [...] }`.
 */
export function parseModelListPayload(payload) {
  const list = payload?.data
  if (!Array.isArray(list)) {
    throw new TypeError('unexpected /provider/v1/models response: expected { data: [...] }')
  }
  const seen = new Set()
  const models = []
  for (const raw of list) {
    const id = typeof raw?.id === 'string' ? raw.id.trim() : ''
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    const contextWindow = Number(raw.context_length ?? raw.contextWindow)
    const maxTokens = Number(raw.max_output_tokens ?? raw.maxTokens)
    const rawInput = Array.isArray(raw.modalities?.input) ? raw.modalities.input
      : Array.isArray(raw.input_modalities) ? raw.input_modalities : undefined
    const input = rawInput === undefined
      ? undefined
      : rawInput.filter((modality) => modality === 'text' || modality === 'image')
    models.push({
      id,
      name: typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : id,
      ...Number.isSafeInteger(contextWindow) && contextWindow > 0 ? { contextWindow } : {},
      ...Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxTokens } : {},
      ...input !== undefined && input.length > 0 ? { input: [...new Set(input)] } : {},
      ...typeof raw.reasoning === 'boolean' ? { reasoning: raw.reasoning } : {},
      ...Array.isArray(raw.supported_endpoints)
        ? { supportedEndpoints: raw.supported_endpoints.filter((endpoint) => typeof endpoint === 'string') }
        : Array.isArray(raw.supportedEndpoints)
          ? { supportedEndpoints: raw.supportedEndpoints.filter((endpoint) => typeof endpoint === 'string') }
          : {},
    })
  }
  return models
}

/**
 * Add validators from a response to a caller-owned cache entry. Optional
 * response APIs keep the plain test doubles compatible.
 */
function rememberValidators(cache, response) {
  if (cache === null || typeof cache !== 'object') return
  const etag = response?.headers?.get?.('etag') ?? undefined
  const lastModified = response?.headers?.get?.('last-modified') ?? undefined
  if (typeof etag === 'string' && etag !== '') cache.etag = etag
  else delete cache.etag
  if (typeof lastModified === 'string' && lastModified !== '') cache.lastModified = lastModified
  else delete cache.lastModified
  cache.checkedAt = Date.now()
}

function conditionalHeaders(accept, url, cache) {
  const headers = { accept }
  if (cache === null || typeof cache !== 'object' || cache.url !== url) return headers
  if (typeof cache.etag === 'string' && cache.etag !== '') headers['if-none-match'] = cache.etag
  if (typeof cache.lastModified === 'string' && cache.lastModified !== '') headers['if-modified-since'] = cache.lastModified
  return headers
}

/** Fetch and parse the live model list, optionally with a caller-owned conditional cache. */
export async function fetchModelList(url, signal, cache) {
  const response = await fetch(url, { headers: conditionalHeaders('application/json', url, cache), ...(signal ? { signal } : {}) })
  if (response.status === 304 && cache?.url === url && Array.isArray(cache.models)) {
    cache.notModified = true
    rememberValidators(cache, response)
    return cache.models
  }
  if (!response.ok) throw new Error(`fetch ${url} failed: HTTP ${response.status} ${response.statusText}`)
  const models = parseModelListPayload(await response.json())
  if (cache !== null && typeof cache === 'object') {
    cache.url = url
    cache.models = models
    cache.notModified = false
    rememberValidators(cache, response)
  }
  return models
}

/**
 * Extract the capability catalog from the GOAT plan page.
 *
 * The page is a Next.js App Router document, so its data arrives as a stream
 * of `self.__next_f.push([1,"…"])` chunks whose payloads are JSON-escaped
 * fragments of one long string. Concatenating the unescaped fragments yields
 * the serialized RSC payload, inside which the catalog is a top-level array
 * beginning `[{"slug":`. The slice is then read with a string-aware bracket
 * scan — a naive `lastIndexOf(']')` would run past the array into whatever the
 * page carries next — and `"$undefined"` placeholders become `null` so the
 * result is valid JSON.
 *
 * @param html - the raw page body.
 * @returns the catalog entries as published.
 * @throws {Error} when the page carries no recognizable payload.
 */
export function parseCatalogPayload(html) {
  const text = String(html ?? '')
  const chunks = []
  for (const match of text.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    chunks.push(match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'))
  }
  if (chunks.length === 0) throw new Error('no RSC payload found in the plan page')

  const joined = chunks.join('')
  const start = joined.indexOf('[{"slug":')
  if (start < 0) throw new Error('the plan page carries no model catalog array')

  let depth = 0
  let index = start
  let inString = false
  let escaped = false
  for (; index < joined.length; index += 1) {
    const char = joined[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '[') depth += 1
    else if (char === ']') {
      depth -= 1
      if (depth === 0) break
    }
  }
  if (depth !== 0) throw new Error('the plan page catalog array is unterminated')

  const json = joined.slice(start, index + 1).replace(/"\$undefined"/g, 'null')
  let parsed
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    throw new Error(`the plan page catalog is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!Array.isArray(parsed)) throw new Error('the plan page catalog is not an array')
  return parsed
}

/** Fetch and parse the capability catalog, optionally with a caller-owned conditional cache. */
export async function fetchCatalog(url, signal, cache) {
  const response = await fetch(url, { headers: conditionalHeaders('text/html', url, cache), ...(signal ? { signal } : {}) })
  if (response.status === 304 && cache?.url === url && Array.isArray(cache.models)) {
    cache.notModified = true
    rememberValidators(cache, response)
    return cache.models
  }
  if (!response.ok) throw new Error(`fetch ${url} failed: HTTP ${response.status} ${response.statusText}`)
  const entries = parseCatalogPayload(await response.text())
  if (cache !== null && typeof cache === 'object') {
    cache.url = url
    cache.models = entries
    cache.notModified = false
    rememberValidators(cache, response)
  }
  return entries
}

/** Index the catalog by both published id and slug. */
function indexCatalog(catalog) {
  const byId = new Map()
  const bySlug = new Map()
  const byName = new Map()
  const add = (map, key, entry) => {
    if (!map.has(key)) map.set(key, entry)
    else if (JSON.stringify(map.get(key)) !== JSON.stringify(entry)) map.set(key, null)
  }
  for (const entry of Array.isArray(catalog) ? catalog : []) {
    if (entry === null || typeof entry !== 'object') continue
    if (typeof entry.id === 'string' && entry.id !== '') add(byId, entry.id, entry)
    if (typeof entry.slug === 'string' && entry.slug !== '') {
      const slug = slugify(entry.slug)
      add(bySlug, slug, entry)
    }
    if (typeof entry.name === 'string' && entry.name !== '') add(byName, entry.name, entry)
  }
  return { byId, bySlug, byName }
}

/**
 * Find the catalog entry describing one live model: exact id, then the id's
 * slug form against the published slug, then the display name — the vendor
 * renames ids between releases, so a strict id join keeps working only until
 * the next rename.
 *
 * A key whose entries disagree is stored as `null`. That ambiguity only settles
 * the lookup when every matching key is ambiguous: an id can legitimately carry
 * two catalog rows (a dated snapshot and a `(latest)` alias) while the live
 * model's unique display name still identifies the row that describes it. Do
 * not return `null` at the first ambiguous key before checking that fallback;
 * doing so drops the live model entirely (issue #5).
 *
 * Once a higher-priority key is ambiguous, a later slug/name match is only
 * allowed to confirm a row carrying the live model's exact API id. A unique
 * row under a *different* id that merely shares a display name is a different
 * model; returning it would attach that model's capabilities and tier to this
 * one. When no same-id row turns up under the remaining fallbacks the answer
 * stays `null`. A genuinely renamed model whose id appears nowhere in the
 * catalog has no earlier ambiguity, so its slug/name fallback still works.
 */
function matchCatalogEntry(index, model) {
  let ambiguous = false
  for (const [map, key] of [[index.byId, model.id], [index.bySlug, slugify(model.id)], [index.byName, model.name]]) {
    if (!map.has(key)) continue
    const entry = map.get(key)
    if (entry === null) {
      ambiguous = true
      continue
    }
    if (!ambiguous || entry.id === model.id) return entry
    // This row belongs to another API id. Keep searching: a later fallback may
    // still name one of the rows that actually carries `model.id`.
  }
  return ambiguous ? null : undefined
}

/** Whether a catalog entry sits inside the selected tier. */
function withinPlan(entry, plan) {
  // A retired or unknown tier is never generated. Falling through to "publish
  // everything" here would make a stale `plan: go` config publish every paid
  // model the account cannot use.
  if (!PLANS.includes(plan)) return { included: false, reason: 'unknown-plan' }
  if (entry === undefined) return { included: true, reason: 'unindexed' }
  if (plan === 'max') return { included: true, reason: 'tier' }
  const min = PLAN_MIN[plan]
  if (min === undefined || min === null) return { included: true, reason: 'tier' }
  const minPlanName = entry.minPlanName
  if (typeof minPlanName !== 'string' || minPlanName === '') return { included: true, reason: 'unindexed' }
  if (!KNOWN_MIN_PLANS.has(minPlanName)) return { included: false, reason: 'unknown-tier' }
  return { included: min.has(minPlanName), reason: 'tier' }
}

/**
 * Catalog floor of one row, as a rank independent of the selectable tiers.
 * `0` is the Go baseline every paid tier includes. A missing `minPlanName` is
 * the "unindexed" answer
 * `withinPlan` gives (no floor); a tier this build has never heard of is
 * above everything it knows, so only Max admits it.
 */
function entryTierFloor(entry) {
  const minPlanName = entry?.minPlanName
  if (typeof minPlanName !== 'string' || minPlanName === '') return 0
  return KNOWN_MIN_PLANS.has(minPlanName) ? TIER_RANK[minPlanName] : 3
}

/**
 * Claude generations that reject the budget form of extended thinking and
 * require adaptive thinking with an effort level on the Anthropic protocol.
 * Mirrors the installed pi-ai provider data (`anthropic.json` marks
 * `forceAdaptiveThinking` on Opus/Sonnet 4.6+, Fable 5+, and Haiku 5+;
 * Haiku 4.5 and Opus 4.5 do not carry it), generalised for later
 * Opus/Sonnet/Haiku 4.x and newer major versions.
 */
const ADAPTIVE_THINKING = /(?:opus[-.](?:4[-.](?:[6-9]|\d{2})|[5-9])|sonnet[-.](?:4[-.](?:[6-9]|\d{2})|[5-9])|haiku[-.][5-9]|fable[-.][5-9]|mythos[-.][5-9])/

/** Whether one Claude model requires adaptive thinking rather than a token budget. */
export function requiresAdaptiveThinking(id) {
  return ADAPTIVE_THINKING.test(String(id ?? ''))
}

/**
 * Capability defaults used by Command Code's official pi provider when the API
 * omits them: Claude, GPT and Google families accept images, and models are
 * assumed to reason until the API says otherwise.
 */
const FAMILY_DEFAULTS = [
  { match: /^claude(?:[-._/]|$)/i, reasoning: true, vision: true },
  { match: /^gpt-/i, reasoning: true, vision: true },
  { match: /^google\//i, reasoning: true, vision: true },
]

/**
 * The capability fields one model contributes to `llm-pi-ai`.
 *
 * Precedence is additive API metadata first (`reasoning`, `modalities.input`,
 * `max_output_tokens`), then the official plan catalog, then the same family
 * fallbacks the official Command Code provider uses. This keeps an unenriched
 * model conservative without silently dropping reasoning/vision that the
 * vendor's own pi provider would advertise.
 */
function capabilities(entry, includeReasoningEfforts, model = {}, route) {
  const fields = {}
  const id = String(model.id ?? '')
  const family = FAMILY_DEFAULTS.find((candidate) => candidate.match.test(id))

  // The plan catalog carries `vision` / `reasoning` as flat fields and again
  // inside `caps`; the flat field wins when both are present. The reader stays
  // tri-state so an unstated capability is not mistaken for a stated `false`.
  const stated = (flat, nested) => {
    if (typeof entry?.[flat] === 'boolean') return entry[flat]
    return typeof entry?.caps?.[nested] === 'boolean' ? entry.caps[nested] : undefined
  }
  const vision = Array.isArray(model.input)
    ? model.input.includes('image')
    : stated('vision', 'vision') ?? family?.vision ?? false
  let reasoning = typeof model.reasoning === 'boolean' ? model.reasoning : stated('reasoning', 'reasoning')
  if (reasoning === undefined) reasoning = family?.reasoning ?? true

  fields.input = vision ? ['text', 'image'] : ['text']
  if (Number.isSafeInteger(model.maxTokens) && model.maxTokens > 0) fields.maxTokens = model.maxTokens

  if (reasoning === false) {
    // The vendor states the model cannot think; blocking the parameter is the
    // only way to stop the harness sending one the gateway would reject.
    fields.reasoningEfforts = false
  } else {
    // A custom provider has no builtin catalog to inherit. Declare the common
    // protocol presets by default so the picker is useful out of the box.
    // OpenAI-shaped Chat has no explicit "off" wire value: omitting `off`
    // leaves DSH showing its provider-default entry, which sends no effort
    // field (the same wire behaviour as the old `off:null`).
    const extended = includeReasoningEfforts !== false
    if (extended) {
      const levels = route === 'openai'
        ? { low: 'low', medium: 'medium', high: 'high' }
        : { off: null, low: 'low', medium: 'medium', high: 'high' }
      // Offer the Max slot on every extended reasoning model, including
      // DeepSeek and other OpenAI-shaped catalog models. pi-ai only displays
      // this opt-in level when it is explicitly mapped. Models whose transport
      // natively accepts effort "max" receive it on the wire; models without
      // that guarantee transparently downgrade Max to "high" so selecting the
      // strongest slot never sends an unsupported value or drops reasoning.
      const supportsMax = route === 'anthropic' ? requiresAdaptiveThinking(id)
        : route === 'responses' && /^gpt-(?:5\.6(?:$|[-._])|6(?:$|[-._]))/i.test(id)
      levels.max = supportsMax ? 'max' : 'high'
      fields.reasoningEfforts = levels
    } else fields.reasoningEfforts = { off: null, medium: 'medium' }
  }
  // Claude models from Opus/Sonnet 4.6 and Fable 5 onward reject the legacy
  // `thinking: {type: "enabled"}` budget form; pi-ai 1.9 needs this per-model
  // compat flag to send the adaptive `output_config.effort` shape instead.
  if (route === 'anthropic' && requiresAdaptiveThinking(id)) fields.compat = { forceAdaptiveThinking: true }
  return fields
}

/**
 * The vendor's own label for a model's current deal, or `undefined`.
 *
 * The plan page states a `deal` object for the models that are on one — a
 * structured fact, not a guess from the price: `{ label: "Free", free: true,
 * discountPercent: 100, term: "while the stealth preview lasts", href, note }`.
 * Four to five entries carry a free deal at any time, and a few more carry a
 * partial one (`50% off`, `99% off`). Zero-cost-with-no-deal does not occur, so
 * this field is the whole signal.
 *
 * The label is passed through verbatim for two reasons: it is already written
 * for a reader, and it is the only wording that covers the partial discounts
 * without this module inventing a phrase ("99% off" is not "free", and calling
 * it that would be a claim the vendor did not make). `free` is kept separately
 * for the count, which only claims what the boolean states.
 */
export function dealLabel(entry) {
  const deal = entry?.deal
  if (deal === null || typeof deal !== 'object') return undefined
  const label = typeof deal.label === 'string' ? deal.label.trim() : ''
  if (label !== '') return label
  return deal.free === true ? 'Free' : undefined
}

/** Whether the vendor states this model is currently billed at $0. */
export function isFreeModel(entry) {
  return entry?.deal?.free === true
}

/**
 * Build the `llm-pi-ai` model entries for one tier.
 *
 * @param request - `{ apiList, catalog, plan, extraIds, includeReasoningEfforts,
 *   maxContextWindow }`. `maxContextWindow` caps the window written onto every
 *   model; `0` keeps the vendor's own number.
 * @returns `{ routes, diagnostics, channels }` — `routes` holds one sorted,
 *   possibly empty array per route slot; `channels` states, per slot, which
 *   endpoint it speaks and how many live models advertise it versus how many
 *   were actually assigned (an empty channel with `advertised > 0` is the one a
 *   reader cannot explain without help); `diagnostics` lists what the sync could
 *   not state about the list it just wrote, for the caller to surface.
 */
export function buildEntries({
  apiList,
  catalog,
  plan = 'goat',
  extraIds = [],
  includeReasoningEfforts = true,
  maxContextWindow = 0,
}) {
  if (!Number.isSafeInteger(maxContextWindow) || maxContextWindow < 0) throw new TypeError('maxContextWindow must be a non-negative integer')
  const index = indexCatalog(catalog)
  const routes = { openai: [], anthropic: [], responses: [] }
  const economics = {}
  const diagnostics = []
  let excluded = 0
  let unindexed = 0
  let unknownTier = 0
  let unknownPlan = 0

  for (const model of Array.isArray(apiList) ? apiList : []) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string' || model.id === '') continue
    const entry = matchCatalogEntry(index, model)
    if (entry === null) { diagnostics.push(`${model.id}: ambiguous capability catalog match; model was not published`); continue }
    const gate = withinPlan(entry, plan)
    if (!gate.included) {
      excluded += 1
      if (gate.reason === 'unknown-plan') unknownPlan += 1
      else if (gate.reason === 'unknown-tier') unknownTier += 1
      continue
    }
    if (gate.reason === 'unindexed') unindexed += 1
    const pricing = pricingSnapshot(entry)
    if (pricing !== undefined) economics[model.id] = pricing

    const route = routeForModel(model, entry)
    if (route === undefined) {
      diagnostics.push(`${model.id}: unsupported advertised endpoints; model was not published`)
      continue
    }
    const item = { id: model.id }
    // A model on a deal says so in the name, because the name is the only thing
    // a model picker shows: the harness lists one line per model and the reader
    // chooses from that line. Free models cost no quota, which is exactly the
    // fact a reader cannot see at the moment they are choosing.
    const deal = dealLabel(entry)
    const base = entry?.name ?? model.name
    const name = typeof base === 'string' && base !== '' && deal !== undefined ? `${base} · ${deal}` : base
    if (typeof name === 'string' && name !== '' && name !== model.id) item.name = name
    const contextWindow = model.contextWindow ?? entry?.contextWindow
    if (Number.isSafeInteger(contextWindow) && contextWindow > 0) {
      // The vendor states what the *model* can take; this route is what has to
      // serve it, and a gateway can refuse well below the model's own ceiling.
      // DSH compacts at a fraction of this number, so over-claiming it does not
      // buy a longer conversation — it buys a hard failure once the request
      // passes what the route really accepts, instead of a summary.
      const capped = maxContextWindow > 0 ? Math.min(contextWindow, maxContextWindow) : contextWindow
      item.contextWindow = capped
    }
    Object.assign(item, capabilities(entry, includeReasoningEfforts, model, route))
    routes[route].push(item)
  }

  // Private ids outside the published catalog always belong on the OpenAI-shaped
  // route: they are the user's own deployment detail, and nothing can route
  // them by capability because nothing describes them.
  const known = new Set((Array.isArray(apiList) ? apiList : []).map((model) => model?.id))
  for (const raw of Array.isArray(extraIds) ? extraIds : []) {
    const id = String(raw ?? '').trim()
    if (id === '' || known.has(id)) continue
    known.add(id)
    routes.openai.push({ id, input: ['text'], ...maxContextWindow > 0 ? { contextWindow: maxContextWindow } : {} })
  }

  for (const route of ROUTE_ORDER) routes[route].sort((left, right) => left.id.localeCompare(right.id))

  // Why a channel can be empty is a fact about the upstream list, and it is the
  // question the reader actually has when a provider does not appear: "the
  // vendor serves nothing on this protocol" and "the vendor serves plenty, but
  // every one of them prefers another channel" look identical in a route that
  // was simply never created. Both numbers are stated, so the card can say
  // which one it is.
  const channels = {}
  for (const route of ROUTE_ORDER) {
    const endpoint = ROUTES[route].endpoint
    let advertised = 0
    for (const model of Array.isArray(apiList) ? apiList : []) {
      if (Array.isArray(model?.supportedEndpoints) && model.supportedEndpoints.includes(endpoint)) advertised += 1
    }
    channels[route] = { endpoint, advertised, assigned: routes[route].length }
  }

  if (unknownPlan > 0) {
    diagnostics.push(`subscription tier ${JSON.stringify(plan)} is not supported by this build; no models were published`)
  } else if (!Array.isArray(catalog) || catalog.length === 0) {
    diagnostics.push('capability catalog unavailable: reasoning and vision are unstated, and every model is treated as inside the selected tier')
  } else {
    if (unindexed > 0) diagnostics.push(`${unindexed} model(s) are not in the capability catalog: capabilities unstated and tier unchecked`)
    if (unknownTier > 0) diagnostics.push(`${unknownTier} model(s) name a subscription tier this build does not know, so they were left out of ${plan}`)
  }
  if (excluded > 0 && unknownPlan === 0) diagnostics.push(`${excluded} model(s) sit above the ${PLAN_TITLES[plan] ?? plan} tier and were left out`)

  return { routes, diagnostics, channels, economics }
}

/**
 * How many models each tier admits, from the capability catalog alone.
 *
 * The selectable tiers are cumulative, so the answer is one running sum rather
 * than independent counts: a model whose `minPlanName` is `Pro` is in Pro and
 * Max, and not in GOAT. Models at the catalog's Go floor are included by every
 * selectable tier.
 *
 * @param catalog - the parsed plan-page catalog.
 * @returns `{ goat, pro, max }`, or `undefined` for a catalog that carries
 *   no tier information at all — the counts would be fabricated, and a card
 *   showing `0` beside GOAT reads as "GOAT grants nothing" rather than "unknown".
 */
export function tierCounts(catalog) {
  const entries = Array.isArray(catalog) ? catalog : []
  if (entries.length === 0) return undefined
  // One API id is one model, however many catalog rows describe it (issue #5:
  // a dated snapshot and a "(latest)" alias share the live id). Counting rows
  // made `models` claim 2 where the live endpoint can only ever serve 1.
  //
  // Duplicate rows may disagree about the tier floor. Count conservatively:
  // attribute the id to the highest (most restrictive) floor named by any of
  // its rows, so no tier is credited with a model only a stale duplicate says
  // it grants. Rows without an id cannot be keyed this way and keep
  // contributing individually, as they did before.
  const byId = new Map()
  const anonymous = []
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue
    const min = typeof entry.minPlanName === 'string' ? entry.minPlanName : ''
    // A tier this build has never heard of (or a missing floor) is above
    // everything it knows, the same way `max` treats it — top tier only.
    const rank = KNOWN_MIN_PLANS.has(min) ? TIER_RANK[min] : 3
    const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : undefined
    if (id === undefined) anonymous.push(rank)
    else byId.set(id, Math.max(byId.get(id) ?? -1, rank))
  }
  const only = [0, 0, 0, 0]
  for (const rank of [...byId.values(), ...anonymous]) only[rank] += 1
  return {
    goat: only[0] + only[1],
    pro: only[0] + only[1] + only[2],
    max: only[0] + only[1] + only[2] + only[3],
  }
}

/**
 * Count what the catalog offers per tier, without needing the live list — what
 * the settings card shows when explaining what a tier would select.
 */
export function planCatalogSummary(catalog, plan) {
  return tierCounts(catalog)?.[plan] ?? 0
}

/**
 * How many models each tier grants right now, from both sources.
 *
 * Two different questions, which is why there are two numbers. `models` is what
 * the vendor's catalog entitles the tier to; `live` is how many of those the
 * models endpoint is actually serving today, because a model can be announced
 * on the plan page before it appears on the endpoint (and vice versa). A tier
 * whose live number is lower than its catalog number is not broken — it is a
 * tier whose newest models have not shipped yet.
 *
 * Both are `null` when the source that answers them has not been read. A zero
 * there would be a claim, and "0 models" beside a tier is a claim that is
 * usually false.
 *
 * @param request - `{ apiList, catalog }`, either possibly empty.
 * @returns one `{ plan, models, live, free }` row per tier, cheapest first.
 *   `free` counts the models the endpoint is serving that the vendor states are
 *   billed at $0 — the same "right now" basis as `live`, so the two numbers are
 *   read against each other rather than against the plan page.
 */
export function tierAvailability({ apiList, catalog } = {}) {
  const entries = Array.isArray(catalog) ? catalog : []
  const models = Array.isArray(apiList) ? apiList : []
  const counts = tierCounts(entries)
  const index = indexCatalog(entries)

  // The conservative tier floor for one unique API id. Mirrors tierCounts:
  // duplicate rows for one id contribute the highest requirement any of them
  // states. An entry with no `minPlanName` is "unindexed" and imposes no floor
  // (every tier, as withinPlan says); one naming a tier this build does not
  // know sits at the top (Max only).
  const floorById = new Map()
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue
    if (typeof entry.id !== 'string' || entry.id === '') continue
    const floor = entryTierFloor(entry)
    floorById.set(entry.id, Math.max(floorById.get(entry.id) ?? -1, floor))
  }

  const live = { goat: 0, pro: 0, max: 0 }
  const free = { goat: 0, pro: 0, max: 0 }
  const seen = new Set()

  for (const model of models) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string') continue
    // `parseModelListPayload` already de-duplicates, but a direct caller can
    // still hand in the same API id twice; one id is one served model.
    if (seen.has(model.id)) continue
    seen.add(model.id)
    const entry = matchCatalogEntry(index, model)
    if (entry === null) continue
    const floor = entry === undefined
      ? 0
      : Math.max(
          entryTierFloor(entry),
          typeof entry.id === 'string' && floorById.has(entry.id) ? floorById.get(entry.id) : 0,
        )
    const isFree = isFreeModel(entry)
    for (const plan of PLANS) {
      if (floor > PLAN_MAX_FLOOR[plan]) continue
      live[plan] += 1
      if (isFree) free[plan] += 1
    }
  }

  return PLANS.map((plan) => ({
    plan,
    models: counts === undefined ? null : counts[plan],
    live: models.length === 0 ? null : live[plan],
    free: models.length === 0 ? null : free[plan],
  }))
}
