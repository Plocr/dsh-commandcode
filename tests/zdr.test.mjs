import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  DEFAULT_ZDR_CONFIG,
  ZDR_CAPABILITY,
  ZDR_EXCEPTION,
  ZDR_HEADER_NAME,
  ZDR_HEADER_VALUE,
  ZDR_HEADERS,
  ZDR_PRICE_NOTICE,
  ZDR_STATUS,
  ZDR_STATUS_DETAILS,
  ZDR_STATUS_LABELS,
  ZdrConfigError,
  classifyZdrError,
  deserializeZdrConfig,
  headersForRequest,
  isUnsupported422,
  normalizeCapability,
  normalizeZdrConfig,
  resolveZdrState,
  serializeZdrConfig,
  validateZdrConfig,
  zdrStatusDetail,
  zdrStatusText,
  zdrStatusView,
} from '../lib/zdr.js'

const MODEL = 'deepseek/deepseek-v4.1-flash'
const OTHER = 'qwen/qwen3.7-plus'
const HEADER = { 'x-cmd-zdr': '1' }

describe('ZDR default-off policy and explicit capability', () => {
  it('is off by default and returns no header without an explicit enable', () => {
    assert.equal(DEFAULT_ZDR_CONFIG.enabled, false)
    assert.deepEqual(DEFAULT_ZDR_CONFIG.exceptions, {})
    assert.deepEqual(DEFAULT_ZDR_CONFIG.capabilities, {})
    assert.equal(Object.isFrozen(DEFAULT_ZDR_CONFIG), true)
    assert.equal(ZDR_HEADER_NAME, 'x-cmd-zdr')
    assert.equal(ZDR_HEADER_VALUE, '1')
    assert.deepEqual(ZDR_HEADERS, HEADER)
    assert.deepEqual(headersForRequest({ model: MODEL }), {})
    assert.deepEqual(headersForRequest(), {})
    assert.deepEqual(headersForRequest(null), {})
    assert.equal(resolveZdrState({ model: MODEL }).status, ZDR_STATUS.OFF)
  })

  it('sends the header only when explicitly enabled and the model is explicitly supported', () => {
    const config = { enabled: true, capabilities: { [MODEL]: { zdr: 'supported' } } }
    assert.deepEqual(headersForRequest({ model: MODEL }, config), HEADER)
    assert.deepEqual(headersForRequest({ model: MODEL, policy: config }), HEADER)
    const state = resolveZdrState({ model: MODEL, config })
    assert.equal(state.status, ZDR_STATUS.ON)
    assert.equal(state.capability, ZDR_CAPABILITY.SUPPORTED)
    assert.equal(state.sendHeader, true)
    assert.equal(state.source, 'global')

    const runtime = resolveZdrState({ model: MODEL, enabled: true, capability: 'supported' })
    assert.equal(runtime.status, ZDR_STATUS.ON)
    assert.equal(runtime.source, 'runtime')
    assert.deepEqual(runtime.headers, HEADER)
  })

  it('never guesses capability from a model or provider name', () => {
    for (const model of ['zdr-model', 'deepseek-v4.1-zdr', 'gpt-zdr', 'provider/zdr', 'models-unfiltered']) {
      const state = resolveZdrState({ model, enabled: true, provider: 'zdr-route' })
      assert.equal(state.capability, ZDR_CAPABILITY.UNKNOWN, `${model} must stay unknown`)
      assert.equal(state.status, ZDR_STATUS.UNKNOWN)
      assert.equal(state.sendHeader, false)
      assert.deepEqual(headersForRequest({ model, enabled: true, provider: 'zdr-route' }), {})
    }
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: true, policy: { enabled: true, capabilities: { [MODEL]: 'unknown' } } }), {})
    const unsupported = resolveZdrState({ model: MODEL, enabled: true, capability: 'unsupported' })
    assert.equal(unsupported.capability, ZDR_CAPABILITY.UNSUPPORTED)
    assert.equal(unsupported.status, ZDR_STATUS.UNSUPPORTED)
    assert.equal(unsupported.sendHeader, false)
    assert.deepEqual(unsupported.headers, {})
  })

  it('normalizes only explicit capability declarations', () => {
    assert.equal(normalizeCapability('supported'), 'supported')
    assert.equal(normalizeCapability('known'), 'supported')
    assert.equal(normalizeCapability(' SUPPORTED '), 'supported')
    assert.equal(normalizeCapability({ zdr: 'supported' }), 'supported')
    assert.equal(normalizeCapability({ zdr: 'known' }), 'supported')
    assert.equal(normalizeCapability({ zdr: true }), 'supported')
    assert.equal(normalizeCapability(true), 'supported')
    assert.equal(normalizeCapability('unsupported'), 'unsupported')
    assert.equal(normalizeCapability(false), 'unsupported')
    assert.equal(normalizeCapability({ zdr: false }), 'unsupported')
    assert.equal(normalizeCapability('unknown'), 'unknown')
    assert.equal(normalizeCapability(''), 'unknown')
    assert.equal(normalizeCapability(undefined), 'unknown')
    assert.equal(normalizeCapability(null), 'unknown')
    assert.equal(normalizeCapability('maybe'), 'unknown')
    assert.equal(normalizeCapability(42), 'unknown')
    assert.equal(normalizeCapability({}), 'unknown')
    assert.equal(normalizeCapability({ other: 'supported' }), 'unknown')
    assert.equal(normalizeCapability({ zdr: 'probably' }), 'unknown')
  })

  it('keeps capability per model and lets the request declaration override it', () => {
    const config = { enabled: true, capabilities: { [MODEL]: 'supported' } }
    assert.deepEqual(headersForRequest({ model: OTHER }, config), {})
    assert.equal(resolveZdrState({ model: OTHER }, config).status, ZDR_STATUS.UNKNOWN)
    assert.deepEqual(headersForRequest({ model: MODEL, config, capability: 'unsupported' }), {})
    assert.deepEqual(headersForRequest({ model: OTHER, config, capability: 'supported' }), HEADER)
  })

  it('supports provider-qualified keys with a bare-model fallback', () => {
    const qualified = { enabled: true, capabilities: { [`route/${MODEL}`]: 'supported' } }
    assert.deepEqual(headersForRequest({ model: MODEL, provider: 'route' }, qualified), HEADER)
    assert.deepEqual(headersForRequest({ model: MODEL, provider: 'other' }, qualified), {})
    assert.deepEqual(headersForRequest({ model: { id: MODEL, provider: 'route' }, config: qualified }), HEADER)

    const bare = { enabled: true, capabilities: { [MODEL]: 'supported' } }
    assert.deepEqual(headersForRequest({ model: MODEL, provider: 'route' }, bare), HEADER)
  })

  it('returns a fresh header object for every call', () => {
    const config = { enabled: true, capabilities: { [MODEL]: 'supported' } }
    const first = headersForRequest({ model: MODEL }, config)
    const second = headersForRequest({ model: MODEL }, config)
    assert.deepEqual(first, HEADER)
    assert.notEqual(first, second)
    first['x-cmd-zdr'] = 'tampered'
    assert.deepEqual(second, HEADER)
    assert.deepEqual(ZDR_HEADERS, HEADER)
  })

  it('fails closed for a missing or blank model even with an exception', () => {
    assert.deepEqual(headersForRequest({ enabled: true, capability: 'supported' }), {})
    assert.deepEqual(headersForRequest({ model: '   ', enabled: true, capability: 'supported' }), {})
    assert.deepEqual(headersForRequest({ model: '', enabled: true, exception: 'on', capability: 'supported' }), {})
    assert.deepEqual(headersForRequest({ model: '   ', policy: { enabled: true, exceptions: { '': 'on' } } }), {})
    const state = resolveZdrState({ model: '', enabled: true, exception: 'on', capability: 'supported' })
    assert.equal(state.sendHeader, false)
    assert.deepEqual(state.headers, {})
  })
})

