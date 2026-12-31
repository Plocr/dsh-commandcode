/**
 * Host integration for the multi-account Command Code stream router.
 *
 * The pure account pool (`account-pool.js`) and router (`multi-account-router.js`)
 * are deliberately host-free. This module connects them to the live DSH
 * services without changing the host:
 *
 *   - `piAiProviders.register(provider, profile)` creates one internal pi-ai
 *     route per enabled pool account. Each route is a copy of the current
 *     Command Code profile with only `apiKeyEnv` replaced by that account's
 *     credential reference, so pi-ai resolves the key per request from the
 *     normal credential seam. No key is ever stored here.
 *   - `llm.registerAdapter([routeId], adapter)` exposes one public composite
 *     route (`commandcode-pool` by default). On every stream it selects one
 *     account through the router and invokes the host `llm.stream()` for that
 *     account's internal route. Only the router may switch accounts, and only
 *     before any visible StreamChunk was emitted and only for an explicit
 *     account rejection (429/quota, 401/403/auth).
 *
 * The `llm/stream` waterfall cannot be used for this failover directly: a
 * Cordis listener's `next()` may be called only once, so a listener cannot
 * re-dispatch the same call after a failed attempt. A registered adapter that
 * calls `llm.stream()` for each fresh attempt is the supported seam.
 *
 * Multiple source profiles (protocol slots such as openai/anthropic/responses)
 * may be combined through the optional `getSourceProfiles()` callback. Each
 * enabled account then gets one internal route per non-empty source profile;
 * the composite route lists the union of their models and resolves/streams a
 * model through the source profile that owns it. With `getSourceProfile()`
 * only, behaviour is unchanged (one source protocol).
 *
 * `skipMissingCredentials` (default off) is passed through to the router: when
 * explicitly enabled, an account whose credential reference cannot be resolved
 * before the first request is skipped for that request via the pool's
 * per-request availability mask, without recording an account failure, without
 * mutating the source profile and without exposing old or new credential
 * values.
 *
 * Default-off: nothing is registered until `enabled()` agrees, a source
 * profile with a non-empty model catalog exists, and at least one enabled pool
 * account is present. Internal routes are visible to `llm.listProviders()` and
 * to the configurable-provider directory because the host has no
 * hide/internal-route facility; that UX gap is documented in
 * docs/design/multi-account.md rather than papered over.
 */

import { MULTI_ACCOUNT_RETRY_POLICY, MULTI_ACCOUNT_ROUTE_ID, createMultiAccountRouter } from './multi-account-router.js'
import { redactText } from './redaction.js'

export const MULTI_ACCOUNT_PROVIDER_NAME = 'Command Code Multi-Account (Experimental)'
export { MULTI_ACCOUNT_ROUTE_ID }

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hostError(message, code, extra = {}) {
  const error = new Error(message)
  error.name = 'MultiAccountHostError'
  error.code = code
  if (Number.isInteger(extra.status)) error.status = extra.status
  error.failure = Object.freeze({
    message,
    code,
    ...(Number.isInteger(extra.status) ? { status: extra.status } : {}),
  })
  return error
}

function wrapHostError(error, fallbackCode) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && error.code !== ''
    && error.failure && typeof error.failure.message === 'string') {
    return error
  }
  const message = error instanceof Error && typeof error.message === 'string' && error.message !== ''
    ? error.message
    : 'host model metadata lookup failed'
  const code = error && typeof error.code === 'string' && error.code !== '' ? error.code : fallbackCode
  const status = Number.isInteger(error?.status) ? error.status : undefined
  return hostError(message, code, status === undefined ? {} : { status })
}

function positiveInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function sourceModelList(source) {
  const profile = isRecord(source?.profile) ? source.profile : undefined
  return profile !== undefined && Array.isArray(profile.models) ? profile.models : []
}

const CREDENTIAL_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'cookie',
  'set-cookie',
])

/**
 * True when a source profile carries a literal credential in its static
 * headers. Copying such a profile onto per-account routes could send the old
 * credential instead of the selected account's key, so multi-account refuses
 * to copy it (fail-closed) instead of silently stripping user configuration.
 */
