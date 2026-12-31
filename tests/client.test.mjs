import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, describe, it } from 'node:test'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'
import React from 'react'

const CLIENT_PATH = new URL('../lib/client.js', import.meta.url)
const MANIFEST_PATH = new URL('../package.json', import.meta.url)
const NS = 'commandcode'
const originalFetch = globalThis.fetch
const originalDocument = globalThis.document
const contexts = []

afterEach(() => {
  for (const context of contexts.splice(0).reverse()) {
    for (const effect of [...context.effects].reverse()) {
      try { effect.dispose?.() } catch { /* already disposed by the test */ }
    }
  }
  globalThis.fetch = originalFetch
  if (originalDocument === undefined) delete globalThis.document
  else globalThis.document = originalDocument
})

let cachedSource
async function clientSource() {
  cachedSource ??= await readFile(CLIENT_PATH, 'utf8')
  return cachedSource
}

/** Materialize the bundle with the real shared React runtime. */
async function loadBundle() {
  const source = await clientSource()
  let registered
  const previousWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load(entry) { registered = entry } } }
  try {
    const react = React
    new Function('window', 'require', source)(globalThis.window, (name) => {
      if (name === 'react') return react
      throw new Error(`the bundle must not require ${name}`)
    })
  } finally {
    globalThis.window = previousWindow
  }
  assert.ok(registered, 'the bundle registered no module')
  const exports = registered.factory((name) => {
    assert.equal(name, 'react')
    return React
  })
  return { entry: registered, exports }
}

function browserContext({ locale = 'zh', scopeValue: scopeOverride, acceptWrites = false } = {}) {
  const dictionaries = {}
  const registrations = []
  const injectedSlots = []
  const scopeValue = scopeOverride ?? {
  value: { plan: 'goat', webSearch: false, autoSync: false, enableUsageTool: true, autoSyncIntervalMs: 21_600_000, onboardingCompleted: true },
    user: {}, base: {}, revision: 1,
  }
  const effects = []
  const requestedEntries = []
  const ctx = {
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => dispose?.()
    },
    locale: {
      register(ns, dict) { dictionaries[ns] = dict },
      bind: (ns) => (key) => {
        const value = dictionaries[ns]?.[locale]?.[key]
        return value === undefined ? key : value
      },
      getSnapshot: () => ({ active: locale, revision: 1 }),
    },
    configForms: {
      get(entryId) {
        requestedEntries.push(entryId)
        return {
          entryId,
          getSnapshot: () => scopeValue,
          subscribe: () => () => {},
          set: async (key, value) => {
            if (!acceptWrites) return false
            scopeValue.value = { ...scopeValue.value, [key]: value }
            scopeValue.user = { ...scopeValue.user, [key]: value }
            return true
          },
          unset: async (key) => {
            if (!acceptWrites) return false
            const value = { ...scopeValue.value }
            const user = { ...scopeValue.user }
            delete value[key]
            delete user[key]
            scopeValue.value = value
            scopeValue.user = user
            return true
          },
        }
      },
    },
    slots: {
      inject(name, callback) { injectedSlots.push(name); callback() },
      register(options, component) {
        registrations.push({ slot: options.name, options, component, face: options.inject?.() ?? {} })
        return () => {}
      },
    },
  }
  const context = { ctx, registrations, injectedSlots, dictionaries, effects, scopeValue, requestedEntries }
  contexts.push(context)
  return context
}

const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}
const reply = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })
const refusal = (message) => ({ ok: true, status: 200, json: async () => ({ ok: false, message }) })
const plainFailure = (status) => ({ ok: false, status, json: async () => { throw new SyntaxError('plain text') } })

function installFetch(handler = () => ({})) {
  const calls = []
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url).replace('/api/dsh-commandcode', '')
    let body = {}
    try { body = options.body ? JSON.parse(options.body) : {} } catch { /* keep empty */ }
    const record = { path, body, signal: options.signal, options }
    calls.push(record)
    const result = await handler(path, body, record)
    if (result && typeof result.json === 'function') return result
    return reply(result)
  }
  return calls
}

const DESCRIBE = {
  entryId: NS, version: '0.8.3', plan: 'goat', plans: ['goat', 'pro', 'max'],
  apiKeyEnv: 'COMMANDCODE_API_KEY', hasKey: true, keySource: 'environment', writable: true,
  keyWritable: true, keyCanClear: false,
  targets: {
    openai: { key: 'commandcode-goat-autosync', slot: 'openai', channel: 'AutoSync', api: 'openai-completions', created: true, models: 3, displayName: 'Command | goat' },
    anthropic: { key: 'commandcode-goat-anthropic', slot: 'anthropic', channel: 'Anthropic', api: '', created: false, models: 0, displayName: 'Command | goat · Claude' },
    responses: { key: 'commandcode-goat-responses', slot: 'responses', channel: 'Responses', api: '', created: false, models: 0, displayName: 'Command | goat · Responses' },
  },
  tiers: [
    { plan: 'goat', title: 'GOAT', variants: [{ label: 'GOAT', price: 10, monthly: 70 }], models: 43, live: 43, selected: true },
    { plan: 'pro', title: 'Pro', variants: [{ label: 'Pro', price: 20, monthly: 80 }], models: 50, live: 50 },
    { plan: 'max', title: 'Max', variants: [{ label: 'Max 10×', price: 100, monthly: 150, premiumMonthly: 100 }, { label: 'Max 20×', price: 200, monthly: 300, premiumMonthly: 200 }], models: null, live: null },
  ],
  subscription: { plan: 'goat', title: 'GOAT', source: 'organization', activePlanKnown: true, tierKnown: true },
  stale: [],
  search: { registered: true, enabled: false },
}

const USAGE = {
  fetchedAt: new Date().toISOString(), failures: [],
  account: { id: 'u1', userName: 'ada' },
  plan: { name: 'GOAT', status: 'active', source: 'organization', activePlanKnown: true, tierKnown: true },
  subscription: { plan: 'goat', title: 'GOAT', source: 'organization', activePlanKnown: true, tierKnown: true },
  monthly: { known: true, tier: 'goat', variant: 'GOAT', cap: 70, remaining: 56, used: 14, usedPercent: 20, usedSource: 'live', capSource: 'plan' },
  credits: {
    monthlyCredits: 56, purchasedCredits: 0, freeCredits: 0, balanceKnown: true, monthlyCreditsKnown: true,
    fiveHour: { used: 12, cap: 60, usedKnown: true, capKnown: true, exceeded: false, remaining: 48 },
    weekly: { used: 6, cap: 60, usedKnown: true, capKnown: true, exceeded: false, remaining: 54 },
  },
  usage: { totalCount: 40, failedCount: 2, totalCost: 1.25, totalTokens: 1020, totalTokensIn: 1000, totalTokensOut: 20, monthlyCreditsUsedKnown: false },
  dollar: { capturedAt: '2026-11-24', source: 'https://commandcode.ai/docs/plans/goat', pool: 70, min: 10, max: 100 },
  raw: { credits: { monthlyCredits: 56 } },
}

const EMPTY_STATE = {
  plan: 'goat', preferences: {}, onlyFavorites: false,
  alertThresholds: { enabled: false, fiveHourPercent: 80, weeklyPercent: 80, balanceBelow: 5 },
  modelChangeNotifications: true,
  contextOptions: { recoverUpstreamOverflow: true, contextGuardRatio: 0.7, maxContextWindow: 0 },
  models: [], notifications: [], persistence: { persistent: true },
}

async function mountController({ locale = 'zh', scopeValue, acceptWrites = false, handler } = {}) {
  const { entry, exports } = await loadBundle()
  const context = browserContext({ locale, scopeValue, acceptWrites })
  let managementState = { ...EMPTY_STATE }
  const calls = installFetch(handler ?? ((path, body) => {
    if (path === '/describe') return DESCRIBE
    if (path === '/usage') return USAGE
    if (path === '/manage') {
      if (body.action === 'state') return managementState
      if (body.action === 'import-preview') return { changes: [{ key: 'plan', op: 'set', value: 'pro' }], baseSignature: 'sig' }
      if (body.action === 'options') {
        managementState = { ...managementState, ...body.options }
        return managementState
      }
      return managementState
    }
    return {}
  }))
  exports.apply(context.ctx)
  await settle()
  const registration = context.registrations.find((entry_) => entry_.slot === 'main')
  return { exports, context, calls, ...registration.face, setManagementState: (next) => { managementState = next } }
}

