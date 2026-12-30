/**
 * Command Code model economics, derived only from the official catalog.
 *
 * Two related but different figures live here:
 *
 *  - burn rate / quota multiplier: a normalised estimate of how much of the
 *    monthly allowance one typical turn consumes. Like the reference provider,
 *    it uses a fixed synthetic turn (1K input, 44K cache read, 450 output) so
 *    models can be sorted independently of a particular conversation. 1.00×
 *    means 50,000 such turns consume the model's monthly dollar allowance.
 *  - estimated USD cost of real usage: provider-reported token buckets priced
 *    at this model's per-million rates, optional long-context tier and optional
 *    time-of-day rates. It is an estimate, never vendor-billed actual cost.
 *
 * Missing or malformed prices are never replaced with zero/guessed values.
 */

export const TYPICAL_TURN = Object.freeze({ inputTokens: 1_000, cacheReadTokens: 44_000, outputTokens: 450 })
export const REFERENCE_MONTHLY_SHARE = 1 / 50_000

const finite = (value) => typeof value === 'number' && Number.isFinite(value)
const nonNegative = (value) => finite(value) && value >= 0
const DAY = 24 * 60 * 60 * 1000
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
/** Same strict freshness window as the repository's dollar snapshot check. */
export const PRICING_SNAPSHOT_MAX_AGE_DAYS = 14
/** Minimum spacing between background refresh attempts for a stale snapshot. */
export const PRICING_REFRESH_COOLDOWN_MS = 6 * 60 * 60 * 1000

function rates(raw, fallback) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const input = raw.input ?? raw.inputCost ?? fallback?.input
  const output = raw.output ?? raw.outputCost ?? fallback?.output
  if (!nonNegative(input) || !nonNegative(output)) return undefined
  const cacheRead = raw.cacheRead ?? raw.cacheReadCost ?? fallback?.cacheRead ?? input
  const cacheWrite = raw.cacheWrite ?? raw.cacheWriteCost ?? fallback?.cacheWrite ?? input
  if (!nonNegative(cacheRead) || !nonNegative(cacheWrite)) return undefined
  return { input, output, cacheRead, cacheWrite }
}