function hasCredentialBearingHeaders(profile) {
  const headers = profile?.headers
  if (!isRecord(headers)) return false
  return Object.keys(headers).some((name) => CREDENTIAL_HEADER_NAMES.has(name.trim().toLowerCase()))
}

function sourceForModel(sources, model) {
  if (typeof model !== 'string' || model === '') return undefined
  return sources.find((source) => sourceModelList(source)
    .some((entry) => isRecord(entry) && entry.id === model))
}

function publicSource(source) {
  return { key: source.key, profile: source.profile }
}

function cloneSourceStatus(source) {
  if (source === null || source === undefined) return null
  return {
    ...source,
    ...(Array.isArray(source.keys) ? { keys: [...source.keys] } : {}),
  }
}

/**
 * Normalize one source profile or an array of protocol source profiles.
 * Empty-catalog sources are ignored; all-empty yields `source-catalog-empty`.
 * Malformed entries, self-recursion, uncloneable auth configuration and
 * duplicate source keys fail closed with `source-profile-invalid`.
 */
function normalizeSources(raw, routeId) {
  let entries
  if (Array.isArray(raw)) entries = raw
  else if (raw === undefined || raw === null) entries = []
  else if (isRecord(raw)) entries = [raw]
  else return { error: 'source-profile-invalid' }
  if (entries.length === 0) return { error: 'source-catalog-empty' }
  const malformedCode = Array.isArray(raw) ? 'source-profile-invalid' : 'source-catalog-empty'
  const normalized = []
  const seen = new Set()
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (!isRecord(entry) || !isRecord(entry.profile) || !Array.isArray(entry.profile.models)) {
      return { error: malformedCode }
    }
    const profile = entry.profile
    if (profile.models.length === 0) continue
    if (entry.key === routeId) return { error: 'source-profile-invalid' }
    if (entry.key !== undefined && (typeof entry.key !== 'string' || entry.key === '')) {
      return { error: 'source-profile-invalid' }
    }
    if (profile.apiKeyEnv !== undefined && typeof profile.apiKeyEnv !== 'string') {
      return { error: 'source-profile-invalid' }
    }
    if (hasCredentialBearingHeaders(profile)) return { error: 'source-profile-invalid' }
    const key = typeof entry.key === 'string' ? entry.key : null
    // Route ids are stable for a given source order; the primary source keeps
    // the historical two-argument route id and later sources add this suffix.
    const identity = key ?? `source-${index}`
    if (seen.has(identity)) return { error: 'source-profile-invalid' }
    seen.add(identity)
    normalized.push({ key, identity, profile })
  }
  if (normalized.length === 0) return { error: 'source-catalog-empty' }
  return { sources: normalized }
}

/**
 * Stable internal route id for one pool account. Account ids are validated by
 * the pool, but base64url keeps the route key to [A-Za-z0-9_-] regardless.
 * Without `sourceKey` the id is the historical per-account route used for the
 * primary source profile; a supplied source key selects a per-source route.
 */
export function internalAccountProviderId(routeId, accountId, sourceKey) {
  const raw = sourceKey === undefined
    ? String(accountId)
    : `${String(accountId)}\u0000${String(sourceKey)}`
  const encoded = Buffer.from(raw, 'utf8').toString('base64url')
  return `${routeId}-acct-${encoded}`
}

function cloneProfileForAccount(sourceProfile, account) {
  const profile = structuredClone(sourceProfile)
  profile.apiKeyEnv = account.credentialRef
  const baseName = typeof profile.displayName === 'string' && profile.displayName !== ''
    ? profile.displayName
    : 'Command Code'
  profile.displayName = `${baseName} · ${account.label}`
  // One provider attempt only. The host retry coordinator never re-runs a
  // failed account attempt, even if this internal route is inspected directly.
  profile.retryPolicy = structuredClone(MULTI_ACCOUNT_RETRY_POLICY)
  return profile
}