describe('bundle shape and stylesheet', () => {
  it('registers the public seats including composer cost and completed-turn cost, with no removed slots', async () => {
    installFetch((path) => path === '/describe' ? DESCRIBE : USAGE)
    const { entry, exports } = await loadBundle()
    const { name: packageName } = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
    assert.equal(entry.id, packageName, 'the client module id must match the npm package name the host loads')
    const source = await clientSource()
    assert.ok(source.includes(`const PACKAGE_NAME = '${packageName}'`), 'PACKAGE_NAME must match the npm package name')
    assert.ok(source.includes('const ROW_CONFIG_KEY = `${PACKAGE_NAME}#${NS}`'), 'the row config key must derive from the scoped package name')
    assert.deepEqual(exports.inject, ['slots', 'locale', 'configForms'])
    const context = browserContext()
    exports.apply(context.ctx)
    assert.deepEqual(context.injectedSlots, [
      'sidebar.panellist', 'main', 'conversation.input.model.label', 'sidebar.footer.action',
      'conversation.composer.dock', 'conversation.composer.dock', 'conversation.chat.turnTail',
    ])
    const [panel, main, picker, footer, dock, costDock, turnTail] = context.registrations
    assert.equal(panel.options.id, 'commandcode-console')
    assert.equal(panel.options.label(), 'Command Code')
    assert.equal(main.options.key, 'commandcode-console')
    assert.equal(main.options.name, 'main')
    assert.equal(picker.options.name, 'conversation.input.model.label')
    assert.equal(footer.options.id, 'commandcode-sidebar-quota')
    assert.equal(dock.options.name, 'conversation.composer.dock')
    assert.equal(dock.options.id, 'commandcode-composer-quota')
    assert.equal(dock.options.order, 2)
    assert.equal(costDock.options.id, 'commandcode-composer-cost')
    assert.equal(costDock.options.order, 3)
    assert.equal(turnTail.options.name, 'conversation.chat.turnTail')
    assert.equal(turnTail.options.id, 'commandcode-turn-cost')
    for (const removed of ['settings.section', 'plugins.bundle.config', 'plugins.row.config', 'conversation.input.model.options', 'conversation.input.model.pane']) {
      assert.equal(context.registrations.some((entry) => entry.slot === removed), false, `${removed} is intentionally unregistered`)
    }
  })

  it('keeps the rc.2 theme, responsive and reduced-motion contracts in its CSS', async () => {
    const source = await clientSource()
    assert.doesNotMatch(source, /SegmentedControl|SegmentedTabs/, 'dead host-control branches are removed')
    assert.match(source, /\.ccg-tabs\{[^}]*display:grid;grid-auto-flow:column;grid-auto-columns:minmax\(0,1fr\)/)
    assert.match(source, /--dsw-alias-switch-thumb/)
    assert.match(source, /\.ccg-fbSwitch\[aria-checked=true\]/)
    assert.match(source, /@media \(hover:hover\)\{\.ccg-fbBtn:hover/)
    assert.match(source, /@media \(pointer:coarse\)\{\.ccg-fbInput/)
    assert.match(source, /@container ccgpage \(max-width:620px\)/)
    assert.match(source, /@media \(prefers-reduced-motion: reduce\)\{[^}]*\.ccg-tabIndicator/)
    assert.match(source, /var\(--dsw-focus-ring-color,var\(--dsw-alias-state-business-primary/)
    assert.match(source, /\.ccg-fbBtnOutline\{[^}]*inset 0 0 0 var\(--dsh-hairline-width/)
    assert.match(source, /\.ccg-textarea\{[^}]*var\(--dsw-alias-bg-layer-1/)
  })

  it('stays within client bundle/CSS budgets and keeps server-only modules out of the browser artifact', async () => {
    const { entry } = await loadBundle()
    const source = await clientSource()
    const css = entry.meta().stylesheets['client.css'].text({ asset: () => '' })
    const bundleBytes = Buffer.byteLength(source)
    const cssBytes = Buffer.byteLength(css)
    assert.ok(bundleBytes <= 782_000, `client bundle grew past budget: ${bundleBytes} bytes`)
    assert.ok(gzipSync(Buffer.from(source)).length <= 175_500, 'client bundle gzip grew past budget')
    assert.ok(cssBytes <= 168_000, `generated CSS grew past budget: ${cssBytes} bytes`)
    assert.ok(gzipSync(Buffer.from(css)).length <= 24_000, 'generated CSS gzip grew past budget')
    for (const serverOnly of [
      'COMMAND CODE // TERMINAL USAGE',
      'createAccountPool',
      'createMultiAccountRouter',
      'diagnoseModel',
      'fetchUsageReport',
      'createGoRuntime',
    ]) {
      assert.equal(source.includes(serverOnly), false, `${serverOnly} must not be bundled into the browser client`)
    }
    assert.doesNotMatch(source, /require\(["']node:/, 'browser bundle has no Node built-in require')
  })

  it('runs the whole bundle in one IIFE so a second execution in the same realm still registers', async () => {
    const source = await clientSource()
    const { name: packageName } = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
    const registered = []
    const context = vm.createContext({
      window: { __ModuleLoader__: { load(entry) { registered.push(entry) } } },
    })
    vm.runInContext(source, context)
    vm.runInContext(source, context)
    assert.equal(registered.length, 2, 'both executions reached the loader')
    for (const entry of registered) {
      assert.equal(entry.id, packageName)
      assert.equal(typeof entry.factory, 'function')
      const meta = entry.meta()
      assert.equal(typeof meta.stylesheets['client.css'].text, 'function')
      assert.ok(meta.stylesheets['client.css'].text().length > 10_000)
    }
    assert.equal(vm.runInContext('typeof CSS', context), 'undefined', 'CSS must stay local to the bundle')
  })
})

describe('controller lifecycle and refresh gating', () => {
  it('does no usage, management, or background polling while no UI is mounted', async (t) => {
    const intervals = []
    t.mock.method(globalThis, 'setInterval', (fn, ms) => {
      const entry = { fn, ms, unref() {} }
      intervals.push(entry)
      return entry
    })
    t.mock.method(globalThis, 'clearInterval', () => {})
    globalThis.document = {
      hidden: false,
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
      head: { appendChild() {} },
    }
    const { calls } = await mountController()
    assert.deepEqual(calls.map((call) => call.path), ['/describe'], 'apply reads status only')
    assert.ok(intervals.some((entry) => entry.ms === 30_000), 'management cadence is installed')
    assert.ok(intervals.some((entry) => entry.ms === 60_000), 'usage cadence is installed')
    for (const entry of intervals) entry.fn()
    await settle()
    assert.deepEqual(calls.map((call) => call.path), ['/describe'], 'closed UI timers perform no requests')
  })

  it('refreshes management state with errors, timestamps, and without rereading status', async () => {
    let fail = false
    const { calls, management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/manage' && body.action === 'state') {
          if (fail) return refusal('state unavailable')
          return { ...EMPTY_STATE, models: [{ id: 'm1', route: 'openai', published: true, selected: true }] }
        }
        return {}
      },
    })
    assert.equal(calls.filter((call) => call.path === '/describe').length, 1)
    assert.equal(calls.filter((call) => call.path === '/manage').length, 0, 'nothing read management before a surface mounted')
    const pending = management.actions.refresh()
    assert.equal(management.store.getSnapshot().refreshing, true)
    assert.equal(management.store.getSnapshot().refreshError, null)
    await pending
    const first = management.store.getSnapshot().lastUpdated
    assert.ok(Number.isFinite(first))
    assert.equal(management.store.getSnapshot().data.models[0].id, 'm1')
    assert.equal(management.store.getSnapshot().refreshing, false)
    assert.equal(calls.filter((call) => call.path === '/describe').length, 1, 'management refresh does not reread status')
    fail = true
    await management.actions.refresh()
    assert.match(management.store.getSnapshot().refreshError, /state unavailable/)
    assert.equal(management.store.getSnapshot().refreshing, false)
    fail = false
    await management.actions.refresh()
    assert.equal(management.store.getSnapshot().refreshError, null)
    assert.ok(management.store.getSnapshot().lastUpdated >= first)
    assert.equal(calls.filter((call) => call.path === '/describe').length, 1)
  })

  it('returns localized controller validation errors', async () => {
    const zh = await mountController()
    await zh.management.actions.applyPreview()
    assert.equal(zh.management.store.getSnapshot().error, '请刷新同步预览后再确认应用。')
    await zh.management.actions.diagnose(null, 'connection')
    assert.equal(zh.management.store.getSnapshot().error, '请先选择一个已发布的模型，再开始诊断。')
    for (const context of contexts.splice(0)) for (const effect of [...context.effects].reverse()) { try { effect.dispose?.() } catch {} }
    const en = await mountController({ locale: 'en' })
    await en.management.actions.applyPreview()
    assert.equal(en.management.store.getSnapshot().error, 'Refresh the synchronization preview before applying it.')
    await en.management.actions.diagnose(null, 'connection')
    assert.equal(en.management.store.getSnapshot().error, 'Select a published model before diagnosing it.')
  })

  it('invalidates import previews on mode changes and mutations, and applies the previewed mode', async () => {
    const modes = []
    const applied = []
    const { calls, management, store } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/manage') {
          if (body.action === 'state') return EMPTY_STATE
          if (body.action === 'import-preview') {
            modes.push(body.mode)
            return { changes: [{ key: 'plan', op: 'set', value: 'pro' }], baseSignature: 'sig-1', warnings: [] }
          }
          if (body.action === 'import-apply') {
            applied.push(body)
            return { changed: true }
          }
          if (body.action === 'options') return { ...EMPTY_STATE, ...body.options }
        }
        return {}
      },
    })
    management.actions.transferText('{"format":"dsh-commandcode/preferences","version":1,"configuration":{}}')
    await management.actions.importPreview('merge')
    assert.equal(management.store.getSnapshot().importPreview.mode, 'merge')
    management.actions.importMode('replace')
    assert.equal(management.store.getSnapshot().importMode, 'replace')
    assert.equal(management.store.getSnapshot().importPreview, null, 'changing the mode drops the stale preview')
    await management.actions.importPreview('replace')
    assert.equal(management.store.getSnapshot().importPreview.mode, 'replace')
    await management.actions.options({ onlyFavorites: true })
    assert.equal(management.store.getSnapshot().importPreview, null, 'a config mutation invalidates the signature')
    await management.actions.importPreview('replace')
    await management.actions.importApply()
    assert.equal(modes.at(-1), 'replace')
    assert.equal(applied.at(-1).mode, 'replace')
    assert.equal(applied.at(-1).baseSignature, 'sig-1')
    assert.equal(store.getSnapshot().dirty, false)
    assert.ok(calls.some((call) => call.path === '/describe'))
  })

  it('reuses the preview returned by Refresh models instead of calling sync again', async () => {
    const offered = { token: 'tok-1', diff: { summary: { added: 1, removed: 0, updated: 0 }, added: [{ id: 'm2', route: 'openai', name: 'Model 2' }], removed: [], updated: [] } }
    const { calls, management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/manage' && body.action === 'models') {
          return { ...EMPTY_STATE, models: [{ id: 'm2', route: 'openai', published: false, selected: true }], preview: offered }
        }
        if (path === '/manage') return EMPTY_STATE
        return {}
      },
    })
    await management.actions.discover()
    assert.deepEqual(management.store.getSnapshot().preview, offered)
    assert.equal(management.store.getSnapshot().data.models[0].id, 'm2')
    assert.equal(calls.filter((call) => call.path === '/sync').length, 0)
  })

  it('tracks diagnostic cancellation without swallowing the request state', async () => {
    let resolveDiagnosis
    let resolveCancel
    const { management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/manage' && body.action === 'diagnose') return new Promise((resolve) => { resolveDiagnosis = resolve })
        if (path === '/manage' && body.action === 'cancel-diagnosis') return new Promise((resolve) => { resolveCancel = resolve })
        if (path === '/manage') return EMPTY_STATE
        return {}
      },
    })
    const run = management.actions.diagnose({ id: 'shared', route: 'openai' }, 'tools')
    await settle()
    assert.ok(management.store.getSnapshot().diagnosisId)
    assert.equal(management.store.getSnapshot().busy, true)
    const cancel = management.actions.cancelDiagnosis()
    assert.equal(management.store.getSnapshot().cancelling, true)
    resolveCancel(reply({ cancelled: true }))
    await cancel
    assert.equal(management.store.getSnapshot().cancelling, false)
    resolveDiagnosis(reply({ ok: true, mode: 'tools', model: 'shared', status: 200, ms: 42, detail: 'tool call observed' }))
    await run
    assert.equal(management.store.getSnapshot().diagnosisId, null)
    assert.equal(management.store.getSnapshot().diagnosis.ok, true)
    assert.equal(management.store.getSnapshot().busy, false)
  })
})