function tokenCount(text) {
  const match = /(\d+(?:\.\d+)?)\s*([KkMm])?/.exec(String(text ?? ''))
  if (!match) return undefined
  const base = Number(match[1])
  const scale = match[2]?.toLowerCase() === 'm' ? 1024 * 1024 : match[2]?.toLowerCase() === 'k' ? 1024 : 1
  const value = base * scale
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/**
 * Parse a catalog tier into a numeric prompt threshold. The official page
 * writes strings such as `≤ 256K` and `> 512K`; both forms are accepted.
 */
function tierSnapshot(raw, fallback) {
  const r = rates(raw?.rates ?? raw?.listRates, fallback)
  if (!r) return undefined
  const context = String(raw?.context ?? raw?.label ?? '')
  const threshold = tokenCount(context)
  const comparison = /^\s*≤|<=|\bup to\b/i.test(context) ? 'lte' : /^\s*>|≥|>=|over|above/i.test(context) ? 'gt' : threshold === undefined ? 'any' : 'lte'
  return { ...r, ...threshold === undefined ? {} : { threshold }, comparison }
}

function normalizeWeekdays(text) {
  const names = {
    sun: 'sun', sunday: 'sun', mon: 'mon', monday: 'mon', tue: 'tue', tues: 'tue', tuesday: 'tue',
    wed: 'wed', wednesday: 'wed', thu: 'thu', thur: 'thu', thurs: 'thu', thursday: 'thu',
    fri: 'fri', friday: 'fri', sat: 'sat', saturday: 'sat',
  }
  const weekday = (token) => names[token.trim().toLowerCase()]
  const days = new Set()
  const value = text.trim().toLowerCase()
  if (value === 'daily' || value === 'every day') return new Set([0, 1, 2, 3, 4, 5, 6])
  for (const part of value.split(',')) {
    // Each comma-separated part must be a weekday (or weekday range) only.
    // Trailing qualifiers such as "except holidays" make the rule unknown
    // instead of silently widening the schedule to apply on those days too.
    const range = part.trim().replace(/[–—]/g, '-').split('-').map(weekday)
    if (range.length === 1) {
      const index = range[0] === undefined ? -1 : DAY_NAMES.indexOf(range[0])
      if (index < 0) return undefined
      days.add(index)
    } else if (range.length === 2) {
      const start = range[0] === undefined ? -1 : DAY_NAMES.indexOf(range[0])
      const end = range[1] === undefined ? -1 : DAY_NAMES.indexOf(range[1])
      if (start < 0 || end < 0) return undefined
      for (let d = start; ; d = (d + 1) % 7) { days.add(d); if (d === end) break }
    } else return undefined
  }
  return days.size > 0 ? days : undefined
}

/**
 * Parse the published peak windows, e.g. `01–04 & 06–10 UTC, Mon–Fri`.
 * Only the explicitly documented form is accepted; anything else remains
 * "peak schedule unknown" rather than guessing when the discount applies.
 */
function parsePeakSchedule(windows) {
  const match = /^(.+?)\s+UTC,\s*(.+)$/i.exec(String(windows ?? '').trim())
  if (!match) return undefined
  const intervals = []
  for (const piece of match[1].split('&')) {
    const range = /^(\d{1,2})\s*[–—:-]\s*(\d{1,2})$/.exec(piece.trim())
    if (!range) return undefined
    const start = Number(range[1]), end = Number(range[2])
    if (start > 23 || end > 24 || start >= end) return undefined
    intervals.push([start, end])
  }
  const days = normalizeWeekdays(match[2])
  if (!days || intervals.length === 0) return undefined
  const schedule = { intervals, days }
  // Persisted profile state contains pricing snapshots, and JSON turns a Set
  // into an empty object. Serialize days as an array; older snapshots whose
  // schedule is already `{ days: {} }` are re-parsed from `peak.windows`.
  Object.defineProperty(schedule, 'toJSON', {
    enumerable: false,
    value: () => ({ intervals: intervals.map((interval) => [...interval]), days: [...days] }),
  })
  return schedule
}

function scheduleDays(schedule) {
  const days = schedule?.days
  if (days instanceof Set) return days
  if (Array.isArray(days)) return new Set(days)
  return undefined
}

function peakActive(schedule, at) {
  if (!schedule || !finite(at)) return false
  const date = new Date(at)
  const days = scheduleDays(schedule)
  if (!days || !days.has(date.getUTCDay())) return false
  const hour = date.getUTCHours()
  return schedule.intervals.some(([start, end]) => hour >= start && hour < end)
}

/** First future UTC hour boundary where the schedule flips between peak and off-peak. */
function nextPeakChange(schedule, at) {
  if (!schedule || !finite(at)) return undefined
  const current = peakActive(schedule, at)
  const hourStart = Math.floor(at / 3_600_000) * 3_600_000
  for (let hour = 1; hour <= 8 * 24; hour += 1) {
    const next = hourStart + hour * 3_600_000
    if (peakActive(schedule, next) !== current) return next
  }
  return undefined
}

const ABSOLUTE_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/

/**
 * Parse only an explicit machine-readable instant: a positive epoch-ms number
 * or an ISO-8601 date-time with an explicit UTC offset. Date-only strings and
 * free-text terms are rejected because their instant is ambiguous or absent.
 */
function absoluteTimestamp(value) {
  if (finite(value)) return value > 0 && value <= 8.64e15 ? value : undefined
  if (typeof value !== 'string') return undefined
  const match = ABSOLUTE_TIMESTAMP.exec(value.trim())
  if (!match) return undefined
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6] ?? 0)
  const milli = Number((match[7] ?? '0').padEnd(3, '0'))
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return undefined
  const local = new Date(0)
  local.setUTCFullYear(year, month - 1, day)
  local.setUTCHours(hour, minute, second, milli)
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day
    || local.getUTCHours() !== hour || local.getUTCMinutes() !== minute || local.getUTCSeconds() !== second) return undefined
  const zone = match[8]
  let offsetMs = 0
  if (zone !== 'Z') {
    const offsetHours = Number(zone.slice(1, 3)), offsetMinutes = Number(zone.slice(4, 6))
    if (offsetHours > 23 || offsetMinutes > 59) return undefined
    offsetMs = (zone[0] === '+' ? 1 : -1) * (offsetHours * 60 + offsetMinutes) * 60_000
  }
  const ms = local.getTime() - offsetMs
  return finite(ms) && ms > 0 && Math.abs(ms) <= 8.64e15 ? ms : undefined
}

