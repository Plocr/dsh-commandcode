import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { evaluateAlerts } from '../lib/account-notifications.js'

import {
  creditLines,
  describeUsage,
  fetchUsageReport,
  formatCredits,
  formatDollars,
  formatDuration,
  localStamp,
  planNameOf,
  usageHeaders,
  windowPercent,
} from '../lib/usage.js'

const BASE = 'https://api.commandcode.ai'

describe('Node 20 cancellation compatibility', () => {
  it('keeps the request timeout when AbortSignal.any is unavailable', async () => {
    const originalAny = Object.getOwnPropertyDescriptor(AbortSignal, 'any')
    const originalTimeout = AbortSignal.timeout
    const originalFetch = globalThis.fetch
    const caller = new AbortController()
    const reason = new DOMException('deadline reached', 'TimeoutError')
    let requests = 0
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true })
    AbortSignal.timeout = () => {
      const deadline = new AbortController()
      deadline.abort(reason)
      return deadline.signal
    }
    globalThis.fetch = async (_url, { signal }) => {
      requests += 1
      assert.notEqual(signal, caller.signal)
      assert.equal(signal.aborted, true)
      assert.equal(signal.reason, reason)
      throw signal.reason
    }
    try {
      const report = await fetchUsageReport('fake-key', BASE, caller.signal)
      assert.ok(requests > 0)
      assert.ok(report.failures.length > 0)
      assert.equal(caller.signal.aborted, false)
    } finally {
      if (originalAny) Object.defineProperty(AbortSignal, 'any', originalAny)
      else delete AbortSignal.any
      AbortSignal.timeout = originalTimeout
      globalThis.fetch = originalFetch
    }
  })

  it('does not issue network calls after caller cancellation', async () => {
    const originalFetch = globalThis.fetch
    const caller = new AbortController()
    caller.abort()
    let requests = 0
    globalThis.fetch = async () => { requests += 1; throw new Error('unexpected fetch') }
    try {
      const report = await fetchUsageReport('fake-key', BASE, caller.signal)
      assert.equal(requests, 0)
      assert.ok(report.failures.length > 0)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

const HEALTHY = {
  '/alpha/whoami': { user: { id: 'u1', name: 'Ada', userName: 'ada' }, org: { id: 'org 1' } },
  '/alpha/usage/summary': {
    totalCount: 40,
    completedCount: 38,
    failedCount: 2,
    successRate: 0.95,
    totalCost: 1.2345,
    totalTokensIn: 1_200_000,
    totalTokensOut: 34_000,
    totalCredits: 500,
    periodBasis: 'billing-period',
  },
  '/alpha/billing/credits': {
    credits: { monthlyCredits: 1000, purchasedCredits: 250, freeCredits: 5, planId: 'individual-goat' },
    windowLimits: {
      fiveHour: { used: 12, cap: 60, exceeded: false, resetAt: 1_800_000_000 },
      weekly: { used: 61, cap: 60, exceeded: true, resetAt: 1_800_100_000 },
    },
  },
  '/alpha/billing/subscriptions?orgId=org%201': {
    data: { planId: 'individual-pro-v1', status: 'active', currentPeriodEnd: 1_900_000_000 },
  },
  // The personal subscription underneath the organization's. Both are real at
  // once, the organization's is the one in force, and the card has to be able
  // to say which is which.
  '/alpha/billing/subscriptions': {
    data: { planId: 'individual-goat', status: 'active' },
  },
}

/** Answer the account surface from a fixture keyed by path. */
function stubFetch(table, { onCall } = {}) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => {
    const path = url.slice(BASE.length)
    calls.push({ path, options })
    onCall?.(path)
    const entry = table[path]
    if (entry === undefined) return { ok: false, status: 404, json: async () => ({}) }
    if (entry instanceof Error) throw entry
    if (entry.status !== undefined && entry.status >= 400) return { ok: false, status: entry.status, json: async () => entry.body ?? {} }
    return { ok: true, status: 200, json: async () => entry }
  }
  return { calls, restore: () => { globalThis.fetch = original } }
}

describe('planNameOf', () => {
  it('matches the longest known prefix', () => {
    assert.equal(planNameOf('individual-goat'), 'GOAT')
    assert.equal(planNameOf('individual-pro-v1'), 'Pro')
    assert.equal(planNameOf('individual-pro'), 'Pro')
    assert.equal(planNameOf('teams-pro'), 'Teams Pro')
  })

  it('normalizes underscores and casing', () => {
    assert.equal(planNameOf('Individual_Pro'), 'Pro')
  })

  it('passes an unknown id through and answers empty for nothing', () => {
    assert.equal(planNameOf('individual-galactic'), 'individual-galactic')
    assert.equal(planNameOf(''), '')
    assert.equal(planNameOf(undefined), '')
  })
})

describe('usageHeaders', () => {
  it('carries the bearer key and the CLI identity the endpoints expect', () => {
    const headers = usageHeaders('k')
    assert.equal(headers.authorization, 'Bearer k')
    assert.equal(headers['x-command-code-version'], '1.100.3')
    assert.equal(headers['x-cli-environment'], 'production')
    assert.equal(usageHeaders('k', '1.99.0')['x-command-code-version'], '1.99.0')
    assert.equal(usageHeaders('k', '   ')['x-command-code-version'], '1.100.3')
  })
})

describe('fetchUsageReport', () => {
  it('accepts a summary containing only the token split', async () => {
    const stub = stubFetch({ ...HEALTHY, '/alpha/usage/summary': { totalTokensIn: 10, totalTokensOut: 20 } })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.usage.totalTokens, 30)
      assert.equal(report.usage.monthlyCreditsUsedKnown, false)
      assert.equal(report.usage.totalCount, undefined)
      assert.equal(report.usage.completedCount, undefined)
      assert.equal(report.usage.successRate, undefined)
      assert.equal(report.usage.totalCost, undefined)
      assert.ok(!report.failures.some((failure) => failure.includes('/alpha/usage/summary')))
    } finally { stub.restore() }
  })

  it('does not turn missing or invalid balances into a low balance alert', async () => {
    for (const invalid of [null, '', '  ', false, [], {}, 'not-a-number']) {
      const stub = stubFetch({ ...HEALTHY, '/alpha/billing/credits': {
        credits: { monthlyCredits: invalid, purchasedCredits: '0', freeCredits: 0 },
      } })
      try {
        const report = await fetchUsageReport('key', BASE)
        assert.equal(report.credits.balanceKnown, false)
        assert.equal(report.credits.monthlyCreditsKnown, false)
        assert.match(creditLines(report.credits)[0], /^balance: .*\(unavailable: monthly\)$/)
        assert.match(creditLines(report.credits)[0], /0 credits purchased, 0 credits free/)
        assert.deepEqual(evaluateAlerts(report, { enabled: true }).events, [])
      } finally { stub.restore() }
    }
    const stub = stubFetch({ ...HEALTHY, '/alpha/billing/credits': {
      credits: { monthlyCredits: '0', purchasedCredits: 0, freeCredits: '0' },
    } })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.notEqual(report.credits.balanceKnown, false)
      assert.notEqual(report.credits.monthlyCreditsKnown, false)
      assert.equal(evaluateAlerts(report, { enabled: true }).events[0].key, 'balance')
    } finally { stub.restore() }
  })

  it('normalizes the whole surface and asks for the org-scoped subscriptions', async () => {
    const stub = stubFetch(HEALTHY)
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.deepEqual(report.failures, [])
      assert.equal(report.blocked, undefined)
      assert.deepEqual(report.account, { id: 'u1', name: 'Ada', userName: 'ada', orgId: 'org 1' })
      assert.equal(report.plan.name, 'Pro')
      assert.equal(report.plan.status, 'active')
      // An epoch is normalized to an ISO string, the form the live service sends.
      assert.equal(report.plan.currentPeriodEnd, '2030-03-17T17:46:40.000Z')
      assert.equal(report.usage.completedCount, 38)
      assert.equal(report.usage.totalTokensIn, 1_200_000)
      assert.deepEqual(report.credits.fiveHour, { used: 12, cap: 60, usedKnown: true, capKnown: true, exceeded: false, resetAt: 1_800_000_000_000, remaining: 48 })
      assert.equal(report.credits.weekly.exceeded, true)
      assert.equal(report.credits.monthlyCredits, 1000)
      // The organization's subscription is the one in force when the account
      // belongs to one; the personal one underneath is stated, not applied.
      assert.equal(report.plan.source, 'organization')
      assert.deepEqual(report.subscription, {
        plan: 'pro',
        title: 'Pro',
        planId: 'individual-pro-v1',
        status: 'active',
        source: 'organization',
        personalPlanId: 'individual-goat',
        organizationPlanId: 'individual-pro-v1',
        activePlanKnown: true,
        tierKnown: true,
      })
    } finally {
      stub.restore()
    }
    assert.deepEqual(stub.calls.map((call) => call.path), [
      '/alpha/whoami',
      '/alpha/usage/summary',
      '/alpha/billing/credits',
      '/alpha/billing/subscriptions?orgId=org%201',
      '/alpha/billing/subscriptions',
    ])
  })

  it('maps a Go subscription to the Go tier and computes its 10-credit monthly quota', async () => {
    const remaining = 9.971004452
    const used = 0.028995548
    const stub = stubFetch({
      ...HEALTHY,
      '/alpha/whoami': { user: { id: 'u1', name: 'Ada' } },
      '/alpha/usage/summary': {
        totalCount: 8, completedCount: 8, failedCount: 0, successRate: 1, totalCost: used,
        totalTokens: 70849, totalTokensIn: 70262, totalTokensOut: 587, totalCredits: used,
        totalMonthlyCredits: used, totalPurchasedCredits: 0, totalFreeCredits: 0, periodBasis: 'billing-period',
      },
      '/alpha/billing/credits': {
        credits: {
          monthlyCredits: remaining, purchasedCredits: 0, freeCredits: 0, planId: 'individual-go-v1',
          creditThreshold: 0, belowThreshold: false,
        },
        windowLimits: {
          limited: true, exceeded: null,
          fiveHour: { used: 0.0206984093, cap: 3, exceeded: false, resetAt: 1798629719682 },
          weekly: { used, cap: 6, exceeded: false, resetAt: 1799077584733 },
        },
      },
      '/alpha/billing/subscriptions': {
        data: {
          planId: 'individual-go-v1', status: 'active',
          currentPeriodStart: '2026-12-28T15:28:51.000Z', currentPeriodEnd: '2027-01-28T15:28:51.000Z',
        },
      },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.plan.name, 'Go')
      assert.equal(report.plan.source, 'personal')
      assert.equal(report.plan.tier, 'go')
      assert.equal(report.plan.tierKnown, true)
      assert.equal(report.subscription.plan, 'go')
      assert.equal(report.subscription.tierKnown, true)
      assert.equal(report.monthly.known, true)
      assert.equal(report.monthly.tier, 'go')
      assert.equal(report.monthly.variant, 'Go')
      assert.equal(report.monthly.cap, 10)
      assert.equal(report.monthly.capSource, 'plan')
      assert.equal(report.monthly.usedSource, 'live')
      assert.ok(Math.abs(report.monthly.remaining - remaining) < 1e-9)
      assert.ok(Math.abs(report.monthly.used - used) < 1e-9)
      assert.ok(Math.abs(report.monthly.usedPercent - used * 10) < 1e-9)
      assert.equal(report.credits.fiveHour.cap, 3)
      assert.equal(report.credits.weekly.cap, 6)
      assert.equal(report.subscription.organizationPlanId, '')
      assert.equal(report.subscription.personalPlanId, 'individual-go-v1')
    } finally {
      stub.restore()
    }
    assert.deepEqual(stub.calls.map((call) => call.path), [
      '/alpha/whoami',
      '/alpha/usage/summary',
      '/alpha/billing/credits',
      '/alpha/billing/subscriptions',
    ])
  })

  it('reads a plan the vendor sells but this build cannot map as an empty tier', async () => {
    const stub = stubFetch({
      ...HEALTHY,
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-ultra' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      // The display name still reads; only the tier is unknown, and a guess
      // there would generate routes the account cannot use.
      assert.equal(report.subscription.title, 'Ultra')
      assert.equal(report.subscription.plan, '')
    } finally {
      stub.restore()
    }
  })

  it('does not let the extra personal call turn a working report into a blocked one', async () => {
    const stub = stubFetch(HEALTHY, { onCall: () => {} })
    const original = globalThis.fetch
    globalThis.fetch = async (url, options) => {
      if (String(url).endsWith('/alpha/billing/subscriptions')) throw new TypeError('fetch failed')
      return original(url, options)
    }
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.deepEqual(report.failures, [])
      assert.equal(report.blocked, undefined)
      assert.equal(report.plan.name, 'Pro')
      assert.equal(report.subscription.personalPlanId, '')
      assert.ok(report.warnings.includes('personal-subscription-unavailable'))
    } finally {
      globalThis.fetch = original
      stub.restore()
    }
  })

  it('degrades one failing endpoint into a note instead of blanking the report', async () => {
    const stub = stubFetch({ ...HEALTHY, '/alpha/usage/summary': { status: 500 } })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.deepEqual(report.failures, ['/alpha/usage/summary: HTTP 500'])
      assert.equal(report.usage, undefined)
      assert.equal(report.credits.monthlyCredits, 1000)
      assert.equal(report.blocked, undefined)
    } finally {
      stub.restore()
    }
  })

  it('still makes the fourth call when the third failed', async () => {
    const stub = stubFetch({ '/alpha/billing/credits': { status: 503 }, '/alpha/billing/subscriptions': { data: { planId: 'individual-max' } } })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.failures.length, 3)
      assert.equal(report.plan.name, 'Max')
    } finally {
      stub.restore()
    }
  })

  it('names a cause only when every endpoint failed the same way', async () => {
    const unauthorized = stubFetch({})
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) })
    try {
      assert.equal((await fetchUsageReport('key', BASE)).blocked, 'invalid-key')
    } finally {
      unauthorized.restore()
    }

    const outage = stubFetch({})
    globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({}) })
    try {
      assert.equal((await fetchUsageReport('key', BASE)).blocked, 'service-unavailable')
    } finally {
      outage.restore()
    }

    const offline = stubFetch({})
    globalThis.fetch = async () => { throw new TypeError('fetch failed') }
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.blocked, 'network')
      assert.equal(report.failures.length, 4)
    } finally {
      offline.restore()
    }

    const limited = stubFetch({})
    globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.blocked, 'rate-limited')
      assert.equal(report.failures.length, 4)
    } finally {
      limited.restore()
    }

    const payment = stubFetch({})
    globalThis.fetch = async () => ({ ok: false, status: 402, json: async () => ({}) })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.blocked, 'quota-exhausted')
      assert.equal(report.failures.length, 4)
    } finally {
      payment.restore()
    }
  })

  it('treats a mixed failure as no stated cause', async () => {
    const stub = stubFetch({})
    globalThis.fetch = async (url) => (url.endsWith('/whoami')
      ? { ok: false, status: 401, json: async () => ({}) }
      : { ok: false, status: 500, json: async () => ({}) })
    try {
      assert.equal((await fetchUsageReport('key', BASE)).blocked, undefined)
    } finally {
      stub.restore()
    }

    const limitedOutage = stubFetch({})
    globalThis.fetch = async (url) => (url.endsWith('/whoami')
      ? { ok: false, status: 429, json: async () => ({}) }
      : { ok: false, status: 500, json: async () => ({}) })
    try {
      assert.equal((await fetchUsageReport('key', BASE)).blocked, undefined)
    } finally {
      limitedOutage.restore()
    }
  })

  it('survives a body whose fields are the wrong type', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: 'nope' },
      '/alpha/usage/summary': { totalCount: 'lots', successRate: null },
      '/alpha/billing/credits': { credits: { monthlyCredits: 'many' }, windowLimits: { fiveHour: { used: 1, cap: 0 } } },
      '/alpha/billing/subscriptions': {},
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      // Anything that is not a decimal number is unavailable, not zero.
      assert.equal(report.usage.totalCount, undefined)
      assert.equal(report.usage.successRate, undefined)
      assert.equal(report.credits.monthlyCredits, undefined)
      assert.equal(report.credits.monthlyCreditsKnown, false)
      assert.deepEqual(report.credits.fiveHour, {
        used: 1, cap: 0, usedKnown: true, capKnown: true, exceeded: false,
      })
      assert.equal(report.credits.fiveHour.remaining, undefined)
      assert.equal(report.account, undefined)
    } finally {
      stub.restore()
    }
  })

  it('omits an org filter when the account names no organisation', async () => {
    const stub = stubFetch({ '/alpha/billing/subscriptions': { data: { planId: 'individual-goat' } } })
    try {
      await fetchUsageReport('key', BASE)
    } finally {
      stub.restore()
    }
    assert.equal(stub.calls[3].path, '/alpha/billing/subscriptions')
  })

  it('tolerates a trailing slash on the base', async () => {
    const stub = stubFetch(HEALTHY)
    try {
      await fetchUsageReport('key', `${BASE}/`)
    } finally {
      stub.restore()
    }
    assert.equal(stub.calls[0].path, '/alpha/whoami')
  })

  it('reads the units the live service actually sends', async () => {
    // Captured from https://api.commandcode.ai on 2026-09-19.
    const resetAt = 1789766268634
    const stub = stubFetch({
      '/alpha/usage/summary': {
        totalCount: 6,
        completedCount: 6,
        failedCount: 0,
        successRate: 100,
        totalCost: 0.014761747,
        totalTokensIn: 362561,
        totalTokensOut: 1447,
        totalCredits: 0.014761747,
        periodBasis: 'billing-period',
      },
      '/alpha/billing/credits': {
        credits: { belowThreshold: false, creditThreshold: 0, monthlyCredits: 69.985238253, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: {
          limited: true,
          fiveHour: { used: 0.014761747, cap: 14, exceeded: false, resetAt },
          weekly: { used: 0.014761747, cap: 35, exceeded: false, resetAt },
        },
      },
      '/alpha/billing/subscriptions': {
        data: { planId: 'individual-goat', status: 'active', currentPeriodEnd: '2026-10-17T04:41:14.000Z' },
      },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      // 100 is a percentage, not a 100x fraction.
      assert.equal(report.usage.successRate, 1)
      // resetAt is epoch *milliseconds*; reading it as seconds is what produced
      // a "20694172d 16h 后重置" countdown.
      assert.equal(report.credits.fiveHour.resetAt, resetAt)
      assert.equal(report.credits.fiveHour.cap, 14)
      assert.equal(report.credits.weekly.cap, 35)
      assert.equal(report.credits.monthlyCredits, 69.985238253)
      // an ISO string, not an epoch the number reader would zero out
      assert.equal(report.plan.currentPeriodEnd, '2026-10-17T04:41:14.000Z')
      assert.equal(report.plan.name, 'GOAT')
      // the two bodies whose field names are easiest to misread, and not whoami
      assert.deepEqual(Object.keys(report.raw), ['usage', 'credits'])
    } finally {
      stub.restore()
    }
  })

  it('accepts a reset stated in seconds without inventing a 20-million-day countdown', async () => {
    const stub = stubFetch({ '/alpha/billing/credits': { windowLimits: { fiveHour: { used: 1, cap: 10, resetAt: 1789766268 } } } })
    try {
      assert.equal((await fetchUsageReport('key', BASE)).credits.fiveHour.resetAt, 1789766268000)
    } finally {
      stub.restore()
    }
  })

  it('keeps low percentage values in the endpoint percentage unit', async () => {
    const fraction = stubFetch({ '/alpha/usage/summary': { successRate: 0.95 } })
    try {
      assert.equal((await fetchUsageReport('key', BASE)).usage.successRate, 0.0095)
    } finally {
      fraction.restore()
    }
  })

  it('reads a figure stated as a JSON string instead of zeroing it', async () => {
    // Zero is the dangerous direction on this surface: "0 credits" reads as
    // "you have spent nothing" rather than as "this could not be read".
    const quoted = stubFetch({
      '/alpha/usage/summary': { totalCount: '40', failedCount: '2', totalCost: '1.50', successRate: '75' },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: '70', purchasedCredits: '0', freeCredits: '0' },
        windowLimits: { fiveHour: { used: '12.5', cap: '14' } },
      },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.usage.totalCount, 40)
      assert.equal(report.usage.failedCount, 2)
      assert.equal(report.usage.totalCost, 1.5)
      assert.equal(report.credits.monthlyCredits, 70)
      // The window survives rather than collapsing to `used: 0, cap: 0`, which
      // readWindow would then drop entirely.
      assert.deepEqual(report.credits.fiveHour, {
        used: 12.5, cap: 14, usedKnown: true, capKnown: true, exceeded: false, remaining: 1.5,
      })
    } finally {
      quoted.restore()
    }
  })

  it('derives the monthly ledger from live remaining credits, never from the batched summary', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      // The summary is showing an older batch (5 used), while the live balance
      // is already 60 of 70. The live ledger must say 10 used, 14.29%.
      '/alpha/usage/summary': { totalCount: 20, completedCount: 20, totalMonthlyCredits: 5, periodBasis: 'billing-period' },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 60, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: { fiveHour: { used: 10, cap: 14 }, weekly: { used: 10, cap: 35 } },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat', status: 'active' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.usage.totalMonthlyCredits, 5)
      assert.equal(report.usage.monthlyCreditsUsedKnown, false)
      assert.equal(report.usage.monthlyCreditsUsedAggregate, 5)
      assert.equal(report.credits.monthlyCredits, 60)
      assert.equal(report.monthly.known, true)
      assert.equal(report.monthly.cap, 70)
      assert.equal(report.monthly.remaining, 60)
      assert.equal(report.monthly.used, 10)
      assert.equal(report.monthly.usedSource, 'live')
      assert.equal(report.monthly.capSource, 'plan')
      assert.equal(report.monthly.usedPercent, 10 / 70 * 100)
    } finally { stub.restore() }
  })

  it('does not turn a period rollover into half a month already spent', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/usage/summary': { totalCount: 100, completedCount: 100, totalMonthlyCredits: 69.9 },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 70, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: { fiveHour: { used: 0, cap: 14 }, weekly: { used: 0, cap: 35 } },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat', status: 'active' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.monthly.known, true)
      assert.equal(report.monthly.used, 0)
      assert.equal(report.monthly.usedPercent, 0)
    } finally { stub.restore() }
  })

  it('infers the Max size from the live rolling caps and keeps an ambiguous Max percent unknown', async () => {
    const max20 = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/usage/summary': { totalCount: 1, completedCount: 1 },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 299, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: { fiveHour: { used: 1, cap: 90 }, weekly: { used: 1, cap: 180 } },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-max', status: 'active' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.monthly.known, true)
      assert.equal(report.monthly.cap, 300)
      assert.equal(report.monthly.maxMultiplier, 20)
      assert.equal(report.monthly.used, 1)
    } finally { max20.restore() }

    const ambiguous = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/usage/summary': { totalCount: 1, completedCount: 1 },
      '/alpha/billing/credits': { credits: { monthlyCredits: 100, purchasedCredits: 0, freeCredits: 0 } },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-max', status: 'active' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.monthly.known, false)
      assert.equal(report.monthly.reason, 'ambiguous-max-variant')
      assert.equal(report.monthly.usedPercent, undefined)
    } finally { ambiguous.restore() }
  })

  it('keeps a partial window unknown instead of inventing zero used or a full unused cap', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 40, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: { fiveHour: { cap: 14 }, weekly: { used: 5 } },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.deepEqual(report.credits.fiveHour, {
        cap: 14, usedKnown: false, capKnown: true, exceeded: false,
      })
      assert.deepEqual(report.credits.weekly, {
        used: 5, usedKnown: true, capKnown: false, exceeded: false,
      })
      const lines = creditLines(report.credits)
      assert.ok(lines.some((line) => line === '5h window: cap 14 credits, usage unavailable'))
      assert.ok(lines.some((line) => line === 'weekly window: 5 credits used, no cap stated'))
    } finally { stub.restore() }
  })

  it('rejects negative balances and usage as malformed rather than alerting on them', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/usage/summary': { totalCount: 1, completedCount: 1 },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: -5, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: { fiveHour: { used: -2, cap: 14 } },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.credits.monthlyCredits, undefined)
      assert.equal(report.credits.monthlyCreditsKnown, false)
      assert.equal(report.credits.fiveHour.used, undefined)
      assert.equal(report.monthly.remaining, undefined)
      assert.deepEqual(evaluateAlerts(report, { enabled: true }).events, [])
    } finally { stub.restore() }
  })

  it('states a known zero balance and a fully spent monthly pool as real zero, not unavailable', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/usage/summary': { totalCount: 0, completedCount: 0, failedCount: 0, totalCost: 0 },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: {
          fiveHour: { used: 14, cap: 14, resetAt: 1_800_000_000_000 },
          weekly: { used: 35, cap: 35, resetAt: 1_800_100_000_000 },
        },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat', status: 'active' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.match(creditLines(report.credits)[0], /^balance: 0 credits monthly, 0 credits purchased, 0 credits free$/)
      assert.equal(report.monthly.known, true)
      assert.equal(report.monthly.used, 70)
      assert.equal(report.monthly.usedPercent, 100)
      assert.ok(evaluateAlerts(report, { enabled: true }, {}, 1).events
        .some((event) => event.key === 'balance' && event.value === 0))
    } finally { stub.restore() }
  })

  it('does not claim a personal plan when the organization subscription failed', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' }, org: { id: 'org1' } },
      '/alpha/usage/summary': { totalCount: 1, completedCount: 1 },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 40, purchasedCredits: 0, freeCredits: 0, planId: 'individual-pro' },
      },
      // Organization-scoped read fails; the personal GOAT read below succeeds.
      '/alpha/billing/subscriptions?orgId=org1': { status: 500 },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat', status: 'active' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.plan, undefined)
      assert.equal(report.credits.planId, 'individual-pro')
      assert.deepEqual(report.subscription, {
        plan: '', title: '', planId: '', source: 'organization',
        personalPlanId: 'individual-goat', organizationPlanId: '',
        activePlanKnown: false, tierKnown: false, organizationSubscriptionUnavailable: true,
      })
      assert.ok(report.warnings.includes('organization-subscription-unavailable'))
      assert.equal(report.monthly.known, false)
    } finally { stub.restore() }
  })

  it('keeps only allowlisted diagnostic fields in raw and never forwards account metadata', async () => {
    const stub = stubFetch({
      '/alpha/whoami': { user: { id: 'u1' } },
      '/alpha/usage/summary': {
        totalCount: 1, completedCount: 1, email: 'person@example.test', invoiceId: 'inv_secret',
        organization: { name: 'private org' }, periodBasis: { email: 'nested@example.test' },
      },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 10, purchasedCredits: 0, freeCredits: 0, stripeCustomerId: 'cus_secret' },
        windowLimits: { fiveHour: { used: 1, cap: 14, accountEmail: 'person@example.test' } },
        organization: { name: 'private org' },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat' } },
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      const raw = JSON.stringify(report.raw)
      for (const secret of ['person@example.test', 'inv_secret', 'private org', 'cus_secret', 'nested@example.test']) {
        assert.equal(raw.includes(secret), false)
      }
      assert.equal(report.raw.usage.totalCount, 1)
      assert.equal(report.raw.credits.credits.monthlyCredits, 10)
      assert.equal(report.raw.credits.windowLimits.fiveHour.used, 1)
      assert.match(report.fetchedAt, /^\d{4}-\d{2}-\d{2}T/)
    } finally { stub.restore() }
  })

  it('forwards a caller-selected CLI version header', async () => {
    const stub = stubFetch(HEALTHY)
    try {
      await fetchUsageReport('key', BASE, undefined, { cliVersion: '9.9.9' })
      assert.equal(stub.calls[0].options.headers['x-command-code-version'], '9.9.9')
    } finally { stub.restore() }
  })

  it('starts the post-whoami reads in parallel rather than serially', async () => {
    const original = globalThis.fetch
    const started = []
    let release
    let allStarted
    const gate = new Promise((resolve) => { release = resolve })
    const startedPromise = new Promise((resolve) => { allStarted = resolve })
    globalThis.fetch = async (url) => {
      const path = String(url).slice(BASE.length)
      if (path === '/alpha/whoami') return Response.json({ user: { id: 'u1' } })
      started.push(path)
      if (started.length === 3) allStarted()
      await gate
      if (path.startsWith('/alpha/usage/summary')) return Response.json({ totalCount: 1, completedCount: 1 })
      if (path.startsWith('/alpha/billing/credits')) {
        return Response.json({ credits: { monthlyCredits: 70, purchasedCredits: 0, freeCredits: 0 } })
      }
      return Response.json({ data: { planId: 'individual-goat' } })
    }
    try {
      const pending = fetchUsageReport('key', BASE)
      await startedPromise
      // All three are in flight while every response is blocked. A serial
      // implementation could only have one path here.
      assert.deepEqual(started.sort(), [
        '/alpha/billing/credits',
        '/alpha/billing/subscriptions',
        '/alpha/usage/summary',
      ])
      release()
      const report = await pending
      assert.deepEqual(report.failures, [])
    } finally {
      globalThis.fetch = original
    }
  })

  it('names an unrecognized 200 body as a cause rather than as nothing to report', async () => {
    // A gateway answering 200 with an error-shaped body used to be counted as a
    // success, so the report came back with no totals and no failure at all —
    // indistinguishable from an account that genuinely has nothing.
    const wrapped = stubFetch({
      '/alpha/whoami': [],
      '/alpha/usage/summary': [],
      '/alpha/billing/credits': [],
      '/alpha/billing/subscriptions': [],
    })
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.failures.length, 4)
      assert.match(report.failures[0], /unexpected body/)
      // No cause is invented for a body that arrived with a 200.
      assert.equal(report.blocked, undefined)
    } finally {
      wrapped.restore()
    }
  })

  it('distinguishes quota wording in all-429 error bodies without storing or printing the body', async () => {
    const original = globalThis.fetch
    const marker = 'do-not-leak@example.test'
    const cases = [
      { payload: { error: { code: 'insufficient_quota', message: `You exceeded your current quota for ${marker}` } }, blocked: 'quota-exhausted' },
      { payload: { error: { message: `monthly quota exhausted; contact ${marker}` } }, blocked: 'quota-exhausted' },
      { payload: { error: { code: 'ACCOUNT_QUOTA', message: `secret ${marker}` } }, blocked: 'quota-exhausted' },
      { payload: { error: { code: 'RATE_LIMIT', message: `slow down ${marker}` } }, blocked: 'rate-limited' },
      { payload: {}, blocked: 'rate-limited' },
    ]
    try {
      for (const { payload, blocked } of cases) {
        globalThis.fetch = async () => new Response(JSON.stringify(payload), { status: 429 })
        const report = await fetchUsageReport('key', BASE)
        assert.equal(report.blocked, blocked)
        assert.equal(report.failures.length, 4)
        assert.ok(report.failures.every((failure) => /: HTTP 429$/.test(failure)))
        const exposed = JSON.stringify(report) + describeUsage(report)
        assert.equal(exposed.includes(marker), false)
        assert.equal(exposed.includes('insufficient_quota'), false)
        assert.equal(exposed.includes('ACCOUNT_QUOTA'), false)
      }
    } finally {
      globalThis.fetch = original
    }
  })

  it('does not name quota on 429 when only some endpoints carry a quota signal', async () => {
    const original = globalThis.fetch
    globalThis.fetch = async (url) => new Response(
      String(url).endsWith('/alpha/whoami')
        ? JSON.stringify({ error: { code: 'insufficient_quota' } })
        : JSON.stringify({ error: { code: 'RATE_LIMIT' } }),
      { status: 429 },
    )
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.blocked, 'rate-limited')
      assert.equal(report.failures.length, 4)
    } finally {
      globalThis.fetch = original
    }
  })

  it('reads at most a few KiB of each 429 body and cancels the stream instead of consuming it', async () => {
    const original = globalThis.fetch
    let pulls = 0
    let cancelled = 0
    const encoder = new TextEncoder()
    globalThis.fetch = async () => {
      let chunk = 0
      const body = new ReadableStream({
        pull(controller) {
          pulls += 1
          chunk += 1
          // The quota phrase sits past the 4 KiB bound and must not be read.
          controller.enqueue(encoder.encode(chunk <= 8 ? 'x'.repeat(512) : 'insufficient_quota'))
        },
        cancel() { cancelled += 1 },
      })
      return new Response(body, { status: 429 })
    }
    try {
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.blocked, 'rate-limited')
      assert.equal(report.failures.length, 4)
      assert.equal(cancelled, 4)
      assert.ok(pulls <= 4 * 9, `bounded body reads, saw ${pulls} pulls for four endpoints`)
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('presentation helpers', () => {
  it('clamps a window percentage', () => {
    assert.equal(windowPercent({ used: 1, cap: 4 }), 25)
    assert.equal(windowPercent({ used: 99, cap: 4 }), 100)
    assert.equal(windowPercent({ used: 0, cap: 4 }), 0)
    assert.equal(windowPercent({ used: 1, cap: 0 }), undefined)
    assert.equal(windowPercent({ cap: 4 }), undefined)
    assert.equal(windowPercent(undefined), undefined)
  })

  it('formats a duration at each scale', () => {
    assert.equal(formatDuration(45), '45s')
    assert.equal(formatDuration(600), '10m')
    assert.equal(formatDuration(3600 * 3 + 60 * 12), '3h 12m')
    assert.equal(formatDuration(3600 * 30), '1d 6h')
    assert.equal(formatDuration(-5), '0s')
  })

  it('describes only the credit windows the account reports', () => {
    assert.deepEqual(creditLines(undefined), [])
    assert.deepEqual(creditLines({ monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0 }), [
      'balance: 0 credits monthly, 0 credits purchased, 0 credits free',
    ])
    const lines = creditLines({ monthlyCredits: 10, purchasedCredits: 0, freeCredits: 0, fiveHour: { used: 1, cap: 2, exceeded: false } })
    assert.equal(lines.length, 2)
    // Credits, not dollars: the account API counts these in credits, and the
    // balance line says so rather than borrowing a `$` mark.
    assert.equal(lines[0], 'balance: 10 credits monthly, 0 credits purchased, 0 credits free')
    assert.match(lines[1], /5h window: 1 credit used of 2 credits/)
  })

  it('writes a summary a model can read', () => {
    const text = describeUsage({
      account: { userName: 'ada', id: 'u1' },
      plan: { name: 'GOAT', status: 'active' },
      usage: { completedCount: 38, totalCount: 40, failedCount: 2, successRate: 0.95, totalCost: 1.2345, totalTokensIn: 100, totalTokensOut: 20, periodBasis: 'billing-period' },
      credits: { monthlyCredits: 10, purchasedCredits: 0, freeCredits: 0, fiveHour: { used: 1, cap: 2, exceeded: false } },
      failures: [],
    })
    assert.match(text, /account: ada/)
    assert.match(text, /plan: GOAT \(active\)/)
    assert.match(text, /requests: 40 in this period, 38 completed, 2 failed, success rate 95%/)
    assert.match(text, /\$1\.2345 over the billing-period/)
    // The credit figures the model reads are credits, not dollars: only the
    // dollar cost carries a `$`.
    assert.match(text, /balance: 10 credits monthly/)
    assert.match(text, /5h window: 1 credit used of 2 credits/)
    // both halves named, and the total the service states
    assert.match(text, /tokens: 120 total \(100 input, 20 output\)/)
  })

  it('quotes the vendor dollar table with its capture date when the caller attached it', () => {
    const text = describeUsage({ dollar: { pool: 70, min: 10, max: 100, capturedAt: '2026-11-24' } })
    assert.match(text, /monthly credits: \$10–\$100 on the official model table, depending on the model \(captured 2026-11-24\)/)
    // No table is no line: a conversion the reader cannot date is a number
    // they cannot check, and an absent or malformed one is not a figure to
    // invent on the vendor's behalf.
    assert.doesNotMatch(describeUsage({}), /monthly credits:/)
    assert.doesNotMatch(describeUsage({ dollar: { min: Number.NaN, max: 100, pool: 70, capturedAt: '2026-11-24' } }), /monthly credits:/)
    assert.doesNotMatch(describeUsage({ dollar: { min: 10, max: 100, pool: 0, capturedAt: '2026-11-24' } }), /monthly credits:/)
  })

  it('omits the failure clause and the total when there is nothing to say', () => {
    const text = describeUsage({ usage: { totalCount: 5, completedCount: 5, failedCount: 0, successRate: 1, totalCost: 0, totalTokens: 40, totalTokensIn: 30, totalTokensOut: 10, periodBasis: 'billing-period' } })
    assert.match(text, /requests: 5 in this period, 5 completed, success rate 100%/)
    assert.doesNotMatch(text, /failed/)
    assert.match(text, /tokens: 40 total \(30 input, 10 output\)/)
  })

  it('leads a window line with its countdown and states the instant absolutely', () => {
    const resetAt = Date.now() + 5 * 3600 * 1000 + 30 * 1000
    const line = creditLines({ monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0, fiveHour: { used: 1, cap: 2, exceeded: false, resetAt } })
      .find((entry) => entry.startsWith('5h window'))
    assert.match(line, /5h window: 1 credit used of 2 credits, resets in 5h 0m \(/)
    // The countdown alone cannot be checked; the local stamp is the same
    // instant stated so a reader can hold it against a clock.
    assert.ok(line.includes(localStamp(resetAt)), line)
  })

  it('states an instant as local wall clock with its own offset', () => {
    const ms = Date.UTC(2026, 8, 18, 21, 17, 48, 634)
    const stamp = localStamp(ms)
    assert.match(stamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2}$/)
    // Reading the stamp back with the offset it carries returns the same
    // instant (to the second: the stamp states no fraction).
    assert.equal(Date.parse(stamp.replace(' ', 'T').replace(' ', '')), Math.floor(ms / 1000) * 1000)
  })

  it('keeps a fraction of a credit visible instead of rounding it to 0.00', () => {
    const line = creditLines({ monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0, fiveHour: { used: 0.004167961, cap: 14, exceeded: false } })
      .find((entry) => entry.startsWith('5h window'))
    assert.match(line, /5h window: 0\.004 credits used of 14 credits/)
    // The credit figure shares the dollar figure's precision, without the mark.
    assert.equal(formatCredits(14), '14')
    assert.equal(formatCredits(2.652740314), '2.65')
    assert.equal(formatCredits(0.0012), '0.001')
    // Dollars are still dollars: the period cost keeps its `$`.
    assert.equal(formatDollars(14), '$14')
    assert.equal(formatDollars(2.652740314), '$2.65')
    // Below a cent, keep four places; below that keep significant digits.
    assert.equal(formatDollars(0.0004), '$0.0004')
    assert.equal(formatCredits(0.0004), '0.0004')
    assert.equal(formatDollars(0.00004), '$4.0e-5')
    assert.equal(formatDollars(-0.5), '-$0.50')
  })

  it('states a window with no cap as exactly that, instead of inventing a cap of zero', () => {
    // The card refuses to draw such a window; the tool used to print
    // "$12 used of $0", which asserts a limit the vendor never stated.
    const line = creditLines({ fiveHour: { used: 12, cap: 0, exceeded: true } })
      .find((entry) => entry.startsWith('5h window'))
    assert.match(line, /5h window: 12 credits used, no cap stated/)
    assert.match(line, /exceeded/)
    assert.doesNotMatch(line, /of 0 credit/)
  })

  it('describes a report assembled elsewhere instead of throwing on it', () => {
    // Exported, and its own doc comment says it renders reports it did not
    // fetch: `null` (rather than absent) sections and a missing cost used to
    // throw or print "NaN%" out of a presentation helper.
    const text = describeUsage({
      account: null,
      plan: null,
      usage: { totalCount: 5, completedCount: 5, failedCount: 0, periodBasis: 'billing-period' },
      failures: [],
    })
    assert.doesNotMatch(text, /NaN/)
    assert.match(text, /cost: unavailable over the billing-period/)
    assert.match(text, /requests: 5 in this period, 5 completed/)
    assert.doesNotMatch(text, /success rate 0%/)
    assert.match(text, /tokens: unavailable/)
    assert.equal(describeUsage({}), 'the account reported nothing')
  })

  it('reads resetAt as milliseconds and never prints the UTC ISO form', () => {
    // 2026-09-18T21:17:48.634Z. Read as seconds the same field lands in 1970;
    // printed as ISO it reads as a different time of day east of Greenwich.
    const resetAt = 1789766268634
    const line = creditLines({ monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0, fiveHour: { used: 1, cap: 2, exceeded: false, resetAt } })
      .find((entry) => entry.startsWith('5h window'))
    assert.ok(line.includes(localStamp(resetAt)), line)
    assert.doesNotMatch(line, /Z\b/)
    assert.doesNotMatch(line, /\d{6,}d/)
  })

  it('says what is missing rather than reporting nothing', () => {
    assert.equal(describeUsage({ failures: [] }), 'the account reported nothing')
    assert.match(describeUsage({ failures: ['/alpha/whoami: HTTP 500'] }), /unavailable: \/alpha\/whoami: HTTP 500/)
    assert.match(describeUsage({ failures: ['a', 'b', 'c', 'd'], blocked: 'invalid-key' }), /rejected the API key/)
    assert.match(describeUsage({ failures: [], blocked: 'service-unavailable' }), /server errors/)
    assert.match(describeUsage({ failures: [], blocked: 'network' }), /could not be reached/)
    assert.match(describeUsage({ failures: [], blocked: 'rate-limited' }), /rate-limiting requests/)
    assert.match(describeUsage({ failures: [], blocked: 'quota-exhausted' }), /exhausted quota or a required payment/)
  })
})

describe('usage audit regressions', () => {
  it('never rounds a tiny non-zero period cost to $0.0000', () => {
    const cost = (totalCost) => describeUsage({ usage: { totalCost } }).split('\n').find((line) => line.startsWith('cost:'))
    assert.equal(cost(1.2345), 'cost: $1.2345 over the period')
    assert.equal(cost(0.0004), 'cost: $0.0004 over the period')
    assert.equal(cost(0.0001), 'cost: $0.0001 over the period')
    assert.equal(cost(0.00004), 'cost: $4.0e-5 over the period')
    assert.equal(cost(0.000000123), 'cost: $1.2e-7 over the period')
    assert.equal(cost(0), 'cost: $0.0000 over the period')
    assert.doesNotMatch(cost(0.000000001), /\$0\.0000\b/)
  })

  it('treats null or non-record credits as no credits instead of throwing', () => {
    for (const credits of [null, false, 0, '', []]) {
      assert.deepEqual(creditLines(credits), [], JSON.stringify(credits))
      assert.doesNotThrow(() => describeUsage({ credits }))
    }
    assert.equal(describeUsage({ credits: null, account: { userName: 'ada' } }), 'account: ada')
    assert.deepEqual(creditLines(undefined), [])
  })

  it('quotes a dollar range only when every table field is a real finite number', () => {
    const table = { min: 10, max: 100, pool: 70, capturedAt: '2026-12-24' }
    const has = (dollar) => /monthly credits:/.test(describeUsage({ dollar }))
    assert.equal(has(table), true)
    for (const bad of [null, '', '10', ' ', false, true, [], [10], {}, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const field of ['min', 'max', 'pool']) {
        assert.equal(has({ ...table, [field]: bad }), false, `${field}=${JSON.stringify(bad)} must not print a range`)
      }
    }
    assert.equal(has({ ...table, min: -1 }), false)
    assert.equal(has({ ...table, min: 101 }), false, 'max must not be below min')
    assert.equal(has({ ...table, max: 5 }), false)
    assert.equal(has({ ...table, pool: 0 }), false)
    assert.equal(has({ ...table, pool: -70 }), false)
    assert.equal(has(null), false)
    assert.equal(has([]), false)
  })

  it('keeps the prior alert state while disabled so re-enabling does not repeat an alert', () => {
    const report = {
      credits: {
        monthlyCredits: 1, purchasedCredits: 0, freeCredits: 0,
        fiveHour: { used: 9, cap: 10, resetAt: 1_800_000_000_000 },
        weekly: { used: 9, cap: 10, resetAt: 1_800_100_000_000 },
      },
    }
    const first = evaluateAlerts(report, { enabled: true }, {}, 1000)
    assert.equal(first.events.length, 3, 'balance, 5h and weekly alerts fire the first time')
    const off = evaluateAlerts(report, { enabled: false }, first.state, 2000)
    assert.deepEqual(off.events, [])
    assert.deepEqual(off.state, first.state, 'the active markers are retained while disabled')
    const again = evaluateAlerts(report, { enabled: true }, off.state, 3000)
    assert.deepEqual(again.events, [], 'the same window does not alert a second time after re-enabling')
    assert.deepEqual(again.state, first.state)
    // A new window identity is still a new alert after re-enabling.
    const nextWindow = evaluateAlerts({
      credits: { ...report.credits, fiveHour: { used: 9, cap: 10, resetAt: 1_800_200_000_000 } },
    }, { enabled: true }, again.state, 4000)
    assert.deepEqual(nextWindow.events.map((event) => event.key), ['fiveHour'])
  })
})