describe('ZDR global switch and per-model exceptions', () => {
  it('lets an explicit on exception enable one model while the global switch is off', () => {
    const config = { enabled: false, exceptions: { [MODEL]: 'on' } }
    const state = resolveZdrState({ model: MODEL, config })
    assert.equal(state.status, ZDR_STATUS.ON, 'an explicit runtime exception authorizes an unknown model')
    assert.equal(state.capability, ZDR_CAPABILITY.UNKNOWN)
    assert.equal(state.source, 'exception-on')
    assert.equal(state.sendHeader, true)
    assert.deepEqual(state.headers, HEADER)
    assert.deepEqual(headersForRequest({ model: OTHER, config }), {}, 'the exception is limited to its model')
  })

  it('lets an off exception disable one supported model while the global switch is on', () => {
    const config = { enabled: true, capabilities: { [MODEL]: 'supported', [OTHER]: 'supported' }, exceptions: { [MODEL]: 'off' } }
    const state = resolveZdrState({ model: MODEL, config })
    assert.equal(state.status, ZDR_STATUS.OFF)
    assert.equal(state.source, 'exception-off')
    assert.equal(state.sendHeader, false)
    assert.deepEqual(state.headers, {})
    assert.deepEqual(headersForRequest({ model: OTHER, config }), HEADER)
  })

  it('treats an on exception as explicit user intent even when capability is unknown or unsupported', () => {
    for (const capability of ['unknown', 'unsupported']) {
      const state = resolveZdrState({ model: MODEL, config: { enabled: true, exceptions: { [MODEL]: 'on' } }, capability })
      assert.equal(state.status, ZDR_STATUS.ON, `exception on with ${capability} capability`)
      assert.equal(state.sendHeader, true)
      assert.deepEqual(state.headers, HEADER)
    }
  })

  it('gives exceptions precedence over the runtime enabled override, and vice versa at request level', () => {
    const configOff = { enabled: false, exceptions: { [MODEL]: 'off' } }
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: false, capability: 'supported', config: configOff }), {})
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: true, capability: 'supported', config: configOff }), {})
    assert.equal(resolveZdrState({ model: MODEL, enabled: true, capability: 'supported', config: configOff }).source, 'exception-off')

    const configOn = { enabled: false, exceptions: { [MODEL]: 'on' } }
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: false, capability: 'supported', config: configOn }), HEADER)
    assert.equal(resolveZdrState({ model: MODEL, enabled: false, config: configOn }).source, 'exception-on')

    const base = { enabled: false, exceptions: { [MODEL]: 'off' }, capabilities: { [MODEL]: 'supported' } }
    assert.deepEqual(headersForRequest({ model: MODEL, config: base, exception: 'on' }), HEADER)
    assert.equal(resolveZdrState({ model: MODEL, config: base, exception: 'on' }).source, 'exception-on')
    const onBase = { enabled: true, exceptions: { [MODEL]: 'on' } }
    assert.deepEqual(headersForRequest({ model: MODEL, config: onBase, exception: 'off' }), {})
    assert.equal(resolveZdrState({ model: MODEL, config: onBase, exception: 'off' }).source, 'exception-off')
  })

  it('uses provider-qualified exception keys before the bare model key', () => {
    const config = { exceptions: { [`route/${MODEL}`]: 'on', [MODEL]: 'off' } }
    assert.deepEqual(headersForRequest({ model: MODEL, provider: 'route', config }), HEADER)
    assert.deepEqual(headersForRequest({ model: MODEL, provider: 'other', config }), {})
    assert.equal(resolveZdrState({ model: MODEL, provider: 'route', config }).exception, 'on')
    assert.equal(resolveZdrState({ model: MODEL, provider: 'other', config }).exception, 'off')
  })

  it('enabled:true alone does not authorize an unknown or unsupported capability', () => {
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: true }), {})
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: true, capability: 'unknown' }), {})
    assert.deepEqual(headersForRequest({ model: MODEL, enabled: true, capability: 'unsupported' }), {})
    assert.equal(resolveZdrState({ model: MODEL, enabled: true, capability: 'unknown' }).status, ZDR_STATUS.UNKNOWN)
    assert.equal(resolveZdrState({ model: MODEL, enabled: true, capability: 'unsupported' }).status, ZDR_STATUS.UNSUPPORTED)
  })
})

