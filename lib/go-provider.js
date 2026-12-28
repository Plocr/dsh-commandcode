/**
 * Command Code Go experimental provider adapter (prototype).
 *
 * This module is a self-contained DSH `LlmAdapter`-shaped object for the
 * separate `commandcode-go` route. It does NOT register itself with the host;
 * wiring, consent UI and real-account verification are intentionally still out
 * of scope (see docs/design/go-provider.md).
 *
 * Protocol helpers, the default-off consent gate and the NDJSON parser all
 * come from `lib/go-compatibility.js`; this file only adds the adapter
 * contract, the request/response transport and the event-to-StreamChunk
 * translator. No network call happens unless the injected guard allows the
 * request for a confirmed Go account. There is exactly one fetch per stream,
 * no retry, no account switching and no fallback to any paid/official route.
 */

import {
  GO_COMPAT_BASE_URL,
  GO_COMPAT_GENERATE_PATH,
  buildGenerateRequest,
  buildGoGenerateHeaders,
  classifyAccount,
  classifyGenerateHttpError,
  createGenerateEventParser,
  goGenerateUrl,
  userMessage,
} from './go-compatibility.js'

export const GO_PROVIDER_ID = 'commandcode-go'
export const GO_PROVIDER_NAME = 'Command Code Go (Experimental)'
export const GO_POLICY_DENIED_CODE = 'GO_COMPAT_POLICY_DENIED'
export const GO_DEFAULT_TIMEOUT_MS = 120_000

/** Reasoning effort values `buildGenerateRequest` forwards to the wire. */
export const GO_REASONING_EFFORTS = Object.freeze(['off', 'low', 'medium', 'high', 'xhigh', 'max'])
const REASONING_EFFORT_SET = new Set(GO_REASONING_EFFORTS)

/**
 * Conservative default catalog. No real Go-plan model catalog has been
 * verified yet, so this entry is explicitly a placeholder and carries no
 * unverified context/output/reasoning metadata. Supply `options.models` to
 * advertise real model ids and capabilities.
 */
export const DEFAULT_GO_MODELS = Object.freeze([
  Object.freeze({
    id: 'command-code-go-default',
    name: 'Command Code Go (default)',
    description: 'Provisional placeholder model id; configure verified Go model ids through options.models.',
  }),
])

/**
 * Zero-retry policy: an automatic host retry of this experimental route would
 * issue another upstream request without fresh consent. The host validates the
 * resolved shape; `maxRetries: 0` plus a code this adapter never emits keeps
 * every failure non-retryable.
 */
export const GO_PROVIDER_RETRY_POLICY = Object.freeze({
  mode: 'normal',
  maxRetries: 0,
  retryableCodes: Object.freeze(['GO_COMPAT_NO_RETRY']),
  backoff: Object.freeze({ initialDelayMs: 500, maxDelayMs: 500, jitterRatio: 0 }),
})

const GO_GENERATE_URL = goGenerateUrl(GO_COMPAT_BASE_URL)
const ABORT_MARKER = Symbol('go-provider-abort')

/** Error carrying a stable provider-neutral failure code. */
export class GoProviderError extends Error {
  constructor(message, code, options = {}) {
    super(message)
    this.name = 'GoProviderError'
    this.code = code
    if (options.status !== undefined) this.status = options.status
    this.failure = Object.freeze({
      message,
      code,
      ...(options.status === undefined ? {} : { status: options.status }),
    })
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function nonNegativeNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value)
    return Number.isFinite(number) && number >= 0 ? number : undefined
  }
  return undefined
}

function firstNumber(...values) {
  for (const value of values) {
    const number = nonNegativeNumber(value)
    if (number !== undefined) return number
  }
  return undefined
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

function abortError(message = 'Command Code Go request aborted') {
  return new GoProviderError(message, 'ABORTED')
}

// ── model catalog ───────────────────────────────────────────────────────────

function normalizeReasoningMetadata(raw) {
  const list = Array.isArray(raw) ? raw
    : isRecord(raw) && Array.isArray(raw.efforts) ? raw.efforts : null
  if (list === null) return undefined
  const efforts = []
  const seen = new Set()
  for (const item of list) {
    const id = typeof item === 'string' ? item : isRecord(item) ? nonEmptyString(item.id) : undefined
    if (id === undefined || !REASONING_EFFORT_SET.has(id) || seen.has(id)) continue
    seen.add(id)
    const effort = { id, name: (isRecord(item) && nonEmptyString(item.name)) || id }
    if (isRecord(item) && typeof item.description === 'string') effort.description = item.description
    efforts.push(effort)
  }
  if (efforts.length === 0) return undefined
  let defaultEffort
  if (isRecord(raw) && typeof raw.defaultEffort === 'string' && seen.has(raw.defaultEffort)) {
    defaultEffort = raw.defaultEffort
  }
  return { efforts, ...(defaultEffort === undefined ? {} : { defaultEffort }) }
}

function normalizeModelEntry(raw, index) {
  if (typeof raw === 'string') raw = { id: raw }
  if (!isRecord(raw)) throw new GoProviderError(`models[${index}] must be an object or model id string`, 'INVALID_CATALOG')
  const id = nonEmptyString(raw.id ?? raw.model)
  if (id === undefined) throw new GoProviderError(`models[${index}].id must be a non-empty string`, 'INVALID_CATALOG')
  const name = nonEmptyString(raw.name ?? raw.displayName) ?? id
  const model = { provider: GO_PROVIDER_ID, id, name }
  if (typeof raw.description === 'string') model.description = raw.description
  if (Array.isArray(raw.inputModalities)) {
    const modalities = raw.inputModalities.filter((item) => typeof item === 'string' && item !== '')
    if (modalities.length > 0) model.inputModalities = modalities
  }
  const contextWindow = firstNumber(raw.contextWindow, raw.context?.contextWindow)
  if (contextWindow !== undefined) {
    if (!Number.isInteger(contextWindow) || contextWindow <= 0) {
      throw new GoProviderError(`models[${index}].contextWindow must be a positive integer`, 'INVALID_CATALOG')
    }
    model.context = { contextWindow }
  }
  const maxTokens = firstNumber(raw.maxTokens, raw.defaultMaxTokens)
  if (maxTokens !== undefined) {
    if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
      throw new GoProviderError(`models[${index}].maxTokens must be a positive safe integer`, 'INVALID_CATALOG')
    }
    model.defaultMaxTokens = maxTokens
  }
  const reasoning = normalizeReasoningMetadata(raw.reasoning)
  if (reasoning !== undefined) model.reasoning = reasoning
  return model
}

