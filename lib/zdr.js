/**
 * Zero Data Retention (ZDR) policy and request-header rules for Command Code.
 *
 * This module is pure on purpose. It owns the decision, not the transport:
 * whether one inference request should carry `x-cmd-zdr: 1`, how an explicit
 * capability declaration is interpreted, what the user should see in the model
 * selector and usage page, and how a rejection (notably HTTP 422) must be
 * treated. Wiring it into `llm-pi-ai` — either through provider-profile
 * `headers` or the `llm-pi-ai/request-headers` waterfall — is a separate host
 * change; this file makes no network calls and mutates no global state.
 *
 * Safety rules encoded here:
 *
 *   - ZDR is off by default (`enabled: false`), and no header is sent unless
 *     the request is explicitly enabled.
 *   - Capability is tri-state: `supported`, `unsupported`, `unknown`. Only an
 *     explicit input can produce `supported`; a model id, provider name, or
 *     guessed model family never implies support. Missing/unguessable states
 *     stay `unknown` and send no header.
 *   - A per-model exception (`on` / `off`) overrides the global switch. An
 *     explicit `on` exception is also the only way to send the header for a
 *     model whose capability is not explicitly `supported`.
 *   - A rejection such as HTTP 422 is surfaced as `error`. The module never
 *     retries without the ZDR header; `retryWithoutHeader` is always `false`.
 *   - UI copy distinguishes `off`, `on`, `unsupported`, `unknown`, and `error`
 *     in Chinese and English, and always carries the price notice: ZDR may cost
 *     more, with actual unit pricing taken from Studio.
 *
 * Configuration shape (all fields optional):
 *
 *   {
 *     enabled: boolean,                        // default false
 *     exceptions: { [modelId]: 'on' | 'off' }, // per-model overrides
 *     capabilities: {                          // explicit declarations only
 *       [modelId]: 'supported' | 'unsupported' | 'unknown'
 *         | { zdr: 'supported' | 'unsupported' | 'unknown' | boolean }
 *         | boolean,
 *     },
 *   }
 *
 * A declaration may also be keyed by `"<provider>/<modelId>"`; that qualified
 * key takes precedence over the bare model id for the matching provider.
 */

export const ZDR_HEADER_NAME = 'x-cmd-zdr'
export const ZDR_HEADER_VALUE = '1'

/** Frozen reference pair; `headersForRequest` returns a fresh mutable copy. */
export const ZDR_HEADERS = Object.freeze({ [ZDR_HEADER_NAME]: ZDR_HEADER_VALUE })

export const ZDR_CAPABILITY = Object.freeze({
  SUPPORTED: 'supported',
  UNSUPPORTED: 'unsupported',
  UNKNOWN: 'unknown',
})

export const ZDR_EXCEPTION = Object.freeze({ ON: 'on', OFF: 'off' })

export const ZDR_STATUS = Object.freeze({
  OFF: 'off',
  ON: 'on',
  UNSUPPORTED: 'unsupported',
  UNKNOWN: 'unknown',
  ERROR: 'error',
})

/** Default policy: ZDR is off and nothing is declared. */
export const DEFAULT_ZDR_CONFIG = Object.freeze({
  enabled: false,
  exceptions: Object.freeze({}),
  capabilities: Object.freeze({}),
})

const freezeCopy = (value) => {
  if (value === null || typeof value !== 'object') return value
  const copy = Array.isArray(value) ? value.map(freezeCopy) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, freezeCopy(v)]))
  return Object.freeze(copy)
}

export const ZDR_STATUS_LABELS = freezeCopy({
  off: { zh: 'ZDR 已关闭', en: 'ZDR off' },
  on: { zh: 'ZDR 已开启', en: 'ZDR on' },
  unsupported: { zh: '此模型不支持 ZDR', en: 'ZDR unsupported' },
  unknown: { zh: 'ZDR 状态未知', en: 'ZDR unknown' },
  error: { zh: 'ZDR 请求出错', en: 'ZDR error' },
})

