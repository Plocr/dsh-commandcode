/**
 * Privacy-preserving session usage aggregation.
 *
 * The DSH session-query service returns full logs. This module deliberately
 * keeps only accounting fields: timestamps, provider/model identity and the
 * provider-reported token buckets. Message text, tool arguments, attachments
 * and stream chunks never enter the returned summary.
 */

import { estimateUsageCostUsd } from './model-economics.js'

export const USAGE_WINDOWS = Object.freeze([7, 30, 90])
/** Bound opt-in minute rows so one request cannot turn a long scan into an unbounded bridge payload. */
export const MAX_MINUTE_BUCKETS = 1440
const DAY_MS = 24 * 60 * 60 * 1000
const TOKEN_FIELDS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']
const ZERO = Object.freeze({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens: 0 })

const count = (value) => Number.isSafeInteger(value) && value >= 0
const text = (value, fallback = '') => typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
const emptyTokens = () => ({ ...ZERO })
const addTokens = (target, usage) => {
  for (const field of TOKEN_FIELDS) target[field] += usage[field]
  target.totalTokens += usage.totalTokens
}
const SAMPLE_HAS_TIME = (time) => Number.isFinite(time) && time >= 0 && Number.isFinite(new Date(time).getTime())
const utcDateBucket = (time) => SAMPLE_HAS_TIME(time) ? new Date(time).toISOString().slice(0, 10) : undefined
const utcHourBucket = (time) => SAMPLE_HAS_TIME(time) ? `${new Date(time).toISOString().slice(0, 13)}:00Z` : undefined
const utcMinuteBucket = (time) => SAMPLE_HAS_TIME(time) ? `${new Date(time).toISOString().slice(0, 16)}Z` : undefined

/** Validate one provider usage record and derive its billed total without inventing optional buckets. */
export function normalizeReportedUsage(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  if (!count(raw.inputTokens) || !count(raw.outputTokens)) return undefined
  const out = { inputTokens: raw.inputTokens, outputTokens: raw.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
  for (const field of ['cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    if (raw[field] === undefined) continue
    if (!count(raw[field])) return undefined
    if (field === 'reasoningTokens' && raw[field] > raw.outputTokens) return undefined
    out[field] = raw[field]
  }
  const composed = out.inputTokens + out.outputTokens + out.cacheReadTokens + out.cacheWriteTokens
  if (!Number.isSafeInteger(composed)) return undefined
  if (raw.totalTokens !== undefined) {
    if (!count(raw.totalTokens) || raw.totalTokens < composed) return undefined
    out.totalTokens = raw.totalTokens
  } else out.totalTokens = composed
  return out
}

function lastStreamUsage(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index--) {
    const record = stream[index]
    if (record?.type === 'chunk' && record.chunk?.type === 'usage') return record.chunk.usage
  }
  return undefined
}

const SAFE_CODE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/

/** Closed, printable error identifiers only. Raw failure messages are never copied. */
function safeFailureCode(value) {
  return typeof value === 'string' && SAFE_CODE.test(value) ? value : 'UNKNOWN'
}

function safeHttpStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined
}

function safeDelayMs(value) {
  return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? Math.round(value) : undefined
}

function streamFinishReason(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index--) {
    const record = stream[index]
    if (record?.type === 'chunk' && record.chunk?.type === 'finish') return record.chunk.reason
    if (record?.type === 'finish' && record.reason !== undefined) return record.reason
  }
  return undefined
}

/** Earliest persisted stream-record timestamp to the terminal event time. */
function observedStreamSpanMs(stream, endTime) {
  if (!Array.isArray(stream) || !Number.isFinite(endTime) || endTime < 0) return undefined
  let earliest = Number.POSITIVE_INFINITY
  for (const record of stream) {
    if (record === null || typeof record !== 'object') continue
    for (const field of ['time', 'time0', 'lastTime']) {
      const value = record[field]
      if (Number.isFinite(value) && value >= 0) earliest = Math.min(earliest, value)
    }
  }
  if (!Number.isFinite(earliest) || earliest > endTime) return undefined
  return endTime - earliest
}

function retryKey(data) {
  if (typeof data?.retryId === 'string' && data.retryId !== '') return data.retryId
  if (Number.isSafeInteger(data?.retry)) {
    return `${Number.isSafeInteger(data.turn) ? data.turn : ''}:${Number.isSafeInteger(data.step) ? data.step : ''}:${data.retry}`
  }
  return undefined
}

