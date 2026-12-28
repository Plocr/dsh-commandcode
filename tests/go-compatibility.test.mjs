import test from 'node:test'
import assert from 'node:assert/strict'

import {
  GO_COMPAT_BASE_URL,
  GO_COMPAT_CONSENT_DEFAULT_CHECKED,
  GO_COMPAT_CONSENT_VERSION,
  GO_COMPAT_COPY,
  GO_COMPAT_DEFAULT_ENABLED,
  GO_COMPAT_DEFAULT_HEADER_PROFILE,
  GO_COMPAT_FALLBACK_POLICY,
  GO_COMPAT_GENERATE_PATH,
  GO_COMPAT_HEADER_VERSION,
  GO_COMPAT_IMPLEMENTATION_VERSION,
  GO_COMPAT_MESSAGE_KEYS,
  GO_COMPAT_UI_DEFAULTS,
  GoCompatibilityGuard,
  buildGenerateRequest,
  buildGoGenerateHeaders,
  classifyAccount,
  classifyGenerateHttpError,
  copyFor,
  createGenerateEventParser,
  createGoCompatibilityGuard,
  goGenerateUrl,
  isGoAccount,
  parseGenerateEventLine,
  parseGenerateEventStream,
  toWireMessages,
  toWireSystem,
  toWireToolName,
  toWireTools,
  userMessage,
  userMessageKey,
} from '../lib/go-compatibility.js'

const GO = Object.freeze({ planId: 'individual-go' })
const GOAT = Object.freeze({ planId: 'individual-goat' })
const CLOCK = '2026-12-28T00:00:00.000Z'
const CONSENT_REQUEST = Object.freeze({
  accepted: true,
  consentVersion: GO_COMPAT_CONSENT_VERSION,
  implementationVersion: GO_COMPAT_IMPLEMENTATION_VERSION,
  headerVersion: GO_COMPAT_HEADER_VERSION,
})

function makeGuard(options = {}) {
  return new GoCompatibilityGuard({ now: () => new Date(CLOCK), ...options })
}

test('defaults: Go experimental compatibility is off and never shown for non-Go accounts', () => {
  assert.equal(GO_COMPAT_DEFAULT_ENABLED, false)
  assert.equal(GO_COMPAT_CONSENT_DEFAULT_CHECKED, false)
  assert.deepEqual(GO_COMPAT_UI_DEFAULTS, {
    defaultEnabled: false,
    defaultAccepted: false,
    visibleOnlyForGo: true,
  })
  const guard = makeGuard()
  assert.equal(guard.killSwitch, false)
  assert.deepEqual(guard.toJSON(), { schemaVersion: 1, enabled: false, consent: null })
  assert.deepEqual(guard.canUse(GO), {
    allowed: false,
    visible: true,
    reason: 'consent-required',
    messageKey: GO_COMPAT_MESSAGE_KEYS.defaultOff,
    needsConsent: true,
    needsReconsent: false,
    changedVersions: [],
    consent: null,
    account: { kind: 'go', isGo: true, planId: 'individual-go' },
    versions: {
      consentVersion: GO_COMPAT_CONSENT_VERSION,
      implementationVersion: GO_COMPAT_IMPLEMENTATION_VERSION,
      headerVersion: GO_COMPAT_HEADER_VERSION,
    },
  })
  assert.equal(guard.canShow(GO), true)
  assert.equal(guard.canShow(GOAT), false)
  assert.equal(guard.canShow({}), false)
  assert.equal(guard.canUse(GOAT).allowed, false)
  assert.equal(guard.canUse(GOAT).visible, false)
  assert.equal(guard.canUse(GOAT).reason, 'not-go')
  assert.equal(createGoCompatibilityGuard().toJSON().enabled, false)
})

test('account classification is strict, fail-closed and distinguishes Go from GOAT', () => {
  const cases = [
    [null, 'unknown'],
    [undefined, 'unknown'],
    [42, 'unknown'],
    [{}, 'unknown'],
    [{ plan: 'go' }, 'go'],
    [{ plan: 'Go Plan' }, 'go'],
    [{ plan: 'goat' }, 'non-go'],
    [{ plan: { name: 'Go' } }, 'go'],
    [{ plan: { name: 'GOAT' } }, 'non-go'],
    [{ tier: 'Go' }, 'go'],
    [{ planId: 'individual-go' }, 'go'],
    [{ planId: 'individual-go-v1' }, 'go'],
    [{ planId: 'individual-goat' }, 'non-go'],
    [{ planId: 'individual-pro' }, 'non-go'],
    [{ planId: 'individual-pro-v1' }, 'non-go'],
    [{ planId: 'individual-provider' }, 'non-go'],
    [{ planId: 'individual-max' }, 'non-go'],
    [{ planId: 'individual-ultra' }, 'non-go'],
    [{ planId: 'teams-pro' }, 'non-go'],
    [{ subscription: { planId: 'individual-go', activePlanKnown: true } }, 'go'],
    [{ subscription: { planId: 'individual-goat', activePlanKnown: true } }, 'non-go'],
    [{ planId: 'individual-go', activePlanKnown: false }, 'unknown'],
    [{ subscription: { planId: 'individual-go', organizationSubscriptionUnavailable: true } }, 'unknown'],
    [{ planId: 'individual-go', blocked: 'invalid-key' }, 'unknown'],
    [{ planId: 'individual-go', subscription: { planId: 'individual-goat' } }, 'conflict'],
    [{ planId: 'individual-go', plan: { name: 'GOAT' } }, 'conflict'],
    [{ planId: 'individual-foo' }, 'unknown'],
    [{ planId: 'individual-foo', plan: { name: 'Go' } }, 'conflict'],
    [{ planId: 'individual-go', plan: { id: 'plan_123' } }, 'go'],
    [{
      plan: {
        planId: 'individual-go-v1', name: 'individual-go-v1', tierKnown: false, activePlanKnown: true,
      },
      subscription: {
        plan: '', title: 'Go', planId: 'individual-go-v1', activePlanKnown: true, tierKnown: false,
      },
    }, 'go'],
    [{
      plan: { planId: 'individual-goat', name: 'GOAT', tier: 'goat', activePlanKnown: true },
      subscription: { plan: 'goat', title: 'GOAT', planId: 'individual-goat', activePlanKnown: true },
    }, 'non-go'],
  ]
  for (const [accountInfo, kind] of cases) {
    const result = classifyAccount(accountInfo)
    assert.equal(result.kind, kind, JSON.stringify(accountInfo))
    assert.equal(result.isGo, kind === 'go', JSON.stringify(accountInfo))
    assert.equal(isGoAccount(accountInfo), kind === 'go', JSON.stringify(accountInfo))
  }
  assert.equal(classifyAccount({ subscription: { planId: 'individual-go' } }).planId, 'individual-go')
})

