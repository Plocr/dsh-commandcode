import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Config, apply } from '../lib/index.js'
import { DEFAULT_API_KEY_ENV } from '../lib/catalog.js'
import {
  TUI_COMMAND_ERROR_TEXT,
  TUI_COMMAND_ERROR_TEXTS,
  buildTuiSettingsSection,
  buildUsageCommand,
  registerTuiSettingsSection,
  registerUsageCommand,
  renderUsagePanel,
  resolveTuiLocale,
  usagePanelView,
} from '../lib/tui-profile.js'
import { enableTimeouts } from './timers.mjs'

/** A `tuiSettingsSections` fake that records declarations and honours disposers. */
function mockSectionService({ fail = false } = {}) {
  const state = { sections: [], registerCalls: 0, disposals: 0 }
  return {
    state,
    register(section) {
      state.registerCalls += 1
      if (fail) throw new Error('host refused section carrying sk-secret-from-host')
      state.sections.push(section)
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        state.disposals += 1
        const index = state.sections.indexOf(section)
        if (index >= 0) state.sections.splice(index, 1)
      }
    },
  }
}

/** A `commands` fake that records definitions and honours disposers. */
function mockCommandService({ fail = false } = {}) {
  const state = { commands: [], disposals: 0 }
  return {
    state,
    register(definition) {
      if (fail) throw new Error('duplicate /commandcode carrying sk-secret-from-host')
      state.commands.push(definition)
      return () => {
        state.disposals += 1
        const index = state.commands.indexOf(definition)
        if (index >= 0) state.commands.splice(index, 1)
      }
    },
  }
}

/** Minimal cordis-context stand-in: inject only when all named services exist. */
function fakeContext(services = {}, { id = 'commandcode' } = {}) {
  const effects = []
  const warnings = []
  const ctx = {
    logger: { info() {}, warn(message) { warnings.push(String(message)) }, debug() {} },
    fiber: { entry: { options: { id } } },
    ...services,
    get(name) { return this[name] },
    inject(names, callback) {
      if (!names.every((name) => this[name] !== undefined)) return
      callback(this)
    },
    effect(fn, label) {
      const dispose = fn()
      const entry = { label, dispose }
      effects.push(entry)
      return () => entry.dispose?.()
    },
    on() {},
  }
  return {
    ctx,
    effects,
    warnings,
    cleanup() {
      for (const entry of [...effects].reverse()) entry.dispose?.()
    },
  }
}

const REPORT = {
  account: { userName: 'ada', id: 'u1' },
  plan: { name: 'GOAT', status: 'active', planId: 'individual-goat', source: 'personal' },
  subscription: { plan: 'goat', title: 'GOAT', planId: 'individual-goat', activePlanKnown: true, tierKnown: true },
  usage: {
    totalCount: 40, completedCount: 38, failedCount: 2, successRate: 0.95, totalCost: 1.2345,
    totalTokens: 120, totalTokensIn: 100, totalTokensOut: 20, periodBasis: 'billing-period',
  },
  credits: {
    monthlyCredits: 10, purchasedCredits: 0, freeCredits: 0,
    fiveHour: { used: 1, cap: 2, resetAt: Date.UTC(2099, 0, 1, 0, 0, 0), exceeded: false },
    weekly: { used: 4, cap: 10, resetAt: Date.UTC(2099, 0, 7, 0, 0, 0), exceeded: false },
  },
  monthly: { known: true, used: 60, remaining: 10, cap: 70, usedPercent: (60 / 70) * 100 },
  // Raw diagnostic detail that must never reach the human-facing command text.
  failures: ['/alpha/usage/summary: failed with Bearer secret-token-123456'],
  warnings: ['subscription-status-unavailable'],
  raw: { leaked: 'sk-secret-raw-1234567890' },
  fetchedAt: '2026-12-28T04:00:00.000Z',
}