function deriveResolvedModel(routeId, source, modelId) {
  const models = sourceModelList(source)
  const model = models.find((entry) => isRecord(entry) && entry.id === modelId)
  if (model === undefined) {
    throw hostError(
      `model "${modelId}" is not present in the Command Code source profile catalog`,
      'UNKNOWN_MODEL',
    )
  }
  const profile = source.profile
  const info = {
    provider: routeId,
    id: modelId,
    name: typeof model.name === 'string' && model.name !== '' ? model.name : modelId,
  }
  if (Array.isArray(model.input) && model.input.length > 0) info.inputModalities = [...model.input]
  const contextWindow = positiveInteger(model.contextWindow) ?? positiveInteger(profile.defaultContextWindow)
  if (contextWindow !== undefined) info.context = { contextWindow }
  const maxTokens = positiveInteger(model.maxTokens) ?? positiveInteger(profile.defaultMaxTokens)
  if (maxTokens !== undefined) info.defaultMaxTokens = maxTokens
  return info
}

function adoptSourceResolvedModel(routeId, modelId, resolved) {
  if (!isRecord(resolved)) {
    throw hostError('source route returned invalid model metadata', 'INVALID_RESPONSE')
  }
  if (typeof resolved.id === 'string' && resolved.id !== modelId) {
    throw hostError('source route returned metadata for a different model id', 'INVALID_RESPONSE')
  }
  const info = {
    provider: routeId,
    id: modelId,
    name: typeof resolved.name === 'string' && resolved.name !== '' ? resolved.name : modelId,
  }
  if (typeof resolved.description === 'string') info.description = resolved.description
  if (Array.isArray(resolved.inputModalities)) info.inputModalities = [...resolved.inputModalities]
  const ctxWindow = positiveInteger(resolved.context?.contextWindow)
  if (ctxWindow !== undefined) info.context = { contextWindow: ctxWindow }
  const maxTokens = positiveInteger(resolved.defaultMaxTokens)
  if (maxTokens !== undefined) info.defaultMaxTokens = maxTokens
  if (isRecord(resolved.reasoning) && Array.isArray(resolved.reasoning.efforts)) {
    const efforts = resolved.reasoning.efforts
      .filter((effort) => isRecord(effort) && typeof effort.id === 'string' && effort.id !== ''
        && typeof effort.name === 'string' && effort.name !== '')
      .map((effort) => ({
        id: effort.id,
        name: effort.name,
        ...(typeof effort.description === 'string' ? { description: effort.description } : {}),
      }))
    if (efforts.length > 0) {
      info.reasoning = {
        efforts,
        ...(typeof resolved.reasoning.defaultEffort === 'string' ? { defaultEffort: resolved.reasoning.defaultEffort } : {}),
      }
    }
  }
  if (resolved.systemPromptUpdate === 'in-history') info.systemPromptUpdate = 'in-history'
  if (resolved.toolUpdate === 'in-history' || resolved.toolUpdate === 'addition-only') {
    info.toolUpdate = resolved.toolUpdate
  }
  return info
}

function listedModelFromSource(routeId, entry) {
  if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') return undefined
  const listed = {
    provider: routeId,
    id: entry.id,
    name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : entry.id,
  }
  if (typeof entry.description === 'string') listed.description = entry.description
  if (Array.isArray(entry.inputModalities)) listed.inputModalities = [...entry.inputModalities]
  if (isRecord(entry.badge)) listed.badge = structuredClone(entry.badge)
  return listed
}

function safeCode(error, fallback) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && error.code !== '') return error.code
  return fallback
}

function safeErrorText(error) {
  const message = error instanceof Error && typeof error.message === 'string' ? error.message : String(error ?? '')
  return redactText(message, [], { limit: 200 })
}