test('enable requires explicit accepted:true and exact current versions for a confirmed Go account', () => {
  const guard = makeGuard()
  const untouched = guard.toJSON()
  const attempts = [
    [CONSENT_REQUEST, undefined, 'account-unconfirmed'],
    [CONSENT_REQUEST, {}, 'account-unconfirmed'],
    [CONSENT_REQUEST, GOAT, 'not-go'],
    [CONSENT_REQUEST, { planId: 'individual-go', activePlanKnown: false }, 'account-unconfirmed'],
    [CONSENT_REQUEST, { planId: 'individual-go', plan: { name: 'GOAT' } }, 'account-unconfirmed'],
    [null, GO, 'consent-not-accepted'],
    [[], GO, 'consent-not-accepted'],
    [{ ...CONSENT_REQUEST, accepted: false }, GO, 'consent-not-accepted'],
    [{ ...CONSENT_REQUEST, accepted: 'true' }, GO, 'consent-not-accepted'],
    [{ ...CONSENT_REQUEST, accepted: 1 }, GO, 'consent-not-accepted'],
    [CONSENT_REQUEST, GO, null],
  ]
  for (const [request, accountInfo, expectedReason] of attempts) {
    const result = guard.enable(request, accountInfo)
    if (expectedReason === null) {
      assert.equal(result.ok, true)
    } else {
      assert.equal(result.ok, false, `${expectedReason}`)
      assert.equal(result.allowed, false)
      assert.equal(result.reason, expectedReason)
      assert.equal(result.messageKey, userMessageKey(expectedReason))
      assert.deepEqual(guard.toJSON(), untouched)
    }
  }
  assert.equal(guard.enable(CONSENT_REQUEST, GO).allowed, true)
  const enabled = makeGuard()
  enabled.disable()
  assert.equal(enabled.enable(CONSENT_REQUEST, GO).ok, true)
  assert.deepEqual(enabled.toJSON().consent, {
    accepted: true,
    acceptedAt: CLOCK,
    consentVersion: GO_COMPAT_CONSENT_VERSION,
    implementationVersion: GO_COMPAT_IMPLEMENTATION_VERSION,
    headerVersion: GO_COMPAT_HEADER_VERSION,
  })

  const stale = { ...CONSENT_REQUEST, headerVersion: '0.0.0' }
  const fresh = makeGuard()
  const mismatch = fresh.enable(stale, GO)
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.reason, 'version-mismatch')
  assert.deepEqual(mismatch.versionMismatches, ['headerVersion'])
  assert.equal(mismatch.allowed, false)
  assert.deepEqual(fresh.toJSON(), untouched)
  const missing = fresh.enable({ accepted: true }, GO)
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, 'version-mismatch')
  assert.deepEqual(missing.versionMismatches, [
    'consentVersion', 'implementationVersion', 'headerVersion',
  ])
})

test('enable records consent without storing secrets; returned copies cannot mutate state', () => {
  const guard = makeGuard()
  const dirtyRequest = {
    ...CONSENT_REQUEST,
    apiKey: 'user_SECRET_123',
    authorization: 'Bearer SECRET',
    token: 'tok_SECRET',
    headers: { authorization: 'Bearer SECRET' },
  }
  const dirtyAccount = {
    planId: 'individual-go',
    email: 'secret@example.com',
    apiKey: 'user_SECRET_123',
  }
  const result = guard.enable(dirtyRequest, dirtyAccount)
  assert.equal(result.ok, true)
  assert.equal(result.allowed, true)
  assert.equal(result.visible, true)
  assert.equal(result.reason, 'allowed')
  assert.equal(result.messageKey, null)
  assert.equal(result.needsConsent, false)
  assert.equal(result.needsReconsent, false)
  assert.deepEqual(result.account, { kind: 'go', isGo: true, planId: 'individual-go' })
  assert.deepEqual(Object.keys(guard.toJSON()).sort(), ['consent', 'enabled', 'schemaVersion'])
  assert.deepEqual(Object.keys(guard.toJSON().consent).sort(), [
    'accepted', 'acceptedAt', 'consentVersion', 'headerVersion', 'implementationVersion',
  ])
  const serialized = guard.serialize()
  assert.equal(serialized.includes('SECRET'), false)
  assert.equal(serialized.includes('secret@example.com'), false)
  const decision = guard.canUse(dirtyAccount)
  decision.consent.headerVersion = 'tampered'
  decision.versions.headerVersion = 'tampered'
  decision.account.planId = 'tampered'
  assert.equal(guard.toJSON().consent.headerVersion, GO_COMPAT_HEADER_VERSION)
  assert.equal(guard.toJSON().account, undefined)
  assert.equal(guard.canUse(GO).account.planId, 'individual-go')
  assert.equal(guard.canUse(GO).versions.headerVersion, GO_COMPAT_HEADER_VERSION)
})

