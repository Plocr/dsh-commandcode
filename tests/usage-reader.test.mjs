import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createUsageReportReader } from '../lib/usage.js'

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('coalescing usage reader', () => {
  it('joins concurrent identical reads and caches a successful result for the TTL', async () => {
    let calls = 0
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const reader = createUsageReportReader({
      ttlMs: 1000,
      now: () => 0,
      report: async () => {
        calls += 1
        await gate
        return { calls }
      },
    })
    const first = reader.read('key', 'https://api.example')
    const second = reader.read('key', 'https://api.example/')
    await flush()
    assert.equal(calls, 1)
    release()
    const [a, b] = await Promise.all([first, second])
    assert.equal(a, b, 'both callers receive the same report object')
    assert.equal(a.calls, 1)
    assert.equal((await reader.read('key', 'https://api.example')).calls, 1)
    assert.equal(calls, 1)
  })

  it('uses separate keys and expires the cache, while fresh bypasses it', async () => {
    let clock = 0
    let calls = 0
    const reader = createUsageReportReader({
      ttlMs: 100,
      now: () => clock,
      report: async () => ({ call: ++calls }),
    })
    assert.equal((await reader.read('one', 'https://api.example')).call, 1)
    assert.equal((await reader.read('two', 'https://api.example')).call, 2)
    clock = 50
    assert.equal((await reader.read('one', 'https://api.example')).call, 1)
    clock = 101
    assert.equal((await reader.read('one', 'https://api.example')).call, 3)
    assert.equal((await reader.read('one', 'https://api.example', undefined, { fresh: true })).call, 4)
    reader.clear()
    assert.equal((await reader.read('one', 'https://api.example')).call, 5)
  })

  it('keeps a shared read alive while another caller still wants it', async () => {
    let release
    let reportSignal
    const gate = new Promise((resolve) => { release = resolve })
    const reader = createUsageReportReader({
      ttlMs: 0,
      report: async (_key, _base, signal) => {
        reportSignal = signal
        await gate
        return { ok: true }
      },
    })
    const firstController = new AbortController()
    const secondController = new AbortController()
    const first = reader.read('key', 'https://api.example', firstController.signal)
    const second = reader.read('key', 'https://api.example', secondController.signal)
    firstController.abort()
    await assert.rejects(first, /aborted|cancelled/)
    assert.equal(reportSignal.aborted, false, 'the remaining caller keeps the upstream read alive')
    release()
    assert.deepEqual(await second, { ok: true })
    assert.equal(reportSignal.aborted, false)
  })

  it('aborts the upstream request once every caller has gone away', async () => {
    let reportSignal
    const reader = createUsageReportReader({
      ttlMs: 0,
      report: (_key, _base, signal) => new Promise((_resolve, reject) => {
        reportSignal = signal
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    })
    const controller = new AbortController()
    const pending = reader.read('key', 'https://api.example', controller.signal)
    controller.abort()
    await assert.rejects(pending)
    await flush()
    assert.equal(reportSignal.aborted, true)
  })
})