describe('ZDR config validation and serialization', () => {
  it('accepts missing/partial config and fills fail-closed defaults', () => {
    const empty = validateZdrConfig(undefined)
    assert.equal(empty.ok, true)
    assert.deepEqual(empty.errors, [])
    assert.deepEqual(empty.config, DEFAULT_ZDR_CONFIG)
    assert.deepEqual(validateZdrConfig({}).config, DEFAULT_ZDR_CONFIG)
    assert.deepEqual(normalizeZdrConfig({}), DEFAULT_ZDR_CONFIG)
    assert.deepEqual(normalizeZdrConfig(DEFAULT_ZDR_CONFIG), DEFAULT_ZDR_CONFIG)
    assert.deepEqual(normalizeZdrConfig({ enabled: true, extra: 'ignored' }), { enabled: true, exceptions: {}, capabilities: {} })
    assert.deepEqual(normalizeZdrConfig({ exceptions: { ' model-a ': 'ON' } }).exceptions, { 'model-a': 'on' })
  })

  it('reports every invalid field and degrades invalid entries to no-send defaults', () => {
    const bad = {
      enabled: 'yes',
      exceptions: { [MODEL]: 'sometimes', '': 'on', good: 'OFF' },
      capabilities: { [MODEL]: 'probably', [OTHER]: { zdr: 'supported' }, 'trunk-model': true },
    }
    const result = validateZdrConfig(bad)
    assert.equal(result.ok, false)
    assert.equal(result.errors.length, 4, result.errors.join('\n'))
    assert.equal(result.config.enabled, false)
    assert.deepEqual(result.config.exceptions, { good: 'off' })
    assert.deepEqual(result.config.capabilities, {
      [MODEL]: 'unknown',
      [OTHER]: 'supported',
      'trunk-model': 'supported',
    })

    assert.equal(validateZdrConfig('nope').ok, false)
    assert.equal(validateZdrConfig([]).ok, false)
    assert.equal(validateZdrConfig({ exceptions: null }).ok, false)
    assert.equal(validateZdrConfig({ capabilities: null }).ok, false)
    assert.equal(validateZdrConfig({ exceptions: [] }).ok, false)
    assert.equal(validateZdrConfig({ capabilities: {} }).ok, true)
  })

  it('normalizeZdrConfig throws a coded error for invalid config', () => {
    assert.throws(() => normalizeZdrConfig({ enabled: 'yes', exceptions: { [MODEL]: 'sometimes' } }), (error) => {
      assert.ok(error instanceof ZdrConfigError)
      assert.equal(error.name, 'ZdrConfigError')
      assert.equal(error.code, 'invalid-zdr-config')
      assert.equal(error.errors.length, 2)
      return true
    })
  })

  it('serializes canonical sorted JSON and round-trips it', () => {
    const input = {
      enabled: true,
      exceptions: { z: 'off', a: 'on' },
      capabilities: { m2: { zdr: 'supported' }, m1: false },
    }
    const serialized = serializeZdrConfig(input)
    assert.equal(
      serialized,
      '{"enabled":true,"exceptions":{"a":"on","z":"off"},"capabilities":{"m1":"unsupported","m2":"supported"}}',
    )
    const roundTrip = deserializeZdrConfig(serialized)
    assert.deepEqual(roundTrip, {
      enabled: true,
      exceptions: { a: 'on', z: 'off' },
      capabilities: { m1: 'unsupported', m2: 'supported' },
    })
    assert.equal(serializeZdrConfig(roundTrip), serialized)
  })

  it('rejects malformed serialized configs with distinct codes', () => {
    assert.throws(() => deserializeZdrConfig('{not json'), (error) => {
      assert.ok(error instanceof ZdrConfigError)
      assert.equal(error.code, 'invalid-zdr-json')
      return true
    })
    assert.throws(() => deserializeZdrConfig(123), (error) => {
      assert.equal(error.code, 'invalid-zdr-json')
      return true
    })
    assert.throws(() => deserializeZdrConfig('{"enabled":"yes"}'), (error) => {
      assert.equal(error.code, 'invalid-zdr-config')
      return true
    })
  })

  it('keeps request paths tolerant of invalid config while failing closed', () => {
    const bad = { enabled: 'yes', exceptions: { [MODEL]: 'sometimes' }, capabilities: { [MODEL]: 'probably' } }
    const state = resolveZdrState({ model: MODEL, config: bad })
    assert.equal(state.sendHeader, false)
    assert.deepEqual(state.headers, {})
    assert.equal(state.capability, 'unknown')
    assert.ok(Array.isArray(state.configErrors) && state.configErrors.length === 3)
  })
})