async function loadCatalog(config) {
  const source = config.models === undefined
    ? DEFAULT_GO_MODELS
    : typeof config.models === 'function'
      ? await config.models(GO_PROVIDER_ID)
      : config.models
  if (!Array.isArray(source)) throw new GoProviderError('model catalog must be an array', 'INVALID_CATALOG')
  const models = source.map((entry, index) => normalizeModelEntry(entry, index))
  const seen = new Set()
  for (const model of models) {
    if (seen.has(model.id)) throw new GoProviderError(`duplicate model id "${model.id}" in catalog`, 'INVALID_CATALOG')
    seen.add(model.id)
  }
  return models
}

/** Detached exact-route metadata in the host's `LlmResolvedModelInfo` shape. */
function detachResolvedModel(model) {
  return {
    provider: model.provider,
    id: model.id,
    name: model.name,
    ...(model.description === undefined ? {} : { description: model.description }),
    ...(model.inputModalities === undefined ? {} : { inputModalities: [...model.inputModalities] }),
    ...(model.context === undefined ? {} : { context: { contextWindow: model.context.contextWindow } }),
    ...(model.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: model.defaultMaxTokens }),
    ...(model.reasoning === undefined ? {} : {
      reasoning: {
        efforts: model.reasoning.efforts.map((effort) => ({ ...effort })),
        ...(model.reasoning.defaultEffort === undefined ? {} : { defaultEffort: model.reasoning.defaultEffort }),
      },
    }),
  }
}

/**
 * Catalog entry as exposed by `listModels`: the host-required provider/id/name
 * plus the optional metadata the host keeps (`description`, `inputModalities`)
 * and flattened `contextWindow`/`maxTokens`/`reasoning` for callers that want
 * the full catalog without resolving each model. The host's own listModels
 * strips fields it does not keep; `resolveModel` carries the canonical shape.
 */
function toListedModel(model) {
  return {
    provider: model.provider,
    id: model.id,
    name: model.name,
    ...(model.description === undefined ? {} : { description: model.description }),
    ...(model.inputModalities === undefined ? {} : { inputModalities: [...model.inputModalities] }),
    ...(model.context === undefined ? {} : { contextWindow: model.context.contextWindow }),
    ...(model.defaultMaxTokens === undefined ? {} : { maxTokens: model.defaultMaxTokens }),
    ...(model.reasoning === undefined ? {} : {
      reasoning: {
        efforts: model.reasoning.efforts.map((effort) => ({ ...effort })),
        ...(model.reasoning.defaultEffort === undefined ? {} : { defaultEffort: model.reasoning.defaultEffort }),
      },
    }),
  }
}

// ── guard/account/key resolution ────────────────────────────────────────────

async function resolveAccount(config) {
  if (typeof config.getAccount === 'function') return await config.getAccount()
  if (typeof config.account === 'function') return await config.account()
  return config.account
}

async function evaluateGuard(config, account) {
  const guard = typeof config.guard === 'function' ? config.guard() : config.guard
  if (guard !== undefined && guard !== null) {
    if (typeof guard.canUse !== 'function') return { allowed: false, reason: 'guard-invalid' }
    const decision = await guard.canUse(account)
    return isRecord(decision) ? decision : { allowed: false, reason: 'guard-invalid' }
  }
  if (config.getGuardState !== undefined) {
    const state = typeof config.getGuardState === 'function'
      ? await config.getGuardState(account)
      : config.getGuardState
    if (isRecord(state)) {
      if (typeof state.canUse === 'function') {
        const decision = await state.canUse(account)
        return isRecord(decision) ? decision : { allowed: false, reason: 'guard-invalid' }
      }
      if (isRecord(state.guard) && typeof state.guard.canUse === 'function') {
        const decision = await state.guard.canUse(account)
        return isRecord(decision) ? decision : { allowed: false, reason: 'guard-invalid' }
      }
      if (typeof state.allowed === 'boolean') return state
    }
    return { allowed: false, reason: 'guard-unavailable' }
  }
  return { allowed: false, reason: 'no-guard' }
}

function policyFailureChunk(reason) {
  const copy = userMessage(reason, 'en')
  const message = `Command Code Go experimental compatibility was denied (${reason})${copy === null ? '' : `: ${copy.text}`}`
  return {
    type: 'finish',
    reason: {
      kind: 'error',
      failure: { message, code: GO_POLICY_DENIED_CODE },
    },
  }
}

// ── chunk helpers ───────────────────────────────────────────────────────────

function finishErrorChunk(message, code, extra = {}) {
  return {
    type: 'finish',
    reason: {
      kind: 'error',
      failure: {
        message,
        code,
        ...(extra.status === undefined ? {} : { status: extra.status }),
      },
    },
  }
}

function finishAbortedChunk(failure) {
  return { type: 'finish', reason: { kind: 'aborted', failure } }
}

function safeErrorMessage(error) {
  // Never echo the API key. Fetch/transport error messages are usually safe,
  // but an injected fetch could throw anything; keep only a bounded message.
  if (error instanceof Error && typeof error.message === 'string' && error.message !== '') {
    return error.message
  }
  if (typeof error === 'string' && error !== '') return error
  return 'unknown transport error'
}