describe('audit regressions: import race, refresh-after and preview invalidation', () => {
  it('drops a late import preview after a file-read reservation or text change and applies the previewed snapshot', async () => {
    const pending = []
    const applied = []
    const { management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/manage') {
          if (body.action === 'state') return EMPTY_STATE
          if (body.action === 'import-preview') return new Promise((resolve) => pending.push({ body, resolve }))
          if (body.action === 'import-apply') { applied.push(body); return { changed: true } }
        }
        return EMPTY_STATE
      },
    })
    const documentA = { format: 'dsh-commandcode/preferences', version: 1, configuration: { plan: 'goat' } }
    const documentB = { format: 'dsh-commandcode/preferences', version: 1, configuration: { plan: 'pro' } }
    const textA = JSON.stringify(documentA)
    const textB = JSON.stringify(documentB)
    management.actions.transferText(textA)
    const stale = management.actions.importPreview('merge')
    await settle()
    assert.equal(pending.length, 1)
    assert.deepEqual(pending[0].body.document, documentA)
    // A file read starts (reserving a revision) and then lands with new text
    // while the old preview request is still in flight.
    const token = management.actions.reserveTransfer()
    management.actions.transferText(textB, token)
    pending[0].resolve(reply({ changes: [{ key: 'plan', op: 'set', value: 'pro' }], baseSignature: 'sig-A' }))
    await stale
    assert.equal(management.store.getSnapshot().importPreview, null, 'the late preview for old text must not resurrect')
    assert.equal(management.store.getSnapshot().transferText, textB)
    await management.actions.importApply()
    assert.equal(applied.length, 0, 'nothing can be applied without a preview of the current text')
    assert.equal(management.store.getSnapshot().error, '请先校验并预览配置文件，再确认导入。')
    // Preview B: the body sent later is the previewed document and signature,
    // not a fresh parse of whatever the box holds at apply time.
    const fresh = management.actions.importPreview('merge')
    await settle()
    assert.equal(pending.length, 2)
    assert.deepEqual(pending[1].body.document, documentB)
    pending[1].resolve(reply({ changes: [{ key: 'plan', op: 'set', value: 'pro' }], baseSignature: 'sig-B' }))
    await fresh
    assert.equal(management.store.getSnapshot().importPreview.baseSignature, 'sig-B')
    assert.equal(management.store.getSnapshot().importPreview.mode, 'merge')
    await management.actions.importApply()
    assert.equal(applied.length, 1)
    assert.deepEqual(applied[0], { action: 'import-apply', document: documentB, mode: 'merge', baseSignature: 'sig-B' })
  })

  it('refuses to re-parse diverged text against the old preview signature', async () => {
    const applied = []
    const { management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/manage') {
          if (body.action === 'state') return EMPTY_STATE
          if (body.action === 'import-preview') return { changes: [], baseSignature: 'sig-A' }
          if (body.action === 'import-apply') { applied.push(body); return { changed: true } }
        }
        return EMPTY_STATE
      },
    })
    management.actions.transferText(JSON.stringify({ format: 'dsh-commandcode/preferences', version: 1, configuration: { plan: 'goat' } }))
    await management.actions.importPreview('merge')
    assert.equal(management.store.getSnapshot().importPreview.baseSignature, 'sig-A')
    // Emulate text changing outside the invalidating action: the previewed
    // snapshot and the current box disagree, so importApply must refuse.
    management.store.update({ transferText: JSON.stringify({ format: 'dsh-commandcode/preferences', version: 1, configuration: { plan: 'max' } }) })
    await management.actions.importApply()
    assert.equal(applied.length, 0)
    assert.equal(management.store.getSnapshot().importPreview, null)
    assert.equal(management.store.getSnapshot().error, '请先校验并预览配置文件，再确认导入。')
  })

  it('never lets a slow reserved file read overwrite newer transfer text', async () => {
    const { management } = await mountController()
    const first = management.actions.reserveTransfer()
    management.actions.transferText('typed-by-user')
    management.actions.transferText('late-file-text', first)
    assert.equal(management.store.getSnapshot().transferText, 'typed-by-user')
    const second = management.actions.reserveTransfer()
    const third = management.actions.reserveTransfer()
    management.actions.transferText('file-two', second)
    management.actions.transferText('file-three', third)
    assert.equal(management.store.getSnapshot().transferText, 'file-three')
  })

  it('waits out a pre-mutation state read before re-reading after applyPreview', async () => {
    const stateCalls = []
    const { management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/sync') {
          if (body.dryRun === true) {
            return {
              preview: { token: 'tok-apply', diff: { summary: { added: 1, removed: 0, updated: 0 }, added: [], removed: [], updated: [] } },
              inventory: [],
            }
          }
          return { live: 2 }
        }
        if (path === '/manage' && body.action === 'state') return new Promise((resolve) => stateCalls.push(resolve))
        return EMPTY_STATE
      },
    })
    await management.actions.preview()
    assert.equal(management.store.getSnapshot().preview.token, 'tok-apply')
    const before = management.actions.refresh()
    await settle()
    assert.equal(stateCalls.length, 1)
    const applied = management.actions.applyPreview()
    await settle()
    assert.equal(stateCalls.length, 1, 'no new state read while the older one is still pending')
    stateCalls[0](reply({ ...EMPTY_STATE, plan: 'stale' }))
    await before
    await settle()
    assert.equal(stateCalls.length, 2, 'a fresh state read follows the stale one')
    stateCalls[1](reply({ ...EMPTY_STATE, plan: 'fresh' }))
    await applied
    assert.equal(management.store.getSnapshot().data.plan, 'fresh')
    assert.equal(management.store.getSnapshot().refreshing, false)
  })

  it('waits out a pre-mutation state read before re-reading after importApply', async () => {
    const stateCalls = []
    const { management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/manage') {
          if (body.action === 'state') return new Promise((resolve) => stateCalls.push(resolve))
          if (body.action === 'import-preview') return { changes: [], baseSignature: 'sig' }
          if (body.action === 'import-apply') return { changed: true }
        }
        return EMPTY_STATE
      },
    })
    management.actions.transferText(JSON.stringify({ format: 'dsh-commandcode/preferences', version: 1, configuration: {} }))
    await management.actions.importPreview('merge')
    const before = management.actions.refresh()
    await settle()
    assert.equal(stateCalls.length, 1)
    const applied = management.actions.importApply()
    await settle()
    assert.equal(stateCalls.length, 1, 'no new state read while the older one is still pending')
    stateCalls[0](reply({ ...EMPTY_STATE, plan: 'stale' }))
    await before
    await settle()
    assert.equal(stateCalls.length, 2, 'a fresh state read follows the stale one')
    stateCalls[1](reply({ ...EMPTY_STATE, plan: 'fresh' }))
    await applied
    assert.equal(management.store.getSnapshot().data.plan, 'fresh')
  })

  it('invalidates sync previews on main edit/save but keeps previews across notification mutations', async () => {
    let state = {
      ...EMPTY_STATE,
      notifications: [{ id: 'n1', read: false, at: 1, type: 'model', change: 'added', model: 'm1' }],
    }
    const offered = { token: 'tok-offered', diff: { summary: { added: 0, removed: 0, updated: 0 }, added: [], removed: [], updated: [] } }
    const { actions, management } = await mountController({
      acceptWrites: true,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/manage') {
          if (body.action === 'state') return state
          if (body.action === 'models') return { ...state, preview: offered }
          if (body.action === 'import-preview') return { changes: [], baseSignature: 'sig-1' }
          if (body.action === 'notifications-read') {
            state = { ...state, notifications: state.notifications.map((event) => ({ ...event, read: true })) }
            return state
          }
          if (body.action === 'notifications-clear') { state = { ...state, notifications: [] }; return state }
        }
        return state
      },
    })
    management.actions.transferText(JSON.stringify({ format: 'dsh-commandcode/preferences', version: 1, configuration: {} }))
    await management.actions.discover()
    await management.actions.importPreview('merge')
    assert.equal(management.store.getSnapshot().preview.token, 'tok-offered')
    assert.equal(management.store.getSnapshot().importPreview.baseSignature, 'sig-1')
    await management.actions.notificationsRead()
    assert.equal(management.store.getSnapshot().preview.token, 'tok-offered', 'reading notifications changes no config baseline')
    assert.equal(management.store.getSnapshot().importPreview.baseSignature, 'sig-1')
    await management.actions.notificationsClear()
    assert.equal(management.store.getSnapshot().preview.token, 'tok-offered')
    assert.equal(management.store.getSnapshot().importPreview.baseSignature, 'sig-1')
    actions.edit('webSearch', true)
    assert.equal(management.store.getSnapshot().preview, null, 'a staged draft invalidates the sync preview')
    assert.equal(management.store.getSnapshot().importPreview.baseSignature, 'sig-1', 'an unsaved draft has not changed the persisted baseline')
    await management.actions.discover()
    assert.equal(management.store.getSnapshot().preview.token, 'tok-offered')
    assert.equal(await actions.save(), 0)
    assert.equal(management.store.getSnapshot().preview, null, 'a committed baseline change invalidates the sync preview')
    assert.equal(management.store.getSnapshot().importPreview, null, 'and the staged import signature')
  })

  it('drops a dry-run preview that resolves after the main draft changed', async () => {
    let releaseSync
    const { actions, management } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/sync' && body.dryRun === true) return new Promise((resolve) => { releaseSync = resolve })
        return EMPTY_STATE
      },
    })
    const pending = management.actions.preview()
    await settle()
    assert.equal(typeof releaseSync, 'function')
    actions.edit('webSearch', true)
    releaseSync(reply({
      preview: { token: 'stale-preview', diff: { summary: { added: 0, removed: 0, updated: 0 }, added: [], removed: [], updated: [] } },
      inventory: [],
    }))
    await pending
    assert.equal(management.store.getSnapshot().preview, null, 'a preview that began before the draft edit is not staged')
  })

  it('drops a late import preview when a main draft save changes the config baseline', async () => {
    let releaseImport
    const { actions, management } = await mountController({
      acceptWrites: true,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return USAGE
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'import-preview') return new Promise((resolve) => { releaseImport = resolve })
        return EMPTY_STATE
      },
    })
    management.actions.transferText(JSON.stringify({ format: 'dsh-commandcode/preferences', version: 1, configuration: {} }))
    const pending = management.actions.importPreview('merge')
    await settle()
    assert.equal(typeof releaseImport, 'function')
    actions.edit('webSearch', true)
    assert.equal(await actions.save(), 0)
    releaseImport(reply({ changes: [], baseSignature: 'sig-before-save' }))
    await pending
    assert.equal(management.store.getSnapshot().importPreview, null, 'a preview of the pre-save baseline is not staged')
  })
})

