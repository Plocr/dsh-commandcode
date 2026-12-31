/**
 * dsh-commandcode — host half.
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
  GENERATED_PLANS,
  GO_PLAN,
  PLANS,
  ROUTE_ORDER,
  SELECTABLE_PLANS,
  buildEntries,
  fetchCatalog,
  fetchModelList,
  providerKey,
  tierAvailability,
} from './catalog.js'
import { SyncError, SYNC_CODES, buildRouteProfile, hasCustomRouteConfiguration, providerRowCollisions, pruneGeneratedRoutes, readPiAiValue, sectionsReferencing, syncPlan } from './pi-ai.js'
import { probeRoutes } from './probe.js'
import { catalogPageCandidates, parseGeneratedKey } from './plans.js'
import { createUsageReportReader, describeUsage } from './usage.js'
import { modelPlanValue, reportDollar } from './dollar-equivalents.js'
import {
  PRICING_REFRESH_COOLDOWN_MS,
  PRICING_SNAPSHOT_MAX_AGE_DAYS,
  estimateUsageCostUsd,
  pricingFreshness,
  pricingRefreshDecision,
  pricingSnapshot,
  peakState,
  quotaBurnRate,
} from './model-economics.js'
import {
  acquireSharedSearchProvider, makeSearchProvider, makeSelectionController,
  SEARCH_PROVIDER_ID, writeSearchProviderSelection,
} from './search.js'
import { acquireSharedBridgeRoutes, makeBridgeRoutes } from './bridge.js'
import { providerLifecycle } from './provider-lifecycle.js'
import { profileState } from './profile-state.js'
import { outsideReload } from './host-scheduling.js'
import { SyncCoordinator } from './sync-coordinator.js'
import { applyModelPreferences, autoDisabledModelIds, diffModels, inventoryFromProviders, preserveModelOverrides, validateModelPreferences, REASONING_PRESETS } from './model-management.js'
import { DEFAULT_ALERT_THRESHOLDS, evaluateAlerts, modelChangeEvents, appendNotifications, validateAlertThresholds } from './account-notifications.js'
import { exportConfiguration, previewConfigurationImport, configurationSignature, validatePortableConfiguration } from './configuration-transfer.js'
import { abortable } from './cancellation.js'
import { diagnoseModel, routeForProtocol, DIAGNOSTIC_MODES } from './diagnostics.js'
import { DEFAULT_CONTEXT_GUARD_RATIO, installContextGuard, installOverflowRecovery, routeKeySet } from './recovery.js'
import { createSessionUsageAccumulator } from './session-usage.js'
import { BrowserAuthManager } from './browser-auth.js'
import { registerDshGoNative } from './dsh-go-native.js'
import { createHostUpdates } from './host-updates.js'
import { resolveZdrState, validateZdrConfig as validateZdrPolicy, ZDR_PRICE_NOTICE } from './zdr.js'
import { createGoCompatibilityGuard } from './go-compatibility.js'
import { goProviderModels, goProviderModelsWithCap, isGoModelCatalogReady } from './go-models.js'
import { createGoProviderAdapter, GO_PROVIDER_ID, GO_PROVIDER_NAME } from './go-provider.js'
import { createGoRuntime } from './go-runtime.js'
import { createAccountPool } from './account-pool.js'
import { createMultiAccountHost, MULTI_ACCOUNT_ROUTE_ID } from './multi-account-host.js'
import { redactText } from './redaction.js'
import { registerTuiSettingsSection, registerUsageCommand } from './tui-profile.js'

/**
 * The tool registry also keys by a single fixed tool name. Share one
 * `commandcode_usage` registration across mounted rows/HMR overlap; execution
 * delegates to the first live owner, and the last owner toggles it off.
 */
const sharedUsageToolsKey = Symbol.for('dsh-commandcode/shared-usage-tool/v1')
const sharedUsageTools = globalThis[sharedUsageToolsKey] ??= new WeakMap()

function acquireSharedUsageTool(tools, definition) {
  let host = sharedUsageTools.get(tools)
  if (host === undefined) {
    const owners = new Map()
    const shared = {
      ...definition,
      async execute(_args, exec) {
        const owner = owners.values().next().value
        if (owner === undefined) throw new Error('commandcode_usage is not currently enabled')
        return await owner.execute(_args, exec)
      },
    }
    const dispose = tools.register(shared)
    host = { owners, dispose }
    sharedUsageTools.set(tools, host)
  }
  host.owners.set(definition, definition)
  let released = false
  return () => {
    if (released) return
    released = true
    host.owners.delete(definition)
    if (host.owners.size === 0) {
      sharedUsageTools.delete(tools)
      try { host.dispose?.() } catch { /* tools registry may already be gone */ }
    }
  }
}

/** Cordis plugin name. */
export const name = 'dsh-commandcode'

const redactedText = (value, limit = 1000) => redactText(value, [], { limit })
const redactedErrorText = (error, limit = 1000) => redactText(error instanceof Error ? error.message : String(error), [], { limit })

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

/** Package name as the host's plugin manager knows it (may differ from the Cordis name). */
export const PLUGIN_PACKAGE_NAME = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name ?? name
  } catch {
    return name
  }
})()

/**
 * The row id this bundle's patch declares, for a context that cannot name it.
 *
 * This is the pairing key: the host half serves the settings section and the
 * browser half registers its card under it. Since dsh 0.1.7 a settings section
 * *is* a plugin entry, so the key is that entry's **row id** — `commandcode`,
 * exactly as `cordis.patch.yml` declares it — and not this package's name, which
 * is a different string used for a different purpose (the client module id, and
 * the `plugins.bundle.config` address).
 *
 * It is only a fallback because the profile owns the row: the mount reads the
 * real id off the fiber, reports it through the bridge, and the card rebinds to
 * whatever the host says. This constant is what a context with no fiber — a
 * programmatic mount, a test — binds to.
 */
export const SETTINGS_NS = 'commandcode'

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
  'defaultReasoningEffort',
  'maxContextWindow',
  'targetApiKeyEnv',
  'targetBaseURL',
  'targetCompat',
  'targetResponsesCompat',
  'targetAnthropicCompat',
  'pruneOtherPlans',
  'modelPreferences',
  'onlyFavorites',
  'autoEnableNewModels',
  'resilientModelRetries',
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
 * Validate an API key typed into the plugin card before it reaches the
 * credential store or an HTTP header. Mirrors DSH's normalizeApiKey: trim
 * surrounding whitespace, require a non-empty value made only of printable
 * ASCII without spaces, and cap the size so a pasted document cannot become a
 * surprise secret write. The normalized value is returned to the host caller
 * only; it is never echoed by the bridge.
 */
export function normalizeApiKeyInput(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'empty' }
  const value = raw.trim()
  if (value.length === 0) return { ok: false, reason: 'empty' }
  if (value.length > 16384 || !/^[\x21-\x7E]+$/.test(value)) return { ok: false, reason: 'illegalCharacters' }
  return { ok: true, value }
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

/** How often the opt-in stale-pricing loop re-reads its decision. */
export const PRICING_REFRESH_INTERVAL_MS = PRICING_REFRESH_COOLDOWN_MS

/**
 * Bounded, single-flight timer loop around `pricingRefreshDecision`.
 *
 * The loop owns only scheduling, the in-flight latch and one cooldown clock; it
 * performs no I/O itself. `refresh` is invoked only when the pure decision says
 * `refresh`, any failure is left at the caller's previous snapshot, and the
 * attempt timestamp is recorded before I/O so failures share the same cooldown.
 * `stop()` clears the one pending timer and prevents a completed in-flight
 * attempt from arming another one.
 */