function mapTokenUsage(raw) {
  if (!isRecord(raw)) return undefined
  const inputDetails = isRecord(raw.inputTokenDetails) ? raw.inputTokenDetails : undefined
  const outputDetails = isRecord(raw.outputTokenDetails) ? raw.outputTokenDetails : undefined
  const inputTokensDetails = isRecord(raw.input_tokens_details) ? raw.input_tokens_details : undefined
  const promptTokensDetails = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : undefined
  const cacheRead = firstNumber(
    raw.cacheReadTokens,
    raw.cache_read_input_tokens,
    raw.cachedInputTokens,
    inputDetails?.cacheReadTokens,
    inputTokensDetails?.cached_tokens,
    promptTokensDetails?.cached_tokens,
  )
  const cacheWrite = firstNumber(
    raw.cacheWriteTokens,
    raw.cache_creation_input_tokens,
    inputDetails?.cacheWriteTokens,
    raw.cacheCreationInputTokens,
  )
  let input = firstNumber(raw.inputTokens, raw.input_tokens, raw.promptTokens, raw.prompt_tokens)
  const output = firstNumber(raw.outputTokens, raw.output_tokens, raw.completionTokens, raw.completion_tokens)
  const reasoning = firstNumber(raw.reasoningTokens, raw.reasoning_tokens, outputDetails?.reasoningTokens)
  const rawTotal = firstNumber(raw.totalTokens, raw.total_tokens)
  if (input !== undefined) {
    const noCache = firstNumber(inputDetails?.noCacheTokens)
    if (noCache !== undefined) {
      input = noCache
    } else if (raw.cachedInputTokens !== undefined || inputDetails !== undefined) {
      // AI SDK v5 reports inputTokens inclusive of cached tokens; DSH counts
      // are disjoint, so subtract the cache share when it fits.
      const cached = (cacheRead ?? 0) + (cacheWrite ?? 0)
      if (cached > 0 && input >= cached) input -= cached
    }
  }
  if (input === undefined && output === undefined && rawTotal === undefined
    && cacheRead === undefined && cacheWrite === undefined) return undefined
  const usage = { inputTokens: input ?? 0, outputTokens: output ?? 0 }
  const total = rawTotal ?? (
    input !== undefined || output !== undefined
      ? (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0)
      : undefined
  )
  if (total !== undefined) usage.totalTokens = total
  if (cacheRead !== undefined) usage.cacheReadTokens = cacheRead
  if (cacheWrite !== undefined) usage.cacheWriteTokens = cacheWrite
  if (reasoning !== undefined) usage.reasoningTokens = reasoning
  return usage
}

function errorCodeForStatus(status, bodyText) {
  if (status === 401) return 'AUTH'
  if (status === 403) return bodyText.includes('upgrade_required') ? 'CLIENT_UPGRADE_REQUIRED' : 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status >= 500) return 'SERVER'
  if (status === 400) return 'INVALID_REQUEST'
  return 'UNKNOWN'
}

function httpFailure(status, bodyText) {
  const classification = classifyGenerateHttpError(status, bodyText)
  const message = bodyText !== ''
    ? bodyText
    : `Command Code Go request failed with HTTP ${status} (${classification.kind})`
  return {
    message,
    code: errorCodeForStatus(status, bodyText),
    ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
  }
}

function failureFromErrorEvent(ev) {
  const raw = ev.error ?? ev
  if (typeof raw === 'string') {
    const status = Number.isInteger(ev.status) ? ev.status : undefined
    return {
      message: raw,
      code: status === undefined ? 'GO_COMPAT_UPSTREAM_ERROR' : errorCodeForStatus(status, raw),
      ...(status === undefined ? {} : { status }),
    }
  }
  if (!isRecord(raw)) {
    return { message: 'Command Code Go reported an upstream error', code: 'GO_COMPAT_UPSTREAM_ERROR' }
  }
  const rawBody = firstString(raw.body, raw.responseBody, raw.rawBody)
  const baseMessage = firstString(raw.message, raw.errorText, ev.message)
  const message = rawBody !== undefined && baseMessage !== undefined && rawBody !== baseMessage
    ? `${baseMessage}\n${rawBody}`
    : rawBody ?? baseMessage ?? 'Command Code Go reported an upstream error'
  const statusValue = raw.status ?? raw.statusCode ?? ev.status
  const status = Number.isInteger(statusValue) ? statusValue : undefined
  const rawCode = firstString(raw.code, raw.type)
  const code = status !== undefined
    ? errorCodeForStatus(status, `${message}`)
    : rawCode === 'upgrade_required' ? 'CLIENT_UPGRADE_REQUIRED'
      : rawCode ?? 'GO_COMPAT_UPSTREAM_ERROR'
  return {
    message,
    code,
    ...(status === undefined ? {} : { status }),
  }
}

// ── upstream event → StreamChunk translator ───────────────────────────────────

function textDeltaOf(ev) {
  return firstString(ev.text, ev.delta, ev.textDelta, ev.deltaText) ?? ''
}

function reasoningDeltaOf(ev) {
  return firstString(ev.text, ev.delta, ev.textDelta, ev.reasoningDelta, ev.reasoning) ?? ''
}