describe('dsh-TUI settings section', () => {
  it('declares one write-only secret API-key field with bilingual label and hint', () => {
    const section = buildTuiSettingsSection({ ns: 'custom-row', apiKeyRef: 'CC_TEST_KEY' })
    assert.equal(section.ns, 'custom-row')
    assert.match(section.title, /Command Code/)
    assert.deepEqual(section.descriptions, {
      zh: 'Command Code（非官方）',
      en: 'Command Code (unofficial)',
    })
    assert.equal(section.fields.length, 1)

    const [field] = section.fields
    assert.deepEqual(field.path, ['apiKey'])
    assert.equal(field.kind, 'text')
    assert.deepEqual(field.secret, { ref: 'CC_TEST_KEY' })
    assert.deepEqual(Object.keys(field.secret), ['ref'])
    assert.equal(field.label, 'API key')
    assert.ok(field.descriptions.zh.length > 0)
    assert.ok(field.descriptions.en.length > 0)
    assert.match(field.hint, /CC_TEST_KEY/)
    assert.match(field.hint, /credential store/)
    assert.match(field.hintDescriptions.zh, /凭据库/)
    assert.match(field.hintDescriptions.zh, /CC_TEST_KEY/)
    assert.match(field.hintDescriptions.en, /credential store/)
    assert.match(field.hintDescriptions.en, /CC_TEST_KEY/)

    // The descriptor is declaration-only: no stored value, no readback formatter,
    // no unwritable write path, and no Go/consent/ZDR experiment exposed.
    assert.equal('value' in field, false)
    assert.equal('format' in field, false)
    assert.equal('parse' in field, false)
    assert.doesNotMatch(JSON.stringify(section), /goCompat|consent|zdr|experimental/i)
  })

  it('defaults the namespace and credential ref, and reads a function ref live', () => {
    const byDefault = buildTuiSettingsSection()
    assert.equal(byDefault.ns, 'commandcode')
    assert.equal(byDefault.fields[0].secret.ref, DEFAULT_API_KEY_ENV)
    assert.equal(DEFAULT_API_KEY_ENV, 'COMMANDCODE_API_KEY')

    let current = 'FIRST_KEY_REF'
    assert.equal(
      buildTuiSettingsSection({ apiKeyRef: () => current }).fields[0].secret.ref,
      'FIRST_KEY_REF',
    )
    current = 'SECOND_KEY_REF'
    assert.equal(
      buildTuiSettingsSection({ apiKeyRef: () => current }).fields[0].secret.ref,
      'SECOND_KEY_REF',
    )
    assert.equal(
      buildTuiSettingsSection({ apiKeyRef: '   ' }).fields[0].secret.ref,
      DEFAULT_API_KEY_ENV,
    )
  })

  it('registers, refreshes only when the ref changes, and withdraws on child teardown', () => {
    const service = mockSectionService()
    const { ctx, effects, cleanup } = fakeContext({ tuiSettingsSections: service })
    let ref = 'FIRST_KEY_REF'
    const release = registerTuiSettingsSection(ctx, { ns: 'commandcode', apiKeyRef: () => ref })

    assert.equal(service.state.sections.length, 1)
    assert.equal(service.state.sections[0].ns, 'commandcode')
    assert.equal(service.state.sections[0].fields[0].secret.ref, 'FIRST_KEY_REF')
    assert.ok(effects.some((entry) => entry.label === 'dsh-commandcode: tui settings section'))

    release.refresh()
    assert.equal(service.state.registerCalls, 1, 'unchanged section must not churn the host list')

    ref = 'SECOND_KEY_REF'
    release.refresh()
    assert.equal(service.state.registerCalls, 2)
    assert.equal(service.state.disposals, 1, 'previous declaration is withdrawn before re-registering')
    assert.equal(service.state.sections.length, 1)
    assert.equal(service.state.sections[0].fields[0].secret.ref, 'SECOND_KEY_REF')

    cleanup()
    assert.equal(service.state.sections.length, 0)
    assert.equal(service.state.disposals, 2)
    release()
    release.refresh()
    assert.equal(service.state.disposals, 2, 'disposer is idempotent')
  })

  it('tolerates a refusing host without throwing or logging raw error detail', () => {
    const service = mockSectionService({ fail: true })
    const { ctx, warnings } = fakeContext({ tuiSettingsSections: service })
    assert.doesNotThrow(() => registerTuiSettingsSection(ctx, { ns: 'commandcode', apiKeyRef: 'MY_KEY' }))
    assert.equal(service.state.sections.length, 0)
    assert.ok(warnings.length >= 1)
    assert.ok(warnings.every((message) => !message.includes('sk-secret')))
  })
})

