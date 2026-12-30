/**
 * Command Code account usage — the `/alpha/*` half of the Provider API.
 *
 * Chat rides `/provider/v1`; the account surface sits on the API root and is
 * what the official CLI reads to draw its status line:
 *
 *   GET /alpha/whoami                  account and organisation identity
 *   GET /alpha/usage/summary           request/cost/token totals for the period
 *   GET /alpha/billing/credits         credit balances and the rolling windows
 *   GET /alpha/billing/subscriptions   the subscription plan behind them
 *
 * None of these are documented endpoints — they are the ones the CLI calls,
 * verified against the live service. That is exactly why every field is read
 * defensively and the untouched bodies are kept under `raw`: a shape we do not
 * recognize must degrade into "less to show", never into a thrown parse error.
 *
 * Each endpoint also degrades *independently*. A single transient failure
 * leaves a partial report and a note; only when every call fails the same way
 * does the report name a cause, because only then is a cause actually stated.
 *
 * Two rules matter for accuracy and are enforced here rather than in the card:
 *
 * 1. A missing number is not zero. The normal form omits a field it could not
 *    read and records availability where a consumer needs to branch. That is
 *    what lets the card say "unavailable" instead of a confident `0`.
 * 2. The monthly pool has one clock. `windowLimits.*.used` and
 *    `credits.monthlyCredits` are real time; `/alpha/usage/summary` is a
 *    2–3 minute batch. `report.monthly` therefore derives the monthly used
 *    amount from the live remaining balance and the plan's nominal cap, never
 *    from `remaining + summary.used`. Summary totals remain available on
 *    `report.usage` for diagnostics.
 */

import { createHash } from 'node:crypto'

import { planTierOf, planVariants } from './plans.js'
import { abortable } from './cancellation.js'
import { isQuotaCode, isQuotaWording } from './diagnostics.js'

/** The version header the official CLI sends. Keep in step with `command-code`. */
/** Version whose wire headers and endpoints this build was verified against. */
export const COMMAND_CODE_CLI_VERSION = '1.100.3'

/** Account paths, in the order the report reads them. */
export const USAGE_PATHS = [
  '/alpha/whoami',
  '/alpha/usage/summary',
  '/alpha/billing/credits',
  '/alpha/billing/subscriptions',
]

/** Per-request ceiling. The account surface is a dashboard, not a chat turn. */
export const USAGE_TIMEOUT_MS = 15_000

/** A short cache makes concurrent card/status/tool reads share one upstream set. */
export const DEFAULT_USAGE_CACHE_TTL_MS = 3_000

/**
 * Subscription plan ids as the vendor spells them in `planId`, mapped to the
 * tier names the site uses. Matched by longest prefix so `individual-pro-v1`
 * does not answer as `individual-pro`.
 */
const KNOWN_PLANS = {
  'individual-go': 'Go',
  'individual-goat': 'GOAT',
  'individual-pro-v1': 'Pro',
  'individual-pro': 'Pro',
  'individual-provider': 'Provider',
  'individual-max': 'Max',
  'individual-ultra': 'Ultra',
  'teams-pro': 'Teams Pro',
}

const PLAN_PREFIXES = Object.keys(KNOWN_PLANS).sort((left, right) => right.length - left.length)

/** The display name for one raw `planId`, falling back to the id itself. */
export function planNameOf(planId) {
  const normalized = String(planId ?? '').toLowerCase().replace(/_/g, '-')
  if (normalized === '') return ''
  const prefix = PLAN_PREFIXES.find((candidate) => normalized.startsWith(candidate))
  return prefix === undefined ? planId : KNOWN_PLANS[prefix]
}

const DECIMAL_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * A finite number, or undefined. JSON strings that are decimal numerals are
 * accepted because the service occasionally quotes its counts; everything
 * else — empty strings, hex, booleans, arrays, objects, NaN/Infinity — is not
 * a value this surface can trust.
 */
function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '' || !DECIMAL_NUMBER.test(text)) return undefined
    const parsed = Number(text)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

/**
 * A JSON number and only a JSON number. The dollar table is generated data
 * whose fields are always numbers; unlike the usage surface there is no
 * quoted-number convention to honour, and `Number(null)`/`Number('')`/`Number([])`
 * would turn an absent value into a confident zero.
 */
function strictFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A finite, non-negative number, or undefined. Zero remains a real value. */
function nonNegative(value) {
  const number = finiteNumber(value)
  return number !== undefined && number >= 0 ? number : undefined
}

/** A string, or the empty string. */
function str(value) {
  return typeof value === 'string' ? value : ''
}

/** A record, or undefined for anything that is not a plain object. */
function rec(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

/** Copy a value only when it is defined, so missing fields stay absent. */
function omitUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))
}

/**
 * An epoch timestamp the API states as milliseconds, normalized to
 * milliseconds. The window `resetAt` fields are milliseconds (verified against
 * the live service); seconds are accepted too, because reading one unit as the
 * other renders a countdown of twenty million days rather than failing.
 * `0`/missing is the service's "no window is running" sentinel and stays
 * undefined; it is not a 1970 timestamp.
 */
function epochMs(value) {
  const number = finiteNumber(value)
  if (number === undefined || number <= 0) return undefined
  const ms = number > 1e11 ? number : number * 1000
  return Math.abs(ms) <= 8.64e15 ? ms : undefined
}

/** A date the API states as an ISO string or an epoch, as an ISO string. */
function isoOf(value) {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '') return undefined
    const parsed = Date.parse(text)
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString()
  }
  const ms = epochMs(value)
  return ms === undefined ? undefined : new Date(ms).toISOString()
}

