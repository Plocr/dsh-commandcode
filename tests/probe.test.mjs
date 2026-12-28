import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { describeAnswer, mergeUsage, probeRequest, probeRoutes, usageOfEventStream, usageOfPayload } from '../lib/probe.js'

/** A fetch stand-in that answers from a table keyed by URL. */
function stubFetch(answers) {
  const seen = []
  const fetch = async (url, init) => {
    seen.push({ url, init })
    const answer = answers[url] ?? answers.default
    if (answer === undefined) throw new Error(`no stub for ${url}`)
    if (typeof answer === 'function') return answer(url, init)
    return {
      status: answer.status ?? 200,
      text: async () => answer.text ?? '{"ok":true}',
    }
  }
  return { fetch, seen }
}

const TARGETS = [
  { route: 'openai', key: 'commandcode-goat-autosync', baseURL: 'https://api.commandcode.ai/provider/v1', model: 'vendor/model-one' },
  { route: 'anthropic', key: 'commandcode-goat-anthropic', baseURL: 'https://api.commandcode.ai/provider', model: 'claude-sonnet-5-5' },
]

describe('probeRequest', () => {
  it('shapes a request per protocol', () => {
    const openai = probeRequest({ route: 'openai', model: 'm', key: 'K' })
    assert.equal(openai.headers.authorization, 'Bearer K')
    assert.deepEqual(JSON.parse(openai.body), { model: 'm', messages: [{ role: 'user', content: 'ping' }], max_tokens: 16, stream: false })

    const anthropic = probeRequest({ route: 'anthropic', model: 'm', key: 'K' })
    assert.equal(anthropic.headers['x-api-key'], 'K')
    assert.equal(anthropic.headers['anthropic-version'], '2023-06-01')
    assert.deepEqual(JSON.parse(anthropic.body), { model: 'm', max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] })

    const responses = probeRequest({ route: 'responses', model: 'm', key: 'K' })
    assert.deepEqual(JSON.parse(responses.body), { model: 'm', input: 'ping', max_output_tokens: 16, stream: false })
  })
})

describe('probe usage extraction', () => {
  it('maps each protocol\'s usage fields and merges stream fragments without double counting', () => {
    assert.deepEqual(usageOfPayload('openai', { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }), {
      inputTokens: 10, outputTokens: 2, totalTokens: 12,
    })
    assert.deepEqual(usageOfPayload('responses', { response: { usage: { input_tokens: 7, output_tokens: 3 } } }), {
      inputTokens: 7, outputTokens: 3, totalTokens: 10,
    })
    assert.deepEqual(usageOfPayload('anthropic', {
      type: 'message_start', message: { usage: { input_tokens: 9, cache_read_input_tokens: 4 } },
    }), { inputTokens: 9, cacheReadTokens: 4 })
    const merged = mergeUsage(
      usageOfPayload('anthropic', { message: { usage: { input_tokens: 9, output_tokens: 0 } } }),
      usageOfPayload('anthropic', { usage: { output_tokens: 5 } }),
    )
    assert.deepEqual(merged, { inputTokens: 9, outputTokens: 5, totalTokens: 14 })
    assert.equal(usageOfPayload('openai', {}), undefined)
  })

  it('reads cached input tokens from the Responses input_tokens_details shape', () => {
    assert.deepEqual(usageOfPayload('responses', {
      usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105, input_tokens_details: { cached_tokens: 80 } },
    }), { inputTokens: 100, outputTokens: 5, totalTokens: 105, cacheReadTokens: 80 })
    // The Chat Completions spelling still maps as before.
    assert.deepEqual(usageOfPayload('openai', {
      usage: { prompt_tokens: 20, completion_tokens: 2, total_tokens: 22, prompt_tokens_details: { cached_tokens: 7 } },
    }), { inputTokens: 20, outputTokens: 2, totalTokens: 22, cacheReadTokens: 7 })
  })

  it('reads Responses cache tokens from a streamed event body', () => {
    const text = [
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":"pong"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":100,"output_tokens":4,"total_tokens":104,"input_tokens_details":{"cached_tokens":60}}}}',
      '',
      '',
    ].join('\n')
    assert.deepEqual(usageOfEventStream('responses', text), {
      inputTokens: 100, outputTokens: 4, totalTokens: 104, cacheReadTokens: 60,
    })
  })
})

