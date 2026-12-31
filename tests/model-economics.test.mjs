import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  dealStateAt, estimateUsageCostUsd, formatQuotaMultiplier, PRICING_REFRESH_COOLDOWN_MS,
  pricingFreshness, pricingRefreshDecision, pricingSnapshot, quotaBurnRate, ratesAt, TYPICAL_TURN,
} from '../lib/model-economics.js'
import { modelPlanValue } from '../lib/dollar-equivalents.js'

const entry = {
  name: 'DeepSeek V4.1 Flash 1214 (latest)', intelligenceIndex: 40.6,
  inputCost: 0.15, outputCost: 0.6, cacheReadCost: 0.003, cacheWriteCost: null,
  tiers: [{ rates: { input: 0.15, output: 0.6, cacheRead: 0.003 } }],
  timeOfDay: {
    effective: '2026-08-16T16:00:00Z',
    peak: { input: 0.3, output: 1.2, cacheRead: 0.006 },
    offPeak: { input: 0.15, output: 0.6, cacheRead: 0.003 },
    windows: '01–04 & 06–10 UTC, Mon–Fri',
  },
}
const MONDAY_PEAK = Date.UTC(2026, 11, 21, 2, 30)
const MONDAY_OFFPEAK = Date.UTC(2026, 11, 21, 5, 0)
const SATURDAY = Date.UTC(2026, 11, 26, 2, 30)