export const ZDR_STATUS_DETAILS = freezeCopy({
  off: {
    zh: '默认不发送 x-cmd-zdr 请求头。',
    en: 'The x-cmd-zdr header is not sent by default.',
  },
  on: {
    zh: '请求将携带 x-cmd-zdr: 1。',
    en: 'Requests carry x-cmd-zdr: 1.',
  },
  unsupported: {
    zh: '此模型已明确标记为不支持 ZDR，未发送 x-cmd-zdr 请求头。',
    en: 'This model is explicitly marked as not supporting ZDR; the x-cmd-zdr header is not sent.',
  },
  unknown: {
    zh: '没有明确的 ZDR 能力声明，不会假设支持，也不发送 x-cmd-zdr 请求头。',
    en: 'No explicit ZDR capability is declared; support is not assumed and the x-cmd-zdr header is not sent.',
  },
  error: {
    zh: '已保留 ZDR 策略状态；不会自动去掉 x-cmd-zdr 请求头重试（包括 422）。',
    en: 'The ZDR policy state is preserved; the request is never retried automatically without x-cmd-zdr (including on 422).',
  },
})

/**
 * Copy the UI must show wherever ZDR status is displayed (model selector and
 * usage page). Studio, not this plugin, is the authoritative price source.
 */
export const ZDR_PRICE_NOTICE = freezeCopy({
  zh: 'ZDR 可能更贵，真实单价以 Studio 为准。',
  en: 'ZDR may cost more; actual unit prices are shown in Studio.',
})

const isPlainRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Validate and report config errors while still returning a fail-closed config. */
export function validateZdrConfig(raw) {
  const errors = []
  const empty = () => ({ enabled: false, exceptions: {}, capabilities: {} })
  if (raw === undefined || raw === null) return { ok: true, errors, config: empty() }
  if (!isPlainRecord(raw)) {
    return { ok: false, errors: ['ZDR config must be a plain object'], config: empty() }
  }

  let enabled = false
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === 'boolean') enabled = raw.enabled
    else errors.push('enabled must be a boolean')
  }

  const exceptions = {}
  if (raw.exceptions !== undefined) {
    if (!isPlainRecord(raw.exceptions)) {
      errors.push('exceptions must be a plain object mapping model ids to "on" or "off"')
    } else {
      for (const [key, value] of Object.entries(raw.exceptions)) {
        const id = typeof key === 'string' ? key.trim() : ''
        if (id === '') {
          errors.push('exceptions keys must be non-empty model ids')
          continue
        }
        const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
        if (normalized === ZDR_EXCEPTION.ON || normalized === ZDR_EXCEPTION.OFF) {
          exceptions[id] = normalized
        } else {
          errors.push(`exceptions[${JSON.stringify(key)}] must be "on" or "off"`)
        }
      }
    }
  }

  const capabilities = {}
  if (raw.capabilities !== undefined) {
    if (!isPlainRecord(raw.capabilities)) {
      errors.push('capabilities must be a plain object mapping model ids to explicit capability declarations')
    } else {
      for (const [key, value] of Object.entries(raw.capabilities)) {
        const id = typeof key === 'string' ? key.trim() : ''
        if (id === '') {
          errors.push('capabilities keys must be non-empty model ids')
          continue
        }
        const parsed = readCapability(value)
        if (!parsed.ok) {
          errors.push(`capabilities[${JSON.stringify(key)}] must be "supported", "unsupported", "unknown", a boolean, or { zdr: ... }`)
        }
        // Invalid declarations degrade to `unknown` so no header is ever sent
        // on the strength of a malformed capability value.
        capabilities[id] = parsed.value
      }
    }
  }

  return { ok: errors.length === 0, errors, config: { enabled, exceptions, capabilities } }
}

/** Error raised when a ZDR config document or serialized form is invalid. */
export class ZdrConfigError extends Error {
  constructor(code, errors) {
    const list = Array.isArray(errors) ? errors.map(String) : [String(errors)]
    super(`ZDR config rejected (${code}): ${list.join('; ')}`)
    this.name = 'ZdrConfigError'
    this.code = code
    this.errors = list
  }
}

/** Normalize a config, throwing when any field is invalid. */
export function normalizeZdrConfig(raw) {
  const result = validateZdrConfig(raw)
  if (!result.ok) throw new ZdrConfigError('invalid-zdr-config', result.errors)
  return result.config
}

/**
 * Canonical JSON for persistence/transfer: sorted model keys and a fixed field
 * order so equivalent configs serialize identically.
 */
export function serializeZdrConfig(raw) {
  const config = normalizeZdrConfig(raw)
  const exceptions = {}
  for (const key of Object.keys(config.exceptions).sort()) exceptions[key] = config.exceptions[key]
  const capabilities = {}
  for (const key of Object.keys(config.capabilities).sort()) capabilities[key] = config.capabilities[key]
  return JSON.stringify({ enabled: config.enabled, exceptions, capabilities })
}