describe('ZDR 422 detection and no automatic header-stripping retry', () => {
  it('detects HTTP 422 and explicit unsupported-ZDR error text', () => {
    assert.equal(isUnsupported422(422), true)
    assert.equal(isUnsupported422(422, { message: 'Unprocessable Entity' }), true)
    assert.equal(isUnsupported422(422, null), true)
    assert.equal(isUnsupported422({ status: 422, message: 'nope' }), true)
    assert.equal(isUnsupported422(undefined, { statusCode: 422 }), true)
    assert.equal(isUnsupported422(undefined, { message: 'x-cmd-zdr header is unsupported' }), true)
    assert.equal(isUnsupported422(500, new Error('x-cmd-zdr header unsupported')), true)
    assert.equal(isUnsupported422(400, { message: 'bad request' }), false)
    assert.equal(isUnsupported422(400, new Error('temperature must be <= 2')), false)
    assert.equal(isUnsupported422(undefined, new Error('connection reset')), false)
    assert.equal(isUnsupported422(404, { message: 'model not found' }), false)
  })

  it('classifies a 422 as an unsupported ZDR error and never asks for a header-stripping retry', () => {
    const rejected = classifyZdrError(422, { message: 'x-cmd-zdr unsupported' })
    assert.equal(rejected.kind, 'zdr-unsupported')
    assert.equal(rejected.statusKey, 'error')
    assert.equal(rejected.status, 422)
    assert.equal(rejected.unsupported, true)
    assert.equal(rejected.retryWithoutHeader, false)
    assert.equal(rejected.keepHeader, true)
    assert.match(rejected.message.zh, /不会自动去掉 ZDR 请求头重试/)
    assert.match(rejected.message.en, /will not be retried automatically without the ZDR header/)
  })

  it('also refuses automatic header-stripping retry for non-422 failures', () => {
    const failed = classifyZdrError(500, new Error('boom'))
    assert.equal(failed.kind, 'zdr-failed')
    assert.equal(failed.status, 500)
    assert.equal(failed.unsupported, false)
    assert.equal(failed.retryWithoutHeader, false)
    assert.equal(failed.keepHeader, true)

    const singleArgument = classifyZdrError({ status: 422, message: 'Unprocessable Entity' })
    assert.equal(singleArgument.status, 422)
    assert.equal(singleArgument.unsupported, true)
    assert.equal(singleArgument.retryWithoutHeader, false)
  })

  it('surfaces an error state while preserving the policy and sending decision', () => {
    const state = resolveZdrState({
      model: MODEL,
      enabled: true,
      capability: 'supported',
      status: 422,
      error: { message: 'x-cmd-zdr header unsupported' },
    })
    assert.equal(state.status, ZDR_STATUS.ERROR)
    assert.equal(state.error.kind, 'zdr-unsupported')
    assert.equal(state.error.status, 422)
    assert.equal(state.error.unsupported, true)
    assert.equal(state.error.retryWithoutHeader, false)
    assert.equal(state.retryWithoutHeader, false)
    assert.equal(state.sendHeader, true, 'the configured policy is preserved; the failing call is simply not auto-retried')
    assert.deepEqual(state.headers, HEADER)

    const textError = resolveZdrState({ model: MODEL, enabled: true, capability: 'supported', error: new Error('x-cmd-zdr header unsupported') })
    assert.equal(textError.status, ZDR_STATUS.ERROR)
    assert.equal(textError.error.unsupported, true)
    assert.equal(textError.error.retryWithoutHeader, false)

    const plainError = resolveZdrState({ model: MODEL, enabled: true, capability: 'supported', error: new Error('network down') })
    assert.equal(plainError.status, ZDR_STATUS.ERROR)
    assert.equal(plainError.error.unsupported, false)
    assert.equal(plainError.error.retryWithoutHeader, false)
  })
})