/**
 * A rate the API states as a percentage (0–100), as a fraction (0–1). The
 * live `successRate` is a percentage. Valid completed/total counts are the
 * strongest reading; otherwise keep the endpoint's percentage unit even when
 * its value is <=1. A 0/0 period has no rate and stays unavailable.
 */
function rate(value, total, completed) {
  if (total !== undefined && completed !== undefined) {
    if (total === 0) return undefined
    if (completed >= 0 && completed <= total) return completed / total
  }
  const percentage = nonNegative(value)
  if (percentage === undefined) return undefined
  return Math.min(percentage / 100, 1)
}

/** Request headers shared by every account call. */
export function usageHeaders(key, version = COMMAND_CODE_CLI_VERSION) {
  const cliVersion = typeof version === 'string' && version.trim() !== '' ? version.trim() : COMMAND_CODE_CLI_VERSION
  return {
    authorization: `Bearer ${key}`,
    accept: 'application/json',
    'x-command-code-version': cliVersion,
    'x-cli-environment': 'production',
  }
}

/** Combine the caller's cancellation with the per-request ceiling. */
function requestSignal(signal) {
  const timeout = AbortSignal.timeout(USAGE_TIMEOUT_MS)
  if (signal === undefined) return { signal: timeout, release: () => {} }
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([signal, timeout]), release: () => {} }
  }
  // Early Node 20 releases have timeout(), but no any(). Both cancellation
  // and the deadline must survive on the runtime declared in package.json.
  const controller = new AbortController()
  const release = () => {
    signal.removeEventListener('abort', abortCaller)
    timeout.removeEventListener('abort', abortTimeout)
  }
  const abortCaller = () => { controller.abort(signal.reason); release() }
  const abortTimeout = () => { controller.abort(timeout.reason); release() }
  if (signal.aborted) abortCaller()
  else if (timeout.aborted) abortTimeout()
  else {
    signal.addEventListener('abort', abortCaller, { once: true })
    timeout.addEventListener('abort', abortTimeout, { once: true })
  }
  return { signal: controller.signal, release }
}

/** The fields that make a 200 body recognizable as the endpoint it claims. */
function knownFieldsFor(path) {
  if (path.startsWith('/alpha/whoami')) return ['user', 'org']
  if (path.startsWith('/alpha/usage/summary')) {
    return ['totalCount', 'completedCount', 'failedCount', 'totalCost', 'totalTokens',
      'totalTokensIn', 'totalTokensOut', 'totalCredits', 'totalMonthlyCredits', 'totalPurchasedCredits',
      'totalFreeCredits', 'successRate']
  }
  if (path.startsWith('/alpha/billing/credits')) return ['credits', 'windowLimits']
  return ['data']
}

/**
 * How many leading bytes of a failed account response may be inspected to tell
 * quota exhaustion from an ordinary rate limit. Only the resulting boolean is
 * kept: neither the body, the message nor any code text is stored, logged or
 * copied into `failures`.
 */
const QUOTA_BODY_LIMIT_BYTES = 4096
const QUOTA_CODE_TOKEN = /(?:^|[^a-z0-9_])(?:account[_-]?quota|insufficient[_-]?quota|quota[_-]?(?:exhausted|exceeded|limit)|billing[_-]?(?:hard[_-]?)?limit(?:[_-]?reached)?)(?=$|[^a-z0-9_])/i
const QUOTA_BODY_KEYS = ['code', 'type', 'message']

/**
 * Whether an error envelope (parsed payload or a short raw slice) states quota
 * exhaustion. Only known error fields are inspected; account metadata and
 * arbitrary future fields are never interpreted. The input is not retained.
 */
export function quotaSignalInPayload(payload) {
  try {
    if (typeof payload === 'string') return isQuotaWording(payload) || QUOTA_CODE_TOKEN.test(payload)
    if (payload === null || typeof payload !== 'object') return false
    const queue = [{ value: payload, depth: 0 }]
    const seen = new Set()
    let visited = 0
    while (queue.length > 0 && visited < 64) {
      const { value, depth } = queue.shift()
      if (value === null || typeof value !== 'object' || seen.has(value)) continue
      seen.add(value)
      visited += 1
      if (Array.isArray(value)) {
        if (depth < 3) for (const item of value.slice(0, 16)) queue.push({ value: item, depth: depth + 1 })
        continue
      }
      for (const key of QUOTA_BODY_KEYS) {
        const field = value[key]
        if (typeof field === 'string' && (isQuotaCode(field) || isQuotaWording(field))) return true
      }
      if (depth >= 3) continue
      for (const key of ['error', 'errors', 'details', 'detail']) {
        const nested = value[key]
        if (typeof nested === 'string') {
          if (isQuotaWording(nested) || QUOTA_CODE_TOKEN.test(nested)) return true
        } else if (nested !== null && typeof nested === 'object') {
          queue.push({ value: nested, depth: depth + 1 })
        }
      }
    }
    return false
  } catch {
    return false
  }
}

/**
 * Read at most a few KiB of one failed response into memory, classify it as a
 * boolean and drop the text. The production fetch path always takes the
 * bounded stream branch; response-like test doubles may expose only json().
 */
