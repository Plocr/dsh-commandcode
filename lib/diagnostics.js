import { probeRequest, probeRoutes, usageOfPayload, mergeUsage } from './probe.js'
import { routeRequestURL } from './catalog.js'
import { deadline, abortable } from './cancellation.js'
import { redactText, sensitiveHeaderValues } from './redaction.js'

export const DIAGNOSTIC_MODES = ['connection', 'stream', 'tools']
export const routeForProtocol = (api) => ({ 'openai-completions': 'openai', 'openai-responses': 'responses', 'anthropic-messages': 'anthropic' })[api]
const MAX_BYTES = 1024 * 1024
const TOOL = 'diagnostic_ping'
const QUOTA_WORDING = /insufficient[_ -]?quota|quota[_ -]?(?:exhausted|exceeded|limit)|exceeded (?:your )?(?:current )?quota|credit balance|out of credits|insufficient[_ -]?(?:balance|credits?)|billing[_ -]?(?:hard[_ -]?)?limit/
const QUOTA_CODE = /^(?:account[_ -]?quota|quota|insufficient[_ -]?quota|quota[_ -]?(?:exhausted|exceeded|limit)|billing[_ -]?(?:hard[_ -]?)?limit(?:[_ -]?reached)?)$/

/**
 * Whether a provider error code unambiguously names exhausted quota. Used by
 * both the diagnostic classifier and the account usage reader (which extracts
 * only this boolean from a bounded 429 body).
 */
export function isQuotaCode(value) {
  if (typeof value !== 'string') return false
  return QUOTA_CODE.test(value.trim().toLowerCase())
}

/** Whether text carries known quota-exhaustion wording (not an arbitrary error). */
export function isQuotaWording(value) {
  return QUOTA_WORDING.test(String(value ?? '').toLowerCase())
}

/**
 * Turn a diagnostic answer into a stable verdict. A 400 about an unknown
 * reasoning parameter is not the same fact as a wrong credential or a bad
 * model id, and the UI should be able to say which one it observed.
 */
export function classifyDiagnostic({ ok = false, status, detail, text, code } = {}) {
  if (ok) return 'accepted'
  if (code === 'timeout') return 'timeout'
  if (code === 'cancelled') return 'cancelled'
  if (code === 'stream-corrupt') return 'stream-corrupt'
  if (code === 'diagnostic-failed' || code === 'network-error') return 'network'
  if (isQuotaCode(code)) return 'quota-exhausted'
  const message = String(text ?? detail ?? '').toLowerCase()
  const quota = isQuotaWording(message)
  if (status === 401) return 'credential-invalid'
  if (status === 402) return 'quota-exhausted'
  if (status === 403) return quota ? 'quota-exhausted' : 'permission-denied'
  if (status === 429) return quota ? 'quota-exhausted' : 'rate-limited'
  if (status === 404) return 'not-found'
  if (status === 400 || status === 422) {
    if (/reasoning|effort|thinking|unsupported.?parameter|invalid.?value/.test(message)) return 'effort-rejected'
    if (/model.*(?:not found|not available|not supported|does not exist)|model_not_found|not in plan/.test(message)) return 'model-unavailable'
    return 'request-rejected'
  }
  return status === undefined ? 'network' : 'failed'
}

function sseData(frame) {
  return frame.split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n')
    .trim()
}

const FRAME_BOUNDARY = /\r?\n\r?\n/g

/** The next blank-line boundary of a server-sent event, or undefined. */
function frameBoundary(text, from) {
  FRAME_BOUNDARY.lastIndex = from
  const match = FRAME_BOUNDARY.exec(text)
  return match === null ? undefined : { index: match.index, length: match[0].length }
}

/**
 * Incremental SSE frame splitter.
 *
 * Network chunks do not respect frame boundaries: a usage frame can arrive
 * split across two reads, and a heartbeat comment can arrive between
 * `finish_reason` and the trailing usage chunk. The reader therefore buffers
 * the unterminated tail and hands `onFrame` only complete frames (and, from
 * `end()`, the final unterminated frame with `complete: false`).
 *
 * Scanning resumes three characters before the previous tail because a
 * `\r\n\r\n` separator can straddle the chunk boundary. Every byte is
 * examined a constant number of times, instead of re-splitting and
 * re-parsing the entire response for every chunk (which was O(n²) and spent
 * seconds on a 1 MiB stream).
 */
