/**
 * Lifecycle for the experimental commandcode-go provider.
 *
 * Registration is intentionally opt-in and default-off: the provider route
 * exists only while a confirmed Go account, a current recorded consent, the
 * operator kill switch being off, and an available host `llm` service all
 * agree. Disabling or changing any of those removes the route immediately.
 * This module never performs a request itself; requests only happen when a
 * caller streams through the registered adapter.
 */

import { createGoProviderAdapter, GO_PROVIDER_ID } from './go-provider.js'

function errorStatus(error, fallback) {
  return {
    registered: false,
    registrationError: typeof error?.code === 'string' && error.code !== '' ? error.code : fallback,
  }
}

/**
 * @param {object} options
 * @param {object} [options.guard] - a GoCompatibilityGuard instance; required.
 * @param {Function} [options.getAccount] - async account info getter.
 * @param {Function} [options.resolveApiKey] - credential getter used by the adapter.
 * @param {Function} [options.hasCredential] - async prerequisite checked only
 *   while registration is otherwise allowed; false/throw unregisters the route.
 * @param {Function|Array} [options.models] - verified Go model catalog.
 * @param {object} [options.llm] - host llm service (ctx.get('llm')).
 * @param {Function} [options.saveState] - persist guard.toJSON(); never receives keys.
 * @param {Function} [options.fetch], [options.now], [options.timeoutMs] - adapter transport hooks.
 */
export function createGoRuntime(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('runtime options must be an object')
  const guard = options.guard
  if (guard === null || typeof guard !== 'object' || typeof guard.canUse !== 'function'
    || typeof guard.enable !== 'function' || typeof guard.disable !== 'function') {
    throw new TypeError('createGoRuntime requires a GoCompatibilityGuard-compatible guard')
  }
  if (typeof options.getAccount !== 'function') throw new TypeError('createGoRuntime requires getAccount()')
  const getLlm = () => (typeof options.getLlm === 'function' ? options.getLlm() : options.llm)
  let registration
  let adapter
  let disposed = false
  let refreshQueue = Promise.resolve()
  let lastStatus = {
    visible: false, allowed: false, reason: 'uninitialized', registered: false,
    registrationError: null, needsConsent: false, needsReconsent: false,
    account: null, versions: typeof guard.versions === 'object' ? { ...guard.versions } : null,
    killSwitch: guard.killSwitch === true,
  }

  async function readAccount() {
    return await options.getAccount()
  }

  function buildAdapter() {
    if (adapter !== undefined) return adapter
    adapter = createGoProviderAdapter({
      guard,
      getAccount: readAccount,
      resolveApiKey: options.resolveApiKey,
      models: options.models,
      zdr: options.zdr,
      fetch: options.fetch,
      now: options.now,
      timeoutMs: options.timeoutMs,
    })
    return adapter
  }

  function disposeRegistration() {
    if (registration === undefined) return
    try {
      if (typeof registration === 'function') registration()
    } catch { /* host may already have withdrawn the registration */ }
    registration = undefined
  }

  function snapshot(overrides = {}) {
    return { ...lastStatus, ...overrides }
  }

  async function refreshNow() {
    if (disposed) return snapshot()
    let account
    try {
      account = await readAccount()
    } catch {
      disposeRegistration()
      lastStatus = snapshot({
        visible: false, allowed: false, registered: false, registrationError: null,
        reason: 'account-unavailable', needsConsent: false, needsReconsent: false,
      })
      return lastStatus
    }
    let decision
    try {
      decision = guard.canUse(account)
    } catch {
      disposeRegistration()
      lastStatus = snapshot({
        visible: false, allowed: false, registered: false, registrationError: 'guard-error',
        reason: 'guard-error', needsConsent: false, needsReconsent: false, account: account ?? null,
      })
      return lastStatus
    }
    const base = {
      visible: decision.visible === true,
      allowed: decision.allowed === true,
      reason: typeof decision.reason === 'string' ? decision.reason : 'guard-invalid',
      needsConsent: decision.needsConsent === true,
      needsReconsent: decision.needsReconsent === true,
      account: decision.account ?? null,
      versions: decision.versions ?? (typeof guard.versions === 'object' ? { ...guard.versions } : null),
      killSwitch: guard.killSwitch === true,
      registrationError: null,
    }
    if (!base.allowed || base.account?.kind !== 'go') {
      disposeRegistration()
      lastStatus = snapshot({ ...base, registered: false })
      return lastStatus
    }
    const llm = getLlm()
    if (llm === null || typeof llm !== 'object' || typeof llm.registerAdapter !== 'function') {
      disposeRegistration()
      lastStatus = snapshot({ ...base, registered: false, registrationError: 'llm-unavailable' })
      return lastStatus
    }
    if (typeof options.hasCredential === 'function') {
      let available = false
      try { available = await options.hasCredential() } catch { available = false }
      if (available !== true) {
        disposeRegistration()
        lastStatus = snapshot({ ...base, registered: false, reason: 'credential-unavailable' })
        return lastStatus
      }
    }
    if (registration === undefined) {
      try {
        const handle = llm.registerAdapter([GO_PROVIDER_ID], buildAdapter())
        if (typeof handle !== 'function') throw Object.assign(new Error('host returned no adapter disposer'), { code: 'registration-failed' })
        registration = handle
      } catch (error) {
        disposeRegistration()
        lastStatus = snapshot({ ...base, ...errorStatus(error, 'registration-failed') })
        return lastStatus
      }
    }
    lastStatus = snapshot({ ...base, registered: true })
    return lastStatus
  }

  /** Serialize lifecycle refreshes so overlapping usage/key notifications cannot double-register. */
  function refresh() {
    const run = refreshQueue.catch(() => undefined).then(refreshNow)
    refreshQueue = run
    return run
  }

  function currentStatus() {
    return snapshot()
  }

  async function persist() {
    if (typeof options.saveState !== 'function') return
    await options.saveState(guard.toJSON())
  }

  async function enable(request) {
    if (disposed) throw Object.assign(new Error('Go runtime is disposed'), { code: 'runtime-disposed' })
    const account = await readAccount()
    const decision = guard.enable(request, account)
    if (decision?.ok !== true) {
      const status = await refresh()
      return { ...decision, ...status, ok: false }
    }
    try {
      await persist()
    } catch (error) {
      try { guard.disable() } catch { /* disabled by the failed state transition */ }
      await refresh()
      throw error
    }
    const status = await refresh()
    return { ...decision, ...status, ok: status.registered === true && status.registrationError === null }
  }

  async function disable() {
    if (disposed) throw Object.assign(new Error('Go runtime is disposed'), { code: 'runtime-disposed' })
    guard.disable()
    try { await persist() } catch (error) { await refresh(); throw error }
    await refresh()
    return currentStatus()
  }

  async function setKillSwitch(enabled) {
    if (disposed) throw Object.assign(new Error('Go runtime is disposed'), { code: 'runtime-disposed' })
    guard.setKillSwitch(enabled === true)
    await refresh()
    return currentStatus()
  }

  async function dispose() {
    if (disposed) return
    disposed = true
    disposeRegistration()
    adapter = undefined
    lastStatus = snapshot({
      visible: false, allowed: false, registered: false, registrationError: null,
      reason: 'disposed', needsConsent: false, needsReconsent: false,
    })
  }

  return {
    refresh,
    status: currentStatus,
    enable,
    disable,
    setKillSwitch,
    dispose,
    get registered() { return registration !== undefined },
    get adapter() { return adapter },
    get providerId() { return GO_PROVIDER_ID },
  }
}