/**
 * @param {object} options
 * @param {object} options.pool - `createAccountPool()` result.
 * @param {object} options.llm - host `llm` service (`registerAdapter`, `stream`).
 * @param {object} [options.piAiProviders] - host `piAiProviders` service (`register(provider, profile)`).
 * @param {Function} options.resolveApiKey - async credential reference resolver, used by the router before an attempt.
 * @param {Function} [options.getSourceProfile] - returns `{ key, profile }` (or a promise), or null/undefined; required when `getSourceProfiles` is absent.
 * @param {Function} [options.enabled] - explicit opt-in predicate; omitted means enabled once configured.
 * @param {Function} [options.resolveSourceModel] - optional `(model, signal, source) => Promise<LlmResolvedModelInfo>` from the host's source route.
 * @param {Function} [options.listSourceModels] - optional `(source) => Promise<LlmModelInfo[]>` from the host's source route.
 * @param {string} [options.routeId] - public composite provider route id.
 * @param {number} [options.maxAttempts] - bounded by pool account count inside the router.
 * @param {boolean} [options.skipMissingCredentials=false] - opt-in missing
 *   credential skip forwarded to the router.
 * @param {Function} [options.getSourceProfiles] - optional async callback
 *   returning an array of `{ key, profile }` source profiles to combine. Takes
 *   precedence over `getSourceProfile` when supplied.
 * @param {Function} [options.getAccountSource] - optional async callback
 *   `(account) => {key, profile}|null`. When supplied, each account registers
 *   its own source (so a Go account and a standard-tier account can coexist);
 *   omitted accounts fall back to the shared source profiles.
 */