describe('draft save and sync behavior', () => {
  it('preserves an edit made while resetting a field to its default', async () => {
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    const originalGet = context.ctx.configForms.get
    let release
    context.ctx.configForms.get = (id) => {
      const scope = originalGet(id)
      const unset = scope.unset
      scope.unset = async (key) => {
        await new Promise((resolve) => { release = resolve })
        return unset(key)
      }
      return scope
    }
    installFetch((path) => path === '/describe' ? DESCRIBE : USAGE)
    exports.apply(context.ctx)
    await settle()
    const { actions, store } = context.registrations.find((entry) => entry.slot === 'main').face
    actions.edit('sourceURL', 'https://old.test/models')
    const reset = actions.reset('sourceURL')
    actions.edit('sourceURL', 'https://new.test/models')
    release()
    await reset
    assert.equal(store.getSnapshot().fields.sourceURL, 'https://new.test/models')
    assert.equal(store.getSnapshot().dirty, true)
  })

  it('uses one atomic mutation for a multi-field draft and reports a refused write', async () => {
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    const originalGet = context.ctx.configForms.get
    const batches = []
    context.ctx.configForms.get = (id) => {
      const scope = originalGet(id)
      scope.mutate = async (ops) => {
        batches.push(ops)
        for (const op of ops) context.scopeValue.value = { ...context.scopeValue.value, [op.path[0]]: op.value }
        return true
      }
      scope.set = async () => { throw new Error('individual writes must not run') }
      return scope
    }
    installFetch((path) => path === '/describe' ? DESCRIBE : path === '/usage' ? USAGE : EMPTY_STATE)
    exports.apply(context.ctx)
    await settle()
    const { actions, store } = context.registrations.find((entry) => entry.slot === 'main').face
    actions.edit('plan', 'pro')
    actions.edit('webSearch', true)
    assert.equal(await actions.save(), 0)
    assert.equal(batches.length, 1)
    assert.deepEqual(batches[0].map((op) => op.path[0]).sort(), ['plan', 'webSearch'])
    assert.equal(store.getSnapshot().dirty, false)
    assert.equal(store.getSnapshot().phase, 'saved')
  })

  it('keeps new edits made while a save is awaiting the host', async () => {
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    const originalGet = context.ctx.configForms.get
    let release
    let startedResolve
    const started = new Promise((resolve) => { startedResolve = resolve })
    context.ctx.configForms.get = (id) => {
      const scope = originalGet(id)
      const set = scope.set
      scope.set = async (key, value) => {
        if (key === 'plan') {
          startedResolve()
          await new Promise((resolve) => { release = resolve })
        }
        return set(key, value)
      }
      return scope
    }
    installFetch((path) => path === '/describe' ? DESCRIBE : USAGE)
    exports.apply(context.ctx)
    await settle()
    const { actions, store } = context.registrations.find((entry) => entry.slot === 'main').face
    actions.edit('plan', 'pro')
    const save = actions.save()
    await started
    actions.edit('plan', 'max')
    assert.equal(actions.save(), save, 'overlapping saves share one write')
    release()
    assert.equal(await save, 0)
    assert.equal(context.scopeValue.value.plan, 'pro')
    assert.equal(store.getSnapshot().fields.plan, 'max')
    assert.equal(store.getSnapshot().dirty, true)
  })

  it('keeps only failed fields dirty after a partial fallback and retries them', async () => {
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    const originalGet = context.ctx.configForms.get
    const writes = []
    let rejectPlan = true
    context.ctx.configForms.get = (id) => {
      const scope = originalGet(id)
      const set = scope.set
      scope.set = async (key, value) => {
        writes.push(key)
        if (key === 'plan' && rejectPlan) return false
        return set(key, value)
      }
      return scope
    }
    installFetch((path) => path === '/describe' ? DESCRIBE : USAGE)
    exports.apply(context.ctx)
    await settle()
    const { actions, store } = context.registrations.find((entry) => entry.slot === 'main').face
    actions.edit('plan', 'pro')
    actions.edit('webSearch', true)
    assert.equal(await actions.save(), 1)
    assert.equal(store.getSnapshot().fields.plan, 'pro')
    assert.equal(context.scopeValue.value.webSearch, true)
    assert.equal(store.getSnapshot().dirty, true)
    assert.deepEqual(writes.sort(), ['plan', 'webSearch'])
    writes.length = 0
    rejectPlan = false
    assert.equal(await actions.save(), 0)
    assert.deepEqual(writes, ['plan'])
    assert.equal(store.getSnapshot().dirty, false)
  })

  it('commits a staged tier before syncing and refreshes management data afterwards', async () => {
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    let planAtSync
    let stateReads = 0
    const calls = installFetch((path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return USAGE
      if (path === '/sync') { planAtSync = context.scopeValue.value.plan; return { plan: 'pro', live: 5 } }
      if (path === '/manage' && body.action === 'state') { stateReads += 1; return { ...EMPTY_STATE, plan: 'pro' } }
      return EMPTY_STATE
    })
    exports.apply(context.ctx)
    await settle()
    const { actions, store, management } = context.registrations.find((entry) => entry.slot === 'main').face
    actions.edit('plan', 'pro')
    await actions.sync()
    assert.equal(planAtSync, 'pro')
    assert.equal(context.scopeValue.value.plan, 'pro')
    assert.equal(store.getSnapshot().dirty, false)
    assert.ok(stateReads >= 1, `management state refreshed after sync: ${JSON.stringify(calls.map((call) => [call.path, call.body.action]))}`)
    assert.ok(calls.some((call) => call.path === '/sync'))
    assert.equal(management.store.getSnapshot().data.plan, 'pro')
  })

  it('refuses to create routes when the staged tier could not be committed', async () => {
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: false })
    const calls = installFetch((path) => path === '/describe' ? DESCRIBE : USAGE)
    exports.apply(context.ctx)
    await settle()
    const { actions, store } = context.registrations.find((entry) => entry.slot === 'main').face
    actions.edit('plan', 'pro')
    await actions.sync()
    assert.equal(calls.some((call) => call.path === '/sync'), false)
    assert.match(String(store.getSnapshot().error), /plan/)
  })

  it('keeps an unsaved edit on reload and discards locally without a request', async () => {
    const { calls, actions, store } = await mountController({ acceptWrites: true })
    actions.edit('sourceURL', 'https://draft.test/models')
    const before = calls.length
    await actions.reload()
    assert.equal(store.getSnapshot().fields.sourceURL, 'https://draft.test/models')
    assert.equal(store.getSnapshot().dirty, true)
    const mark = calls.length
    actions.discard()
    assert.equal(store.getSnapshot().fields.sourceURL, '')
    assert.equal(store.getSnapshot().dirty, false)
    assert.equal(calls.length, mark)
    assert.ok(before > 0)
  })

  it('shares overlapping usage and status refreshes and drops late responses after disposal', async () => {
    const pending = []
    const { context, calls, actions, store } = await mountController({
      handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? USAGE : new Promise((resolve) => pending.push({ path, resolve })),
    })
    // The initial apply read has already resolved. Make the next reads pending.
    const first = actions.refreshUsage()
    const second = actions.refreshUsage()
    assert.equal(first, second)
    assert.equal(calls.filter((call) => call.path === '/usage').length, 1, 'the lazy usage read is single-flight')
    const status = actions.refreshStatus()
    assert.equal(calls.filter((call) => call.path === '/describe').length, 2)
    for (const request of pending.splice(0)) request.resolve(reply(request.path === '/usage' ? USAGE : DESCRIBE))
    await Promise.all([first, second, status])
    assert.equal(store.getSnapshot().usage.phase, 'ready')
    const start = calls.length
    const usage = actions.refreshUsage()
    const status2 = actions.refreshStatus()
    for (const effect of [...context.effects].reverse()) effect.dispose?.()
    assert.ok(calls.slice(start).every((call) => call.signal.aborted))
    for (const request of pending.splice(0)) request.resolve(reply(request.path === '/usage' ? { late: true } : { entryId: 'late' }))
    await Promise.all([usage, status2])
    assert.equal(store.getSnapshot().status.entryId, NS, 'late status was not committed')
  })

  it('explains plain-text host auth fences and surfaces a refused usage read', async () => {
    for (const [status, pattern] of [
      [401, /Authentication required/],
      [403, /Rejected by the host request fence/],
      [503, /Authentication is currently unavailable/],
    ]) {
      const calls = installFetch((path) => path === '/describe' || path === '/usage' ? plainFailure(status) : USAGE)
      const { exports } = await loadBundle()
      const context = browserContext()
      exports.apply(context.ctx)
      await settle()
      const face = context.registrations.find((entry) => entry.slot === 'main').face
      assert.match(String(face.store.getSnapshot().statusError), pattern)
      await face.actions.refreshUsage()
      assert.match(String(storeError(face)), pattern)
      for (const effect of [...context.effects].reverse()) effect.dispose?.()
      assert.ok(calls.length > 0)
    }
  })
})

function storeError(face) {
  return face.store.getSnapshot().usage.error
}

describe('API key controller', () => {
  it('validates locally before sending anything to the host', async () => {
    const { actions, store, calls } = await mountController({
      handler: (path) => path === '/describe' ? { ...DESCRIBE, hasKey: false, keySource: 'none', keyCanClear: false } : EMPTY_STATE,
    })
    assert.equal(await actions.saveKey('   '), false)
    assert.equal(store.getSnapshot().key.error, '请输入 API 密钥。')
    assert.equal(store.getSnapshot().key.notice, null)
    assert.equal(await actions.saveKey('sk bad key'), false)
    assert.equal(store.getSnapshot().key.error, 'API 密钥只能包含不含空格的可见 ASCII 字符，最长 16384 个字符。')
    assert.equal(await actions.saveKey(`sk-${'x'.repeat(16385)}`), false)
    assert.equal(calls.filter((call) => call.path === '/manage' && call.body.action === 'api-key').length, 0)

    actions.clearKeyFeedback()
    assert.equal(store.getSnapshot().key.error, null)
    const english = await mountController({ locale: 'en' })
    assert.equal(await english.actions.saveKey(''), false)
    assert.equal(english.store.getSnapshot().key.error, 'Enter an API key.')
  })

  it('saves write-only, refreshes describe, and clears back to an environment fallback', async () => {
    let hasKey = true
    let source = 'environment'
    let stored = false
    let masked
    const status = () => ({
      ...DESCRIBE, hasKey, keySource: source, keyWritable: true, keyCanClear: stored,
      ...(masked === undefined ? {} : { keyMasked: masked }),
    })
    const { actions, store, calls } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return status()
        if (path === '/manage' && body.action === 'api-key' && body.op === 'save') {
          stored = true
          hasKey = true
          source = 'credentials'
          masked = '••••6789'
          return { configured: true, source: 'credentials', envName: 'COMMANDCODE_API_KEY', writable: true, canClear: true, masked }
        }
        if (path === '/manage' && body.action === 'api-key' && body.op === 'clear') {
          stored = false
          masked = undefined
          hasKey = true
          source = 'environment'
          return { configured: true, source: 'environment', envName: 'COMMANDCODE_API_KEY', writable: true, canClear: false }
        }
        return EMPTY_STATE
      },
    })
    const describesBefore = calls.filter((call) => call.path === '/describe').length
    assert.equal(await actions.saveKey('  sk-controller-secret-6789  '), true)
    const saveCall = calls.find((call) => call.path === '/manage' && call.body.action === 'api-key' && call.body.op === 'save')
    assert.deepEqual(saveCall.body, { action: 'api-key', op: 'save', apiKey: 'sk-controller-secret-6789' })
    let snapshot = store.getSnapshot()
    assert.equal(snapshot.key.phase, 'done')
    assert.equal(snapshot.key.error, null)
    assert.equal(snapshot.key.notice, 'API 密钥已保存，后续请求会立即使用新密钥。')
    assert.equal(snapshot.status.hasKey, true)
    assert.equal(snapshot.status.keySource, 'credentials')
    assert.equal(snapshot.status.keyCanClear, true)
    assert.equal(snapshot.status.keyMasked, '••••6789')
    assert.ok(calls.filter((call) => call.path === '/describe').length > describesBefore, 'status is re-read after the save')
    assert.equal(JSON.stringify(snapshot).includes('sk-controller-secret-6789'), false, 'the controller snapshot keeps no secret')
    assert.equal(calls.filter((call) => call.path === '/usage').length, 0, 'saving a key does not force an account request')

    assert.equal(await actions.clearKey(), true)
    const clearCall = calls.find((call) => call.path === '/manage' && call.body.action === 'api-key' && call.body.op === 'clear')
    assert.deepEqual(clearCall.body, { action: 'api-key', op: 'clear' })
    snapshot = store.getSnapshot()
    assert.equal(snapshot.status.hasKey, true)
    assert.equal(snapshot.status.keySource, 'environment')
    assert.equal(snapshot.status.keyCanClear, false)
    assert.equal(snapshot.key.notice, '已清除保存的密钥；COMMANDCODE_API_KEY 仍由环境变量提供。')
    actions.clearKeyFeedback()
    assert.equal(store.getSnapshot().key.notice, null)
  })

  it('surfaces a host refusal without changing the last confirmed status or retaining a draft', async () => {
    const { actions, store } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/manage' && body.action === 'api-key') return refusal('the credential store is locked')
        return EMPTY_STATE
      },
    })
    assert.equal(await actions.saveKey('sk-refused-1234'), false)
    let snapshot = store.getSnapshot()
    assert.equal(snapshot.key.error, 'the credential store is locked')
    assert.equal(snapshot.key.notice, null)
    assert.equal(snapshot.status.hasKey, true)
    assert.equal(JSON.stringify(snapshot).includes('sk-refused-1234'), false)
    assert.equal(await actions.clearKey(), false)
    snapshot = store.getSnapshot()
    assert.equal(snapshot.key.error, 'the credential store is locked')
    actions.clearKeyFeedback()
    assert.equal(store.getSnapshot().key.error, null)
  })
})

