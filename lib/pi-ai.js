/**
 * Writing Command Code models into the `llm-pi-ai` settings section.
 *
 * This plugin owns no LLM adapter. It publishes *provider profiles* into the
 * first-party provider plugin's namespace, which means the streaming, tool
 * calling, reasoning and image handling come from the adapter the harness
 * already ships and tests, and the generated routes appear wherever a provider
 * route appears — the model selector and Settings → Models.
 *
 * The rules that shape every write below come from the `llm-pi-ai` profile
 * schema (`packages/llm/llm-pi-ai`):
 *
 *   - `providers` is a dict keyed by route, not a list.
 *   - `api`, `baseURL` and a full `models` list are what let a route exist that
 *     the installed catalog does not describe; without them nothing can be
 *     served.
 *   - `models` *replaces* the served catalog, and cannot be combined with
 *     `modelOverrides`.
 *   - `compat` fields are protocol-gated: `thinkingFormat` and
 *     `supportsReasoningEffort` exist only on `openai-completions`, so writing
 *     them onto the Anthropic route would be refused.
 *
 * Everything here is pure except `upsertProvider` and `syncPlan`, which take
 * the settings service as an argument so tests can drive a stub.
 */

import { DEFAULT_API_KEY_ENV, DEFAULT_BASE_URL, DEFAULT_CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, PLAN_TITLES, providerKey, routeBaseURL, routeProtocol, ROUTE_ORDER } from './catalog.js'
import { isGeneratedDisplayName, parseGeneratedKey, providerDisplayName } from './plans.js'
import { explicitCompat, normalizeModelForComparison, stableJSON } from './model-management.js'

/** The first-party provider plugin's settings namespace. */
export const LLM_PI_AI_NS = 'llm-pi-ai'

/**
 * The reasoning switches an OpenAI-compatible gateway needs. Command Code's
 * `/chat/completions` route speaks the OpenAI reasoning vocabulary, and the
 * harness otherwise refuses to send a thinking parameter at all.
 */
export const DEFAULT_OPENAI_COMPAT = {
  thinkingFormat: 'openai',
  supportsReasoningEffort: true,
  // Command Code's official pi provider pins these two for Chat Completions:
  // Qwen/GLM/Kimi upstreams reject the `developer` role, and several upstreams
  // reject `max_completion_tokens`. They are also safe defaults on DSH 0.3's
  // pi-ai 1.9, whose URL-based detection would otherwise choose
  // `max_completion_tokens` for this custom gateway.
  supportsDeveloperRole: false,
  maxTokensField: 'max_tokens',
}

/**
 * More patient bounded reconnect policy for Command Code routes on DSH builds
 * whose pi-ai profile supports `retryPolicy`. The gateway intermittently
 * refuses TCP/TLS connections to its edge or resets an accepted stream; DSH's
 * default normal policy already retries five times, but a short connection
 * outage can outlast that window. Eight retries with 0.75s -> 15s capped
 * exponential backoff and 20% jitter extend it without retrying forever. Only
 * transient transport/timeout/server/rate-limit codes and empty responses are
 * eligible; auth, quota, invalid configuration, malformed tool arguments and
 * caller aborts are never retried here. A deterministic invalid-tool-args
 * response would only repeat eight times at the user's expense.
 */
export const COMMAND_CODE_RETRY_POLICY = Object.freeze({
  mode: 'normal',
  maxRetries: 8,
  retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
  backoff: { initialDelayMs: 750, maxDelayMs: 15_000, jitterRatio: 0.2 },
})

/**
 * 0.10.15's generated policy. Keep it in the known-generated set so a repeat
 * sync recognizes it as ours and replaces it with the narrower current policy;
 * otherwise a former generated value becomes indistinguishable from a
 * hand-written override and would preserve the deterministic retries forever.
 */
const LEGACY_COMMAND_CODE_RETRY_POLICY = Object.freeze({
  mode: 'normal',
  maxRetries: 8,
  retryableCodes: ['EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
  backoff: { initialDelayMs: 750, maxDelayMs: 15_000, jitterRatio: 0.2 },
})

/**
 * Default-effort levels this config-only plugin writes onto a route. A route
 * default is only emitted when every published model on that route declares
 * the level, because DSH applies `profile.reasoning` to each request on the
 * route and rejects a level a model does not support.
 */
// `max` is an explicit wire value, not the legacy two-level fallback. DSH's
// pi-ai validates it only when the generated model map declares it; catalog
// generation opts in adaptive Claude and GPT-5.6/6 models that expose it.
export const REASONING_EFFORT_LEVELS = ['off', 'low', 'medium', 'high', 'max']

/** Stable failure codes the settings card renders as text. */
export const SYNC_CODES = {
  noSettings: 'settings-unavailable',
  noProvider: 'provider-plugin-missing',
  readOnly: 'settings-read-only',
  noKey: 'no-api-key',
  conflict: 'settings-conflict',
  overrides: 'target-has-model-overrides',
  rejected: 'settings-rejected',
  fetch: 'fetch-failed',
  nothing: 'nothing-to-write',
}

/** An expected sync failure carrying a code the card can explain. */
export class SyncError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SyncError'
    this.code = code
  }
}

