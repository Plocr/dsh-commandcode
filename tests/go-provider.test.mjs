import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  GO_COMPAT_CONSENT_VERSION, GO_COMPAT_HEADER_VERSION, GO_COMPAT_IMPLEMENTATION_VERSION,
  createGoCompatibilityGuard,
} from '../lib/go-compatibility.js'
import {
  GO_POLICY_DENIED_CODE, GO_PROVIDER_ID, GO_PROVIDER_NAME, GO_PROVIDER_RETRY_POLICY,
  createGoProviderAdapter,
} from '../lib/go-provider.js'

const MODEL = 'deepseek/deepseek-v4-pro'
const GO_ACCOUNT = { planId: 'individual-go' }
const OTHER_ACCOUNT = { planId: 'individual-goat' }
const NOW = new Date('2026-12-28T08:00:00+08:00')
const SECRET = 'sk-go-fixture-never-log'

function models() {
  return [{
    id: MODEL, name: 'DeepSeek V4 Pro', description: 'Go fixture',
    contextWindow: 131_072, maxTokens: 8192,
    reasoning: { efforts: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
  }]
}

function enabledGuard(account = GO_ACCOUNT) {
  const guard = createGoCompatibilityGuard({ now: () => NOW })
  const decision = guard.enable({
    accepted: true, consentVersion: GO_COMPAT_CONSENT_VERSION,
    implementationVersion: GO_COMPAT_IMPLEMENTATION_VERSION,
    headerVersion: GO_COMPAT_HEADER_VERSION,
  }, account)
  assert.equal(decision.ok, true)
  return guard
}

function streamOf(texts) {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const text of texts) controller.enqueue(encoder.encode(text))
      controller.close()
    },
  })
}

function ndjson(events) {
  return events.map((event) => `${JSON.stringify(event)}\n`).join('')
}

function adapterFor(fetch, overrides = {}) {
  return createGoProviderAdapter({
    fetch, resolveApiKey: async () => SECRET, account: GO_ACCOUNT, guard: enabledGuard(),
    models: models(), now: () => NOW, timeoutMs: 0, ...overrides,
  })
}

function request(overrides = {}) {
  return {
    provider: GO_PROVIDER_ID, model: MODEL,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    system: 'You are terse.',
    tools: [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } }],
    temperature: 0.2, maxTokens: 128, reasoningEffort: 'high',
    ...overrides,
  }
}