/**
 * One accounting observation from a durable event, or undefined. This runs on
 * every event, including ones without token usage (failed/interrupted attempts
 * and retry scheduling), and never returns message/error/stream text.
 */
export function outcomeObservationFromEvent(event) {
  const type = event?.type
  const data = event?.data
  if (data === null || typeof data !== 'object') return undefined
  const time = Number.isFinite(event.time) && event.time >= 0 ? event.time : undefined
  if (type === 'assistant/message') {
    return { category: 'outcome', time, outcome: data.interrupted === true ? 'aborted' : 'success',
      streamSpanMs: observedStreamSpanMs(data.stream, time) }
  }
  if (type === 'assistant/attempt') {
    const reason = streamFinishReason(data.stream)
    if (reason?.kind === 'aborted') {
      return { category: 'outcome', time, outcome: 'aborted', streamSpanMs: observedStreamSpanMs(data.stream, time) }
    }
    if (reason?.kind === 'error' || (reason !== null && typeof reason === 'object' && reason.failure !== undefined)) {
      const failure = reason?.failure
      const code = safeFailureCode(failure?.code)
      const status = safeHttpStatus(failure?.status)
      return { category: 'outcome', time, outcome: 'failed', errorCode: code,
        ...status === undefined ? {} : { status }, streamSpanMs: observedStreamSpanMs(data.stream, time) }
    }
    return { category: 'outcome', time, outcome: 'unknown', streamSpanMs: observedStreamSpanMs(data.stream, time) }
  }
  if (type === 'llm/retry') {
    const provider = text(data.provider, 'unknown').slice(0, 120)
    const failure = data.failure !== null && typeof data.failure === 'object' ? data.failure : {}
    return { category: 'retry-scheduled', time, retryKey: retryKey(data), provider,
      delayMs: safeDelayMs(data.delayMs), errorCode: safeFailureCode(failure.code),
      status: safeHttpStatus(failure.status) }
  }
  if (type === 'llm/retry-started') {
    return { category: 'retry-started', time, retryKey: retryKey(data) }
  }
  return undefined
}

/**
 * One durable event → at most one billed sample. `compaction/summary` is a
 * one-shot summarization request with its own provider/model/usage; counting
 * it separately from ordinary assistant messages avoids hiding that cost.
 */
export function usageSampleFromEvent(event) {
  const type = event?.type
  const data = event?.data
  if (data === null || typeof data !== 'object') return undefined
  const time = Number.isFinite(event.time) ? event.time : undefined
  const turn = Number.isSafeInteger(data.turn) && data.turn >= 0 ? data.turn : undefined
  const turnField = turn === undefined ? {} : { turn }
  if (type === 'compaction/summary') {
    return { kind: 'compaction', time, provider: text(data.provider, 'unknown'), model: text(data.model, 'unknown'),
      rawUsage: data.usage, usageRequired: false, ...turnField }
  }
  if (type === 'assistant/message') {
    const source = data.message?.source ?? {}
    return { kind: 'assistant', time, provider: text(source.provider, 'unknown'), model: text(source.model, 'unknown'),
      rawUsage: data.usage ?? lastStreamUsage(data.stream), usageRequired: true, ...turnField }
  }
  if (type === 'assistant/attempt') {
    return { kind: 'attempt', time, provider: 'unknown', model: 'unknown',
      rawUsage: lastStreamUsage(data.stream), usageRequired: false, ...turnField }
  }
  return undefined
}

function addToMap(map, key, template, sample) {
  let entry = map.get(key)
  if (!entry) { entry = { ...template, ...emptyTokens(), samples: 0, estimatedCostUsd: 0, unpricedSamples: 0 }; map.set(key, entry) }
  entry.samples += 1
  addTokens(entry, sample.usage)
  return entry
}

function finalizeGroups(map, keyName) {
  return [...map.values()].map((entry) => ({ ...entry, share: undefined })).sort((a, b) => b.totalTokens - a.totalTokens || String(a[keyName]).localeCompare(String(b[keyName])) || String(a.kind ?? '').localeCompare(String(b.kind ?? '')))
}