/**
 * The provider plugin's settings section, under whatever id the profile gave
 * its row.
 *
 * Since dsh 0.1.7 a settings section *is* a plugin entry: `describe()` returns
 * one descriptor per composed row keyed by that row's id, and a write targets
 * the entry's own Config. So the route profiles live under the id of the row
 * that composes `llm-pi-ai` — `llm-pi-ai` in the shipped base bundle, but the
 * profile owns that id, so a rename is honoured rather than assumed. The
 * fallback identifies the section by the `providers` dict its schema carries.
 *
 * dsh 0.4 serializes that schema through Schemastery's `toJSON()`: a
 * `{ uid, refs }` graph where nested schemas (and `dict` members) are numeric
 * uids pointing into `refs`, not the direct `{ dict }` object dsh 0.3 returned.
 * Both shapes are read below.
 */

/**
 * Resolve the root schema node and a uid dereferencer for either descriptor
 * shape: a plain Schemastery-shaped object (dsh 0.3) or a `toJSON()` refs
 * graph (dsh 0.4).
 */
function schemaGraph(schema) {
  if (schema === null || typeof schema !== 'object') return undefined
  const refs = schema.refs
  if (refs !== null && typeof refs === 'object' && !Array.isArray(refs)) {
    const root = refs[schema.uid]
    if (root !== null && typeof root === 'object') {
      return { root, resolve: (value) => (typeof value === 'number' ? refs[value] : value) }
    }
  }
  return { root: schema, resolve: (value) => value }
}

/** One `dict` member of a schema node, following a toJSON uid when present. */
function schemaChild(graph, node, key) {
  const dict = node?.dict
  if (dict === null || typeof dict !== 'object' || Array.isArray(dict) || !Object.hasOwn(dict, key)) return undefined
  return graph.resolve(dict[key])
}

/** Whether a settings form schema is the adapter's `providers` dict section. */
function schemaDeclaresProviders(schema) {
  const graph = schemaGraph(schema)
  if (graph === undefined) return false
  if (graph.root.type !== undefined && graph.root.type !== 'object') return false
  const providers = schemaChild(graph, graph.root, 'providers')
  if (providers === null || typeof providers !== 'object') return false
  // A live form's providers node is the `z.dict(profile)` schema; the plain
  // historical test/fake shape used an untyped placeholder, which still counts.
  return providers.type === undefined || providers.type === 'dict'
}

/** Whether the running pi-ai provider-profile schema understands retryPolicy. */
function schemaSupportsRetryPolicy(settings) {
  const schema = piAiSection(settings)?.schema
  if (schema === null || typeof schema !== 'object') return false
  try {
    return JSON.stringify(schema).includes('"retryPolicy"')
  } catch {
    return false
  }
}

export function piAiSection(settings) {
  const descriptors = settings?.describe?.({ redactSecrets: true })
  if (!Array.isArray(descriptors)) return undefined
  return descriptors.find((descriptor) => String(descriptor?.ns) === LLM_PI_AI_NS)
    ?? descriptors.find((descriptor) => schemaDeclaresProviders(descriptor?.schema))
}

/** The current `llm-pi-ai` section value, or an empty section when unserved. */
export function readPiAiValue(settings) {
  return piAiSection(settings)?.value ?? {}
}

/**
 * The provider profile one tier's route should hold.
 *
 * `apiKeyEnv`, `baseURL` and `api` are the fields that let a route exist at
 * all; on a route that already carries them, {@link refreshOps} leaves the
 * user's values in place and only this profile's *shape* decides what a
 * not-yet-configured route starts from.
 *
 * @param request - `{ key, route, entries, plan, cfg }`. `cfg` carries the
 *   optional deployment overrides (`targetApiKeyEnv`, `targetBaseURL`,
 *   `targetCompat`).
 * @returns the profile as it would be written to a route that has none yet.
 */
