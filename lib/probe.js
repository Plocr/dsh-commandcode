/**
 * Route probing — one real request per written route.
 *
 * Why this exists. The harness's LLM adapter does not surface an HTTP status:
 * a 404, a 403 and a ten-second TCP connect timeout all arrive as a `PI_AI_ERROR`
 * with a message, and two of the three are indistinguishable by text. So every
 * check this plugin could make *downstream* of the adapter is a guess, and the
 * card could only ever say "the settings write succeeded" — which is what it
 * said while every Claude request was answering `404 Not found. Check the docs
 * for available routes.` for a month.
 *
 * A probe is the one mechanism available to a config-only plugin that can tell
 * those apart: it issues the smallest request each protocol accepts, on the URL
 * that protocol's own SDK builds, and records the status, the latency and the
 * answer's own words. It reports; it never throws, never blocks a sync and
 * never replaces what the harness will really send.
 *
 * Everything here is pure except `probeRoutes`, which takes the fetch
 * implementation as an argument so tests can drive a stub.
 */

import { routeProtocol, routeRequestURL } from './catalog.js'
import { deadline, abortable } from './cancellation.js'

/** The smallest request each protocol accepts, and how it authenticates. */
const SHAPES = {
  'openai-completions': {
    headers: (key) => ({ authorization: `Bearer ${key}`, accept: 'application/json' }),
    body: (model, options = {}) => {
      const body = { model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 16, stream: false }
      if (options.effort !== undefined && options.effort !== 'off') {
        body.reasoning_effort = options.effortWire ?? options.effort
      }
      return body
    },
  },
  'anthropic-messages': {
    // The Anthropic client authenticates with `x-api-key`; Command Code's edge
    // also reads `Authorization`, and states that in its 401, so both are sent.
    headers: (key) => ({
      'x-api-key': key,
      authorization: `Bearer ${key}`,
      'anthropic-version': '2023-06-01',
      accept: 'application/json',
    }),
    body: (model, options = {}) => {
      const body = { model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] }
      if (options.effort !== undefined) {
        if (options.effort === 'off') {
          body.thinking = { type: 'disabled' }
        } else if (options.adaptiveThinking === true) {
          const mapped = ['low', 'medium', 'high'].includes(options.effortWire) ? options.effortWire
            : options.effort === 'minimal' || options.effort === 'low' ? 'low'
              : options.effort === 'medium' ? 'medium' : 'high'
          body.thinking = { type: 'adaptive', display: 'summarized' }
          body.output_config = { effort: mapped }
        } else {
          body.thinking = { type: 'enabled', budget_tokens: 1024 }
        }
      }
      return body
    },
  },
  'openai-responses': {
    headers: (key) => ({ authorization: `Bearer ${key}`, accept: 'application/json' }),
    body: (model, options = {}) => {
      const body = { model, input: 'ping', max_output_tokens: 16, stream: false }
      if (options.effort !== undefined) {
        body.reasoning = { effort: options.effort === 'off' ? 'none' : options.effortWire ?? options.effort }
      }
      return body
    },
  },
}

/** The request one route's protocol expects. */
export function probeRequest({ route, model, key, effort, effortWire, adaptiveThinking }) {
  const shape = SHAPES[routeProtocol(route)]
  if (shape === undefined) throw new TypeError(`no probe shape for route ${JSON.stringify(route)}`)
  return {
    headers: { ...shape.headers(key), 'content-type': 'application/json' },
    body: JSON.stringify(shape.body(model, { effort, effortWire, adaptiveThinking })),
  }
}

/**
 * Turn one HTTP answer into a verdict the card can render.
 *
 * The body is kept because it is where these gateways say what they mean
 * (`MODEL_NOT_IN_PLAN: …`, `… is not a registered API route`), and truncated
 * because it is a diagnostic rather than a payload.
 */