/** Keep only the structured deal facts the official catalog actually states. */
function dealSnapshot(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label.trim() : undefined
  const free = raw.free === true
  const discountPercent = finite(raw.discountPercent) && raw.discountPercent >= 0 && raw.discountPercent <= 100
    ? raw.discountPercent : undefined
  const term = typeof raw.term === 'string' && raw.term.trim() !== '' ? raw.term.trim() : undefined
  // Only an explicit structured timestamp becomes an expiry. `term` is vendor
  // prose and is never parsed into a date or countdown.
  const expiresAt = absoluteTimestamp(raw.expiresAt)
  if (label === undefined && discountPercent === undefined && term === undefined && expiresAt === undefined) return undefined
  return { ...label === undefined ? {} : { label }, free,
    ...discountPercent === undefined ? {} : { discountPercent },
    ...term === undefined ? {} : { term },
    ...expiresAt === undefined ? {} : { expiresAt } }
}

/**
 * Normalise the pricing portion of a raw catalog entry. This is safe to store
 * in private plugin state and to hand to the host-side usage aggregator.
 */
export function pricingSnapshot(entry) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return undefined
  const base = rates(entry)
  if (!base) return undefined
  const tiers = Array.isArray(entry.tiers) ? entry.tiers.map((tier) => tierSnapshot(tier, base)).filter(Boolean) : []
  const time = entry.timeOfDay
  let peak
  if (time !== null && typeof time === 'object') {
    const peakRates = rates(time.peak, base)
    const offPeakRates = rates(time.offPeak, base)
    if (peakRates && offPeakRates) {
      const effective = typeof time.effective === 'string' ? Date.parse(time.effective) : NaN
      const schedule = parsePeakSchedule(time.windows)
      peak = {
        effectiveMs: Number.isFinite(effective) ? effective : undefined,
        peak: peakRates, offPeak: offPeakRates, schedule,
        windows: typeof time.windows === 'string' ? time.windows : undefined,
        tip: typeof time.tip === 'string' ? time.tip : undefined,
      }
    }
  }
  const free = base.input === 0 && base.output === 0 && base.cacheRead === 0 && base.cacheWrite === 0
  const deal = dealSnapshot(entry.deal)
  const requiredPlan = typeof entry.minPlanName === 'string' && entry.minPlanName.trim() !== ''
    ? entry.minPlanName.trim() : undefined
  return {
    name: typeof entry.name === 'string' ? entry.name : undefined, base, tiers, ...peak ? { peak } : {}, free,
    ...Number.isFinite(entry.intelligenceIndex) ? { intelligenceIndex: entry.intelligenceIndex } : {},
    ...deal === undefined ? {} : { deal },
    ...requiredPlan === undefined ? {} : { requiredPlan },
  }
}

/**
 * Whether a structured deal with a machine-readable `expiresAt` is active at
 * `at`. The expiry instant is exclusive: the deal is expired from that instant
 * onward. Without a valid timestamp the expiry state is unknown; no caller
 * should infer one from free-text `term`.
 */
export function dealStateAt(deal, { at = Date.now() } = {}) {
  if (deal === null || typeof deal !== 'object' || Array.isArray(deal)) return undefined
  const expiresAt = absoluteTimestamp(deal.expiresAt)
  if (expiresAt === undefined) return { expiryKnown: false, active: undefined, expired: undefined }
  if (!finite(at)) return { expiryKnown: true, expiresAt, active: undefined, expired: undefined }
  return { expiryKnown: true, expiresAt, active: at < expiresAt, expired: at >= expiresAt,
    ...at < expiresAt ? { remainingMs: expiresAt - at } : {} }
}

