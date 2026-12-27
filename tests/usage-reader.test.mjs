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

  it('does not start an upstream read for a signal that was already aborted', async () => {
    let calls = 0
    const reader = createUsageReportReader({
      ttlMs: 1000,
      report: async () => { calls += 1; return { ok: true } },
    })
    const controller = new AbortController()
    const reason = new DOMException('caller cancelled', 'AbortError')
    controller.abort(reason)
    await assert.rejects(reader.read('key', 'https://api.example', controller.signal), (error) => error === reason)
    await flush()
    assert.equal(calls, 0, 'a dead subscription starts no four-endpoint fan-out')
    // Nothing was cached by the refused subscription, and a live read works.
    assert.deepEqual(await reader.read('key', 'https://api.example'), { ok: true })
    assert.equal(calls, 1)
  })

  it('rejects with the caller reason even when a cached report exists', async () => {
    const reader = createUsageReportReader({
      ttlMs: 1000,
      now: () => 0,
      report: async () => ({ ok: true }),
    })
    assert.deepEqual(await reader.read('key', 'https://api.example'), { ok: true })
    const controller = new AbortController()
    const reason = new DOMException('user cancelled', 'AbortError')
    controller.abort(reason)
    await assert.rejects(reader.read('key', 'https://api.example', controller.signal), (error) => error === reason)
  })

  it('does not cache a report that resolves late after the last subscriber cancelled', async () => {
    let calls = 0
    let release
    let reportSignal
    const gate = new Promise((resolve) => { release = resolve })
    const reader = createUsageReportReader({
      ttlMs: 60_000,
      now: () => 0,
      report: async (_key, _base, signal) => {
        calls += 1
        reportSignal = signal
        const call = calls
        await gate
        // fetchUsageReport records cancellation as a failure report instead of
        // rejecting; this resolves after the caller has gone away.
        return { call, cancelled: signal.aborted, failures: ['late failure'] }
      },
    })
    const controller = new AbortController()
    const reason = new DOMException('caller cancelled', 'AbortError')
    const pending = reader.read('key', 'https://api.example', controller.signal)
    await flush()
    controller.abort(reason)
    await assert.rejects(pending, (error) => error === reason)
    assert.equal(reportSignal.aborted, true)
    release()
    await new Promise((resolve) => setTimeout(resolve, 10))
    const next = await reader.read('key', 'https://api.example')
    assert.equal(calls, 2, 'the late report must not satisfy the TTL cache')
    assert.deepEqual(next, { call: 2, cancelled: false, failures: ['late failure'] })
  })

  it('clear() detaches an in-flight read so its late answer cannot refill the cache', async () => {
    let calls = 0
    const releases = {}
    let release1
    const firstGate = new Promise((resolve) => { release1 = resolve })
    const reader = createUsageReportReader({
      ttlMs: 60_000,
      now: () => 0,
      report: async () => {
        calls += 1
        const call = calls
        if (call === 1) await firstGate
        else await new Promise((resolve) => { releases[call] = resolve })
        return { call }
      },
    })
    const first = reader.read('key', 'https://api.example')
    await flush()
    assert.equal(calls, 1)
    reader.clear()
    const second = reader.read('key', 'https://api.example')
    await flush()
    assert.equal(calls, 2, 'a post-clear read starts its own request instead of joining the old one')
    release1()
    assert.deepEqual(await first, { call: 1 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    releases[2]()
    assert.deepEqual(await second, { call: 2 })
    // The older request settled first, but only the post-clear result is cached.
    assert.deepEqual(await reader.read('key', 'https://api.example'), { call: 2 })
    assert.equal(calls, 2)
  })
})
