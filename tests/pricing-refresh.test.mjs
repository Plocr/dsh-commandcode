import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { apply, createPricingRefreshLoop, FIRST_SYNC_DELAY_MS } from '../lib/index.js'
import { PRICING_REFRESH_COOLDOWN_MS, pricingSnapshot } from '../lib/model-economics.js'
import { profileState } from '../lib/profile-state.js'
import { enableTimeouts } from './timers.mjs'

const DAY = 24 * 60 * 60 * 1000
const nativeFetch = globalThis.fetch
const mounted = []
const OWNER_PEER = Object.freeze({ principal: { kind: 'owner' } })

afterEach(async () => {
  for (const host of mounted.splice(0)) host.dispose()
  globalThis.fetch = nativeFetch
  await settle()
})

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) await new Promise(setImmediate)
}

function catalogPage(entries) {
  const escaped = JSON.stringify(entries).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `<script>self.__next_f.push([1,"${escaped}"])</script>`
}

function fakeClock(t, start) {
  const clock = { now: start }
  t.mock.method(Date, 'now', () => clock.now)
  const timers = enableTimeouts(t)
  return {
    clock,
    async advance(ms) {
      clock.now += ms
      timers.tick(ms)
      await settle()
    },
  }
}

function installFetch({ entries, mode = 'ok' }) {
  let calls = 0
  let currentMode = mode
  let release
  const urls = []
  globalThis.fetch = async (url) => {
    calls += 1
    urls.push(String(url))
    if (currentMode === 'fail') {
      return { ok: false, status: 503, statusText: 'Unavailable', headers: { get() { return null } }, text: async () => 'down' }
    }
    if (currentMode === 'hang') {
      return await new Promise((resolve) => {
        release = () => resolve(successResponse())
      })
    }
    if (currentMode === 'empty') return successResponse([])
    return successResponse(entries)
  }
  function successResponse(payload = entries) {
    return {
      ok: true, status: 200, statusText: 'OK',
      headers: { get() { return null } },
      text: async () => catalogPage(payload),
    }
  }
  return {
    calls: () => calls,
    urls: () => [...urls],
    setMode(next) { currentMode = next },
    release() { release?.() },
  }
}

const liveModel = { id: 'vendor/a', contextWindow: 100_000, supportedEndpoints: ['/chat/completions'] }
const oldEntry = {
  slug: 'vendor-a', id: 'vendor/a', name: 'Vendor A', minPlanName: 'GOAT', vision: true, reasoning: true,
  inputCost: 1, outputCost: 2, cacheReadCost: 0.01, cacheWriteCost: 0.02,
}
const newEntry = { ...oldEntry, inputCost: 2, outputCost: 4, cacheReadCost: 0.02, cacheWriteCost: 0.04 }

async function mountPricing({ extra = {}, staleAt }) {
  const config = {
    plan: 'goat', autoSync: false, enableUsageTool: false,
    pricingRefreshEnabled: true, ...extra,
  }
  const providers = {}, effects = [], routes = []
  const settings = {
    describe() {
      return [
        { ns: 'commandcode', revision: 0, value: config },
        { ns: 'llm-pi-ai', revision: 0, value: { providers } },
      ]
    },
    async mutate() { return {} },
  }
  const state = profileState(settings, 'commandcode')
  if (staleAt !== undefined) {
    await state.update((saved) => {
      saved.plans.goat = {
        generated: { openai: [{ id: 'vendor/a', name: 'Vendor A' }] },
        inventory: { openai: [{ id: 'vendor/a' }] },
        knownModelIds: ['vendor/a'],
        economics: { 'vendor/a': pricingSnapshot(oldEntry) },
        facts: { apiList: [liveModel], catalog: [oldEntry], at: staleAt, catalogAt: staleAt },
        syncedAt: staleAt,
      }
      return saved
    })
  }
  const ctx = {
    settings,
    webServer: { register(route) { routes.push(route); return () => {} } },
    credentials: { resolve: async () => undefined },
    logger: { info() {}, warn() {} },
    fiber: { entry: { options: { id: 'commandcode' } } },
    get(name) { return this[name] },
    on() {},
    inject(names, fn) { if (names.every((name) => this[name] !== undefined)) fn(this) },
    effect(fn) { const dispose = fn(); effects.push(dispose); return dispose },
  }
  apply(ctx, config)
  const host = {
    config,
    state,
    dispose() { for (const fn of [...effects].reverse()) fn?.() },
    async call(path, body = {}) {
      let result
      const route = routes.find((entry) => entry.path.endsWith(path))
      const request = {
        method: 'POST', headers: { host: 'localhost:3080' }, socket: { remoteAddress: '127.0.0.1' },
        async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) },
      }
      await route.handler(request, {
        setHeader() {},
        end(value) { result = JSON.parse(value) },
      }, OWNER_PEER)
      return result
    },
  }
  mounted.push(host)
  await settle()
  return host
}

