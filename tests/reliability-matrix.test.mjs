/**
 * Reliability matrix for the 0.15 checklist.
 *
 * Every test here exercises behavior implemented in this repository. Items
 * owned by the DSH host (REASONING_LIMIT retry enforcement, general tool-schema
 * normalization, provider-side billing idempotency) are documented in
 * docs/reliability.md and intentionally not faked here.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { classifyDiagnostic, diagnoseModel } from '../lib/diagnostics.js'
import { pricingSnapshot } from '../lib/model-economics.js'
import { COMMAND_CODE_RETRY_POLICY, buildRouteProfile, syncPlan } from '../lib/pi-ai.js'
import { mergeUsage, usageOfPayload } from '../lib/probe.js'
import {
  CONTEXT_WINDOW_EXCEEDED,
  DEFAULT_CONTEXT_GUARD_RATIO,
  DEFAULT_RECOVERY_ATTEMPTS,
  guardTokens,
  installContextGuard,
  installOverflowRecovery,
  routeKeySet,
} from '../lib/recovery.js'
import { creditLines, fetchUsageReport } from '../lib/usage.js'

const ROUTES = routeKeySet({
  openai: 'commandcode-goat-autosync',
  anthropic: 'commandcode-goat-anthropic',
  responses: 'commandcode-goat-responses',
})

const GATEWAY_REFUSAL = {
  code: 'INVALID_REQUEST',
  message: '400: {"message":"a single path expansion cannot exceed 512 candidates trace_id: 49d472f289d9707a8e4bc4814eca2360"}',
}

const DIAG_TARGET = { route: 'openai', model: 'fixture', apiKey: 'fake-secret', baseURL: 'http://localhost:1/v1', timeoutMs: 1000 }

/** Minimal cordis stand-in with the middleware (`waterfall`) and plain-event contracts. */
function mockContext(services = {}) {
  const listeners = new Map()
  const logs = []
  const record = (level) => (message) => logs.push({ level, message })
  const ctx = {
    logger: { info: record('info'), warn: record('warn'), debug: record('debug') },
    get(name) { return this[name] },
    on(event, handler) { listeners.set(event, [...listeners.get(event) ?? [], handler]) },
    async waterfall(event, payload, final) {
      const chain = listeners.get(event) ?? []
      let index = -1
      const next = async () => {
        index += 1
        if (index >= chain.length) return final
        return await chain[index](payload, next)
      }
      return next()
    },
    emit(event, ...args) {
      for (const handler of listeners.get(event) ?? []) handler(...args)
    },
  }
  return { ctx: { ...ctx, ...services }, logs, listeners }
}

/** A session whose surface moves when a prune or compaction lands. */
function mockSession() {
  return {
    surface: { replaceGeneration: 0 },
    requestHeader: () => ({ config: { provider: 'commandcode-goat-autosync', model: 'deepseek-v4' } }),
  }
}

/** Apply one `{op,path,value}` op the way the settings service does. */
function applyOp(section, op) {
  const [head, ...rest] = op.path
  if (head === undefined) return op.op === 'unset' ? {} : { ...op.value }
  if (rest.length === 0) {
    if (op.op === 'set') return { ...section, [head]: op.value }
    const { [head]: _removed, ...kept } = section
    return kept
  }
  const child = section[head]
  const base = child !== null && typeof child === 'object' && !Array.isArray(child) ? child : {}
  return { ...section, [head]: applyOp(base, { ...op, path: rest }) }
}

function fakeSettings(schema) {
  const state = { value: {}, revision: 1, writes: [] }
  return {
    writable: true,
    get value() { return state.value },
    get writes() { return state.writes },
    describe() {
      return [{ ns: 'llm-pi-ai', value: state.value, revision: state.revision, schema }]
    },
    async mutate(ns, ops, revision) {
      state.writes.push({ ns, ops, revision })
      for (const op of ops) state.value = applyOp(state.value, op)
      state.revision += 1
      return state.value
    },
  }
}

