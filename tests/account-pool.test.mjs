import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  ACCOUNT_POOL_STATE_VERSION,
  AccountPoolError,
  DEFAULT_QUOTA_COOLDOWN_MS,
  DEFAULT_RATE_LIMIT_COOLDOWN_MS,
  classifyFailure,
  createAccountPool,
  validateAccountId,
  validateCredentialRef,
  validateLabel,
  validateModelRules,
} from '../lib/account-pool.js'

const ALL_MODELS = [
  { id: 'primary', label: 'Primary', credentialRef: 'COMMANDCODE_PRIMARY_KEY', priority: 0, modelRules: '*' },
  { id: 'backup', name: 'Backup', credentialRef: 'COMMANDCODE_BACKUP_KEY', priority: 10, modelRules: '*' },
]

function expectPoolError(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof AccountPoolError, `expected AccountPoolError, got ${error}`)
    assert.equal(error.code, code)
    assert.equal(error.name, 'AccountPoolError')
    return true
  })
}

function makePool(accounts = ALL_MODELS, start = 1_000_000) {
  const clock = {
    now: start,
    at() { return this.now },
  }
  const pool = createAccountPool({ accounts, now: () => clock.now })
  return { pool, clock }
}

function assertNoSecret(value, secret) {
  assert.ok(!JSON.stringify(value).includes(secret), 'serialized/returned value must not contain the secret sentinel')
}