async function quotaSignalFromResponse(response, signal) {
  try {
    const body = response?.body
    if (body !== null && typeof body === 'object' && typeof body.getReader === 'function') {
      const reader = body.getReader()
      const decoder = new TextDecoder()
      let text = ''
      let bytes = 0
      let truncated = false
      try {
        while (bytes < QUOTA_BODY_LIMIT_BYTES) {
          const { done, value } = await abortable(reader.read(), signal)
          if (done) break
          if (!(value instanceof Uint8Array)) { truncated = true; break }
          const remaining = QUOTA_BODY_LIMIT_BYTES - bytes
          if (value.byteLength > remaining) {
            text += decoder.decode(value.subarray(0, remaining), { stream: true })
            bytes = QUOTA_BODY_LIMIT_BYTES
            truncated = true
            break
          }
          bytes += value.byteLength
          text += decoder.decode(value, { stream: true })
        }
        text += decoder.decode()
      } finally {
        try { await reader.cancel() } catch { /* the body may already be closed */ }
        try { reader.releaseLock?.() } catch { /* nothing left to release */ }
      }
      if (text === '') return false
      if (!truncated) {
        try {
          return quotaSignalInPayload(JSON.parse(text))
        } catch { /* not JSON: scan only the bounded error text */ }
      }
      return quotaSignalInPayload(text)
    }
    if (typeof response?.text === 'function') {
      const text = await abortable(response.text(), signal)
      return quotaSignalInPayload(String(text).slice(0, QUOTA_BODY_LIMIT_BYTES))
    }
    if (typeof response?.json === 'function') {
      return quotaSignalInPayload(await abortable(response.json(), signal))
    }
    return false
  } catch {
    // Classifying a failure must never replace the HTTP status with a parse or
    // transport error: unknown means "no quota signal observed".
    return false
  }
}

/**
 * GET one account path, returning either its body or a recorded failure.
 * It never throws for a remote failure; the aggregate report owns the policy
 * about what a failure means. A 429 is additionally inspected for a quota
 * signal, of which only the boolean `quota` is kept (never the body text).
 */
