import assert from 'node:assert/strict'
import { it } from 'node:test'
import { classifyDiagnostic, diagnoseModel, isQuotaCode, isQuotaWording } from '../lib/diagnostics.js'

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
  const truncated = await diagnoseModel({ ...target, mode: 'stream',
    fetch: async () => new Response('data: {"choices":[{"delta":{"content":"pong"}}]}\n\n') })
  assert.equal(truncated.ok, false)
  assert.equal(truncated.classification, 'stream-failed')
  const corrupt = await diagnoseModel({ ...target, mode: 'stream',
    fetch: async () => new Response('data: invalid\n\ndata: [DONE]\n\n') })
  assert.equal(corrupt.ok, false)
  assert.equal(corrupt.code, 'stream-corrupt')
  assert.equal(corrupt.classification, 'stream-corrupt')
  assert.equal(classifyDiagnostic({ code: 'stream-corrupt' }), 'stream-corrupt')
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

it('redacts URL-encoded secrets, cookies, token shapes and query credentials from diagnostic responses and exceptions', async () => {
  const secret = 'custom secret/with+symbols'
  const encoded = encodeURIComponent(secret)
  const echoed = [
    `echo ${secret} and ${encoded}`,
    'Bearer bearer-token-123456',
    'sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'https://user:pass@example.test/v1?access_token=query-secret&api_key=other-secret',
    'private-value cookie-secret',
  ].join(' ')
  const headers = { Cookie: 'session=cookie-secret', 'x-private-token': 'private-value' }
  for (const mode of ['connection', 'tools']) {
    const result = await diagnoseModel({ ...target, apiKey: secret, mode, headers,
      fetch: async () => new Response(echoed, { status: 401 }) })
    const serialized = JSON.stringify(result)
    for (const leaked of [secret, encoded, 'bearer-token-123456', 'sk-live-ABCDEFGH', 'ghp_abcdefghijk',
      'query-secret', 'other-secret', 'user:pass', 'private-value', 'cookie-secret']) {
      assert.equal(serialized.includes(leaked), false, `${mode}: ${leaked}`)
    }
    assert.match(result.detail, /\[redacted\]/)
  }
  const failed = await diagnoseModel({ ...target, apiKey: secret, mode: 'stream', headers,
    fetch: async () => { throw new Error(echoed) } })
  assert.equal(JSON.stringify(failed).includes(secret), false)
  assert.equal(JSON.stringify(failed).includes('cookie-secret'), false)
  assert.equal(JSON.stringify(failed).includes('bearer-token-123456'), false)
  assert.match(failed.detail, /\[redacted\]/)
})

it('cancels a pending stream and distinguishes deadline expiry', async () => {
  const pending = async () => new Response(new ReadableStream({ start() {} }))
  const controller = new AbortController()
  const operation = diagnoseModel({ ...target, mode: 'stream', signal: controller.signal, fetch: pending })
  controller.abort()
  assert.equal((await operation).code, 'cancelled')
  assert.equal((await diagnoseModel({ ...target, mode: 'stream', timeoutMs: 5, fetch: pending })).code, 'timeout')
})

it('keeps an OpenAI trailing usage frame that arrives split across chunks', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":20,"comp',
    'letion_tokens":2,"total_tokens":22}}\n\ndata: [DONE]\n\n',
  ]
  let cancelled = false
  const result = await diagnoseModel({ ...target, timeoutMs: 2000, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)) },
    cancel() { cancelled = true },
  }), { status: 200 }) })
  assert.equal(result.ok, true)
  assert.equal(result.terminal, true)
  assert.equal(result.route, 'openai')
  assert.equal(result.events, 3)
  assert.deepEqual(result.usage, { inputTokens: 20, outputTokens: 2, totalTokens: 22 })
  assert.equal(cancelled, true)
})

