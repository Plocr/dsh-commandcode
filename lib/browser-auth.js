/**
 * Single-account browser authorization for Command Code.
 *
 * Protocol source: the official `command-code` CLI 1.100.3 bundle. Its Studio
 * page (`/studio/auth/cli`) redirects to a loopback `/callback` carrying an
 * API key plus a state token. It does not expose an OAuth authorize/token
 * endpoint or PKCE verifier exchange, so inventing those parameters here
 * would create a flow the real service never completes. This adapter keeps
 * the verified protocol and adds the lifecycle guarantees DSH needs:
 * 127.0.0.1-only binding, a random 256-bit state, one live attempt, five-minute
 * TTL, one-time credentials, no-store responses and no credential logging.
 */

import { createServer as createHttpServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'

export const COMMAND_STUDIO_AUTH_URL = 'https://commandcode.ai/studio/auth/cli'
// The official CLI waits five minutes because it opens the browser itself.
// Here the user may first switch back to the conversation, read Studio's
// sign-in or plan page, and return to click the link, so allow more time.
export const BROWSER_AUTH_TTL_MS = 15 * 60 * 1000
export const BROWSER_AUTH_LANDING_GRACE_MS = 10_000
export const BROWSER_AUTH_MAX_BODY_BYTES = 10_000

const AUTH_ORIGINS = new Set(['https://commandcode.ai', 'https://staging.commandcode.ai'])

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
const page = (title, message) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`
const SAFE_ERROR_CODES = new Set(['api-key-invalid', 'api-key-empty', 'api-key-rejected', 'usage-unavailable', 'credentials-unavailable', 'credentials-write-failed', 'auth-denied', 'auth-expired', 'auth-cancelled'])
const safeErrorCode = (error) => typeof error?.code === 'string' && SAFE_ERROR_CODES.has(error.code) ? error.code : 'auth-completion-failed'

/**
 * Owns at most one loopback callback server. Credentials exist in memory only
 * until `onCredentials` has validated and stored the key; they are never
 * returned by status(), logged, or written to plugin configuration.
 */
export class BrowserAuthManager {
  constructor({ onCredentials, ttlMs = BROWSER_AUTH_TTL_MS, landingGraceMs = BROWSER_AUTH_LANDING_GRACE_MS,
    createServer = createHttpServer, randomBytesImpl = randomBytes, now = () => Date.now() } = {}) {
    if (typeof onCredentials !== 'function') throw new TypeError('onCredentials is required')
    this.onCredentials = onCredentials
    this.ttlMs = ttlMs
    this.landingGraceMs = landingGraceMs
    this.createServer = createServer
    this.randomBytesImpl = randomBytesImpl
    this.now = now
    this.active = undefined
    this.disposed = false
    // Serialize listener setup. Two overlapping start() calls used to await
    // listen concurrently; the second overwrote `active` while the first
    // loopback server stayed bound with no owner able to cancel or expire it.
    this.startQueue = Promise.resolve()
  }

  authorizeUrl(port, state) {
    const url = new URL(COMMAND_STUDIO_AUTH_URL)
    url.searchParams.set('callback', `http://127.0.0.1:${port}/callback`)
    url.searchParams.set('state', state)
    url.searchParams.set('mode', 'redirect')
    return url.toString()
  }

  stateMatches(attempt, supplied) {
    if (typeof supplied !== 'string') return false
    const expected = Buffer.from(attempt.state, 'utf8')
    const actual = Buffer.from(supplied, 'utf8')
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  }

  async start() {
    if (this.disposed) throw new Error('browser authorization manager is disposed')
    const run = () => this.startNow()
    const task = this.startQueue.then(run, run)
    this.startQueue = task.then(() => undefined, () => undefined)
    return task
  }

  async startNow() {
    if (this.disposed) throw new Error('browser authorization manager is disposed')
    const previous = this.active
    if (previous?.status === 'waiting') this.cancel(previous.id)
    else if (previous?.status === 'completing') this.retire(previous, 'cancelled', 'auth-cancelled')
    const state = this.randomBytesImpl(32).toString('base64url')
    const id = this.randomBytesImpl(16).toString('hex')
    const attempt = { id, state, status: 'waiting', pending: undefined, server: undefined, port: undefined,
      expiresAt: this.now() + this.ttlMs, ttlTimer: undefined, graceTimer: undefined, closed: false, errorCode: undefined }
    const server = this.createServer((request, response) => { void this.handle(attempt, request, response) })
    attempt.server = server
    await new Promise((resolve, reject) => {
      const onError = (error) => { server.off('listening', onListening); reject(error) }
      const onListening = () => {
        server.off('error', onError)
        const address = server.address()
        if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
          try { server.close() } catch { /* already closed */ }
          reject(new Error('browser authorization listener did not bind to IPv4 loopback'))
          return
        }
        attempt.port = address.port
        attempt.authorizeUrl = this.authorizeUrl(address.port, state)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(0, '127.0.0.1')
    }).catch((error) => { this.close(attempt); throw error })
    // dispose() may run while listen() is in flight. No attempt registered
    // after disposal may keep its server open.
    if (this.disposed) { this.close(attempt); throw new Error('browser authorization manager is disposed') }
    // The authorize URL is safe to expose; the callback content and state are not.
    this.active = attempt
    attempt.ttlTimer = setTimeout(() => this.expire(attempt), this.ttlMs)
    attempt.ttlTimer.unref?.()
    return { attemptId: id, authorizeUrl: attempt.authorizeUrl, expiresAt: attempt.expiresAt, status: attempt.status }
  }

  status(attemptId) {
    const attempt = this.active
    if (!attempt || attempt.id !== attemptId) return { status: 'unknown' }
    return { attemptId: attempt.id, status: attempt.status, expiresAt: attempt.expiresAt, ...(attempt.errorCode ? { code: attempt.errorCode } : {}) }
  }

  /**
   * Public state for the one attempt owned by this host. A settings view can
   * unmount and mount again while the user finishes signing in; this lets it
   * resume the same loopback listener instead of silently cancelling it.
   * The callback state travels only inside the already-exposed authorize URL
   * and is never returned as a separate field or logged.
   */
  current() {
    const attempt = this.active
    // An explicit cancel has already been acknowledged by the view that
    // issued it. A later mount should offer a fresh start, not a stale error
    // about a login attempt the user deliberately dismissed.
    if (!attempt || attempt.status === 'cancelled') return { status: 'unknown' }
    return {
      attemptId: attempt.id,
      status: attempt.status,
      expiresAt: attempt.expiresAt,
      ...(attempt.authorizeUrl ? { authorizeUrl: attempt.authorizeUrl } : {}),
      ...(attempt.errorCode ? { code: attempt.errorCode } : {}),
      ...(attempt.accountName ? { accountName: attempt.accountName } : {}),
    }
  }

  cancel(attemptId) {
    const attempt = this.active
    if (!attempt || attempt.id !== attemptId || attempt.status !== 'waiting') return false
    this.retire(attempt, 'cancelled', 'auth-cancelled', true)
    return true
  }

  retire(attempt, status, errorCode, keepStatusReadable = false) {
    attempt.pending = undefined
    attempt.status = status
    attempt.errorCode = errorCode
    this.close(attempt)
    if (this.active === attempt && !keepStatusReadable) this.active = undefined
  }

  dispose() {
    this.disposed = true
    const attempt = this.active
    if (!attempt) return
    // A completion already handed to onCredentials must not be reported as
    // succeeded after unload. Its live-current guard also refuses a late
    // credential write before the store is touched.
    if (['waiting', 'completing'].includes(attempt.status)) this.retire(attempt, 'cancelled', 'auth-cancelled')
    else { this.close(attempt); this.active = undefined }
  }

  expire(attempt) {
    if (this.active !== attempt || attempt.status !== 'waiting') return
    this.retire(attempt, 'expired', 'auth-expired', true)
  }

  clearTimers(attempt) {
    clearTimeout(attempt.ttlTimer)
    clearTimeout(attempt.graceTimer)
    attempt.ttlTimer = undefined
    attempt.graceTimer = undefined
  }

  close(attempt) {
    this.clearTimers(attempt)
    if (attempt.closed) return
    attempt.closed = true
    try { attempt.server?.close() } catch { /* already closed */ }
  }

  send(response, status, html, headers = {}) {
    response.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", Connection: 'close', ...headers,
    })
    response.end(html)
  }

  sendJson(response, status, value) {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', Connection: 'close',
    })
    response.end(JSON.stringify(value))
  }

  async readBody(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > BROWSER_AUTH_MAX_BODY_BYTES) {
        const error = new Error('callback body too large')
        error.code = 'too-large'
        throw error
      }
      chunks.push(bytes)
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  /** A credential-shaped form or legacy JSON object with every required field. */
  credentialFields(params) {
    const apiKey = params?.get?.('apiKey') ?? params?.apiKey
    const userId = params?.get?.('userId') ?? params?.userId
    const userName = params?.get?.('userName') ?? params?.userName
    const keyName = params?.get?.('keyName') ?? params?.keyName
    if ([apiKey, userId, userName, keyName].every((value) => typeof value === 'string' && value !== '')) {
      return { apiKey, userId, userName, keyName }
    }
    return undefined
  }

  acceptParams(attempt, params, response) {
    const suppliedState = typeof params?.get === 'function' ? params.get('state') : params?.state
    if (!this.stateMatches(attempt, suppliedState)) {
      this.send(response, 403, page('登录校验失败', 'state 不匹配，请回到 DSH 重新开始登录。'))
      return
    }
    const denied = typeof params?.get === 'function' ? params.get('error') : params?.error
    if (typeof denied === 'string' && denied !== '') {
      attempt.status = 'denied'
      attempt.errorCode = 'auth-denied'
      this.send(response, 200, page('登录已取消', '授权被拒绝，可以关闭此页面并回到 DSH。'))
      this.close(attempt)
      return
    }
    const credentials = this.credentialFields(params)
    if (credentials === undefined) {
      this.send(response, 400, page('登录回调不完整', '缺少凭据字段，请回到 DSH 重新开始或手动粘贴 API Key。'))
      return
    }
    if (attempt.pending) {
      this.send(response, 409, page('登录回调已使用', '请回到 DSH 查看登录状态。'))
      return
    }
    attempt.pending = credentials
    this.send(response, 303, '', { Location: `/callback/complete?state=${encodeURIComponent(attempt.state)}` })
    attempt.graceTimer = setTimeout(() => this.finish(attempt), this.landingGraceMs)
    attempt.graceTimer.unref?.()
  }

  async acceptPost(attempt, request, response) {
    const contentType = String(request.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    const json = contentType === 'application/json'
    if (!json && contentType !== 'application/x-www-form-urlencoded') {
      this.sendJson(response, 415, { success: false, error: 'Unsupported content type' })
      return
    }
    const declared = Number(request.headers?.['content-length'])
    if (Number.isFinite(declared) && declared > BROWSER_AUTH_MAX_BODY_BYTES) {
      this.sendJson(response, 413, { success: false, error: 'Payload too large' })
      return
    }
    let raw
    try { raw = await this.readBody(request) } catch (error) {
      this.sendJson(response, error?.code === 'too-large' ? 413 : 400,
        { success: false, error: error?.code === 'too-large' ? 'Payload too large' : 'Bad request' })
      return
    }
    if (!json) {
      // Studio's browser flow posts application/x-www-form-urlencoded. A 303
      // to /callback/complete lets the browser follow with GET and display the
      // human-readable "sign-in complete" page.
      this.acceptParams(attempt, new URLSearchParams(raw), response)
      return
    }
    let value
    try { value = JSON.parse(raw) } catch {
      this.sendJson(response, 400, { success: false, error: 'Invalid JSON' })
      return
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      this.sendJson(response, 400, { success: false, error: 'Missing required fields' })
      return
    }
    if (!this.stateMatches(attempt, value.state)) {
      this.sendJson(response, 403, { success: false, error: 'Invalid state token' })
      return
    }
    if (Object.hasOwn(value, 'error')) {
      attempt.status = 'denied'
      attempt.errorCode = 'auth-denied'
      this.sendJson(response, 200, { success: true })
      this.close(attempt)
      return
    }
    const credentials = this.credentialFields(value)
    if (credentials === undefined) {
      this.sendJson(response, 400, { success: false, error: 'Missing required fields' })
      return
    }
    if (attempt.pending) {
      this.sendJson(response, 409, { success: false, error: 'Callback already used' })
      return
    }
    attempt.pending = credentials
    this.sendJson(response, 200, { success: true })
    this.finish(attempt)
  }

  async handle(attempt, request, response) {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const origin = request.headers?.origin
      if (typeof origin === 'string' && AUTH_ORIGINS.has(origin)) {
        response.setHeader('Access-Control-Allow-Origin', origin)
        response.setHeader('Vary', 'Origin')
      }
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type')
      if (request.method === 'OPTIONS') {
        if (request.headers?.['access-control-request-private-network'] === 'true') {
          response.setHeader('Access-Control-Allow-Private-Network', 'true')
        }
        response.writeHead(204, { 'Cache-Control': 'no-store', Connection: 'close' })
        response.end()
        return
      }
      if (request.method !== 'GET' && request.method !== 'POST') {
        this.send(response, 405, page('请求方式不受支持', '请从 DSH 重新开始登录。'), { Allow: 'GET, POST, OPTIONS' })
        return
      }
      if (this.active !== attempt || attempt.closed) {
        this.send(response, 410, page('登录请求已结束', '请回到 DSH 重新开始登录。'))
        return
      }
      if (url.pathname === '/callback/complete') {
        if (request.method !== 'GET') {
          this.sendJson(response, 405, { success: false, error: 'Method not allowed. Use GET.' })
          return
        }
        if (!this.stateMatches(attempt, url.searchParams.get('state'))) {
          this.send(response, 403, page('登录校验失败', 'state 不匹配，请回到 DSH 重新开始登录。'))
          return
        }
        if (!attempt.pending) {
          this.send(response, 404, page('没有待处理的登录', '请回到 DSH 查看登录状态。'))
          return
        }
        this.send(response, 200, page('登录完成', '凭据已转交 DSH，请关闭此页面。'))
        this.finish(attempt)
        return
      }
      if (url.pathname !== '/callback') {
        this.send(response, 404, page('未找到', '此地址不是 DSH 登录回调。'))
        return
      }
      if (request.method === 'POST') {
        await this.acceptPost(attempt, request, response)
        return
      }
      // Keep accepting the older query-string callback for compatibility with
      // already deployed Studio pages; current Studio uses POST forms.
      this.acceptParams(attempt, url.searchParams, response)
    } catch {
      if (!response.headersSent) this.send(response, 500, page('登录回调处理失败', '请回到 DSH 重试或手动粘贴 API Key。'))
      else response.end()
    }
  }

  finish(attempt) {
    if (this.active !== attempt || attempt.status !== 'waiting' || !attempt.pending) return
    const credentials = attempt.pending
    attempt.pending = undefined
    clearTimeout(attempt.graceTimer)
    attempt.graceTimer = undefined
    attempt.status = 'completing'
    const current = () => !this.disposed && this.active === attempt && attempt.status === 'completing'
    void Promise.resolve().then(() => this.onCredentials(credentials, { isCurrent: current })).then(() => {
      if (!current()) return
      attempt.status = 'succeeded'
      attempt.accountName = credentials.userName
      this.close(attempt)
    }).catch((error) => {
      if (!current()) return
      attempt.status = 'failed'
      attempt.errorCode = safeErrorCode(error)
      this.close(attempt)
    })
  }
}
