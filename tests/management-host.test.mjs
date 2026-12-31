import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { apply, Config, PLUGIN_VERSION } from '../lib/index.js'
import { GO_PROVIDER_ID } from '../lib/go-provider.js'
import { goProviderModels } from '../lib/go-models.js'
import { MULTI_ACCOUNT_ROUTE_ID } from '../lib/multi-account-host.js'

const mounted = []
const nativeFetch = globalThis.fetch
const OWNER_PEER = Object.freeze({ principal: { kind: 'owner' } })
afterEach(async () => {
  for (const host of mounted.splice(0)) host.dispose()
  await new Promise(setImmediate)
})
function mount(extra = {}, credentials = { resolve: async () => ({ value: 'fake-key' }) }, services = {}) {
  const config = { plan: 'goat', autoSync: false, ...extra }
  const webConfig = structuredClone(services.webConfig ?? {})
  const auxiliaryConfig = services.auxiliaryConfig === undefined ? null : structuredClone(services.auxiliaryConfig)
  const providers = {}, effects = [], routes = [], listeners = []
  let revision = 0
  const settings = {
    describe() {
      return [
        { ns: 'commandcode', revision, value: config },
        { ns: 'llm-pi-ai', revision, value: { providers } },
        { ns: 'web', revision, value: webConfig },
        ...(auxiliaryConfig === null ? [] : [{ ns: 'auxiliary-model', revision, value: auxiliaryConfig }]),
      ]
    },
    async mutate(ns, ops, expected) {
      assert.equal(expected, revision)
      const next = structuredClone(ns === 'llm-pi-ai' ? { providers }
        : ns === 'web' ? webConfig
          : ns === 'auxiliary-model' ? auxiliaryConfig : config)
      for (const op of ops) {
        let parent = next
        for (const key of op.path.slice(0, -1)) parent = parent[key] ??= {}
        if (op.op === 'unset') delete parent[op.path.at(-1)]
        else parent[op.path.at(-1)] = structuredClone(op.value)
      }
      if (ns === 'llm-pi-ai') { for (const key of Object.keys(providers)) delete providers[key]; Object.assign(providers, next.providers) }
      else if (ns === 'web') { for (const key of Object.keys(webConfig)) delete webConfig[key]; Object.assign(webConfig, next) }
      else if (ns === 'auxiliary-model') { for (const key of Object.keys(auxiliaryConfig)) delete auxiliaryConfig[key]; Object.assign(auxiliaryConfig, next) }
      else { Config(next); for (const key of Object.keys(config)) delete config[key]; Object.assign(config, next) }
      revision++
    },
  }
  const ctx = { ...services, settings, webServer: { register(route) { routes.push(route); return () => {} } },
    credentials, logger: { info() {}, warn() {} },
    fiber: { entry: { options: { id: 'commandcode' } } },
    get(name) { return this[name] },
    on(name, listener, options) { listeners.push({ name, listener, options }); return () => {} },
    inject(names, fn) { if (names.every((name) => this[name])) fn(this) },
    effect(fn) { const dispose = fn(); effects.push(dispose); return dispose },
  }
  apply(ctx, config)
  const host = { config, webConfig, auxiliaryConfig, providers, listeners, dispose() { for (const fn of [...effects].reverse()) fn?.() },
    async call(path, body = {}) {
      let result
      const route = routes.find((route) => route.path.endsWith(path))
      const request = { method: 'POST', headers: { host: 'localhost:3080' }, socket: { remoteAddress: '127.0.0.1' },
        async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
      await route.handler(request, { setHeader() {}, end(value) { result = JSON.parse(value) } }, OWNER_PEER)
      return result
    },
  }
  mounted.push(host)
  return host
}
const models = [{ id: 'vendor/a', context_length: 100000, supported_endpoints: ['/chat/completions'] },
  { id: 'vendor/b', context_length: 200000, supported_endpoints: ['/chat/completions'] }]
const entries = models.map((model) => ({ slug: model.id.replace('/', '-'), id: model.id, name: model.id, minPlanName: 'GOAT', vision: true, reasoning: true }))
function fakeSessionAgent({ id = 'session-1', status = 'idle', provider, model = 'deepseek/deepseek-v4.1-flash', reasoningEffort } = {}) {
  let current = provider ? { provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) } : null
  const selected = []
  return {
    id, status, session: { id }, selected,
    model: {
      current: () => current === null ? undefined : { ...current },
      select: (next) => { selected.push({ ...next }); current = { ...next } },
    },
  }
}
async function upstream(task, { list = () => models, entries: catalogEntries = entries, credits, subscription } = {}) {
  const previous = fetch, calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    if (String(url).includes('/models')) return { ok: true, json: async () => ({ data: list() }) }
    if (String(url).includes('/docs/')) {
      const escaped = JSON.stringify(catalogEntries).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      return { ok: true, text: async () => `<script>self.__next_f.push([1,"${escaped}"])</script>` }
    }
    if (String(url).endsWith('/whoami')) return { ok: true, json: async () => ({ user: { id: 'fake' } }) }
    if (String(url).endsWith('/summary')) return { ok: true, json: async () => ({ totalCount: 100, completedCount: 1, successRate: 1 }) }
    if (String(url).endsWith('/credits')) return { ok: true, json: async () => credits ?? { credits: { monthlyCredits: 20, purchasedCredits: 0, freeCredits: 0 } } }
    if (String(url).endsWith('/subscriptions')) {
      const planId = typeof subscription === 'function' ? subscription() : subscription ?? 'individual-goat'
      return { ok: true, json: async () => ({ data: { planId } }) }
    }
    return { ok: true, status: 200, text: async () => '{}' }
  }
  try { return await task(calls) } finally { globalThis.fetch = previous }
}