it('does not lose the trailing usage frame to heartbeat comments after finish_reason', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    ': keepalive\n\n',
    ': still here\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":30,"completion_tokens":3,"total_tokens":33}}\n\n',
  ]
  let cancelled = false
  const result = await diagnoseModel({ ...target, timeoutMs: 2000, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)) },
    cancel() { cancelled = true },
  }), { status: 200 }) })
  assert.equal(result.ok, true)
  assert.equal(result.terminal, true)
  assert.deepEqual(result.usage, { inputTokens: 30, outputTokens: 3, totalTokens: 33 })
  assert.equal(cancelled, true)
})

it('accepts a normal finish_reason end without a usage chunk, leaving usage absent', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
  ]
  const result = await diagnoseModel({ ...target, timeoutMs: 2000, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  }), { status: 200 }) })
  assert.equal(result.ok, true)
  assert.equal(result.terminal, true)
  assert.equal(result.events, 2)
  assert.equal(Object.hasOwn(result, 'usage'), false)
})

it('ends an open finish_reason stream after the short grace window when no usage follows', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
  ]
  let cancelled = false
  const started = Date.now()
  const result = await diagnoseModel({ ...target, timeoutMs: 5000, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)) },
    cancel() { cancelled = true },
  }), { status: 200 }) })
  assert.equal(result.ok, true)
  assert.equal(result.terminal, true)
  assert.equal(Object.hasOwn(result, 'usage'), false)
  assert.equal(cancelled, true)
  assert.ok(Date.now() - started < 2000, 'the 250ms grace ends promptly instead of waiting for the caller deadline')
})

it('keeps usage and events measured before a timeout', async () => {
  const text = 'data: {"choices":[{"delta":{"content":"pong"}}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}\n\n'
  const result = await diagnoseModel({ ...target, timeoutMs: 40, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(text)) },
  }), { status: 200 }) })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'timeout')
  assert.equal(result.route, 'openai')
  assert.equal(result.events, 1)
  assert.equal(result.terminal, false)
  assert.deepEqual(result.usage, { inputTokens: 5, outputTokens: 1, totalTokens: 6 })
})

it('keeps usage or terminal state already measured when the caller cancels', async () => {
  const scenarios = [
    {
      name: 'usage',
      text: 'data: {"choices":[{"delta":{"content":"pong"}}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}\n\n',
      events: 1,
      terminal: false,
      usage: { inputTokens: 5, outputTokens: 1, totalTokens: 6 },
    },
    {
      name: 'terminal',
      text: 'data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      events: 2,
      terminal: true,
    },
  ]
  for (const scenario of scenarios) {
    const controller = new AbortController()
    let pulls = 0
    let reachedIdle
    const idle = new Promise((resolve) => { reachedIdle = resolve })
    const pending = diagnoseModel({ ...target, timeoutMs: 5000, mode: 'stream', signal: controller.signal, fetch: async () => new Response(new ReadableStream({
      pull(stream) {
        pulls += 1
        if (pulls === 1) stream.enqueue(new TextEncoder().encode(scenario.text))
        else reachedIdle()
      },
    }), { status: 200 }) })
    await idle
    // Let the already-delivered chunk be decoded and folded into the partial state.
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    const result = await pending
    assert.equal(result.ok, false, scenario.name)
    assert.equal(result.code, 'cancelled', scenario.name)
    assert.equal(result.route, 'openai', scenario.name)
    assert.equal(result.events, scenario.events, scenario.name)
    assert.equal(result.terminal, scenario.terminal, scenario.name)
    if (scenario.usage === undefined) assert.equal(Object.hasOwn(result, 'usage'), false, scenario.name)
    else assert.deepEqual(result.usage, scenario.usage, scenario.name)
  }
})

