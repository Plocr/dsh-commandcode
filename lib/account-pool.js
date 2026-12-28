/**
 * Ordered credential-reference pool for Command Code accounts.
 *
 * This module is deliberately pure: it never reads, resolves, stores or
 * returns a secret value, never talks to the network, and never opens a
 * stream. Callers select an account immediately before dispatching a
 * request, resolve the returned `credentialRef` through DSH's credential
 * seam, and report an explicitly classified account failure after the
 * provider answers with 429/quota (cooldown) or 401/403 (unauthorized).
 *
 * The pool owns only safe configuration and failure bookkeeping:
 *   - account entries carry a credential *reference* (an environment-shaped
 *     name accepted by `@deepseek-ai/dsh-credentials`), not a key;
 *   - selection is synchronous and marks a request id as selected once, so a
 *     duplicate selection cannot silently bill two requests;
 *   - status is either ready, cooldown (rate-limit / quota), or unauthorized;
 *   - serialization emits only version, accounts and safe status fields.
 *
 * It is not wired into `lib/index.js` or `llm-pi-ai` yet. See
 * `docs/design/multi-account.md` for the host integration boundary.
 */

export const ACCOUNT_POOL_STATE_VERSION = 1

/** Conservative defaults used when a failure does not carry a retry delay. */
export const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000
export const DEFAULT_QUOTA_COOLDOWN_MS = 5 * 60_000

/** Bounded in-memory ledger; it is intentionally not serialized to config. */
export const DEFAULT_REQUEST_LEDGER_SIZE = 1024

/** The DSH credential-reference grammar (`dsh-credentials` REF_PATTERN). */
const CREDENTIAL_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
const FORBIDDEN_IDS = new Set(['__proto__', 'prototype', 'constructor'])
const ENTRY_FIELDS = new Set([
  'id', 'label', 'name', 'credentialRef', 'priority', 'enabled', 'modelRules', 'status',
])
const STATUS_FIELDS = new Set([
  'state', 'reason', 'cooldownUntil', 'lastFailureAt', 'lastStatus', 'lastCode',
])
const SECRET_FIELD = /^(?:api[_-]?key|key|secret|token|password|authorization|bearer|credentials?)$/i
const MAX_LABEL_LENGTH = 120
const MAX_MODEL_RULES = 512

/** An expected pool error with a stable code and secret-free details. */
export class AccountPoolError extends Error {
  /**
   * @param {string} code - stable machine-readable code.
   * @param {string} message - human-readable explanation without secrets.
   * @param {Record<string, unknown>} [details] - safe, non-secret context.
   */
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'AccountPoolError'
    this.code = code
    this.details = details
  }
}

const isPlainRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

const cloneModelRules = (rules) => (Array.isArray(rules) ? [...rules] : rules)

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

/**
 * Validate and normalize a credential reference. Only the POSIX identifier
 * grammar DSH's `credentialRef()` accepts is allowed: empty strings, spaces,
 * control characters, slashes and anything resembling an inline secret fail.
 *
 * @param {unknown} value - candidate reference.
 * @returns {string} the validated reference name.
 */
export function validateCredentialRef(value) {
  if (typeof value !== 'string' || !CREDENTIAL_REF_PATTERN.test(value)) {
    throw new AccountPoolError(
      'invalid-entry',
      'credentialRef must be a DSH credential reference matching ^[A-Za-z_][A-Za-z0-9_]*$ (an empty, whitespace, control-character or secret-shaped value is not accepted)',
      { field: 'credentialRef' },
    )
  }
  return value
}

/**
 * Validate an account id. Ids are small config keys, not credential names.
 *
 * @param {unknown} value - candidate id.
 * @returns {string} the validated id.
 */
export function validateAccountId(value) {
  if (typeof value !== 'string' || !ACCOUNT_ID_PATTERN.test(value) || FORBIDDEN_IDS.has(value)) {
    throw new AccountPoolError(
      'invalid-entry',
      'id must match ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ and must not be a reserved key',
      { field: 'id' },
    )
  }
  return value
}

/**
 * Validate a display label. It is trimmed, non-empty and free of control
 * characters. Labels are presentation only; the id remains the identity.
 *
 * @param {unknown} value - candidate label.
 * @returns {string} normalized label.
 */
export function validateLabel(value) {
  if (typeof value !== 'string') {
    throw new AccountPoolError('invalid-entry', 'label must be a non-empty string', { field: 'label' })
  }
  const label = value.trim()
  if (label === '' || CONTROL_CHARACTERS.test(label) || label.length > MAX_LABEL_LENGTH) {
    throw new AccountPoolError(
      'invalid-entry',
      `label must be non-empty, free of control characters and at most ${MAX_LABEL_LENGTH} characters`,
      { field: 'label' },
    )
  }
  return label
}