function blockKeyOf(ev) {
  const value = ev.id ?? ev.blockId ?? ev.contentIndex ?? ev.key
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function toolArgumentsString(input) {
  if (input === undefined || input === null) return '{}'
  if (typeof input === 'string') {
    let parsed
    try { parsed = JSON.parse(input) } catch (error) {
      throw new GoProviderError(
        `tool-call input is not valid JSON: ${error.message}`,
        'INVALID_TOOL_ARGUMENTS',
      )
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new GoProviderError('tool-call input must be a JSON object', 'INVALID_TOOL_ARGUMENTS')
    }
    return input
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new GoProviderError('tool-call input must be a JSON object', 'INVALID_TOOL_ARGUMENTS')
  }
  return JSON.stringify(input)
}

function mapFinishReason(rawReason, normalizedReason) {
  const candidates = [rawReason, normalizedReason].filter((value) => typeof value === 'string')
  for (const value of candidates) {
    switch (value) {
      case 'stop':
      case 'end_turn':
      case 'end-turn':
      case 'stop_sequence':
      case 'complete':
      case 'completed':
        return { kind: 'stop' }
      case 'tool-calls':
      case 'tool_calls':
      case 'tool-call':
      case 'tool_use':
      case 'tool-use':
        return { kind: 'tool-calls' }
      case 'length':
      case 'max-tokens':
      case 'max_tokens':
      case 'max-output-tokens':
      case 'max_output_tokens':
        return { kind: 'max-tokens' }
      case 'aborted':
      case 'abort':
      case 'cancelled':
      case 'canceled':
      case 'interrupted':
        return { kind: 'aborted', failure: { message: 'Command Code Go stream aborted by upstream', code: 'ABORTED' } }
      case 'error':
      case 'failed':
      case 'failure':
        return { kind: 'error', failure: { message: 'Command Code Go reported a failed finish', code: 'GO_COMPAT_UPSTREAM_ERROR' } }
      case 'content-filter':
      case 'content_filter':
      case 'safety':
      case 'refusal':
        return { kind: 'error', failure: { message: `Command Code Go refused the response (${value})`, code: 'CONTENT_REFUSED' } }
      case 'pause_turn':
        return { kind: 'error', failure: { message: 'Command Code Go paused the turn; this prototype does not auto-continue', code: 'GO_COMPAT_INCOMPLETE_TURN' } }
      default:
        break
    }
  }
  const shown = candidates.length === 0 ? JSON.stringify(rawReason ?? normalizedReason) : candidates.join(' / ')
  return {
    kind: 'error',
    failure: { message: `Command Code Go finished with an unsupported reason: ${shown}`, code: 'MALFORMED_RESPONSE' },
  }
}

function createEventTranslator() {
  let nextIndex = 0
  let currentText = null
  let currentReasoning = null
  let lastUsage
  let emittedBlocks = 0
  let terminal = null

  function closeText(out) {
    if (currentText === null) return
    out.push({
      type: 'block-end',
      index: currentText.index,
      block: { type: 'text', text: currentText.text },
    })
    currentText = null
  }

  function closeReasoning(out) {
    if (currentReasoning === null) return
    out.push({
      type: 'block-end',
      index: currentReasoning.index,
      block: { type: 'reasoning', text: currentReasoning.text },
    })
    currentReasoning = null
  }

  function ensureText(key, initialText, out) {
    if (currentText !== null && currentText.key === key) {
      if (initialText !== '') {
        currentText.text += initialText
        out.push({ type: 'text-delta', index: currentText.index, text: initialText })
      }
      return currentText
    }
    closeText(out)
    currentText = { index: nextIndex, key, text: '' }
    nextIndex += 1
    emittedBlocks += 1
    out.push({ type: 'block-start', index: currentText.index, blockType: 'text' })
    if (initialText !== '') {
      currentText.text += initialText
      out.push({ type: 'text-delta', index: currentText.index, text: initialText })
    }
    return currentText
  }

  function ensureReasoning(key, initialText, out) {
    if (currentReasoning !== null && currentReasoning.key === key) {
      if (initialText !== '') {
        currentReasoning.text += initialText
        out.push({ type: 'reasoning-delta', index: currentReasoning.index, text: initialText })
      }
      return currentReasoning
    }
    closeReasoning(out)
    currentReasoning = { index: nextIndex, key, text: '' }
    nextIndex += 1
    emittedBlocks += 1
    out.push({ type: 'block-start', index: currentReasoning.index, blockType: 'reasoning' })
    if (initialText !== '') {
      currentReasoning.text += initialText
      out.push({ type: 'reasoning-delta', index: currentReasoning.index, text: initialText })
    }
    return currentReasoning
  }

  function feed(ev) {
    const out = []
    if (terminal !== null || !isRecord(ev) || typeof ev.type !== 'string') return out
    const type = ev.type.replace(/_/g, '-')

    switch (type) {
      case 'text-start': {
        const key = blockKeyOf(ev) || 'default'
        const initial = firstString(ev.text, ev.initialText) ?? ''
        ensureText(key, initial, out)
        return out
      }
      case 'text-delta': {
        const key = blockKeyOf(ev) || 'default'
        const block = ensureText(key, '', out)
        const delta = textDeltaOf(ev)
        if (delta !== '') {
          block.text += delta
          out.push({ type: 'text-delta', index: block.index, text: delta })
        }
        return out
      }
      case 'text-end': {
        const key = blockKeyOf(ev)
        if (currentText !== null && (key === '' || currentText.key === key)) {
          closeText(out)
          return out
        }
        const full = firstString(ev.text)
        if (currentText === null && full !== undefined) {
          ensureText(key || 'default', full, out)
          closeText(out)
        }
        return out
      }
      case 'reasoning-start': {
        const key = blockKeyOf(ev) || 'default'
        const initial = firstString(ev.text, ev.initialText) ?? ''
        ensureReasoning(key, initial, out)
        return out
      }
      case 'reasoning-delta': {
        const key = blockKeyOf(ev) || 'default'
        const block = ensureReasoning(key, '', out)
        const delta = reasoningDeltaOf(ev)
        if (delta !== '') {
          block.text += delta
          out.push({ type: 'reasoning-delta', index: block.index, text: delta })
        }
        return out
      }
      case 'reasoning-end': {
        const key = blockKeyOf(ev)
        if (currentReasoning !== null && (key === '' || currentReasoning.key === key)) {
          closeReasoning(out)
          return out
        }
        const full = firstString(ev.text, ev.reasoning)
        if (currentReasoning === null && full !== undefined) {
          ensureReasoning(key || 'default', full, out)
          closeReasoning(out)
        }
        return out
      }
      case 'tool-call': {
        const name = firstString(ev.toolName, ev.name, isRecord(ev.tool) ? ev.tool.name : undefined)
        if (name === undefined) {
          throw new GoProviderError('tool-call event has no tool name', 'MALFORMED_RESPONSE')
        }
        const index = nextIndex
        nextIndex += 1
        emittedBlocks += 1
        const id = firstString(ev.toolCallId, ev.id, ev.tool_use_id) ?? `call_go_${index}`
        const input = ev.input ?? ev.args ?? ev.arguments ?? {}
        const argsString = toolArgumentsString(input)
        out.push({ type: 'block-start', index, blockType: 'tool-call' })
        out.push({ type: 'tool-call-delta', index, id, name, argumentsDelta: argsString })
        out.push({
          type: 'block-end',
          index,
          block: { type: 'tool-call', id, name, arguments: argsString },
        })
        return out
      }
      case 'tool-result':
        // Provider-executed tool outcomes are not assistant content blocks. The
        // matching tool-call block (if any) was already emitted; ignoring the
        // result avoids a duplicate tool call.
        return out
      case 'finish-step':
        if (isRecord(ev.usage)) lastUsage = mapTokenUsage(ev.usage)
        return out
      case 'usage': {
        const raw = isRecord(ev.usage) ? ev.usage : isRecord(ev.totalUsage) ? ev.totalUsage : ev
        const usage = mapTokenUsage(raw)
        if (usage !== undefined) lastUsage = usage
        return out
      }
      case 'finish': {
        closeText(out)
        closeReasoning(out)
        const rawUsage = isRecord(ev.totalUsage) ? ev.totalUsage : isRecord(ev.usage) ? ev.usage : undefined
        const usage = rawUsage === undefined ? lastUsage : mapTokenUsage(rawUsage) ?? lastUsage
        if (usage !== undefined) out.push({ type: 'usage', usage })
        let reason = mapFinishReason(ev.rawFinishReason, ev.finishReason)
        if (reason.kind === 'error' && isRecord(ev.error)) {
          reason = { kind: 'error', failure: failureFromErrorEvent(ev) }
        }
        if (reason.kind === 'aborted' && isRecord(ev.error)) {
          reason = {
            kind: 'aborted',
            failure: { ...failureFromErrorEvent(ev), code: 'ABORTED' },
          }
        }
        if (reason.kind === 'stop' && emittedBlocks === 0) {
          reason = {
            kind: 'error',
            failure: { message: 'Command Code Go returned an empty response', code: 'EMPTY_RESPONSE' },
          }
        }
        if (reason.kind === 'stop' || reason.kind === 'tool-calls' || reason.kind === 'max-tokens') {
          out.push({ type: 'finish', reason })
        } else {
          out.push({ type: 'finish', reason: { kind: reason.kind, failure: reason.failure } })
        }
        terminal = reason
        return out
      }
      case 'error': {
        closeText(out)
        closeReasoning(out)
        const failure = failureFromErrorEvent(ev)
        out.push({ type: 'finish', reason: { kind: 'error', failure } })
        terminal = { kind: 'error', failure }
        return out
      }
      case 'abort': {
        closeText(out)
        closeReasoning(out)
        const message = firstString(ev.reason, ev.message, isRecord(ev.error) ? ev.error.message : undefined)
          ?? 'Command Code Go stream aborted by upstream'
        const failure = { message, code: 'ABORTED' }
        out.push({ type: 'finish', reason: { kind: 'aborted', failure } })
        terminal = { kind: 'aborted', failure }
        return out
      }
      default:
        return out
    }
  }

  function closeAll() {
    const out = []
    closeText(out)
    closeReasoning(out)
    return out
  }

  function markTerminal(reason) {
    terminal = reason
  }

  return {
    feed,
    closeAll,
    markTerminal,
    get terminal() { return terminal },
  }
}

// ── request conversion ──────────────────────────────────────────────────────

function flattenSystemContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

/**
 * Split DSH's leading/in-history `system` role messages into the wire `system`
 * slot, because `toWireMessages` only accepts user/assistant/tool turns.
 * Assistant `tool-call` blocks carry raw JSON `arguments` strings; the wire
 * envelope's `input` field wants the parsed object, so parse a detached copy.
 */
function prepareWireInputs(options) {
  const sections = []
  if (typeof options.system === 'string' && options.system !== '') sections.push(options.system)
  else if (Array.isArray(options.system)) sections.push(...options.system)
  const messages = []
  for (const message of options.messages ?? []) {
    if (isRecord(message) && message.role === 'system') {
      const text = flattenSystemContent(message.content)
      if (text !== '') sections.push(text)
      continue
    }
    if (isRecord(message) && message.role === 'assistant' && Array.isArray(message.content)) {
      let changed = false
      const content = message.content.map((block) => {
        if (!isRecord(block) || block.type !== 'tool-call') return block
        if (block.input !== undefined || block.args !== undefined || typeof block.arguments !== 'string') return block
        let input
        try { input = JSON.parse(block.arguments) } catch { input = block.arguments }
        changed = true
        return { ...block, input }
      })
      messages.push(changed ? { ...message, content } : message)
      continue
    }
    messages.push(message)
  }
  let system
  if (sections.length === 1 && typeof sections[0] === 'string') system = sections[0]
  else if (sections.length > 0) system = sections
  return { messages, system }
}

/** Any retained image block, including tool-result images, must be rejected explicitly. */
function containsImageInput(messages) {
  if (!Array.isArray(messages)) return false
  for (const message of messages) {
    if (!isRecord(message) || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!isRecord(block)) continue
      if (block.type === 'image') return true
      if (block.type === 'tool-result' && Array.isArray(block.content)
        && block.content.some((inner) => isRecord(inner) && inner.type === 'image')) return true
    }
  }
  return false
}