export function describeAnswer({ route, key, model, url, status, ms, text }) {
  return {
    route,
    key,
    model,
    url,
    ok: status >= 200 && status < 300,
    status,
    ms,
    detail: String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
  }
}

const rec = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
const nonNegative = (value) => {
  const number = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : undefined
  return Number.isFinite(number) && number >= 0 ? number : undefined
}
const firstNumber = (...values) => values.map(nonNegative).find((value) => value !== undefined)

/**
 * Token usage in one response payload, normalized across protocols. Returns
 * undefined when the gateway did not state any count; a missing usage object
 * is not a zero-token response.
 */
export function usageOfPayload(route, payload) {
  const body = rec(payload)
  if (body === undefined) return undefined
  const usage = rec(body.usage)
    ?? rec(body.response?.usage)
    ?? rec(body.message?.usage)
  if (usage === undefined) return undefined
  const inputTokens = firstNumber(usage.input_tokens, usage.prompt_tokens)
  const outputTokens = firstNumber(usage.output_tokens, usage.completion_tokens)
  let totalTokens = firstNumber(usage.total_tokens)
  if (totalTokens === undefined && inputTokens !== undefined && outputTokens !== undefined) {
    totalTokens = inputTokens + outputTokens
  }
  // OpenAI Chat spells cached input tokens as `prompt_tokens_details.cached_tokens`
  // while Responses spells the same count as
  // `input_tokens_details.cached_tokens`. Missing the Responses reading made a
  // cache-heavy call look as if it had no cached tokens at all.
  const cacheReadTokens = firstNumber(
    usage.cache_read_input_tokens,
    usage.prompt_tokens_details?.cached_tokens,
    usage.input_tokens_details?.cached_tokens,
  )
  const cacheWriteTokens = firstNumber(usage.cache_creation_input_tokens)
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined
    && cacheReadTokens === undefined && cacheWriteTokens === undefined) return undefined
  return Object.fromEntries(Object.entries({ inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens })
    .filter(([, value]) => value !== undefined))
}

/**
 * Merge streaming usage fragments. Anthropic reports input tokens on
 * `message_start` and the final output count on `message_delta`; OpenAI and
 * Responses send one final usage object. A later value replaces the earlier
 * value for the same field, rather than adding both snapshots together.
 */
export function mergeUsage(previous, next) {
  if (previous === undefined) return next
  if (next === undefined) return previous
  const merged = {
    inputTokens: next.inputTokens ?? previous.inputTokens,
    outputTokens: next.outputTokens ?? previous.outputTokens,
    cacheReadTokens: next.cacheReadTokens ?? previous.cacheReadTokens,
    cacheWriteTokens: next.cacheWriteTokens ?? previous.cacheWriteTokens,
  }
  merged.totalTokens = next.totalTokens
    ?? (merged.inputTokens !== undefined && merged.outputTokens !== undefined
      ? merged.inputTokens + merged.outputTokens : previous.totalTokens)
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined))
}

/** Walk an SSE body and merge every usage fragment it carries. */
export function usageOfEventStream(route, text) {
  let usage
  for (const frame of String(text ?? '').split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
      .trim()
    if (data === '' || data === '[DONE]') continue
    try {
      usage = mergeUsage(usage, usageOfPayload(route, JSON.parse(data)))
    } catch { /* a non-JSON frame is diagnosed elsewhere; it carries no usage */ }
  }
  return usage
}

function usageOfText(route, text) {
  try {
    return usageOfPayload(route, JSON.parse(text))
  } catch {
    return usageOfEventStream(route, text)
  }
}

