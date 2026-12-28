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
export function createSessionUsageAccumulator({ targetId, now = Date.now(), gaps = [], rateOf } = {}) {
  const buckets = { all: emptyTokens(), periods: Object.fromEntries(USAGE_WINDOWS.map((days) => [days, emptyTokens()])) }
  for (const bucket of [buckets.all, ...Object.values(buckets.periods)]) { bucket.estimatedCostUsd = 0 }
  const byModelMap = new Map()
  const byKindMap = new Map()
  const byDayMap = new Map()
  const byTurnMap = new Map()
  const branches = []
  const structuredGaps = Array.isArray(gaps) ? gaps.map((gap) => ({ ...gap })) : []
  let samples = 0
  let unattributed = 0
  let unreportedCalls = 0
  let invalidUsage = 0
  let inheritedExcluded = 0
  let pricedSamples = 0
  let unpricedSamples = 0
  let earliest, latest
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
    for (const event of rawEvents.slice(inherited)) {
      const sample = usageSampleFromEvent(event)
      if (!sample) continue
      const normalized = normalizeReportedUsage(sample.rawUsage)
      if (normalized === undefined) {
        if (sample.usageRequired) { unreportedCalls += 1; branch.unreportedCalls += 1 }
        else if (sample.rawUsage !== undefined) invalidUsage += 1
        continue
      }
      const usage = { ...normalized }
      const sampleTime = sample.time
      if (SAMPLE_HAS_TIME(sampleTime)) {
        earliest = earliest === undefined ? sampleTime : Math.min(earliest, sampleTime)
        latest = latest === undefined ? sampleTime : Math.max(latest, sampleTime)
        for (const days of USAGE_WINDOWS) if (sampleTime <= now && now - sampleTime <= days * DAY_MS) addTokens(buckets.periods[days], usage)
      }
      if (sample.provider === 'unknown' || sample.model === 'unknown') unattributed += 1
      addTokens(buckets.all, usage)
      addTokens(branch, usage)
      branch.samples += 1
      samples += 1
      const modelEntry = addToMap(byModelMap, `${sample.provider}\0${sample.model}`, { provider: sample.provider, model: sample.model }, { usage })
      const kindEntry = addToMap(byKindMap, sample.kind, { kind: sample.kind }, { usage })
      const day = SAMPLE_HAS_TIME(sampleTime) ? new Date(sampleTime).toISOString().slice(0, 10) : undefined
      const dayEntry = day === undefined ? undefined
        : addToMap(byDayMap, day, { date: day }, { usage })
      const turnEntry = sample.turn === undefined ? undefined
        : addToMap(byTurnMap, `${id}\0${sample.turn}`, { branchId: id, role, turn: sample.turn }, { usage })
      // Costs are always estimates (≈): historical events are repriced against
      // the current official catalog, and peak/off-peak rules use event time.
      const pricing = typeof rateOf === 'function' ? (() => {
        try { return rateOf(sample.model, sample.provider, SAMPLE_HAS_TIME(sampleTime) ? sampleTime : now) } catch { return undefined }
      })() : undefined
      const estimate = pricing === undefined ? undefined : estimateUsageCostUsd(pricing, usage, { at: SAMPLE_HAS_TIME(sampleTime) ? sampleTime : now })
      if (estimate === undefined) {
        unpricedSamples += 1
        branch.unpricedSamples += 1
        modelEntry.unpricedSamples += 1
        kindEntry.unpricedSamples += 1
        if (dayEntry !== undefined) dayEntry.unpricedSamples += 1
        if (turnEntry !== undefined) turnEntry.unpricedSamples += 1
      } else {
        pricedSamples += 1
        for (const target of [buckets.all, branch, modelEntry, kindEntry, dayEntry, turnEntry]) {
          if (target !== undefined) target.estimatedCostUsd += estimate.usd
        }
        // A sample inside 7 days belongs to 7D, 30D and 90D, just like its
        // tokens. Only cost for events inside a rolling window is included.
        if (SAMPLE_HAS_TIME(sampleTime)) {
          for (const days of USAGE_WINDOWS) if (sampleTime <= now && now - sampleTime <= days * DAY_MS) buckets.periods[days].estimatedCostUsd += estimate.usd
        }
      }
    }
    branches.push(branch)
  }
  const finish = () => {
  const byModel = finalizeGroups(byModelMap, 'model')
  const byKind = finalizeGroups(byKindMap, 'kind')
  const byDay = finalizeGroups(byDayMap, 'date').sort((a, b) => a.date.localeCompare(b.date))
  const byTurn = finalizeGroups(byTurnMap, 'turn').sort((a, b) => a.branchId.localeCompare(b.branchId) || a.turn - b.turn)
  // Shares are published only when there is a positive known total to divide by.
  for (const entry of [...byModel, ...byKind, ...branches, ...byDay, ...byTurn]) {
    entry.share = buckets.all.totalTokens > 0 ? entry.totalTokens / buckets.all.totalTokens : undefined
  }
  const branchCount = branches.filter((branch) => branch.role === 'subagent').length
  if (unattributed > 0) structuredGaps.push({ code: 'missing-model-attribution', samples: unattributed })
  const partial = structuredGaps.length > 0 || unreportedCalls > 0 || invalidUsage > 0
    return {
    targetId: text(targetId, ''),
    generatedAt: now,
    totals: { ...buckets.all, branches: branchCount, sessions: branches.length, samples },
    periods: buckets.periods,
    byModel,
    byKind,
    byDay,
    byTurn,
    branches,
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
      privacy: { source: 'dsh-session-query', stored: false, fields: ['time', 'type', 'provider', 'model', 'usage', 'turn'] },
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

function SAMPLE_HAS_TIME(time) {
  return Number.isFinite(time) && time >= 0
}