function applyInjectedDate(goConfig, now) {
  if (typeof now !== 'function') return goConfig
  const base = isRecord(goConfig) ? goConfig : {}
  if (base.date !== undefined) return base
  let value
  try { value = now() } catch { return base }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return base
  return { ...base, date: date.toISOString().slice(0, 10) }
}

function resolveTimer(config) {
  const timer = config.timer
  if (isRecord(timer) && typeof timer.setTimeout === 'function' && typeof timer.clearTimeout === 'function') {
    return timer
  }
  return {
    setTimeout: typeof config.setTimeout === 'function'
      ? config.setTimeout
      : (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: typeof config.clearTimeout === 'function'
      ? config.clearTimeout
      : (id) => globalThis.clearTimeout(id),
  }
}

async function readResponseText(response) {
  if (response !== null && typeof response === 'object' && typeof response.text === 'function') {
    return await response.text()
  }
  const body = response?.body
  if (!body || typeof body.getReader !== 'function') return ''
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (value instanceof Uint8Array) text += decoder.decode(value, { stream: !done })
      else if (typeof value === 'string') text += value
      if (done) {
        text += decoder.decode()
        return text
      }
    }
  } finally {
    try { reader.releaseLock() } catch {}
  }
}

// ── stream implementation ────────────────────────────────────────────────────

