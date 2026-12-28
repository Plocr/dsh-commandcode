/**
 * Command Code Go experimental compatibility.
 *
 * Two very different responsibilities live here, both side-effect free:
 *
 *   1. A fail-closed consent gate for the non-official Go plan workaround. It
 *      is off by default, only visible for an account confirmed as Go, records
 *      an explicit versioned consent without ever storing a key, and requires
 *      fresh consent whenever the consent text, implementation or simulated
 *      CLI header version changes. A kill switch and withdrawal are built in.
 *
 *   2. Pure wire helpers reconstructed from the official `command-code@1.100.3`
 *      CLI bundle (static inspection on 2026-12-28): request headers, the
 *      `/v1/generate` envelope, message/tool/system conversion and the NDJSON
 *      event stream parser. The endpoint is an internal, undocumented CLI wire;
 *      no live Go account was contacted while building this module.
 *
 * This module deliberately performs no network request. Any provider adapter
 * MUST call `canUse(accountInfo)` first and MUST NOT call the spoofed CLI wire
 * when `allowed` is false, for a paid plan, after a 401/403, or while the kill
 * switch is engaged. Paid plans stay on the official Provider API.
 *
 * Consent is permission to use a local, experimental compatibility layer. It
 * is not upstream authorization and the user copy says so explicitly.
 */

/** Whether Go experimental compatibility is enabled by default. */
export const GO_COMPAT_DEFAULT_ENABLED = false

/**
 * The consent checkbox starts unchecked. The UI may render this constant or
 * simply omit a default; the gate rejects anything whose `accepted` is not the
 * boolean `true`.
 */
export const GO_COMPAT_CONSENT_DEFAULT_CHECKED = false

/** Versions recorded in the local consent. Bump them when their subject changes. */
export const GO_COMPAT_CONSENT_VERSION = '1'
export const GO_COMPAT_IMPLEMENTATION_VERSION = '1'
export const GO_COMPAT_HEADER_VERSION = '1.100.3'

/** The API root and the current, unofficial CLI generation path. */
export const GO_COMPAT_BASE_URL = 'https://api.commandcode.ai'
export const GO_COMPAT_GENERATE_PATH = '/v1/generate'

/** Header profile observed in the official CLI's interactive surface. */
export const GO_COMPAT_DEFAULT_HEADER_PROFILE = Object.freeze({
  'content-type': 'application/json',
  'user-agent': 'cli',
  'x-command-code-version': GO_COMPAT_HEADER_VERSION,
  'x-cli-environment': 'production',
  'x-cli-surface': 'cli',
  'x-taste-learning': 'false',
})

/** Stable defaults for a future settings/UI integration. */
export const GO_COMPAT_UI_DEFAULTS = Object.freeze({
  defaultEnabled: GO_COMPAT_DEFAULT_ENABLED,
  defaultAccepted: GO_COMPAT_CONSENT_DEFAULT_CHECKED,
  visibleOnlyForGo: true,
})

/** Hard policy: never turn a refused request into a different transport. */
export const GO_COMPAT_FALLBACK_POLICY = Object.freeze({
  fallbackToOfficialCliForPaidAccount: false,
  fallbackToProviderApiForGo: false,
  fallbackOnAuthError: false,
  preserveAuthErrorStatusAndBody: true,
})

export const GO_COMPAT_MESSAGE_KEYS = Object.freeze({
  defaultOff: 'goCompat.notice.defaultOff',
  hiddenNotGo: 'goCompat.status.hiddenNotGo',
  consentTitle: 'goCompat.consent.title',
  unofficial: 'goCompat.consent.unofficial',
  headerSpoofing: 'goCompat.consent.headerSpoofing',
  mayBreak: 'goCompat.consent.mayBreak',
  accountRisk: 'goCompat.consent.accountRisk',
  upgradeGoat: 'goCompat.consent.upgradeGoat',
  checkbox: 'goCompat.consent.checkbox',
  acceptRequired: 'goCompat.consent.acceptRequired',
  reconsentRequired: 'goCompat.consent.reconsentRequired',
  killSwitch: 'goCompat.status.killSwitch',
  http401: 'goCompat.error.http401',
  http403: 'goCompat.error.http403',
  noFallback: 'goCompat.error.noFallback',
  enableAction: 'goCompat.action.enable',
  disableAction: 'goCompat.action.disable',
})

/**
 * User-facing notice text keyed by locale. Every string is deliberately plain:
 * the notice must state that this is not official, that it imitates CLI
 * headers, that it can break, that the account is at risk, and that GOAT with
 * the official Provider API is the supported path.
 */
