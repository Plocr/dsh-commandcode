/**
 * Command Code web search — dsh's `web_search` tool served by the same
 * subscription that serves chat.
 *
 * The stock deployment backs `web_search` with a DeepSeek Messages call, which
 * needs a second credential and a second bill. Command Code's Provider API
 * exposes `/alpha/web-search` against the account key the chat routes already
 * use, so one subscription covers both.
 *
 * Two things here are worth stating plainly, because both are load-bearing:
 *
 *   - `available()` must not touch the network, and must not depend on
 *     anything only an async check can answer. The seam resolves the selected
 *     provider synchronously on every search, so this is a local predicate
 *     over the toggle and the base URL. A missing credential is deliberately
 *     *not* part of it: the seam reports an unavailable-but-configured
 *     provider as a hard selection error, while `search()` can say exactly
 *     which credential is missing.
 *   - Selection is a private-seam concern. `WebRuntime.searchProviderId` is
 *     read per call and has no public setter, so enabling the toggle writes it
 *     directly, and disabling it puts back whatever it displaced. The toggle is
 *     the user saying "use this account for search", so it takes the seat the
 *     way any explicit choice does; a deployment that wants the other provider
 *     leaves the toggle off, which is exactly the untouched default.
 */

import { COMMAND_CODE_CLI_VERSION } from './usage.js'
import { deadline, abortable } from './cancellation.js'
import { outsideReload } from './host-scheduling.js'

/** The provider id this plugin registers and selects. */
export const SEARCH_PROVIDER_ID = 'commandcode'

/** The endpoint, on the API root rather than the chat base. */
export const SEARCH_ROUTE = '/alpha/web-search'

/** The vendor clamps to this range; asking for more is a 400. */
export const MIN_RESULTS = 1
export const MAX_RESULTS = 10
/** What the vendor sends when the caller expresses no preference. */
export const DEFAULT_RESULTS = 5

/** Clamp a requested result count into the range the endpoint accepts. */
export function clampResults(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RESULTS
  return Math.max(MIN_RESULTS, Math.min(MAX_RESULTS, Math.round(value)))
}

/** An abort that surfaces as the seam's cancellation rather than a failure. */
function isAbort(error) {
  return (typeof DOMException === 'function' && error instanceof DOMException && error.name === 'AbortError')
    || error?.name === 'AbortError'
}

/**
 * Map one `/alpha/web-search` body onto the seam's result.
 *
 * @param payload - parsed response body.
 * @returns the sources, deduplicated by URL, in the order the service ranked
 *   them.
 */
export function mapSearchPayload(payload) {
  const results = Array.isArray(payload?.results) ? payload.results : []
  const sources = []
  const seen = new Set()
  for (const item of results) {
    if (item === null || typeof item !== 'object') continue
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (url === '' || seen.has(url)) continue
    try { if (!['http:', 'https:'].includes(new URL(url).protocol)) continue } catch { continue }
    seen.add(url)
    sources.push({
      url,
      ...typeof item.title === 'string' && item.title.trim() !== '' ? { title: item.title.trim() } : {},
      ...typeof item.snippet === 'string' && item.snippet.trim() !== '' ? { snippet: item.snippet.trim() } : {},
    })
  }
  return { sources, truncated: false }
}

/**
 * Build the search provider.
 *
 * @param deps - `{ apiBase, keyEnv, resolveKey, isEnabled }`. Every one is a
 *   function so the provider reads live configuration on each call rather than
 *   a snapshot taken at registration.
 * @returns a `SearchProvider` for `ctx.web.registerSearchProvider`.
 */