const emptyRetryTotals = () => ({
  scheduled: 0, started: 0, delaySamples: 0, totalScheduledDelayMs: 0, maxScheduledDelayMs: 0,
  actualWaitSamples: 0, totalActualWaitMs: 0, maxActualWaitMs: 0,
})

const emptyAnalyticsBucket = () => ({
  outcomeCounts: { success: 0, failed: 0, aborted: 0, unknown: 0 },
  errorMap: new Map(),
  retryByProviderMap: new Map(),
  retryByFailureMap: new Map(),
  retryTotals: emptyRetryTotals(),
  streamSpanTotals: { samples: 0, totalMs: 0, maxMs: 0 },
})

function addRangeValue(target, totalKey, maxKey, samplesKey, value) {
  if (!Number.isFinite(value) || value < 0) return
  target[totalKey] += value
  target[maxKey] = Math.max(target[maxKey], value)
  target[samplesKey] += 1
}

function analyticsProviderEntry(bucket, provider) {
  let entry = bucket.retryByProviderMap.get(provider)
  if (!entry) {
    entry = { provider, scheduled: 0, started: 0, delaySamples: 0, totalScheduledDelayMs: 0,
      maxScheduledDelayMs: 0, actualWaitSamples: 0, totalActualWaitMs: 0, maxActualWaitMs: 0 }
    bucket.retryByProviderMap.set(provider, entry)
  }
  return entry
}

function recordOutcomeAnalytics(bucket, observation) {
  if (Object.hasOwn(bucket.outcomeCounts, observation.outcome)) bucket.outcomeCounts[observation.outcome] += 1
  if (observation.outcome === 'failed') {
    const code = observation.errorCode ?? 'UNKNOWN'
    const key = `${code}\0${observation.status ?? ''}`
    const entry = bucket.errorMap.get(key) ?? { code, ...observation.status === undefined ? {} : { status: observation.status }, samples: 0 }
    entry.samples += 1
    bucket.errorMap.set(key, entry)
  }
  if (Number.isFinite(observation.streamSpanMs) && observation.streamSpanMs >= 0) {
    bucket.streamSpanTotals.totalMs += observation.streamSpanMs
    bucket.streamSpanTotals.maxMs = Math.max(bucket.streamSpanTotals.maxMs, observation.streamSpanMs)
    bucket.streamSpanTotals.samples += 1
  }
}

function recordRetryScheduledAnalytics(bucket, observation) {
  bucket.retryTotals.scheduled += 1
  const provider = analyticsProviderEntry(bucket, observation.provider)
  provider.scheduled += 1
  if (observation.delayMs !== undefined) {
    addRangeValue(bucket.retryTotals, 'totalScheduledDelayMs', 'maxScheduledDelayMs', 'delaySamples', observation.delayMs)
    addRangeValue(provider, 'totalScheduledDelayMs', 'maxScheduledDelayMs', 'delaySamples', observation.delayMs)
  }
  const failureKey = `${observation.errorCode ?? 'UNKNOWN'}\0${observation.status ?? ''}`
  const failure = bucket.retryByFailureMap.get(failureKey)
    ?? { code: observation.errorCode ?? 'UNKNOWN', ...observation.status === undefined ? {} : { status: observation.status }, samples: 0 }
  failure.samples += 1
  bucket.retryByFailureMap.set(failureKey, failure)
}

function recordRetryStartedAnalytics(bucket, provider, waitMs) {
  bucket.retryTotals.started += 1
  if (provider === undefined) return
  const entry = analyticsProviderEntry(bucket, provider)
  entry.started += 1
  if (Number.isFinite(waitMs) && waitMs >= 0) {
    addRangeValue(bucket.retryTotals, 'totalActualWaitMs', 'maxActualWaitMs', 'actualWaitSamples', waitMs)
    addRangeValue(entry, 'totalActualWaitMs', 'maxActualWaitMs', 'actualWaitSamples', waitMs)
  }
}

