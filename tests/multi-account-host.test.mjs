import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createAccountPool } from '../lib/account-pool.js'
import { apply } from '../lib/index.js'
import {
  MULTI_ACCOUNT_PROVIDER_NAME,
  MULTI_ACCOUNT_ROUTE_ID,
  createMultiAccountHost,
  internalAccountProviderId,
} from '../lib/multi-account-host.js'

const NOW = 1_800_000_000_000

function sourceProfile(overrides = {}) {
  return {
    displayName: 'Command Code GOAT',
    apiKeyEnv: 'COMMANDCODE_API_KEY',
    api: 'chat-completions',
    baseURL: 'https://api.commandcode.ai/provider/v1',
    models: [
      { id: 'vendor/a', name: 'Vendor A', contextWindow: 128_000, maxTokens: 8_192, input: ['text'] },
      { id: 'vendor/b', name: 'Vendor B', contextWindow: 200_000, maxTokens: 16_384, input: ['text'] },
    ],
    retryPolicy: { mode: 'normal', maxRetries: 5, retryableCodes: ['RATE_LIMIT'], backoff: { initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 } },
    ...overrides,
  }
}

function makePool(accounts) {
  return createAccountPool({
    now: () => NOW,
    accounts: accounts ?? [
      { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', priority: 0, enabled: true },
      { id: 'backup', label: 'Backup', credentialRef: 'CC_KEY_BACKUP', priority: 1, enabled: true },
    ],
  })
}

function fakePiAiProviders() {
  const routes = new Map()
  const calls = []
  return {
    routes,
    calls,
    register(provider, profile) {
      if (routes.has(provider)) throw Object.assign(new Error(`duplicate provider ${provider}`), { code: 'DUPLICATE' })
      const record = { provider, profile: structuredClone(profile), disposed: 0, replaced: 0 }
      routes.set(provider, record)
      calls.push({ provider, profile: structuredClone(profile) })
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
}

function fakeLlm() {
  const adapters = new Map()
  const registrations = []
  const streamCalls = []
  const scripts = new Map()
  return {
    adapters,
    registrations,
    streamCalls,
    scripts,
    providerRetryPolicy(provider) {
      return adapters.get(provider)?.providerRetryPolicy?.(provider)
    },
    registerAdapter(providers, adapter) {
      for (const provider of providers) {
        if (adapters.has(provider)) {
          throw Object.assign(new Error(`duplicate adapter ${provider}`), { code: 'DUPLICATE_ADAPTER' })
        }
      }
      const record = { providers: [...providers], adapter, disposed: 0 }
      registrations.push(record)
      for (const provider of providers) adapters.set(provider, adapter)
      const handle = () => {
        record.disposed += 1
        for (const provider of providers) {
          if (adapters.get(provider) === adapter) adapters.delete(provider)
        }
      }
      return handle
    },
    stream(options) {
      streamCalls.push({ provider: options.provider, model: options.model })
      const factory = scripts.get(options.provider)
      return (async function* () {
        if (factory === undefined) throw new Error(`unexpected upstream route ${options.provider}`)
        for await (const chunk of factory(options)) yield chunk
      })()
    },
  }
}

function failChunk(code, status, message = `${code} response`) {
  return { type: 'finish', reason: { kind: 'error', failure: { message, code, ...(status === undefined ? {} : { status }) } } }
}

function successChunks(text) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 3, outputTokens: 2 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

async function collect(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function setup(overrides = {}) {
  const pool = overrides.pool ?? makePool()
  const llm = overrides.llm ?? fakeLlm()
  const piAiProviders = Object.hasOwn(overrides, 'piAiProviders') ? overrides.piAiProviders : fakePiAiProviders()
  let source = Object.hasOwn(overrides, 'source') ? overrides.source : { key: 'commandcode-goat-openai', profile: sourceProfile() }
  let sourceProfiles = overrides.sourceProfiles
  let enabled = overrides.enabled ?? true
  const keyCalls = []
  const secrets = { CC_KEY_PRIMARY: 'sk-primary-secret-never-log', CC_KEY_BACKUP: 'sk-backup-secret-never-log' }
  const host = createMultiAccountHost({
    pool,
    llm,
    piAiProviders,
    enabled: () => enabled,
    resolveApiKey: async (ref) => {
      keyCalls.push(ref)
      return secrets[ref]
    },
    ...(Object.hasOwn(overrides, 'sourceProfiles')
      ? { getSourceProfiles: async () => sourceProfiles }
      : { getSourceProfile: async () => source }),
    ...(overrides.skipMissingCredentials === undefined ? {} : { skipMissingCredentials: overrides.skipMissingCredentials }),
    resolveSourceModel: overrides.resolveSourceModel,
    listSourceModels: overrides.listSourceModels,
    ...(overrides.host ?? {}),
  })
  return {
    host, pool, llm, piAiProviders, keyCalls, secrets,
    setSource: (next) => { source = next },
    setSourceProfiles: (next) => { sourceProfiles = next },
    setEnabled: (next) => { enabled = next },
  }
}

describe('multi-account host integration', () => {
  it('stays unregistered by default and fails closed without pi-ai routes or a source catalog', async () => {
    const disabled = setup({ enabled: false })
    const dStatus = await disabled.host.sync()
    assert.equal(dStatus.registered, false)
    assert.equal(dStatus.reason, 'disabled')
    assert.equal(disabled.llm.registrations.length, 0)
    assert.equal(disabled.piAiProviders.calls.length, 0)

    const noPi = setup({ piAiProviders: null })
    const pStatus = await noPi.host.sync()
    assert.equal(pStatus.registered, false)
    assert.equal(pStatus.reason, 'pi-ai-providers-unavailable')
    assert.equal(noPi.llm.registrations.length, 0)
    assert.equal(noPi.piAiProviders, null)

    const emptyCatalog = setup({ source: { key: 'commandcode-goat-openai', profile: sourceProfile({ models: [] }) } })
    const eStatus = await emptyCatalog.host.sync()
    assert.equal(eStatus.registered, false)
    assert.equal(eStatus.reason, 'source-catalog-empty')
    assert.equal(emptyCatalog.llm.registrations.length, 0)
    assert.equal(emptyCatalog.piAiProviders.calls.length, 0)

    const emptyPool = setup({ pool: makePool([]) })
    const oStatus = await emptyPool.host.sync()
    assert.equal(oStatus.registered, false)
    assert.equal(oStatus.reason, 'no-accounts')
    assert.equal(emptyPool.llm.registrations.length, 0)
    assert.equal(emptyPool.piAiProviders.calls.length, 0)
  })

  it('registers one internal route per enabled account and a zero-retry composite adapter', async () => {
    const t = setup({
      pool: makePool([
        { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', priority: 0, enabled: true },
        { id: 'backup', label: 'Backup', credentialRef: 'CC_KEY_BACKUP', priority: 1, enabled: true },
        { id: 'spare', label: 'Spare', credentialRef: 'CC_KEY_SPARE', priority: 2, enabled: false },
      ]),
    })
    const status = await t.host.sync()
    assert.equal(status.registered, true)
    assert.equal(status.reason, 'active')
    assert.equal(status.accountCount, 2)
    assert.equal(status.source.key, 'commandcode-goat-openai')
    assert.equal(status.internalRoutes.length, 2)

    const primaryProvider = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backupProvider = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    const spareProvider = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'spare')
    assert.deepEqual([...t.piAiProviders.routes.keys()].sort(), [primaryProvider, backupProvider].sort())
    assert.equal(t.piAiProviders.routes.has(spareProvider), false)

    const primaryProfile = t.piAiProviders.routes.get(primaryProvider).profile
    assert.equal(primaryProfile.apiKeyEnv, 'CC_KEY_PRIMARY')
    assert.equal(primaryProfile.api, 'chat-completions')
    assert.equal(primaryProfile.baseURL, 'https://api.commandcode.ai/provider/v1')
    assert.deepEqual(primaryProfile.models, sourceProfile().models)
    assert.match(primaryProfile.displayName, /Primary/)
    assert.equal(primaryProfile.retryPolicy.maxRetries, 0)
    assert.notEqual(JSON.stringify(primaryProfile), JSON.stringify(sourceProfile()))
    // The source profile object itself was not mutated.
    assert.equal(sourceProfile().apiKeyEnv, 'COMMANDCODE_API_KEY')

    assert.equal(t.llm.registrations.length, 1)
    assert.deepEqual(t.llm.registrations[0].providers, [MULTI_ACCOUNT_ROUTE_ID])
    const adapter = t.host.adapter
    assert.deepEqual(adapter.providerInfo(MULTI_ACCOUNT_ROUTE_ID), { id: MULTI_ACCOUNT_ROUTE_ID, name: MULTI_ACCOUNT_PROVIDER_NAME })
    assert.equal(adapter.providerRetryPolicy(MULTI_ACCOUNT_ROUTE_ID).maxRetries, 0)
    assert.equal(adapter.imageRequestPricing(), undefined)
    assert.deepEqual(adapter.imageRequestTarget(MULTI_ACCOUNT_ROUTE_ID, 'vendor/a', { width: 10, height: 20, bytes: 30 }),
      { width: 10, height: 20, maxImageBytes: 30, imageTargetBytes: 30 })
    assert.equal(t.keyCalls.length, 0)

    const models = await adapter.listModels(MULTI_ACCOUNT_ROUTE_ID)
    assert.deepEqual(models, [
      { provider: MULTI_ACCOUNT_ROUTE_ID, id: 'vendor/a', name: 'Vendor A', inputModalities: ['text'] },
      { provider: MULTI_ACCOUNT_ROUTE_ID, id: 'vendor/b', name: 'Vendor B', inputModalities: ['text'] },
    ])
    const resolved = await adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/a')
    assert.deepEqual(resolved, {
      provider: MULTI_ACCOUNT_ROUTE_ID,
      id: 'vendor/a',
      name: 'Vendor A',
      inputModalities: ['text'],
      context: { contextWindow: 128_000 },
      defaultMaxTokens: 8_192,
    })
    await assert.rejects(
      () => adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/missing'),
      (error) => error.code === 'UNKNOWN_MODEL',
    )
    await assert.rejects(
      () => adapter.resolveModel('some-other-route', 'vendor/a'),
      (error) => error.code === 'UNSUPPORTED_PROVIDER',
    )
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(
      () => adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/a', aborted.signal),
      (error) => error.code === 'ABORTED',
    )

    const prepared = await adapter.prepareCall(MULTI_ACCOUNT_ROUTE_ID, 'vendor/a')
    assert.equal(prepared.model.id, 'vendor/a')
    assert.equal(typeof prepared.stream, 'function')
  })

  it('delegates exact metadata through the injected source resolvers when supplied', async () => {
    const sourceModels = []
    const resolveSourceModel = async (model, _signal, source) => {
      assert.equal(source.key, 'commandcode-goat-openai')
      assert.equal(model, 'vendor/a')
      return {
        provider: source.key,
        id: 'vendor/a',
        name: 'Vendor A Pro',
        description: 'source description',
        inputModalities: ['text', 'image'],
        context: { contextWindow: 128_000 },
        defaultMaxTokens: 8_192,
        reasoning: {
          efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }],
          defaultEffort: 'low',
        },
      }
    }
    const listSourceModels = async () => [
      { provider: 'commandcode-goat-openai', id: 'vendor/a', name: 'Vendor A Pro', description: 'source description', inputModalities: ['text', 'image'] },
      { provider: 'commandcode-goat-openai', id: 'vendor/b' },
      { provider: 'commandcode-goat-openai', id: 'vendor/b' },
    ]
    const t = setup({ resolveSourceModel, listSourceModels })
    await t.host.sync()
    const adapter = t.host.adapter
    assert.deepEqual(await adapter.listModels(MULTI_ACCOUNT_ROUTE_ID), [
      { provider: MULTI_ACCOUNT_ROUTE_ID, id: 'vendor/a', name: 'Vendor A Pro', description: 'source description', inputModalities: ['text', 'image'] },
      { provider: MULTI_ACCOUNT_ROUTE_ID, id: 'vendor/b', name: 'vendor/b' },
    ])
    const resolved = await adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/a')
    assert.equal(resolved.provider, MULTI_ACCOUNT_ROUTE_ID)
    assert.equal(resolved.name, 'Vendor A Pro')
    assert.deepEqual(resolved.inputModalities, ['text', 'image'])
    assert.deepEqual(resolved.context, { contextWindow: 128_000 })
    assert.equal(resolved.defaultMaxTokens, 8_192)
    assert.equal(resolved.reasoning.defaultEffort, 'low')
    assert.deepEqual(resolved.reasoning.efforts.map((effort) => effort.id), ['low', 'high'])
  })

  it('fails over before visible output on an account rejection, discards failed usage, and isolates keys', async () => {
    const t = setup()
    await t.host.sync()
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    t.llm.scripts.set(primary, function* () {
      yield { type: 'usage', usage: { inputTokens: 99, outputTokens: 99 } }
      yield failChunk('RATE_LIMIT', 429, 'rate limited primary')
    })
    t.llm.scripts.set(backup, function* () {
      for (const chunk of successChunks('from backup')) yield chunk
    })

    const chunks = await collect(t.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.deepEqual(chunks.map((chunk) => chunk.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
    assert.equal(chunks[1].text, 'from backup')
    assert.equal(chunks[4].reason.kind, 'stop')
    assert.equal(chunks.some((chunk) => chunk.type === 'usage' && chunk.usage.inputTokens === 99), false)
    assert.deepEqual(t.llm.streamCalls.map((call) => call.provider), [primary, backup])
    assert.deepEqual(t.keyCalls, ['CC_KEY_PRIMARY', 'CC_KEY_BACKUP'])

    const accounts = t.pool.list()
    assert.equal(accounts[0].id, 'primary')
    assert.equal(accounts[0].status.state, 'cooldown')
    assert.equal(accounts[0].status.reason, 'rate-limit')
    assert.equal(accounts[0].status.lastStatus, 429)
    assert.equal(accounts[0].status.lastCode, 'RATE_LIMIT')
    assert.equal(accounts[1].status.state, 'ready')
    const serialized = JSON.stringify(chunks) + JSON.stringify(await t.host.sync()) + JSON.stringify(t.piAiProviders.calls)
    assert.equal(serialized.includes('sk-primary-secret-never-log'), false)
    assert.equal(serialized.includes('sk-backup-secret-never-log'), false)
  })

  it('never fails over after visible output and never retries a non-account failure', async () => {
    const t = setup()
    await t.host.sync()
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    t.llm.scripts.set(primary, function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'partial answer' }
      yield failChunk('RATE_LIMIT', 429, 'rate limited after text')
    })
    t.llm.scripts.set(backup, function* () {
      for (const chunk of successChunks('should not be called')) yield chunk
    })
    const chunks = await collect(t.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.equal(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.text === 'partial answer'), true)
    assert.equal(chunks.at(-1).type, 'finish')
    assert.equal(chunks.at(-1).reason.kind, 'error')
    assert.equal(chunks.at(-1).reason.failure.code, 'RATE_LIMIT')
    assert.deepEqual(t.llm.streamCalls.map((call) => call.provider), [primary])
    assert.equal(t.pool.list()[0].status.state, 'cooldown')
    assert.equal(t.pool.list()[1].status.state, 'ready')

    const server = setup()
    await server.host.sync()
    const serverPrimary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const serverBackup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    server.llm.scripts.set(serverPrimary, function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'before 500' }
      yield failChunk('SERVER', 500, 'upstream 500')
    })
    server.llm.scripts.set(serverBackup, function* () {
      for (const chunk of successChunks('should not be called')) yield chunk
    })
    const serverChunks = await collect(server.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.equal(serverChunks.at(-1).reason.failure.code, 'SERVER')
    assert.deepEqual(server.llm.streamCalls.map((call) => call.provider), [serverPrimary])
    // 500 is not an account failure: no cooldown is recorded.
    assert.equal(server.pool.list()[0].status.state, 'ready')
  })

  it('stops at the selected account when its credential is missing instead of trying the next', async () => {
    const pool = makePool()
    const llm = fakeLlm()
    const piAiProviders = fakePiAiProviders()
    const keyCalls = []
    const host = createMultiAccountHost({
      pool,
      llm,
      piAiProviders,
      resolveApiKey: async (ref) => {
        keyCalls.push(ref)
        return ref === 'CC_KEY_BACKUP' ? 'sk-backup-not-used' : undefined
      },
      getSourceProfile: async () => ({ key: 'commandcode-goat-openai', profile: sourceProfile() }),
    })
    await host.sync()
    const chunks = await collect(host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.equal(chunks.length, 1)
    assert.equal(chunks[0].type, 'finish')
    assert.equal(chunks[0].reason.kind, 'error')
    assert.equal(chunks[0].reason.failure.code, 'MISSING_CREDENTIAL')
    assert.deepEqual(keyCalls, ['CC_KEY_PRIMARY'])
    assert.equal(llm.streamCalls.length, 0)
    assert.equal(pool.list()[0].status.state, 'ready')
    assert.equal(pool.list()[1].status.state, 'ready')
  })

  it('reconciles disabled accounts, profile replacements, source catalog changes, and disposal', async () => {
    const t = setup()
    await t.host.sync()
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    assert.equal(t.piAiProviders.routes.get(primary).replaced, 0)
    const compositeRegistration = t.llm.registrations[0]
    assert.equal(compositeRegistration.disposed, 0)

    t.pool.disable('backup')
    const afterDisable = await t.host.sync()
    assert.equal(afterDisable.registered, true)
    assert.equal(afterDisable.accountCount, 1)
    assert.equal(t.piAiProviders.routes.has(backup), false)
    assert.equal(t.piAiProviders.routes.get(primary).disposed, 0)
    assert.equal(compositeRegistration.disposed, 0)

    t.pool.rename('primary', 'Primary Renamed')
    await t.host.sync()
    assert.equal(t.piAiProviders.routes.get(primary).replaced, 1)
    assert.match(t.piAiProviders.routes.get(primary).profile.displayName, /Primary Renamed/)
    assert.equal(t.llm.registrations.length, 1)

    t.setSource({
      key: 'commandcode-goat-openai',
      profile: sourceProfile({
        displayName: 'Command Code v2',
        models: [{ id: 'vendor/c', name: 'Vendor C', contextWindow: 64_000, maxTokens: 4_096, input: ['text'] }],
      }),
    })
    const afterSource = await t.host.sync()
    assert.equal(afterSource.registered, true)
    assert.equal(t.piAiProviders.routes.get(primary).replaced, 2)
    assert.deepEqual((await t.host.adapter.listModels(MULTI_ACCOUNT_ROUTE_ID)).map((model) => model.id), ['vendor/c'])
    await assert.rejects(
      () => t.host.adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/a'),
      (error) => error.code === 'UNKNOWN_MODEL',
    )
    assert.equal((await t.host.adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/c')).id, 'vendor/c')

    t.host.dispose()
    t.host.dispose()
    assert.equal(t.llm.registrations.length, 1)
    assert.equal(compositeRegistration.disposed, 1)
    assert.equal(t.piAiProviders.routes.size, 0)
    assert.equal(t.host.status().registered, false)
    assert.equal(t.host.status().reason, 'disposed')
  })

  it('toggles off and back on and fails closed when host adapter registration throws', async () => {
    const t = setup()
    assert.equal((await t.host.sync()).registered, true)
    const compositeRegistration = t.llm.registrations[0]
    t.setEnabled(false)
    const off = await t.host.sync()
    assert.equal(off.registered, false)
    assert.equal(off.reason, 'disabled')
    assert.equal(compositeRegistration.disposed, 1)
    assert.equal(t.piAiProviders.routes.size, 0)
    t.setEnabled(true)
    const on = await t.host.sync()
    assert.equal(on.registered, true)
    assert.equal(t.llm.registrations.length, 2)
    assert.equal(t.piAiProviders.routes.size, 2)

    const failing = setup()
    failing.llm.registerAdapter = () => {
      throw Object.assign(new Error('route taken'), { code: 'DUPLICATE_ADAPTER' })
    }
    const failed = await failing.host.sync()
    assert.equal(failed.registered, false)
    assert.equal(failed.reason, 'DUPLICATE_ADAPTER')
    assert.equal(failing.piAiProviders.routes.size, 0)
  })

  it('passes skipMissingCredentials through to the router only when explicitly enabled', async () => {
    const pool = makePool()
    const llm = fakeLlm()
    const piAiProviders = fakePiAiProviders()
    const keyCalls = []
    const host = createMultiAccountHost({
      pool,
      llm,
      piAiProviders,
      skipMissingCredentials: true,
      resolveApiKey: async (ref) => {
        keyCalls.push(ref)
        return ref === 'CC_KEY_PRIMARY' ? undefined : 'sk-backup-secret-value'
      },
      getSourceProfile: async () => ({ key: 'commandcode-goat-openai', profile: sourceProfile() }),
    })
    await host.sync()
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    llm.scripts.set(backup, function* () {
      for (const chunk of successChunks('served by backup')) yield chunk
    })
    const chunks = await collect(host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.equal(chunks.at(-1).type, 'finish')
    assert.equal(chunks.at(-1).reason.kind, 'stop')
    assert.equal(chunks.find((chunk) => chunk.type === 'text-delta').text, 'served by backup')
    assert.deepEqual(keyCalls, ['CC_KEY_PRIMARY', 'CC_KEY_BACKUP'])
    assert.deepEqual(llm.streamCalls.map((call) => call.provider), [backup])
    assert.equal(pool.get('primary').status.state, 'ready')
    assert.equal(pool.get('backup').status.state, 'ready')
    assert.equal(JSON.stringify(chunks).includes('sk-backup-secret-value'), false)
    assert.equal(host.isInternalProvider(primary), true)

    assert.throws(() => createMultiAccountHost({
      pool,
      llm,
      piAiProviders,
      resolveApiKey: async () => 'key',
      getSourceProfile: async () => undefined,
      skipMissingCredentials: 'yes',
    }), /skipMissingCredentials must be a boolean/)
  })

  it('does not register anything when disposed while a sync is awaiting enabled or the source profile', async () => {
    for (const mode of ['enabled', 'source']) {
      let release
      const gate = new Promise((resolve) => { release = resolve })
      const pool = makePool()
      const llm = fakeLlm()
      const piAiProviders = fakePiAiProviders()
      const host = createMultiAccountHost({
        pool,
        llm,
        piAiProviders,
        resolveApiKey: async () => 'sk-never-used',
        ...(mode === 'enabled'
          ? {
            enabled: async () => { await gate; return true },
            getSourceProfile: async () => ({ key: 'commandcode-goat-openai', profile: sourceProfile() }),
          }
          : {
            enabled: () => true,
            getSourceProfile: async () => {
              await gate
              return { key: 'commandcode-goat-openai', profile: sourceProfile() }
            },
          }),
      })
      const pending = host.sync()
      await new Promise((resolve) => setImmediate(resolve))
      host.dispose()
      release()
      const status = await pending
      assert.equal(status.registered, false, mode)
      assert.equal(status.reason, 'disposed', mode)
      assert.equal(llm.registrations.length, 0, mode)
      assert.equal(piAiProviders.calls.length, 0, mode)
      assert.equal(host.status().reason, 'disposed', mode)
      assert.equal(host.isInternalProvider(internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')), false, mode)
      const after = await host.sync()
      assert.equal(after.reason, 'disposed', mode)
      assert.equal(llm.registrations.length, 0, mode)
      assert.equal(piAiProviders.calls.length, 0, mode)
    }
  })

  it('fails closed when a source profile carries literal credential headers but keeps other headers', async () => {
    const blocked = setup({
      source: {
        key: 'commandcode-goat-openai',
        profile: sourceProfile({ headers: { Authorization: 'Bearer old-secret-value', 'x-custom': 'kept' } }),
      },
    })
    const status = await blocked.host.sync()
    assert.equal(status.registered, false)
    assert.equal(status.reason, 'source-profile-invalid')
    assert.equal(status.registrationError, 'source-profile-invalid')
    assert.equal(blocked.llm.registrations.length, 0)
    assert.equal(blocked.piAiProviders.calls.length, 0)
    assert.equal(JSON.stringify(status).includes('old-secret-value'), false)
    assert.equal((await blocked.host.status().registered), false)

    const allowed = setup({
      source: {
        key: 'commandcode-goat-openai',
        profile: sourceProfile({ headers: { 'x-custom': 'kept' } }),
      },
    })
    const ok = await allowed.host.sync()
    assert.equal(ok.registered, true)
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    assert.deepEqual(allowed.piAiProviders.routes.get(primary).profile.headers, { 'x-custom': 'kept' })
  })

  it('disposes earlier internal routes when a later pi-ai registration fails and reconciles changed credential refs', async () => {
    const failing = setup()
    const originalRegister = failing.piAiProviders.register
    let registrations = 0
    failing.piAiProviders.register = (provider, profile) => {
      registrations += 1
      if (registrations === 2) throw Object.assign(new Error('second route rejected'), { code: 'ROUTE_CONFLICT' })
      return originalRegister(provider, profile)
    }
    const failedStatus = await failing.host.sync()
    assert.equal(failedStatus.registered, false)
    assert.equal(failedStatus.reason, 'ROUTE_CONFLICT')
    assert.equal(failing.piAiProviders.routes.size, 0)
    assert.equal(failing.llm.registrations.length, 0)
    const primaryId = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    assert.equal(failing.host.isInternalProvider(primaryId), false)

    const t = setup()
    await t.host.sync()
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    assert.equal(t.piAiProviders.routes.get(primary).replaced, 0)
    t.pool.remove('primary')
    t.pool.add({ id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY_2', priority: 0, enabled: true })
    const status = await t.host.sync()
    assert.equal(status.registered, true)
    assert.equal(t.piAiProviders.routes.get(primary).profile.apiKeyEnv, 'CC_KEY_PRIMARY_2')
    assert.equal(t.piAiProviders.routes.get(primary).replaced, 1)
    assert.equal(status.internalRoutes.find((entry) => entry.provider === primary).credentialRef, 'CC_KEY_PRIMARY_2')
    assert.equal(JSON.stringify(status).includes('sk-primary-secret-never-log'), false)
  })

  it('combines openai, anthropic and responses source profiles without breaking composite adapter metadata or routing', async () => {
    const anthropicProfile = sourceProfile({
      displayName: 'Command | goat · Claude',
      api: 'anthropic-messages',
      baseURL: 'https://api.commandcode.ai/provider',
      models: [{ id: 'vendor/claude', name: 'Claude X', contextWindow: 200_000, maxTokens: 16_384, input: ['text', 'image'] }],
    })
    const responsesProfile = sourceProfile({
      displayName: 'Command | goat · Responses',
      api: 'openai-responses',
      baseURL: 'https://api.commandcode.ai/provider/v1',
      models: [{ id: 'vendor/resp', name: 'Resp Y', contextWindow: 64_000, maxTokens: 4_096, input: ['text'] }],
    })
    const sourceProfiles = [
      { key: 'commandcode-goat-openai', profile: sourceProfile() },
      { key: 'commandcode-goat-anthropic', profile: anthropicProfile },
      { key: 'commandcode-goat-responses', profile: responsesProfile },
    ]
    const resolvedCalls = []
    const listCalls = []
    const resolveSourceModel = async (model, _signal, source) => {
      resolvedCalls.push({ model, sourceKey: source.key })
      const profile = sourceProfiles.find((entry) => entry.key === source.key)?.profile
      const entry = profile?.models.find((candidate) => candidate.id === model)
      return {
        provider: source.key,
        id: model,
        name: entry?.name ?? model,
        inputModalities: entry?.input ?? ['text'],
        context: { contextWindow: entry?.contextWindow ?? 128_000 },
        defaultMaxTokens: entry?.maxTokens ?? 8_192,
        reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' },
      }
    }
    const listSourceModels = async (source) => {
      listCalls.push(source.key)
      return sourceProfiles.find((entry) => entry.key === source.key)?.profile.models
    }
    const t = setup({
      sourceProfiles,
      resolveSourceModel,
      listSourceModels,
      skipMissingCredentials: true,
    })
    const status = await t.host.sync()
    assert.equal(status.registered, true)
    assert.equal(status.accountCount, 2)
    assert.equal(status.sourceCount, 3)
    assert.deepEqual(status.source.keys, [
      'commandcode-goat-openai', 'commandcode-goat-anthropic', 'commandcode-goat-responses',
    ])
    assert.equal(status.internalRoutes.length, 6)
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const primaryAnthropic = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary', 'commandcode-goat-anthropic')
    const backupAnthropic = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup', 'commandcode-goat-anthropic')
    const backupResponses = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup', 'commandcode-goat-responses')
    assert.equal(t.piAiProviders.routes.get(primary).profile.api, 'chat-completions')
    assert.equal(t.piAiProviders.routes.get(primaryAnthropic).profile.api, 'anthropic-messages')
    assert.equal(t.piAiProviders.routes.get(primaryAnthropic).profile.baseURL, 'https://api.commandcode.ai/provider')
    assert.equal(t.piAiProviders.routes.get(primaryAnthropic).profile.apiKeyEnv, 'CC_KEY_PRIMARY')
    assert.equal(t.piAiProviders.routes.get(backupAnthropic).profile.apiKeyEnv, 'CC_KEY_BACKUP')
    assert.match(t.piAiProviders.routes.get(primaryAnthropic).profile.displayName, /Primary/)
    assert.equal(anthropicProfile.apiKeyEnv, 'COMMANDCODE_API_KEY')
    assert.equal(anthropicProfile.api, 'anthropic-messages')
    assert.equal('apiKeyEnv' in (sourceProfiles[1].profile), true)
    assert.equal(sourceProfiles[1].profile.apiKeyEnv, 'COMMANDCODE_API_KEY')

    const models = await t.host.adapter.listModels(MULTI_ACCOUNT_ROUTE_ID)
    assert.deepEqual(models.map((model) => model.id), ['vendor/a', 'vendor/b', 'vendor/claude', 'vendor/resp'])
    assert.equal(listCalls.length > 0, true)
    const resolved = await t.host.adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/claude')
    assert.equal(resolved.provider, MULTI_ACCOUNT_ROUTE_ID)
    assert.equal(resolved.name, 'Claude X')
    assert.equal(resolved.reasoning.defaultEffort, 'low')
    assert.deepEqual(resolvedCalls.at(-1), { model: 'vendor/claude', sourceKey: 'commandcode-goat-anthropic' })
    await assert.rejects(
      () => t.host.adapter.resolveModel(MULTI_ACCOUNT_ROUTE_ID, 'vendor/missing'),
      (error) => error.code === 'UNKNOWN_MODEL',
    )

    t.llm.scripts.set(primaryAnthropic, function* () {
      yield failChunk('RATE_LIMIT', 429, 'claude throttled primary')
    })
    t.llm.scripts.set(backupAnthropic, function* () {
      for (const chunk of successChunks('claude by backup')) yield chunk
    })
    const claudeChunks = await collect(t.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/claude', messages: [],
    }))
    assert.equal(claudeChunks.at(-1).reason.kind, 'stop')
    assert.equal(claudeChunks.find((chunk) => chunk.type === 'text-delta').text, 'claude by backup')
    assert.deepEqual(t.llm.streamCalls.map((call) => call.provider), [primaryAnthropic, backupAnthropic])
    assert.equal(t.pool.get('primary').status.state, 'cooldown')

    t.llm.scripts.set(backupResponses, function* () {
      for (const chunk of successChunks('responses by backup')) yield chunk
    })
    const responseChunks = await collect(t.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/resp', messages: [],
    }))
    assert.equal(responseChunks.at(-1).reason.kind, 'stop')
    assert.equal(responseChunks.find((chunk) => chunk.type === 'text-delta').text, 'responses by backup')
    assert.deepEqual(t.llm.streamCalls.map((call) => call.provider), [primaryAnthropic, backupAnthropic, backupResponses])
    assert.equal(JSON.stringify([claudeChunks, responseChunks]).includes('sk-primary-secret-never-log'), false)
    assert.equal(JSON.stringify([claudeChunks, responseChunks]).includes('sk-backup-secret-never-log'), false)

    t.setSourceProfiles(sourceProfiles.filter((entry) => entry.key !== 'commandcode-goat-anthropic'))
    const afterRemoval = await t.host.sync()
    assert.equal(afterRemoval.registered, true)
    assert.equal(afterRemoval.sourceCount, 2)
    assert.equal(afterRemoval.internalRoutes.length, 4)
    assert.equal(t.piAiProviders.routes.has(primaryAnthropic), false)
    assert.equal((await t.host.adapter.listModels(MULTI_ACCOUNT_ROUTE_ID)).map((model) => model.id).includes('vendor/claude'), false)
  })
})

describe('multi-account custom account routes', () => {
  it('registers custom per-account routes without pi-ai providers and fails over before output', async () => {
    const pool = makePool()
    const llm = fakeLlm()
    const calls = []
    const host = createMultiAccountHost({
      pool,
      llm,
      piAiProviders: undefined,
      registerAccountRoute(provider, wanted) {
        calls.push({ provider, ...wanted })
        return llm.registerAdapter([provider], { providerInfo: () => ({ id: provider, name: 'Command Code Go Custom' }) })
      },
      enabled: () => true,
      resolveApiKey: async (ref) => `sk-${ref}-secret`,
      getSourceProfile: () => ({ key: 'commandcode-go', profile: { displayName: 'Go source', models: [{ id: 'vendor/a', name: 'Vendor A' }] } }),
    })
    const status = await host.sync()
    assert.equal(status.registered, true)
    assert.equal(status.reason, 'active')
    assert.equal(status.internalRoutes.length, 2)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].accountId, 'primary')
    assert.equal(calls[0].sourceKey, 'commandcode-go')
    assert.equal(calls[0].profile.apiKeyEnv, 'CC_KEY_PRIMARY')
    assert.equal(calls[1].profile.apiKeyEnv, 'CC_KEY_BACKUP')

    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    llm.scripts.set(primary, function* () {
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 1 } }
      yield failChunk('RATE_LIMIT', 429, 'primary throttled')
    })
    llm.scripts.set(backup, function* () {
      for (const chunk of successChunks('served by custom backup')) yield chunk
    })
    const chunks = await collect(host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.equal(chunks[1].text, 'served by custom backup')
    assert.deepEqual(llm.streamCalls.map((call) => call.provider), [primary, backup])
    assert.equal(JSON.stringify(chunks).includes('sk-CC_KEY_PRIMARY-secret'), false)

    const backupRegistration = llm.registrations.find((entry) => entry.providers.includes(backup))
    assert.ok(backupRegistration)
    pool.setEnabled('backup', false)
    const disabled = await host.sync()
    assert.equal(disabled.internalRoutes.length, 1)
    assert.equal(backupRegistration.disposed, 1)
    assert.equal(llm.adapters.has(backup), false)
    host.dispose()
  })
})

function mountManagementHost({ providers = {} } = {}) {
  const config = { plan: 'goat', autoSync: false }
  const effects = []
  const routes = []
  let revision = 0
  const settings = {
    describe() {
      return [
        { ns: 'commandcode', revision, value: config },
        { ns: 'llm-pi-ai', revision, value: { providers } },
      ]
    },
    async mutate() { throw new Error('unexpected settings write') },
  }
  const credentials = { resolve: async (ref) => ({ value: `sk-${ref}-secret` }) }
  const llm = fakeLlm()
  const piAiProviders = fakePiAiProviders()
  const ctx = {
    settings,
    llm,
    piAiProviders,
    credentials,
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    logger: { info() {}, warn() {}, debug() {} },
    fiber: { entry: { options: { id: 'commandcode' } } },
    get(name) { return this[name] },
    on() {},
    inject(names, fn) { if (names.every((name) => this[name])) fn(this) },
    effect(fn) {
      const dispose = fn()
      effects.push(dispose)
      return dispose
    },
  }
  apply(ctx, config)
  return {
    llm,
    piAiProviders,
    config,
    providers,
    async call(path, body = {}) {
      let result
      const route = routes.find((candidate) => candidate.path.endsWith(path))
      const request = {
        method: 'POST',
        headers: { host: 'localhost:3080' },
        socket: { remoteAddress: '127.0.0.1' },
        async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) },
      }
      await route.handler(request, { setHeader() {}, end(value) { result = JSON.parse(value) } }, { principal: { kind: 'owner' } })
      return result
    },
    dispose() {
      for (const fn of [...effects].reverse()) {
        try { fn?.() } catch {}
      }
    },
  }
}

describe('multi-account management host wiring', () => {
  it('stays off until managed, registers the composite route and internal pi-ai routes, and fails over before output', async () => {
    const host = mountManagementHost({
      providers: {
        'commandcode-goat-autosync': {
          apiKeyEnv: 'COMMANDCODE_API_KEY',
          displayName: 'Command Code GOAT',
          api: 'openai-completions',
          baseURL: 'https://api.commandcode.ai/provider/v1',
          models: [{ id: 'vendor/a', name: 'Vendor A', contextWindow: 128_000, maxTokens: 8_192, input: ['text'] }],
        },
      },
    })
    try {
      let response = await host.call('/manage', { action: 'account-pool', op: 'status' })
      assert.equal(response.ok, true)
      assert.equal(response.value.multiAccount.enabled, false)
      assert.equal(response.value.multiAccount.registered, false)
      assert.equal(response.value.multiAccount.reason, 'disabled')
      assert.equal(host.llm.registrations.length, 0)
      assert.equal(host.piAiProviders.calls.length, 0)

      for (const account of [
        { id: 'primary', label: 'Primary', credentialRef: 'CC_KEY_PRIMARY', priority: 0 },
        { id: 'backup', label: 'Backup', credentialRef: 'CC_KEY_BACKUP', priority: 1 },
      ]) {
        response = await host.call('/manage', { action: 'account-pool', op: 'add', account })
        assert.equal(response.ok, true)
        assert.equal(response.value.multiAccount.registered, false)
      }
      assert.equal(response.value.multiAccount.accounts.length, 2)
      assert.equal(host.llm.registrations.length, 0)
      assert.equal(host.piAiProviders.calls.length, 0)

      response = await host.call('/manage', { action: 'account-pool', op: 'enable' })
      assert.equal(response.ok, true)
      assert.equal(response.value.multiAccount.enabled, true)
      assert.equal(response.value.multiAccount.registered, true)
      assert.equal(response.value.multiAccount.reason, 'active')
      assert.equal(response.value.multiAccount.internalRoutes.length, 2)
      assert.equal(host.llm.registrations.length, 1)
      assert.equal(host.piAiProviders.routes.size, 2)
      const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
      const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
      assert.equal(host.piAiProviders.routes.get(primary).profile.apiKeyEnv, 'CC_KEY_PRIMARY')
      assert.equal(host.piAiProviders.routes.get(backup).profile.apiKeyEnv, 'CC_KEY_BACKUP')

      host.llm.scripts.set(primary, function* () {
        yield { type: 'usage', usage: { inputTokens: 77, outputTokens: 77 } }
        yield failChunk('RATE_LIMIT', 429, 'primary throttled')
      })
      host.llm.scripts.set(backup, function* () {
        for (const chunk of successChunks('served by backup')) yield chunk
      })
      const chunks = await collect(host.llm.registrations[0].adapter.stream({
        provider: MULTI_ACCOUNT_ROUTE_ID,
        model: 'vendor/a',
        messages: [],
      }))
      assert.deepEqual(chunks.map((chunk) => chunk.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
      assert.equal(chunks[1].text, 'served by backup')
      assert.equal(chunks[4].reason.kind, 'stop')
      assert.deepEqual(host.llm.streamCalls.map((call) => call.provider), [primary, backup])
      assert.equal(JSON.stringify(chunks).includes('sk-CC_KEY_PRIMARY-secret'), false)
      assert.equal(JSON.stringify(chunks).includes('sk-CC_KEY_BACKUP-secret'), false)

      response = await host.call('/manage', { action: 'account-pool', op: 'status' })
      assert.equal(response.value.multiAccount.accounts[0].status.state, 'cooldown')
      assert.equal(response.value.multiAccount.accounts[1].status.state, 'ready')

      response = await host.call('/manage', { action: 'account-pool', op: 'disable' })
      assert.equal(response.ok, true)
      assert.equal(response.value.multiAccount.enabled, false)
      assert.equal(response.value.multiAccount.registered, false)
      assert.equal(response.value.multiAccount.reason, 'disabled')
      assert.equal(host.llm.registrations[0].disposed, 1)
      assert.equal(host.piAiProviders.routes.size, 0)
    } finally {
      host.dispose()
      await new Promise(setImmediate)
    }
  })

  it('routes mixed-plan accounts through their own source profile and skips accounts that do not serve the model', async () => {
    const t = setup({
      host: {
        getAccountSource: async (account) => account.id === 'primary'
          ? {
            key: 'commandcode-goat-openai',
            profile: sourceProfile({ models: [{ id: 'vendor/a', name: 'Vendor A', input: ['text'] }] }),
          }
          : {
            key: 'commandcode-go-openai',
            profile: sourceProfile({ apiKeyEnv: 'CC_KEY_BACKUP', models: [{ id: 'vendor/b', name: 'Vendor B', input: ['text'] }] }),
          },
      },
    })
    const status = await t.host.sync()
    assert.equal(status.registered, true)
    const listed = await t.host.adapter.listModels(MULTI_ACCOUNT_ROUTE_ID)
    assert.deepEqual(listed.map((model) => model.id).sort(), ['vendor/a', 'vendor/b'])
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    assert.equal(t.piAiProviders.routes.get(primary).profile.apiKeyEnv, 'CC_KEY_PRIMARY')
    assert.equal(t.piAiProviders.routes.get(backup).profile.apiKeyEnv, 'CC_KEY_BACKUP')
    assert.equal(t.piAiProviders.routes.get(primary).profile.models.some((model) => model.id === 'vendor/b'), false)
    t.llm.scripts.set(backup, function* () {
      for (const chunk of successChunks('served by the mixed-plan backup')) yield chunk
    })
    const chunks = await collect(t.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/b', messages: [],
    }))
    assert.equal(chunks[1].text, 'served by the mixed-plan backup')
    assert.deepEqual(t.llm.streamCalls.map((call) => call.provider), [backup])
  })

  it('omits disabled-by-tier accounts from the active composite group while keeping other accounts', async () => {
    const t = setup({
      host: {
        getAccountSource: async (account) => account.id === 'primary'
          ? { key: 'commandcode-goat-openai', profile: sourceProfile() }
          : null,
      },
    })
    const status = await t.host.sync()
    assert.equal(status.registered, true)
    assert.equal(status.accountCount, 1)
    assert.equal(status.internalRoutes.length, 1)
    assert.equal(status.internalRoutes[0].accountId, 'primary')
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    const backup = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'backup')
    assert.ok(t.piAiProviders.routes.has(primary))
    assert.equal(t.piAiProviders.routes.has(backup), false)
  })

  it('keeps the previous routing tables live while an async source refresh is pending', async () => {
    let hold = null
    let release = null
    const t = setup({
      host: {
        getAccountSource: async (account) => {
          if (hold !== null) await hold
          return {
            key: `commandcode-goat-${account.id}`,
            profile: sourceProfile({ apiKeyEnv: account.id === 'primary' ? 'CC_KEY_PRIMARY' : 'CC_KEY_BACKUP' }),
          }
        },
      },
    })
    await t.host.sync()
    const primary = internalAccountProviderId(MULTI_ACCOUNT_ROUTE_ID, 'primary')
    t.llm.scripts.set(primary, function* () {
      yield* successChunks('served during refresh')
    })
    hold = new Promise((resolve) => { release = resolve })
    const pending = t.host.sync()
    await new Promise((resolve) => setImmediate(resolve))
    const chunks = await collect(t.host.adapter.stream({
      provider: MULTI_ACCOUNT_ROUTE_ID, model: 'vendor/a', messages: [],
    }))
    assert.equal(chunks[1].text, 'served during refresh',
      'an in-flight route refresh must not empty the active account lookup tables')
    hold = null
    release()
    assert.equal((await pending).registered, true)
  })
})
