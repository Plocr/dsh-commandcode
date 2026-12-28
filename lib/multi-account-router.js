/**
 * Composite multi-account stream router prototype (post-0.15, isolated).
 *
 * Wraps the pure account pool with a DSH StreamChunk-shaped boundary:
 *   select once per upstream attempt -> resolve only that account's key ->
 *   stream upstream -> classify account failures -> optionally fail over ONLY
 *   when no visible output has been emitted and the failure is an explicit
 *   account rejection (RATE_LIMIT / QUOTA / AUTH).
 *
 * It is NOT registered with the host llm service, changes no global route
 * credential and exposes no UI in this prototype. The caller supplies the
 * upstream attempt stream; this module never fetches on its own and never
 * stores a credential value beyond the active attempt.
 */

import { AccountPoolError, classifyFailure } from './account-pool.js'
import { redactText } from './redaction.js'

export const MULTI_ACCOUNT_ROUTE_ID = 'commandcode-pool'
/** The composite route never asks the host retry coordinator to replay a step. */
export const MULTI_ACCOUNT_RETRY_POLICY = Object.freeze({
  mode: 'normal',
  maxRetries: 0,
  retryableCodes: Object.freeze(['MULTI_ACCOUNT_NO_HOST_RETRY']),
  backoff: Object.freeze({ initialDelayMs: 500, maxDelayMs: 500, jitterRatio: 0 }),
})

const POOL_ERROR_CODES = Object.freeze({
  'no-eligible-account': 'NO_ELIGIBLE_ACCOUNT',
  'no-available-account': 'NO_AVAILABLE_ACCOUNT',
  'all-exhausted': 'ALL_ACCOUNTS_EXHAUSTED',
  'all-unauthorized': 'ALL_ACCOUNTS_UNAUTHORIZED',
  'global-unavailable': 'MODEL_ROUTE_UNAVAILABLE',
  'model-unavailable': 'MODEL_UNAVAILABLE',
})

function finishError(failure) {
  return { type: 'finish', reason: { kind: 'error', failure } }
}

function finishAborted(message = 'Request aborted') {
  return { type: 'finish', reason: { kind: 'aborted', failure: { message, code: 'ABORTED' } } }
}

function redactedErrorMessage(value, secret, fallback) {
  return redactText(value === undefined ? fallback : value, secret === undefined ? [] : [secret], { limit: 300 })
}

function safeFailure(failure, secret) {
  const code = typeof failure?.code === 'string' && failure.code !== '' ? failure.code : 'UNKNOWN'
  const status = Number.isInteger(failure?.status) ? failure.status : undefined
  return {
    message: redactedErrorMessage(failure?.message, secret, 'Upstream request failed'),
    code,
    ...status === undefined ? {} : { status },
  }
}

function failureFromThrown(error, secret) {
  const code = typeof error?.code === 'string' && error.code !== ''
    ? error.code
    : typeof error?.name === 'string' && error.name !== '' ? error.name : 'TRANSPORT'
  const status = Number.isInteger(error?.status) ? error.status : undefined
  return {
    message: redactedErrorMessage(error instanceof Error ? error.message : String(error), secret, 'Upstream request failed'),
    code,
    ...status === undefined ? {} : { status },
  }
}

function sanitizedFinish(chunk, secret) {
  const reason = chunk?.reason !== null && typeof chunk?.reason === 'object' ? chunk.reason : undefined
  const kinds = new Set(['stop', 'tool-calls', 'max-tokens', 'aborted', 'error'])
  if (reason === undefined || !kinds.has(reason.kind)) {
    return finishError({ message: 'Upstream returned an invalid finish reason', code: 'INVALID_RESPONSE' })
  }
  if (reason.kind === 'error' && reason.failure !== null && typeof reason.failure === 'object') {
    return { type: 'finish', reason: { kind: 'error', failure: safeFailure(reason.failure, secret) } }
  }
  if (reason.failure !== null && typeof reason.failure === 'object') {
    return { type: 'finish', reason: { kind: reason.kind, failure: safeFailure(reason.failure, secret) } }
  }
  return { type: 'finish', reason: { kind: reason.kind } }
}

/** True only for explicit account rejections accepted by the pool classifier. */
function reportAccountFailure(pool, requestId, failure) {
  if (failure === undefined || failure === null || typeof failure !== 'object') return false
  try {
    pool.reportFailure(requestId, {
      ...typeof failure.code === 'string' ? { failureCode: failure.code } : {},
      ...Number.isInteger(failure.status) ? { status: failure.status } : {},
    })
    // Confirm the classification is an account-level rejection rather than
    // an unsupported transient/server failure (reportFailure throws for those).
    classifyFailure({
      ...typeof failure.code === 'string' ? { failureCode: failure.code } : {},
      ...Number.isInteger(failure.status) ? { status: failure.status } : {},
    })
    return true
  } catch (error) {
    if (error instanceof AccountPoolError && error.code === 'unsupported-failure') return false
    return false
  }
}

function poolFailure(error) {
  const code = error instanceof AccountPoolError ? POOL_ERROR_CODES[error.code] ?? 'ACCOUNT_ROUTING_FAILED' : 'ACCOUNT_ROUTING_FAILED'
  const message = error instanceof Error ? error.message : 'Account routing failed'
  return finishError({ message: redactText(message, [], { limit: 300 }), code })
}

