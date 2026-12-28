import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createAccountPool } from '../lib/account-pool.js'
import {
  MULTI_ACCOUNT_RETRY_POLICY, MULTI_ACCOUNT_ROUTE_ID, createMultiAccountRouter,
} from '../lib/multi-account-router.js'

const ACCOUNTS = [
  { id: 'primary', label: 'Primary', credentialRef: 'PRIMARY_KEY', priority: 0, modelRules: '*' },
  { id: 'backup', label: 'Backup', credentialRef: 'BACKUP_KEY', priority: 10, modelRules: '*' },
]
const KEYS = { PRIMARY_KEY: 'sk-primary-secret-value', BACKUP_KEY: 'sk-backup-secret-value' }

function textChunks(text, usage = { inputTokens: 4, outputTokens: 2, totalTokens: 6 }) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function failureChunk(code, status, message, leading = []) {
  return [...leading, {
    type: 'finish',
    reason: { kind: 'error', failure: { code, ...status ? { status } : {}, message } },
  }]
}

function deferred() {
  let resolve
  const promise = new Promise((fulfill) => { resolve = fulfill })
  return { promise, resolve }
}

async function collect(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function finishOf(chunks) {
  assert.equal(chunks.at(-1).type, 'finish')
  return chunks.at(-1)
}

function harness({ accounts = ACCOUNTS, keys = KEYS, script, maxAttempts, resolve } = {}) {
  const pool = createAccountPool({ accounts, now: () => 1_000_000 })
  const calls = []
  const resolvedRefs = []
  const router = createMultiAccountRouter({
    pool,
    resolveApiKey: resolve ?? (async (ref) => {
      resolvedRefs.push(ref)
      return keys[ref]
    }),
    streamUpstream: (attempt) => {
      calls.push({
        accountId: attempt.account.id, credentialRef: attempt.account.credentialRef,
        apiKey: attempt.apiKey, requestId: attempt.requestId, attempt: attempt.attempt,
        model: attempt.request.model, marker: attempt.request.marker,
      })
      const steps = script(attempt)
      return (async function* () {
        for (const step of steps) {
          if (step instanceof Error) throw step
          if (typeof step === 'function') await step(attempt)
          else yield step
        }
      })()
    },
    ...maxAttempts === undefined ? {} : { maxAttempts },
    instanceId: 'test-router',
  })
  return { router, pool, calls, resolvedRefs }
}

describe('composite multi-account stream router prototype', () => {
  it('declares zero host retries and routes dedicated models by pool priority and modelRules', async () => {
    assert.equal(MULTI_ACCOUNT_RETRY_POLICY.maxRetries, 0)
    assert.equal(MULTI_ACCOUNT_RETRY_POLICY.retryableCodes.includes('RATE_LIMIT'), false)
    assert.equal(MULTI_ACCOUNT_RETRY_POLICY.retryableCodes.includes('QUOTA'), false)
    const accounts = [
      { id: 'general', label: 'General', credentialRef: 'GENERAL_KEY', priority: 0, modelRules: '*' },
      { id: 'dedicated', label: 'Dedicated', credentialRef: 'DEDICATED_KEY', priority: -10, modelRules: ['claude-sonnet'] },
    ]
    const keys = { GENERAL_KEY: 'sk-general', DEDICATED_KEY: 'sk-dedicated' }
    const h = harness({ accounts, keys, script: (a) => textChunks(`${a.account.id}:${a.request.model}:${a.apiKey}`) })
    const one = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'claude-sonnet', marker: 'm1' }))
    assert.equal(finishOf(one).reason.kind, 'stop')
    assert.equal(one.find((chunk) => chunk.type === 'text-delta').text, 'dedicated:claude-sonnet:sk-dedicated')
    const two = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'gpt-x', marker: 'm2' }))
    assert.equal(finishOf(two).reason.kind, 'stop')
    assert.equal(two.find((chunk) => chunk.type === 'text-delta').text, 'general:gpt-x:sk-general')
    const three = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'claude-sonnet', marker: 'm3' }))
    assert.equal(three.find((chunk) => chunk.type === 'text-delta').text, 'dedicated:claude-sonnet:sk-dedicated')
    assert.deepEqual(h.calls.map((call) => call.accountId), ['dedicated', 'general', 'dedicated'])
    assert.deepEqual(h.calls.map((call) => call.model), ['claude-sonnet', 'gpt-x', 'claude-sonnet'])
    assert.equal(new Set(h.calls.map((call) => call.requestId)).size, 3)
  })

  it('fails over before visible output on a rate-limit rejection, discards failed usage and keeps only the backup finish', async () => {
    const h = harness({
      script: (a) => a.account.id === 'primary'
        ? failureChunk('RATE_LIMIT', 429, `rate limited for ${a.apiKey}`,
          [{ type: 'usage', usage: { inputTokens: 99, outputTokens: 0, totalTokens: 99 } }])
        : textChunks('from backup', { inputTokens: 4, outputTokens: 2, totalTokens: 6 }),
    })
    const chunks = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'model-x', marker: 'one' }))
    assert.equal(finishOf(chunks).reason.kind, 'stop')
    assert.deepEqual(chunks.map((chunk) => chunk.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
    assert.equal(chunks.find((chunk) => chunk.type === 'usage').usage.totalTokens, 6, 'failed attempt usage is not merged into the successful stream')
    assert.deepEqual(h.calls.map((call) => call.accountId), ['primary', 'backup'])
    assert.deepEqual(h.resolvedRefs, ['PRIMARY_KEY', 'BACKUP_KEY'])
    assert.notEqual(h.calls[0].requestId, h.calls[1].requestId)
    assert.equal(h.calls[0].apiKey, KEYS.PRIMARY_KEY)
    assert.equal(h.calls[1].apiKey, KEYS.BACKUP_KEY)
    assert.deepEqual(h.pool.get('primary').status, {
      state: 'cooldown', reason: 'rate-limit', cooldownUntil: 1_060_000,
      lastFailureAt: 1_000_000, lastStatus: 429, lastCode: 'RATE_LIMIT',
    })
    assert.equal(h.pool.get('backup').status.state, 'ready')
    assert.equal(JSON.stringify(chunks).includes(KEYS.PRIMARY_KEY), false)
  })

  it('classifies quota as longer cooldown and AUTH as unauthorized requiring explicit reset', async () => {
    const quota = harness({
      script: (a) => a.account.id === 'primary'
        ? failureChunk('QUOTA', 429, 'insufficient_quota')
        : textChunks('backup'),
    })
    await collect(quota.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'q' }))
    assert.equal(quota.pool.get('primary').status.reason, 'quota-exhausted')
    assert.equal(quota.pool.get('primary').status.cooldownUntil, 1_000_000 + 5 * 60_000)
    assert.deepEqual(quota.calls.map((call) => call.accountId), ['primary', 'backup'])

    const auth = harness({
      script: (a) => a.account.id === 'primary'
        ? failureChunk('AUTH', 401, 'unauthorized')
        : textChunks('backup'),
    })
    await collect(auth.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'a1' }))
    assert.equal(auth.pool.get('primary').status.state, 'unauthorized')
    await collect(auth.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'a2' }))
    assert.deepEqual(auth.calls.map((call) => call.accountId), ['primary', 'backup', 'backup'])
    auth.pool.reset('primary')
    await collect(auth.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'a3' }))
    assert.deepEqual(auth.calls.map((call) => call.accountId), ['primary', 'backup', 'backup', 'primary', 'backup'],
      'after explicit reset the primary is retried and fails over again')
  })

  it('never fails over after visible output; reports the failure and redacts the key in the forwarded error', async () => {
    const h = harness({
      script: (a) => a.account.id === 'primary'
        ? failureChunk('RATE_LIMIT', 429, `upstream echoed ${a.apiKey}`,
          [{ type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text: 'partial output' }])
        : textChunks('backup'),
    })
    const chunks = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'visible' }))
    assert.deepEqual(chunks.map((chunk) => chunk.type), ['block-start', 'text-delta', 'finish'])
    assert.equal(chunks[1].text, 'partial output')
    const finish = finishOf(chunks)
    assert.equal(finish.reason.kind, 'error')
    assert.equal(finish.reason.failure.code, 'RATE_LIMIT')
    assert.match(finish.reason.failure.message, /\[redacted\]/)
    assert.equal(finish.reason.failure.message.includes(KEYS.PRIMARY_KEY), false)
    assert.deepEqual(h.calls.map((call) => call.accountId), ['primary'], 'backup is not called after visible output')
    assert.equal(h.pool.get('primary').status.state, 'cooldown')

    const next = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'next' }))
    assert.equal(finishOf(next).reason.kind, 'stop')
    assert.deepEqual(h.calls.map((call) => call.accountId), ['primary', 'backup'])
  })

  it('does not fail over or mutate account state for unsupported server failures or thrown transport errors', async () => {
    const server = harness({ script: () => failureChunk('SERVER', 500, 'server exploded') })
    const one = await collect(server.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 's1' }))
    assert.equal(finishOf(one).reason.failure.code, 'SERVER')
    assert.deepEqual(server.calls.map((call) => call.accountId), ['primary'])
    assert.equal(server.pool.get('primary').status.state, 'ready')
    await collect(server.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 's2' }))
    assert.deepEqual(server.calls.map((call) => call.accountId), ['primary', 'primary'])

    const thrown = harness({
      script: (a) => [Object.assign(new Error(`lost connection with key ${a.apiKey}`), { code: 'SERVER', status: 500 })],
    })
    const two = await collect(thrown.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 't1' }))
    assert.equal(finishOf(two).reason.kind, 'error')
    assert.equal(finishOf(two).reason.failure.code, 'SERVER')
    assert.equal(finishOf(two).reason.failure.message.includes(KEYS.PRIMARY_KEY), false)
    assert.match(finishOf(two).reason.failure.message, /\[redacted\]/)
    assert.deepEqual(thrown.calls.map((call) => call.accountId), ['primary'])
    assert.equal(thrown.pool.get('primary').status.state, 'ready')
  })

  it('reports all-unauthorized after the bounded retries are exhausted and refuses further selection', async () => {
    const h = harness({ script: () => failureChunk('AUTH', 401, 'bad key') })
    const first = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'x1' }))
    assert.equal(finishOf(first).reason.kind, 'error')
    assert.equal(finishOf(first).reason.failure.code, 'AUTH')
    assert.deepEqual(h.calls.map((call) => call.accountId), ['primary', 'backup'])
    assert.equal(h.pool.get('primary').status.state, 'unauthorized')
    assert.equal(h.pool.get('backup').status.state, 'unauthorized')
    const second = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'x2' }))
    assert.equal(finishOf(second).reason.failure.code, 'ALL_ACCOUNTS_UNAUTHORIZED')
    assert.deepEqual(h.calls.map((call) => call.accountId), ['primary', 'backup'], 'exhausted accounts are not called again')
  })

  it('stops before upstream on missing or throwing credentials and never silently falls back to another account', async () => {
    for (const mode of ['undefined', 'throw']) {
      let upstreamCalls = 0
      let resolveCalls = 0
      const pool = createAccountPool({ accounts: ACCOUNTS, now: () => 1_000_000 })
      const router = createMultiAccountRouter({
        pool,
        resolveApiKey: async (ref) => {
          resolveCalls += 1
          assert.equal(ref, 'PRIMARY_KEY')
          if (mode === 'throw') throw new Error('credential store failed with token PRIMARY_KEY')
          return undefined
        },
        streamUpstream: async function* () { upstreamCalls += 1; yield { type: 'finish', reason: { kind: 'stop' } } },
        instanceId: 'missing-key-router',
      })
      const chunks = await collect(router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm' }))
      assert.equal(finishOf(chunks).reason.kind, 'error')
      assert.equal(finishOf(chunks).reason.failure.code, 'MISSING_CREDENTIAL')
      assert.match(finishOf(chunks).reason.failure.message, /Selected account "Primary" has no usable credential/)
      assert.equal(JSON.stringify(chunks).includes(KEYS.PRIMARY_KEY), false)
      assert.equal(JSON.stringify(chunks).includes('credential store failed'), false)
      assert.equal(upstreamCalls, 0, mode)
      assert.equal(resolveCalls, 1, mode)
      assert.equal(pool.get('primary').status.state, 'ready', mode)
      assert.equal(pool.get('backup').status.state, 'ready', mode)
    }
  })

  it('freezes each concurrent stream to the key selected before any await', async () => {
    const gate = deferred()
    let primaryAttempts = 0
    const keys = KEYS
    const pool = createAccountPool({ accounts: ACCOUNTS, now: () => 1_000_000 })
    const calls = []
    const router = createMultiAccountRouter({
      pool,
      resolveApiKey: async (ref) => { await Promise.resolve(); return keys[ref] },
      streamUpstream: (attempt) => {
        calls.push({ id: attempt.account.id, key: attempt.apiKey, requestId: attempt.requestId, marker: attempt.request.marker })
        return (async function* () {
          if (attempt.account.id === 'primary') {
            primaryAttempts += 1
            if (primaryAttempts === 1) {
              await gate.promise
              yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', status: 429, message: 'limited' } } }
              return
            }
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'text-delta', index: 0, text: `B:${attempt.apiKey}` }
            yield { type: 'finish', reason: { kind: 'stop' } }
            return
          }
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: `A:${attempt.apiKey}` }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
      instanceId: 'concurrent-router',
    })
    const first = collect(router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'first' }))
    const second = collect(router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm', marker: 'second' }))
    for (let tick = 0; tick < 200 && calls.length < 2; tick += 1) await new Promise((resolve) => setImmediate(resolve))
    assert.equal(calls.length, 2, 'both streams selected and dispatched before either failed')
    assert.deepEqual(calls.map((call) => [call.id, call.key]), [
      ['primary', KEYS.PRIMARY_KEY], ['primary', KEYS.PRIMARY_KEY],
    ])
    assert.notEqual(calls[0].requestId, calls[1].requestId)
    gate.resolve()
    const [firstChunks, secondChunks] = await Promise.all([first, second])
    assert.equal(finishOf(firstChunks).reason.kind, 'stop')
    assert.equal(finishOf(secondChunks).reason.kind, 'stop')
    assert.equal(firstChunks.find((chunk) => chunk.type === 'text-delta').text, `A:${KEYS.BACKUP_KEY}`)
    assert.equal(secondChunks.find((chunk) => chunk.type === 'text-delta').text, `B:${KEYS.PRIMARY_KEY}`)
    assert.deepEqual(calls.map((call) => [call.id, call.key]), [
      ['primary', KEYS.PRIMARY_KEY], ['primary', KEYS.PRIMARY_KEY], ['backup', KEYS.BACKUP_KEY],
    ])
  })

  it('rejects wrong providers, empty models and disabled-only pools before key resolution or upstream', async () => {
    const h = harness({ script: () => textChunks('never') })
    const wrongProvider = await collect(h.router.stream({ provider: 'other-provider', model: 'm' }))
    assert.equal(finishOf(wrongProvider).reason.failure.code, 'UNSUPPORTED_PROVIDER')
    const emptyModel = await collect(h.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: '  ' }))
    assert.equal(finishOf(emptyModel).reason.failure.code, 'INVALID_REQUEST')
    assert.equal(h.calls.length, 0)
    assert.equal(h.resolvedRefs.length, 0)
    const disabled = harness({
      accounts: [{ id: 'off', label: 'Off', credentialRef: 'OFF_KEY', enabled: false, modelRules: '*' }],
      script: () => textChunks('never'),
    })
    const noEligible = await collect(disabled.router.stream({ provider: MULTI_ACCOUNT_ROUTE_ID, model: 'm' }))
    assert.equal(finishOf(noEligible).reason.failure.code, 'NO_ELIGIBLE_ACCOUNT')
    assert.equal(disabled.calls.length, 0)
    assert.equal(disabled.resolvedRefs.length, 0)
  })
})
