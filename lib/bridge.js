/**
 * The host bridge behind the settings card.
 *
 * The card could not do this work itself, for three separate reasons, and the
 * bridge exists for exactly those three:
 *
 *   1. **The account key must not reach the browser.** Usage and search are
 *      fetched host-side and only the results cross the wire.
 *   2. **The card writes two namespaces.** Its own section goes through the
 *      client settings scope; the generated routes live in `llm-pi-ai`, which
 *      the card has no scope for.
 *   3. **Syncing reads the public internet.** The fetch and the catalog parse
 *      run where the credential store is, not in a tab.
 *
 * Every route is POST-only and fenced. DSH 0.3 authenticates WebServer routes
 * before dispatch: a route with `auth: 'required'` (the default, stated here
 * explicitly) passes only requests the Host's own Host/Origin and browser
 * credential checks admitted, handing the handler that request's `peer`. The
 * handler therefore trusts a supplied peer and does not repeat admission.
 *
 * The handler fails closed if invoked without that authenticated Peer; it
 * never runs its own copy of the Host/Origin or browser-session rules.
 */

import { SELECTABLE_PLANS, PLAN_TITLES } from './catalog.js'
import { redactText } from './redaction.js'
import { planDollar, reportDollar } from './dollar-equivalents.js'
import { CHANNEL_LABELS, PLAN_DOC_URLS, planVariants, providerDisplayName } from './plans.js'
import { piAiSection } from './pi-ai.js'

/** Base path every route below hangs off. */
export const BRIDGE_PREFIX = '/api/dsh-commandcode'

/** Allow a 1 MiB imported document plus its JSON request envelope. */
export const MAX_BODY_BYTES = 2 * 1024 * 1024

/** Send one JSON response. */
export function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

/**
 * Read a JSON request body, or `undefined` when it is absent, oversized or
 * unparseable — all three are the same answer to a caller that only accepts a
 * well-formed request.
 */
export async function readJsonBody(req, limit = MAX_BODY_BYTES) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) return undefined
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** The route keys `describe` reports on, in the order the card lists them. */
const REPORTED_ROUTES = ['openai', 'anthropic', 'responses']

/**
 * Build the bridge's route table.
 *
 * @param deps - the host facts and actions the handlers read:
 *   `{ settings, config, targetKeys, sync, usage, search, keyState, tiers,
 *   stale, subscription, prune }`.
 *   - `entryId` → the profile row id this plugin was composed under, which is
 *     also the settings namespace its form binds to.
 *   - `version` → the build's version, so the card can print what is loaded.
 *   - `settings()` → the settings service, read per request so a reloaded
 *     provider is picked up without re-registering routes.
 *   - `config()` → the live plugin config.
 *   - `targetKeys()` → `{ openai, anthropic, responses }` provider keys.
 *   - `sync()` → `{ plan, routes, diagnostics }` or throws a coded error.
 *   - `usage(base)` → the usage report, or throws a coded error.
 *   - `search()` → `{ registered, enabled, selected }`: whether this plugin's
 *     search provider is mounted at all, whether its switch is on, and which
 *     provider the runtime currently has selected.
 *   - `tiers()` → the selectable tiers with their quota and per-tier counts. It may
 *     be async, because a cold cache reads the catalog page on the way here.
 *   - `goTier()` → `{ registered, models, providerName }` for the experimental
 *     `commandcode-go` provider when the selected tier is Go.
 *   - `stale()` → the generated routes another tier left behind.
 *   - `subscription()` → the account's own subscription, when one was read.
 *   - `prune(plan)` → remove every generated route but that tier's.
 *   - `keyState()` → `{ configured, source, envName }` for the key flag. A
 *     source rather than a boolean, so the card can say *where* it looked
 *     instead of contradicting the usage panel beside it.
 * @returns the `{ kind, path, handler }` routes to hand to `webServer.register`.
 */
