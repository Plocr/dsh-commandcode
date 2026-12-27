/**
 * Serialize model syncs, coalesce repeated requests and retry transient
 * background failures without ever writing a stale configuration snapshot.
 *
 * The actual sync still lives in index.js/pi-ai.js. This module only decides
 * which request runs next and what the card can truthfully say about it.
 */

/** Backoff for background failures that may heal without user action. */
export const AUTO_RETRY_DELAYS = [15_000, 60_000, 300_000, 1_800_000]

/**
 * Errors for which waiting and trying again can help. Deterministic failures
 * (missing plugin, read-only settings, protocol conflict, rejected config)
 * must surface immediately instead of looping.
 */
const TRANSIENT_CODES = new Set([
  'fetch-failed',
  'catalog-unavailable',
  'settings-conflict',
  'sync-busy',
])

export function isTransientSyncError(error) {
  return TRANSIENT_CODES.has(error?.code)
}

/** The coordinator was disposed with its plugin fiber. */
export class SyncCancelledError extends Error {
  constructor(message = 'the sync coordinator has stopped') {
    super(message)
    this.name = 'SyncCancelledError'
    this.code = 'plugin-stopped'
  }
}

export class SyncCoordinator {
  /**
   * @param options.execute - `(syncOptions, job) => Promise<result>` performs
   *   one real sync. It is called only when no other job is active.
   * @param options.isAutoSyncEnabled - read live so the switch stops retries.
   * @param options.onAutoError - logs a failed scheduled retry.
   * @param options.now/setTimeoutFn/clearTimeoutFn - injectable clock/timers.
   */
  constructor({
    execute,
    isAutoSyncEnabled = () => false,
    onAutoError = () => {},
    autoRetryDelays = AUTO_RETRY_DELAYS,
    maxConfigRestarts = 5,
    now = () => Date.now(),
    setTimeoutFn = (...args) => globalThis.setTimeout(...args),
    clearTimeoutFn = (handle) => globalThis.clearTimeout(handle),
  } = {}) {
    if (typeof execute !== 'function') throw new TypeError('SyncCoordinator needs an execute function')
    this.execute = execute
    this.isAutoSyncEnabled = isAutoSyncEnabled
    this.onAutoError = onAutoError
    this.autoRetryDelays = Array.isArray(autoRetryDelays) && autoRetryDelays.length > 0 ? autoRetryDelays : AUTO_RETRY_DELAYS
    this.maxConfigRestarts = maxConfigRestarts
    this.now = now
    this.setTimeoutFn = setTimeoutFn
    this.clearTimeoutFn = clearTimeoutFn
    this.active = null
    this.queued = new Map()
    this.order = []
    this.retryTimer = null
    this.retryAt = null
    this.retryAttempt = 0
    this.lastSuccessAt = null
    this.lastFinishedAt = null
    this.lastError = null
    this.disposed = false
  }

