import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  GO_PROVIDER_MODELS,
  GO_MODEL_SNAPSHOT,
  goProviderModels,
  goProviderModelsWithCap,
  isGoModelCatalogReady,
} from '../lib/go-models.js'
import { createGoCompatibilityGuard } from '../lib/go-compatibility.js'
import { createGoRuntime } from '../lib/go-runtime.js'
import {
  DEFAULT_GO_MODELS,
  GO_PROVIDER_ID,
  GO_REASONING_EFFORTS,
  createGoProviderAdapter,
} from '../lib/go-provider.js'

const NOW = new Date('2026-12-28T08:00:00+08:00')
const GO_ACCOUNT = { planId: 'individual-go-v1' }
const SECRET = 'sk-go-catalog-fixture-never-log'

function enabledGuard(account = GO_ACCOUNT) {
  const guard = createGoCompatibilityGuard({ now: () => NOW })
  const enabled = guard.enable({ accepted: true, ...guard.versions }, account)
  assert.equal(enabled.ok, true)
  return guard
}

describe('verified Command Code Go model snapshot', () => {
  it('records the official CLI catalog source, Go plan filter and a reviewable frozen snapshot', () => {
    assert.equal(GO_MODEL_SNAPSHOT.schemaVersion, 1)
    assert.equal(GO_MODEL_SNAPSHOT.sourceEndpoint, 'https://api.commandcode.ai/provider/v1/models?view=client')
    assert.match(GO_MODEL_SNAPSHOT.sourceCatalogVersion, /^[0-9a-f]{64}$/)
    assert.equal(GO_MODEL_SNAPSHOT.sourceRefreshAfterSeconds, 900)
    assert.equal(GO_MODEL_SNAPSHOT.upstreamModelCount, 144)
    assert.equal(GO_MODEL_SNAPSHOT.eligibleModelCount, 70)
    assert.equal(GO_MODEL_SNAPSHOT.models.length, 70)
    assert.equal(GO_PROVIDER_MODELS.length, 70)
    assert.equal(goProviderModels(), GO_PROVIDER_MODELS)
    assert.equal(DEFAULT_GO_MODELS, GO_PROVIDER_MODELS)
    assert.equal(isGoModelCatalogReady(), true)

    const ids = new Set()
    const reasoningSet = new Set(GO_REASONING_EFFORTS)
    for (const model of GO_MODEL_SNAPSHOT.models) {
      assert.equal(typeof model.id, 'string')
      assert.ok(model.id.length > 0)
      assert.equal(typeof model.name, 'string')
      assert.ok(model.name.length > 0)
      assert.equal(ids.has(model.id), false, `duplicate model id ${model.id}`)
      ids.add(model.id)
      assert.ok(Number.isSafeInteger(model.contextWindow) && model.contextWindow > 0, model.id)
      assert.equal(model.minimumPlan, 'individual-go', model.id)
      assert.equal(model.category, 'opensource', model.id)
      assert.equal(typeof model.zdr, 'boolean', model.id)
      assert.ok(Array.isArray(model.upstreamInputModalities) && model.upstreamInputModalities.length > 0, model.id)
      if (model.maxTokens !== undefined) {
        assert.ok(Number.isSafeInteger(model.maxTokens) && model.maxTokens > 0, model.id)
      }
      if (model.reasoning !== undefined) {
        assert.ok(Array.isArray(model.reasoning) && model.reasoning.length > 0, model.id)
        assert.equal(new Set(model.reasoning).size, model.reasoning.length, model.id)
        for (const effort of model.reasoning) assert.equal(reasoningSet.has(effort), true, `${model.id}: ${effort}`)
      }
    }
    // Real verified IDs selected for the two live requests; GOAT/premium-only
    // models from the same catalog must not leak into the Go snapshot.
    assert.equal(ids.has('deepseek/deepseek-v4.1-flash'), true)
    assert.equal(ids.has('moonshotai/Kimi-K2.7-Code'), true)
    assert.equal(ids.has('claude-sonnet-5-6'), false)

    // Everything exposed to the provider catalog is frozen and supports only
    // the currently verified text path; image/file support stays fail-closed.
    assert.equal(Object.isFrozen(GO_MODEL_SNAPSHOT), true)
    assert.equal(Object.isFrozen(GO_MODEL_SNAPSHOT.models), true)
    assert.equal(Object.isFrozen(GO_MODEL_SNAPSHOT.models[0]), true)
    assert.equal(Object.isFrozen(GO_PROVIDER_MODELS), true)
    for (const model of GO_PROVIDER_MODELS) {
      assert.equal(Object.isFrozen(model), true)
      assert.deepEqual(model.inputModalities, ['text'])
      if (model.reasoning !== undefined) assert.equal(Object.isFrozen(model.reasoning), true)
    }
  })

  it('serves the verified snapshot as the Go adapter default catalog without invented metadata', async () => {
    let fetchCalls = 0
    let keyCalls = 0
    const adapter = createGoProviderAdapter({
      guard: enabledGuard(),
      account: GO_ACCOUNT,
      resolveApiKey: async () => { keyCalls += 1; return SECRET },
      fetch: async () => { fetchCalls += 1; throw new Error('catalog resolution must not fetch') },
      now: () => NOW,
      timeoutMs: 0,
    })
    const listed = await adapter.listModels(GO_PROVIDER_ID)
    assert.equal(listed.length, 70)
    assert.equal(listed.every((model) => model.provider === GO_PROVIDER_ID), true)
    const listedDeepSeek = listed.find((model) => model.id === 'deepseek/deepseek-v4.1-flash')
    assert.equal(listedDeepSeek.name, 'DeepSeek V4.1 Flash 1214 (latest)')
    assert.equal(listedDeepSeek.contextWindow, 1_000_000)
    assert.equal(listedDeepSeek.maxTokens, undefined)
    assert.deepEqual(listedDeepSeek.inputModalities, ['text'])

    const resolvedDeepSeek = await adapter.resolveModel(GO_PROVIDER_ID, 'deepseek/deepseek-v4.1-flash')
    assert.deepEqual(resolvedDeepSeek.context, { contextWindow: 1_000_000 })
    assert.equal(resolvedDeepSeek.defaultMaxTokens, undefined)
    assert.deepEqual(resolvedDeepSeek.inputModalities, ['text'])
    assert.deepEqual(resolvedDeepSeek.reasoning.efforts.map((effort) => effort.id), ['off', 'low', 'high', 'max'])
    assert.equal(resolvedDeepSeek.reasoning.defaultEffort, undefined)

    const resolvedGpt = await adapter.resolveModel(GO_PROVIDER_ID, 'gpt-6-luna')
    assert.deepEqual(resolvedGpt.reasoning.efforts.map((effort) => effort.id), ['low', 'medium', 'high', 'xhigh', 'max'])
    assert.deepEqual(resolvedGpt.inputModalities, ['text'])

    const resolvedWithMax = await adapter.resolveModel(GO_PROVIDER_ID, 'z-ai/glm-5.3-flash')
    assert.equal(resolvedWithMax.defaultMaxTokens, 131_072)

    const resolvedNoReasoning = await adapter.resolveModel(GO_PROVIDER_ID, 'zai-org/GLM-5.2-Fast')
    assert.equal('reasoning' in resolvedNoReasoning, false)
    assert.equal(resolvedNoReasoning.id, 'zai-org/GLM-5.2-Fast')

    await assert.rejects(
      () => adapter.resolveModel(GO_PROVIDER_ID, 'claude-sonnet-5-6'),
      (error) => error.code === 'UNKNOWN_MODEL',
    )
    assert.equal(fetchCalls, 0)
    assert.equal(keyCalls, 0)

    // Account resolution happens on stream, not on catalog-only queries; the
    // default-off guard still blocks before any network request.
    const denied = createGoProviderAdapter({
      account: GO_ACCOUNT,
      resolveApiKey: async () => { keyCalls += 1; return SECRET },
      fetch: async () => { fetchCalls += 1; throw new Error('must not fetch') },
      models: goProviderModels,
      now: () => NOW,
      timeoutMs: 0,
    })
    const chunks = []
    for await (const chunk of denied.stream({
      provider: GO_PROVIDER_ID,
      model: 'deepseek/deepseek-v4.1-flash',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })) chunks.push(chunk)
    assert.equal(chunks.length, 1)
    assert.equal(chunks[0].reason.kind, 'error')
    assert.equal(chunks[0].reason.failure.code, 'GO_COMPAT_POLICY_DENIED')
    assert.equal(fetchCalls, 0)
    assert.equal(keyCalls, 0)
  })

  it('applies a shared context-window cap to a catalog view without changing the frozen snapshot', () => {
    const capped = goProviderModelsWithCap(64_000)
    assert.equal(capped.length, 70)
    assert.equal(capped.every((model) => model.contextWindow <= 64_000), true)
    assert.equal(goProviderModels()[0].contextWindow > 64_000, true, 'the frozen verified snapshot stays untouched')
    assert.equal(goProviderModelsWithCap(0), GO_PROVIDER_MODELS, 'zero keeps upstream windows unchanged')
  })

  it('registers the Go runtime only after consent when the verified catalog provider is injected', async () => {
    const registrations = []
    const llm = {
      registerAdapter(providers, adapter) {
        const record = { providers: [...providers], adapter, disposed: 0 }
        registrations.push(record)
        return () => { record.disposed += 1 }
      },
    }
    const guard = createGoCompatibilityGuard({ now: () => NOW })
    const runtime = createGoRuntime({
      guard,
      getAccount: async () => GO_ACCOUNT,
      resolveApiKey: async () => SECRET,
      hasCredential: async () => true,
      models: goProviderModels,
      llm,
      saveState: async () => {},
    })
    try {
      const initial = await runtime.refresh()
      assert.equal(initial.registered, false)
      assert.equal(initial.allowed, false)
      assert.equal(registrations.length, 0)

      const enabled = await runtime.enable({ accepted: true, ...guard.versions })
      assert.equal(enabled.ok, true)
      assert.equal(enabled.registered, true)
      assert.equal(registrations.length, 1)
      assert.deepEqual(registrations[0].providers, [GO_PROVIDER_ID])
      const listed = await registrations[0].adapter.listModels(GO_PROVIDER_ID)
      assert.equal(listed.length, 70)
      assert.ok(listed.some((model) => model.id === 'deepseek/deepseek-v4.1-flash'))

      guard.setKillSwitch(true)
      await runtime.refresh()
      assert.equal(registrations[0].disposed, 1)
    } finally {
      await runtime.dispose()
    }
  })
})
