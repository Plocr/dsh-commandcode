import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { apply } from '../lib/index.js'
import { makeBridgeRoutes, MAX_BODY_BYTES } from '../lib/bridge.js'
import { MAX_MINUTE_BUCKETS } from '../lib/session-usage.js'

const mounted = []
const OWNER_PEER = Object.freeze({ principal: { kind: 'owner' } })
const usage = (inputTokens, outputTokens) => ({
  inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: inputTokens + outputTokens,
})
const assistant = (time, provider, model, value, text = 'PRIVATE-PROMPT') => ({
  type: 'assistant/message', time,
  data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text }], source: { provider, model } },
    stream: [], usage: value },
})

afterEach(async () => {
  for (const host of mounted.splice(0)) host.dispose()
  await new Promise(setImmediate)
})

function mount(extra = {}, services = {}) {
  const config = { plan: 'goat', autoSync: false, enableUsageTool: false, ...extra }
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
  const ctx = {
    ...services, settings,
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
  return host
}

async function callRoute(route, body) {
  let result
  const request = {
    method: 'POST', headers: { host: 'localhost:3080' }, socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) },
  }
  await route.handler(request, {
    setHeader() {},
    end(value) { result = JSON.parse(value) },
  }, OWNER_PEER)
  return result
}

describe('session usage minute opt-in at the host entry', () => {
  it('stays hourly by default, enables minute rows only for true, and ignores invalid or oversized values', async (t) => {
    const fixedNow = Date.UTC(2026, 11, 27, 0, 0, 0)
    t.mock.method(Date, 'now', () => fixedNow)
    const first = Date.UTC(2026, 11, 26, 12, 34, 56)
    const second = first + 90_000
    const prompt = 'PRIVATE-PROMPT-CONTENT-MUST-NOT-LEAVE-HOST'
    const events = [
      assistant(first, 'commandcode-goat-autosync', 'vendor/a', usage(10, 5), prompt),
      assistant(second, 'commandcode-goat-autosync', 'vendor/a', usage(2, 1), prompt),
    ]
    const host = mount({}, {
      sessionQuery: {
        async traceSession(id) {
          return { target: { header: { id } }, complete: true, descendants: [] }
        },
        async readSession(id) {
          return { session: { id }, inheritedEventCount: 0, events }
        },
      },
    })

    const baseline = await host.call('/session-usage', { sessionId: 'root' })
    assert.equal(baseline.ok, true)
    assert.equal(baseline.value.byHour.length, 1)
    assert.equal('byMinute' in baseline.value, false)
    assert.equal('minuteBuckets' in baseline.value, false)

    const explicit = await host.call('/session-usage', { sessionId: 'root', includeMinuteBuckets: true })
    assert.equal(explicit.ok, true)
    assert.deepEqual(explicit.value.byMinute.map((entry) => entry.minute),
      ['2026-12-26T12:34Z', '2026-12-26T12:36Z'])
    assert.deepEqual(explicit.value.minuteBuckets, { limit: MAX_MINUTE_BUCKETS, total: 2, omitted: 0 })
    assert.equal(explicit.value.byHour.length, 1, 'minute opt-in keeps hourly rows')
    assert.equal(JSON.stringify(explicit.value).includes(prompt), false)

    const baselineText = JSON.stringify(baseline.value)
    for (const invalid of [
      false, 'true', 1, 0, null, [], ['true'], { enabled: true, limit: 1e9 }, 'x'.repeat(100_000),
    ]) {
      const answer = await host.call('/session-usage', { sessionId: 'root', includeMinuteBuckets: invalid })
      assert.equal(answer.ok, true)
      assert.equal('byMinute' in answer.value, false, `${JSON.stringify(invalid).slice(0, 40)} must not enable minute rows`)
      assert.equal('minuteBuckets' in answer.value, false)
      assert.equal(JSON.stringify(answer.value), baselineText, 'invalid controls leave the payload unchanged')
    }

    const oversized = await host.call('/session-usage', {
      sessionId: 'root', includeMinuteBuckets: true, padding: 'x'.repeat(MAX_BODY_BYTES),
    })
    assert.equal(oversized.ok, false)
    assert.equal(oversized.code, 'malformed-request')
  })

  it('forwards only strict request fields from the bridge to the session aggregator', async () => {
    const seen = []
    const routes = makeBridgeRoutes({
      sessionUsage: async (request) => { seen.push(request); return { accepted: true } },
    })
    const route = routes.find((entry) => entry.path.endsWith('/session-usage'))

    await callRoute(route, {
      sessionId: 'ignored-when-scoped', scope: 'all', includeMinuteBuckets: true,
      padding: 'x'.repeat(4096), limit: Number.MAX_SAFE_INTEGER,
    })
    await callRoute(route, { sessionId: 'task', includeMinuteBuckets: 'true', padding: 'x'.repeat(4096) })
    await callRoute(route, { sessionId: 'task', includeMinuteBuckets: true })
    await callRoute(route, { sessionId: 'task', includeMinuteBuckets: false, padding: 'x'.repeat(4096) })

    assert.deepEqual(seen, [
      { scope: 'all', includeMinuteBuckets: true },
      { sessionId: 'task' },
      { sessionId: 'task', includeMinuteBuckets: true },
      { sessionId: 'task' },
    ])
  })
})