it('keeps the route on tool and error diagnosis results', async () => {
  const tools = await diagnoseModel({ ...target, route: 'anthropic', mode: 'tools', fetch: async () => Response.json({
    content: [{ type: 'tool_use', name: 'diagnostic_ping', input: {} }],
  }) })
  assert.equal(tools.ok, true)
  assert.equal(tools.route, 'anthropic')
  assert.equal(tools.model, 'fixture')
  const failed = await diagnoseModel({ ...target, route: 'responses', mode: 'tools', fetch: async () => new Response('{"error":"nope"}', { status: 401 }) })
  assert.equal(failed.ok, false)
  assert.equal(failed.status, 401)
  assert.equal(failed.route, 'responses')
  const connection = await diagnoseModel({ ...target, route: 'openai', mode: 'connection', fetch: async () => Response.json({ ok: true }) })
  assert.equal(connection.route, 'openai')
})

it('scans a large chunked stream incrementally instead of reparsing the whole body per chunk', async () => {
  const frame = 'data: {"choices":[{"delta":{"content":"x"}}]}\n\n'
  const usageFrame = 'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n'
  const count = Math.floor((1000 * 1024) / Buffer.byteLength(frame))
  const body = frame.repeat(count) + usageFrame + 'data: [DONE]\n\n'
  const bytes = new TextEncoder().encode(body)
  assert.ok(bytes.byteLength <= 1024 * 1024, 'the fixture stays under the diagnostic limit')
  const chunkSize = 64
  let cancelled = false
  const started = performance.now()
  const result = await diagnoseModel({ ...target, timeoutMs: 20_000, mode: 'stream', fetch: async () => new Response(new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.byteLength; at += chunkSize) controller.enqueue(bytes.subarray(at, at + chunkSize))
    },
    cancel() { cancelled = true },
  }), { status: 200 }) })
  const elapsed = performance.now() - started
  assert.equal(result.ok, true)
  assert.equal(result.terminal, true)
  assert.equal(result.events, count + 1)
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 2, totalTokens: 12 })
  assert.equal(cancelled, true)
  assert.ok(elapsed < 3000, `1 MiB stream parsed incrementally (took ${Math.round(elapsed)}ms)`)
})