/**
 * Probe every written route, in parallel.
 *
 * One route's failure never affects another's, and a probe that could not even
 * be attempted (no credential, nothing to send) comes back as `skipped` with
 * the reason rather than as a failure — the sync it belongs to already
 * succeeded, and saying otherwise would be a lie about which thing broke.
 *
 * Each route is probed with the credential *it* names (`target.apiKey`), never
 * a shared one: a route the reader pointed at another gateway must not be sent
 * a key that was issued for this one. The top-level `apiKey` is only the
 * fallback for a caller whose routes all share a credential.
 *
 * Redirects are reported, not followed. A fetch redirect drops `Authorization`
 * across origins but forwards any other header, and a probe's `x-api-key` is
 * exactly such a header.
 *
 * @param request - `{ targets, apiKey, signal, timeoutMs, fetch }`. `targets` is
 *   one `{ route, key, baseURL, model, apiKey? }` per written route.
 * @returns one verdict per target, in the order given.
 */
export async function probeRoutes({ targets, apiKey, signal, timeoutMs = 30_000, fetch: doFetch } = {}) {
  const list = Array.isArray(targets) ? targets : []
  const send = doFetch ?? globalThis.fetch
  // A route that names a blank credential has not named one: `''` is how a
  // settings form stores a cleared field. Treat whitespace the same way and
  // let the shared top-level key apply; a blank shared key is still no key.
  const nonBlank = (value) => typeof value === 'string' && value.trim() !== '' ? value : undefined
  return Promise.all(list.map(async (target) => {
    if (signal?.aborted) return { route: target.route, key: target.key, model: target.model, requests: 0, skipped: 'cancelled' }
    const credential = nonBlank(target.apiKey) ?? nonBlank(apiKey)
    const clean = (value) => {
      let text = String(value ?? '')
      const secrets = [credential, ...Object.entries(target.headers ?? {}).filter(([name]) => /auth|key|token|secret/i.test(name)).map(([, value]) => value)]
      for (const secret of secrets) if (typeof secret === 'string' && secret) text = text.split(secret).join('[redacted]')
      return text.replace(/\s+/g, ' ').slice(0, 300)
    }
    if (credential === undefined) {
      return { route: target.route, key: target.key, model: target.model, requests: 0, skipped: 'no-credential' }
    }
    let url
    let request
    try {
      url = routeRequestURL(target.route, target.baseURL)
      request = probeRequest({ route: target.route, model: target.model, key: credential })
    } catch (error) {
      return {
        route: target.route,
        key: target.key,
        model: target.model,
        requests: 0,
        skipped: 'malformed',
        detail: clean(error instanceof Error ? error.message : String(error)),
      }
    }
    const started = Date.now()
    const operation = deadline(timeoutMs, signal)
    try {
      const response = await abortable(send(url, { method: 'POST', headers: { ...target.headers, ...request.headers }, body: request.body, signal: operation.signal, redirect: 'manual' }), operation.signal)
      // A stub, a 204 and a body-less answer are all legitimate: the verdict is
      // about the status, and the text is only there to quote the gateway.
      const text = typeof response.text === 'function' ? await abortable(response.text(), operation.signal) : ''
      const usage = usageOfText(target.route, text)
      return {
        ...describeAnswer({
        route: target.route,
        key: target.key,
        model: target.model,
        url,
        status: Number(response.status),
        ms: Date.now() - started,
        text: clean(text),
        }),
        requests: 1,
        ...usage === undefined ? {} : { usage },
      }
    } catch (error) {
      const ms = Date.now() - started
      // A cancelled probe is not a broken route: the plugin was unloaded or the
      // reader moved on, and drawing that as a failure would be a false alarm.
      if (signal?.aborted) return { route: target.route, key: target.key, model: target.model, requests: 1, skipped: 'cancelled' }
      const failure = error?.cause ?? error
      return {
        route: target.route,
        key: target.key,
        model: target.model,
        url,
        ok: false,
        status: null,
        ms,
        requests: 1,
        detail: clean(failure?.message ?? error?.message ?? error),
        error: { kind: operation.signal.reason?.name === 'TimeoutError' || ms >= timeoutMs ? 'timeout' : 'network', message: clean(failure?.message ?? error?.message ?? error) },
      }
    } finally { operation.release() }
  }))
}