describe('account-pool entry validation and listing', () => {
  it('adds ordered entries with safe views and name alias', () => {
    const pool = createAccountPool({ now: () => 1000 })
    pool.add({ id: 'late', label: 'Late', credentialRef: 'LATE_KEY', priority: 20, modelRules: ['m2'] })
    pool.add({ id: 'first', name: 'First', credentialRef: 'FIRST_KEY', priority: -5 })
    pool.add({ id: 'middle', label: '  Middle  ', credentialRef: 'MIDDLE_KEY', modelRules: [] })
    const list = pool.list()
    assert.deepEqual(list.map((entry) => entry.id), ['first', 'late', 'middle'])
    assert.deepEqual(list.map((entry) => entry.priority), [-5, 20, 21])
    assert.equal(list[2].label, 'Middle')
    assert.equal(list[2].name, 'Middle')
    assert.deepEqual(list[1].modelRules, ['m2'])
    assert.deepEqual(list[2].modelRules, [])
    assert.equal(list[0].modelRules, '*')
    assert.equal(list[0].enabled, true)
    assert.deepEqual(list[0].status, { state: 'ready' })
    assert.equal(pool.get('first').credentialRef, 'FIRST_KEY')
  })

  it('defaults omitted priorities after explicit ones in listed order', () => {
    const pool = createAccountPool({
      accounts: [
        { id: 'explicit', label: 'Explicit', credentialRef: 'EXPLICIT_KEY', priority: 10 },
        { id: 'omitted', label: 'Omitted', credentialRef: 'OMITTED_KEY' },
        { id: 'second-omitted', label: 'Second omitted', credentialRef: 'SECOND_OMITTED_KEY' },
      ],
    })
    assert.deepEqual(pool.list().map((entry) => [entry.id, entry.priority]), [
      ['explicit', 10], ['omitted', 11], ['second-omitted', 12],
    ])
  })

  it('accepts keyword-only DSH credential references and rejects empty, whitespace, control or secret-shaped refs', () => {
    assert.equal(validateCredentialRef('COMMANDCODE_API_KEY'), 'COMMANDCODE_API_KEY')
    assert.equal(validateCredentialRef('_PRIVATE_2'), '_PRIVATE_2')
    for (const bad of ['', ' ', 'WITH SPACE', 'A/B', 'sk-live-abc', '1LEADING_DIGIT', 'A\nB', 'A\u0000B', 42, null]) {
      expectPoolError(() => validateCredentialRef(bad), 'invalid-entry')
    }
    const pool = createAccountPool()
    expectPoolError(() => pool.add({ id: 'x', label: 'X', credentialRef: ' ' }), 'invalid-entry')
  })

  it('rejects empty labels, control characters and invalid ids', () => {
    for (const bad of ['', '   ', 'line\nbreak', 'tab\tlabel', 'x'.repeat(121), 7]) {
      expectPoolError(() => validateLabel(bad), 'invalid-entry')
    }
    for (const bad of ['', '-leading', 'has space', '__proto__', 'constructor', 'prototype', 'a\u0001b', 'x'.repeat(65)]) {
      expectPoolError(() => validateAccountId(bad), 'invalid-entry')
    }
    const pool = createAccountPool()
    expectPoolError(() => pool.add({ id: 'ok', credentialRef: 'OK_KEY' }), 'invalid-entry')
    expectPoolError(() => pool.add({ id: 'ok', name: '   ', credentialRef: 'OK_KEY' }), 'invalid-entry')
    expectPoolError(() => pool.add({ id: 'ok', label: 'Ok', name: 'Different', credentialRef: 'OK_KEY' }), 'invalid-entry')
  })

  it('validates model rules and rejects non-wildcard strings', () => {
    assert.equal(validateModelRules(undefined), '*')
    assert.equal(validateModelRules('*'), '*')
    assert.deepEqual(validateModelRules([' m1 ', 'm2', 'm1']), ['m1', 'm2'])
    for (const bad of ['', 'm1', ['', 'm2'], ['bad\nmodel'], [7], {}, 3]) {
      expectPoolError(() => validateModelRules(bad), 'invalid-entry')
    }
    const pool = createAccountPool()
    expectPoolError(() => pool.add({ id: 'a', label: 'A', credentialRef: 'A_KEY', modelRules: 'model-x' }), 'invalid-entry')
  })

  it('rejects duplicate ids and duplicate references, including disabled entries', () => {
    const { pool } = makePool()
    expectPoolError(() => pool.add({ id: 'third', label: 'Third', credentialRef: 'COMMANDCODE_PRIMARY_KEY', priority: 5 }), 'duplicate-ref')
    expectPoolError(() => pool.add({ id: 'primary', label: 'Again', credentialRef: 'OTHER_KEY', priority: 5 }), 'duplicate-id')
    pool.disable('primary')
    expectPoolError(() => pool.add({ id: 'third', label: 'Third', credentialRef: 'COMMANDCODE_PRIMARY_KEY', priority: 5 }), 'duplicate-ref')
    assert.equal(pool.list().length, 2)
  })

  it('rejects secret-bearing entry fields and never echoes secret values in errors', () => {
    const secret = 'sk-live-SENTINEL-DO-NOT-LEAK'
    const pool = createAccountPool()
    for (const field of ['apiKey', 'api_key', 'secret', 'token', 'password', 'authorization', 'credential']) {
      assert.throws(() => pool.add({
        id: 'leaky', label: 'Leaky', credentialRef: 'LEAKY_KEY', [field]: secret,
      }), (error) => {
        assert.equal(error.code, 'invalid-entry')
        assert.ok(!error.message.includes(secret))
        assert.ok(!JSON.stringify(error.details ?? {}).includes(secret))
        return true
      })
    }
    assert.throws(() => pool.add({
      id: 'leaky', label: 'Leaky', credentialRef: `sk-${secret}`,
    }), (error) => {
      assert.equal(error.code, 'invalid-entry')
      assert.ok(!error.message.includes(secret))
      assert.ok(!JSON.stringify(error.details ?? {}).includes(secret))
      return true
    })
    assert.deepEqual(pool.list(), [])
  })

  it('validates priority and enabled types', () => {
    const pool = createAccountPool()
    expectPoolError(() => pool.add({ id: 'a', label: 'A', credentialRef: 'A_KEY', priority: Number.NaN }), 'invalid-entry')
    expectPoolError(() => pool.add({ id: 'a', label: 'A', credentialRef: 'A_KEY', priority: '1' }), 'invalid-entry')
    expectPoolError(() => pool.add({ id: 'a', label: 'A', credentialRef: 'A_KEY', enabled: 'yes' }), 'invalid-entry')
    expectPoolError(() => pool.add({ id: 'a', label: 'A', credentialRef: 'A_KEY', unknown: true }), 'invalid-entry')
    assert.deepEqual(pool.list(), [])
  })
})