export function createMultiAccountHost(options = {}) {
  if (!isRecord(options)) throw new TypeError('multi-account host options must be an object')
  const { pool, llm, piAiProviders, registerAccountRoute, resolveApiKey, getSourceProfile, getSourceProfiles, getAccountSource } = options
  if (!pool || typeof pool.list !== 'function' || typeof pool.select !== 'function' || typeof pool.reportFailure !== 'function') {
    throw new TypeError('multi-account host requires an account pool')
  }
  if (!llm || typeof llm.registerAdapter !== 'function' || typeof llm.stream !== 'function') {
    throw new TypeError('multi-account host requires the host llm service')
  }
  const routeId = typeof options.routeId === 'string' && options.routeId !== ''
    ? options.routeId : MULTI_ACCOUNT_ROUTE_ID
  if (typeof resolveApiKey !== 'function') throw new TypeError('multi-account host requires resolveApiKey(ref)')
  if (typeof getSourceProfile !== 'function' && typeof getSourceProfiles !== 'function') {
    throw new TypeError('multi-account host requires getSourceProfile() or getSourceProfiles()')
  }
  if (options.skipMissingCredentials !== undefined && typeof options.skipMissingCredentials !== 'boolean') {
    throw new TypeError('skipMissingCredentials must be a boolean when supplied')
  }
  const isEnabled = typeof options.enabled === 'function' ? options.enabled : () => true
  if (options.maxAttempts !== undefined && (!Number.isInteger(options.maxAttempts) || options.maxAttempts <= 0)) {
    throw new TypeError('maxAttempts must be a positive integer when supplied')
  }
  if (registerAccountRoute !== undefined && typeof registerAccountRoute !== 'function') {
    throw new TypeError('registerAccountRoute must be a function when supplied')
  }
  if (getAccountSource !== undefined && typeof getAccountSource !== 'function') {
    throw new TypeError('getAccountSource must be a function when supplied')
  }

  const internals = new Map()
  const accountSourcesById = new Map()
  const accountRouteProviders = new Map()
  let compositeDispose
  let compositeAdapter
  let currentSources = []
  let disposed = false
  let syncQueue = Promise.resolve()
  let lastStatus = {
    routeId,
    enabled: false,
    registered: false,
    reason: 'uninitialized',
    registrationError: null,
    registrationMessage: null,
    source: null,
    sourceCount: 0,
    accountCount: 0,
    internalRoutes: [],
  }

  function currentStatus(overrides = {}) {
    return {
      ...lastStatus,
      ...overrides,
      source: overrides.source !== undefined
        ? cloneSourceStatus(overrides.source)
        : cloneSourceStatus(lastStatus.source),
      internalRoutes: (overrides.internalRoutes ?? lastStatus.internalRoutes).map((entry) => ({ ...entry })),
    }
  }

  function disposeComposite() {
    if (compositeDispose === undefined) return
    try { compositeDispose() } catch { /* host may already have withdrawn it */ }
    compositeDispose = undefined
  }

  function disposeInternal(provider) {
    const entry = internals.get(provider)
    if (entry === undefined) return
    try { entry.handle() } catch { /* best-effort cleanup */ }
    internals.delete(provider)
  }

  function disposeAllInternal() {
    for (const provider of [...internals.keys()]) disposeInternal(provider)
  }

  function failClosed(base, code, error) {
    disposeComposite()
    disposeAllInternal()
    currentSources = []
    accountSourcesById.clear()
    accountRouteProviders.clear()
    const registrationError = typeof code === 'string' && code !== '' ? code : 'REGISTRATION_FAILED'
    lastStatus = currentStatus({
      ...base,
      registered: false,
      registrationError,
      registrationMessage: error === undefined ? null : safeErrorText(error),
      reason: registrationError,
      source: null,
      sourceCount: 0,
      accountCount: 0,
      internalRoutes: [],
    })
    return currentStatus()
  }

  /**
   * The public composite adapter. It is created once and kept across syncs;
   * `currentSources` and `internals` are consulted at call time.
   */
  function buildCompositeAdapter() {
    async function listModels(provider) {
      if (provider !== routeId) {
        throw hostError(`multi-account adapter only serves route "${routeId}"`, 'UNSUPPORTED_PROVIDER')
      }
      if (currentSources.length === 0) return []
      const seen = new Set()
      const listed = []
      for (const source of currentSources) {
        let entries
        if (typeof options.listSourceModels === 'function') {
          try {
            entries = await options.listSourceModels(publicSource(source))
          } catch (error) {
            throw wrapHostError(error, 'SOURCE_MODELS_UNAVAILABLE')
          }
        }
        if (!Array.isArray(entries)) {
          entries = sourceModelList(source).map((entry) => (isRecord(entry) && entry.inputModalities === undefined && Array.isArray(entry.input)
            ? { ...entry, inputModalities: entry.input }
            : entry))
        }
        for (const entry of entries) {
          const mapped = listedModelFromSource(routeId, entry)
          if (mapped === undefined || seen.has(mapped.id)) continue
          seen.add(mapped.id)
          listed.push(mapped)
        }
      }
      return listed
    }

    async function resolveModel(provider, model, signal) {
      if (provider !== routeId) {
        throw hostError(`multi-account adapter only serves route "${routeId}"`, 'UNSUPPORTED_PROVIDER')
      }
      if (signal?.aborted) throw hostError('model resolution aborted', 'ABORTED')
      if (currentSources.length === 0) {
        throw hostError('the Command Code source profile is not available', 'SOURCE_PROFILE_UNAVAILABLE')
      }
      const source = sourceForModel(currentSources, model)
      if (source === undefined) {
        throw hostError(
          `model "${model}" is not present in the Command Code source profile catalog`,
          'UNKNOWN_MODEL',
        )
      }
      const fallback = deriveResolvedModel(routeId, source, model)
      if (typeof options.resolveSourceModel === 'function') {
        let resolved
        try {
          resolved = await options.resolveSourceModel(model, signal, publicSource(source))
        } catch (error) {
          throw wrapHostError(error, 'SOURCE_MODEL_UNAVAILABLE')
        }
        if (signal?.aborted) throw hostError('model resolution aborted', 'ABORTED')
        if (resolved !== undefined) return adoptSourceResolvedModel(routeId, model, resolved)
      }
      return fallback
    }

    async function prepareCall(provider, model, signal) {
      const resolved = await resolveModel(provider, model, signal)
      return {
        model: resolved,
        stream: (requestOptions) => router.stream(requestOptions),
      }
    }

    return {
      providerInfo(provider) {
        return { id: typeof provider === 'string' && provider !== '' ? provider : routeId, name: MULTI_ACCOUNT_PROVIDER_NAME }
      },
      providerRetryPolicy() {
        return MULTI_ACCOUNT_RETRY_POLICY
      },
      imageRequestPricing() {
        return undefined
      },
      imageRequestTarget(_provider, _model, image) {
        return {
          width: image.width,
          height: image.height,
          maxImageBytes: image.bytes,
          imageTargetBytes: image.bytes,
        }
      },
      listModels,
      resolveModel,
      prepareCall,
      stream(requestOptions) {
        return router.stream(requestOptions)
      },
    }
  }

  async function* streamUpstream(attempt) {
    // `attempt.apiKey` is only validated by the router and never logged or
    // forwarded; the internal pi-ai route resolves its own `apiKeyEnv` ref.
    const accountId = attempt?.account?.id
    if (currentSources.length === 0) {
      throw hostError('the Command Code source profile is not available', 'SOURCE_PROFILE_UNAVAILABLE')
    }
    const accountSourceList = accountSourcesById.get(accountId) ?? currentSources
    const source = sourceForModel(accountSourceList, attempt?.request?.model)
    if (source === undefined) {
      throw hostError(
        `model "${String(attempt?.request?.model ?? '')}" is not present in the Command Code source profile catalog`,
        'UNKNOWN_MODEL',
      )
    }
    const internalProvider = accountId === undefined
      ? undefined
      : accountRouteProviders.get(`${accountId}\u0000${source.identity}`)
        ?? (typeof getAccountSource !== 'function'
          ? internalAccountProviderId(routeId, accountId, currentSources.indexOf(source) === 0 ? undefined : source.identity)
          : undefined)
    if (internalProvider === undefined || !internals.has(internalProvider)) {
      throw hostError(
        `no internal Command Code route is registered for account "${String(accountId ?? '')}"`,
        'ACCOUNT_ROUTE_UNAVAILABLE',
      )
    }
    const upstream = llm.stream({ ...attempt.request, provider: internalProvider })
    if (!upstream || typeof upstream[Symbol.asyncIterator] !== 'function') {
      throw hostError('host llm.stream did not return an async iterable', 'TRANSPORT')
    }
    for await (const chunk of upstream) yield chunk
  }

  const router = createMultiAccountRouter({
    pool,
    resolveApiKey,
    streamUpstream,
    providerId: routeId,
    accountSupportsModel: (account, model) => {
      const accountSourceList = accountSourcesById.get(account?.id)
      if (typeof getAccountSource === 'function' && accountSourceList === undefined) return false
      return sourceForModel(accountSourceList ?? currentSources, model) !== undefined
    },
    ...(options.maxAttempts === undefined ? {} : { maxAttempts: options.maxAttempts }),
    ...(options.skipMissingCredentials === undefined ? {} : { skipMissingCredentials: options.skipMissingCredentials }),
  })
  compositeAdapter = buildCompositeAdapter()

  async function syncNow() {
    if (disposed) return currentStatus({ reason: 'disposed' })
    let enabled = false
    try {
      enabled = (await isEnabled()) === true
    } catch {
      enabled = false
    }
    if (disposed) return currentStatus({ reason: 'disposed' })
    const base = { routeId, enabled }
    if (!enabled) {
      disposeComposite()
      disposeAllInternal()
      currentSources = []
      accountSourcesById.clear()
      accountRouteProviders.clear()
      lastStatus = currentStatus({
        ...base, registered: false, reason: 'disabled', registrationError: null, registrationMessage: null,
        source: null, sourceCount: 0, accountCount: 0, internalRoutes: [],
      })
      return currentStatus()
    }

    let rawSources
    try {
      rawSources = typeof getSourceProfiles === 'function'
        ? await getSourceProfiles()
        : await getSourceProfile()
    } catch (error) {
      return failClosed(base, 'source-profile-unavailable', error)
    }
    if (disposed) return currentStatus({ reason: 'disposed' })
    // Source profiles are copied route profiles. Refuse self-recursion,
    // malformed credential-reference fields and literal credential headers
    // instead of guessing; empty model catalogs mean there is nothing to route.
    const normalized = normalizeSources(rawSources, routeId)
    if (normalized.error !== undefined) return failClosed(base, normalized.error)
    const sources = normalized.sources
    const customRoutes = typeof registerAccountRoute === 'function'
    if (!customRoutes && (piAiProviders === undefined || piAiProviders === null || typeof piAiProviders.register !== 'function')) {
      return failClosed(base, 'pi-ai-providers-unavailable')
    }

    const accounts = pool.list().filter((account) => account.enabled === true)
    if (accounts.length === 0) {
      disposeComposite()
      disposeAllInternal()
      currentSources = []
      accountSourcesById.clear()
      accountRouteProviders.clear()
      lastStatus = currentStatus({
        ...base, registered: false, reason: 'no-accounts', registrationError: null, registrationMessage: null,
        source: null, sourceCount: 0, accountCount: 0, internalRoutes: [],
      })
      return currentStatus()
    }

    // Reconcile internal routes first. Without getAccountSource every account
    // shares the current tier's source profiles (historical behavior). With it,
    // each account can carry its own tier/source; mixed Go and standard plans
    // then coexist under the composite route.
    const perAccountSources = new Map()
    const catalogSources = new Map()
    const nextRouteProviders = new Map()
    if (typeof getAccountSource === 'function') {
      for (const account of accounts) {
        let rawAccountSource
        try {
          rawAccountSource = await getAccountSource({
            id: account.id,
            label: account.label,
            credentialRef: account.credentialRef,
          })
        } catch (error) {
          return failClosed(base, safeCode(error, 'source-profile-unavailable'), error)
        }
        if (disposed) return currentStatus({ reason: 'disposed' })
        // `null` means this enabled account belongs to another active tier and
        // is intentionally not routed in this group. Other accounts remain
        // eligible; an empty group is reported as no-accounts below.
        if (rawAccountSource === null) continue
        const normalizedAccount = normalizeSources(rawAccountSource ?? sources, routeId)
        if (normalizedAccount.error !== undefined) return failClosed(base, normalizedAccount.error)
        perAccountSources.set(account.id, normalizedAccount.sources)
        for (const source of normalizedAccount.sources) {
          if (!catalogSources.has(source.identity)) catalogSources.set(source.identity, source)
        }
      }
    } else {
      for (const account of accounts) perAccountSources.set(account.id, sources)
      for (const source of sources) catalogSources.set(source.identity, source)
    }
    if (perAccountSources.size === 0) {
      disposeComposite()
      disposeAllInternal()
      currentSources = []
      accountSourcesById.clear()
      accountRouteProviders.clear()
      lastStatus = currentStatus({
        ...base, registered: false, reason: 'no-accounts', registrationError: null, registrationMessage: null,
        source: null, sourceCount: 0, accountCount: 0, internalRoutes: [],
      })
      return currentStatus()
    }
    const desired = new Map()
    for (const account of accounts) {
      const accountSources = perAccountSources.get(account.id)
      if (accountSources === undefined) continue
      for (let index = 0; index < accountSources.length; index += 1) {
        const source = accountSources[index]
        const provider = accountSources.length === 1
          ? internalAccountProviderId(routeId, account.id)
          : internalAccountProviderId(routeId, account.id, index === 0 ? undefined : source.identity)
        let profile
        try {
          profile = cloneProfileForAccount(source.profile, account)
        } catch (error) {
          return failClosed(base, 'profile-invalid', error)
        }
        desired.set(provider, {
          accountId: account.id,
          credentialRef: account.credentialRef,
          sourceKey: source.key,
          sourceIdentity: source.identity,
          profile,
        })
        nextRouteProviders.set(`${account.id}\u0000${source.identity}`, provider)
      }
    }
    for (const provider of [...internals.keys()]) {
      if (!desired.has(provider)) disposeInternal(provider)
    }
    try {
      const registerInternal = (provider, wanted) => customRoutes
        ? registerAccountRoute(provider, {
          accountId: wanted.accountId, credentialRef: wanted.credentialRef,
          sourceKey: wanted.sourceKey, sourceIdentity: wanted.sourceIdentity,
          profile: wanted.profile,
        })
        : piAiProviders.register(provider, wanted.profile)
      for (const [provider, wanted] of desired) {
        const existing = internals.get(provider)
        if (existing === undefined) {
          const handle = registerInternal(provider, wanted)
          if (typeof handle !== 'function') {
            throw hostError('host internal route registration did not return a disposer', 'registration-failed')
          }
          internals.set(provider, {
            accountId: wanted.accountId,
            credentialRef: wanted.credentialRef,
            sourceKey: wanted.sourceKey,
            sourceIdentity: wanted.sourceIdentity,
            profile: wanted.profile,
            handle,
          })
        } else if (existing.credentialRef !== wanted.credentialRef
          || existing.sourceIdentity !== wanted.sourceIdentity
          || JSON.stringify(existing.profile) !== JSON.stringify(wanted.profile)) {
          if (typeof existing.handle.replace === 'function') {
            existing.handle.replace(wanted.profile)
            existing.credentialRef = wanted.credentialRef
            existing.accountId = wanted.accountId
            existing.sourceKey = wanted.sourceKey
            existing.sourceIdentity = wanted.sourceIdentity
            existing.profile = wanted.profile
          } else if (customRoutes) {
            try { existing.handle() } catch { /* best-effort cleanup before re-register */ }
            const handle = registerInternal(provider, wanted)
            if (typeof handle !== 'function') {
              internals.delete(provider)
              throw hostError('host internal route registration did not return a disposer', 'registration-failed')
            }
            internals.set(provider, {
              accountId: wanted.accountId,
              credentialRef: wanted.credentialRef,
              sourceKey: wanted.sourceKey,
              sourceIdentity: wanted.sourceIdentity,
              profile: wanted.profile,
              handle,
            })
          } else {
            throw hostError('host piAiProviders registration has no replace()', 'registration-failed')
          }
        }
      }
    } catch (error) {
      return failClosed(base, safeCode(error, 'internal-route-registration-failed'), error)
    }

    const nextAccountSources = new Map()
    for (const [accountId, accountSources] of perAccountSources) {
      nextAccountSources.set(accountId, accountSources.map((source) => ({
        key: source.key,
        identity: source.identity,
        profile: structuredClone(source.profile),
      })))
    }
    // Publish both maps only after every internal route has reconciled. Keeping
    // the previous maps during asynchronous source discovery lets concurrent
    // requests keep resolving their existing account routes instead of seeing
    // an empty map and failing with NO_AVAILABLE_ACCOUNT.
    accountSourcesById.clear()
    accountRouteProviders.clear()
    for (const [accountId, sourcesForAccount] of nextAccountSources) accountSourcesById.set(accountId, sourcesForAccount)
    for (const [routeKey, provider] of nextRouteProviders) accountRouteProviders.set(routeKey, provider)
    currentSources = [...catalogSources.values()].map((source) => ({
      key: source.key,
      identity: source.identity,
      profile: structuredClone(source.profile),
    }))
    if (compositeDispose === undefined) {
      try {
        const handle = llm.registerAdapter([routeId], compositeAdapter)
        if (typeof handle !== 'function') {
          throw hostError('host llm.registerAdapter did not return a disposer', 'registration-failed')
        }
        compositeDispose = handle
      } catch (error) {
        return failClosed(base, safeCode(error, 'registration-failed'), error)
      }
    }
    lastStatus = currentStatus({
      ...base,
      registered: true,
      reason: 'active',
      registrationError: null,
      registrationMessage: null,
      source: {
        key: currentSources[0].key,
        ...(currentSources.length > 1 ? { keys: currentSources.map((entry) => entry.key) } : {}),
      },
      sourceCount: currentSources.length,
      accountCount: perAccountSources.size,
      internalRoutes: [...internals.entries()].map(([provider, entry]) => ({
        provider,
        accountId: entry.accountId,
        credentialRef: entry.credentialRef,
        sourceKey: entry.sourceKey,
      })),
    })
    return currentStatus()
  }

  function sync() {
    const run = syncQueue.catch(() => undefined).then(syncNow)
    syncQueue = run
    return run
  }

  function dispose() {
    if (disposed) return
    disposed = true
    disposeComposite()
    disposeAllInternal()
    currentSources = []
    accountSourcesById.clear()
    accountRouteProviders.clear()
    lastStatus = currentStatus({
      enabled: false, registered: false, reason: 'disposed', registrationError: null, registrationMessage: null,
      source: null, sourceCount: 0, accountCount: 0, internalRoutes: [],
    })
  }

  return {
    providerId: routeId,
    get adapter() { return compositeAdapter },
    sync,
    dispose,
    status: () => currentStatus(),
    /** True when `provider` is one of the internal account routes this host registered. */
    isInternalProvider(provider) {
      return typeof provider === 'string' && internals.has(provider)
    },
  }
}