export function makeBridgeRoutes(deps) {
  /** Wrap one handler with the fence the host applies and a contained failure path. */
  const route = (path, handler) => ({
    kind: 'exact',
    path: `${BRIDGE_PREFIX}${path}`,
    // DSH 0.3's WebServer enforces this before the handler runs and passes the
    // authenticated Peer as the third argument. Stating it also keeps a future
    // default change from silently opening a bridge that touches credentials.
    auth: 'required',
    handler: async (req, res, peer) => {
      if (peer === undefined || peer === null || typeof peer !== 'object' || peer.principal === undefined) {
        sendJson(res, 401, {
          ok: false,
          code: 'authentication-required',
          message: 'this endpoint needs an authenticated host session; reopen the URL dsh web printed',
        })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, code: 'method-not-allowed', message: 'use POST' })
        return
      }
      try {
        const body = await readJsonBody(req)
        if (body === undefined) {
          sendJson(res, 400, { ok: false, code: 'malformed-request', message: 'expected a JSON object body' })
          return
        }
        const result = await handler(body)
        sendJson(res, 200, result.ok === false ? result : { ok: true, value: result })
      } catch (error) {
        sendJson(res, 200, {
          ok: false,
          code: typeof error?.code === 'string' ? error.code : 'internal',
          message: redactText(error instanceof Error ? error.message : String(error), [], { limit: 1000 }),
        })
      }
    },
  })

  return [
    route('/describe', async () => {
      const config = deps.config()
      const keys = deps.targetKeys()
      const settings = deps.settings()
      const llm = piAiSection(settings)
      const providers = llm?.value?.providers ?? {}

      let keyState = { configured: false, source: 'none', envName: config.targetApiKeyEnv ?? '' }
      try {
        keyState = await deps.keyState()
      } catch { /* an unresolvable credential is simply "not configured" here */ }

      const targets = {}
      const goTier = config.plan === 'go' ? (deps.goTier?.() ?? {}) : undefined
      if (goTier !== undefined) {
        const registered = goTier.registered === true
        const providerName = typeof goTier.providerName === 'string' && goTier.providerName !== ''
          ? goTier.providerName : 'Command Code Go (Experimental)'
        targets.go = {
          key: 'commandcode-go',
          slot: 'go',
          channel: providerName,
          api: registered ? 'experimental' : '',
          created: registered,
          models: registered && Number.isFinite(goTier.models) ? goTier.models : 0,
          displayName: providerName,
        }
      } else {
        for (const route of REPORTED_ROUTES) {
          const key = keys[route]
          const existing = providers[key]
          targets[route] = {
            key,
            slot: route,
            channel: CHANNEL_LABELS[route] ?? route,
            // The protocol the route actually speaks, and nothing for a route that
            // does not exist: `llm-pi-ai` states this field when it is written, so
            // naming one here would describe a route the host has not created.
            api: typeof existing?.api === 'string' ? existing.api : '',
            created: existing !== undefined,
            models: Array.isArray(existing?.models) ? existing.models.length : 0,
            displayName: typeof existing?.displayName === 'string' && existing.displayName !== ''
              ? existing.displayName
              : providerDisplayName(config.plan, route),
          }
        }
      }

      /**
       * The selectable tiers, as the card's own list rather than as booleans.
       *
       * `subscribed` is the account's answer and `selected` is the user's; they
       * are different facts on purpose, because the interesting state is the
       * one where they disagree — an account on Pro whose plugin is set to GOAT
       * generates a route set the subscription does not cover, and the card can
       * only offer the fix if it can see both.
       */
      const subscription = deps.subscription?.() ?? undefined
      // Awaited, because a host with a cold cache reads its catalog on the way
      // here so the card's first paint carries real per-tier counts.
      const availability = (await deps.tiers?.()) ?? []
      const stale = deps.stale?.() ?? []
      const stalePlans = new Set(stale.map((entry) => entry.plan))
      const tiers = SELECTABLE_PLANS.map((plan) => {
        const row = availability.find((entry) => entry.plan === plan) ?? { plan, models: null, live: null, free: null }
        const routes = REPORTED_ROUTES.filter((route) => providers[keys[route]] !== undefined)
        return {
          plan,
          title: PLAN_TITLES[plan] ?? plan,
          provider: typeof row.provider === 'string' && row.provider !== '' ? row.provider : providerDisplayName(plan, 'openai'),
          docURL: PLAN_DOC_URLS[plan] ?? '',
          // Each size carries the vendor's own dollar figures for its pool, so
          // the card can show what the credits it just printed are worth —
          // quoted with the capture date, never recomputed from a price.
          variants: planVariants(plan).map((variant) => {
            const dollar = planDollar(plan, variant)
            return dollar === null ? variant : { ...variant, dollar }
          }),
          models: row.models ?? null,
          live: row.live ?? null,
          // How many of the models this tier is being served are currently
          // billed at $0, so the card can say so without listing them: each
          // name says it individually, in the model picker where the choice is
          // actually made.
          free: row.free ?? null,
          selected: plan === config.plan,
          subscribed: subscription?.plan === plan,
          source: subscription?.plan === plan ? (subscription.source ?? null) : null,
          routes: plan === config.plan
            ? routes
            : stale.filter((entry) => entry.plan === plan).map((entry) => entry.slot),
          stale: stalePlans.has(plan),
        }
      })

      return {
        entryId: deps.entryId ?? '',
        version: deps.version ?? 'unknown',
        plan: config.plan ?? 'goat',
        plans: [...SELECTABLE_PLANS],
        zdr: { enabled: config.zdrEnabled === true, exceptions: { ...(config.zdrModelExceptions ?? {}) } },
        apiKeyEnv: keyState.envName ?? config.targetApiKeyEnv ?? '',
        usageBaseURL: config.usageBaseURL ?? '',
        hasKey: keyState.configured === true,
        keySource: keyState.source,
        // A write-only form needs two facts the status line never had: whether
        // the store accepts a key here, and whether there is a stored copy to
        // clear. A masked preview is optional and never the full value.
        keyWritable: keyState.writable === true,
        keyCanClear: keyState.canClear === true,
        ...typeof keyState.masked === 'string' && keyState.masked !== '' ? { keyMasked: keyState.masked } : {},
        ...Number.isFinite(keyState.verifiedAt) ? {
          keyVerifiedAt: keyState.verifiedAt,
          keyVerifiedPlan: keyState.verifiedPlan ?? null,
          keyVerifiedAccount: keyState.verifiedAccount ?? null,
        } : {},
        // A deployment that serves no settings service has nowhere to write,
        // so the card must not offer to sync into it.
        writable: settings !== undefined && settings.writable !== false,
        targets,
        tiers,
        ...subscription === undefined ? {} : { subscription },
        stale,
        search: deps.search(),
        ...typeof deps.syncStatus === 'function' ? { syncStatus: deps.syncStatus() } : {},
        ...typeof deps.multiAccount === 'function' ? { multiAccount: deps.multiAccount() } : {},
      }
    }),

    route('/sync', async (body) => {
      const result = await deps.sync({ dryRun: body.dryRun === true, previewToken: body.previewToken,
        diagnose: body.diagnose === true })
      return result
    }),

    /**
     * Remove the routes of every tier but one.
     *
     * The sweep already runs after a sync; this is the same operation on its
     * own, so a reader who sees a ghost provider does not have to reason about
     * what pressing Create / Update would do before getting rid of it.
     */
    route('/prune', async (body) => {
      if (typeof deps.prune !== 'function') {
        return { ok: false, code: 'unsupported', message: 'this build cannot prune routes' }
      }
      const result = await deps.prune(typeof body.plan === 'string' ? body.plan : undefined)
      return result
    }),

    route('/usage', async (body) => {
      const base = typeof body.baseURL === 'string' && body.baseURL.trim() !== '' ? body.baseURL.trim() : undefined
      const report = await deps.usage(base)
      // The card converts the remaining balance against the same official
      // table its tier figures come from: the account's own plan when the
      // report states one, otherwise the tier this plugin writes.
      const dollar = reportDollar(report, deps.config().plan ?? 'goat')
      return dollar === null || report === null || typeof report !== 'object'
        ? report
        : { ...report, dollar }
    }),
    ...typeof deps.sessionUsage === 'function' ? [route('/session-usage', (body) => {
      // Forward only the request-scoped fields this endpoint understands.
      // Minute granularity is an explicit boolean opt-in; invalid or oversized
      // values must not widen the default hourly report.
      const request = {}
      if (body.scope === 'all') request.scope = 'all'
      else if (typeof body.sessionId === 'string') request.sessionId = body.sessionId
      if (body.includeMinuteBuckets === true) request.includeMinuteBuckets = true
      return deps.sessionUsage(request)
    })] : [],
    ...typeof deps.manage === 'function' ? [route('/manage', (body) => deps.manage(body))] : [],
  ]
}