describe('0.8 management host actions', () => {
  it('annotates synced models with an official-catalog quota burn rate and persists its pricing evidence', async () => {
    const priced = [{
      ...entries[0], name: 'DeepSeek V4.1 Flash 1214 (latest)',
      inputCost: 0.15, outputCost: 0.6, cacheReadCost: 0.003, cacheWriteCost: null,
      tiers: [{ rates: { input: 0.15, output: 0.6, cacheRead: 0.003 } }],
      timeOfDay: { effective: '2026-08-16T16:00:00Z', peak: { input: 0.3, output: 1.2, cacheRead: 0.006 },
        offPeak: { input: 0.15, output: 0.6, cacheRead: 0.003 }, windows: '01–04 & 06–10 UTC, Mon–Fri' },
    }]
    const host = mount({ plan: 'goat' })
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      for (let read = 0; read < 2; read++) {
        const state = (await host.call('/manage', { action: 'state' })).value
        const model = state.models.find((entry) => entry.id === 'vendor/a')
        assert.equal(model.quotaRate.kind, 'paid')
        assert.ok(Math.abs(model.quotaRate.baseMultiplier - 0.276) < 1e-12)
        assert.ok(Math.abs(model.quotaRate.peakMultiplier - 0.552) < 1e-12)
        assert.equal(model.quotaRate.monthlyValue, 100)
        assert.equal(state.pricingContext.plan, 'goat')
        assert.equal(typeof state.pricingContext.capturedAt, 'number')
        assert.equal(state.pricingContext.staleAfterDays, 14)
        assert.equal(typeof state.pricingContext.stale, 'boolean')
        assert.equal(typeof state.pricingContext.ageDays, 'number')
        assert.equal(typeof model.pricing.base.input, 'number')
      }
    }, { list: () => [models[0]], entries: priced })
  })

  it('auto-refreshes the opt-in Go runtime on usage and key changes and unregisters without a credential', async () => {
    let storedKey = 'sk-go-host-1'
    let planId = 'individual-go'
    const registrations = []
    const llm = {
      registerAdapter(providers, adapter) {
        const record = { providers: [...providers], adapter, disposed: 0 }
        registrations.push(record)
        return () => { record.disposed += 1 }
      },
    }
    const credentials = {
      resolve: async () => storedKey === undefined ? undefined : { value: storedKey, source: 'credentials' },
      set: async (value) => { storedKey = value },
      unset: async () => { storedKey = undefined },
    }
    const waitFor = async (check, message) => {
      for (let attempt = 0; attempt < 300; attempt++) {
        if (check()) return
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      assert.fail(message)
    }
    const host = mount({ plan: 'goat', autoSync: false }, credentials, { llm })
    await upstream(async () => {
      await host.call('/usage')
      const status = await host.call('/manage', { action: 'go-compat', op: 'status' })
      assert.equal(status.ok, true)
      assert.equal(status.value.go.visible, true)
      assert.equal(status.value.go.allowed, false)
      assert.equal(status.value.go.modelCatalogReady, true)

      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.ok, true)
      assert.equal(enabled.value.go.registered, true)
      assert.equal(enabled.value.go.modelCatalogReady, true)
      assert.equal(registrations.length, 1)
      assert.equal((await registrations[0].adapter.listModels(GO_PROVIDER_ID)).length, 70)

      await host.call('/manage', { action: 'api-key', op: 'clear' })
      await waitFor(() => registrations[0]?.disposed === 1, 'clearing the stored key unregisters the Go route')
      const missingKey = await host.call('/manage', { action: 'go-compat', op: 'status' })
      assert.equal(missingKey.value.go.registered, false)
      assert.equal(missingKey.value.go.reason, 'credential-unavailable')
      assert.equal(missingKey.value.go.allowed, true, 'clearing a key does not silently revoke consent')

      await host.call('/manage', { action: 'api-key', op: 'save', apiKey: 'sk-go-host-2' })
      await waitFor(() => registrations.length === 2, 'saving a new key re-registers the Go route')
      assert.equal(registrations[1].disposed, 0)

      planId = 'individual-goat'
      await host.call('/usage')
      await waitFor(() => registrations[1]?.disposed === 1, 'a usage/account change to non-Go unregisters the Go route')
      const nonGo = await host.call('/manage', { action: 'go-compat', op: 'status' })
      assert.equal(nonGo.value.go.registered, false)
      assert.equal(nonGo.value.go.allowed, false)
    }, { subscription: () => planId })
  })

  it('switches to the Go tier, registers the experimental provider on consent, and reports its models without standard provider writes', async () => {
    const registrations = []
    const llm = {
      registerAdapter(providers, adapter) {
        const record = { providers: [...providers], adapter, disposed: 0 }
        registrations.push(record)
        return () => { record.disposed += 1 }
      },
    }
    const host = mount({ plan: 'go', autoSync: false }, undefined, { llm })
    await upstream(async () => {
      const preview = await host.call('/sync', { dryRun: true })
      assert.equal(preview.ok, true)
      assert.equal(preview.value.plan, 'go')
      assert.equal(preview.value.inventory.length, 70)
      assert.equal(preview.value.inventory.every((model) => model.route === 'go' && model.published === false), true)
      assert.equal(registrations.length, 0, 'no Go provider is registered before explicit consent')
      assert.deepEqual(host.providers, {}, 'the standard Provider API routes are never generated for Go')

      const status = await host.call('/manage', { action: 'go-compat', op: 'status' })
      assert.equal(status.value.go.visible, true)
      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.value.go.registered, true)
      assert.equal(registrations.length, 1)

      const applied = await host.call('/sync', { previewToken: 'go-runtime' })
      assert.equal(applied.ok, true)
      assert.equal(applied.value.inventory.every((model) => model.published === true), true)
      assert.deepEqual(host.providers, {}, 'Go sync does not write commandcode-go-* routes into llm-pi-ai')

      const state = (await host.call('/manage', { action: 'state' })).value
      assert.equal(state.plan, 'go')
      assert.equal(state.models.length, 70)
      assert.equal(state.models.every((model) => model.route === 'go' && model.published === true), true)

      const described = (await host.call('/describe')).value
      assert.equal(described.plan, 'go')
      assert.ok(described.tiers.some((tier) => tier.plan === 'go' && tier.models === 70 && tier.live === 70))
      assert.equal(described.targets.go.created, true)
      assert.equal(described.targets.go.models, 70)
      assert.equal(described.targets.openai, undefined)
    }, { subscription: () => 'individual-go' })
  })

  it('retargets the default model from a stale standard route to the Go adapter and prunes old routes as soon as enable succeeds', async () => {
    let planId = 'individual-goat'
    let selection = { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash' }
    const savedSelections = []
    const agentDefaultModel = {
      currentSelection: () => selection,
      saveSelection: async (next) => { selection = next; savedSelections.push(next) },
    }
    const llm = { registerAdapter() { return () => {} } }
    const host = mount({ plan: 'goat', autoSync: false, pruneOtherPlans: true }, undefined, { llm, agentDefaultModel })
    await upstream(async () => {
      const seeded = await host.call('/sync')
      assert.equal(seeded.ok, true)
      assert.ok(host.providers['commandcode-goat-autosync'], 'seed a stale GOAT route before switching to Go')
      planId = 'individual-go'
      host.config.plan = 'go'
      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.ok, true)
      assert.equal(enabled.value.go.registered, true)
      assert.equal(savedSelections.length, 1)
      assert.equal(savedSelections[0].provider, GO_PROVIDER_ID)
      assert.ok(goProviderModels().some((model) => model.id === savedSelections[0].model))
      assert.equal(host.providers['commandcode-goat-autosync'], undefined, 'stale official route is removed as soon as Go is enabled')

      const synced = await host.call('/sync')
      assert.equal(synced.ok, true)
      assert.equal(host.providers['commandcode-goat-autosync'], undefined, 'stale official route is removed for the Go tier')
    }, { subscription: () => planId })
  })

  it('migrates live sessions from stale generated routes to the Go provider when Go is enabled', async () => {
    const llm = { registerAdapter() { return () => {} } }
    const stale = fakeSessionAgent({ id: 'stale', provider: 'commandcode-goat-autosync' })
    const unrelated = fakeSessionAgent({ id: 'unrelated', provider: 'deepseek', model: 'deepseek-chat' })
    const running = fakeSessionAgent({ id: 'running', status: 'running', provider: 'commandcode-goat-autosync' })
    const alreadyGo = fakeSessionAgent({ id: 'already-go', provider: GO_PROVIDER_ID })
    const agents = { list: () => [stale, unrelated, running, alreadyGo] }
    const agentDefaultModel = {
      currentSelection: () => ({ provider: GO_PROVIDER_ID, model: 'deepseek/deepseek-v4.1-flash' }),
      saveSelection: async () => {},
    }
    const host = mount({ plan: 'go', autoSync: false }, undefined, { llm, agents, agentDefaultModel })
    await upstream(async () => {
      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.ok, true)
      assert.equal(enabled.value.go.registered, true)
    }, { subscription: () => 'individual-go' })

    assert.equal(stale.model.current().provider, GO_PROVIDER_ID)
    assert.equal(stale.model.current().model, 'deepseek/deepseek-v4.1-flash')
    assert.deepEqual(stale.selected, [{ provider: GO_PROVIDER_ID, model: 'deepseek/deepseek-v4.1-flash' }])
    assert.equal(unrelated.model.current().provider, 'deepseek', 'an unrelated user provider is never touched')
    assert.equal(unrelated.selected.length, 0)
    assert.equal(running.model.current().provider, 'commandcode-goat-autosync', 'a running turn is not modified mid-flight')
    assert.equal(running.selected.length, 0)
    assert.equal(alreadyGo.selected.length, 0)
  })

  it('migrates resumed sessions and running sessions on idle through the global agent events, gated by Go opt-in', async () => {
    const llm = { registerAdapter() { return () => {} } }
    const agents = { list: () => [] }
    const agentDefaultModel = {
      currentSelection: () => ({ provider: GO_PROVIDER_ID, model: 'deepseek/deepseek-v4.1-flash' }),
      saveSelection: async () => {},
    }
    const host = mount({ plan: 'go', autoSync: false }, undefined, { llm, agents, agentDefaultModel })
    const created = host.listeners.find((entry) => entry.name === 'agent/created')
    const status = host.listeners.find((entry) => entry.name === 'agent/status' && entry.options?.global === true)
    assert.ok(created && status, 'the plugin listens for agent lifecycle events')
    assert.equal(created.options?.global, true)
    assert.equal(status.options?.global, true)

    const beforeConsent = fakeSessionAgent({ id: 'before-consent', provider: 'commandcode-goat-autosync' })
    await created.listener({ agent: beforeConsent })
    assert.equal(beforeConsent.model.current().provider, 'commandcode-goat-autosync', 'no migration before Go consent is enabled')

    await upstream(async () => {
      await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
    }, { subscription: () => 'individual-go' })

    const resumed = fakeSessionAgent({ id: 'resumed', provider: 'commandcode-goat-autosync' })
    await created.listener({ agent: resumed })
    assert.equal(resumed.model.current().provider, GO_PROVIDER_ID)
    assert.equal(resumed.selected.length, 1)

    const running = fakeSessionAgent({ id: 'running', status: 'running', provider: 'commandcode-goat-autosync' })
    status.listener({ agent: running, status: 'idle' })
    assert.equal(running.model.current().provider, 'commandcode-goat-autosync')
    running.status = 'idle'
    status.listener({ agent: running, status: 'idle' })
    for (let tick = 0; tick < 4; tick++) await new Promise(setImmediate)
    assert.equal(running.model.current().provider, GO_PROVIDER_ID)
    assert.equal(running.selected.length, 1)
  })

  it('stores a pool account API key through the bridge without echoing the secret', async () => {
    const writes = []
    const credentials = {
      resolve: async () => ({ value: 'sk-main' }),
      describe: async () => ({ writable: true }),
      set: async (ref, value) => { writes.push({ ref, value }) },
      unset: async () => {},
    }
    const llm = { registerAdapter() { return () => {} }, stream() { throw new Error('not used') } }
    const host = mount({ plan: 'goat', autoSync: false }, credentials, { llm, credentials })
    const saved = await host.call('/manage', {
      action: 'account-pool', op: 'save-credential', credentialRef: 'CC_KEY_EXTRA', apiKey: 'sk-extra-secret',
    })
    assert.equal(saved.ok, true)
    assert.deepEqual(writes, [{ ref: 'CC_KEY_EXTRA', value: 'sk-extra-secret' }])
    assert.equal(JSON.stringify(saved).includes('sk-extra-secret'), false)
    assert.equal(saved.value.multiAccount.enabled, false)

    const invalid = await host.call('/manage', {
      action: 'account-pool', op: 'save-credential', credentialRef: 'not a ref', apiKey: 'sk-other',
    })
    assert.equal(invalid.ok, false)
    assert.equal(invalid.code, 'credentials-invalid-ref')
  })

  it('automatically aligns the configured tier with a confirmed account subscription and ignores unconfirmed ones', async () => {
    let planId = 'individual-pro'
    const host = mount({ plan: 'goat', autoSync: false })
    await upstream(async () => {
      const first = await host.call('/usage')
      assert.equal(first.ok, true)
      assert.equal(host.config.plan, 'pro', 'a Pro subscription switches the configured plan away from the default GOAT')
      assert.equal((await host.call('/describe')).value.plan, 'pro')

      planId = 'individual-go'
      await host.call('/usage')
      assert.equal(host.config.plan, 'go', 'a Go subscription selects the experimental Go tier automatically')
      assert.equal((await host.call('/describe')).value.plan, 'go')

      planId = ''
      await host.call('/usage')
      assert.equal(host.config.plan, 'go', 'an unconfirmed subscription never overwrites the last confirmed tier')
    }, { subscription: () => planId })
  })

  it('aggregates task usage through public sessionQuery while skipping side-chat subtrees and never returning prompt content', async () => {
    const read = []
    let activeReads = 0
    let maxActiveReads = 0
    const prompt = 'PRIVATE-PROMPT-CONTENT-MUST-NOT-LEAVE-HOST'
    const rootEvents = [
      { type: 'user/message', time: 1000, data: { content: [{ type: 'text', text: prompt }] } },
      { type: 'assistant/message', time: 2000, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: prompt }], source: { provider: 'commandcode-goat-autosync', model: 'vendor/a' } }, stream: [], usage: { inputTokens: 80, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 0, totalTokens: 105 } } },
    ]
    const host = mount({ autoSync: false }, undefined, {
      sessionQuery: {
        async listSessions() { return [{ header: { id: 'root-session' } }, { header: { id: 'child-session' } }] },
        async traceSession(id) {
          assert.equal(id, 'root-session')
          return { target: { header: { id: 'root-session' } }, root: { header: { id: 'root-session' } }, ancestors: [], complete: true, descendants: [
            { session: { header: { id: 'child-session', origin: 'subagent' } }, descendants: [] },
            { session: { header: { id: 'side-session', origin: 'side' } }, descendants: [
              { session: { header: { id: 'hidden-side-child', origin: 'subagent' } }, descendants: [] },
            ] },
          ] }
        },
        async readSession(id) {
          activeReads += 1
          maxActiveReads = Math.max(maxActiveReads, activeReads)
          read.push(id)
          await new Promise(setImmediate)
          activeReads -= 1
          if (id === 'root-session') return { session: { id, origin: undefined }, inheritedEventCount: 0, events: rootEvents }
          if (id === 'child-session') return { session: { id, origin: 'subagent' }, inheritedEventCount: 0, events: [
            { type: 'compaction/summary', time: 3000, data: { provider: 'commandcode-goat-anthropic', model: 'claude-child', usage: { inputTokens: 10, outputTokens: 5 }, summary: [{ type: 'text', text: prompt }] } },
          ] }
          throw new Error(`unexpected read of ${id}`)
        },
      },
    })
    const result = await host.call('/session-usage', { sessionId: 'root-session' })
    assert.equal(result.ok, true)
    assert.deepEqual(read, ['root-session', 'child-session'], 'side-chat origin and its subtree are not read')
    assert.equal(result.value.totals.totalTokens, 120)
    assert.equal(result.value.totals.branches, 1)
    assert.equal(result.value.byModel.find((entry) => entry.model === 'claude-child').totalTokens, 15)
    assert.deepEqual(result.value.byKind.map((entry) => entry.kind).sort(), ['assistant', 'compaction'])
    assert.ok(result.value.gaps.some((gap) => gap.code === 'non-subagent-descendant-skipped' && gap.sessionId === 'side-session'))
    assert.equal(result.value.pricing.status, 'unavailable')
    assert.equal(result.value.privacy.stored, false)
    assert.equal(result.value.pricing.stale, true, 'missing catalog evidence is stale, never fresh')
    assert.equal(result.value.pricing.ageDays, null)
    assert.equal(result.value.pricing.staleAfterDays, 14)
    assert.equal(JSON.stringify(result).includes(prompt), false, 'only accounting data crosses the bridge')
    const account = await host.call('/session-usage', { scope: 'all' })
    assert.equal(account.ok, true)
    assert.equal(account.value.scope, 'account')
    assert.equal(account.value.targetId, 'account')
    assert.equal(account.value.totals.totalTokens, 120)
    assert.deepEqual(read, ['root-session', 'child-session', 'root-session', 'child-session'], 'account scope reads each listed session once without invoking trace')
    assert.equal(maxActiveReads, 1, 'complete raw logs are read one at a time and folded before the next clone')
    assert.equal(JSON.stringify(account).includes(prompt), false)
    const unavailable = await mount().call('/session-usage', { sessionId: 'any' })
    assert.equal(unavailable.ok, false)
    assert.equal(unavailable.code, 'session-usage-unavailable')
  })

  it('keeps a newly discovered model disabled while auto-enable is off until the user opts in, and never resets that choice on refresh', async () => {
    const first = models[0]
    const second = models[1]
    const host = mount()
    let list = [first]
    const catalogEntries = [entries[0]]
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      assert.deepEqual(host.providers['commandcode-goat-autosync'].models.map((model) => model.id), ['vendor/a'])
      await host.call('/manage', { action: 'options', options: { autoEnableNewModels: false } })
      list = [first, second]
      catalogEntries.splice(0, catalogEntries.length, entries[0], entries[1])
      assert.equal((await host.call('/sync')).ok, true)
      assert.deepEqual(host.providers['commandcode-goat-autosync'].models.map((model) => model.id), ['vendor/a'])
      let state = (await host.call('/manage', { action: 'state' })).value
      let beta = state.models.find((model) => model.id === 'vendor/b')
      assert.equal(beta.autoDisabled, true)
      assert.equal(beta.selected, false)
      assert.equal(state.autoEnableNewModels, false)
      // A second catalog refresh must not silently adopt the model into the
      // known snapshot: it remains disabled until an explicit user opt-in.
      assert.equal((await host.call('/sync')).ok, true)
      state = (await host.call('/manage', { action: 'state' })).value
      assert.equal(state.models.find((model) => model.id === 'vendor/b').autoDisabled, true)
      await host.call('/manage', { action: 'preference', id: 'vendor/b', preference: { hidden: false } })
      state = (await host.call('/manage', { action: 'state' })).value
      beta = state.models.find((model) => model.id === 'vendor/b')
      assert.equal(beta.autoDisabled, false)
      assert.equal(beta.selected, true)
      assert.equal((await host.call('/sync')).ok, true)
      assert.deepEqual(host.providers['commandcode-goat-autosync'].models.map((model) => model.id), ['vendor/a', 'vendor/b'])
      await host.call('/sync')
      state = (await host.call('/manage', { action: 'state' })).value
      assert.equal(state.models.find((model) => model.id === 'vendor/b').selected, true, 'manual opt-in survives later refreshes')
    }, { list: () => list, entries: catalogEntries })
  })

  it('returns a model preset to upstream defaults without mistaking its own previous output for a manual edit', async () => {
    const host = mount()
    await upstream(async () => {
      await host.call('/sync')
      await host.call('/manage', { action: 'preference', id: 'vendor/a', preference: { reasoningPreset: 'off' } })
      await host.call('/sync')
      assert.equal(host.providers['commandcode-goat-autosync'].models[0].reasoningEfforts, false)
      await host.call('/manage', { action: 'preference', id: 'vendor/a', preference: { reasoningPreset: 'auto' } })
      await host.call('/sync')
      assert.deepEqual(host.providers['commandcode-goat-autosync'].models[0].reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'high' })
      const state = await host.call('/manage', { action: 'state' })
      assert.deepEqual(state.value.notifications.filter((event) => event.type === 'model'), [])
    })
  })

  it('rejects a late account response after the credential reference changes', async () => {
    const host = mount({ targetApiKeyEnv: 'OLD' })
    const before = fetch
    let start, release
    const started = new Promise((resolve) => { start = resolve })
    const gate = new Promise((resolve) => { release = resolve })
    globalThis.fetch = async () => { start(); await gate; return Response.json({ user: { id: 'old' }, totalCount: 1, credits: {}, data: {} }) }
    try {
      const pending = host.call('/usage')
      await started
      host.config.targetApiKeyEnv = 'NEW'
      release()
      assert.equal((await pending).code, 'account-changed')
      assert.equal((await host.call('/describe')).value.subscription, undefined)
    } finally { globalThis.fetch = before }
  })

  it('retains last-known vision and tier filtering when the catalog becomes unavailable', async () => {
    const host = mount()
    await upstream(async () => {
      await host.call('/sync')
      const before = fetch
      globalThis.fetch = (url, init) => String(url).includes('/docs/') ? Promise.reject(new Error('fixture outage')) : before(url, init)
      try {
        const result = await host.call('/sync')
        assert.equal(result.ok, true)
        assert.equal(result.value.catalog.available, false)
        assert.deepEqual(host.providers['commandcode-goat-autosync'].models[0].input, ['text', 'image'])
      } finally { globalThis.fetch = before }
    })
  })

  it('previews without provider writes and rejects a stale confirmation', async () => {
    const host = mount()
    await upstream(async () => {
      const preview = await host.call('/sync', { dryRun: true })
      assert.equal(preview.ok, true)
      assert.deepEqual(host.providers, {})
      assert.equal(preview.value.preview.diff.summary.added, 2)
      await host.call('/manage', { action: 'preference', id: 'vendor/a', preference: { hidden: true } })
      const stale = await host.call('/sync', { previewToken: preview.value.preview.token })
      assert.equal(stale.code, 'preview-stale')
      assert.deepEqual(host.providers, {})
    })
  })
  it('rejects confirmation if a provider is edited while discovery is in flight', async () => {
    const host = mount()
    await upstream(async () => {
      await host.call('/sync')
      const preview = await host.call('/sync', { dryRun: true })
      const before = fetch
      let start, release
      const started = new Promise((resolve) => { start = resolve })
      const gate = new Promise((resolve) => { release = resolve })
      globalThis.fetch = async (url, init) => {
        if (String(url).includes('/models')) { start(); await gate }
        return before(url, init)
      }
      try {
        const pending = host.call('/sync', { previewToken: preview.value.preview.token })
        await started
        host.providers['commandcode-goat-autosync'].models[0].contextWindow = 1234
        release()
        assert.equal((await pending).code, 'preview-stale')
        assert.equal(host.providers['commandcode-goat-autosync'].models[0].contextWindow, 1234)
      } finally { release(); globalThis.fetch = before }
    })
  })
  it('previews a customized empty route as preserved', async () => {
    const host = mount()
    await upstream(async () => {
      await host.call('/sync')
      const route = host.providers['commandcode-goat-autosync']
      route.models[0].contextWindow = 1234
      await host.call('/manage', { action: 'options', options: { onlyFavorites: true } })
      const preview = await host.call('/sync', { dryRun: true })
      assert.equal(preview.value.preview.diff.summary.removed, 0)
      assert.ok(preview.value.diagnostics.some((message) => message.includes('is retained')))
      const applied = await host.call('/sync', { previewToken: preview.value.preview.token })
      assert.equal(applied.ok, true)
      assert.equal(host.providers['commandcode-goat-autosync'].models[0].contextWindow, 1234)
    })
  })
  it('publishes selected favorite models with a preset and never automatically probes them', async () => {
    const host = mount()
    await upstream(async (calls) => {
      await host.call('/manage', { action: 'models' })
      await host.call('/manage', { action: 'preference', id: 'vendor/a', preference: { favorite: true, reasoningPreset: 'deep' } })
      await host.call('/manage', { action: 'options', options: { onlyFavorites: true } })
      const synced = await host.call('/sync')
      assert.equal(synced.ok, true)
      const published = host.providers['commandcode-goat-autosync'].models
      assert.equal(published.length, 1)
      assert.deepEqual(published[0].reasoningEfforts, { off: null, high: 'high', max: 'high' })
      assert.equal(calls.some((call) => /chat\/completions|messages$|responses$/.test(call.url)), false)
      const state = await host.call('/manage', { action: 'state' })
      assert.equal(state.value.models.length, 2)
      assert.equal(state.value.models.find((model) => model.id === 'vendor/a').preference.favorite, true)
    })
  })
  it('exports portable preferences, previews import and keeps connection settings private', async () => {
    const host = mount({ targetApiKeyEnv: 'PRIVATE_REF', targetBaseURL: 'https://private.invalid/v1' })
    const exported = await host.call('/manage', { action: 'export' })
    assert.equal(JSON.stringify(exported).includes('PRIVATE_REF'), false)
    const doc = exported.value.document
    doc.configuration.onlyFavorites = true
    const preview = await host.call('/manage', { action: 'import-preview', document: doc })
    assert.equal(host.config.onlyFavorites, undefined)
    const applied = await host.call('/manage', { action: 'import-apply', document: doc, baseSignature: preview.value.baseSignature })
    assert.equal(applied.ok, true)
    assert.equal(host.config.onlyFavorites, true)
    assert.equal(host.config.targetApiKeyEnv, 'PRIVATE_REF')
    assert.equal(host.config.targetBaseURL, 'https://private.invalid/v1')
  })
  it('records a quota crossing once and supports read/clear actions', async () => {
    const host = mount({ alertThresholds: { enabled: true } })
    await upstream(async () => {
      await host.call('/usage')
      await host.call('/usage')
      let state = await host.call('/manage', { action: 'state' })
      assert.equal(state.value.notifications.filter((event) => event.type === 'quota').length, 1)
      state = await host.call('/manage', { action: 'notifications-read' })
      assert.ok(state.value.notifications.every((event) => event.read))
      state = await host.call('/manage', { action: 'notifications-clear' })
      assert.deepEqual(state.value.notifications, [])
    }, { credits: { credits: { monthlyCredits: 20, purchasedCredits: 0, freeCredits: 0 }, windowLimits: { fiveHour: { used: 90, cap: 100, resetAt: 1800000000000 } } } })
  })
  it('notifies on model additions/removals once across repeated successful syncs', async () => {
    const host = mount()
    let current = models
    await upstream(async () => {
      await host.call('/sync')
      current = [models[0], { ...models[1], id: 'vendor/new' }]
      await host.call('/sync')
      await host.call('/sync')
      const state = await host.call('/manage', { action: 'state' })
      assert.deepEqual(state.value.notifications.filter((event) => event.type === 'model').map((event) => event.change).sort(), ['added', 'removed'])
    }, { list: () => current })
  })
})