test('paid and other plans remain hidden and cannot use Go, even after a Go consent was stored', () => {
  const guard = makeGuard()
  assert.equal(guard.enable(CONSENT_REQUEST, GO).ok, true)
  for (const accountInfo of [GOAT, { planId: 'individual-pro' }, { planId: 'individual-max' }, { plan: { name: 'GOAT' } }]) {
    const decision = guard.canUse(accountInfo)
    assert.equal(decision.allowed, false)
    assert.equal(decision.visible, false)
    assert.equal(decision.reason, 'not-go')
    assert.equal(decision.needsConsent, false)
    assert.equal(decision.needsReconsent, false)
    assert.equal(guard.canShow(accountInfo), false)
  }
  assert.equal(guard.enable(CONSENT_REQUEST, GOAT).ok, false)
  assert.equal(guard.canUse(GO).allowed, true)
  const disabled = makeGuard()
  assert.equal(disabled.enable(CONSENT_REQUEST, GOAT).ok, false)
  assert.equal(disabled.canUse(GO).reason, 'consent-required')
})

test('consent text, implementation or header version change requires fresh explicit consent', async (t) => {
  const base = makeGuard()
  assert.equal(base.enable(CONSENT_REQUEST, GO).ok, true)
  const saved = base.serialize()
  for (const field of ['consentVersion', 'implementationVersion', 'headerVersion']) {
    await t.test(field, () => {
      const nextVersions = { ...base.versions, [field]: `${base.versions[field]}-next` }
      const next = makeGuard({
        state: saved,
        versions: nextVersions,
        now: () => new Date('2026-12-29T00:00:00.000Z'),
      })
      const decision = next.canUse(GO)
      assert.equal(decision.allowed, false)
      assert.equal(decision.visible, true)
      assert.equal(decision.reason, 'reconsent-required')
      assert.equal(decision.needsReconsent, true)
      assert.equal(decision.changedVersions.includes(field), true)
      assert.equal(decision.consent[field], base.versions[field])
      assert.deepEqual(next.toJSON().consent, base.toJSON().consent)

      const oldAttempt = next.enable(CONSENT_REQUEST, GO)
      assert.equal(oldAttempt.ok, false)
      assert.equal(oldAttempt.allowed, false)
      assert.equal(oldAttempt.reason, 'version-mismatch')
      assert.equal(oldAttempt.versionMismatches.includes(field), true)
      assert.equal(next.canUse(GO).reason, 'reconsent-required')

      const paidDecision = next.canUse(GOAT)
      assert.equal(paidDecision.allowed, false)
      assert.equal(paidDecision.visible, false)
      assert.equal(paidDecision.reason, 'not-go')
      assert.equal(paidDecision.needsReconsent, false)

      const confirmed = next.enable({ ...CONSENT_REQUEST, ...nextVersions }, GO)
      assert.equal(confirmed.ok, true)
      assert.equal(confirmed.allowed, true)
      assert.equal(confirmed.reason, 'allowed')
      assert.equal(next.toJSON().consent[field], nextVersions[field])
      assert.equal(next.toJSON().consent.acceptedAt, '2026-12-29T00:00:00.000Z')
      assert.equal(next.canUse(GO).needsReconsent, false)
    })
  }
})

test('disable revokes consent and re-enable needs an explicit new acceptance', () => {
  const guard = makeGuard()
  guard.enable(CONSENT_REQUEST, GO)
  const revoked = guard.disable()
  assert.deepEqual(revoked, { schemaVersion: 1, enabled: false, consent: null })
  const decision = guard.canUse(GO)
  assert.equal(decision.allowed, false)
  assert.equal(decision.visible, true)
  assert.equal(decision.reason, 'consent-required')
  assert.equal(decision.needsConsent, true)
  assert.equal(decision.consent, null)
  const restored = GoCompatibilityGuard.fromJSON(guard.serialize(), { now: () => new Date(CLOCK) })
  assert.equal(restored.canUse(GO).allowed, false)
  assert.equal(restored.enable({ ...CONSENT_REQUEST, accepted: false }, GO).ok, false)
  assert.equal(guard.canUse(GO).allowed, false)
  assert.equal(guard.enable(CONSENT_REQUEST, GO).ok, true)
  assert.equal(guard.canUse(GO).allowed, true)
  assert.deepEqual(guard.disable(), { schemaVersion: 1, enabled: false, consent: null })
})