it('sends the selected reasoning effort in each protocol probe and reports it on the result', async () => {
  const bodies = []
  const okBody = {
    openai: { choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{}' } }] } }] },
    responses: { output: [{ type: 'function_call', name: 'diagnostic_ping', arguments: '{}' }] },
    anthropic: { content: [{ type: 'tool_use', name: 'diagnostic_ping', input: {} }] },
  }
  const effortCases = [
    ['openai', 'medium', 'medium', (body) => assert.equal(body.reasoning_effort, 'medium')],
    ['responses', 'high', 'high', (body) => assert.deepEqual(body.reasoning, { effort: 'high' })],
    ['anthropic', 'low', 'low', (body) => {
      assert.deepEqual(body.thinking, { type: 'adaptive', display: 'summarized' })
      assert.deepEqual(body.output_config, { effort: 'low' })
    }],
  ]
  for (const [route, effort, effortWire, verify] of effortCases) {
    const result = await diagnoseModel({
      ...target, route, mode: 'tools', effort, effortWire, adaptiveThinking: route === 'anthropic',
      fetch: async (_url, request) => {
        const body = JSON.parse(request.body)
        bodies.push({ route, body })
        verify(body)
        assert.equal(body.max_tokens ?? body.max_output_tokens, 1024)
        return Response.json(okBody[route])
      },
    })
    assert.equal(result.ok, true, route)
    assert.equal(result.effort, effort)
    assert.equal(result.effortWire, effortWire)
    assert.equal(result.classification, 'accepted')
  }
  assert.deepEqual(bodies.map((entry) => entry.route), ['openai', 'responses', 'anthropic'])
})

it('maps an explicit off effort to each protocol disable form and leaves Chat effort absent', async () => {
  const seen = {}
  for (const route of ['openai', 'responses', 'anthropic']) {
    const result = await diagnoseModel({
      ...target, route, mode: 'tools', effort: 'off', effortWire: null, adaptiveThinking: route === 'anthropic',
      fetch: async (_url, request) => {
        const body = JSON.parse(request.body)
        seen[route] = body
        const payload = route === 'responses' ? { output: [{ type: 'function_call', name: 'diagnostic_ping', arguments: '{}' }] }
          : route === 'anthropic' ? { content: [{ type: 'tool_use', name: 'diagnostic_ping', input: {} }] }
            : { choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{}' } }] } }] }
        return Response.json(payload)
      },
    })
    assert.equal(result.ok, true, route)
    assert.equal(result.effort, 'off')
  }
  assert.equal('reasoning_effort' in seen.openai, false)
  assert.deepEqual(seen.responses.reasoning, { effort: 'none' })
  assert.deepEqual(seen.anthropic.thinking, { type: 'disabled' })
})

it('classifies effort and credential rejections without treating them as an accepted level', async () => {
  assert.equal(classifyDiagnostic({ ok: true }), 'accepted')
  assert.equal(classifyDiagnostic({ status: 400, text: '{"error":"unsupported parameter reasoning_effort"}' }), 'effort-rejected')
  assert.equal(classifyDiagnostic({ status: 422, text: '{"message":"invalid_value: effort max"}' }), 'effort-rejected')
  assert.equal(classifyDiagnostic({ status: 401, text: 'invalid api key' }), 'credential-invalid')
  assert.equal(classifyDiagnostic({ status: 429, text: 'slow down' }), 'rate-limited')
  assert.equal(classifyDiagnostic({ status: 400, text: 'model not found' }), 'model-unavailable')
  assert.equal(classifyDiagnostic({ code: 'timeout' }), 'timeout')
  const rejected = await diagnoseModel({
    ...target, mode: 'tools', effort: 'high', effortWire: 'high',
    fetch: async () => new Response('{"error":"unsupported parameter reasoning_effort"}', { status: 400 }),
  })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.classification, 'effort-rejected')
  assert.equal(rejected.effort, 'high')
})

it('classifies quota exhaustion distinctly from ordinary rate limits and permission failures', async () => {
  assert.equal(classifyDiagnostic({ status: 429, text: 'slow down' }), 'rate-limited')
  assert.equal(classifyDiagnostic({ status: 429, text: '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}' }),
    'quota-exhausted')
  assert.equal(classifyDiagnostic({ status: 429, detail: 'quota exceeded; check billing details' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ status: 403, text: 'forbidden' }), 'permission-denied')
  assert.equal(classifyDiagnostic({ status: 403, text: 'insufficient credits for this request' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ status: 402, text: 'payment required' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ status: 401, text: 'invalid key; quota endpoint unavailable' }), 'credential-invalid')
  assert.equal(classifyDiagnostic({ code: 'ACCOUNT_QUOTA' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ code: 'QUOTA' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ code: 'insufficient_quota' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ code: 'billing_hard_limit_reached' }), 'quota-exhausted')
  assert.equal(classifyDiagnostic({ status: 429, code: 'RATE_LIMIT', text: 'slow down' }), 'rate-limited')
  assert.equal(isQuotaCode('insufficient_quota'), true)
  assert.equal(isQuotaCode('ACCOUNT_QUOTA'), true)
  assert.equal(isQuotaCode('quota_limit'), true)
  assert.equal(isQuotaCode('RATE_LIMIT'), false)
  assert.equal(isQuotaCode(undefined), false)
  assert.equal(isQuotaWording('Monthly quota exhausted'), true)
  assert.equal(isQuotaWording('slow down'), false)
  for (const mode of ['connection', 'tools']) {
    const result = await diagnoseModel({ ...target, mode,
      fetch: async () => new Response('{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', { status: 429 }) })
    assert.equal(result.ok, false)
    assert.equal(result.status, 429)
    assert.equal(result.classification, 'quota-exhausted', mode)
    assert.match(result.detail, /insufficient_quota/)
  }
})