function finalizeAnalyticsBucket(bucket, includeNote) {
  const total = bucket.outcomeCounts.success + bucket.outcomeCounts.failed + bucket.outcomeCounts.aborted + bucket.outcomeCounts.unknown
  const sortFailure = (left, right) => right.samples - left.samples
    || left.code.localeCompare(right.code) || (left.status ?? 0) - (right.status ?? 0)
  return {
    outcomes: { total, ...bucket.outcomeCounts, ...total > 0 ? { successRate: bucket.outcomeCounts.success / total } : {} },
    errors: [...bucket.errorMap.values()].sort(sortFailure),
    retries: {
      ...bucket.retryTotals,
      byProvider: [...bucket.retryByProviderMap.values()].sort((left, right) => right.scheduled - left.scheduled
        || left.provider.localeCompare(right.provider)),
      byFailure: [...bucket.retryByFailureMap.values()].sort(sortFailure),
    },
    streamSpan: {
      ...bucket.streamSpanTotals,
      ...bucket.streamSpanTotals.samples > 0 ? { averageMs: bucket.streamSpanTotals.totalMs / bucket.streamSpanTotals.samples } : {},
      ...includeNote ? { note: 'Observed span from the earliest persisted stream-record timestamp to the terminal event time; it is not full request latency or time-to-first-token.' } : {},
    },
  }
}

/**
 * Incremental form of the task-usage fold. Add one session snapshot at a time
 * and let it go out of scope before reading the next. The host's readSession
 * clones a complete raw log, so retaining every snapshot until the end can
 * multiply one large log into gigabytes of transient heap on accounts with
 * hundreds of sessions. The accumulator keeps only counters, small groups and
 * per-branch rows; prompt/tool/stream content is never retained.
 *
 * Only events after `inheritedEventCount` belong to the session; a fork's
 * copied prefix is excluded even if it is present in the returned raw log.
 */
