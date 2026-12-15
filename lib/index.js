/**
 * dsh-commandcode-goat — host half.
 *
 * Publishes a Command Code subscription (GOAT / Pro / Max) into DeepSeek
 * Harness as first-class provider routes, and adds the account surface the
 * gateway's own CLI has: usage, credit windows, and web search.
 *
 * ## Why this plugin owns no adapter
 *
 * It writes provider *profiles* into the first-party `llm-pi-ai` settings
 * section instead of implementing `LlmAdapter`. The harness then serves those
 * routes with the adapter it already ships, which is where streaming, tool
 * calling, reasoning dispatch, image handling and replay are implemented and
 * tested. An out-of-tree adapter would have to re-derive all of it from the
 * chunk protocol and stay correct across releases; a profile only has to state
 * facts — which endpoint, which protocol, which models, which capabilities.
 *
 * The trade is that the routes a profile creates are the provider plugin's,
 * not this plugin's, so what a sync writes is a user-visible section the user
 * can read and edit in Settings → Models. Syncing is therefore idempotent and
 * deliberately conservative — it refreshes `models` and never overwrites an
 * `apiKeyEnv`, `baseURL`, `compat` or `displayName` a route already carries —
 * but it is not hidden behind a button. `autoSync` is on by default, because a
 * plugin whose whole job is to make a subscription selectable otherwise looks
 * like it installed nothing at all: no provider row appears in
 * Settings → Models, so there is nowhere to put the key, and the plugin reads
 * as broken rather than as pending.
 *
 * The first tick is delayed rather than immediate: it writes into another
 * plugin's section, and doing that during startup races the provider plugin's
 * own registration. A few seconds of waiting costs nothing and removes the
 * race.
 *
 * ## What the two upstream sources are for
 *
 * `GET /provider/v1/models` is the live list and the routing truth — it states
 * which endpoints each model answers on. The GOAT plan page carries the
 * capability catalog the list omits: thinking, vision, and which subscription
 * tier each model starts at. Joining them is what lets one sync produce routes
 * that are both complete and correctly scoped to the user's tier.
 */

import Schema from '@deepseek-ai/schemastery'
import { readFileSync } from 'node:fs'

import {
  DEFAULT_ALPHA_BASE_URL,
  DEFAULT_API_KEY_ENV,
  DEFAULT_BASE_URL,
  DEFAULT_CATALOG_URL,
  DEFAULT_SOURCE_URL,
  PLANS,
  ROUTE_ORDER,
  buildEntries,
  fetchCatalog,
  fetchModelList,
  providerKey,
  tierAvailability,
} from './catalog.js'
import { SyncError, SYNC_CODES, hasCustomRouteConfiguration, providerRowCollisions, pruneGeneratedRoutes, readPiAiValue, sectionsReferencing, syncPlan } from './pi-ai.js'
import { probeRoutes } from './probe.js'
import { catalogPageCandidates, parseGeneratedKey } from './plans.js'
import { createUsageReportReader, describeUsage } from './usage.js'
import { reportDollar } from './dollar-equivalents.js'
import { makeSearchProvider, makeSelectionController, SEARCH_PROVIDER_ID } from './search.js'
import { makeBridgeRoutes } from './bridge.js'
import { providerLifecycle } from './provider-lifecycle.js'
import { profileState } from './profile-state.js'
import { applyModelPreferences, diffModels, inventoryFromProviders, preserveModelOverrides, validateModelPreferences, REASONING_PRESETS } from './model-management.js'
import { DEFAULT_ALERT_THRESHOLDS, evaluateAlerts, modelChangeEvents, appendNotifications, validateAlertThresholds } from './account-notifications.js'
import { exportConfiguration, previewConfigurationImport, configurationSignature, validatePortableConfiguration } from './configuration-transfer.js'
import { abortable } from './cancellation.js'
import { diagnoseModel, routeForProtocol, DIAGNOSTIC_MODES } from './diagnostics.js'
import { DEFAULT_CONTEXT_GUARD_RATIO, installContextGuard, installOverflowRecovery, routeKeySet } from './recovery.js'

/** Cordis plugin name. */
export const name = 'dsh-commandcode-goat'

/**
 * This build's version, read from the installed manifest.
 *
 * Reported through the settings bridge so the card can print it. Without it,
 * "which build is actually loaded" is unanswerable from the UI — and since a
 * `github:` install pins a commit in the lockfile, an update that was never
 * applied looks exactly like a fix that did not work.
 */
export const PLUGIN_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
})()

/**
 * The row id this bundle's patch declares, for a context that cannot name it.
 *
 * This is the pairing key: the host half serves the settings section and the
 * browser half registers its card under it. Since dsh 0.1.7 a settings section
 * *is* a plugin entry, so the key is that entry's **row id** — `commandcode-goat`,
 * exactly as `cordis.patch.yml` declares it — and not this package's name, which
 * is a different string used for a different purpose (the client module id, and
 * the `plugins.bundle.config` address).
 *
 * It is only a fallback because the profile owns the row: the mount reads the
 * real id off the fiber, reports it through the bridge, and the card rebinds to
 * whatever the host says. This constant is what a context with no fiber — a
 * programmatic mount, a test — binds to.
 */
export const SETTINGS_NS = 'commandcode-goat'

/**
 * Cordis 4 exposes the root context only through `Context.root`, a symbol
 * (`Symbol.for('cordis.root')`); the old `ctx.root` property now throws.
 * Spelled by its registered symbol so this pure-JavaScript plugin needs no
 * runtime import of `@deepseek-ai/cordis`.
 */
const CORDIS_ROOT = Symbol.for('cordis.root')

/**
 * Nothing is hard-injected. Every seam this plugin uses — settings, web,
 * webServer, tools, credentials — is attached through an optional `ctx.inject`
 * so the row also loads in a headless or SDK profile where most of them are
 * absent, and simply does less there.
 */
export const inject = []

/** Ceiling on one sync's network work: two fetches and one settings write. */
export const SYNC_TIMEOUT_MS = 45_000

/** Default auto-sync cadence. A catalog this size does not move hourly. */
export const DEFAULT_AUTO_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000

/** Floor on the auto-sync cadence, so a mis-typed 0 cannot become a hot loop. */
export const MIN_AUTO_SYNC_INTERVAL_MS = 60_000
/** Larger native timer delays overflow to a one-millisecond wait in Node. */
export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1

/**
 * The configuration fields one sync run actually reads.
 *
 * A sync publishes routes from exactly these: the tier, the two sources, the
 * ids and capabilities it merges in, the window cap, and the targeting the
 * route profiles carry (plus the sweep's own switch). Everything else a card
 * can change — the search switch, the usage tool, the guard ratio — has no
 * bearing on what gets written, and a reader who toggles one of them while
 * discovery is in flight must not turn a valid run into `config-changed`.
 */
export const SYNC_CONFIG_KEYS = [
  'plan',
  'sourceURL',
  'catalogURL',
  'extraIds',
  'includeReasoningEfforts',
  'maxContextWindow',
  'targetApiKeyEnv',
  'targetBaseURL',
  'targetCompat',
  'pruneOtherPlans',
  'modelPreferences',
  'onlyFavorites',
]

/**
 * A comparable snapshot of the fields above.
 *
 * @param cfg - normalized plugin config.
 * @returns a stable string that changes only when a sync-relevant field does.
 */
export function syncConfigSignature(cfg) {
  return JSON.stringify(SYNC_CONFIG_KEYS.map((key) => cfg?.[key] ?? null))
}

/**
 * Ceiling on the catalog read a status call may wait for.
 *
 * Short on purpose: a card is being drawn, and a reader would rather see "not
 * known yet" beside a tier than a spinner in front of a page that is not
 * loading quickly. The sync that follows has its own, longer budget.
 */
export const CATALOG_WARMUP_TIMEOUT_MS = 8_000

/**
 * How long the first automatic sync waits after the plugin mounts.
 *
 * It writes into another plugin's settings section, so it has to let the rest
 * of the tree finish composing first — including the provider plugin whose
 * routes are being written. Long enough for that, short enough that a user who
 * restarts and immediately opens Settings → Models finds the provider row
 * already there.
 */