/** In-memory stand-in for the parts of DSH's credential service this card uses. */
function credentialStore(initial, { writable = true } = {}) {
  let stored = initial
  const calls = []
  const envValue = (ref) => {
    const value = process.env[ref]
    return typeof value === 'string' && value !== '' ? value : undefined
  }
  return {
    calls,
    peek: () => stored,
    async resolve(ref) {
      if (stored !== undefined) return { value: stored, source: 'store' }
      const ambient = envValue(ref)
      return ambient === undefined ? undefined : { value: ambient, source: 'env' }
    },
    async describe(ref) {
      const ambient = envValue(ref)
      const configured = stored !== undefined || ambient !== undefined
      return {
        configured,
        writable,
        ...(stored !== undefined ? { source: 'store', masked: `••••${stored.slice(-4)}` }
          : ambient !== undefined ? { source: 'env' } : {}),
      }
    },
    async set(ref, value) {
      calls.push({ op: 'set', ref, value })
      stored = value
    },
    async unset(ref) {
      calls.push({ op: 'unset', ref })
      stored = undefined
    },
  }
}

describe('API key configuration through the host bridge', () => {
  const ENV = 'CC_APIKEY_HOST_TEST'

  it('describes a stored key with source, writable and clear affordances but never the secret', async () => {
    const store = credentialStore('sk-stored-secret-3456')
    const host = mount({ targetApiKeyEnv: ENV }, store)
    const status = await host.call('/describe')
    assert.equal(status.ok, true)
    assert.equal(status.value.apiKeyEnv, ENV)
    assert.equal(status.value.hasKey, true)
    assert.equal(status.value.keySource, 'credentials')
    assert.equal(status.value.keyWritable, true)
    assert.equal(status.value.keyCanClear, true)
    assert.equal(status.value.keyMasked, '••••3456')
    assert.equal(JSON.stringify(status).includes('sk-stored-secret-3456'), false)
  })

  it('never forwards a long host credential preview or its key prefix to the card', async () => {
    const secret = 'user_V9TupSensitiveBody-ABCD'
    const host = mount({ targetApiKeyEnv: ENV }, {
      async resolve() { return { value: secret, source: 'store' } },
      async describe() { return { configured: true, writable: true, source: 'store', masked: `user_V9Tup${'•'.repeat(160)}` } },
    })
    const status = await host.call('/describe')
    assert.equal(status.ok, true)
    assert.equal(status.value.keyMasked, '••••ABCD')
    assert.equal(JSON.stringify(status).includes('user_V9Tup'), false)
    assert.equal(JSON.stringify(status).includes('SensitiveBody'), false)
    assert.equal(JSON.stringify(status).includes('•'.repeat(20)), false, 'long bullet previews never reach the client')
  })

  it('saves a trimmed key only to the credential store and returns a redacted status', async () => {
    const store = credentialStore(undefined)
    const host = mount({ targetApiKeyEnv: ENV }, store)
    const result = await host.call('/manage', { action: 'api-key', op: 'save', apiKey: '  sk-new-secret-9876  ' })
    assert.equal(result.ok, true)
    assert.equal(result.value.configured, true)
    assert.equal(result.value.source, 'credentials')
    assert.equal(result.value.envName, ENV)
    assert.equal(result.value.masked, '••••9876')
    assert.equal(result.value.canClear, true)
    assert.deepEqual(store.calls, [{ op: 'set', ref: ENV, value: 'sk-new-secret-9876' }])
    assert.equal(store.peek(), 'sk-new-secret-9876')
    assert.equal(JSON.stringify(result).includes('sk-new-secret-9876'), false)
    assert.equal(JSON.stringify(host.config).includes('sk-new-secret-9876'), false)
    const after = await host.call('/describe')
    assert.equal(after.value.hasKey, true)
    assert.equal(after.value.keySource, 'credentials')
    assert.equal(after.value.keyMasked, '••••9876')
  })

  it('rejects empty, spaced, non-ASCII and oversized keys without touching the store', async () => {
    const store = credentialStore(undefined)
    const host = mount({ targetApiKeyEnv: ENV }, store)
    for (const [apiKey, code] of [['', 'api-key-empty'], ['   ', 'api-key-empty'], ['sk bad key', 'api-key-invalid'],
      ['sk-中文密钥', 'api-key-invalid'], ['sk-line\nbreak', 'api-key-invalid'], ['x'.repeat(16385), 'api-key-invalid']]) {
      const result = await host.call('/manage', { action: 'api-key', op: 'save', apiKey })
      assert.equal(result.ok, false)
      assert.equal(result.code, code)
      if (apiKey.trim() !== '') assert.equal(JSON.stringify(result).includes(apiKey.trim()), false)
    }
    assert.deepEqual(store.calls, [])
  })

  it('clears the stored copy while reporting an environment fallback as still active', async () => {
    const previous = process.env[ENV]
    process.env[ENV] = 'sk-env-only-4321'
    try {
      const store = credentialStore('sk-stored-1234')
      const host = mount({ targetApiKeyEnv: ENV }, store)
      const cleared = await host.call('/manage', { action: 'api-key', op: 'clear' })
      assert.equal(cleared.ok, true)
      assert.equal(cleared.value.configured, true)
      assert.equal(cleared.value.source, 'environment')
      assert.equal(cleared.value.canClear, false)
      assert.equal(cleared.value.masked, undefined)
      assert.deepEqual(store.calls, [{ op: 'unset', ref: ENV }])
      assert.equal(store.peek(), undefined)
      const status = await host.call('/describe')
      assert.equal(status.value.hasKey, true)
      assert.equal(status.value.keySource, 'environment')
      assert.equal(status.value.keyCanClear, false)
    } finally {
      if (previous === undefined) delete process.env[ENV]
      else process.env[ENV] = previous
    }
  })

  it('reports a read-only or unavailable credential store without pretending to save', async () => {
    const readOnly = credentialStore(undefined, { writable: false })
    const blocked = mount({ targetApiKeyEnv: ENV }, readOnly)
    for (const op of [{ op: 'save', apiKey: 'sk-test-1234' }, { op: 'clear' }]) {
      const result = await blocked.call('/manage', { action: 'api-key', ...op })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'credentials-read-only')
    }
    assert.deepEqual(readOnly.calls, [])

    const unavailable = mount({ targetApiKeyEnv: ENV }, {})
    const save = await unavailable.call('/manage', { action: 'api-key', op: 'save', apiKey: 'sk-test-1234' })
    assert.equal(save.ok, false)
    assert.equal(save.code, 'credentials-unavailable')
    const clear = await unavailable.call('/manage', { action: 'api-key', op: 'clear' })
    assert.equal(clear.ok, false)
    assert.equal(clear.code, 'credentials-unavailable')
    assert.equal(JSON.stringify(save).includes('sk-test-1234'), false)
  })

  it('lets a newly saved key override an environment fallback and become clearable', async () => {
    const previous = process.env[ENV]
    process.env[ENV] = 'sk-env-fallback-1111'
    try {
      const store = credentialStore(undefined)
      const host = mount({ targetApiKeyEnv: ENV }, store)
      const before = await host.call('/describe')
      assert.equal(before.value.hasKey, true)
      assert.equal(before.value.keySource, 'environment')
      assert.equal(before.value.keyCanClear, false)
      const saved = await host.call('/manage', { action: 'api-key', op: 'save', apiKey: 'sk-stored-override-2222' })
      assert.equal(saved.ok, true)
      assert.equal(saved.value.source, 'credentials')
      assert.equal(saved.value.canClear, true)
      assert.equal(store.peek(), 'sk-stored-override-2222')
    } finally {
      if (previous === undefined) delete process.env[ENV]
      else process.env[ENV] = previous
    }
  })

  it('verifies a key through read-only account endpoints and invalidates that proof when the key changes', async () => {
    const store = credentialStore('sk-verify-me-1234')
    const host = mount({ targetApiKeyEnv: ENV }, store)
    await upstream(async () => {
      const verified = await host.call('/manage', { action: 'api-key', op: 'verify' })
      assert.equal(verified.ok, true)
      assert.equal(verified.value.verified, true)
      assert.equal(verified.value.source, 'credentials')
      assert.ok(Number.isFinite(verified.value.verifiedAt))
      assert.equal(verified.value.verifiedAccount, 'fake')
      assert.equal(verified.value.verifiedPlan, 'GOAT')
      assert.equal(JSON.stringify(verified).includes('sk-verify-me-1234'), false)
      const described = await host.call('/describe')
      assert.equal(described.value.keyVerifiedAt, verified.value.verifiedAt)
      assert.equal(described.value.keyVerifiedPlan, 'GOAT')
      assert.equal(described.value.keyVerifiedAccount, 'fake')
      assert.equal(JSON.stringify(described).includes('sk-verify-me-1234'), false)

      // Saving a different key clears the old proof until that key is verified.
      await host.call('/manage', { action: 'api-key', op: 'save', apiKey: 'sk-different-5678' })
      const afterReplace = await host.call('/describe')
      assert.equal('keyVerifiedAt' in afterReplace.value, false)
      await host.call('/manage', { action: 'api-key', op: 'verify' })
      const reverified = await host.call('/describe')
      assert.ok(Number.isFinite(reverified.value.keyVerifiedAt))
      await host.call('/manage', { action: 'api-key', op: 'clear' })
      const afterClear = await host.call('/describe')
      assert.equal('keyVerifiedAt' in afterClear.value, false)
    })
  })

  it('completes browser authorization through the host bridge, validates before replacing the key and returns only redacted proof', async () => {
    const store = credentialStore('sk-previous-0000')
    const host = mount({ targetApiKeyEnv: ENV, autoSync: false }, store)
    await upstream(async () => {
      const started = await host.call('/manage', { action: 'browser-auth', op: 'start' })
      assert.equal(started.ok, true)
      const auth = new URL(started.value.authorizeUrl)
      assert.equal(`${auth.origin}${auth.pathname}`, 'https://commandcode.ai/studio/auth/cli')
      const callback = new URL(auth.searchParams.get('callback'))
      assert.equal(callback.hostname, '127.0.0.1')
      const state = auth.searchParams.get('state')
      const resumed = await host.call('/manage', { action: 'browser-auth', op: 'current' })
      assert.equal(resumed.value.status, 'waiting')
      assert.equal(resumed.value.attemptId, started.value.attemptId)
      assert.equal(resumed.value.authorizeUrl, started.value.authorizeUrl, 'a remounted settings view can show the same live authorization link')
      assert.equal(Object.hasOwn(resumed.value, 'apiKey'), false)
      assert.equal(Object.hasOwn(resumed.value, 'state'), false)
      const key = 'sk-browser-authorized-3456'
      const redirected = await nativeFetch(callback, { method: 'POST', redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ apiKey: key, state, userId: 'u-browser', userName: 'fake', keyName: 'DSH' }) })
      assert.equal(redirected.status, 303)
      const complete = redirected.headers.get('location')
      const landed = await nativeFetch(new URL(complete, callback.origin))
      assert.equal(landed.status, 200)
      let status
      for (let attempt = 0; attempt < 100; attempt++) {
        status = await host.call('/manage', { action: 'browser-auth', op: 'status', attemptId: started.value.attemptId })
        if (status.value?.status === 'succeeded' || status.value?.status === 'failed') break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.equal(status.value.status, 'succeeded')
      assert.equal(status.value.key.source, 'credentials')
      assert.equal(status.value.key.verifiedAccount, 'fake')
      assert.equal(status.value.key.verifiedPlan, 'GOAT')
      assert.equal(store.peek(), key)
      assert.equal(JSON.stringify(status).includes(key), false, 'the authorized key never crosses the bridge')
      assert.equal(JSON.stringify(status).includes(state), false, 'the callback state never crosses the bridge')
      const described = await host.call('/describe')
      assert.equal(described.value.keySource, 'credentials')
      assert.equal(described.value.keyVerifiedAccount, 'fake')
      assert.equal(JSON.stringify(described).includes(key), false)
    })
  })

  it('reports a rejected key as a coded verification failure rather than a verified account', async () => {
    const store = credentialStore('sk-rejected-9999')
    const host = mount({ targetApiKeyEnv: ENV }, store)
    const before = fetch
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'invalid key' }), text: async () => 'invalid key' })
    try {
      const result = await host.call('/manage', { action: 'api-key', op: 'verify' })
      assert.equal(result.ok, false)
      assert.equal(result.code, 'api-key-rejected')
      assert.equal(JSON.stringify(result).includes('sk-rejected-9999'), false)
      const described = await host.call('/describe')
      assert.equal('keyVerifiedAt' in described.value, false)
    } finally {
      globalThis.fetch = before
    }
  })

  it('reports rate-limited and quota-exhausted account endpoints as distinct coded verification failures', async () => {
    const store = credentialStore('sk-verify-rate-1234')
    const host = mount({ targetApiKeyEnv: ENV }, store)
    const before = fetch
    try {
      for (const [status, code] of [[429, 'key-verify-rate-limited'], [402, 'key-verify-quota-exhausted']]) {
        globalThis.fetch = async () => ({
          ok: false, status,
          json: async () => ({ error: 'account endpoint blocked' }),
          text: async () => 'account endpoint blocked',
        })
        const result = await host.call('/manage', { action: 'api-key', op: 'verify' })
        assert.equal(result.ok, false, String(status))
        assert.equal(result.code, code, String(status))
        assert.equal(JSON.stringify(result).includes('sk-verify-rate-1234'), false)
        const described = await host.call('/describe')
        assert.equal('keyVerifiedAt' in described.value, false)
      }
    } finally {
      globalThis.fetch = before
    }
  })

  it('schedules a background sync after saving the first key when routes are still missing', async () => {
    const store = credentialStore(undefined)
    const host = mount({ targetApiKeyEnv: ENV, autoSync: true }, store)
    await upstream(async () => {
      const saved = await host.call('/manage', { action: 'api-key', op: 'save', apiKey: 'sk-first-key-2468' })
      assert.equal(saved.ok, true)
      for (let turn = 0; turn < 20 && host.providers['commandcode-goat-autosync'] === undefined; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      assert.ok(host.providers['commandcode-goat-autosync'], 'the missing provider route was published without another click')
      assert.equal(saved.value.configured, true)
    })
  })

  it('detects the account tier from a newly saved key before auto-syncing', async () => {
    const store = credentialStore(undefined)
    const host = mount({ targetApiKeyEnv: ENV, autoSync: true, plan: 'goat' }, store)
    await upstream(async () => {
      const saved = await host.call('/manage', { action: 'api-key', op: 'save', apiKey: 'sk-pro-key-2468' })
      assert.equal(saved.ok, true)
      for (let turn = 0; turn < 100 && host.providers['commandcode-pro-autosync'] === undefined; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      assert.equal(host.config.plan, 'pro', 'the saved key identified the Pro plan before syncing')
      assert.ok(host.providers['commandcode-pro-autosync'], 'the Pro route was published without a manual tier switch')
      assert.equal(host.providers['commandcode-goat-autosync'], undefined, 'the pre-detection default GOAT route was not written')
    }, { subscription: () => 'individual-pro' })
  })

  it('clears an orphaned commandcode search selection on Go and lets the user enable and switch providers', async () => {
    const web = fakeSearchWeb({
      'deepseek-search-api': { available: () => true },
      'deepseek-official': { available: () => true },
    })
    const host = mount({ plan: 'go', autoSync: false, webSearch: false }, undefined, {
      web, webConfig: { searchProvider: 'commandcode' },
    })
    await waitFor(() => host.webConfig.searchProvider === undefined, 'startup releases the orphaned search selection when webSearch is off')
    let response = await host.call('/manage', { action: 'web-search', op: 'status' })
    assert.equal(response.ok, true, JSON.stringify(response))
    assert.equal(response.value.search.enabled, false)
    assert.equal(response.value.search.rawWebSearch, false)
    assert.equal(response.value.search.configured, undefined)
    assert.equal(response.value.search.providers.find((entry) => entry.id === 'commandcode').available, false)

    response = await host.call('/manage', { action: 'web-search', op: 'set-provider', provider: 'commandcode' })
    assert.equal(response.ok, true, JSON.stringify(response))
    assert.equal(host.config.webSearch, true)
    assert.equal(host.webConfig.searchProvider, 'commandcode')
    assert.equal(response.value.search.enabled, true)
    assert.equal(response.value.search.providers.find((entry) => entry.id === 'commandcode').available, true)

    response = await host.call('/manage', { action: 'web-search', op: 'set-provider', provider: 'deepseek-search-api' })
    assert.equal(response.ok, true, JSON.stringify(response))
    assert.equal(host.config.webSearch, false)
    assert.equal(response.value.search.configured, 'deepseek-search-api')
    assert.equal(response.value.search.enabled, false)
    assert.equal(host.webConfig.searchProvider, 'deepseek-search-api')

    response = await host.call('/manage', { action: 'web-search', op: 'set-provider', provider: '' })
    assert.equal(response.value.search.configured, undefined)
    assert.equal(host.webConfig.searchProvider, undefined)
  })

  it('enables Command Code search and switches to another provider cleanly', async () => {
    const web = fakeSearchWeb({
      'deepseek-search-api': { available: () => true },
      'deepseek-official': { available: () => true },
    })
    const host = mount({ plan: 'goat', autoSync: false, webSearch: false }, undefined, {
      web, webConfig: { searchProvider: 'commandcode' },
    })
    await waitFor(() => host.webConfig.searchProvider === undefined, 'startup clears an orphaned commandcode selection')
    let response = await host.call('/manage', { action: 'web-search', op: 'set-provider', provider: 'commandcode' })
    assert.equal(response.ok, true)
    assert.equal(host.config.webSearch, true)
    assert.equal(host.webConfig.searchProvider, 'commandcode')
    assert.equal(response.value.search.enabled, true)
    assert.equal(response.value.search.providers.find((entry) => entry.id === 'commandcode').available, true)

    response = await host.call('/manage', { action: 'web-search', op: 'set-provider', provider: 'deepseek-official' })
    assert.equal(response.ok, true)
    assert.equal(host.config.webSearch, false)
    assert.equal(host.webConfig.searchProvider, 'deepseek-official')
    assert.equal(response.value.search.enabled, false)
    assert.equal(response.value.search.configured, 'deepseek-official')
  })

  it('adds an account from only its API key, records identity, plan and quota, and rolls back rejected keys', async () => {
    const store = refCredentialStore({})
    const services = multiAccountServices()
    const host = mount({ plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
    })
    const previous = globalThis.fetch
    globalThis.fetch = usageFetchFor({
      'sk-backup': { id: 'u-backup', userName: 'backup-user', planId: 'individual-goat', monthlyCredits: 10, fiveUsed: 1, weeklyUsed: 3, totalCount: 40, completedCount: 40 },
    })
    try {
      const saved = await host.call('/manage', {
        action: 'account-pool', op: 'add-account',
        apiKey: 'sk-backup',
      })
      assert.equal(saved.ok, true, JSON.stringify(saved))
      assert.equal(saved.value.multiAccount.enabled, true)
      const backup = saved.value.multiAccount.accounts.find((account) => account.id === 'backup-1')
      assert.ok(backup, 'account id is allocated automatically')
      assert.equal(backup.credentialRef, 'COMMANDCODE_ACCOUNT_1_API_KEY')
      assert.equal(backup.label, 'backup-user')
      assert.equal(backup.accountPlan, 'goat')
      assert.equal(backup.current, true)
      assert.equal(backup.usage.plan.tier, 'goat')
      assert.equal(backup.usage.account.userName, 'backup-user')
      assert.equal(backup.usage.credits.fiveHour.used, 1)
      assert.equal(backup.usage.credits.monthlyCredits, 10)
      assert.equal(store.stored.get('COMMANDCODE_ACCOUNT_1_API_KEY'), 'sk-backup')
      assert.equal(JSON.stringify(saved).includes('sk-backup'), false)

      const rejected = await host.call('/manage', {
        action: 'account-pool', op: 'add-account',
        apiKey: 'sk-invalid',
      })
      assert.equal(rejected.ok, false)
      assert.equal(rejected.code, 'api-key-rejected')
      assert.equal(store.stored.has('COMMANDCODE_ACCOUNT_2_API_KEY'), false, 'the rejected key is rolled back from the credential store')
      const status = await host.call('/manage', { action: 'account-pool', op: 'status' })
      assert.equal(status.value.multiAccount.accounts.length, 1)
    } finally {
      globalThis.fetch = previous
    }
  })

  it('serves only the selected account quota and switches accounts without summing same-plan usage', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-primary', CC_KEY_BACKUP: 'sk-backup' })
    const services = multiAccountServices()
    const host = mount({ plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
    })
    const previous = globalThis.fetch
    globalThis.fetch = usageFetchFor({
      'sk-primary': { id: 'u-primary', userName: 'primary-user', planId: 'individual-goat', monthlyCredits: 20, fiveUsed: 2, weeklyUsed: 5, totalCount: 100, completedCount: 95 },
      'sk-backup': { id: 'u-backup', userName: 'backup-user', planId: 'individual-goat', monthlyCredits: 10, fiveUsed: 1, weeklyUsed: 3, totalCount: 40, completedCount: 40 },
    })
    try {
      const single = await host.call('/usage')
      assert.equal(single.ok, true, JSON.stringify(single))
      assert.equal(single.value.credits.fiveHour.used, 2)

      let response = await host.call('/manage', {
        action: 'account-pool', op: 'add', enable: true,
        account: { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', enabled: true, modelRules: '*' },
      })
      assert.equal(response.ok, true, JSON.stringify(response))
      response = await host.call('/manage', {
        action: 'account-pool', op: 'add-account',
        account: { id: 'backup', label: 'Backup', credentialRef: 'CC_KEY_BACKUP', enabled: true, modelRules: '*' },
        apiKey: 'sk-backup',
      })
      assert.equal(response.ok, true, JSON.stringify(response))

      response = await host.call('/manage', { action: 'account-pool', op: 'usage' })
      assert.equal(response.ok, true, JSON.stringify(response))
      assert.equal(response.value.multiAccount.activePlan, 'goat')
      assert.equal(response.value.multiAccount.currentAccountId, 'primary')
      for (const account of response.value.multiAccount.accounts) {
        assert.ok(account.usage, `${account.id} has a quota snapshot`)
        assert.equal(account.usage.plan.tier, 'goat')
        assert.ok(account.usage.credits.fiveHour)
        assert.ok(account.usage.monthly.known)
      }

      const primaryOnly = await host.call('/usage')
      assert.equal(primaryOnly.ok, true, JSON.stringify(primaryOnly))
      assert.equal(primaryOnly.value.multiAccount, undefined, 'the usage endpoint never returns a summed report')
      assert.equal(primaryOnly.value.credits.monthlyCredits, 20)
      assert.equal(primaryOnly.value.credits.fiveHour.used, 2)
      assert.equal(primaryOnly.value.monthly.used, 50)

      response = await host.call('/manage', { action: 'account-pool', op: 'select', id: 'backup' })
      assert.equal(response.ok, true, JSON.stringify(response))
      assert.equal(response.value.multiAccount.currentAccountId, 'backup')
      assert.equal(response.value.multiAccount.activePlan, 'goat')
      const backupOnly = await host.call('/usage')
      assert.equal(backupOnly.ok, true, JSON.stringify(backupOnly))
      assert.equal(backupOnly.value.multiAccount, undefined)
      assert.equal(backupOnly.value.credits.monthlyCredits, 10)
      assert.equal(backupOnly.value.credits.fiveHour.used, 1)
      assert.equal(backupOnly.value.monthly.used, 60)
    } finally {
      globalThis.fetch = previous
    }
  })

  it('keeps failover groups separate across tiers and switches the active tier and model when selecting an account', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-goat', CC_KEY_PRO: 'sk-pro' })
    const services = multiAccountServices()
    let selection = { provider: 'commandcode-pool', model: 'vendor/missing-model' }
    const savedSelections = []
    services.agentDefaultModel = {
      currentSelection: () => ({ ...selection }),
      saveSelection: async (next) => { selection = { ...next }; savedSelections.push({ ...next }) },
    }
    const host = mount({ plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
    })
    const previous = globalThis.fetch
    globalThis.fetch = usageFetchFor({
      'sk-goat': { id: 'u-primary', userName: 'primary-user', planId: 'individual-goat', monthlyCredits: 20, fiveUsed: 2, weeklyUsed: 5, totalCount: 100, completedCount: 95 },
      'sk-pro': { id: 'u-pro', userName: 'pro-user', planId: 'individual-pro', monthlyCredits: 30, fiveUsed: 4, weeklyUsed: 9, totalCount: 60, completedCount: 60 },
    })
    try {
      const primaryUsage = await host.call('/usage')
      assert.equal(primaryUsage.ok, true, JSON.stringify(primaryUsage))
      let response = await host.call('/manage', {
        action: 'account-pool', op: 'add', enable: true,
        account: { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', enabled: true, modelRules: '*' },
      })
      assert.equal(response.ok, true, JSON.stringify(response))
      response = await host.call('/manage', {
        action: 'account-pool', op: 'add-account',
        account: { id: 'pro', label: 'Pro', credentialRef: 'CC_KEY_PRO', enabled: true, modelRules: '*' },
        apiKey: 'sk-pro',
      })
      assert.equal(response.ok, true, JSON.stringify(response))
      assert.equal(response.value.multiAccount.activePlan, 'goat')
      assert.equal(response.value.multiAccount.currentAccountId, 'primary')
      assert.equal(response.value.multiAccount.accountCount, 1)
      assert.equal(response.value.multiAccount.internalRoutes.length, 1)
      assert.equal(response.value.multiAccount.internalRoutes[0].credentialRef, 'CC_KEY_PRIMARY')
      assert.equal(response.value.multiAccount.accounts.find((account) => account.id === 'pro').accountPlan, 'pro')
      assert.equal(response.value.multiAccount.accounts.find((account) => account.id === 'pro').current, false)
      const described = await host.call('/describe')
      assert.equal(described.value.multiAccount.enabled, true)
      assert.equal(described.value.multiAccount.registered, true)
      assert.equal(described.value.multiAccount.active, true)

      response = await host.call('/manage', { action: 'account-pool', op: 'select', id: 'pro' })
      assert.equal(response.ok, true, JSON.stringify(response))
      assert.equal(response.value.multiAccount.activePlan, 'pro')
      assert.equal(response.value.multiAccount.currentAccountId, 'pro')
      assert.equal(response.value.multiAccount.accountCount, 1)
      assert.equal(response.value.multiAccount.internalRoutes[0].credentialRef, 'CC_KEY_PRO')
      assert.equal(response.value.multiAccount.modelSwitch.changed, true)
      assert.equal(selection.provider, 'commandcode-pool')
      assert.equal(selection.model, 'vendor/a')
      assert.ok(savedSelections.length >= 1)

      const proUsage = await host.call('/usage')
      assert.equal(proUsage.ok, true, JSON.stringify(proUsage))
      assert.equal(proUsage.value.plan.name, 'Pro')
      assert.equal(proUsage.value.credits.monthlyCredits, 30)
      assert.equal(proUsage.value.credits.fiveHour.used, 4)
      assert.equal(proUsage.value.multiAccount, undefined)

      response = await host.call('/manage', { action: 'account-pool', op: 'select', id: 'primary' })
      assert.equal(response.ok, true, JSON.stringify(response))
      assert.equal(response.value.multiAccount.activePlan, 'goat')
      assert.equal(response.value.multiAccount.currentAccountId, 'primary')
      assert.equal(response.value.multiAccount.internalRoutes[0].credentialRef, 'CC_KEY_PRIMARY')
    } finally {
      globalThis.fetch = previous
    }
  })

  it('imports the existing current key as the primary account without a separate add-current step', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-primary' })
    const services = multiAccountServices()
    const host = mount({ plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
    })
    const previous = globalThis.fetch
    globalThis.fetch = usageFetchFor({
      'sk-primary': { id: 'u-primary', userName: 'primary-user', planId: 'individual-goat', monthlyCredits: 20, fiveUsed: 2, weeklyUsed: 5, totalCount: 100, completedCount: 95 },
    })
    try {
      const imported = await host.call('/manage', { action: 'account-pool', op: 'import-current' })
      assert.equal(imported.ok, true, JSON.stringify(imported))
      assert.equal(imported.value.multiAccount.enabled, true)
      assert.equal(imported.value.multiAccount.activePlan, 'goat')
      assert.equal(imported.value.multiAccount.currentAccountId, 'primary')
      const account = imported.value.multiAccount.accounts.find((entry) => entry.id === 'primary')
      assert.equal(account.credentialRef, 'CC_KEY_PRIMARY')
      assert.equal(account.label, 'primary-user')
      assert.equal(account.accountPlan, 'goat')
      assert.equal(account.current, true)
      assert.equal(account.usage.credits.monthlyCredits, 20)

      const again = await host.call('/manage', { action: 'account-pool', op: 'import-current' })
      assert.equal(again.ok, true)
      assert.equal(again.value.multiAccount.accounts.filter((entry) => entry.credentialRef === 'CC_KEY_PRIMARY').length, 1)
      assert.equal(again.value.multiAccount.accounts.length, 1)
    } finally {
      globalThis.fetch = previous
    }
  })

  it('publishes every synced protocol under the single multi-account provider with per-protocol account routes', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-primary' })
    const services = multiAccountServices()
    let selection = { provider: 'deepseek-official', model: 'deepseek-flash' }
    const savedSelections = []
    services.agentDefaultModel = {
      currentSelection: () => ({ ...selection }),
      saveSelection: async (next) => { selection = { ...next }; savedSelections.push({ ...next }) },
    }
    services.auxiliaryConfig = { model: 'automatic' }
    const multiModels = [
      { id: 'vendor/openai', context_length: 100_000, supported_endpoints: ['/chat/completions'] },
      { id: 'vendor/anthropic', context_length: 200_000, supported_endpoints: ['/messages'] },
      { id: 'vendor/responses', context_length: 200_000, supported_endpoints: ['/responses'] },
    ]
    const multiEntries = multiModels.map((model) => ({
      slug: model.id.replace('/', '-'), id: model.id, name: model.id, minPlanName: 'GOAT', vision: false, reasoning: true,
    }))
    const host = mount({ plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
    }, { list: () => multiModels, entries: multiEntries })
    assert.equal(host.providers['commandcode-goat-autosync'].api, 'openai-completions')
    assert.equal(host.providers['commandcode-goat-anthropic'].api, 'anthropic-messages')
    assert.equal(host.providers['commandcode-goat-responses'].api, 'openai-responses')

    const previous = globalThis.fetch
    globalThis.fetch = usageFetchFor({
      'sk-primary': { id: 'u-primary', userName: 'primary-user', planId: 'individual-goat', monthlyCredits: 20, fiveUsed: 2, weeklyUsed: 5, totalCount: 100, completedCount: 95 },
    })
    try {
      const added = await host.call('/manage', {
        action: 'account-pool', op: 'add', enable: true,
        account: { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', enabled: true, modelRules: '*' },
      })
      assert.equal(added.ok, true, JSON.stringify(added))
      assert.equal(added.value.multiAccount.sourceCount, 3)
      assert.equal(added.value.multiAccount.internalRoutes.length, 3)
      const protocols = new Set([...services.routes.values()].map((route) => route.profile.api))
      assert.deepEqual([...protocols].sort(), ['anthropic-messages', 'openai-completions', 'openai-responses'])
      for (const route of services.routes.values()) assert.equal(route.profile.apiKeyEnv, 'CC_KEY_PRIMARY')
      const composite = services.registrations.find((entry) => entry.providers.includes('commandcode-pool')).adapter
      const listed = await composite.listModels('commandcode-pool')
      assert.deepEqual(listed.map((model) => model.id).sort(), ['vendor/anthropic', 'vendor/openai', 'vendor/responses'])

      const defaults = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(defaults.ok, true, JSON.stringify(defaults))
      assert.equal(defaults.value.recommended.provider, MULTI_ACCOUNT_ROUTE_ID)
      assert.ok(listed.some((model) => model.id === defaults.value.recommended.model))
      const auxiliary = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(auxiliary.ok, true, JSON.stringify(auxiliary))
      assert.equal(auxiliary.value.provider, MULTI_ACCOUNT_ROUTE_ID)
      assert.deepEqual(auxiliary.value.models.map((model) => model.id).sort(), ['vendor/anthropic', 'vendor/openai', 'vendor/responses'])
      const auxiliaryWrite = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/responses' },
      })
      assert.equal(auxiliaryWrite.ok, true, JSON.stringify(auxiliaryWrite))
      assert.deepEqual(host.auxiliaryConfig.model, { provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/responses' })
      const notPool = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: 'commandcode-goat-autosync', model: 'vendor/openai' },
      })
      assert.equal(notPool.ok, false)
      assert.equal(notPool.code, 'auxiliary-model-unavailable')
    } finally {
      globalThis.fetch = previous
    }
  })

  it('shows Go consent and registers the Go pool account when multi-account selects a Go account behind a non-Go primary', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-goat-main', CC_KEY_GO: 'sk-go-account' })
    const services = multiAccountServices()
    const host = mount({ plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    const previous = globalThis.fetch
    globalThis.fetch = usageFetchFor({
      'sk-goat-main': { id: 'u-main', userName: 'main', planId: 'individual-goat', monthlyCredits: 100, fiveUsed: 1, weeklyUsed: 2, totalCount: 10, completedCount: 10 },
      'sk-go-account': { id: 'u-go', userName: 'go-account', planId: 'individual-go-v1', monthlyCredits: 5, fiveUsed: 0, weeklyUsed: 0, totalCount: 3, completedCount: 3 },
    })
    try {
      let response = await host.call('/manage', {
        action: 'account-pool', op: 'add', enable: true,
        account: { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', enabled: true, modelRules: '*' },
      })
      assert.equal(response.ok, true, JSON.stringify(response))
      response = await host.call('/manage', {
        action: 'account-pool', op: 'add-account',
        account: { id: 'go-acct', label: 'Go', credentialRef: 'CC_KEY_GO', enabled: true, modelRules: '*' },
        apiKey: 'sk-go-account',
      })
      assert.equal(response.ok, true, JSON.stringify(response))
      response = await host.call('/manage', { action: 'account-pool', op: 'select', id: 'go-acct' })
      assert.equal(response.ok, true, JSON.stringify(response))
      assert.equal(host.config.plan, 'go', 'selecting the Go pool account switches the active tier')

      const status = await host.call('/manage', { action: 'go-compat', op: 'status' })
      assert.equal(status.ok, true, JSON.stringify(status))
      assert.equal(status.value.go.visible, true, 'the Go consent prompt judges the selected Go pool account, not the GOAT primary')
      assert.equal(status.value.go.needsConsent, true)

      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.ok, true, JSON.stringify(enabled))
      assert.equal(enabled.value.go.allowed, true)
      assert.equal(enabled.value.go.registered, true)

      const pool = await host.call('/manage', { action: 'account-pool', op: 'status' })
      assert.equal(pool.value.multiAccount.activePlan, 'go')
      assert.ok(services.registrations.some((entry) => entry.providers.includes(MULTI_ACCOUNT_ROUTE_ID)), 'the composite Go route is registered for the selected Go account')
    } finally {
      globalThis.fetch = previous
    }
  })

})