export const GO_COMPAT_COPY = Object.freeze({
  zh: Object.freeze({
    'goCompat.notice.defaultOff': 'Go 实验兼容默认关闭。',
    'goCompat.status.hiddenNotGo': '当前账户未确认为 Go 档位，因此不显示 Go 实验兼容选项。',
    'goCompat.consent.title': '启用 Command Code Go 实验兼容',
    'goCompat.consent.unofficial': '这不是 Command Code 官方功能，也没有获得上游认可或授权。',
    'goCompat.consent.headerSpoofing': '启用后会模拟官方 CLI 的请求头访问内部生成接口，以绕过 Go 档位对第三方客户端的限制。',
    'goCompat.consent.mayBreak': '接口、请求头或 CLI 版本变化后可能随时失效，届时需要重新阅读说明并确认。',
    'goCompat.consent.accountRisk': '此类用法可能违反服务条款，并导致账号被限制、暂停或封禁，相关风险由你自行承担。',
    'goCompat.consent.upgradeGoat': '如需稳定、受支持的 API 接入，建议升级到 GOAT 或更高档位并使用官方 Provider API。',
    'goCompat.consent.checkbox': '我已阅读并同意上述说明，自愿启用此实验兼容功能。',
    'goCompat.consent.acceptRequired': '未显式勾选同意，Go 实验兼容保持关闭。',
    'goCompat.consent.reconsentRequired': 'Go 兼容的说明版本、实现版本或模拟请求头版本已变化，需要重新阅读并确认后才能继续。',
    'goCompat.status.killSwitch': 'Go 实验兼容已被全局强制开关关闭。',
    'goCompat.error.http401': '认证失败（HTTP 401）：请检查 API Key 或重新登录。',
    'goCompat.error.http403': '权限不足（HTTP 403）：上游响应原样显示，不会自动切换通道或伪装重试。',
    'goCompat.error.noFallback': 'Go 实验兼容关闭或被拒绝时，不会启用官方 CLI 请求头伪装，也不会把 Go 请求回退到 Provider API。',
    'goCompat.action.enable': '启用 Go 实验兼容',
    'goCompat.action.disable': '撤销并关闭 Go 实验兼容',
  }),
  en: Object.freeze({
    'goCompat.notice.defaultOff': 'Command Code Go experimental compatibility is off by default.',
    'goCompat.status.hiddenNotGo': 'The current account is not confirmed as a Go plan, so the Go experimental compatibility option is hidden.',
    'goCompat.consent.title': 'Enable Command Code Go experimental compatibility',
    'goCompat.consent.unofficial': 'This is not an official Command Code feature and is not endorsed or authorized by the upstream provider.',
    'goCompat.consent.headerSpoofing': 'When enabled, it imitates the official CLI request headers against an internal generation endpoint to work around the Go plan restriction on third-party clients.',
    'goCompat.consent.mayBreak': 'It may stop working at any time if the endpoint, request headers, or CLI version change, and you will have to read the notice and confirm again.',
    'goCompat.consent.accountRisk': 'This use may violate the terms of service and could lead to account restrictions, suspension, or termination; you accept that risk.',
    'goCompat.consent.upgradeGoat': 'For stable, supported API access, upgrade to GOAT or higher and use the official Provider API.',
    'goCompat.consent.checkbox': 'I have read and agree to the notice above and voluntarily enable this experimental compatibility feature.',
    'goCompat.consent.acceptRequired': 'Consent was not explicitly accepted, so Go experimental compatibility remains off.',
    'goCompat.consent.reconsentRequired': 'The Go compatibility consent text, implementation version, or simulated header version changed. Read the notice again and confirm before continuing.',
    'goCompat.status.killSwitch': 'Go experimental compatibility is forcibly disabled by the kill switch.',
    'goCompat.error.http401': 'Authentication failed (HTTP 401). Check the API key or sign in again.',
    'goCompat.error.http403': 'Permission denied (HTTP 403). The upstream response is shown verbatim; there is no automatic channel switch or disguised retry.',
    'goCompat.error.noFallback': 'When Go experimental compatibility is off or rejected, the official CLI header disguise is not used, and Go requests are not rerouted to the Provider API.',
    'goCompat.action.enable': 'Enable Go experimental compatibility',
    'goCompat.action.disable': 'Revoke and turn off Go experimental compatibility',
  }),
})

const VERSION_FIELDS = Object.freeze([
  'consentVersion',
  'implementationVersion',
  'headerVersion',
])

const REASON_KEYS = Object.freeze({
  'kill-switch': GO_COMPAT_MESSAGE_KEYS.killSwitch,
  'not-go': GO_COMPAT_MESSAGE_KEYS.hiddenNotGo,
  'account-unconfirmed': GO_COMPAT_MESSAGE_KEYS.hiddenNotGo,
  'account-conflict': GO_COMPAT_MESSAGE_KEYS.hiddenNotGo,
  'consent-required': GO_COMPAT_MESSAGE_KEYS.defaultOff,
  'reconsent-required': GO_COMPAT_MESSAGE_KEYS.reconsentRequired,
  'consent-not-accepted': GO_COMPAT_MESSAGE_KEYS.acceptRequired,
  'version-mismatch': GO_COMPAT_MESSAGE_KEYS.reconsentRequired,
})

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The message key for a canUse/enable reason, or null for an allowed result. */
export function userMessageKey(reason) {
  return Object.hasOwn(REASON_KEYS, reason) ? REASON_KEYS[reason] : null
}

/** Localized `{ key, text }` for a reason, or null when there is no message. */
export function userMessage(reason, locale = 'zh') {
  const key = userMessageKey(reason)
  if (key === null) return null
  const table = Object.hasOwn(GO_COMPAT_COPY, locale) ? GO_COMPAT_COPY[locale] : GO_COMPAT_COPY.zh
  return { key, text: table[key] }
}

/** A copy of one locale's notice strings. */
export function copyFor(locale = 'zh') {
  return { ...(Object.hasOwn(GO_COMPAT_COPY, locale) ? GO_COMPAT_COPY[locale] : GO_COMPAT_COPY.zh) }
}

// ── account classification ─────────────────────────────────────────────────

