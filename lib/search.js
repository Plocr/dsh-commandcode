/**
 * Command Code web search — dsh's `web_search` tool served by the same
 * subscription that serves chat.
 *
 * The stock deployment backs `web_search` with a DeepSeek Messages call, which
 * needs a second credential and a second bill. Command Code's Provider API
 * exposes `/v1/web-search` against the account key the chat routes already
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
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

/** The provider id this plugin registers and selects. */
export const SEARCH_PROVIDER_ID = 'commandcode'

/** The endpoint, on the API root rather than the chat base. */
export const SEARCH_ROUTE = '/v1/web-search'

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
* Map one `/v1/web-search` body onto the seam's result.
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

    /**
     * DSH 0.4 asks this before offering a search-backed model call. It must be
     * a local configuration check only (no network probe), and unlike
     * `available()` it may resolve the credential asynchronously. Missing or
     * unreadable credentials mean "not ready"; a disabled/misconfigured
     * provider is not ready either. The actual search still reports its own
     * actionable errors.
     */
    async ready() {
      if (this.available() !== true || deps.signal?.aborted === true) return false
      try {
        const key = await deps.resolveKey()
        return typeof key === 'string' && key.trim() !== ''
      } catch {
        return false
      }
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
      let attempts = 0
      let transportError
      const requestBody = JSON.stringify({ query, numResults: clampResults(request?.maxResults) })
      // The current official CLI transport (command-code 1.100.3) speaks the
      // /v1 surface and identifies itself as the CLI. The vendor's Cloudflare
      // gateway intermittently answers 502/52x or closes the connection while
      // a search backend is unavailable. Retry a small bounded number of times
      // with exponential backoff, honour Retry-After, and fit every wait inside
      // the tool-call deadline. Four attempts (initial 300ms, capped 2s) add
      // only ~2.1s of delay when failures are immediate.
      const requestedAttempts = Number.isFinite(deps.maxAttempts) ? Math.floor(deps.maxAttempts) : 4
      const maxAttempts = Math.max(1, Math.min(10, requestedAttempts))
      const baseDelay = Number.isFinite(deps.retryDelayMs) && deps.retryDelayMs >= 0 ? deps.retryDelayMs : 300
      const maxDelay = Number.isFinite(deps.maxRetryDelayMs) && deps.maxRetryDelayMs >= 0 ? deps.maxRetryDelayMs : 2_000
      const transientStatuses = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 529])
      const delayFor = (attempt, retryAfter) => {
        if (retryAfter !== undefined) return Math.min(Math.max(0, retryAfter), maxDelay)
        return Math.min(baseDelay * 2 ** (attempt - 1), maxDelay)
      }
      const retryAfterOf = (value) => {
        const raw = value?.headers?.get?.('retry-after')
        if (typeof raw !== 'string' || raw.trim() === '') return undefined
        const seconds = Number(raw)
        if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
        const at = Date.parse(raw)
        return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined
      }
      const awaitRetry = async (delayMs) => {
        if (delayMs <= 0) return
        try {
          await abortable(new Promise((resolve) => setTimeout(resolve, delayMs)), signal)
        } catch (error) {
          if (signal?.reason?.name === 'TimeoutError') throw new Error('Command Code web search timed out')
          if (signal?.aborted || isAbort(error)) throw new Error('Command Code web search aborted')
          throw error
        }
      }
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        attempts = attempt
        transportError = undefined
        response = undefined
        try {
          response = await abortable(fetch(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json',
              authorization: `Bearer ${key}`,
              'user-agent': 'cli',
              'x-command-code-version': COMMAND_CODE_CLI_VERSION,
              'x-cli-environment': 'production',
              'x-cli-surface': 'cli',
            },
            body: requestBody,
            ...signal ? { signal } : {},
            redirect: 'manual',
          }), signal)
        } catch (error) {
          if (signal?.reason?.name === 'TimeoutError') throw new Error('Command Code web search timed out')
          if (signal?.aborted || isAbort(error)) throw new Error('Command Code web search aborted')
          transportError = error instanceof Error ? error.message : String(error)
          if (attempt < maxAttempts) {
            await awaitRetry(delayFor(attempt))
            continue
          }
          throw new Error(`Command Code web search request failed: ${transportError} after ${attempt} attempts`)
        }
        if (!transientStatuses.has(response.status) || attempt === maxAttempts) break
        let retryAfter
        try { retryAfter = retryAfterOf(response) } catch { /* diagnostics only */ }
        try { await response.body?.cancel?.() } catch { /* diagnostics only */ }
        await awaitRetry(delayFor(attempt, retryAfter))
      }

      if (!response.ok) {
        let detail = ''
        try {
          const parsed = await abortable(response.json(), signal)
          const message = typeof parsed?.error === 'string' ? parsed.error
            : typeof parsed?.error?.message === 'string' ? parsed.error.message
              : typeof parsed?.message === 'string' ? parsed.message : undefined
          if (typeof message === 'string' && message.trim() !== '') detail = `: ${message.trim().slice(0, 240)}`
        } catch (error) {
          if (signal?.reason?.name === 'TimeoutError' || error?.name === 'TimeoutError') throw new Error('Command Code web search timed out')
          if (signal?.aborted || isAbort(error)) throw new Error('Command Code web search aborted')
          /* a non-JSON error body still leaves the status */
        }
        throw new Error(`Command Code web search failed (HTTP ${response.status})${detail}${attempts > 1 ? ` after ${attempts} attempts` : ''}`)
      }

      let payload
      try {
        payload = await abortable(response.json(), signal)
      } catch (error) {
        if (signal?.reason?.name === 'TimeoutError' || error?.name === 'TimeoutError') throw new Error('Command Code web search timed out')
        if (signal?.aborted || isAbort(error)) throw new Error('Command Code web search aborted')
        throw new Error('Command Code web search returned an unparseable body')
      }
      if (!payload || payload.error !== undefined || !Array.isArray(payload.results)) throw new Error('Command Code web search returned an error or unexpected body')
      return mapSearchPayload(payload)
      } finally { operation.release() }
    },
  }
}