export function makeSearchProvider(deps) {
  return {
    id: SEARCH_PROVIDER_ID,
    // DSH 0.3 shows registered providers in Settings → Web Search with their
    // own title and description; both are optional and ignored by older hosts.
    title: 'Command Code',
    description: {
      zh: '使用 Command Code 订阅账户执行联网搜索',
      en: 'Use the Command Code subscription account for web search',
    },

    /**
     * A cheap local answer only — the seam calls this on every search, and a
     * network probe here would turn provider selection into a blocking request.
     */
    available() {
      if (deps.isEnabled() !== true) return false
      const base = deps.apiBase()
      if (typeof base !== 'string' || !URL.canParse(base) || !['http:', 'https:'].includes(new URL(base).protocol)) return false
      return true
    },

    async search(request, signal) {
      const query = typeof request?.query === 'string' ? request.query : ''
      if (query.trim() === '') throw new Error('Command Code web search needs a query')
      if (signal?.aborted) throw new Error('Command Code web search aborted')

      const apiBase = deps.apiBase()
      if (typeof apiBase !== 'string' || !URL.canParse(apiBase) || !['http:', 'https:'].includes(new URL(apiBase).protocol)) {
        throw new Error(`Command Code web search is misconfigured: ${JSON.stringify(apiBase)} is not a valid URL`)
      }
      if (deps.isEnabled() !== true) throw new Error('Command Code web search is disabled')
      const operation = deadline(deps.timeoutMs ?? 30_000, signal, deps.signal)
      signal = operation.signal
      try {
      const key = await abortable(deps.resolveKey(), signal)
      if (typeof key !== 'string' || key === '') {
        throw new Error(`Command Code web search has no API key; store the "${deps.keyEnv()}" credential or export it before launch`)
      }

      const endpoint = `${apiBase.replace(/\/+$/, '')}${SEARCH_ROUTE}`
      let response
      try {
        response = await abortable(fetch(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${key}`,
            'x-command-code-version': COMMAND_CODE_CLI_VERSION,
            'x-cli-environment': 'production',
          },
          body: JSON.stringify({ query, numResults: clampResults(request?.maxResults) }),
          ...signal ? { signal } : {},
          redirect: 'manual',
        }), signal)
      } catch (error) {
        if (signal?.reason?.name === 'TimeoutError') throw new Error('Command Code web search timed out')
        if (signal?.aborted || isAbort(error)) throw new Error('Command Code web search aborted')
        throw new Error(`Command Code web search request failed: ${error instanceof Error ? error.message : String(error)}`)
      }

      if (!response.ok) {
        let detail = ''
        try {
          const parsed = await response.json()
          if (typeof parsed?.error === 'string') detail = `: ${parsed.error}`
        } catch { /* a non-JSON error body still leaves the status */ }
        throw new Error(`Command Code web search failed (HTTP ${response.status})${detail}`)
      }

      let payload
      try {
        payload = await abortable(response.json(), signal)
      } catch {
        throw new Error('Command Code web search returned an unparseable body')
      }
      if (!payload || payload.error !== undefined || !Array.isArray(payload.results)) throw new Error('Command Code web search returned an error or unexpected body')
      return mapSearchPayload(payload)
      } finally { operation.release() }
    },
  }
}

/** The settings namespace and volatile field that own web search selection. */
export const SEARCH_SETTINGS_NS = 'web'
export const SEARCH_PROVIDER_FIELD = 'searchProvider'

/**
 * Cross-instance coordination for the one global `web.searchProvider` setting.
 * HMR may mount the replacement before the previous instance's asynchronous
 * cleanup runs; both instances must see the same hold and previous value.
 */
const selectionRegistryKey = Symbol.for('dsh-commandcode-goat/search-selection/v1')
const selectionRegistry = globalThis[selectionRegistryKey] ??= { files: new Map(), memory: new WeakMap() }

function selectionHost(settings) {
  const document = typeof settings.documentPath === 'string' ? settings.documentPath : undefined
  const registry = document ? selectionRegistry.files : selectionRegistry.memory
  const identity = document ?? settings
  let host = registry.get(identity)
  if (host === undefined) {
    host = { owners: new Set(), held: false, wrote: false, previous: undefined, pending: Promise.resolve() }
    registry.set(identity, host)
  }
  return host
}

function readWebSelection(settings) {
  const descriptors = settings?.describe?.({ redactSecrets: true })
  const descriptor = Array.isArray(descriptors)
    ? descriptors.find((entry) => String(entry?.ns) === SEARCH_SETTINGS_NS)
    : undefined
  if (descriptor === undefined) return { available: false, current: undefined, revision: undefined }
  const value = descriptor.value
  const current = value !== null && typeof value === 'object' ? value[SEARCH_PROVIDER_FIELD] : undefined
  return { available: true, current, revision: descriptor.revision }
}

async function reconcileSelection(host, settings) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const info = readWebSelection(settings)
    if (!info.available) return
    const active = [...host.owners].some((owner) => owner.disposed !== true && owner.enabled === true)
    if (active) {
      if (!host.held) {
        host.held = true
        if (info.current === SEARCH_PROVIDER_ID) {
          host.wrote = false
          host.previous = undefined
          return
        }
        // The deployment already selected this provider through the official
        // environment override. Do not persist a redundant profile override
        // (and later remove only what we actually wrote).
        if (info.current === undefined && process.env.DSH_WEB_SEARCH_PROVIDER === SEARCH_PROVIDER_ID) {
          host.wrote = false
          host.previous = undefined
          return
        }
        // Capture only the first time a hold is taken; later reconciles must
        // not mistake our own id for the deployment's previous choice.
        host.wrote = true
        host.previous = info.current
      }
      if (info.current === SEARCH_PROVIDER_ID) return
      try {
        await settings.mutate(SEARCH_SETTINGS_NS, [{ op: 'set', path: [SEARCH_PROVIDER_FIELD], value: SEARCH_PROVIDER_ID }], info.revision)
        return
      } catch (error) {
        if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
        throw error
      }
    }
    if (!host.held) return
    const { wrote, previous } = host
    if (wrote !== true || info.current !== SEARCH_PROVIDER_ID) {
      host.held = false
      host.wrote = false
      host.previous = undefined
      return
    }
    const op = previous === undefined
      ? { op: 'unset', path: [SEARCH_PROVIDER_FIELD] }
      : { op: 'set', path: [SEARCH_PROVIDER_FIELD], value: previous }
    try {
      await settings.mutate(SEARCH_SETTINGS_NS, [op], info.revision)
      host.held = false
      host.wrote = false
      host.previous = undefined
      return
    } catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
      throw error
    }
  }
  throw new Error(`could not reconcile "${SEARCH_SETTINGS_NS}.${SEARCH_PROVIDER_FIELD}" after concurrent edits`)
}

/**
 * Point the web seam's search selection at this provider through its public
 * settings surface, or give it back.
 *
 * DSH 0.3 removed the private `web.searchProviderId` field and reads the
 * volatile `web.searchProvider` config instead. That config is exposed as the
 * writable `web` settings namespace, so enabling sets the field and disabling
 * restores only a value this plugin displaced. A deployment that had already
 * selected this provider — or overrides it through `DSH_WEB_SEARCH_PROVIDER` —
 * is never treated as ours to delete.
 *
 * @param settings - the Host `settings` service.
 * @param options - `{ hmr, onError }`: an optional HMR service getter used to
 *   leave its transaction before a settings write, and an error observer.
 * @returns `select(enable) => Promise<void>` with `selected()` and
 *   `dispose()` attached. Writes are serialized and any failure is reported to
 *   `onError` without rejecting the returned promise.
 */
export function makeSelectionController(settings, options = {}) {
  if (settings === undefined || settings === null || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function') {
    throw new TypeError('makeSelectionController needs the Host settings service')
  }
  const host = selectionHost(settings)
  const owner = { enabled: false, disposed: false }
  host.owners.add(owner)
  const report = (error) => {
    try { options.onError?.(error) } catch { /* an error observer must never break the queue */ }
  }
  const run = () => {
    try {
      return Promise.resolve(outsideReload(options.hmr, () => reconcileSelection(host, settings))).catch(report)
    } catch (error) {
      report(error)
      return Promise.resolve()
    }
  }
  const schedule = () => {
    const next = host.pending.then(run, run)
    host.pending = next
    return next
  }
  const select = (enable) => {
    owner.enabled = enable === true && owner.disposed !== true
    return schedule()
  }
  select.selected = () => {
    try {
      const info = readWebSelection(settings)
      return info.current ?? process.env.DSH_WEB_SEARCH_PROVIDER
    } catch {
      return undefined
    }
  }
  select.dispose = () => {
    if (owner.disposed) return host.pending
    owner.disposed = true
    owner.enabled = false
    host.owners.delete(owner)
    return schedule()
  }
  return select
}