function refCredentialStore(initial = {}) {
  const stored = new Map(Object.entries(initial))
  return {
    stored,
    async resolve(ref) {
      return stored.has(ref) ? { value: stored.get(ref), source: 'credentials' } : undefined
    },
    async describe(ref) {
      return { configured: stored.has(ref), writable: true, ...(stored.has(ref) ? { source: 'credentials' } : {}) }
    },
    async set(ref, value) { stored.set(ref, value) },
    async unset(ref) { stored.delete(ref) },
  }
}

function multiAccountServices() {
  const routes = new Map()
  const registrations = []
  const piAiProviders = {
    register(provider, profile) {
      if (routes.has(provider)) throw Object.assign(new Error(`duplicate provider ${provider}`), { code: 'DUPLICATE' })
      const record = { provider, profile: structuredClone(profile), disposed: 0, replaced: 0 }
      routes.set(provider, record)
      const handle = () => {
        record.disposed += 1
        if (routes.get(provider) === record) routes.delete(provider)
      }
      handle.replace = (next) => {
        record.replaced += 1
        record.profile = structuredClone(next)
      }
      return handle
    },
  }
  const llm = {
    registerAdapter(providers, adapter) {
      registrations.push({ providers: [...providers], adapter })
      return () => {}
    },
    stream() { throw new Error('unit stream not used') },
  }
  return { llm, piAiProviders, routes, registrations }
}