const GO_PLAN_ID_PATTERN = /^individual-go(?:$|-)/
const NON_GO_PLAN_ID_PATTERN = /^(?:individual-goat|individual-pro|individual-provider|individual-max|individual-ultra|individual-enterprise|teams-pro|teams-enterprise|enterprise|free|payg|pay-as-you-go)(?:$|-)/
const GO_TITLES = new Set(['go', 'go plan'])
const NON_GO_TITLES = new Set([
  'goat', 'goat plan', 'pro', 'pro plan', 'max', 'max plan', 'provider', 'provider plan',
  'ultra', 'ultra plan', 'teams pro', 'teams enterprise', 'enterprise', 'pay as you go',
  'pay-as-you-go', 'free',
])

function classifyPlanToken(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (raw === '') return null
  const token = raw.toLowerCase().replace(/_/g, '-')
  if (GO_PLAN_ID_PATTERN.test(token)) return 'go'
  if (NON_GO_PLAN_ID_PATTERN.test(token)) return 'non-go'
  if (GO_TITLES.has(token)) return 'go'
  if (NON_GO_TITLES.has(token)) return 'non-go'
  return 'unknown'
}

function collectAccountSignals(accountInfo) {
  if (!isRecord(accountInfo)) {
    return { ids: [], labels: [], unconfirmed: false, planId: null }
  }
  const plan = isRecord(accountInfo.plan) ? accountInfo.plan : null
  const subscription = isRecord(accountInfo.subscription) ? accountInfo.subscription : null
  const ids = []
  const labels = []

  const addId = (value, explicit = true) => {
    if (typeof value !== 'string' || value.trim() === '') return
    const raw = value.trim()
    const token = raw.toLowerCase().replace(/_/g, '-')
    // A non-explicit object id only counts when it looks like a plan id; an
    // unrelated id such as "plan_123" must not turn a confirmed Go account into
    // a conflict.
    if (!explicit && !/^(?:individual-|teams-|enterprise(?:$|-)|free(?:$|-)|payg(?:$|-)|pay-as-you-go(?:$|-))/.test(token)) return
    ids.push(raw)
  }
  const addLabel = (value) => {
    if (typeof value !== 'string') return
    const kind = classifyPlanToken(value)
    if (kind === 'go' || kind === 'non-go') labels.push(value)
  }

  addId(accountInfo.planId)
  if (typeof accountInfo.plan === 'string') addLabel(accountInfo.plan)
  addLabel(accountInfo.tier)
  if (plan !== null) {
    addId(plan.planId)
    addId(plan.id, false)
    addLabel(plan.name)
    addLabel(plan.title)
    addLabel(plan.tier)
    addLabel(plan.plan)
  }
  if (subscription !== null) {
    addId(subscription.planId)
    addId(subscription.id, false)
    addLabel(subscription.plan)
    addLabel(subscription.title)
    addLabel(subscription.name)
  }

  const unconfirmed = accountInfo.activePlanKnown === false
    || accountInfo.organizationSubscriptionUnavailable === true
    || (typeof accountInfo.blocked === 'string' && accountInfo.blocked !== '')
    || plan?.activePlanKnown === false
    || subscription?.activePlanKnown === false
    || subscription?.organizationSubscriptionUnavailable === true

  return { ids, labels, unconfirmed, planId: ids[0] ?? null }
}

/**
 * Classify an account without ever guessing in Go's favor.
 *
 * Recognized Go ids are `individual-go` and `individual-go-v1` (both appear in
 * the official CLI's plan table). Unknown, conflicting, or explicitly
 * unconfirmed account reads return `unknown`/`conflict`, never `go`.
 */
export function classifyAccount(accountInfo) {
  if (!isRecord(accountInfo)) return { kind: 'unknown', isGo: false, planId: null }
  const { ids, labels, unconfirmed, planId } = collectAccountSignals(accountInfo)
  if (unconfirmed) return { kind: 'unknown', isGo: false, planId }
  const idKinds = ids.map(classifyPlanToken).filter((kind) => kind !== null)
  const labelKinds = labels.map(classifyPlanToken).filter((kind) => kind === 'go' || kind === 'non-go')
  const all = [...idKinds, ...labelKinds]
  const go = all.filter((kind) => kind === 'go').length
  const nonGo = all.filter((kind) => kind === 'non-go').length
  const unknownId = idKinds.includes('unknown')
  if (go > 0 && (nonGo > 0 || unknownId)) return { kind: 'conflict', isGo: false, planId }
  if (go > 0) return { kind: 'go', isGo: true, planId }
  if (nonGo > 0) return { kind: 'non-go', isGo: false, planId }
  return { kind: 'unknown', isGo: false, planId }
}

/** True only when the account info confirms the Go plan and nothing conflicts. */
export function isGoAccount(accountInfo) {
  return classifyAccount(accountInfo).isGo
}

// ── persisted consent state ────────────────────────────────────────────────

function emptyState() {
  return { schemaVersion: 1, enabled: false, consent: null }
}

function normaliseVersions(input = {}) {
  if (!isRecord(input)) throw new TypeError('versions must be an object')
  const defaults = {
    consentVersion: GO_COMPAT_CONSENT_VERSION,
    implementationVersion: GO_COMPAT_IMPLEMENTATION_VERSION,
    headerVersion: GO_COMPAT_HEADER_VERSION,
  }
  const versions = {}
  for (const field of VERSION_FIELDS) {
    const value = input[field] === undefined ? defaults[field] : input[field]
    if (typeof value !== 'string' || value.trim() === '') {
      throw new TypeError(`${field} must be a non-empty string`)
    }
    versions[field] = value
  }
  return Object.freeze(versions)
}