/** Parse canonical JSON back into a validated config. */
export function deserializeZdrConfig(text) {
  if (typeof text !== 'string') throw new ZdrConfigError('invalid-zdr-json', ['serialized ZDR config must be a string'])
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new ZdrConfigError('invalid-zdr-json', [`invalid JSON: ${error instanceof Error ? error.message : String(error)}`])
  }
  return normalizeZdrConfig(parsed)
}

/**
 * Read the ZDR part of an explicit capability declaration.
 *
 * Returns `{ value, ok }`; `ok: false` marks a malformed declaration that the
 * validator reports and that normalizes to `unknown`.
 */
function readCapability(value) {
  if (value === undefined || value === null) return { value: ZDR_CAPABILITY.UNKNOWN, ok: true }
  if (typeof value === 'boolean') return { value: value ? ZDR_CAPABILITY.SUPPORTED : ZDR_CAPABILITY.UNSUPPORTED, ok: true }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === '' || normalized === ZDR_CAPABILITY.UNKNOWN) return { value: ZDR_CAPABILITY.UNKNOWN, ok: true }
    if (normalized === 'supported' || normalized === 'known') return { value: ZDR_CAPABILITY.SUPPORTED, ok: true }
    if (normalized === 'unsupported') return { value: ZDR_CAPABILITY.UNSUPPORTED, ok: true }
    return { value: ZDR_CAPABILITY.UNKNOWN, ok: false }
  }
  if (isPlainRecord(value)) {
    if (!Object.hasOwn(value, 'zdr')) return { value: ZDR_CAPABILITY.UNKNOWN, ok: true }
    return readCapability(value.zdr)
  }
  return { value: ZDR_CAPABILITY.UNKNOWN, ok: false }
}

/**
 * Normalize any explicit declaration to `supported` | `unsupported` | `unknown`.
 * Missing, unknown, malformed, or unrelated values become `unknown`; a model
 * name or family is never inspected.
 */
export function normalizeCapability(value) {
  return readCapability(value).value
}

function parseModel(model) {
  if (typeof model === 'string') return { id: model.trim(), provider: '' }
  if (isPlainRecord(model)) {
    return {
      id: typeof model.id === 'string' ? model.id.trim() : '',
      provider: typeof model.provider === 'string' ? model.provider.trim() : '',
    }
  }
  return { id: '', provider: '' }
}

function lookupKeys(model, provider) {
  const keys = []
  if (provider !== '') {
    keys.push(`${provider}/${model}`)
    keys.push(`${provider}:${model}`)
  }
  keys.push(model)
  return keys
}

function lookup(map, keys) {
  if (!isPlainRecord(map)) return undefined
  for (const key of keys) {
    if (Object.hasOwn(map, key)) return map[key]
  }
  return undefined
}

function normalizeException(value) {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  return normalized === ZDR_EXCEPTION.ON || normalized === ZDR_EXCEPTION.OFF ? normalized : undefined
}

function normalizedHttpStatus(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) return value
  if (typeof value === 'string' && /^\d{3}$/.test(value.trim())) {
    const parsed = Number(value.trim())
    if (parsed >= 100 && parsed <= 599) return parsed
  }
  return undefined
}

/** Best-effort HTTP status extraction from a numeric status or an error shape. */
function httpStatusOf(status, error) {
  const candidates = [
    status,
    error?.status,
    error?.statusCode,
    error?.response?.status,
    error?.response?.statusCode,
    error?.cause?.status,
    error?.cause?.statusCode,
  ]
  for (const candidate of candidates) {
    const parsed = normalizedHttpStatus(candidate)
    if (parsed !== undefined) return parsed
  }
  return undefined
}

function collectErrorText(value, depth = 0, seen = new Set()) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (depth > 3 || typeof value !== 'object') return ''
  if (seen.has(value)) return ''
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => collectErrorText(item, depth + 1, seen)).filter(Boolean).join(' ')
  if (value instanceof Error) {
    return [value.message, value.code, collectErrorText(value.cause, depth + 1, seen)].filter(Boolean).join(' ')
  }
  const parts = []
  for (const key of ['message', 'error', 'detail', 'details', 'reason', 'code', 'type', 'body', 'data', 'response']) {
    if (Object.hasOwn(value, key)) {
      const part = collectErrorText(value[key], depth + 1, seen)
      if (part !== '') parts.push(part)
    }
  }
  if (parts.length === 0) {
    try {
      const text = JSON.stringify(value)
      if (typeof text === 'string') return text.slice(0, 2000)
    } catch {
      return ''
    }
  }
  return parts.join(' ')
}