describe('sync error localization and key verification controller', () => {
  it('maps stable sync codes to actionable localized text and keeps the raw host message as detail only', async () => {
    const { actions, store } = await mountController({
      handler: (path) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/sync') return { ok: true, status: 200, json: async () => ({ ok: false, code: 'fetch-failed', message: 'connect ECONNREFUSED 127.0.0.1:443' }) }
        return USAGE
      },
    })
    await actions.sync()
    let snapshot = store.getSnapshot()
    assert.equal(snapshot.sync.error, '无法读取 Command Code 模型列表，请检查网络后重试。')
    assert.equal(snapshot.sync.errorCode, 'fetch-failed')
    assert.equal(snapshot.sync.errorDetail, 'connect ECONNREFUSED 127.0.0.1:443')
    assert.equal(snapshot.sync.error.includes('ECONNREFUSED'), false, 'raw host text is not the primary message')
    assert.ok(Number.isFinite(snapshot.sync.errorAt))
    await mountController({ locale: 'en', handler: (path) => path === '/describe' ? DESCRIBE : path === '/sync'
      ? { ok: true, status: 200, json: async () => ({ ok: false, code: 'settings-read-only', message: 'read only' }) } : USAGE })
      .then(async (english) => {
        await english.actions.sync()
        assert.equal(english.store.getSnapshot().sync.error, 'Model settings are read-only in this deployment, so providers cannot be written.')
        assert.equal(english.store.getSnapshot().sync.errorCode, 'settings-read-only')
      })
  })

  it('verifies the configured key write-only, reports plan/account/time and localizes rejections', async () => {
    const verifiedAt = 1_700_000_000_000
    let verified = false
    let rejection = null
    const { actions, store } = await mountController({
      handler: (path, body) => {
        if (path === '/describe') return {
          ...DESCRIBE, keySource: 'credentials', keyCanClear: true,
          ...(verified ? { keyVerifiedAt: verifiedAt, keyVerifiedPlan: 'GOAT', keyVerifiedAccount: 'ada' } : {}),
        }
        if (path === '/manage' && body.action === 'api-key' && body.op === 'verify') {
          if (rejection) return { ok: true, status: 200, json: async () => ({ ok: false, code: rejection, message: 'verification failed' }) }
          verified = true
          return { verified: true, verifiedAt, verifiedPlan: 'GOAT', verifiedAccount: 'ada' }
        }
        return EMPTY_STATE
      },
    })
    assert.equal(await actions.verifyKey(), true)
    let snapshot = store.getSnapshot()
    assert.equal(snapshot.key.phase, 'done')
    assert.equal(snapshot.key.notice, '密钥验证通过 · ada · GOAT')
    assert.equal(snapshot.key.error, null)
    assert.equal(snapshot.status.keyVerifiedAt, verifiedAt)
    assert.equal(snapshot.status.keyVerifiedPlan, 'GOAT')
    assert.equal(JSON.stringify(snapshot).includes('fake-secret'), false)

    rejection = 'api-key-rejected'
    verified = false
    actions.clearKeyFeedback()
    assert.equal(await actions.verifyKey(), false)
    snapshot = store.getSnapshot()
    assert.equal(snapshot.key.phase, 'idle')
    assert.equal(snapshot.key.notice, null)
    assert.equal(snapshot.key.error, 'Command Code 拒绝了这把 API Key，请检查密钥是否有效或已被撤销。')

    rejection = 'key-verify-rate-limited'
    actions.clearKeyFeedback()
    assert.equal(await actions.verifyKey(), false)
    snapshot = store.getSnapshot()
    assert.equal(snapshot.key.error, 'Command Code 账户接口正在限流，请稍后重试。')

    rejection = 'key-verify-quota-exhausted'
    actions.clearKeyFeedback()
    assert.equal(await actions.verifyKey(), false)
    snapshot = store.getSnapshot()
    assert.equal(snapshot.key.error, 'Command Code 账户额度已耗尽或需要付款，暂时无法完成验证，请检查额度或账单后重试。')
  })
})