describe('context overflow triggers the pruner before the request', () => {
  it('prunes a session sitting on the guard budget before the step, and leaves a smaller one alone', async () => {
    const session = mockSession()
    const agent = { session }
    const pruner = {
      calls: 0,
      pruneSession(target) {
        this.calls += 1
        target.surface.replaceGeneration += 1
        return { pruned: [{ originalSeq: 1 }], charsRemoved: 120 }
      },
    }
    const meter = {
      totalTokens: 699_999,
      measure() { return { totalTokens: this.totalTokens } },
    }
    const { ctx } = mockContext({
      tokenMeter: meter,
      llm: { async resolveModelInfo() { return { context: { contextWindow: 1_000_000 } } } },
      toolResultPruner: pruner,
    })
    installContextGuard(ctx, { routeKeys: () => ROUTES })
    const step = () => ctx.waterfall('agent/pre-step', { agent, signal: new AbortController().signal }, 'unchanged')

    assert.equal(guardTokens(1_000_000, DEFAULT_CONTEXT_GUARD_RATIO), 700_000)
    assert.equal(await step(), 'unchanged')
    assert.equal(pruner.calls, 0, 'a session below 70% of the route window is not reduced')
    meter.totalTokens = 700_000
    assert.equal(await step(), 'unchanged')
    assert.equal(pruner.calls, 1, 'the pre-request guard fires at the budget, before the host line at 800k')
    assert.equal(session.surface.replaceGeneration, 1)
  })
})

describe('overflow recovery prunes, compacts once, and respects its budget', () => {
  it('prunes on the first refusal, escalates to one compaction region on the second, then stops at the attempt budget', async () => {
    const session = mockSession()
    const agent = { session }
    const pruner = {
      calls: 0,
      pruneSession(target) {
        this.calls += 1
        target.surface.replaceGeneration += 1
        return { pruned: [{ originalSeq: 1 }], charsRemoved: 900 }
      },
    }
    const compactionCalls = []
    const compaction = {
      async compactIfNeeded(target, trigger) {
        compactionCalls.push([target === agent, trigger])
        target.session.surface.replaceGeneration += 1
        return { shadowedSeqs: [1] }
      },
    }
    const { ctx } = mockContext({ toolResultPruner: pruner, compaction })
    installOverflowRecovery(ctx, { routeKeys: () => ROUTES, maxAttempts: 2 })
    const refuse = () => ctx.waterfall('agent/request-error', {
      agent, provider: 'commandcode-goat-autosync', failure: GATEWAY_REFUSAL, signal: new AbortController().signal,
    }, 'left-as-is')

    assert.deepEqual(await refuse(), { kind: 'retry' })
    assert.equal(pruner.calls, 1)
    assert.equal(compactionCalls.length, 0, 'the first rung uses only the free tool-result pruner')
    assert.deepEqual(await refuse(), { kind: 'retry' })
    assert.equal(pruner.calls, 2)
    assert.deepEqual(compactionCalls, [[true, 'context-overflow']], 'the second refusal compacts through the backend overflow entry point')
    assert.equal(await refuse(), 'left-as-is')
    assert.equal(pruner.calls, 2, 'after the attempt budget nothing is reduced or retried')
  })

  it('never retries a successful attempt, a harness-classified overflow, or a failure that changed nothing', async () => {
    const session = mockSession()
    const agent = { session }
    let pruneCalls = 0
    const pruner = {
      pruneSession() {
        pruneCalls += 1
        return { pruned: [], charsRemoved: 0 }
      },
    }
    const { ctx } = mockContext({ toolResultPruner: pruner })
    installOverflowRecovery(ctx, { routeKeys: () => ROUTES })
    const signal = new AbortController().signal
    const finish = (reason, config = { provider: 'commandcode-goat-autosync', model: 'deepseek-v4' }) => ctx.waterfall(
      'agent/request-finish', { agent, config, reason, signal }, 'passed-through',
    )

    assert.equal(await finish({ kind: 'stop' }), 'passed-through')
    assert.equal(await finish({ kind: 'max-tokens', maxTokens: 32768 }), 'passed-through')
    assert.equal(pruneCalls, 0, 'finished attempts are never resent')

    assert.equal(await finish({ kind: 'error', failure: { code: CONTEXT_WINDOW_EXCEEDED, message: 'too big' } }), 'passed-through')
    assert.equal(pruneCalls, 0, 'an overflow the host already classified belongs to the host')

    assert.equal(await ctx.waterfall('agent/request-error', {
      agent, provider: 'commandcode-goat-autosync', failure: GATEWAY_REFUSAL, signal,
    }, 'left-as-is'), 'left-as-is')
    assert.equal(pruneCalls, 1, 'nothing pruned and no compaction available means no unchanged resend')
  })

  it('resets the recovery attempt budget after a completed assistant message proves the session fits', async () => {
    const session = mockSession()
    const agent = { session }
    const pruner = {
      pruneSession(target) {
        target.surface.replaceGeneration += 1
        return { pruned: 1, charsRemoved: 100 }
      },
    }
    const { ctx } = mockContext({ toolResultPruner: pruner })
    installOverflowRecovery(ctx, { routeKeys: () => ROUTES, maxAttempts: 1 })
    const refuse = () => ctx.waterfall('agent/request-error', {
      agent, provider: 'commandcode-goat-autosync', failure: GATEWAY_REFUSAL, signal: new AbortController().signal,
    }, 'left-as-is')

    assert.deepEqual(await refuse(), { kind: 'retry' })
    assert.equal(await refuse(), 'left-as-is', 'a one-attempt budget is exhausted after one retry')
    ctx.emit('session/event', session, { type: 'assistant/message' })
    assert.deepEqual(await refuse(), { kind: 'retry' }, 'a later completed message starts a fresh ladder')
    assert.equal(DEFAULT_RECOVERY_ATTEMPTS, 2)
  })
})