const ZDR_TERM = /x-cmd-zdr|\bzdr\b/i
const UNSUPPORTED_TERM = /unsupported|not\s+support(?:ed)?|does\s+not\s+support|unrecognized|unknown\s+(?:field|header|parameter|argument)|invalid\s+(?:field|header|parameter|argument)|不支持|未知(?:字段|请求头|参数)|无法识别/i

/**
 * Whether a failure says the endpoint does not accept the ZDR request header.
 *
 * Any HTTP 422 is treated as a potential ZDR rejection (the request opted in
 * with `x-cmd-zdr: 1`); an unsupported-mentioning error without a status is
 * also recognized when the text names ZDR or the header.
 */
export function isUnsupported422(status, error) {
  let statusValue = status
  let errorValue = error
  if (errorValue === undefined && statusValue !== null && typeof statusValue === 'object') {
    errorValue = statusValue
    statusValue = undefined
  }
  const http = httpStatusOf(statusValue, errorValue)
  if (http === 422) return true
  const text = collectErrorText(errorValue ?? statusValue)
  return ZDR_TERM.test(text) && UNSUPPORTED_TERM.test(text)
}

/**
 * Classify a ZDR-related failure for the UI/caller.
 *
 * `retryWithoutHeader` is always `false`: a 422 (or any other error) must never
 * cause an automatic retry with `x-cmd-zdr` stripped. Errors are surfaced to
 * the user; the ZDR policy itself is left unchanged.
 */
export function classifyZdrError(status, error) {
  let statusValue = status
  let errorValue = error
  if (errorValue === undefined && statusValue !== null && typeof statusValue === 'object') {
    errorValue = statusValue
    statusValue = undefined
  }
  const http = httpStatusOf(statusValue, errorValue)
  const unsupported = isUnsupported422(statusValue, errorValue)
  return {
    kind: unsupported ? 'zdr-unsupported' : 'zdr-failed',
    statusKey: ZDR_STATUS.ERROR,
    status: http,
    unsupported,
    retryWithoutHeader: false,
    keepHeader: true,
    message: {
      zh: unsupported
        ? '端点拒绝了 ZDR 请求（422 或明确不支持）；不会自动去掉 ZDR 请求头重试。'
        : 'ZDR 请求出错；不会自动去掉 ZDR 请求头重试。',
      en: unsupported
        ? 'The endpoint rejected the ZDR request (422 or explicitly unsupported); it will not be retried automatically without the ZDR header.'
        : 'The ZDR request failed; it will not be retried automatically without the ZDR header.',
    },
  }
}