/**
 * Validate model rules: `'*'` for every model, or a list of exact model ids.
 * An empty list is valid and serves no model. Plain strings other than `'*'`
 * are rejected so a single id cannot be silently read as a wildcard.
 *
 * @param {unknown} value - candidate rules.
 * @returns {'*' | string[]} normalized rules.
 */
export function validateModelRules(value) {
  if (value === undefined) return '*'
  if (value === '*') return '*'
  if (!Array.isArray(value)) {
    throw new AccountPoolError(
      'invalid-entry',
      'modelRules must be "*" or an array of exact model ids',
      { field: 'modelRules' },
    )
  }
  if (value.length > MAX_MODEL_RULES) {
    throw new AccountPoolError('invalid-entry', `modelRules may list at most ${MAX_MODEL_RULES} model ids`, { field: 'modelRules' })
  }
  const seen = new Set()
  const rules = []
  for (const raw of value) {
    if (typeof raw !== 'string') {
      throw new AccountPoolError('invalid-entry', 'modelRules entries must be non-empty strings', { field: 'modelRules' })
    }
    const rule = raw.trim()
    if (rule === '' || rule.length > 200 || CONTROL_CHARACTERS.test(rule)) {
      throw new AccountPoolError(
        'invalid-entry',
        'modelRules entries must be non-empty, free of control characters and at most 200 characters',
        { field: 'modelRules' },
      )
    }
    if (seen.has(rule)) continue
    seen.add(rule)
    rules.push(rule)
  }
  return rules
}

const normalizePriority = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AccountPoolError('invalid-entry', 'priority must be a finite number', { field: 'priority' })
  }
  return value
}

const validateStatus = (value) => {
  if (!isPlainRecord(value)) {
    throw new AccountPoolError('invalid-entry', 'status must be an object', { field: 'status' })
  }
  for (const key of Object.keys(value)) {
    if (!STATUS_FIELDS.has(key)) {
      throw new AccountPoolError('invalid-entry', `status has an unsupported field: ${key}`, { field: 'status' })
    }
  }
  if (value.state === 'ready') {
    const ready = { state: 'ready' }
    if (value.lastFailureAt !== undefined) {
      if (typeof value.lastFailureAt !== 'number' || !Number.isFinite(value.lastFailureAt)) {
        throw new AccountPoolError('invalid-entry', 'status.lastFailureAt must be a finite timestamp', { field: 'status' })
      }
      ready.lastFailureAt = value.lastFailureAt
    }
    return ready
  }
  if (value.state === 'cooldown') {
    if (value.reason !== 'rate-limit' && value.reason !== 'quota-exhausted') {
      throw new AccountPoolError('invalid-entry', 'a cooldown status must name rate-limit or quota-exhausted', { field: 'status' })
    }
    if (typeof value.cooldownUntil !== 'number' || !Number.isFinite(value.cooldownUntil) || value.cooldownUntil <= 0) {
      throw new AccountPoolError('invalid-entry', 'status.cooldownUntil must be a positive finite timestamp', { field: 'status' })
    }
    return normalizeFailureStatus('cooldown', value)
  }
  if (value.state === 'unauthorized') {
    if (value.reason !== undefined && value.reason !== 'unauthorized') {
      throw new AccountPoolError('invalid-entry', 'an unauthorized status must use reason "unauthorized"', { field: 'status' })
    }
    return normalizeFailureStatus('unauthorized', { ...value, reason: 'unauthorized' })
  }
  throw new AccountPoolError('invalid-entry', 'status.state must be ready, cooldown or unauthorized', { field: 'status' })
}

const normalizeFailureStatus = (state, value) => {
  const status = { state, reason: state === 'unauthorized' ? 'unauthorized' : value.reason }
  if (state === 'cooldown') status.cooldownUntil = value.cooldownUntil
  if (value.lastFailureAt !== undefined) {
    if (typeof value.lastFailureAt !== 'number' || !Number.isFinite(value.lastFailureAt)) {
      throw new AccountPoolError('invalid-entry', 'status.lastFailureAt must be a finite timestamp', { field: 'status' })
    }
    status.lastFailureAt = value.lastFailureAt
  }
  if (value.lastStatus !== undefined) {
    if (typeof value.lastStatus !== 'number' || !Number.isInteger(value.lastStatus)) {
      throw new AccountPoolError('invalid-entry', 'status.lastStatus must be an integer HTTP status', { field: 'status' })
    }
    status.lastStatus = value.lastStatus
  }
  if (value.lastCode !== undefined) {
    if (typeof value.lastCode !== 'string' || !/^[A-Z][A-Z0-9_]{0,39}$/.test(value.lastCode)) {
      throw new AccountPoolError('invalid-entry', 'status.lastCode must be a canonical failure code', { field: 'status' })
    }
    status.lastCode = value.lastCode
  }
  return status
}

