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
 */
export function piAiSection(settings) {
  const descriptors = settings?.describe?.({ redactSecrets: true })
  if (!Array.isArray(descriptors)) return undefined
  return descriptors.find((descriptor) => String(descriptor?.ns) === LLM_PI_AI_NS)
    ?? descriptors.find((descriptor) => descriptor?.schema?.dict?.providers !== undefined)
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

/**
 * DSH 0.3 lets a composition layer declare a provider route as its own row
 * (`@deepseek-ai/dsh-llm-pi-ai/provider`). A row naming the same route key as
 * a generated dict entry wins over that entry. Generated writes then remain
 * visible in the dict while the effective route is the row's config, so surface
 * the collision instead of reporting a healthy route from stale dict data.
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
  const providerNs = String(piAiSection(settings)?.ns ?? '')
  const hits = []
  for (const descriptor of descriptors) {
    const ns = String(descriptor?.ns ?? '')
    if (ns === '' || ns === providerNs) continue
    const value = descriptor?.value
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const route = value.provider
    if (typeof route !== 'string' || !wanted.has(route)) continue
    const dict = descriptor?.schema?.dict
    // A provider row's schema declares `provider` plus profile fields; other
    // plugins may legitimately contain a `provider` value in their own config.
    const isProviderRow = dict?.provider !== undefined
      && (dict?.apiKeyEnv !== undefined || dict?.api !== undefined || dict?.baseURL !== undefined || dict?.models !== undefined)
    if (isProviderRow) hits.push(`${ns} -> ${route}`)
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
 * @param request - `{ settings, plan, keys }`. `keys` limits the sweep to a
 *   known set (the bridge's prune); absent, every generated key is examined.
 * @returns `{ plan, removed, kept, protected }`.
 */
export async function pruneGeneratedRoutes({ settings, plan, keys, protectedKeys: activeKeys = [], previousInventories }) {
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
      if (hasCustomRouteConfiguration(providers[key], parsed.slot, parsed.plan, {},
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
    if (field === 'compat') {
      const explicit = explicitCompat(value)
      // Schemastery materializes empty Chat-template switches onto every
      // parsed route, including Anthropic and Responses ones that have no
      // plugin-written compat at all. Normalize on both sides for every route.
      if (Object.keys(explicit).length === 0) return false
      const generatedCompat = route === 'openai' ? generated.compat : undefined
      // Historical generated blocks (for example the pre-0.8.3 two-field
      // version) are plugin-owned even though the current defaults have more
      // fields; refreshOps migrates them in place on the next sync.
      if (route === 'openai' && isGeneratedOpenAiCompat(explicit)) return false
      return stableJSON(explicit) !== stableJSON(generatedCompat ?? {})
    }
    if (isKnownGeneratedDefault(field, value)) return false
    if (['api', 'baseURL', 'apiKeyEnv'].includes(field)) {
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
  const profiles = []
  const skipped = []
  for (const route of ROUTE_ORDER) {
    const entries = routes?.[route] ?? []
    if (entries.length === 0) {
      skipped.push(route)
      continue
    }
    const key = providerKey(plan, route)
    const profile = buildRouteProfile({ key, route, entries, plan, cfg })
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
      if (protectedKeys.includes(key) || hasCustomRouteConfiguration(existing, route, plan, cfg, previousInventory)) {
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