/** Rates applicable to a prompt size at a point in time. */
export function ratesAt(pricing, { at = Date.now(), inputTokens = TYPICAL_TURN.inputTokens + TYPICAL_TURN.cacheReadTokens } = {}) {
  if (!pricing || typeof pricing !== 'object') return undefined
  let chosen = pricing.base
  for (const tier of Array.isArray(pricing.tiers) ? pricing.tiers : []) {
    if (tier.comparison === 'any') chosen = tier
    else if (tier.comparison === 'lte' && inputTokens <= tier.threshold) chosen = tier
    else if (tier.comparison === 'gt' && inputTokens > tier.threshold) chosen = tier
  }
  let peakSchedule
  let nextPeakChangeAt
  if (pricing.peak) {
    const activeFrom = pricing.peak.effectiveMs === undefined || at >= pricing.peak.effectiveMs
    let schedule = pricing.peak.schedule
    if (!schedule || !Array.isArray(schedule.intervals) || scheduleDays(schedule) === undefined) {
      schedule = parsePeakSchedule(pricing.peak.windows)
    }
    if (activeFrom && schedule) {
      peakSchedule = peakActive(schedule, at) ? 'peak' : 'offPeak'
      nextPeakChangeAt = nextPeakChange(schedule, at)
    }
    // An effective time without a recognised schedule leaves the active rate
    // unknown. Fall back to the selected base rates instead of assuming
    // off-peak (or peak) and mislabelling an unknown time rule as known.
  }
  const rates = peakSchedule === 'peak' ? { ...chosen, ...pricing.peak.peak } : peakSchedule === 'offPeak' ? { ...chosen, ...pricing.peak.offPeak } : chosen
  return { rates, isPeak: peakSchedule === 'peak', peakSchedule,
    ...nextPeakChangeAt === undefined ? {} : { nextPeakChangeAt } }
}

/** Current published peak/off-peak window state, without needing a plan dollar table. */
export function peakState(pricing, { at = Date.now() } = {}) {
  if (!pricing || typeof pricing !== 'object' || !pricing.peak) return undefined
  const selected = ratesAt(pricing, { at })
  if (!selected || selected.peakSchedule === undefined) return undefined
  return {
    isPeak: selected.isPeak,
    peakSchedule: selected.peakSchedule,
    ...selected.nextPeakChangeAt === undefined ? {} : { nextPeakChangeAt: selected.nextPeakChangeAt },
  }
}

/**
 * Reference-compatible quota burn multiplier for one typical synthetic turn.
 * monthlyValue is the dollar value the official plan assigns to that model's
 * monthly allowance, not the plan's total price.
 */
export function quotaBurnRate(pricing, { monthlyValue, at = Date.now() } = {}) {
  if (!pricing || typeof pricing !== 'object') return undefined
  if (pricing.free === true) return { kind: 'free', multiplier: 0, baseMultiplier: 0 }
  if (!finite(monthlyValue) || monthlyValue <= 0) return undefined
  const selected = ratesAt(pricing, { at })
  if (!selected) return undefined
  const turn = (rates) => (TYPICAL_TURN.inputTokens * rates.input
    + TYPICAL_TURN.cacheReadTokens * (rates.cacheRead ?? rates.input)
    + TYPICAL_TURN.outputTokens * rates.output) / 1_000_000
  const multiplierFor = (rates) => turn(rates) * 50_000 / monthlyValue
  const current = multiplierFor(selected.rates)
  if (!finite(current) || current < 0) return undefined
  // Off-peak/base is the stable comparison for "cheapest"; current includes a
  // recurring peak when one is active and can be shown in the peak tone.
  const offPeak = selected.peakSchedule === 'peak' && pricing.peak
    ? multiplierFor({ ...pricing.base, ...pricing.peak.offPeak })
    : selected.peakSchedule === 'offPeak' && pricing.peak
      ? current
      : multiplierFor(pricing.base)
  const peak = pricing.peak ? multiplierFor({ ...pricing.base, ...pricing.peak.peak }) : undefined
  return {
    kind: 'paid', multiplier: current, baseMultiplier: offPeak,
    ...peak === undefined ? {} : { peakMultiplier: peak },
    isPeak: selected.isPeak, peakKnown: selected.peakSchedule !== undefined,
    ...selected.nextPeakChangeAt === undefined ? {} : { nextPeakChangeAt: selected.nextPeakChangeAt },
    monthlyValue, typicalTurnUsd: turn(selected.rates),
  }
}