test('kill switch overrides stored consent and can be released or combined with disable', () => {
  const guard = makeGuard()
  guard.enable(CONSENT_REQUEST, GO)
  const stored = guard.toJSON()
  assert.equal(guard.setKillSwitch(true), true)
  const blocked = guard.canUse(GO)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.visible, false)
  assert.equal(blocked.reason, 'kill-switch')
  assert.equal(blocked.messageKey, GO_COMPAT_MESSAGE_KEYS.killSwitch)
  assert.equal(guard.canShow(GO), false)
  const denied = guard.enable(CONSENT_REQUEST, GO)
  assert.equal(denied.ok, false)
  assert.equal(denied.allowed, false)
  assert.equal(denied.reason, 'kill-switch')
  assert.deepEqual(guard.toJSON(), stored)

  const restored = makeGuard({ state: stored, killSwitch: true })
  assert.equal(restored.canUse(GO).reason, 'kill-switch')
  assert.equal(restored.setKillSwitch(false), false)
  assert.equal(restored.canUse(GO).allowed, true)
  assert.throws(() => restored.setKillSwitch('on'), TypeError)
  assert.throws(() => restored.setKillSwitch(1), TypeError)

  restored.setKillSwitch(true)
  restored.disable()
  assert.deepEqual(restored.toJSON(), { schemaVersion: 1, enabled: false, consent: null })
  restored.setKillSwitch(false)
  assert.equal(restored.canUse(GO).reason, 'consent-required')
  assert.equal(makeGuard({ killSwitch: true }).canUse(GO).reason, 'kill-switch')
})

test('state serialisation round-trips and malformed or secret-bearing state fails closed', () => {
  const guard = makeGuard()
  guard.enable(CONSENT_REQUEST, GO)
  const serialized = guard.serialize()
  const restored = GoCompatibilityGuard.fromJSON(serialized, { now: () => new Date('2027-01-01T00:00:00.000Z') })
  assert.deepEqual(restored.toJSON(), guard.toJSON())
  assert.equal(restored.canUse(GO).allowed, true)
  assert.equal(restored.canUse(GO).consent.acceptedAt, CLOCK)
  const stateCopy = restored.toJSON()
  stateCopy.consent.headerVersion = 'tampered'
  assert.equal(restored.toJSON().consent.headerVersion, GO_COMPAT_HEADER_VERSION)

  const invalidStates = [
    'not json',
    null,
    [],
    {},
    { schemaVersion: 0, enabled: false, consent: null },
    { schemaVersion: 2, enabled: true, consent: guard.toJSON().consent },
    { schemaVersion: 1, enabled: 'true', consent: guard.toJSON().consent },
    { schemaVersion: 1, enabled: true, consent: null },
    { schemaVersion: 1, enabled: true, consent: { ...guard.toJSON().consent, accepted: false } },
    { schemaVersion: 1, enabled: true, consent: { ...guard.toJSON().consent, acceptedAt: 'not a date' } },
    { schemaVersion: 1, enabled: true, consent: { ...guard.toJSON().consent, headerVersion: '' } },
    { schemaVersion: 1, enabled: true, consent: { ...guard.toJSON().consent, headerVersion: undefined } },
    { schemaVersion: 1, enabled: false, consent: guard.toJSON().consent },
  ]
  for (const input of invalidStates) {
    const fresh = makeGuard({ state: input })
    assert.deepEqual(fresh.toJSON(), { schemaVersion: 1, enabled: false, consent: null })
    assert.equal(fresh.canUse(GO).allowed, false)
    assert.equal(fresh.canUse(GO).reason, 'consent-required')
  }
  const corruption = makeGuard()
  corruption.enable(CONSENT_REQUEST, GO)
  assert.deepEqual(corruption.restore('bad'), { schemaVersion: 1, enabled: false, consent: null })
  assert.equal(corruption.canUse(GO).allowed, false)

  const dirtySaved = {
    schemaVersion: 1,
    enabled: true,
    apiKey: 'user_SECRET_SAVED',
    consent: {
      ...guard.toJSON().consent,
      token: 'tok_SECRET_SAVED',
      authorization: 'Bearer SECRET',
    },
  }
  const sanitized = makeGuard({ state: dirtySaved })
  assert.equal(sanitized.canUse(GO).allowed, true)
  assert.equal(sanitized.serialize().includes('SECRET'), false)
  assert.deepEqual(Object.keys(sanitized.toJSON().consent).sort(), [
    'accepted', 'acceptedAt', 'consentVersion', 'headerVersion', 'implementationVersion',
  ])
})