function cloneConsent(consent) {
  return consent === null ? null : { ...consent }
}

function serialiseState(state) {
  return {
    schemaVersion: 1,
    enabled: state.enabled === true,
    consent: cloneConsent(state.consent),
  }
}

/**
 * Read a persisted state without trusting it. Anything malformed, inconsistent,
 * or carrying unknown fields becomes the safe default: disabled, no consent.
 * Only the four consent fields survive; keys/tokens/extras are never copied.
 */
function normalisePersistedState(input) {
  let value = input
  if (typeof input === 'string') {
    try { value = JSON.parse(input) } catch { return emptyState() }
  }
  if (!isRecord(value) || value.schemaVersion !== 1 || typeof value.enabled !== 'boolean') return emptyState()
  if (value.enabled !== true) return emptyState()
  const consent = value.consent
  if (!isRecord(consent) || consent.accepted !== true) return emptyState()
  if (typeof consent.acceptedAt !== 'string' || Number.isNaN(Date.parse(consent.acceptedAt))) return emptyState()
  const versions = {}
  for (const field of VERSION_FIELDS) {
    if (typeof consent[field] !== 'string' || consent[field].trim() === '') return emptyState()
    versions[field] = consent[field].trim()
  }
  return {
    schemaVersion: 1,
    enabled: true,
    consent: {
      accepted: true,
      acceptedAt: new Date(consent.acceptedAt).toISOString(),
      ...versions,
    },
  }
}

function changedVersionFields(consent, versions) {
  if (consent === null) return []
  return VERSION_FIELDS.filter((field) => consent[field] !== versions[field])
}

function isoClock(now) {
  const value = typeof now === 'function' ? now() : now
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new TypeError('clock returned an invalid time')
  return date.toISOString()
}

/**
 * Stateful consent gate. It contains no I/O and no secret storage.
 *
 * @example
 * const guard = new GoCompatibilityGuard()
 * guard.canUse({ planId: 'individual-go' }) // allowed: false
 * guard.enable({ accepted: true, consentVersion, implementationVersion, headerVersion }, accountInfo)
 */
export class GoCompatibilityGuard {
  #state
  #versions
  #killSwitch
  #now

  constructor(options = {}) {
    if (!isRecord(options)) throw new TypeError('options must be an object')
    this.#killSwitch = options.killSwitch === true
    this.#now = typeof options.now === 'function' ? options.now : () => new Date()
    this.#versions = normaliseVersions(options.versions)
    this.#state = options.state === undefined ? emptyState() : normalisePersistedState(options.state)
  }

  /** Restore from JSON or a plain object; invalid state falls back to off. */
  static fromJSON(serialized, options = {}) {
    return new GoCompatibilityGuard({ ...options, state: serialized })
  }

  get killSwitch() {
    return this.#killSwitch
  }