/** Format like the reference provider: 0.20×, 1.25×, 12.3×. */
export function formatQuotaMultiplier(value) {
  if (!finite(value) || value < 0) return ''
  if (value === 0) return '0×'
  if (value < 0.01) return '<0.01×'
  if (value < 9.995) return `${value.toFixed(2)}×`
  if (value < 99.95) return `${value.toFixed(1)}×`
  return `${Math.round(value)}×`
}

/**
 * Estimate USD cost of one provider-reported usage sample. `usage` uses the
 * same uncached-input/cache/output buckets as the account API. Missing bucket
 * means zero billed tokens of that kind, never an invented amount.
 */
export function estimateUsageCostUsd(pricing, usage, { at = Date.now() } = {}) {
  if (!pricing || typeof pricing !== 'object' || usage === null || typeof usage !== 'object') return undefined
  const input = Number(usage.inputTokens), output = Number(usage.outputTokens)
  const cacheRead = Number(usage.cacheReadTokens ?? 0), cacheWrite = Number(usage.cacheWriteTokens ?? 0)
  if (![input, output, cacheRead, cacheWrite].every(nonNegative)) return undefined
  const prompt = input + cacheRead + cacheWrite
  if (!Number.isSafeInteger(prompt) || !Number.isSafeInteger(input + output)) return undefined
  const selected = ratesAt(pricing, { at, inputTokens: prompt })
  if (!selected) return undefined
  const r = selected.rates
  const usd = (input * r.input + cacheRead * r.cacheRead + cacheWrite * r.cacheWrite + output * r.output) / 1_000_000
  if (!finite(usd) || usd < 0) return undefined
  return { usd, isPeak: selected.isPeak, peakKnown: selected.peakSchedule !== undefined, free: pricing.free === true }
}

export const PRICING_DAY_MS = DAY

/**
 * Whether the captured price evidence is fresh enough to keep quoting.
 * Missing/invalid capture times are unknown and therefore stale, never fresh.
 */
export function pricingFreshness(capturedAt, { now = Date.now(),
  maxAgeDays = PRICING_SNAPSHOT_MAX_AGE_DAYS } = {}) {
  const valid = finite(capturedAt) && capturedAt > 0 && finite(now) && finite(maxAgeDays) && maxAgeDays >= 0
  if (!valid) return { stale: true, ageDays: null, maxAgeDays: PRICING_SNAPSHOT_MAX_AGE_DAYS }
  const ageDays = Math.max(0, (now - capturedAt) / DAY)
  return { stale: ageDays > maxAgeDays, ageDays, maxAgeDays }
}

/**
 * Pure advisory decision for a host-side background catalog refresh. It reads
 * only explicit timestamps/state passed by the caller and performs no I/O:
 *   none/fresh      → nothing to do
 *   wait/in-flight  → an attempt is already running
 *   wait/cooldown   → retry after `nextAttemptAt`
 *   refresh         → caller may start one refresh now (`dueAt`)
 * Missing capture time is stale and eligible for a refresh; no expiry date is
 * invented. The caller owns scheduling, concurrency and failure backoff.
 */
export function pricingRefreshDecision({ capturedAt, now = Date.now(),
  maxAgeDays = PRICING_SNAPSHOT_MAX_AGE_DAYS, lastAttemptAt,
  inFlight = false, cooldownMs = PRICING_REFRESH_COOLDOWN_MS } = {}) {
  if (!finite(now) || now < 0) return undefined
  const freshness = pricingFreshness(capturedAt, { now, maxAgeDays })
  const base = { stale: freshness.stale, ageDays: freshness.ageDays, maxAgeDays: freshness.maxAgeDays }
  if (!freshness.stale) return { ...base, action: 'none', reason: 'fresh' }
  if (inFlight === true) return { ...base, action: 'wait', reason: 'in-flight' }
  const cooldown = finite(cooldownMs) && cooldownMs > 0
  if (cooldown && finite(lastAttemptAt) && lastAttemptAt >= 0 && lastAttemptAt <= now
    && now - lastAttemptAt < cooldownMs) {
    return { ...base, action: 'wait', reason: 'cooldown', nextAttemptAt: lastAttemptAt + cooldownMs }
  }
  const hasCapture = finite(capturedAt) && capturedAt > 0
  return { ...base, action: 'refresh', reason: hasCapture ? 'stale' : 'missing-capture-time', dueAt: now }
}