function usageFetchFor(accounts) {
  return async (url, init = {}) => {
    const path = String(url)
    if (path.includes('/models')) {
      return { ok: true, status: 200, json: async () => ({ data: models }) }
    }
    if (path.includes('/docs/')) {
      const escaped = JSON.stringify(entries).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      return { ok: true, status: 200, text: async () => `<script>self.__next_f.push([1,"${escaped}"])</script>` }
    }
    const headers = init.headers ?? {}
    const authorization = headers.authorization ?? headers.Authorization ?? ''
    const key = String(authorization).replace(/^Bearer\s+/i, '')
    const account = accounts[key]
    if (account === undefined) {
      return { ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({}) }
    }
    if (path.includes('/alpha/whoami')) {
      return { ok: true, status: 200, json: async () => ({ user: { id: account.id, userName: account.userName } }) }
    }
    if (path.includes('/alpha/usage/summary')) {
      return {
        ok: true, status: 200,
        json: async () => ({ totalCount: account.totalCount, completedCount: account.completedCount, successRate: 1 }),
      }
    }
    if (path.includes('/alpha/billing/credits')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          credits: { monthlyCredits: account.monthlyCredits, purchasedCredits: 0, freeCredits: 0 },
          windowLimits: {
            fiveHour: { used: account.fiveUsed, cap: 14, resetAt: Date.now() + 3_600_000 },
            weekly: { used: account.weeklyUsed, cap: 35, resetAt: Date.now() + 86_400_000 },
          },
        }),
      }
    }
    if (path.includes('/alpha/billing/subscriptions')) {
      return { ok: true, status: 200, json: async () => ({ data: { planId: account.planId, status: 'active' } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
}

function fakeSearchWeb(extra = {}) {
  const searchProviders = new Map(Object.entries(extra))
  return {
    searchProviders,
    registerSearchProvider(provider) {
      searchProviders.set(provider.id, provider)
      return () => { searchProviders.delete(provider.id) }
    },
    listProviders() {
      return {
        search: [...searchProviders.entries()].map(([id, provider]) => ({
          id,
          ...(typeof provider.title === 'string' ? { title: provider.title } : {}),
        })),
        fetch: [],
      }
    },
  }
}

async function waitFor(check, message) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail(message)
}

describe('official shared auxiliary model settings', () => {
  it('reads and writes the official auxiliary-model row while preserving the reasoning effort', async () => {
    const auxiliary = { model: 'automatic', reasoningEffort: 'high' }
    const host = mount({ plan: 'goat', autoSync: false }, undefined, { auxiliaryConfig: auxiliary })
    await upstream(async () => {
      const synced = await host.call('/sync')
      assert.equal(synced.ok, true)
      const before = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(before.ok, true)
      assert.equal(before.value.available, true)
      assert.equal(before.value.writable, true)
      assert.equal(before.value.current, 'automatic')
      assert.equal(before.value.reasoningEffort, 'high')
      assert.equal(before.value.provider, 'commandcode-goat-autosync')
      const ids = before.value.models.map((model) => model.id)
      assert.ok(ids.includes('vendor/a'), 'the generated OpenAI-route model is offered')
      assert.ok(ids.includes('vendor/b'))
      assert.equal(new Set(ids).size, ids.length, 'models are de-duplicated by id')

      const selected = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set',
        model: { provider: 'commandcode-goat-autosync', model: 'vendor/b' },
      })
      assert.equal(selected.ok, true)
      assert.deepEqual(selected.value.current, { provider: 'commandcode-goat-autosync', model: 'vendor/b' })
      assert.deepEqual(host.auxiliaryConfig.model, { provider: 'commandcode-goat-autosync', model: 'vendor/b' })
      assert.equal(host.auxiliaryConfig.reasoningEffort, 'high', 'the shared reasoning effort is left untouched')

      const automatic = await host.call('/manage', { action: 'auxiliary-model', op: 'set', model: 'automatic' })
      assert.equal(automatic.ok, true)
      assert.equal(automatic.value.current, 'automatic')
      assert.equal(host.auxiliaryConfig.model, 'automatic')

      const invalid = await host.call('/manage', { action: 'auxiliary-model', op: 'set', model: { provider: '', model: '' } })
      assert.equal(invalid.ok, false)
      assert.equal(host.auxiliaryConfig.model, 'automatic', 'a malformed selection never reaches the settings store')
    })
  })

  it('reports an unavailable official row and refuses writes when the host exposes no auxiliary-model section', async () => {
    const host = mount({ plan: 'goat', autoSync: false })
    const status = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
    assert.equal(status.ok, true)
    assert.deepEqual(status.value, { available: false, reason: 'unavailable' })
    const write = await host.call('/manage', { action: 'auxiliary-model', op: 'set', model: 'automatic' })
    assert.equal(write.ok, false)
    assert.equal(write.code, 'settings-unavailable')
  })
})

