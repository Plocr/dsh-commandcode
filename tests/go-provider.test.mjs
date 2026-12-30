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

function bytesStream(text, sizes = [1]) {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream({
    start(controller) {
      let offset = 0
      let index = 0
      while (offset < bytes.length) {
        const size = sizes[index % sizes.length]
        index += 1
        controller.enqueue(bytes.subarray(offset, offset + size))
        offset += size
      }
      controller.close()
    },
  })
}

function fakeTimer() {
  let next = 0
  const timers = new Map()
  const cleared = []
  const scheduled = []
  return {
    setTimeout(callback, ms) {
      const id = ++next
      timers.set(id, { callback, ms })
      scheduled.push({ id, ms })
      return id
    },
    clearTimeout(id) {
      cleared.push(id)
      timers.delete(id)
    },
    fireDue() {
      for (const [id, timer] of [...timers]) {
        timers.delete(id)
        timer.callback()
      }
    },
    get pending() { return timers.size },
    cleared,
    scheduled,
  }
}

function controlledBody(initialChunks, { failWith } = {}) {
  const encoder = new TextEncoder()
  let index = 0
  const state = { cancelCalls: 0, releaseCalls: 0, reads: 0 }
  const reader = {
    async read() {
      state.reads += 1
      if (index < initialChunks.length) {
        const chunk = initialChunks[index]
        index += 1
        return { done: false, value: typeof chunk === 'string' ? encoder.encode(chunk) : chunk }
      }
      if (failWith !== undefined) throw failWith
      return new Promise(() => {})
    },
    cancel() {
      state.cancelCalls += 1
      return Promise.resolve()
    },
    releaseLock() {
      state.releaseCalls += 1
    },
  }
  return { state, body: { getReader() { return reader } } }
}

async function waitFor(predicate, label = 'condition') {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail(`timed out waiting for ${label}`)
}

