import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSessionUsageAccumulator, summarizeSessionUsage, normalizeReportedUsage, usageSampleFromEvent, outcomeObservationFromEvent, USAGE_WINDOWS, MAX_MINUTE_BUCKETS } from '../lib/session-usage.js'

const NOW = Date.UTC(2026, 11, 26, 12, 0, 0)
const DAY = 24 * 60 * 60 * 1000
const usage = (inputTokens, outputTokens, extra = {}) => ({ inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: inputTokens + outputTokens, ...extra })
const assistant = (time, provider, model, value, text = 'TOP SECRET PROMPT') => ({
  type: 'assistant/message', time, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text }], source: { provider, model } }, stream: [], usage: value },
})
const summary = (time, provider, model, value, text = 'PRIVATE SUMMARY') => ({
  type: 'compaction/summary', time, data: { provider, model, usage: value, summary: [{ type: 'text', text }], shadowedTokenCount: 90000 },
})

describe('session and task usage accounting', () => {
  it('normalizes only real non-negative provider usage and never invents missing optional buckets', () => {
    assert.deepEqual(normalizeReportedUsage({ inputTokens: 5, outputTokens: 2 }), usage(5, 2, { reasoningTokens: 0 }))
    assert.equal(normalizeReportedUsage({ inputTokens: 5, outputTokens: 2, totalTokens: 3 }), undefined, 'impossible total rejected')
    assert.equal(normalizeReportedUsage({ inputTokens: -1, outputTokens: 2 }), undefined)
    assert.equal(normalizeReportedUsage({ inputTokens: 5, outputTokens: 2, cacheReadTokens: 'many' }), undefined)
    assert.equal(normalizeReportedUsage({ inputTokens: 5, outputTokens: 2, reasoningTokens: 3 }), undefined, 'reasoning cannot exceed output')
    assert.deepEqual(normalizeReportedUsage({ inputTokens: 5, outputTokens: 2, cacheReadTokens: 7, cacheWriteTokens: 1, totalTokens: 15 }),
      { inputTokens: 5, outputTokens: 2, cacheReadTokens: 7, cacheWriteTokens: 1, reasoningTokens: 0, totalTokens: 15 })
  })

  it('reads usage from ordinary assistant messages, stream-only attempts and compaction summaries', () => {
    const raw = usage(8, 4)
    assert.equal(usageSampleFromEvent(assistant(NOW, 'p', 'm', raw)).kind, 'assistant')
    assert.equal(usageSampleFromEvent(summary(NOW, 'p', 's', raw)).kind, 'compaction')
    const attempt = { type: 'assistant/attempt', time: NOW, data: { turn: 1, step: 2, stream: [
      { type: 'chunk', chunk: { type: 'text-delta', text: 'secret' } }, { type: 'chunk', chunk: { type: 'usage', usage: raw } },
    ] } }
    const sample = usageSampleFromEvent(attempt)
    assert.equal(sample.kind, 'attempt')
    assert.deepEqual(sample.rawUsage, raw)
    assert.equal(usageSampleFromEvent({ type: 'user/message', data: { content: 'secret' } }), undefined)
  })

  it('aggregates main, subagent, compactions and retries; excludes fork prefixes and exposes unpriced gaps honestly', () => {
    const inherited = assistant(NOW - 3 * DAY, 'inherited/provider', 'old', usage(9000, 9000))
    const main = assistant(NOW - 1 * DAY, 'commandcode-goat-autosync', 'deepseek-v4', usage(100, 20, { cacheReadTokens: 10, cacheWriteTokens: 5, totalTokens: 135, reasoningTokens: 4 }))
    const missing = { type: 'assistant/message', time: NOW - 2 * DAY, data: { message: { source: { provider: 'commandcode-goat-autosync', model: 'deepseek-v4' } }, stream: [] } }
    const compact = summary(NOW - 40 * DAY, 'commandcode-anthropic', 'claude-summary', usage(50, 10))
    const child = assistant(NOW - 32 * DAY, 'commandcode-goat-anthropic', 'claude-child', usage(20, 10))
    const attempt = { type: 'assistant/attempt', time: NOW - 2 * DAY, data: { stream: [{ type: 'chunk', chunk: { type: 'usage', usage: usage(7, 3) } }] } }
    const report = summarizeSessionUsage([
      { id: 'root', role: 'main', header: { id: 'root' }, inheritedEventCount: 2, events: [{ type: 'turn/start', data: {} }, inherited, main, missing] },
      { id: 'child', role: 'subagent', header: { id: 'child', origin: 'subagent' }, inheritedEventCount: 0, events: [child] },
      { id: 'cmp', role: 'main', header: {}, inheritedEventCount: 0, events: [compact] },
      { id: 'retry', role: 'main', header: {}, inheritedEventCount: 0, events: [attempt] },
    ], { targetId: 'root', now: NOW, gaps: [] })

    assert.equal(report.totals.inputTokens, 177)
    assert.equal(report.totals.outputTokens, 43)
    assert.equal(report.totals.totalTokens, 235)
    assert.equal(report.totals.branches, 1)
    assert.equal(report.totals.sessions, 4)
    assert.equal(report.coverage.inheritedEventsExcluded, 2)
    assert.equal(report.coverage.unreportedCalls, 1)
    assert.equal(report.coverage.complete, false)
    assert.equal(report.branches.find((branch) => branch.id === 'root').totalTokens, 135, 'inherited copies never reach the root totals')
    assert.equal(report.branches.find((branch) => branch.id === 'child').role, 'subagent')
    assert.equal(report.byKind.find((entry) => entry.kind === 'compaction').totalTokens, 60)
    assert.equal(report.byKind.find((entry) => entry.kind === 'attempt').totalTokens, 10)
    assert.deepEqual(report.byModel.map((entry) => [entry.provider, entry.model, entry.totalTokens]),
      [['commandcode-goat-autosync', 'deepseek-v4', 135], ['commandcode-anthropic', 'claude-summary', 60], ['commandcode-goat-anthropic', 'claude-child', 30], ['unknown', 'unknown', 10]])
    assert.equal(report.coverage.unattributedSamples, 1)
    assert.ok(report.gaps.some((gap) => gap.code === 'missing-model-attribution'))
    for (const days of USAGE_WINDOWS) assert.equal(typeof report.periods[days].totalTokens, 'number')
    assert.equal(report.periods[7].totalTokens, 145)
    assert.equal(report.periods[30].totalTokens, 145)
    assert.equal(report.periods[90].totalTokens, 235)
    assert.equal(report.pricing.status, 'unavailable')
    assert.equal(report.pricing.complete, false)
    assert.equal(report.privacy.stored, false)
    assert.equal(JSON.stringify(report).includes('SECRET'), false, 'message or summary text never leaves the fold')
    assert.equal(JSON.stringify(report).includes('PRIVATE'), false)
  })

  it('marks unresolved trees, failed reads and missing attribution as structured gaps and refuses to present a complete total', () => {
    const report = summarizeSessionUsage([
      { id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [assistant(NOW, 'unknown', 'unknown', usage(5, 5))] },
    ], { targetId: 'root', now: NOW, gaps: [{ code: 'session-read-failed', sessionId: 'gone', role: 'subagent' }, { code: 'task-tree-truncated', limit: 64 }] })
    assert.equal(report.coverage.complete, false)
    assert.equal(report.coverage.unattributedSamples, 1)
    assert.deepEqual(report.gaps.map((gap) => gap.code), ['session-read-failed', 'task-tree-truncated', 'missing-model-attribution'])
    assert.equal(report.byModel[0].provider, 'unknown')
    const clean = summarizeSessionUsage([{ id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [assistant(NOW, 'p', 'm', usage(1, 1))] }], { targetId: 'root', now: NOW })
    assert.equal(clean.coverage.complete, true)
    assert.equal(clean.gaps.length, 0)
  })

  it('prices provider-reported buckets from the supplied catalog and keeps unpriced calls out of the ≈ amount', () => {
    const flat = { free: false, base: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }, tiers: [] }
    const priced = new Map([['deepseek-v4', flat], ['summary-model', flat], ['child-model', flat]])
    const report = summarizeSessionUsage([
      { id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [
        assistant(NOW - DAY, 'commandcode-goat-autosync', 'deepseek-v4', usage(100, 20, { cacheReadTokens: 10, cacheWriteTokens: 5, totalTokens: 135 })),
        assistant(NOW - 2 * DAY, 'commandcode-goat-autosync', 'unknown-price', usage(7, 3)),
      ] },
      { id: 'summary', role: 'main', header: {}, inheritedEventCount: 0, events: [summary(NOW - 2 * DAY, 'commandcode-goat-autosync', 'summary-model', usage(50, 10))] },
      { id: 'child', role: 'subagent', header: { origin: 'subagent' }, inheritedEventCount: 0, events: [assistant(NOW - 40 * DAY, 'commandcode-goat-anthropic', 'child-model', usage(20, 10))] },
    ], { targetId: 'root', now: NOW, rateOf: (model, provider) => /^commandcode-/.test(provider) ? priced.get(model) : undefined })
    assert.equal(report.totals.totalTokens, 235)
    assert.ok(Math.abs(report.totals.estimatedCostUsd - 225e-6) < 1e-12, 'priced tokens only: 235 − 10 unpriced')
    assert.ok(Math.abs(report.periods[7].estimatedCostUsd - 195e-6) < 1e-12, 'main plus summary inside seven days')
    assert.ok(Math.abs(report.periods[30].estimatedCostUsd - 195e-6) < 1e-12, 'the same two priced calls, not the unpriced call or 40-day child')
    assert.ok(Math.abs(report.periods[90].estimatedCostUsd - 225e-6) < 1e-12)
    assert.equal(report.periods[7].samples, 3)
    assert.equal(report.periods[7].pricedSamples, 2)
    assert.equal(report.periods[7].unpricedSamples, 1)
    assert.equal(report.periods[30].samples, 3)
    assert.equal(report.periods[90].samples, 4)
    assert.equal(report.periods[90].pricedSamples, 3)
    assert.equal(report.periods[90].unpricedSamples, 1)
    assert.equal(report.pricing.status, 'partial')
    assert.equal(report.pricing.complete, false)
    assert.equal(report.pricing.approximate, true)
    assert.equal(report.pricing.pricedSamples, 3)
    assert.equal(report.pricing.unpricedSamples, 1)
    const unknown = report.byModel.find((entry) => entry.model === 'unknown-price')
    assert.equal(unknown.unpricedSamples, 1)
    assert.equal(unknown.estimatedCostUsd, 0)
    const model = report.byModel.find((entry) => entry.model === 'deepseek-v4')
    assert.ok(Math.abs(model.estimatedCostUsd - 135e-6) < 1e-12)
    const allPriced = summarizeSessionUsage([{ id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [assistant(NOW, 'commandcode-goat-autosync', 'deepseek-v4', usage(1, 1))] }],
      { targetId: 'root', now: NOW, rateOf: () => flat })
    assert.equal(allPriced.pricing.status, 'estimated')
    assert.equal(allPriced.pricing.complete, true)
  })

  it('folds snapshots incrementally to the same report and records a scan-level truncation gap', () => {
    const snapshots = [
      { id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [assistant(NOW - DAY, 'commandcode-goat-autosync', 'deepseek-v4', usage(10, 5))] },
      { id: 'child', role: 'subagent', header: { origin: 'subagent' }, inheritedEventCount: 0, events: [summary(NOW - 2 * DAY, 'commandcode-goat-anthropic', 'claude', usage(20, 10))] },
    ]
    // Drop each raw snapshot after add(), as the host reader does. The
    // accumulator has no field holding the event arrays or their content.
    const batch = summarizeSessionUsage(snapshots, { targetId: 'account', now: NOW, gaps: [] })
    const accumulator = createSessionUsageAccumulator({ targetId: 'account', now: NOW, gaps: [] })
    for (const snapshot of snapshots.splice(0)) accumulator.add(snapshot)
    assert.equal(snapshots.length, 0)
    accumulator.gap({ code: 'session-usage-truncated', reason: 'time-budget', skippedSessions: 3 })
    const incremental = accumulator.finish()
    batch.gaps.push({ code: 'session-usage-truncated', reason: 'time-budget', skippedSessions: 3 })
    batch.coverage.complete = false
    assert.deepEqual(incremental, batch)
    assert.equal(incremental.totals.totalTokens, 45)
    assert.equal(incremental.coverage.complete, false)
    assert.equal(JSON.stringify(incremental).includes('SECRET'), false)
  })

  it('groups usage by UTC date and session turn, keeps unpriced calls out of cost, and records no text', () => {
    const flat = { free: false, base: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }, tiers: [] }
    const turnEvent = (time, model, value, turn) => ({
      type: 'assistant/message', time,
      data: {
        turn, step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: 'PRIVATE TURN TEXT' }],
          source: { provider: 'commandcode-goat-autosync', model } },
        stream: [], usage: value,
      },
    })
    const report = summarizeSessionUsage([
      { id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [
        turnEvent(NOW - 2 * DAY, 'deepseek-v4', usage(10, 5), 1),
        turnEvent(NOW - DAY, 'deepseek-v4', usage(4, 2), 2),
      ] },
      { id: 'child', role: 'subagent', header: { origin: 'subagent' }, inheritedEventCount: 0, events: [
        turnEvent(NOW - DAY, 'deepseek-v4', usage(6, 3), 1),
        turnEvent(NOW - DAY, 'unpriced', usage(2, 1), 1),
      ] },
    ], { targetId: 'root', now: NOW, gaps: [], rateOf: (model) => model === 'unpriced' ? undefined : flat })

    assert.deepEqual(report.byDay.map((entry) => [entry.date, entry.totalTokens]), [
      ['2026-12-24', 15], ['2026-12-25', 18],
    ])
    assert.deepEqual(report.byTurn.map((entry) => [entry.branchId, entry.turn, entry.totalTokens, entry.unpricedSamples]), [
      ['child', 1, 12, 1], ['root', 1, 15, 0], ['root', 2, 6, 0],
    ])
    assert.ok(report.byDay.every((entry) => Number.isFinite(entry.estimatedCostUsd)))
    const childTurn = report.byTurn.find((entry) => entry.branchId === 'child')
    assert.equal(childTurn.samples, 2)
    assert.equal(childTurn.unpricedSamples, 1)
    assert.ok(childTurn.estimatedCostUsd > 0, 'priced samples contribute their estimate; unpriced samples contribute no dollars')
    assert.equal(report.coverage.unattributedSamples, 0)
    assert.equal(JSON.stringify(report).includes('PRIVATE TURN TEXT'), false)
    assert.ok(report.privacy.fields.includes('turn'))
  })

  it('aggregates outcomes, failures, retry scheduling and observed stream spans without keeping raw error or stream text', () => {
    const failure = {
      kind: 'error',
      failure: { message: 'SECRET ERROR BODY', code: 'RATE_LIMITED', status: 429, requestId: 'req-secret' },
    }
    const events = [
      { type: 'assistant/attempt', time: NOW - 3000, data: { turn: 1, step: 2, stream: [
        { type: 'chunk', time: NOW - 3600, chunk: { type: 'finish', reason: failure } },
      ] } },
      { type: 'llm/retry', time: NOW - 2900, data: {
        retryId: 'retry-1', turn: 1, step: 2, provider: 'provider-a', policyKey: 'SECRET POLICY',
        retry: 1, maxRetries: 2, delayMs: 1500,
        failure: { message: 'SECRET RETRY FAILURE', code: 'RATE_LIMITED', status: 429 },
      } },
      { type: 'llm/retry-started', time: NOW - 1300, data: { retryId: 'retry-1', turn: 1, step: 2, retry: 1 } },
      { type: 'assistant/message', time: NOW - 1000, data: { turn: 1, step: 2, interrupted: true,
        message: { role: 'assistant', content: [{ type: 'text', text: 'SECRET INTERRUPTED TEXT' }],
          source: { provider: 'provider-a', model: 'model-a' } },
        stream: [{ type: 'chunk', time: NOW - 1600, chunk: { type: 'usage', usage: usage(2, 1) } }],
        usage: usage(2, 1) } },
      { type: 'assistant/message', time: NOW - 200, data: { turn: 1, step: 2,
        message: { role: 'assistant', content: [{ type: 'text', text: 'SECRET SUCCESS TEXT' }],
          source: { provider: 'provider-a', model: 'model-a' } },
        stream: [{ type: 'chunk', time: NOW - 700, chunk: { type: 'usage', usage: usage(8, 2) } }],
        usage: usage(8, 2) } },
      { type: 'assistant/attempt', time: NOW - 50, data: { turn: 2, step: 1, stream: [
        { type: 'chunk', time: NOW - 450, chunk: { type: 'finish', reason: { kind: 'stop' } } },
      ] } },
    ]
    const report = summarizeSessionUsage([{ id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events }],
      { targetId: 'root', now: NOW, rateOf: () => ({ free: true, base: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, tiers: [] }) })
    assert.deepEqual(report.analytics.outcomes, { total: 4, success: 1, failed: 1, aborted: 1, unknown: 1, successRate: 0.25 })
    assert.deepEqual(report.analytics.errors, [{ code: 'RATE_LIMITED', status: 429, samples: 1 }])
    assert.equal(report.analytics.retries.scheduled, 1)
    assert.equal(report.analytics.retries.started, 1)
    assert.equal(report.analytics.retries.totalScheduledDelayMs, 1500)
    assert.equal(report.analytics.retries.delaySamples, 1)
    assert.equal(report.analytics.retries.maxScheduledDelayMs, 1500)
    assert.equal(report.analytics.retries.totalActualWaitMs, 1600)
    assert.equal(report.analytics.retries.actualWaitSamples, 1)
    assert.equal(report.analytics.retries.maxActualWaitMs, 1600)
    assert.deepEqual(report.analytics.retries.byProvider.map((entry) => ({
      provider: entry.provider, scheduled: entry.scheduled, started: entry.started,
      delay: entry.totalScheduledDelayMs, wait: entry.totalActualWaitMs,
    })), [{ provider: 'provider-a', scheduled: 1, started: 1, delay: 1500, wait: 1600 }])
    assert.deepEqual(report.analytics.retries.byFailure, [{ code: 'RATE_LIMITED', status: 429, samples: 1 }])
    assert.deepEqual(report.analytics.streamSpan, {
      samples: 4, totalMs: 2100, maxMs: 600, averageMs: 525,
      note: 'Observed span from the earliest persisted stream-record timestamp to the terminal event time; it is not full request latency or time-to-first-token.',
    })
    assert.equal(report.totals.totalTokens, 13, 'outcome/retry events without usage never invent tokens')
    assert.equal(JSON.stringify(report).includes('SECRET'), false, 'messages, failure bodies, policy keys and stream text are never retained')
  })

  it('sanitizes malformed failure codes/statuses from malformed logs', () => {
    const observation = outcomeObservationFromEvent({
      type: 'assistant/attempt', time: 1000,
      data: { stream: [{ type: 'chunk', time: 500, chunk: { type: 'finish', reason: {
        kind: 'error', failure: { message: 'SECRET', code: 'bad code!', status: 99 },
      } } }] },
    })
    assert.deepEqual(observation, { category: 'outcome', time: 1000, outcome: 'failed', errorCode: 'UNKNOWN', streamSpanMs: 500 })
    assert.equal(outcomeObservationFromEvent({ type: 'llm/retry', data: { failure: { code: 'x'.repeat(80), status: 600 } } }).errorCode, 'UNKNOWN')
    assert.equal(outcomeObservationFromEvent({ type: 'llm/retry', data: { provider: 'p', delayMs: -1 } }).delayMs, undefined)
  })

  it('buckets outcomes, failures, retries and observed stream spans by UTC day', () => {
    const first = NOW - 2 * DAY
    const events = [
      { type: 'assistant/message', time: first, data: { turn: 1, step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: 'SECRET DAY ONE' }],
          source: { provider: 'p', model: 'm' } },
        stream: [{ type: 'chunk', time: first - 200, chunk: { type: 'usage', usage: usage(8, 2) } }],
        usage: usage(8, 2) } },
      { type: 'assistant/attempt', time: NOW - 3000, data: { turn: 2, step: 1, stream: [
        { type: 'chunk', time: NOW - 3600, chunk: { type: 'finish', reason: {
          kind: 'error', failure: { message: 'SECRET DAY TWO ERROR', code: 'RATE_LIMITED', status: 429 },
        } } },
      ] } },
      { type: 'llm/retry', time: NOW - 2900, data: {
        retryId: 'day-retry', turn: 2, step: 1, provider: 'p', retry: 1, delayMs: 1500,
        failure: { message: 'SECRET RETRY BODY', code: 'RATE_LIMITED', status: 429 },
      } },
      { type: 'llm/retry-started', time: NOW - 1300, data: { retryId: 'day-retry', turn: 2, step: 1, retry: 1 } },
    ]
    const report = summarizeSessionUsage([{ id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events }],
      { targetId: 'root', now: NOW, rateOf: () => ({ free: true, base: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, tiers: [] }) })
    assert.deepEqual(report.analytics.byDay.map((entry) => entry.date), ['2026-12-24', '2026-12-26'])
    const firstDay = report.analytics.byDay[0]
    assert.deepEqual(firstDay.outcomes, { total: 1, success: 1, failed: 0, aborted: 0, unknown: 0, successRate: 1 })
    assert.deepEqual(firstDay.errors, [])
    assert.deepEqual(firstDay.retries, {
      scheduled: 0, started: 0, delaySamples: 0, totalScheduledDelayMs: 0, maxScheduledDelayMs: 0,
      actualWaitSamples: 0, totalActualWaitMs: 0, maxActualWaitMs: 0, byProvider: [], byFailure: [],
    })
    assert.deepEqual(firstDay.streamSpan, { samples: 1, totalMs: 200, maxMs: 200, averageMs: 200 })
    assert.equal('note' in firstDay.streamSpan, false)
    const secondDay = report.analytics.byDay[1]
    assert.deepEqual(secondDay.outcomes, { total: 1, success: 0, failed: 1, aborted: 0, unknown: 0, successRate: 0 })
    assert.deepEqual(secondDay.errors, [{ code: 'RATE_LIMITED', status: 429, samples: 1 }])
    assert.equal(secondDay.retries.scheduled, 1)
    assert.equal(secondDay.retries.started, 1)
    assert.equal(secondDay.retries.totalScheduledDelayMs, 1500)
    assert.equal(secondDay.retries.totalActualWaitMs, 1600)
    assert.deepEqual(secondDay.retries.byProvider.map((entry) => [entry.provider, entry.scheduled, entry.started]), [['p', 1, 1]])
    assert.deepEqual(secondDay.retries.byFailure, [{ code: 'RATE_LIMITED', status: 429, samples: 1 }])
    assert.deepEqual(secondDay.streamSpan, { samples: 1, totalMs: 600, maxMs: 600, averageMs: 600 })
    assert.equal(JSON.stringify(report.analytics.byDay).includes('SECRET'), false)
    assert.deepEqual(report.analytics.outcomes, { total: 2, success: 1, failed: 1, aborted: 0, unknown: 0, successRate: 0.5 })
  })

  it('publishes date-tagged model, kind, turn and branch rows for range aggregation', () => {
    const first = NOW - 2 * DAY
    const report = summarizeSessionUsage([{
      id: 'root', role: 'main', header: { origin: 'main' }, inheritedEventCount: 0, events: [
        { type: 'assistant/message', time: first, data: { turn: 1, step: 1,
          message: { role: 'assistant', content: [{ type: 'text', text: 'SECRET FIRST DAY' }],
            source: { provider: 'p1', model: 'model-one' } },
          stream: [], usage: usage(8, 2) } },
        { type: 'compaction/summary', time: NOW - 1000, data: { turn: 2, provider: 'p2', model: 'model-two',
          usage: usage(20, 10), summary: [{ type: 'text', text: 'SECRET SECOND DAY' }], shadowedTokenCount: 10 } },
      ],
    }], { targetId: 'root', now: NOW,
      rateOf: () => ({ free: true, base: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, tiers: [] }) })
    assert.equal(report.byDayModel.length, 2)
    assert.deepEqual(report.byDayModel.map((entry) => [entry.date, entry.provider, entry.model, entry.totalTokens]),
      [['2026-12-24', 'p1', 'model-one', 10], ['2026-12-26', 'p2', 'model-two', 30]])
    assert.deepEqual(report.byDayKind.map((entry) => [entry.date, entry.kind, entry.totalTokens]),
      [['2026-12-24', 'assistant', 10], ['2026-12-26', 'compaction', 30]])
    assert.deepEqual(report.byDayTurn.map((entry) => [entry.date, entry.branchId, entry.turn, entry.totalTokens]),
      [['2026-12-24', 'root', 1, 10], ['2026-12-26', 'root', 2, 30]])
    assert.deepEqual(report.byDayBranch.map((entry) => [entry.date, entry.id, entry.role, entry.totalTokens]),
      [['2026-12-24', 'root', 'main', 10], ['2026-12-26', 'root', 'main', 30]])
    assert.deepEqual(report.byDayBranch.map((entry) => [entry.events, entry.unreportedCalls]),
      [[1, 0], [1, 0]])
    assert.equal(report.byDayModel.every((entry) => entry.samples === 1 && entry.unpricedSamples === 0), true)
    assert.equal(JSON.stringify({ byDayModel: report.byDayModel, byDayKind: report.byDayKind,
      byDayTurn: report.byDayTurn, byDayBranch: report.byDayBranch }).includes('SECRET'), false)
  })

  it('attributes timed branch events and unreported calls to their UTC day without inventing samples', () => {
    const first = NOW - 2 * DAY
    const second = NOW - DAY
    const inherited = assistant(first - DAY, 'inherited/provider', 'old', usage(9, 9))
    const report = summarizeSessionUsage([{
      id: 'root', role: 'main', header: {}, inheritedEventCount: 1, events: [
        inherited,
        { type: 'turn/start', time: first, data: {} },
        { type: 'assistant/message', time: first, data: { turn: 1,
          message: { source: { provider: 'p', model: 'm' } }, stream: [] } },
        assistant(second, 'p', 'm', usage(2, 3)),
        { type: 'assistant/message', data: { turn: 3,
          message: { source: { provider: 'p', model: 'm' } }, stream: [] } },
      ],
    }], { targetId: 'root', now: NOW })

    assert.deepEqual(report.byDayBranch.map((entry) => [entry.date, entry.events, entry.unreportedCalls,
      entry.samples, entry.totalTokens]),
    [['2026-12-24', 2, 1, 0, 0], ['2026-12-25', 1, 0, 1, 5]])
    assert.equal(report.byDayBranch[0].share, 0, 'an event-only day has zero token share, not an invented sample')
    assert.equal(report.coverage.unreportedCalls, 2, 'timed and untimed missing usage both remain in coverage')
    assert.equal(report.branches[0].unreportedCalls, 2)
    assert.equal(report.totals.samples, 1, 'unreported calls are never counted as usage samples')
    assert.deepEqual(report.byDay.map((entry) => entry.date), ['2026-12-25'],
      'event-only days are kept out of the byDay token/cost ledger')
  })

  it('buckets timestamped usage by UTC hour and opt-in minute rows without inventing untimed entries', () => {
    const flat = { free: false, base: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }, tiers: [] }
    const first = Date.UTC(2026, 11, 26, 12, 34, 56, 123)
    const second = Date.UTC(2026, 11, 26, 12, 59, 0)
    const third = Date.UTC(2026, 11, 26, 13, 2, 3)
    const events = [
      assistant(first, 'commandcode-goat-autosync', 'priced-model', usage(10, 5)),
      assistant(second, 'commandcode-goat-autosync', 'unpriced-model', usage(2, 1)),
      assistant(third, 'commandcode-goat-autosync', 'priced-model', usage(4, 2)),
      { type: 'assistant/message', data: { turn: 1, step: 1,
        message: { role: 'assistant', source: { provider: 'commandcode-goat-autosync', model: 'priced-model' } },
        stream: [], usage: usage(99, 99) } },
    ]
    const snapshots = [{ id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events }]
    const options = { targetId: 'root', now: NOW, rateOf: (model) => model === 'priced-model' ? flat : undefined }
    const report = summarizeSessionUsage(snapshots, options)
    assert.deepEqual(report.byHour.map((entry) => [entry.hour, entry.totalTokens, entry.samples, entry.unpricedSamples]),
      [['2026-12-26T12:00Z', 18, 2, 1], ['2026-12-26T13:00Z', 6, 1, 0]])
    assert.ok(Math.abs(report.byHour[0].estimatedCostUsd - 15e-6) < 1e-12)
    assert.equal(report.byHour[0].samples, 2)
    assert.equal(report.byHour[0].unpricedSamples, 1)
    assert.equal(report.byHour[0].share, 18 / 222, 'share is relative to all tokens, including untimed samples')
    assert.equal('byMinute' in report, false, 'minute buckets are opt-in so the default bridge report stays small')
    assert.equal(report.byHour.reduce((total, entry) => total + entry.totalTokens, 0), 24,
      'the untimed sample never enters an hourly row')

    const withMinutes = summarizeSessionUsage(snapshots, { ...options, includeMinuteBuckets: true })
    assert.deepEqual(withMinutes.byMinute.map((entry) => [entry.minute, entry.totalTokens, entry.samples, entry.unpricedSamples]), [
      ['2026-12-26T12:34Z', 15, 1, 0],
      ['2026-12-26T12:59Z', 3, 1, 1],
      ['2026-12-26T13:02Z', 6, 1, 0],
    ])
    assert.ok(Math.abs(withMinutes.byMinute[0].estimatedCostUsd - 15e-6) < 1e-12)
    assert.equal(withMinutes.byMinute[1].estimatedCostUsd, 0, 'unpriced minute contributes no invented cost')
    assert.equal(withMinutes.byMinute[1].unpricedSamples, 1)
    assert.equal(withMinutes.byHour.length, 2, 'enabling minute rows keeps hourly rows too')
    assert.equal(withMinutes.byMinute[0].share, 15 / 222)

    const withoutHours = summarizeSessionUsage(snapshots, { ...options, includeHourBuckets: false })
    assert.equal('byHour' in withoutHours, false)
    assert.equal(JSON.stringify(report).includes('secret'), false)
  })

  it('ignores unrepresentable timestamps in time buckets while keeping their usage in totals', () => {
    const report = summarizeSessionUsage([{
      id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events: [
        assistant(9e15, 'commandcode-goat-autosync', 'm', usage(1, 1)),
        assistant(NOW, 'commandcode-goat-autosync', 'm', usage(2, 2)),
      ],
    }], { targetId: 'root', now: NOW })
    assert.equal(report.totals.totalTokens, 6)
    assert.deepEqual(report.byDay.map((entry) => entry.date), ['2026-12-26'])
    assert.deepEqual(report.byHour.map((entry) => entry.hour), ['2026-12-26T12:00Z'])
    assert.equal(report.byHour[0].totalTokens, 4)
    assert.equal(report.timeRange.from, NOW)
    assert.equal(report.timeRange.to, NOW)
  })

  it('bounds opt-in minute rows and reports the omitted tail without affecting totals', () => {
    const total = MAX_MINUTE_BUCKETS + 3
    const start = NOW - total * 60_000
    const events = Array.from({ length: total }, (_, index) => (
      assistant(start + index * 60_000, 'commandcode-goat-autosync', 'bounded-model', usage(1, 0))
    ))
    const report = summarizeSessionUsage([{
      id: 'root', role: 'main', header: {}, inheritedEventCount: 0, events,
    }], { targetId: 'root', now: start + total * 60_000, includeMinuteBuckets: true })

    assert.equal(report.byMinute.length, MAX_MINUTE_BUCKETS)
    assert.equal(report.byMinute[0].minute, new Date(start + 3 * 60_000).toISOString().slice(0, 16) + 'Z')
    assert.equal(report.byMinute.at(-1).minute, new Date(start + (total - 1) * 60_000).toISOString().slice(0, 16) + 'Z')
    assert.deepEqual(report.minuteBuckets, { limit: MAX_MINUTE_BUCKETS, total, omitted: 3 })
    assert.equal(report.totals.totalTokens, total, 'capping minute rows never changes the usage totals')
    assert.equal(report.coverage.complete, true)
    assert.ok(JSON.stringify(report).length < 1024 * 1024, 'the opt-in minute payload stays bounded')
  })
})