describe('onboarding default model selection', () => {
  it('reports and selects a published Command Code model through the official default-model service', async () => {
    let selection = { provider: 'deepseek-official', model: 'deepseek-flash' }
    const saved = []
    const agentDefaultModel = {
      currentSelection: () => selection,
      saveSelection: async (next) => { selection = { ...next }; saved.push({ ...next }) },
    }
    const host = mount({ plan: 'goat', autoSync: false }, undefined, { agentDefaultModel, auxiliaryConfig: { model: 'automatic' } })
    await upstream(async () => {
      const empty = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(empty.ok, true)
      assert.equal(empty.value.available, true)
      assert.equal(empty.value.selected, false)
      assert.equal(empty.value.recommended, null, 'nothing can be recommended before models are published')

      assert.equal((await host.call('/sync')).ok, true)
      const before = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(before.value.available, true)
      assert.equal(before.value.selected, false)
      assert.equal(before.value.current.provider, 'deepseek-official')
      assert.equal(before.value.recommended.provider, 'commandcode-goat-autosync')
      assert.ok(before.value.recommended.model)
      assert.ok(before.value.recommended.name)

      const selected = await host.call('/manage', { action: 'default-model', op: 'set' })
      assert.equal(selected.ok, true)
      assert.equal(selected.value.selected, true)
      assert.equal(selected.value.current.provider, 'commandcode-goat-autosync')
      assert.equal(selected.value.current.model, before.value.recommended.model)
      assert.deepEqual(saved, [{ provider: 'commandcode-goat-autosync', model: before.value.recommended.model }])
    })
  })

  it('reports default-model selection unavailable when the host has no agentDefaultModel service', async () => {
    const host = mount({ plan: 'goat', autoSync: false })
    const status = await host.call('/manage', { action: 'default-model', op: 'status' })
    assert.equal(status.ok, true)
    assert.equal(status.value.available, false)
    assert.equal(status.value.selected, false)
    const write = await host.call('/manage', { action: 'default-model', op: 'set' })
    assert.equal(write.ok, false)
    assert.equal(write.code, 'default-model-unavailable')
  })
})