describe('account-pool management', () => {
  it('removes, renames, enables and disables accounts', () => {
    const { pool } = makePool()
    assert.equal(pool.rename('primary', '  Main  ').label, 'Main')
    assert.equal(pool.rename('primary', { name: 'Main 2' }).label, 'Main 2')
    expectPoolError(() => pool.rename('primary', '  '), 'invalid-entry')
    expectPoolError(() => pool.rename('missing', 'X'), 'unknown-account')

    assert.equal(pool.disable('primary').enabled, false)
    assert.equal(pool.get('primary').enabled, false)
    assert.equal(pool.enable('primary').enabled, true)
    assert.equal(pool.setEnabled('primary', false).enabled, false)
    expectPoolError(() => pool.setEnabled('primary', 'false'), 'invalid-entry')
    assert.equal(pool.setModelRules('backup', ['model-a']).modelRules[0], 'model-a')

    const removed = pool.remove('primary')
    assert.equal(removed.id, 'primary')
    assert.equal(pool.get('primary'), undefined)
    expectPoolError(() => pool.remove('primary'), 'unknown-account')
    expectPoolError(() => pool.enable('primary'), 'unknown-account')
    // A removed reference can be used by a new account.
    assert.equal(pool.add({ id: 'replacement', label: 'Replacement', credentialRef: 'COMMANDCODE_PRIMARY_KEY', priority: 0 }).id, 'replacement')
  })

  it('reorders the complete list, renumbers priorities and supports move()', () => {
    const { pool } = makePool()
    pool.add({ id: 'third', label: 'Third', credentialRef: 'THIRD_KEY', priority: 20 })
    const reordered = pool.reorder(['backup', 'third', 'primary'])
    assert.deepEqual(reordered.accounts.map((entry) => [entry.id, entry.priority]), [
      ['backup', 0], ['third', 1], ['primary', 2],
    ])
    assert.deepEqual(pool.move('primary', 0).accounts.map((entry) => entry.id), ['primary', 'backup', 'third'])
    assert.deepEqual(pool.list().map((entry) => entry.id), ['primary', 'backup', 'third'])
    expectPoolError(() => pool.reorder(['primary', 'backup']), 'invalid-order')
    expectPoolError(() => pool.reorder(['primary', 'primary', 'backup']), 'invalid-order')
    expectPoolError(() => pool.reorder(['primary', 'backup', 'ghost']), 'invalid-order')
    expectPoolError(() => pool.move('primary', 3), 'invalid-order')
    expectPoolError(() => pool.move('ghost', 0), 'unknown-account')
    assert.deepEqual(pool.list().map((entry) => entry.id), ['primary', 'backup', 'third'])
  })

  it('clears lastSelected when the selected account is removed or reordered into a new selection', () => {
    const { pool } = makePool()
    const first = pool.select({ model: 'm', requestId: 'r1' })
    assert.equal(first.reason, 'initial')
    pool.remove('primary')
    assert.equal(pool.snapshot().lastSelected, null)
    const second = pool.select({ model: 'm', requestId: 'r2' })
    assert.equal(second.account.id, 'backup')
    assert.equal(second.reason, 'initial')
    assert.equal(second.from, null)
  })
})