export function buildRouteProfile({ key, route, entries, plan, cfg = {} }) {
  const protocol = routeProtocol(route)
  const configuredBase = typeof cfg.targetBaseURL === 'string' && cfg.targetBaseURL !== '' ? cfg.targetBaseURL : DEFAULT_BASE_URL
  const profile = {
    apiKeyEnv: typeof cfg.targetApiKeyEnv === 'string' && cfg.targetApiKeyEnv !== '' ? cfg.targetApiKeyEnv : DEFAULT_API_KEY_ENV,
    displayName: cfg.targetDisplayName ?? providerDisplayName(plan, route),
    api: protocol,
    // The Anthropic client appends `/v1/messages` itself, so this route takes
    // the API root rather than the versioned base the OpenAI-shaped routes want.
    baseURL: routeBaseURL(route, configuredBase),
    // DSH 0.3 / pi-ai 1.9 default an undeclared model to a 1,000,000-token
    // window and 128,000 output tokens. Command Code publishes neither output
    // limit nor a promise beyond its official 32K output / 131K fallback.
    defaultContextWindow: DEFAULT_CONTEXT_WINDOW,
    defaultMaxTokens: DEFAULT_MAX_TOKENS,
    defaultInput: ['text'],
    models: entries,
  }
  if (cfg.__retryPolicySupported === true && cfg.resilientModelRetries !== false) {
    profile.retryPolicy = COMMAND_CODE_RETRY_POLICY
  }
  const configuredReasoning = typeof cfg.defaultReasoningEffort === 'string'
    && REASONING_EFFORT_LEVELS.includes(cfg.defaultReasoningEffort)
    ? cfg.defaultReasoningEffort : undefined
  if (configuredReasoning !== undefined && entries.length > 0 && entries.every((entry) => {
    const levels = entry?.reasoningEfforts
    return levels !== false && levels !== null && typeof levels === 'object' && Object.hasOwn(levels, configuredReasoning)
  })) {
    profile.reasoning = configuredReasoning
  }
  if (route === 'openai') {
    // Only the completions protocol offers these switches; sending them on
    // another route is refused by the provider plugin's own validation.
    // Start from the official Command Code pi provider's required switches and
    // layer explicit deployment overrides over them. An override of one field
    // must not silently discard the max-token field or developer-role rule.
    const compat = { ...DEFAULT_OPENAI_COMPAT }
    const override = cfg.targetCompat
    if (override !== null && typeof override === 'object' && !Array.isArray(override)) {
      for (const [field, value] of Object.entries(override)) {
        if (value !== undefined && value !== null && value !== '') compat[field] = value
      }
    }
    profile.compat = compat
  } else {
    // YAML-only escape hatches for protocol-specific gateway quirks. Nothing
    // is written unless the deployment explicitly configured at least one
    // field; pi-ai 1.9 defaults then remain in charge.
    const override = route === 'responses' ? cfg.targetResponsesCompat : route === 'anthropic' ? cfg.targetAnthropicCompat : undefined
    if (override !== null && typeof override === 'object' && !Array.isArray(override)) {
      const compat = {}
      for (const [field, value] of Object.entries(override)) {
        if (value !== undefined && value !== null && value !== '') compat[field] = value
      }
      if (Object.keys(compat).length > 0) profile.compat = compat
    }
  }
  return profile
}

/**
 * Whether a stored openai-completions `compat` block is one this plugin
 * generated (current defaults or a historical schema-materialized variant),
 * rather than a hand-written override. Generated blocks may be upgraded in
 * place when the official pi provider or a DSH release requires new fields;
 * anything carrying a non-default value or an unknown key is user config and
 * is only filled in field by field.
 */
function isGeneratedOpenAiCompat(compat) {
  if (compat === null || typeof compat !== 'object' || Array.isArray(compat)) return false
  for (const [field, value] of Object.entries(compat)) {
    if (field === 'thinkingFormat') { if (value !== 'openai') return false; continue }
    if (field === 'supportsReasoningEffort') { if (value !== true) return false; continue }
    if (field === 'supportsDeveloperRole') { if (value !== false) return false; continue }
    if (field === 'maxTokensField') { if (value !== 'max_tokens') return false; continue }
    // Older DSH Schemastery forms materialized the offered-but-empty Chat
    // template switches onto every generated openai route.
    if (field === 'chatTemplateArgs' || field === 'chatTemplateKwargs') {
      if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 0) return false
      continue
    }
    return false
  }
  return true
}

/**
 * Framework/schema defaults that a generated route may carry without being a
 * user customization. DSH 0.3 writes the parsed form back, so these fields
 * appear in stored routes even though this plugin never chose them.
 */
const GENERATED_ROUTE_DEFAULTS = {
  defaultContextWindow: [131_072, 262_144, 1_000_000],
  defaultMaxTokens: [32_768, 128_000],
  defaultInput: [['text']],
  streamIdleTimeoutMs: [300_000],
  maxRequestImageBytes: [20_971_520],
  maxRequestImages: [50],
  imageOffloadCountQuantum: [10],
  requestImageBudgetCount: [20],
  requestImagePixelBudget: [4_194_304],
  requestImageMaxBytes: [1_048_576],
  retryPolicy: [COMMAND_CODE_RETRY_POLICY, LEGACY_COMMAND_CODE_RETRY_POLICY],
}

function isKnownGeneratedDefault(field, value) {
  const allowed = GENERATED_ROUTE_DEFAULTS[field]
  return Array.isArray(allowed) && allowed.some((candidate) => stableJSON(candidate) === stableJSON(value))
}