describe('published-model candidates and Go consent gates', () => {
  it('offers no default or auxiliary candidates and refuses fixed writes when no model is published', async () => {
    let selection = { provider: 'deepseek-official', model: 'deepseek-flash' }
    const saved = []
    const agentDefaultModel = {
      currentSelection: () => selection,
      saveSelection: async (next) => { selection = { ...next }; saved.push({ ...next }) },
    }
    const host = mount({ plan: 'goat', autoSync: false, onlyFavorites: true }, undefined, {
      agentDefaultModel,
      auxiliaryConfig: { model: { provider: 'deepseek-official', model: 'deepseek-flash' }, reasoningEffort: 'high' },
    })
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      const state = (await host.call('/manage', { action: 'state' })).value
      assert.equal(state.models.length, 2)
      assert.equal(state.models.every((model) => model.published === false && model.selected === false), true)

      const status = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(status.ok, true)
      assert.equal(status.value.available, true)
      assert.equal(status.value.recommended, null)
      assert.equal(status.value.selected, false)
      const write = await host.call('/manage', { action: 'default-model', op: 'set' })
      assert.equal(write.ok, false)
      assert.equal(write.code, 'default-model-unavailable')
      assert.equal(saved.length, 0, 'no default write is attempted while nothing is published')

      const auxiliary = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(auxiliary.value.available, true)
      assert.equal(auxiliary.value.provider, 'commandcode-goat-autosync')
      assert.deepEqual(auxiliary.value.models, [])
      assert.deepEqual(auxiliary.value.current, { provider: 'deepseek-official', model: 'deepseek-flash' })
      assert.equal(auxiliary.value.reasoningEffort, 'high')

      const unpublished = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: 'commandcode-goat-autosync', model: 'vendor/a' },
      })
      assert.equal(unpublished.ok, false)
      assert.equal(unpublished.code, 'auxiliary-model-unavailable')
      assert.deepEqual(host.auxiliaryConfig.model, { provider: 'deepseek-official', model: 'deepseek-flash' })
      assert.equal(host.auxiliaryConfig.reasoningEffort, 'high')

      const foreign = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: 'deepseek-official', model: 'made-up' },
      })
      assert.equal(foreign.ok, false)
      assert.equal(foreign.code, 'auxiliary-model-unavailable')

      const keep = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: 'deepseek-official', model: 'deepseek-flash' },
      })
      assert.equal(keep.ok, true, 're-selecting the existing external-provider value stays a safe no-op')
      assert.deepEqual(host.auxiliaryConfig.model, { provider: 'deepseek-official', model: 'deepseek-flash' })
    })
  })

  it('does not resurrect hidden models through the multi-account fallback source builder', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-primary' })
    const services = multiAccountServices()
    services.auxiliaryConfig = { model: 'automatic' }
    const host = mount({
      plan: 'goat', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false, onlyFavorites: true,
    }, store, services)
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      const added = await host.call('/manage', {
        action: 'account-pool', op: 'add', enable: true,
        account: { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', enabled: true, modelRules: '*' },
      })
      assert.equal(added.ok, true, JSON.stringify(added))
      assert.equal(added.value.multiAccount.registered, false)
      assert.equal(added.value.multiAccount.reason, 'source-catalog-empty')
      assert.equal(services.routes.size, 0, 'no internal pi-ai route is created for hidden models')
      const status = (await host.call('/manage', { action: 'account-pool', op: 'status' })).value.multiAccount
      assert.equal(status.registered, false)
      assert.equal(status.reason, 'source-catalog-empty')
    })
  })

  it('skips hidden preferred models and uses the provider key of the route that actually published the model', async () => {
    const agentDefaultModel = {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
      saveSelection: async () => {},
    }
    const host = mount({ plan: 'goat', autoSync: false, modelPreferences: { 'vendor/a': { hidden: true } } }, undefined, {
      agentDefaultModel, auxiliaryConfig: { model: 'automatic' },
    })
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      const status = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(status.value.recommended.provider, 'commandcode-goat-autosync')
      assert.equal(status.value.recommended.model, 'vendor/b', 'the hidden first candidate is skipped')
      const auxiliary = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.deepEqual(auxiliary.value.models.map((model) => model.id), ['vendor/b'])
    })

    const multiModels = [
      { id: 'vendor/chat', context_length: 100_000, supported_endpoints: ['/chat/completions'] },
      { id: 'vendor/claude', context_length: 200_000, supported_endpoints: ['/messages'] },
      { id: 'vendor/gpt', context_length: 200_000, supported_endpoints: ['/responses'] },
    ]
    const multiEntries = multiModels.map((model) => ({
      slug: model.id.replace('/', '-'), id: model.id, name: model.id, minPlanName: 'GOAT', vision: false, reasoning: true,
    }))
    const routed = mount({ plan: 'goat', autoSync: false, modelPreferences: { 'vendor/chat': { hidden: true } } }, undefined, {
      agentDefaultModel, auxiliaryConfig: { model: 'automatic' },
    })
    await upstream(async () => {
      assert.equal((await routed.call('/sync')).ok, true)
      const status = await routed.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(status.value.recommended.provider, 'commandcode-goat-anthropic')
      assert.equal(status.value.recommended.model, 'vendor/claude')
      const auxiliary = await routed.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(auxiliary.value.provider, 'commandcode-goat-anthropic')
      assert.deepEqual(auxiliary.value.models.map((model) => model.id), ['vendor/claude'])
      const write = await routed.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: 'commandcode-goat-anthropic', model: 'vendor/claude' },
      })
      assert.equal(write.ok, true, JSON.stringify(write))
      const wrongRoute = await routed.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: 'commandcode-goat-autosync', model: 'vendor/claude' },
      })
      assert.equal(wrongRoute.ok, false, 'a model published only on another protocol route cannot use the OpenAI provider key')
      assert.equal(wrongRoute.code, 'auxiliary-model-unavailable')
    }, { list: () => multiModels, entries: multiEntries })
  })

  it('offers no Go default or auxiliary models before consent and accepts them once Go is enabled', async () => {
    let selection = { provider: 'deepseek-official', model: 'deepseek-flash' }
    const saved = []
    const agentDefaultModel = {
      currentSelection: () => selection,
      saveSelection: async (next) => { selection = { ...next }; saved.push({ ...next }) },
    }
    const llm = { registerAdapter() { return () => {} } }
    const host = mount({ plan: 'go', autoSync: false }, undefined, {
      llm, agentDefaultModel, auxiliaryConfig: { model: 'automatic' },
    })
    await upstream(async () => {
      assert.equal((await host.call('/sync', { dryRun: true })).ok, true)
      const state = (await host.call('/manage', { action: 'state' })).value
      assert.equal(state.models.length, 70)
      assert.equal(state.models.every((model) => model.published === false), true, 'without consent no Go model is published')
      const status = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(status.value.available, true)
      assert.equal(status.value.recommended, null)
      assert.equal(status.value.selected, false)
      const denied = await host.call('/manage', { action: 'default-model', op: 'set' })
      assert.equal(denied.ok, false)
      assert.equal(denied.code, 'default-model-unavailable')
      assert.equal(saved.length, 0)

      const auxiliary = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(auxiliary.value.available, true)
      assert.equal(auxiliary.value.provider, GO_PROVIDER_ID)
      assert.deepEqual(auxiliary.value.models, [])
      const goModel = goProviderModels()[0].id
      const auxDenied = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: GO_PROVIDER_ID, model: goModel },
      })
      assert.equal(auxDenied.ok, false)
      assert.equal(auxDenied.code, 'auxiliary-model-unavailable')
      assert.equal(host.auxiliaryConfig.model, 'automatic')
      assert.equal((await host.call('/manage', { action: 'auxiliary-model', op: 'set', model: 'automatic' })).ok, true)

      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.ok, true, JSON.stringify(enabled))
      assert.equal(enabled.value.go.registered, true)
      assert.equal((await host.call('/sync', { previewToken: 'go-runtime' })).ok, true)
      const after = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(after.value.recommended.provider, GO_PROVIDER_ID)
      assert.ok(goProviderModels().some((model) => model.id === after.value.recommended.model))
      const written = await host.call('/manage', { action: 'default-model', op: 'set' })
      assert.equal(written.ok, true, JSON.stringify(written))
      assert.equal(selection.provider, GO_PROVIDER_ID)
      const auxAfter = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(auxAfter.value.models.length, 70)
      const auxSet = await host.call('/manage', {
        action: 'auxiliary-model', op: 'set', model: { provider: GO_PROVIDER_ID, model: goModel },
      })
      assert.equal(auxSet.ok, true, JSON.stringify(auxSet))
      assert.deepEqual(host.auxiliaryConfig.model, { provider: GO_PROVIDER_ID, model: goModel })
    }, { subscription: () => 'individual-go' })
  })

  it('clears pool Go routes immediately when Go is revoked or kill-switched, and restores them only when allowed', async () => {
    const store = refCredentialStore({ CC_KEY_PRIMARY: 'sk-go-host' })
    const registrations = []
    const llm = {
      registerAdapter(providers, adapter) {
        const record = { providers: [...providers], adapter, disposed: 0 }
        registrations.push(record)
        return () => { record.disposed += 1 }
      },
      stream() { throw new Error('unit stream not used') },
    }
    const services = multiAccountServices()
    services.llm = llm
    services.piAiProviders = { register() { throw new Error('Go pool must not create pi-ai providers') } }
    services.auxiliaryConfig = { model: 'automatic' }
    services.agentDefaultModel = {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
      saveSelection: async () => {},
    }
    const host = mount({ plan: 'go', targetApiKeyEnv: 'CC_KEY_PRIMARY', autoSync: false }, store, services)
    await upstream(async () => {
      const enabled = await host.call('/manage', { action: 'go-compat', op: 'enable', accepted: true })
      assert.equal(enabled.ok, true, JSON.stringify(enabled))
      assert.equal(enabled.value.go.registered, true)
      const added = await host.call('/manage', {
        action: 'account-pool', op: 'add', enable: true,
        account: { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', enabled: true, modelRules: '*' },
      })
      assert.equal(added.ok, true, JSON.stringify(added))
      assert.equal(added.value.multiAccount.registered, true)
      assert.equal(added.value.multiAccount.sourceCount, 1)
      assert.equal(added.value.multiAccount.internalRoutes.length, 1)
      assert.ok(registrations.some((record) => record.providers.includes(MULTI_ACCOUNT_ROUTE_ID)))
      let described = (await host.call('/describe')).value
      assert.equal(described.multiAccount.registered, true)
      const defaults = await host.call('/manage', { action: 'default-model', op: 'status' })
      assert.equal(defaults.value.recommended.provider, MULTI_ACCOUNT_ROUTE_ID)
      const auxiliary = await host.call('/manage', { action: 'auxiliary-model', op: 'status' })
      assert.equal(auxiliary.value.provider, MULTI_ACCOUNT_ROUTE_ID)
      assert.equal(auxiliary.value.models.length, 70)

      const killed = await host.call('/manage', { action: 'go-compat', op: 'kill-switch', enabled: true })
      assert.equal(killed.ok, true, JSON.stringify(killed))
      assert.equal(killed.value.go.registered, false)
      described = (await host.call('/describe')).value
      assert.equal(described.multiAccount.registered, false, 'the composite route is torn down immediately when the kill switch engages')
      assert.equal(registrations.every((record) => record.disposed >= 1), true)
      assert.equal((await host.call('/manage', { action: 'default-model', op: 'status' })).value.recommended, null)

      const released = await host.call('/manage', { action: 'go-compat', op: 'kill-switch', enabled: false })
      assert.equal(released.ok, true, JSON.stringify(released))
      assert.equal(released.value.go.registered, true)
      described = (await host.call('/describe')).value
      assert.equal(described.multiAccount.registered, true, 'the composite route returns once the guard allows Go again')
      assert.equal((await host.call('/manage', { action: 'account-pool', op: 'status' })).value.multiAccount.internalRoutes.length, 1)

      const disabled = await host.call('/manage', { action: 'go-compat', op: 'disable' })
      assert.equal(disabled.ok, true, JSON.stringify(disabled))
      described = (await host.call('/describe')).value
      assert.equal(described.multiAccount.registered, false, 'withdrawing consent tears down internal and composite Go routes immediately')
      assert.equal(registrations.every((record) => record.disposed >= 1), true)
      assert.equal((await host.call('/manage', { action: 'default-model', op: 'status' })).value.recommended, null)
      assert.deepEqual((await host.call('/manage', { action: 'auxiliary-model', op: 'status' })).value.models, [])
      const finalStatus = (await host.call('/manage', { action: 'account-pool', op: 'status' })).value.multiAccount
      assert.equal(finalStatus.registered, false)
      assert.equal(finalStatus.reason, 'GO_PROVIDER_UNAVAILABLE')
    }, { subscription: () => 'individual-go' })
  })

  it('does not report a default-model write as successful when the host saves nothing', async () => {
    const agentDefaultModel = {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
      saveSelection: async () => {},
    }
    const host = mount({ plan: 'goat', autoSync: false }, undefined, { agentDefaultModel, auxiliaryConfig: { model: 'automatic' } })
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      const write = await host.call('/manage', { action: 'default-model', op: 'set' })
      assert.equal(write.ok, false)
      assert.equal(write.code, 'default-model-unavailable')
      assert.match(write.message, /did not persist/)
    })
  })

  it('preserves an existing reasoning effort when the default selection keeps the same model id', async () => {
    let selection = { provider: 'commandcode-goat-autosync', model: 'vendor/a', reasoningEffort: 'high' }
    const saved = []
    const agentDefaultModel = {
      currentSelection: () => selection,
      saveSelection: async (next) => { selection = { ...next }; saved.push({ ...next }) },
    }
    const host = mount({ plan: 'goat', autoSync: false }, undefined, { agentDefaultModel, auxiliaryConfig: { model: 'automatic' } })
    await upstream(async () => {
      assert.equal((await host.call('/sync')).ok, true)
      const write = await host.call('/manage', { action: 'default-model', op: 'set' })
      assert.equal(write.ok, true, JSON.stringify(write))
      assert.deepEqual(saved, [{ provider: 'commandcode-goat-autosync', model: 'vendor/a', reasoningEffort: 'high' }])
      assert.equal(write.value.selected, true)
    })
  })
})