function createFrameReader(onFrame, onTail) {
  let buffer = ''
  let consumed = 0
  let scanFrom = 0
  return {
    push(chunk) {
      if (consumed > 0) {
        buffer = buffer.slice(consumed)
        scanFrom = Math.max(0, scanFrom - consumed)
        consumed = 0
      }
      buffer += chunk
      let boundary
      while ((boundary = frameBoundary(buffer, scanFrom)) !== undefined) {
        onFrame(buffer.slice(consumed, boundary.index), true)
        consumed = boundary.index + boundary.length
        scanFrom = consumed
      }
      scanFrom = Math.max(consumed, buffer.length - 3)
      // Some servers omit the final blank line (or flush a frame line by
      // line). Look at a newline-terminated tail for state detection without
      // consuming it: a later chunk may still complete the same frame, and
      // applying the same usage/terminal frame twice is idempotent.
      if (onTail !== undefined) {
        const tail = buffer.slice(consumed)
        if (tail !== '' && tail.endsWith('\n')) onTail(tail)
      }
    },
    end() {
      const frame = buffer.slice(consumed)
      buffer = ''
      consumed = 0
      scanFrom = 0
      if (frame !== '') onFrame(frame, false)
    },
  }
}

/**
 * What one complete SSE frame says about termination. `conclusive` means no
 * usage can arrive after this frame; an OpenAI `finish_reason` is terminal but
 * not conclusive, because the optional usage chunk follows it. Invalid JSON is
 * ignored here; `streamOutcome` diagnoses it after the body is read.
 */
function applyStreamState(state, route, frame) {
  const data = sseData(frame)
  if (data === '') return
  if (data === '[DONE]') {
    state.terminal = true
    state.conclusive = true
    return
  }
  let payload
  try { payload = JSON.parse(data) } catch { return }
  if (payload === null || typeof payload !== 'object') return
  state.usage = mergeUsage(state.usage, usageOfPayload(route, payload))
  if (['message_stop', 'response.completed', 'response.failed', 'response.incomplete', 'error'].includes(payload.type)) {
    state.terminal = true
    state.conclusive = true
  }
  if (payload.choices?.some((choice) => typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0)) {
    state.terminal = true
  }
}

const partialTexts = new WeakMap()

function attachPartialText(error, text) {
  if (error === null || (typeof error !== 'object' && typeof error !== 'function')) return
  partialTexts.set(error, text)
  try {
    Object.defineProperty(error, 'diagnosticText', { value: text, configurable: true, enumerable: false })
  } catch { /* an immutable abort reason still has the WeakMap copy */ }
}

function partialTextOf(error) {
  if (error === null || typeof error !== 'object') return undefined
  if (typeof error.diagnosticText === 'string') return error.diagnosticText
  return partialTexts.get(error)
}

/**
 * Read at most 1 MiB. A stream stops at a complete terminal frame instead of
 * waiting for a socket the server keeps open. When an OpenAI stream asked for
 * `stream_options.include_usage`, a finish_reason-only frame gets one short
 * 250ms grace to receive the trailing usage chunk; a server that sends no such
 * chunk still finishes promptly.
 */