describe('account-pool selection, routing and failover', () => {
  it('selects by priority and keeps model routing fixed to matching accounts', () => {
    const pool = createAccountPool({
      accounts: [
        { id: 'general', label: 'General', credentialRef: 'GENERAL_KEY', priority: 0, modelRules: '*' },
        { id: 'dedicated-x', label: 'Dedicated X', credentialRef: 'DEDICATED_X_KEY', priority: -1, modelRules: ['model-x'] },
        { id: 'only-y', label: 'Only Y', credentialRef: 'ONLY_Y_KEY', priority: -2, modelRules: ['model-y'] },
      ],
      now: () => 5000,
    })
    const x = pool.select({ model: 'model-x', requestId: 'x1' })
    assert.equal(x.account.id, 'dedicated-x')
    assert.equal(x.reason, 'initial')
    assert.deepEqual(x.to, { id: 'dedicated-x', label: 'Dedicated X' })
    assert.deepEqual(x.excluded.map((entry) => [entry.id, entry.reason]), [
      ['only-y', 'model-not-served'], ['general', 'lower-priority'],
    ])

    const y = pool.select({ model: 'model-y', requestId: 'y1' })
    assert.equal(y.account.id, 'only-y')
    assert.equal(y.reason, 'model-route')
    assert.equal(y.from.id, 'dedicated-x')
    assert.equal(y.to.id, 'only-y')
    assert.equal(y.switched, true)

    const z = pool.select({ model: 'model-z', requestId: 'z1' })
    assert.equal(z.account.id, 'general')
    assert.equal(z.reason, 'model-route')
    assert.equal(z.from.id, 'only-y')

    const generalOnly = pool.select({ model: 'model-z', requestId: 'z2' })
    assert.equal(generalOnly.reason, 'unchanged')
    assert.equal(generalOnly.switched, false)
  })

  it('excludes disabled accounts and returns explicit errors for empty/no-match pools', () => {
    const { pool } = makePool([
      { id: 'off', label: 'Off', credentialRef: 'OFF_KEY', priority: -5, enabled: false },
      { id: 'text', label: 'Text', credentialRef: 'TEXT_KEY', priority: 0, modelRules: ['text-model'] },
      { id: 'none', label: 'None', credentialRef: 'NONE_KEY', priority: 1, modelRules: [] },
    ])
    const selected = pool.select({ model: 'text-model', requestId: 'r1' })
    assert.equal(selected.account.id, 'text')
    assert.equal(selected.excluded.find((entry) => entry.id === 'off').reason, 'disabled')
    assert.equal(selected.excluded.find((entry) => entry.id === 'none').reason, 'model-not-served')
    assert.throws(() => pool.select({ model: 'unknown-model', requestId: 'r2' }), (error) => {
      assert.equal(error.code, 'no-eligible-account')
      assert.equal(error.details.model, 'unknown-model')
      assert.ok(error.details.excluded.some((entry) => entry.id === 'none' && entry.reason === 'model-not-served'))
      assert.ok(!JSON.stringify(error.details).includes('credentialRef'))
      return true
    })
    const empty = createAccountPool()
    expectPoolError(() => empty.select({ model: 'm' }), 'no-eligible-account')
    expectPoolError(() => empty.select({ model: '   ' }), 'invalid-request')
    expectPoolError(() => empty.select({}), 'invalid-request')
  })

  it('honours global, model and per-account availability before choosing', () => {
    const { pool } = makePool()
    expectPoolError(() => pool.select({ model: 'm', availability: false }), 'global-unavailable')
    expectPoolError(() => pool.select({ model: 'm', availability: { global: false } }), 'global-unavailable')
    expectPoolError(() => pool.select({ model: 'm', availability: { models: { m: false } } }), 'model-unavailable')

    const skipPrimary = pool.select({ model: 'm', requestId: 'r1', availability: { accounts: { primary: false } } })
    assert.equal(skipPrimary.account.id, 'backup')
    assert.equal(skipPrimary.excluded.find((entry) => entry.id === 'primary').reason, 'unavailable')

    const allowed = pool.select({
      model: 'm', requestId: 'r2', availability: { global: true, models: { m: true }, accounts: { primary: true } },
    })
    assert.equal(allowed.account.id, 'primary')
    assert.equal(allowed.reason, 'priority')

    expectPoolError(() => pool.select({
      model: 'm', requestId: 'r3', availability: { accounts: { primary: false, backup: false } },
    }), 'no-available-account')
    expectPoolError(() => pool.select({ model: 'm', requestId: 'r4', availability: null }), 'invalid-request')
  })

  it('switches to the next account after 429 and reports failover with id/label only', () => {
    const { pool, clock } = makePool()
    const first = pool.select({ model: 'm', requestId: 'req-1' })
    assert.equal(first.account.id, 'primary')
    assert.equal(first.account.credentialRef, 'COMMANDCODE_PRIMARY_KEY')
    assert.equal(first.switched, false)
    assert.equal(first.from, null)

    const failure = pool.reportFailure('req-1', { status: 429 })
    assert.equal(failure.classification, 'rate-limit')
    assert.equal(failure.state, 'cooldown')
    assert.equal(failure.reason, 'rate-limit')
    assert.equal(failure.lastStatus, 429)
    assert.equal(failure.lastCode, 'RATE_LIMIT')
    assert.equal(failure.cooldownUntil, clock.now + DEFAULT_RATE_LIMIT_COOLDOWN_MS)

    const second = pool.select({ model: 'm', requestId: 'req-2' })
    assert.equal(second.account.id, 'backup')
    assert.equal(second.reason, 'failover')
    assert.equal(second.switched, true)
    assert.deepEqual(second.from, { id: 'primary', label: 'Primary' })
    assert.deepEqual(second.to, { id: 'backup', label: 'Backup' })
    assert.deepEqual(Object.keys(second.from).sort(), ['id', 'label'])
    assert.deepEqual(Object.keys(second.to).sort(), ['id', 'label'])
    assert.equal(second.recovered, false)
    assert.equal(second.cooldownBypassed, false)
    assert.equal(second.account.credentialRef, 'COMMANDCODE_BACKUP_KEY')
    assert.deepEqual(second.excluded, [{
      id: 'primary',
      label: 'Primary',
      reason: 'rate-limit',
      cooldownUntil: clock.now + DEFAULT_RATE_LIMIT_COOLDOWN_MS,
    }])
    assert.ok(!('credentialRef' in second.from))
    assert.ok(!('credentialRef' in second.to))
  })

  it('classifies quota exhaustion separately and uses the longer quota cooldown', () => {
    const { pool, clock } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    const quota = pool.reportFailure('r1', { failureCode: 'ACCOUNT_QUOTA' })
    assert.equal(quota.classification, 'quota-exhausted')
    assert.equal(quota.reason, 'quota-exhausted')
    assert.equal(quota.lastCode, 'QUOTA')
    assert.equal(quota.cooldownUntil, clock.now + DEFAULT_QUOTA_COOLDOWN_MS)

    const next = pool.select({ model: 'm', requestId: 'r2' })
    assert.equal(next.account.id, 'backup')
    assert.equal(next.reason, 'failover')
    assert.equal(next.excluded[0].reason, 'quota-exhausted')

    pool.reportFailure('r2', { kind: 'quota-exhausted' })
    assert.equal(pool.get('backup').status.reason, 'quota-exhausted')
    expectPoolError(() => pool.select({ model: 'm', requestId: 'r3' }), 'all-exhausted')

    // DSH can report a 429 status together with a host-classified QUOTA code.
    const { pool: dshPool, clock: dshClock } = makePool()
    dshPool.select({ model: 'm', requestId: 'q1' })
    const dshQuota = dshPool.reportFailure('q1', { code: 'QUOTA', status: 429, providerRetryAfterMs: 1234 })
    assert.equal(dshQuota.classification, 'quota-exhausted')
    assert.equal(dshQuota.reason, 'quota-exhausted')
    assert.equal(dshQuota.lastStatus, 429)
    assert.equal(dshQuota.lastCode, 'QUOTA')
    assert.equal(dshQuota.cooldownUntil, dshClock.now + 1234)
  })

  it('handles 401/403 as unauthorized, distinct from timed cooldown; only explicit reset clears it', () => {
    const { pool, clock } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    const unauthorized = pool.reportFailure('r1', { status: 403 })
    assert.equal(unauthorized.classification, 'unauthorized')
    assert.equal(unauthorized.state, 'unauthorized')
    assert.equal(unauthorized.reason, 'unauthorized')
    assert.equal(unauthorized.lastStatus, 403)
    assert.equal(unauthorized.lastCode, 'AUTH')
    assert.ok(!('cooldownUntil' in unauthorized))
    assert.deepEqual(pool.get('primary').status.state, 'unauthorized')

    const next = pool.select({ model: 'm', requestId: 'r2' })
    assert.equal(next.account.id, 'backup')
    assert.equal(next.reason, 'failover')

    // Time alone never recovers an auth failure.
    clock.now += 10 * 365 * 24 * 60 * 60 * 1000
    assert.equal(pool.refresh().accounts.find((entry) => entry.id === 'primary').status.state, 'unauthorized')
    assert.equal(pool.enable('primary').status.state, 'unauthorized')

    // enable/disable does not launder an invalid credential.
    pool.disable('primary')
    assert.equal(pool.enable('primary').status.state, 'unauthorized')

    assert.equal(pool.reset('primary').status.state, 'ready')
    const recovered = pool.select({ model: 'm', requestId: 'r3' })
    assert.equal(recovered.account.id, 'primary')
    assert.equal(recovered.reason, 'priority')
    assert.equal(recovered.from.id, 'backup')
    assert.equal(recovered.to.id, 'primary')
  })

  it('401 and 403 both classify as unauthorized; 400/500/timeout are not account exhaustion', () => {
    assert.equal(classifyFailure({ status: 401 }), 'unauthorized')
    assert.equal(classifyFailure({ status: '403' }), 'unauthorized')
    assert.equal(classifyFailure({ kind: 'AUTH' }), 'unauthorized')
    assert.equal(classifyFailure({ failureCode: 'INVALID_CREDENTIAL' }), 'unauthorized')
    assert.equal(classifyFailure({ status: 429 }), 'rate-limit')
    assert.equal(classifyFailure({ kind: 'rate-limit' }), 'rate-limit')
    assert.equal(classifyFailure({ failureCode: 'RATE_LIMIT' }), 'rate-limit')
    assert.equal(classifyFailure({ failureCode: 'QUOTA' }), 'quota-exhausted')
    assert.equal(classifyFailure({ kind: 'quota_exhausted' }), 'quota-exhausted')
    // A host-classified code is more specific than the generic 429 status.
    assert.equal(classifyFailure({ code: 'QUOTA', status: 429 }), 'quota-exhausted')
    assert.equal(classifyFailure({ failureCode: 'ACCOUNT_QUOTA', status: 429 }), 'quota-exhausted')
    assert.equal(classifyFailure({ code: 'AUTH', status: 401 }), 'unauthorized')
    assert.equal(classifyFailure({ code: 'SERVER', status: 429 }), 'rate-limit')
    for (const bad of [
      { status: 500 }, { status: 504 }, { failureCode: 'SERVER' }, { status: 400 },
      { failureCode: 'INVALID_REQUEST' }, { status: 400, failureCode: 'INVALID_REQUEST' },
      { kind: 'timeout' }, {}, null,
    ]) {
      expectPoolError(() => classifyFailure(bad), 'unsupported-failure')
    }

    const { pool } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    expectPoolError(() => pool.reportFailure('r1', { status: 500 }), 'unsupported-failure')
    expectPoolError(() => pool.reportFailure('r1', { failureCode: 'SERVER' }), 'unsupported-failure')
    assert.deepEqual(pool.get('primary').status, { state: 'ready' })
    // The same request can still be classified explicitly after an unsupported error.
    assert.equal(pool.reportFailure('r1', { status: 429 }).state, 'cooldown')
  })

  it('all exhausted throws instead of silently reusing a cooled account; allowRecovery is explicit', () => {
    const { pool } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    pool.reportFailure('r1', { status: 429, retryAfterMs: 5000 })
    pool.select({ model: 'm', requestId: 'r2' })
    pool.reportFailure('r2', { status: 429, providerRetryAfterMs: 7000 })

    assert.throws(() => pool.select({ model: 'm', requestId: 'r3' }), (error) => {
      assert.equal(error.code, 'all-exhausted')
      assert.equal(error.details.model, 'm')
      assert.deepEqual(error.details.excluded.map((entry) => [entry.id, entry.reason]), [
        ['primary', 'rate-limit'], ['backup', 'rate-limit'],
      ])
      assert.ok(!JSON.stringify(error).includes('credentialRef'))
      assert.ok(!JSON.stringify(error).includes('COMMANDCODE_'))
      return true
    })

    const recovered = pool.select({ model: 'm', requestId: 'r3', allowRecovery: true })
    assert.equal(recovered.account.id, 'primary')
    assert.equal(recovered.reason, 'recovery-override')
    assert.equal(recovered.recovered, true)
    assert.equal(recovered.cooldownBypassed, true)
    assert.equal(recovered.switched, true)
    assert.equal(recovered.from.id, 'backup')
    assert.equal(recovered.to.id, 'primary')
    // The account stays in cooldown; the override is per selection, not a reset.
    assert.equal(pool.get('primary').status.state, 'cooldown')
  })

  it('allowRecovery never reuses disabled, unavailable, model-mismatched or unauthorized accounts', () => {
    const { pool } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    pool.reportFailure('r1', { status: 401 })
    pool.select({ model: 'm', requestId: 'r2' })
    pool.reportFailure('r2', { status: 429 })
    // primary unauthorized, backup cooled: only backup is eligible under recovery.
    const recovered = pool.select({ model: 'm', requestId: 'r3', allowRecovery: true })
    assert.equal(recovered.account.id, 'backup')

    pool.reportFailure('r3', { status: 403 })
    // Backup is still unauthorized and primary is unauthorized: no recovery.
    expectPoolError(() => pool.select({ model: 'm', requestId: 'r4', allowRecovery: true }), 'all-unauthorized')

    const { pool: onlyAuth } = makePool()
    onlyAuth.select({ model: 'm', requestId: 'a1' })
    onlyAuth.reportFailure('a1', { status: 401 })
    onlyAuth.select({ model: 'm', requestId: 'a2' })
    onlyAuth.reportFailure('a2', { status: 401 })
    expectPoolError(() => onlyAuth.select({ model: 'm', requestId: 'a3' }), 'all-unauthorized')
    expectPoolError(() => onlyAuth.select({ model: 'm', requestId: 'a4', allowRecovery: true }), 'all-unauthorized')
  })

  it('recovers automatically when cooldown expires and explains the priority switch', () => {
    const { pool, clock } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    const fail = pool.reportFailure('r1', { status: 429, cooldownMs: 1500 })
    const until = fail.cooldownUntil
    const backup = pool.select({ model: 'm', requestId: 'r2' })
    assert.equal(backup.account.id, 'backup')

    clock.now = until - 1
    const stillBackup = pool.select({ model: 'm', requestId: 'r3' })
    assert.equal(stillBackup.account.id, 'backup')
    assert.equal(stillBackup.reason, 'unchanged')
    assert.equal(stillBackup.excluded[0].reason, 'rate-limit')

    clock.now = until
    const primary = pool.select({ model: 'm', requestId: 'r4' })
    assert.equal(primary.account.id, 'primary')
    assert.equal(primary.reason, 'priority')
    assert.equal(primary.switched, true)
    assert.deepEqual(primary.from, { id: 'backup', label: 'Backup' })
    assert.deepEqual(primary.to, { id: 'primary', label: 'Primary' })
    assert.equal(primary.excluded[0].reason, 'lower-priority')
    assert.deepEqual(pool.get('primary').status, { state: 'ready' })
  })

  it('supports custom cooldownMs, retryAfterMs, providerRetryAfterMs and resetAt; keeps the later cooldown', () => {
    const { pool, clock } = makePool()
    // Both requests were dispatched on primary before either failure arrived.
    pool.select({ model: 'm', requestId: 'a1' })
    pool.select({ model: 'm', requestId: 'a2' })
    const first = pool.reportFailure('a1', { status: 429, cooldownMs: 5000 })
    assert.equal(first.cooldownUntil, clock.now + 5000)
    // A second failure on the same account cannot shorten the cooldown.
    const secondFail = pool.reportFailure('a2', { status: 429, cooldownMs: 1000 })
    assert.equal(secondFail.cooldownUntil, clock.now + 5000)

    const { pool: resetPool, clock: resetClock } = makePool()
    resetPool.select({ model: 'm', requestId: 'b1' })
    const until = resetClock.now + 99_000
    assert.equal(resetPool.reportFailure('b1', { status: 429, resetAt: until }).cooldownUntil, until)

    resetPool.select({ model: 'm', requestId: 'b2', allowRecovery: true })
    expectPoolError(() => resetPool.reportFailure('b2', { status: 429, cooldownMs: 0 }), 'invalid-cooldown')
    expectPoolError(() => resetPool.reportFailure('b2', { status: 429, cooldownMs: Number.POSITIVE_INFINITY }), 'invalid-cooldown')
    // failed validation did not mark the request as reported
    assert.equal(resetPool.reportFailure('b2', { status: 429, cooldownMs: 250 }).cooldownUntil, resetClock.now + 250)
  })

  it('duplicate failure reports for one request are idempotent and never extend the cooldown', () => {
    const { pool } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    const first = pool.reportFailure('r1', { status: 429, cooldownMs: 1000 })
    const again = pool.reportFailure('r1', { status: 429, cooldownMs: 999_999 })
    assert.equal(again.alreadyReported, true)
    assert.equal(again.cooldownUntil, first.cooldownUntil)
    assert.equal(pool.get('primary').status.cooldownUntil, first.cooldownUntil)
  })

  it('marks each selected request once to prevent duplicate billing, with a bounded ledger', () => {
    const { pool } = makePool()
    const first = pool.select({ model: 'm' })
    assert.equal(first.requestId, 'req-1')
    expectPoolError(() => pool.select({ model: 'm', requestId: 'req-1' }), 'request-already-selected')
    const second = pool.select({ model: 'm' })
    assert.equal(second.requestId, 'req-2')
    expectPoolError(() => pool.reportFailure('not-selected', { status: 429 }), 'unknown-request')
    expectPoolError(() => pool.select({ model: 'm', requestId: '' }), 'invalid-request')
    expectPoolError(() => pool.select({ model: 'm', requestId: 'bad\nid' }), 'invalid-request')

    const bounded = createAccountPool({ accounts: ALL_MODELS, now: () => 9000, maxLedger: 2 })
    bounded.select({ model: 'm', requestId: 'r1' })
    bounded.select({ model: 'm', requestId: 'r2' })
    bounded.select({ model: 'm', requestId: 'r3' })
    expectPoolError(() => bounded.reportFailure('r1', { status: 429 }), 'unknown-request')
    assert.equal(bounded.reportFailure('r3', { status: 429 }).state, 'cooldown')
    // An auto id never collides with a previously supplied id.
    const collision = createAccountPool({ accounts: ALL_MODELS, now: () => 1 })
    collision.select({ model: 'm', requestId: 'req-1' })
    assert.notEqual(collision.select({ model: 'm' }).requestId, 'req-1')
  })

  it('does not mutate account status before the stream starts and keeps failure records secret-free', () => {
    const { pool } = makePool()
    const selected = pool.select({ model: 'm', requestId: 'r1' })
    assert.equal(selected.account.status.state, 'ready')
    assert.deepEqual(pool.get('primary').status, { state: 'ready' })
    const failure = pool.reportFailure('r1', { status: 429, retryAfterMs: 10, message: 'raw upstream body; Authorization: secret' })
    assert.ok(!JSON.stringify(failure).includes('raw upstream'))
    assert.ok(!JSON.stringify(failure).includes('secret'))
    assert.ok(!JSON.stringify(failure).includes('credentialRef'))
    assert.ok(!JSON.stringify(failure).includes('COMMANDCODE_'))
  })
})