const normalizeEntry = (raw) => {
  if (!isPlainRecord(raw)) {
    throw new AccountPoolError('invalid-entry', 'account entry must be an object')
  }
  for (const key of Object.keys(raw)) {
    if (ENTRY_FIELDS.has(key)) continue
    if (SECRET_FIELD.test(key)) {
      throw new AccountPoolError(
        'invalid-entry',
        `account entries carry credential references, never secret fields: ${key}`,
        { field: key },
      )
    }
    throw new AccountPoolError('invalid-entry', `account entry has an unsupported field: ${key}`, { field: key })
  }
  const id = validateAccountId(raw.id)
  if (raw.label !== undefined && raw.name !== undefined && raw.label !== raw.name) {
    throw new AccountPoolError('invalid-entry', 'label and name disagree; provide one display name', { field: 'label' })
  }
  const label = validateLabel(raw.label ?? raw.name)
  const credentialRef = validateCredentialRef(raw.credentialRef)
  const modelRules = validateModelRules(raw.modelRules)
  const priority = raw.priority === undefined ? null : normalizePriority(raw.priority)
  const enabled = raw.enabled === undefined ? true : raw.enabled
  if (typeof enabled !== 'boolean') {
    throw new AccountPoolError('invalid-entry', 'enabled must be a boolean', { field: 'enabled' })
  }
  const status = raw.status === undefined ? { state: 'ready' } : validateStatus(raw.status)
  return { id, label, credentialRef, priority, enabled, modelRules, status }
}

const statusView = (status) => ({ ...status })

const accountView = (entry) => ({
  id: entry.id,
  label: entry.label,
  name: entry.label,
  credentialRef: entry.credentialRef,
  priority: entry.priority,
  enabled: entry.enabled,
  modelRules: cloneModelRules(entry.modelRules),
  status: statusView(entry.status),
})

const switchEndpoint = (endpoint) => ({ id: endpoint.id, label: endpoint.label })

const servesModel = (entry, model) => entry.modelRules === '*' || entry.modelRules.includes(model)

const tokenOf = (value) => {
  if (typeof value === 'number') return String(value)
  if (typeof value !== 'string') return ''
  return value.trim().toUpperCase().replace(/[\s-]+/g, '_')
}

const FAILURE_TOKENS = {
  'RATE_LIMIT': 'rate-limit',
  'RATE_LIMITED': 'rate-limit',
  'TOO_MANY_REQUESTS': 'rate-limit',
  '429': 'rate-limit',
  'QUOTA': 'quota-exhausted',
  'QUOTA_EXHAUSTED': 'quota-exhausted',
  'QUOTA_EXCEEDED': 'quota-exhausted',
  'ACCOUNT_QUOTA': 'quota-exhausted',
  'EXHAUSTED_QUOTA': 'quota-exhausted',
  'INSUFFICIENT_QUOTA': 'quota-exhausted',
  'AUTH': 'unauthorized',
  'AUTHENTICATION': 'unauthorized',
  'UNAUTHORIZED': 'unauthorized',
  'FORBIDDEN': 'unauthorized',
  'INVALID_CREDENTIAL': 'unauthorized',
  '401': 'unauthorized',
  '403': 'unauthorized',
}

/**
 * Explicitly classify an account-level failure. Only 429/rate-limit,
 * quota exhaustion and 401/403/authentication are account failures; a 500,
 * timeout or invalid request is not silently treated as exhaustion.
 *
 * Accepted shapes (first matching signal wins):
 *   - `{ kind | classification | failureKind: 'rate-limit' | 'quota-exhausted' | 'unauthorized' }`
 *   - `{ status | httpStatus | responseStatus: 429 | 401 | 403 }`
 *   - `{ failureCode | errorCode | code: 'RATE_LIMIT' | 'QUOTA' | 'ACCOUNT_QUOTA' | 'AUTH' | ... }`
 *
 * @param {unknown} failure - explicit failure classification input.
 * @returns {'rate-limit' | 'quota-exhausted' | 'unauthorized'}
 */