/** The ops that bring one existing route up to date without touching user choices. */
function refreshOps(key, profile, existing) {
  if (existing === undefined || existing === null || typeof existing !== 'object') {
    return [{ op: 'set', path: ['providers', key], value: profile }]
  }
  if (existing.api && existing.api !== profile.api) {
    throw new SyncError('protocol-conflict', `route "${key}" uses ${existing.api}, but its generated models need ${profile.api}; use a matching route or reset the route protocol before syncing`)
  }
  // `settings.describe()` hands back the section schemastery already *parsed*,
  // and schemastery materializes an absent dict as `{}` — so "no overrides"
  // arrives as an empty object, not as `undefined`. Reading the presence of
  // the key rather than its content made every re-sync of an existing route
  // refuse itself. Only a populated dict is a real conflict, because only a
  // populated one genuinely cannot coexist with a generated `models` list.
  const overrides = existing.modelOverrides
  if (overrides !== null && typeof overrides === 'object' && Object.keys(overrides).length > 0) {
    throw new SyncError(
      SYNC_CODES.overrides,
      `llm-pi-ai route "${key}" declares modelOverrides, which cannot be combined with a generated models list; remove it or point this plugin at a different target`,
    )
  }
  const ops = []
  for (const field of ['apiKeyEnv', 'baseURL', 'api']) {
    if (existing[field] === undefined || existing[field] === '') {
      ops.push({ op: 'set', path: ['providers', key, field], value: profile[field] })
    }
  }
  // A route this plugin wrote before it knew about the Anthropic client's own
  // `/v1` prefix carries a base that can never be served from — every Claude
  // request 404s while Settings → Models shows a healthy route. That value is
  // not a reader's choice to preserve, it is unsatisfiable, so a re-sync
  // removes exactly that segment and keeps the host the reader configured.
  // Every other hand-set base is still left alone.
  if (profile.api === 'anthropic-messages' && typeof existing.baseURL === 'string' && existing.baseURL.trim() !== '') {
    const servable = routeBaseURL('anthropic', existing.baseURL)
    if (servable !== existing.baseURL) {
      ops.push({ op: 'set', path: ['providers', key, 'baseURL'], value: servable })
    }
  }
  // The display name is the one field a re-sync has a reason to *replace*: it
  // is what the reader sees in Settings → Models, and the two routes of one
  // tier used to share it, which made them read as a duplicate provider. Only a
  // name this plugin generated is refreshed; one the reader typed is theirs.
  const currentName = existing.displayName
  if (currentName === undefined || currentName === ''
    || (isGeneratedDisplayName(currentName) && currentName !== profile.displayName)) {
    ops.push({ op: 'set', path: ['providers', key, 'displayName'], value: profile.displayName })
  }
  // Route-level default effort is a generated preference. Keep an unknown
  // hand-written level (for example "xhigh") protected, but refresh or remove
  // the levels this plugin can write when the configured default changes.
  const currentReasoning = existing.reasoning
  const reasoningIsGenerated = currentReasoning === undefined || currentReasoning === null || currentReasoning === ''
    || REASONING_EFFORT_LEVELS.includes(currentReasoning)
  if (reasoningIsGenerated) {
    if (profile.reasoning === undefined) {
      if (currentReasoning !== undefined && currentReasoning !== null && currentReasoning !== '') {
        ops.push({ op: 'unset', path: ['providers', key, 'reasoning'] })
      }
    } else if (currentReasoning !== profile.reasoning) {
      ops.push({ op: 'set', path: ['providers', key, 'reasoning'], value: profile.reasoning })
    }
  }
  // Route-level thinking/request defaults. An absent or framework-default
  // value is replaced with the conservative profile defaults; a non-default
  // value chosen by the reader is preserved.
  for (const field of ['defaultContextWindow', 'defaultMaxTokens']) {
    const current = existing[field]
    if (current === undefined || current === null || current === '' || isKnownGeneratedDefault(field, current)) {
      if (stableJSON(current) !== stableJSON(profile[field])) {
        ops.push({ op: 'set', path: ['providers', key, field], value: profile[field] })
      }
    }
  }
  const currentInput = existing.defaultInput
  if (currentInput === undefined || currentInput === null
    || (Array.isArray(currentInput) && currentInput.length === 0)
    || isKnownGeneratedDefault('defaultInput', currentInput)) {
    if (stableJSON(currentInput) !== stableJSON(profile.defaultInput)) {
      ops.push({ op: 'set', path: ['providers', key, 'defaultInput'], value: profile.defaultInput })
    }
  }
  // Retry policy is generated when the host supports it and the user leaves
  // patient retries enabled. Upgrade our previous value in place; preserve a
  // hand-written policy untouched. Opting out removes only our generated value.
  const currentRetry = existing.retryPolicy
  if (profile.retryPolicy !== undefined) {
    if ((currentRetry === undefined || currentRetry === null || currentRetry === ''
      || isKnownGeneratedDefault('retryPolicy', currentRetry))
      && stableJSON(currentRetry) !== stableJSON(profile.retryPolicy)) {
      ops.push({ op: 'set', path: ['providers', key, 'retryPolicy'], value: profile.retryPolicy })
    }
  } else if (isKnownGeneratedDefault('retryPolicy', currentRetry)) {
    ops.push({ op: 'unset', path: ['providers', key, 'retryPolicy'] })
  }
  // Compat: replace an absent/empty/generated block with current defaults,
  // migrate a generated block whose defaults changed, and merge new required
  // fields into a hand-written block without overwriting any explicit value.
  if (profile.compat !== undefined) {
    const compat = existing.compat
    const compatEmpty = compat === undefined || compat === null || compat === ''
      || (typeof compat === 'object' && !Array.isArray(compat) && Object.keys(compat).length === 0)
    if (compatEmpty) {
      ops.push({ op: 'set', path: ['providers', key, 'compat'], value: profile.compat })
    } else if (isGeneratedOpenAiCompat(compat)) {
      if (stableJSON(compat) !== stableJSON(profile.compat)) {
        ops.push({ op: 'set', path: ['providers', key, 'compat'], value: profile.compat })
      }
    } else if (compat !== null && typeof compat === 'object' && !Array.isArray(compat)) {
      const explicit = explicitCompat(compat)
      const merged = { ...profile.compat, ...explicit }
      if (stableJSON(merged) !== stableJSON(compat)) {
        ops.push({ op: 'set', path: ['providers', key, 'compat'], value: merged })
      }
    }
  }
  ops.push({ op: 'set', path: ['providers', key, 'models'], value: profile.models })
  return ops
}