/**
 * DSH has one global search-provider registry keyed by `provider.id`. Two
 * mounted rows of this plugin (or an HMR replacement overlapping the old
 * fiber) still describe the same Command Code account capability, so they
 * share one registered provider instead of the second registration throwing
 * `WEB_DUPLICATE_PROVIDER`. The shared facade delegates to whichever live
 * owner is currently enabled/usable; the underlying registration is disposed
 * only when the last owner releases it.
 */
const sharedSearchProvidersKey = Symbol.for('dsh-commandcode/shared-search-providers/v1')
const sharedSearchProviders = globalThis[sharedSearchProvidersKey] ??= new WeakMap()

export function acquireSharedSearchProvider(web, provider) {
  let host = sharedSearchProviders.get(web)
  if (host === undefined) {
    const owners = new Map()
    const pick = () => {
      let fallback
      for (const candidate of owners.values()) {
        if (fallback === undefined) fallback = candidate
        if (candidate.available?.() === true) return candidate
      }
      return fallback
    }
    const shared = {
      id: provider.id,
      title: provider.title,
      description: provider.description,
      available() {
        for (const candidate of owners.values()) if (candidate.available?.() === true) return true
        return false
      },
      async ready(llmProvider) {
        if (shared.available() !== true) return false
        const candidate = pick()
        if (candidate === undefined) return false
        if (typeof candidate.ready === 'function') return await candidate.ready(llmProvider)
        return true
      },
      async search(request, signal) {
        const candidate = pick()
        if (candidate === undefined) throw new Error('Command Code web search is not available')
        return await candidate.search(request, signal)
      },
    }
    const dispose = web.registerSearchProvider(shared)
    host = { owners, dispose }
    sharedSearchProviders.set(web, host)
  }
  host.owners.set(provider, provider)
  let released = false
  return () => {
    if (released) return
    released = true
    host.owners.delete(provider)
    if (host.owners.size === 0) {
      sharedSearchProviders.delete(web)
      try { host.dispose?.() } catch { /* the web service may already be gone */ }
    }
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
const selectionRegistryKey = Symbol.for('dsh-commandcode/search-selection/v1')
const selectionRegistry = globalThis[selectionRegistryKey] ??= { files: new Map(), memory: new WeakMap() }

function selectionHost(settings) {
  const document = typeof settings.documentPath === 'string' ? settings.documentPath : undefined
  const registry = document ? selectionRegistry.files : selectionRegistry.memory
  const identity = document ?? settings
  let host = registry.get(identity)
  if (host === undefined) {
    host = {
      owners: new Set(),
      held: false,
      wrote: false,
      previous: undefined,
      pending: Promise.resolve(),
      // The durable half of ownership. Without it an unclean stop (or a
      // normal process restart) loses `wrote/previous`, leaving an explicit
      // `searchProvider: commandcode` in the profile after the provider is
      // gone; DSH then refuses to fall back to another provider. Persist the
      // hold before the settings write and delete it after the restore.
      file: document === undefined ? undefined : `${document}.commandcode-search.json`,
      loaded: false,
    }
    registry.set(identity, host)
  }
  return host
}

async function loadSelectionHold(host) {
  if (host.loaded) return
  host.loaded = true
  if (host.file === undefined) return
  try {
    const saved = JSON.parse(await readFile(host.file, 'utf8'))
    if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return
    host.held = saved.held === true
    host.wrote = saved.wrote === true
    host.previous = typeof saved.previous === 'string' ? saved.previous : undefined
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

async function persistSelectionHold(host) {
  if (host.file === undefined) return
  if (!host.held || host.wrote !== true) {
    try { await unlink(host.file) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    return
  }
  const temp = `${host.file}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, JSON.stringify({ held: true, wrote: true, previous: host.previous ?? null }), { mode: 0o600, flag: 'wx' })
    await rename(temp, host.file)
  } finally {
    await unlink(temp).catch(() => {})
  }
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
  await loadSelectionHold(host)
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
          await persistSelectionHold(host)
          return
        }
        // The deployment already selected this provider through the official
        // environment override. Do not persist a redundant profile override
        // (and later remove only what we actually wrote).
        if (info.current === undefined && process.env.DSH_WEB_SEARCH_PROVIDER === SEARCH_PROVIDER_ID) {
          host.wrote = false
          host.previous = undefined
          await persistSelectionHold(host)
          return
        }
        // Capture the value this write displaces. A value previously selected
        // only by the environment has `wrote=false`; if someone later changes
        // the profile while we are active, re-asserting our id displaces that
        // new value too, so it becomes the value to restore on release.
        host.wrote = true
        host.previous = info.current
        await persistSelectionHold(host)
      }
      if (info.current === SEARCH_PROVIDER_ID) return
      if (host.wrote !== true || host.previous !== info.current) {
        host.wrote = true
        host.previous = info.current
        await persistSelectionHold(host)
      }
      try {
        await settings.mutate(SEARCH_SETTINGS_NS, [{ op: 'set', path: [SEARCH_PROVIDER_FIELD], value: SEARCH_PROVIDER_ID }], info.revision)
        return
      } catch (error) {
        if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
        throw error
      }
    }
    // A profile can keep `searchProvider: commandcode` from a previous
    // process that exited without a sidecar (or from a manually written
    // value). While this plugin is not holding the seat — notably on Go,
    // where Command Code search is never enabled — leaving that explicit id
    // in place makes DSH fail every web_search with
    // WEB_PROVIDER_CONFIGURED_UNAVAILABLE. That value is unusable by
    // definition here, so clear it and let DSH auto-select an available
    // provider. Values naming any other provider are never touched.
    if (!host.held) {
      if (info.current !== SEARCH_PROVIDER_ID) return
      try {
        await settings.mutate(SEARCH_SETTINGS_NS, [{ op: 'unset', path: [SEARCH_PROVIDER_FIELD] }], info.revision)
        return
      } catch (error) {
        if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
        throw error
      }
    }
    const { wrote, previous } = host
    if (wrote !== true || info.current !== SEARCH_PROVIDER_ID) {
      host.held = false
      host.wrote = false
      host.previous = undefined
      await persistSelectionHold(host)
      if (info.current !== SEARCH_PROVIDER_ID) return
      try {
        await settings.mutate(SEARCH_SETTINGS_NS, [{ op: 'unset', path: [SEARCH_PROVIDER_FIELD] }], info.revision)
        return
      } catch (error) {
        if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
        throw error
      }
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
      await persistSelectionHold(host)
      return
    } catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
      throw error
    }
  }
  throw new Error(`could not reconcile "${SEARCH_SETTINGS_NS}.${SEARCH_PROVIDER_FIELD}" after concurrent edits`)
}

/**
 * Explicitly replace (or clear) the shared web search provider.
 *
 * This is the write half used by onboarding/settings after the selection
 * controller has already released its lease. `provider` is a registered
 * provider id, or `undefined`/empty to restore DSH's automatic selection.
 * Revision conflicts are retried against fresh state so the caller never
 * overwrites a concurrent edit; a missing `web` namespace is a hard error.
 */
export async function writeSearchProviderSelection(settings, provider, options = {}) {
  const selected = typeof provider === 'string' && provider.trim() !== '' ? provider.trim() : undefined
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const info = readWebSelection(settings)
    if (!info.available) throw new Error(`the "${SEARCH_SETTINGS_NS}" settings namespace is unavailable`)
    if (info.current === selected) return
    const op = selected === undefined
      ? { op: 'unset', path: [SEARCH_PROVIDER_FIELD] }
      : { op: 'set', path: [SEARCH_PROVIDER_FIELD], value: selected }
    try {
      await outsideReload(options.hmr, () => settings.mutate(SEARCH_SETTINGS_NS, [op], info.revision))
      return
    } catch (error) {
      if (error?.code === 'SETTINGS_CONFLICT' && attempt < 2) continue
      throw error
    }
  }
  throw new Error(`could not update "${SEARCH_SETTINGS_NS}.${SEARCH_PROVIDER_FIELD}" after concurrent edits`)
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