async function limitedText(response, signal, { stream = false, awaitUsage = false, route = 'openai' } = {}) {
  if (!response.body?.getReader) {
    const text = await abortable(response.text(), signal)
    if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('diagnostic response exceeded 1 MiB')
    return text
  }
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let text = '', bytes = 0, drain
  const state = { terminal: false, conclusive: false, usage: undefined }
  const frames = stream
    ? createFrameReader(
      (frame) => applyStreamState(state, route, frame),
      (tail) => applyStreamState(state, route, tail),
    )
    : undefined
  try {
    while (true) {
      let step
      try {
        step = await abortable(reader.read(), drain === undefined ? signal : drain.signal)
      } catch (error) {
        // The short drain window may lose a race with the overall request
        // deadline. We already saw a terminal frame, so return what we have
        // rather than turning a complete diagnostic into a timeout. A caller
        // abort or the overall deadline is still propagated so the caller can
        // report `cancelled`/`timeout` (with the partial state attached).
        if (drain !== undefined && drain.signal.reason?.name === 'TimeoutError') break
        throw error
      }
      const { done, value } = step
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BYTES) throw new Error('diagnostic response exceeded 1 MiB')
      const chunk = decoder.decode(value, { stream: true })
      text += chunk
      if (stream) {
        frames.push(chunk)
        if (state.terminal) {
          if (!awaitUsage || state.usage !== undefined || state.conclusive) break
          // `finish_reason` is terminal but not conclusive. Keep reading
          // complete frames (usage may be split, heartbeats may sit in
          // between) for one fixed 250ms window from that frame.
          if (drain === undefined) drain = deadline(250, signal)
        }
      }
    }
    return text + decoder.decode()
  } catch (error) {
    // A cancel/timeout can land after the stream has already delivered usage,
    // a terminal frame or several events. Hand the bytes read so far to the
    // caller so those measurements survive the error.
    attachPartialText(error, text + decoder.decode())
    throw error
  } finally {
    drain?.release()
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function toolRequest(route, body) {
  const schema = { type: 'object', properties: {}, additionalProperties: false }
  const description = 'A diagnostic-only ping. Call this tool once with empty arguments. It will not be executed.'
  if (route === 'anthropic') {
    body.tools = [{ name: TOOL, description, input_schema: schema }]
    body.tool_choice = { type: 'tool', name: TOOL }
  } else if (route === 'responses') {
    body.tools = [{ type: 'function', name: TOOL, description, parameters: schema }]
    body.tool_choice = { type: 'function', name: TOOL }
  } else {
    body.tools = [{ type: 'function', function: { name: TOOL, description, parameters: schema } }]
    body.tool_choice = { type: 'function', function: { name: TOOL } }
  }
}

function receivedTool(route, payload) {
  if (route === 'anthropic') return payload?.content?.some((part) => part.type === 'tool_use' && part.name === TOOL && part.input && typeof part.input === 'object' && !Array.isArray(part.input) && Object.keys(part.input).length === 0) === true
  const calls = route === 'responses' ? payload?.output : payload?.choices?.[0]?.message?.tool_calls
  return Array.isArray(calls) && calls.some((call) => {
    const name = route === 'responses' ? call.name : call.function?.name
    const args = route === 'responses' ? call.arguments : call.function?.arguments
    if (name !== TOOL) return false
    try { const value = JSON.parse(args); return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0 }
    catch { return false }
  })
}

function streamOutcome(route, text, { tolerant = false } = {}) {
  let events = 0, terminal = false, content = false, failed = false, usage
  const consume = (frame, complete) => {
    const data = sseData(frame)
    if (data === '[DONE]') { terminal = true; return }
    if (!data) return
    let payload
    try { payload = JSON.parse(data) } catch {
      // A complete frame must be valid JSON; the trailing, unterminated frame
      // is tolerated because the connection may have closed mid-frame (or a
      // server may omit the final blank line).
      if (complete && !tolerant) {
        const error = new Error('invalid JSON in diagnostic event stream')
        error.code = 'STREAM_CORRUPT'
        throw error
      }
      return
    }
    if (payload === null || typeof payload !== 'object') return
    events++
    usage = mergeUsage(usage, usageOfPayload(route, payload))
    const type = payload.type
    if (type === 'message_stop' || type === 'response.completed') terminal = true
    if (payload.choices?.some((choice) => typeof choice.finish_reason === 'string' && choice.finish_reason)) terminal = true
    if (type === 'error' || type === 'response.failed' || type === 'response.incomplete' || payload.error) failed = true
    if (payload.choices?.some((choice) => choice.delta?.content || choice.delta?.reasoning_content || choice.delta?.tool_calls)
      || type === 'content_block_delta' || type === 'response.output_text.delta' || type === 'response.reasoning_text.delta') content = true
  }
  const reader = createFrameReader(consume)
  reader.push(String(text ?? ''))
  reader.end()
  return { events, terminal, content, failed, usage }
}

/** Exactly one explicit diagnostic request; tools are inspected, never executed. */
export async function diagnoseModel(target) {
  const { route, mode = 'connection', signal, apiKey, timeoutMs = 30000 } = target
  if (!DIAGNOSTIC_MODES.includes(mode)) throw new TypeError('unknown diagnostic mode')
  if (!apiKey) throw new Error('no credential configured for this model route')
  const effortInfo = target.effort === undefined ? {} : {
    effort: target.effort,
    effortWire: target.effortWire === undefined || target.effortWire === null ? null : String(target.effortWire),
  }
  const clean = (value) => {
    return redactText(value, [apiKey, ...sensitiveHeaderValues(target.headers)], { limit: 300 })
  }
  if (mode === 'connection') {
    const [result] = await probeRoutes({ targets: [target], signal, timeoutMs, fetch: target.fetch })
    return {
      ...result,
      route: result.route ?? route,
      detail: clean(result.detail),
      mode,
      requests: result.requests ?? (result.skipped === undefined ? 1 : 0),
      scope: 'HTTP connectivity only',
      classification: classifyDiagnostic(result),
      ...effortInfo,
    }
  }
  const operation = deadline(timeoutMs, signal)
  const started = Date.now()
  let dispatched = 0
  try {
    operation.signal.throwIfAborted()
    const request = probeRequest({
      route, model: target.model, key: apiKey,
      effort: target.effort, effortWire: target.effortWire, adaptiveThinking: target.adaptiveThinking === true,
    })
    const body = JSON.parse(request.body)
    const explicitEffort = target.effort !== undefined && target.effort !== 'off'
    const budget = explicitEffort ? (route === 'anthropic' && target.adaptiveThinking !== true ? 2048 : 1024) : 256
    if (route === 'responses') body.max_output_tokens = budget
    else body.max_tokens = budget
    body.stream = mode === 'stream'
    if (mode === 'tools') toolRequest(route, body)
    if (mode === 'stream' && route === 'openai') {
      body.stream_options = { ...body.stream_options, include_usage: true }
    }
    operation.signal.throwIfAborted()
    dispatched = 1
    const response = await abortable((target.fetch ?? fetch)(routeRequestURL(route, target.baseURL), {
      method: 'POST', redirect: 'manual', headers: { ...target.headers, ...request.headers,
        accept: mode === 'stream' ? 'text/event-stream' : 'application/json' },
      body: JSON.stringify(body), signal: operation.signal,
    }), operation.signal)
    const text = await limitedText(response, operation.signal, {
      stream: mode === 'stream',
      awaitUsage: mode === 'stream' && route === 'openai',
      route,
    })
    const status = Number(response.status)
    if (!(status >= 200 && status < 300)) {
      return { mode, model: target.model, route, ok: false, status, detail: clean(text), ms: Date.now() - started, requests: dispatched,
        classification: classifyDiagnostic({ status, text }), ...effortInfo }
    }
    if (mode === 'tools') {
      const payload = JSON.parse(text)
      const ok = receivedTool(route, payload)
      const usage = usageOfPayload(route, payload)
      return {
        mode, model: target.model, route, ok, status, ms: Date.now() - started, requests: dispatched,
        detail: ok ? 'Received a valid diagnostic tool call; no tool was executed.' : 'No valid diagnostic tool call was returned.',
        classification: ok ? 'accepted' : 'unexpected-answer', ...effortInfo,
        ...usage === undefined ? {} : { usage },
      }
    }
    const outcome = streamOutcome(route, text)
    const ok = outcome.terminal && outcome.content && !outcome.failed
    return {
      mode, model: target.model, route, ok, status, ms: Date.now() - started, requests: dispatched,
      events: outcome.events, terminal: outcome.terminal,
      detail: ok ? 'Received content and a terminal stream event.' : 'The stream was empty, incomplete, or ended with an error.',
      classification: ok ? 'accepted' : 'stream-failed', ...effortInfo,
      ...outcome.usage === undefined ? {} : { usage: outcome.usage },
    }
  } catch (error) {
    const partialText = partialTextOf(error)
    let partial
    if (typeof partialText === 'string') {
      if (mode === 'stream') {
        try { partial = streamOutcome(route, partialText, { tolerant: true }) } catch { partial = undefined }
      } else if (mode === 'tools') {
        try {
          const usage = usageOfPayload(route, JSON.parse(partialText))
          if (usage !== undefined) partial = { usage }
        } catch { /* a half-received JSON body carries no complete measurement */ }
      }
    }
    const cancelled = signal?.aborted
    const timedOut = operation.signal.reason?.name === 'TimeoutError'
    const code = cancelled ? 'cancelled' : timedOut ? 'timeout'
      : error?.code === 'STREAM_CORRUPT' ? 'stream-corrupt' : 'diagnostic-failed'
    return {
      mode, model: target.model, route, ok: false, ms: Date.now() - started, requests: dispatched,
      code, classification: classifyDiagnostic({ code }),
      detail: clean(error.message),
      ...effortInfo,
      ...partial?.events === undefined ? {} : { events: partial.events },
      ...partial?.terminal === undefined ? {} : { terminal: partial.terminal },
      ...partial?.usage === undefined ? {} : { usage: partial.usage },
    }
  } finally { operation.release() }
}