export function classifyFailure(failure) {
  if (!isPlainRecord(failure)) {
    throw new AccountPoolError('unsupported-failure', 'failure must be an object with an explicit classification')
  }
  const kind = failure.kind ?? failure.classification ?? failure.failureKind
  if (kind !== undefined) {
    const mapped = FAILURE_TOKENS[tokenOf(kind)]
    if (mapped === undefined) {
      throw new AccountPoolError('unsupported-failure', 'failure.kind is not an account failure class', { field: 'kind' })
    }
    return mapped
  }
  // A host-classified failure code is more specific than the generic HTTP
  // status: DSH classifies an upstream `insufficient_quota` body as QUOTA
  // before looking at a 429 status. Prefer an explicit account code so
  // `{ code: 'QUOTA', status: 429 }` stays quota-exhausted, not rate-limit.
  const code = failure.failureCode ?? failure.errorCode ?? failure.code
  if (code !== undefined) {
    const mapped = FAILURE_TOKENS[tokenOf(code)]
    if (mapped !== undefined) return mapped
  }
  const rawStatus = failure.status ?? failure.httpStatus ?? failure.responseStatus
  if (rawStatus !== undefined) {
    const status = typeof rawStatus === 'number' ? rawStatus : Number(rawStatus)
    if (!Number.isInteger(status)) {
      throw new AccountPoolError('unsupported-failure', 'failure.status must be an integer HTTP status', { field: 'status' })
    }
    if (status === 429) return 'rate-limit'
    if (status === 401 || status === 403) return 'unauthorized'
  }
  throw new AccountPoolError('unsupported-failure', 'failure is not an explicit 429/quota or 401/403 account failure')
}