describe('probeRoutes', () => {
  it('asks each route on the URL its own protocol builds', async () => {
    // The Claude route is the whole point: its base is the API root, and the
    // path `/v1/messages` is what the Anthropic client appends. Probing the
    // versioned base here is exactly the mistake that broke every Claude model.
    const { fetch, seen } = stubFetch({ default: { status: 200, text: '{"ok":true}' } })
    const verdicts = await probeRoutes({ targets: TARGETS, apiKey: 'K', fetch })
    assert.deepEqual(seen.map((call) => call.url), [
      'https://api.commandcode.ai/provider/v1/chat/completions',
      'https://api.commandcode.ai/provider/v1/messages',
    ])
    assert.deepEqual(verdicts.map((verdict) => verdict.ok), [true, true])
    assert.deepEqual(verdicts.map((verdict) => verdict.status), [200, 200])
    assert.deepEqual(verdicts.map((verdict) => verdict.requests), [1, 1])
  })

  it('reports a 404 as a missing path, with the gateway\u2019s own words', async () => {
    const { fetch } = stubFetch({
      'https://api.commandcode.ai/provider/v1/messages': {
        status: 404,
        text: '{"success":false,"message":"404 Not found. Check the docs for available routes."}',
      },
      default: { status: 200 },
    })
    const [openai, anthropic] = await probeRoutes({ targets: TARGETS, apiKey: 'K', fetch })
    assert.equal(openai.ok, true)
    assert.equal(anthropic.ok, false)
    assert.equal(anthropic.status, 404)
    assert.match(anthropic.detail, /not a registered API route|Not found/)
  })

  it('never lets one route\u2019s failure hide another\u2019s answer', async () => {
    const { fetch } = stubFetch({
      'https://api.commandcode.ai/provider/v1/chat/completions': () => { throw new Error('fetch failed') },
      default: { status: 200 },
    })
    const [openai, anthropic] = await probeRoutes({ targets: TARGETS, apiKey: 'K', fetch })
    assert.equal(openai.status, null)
    assert.equal(openai.ok, false)
    assert.equal(openai.error.kind, 'network')
    assert.match(openai.detail, /fetch failed/)
    assert.equal(anthropic.ok, true, 'the other route still answered')
  })

  it('names a credential it does not have instead of probing unauthenticated', async () => {
    const { fetch, seen } = stubFetch({})
    const verdicts = await probeRoutes({ targets: TARGETS, apiKey: undefined, fetch })
    assert.equal(seen.length, 0)
    assert.deepEqual(verdicts.map((verdict) => verdict.skipped), ['no-credential', 'no-credential'])
    assert.deepEqual(verdicts.map((verdict) => verdict.requests), [0, 0])
  })

  it('uses the credential each target names, and never lends one target\u2019s to another', async () => {
    const { fetch, seen } = stubFetch({ default: { status: 200 } })
    await probeRoutes({
      targets: [
        { ...TARGETS[0], apiKey: 'key-for-openai' },
        { ...TARGETS[1], apiKey: 'key-for-claude' },
        { route: 'openai', key: 'unkeyed', baseURL: 'https://elsewhere.test/v1', model: 'm' },
      ],
      fetch,
    })
    assert.equal(seen[0].init.headers.authorization, 'Bearer key-for-openai')
    assert.equal(seen[1].init.headers['x-api-key'], 'key-for-claude')
    assert.equal(seen.length, 2, 'a target with no credential of its own is skipped, not handed someone else\u2019s')
  })

  it('falls back to the shared key only for a target that names none', async () => {
    const { fetch, seen } = stubFetch({ default: { status: 200 } })
    await probeRoutes({ targets: [TARGETS[0], { ...TARGETS[1], apiKey: 'own' }], apiKey: 'shared', fetch })
    assert.equal(seen[0].init.headers.authorization, 'Bearer shared')
    assert.equal(seen[1].init.headers['x-api-key'], 'own')
  })

  it('treats a blank target credential as unset and falls back to the shared key', async () => {
    const { fetch, seen } = stubFetch({ default: { status: 200 } })
    const verdicts = await probeRoutes({
      targets: [
        { ...TARGETS[0], apiKey: '' },
        { ...TARGETS[1], apiKey: '   ' },
      ],
      apiKey: 'shared',
      fetch,
    })
    assert.equal(seen.length, 2)
    assert.equal(seen[0].init.headers.authorization, 'Bearer shared')
    assert.equal(seen[1].init.headers['x-api-key'], 'shared')
    assert.deepEqual(verdicts.map((verdict) => verdict.requests), [1, 1])
  })

  it('reports no-credential when both the target and shared credentials are blank', async () => {
    const { fetch, seen } = stubFetch({ default: { status: 200 } })
    const verdicts = await probeRoutes({
      targets: [{ ...TARGETS[0], apiKey: '  ' }],
      apiKey: ' ',
      fetch,
    })
    assert.equal(seen.length, 0)
    assert.equal(verdicts[0].skipped, 'no-credential')
  })

  it('reports a redirect instead of following it with a key attached', async () => {
    const { fetch, seen } = stubFetch({ default: { status: 307, text: '' } })
    const [verdict] = await probeRoutes({ targets: [TARGETS[0]], apiKey: 'K', fetch })
    assert.equal(seen[0].init.redirect, 'manual')
    assert.equal(verdict.ok, false)
    assert.equal(verdict.status, 307)
  })

  it('says nothing about a probe the reader cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const { fetch, seen } = stubFetch({})
    const verdicts = await probeRoutes({ targets: TARGETS, apiKey: 'K', signal: controller.signal, fetch })
    assert.equal(seen.length, 0)
    assert.deepEqual(verdicts.map((verdict) => verdict.skipped), ['cancelled', 'cancelled'])
  })

  it('reports an abort mid-flight as cancelled, not as a broken route', async () => {
    const controller = new AbortController()
    const { fetch } = stubFetch({
      default: () => {
        controller.abort()
        throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })
      },
    })
    const verdicts = await probeRoutes({ targets: TARGETS, apiKey: 'K', signal: controller.signal, fetch })
    assert.deepEqual(verdicts.map((verdict) => verdict.skipped), ['cancelled', 'cancelled'])
  })

  it('survives a route it cannot even build a request for', async () => {
    const { fetch, seen } = stubFetch({})
    const verdicts = await probeRoutes({
      targets: [{ route: 'nope', key: 'k', baseURL: 'https://x.test', model: 'm' }],
      apiKey: 'K',
      fetch,
    })
    assert.equal(seen.length, 0)
    assert.equal(verdicts[0].skipped, 'malformed')
    assert.equal(verdicts[0].requests, 0)
  })

  it('returns the usage a successful probe response actually contained', async () => {
    const { fetch } = stubFetch({
      default: { status: 200, text: '{"ok":true,"usage":{"prompt_tokens":6,"completion_tokens":1,"total_tokens":7}}' },
    })
    const [verdict] = await probeRoutes({ targets: [TARGETS[0]], apiKey: 'K', fetch })
    assert.equal(verdict.requests, 1)
    assert.deepEqual(verdict.usage, { inputTokens: 6, outputTokens: 1, totalTokens: 7 })
  })

  it('returns Responses cache tokens from a successful probe response', async () => {
    const { fetch } = stubFetch({
      default: {
        status: 200,
        text: '{"ok":true,"usage":{"input_tokens":50,"output_tokens":3,"total_tokens":53,"input_tokens_details":{"cached_tokens":40}}}',
      },
    })
    const [verdict] = await probeRoutes({
      targets: [{ route: 'responses', key: 'k', baseURL: 'https://api.commandcode.ai/provider/v1', model: 'gpt-x' }],
      apiKey: 'K',
      fetch,
    })
    assert.equal(verdict.requests, 1)
    assert.deepEqual(verdict.usage, { inputTokens: 50, outputTokens: 3, totalTokens: 53, cacheReadTokens: 40 })
  })

  it('redacts credentials, cookies, encoded secrets and token shapes from probe answers and network errors', async () => {
    const secret = 'probe secret/with+symbols'
    const encoded = encodeURIComponent(secret)
    const echoed = [
      `echo ${secret} and ${encoded}`,
      'Bearer bearer-token-123456',
      'sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
      'https://user:pass@example.test/v1?token=query-secret',
      'private-value cookie-secret',
    ].join(' ')
    const target = { ...TARGETS[0], apiKey: secret,
      headers: { Cookie: 'session=cookie-secret', 'x-private-token': 'private-value' } }
    const [answer] = await probeRoutes({
      targets: [target], apiKey: secret,
      fetch: async () => ({ status: 401, text: async () => echoed }),
    })
    const [failure] = await probeRoutes({
      targets: [target], apiKey: secret,
      fetch: async () => { throw new Error(`upstream rejected ${echoed}`) },
    })
    for (const verdict of [answer, failure]) {
      const serialized = JSON.stringify(verdict)
      for (const leaked of [secret, encoded, 'bearer-token-123456', 'sk-live-ABCDEFGH', 'query-secret',
        'user:pass', 'private-value', 'cookie-secret']) {
        assert.equal(serialized.includes(leaked), false, leaked)
      }
      assert.match(verdict.detail, /\[redacted\]/)
    }
  })
})

describe('describeAnswer', () => {
  it('treats 2xx as the route answering and everything else as a verdict about it', () => {
    assert.equal(describeAnswer({ status: 200, ms: 12, text: '{}' }).ok, true)
    assert.equal(describeAnswer({ status: 204, ms: 12, text: '' }).ok, true)
    assert.equal(describeAnswer({ status: 403, ms: 12, text: '{"error":"MODEL_NOT_IN_PLAN"}' }).ok, false)
    assert.equal(describeAnswer({ status: 500, ms: 12, text: 'x'.repeat(500) }).detail.length, 300)
  })
})