  /** The three versions this guard currently requires. */
  get versions() {
    return { ...this.#versions }
  }

  /**
   * Module/operator emergency brake. It is not persisted in consent state and
   * overrides any stored consent until released.
   */
  setKillSwitch(enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('killSwitch must be a boolean')
    this.#killSwitch = enabled
    return this.#killSwitch
  }

  #decision(accountInfo) {
    const account = classifyAccount(accountInfo)
    const decision = {
      allowed: false,
      visible: false,
      reason: '',
      messageKey: null,
      needsConsent: false,
      needsReconsent: false,
      changedVersions: [],
      consent: null,
      account: { kind: account.kind, isGo: account.kind === 'go', planId: account.planId },
      versions: { ...this.#versions },
    }
    const finish = () => {
      decision.messageKey = userMessageKey(decision.reason)
      return decision
    }

    if (this.#killSwitch) {
      decision.reason = 'kill-switch'
      return finish()
    }
    if (account.kind !== 'go') {
      decision.reason = account.kind === 'non-go' ? 'not-go' : 'account-unconfirmed'
      return finish()
    }
    decision.visible = true
    const consent = this.#state.consent
    if (consent !== null) {
      decision.consent = { ...consent }
      const changed = changedVersionFields(consent, this.#versions)
      if (changed.length > 0) {
        decision.reason = 'reconsent-required'
        decision.needsReconsent = true
        decision.changedVersions = changed
        return finish()
      }
      if (this.#state.enabled === true) {
        decision.allowed = true
        decision.reason = 'allowed'
        return finish()
      }
    }
    decision.reason = 'consent-required'
    decision.needsConsent = true
    return finish()
  }

  /**
   * Whether the Go compatibility route may be used right now. `visible` is
   * true only for a confirmed Go account (and not under the kill switch);
   * `allowed` additionally requires an enabled, version-current consent.
   */
  canUse(accountInfo) {
    return this.#decision(accountInfo)
  }

  /** Convenience wrapper: UI visibility only, never permission to send. */
  canShow(accountInfo) {
    return this.#decision(accountInfo).visible
  }

  /**
   * Record explicit consent and enable the route.
   *
   * The request must literally carry `accepted: true` and all three current
   * version strings. Missing, truthy-but-not-boolean, stale, non-Go, unknown,
   * conflicting or kill-switched calls fail without changing state. Fields not
   * named here (keys, tokens, headers) are ignored and never stored.
   */
  enable(request, accountInfo) {
    const deny = (reason, extra = {}) => {
      const decision = this.#decision(accountInfo)
      return {
        ...decision,
        allowed: false,
        ok: false,
        reason,
        messageKey: userMessageKey(reason),
        ...extra,
      }
    }
    if (this.#killSwitch) return deny('kill-switch')
    const account = classifyAccount(accountInfo)
    if (account.kind !== 'go') {
      return deny(account.kind === 'non-go' ? 'not-go' : 'account-unconfirmed')
    }
    if (!isRecord(request) || request.accepted !== true) return deny('consent-not-accepted')
    const mismatched = VERSION_FIELDS.filter((field) => (
      typeof request[field] !== 'string' || request[field] !== this.#versions[field]
    ))
    if (mismatched.length > 0) return deny('version-mismatch', { versionMismatches: mismatched })

    this.#state = {
      schemaVersion: 1,
      enabled: true,
      consent: {
        accepted: true,
        acceptedAt: isoClock(this.#now),
        consentVersion: this.#versions.consentVersion,
        implementationVersion: this.#versions.implementationVersion,
        headerVersion: this.#versions.headerVersion,
      },
    }
    return { ...this.#decision(accountInfo), ok: true }
  }

  /** Withdraw consent and turn the route off immediately. */
  disable() {
    this.#state = emptyState()
    return serialiseState(this.#state)
  }

  /** Serializable state: schema version, enabled flag and the consent record. */
  toJSON() {
    return serialiseState(this.#state)
  }

  serialize() {
    return JSON.stringify(this.toJSON())
  }

  /** Replace state from JSON or an object. Invalid input fails closed to off. */
  restore(serialized) {
    this.#state = normalisePersistedState(serialized)
    return this.toJSON()
  }
}

/** Convenience factory. */
export function createGoCompatibilityGuard(options = {}) {
  return new GoCompatibilityGuard(options)
}

// ── pure wire helpers (official command-code@1.100.3 CLI shape) ─────────────

const REASONING_EFFORTS = new Set(['off', 'low', 'medium', 'high', 'xhigh', 'max'])
const DEFAULT_MAX_TOKENS = 64_000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_HEADER_VALUE_LENGTH = 8_192

function headerString(value, name) {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`${name} must be a non-empty string`)
  if (/[\r\n]/.test(value)) throw new TypeError(`${name} must not contain CR or LF`)
  if (value.length > MAX_HEADER_VALUE_LENGTH) throw new TypeError(`${name} is too long`)
  return value
}

/**
 * Build the current `/v1/generate` URL from the API root. Paths such as
 * `/provider/v1` or `/alpha` are rejected instead of silently building a
 * wrong endpoint.
 */
export function goGenerateUrl(baseURL = GO_COMPAT_BASE_URL) {
  if (typeof baseURL !== 'string' || baseURL.trim() === '') throw new TypeError('baseURL must be a non-empty string')
  let url
  try { url = new URL(baseURL.trim()) } catch { throw new TypeError('baseURL must be a valid URL') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TypeError('baseURL must use http or https')
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new TypeError('baseURL must not carry credentials, a query or a fragment')
  }
  const pathname = url.pathname.replace(/\/+$/, '')
  if (pathname !== '') throw new TypeError('baseURL must be the API root, without /provider/v1, /alpha or /v1')
  return `${url.origin}${GO_COMPAT_GENERATE_PATH}`
}

/**
 * Simulated official CLI headers. Dynamic fields are optional except the
 * defaults in GO_COMPAT_DEFAULT_HEADER_PROFILE. `apiKey` becomes an
 * Authorization header and is deliberately never persisted by this module.
 */
export function buildGoGenerateHeaders(options = {}) {
  if (!isRecord(options)) throw new TypeError('header options must be an object')
  const cliVersion = options.cliVersion === undefined ? GO_COMPAT_HEADER_VERSION : headerString(options.cliVersion, 'cliVersion')
  const cliEnvironment = options.cliEnvironment === undefined ? 'production' : headerString(options.cliEnvironment, 'cliEnvironment')
  const cliSurface = options.cliSurface === null ? null : (options.cliSurface === undefined ? 'cli' : headerString(options.cliSurface, 'cliSurface'))
  const headers = {
    'content-type': 'application/json',
    'user-agent': 'cli',
    'x-command-code-version': cliVersion,
    'x-cli-environment': cliEnvironment,
  }
  if (cliSurface !== null) headers['x-cli-surface'] = cliSurface
  if (options.cliSurfaceVersion !== undefined && options.cliSurfaceVersion !== null) {
    headers['x-cli-surface-version'] = headerString(options.cliSurfaceVersion, 'cliSurfaceVersion')
  }
  if (options.sessionId !== undefined) headers['x-session-id'] = headerString(options.sessionId, 'sessionId')
  if (options.projectSlug !== undefined) headers['x-project-slug'] = headerString(options.projectSlug, 'projectSlug')
  const taste = options.tasteLearningEnabled === undefined ? false : options.tasteLearningEnabled
  if (typeof taste !== 'boolean') throw new TypeError('tasteLearningEnabled must be a boolean')
  headers['x-taste-learning'] = String(taste)
  if (options.traceparent !== undefined) headers.traceparent = headerString(options.traceparent, 'traceparent')
  if (options.ossPrimaryProvider !== undefined) {
    headers['x-oss-primary-provider'] = headerString(options.ossPrimaryProvider, 'ossPrimaryProvider')
  }
  if (options.zdr === true) headers['x-cmd-zdr'] = '1'
  if (options.moatCreditsFirst === true) headers['x-cmd-moat-credits'] = '1'
  if (options.apiKey !== undefined) headers.authorization = `Bearer ${headerString(options.apiKey, 'apiKey')}`
  return headers
}

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

function normalizedImageMime(value) {
  if (typeof value !== 'string') return undefined
  const mime = value.trim().toLowerCase()
  const normalized = mime === 'image/jpg' ? 'image/jpeg' : mime
  return SUPPORTED_IMAGE_MIMES.has(normalized) ? normalized : undefined
}

/** Strict standard base64 (padded or unpadded); no whitespace or data-URL suffix tricks. */
function isStandardBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false
  if (value.length % 4 === 1) return false
  if (value.includes('=') && value.length % 4 !== 0) return false
  return true
}

function inlineImagePart(block) {
  if (!isRecord(block)) throw new TypeError('image block must be an object')
  const source = isRecord(block.source) ? block.source : null
  let mimeType
  let base64
  if (source !== null && typeof source.media_type === 'string' && typeof source.data === 'string') {
    mimeType = normalizedImageMime(source.media_type)
    base64 = source.data
  } else if (typeof block.image === 'string' && block.image.startsWith('data:')) {
    const match = /^data:([^;,]+);base64,([\s\S]*)$/.exec(block.image)
    if (!match) throw new TypeError('image data URL must be base64-encoded')
    mimeType = normalizedImageMime(match[1])
    if (mimeType === undefined) throw new TypeError('image MIME type must be png, jpeg, webp or gif')
    if (typeof block.mimeType === 'string' && block.mimeType !== '') {
      const declared = normalizedImageMime(block.mimeType)
      if (declared !== mimeType) throw new TypeError('image MIME type does not match its data URL')
    }
    base64 = match[2]
  } else if (typeof block.data === 'string' && typeof block.mimeType === 'string') {
    mimeType = normalizedImageMime(block.mimeType)
    base64 = block.data
  } else {
    throw new TypeError('image block requires inline image data (source.data, image data URL, or data + mimeType)')
  }
  if (mimeType === undefined) throw new TypeError('image MIME type must be png, jpeg, webp or gif')
  if (!isStandardBase64(base64)) throw new TypeError('image data must be non-empty standard base64')
  return { type: 'image', image: `data:${mimeType};base64,${base64}`, mimeType }
}

function wireToolOutput(content) {
  if (typeof content === 'string') return { type: 'text', value: content }
  if (!Array.isArray(content)) return { type: 'text', value: '' }
  return {
    type: 'text',
    value: content
      .filter((block) => isRecord(block) && block.type === 'text')
      .map((block) => typeof block.text === 'string' ? block.text : String(block.text ?? ''))
      .join('\n'),
  }
}

/** The official CLI renames its internal `tool_search` tool to `search_tools`. */
export function toWireToolName(name) {
  return name === 'tool_search' ? 'search_tools' : name
}

/**
 * Convert gateway-ready messages into the exact `/v1/generate` turn list.
 *
 * Accepts the CLI's internal Anthropic-like vocabulary (`tool_use`, `thinking`,
 * `tool_result`, image `source`) and the DSH-style role `tool` message with a
 * message-level `toolCallId`. Tool results are emitted as their own `tool`
 * turn before any accompanying user content, and the official
 * `tool_search` → `search_tools` rename is applied.
 */
export function toWireMessages(messages) {
  if (!Array.isArray(messages)) throw new TypeError('messages must be an array')
  const wire = []
  const toolNames = new Map()
  for (const message of messages) {
    if (!isRecord(message) || typeof message.role !== 'string') throw new TypeError('each message must be an object with a role')
    if (!['user', 'assistant', 'tool'].includes(message.role)) {
      throw new TypeError(`unsupported message role: ${message.role}`)
    }
    const blocks = Array.isArray(message.content)
      ? message.content
      : typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : []

    if (message.role === 'assistant') {
      const parts = []
      for (const block of blocks) {
        if (!isRecord(block)) continue
        if (block.type === 'text') {
          parts.push({ type: 'text', text: typeof block.text === 'string' ? block.text : String(block.text ?? '') })
        } else if (block.type === 'thinking' || block.type === 'reasoning') {
          const text = typeof block.thinking === 'string'
            ? block.thinking
            : typeof block.text === 'string' ? block.text : String(block.text ?? '')
          parts.push({ type: 'reasoning', text })
        } else if (block.type === 'tool_use' || block.type === 'tool-call') {
          if (block.providerExecuted === true) continue
          const id = typeof block.id === 'string' ? block.id
            : typeof block.toolCallId === 'string' ? block.toolCallId : ''
          const rawName = typeof block.name === 'string' ? block.name
            : typeof block.toolName === 'string' ? block.toolName : ''
          const name = toWireToolName(rawName)
          if (id !== '') toolNames.set(id, name)
          parts.push({
            type: 'tool-call',
            toolCallId: id,
            toolName: name,
            input: block.input ?? block.args ?? block.arguments ?? {},
          })
        }
      }
      wire.push({ role: 'assistant', content: parts })
      continue
    }

    const toolResults = []
    const userParts = []
    if (message.role === 'tool') {
      const id = typeof message.toolCallId === 'string' ? message.toolCallId
        : typeof message.tool_use_id === 'string' ? message.tool_use_id : ''
      const rawName = typeof message.toolName === 'string' ? message.toolName : ''
      toolResults.push({
        type: 'tool-result',
        toolCallId: id,
        toolName: toolNames.get(id) ?? (toWireToolName(rawName) || 'unknown'),
        output: wireToolOutput(message.content),
      })
      for (const block of blocks) {
        if (isRecord(block) && block.type === 'image') userParts.push(inlineImagePart(block))
      }
    } else {
      for (const block of blocks) {
        if (!isRecord(block)) continue
        if (block.type === 'text') {
          userParts.push({ type: 'text', text: typeof block.text === 'string' ? block.text : String(block.text ?? '') })
        } else if (block.type === 'image') {
          userParts.push(inlineImagePart(block))
        } else if (block.type === 'tool_result' || block.type === 'tool-result') {
          const id = typeof block.tool_use_id === 'string' ? block.tool_use_id
            : typeof block.toolCallId === 'string' ? block.toolCallId : ''
          const rawName = typeof block.tool_name === 'string' ? block.tool_name
            : typeof block.toolName === 'string' ? block.toolName : ''
          toolResults.push({
            type: 'tool-result',
            toolCallId: id,
            toolName: toolNames.get(id) ?? (toWireToolName(rawName) || 'unknown'),
            output: wireToolOutput(block.content),
          })
        }
      }
    }
    if (toolResults.length > 0) wire.push({ role: 'tool', content: toolResults })
    if (userParts.length > 0) wire.push({ role: 'user', content: userParts })
  }
  return wire
}

/** Convert tool definitions to `{ name, description, input_schema }`. */
export function toWireTools(tools = []) {
  if (!Array.isArray(tools)) throw new TypeError('tools must be an array')
  return tools.map((tool) => {
    if (!isRecord(tool) || typeof tool.name !== 'string' || tool.name === '') {
      throw new TypeError('each tool must have a non-empty name')
    }
    const schema = tool.input_schema ?? tool.parameters ?? tool.inputSchema ?? {}
    if (!isRecord(schema)) throw new TypeError(`tool ${tool.name} schema must be an object`)
    const wire = { name: tool.name }
    if (tool.description !== undefined) wire.description = tool.description
    wire.input_schema = schema
    return wire
  })
}

/**
 * Convert system text/sections to the gateway's text-block array. Sections
 * other than the last get a trailing newline; truthy `cache` adds an ephemeral
 * cache_control block, matching the CLI's `toWireSystem`.
 */
export function toWireSystem(system = []) {
  if (system === undefined || system === null) return []
  if (typeof system === 'string') {
    return system === '' ? [] : [{ type: 'text', text: system }]
  }
  if (!Array.isArray(system)) throw new TypeError('system must be a string or an array of sections')
  const sections = system.map((section) => {
    if (typeof section === 'string') return { text: section, cache: false }
    if (!isRecord(section) || typeof section.text !== 'string') throw new TypeError('each system section must have text')
    return section
  })
  return sections.map((section, index) => {
    const text = index < sections.length - 1 ? `${section.text}\n` : section.text
    const block = { type: 'text', text }
    if (section.cache) block.cache_control = { type: 'ephemeral' }
    return block
  })
}

function normaliseConfig(config) {
  const input = isRecord(config) ? config : {}
  return {
    workingDir: typeof input.workingDir === 'string' ? input.workingDir : process.cwd(),
    date: typeof input.date === 'string' && input.date !== ''
      ? input.date
      : new Date().toISOString().slice(0, 10),
    environment: typeof input.environment === 'string' && input.environment !== ''
      ? input.environment
      : `${process.platform}-${process.arch}`,
    structure: Array.isArray(input.structure)
      ? input.structure.filter((item) => typeof item === 'string')
      : [],
    isGitRepo: input.isGitRepo === true,
    currentBranch: typeof input.currentBranch === 'string' ? input.currentBranch : '',
    mainBranch: typeof input.mainBranch === 'string' ? input.mainBranch : '',
    gitStatus: typeof input.gitStatus === 'string' ? input.gitStatus : '',
    recentCommits: Array.isArray(input.recentCommits)
      ? input.recentCommits.filter((item) => typeof item === 'string')
      : [],
  }
}

function normalisePermissionMode(mode) {
  if (mode === 'bypass' || mode === 'auto-accept') return 'auto-accept'
  if (mode === 'plan') return 'plan'
  return 'standard'
}

function normaliseThreadId(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value : undefined
}

function normaliseMaxTokens(value) {
  const maxTokens = value === undefined ? DEFAULT_MAX_TOKENS : value
  if (typeof maxTokens !== 'number' || !Number.isFinite(maxTokens) || !Number.isInteger(maxTokens) || maxTokens <= 0) {
    throw new TypeError('maxOutputTokens must be a positive integer')
  }
  return maxTokens
}

/**
 * Build a complete `/v1/generate` request envelope observed in the official
 * CLI. `system` may be a string or section array; `messages` use the wire-ready
 * vocabulary documented on `toWireMessages`.
 *
 * This function does not check consent or talk to the network. Callers must
 * gate with `GoCompatibilityGuard.canUse` and display 401/403 verbatim.
 */
export function buildGenerateRequest(input) {
  if (!isRecord(input)) throw new TypeError('request input must be an object')
  if (typeof input.model !== 'string' || input.model.trim() === '') {
    throw new TypeError('model must be a non-empty string')
  }
  const model = input.model.trim()
  const maxTokens = normaliseMaxTokens(input.maxOutputTokens ?? input.maxTokens)
  const params = {
    model,
    messages: toWireMessages(input.messages ?? []),
    tools: toWireTools(input.tools ?? []),
    system: toWireSystem(input.system !== undefined ? input.system : input.systemSections),
    max_tokens: maxTokens,
    stream: true,
  }
  if (input.temperature !== undefined) {
    if (typeof input.temperature !== 'number' || !Number.isFinite(input.temperature)) {
      throw new TypeError('temperature must be a finite number')
    }
    params.temperature = input.temperature
  }
  if (typeof input.reasoningEffort === 'string' && REASONING_EFFORTS.has(input.reasoningEffort)) {
    params.reasoning_effort = input.reasoningEffort
  }

  const envelope = {
    config: normaliseConfig(input.config),
    memory: input.memory ?? null,
    taste: input.taste ?? null,
    skills: input.skills ?? null,
    permissionMode: normalisePermissionMode(input.permissionMode),
  }
  const threadId = normaliseThreadId(input.threadId)
  if (threadId !== undefined) envelope.threadId = threadId
  if (input.mode !== undefined) envelope.mode = input.mode
  if (input.promptCache !== undefined) envelope.promptCache = input.promptCache
  if (input.subagent !== undefined) envelope.subagent = input.subagent
  envelope.params = params
  return envelope
}

// ── NDJSON event stream helpers ─────────────────────────────────────────────

/**
 * Parse one bare JSON event line. The current gateway is line-delimited JSON
 * (no `data:` SSE prefix); blank lines, `:` comments and unparseable lines are
 * ignored, like the official CLI's reader.
 */
export function parseGenerateEventLine(line) {
  if (typeof line !== 'string') throw new TypeError('line must be a string')
  const trimmed = line.trim()
  if (trimmed === '' || trimmed.startsWith(':')) return null
  let parsed
  try { parsed = JSON.parse(trimmed) } catch { return null }
  return isRecord(parsed) && typeof parsed.type === 'string' ? parsed : null
}

/**
 * Incremental string/byte decoder for sync callers. Push chunks, then call
 * `end()` once. Handles UTF-8 split across chunks, CRLF and a final line without
 * a newline.
 */
export function createGenerateEventParser() {
  let decoder = new TextDecoder()
  let buffer = ''
  let ended = false
  const drain = (final) => {
    const events = []
    let newline
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      const event = parseGenerateEventLine(line)
      if (event !== null) events.push(event)
    }
    if (final) {
      const event = parseGenerateEventLine(buffer)
      buffer = ''
      if (event !== null) events.push(event)
    }
    return events
  }
  return {
    push(chunk) {
      if (ended) throw new Error('parser has ended')
      if (typeof chunk === 'string') buffer += chunk
      else if (chunk instanceof Uint8Array) buffer += decoder.decode(chunk, { stream: true })
      else throw new TypeError('chunk must be a string or Uint8Array')
      return drain(false)
    },
    end() {
      if (ended) return []
      buffer += decoder.decode()
      ended = true
      return drain(true)
    },
    reset() {
      decoder = new TextDecoder()
      buffer = ''
      ended = false
    },
  }
}

/**
 * Parse a web ReadableStream of bare NDJSON bytes into raw event objects.
 * The official wire is not standard SSE: `data:` lines are not expected.
 */
export async function* parseGenerateEventStream(stream) {
  if (stream === null || typeof stream !== 'object' || typeof stream.getReader !== 'function') {
    throw new TypeError('stream must be a ReadableStream with getReader()')
  }
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (value instanceof Uint8Array) buffer += decoder.decode(value, { stream: !done })
      else if (typeof value === 'string') buffer += value
      else if (value !== undefined) throw new TypeError('stream chunks must be Uint8Array or string')
      if (done) buffer += decoder.decode()
      let newline
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const event = parseGenerateEventLine(line)
        if (event !== null) yield event
      }
      if (done) {
        const event = parseGenerateEventLine(buffer)
        if (event !== null) yield event
        return
      }
    }
  } finally {
    try { reader.releaseLock() } catch {}
  }
}