export function createPricingRefreshLoop({
  shouldRun = () => true,
  capture = () => null,
  attemptKey = undefined,
  refresh,
  onError = () => {},
  now = Date.now,
  setTimeoutFn = (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimeoutFn = (handle) => globalThis.clearTimeout(handle),
  firstDelayMs = FIRST_SYNC_DELAY_MS,
  intervalMs = PRICING_REFRESH_INTERVAL_MS,
  maxAgeDays = PRICING_SNAPSHOT_MAX_AGE_DAYS,
  cooldownMs = PRICING_REFRESH_COOLDOWN_MS,
} = {}) {
  if (typeof refresh !== 'function') throw new TypeError('refresh must be a function')
  let stopped = false
  let timer
  let inFlight = false
  let task
  let lastAttemptAt
  let lastAttemptKey
  const delay = (value, fallback) => {
    const candidate = Number.isFinite(value) && value >= 0 ? value : fallback
    return Math.min(candidate, MAX_TIMER_DELAY_MS)
  }
  const trigger = () => {
    if (stopped) return Promise.resolve(undefined)
    if (typeof shouldRun === 'function' && shouldRun() !== true) return Promise.resolve(undefined)
    if (typeof attemptKey === 'function') {
      const key = attemptKey()
      if (key !== lastAttemptKey) { lastAttemptAt = undefined; lastAttemptKey = key }
    }
    const at = now()
    const decision = pricingRefreshDecision({
      capturedAt: capture(), now: at, maxAgeDays, lastAttemptAt, inFlight, cooldownMs,
    })
    if (decision?.action === 'wait' && decision.reason === 'in-flight') {
      return task ?? Promise.resolve(decision)
    }
    if (decision?.action !== 'refresh') return Promise.resolve(decision ?? undefined)
    inFlight = true
    lastAttemptAt = at
    task = (async () => {
      try {
        return await refresh({ at, decision })
      } catch (error) {
        try { onError(error) } catch { /* logging must not break the loop */ }
        return undefined
      } finally {
        inFlight = false
        task = undefined
      }
    })()
    return task
  }
  const schedule = (wait) => {
    if (stopped) return
    timer = setTimeoutFn(() => {
      timer = undefined
      if (stopped) return
      void trigger().finally(() => {
        if (!stopped) schedule(delay(intervalMs, PRICING_REFRESH_INTERVAL_MS))
      })
    }, delay(wait, firstDelayMs))
    timer?.unref?.()
  }
  return {
    trigger,
    start() {
      if (!stopped && timer === undefined) schedule(delay(firstDelayMs, FIRST_SYNC_DELAY_MS))
    },
    stop() {
      stopped = true
      if (timer !== undefined) {
        clearTimeoutFn(timer)
        timer = undefined
      }
    },
  }
}

/**
 * Read the capability catalog, following the selected tier's own page.
 *
 * The catalog is published on the GOAT and Pro pages and is identical on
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
      failures.push(redactedText(`${url}: ${redactedErrorText(error)}`))
    }
  }
  throw new Error(failures.join('; '))
}

const configSchema = Schema.object({
  apiKey: Schema.string()
    .role('secret')
    .description({
      zh: 'Command Code API Key。只写入 DSH 凭据库，保存后不回显。',
      en: 'Command Code API key. Stored only in DSH credentials and never shown again.',
    }),
  sourceURL: Schema.string()
    .default(DEFAULT_SOURCE_URL)
    .description('Live model list. Answers with { data: [...] }.'),
  catalogURL: Schema.string()
    .default(DEFAULT_CATALOG_URL)
    .description('Official plan page carrying the per-model capability catalog; a failure here degrades the sync instead of failing it.'),
  plan: Schema.union(SELECTABLE_PLANS)
    .default('goat')
    .description('Subscription tier to generate providers for. Tiers are cumulative: pro includes goat, max includes both. Go uses the experimental commandcode-go compatibility provider.'),
  targetApiKeyEnv: Schema.string()
    .role('credential-ref')
    .default(DEFAULT_API_KEY_ENV)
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
    .default(true)
    .description('Declare the common low/medium/high effort presets on models the catalog marks as reasoning. On by default; set false for the older off/medium-only map.'),
  defaultReasoningEffort: Schema.union(['auto', 'off', 'low', 'medium', 'high', 'max'])
    .default('medium')
    .description('Default effort written onto a route only when every published model on that route supports it. auto writes no default; mixed reasoning/non-reasoning routes keep the host default until per-model defaults are available.'),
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
  pricingRefreshEnabled: Schema.boolean()
    .default(false)
    .description('Refresh a stale official pricing snapshot in the background (14-day freshness, 6-hour retry cooldown). Off by default; only the public catalog is read and generated provider routes are never written.'),
  webSearch: Schema.boolean()
    .default(false)
    .description('Back the model-facing web_search tool with this account, so no separate search credential is needed.'),
  usageBaseURL: Schema.string()
    .default(DEFAULT_ALPHA_BASE_URL)
    .description('API root for the /alpha/* usage and search endpoints, distinct from the chat base.'),
  enableUsageTool: Schema.boolean()
    .default(true)
    .description('Register the commandcode_usage tool so a model can read the account itself.'),
  dashboardStyle: Schema.union(['terminal', 'segmented', 'gauge'])
    .default('terminal')
    .description('Presentation of the overview dashboard inside the sidebar workspace: terminal (stacked threshold rows + totals), segmented (three-column window board), or gauge (circular cycle instruments).'),
  showSidebarQuota: Schema.boolean()
    .default(true)
    .description('Show the compact account quota card above the sidebar footer. Turn off to hide it completely without affecting usage, models, or alerts.'),
  showComposerQuota: Schema.boolean()
    .default(true)
    .description('Show the compact Command Code usage reading in DSH’s public composer dock. Turn off to hide that reading without affecting the sidebar card, usage collection, models, or alerts.'),
  composerQuotaStyle: Schema.union(['inline', 'meters', 'pills'])
    .default('inline')
    .description('Presentation of the composer-dock usage reading: inline (compact text, default), meters (three tiny segmented readings) or pills (three tinted capsules). All fit the ambient single-line status strip.'),
  onboardingCompleted: Schema.boolean()
    .default(false)
    .description('Whether the one-time Command Code for DSH quick-start guide has been completed or skipped. It never gates functionality and can be reopened from the workspace header.'),
  sidebarQuotaStyle: Schema.union(['rows', 'rings', 'columns'])
    .default('rows')
    .description('Layout of the docked sidebar quota card: rows (detailed three-row bars, default), rings (three mini dials), or columns (shortest three-column summary). All are sized for the narrow sidebar.'),
  enableBridge: Schema.boolean()
    .default(true)
    .description('Serve the endpoints the settings card calls. On DSH 0.3 these routes require authentication and are admitted by the host WebServer/Connection trust fence, so a deployment reached by name works once that name is declared with dsh web --trusted-host.'),
  modelPreferences: Schema.dict(Schema.object({
  favorite: Schema.boolean(), hidden: Schema.boolean(),
  displayName: Schema.string(),
  reasoningPreset: Schema.union(REASONING_PRESETS),
    reasoningEfforts: Schema.union([Schema.const(false), Schema.dict(Schema.union([Schema.string(), Schema.const(null)]))]),
    contextWindow: Schema.number().step(1).min(1), maxTokens: Schema.number().step(1).min(1),
  })).default({}).description('Favorite, hide and configure individual models.'),
  onlyFavorites: Schema.boolean().default(false).description('Publish only favorite models.'),
  autoEnableNewModels: Schema.boolean().default(true)
    .description('Enable newly discovered models on later syncs. When off, a model not in the known snapshot stays disabled until explicitly enabled (hidden:false), which is never overwritten by catalog refreshes.'),
  zdrEnabled: Schema.boolean().default(false)
    .description({
      zh: '为 Command Code 请求开启 ZDR（x-cmd-zdr: 1）。默认关闭；模型能力未被明确声明时不会假设支持。ZDR 可能更贵，真实单价以 Studio 为准。',
      en: 'Enable ZDR for Command Code requests (x-cmd-zdr: 1). Off by default; model capability is never assumed. ZDR may cost more; actual unit prices are shown in Studio.',
    }),
  zdrModelExceptions: Schema.dict(Schema.union(['on', 'off'])).default({})
    .description({
      zh: '按模型覆盖 ZDR：on 强制发送请求头，off 强制关闭。键可用模型 id 或 provider/model。',
      en: 'Per-model ZDR overrides: on forces the request header, off forces it off. Keys may be a model id or provider/model.',
    }),
  goCompatKillSwitch: Schema.boolean().default(false)
    .description({
      zh: 'Go 实验兼容的总开关（kill switch）。开启后立即停用并注销 commandcode-go，释放后也不会自动恢复用户同意。',
      en: 'Operator kill switch for Go experimental compatibility. Turning it on immediately disables and unregisters commandcode-go; turning it off never restores consent by itself.',
    }),
  resilientModelRetries: Schema.boolean().default(true)
    .description('On hosts whose pi-ai profile supports retryPolicy, retry transient Command Code transport/timeout failures up to eight times with longer bounded backoff. Disable to use the DSH default five-retry policy.'),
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
  const zdrPolicy = validateZdrPolicy({ enabled: raw.zdrEnabled === true, exceptions: raw.zdrModelExceptions ?? {} }).config
  const number = (value, fallback, minimum) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback
  }
  const text = (value, fallback) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback)
  return {
    sourceURL: text(raw.sourceURL, DEFAULT_SOURCE_URL),
    catalogURL: text(raw.catalogURL, DEFAULT_CATALOG_URL),
    plan: SELECTABLE_PLANS.includes(raw.plan) ? raw.plan : 'goat',
    targetApiKeyEnv: text(raw.targetApiKeyEnv, DEFAULT_API_KEY_ENV),
    targetBaseURL: text(raw.targetBaseURL, DEFAULT_BASE_URL),
    targetCompat: raw.targetCompat,
    targetResponsesCompat: raw.targetResponsesCompat,
    targetAnthropicCompat: raw.targetAnthropicCompat,
    extraIds: Array.isArray(raw.extraIds) ? raw.extraIds.filter((id) => typeof id === 'string' && id.trim() !== '') : [],
    includeReasoningEfforts: raw.includeReasoningEfforts !== false,
    defaultReasoningEffort: ['auto', 'off', 'low', 'medium', 'high', 'max'].includes(raw.defaultReasoningEffort) ? raw.defaultReasoningEffort : 'medium',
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
    pricingRefreshEnabled: raw.pricingRefreshEnabled === true,
    webSearch: raw.webSearch === true,
    usageBaseURL: text(raw.usageBaseURL, DEFAULT_ALPHA_BASE_URL),
    enableUsageTool: raw.enableUsageTool !== false,
    enableBridge: raw.enableBridge !== false,
    modelPreferences: validateModelPreferences(raw.modelPreferences ?? {}),
    onlyFavorites: raw.onlyFavorites === true,
    autoEnableNewModels: raw.autoEnableNewModels !== false,
    zdrEnabled: zdrPolicy.enabled,
    zdrModelExceptions: zdrPolicy.exceptions,
    goCompatKillSwitch: raw.goCompatKillSwitch === true,
    resilientModelRetries: raw.resilientModelRetries !== false,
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
  /**
   * ZDR state for one generated route/model. Explicit capability declarations
   * win; when a user turns the global opt-in on and capability is unknown, the
   * request carries the header without claiming support for the model.
   */
  const zdrStateFor = (cfg, provider, model) => {
    const initial = resolveZdrState({
      provider, model, config: { enabled: cfg.zdrEnabled, exceptions: cfg.zdrModelExceptions },
    })
    if (cfg.zdrEnabled && initial.status === 'unknown' && initial.exception === null) {
      const optedIn = resolveZdrState({ provider, model, enabled: true, exception: 'on' })
      return { ...optedIn, capability: 'unknown', source: 'global' }
    }
    return initial
  }
  // Per-inference request-header waterfall exposed by llm-pi-ai. Only our
  // generated routes may receive the ZDR header; all other providers pass
  // through untouched and the listener stays synchronous.
  ctx.on?.('llm-pi-ai/request-headers', (request, headers, next) => {
    try {
      const provider = typeof request?.provider === 'string' ? request.provider : ''
      if (parseGeneratedKey(provider) !== undefined
        || accountPoolBundle?.host?.isInternalProvider?.(provider) === true) {
        const cfg = resolved()
        const zdr = zdrStateFor(cfg, provider, request?.model)
        if (zdr.sendHeader === true && headers !== null && typeof headers === 'object' && typeof headers.set === 'function') {
          headers.set('x-cmd-zdr', '1')
        }
      }
    } catch { /* ZDR is optional; never break an inference from this hook */ }
    return next()
  })
  const settingsService = () => ctx.get('settings')
  /** Optional HMR service, read from the root context Cordis 4 exposes by symbol. */
  const hmrService = () => (ctx[CORDIS_ROOT] ?? ctx).get?.('hmr') ?? ctx.get?.('hmr')
  const lifetime = new AbortController()
  let state = profileState(settingsService(), entryId)
  let goRuntimeBundle
  let accountPoolBundle
  ctx.effect(() => () => lifetime.abort(), 'dsh-commandcode: pending requests')
  ctx.effect(() => () => { void goRuntimeBundle?.runtime.dispose() }, 'dsh-commandcode: go compatibility runtime')
  ctx.effect(() => () => { accountPoolBundle?.host.dispose() }, 'dsh-commandcode: multi-account runtime')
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
   * `describe` supplies the writable flag and, when the provider offers one,
   * a masked preview for the card. The full value never leaves the host.
   */
  let keyVerification = null
  const keyState = async () => {
    const envName = resolved().targetApiKeyEnv
    const credentials = ctx.get('credentials')
    const describeKey = () => {
      if (credentials === undefined || credentials === null || typeof credentials.describe !== 'function') return undefined
      try { return Promise.resolve(credentials.describe(envName)).catch(() => undefined) } catch { return undefined }
    }
    const described = await describeKey()
    let resolvedKey
    let keyPreview
    if (credentials !== undefined && credentials !== null && typeof credentials.resolve === 'function') {
      try {
        const found = await credentials.resolve(envName)
        if (typeof found?.value === 'string' && found.value !== '') {
          resolvedKey = {
            source: found.source === 'env' || found.source === 'environment' ? 'environment' : 'credentials',
            fingerprint: configurationSignature([envName, found.value]),
          }
          // Never forward the host credential service's raw preview: some
          // providers return a long prefix plus hundreds of bullets. A fixed
          // prefix plus the last four characters fits every card and reveals
          // far less of the credential.
          if (resolvedKey.source === 'credentials') keyPreview = `••••${found.value.slice(-4)}`
        }
      } catch { /* fall through to the launch environment */ }
    }
    const ambient = process.env?.[envName]
    let configured = resolvedKey !== undefined
    let source = resolvedKey?.source ?? 'none'
    if (!configured && typeof ambient === 'string' && ambient !== '') {
      configured = true
      source = 'environment'
      resolvedKey = { source: 'environment', fingerprint: configurationSignature([envName, ambient]) }
    }
    if (!configured && described?.configured === true) {
      configured = true
      source = described.source === 'env' || described.source === 'environment' ? 'environment' : 'credentials'
    }
    const writable = typeof described?.writable === 'boolean'
      ? described.writable
      : typeof credentials?.set === 'function'
    const canClear = source === 'credentials' && writable && typeof credentials?.unset === 'function'
    const describedMask = typeof described?.masked === 'string' ? described.masked : ''
    const masked = keyPreview ?? (describedMask === '' ? undefined : '••••••••')
    const verified = keyVerification !== null && keyVerification.envName === envName
      && resolvedKey?.fingerprint === keyVerification.fingerprint ? keyVerification : null
    return {
      configured,
      source,
      envName,
      writable,
      canClear,
      ...masked === undefined ? {} : { masked },
      ...verified === null ? {} : { verifiedAt: verified.at, verifiedPlan: verified.plan, verifiedAccount: verified.account },
    }
  }

  /**
   * Store a user-supplied API key in DSH's credential store, never in this
   * plugin's settings section. The stored value outranks an environment
   * fallback of the same name, so the next request, usage read and search use
   * the new key without a restart.
   */
  const saveApiKey = async (raw, beforeWrite) => {
    const checked = normalizeApiKeyInput(raw)
    if (!checked.ok) {
      throw new SyncError(
        checked.reason === 'empty' ? 'api-key-empty' : 'api-key-invalid',
        checked.reason === 'empty'
          ? 'API Key cannot be empty'
          : 'API Key must contain only visible ASCII characters without spaces (at most 16384 characters)',
      )
    }
    const credentials = ctx.get('credentials')
    if (credentials === undefined || credentials === null || typeof credentials.set !== 'function') {
      throw new SyncError('credentials-unavailable', 'the DSH credential store is not available; the API key was not saved')
    }
    const envName = resolved().targetApiKeyEnv
    if (typeof credentials.describe === 'function') {
      let info
      try { info = await credentials.describe(envName) } catch { /* set below reports refusal */ }
      if (info?.writable === false) {
        throw new SyncError('credentials-read-only', 'the DSH credential store is read-only; the API key was not saved')
      }
    }
    if (typeof beforeWrite === 'function' && beforeWrite() !== true) {
      throw new SyncError('auth-cancelled', 'the browser authorization ended before its key was saved')
    }
    try {
      await credentials.set(envName, checked.value)
      keyVerification = null
    } catch (error) {
      throw new SyncError('credentials-write-failed', `the DSH credential store refused the API key${typeof error?.code === 'string' ? ` (${error.code})` : ''}`)
    }
    notifyGoRuntime()
    notifyAccountPool()
    const nextState = await keyState()
    // A stored key is useless if the provider routes were never published.
    // Detect the account's subscription tier from the new key first, so a
    // Go/Pro/Max key publishes its own tier instead of the pre-key default,
    // then fill the gap without blocking the save response on network work.
    if (resolved().autoSync === true) {
      void (async () => {
        try { await readUsage(undefined, lifetime.signal, { fresh: true }) }
        catch (error) {
          if (!lifetime.signal.aborted) {
            ctx.logger?.warn?.(`[${name}] tier detection after saving the API key failed: ${redactedErrorText(error)}`)
          }
        }
        if (lifetime.signal.aborted) return
        const providers = readPiAiValue(settingsService())?.providers ?? {}
        const routesMissing = ROUTE_ORDER.every((route) => providers[providerKey(resolved().plan, route)] === undefined)
        if (routesMissing) await autoSyncOnce({ sweep: false })
      })().catch((error) => {
        if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] auto-sync after saving the API key failed: ${redactedErrorText(error)}`)
      })
    }
    return nextState
  }

  /** Remove only the stored copy; an environment fallback may remain active. */
  const clearApiKey = async () => {
    const credentials = ctx.get('credentials')
    if (credentials === undefined || credentials === null || typeof credentials.unset !== 'function') {
      throw new SyncError('credentials-unavailable', 'the DSH credential store is not available; no stored API key was removed')
    }
    const envName = resolved().targetApiKeyEnv
    if (typeof credentials.describe === 'function') {
      let info
      try { info = await credentials.describe(envName) } catch { /* unset below reports refusal */ }
      if (info?.writable === false) {
        throw new SyncError('credentials-read-only', 'the DSH credential store is read-only; the stored API key was not removed')
      }
    }
    try {
      await credentials.unset(envName)
      keyVerification = null
    } catch (error) {
      throw new SyncError('credentials-clear-failed', `the DSH credential store refused to remove the API key${typeof error?.code === 'string' ? ` (${error.code})` : ''}`)
    }
    notifyGoRuntime()
    notifyAccountPool()
    return await keyState()
  }

  /**
   * Validate the active key against read-only account endpoints (no model
   * inference). A successful answer is bound to a hash of the env name and
   * key value, so replacing the key or changing the reference invalidates it.
   */
  const verifyApiKey = async () => {
    const envName = resolved().targetApiKeyEnv
    const report = await readUsage(undefined, lifetime.signal, { fresh: true })
    if (report?.blocked === 'invalid-key') {
      throw new SyncError('api-key-rejected', 'Command Code rejected this API key with HTTP 401/403')
    }
    if (report?.blocked === 'service-unavailable') {
      throw new SyncError('key-verify-unavailable', 'Command Code account endpoints are temporarily unavailable')
    }
    if (report?.blocked === 'network') {
      throw new SyncError('key-verify-network', 'Could not reach Command Code account endpoints')
    }
    if (report?.blocked === 'rate-limited') {
      throw new SyncError('key-verify-rate-limited', 'Command Code account endpoints are rate-limiting requests; try again shortly')
    }
    if (report?.blocked === 'quota-exhausted') {
      throw new SyncError('key-verify-quota-exhausted', 'Command Code account endpoints report exhausted quota or a required payment')
    }
    const hasIdentity = report?.account !== undefined || report?.plan !== undefined
      || report?.subscription !== undefined || report?.monthly !== undefined
    if (!hasIdentity) {
      throw new SyncError('key-verify-unavailable', 'Command Code did not return enough account data to verify this key')
    }
    const key = await resolveKey(envName)
    if (key === undefined) throw new SyncError(SYNC_CODES.noKey, `no "${envName}" credential is configured`)
    const plan = report.plan?.name ?? report.subscription?.title ?? null
    const account = report.account?.userName ?? report.account?.id ?? null
    keyVerification = {
      envName,
      fingerprint: configurationSignature([envName, key]),
      at: Date.now(),
      plan: typeof plan === 'string' && plan !== '' ? plan : null,
      account: typeof account === 'string' && account !== '' ? account : null,
    }
    return { ...(await keyState()), verified: true, verifiedAt: keyVerification.at,
      verifiedPlan: keyVerification.plan, verifiedAccount: keyVerification.account }
  }

  /**
   * Validate a browser-delivered key against read-only account endpoints
   * BEFORE replacing any existing stored credential. Only then store it and
   * bind the proof to its fingerprint; a rejected or unreachable key leaves
   * the previous credential untouched.
   */
  const acceptBrowserKey = async (credentials, gate) => {
    const isCurrent = () => gate === undefined || typeof gate.isCurrent !== 'function' || gate.isCurrent() === true
    const checked = normalizeApiKeyInput(credentials?.apiKey)
    if (!checked.ok) throw new SyncError('api-key-invalid', 'the browser callback did not carry a valid API key')
    const cfg = resolved()
    if (!URL.canParse(cfg.usageBaseURL) || !['http:', 'https:'].includes(new URL(cfg.usageBaseURL).protocol)) {
      throw new SyncError('usage-unavailable', 'usage endpoint is not a valid URL')
    }
    const operation = operationSignal(30_000, lifetime.signal)
    let report
    try {
      report = await usageReader.read(checked.value, cfg.usageBaseURL, operation.signal, { fresh: true })
    } catch (error) {
      if (error?.code === 'api-key-rejected') throw new SyncError('api-key-rejected', 'Command Code rejected this API key')
      throw new SyncError('usage-unavailable', 'could not verify the authorized API key against Command Code')
    } finally {
      operation.release()
    }
    if (report?.blocked === 'invalid-key') throw new SyncError('api-key-rejected', 'Command Code rejected this API key')
    if (report?.blocked || report?.blocked === undefined && !(report?.account || report?.plan || report?.subscription || report?.monthly)) {
      throw new SyncError('usage-unavailable', 'Command Code account endpoints could not verify this key')
    }
    if (!isCurrent()) throw new SyncError('auth-cancelled', 'the browser authorization ended before its key was saved')
    const saved = await saveApiKey(checked.value, isCurrent)
    const envName = resolved().targetApiKeyEnv
    const plan = report.plan?.name ?? report.subscription?.title ?? null
    const account = report.account?.userName ?? report.account?.id ?? credentials.userName ?? null
    keyVerification = {
      envName, fingerprint: configurationSignature([envName, checked.value]), at: Date.now(),
      plan: typeof plan === 'string' && plan !== '' ? plan : null,
      account: typeof account === 'string' && account !== '' ? account : null,
    }
    return saved
  }

  const browserAuth = new BrowserAuthManager({ onCredentials: acceptBrowserKey })
  ctx.effect(() => () => browserAuth.dispose(), 'dsh-commandcode: browser authorization listener')

  // ── sync ───────────────────────────────────────────────────────────────────
  let providerWriteActive = false
  let providerWritePending = Promise.resolve()
  let providersReady = Promise.resolve()
  let resolveSettingsReady
  const settingsReady = new Promise((resolve) => { resolveSettingsReady = resolve })
  const claimedKeys = new Set(ROUTE_ORDER.map((route) => providerKey(resolved().plan, route)))
  let activeLifecycle
  const claimPlan = (plan) => {
    const keys = ROUTE_ORDER.map((route) => providerKey(plan, route))
    for (const key of keys) claimedKeys.add(key)
    activeLifecycle?.claim(keys)
    activeLifecycle?.protect(keys)
  }
  ctx.inject(['settings'], (settingsCtx) => {
    state = profileState(settingsCtx.settings, entryId)
    const lifecycle = providerLifecycle(settingsCtx.settings, { keys: claimedKeys,
      protectionKeys: ROUTE_ORDER.map((route) => providerKey(resolved().plan, route)),
      hmr: hmrService })
    activeLifecycle = lifecycle
    providersReady = (async () => {
      // The sidecar load is asynchronous; claim persisted tiers only after it
      // resolves, or a plan already switched before this restart contributes
      // no keys to the cleanup set and its stale routes can never be pruned.
      await state.ready
      // A plan edited while the plugin was unloaded never went through
      // claimPlan(). Its generated routes are still ours to sweep/clean up, but
      // only the current tier should be protected from another row's cleanup.
      for (const tier of Object.keys(state.value.plans ?? {})) {
        // Includes retired tiers: a state file written by a release that still
        // published Go must let this release claim and clean those routes up.
        if (!GENERATED_PLANS.includes(tier)) continue
        const keys = ROUTE_ORDER.map((route) => providerKey(tier, route))
        for (const key of keys) claimedKeys.add(key)
        lifecycle.claim(keys)
      }
      resolveSettingsReady?.()
      await Promise.all([lifecycle.ready, state.ready])
    })().catch((error) => {
      resolveSettingsReady?.()
      ctx.logger?.warn?.(`[${name}] could not restore generated providers: ${redactedErrorText(error)}`)
    })
    const lifecycleLogger = ctx.logger
    ctx.effect(() => () => {
      lifetime.abort()
      // ConfigEditor holds the Loader/HMR lock while disabling this row.
      // Awaiting settings.mutate from its disposer would wait on that same
      // lock forever. Let disposal finish, then serialize cleanup behind any
      // write already in flight. Catch the whole task, including backup I/O.
      void providerWritePending.catch(() => {}).then(() => lifecycle.stop()).catch((error) => {
        const message = redactedText(`[${name}] could not remove generated providers; backup retained: ${lifecycle.failureMessage(error)}`)
        lifecycleLogger?.warn?.(message)
        // A disposed row's logger may no longer have a sink; keep failures visible.
        console.warn(message)
      })
    }, 'dsh-commandcode: generated providers')
  })
  ctx.on('llm/adapters-updated', () => {
    if (!lifetime.signal.aborted) void activeLifecycle?.restore().catch((error) => {
      ctx.logger?.warn?.(`[${name}] provider restore retry failed: ${redactedErrorText(error)}`)
    })
  })
  const withProviderWrite = async (operation) => {
    if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
    if (providerWriteActive) throw new SyncError('sync-busy', 'a provider sync or cleanup is already running; retry when it finishes')
    providerWriteActive = true
    try {
      // A timer armed while the loader is hot-replacing this row inherits
      // HMR's AsyncLocalStorage transaction marker. Awaiting inside that
      // context still counts as a nested transaction, so the settings write
      // is refused with "HMR transactions cannot be nested". Exit the marker
      // before waiting on lifecycle restore or touching another plugin's
      // settings section; direct bridge calls simply run the task unchanged.
      providerWritePending = outsideReload(hmrService, async () => {
        await providersReady
        if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
        return operation()
      })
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
  /** Which plan/catalogURL pair `lastFacts.catalog` describes. */
  let catalogFactsSignature = ''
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
  let catalogWarmupSignature = ''
  let catalogWarmupToken = 0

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
    const cfg = resolved()
    const key = configurationSignature([cfg.plan, cfg.catalogURL])
    if (lastFacts.catalog.length > 0 && catalogFactsSignature === key) return Promise.resolve()
    if (catalogWarmup !== undefined && catalogWarmupSignature === key) return catalogWarmup
    const token = ++catalogWarmupToken
    catalogWarmupSignature = key
    catalogWarmup = (async () => {
      const operation = operationSignal(CATALOG_WARMUP_TIMEOUT_MS)
      try {
        const read = await readCatalog({
          catalogURL: cfg.catalogURL,
          plan: cfg.plan,
          signal: operation.signal,
          cache: httpCache(`catalog:${cfg.plan}:${cfg.catalogURL}`),
        })
        const current = resolved()
        if (!operation.signal.aborted && token === catalogWarmupToken
          && configurationSignature([current.plan, current.catalogURL]) === key) {
          catalogFetchedAt = Date.now()
          lastFacts = { ...lastFacts, catalog: read.entries, at: Date.now(), catalogAt: catalogFetchedAt }
          catalogFactsSignature = key
        }
      } catch {
        /* an optional enrichment must never fail a status read */
      } finally {
        operation.release()
        if (token === catalogWarmupToken) {
          catalogWarmup = undefined
          catalogWarmupSignature = ''
        }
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
   * The Go tier's "sync".
   *
   * Go has no official Provider API route: generating `commandcode-go-*`
   * entries for the standard chat endpoints would only produce routes the
   * gateway answers with `403 upgrade_required`. The Go tier is therefore
   * served by the opt-in experimental `commandcode-go` adapter, and this path
   * refreshes that runtime and reports its verified model snapshot instead of
   * writing pi-ai providers or fetching the paid-tier catalog.
   */
  const performGoTierSync = async ({ dryRun = false, sweep = false } = {}) => {
    const { runtime } = await ensureGoRuntime()
    const status = await runtime.refresh()
    const cfg = resolved()
    const ready = isGoModelCatalogReady()
    const models = goProviderModels().map((model) => ({ ...model }))
    const registered = status.registered === true
    const diagnostics = []
    if (!ready) diagnostics.push('verified Go model catalog is not available; the Go provider has nothing to publish')
    else if (registered) diagnostics.push(`Go tier is served by the experimental ${GO_PROVIDER_ID} provider (${models.length} models registered).`)
    else if (status.killSwitch === true) diagnostics.push('Go experimental compatibility is disabled by the operator kill switch.')
    else if (status.allowed !== true) diagnostics.push('Go tier needs a confirmed Go account and explicit consent in Settings -> Go tier experimental compatibility (unofficial).')
    else diagnostics.push('Go experimental compatibility is enabled, but its provider is not registered; check the API key and host llm service.')
    const inventory = models.map((model) => ({
      ...model,
      route: GO_PLAN,
      selected: true,
      published: registered,
    }))
    const report = {
      plan: GO_PLAN,
      dryRun,
      catalog: { available: ready, entries: models.length, fetchedAt: Date.now() },
      live: models.length,
      counts: { [GO_PROVIDER_ID]: registered ? models.length : 0 },
      preview: {
        token: 'go-runtime',
        diff: { added: [], removed: [], updated: [], summary: { added: 0, removed: 0, updated: 0 } },
        preserved: [],
      },
      inventory,
      channels: [],
      diagnostics,
      ...lastUsage?.subscription === undefined ? {} : { subscription: lastUsage.subscription },
    }
    modelInventory = { plan: GO_PLAN, models: inventory }
    let pruned = []
    if (!dryRun) {
      await state.update((saved) => {
        saved.plans[GO_PLAN] = {
          ...saved.plans[GO_PLAN],
          generated: { [GO_PLAN]: models },
          inventory: {},
          knownModelIds: models.map((model) => model.id),
          syncedAt: Date.now(),
        }
        return saved
      })
      // The official Go docs page carries the same per-model pricing table and
      // peak/off-peak windows as the paid catalogs. Read it for economics only
      // (the Go model inventory stays the verified CLI snapshot above), so the
      // model list and overview can show peak windows/countdowns for Go too.
      if (!lifetime.signal.aborted) {
        const operation = operationSignal(SYNC_TIMEOUT_MS, lifetime.signal)
        try {
          const read = await readCatalog({
            catalogURL: cfg.catalogURL, plan: GO_PLAN, signal: operation.signal,
            cache: httpCache(`catalog:${GO_PLAN}:${cfg.catalogURL}`),
          })
          if (!operation.signal.aborted && Array.isArray(read.entries) && read.entries.length > 0) {
            const economics = catalogEconomics(read.entries)
            const capturedAt = Date.now()
            lastFacts = { apiList: [], catalog: read.entries, at: capturedAt, catalogAt: capturedAt }
            catalogFactsSignature = configurationSignature([GO_PLAN, cfg.catalogURL])
            await state.update((saved) => {
              const planState = saved.plans[GO_PLAN] ?? {}
              const facts = planState.facts !== null && typeof planState.facts === 'object' ? planState.facts : {}
              saved.plans[GO_PLAN] = {
                ...planState,
                economics,
                facts: { ...facts, catalog: read.entries, catalogAt: capturedAt, at: capturedAt },
              }
              return saved
            })
          }
        } catch (error) {
          ctx.logger?.warn?.(`[${name}] Go pricing catalog refresh failed: ${redactedErrorText(error)}`)
        } finally {
          operation.release()
        }
      }
      if (registered) {
        await alignDefaultModelForGo()
        await migrateGoSessions()
      }
      if (sweep && cfg.pruneOtherPlans === true && !lifetime.signal.aborted) {
        try {
          const sweepResult = await pruneGeneratedRoutes({
            settings: settingsService(), plan: GO_PLAN, keys: [...claimedKeys],
            cfg: resolved(),
            protectedKeys: activeLifecycle?.protectedKeys() ?? [],
            previousInventories: Object.fromEntries(Object.entries(state.value.plans).map(([plan, saved]) => [plan, saved.inventory ?? {}])),
          })
          pruned = sweepResult.removed
          if (sweepResult.removed.length > 0) {
            ctx.logger?.info?.(`[${name}] removed the routes of the previous tier: ${sweepResult.removed.join(', ')}`)
          }
          if (sweepResult.protected.length > 0) {
            diagnostics.push(`left in place because it is in use or has custom configuration: ${sweepResult.protected.join(', ')}`)
          }
        } catch (error) {
          diagnostics.push(redactedText(`the routes of the previous tier could not be removed (${redactedErrorText(error)})`))
        }
      }
    }
    report.pruned = pruned
    return report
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
    if (cfg.plan === GO_PLAN) return await performGoTierSync({ dryRun, sweep })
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
          redactedText(`could not read the model list from ${cfg.sourceURL}: ${redactedErrorText(error)}`),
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
        diagnostics.push(redactedText(`capability catalog could not be read (${redactedErrorText(error)})`))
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
      catalogFactsSignature = configurationSignature([cfg.plan, cfg.catalogURL])

      const { routes: discovered, diagnostics: built, channels, economics = {} } = buildEntries({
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
            return { ...model,
              // With no trustworthy catalog, carry over every capability the
              // previous generated profile already established; dropping the
              // window here would silently shrink a large-context model to the
              // route default on the next sync.
              ...old?.contextWindow !== undefined ? { contextWindow: old.contextWindow } : {},
              ...old?.maxTokens !== undefined ? { maxTokens: old.maxTokens } : {},
              ...old?.compat !== undefined ? { compat: structuredClone(old.compat) } : {},
              ...old?.input ? { input: old.input } : {},
              ...old?.reasoningEfforts === undefined ? {} : { reasoningEfforts: old.reasoningEfforts } }
          })
        }
        if (!Object.values(discovered).some((models) => models.length)) {
          throw new SyncError('catalog-unavailable', 'capability catalog is unavailable and no trusted model snapshot exists; retry discovery before creating providers')
        }
        diagnostics.push('only existing or explicitly added models were retained while tier information was unavailable')
      }
      const preserved = preserveModelOverrides(discovered, currentProviders, previous.inventory, cfg.plan)
      // State written before 0.10 had no explicit known snapshot. Its generated
      // snapshot is the safe equivalent: models already offered stay offered.
      const knownBefore = Array.isArray(previous.knownModelIds)
        ? previous.knownModelIds
        : [...new Set(Object.values(previous.generated ?? {}).flat().map((model) => model.id))]
      const autoDisabled = autoDisabledModelIds(preserved.routes, { preferences: cfg.modelPreferences,
        autoEnableNewModels: cfg.autoEnableNewModels, knownModelIds: knownBefore })
      const discoveredIds = [...new Set(Object.values(discovered).flat().map((model) => model.id))]
      // Turning the policy back on adopts every currently discovered model.
      // While it is off only explicit manual opt-ins join the known snapshot.
      const knownAfter = [...new Set([...knownBefore,
        ...discoveredIds.filter((id) => cfg.autoEnableNewModels || cfg.modelPreferences[id]?.hidden === false)])]
      const firstSeen = { ...(previous.firstSeen ?? {}) }
      const observedAt = Date.now()
      for (const id of discoveredIds) if (!Number.isFinite(firstSeen[id])) firstSeen[id] = observedAt
      const routes = applyModelPreferences(preserved.routes, { preferences: cfg.modelPreferences, onlyFavorites: cfg.onlyFavorites,
        maxContextWindow: cfg.maxContextWindow, autoEnableNewModels: cfg.autoEnableNewModels, knownModelIds: knownBefore })
      const protectedKeys = activeLifecycle?.protectedKeys() ?? []
      const routeConfig = {
        targetApiKeyEnv: cfg.targetApiKeyEnv,
        targetBaseURL: cfg.targetBaseURL,
        targetCompat: cfg.targetCompat,
        targetResponsesCompat: cfg.targetResponsesCompat,
        targetAnthropicCompat: cfg.targetAnthropicCompat,
        defaultReasoningEffort: cfg.defaultReasoningEffort,
        resilientModelRetries: cfg.resilientModelRetries,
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
          autoDisabled: autoDisabled.has(`${route}/${model.id}`),
          addedAt: firstSeen[model.id],
          ...economics[model.id] === undefined ? {} : { pricing: economics[model.id] },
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
          saved.plans[cfg.plan] = { ...saved.plans[cfg.plan], generated: discovered, inventory: routes, economics, knownModelIds: knownAfter, firstSeen, sourceSignature,
            facts: catalogAvailable || catalog.length > 0 ? lastFacts : previous.facts, syncedAt: Date.now() }
          if (cfg.modelChangeNotifications && previous.generated) {
            saved.notifications = appendNotifications(saved.notifications, modelChangeEvents(diffModels(previous.generated, discovered)))
          }
          return saved
        })
      } catch (error) { diagnostics.push(redactedText(`model state could not be saved: ${redactedErrorText(error)}`)) }
      notifyAccountPool()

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
          const detail = redactedErrorText(error)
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
            cfg: routeConfig,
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
          diagnostics.push(redactedText(`the routes of the previous tier could not be removed (${redactedErrorText(error)})`))
        }
      }

      return { ...report, diagnostics, routes: checkedRoutes, skipped: written.skipped, pruned }
    } finally {
      operation.release()
    }
  }
  /**
   * The coordinator sits outside withProviderWrite: it decides which request
   * runs next, merges repeats, restarts a stale run with the new configuration
   * and schedules bounded retries for transient background failures.
   */
  let nextAutoSyncAt = null
  const coordinator = new SyncCoordinator({
    execute: (options) => withProviderWrite(() => performSync(options)),
    isAutoSyncEnabled: () => resolved().autoSync === true,
    onAutoError: (error) => {
        ctx.logger?.warn?.(`[${name}] auto-sync retry failed: ${redactedErrorText(error)}`)
    },
  })
  ctx.effect(() => () => coordinator.dispose(), 'dsh-commandcode: sync coordinator')
  const syncOnce = (options = {}) => coordinator.run(options, { source: 'manual' })
  const autoSyncOnce = (options = {}) => coordinator.runAuto(options)
  const syncStatus = () => ({ ...coordinator.status(), nextAutoSyncAt })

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
    const throwIfCallerCancelled = () => {
      if (signal?.aborted !== true) return
      if (signal.reason !== undefined) throw signal.reason
      const error = new Error('usage read cancelled')
      error.name = 'AbortError'
      throw error
    }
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
        throwIfCallerCancelled()
        if (operation.signal.aborted || lifetime.signal.aborted) {
          throw new SyncError('account-changed', 'account configuration changed while reading usage; refresh the current account')
        }
        throw error
      }
      throwIfCallerCancelled()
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
        const planChanged = await alignPlanWithSubscription(report)
        notifyGoRuntime()
        if (planChanged && resolved().autoSync === true) {
          // A detected plan change is a real tier switch: sweep the old
          // tier's generated routes instead of leaving them behind for a Go
          // account to call the official Provider API and receive 403.
          void autoSyncOnce({ sweep: true }).catch((error) => {
            if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] auto-sync after tier detection failed: ${redactedErrorText(error)}`)
          })
        }
        const identity = configurationSignature([root, cfg.targetApiKeyEnv, key])
        const evaluated = evaluateAlerts(report, cfg.alertThresholds, state.value.lastAccountIdentity === identity ? state.value.alertState : {})
        await state.update((saved) => ({ ...saved, lastAccountIdentity: identity, alertState: evaluated.state,
          notifications: appendNotifications(saved.notifications, evaluated.events) })).catch((error) => {
          ctx.logger?.warn?.(`[${name}] could not persist quota notifications: ${redactedErrorText(error)}`)
        })
      }
      return report
    } finally {
      operation.release()
    }
  }

  /**
   * Read-only task accounting through public DSH session services. No prompt,
   * tool argument or stream body leaves this function: full logs stay inside
   * the host while only usage numbers, model ids and structural gap codes are
   * aggregated for the bridge.
   */
  /** Normalised catalog pricing, shared by sync, background refresh and cached fallback. */
  const catalogEconomics = (catalog) => {
    const economics = {}
    for (const entry of Array.isArray(catalog) ? catalog : []) {
      const pricing = pricingSnapshot(entry)
      if (pricing === undefined) continue
      for (const id of [entry?.apiId, entry?.id, entry?.slug]) {
        if (typeof id === 'string' && id !== '') economics[id] = pricing
      }
    }
    return economics
  }
  /** Fresh in-memory evidence only when it describes the current plan/catalog pair. */
  const pricingEvidenceAt = (cfg = resolved()) => {
    const saved = state.value.plans?.[cfg.plan]
    if (catalogFactsSignature === configurationSignature([cfg.plan, cfg.catalogURL])
      && Number.isFinite(lastFacts?.catalogAt) && lastFacts.catalogAt > 0) {
      return lastFacts.catalogAt
    }
    if (Number.isFinite(saved?.facts?.catalogAt) && saved.facts.catalogAt > 0) return saved.facts.catalogAt
    return saved?.syncedAt ?? null
  }
  /** Normalised catalog pricing, from the live matching catalog or persisted facts. */
  const economicsForPlan = (plan) => {
    const saved = state.value.plans?.[plan]
    const cfg = resolved()
    const liveCatalog = catalogFactsSignature === configurationSignature([plan, cfg.catalogURL])
      && Array.isArray(lastFacts?.catalog) && lastFacts.catalog.length > 0 ? lastFacts.catalog : undefined
    if (liveCatalog === undefined && saved?.economics && Object.keys(saved.economics).length > 0) return saved.economics
    return catalogEconomics(liveCatalog ?? saved?.facts?.catalog ?? [])
  }

  const readSessionUsage = async (request) => {
    const sessionId = typeof request?.sessionId === 'string' ? request.sessionId.trim() : ''
    const accountScope = request?.scope === 'all'
    const includeMinuteBuckets = request?.includeMinuteBuckets === true
    if (!accountScope && sessionId === '') throw new SyncError('session-usage-invalid', 'sessionId is required')
    const query = ctx.get('sessionQuery')
    if (!query || typeof query.traceSession !== 'function' || typeof query.readSession !== 'function') {
      throw new SyncError('session-usage-unavailable', 'DSH session history is not available in this deployment')
    }
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(accountScope ? 30_000 : 20_000) : undefined
    const gaps = []
    let ordered
    let targetId
    if (accountScope) {
      if (typeof query.listSessions !== 'function') throw new SyncError('session-usage-unavailable', 'DSH session listing is not available in this deployment')
      let records
      try { records = await query.listSessions(signal) } catch (error) {
        throw new SyncError('session-usage-unavailable', redactedText(`could not list sessions: ${redactedErrorText(error)}`))
      }
      const MAX_ACCOUNT_SESSIONS = 500
      ordered = []
      for (const record of Array.isArray(records) ? records.slice(0, MAX_ACCOUNT_SESSIONS) : []) {
        const rawId = record?.header?.id ?? record?.id
        const id = typeof rawId === 'string' ? rawId.trim() : ''
        if (id !== '') ordered.push({ id, role: 'main' })
      }
      if (Array.isArray(records) && records.length > MAX_ACCOUNT_SESSIONS) gaps.push({ code: 'session-usage-truncated', reason: 'session-limit', limit: MAX_ACCOUNT_SESSIONS, scope: 'account' })
      targetId = 'account'
    } else {
      let trace
      try {
        trace = await query.traceSession(sessionId, signal)
      } catch (error) {
      throw new SyncError('session-usage-unavailable', redactedText(`could not trace session ${sessionId}: ${redactedErrorText(error)}`))
      }
      if (trace.complete === false) gaps.push({ code: 'unresolved-lineage-parent', sessionId: trace.unresolvedParentId ?? null })
      ordered = [{ id: trace.target?.header?.id ?? trace.target?.id ?? sessionId, role: 'main' }]
      const MAX_SESSIONS = 64
      const visit = (nodes) => {
        for (const node of Array.isArray(nodes) ? nodes : []) {
          const record = node?.session ?? {}
          const header = record.header ?? record
          const rawId = header.id ?? record.id
          const id = typeof rawId === 'string' ? rawId.trim() : ''
          if (id === '') { gaps.push({ code: 'invalid-lineage-node' }); continue }
          if (header.origin !== 'subagent') {
            gaps.push({ code: 'non-subagent-descendant-skipped', sessionId: id, origin: header.origin ?? 'ordinary-fork' })
            continue
          }
          if (ordered.length >= MAX_SESSIONS) {
            gaps.push({ code: 'task-tree-truncated', limit: MAX_SESSIONS })
            continue
          }
          ordered.push({ id, role: 'subagent' })
          visit(node.descendants)
        }
      }
      visit(trace.descendants)
      targetId = trace.target?.header?.id ?? trace.target?.id ?? sessionId
    }
    const cfg = resolved()
    const saved = state.value.plans[cfg.plan]
    const economics = economicsForPlan(cfg.plan)
    const goEconomics = cfg.plan === GO_PLAN ? economics : economicsForPlan(GO_PLAN)
    const evidenceAt = pricingEvidenceAt(cfg)
    const startedAt = Date.now()
    // readSession clones the complete raw log on every call. Process one at a
    // time and fold accounting immediately, instead of retaining up to 500
    // complete clones until every read finishes. The budgets bound the wait
    // and cumulative work; hitting one marks coverage incomplete rather than
    // presenting a partial account total as complete. The first read is always
    // attempted so even a slow storage layer can report the newest session.
    const scanBudgetMs = accountScope ? 12_000 : 20_000
    const maxScanEvents = 300_000
    let sessionsRead = 0
    let eventsSeen = 0
    const sessionEconomics = (model, provider) => {
      if (typeof provider !== 'string') return undefined
      if (provider === GO_PROVIDER_ID || /^commandcode-go-/.test(provider)) return goEconomics[model]
      if (provider === MULTI_ACCOUNT_ROUTE_ID || provider.startsWith(`${MULTI_ACCOUNT_ROUTE_ID}-`)) return economics[model]
      return /^commandcode-(goat|pro|max)-/.test(provider) ? economics[model] : undefined
    }
    const accumulator = createSessionUsageAccumulator({ targetId, now: startedAt, gaps,
      includeMinuteBuckets,
      rateOf: sessionEconomics })
    for (let index = 0; index < ordered.length; index++) {
      const entry = ordered[index]
      if (index > 0 && Date.now() - startedAt >= scanBudgetMs) {
        accumulator.gap({ code: 'session-usage-truncated', reason: 'time-budget', scope: accountScope ? 'account' : 'task',
          limitMs: scanBudgetMs, sessionsRead, skippedSessions: ordered.length - index })
        break
      }
      if (index > 0 && eventsSeen >= maxScanEvents) {
        accumulator.gap({ code: 'session-usage-truncated', reason: 'event-budget', scope: accountScope ? 'account' : 'task',
          limitEvents: maxScanEvents, sessionsRead, skippedSessions: ordered.length - index })
        break
      }
      sessionsRead++
      try {
        let observed = await query.readSession(entry.id)
        const header = observed?.session ?? {}
        accumulator.add({ id: header.id ?? entry.id, role: entry.role, header, inheritedEventCount: observed?.inheritedEventCount, events: observed?.events })
        eventsSeen += Array.isArray(observed?.events) ? observed.events.length : 0
        // Drop the cloned log and its wrapper before the next read allocates.
        observed = undefined
      } catch (error) {
          accumulator.gap({ code: 'session-read-failed', sessionId: entry.id, role: entry.role, message: redactedErrorText(error) })
      }
    }
    const report = accumulator.finish()
    const priceFreshness = pricingFreshness(evidenceAt, { now: Date.now() })
    return { ...report, scope: accountScope ? 'account' : 'task',
      pricing: { ...report.pricing, source: 'official Command Code model catalog', plan: cfg.plan, evidenceAt,
        stale: priceFreshness.stale, staleAfterDays: priceFreshness.maxAgeDays,
        ageDays: priceFreshness.ageDays === null ? null : Math.round(priceFreshness.ageDays * 10) / 10 } }
  }

  // ── web search ─────────────────────────────────────────────────────────────
  let applySearchSelection = () => {}
  /** Re-applied on every volatile update, like the search selection. */
  let applyUsageTool = () => {}
  let applyBridge = () => {}
  /** Re-declares the dsh-TUI settings section when its credential ref changes. */
  let refreshTuiSettings = () => {}
  let searchReport = () => ({
    registered: false, enabled: false, selected: SEARCH_PROVIDER_ID, configured: undefined,
    rawWebSearch: false, plan: resolved().plan, providers: [],
  })
  let manageSearchProvider = async () => {
    throw new SyncError('web-unavailable', 'the DSH web service is not available in this deployment')
  }

  ctx.inject(['web', 'settings'], (webCtx) => {
    const web = webCtx.web
    const provider = makeSearchProvider({
      signal: lifetime.signal,
      isEnabled: () => resolved().webSearch === true,
      apiBase: () => resolved().usageBaseURL,
      keyEnv: () => resolved().targetApiKeyEnv,
      resolveKey,
    })
    // Multiple plugin rows share one global provider id. The shared facade is
    // registered once and delegates to a live enabled owner; this avoids
    // WEB_DUPLICATE_PROVIDER on a second row or overlapping HMR replacement.
    const disposeProvider = acquireSharedSearchProvider(web, provider)
    // DSH 0.3 reads `web.searchProvider` from its volatile settings config; the
    // old private `web.searchProviderId` field no longer exists. The controller
    // writes that public settings namespace and restores the previous
    // overridden value on unload.
    const select = makeSelectionController(webCtx.settings, {
      hmr: hmrService,
        onError: (error) => ctx.logger?.warn?.(`[${name}] could not update the web search provider selection: ${redactedErrorText(error)}`),
    })
    const sync = () => {
      try {
        void select(resolved().webSearch === true)
      } catch {
        /* a runtime whose selection cannot be written keeps its own choice */
      }
    }
    applySearchSelection = sync
    const providerList = () => {
      try {
        const listed = web.listProviders?.()?.search
        if (!Array.isArray(listed)) return []
        return listed.map((entry) => {
          const registered = web.searchProviders?.get?.(entry?.id)
          let available
          try {
            available = typeof registered?.available === 'function' ? registered.available() === true : undefined
          } catch { /* an optional availability probe must not break the catalog */ }
          return { ...entry, ...(available === undefined ? {} : { available }) }
        })
      } catch {
        return []
      }
    }
    const configuredProvider = () => {
      try {
        const descriptors = webCtx.settings.describe?.({ redactSecrets: true })
        const descriptor = Array.isArray(descriptors)
          ? descriptors.find((entry) => String(entry?.ns) === 'web')
          : undefined
        return descriptor?.value !== null && typeof descriptor?.value === 'object'
          ? descriptor.value.searchProvider
          : undefined
      } catch {
        return undefined
      }
    }
    searchReport = () => ({
      registered: true,
      enabled: resolved().webSearch === true,
      rawWebSearch: resolved().webSearch === true,
      plan: resolved().plan,
      selected: select.selected(),
      configured: configuredProvider(),
      providers: providerList(),
    })
    manageSearchProvider = async (body) => {
      if (body?.op === 'status') return { search: searchReport() }
      if (body?.op === 'set-provider') {
        const requested = typeof body.provider === 'string' ? body.provider.trim() : ''
        const wanted = requested === '' || requested === 'auto' ? undefined : requested
        const listed = providerList().find((entry) => entry?.id === wanted)
        if (wanted !== undefined && listed === undefined) {
          throw new SyncError('search-provider-unknown', `web search provider "${wanted}" is not registered in this deployment`)
        }
        if (wanted !== undefined && wanted !== SEARCH_PROVIDER_ID && listed?.available === false) {
          throw new SyncError('search-provider-unavailable', `web search provider "${wanted}" is not available; configure its credential first or choose automatic selection`)
        }
        if (wanted === SEARCH_PROVIDER_ID) {
          // Enabling the plugin toggle first makes the provider available and
          // lets the selection controller own the seat without a race with
          // this request's own volatile-update sync.
          if (resolved().webSearch !== true) {
            await withProviderWrite(() => mutateOwn(() => [{ op: 'set', path: ['webSearch'], value: true }]))
          }
          await select(true)
        } else {
          if (resolved().webSearch === true) {
            await withProviderWrite(() => mutateOwn(() => [{ op: 'set', path: ['webSearch'], value: false }]))
          }
          await select(false)
          await writeSearchProviderSelection(webCtx.settings, wanted, { hmr: hmrService })
        }
        return { search: searchReport() }
      }
      throw new TypeError('unknown web-search operation')
    }
    sync()
    // The web service registers a provider on its own fiber, so the returned
    // disposer is the only thing that unregisters it when this fiber unloads.
    webCtx.effect(() => () => {
      // A dependency can unload while the plugin and volatile listener remain.
      // Forget this injection's callbacks before touching the disappearing service.
      if (applySearchSelection === sync) {
        applySearchSelection = () => {}
        manageSearchProvider = async () => {
          throw new SyncError('web-unavailable', 'the DSH web service is not available in this deployment')
        }
        searchReport = () => ({
          registered: false, enabled: false, selected: undefined, configured: undefined,
          rawWebSearch: resolved().webSearch === true, plan: resolved().plan, providers: [],
        })
      }
      try {
        void select.dispose()
      } catch { /* the web runtime may already be gone */ }
      disposeProvider()
    }, 'dsh-commandcode: web search')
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
    refreshTuiSettings()
    applyBridge()
    coordinator.cancelRetryIfDisabled()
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
        const result = await autoSyncOnce({ sweep: false })
        // Report cached/restricted discovery even when the safe sync succeeds.
        if (result.catalog?.available === false) {
          ctx.logger?.warn?.(
            `[${name}] auto-sync used cached or restricted capabilities for the ${result.plan} tier because the catalog was unavailable; refresh once the catalog is reachable`,
          )
        }
      } catch (error) {
        if (error?.code === 'auto-sync-disabled' || error?.code === 'plugin-stopped') return
        ctx.logger?.warn?.(`[${name}] auto-sync failed: ${redactedErrorText(error)}`)
      }
    }
    /**
     * Schedule the next tick from the config as it stands *after* this one, so
     * a changed interval reaches the next wait rather than the one after it.
     */
    const schedule = (delay) => {
      nextAutoSyncAt = Date.now() + delay
      handle = setTimeout(async () => {
        if (stopped) return
        if (delay > MAX_TIMER_DELAY_MS) {
          schedule(delay - MAX_TIMER_DELAY_MS)
          return
        }
        nextAutoSyncAt = null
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
      nextAutoSyncAt = null
    }
  }, 'dsh-commandcode: auto-sync')

  // ── stale pricing snapshot refresh ────────────────────────────────────────
  /**
   * Read only the public capability/pricing catalog and persist the refreshed
   * pricing facts. This path deliberately does not fetch the live model list or
   * write generated provider routes: it repairs an expired price snapshot
   * without changing which models are published. A failed or empty read throws
   * into the loop's cooldown path and leaves the previous snapshot untouched.
   */
  const refreshPricingSnapshot = async () => {
    await state.ready
    if (lifetime.signal.aborted || resolved().pricingRefreshEnabled !== true) return false
    const cfg = resolved()
    const signature = configurationSignature([cfg.plan, cfg.catalogURL])
    const operation = operationSignal(SYNC_TIMEOUT_MS)
    try {
      const read = await readCatalog({
        catalogURL: cfg.catalogURL, plan: cfg.plan, signal: operation.signal,
        cache: httpCache(`catalog:${cfg.plan}:${cfg.catalogURL}`),
      })
      if (operation.signal.aborted || lifetime.signal.aborted) return false
      if (!Array.isArray(read.entries) || read.entries.length === 0) {
        throw new Error('pricing catalog refresh returned no model entries')
      }
      const current = resolved()
      if (configurationSignature([current.plan, current.catalogURL]) !== signature) return false
      const refreshedAt = Date.now()
      const savedPlan = state.value.plans?.[cfg.plan]
      const apiList = Array.isArray(lastFacts.apiList) && lastFacts.apiList.length > 0
        ? lastFacts.apiList : Array.isArray(savedPlan?.facts?.apiList) ? savedPlan.facts.apiList : []
      lastFacts = { apiList, catalog: read.entries, at: refreshedAt, catalogAt: refreshedAt }
      catalogFactsSignature = signature
      modelInventory = undefined
      try {
        await state.update((saved) => {
          const planState = saved.plans[cfg.plan] ?? {}
          const facts = planState.facts !== null && typeof planState.facts === 'object' ? planState.facts : {}
          saved.plans[cfg.plan] = {
            ...planState,
            economics: catalogEconomics(read.entries),
            facts: { ...facts, apiList, catalog: read.entries, at: refreshedAt, catalogAt: refreshedAt },
          }
          return saved
        })
      } catch (error) {
        ctx.logger?.warn?.(`[${name}] refreshed pricing snapshot could not be saved: ${redactedErrorText(error)}`)
      }
      return true
    } finally {
      operation.release()
    }
  }
  const pricingRefreshLoop = createPricingRefreshLoop({
    shouldRun: () => !lifetime.signal.aborted && resolved().pricingRefreshEnabled === true
      && !providerWriteActive && catalogWarmup === undefined,
    capture: () => pricingEvidenceAt(),
    attemptKey: () => configurationSignature([resolved().plan, resolved().catalogURL]),
    refresh: () => refreshPricingSnapshot(),
    onError: (error) => {
      if (!lifetime.signal.aborted) {
        ctx.logger?.warn?.(`[${name}] pricing snapshot refresh failed: ${redactedErrorText(error)}`)
      }
    },
  })
  ctx.effect(() => {
    let stopped = false
    void state.ready.then(() => {
      if (!stopped && !lifetime.signal.aborted) pricingRefreshLoop.start()
    }, () => {
      if (!stopped && !lifetime.signal.aborted) pricingRefreshLoop.start()
    })
    return () => {
      stopped = true
      pricingRefreshLoop.stop()
    }
  }, 'dsh-commandcode: stale pricing snapshot')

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
      if (wanted) dispose = acquireSharedUsageTool(toolsCtx.tools, definition)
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
    }, 'dsh-commandcode: usage tool')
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
      go: GO_PROVIDER_ID,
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
        catch (error) { if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] quota check failed: ${redactedErrorText(error)}`) }
        }
        if (!stopped && !lifetime.signal.aborted) schedule()
      }, 60000)
      timer.unref?.()
    }
    schedule()
    return () => { stopped = true; clearTimeout(timer) }
  }, 'dsh-commandcode: optional quota checks')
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
  /**
   * The plan tier confirmed by the account API, or undefined when the account
   * did not confirm one. Only `subscription.plan` that maps to a selectable
   * tier counts; unknown/conflicting/organization-unavailable answers never
   * silently switch the configuration.
   */
  const confirmedSubscriptionPlan = (report) => {
    const subscription = report?.subscription
    if (subscription === null || typeof subscription !== 'object') return undefined
    if (subscription.activePlanKnown === false || subscription.organizationSubscriptionUnavailable === true || subscription.tierKnown === false) return undefined
    const plan = typeof subscription.plan === 'string' ? subscription.plan : ''
    return SELECTABLE_PLANS.includes(plan) ? plan : undefined
  }
  /**
   * Keep the configured tier aligned with the account's confirmed plan so the
   * API key itself decides Go/GOAT/Pro/Max instead of a manual picker.
   */
  const alignPlanWithSubscription = async (report) => {
    const plan = confirmedSubscriptionPlan(report)
    if (plan === undefined || resolved().plan === plan) return false
    try {
      const result = await mutateOwn((cfg) => (cfg.plan === plan ? [] : [{ op: 'set', path: ['plan'], value: plan }]))
      if (result.changed === true) {
        ctx.logger?.info?.(`[${name}] account subscription is ${plan}; tier updated automatically`)
        return true
      }
    } catch (error) {
      ctx.logger?.warn?.(`[${name}] could not persist auto-detected tier ${plan}: ${redactedErrorText(error)}`)
    }
    return false
  }
  const goAccountInfo = async () => {
    await state.ready
    const pooled = selectedGoPoolAccount()
    if (pooled !== undefined) {
      const known = accountUsageByRef.get(pooled.credentialRef)
      if (known !== undefined) return known
      return (await probeAccountUsage(pooled.credentialRef, { fresh: true })).report
    }
    if (lastUsage !== undefined) return lastUsage
    return await readUsage(undefined, lifetime.signal)
  }
  /**
   * The enabled pool account for the selected Go tier, when multi-account is
   * on and the active tier is Go. The Go gate (consent prompt + registration)
   * must judge this account's report: the primary credential may belong to a
   * different tier (GOAT/Pro/Max), and judging it would hide the consent
   * prompt and leave the selected Go account unroutable.
   */
  function selectedGoPoolAccount() {
    if (state.value.multiAccountEnabled !== true || resolved().plan !== GO_PLAN) return undefined
    ensureAccountUsageLoaded()
    let pool = accountPoolBundle?.pool
    if (pool === undefined) {
      try {
        const restored = createAccountPool()
        restored.restore(state.value.accountPool)
        pool = restored
      } catch { return undefined }
    }
    return currentPoolAccount({ pool }, GO_PLAN)
  }
  /** Credential the single commandcode-go route should use under the same rule. */
  const goCredentialRef = () => selectedGoPoolAccount()?.credentialRef ?? resolved().targetApiKeyEnv
  /**
   * Go adapter catalog with shared context-window settings applied. The frozen
   * snapshot stays untouched; only the per-call catalog view is capped, so a
   * later settings change takes effect without rewriting verified metadata.
   */
  const goRuntimeModels = () => {
    const models = goProviderModelsWithCap(resolved().maxContextWindow)
    const economics = state.value?.plans?.[GO_PLAN]?.economics
    if (economics === null || typeof economics !== 'object') return models
    return models.map((model) => {
      const official = economics[model.id]?.name
      return typeof official === 'string' && official.trim() !== '' && official !== model.name
        ? { ...model, name: official } : model
    })
  }
  /**
   * Resolve the shared ZDR policy for a Go model so the independent adapter
   * uses the same `x-cmd-zdr` decision as generated routes.
   */
  const goZdrFor = (model, provider) => {
    try {
      return zdrStateFor(resolved(), typeof provider === 'string' && provider !== '' ? provider : GO_PROVIDER_ID, model).sendHeader === true
    } catch {
      return false
    }
  }
  const ensureGoRuntime = async () => {
    await settingsReady
    await state.ready
    if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
    if (goRuntimeBundle !== undefined) {
      goRuntimeBundle.guard.setKillSwitch(resolved().goCompatKillSwitch === true)
      return goRuntimeBundle
    }
    const guard = createGoCompatibilityGuard({
      state: state.value.goCompat,
      killSwitch: resolved().goCompatKillSwitch === true,
      now: () => new Date(),
    })
    const runtime = createGoRuntime({
      guard,
      getAccount: goAccountInfo,
      resolveApiKey: async () => await resolveKey(goCredentialRef()),
      // Checked only while account/consent/kill-switch gates already allow
      // registration; a missing or unreadable credential unregisters the route.
      hasCredential: async () => (await resolveKey(goCredentialRef())) !== undefined,
      // Verified snapshot from the official CLI /provider/v1/models?view=client
      // catalog filtered by Go plan access; see lib/go-models.js. Default-off
      // consent, Go-account and kill-switch gates still decide registration.
      models: () => goRuntimeModels(),
      zdr: goZdrFor,
      getLlm: () => ctx.get('llm'),
      saveState: async (next) => {
        await state.update((saved) => ({ ...saved, goCompat: structuredClone(next) }))
      },
    })
    goRuntimeBundle = { guard, runtime }
    return goRuntimeBundle
  }
  /**
   * Map a stale selection on one of our generated standard routes to the
   * experimental Go adapter. Non-Command-Code providers and an already-Go
   * selection are left untouched. The model id is preserved when the Go
   * catalog carries it; otherwise the first verified Go model is used.
   */
  const goModelSelection = (current, models = goProviderModels()) => {
    if (current === null || typeof current !== 'object') return null
    const provider = typeof current.provider === 'string' ? current.provider : ''
    if (provider === GO_PROVIDER_ID || parseGeneratedKey(provider) === undefined) return null
    if (!Array.isArray(models) || models.length === 0) return null
    const currentModel = typeof current.model === 'string' ? current.model : ''
    const chosen = models.find((model) => model.id === currentModel) ?? models[0]
    if (typeof chosen?.id !== 'string' || chosen.id === '') return null
    const wantedEffort = typeof current.reasoningEffort === 'string' ? current.reasoningEffort : undefined
    const effort = wantedEffort !== undefined && Array.isArray(chosen.reasoning) && chosen.reasoning.includes(wantedEffort) ? wantedEffort : undefined
    return { provider: GO_PROVIDER_ID, model: chosen.id, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
  }
  /**
   * When Go compatibility becomes active, retarget the host's default model
   * from our stale standard route (for example `commandcode-goat-autosync`)
   * to the experimental `commandcode-go` adapter. This is what makes a new
   * conversation work on a Go subscription instead of calling the official
   * Provider API and receiving `403 upgrade_required`.
   */
  const alignDefaultModelForGo = async () => {
    const service = ctx.get('agentDefaultModel')
    if (!service || typeof service.currentSelection !== 'function' || typeof service.saveSelection !== 'function') return false
    let current
    try { current = service.currentSelection() } catch { return false }
    const next = goModelSelection(current)
    if (next === null) return false
    try {
      await service.saveSelection(next)
      ctx.logger?.info?.(`[${name}] Go compatibility enabled; default model switched to ${next.provider}/${next.model}`)
      return true
    } catch (error) {
      ctx.logger?.warn?.(`[${name}] could not switch the default model to Go provider: ${redactedErrorText(error)}`)
      return false
    }
  }
  /**
   * A session keeps its own recorded model selection, so switching the
   * profile default does not update conversations that were already created
   * on an old GOAT/Pro/Max route. Append a durable model/selection event via
   * the live Agent (DSH's own API), preserving non-generated providers and an
   * already-Go selection. Never touch a session while a turn is running.
   */
  const migrateAgentToGo = (agent, models = goProviderModels()) => {
    if (!agent || agent.status === 'running' || agent.model === null || typeof agent.model !== 'object') return false
    if (typeof agent.model.current !== 'function' || typeof agent.model.select !== 'function') return false
    let current
    try { current = agent.model.current() } catch { return false }
    const next = goModelSelection(current, models)
    if (next === null) return false
    try {
      agent.model.select(next)
      const sessionId = agent.id ?? agent.session?.id ?? 'unknown'
      ctx.logger?.info?.(`[${name}] switched session ${sessionId} from ${current.provider}/${current.model} to ${next.provider}/${next.model}`)
      return true
    } catch (error) {
      ctx.logger?.warn?.(`[${name}] could not switch a session model to the Go provider: ${redactedErrorText(error)}`)
      return false
    }
  }
  const migrateGoSessions = async () => {
    const agents = ctx.get('agents')
    if (!agents || typeof agents.list !== 'function') return 0
    let migrated = 0
    const models = goProviderModels()
    for (const agent of agents.list()) {
      if (migrateAgentToGo(agent, models)) migrated += 1
    }
    if (migrated > 0) ctx.logger?.info?.(`[${name}] switched ${migrated} live session(s) from a stale standard route to ${GO_PROVIDER_ID}`)
    return migrated
  }
  /**
   * Clean stale GOAT/Pro/Max generated providers as soon as Go compatibility
   * becomes usable, not only on a manual sync. Without this a user who
   * accepts the Go prompt keeps seeing the old `Command | goat` groups and
   * models in the picker, and can accidentally pick a route the Go account
   * cannot call. Only generated routes this entry claimed are removed;
   * custom routes and routes still in use are reported and kept.
   */
  const pruneStaleRoutesForGo = async () => {
    const cfg = resolved()
    if (cfg.plan !== GO_PLAN || cfg.pruneOtherPlans !== true || lifetime.signal.aborted) return { removed: [], protected: [], error: null }
    await state.ready
    try {
      const result = await withProviderWrite(() => pruneGeneratedRoutes({
        settings: settingsService(), plan: GO_PLAN, keys: [...claimedKeys],
        cfg, protectedKeys: activeLifecycle?.protectedKeys() ?? [],
        previousInventories: Object.fromEntries(Object.entries(state.value.plans).map(([plan, saved]) => [plan, saved.inventory ?? {}])),
      }))
      if (result.removed.length > 0) ctx.logger?.info?.(`[${name}] removed stale generated routes for Go: ${result.removed.join(', ')}`)
      if (result.protected.length > 0) ctx.logger?.info?.(`[${name}] left generated routes in place because they are in use or custom: ${result.protected.join(', ')}`)
      return { removed: result.removed, protected: result.protected, error: null }
    } catch (error) {
      const message = redactedErrorText(error)
      ctx.logger?.warn?.(`[${name}] could not remove stale generated routes for Go: ${message}`)
      return { removed: [], protected: [], error: message }
    }
  }
  let goAgentMigrationQueue = Promise.resolve()
  const migrateAgentWhenReady = (agent, waitForRegistration = false) => {
    const run = goAgentMigrationQueue.catch(() => undefined).then(async () => {
      if (!agent || agent.status === 'running') return false
      if (state.value.goCompat?.enabled !== true) return false
      let bundle = goRuntimeBundle
      if (bundle === undefined) bundle = await ensureGoRuntime()
      let status = bundle.runtime.status()
      if (status.registered !== true && waitForRegistration) status = await bundle.runtime.refresh()
      if (status.registered !== true) return false
      return migrateAgentToGo(agent)
    })
    goAgentMigrationQueue = run.catch(() => undefined)
    return run
  }
  function notifyGoRuntime() {
    if (goRuntimeBundle === undefined) return
    goRuntimeBundle.guard.setKillSwitch(resolved().goCompatKillSwitch === true)
    void goRuntimeBundle.runtime.refresh().then(async (status) => {
      if (status?.registered === true) {
        await alignDefaultModelForGo()
        await migrateGoSessions()
        await pruneStaleRoutesForGo()
        notifyAccountPool()
        return status
      }
      return undefined
    }).catch((error) => {
      if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] Go compatibility refresh failed: ${redactedErrorText(error)}`)
    })
  }

  // ── multi-account runtime (default off; per-account usage/tier probe) ─────
  const ACCOUNT_USAGE_FIELDS = ['blocked', 'account', 'plan', 'subscription', 'credits', 'monthly', 'usage', 'fetchedAt', 'warnings']
  let accountUsageByRef = new Map()
  let accountUsageErrorByRef = new Map()
  let accountUsageLoaded = false
  const accountPlanSourceCache = new Map()

  const publicAccountUsage = (report) => {
    if (report === null || typeof report !== 'object') return null
    const out = {}
    for (const field of ACCOUNT_USAGE_FIELDS) {
      if (report[field] !== undefined) out[field] = structuredClone(report[field])
    }
    return out
  }

  const ensureAccountUsageLoaded = () => {
    if (accountUsageLoaded) return
    accountUsageLoaded = true
    const persisted = state.value.multiAccountUsage
    if (persisted === null || typeof persisted !== 'object' || Array.isArray(persisted)) return
    for (const [ref, report] of Object.entries(persisted)) {
      if (typeof ref !== 'string' || ref === '') continue
      const clean = publicAccountUsage(report)
      if (clean !== null) accountUsageByRef.set(ref, clean)
    }
  }

  const persistAccountUsage = async () => {
    const poolRefs = accountPoolBundle === undefined
      ? undefined
      : new Set(accountPoolBundle.pool.list().map((account) => account.credentialRef))
    const persisted = {}
    for (const [ref, report] of accountUsageByRef) {
      if (poolRefs !== undefined && !poolRefs.has(ref)) continue
      persisted[ref] = publicAccountUsage(report)
    }
    await state.update((saved) => ({ ...saved, multiAccountUsage: persisted }))
  }

  const confirmedAccountPlan = (report) => {
    const plan = confirmedSubscriptionPlan(report)
    if (plan !== undefined) return plan
    const tier = typeof report?.plan?.tier === 'string' ? report.plan.tier.toLowerCase() : ''
    return SELECTABLE_PLANS.includes(tier) ? tier : undefined
  }

  const accountPlanOfRef = (ref) => confirmedAccountPlan(accountUsageByRef.get(ref))
  const accountPlanForRef = (ref) => accountPlanOfRef(ref) ?? resolved().plan
  const currentPoolAccount = (bundle, plan = resolved().plan) => bundle.pool.list()
    .find((account) => account.enabled === true && accountPlanOfRef(account.credentialRef) === plan)

  const accountUsageBlockError = (report) => {
    const mapping = {
      'invalid-key': ['api-key-rejected', 'Command Code rejected this API key with HTTP 401/403'],
      'service-unavailable': ['key-verify-unavailable', 'Command Code account endpoints are temporarily unavailable'],
      network: ['key-verify-network', 'Could not reach Command Code account endpoints'],
      'rate-limited': ['key-verify-rate-limited', 'Command Code account endpoints are rate-limiting requests; try again shortly'],
      'quota-exhausted': ['key-verify-quota-exhausted', 'Command Code account endpoints report exhausted quota or a required payment'],
    }
    const item = typeof report?.blocked === 'string' ? mapping[report.blocked] : undefined
    return item === undefined ? undefined : new SyncError(item[0], item[1])
  }

  const readAccountUsageForRef = async (ref, { apiKey, fresh = true, signal } = {}) => {
    const cfg = resolved()
    const root = cfg.usageBaseURL
    if (!URL.canParse(root) || !['http:', 'https:'].includes(new URL(root).protocol)) {
      throw new SyncError('usage-misconfigured', `usage base ${JSON.stringify(root)} is not a valid URL`)
    }
    const key = typeof apiKey === 'string' && apiKey !== '' ? apiKey : await resolveKey(ref)
    if (key === undefined) throw new SyncError('account-key-missing', `no "${ref}" credential is configured`)
    const operation = operationSignal(60_000, signal)
    try {
      return await usageReader.read(key, root, operation.signal, { fresh })
    } finally {
      operation.release()
    }
  }

  const probeAccountUsage = async (ref, { apiKey, fresh = true } = {}) => {
    try {
      const report = publicAccountUsage(await readAccountUsageForRef(ref, { apiKey, fresh }))
      if (report === null) {
        const error = { code: 'account-usage-unavailable', at: Date.now() }
        accountUsageErrorByRef.set(ref, error)
        return { error }
      }
      accountUsageByRef.set(ref, report)
      accountUsageErrorByRef.delete(ref)
      return { report }
    } catch (error) {
      const record = {
        code: typeof error?.code === 'string' && error.code !== '' ? error.code : 'account-usage-unavailable',
        at: Date.now(),
      }
      accountUsageErrorByRef.set(ref, record)
      return { error: record }
    }
  }

  const verifyAccountUsage = async (ref, { apiKey } = {}) => {
    const result = await probeAccountUsage(ref, { apiKey, fresh: true })
    if (result.error !== undefined) {
      throw new SyncError(result.error.code, 'Could not read account identity and quota for this API key')
    }
    const blocked = accountUsageBlockError(result.report)
    if (blocked !== undefined) throw blocked
    const report = result.report
    const hasIdentity = report?.account !== undefined || report?.plan !== undefined
      || report?.subscription !== undefined || report?.monthly !== undefined || report?.credits !== undefined
    if (!hasIdentity) {
      throw new SyncError('key-verify-unavailable', 'Command Code did not return enough account data to verify this key')
    }
    return report
  }

  const accountUsageView = (ref) => ({
    usage: accountUsageByRef.get(ref) ?? null,
    usageError: accountUsageErrorByRef.get(ref) ?? null,
  })

  const goPoolSourceProfile = () => {
    const models = goProviderModels().map((model) => ({
      ...model,
      input: Array.isArray(model.inputModalities) ? [...model.inputModalities] : ['text'],
    }))
    if (models.length === 0) return undefined
    return {
      key: GO_PROVIDER_ID,
      profile: {
        displayName: GO_PROVIDER_NAME,
        api: 'commandcode-go',
        apiKeyEnv: resolved().targetApiKeyEnv,
        models,
      },
    }
  }

  /**
   * The single gate used by both registration and per-request routing for pool
   * Go accounts. `guard.canUse` checks the kill switch, a confirmed Go account,
   * a recorded consent AND that its consent/implementation/header versions are
   * still current (otherwise a re-consent is required). Never substitute the
   * persisted `enabled` flag for this decision.
   */
  const goAccountAllowed = (guard, accountInfo) => {
    if (!guard || typeof guard.canUse !== 'function' || accountInfo === undefined) return false
    try {
      return guard.canUse(accountInfo)?.allowed === true
    } catch {
      return false
    }
  }

  const standardSourceProfilesFromSettings = (plan) => {
    const providers = readPiAiValue(settingsService())?.providers
    if (providers === null || typeof providers !== 'object' || Array.isArray(providers)) return []
    const sources = []
    for (const route of ROUTE_ORDER) {
      const key = providerKey(plan, route)
      const profile = providers[key]
      if (profile !== null && typeof profile === 'object' && !Array.isArray(profile)
        && Array.isArray(profile.models) && profile.models.length > 0) {
        sources.push({ key, profile: structuredClone(profile) })
      }
    }
    return sources
  }

  const buildStandardAccountSources = async (plan, signal) => {
    const cfg = resolved()
    const signature = configurationSignature([
      plan, cfg.sourceURL, cfg.catalogURL, cfg.extraIds, cfg.includeReasoningEfforts,
      cfg.maxContextWindow, cfg.targetBaseURL, cfg.targetCompat, cfg.targetResponsesCompat,
      cfg.targetAnthropicCompat, cfg.defaultReasoningEffort, cfg.resilientModelRetries,
      cfg.modelPreferences, cfg.onlyFavorites, cfg.autoEnableNewModels, knownModelsFor(plan),
    ])
    const cached = accountPlanSourceCache.get(plan)
    if (cached?.signature === signature) return cached.sources
    const apiList = await fetchModelList(cfg.sourceURL, signal, httpCache(`account-models:${cfg.sourceURL}`))
    const read = await readCatalog({
      catalogURL: cfg.catalogURL, plan, signal,
      cache: httpCache(`account-catalog:${plan}:${cfg.catalogURL}`),
    })
    const built = buildEntries({
      apiList, catalog: read.entries, plan, extraIds: cfg.extraIds,
      includeReasoningEfforts: cfg.includeReasoningEfforts, maxContextWindow: cfg.maxContextWindow,
    })
    // The fallback path must honor the same publish policy as a real sync:
    // hidden models, onlyFavorites misses and auto-disabled newcomers are not
    // published just because no generated provider row exists yet.
    const preferredRoutes = applyModelPreferences(built.routes, {
      preferences: cfg.modelPreferences, onlyFavorites: cfg.onlyFavorites,
      maxContextWindow: cfg.maxContextWindow, autoEnableNewModels: cfg.autoEnableNewModels,
      knownModelIds: knownModelsFor(plan),
    })
    const routes = ROUTE_ORDER.filter((candidate) => (preferredRoutes[candidate]?.length ?? 0) > 0)
    if (routes.length === 0) return undefined
    const sources = routes.map((route) => ({
      key: providerKey(plan, route),
      profile: buildRouteProfile({
        key: providerKey(plan, route), route, entries: preferredRoutes[route], plan,
        cfg: {
          targetApiKeyEnv: cfg.targetApiKeyEnv, targetBaseURL: cfg.targetBaseURL,
          targetCompat: cfg.targetCompat, targetResponsesCompat: cfg.targetResponsesCompat,
          targetAnthropicCompat: cfg.targetAnthropicCompat, defaultReasoningEffort: cfg.defaultReasoningEffort,
          resilientModelRetries: cfg.resilientModelRetries,
        },
      }),
    }))
    accountPlanSourceCache.set(plan, { signature, sources })
    return sources
  }

  const accountPoolSourceProfiles = async (plan = resolved().plan, signal = lifetime.signal) => {
    if (plan === GO_PLAN) {
      const source = goPoolSourceProfile()
      return source === undefined ? [] : [source]
    }
    const sources = standardSourceProfilesFromSettings(plan)
    if (sources.length > 0) return sources
    return await buildStandardAccountSources(plan, signal) ?? []
  }

  const ensureAccountPoolRuntime = async () => {
    await state.ready
    ensureAccountUsageLoaded()
    if (lifetime.signal.aborted) throw new SyncError('plugin-stopped', 'plugin has been unloaded')
    if (accountPoolBundle !== undefined) return accountPoolBundle
    const llm = ctx.get('llm')
    const piAiProviders = ctx.get('piAiProviders')
    if (llm === undefined || llm === null || typeof llm.registerAdapter !== 'function' || typeof llm.stream !== 'function') {
      throw new SyncError('llm-unavailable', 'the host llm service is not available; multi-account routing stays off')
    }
    const pool = createAccountPool()
    if (state.value.accountPool !== undefined) {
      try {
        pool.restore(state.value.accountPool)
      } catch (error) {
        ctx.logger?.warn?.(`[${name}] saved multi-account pool was ignored: ${redactedErrorText(error)}`)
      }
    }
    const bundle = { enabled: state.value.multiAccountEnabled === true, pool, host: undefined }
    if (resolved().plan === GO_PLAN) {
      const goBundle = await ensureGoRuntime()
      await goBundle.runtime.refresh()
    }
    const host = createMultiAccountHost({
      pool,
      llm,
      piAiProviders,
      registerAccountRoute: (provider, wanted) => {
        if (wanted.profile?.api === 'commandcode-go') {
          const goBundle = goRuntimeBundle
          const accountInfo = accountUsageByRef.get(wanted.credentialRef) ?? lastUsage
          if (goBundle === undefined || !goAccountAllowed(goBundle.guard, accountInfo)) {
            const error = new Error('Command Code Go experimental provider is not allowed for this account; multi-account Go routes cannot register')
            error.code = 'GO_PROVIDER_UNAVAILABLE'
            throw error
          }
          const adapter = createGoProviderAdapter({
            providerId: provider,
            guard: goBundle.guard,
            getAccount: async () => accountUsageByRef.get(wanted.credentialRef) ?? await goAccountInfo(),
            resolveApiKey: async () => await resolveKey(wanted.credentialRef),
            models: () => isGoModelCatalogReady() ? goRuntimeModels() : [],
            zdr: goZdrFor,
          })
          const handle = llm.registerAdapter([provider], adapter)
          if (typeof handle !== 'function') {
            const error = new Error('host llm.registerAdapter did not return a disposer')
            error.code = 'REGISTRATION_FAILED'
            throw error
          }
          return handle
        }
        if (piAiProviders === undefined || piAiProviders === null || typeof piAiProviders.register !== 'function') {
          const error = new Error('host piAiProviders service is not available')
          error.code = 'PI_AI_UNAVAILABLE'
          throw error
        }
        return piAiProviders.register(provider, wanted.profile)
      },
      enabled: () => bundle.enabled === true,
      skipMissingCredentials: true,
      // The router resolves each selected account's reference before opening
      // the internal route. pi-ai resolves the same reference again for the
      // actual request; neither value is logged or returned.
      resolveApiKey: async (ref) => await resolveKey(ref),
      getSourceProfiles: () => accountPoolSourceProfiles(),
      getAccountSource: async (account) => {
        const plan = accountPlanForRef(account.credentialRef)
        // Automatic failover is same-plan only. Accounts for another tier stay
        // in the pool for switching, but are not registered on this composite
        // route until that tier becomes active.
        if (plan !== resolved().plan) return null
        if (plan === GO_PLAN) {
          const { guard } = await ensureGoRuntime()
          const accountInfo = accountUsageByRef.get(account.credentialRef) ?? await goAccountInfo()
          if (!goAccountAllowed(guard, accountInfo)) {
            const error = new Error('Command Code Go experimental provider is not allowed for this Go account')
            error.code = 'GO_PROVIDER_UNAVAILABLE'
            throw error
          }
          const source = goPoolSourceProfile()
          return source === undefined ? [] : [source]
        }
        const sources = await accountPoolSourceProfiles(plan)
        if (sources.length === 0) {
          const error = new Error(`No model source profile is available for Command Code ${plan} account`)
          error.code = 'SOURCE_PROFILE_UNAVAILABLE'
          throw error
        }
        return sources
      },
      resolveSourceModel: async (model, signal, source) => {
        if (typeof llm.resolveModelInfo !== 'function') {
          return undefined
        }
        try { return await llm.resolveModelInfo(source.key, model, signal) } catch { return undefined }
      },
      listSourceModels: async (source) => {
        if (typeof llm.listModels !== 'function') return undefined
        try {
          const listed = await llm.listModels(source.key)
          return Array.isArray(listed) ? listed : undefined
        } catch {
          return undefined
        }
      },
    })
    bundle.host = host
    accountPoolBundle = bundle
    return bundle
  }

  const persistAccountPool = async () => {
    const bundle = accountPoolBundle
    if (bundle === undefined) return
    await state.update((saved) => ({
      ...saved,
      accountPool: bundle.pool.serialize(),
      multiAccountEnabled: bundle.enabled === true,
    }))
  }

  const poolModelSelection = (current, models, reselectPool = false) => {
    if (current === null || typeof current !== 'object') return null
    const provider = typeof current.provider === 'string' ? current.provider : ''
    const alreadyPool = provider === MULTI_ACCOUNT_ROUTE_ID
    if (alreadyPool && reselectPool !== true) return null
    const ours = provider === GO_PROVIDER_ID || parseGeneratedKey(provider) !== undefined
    if (!(ours || alreadyPool) || !Array.isArray(models) || models.length === 0) return null
    const currentModel = typeof current.model === 'string' ? current.model : ''
    const chosen = models.find((model) => model?.id === currentModel) ?? models[0]
    if (typeof chosen?.id !== 'string' || chosen.id === '') return null
    if (alreadyPool && chosen.id === currentModel) return null
    // A provider-only switch (for example generated route -> composite route)
    // keeps the model id; carry a previously accepted effort only in that case.
    const compatibleEffort = chosen.id === currentModel
      && typeof current.reasoningEffort === 'string' && current.reasoningEffort !== ''
      ? { reasoningEffort: current.reasoningEffort } : {}
    return { provider: MULTI_ACCOUNT_ROUTE_ID, model: chosen.id, ...compatibleEffort }
  }

  /**
   * When the pool becomes active, retarget the default model (and idle
   * conversations) from our single-account Command Code providers to the
   * composite route. Unrelated user providers are never changed.
   */
  const activateAccountPool = async (options = {}) => {
    const outcome = { switched: 0, modelSwitch: null }
    const bundle = accountPoolBundle
    if (bundle === undefined || bundle.enabled !== true || bundle.host.status().registered !== true) return outcome
    let models = []
    try { models = await bundle.host.adapter.listModels(MULTI_ACCOUNT_ROUTE_ID) } catch { return outcome }
    if (!Array.isArray(models) || models.length === 0) return outcome
    const noteChange = (current, next) => {
      if (next === null) return
      if (current.provider !== next.provider || current.model !== next.model) {
        const fromModel = typeof current.model === 'string' ? current.model : null
        if (outcome.modelSwitch === null && typeof next.model === 'string') {
          outcome.modelSwitch = { from: fromModel, to: next.model, changed: fromModel !== next.model }
        }
      }
    }
    const service = ctx.get('agentDefaultModel')
    if (service && typeof service.currentSelection === 'function' && typeof service.saveSelection === 'function') {
      try {
        const current = service.currentSelection()
        const next = poolModelSelection(current, models, options.reselectPool === true)
        if (next !== null) {
          noteChange(current, next)
          await service.saveSelection(next)
          outcome.switched += 1
        }
      } catch (error) {
        ctx.logger?.warn?.(`[${name}] could not switch the default model to multi-account: ${redactedErrorText(error)}`)
      }
    }
    const agents = ctx.get('agents')
    if (agents && typeof agents.list === 'function') {
      for (const agent of agents.list()) {
        if (!agent || agent.status === 'running' || agent.model === null || typeof agent.model !== 'object') continue
        if (typeof agent.model.current !== 'function' || typeof agent.model.select !== 'function') continue
        try {
          const current = agent.model.current()
          const next = poolModelSelection(current, models, options.reselectPool === true)
          if (next !== null) {
            noteChange(current, next)
            agent.model.select(next)
            outcome.switched += 1
          }
        } catch (error) {
          ctx.logger?.warn?.(`[${name}] could not switch a session model to multi-account: ${redactedErrorText(error)}`)
        }
      }
    }
    return outcome
  }

  const resyncAccountPool = async () => {
    if (accountPoolBundle === undefined) return
    try {
      await accountPoolBundle.host.sync()
    } catch (error) {
      if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] multi-account refresh failed: ${redactedErrorText(error)}`)
    }
  }
  function notifyAccountPool() {
    void resyncAccountPool()
  }

  const readDisplayUsage = async (base) => {
    await state.ready
    const override = typeof base === 'string' && base.trim() !== '' ? base.trim() : undefined
    if (state.value.multiAccountEnabled !== true
      || (override !== undefined && override !== resolved().usageBaseURL)) {
      return await readUsage(base, undefined, { fresh: true })
    }
    let bundle
    try { bundle = await ensureAccountPoolRuntime() } catch { return await readUsage(base, undefined, { fresh: true }) }
    ensureAccountUsageLoaded()
    const selected = currentPoolAccount(bundle)
    if (selected === undefined) return await readUsage(base, undefined, { fresh: true })
    const probe = await probeAccountUsage(selected.credentialRef, { fresh: true })
    if (probe.report === undefined) {
      throw new SyncError(
        probe.error?.code ?? 'account-usage-unavailable',
        'Could not read the quota of the selected multi-account entry',
      )
    }
    if (probe.report.blocked === undefined && selected.status?.state === 'unauthorized') {
      try {
        bundle.pool.reset(selected.id)
        await persistAccountPool()
      } catch { /* the account may have been removed while the probe was in flight */ }
    }
    await persistAccountUsage().catch((error) => {
      ctx.logger?.warn?.(`[${name}] could not persist multi-account usage snapshots: ${redactedErrorText(error)}`)
    })
    if (resolved().plan === GO_PLAN) notifyGoRuntime()
    return probe.report
  }

  const diagnosticJobs = new Map()
  const knownModelsFor = (plan) => {
    const saved = state.value.plans?.[plan]
    return Array.isArray(saved?.knownModelIds)
      ? saved.knownModelIds
      : [...new Set(Object.values(saved?.generated ?? {}).flat().map((model) => model.id))]
  }
  const managementState = () => {
    const cfg = resolved()
    const saved = state.value.plans[cfg.plan]
    const inventory = saved?.generated ?? {}
    const selected = inventoryFromProviders(readPiAiValue(settingsService())?.providers, cfg.plan)
    const knownModelIds = knownModelsFor(cfg.plan)
    const firstSeen = saved?.firstSeen ?? {}
    const economics = economicsForPlan(cfg.plan)
    const variant = lastUsage?.monthly ?? lastUsage?.subscription
    const pricingAt = pricingEvidenceAt(cfg)
    const freshness = pricingFreshness(pricingAt)
    const discovered = (modelInventory?.plan === cfg.plan ? modelInventory.models : Object.entries(inventory).flatMap(([route, models]) => models.map((model) => ({ ...model, route }))))
      .map((model) => ({ ...model,
        ...(typeof economics[model.id]?.name === 'string' && economics[model.id].name.trim() !== ''
          ? { name: economics[model.id].name } : {}),
        addedAt: model.addedAt ?? firstSeen[model.id],
        ...model.pricing === undefined && economics[model.id] !== undefined ? { pricing: economics[model.id] } : {} }))
    const autoDisabled = autoDisabledModelIds(Object.fromEntries(ROUTE_ORDER.map((route) => [route, discovered.filter((model) => model.route === route)])), {
      preferences: cfg.modelPreferences, autoEnableNewModels: cfg.autoEnableNewModels, knownModelIds,
    })
    const zdrPolicy = {
      enabled: cfg.zdrEnabled, exceptions: cfg.zdrModelExceptions,
      priceNotice: ZDR_PRICE_NOTICE, status: cfg.zdrEnabled ? 'on' : 'off', capability: 'unknown',
    }
    return {
      plan: cfg.plan, preferences: cfg.modelPreferences, onlyFavorites: cfg.onlyFavorites, autoEnableNewModels: cfg.autoEnableNewModels,
      credentialRef: cfg.targetApiKeyEnv,
      alertThresholds: cfg.alertThresholds, modelChangeNotifications: cfg.modelChangeNotifications,
      contextOptions: { recoverUpstreamOverflow: cfg.recoverUpstreamOverflow, contextGuardRatio: cfg.contextGuardRatio,
        maxContextWindow: cfg.maxContextWindow },
      pricingContext: { plan: cfg.plan, capturedAt: pricingAt, currency: 'USD',
        staleAfterDays: freshness.maxAgeDays, stale: freshness.stale,
        ageDays: freshness.ageDays === null ? null : Math.round(freshness.ageDays * 10) / 10,
        basis: 'typical turn: 1K input + 44K cache read + 450 output; 1.00× ≈ 50,000 turns of the model monthly value' },
      models: discovered
        .map((model) => ({ ...model, preference: cfg.modelPreferences[model.id] ?? {},
          zdrStatus: zdrStateFor(cfg, ROUTE_ORDER.includes(model.route) ? providerKey(cfg.plan, model.route) : '', model.id).status,
          ...model.pricing === undefined ? {} : (() => {
            const at = Date.now()
            const rate = quotaBurnRate(model.pricing, { monthlyValue: modelPlanValue(cfg.plan, variant, model.pricing.name), at })
            const peak = peakState(model.pricing, { at })
            return {
              ...rate === undefined ? {} : { quotaRate: rate },
              ...peak === undefined ? {} : { peak },
            }
          })(),
          autoDisabled: autoDisabled.has(`${model.route}/${model.id}`),
          selected: !cfg.modelPreferences[model.id]?.hidden && !autoDisabled.has(`${model.route}/${model.id}`)
            && (!cfg.onlyFavorites || cfg.modelPreferences[model.id]?.favorite === true),
          published: cfg.plan === GO_PLAN
            ? goRuntimeBundle?.runtime?.status?.()?.registered === true
            : (selected[model.route] ?? []).some((entry) => entry.id === model.id) })),
      notifications: state.value.notifications, persistence: { persistent: state.persistent, error: state.error },
      syncedAt: saved?.syncedAt ?? null,
      syncStatus: syncStatus(),
      zdr: zdrPolicy,
    }
  }
  const auxiliaryModelSection = () => {
    const settings = settingsService()
    if (!settings || typeof settings.describe !== 'function') return undefined
    try {
      return settings.describe({ redactSecrets: true }).find((item) => String(item?.ns) === 'auxiliary-model')
    } catch {
      return undefined
    }
  }
  const dedupeCandidateModels = (models) => {
    const seen = new Set()
    const out = []
    for (const model of models) {
      if (typeof model?.id !== 'string' || model.id === '' || seen.has(model.id)) continue
      seen.add(model.id)
      out.push({ id: model.id, name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id })
    }
    return out
  }
  /**
   * Models this plugin can actually serve right now:
   * - an active composite route returns exactly the catalog it is registered
   *   for (already de-duplicated across protocols);
   * - the Go provider only lists its confirmed catalog while the consent-gated
   *   runtime is registered and the verified catalog is ready;
   * - generated routes only count models marked `published` by the live provider
   *   rows. Hidden, auto-disabled, onlyFavorites misses and unsynced models are
   *   never candidates. Prefer the OpenAI/chat route, then the other protocols.
   */
  const commandCodeModelCandidates = async () => {
    const plan = resolved().plan
    if (accountPoolBundle?.enabled === true && accountPoolBundle.host?.status?.().registered === true) {
      let listed = []
      try { listed = await accountPoolBundle.host.adapter.listModels(MULTI_ACCOUNT_ROUTE_ID) } catch { listed = [] }
      return { provider: MULTI_ACCOUNT_ROUTE_ID, models: dedupeCandidateModels(Array.isArray(listed) ? listed : []) }
    }
    if (plan === GO_PLAN) {
      const registered = goRuntimeBundle?.runtime?.status?.()?.registered === true
      if (!registered || !isGoModelCatalogReady()) return { provider: GO_PROVIDER_ID, models: [] }
      return { provider: GO_PROVIDER_ID, models: dedupeCandidateModels(goRuntimeModels()) }
    }
    const discovered = managementState().models
    for (const route of ROUTE_ORDER) {
      const models = dedupeCandidateModels(discovered.filter((model) => model.route === route && model.published === true))
      if (models.length > 0) return { provider: providerKey(plan, route), models }
    }
    return { provider: providerKey(plan, 'openai'), models: [] }
  }
  const auxiliaryModelStatus = async () => {
    const settings = settingsService()
    const section = auxiliaryModelSection()
    if (!section) return { available: false, reason: 'unavailable' }
    const target = await commandCodeModelCandidates()
    return {
      available: true,
      writable: settings?.writable !== false,
      current: section.value?.model ?? 'automatic',
      reasoningEffort: typeof section.value?.reasoningEffort === 'string' ? section.value.reasoningEffort : null,
      provider: target.provider,
      models: target.models,
    }
  }
  const writeAuxiliaryModel = async (model) => {
    const settings = settingsService()
    if (!settings) {
      throw new SyncError('settings-unavailable', 'DSH auxiliary model settings are not available')
    }
    if (settings.writable === false) {
      throw new SyncError(SYNC_CODES.readOnly, 'DSH settings are not writable')
    }
    let value
    if (model === 'automatic') value = 'automatic'
    else if (model !== null && typeof model === 'object' && !Array.isArray(model)
      && typeof model.provider === 'string' && model.provider !== ''
      && typeof model.model === 'string' && model.model !== '') {
      value = { provider: model.provider, model: model.model }
    } else {
      throw new TypeError('auxiliary model must be automatic or { provider, model }')
    }
    const before = auxiliaryModelSection()
    if (!before) throw new SyncError('settings-unavailable', 'DSH auxiliary model settings are not available')
    if (value !== 'automatic') {
      const current = before.value?.model
      // Re-selecting an existing selection from another provider is a no-op
      // that must stay writable; any new fixed choice must be one of the
      // models this plugin actually publishes right now.
      const unchanged = current !== null && typeof current === 'object'
        && current.provider === value.provider && current.model === value.model
      if (!unchanged) {
        const target = await commandCodeModelCandidates()
        const available = target.provider === value.provider
          && target.models.some((entry) => entry.id === value.model)
        if (!available) {
          throw new SyncError('auxiliary-model-unavailable', 'the selected model is not served by a published Command Code route')
        }
      }
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const section = auxiliaryModelSection()
      if (!section) throw new SyncError('settings-unavailable', 'DSH auxiliary model settings are not available')
      try {
        await settings.mutate('auxiliary-model', [{ op: 'set', path: ['model'], value }], section.revision)
        return await auxiliaryModelStatus()
      } catch (error) {
        if (error?.code !== 'SETTINGS_CONFLICT' || attempt === 1) throw error
      }
    }
    return await auxiliaryModelStatus()
  }
  /**
   * Onboarding step 3 chooses one Command Code model as DSH's default for new
   * conversations. It uses the same generated or composite route the plugin
   * publishes, and never accepts an arbitrary provider from the client.
   */
  const defaultModelStatus = async () => {
    const service = ctx.get('agentDefaultModel')
    const available = Boolean(service && typeof service.currentSelection === 'function' && typeof service.saveSelection === 'function')
    let current = null
    if (service && typeof service.currentSelection === 'function') {
      try {
        const value = service.currentSelection()
        if (value !== null && typeof value === 'object') {
          current = {
            provider: typeof value.provider === 'string' ? value.provider : '',
            model: typeof value.model === 'string' ? value.model : '',
          }
        }
      } catch { /* a host without a readable default leaves the step incomplete */ }
    }
    const target = await commandCodeModelCandidates()
    const preferred = ['deepseek/deepseek-v4.1-flash', 'deepseek/deepseek-v4.1-flash-fast']
      .map((id) => target.models.find((model) => model.id === id))
      .find(Boolean) ?? target.models[0]
    const recommended = preferred === undefined
      ? null
      : { provider: target.provider, model: preferred.id, name: preferred.name }
    const selected = current !== null
      && current.provider === target.provider
      && target.models.some((model) => model.id === current.model)
    const selectedName = selected
      ? (target.models.find((model) => model.id === current.model)?.name ?? current.model)
      : null
    return { available, selected, current, recommended, selectedName }
  }
  const selectDefaultModel = async () => {
    const service = ctx.get('agentDefaultModel')
    if (!service || typeof service.currentSelection !== 'function' || typeof service.saveSelection !== 'function') {
      throw new SyncError('default-model-unavailable', 'DSH default model settings are not available')
    }
    const status = await defaultModelStatus()
    if (!status.recommended) {
      throw new SyncError('default-model-unavailable', 'no published Command Code model is available to select')
    }
    const next = { provider: status.recommended.provider, model: status.recommended.model }
    let before = null
    try { before = service.currentSelection() } catch { before = null }
    // A provider-only switch keeps the model id, so carry an effort the user
    // already accepted for that model. A different model keeps the host's
    // existing behavior of dropping the stale effort.
    if (before !== null && typeof before === 'object' && before.model === next.model
      && typeof before.reasoningEffort === 'string' && before.reasoningEffort !== '') {
      next.reasoningEffort = before.reasoningEffort
    }
    await service.saveSelection(next)
    const after = await defaultModelStatus()
    if (after.selected !== true || after.current?.provider !== next.provider || after.current?.model !== next.model) {
      // Without a configuration editor the official service resolves without
      // writing anything. Never report a successful selection in that case.
      throw new SyncError('default-model-unavailable', 'DSH did not persist the default model selection')
    }
    return after
  }
  const hostUpdateService = () => createHostUpdates(ctx.get('pluginManager'), {
    name: PLUGIN_PACKAGE_NAME, currentVersion: PLUGIN_VERSION,
  })
  const manage = async (body) => {
    await state.ready
    const action = body.action
    if (action === 'state') return managementState()
    if (action === 'auxiliary-model') {
      if (body.op === 'status') return await auxiliaryModelStatus()
      if (body.op === 'set') return await writeAuxiliaryModel(body.model)
      throw new TypeError('unknown auxiliary-model operation')
    }
    if (action === 'default-model') {
      if (body.op === 'status') return await defaultModelStatus()
      if (body.op === 'set') return await selectDefaultModel()
      throw new TypeError('unknown default-model operation')
    }
    if (action === 'api-key') {
      // Write-only: the request carries the key one way, and the response is
      // the same redacted status `describe` reports. It never echoes the value.
      if (body.op === 'save') return await saveApiKey(body.apiKey)
      if (body.op === 'clear') return await clearApiKey()
      if (body.op === 'verify') return await verifyApiKey()
      throw new TypeError('unknown api-key operation')
    }
    if (action === 'browser-auth') {
      if (body.op === 'start') return await browserAuth.start()
      if (body.op === 'cancel') return { status: 'cancelled', cancelled: browserAuth.cancel(typeof body.attemptId === 'string' ? body.attemptId : '') }
      if (body.op === 'current') {
        const status = browserAuth.current()
        return status.status === 'succeeded' ? { ...status, key: await keyState() } : status
      }
      if (body.op === 'status') {
        const status = browserAuth.status(typeof body.attemptId === 'string' ? body.attemptId : '')
        // Only the redacted key-state fields cross the bridge; the callback's
        // credential payload never enters this response.
        return status.status === 'succeeded' ? { ...status, key: await keyState() } : status
      }
      throw new TypeError('unknown browser-auth operation')
    }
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
      if (!['contextWindow', 'maxTokens', 'reasoningEfforts', 'displayName'].includes(key)) throw new TypeError('invalid preference field removal')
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
    if (action === 'web-search') return await manageSearchProvider(body)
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
    // Host-owned update discovery and replacement. Only registry-installed
    // bundles are offered; the host performs rollback when its update fails.
    if (action === 'host-update-state') return await hostUpdateService().state()
    if (action === 'host-update-apply') {
      const version = typeof body.version === 'string' ? body.version.trim() : ''
      if (version === '' || version.length > 80) throw new TypeError('version is required')
      // `apply()` uses `ok` for its own outcome, which would collide with the
      // bridge's `{ ok, value }` envelope. Keep it inside a named field so a
      // failed update with restore details reaches the card instead of being
      // collapsed into a bridge error.
      return { update: await hostUpdateService().apply(version) }
    }
    if (action === 'go-compat') {
      const { guard, runtime } = await ensureGoRuntime()
      const withCatalog = (status) => ({ ...status, modelCatalogReady: isGoModelCatalogReady() })
      if (body.op === 'status') return { go: withCatalog(await runtime.refresh()) }
      if (body.op === 'enable') {
        const status = withCatalog(await runtime.enable({
          accepted: body.accepted === true,
          ...guard.versions,
        }))
        if (status.registered === true) {
          await alignDefaultModelForGo()
          await migrateGoSessions()
          await pruneStaleRoutesForGo()
          await resyncAccountPool()
          await activateAccountPool()
        }
        return { go: status }
      }
      if (body.op === 'disable') {
        const status = withCatalog(await runtime.disable())
        await resyncAccountPool()
        return { go: status }
      }
      if (body.op === 'kill-switch') {
        if (typeof body.enabled !== 'boolean') throw new TypeError('enabled must be a boolean')
        if (body.enabled === true) {
          // Safety first: stop the route even if persisting the config fails.
          guard.setKillSwitch(true)
          await runtime.refresh()
          await withProviderWrite(() => mutateOwn((cfg) => (cfg.goCompatKillSwitch === true ? []
            : [{ op: 'set', path: ['goCompatKillSwitch'], value: true }])))
          await resyncAccountPool()
          return { go: withCatalog(runtime.status()) }
        }
        await withProviderWrite(() => mutateOwn((cfg) => (cfg.goCompatKillSwitch === false ? []
          : [{ op: 'set', path: ['goCompatKillSwitch'], value: false }])))
        guard.setKillSwitch(false)
        const status = withCatalog(await runtime.refresh())
        await resyncAccountPool()
        return { go: status }
      }
      throw new TypeError('unknown go-compat operation')
    }
    if (action === 'account-pool') {
      const bundle = await ensureAccountPoolRuntime()
      ensureAccountUsageLoaded()
      const view = async () => {
        const status = await bundle.host.sync()
        const activePlan = resolved().plan
        const current = currentPoolAccount(bundle, activePlan)
        return {
          multiAccount: {
            ...status,
            enabled: bundle.enabled === true,
            activePlan,
            currentAccountId: current?.id ?? null,
            accounts: bundle.pool.list().map((account) => ({
              ...account,
              accountPlan: accountPlanOfRef(account.credentialRef) ?? null,
              current: current?.id === account.id,
              ...accountUsageView(account.credentialRef),
            })),
          },
        }
      }
      const prepareCredential = async (ref, rawKey) => {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) {
          throw new SyncError('credentials-invalid-ref', 'credential reference must match ^[A-Za-z_][A-Za-z0-9_]*$')
        }
        const checked = normalizeApiKeyInput(rawKey)
        if (!checked.ok) {
          throw new SyncError(
            checked.reason === 'empty' ? 'api-key-empty' : 'api-key-invalid',
            checked.reason === 'empty'
              ? 'API Key cannot be empty'
              : 'API Key must contain only visible ASCII characters without spaces (at most 16384 characters)',
          )
        }
        const credentials = ctx.get('credentials')
        if (credentials === undefined || credentials === null || typeof credentials.set !== 'function') {
          throw new SyncError('credentials-unavailable', 'the DSH credential store is not available; the API key was not saved')
        }
        if (typeof credentials.describe === 'function') {
          let info
          try { info = await credentials.describe(ref) } catch { /* set below reports refusal */ }
          if (info?.writable === false) {
            throw new SyncError('credentials-read-only', 'the DSH credential store is read-only; the API key was not saved')
          }
        }
        return { checked, credentials }
      }
      const setCredential = async (credentials, ref, value) => {
        try {
          await credentials.set(ref, value)
        } catch (error) {
          throw new SyncError('credentials-write-failed', `the DSH credential store refused the API key${typeof error?.code === 'string' ? ` (${error.code})` : ''}`)
        }
      }
      const nextFreeAccount = (pool) => {
        const ids = new Set(pool.list().map((account) => account.id))
        const refs = new Set(pool.list().map((account) => account.credentialRef))
        for (let index = 1; index < 10_000; index += 1) {
          const id = `backup-${index}`
          const credentialRef = `COMMANDCODE_ACCOUNT_${index}_API_KEY`
          if (!ids.has(id) && !refs.has(credentialRef)) return { id, credentialRef, index }
        }
        throw new SyncError('account-id-exhausted', 'could not allocate a free account id')
      }
      const accountIdentityLabel = (report, fallback) => {
        const account = report?.account !== null && typeof report?.account === 'object' ? report.account : undefined
        const raw = account?.name || account?.userName || account?.id
        const cleaned = typeof raw === 'string'
          ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
          : ''
        return cleaned !== '' ? cleaned : fallback
      }
      const verifyAndAddAccount = async ({ account, apiKey, importCurrent = false }) => {
        const provided = account !== undefined && account !== null
        if (provided && (typeof account !== 'object' || Array.isArray(account))) {
          throw new TypeError('account must be an object')
        }
        const before = bundle.pool.list()
        const hadAccounts = before.length > 0
        if (importCurrent) {
          const ref = resolved().targetApiKeyEnv
          const existing = before.find((item) => item.credentialRef === ref)
          if (existing !== undefined) {
            bundle.pool.setEnabled(existing.id, true)
            bundle.enabled = true
            await persistAccountPool()
            const result = await view()
            const activated = await activateAccountPool()
            if (activated.modelSwitch !== null) result.multiAccount.modelSwitch = activated.modelSwitch
            return result
          }
        }
        const allocated = provided && typeof account.credentialRef === 'string' && account.credentialRef.trim() !== ''
          ? undefined
          : nextFreeAccount(bundle.pool)
        const ref = importCurrent
          ? resolved().targetApiKeyEnv
          : (provided ? (typeof account.credentialRef === 'string' ? account.credentialRef.trim() : '') : allocated.credentialRef)
        if (before.some((item) => item.credentialRef === ref)) {
          throw new SyncError('duplicate-ref', `credentialRef "${ref}" is already assigned to another account`)
        }
        if (provided && before.some((item) => item.id === account.id)) {
          throw new SyncError('duplicate-id', `account id "${String(account.id)}" already exists`)
        }
        let credentials
        let checkedValue
        if (importCurrent) {
          const currentKey = await resolveKey(ref)
          if (currentKey === undefined) {
            throw new SyncError('no-api-key', `no "${ref}" credential is configured`)
          }
          checkedValue = currentKey
        } else {
          const prepared = await prepareCredential(ref, apiKey)
          credentials = prepared.credentials
          checkedValue = prepared.checked.value
        }
        let previousKey
        if (!importCurrent) {
          try { previousKey = await resolveKey(ref) } catch { previousKey = undefined }
        }
        const previousUsage = accountUsageByRef.get(ref)
        const previousUsageError = accountUsageErrorByRef.get(ref)
        if (!importCurrent) await setCredential(credentials, ref, checkedValue)
        let report
        try {
          report = await verifyAccountUsage(ref, { apiKey: checkedValue })
        } catch (error) {
          if (!importCurrent) {
            try {
              if (previousKey !== undefined) await setCredential(credentials, ref, previousKey)
              else if (typeof credentials.unset === 'function') await credentials.unset(ref)
            } catch (rollbackError) {
              ctx.logger?.warn?.(`[${name}] could not roll back an unverified account credential: ${redactedErrorText(rollbackError)}`)
            }
          }
          if (previousUsage === undefined) accountUsageByRef.delete(ref)
          else accountUsageByRef.set(ref, previousUsage)
          if (previousUsageError === undefined) accountUsageErrorByRef.delete(ref)
          else accountUsageErrorByRef.set(ref, previousUsageError)
          throw error
        }
        const plan = confirmedAccountPlan(report)
        const fallbackLabel = importCurrent
          ? (before.some((item) => item.id === 'primary') ? `当前账号 ${allocated?.index ?? ''}`.trim() : '当前账号')
          : `备用账号 ${allocated?.index ?? ''}`.trim()
        let id
        if (provided) id = account.id
        else if (importCurrent) {
          const used = new Set(before.map((item) => item.id))
          id = 'primary'
          let suffix = 2
          while (used.has(id)) { id = `primary-${suffix}`; suffix += 1 }
        } else id = allocated.id
        const label = provided
          ? (account.label ?? account.name ?? accountIdentityLabel(report, fallbackLabel))
          : accountIdentityLabel(report, fallbackLabel)
        try {
          bundle.pool.add({
            id,
            label,
            credentialRef: ref,
            enabled: provided ? account.enabled !== false : true,
            modelRules: provided ? (account.modelRules ?? '*') : '*',
          })
        } catch (error) {
          if (!importCurrent) {
            try {
              if (previousKey !== undefined) await setCredential(credentials, ref, previousKey)
              else if (typeof credentials.unset === 'function') await credentials.unset(ref)
            } catch (rollbackError) {
              ctx.logger?.warn?.(`[${name}] could not roll back an invalid account credential: ${redactedErrorText(rollbackError)}`)
            }
          }
          if (previousUsage === undefined) accountUsageByRef.delete(ref)
          else accountUsageByRef.set(ref, previousUsage)
          if (previousUsageError === undefined) accountUsageErrorByRef.delete(ref)
          else accountUsageErrorByRef.set(ref, previousUsageError)
          throw error
        }
        bundle.enabled = true
        let planChanged = false
        if (!hadAccounts) {
          bundle.pool.move(id, 0)
          if (plan !== undefined && plan !== resolved().plan) {
            await mutateOwn(() => [{ op: 'set', path: ['plan'], value: plan }])
            planChanged = true
            if (resolved().autoSync === true) {
              try { await autoSyncOnce({ sweep: true }) } catch (error) {
                ctx.logger?.warn?.(`[${name}] model sync after switching multi-account tier failed: ${redactedErrorText(error)}`)
              }
            }
          }
        } else if (plan === resolved().plan && currentPoolAccount(bundle) === undefined) {
          bundle.pool.move(id, 0)
        }
        await persistAccountPool()
        await persistAccountUsage()
        const result = await view()
        const activated = await activateAccountPool({ reselectPool: planChanged })
        if (activated.modelSwitch !== null) result.multiAccount.modelSwitch = activated.modelSwitch
        return result
      }
      const op = body.op
      if (op === 'status') return await view()
      if (op === 'select') {
        if (typeof body.id !== 'string' || body.id === '') throw new TypeError('id is required')
        const account = bundle.pool.get(body.id)
        if (account === undefined) throw new TypeError('unknown account id')
        let plan = accountPlanOfRef(account.credentialRef)
        if (plan === undefined) {
          await probeAccountUsage(account.credentialRef, { fresh: true })
          plan = accountPlanOfRef(account.credentialRef)
          await persistAccountUsage().catch(() => {})
          if (plan === undefined) {
            throw new SyncError('account-plan-unknown', 'this account plan could not be confirmed yet; refresh its quota first')
          }
        }
        const previousPlan = resolved().plan
        bundle.pool.move(account.id, 0)
        bundle.pool.setEnabled(account.id, true)
        bundle.enabled = true
        await persistAccountPool()
        let planChanged = false
        if (plan !== previousPlan) {
          await mutateOwn(() => [{ op: 'set', path: ['plan'], value: plan }])
          planChanged = true
          if (resolved().autoSync === true) {
            try { await autoSyncOnce({ sweep: true }) } catch (error) {
              ctx.logger?.warn?.(`[${name}] model sync after switching multi-account tier failed: ${redactedErrorText(error)}`)
            }
          }
        }
        await persistAccountPool()
        const result = await view()
        const activated = await activateAccountPool({ reselectPool: planChanged })
        if (activated.modelSwitch !== null) result.multiAccount.modelSwitch = activated.modelSwitch
        return result
      }
      if (op === 'usage') {
        const accounts = bundle.pool.list()
        if (typeof body.id === 'string' && body.id !== '' && !accounts.some((account) => account.id === body.id)) {
          throw new TypeError('unknown account id')
        }
        const targets = typeof body.id === 'string' && body.id !== ''
          ? accounts.filter((account) => account.id === body.id)
          : accounts
        const results = await Promise.all(targets.map(async (account) => ({
          account,
          ...await probeAccountUsage(account.credentialRef, { fresh: body.fresh !== false }),
        })))
        let repaired = false
        for (const result of results) {
          if (result.report !== undefined && result.report.blocked === undefined
            && result.account.status?.state === 'unauthorized') {
            try {
              bundle.pool.reset(result.account.id)
              repaired = true
            } catch { /* removed while probing */ }
          }
        }
        if (repaired) await persistAccountPool()
        await persistAccountUsage()
        return await view()
      }
      if (op === 'enable' || op === 'disable' || op === 'set-enabled') {
        const enabled = op === 'enable' ? true : op === 'disable' ? false : body.enabled
        if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean')
        bundle.enabled = enabled
        await persistAccountPool()
        const result = await view()
        if (enabled) await activateAccountPool()
        return result
      }
      if (op === 'add') {
        bundle.pool.add(body.account)
        const ref = typeof body.account?.credentialRef === 'string' ? body.account.credentialRef : ''
        if (ref !== '' && ref === resolved().targetApiKeyEnv && lastUsage !== undefined) {
          accountUsageByRef.set(ref, publicAccountUsage(lastUsage))
          accountUsageErrorByRef.delete(ref)
        }
        if (body.enable === true) bundle.enabled = true
        await persistAccountPool()
        await persistAccountUsage()
        const result = await view()
        if (bundle.enabled === true) await activateAccountPool()
        return result
      }
      if (op === 'save-credential') {
        const ref = typeof body.credentialRef === 'string' ? body.credentialRef.trim() : ''
        const { checked, credentials } = await prepareCredential(ref, body.apiKey)
        await setCredential(credentials, ref, checked.value)
        accountUsageByRef.delete(ref)
        accountUsageErrorByRef.delete(ref)
        await persistAccountUsage()
        return await view()
      }
      if (op === 'import-current') {
        return await verifyAndAddAccount({ importCurrent: true })
      }
      if (op === 'add-account') {
        return await verifyAndAddAccount({ account: body.account, apiKey: body.apiKey })
      }
      if (op === 'remove' || op === 'reset' || op === 'set-account-enabled') {
        if (typeof body.id !== 'string' || body.id === '') throw new TypeError('id is required')
        const target = bundle.pool.get(body.id)
        if (op === 'remove') {
          bundle.pool.remove(body.id)
          if (target !== undefined) {
            accountUsageByRef.delete(target.credentialRef)
            accountUsageErrorByRef.delete(target.credentialRef)
          }
        } else if (op === 'reset') {
          bundle.pool.reset(body.id)
          if (target !== undefined) accountUsageErrorByRef.delete(target.credentialRef)
        }
        else {
          if (typeof body.enabled !== 'boolean') throw new TypeError('enabled must be a boolean')
          bundle.pool.setEnabled(body.id, body.enabled)
        }
        await persistAccountPool()
        await persistAccountUsage()
        return await view()
      }
      if (op === 'reorder') {
        if (!Array.isArray(body.ids)) throw new TypeError('ids must be an array')
        bundle.pool.reorder(body.ids)
        await persistAccountPool()
        return await view()
      }
      throw new TypeError('unknown account-pool operation')
    }
    if (action === 'cancel-diagnosis') { diagnosticJobs.get(body.id)?.abort(); return { cancelled: true } }
    if (action === 'diagnose') {
      if (!DIAGNOSTIC_MODES.includes(body.mode)) throw new TypeError('invalid diagnostic mode')
      const cfg = resolved()
      const key = providerKey(cfg.plan, body.route)
      const profile = readPiAiValue(settingsService()).providers?.[key]
      const modelProfile = profile?.models?.find((model) => model.id === body.model)
      if (!profile || modelProfile === undefined) throw new SyncError('unknown-model', 'sync/select a model on this provider before diagnosing it')
      const route = routeForProtocol(profile.api)
      if (!route) throw new SyncError('unsupported-protocol', 'the selected provider protocol is not supported for diagnostics')
      let effort
      let effortWire
      if (body.effort !== undefined && body.effort !== null && body.effort !== '') {
        const levels = modelProfile.reasoningEfforts
        if (levels === false || levels === null || typeof levels !== 'object' || !Object.hasOwn(levels, body.effort)) {
          throw new SyncError('unsupported-effort', `the model ${body.model} does not declare reasoning effort ${JSON.stringify(body.effort)}`)
        }
        effort = body.effort
        effortWire = levels[effort]
      }
      const id = typeof body.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(body.id) ? body.id : `${Date.now()}`
      if (diagnosticJobs.has(id)) throw new SyncError('diagnosis-busy', 'this diagnostic request is already running')
      const controller = new AbortController()
      diagnosticJobs.set(id, controller)
      const operation = operationSignal(40000, controller.signal)
      try {
        const apiKey = await abortable(resolveKey(profile.apiKeyEnv || cfg.targetApiKeyEnv), operation.signal)
        return await diagnoseModel({ route, key, model: body.model, baseURL: profile.baseURL, apiKey, headers: profile.headers,
          mode: body.mode, signal: operation.signal, effort, effortWire, adaptiveThinking: modelProfile.compat?.forceAdaptiveThinking === true })
      } finally { operation.release(); diagnosticJobs.delete(id) }
    }
    throw new TypeError('unknown management action')
  }
  ctx.inject(['webServer'], (webCtx) => {
    const routes = makeBridgeRoutes({
        entryId,
        version: PLUGIN_VERSION,
        config: resolved,
        settings: settingsService,
        targetKeys,
        sync: syncOnce,
        usage: (base) => readDisplayUsage(base),
        sessionUsage: readSessionUsage,
        search: () => searchReport(),
        syncStatus,
        multiAccount: () => {
          const enabled = accountPoolBundle === undefined
            ? state.value.multiAccountEnabled === true
            : accountPoolBundle.enabled === true
          const registered = accountPoolBundle?.host?.status?.()?.registered === true
          return { enabled, registered, active: enabled && registered }
        },
        manage,
        keyState,
        /**
         * The selectable tiers as the card draws them: the vendor's title, its page,
         * its price and default quota from `plans.js`, and the two counts that
         * come from the last sync — how many models the catalog gives the tier,
         * and how many of those the live list currently serves.
         */
        tiers: async () => {
          if (resolved().plan === GO_PLAN) {
            const ready = isGoModelCatalogReady()
            const count = ready ? goProviderModels().length : null
            const registered = goRuntimeBundle?.runtime?.status?.()?.registered === true
            return [{ plan: GO_PLAN, provider: GO_PROVIDER_NAME, models: count, live: registered ? count : 0, free: null }]
          }
          await ensureCatalog()
          const availability = tierAvailability(lastFacts)
          return availability.map((row) => ({ ...row }))
        },
        goTier: () => ({
          providerName: GO_PROVIDER_NAME,
          registered: goRuntimeBundle?.runtime?.status?.()?.registered === true,
          models: isGoModelCatalogReady() ? goProviderModels().length : 0,
        }),
        stale: staleRoutes,
        subscription: () => lastUsage?.subscription,
        prune: (plan) => withProviderWrite(async () => {
          await state.ready
          const target = SELECTABLE_PLANS.includes(plan) ? plan : resolved().plan
          const settings = settingsService()
          const sweep = await pruneGeneratedRoutes({ settings, plan: target,
            cfg: resolved(),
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
    /**
     * `enableBridge` is volatile: enable/disable at runtime must register or
     * release the shared WebServer routes without remounting the row. Other
     * rows share these paths; the shared registrar elects one active owner.
     */
    let release
    const apply = () => {
      const wanted = resolved().enableBridge === true
      if (wanted && release === undefined) release = acquireSharedBridgeRoutes(webCtx.webServer, routes)
      else if (!wanted && release !== undefined) {
        release()
        release = undefined
      }
    }
    applyBridge = apply
    apply()
    webCtx.effect(() => () => {
      if (applyBridge === apply) applyBridge = () => {}
      release?.()
      release = undefined
    }, 'dsh-commandcode: settings bridge')
  })
  // Native dsh-go controls. The injected callback is dormant on ordinary DSH
  // hosts, so desktop behavior and startup work are unchanged.
  const nativeGoState = async () => {
    try {
      const { guard, runtime } = await ensureGoRuntime()
      const status = await runtime.refresh()
      return {
        visible: status?.visible === true,
        allowed: status?.allowed === true,
        registered: status?.registered === true,
        needsConsent: status?.needsConsent === true || status?.needsReconsent === true,
        needsReconsent: status?.needsReconsent === true,
        killSwitch: guard.killSwitch === true,
        modelCatalogReady: isGoModelCatalogReady(),
        account: typeof status?.account?.planId === 'string' ? status.account.planId : null,
      }
    } catch {
      return {
        visible: false, allowed: false, registered: false, needsConsent: false, needsReconsent: false,
        killSwitch: false, modelCatalogReady: false, account: null,
      }
    }
  }
  const nativeEnableGo = async (accepted) => {
    const { guard, runtime } = await ensureGoRuntime()
    const status = await runtime.enable({ accepted: accepted === true, ...guard.versions })
    if (status?.registered === true) {
      await alignDefaultModelForGo()
      await migrateGoSessions()
      await pruneStaleRoutesForGo()
      await resyncAccountPool()
      await activateAccountPool()
    }
    return status
  }
  const nativeDisableGo = async () => {
    const { runtime } = await ensureGoRuntime()
    return await runtime.disable()
  }
  const nativePeak = () => {
    try {
      const pricing = Object.values(economicsForPlan(resolved().plan)).find((entry) => entry?.peak?.windows)
      if (pricing === undefined) return undefined
      const peak = peakState(pricing, { at: Date.now() })
      if (peak === undefined || peak.peakSchedule === undefined) return undefined
      return {
        isPeak: peak.isPeak === true,
        ...peak.nextPeakChangeAt === undefined ? {} : { nextPeakChangeAt: peak.nextPeakChangeAt },
        windows: pricing.peak.windows,
      }
    } catch {
      return undefined
    }
  }
  const nativeModelState = async () => {
    await state.ready
    const info = managementState()
    const inventory = Array.isArray(info.models) ? info.models : []
    const go = await nativeGoState()
    const priceModels = inventory.slice(0, 8).map((model) => ({
      name: model.name ?? model.id,
      contextWindow: model.contextWindow,
      intelligenceIndex: model.pricing?.intelligenceIndex,
      input: model.pricing?.base?.input,
      output: model.pricing?.base?.output,
      cacheRead: model.pricing?.base?.cacheRead,
    }))
    return {
      plan: info.plan,
      selectedCount: inventory.filter((model) => model.selected === true).length,
      publishedCount: inventory.filter((model) => model.published === true).length,
      hasInventory: inventory.length > 0,
      autoSync: resolved().autoSync === true,
      go,
      priceModels,
    }
  }
  const nativeSetPlan = async (plan) => {
    if (!SELECTABLE_PLANS.includes(plan)) throw new TypeError('unknown subscription tier')
    await state.ready
    await withProviderWrite(() => mutateOwn((cfg) => (cfg.plan === plan ? [] : [{ op: 'set', path: ['plan'], value: plan }])))
  }
  const nativePublishModels = async () => {
    await syncOnce({ sweep: false, diagnose: false })
    const info = managementState()
    const inventory = Array.isArray(info.models) ? info.models : []
    return {
      selectedCount: inventory.filter((model) => model.selected === true).length,
      publishedCount: inventory.filter((model) => model.published === true).length,
    }
  }
  // Probe the Go route only when the host can actually serve a provider
  // adapter and this profile has saved Go consent (or a kill switch). Default
  // installs do not read account usage or touch the network just to discover
  // that an opt-in feature is off.
  ctx.inject(['llm'], () => {
    void ensureGoRuntime().then(async ({ guard, runtime }) => {
      if (guard.killSwitch === true || state.value.goCompat?.enabled === true) {
        const status = await runtime.refresh()
        if (status?.registered === true) {
          await alignDefaultModelForGo()
          await migrateGoSessions()
          await pruneStaleRoutesForGo()
          notifyAccountPool()
        }
        return status
      }
      return undefined
    }).catch((error) => {
      if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] Go compatibility initialization failed: ${redactedErrorText(error)}`)
    })
  })
  ctx.inject(['llm', 'piAiProviders'], () => {
    void (async () => {
      await state.ready
      if (lifetime.signal.aborted || state.value.multiAccountEnabled !== true) return
      const bundle = await ensureAccountPoolRuntime()
      await bundle.host.sync()
    })().catch((error) => {
      if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] multi-account initialization failed: ${redactedErrorText(error)}`)
    })
  })
  const reportAgentMigrationFailure = (error) => {
    if (!lifetime.signal.aborted) ctx.logger?.warn?.(`[${name}] could not migrate a session model to the Go provider: ${redactedErrorText(error)}`)
  }
  // Existing sessions keep their own recorded model selection. Catch both
  // freshly resumed sessions and a running session when it returns to idle,
  // before the next message can hit the old official Provider API route.
  ctx.on('agent/created', ({ agent }) => {
    return migrateAgentWhenReady(agent, true).catch(reportAgentMigrationFailure)
  }, { global: true })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'running') return
    void migrateAgentWhenReady(agent, false).catch(reportAgentMigrationFailure)
  }, { global: true })
  // ── dsh-TUI profile ────────────────────────────────────────────────────────
  /**
   * The terminal profile mounts two optional seams no Web profile ships:
   * `tuiSettingsSections` (a declared /settings page) and `commands` (slash
   * commands). Both ride `ctx.inject` so this row stays a no-op in Web and
   * headless profiles; each helper ties its registration's disposer to the
   * injected child fiber's lifecycle. The API-key page exposes only the secret
   * field, backed by `targetApiKeyEnv` and the DSH credential store.
   */
  ctx.inject(['tuiSettingsSections'], (tuiCtx) => {
    refreshTuiSettings = registerTuiSettingsSection(tuiCtx, {
      ns: entryId,
      apiKeyRef: () => resolved().targetApiKeyEnv,
    })
  })
  ctx.inject(['commands'], (commandCtx) => {
    registerUsageCommand(commandCtx, {
      readUsage: () => readUsage(undefined, lifetime.signal),
      getConfig: resolved,
      signal: () => lifetime.signal,
    })
  })
  registerDshGoNative(ctx, {
    readUsage, getConfig: resolved, saveApiKey,
    getModelState: nativeModelState, setPlan: nativeSetPlan, publishModels: nativePublishModels,
    enableGo: nativeEnableGo, disableGo: nativeDisableGo, getPeak: nativePeak,
  })
}

export default { name, inject, Config, apply }