describe('Command Code model economics', () => {
  it('normalises official catalog prices including missing cache rates and time-of-day schedules', () => {
    const pricing = pricingSnapshot(entry)
    assert.equal(pricing.base.input, 0.15)
    assert.equal(pricing.base.cacheWrite, 0.15, 'unstated cache write falls back to input, never zero')
    assert.equal(pricing.free, false)
    assert.equal(pricing.intelligenceIndex, 40.6)
    assert.equal(ratesAt(pricing, { at: MONDAY_PEAK }).isPeak, true)
    const persisted = JSON.parse(JSON.stringify(pricing))
    assert.equal(Array.isArray(persisted.peak.schedule.days), true, 'persisted schedules keep weekdays as JSON data')
    assert.equal(ratesAt(persisted, { at: MONDAY_PEAK }).isPeak, true, 'persisted schedules survive a JSON reload')
    const legacy = structuredClone(pricing)
    legacy.peak.schedule.days = {}
    assert.equal(ratesAt(legacy, { at: MONDAY_PEAK }).isPeak, true, 'older snapshots with serialized Set objects reparse windows')
    assert.equal(ratesAt(pricing, { at: MONDAY_OFFPEAK }).isPeak, false)
    assert.equal(ratesAt(pricing, { at: SATURDAY }).isPeak, false)
    assert.equal(ratesAt(pricing, { at: Date.UTC(2026, 7, 1) }).peakSchedule, undefined, 'before effective date the base schedule applies')
    assert.equal(pricingSnapshot({ name: 'unpriced' }), undefined)
    assert.deepEqual(TYPICAL_TURN, { inputTokens: 1000, cacheReadTokens: 44000, outputTokens: 450 })
  })

  it('preserves structured deal labels, discounts, terms and required plan without inventing an expiry', () => {
    const pricing = pricingSnapshot({
      name: 'Discounted Model', inputCost: 0.5, outputCost: 2, cacheReadCost: 0.1, minPlanName: 'Pro',
      deal: { label: '50% off', free: false, discountPercent: 50, term: 'until further notice' },
    })
    assert.deepEqual(pricing.deal, {
      label: '50% off', free: false, discountPercent: 50, term: 'until further notice',
    })
    assert.equal(pricing.requiredPlan, 'Pro')
    assert.equal('expiresAt' in pricing.deal, false, 'free-text term is not turned into a fabricated countdown')
    const freeDeal = pricingSnapshot({
      inputCost: 0, outputCost: 0, cacheReadCost: 0, cacheWriteCost: 0,
      deal: { label: 'Free', free: true, discountPercent: 100, term: 'while the stealth preview lasts' },
    })
    assert.deepEqual(freeDeal.deal, {
      label: 'Free', free: true, discountPercent: 100, term: 'while the stealth preview lasts',
    })
    for (const deal of [null, {}, { label: '   ' }, { free: false, discountPercent: '50' }, []]) {
      assert.equal(pricingSnapshot({ inputCost: 1, outputCost: 1, deal }).deal, undefined)
    }
    const malformed = pricingSnapshot({
      inputCost: 1, outputCost: 1, minPlanName: '  ', deal: { label: '  ', free: false, discountPercent: 200 },
    })
    assert.equal(malformed.deal, undefined)
    assert.equal('requiredPlan' in malformed, false)
  })

  it('computes the next peak/off-peak switch and treats missing or over-age snapshots as stale', () => {
    const pricing = pricingSnapshot(entry)
    assert.equal(ratesAt(pricing, { at: MONDAY_PEAK }).nextPeakChangeAt, Date.UTC(2026, 11, 21, 4, 0))
    assert.equal(ratesAt(pricing, { at: MONDAY_OFFPEAK }).nextPeakChangeAt, Date.UTC(2026, 11, 21, 6, 0))
    assert.equal(ratesAt(pricing, { at: SATURDAY }).nextPeakChangeAt, Date.UTC(2026, 11, 28, 1, 0),
      'weekend off-peak points to Monday 01:00 UTC')
    assert.equal(ratesAt(pricing, { at: Date.UTC(2026, 7, 1) }).nextPeakChangeAt, undefined,
      'before the effective time the peak schedule is not active')
    assert.equal(quotaBurnRate(pricing, { monthlyValue: 100, at: MONDAY_PEAK }).nextPeakChangeAt,
      Date.UTC(2026, 11, 21, 4, 0))
    assert.equal(ratesAt(pricingSnapshot({ inputCost: 1, outputCost: 1 }), { at: MONDAY_PEAK }).nextPeakChangeAt, undefined)

    const captured = Date.UTC(2026, 11, 1, 12, 0, 0)
    const day = 24 * 60 * 60 * 1000
    const boundary = pricingFreshness(captured, { now: captured + 14 * day })
    assert.equal(boundary.stale, false)
    assert.equal(boundary.ageDays, 14)
    assert.equal(boundary.maxAgeDays, 14)
    assert.equal(pricingFreshness(captured, { now: captured + 14 * day + 1 }).stale, true)
    for (const missing of [undefined, null, 0, Number.NaN, '2026-12-01']) {
      assert.equal(pricingFreshness(missing).stale, true)
      assert.equal(pricingFreshness(missing).ageDays, null)
    }
  })

  it('computes the reference-style quota burn rate from per-token prices and the model monthly value', () => {
    const pricing = pricingSnapshot(entry)
    const offpeak = quotaBurnRate(pricing, { monthlyValue: 100, at: MONDAY_OFFPEAK })
    assert.ok(Math.abs(offpeak.multiplier - 0.276) < 1e-12)
    assert.ok(Math.abs(offpeak.baseMultiplier - 0.276) < 1e-12)
    assert.ok(Math.abs(offpeak.peakMultiplier - 0.552) < 1e-12)
    assert.equal(offpeak.isPeak, false)
    assert.equal(offpeak.peakKnown, true)
    const goOffpeak = quotaBurnRate(pricing, { monthlyValue: modelPlanValue('go', undefined, entry.name), at: MONDAY_OFFPEAK })
    assert.ok(Math.abs(goOffpeak.multiplier - 2.76) < 1e-12, 'Go has its own official monthly credits table and quota rate')
    const peak = quotaBurnRate(pricing, { monthlyValue: 100, at: MONDAY_PEAK })
    assert.ok(Math.abs(peak.multiplier - 0.552) < 1e-12, 'current burn rate follows the active peak')
    assert.ok(Math.abs(peak.baseMultiplier - 0.276) < 1e-12, 'off-peak remains the stable cheapness comparison')
    assert.equal(peak.isPeak, true)
    assert.equal(quotaBurnRate(pricing, { monthlyValue: undefined, at: MONDAY_OFFPEAK }), undefined)
    assert.equal(quotaBurnRate(pricingSnapshot({ inputCost: 0, outputCost: 0, cacheReadCost: 0 }), { monthlyValue: 100 }).kind, 'free')
  })

  it('formats multipliers at the same precision as dsh-opencode-go', () => {
    assert.deepEqual([0, 0.003, 0.2, 0.276, 0.552, 1.254, 12.34, 123.4].map(formatQuotaMultiplier),
      ['0×', '<0.01×', '0.20×', '0.28×', '0.55×', '1.25×', '12.3×', '123×'])
    assert.equal(formatQuotaMultiplier(undefined), '')
  })

  it('selects published long-context tiers and estimates real usage at the event time', () => {
    const qwen = pricingSnapshot({
      name: 'Qwen 3.7 Plus',
      inputCost: 0.5, outputCost: 3, cacheReadCost: 0.1,
      tiers: [
        { context: '≤ 256K', rates: { input: 0.5, output: 3, cacheRead: 0.1 } },
        { context: '> 256K', rates: { input: 2, output: 6, cacheRead: 0.2 } },
      ],
    })
    const short = estimateUsageCostUsd(qwen, { inputTokens: 100000, cacheReadTokens: 0, outputTokens: 1000 }, { at: MONDAY_OFFPEAK })
    const long = estimateUsageCostUsd(qwen, { inputTokens: 300000, cacheReadTokens: 0, outputTokens: 1000 }, { at: MONDAY_OFFPEAK })
    assert.ok(Math.abs(short.usd - (100000 * 0.5 + 1000 * 3) / 1e6) < 1e-12)
    assert.ok(Math.abs(long.usd - (300000 * 2 + 1000 * 6) / 1e6) < 1e-12)
    const deepseek = pricingSnapshot(entry)
    const off = estimateUsageCostUsd(deepseek, { inputTokens: 1000, cacheReadTokens: 44000, cacheWriteTokens: 0, outputTokens: 450 }, { at: MONDAY_OFFPEAK })
    const peak = estimateUsageCostUsd(deepseek, { inputTokens: 1000, cacheReadTokens: 44000, cacheWriteTokens: 0, outputTokens: 450 }, { at: MONDAY_PEAK })
    assert.ok(Math.abs(off.usd - 0.000552) < 1e-12)
    assert.ok(Math.abs(peak.usd - 0.001104) < 1e-12)
    assert.equal(estimateUsageCostUsd(deepseek, { inputTokens: -1, outputTokens: 1 }), undefined)
    assert.equal(estimateUsageCostUsd(undefined, { inputTokens: 1, outputTokens: 1 }), undefined)
  })

  it('reads each model monthly allowance from the dated official plan tables', () => {
    assert.equal(modelPlanValue('go', undefined, 'DeepSeek V4.1 Flash 1214 (latest)'), 10)
    assert.equal(modelPlanValue('go', undefined, 'Not a listed Go model'), 6)
    assert.equal(modelPlanValue('goat', undefined, 'DeepSeek V4.1 Flash 1214 (latest)'), 100)
    assert.equal(modelPlanValue('pro', undefined, 'DeepSeek V4.1 Flash 1214 (latest)'), 110)
    assert.equal(modelPlanValue('max', { monthly: 300 }, 'DeepSeek V4.1 Flash 1214 (latest)'), 300)
    assert.equal(modelPlanValue('max', { monthly: 150 }, 'DeepSeek V4.1 Flash 1214 (latest)'), 150)
    assert.equal(modelPlanValue('goat', undefined, 'Not a model'), undefined)
  })

  it('preserves an explicit machine-readable deal expiry and never infers one from free text', () => {
    const expiresAt = Date.UTC(2026, 11, 31, 23, 59, 0)
    const iso = pricingSnapshot({
      inputCost: 0.5, outputCost: 2,
      deal: { label: '50% off', free: false, discountPercent: 50, term: 'until Dec 31', expiresAt: '2026-12-31T23:59:00Z' },
    })
    assert.equal(iso.deal.expiresAt, expiresAt)
    const offset = pricingSnapshot({
      inputCost: 0.5, outputCost: 2,
      deal: { label: '50% off', expiresAt: '2027-01-01T07:59:00+08:00' },
    })
    assert.equal(offset.deal.expiresAt, expiresAt)
    const numeric = pricingSnapshot({ inputCost: 1, outputCost: 1, deal: { expiresAt } })
    assert.equal(numeric.deal.expiresAt, expiresAt)
    for (const invalid of ['2026-12-31', '2026-02-30T10:00:00Z', 'tomorrow 10:00', '2026-12-31T24:00:00Z',
      '2026-12-31T23:59:00', -1, 0, 9e15, 'not-a-date']) {
      const snap = pricingSnapshot({
        inputCost: 1, outputCost: 1,
        deal: { label: '50% off', term: 'until 2027-01-01T00:00:00Z', expiresAt: invalid },
      })
      assert.equal('expiresAt' in snap.deal, false, `${JSON.stringify(invalid)} must not become an expiry`)
    }
    const prose = pricingSnapshot({
      inputCost: 1, outputCost: 1, deal: { label: '50% off', term: 'until 2026-12-31T23:59:00Z' },
    })
    assert.equal('expiresAt' in prose.deal, false, 'free-text terms are never parsed into a timestamp')

    assert.deepEqual(dealStateAt({ expiresAt }, { at: expiresAt - 1 }),
      { expiryKnown: true, expiresAt, active: true, expired: false, remainingMs: 1 })
    assert.deepEqual(dealStateAt({ expiresAt }, { at: expiresAt }),
      { expiryKnown: true, expiresAt, active: false, expired: true }, 'the expiry instant itself is already expired')
    assert.deepEqual(dealStateAt({ term: 'until 2027' }, { at: 0 }),
      { expiryKnown: false, active: undefined, expired: undefined })
    assert.deepEqual(dealStateAt({ expiresAt }, { at: Number.NaN }),
      { expiryKnown: true, expiresAt, active: undefined, expired: undefined })
    assert.equal(dealStateAt(null), undefined)
  })

  it('decides stale snapshot refreshes from explicit timestamps without assuming any expiry', () => {
    const captured = Date.UTC(2026, 11, 1, 12, 0, 0)
    const day = 24 * 60 * 60 * 1000
    assert.deepEqual(pricingRefreshDecision({ capturedAt: captured, now: captured + 14 * day }), {
      stale: false, ageDays: 14, maxAgeDays: 14, action: 'none', reason: 'fresh',
    })
    const staleAt = captured + 14 * day + 1
    const due = pricingRefreshDecision({ capturedAt: captured, now: staleAt })
    assert.equal(due.action, 'refresh')
    assert.equal(due.reason, 'stale')
    assert.equal(due.stale, true)
    assert.equal(due.ageDays, 14 + 1 / day)
    assert.equal(due.dueAt, staleAt)
    assert.equal(pricingRefreshDecision({
      capturedAt: captured, now: staleAt, lastAttemptAt: staleAt - PRICING_REFRESH_COOLDOWN_MS,
    }).action, 'refresh', 'a full cooldown elapsed allows another attempt')
    const cooling = pricingRefreshDecision({
      capturedAt: captured, now: staleAt, lastAttemptAt: staleAt - PRICING_REFRESH_COOLDOWN_MS + 1,
    })
    assert.equal(cooling.action, 'wait')
    assert.equal(cooling.reason, 'cooldown')
    assert.equal(cooling.nextAttemptAt, staleAt + 1)
    const inFlight = pricingRefreshDecision({
      capturedAt: captured, now: staleAt, inFlight: true, lastAttemptAt: staleAt - 1000,
    })
    assert.equal(inFlight.action, 'wait')
    assert.equal(inFlight.reason, 'in-flight')
    assert.equal(pricingRefreshDecision({ capturedAt: captured, now: captured + 1, inFlight: true }).action, 'none')
    const missing = pricingRefreshDecision({ capturedAt: null, now: staleAt })
    assert.equal(missing.action, 'refresh')
    assert.equal(missing.reason, 'missing-capture-time')
    assert.equal(missing.ageDays, null)
    assert.equal(missing.dueAt, staleAt)
    assert.equal(pricingRefreshDecision({
      capturedAt: captured, now: staleAt, lastAttemptAt: staleAt, cooldownMs: 0,
    }).action, 'refresh', 'zero cooldown disables the wait')
    assert.equal(pricingRefreshDecision({
      capturedAt: captured, now: staleAt, lastAttemptAt: staleAt + 1,
    }).action, 'refresh', 'a future lastAttemptAt is ignored')
    assert.equal(pricingRefreshDecision({ capturedAt: captured, now: captured + 2 * day, maxAgeDays: 1 }).action, 'refresh')
    assert.equal(pricingRefreshDecision({ capturedAt: captured, now: Number.NaN }), undefined)
  })

  it('keeps unrecognised, missing or holiday-qualified peak schedules unknown instead of assuming off-peak', () => {
    const base = {
      name: 'Scheduled model', inputCost: 1, outputCost: 2,
      timeOfDay: {
        effective: '2026-08-16T16:00:00Z',
        peak: { input: 2, output: 4 }, offPeak: { input: 0.5, output: 1 },
      },
    }
    for (const windows of [undefined, 'weekdays 09:00–17:00 local time', '01–04 UTC, Mon–Fri except holidays']) {
      const pricing = pricingSnapshot({ ...base, timeOfDay: { ...base.timeOfDay, windows } })
      assert.equal(pricing.peak.schedule, undefined, `${String(windows)} stays unknown`)
      const selected = ratesAt(pricing, { at: MONDAY_PEAK })
      assert.equal(selected.peakSchedule, undefined)
      assert.equal(selected.isPeak, false)
      assert.equal(selected.nextPeakChangeAt, undefined)
      assert.deepEqual(selected.rates, pricing.base, 'unknown time rule uses base rates, never off-peak or peak')
      const estimate = estimateUsageCostUsd(pricing, { inputTokens: 1000, cacheReadTokens: 0, outputTokens: 1000 }, { at: MONDAY_PEAK })
      assert.equal(estimate.peakKnown, false)
      assert.ok(Math.abs(estimate.usd - 0.003) < 1e-12)
      const burn = quotaBurnRate(pricing, { monthlyValue: 100, at: MONDAY_PEAK })
      assert.equal(burn.isPeak, false)
      assert.equal(burn.peakKnown, false)
      assert.equal(burn.multiplier, burn.baseMultiplier)
    }
    const withException = pricingSnapshot({ ...base, timeOfDay: { ...base.timeOfDay, windows: '01–04 UTC, Mon–Fri except holidays' } })
    const withoutException = pricingSnapshot({ ...base, timeOfDay: { ...base.timeOfDay, windows: '01–04 UTC, Mon–Fri' } })
    assert.equal(withoutException.peak.schedule.days.has(1), true, 'plain Mon–Fri schedule remains parseable')
    assert.equal(withoutException.peak.schedule.days.has(6), false)
    assert.equal(withException.peak.schedule, undefined)
  })
})