async function* streamGo(config, options) {
  if (!isRecord(options) || options.provider !== GO_PROVIDER_ID) {
    yield finishErrorChunk(
      `Command Code Go adapter only serves the "${GO_PROVIDER_ID}" provider route`,
      'UNSUPPORTED_PROVIDER',
    )
    return
  }
  if (typeof options.model !== 'string' || options.model.trim() === '') {
    yield finishErrorChunk('Command Code Go request requires a non-empty model id', 'INVALID_REQUEST')
    return
  }
  const callerSignal = options.signal instanceof AbortSignal ? options.signal : undefined
  if (callerSignal?.aborted) {
    yield finishAbortedChunk({ message: 'Command Code Go request aborted', code: 'ABORTED' })
    return
  }

  // 1. Default-off policy gate. Nothing below this block may touch the network
  //    until a confirmed Go account and an explicit, current consent exist.
  let account
  try {
    account = await resolveAccount(config)
  } catch {
    yield policyFailureChunk('account-unavailable')
    return
  }
  if (callerSignal?.aborted) {
    yield finishAbortedChunk({ message: 'Command Code Go request aborted', code: 'ABORTED' })
    return
  }
  let decision
  try {
    decision = await evaluateGuard(config, account)
  } catch {
    yield policyFailureChunk('guard-error')
    return
  }
  if (callerSignal?.aborted) {
    yield finishAbortedChunk({ message: 'Command Code Go request aborted', code: 'ABORTED' })
    return
  }
  const accountKind = classifyAccount(account)
  let policyReason = typeof decision.reason === 'string' ? decision.reason : ''
  if (decision.killSwitch === true) policyReason = 'kill-switch'
  if (decision.allowed !== true || decision.killSwitch === true) {
    yield policyFailureChunk(policyReason || 'consent-required')
    return
  }
  if (accountKind.kind !== 'go') {
    policyReason = accountKind.kind === 'non-go' ? 'not-go' : 'account-unconfirmed'
    yield policyFailureChunk(policyReason)
    return
  }

  // 2. Exact model metadata from the injected catalog.
  let models
  try {
    models = await loadCatalog(config)
  } catch (error) {
    yield finishErrorChunk(
      `Command Code Go model catalog is invalid: ${safeErrorMessage(error)}`,
      error instanceof GoProviderError ? error.code : 'INVALID_CATALOG',
    )
    return
  }
  const modelInfo = models.find((model) => model.id === options.model)
  if (modelInfo === undefined) {
    yield finishErrorChunk(`Unknown Command Code Go model "${options.model}"`, 'UNKNOWN_MODEL')
    return
  }

  // 3. Request controls the Go wire cannot express or that the model does not declare.
  if (containsImageInput(options.messages)) {
    yield finishErrorChunk(
      'Command Code Go image input is not verified for this route; refusing to send or silently drop image content',
      'UNSUPPORTED_CONTENT',
    )
    return
  }
  if (Array.isArray(options.stop) && options.stop.length > 0) {
    yield finishErrorChunk(
      'Command Code Go does not support stop sequences; refusing to silently drop options.stop',
      'UNSUPPORTED_OPTION',
    )
    return
  }
  let reasoningEffort
  if (options.reasoningEffort !== undefined) {
    if (typeof options.reasoningEffort !== 'string' || !REASONING_EFFORT_SET.has(options.reasoningEffort)) {
      yield finishErrorChunk(
        `Unsupported reasoning effort "${String(options.reasoningEffort)}" for the Command Code Go wire`,
        'UNSUPPORTED_REASONING_EFFORT',
      )
      return
    }
    const declared = modelInfo.reasoning?.efforts?.some((effort) => effort.id === options.reasoningEffort) === true
    if (!declared) {
      yield finishErrorChunk(
        `Command Code Go model "${options.model}" does not declare reasoning effort "${options.reasoningEffort}"`,
        'UNSUPPORTED_REASONING_EFFORT',
      )
      return
    }
    reasoningEffort = options.reasoningEffort
  }

  // 4. API key is resolved only after the gate allowed the request, and is
  //    never put into a failure message, log or returned chunk.
  if (callerSignal?.aborted) {
    yield finishAbortedChunk({ message: 'Command Code Go request aborted', code: 'ABORTED' })
    return
  }
  let apiKey
  try {
    apiKey = typeof config.resolveApiKey === 'function'
      ? await config.resolveApiKey(GO_PROVIDER_ID)
      : undefined
  } catch {
    apiKey = undefined
  }
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    yield finishErrorChunk(
      'No Command Code API key was provided for the Go route',
      'MISSING_CREDENTIAL',
    )
    return
  }

  // 5. Build the wire envelope and CLI headers using only the shared helpers.
  let url
  let requestBody
  let headers
  try {
    const wireInputs = prepareWireInputs(options)
    requestBody = buildGenerateRequest({
      model: options.model,
      messages: wireInputs.messages,
      tools: options.tools ?? [],
      system: wireInputs.system,
      temperature: options.temperature,
      maxTokens: options.maxTokens ?? modelInfo.defaultMaxTokens,
      reasoningEffort,
      config: applyInjectedDate(options.goConfig, config.now),
    })
    headers = buildGoGenerateHeaders({ apiKey })
    url = GO_GENERATE_URL
  } catch (error) {
    apiKey = undefined
    yield finishErrorChunk(
      `Command Code Go could not build the request: ${safeErrorMessage(error)}`,
      'INVALID_REQUEST',
    )
    return
  }
  apiKey = undefined
  const body = JSON.stringify(requestBody)
  if (typeof body !== 'string') {
    yield finishErrorChunk('Command Code Go request body could not be serialized', 'INVALID_REQUEST')
    return
  }

  // 6. One fetch, one attempt: no internal retry and no fallback transport.
  const controller = new AbortController()
  let timedOut = false
  const timeoutMs = config.timeoutMs === undefined ? GO_DEFAULT_TIMEOUT_MS : config.timeoutMs
  const hasTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
  const timer = resolveTimer(config)
  let timerId
  const onCallerAbort = () => {
    try { controller.abort(callerSignal?.reason) } catch {}
  }
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
  if (hasTimeout) {
    timerId = timer.setTimeout(() => {
      timedOut = true
      try { controller.abort(new Error('timeout')) } catch {}
    }, timeoutMs)
  }
  const cleanup = () => {
    if (timerId !== undefined) {
      try { timer.clearTimeout(timerId) } catch {}
    }
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
  const localTerminal = () => {
    if (callerSignal?.aborted || (!timedOut && controller.signal.aborted) || (!timedOut && !hasTimeout)) {
      return {
        chunk: finishAbortedChunk({ message: 'Command Code Go request aborted', code: 'ABORTED' }),
      }
    }
    if (timedOut) {
      return {
        chunk: finishErrorChunk(`Command Code Go request timed out after ${timeoutMs} ms`, 'TIMEOUT'),
      }
    }
    return {
      chunk: finishAbortedChunk({ message: 'Command Code Go request aborted', code: 'ABORTED' }),
    }
  }

  try {
    if (callerSignal?.aborted) {
      yield localTerminal().chunk
      return
    }
    const fetchImpl = config.fetch ?? globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      yield finishErrorChunk('No fetch implementation is available for Command Code Go', 'TRANSPORT')
      return
    }
    const init = {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
      redirect: 'error',
    }
    const abortPromise = new Promise((_, reject) => {
      if (controller.signal.aborted) {
        reject(ABORT_MARKER)
        return
      }
      controller.signal.addEventListener('abort', () => reject(ABORT_MARKER), { once: true })
    })
    abortPromise.catch(() => {})
    const fetchPromise = Promise.resolve().then(() => fetchImpl(url, init))
    fetchPromise.catch(() => {})
    let response
    try {
      response = await Promise.race([fetchPromise, abortPromise])
    } catch (error) {
      if (controller.signal.aborted) {
        yield localTerminal().chunk
        return
      }
      yield finishErrorChunk(
        `Command Code Go request failed: ${safeErrorMessage(error)}`,
        'TRANSPORT',
      )
      return
    }

    const status = Number(response?.status)
    const ok = typeof response?.ok === 'boolean'
      ? response.ok
      : Number.isInteger(status) && status >= 200 && status < 300
    if (!ok || !Number.isInteger(status) || status < 200 || status >= 300) {
      let bodyText = ''
      try {
        bodyText = await Promise.race([readResponseText(response), abortPromise])
      } catch (error) {
        if (controller.signal.aborted) {
          yield localTerminal().chunk
          return
        }
        bodyText = ''
      }
      if (controller.signal.aborted) {
        yield localTerminal().chunk
        return
      }
      const failure = httpFailure(Number.isInteger(status) ? status : 0, bodyText)
      yield {
        type: 'finish',
        reason: { kind: 'error', failure },
      }
      return
    }

    const bodyStream = response?.body
    if (!bodyStream || typeof bodyStream.getReader !== 'function') {
      yield finishErrorChunk('Command Code Go response has no readable body', 'MALFORMED_RESPONSE')
      return
    }
    const reader = bodyStream.getReader()
    const parser = createGenerateEventParser()
    const translator = createEventTranslator()
    let terminalEmitted = false
    const onStreamAbort = () => {
      try {
        const pending = reader.cancel()
        if (pending && typeof pending.catch === 'function') pending.catch(() => {})
      } catch {}
    }
    if (controller.signal.aborted) {
      onStreamAbort()
    } else {
      controller.signal.addEventListener('abort', onStreamAbort, { once: true })
    }

    const feedEvent = (ev) => {
      let chunks
      try {
        chunks = translator.feed(ev)
      } catch (error) {
        const failure = {
          message: safeErrorMessage(error),
          code: error instanceof GoProviderError ? error.code : 'MALFORMED_RESPONSE',
        }
        translator.markTerminal(reasonFromFailure(failure))
        return { chunks: [...translator.closeAll(), { type: 'finish', reason: { kind: 'error', failure } }], terminal: true }
      }
      return { chunks, terminal: translator.terminal !== null }
    }

    const emitLocalTerminal = (reason) => {
      translator.markTerminal(reason)
      return [
        ...translator.closeAll(),
        reason.kind === 'aborted'
          ? finishAbortedChunk(reason.failure)
          : finishErrorChunk(reason.failure.message, reason.failure.code, { status: reason.failure.status }),
      ]
    }

    try {
      while (true) {
        if (controller.signal.aborted) {
          const chunk = localTerminal().chunk
          const reason = chunk.reason
          for (const item of emitLocalTerminal(reason)) yield item
          terminalEmitted = true
          break
        }
        let step
        try {
          step = await reader.read()
        } catch (error) {
          if (controller.signal.aborted) {
            const chunk = localTerminal().chunk
            for (const item of emitLocalTerminal(chunk.reason)) yield item
          } else {
            translator.markTerminal(reasonFromFailure({ message: safeErrorMessage(error), code: 'TRANSPORT' }))
            for (const item of translator.closeAll()) yield item
            yield finishErrorChunk(`Command Code Go stream read failed: ${safeErrorMessage(error)}`, 'TRANSPORT')
          }
          terminalEmitted = true
          break
        }
        if (controller.signal.aborted) {
          const chunk = localTerminal().chunk
          for (const item of emitLocalTerminal(chunk.reason)) yield item
          terminalEmitted = true
          break
        }
        if (step.done) {
          const tail = parser.end()
          for (const ev of tail) {
            const { chunks, terminal } = feedEvent(ev)
            for (const chunk of chunks) yield chunk
            if (terminal) {
              terminalEmitted = true
              break
            }
          }
          if (!terminalEmitted) {
            translator.markTerminal(reasonFromFailure({
              message: 'Command Code Go stream ended before a finish event',
              code: 'STREAM_CLOSED',
            }))
            for (const item of translator.closeAll()) yield item
            yield finishErrorChunk('Command Code Go stream ended before a finish event', 'STREAM_CLOSED')
            terminalEmitted = true
          }
          break
        }
        const value = step.value
        if (!(value instanceof Uint8Array) && typeof value !== 'string') {
          translator.markTerminal(reasonFromFailure({
            message: 'Command Code Go stream produced a non-text chunk',
            code: 'MALFORMED_RESPONSE',
          }))
          for (const item of translator.closeAll()) yield item
          yield finishErrorChunk('Command Code Go stream produced a non-text chunk', 'MALFORMED_RESPONSE')
          terminalEmitted = true
          break
        }
        const events = parser.push(value)
        for (const ev of events) {
          const { chunks, terminal } = feedEvent(ev)
          for (const chunk of chunks) yield chunk
          if (terminal) {
            terminalEmitted = true
            break
          }
        }
        if (terminalEmitted) break
      }
    } finally {
      controller.signal.removeEventListener('abort', onStreamAbort)
      try {
        const pending = reader.cancel()
        if (pending && typeof pending.catch === 'function') pending.catch(() => {})
      } catch {}
      try { reader.releaseLock() } catch {}
    }
  } finally {
    cleanup()
  }
}