describe('pure helpers and copy', () => {
  it('publishes its stylesheet through host-managed module metadata and never installs tags itself', async () => {
    const { entry, exports } = await loadBundle()
    assert.equal(typeof entry.meta, 'function')
    const meta = entry.meta()
    assert.equal(typeof meta.stylesheets['client.css'].text, 'function')
    const css = meta.stylesheets['client.css'].text({ asset: () => '' })
    assert.ok(css.length > 10_000)
    assert.match(css, /\.ccg-root\{/)
    assert.match(css, /--dsw-alias-switch-thumb/)
    const context = browserContext()
    exports.apply(context.ctx)
    assert.equal(context.effects.some((effect) => /styles/.test(effect.label ?? '')), false, 'DSH renderer, not the plugin, owns the style element')
  })

  it('keeps visible focus indicators for primary interactive primitives and reduced-motion handling', async () => {
    const { entry } = await loadBundle()
    const css = entry.meta().stylesheets['client.css'].text({ asset: () => '' })
    for (const selector of [
      '.ccg-fbBtn:focus-visible', 'button.ccg-fbBtnIcon:focus-visible', '.ccg-fbInput:focus-visible',
      '.ccg-select:focus-visible', '.ccg-textarea:focus-visible', '.ccg-checkbox:focus-visible',
      '.ccg-pageTab:focus-visible', '.ccg-tab:focus-visible', '.ccg-fbSwitch:focus-visible',
      '.ccg-disclosure:focus-visible', '.ccg-modelList:focus-visible', '.ccg-pillBtn:focus-visible',
      '.ccg-onboardingDialog:focus-visible', '.ccg-privacyRow:focus-visible',
    ]) {
      assert.ok(css.includes(selector), `missing visible focus rule: ${selector}`)
    }
    assert.match(css, /prefers-reduced-motion:\s*reduce/)
  })

  it('formats counts, money, credits, percentages and durations', async () => {
    const { exports } = await loadBundle()
    const internal = exports.__internals
    assert.deepEqual(internal.parseIds('a, b\nc  '), ['a', 'b', 'c'])
    assert.equal(internal.formatDuration(45), '45s')
    assert.equal(internal.formatDuration(3 * 3600 + 12 * 60), '3h 12m')
    assert.equal(internal.formatDuration(30 * 3600), '1d 6h')
    assert.equal(internal.formatCount(2_500), '2.5k')
    assert.equal(internal.formatCount(1_500_000), '1.5M')
    assert.equal(internal.formatMoney(1.23456), '$1.23')
    assert.equal(internal.formatMoney(0.1234), '$0.1234')
    assert.equal(internal.formatDollars(0.211532321), '$0.21')
    assert.equal(internal.formatDollars(14), '$14')
    assert.equal(internal.formatDollars(0.0012), '$0.001')
    assert.equal(internal.formatCredits(14), '14')
    assert.equal(internal.formatCredits(0.0012), '0.001')
    assert.equal(internal.formatPercent(internal.percentValue(0.014761747, 70)), '0.02%')
    assert.equal(internal.formatPercent(internal.percentValue(80, 60)), '100%')
    assert.equal(internal.percentValue(1, 0), 0)
  })

  it('keeps unknown window percentages unknown instead of inventing zero', async () => {
    const { exports } = await loadBundle()
    const { percentOf } = exports.__internals
    assert.equal(percentOf({ used: 1, cap: 4 }), 25, 'legacy windows without flags still work')
    assert.equal(percentOf({ used: 1, cap: 4, usedKnown: true, capKnown: true }), 25)
    assert.equal(percentOf({ used: 12, usedKnown: true, capKnown: false }), undefined)
    assert.equal(percentOf({ cap: 60, usedKnown: false, capKnown: true }), undefined)
    assert.equal(percentOf({ cap: 0, used: 0, usedKnown: true, capKnown: true }), undefined)
    assert.equal(percentOf(undefined), undefined)
  })

  it('maps model quota multipliers by protocol route and estimates remaining typical turns', async () => {
    const { exports } = await loadBundle()
    const { findQuotaModel, estimateRemainingTurns, TYPICAL_TURNS_PER_MONTH_AT_BASE } = exports.__internals
    assert.equal(TYPICAL_TURNS_PER_MONTH_AT_BASE, 50_000)
    const models = [
      { id: 'vendor/a', route: 'openai', name: 'Vendor A', quotaRate: { kind: 'paid', multiplier: 1.38 } },
      { id: 'vendor/a', route: 'anthropic', name: 'Vendor A', quotaRate: { kind: 'paid', multiplier: 2.5 } },
      { id: 'vendor/free', route: 'responses', name: 'Vendor Free', quotaRate: { kind: 'free', multiplier: 0 } },
      { id: 'vendor/no-rate', route: 'openai', name: 'No rate' },
      { id: 'vendor/a-no-rate', route: 'openai', name: 'First without rate' },
      { id: 'vendor/a-no-rate', route: 'anthropic', name: 'Second with rate', quotaRate: { kind: 'paid', multiplier: 4.2 } },
    ]
    assert.equal(findQuotaModel(models, 'commandcode-goat-autosync', 'vendor/a').quotaRate.multiplier, 1.38)
    assert.equal(findQuotaModel(models, 'commandcode-goat-anthropic', 'vendor/a').quotaRate.multiplier, 2.5)
    assert.equal(findQuotaModel(models, 'commandcode-goat-responses', 'vendor/a').quotaRate.multiplier, 1.38, 'unknown route falls back to same-id entries')
    assert.equal(findQuotaModel(models, 'commandcode-pool', 'vendor/a').quotaRate.multiplier, 1.38)
    assert.equal(findQuotaModel(models, 'commandcode-pool-acct-primary', 'vendor/a').quotaRate.multiplier, 1.38)
    assert.equal(findQuotaModel(models, 'commandcode-pool', 'vendor/a-no-rate').quotaRate.multiplier, 4.2, 'prefer entries that actually carry quotaRate')
    assert.equal(findQuotaModel(models, 'commandcode-pool', 'missing'), undefined)
    assert.equal(findQuotaModel(null, 'commandcode-pool', 'vendor/a'), undefined)

    const monthly = { known: true, remaining: 56, cap: 70 }
    const quota = { kind: 'paid', multiplier: 1.38 }
    const estimate = estimateRemainingTurns(monthly, quota)
    assert.equal(estimate.kind, 'turns')
    assert.ok(Math.abs(estimate.turns - (56 / 70) * 50_000 / 1.38) < 1e-9)
    assert.deepEqual(estimateRemainingTurns({ known: true, remaining: 0, cap: 70 }, quota), { kind: 'turns', turns: 0 })
    assert.deepEqual(estimateRemainingTurns(monthly, { kind: 'free', multiplier: 0 }), { kind: 'free' })
    assert.deepEqual(estimateRemainingTurns(monthly, { kind: 'paid', multiplier: 0 }), { kind: 'free' })
    assert.equal(estimateRemainingTurns({ known: false, remaining: 56, cap: 70 }, quota), undefined)
    assert.equal(estimateRemainingTurns({ known: true, cap: 70 }, quota), undefined)
    assert.equal(estimateRemainingTurns({ known: true, remaining: 56, cap: 0 }, quota), undefined)
    assert.equal(estimateRemainingTurns(monthly, { kind: 'paid', multiplier: -1 }), undefined)
    assert.equal(estimateRemainingTurns(monthly, undefined), undefined)
  })

  it('exports session usage to CSV with date/turn rows and textually unknown costs', async () => {
    const { exports } = await loadBundle()
    const { sessionUsageCsv } = exports.__internals
    const base = {
      inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 0, reasoningTokens: 1, totalTokens: 17,
      samples: 1, estimatedCostUsd: 0.5, unpricedSamples: 0, share: 1,
    }
    const report = {
      targetId: 'root', generatedAt: Date.UTC(2026, 11, 28, 4, 0, 0),
      totals: { ...base, samples: 2, estimatedCostUsd: 0.5 },
      periods: { 7: { inputTokens: 10, outputTokens: 5, totalTokens: 17, estimatedCostUsd: 0.5 } },
      byModel: [{ provider: 'commandcode-goat-autosync', model: 'm1', ...base }],
      byKind: [{ kind: 'assistant', ...base }],
      branches: [{ id: 'root', role: 'main', ...base, events: 8, unreportedCalls: 2 }],
      byDay: [{ date: '2026-12-28', ...base }],
      byTurn: [{ branchId: 'root', turn: 3, role: 'main', ...base }],
      pricing: {
        status: 'partial', pricedSamples: 2, unpricedSamples: 1,
        evidenceAt: Date.UTC(2026, 11, 1, 12, 0, 0), stale: true, ageDays: 27, staleAfterDays: 14,
      },
      coverage: { complete: false },
      analytics: {
        outcomes: { total: 4, success: 1, failed: 1, aborted: 1, unknown: 1, successRate: 0.25 },
        errors: [{ code: 'RATE_LIMITED', status: 429, samples: 1 }],
        retries: {
          scheduled: 2, started: 1, delaySamples: 2, totalScheduledDelayMs: 3000, maxScheduledDelayMs: 2000,
          actualWaitSamples: 1, totalActualWaitMs: 1600, maxActualWaitMs: 1600,
          byProvider: [{ provider: 'p', scheduled: 2, started: 1, delaySamples: 2, totalScheduledDelayMs: 3000,
            maxScheduledDelayMs: 2000, actualWaitSamples: 1, totalActualWaitMs: 1600, maxActualWaitMs: 1600 }],
          byFailure: [{ code: 'RATE_LIMITED', status: 429, samples: 2 }],
        },
        streamSpan: { samples: 3, totalMs: 2100, maxMs: 600, averageMs: 700 },
      },
    }
    const lines = sessionUsageCsv(report).trim().split('\n')
    const header = lines[0].split(',')
    const value = (line, name) => line.split(',')[header.indexOf(name)]
    assert.deepEqual(header, ['scope', 'key', 'date', 'hour', 'minute', 'windowFrom', 'windowTo',
      'session', 'turn', 'role', 'provider', 'model', 'kind',
      'samples', 'events', 'unreportedCalls', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens',
      'totalTokens', 'estimatedCostUsd', 'costKind', 'unpricedSamples', 'share', 'pricingStatus',
      'coverageComplete', 'generatedAt', 'outcome', 'errorCode', 'httpStatus', 'retriesScheduled',
      'retriesStarted', 'retryDelayMs', 'retryWaitMs', 'streamSpanSamples', 'streamSpanTotalMs',
      'streamSpanMaxMs', 'successRate', 'pricingCapturedAt', 'pricingAgeDays', 'pricingStale',
      'pricingStaleAfterDays'])
    assert.equal(value(lines[1], 'scope'), 'total')
    assert.equal(value(lines[1], 'estimatedCostUsd'), '0.5')
    assert.equal(value(lines[1], 'costKind'), 'estimated-partial')
    assert.equal(value(lines[1], 'unpricedSamples'), '1')
    assert.equal(value(lines[1], 'coverageComplete'), 'false')
    assert.equal(value(lines[1], 'generatedAt'), '2026-12-28T04:00:00.000Z')
    assert.equal(value(lines[1], 'pricingCapturedAt'), '2026-12-01T12:00:00.000Z')
    assert.equal(value(lines[1], 'pricingAgeDays'), '27')
    assert.equal(value(lines[1], 'pricingStale'), 'true')
    assert.equal(value(lines[1], 'pricingStaleAfterDays'), '14')
    assert.ok(lines.some((line) => line.startsWith('period,7d,')))
    assert.ok(lines.some((line) => line.startsWith('model,commandcode-goat-autosync/m1,')))
    const sessionLine = lines.find((line) => line.startsWith('session,root,'))
    assert.ok(sessionLine)
    assert.equal(value(sessionLine, 'events'), '8')
    assert.equal(value(sessionLine, 'unreportedCalls'), '2')
    assert.ok(lines.some((line) => line.startsWith('date,2026-12-28,')))
    assert.ok(lines.some((line) => line.startsWith('turn,root#3,')))
    assert.equal(value(lines[1], 'successRate'), '0.25')
    assert.equal(value(lines[1], 'streamSpanSamples'), '3')
    const outcomeRow = (outcome) => lines.find((line) => line.startsWith(`outcome,${outcome},`))
    assert.equal(value(outcomeRow('success'), 'samples'), '1')
    assert.equal(value(outcomeRow('failed'), 'outcome'), 'failed')
    assert.equal(value(outcomeRow('aborted'), 'samples'), '1')
    assert.equal(value(outcomeRow('unknown'), 'samples'), '1')
    const errorRow = lines.find((line) => line.startsWith('error,RATE_LIMITED@429,'))
    assert.equal(value(errorRow, 'errorCode'), 'RATE_LIMITED')
    assert.equal(value(errorRow, 'httpStatus'), '429')
    assert.equal(value(errorRow, 'samples'), '1')
    const retryRow = lines.find((line) => line.startsWith('retry,session,'))
    assert.equal(value(retryRow, 'retriesScheduled'), '2')
    assert.equal(value(retryRow, 'retriesStarted'), '1')
    assert.equal(value(retryRow, 'retryDelayMs'), '3000')
    assert.equal(value(retryRow, 'retryWaitMs'), '1600')
    const retryProviderRow = lines.find((line) => line.startsWith('retry-provider,p,'))
    assert.equal(value(retryProviderRow, 'provider'), 'p')
    assert.equal(value(retryProviderRow, 'retriesScheduled'), '2')
    const retryErrorRow = lines.find((line) => line.startsWith('retry-error,RATE_LIMITED@429,'))
    assert.equal(value(retryErrorRow, 'samples'), '2')
    const latencyRow = lines.find((line) => line.startsWith('latency,stream-span,'))
    assert.equal(value(latencyRow, 'streamSpanSamples'), '3')
    assert.equal(value(latencyRow, 'streamSpanTotalMs'), '2100')
    assert.equal(value(latencyRow, 'streamSpanMaxMs'), '600')
    assert.equal(JSON.stringify(report).includes('SECRET'), false)
    assert.equal(sessionUsageCsv(null), header.join(','))

    const unpriced = sessionUsageCsv({
      ...report,
      pricing: { status: 'unavailable', pricedSamples: 0, unpricedSamples: 1 },
      totals: { ...base, samples: 1, estimatedCostUsd: 0, unpricedSamples: 1 },
      byModel: [{ provider: 'p', model: 'm,quoted', ...base, samples: 1, estimatedCostUsd: 0, unpricedSamples: 1 }],
      byDay: [], byTurn: [], periods: {}, byKind: [], branches: [], analytics: undefined,
    }).trim().split('\n')
    assert.equal(value(unpriced[1], 'estimatedCostUsd'), '')
    assert.equal(value(unpriced[1], 'costKind'), 'unknown')
    assert.ok(unpriced.some((line) => line.startsWith('model,"p/m,quoted"')), 'CSV commas are quoted')
    assert.match(unpriced.at(-1), /,17,,unknown,1,,unavailable,/, 'the quoted model row still carries unknown cost')
    assert.equal(JSON.stringify(report).includes('SECRET'), false)
  })

  it('filters session usage by arbitrary inclusive UTC dates and keeps partial/unknown cost honest', async () => {
    const { exports } = await loadBundle()
    const { sessionUsageRangeSummary } = exports.__internals
    const rows = [
      { date: '2026-12-20', samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5, inputTokens: 70, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 0, reasoningTokens: 2, totalTokens: 95 },
      { date: '2026-12-24', samples: 1, unpricedSamples: 1, estimatedCostUsd: 0, inputTokens: 30, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 5, totalTokens: 40 },
      { date: '2026-12-28', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1, inputTokens: 8, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens: 10 },
    ]
    const periodsFor = (fromFor, to, totals) => Object.fromEntries([7, 30, 90].map((days) => [days, {
      days, from: typeof fromFor === 'function' ? fromFor(days) : fromFor, to, ...totals,
    }]))
    assert.deepEqual(sessionUsageRangeSummary(rows, '2026-12-24', '2026-12-28'), {
      from: '2026-12-24', to: '2026-12-28', days: 2, samples: 2, unpricedSamples: 1, pricedSamples: 1,
      inputTokens: 38, outputTokens: 12, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 5,
      totalTokens: 50, estimatedCostUsd: 0.1,
      periodAnchor: '2026-12-28',
      periods: periodsFor('2026-12-24', '2026-12-28', {
        samples: 2, unpricedSamples: 1, pricedSamples: 1, inputTokens: 38, outputTokens: 12, cacheReadTokens: 0,
        cacheWriteTokens: 0, reasoningTokens: 5, totalTokens: 50, estimatedCostUsd: 0.1,
      }),
    })
    assert.deepEqual(sessionUsageRangeSummary(rows, '', '2026-12-24'), {
      from: '', to: '2026-12-24', days: 2, samples: 3, unpricedSamples: 1, pricedSamples: 2,
      inputTokens: 100, outputTokens: 30, cacheReadTokens: 5, cacheWriteTokens: 0, reasoningTokens: 7,
      totalTokens: 135, estimatedCostUsd: 0.5,
      periodAnchor: '2026-12-24',
      periods: periodsFor((days) => ({ 7: '2026-12-18', 30: '2026-11-25', 90: '2026-09-26' })[days], '2026-12-24', {
        samples: 3, unpricedSamples: 1, pricedSamples: 2, inputTokens: 100, outputTokens: 30, cacheReadTokens: 5,
        cacheWriteTokens: 0, reasoningTokens: 7, totalTokens: 135, estimatedCostUsd: 0.5,
      }),
    })
    assert.equal(sessionUsageRangeSummary(rows, '2026-12-25', '').totalTokens, 10)
    const onlyUnpriced = sessionUsageRangeSummary(rows, '2026-12-24', '2026-12-24')
    assert.equal(onlyUnpriced.samples, 1)
    assert.equal(onlyUnpriced.pricedSamples, 0)
    assert.equal(onlyUnpriced.estimatedCostUsd, undefined, 'all-unpriced range must not claim zero estimated cost')
    assert.equal(onlyUnpriced.periodAnchor, '2026-12-24')
    assert.equal(onlyUnpriced.periods[7].estimatedCostUsd, undefined,
      'an all-unpriced range period must not claim zero estimated cost')
    const empty = sessionUsageRangeSummary([], '2027-01-01', '2027-01-31')
    assert.equal(empty.days, 0)
    assert.equal(empty.totalTokens, 0)
    assert.equal(empty.estimatedCostUsd, undefined)
    assert.deepEqual(sessionUsageRangeSummary(rows, '2026-12-28', '2026-12-24'), { invalid: 'order' })
    assert.deepEqual(sessionUsageRangeSummary(rows, '2026-02-30', '2026-12-28'), { invalid: 'from' })
    assert.deepEqual(sessionUsageRangeSummary(rows, '2026-12-24', 'not-a-date'), { invalid: 'to' })
    assert.equal(sessionUsageRangeSummary(rows, '', ''), undefined)
  })

  it('builds a filtered date-range report whose CSV contains only range totals and selected day rows', async () => {
    const { exports } = await loadBundle()
    const { sessionUsageCsv, sessionUsageRangeReport, sessionUsageRangeSummary } = exports.__internals
    const report = {
      targetId: 'root', generatedAt: Date.UTC(2026, 11, 28, 4, 0, 0),
      totals: { inputTokens: 108, outputTokens: 32, totalTokens: 140, samples: 4 },
      pricing: {
        status: 'partial', evidenceAt: Date.UTC(2026, 11, 1, 0, 0, 0),
        stale: true, ageDays: 27, staleAfterDays: 14,
      },
      coverage: { complete: false },
      byModel: [{ provider: 'p', model: 'm', totalTokens: 140, samples: 4 }],
      branches: [{ id: 'root', role: 'main', totalTokens: 140, samples: 4 }],
      analytics: { outcomes: { total: 4 } },
      byDay: [
        { date: '2026-12-20', samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5, inputTokens: 70, outputTokens: 20, totalTokens: 95 },
        { date: '2026-12-24', samples: 1, unpricedSamples: 1, estimatedCostUsd: 0, inputTokens: 30, outputTokens: 10, totalTokens: 40 },
        { date: '2026-12-28', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1, inputTokens: 8, outputTokens: 2, totalTokens: 10 },
      ],
    }
    const derived = sessionUsageRangeReport(report, '2026-12-24', '2026-12-28')
    assert.deepEqual(derived.byDay.map((entry) => entry.date), ['2026-12-24', '2026-12-28'])
    assert.deepEqual(derived.byModel, [])
    assert.deepEqual(derived.branches, [])
    assert.deepEqual(derived.byTurn, [])
    assert.equal(derived.periodAnchor, '2026-12-28')
    for (const days of [7, 30, 90]) {
      assert.equal(derived.periods[days].days, days)
      assert.equal(derived.periods[days].from, '2026-12-24')
      assert.equal(derived.periods[days].to, '2026-12-28')
      assert.equal(derived.periods[days].totalTokens, 50)
      assert.equal(derived.periods[days].samples, 2)
      assert.equal(derived.periods[days].unpricedSamples, 1)
      assert.equal(derived.periods[days].estimatedCostUsd, 0.1)
    }
    assert.equal(derived.analytics, undefined)
    assert.equal(derived.totals.totalTokens, 50)
    assert.equal(derived.totals.samples, 2)
    assert.equal(derived.totals.unpricedSamples, 1)
    assert.equal(derived.totals.estimatedCostUsd, 0.1)
    assert.equal(derived.pricing.status, 'partial')
    const lines = sessionUsageCsv(derived).trim().split('\n')
    const header = lines[0].split(',')
    const value = (line, name) => line.split(',')[header.indexOf(name)]
    assert.deepEqual(lines.slice(1).map((line) => line.split(',')[0]), ['total', 'period', 'period', 'period', 'date', 'date'])
    assert.equal(value(lines[1], 'totalTokens'), '50')
    assert.equal(value(lines[1], 'samples'), '2')
    assert.equal(value(lines[1], 'estimatedCostUsd'), '0.1')
    assert.equal(value(lines[1], 'costKind'), 'estimated-partial')
    assert.equal(value(lines[1], 'unpricedSamples'), '1')
    assert.equal(value(lines[1], 'pricingCapturedAt'), '2026-12-01T00:00:00.000Z')
    assert.ok(lines[2].startsWith('period,7d,'))
    assert.equal(value(lines[2], 'samples'), '2')
    assert.equal(value(lines[2], 'estimatedCostUsd'), '0.1')
    assert.equal(value(lines[2], 'costKind'), 'estimated-partial')
    assert.equal(value(lines[2], 'windowFrom'), '2026-12-24')
    assert.equal(value(lines[2], 'windowTo'), '2026-12-28')
    assert.ok(lines[5].startsWith('date,2026-12-24,'))
    assert.equal(value(lines[5], 'estimatedCostUsd'), '')
    assert.equal(value(lines[5], 'costKind'), 'unknown')
    assert.ok(lines[6].startsWith('date,2026-12-28,'))
    const unpriced = sessionUsageCsv(sessionUsageRangeReport(report, '2026-12-24', '2026-12-24')).trim().split('\n')
    assert.equal(value(unpriced[1], 'estimatedCostUsd'), '')
    assert.equal(value(unpriced[1], 'costKind'), 'unknown')
    assert.equal(value(unpriced[2], 'estimatedCostUsd'), '', 'an all-unpriced period never claims zero cost')
    assert.equal(value(unpriced[2], 'costKind'), 'unknown')

    const dailyAnalytics = [
      { date: '2026-12-20', outcomes: { success: 9, failed: 9, aborted: 0, unknown: 0 }, errors: [], retries: { scheduled: 1 }, streamSpan: { samples: 1, totalMs: 100, maxMs: 100 } },
      { date: '2026-12-24', outcomes: { success: 0, failed: 1, aborted: 0, unknown: 0 },
        errors: [{ code: 'RATE_LIMITED', status: 429, samples: 1 }],
        retries: { scheduled: 1, started: 1, delaySamples: 1, totalScheduledDelayMs: 1500, maxScheduledDelayMs: 1500,
          actualWaitSamples: 1, totalActualWaitMs: 1600, maxActualWaitMs: 1600,
          byProvider: [{ provider: 'p', scheduled: 1, started: 1, delaySamples: 1, totalScheduledDelayMs: 1500,
            maxScheduledDelayMs: 1500, actualWaitSamples: 1, totalActualWaitMs: 1600, maxActualWaitMs: 1600 }],
          byFailure: [{ code: 'RATE_LIMITED', status: 429, samples: 1 }] },
        streamSpan: { samples: 1, totalMs: 600, maxMs: 600 } },
      { date: '2026-12-28', outcomes: { success: 1, failed: 0, aborted: 0, unknown: 0 }, errors: [],
        retries: { scheduled: 0, started: 0 }, streamSpan: { samples: 1, totalMs: 400, maxMs: 400 } },
    ]
    const summary = sessionUsageRangeSummary(report.byDay, '2026-12-24', '2026-12-28', dailyAnalytics)
    assert.deepEqual(summary.analytics.outcomes, { total: 2, success: 1, failed: 1, aborted: 0, unknown: 0, successRate: 0.5 })
    assert.deepEqual(summary.analytics.errors, [{ code: 'RATE_LIMITED', status: 429, samples: 1 }])
    assert.equal(summary.analytics.retries.scheduled, 1)
    assert.equal(summary.analytics.retries.started, 1)
    assert.equal(summary.analytics.retries.totalScheduledDelayMs, 1500)
    assert.equal(summary.analytics.retries.totalActualWaitMs, 1600)
    assert.equal(summary.analytics.retries.byProvider[0].provider, 'p')
    assert.deepEqual(summary.analytics.retries.byFailure, [{ code: 'RATE_LIMITED', status: 429, samples: 1 }])
    assert.deepEqual(summary.analytics.streamSpan, { samples: 2, totalMs: 1000, maxMs: 600, averageMs: 500 })
    const withAnalytics = { ...report, analytics: { byDay: dailyAnalytics } }
    const derivedAnalytics = sessionUsageRangeReport(withAnalytics, '2026-12-24', '2026-12-28')
    assert.equal(derivedAnalytics.analytics.outcomes.total, 2)
    const analyticsLines = sessionUsageCsv(derivedAnalytics).trim().split('\n')
    const analyticScopes = analyticsLines.slice(1).map((line) => line.split(',')[0])
    assert.deepEqual(analyticScopes, ['total', 'period', 'period', 'period', 'date', 'date', 'outcome', 'outcome', 'outcome', 'outcome',
      'error', 'retry', 'retry-provider', 'retry-error', 'latency'])
    assert.equal(value(analyticsLines[1], 'successRate'), '0.5')
    assert.equal(value(analyticsLines[1], 'streamSpanSamples'), '2')
    const retryLine = analyticsLines.find((line) => line.startsWith('retry,session,'))
    assert.equal(value(retryLine, 'retriesScheduled'), '1')
    assert.equal(value(retryLine, 'retryDelayMs'), '1500')
    assert.equal(value(retryLine, 'retryWaitMs'), '1600')

    const withDimensions = {
      ...withAnalytics,
      byDayModel: [
        { date: '2026-12-24', provider: 'p', model: 'm1', totalTokens: 40, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0 },
        { date: '2026-12-28', provider: 'p', model: 'm2', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1 },
      ],
      byDayKind: [
        { date: '2026-12-24', kind: 'assistant', totalTokens: 40, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0 },
        { date: '2026-12-28', kind: 'compaction', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1 },
      ],
      byDayTurn: [
        { date: '2026-12-24', branchId: 'root', role: 'main', turn: 2, totalTokens: 40, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0 },
        { date: '2026-12-28', branchId: 'root', role: 'main', turn: 3, totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1 },
      ],
      byDayBranch: [
        { date: '2026-12-24', id: 'root', role: 'main', totalTokens: 40, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0,
          events: 4, unreportedCalls: 1 },
        { date: '2026-12-28', id: 'root', role: 'main', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1,
          events: 2, unreportedCalls: 0 },
      ],
    }
    const dimensionSummary = sessionUsageRangeSummary(withDimensions.byDay, '2026-12-24', '2026-12-28',
      withDimensions.analytics.byDay, { byModel: withDimensions.byDayModel, byKind: withDimensions.byDayKind,
        byTurn: withDimensions.byDayTurn, byBranch: withDimensions.byDayBranch })
    assert.deepEqual(dimensionSummary.byModel.map((entry) => [entry.provider, entry.model, entry.totalTokens]),
      [['p', 'm1', 40], ['p', 'm2', 10]])
    assert.ok(Math.abs(dimensionSummary.byModel[0].share - 40 / 50) < 1e-12)
    assert.deepEqual(dimensionSummary.byKind.map((entry) => [entry.kind, entry.totalTokens]),
      [['assistant', 40], ['compaction', 10]])
    assert.deepEqual(dimensionSummary.byTurn.map((entry) => [entry.branchId, entry.turn, entry.totalTokens]),
      [['root', 2, 40], ['root', 3, 10]])
    assert.deepEqual(dimensionSummary.branches.map((entry) => [entry.id, entry.role, entry.totalTokens, entry.samples, entry.unpricedSamples,
      entry.events, entry.unreportedCalls]),
    [['root', 'main', 50, 2, 1, 6, 1]])
    const dimensionReport = sessionUsageRangeReport(withDimensions, '2026-12-24', '2026-12-28')
    const dimensionCsv = sessionUsageCsv(dimensionReport).trim().split('\n')
    assert.deepEqual(dimensionCsv.slice(1).map((line) => line.split(',')[0]),
      ['total', 'period', 'period', 'period', 'model', 'model', 'kind', 'kind', 'session', 'date', 'date', 'turn', 'turn',
        'outcome', 'outcome', 'outcome', 'outcome', 'error', 'retry', 'retry-provider', 'retry-error', 'latency'])
    assert.ok(dimensionCsv.some((line) => line.startsWith('model,p/m1,')))
    assert.ok(dimensionCsv.some((line) => line.startsWith('kind,compaction,')))
    const dimensionSessionLine = dimensionCsv.find((line) => line.startsWith('session,root,'))
    assert.ok(dimensionSessionLine)
    assert.equal(value(dimensionSessionLine, 'events'), '6')
    assert.equal(value(dimensionSessionLine, 'unreportedCalls'), '1')
    assert.ok(dimensionCsv.some((line) => line.startsWith('turn,root#2,')))
    const eventOnlyBranch = [{ date: '2026-12-25', id: 'root', role: 'main', events: 3, unreportedCalls: 2,
      samples: 0, unpricedSamples: 0, estimatedCostUsd: 0, totalTokens: 0 }]
    const eventOnlySummary = sessionUsageRangeSummary([], '2026-12-25', '2026-12-25', undefined,
      { byBranch: eventOnlyBranch })
    assert.equal(eventOnlySummary.days, 1, 'an event-only day still counts as a selected UTC day')
    assert.equal(eventOnlySummary.branches[0].events, 3)
    assert.equal(eventOnlySummary.branches[0].unreportedCalls, 2)
    const eventOnlyReport = sessionUsageRangeReport({
      targetId: 'root', generatedAt: Date.UTC(2026, 11, 28, 4, 0, 0),
      totals: { inputTokens: 0, outputTokens: 0, totalTokens: 0, samples: 0 },
      pricing: { status: 'unavailable' }, coverage: { complete: false },
      byDay: [], byDayBranch: eventOnlyBranch,
    }, '2026-12-25', '2026-12-25')
    const eventOnlyLines = sessionUsageCsv(eventOnlyReport).trim().split('\n')
    const eventOnlySession = eventOnlyLines.find((line) => line.startsWith('session,root,'))
    assert.ok(eventOnlySession)
    assert.equal(value(eventOnlySession, 'events'), '3')
    assert.equal(value(eventOnlySession, 'unreportedCalls'), '2')
    assert.equal(value(eventOnlySession, 'totalTokens'), '0')
    assert.equal(value(eventOnlySession, 'estimatedCostUsd'), '')
    assert.equal(sessionUsageRangeReport(report, '2026-12-24', '2026-12-24').analytics, undefined,
      'no daily analytics rows means none are invented for the range')
    assert.equal(sessionUsageRangeReport(report, '2026-12-28', '2026-12-24'), undefined)
    assert.equal(sessionUsageRangeReport(report, '', ''), undefined)
    assert.equal(sessionUsageRangeReport(null, '2026-12-24', '2026-12-28'), undefined)
  })

  it('anchors custom-range periods on UTC calendar days and clips them to the selected range', async () => {
    const { exports } = await loadBundle()
    const { sessionUsageRangeSummary, sessionUsageRangeReport, sessionUsageCsv } = exports.__internals
    const row = (date, totalTokens, estimatedCostUsd) => ({
      date, samples: 1, unpricedSamples: 0, estimatedCostUsd,
      inputTokens: Math.floor(totalTokens / 2), outputTokens: Math.ceil(totalTokens / 2),
      cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens,
    })
    const rows = [
      row('2026-11-28', 2, 1), row('2026-11-29', 4, 2), row('2026-12-21', 6, 3),
      row('2026-12-22', 9, 4), row('2026-12-28', 10, 5),
    ]
    const summary = sessionUsageRangeSummary(rows, '2026-12-01', '2026-12-28')
    assert.equal(summary.periodAnchor, '2026-12-28')
    assert.equal(summary.periods[7].from, '2026-12-22')
    assert.equal(summary.periods[7].to, '2026-12-28')
    assert.equal(summary.periods[7].totalTokens, 19, '7-day window includes Dec 22 through Dec 28, not Dec 21')
    assert.equal(summary.periods[7].samples, 2)
    assert.equal(summary.periods[7].estimatedCostUsd, 9)
    assert.equal(summary.periods[30].from, '2026-12-01', 'a window starting before the range is clipped to the range start')
    assert.equal(summary.periods[30].totalTokens, 25, '30-day window covers Nov 29–Dec 28 but stays inside the selected range')
    assert.equal(summary.periods[90].from, '2026-12-01')
    assert.equal(summary.periods[90].totalTokens, 25, 'rows outside the selected range never enter its periods')
    const openStart = sessionUsageRangeSummary(rows, '', '2026-12-28')
    assert.equal(openStart.periods[7].from, '2026-12-22')
    assert.equal(openStart.periods[30].totalTokens, 29, 'an open start admits Nov 29 inside the 30-day calendar window')
    const openEnd = sessionUsageRangeSummary(rows, '2026-12-01', '')
    assert.equal(openEnd.periodAnchor, '2026-12-28', 'an open end anchors on the latest selected UTC day')
    assert.equal(openEnd.periods[7].to, '2026-12-28')
    assert.equal(openEnd.periods[7].totalTokens, 19)

    const report = {
      targetId: 'root', generatedAt: 1, totals: {}, coverage: { complete: true },
      pricing: { status: 'estimated', pricedSamples: 5, unpricedSamples: 0 },
      byDay: rows,
      byHour: [{ hour: '2026-11-28T23:00Z', totalTokens: 2, samples: 1, unpricedSamples: 0, estimatedCostUsd: 1 },
        { hour: '2026-12-22T01:00Z', totalTokens: 9, samples: 1, unpricedSamples: 0, estimatedCostUsd: 4 }],
      byMinute: [{ minute: '2026-12-22T01:07Z', totalTokens: 9, samples: 1, unpricedSamples: 0, estimatedCostUsd: 4 },
        { minute: '2026-12-28T23:59Z', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 5 }],
    }
    const derived = sessionUsageRangeReport(report, '2026-12-01', '2026-12-28')
    assert.equal(derived.periods[7].from, '2026-12-22')
    assert.deepEqual(derived.byHour.map((entry) => entry.hour), ['2026-12-22T01:00Z'])
    assert.deepEqual(derived.byMinute.map((entry) => entry.minute), ['2026-12-22T01:07Z', '2026-12-28T23:59Z'])
    const lines = sessionUsageCsv(derived).trim().split('\n')
    const header = lines[0].split(',')
    const value = (line, name) => line.split(',')[header.indexOf(name)]
    const period7 = lines.find((line) => line.startsWith('period,7d,'))
    assert.equal(value(period7, 'windowFrom'), '2026-12-22')
    assert.equal(value(period7, 'windowTo'), '2026-12-28')
    assert.equal(value(period7, 'totalTokens'), '19')
    assert.equal(value(period7, 'samples'), '2')
    assert.equal(value(period7, 'estimatedCostUsd'), '9')
    assert.equal(value(period7, 'costKind'), 'estimated')
    assert.ok(lines.some((line) => line.startsWith('hour,2026-12-22T01:00Z,')))
    assert.ok(lines.some((line) => line.startsWith('minute,2026-12-22T01:07Z,')))
  })

  it('exports UTC hour and minute usage buckets without inventing cost for unpriced buckets', async () => {
    const { exports } = await loadBundle()
    const { sessionUsageCsv } = exports.__internals
    const report = {
      targetId: 'root', generatedAt: Date.UTC(2026, 11, 28, 4, 0, 0),
      totals: { samples: 2, totalTokens: 5, unpricedSamples: 1 },
      pricing: { status: 'partial', pricedSamples: 1, unpricedSamples: 1 },
      coverage: { complete: false },
      byHour: [
        { hour: '2026-12-28T04:00Z', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.25, totalTokens: 2,
          inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, share: 2 / 5 },
        { hour: '2026-12-28T05:00Z', samples: 1, unpricedSamples: 1, estimatedCostUsd: 0, totalTokens: 3,
          inputTokens: 3, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, share: 3 / 5 },
      ],
      byMinute: [
        { minute: '2026-12-28T04:07Z', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.25, totalTokens: 2,
          inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, share: 2 / 5 },
      ],
    }
    const lines = sessionUsageCsv(report).trim().split('\n')
    const header = lines[0].split(',')
    const value = (line, name) => line.split(',')[header.indexOf(name)]
    const pricedHour = lines.find((line) => line.startsWith('hour,2026-12-28T04:00Z,'))
    assert.ok(pricedHour)
    assert.equal(value(pricedHour, 'hour'), '2026-12-28T04:00Z')
    assert.equal(value(pricedHour, 'estimatedCostUsd'), '0.25')
    assert.equal(value(pricedHour, 'costKind'), 'estimated')
    const unpricedHour = lines.find((line) => line.startsWith('hour,2026-12-28T05:00Z,'))
    assert.equal(value(unpricedHour, 'estimatedCostUsd'), '')
    assert.equal(value(unpricedHour, 'costKind'), 'unknown')
    assert.equal(value(unpricedHour, 'unpricedSamples'), '1')
    const minute = lines.find((line) => line.startsWith('minute,2026-12-28T04:07Z,'))
    assert.equal(value(minute, 'minute'), '2026-12-28T04:07Z')
    assert.equal(value(minute, 'estimatedCostUsd'), '0.25')
    assert.equal(value(minute, 'costKind'), 'estimated')
  })

  it('scales dollar tables safely and rejects unknown or invalid Max multipliers', async () => {
    const { exports } = await loadBundle()
    const { dollarRangeOf } = exports.__internals
    assert.deepEqual(dollarRangeOf({ pool: 70, min: 10, max: 100 }, 35), { min: 5, max: 50 })
    assert.deepEqual(dollarRangeOf({ pool: 300, min: 10, max: 100, maxMultiplier: 20 }, 300), { min: 10, max: 100 })
    assert.equal(dollarRangeOf(null, 35), null)
    assert.equal(dollarRangeOf({ pool: 150, min: 10, max: 100, maxMultiplier: 15 }, 35), null)
    assert.equal(dollarRangeOf({ pool: 70, min: 10, max: 100 }, -1), null)
    for (const missing of [null, '', false, [], '  ']) {
      assert.equal(dollarRangeOf({ pool: 70, min: 10, max: 100 }, missing), null, `unknown credits ${JSON.stringify(missing)} must not price as $0`)
    }
    assert.equal(dollarRangeOf({ pool: 70, min: null, max: 100 }, 35), null)
    assert.equal(dollarRangeOf({ pool: 70, min: 10, max: '' }, 35), null)
  })

  it('reads provider metadata and subscription certainty defensively', async () => {
    const { exports } = await loadBundle()
    const { providerTabs, providerName, planTitle, tierList, tierQuotaRows, staleRoutes, subscriptionTagText, subscriptionMismatch, statusVersion } = exports.__internals
    assert.deepEqual(providerTabs({ responses: { channel: 'Responses' }, openai: { channel: 'AutoSync' }, gemini: {} }).map((tab) => [tab.slot, tab.label]), [['openai', 'AutoSync'], ['responses', 'Responses'], ['gemini', 'gemini']])
    assert.deepEqual(providerTabs(undefined).map((tab) => tab.slot), ['openai', 'anthropic', 'responses'])
    assert.equal(providerName({ targets: { openai: { displayName: 'Command | goat · Claude' } } }, 'goat'), 'Command | goat · Claude')
    assert.equal(planTitle('does-not-exist'), 'does-not-exist')
    // Go is selectable again as the experimental compatibility tier, first in
    // the cheapest-first order, followed by GOAT, Pro and Max.
    assert.deepEqual(tierList({ plans: ['go', 'goat', 'pro', 'max'] }).map((tier) => tier.title), ['Go', 'GOAT', 'Pro', 'Max'])
    assert.deepEqual(tierQuotaRows({ price: 10, weekly: 35, monthly: 'x' }), [{ key: 'price', value: 10 }, { key: 'weekly', value: 35 }])
    assert.equal(staleRoutes([{ key: 'old', plan: 'pro', models: 2 }, { key: '' }])[0].title, 'Pro')
    assert.equal(statusVersion({ version: 'unknown' }), undefined)
    assert.equal(statusVersion({ version: '0.8.3' }), '0.8.3')
    const t = { subscriptionOrganization: (name) => `${name}（组织）`, subscriptionPersonal: (name) => `${name}（个人）`, subscribedUnknown: '账户订阅', usagePlanUnverified: '账户档位未确认' }
    const goat = { plan: 'goat', title: 'GOAT', source: 'organization', activePlanKnown: true, tierKnown: true }
    assert.equal(subscriptionTagText(goat, t), 'GOAT（组织）')
    assert.equal(subscriptionMismatch(goat, 'pro'), 'goat')
    assert.equal(subscriptionMismatch({ ...goat, activePlanKnown: false }, 'pro'), null)
    assert.equal(subscriptionMismatch({ ...goat, tierKnown: false }, 'goat'), null)
    assert.equal(subscriptionMismatch({ ...goat, organizationSubscriptionUnavailable: true }, 'goat'), null)
    assert.equal(subscriptionTagText({ ...goat, activePlanKnown: false }, t), null)
  })

  it('keeps both dictionaries in step and supplies the new quota copy', async () => {
    installFetch((path) => path === '/describe' ? DESCRIBE : USAGE)
    const { exports } = await loadBundle()
    const context = browserContext()
    exports.apply(context.ctx)
    const { zh, en } = context.dictionaries[NS]
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
    for (const [key, value] of Object.entries(zh)) assert.equal(typeof en[key], typeof value, `${key} has a different shape`)
    assert.equal(zh.lang, 'zh')
    assert.equal(en.lang, 'en')
    assert.equal(zh.credits(70), '70 积分')
    assert.equal(en.credits(70), '70 credits')
    assert.match(zh.usageMonthlyUnknownAmbiguousMax, /Max.*10×|20×/)
    assert.match(en.usageMonthlyUnknownPlan, /plan could not be confirmed/)
    assert.equal(zh.reasoningBalanced, '均衡（medium）')
    assert.equal(en.reasoningBalanced, 'Medium')
    assert.equal(zh.modeTools, '工具调用')
    assert.match(zh.unreadNotifications(2), /2 条未读通知/)
    assert.match(en.unreadNotifications(1), /1 unread notification$/)
    assert.deepEqual(exports.__internals.PLANS, [
      { value: 'go', title: 'Go' },
      { value: 'goat', title: 'GOAT' },
      { value: 'pro', title: 'Pro' },
      { value: 'max', title: 'Max' },
    ])
  })
})