describe('TUI /commandcode panel', () => {
  it('renders all six categories from the shared usage pipeline and drops raw diagnostics', () => {
    const text = renderUsagePanel(REPORT, 'goat')
    assert.match(text, /^Command Code/m)
    assert.match(text, /^account: ada$/m)
    assert.match(text, /^plan: GOAT \(active\)$/m)
    assert.match(text, /^requests: 40 in this period, 38 completed, 2 failed, success rate 95%$/m)
    assert.match(text, /^cost: \$1\.2345 over the billing-period$/m)
    assert.match(text, /^tokens: 120 total \(100 input, 20 output\)$/m)
    assert.match(text, /\bcredits\b/i)
    assert.match(text, /^balance: 10 credits monthly, 0 credits purchased, 0 credits free$/m)
    assert.match(text, /^5h window: /m)
    assert.match(text, /^weekly window: /m)
    assert.match(text, /^monthly credits: \$/m, 'reportDollar output is included like commandcode_usage')

    assert.doesNotMatch(text, /secret-token/)
    assert.doesNotMatch(text, /sk-secret/)
    assert.doesNotMatch(text, /subscription-status-unavailable/)
    assert.doesNotMatch(text, /\/alpha\/usage\/summary/)
  })

  it('projects reports to the allowlist used by the panel', () => {
    const view = usagePanelView(REPORT)
    assert.deepEqual(Object.keys(view).sort(), ['account', 'credits', 'monthly', 'plan', 'subscription', 'usage'])
    assert.equal('failures' in view, false)
    assert.equal('warnings' in view, false)
    assert.equal('raw' in view, false)
    assert.equal(usagePanelView(null), undefined)
    assert.equal(usagePanelView([]), undefined)
  })

  it('states every category as unavailable when the report has no data', () => {
    for (const report of [{}, null, undefined, [], 'not-a-report']) {
      for (const [locale, word] of [['en', 'unavailable'], ['zh', '暂不可用']]) {
        const text = renderUsagePanel(report, undefined, locale)
        for (const label of ['account', 'plan', 'requests', 'cost', 'tokens', 'credits']) {
          assert.match(text, new RegExp(`(?:^|\\n)${label}: ${word}`), `${label} (${locale}) for ${JSON.stringify(report)}`)
        }
      }
    }
  })

  it('picks the CLI locale from LC_ALL, then LANG, with Chinese as the default', () => {
    assert.equal(resolveTuiLocale({ LC_ALL: 'zh_CN.UTF-8', LANG: 'en_US.UTF-8' }), 'zh')
    assert.equal(resolveTuiLocale({ LC_ALL: 'en_US.UTF-8', LANG: 'zh_CN.UTF-8' }), 'en')
    assert.equal(resolveTuiLocale({ LC_ALL: '', LANG: 'en_GB.UTF-8' }), 'en')
    assert.equal(resolveTuiLocale({ LC_ALL: '   ', LANG: 'en_US.UTF-8' }), 'en')
    assert.equal(resolveTuiLocale({ LANG: 'en_US.UTF-8' }), 'en')
    assert.equal(resolveTuiLocale({ LANG: 'zh_TW.Big5' }), 'zh')
    assert.equal(resolveTuiLocale({ LC_ALL: 'EN_US.UTF-8' }), 'en')
    assert.equal(resolveTuiLocale({ LC_ALL: 'en-US' }), 'en')
    assert.equal(resolveTuiLocale({ LC_ALL: 'en' }), 'en')
    // Mixed, unknown, C/POSIX and empty values fall back to Chinese.
    assert.equal(resolveTuiLocale({ LC_ALL: 'zh_CN.UTF-8:en_US.UTF-8' }), 'zh')
    assert.equal(resolveTuiLocale({ LC_ALL: 'en_US.UTF-8:zh_CN.UTF-8' }), 'en')
    assert.equal(resolveTuiLocale({ LC_ALL: 'C.UTF-8', LANG: 'en_US.UTF-8' }), 'zh')
    assert.equal(resolveTuiLocale({ LC_ALL: 'C' }), 'zh')
    assert.equal(resolveTuiLocale({ LC_ALL: 'POSIX' }), 'zh')
    assert.equal(resolveTuiLocale({ LANG: 'fr_FR.UTF-8' }), 'zh')
    assert.equal(resolveTuiLocale({}), 'zh')
    assert.equal(resolveTuiLocale(null), 'zh')
  })

  it('renders the panel title and missing labels in the chosen locale and keeps the usage facts', () => {
    for (const [locale, title, empty, word] of [
      ['zh', 'Command Code 当前账号用量', '账号没有返回数据', '暂不可用'],
      ['en', 'Command Code account usage', 'the account reported nothing', 'unavailable'],
    ]) {
      const text = renderUsagePanel(REPORT, 'goat', locale)
      assert.match(text, new RegExp(`^${title}$`, 'm'))
      assert.match(text, /^account: ada$/m)
      assert.match(text, /^plan: GOAT \(active\)$/m)
      assert.match(text, /^requests: 40 in this period, 38 completed, 2 failed, success rate 95%$/m)

      const emptyText = renderUsagePanel('not-a-report', undefined, locale)
      assert.match(emptyText, new RegExp(`^${title}$`, 'm'))
      assert.match(emptyText, new RegExp(`^${empty}$`, 'm'))
      assert.match(emptyText, new RegExp(`^account: ${word}$`, 'm'))
    }
  })

  it('localizes the command description and failure text via env without leaking errors', async () => {
    const cases = [
      ['zh', { LC_ALL: 'zh_CN.UTF-8', LANG: 'en_US.UTF-8' }, /当前账号用量面板/],
      ['en', { LC_ALL: '', LANG: 'en_US.UTF-8' }, /account usage panel/],
    ]
    for (const [locale, env, description] of cases) {
      const failing = buildUsageCommand({
        readUsage: async () => {
          throw new Error('upstream failed Authorization: Bearer sk-secret-1234567890 at https://api.commandcode.test/alpha/whoami')
        },
        getConfig: () => ({ plan: 'goat' }),
        env,
      })
      assert.match(failing.description, description)
      const failed = await failing.handler({ rawInput: 'status' })
      assert.deepEqual(failed, { kind: 'error', text: TUI_COMMAND_ERROR_TEXTS[locale] })
      assert.doesNotMatch(failed.text, /upstream|Bearer|sk-secret|api\.commandcode\.test/i)
    }

    const legacyEn = buildUsageCommand({
      readUsage: async () => { throw new Error('boom') },
      env: { LANG: 'en_US.UTF-8' },
    })
    const enResult = await legacyEn.handler({ rawInput: '' })
    assert.equal(enResult.kind, 'error')
    assert.notEqual(enResult.text, TUI_COMMAND_ERROR_TEXT)
    assert.match(enResult.text, /^Command Code usage is unavailable/)

    for (const [locale, env, title] of [
      ['zh', { LC_ALL: 'zh_CN.UTF-8', LANG: 'en_US.UTF-8' }, 'Command Code 当前账号用量'],
      ['en', { LC_ALL: 'en_US.UTF-8', LANG: 'zh_CN.UTF-8' }, 'Command Code account usage'],
    ]) {
      const command = buildUsageCommand({
        readUsage: async () => REPORT,
        getConfig: () => ({ plan: 'goat' }),
        env,
      })
      for (const rawInput of ['', ' status']) {
        const result = await command.handler({ rawInput })
        assert.equal(result.kind, 'success', `${locale} ${rawInput}`)
        assert.match(result.text, new RegExp(`^${title}$`, 'm'))
        assert.match(result.text, /^account: ada$/m)
        assert.doesNotMatch(result.text, /sk-secret|secret-token/)
      }
    }
  })

  it('answers /commandcode and /commandcode status via readUsage(undefined, signal)', async () => {
    const calls = []
    const lifetime = new AbortController().signal
    const command = buildUsageCommand({
      readUsage: async (base, signal) => {
        calls.push({ base, signal })
        return REPORT
      },
      getConfig: () => ({ plan: 'goat' }),
      signal: () => lifetime,
    })

    assert.equal(command.name, 'commandcode')
    assert.ok(command.description.length > 0)
    assert.equal(command.input.hint, 'status')

    const bare = await command.handler({ rawInput: '' })
    const status = await command.handler({ rawInput: ' status' })
    for (const result of [bare, status]) {
      assert.equal(result.kind, 'success')
      for (const word of ['account', 'plan', 'requests', 'cost', 'tokens', 'credits']) {
        assert.match(result.text, new RegExp(word, 'i'))
      }
      assert.match(result.text, /account: ada/)
      assert.doesNotMatch(result.text, /secret-token|sk-secret/)
    }

    assert.equal(calls.length, 2)
    assert.equal(calls[0].base, undefined)
    assert.equal(calls[0].signal, lifetime)
    assert.equal(calls[1].base, undefined)
    assert.equal(calls[1].signal, lifetime)
  })

  it('settles as a fixed error result without leaking thrown details or rejecting', async () => {
    const secretError = new Error(
      'upstream failed Authorization: Bearer sk-secret-1234567890 at https://api.commandcode.test/alpha/whoami',
    )
    const command = buildUsageCommand({
      readUsage: async () => { throw secretError },
      getConfig: () => ({ plan: 'goat' }),
    })
    const result = await command.handler({ rawInput: 'status' })
    assert.deepEqual(result, { kind: 'error', text: TUI_COMMAND_ERROR_TEXT })
    assert.doesNotMatch(result.text, /upstream|Bearer|sk-secret|api\.commandcode\.test/i)

    const missing = buildUsageCommand({})
    await assert.doesNotReject(async () => {
      const failed = await missing.handler({ rawInput: '' })
      assert.equal(failed.kind, 'error')
      assert.equal(failed.text, TUI_COMMAND_ERROR_TEXT)
    })
  })

  it('registers on the commands service, dispatches both inputs, and cleans up', async () => {
    const service = mockCommandService()
    const { ctx, effects, cleanup } = fakeContext({ commands: service })
    const signal = new AbortController().signal
    const release = registerUsageCommand(ctx, {
      readUsage: async () => REPORT,
      getConfig: () => ({ plan: 'goat' }),
      signal: () => signal,
    })

    assert.equal(service.state.commands.length, 1)
    const command = service.state.commands[0]
    assert.equal(command.name, 'commandcode')
    assert.equal(command.input.hint, 'status')
    assert.ok(effects.some((entry) => entry.label === 'dsh-commandcode: /commandcode command'))

    for (const rawInput of ['', 'status']) {
      const result = await command.handler({ rawInput, signal })
      assert.equal(result.kind, 'success')
      assert.match(result.text, /account: ada/)
    }

    cleanup()
    assert.equal(service.state.commands.length, 0)
    assert.equal(service.state.disposals, 1)
    release()
    assert.equal(service.state.disposals, 1, 'disposer is idempotent')
  })

  it('does not crash when the commands service refuses registration', () => {
    const service = mockCommandService({ fail: true })
    const { ctx, warnings } = fakeContext({ commands: service })
    assert.doesNotThrow(() => registerUsageCommand(ctx, { readUsage: async () => REPORT }))
    assert.equal(service.state.commands.length, 0)
    assert.ok(warnings.every((message) => !message.includes('sk-secret')))
  })
})