describe('account-pool persistence and restore', () => {
  it('serializes references and safe status only, never secrets, messages or request ids', () => {
    const { pool, clock } = makePool()
    pool.select({ model: 'm', requestId: 'req-1' })
    const failed = pool.reportFailure('req-1', { status: 429, cooldownMs: 2500 })
    const serialized = pool.serialize()
    assert.equal(serialized.version, ACCOUNT_POOL_STATE_VERSION)
    assert.deepEqual(serialized.accounts.map((entry) => entry.id), ['primary', 'backup'])
    assert.deepEqual(Object.keys(serialized).sort(), ['accounts', 'version'])
    assert.deepEqual(Object.keys(serialized.accounts[0]).sort(), [
      'credentialRef', 'enabled', 'id', 'label', 'modelRules', 'priority', 'status',
    ])
    assert.equal(serialized.accounts[0].credentialRef, 'COMMANDCODE_PRIMARY_KEY')
    assert.equal(serialized.accounts[0].status.state, 'cooldown')
    assert.equal(serialized.accounts[0].status.cooldownUntil, failed.cooldownUntil)
    assert.equal(serialized.accounts[0].status.cooldownUntil, clock.now + 2500)
    const text = JSON.stringify(serialized)
    assert.ok(!text.includes('req-1'))
    assert.ok(!text.includes('lastSelected'))
    assertNoSecret(serialized, 'sk-live-SENTINEL')
    assert.ok(!('lastSelected' in serialized))
  })

  it('restores accounts, priority, model rules and cooldown status via state and restore()', () => {
    const { pool, clock } = makePool()
    pool.select({ model: 'm', requestId: 'req-1' })
    const failed = pool.reportFailure('req-1', { status: 429, cooldownMs: 2500 })
    const serialized = pool.serialize()

    const restored = createAccountPool({ state: serialized, now: () => clock.now })
    assert.deepEqual(restored.list().map((entry) => entry.id), ['primary', 'backup'])
    assert.equal(restored.get('primary').status.cooldownUntil, failed.cooldownUntil)
    assert.equal(restored.get('backup').modelRules, '*')
    // lastSelected and the request ledger are runtime only; both are cleared.
    assert.equal(restored.snapshot().lastSelected, null)
    const next = restored.select({ model: 'm', requestId: 'req-1' })
    assert.equal(next.account.id, 'backup')
    assert.equal(next.reason, 'initial')
    assert.equal(next.excluded[0].reason, 'rate-limit')

    // After the persisted cooldown passes, the primary is eligible again.
    clock.now = failed.cooldownUntil
    const back = restored.select({ model: 'm', requestId: 'req-2' })
    assert.equal(back.account.id, 'primary')
    assert.equal(back.reason, 'priority')
    assert.deepEqual(restored.get('primary').status, { state: 'ready' })

    // restore() replaces the whole set on an existing pool.
    const target = createAccountPool({ now: () => clock.now })
    target.restore(serialized)
    assert.equal(target.list().length, 2)
    target.select({ model: 'm', requestId: 'req-1' })
    target.restore(serialized)
    // The ledger was cleared by restore, so the same id is selectable again.
    assert.doesNotThrow(() => target.select({ model: 'm', requestId: 'req-1' }))
  })

  it('creates directly from serialized state at a later clock and drops expired cooldowns', () => {
    const { pool, clock } = makePool()
    pool.select({ model: 'm', requestId: 'r1' })
    const failed = pool.reportFailure('r1', { status: 429, cooldownMs: 1000 })
    const serialized = pool.serialize()
    clock.now = failed.cooldownUntil
    const restored = createAccountPool(serialized)
    assert.deepEqual(restored.get('primary').status, { state: 'ready' })
    assert.equal(restored.get('primary').status.lastFailureAt, undefined)
  })

  it('rejects malformed, secret-bearing or duplicate state on restore', () => {
    const valid = {
      version: 1,
      accounts: [{
        id: 'a', label: 'A', credentialRef: 'A_KEY', priority: 0, enabled: true,
        modelRules: '*', status: { state: 'ready' },
      }],
    }
    const pool = createAccountPool({ state: valid })
    assert.equal(pool.list().length, 1)

    for (const bad of [
      null, {}, { version: 2, accounts: [] }, { version: 1, accounts: 'no' },
      { version: 1, accounts: [], apiKey: 'sk-SENTINEL' }, { ...valid, extra: true },
    ]) {
      expectPoolError(() => pool.restore(bad), 'invalid-state')
    }
    expectPoolError(() => pool.restore({
      version: 1,
      accounts: [
        { ...valid.accounts[0] },
        { ...valid.accounts[0], id: 'b' },
      ],
    }), 'duplicate-ref')
    expectPoolError(() => pool.restore({
      version: 1,
      accounts: [
        { ...valid.accounts[0] },
        { ...valid.accounts[0], credentialRef: 'B_KEY' },
      ],
    }), 'duplicate-id')
    expectPoolError(() => pool.restore({
      version: 1,
      accounts: [{ ...valid.accounts[0], apiKey: 'sk-SENTINEL' }],
    }), 'invalid-entry')
    expectPoolError(() => pool.restore({
      version: 1,
      accounts: [{ ...valid.accounts[0], credentialRef: 'sk-SENTINEL' }],
    }), 'invalid-entry')
    expectPoolError(() => pool.restore({
      version: 1,
      accounts: [{ ...valid.accounts[0], status: { state: 'cooldown', reason: 'rate-limit', cooldownUntil: -1 } }],
    }), 'invalid-entry')
    expectPoolError(() => pool.restore({
      version: 1,
      accounts: [{ ...valid.accounts[0], status: { state: 'weird' } }],
    }), 'invalid-entry')
    // Failed restores leave the previous valid state in place.
    assert.deepEqual(pool.list().map((entry) => entry.id), ['a'])
  })
})