export function createSessionUsageAccumulator({
  targetId, now = Date.now(), gaps = [], rateOf,
  includeHourBuckets = true, includeMinuteBuckets = false,
} = {}) {
  const buckets = {
    all: emptyTokens(),
    periods: Object.fromEntries(USAGE_WINDOWS.map((days) => [days, { ...emptyTokens(), samples: 0, unpricedSamples: 0, pricedSamples: 0 }])),
  }
  for (const bucket of [buckets.all, ...Object.values(buckets.periods)]) { bucket.estimatedCostUsd = 0 }
  const byModelMap = new Map()
  const byKindMap = new Map()
  const byDayMap = new Map()
  const byHourMap = new Map()
  const byMinuteMap = new Map()
  const byTurnMap = new Map()
  const byDayModelMap = new Map()
  const byDayKindMap = new Map()
  const byDayTurnMap = new Map()
  const byDayBranchMap = new Map()
  const branches = []
  const structuredGaps = Array.isArray(gaps) ? gaps.map((gap) => ({ ...gap })) : []
  let samples = 0
  let unattributed = 0
  let unreportedCalls = 0
  let invalidUsage = 0
  let inheritedExcluded = 0
  let pricedSamples = 0
  let unpricedSamples = 0
  const analyticsBucket = emptyAnalyticsBucket()
  const analyticsByDayMap = new Map()
  let earliest, latest
  const dayAnalyticsBucket = (time) => {
    if (!SAMPLE_HAS_TIME(time)) return undefined
    const date = utcDateBucket(time)
    let bucket = analyticsByDayMap.get(date)
    if (!bucket) {
      bucket = { date, ...emptyAnalyticsBucket() }
      analyticsByDayMap.set(date, bucket)
    }
    return bucket
  }
  const recordObservation = (observation, pendingRetries) => {
    if (observation === undefined) return
    if (observation.category === 'outcome') {
      recordOutcomeAnalytics(analyticsBucket, observation)
      const dayBucket = dayAnalyticsBucket(observation.time)
      if (dayBucket !== undefined) recordOutcomeAnalytics(dayBucket, observation)
      return
    }
    if (observation.category === 'retry-scheduled') {
      recordRetryScheduledAnalytics(analyticsBucket, observation)
      const dayBucket = dayAnalyticsBucket(observation.time)
      if (dayBucket !== undefined) recordRetryScheduledAnalytics(dayBucket, observation)
      if (observation.retryKey !== undefined) {
        pendingRetries.set(observation.retryKey, { time: observation.time, provider: observation.provider, bucket: dayBucket })
      }
      return
    }
    if (observation.category === 'retry-started') {
      const pending = observation.retryKey === undefined ? undefined : pendingRetries.get(observation.retryKey)
      if (pending === undefined) {
        recordRetryStartedAnalytics(analyticsBucket, undefined, undefined)
        return
      }
      const waitMs = Number.isFinite(observation.time) && Number.isFinite(pending.time) && observation.time >= pending.time
        ? observation.time - pending.time : undefined
      recordRetryStartedAnalytics(analyticsBucket, pending.provider, waitMs)
      if (pending.bucket !== undefined) recordRetryStartedAnalytics(pending.bucket, pending.provider, waitMs)
      pendingRetries.delete(observation.retryKey)
    }
  }
  const add = (snapshot) => {
    const id = text(snapshot?.id, 'unknown')
    const role = snapshot?.role === 'subagent' ? 'subagent' : 'main'
    const rawEvents = Array.isArray(snapshot?.events) ? snapshot.events : []
    const skip = Number.isSafeInteger(snapshot?.inheritedEventCount) && snapshot.inheritedEventCount >= 0 ? snapshot.inheritedEventCount : 0
    if (skip > rawEvents.length) structuredGaps.push({ code: 'invalid-inherited-prefix', sessionId: id })
    const inherited = Math.min(skip, rawEvents.length)
    inheritedExcluded += inherited
    const branchStart = branches.length
    const branch = { id, role, events: Math.max(rawEvents.length - inherited, 0), samples: 0, unreportedCalls: 0, estimatedCostUsd: 0, unpricedSamples: 0, ...emptyTokens(),
      provider: text(snapshot?.header?.origin, '') === 'subagent' ? 'subagent' : role }
    const ensureDayBranch = (day) => {
      const key = `${day}\0${id}\0${role}`
      let entry = byDayBranchMap.get(key)
      if (entry === undefined) {
        entry = { date: day, id, role, events: 0, unreportedCalls: 0, ...emptyTokens(),
          samples: 0, estimatedCostUsd: 0, unpricedSamples: 0 }
        byDayBranchMap.set(key, entry)
      }
      return entry
    }
    const pendingRetries = new Map()
    for (const event of rawEvents.slice(inherited)) {
      const eventDay = utcDateBucket(event?.time)
      if (eventDay !== undefined) ensureDayBranch(eventDay).events += 1
      recordObservation(outcomeObservationFromEvent(event), pendingRetries)
      const sample = usageSampleFromEvent(event)
      if (!sample) continue
      const normalized = normalizeReportedUsage(sample.rawUsage)
      if (normalized === undefined) {
        if (sample.usageRequired) {
          unreportedCalls += 1
          branch.unreportedCalls += 1
          const sampleDay = utcDateBucket(sample.time)
          if (sampleDay !== undefined) ensureDayBranch(sampleDay).unreportedCalls += 1
        }
        else if (sample.rawUsage !== undefined) invalidUsage += 1
        continue
      }
      const usage = { ...normalized }
      const sampleTime = sample.time
      const hasTime = SAMPLE_HAS_TIME(sampleTime)
      const activePeriods = hasTime
        ? USAGE_WINDOWS.filter((days) => sampleTime <= now && now - sampleTime <= days * DAY_MS) : []
      if (hasTime) {
        earliest = earliest === undefined ? sampleTime : Math.min(earliest, sampleTime)
        latest = latest === undefined ? sampleTime : Math.max(latest, sampleTime)
        for (const days of activePeriods) {
          addTokens(buckets.periods[days], usage)
          buckets.periods[days].samples += 1
        }
      }
      if (sample.provider === 'unknown' || sample.model === 'unknown') unattributed += 1
      addTokens(buckets.all, usage)
      addTokens(branch, usage)
      branch.samples += 1
      samples += 1
      const modelEntry = addToMap(byModelMap, `${sample.provider}\0${sample.model}`, { provider: sample.provider, model: sample.model }, { usage })
      const kindEntry = addToMap(byKindMap, sample.kind, { kind: sample.kind }, { usage })
      const day = utcDateBucket(sampleTime)
      const hour = includeHourBuckets ? utcHourBucket(sampleTime) : undefined
      const minute = includeMinuteBuckets ? utcMinuteBucket(sampleTime) : undefined
      const dayEntry = day === undefined ? undefined
        : addToMap(byDayMap, day, { date: day }, { usage })
      const hourEntry = hour === undefined ? undefined
        : addToMap(byHourMap, hour, { hour }, { usage })
      const minuteEntry = minute === undefined ? undefined
        : addToMap(byMinuteMap, minute, { minute }, { usage })
      const turnEntry = sample.turn === undefined ? undefined
        : addToMap(byTurnMap, `${id}\0${sample.turn}`, { branchId: id, role, turn: sample.turn }, { usage })
      const dayModelEntry = day === undefined ? undefined
        : addToMap(byDayModelMap, `${day}\0${sample.provider}\0${sample.model}`,
          { date: day, provider: sample.provider, model: sample.model }, { usage })
      const dayKindEntry = day === undefined ? undefined
        : addToMap(byDayKindMap, `${day}\0${sample.kind}`, { date: day, kind: sample.kind }, { usage })
      const dayTurnEntry = day === undefined || sample.turn === undefined ? undefined
        : addToMap(byDayTurnMap, `${day}\0${id}\0${sample.turn}`,
          { date: day, branchId: id, role, turn: sample.turn }, { usage })
      const dayBranchEntry = day === undefined ? undefined
        : addToMap(byDayBranchMap, `${day}\0${id}\0${role}`,
          { date: day, id, role, events: 0, unreportedCalls: 0 }, { usage })
      const dailyEntries = [dayEntry, hourEntry, minuteEntry, dayModelEntry, dayKindEntry, dayTurnEntry, dayBranchEntry]
      // Costs are always estimates (≈): historical events are repriced against
      // the current official catalog, and peak/off-peak rules use event time.
      const pricing = typeof rateOf === 'function' ? (() => {
        try { return rateOf(sample.model, sample.provider, SAMPLE_HAS_TIME(sampleTime) ? sampleTime : now) } catch { return undefined }
      })() : undefined
      const estimate = pricing === undefined ? undefined : estimateUsageCostUsd(pricing, usage, { at: SAMPLE_HAS_TIME(sampleTime) ? sampleTime : now })
      if (estimate === undefined) {
        unpricedSamples += 1
        branch.unpricedSamples += 1
        for (const days of activePeriods) buckets.periods[days].unpricedSamples += 1
        modelEntry.unpricedSamples += 1
        kindEntry.unpricedSamples += 1
        for (const target of dailyEntries) if (target !== undefined) target.unpricedSamples += 1
        if (turnEntry !== undefined) turnEntry.unpricedSamples += 1
      } else {
        pricedSamples += 1
        for (const target of [buckets.all, branch, modelEntry, kindEntry, turnEntry, ...dailyEntries]) {
          if (target !== undefined) target.estimatedCostUsd += estimate.usd
        }
        // A sample inside 7 days belongs to 7D, 30D and 90D, just like its
        // tokens. Only cost for events inside a rolling window is included.
        if (hasTime) {
          for (const days of activePeriods) {
            buckets.periods[days].estimatedCostUsd += estimate.usd
            buckets.periods[days].pricedSamples += 1
          }
        }
      }
    }
    branches.push(branch)
  }
  const finish = () => {
  const byModel = finalizeGroups(byModelMap, 'model')
  const byKind = finalizeGroups(byKindMap, 'kind')
  const byDay = finalizeGroups(byDayMap, 'date').sort((a, b) => a.date.localeCompare(b.date))
  const byHour = includeHourBuckets ? finalizeGroups(byHourMap, 'hour').sort((a, b) => a.hour.localeCompare(b.hour)) : undefined
  const allMinuteRows = includeMinuteBuckets ? finalizeGroups(byMinuteMap, 'minute').sort((a, b) => a.minute.localeCompare(b.minute)) : undefined
  const byMinute = allMinuteRows === undefined ? undefined
    : allMinuteRows.length > MAX_MINUTE_BUCKETS ? allMinuteRows.slice(-MAX_MINUTE_BUCKETS) : allMinuteRows
  const byTurn = finalizeGroups(byTurnMap, 'turn').sort((a, b) => a.branchId.localeCompare(b.branchId) || a.turn - b.turn)
  const byDayModel = finalizeGroups(byDayModelMap, 'model')
    .sort((a, b) => a.date.localeCompare(b.date) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model))
  const byDayKind = finalizeGroups(byDayKindMap, 'kind')
    .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind))
  const byDayTurn = finalizeGroups(byDayTurnMap, 'turn')
    .sort((a, b) => a.date.localeCompare(b.date) || a.branchId.localeCompare(b.branchId) || a.turn - b.turn)
  const byDayBranch = finalizeGroups(byDayBranchMap, 'id')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id) || a.role.localeCompare(b.role))
  // Shares are published only when there is a positive known total to divide by.
  for (const entry of [...byModel, ...byKind, ...branches, ...byDay, ...(byHour ?? []), ...(byMinute ?? []), ...byTurn,
    ...byDayModel, ...byDayKind, ...byDayTurn, ...byDayBranch]) {
    entry.share = buckets.all.totalTokens > 0 ? entry.totalTokens / buckets.all.totalTokens : undefined
  }
  const branchCount = branches.filter((branch) => branch.role === 'subagent').length
  if (unattributed > 0) structuredGaps.push({ code: 'missing-model-attribution', samples: unattributed })
  const partial = structuredGaps.length > 0 || unreportedCalls > 0 || invalidUsage > 0
  const analytics = {
    ...finalizeAnalyticsBucket(analyticsBucket, true),
    byDay: [...analyticsByDayMap.values()]
      .sort((left, right) => left.date.localeCompare(right.date))
      .map((bucket) => ({ date: bucket.date, ...finalizeAnalyticsBucket(bucket, false) })),
  }
    return {
    targetId: text(targetId, ''),
    generatedAt: now,
    totals: { ...buckets.all, branches: branchCount, sessions: branches.length, samples },
    periods: buckets.periods,
    byModel,
    byKind,
    byDay,
    ...byHour === undefined ? {} : { byHour },
    ...byMinute === undefined ? {} : { byMinute },
    ...byMinute === undefined ? {} : { minuteBuckets: {
      limit: MAX_MINUTE_BUCKETS, total: allMinuteRows.length, omitted: allMinuteRows.length - byMinute.length,
    } },
    byTurn,
    byDayModel,
    byDayKind,
    byDayTurn,
    byDayBranch,
    branches,
    analytics,
    coverage: { complete: !partial, unreportedCalls, invalidUsage, unattributedSamples: unattributed, inheritedEventsExcluded: inheritedExcluded },
    gaps: structuredGaps,
    pricing: (() => {
      const attempted = typeof rateOf === 'function'
      if (samples === 0) return { status: 'unavailable', complete: false, approximate: true, currency: 'USD', reason: 'no-priced-usage', pricedSamples: 0, unpricedSamples: 0 }
      if (!attempted) return { status: 'unavailable', complete: false, approximate: true, currency: 'USD', reason: 'provider-token-prices-not-available', pricedSamples: 0, unpricedSamples: samples }
      if (unpricedSamples === 0) return { status: 'estimated', complete: true, approximate: true, currency: 'USD', reason: null, pricedSamples, unpricedSamples: 0,
        note: '≈ estimated from the official Command Code model catalog and reported token buckets; not vendor-billed actual cost.' }
      return { status: pricedSamples > 0 ? 'partial' : 'unavailable', complete: false, approximate: true, currency: 'USD', reason: 'some-usage-unpriced', pricedSamples, unpricedSamples,
        note: 'Only some provider-reported usage could be priced from the current catalog. Unpriced tokens are excluded from ≈ cost.' }
    })(),
    timeRange: { from: earliest ?? null, to: latest ?? null },
      privacy: { source: 'dsh-session-query', stored: false,
        fields: ['time', 'type', 'provider', 'model', 'usage', 'turn', 'outcome', 'failure-code', 'http-status', 'retry-delay', 'stream-time'] },
    }
  }
  /** Record a scan-level omission discovered while reading snapshots. */
  const gap = (entry) => { structuredGaps.push({ ...entry }) }
  return { add, gap, finish }
}

/**
 * Fold accounting-only session snapshots into a task summary.
 *
 * @param sessions `{ id, role, header, inheritedEventCount, events }[]`.
 * @param options `{ targetId, now, gaps, rateOf }`; caller-supplied gaps describe
 *   a truncated tree or an unavailable session.
 */
export function summarizeSessionUsage(sessions, options = {}) {
  const accumulator = createSessionUsageAccumulator(options)
  for (const snapshot of Array.isArray(sessions) ? sessions : []) accumulator.add(snapshot)
  return accumulator.finish()
}