function bounded(promise, ms = 1500, label = 'operation') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ])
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

  it('forwards the shared ZDR decision to Go CLI headers and ignores a broken policy', async () => {
    const calls = []
    const seen = []
    const adapter = adapterFor(async (url, init) => {
      calls.push({ headers: init.headers })
      return new Response(streamOf([ndjson([
        { type: 'text-delta', text: 'ok' },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1, outputTokens: 1 } },
      ])]), { status: 200 })
    }, {
      zdr: (model, provider) => {
        seen.push([model, provider])
        return true
      },
    })
    await collect(adapter.stream(request()))
    assert.equal(calls[0].headers['x-cmd-zdr'], '1')
    assert.deepEqual(seen, [[MODEL, GO_PROVIDER_ID]])

    const okPayload = ndjson([
      { type: 'text-delta', text: 'ok' },
      { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1, outputTokens: 1 } },
    ])
    const off = adapterFor(async (url, init) => {
      calls.push({ headers: init.headers })
      return new Response(streamOf([okPayload]), { status: 200 })
    }, { zdr: () => false })
    await collect(off.stream(request()))
    assert.equal(Object.hasOwn(calls[1].headers, 'x-cmd-zdr'), false)

    const broken = adapterFor(async (url, init) => {
      calls.push({ headers: init.headers })
      return new Response(streamOf([okPayload]), { status: 200 })
    }, { zdr: () => { throw new Error('policy unavailable') } })
    const chunks = await collect(broken.stream(request()))
    assert.equal(finalChunk(chunks).reason.kind, 'stop')
    assert.equal(Object.hasOwn(calls[2].headers, 'x-cmd-zdr'), false)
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

  it('streams a pure text-delta response split across byte boundaries without reasoning or tool blocks', async () => {
    const wire = ndjson([
      { type: 'start' },
      { type: 'start-step' },
      { type: 'text-start' },
      { type: 'text-delta', text: '你' },
      { type: 'text-delta', text: '好，' },
      { type: 'text-delta', text: 'world' },
      { type: 'text-end' },
      {
        type: 'finish', finishReason: 'stop',
        totalUsage: {
          inputTokens: 12, outputTokens: 3, cacheReadTokens: 2,
          inputTokenDetails: { noCacheTokens: 10 },
        },
      },
    ]).slice(0, -1)
    let fetchCalls = 0
    const adapter = adapterFor(async () => {
      fetchCalls += 1
      return new Response(bytesStream(wire, [1, 2, 3, 5, 8, 13, 21]), { status: 200 })
    })
    const chunks = await collect(adapter.stream(request()))
    assert.equal(fetchCalls, 1)
    assert.deepEqual(chunks.map((chunk) => chunk.type), [
      'block-start', 'text-delta', 'text-delta', 'text-delta', 'block-end', 'usage', 'finish',
    ])
    assert.equal(chunks[0].blockType, 'text')
    assert.deepEqual(chunks.slice(1, 4).map((chunk) => chunk.text), ['你', '好，', 'world'])
    assert.deepEqual(chunks[4], { type: 'block-end', index: 0, block: { type: 'text', text: '你好，world' } })
    assert.deepEqual(chunks[5].usage, { inputTokens: 10, outputTokens: 3, totalTokens: 15, cacheReadTokens: 2 })
    assert.deepEqual(chunks[6].reason, { kind: 'stop' })
    assert.equal(JSON.stringify(chunks).includes('reasoning'), false)
    assert.equal(JSON.stringify(chunks).includes('tool-call'), false)

    const deltaOnly = adapterFor(async () => new Response(streamOf([
      ndjson([
        { type: 'text-delta', text: 'A' },
        { type: 'text-delta', text: 'B' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    ]), { status: 200 }))
    const deltaChunks = await collect(deltaOnly.stream(request()))
    assert.deepEqual(deltaChunks.map((chunk) => chunk.type), [
      'block-start', 'text-delta', 'text-delta', 'block-end', 'finish',
    ])
    assert.equal(deltaChunks[3].block.text, 'AB')
    assert.equal(deltaChunks.some((chunk) => chunk.type === 'usage'), false, 'missing usage stays absent')
    assert.deepEqual(finalChunk(deltaChunks).reason, { kind: 'stop' })
  })

  it('fails closed on empty content or missing tool calls and never auto-continues pause_turn', async () => {
    const cases = [
      [[{ type: 'text-start' }, { type: 'text-end' }, { type: 'finish', finishReason: 'stop' }], 'EMPTY_RESPONSE'],
      [[{ type: 'finish', finishReason: 'length' }], 'EMPTY_RESPONSE'],
      [[
        { type: 'tool-input-start', toolCallId: 'tu_1', toolName: 'ping' },
        { type: 'tool-input-delta', toolCallId: 'tu_1', delta: '{' },
        { type: 'tool-input-end', toolCallId: 'tu_1' },
        { type: 'finish', finishReason: 'tool_calls' },
      ], 'MALFORMED_RESPONSE'],
    ]
    for (const [events, expectedCode] of cases) {
      let fetchCalls = 0
      const adapter = adapterFor(async () => {
        fetchCalls += 1
        return new Response(streamOf([ndjson(events)]), { status: 200 })
      })
      const chunks = await collect(adapter.stream(request()))
      assert.equal(fetchCalls, 1)
      assert.equal(finalChunk(chunks).type, 'finish')
      assert.equal(finalChunk(chunks).reason.kind, 'error', expectedCode)
      assert.equal(finalChunk(chunks).reason.failure.code, expectedCode)
      assert.equal(JSON.stringify(chunks).includes(SECRET), false)
    }

    let pauseFetchCalls = 0
    const paused = adapterFor(async () => {
      pauseFetchCalls += 1
      return new Response(streamOf([ndjson([
        { type: 'text-delta', text: 'partial' },
        { type: 'finish', finishReason: 'pause_turn' },
      ])]), { status: 200 })
    })
    const pauseChunks = await collect(paused.stream(request()))
    assert.equal(pauseFetchCalls, 1, 'pause_turn must not trigger an automatic continuation request')
    assert.equal(pauseChunks.some((chunk) => chunk.type === 'block-end'
      && chunk.block.type === 'text' && chunk.block.text === 'partial'), true)
    assert.equal(finalChunk(pauseChunks).reason.kind, 'error')
    assert.equal(finalChunk(pauseChunks).reason.failure.code, 'GO_COMPAT_INCOMPLETE_TURN')
  })

  it('handles missing and incomplete usage without emitting duplicate or invented figures', async () => {
    const scenario = async (events) => {
      const adapter = adapterFor(async () => new Response(streamOf([ndjson(events)]), { status: 200 }))
      return await collect(adapter.stream(request()))
    }

    const fromStep = await scenario([
      { type: 'text-delta', text: 'ok' },
      { type: 'finish-step', usage: { inputTokens: 10, outputTokens: 2, cacheWriteTokens: 3 } },
      { type: 'finish', finishReason: 'stop' },
    ])
    assert.deepEqual(fromStep.filter((chunk) => chunk.type === 'usage').map((chunk) => chunk.usage), [
      { inputTokens: 10, outputTokens: 2, cacheWriteTokens: 3, totalTokens: 15 },
    ])
    assert.deepEqual(finalChunk(fromStep).reason, { kind: 'stop' })

    const partial = await scenario([
      { type: 'text-delta', text: 'ok' },
      { type: 'finish-step', usage: { inputTokens: 10, outputTokens: 2 } },
      { type: 'finish', finishReason: 'stop', totalUsage: { outputTokens: 4 } },
    ])
    assert.deepEqual(partial.filter((chunk) => chunk.type === 'usage').map((chunk) => chunk.usage), [
      { inputTokens: 0, outputTokens: 4, totalTokens: 4 },
    ])

    const emptyTotalFallsBack = await scenario([
      { type: 'text-delta', text: 'ok' },
      { type: 'finish-step', usage: { inputTokens: 7, outputTokens: 1 } },
      { type: 'finish', finishReason: 'stop', totalUsage: {} },
    ])
    assert.deepEqual(emptyTotalFallsBack.filter((chunk) => chunk.type === 'usage').map((chunk) => chunk.usage), [
      { inputTokens: 7, outputTokens: 1, totalTokens: 8 },
    ])
    assert.equal(emptyTotalFallsBack.filter((chunk) => chunk.type === 'usage').length, 1)

    const none = await scenario([
      { type: 'text-delta', text: 'ok' },
      { type: 'finish', finishReason: 'stop' },
    ])
    assert.equal(none.some((chunk) => chunk.type === 'usage'), false)
    assert.deepEqual(finalChunk(none).reason, { kind: 'stop' })
  })

  it('streams a long multi-chunk text output and closes it on max-tokens without truncation', async () => {
    const pieces = Array.from({ length: 1500 }, (_, index) => `片段${index % 10}:${'x'.repeat(16)}`)
    const events = [
      { type: 'text-start' },
      ...pieces.map((text) => ({ type: 'text-delta', text })),
      { type: 'text-end' },
      { type: 'finish', finishReason: 'length', totalUsage: { inputTokens: 100, outputTokens: 1500 } },
    ]
    const expected = pieces.join('')
    let fetchCalls = 0
    const adapter = adapterFor(async () => {
      fetchCalls += 1
      return new Response(bytesStream(ndjson(events), [7, 19, 113, 409]), { status: 200 })
    })
    const chunks = await collect(adapter.stream(request()))
    assert.equal(fetchCalls, 1)
    const textDeltas = chunks.filter((chunk) => chunk.type === 'text-delta')
    assert.equal(textDeltas.length, pieces.length)
    assert.equal(textDeltas.map((chunk) => chunk.text).join(''), expected)
    const blockEnd = chunks.find((chunk) => chunk.type === 'block-end' && chunk.block.type === 'text')
    assert.equal(blockEnd.block.text.length, expected.length)
    assert.equal(blockEnd.block.text, expected)
    assert.deepEqual(finalChunk(chunks).reason, { kind: 'max-tokens' })
    assert.equal(chunks.at(-1), finalChunk(chunks), 'nothing follows finish')
  })

  it('emits tool calls once from complete tool-call events and rejects invalid arguments', async () => {
    const wire = ndjson([
      { type: 'text-delta', text: 'pre' },
      { type: 'tool-input-start', toolCallId: 'call-9', toolName: 'read_file' },
      { type: 'tool-input-delta', toolCallId: 'call-9', delta: '{"path":' },
      { type: 'tool-input-delta', toolCallId: 'call-9', delta: '"a.txt"}' },
      { type: 'tool-input-end', toolCallId: 'call-9' },
      { type: 'tool-call', toolCallId: 'call-9', toolName: 'read_file', input: { path: 'a.txt' } },
      { type: 'finish', finishReason: 'tool_calls' },
    ])
    const adapter = adapterFor(async () => new Response(streamOf([wire]), { status: 200 }))
    const chunks = await collect(adapter.stream(request()))
    assert.deepEqual(chunks.map((chunk) => chunk.type), [
      'block-start', 'text-delta', 'block-end',
      'block-start', 'tool-call-delta', 'block-end', 'finish',
    ])
    assert.equal(chunks[2].block.type, 'text')
    assert.equal(chunks[3].blockType, 'tool-call')
    assert.equal(chunks.filter((chunk) => chunk.type === 'tool-call-delta').length, 1)
    assert.equal(chunks[4].name, 'read_file')
    assert.equal(chunks[4].id, 'call-9')
    assert.equal(chunks[4].argumentsDelta, '{"path":"a.txt"}')
    assert.deepEqual(chunks[5].block, {
      type: 'tool-call', id: 'call-9', name: 'read_file', arguments: '{"path":"a.txt"}',
    })
    assert.deepEqual(finalChunk(chunks).reason, { kind: 'tool-calls' })

    const stringInput = adapterFor(async () => new Response(streamOf([ndjson([
      { type: 'tool-call', toolCallId: 'call-10', toolName: 'bash', input: '{"command":"ls"}' },
      { type: 'finish', finishReason: 'tool_calls' },
    ])]), { status: 200 }))
    const stringChunks = await collect(stringInput.stream(request()))
    assert.equal(stringChunks[1].argumentsDelta, '{"command":"ls"}')
    assert.deepEqual(stringChunks[2].block, {
      type: 'tool-call', id: 'call-10', name: 'bash', arguments: '{"command":"ls"}',
    })

    for (const input of ['{bad', '[1,2]', 42]) {
      let fetchCalls = 0
      const invalid = adapterFor(async () => {
        fetchCalls += 1
        return new Response(streamOf([ndjson([
          { type: 'text-delta', text: 'before' },
          { type: 'tool-call', toolName: 'bash', input },
          { type: 'finish', finishReason: 'tool_calls' },
        ])]), { status: 200 })
      })
      const bad = await collect(invalid.stream(request()))
      assert.equal(fetchCalls, 1)
      assert.equal(bad.some((chunk) => chunk.type === 'tool-call-delta'), false)
      assert.equal(bad.some((chunk) => chunk.type === 'block-end' && chunk.block.type === 'text'), true)
      assert.equal(finalChunk(bad).reason.kind, 'error')
      assert.equal(finalChunk(bad).reason.failure.code, 'INVALID_TOOL_ARGUMENTS')
      assert.equal(JSON.stringify(bad).includes('before'), true)
    }

    const missingName = adapterFor(async () => new Response(streamOf([ndjson([
      { type: 'tool-call', input: {} },
      { type: 'finish', finishReason: 'tool_calls' },
    ])]), { status: 200 }))
    const malformed = await collect(missingName.stream(request()))
    assert.equal(finalChunk(malformed).reason.failure.code, 'MALFORMED_RESPONSE')
  })

  it('classifies 401/403/429/quota failures and redacts echoed credentials from every failure surface', async () => {
    const cases = [
      [401, `{"error":"unauthorized","echo":"${SECRET}","authorization":"Bearer ${SECRET}"}`, 'AUTH'],
      [402, '{"code":"insufficient_quota","message":"credit balance exhausted"}', 'QUOTA'],
      [403, '{"error":"upgrade_required","message":"Go plan is only usable in Command Code harness"}', 'CLIENT_UPGRADE_REQUIRED'],
      [403, '{"code":"quota_exceeded","message":"quota exhausted"}', 'QUOTA'],
      [403, `{"error":"forbidden","echo":"${SECRET}"}`, 'AUTH'],
      [429, `{"error":"rate_limited","echo":"${SECRET}"}`, 'RATE_LIMIT'],
      [429, '{"error":"insufficient_quota","message":"out of credits"}', 'QUOTA'],
      [500, `{"error":"server","echo":"${SECRET}"}`, 'SERVER'],
    ]
    for (const [status, body, expectedCode] of cases) {
      let fetchCalls = 0
      const adapter = adapterFor(async () => {
        fetchCalls += 1
        return new Response(body, { status, headers: { 'content-type': 'application/json' } })
      })
      const chunks = await collect(adapter.stream(request()))
      assert.equal(fetchCalls, 1, String(status))
      assert.equal(chunks.length, 1, String(status))
      const failure = finalChunk(chunks).reason.failure
      assert.equal(finalChunk(chunks).reason.kind, 'error', String(status))
      assert.equal(failure.status, status, String(status))
      assert.equal(failure.code, expectedCode, `${status} ${body}`)
      const serialized = JSON.stringify(chunks)
      assert.equal(serialized.includes(SECRET), false, `echoed key must be redacted (${status})`)
      assert.equal(serialized.includes(`Bearer ${SECRET}`), false, `echoed authorization must be redacted (${status})`)
      if (body.includes(SECRET)) assert.equal(failure.message.includes('[redacted]'), true, String(status))
      if (status === 403 && body.includes('upgrade_required')) assert.equal(failure.message, body, 'non-sensitive body preserved')
      if (status === 402) assert.equal(failure.message, body, 'non-sensitive body preserved')
    }

    const thrown = adapterFor(async () => {
      throw new Error(`network failed for ${SECRET} with Authorization: Bearer ${SECRET}`)
    })
    const thrownChunks = await collect(thrown.stream(request()))
    assert.equal(finalChunk(thrownChunks).reason.failure.code, 'TRANSPORT')
    assert.equal(JSON.stringify(thrownChunks).includes(SECRET), false)
    assert.equal(JSON.stringify(thrownChunks).includes('network failed'), true)
    assert.equal(finalChunk(thrownChunks).reason.failure.message.includes('[redacted]'), true)

    const streamError = adapterFor(async () => new Response(streamOf([ndjson([
      { type: 'error', error: { message: `echo ${SECRET}`, body: `Authorization: Bearer ${SECRET}`, code: 'insufficient_quota' } },
    ])]), { status: 200 }))
    const streamErrorChunks = await collect(streamError.stream(request()))
    assert.equal(finalChunk(streamErrorChunks).reason.failure.code, 'QUOTA')
    assert.equal(JSON.stringify(streamErrorChunks).includes(SECRET), false)
    assert.equal(finalChunk(streamErrorChunks).reason.failure.message.includes('[redacted]'), true)
  })

  it('times out a stalled fetch with TIMEOUT, aborts its signal, clears the timer and never retries', async () => {
    const timer = fakeTimer()
    let started
    const startedPromise = new Promise((resolve) => { started = resolve })
    let fetchSignal
    let fetchCalls = 0
    const adapter = adapterFor(async (_url, init) => {
      fetchCalls += 1
      fetchSignal = init.signal
      started()
      return new Promise(() => {})
    }, { timer, timeoutMs: 50 })
    const pending = collect(adapter.stream(request()))
    await startedPromise
    assert.equal(fetchCalls, 1)
    assert.equal(timer.pending, 1)
    assert.equal(timer.scheduled[0].ms, 50)
    timer.fireDue()
    const chunks = await bounded(pending, 1500, 'stalled fetch timeout')
    assert.equal(fetchCalls, 1, 'timeout must not trigger a retry')
    assert.equal(fetchSignal.aborted, true)
    assert.equal(timer.pending, 0)
    assert.deepEqual(timer.cleared, [timer.scheduled[0].id])
    assert.equal(finalChunk(chunks).reason.kind, 'error')
    assert.equal(finalChunk(chunks).reason.failure.code, 'TIMEOUT')
    assert.match(finalChunk(chunks).reason.failure.message, /50 ms/)
    assert.equal(JSON.stringify(chunks).includes(SECRET), false)
  })

  it('times out or aborts a stalled stream read, closes the partial block and cancels/releases the reader', async () => {
    for (const mode of ['timeout', 'caller-abort']) {
      const timer = fakeTimer()
      const stalled = controlledBody(['{"type":"text-delta","text":"partial"}\n'])
      let fetchCalls = 0
      const adapter = adapterFor(async () => {
        fetchCalls += 1
        return { ok: true, status: 200, body: stalled.body }
      }, { timer, timeoutMs: mode === 'timeout' ? 25 : 0 })
      const controller = new AbortController()
      const pending = collect(adapter.stream(request({ signal: controller.signal })))
      await waitFor(() => stalled.state.reads >= 2, `${mode} stalled read`)
      if (mode === 'timeout') {
        assert.equal(timer.pending, 1)
        timer.fireDue()
      } else {
        controller.abort()
      }
      const chunks = await bounded(pending, 1500, mode)
      assert.equal(fetchCalls, 1, mode)
      assert.equal(chunks.some((chunk) => chunk.type === 'block-end'
        && chunk.block.type === 'text' && chunk.block.text === 'partial'), true, mode)
      if (mode === 'timeout') {
        assert.equal(finalChunk(chunks).reason.kind, 'error', mode)
        assert.equal(finalChunk(chunks).reason.failure.code, 'TIMEOUT', mode)
        assert.equal(timer.pending, 0, mode)
        assert.equal(timer.cleared.length, 1, mode)
      } else {
        assert.equal(finalChunk(chunks).reason.kind, 'aborted', mode)
        assert.equal(finalChunk(chunks).reason.failure.code, 'ABORTED', mode)
      }
      assert.ok(stalled.state.cancelCalls >= 1, `${mode} must cancel the reader`)
      assert.equal(stalled.state.releaseCalls, 1, `${mode} must release the reader lock`)
      assert.equal(JSON.stringify(chunks).includes(SECRET), false, mode)
    }
  })

  it('classifies a dropped connection as TRANSPORT, keeps the partial block and cleans up', async () => {
    const dropped = controlledBody(
      ['{"type":"text-delta","text":"partial"}\n'],
      { failWith: new Error(`socket closed for ${SECRET}`) },
    )
    let fetchCalls = 0
    const adapter = adapterFor(async () => {
      fetchCalls += 1
      return { ok: true, status: 200, body: dropped.body }
    })
    const chunks = await collect(adapter.stream(request()))
    assert.equal(fetchCalls, 1)
    assert.equal(chunks.some((chunk) => chunk.type === 'block-end'
      && chunk.block.type === 'text' && chunk.block.text === 'partial'), true)
    assert.equal(finalChunk(chunks).reason.kind, 'error')
    assert.equal(finalChunk(chunks).reason.failure.code, 'TRANSPORT')
    assert.equal(finalChunk(chunks).reason.failure.message.includes('[redacted]'), true)
    assert.equal(JSON.stringify(chunks).includes(SECRET), false)
    assert.ok(dropped.state.cancelCalls >= 1)
    assert.equal(dropped.state.releaseCalls, 1)
  })

  it('settles pending credential and catalog lookups when the caller aborts', async () => {
    let keyStarted
    const keyStartedPromise = new Promise((resolve) => { keyStarted = resolve })
    let fetchCalls = 0
    const keyAdapter = adapterFor(async () => {
      fetchCalls += 1
      return new Response(streamOf(['']), { status: 200 })
    }, {
      resolveApiKey: () => {
        keyStarted()
        return new Promise(() => {})
      },
    })
    const keyController = new AbortController()
    const keyPending = collect(keyAdapter.stream(request({ signal: keyController.signal })))
    await keyStartedPromise
    keyController.abort()
    const keyChunks = await bounded(keyPending, 1500, 'pending key abort')
    assert.equal(fetchCalls, 0)
    assert.equal(finalChunk(keyChunks).reason.kind, 'aborted')
    assert.equal(finalChunk(keyChunks).reason.failure.code, 'ABORTED')

    let catalogStarted
    const catalogStartedPromise = new Promise((resolve) => { catalogStarted = resolve })
    const catalogAdapter = adapterFor(async () => {
      fetchCalls += 1
      return new Response(streamOf(['']), { status: 200 })
    }, {
      models: () => {
        catalogStarted()
        return new Promise(() => {})
      },
    })
    const catalogController = new AbortController()
    const resolving = catalogAdapter.resolveModel(GO_PROVIDER_ID, MODEL, catalogController.signal)
    await catalogStartedPromise
    catalogController.abort()
    await assert.rejects(bounded(resolving, 1500, 'pending catalog abort'), (error) => error.code === 'ABORTED')
    assert.equal(fetchCalls, 0)
  })

  it('maps multi-turn assistant tool calls and tool-result messages into the /v1/generate envelope', async () => {
    const bodies = []
    const adapter = adapterFor(async (_url, init) => {
      bodies.push(JSON.parse(init.body))
      return new Response(streamOf([ndjson([
        { type: 'text-delta', text: 'done' },
        { type: 'finish', finishReason: 'stop' },
      ])]), { status: 200 })
    })
    const messages = [
      { role: 'system', content: [{ type: 'text', text: 'sys from history' }] },
      { role: 'user', content: [{ type: 'text', text: 'read a.txt' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'need tool' },
          { type: 'text', text: 'calling' },
          { type: 'tool-call', id: 'call-1', name: 'read_file', arguments: '{"path":"a.txt"}' },
        ],
      },
      { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'file contents' }] },
      { role: 'user', content: [{ type: 'text', text: 'summarize' }] },
    ]
    const snapshot = structuredClone(messages)
    const chunks = await collect(adapter.stream(request({ system: 'leading system', messages })))
    assert.deepEqual(finalChunk(chunks).reason, { kind: 'stop' })
    assert.deepEqual(messages, snapshot, 'input messages stay unmodified')
    assert.deepEqual(bodies[0].params.system, [
      { type: 'text', text: 'leading system\n' },
      { type: 'text', text: 'sys from history' },
    ])
    assert.deepEqual(bodies[0].params.messages, [
      { role: 'user', content: [{ type: 'text', text: 'read a.txt' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'need tool' },
          { type: 'text', text: 'calling' },
          { type: 'tool-call', toolCallId: 'call-1', toolName: 'read_file', input: { path: 'a.txt' } },
        ],
      },
      {
        role: 'tool',
        content: [{
          type: 'tool-result',
          toolCallId: 'call-1',
          toolName: 'read_file',
          output: { type: 'text', value: 'file contents' },
        }],
      },
      { role: 'user', content: [{ type: 'text', text: 'summarize' }] },
    ])

    const resultBlockMessages = [
      { role: 'assistant', content: [{ type: 'tool-call', id: 'call-2', name: 'ping', arguments: '{}' }] },
      {
        role: 'user',
        content: [
          { type: 'tool-result', tool_use_id: 'call-2', content: [{ type: 'text', text: 'pong' }] },
          { type: 'text', text: 'after' },
        ],
      },
    ]
    await collect(adapter.stream(request({ system: undefined, messages: resultBlockMessages })))
    assert.deepEqual(bodies[1].params.messages, [
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-2', toolName: 'ping', input: {} }] },
      {
        role: 'tool',
        content: [{
          type: 'tool-result',
          toolCallId: 'call-2',
          toolName: 'ping',
          output: { type: 'text', value: 'pong' },
        }],
      },
      { role: 'user', content: [{ type: 'text', text: 'after' }] },
    ])

    for (const abnormal of ['{bad', '[1,2]', 'null', '']) {
      let fetchCalls = 0
      let keyCalls = 0
      const invalid = adapterFor(async () => {
        fetchCalls += 1
        return new Response(streamOf(['']), { status: 200 })
      }, { resolveApiKey: async () => { keyCalls += 1; return SECRET } })
      const badMessages = [{
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'call-bad', name: 'read_file', arguments: abnormal }],
      }]
      const badChunks = await collect(invalid.stream(request({ messages: badMessages })))
      assert.equal(finalChunk(badChunks).reason.failure.code, 'INVALID_TOOL_ARGUMENTS', JSON.stringify(abnormal))
      assert.equal(fetchCalls, 0, 'malformed assistant arguments fail before fetch')
      assert.equal(keyCalls, 0, 'malformed assistant arguments fail before credential resolution')
    }
  })

  it('rejects unsupported content blocks, roles and system sections before resolving a key or fetching', async () => {
    let fetchCalls = 0
    let keyCalls = 0
    const adapter = createGoProviderAdapter({
      fetch: async () => { fetchCalls += 1; return new Response(streamOf(['']), { status: 200 }) },
      resolveApiKey: async () => { keyCalls += 1; return SECRET },
      account: GO_ACCOUNT, guard: enabledGuard(), models: models(), now: () => NOW, timeoutMs: 0,
    })
    const cases = [
      { messages: [{ role: 'user', content: [{ type: 'file', data: 'SECRET_FILE_BLOCK' }] }] },
      { messages: [{ role: 'user', content: [{ type: 'audio', data: 'SECRET_AUDIO_BLOCK' }] }] },
      { messages: [{ role: 'tool', toolCallId: 'call-1', content: [{ type: 'file', data: 'SECRET_TOOL_FILE' }] }] },
      {
        messages: [{
          role: 'user',
          content: [{ type: 'tool-result', tool_use_id: 'call-1', content: [{ type: 'file', data: 'SECRET_RESULT_FILE' }] }],
        }],
      },
      { messages: [{ role: 'developer', content: [{ type: 'tool-addition', toolName: 'x' }] }] },
      { messages: undefined, system: [{ type: 'image', source: { media_type: 'image/png', data: 'SECRET_SYSTEM_IMAGE' } }] },
      {
        messages: [{
          role: 'system',
          content: [{ type: 'image', source: { media_type: 'image/png', data: 'SECRET_SYSTEM_MESSAGE_IMAGE' } }],
        }],
      },
      {
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ok' }] }],
        system: [{ type: 'text', text: 'ok' }, { type: 'file', data: 'SECRET_SYSTEM_SECTION' }],
      },
    ]
    for (const override of cases) {
      const chunks = await collect(adapter.stream(request(override)))
      assert.equal(chunks.length, 1, JSON.stringify(override).slice(0, 80))
      assert.equal(chunks[0].type, 'finish')
      assert.equal(chunks[0].reason.kind, 'error')
      assert.equal(chunks[0].reason.failure.code, 'UNSUPPORTED_CONTENT')
      const serialized = JSON.stringify(chunks)
      for (const secret of ['SECRET_FILE_BLOCK', 'SECRET_AUDIO_BLOCK', 'SECRET_TOOL_FILE', 'SECRET_RESULT_FILE',
        'SECRET_SYSTEM_IMAGE', 'SECRET_SYSTEM_MESSAGE_IMAGE', 'SECRET_SYSTEM_SECTION']) {
        assert.equal(serialized.includes(secret), false)
      }
      assert.equal(serialized.includes(SECRET), false)
    }
    assert.equal(fetchCalls, 0, 'unsupported content never triggers a Go request')
    assert.equal(keyCalls, 0, 'unsupported content is refused before resolving the credential')
  })
})