export const FIRST_SYNC_DELAY_MS = 15_000

/**
 * Read the capability catalog, following the selected tier's own page.
 *
 * The catalog is published on the Go, GOAT and Pro pages and is identical on
 * all three; the Max page carries a different payload with no catalog array in
 * it. So the default source is read as "whichever page states this tier's
 * catalog", with the page that always answers as the fallback — a Max user then
 * gets the same enriched sync as everyone else instead of a silent downgrade.
 * A source URL the user typed is used verbatim: following a tier is this
 * plugin's default behaviour, not something to impose on an explicit choice.
 *
 * @returns `{ entries, source, fallbackFrom }`; throws only when every
 *   candidate failed, so the caller can report the catalog as unavailable.
 */
export async function readCatalog({ catalogURL, plan, signal, cache }) {
  const candidates = catalogURL === DEFAULT_CATALOG_URL ? catalogPageCandidates(plan) : [catalogURL]
  const failures = []
  for (const url of candidates) {
    signal?.throwIfAborted()
    try {
      const entries = await fetchCatalog(url, signal, cache)
      const first = candidates[0]
      return { entries, source: url, fallbackFrom: url === first ? undefined : first }
    } catch (error) {
      signal?.throwIfAborted()
      failures.push(`${url}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new Error(failures.join('; '))
}

const configSchema = Schema.object({
  sourceURL: Schema.string()
    .default(DEFAULT_SOURCE_URL)
    .description('Live model list. Answers with { data: [...] }.'),
  catalogURL: Schema.string()
    .default(DEFAULT_CATALOG_URL)
    .description('Official plan page carrying the per-model capability catalog; a failure here degrades the sync instead of failing it.'),
  plan: Schema.union(PLANS)
    .default('goat')
    .description('Subscription tier to generate providers for. Tiers are cumulative: pro includes goat, max includes both.'),
  targetApiKeyEnv: Schema.string()
    .default('')
    .description(`Credential reference the generated routes resolve their key through. Empty means ${DEFAULT_API_KEY_ENV}.`),
  targetBaseURL: Schema.string()
    .default('')
    .description(`Chat base URL written onto a route that has none. Empty means ${DEFAULT_BASE_URL}.`),
  targetCompat: Schema.object({
    thinkingFormat: Schema.string(),
    supportsReasoningEffort: Schema.boolean(),
    supportsDeveloperRole: Schema.boolean(),
    maxTokensField: Schema.union(['max_tokens', 'max_completion_tokens']),
    requiresToolsWithToolHistory: Schema.boolean(),
  })
    .description('Field overrides for the OpenAI-compatible route\'s compat block. Unset fields keep the official Command Code defaults: openai thinking format, reasoning_effort enabled, system role instead of developer, and max_tokens instead of max_completion_tokens.'),
  targetResponsesCompat: Schema.object({
    supportsDeveloperRole: Schema.boolean(),
    supportsMaxOutputTokens: Schema.boolean(),
    supportsStrictMode: Schema.boolean(),
    promptCacheKeyMode: Schema.union(['auto', 'enabled', 'disabled']),
    supportsLongCacheRetention: Schema.boolean(),
  })
    .description('Optional YAML-only compat overrides for the GPT/Responses route. Empty keeps pi-ai 1.9 defaults; only set fields after verifying them against your gateway.'),
  targetAnthropicCompat: Schema.object({
    supportsEagerToolInputStreaming: Schema.boolean(),
    supportsLongCacheRetention: Schema.boolean(),
    supportsCacheControlOnTools: Schema.boolean(),
    supportsTemperature: Schema.boolean(),
    forceAdaptiveThinking: Schema.boolean(),
    allowEmptySignature: Schema.boolean(),
    supportsStrictTools: Schema.boolean(),
    supportsMessageThreads: Schema.boolean(),
    supportsMidConvoSystemMessages: Schema.boolean(),
    supportsMidConvoToolChanges: Schema.boolean(),
  })
    .description('Optional YAML-only compat overrides for the Claude/Anthropic route. Empty keeps pi-ai 1.9 defaults (message threads and mid-conversation updates stay off for this custom gateway).'),
  extraIds: Schema.array(Schema.string())
    .default([])
    .description('Private model ids to publish alongside the catalog, on the OpenAI-shaped route.'),
  includeReasoningEfforts: Schema.boolean()
    .default(false)
    .description('Declare an identity effort map on models the catalog marks as reasoning. Off by default: the catalog names no wire values.'),
  maxContextWindow: Schema.number()
    .step(1).min(0)
    .default(0)
    .description('Escape hatch, not a fix: cap the context window written onto every generated model, in tokens. 0 keeps whatever the vendor states, which is what a route should publish. Lowering it makes DSH summarise earlier — and permanently — instead of letting the session use the window the subscription sells, so reach for it only if the gateway refuses even reduced requests.'),
  recoverUpstreamOverflow: Schema.boolean()
    .default(true)
    .description('When Command Code refuses or drops a request the harness cannot classify as an overflow (the "path expansion / 512 candidates" 400, or a stream that ends or closes early while the session is already past the guard), prune oversized tool results and retry the request; on a second refusal, compact one region first. Keeps the vendor\'s own context window instead of capping it.'),
  contextGuardRatio: Schema.number()
    .min(0).max(1)
    .default(DEFAULT_CONTEXT_GUARD_RATIO)
    .description(`Share of a route's own context window at which this plugin reduces the session before the next request goes out, through the harness' own tool-result pruner (no upstream call). DSH's own compaction line sits at min(0.8 × window, window − output reservation − 65536) — for a 1,000,000-token model that is 800,000 tokens, exactly where Command Code's gateway stops completing requests, so a session can be refused on the request that would have crossed it. The default ${DEFAULT_CONTEXT_GUARD_RATIO} fires earlier and leaves that margin; on a window small enough that the harness' own line is already earlier, the guard steps aside instead of second-guessing it, and 0 disables it everywhere. Only tool results are rewritten: summarization stays the harness' own decision at the harness' own threshold.`),
  autoSync: Schema.boolean()
    .default(true)
    .description('Create the generated routes on first load and refresh them on the configured interval, so the provider row appears in Settings → Models without anyone having to find a button. On by default; set it false to make every write an explicit action.'),
  pruneOtherPlans: Schema.boolean()
    .default(true)
    .description('After a sync, delete the routes this plugin generated for any other tier, so a switch leaves no provider behind that the account can no longer use. Only keys this plugin generates are touched, and a route carrying modelOverrides is reported instead of deleted.'),
  autoSyncIntervalMs: Schema.number()
    .default(DEFAULT_AUTO_SYNC_INTERVAL_MS)
    .description('Auto-sync cadence in milliseconds; at least one minute.'),
  webSearch: Schema.boolean()
    .default(false)
    .description('Back the model-facing web_search tool with this account, so no separate search credential is needed.'),
  usageBaseURL: Schema.string()
    .default(DEFAULT_ALPHA_BASE_URL)
    .description('API root for the /alpha/* usage and search endpoints, distinct from the chat base.'),
  enableUsageTool: Schema.boolean()
    .default(true)
    .description('Register the commandcode_usage tool so a model can read the account itself.'),
  enableBridge: Schema.boolean()
    .default(true)
    .description('Serve the endpoints the settings card calls. On DSH 0.3 these routes require authentication and are admitted by the host WebServer/Connection trust fence, so a deployment reached by name works once that name is declared with dsh web --trusted-host.'),
  modelPreferences: Schema.dict(Schema.object({
    favorite: Schema.boolean(), hidden: Schema.boolean(),
    reasoningPreset: Schema.union(REASONING_PRESETS),
    reasoningEfforts: Schema.union([Schema.const(false), Schema.dict(Schema.union([Schema.string(), Schema.const(null)]))]),
    contextWindow: Schema.number().step(1).min(1), maxTokens: Schema.number().step(1).min(1),
  })).default({}).description('Favorite, hide and configure individual models.'),
  onlyFavorites: Schema.boolean().default(false).description('Publish only favorite models.'),
  modelChangeNotifications: Schema.boolean().default(true).description('Record model additions, removals and capability changes.'),
  alertThresholds: Schema.object({
    enabled: Schema.boolean().default(false),
    fiveHourPercent: Schema.number().min(1).max(100).default(80),
    weeklyPercent: Schema.number().min(1).max(100).default(80),
    balanceBelow: Schema.number().min(0).default(5),
  }).description('Optional account quota alerts, deduplicated until recovery or window reset.'),
})

/**
 * Every field of this plugin is a user preference, so every field is
 * `volatile()`.
 *
 * Since dsh 0.1.7 that marker is what makes a Config field configurable at all:
 * it decides which fields `settings.describe()` projects into a form, which
 * field paths a settings write accepts, and — because a volatile value is
 * handed to the plugin as a live reference rather than a copy — how a running
 * instance learns that the user changed something without being remounted.
 * Marking is per field, and a volatile field may not sit inside another one,
 * which the flat shape here satisfies. `volatile()` returns a marked copy
 * rather than mutating, so each field is replaced by its marked form.
 *
 * The method arrived in schemastery 3.18.4. A deployment resolves this plugin's
 * own dependency range, not the harness's copy, so an older schemastery can
 * reach here — and it must not take the entry down at import time, where
 * "failed to import" names no cause and hides that everything else still works.
 */
export const fieldVolatility = (() => {
  for (const [key, field] of Object.entries(configSchema.dict ?? {})) {
    if (typeof field?.volatile !== 'function') return 'unsupported'
    configSchema.dict[key] = field.volatile()
  }
  return 'configured'
})()

export const Config = configSchema

/**
 * Resolve a config snapshot into the plain shape the rest of the module reads.
 *
 * Schemastery has already applied defaults and rejected wrong types by the time
 * this runs; what is left is the empty-string convention, which cannot be
 * expressed in the schema because each empty field means "use this other
 * default" rather than "unset".
 */
export function normalizeConfig(config) {
  /**
   * Read a config field's current value.
   *
   * A `volatile()` field does not arrive as its value: since dsh 0.1.7 the
   * loader hands the plugin a live reference and updates it in place, so the
   * value must be read through `get()` at the moment it is wanted. Duck-typing
   * the reference keeps a build working on a host that hands the plain value
   * instead.
   */
  const live = (value) => (
    value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
  )
  const raw = Object.fromEntries(Object.entries(config ?? {}).map(([key, value]) => [key, live(value)]))
  const number = (value, fallback, minimum) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback
  }
  const text = (value, fallback) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback)
  return {
    sourceURL: text(raw.sourceURL, DEFAULT_SOURCE_URL),
    catalogURL: text(raw.catalogURL, DEFAULT_CATALOG_URL),
    plan: PLANS.includes(raw.plan) ? raw.plan : 'goat',
    targetApiKeyEnv: text(raw.targetApiKeyEnv, DEFAULT_API_KEY_ENV),
    targetBaseURL: text(raw.targetBaseURL, DEFAULT_BASE_URL),
    targetCompat: raw.targetCompat,
    targetResponsesCompat: raw.targetResponsesCompat,
    targetAnthropicCompat: raw.targetAnthropicCompat,
    extraIds: Array.isArray(raw.extraIds) ? raw.extraIds.filter((id) => typeof id === 'string' && id.trim() !== '') : [],
    includeReasoningEfforts: raw.includeReasoningEfforts === true,
    // 0 (and anything unusable) means "publish the vendor's number".
    maxContextWindow: Number.isSafeInteger(Number(raw.maxContextWindow)) ? number(raw.maxContextWindow, 0, 0) : 0,
    recoverUpstreamOverflow: raw.recoverUpstreamOverflow !== false,
    // A share of the route's window; an unusable value falls back to the
    // documented default, and 0 (or a share the harness' own compaction line
    // already meets) means there is no guard to apply.
    contextGuardRatio: number(raw.contextGuardRatio, DEFAULT_CONTEXT_GUARD_RATIO, 0),
    autoSync: raw.autoSync !== false,
    pruneOtherPlans: raw.pruneOtherPlans !== false,
    autoSyncIntervalMs: number(raw.autoSyncIntervalMs, DEFAULT_AUTO_SYNC_INTERVAL_MS, MIN_AUTO_SYNC_INTERVAL_MS),
    webSearch: raw.webSearch === true,
    usageBaseURL: text(raw.usageBaseURL, DEFAULT_ALPHA_BASE_URL),
    enableUsageTool: raw.enableUsageTool !== false,
    enableBridge: raw.enableBridge !== false,
    modelPreferences: validateModelPreferences(raw.modelPreferences ?? {}),
    onlyFavorites: raw.onlyFavorites === true,
    modelChangeNotifications: raw.modelChangeNotifications !== false,
    alertThresholds: validateAlertThresholds(raw.alertThresholds ?? DEFAULT_ALERT_THRESHOLDS),
  }
}