const numberStatus = (failure) => {
  const raw = failure?.status ?? failure?.httpStatus ?? failure?.responseStatus
  const value = typeof raw === 'number' ? raw : Number(raw)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

const canonicalCode = (classification) => (
  classification === 'rate-limit' ? 'RATE_LIMIT'
    : classification === 'quota-exhausted' ? 'QUOTA' : 'AUTH'
)

const safeCooldownUntil = (failure, now, defaultMs) => {
  const rawUntil = failure.cooldownUntil ?? failure.until ?? failure.resetAt
  if (rawUntil !== undefined) {
    const until = Number(rawUntil)
    if (Number.isFinite(until) && until > now) return until
  }
  const rawDelay = failure.cooldownMs ?? failure.retryAfterMs ?? failure.providerRetryAfterMs
  if (rawDelay !== undefined) {
    const delay = Number(rawDelay)
    if (!Number.isFinite(delay) || delay <= 0) {
      throw new AccountPoolError('invalid-cooldown', 'cooldownMs/retryAfterMs must be a positive number', { field: 'cooldownMs' })
    }
    return now + delay
  }
  return now + defaultMs
}

/**
 * Create an account pool. All state is in memory; persistence is explicit
 * through `serialize()` / `restore()`.
 *
 * @param {object | Array<object>} [input]
 * @param {Array<object>} [input.accounts] - initial config entries.
 * @param {object} [input.state] - serialized state to restore instead of accounts.
 * @param {() => number} [input.now] - injectable clock for deterministic tests.
 * @param {number} [input.maxLedger] - bounded request-selection ledger size.
 * @returns the pool API.
 */
export function createAccountPool(input = {}) {
  let options = input
  if (Array.isArray(input)) options = { accounts: input }
  else if (isPlainRecord(input) && input.version === ACCOUNT_POOL_STATE_VERSION && input.state === undefined) {
    options = { state: input }
  }
  if (!isPlainRecord(options)) {
    throw new AccountPoolError('invalid-entry', 'createAccountPool expects an options object or account list')
  }
  const clock = typeof options.now === 'function' ? options.now : () => Date.now()
  const maxLedger = options.maxLedger === undefined ? DEFAULT_REQUEST_LEDGER_SIZE : options.maxLedger
  if (!Number.isInteger(maxLedger) || maxLedger <= 0) {
    throw new AccountPoolError('invalid-entry', 'maxLedger must be a positive integer')
  }
  const now = () => {
    const value = clock()
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new AccountPoolError('invalid-clock', 'now() must return a finite timestamp in milliseconds')
    }
    return value
  }

  /** @type {Array<{id:string,label:string,credentialRef:string,priority:number,enabled:boolean,modelRules:'*'|string[],status:object}>} */
  let entries = []
  let lastSelected = null
  /** Selected request ids; insertion order doubles as the eviction queue. */
  const ledger = new Map()
  let generatedRequestId = 0

  const ordered = () => {
    // Array order is the persistent order; priority is the primary key. The
    // sort is stable, so equal priorities keep the order they were inserted.
    return entries.map((entry, index) => ({ entry, index }))
      .sort((left, right) => left.entry.priority - right.entry.priority || left.index - right.index)
      .map(({ entry }) => entry)
  }

  const refreshStatuses = () => {
    const current = now()
    for (const entry of entries) {
      if (entry.status.state === 'cooldown' && current >= entry.status.cooldownUntil) {
        entry.status = { state: 'ready' }
      }
    }
  }

  const requireEntry = (id) => {
    const entry = entries.find((candidate) => candidate.id === id)
    if (entry === undefined) {
      throw new AccountPoolError('unknown-account', `account "${String(id)}" does not exist`, { id: typeof id === 'string' ? id : null })
    }
    return entry
  }

  const assertUnique = (id, credentialRef) => {
    if (entries.some((entry) => entry.id === id)) {
      throw new AccountPoolError('duplicate-id', `account id "${id}" already exists`, { id })
    }
    if (entries.some((entry) => entry.credentialRef === credentialRef)) {
      throw new AccountPoolError(
        'duplicate-ref',
        `credentialRef "${credentialRef}" is already assigned to another account`,
        { credentialRef },
      )
    }
  }

  const buildEntries = (rawAccounts) => {
    if (!Array.isArray(rawAccounts)) {
      throw new AccountPoolError('invalid-entry', 'accounts must be an array')
    }
    const built = []
    const pending = []
    for (const raw of rawAccounts) {
      const normalized = normalizeEntry(raw)
      if (built.some((entry) => entry.id === normalized.id)) {
        throw new AccountPoolError('duplicate-id', `account id "${normalized.id}" already exists`, { id: normalized.id })
      }
      if (built.some((entry) => entry.credentialRef === normalized.credentialRef)) {
        throw new AccountPoolError(
          'duplicate-ref',
          `credentialRef "${normalized.credentialRef}" is already assigned to another account`,
          { credentialRef: normalized.credentialRef },
        )
      }
      built.push({ ...normalized, priority: normalized.priority })
      pending.push(normalized.priority === null)
    }
    let next = built.length > 0 ? Math.max(...built.map((entry) => entry.priority ?? 0)) + 1 : 0
    for (let index = 0; index < built.length; index += 1) {
      if (!pending[index]) continue
      // Omitted priorities are appended after every explicit priority, in the
      // order the entries were listed.
      built[index].priority = next
      next += 1
    }
    entries = built.map((entry, index) => ({ entry, index }))
      .sort((left, right) => left.entry.priority - right.entry.priority || left.index - right.index)
      .map(({ entry }) => entry)
  }

  const restoreState = (state) => {
    if (!isPlainRecord(state) || state.version !== ACCOUNT_POOL_STATE_VERSION || !Array.isArray(state.accounts)) {
      throw new AccountPoolError('invalid-state', `serialized state must be { version: ${ACCOUNT_POOL_STATE_VERSION}, accounts: [...] }`)
    }
    for (const key of Object.keys(state)) {
      if (key !== 'version' && key !== 'accounts') {
        throw new AccountPoolError('invalid-state', `serialized state has an unsupported field: ${key}`, { field: key })
      }
    }
    const nextEntries = []
    for (const raw of state.accounts) {
      if (!isPlainRecord(raw) || typeof raw.priority !== 'number' || !Number.isFinite(raw.priority)) {
        throw new AccountPoolError('invalid-state', 'each serialized account must carry a finite priority')
      }
      const normalized = normalizeEntry(raw)
      if (nextEntries.some((entry) => entry.id === normalized.id)) {
        throw new AccountPoolError('duplicate-id', `account id "${normalized.id}" already exists`, { id: normalized.id })
      }
      if (nextEntries.some((entry) => entry.credentialRef === normalized.credentialRef)) {
        throw new AccountPoolError(
          'duplicate-ref',
          `credentialRef "${normalized.credentialRef}" is already assigned to another account`,
          { credentialRef: normalized.credentialRef },
        )
      }
      nextEntries.push({ ...normalized, priority: normalized.priority })
    }
    entries = nextEntries.map((entry, index) => ({ entry, index }))
      .sort((left, right) => left.entry.priority - right.entry.priority || left.index - right.index)
      .map(({ entry }) => entry)
    lastSelected = null
    ledger.clear()
  }

  if (options.state !== undefined) restoreState(options.state)
  else buildEntries(options.accounts ?? [])

  const excludedForModel = (model, selected, availability, currentEntries = entries) => {
    const accountsAvailability = isPlainRecord(availability?.accounts) ? availability.accounts : undefined
    const excluded = []
    for (const entry of currentEntries) {
      if (selected !== undefined && entry.id === selected.id) continue
      let reason
      if (!entry.enabled) reason = 'disabled'
      else if (!servesModel(entry, model)) reason = 'model-not-served'
      else if (accountsAvailability !== undefined && hasOwn(accountsAvailability, entry.id)
        && accountsAvailability[entry.id] === false) reason = 'unavailable'
      else if (entry.status.state === 'cooldown') reason = entry.status.reason
      else if (entry.status.state === 'unauthorized') reason = 'unauthorized'
      else if (selected !== undefined) reason = 'lower-priority'
      else reason = 'not-selected'
      const item = { id: entry.id, label: entry.label, reason }
      if (entry.status.state === 'cooldown' && reason === entry.status.reason) {
        item.cooldownUntil = entry.status.cooldownUntil
      }
      excluded.push(item)
    }
    return excluded
  }

  /**
   * Choose one account before a stream starts. The request id is reserved
   * synchronously; selecting the same id again is an error rather than a
   * second billed request.
   *
   * @param {object} request
   * @param {string} request.model - exact model id.
   * @param {string} [request.requestId] - unique request attempt id; generated if omitted.
   * @param {boolean} [request.allowRecovery=false] - explicitly allow reusing a
   *   cooled (rate-limit/quota) account only when no normal candidate exists.
   * @param {false | {global?: boolean, accounts?: Record<string, boolean>, models?: Record<string, boolean>}} [request.availability]
   * @returns {object} selection result; `account.credentialRef` is a reference
   *   name, never a secret; `from`/`to` contain only id and label.
   */
  const select = (request = {}) => {
    if (!isPlainRecord(request)) throw new AccountPoolError('invalid-request', 'select expects a request object')
    const { model, allowRecovery = false, availability } = request
    if (typeof model !== 'string' || model.trim() === '' || CONTROL_CHARACTERS.test(model)) {
      throw new AccountPoolError('invalid-request', 'model must be a non-empty string without control characters', { field: 'model' })
    }
    const exactModel = model.trim()
    if (typeof allowRecovery !== 'boolean') {
      throw new AccountPoolError('invalid-request', 'allowRecovery must be a boolean', { field: 'allowRecovery' })
    }
    if (availability !== undefined && availability !== false && !isPlainRecord(availability)) {
      throw new AccountPoolError('invalid-request', 'availability must be a boolean or an object', { field: 'availability' })
    }
    if (availability === false || (isPlainRecord(availability) && availability.global === false)) {
      throw new AccountPoolError('global-unavailable', 'no account is globally available', { model: exactModel })
    }
    if (isPlainRecord(availability) && isPlainRecord(availability.models)
      && hasOwn(availability.models, exactModel) && availability.models[exactModel] === false) {
      throw new AccountPoolError('model-unavailable', `model "${exactModel}" is unavailable`, { model: exactModel })
    }

    let requestId = request.requestId
    if (requestId === undefined) {
      do {
        generatedRequestId += 1
        requestId = `req-${generatedRequestId}`
      } while (ledger.has(requestId))
    }
    if (typeof requestId !== 'string' || requestId === '' || requestId.length > 200 || CONTROL_CHARACTERS.test(requestId)) {
      throw new AccountPoolError('invalid-request', 'requestId must be a non-empty string without control characters', { field: 'requestId' })
    }
    if (ledger.has(requestId)) {
      throw new AccountPoolError(
        'request-already-selected',
        `request "${requestId}" was already selected; a request may be selected only once`,
        { requestId },
      )
    }

    refreshStatuses()
    const orderedEntries = ordered()
    const accountsAvailability = isPlainRecord(availability?.accounts) ? availability.accounts : undefined
    const availableEnabled = []
    for (const entry of orderedEntries) {
      if (!entry.enabled) continue
      if (!servesModel(entry, exactModel)) continue
      if (accountsAvailability !== undefined && hasOwn(accountsAvailability, entry.id)
        && accountsAvailability[entry.id] === false) continue
      availableEnabled.push(entry)
    }
    if (availableEnabled.length === 0) {
      const excluded = excludedForModel(exactModel, undefined, availability, orderedEntries)
      const hasModelMatch = orderedEntries.some((entry) => entry.enabled && servesModel(entry, exactModel))
      throw new AccountPoolError(
        hasModelMatch ? 'no-available-account' : 'no-eligible-account',
        hasModelMatch
          ? `all accounts serving model "${exactModel}" are unavailable`
          : `no enabled account serves model "${exactModel}"`,
        { model: exactModel, excluded },
      )
    }

    const ready = availableEnabled.filter((entry) => entry.status.state === 'ready')
    const cooled = availableEnabled.filter((entry) => entry.status.state === 'cooldown')
    let selected = ready[0]
    let recovered = false

    if (selected === undefined && allowRecovery && cooled.length > 0) {
      selected = cooled[0]
      recovered = true
    }
    if (selected === undefined) {
      const excluded = excludedForModel(exactModel, undefined, availability, orderedEntries)
      const soleUnauthorized = availableEnabled.every((entry) => entry.status.state === 'unauthorized')
      throw new AccountPoolError(
        soleUnauthorized ? 'all-unauthorized' : 'all-exhausted',
        soleUnauthorized
          ? `all accounts serving model "${exactModel}" are unauthorized`
          : `all accounts serving model "${exactModel}" are exhausted or unauthorized`,
        { model: exactModel, excluded },
      )
    }

    let reason
    const previous = lastSelected
    if (recovered) {
      reason = 'recovery-override'
    } else if (previous === null) {
      reason = 'initial'
    } else if (previous.id === selected.id) {
      reason = 'unchanged'
    } else {
      const prevEntry = entries.find((entry) => entry.id === previous.id)
      if (prevEntry === undefined || !prevEntry.enabled || !servesModel(prevEntry, exactModel)) {
        reason = prevEntry !== undefined && prevEntry.enabled && !servesModel(prevEntry, exactModel)
          ? 'model-route' : 'failover'
      } else if (prevEntry.status.state !== 'ready') {
        reason = 'failover'
      } else if (accountsAvailability !== undefined && hasOwn(accountsAvailability, prevEntry.id)
        && accountsAvailability[prevEntry.id] === false) {
        reason = 'failover'
      } else if (selected.priority < prevEntry.priority) {
        reason = 'priority'
      } else {
        reason = 'failover'
      }
    }

    const from = previous === null ? null : switchEndpoint(previous)
    const to = switchEndpoint(selected)
    const result = {
      requestId,
      account: accountView(selected),
      reason,
      from,
      to,
      switched: from !== null && from.id !== to.id,
      recovered,
      cooldownBypassed: recovered,
      excluded: excludedForModel(exactModel, selected, availability, orderedEntries),
    }
    ledger.set(requestId, { accountId: selected.id, model: exactModel, failure: undefined })
    if (ledger.size > maxLedger) {
      const oldest = ledger.keys().next().value
      ledger.delete(oldest)
    }
    lastSelected = { id: selected.id, label: selected.label }
    return result
  }

  /**
   * Record an explicit failure for a request selected by this pool. The
   * first report for a request is final; duplicate reports are idempotent
   * and never extend the cooldown.
   *
   * @param {string} requestId - id returned by `select`.
   * @param {object} failure - classification plus optional cooldown fields.
   * @returns {object} safe failure record (no secret, no raw error message).
   */
  const reportFailure = (requestId, failure) => {
    if (typeof requestId !== 'string' || !ledger.has(requestId)) {
      throw new AccountPoolError('unknown-request', 'requestId was not selected by this pool', { requestId: typeof requestId === 'string' ? requestId : null })
    }
    const record = ledger.get(requestId)
    if (record.failure !== undefined) return { ...record.failure, alreadyReported: true }
    const classification = classifyFailure(failure)
    const entry = entries.find((candidate) => candidate.id === record.accountId)
    if (entry === undefined) {
      const ignored = {
        requestId,
        accountId: record.accountId,
        classification,
        ignored: true,
        reason: 'account-removed',
      }
      record.failure = ignored
      return { ...ignored }
    }
    const current = now()
    const status = numberStatus(failure)
    const code = canonicalCode(classification)
    let nextStatus
    if (entry.status.state === 'unauthorized') {
      // A valid-looking 429 cannot weaken an auth failure that needs an
      // explicit reset after the credential is repaired.
      nextStatus = entry.status
    } else if (classification === 'unauthorized') {
      nextStatus = {
        state: 'unauthorized',
        reason: 'unauthorized',
        lastFailureAt: current,
        ...status === undefined ? {} : { lastStatus: status },
        lastCode: code,
      }
    } else {
      const defaultMs = classification === 'rate-limit'
        ? DEFAULT_RATE_LIMIT_COOLDOWN_MS : DEFAULT_QUOTA_COOLDOWN_MS
      const until = safeCooldownUntil(failure, current, defaultMs)
      const previousUntil = entry.status.state === 'cooldown' ? entry.status.cooldownUntil : 0
      nextStatus = {
        state: 'cooldown',
        reason: classification,
        cooldownUntil: Math.max(until, previousUntil),
        lastFailureAt: current,
        ...status === undefined ? {} : { lastStatus: status },
        lastCode: code,
      }
    }
    entry.status = nextStatus
    const result = {
      requestId,
      accountId: entry.id,
      id: entry.id,
      label: entry.label,
      classification,
      state: entry.status.state,
      reason: entry.status.reason,
      ...entry.status.state === 'cooldown' ? { cooldownUntil: entry.status.cooldownUntil } : {},
      ...entry.status.lastStatus === undefined ? {} : { lastStatus: entry.status.lastStatus },
      lastCode: entry.status.lastCode,
    }
    record.failure = result
    return { ...result }
  }

  const enableAccount = (id) => {
    const entry = requireEntry(id)
    entry.enabled = true
    return accountView(entry)
  }

  const disableAccount = (id) => {
    const entry = requireEntry(id)
    entry.enabled = false
    return accountView(entry)
  }

  const reorderAccounts = (ids) => {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      throw new AccountPoolError('invalid-order', 'reorder expects an array of account ids')
    }
    if (new Set(ids).size !== ids.length) {
      throw new AccountPoolError('invalid-order', 'reorder contains a duplicate account id')
    }
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    if (ids.length !== entries.length || ids.some((id) => !byId.has(id))) {
      throw new AccountPoolError('invalid-order', 'reorder must list every existing account exactly once')
    }
    entries = ids.map((id, index) => {
      const entry = byId.get(id)
      entry.priority = index
      return entry
    })
    return { accounts: ordered().map(accountView) }
  }

  return {
    /** Add an account entry (id, label/name, credentialRef, priority, enabled, modelRules, status). */
    add(raw) {
      const normalized = normalizeEntry(raw)
      assertUnique(normalized.id, normalized.credentialRef)
      const priority = normalized.priority === null
        ? (entries.length === 0 ? 0 : Math.max(...entries.map((entry) => entry.priority)) + 1)
        : normalized.priority
      const entry = {
        id: normalized.id,
        label: normalized.label,
        credentialRef: normalized.credentialRef,
        priority,
        enabled: normalized.enabled,
        modelRules: normalized.modelRules,
        status: normalized.status,
      }
      let index = entries.findIndex((candidate) => candidate.priority > priority)
      if (index === -1) index = entries.length
      entries.splice(index, 0, entry)
      return accountView(entry)
    },

    /** Remove an account by id; a later selection cannot reuse it until added again. */
    remove(id) {
      const entry = requireEntry(id)
      entries = entries.filter((candidate) => candidate.id !== id)
      if (lastSelected !== null && lastSelected.id === id) lastSelected = null
      return accountView(entry)
    },

    /** Rename an account's display label; the id and credentialRef stay fixed. */
    rename(id, nextName) {
      const entry = requireEntry(id)
      const raw = isPlainRecord(nextName) ? (nextName.label ?? nextName.name) : nextName
      entry.label = validateLabel(raw)
      if (lastSelected !== null && lastSelected.id === entry.id) lastSelected.label = entry.label
      return accountView(entry)
    },

    /** Replace the complete account order; priorities are renumbered 0..n-1. */
    reorder(ids) {
      return reorderAccounts(ids)
    },

    /** Move one account to a new zero-based position in the priority order. */
    move(id, index) {
      if (!Number.isInteger(index) || index < 0 || index >= entries.length) {
        throw new AccountPoolError('invalid-order', 'move index must be an existing zero-based position')
      }
      requireEntry(id)
      const ids = ordered().map((entry) => entry.id).filter((candidate) => candidate !== id)
      ids.splice(index, 0, id)
      return reorderAccounts(ids)
    },

    /** Enable an account. An unauthorized status still requires `reset` after repairing its credential. */
    enable(id) {
      return enableAccount(id)
    },

    /** Disable an account without deleting its credential reference or status. */
    disable(id) {
      return disableAccount(id)
    },

    /** Set the explicit enabled flag. */
    setEnabled(id, enabled) {
      if (typeof enabled !== 'boolean') {
        throw new AccountPoolError('invalid-entry', 'enabled must be a boolean', { field: 'enabled' })
      }
      return enabled ? enableAccount(id) : disableAccount(id)
    },

    /** Replace the model rules of one account. */
    setModelRules(id, modelRules) {
      const entry = requireEntry(id)
      entry.modelRules = validateModelRules(modelRules)
      return accountView(entry)
    },

    /** Clear cooldown or unauthorized state after the caller has repaired the account. */
    reset(id) {
      const entry = requireEntry(id)
      entry.status = { state: 'ready' }
      return accountView(entry)
    },

    /** Alias for reset(), phrased for explicit recovery after fixing a credential. */
    markReady(id) {
      const entry = requireEntry(id)
      entry.status = { state: 'ready' }
      return accountView(entry)
    },

    /** Current safe view of every account, in priority order. */
    list() {
      refreshStatuses()
      return ordered().map(accountView)
    },

    /** One account view by id, or undefined when absent. */
    get(id) {
      refreshStatuses()
      const entry = entries.find((candidate) => candidate.id === id)
      return entry === undefined ? undefined : accountView(entry)
    },

    /** Safe snapshot including the last selected endpoint (id and label only). */
    snapshot() {
      refreshStatuses()
      return {
        accounts: ordered().map(accountView),
        lastSelected: lastSelected === null ? null : { ...lastSelected },
      }
    },

    /** Persistable configuration/state: version plus accounts, never secrets or request ids. */
    serialize() {
      refreshStatuses()
      return {
        version: ACCOUNT_POOL_STATE_VERSION,
        accounts: ordered().map((entry) => ({
          id: entry.id,
          label: entry.label,
          credentialRef: entry.credentialRef,
          priority: entry.priority,
          enabled: entry.enabled,
          modelRules: cloneModelRules(entry.modelRules),
          status: statusView(entry.status),
        })),
      }
    },

    /** Replace the account set from a serialized state; runtime ledger is cleared. */
    restore(state) {
      restoreState(state)
      return this.snapshot()
    },

    /** Refresh expired cooldowns and return the current safe snapshot. */
    refresh() {
      return this.snapshot()
    },

    select,
    reportFailure,
  }
}

export default createAccountPool