test('user copy keys exist in zh and en and disclose the non-official, header-spoofing risk', () => {
  const zhKeys = Object.keys(GO_COMPAT_COPY.zh).sort()
  const enKeys = Object.keys(GO_COMPAT_COPY.en).sort()
  assert.deepEqual(zhKeys, enKeys)
  const required = [
    'defaultOff', 'hiddenNotGo', 'consentTitle', 'unofficial', 'headerSpoofing', 'mayBreak',
    'accountRisk', 'upgradeGoat', 'checkbox', 'acceptRequired', 'reconsentRequired',
    'killSwitch', 'http401', 'http403', 'noFallback', 'enableAction', 'disableAction',
  ]
  for (const name of required) {
    const key = GO_COMPAT_MESSAGE_KEYS[name]
    assert.equal(typeof key, 'string')
    assert.equal(zhKeys.includes(key), true, `${name} zh`)
    assert.equal(enKeys.includes(key), true, `${name} en`)
    assert.equal(GO_COMPAT_COPY.zh[key].trim().length > 0, true, `${name} zh text`)
    assert.equal(GO_COMPAT_COPY.en[key].trim().length > 0, true, `${name} en text`)
  }
  assert.match(GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.unofficial], /不是.*官方/)
  assert.match(GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.unofficial], /授权/)
  assert.match(GO_COMPAT_COPY.en[GO_COMPAT_MESSAGE_KEYS.unofficial], /not an official/i)
  assert.match(GO_COMPAT_COPY.en[GO_COMPAT_MESSAGE_KEYS.unofficial], /authorized/i)
  assert.match(GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.headerSpoofing], /请求头/)
  assert.match(GO_COMPAT_COPY.en[GO_COMPAT_MESSAGE_KEYS.headerSpoofing], /headers/i)
  assert.match(GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.mayBreak], /失效/)
  assert.match(GO_COMPAT_COPY.en[GO_COMPAT_MESSAGE_KEYS.mayBreak], /stop working/i)
  assert.match(GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.accountRisk], /封禁/)
  assert.match(GO_COMPAT_COPY.en[GO_COMPAT_MESSAGE_KEYS.accountRisk], /suspension|termination/i)
  assert.match(GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.upgradeGoat], /GOAT.*Provider API/)
  assert.match(GO_COMPAT_COPY.en[GO_COMPAT_MESSAGE_KEYS.upgradeGoat], /GOAT.*Provider API/)

  assert.equal(userMessageKey('allowed'), null)
  assert.equal(userMessageKey('consent-required'), GO_COMPAT_MESSAGE_KEYS.defaultOff)
  assert.equal(userMessageKey('reconsent-required'), GO_COMPAT_MESSAGE_KEYS.reconsentRequired)
  assert.equal(userMessageKey('not-go'), GO_COMPAT_MESSAGE_KEYS.hiddenNotGo)
  assert.equal(userMessageKey('kill-switch'), GO_COMPAT_MESSAGE_KEYS.killSwitch)
  assert.equal(userMessageKey('does-not-exist'), null)
  const zh = userMessage('reconsent-required', 'zh')
  assert.equal(zh.key, GO_COMPAT_MESSAGE_KEYS.reconsentRequired)
  assert.match(zh.text, /重新阅读并确认/)
  const en = userMessage('reconsent-required', 'en')
  assert.equal(en.key, zh.key)
  assert.match(en.text, /Read the notice again/)
  assert.equal(userMessage('reconsent-required', 'fr').text, zh.text)
  assert.equal(userMessage('allowed'), null)
  assert.equal(copyFor('en')[GO_COMPAT_MESSAGE_KEYS.defaultOff].includes('off by default'), true)
  assert.equal(copyFor('fr')[GO_COMPAT_MESSAGE_KEYS.defaultOff], GO_COMPAT_COPY.zh[GO_COMPAT_MESSAGE_KEYS.defaultOff])
})

test('endpoint and default simulated headers match official command-code@1.100.3', () => {
  assert.equal(GO_COMPAT_GENERATE_PATH, '/v1/generate')
  assert.equal(GO_COMPAT_HEADER_VERSION, '1.100.3')
  assert.equal(goGenerateUrl(), `${GO_COMPAT_BASE_URL}/v1/generate`)
  assert.equal(goGenerateUrl('https://api.commandcode.ai/'), 'https://api.commandcode.ai/v1/generate')
  assert.equal(goGenerateUrl('http://localhost:9090'), 'http://localhost:9090/v1/generate')
  for (const bad of [
    '',
    'not a url',
    'ftp://api.commandcode.ai',
    'https://user:pass@api.commandcode.ai',
    'https://api.commandcode.ai?x=1',
    'https://api.commandcode.ai#frag',
    'https://api.commandcode.ai/provider/v1',
    'https://api.commandcode.ai/provider/v1/',
    'https://api.commandcode.ai/alpha',
    'https://api.commandcode.ai/v1',
  ]) {
    assert.throws(() => goGenerateUrl(bad), TypeError, bad)
  }

  assert.deepEqual(buildGoGenerateHeaders(), GO_COMPAT_DEFAULT_HEADER_PROFILE)
  assert.equal('x-co-flag' in GO_COMPAT_DEFAULT_HEADER_PROFILE, false)
  assert.equal('authorization' in GO_COMPAT_DEFAULT_HEADER_PROFILE, false)
  const headers = buildGoGenerateHeaders({
    apiKey: 'user_secret',
    cliVersion: '1.100.3',
    cliEnvironment: 'production',
    cliSurface: 'cli',
    cliSurfaceVersion: '1.0.0',
    sessionId: 'sess_1',
    projectSlug: 'project-a',
    tasteLearningEnabled: true,
    traceparent: '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01',
    zdr: true,
    moatCreditsFirst: true,
    ossPrimaryProvider: 'openai',
  })
  assert.equal(headers['content-type'], 'application/json')
  assert.equal(headers['user-agent'], 'cli')
  assert.equal(headers['x-command-code-version'], '1.100.3')
  assert.equal(headers['x-cli-environment'], 'production')
  assert.equal(headers['x-cli-surface'], 'cli')
  assert.equal(headers['x-cli-surface-version'], '1.0.0')
  assert.equal(headers['x-session-id'], 'sess_1')
  assert.equal(headers['x-project-slug'], 'project-a')
  assert.equal(headers['x-taste-learning'], 'true')
  assert.equal(headers.traceparent, '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01')
  assert.equal(headers['x-cmd-zdr'], '1')
  assert.equal(headers['x-cmd-moat-credits'], '1')
  assert.equal(headers['x-oss-primary-provider'], 'openai')
  assert.equal(headers.authorization, 'Bearer user_secret')
  assert.equal('x-co-flag' in headers, false)
  const minimal = buildGoGenerateHeaders({ cliSurface: null, apiKey: 'k' })
  assert.equal('x-cli-surface' in minimal, false)
  assert.equal(minimal.authorization, 'Bearer k')
  assert.throws(() => buildGoGenerateHeaders({ apiKey: 'bad\r\nheader' }), TypeError)
  assert.throws(() => buildGoGenerateHeaders({ tasteLearningEnabled: 'true' }), TypeError)
  assert.throws(() => buildGoGenerateHeaders({ sessionId: '' }), TypeError)
})