describe('ZDR user-visible status and price notice', () => {
  it('has distinct localized labels and details for every status', () => {
    const statuses = Object.values(ZDR_STATUS)
    assert.deepEqual(statuses, ['off', 'on', 'unsupported', 'unknown', 'error'])
    for (const status of statuses) {
      const zh = zdrStatusText(status, 'zh')
      const en = zdrStatusText(status, 'en')
      assert.ok(zh.length > 0, `${status} zh label`)
      assert.ok(en.length > 0, `${status} en label`)
      assert.notEqual(zh, en, `${status} label languages differ`)
      assert.equal(zdrStatusText(status), zh)
      assert.ok(zdrStatusDetail(status, 'zh').length > 0)
      assert.ok(zdrStatusDetail(status, 'en').length > 0)
      assert.deepEqual(ZDR_STATUS_LABELS[status], { zh, en })
      assert.ok(Object.hasOwn(ZDR_STATUS_DETAILS, status))
    }
    assert.equal(new Set(statuses.map((status) => zdrStatusText(status, 'zh'))).size, statuses.length)
    assert.equal(new Set(statuses.map((status) => zdrStatusText(status, 'en'))).size, statuses.length)
    assert.equal(zdrStatusText('off'), 'ZDR 已关闭')
    assert.equal(zdrStatusText('on', 'en'), 'ZDR on')
    assert.equal(zdrStatusText('unsupported', 'en-US'), 'ZDR unsupported')
    assert.equal(zdrStatusText('bogus'), '')
    assert.equal(zdrStatusDetail('bogus'), '')
    assert.match(zdrStatusDetail('on', 'zh'), /x-cmd-zdr: 1/)
    assert.match(zdrStatusDetail('unknown', 'zh'), /不会假设支持/)
    assert.match(zdrStatusDetail('error', 'zh'), /不会自动去掉/)
    assert.match(zdrStatusDetail('error', 'en'), /never retried automatically/)
  })

  it('always states that ZDR may cost more and that Studio is the price source', () => {
    assert.match(ZDR_PRICE_NOTICE.zh, /可能更贵/)
    assert.match(ZDR_PRICE_NOTICE.zh, /Studio/)
    assert.match(ZDR_PRICE_NOTICE.zh, /真实单价/)
    assert.match(ZDR_PRICE_NOTICE.en, /may cost more/i)
    assert.match(ZDR_PRICE_NOTICE.en, /Studio/)
    assert.match(ZDR_PRICE_NOTICE.en, /unit prices/)
  })

  it('renders a localized view for the model selector and usage page', () => {
    const offView = zdrStatusView(resolveZdrState({ model: MODEL }), 'zh')
    assert.equal(offView.status, 'off')
    assert.equal(offView.label, 'ZDR 已关闭')
    assert.equal(offView.sendHeader, false)
    assert.equal(offView.retryWithoutHeader, false)
    assert.equal(offView.priceNotice, ZDR_PRICE_NOTICE.zh)
    assert.equal(offView.capability, 'unknown')

    const onView = zdrStatusView(resolveZdrState({ model: MODEL, enabled: true, capability: 'supported' }), 'en')
    assert.equal(onView.status, 'on')
    assert.equal(onView.label, 'ZDR on')
    assert.equal(onView.sendHeader, true)
    assert.equal(onView.capability, 'supported')
    assert.match(onView.priceNotice, /Studio/)

    const unknownView = zdrStatusView(resolveZdrState({ model: MODEL, enabled: true }), 'zh')
    assert.equal(unknownView.status, 'unknown')
    assert.equal(unknownView.sendHeader, false)
    assert.match(unknownView.detail, /不会假设支持/)

    const unsupportedView = zdrStatusView(resolveZdrState({ model: MODEL, enabled: true, capability: 'unsupported' }), 'en')
    assert.equal(unsupportedView.status, 'unsupported')
    assert.equal(unsupportedView.sendHeader, false)

    const errorState = resolveZdrState({
      model: MODEL,
      enabled: true,
      capability: 'supported',
      status: 422,
      error: { message: 'x-cmd-zdr unsupported' },
    })
    const errorView = zdrStatusView(errorState, 'zh')
    assert.equal(errorView.status, 'error')
    assert.equal(errorView.label, 'ZDR 请求出错')
    assert.equal(errorView.retryWithoutHeader, false)
    assert.equal(errorView.error.unsupported, true)
    assert.equal(errorView.sendHeader, true)
    assert.match(errorView.priceNotice, /Studio/)

    const unknownFallback = zdrStatusView('not-a-status', 'en')
    assert.equal(unknownFallback.status, 'unknown')
    assert.equal(unknownFallback.label, 'ZDR unknown')
    assert.equal(unknownFallback.retryWithoutHeader, false)

    for (const status of Object.values(ZDR_STATUS)) {
      const view = zdrStatusView(status, 'en')
      assert.equal(view.retryWithoutHeader, false)
      assert.match(view.priceNotice, /Studio/)
      assert.ok(view.label.length > 0)
      assert.ok(view.detail.length > 0)
    }
  })
})
