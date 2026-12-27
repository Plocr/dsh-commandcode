import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { AUTO_RETRY_DELAYS, SyncCoordinator, isTransientSyncError } from '../lib/sync-coordinator.js'

const flush = async () => {
  for (let turn = 0; turn < 8; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const coded = (code, message = code) => Object.assign(new Error(message), { code })

/** Deterministic clock whose timer callbacks are driven explicitly. */
function fakeClock() {
  let now = 0
  let nextId = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimeoutFn: (fn, delay) => {
      const handle = { id: ++nextId, unref() {} }
      timers.set(handle.id, { handle, fn, at: now + delay })
      return handle
    },
    clearTimeoutFn: (handle) => { timers.delete(handle?.id) },
    pending: () => [...timers.values()].map((timer) => ({ at: timer.at, delay: timer.at - now })).sort((a, b) => a.at - b.at),
    tick(amount) {
      const end = now + amount
      for (;;) {
        const due = [...timers.values()].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.handle.id - b.handle.id)[0]
        if (due === undefined) break
        now = due.at
        timers.delete(due.handle.id)
        due.fn()
      }
      now = end
    },
  }
}

describe('sync coordinator', () => {
  it('runs one job at a time and merges repeated queued requests with latest options winning', async () => {
    const clock = fakeClock()
    const first = deferred()
    const calls = []
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      execute: async (options) => {
        calls.push(options)
        if (calls.length === 1) return await first.promise
        return { tag: options.tag }
      },
    })
    const one = coordinator.run({ tag: 1 })
    await flush()
    assert.equal(calls.length, 1)
    assert.equal(coordinator.status().phase, 'running')
    assert.equal(coordinator.status().running, true)
    const two = coordinator.run({ tag: 2 })
    const three = coordinator.run({ tag: 3 })
    assert.equal(coordinator.status().phase, 'running', 'the active job keeps running')
    assert.equal(coordinator.status().queued, true)
    assert.equal(coordinator.status().queuedKinds[0], 'apply')
    assert.equal(calls.length, 1, 'queued requests do not overlap the active one')
    first.resolve({ tag: 'first' })
    assert.deepEqual(await one, { tag: 'first' })
    assert.deepEqual(await Promise.all([two, three]), [{ tag: 3 }, { tag: 3 }])
    assert.deepEqual(calls.map((call) => call.tag), [1, 3])
    const status = coordinator.status()
    assert.equal(status.phase, 'succeeded')
    assert.equal(status.queued, false)
    assert.equal(status.lastError, null)
    assert.equal(status.lastSuccessAt, 0, 'the injected clock starts at zero; null is "never succeeded"')
  })

  it('transparently restarts a stale config-changed run with the newest configuration', async () => {
    const clock = fakeClock()
    let plan = 'pro'
    const calls = []
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      execute: async () => {
        calls.push(plan)
        if (calls.length === 1) {
          plan = 'goat'
          throw coded('config-changed', 'plugin configuration changed during sync')
        }
        return { plan }
      },
    })
    assert.deepEqual(await coordinator.run({ sweep: true }), { plan: 'goat' })
    assert.deepEqual(calls, ['pro', 'goat'], 'the stale attempt wrote nothing and the rerun used the new config')
    const status = coordinator.status()
    assert.equal(status.lastError, null)
    assert.equal(status.phase, 'succeeded')
  })

  it('never replays a preview token after config changed, and never replays on its own', async () => {
    const clock = fakeClock()
    let calls = 0
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      execute: async () => { calls += 1; throw coded('config-changed', 'configuration moved') },
    })
    await assert.rejects(coordinator.run({ previewToken: 'tok-old' }), (error) => error.code === 'config-changed')
    assert.equal(calls, 1)
    assert.equal(coordinator.status().lastError.code, 'config-changed')
    assert.equal(coordinator.status().phase, 'error')
    assert.equal(clock.pending().length, 0)
  })

  it('retries transient background failures with bounded backoff and resets after success', async () => {
    const clock = fakeClock()
    const calls = []
    const logged = []
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      autoRetryDelays: [15, 60, 300],
      isAutoSyncEnabled: () => true,
      onAutoError: (error) => logged.push(error.code),
      execute: async () => {
        calls.push(clock.now())
        if (calls.length <= 3) throw coded('fetch-failed', `network ${calls.length}`)
        return { plan: 'goat' }
      },
    })
    await assert.rejects(coordinator.runAuto({ sweep: false }), (error) => error.code === 'fetch-failed')
    assert.deepEqual(clock.pending(), [{ at: 15, delay: 15 }])
    assert.equal(coordinator.status().phase, 'retrying')
    assert.equal(coordinator.status().retryAt, 15)
    assert.equal(coordinator.status().retryAttempt, 1)
    clock.tick(15)
    await flush()
    assert.deepEqual(clock.pending(), [{ at: 75, delay: 60 }], 'second failure waits 60 after the first retry')
    assert.equal(coordinator.status().retryAttempt, 2)
    clock.tick(59)
    await flush()
    assert.equal(calls.length, 2, 'not early')
    clock.tick(1)
    await flush()
    assert.deepEqual(clock.pending(), [{ at: 375, delay: 300 }], 'third wait is 300')
    assert.equal(coordinator.status().retryAttempt, 3)
    clock.tick(300)
    await flush()
    assert.deepEqual(calls, [0, 15, 75, 375])
    assert.equal(coordinator.status().phase, 'succeeded')
    assert.equal(coordinator.status().lastError, null)
    assert.equal(coordinator.status().retryAt, null)
    assert.equal(coordinator.status().retryAttempt, 0)
    assert.deepEqual(clock.pending(), [])
    assert.deepEqual(logged, ['fetch-failed', 'fetch-failed'], 'scheduled retry failures are reported to the log')
  })

  it('uses the last retry delay as a ceiling and does not retry deterministic failures', async () => {
    const clock = fakeClock()
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      autoRetryDelays: [10, 20],
      isAutoSyncEnabled: () => true,
      execute: async () => { throw coded('catalog-unavailable', 'no catalog') },
    })
    await assert.rejects(coordinator.runAuto({ sweep: false }))
    for (const expected of [10, 20, 20]) {
      const timer = clock.pending()[0]
      assert.equal(timer.delay, expected)
      clock.tick(expected)
      await flush()
    }
    assert.equal(clock.pending()[0].at - clock.now(), 20)
    coordinator.dispose()
    assert.deepEqual(clock.pending(), [])

    const deterministic = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      isAutoSyncEnabled: () => true,
      execute: async () => { throw coded('settings-rejected', 'invalid profile') },
    })
    await assert.rejects(deterministic.runAuto({ sweep: false }), (error) => error.code === 'settings-rejected')
    assert.equal(deterministic.status().phase, 'error')
    assert.equal(deterministic.status().retryAt, null)
    assert.equal(clock.pending().length, 0)
    assert.equal(isTransientSyncError(coded('fetch-failed')), true)
    assert.equal(isTransientSyncError(coded('settings-rejected')), false)
  })

  it('cancels a scheduled retry when auto-sync is switched off, and dispose rejects waiting jobs', async () => {
    const clock = fakeClock()
    let enabled = true
    let calls = 0
    const first = deferred()
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      autoRetryDelays: [15],
      isAutoSyncEnabled: () => enabled,
      execute: async (options) => {
        calls += 1
        if (options.mode === 'fail') throw coded('fetch-failed', 'offline')
        if (options.mode === 'hold') return await first.promise
        return { ok: true }
      },
    })
    await assert.rejects(coordinator.runAuto({ mode: 'fail' }))
    assert.equal(clock.pending().length, 1)
    enabled = false
    coordinator.cancelRetryIfDisabled()
    assert.equal(coordinator.status().retryAt, null)
    assert.equal(coordinator.status().retryAttempt, 0)
    assert.deepEqual(clock.pending(), [])
    clock.tick(1000)
    await flush()
    assert.equal(calls, 1, 'disabled auto-sync does not fire a scheduled retry')

    enabled = true
    const active = coordinator.run({ mode: 'hold' })
    await flush()
    const queued = coordinator.run({ mode: 'ok' })
    coordinator.dispose()
    await assert.rejects(queued, (error) => error.code === 'plugin-stopped')
    first.resolve({ held: true })
    assert.deepEqual(await active, { held: true })
    await assert.rejects(coordinator.run({}), (error) => error.code === 'plugin-stopped')
  })

  it('clears an old error on a successful preview without claiming a new apply succeeded', async () => {
    const clock = fakeClock()
    let mode = 'fail'
    const coordinator = new SyncCoordinator({
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      execute: async () => {
        if (mode === 'fail') throw coded('settings-rejected', 'bad config')
        return { dryRun: true }
      },
    })
    await assert.rejects(coordinator.run({ dryRun: false }))
    const failed = coordinator.status()
    assert.equal(failed.phase, 'error')
    assert.equal(failed.lastSuccessAt, null)
    mode = 'ok'
    clock.tick(500)
    await coordinator.run({ dryRun: true })
    const afterPreview = coordinator.status()
    assert.equal(afterPreview.lastError, null)
    assert.equal(afterPreview.lastSuccessAt, null, 'a preview is not a successful apply')
    assert.equal(afterPreview.finishedAt, clock.now())
    assert.ok(AUTO_RETRY_DELAYS.length >= 4)
  })
})