test('wire conversions: tool rename, tool schema, system sections and message turns', () => {
  assert.equal(toWireToolName('tool_search'), 'search_tools')
  assert.equal(toWireToolName('bash'), 'bash')
  const tools = [{ name: 'bash', description: 'run', parameters: { type: 'object', properties: {} } }]
  assert.deepEqual(toWireTools(tools), [{
    name: 'bash',
    description: 'run',
    input_schema: { type: 'object', properties: {} },
  }])
  assert.deepEqual(toWireTools([{ name: 'x' }]), [{ name: 'x', input_schema: {} }])
  assert.throws(() => toWireTools([{}]), TypeError)
  assert.throws(() => toWireTools('bad'), TypeError)

  assert.deepEqual(toWireSystem('sys'), [{ type: 'text', text: 'sys' }])
  assert.deepEqual(toWireSystem(''), [])
  assert.deepEqual(toWireSystem(undefined), [])
  assert.deepEqual(toWireSystem([{ text: 'a' }, { text: 'b', cache: true }]), [
    { type: 'text', text: 'a\n' },
    { type: 'text', text: 'b', cache_control: { type: 'ephemeral' } },
  ])
  assert.deepEqual(toWireSystem(['a', 'b']), [
    { type: 'text', text: 'a\n' },
    { type: 'text', text: 'b' },
  ])

  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'think' },
        { type: 'text', text: 'calling' },
        { type: 'tool_use', id: 'tu_1', name: 'bash', input: { command: 'ls' } },
        { type: 'tool_use', id: 'tu_2', name: 'tool_search', input: { query: 'x' } },
        { type: 'tool_use', id: 'tu_provider', name: 'web_search', input: {}, providerExecuted: true },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'tu_2', content: [{ type: 'text', text: 'search result' }] },
        { type: 'text', text: 'continue' },
      ],
    },
    {
      role: 'tool',
      toolCallId: 'tu_1',
      toolName: 'whatever',
      content: [{ type: 'text', text: 'ok' }, { type: 'text', text: 'done' }],
    },
    {
      role: 'user',
      content: [
        { type: 'image', source: { media_type: 'image/png', data: 'AAAA' } },
        { type: 'text', text: 'look' },
        { type: 'image', image: 'data:image/jpeg;base64,BBBB' },
      ],
    },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'missing', content: 'plain' }],
    },
  ]
  const snapshot = structuredClone(messages)
  const wire = toWireMessages(messages)
  assert.deepEqual(messages, snapshot)
  assert.deepEqual(wire, [
    { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'think' },
        { type: 'text', text: 'calling' },
        { type: 'tool-call', toolCallId: 'tu_1', toolName: 'bash', input: { command: 'ls' } },
        { type: 'tool-call', toolCallId: 'tu_2', toolName: 'search_tools', input: { query: 'x' } },
      ],
    },
    {
      role: 'tool',
      content: [{
        type: 'tool-result',
        toolCallId: 'tu_2',
        toolName: 'search_tools',
        output: { type: 'text', value: 'search result' },
      }],
    },
    { role: 'user', content: [{ type: 'text', text: 'continue' }] },
    {
      role: 'tool',
      content: [{
        type: 'tool-result',
        toolCallId: 'tu_1',
        toolName: 'bash',
        output: { type: 'text', value: 'ok\ndone' },
      }],
    },
    {
      role: 'user',
      content: [
        { type: 'image', image: 'data:image/png;base64,AAAA', mimeType: 'image/png' },
        { type: 'text', text: 'look' },
        { type: 'image', image: 'data:image/jpeg;base64,BBBB', mimeType: 'image/jpeg' },
      ],
    },
    {
      role: 'tool',
      content: [{
        type: 'tool-result',
        toolCallId: 'missing',
        toolName: 'unknown',
        output: { type: 'text', value: 'plain' },
      }],
    },
  ])
  assert.throws(() => toWireMessages('bad'), TypeError)
  assert.throws(() => toWireMessages([{ role: 'system', content: 'x' }]), TypeError)
  assert.throws(() => toWireMessages([{ role: 'user', content: [{ type: 'image' }] }]), TypeError)
})

test('image blocks accept only supported MIME types and strict standard base64', () => {
  const imagePart = (block) => toWireMessages([{ role: 'user', content: [block] }])[0].content[0]
  assert.deepEqual(imagePart({ type: 'image', source: { media_type: 'image/jpg', data: 'AA==' } }),
    { type: 'image', image: 'data:image/jpeg;base64,AA==', mimeType: 'image/jpeg' })
  assert.deepEqual(imagePart({ type: 'image', image: 'data:image/webp;base64,AAAA' }),
    { type: 'image', image: 'data:image/webp;base64,AAAA', mimeType: 'image/webp' })
  assert.deepEqual(imagePart({ type: 'image', data: 'AAA', mimeType: 'image/gif' }),
    { type: 'image', image: 'data:image/gif;base64,AAA', mimeType: 'image/gif' }, 'unpadded base64 is valid')

  const unsupportedMime = { type: 'image', source: { media_type: 'image/svg+xml', data: 'AAAA' } }
  assert.throws(() => imagePart(unsupportedMime), /MIME type must be png, jpeg, webp or gif/)
  assert.throws(() => imagePart({ type: 'image', image: 'data:image/png,AAAA' }), /must be base64-encoded/)
  assert.throws(() => imagePart({ type: 'image', image: 'data:text/html;base64,AAAA' }), /MIME type must be png/)
  assert.throws(() => imagePart({ type: 'image', image: 'data:image/png;base64,AAAA', mimeType: 'image/jpeg' }),
    /does not match its data URL/)
  assert.throws(() => imagePart({ type: 'image', data: 'AAAA', mimeType: 'text/html' }), /MIME type must be png/)
  for (const data of ['', 'A', 'A===', 'AA=A', 'AA A']) {
    assert.throws(() => imagePart({ type: 'image', source: { media_type: 'image/png', data } }),
      /non-empty standard base64/, JSON.stringify(data))
  }
  assert.throws(() => imagePart({ type: 'image', image: 'data:image/png;base64,' }), /non-empty standard base64/)
})