  /**
   * Enqueue one sync. Requests with the same lane/purpose that are still
   * waiting are merged: the latest options win and every waiter receives the
   * result of that one run. A running job is never mutated in place; a new
   * request waits behind it.
   */
  run(options = {}, { source = 'manual' } = {}) {
    if (this.disposed) return Promise.reject(new SyncCancelledError())
    const lane = source === 'auto' ? 'auto' : 'manual'
    const purpose = options.dryRun === true ? 'preview' : options.previewToken === undefined ? 'apply' : 'confirm'
    const key = `${lane}:${purpose}`
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject }
      const existing = this.queued.get(key)
      if (existing !== undefined) {
        // Latest options win. Preview tokens are bound to the exact previewed
        // configuration, so a newer confirmation request may replace an older
        // one without attaching the old waiter to a different token.
        existing.options = { ...options }
        existing.enqueuedAt = this.now()
        existing.waiters.push(waiter)
        return
      }
      const job = { key, lane, purpose, options: { ...options }, waiters: [waiter], enqueuedAt: this.now(), configRestarts: 0 }
      this.queued.set(key, job)
      this.order.push(key)
      this._pump()
    })
  }

  /** A background sync request. Callers still decide whether autoSync is on. */
  runAuto(options = {}) {
    return this.run(options, { source: 'auto' })
  }

  /**
   * Read live state for the settings bridge. Timestamps are epoch ms; the
   * client formats them. `lastSuccessAt` only advances for a real apply, not
   * for a dry-run preview.
   */
  status() {
    let phase = 'idle'
    if (this.active !== null) phase = 'running'
    else if (this.queued.size > 0) phase = 'queued'
    else if (this.retryTimer !== null) phase = 'retrying'
    else if (this.lastError !== null) phase = 'error'
    else if (this.lastSuccessAt !== null) phase = 'succeeded'
    const pending = [...this.queued.values()]
    return {
      phase,
      running: this.active !== null,
      queued: pending.length > 0,
      queuedCount: pending.length,
      queuedKinds: pending.map((job) => job.purpose),
      source: this.active?.lane ?? pending[0]?.lane ?? null,
      startedAt: this.active?.startedAt ?? null,
      finishedAt: this.lastFinishedAt,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError === null ? null : { ...this.lastError },
      retryAt: this.retryTimer === null ? null : this.retryAt,
      retryAttempt: this.retryAttempt,
      autoSyncEnabled: this.isAutoSyncEnabled() === true,
    }
  }

  /** Cancel a pending retry when the user switches auto-sync off. */
  cancelRetryIfDisabled() {
    if (this.retryTimer !== null && this.isAutoSyncEnabled() !== true) this._clearRetry()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this._clearRetry()
    this._clearQueued(new SyncCancelledError())
    if (this.active !== null) {
      // The underlying operation receives the plugin's abort signal and will
      // settle with plugin-stopped; its waiters are rejected there.
      this.active.disposed = true
    }
  }

  _clearRetry() {
    if (this.retryTimer !== null) {
      try { this.clearTimeoutFn(this.retryTimer) } catch { /* timer source may be gone */ }
    }
    this.retryTimer = null
    this.retryAt = null
    this.retryAttempt = 0
  }

  _clearQueued(error) {
    const jobs = [...this.queued.values()]
    this.queued.clear()
    this.order = []
    for (const job of jobs) for (const waiter of job.waiters.splice(0)) waiter.reject(error)
  }

  _pump() {
    if (this.disposed || this.active !== null) return
    while (this.order.length > 0) {
      // Interactive work goes before background refreshes; within a lane the
      // oldest waiting key runs first, so a newer request cannot starve it.
      let index = this.order.findIndex((key) => this.queued.get(key)?.lane === 'manual')
      if (index < 0) index = 0
      const [key] = this.order.splice(index, 1)
      const job = this.queued.get(key)
      this.queued.delete(key)
      if (job === undefined) continue
      if (job.lane === 'auto' && this.isAutoSyncEnabled() !== true) {
        // The switch may have been turned off while another job was running.
        for (const waiter of job.waiters.splice(0)) waiter.reject(Object.assign(new Error('auto-sync is disabled'), { code: 'auto-sync-disabled' }))
        continue
      }
      this._start(job)
      return
    }
  }

  _start(job) {
    job.startedAt = this.now()
    this.active = job
    Promise.resolve()
      .then(() => this.execute(job.options, job))
      .then(
        (result) => this._finishSuccess(job, result),
        (error) => this._finishError(job, error),
      )
  }

  _finishSuccess(job, result) {
    if (this.active !== job) return
    this.active = null
    const finishedAt = this.now()
    this.lastFinishedAt = finishedAt
    // A successful preview proves the sources are reachable and clears an old
    // error, but only a real write counts as the last successful sync.
    this.lastError = null
    if (job.purpose !== 'preview') this.lastSuccessAt = finishedAt
    this._clearRetry()
    const waiters = job.waiters.splice(0)
    for (const waiter of waiters) waiter.resolve(result)
    this._pump()
  }

  _finishError(job, error) {
    if (this.active !== job) return
    this.active = null
    const finishedAt = this.now()
    this.lastFinishedAt = finishedAt
    const code = typeof error?.code === 'string' ? error.code : 'internal'
    const message = error instanceof Error ? error.message : String(error)

    // The configuration moved while the network work was in flight. The old
    // run intentionally wrote nothing; transparently restart with whatever is
    // current. A preview token is bound to an exact snapshot and must never be
    // replayed against different config.
    const canRestart = code === 'config-changed' && job.options.previewToken === undefined
    if (canRestart && !this.disposed && job.configRestarts < this.maxConfigRestarts) {
      job.configRestarts += 1
      job.startedAt = null
      job.enqueuedAt = this.now()
      const existing = this.queued.get(job.key)
      if (existing === undefined) {
        this.queued.set(job.key, job)
        this.order.unshift(job.key)
      } else {
        existing.options = job.options
        existing.configRestarts = Math.max(existing.configRestarts, job.configRestarts)
        existing.waiters.push(...job.waiters.splice(0))
      }
      this._pump()
      return
    }

    this.lastError = { code, message, at: finishedAt }
    const isAuto = job.lane === 'auto'
    if (isAuto && !this.disposed && isTransientSyncError(error) && this.isAutoSyncEnabled() === true) {
      this._scheduleRetry(error)
    } else {
      this.retryAttempt = 0
    }
    const waiters = job.waiters.splice(0)
    for (const waiter of waiters) waiter.reject(error)
    this._pump()
  }

  _scheduleRetry() {
    if (this.disposed || this.retryTimer !== null) return
    const delay = this.autoRetryDelays[Math.min(this.retryAttempt, this.autoRetryDelays.length - 1)]
    this.retryAttempt += 1
    this.retryAt = this.now() + delay
    const handle = this.setTimeoutFn(() => {
      this.retryTimer = null
      this.retryAt = null
      if (this.disposed || this.isAutoSyncEnabled() !== true) {
        this.retryAttempt = 0
        return
      }
      this.runAuto({ sweep: false }).catch((error) => {
        if (this.disposed || error?.code === 'plugin-stopped' || error?.code === 'auto-sync-disabled') return
        // _finishError has already recorded the failure and scheduled or
        // stopped retries; the callback only makes the background failure
        // visible in the host log.
        this.onAutoError(error)
      })
    }, delay)
    handle?.unref?.()
    this.retryTimer = handle
  }
}
