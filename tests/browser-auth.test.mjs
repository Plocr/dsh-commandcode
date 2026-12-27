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
      const formHeaders = { 'content-type': 'application/x-www-form-urlencoded' }
      const wrong = await fetch(callback, { method: 'POST', headers: formHeaders, redirect: 'manual',
        body: new URLSearchParams({ apiKey: 'WRONG', state: 'bad', userId: 'u', userName: 'Ada', keyName: 'DSH' }) })
      assert.equal(wrong.status, 403)
      assert.equal(captured, undefined)
      // Current Studio posts the browser result as a form. A GET with query
      // parameters is the older flow and is still accepted.
      const cb = await fetch(callback, { method: 'POST', headers: formHeaders, redirect: 'manual',
        body: new URLSearchParams({ apiKey: 'fake-browser-key', state, userId: 'u1', userName: 'Ada', keyName: 'DSH' }) })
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
      await assert.rejects(() => fetch(callback))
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
      const res = await fetch(callback, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ error: 'access_denied', state }) })
      assert.equal(res.status, 200)
      assert.equal(manager.status(denied.attemptId).status, 'denied')
      assert.equal(manager.status(denied.attemptId).code, 'auth-denied')

      const cancelled = await manager.start()
      assert.equal(manager.status(denied.attemptId).status, 'unknown')
      assert.equal(manager.cancel('not-this-attempt'), false)
      assert.equal(manager.cancel(cancelled.attemptId), true)
      assert.equal(manager.status(cancelled.attemptId).status, 'cancelled')
      assert.equal(manager.current().status, 'unknown', 'an explicit cancel is acknowledged locally and not replayed as a stale error on the next mount')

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

  it('accepts the current Studio form POST, legacy JSON POST, private-network preflight and rejects malformed callbacks', async () => {
    let captured
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const manager = new BrowserAuthManager({ landingGraceMs: 500, onCredentials: async (value) => { captured = value; await gate } })
    try {
      const form = await manager.start()
      const formUrl = new URL(form.authorizeUrl)
      const formCallback = new URL(formUrl.searchParams.get('callback'))
      const formState = formUrl.searchParams.get('state')
      const preflight = await fetch(formCallback, { method: 'OPTIONS', headers: {
        Origin: 'https://commandcode.ai', 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type', 'Access-Control-Request-Private-Network': 'true',
      } })
      assert.equal(preflight.status, 204)
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://commandcode.ai')
      assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true')
      assert.match(preflight.headers.get('access-control-allow-methods'), /POST/)
      const unsupported = await fetch(formCallback, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
      assert.equal(unsupported.status, 415)
      const oversized = await fetch(formCallback, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'x'.repeat(10_001) })
      assert.equal(oversized.status, 413)
      const missing = await fetch(formCallback, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ state: formState, apiKey: 'only-a-key' }) })
      assert.equal(missing.status, 400)
      const accepted = await fetch(formCallback, { method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', Origin: 'https://commandcode.ai' },
        body: new URLSearchParams({ apiKey: 'form-key', state: formState, userId: 'u-form', userName: 'Ada Form', keyName: 'DSH Form' }) })
      assert.equal(accepted.status, 303)
      assert.equal(accepted.headers.get('access-control-allow-origin'), 'https://commandcode.ai')
      const complete = new URL(accepted.headers.get('location'), formCallback.origin)
      const landed = await fetch(complete)
      assert.equal(landed.status, 200)
      assert.match(await landed.text(), /登录完成/)
      await until(() => captured?.apiKey === 'form-key')
      release()
      await until(() => manager.status(form.attemptId).status === 'succeeded')

      let jsonCaptured
      let releaseJson
      const jsonGate = new Promise((resolve) => { releaseJson = resolve })
      manager.onCredentials = async (value) => { jsonCaptured = value; await jsonGate }
      const json = await manager.start()
      const jsonUrl = new URL(json.authorizeUrl)
      const jsonCallback = new URL(jsonUrl.searchParams.get('callback'))
      const jsonState = jsonUrl.searchParams.get('state')
      const malformed = await fetch(jsonCallback, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })
      assert.equal(malformed.status, 400)
      assert.deepEqual(await malformed.json(), { success: false, error: 'Invalid JSON' })
      const wrongState = await fetch(jsonCallback, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: 'json-key', state: 'wrong', userId: 'u-json', userName: 'Ada Json', keyName: 'DSH Json' }) })
      assert.equal(wrongState.status, 403)
      const jsonResponse = await fetch(jsonCallback, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', Origin: 'https://commandcode.ai' },
        body: JSON.stringify({ apiKey: 'json-key', state: jsonState, userId: 'u-json', userName: 'Ada Json', keyName: 'DSH Json', authenticatedAt: 'ignored' }) })
      assert.equal(jsonResponse.status, 200)
      assert.equal(jsonResponse.headers.get('access-control-allow-origin'), 'https://commandcode.ai')
      assert.deepEqual(await jsonResponse.json(), { success: true })
      await until(() => jsonCaptured)
      assert.deepEqual(jsonCaptured, { apiKey: 'json-key', userId: 'u-json', userName: 'Ada Json', keyName: 'DSH Json' })
      assert.equal(manager.status(json.attemptId).status, 'completing')
      releaseJson()
      await until(() => manager.status(json.attemptId).status === 'succeeded')
    } finally { manager.dispose() }
  })
})