describe('diagnostic tool schema per protocol', () => {
  it('builds each protocol\'s own minimal diagnostic tool schema and accepts only an empty-object call', async () => {
    const schema = { type: 'object', properties: {}, additionalProperties: false }
    const description = 'A diagnostic-only ping. Call this tool once with empty arguments. It will not be executed.'
    const expected = {
      openai: {
        tools: [{ type: 'function', function: { name: 'diagnostic_ping', description, parameters: schema } }],
        tool_choice: { type: 'function', function: { name: 'diagnostic_ping' } },
      },
      responses: {
        tools: [{ type: 'function', name: 'diagnostic_ping', description, parameters: schema }],
        tool_choice: { type: 'function', name: 'diagnostic_ping' },
      },
      anthropic: {
        tools: [{ name: 'diagnostic_ping', description, input_schema: schema }],
        tool_choice: { type: 'tool', name: 'diagnostic_ping' },
      },
    }
    const payloads = {
      openai: { choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{}' } }] } }] },
      responses: { output: [{ type: 'function_call', name: 'diagnostic_ping', arguments: '{}' }] },
      anthropic: { content: [{ type: 'tool_use', name: 'diagnostic_ping', input: {} }] },
    }
    for (const route of Object.keys(expected)) {
      let seen
      const result = await diagnoseModel({ ...DIAG_TARGET, route, mode: 'tools', fetch: async (_url, request) => {
        seen = JSON.parse(request.body)
        return Response.json(payloads[route])
      } })
      assert.deepEqual({ tools: seen.tools, tool_choice: seen.tool_choice }, expected[route], route)
      assert.equal(result.ok, true, route)
      assert.equal(result.requests, 1, route)
    }

    const extraArgs = await diagnoseModel({ ...DIAG_TARGET, route: 'openai', mode: 'tools', fetch: async () => Response.json({
      choices: [{ message: { tool_calls: [{ function: { name: 'diagnostic_ping', arguments: '{"extra":1}' } }] } }],
    }) })
    assert.equal(extraArgs.ok, false, 'a tool call with arguments is not the empty-object diagnostic call')
    assert.equal(extraArgs.classification, 'unexpected-answer')
  })
})

describe('corrupt or incomplete streams fail instead of passing', () => {
  it('fails a diagnostic stream whose complete SSE frame is not valid JSON, without retrying it', async () => {
    let calls = 0
    const result = await diagnoseModel({ ...DIAG_TARGET, mode: 'stream', fetch: async () => {
      calls += 1
      return new Response('data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: invalid\n\ndata: [DONE]\n\n', { status: 200 })
    } })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'stream-corrupt')
    assert.equal(result.classification, 'stream-corrupt', 'corrupt stream keeps its own classification instead of becoming network')
    assert.match(result.detail, /invalid JSON in diagnostic event stream/)
    assert.equal(result.requests, 1)
    assert.equal(calls, 1, 'the diagnostic request is never resent after a corrupt frame')
  })

  it('fails a stream that ends without a terminal event and one that carries an in-band error, while accepting a healthy stream', async () => {
    for (const text of [
      'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: {"type":"error","error":{"message":"boom"}}\n\ndata: [DONE]\n\n',
    ]) {
      const result = await diagnoseModel({ ...DIAG_TARGET, mode: 'stream', fetch: async () => new Response(text, { status: 200 }) })
      assert.equal(result.ok, false)
      assert.equal(result.classification, 'stream-failed')
      assert.equal(result.requests, 1)
    }
    const healthy = await diagnoseModel({ ...DIAG_TARGET, mode: 'stream', fetch: async () => new Response(
      'data: {"choices":[{"delta":{"content":"pong"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200 },
    ) })
    assert.equal(healthy.ok, true)
    assert.equal(healthy.terminal, true)
  })
})