function pickLanguage(language) {
  return typeof language === 'string' && language.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

/**
 * Resolve the effective ZDR state for one request.
 *
 * Request fields:
 *   - `model` (string or `{ id, provider? }`): the model for this request.
 *   - `provider` (optional): used to look up `"<provider>/<model>"` keys.
 *   - `enabled` (optional boolean): per-call override of the global switch.
 *   - `exception` (optional `'on' | 'off'`): explicit runtime exception.
 *   - `capability` (optional explicit declaration): overrides config lookup.
 *   - `config` / `policy` (optional): raw or normalized ZDR config; defaults to
 *     the built-in disabled config.
 *   - `status` / `error` (optional): an observed failure to surface as `error`.
 *
 * A second argument may carry the config instead of the request.
 */
export function resolveZdrState(request = {}, config) {
  const input = isPlainRecord(request) ? request : {}
  const parsedModel = parseModel(input.model)
  const provider = typeof input.provider === 'string' && input.provider.trim() !== ''
    ? input.provider.trim()
    : parsedModel.provider
  const model = parsedModel.id

  const rawConfig = input.config ?? input.policy ?? config ?? DEFAULT_ZDR_CONFIG
  const checked = validateZdrConfig(rawConfig)
  const policy = checked.config

  const keys = model === '' ? [] : lookupKeys(model, provider)
  const requestException = normalizeException(input.exception)
  const configException = lookup(policy.exceptions, keys)
  const exception = requestException ?? normalizeException(configException)

  const hasRequestCapability = Object.hasOwn(input, 'capability') && input.capability !== undefined
  const capabilityRaw = hasRequestCapability ? input.capability : lookup(policy.capabilities, keys)
  const capability = normalizeCapability(capabilityRaw)

  const runtimeGlobal = typeof input.enabled === 'boolean'
  const globalEnabled = runtimeGlobal ? input.enabled : policy.enabled

  let effectiveEnabled = globalEnabled
  let source = runtimeGlobal ? 'runtime' : policy.enabled ? 'global' : 'default'
  if (exception === ZDR_EXCEPTION.OFF) {
    effectiveEnabled = false
    source = 'exception-off'
  } else if (exception === ZDR_EXCEPTION.ON) {
    effectiveEnabled = true
    source = 'exception-on'
  }

  const modelSupported = model !== '' && capability === ZDR_CAPABILITY.SUPPORTED
  // Fail closed on a missing/blank model: an exception cannot authorize a
  // header for a request that identifies no model at all.
  const sendHeader = model !== '' && effectiveEnabled && (modelSupported || exception === ZDR_EXCEPTION.ON)

  let status
  if (!effectiveEnabled) status = ZDR_STATUS.OFF
  else if (sendHeader) status = ZDR_STATUS.ON
  else if (capability === ZDR_CAPABILITY.UNSUPPORTED) status = ZDR_STATUS.UNSUPPORTED
  else status = ZDR_STATUS.UNKNOWN

  let errorInfo
  if (input.error !== undefined && input.error !== null) {
    errorInfo = classifyZdrError(input.status, input.error)
    status = ZDR_STATUS.ERROR
  }

  return {
    status,
    model,
    provider,
    capability,
    enabled: effectiveEnabled,
    globalEnabled,
    exception: exception ?? null,
    source,
    sendHeader,
    headers: sendHeader ? { [ZDR_HEADER_NAME]: ZDR_HEADER_VALUE } : {},
    retryWithoutHeader: false,
    priceNotice: ZDR_PRICE_NOTICE,
    ...(errorInfo === undefined ? {} : { error: errorInfo }),
    ...(checked.ok ? {} : { configErrors: checked.errors }),
  }
}

/**
 * Return the headers one request should carry.
 *
 * This is the only way this module authorizes `x-cmd-zdr: 1`: the request must
 * be explicitly enabled, and either the model is explicitly known to support
 * ZDR or the user explicitly set an `on` exception for that model. Everything
 * else — including unknown capability — returns `{}`. The returned object is
 * fresh so callers can hand it to a Headers instance without cross-request
 * mutation.
 */
export function headersForRequest(request = {}, config) {
  return resolveZdrState(request, config).headers
}

/** Localized status label for one ZDR status key. */
export function zdrStatusText(status, language = 'zh') {
  const entry = ZDR_STATUS_LABELS[status]
  return entry === undefined ? '' : entry[pickLanguage(language)]
}

/** Localized one-line explanation for one ZDR status key. */
export function zdrStatusDetail(status, language = 'zh') {
  const entry = ZDR_STATUS_DETAILS[status]
  return entry === undefined ? '' : entry[pickLanguage(language)]
}

/**
 * Render-ready view for the model selector and usage page. Accepts a resolved
 * state or a raw status key. Always includes the localized price notice and
 * `retryWithoutHeader: false`.
 */
export function zdrStatusView(stateOrStatus, language = 'zh') {
  const lang = pickLanguage(language)
  const state = typeof stateOrStatus === 'string'
    ? { status: stateOrStatus }
    : (isPlainRecord(stateOrStatus) ? stateOrStatus : {})
  const statusKey = typeof state.status === 'string' && Object.hasOwn(ZDR_STATUS_LABELS, state.status)
    ? state.status
    : ZDR_STATUS.UNKNOWN
  return {
    status: statusKey,
    label: ZDR_STATUS_LABELS[statusKey][lang],
    detail: ZDR_STATUS_DETAILS[statusKey][lang],
    priceNotice: ZDR_PRICE_NOTICE[lang],
    capability: normalizeCapability(state.capability),
    sendHeader: state.sendHeader === true,
    retryWithoutHeader: false,
    ...(state.error === undefined ? {} : { error: state.error }),
  }
}