/**
 * Write one op list into the provider plugin's section.
 *
 * Two attempts, because a concurrent write to any other namespace section
 * moves the revision and re-reading is enough to land on the next one. Shared
 * by the upsert and the prune below so the two cannot disagree about what a
 * conflict is or about which failure code it carries.
 *
 * @throws {SyncError} with the code the card explains.
 */
async function applyOps(settings, prepare, what) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const section = writableSection(settings)
    const { ops, result } = prepare(section.value ?? {})
    if (ops.length === 0) return result
    const revision = typeof section.revision === 'number' ? section.revision : undefined
    try {
      // The section's own id, which is the row the profile composed it under.
      await settings.mutate(String(section.ns), ops, revision)
      return result
    } catch (error) {
      const code = error?.code
      const message = error instanceof Error ? error.message : String(error)
      const conflict = code === 'SETTINGS_CONFLICT' || /conflict/i.test(message)
      if (conflict && attempt === 0) continue
      if (conflict) throw new SyncError(SYNC_CODES.conflict, `llm-pi-ai changed while writing: ${message}`)
      if (error instanceof SyncError) throw error
      throw new SyncError(SYNC_CODES.rejected, message)
    }
  }
  throw new SyncError(SYNC_CODES.conflict, `llm-pi-ai changed on every attempt while writing ${what}`)
}

/**
 * The section a write targets, or the coded failure explaining why there is none.
 *
 * @throws {SyncError} when the deployment serves no writable settings section.
 */
function writableSection(settings) {
  if (settings === undefined || settings === null) {
    throw new SyncError(SYNC_CODES.noSettings, 'the settings service is not available in this deployment')
  }
  const section = piAiSection(settings)
  if (section === undefined) {
    throw new SyncError(
      SYNC_CODES.noProvider,
      `the "${LLM_PI_AI_NS}" settings section is not served here, so there is nowhere to write a provider route; load @deepseek-ai/dsh-llm-pi-ai in this profile`,
    )
  }
  if (settings.writable === false) {
    throw new SyncError(SYNC_CODES.readOnly, 'this deployment mounts a read-only settings provider')
  }
  return section
}

/**
 * The sections whose config still names one of these route keys.
 *
 * A generated route is not only a provider row: the profile's own config can
 * point at it — the default-model row names a provider, and the subagent model
 * list names one per entry. Removing a route therefore can strand a reference,
 * and a reference to a provider that no longer exists is a model picker that
 * silently loses its default. Reading every other section and saying which ones
 * still name a key is what turns that into a sentence instead of a mystery.
 *
 * Only the plugin's own target section is skipped: it is the one that just
 * stopped naming them.
 *
 * @param request - `{ settings, keys }`.
 * @returns one `"<section id>: <keys>"` line per section that still refers to one.
 */
export function sectionsReferencing(settings, keys) {
  const wanted = (Array.isArray(keys) ? keys : []).filter((key) => typeof key === 'string' && key !== '')
  if (wanted.length === 0) return []
  const descriptors = settings?.describe?.({ redactSecrets: true })
  if (!Array.isArray(descriptors)) return []
  const providerNs = String(piAiSection(settings)?.ns ?? LLM_PI_AI_NS)
  const hits = []
  for (const descriptor of descriptors) {
    const ns = String(descriptor?.ns ?? '')
    if (ns === '' || ns === providerNs) continue
    let text
    try {
      text = JSON.stringify(descriptor?.value ?? {})
    } catch {
      continue
    }
    // Two shapes count as naming a route: the provider key as its own JSON
    // string (`"provider": "commandcode-goat-autosync"`, which is how the
    // default-model and subagent rows state it) and the route-qualified model id
    // (`"commandcode-goat-autosync/deepseek/…"`). The bare substring is
    // deliberately not used — it would also hit a different key that merely
    // starts the same way.
    const named = wanted.filter((key) => text.includes(JSON.stringify(key)) || text.includes(`"${key}/`))
    if (named.length > 0) hits.push(`${ns}: ${named.join(', ')}`)
  }
  return hits
}

/** Connection fields every pi-ai provider row exposes. */
const PROVIDER_ROW_CONNECTION_FIELDS = ['apiKeyEnv', 'api', 'baseURL', 'models']

const isPlainRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Whether one descriptor's schema is the flat pi-ai provider-row form
 * (`@deepseek-ai/dsh-llm-pi-ai/provider`), accepting both the plain dsh 0.3
 * schema and the dsh 0.4 `{ uid, refs }` toJSON graph.
 *
 * A row must declare either the legacy `provider` key plus at least one
 * profile field, or — once dsh 0.4's volatile-only form projection has removed
 * `provider` — every connection field of a profile. The adapter section
 * itself declares `providers` and is excluded.
 */
function isProviderRowSchema(schema) {
  const graph = schemaGraph(schema)
  if (graph === undefined) return false
  const root = graph.root
  if (root.type !== undefined && root.type !== 'object') return false
  if (schemaChild(graph, root, 'providers') !== undefined) return false
  const declared = PROVIDER_ROW_CONNECTION_FIELDS.filter((field) => schemaChild(graph, root, field) !== undefined)
  if (schemaChild(graph, root, 'provider') !== undefined) return declared.length > 0
  return declared.length === PROVIDER_ROW_CONNECTION_FIELDS.length
}

/**
 * The route key a provider-row descriptor states, when it still carries one.
 *
 * dsh 0.3 put `provider` in both the schema and the value. dsh 0.4's settings
 * form keeps only volatile fields, and `provider` is not volatile, so a
 * modern descriptor has no copy in `value`, `base`, `user` or the schema's
 * dict. A schema default/const for the field (or for the whole parsed value)
 * would still be honoured if a composition supplied one.
 */
function statedProviderKey(descriptor, schema) {
  for (const source of [descriptor?.value, descriptor?.base, descriptor?.user, descriptor]) {
    if (isPlainRecord(source) && typeof source.provider === 'string' && source.provider !== '') return source.provider
  }
  const graph = schemaGraph(schema)
  if (graph === undefined) return undefined
  const rootDefault = graph.root?.meta?.default
  if (isPlainRecord(rootDefault) && typeof rootDefault.provider === 'string' && rootDefault.provider !== '') {
    return rootDefault.provider
  }
  const providerNode = schemaChild(graph, graph.root, 'provider')
  if (isPlainRecord(providerNode)) {
    if (typeof providerNode.meta?.default === 'string' && providerNode.meta.default !== '') return providerNode.meta.default
    if (typeof providerNode.value === 'string' && providerNode.value !== '') return providerNode.value
  }
  return typeof providerNode === 'string' && providerNode !== '' ? providerNode : undefined
}

/** A comparable signature of a route's model list: ids and effective fields. */
function modelsSignature(models) {
  if (!Array.isArray(models) || models.length === 0) return undefined
  return stableJSON(models.map(normalizeModelForComparison)
    .sort((left, right) => String(left?.id ?? '').localeCompare(String(right?.id ?? ''))))
}

/**
 * Best-effort identity for a dsh 0.4 provider row that shadows a generated
 * route. Its route key is gone from the public descriptor, so the projected
 * profile is all that remains: a row copied from/described by the generated
 * profile keeps the same models and at least one more route identity field
 * (protocol, normalized endpoint, or generated display name). Rows whose
 * profile was heavily customized cannot be tied back to a key this way; that
 * is reported as a remaining dsh 0.4 limitation, not guessed further.
 */
function matchesGeneratedProfile(rowValue, generatedValue, route) {
  if (!isPlainRecord(rowValue) || !isPlainRecord(generatedValue)) return false
  const rowModels = modelsSignature(rowValue.models)
  if (rowModels === undefined || rowModels !== modelsSignature(generatedValue.models)) return false
  if (rowValue.api !== undefined && rowValue.api === generatedValue.api) return true
  if (typeof rowValue.baseURL === 'string' && rowValue.baseURL !== ''
    && routeBaseURL(route, rowValue.baseURL) === routeBaseURL(route, generatedValue.baseURL)) return true
  return typeof rowValue.displayName === 'string' && rowValue.displayName !== ''
    && rowValue.displayName === generatedValue.displayName
}

/**
 * DSH 0.3 lets a composition layer declare a provider route as its own row
 * (`@deepseek-ai/dsh-llm-pi-ai/provider`). A row naming the same route key as
 * a generated dict entry wins over that entry. Generated writes then remain
 * visible in the dict while the effective route is the row's config, so surface
 * the collision instead of reporting a healthy route from stale dict data.
 *
 * dsh 0.4 projects settings forms down to volatile fields, which drops the
 * row's `provider` key before `describe()` returns it. When that key is
 * present it is used directly. When it is absent, a row whose projected
 * profile still mirrors a generated dict entry is attributed to that entry's
 * key ({@link matchesGeneratedProfile}); a row customized beyond recognition
 * remains undetectable from the public descriptor. Closing that gap needs the
 * host to expose the row's route key (or a row↔provider query).
 *
 * @param settings - Host settings service.
 * @param keys - generated route keys of interest.
 * @returns `"<row id> -> <route key>"` for each shadowing provider row.
 */