describe('optional TUI seams', () => {
  it('is a silent no-op when either service is absent, malformed, or unavailable via ctx.get', () => {
    const bare = fakeContext()
    const releaseSections = registerTuiSettingsSection(bare.ctx, { ns: 'commandcode' })
    const releaseCommand = registerUsageCommand(bare.ctx, { readUsage: async () => REPORT })
    assert.doesNotThrow(() => {
      releaseSections()
      releaseSections.refresh()
      releaseCommand()
    })

    const malformed = fakeContext({ tuiSettingsSections: {}, commands: { register: 'not-a-function' } }).ctx
    assert.doesNotThrow(() => registerTuiSettingsSection(malformed))
    assert.doesNotThrow(() => registerUsageCommand(malformed))

    const throwing = {
      get() { throw new Error('cannot get property without inject') },
      logger: { warn() {} },
      effect() {},
    }
    assert.doesNotThrow(() => registerTuiSettingsSection(throwing))
    assert.doesNotThrow(() => registerUsageCommand(throwing))
  })

  it('mounts both TUI registrations through ctx.inject in apply, using the row id and current ref', async (t) => {
    enableTimeouts(t)
    const sections = mockSectionService()
    const commands = mockCommandService()
    const { ctx, cleanup } = fakeContext(
      { tuiSettingsSections: sections, commands },
      { id: 'commandcode-row' },
    )
    try {
      apply(ctx, Config({
        autoSync: false,
        pricingRefreshEnabled: false,
        enableBridge: false,
        enableUsageTool: false,
        targetApiKeyEnv: 'CC_TUI_TEST_MISSING_KEY',
      }))
      assert.equal(sections.state.sections.length, 1)
      assert.equal(sections.state.sections[0].ns, 'commandcode-row')
      assert.equal(sections.state.sections[0].fields[0].path.join('.'), 'apiKey')
      assert.equal(sections.state.sections[0].fields[0].secret.ref, 'CC_TUI_TEST_MISSING_KEY')

      assert.equal(commands.state.commands.length, 1)
      const command = commands.state.commands[0]
      assert.equal(command.name, 'commandcode')
      assert.equal(command.input.hint, 'status')

      // Missing credential must surface as an error result, not a thrown handler.
      const result = await command.handler({ rawInput: 'status' })
      assert.equal(result.kind, 'error')
      assert.equal(result.text, TUI_COMMAND_ERROR_TEXT)
    } finally {
      cleanup()
    }
    assert.equal(sections.state.sections.length, 0, 'parent cleanup withdraws the settings section')
    assert.equal(commands.state.commands.length, 0, 'parent cleanup withdraws the command')
  })

  it('registers no TUI surface in a plain profile without those services', (t) => {
    enableTimeouts(t)
    const { ctx, effects, cleanup } = fakeContext()
    try {
      assert.doesNotThrow(() => apply(ctx, Config({
        autoSync: false,
        pricingRefreshEnabled: false,
        enableBridge: false,
        enableUsageTool: false,
      })))
      assert.equal(
        effects.some((entry) => /tui settings section|\/commandcode command/.test(entry.label ?? '')),
        false,
      )
    } finally {
      cleanup()
    }
  })
})