describe('opt-in background pricing snapshot refresh', () => {
  it('stays off by default and starts when the live opt-in is flipped on', async (t) => {
    const base = Date.UTC(2026, 12, 29, 0, 0, 0)
    const staleAt = base - 15 * DAY
    const { clock, advance } = fakeClock(t, base)
    const upstream = installFetch({ entries: [newEntry] })
    const host = await mountPricing({ extra: { pricingRefreshEnabled: false }, staleAt })

    await advance(FIRST_SYNC_DELAY_MS)
    assert.equal(upstream.calls(), 0, 'the default is off and makes no catalog request')
    await advance(PRICING_REFRESH_COOLDOWN_MS)
    assert.equal(upstream.calls(), 0)

    host.config.pricingRefreshEnabled = true
    await advance(PRICING_REFRESH_COOLDOWN_MS)
    assert.equal(upstream.calls(), 1)
    assert.deepEqual(upstream.urls(), ['https://commandcode.ai/docs/plans/goat'])
    const answer = await host.call('/manage', { action: 'state' })
    assert.equal(answer.ok, true)
    assert.equal(answer.value.pricingContext.capturedAt, clock.now)
    assert.equal(answer.value.pricingContext.stale, false)
    assert.equal(answer.value.models.find((model) => model.id === 'vendor/a').pricing.base.input, 2)
  })

  it('keeps the old snapshot on failure, enforces the 6-hour cooldown, and repairs after a later success', async (t) => {
    const base = Date.UTC(2026, 12, 29, 0, 0, 0)
    const staleAt = base - 15 * DAY
    const { clock, advance } = fakeClock(t, base)
    const upstream = installFetch({ entries: [newEntry], mode: 'fail' })
    const host = await mountPricing({ staleAt })

    await advance(FIRST_SYNC_DELAY_MS)
    assert.equal(upstream.calls(), 1, 'one stale refresh is attempted')
    const failed = await host.call('/manage', { action: 'state' })
    assert.equal(failed.value.pricingContext.capturedAt, staleAt, 'a failed fetch does not refresh the capture time')
    assert.equal(failed.value.pricingContext.stale, true)
    assert.equal(failed.value.models.find((model) => model.id === 'vendor/a').pricing.base.input, 1)
    assert.equal(host.state.value.plans.goat.facts.catalogAt, staleAt)
    assert.equal(host.state.value.plans.goat.economics['vendor/a'].base.input, 1)

    await advance(60 * 60 * 1000)
    assert.equal(upstream.calls(), 1, 'no retry during the cooldown')
    await advance(5 * 60 * 60 * 1000 - 1)
    assert.equal(upstream.calls(), 1, 'one millisecond before 6 hours still waits')
    await advance(1)
    assert.equal(upstream.calls(), 2, 'a full 6-hour cooldown allows the next attempt')
    assert.equal(host.state.value.plans.goat.facts.catalogAt, staleAt, 'a second failure still degrades safely')

    upstream.setMode('ok')
    await advance(5 * 60 * 60 * 1000)
    assert.equal(upstream.calls(), 2)
    await advance(60 * 60 * 1000)
    assert.equal(upstream.calls(), 3)
    const repaired = await host.call('/manage', { action: 'state' })
    assert.equal(repaired.value.pricingContext.capturedAt, clock.now)
    assert.equal(repaired.value.pricingContext.stale, false)
    assert.equal(repaired.value.models.find((model) => model.id === 'vendor/a').pricing.base.input, 2)
    assert.equal(host.state.value.plans.goat.facts.catalogAt, clock.now)
    assert.equal(host.state.value.plans.goat.economics['vendor/a'].base.input, 2)
    assert.equal(host.state.value.plans.goat.syncedAt, staleAt, 'pricing refresh does not claim a provider sync')
  })

  it('treats an empty catalog as a failed refresh rather than clearing the old snapshot', async (t) => {
    const base = Date.UTC(2026, 12, 29, 0, 0, 0)
    const staleAt = base - 15 * DAY
    const { advance } = fakeClock(t, base)
    const upstream = installFetch({ entries: [], mode: 'empty' })
    const host = await mountPricing({ staleAt })

    await advance(FIRST_SYNC_DELAY_MS)
    assert.equal(upstream.calls(), 1)
    const answer = await host.call('/manage', { action: 'state' })
    assert.equal(answer.value.pricingContext.capturedAt, staleAt)
    assert.equal(answer.value.models.find((model) => model.id === 'vendor/a').pricing.base.input, 1)
    await advance(60 * 60 * 1000)
    assert.equal(upstream.calls(), 1, 'the failed refresh enters the same cooldown')
  })

  it('coalesces duplicate timer callbacks while a real refresh fetch is still in flight', async (t) => {
    const base = Date.UTC(2026, 12, 29, 0, 0, 0)
    const staleAt = base - 15 * DAY
    const clock = { now: base }
    t.mock.method(Date, 'now', () => clock.now)
    const pending = []
    let nextId = 0
    t.mock.method(globalThis, 'setTimeout', (callback, delay = 0, ...args) => {
      const handle = {
        id: ++nextId, delay, cleared: false, unref() {},
        run() { if (!handle.cleared) callback(...args) },
      }
      pending.push(handle)
      return handle
    })
    t.mock.method(globalThis, 'clearTimeout', (handle) => {
      if (handle !== undefined && handle !== null) handle.cleared = true
    })
    const upstream = installFetch({ entries: [newEntry], mode: 'hang' })
    const host = await mountPricing({ staleAt })
    const due = pending.filter((handle) => handle.delay === FIRST_SYNC_DELAY_MS && !handle.cleared)
    assert.equal(due.length, 2, 'auto-sync and pricing refresh each armed their first timer')

    for (const handle of due) handle.run()
    await settle()
    assert.equal(upstream.calls(), 1, 'the pricing timer started one catalog read')

    for (const handle of due) handle.run()
    await settle()
    assert.equal(upstream.calls(), 1, 'a duplicate callback during the pending fetch does not start another read')

    upstream.release()
    await settle()
    const answer = await host.call('/manage', { action: 'state' })
    assert.equal(upstream.calls(), 1)
    assert.equal(answer.value.pricingContext.capturedAt, base)
    assert.equal(answer.value.pricingContext.stale, false)
    assert.equal(answer.value.models.find((model) => model.id === 'vendor/a').pricing.base.input, 2)
  })

  it('shares one in-flight attempt across concurrent triggers and disarms after stop', async (t) => {
    const timers = enableTimeouts(t)
    const clock = { now: 0 }
    let calls = 0
    let release
    const loop = createPricingRefreshLoop({
      capture: () => 0,
      refresh: () => {
        calls += 1
        return new Promise((resolve) => { release = resolve })
      },
      now: () => clock.now,
      firstDelayMs: 100,
      intervalMs: 60_000,
    })
    loop.start()
    clock.now = 100
    timers.tick(100)
    await Promise.resolve()
    assert.equal(calls, 1)
    const first = loop.trigger()
    const second = loop.trigger()
    assert.equal(first, second, 'concurrent triggers share the running task')
    assert.equal(calls, 1, 'the in-flight latch prevents a second fetch')
    loop.stop()
    release('done')
    assert.equal(await first, 'done')
    clock.now += 10 * 60_000
    timers.tick(10 * 60_000)
    await Promise.resolve()
    assert.equal(calls, 1, 'a stopped loop does not arm another attempt')
  })

  it('clears the pending timer handle when stopped before the first tick', () => {
    const pending = new Map()
    const cleared = []
    let nextId = 0
    let unrefs = 0
    const loop = createPricingRefreshLoop({
      capture: () => 0,
      refresh: async () => { throw new Error('must not run') },
      setTimeoutFn: (fn, delay) => {
        const handle = { id: ++nextId, fn, delay, unref() { unrefs += 1 } }
        pending.set(handle.id, handle)
        return handle
      },
      clearTimeoutFn: (handle) => {
        cleared.push(handle.id)
        pending.delete(handle.id)
      },
      firstDelayMs: 1234,
    })
    loop.start()
    assert.equal(pending.size, 1)
    assert.equal([...pending.values()][0].delay, 1234)
    assert.equal(unrefs, 1)
    loop.stop()
    assert.deepEqual(cleared, [1])
    assert.equal(pending.size, 0)
  })
})
