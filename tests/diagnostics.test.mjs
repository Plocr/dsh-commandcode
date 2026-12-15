import assert from 'node:assert/strict'
import { it } from 'node:test'
import { diagnoseModel } from '../lib/diagnostics.js'

const target = { route: 'openai', model: 'fixture', key: 'provider-id', apiKey: 'fake-secret', baseURL: 'http://localhost:1/v1', timeoutMs: 100 }

it('finishes at a complete SSE terminal frame even if the server keeps the socket open', async () => {
  let cancelled = false
  const result = await diagnoseModel({ ...target, mode: 'stream', fetch: async (url, request) => {
    assert.equal(request.headers.authorization, 'Bearer fake-secret')
    assert.equal(JSON.parse(request.body).stream, true)
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: [DONE]\n\n'))
    }, cancel() { cancelled = true } }), { status: 200 })
  } })
  assert.equal(result.ok, true)
  assert.equal(result.requests, 1)
  assert.equal(cancelled, true)
})

it('rejects truncated and invalid event streams', async () => {
  for (const text of ['data: {"choices":[{"delta":{"content":"pong"}}]}\n\n', 'data: invalid\n\ndata: [DONE]\n\n']) {
    const result = await diagnoseModel({ ...target, mode: 'stream', fetch: async () => new Response(text) })
    assert.equal(result.ok, false)
  }
})

it('finishes on an OpenAI finish_reason even when no DONE frame or connection close follows', async () => {
  let cancelled = false
  const result = await diagnoseModel({ ...target, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'))
    },
    cancel() { cancelled = true },
  })) })
  assert.equal(result.ok, true)
  assert.equal(cancelled, true)
})

it('validates tool calls for all three protocols without executing any tool', async () => {
  const payloads = {
    openai: { choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{}' } }] } }] },
    responses: { output: [{ type: 'function_call', name: 'diagnostic_ping', arguments: '{}' }] },
    anthropic: { content: [{ type: 'tool_use', name: 'diagnostic_ping', input: {} }] },
  }
  for (const [route, payload] of Object.entries(payloads)) {
    let requests = 0
    const result = await diagnoseModel({ ...target, route, mode: 'tools', fetch: async (url, request) => {
      requests++
      assert.equal(JSON.parse(request.body).tools.length, 1)
      return Response.json(payload)
    } })
    assert.equal(result.ok, true, route)
    assert.equal(requests, 1)
  }
})

it('reports the usage the gateway actually returned, and leaves missing usage absent', async () => {
  const withUsage = await diagnoseModel({ ...target, mode: 'tools', fetch: async () => Response.json({
    choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{}' } }] } }],
    usage: { prompt_tokens: 123, completion_tokens: 7, total_tokens: 130 },
  }) })
  assert.equal(withUsage.requests, 1)
  assert.deepEqual(withUsage.usage, { inputTokens: 123, outputTokens: 7, totalTokens: 130 })

  const withoutUsage = await diagnoseModel({ ...target, mode: 'tools', fetch: async () => Response.json({
    choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{}' } }] } }],
  }) })
  assert.equal(Object.hasOwn(withoutUsage, 'usage'), false)
})

it('keeps a trailing OpenAI usage frame after finish_reason', async () => {
  const text = [
    'data: {"choices":[{"delta":{"content":"pong"}}]}',
    '',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
    '',
    'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":2,"total_tokens":22}}',
    '',
    'data: [DONE]',
    '',
  ].join('\n')
  let requestBody
  const result = await diagnoseModel({ ...target, mode: 'stream', fetch: async (_url, request) => {
    requestBody = JSON.parse(request.body)
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
    } }), { status: 200 })
  } })
  assert.equal(result.ok, true)
  assert.equal(result.terminal, true)
  assert.deepEqual(result.usage, { inputTokens: 20, outputTokens: 2, totalTokens: 22 })
  assert.deepEqual(requestBody.stream_options, { include_usage: true })
})

it('merges Anthropic message_start input with message_delta output usage', async () => {
  const text = [
    'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":0}}}',
    '',
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"pong"}}',
    '',
    'data: {"type":"message_delta","usage":{"output_tokens":5}}',
    '',
    'data: {"type":"message_stop"}',
    '',
  ].join('\n')
  const result = await diagnoseModel({ ...target, route: 'anthropic', mode: 'stream', fetch: async () => (
    new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
    } }), { status: 200 })
  ) })
  assert.equal(result.ok, true)
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 5, totalTokens: 15 })
})

it('counts only requests it actually dispatched', async () => {
  let calls = 0
  const malformed = await diagnoseModel({
    ...target, mode: 'connection', route: 'not-a-route',
    fetch: async () => { calls++; return Response.json({}) },
  })
  assert.equal(malformed.skipped, 'malformed')
  assert.equal(malformed.requests, 0)
  assert.equal(calls, 0)

  const controller = new AbortController()
  controller.abort()
  const cancelled = await diagnoseModel({
    ...target, mode: 'stream', signal: controller.signal,
    fetch: async () => { calls++; return Response.json({}) },
  })
  assert.equal(cancelled.code, 'cancelled')
  assert.equal(cancelled.requests, 0)
  assert.equal(calls, 0)
})

it('reports usage read from a connection probe', async () => {
  const result = await diagnoseModel({ ...target, mode: 'connection', fetch: async () => Response.json({
    ok: true, usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
  }) })
  assert.equal(result.ok, true)
  assert.equal(result.requests, 1)
  assert.deepEqual(result.usage, { inputTokens: 4, outputTokens: 1, totalTokens: 5 })
})

it('redacts credentials in connection and generation errors', async () => {
  for (const mode of ['connection', 'stream', 'tools']) {
    const result = await diagnoseModel({ ...target, mode, headers: { 'x-private-token': 'private-value' },
      fetch: async () => new Response('fake-secret private-value', { status: 401 }) })
    assert.equal(result.ok, false)
    assert.equal(result.detail.includes('fake-secret'), false)
    assert.equal(result.detail.includes('private-value'), false)
  }
})

it('cancels a pending stream and distinguishes deadline expiry', async () => {
  const pending = async () => new Response(new ReadableStream({ start() {} }))
  const controller = new AbortController()
  const operation = diagnoseModel({ ...target, mode: 'stream', signal: controller.signal, fetch: pending })
  controller.abort()
  assert.equal((await operation).code, 'cancelled')
  assert.equal((await diagnoseModel({ ...target, mode: 'stream', timeoutMs: 5, fetch: pending })).code, 'timeout')
})