describe('cache-read fallback detection', () => {
  it('reads cached input tokens from each protocol spelling and falls back past a malformed higher-priority field', () => {
    assert.deepEqual(
      usageOfPayload('openai', { usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 80 } } }),
      { inputTokens: 100, outputTokens: 5, totalTokens: 105, cacheReadTokens: 80 },
    )
    assert.deepEqual(
      usageOfPayload('responses', { usage: { input_tokens: 100, output_tokens: 5, input_tokens_details: { cached_tokens: 60 } } }),
      { inputTokens: 100, outputTokens: 5, totalTokens: 105, cacheReadTokens: 60 },
    )
    assert.deepEqual(
      usageOfPayload('anthropic', { usage: { input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 40, cache_creation_input_tokens: 10 } }),
      { inputTokens: 100, outputTokens: 5, totalTokens: 105, cacheReadTokens: 40, cacheWriteTokens: 10 },
    )
    assert.deepEqual(
      usageOfPayload('openai', { usage: {
        prompt_tokens: 10, completion_tokens: 2, cache_read_input_tokens: 'bad',
        prompt_tokens_details: { cached_tokens: 7 },
      } }),
      { inputTokens: 10, outputTokens: 2, totalTokens: 12, cacheReadTokens: 7 },
      'a malformed higher-priority field yields to the next protocol spelling',
    )
    assert.deepEqual(
      usageOfPayload('openai', { usage: {
        prompt_tokens: 10, completion_tokens: 2, cache_read_input_tokens: 0,
        prompt_tokens_details: { cached_tokens: 9 },
      } }),
      { inputTokens: 10, outputTokens: 2, totalTokens: 12, cacheReadTokens: 0 },
      'a stated zero is a measurement and stops the fallback chain',
    )
    const absent = usageOfPayload('openai', { usage: { prompt_tokens: 10, completion_tokens: 2 } })
    assert.equal(Object.hasOwn(absent, 'cacheReadTokens'), false, 'no cache spelling means no invented zero')
  })

  it('keeps a cache-read count from an earlier stream fragment when a later fragment only states output tokens', () => {
    assert.deepEqual(
      mergeUsage({ inputTokens: 10, cacheReadTokens: 4, cacheWriteTokens: 2 }, { outputTokens: 5 }),
      { inputTokens: 10, outputTokens: 5, cacheReadTokens: 4, cacheWriteTokens: 2, totalTokens: 15 },
    )
  })

  it('prices unstated cache rates at the input rate, keeps a stated zero, and rejects a stated negative rate', () => {
    const unstated = pricingSnapshot({ name: 'unstated', inputCost: 2, outputCost: 4 })
    assert.equal(unstated.base.cacheRead, 2)
    assert.equal(unstated.base.cacheWrite, 2)
    const zero = pricingSnapshot({ name: 'zero', inputCost: 2, outputCost: 4, cacheReadCost: 0, cacheWriteCost: null })
    assert.equal(zero.base.cacheRead, 0)
    assert.equal(zero.base.cacheWrite, 2)
    assert.equal(pricingSnapshot({ name: 'bad', inputCost: 2, outputCost: 4, cacheReadCost: -1 }), undefined)
  })
})