export function providerRowCollisions(settings, keys) {
  const wanted = new Set((Array.isArray(keys) ? keys : []).filter((key) => typeof key === 'string' && key !== ''))
  if (wanted.size === 0) return []
  const descriptors = settings?.describe?.({ redactSecrets: true })
  if (!Array.isArray(descriptors)) return []
  const provider = piAiSection(settings)
  const providerNs = String(provider?.ns ?? '')
  const generatedProviders = isPlainRecord(provider?.value?.providers) ? provider.value.providers : undefined
  const hits = []
  for (const descriptor of descriptors) {
    const ns = String(descriptor?.ns ?? '')
    if (ns === '' || ns === providerNs) continue
    const value = descriptor?.value
    if (!isPlainRecord(value)) continue
    const schema = descriptor?.schema
    if (!isProviderRowSchema(schema)) continue
    const route = statedProviderKey(descriptor, schema)
    if (route !== undefined) {
      if (wanted.has(route)) hits.push(`${ns} -> ${route}`)
      continue
    }
    // dsh 0.4 dropped `provider`. Infer only from a profile that still mirrors
    // one of the generated dict entries the caller asked about.
    if (generatedProviders === undefined) continue
    for (const key of wanted) {
      const generatedValue = generatedProviders[key]
      if (generatedValue === undefined) continue
      const parsed = parseGeneratedKey(key)
      if (parsed === undefined) continue
      if (matchesGeneratedProfile(value, generatedValue, parsed.slot)) {
        hits.push(`${ns} -> ${key}`)
        break
      }
    }
  }
  return hits
}

/**
 * Create or refresh one route.
 *
 * @param request - `{ settings, key, profile }`.
 * @returns `{ key, count, created }`.
 * @throws {SyncError} when settings cannot be written or the write is refused.
 */
export async function upsertProvider({ settings, key, profile }) {
  return applyOps(settings, (current) => {
    const existing = current?.providers?.[key]
    return {
      ops: refreshOps(key, profile, existing),
      result: { key, count: profile.models.length, created: existing === undefined },
    }
  }, `"${key}"`)
}

/**
 * Delete the generated routes that belong to a tier other than this one.
 *
 * Every tier writes its own set of provider keys, which is what keeps a switch
 * from overwriting anything — and also what leaves the previous tier's routes
 * behind forever. Those are the ghost providers this exists to remove: after a
 * move from Pro to GOAT the account no longer has Pro, so a `Command | pro` row
 * in Settings → Models is a provider that can only fail, listed beside the one
 * that works, under a nearly identical name.
 *
 * The match is deliberately narrow. Only keys this plugin generates are
 * considered at all ({@link parseGeneratedKey}). Routes with customized
 * configuration or models are left alone and reported instead.
 *
 * @param request - `{ settings, plan, keys, protectedKeys, previousInventories,
 *   cfg }`. `keys` limits the sweep to a known set (the bridge's prune);
 *   absent, every generated key is examined. `cfg` is the same deployment
 *   target object `syncPlan` receives (`targetApiKeyEnv`, `targetBaseURL`,
 *   `targetCompat`, `targetAnthropicCompat`, `targetResponsesCompat`,
 *   `targetDisplayName`), so a route generated with those overrides is
 *   compared against the profile it was actually generated from. Omitted, the
 *   defaults (`{ }`) remain the baseline, as before.
 * @returns `{ plan, removed, kept, protected }`.
 */
export async function pruneGeneratedRoutes({ settings, plan, keys, protectedKeys: activeKeys = [], previousInventories, cfg = {} }) {
  const effectiveCfg = { ...cfg, __retryPolicySupported: schemaSupportsRetryPolicy(settings) }
  return applyOps(settings, (current) => {
    const providers = current?.providers ?? {}
    const scope = Array.isArray(keys) ? new Set(keys) : undefined

    const removed = []
    const kept = []
    const protectedKeys = []
    for (const key of Object.keys(providers)) {
      const parsed = parseGeneratedKey(key)
      if (parsed === undefined) continue
      if (scope !== undefined && !scope.has(key)) continue
      if (activeKeys.includes(key)) { protectedKeys.push(key); continue }
      if (parsed.plan === plan) {
        kept.push(key)
        continue
      }
      if (hasCustomRouteConfiguration(providers[key], parsed.slot, parsed.plan, effectiveCfg,
        previousInventories === undefined ? undefined : previousInventories[parsed.plan] ?? {})) {
        protectedKeys.push(key)
        continue
      }
      removed.push(key)
    }

    // One mutate for the whole sweep: a partial prune would leave the section in
    // a state nobody asked for, and the settings service applies an op list
    // atomically.
    return {
      ops: removed.map((key) => ({ op: 'unset', path: ['providers', key] })),
      result: { plan, removed, kept, protected: protectedKeys },
    }
  }, 'generated routes')
}