function reasonFromFailure(failure, kind = 'error') {
  return { kind, failure }
}

// ── adapter factory ─────────────────────────────────────────────────────────

/**
 * Create the isolated `commandcode-go` adapter.
 *
 * @param {object} [options]
 * @param {Function} [options.fetch] - fetch implementation (default globalThis.fetch).
 * @param {Function} [options.resolveApiKey] - called only after the guard allows; returns the API key string.
 * @param {object|Function} [options.account] / {Function} [options.getAccount] - Go account info (or async getter).
 * @param {object} [options.guard] - object with `canUse(accountInfo)`; absence means denied.
 * @param {object|Function} [options.getGuardState] - alternative returning a guard, a decision or a guard state.
 * @param {Array|Function} [options.models] - model catalog entries or async catalog getter.
 * @param {Function} [options.now] - optional clock used for the request date.
 * @param {object|Function} [options.timer] - optional timer with setTimeout/clearTimeout.
 * @param {number} [options.timeoutMs] - total request timeout; defaults to 120 s, <= 0 disables.
 * @returns adapter object matching the host's `LlmAdapter` surface for route `commandcode-go`.
 */
export function createGoProviderAdapter(options = {}) {
  if (!isRecord(options)) throw new TypeError('options must be an object')
  const config = { ...options }

  async function listModels(provider) {
    if (provider !== GO_PROVIDER_ID) {
      throw new GoProviderError(
        `Command Code Go adapter does not own provider route "${String(provider)}"`,
        'UNSUPPORTED_PROVIDER',
      )
    }
    const models = await loadCatalog(config)
    return models.map(toListedModel)
  }

  async function resolveModel(provider, model, signal) {
    if (provider !== GO_PROVIDER_ID) {
      throw new GoProviderError(
        `Command Code Go adapter does not own provider route "${String(provider)}"`,
        'UNSUPPORTED_PROVIDER',
      )
    }
    if (signal?.aborted) throw abortError()
    if (typeof model !== 'string' || model.trim() === '') {
      throw new GoProviderError('model must be a non-empty string', 'UNKNOWN_MODEL')
    }
    const models = await loadCatalog(config)
    if (signal?.aborted) throw abortError()
    const found = models.find((entry) => entry.id === model)
    if (found === undefined) {
      throw new GoProviderError(`Unknown Command Code Go model "${model}"`, 'UNKNOWN_MODEL')
    }
    return detachResolvedModel(found)
  }

  return {
    providerInfo(provider) {
      return { id: typeof provider === 'string' && provider !== '' ? provider : GO_PROVIDER_ID, name: GO_PROVIDER_NAME }
    },
    providerRetryPolicy() {
      return GO_PROVIDER_RETRY_POLICY
    },
    imageRequestPricing() {
      return undefined
    },
    imageRequestTarget(_provider, _model, image) {
      return {
        width: image.width,
        height: image.height,
        maxImageBytes: image.bytes,
        imageTargetBytes: image.bytes,
      }
    },
    listModels,
    resolveModel,
    async prepareCall(provider, model, signal) {
      const resolved = await resolveModel(provider, model, signal)
      return {
        model: resolved,
        stream: (requestOptions) => streamGo(config, requestOptions),
      }
    },
    stream(requestOptions) {
      return streamGo(config, requestOptions)
    },
  }
}