/**
 * Mount the plugin.
 *
 * @param ctx - the plugin's cordis context.
 * @param config - the resolved composition entry.
 */
export function apply(ctx, config) {
  /**
   * The row id the profile composed this plugin under.
   *
   * Since dsh 0.1.7 a settings section *is* a plugin entry: `describe()` keys
   * its descriptors by that row's id, and a write addresses the entry by it. So
   * this id is also the namespace the browser half binds its form to, and the
   * host reports it rather than letting the card assume one.
   */
  const entryId = ctx.fiber?.entry?.options.id ?? SETTINGS_NS
  /**
   * Without the marker there is no form and no writable field on this entry, so
   * say so once, in the log, with the actual cause — a silently unconfigurable
   * plugin is the worst of the available outcomes.
   */
  if (fieldVolatility !== 'configured') {
    ctx.logger?.warn?.(
      `[${name}] the resolved @deepseek-ai/schemastery has no Schema.volatile() (it arrived in 3.18.4), so this plugin's settings cannot be edited; install a newer schemastery for this profile`,
    )
  }
  // Volatile fields are live references, so this reads whatever is current
  // rather than a snapshot taken when the plugin was mounted.
  const resolved = () => normalizeConfig(config)
  const settingsService = () => ctx.get('settings')
  /** Optional HMR service, read from the root context Cordis 4 exposes by symbol. */
  const hmrService = () => (ctx[CORDIS_ROOT] ?? ctx).get?.('hmr') ?? ctx.get?.('hmr')
  const lifetime = new AbortController()
  let state = profileState(settingsService(), entryId)
  ctx.effect(() => () => lifetime.abort(), 'dsh-commandcode-goat: pending requests')
  const operationSignal = (timeout, caller) => {
    const deadline = AbortSignal.timeout(timeout)
    // Node 20.0 lacks AbortSignal.any; linking the lifetime to a per-operation
    // controller keeps the declared minimum runtime supported.
    const controller = new AbortController()
    const sources = [lifetime.signal, deadline, ...(caller ? [caller] : [])]
    const release = () => {
      for (const source of sources) source.removeEventListener('abort', abort)
    }
    const abort = () => {
      controller.abort()
      release()
    }
    if (sources.some((source) => source.aborted)) abort()
    else {
      for (const source of sources) source.addEventListener('abort', abort, { once: true })
    }
    return { signal: controller.signal, release }
  }

  // ── credential ─────────────────────────────────────────────────────────────
  /**
   * The account key, resolved once per operation rather than cached, so a key
   * stored through Settings → Models reaches the next call without a restart.
   * The credentials seam already layers the managed store, the environment and
   * `.env` files; the direct `process.env` read is the fallback for a
   * deployment that loads no credential provider at all.
   */
  const resolveKey = async (envName = resolved().targetApiKeyEnv) => {
    const credentials = ctx.get('credentials')
    if (credentials !== undefined && typeof credentials.resolve === 'function') {
      try {
        const found = await credentials.resolve(envName)
        if (typeof found?.value === 'string' && found.value !== '') return found.value
      } catch { /* fall through to the launch environment */ }
    }
    const ambient = process.env?.[envName]
    return typeof ambient === 'string' && ambient !== '' ? ambient : undefined
  }

  /**
   * Where the account key resolves from, for the card to *state* rather than
   * assert. Reads the same two sources in the same order as {@link resolveKey},
   * so the two can never disagree about whether a key exists — a card that
   * says "not configured" beside a usage panel that just read the account is
   * self-contradicting, and the reader has no way to tell which half is wrong.
   *
   * Reports only the source and the reference name; never the value.
   */
  const keyState = async () => {
    const envName = resolved().targetApiKeyEnv
    const credentials = ctx.get('credentials')
    if (credentials !== undefined && typeof credentials.resolve === 'function') {
      try {
        const found = await credentials.resolve(envName)
        if (typeof found?.value === 'string' && found.value !== '') {
          return { configured: true, source: found.source === 'env' ? 'environment' : 'credentials', envName }
        }
      } catch { /* fall through to the launch environment */ }
    }
    const ambient = process.env?.[envName]
    if (typeof ambient === 'string' && ambient !== '') return { configured: true, source: 'environment', envName }
    return { configured: false, source: 'none', envName }
  }

  // ── sync ───────────────────────────────────────────────────────────────────
  let providerWriteActive = false
  let providerWritePending = Promise.resolve()
  let providersReady = Promise.resolve()
  const claimedKeys = new Set(ROUTE_ORDER.map((route) => providerKey(resolved().plan, route)))
  let activeLifecycle
  const claimPlan = (plan) => {
    const keys = ROUTE_ORDER.map((route) => providerKey(plan, route))
    for (const key of keys) claimedKeys.add(key)
    activeLifecycle?.claim(keys)
  }
  ctx.inject(['settings'], (settingsCtx) => {
    state = profileState(settingsCtx.settings, entryId)
    const lifecycle = providerLifecycle(settingsCtx.settings, { keys: claimedKeys,
      hmr: hmrService })
    activeLifecycle = lifecycle
    providersReady = Promise.all([lifecycle.ready, state.ready]).catch((error) => {
      ctx.logger?.warn?.(`[${name}] could not restore generated providers: ${error.message}`)
    })
    const lifecycleLogger = ctx.logger
    ctx.effect(() => () => {
      lifetime.abort()
      // ConfigEditor holds the Loader/HMR lock while disabling this row.
      // Awaiting settings.mutate from its disposer would wait on that same
      // lock forever. Let disposal finish, then serialize cleanup behind any
      // write already in flight. Catch the whole task, including backup I/O.
      void providerWritePending.catch(() => {}).then(() => lifecycle.stop()).catch((error) => {
        const message = `[${name}] could not remove generated providers; backup retained: ${lifecycle.failureMessage(error)}`
        lifecycleLogger?.warn?.(message)
        // A disposed row's logger may no longer have a sink; keep failures visible.
        console.warn(message)
      })
    }, 'dsh-commandcode-goat: generated providers')
  })
  ctx.on('llm/adapters-updated', () => {
    if (!lifetime.signal.aborted) void activeLifecycle?.restore().catch((error) => {
      ctx.logger?.warn?.(`[${name}] provider restore retry failed: ${error.message}`)
    })
  })
  const withProviderWrite = async (operation) => {
    if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
    if (providerWriteActive) throw new SyncError('sync-busy', 'a provider sync or cleanup is already running; retry when it finishes')
    providerWriteActive = true
    try {
      providerWritePending = (async () => {
        await providersReady
        if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
        return operation()
      })()
      return await providerWritePending
    } finally {
      providerWriteActive = false
    }
  }
  /**
   * What the last read of both sources saw.
   *
   * The card has to answer "how many models does each tier select" for four
   * tiers, and that is a pure function of the model list and the catalog. Both
   * are already fetched on every sync, so the answer is remembered here rather
   * than paid for again on every status read — `describe` is called on a
   * cadence, and a docs page per call would be a strange way to draw a card.
   */
  let lastFacts = { apiList: [], catalog: [], at: 0, catalogAt: 0 }
  let catalogFetchedAt = 0
  /** Per-URL HTTP validators/models so unchanged public sources answer 304. */
  const httpCaches = new Map()
  const httpCache = (key) => {
    let cache = httpCaches.get(key)
    if (cache === undefined) {
      cache = {}
      httpCaches.set(key, cache)
    }
    return cache
  }
  let modelInventory

  /**
   * The most recent account read, so a status read can state the subscription
   * without asking the account again. It is a plan id that changes monthly, not
   * a balance; the usage panel keeps its own copy fresh and overwrites this.
   */
  let lastUsage
  let lastUsageAt = 0
  let lastAccountConfig = configurationSignature([resolved().targetApiKeyEnv, resolved().usageBaseURL])
  let activeUsageConfig = lastAccountConfig
  const usageReader = createUsageReportReader({ ttlMs: 3000 })

  /** One in-flight catalog warm-up, so a burst of status reads shares it. */
  let catalogWarmup

  /**
   * Give a status read the capability catalog when no sync has run yet.
   *
   * The per-tier model counts are a pure function of the catalog, and the first
   * sync is deliberately fifteen seconds after the plugin mounts. Without this,
   * anyone who opens the card inside that window sees four tiers whose figures
   * have not been read yet, which reads as a card that failed rather than as one
   * that is waiting. So the first status read that finds the cache cold fetches
   * the single page those counts need — deduped, with its own short ceiling, and
   * never at the cost of the status read: a failure here leaves the counts
   * unknown, which is exactly what the card already knows how to say.
   */
  const ensureCatalog = () => {
    if (lastFacts.catalog.length > 0) return Promise.resolve()
    if (catalogWarmup !== undefined) return catalogWarmup
    const cfg = resolved()
    catalogWarmup = (async () => {
      const operation = operationSignal(CATALOG_WARMUP_TIMEOUT_MS)
      try {
        const read = await readCatalog({
          catalogURL: cfg.catalogURL,
          plan: cfg.plan,
          signal: operation.signal,
          cache: httpCache(`catalog:${cfg.plan}:${cfg.catalogURL}`),
        })
        if (!operation.signal.aborted) {
          catalogFetchedAt = Date.now()
          lastFacts = { ...lastFacts, catalog: read.entries, at: Date.now(), catalogAt: catalogFetchedAt }
        }
      } catch {
        /* an optional enrichment must never fail a status read */
      } finally {
        operation.release()
        catalogWarmup = undefined
      }
    })()
    return catalogWarmup
  }

  /** The routes this plugin generated for a tier other than the selected one. */
  const staleRoutes = () => {
    const providers = readPiAiValue(settingsService())?.providers
    if (providers === null || typeof providers !== 'object') return []
    const plan = resolved().plan
    const stale = []
    for (const [key, profile] of Object.entries(providers)) {
      const parsed = parseGeneratedKey(key)
      if (parsed === undefined || parsed.plan === plan) continue
      stale.push({
        key,
        plan: parsed.plan,
        slot: parsed.slot,
        models: Array.isArray(profile?.models) ? profile.models.length : 0,
      })
    }
    return stale
  }

  /**
   * Read both sources, join them, and write the selected tier's route set.
   *
   * The write is followed by the sweep, in that order: a prune that ran first
   * would delete the routes the account can still use and then leave the user
   * with nothing if the write was refused.
   *
   * @param options - `{ dryRun, sweep }`. `dryRun` reports what would be
   *   written without writing; `sweep` decides whether the other tiers' routes
   *   are removed afterwards. The sweep belongs to the button, not to the
   *   timer: a background tick must never delete another tier's configuration
   *   behind a reader who is in the middle of switching, and a profile that
   *   composes two rows to publish two plans would otherwise have each row
   *   delete the other's routes at startup.
   * @returns the sync report the card renders.
   */
  const performSync = async ({ dryRun = false, sweep = true, previewToken, diagnose = false } = {}) => {
    const settings = settingsService()
    const cfg = resolved()
    claimPlan(cfg.plan)
    const diagnostics = []
    await state.ready
    const previous = state.value.plans[cfg.plan] ?? {}
    const sourceSignature = configurationSignature([cfg.sourceURL, cfg.catalogURL])
    // describe() may return live objects; keep the snapshot stable while the
    // network requests and preview calculation are in flight.
    const currentProviders = structuredClone(readPiAiValue(settings)?.providers ?? {})
    const operation = operationSignal(SYNC_TIMEOUT_MS)
    const { signal } = operation
    try {
      signal.throwIfAborted()

      let apiList
      try {
        apiList = await fetchModelList(cfg.sourceURL, signal, httpCache(`models:${cfg.sourceURL}`))
      } catch (error) {
        throw new SyncError(
          SYNC_CODES.fetch,
          `could not read the model list from ${cfg.sourceURL}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (apiList.length === 0) {
        throw new SyncError(SYNC_CODES.fetch, `${cfg.sourceURL} answered with no models`)
      }

      let catalog = []
      let catalogAvailable = true
      try {
        const read = await readCatalog({
          catalogURL: cfg.catalogURL, plan: cfg.plan, signal,
          cache: httpCache(`catalog:${cfg.plan}:${cfg.catalogURL}`),
        })
        catalog = read.entries
        catalogFetchedAt = Date.now()
        if (read.fallbackFrom !== undefined) {
          diagnostics.push(`the ${cfg.plan} plan page states no model catalog, so capabilities were read from ${read.source}`)
        }
      } catch (error) {
        catalogAvailable = false
        diagnostics.push(`capability catalog could not be read (${error instanceof Error ? error.message : String(error)})`)
        if (previous.sourceSignature === sourceSignature && previous.facts?.catalog?.length) {
          catalog = previous.facts.catalog
          catalogFetchedAt = Number.isFinite(previous.facts.catalogAt) && previous.facts.catalogAt > 0
            ? previous.facts.catalogAt
            : Number.isFinite(previous.facts.at) && previous.facts.at > 0 ? previous.facts.at : Date.now()
          const ageHours = Math.max(0, (Date.now() - catalogFetchedAt) / 3_600_000).toFixed(1)
          diagnostics.push(`using the last successful capability catalog captured ${new Date(catalogFetchedAt).toISOString()} (${ageHours}h old); capabilities and tier filtering are cached`)
        }
      }

      signal.throwIfAborted()
      if (syncConfigSignature(resolved()) !== syncConfigSignature(cfg)) {
        throw new SyncError('config-changed', 'plugin configuration changed during sync; run Create / Update again')
      }
      // Both payloads are in hand, which is everything the per-tier counts need —
      // including on a dry run, where nothing else is written.
      lastFacts = { apiList, catalog, at: Date.now(), catalogAt: catalogFetchedAt || Date.now() }

      const { routes: discovered, diagnostics: built, channels } = buildEntries({
        apiList,
        catalog,
        plan: cfg.plan,
        extraIds: cfg.extraIds,
        includeReasoningEfforts: cfg.includeReasoningEfforts,
        maxContextWindow: cfg.maxContextWindow,
      })
      diagnostics.push(...built)

      // An unavailable capability source is not evidence of a capability being
      // removed. Without a snapshot, publish only previously known/explicit ids.
      if (!catalogAvailable && catalog.length === 0) {
        const known = new Set(Object.values(inventoryFromProviders(currentProviders, cfg.plan)).flat().map((model) => model.id))
        for (const id of cfg.extraIds) known.add(id)
        for (const route of Object.keys(discovered)) {
          const live = new Map((currentProviders[providerKey(cfg.plan, route)]?.models ?? []).map((model) => [model.id, model]))
          discovered[route] = discovered[route].filter((model) => known.has(model.id)).map((model) => {
            const old = live.get(model.id)
            return { ...model, ...old?.input ? { input: old.input } : {},
              ...old?.reasoningEfforts === undefined ? {} : { reasoningEfforts: old.reasoningEfforts } }
          })
        }
        if (!Object.values(discovered).some((models) => models.length)) {
          throw new SyncError('catalog-unavailable', 'capability catalog is unavailable and no trusted model snapshot exists; retry discovery before creating providers')
        }
        diagnostics.push('only existing or explicitly added models were retained while tier information was unavailable')
      }
      const preserved = preserveModelOverrides(discovered, currentProviders, previous.inventory, cfg.plan)
      const routes = applyModelPreferences(preserved.routes, { preferences: cfg.modelPreferences, onlyFavorites: cfg.onlyFavorites,
        maxContextWindow: cfg.maxContextWindow })
      const protectedKeys = activeLifecycle?.protectedKeys() ?? []
      const routeConfig = {
        targetApiKeyEnv: cfg.targetApiKeyEnv,
        targetBaseURL: cfg.targetBaseURL,
        targetCompat: cfg.targetCompat,
        targetResponsesCompat: cfg.targetResponsesCompat,
        targetAnthropicCompat: cfg.targetAnthropicCompat,
      }
      const effectiveRoutes = { ...routes }
      for (const route of ROUTE_ORDER) {
        const key = providerKey(cfg.plan, route)
        const existing = currentProviders[key]
        if (!routes[route].length && existing && (protectedKeys.includes(key)
          || hasCustomRouteConfiguration(existing, route, cfg.plan, routeConfig, previous.inventory ?? {}))) {
          effectiveRoutes[route] = existing.models ?? []
          diagnostics.push(`empty route with custom configuration is retained: ${key}`)
        }
      }
      const diff = diffModels(inventoryFromProviders(currentProviders, cfg.plan), effectiveRoutes)
      const token = configurationSignature({ config: syncConfigSignature(cfg), desired: routes, current: currentProviders, protectedKeys })
      if (previewToken !== undefined && previewToken !== token) throw new SyncError('preview-stale', 'models or configuration changed since preview; review a new preview before applying')

      const counts = Object.fromEntries(
        Object.entries(routes).map(([route, entries]) => [providerKey(cfg.plan, route), entries.length]),
      )
      const report = {
        plan: cfg.plan,
        dryRun,
        catalog: { available: catalogAvailable, entries: catalog.length, fetchedAt: lastFacts.catalogAt },
        live: apiList.length,
        counts,
        preview: { token, diff, preserved: preserved.kept },
        inventory: Object.entries(discovered).flatMap(([route, models]) => models.map((model) => ({ ...model, route,
          selected: routes[route].some((selected) => selected.id === model.id),
          published: (inventoryFromProviders(currentProviders, cfg.plan)[route] ?? []).some((entry) => entry.id === model.id),
          preference: cfg.modelPreferences[model.id] ?? {} }))),
        // Which protocol channels exist is only half the answer; the card also
        // needs to say why one is missing, and that is a fact about the live
        // list rather than about the write.
        channels,
        diagnostics,
        ...lastUsage?.subscription === undefined ? {} : { subscription: lastUsage.subscription },
      }
      modelInventory = { plan: cfg.plan, models: report.inventory }
      const shadowedRoutes = providerRowCollisions(settings, Object.keys(counts))
      if (shadowedRoutes.length > 0) {
        diagnostics.push(`provider row(s) take precedence over generated routes and must be edited directly: ${shadowedRoutes.join(', ')}`)
      }
      if (dryRun) return { ...report, pruned: [] }

      const written = await syncPlan({
        settings,
        plan: cfg.plan,
        routes,
        allowEmpty: true,
        protectedKeys,
        previousInventory: previous.inventory ?? {},
        expectedProviders: currentProviders,
        staleCode: previewToken === undefined ? SYNC_CODES.conflict : 'preview-stale',
        cfg: routeConfig,
      })
      ctx.logger?.info?.(
        `[${name}] synced ${cfg.plan}: ${written.routes.map((route) => `${route.key}=${route.count}`).join(', ')}`,
      )
      try {
        await state.update((saved) => {
          saved.plans[cfg.plan] = { ...saved.plans[cfg.plan], generated: discovered, inventory: routes, sourceSignature,
            facts: catalogAvailable || catalog.length > 0 ? lastFacts : previous.facts, syncedAt: Date.now() }
          if (cfg.modelChangeNotifications && previous.generated) {
            saved.notifications = appendNotifications(saved.notifications, modelChangeEvents(diffModels(previous.generated, discovered)))
          }
          return saved
        })
      } catch (error) { diagnostics.push(`model state could not be saved: ${error.message}`) }

      // ── what the routes answer, not just that they were written ────────────
      /**
       * Probe each route this sync just wrote, with the smallest request its
       * protocol accepts.
       *
       * A settings write can only prove the *config* is internally consistent —
       * it cannot prove the URL exists. Every Claude request answered 404 for a
       * month while this card said the sync succeeded, because nothing had ever
       * put a request on the wire down the route it had just described. The
       * request is tiny and the probe reports instead of throwing: a route that
       * fails to answer is a fact about the deployment, not a reason to undo a
       * write that the harness may still serve.
       */
      const carriedRoutes = readPiAiValue(settings)?.providers ?? {}
      const probeTargets = written.routes
        .map(({ route, key: routeKey }) => {
          const carried = carriedRoutes[routeKey]
          return {
            route,
            key: routeKey,
            // The base the route actually carries, which is the reader's value
            // when they edited one — probing the value this plugin *would* have
            // written would report on a configuration nobody is using.
            baseURL: carried?.baseURL ?? cfg.targetBaseURL,
            // And the credential *that route* names. A route the reader pointed
            // at another gateway names another key; sending this plugin's own
            // key to that host would hand a credential to a service it was never
            // issued for — which the harness itself never does.
            apiKeyEnv: typeof carried?.apiKeyEnv === 'string' && carried.apiKeyEnv !== '' ? carried.apiKeyEnv : cfg.targetApiKeyEnv,
            model: routes[route]?.[0]?.id,
          }
        })
        .filter((target) => typeof target.model === 'string' && target.model !== '')
      let routeChecks
      if (diagnose && probeTargets.length > 0 && !signal.aborted) {
        const probeOperation = operationSignal(30_000, signal)
        try {
          const keyed = await Promise.all(probeTargets.map(async (target) => ({
            ...target,
            apiKey: await resolveKey(target.apiKeyEnv),
          })))
          routeChecks = await probeRoutes({ targets: keyed, signal: probeOperation.signal })
        } catch (error) {
          // Probing is a report, never a precondition — and the verdict has to
          // stay attached to its route, or the card would never mention it.
          const detail = error instanceof Error ? error.message : String(error)
          routeChecks = probeTargets.map((target) => ({
            route: target.route,
            key: target.key,
            model: target.model,
            skipped: 'malformed',
            detail,
          }))
        } finally {
          probeOperation.release()
        }
      }
      const checkedRoutes = written.routes.map((entry) => {
        const probe = routeChecks?.find((check) => check.key === entry.key)
        return probe === undefined ? entry : { ...entry, probe }
      })

      let pruned = []
      if (sweep && cfg.pruneOtherPlans && !signal.aborted && syncConfigSignature(resolved()) === syncConfigSignature(cfg)) {
        try {
          const sweepResult = await pruneGeneratedRoutes({ settings, plan: cfg.plan, keys: [...claimedKeys],
            protectedKeys: activeLifecycle?.protectedKeys() ?? [],
            previousInventories: Object.fromEntries(Object.entries(state.value.plans).map(([plan, saved]) => [plan, saved.inventory ?? {}])) })
          pruned = sweepResult.removed
          if (sweepResult.protected.length > 0) {
            diagnostics.push(`left in place because it is in use or has custom configuration: ${sweepResult.protected.join(', ')}`)
          }
          if (pruned.length > 0) {
            ctx.logger?.info?.(`[${name}] removed the routes of the previous tier: ${pruned.join(', ')}`)
            // The profile can point at a route by name; deleting it would then
            // take the reader's default model with it, silently.
            const referenced = sectionsReferencing(settings, pruned)
            if (referenced.length > 0) {
              diagnostics.push(`still refers to a removed provider, and has to be updated: ${referenced.join('; ')}`)
            }
          }
        } catch (error) {
          // A failed sweep must not turn a successful sync into a failure: the
          // routes the user needs are already written.
          diagnostics.push(`the routes of the previous tier could not be removed (${error instanceof Error ? error.message : String(error)})`)
        }
      }

      return { ...report, diagnostics, routes: checkedRoutes, skipped: written.skipped, pruned }
    } finally {
      operation.release()
    }
  }
  const syncOnce = (options) => withProviderWrite(() => performSync(options))

  // ── usage ──────────────────────────────────────────────────────────────────
  /**
   * Read the account surface with the configured key.
   *
   * @param base - optional API root override from the card.
   * @param signal - optional caller cancellation.
   */
  const readUsage = async (base, signal, options = {}) => {
    // A new read may belong to another credential or account, and a failed
    // explicit refresh must not leave the status card advertising a stale
    // subscription. Coalescing still shares one in-flight request; the short
    // TTL cache is only for background triggers.
    lastUsage = undefined
    const cfg = resolved()
    const root = typeof base === 'string' && base.trim() !== '' ? base.trim() : cfg.usageBaseURL
    const readConfig = configurationSignature([cfg.targetApiKeyEnv, root])
    if (readConfig !== activeUsageConfig) {
      // A new read may belong to another credential or account. Never retain an
      // old subscription when the account target changes.
      lastUsage = undefined
      lastUsageAt = 0
      usageReader.clear()
      activeUsageConfig = readConfig
    }
    if (!URL.canParse(root) || !['http:', 'https:'].includes(new URL(root).protocol)) {
      throw new SyncError('usage-misconfigured', `usage base ${JSON.stringify(root)} is not a valid URL`)
    }
    const operation = operationSignal(60_000, signal)
    try {
    const key = await abortable(resolveKey(cfg.targetApiKeyEnv), operation.signal)
    if (key === undefined) {
      throw new SyncError(
        SYNC_CODES.noKey,
        `no "${cfg.targetApiKeyEnv}" credential is configured; store it in Settings → Models or export it before launch`,
      )
    }
      operation.signal.throwIfAborted()
      // Single-flight + short TTL: card refresh, the alert timer and the usage
      // tool share one upstream fan-out instead of cancelling each other.
      let report
      try {
        report = await usageReader.read(key, root, operation.signal, { fresh: options.fresh === true })
      } catch (error) {
        if (operation.signal.aborted || lifetime.signal.aborted) {
          throw new SyncError('account-changed', 'account configuration changed while reading usage; refresh the current account')
        }
        throw error
      }
      if (operation.signal.aborted
        || cfg.targetApiKeyEnv !== resolved().targetApiKeyEnv || cfg.usageBaseURL !== resolved().usageBaseURL
        || key !== await abortable(resolveKey(cfg.targetApiKeyEnv), operation.signal)) {
        throw new SyncError('account-changed', 'account configuration changed while reading usage; refresh the current account')
      }
      // Remembered for the status read, which states the account's own tier
      // beside the configured one without asking the account a second time.
      if (root === resolved().usageBaseURL) {
        lastUsage = report
        lastUsageAt = Date.now()
        const identity = configurationSignature([root, cfg.targetApiKeyEnv, key])
        const evaluated = evaluateAlerts(report, cfg.alertThresholds, state.value.lastAccountIdentity === identity ? state.value.alertState : {})
        await state.update((saved) => ({ ...saved, lastAccountIdentity: identity, alertState: evaluated.state,
          notifications: appendNotifications(saved.notifications, evaluated.events) })).catch((error) => {
          ctx.logger?.warn?.(`[${name}] could not persist quota notifications: ${error.message}`)
        })
      }
      return report
    } finally {
      operation.release()
    }
  }

  // ── web search ─────────────────────────────────────────────────────────────
  let applySearchSelection = () => {}
  /** Re-applied on every volatile update, like the search selection. */
  let applyUsageTool = () => {}
  let searchReport = () => ({ registered: false, enabled: false, selected: SEARCH_PROVIDER_ID })

  ctx.inject(['web', 'settings'], (webCtx) => {
    const web = webCtx.web
    const provider = makeSearchProvider({
      signal: lifetime.signal,
      isEnabled: () => resolved().webSearch,
      apiBase: () => resolved().usageBaseURL,
      keyEnv: () => resolved().targetApiKeyEnv,
      resolveKey,
    })
    const disposeProvider = web.registerSearchProvider(provider)
    // DSH 0.3 reads `web.searchProvider` from its volatile settings config; the
    // old private `web.searchProviderId` field no longer exists. The controller
    // writes that public settings namespace and restores the previous
    // overridden value on unload.
    const select = makeSelectionController(webCtx.settings, {
      hmr: hmrService,
      onError: (error) => ctx.logger?.warn?.(`[${name}] could not update the web search provider selection: ${error instanceof Error ? error.message : String(error)}`),
    })
    const sync = () => {
      try {
        void select(resolved().webSearch === true)
      } catch {
        /* a runtime whose selection cannot be written keeps its own choice */
      }
    }
    applySearchSelection = sync
    searchReport = () => ({
      registered: true,
      enabled: resolved().webSearch === true,
      selected: select.selected(),
    })
    sync()
    // The web service registers a provider on its own fiber, so the returned
    // disposer is the only thing that unregisters it when this fiber unloads.
    webCtx.effect(() => () => {
      // A dependency can unload while the plugin and volatile listener remain.
      // Forget this injection's callbacks before touching the disappearing service.
      if (applySearchSelection === sync) {
        applySearchSelection = () => {}
        searchReport = () => ({ registered: false, enabled: false, selected: undefined })
      }
      try {
        void select.dispose()
      } catch { /* the web runtime may already be gone */ }
      disposeProvider()
    }, 'dsh-commandcode-goat: web search')
  })

  // ── live configuration ─────────────────────────────────────────────────────
  /**
   * A volatile edit does not remount the plugin; it re-resolves the config and
   * fires this event. Nothing else re-reads the fields — they are live
   * references — so the two things derived from them that live in *another*
   * service have to be re-applied here: the search provider selection, and the
   * registration of the usage tool.
   */
  ctx.on('loader/volatile-update', () => {
    claimPlan(resolved().plan)
    const accountConfig = configurationSignature([resolved().targetApiKeyEnv, resolved().usageBaseURL])
    if (accountConfig !== lastAccountConfig) {
      lastUsage = undefined
      lastUsageAt = 0
      usageReader.clear()
      lastAccountConfig = accountConfig
      activeUsageConfig = accountConfig
    }
    applySearchSelection()
    applyUsageTool()
  })

  // ── auto-sync ──────────────────────────────────────────────────────────────
  /**
   * The timer runs whether or not the toggle is currently on, and each tick
   * decides for itself.
   *
   * That is not incidental. Both the toggle and the interval are volatile
   * fields: the card flips them without remounting the plugin, so a value
   * captured when this effect ran would keep syncing — or keep refusing to —
   * against the user's decision until the profile restarted. Reading them at
   * the moment they are used is what makes the switch mean something the first
   * time it is touched. An off tick costs one comparison.
   */
  ctx.effect(() => {
    let handle
    let stopped = false
    const tick = async () => {
      if (stopped || resolved().autoSync !== true) return
      try {
        // The timer writes but never sweeps: removing another tier's routes is
        // the Create / Update button's job, and doing it from a background tick
        // would delete a configuration nobody asked it to touch.
        const result = await syncOnce({ sweep: false })
        // Report cached/restricted discovery even when the safe sync succeeds.
        if (result.catalog?.available === false) {
          ctx.logger?.warn?.(
            `[${name}] auto-sync used cached or restricted capabilities for the ${result.plan} tier because the catalog was unavailable; refresh once the catalog is reachable`,
          )
        }
      } catch (error) {
        ctx.logger?.warn?.(`[${name}] auto-sync failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    /**
     * Schedule the next tick from the config as it stands *after* this one, so
     * a changed interval reaches the next wait rather than the one after it.
     */
    const schedule = (delay) => {
      handle = setTimeout(async () => {
        if (stopped) return
        if (delay > MAX_TIMER_DELAY_MS) {
          schedule(delay - MAX_TIMER_DELAY_MS)
          return
        }
        await tick()
        if (stopped) return
        schedule(resolved().autoSyncIntervalMs)
      }, Math.min(delay, MAX_TIMER_DELAY_MS))
      handle?.unref?.()
    }
    // The first tick waits for the rest of the tree: auto-sync writes into
    // another plugin's section, and doing that during startup would race the
    // provider plugin's own registration.
    schedule(FIRST_SYNC_DELAY_MS)
    return () => {
      stopped = true
      clearTimeout(handle)
    }
  }, 'dsh-commandcode-goat: auto-sync')

  // ── usage tool ─────────────────────────────────────────────────────────────
  /**
   * The `commandcode_usage` tool, registered and released as its switch moves.
   *
   * `enableUsageTool` is a volatile field: the card writes it without remounting
   * the plugin, so a registration decided once at mount kept offering the tool
   * after the reader switched it off — the switch said one thing and the model's
   * tool list another, and the account kept paying for calls the user had
   * declined. `tools.register` returns the exact disposer that unregisters, so
   * the same tick that registers can release, and the volatile-update handler
   * runs it.
   */
  ctx.inject(['tools'], (toolsCtx) => {
    const definition = {
      name: 'commandcode_usage',
      description:
        'Read the Command Code account behind the commandcode provider routes: subscription plan, request and cost totals for the current period, credit balances, and the rolling 5-hour and weekly request windows.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(_args, exec) {
        const report = await readUsage(undefined, exec?.signal)
        // The dollar figures the card shows are the vendor's own; the model
        // reads them here too, quoted with their capture date rather than
        // left to infer a currency from a bare credit count.
        const dollar = reportDollar(report, resolved().plan)
        const full = dollar === null || report === null || typeof report !== 'object'
          ? report
          : { ...report, dollar }
        return `${describeUsage(full)}\n\n${JSON.stringify(full, null, 2)}`
      },
    }
    /** The live registration, or undefined while the tool is switched off. */
    let dispose
    const apply = () => {
      const wanted = resolved().enableUsageTool === true
      if (wanted === (dispose !== undefined)) return
      if (wanted) dispose = toolsCtx.tools.register(definition)
      else {
        dispose?.()
        dispose = undefined
      }
    }
    applyUsageTool = apply
    apply()
    toolsCtx.effect(() => () => {
      if (applyUsageTool === apply) applyUsageTool = () => {}
      dispose?.()
      dispose = undefined
    }, 'dsh-commandcode-goat: usage tool')
  })

  // ── upstream-overflow guard and recovery ───────────────────────────────────
  /**
   * The three provider keys this plugin's routes occupy, resolved from the live
   * config so a tier switch is picked up without a restart. Both the guard, the
   * recovery hook and the settings card need the same answer, and none may
   * cache it: `plan` is a volatile field, and a stale key here would silently
   * stop them from recognising this plugin's own routes.
   */
  const targetKeys = () => {
    const plan = resolved().plan
    return {
      openai: providerKey(plan, 'openai'),
      anthropic: providerKey(plan, 'anthropic'),
      responses: providerKey(plan, 'responses'),
    }
  }

  /**
   * DSH compacts at 0.8 of the declared window; Command Code's gateway stops
   * completing requests right about there, so a session can sit one step short
   * of that line and be refused on the request that would have crossed it. The
   * guard reduces the session earlier — through the harness' own tool-result
   * pruner, and only for this plugin's routes. See `lib/recovery.js`.
   */
  installContextGuard(ctx, {
    isEnabled: () => resolved().recoverUpstreamOverflow === true,
    ratio: () => resolved().contextGuardRatio,
    routeKeys: () => routeKeySet(targetKeys()),
  })

  /**
   * Command Code refuses a request it cannot expand with a 400 the harness
   * reads as an ordinary invalid request, and drops an oversized one as a
   * transport failure its retry policy resends unchanged; either way the
   * harness' own overflow recovery — prune, compact once, retry — never fires
   * and the turn dies. This restores that recovery for this plugin's routes
   * only, which is what lets the models keep publishing the window the
   * subscription actually sells instead of a capped one.
   */
  installOverflowRecovery(ctx, {
    isEnabled: () => resolved().recoverUpstreamOverflow === true,
    ratio: () => resolved().contextGuardRatio,
    routeKeys: () => routeKeySet(targetKeys()),
  })

  // ── settings card bridge ───────────────────────────────────────────────────
  ctx.effect(() => {
    let stopped = false, timer
    const schedule = () => {
      timer = setTimeout(async () => {
        if (stopped || lifetime.signal.aborted) return
        if (resolved().alertThresholds.enabled && Date.now() - lastUsageAt >= 50000) {
          try { await readUsage() }
          catch (error) { if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] quota check failed: ${error.message}`) }
        }
        if (!stopped && !lifetime.signal.aborted) schedule()
      }, 60000)
      timer.unref?.()
    }
    schedule()
    return () => { stopped = true; clearTimeout(timer) }
  }, 'dsh-commandcode-goat: optional quota checks')
  const mutateOwn = async (prepare) => {
    const settings = settingsService()
    if (!settings || settings.writable === false) throw new SyncError(SYNC_CODES.readOnly, 'plugin configuration is not writable')
    for (let attempt = 0; attempt < 2; attempt++) {
      if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
      const section = settings.describe({ redactSecrets: true }).find((item) => String(item.ns) === String(entryId))
      if (!section) throw new SyncError('settings-unavailable', 'plugin configuration section is not available')
      const ops = prepare(normalizeConfig(section.value ?? {}))
      if (!ops.length) return { changed: false }
      try { await settings.mutate(String(entryId), ops, section.revision); return { changed: true } }
      catch (error) { if (error.code !== 'SETTINGS_CONFLICT' || attempt === 1) throw error }
    }
  }
  const diagnosticJobs = new Map()
  const managementState = () => {
    const cfg = resolved()
    const saved = state.value.plans[cfg.plan]
    const inventory = saved?.generated ?? {}
    const selected = inventoryFromProviders(readPiAiValue(settingsService())?.providers, cfg.plan)
    return {
      plan: cfg.plan, preferences: cfg.modelPreferences, onlyFavorites: cfg.onlyFavorites,
      alertThresholds: cfg.alertThresholds, modelChangeNotifications: cfg.modelChangeNotifications,
      contextOptions: { recoverUpstreamOverflow: cfg.recoverUpstreamOverflow, contextGuardRatio: cfg.contextGuardRatio,
        maxContextWindow: cfg.maxContextWindow },
      models: (modelInventory?.plan === cfg.plan ? modelInventory.models : Object.entries(inventory).flatMap(([route, models]) => models.map((model) => ({ ...model, route }))))
        .map((model) => ({ ...model, preference: cfg.modelPreferences[model.id] ?? {},
          selected: !cfg.modelPreferences[model.id]?.hidden && (!cfg.onlyFavorites || cfg.modelPreferences[model.id]?.favorite === true),
          published: (selected[model.route] ?? []).some((entry) => entry.id === model.id) })),
      notifications: state.value.notifications, persistence: { persistent: state.persistent, error: state.error },
      syncedAt: saved?.syncedAt ?? null,
    }
  }
  const manage = async (body) => {
    await state.ready
    const action = body.action
    if (action === 'state') return managementState()
    if (action === 'models') {
      const result = await syncOnce({ dryRun: true })
      return { ...managementState(), models: result.inventory, preview: result.preview }
    }
    if (action === 'preference') return withProviderWrite(async () => {
      const id = typeof body.id === 'string' ? body.id.trim() : ''
      if (!id) throw new TypeError('model id is required')
      const result = await mutateOwn((cfg) => {
        const preferences = { ...cfg.modelPreferences }
        if (body.remove === true) delete preferences[id]
        else Object.defineProperty(preferences, id, { enumerable: true, configurable: true, writable: true,
          value: { ...preferences[id], ...body.preference } })
        if (Array.isArray(body.removeFields) && preferences[id]) {
          for (const key of body.removeFields) {
            if (!['contextWindow', 'maxTokens', 'reasoningEfforts'].includes(key)) throw new TypeError('invalid preference field removal')
            delete preferences[id][key]
          }
        }
        return [{ op: 'set', path: ['modelPreferences'], value: validateModelPreferences(preferences) }]
      })
      return { ...result, ...managementState() }
    })
    if (action === 'options') return withProviderWrite(async () => {
      const options = validatePortableConfiguration(body.options)
      const result = await mutateOwn(() => Object.entries(options).map(([key, value]) => ({ op: 'set', path: [key], value })))
      return { ...result, ...managementState() }
    })
    if (action === 'export') return { document: exportConfiguration(resolved()), filename: 'commandcode-preferences.json' }
    if (action === 'import-preview') return previewConfigurationImport(body.document, resolved(), body.mode ?? 'merge')
    if (action === 'import-apply') return withProviderWrite(async () => {
      return mutateOwn((cfg) => {
        const preview = previewConfigurationImport(body.document, cfg, body.mode ?? 'merge')
        if (!body.baseSignature || preview.baseSignature !== body.baseSignature) throw new SyncError('preview-stale', 'configuration changed since import preview; preview again')
        return preview.changes.map((change) => ({ op: change.op, path: [change.key], ...change.op === 'set' ? { value: change.value } : {} }))
      })
    })
    if (action === 'notifications-read') {
      await state.update((saved) => ({ ...saved, notifications: saved.notifications.map((event) => ({ ...event, read: true })) }))
      return managementState()
    }
    if (action === 'notifications-clear') {
      await state.update((saved) => ({ ...saved, notifications: [] }))
      return managementState()
    }
    if (action === 'cancel-diagnosis') { diagnosticJobs.get(body.id)?.abort(); return { cancelled: true } }
    if (action === 'diagnose') {
      if (!DIAGNOSTIC_MODES.includes(body.mode)) throw new TypeError('invalid diagnostic mode')
      const cfg = resolved()
      const key = providerKey(cfg.plan, body.route)
      const profile = readPiAiValue(settingsService()).providers?.[key]
      if (!profile || !profile.models?.some((model) => model.id === body.model)) throw new SyncError('unknown-model', 'sync/select a model on this provider before diagnosing it')
      const route = routeForProtocol(profile.api)
      if (!route) throw new SyncError('unsupported-protocol', 'the selected provider protocol is not supported for diagnostics')
      const id = typeof body.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(body.id) ? body.id : `${Date.now()}`
      if (diagnosticJobs.has(id)) throw new SyncError('diagnosis-busy', 'this diagnostic request is already running')
      const controller = new AbortController()
      diagnosticJobs.set(id, controller)
      const operation = operationSignal(40000, controller.signal)
      try {
        const apiKey = await abortable(resolveKey(profile.apiKeyEnv || cfg.targetApiKeyEnv), operation.signal)
        return await diagnoseModel({ route, key, model: body.model, baseURL: profile.baseURL, apiKey, headers: profile.headers,
          mode: body.mode, signal: operation.signal })
      } finally { operation.release(); diagnosticJobs.delete(id) }
    }
    throw new TypeError('unknown management action')
  }
  if (resolved().enableBridge) {
    ctx.inject(['webServer'], (webCtx) => {
      const routes = makeBridgeRoutes({
        entryId,
        version: PLUGIN_VERSION,
        config: resolved,
        settings: settingsService,
        targetKeys,
        sync: syncOnce,
        usage: (base) => readUsage(base, undefined, { fresh: true }),
        search: () => searchReport(),
        manage,
        keyState,
        /**
         * The four tiers as the card draws them: the vendor's title, its page,
         * its price and default quota from `plans.js`, and the two counts that
         * come from the last sync — how many models the catalog gives the tier,
         * and how many of those the live list currently serves.
         */
        tiers: async () => {
          await ensureCatalog()
          const availability = tierAvailability(lastFacts)
          return availability.map((row) => ({ ...row }))
        },
        stale: staleRoutes,
        subscription: () => lastUsage?.subscription,
        prune: (plan) => withProviderWrite(async () => {
          await state.ready
          const target = PLANS.includes(plan) ? plan : resolved().plan
          const settings = settingsService()
          const sweep = await pruneGeneratedRoutes({ settings, plan: target,
            protectedKeys: activeLifecycle?.protectedKeys() ?? [],
            previousInventories: Object.fromEntries(Object.entries(state.value.plans).map(([tier, saved]) => [tier, saved.inventory ?? {}])) })
          return {
            plan: target,
            removed: sweep.removed,
            kept: sweep.kept,
            protected: sweep.protected,
          }
        }),
      })
      webCtx.effect(() => {
        const disposers = routes.map((route) => webCtx.webServer.register(route))
        return () => {
          for (const dispose of disposers) dispose()
        }
      }, 'dsh-commandcode-goat: settings bridge')
    })
  }
}

export default { name, inject, Config, apply }