describe('HTTP auth, rate, and quota-exhaustion classification', () => {
  it('maps 401, 403, and 429 to distinct stable verdicts', () => {
    assert.equal(classifyDiagnostic({ ok: false, status: 401, text: 'quota exhausted, re-authenticate' }), 'credential-invalid')
    assert.equal(classifyDiagnostic({ ok: false, status: 403, text: 'forbidden' }), 'permission-denied')
    assert.equal(classifyDiagnostic({ ok: false, status: 429, text: 'slow down' }), 'rate-limited')
    assert.equal(classifyDiagnostic({ ok: true, status: 200 }), 'accepted')
  })

  it('distinguishes quota exhaustion from an ordinary rate limit when a 429 carries quota wording', () => {
    assert.equal(classifyDiagnostic({ ok: false, status: 429, text: 'monthly quota exhausted' }), 'quota-exhausted')
    assert.equal(classifyDiagnostic({ ok: false, status: 429, text: 'insufficient_quota: exceeded your current quota' }), 'quota-exhausted')
  })

  it('reads an exceeded quota window as an account fact and names invalid-key only when every endpoint rejected the key', async () => {
    const BASE = 'https://api.commandcode.ai'
    const originalFetch = globalThis.fetch
    const store = {
      '/alpha/whoami': { user: { id: 'u1' }, org: {} },
      '/alpha/usage/summary': { totalCount: 1 },
      '/alpha/billing/credits': {
        credits: { monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0, planId: 'individual-goat' },
        windowLimits: {
          fiveHour: { used: 14, cap: 14, exceeded: true, resetAt: 1_800_000_000 },
          weekly: { used: 20, cap: 35, exceeded: false, resetAt: 1_800_100_000 },
        },
      },
      '/alpha/billing/subscriptions': { data: { planId: 'individual-goat', status: 'active' } },
    }
    try {
      globalThis.fetch = async (url) => {
        const path = url.slice(BASE.length)
        return { ok: true, status: 200, json: async () => store[path] }
      }
      const report = await fetchUsageReport('key', BASE)
      assert.equal(report.failures.length, 0)
      assert.equal(report.credits.fiveHour.exceeded, true)
      assert.equal(report.credits.fiveHour.remaining, 0)
      assert.equal(report.credits.weekly.exceeded, false)
      assert.equal(report.plan.name, 'GOAT')
      assert.match(creditLines(report.credits).join('\n'), /5h window[^\n]*exceeded/)
    } finally {
      globalThis.fetch = originalFetch
    }

    try {
      globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({}) })
      const rejected = await fetchUsageReport('key', BASE)
      assert.equal(rejected.failures.length, 4)
      assert.equal(rejected.blocked, 'invalid-key')
    } finally {
      globalThis.fetch = originalFetch
    }

    try {
      globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) })
      const limited = await fetchUsageReport('key', BASE)
      assert.equal(limited.failures.length, 4)
      assert.equal(limited.blocked, 'rate-limited')
    } finally {
      globalThis.fetch = originalFetch
    }

    try {
      globalThis.fetch = async () => ({ ok: false, status: 402, json: async () => ({}) })
      const exhausted = await fetchUsageReport('key', BASE)
      assert.equal(exhausted.failures.length, 4)
      assert.equal(exhausted.blocked, 'quota-exhausted')
    } finally {
      globalThis.fetch = originalFetch
    }

    try {
      globalThis.fetch = async () => new Response(JSON.stringify({
        error: { code: 'insufficient_quota', message: 'monthly quota exhausted' },
      }), { status: 429 })
      const quotaLimited = await fetchUsageReport('key', BASE)
      assert.equal(quotaLimited.failures.length, 4)
      assert.equal(quotaLimited.blocked, 'quota-exhausted')
      assert.equal(JSON.stringify(quotaLimited).includes('monthly quota exhausted'), false)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('bounded retry budget and duplicate-billing guards', () => {
  it('publishes a finite transient-only retry policy that never retries deterministic tool-argument errors', () => {
    assert.equal(COMMAND_CODE_RETRY_POLICY.mode, 'normal')
    assert.equal(Number.isInteger(COMMAND_CODE_RETRY_POLICY.maxRetries) && COMMAND_CODE_RETRY_POLICY.maxRetries > 0, true)
    assert.equal(COMMAND_CODE_RETRY_POLICY.maxRetries, 8)
    assert.deepEqual(COMMAND_CODE_RETRY_POLICY.retryableCodes, ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'])
    assert.equal(COMMAND_CODE_RETRY_POLICY.retryableCodes.includes('INVALID_TOOL_ARGUMENTS'), false)
    assert.deepEqual(COMMAND_CODE_RETRY_POLICY.backoff, { initialDelayMs: 750, maxDelayMs: 15_000, jitterRatio: 0.2 })

    const entries = [{ id: 'vendor/a', name: 'A', input: ['text'] }]
    for (const route of ['openai', 'anthropic', 'responses']) {
      const supported = buildRouteProfile({ key: 'k', route, entries, plan: 'goat', cfg: { __retryPolicySupported: true } })
      assert.deepEqual(supported.retryPolicy, COMMAND_CODE_RETRY_POLICY, route)
      assert.equal('retryPolicy' in buildRouteProfile({
        key: 'k', route, entries, plan: 'goat', cfg: { __retryPolicySupported: true, resilientModelRetries: false },
      }), false, `${route}: opting out restores host defaults`)
      assert.equal('retryPolicy' in buildRouteProfile({ key: 'k', route, entries, plan: 'goat' }), false, `${route}: unknown host gets no policy`)
    }
  })

  it('upgrades a previously generated policy that retried INVALID_TOOL_ARGUMENTS, but leaves a hand-written policy alone', async () => {
    const routes = { openai: [{ id: 'vendor/a', name: 'A', input: ['text'] }], anthropic: [], responses: [] }
    const key = 'commandcode-goat-autosync'
    const legacy = {
      mode: 'normal',
      maxRetries: 8,
      retryableCodes: ['EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
      backoff: { initialDelayMs: 750, maxDelayMs: 15_000, jitterRatio: 0.2 },
    }
    const settings = fakeSettings({ type: 'object', dict: { providers: {}, retryPolicy: { type: 'object' } } })
    settings.value.providers = { [key]: { retryPolicy: structuredClone(legacy) } }

    const result = await syncPlan({ settings, plan: 'goat', routes, cfg: {} })
    assert.deepEqual(result.routes.map((entry) => entry.key), [key])
    assert.deepEqual(settings.value.providers[key].retryPolicy, COMMAND_CODE_RETRY_POLICY)
    assert.equal(settings.value.providers[key].retryPolicy.retryableCodes.includes('INVALID_TOOL_ARGUMENTS'), false)

    const custom = { mode: 'normal', maxRetries: 2, retryableCodes: ['SERVER'], backoff: { initialDelayMs: 100, maxDelayMs: 500, jitterRatio: 0 } }
    settings.value.providers[key].retryPolicy = structuredClone(custom)
    await syncPlan({ settings, plan: 'goat', routes, cfg: {} })
    assert.deepEqual(settings.value.providers[key].retryPolicy, custom, 'a hand-written policy is never overwritten')
  })
})