/**
 * @param {object} input
 * @param {object} input.pool - createAccountPool() result.
 * @param {(credentialRef: string) => Promise<string|undefined>} input.resolveApiKey
 * @param {(attempt: object) => AsyncIterable<object>} input.streamUpstream
 *   Called once per selected account attempt with `{ request, account, apiKey,
 *   requestId, attempt, signal }`. It must yield DSH StreamChunk values ending
 *   in one `finish` chunk; this module does not call any network API itself.
 * @param {string} [input.providerId]
 * @param {string} [input.instanceId]
 * @param {number} [input.maxAttempts] - bounded by the current account count.
 */
export function createMultiAccountRouter(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('router options must be an object')
  const { pool, resolveApiKey, streamUpstream } = input
  if (!pool || typeof pool.select !== 'function' || typeof pool.reportFailure !== 'function'
    || typeof pool.list !== 'function') throw new TypeError('router requires an account pool')
  if (typeof resolveApiKey !== 'function') throw new TypeError('router requires resolveApiKey(credentialRef)')
  if (typeof streamUpstream !== 'function') throw new TypeError('router requires streamUpstream(attempt)')
  if (input.maxAttempts !== undefined && (!Number.isInteger(input.maxAttempts) || input.maxAttempts <= 0)) {
    throw new TypeError('maxAttempts must be a positive integer when supplied')
  }
  const providerId = typeof input.providerId === 'string' && input.providerId !== '' ? input.providerId : MULTI_ACCOUNT_ROUTE_ID
  let counter = 0
  const prefix = typeof input.instanceId === 'string' && input.instanceId !== ''
    ? input.instanceId : `multi-account-${Date.now().toString(36)}`
  const nextRequestId = () => `${prefix}-${++counter}`

  async function* stream(options = {}) {
    if (options === null || typeof options !== 'object') {
      yield finishError({ message: 'Request options must be an object', code: 'INVALID_REQUEST' })
      return
    }
    if (options.provider !== undefined && options.provider !== providerId) {
      yield finishError({ message: 'This composite route only serves its registered provider id', code: 'UNSUPPORTED_PROVIDER' })
      return
    }
    const model = typeof options.model === 'string' ? options.model.trim() : ''
    if (model === '') {
      yield finishError({ message: 'A non-empty model id is required', code: 'INVALID_REQUEST' })
      return
    }
    const signal = options.signal
    const accountCount = pool.list().length
    const cap = input.maxAttempts ?? accountCount
    const maxAttempts = Math.max(1, Math.min(cap, Math.max(1, accountCount)))
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal?.aborted) {
        yield finishAborted()
        return
      }
      const requestId = nextRequestId()
      let selection
      try {
        selection = pool.select({ model, requestId })
      } catch (error) {
        yield poolFailure(error)
        return
      }
      const account = selection.account
      let apiKey
      try {
        apiKey = await resolveApiKey(account.credentialRef)
      } catch {
        apiKey = undefined
      }
      if (typeof apiKey !== 'string' || apiKey.trim() === '' || /[\u0000-\u001f\u007f]/.test(apiKey)) {
        yield finishError({
          message: `Selected account "${account.label}" has no usable credential for reference "${account.credentialRef}"`,
          code: 'MISSING_CREDENTIAL',
        })
        return
      }
      let emitted = false
      let terminalSent = false
      let receivedFinish = false
      let failover = false
      const pendingUsage = []
      try {
        const upstream = streamUpstream({ request: options, account, apiKey, requestId, attempt, signal })
        if (!upstream || typeof upstream[Symbol.asyncIterator] !== 'function') {
          throw new TypeError('streamUpstream must return an async iterable')
        }
        for await (const chunk of upstream) {
          if (signal?.aborted) {
            terminalSent = true
            yield finishAborted()
            return
          }
          if (chunk === null || typeof chunk !== 'object' || typeof chunk.type !== 'string') {
            throw new TypeError('upstream yielded an invalid stream chunk')
          }
          if (chunk.type === 'usage') {
            pendingUsage.push(chunk)
            continue
          }
          if (chunk.type === 'finish') {
            receivedFinish = true
            const failure = chunk.reason?.kind === 'error' ? chunk.reason.failure : undefined
            const rejected = chunk.reason?.kind === 'error'
              ? reportAccountFailure(pool, requestId, failure)
              : false
            if (rejected && !emitted && !signal?.aborted && attempt < maxAttempts) {
              // No visible output was observed and the failure is an explicit
              // account rejection: discard pending usage from the failed attempt
              // and choose the next ready account in a fresh attempt.
              failover = true
              apiKey = undefined
              break
            }
            for (const usageChunk of pendingUsage) yield usageChunk
            terminalSent = true
            yield sanitizedFinish(chunk, apiKey)
            return
          }
          if (chunk.type !== 'usage') emitted = true
          yield chunk
        }
        if (failover) continue
        if (!receivedFinish) {
          terminalSent = true
          yield finishError({ message: 'Upstream stream ended without a finish chunk', code: 'INCOMPLETE_STREAM' })
          return
        }
      } catch (error) {
        if (terminalSent) return
        if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
          terminalSent = true
          yield finishAborted()
          return
        }
        const failure = failureFromThrown(error, apiKey)
        const rejected = reportAccountFailure(pool, requestId, failure)
        if (rejected && !emitted && attempt < maxAttempts) continue
        terminalSent = true
        yield finishError(failure)
        return
      } finally {
        apiKey = undefined
      }
      if (failover) continue
      return
    }
    yield finishError({ message: 'All eligible accounts failed before completing the response', code: 'ALL_ACCOUNTS_FAILED' })
  }

  return {
    providerId,
    retryPolicy: MULTI_ACCOUNT_RETRY_POLICY,
    stream,
  }
}