async function getJson(base, path, key, signal, version) {
  const operation = requestSignal(signal)
  try {
    signal?.throwIfAborted()
    const response = await abortable(fetch(`${base}${path}`, {
      headers: usageHeaders(key, version), signal: operation.signal, redirect: 'manual',
    }), operation.signal)
    if (!response.ok) {
      const quota = response.status === 429 ? await quotaSignalFromResponse(response, operation.signal) : false
      return {
        path,
        status: response.status,
        failure: `${path}: HTTP ${response.status}`,
        ...quota ? { quota: true } : {},
      }
    }
    let payload
    try {
      payload = await abortable(response.json(), operation.signal)
    } catch (error) {
      return { path, status: response.status, failure: `${path}: ${error instanceof Error ? error.message : String(error)}` }
    }
    const body = rec(payload)
    // A 200 whose body is not the object this endpoint promises is a failure
    // with a cause, not a success with nothing in it: a gateway or proxy that
    // answers 200 with an error shape must not look like an empty account.
    const knownFields = knownFieldsFor(path)
    if (body === undefined || body.error !== undefined || !knownFields.some((field) => Object.hasOwn(body, field))) {
      return { path, status: response.status, failure: `${path}: unexpected body` }
    }
    return { path, status: response.status, body }
  } catch (error) {
    return { path, failure: `${path}: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    operation.release()
  }
}

/**
 * One rolling window, normalized. Missing numbers stay absent; no window is
 * invented from a lone `cap` or `resetAt`. `usedKnown`/`capKnown` let a card
 * distinguish "the service said zero" from "the service did not say".
 */
function readWindow(source) {
  const window = rec(source)
  if (window === undefined) return undefined
  const used = nonNegative(window.used)
  const cap = nonNegative(window.cap)
  const resetAt = epochMs(window.resetAt)
  const exceeded = window.exceeded === true
  if (used === undefined && cap === undefined && resetAt === undefined && !exceeded) return undefined
  return omitUndefined({
    used,
    cap,
    usedKnown: used !== undefined,
    capKnown: cap !== undefined,
    exceeded,
    resetAt,
    ...cap !== undefined && used !== undefined && cap > 0 ? { remaining: Math.max(cap - used, 0) } : {},
  })
}

/** Normalize `/alpha/usage/summary`, preserving only measured numeric fields. */
function readUsageSummary(source) {
  const usage = rec(source)
  if (usage === undefined) return undefined
  const totalCount = nonNegative(usage.totalCount)
  const completedCount = nonNegative(usage.completedCount)
  const failedCount = nonNegative(usage.failedCount)
  const totalCost = nonNegative(usage.totalCost)
  const totalTokensIn = nonNegative(usage.totalTokensIn)
  const totalTokensOut = nonNegative(usage.totalTokensOut)
  let totalTokens = nonNegative(usage.totalTokens)
  if (totalTokens === undefined && totalTokensIn !== undefined && totalTokensOut !== undefined) {
    totalTokens = totalTokensIn + totalTokensOut
  }
  const totalCredits = nonNegative(usage.totalCredits)
  const totalMonthlyCredits = nonNegative(usage.totalMonthlyCredits)
  const totalPurchasedCredits = nonNegative(usage.totalPurchasedCredits)
  const totalFreeCredits = nonNegative(usage.totalFreeCredits)
  let monthlyCreditsUsed = totalMonthlyCredits
  let monthlyCreditsUsedSource = totalMonthlyCredits === undefined ? undefined : 'summary'
  if (monthlyCreditsUsed === undefined
    && totalCredits !== undefined && totalPurchasedCredits !== undefined && totalFreeCredits !== undefined) {
    // `totalCredits` is all-source spend. Only subtract when both top-up halves
    // were actually read; otherwise `totalCredits` is not a monthly figure.
    const derived = totalCredits - totalPurchasedCredits - totalFreeCredits
    if (derived >= 0) {
      monthlyCreditsUsed = derived
      monthlyCreditsUsedSource = 'summary-derived'
    }
  }
  const successRate = rate(usage.successRate, totalCount, completedCount)
  return omitUndefined({
    totalCount,
    completedCount,
    failedCount,
    successRate,
    totalCost,
    totalTokensIn,
    totalTokensOut,
    totalTokens,
    totalCredits,
    totalMonthlyCredits: monthlyCreditsUsed,
    monthlyCreditsUsedAggregate: monthlyCreditsUsed,
    monthlyCreditsUsedSource,
    // Legacy cards used summary.totalMonthlyCredits + live remaining as a
    // percentage. That mixes two sampling clocks, so the flag stays false even
    // when the aggregate is present; `report.monthly` is the supported input.
    monthlyCreditsUsedKnown: false,
    totalPurchasedCredits,
    totalFreeCredits,
    periodBasis: str(usage.periodBasis) || 'billing-period',
  })
}

/** Normalize `/alpha/billing/credits` without inventing absent balances. */
function readCredits(source) {
  const body = rec(source)
  const creditsData = rec(body?.credits)
  const limits = rec(body?.windowLimits)
  const fiveHour = readWindow(limits?.fiveHour)
  const weekly = readWindow(limits?.weekly)
  if (creditsData === undefined && fiveHour === undefined && weekly === undefined) return undefined
  const monthlyCredits = nonNegative(creditsData?.monthlyCredits)
  const purchasedCredits = nonNegative(creditsData?.purchasedCredits)
  const freeCredits = nonNegative(creditsData?.freeCredits)
  const balanceKnown = monthlyCredits !== undefined && purchasedCredits !== undefined && freeCredits !== undefined
  return omitUndefined({
    monthlyCredits,
    purchasedCredits,
    freeCredits,
    ...!balanceKnown ? { balanceKnown: false } : { balanceKnown: true },
    ...monthlyCredits === undefined ? { monthlyCreditsKnown: false } : { monthlyCreditsKnown: true },
    fiveHour,
    weekly,
    planId: str(creditsData?.planId) || undefined,
  })
}

/**
 * Resolve the nominal monthly credit cap for one plan. Non-Max plans have one
 * size; Max is sold as 10× and 20× and nothing in the subscription object names
 * the size, so use the rolling caps (45/90 vs 90/180) as the discriminator.
 * When it cannot be known, no percentage is produced.
 */
function monthlyVariantOf(tier, fiveHour, weekly) {
  const variants = planVariants(tier)
  if (variants.length === 0) return { reason: 'unknown-plan' }
  if (variants.length === 1) return { variant: variants[0] }
  const observedFive = nonNegative(fiveHour?.cap)
  const observedWeekly = nonNegative(weekly?.cap)
  const matches = variants.filter((variant) => (
    (observedFive === undefined || variant.fiveHour === observedFive)
    && (observedWeekly === undefined || variant.weekly === observedWeekly)
  ))
  if (matches.length === 1) return { variant: matches[0] }
  return { reason: 'ambiguous-max-variant' }
}

/**
 * The monthly ledger as one coherent observation:
 *
 *   cap       nominal plan credits for the billing period
 *   remaining live `credits.monthlyCredits`
 *   used      cap - remaining, i.e. the same live ledger as the 5h/wk windows
 *   percent   used/cap*100, only when the cap and remaining agree
 *
 * The batched summary is deliberately not an input. A summary that lags by
 * 2–3 minutes (or is still showing the previous period at rollover) cannot
 * make the percentage shrink or jump.
 */
function monthlyLedger({ planId, creditsData, fiveHour, weekly }) {
  const tier = planTierOf(planId)
  const remaining = nonNegative(creditsData?.monthlyCredits)
  const base = omitUndefined({ tier, remaining })
  if (remaining === undefined) return { ...base, known: false, reason: 'credit-balance-unavailable' }
  if (tier === undefined) return { ...base, known: false, reason: 'unknown-plan' }
  const choice = monthlyVariantOf(tier, fiveHour, weekly)
  if (choice.variant === undefined) return { ...base, known: false, reason: choice.reason }
  const variant = choice.variant
  const cap = nonNegative(variant.monthly)
  if (cap === undefined || cap <= 0) return { ...base, known: false, reason: 'invalid-plan-cap' }
  const maxMultiplier = tier === 'max' ? (cap >= 300 ? 20 : 10) : undefined
  const details = omitUndefined({ tier, variant: variant.label, maxMultiplier, cap, capSource: 'plan', remaining })
  const rawUsed = cap - remaining
  // A few hundredths of a credit of jitter are normal when the two endpoints
  // are sampled a moment apart. A balance materially above the nominal cap is
  // a changed allowance, not a negative use; report it as uncertain rather
  // than clamp it into a healthy-looking zero.
  const tolerance = Math.max(0.5, cap * 0.01)
  if (rawUsed < -tolerance) {
    return { ...details, known: false, suspect: true, reason: 'balance-exceeds-plan-cap' }
  }
  const used = Math.max(rawUsed, 0)
  return {
    ...details,
    known: true,
    used,
    usedPercent: Math.min(Math.max((used / cap) * 100, 0), 100),
    usedSource: 'live',
    ...rawUsed < 0 ? { suspect: true } : {},
  }
}

/** Copy only allowlisted top-level fields, so new account metadata cannot leak. */
function pick(source, fields) {
  const object = rec(source)
  if (object === undefined) return undefined
  const output = {}
  for (const field of fields) {
    if (!Object.hasOwn(object, field)) continue
    const value = object[field]
    // A known field whose future shape is an object can itself carry account
    // metadata. Raw is a debug surface, so scalar values are enough.
    if (typeof value === 'string') output[field] = value.slice(0, 200)
    else if (typeof value === 'number' || typeof value === 'boolean' || value === null) output[field] = value
  }
  return Object.keys(output).length > 0 ? output : undefined
}

const RAW_USAGE_FIELDS = ['totalCount', 'completedCount', 'failedCount', 'successRate', 'totalCost',
  'totalTokens', 'totalTokensIn', 'totalTokensOut', 'totalCredits', 'totalMonthlyCredits',
  'totalPurchasedCredits', 'totalFreeCredits', 'periodBasis']
const RAW_CREDIT_FIELDS = ['monthlyCredits', 'purchasedCredits', 'freeCredits', 'planId',
  'creditThreshold', 'belowThreshold']
const RAW_WINDOW_FIELDS = ['used', 'cap', 'exceeded', 'resetAt']

/** A diagnostic-only body without emails, org metadata, invoices or future fields. */
function sanitizedRaw(usageBody, creditsBody) {
  const usage = pick(usageBody, RAW_USAGE_FIELDS)
  const creditData = rec(creditsBody?.credits)
  const limits = rec(creditsBody?.windowLimits)
  const credits = omitUndefined({
    credits: pick(creditData, RAW_CREDIT_FIELDS),
    windowLimits: limits === undefined
      ? undefined
      : omitUndefined({
        limited: typeof limits.limited === 'boolean' || limits.limited === null ? limits.limited : undefined,
        exceeded: typeof limits.exceeded === 'boolean' || limits.exceeded === null ? limits.exceeded : undefined,
        fiveHour: pick(limits.fiveHour, RAW_WINDOW_FIELDS),
        weekly: pick(limits.weekly, RAW_WINDOW_FIELDS),
      }),
  })
  return omitUndefined({ usage, ...(Object.keys(credits).length > 0 ? { credits } : {}) })
}

/**
 * Read the whole account surface.
 *
 * whoami is first because an organization account needs its `orgId` for the
 * scoped subscription call. The other reads then run in parallel: the 60s
 * caller budget no longer has to cover four sequential 15s ceilings, and the
 * personal subscription is fetched at the same time as the organization one.
 *
 * @param key - the account's API key.
 * @param base - API root (`https://api.commandcode.ai`), not the chat base.
 * @param signal - optional cancellation.
 * @param options - `{ cliVersion }`; exported so a newer CLI contract can be
 *   adopted without editing this module.
 * @returns the report; `failures` is always present, and `blocked` names a
 *   cause only when every standard endpoint failed the same way.
 */
export async function fetchUsageReport(key, base, signal, options = {}) {
  const root = String(base ?? '').replace(/\/+$/, '')
  const cliVersion = typeof options?.cliVersion === 'string' && options.cliVersion.trim() !== ''
    ? options.cliVersion.trim()
    : COMMAND_CODE_CLI_VERSION
  const failures = []
  const statuses = []
  const failedResults = []
  const report = { failures }

  const whoamiResult = await getJson(root, '/alpha/whoami', key, signal, cliVersion)
  const user = rec(whoamiResult.body?.user)
  const org = rec(whoamiResult.body?.org)
  const orgId = org !== undefined && str(org.id) !== '' ? str(org.id) : undefined
  if (user !== undefined) {
    report.account = omitUndefined({
      id: str(user.id) || undefined,
      name: str(user.name) || undefined,
      userName: str(user.userName) || undefined,
      orgId,
    })
  }

  const subscriptionPath = orgId === undefined
    ? '/alpha/billing/subscriptions'
    : `/alpha/billing/subscriptions?orgId=${encodeURIComponent(orgId)}`
  const reads = await Promise.all([
    getJson(root, '/alpha/usage/summary', key, signal, cliVersion),
    getJson(root, '/alpha/billing/credits', key, signal, cliVersion),
    getJson(root, subscriptionPath, key, signal, cliVersion),
    ...orgId === undefined ? [] : [getJson(root, '/alpha/billing/subscriptions', key, signal, cliVersion)],
  ])
  const [usageResult, creditsResult, subscriptionResult, personalResult] = reads
  // Report failures in the endpoint order the module documents, regardless of
  // which parallel request happened to reject first.
  for (const result of [whoamiResult, usageResult, creditsResult, subscriptionResult]) {
    if (result.failure !== undefined) {
      failures.push(result.failure)
      statuses.push(result.status)
      failedResults.push(result)
    }
  }

  const warnings = []
  const usage = readUsageSummary(usageResult.body)
  if (usage !== undefined) report.usage = usage
  const credits = readCredits(creditsResult.body)
  if (credits !== undefined) report.credits = credits

  const subscriptionData = rec(subscriptionResult.body?.data)
  const creditsData = rec(creditsResult.body?.credits)
  const organizationPresent = orgId !== undefined
  const organizationPlanId = organizationPresent ? str(subscriptionData?.planId) : ''
  const personalData = organizationPresent ? rec(personalResult?.body?.data) : subscriptionData
  const personalPlanId = str(personalData?.planId)
  if (organizationPresent && personalResult?.failure !== undefined) {
    warnings.push('personal-subscription-unavailable')
  }

  let planId = ''
  let source = ''
  let activePlanKnown = false
  if (organizationPresent) {
    // The organization's subscription is the one in force. If it could not be
    // read, the personal plan or credits.planId must not be presented as the
    // active plan — that is exactly how a GOAT personal plan became "Pro
    // personal" in an earlier shape.
    if (organizationPlanId !== '') {
      planId = organizationPlanId
      source = 'organization'
      activePlanKnown = true
    } else {
      source = 'organization'
      warnings.push('organization-subscription-unavailable')
    }
  } else if (subscriptionData !== undefined && str(subscriptionData.planId) !== '') {
    planId = str(subscriptionData.planId)
    source = 'personal'
    activePlanKnown = true
  } else if (str(creditsData?.planId) !== '') {
    // A readable credits.planId is useful context, but the subscription
    // endpoint did not confirm it. Keep the source explicit.
    planId = str(creditsData.planId)
    source = 'credits'
    if (subscriptionResult.failure !== undefined) warnings.push('subscription-status-unavailable')
  }

  const tier = planTierOf(planId)
  const planKnown = planId !== ''
  if (planKnown) {
    const currentPeriodEnd = isoOf(subscriptionData?.currentPeriodEnd)
    const currentPeriodStart = isoOf(subscriptionData?.currentPeriodStart)
    report.plan = omitUndefined({
      planId,
      name: planNameOf(planId) || planId,
      status: activePlanKnown ? str(subscriptionData?.status) : undefined,
      currentPeriodStart,
      currentPeriodEnd,
      source,
      tier,
      tierKnown: tier !== undefined,
      activePlanKnown,
    })
  }
  if (organizationPresent || planKnown) {
    report.subscription = omitUndefined({
      plan: tier ?? '',
      title: planKnown ? (planNameOf(planId) || planId) : '',
      planId,
      status: activePlanKnown ? str(subscriptionData?.status) : undefined,
      source,
      personalPlanId,
      organizationPlanId,
      activePlanKnown,
      tierKnown: tier !== undefined,
      ...organizationPresent && organizationPlanId === '' ? { organizationSubscriptionUnavailable: true } : {},
    })
  }

  const fiveHour = credits?.fiveHour
  const weekly = credits?.weekly
  if (creditsData !== undefined || planKnown) {
    report.monthly = monthlyLedger({ planId, creditsData, fiveHour, weekly })
  }

  // The untouched bodies are not copied verbatim. Only allowlisted diagnostic
  // fields survive, so a future org, invoice or identity field cannot reach
  // the model tool or the raw-response disclosure by accident.
  const raw = sanitizedRaw(usageResult.body, creditsResult.body)
  if (Object.keys(raw).length > 0) report.raw = raw
  if (warnings.length > 0) report.warnings = warnings
  report.fetchedAt = new Date().toISOString()

  if (failures.length === USAGE_PATHS.length) {
    const codes = statuses.filter((status) => typeof status === 'number')
    if (codes.length === USAGE_PATHS.length && codes.every((status) => status === 401 || status === 403)) {
      report.blocked = 'invalid-key'
    } else if (codes.length === USAGE_PATHS.length && codes.every((status) => status >= 500)) {
      report.blocked = 'service-unavailable'
    } else if (codes.length === USAGE_PATHS.length && codes.every((status) => status === 429)) {
      // Only when every failed endpoint's bounded error signal says quota is
      // the cause named; an empty/plain 429 stays an ordinary rate limit and a
      // mix of signals is not promoted into a cause.
      report.blocked = failedResults.every((result) => result.quota === true) ? 'quota-exhausted' : 'rate-limited'
    } else if (codes.length === USAGE_PATHS.length && codes.every((status) => status === 402)) {
      report.blocked = 'quota-exhausted'
    } else if (codes.length === 0) {
      report.blocked = 'network'
    }
  }
  return report
}

/**
 * Percentage of a rolling window consumed, clamped to 0–100. A window without
 * both a positive cap and a measured used value has an unknown percentage, not
 * 0%.
 */
export function windowPercent(window) {
  const used = nonNegative(window?.used)
  const cap = nonNegative(window?.cap)
  if (used === undefined || cap === undefined || cap <= 0) return undefined
  return Math.min(Math.max(Math.round((used / cap) * 100), 0), 100)
}

/** Seconds → a short "3h 12m" / "12m" / "45s" duration. */
export function formatDuration(seconds) {
  const total = Math.max(Math.round(Number(seconds) || 0), 0)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** Significant digits for a small amount, never rounded away into a zero. */
function formatSmall(value) {
  const absolute = Math.abs(value)
  if (absolute >= 0.01) return value.toFixed(2)
  if (absolute >= 0.001) return value.toFixed(3)
  if (absolute >= 0.0001) return value.toFixed(4)
  return value.toExponential(1)
}

/**
 * A dollar figure at the precision its magnitude deserves.
 *
 * Only the figures that are genuinely money take this: the period's dollar
 * cost (`totalCost`). The caps and balances are *credits* — `fiveHour.cap = 14`
 * is fourteen credits, not fourteen dollars, and `monthlyCredits` plus the
 * weekly `used` sums to exactly 70 while the same period's `totalCost` is a
 * couple of dollars — so they take {@link formatCredits} instead. Whole
 * dollars stay whole, fractions keep enough places to stay visible, and a
 * negative value puts its sign before the currency mark.
 */
export function formatDollars(value) {
  const number = finiteNumber(value)
  if (number === undefined) return '$0'
  if (Number.isInteger(number)) return number < 0 ? `-$${Math.abs(number)}` : `$${number}`
  const sign = number < 0 ? '-' : ''
  return `${sign}$${formatSmall(Math.abs(number))}`
}

/**
 * A credit figure at the same precision, without the currency mark. The unit
 * word is added by {@link creditAmount}.
 */
export function formatCredits(value) {
  const number = finiteNumber(value)
  if (number === undefined) return '0'
  if (Number.isInteger(number)) return String(number)
  const sign = number < 0 ? '-' : ''
  return `${sign}${formatSmall(Math.abs(number))}`
}

/**
 * The period cost line's figure. Four decimal places is the precision the
 * service reports down to $0.0001; below that, a fixed four-place format rounds
 * a real (non-zero) cost to `$0.0000`, which reads as "spent nothing". Those
 * values fall back to significant-digit exponential notation, the same shape
 * the credit/dollar helpers use below a ten-thousandth.
 */
function formatCost(value) {
  if (value === 0 || Math.abs(value) >= 0.0001) return `$${value.toFixed(4)}`
  const sign = value < 0 ? '-' : ''
  return `${sign}$${formatSmall(Math.abs(value))}`
}

/**
 * One credit amount with its unit — "14 credits", "0.004 credits" — so a line
 * never states a bare number whose unit the reader has to guess. `credit` for
 * exactly one.
 */
function creditAmount(value) {
  const number = finiteNumber(value)
  return `${formatCredits(number)} ${number === 1 ? 'credit' : 'credits'}`
}

/**
 * An instant as local wall-clock time with its UTC offset — "2026-09-29
 * 17:43:50 +08:00".
 */
export function localStamp(ms) {
  const date = new Date(Number(ms))
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const abs = Math.abs(offset)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} `
    + `${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/**
 * One line per credit field the account actually reports, every figure stated
 * in credits. Known zero is stated explicitly; unknown is not turned into a
 * number. Windows with only one half known say exactly that.
 */
export function creditLines(credits) {
  if (rec(credits) === undefined) return []
  const lines = []
  const buckets = [
    ['monthlyCredits', 'monthly'],
    ['purchasedCredits', 'purchased'],
    ['freeCredits', 'free'],
  ]
  const known = buckets.filter(([key]) => finiteNumber(credits[key]) !== undefined)
  const missing = buckets.filter(([key]) => finiteNumber(credits[key]) === undefined)
  if (known.length === 0) {
    lines.push('balance: unavailable')
  } else {
    const figures = known.map(([key, label]) => `${creditAmount(credits[key])} ${label}`).join(', ')
    lines.push(credits.balanceKnown === false || missing.length > 0
      ? `balance: ${figures} (unavailable: ${missing.map(([, label]) => label).join(', ')})`
      : `balance: ${figures}`)
  }
  for (const [label, window] of [['5h window', credits.fiveHour], ['weekly window', credits.weekly]]) {
    const record = rec(window)
    if (record === undefined) continue
    const used = nonNegative(record.used)
    const cap = nonNegative(record.cap)
    const parts = []
    if (used !== undefined && cap !== undefined && cap > 0) {
      parts.push(`${creditAmount(used)} used of ${creditAmount(cap)}`)
    } else if (used !== undefined) {
      parts.push(`${creditAmount(used)} used, no cap stated`)
    } else if (cap !== undefined && cap > 0) {
      parts.push(`cap ${creditAmount(cap)}, usage unavailable`)
    } else {
      parts.push('usage unavailable')
    }
    if (record.exceeded === true) parts.push('exceeded')
    if (record.resetAt !== undefined) {
      const remaining = Math.max(Math.round((record.resetAt - Date.now()) / 1000), 0)
      parts.push(`resets in ${formatDuration(remaining)} (${localStamp(record.resetAt)})`)
    }
    lines.push(`${label}: ${parts.join(', ')}`)
  }
  return lines
}

/**
 * The plain-text summary the `commandcode_usage` tool returns and the settings
 * card mirrors. Written for a model to read: labelled, one fact per line, and
 * explicit about what could not be read.
 */
export function describeUsage(report) {
  const lines = []
  const account = rec(report?.account)
  if (account !== undefined) {
    const who = str(account.userName) || str(account.name) || str(account.id)
    if (who !== '') lines.push(`account: ${who}`)
  }
  const plan = rec(report?.plan)
  if (plan !== undefined) {
    const name = str(plan.name)
    if (name !== '') {
      const status = str(plan.status) === '' ? '' : ` (${plan.status})`
      lines.push(`plan: ${name}${status}`)
    }
  }
  const usage = rec(report?.usage)
  if (usage !== undefined) {
    const totalCount = nonNegative(usage.totalCount)
    const completedCount = nonNegative(usage.completedCount)
    const failedCount = nonNegative(usage.failedCount)
    const successRate = finiteNumber(usage.successRate)
    const requests = []
    if (totalCount !== undefined) requests.push(`${totalCount} in this period`)
    if (completedCount !== undefined) requests.push(`${completedCount} completed`)
    if (failedCount !== undefined && failedCount > 0) requests.push(`${failedCount} failed`)
    if (successRate !== undefined) requests.push(`success rate ${Math.round(successRate * 100)}%`)
    lines.push(requests.length > 0 ? `requests: ${requests.join(', ')}` : 'requests: unavailable')

    const basis = str(usage.periodBasis) || 'period'
    const totalCost = finiteNumber(usage.totalCost)
    lines.push(totalCost === undefined ? `cost: unavailable over the ${basis}` : `cost: ${formatCost(totalCost)} over the ${basis}`)

    const totalTokens = finiteNumber(usage.totalTokens)
    const tokensIn = finiteNumber(usage.totalTokensIn)
    const tokensOut = finiteNumber(usage.totalTokensOut)
    if (totalTokens !== undefined) {
      let split = ''
      if (tokensIn !== undefined && tokensOut !== undefined) split = ` (${tokensIn} input, ${tokensOut} output)`
      else if (tokensIn !== undefined) split = ` (${tokensIn} input)`
      else if (tokensOut !== undefined) split = ` (${tokensOut} output)`
      lines.push(`tokens: ${totalTokens} total${split}`)
    } else if (tokensIn !== undefined && tokensOut !== undefined) {
      lines.push(`tokens: ${tokensIn + tokensOut} total (${tokensIn} input, ${tokensOut} output)`)
    } else {
      lines.push('tokens: unavailable')
    }
  }
  lines.push(...creditLines(report?.credits))
  if (Array.isArray(report?.warnings) && report.warnings.length > 0) {
    lines.push(`warnings: ${report.warnings.join('; ')}`)
  }
  const dollar = rec(report?.dollar)
  if (dollar !== undefined) {
    const min = strictFinite(dollar.min)
    const max = strictFinite(dollar.max)
    const pool = strictFinite(dollar.pool)
    // `Number(null)` is 0 and `Number.isFinite(0)` is true; a null floor used
    // to print "$0–$100" as if the vendor had published a free tier. Only a
    // complete, ordered, positive-pool table is a figure to quote.
    if (min !== undefined && max !== undefined && pool !== undefined
      && min >= 0 && max >= min && pool > 0) {
      lines.push(`monthly credits: ${formatDollars(min)}–${formatDollars(max)} on the official model table, depending on the model (captured ${str(dollar.capturedAt)})`)
    }
  }
  if (report?.blocked !== undefined) {
    lines.push(report.blocked === 'invalid-key'
      ? 'the account endpoints rejected the API key'
      : report.blocked === 'service-unavailable'
        ? 'the account endpoints are failing with server errors'
        : report.blocked === 'rate-limited'
          ? 'the account endpoints are rate-limiting requests'
          : report.blocked === 'quota-exhausted'
            ? 'the account endpoints report exhausted quota or a required payment'
            : 'the account endpoints could not be reached')
  } else if (Array.isArray(report?.failures) && report.failures.length > 0) {
    lines.push(`unavailable: ${report.failures.join('; ')}`)
  }
  return lines.length > 0 ? lines.join('\n') : 'the account reported nothing'
}

/**
 * Coalescing reader for the host service.
 *
 * The host can ask for usage from several triggers at once (card refresh,
 * alert poll, a tool call). Without a single-flight layer, every trigger clears
 * the same cached status and starts another four-endpoint read; the older
 * response is then rejected as "account changed" even though nothing changed.
 *
 * `read(key, base, signal)`:
 * - joins an identical read that is already in flight;
 * - returns a successful report for `ttlMs` without another round trip;
 * - keeps the shared request alive while any joined caller still wants it;
 * - aborts the shared request once every joined caller has gone away.
 *
 * `fresh: true` bypasses the TTL cache but still joins an in-flight request.
 * The caller still owns account-generation/config checks; this layer only
 * removes duplicate network work.
 */
export function createUsageReportReader({ ttlMs = DEFAULT_USAGE_CACHE_TTL_MS, report = fetchUsageReport, now = Date.now } = {}) {
  const cache = new Map()
  const active = new Map()
  const ttl = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : DEFAULT_USAGE_CACHE_TTL_MS
  const identityOf = (base, key) => createHash('sha256').update(`${base}\0${key}`).digest('hex')
  // Bumped by `clear()`. An in-flight read started under an older generation
  // still resolves for the callers already waiting on it, but it is detached
  // from the active map and can never write its (possibly stale) answer back
  // into the fresh cache.
  let generation = 0

  const subscribe = (entry, signal) => {
    entry.subscribers += 1
    let released = false
    const release = () => {
      if (released) return
      released = true
      entry.subscribers -= 1
      signal?.removeEventListener('abort', release)
      if (entry.subscribers === 0 && !entry.settled) {
        if (active.get(entry.id) === entry) active.delete(entry.id)
        // The last caller is gone. `fetchUsageReport` turns cancellation into
        // a failure *report* instead of rejecting, so mark the entry now and
        // let the `.then` below refuse to cache it: a cancelled read must
        // never heat the TTL cache for the next caller.
        entry.cancelled = true
        entry.controller.abort(new DOMException('usage read cancelled', 'AbortError'))
      }
    }
    signal?.addEventListener('abort', release, { once: true })
    return abortable(entry.promise, signal).finally(release)
  }

  const read = async (key, base, signal, { fresh = false } = {}) => {
    // An already-cancelled caller must not start (or join) an upstream read.
    // `abortable` would reject only after `report()` was invoked below, which
    // used to issue a four-endpoint fan-out for a dead request.
    if (signal?.aborted) throw signal.reason ?? new DOMException('usage read cancelled', 'AbortError')
    const root = String(base ?? '').replace(/\/+$/, '')
    const id = identityOf(root, key)
    if (!fresh) {
      const hit = cache.get(id)
      if (hit !== undefined && now() - hit.at < ttl) return hit.value
    }
    const running = active.get(id)
    if (running !== undefined) return subscribe(running, signal)

    const entry = { id, subscribers: 0, settled: false, cancelled: false, generation, controller: new AbortController() }
    const promise = Promise.resolve()
      .then(() => report(key, root, entry.controller.signal))
      .then((value) => {
        entry.settled = true
        // Only an entry nobody cancelled, from the current cache generation,
        // may populate the TTL cache. The report can resolve after an abort
        // because it records failures rather than throwing.
        if (!entry.cancelled && entry.generation === generation) {
          cache.set(id, { value, at: now() })
        }
        return value
      })
      .finally(() => {
        entry.settled = true
        if (active.get(id) === entry) active.delete(id)
      })
    // The first subscriber below attaches a rejection handler to `promise`;
    // this no-op just prevents an unhandled-rejection window if that subscriber
    // aborts in the same tick.
    promise.catch(() => {})
    entry.promise = promise
    active.set(id, entry)
    return subscribe(entry, signal)
  }

  return {
    read,
    clear() {
      generation += 1
      cache.clear()
      // Detach in-flight entries so the next read starts a fresh request.
      // They are deliberately not aborted: callers still waiting on them (the
      // account-change path does so on purpose) get their answer, the answer is
      // just never cached, and a new generation starts clean.
      active.clear()
    },
  }
}