test('request builder mirrors the official envelope and params', () => {
  const threadId = '11111111-1111-4111-8111-111111111111'
  const input = {
    model: 'go-model',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [{ name: 'bash', description: 'run', input_schema: { type: 'object' } }],
    system: [{ text: 'sys1' }, { text: 'sys2', cache: true }],
    maxOutputTokens: 1234,
    temperature: 0.5,
    reasoningEffort: 'high',
    config: {
      workingDir: '/repo',
      date: '2026-12-28',
      environment: 'linux-x64',
      structure: ['src'],
      isGitRepo: true,
      currentBranch: 'main',
      mainBranch: 'main',
      gitStatus: 'clean',
      recentCommits: ['abc123 subject'],
    },
    permissionMode: 'bypass',
    threadId,
    mode: 'agent',
    promptCache: false,
    subagent: { name: 'x' },
  }
  assert.deepEqual(buildGenerateRequest(input), {
    config: {
      workingDir: '/repo',
      date: '2026-12-28',
      environment: 'linux-x64',
      structure: ['src'],
      isGitRepo: true,
      currentBranch: 'main',
      mainBranch: 'main',
      gitStatus: 'clean',
      recentCommits: ['abc123 subject'],
    },
    memory: null,
    taste: null,
    skills: null,
    permissionMode: 'auto-accept',
    threadId,
    mode: 'agent',
    promptCache: false,
    subagent: { name: 'x' },
    params: {
      model: 'go-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      tools: [{ name: 'bash', description: 'run', input_schema: { type: 'object' } }],
      system: [
        { type: 'text', text: 'sys1\n' },
        { type: 'text', text: 'sys2', cache_control: { type: 'ephemeral' } },
      ],
      max_tokens: 1234,
      stream: true,
      temperature: 0.5,
      reasoning_effort: 'high',
    },
  })

  const minimal = buildGenerateRequest({ model: 'go-model' })
  assert.deepEqual(minimal.params, {
    model: 'go-model',
    messages: [],
    tools: [],
    system: [],
    max_tokens: 64000,
    stream: true,
  })
  assert.equal(minimal.memory, null)
  assert.equal(minimal.taste, null)
  assert.equal(minimal.skills, null)
  assert.equal(minimal.permissionMode, 'standard')
  assert.equal('threadId' in minimal, false)
  assert.equal('mode' in minimal, false)
  assert.equal('promptCache' in minimal, false)
  assert.equal('subagent' in minimal, false)
  assert.equal(minimal.config.workingDir, process.cwd())
  assert.equal(minimal.config.environment, `${process.platform}-${process.arch}`)
  assert.match(minimal.config.date, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(minimal.config.structure, [])
  assert.deepEqual(minimal.config.recentCommits, [])
  assert.equal(minimal.config.isGitRepo, false)
  assert.equal(minimal.config.gitStatus, '')

  assert.equal(buildGenerateRequest({ model: 'm', reasoningEffort: 'off' }).params.reasoning_effort, 'off')
  assert.equal('reasoning_effort' in buildGenerateRequest({ model: 'm', reasoningEffort: 'turbo' }).params, false)
  assert.equal('reasoning_effort' in buildGenerateRequest({ model: 'm', reasoningEffort: 3 }).params, false)
  assert.deepEqual(buildGenerateRequest({ model: 'm', systemSections: [{ text: 's' }] }).params.system, [
    { type: 'text', text: 's' },
  ])
  assert.deepEqual(buildGenerateRequest({ model: 'm', system: 's' }).params.system, [{ type: 'text', text: 's' }])
  assert.equal(buildGenerateRequest({ model: 'm', permissionMode: 'plan' }).permissionMode, 'plan')
  assert.equal(buildGenerateRequest({ model: 'm', permissionMode: 'unknown' }).permissionMode, 'standard')
  assert.equal('threadId' in buildGenerateRequest({ model: 'm', threadId: 'not-a-uuid' }), false)
  assert.equal(buildGenerateRequest({ model: 'm', maxTokens: 42 }).params.max_tokens, 42)
  assert.equal(buildGenerateRequest({ model: 'm', maxOutputTokens: 64 }).params.max_tokens, 64)
  assert.throws(() => buildGenerateRequest(null), TypeError)
  assert.throws(() => buildGenerateRequest({ model: '' }), TypeError)
  assert.throws(() => buildGenerateRequest({ model: 'm', temperature: 'hot' }), TypeError)
  assert.throws(() => buildGenerateRequest({ model: 'm', maxOutputTokens: 0 }), TypeError)
  assert.throws(() => buildGenerateRequest({ model: 'm', maxOutputTokens: 1.5 }), TypeError)
  assert.throws(() => buildGenerateRequest({ model: 'm', maxTokens: NaN }), TypeError)
})

test('NDJSON line parser accepts bare events and ignores comments, blank and malformed lines', () => {
  assert.deepEqual(parseGenerateEventLine('  {"type":"text-delta","text":"hi"}  '), { type: 'text-delta', text: 'hi' })
  assert.deepEqual(parseGenerateEventLine('{"type":"error","error":{"message":"x"}}'), { type: 'error', error: { message: 'x' } })
  for (const line of ['', '   ', ': keep-alive', 'not json', '{"noType":true}', '[]', 'null', 'data: {"type":"x"}', '123']) {
    assert.equal(parseGenerateEventLine(line), null, line)
  }
  assert.throws(() => parseGenerateEventLine(null), TypeError)
})

const STREAM_TEXT = [
  '{"type":"text-delta","text":"你好"}\r\n',
  ': keep-alive\n',
  'not json\n',
  '{"type":"tool-call","toolCallId":"tu_1","toolName":"bash","input":{"command":"ls"}}\n',
  '{"noType":true}\n',
  '{"type":"finish","finishReason":"stop","rawFinishReason":"end_turn","totalUsage":{"inputTokens":10,"outputTokens":2}}\n',
  '{"type":"text-end"}',
].join('')

const STREAM_EVENTS = [
  { type: 'text-delta', text: '你好' },
  { type: 'tool-call', toolCallId: 'tu_1', toolName: 'bash', input: { command: 'ls' } },
  {
    type: 'finish',
    finishReason: 'stop',
    rawFinishReason: 'end_turn',
    totalUsage: { inputTokens: 10, outputTokens: 2 },
  },
  { type: 'text-end' },
]

test('incremental parser handles split UTF-8 chunks, CRLF and a final unterminated line', () => {
  const bytes = new TextEncoder().encode(STREAM_TEXT)
  const parser = createGenerateEventParser()
  const events = []
  const sizes = [1, 2, 3, 5, 8, 13, 21]
  let offset = 0
  let index = 0
  while (offset < bytes.length) {
    const size = sizes[index % sizes.length]
    index += 1
    events.push(...parser.push(bytes.subarray(offset, offset + size)))
    offset += size
  }
  events.push(...parser.end())
  assert.deepEqual(events, STREAM_EVENTS)
  assert.deepEqual(parser.end(), [])
  assert.throws(() => parser.push('{"type":"late"}\n'), /ended/)
  parser.reset()
  assert.throws(() => parser.push(123), TypeError)
  assert.throws(() => parser.push(null), TypeError)
  assert.deepEqual(parser.push('{"type":"ping"}\n'), [{ type: 'ping' }])
  assert.deepEqual(parser.end(), [])
})

test('async parser consumes a web ReadableStream without network access', async () => {
  const bytes = new TextEncoder().encode(STREAM_TEXT)
  const chunks = [bytes.subarray(0, 1), bytes.subarray(1, 7), bytes.subarray(7, 31), bytes.subarray(31)]
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  const events = []
  for await (const event of parseGenerateEventStream(stream)) events.push(event)
  assert.deepEqual(events, STREAM_EVENTS)
  await assert.rejects(() => parseGenerateEventStream(null).next(), TypeError)
  await assert.rejects(() => parseGenerateEventStream([]).next(), TypeError)
})

test('401/403 are preserved verbatim with no fallback, including upgrade_required', () => {
  assert.equal(GO_COMPAT_FALLBACK_POLICY.fallbackToOfficialCliForPaidAccount, false)
  assert.equal(GO_COMPAT_FALLBACK_POLICY.fallbackToProviderApiForGo, false)
  assert.equal(GO_COMPAT_FALLBACK_POLICY.fallbackOnAuthError, false)
  assert.equal(GO_COMPAT_FALLBACK_POLICY.preserveAuthErrorStatusAndBody, true)
  const unauthorizedBody = '{"success":false,"error":{"code":"invalid_key","message":"nope"}}'
  const unauthorized = classifyGenerateHttpError(401, unauthorizedBody)
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.kind, 'unauthorized')
  assert.equal(unauthorized.body, unauthorizedBody)
  assert.equal(unauthorized.displayBody, unauthorizedBody)
  assert.equal(unauthorized.preserveStatus, true)
  assert.equal(unauthorized.preserveBody, true)
  assert.equal(unauthorized.fallbackAllowed, false)
  assert.equal(unauthorized.messageKey, GO_COMPAT_MESSAGE_KEYS.http401)

  const upgradeBody = '{"success":false,"error":{"code":"upgrade_required","message":"Go plan works only in Command Code"}}'
  const forbidden = classifyGenerateHttpError(403, upgradeBody)
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.kind, 'forbidden')
  assert.equal(forbidden.body, upgradeBody)
  assert.equal(forbidden.displayBody, upgradeBody)
  assert.equal(forbidden.fallbackAllowed, false)
  assert.equal(forbidden.messageKey, GO_COMPAT_MESSAGE_KEYS.http403)

  const disabled = makeGuard()
  assert.equal(disabled.canUse(GO).allowed, false)
  assert.equal(classifyGenerateHttpError(403, upgradeBody).fallbackAllowed, false)
  for (const status of [400, 404, 429, 500, 503]) {
    const result = classifyGenerateHttpError(status, 'raw')
    assert.equal(result.body, 'raw')
    assert.equal(result.fallbackAllowed, false)
    assert.equal(result.preserveBody, true)
  }
  assert.equal(classifyGenerateHttpError(429, '').kind, 'rate-limit')
  assert.equal(classifyGenerateHttpError(500, '').kind, 'server')
  assert.equal(classifyGenerateHttpError(400, '').kind, 'invalid-request')
  assert.throws(() => classifyGenerateHttpError('401', ''), TypeError)
})