/**
 * Classify an HTTP failure for display. Status and body are passed through
 * untouched; no fallback or disguised retry is ever authorized, including for
 * 401/403.
 */
export function classifyGenerateHttpError(status, bodyText) {
  if (!Number.isInteger(status)) throw new TypeError('status must be an integer')
  const body = typeof bodyText === 'string' ? bodyText : ''
  const quotaWording = /insufficient[_ -]?quota|quota[_ -]?(?:exhausted|exceeded|limit)|exceeded (?:your )?(?:current )?quota|credit balance|out of credits|insufficient[_ -]?(?:balance|credits?)|billing[_ -]?(?:hard[_ -]?)?limit/i.test(body)
  const upgradeRequired = status === 403 && body.includes('upgrade_required')
  const kind = status === 401 ? 'unauthorized'
    : status === 402 ? 'quota-exhausted'
    : status === 403 ? quotaWording && !upgradeRequired ? 'quota-exhausted' : 'forbidden'
      : status === 429 ? quotaWording ? 'quota-exhausted' : 'rate-limit'
        : status >= 500 ? 'server'
          : status === 400 ? 'invalid-request'
            : 'other'
  return {
    status,
    kind,
    body,
    displayBody: body,
    preserveStatus: true,
    preserveBody: true,
    fallbackAllowed: false,
    messageKey: status === 401
      ? GO_COMPAT_MESSAGE_KEYS.http401
      : status === 403 ? GO_COMPAT_MESSAGE_KEYS.http403 : null,
  }
}