/** Whether removing a generated route could erase hand-edited configuration. */
export function hasCustomRouteConfiguration(existing, route, plan, cfg = {}, previousInventory) {
  if (!existing || typeof existing !== 'object') return true
  const generated = buildRouteProfile({ key: providerKey(plan, route), route, entries: [], plan, cfg })
  const nonempty = (value) => value !== undefined && value !== null && value !== ''
    && (typeof value !== 'object' || Object.keys(value).length > 0)
  const customFields = Object.entries(existing).some(([field, value]) => {
    if (!nonempty(value) || field === 'models') return false
    if (field === 'displayName') return !isGeneratedDisplayName(value)
    if (field === 'reasoning') return !REASONING_EFFORT_LEVELS.includes(value)
    if (field === 'compat') {
      const explicit = explicitCompat(value)
      // Schemastery materializes empty Chat-template switches onto every
      // parsed route, including Anthropic and Responses ones that have no
      // plugin-written compat at all. Normalize on both sides for every route.
      if (Object.keys(explicit).length === 0) return false
      // `targetAnthropicCompat` / `targetResponsesCompat` are generated compat
      // blocks too: a route written from them carries exactly this value, so
      // compare against the configured baseline on every protocol, not only
      // openai-completions.
      const generatedCompat = generated.compat
      // Historical generated blocks (for example the pre-0.8.3 two-field
      // version) are plugin-owned even though the current defaults have more
      // fields; refreshOps migrates them in place on the next sync.
      if (route === 'openai' && isGeneratedOpenAiCompat(explicit)) return false
      return stableJSON(explicit) !== stableJSON(generatedCompat ?? {})
    }
    if (isKnownGeneratedDefault(field, value)) return false
    if (['api', 'baseURL', 'apiKeyEnv'].includes(field)) {
      // Releases before 0.8.4 wrote the versioned chat base onto the Anthropic
      // route too; the Anthropic SDK then appended `/v1/messages` a second
      // time. That value normalizes through routeBaseURL to exactly the
      // plugin's own generated base, so it is plugin-owned history, not a
      // reader's custom endpoint. A custom base still differs after the same
      // normalization and stays protected.
      if (field === 'baseURL' && route === 'anthropic'
        && routeBaseURL(route, value) === generated.baseURL) return false
      return stableJSON(value) !== stableJSON(generated[field])
    }
    return true
  })
  // Missing model baselines must not be interpreted as proof of ownership.
  const customModels = previousInventory !== undefined && Array.isArray(existing.models) && existing.models.length > 0
    && (!Array.isArray(previousInventory?.[route])
      || stableJSON(existing.models.map(normalizeModelForComparison))
        !== stableJSON(previousInventory[route].map(normalizeModelForComparison)))
  return customFields || customModels
}

/**
 * Write one tier's whole route set.
 *
 * Only routes that received models are written. A tier that holds no Claude
 * model therefore creates no Anthropic route at all, rather than an empty
 * route the provider plugin would refuse.
 *
 * @param request - `{ settings, plan, routes, cfg }`.
 * @returns `{ plan, routes: [{key, route, count, created}], skipped: [route] }`.
 */
export async function syncPlan({ settings, plan, routes, cfg = {}, allowEmpty = false, protectedKeys = [], previousInventory, expectedProviders, staleCode = SYNC_CODES.conflict }) {
  const effectiveCfg = { ...cfg, __retryPolicySupported: schemaSupportsRetryPolicy(settings) }
  const profiles = []
  const skipped = []
  for (const route of ROUTE_ORDER) {
    const entries = routes?.[route] ?? []
    if (entries.length === 0) {
      skipped.push(route)
      continue
    }
    const key = providerKey(plan, route)
    const profile = buildRouteProfile({ key, route, entries, plan, cfg: effectiveCfg })
    profiles.push({ key, profile, route })
  }
  if (profiles.length === 0 && !allowEmpty) {
    throw new SyncError(SYNC_CODES.nothing, `the ${PLAN_TITLES[plan] ?? plan} tier selected no models; check the subscription tier and the source URL`)
  }
  // Validate every channel before committing any of them. A later channel's
  // overrides or schema rejection must not leave the tier partially updated.
  return applyOps(settings, (current) => {
    // Recheck on every optimistic-write attempt. In particular, a retry after a
    // conflict must not apply models calculated from a now-obsolete snapshot.
    if (expectedProviders !== undefined && stableJSON(current.providers ?? {}) !== stableJSON(expectedProviders)) {
      throw new SyncError(staleCode, 'providers changed during sync; review a new preview before applying')
    }
    const ops = []
    const removed = []
    const protectedRoutes = []
    for (const route of skipped) {
      const key = providerKey(plan, route)
      const existing = current.providers?.[key]
      if (existing === undefined) continue
      if (protectedKeys.includes(key) || hasCustomRouteConfiguration(existing, route, plan, effectiveCfg, previousInventory)) {
        protectedRoutes.push(key)
      } else {
        ops.push({ op: 'unset', path: ['providers', key] })
        removed.push(key)
      }
    }
    const written = profiles.map(({ key, profile, route }) => {
      const existing = current?.providers?.[key]
      ops.push(...refreshOps(key, profile, existing))
      return { key, route, count: profile.models.length, created: existing === undefined }
    })
    return { ops, result: { plan, routes: written, skipped, removed, protected: protectedRoutes } }
  }, `the ${plan} tier`)
}
