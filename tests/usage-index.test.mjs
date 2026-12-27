import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { apply, Config } from '../lib/index.js'

const mounted = []
const originalFetch = globalThis.fetch
afterEach(async () => {
  for (const host of mounted.splice(0).reverse()) host.dispose()
  globalThis.fetch = originalFetch
  for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setImmediate(resolve))
})

const flush = () => new Promise((resolve) => setImmediate(resolve))

function mount(extra = {}) {
  const config = Config({ plan: 'goat', autoSync: false, ...extra })
  const rows = [
    { ns: 'commandcode', revision: 1, value: config },
    { ns: 'llm-pi-ai', revision: 1, value: { providers: {} } },
  ]
  const state = { mutations: [] }
  const settings = {
    writable: true,
    describe: () => rows,
    async mutate(ns, ops) {
      state.mutations.push({ ns, ops })
      return {}
    },
  }
  const routes = []
  const effects = []
  const listeners = new Map()
  const credentials = {
    // Both config env names resolve to the same secret so a config change must
    // clear the reader cache rather than being rescued by a different identity.
    resolve: async () => ({ value: 'same-secret' }),
  }
  const tools = extra.tools
  const ctx = {
    settings,
    webServer: { register(route) { routes.push(route); return () => {} } },
    credentials,
    tools,
    logger: { info() {}, warn() {}, debug() {} },
    fiber: { entry: { options: { id: 'commandcode' } } },
    get(name) { return this[name] },
    on(event, handler) { listeners.set(event, [...listeners.get(event) ?? [], handler]) },
    emit(event) { for (const handler of listeners.get(event) ?? []) handler() },
    inject(names, callback) { if (names.every((name) => this[name] !== undefined)) callback(this) },
    effect(fn) { const dispose = fn(); effects.push(dispose); return () => dispose?.() },
  }
  apply(ctx, config)
  const host = {
    config,
    ctx,
    routes,
    dispose() {
      for (const dispose of [...effects].reverse()) dispose?.()
    },
  }
  mounted.push(host)
  return host
}

function request(body = {}) {
  return {
    method: 'POST',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) },
  }
}

function response() {
  return {
    statusCode: undefined,
    setHeader() {},
    end(text) { this.body = text },
    get json() { return this.body === undefined ? undefined : JSON.parse(this.body) },
  }
}

async function callUsage(host) {
  const route = host.routes.find((entry) => entry.path.endsWith('/usage'))
  assert.ok(route, 'the bridge registered /usage')
  const res = response()
  await route.handler(request(), res, { principal: { kind: 'owner' } })
  return res.json
}

/** Upstream account answers, counted by path. */
function upstream({ plan = 'individual-goat', gate } = {}) {
  const calls = []
  const fetch = async (url) => {
    const path = new URL(url).pathname + new URL(url).search
    calls.push(path)
    if (gate !== undefined && !path.endsWith('/whoami')) await gate
    if (path.endsWith('/whoami')) return Response.json({ user: { id: 'u1' } })
    if (path.endsWith('/usage/summary')) return Response.json({ totalCount: 1, completedCount: 1, totalCost: 0.1 })
    if (path.endsWith('/billing/credits')) {
      return Response.json({
        credits: { monthlyCredits: 60, purchasedCredits: 0, freeCredits: 0 },
        windowLimits: { fiveHour: { used: 10, cap: 14 }, weekly: { used: 10, cap: 35 } },
      })
    }
    if (path.endsWith('/billing/subscriptions')) {
      return Response.json({ data: { planId: plan, status: 'active' } })
    }
    throw new Error(`unexpected upstream path ${path}`)
  }
  return { calls, fetch }
}