/**
 * One WebServer owns one exact route per path. Multiple mounted rows (or an HMR
 * replacement overlapping the old fiber) cannot each call `register` with the
 * same `/api/dsh-commandcode/*` paths, so they share one registration and
 * elect an active owner. The wrapper dispatches every request to the active
 * owner's live route table; releasing the active owner hands the seat to the
 * next owner, and only the last release unregisters the routes.
 */
const sharedBridgeKey = Symbol.for('dsh-commandcode/shared-bridge/v1')
const sharedBridges = globalThis[sharedBridgeKey] ??= new WeakMap()

export function acquireSharedBridgeRoutes(webServer, routes) {
  let host = sharedBridges.get(webServer)
  if (host === undefined) {
    host = { owners: new Map(), active: undefined, disposers: [] }
    sharedBridges.set(webServer, host)
  }
  if (host.owners.size === 0) {
    const template = routes
    const wrappers = template.map((route) => ({
      ...route,
      handler: (req, res, peer) => {
        const owner = host.owners.values().next().value
        const current = owner?.routes.find((candidate) => candidate.path === route.path)
        if (current === undefined) {
          sendJson(res, 503, { ok: false, code: 'plugin-unavailable', message: 'the Command Code settings bridge is temporarily unavailable' })
          return
        }
        return current.handler(req, res, peer)
      },
    }))
    const disposers = []
    try {
      for (const route of wrappers) disposers.push(webServer.register(route))
      host.disposers = disposers
    } catch (error) {
      // A partial registration must not survive a failed later route. Release
      // the earlier seats in reverse order and let the next owner start clean.
      for (const dispose of disposers.reverse()) {
        try { dispose?.() } catch { /* the WebServer may already be gone */ }
      }
      sharedBridges.delete(webServer)
      throw error
    }
  }
  const owner = { routes }
  host.owners.set(routes, owner)
  let released = false
  return () => {
    if (released) return
    released = true
    host.owners.delete(routes)
    if (host.owners.size === 0) {
      sharedBridges.delete(webServer)
      for (const dispose of host.disposers) {
        try { dispose?.() } catch { /* the WebServer may already be gone */ }
      }
      host.disposers = []
    }
  }
}