async function collect(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function finalChunk(chunks) {
  return chunks.at(-1)
}

describe('commandcode-go LlmAdapter prototype', () => {
  it('is denied without an opt-in guard, a Go account, or while kill-switched, before key resolution or fetch', async () => {
    for (const scenario of ['no-guard', 'consent', 'kill-switch', 'not-go']) {
      let fetchCalls = 0
      let keyCalls = 0
      const guard = scenario === 'consent' ? createGoCompatibilityGuard({ now: () => NOW })
        : scenario === 'no-guard' ? undefined
          : enabledGuard(scenario === 'not-go' ? GO_ACCOUNT : GO_ACCOUNT)
      if (scenario === 'kill-switch') guard.setKillSwitch(true)
      const adapter = createGoProviderAdapter({
        fetch: async () => { fetchCalls += 1; return new Response(streamOf(['']), { status: 200 }) },
        resolveApiKey: async () => { keyCalls += 1; return SECRET },
        account: scenario === 'not-go' ? OTHER_ACCOUNT : GO_ACCOUNT,
        guard, models: models(), now: () => NOW, timeoutMs: 0,
      })
      const chunks = await collect(adapter.stream(request()))
      assert.equal(chunks.length, 1, scenario)
      assert.equal(chunks[0].type, 'finish', scenario)
      assert.equal(chunks[0].reason.kind, 'error', scenario)
      assert.equal(chunks[0].reason.failure.code, GO_POLICY_DENIED_CODE, scenario)
      assert.equal(fetchCalls, 0, `${scenario} must not fetch`)
      assert.equal(keyCalls, 0, `${scenario} must not resolve credentials`)
      assert.equal(JSON.stringify(chunks).includes(SECRET), false)
    }
  })

  it('lists models, resolves exact metadata, prepares calls and uses a zero-retry policy', async () => {
    const adapter = adapterFor(async () => new Response(streamOf(['']), { status: 200 }))
    assert.deepEqual(adapter.providerInfo(GO_PROVIDER_ID), { id: GO_PROVIDER_ID, name: GO_PROVIDER_NAME })
    assert.deepEqual(adapter.providerRetryPolicy(GO_PROVIDER_ID), GO_PROVIDER_RETRY_POLICY)
    assert.equal(adapter.providerRetryPolicy(GO_PROVIDER_ID).maxRetries, 0)
    assert.equal(adapter.imageRequestPricing(GO_PROVIDER_ID, MODEL), undefined)
    assert.deepEqual(adapter.imageRequestTarget(GO_PROVIDER_ID, MODEL, { width: 640, height: 480, bytes: 1234 }),
      { width: 640, height: 480, maxImageBytes: 1234, imageTargetBytes: 1234 },
      'base adapter contract preserves normalized image targets; it is not an image-support claim')

    const listed = await adapter.listModels(GO_PROVIDER_ID)
    assert.equal(listed.length, 1)
    assert.deepEqual({ provider: listed[0].provider, id: listed[0].id, name: listed[0].name },
      { provider: GO_PROVIDER_ID, id: MODEL, name: 'DeepSeek V4 Pro' })
    assert.equal(listed[0].contextWindow, 131_072)
    const resolved = await adapter.resolveModel(GO_PROVIDER_ID, MODEL)
    assert.equal(resolved.context.contextWindow, 131_072)
    assert.equal(resolved.defaultMaxTokens, 8192)
    assert.equal(resolved.reasoning.defaultEffort, 'medium')
    assert.equal(resolved.reasoning.efforts.some((effort) => effort.id === 'high'), true)
    await assert.rejects(adapter.resolveModel(GO_PROVIDER_ID, 'missing'), (error) => error.code === 'UNKNOWN_MODEL')
    await assert.rejects(adapter.resolveModel('other-provider', MODEL), (error) => error.code === 'UNSUPPORTED_PROVIDER')
    await assert.rejects(adapter.listModels('other-provider'), (error) => error.code === 'UNSUPPORTED_PROVIDER')
    const prepared = await adapter.prepareCall(GO_PROVIDER_ID, MODEL)
    assert.equal(prepared.model.id, MODEL)
    assert.equal(typeof prepared.stream, 'function')
  })

  it('rejects any image input explicitly before key resolution or fetch while the Go CLI image path is unverified', async () => {
    let fetchCalls = 0
    let keyCalls = 0
    const adapter = createGoProviderAdapter({
      fetch: async () => { fetchCalls += 1; return new Response(streamOf(['']), { status: 200 }) },
      resolveApiKey: async () => { keyCalls += 1; return SECRET },
      account: GO_ACCOUNT, guard: enabledGuard(), models: models(), now: () => NOW, timeoutMs: 0,
    })
    const images = [
      { type: 'image', source: { media_type: 'image/png', data: 'AAAA' } },
      { type: 'image', image: 'data:image/jpeg;base64,BBBB' },
      { type: 'image', offloaded: true, attachment: { attachmentId: 'sha256:private-image-id', mediaType: 'image/png', width: 1, height: 1, bytes: 4 } },
      { type: 'image', attachment: { attachmentId: 'sha256:private-image-id', mediaType: 'image/webp', width: 2, height: 2, bytes: 16 } },
    ]
    for (const image of images) {
      const chunks = await collect(adapter.stream(request({ messages: [{ role: 'user', content: [image] }] })))
      assert.equal(chunks.length, 1)
      assert.equal(chunks[0].type, 'finish')
      assert.equal(chunks[0].reason.kind, 'error')
      assert.equal(chunks[0].reason.failure.code, 'UNSUPPORTED_CONTENT')
      assert.equal(JSON.stringify(chunks).includes(SECRET), false)
      assert.equal(JSON.stringify(chunks).includes('AAAA'), false)
      assert.equal(JSON.stringify(chunks).includes('private-image-id'), false)
    }
    const nested = await collect(adapter.stream(request({
      messages: [{ role: 'user', content: [{ type: 'tool-result', tool_use_id: 'tu_1', content: [images[0]] }] }],
    })))
    assert.equal(nested.at(-1).reason.failure.code, 'UNSUPPORTED_CONTENT')
    assert.equal(fetchCalls, 0, 'image input never triggers a Go request')
    assert.equal(keyCalls, 0, 'image input is refused before resolving the credential')
  })

  it('sends only the verified /v1/generate request and CLI headers with a key, on the first allowed call', async () => {
    const calls = []
    const adapter = adapterFor(async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) })
      return new Response(streamOf([ndjson([
        { type: 'text-delta', text: 'ok' },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1, outputTokens: 1 } },
      ])]), { status: 200 })
    })
    const chunks = await collect(adapter.stream(request()))
    assert.equal(finalChunk(chunks).reason.kind, 'stop')
    assert.equal(calls.length, 1, 'one stream is exactly one fetch')
    assert.equal(calls[0].url, 'https://api.commandcode.ai/v1/generate')
    const headers = calls[0].init.headers
    assert.equal(headers.authorization, `Bearer ${SECRET}`)
    assert.equal(headers['user-agent'], 'cli')
    assert.equal(headers['x-command-code-version'], GO_COMPAT_HEADER_VERSION)
    assert.equal(headers['x-cli-environment'], 'production')
    assert.equal(headers['x-cli-surface'], 'cli')
    assert.equal(headers['content-type'], 'application/json')
    assert.equal(Object.hasOwn(headers, 'accept'), false)
    const body = calls[0].body
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(calls[0].init.redirect, 'error')
    assert.equal(body.params.model, MODEL)
    assert.equal(body.params.stream, true)
    assert.equal(body.params.max_tokens, 128)
    assert.equal(body.params.temperature, 0.2)
    assert.equal(body.params.reasoning_effort, 'high')
    assert.deepEqual(body.params.system, [{ type: 'text', text: 'You are terse.' }])
    assert.equal(body.params.tools[0].name, 'read_file')
    assert.equal(body.params.messages[0].content[0].text, 'Hello')
    assert.equal(body.threadId, undefined)
    assert.equal(JSON.stringify(body).includes(SECRET), false)
    assert.equal(JSON.stringify(chunks).includes(SECRET), false)
  })

  it('translates split NDJSON reasoning, text, complete tool call, usage and finish into DSH StreamChunks', async () => {
    const wire = ndjson([
      { type: 'reasoning-start' },
      { type: 'reasoning-delta', text: 'think ' },
      { type: 'reasoning-end' },
      { type: 'text-start' },
      { type: 'text-delta', text: 'Hel' },
      { type: 'text-delta', text: 'lo' },
      { type: 'text-end' },
      { type: 'tool-call', toolCallId: 'call-1', toolName: 'read_file', input: { path: 'a.txt' } },
      { type: 'finish', finishReason: 'tool-calls', totalUsage: { inputTokens: 20, outputTokens: 6, cachedInputTokens: 4 } },
    ])
    const parts = [wire.slice(0, 17), wire.slice(17, 103), wire.slice(103)]
    const adapter = adapterFor(async () => new Response(streamOf(parts), { status: 200 }))
    const chunks = await collect(adapter.stream(request()))
    assert.deepEqual(chunks.map((chunk) => chunk.type), [
      'block-start', 'reasoning-delta', 'block-end',
      'block-start', 'text-delta', 'text-delta', 'block-end',
      'block-start', 'tool-call-delta', 'block-end',
      'usage', 'finish',
    ])
    assert.equal(chunks[0].blockType, 'reasoning')
    assert.equal(chunks[2].block.type, 'reasoning')
    assert.equal(chunks[2].block.text, 'think ')
    assert.equal(chunks[3].blockType, 'text')
    assert.equal(chunks[6].block.type, 'text')
    assert.equal(chunks[6].block.text, 'Hello')
    assert.equal(chunks[8].name, 'read_file')
    assert.equal(chunks[8].id, 'call-1')
    assert.deepEqual(JSON.parse(chunks[8].argumentsDelta), { path: 'a.txt' })
    assert.deepEqual(chunks[9].block, { type: 'tool-call', id: 'call-1', name: 'read_file', arguments: '{"path":"a.txt"}' })
    assert.deepEqual(chunks[10].usage, {
      inputTokens: 16, outputTokens: 6, totalTokens: 26, cacheReadTokens: 4,
    })
    assert.deepEqual(chunks[11].reason, { kind: 'tool-calls' })
    assert.equal(chunks.at(-1), chunks[11], 'no chunk may follow the terminal finish')
    const indexes = chunks.filter((chunk) => chunk.type === 'block-start').map((chunk) => chunk.index)
    assert.deepEqual(indexes, [0, 1, 2], 'block indexes are assigned in order of first appearance')
  })

  it('maps an empty stop, an upstream error event and an incomplete stream to terminal errors', async () => {
    const emptyAdapter = adapterFor(async () => new Response(streamOf([
      ndjson([{ type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1, outputTokens: 0 } }]),
    ]), { status: 200 }))
    const empty = await collect(emptyAdapter.stream(request()))
    assert.equal(finalChunk(empty).reason.kind, 'error')
    assert.equal(finalChunk(empty).reason.failure.code, 'EMPTY_RESPONSE')

    const errorAdapter = adapterFor(async () => new Response(streamOf([
      ndjson([{ type: 'error', error: { message: 'upstream broke', code: 'upstream_error', status: 500 } }]),
    ]), { status: 200 }))
    const failed = await collect(errorAdapter.stream(request()))
    assert.equal(finalChunk(failed).reason.kind, 'error')
    assert.equal(finalChunk(failed).reason.failure.message, 'upstream broke')
    assert.equal(finalChunk(failed).reason.failure.status, 500)

    const cutAdapter = adapterFor(async () => new Response(streamOf([
      ndjson([{ type: 'text-delta', text: 'partial' }]),
    ]), { status: 200 }))
    const cut = await collect(cutAdapter.stream(request()))
    assert.equal(cut.some((chunk) => chunk.type === 'block-end' && chunk.block.type === 'text' && chunk.block.text === 'partial'), true)
    assert.equal(finalChunk(cut).reason.kind, 'error')
    assert.equal(finalChunk(cut).reason.failure.code, 'STREAM_CLOSED')
  })

  it('preserves upstream 401/403 bodies verbatim, never falls back and never retries', async () => {
    for (const [status, body] of [
      [401, '{"error":"unauthorized","message":"token expired or revoked"}'],
      [403, '{"error":"upgrade_required","message":"Go plan is only usable in Command Code harness"}'],
    ]) {
      let fetchCalls = 0
      const adapter = adapterFor(async () => {
        fetchCalls += 1
        return new Response(body, { status, headers: { 'content-type': 'application/json' } })
      })
      const chunks = await collect(adapter.stream(request()))
      assert.equal(chunks.length, 1)
      assert.equal(fetchCalls, 1)
      assert.equal(chunks[0].type, 'finish')
      assert.equal(chunks[0].reason.kind, 'error')
      assert.equal(chunks[0].reason.failure.status, status)
      assert.equal(chunks[0].reason.failure.message, body)
      assert.equal(chunks[0].reason.failure.code, status === 401 ? 'AUTH' : 'CLIENT_UPGRADE_REQUIRED')
      assert.equal(JSON.stringify(chunks).includes(SECRET), false)
    }
  })

  it('propagates caller cancellation without a fallback fetch', async () => {
    let fetchCalls = 0
    const adapter = adapterFor((_url, init) => {
      fetchCalls += 1
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
      })
    })
    const controller = new AbortController()
    const pending = collect(adapter.stream(request({ signal: controller.signal })))
    setTimeout(() => controller.abort(), 10)
    const result = await Promise.race([
      pending,
      new Promise((_, reject) => setTimeout(() => reject(new Error('abort test timed out')), 1500)),
    ])
    assert.equal(fetchCalls, 1)
    assert.equal(finalChunk(result).type, 'finish')
    assert.equal(finalChunk(result).reason.kind, 'aborted')
    assert.equal(finalChunk(result).reason.failure.code, 'ABORTED')
    assert.equal(JSON.stringify(result).includes(SECRET), false)
  })

  it('refuses options the wire cannot express before resolving the key or fetching', async () => {
    let fetchCalls = 0
    let keyCalls = 0
    const adapter = adapterFor(async () => { fetchCalls += 1; return new Response(streamOf(['']), { status: 200 }) }, {
      resolveApiKey: async () => { keyCalls += 1; return SECRET },
    })
    const stop = await collect(adapter.stream(request({ stop: ['END'] })))
    assert.equal(finalChunk(stop).reason.failure.code, 'UNSUPPORTED_OPTION')
    const effort = await collect(adapter.stream(request({ reasoningEffort: 'extreme' })))
    assert.equal(finalChunk(effort).reason.failure.code, 'UNSUPPORTED_REASONING_EFFORT')
    const unknown = await collect(adapter.stream(request({ model: 'missing-model' })))
    assert.equal(finalChunk(unknown).reason.failure.code, 'UNKNOWN_MODEL')
    assert.equal(fetchCalls, 0)
    assert.equal(keyCalls, 0, 'option/model refusal happens before a credential is read')
  })
})
