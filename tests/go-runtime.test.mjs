import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createGoCompatibilityGuard } from '../lib/go-compatibility.js'
import { createGoRuntime } from '../lib/go-runtime.js'
import { GO_PROVIDER_ID } from '../lib/go-provider.js'

const GO_ACCOUNT = { planId: 'individual-go' }
const OTHER_ACCOUNT = { planId: 'individual-goat' }
const NOW = new Date('2026-12-28T08:00:00+08:00')
const SECRET = 'sk-go-runtime-never-saved'

function fakeLlm(options = {}) {
  const registrations = []
  return {
    registrations,
    registerAdapter(providers, adapter) {
      if (options.throwOnRegister) throw options.throwOnRegister
      const record = { providers: [...providers], adapter, disposed: 0 }
      registrations.push(record)
      return typeof options.noDisposer === 'function'
        ? options.noDisposer
        : () => { record.disposed += 1 }
    },
  }
}

function setup(overrides = {}) {
  let account = GO_ACCOUNT
  const guard = overrides.guard ?? createGoCompatibilityGuard({ now: () => NOW })
  const llm = Object.hasOwn(overrides, 'llm') ? overrides.llm : fakeLlm()
  const saves = []
  let keyReads = 0
  const runtime = createGoRuntime({
    guard,
    getAccount: async () => account,
    resolveApiKey: async () => { keyReads += 1; return SECRET },
    models: [{ id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', contextWindow: 131_072 }],
    llm,
    saveState: async (state) => { saves.push(JSON.parse(JSON.stringify(state))) },
    fetch: async () => { throw new Error('runtime test must not fetch') },
    now: () => NOW,
    timeoutMs: 0,
    ...overrides.runtime,
  })
  return {
    runtime, guard, llm, saves,
    setAccount: (next) => { account = next },
    get keyReads() { return keyReads },
  }
}

function consentRequest(guard) {
  return { accepted: true, ...guard.versions }
}

describe('commandcode-go runtime lifecycle', () => {
  it('stays unregistered by default and registers only after explicit consent for a Go account', async () => {
    const t = setup()
    const initial = await t.runtime.refresh()
    assert.equal(initial.visible, true)
    assert.equal(initial.allowed, false)
    assert.equal(initial.registered, false)
    assert.equal(initial.reason, 'consent-required')
    assert.equal(t.llm.registrations.length, 0)

    const enabled = await t.runtime.enable(consentRequest(t.guard))
    assert.equal(enabled.ok, true)
    assert.equal(enabled.allowed, true)
    assert.equal(enabled.registered, true)
    assert.equal(t.llm.registrations.length, 1)
    assert.deepEqual(t.llm.registrations[0].providers, [GO_PROVIDER_ID])
    assert.equal(t.llm.registrations[0].adapter.providerInfo(GO_PROVIDER_ID).id, GO_PROVIDER_ID)
    assert.equal(t.saves.length, 1)
    assert.equal(t.saves[0].enabled, true)
    assert.equal(JSON.stringify(t.saves).includes(SECRET), false)
    assert.equal(t.keyReads, 0, 'registration must not resolve a key')
    assert.equal(t.llm.registrations[0].disposed, 0)

    await t.runtime.refresh()
    assert.equal(t.llm.registrations.length, 1, 'refresh is idempotent while allowed')
    await Promise.all([t.runtime.refresh(), t.runtime.refresh(), t.runtime.refresh()])
    assert.equal(t.llm.registrations.length, 1, 'overlapping refreshes are serialized and never double-register')
  })

  it('unregisters when the credential prerequisite disappears or throws, and re-registers only after it returns', async () => {
    let available = true, checks = 0, fail = false
    const t = setup({ runtime: { hasCredential: async () => {
      checks += 1
      if (fail) throw new Error('credential store unavailable')
      return available
    } } })
    const initial = await t.runtime.refresh()
    assert.equal(initial.reason, 'consent-required')
    assert.equal(checks, 0, 'credential is not consulted before consent/account/kill-switch checks pass')

    const enabled = await t.runtime.enable(consentRequest(t.guard))
    assert.equal(enabled.registered, true)
    assert.equal(checks, 1)
    const first = t.llm.registrations[0]

    available = false
    const missing = await t.runtime.refresh()
    assert.equal(missing.registered, false)
    assert.equal(missing.allowed, true, 'consent stays granted after a credential-only loss')
    assert.equal(missing.reason, 'credential-unavailable')
    assert.equal(first.disposed, 1)
    await t.runtime.refresh()
    assert.equal(t.llm.registrations.length, 1, 'no route is registered while the credential remains missing')

    available = true
    const back = await t.runtime.refresh()
    assert.equal(back.registered, true)
    assert.equal(t.llm.registrations.length, 2)
    const second = t.llm.registrations[1]

    fail = true
    const failedRead = await t.runtime.refresh()
    assert.equal(failedRead.registered, false)
    assert.equal(failedRead.reason, 'credential-unavailable')
    assert.equal(second.disposed, 1, 'credential-store errors fail closed')
  })

  it('unregisters on non-Go/unknown account, re-registers when Go returns, and respects the kill switch', async () => {
    const t = setup()
    await t.runtime.enable(consentRequest(t.guard))
    const first = t.llm.registrations[0]
    t.setAccount(OTHER_ACCOUNT)
    const other = await t.runtime.refresh()
    assert.equal(other.visible, false)
    assert.equal(other.allowed, false)
    assert.equal(other.registered, false)
    assert.equal(other.reason, 'not-go')
    assert.equal(first.disposed, 1)

    t.setAccount(GO_ACCOUNT)
    const back = await t.runtime.refresh()
    assert.equal(back.registered, true)
    assert.equal(t.llm.registrations.length, 2)
    const second = t.llm.registrations[1]

    const killed = await t.runtime.setKillSwitch(true)
    assert.equal(killed.registered, false)
    assert.equal(killed.allowed, false)
    assert.equal(killed.reason, 'kill-switch')
    assert.equal(second.disposed, 1)
    const stillKilled = await t.runtime.refresh()
    assert.equal(stillKilled.registered, false)
    assert.equal(t.llm.registrations.length, 2)

    const released = await t.runtime.setKillSwitch(false)
    assert.equal(released.registered, true)
    assert.equal(t.llm.registrations.length, 3)
  })

  it('disable withdraws consent and registration and persists only guard metadata', async () => {
    const t = setup()
    await t.runtime.enable(consentRequest(t.guard))
    const record = t.llm.registrations[0]
    const disabled = await t.runtime.disable()
    assert.equal(disabled.registered, false)
    assert.equal(disabled.allowed, false)
    assert.equal(disabled.needsConsent, true)
    assert.equal(record.disposed, 1)
    assert.equal(t.saves.length, 2)
    assert.equal(t.saves[1].enabled, false)
    assert.equal(JSON.stringify(t.saves).includes(SECRET), false)
    const after = await t.runtime.refresh()
    assert.equal(after.registered, false)
    assert.equal(t.llm.registrations.length, 1)
  })

  it('refuses stale or unaccepted enable requests without saving, registering, or reading a key', async () => {
    const t = setup()
    for (const request of [
      {}, { accepted: false, ...t.guard.versions },
      { accepted: true, ...t.guard.versions, headerVersion: '0.1.0' },
    ]) {
      const result = await t.runtime.enable(request)
      assert.equal(result.ok, false)
      assert.equal(result.allowed, false)
      assert.equal(result.registered, false)
    }
    assert.equal(t.saves.length, 0)
    assert.equal(t.llm.registrations.length, 0)
    assert.equal(t.keyReads, 0)
  })

  it('fails closed and rolls back the in-memory enable when persisting consent fails', async () => {
    const t = setup({
      runtime: { saveState: async () => { throw Object.assign(new Error('state write failed'), { code: 'STATE_WRITE' }) } },
    })
    await assert.rejects(t.runtime.enable(consentRequest(t.guard)), /state write failed/)
    const status = await t.runtime.refresh()
    assert.equal(status.allowed, false)
    assert.equal(status.registered, false)
    assert.equal(t.llm.registrations.length, 0)
    assert.equal(t.guard.canUse(GO_ACCOUNT).allowed, false)
  })

  it('reports a missing host llm or registration failure without pretending the route is active', async () => {
    const missing = setup({ llm: undefined })
    const noLlm = await missing.runtime.enable(consentRequest(missing.guard))
    assert.equal(noLlm.ok, false)
    assert.equal(noLlm.allowed, true)
    assert.equal(noLlm.registered, false)
    assert.equal(noLlm.registrationError, 'llm-unavailable')
    assert.equal(missing.saves.length, 1, 'consent is still recorded; registration can be retried after llm appears')

    const broken = setup({ llm: fakeLlm({ throwOnRegister: Object.assign(new Error('duplicate adapter'), { code: 'DUPLICATE_ADAPTER' }) }) })
    const failed = await broken.runtime.enable(consentRequest(broken.guard))
    assert.equal(failed.ok, false)
    assert.equal(failed.registered, false)
    assert.equal(failed.registrationError, 'DUPLICATE_ADAPTER')
    assert.equal(broken.llm.registrations.length, 0)
  })

  it('dispose removes the route exactly once and stops future refreshes from re-registering', async () => {
    const t = setup()
    await t.runtime.enable(consentRequest(t.guard))
    const record = t.llm.registrations[0]
    await t.runtime.dispose()
    await t.runtime.dispose()
    assert.equal(record.disposed, 1)
    assert.equal(t.runtime.registered, false)
    const after = await t.runtime.refresh()
    assert.equal(after.registered, false)
    assert.equal(t.llm.registrations.length, 1)
  })
})
