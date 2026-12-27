import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, it } from 'node:test'
import { BrowserAuthManager, BROWSER_AUTH_TTL_MS, COMMAND_STUDIO_AUTH_URL } from '../lib/browser-auth.js'

async function until(check, timeout = 1500) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('condition not reached before deadline')
    await sleep(10)
  }
}

describe('browser authorization protocol adapted from official Command Code CLI', () => {
  it('uses the documented Studio loopback redirect, validates state, consumes the callback once and completes only after onCredentials resolves', async () => {
    let captured
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const manager = new BrowserAuthManager({ landingGraceMs: 500, onCredentials: async (value) => { captured = value; await gate } })
    try {
      const started = await manager.start()
      const auth = new URL(started.authorizeUrl)
      assert.equal(`${auth.origin}${auth.pathname}`, COMMAND_STUDIO_AUTH_URL)
      assert.equal(auth.searchParams.get('mode'), 'redirect')
      const callback = new URL(auth.searchParams.get('callback'))
      assert.equal(callback.hostname, '127.0.0.1')
      assert.equal(callback.pathname, '/callback')
      const state = auth.searchParams.get('state')
      assert.ok(state.length >= 40, '256-bit random state')
      assert.equal(manager.status(started.attemptId).status, 'waiting')
      assert.equal(manager.status(started.attemptId).attemptId, started.attemptId)
      const current = manager.current()
      assert.equal(current.attemptId, started.attemptId)
      assert.equal(current.authorizeUrl, started.authorizeUrl)
      assert.equal(current.status, 'waiting')
      assert.equal(current.expiresAt, started.expiresAt)
      assert.equal(Object.hasOwn(current, 'state'), false, 'state stays inside the already-exposed authorization URL')
      assert.equal(Object.hasOwn(current, 'apiKey'), false)
      // A wrong state never reaches onCredentials.
      const wrong = await fetch(`${callback}?apiKey=WRONG&state=bad&userId=u&userName=Ada&keyName=DSH`, { redirect: 'manual' })
      assert.equal(wrong.status, 403)
      assert.equal(captured, undefined)
      const cb = await fetch(`${callback}?apiKey=fake-browser-key&state=${encodeURIComponent(state)}&userId=u1&userName=Ada&keyName=DSH`, { redirect: 'manual' })
      assert.equal(cb.status, 303)
      assert.equal(cb.headers.get('cache-control'), 'no-store')
      const complete = cb.headers.get('location')
      assert.equal(complete, `/callback/complete?state=${encodeURIComponent(state)}`)
      const landed = await fetch(new URL(complete, callback.origin), { redirect: 'manual' })
      assert.equal(landed.status, 200)
      assert.match(await landed.text(), /登录完成/)
      await until(() => captured)
      assert.deepEqual(captured, { apiKey: 'fake-browser-key', userId: 'u1', userName: 'Ada', keyName: 'DSH' })
      assert.equal(manager.status(started.attemptId).status, 'completing', 'persistence is not reported as success early')
      release()
      await until(() => manager.status(started.attemptId).status === 'succeeded')
      const status = manager.status(started.attemptId)
      assert.equal(status.code, undefined)
      assert.equal(JSON.stringify(status).includes('fake-browser-key'), false, 'credentials never appear in status')
      assert.equal(manager.current().status, 'succeeded')
      assert.equal(manager.current().accountName, 'Ada')
      assert.equal(JSON.stringify(manager.current()).includes('fake-browser-key'), false)
      // One-time: the listener is closed after completion.
      await assert.rejects(() => fetch(`${callback}?apiKey=again&state=${encodeURIComponent(state)}&userId=u&userName=A&keyName=k`))
      assert.equal(BROWSER_AUTH_TTL_MS, 15 * 60 * 1000, 'manual browser sign-in has time to leave and revisit the settings page')
    } finally { manager.dispose() }
  })

  it('propagates denial, cancel, expiry and validation failure without leaving a live listener', async () => {
    let calls = 0
    const manager = new BrowserAuthManager({ landingGraceMs: 5, onCredentials: async () => { calls += 1; const error = new Error('rejected'); error.code = 'api-key-rejected'; throw error } })
    try {
      const denied = await manager.start()
      const deniedUrl = new URL(denied.authorizeUrl)
      const callback = new URL(deniedUrl.searchParams.get('callback'))
      const state = deniedUrl.searchParams.get('state')
      const res = await fetch(`${callback}?error=access_denied&state=${encodeURIComponent(state)}`)
      assert.equal(res.status, 200)
      assert.equal(manager.status(denied.attemptId).status, 'denied')
      assert.equal(manager.status(denied.attemptId).code, 'auth-denied')

      const cancelled = await manager.start()
      assert.equal(manager.status(denied.attemptId).status, 'unknown')
      assert.equal(manager.cancel('not-this-attempt'), false)
      assert.equal(manager.cancel(cancelled.attemptId), true)
      assert.equal(manager.status(cancelled.attemptId).status, 'cancelled')

      const failed = await manager.start()
      const failedUrl = new URL(failed.authorizeUrl)
      const failedCb = new URL(failedUrl.searchParams.get('callback'))
      const failedState = failedUrl.searchParams.get('state')
      const accepted = await fetch(`${failedCb}?apiKey=fake&state=${encodeURIComponent(failedState)}&userId=u&userName=A&keyName=k`, { redirect: 'manual' })
      assert.equal(accepted.status, 303)
      await until(() => manager.status(failed.attemptId).status === 'failed')
      assert.equal(manager.status(failed.attemptId).code, 'api-key-rejected')
      assert.equal(calls, 1)
    } finally { manager.dispose() }
    const expiring = new BrowserAuthManager({ ttlMs: 35, onCredentials: async () => {} })
    try {
      const short = await expiring.start()
      await until(() => expiring.status(short.attemptId).status === 'expired')
      assert.equal(expiring.status(short.attemptId).code, 'auth-expired')
      assert.ok(short.expiresAt > Date.now() - 1000)
    } finally { expiring.dispose() }
  })

  it('serializes overlapping starts so the superseded callback server is closed, not orphaned', async () => {
    const manager = new BrowserAuthManager({ onCredentials: async () => {} })
    try {
      const [first, second] = await Promise.all([manager.start(), manager.start()])
      assert.notEqual(first.attemptId, second.attemptId)
      const firstCallback = new URL(new URL(first.authorizeUrl).searchParams.get('callback'))
      const secondCallback = new URL(new URL(second.authorizeUrl).searchParams.get('callback'))
      assert.equal(manager.status(first.attemptId).status, 'unknown', 'only the latest attempt is current')
      assert.equal(manager.status(second.attemptId).status, 'waiting')
      // The superseded port must no longer accept callbacks. Previously it
      // stayed bound and answered HTTP 410 after the active attempt closed.
      await assert.rejects(() => fetch(firstCallback))
      const alive = await fetch(secondCallback)
      assert.equal(alive.status, 403, 'the latest listener still validates callback state')
    } finally { manager.dispose() }
  })

  it('revokes completion on dispose before credentials can be written and refuses new starts', async () => {
    let gate
    let entered
    let releaseWrite
    const waitingForHandler = new Promise((resolve) => { entered = resolve })
    const writeGate = new Promise((resolve) => { releaseWrite = resolve })
    const manager = new BrowserAuthManager({
      onCredentials: async (_credentials, current) => {
        gate = current
        entered()
        await writeGate
        return current.isCurrent()
      },
    })
    const started = await manager.start()
    const auth = new URL(started.authorizeUrl)
    const callback = new URL(auth.searchParams.get('callback'))
    const state = auth.searchParams.get('state')
    const res = await fetch(`${callback}?apiKey=fake&state=${encodeURIComponent(state)}&userId=u&userName=A&keyName=k`, { redirect: 'manual' })
    assert.equal(res.status, 303)
    await waitingForHandler
    assert.equal(gate.isCurrent(), true)
    manager.dispose()
    assert.equal(gate.isCurrent(), false, 'unload revokes the completion before the credential store is touched')
    releaseWrite()
    await sleep(20)
    assert.equal(manager.status(started.attemptId).status, 'unknown')
    await assert.rejects(() => manager.start(), /disposed/)
  })
})