describe('index quota wiring', () => {
  it('coalesces concurrent /usage calls into one upstream fan-out and both succeed', async () => {
    const host = mount()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const account = upstream({ gate })
    globalThis.fetch = account.fetch
    const first = callUsage(host)
    const second = callUsage(host)
    // Let both bridge requests enter readUsage and join the same in-flight read.
    await flush()
    release()
    const [a, b] = await Promise.all([first, second])
    assert.equal(a.ok, true, JSON.stringify(a))
    assert.equal(b.ok, true, JSON.stringify(b))
    assert.equal(a.value.plan.name, 'GOAT')
    assert.deepEqual(account.calls.sort(), [
      '/alpha/billing/credits',
      '/alpha/billing/subscriptions',
      '/alpha/usage/summary',
      '/alpha/whoami',
    ])
  })

  it('bypasses the TTL cache for an explicit refresh', async () => {
    const host = mount()
    const account = upstream()
    globalThis.fetch = account.fetch
    assert.equal((await callUsage(host)).ok, true)
    assert.equal(account.calls.length, 4)
    assert.equal((await callUsage(host)).ok, true)
    assert.equal(account.calls.length, 8, 'the manual bridge route is a fresh read')
  })

  it('clears the cache on a config change, even when the secret stays the same', async () => {
    const tools = {
      state: { tools: [] },
      register(definition) {
        this.state.tools.push(definition)
        return () => { this.state.tools = this.state.tools.filter((tool) => tool !== definition) }
      },
    }
    const host = mount({ targetApiKeyEnv: 'CC_ONE', enableUsageTool: true, tools })
    const first = upstream({ plan: 'individual-goat' })
    globalThis.fetch = first.fetch
    const tool = tools.state.tools[0]
    assert.ok(tool, 'the usage tool is registered')
    await tool.execute({}, {})
    await tool.execute({}, {})
    assert.equal(first.calls.length, 4, 'two tool reads share the 3s cache')

    host.config.targetApiKeyEnv = 'CC_TWO'
    host.ctx.emit('loader/volatile-update')
    const second = upstream({ plan: 'individual-pro' })
    globalThis.fetch = second.fetch
    const summary = await tool.execute({}, {})
    assert.equal(second.calls.length, 4, 'the cache was cleared and the new account read runs')
    assert.match(summary, /plan: Pro/)
  })

  it('rejects a response that was in flight when the account configuration changed', async () => {
    const host = mount({ targetApiKeyEnv: 'CC_ONE' })
    let release
    let started
    const gate = new Promise((resolve) => { release = resolve })
    const firstStarted = new Promise((resolve) => { started = resolve })
    const account = upstream()
    globalThis.fetch = async (url) => {
      started()
      await gate
      return account.fetch(url)
    }
    const pending = callUsage(host)
    await firstStarted
    host.config.targetApiKeyEnv = 'CC_TWO'
    host.ctx.emit('loader/volatile-update')
    release()
    const result = await pending
    assert.equal(result.ok, false)
    assert.equal(result.code, 'account-changed')
  })

  it('reports a caller-cancelled usage read as cancellation, not account-changed, and does not poison the next read', async () => {
    const tools = {
      state: { tools: [] },
      register(definition) {
        this.state.tools.push(definition)
        return () => { this.state.tools = this.state.tools.filter((tool) => tool !== definition) }
      },
    }
    const host = mount({ enableUsageTool: true, tools })
    const tool = tools.state.tools[0]
    const controller = new AbortController()
    let firstCalls = 0
    globalThis.fetch = async (_url, init) => {
      firstCalls += 1
      return await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true })
        if (init?.signal?.aborted) reject(init.signal.reason)
      })
    }
    const pending = tool.execute({}, { signal: controller.signal })
    await flush()
    controller.abort()
    await assert.rejects(pending, (error) => error?.name === 'AbortError')
    assert.ok(firstCalls > 0)

    const account = upstream()
    globalThis.fetch = account.fetch
    const summary = await tool.execute({}, {})
    assert.equal(account.calls.length, 4, 'the cancelled read was not cached as a failure')
    assert.match(summary, /plan: GOAT/)
  })
})
