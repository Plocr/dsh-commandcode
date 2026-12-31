import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { JSDOM } from 'jsdom'
import { computeAccessibleName } from 'dom-accessibility-api'

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://127.0.0.1/' })
const win = dom.window
// jsdom reports the document as hidden (it has no layout); tests drive the
// visibility API explicitly. Start from a visible page like a real browser.
Object.defineProperty(win.document, 'hidden', { configurable: true, value: false })
const globals = {
  window: win,
  document: win.document,
  navigator: win.navigator,
  HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  Node: win.Node,
  Element: win.Element,
  Event: win.Event,
  KeyboardEvent: win.KeyboardEvent,
  MouseEvent: win.MouseEvent,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
}
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { render, screen, within, fireEvent, act, cleanup, waitFor } = await import('@testing-library/react')
const userEvent = (await import('@testing-library/user-event')).default

const CLIENT_PATH = new URL('../lib/client.js', import.meta.url)
const NS = 'commandcode'
const originalFetch = globalThis.fetch
const contexts = []

afterEach(() => {
  cleanup()
  for (const context of contexts.splice(0).reverse()) {
    for (const effect of [...context.effects].reverse()) {
      try { effect.dispose?.() } catch { /* already disposed */ }
    }
  }
  globalThis.fetch = originalFetch
  Object.defineProperty(win.document, 'hidden', { configurable: true, value: false })
})

const settle = async () => {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}
const settleAct = async () => { await act(async () => { await settle() }) }

/** Compute accessible names for every visible interactive element in the DOM. */
function accessibleNameViolations(view) {
  const violations = []
  const candidates = new Set()
  for (const role of ['button', 'link', 'tab', 'checkbox', 'combobox', 'textbox', 'radio', 'spinbutton', 'switch']) {
    for (const element of within(document.body).queryAllByRole(role)) candidates.add(element)
  }
  for (const element of document.querySelectorAll('input,select,textarea,button,a[href],[role="button"],[role="tab"]')) {
    if (element.matches('[hidden], [aria-hidden="true"], input[type="hidden"]')) continue
    if (element.closest('[hidden], [aria-hidden="true"]')) continue
    candidates.add(element)
  }
  for (const element of candidates) {
    const name = computeAccessibleName(element)?.trim()
    if (!name) {
      violations.push(`${view}: <${element.tagName.toLowerCase()} type=${element.getAttribute('type') ?? '-'} role=${element.getAttribute('role') ?? '-'} class=${element.getAttribute('class') ?? '-'} text=${JSON.stringify(element.textContent?.trim().slice(0, 40))}>`)
    }
  }
  return violations
}

const reply = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })
const refusal = (message) => ({ ok: true, status: 200, json: async () => ({ ok: false, message }) })

function installFetch(handler) {
  const calls = []
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url).replace('/api/dsh-commandcode', '')
    let body = {}
    try { body = options.body ? JSON.parse(options.body) : {} } catch { /* keep empty */ }
    const record = { path, body, signal: options.signal }
    calls.push(record)
    const result = await handler(path, body, record)
    if (result && typeof result.json === 'function') return result
    return reply(result)
  }
  return calls
}

function browserContext({ locale = 'zh', scopeValue: scopeOverride, acceptWrites = false } = {}) {
  const dictionaries = {}
  const registrations = []
  const scopeValue = scopeOverride ?? {
  value: { plan: 'goat', webSearch: false, autoSync: false, enableUsageTool: true, autoSyncIntervalMs: 21_600_000, onboardingCompleted: true },
    user: {}, base: {}, revision: 1,
  }
  const effects = []
  const injectedSlots = []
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
  const context = { ctx, registrations, dictionaries, effects, scopeValue, injectedSlots }
  contexts.push(context)
  return context
}

let cachedSource
async function loadBundle() {
  cachedSource ??= await readFile(CLIENT_PATH, 'utf8')
  let registered
  win.__ModuleLoader__ = { load(entry) { registered = entry } }
  new Function('window', 'require', cachedSource)(win, (name) => {
    if (name === 'react') return React
    throw new Error(`the bundle must not require ${name}`)
  })
  assert.ok(registered)
  return { entry: registered, exports: registered.factory((name) => {
    assert.equal(name, 'react')
    return React
  }) }
}

const DESCRIBE = {
  entryId: NS, version: '0.8.3', plan: 'goat', plans: ['goat', 'pro', 'max'],
  apiKeyEnv: 'COMMANDCODE_API_KEY', hasKey: true, keySource: 'environment', writable: true,
  keyWritable: true, keyCanClear: false,
  targets: {
    openai: { key: 'commandcode-goat-autosync', slot: 'openai', channel: 'AutoSync', api: 'openai-completions', created: true, models: 43, displayName: 'Command | goat' },
    anthropic: { key: 'commandcode-goat-anthropic', slot: 'anthropic', channel: 'Anthropic', api: '', created: false, models: 0, displayName: 'Command | goat · Claude' },
    responses: { key: 'commandcode-goat-responses', slot: 'responses', channel: 'Responses', api: '', created: false, models: 0, displayName: 'Command | goat · Responses' },
  },
  tiers: [
    { plan: 'goat', title: 'GOAT', variants: [{ label: 'GOAT', fiveHour: 14, weekly: 35, monthly: 70, price: 10 }], models: 43, live: 43, selected: true },
    { plan: 'pro', title: 'Pro', variants: [{ label: 'Pro', fiveHour: 16, weekly: 40, monthly: 80, price: 20 }], models: 50, live: 50 },
    { plan: 'max', title: 'Max', variants: [{ label: 'Max 10×', price: 100, monthly: 150 }, { label: 'Max 20×', price: 200, monthly: 300 }], models: null, live: null },
  ],
  subscription: { plan: 'goat', title: 'GOAT', source: 'organization', activePlanKnown: true, tierKnown: true },
  stale: [], search: { registered: true, enabled: false },
}

function usage(overrides = {}) {
  return {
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
    ...overrides,
  }
}

function sessionCostReport(overrides = {}) {
  return {
    targetId: 'root', generatedAt: Date.now(),
    totals: {
      inputTokens: 2000, outputTokens: 300, cacheReadTokens: 5000, cacheWriteTokens: 100,
      reasoningTokens: 20, totalTokens: 7400, samples: 4, unpricedSamples: 0,
      branches: 0, sessions: 1, estimatedCostUsd: 0.0123,
    },
    byTurn: [
      { branchId: 'root', role: 'main', turn: 1, totalTokens: 1000, samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.005 },
      { branchId: 'root', role: 'main', turn: 2, totalTokens: 2000, samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.045 },
    ],
    coverage: { complete: true }, gaps: [],
    pricing: {
      status: 'estimated', complete: true, approximate: true, currency: 'USD',
      pricedSamples: 4, unpricedSamples: 0, evidenceAt: Date.UTC(2026, 11, 1, 12, 0, 0),
    },
    ...overrides,
  }
}

const EMPTY_STATE = {
  plan: 'goat', preferences: {}, onlyFavorites: false,
  alertThresholds: { enabled: false, fiveHourPercent: 80, weeklyPercent: 80, balanceBelow: 5 },
  modelChangeNotifications: true,
  contextOptions: { recoverUpstreamOverflow: true, contextGuardRatio: 0.7, maxContextWindow: 0 },
  models: [], notifications: [], persistence: { persistent: true },
}

async function mountDom({ locale = 'zh', scopeValue, acceptWrites = false, handler, seat = 'main', entryId, extra = {}, count = 1 } = {}) {
  const { exports } = await loadBundle()
  const context = browserContext({ locale, scopeValue, acceptWrites })
  const calls = installFetch(handler ?? ((path, body) => {
    if (path === '/describe') return DESCRIBE
    if (path === '/usage') return usage()
    if (path === '/manage' && body.action === 'state') return EMPTY_STATE
    return {}
  }))
  exports.apply(context.ctx)
  await settle()
  const reg = context.registrations.find((entry) => entry.slot === seat
    && (entryId === undefined || entry.options.id === entryId))
  assert.ok(reg, `registration ${seat}${entryId === undefined ? '' : `#${entryId}`} exists`)
  const props = { ...reg.face, ...seat === 'main' ? {} : { view: 'page' }, ...extra }
  function Host() { return React.createElement(reg.component, props) }
  const tree = count === 1
    ? React.createElement(Host)
    : React.createElement(React.Fragment, null, ...Array.from({ length: count }, (_, index) => React.createElement(Host, { key: index })))
  const view = render(tree)
  await settleAct()
  return { context, exports, calls, reg, view, ...reg.face }
}

function pageTab(name) {
  return within(screen.getByRole('tablist', { name: /Command Code 分区|Command Code sections/ })).getByRole('tab', { name })
}

describe('real React DOM: overview, controls and tabs', () => {
  it('renders horizontal provider tabs with roving focus, Home/End and an accessible panel', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom()
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    const disclosure = await screen.findByRole('button', { name: '高级与诊断' })
    assert.equal(disclosure.getAttribute('aria-expanded'), 'false')
    await user.click(disclosure)
    await user.click(screen.getByText('目标供应商'))
    const tablist = screen.getByRole('tablist', { name: '协议通道' })
    let tabs = within(tablist).getAllByRole('tab')
    assert.deepEqual(tabs.map((tab) => tab.textContent), ['AutoSync', 'Anthropic', 'Responses'])
    assert.match(tablist.getAttribute('style'), /--ccg-tab-count:\s*3/)
    assert.ok(tablist.querySelector('.ccg-tabIndicator[aria-hidden="true"]'))
    assert.deepEqual(tabs.map((tab) => tab.getAttribute('aria-selected')), ['true', 'false', 'false'])
    assert.deepEqual(tabs.map((tab) => tab.getAttribute('tabindex')), ['0', '-1', '-1'])
    let panel = document.getElementById(tabs[0].getAttribute('aria-controls'))
    assert.equal(panel.getAttribute('role'), 'tabpanel')
    assert.equal(panel.getAttribute('tabindex'), '0')
    assert.match(panel.textContent, /commandcode-goat-autosync/)
    tabs[0].focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => assert.deepEqual(within(tablist).getAllByRole('tab').map((tab) => tab.getAttribute('aria-selected')), ['false', 'true', 'false']))
    tabs = within(tablist).getAllByRole('tab')
    assert.equal(document.activeElement === tabs[1], true, 'focus follows selection')
    panel = document.getElementById(tabs[1].getAttribute('aria-controls'))
    assert.match(panel.textContent, /commandcode-goat-anthropic/)
    assert.doesNotMatch(panel.textContent, /commandcode-goat-autosync/)
    await user.keyboard('{End}')
    await waitFor(() => assert.equal(within(tablist).getAllByRole('tab')[2].getAttribute('aria-selected'), 'true'))
    assert.equal(document.activeElement === within(tablist).getAllByRole('tab')[2], true)
    await user.keyboard('{Home}')
    await waitFor(() => assert.equal(within(tablist).getAllByRole('tab')[0].getAttribute('aria-selected'), 'true'))
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => assert.equal(within(tablist).getAllByRole('tab')[2].getAttribute('aria-selected'), 'true'))
    assert.equal(document.activeElement === within(tablist).getAllByRole('tab')[2], true)
    assert.equal(fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' }), false, 'navigation prevents the browser default')
  })

  it('shows the account-detected tier without manual plan radios once the subscription is confirmed', async () => {
    await mountDom()
    await screen.findByText('已获取 43 个模型')
    const auto = document.querySelector('[data-ccg-plan-auto]')
    assert.ok(auto)
    assert.equal(auto.getAttribute('data-ccg-plan-auto'), 'goat')
    assert.match(auto.textContent, /已自动识别：GOAT/)
    assert.equal(screen.queryByRole('radiogroup', { name: '订阅档位' }), null)
  })

  it('operates the fallback tier radio group with arrows when the account plan is unconfirmed', async () => {
    const user = userEvent.setup({ document: win.document })
    const { context } = await mountDom({
      acceptWrites: true,
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, subscription: undefined }
        if (path === '/usage') return usage({ subscription: undefined })
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    await screen.findByText('已获取 43 个模型')
    const group = screen.getByRole('radiogroup', { name: '订阅档位' })
    let radios = within(group).getAllByRole('radio')
    assert.deepEqual(radios.map((radio) => radio.textContent), ['Go', 'GOAT', 'Pro', 'Max'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('aria-checked')), ['false', 'true', 'false', 'false'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('tabindex')), ['-1', '0', '-1', '-1'])
    assert.equal(screen.getByRole('radio', { name: 'Go' }).disabled, false, 'the Go tier is selectable')
    radios[1].focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => assert.equal(within(group).getAllByRole('radio')[2].getAttribute('aria-checked'), 'true'))
    assert.equal(document.activeElement === within(group).getAllByRole('radio')[2], true)
    assert.match(screen.getByText('Command | pro').closest('.ccg-tier').textContent, /Pro/)
    radios = within(group).getAllByRole('radio')
    radios[2].focus()
    await user.keyboard('{ArrowDown}')
    await waitFor(() => assert.equal(within(group).getAllByRole('radio')[3].getAttribute('aria-checked'), 'true'))
    await user.keyboard('{Home}')
    await waitFor(() => assert.equal(within(group).getAllByRole('radio')[0].getAttribute('aria-checked'), 'true'))
    await user.keyboard('{End}')
    await waitFor(() => assert.equal(within(group).getAllByRole('radio')[3].getAttribute('aria-checked'), 'true'))
    assert.ok(await screen.findByRole('button', { name: '保存' }), 'staging a tier makes the draft savable')
    await user.click(pageTab('用量与提醒'))
    assert.equal(screen.queryByRole('button', { name: '保存' }), null, 'the usage page never shows unrelated draft actions')
    assert.equal(screen.queryByRole('button', { name: '放弃修改' }), null)
    await user.click(pageTab('设置'))
    const toggle = screen.getByRole('switch', { name: '用本账户密钥联网搜索' })
    assert.equal(toggle.getAttribute('aria-describedby'), null)
    assert.match(toggle.getAttribute('title'), /^关闭后恢复原搜索供应商。$/)
    assert.equal(toggle.closest('.ccg-switch').querySelector('.ccg-hint'), null)
    await user.click(toggle)
    assert.equal(toggle.getAttribute('aria-checked'), 'true')
    await waitFor(() => assert.equal(context.scopeValue.value.webSearch, true))
  })

  it('disables editing and route writes when settings are read-only', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom({ handler: (path, body) => path === '/describe' ? { ...DESCRIBE, writable: false } : path === '/usage' ? usage() : EMPTY_STATE })
    await screen.findByText('已获取 43 个模型')
    assert.equal(screen.getByText('当前部署没有提供可写的设置服务。').getAttribute('data-tone'), 'danger')
    assert.equal(screen.queryByRole('radiogroup', { name: '订阅档位' }), null)
    for (const radio of screen.queryAllByRole('radio')) assert.equal(radio.disabled, true)
    const create = screen.getByRole('button', { name: '创建 / 更新' })
    assert.equal(create.disabled, true)
    assert.equal(screen.getByRole('button', { name: '重新读取' }).disabled, false)
    await user.click(pageTab('设置'))
    assert.equal(screen.getByRole('switch', { name: '自动创建与同步' }).disabled, true)
    assert.equal(screen.queryByRole('button', { name: '保存' }) === null, true, 'no Save action while read-only')
  })

  it('uses unique DOM ids when two settings instances are mounted together', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom({ count: 2 })
    await screen.findAllByText('已获取 43 个模型')
    for (const tab of screen.getAllByRole('tab', { name: '设置' })) await user.click(tab)
    const advanced = screen.getAllByRole('button', { name: '高级与诊断' })
    assert.equal(advanced.length, 2)
    await user.click(advanced[0])
    await user.click(screen.getAllByRole('button', { name: '高级与诊断' })[1])
    for (const summary of screen.getAllByText('部署与接口')) await user.click(summary)
    const labels = await screen.findAllByLabelText('模型列表地址')
    assert.equal(labels.length, 2)
    assert.notEqual(labels[0].id, labels[1].id)
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
    assert.equal(new Set(ids).size, ids.length, 'no duplicate ids across simultaneous instances')
    for (const label of document.querySelectorAll('label[for]')) assert.ok(document.getElementById(label.getAttribute('for')))
  })
})

describe('real React DOM: public quota surfaces and picker labels', () => {
  it('renders the sidebar console from the shared controller and refreshes on demand', async () => {
    const user = userEvent.setup({ document: win.document })
    const { calls } = await mountDom({ seat: 'main' })
    assert.ok(await screen.findByRole('heading', { name: 'Command Code 控制台' }))
    assert.ok(screen.getByRole('main').hasAttribute('data-ccg-console'))
    await screen.findByText('ada')
    assert.ok(screen.getByRole('progressbar', { name: '5 小时窗口' }))
    assert.ok(screen.getByRole('progressbar', { name: '月度额度' }))
    assert.ok(screen.getByText('本期请求'))
    assert.ok(screen.getByText('本期成本'))
    await user.click(document.querySelector('[data-ccg-account-entry]'))
    const refreshQuota = await screen.findByRole('button', { name: '刷新额度' })
    const before = calls.filter((call) => call.path === '/usage').length
    await user.click(refreshQuota)
    await waitFor(() => assert.equal(calls.filter((call) => call.path === '/usage').length, before + 1))
  })

  it('registers only the sidebar entry, its workspace, picker label, composer quota/cost and turn cost', async () => {
    const { exports } = await loadBundle()
    const context = browserContext()
    exports.apply(context.ctx)
    await settle()
    assert.deepEqual(context.registrations.map((entry) => entry.slot).sort(), [
      'conversation.chat.turnTail', 'conversation.composer.dock', 'conversation.composer.dock',
      'conversation.input.model.label', 'main', 'sidebar.footer.action', 'sidebar.panellist',
    ].sort())
    assert.deepEqual([...context.injectedSlots].sort(), [
      'conversation.chat.turnTail', 'conversation.composer.dock', 'conversation.composer.dock',
      'conversation.input.model.label', 'main', 'sidebar.footer.action', 'sidebar.panellist',
    ].sort())
    assert.ok(context.registrations.some((entry) => entry.slot === 'conversation.composer.dock'
      && entry.options.id === 'commandcode-composer-cost'))
    assert.ok(context.registrations.some((entry) => entry.slot === 'conversation.chat.turnTail'
      && entry.options.id === 'commandcode-turn-cost'))
    assert.equal(context.registrations.some((entry) => entry.options.name === 'conversation.input.model.options'), false)
    assert.equal(context.registrations.some((entry) => entry.options.name === 'conversation.input.model.pane'), false)
    assert.equal(context.registrations.some((entry) => entry.options.name === 'settings.section'), false)
    assert.equal(context.registrations.some((entry) => entry.options.name === 'plugins.bundle.config'), false)
    assert.equal(context.registrations.some((entry) => entry.options.name === 'plugins.row.config'), false)
  })

  it('reads usage once for the workspace, then keeps the last good report visible when a manual refresh fails', async () => {
    let fail = false
    const user = userEvent.setup({ document: win.document })
    const { calls } = await mountDom({ handler: (path) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return fail ? refusal('upstream unavailable') : usage()
      if (path === '/manage') return EMPTY_STATE
      return {}
    } })
    await screen.findByText('ada')
    await waitFor(() => assert.equal(calls.filter((call) => call.path === '/usage').length, 1))
    await user.click(document.querySelector('[data-ccg-account-entry]'))
    const refreshQuota = await screen.findByRole('button', { name: '刷新额度' })
    assert.equal(calls.filter((call) => call.path === '/usage').length, 1, 'opening the selector does not refresh usage')
    fail = true
    await user.click(refreshQuota)
    await waitFor(() => assert.ok(screen.getByText(/upstream unavailable/)))
    assert.ok(screen.getByText('ada'), 'the last successful reading remains visible')
    assert.ok(screen.getAllByText('数据可能已过期').length >= 1)
  })

  it('labels only generated Command Code models from their actual catalog fields', async () => {
    const first = await mountDom({ seat: 'conversation.input.model.label', extra: {
      provider: { id: 'commandcode-goat-autosync', name: 'Command | goat' },
      model: { id: 'vendor/vision', name: 'Vision Model · Free', input: ['text', 'image'], reasoningEfforts: { low: 'low', high: 'high' }, contextWindow: 1_000_000 },
      placement: 'menu', selected: false,
    } })
    const label = await screen.findByText('Vision Model')
    const root = label.parentElement
    assert.equal(root.hasAttribute('data-ccg-picker-label'), true)
    assert.match(root.textContent, /FREE[\s\S]*视觉[\s\S]*推理[\s\S]*1M/)
    const planBadge = root.querySelector('[data-ccg-picker-plan]')
    assert.ok(planBadge, 'the generated route names its plan tier')
    assert.equal(planBadge.textContent, 'GOAT')
    assert.equal(planBadge.getAttribute('data-ccg-picker-plan'), 'goat')
    assert.equal(planBadge.getAttribute('title'), '当前套餐档位：GOAT')
    assert.equal(root.querySelector('[data-ccg-picker-peak]'), null, 'a model without peak state shows no peak badge')
    assert.equal(screen.queryByText(/▼/), null)
    first.view.unmount()
    cleanup()
    await mountDom({ seat: 'conversation.input.model.label', extra: {
      provider: { id: 'other-provider', name: 'Other' }, model: { id: 'x', name: 'Plain Name' }, placement: 'trigger', selected: false,
    } })
    assert.ok(await screen.findByText('Plain Name'))
    assert.equal(document.querySelector('[data-ccg-picker-label]'), null)
  })

  it('maps model quota multipliers onto generated and pooled picker labels', async () => {
    const models = [
      {
        id: 'vendor/a', route: 'openai', name: 'Vendor A',
        quotaRate: { kind: 'paid', multiplier: 1.38, baseMultiplier: 1.2, monthlyValue: 70, isPeak: false },
      },
      {
        id: 'vendor/a', route: 'anthropic', name: 'Vendor A',
        quotaRate: { kind: 'paid', multiplier: 9.9, baseMultiplier: 9.9, monthlyValue: 70, isPeak: false },
      },
    ]
    const handler = (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, models }
      return {}
    }
    const first = await mountDom({
      seat: 'conversation.input.model.label',
      handler,
      extra: {
        provider: { id: 'commandcode-goat-autosync', name: 'Command | goat' },
        model: { id: 'vendor/a', name: 'Vendor A' }, placement: 'option', selected: false,
      },
    })
    const firstLabel = await screen.findByText('Vendor A')
    const firstRoot = firstLabel.closest('[data-ccg-picker-label]')
    const firstRate = await waitFor(() => {
      const node = firstRoot.querySelector('[data-ccg-picker-rate]')
      assert.ok(node)
      return node
    })
    assert.equal(firstRate.textContent, '1.38×', 'the autosync provider maps to the openai route')
    assert.match(firstRate.getAttribute('title'), /额度消耗倍率 1\.38×/)
    first.view.unmount()
    cleanup()

    await mountDom({
      seat: 'conversation.input.model.label',
      handler,
      extra: {
        provider: { id: 'commandcode-pool', name: 'Command Code Multi-Account (Experimental)' },
        model: { id: 'vendor/a', name: 'Vendor A' }, placement: 'trigger', selected: true,
      },
    })
    const pooledLabel = await screen.findByText('Vendor A')
    const pooledRoot = pooledLabel.closest('[data-ccg-picker-label]')
    await waitFor(() => assert.equal(pooledRoot.querySelector('[data-ccg-picker-rate]').textContent, '1.38×'))
    assert.equal(pooledRoot.getAttribute('data-ccg-picker-label'), 'commandcode-pool')
    await waitFor(() => assert.equal(pooledRoot.querySelector('[data-ccg-picker-plan]').textContent, 'GOAT'))
    assert.equal(pooledRoot.querySelector('[data-ccg-picker-plan]').getAttribute('title'), '当前套餐档位：GOAT')
  })

  it('resolves picker plan tiers from the route prefix, the pooled plan, and never from unknown values', async () => {
    const handler = (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, plan: 'max' }
      return {}
    }
    await mountDom({
      seat: 'conversation.input.model.label', handler,
      extra: {
        provider: { id: 'commandcode-pro-anthropic', name: 'Command | pro · Claude' },
        model: { id: 'vendor/a', name: 'Vendor A' }, placement: 'option', selected: false,
      },
    })
    let root = (await screen.findByText('Vendor A')).closest('[data-ccg-picker-label]')
    let plan = root.querySelector('[data-ccg-picker-plan]')
    assert.equal(plan.textContent, 'Pro', 'the provider route wins over a different configured mirror plan')
    assert.equal(plan.getAttribute('data-ccg-picker-plan'), 'pro')
    cleanup()

    await mountDom({
      seat: 'conversation.input.model.label', handler,
      extra: {
        provider: { id: 'commandcode-pool', name: 'Command Code Multi-Account (Experimental)' },
        model: { id: 'vendor/a', name: 'Vendor A' }, placement: 'option', selected: false,
      },
    })
    root = (await screen.findByText('Vendor A')).closest('[data-ccg-picker-label]')
    plan = await waitFor(() => {
      const node = root.querySelector('[data-ccg-picker-plan]')
      assert.ok(node)
      return node
    })
    assert.equal(plan.textContent, 'Max', 'the pooled route inherits the configured plan')
    cleanup()

    await mountDom({
      seat: 'conversation.input.model.label',
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, plan: 'legacy-team' }
        return {}
      },
      extra: {
        provider: { id: 'commandcode-pool-acct-1', name: 'Command Code Multi-Account (Experimental)' },
        model: { id: 'vendor/a', name: 'Vendor A' }, placement: 'option', selected: false,
      },
    })
    root = (await screen.findByText('Vendor A')).closest('[data-ccg-picker-label]')
    await settleAct()
    assert.equal(root.querySelector('[data-ccg-picker-plan]'), null, 'unknown/retired plan values are not guessed')
  })

  it('shows a compact per-model peak badge only when the catalog publishes a resolved peak state', async () => {
    const now = Date.now()
    const peakModel = {
      id: 'vendor/a', route: 'openai', name: 'Vendor A',
      pricing: { peak: { windows: '01–04 & 06–10 UTC, Mon–Fri' } },
      peak: { isPeak: true, peakSchedule: 'peak', nextPeakChangeAt: now + 45 * 60 * 1000 },
      quotaRate: {
        kind: 'paid', multiplier: 1.38, baseMultiplier: 1.2, monthlyValue: 70,
        isPeak: true, peakKnown: true, nextPeakChangeAt: now + 45 * 60 * 1000,
      },
    }
    const handlerFor = (model, plan = 'goat') => (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, plan, models: [model] }
      return {}
    }
    const mountLabel = (handler, placement = 'menu') => mountDom({
      seat: 'conversation.input.model.label', handler,
      extra: {
        provider: { id: 'commandcode-goat-autosync', name: 'Command | goat' },
        model: { id: 'vendor/a', name: 'Vendor A' }, placement, selected: false,
      },
    })

    await mountLabel(handlerFor(peakModel))
    let root = (await screen.findByText('Vendor A')).closest('[data-ccg-picker-label]')
    let badge = await waitFor(() => {
      const node = root.querySelector('[data-ccg-picker-peak]')
      assert.ok(node)
      return node
    })
    assert.equal(badge.textContent, '高峰')
    assert.equal(badge.getAttribute('data-ccg-picker-peak'), 'peak')
    assert.equal(badge.getAttribute('data-tone'), 'peak')
    assert.match(badge.getAttribute('title'), /峰谷价格 · 当前高峰价/)
    assert.match(badge.getAttribute('title'), /距离恢复非高峰价约/)
    cleanup()

    const offModel = {
      ...peakModel,
      peak: { isPeak: false, peakSchedule: 'offPeak', nextPeakChangeAt: now + 45 * 60 * 1000 },
      quotaRate: { ...peakModel.quotaRate, isPeak: false, nextPeakChangeAt: now + 45 * 60 * 1000 },
    }
    await mountLabel(handlerFor(offModel), 'trigger')
    root = (await screen.findByText('Vendor A')).closest('[data-ccg-picker-label]')
    badge = await waitFor(() => {
      const node = root.querySelector('[data-ccg-picker-peak]')
      assert.ok(node)
      return node
    })
    assert.equal(badge.textContent, '谷')
    assert.equal(badge.getAttribute('data-ccg-picker-peak'), 'off-peak')
    assert.equal(badge.getAttribute('data-tone'), 'offpeak')
    assert.match(badge.getAttribute('title'), /当前低谷价/)
    cleanup()

    const unknownModel = {
      id: 'vendor/a', route: 'openai', name: 'Vendor A',
      quotaRate: { kind: 'paid', multiplier: 1.38, baseMultiplier: 1.2, monthlyValue: 70, isPeak: false },
    }
    await mountLabel(handlerFor(unknownModel))
    root = (await screen.findByText('Vendor A')).closest('[data-ccg-picker-label]')
    await waitFor(() => assert.ok(root.querySelector('[data-ccg-picker-rate]')))
    assert.equal(root.querySelector('[data-ccg-picker-peak]'), null, 'unknown peak state never becomes off-peak')
  })

  it('shows a ZDR picker badge only when the host policy enables it for that model', async () => {
    const first = await mountDom({
      seat: 'conversation.input.model.label',
      handler: (path) => {
        if (path === '/describe') return { ...DESCRIBE, zdr: { enabled: true, exceptions: {} } }
        if (path === '/usage') return usage()
        return {}
      },
      extra: {
        provider: { id: 'commandcode-goat-autosync', name: 'Command | goat' },
        model: { id: 'vendor/model', name: 'Model', placement: 'menu' },
      },
    })
    await waitFor(() => assert.ok(screen.getByText('ZDR')))
    assert.equal(screen.getByText('ZDR').getAttribute('title'), 'ZDR 可能更贵，真实单价以 Studio 为准。')
    first.view.unmount()
    cleanup()

    await mountDom({
      seat: 'conversation.input.model.label',
      handler: (path) => {
        if (path === '/describe') return {
          ...DESCRIBE,
          zdr: { enabled: true, exceptions: { 'vendor/model': 'off' } },
        }
        if (path === '/usage') return usage()
        return {}
      },
      extra: {
        provider: { id: 'commandcode-goat-autosync', name: 'Command | goat' },
        model: { id: 'vendor/model', name: 'Plain Model', placement: 'menu' },
      },
    })
    assert.ok(await screen.findByText('Plain Model'))
    await settle()
    assert.equal(screen.queryByText('ZDR'), null, 'a per-model off exception suppresses the badge')
  })

  it('shows actual task tokens, branch count, unpriced cost and 7/30/90-day detail in the model-menu pane', async () => {
    const user = userEvent.setup({ document: win.document })
    const report = {
      targetId: 'root', generatedAt: Date.now(),
      totals: { inputTokens: 177, outputTokens: 43, cacheReadTokens: 10, cacheWriteTokens: 5, reasoningTokens: 4, totalTokens: 235, branches: 1, sessions: 2, samples: 4 },
      periods: {
        '7': { inputTokens: 100, outputTokens: 30, cacheReadTokens: 10, cacheWriteTokens: 5, reasoningTokens: 4, totalTokens: 145 },
        '30': { inputTokens: 100, outputTokens: 30, cacheReadTokens: 10, cacheWriteTokens: 5, reasoningTokens: 4, totalTokens: 145 },
        '90': { inputTokens: 177, outputTokens: 43, cacheReadTokens: 10, cacheWriteTokens: 5, reasoningTokens: 4, totalTokens: 235 },
      },
      byModel: [{ provider: 'commandcode-goat-autosync', model: 'deepseek-v4', totalTokens: 135, share: 135 / 235 }],
      branches: [
        { id: 'root', role: 'main', totalTokens: 135, share: 135 / 235, unreportedCalls: 1 },
        { id: 'child', role: 'subagent', totalTokens: 100, share: 100 / 235, unreportedCalls: 0 },
      ],
      byDay: [
        { date: '2026-12-20', samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5, totalTokens: 100 },
        { date: '2026-12-24', samples: 1, unpricedSamples: 1, estimatedCostUsd: 0, totalTokens: 50 },
        { date: '2026-12-28', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1, totalTokens: 10 },
      ],
      byHour: [
        { hour: '2026-12-24T08:00Z', samples: 1, unpricedSamples: 1, estimatedCostUsd: 0, totalTokens: 50 },
        { hour: '2026-12-28T09:00Z', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1, totalTokens: 10 },
      ],
      byMinute: [
        { minute: '2026-12-28T09:07Z', samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1, totalTokens: 10 },
      ],
      byDayModel: [
        { date: '2026-12-20', provider: 'p', model: 'old', totalTokens: 100, samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5 },
        { date: '2026-12-24', provider: 'p', model: 'm1', totalTokens: 50, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0 },
        { date: '2026-12-28', provider: 'p', model: 'm2', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1 },
      ],
      byDayKind: [
        { date: '2026-12-20', kind: 'assistant', totalTokens: 100, samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5 },
        { date: '2026-12-24', kind: 'assistant', totalTokens: 50, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0 },
        { date: '2026-12-28', kind: 'compaction', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1 },
      ],
      byDayTurn: [
        { date: '2026-12-20', branchId: 'root', role: 'main', turn: 1, totalTokens: 100, samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5 },
        { date: '2026-12-24', branchId: 'root', role: 'main', turn: 2, totalTokens: 50, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0 },
        { date: '2026-12-28', branchId: 'root', role: 'main', turn: 3, totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1 },
      ],
      byDayBranch: [
        { date: '2026-12-20', id: 'root', role: 'main', totalTokens: 100, samples: 2, unpricedSamples: 0, estimatedCostUsd: 0.5,
          events: 30, unreportedCalls: 0 },
        { date: '2026-12-24', id: 'root', role: 'main', totalTokens: 50, samples: 1, unpricedSamples: 1, estimatedCostUsd: 0,
          events: 12, unreportedCalls: 3 },
        { date: '2026-12-28', id: 'root', role: 'main', totalTokens: 10, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0.1,
          events: 4, unreportedCalls: 1 },
      ],
      byKind: [], coverage: { complete: false }, gaps: [{ code: 'session-read-failed', sessionId: 'gone', role: 'subagent' }],
      pricing: {
        status: 'unavailable', complete: false, evidenceAt: Date.UTC(2026, 11, 1, 12, 0, 0),
        stale: true, ageDays: 27, staleAfterDays: 14,
      },
      privacy: { stored: false }, timeRange: { from: 1, to: 2 },
      analytics: {
        outcomes: { total: 4, success: 1, failed: 1, aborted: 1, unknown: 1, successRate: 0.25 },
        errors: [{ code: 'RATE_LIMITED', status: 429, samples: 1 }],
        retries: {
          scheduled: 2, started: 1, delaySamples: 2, totalScheduledDelayMs: 3000, maxScheduledDelayMs: 2000,
          actualWaitSamples: 1, totalActualWaitMs: 1600, maxActualWaitMs: 1600,
          byProvider: [{ provider: 'provider-a', scheduled: 2, started: 1, delaySamples: 2,
            totalScheduledDelayMs: 3000, maxScheduledDelayMs: 2000, actualWaitSamples: 1, totalActualWaitMs: 1600,
            maxActualWaitMs: 1600 }],
          byFailure: [{ code: 'RATE_LIMITED', status: 429, samples: 2 }],
        },
        streamSpan: { samples: 3, totalMs: 2100, maxMs: 600, averageMs: 700 },
        byDay: [
          { date: '2026-12-24', outcomes: { success: 0, failed: 1, aborted: 0, unknown: 0 },
            errors: [{ code: 'RATE_LIMITED', status: 429, samples: 1 }],
            retries: { scheduled: 1, started: 1, delaySamples: 1, totalScheduledDelayMs: 1500, maxScheduledDelayMs: 1500,
              actualWaitSamples: 1, totalActualWaitMs: 1600, maxActualWaitMs: 1600,
              byProvider: [{ provider: 'provider-a', scheduled: 1, started: 1, delaySamples: 1,
                totalScheduledDelayMs: 1500, maxScheduledDelayMs: 1500, actualWaitSamples: 1,
                totalActualWaitMs: 1600, maxActualWaitMs: 1600 }],
              byFailure: [{ code: 'RATE_LIMITED', status: 429, samples: 1 }] },
            streamSpan: { samples: 1, totalMs: 600, maxMs: 600 } },
          { date: '2026-12-28', outcomes: { success: 1, failed: 0, aborted: 0, unknown: 0 }, errors: [],
            retries: { scheduled: 0, started: 0 }, streamSpan: { samples: 1, totalMs: 400, maxMs: 400 } },
        ],
      },
    }
    const { calls } = await mountDom({ seat: 'main', extra: { sessionId: 'root' }, handler: (path) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/session-usage') return report
      return {}
    } })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('会话与任务用量')
    const region = document.querySelector('[data-ccg-session-usage]')
    assert.ok(region)
    assert.match(region.textContent, /235/)
    assert.match(region.textContent, /未估算（缺少逐 Token 定价）/)
    assert.match(region.textContent, /数据不完整/)
    assert.match(region.textContent, /有子会话或主会话无法读取，总额不完整/)
    await user.click(within(region).getByText('明细与时间范围'))
    const seven = within(region).getByRole('button', { name: '最近 7 天' })
    assert.equal(seven.getAttribute('aria-pressed'), 'false')
    await user.click(seven)
    assert.equal(seven.getAttribute('aria-pressed'), 'true')
    assert.match(region.textContent, /任务 Token 145/)
    assert.match(region.textContent, /commandcode-goat-autosync\/deepseek-v4 · 135 · 占比 57%/)
    assert.match(region.textContent, /子代理 \/ 团队 · child · 100 · 占比 43%/)
    const hourRegion = region.querySelector('[data-ccg-session-hours]')
    assert.ok(hourRegion)
    assert.match(hourRegion.textContent, /2026-12-24T08:00Z · 50 · 未估算（缺少逐 Token 定价）/)
    assert.match(hourRegion.textContent, /2026-12-28T09:00Z · 10 · ≈ \$0\.1000/)
    const minuteRegion = region.querySelector('[data-ccg-session-minutes]')
    assert.ok(minuteRegion)
    assert.match(minuteRegion.textContent, /2026-12-28T09:07Z · 10 · ≈ \$0\.1000/)
    const analyticsRegion = region.querySelector('[data-ccg-session-analytics]')
    assert.ok(analyticsRegion)
    assert.match(analyticsRegion.textContent, /成功 1 · 失败 1 · 中断 1 · 未知 1 · 成功率 25%/)
    assert.match(analyticsRegion.textContent, /RATE_LIMITED · HTTP 429 · 1 次/)
    assert.match(analyticsRegion.textContent, /已计划 2 · 已开始 1 · 计划等待 3s · 实测等待 2s/)
    assert.match(analyticsRegion.textContent, /provider-a · 计划 2 · 开始 1 · 计划等待 3s · 实测 2s/)
    assert.match(analyticsRegion.textContent, /流记录跨度：平均 700ms · 最大 600ms · 3 个样本（首条持久化流记录到终态事件，不是完整请求延迟）/)
    const pricingStale = region.querySelector('[data-ccg-session-pricing-stale]')
    assert.ok(pricingStale)
    assert.equal(pricingStale.getAttribute('role'), 'status')
    assert.match(pricingStale.textContent, /抓取于 2026-12-01（约 27 天前），已超过 14 天新鲜度窗口/)
    assert.match(region.textContent, /目录没有提供可靠的逐 Token 美元价格/)
    const fromInput = within(region).getByLabelText('开始日期（UTC）')
    const toInput = within(region).getByLabelText('结束日期（UTC）')
    fireEvent.change(fromInput, { target: { value: '2026-12-28' } })
    fireEvent.change(toInput, { target: { value: '2026-12-24' } })
    const invalidRange = await within(region).findByRole('alert')
    assert.match(invalidRange.textContent, /开始日期不能晚于结束日期/)
    assert.equal(region.querySelector('[data-ccg-session-range-summary]'), null)
    fireEvent.change(fromInput, { target: { value: '2026-12-24' } })
    fireEvent.change(toInput, { target: { value: '2026-12-28' } })
    await waitFor(() => assert.ok(region.querySelector('[data-ccg-session-range-summary]')))
    const rangeSummary = region.querySelector('[data-ccg-session-range-summary]')
    assert.equal(rangeSummary.getAttribute('role'), 'status')
    assert.match(rangeSummary.textContent, /自定义范围 2026-12-24 至 2026-12-28 · 2 天 · Token 60 · 样本 2 · ≈ \$0\.1000 · 部分调用未定价/)
    const rangePeriod = region.querySelector('[data-ccg-session-period]')
    assert.ok(rangePeriod)
    assert.equal(rangePeriod.getAttribute('data-ccg-session-period'), 'range')
    assert.match(rangePeriod.textContent, /任务 Token 60/)
    assert.match(rangePeriod.querySelector('[data-ccg-session-range-period]').textContent,
      /窗口 2026-12-24 至 2026-12-28（UTC 日历日，含首尾）/)
    assert.match(region.querySelector('[data-ccg-session-range-outcomes]').textContent,
      /成功 1 · 失败 1 · 中断 0 · 未知 0 · 成功率 50%/)
    assert.match(region.querySelector('[data-ccg-session-range-retries]').textContent,
      /已计划 1 · 已开始 1 · 计划等待 2s · 实测等待 2s/)
    assert.match(region.querySelector('[data-ccg-session-range-span]').textContent,
      /流记录跨度：平均 500ms · 最大 600ms · 2 个样本/)
    const rangeModels = region.querySelector('[data-ccg-session-range-models]')
  assert.ok(rangeModels)
  assert.match(rangeModels.textContent, /p\/m1 · 50 · 占比 83%/)
  assert.match(rangeModels.textContent, /p\/m2 · 10 · ≈ \$0\.1000 · 占比 17%/)
  const rangeBranches = region.querySelector('[data-ccg-session-range-branches]')
  assert.ok(rangeBranches)
  assert.match(rangeBranches.textContent, /主会话 · root · 60 · 占比 100% · 事件 16 · 数据不完整 \(4\)/)
  assert.ok(within(region).getByRole('button', { name: '导出范围 CSV' }))
    await user.click(within(region).getByRole('button', { name: '清除日期' }))
    await waitFor(() => assert.equal(region.querySelector('[data-ccg-session-range-summary]'), null))
    assert.equal(fromInput.value, '')
    assert.equal(toInput.value, '')
    assert.equal(within(region).queryByRole('button', { name: '导出范围 CSV' }), null)
    assert.equal(region.querySelector('[data-ccg-session-range-period]'), null)
    assert.equal(region.querySelector('[data-ccg-session-period]').getAttribute('data-ccg-session-period'), 'report')
    assert.match(region.querySelector('[data-ccg-session-period]').textContent, /任务 Token 145/)
    assert.equal(JSON.stringify(calls.find((call) => call.path === '/session-usage').body), '{"sessionId":"root","includeMinuteBuckets":true}')
    const before = calls.filter((call) => call.path === '/session-usage').length
    await user.click(within(region).getByRole('button', { name: '刷新任务用量' }))
    await waitFor(() => assert.equal(calls.filter((call) => call.path === '/session-usage').length, before + 1))
  })

  it('docks the detailed rows quota board without a usage-details footer link', async () => {
    const user = userEvent.setup({ document: win.document })
    const { calls } = await mountDom({ seat: 'sidebar.footer.action', extra: { wide: true } })
    const board = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"]')
      assert.ok(node)
      return node
    })
    assert.match(board.textContent, /Command Code/)
    assert.match(board.textContent, /GOAT/)
    assert.equal(board.getAttribute('data-ccg-sidebar-quota-style'), 'rows')
    assert.equal(board.querySelector('.ccg-sideQuotaFoot'), null)
    assert.equal(within(board).queryByRole('button', { name: /用量详情/ }), null)
    assert.equal(board.textContent.includes('用量详情'), false)
    const five = within(board).getByRole('progressbar', { name: '5 小时窗口' })
    const week = within(board).getByRole('progressbar', { name: '每周窗口' })
    const month = within(board).getByRole('progressbar', { name: '月度额度' })
    assert.equal(five.getAttribute('aria-valuenow'), '20')
    assert.equal(week.getAttribute('aria-valuenow'), '10')
    assert.equal(month.getAttribute('aria-valuenow'), '20')
    assert.match(board.textContent, /5 小时/)
    assert.match(board.textContent, /每周/)
    assert.match(board.textContent, /每月/)
    assert.equal(within(board).queryByRole('button', { name: '刷新用量' }), null, 'the quota card relies on automatic refresh and has no manual refresh control')
    assert.equal(within(board).queryByRole('button'), null, 'the header contains only brand and plan, never an icon-only button')
  })

  it('collapses the sidebar quota contribution to its mark without polling usage on a narrow rail', async () => {
    const { calls } = await mountDom({ seat: 'sidebar.footer.action', extra: { wide: false, size: 20 } })
    assert.ok(await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="mini"]')
      assert.ok(node)
      return node
    }))
    assert.equal(screen.queryByRole('progressbar', { name: '5 小时窗口' }), null)
    assert.equal(calls.some((call) => call.path === '/usage'), false)
  })

  it('opens read-only live usage details from the composer mini and never a style picker', async () => {
    const user = userEvent.setup({ document: win.document })
    const now = Date.now()
    const base = now + 90 * 60 * 1000
    const detailed = usage({
      credits: {
        ...usage().credits,
        fiveHour: { used: 12, cap: 60, usedKnown: true, capKnown: true, exceeded: false, remaining: 48, resetAt: base },
        weekly: { used: 6, cap: 60, usedKnown: true, capKnown: true, exceeded: false, remaining: 54, resetAt: now + (3 * 24 + 2) * 60 * 60 * 1000 },
      },
    })
    const { calls } = await mountDom({
      seat: 'conversation.composer.dock',
      handler: (path, body) => path === '/describe' ? DESCRIBE : path === '/usage' ? detailed : path === '/manage' && body.action === 'state' ? EMPTY_STATE : {},
    })
    const pill = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota]')
      assert.ok(node)
      return node
    })
    assert.equal(pill.tagName, 'BUTTON')
    assert.equal(pill.getAttribute('type'), 'button')
    assert.equal(pill.querySelectorAll('button').length, 0, 'the trigger contains only the reading, never nested controls')
    assert.equal(pill.querySelectorAll('svg').length, 1)
    assert.equal(pill.querySelector('svg').getAttribute('aria-hidden'), 'true')
    assert.equal(pill.textContent, '5小时 20%·周 10%·月 20%')
    const full = 'Command Code 用量：5 小时窗口 20%，每周窗口 10%，月度额度 20%'
    assert.equal(pill.getAttribute('aria-label'), full)
    assert.equal(pill.getAttribute('title'), full)
    assert.equal(pill.getAttribute('aria-haspopup'), 'dialog')
    assert.equal(pill.getAttribute('aria-expanded'), 'false')
    assert.equal(document.querySelector('[data-ccg-composer-quota-details]'), null, 'the usage details stay closed at rest')
    assert.ok(calls.some((call) => call.path === '/usage'), 'opening a conversation triggers the shared fresh usage read')
    await user.click(pill)
    await waitFor(() => assert.equal(pill.getAttribute('aria-expanded'), 'true'))
    const dialog = await screen.findByRole('dialog', { name: '用量详情' })
    assert.equal(pill.getAttribute('title'), null, 'native tooltip is suppressed while details are open')
    assert.equal(pill.getAttribute('aria-controls'), dialog.id)
    assert.equal(dialog.getAttribute('popover'), 'auto')
    assert.equal(dialog.tabIndex, -1)
    assert.equal(dialog.querySelector('.ccg-dockQuotaDetailsTitle').textContent, '用量详情')
    assert.equal(dialog.querySelector('.ccg-dockQuotaDetailsPlan').textContent, 'GOAT')
    assert.deepEqual([...dialog.querySelectorAll('[data-ccg-composer-detail-window]')].map((row) => row.getAttribute('data-ccg-composer-detail-window')), ['fiveHour', 'weekly', 'monthly'])
    const percent = (key) => dialog.querySelector(`[data-ccg-composer-detail-percent="${key}"]`).textContent
    const amount = (key) => dialog.querySelector(`[data-ccg-composer-detail-amount="${key}"]`).textContent
    assert.deepEqual(['fiveHour', 'weekly', 'monthly'].map(percent), ['已用 20%', '已用 10%', '已用 20%'])
    assert.equal(amount('fiveHour'), '已用 12 积分 / 上限 60 积分')
    assert.equal(amount('weekly'), '已用 6 积分 / 上限 60 积分')
    assert.equal(amount('monthly'), '可用 56 积分 · 本期已用 14 积分 · 上限 70 积分')
    assert.equal(dialog.querySelector('[data-ccg-composer-detail-reset="fiveHour"]').textContent, '1h 30m 后重置')
    assert.equal(dialog.querySelector('[data-ccg-composer-detail-reset="weekly"]').textContent, '3d 2h 后重置')
    assert.equal(dialog.querySelector('[data-ccg-composer-detail-reset="monthly"]'), null, 'no reset countdown is invented for an absent month boundary')
    const bars = within(dialog).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => [bar.getAttribute('aria-label'), bar.getAttribute('aria-valuenow')]), [['5 小时窗口', '20'], ['每周窗口', '10'], ['月度额度', '20']])
    assert.match(bars[0].getAttribute('aria-valuetext'), /^已用 20% · 已用 12 积分 \/ 上限 60 积分 · 1h 30m 后重置$/)
    assert.equal(dialog.querySelector('.ccg-dockQuotaDetailsUpdated').getAttribute('data-ccg-composer-detail-updated'), 'fresh')
    assert.match(dialog.querySelector('.ccg-dockQuotaDetailsUpdated').textContent, /^数据时间 /)
    assert.deepEqual(within(dialog).getAllByRole('button').map((button) => button.textContent), ['刷新用量'], 'details offer refresh, never a style choice')
    assert.equal(dialog.querySelectorAll('[role="menu"],[role="menuitemradio"],[role="radio"],[role="radiogroup"],[data-ccg-composer-style-option],.ccg-composerPreviewSample').length, 0)
    assert.doesNotMatch(dialog.textContent, /显示样式|简洁文字|分段刻度|色点胶囊/)
    const usageCallsBefore = calls.filter((call) => call.path === '/usage').length
    await user.click(within(dialog).getByRole('button', { name: '刷新用量' }))
    await waitFor(() => assert.ok(calls.filter((call) => call.path === '/usage').length > usageCallsBefore))
    assert.equal(screen.getByRole('dialog', { name: '用量详情' }), dialog, 'refreshing keeps the details open and updates the shared report')
    await user.keyboard('{Escape}')
    await waitFor(() => assert.equal(document.querySelector('[data-ccg-composer-quota-details]'), null))
    assert.equal(pill.getAttribute('aria-expanded'), 'false')
    assert.equal(document.activeElement === pill, true, 'Escape returns focus to the mini trigger')
    await user.keyboard('{ArrowDown}')
    const reopened = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota-details]')
      assert.ok(node)
      return node
    })
    await waitFor(() => assert.equal(document.activeElement, reopened, 'ArrowDown opens details and moves focus to the dialog for keyboard reading'))
    assert.equal(reopened.getAttribute('role'), 'dialog')
    await user.click(document.body)
    await waitFor(() => assert.equal(document.querySelector('[data-ccg-composer-quota-details]'), null), { timeout: 1500 })
    assert.equal(pill.getAttribute('aria-expanded'), 'false', 'clicking outside dismisses details')
  })

  it('shows the current model multiplier and estimated remaining turns in mini usage details', async () => {
    const user = userEvent.setup({ document: win.document })
    const models = [{
      id: 'vendor/a', route: 'openai', name: 'Vendor A',
      quotaRate: { kind: 'paid', multiplier: 1.38, baseMultiplier: 1.38, monthlyValue: 70, isPeak: false },
    }]
    const selection = {
      next: { provider: 'commandcode-pool', model: 'vendor/a' },
      lastUsed: { provider: 'commandcode-goat-anthropic', model: 'vendor/other' },
    }
    const useProjection = (key) => {
      assert.equal(key, 'modelSelection')
      return selection
    }
    await mountDom({
      seat: 'conversation.composer.dock',
      extra: { useProjection },
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, models }
        return {}
      },
    })
    const pill = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota]')
      assert.ok(node)
      return node
    })
    await user.click(pill)
    const estimate = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-model-estimate]')
      assert.ok(node)
      return node
    })
    await waitFor(() => assert.equal(estimate.getAttribute('data-state'), 'known'))
    assert.equal(estimate.getAttribute('aria-label'), '当前模型预计可用次数')
    assert.equal(estimate.querySelector('[data-ccg-composer-model-rate]').textContent, '1.38×')
    assert.equal(estimate.querySelector('[data-ccg-composer-model-name]').textContent, 'Vendor A', 'the next model wins over lastUsed, matching DSH')
    assert.equal(estimate.querySelector('[data-ccg-composer-model-turns]').textContent, '约 29.0k 次')
    assert.equal(estimate.querySelector('[data-ccg-composer-model-hint]'), null, 'known estimates stay compact; the basis is available as a hover title')
    assert.match(estimate.getAttribute('title'), /按当前账号月度剩余额度估算.*1\.00× 满月约 50,000 次/)
  })

  it('keeps the mini model turn estimate unknown instead of inventing zero when monthly data is incomplete', async () => {
    const user = userEvent.setup({ document: win.document })
    const models = [{
      id: 'vendor/a', route: 'openai', name: 'Vendor A',
      quotaRate: { kind: 'paid', multiplier: 1.38, baseMultiplier: 1.38, monthlyValue: 70, isPeak: false },
    }]
    const useProjection = () => ({ lastUsed: { provider: 'commandcode-pool', model: 'vendor/a' } })
    const partial = usage({ monthly: { known: false, reason: 'credit-balance-unavailable', remaining: 56, cap: 70 } })
    await mountDom({
      seat: 'conversation.composer.dock',
      extra: { useProjection },
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return partial
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, models }
        return {}
      },
    })
    const pill = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota]')
      assert.ok(node)
      return node
    })
    await user.click(pill)
    const estimate = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-model-estimate]')
      assert.ok(node)
      return node
    })
    await waitFor(() => assert.equal(estimate.getAttribute('data-state'), 'unknown'))
    assert.equal(estimate.querySelector('[data-ccg-composer-model-rate]').textContent, '1.38×')
    assert.equal(estimate.querySelector('[data-ccg-composer-model-turns]').textContent, '—')
    assert.equal(estimate.querySelector('[data-ccg-composer-model-hint]').textContent, '数据不足，暂无法估算')
    assert.equal(estimate.getAttribute('title'), '月度剩余额度或上限不完整，暂无法估算。')
    assert.doesNotMatch(estimate.textContent, /约 .* 次/)
  })

  it('shows an em dash for an unknown weekly reading and stays independent from the sidebar card visibility preference', async () => {
    const user = userEvent.setup({ document: win.document })
    const base = usage()
    const partial = { ...base, credits: { ...base.credits, weekly: undefined } }
    const hiddenSidebar = { value: { showSidebarQuota: false }, user: { showSidebarQuota: false }, base: {}, revision: 1 }
    await mountDom({
      seat: 'conversation.composer.dock', scopeValue: hiddenSidebar,
      handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? partial : EMPTY_STATE,
    })
    const pill = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota]')
      assert.ok(node)
      return node
    })
    assert.equal(pill.textContent, '5小时 20%·周 —·月 20%')
    assert.match(pill.getAttribute('aria-label'), /每周窗口 —/)
    await user.click(pill)
    const dialog = await screen.findByRole('dialog', { name: '用量详情' })
    const weekly = dialog.querySelector('[data-ccg-composer-detail-window="weekly"]')
    assert.equal(weekly.getAttribute('data-known'), 'false')
    assert.equal(weekly.querySelector('[data-ccg-composer-detail-percent="weekly"]').textContent, '—')
    assert.equal(weekly.querySelector('[data-ccg-composer-detail-amount="weekly"]').textContent, '用量与上限暂缺')
    const weeklyBar = within(weekly).getByRole('progressbar')
    assert.equal(weeklyBar.getAttribute('aria-valuenow'), null)
    assert.equal(weeklyBar.getAttribute('aria-valuetext'), '比例未知')
    assert.equal(weekly.querySelector('.ccg-dockQuotaDetailFill').style.width, '0%', 'an unknown reading never renders as an invented empty quota')
    assert.equal(dialog.querySelector('[data-ccg-composer-detail-percent="fiveHour"]').textContent, '已用 20%')
    assert.equal(dialog.querySelector('[data-ccg-composer-detail-percent="monthly"]').textContent, '已用 20%')
    cleanup()
    const { calls } = await mountDom({
      seat: 'conversation.composer.dock',
      handler: (path) => path === '/describe' ? { ...DESCRIBE, hasKey: false, keySource: 'none' } : {},
    })
    await settleAct()
    assert.equal(Boolean(document.querySelector('[data-ccg-composer-quota]')), false, 'no mini reading without an API key')
    assert.equal(calls.some((call) => call.path === '/usage'), false)
  })

  it('shows a read-only estimated session cost beside the composer usage reading and never invents zero', async () => {
    const baseHandler = (report) => (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      if (path === '/session-usage') return report
      return {}
    }
    const mountCost = (report) => mountDom({
      seat: 'conversation.composer.dock', entryId: 'commandcode-composer-cost',
      extra: { sessionId: 'root' }, handler: baseHandler(report),
    })

    let mounted = await mountCost(sessionCostReport())
    let cost = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-cost]')
      assert.ok(node)
      return node
    })
    assert.equal(cost.getAttribute('data-ccg-composer-cost'), 'estimated')
    assert.equal(cost.querySelector('.ccg-dockQuotaValue').textContent, '≈ $0.0123')
    assert.match(cost.getAttribute('title'), /估算费用 ≈ \$0\.0123/)
    assert.match(cost.getAttribute('title'), /不是账单实收/)
    assert.match(cost.textContent, /估算费用 ≈ \$0\.0123/)
    const call = mounted.calls.find((entry) => entry.path === '/session-usage')
    assert.ok(call)
    assert.deepEqual(call.body, { sessionId: 'root' })
    cleanup()

    const partial = sessionCostReport({
      totals: { ...sessionCostReport().totals, samples: 5, unpricedSamples: 1, estimatedCostUsd: 0.006 },
      coverage: { complete: false }, gaps: [{ code: 'session-read-failed' }],
      pricing: {
        status: 'partial', complete: false, approximate: true, currency: 'USD',
        pricedSamples: 4, unpricedSamples: 1, evidenceAt: Date.UTC(2026, 11, 1, 12, 0, 0),
      },
    })
    mounted = await mountCost(partial)
    cost = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-cost]')
      assert.ok(node)
      return node
    })
    assert.equal(cost.getAttribute('data-ccg-composer-cost'), 'partial')
    assert.equal(cost.querySelector('.ccg-dockQuotaValue').textContent, '≈ $0.0060+')
    assert.match(cost.getAttribute('title'), /只统计能按目录定价的调用/)
    assert.match(cost.getAttribute('title'), /部分调用未定价/)
    cleanup()

    const unpriced = sessionCostReport({
      totals: { ...sessionCostReport().totals, samples: 4, unpricedSamples: 4, estimatedCostUsd: 0 },
      pricing: {
        status: 'unavailable', complete: false, approximate: true, currency: 'USD',
        pricedSamples: 0, unpricedSamples: 4, reason: 'some-usage-unpriced',
      },
    })
    mounted = await mountCost(unpriced)
    await waitFor(() => assert.ok(mounted.calls.some((entry) => entry.path === '/session-usage')))
    await settleAct()
    assert.equal(document.querySelector('[data-ccg-composer-cost]'), null, 'unpriced usage is absent, never $0')
    assert.doesNotMatch(document.body.textContent, /≈ \$0\.0000/)
    cleanup()

    mounted = await mountCost(sessionCostReport({
      totals: { ...sessionCostReport().totals, samples: 1, unpricedSamples: 0, estimatedCostUsd: 0 },
      pricing: {
        status: 'estimated', complete: true, approximate: true, currency: 'USD',
        pricedSamples: 1, unpricedSamples: 0,
      },
    }))
    await waitFor(() => assert.ok(mounted.calls.some((entry) => entry.path === '/session-usage')))
    await settleAct()
    assert.equal(document.querySelector('[data-ccg-composer-cost]'), null, 'zero subtotal is not rendered as a cost figure')
  })

  it('shows the estimated cost for the completed turn footer and only that turn', async () => {
    const handler = (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      if (path === '/session-usage') return sessionCostReport()
      return {}
    }
    const mountTurn = (turn, reportHandler = handler) => mountDom({
      seat: 'conversation.chat.turnTail',
      extra: { sessionId: 'root', turn: { turn }, seq: 20, openFile: () => {} },
      handler: reportHandler,
    })

    let mounted = await mountTurn(2)
    let cost = await waitFor(() => {
      const node = document.querySelector('[data-ccg-turn-cost]')
      assert.ok(node)
      return node
    })
    assert.equal(cost.getAttribute('data-ccg-turn-cost'), 'estimated')
    assert.equal(cost.querySelector('.ccg-dockQuotaValue').textContent, '≈ $0.0450')
    assert.match(cost.getAttribute('title'), /估算费用 ≈ \$0\.0450/)
    assert.match(cost.getAttribute('title'), /不是账单实收/)
    assert.ok(mounted.calls.some((entry) => entry.path === '/session-usage' && entry.body.sessionId === 'root'))
    cleanup()

    mounted = await mountTurn(7)
    await waitFor(() => assert.ok(mounted.calls.some((entry) => entry.path === '/session-usage')))
    await settleAct()
    assert.equal(document.querySelector('[data-ccg-turn-cost]'), null, 'a turn without a cost row stays absent')
    cleanup()

    const partialHandler = (path, body) => {
      if (path === '/session-usage') {
        return sessionCostReport({
          byTurn: [{ branchId: 'root', role: 'main', turn: 2, totalTokens: 2000, samples: 2, unpricedSamples: 1, estimatedCostUsd: 0.03 }],
        })
      }
      return handler(path, body)
    }
    await mountTurn(2, partialHandler)
    cost = await waitFor(() => {
      const node = document.querySelector('[data-ccg-turn-cost]')
      assert.ok(node)
      return node
    })
    assert.equal(cost.getAttribute('data-ccg-turn-cost'), 'partial')
    assert.equal(cost.querySelector('.ccg-dockQuotaValue').textContent, '≈ $0.0300+')
    assert.match(cost.getAttribute('title'), /部分调用未定价/)
  })

  it('toggles only the composer mini usage from Personalization, persists the preference, and skips its requests when hidden', async () => {
    const user = userEvent.setup({ document: win.document })
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    installFetch((path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      return {}
    })
    exports.apply(context.ctx)
    await settle()
    const main = context.registrations.find((entry) => entry.slot === 'main')
    const footer = context.registrations.find((entry) => entry.slot === 'sidebar.footer.action')
    const dock = context.registrations.find((entry) => entry.slot === 'conversation.composer.dock')
    render(React.createElement(React.Fragment, null,
      React.createElement(main.component, main.face),
      React.createElement(footer.component, { ...footer.face, wide: true }),
      React.createElement(dock.component, dock.face)))
    await settleAct()
    await screen.findByText('ada')
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-composer-quota]')))
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-sidebar-quota="full"]')))

    await user.click(pageTab('个性化'))
    await screen.findByRole('heading', { name: '底栏 mini 用量' })
    let control = screen.getByRole('switch', { name: '显示底栏 mini 用量' })
    assert.equal(control.getAttribute('aria-checked'), 'true')
    assert.equal(control.classList.contains('ccg-squareSwitch'), true, 'the composer visibility switch shares the rectangular control')
    assert.equal(control.getAttribute('aria-describedby'), null)
    assert.equal(control.getAttribute('title'), '仅控制底栏显示，不影响额度与同步。')
    await user.click(control)
    await waitFor(() => assert.equal(context.scopeValue.value.showComposerQuota, false))
    assert.equal(context.scopeValue.user.showComposerQuota, false)
    assert.equal(main.face.store.getSnapshot().fields.showComposerQuota, false)
    await waitFor(() => assert.equal(Boolean(document.querySelector('[data-ccg-composer-quota]')), false))
    assert.ok(document.querySelector('[data-ccg-sidebar-quota="full"]'), 'the sidebar quota card keeps its own visibility')
    control = screen.getByRole('switch', { name: '显示底栏 mini 用量' })
    assert.equal(control.getAttribute('aria-checked'), 'false')
    await user.click(control)
    await waitFor(() => assert.equal(context.scopeValue.value.showComposerQuota, true))
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-composer-quota]')))
    assert.ok(document.querySelector('[data-ccg-sidebar-quota="full"]'))
    assert.equal(screen.getByRole('switch', { name: '显示底栏 mini 用量' }).getAttribute('aria-checked'), 'true')
    let styleGroup = screen.getByRole('radiogroup', { name: '显示样式' })
    let styleOptions = within(styleGroup).getAllByRole('radio')
    assert.deepEqual(styleOptions.map((option) => option.getAttribute('data-ccg-composer-style-option')), ['inline', 'meters', 'pills'])
    assert.deepEqual(styleOptions.map((option) => option.getAttribute('aria-checked')), ['true', 'false', 'false'])
    assert.deepEqual(styleOptions.map((option) => option.getAttribute('tabindex')), ['0', '-1', '-1'])
    assert.match(styleOptions[0].textContent, /简洁文字[\s\S]*正在使用/)
    assert.match(styleOptions[1].textContent, /分段刻度/)
    assert.match(styleOptions[2].textContent, /色点胶囊/)
    assert.equal(styleOptions[0].querySelector('.ccg-dockQuotaText').textContent, '5小时 62%·周 34%·月 51%', 'settings shows the real inline rendering with illustrative values')
    assert.equal(styleOptions[1].querySelectorAll('.ccg-dockQuotaMeterItem').length, 3)
    assert.equal(styleOptions[2].querySelectorAll('.ccg-dockQuotaChip').length, 3)
    await user.click(styleOptions[1])
    await waitFor(() => assert.equal(context.scopeValue.value.composerQuotaStyle, 'meters'))
    let pill = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota]')
      assert.ok(node?.querySelectorAll('.ccg-dockQuotaMeterItem').length === 3)
      return node
    })
    assert.equal(pill.getAttribute('data-ccg-composer-quota-style'), 'meters')
    assert.equal(pill.querySelectorAll('.ccg-dockQuotaMeterTrack').length, 3)
    assert.equal(pill.querySelector('.ccg-dockQuotaMeterFill--five').style.width, '20%')
    assert.match(pill.textContent, /5小时.*20%.*周.*10%.*月.*20%/)
    assert.equal(within(styleGroup).getAllByRole('radio')[1].getAttribute('aria-checked'), 'true', 'the settings preview selection follows the persisted style')
    await user.click(pill)
    let dialog = await screen.findByRole('dialog', { name: '用量详情' })
    assert.equal(dialog.getAttribute('data-ccg-composer-quota-details'), 'true')
    assert.equal(dialog.querySelectorAll('[role="radio"],[role="menuitemradio"],[data-ccg-composer-style-option]').length, 0, 'opening the real dock details does not turn style into a dock choice')
    assert.equal(dialog.querySelector('[data-ccg-composer-detail-amount="fiveHour"]').textContent, '已用 12 积分 / 上限 60 积分')
    assert.equal(context.scopeValue.value.composerQuotaStyle, 'meters', 'viewing details writes no style preference')
    assert.equal(within(styleGroup).getAllByRole('radio')[1].getAttribute('aria-checked'), 'true')
    await user.keyboard('{Escape}')
    await waitFor(() => assert.equal(document.querySelector('[data-ccg-composer-quota-details]'), null))
    await user.click(within(styleGroup).getByRole('radio', { name: '色点胶囊' }))
    await waitFor(() => assert.equal(context.scopeValue.value.composerQuotaStyle, 'pills'))
    pill = await waitFor(() => {
      const node = document.querySelector('[data-ccg-composer-quota]')
      assert.ok(node?.querySelectorAll('.ccg-dockQuotaChip').length === 3)
      return node
    })
    assert.equal(pill.getAttribute('data-ccg-composer-quota-style'), 'pills')
    assert.equal(pill.querySelectorAll('.ccg-dockQuotaChipDot').length, 3)
    assert.match(pill.getAttribute('aria-label'), /^Command Code 用量：5 小时窗口 20%，每周窗口 10%，月度额度 20%$/)
    await waitFor(() => assert.equal(within(document.querySelector('[data-ccg-composer-style-chooser]')).getAllByRole('radio')[2].getAttribute('aria-checked'), 'true'))
    await user.click(within(document.querySelector('[data-ccg-composer-style-chooser]')).getByRole('radio', { name: '简洁文字' }))
    await waitFor(() => assert.equal(context.scopeValue.value.composerQuotaStyle, 'inline'))
    assert.equal(document.querySelector('[data-ccg-composer-quota]').getAttribute('data-ccg-composer-quota-style'), 'inline')

    cleanup()
    for (const effect of [...context.effects].reverse()) { try { effect.dispose?.() } catch { /* disposed */ } }
    const hidden = { value: { showComposerQuota: false }, user: { showComposerQuota: false }, base: {}, revision: 1 }
    const { calls } = await mountDom({
      seat: 'conversation.composer.dock', scopeValue: hidden,
      handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : EMPTY_STATE,
    })
    await settleAct()
    assert.equal(Boolean(document.querySelector('[data-ccg-composer-quota]')), false, 'persisted off hides the reading on reload')
    assert.equal(calls.some((call) => call.path === '/usage'), false, 'a hidden pill initiates no usage reads')
  })

  it('reverts refused composer-visibility and mini-style writes and explains each failure with an alert', async () => {
    const user = userEvent.setup({ document: win.document })
    const { store } = await mountDom({ acceptWrites: false })
    await screen.findByText('ada')
    await user.click(pageTab('个性化'))
    const control = screen.getByRole('switch', { name: '显示底栏 mini 用量' })
    assert.equal(control.getAttribute('aria-checked'), 'true')
    await user.click(control)
    const alert = await screen.findByRole('alert')
    assert.equal(alert.textContent, '未能保存底栏 mini 用量显示设置，已恢复为之前的状态。')
    assert.equal(control.getAttribute('aria-checked'), 'true')
    assert.equal(store.getSnapshot().fields.showComposerQuota, true)
    const styleGroup = screen.getByRole('radiogroup', { name: '显示样式' })
    await user.click(within(styleGroup).getByRole('radio', { name: '分段刻度' }))
    const styleAlert = await screen.findByText('未能保存底栏 mini 样式，已恢复为之前的状态。')
    assert.equal(styleAlert.getAttribute('role'), 'alert')
    assert.equal(within(styleGroup).getAllByRole('radio')[0].getAttribute('aria-checked'), 'true')
    assert.equal(store.getSnapshot().fields.composerQuotaStyle, 'inline')
  })

  it('renders catalog-estimated ≈ cost for task usage and per-model detail instead of claiming no prices exist', async () => {
    const user = userEvent.setup({ document: win.document })
    const report = {
      totals: { inputTokens: 1000, outputTokens: 450, cacheReadTokens: 44000, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens: 45450, branches: 0, sessions: 1, samples: 1, estimatedCostUsd: 0.1234 },
      periods: { '7': { inputTokens: 1000, outputTokens: 450, cacheReadTokens: 44000, cacheWriteTokens: 0, totalTokens: 45450, estimatedCostUsd: 0.1234 } },
      byModel: [{ provider: 'commandcode-goat-autosync', model: 'deepseek-v4', samples: 1, unpricedSamples: 0, totalTokens: 45450, estimatedCostUsd: 0.1234, share: 1 }],
      branches: [], gaps: [], coverage: { complete: true }, pricing: { status: 'estimated', complete: true, approximate: true, currency: 'USD' },
    }
    await mountDom({ seat: 'main', extra: { sessionId: 'root' }, handler: (path) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/session-usage') return report
      return {}
    } })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab(/用量与提醒/))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-session-usage]')
      assert.ok(node)
      return node
    })
    assert.match(section.textContent, /≈ \$0\.1234/)
    assert.equal(section.textContent.includes('未估算（缺少逐 Token 定价）'), false)
    await user.click(within(section).getByText('明细与时间范围'))
    assert.match(section.textContent, /commandcode-goat-autosync\/deepseek-v4 · 45\.[45]k · ≈ \$0\.1234/)
    assert.match(section.textContent, /≈ 费用按官方目录 Token 单价估算/)
  })
})

describe('real React DOM: API key card', () => {
  it('validates, reveals, saves write-only and clears a stored key without echoing it', async () => {
    const user = userEvent.setup({ document: win.document })
    let hasKey = false
    let source = 'none'
    let stored = false
    let masked
    const status = () => ({
      ...DESCRIBE, hasKey, keySource: source, keyWritable: true, keyCanClear: stored,
      ...(masked === undefined ? {} : { keyMasked: masked }),
    })
    const { calls } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return status()
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'api-key' && body.op === 'save') {
          stored = true
          hasKey = true
          source = 'credentials'
          masked = '••••6789'
          return { configured: true, source: 'credentials', envName: 'COMMANDCODE_API_KEY', writable: true, canClear: true, masked }
        }
        if (path === '/manage' && body.action === 'api-key' && body.op === 'clear') {
          stored = false
          hasKey = false
          source = 'none'
          masked = undefined
          return { configured: false, source: 'none', envName: 'COMMANDCODE_API_KEY', writable: true, canClear: false }
        }
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    const card = document.querySelector('[data-ccg-api-key]')
    assert.ok(card, 'the API key card is rendered on the plugin Settings tab')
    assert.match(card.textContent, /密钥未配置/)
    const input = within(card).getByLabelText('API 密钥')
    assert.equal(input.type, 'password')
    assert.equal(input.value, '')
    assert.equal(input.getAttribute('autocomplete'), 'new-password')
    assert.equal(input.disabled, false)
    assert.equal(within(card).queryByRole('button', { name: '清除已保存密钥' }), null)
    const save = within(card).getByRole('button', { name: '保存密钥' })
    assert.equal(save.disabled, true, 'an empty draft is not savable')

    // Invalid input is rejected in the card before a request is made.
    await user.type(input, 'sk has spaces')
    await user.click(save)
    assert.equal(within(card).getByRole('alert').textContent, 'API 密钥只能包含不含空格的可见 ASCII 字符，最长 16384 个字符。')
    assert.equal(input.getAttribute('aria-invalid'), 'true')
    assert.equal(calls.some((call) => call.path === '/manage' && call.body.action === 'api-key'), false)
    await user.clear(input)
    await waitFor(() => assert.equal(within(card).queryByRole('alert'), null, 'editing dismisses the old validation error'))

    const SECRET = 'sk-dom-secret-6789'
    await user.type(input, SECRET)
    assert.equal(input.type, 'password')
    await user.click(within(card).getByRole('button', { name: '显示密钥' }))
    assert.equal(input.type, 'text')
    assert.equal(within(card).getByRole('button', { name: '隐藏密钥' }).getAttribute('aria-pressed'), 'true')
    await user.click(within(card).getByRole('button', { name: '保存密钥' }))
    await waitFor(() => assert.match(card.textContent, /API 密钥已保存，后续请求会立即使用新密钥。/))
    await waitFor(() => assert.equal(within(card).queryByLabelText('API 密钥'), null, 'the form collapses after a confirmed save'))
    await waitFor(() => assert.match(card.textContent, /密钥已配置/))
    assert.match(card.textContent, /••••6789/)
    assert.equal(document.body.textContent.includes(SECRET), false, 'the saved secret is never rendered back')
    await user.click(within(card).getByRole('button', { name: '更换密钥' }))
    const reopened = within(card).getByLabelText('API 密钥')
    assert.equal(reopened.value, '', 'reopening never reads the saved secret back into the field')
    assert.equal(reopened.type, 'password')
    const saveCall = calls.find((call) => call.path === '/manage' && call.body.action === 'api-key' && call.body.op === 'save')
    assert.equal(saveCall.body.apiKey, SECRET)

    await user.click(within(card).getByRole('button', { name: '取消' }))
    assert.equal(within(card).queryByLabelText('API 密钥'), null)
    const clear = await within(card).findByRole('button', { name: '清除已保存密钥' })
    await user.click(clear)
    await waitFor(() => assert.match(card.textContent, /已清除保存的 API 密钥。/))
    await waitFor(() => assert.match(card.textContent, /密钥未配置/))
    assert.equal(calls.filter((call) => call.path === '/manage' && call.body.action === 'api-key' && call.body.op === 'clear').length, 1)
    assert.equal(within(card).queryByRole('button', { name: '清除已保存密钥' }), null)
    assert.equal(document.body.textContent.includes(SECRET), false)
  })

  it('offers a write-only override of an environment key and hides editing for a read-only store', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom()
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    let card = document.querySelector('[data-ccg-api-key]')
    assert.match(card.textContent, /密钥已配置（环境变量）/)
    assert.doesNotMatch(card.textContent, /当前使用环境变量 COMMANDCODE_API_KEY 提供密钥/)
    assert.equal(within(card).queryByLabelText('API 密钥'), null, 'a configured key starts compact')
    await user.click(within(card).getByRole('button', { name: '更换密钥' }))
    const input = within(card).getByLabelText('API 密钥')
    assert.equal(input.placeholder, '输入新密钥可覆盖环境变量值')
    assert.equal(within(card).queryByRole('button', { name: '清除已保存密钥' }), null, 'there is no stored copy to clear')
    for (const effect of [...contexts.at(-1).effects].reverse()) { try { effect.dispose?.() } catch { /* ignore */ } }
    cleanup()

    await mountDom({ handler: (path) => path === '/describe' ? { ...DESCRIBE, keyWritable: false, keyCanClear: false } : path === '/usage' ? usage() : EMPTY_STATE })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    card = document.querySelector('[data-ccg-api-key]')
    assert.match(card.textContent, /当前 DSH 凭据存储不可写，无法在此保存或清除密钥。/)
    assert.equal(within(card).queryByLabelText('API 密钥'), null)
    assert.equal(within(card).queryByRole('button', { name: '保存密钥' }), null)
    assert.equal(within(card).getByRole('button', { name: '更换密钥' }).disabled, true)
  })

  it('starts browser authorization, exposes the official URL, polls sanitized status, reports success and keeps manual entry available', async () => {
    const user = userEvent.setup({ document: win.document })
    let attempts = 0
    let polls = 0
    let active = null
    const { calls } = await mountDom({ handler: (path, body) => {
      if (path === '/describe') return { ...DESCRIBE, hasKey: false, keySource: 'none', keyCanClear: false }
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'browser-auth' && body.op === 'start') {
        attempts += 1
        active = { attemptId: `attempt-${attempts}`, authorizeUrl: `https://commandcode.ai/studio/auth/cli?callback=http%3A%2F%2F127.0.0.1%3A45001%2Fcallback&state=state-${attempts}&mode=redirect`, expiresAt: Date.now() + 900000, status: 'waiting' }
        return active
      }
      if (path === '/manage' && body.action === 'browser-auth' && body.op === 'current') return active === null ? { status: 'unknown' } : { ...active }
      if (path === '/manage' && body.action === 'browser-auth' && body.op === 'status') {
        if (body.attemptId === 'attempt-1') {
          polls += 1
          if (polls < 2) return { attemptId: 'attempt-1', status: 'waiting', expiresAt: active.expiresAt }
          if (polls === 2) return { attemptId: 'attempt-1', status: 'completing', expiresAt: active.expiresAt }
          return { status: 'succeeded', key: { configured: true, source: 'credentials', envName: 'COMMANDCODE_API_KEY', verifiedAt: 123, verifiedAccount: 'ada', verifiedPlan: 'GOAT' } }
        }
        return { status: 'failed', code: 'api-key-rejected' }
      }
      if (path === '/manage' && body.action === 'browser-auth' && body.op === 'cancel') return { status: 'cancelled', cancelled: true }
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      return {}
    } })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    const card = document.querySelector('[data-ccg-api-key]')
    assert.ok(within(card).getByLabelText('API 密钥'), 'manual entry remains available beside browser sign-in')
    await user.click(within(card).getByRole('button', { name: '使用浏览器授权' }))
    const link = await within(card).findByRole('link', { name: '打开 Command Code 授权页面' })
    assert.match(link.getAttribute('href'), /^https:\/\/commandcode\.ai\/studio\/auth\/cli\?callback=http%3A%2F%2F127\.0\.0\.1%3A45001/)
    assert.equal(link.getAttribute('target'), '_blank')
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer')
    assert.match(card.textContent, /本机一次性回调已就绪/)
    await waitFor(() => assert.match(card.textContent, /浏览器授权完成，已登录 ada/), { timeout: 3500 })
    assert.ok(calls.some((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'status' && call.body.attemptId === 'attempt-1'))
    assert.equal(document.body.textContent.includes('state-1'), false, 'the state token is not rendered')
    // A rejected authorization is localized and does not remove the manual form.
    await user.click(within(card).getByRole('button', { name: '使用浏览器授权' }))
    await waitFor(() => assert.match(card.textContent, /Command Code 拒绝了授权得到的 API Key/), { timeout: 1500 })
    assert.ok(within(card).getByLabelText('API 密钥'))
  })

  it('keeps a pending browser authorization alive across settings unmount and resumes the same link on return', async () => {
    const user = userEvent.setup({ document: win.document })
    const pending = {
      attemptId: 'attempt-persistent', status: 'waiting',
      authorizeUrl: 'https://commandcode.ai/studio/auth/cli?callback=http%3A%2F%2F127.0.0.1%3A45001%2Fcallback&state=opaque&mode=redirect',
      expiresAt: Date.now() + 900000,
    }
    let active = null
    const handler = (path, body) => {
      if (path === '/describe') return { ...DESCRIBE, hasKey: false, keySource: 'none', keyCanClear: false }
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'browser-auth') {
        if (body.op === 'current') return active === null ? { status: 'unknown' } : { ...active }
        if (body.op === 'start') { active = pending; return { ...pending } }
        if (body.op === 'cancel') return { status: 'cancelled', cancelled: body.attemptId === pending.attemptId }
        if (body.op === 'status') return { attemptId: pending.attemptId, status: 'waiting', expiresAt: pending.expiresAt }
      }
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      return {}
    }
    const first = await mountDom({ handler })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    let card = document.querySelector('[data-ccg-api-key]')
    await user.click(within(card).getByRole('button', { name: '使用浏览器授权' }))
    let link = await within(card).findByRole('link', { name: '打开 Command Code 授权页面' })
    assert.match(link.getAttribute('href'), /127\.0\.0\.1%3A45001/)
    assert.equal(first.calls.filter((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'cancel').length, 0)
    first.view.unmount()
    await settleAct()
    assert.equal(first.calls.filter((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'cancel').length, 0, 'leaving settings never cancels the host listener')

    const second = await mountDom({ handler })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    card = document.querySelector('[data-ccg-api-key]')
    link = await within(card).findByRole('link', { name: '打开 Command Code 授权页面' })
    assert.equal(link.getAttribute('href'), pending.authorizeUrl, 'returning to settings resumes the exact pending attempt')
    assert.match(card.textContent, /离开此页面不会中断授权/)
    assert.equal(second.calls.filter((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'start').length, 0, 'resuming does not create a second listener or API key request')
    assert.ok(second.calls.some((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'current'))
    await waitFor(() => assert.ok(second.calls.some((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'status')))
    await new Promise((resolve) => setTimeout(resolve, 900))
    link = within(card).getByRole('link', { name: '打开 Command Code 授权页面' })
    assert.equal(link.getAttribute('href'), pending.authorizeUrl, 'a waiting status poll without a URL never clears the browser authorization button')
    await user.click(within(card).getByRole('button', { name: '取消登录' }))
    await waitFor(() => assert.equal(second.calls.filter((call) => call.path === '/manage' && call.body.action === 'browser-auth' && call.body.op === 'cancel' && call.body.attemptId === pending.attemptId).length, 1))
    await within(card).findByRole('button', { name: '使用浏览器授权' })
  })
})

describe('real React DOM: usage and quota contract', () => {
  async function openUsage(handler) {
    const user = userEvent.setup({ document: win.document })
    await mountDom({ handler })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('ada')
    return user
  }

  it('renders the monthly ledger from report.monthly, known zero balances, progress semantics and fetched time', async () => {
    await openUsage((path, body) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : EMPTY_STATE)
    const monthlyBar = screen.getByRole('progressbar', { name: '月度额度' })
    assert.equal(monthlyBar.getAttribute('aria-valuenow'), '20')
    assert.match(monthlyBar.getAttribute('aria-valuetext'), /已用 20%/)
    assert.equal(screen.getByText('已用 20%').textContent, '已用 20%')
    assert.match(screen.getByText(/可用 56 积分/).textContent, /可用 56 积分 · 本期已用 14 积分 · 上限 70 积分 · ≈ \$8–\$80/)
    assert.equal(screen.getByText('购买余额').parentElement.textContent, '购买余额0 积分')
    assert.equal(screen.getByText('赠送余额').parentElement.textContent, '赠送余额0 积分')
    assert.equal(screen.getByText('套餐 GOAT').getAttribute('data-tone'), 'info')
    const dataTime = screen.getByText(/^数据时间 /)
    const usageCard = document.querySelector('[data-ccg-usage]')
    const usageHead = usageCard.querySelector('.ccg-cardHeadStack')
    const usageTitleLine = usageHead.querySelector('.ccg-cardHeadMain')
    const usageMetaRow = usageHead.querySelector('.ccg-cardMetaRow')
    assert.ok(usageTitleLine, 'the usage header keeps the title and refresh action on the primary row')
    assert.ok(usageMetaRow, 'the fetched timestamp gets its own metadata row instead of sharing the title line')
    assert.equal(usageTitleLine.contains(dataTime), false)
    assert.equal(usageMetaRow.contains(dataTime), true)
    assert.equal(screen.queryByText(/^更新于 /), null, 'the account page does not repeat a second timestamp footer')
    assert.match(dataTime.textContent, /^数据时间 /)
    assert.equal(screen.queryByText('数据可能已过期') === null, true)
    assert.equal(screen.queryByText('账户档位未确认') === null, true)
    for (const name of ['5 小时窗口', '每周窗口']) assert.ok(screen.getByRole('progressbar', { name }))
    assert.match(screen.getByRole('progressbar', { name: '5 小时窗口' }).getAttribute('aria-valuetext'), /^20% · 已用 12 积分/)
  })

  it('shows an exhausted monthly pool and still renders known zero balances', async () => {
    const exhausted = usage({
      monthly: { known: true, tier: 'goat', variant: 'GOAT', cap: 70, remaining: 0, used: 70, usedPercent: 100, usedSource: 'live', capSource: 'plan' },
      credits: { monthlyCredits: 0, purchasedCredits: 0, freeCredits: 0, balanceKnown: true, monthlyCreditsKnown: true, fiveHour: { used: 0, cap: 14, usedKnown: true, capKnown: true, exceeded: false }, weekly: { used: 70, cap: 35, usedKnown: true, capKnown: true, exceeded: true } },
    })
    await openUsage((path) => path === '/describe' ? DESCRIBE : path === '/usage' ? exhausted : EMPTY_STATE)
    assert.equal(screen.getByRole('progressbar', { name: '月度额度' }).getAttribute('aria-valuenow'), '100')
    assert.ok(document.querySelector('.ccg-barFull'))
    assert.equal(screen.getByText('已用 100%').textContent, '已用 100%')
    const exhaustedTags = screen.getAllByText('已用尽')
    assert.ok(exhaustedTags.length >= 1)
    for (const tag of exhaustedTags) assert.equal(tag.getAttribute('data-tone'), 'danger')
    assert.match(screen.getByText('本月套餐内的月度额度已用尽。').textContent, /已用尽/)
    assert.equal(screen.getByText('购买余额').parentElement.textContent, '购买余额0 积分')
    assert.equal(screen.getByText('赠送余额').parentElement.textContent, '赠送余额0 积分')
  })

  it('leaves unconfirmed account plans untagged, explains ambiguous Max, and surfaces warnings and stale data', async () => {
    const report = usage({
      fetchedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      plan: { name: 'GOAT', source: 'credits', activePlanKnown: false, tierKnown: true },
      subscription: { plan: '', title: '', source: 'organization', activePlanKnown: false, tierKnown: false, organizationSubscriptionUnavailable: true },
      monthly: { known: false, tier: undefined, remaining: 100, suspect: true, reason: 'balance-exceeds-plan-cap' },
      warnings: ['organization-subscription-unavailable', 'personal-subscription-unavailable'],
      dollar: undefined,
      raw: undefined,
    })
    await openUsage((path) => path === '/describe' ? DESCRIBE : path === '/usage' ? report : EMPTY_STATE)
    assert.equal(screen.queryByText('套餐 GOAT') === null, true, 'unconfirmed plan is not tagged')
    assert.equal(screen.queryByText('GOAT（组织）') === null, true, 'stale describe subscription is not tagged')
    assert.ok(screen.getAllByText('账户档位未确认').length >= 1)
    assert.equal(screen.queryByRole('progressbar', { name: '月度额度' }) === null, true)
    assert.match(screen.getByText(/账户余额高于套餐上限/).textContent, /暂不显示月度额度使用比例/)
    assert.equal(screen.getByText('数据可能已过期').getAttribute('data-tone'), 'warning')
    assert.match(screen.getByText(/组织订阅暂不可读/).textContent, /不会套用配置档位估算额度/)
    assert.match(screen.getByText(/个人订阅暂不可读/).textContent, /个人订阅/)
  })

  it('renders missing plan, ambiguous Max and unavailable balance text without percentages', async () => {
    for (const [reason, expected] of [
      ['ambiguous-max-variant', /无法确认 10× 或 20× 档位/],
      ['credit-balance-unavailable', /月度余额缺失或无法读取/],
      ['unknown-plan', /无法确认账户套餐档位/],
    ]) {
      const report = usage({
        plan: undefined,
        subscription: { plan: '', title: '', source: 'organization', activePlanKnown: false, tierKnown: false, organizationSubscriptionUnavailable: true },
        monthly: { known: false, reason },
        warnings: ['organization-subscription-unavailable'],
      })
      const mounted = await mountDom({ handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? report : EMPTY_STATE })
      const user = userEvent.setup({ document: win.document })
      await user.click(pageTab(/用量与提醒/))
      await screen.findByText('ada')
      assert.equal(screen.queryByText('套餐 GOAT') === null, true)
      assert.equal(screen.queryByRole('progressbar', { name: '月度额度' }) === null, true)
      assert.match(screen.getByText(expected).textContent, expected)
      mounted.view.unmount()
      for (const effect of [...mounted.context.effects].reverse()) { try { effect.dispose?.() } catch {} }
      cleanup()
    }
  })

  it('shows the 10-credit monthly pool for a confirmed Go subscription', async () => {
    // Go's live plan shape: 3 credits per 5 hours, 6 per week, 10 per month.
    const goRemaining = 9.971004452
    const goUsed = 0.028995548
    const goReport = usage({
      plan: { name: 'Go', status: 'active', source: 'personal', planId: 'individual-go-v1', activePlanKnown: true, tierKnown: true },
      subscription: { plan: 'go', title: 'Go', source: 'personal', planId: 'individual-go-v1', activePlanKnown: true, tierKnown: true },
      monthly: {
        known: true, tier: 'go', variant: 'Go', cap: 10, remaining: goRemaining, used: goUsed,
        usedPercent: goUsed * 10, usedSource: 'live', capSource: 'plan',
      },
      credits: {
        monthlyCredits: goRemaining, purchasedCredits: 0, freeCredits: 0, balanceKnown: true, monthlyCreditsKnown: true,
        fiveHour: { used: 0.0206984093, cap: 3, usedKnown: true, capKnown: true, exceeded: false, remaining: 2.9793015907 },
        weekly: { used: goUsed, cap: 6, usedKnown: true, capKnown: true, exceeded: false, remaining: 5.971004452 },
      },
    })
    await openUsage((path) => path === '/describe' ? DESCRIBE : path === '/usage' ? goReport : EMPTY_STATE)
    const monthlyBar = screen.getByRole('progressbar', { name: '月度额度' })
    assert.match(monthlyBar.getAttribute('aria-valuetext') ?? '', /0\.29%/)
    assert.equal(screen.queryByText(/无法确认账户套餐档位/), null)
    assert.equal(screen.queryByText(/月度额度数据不完整/), null)
    cleanup()
  })

  it('shows partial rolling windows as unknown percentages with only their known figures', async () => {
    const partial = usage({
      credits: {
        monthlyCredits: 30, purchasedCredits: 2, balanceKnown: false, monthlyCreditsKnown: true,
        fiveHour: { used: 12, usedKnown: true, capKnown: false, exceeded: false },
        weekly: { cap: 60, usedKnown: false, capKnown: true, exceeded: false },
      },
    })
    await openUsage((path) => path === '/describe' ? DESCRIBE : path === '/usage' ? partial : EMPTY_STATE)
    assert.equal(screen.queryByRole('progressbar', { name: '5 小时窗口' }) === null, true)
    assert.equal(screen.queryByRole('progressbar', { name: '每周窗口' }) === null, true)
    assert.equal(screen.getAllByText('比例未知').length >= 2, true)
    assert.ok(screen.getByText('已用 12 积分 · 上限未知'))
    assert.ok(screen.getByText('已用未知 · 上限 60 积分'))
    assert.ok(screen.getByRole('progressbar', { name: '月度额度' }))
    assert.equal(screen.getByText('购买余额').parentElement.textContent, '购买余额2 积分')
    assert.equal(screen.queryByText('赠送余额') === null, true, 'missing balance is not turned into zero')
  })

  it('keeps the legacy pre-monthly host shape working through the compatibility fallback', async () => {
    const legacy = usage({
      monthly: undefined, fetchedAt: undefined, warnings: undefined,
      plan: { name: 'GOAT', status: 'active' },
      subscription: { plan: 'goat', title: 'GOAT', source: 'organization' },
      credits: { monthlyCredits: 69.985238253, purchasedCredits: 0, freeCredits: 0, monthlyCreditsKnown: true, fiveHour: { used: 12, cap: 60 }, weekly: { used: 6, cap: 60 } },
      usage: { totalCount: 40, failedCount: 0, totalCost: 1.25, totalTokensIn: 1000, totalTokensOut: 20, totalMonthlyCredits: 0.014761747, monthlyCreditsUsedKnown: true },
    })
    await openUsage((path) => path === '/describe' ? DESCRIBE : path === '/usage' ? legacy : EMPTY_STATE)
    assert.equal(screen.getByRole('progressbar', { name: '月度额度' }).getAttribute('aria-valuenow'), '0')
    assert.ok(screen.getByText('已用 0.02%'))
    assert.match(screen.getByText(/可用 69\.99 积分/).textContent, /可用 69\.99 积分 · 本期已用 0\.01 积分 · ≈ \$10\.00–\$99\.98/)
    assert.equal(screen.queryByText(/^数据时间 /) === null, true)
  })

  it('shows only the known token half as a component, never as the period total', async () => {
    for (const scenario of [
      { totals: { totalCount: 3, totalTokensIn: 0 }, text: '已知 Token 分项输入 0' },
      { totals: { totalCount: 3, totalTokensOut: 7 }, text: '已知 Token 分项输出 7' },
    ]) {
      const mounted = await mountDom({ handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage({ usage: scenario.totals }) : EMPTY_STATE })
      const user = userEvent.setup({ document: win.document })
      await user.click(pageTab(/用量与提醒/))
      await screen.findByText('ada')
      assert.equal(screen.queryByText('本期 Token') === null, true, 'a lone half is not the period total')
      assert.equal(screen.getByText('已知 Token 分项').parentElement.textContent, scenario.text)
      mounted.view.unmount()
      for (const effect of [...mounted.context.effects].reverse()) { try { effect.dispose?.() } catch { /* disposed */ } }
      cleanup()
    }
  })

  it('keeps a stated zero token total and sums only when both halves are known', async () => {
    for (const scenario of [
      { totals: { totalCount: 3, totalTokens: 0, totalTokensIn: 0, totalTokensOut: 0 }, value: '0', detail: '输入 0 · 输出 0' },
      { totals: { totalCount: 3, totalTokensIn: 1200, totalTokensOut: 300 }, value: '1.5k', detail: '输入 1.2k · 输出 300' },
    ]) {
      const mounted = await mountDom({ handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage({ usage: scenario.totals }) : EMPTY_STATE })
      const user = userEvent.setup({ document: win.document })
      await user.click(pageTab(/用量与提醒/))
      await screen.findByText('ada')
      const metric = screen.getByText('本期 Token').parentElement
      assert.equal(metric.querySelector('.ccg-metricValue').textContent, scenario.value)
      assert.equal(metric.querySelector('.ccg-metricDetail').textContent, scenario.detail)
      mounted.view.unmount()
      for (const effect of [...mounted.context.effects].reverse()) { try { effect.dispose?.() } catch { /* disposed */ } }
      cleanup()
    }
  })
})

describe('real React DOM: unified workspace and dashboard appearance', () => {
  it('renders one main workspace with five tabs and unmounts inactive panes', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom()
    await screen.findByText('ada')
    const main = screen.getByRole('main')
    assert.equal(main.classList.contains('ccg-workspace'), true)
    assert.equal(main.hasAttribute('data-ccg-console'), true)
    assert.equal(main.getAttribute('data-ccg-active-view'), 'overview')
    assert.deepEqual(screen.getAllByRole('tab').map((tab) => tab.textContent), ['概览', '模型', '用量与提醒', '设置', '个性化'])
    assert.equal(Boolean(document.querySelector('[data-ccg-summary], [data-ccg-quota-menu], .ccg-menuPane')), false)
    await user.click(pageTab('模型'))
    await waitFor(() => assert.equal(main.getAttribute('data-ccg-active-view'), 'models'))
    assert.equal(Boolean(document.querySelector('[data-ccg-dashboard]')), false, 'the overview dashboard is unmounted off its tab')
    assert.equal(screen.queryByRole('progressbar', { name: '月度额度' }), null)
    assert.ok(screen.getByText(/已获取 43 个模型/))
    await user.click(pageTab('设置'))
    await waitFor(() => assert.equal(main.getAttribute('data-ccg-active-view'), 'settings'))
    assert.ok(screen.getByRole('button', { name: '高级与诊断' }))
    const appearance = document.querySelector('[data-ccg-appearance]')
    assert.ok(appearance)
    assert.equal(appearance.closest('[data-ccg-section]').hidden, true, 'appearance is only shown on its own tab')
  })

  it('keeps workspace heading levels continuous across all five views', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom()
    await screen.findByText('ada')
    const main = () => screen.getByRole('main')
    const visible = (selector) => [...main().querySelectorAll(selector)]
      .filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
    const assertContinuous = (view) => {
      const levels = visible('h1,h2,h3,h4,h5,h6').map((element) => Number(element.tagName.slice(1)))
      assert.ok(levels.length >= 2, `${view} renders the console title and at least one card heading`)
      assert.equal(levels[0], 2, `${view} starts at the h2 console title`)
      for (let index = 1; index < levels.length; index += 1) {
        assert.ok(levels[index] <= levels[index - 1] + 1, `${view}: h${levels[index - 1]} must not jump to h${levels[index]}`)
      }
      for (const title of visible('.ccg-cardTitle')) {
        assert.equal(title.tagName, 'H3', `${view}: "${title.textContent}" card title sits under the h2 console title`)
      }
      assert.equal(visible('.ccg-dashboardSubTitle').every((title) => title.tagName === 'H4'), true,
        `${view}: the dashboard quick-action subhead sits under its h3 card`)
    }
    assertContinuous('overview')
    for (const [label, id] of [['模型', 'models'], ['用量与提醒', 'account'], ['设置', 'settings'], ['个性化', 'appearance']]) {
      await user.click(pageTab(label))
      await waitFor(() => assert.equal(main().getAttribute('data-ccg-active-view'), id))
      assertContinuous(label)
    }
  })

  it('completes onboarding with the inline action checklist: connect, publish and select the default model', async () => {
    const user = userEvent.setup({ document: win.document })
    let hasKey = false
    let synced = false
    let selected = false
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true, onboardingCompleted: false },
      user: { onboardingCompleted: false }, base: {}, revision: 1,
    }
    const emptyTargets = Object.fromEntries(Object.entries(DESCRIBE.targets).map(([key, target]) => [key, { ...target, created: false, models: 0 }]))
    const statusFor = () => ({
      ...DESCRIBE, hasKey, keySource: hasKey ? 'store' : 'none', keyCanClear: hasKey, keyWritable: true,
      targets: synced ? DESCRIBE.targets : emptyTargets,
      ...(hasKey ? { keyMasked: '••••6789' } : {}),
    })
    const modelStatus = () => ({
      available: true, selected,
      current: selected ? { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash' } : { provider: 'deepseek-official', model: 'deepseek/deepseek-v4.1-flash' },
      recommended: { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
      selectedName: selected ? 'DeepSeek V4.1 Flash' : null,
    })
    const { calls, context } = await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return statusFor()
        if (path === '/usage') return usage()
        if (path === '/sync') { synced = true; return { plan: 'goat', live: 43 } }
        if (path === '/manage') {
          if (body.action === 'api-key' && body.op === 'save') {
            hasKey = true
            return { configured: true, source: 'store', envName: 'COMMANDCODE_API_KEY', writable: true, canClear: true, masked: '••••6789', verifiedAt: Date.now(), verifiedPlan: 'GOAT', verifiedAccount: 'ada' }
          }
          if (body.action === 'default-model') {
            if (body.op === 'status') return modelStatus()
            if (body.op === 'set') { selected = true; return modelStatus() }
          }
          if (body.action === 'state') return EMPTY_STATE
          if (body.action === 'browser-auth') return { status: 'unknown' }
        }
        return {}
      },
    })
    const setup = (kind) => document.querySelector(`[data-ccg-setup="${kind}"]`)
    await waitFor(() => assert.ok(setup('steps')))
    assert.equal(screen.queryByRole('dialog'), null, 'setup is inline and never blocks the conversation')
    assert.match(setup('steps').textContent, /开始使用/)
    assert.match(setup('steps').textContent, /连接 Command Code 账户/)
    assert.ok(setup('steps').querySelector('[data-ccg-onboarding-connect]'))
    const SECRET = 'sk-inline-setup-6789'
    await user.type(within(setup('steps')).getByLabelText('API 密钥'), SECRET)
    assert.equal(document.body.textContent.includes(SECRET), false, 'the draft is never rendered as text')
    await user.click(within(setup('steps')).getByRole('button', { name: '保存密钥' }))
    const saved = await waitFor(() => {
      const found = calls.find((call) => call.path === '/manage' && call.body.action === 'api-key' && call.body.op === 'save')
      assert.ok(found)
      return found
    })
    assert.equal(saved.body.apiKey, SECRET)
    await waitFor(() => assert.match(setup('steps').textContent, /账户已连接/))
    await user.click(within(setup('steps')).getByRole('button', { name: '发布模型' }))
    await waitFor(() => assert.equal(calls.some((call) => call.path === '/sync'), true))
    await waitFor(() => assert.match(setup('steps').textContent, /已发布 43 个模型/))
    const choose = await within(setup('steps')).findByRole('button', { name: '选择模型' })
    await waitFor(() => assert.equal(choose.disabled, false))
    await user.click(choose)
    await waitFor(() => assert.equal(calls.some((call) => call.path === '/manage' && call.body.action === 'default-model' && call.body.op === 'set'), true))
    await waitFor(() => assert.ok(setup('ready')), 'all three steps collapse to a one-line ready state')
    assert.match(setup('ready').textContent, /Command Code 已就绪/)
    await user.click(within(setup('ready')).getByRole('button', { name: '完成' }))
    await waitFor(() => assert.equal(context.scopeValue.value.onboardingCompleted, true))
    await waitFor(() => assert.equal(setup('steps'), null))
    await waitFor(() => assert.equal(document.activeElement, screen.getByRole('button', { name: '开始使用' })))
    assert.equal(document.body.textContent.includes(SECRET), false, 'the saved key never returns to the DOM')

    await user.click(screen.getByRole('button', { name: '开始使用' }))
    await waitFor(() => assert.ok(setup('steps')))
    const reopened = setup('steps')
    assert.match(reopened.textContent, /账户已连接/)
    assert.match(reopened.textContent, /已发布 43 个模型/)
    assert.match(reopened.textContent, /当前模型：DeepSeek V4\.1 Flash/)
  })

  it('lets the setup guide finish on a host without the default-model action', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true, onboardingCompleted: false },
      user: { onboardingCompleted: false }, base: {}, revision: 1,
    }
    const { context } = await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'default-model') return refusal('unknown management action: default-model')
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    const setup = (kind) => document.querySelector(`[data-ccg-setup="${kind}"]`)
    const ready = await waitFor(() => {
      const node = setup('ready')
      assert.ok(node, 'a host without agentDefaultModel should complete the optional third step')
      return node
    })
    assert.match(ready.textContent, /Command Code 已就绪/)
    assert.equal(screen.queryByRole('alert'), null, 'the unsupported host is explained without a red duplicate alert')
    await user.click(within(ready).getByRole('button', { name: '完成' }))
    await waitFor(() => assert.equal(context.scopeValue.value.onboardingCompleted, true))
    await waitFor(() => assert.equal(setup('steps'), null))

    await user.click(screen.getByRole('button', { name: '开始使用' }))
    const reopened = await waitFor(() => {
      const node = setup('steps')
      assert.ok(node)
      return node
    })
    assert.match(reopened.textContent, /已完成 3 \/ 3/)
    const modelStep = reopened.querySelector('[data-ccg-setup-step="model"]')
    assert.match(modelStep.className, /ccg-step-done/)
    assert.match(modelStep.textContent, /当前 DSH 宿主不支持设置默认模型/)
    assert.equal(within(reopened).queryByRole('button', { name: '选择模型' }), null)
  })

  it('does not claim the guide is ready when default-model status fails transiently and allows retry', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true, onboardingCompleted: false },
      user: { onboardingCompleted: false }, base: {}, revision: 1,
    }
    let statusCalls = 0
    let selected = false
    const modelStatus = () => ({
      available: true, selected,
      current: selected ? { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash' } : null,
      recommended: { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
      selectedName: selected ? 'DeepSeek V4.1 Flash' : null,
    })
    const { context } = await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'default-model') {
          if (body.op === 'status') {
            statusCalls += 1
            return statusCalls === 1 ? refusal('default-model endpoint exploded') : modelStatus()
          }
          if (body.op === 'set') { selected = true; return modelStatus() }
        }
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    const setup = (kind) => document.querySelector(`[data-ccg-setup="${kind}"]`)
    await waitFor(() => assert.ok(setup('steps')))
    await waitFor(() => assert.match(setup('steps').textContent, /无法读取默认模型状态，请重试/))
    assert.equal(setup('ready'), null, 'a transient error must not be reported as Command Code ready')
    assert.match(setup('steps').textContent, /default-model endpoint exploded/)
    assert.equal(context.scopeValue.value.onboardingCompleted, false)
    await user.click(within(setup('steps')).getByRole('button', { name: '重试' }))
    const choose = await within(setup('steps')).findByRole('button', { name: '选择模型' })
    await waitFor(() => assert.equal(choose.disabled, false))
    assert.equal(statusCalls, 2)
    await user.click(choose)
    await waitFor(() => assert.ok(setup('ready')))
  })

  it('keeps step 3 actionable instead of ready when the host returns no recommended model', async () => {
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true, onboardingCompleted: false },
      user: { onboardingCompleted: false }, base: {}, revision: 1,
    }
    const { context } = await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'default-model' && body.op === 'status') {
          return { available: true, selected: false, current: null, recommended: null, selectedName: null }
        }
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    const setup = (kind) => document.querySelector(`[data-ccg-setup="${kind}"]`)
    const guide = await waitFor(() => {
      const node = setup('steps')
      assert.ok(node)
      return node
    })
    await waitFor(() => assert.match(guide.textContent, /当前没有可用于设置的已发布模型/))
    assert.equal(setup('ready'), null)
    assert.equal(context.scopeValue.value.onboardingCompleted, false)
    const choose = within(guide).getByRole('button', { name: '选择模型' })
    assert.equal(choose.disabled, true)
    assert.equal(choose.getAttribute('title'), '当前没有可用于设置的已发布模型。')
    assert.equal(within(guide).queryByRole('button', { name: '重试' }), null)
  })

  it('keeps the setup guide inline, accessible, and dismissible without skipping future access', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true, onboardingCompleted: false },
      user: { onboardingCompleted: false }, base: {}, revision: 1,
    }
    const { context } = await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'default-model') {
          return {
            available: true, selected: false, current: null,
            recommended: { provider: 'commandcode-goat-autosync', model: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
            selectedName: null,
          }
        }
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    await screen.findByText('ada')
    const guide = await waitFor(() => {
      const node = document.querySelector('[data-ccg-setup="steps"]')
      assert.ok(node)
      return node
    })
    assert.equal(screen.queryByRole('dialog'), null)
    assert.deepEqual(accessibleNameViolations('inline setup guide'), [])
    await user.click(within(guide).getByRole('button', { name: '稍后继续' }))
    await waitFor(() => assert.equal(document.querySelector('[data-ccg-setup]'), null))
    await waitFor(() => assert.equal(document.activeElement, screen.getByRole('button', { name: '开始使用' })), 'Later returns keyboard focus to the header trigger')
    assert.equal(context.scopeValue.value.onboardingCompleted, false, 'Later hides the guide without marking it complete')
    await user.click(screen.getByRole('button', { name: '开始使用' }))
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-setup="steps"]')))
  })

  it('omits the sync status card in settled idle and successful states', async () => {
    await mountDom()
    await screen.findByText('ada')
    assert.equal(Boolean(document.querySelector('[data-ccg-sync-status]')), false)
    assert.equal(screen.queryByText('同步状态'), null)
    assert.equal(screen.queryByText('尚未同步模型'), null)
    cleanup()
    const now = Date.now()
    const succeeded = {
      phase: 'succeeded', running: false, queued: false, queuedCount: 0, queuedKinds: [], source: 'auto',
      startedAt: now - 2_000, finishedAt: now - 1_000, lastSuccessAt: now - 1_000, lastError: null,
      retryAt: null, retryAttempt: 0, autoSyncEnabled: true, nextAutoSyncAt: now + 4 * 3600_000,
    }
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, syncStatus: succeeded }
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, syncStatus: succeeded }
        return {}
      },
    })
    await screen.findByText('ada')
    await screen.findByText('已获取 43 个模型')
    assert.equal(Boolean(document.querySelector('[data-ccg-sync-status]')), false)
    assert.equal(screen.queryByText('同步状态'), null, 'settled success no longer occupies the overview')
    assert.equal(Boolean(screen.queryByText(/上次同步成功/)), false)
    assert.equal(Boolean(screen.queryByText(/下次自动同步/)), false)
    assert.equal(screen.queryByText('已同步'), null)
  })

  it('applies the patient model reconnect preference immediately without Save', async () => {
    const user = userEvent.setup({ document: win.document })
    const { context, store } = await mountDom({ acceptWrites: true })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const control = screen.getByRole('switch', { name: '网络瞬断自动重试' })
    assert.equal(control.getAttribute('aria-checked'), 'true')
    assert.equal(control.getAttribute('aria-describedby'), null)
    assert.match(control.getAttribute('title'), /^最多重试 8 次；密钥、余额及请求错误不重试。$/)
    await user.click(control)
    await waitFor(() => assert.equal(store.getSnapshot().fields.resilientModelRetries, false))
    await waitFor(() => assert.equal(context.scopeValue.value.resilientModelRetries, false))
    assert.equal(store.getSnapshot().dirty, false)
    assert.equal(screen.queryByRole('button', { name: '保存' }), null)
  })

  it('keeps only the actionable retry card during a failed sync and renders no empty badge', async () => {
    const now = Date.now()
    const retrying = {
      phase: 'retrying', running: false, queued: false, queuedCount: 0, queuedKinds: [], source: 'auto',
      startedAt: now - 3_000, finishedAt: now - 2_000, lastSuccessAt: now - 3600_000,
      lastError: { code: 'temporary', message: 'fixture busy', at: now - 2_000 },
      retryAt: now + 45_000, retryAttempt: 1, autoSyncEnabled: true, nextAutoSyncAt: now + 3600_000,
    }
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, syncStatus: retrying }
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, syncStatus: retrying }
        return {}
      },
    })
    await screen.findByText('ada')
    const card = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sync-status]')
      assert.ok(node)
      return node
    })
    assert.ok(within(card).getByRole('heading', { name: '同步状态' }))
    assert.match(card.textContent, /上次同步失败[\s\S]*自动重试/)
    assert.ok(within(card).getByRole('button', { name: '重试同步' }))
    assert.equal(card.querySelectorAll('.ccg-fbTag').length, 0, 'the alert title carries the state; no redundant or empty badge is drawn')
    assert.doesNotMatch(card.textContent, /上次同步成功|下次自动同步|已同步/)
  })

  it('previews three dashboard presets, applies them from the keyboard, and persists each choice', async () => {
    const user = userEvent.setup({ document: win.document })
    const { context, store } = await mountDom({ acceptWrites: true })
    await screen.findByText('ada')
    const overview = () => document.querySelector('[data-ccg-dashboard="ready"]')
    await waitFor(() => assert.ok(overview()))
    assert.equal(overview().getAttribute('data-ccg-dashboard-style'), 'terminal')
    assert.ok(overview().querySelector('.ccg-dashboardTerminal .ccg-quotaIdentity'))
    assert.equal(store.getSnapshot().fields.dashboardStyle, 'terminal')

    await user.click(pageTab('个性化'))
    await screen.findByRole('heading', { name: '仪表盘风格' })
    const group = screen.getByRole('radiogroup', { name: '仪表盘风格' })
    let radios = within(group).getAllByRole('radio')
    assert.deepEqual(radios.map((radio) => radio.getAttribute('data-ccg-style-option')), ['terminal', 'segmented', 'gauge'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('aria-checked')), ['true', 'false', 'false'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('tabindex')), ['0', '-1', '-1'])
    assert.match(radios[0].textContent, /终端仪表[\s\S]*正在使用/)
    assert.match(radios[1].textContent, /分段看板[\s\S]*三栏周期卡/)
    assert.match(radios[2].textContent, /周期仪表[\s\S]*周期环/)
    assert.equal(radios.every((radio) => radio.querySelector('.ccg-stylePreview[aria-hidden="true"]')), true)
    assert.equal(radios.every((radio) => radio.querySelector('.ccg-previewTerminal, .ccg-previewSegmented, .ccg-previewGaugeGrid')), true)

    radios[0].focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => assert.equal(context.scopeValue.value.dashboardStyle, 'segmented'))
    assert.equal(context.scopeValue.user.dashboardStyle, 'segmented')
    assert.equal(within(group).getByRole('radio', { name: /分段看板/ }).getAttribute('aria-checked'), 'true')
    assert.equal(document.activeElement === within(group).getByRole('radio', { name: /分段看板/ }), true)

    await user.click(pageTab('概览'))
    await screen.findByText('ada')
    await waitFor(() => assert.equal(overview()?.getAttribute('data-ccg-dashboard-style'), 'segmented'))
    const segmented = overview().querySelector('.ccg-dashboardSegmented')
    assert.ok(segmented)
    assert.equal(segmented.querySelectorAll('.ccg-windowTile').length, 3)
    assert.equal(segmented.querySelectorAll('article').length, 0, 'quota tiles are no longer articles')
    for (const tile of segmented.querySelectorAll('.ccg-windowTile')) {
      assert.equal(tile.tagName, 'DIV')
      assert.equal(tile.getAttribute('role'), 'group')
      assert.ok(tile.getAttribute('aria-label'))
    }
    let bars = within(segmented).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-label')), ['5 小时窗口', '每周窗口', '月度额度'])
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-valuenow')), ['20', '10', '20'])
    assert.equal(segmented.querySelectorAll('.ccg-windowFill').length, 3)
    assert.match(segmented.textContent, /本期请求/)

    await user.click(pageTab('个性化'))
    await user.click(screen.getByRole('radio', { name: /周期仪表/ }))
    await waitFor(() => assert.equal(context.scopeValue.value.dashboardStyle, 'gauge'))
    assert.equal(context.scopeValue.user.dashboardStyle, 'gauge')
    await user.click(pageTab('概览'))
    await screen.findByText('ada')
    await waitFor(() => assert.equal(overview()?.getAttribute('data-ccg-dashboard-style'), 'gauge'))
    const gauge = overview().querySelector('.ccg-dashboardGauge')
    assert.ok(gauge)
    assert.equal(gauge.querySelectorAll('.ccg-gaugeTile').length, 3)
    assert.equal(gauge.querySelectorAll('article').length, 0, 'quota tiles are no longer articles')
    for (const tile of gauge.querySelectorAll('.ccg-gaugeTile')) {
      assert.equal(tile.tagName, 'DIV')
      assert.equal(tile.getAttribute('role'), 'group')
      assert.ok(tile.getAttribute('aria-label'))
    }
    assert.equal(gauge.querySelectorAll('.ccg-gaugeArc').length, 3)
    bars = within(gauge).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-label')), ['5 小时窗口', '每周窗口', '月度额度'])
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-valuenow')), ['20', '10', '20'])
  })

  it('restores the previous dashboard style and explains a refused write', async () => {
    const user = userEvent.setup({ document: win.document })
    const { context, store } = await mountDom({ acceptWrites: false })
    await screen.findByText('ada')
    await user.click(pageTab('个性化'))
    const group = screen.getByRole('radiogroup', { name: '仪表盘风格' })
    await user.click(within(group).getByRole('radio', { name: /周期仪表/ }))
    const alert = await screen.findByRole('alert')
    assert.match(alert.textContent, /未能保存仪表盘风格，已恢复为之前的样式/)
    assert.equal(context.scopeValue.value.dashboardStyle, undefined)
    assert.equal(store.getSnapshot().fields.dashboardStyle, 'terminal')
    assert.equal(within(group).getByRole('radio', { name: /终端仪表/ }).getAttribute('aria-checked'), 'true')
    assert.equal(within(group).getByRole('radio', { name: /周期仪表/ }).getAttribute('aria-checked'), 'false')
  })

  it('turns the personalization page’s sidebar quota switch into immediate hide/show of the shared footer card', async () => {
    const user = userEvent.setup({ document: win.document })
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    installFetch((path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      return {}
    })
    exports.apply(context.ctx)
    await settle()
    const main = context.registrations.find((entry) => entry.slot === 'main')
    const footer = context.registrations.find((entry) => entry.slot === 'sidebar.footer.action')
    render(React.createElement(React.Fragment, null,
      React.createElement(main.component, main.face),
      React.createElement(footer.component, { ...footer.face, wide: true })))
    await settleAct()
    await screen.findByText('ada')
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-sidebar-quota="full"]')))
    await user.click(pageTab('个性化'))
    await screen.findByRole('heading', { name: '侧栏额度卡' })
    await screen.findByRole('heading', { name: '仪表盘风格' })
    let control = screen.getByRole('switch', { name: '显示侧栏额度卡' })
    assert.equal(control.getAttribute('aria-checked'), 'true')
    assert.equal(control.getAttribute('aria-describedby'), null)
    assert.match(control.getAttribute('title'), /仅控制侧栏显示，不影响额度、同步或提醒/)
    await user.click(control)
    await waitFor(() => assert.equal(context.scopeValue.value.showSidebarQuota, false))
    assert.equal(context.scopeValue.user.showSidebarQuota, false)
    assert.equal(main.face.store.getSnapshot().fields.showSidebarQuota, false)
    await waitFor(() => assert.equal(Boolean(document.querySelector('[data-ccg-sidebar-quota]')), false))
    control = screen.getByRole('switch', { name: '显示侧栏额度卡' })
    assert.equal(control.getAttribute('aria-checked'), 'false')
    await user.click(control)
    await waitFor(() => assert.equal(context.scopeValue.value.showSidebarQuota, true))
    assert.equal(main.face.store.getSnapshot().fields.showSidebarQuota, true)
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-sidebar-quota="full"]')))
    assert.equal(screen.getByRole('switch', { name: '显示侧栏额度卡' }).getAttribute('aria-checked'), 'true')
  })

  it('keeps both the full and rail quota widgets hidden after reload without requesting usage from them', async () => {
    for (const extra of [{ wide: true }, { wide: false, size: 20 }]) {
      const scopeValue = { value: { showSidebarQuota: false }, user: { showSidebarQuota: false }, base: {}, revision: 1 }
      const { calls } = await mountDom({
        seat: 'sidebar.footer.action', extra, scopeValue,
        handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : EMPTY_STATE,
      })
      assert.equal(Boolean(document.querySelector('[data-ccg-sidebar-quota]')), false)
      assert.equal(calls.some((call) => call.path === '/usage'), false)
      cleanup()
    }
  })

  it('previews and instantly switches the sidebar quota board between rows, mini dials and compact columns', async () => {
    const user = userEvent.setup({ document: win.document })
    const { exports } = await loadBundle()
    const context = browserContext({ acceptWrites: true })
    installFetch((path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return EMPTY_STATE
      return {}
    })
    exports.apply(context.ctx)
    await settle()
    const main = context.registrations.find((entry) => entry.slot === 'main')
    const footer = context.registrations.find((entry) => entry.slot === 'sidebar.footer.action')
    render(React.createElement(React.Fragment, null,
      React.createElement(main.component, main.face),
      React.createElement(footer.component, { ...footer.face, wide: true })))
    await settleAct()
    await screen.findByText('ada')
    const board = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"]')
      assert.ok(node)
      return node
    })
    assert.equal(board.getAttribute('data-ccg-sidebar-quota-style'), 'rows')
    assert.equal(board.querySelector('.ccg-sideQuotaFoot'), null)
    assert.equal(board.textContent.includes('用量详情'), false)

    await user.click(pageTab('个性化'))
    const group = screen.getByRole('radiogroup', { name: '卡片样式' })
    let radios = within(group).getAllByRole('radio')
    assert.deepEqual(radios.map((radio) => radio.getAttribute('data-ccg-sidebar-style-option')), ['rows', 'rings', 'columns'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('aria-checked')), ['true', 'false', 'false'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('tabindex')), ['0', '-1', '-1'])
    assert.match(radios[0].textContent, /明细行[\s\S]*正在使用[\s\S]*三行：标签、分段条、百分比/)
    assert.match(radios[1].textContent, /迷你仪表[\s\S]*三枚小环/)
    assert.match(radios[2].textContent, /三栏速览[\s\S]*百分比与细条/)
    assert.equal(radios.every((radio) => radio.querySelector('.ccg-stylePreview[aria-hidden="true"]')), true)
    assert.ok(radios[0].querySelector('.ccg-sidePreviewRows'))
    assert.ok(radios[1].querySelector('.ccg-sidePreviewRings'))
    assert.ok(radios[2].querySelector('.ccg-sidePreviewColumns'))

    await user.click(within(group).getByRole('radio', { name: /迷你仪表/ }))
    await waitFor(() => assert.equal(context.scopeValue.value.sidebarQuotaStyle, 'rings'))
    assert.equal(context.scopeValue.user.sidebarQuotaStyle, 'rings')
    assert.equal(main.face.store.getSnapshot().fields.sidebarQuotaStyle, 'rings')
    const rings = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"][data-ccg-sidebar-quota-style="rings"]')
      assert.ok(node)
      return node
    })
    assert.equal(rings.classList.contains('ccg-sideQuotaStyled-rings'), true)
    assert.equal(rings.querySelectorAll('.ccg-sideQuotaRingArc').length, 3)
    assert.equal(rings.querySelectorAll('.ccg-sideQuotaRows, .ccg-sideQuotaFoot').length, 0)
    let bars = within(rings).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-label')), ['5 小时窗口', '每周窗口', '月度额度'])
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-valuenow')), ['20', '10', '20'])

    radios = within(group).getAllByRole('radio')
    radios[1].focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => assert.equal(context.scopeValue.value.sidebarQuotaStyle, 'columns'))
    assert.equal(context.scopeValue.user.sidebarQuotaStyle, 'columns')
    assert.equal(document.activeElement === within(group).getByRole('radio', { name: /三栏速览/ }), true)
    const columns = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"][data-ccg-sidebar-quota-style="columns"]')
      assert.ok(node)
      return node
    })
    assert.equal(columns.querySelectorAll('.ccg-sideQuotaColumn').length, 3)
    assert.equal(columns.querySelectorAll('.ccg-sideQuotaRows, .ccg-sideQuotaRing, .ccg-sideQuotaFoot').length, 0)
    bars = within(columns).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-label')), ['5 小时窗口', '每周窗口', '月度额度'])
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-valuenow')), ['20', '10', '20'])
    assert.deepEqual([...columns.querySelectorAll('.ccg-sideQuotaColFill')].map((fill) => fill.getAttribute('style')), ['width: max(20%, 2px);', 'width: max(10%, 2px);', 'width: max(20%, 2px);'])
  })

  it('persists the saved sidebar layout on reload and falls back to rows for an unknown value', async () => {
    const first = await mountDom({
      seat: 'sidebar.footer.action', extra: { wide: true },
      scopeValue: { value: { sidebarQuotaStyle: 'columns' }, user: { sidebarQuotaStyle: 'columns' }, base: {}, revision: 1 },
      handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : EMPTY_STATE,
    })
    const columns = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"]')
      assert.ok(node)
      return node
    })
    assert.equal(columns.getAttribute('data-ccg-sidebar-quota-style'), 'columns')
    assert.equal(first.store.getSnapshot().fields.sidebarQuotaStyle, 'columns')
    assert.equal(columns.querySelectorAll('.ccg-sideQuotaColumn').length, 3)
    assert.equal(columns.querySelector('.ccg-sideQuotaFoot'), null)
    cleanup()
    const second = await mountDom({
      seat: 'sidebar.footer.action', extra: { wide: true },
      scopeValue: { value: { sidebarQuotaStyle: 'future-layout' }, user: { sidebarQuotaStyle: 'future-layout' }, base: {}, revision: 1 },
      handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : EMPTY_STATE,
    })
    const fallback = await waitFor(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"]')
      assert.ok(node)
      return node
    })
    assert.equal(fallback.getAttribute('data-ccg-sidebar-quota-style'), 'rows')
    assert.equal(second.store.getSnapshot().fields.sidebarQuotaStyle, 'rows')
    assert.equal(fallback.querySelectorAll('.ccg-sideQuotaRow').length, 3)
  })

  it('restores sidebar quota visibility and explains a refused hide request', async () => {
    const user = userEvent.setup({ document: win.document })
    const { context, store } = await mountDom({ acceptWrites: false })
    await screen.findByText('ada')
    await user.click(pageTab('个性化'))
    await user.click(screen.getByRole('switch', { name: '显示侧栏额度卡' }))
    const alert = await screen.findByRole('alert')
    assert.match(alert.textContent, /未能保存侧栏额度卡显示设置，已恢复为之前的状态/)
    assert.equal(context.scopeValue.value.showSidebarQuota, undefined)
    assert.equal(store.getSnapshot().fields.showSidebarQuota, true)
    assert.equal(screen.getByRole('switch', { name: '显示侧栏额度卡' }).getAttribute('aria-checked'), 'true')
  })

  it('restores the previous sidebar layout and explains a refused style write', async () => {
    const user = userEvent.setup({ document: win.document })
    const { context, store } = await mountDom({ acceptWrites: false })
    await screen.findByText('ada')
    await user.click(pageTab('个性化'))
    const group = screen.getByRole('radiogroup', { name: '卡片样式' })
    await user.click(within(group).getByRole('radio', { name: /三栏速览/ }))
    const alert = await screen.findByRole('alert')
    assert.match(alert.textContent, /未能保存侧栏额度卡样式，已恢复为之前的样式/)
    assert.equal(context.scopeValue.value.sidebarQuotaStyle, undefined)
    assert.equal(store.getSnapshot().fields.sidebarQuotaStyle, 'rows')
    assert.equal(within(group).getByRole('radio', { name: /明细行/ }).getAttribute('aria-checked'), 'true')
    assert.equal(within(group).getByRole('radio', { name: /三栏速览/ }).getAttribute('aria-checked'), 'false')
  })

  it('keeps three cycle tiles with an honest unknown state when the weekly window is absent', async () => {
    const user = userEvent.setup({ document: win.document })
    const base = usage()
    const partial = { ...base, credits: { ...base.credits, weekly: undefined } }
    await mountDom({
      acceptWrites: true,
      handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? partial : EMPTY_STATE,
    })
    await screen.findByText('ada')
    const overview = () => document.querySelector('[data-ccg-dashboard="ready"]')
    await user.click(pageTab('个性化'))
    await user.click(screen.getByRole('radio', { name: /分段看板/ }))
    await user.click(pageTab('概览'))
    await screen.findByText('ada')
    await waitFor(() => assert.equal(overview()?.getAttribute('data-ccg-dashboard-style'), 'segmented'))
    const segmented = overview().querySelector('.ccg-dashboardSegmented')
    assert.equal(segmented.querySelectorAll('.ccg-windowTile').length, 3)
    let bars = within(segmented).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-label')), ['5 小时窗口', '每周窗口', '月度额度'])
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-valuenow')), ['20', null, '20'])
    const weeklyTile = segmented.querySelector('[data-ccg-quota-window="weekly"]')
    assert.match(weeklyTile.textContent, /每周窗口[\s\S]*—/)
    assert.equal(weeklyTile.querySelector('.ccg-windowFill').getAttribute('style'), 'width: 0%;')

    await user.click(pageTab('个性化'))
    await user.click(screen.getByRole('radio', { name: /周期仪表/ }))
    await user.click(pageTab('概览'))
    await waitFor(() => assert.equal(overview()?.getAttribute('data-ccg-dashboard-style'), 'gauge'))
    const gauge = overview().querySelector('.ccg-dashboardGauge')
    assert.equal(gauge.querySelectorAll('.ccg-gaugeTile').length, 3)
    assert.equal(gauge.querySelectorAll('.ccg-gaugeArc').length, 2, 'unknown weekly window draws no fabricated progress arc')
    bars = within(gauge).getAllByRole('progressbar')
    assert.deepEqual(bars.map((bar) => bar.getAttribute('aria-valuenow')), ['20', null, '20'])
  })

  it('disables all appearance choices when the host status is read-only', async () => {
    const user = userEvent.setup({ document: win.document })
    const { store } = await mountDom({
      handler: (path, body) => path === '/describe' ? { ...DESCRIBE, writable: false } : path === '/usage' ? usage() : body.action === 'state' ? EMPTY_STATE : {},
    })
    await screen.findByText('ada')
    await user.click(pageTab('个性化'))
    const group = screen.getByRole('radiogroup', { name: '仪表盘风格' })
    const radios = within(group).getAllByRole('radio')
    assert.equal(radios.length, 3)
    assert.equal(radios.every((radio) => radio.disabled), true)
    assert.equal(store.getSnapshot().fields.dashboardStyle, 'terminal')
    const quotaSwitch = screen.getByRole('switch', { name: '显示侧栏额度卡' })
    assert.equal(quotaSwitch.disabled, true)
    assert.equal(store.getSnapshot().fields.showSidebarQuota, true)
    const sidebarStyles = within(screen.getByRole('radiogroup', { name: '卡片样式' })).getAllByRole('radio')
    assert.equal(sidebarStyles.length, 3)
    assert.equal(sidebarStyles.every((radio) => radio.disabled), true)
    assert.equal(store.getSnapshot().fields.sidebarQuotaStyle, 'rows')
  })
})

describe('real React DOM: latest subscription snapshot', () => {
  const staleDescribe = {
    ...DESCRIBE,
    tiers: DESCRIBE.tiers.map((tier) => tier.plan === 'goat'
      ? { ...tier, subscribed: true, source: 'organization' }
      : tier),
  }

  it('uses the newest usage subscription for the tier badge instead of stale describe flags', async () => {
    const user = userEvent.setup({ document: win.document })
    const report = usage({
      subscription: { plan: 'goat', title: 'GOAT', source: 'personal', activePlanKnown: true, tierKnown: true },
    })
    await mountDom({ handler: (path) => path === '/describe' ? staleDescribe : path === '/usage' ? report : EMPTY_STATE })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('ada')
    // The workspace header follows the latest (personal) subscription on
    // every tab; the overview tier card is mounted only on its own tab.
    assert.ok(screen.getByText('GOAT（个人）'))
    assert.equal(screen.queryByText('GOAT（组织）') === null, true)
    assert.equal(document.querySelector('.ccg-tier'), null)
    await user.click(pageTab('概览'))
    await screen.findByText('已获取 43 个模型')
    await waitFor(() => assert.ok(document.querySelector('.ccg-tier')))
    const tier = document.querySelector('.ccg-tier')
    assert.ok(tier)
    assert.ok(within(tier).getByText('账户订阅（个人）'))
    assert.equal(within(tier).queryByText('账户订阅（组织）') === null, true)
  })

  it('drops the tier subscription badge and shows the mismatch when the newest subscription moved plans', async () => {
    const user = userEvent.setup({ document: win.document })
    const report = usage({
      subscription: { plan: 'pro', title: 'Pro', source: 'personal', activePlanKnown: true, tierKnown: true },
    })
    await mountDom({ handler: (path) => path === '/describe' ? staleDescribe : path === '/usage' ? report : EMPTY_STATE })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('ada')
    assert.ok(screen.getByText('Pro（个人）'))
    assert.equal(screen.queryByText('GOAT（组织）') === null, true)
    assert.ok(screen.getByText('账户订阅是 Pro 档，插件当前写的是 GOAT 档。'))
    assert.ok(screen.getByRole('button', { name: '切回账户订阅的档位' }))
    await user.click(pageTab('概览'))
    await waitFor(() => assert.ok(document.querySelector('.ccg-tier')))
    const tier = document.querySelector('.ccg-tier')
    assert.ok(tier)
    assert.equal(within(tier).queryByText('账户订阅（个人）') === null, true)
    assert.equal(within(tier).queryByText('账户订阅（组织）') === null, true)
  })
})

describe('real React DOM: management pages', () => {
  function managementFixture() {
    const fixture = {
      state: {
        ...EMPTY_STATE,
        models: [
          { id: 'alpha/model', name: 'Alpha', route: 'openai', published: true, selected: true, preference: { favorite: true } },
          { id: 'beta/model', name: 'Beta', route: 'anthropic', published: false, selected: true, preference: { favorite: false } },
          { id: 'gamma/model', name: 'Gamma', route: 'responses', published: true, selected: false, preference: { favorite: false, hidden: true, contextWindow: 2048, maxTokens: 100, reasoningPreset: 'custom', reasoningEfforts: { off: null, high: 'high' } } },
        ],
      },
    }
    fixture.recompute = () => {
      fixture.state.models = fixture.state.models.map((model) => {
        const pref = model.preference ?? {}
        return { ...model, selected: !pref.hidden && (!fixture.state.onlyFavorites || pref.favorite === true) }
      })
    }
    return fixture
  }

  function managementHandler(fixture, overrides = {}) {
    return async (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage') {
        if (typeof overrides[body.action] === 'function') return overrides[body.action](body, fixture.state)
        if (body.action === 'state') return fixture.state
        if (body.action === 'preference') {
          const model = fixture.state.models.find((entry) => entry.id === body.id)
          if (model) {
            const pref = { ...model.preference, ...body.preference }
            for (const field of body.removeFields ?? []) delete pref[field]
            model.preference = pref
          }
          fixture.recompute()
          return fixture.state
        }
        if (body.action === 'options') {
          fixture.state = { ...fixture.state, ...body.options }
          fixture.recompute()
          return fixture.state
        }
      }
      return {}
    }
  }

  it('shows published/selected status, localized reasoning options, filters, preferences, validation and zero-publish warning', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    fixture.recompute()
    const { calls } = await mountDom({ handler: managementHandler(fixture) })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    await screen.findByRole('heading', { name: '模型管理' })
    assert.match(screen.getByText(/已发布 2 ·/).textContent, /已发布 2 · 下次同步 2 · 共 3 个 · 显示 3 \/ 3/)
    const region = screen.getByRole('region', { name: '模型列表' })
    let alphaRow = within(region).getByText('Alpha').closest('[data-model-row]')
    const betaRow = within(region).getByText('Beta').closest('[data-model-row]')
    let gammaRow = within(region).getByText('Gamma').closest('[data-model-row]')
    assert.equal(within(alphaRow).getByText('已发布').getAttribute('data-tone'), 'success')
    assert.equal(within(betaRow).getByText('待同步发布').getAttribute('data-tone'), 'info')
    assert.equal(within(gammaRow).getByText('待同步移除').getAttribute('data-tone'), 'warning')
    assert.ok(within(gammaRow).getByText('窗口 · 输出 · 推理映射'))
    const reasoning = within(alphaRow).getByLabelText('Alpha (alpha/model) 推理预设')
    assert.deepEqual(within(reasoning).getAllByRole('option').map((option) => option.textContent), ['默认', '关闭', '均衡（medium）', '深入（high）', '自定义'])
    const search = screen.getByLabelText('搜索模型')
    await user.type(search, 'beta')
    assert.match(screen.getByText(/已发布 2 ·/).textContent, /显示 1 \/ 3/)
    assert.equal(within(region).queryByText('Alpha') === null, true)
    await user.clear(search)
    await user.selectOptions(screen.getByLabelText('模型筛选'), 'hidden')
    assert.match(screen.getByText(/已发布 2 ·/).textContent, /显示 1 \/ 3/)
    assert.ok(within(region).getByText('Gamma'))
    await user.selectOptions(screen.getByLabelText('模型筛选'), 'all')
    // Filtering unmounted and remounted the rows; query the live table again.
    alphaRow = within(region).getByText('Alpha').closest('[data-model-row]')
    gammaRow = within(region).getByText('Gamma').closest('[data-model-row]')
    const fav = within(alphaRow).getByLabelText('收藏 Alpha (alpha/model)')
    assert.equal(fav.checked, true)
    await user.click(fav)
    await waitFor(() => assert.equal(calls.some((call) => call.path === '/manage' && call.body.action === 'preference' && call.body.id === 'alpha/model' && call.body.preference.favorite === false), true))
    await waitFor(() => assert.equal(within(region).getByLabelText('收藏 Alpha (alpha/model)').checked, false))
    assert.equal(screen.queryByText('收藏与隐藏同时勾选时，隐藏优先。'), null, 'explanatory microcopy is removed from the models page')

    // Open Gamma's per-model overrides and reject a fractional integer locally.
    await user.click(within(gammaRow).getByText('编辑'))
    const contextInput = within(gammaRow).getByLabelText('Gamma (gamma/model) 窗口')
    assert.equal(contextInput.value, '2048')
    const prefCallsBefore = calls.filter((call) => call.body.action === 'preference').length
    await user.clear(contextInput)
    await user.type(contextInput, '1.5')
    await user.tab()
    const validation = await within(gammaRow).findByText('请输入整数。')
    assert.equal(validation.getAttribute('role'), 'alert')
    assert.equal(contextInput.getAttribute('aria-invalid'), 'true')
    assert.equal(calls.filter((call) => call.body.action === 'preference').length, prefCallsBefore, 'invalid number never reaches the host')
    await user.clear(contextInput)
    await user.type(contextInput, '4096{Enter}')
    assert.equal(calls.some((call) => call.body.action === 'preference' && call.body.id === 'gamma/model' && call.body.preference.contextWindow === 4096), false, 'editing stays in the local draft until Save changes')
    await user.click(within(gammaRow).getByRole('button', { name: '保存更改' }))
    await waitFor(() => assert.equal(calls.some((call) => call.body.action === 'preference' && call.body.id === 'gamma/model' && call.body.preference.contextWindow === 4096), true))
    const mapping = within(gammaRow).getByLabelText('Gamma (gamma/model) 的推理映射 JSON')
    assert.ok(mapping.classList.contains('ccg-textarea'))
    fireEvent.change(mapping, { target: { value: '{bad' } })
    fireEvent.blur(mapping)
    assert.ok(await screen.findByText(/推理映射 JSON 无效/))

    // Favorites-only with no favorite selected must warn that nothing will publish.
    await user.click(screen.getByLabelText('仅同步收藏'))
    assert.ok(await screen.findByText(/下次同步不会发布任何模型/))
    assert.match(screen.getByText(/已发布 2 ·/).textContent, /下次同步 0/)
  })

  it('disables positive reasoning presets for a catalog-declared non-reasoning model', async () => {
    const user = userEvent.setup({ document: win.document })
    const state = {
      ...EMPTY_STATE,
      models: [{ id: 'mini/model', name: 'Mini', route: 'openai', published: true, selected: true, reasoningEfforts: false, preference: { favorite: true } }],
    }
    await mountDom({ handler: (path) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : state })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const select = await screen.findByLabelText('Mini (mini/model) 推理预设')
    assert.equal(select.disabled, true)
    assert.match(select.getAttribute('title'), /不支持推理参数/)
    const options = within(select).getAllByRole('option')
    assert.deepEqual(options.map((option) => option.textContent), ['默认', '关闭', '均衡（medium）', '深入（high）', '自定义'])
    assert.deepEqual(options.map((option) => option.disabled), [false, false, true, true, true])
  })

  it('edits and clears a custom display name only after Save changes', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    fixture.recompute()
    const { calls } = await mountDom({ handler: managementHandler(fixture) })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const region = await screen.findByRole('region', { name: '模型列表' })
    const alphaRow = within(region).getByText('Alpha').closest('[data-model-row]')
    await user.click(within(alphaRow).getByText('编辑'))
    const input = within(alphaRow).getByLabelText('Alpha (alpha/model) 显示名')
    assert.equal(input.value, '')
    await user.type(input, '我的 Alpha')
    assert.equal(calls.some((call) => call.body?.action === 'preference' && call.body.preference?.displayName !== undefined), false,
      'display name edits stay local until Save changes')
    await user.click(within(alphaRow).getByRole('button', { name: '保存更改' }))
    await waitFor(() => assert.equal(calls.some((call) => call.body?.action === 'preference'
      && call.body.id === 'alpha/model' && call.body.preference?.displayName === '我的 Alpha'), true))
    const saved = calls.filter((call) => call.body?.action === 'preference'
      && call.body.id === 'alpha/model' && call.body.preference?.displayName === '我的 Alpha').at(-1)
    assert.equal(saved.body.removeFields.includes('displayName'), false)
    assert.equal(input.value, '我的 Alpha')

    await user.clear(input)
    await user.click(within(alphaRow).getByRole('button', { name: '保存更改' }))
    await waitFor(() => assert.equal(calls.some((call) => call.body?.action === 'preference'
      && call.body.id === 'alpha/model' && call.body.removeFields?.includes('displayName')), true),
    'clearing the field asks the host to remove the preference instead of saving an empty name')
    assert.equal('displayName' in (fixture.state.models.find((model) => model.id === 'alpha/model').preference ?? {}), false)
  })

  it('shows structured deal and plan labels, a peak countdown and a stale price snapshot warning', async () => {
    const user = userEvent.setup({ document: win.document })
    const staleAt = Date.UTC(2026, 11, 1, 12, 0, 0)
    const activeUntil = Date.now() + 2 * 60 * 60 * 1000
    const state = {
      ...EMPTY_STATE,
      pricingContext: {
        plan: 'goat', currency: 'USD', capturedAt: staleAt, staleAfterDays: 14,
        stale: true, ageDays: 27,
      },
      models: [
        {
          id: 'discount/model', name: 'Discount · 50% off', route: 'openai', published: true, selected: true,
          pricing: {
            base: { input: 0.5, output: 2, cacheRead: 0.1, cacheWrite: 0.5 },
            deal: { label: '50% off', free: false, discountPercent: 50, term: 'until further notice', expiresAt: activeUntil },
            requiredPlan: 'Pro',
          },
          quotaRate: {
            kind: 'paid', multiplier: 0.5, baseMultiplier: 0.5, peakMultiplier: 1, isPeak: false,
            peakKnown: true, monthlyValue: 100, nextPeakChangeAt: Date.now() + 90 * 60 * 1000,
          },
        },
        {
          id: 'expired/model', name: 'Expired deal model', route: 'openai', published: true, selected: true,
          pricing: {
            base: { input: 0.5, output: 2, cacheRead: 0.1, cacheWrite: 0.5 },
            deal: { label: '60% off', free: true, discountPercent: 60, term: 'while stocks last', expiresAt: Date.now() - 60_000 },
          },
        },
      ],
    }
    await mountDom({
      handler: (path, body) => path === '/describe' ? DESCRIBE
        : path === '/usage' ? usage()
          : path === '/manage' && body.action === 'state' ? state : state,
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const warning = await screen.findByText(/价格快照抓取自 2026-12-01/)
    assert.equal(warning.getAttribute('role'), 'status')
    assert.match(warning.textContent, /已超过 14 天有效期/)
    assert.ok(document.querySelector('[data-ccg-pricing-stale]'))
    const region = screen.getByRole('region', { name: '模型列表' })
    const row = within(region).getByText('Discount · 50% off').closest('[data-model-row]')
    const deal = within(row).getByText('50% off')
    assert.equal(deal.getAttribute('data-ccg-model-deal'), 'true')
    assert.match(deal.getAttribute('title'), /until further notice/)
    assert.match(deal.getAttribute('title'), /有效至 \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)
    const expiredRow = within(region).getByText('Expired deal model').closest('[data-model-row]')
    assert.equal(within(expiredRow).queryByText('60% off'), null, 'an explicitly expired deal is not advertised as current')
    assert.equal(expiredRow.querySelector('[data-ccg-model-deal]'), null)
    assert.equal(within(expiredRow).queryByText('FREE'), null)
    const plan = within(row).getByText('需 Pro 档')
    assert.equal(plan.getAttribute('data-ccg-model-plan'), 'Pro')
    assert.match(plan.getAttribute('title'), /至少需要 Pro 档位/)
    const countdown = within(row).getByText(/距离进入高峰价约/)
    assert.equal(countdown.getAttribute('data-ccg-peak-countdown'), 'discount/model')
    assert.match(countdown.textContent, /1h 30m|1h 29m/)
  })

  it('localizes reasoning options in English and explains an empty published set', async () => {
    const user = userEvent.setup({ document: win.document })
    const state = {
      ...EMPTY_STATE, onlyFavorites: true,
      models: [{ id: 'solo/model', name: 'Solo', route: 'openai', published: false, selected: false, preference: { favorite: false } }],
    }
    await mountDom({
      locale: 'en',
      handler: (path, body) => path === '/describe' ? DESCRIBE : path === '/usage' ? usage() : path === '/manage' && body.action === 'state' ? state : state,
    })
    await screen.findByText('43 models available')
    await user.click(within(screen.getByRole('tablist', { name: 'Command Code sections' })).getByRole('tab', { name: 'Models' }))
    const select = await screen.findByLabelText('Solo (solo/model) reasoning preset')
    assert.deepEqual(within(select).getAllByRole('option').map((option) => option.textContent), ['Default', 'Off', 'Medium', 'High', 'Custom'])
    assert.match(screen.getByText(/With the current preferences/).textContent, /publish no models/)
    assert.equal(screen.queryByRole('button', { name: /Run diagnostic/ }).disabled, true)
    assert.equal(screen.queryByRole('button', { name: /Run diagnostic/ }).getAttribute('title'), 'Select a published model first')
  })

  it('invalidates an import preview when mode changes, then applies the selected mode', async () => {
    const user = userEvent.setup({ document: win.document })
    const applied = []
    const previewModes = []
    const fixture = managementFixture()
    fixture.recompute()
    const { calls } = await mountDom({
      handler: managementHandler(fixture, {
        'import-preview': (body) => { previewModes.push(body.mode); return { changes: [{ key: 'plan', op: 'set', value: 'pro' }], baseSignature: 'sig-1' } },
        'import-apply': (body) => { applied.push(body); return { changed: true } },
      }),
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    const summary = await screen.findByText('配置导出与恢复')
    await user.click(summary)
    const textarea = screen.getByLabelText('配置 JSON')
    fireEvent.change(textarea, { target: { value: '{"format":"dsh-commandcode/preferences","version":1,"configuration":{"plan":"pro"}}' } })
    const mode = screen.getByLabelText('导入方式')
    assert.equal(mode.value, 'merge')
    await user.click(screen.getByRole('button', { name: '预览导入' }))
    await screen.findByText('将修改：')
    assert.match(screen.getByText(/^导入方式：/).textContent, /导入方式：合并/)
    assert.equal(previewModes.at(-1), 'merge')
    await user.selectOptions(mode, 'replace')
    await waitFor(() => assert.equal(screen.queryByText('将修改：') === null, true))
    assert.equal(mode.value, 'replace')
    await user.click(screen.getByRole('button', { name: '预览导入' }))
    await screen.findByText('将修改：')
    assert.match(screen.getByText(/^导入方式：/).textContent, /导入方式：替换可迁移设置/)
    assert.equal(previewModes.at(-1), 'replace')
    assert.match(screen.getByText(/^设置 plan/).closest('li').textContent, /设置 plan = "pro"/)
    await user.click(screen.getByRole('button', { name: '确认导入' }))
    await waitFor(() => assert.equal(applied.length, 1))
    assert.equal(applied[0].mode, 'replace')
    assert.equal(applied[0].baseSignature, 'sig-1')
    assert.ok(calls.some((call) => call.path === '/describe'))
  })

  it('disables and relabels the primary sync action while management preview is in flight, then shows its diff', async () => {
    const user = userEvent.setup({ document: win.document })
    let releaseSync
    const fixture = managementFixture()
    fixture.recompute()
    const { calls, management } = await mountDom({
      handler: async (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage') return body.action === 'state' ? fixture.state : fixture.state
        if (path === '/sync' && body.dryRun === true) {
          return new Promise((resolve) => { releaseSync = resolve })
        }
        return {}
      },
    })
    await screen.findByText('已获取 43 个模型')
    const button = screen.getByRole('button', { name: '创建 / 更新' })
    await user.click(button)
    await waitFor(() => assert.equal(button.disabled, true))
    assert.equal(button.textContent, '处理中…')
    assert.equal(button.getAttribute('aria-busy'), 'true')
    assert.equal(management.store.getSnapshot().busy, true)
    assert.equal(calls.some((call) => call.path === '/sync'), true)
    const preview = {
      token: 'tok-1',
      diff: { summary: { added: 1, removed: 0, updated: 1 }, added: [{ id: 'new/model', name: 'New Model', route: 'openai' }], removed: [], updated: [{ id: 'alpha/model', name: 'Alpha', route: 'openai', fields: ['contextWindow'], before: { contextWindow: 1000 }, after: { contextWindow: 2000 } }] },
    }
    await act(async () => { releaseSync(reply({ preview, inventory: fixture.state.models })); await settle() })
    await waitFor(() => assert.equal(button.disabled, false))
    assert.equal(button.textContent, '创建 / 更新')
    assert.equal(button.getAttribute('aria-busy'), null)
    assert.ok(await screen.findByRole('heading', { name: '同步预览' }))
    assert.equal(screen.queryByText(/新增 \/ 移除 \/ 更新/), null, 'preview header no longer carries a micro summary line')
    const updatedEntry = screen.getByText(/^更新 \(1\)/).closest('details')
    assert.match(updatedEntry.textContent, /Alpha/)
    assert.ok(updatedEntry.textContent.includes('contextWindow: 1000 → 2000'))
    assert.ok(screen.getByText('New Model'))
  })

  it('shows route-qualified diagnostic choices, localized results, and keeps all notifications behind a clear confirmation', async () => {
    const user = userEvent.setup({ document: win.document })
    const shared = { ...EMPTY_STATE, models: [
      { id: 'shared', name: 'Shared', route: 'openai', published: true, selected: true, preference: {} },
      { id: 'shared', name: 'Shared', route: 'responses', published: true, selected: true, preference: {} },
    ], notifications: Array.from({ length: 31 }, (_, index) => ({ id: `n${index}`, type: 'model', change: 'added', model: `m${index}`, at: Date.now() - index * 1000, read: index !== 0 })) }
    let state = shared
    let holdState = false
    let releaseState = null
    const diagnosed = []
    const { calls, management } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage') {
          if (body.action === 'state') {
            if (holdState) return new Promise((resolve) => { releaseState = () => resolve(state) })
            return state
          }
          if (body.action === 'diagnose') { diagnosed.push(body); return { ok: true, mode: body.mode, model: body.model, status: 200, ms: 42, detail: 'Received a valid diagnostic tool call; no tool was executed.' } }
          if (body.action === 'notifications-clear') { state = { ...state, notifications: [] }; return state }
          if (body.action === 'notifications-read') { state = { ...state, notifications: state.notifications.map((event) => ({ ...event, read: true })) }; return state }
        }
        return state
      },
    })
    await screen.findByText('已获取 43 个模型')
    const accountTab = pageTab(/用量与提醒.*未读通知/)
    assert.match(accountTab.textContent, /1 条未读通知/)
    await user.click(pageTab('模型'))
    const modelSelect = await screen.findByLabelText('诊断模型')
    assert.deepEqual(within(modelSelect).getAllByRole('option').map((option) => option.textContent), ['选择已发布模型', 'Shared · shared · openai', 'Shared · shared · responses'])
    const run = screen.getByRole('button', { name: '开始诊断' })
    assert.equal(run.disabled, true)
    await user.selectOptions(modelSelect, 'responses/shared')
    await user.selectOptions(screen.getByLabelText('诊断类型'), 'tools')
    assert.equal(run.disabled, false)
    await user.click(run)
    const result = await screen.findByText('成功')
    assert.equal(result.closest('.ccg-diagnosis').textContent.includes('工具调用'), true)
    assert.match(result.closest('.ccg-diagnosis').textContent, /Shared · HTTP 200 · 42 ms/)
    assert.match(result.closest('.ccg-diagnosis').textContent, /valid diagnostic tool call/)
    assert.deepEqual({ route: diagnosed[0].route, model: diagnosed[0].model, mode: diagnosed[0].mode }, { route: 'responses', model: 'shared', mode: 'tools' })

    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('ada')
    holdState = true
    await user.click(screen.getByRole('button', { name: '刷新通知' }))
    await waitFor(() => assert.equal(typeof releaseState, 'function'))
    const busyRefresh = screen.getByRole('button', { name: '刷新通知' })
    assert.equal(busyRefresh.getAttribute('aria-busy'), 'true')
    assert.equal(busyRefresh.querySelectorAll('svg').length, 0, 'the refresh icon is replaced, not doubled, while busy')
    assert.equal(busyRefresh.querySelectorAll('.ccg-spinner').length, 1)
    await act(async () => { holdState = false; releaseState(); await settle() })
    await waitFor(() => assert.equal(screen.getByRole('button', { name: '刷新通知' }).getAttribute('aria-busy'), null))
    assert.equal(document.querySelectorAll('.ccg-notificationList li').length, 31, 'no silent 30-item truncation')
    assert.equal(screen.getByText('未读').textContent.trim(), '未读')
    const readAll = screen.getByRole('button', { name: '全部已读' })
    assert.equal(readAll.disabled, false)
    await user.click(readAll)
    await waitFor(() => assert.equal(state.notifications.every((event) => event.read === true), true))
    await waitFor(() => assert.equal(readAll.disabled, true))
    assert.equal(document.querySelector('.ccg-tabBadge'), null, 'the unread badge disappears after marking all notifications read')
    const clearCallsBefore = calls.filter((call) => call.body.action === 'notifications-clear').length
    await user.click(screen.getByRole('button', { name: '清空通知' }))
    assert.equal(calls.filter((call) => call.body.action === 'notifications-clear').length, clearCallsBefore, 'first click only asks for confirmation')
    await waitFor(() => assert.equal(document.activeElement, screen.getByRole('button', { name: '确认清空' })), 'confirmation receives keyboard focus')
    assert.ok(screen.getByRole('button', { name: '确认清空' }))
    await user.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => assert.equal(document.activeElement, screen.getByRole('button', { name: '清空通知' })), 'Cancel restores focus to the clear trigger')
    await user.click(screen.getByRole('button', { name: '清空通知' }))
    await waitFor(() => assert.equal(document.activeElement, screen.getByRole('button', { name: '确认清空' })))
    await user.click(screen.getByRole('button', { name: '确认清空' }))
    await waitFor(() => assert.equal(calls.filter((call) => call.body.action === 'notifications-clear').length, clearCallsBefore + 1))
    await waitFor(() => assert.equal(document.querySelectorAll('.ccg-notificationList li').length, 0))
    assert.ok(screen.getByText(/暂无通知/))
    await waitFor(() => assert.equal(document.activeElement, screen.getByRole('button', { name: '刷新通知' })), 'successful clear moves focus to the remaining refresh action')
    assert.equal(management.store.getSnapshot().data.notifications.length, 0)
    assert.equal(screen.getByRole('button', { name: '全部已读' }).disabled, true)
    assert.equal(screen.getByRole('button', { name: '清空通知' }).disabled, true)
  })

  it('surfaces a manual refresh failure and recovers without adding a duplicate account timestamp', async () => {
    const user = userEvent.setup({ document: win.document })
    let fail = false
    const fixture = managementFixture()
    fixture.recompute()
    await mountDom({ handler: (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return fail ? refusal('state service down') : fixture.state
      return { ...EMPTY_STATE }
    } })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('ada')
    fail = true
    await user.click(screen.getByRole('button', { name: '刷新通知' }))
    assert.ok(await screen.findByText('刷新失败：state service down'))
    fail = false
    await user.click(screen.getByRole('button', { name: '刷新通知' }))
    await waitFor(() => assert.equal(screen.queryByText(/刷新失败/) === null, true))
    assert.equal(screen.queryByText(/^更新于 /), null)
    await user.click(pageTab('模型'))
    assert.equal(screen.queryByText(/^更新于 /), null, 'management pages no longer render a floating update timestamp')
  })

  it('rejects integers outside the safe range locally and localizes the error', async () => {
    for (const scenario of [
      { locale: 'zh', tab: '模型', ready: '已获取 43 个模型', region: '模型列表', label: 'Gamma (gamma/model) 窗口', edit: '编辑', message: /安全范围/ },
      { locale: 'en', tab: 'Models', ready: '43 models available', region: 'Model list', label: 'Gamma (gamma/model) Context', edit: 'Edit', message: /safe integer range/ },
    ]) {
      const fixture = managementFixture()
      fixture.recompute()
      const mounted = await mountDom({ locale: scenario.locale, handler: managementHandler(fixture) })
      const user = userEvent.setup({ document: win.document })
      await screen.findByText(scenario.ready)
      await user.click(pageTab(scenario.tab))
      const region = await screen.findByRole('region', { name: scenario.region })
      const gammaRow = within(region).getByText('Gamma').closest('[data-model-row]')
      await user.click(within(gammaRow).getByText(scenario.edit))
      const input = within(gammaRow).getByLabelText(scenario.label)
      const before = mounted.calls.filter((call) => call.body.action === 'preference').length
      await user.clear(input)
      await user.type(input, '9007199254740992')
      await user.tab()
      const alert = await within(gammaRow).findByRole('alert')
      assert.match(alert.textContent, scenario.message)
      assert.equal(input.getAttribute('aria-invalid'), 'true')
      assert.equal(input.value, '9007199254740992', 'the offending draft stays visible for correction')
      assert.equal(mounted.calls.filter((call) => call.body.action === 'preference').length, before, 'the unsafe integer never reaches the host')
      mounted.view.unmount()
      for (const effect of [...mounted.context.effects].reverse()) { try { effect.dispose?.() } catch { /* disposed */ } }
      cleanup()
    }
  })

  it('keeps the draft and shows a field error when the host refuses a number mutation', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    fixture.recompute()
    let reject = true
    const base = managementHandler(fixture)
    const { calls, management } = await mountDom({
      handler: (path, body) => path === '/manage' && body.action === 'preference' && reject
        ? refusal('context window too large')
        : base(path, body),
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const region = await screen.findByRole('region', { name: '模型列表' })
    const gammaRow = within(region).getByText('Gamma').closest('[data-model-row]')
    await user.click(within(gammaRow).getByText('编辑'))
    const input = within(gammaRow).getByLabelText('Gamma (gamma/model) 窗口')
    await user.clear(input)
    await user.type(input, '8192{Enter}')
    assert.equal(calls.some((call) => call.body.action === 'preference' && call.body.preference.contextWindow === 8192), false, 'Enter commits the field to the draft, not the host')
    await user.click(within(gammaRow).getByRole('button', { name: '保存更改' }))
    const alert = await within(gammaRow).findByText('宿主没有接受这次写入。')
    assert.equal(alert.getAttribute('role'), 'alert')
    assert.equal(input.getAttribute('aria-invalid'), 'true')
    assert.equal(input.value, '8192', 'the refused draft is kept so the reader can retry')
    assert.equal(management.store.getSnapshot().busy, false)
    assert.equal(management.store.getSnapshot().error, 'context window too large')
    assert.ok(calls.some((call) => call.body.action === 'preference' && call.body.preference.contextWindow === 8192))
    // The Host then accepts the retry: the accepted value replaces the draft
    // and the field error goes away.
    reject = false
    const retry = within(await screen.findByRole('region', { name: '模型列表' })).getByLabelText('Gamma (gamma/model) 窗口')
    await user.clear(retry)
    await user.type(retry, '4096{Enter}')
    await user.click(within(within(screen.getByRole('region', { name: '模型列表' })).getByText('Gamma').closest('[data-model-row]')).getByRole('button', { name: '保存更改' }))
    await waitFor(() => assert.equal(management.store.getSnapshot().error, null))
    await waitFor(() => {
      const current = within(screen.getByRole('region', { name: '模型列表' })).getByLabelText('Gamma (gamma/model) 窗口')
      assert.equal(current.value, '4096')
      assert.equal(current.getAttribute('aria-invalid'), null)
      assert.equal(screen.queryByText('宿主没有接受这次写入。') === null, true)
    })
    assert.equal(fixture.state.models.find((model) => model.id === 'gamma/model').preference.contextWindow, 4096)
  })

  it('names a diagnostic result by its reported route, not the first same-id model', async () => {
    const user = userEvent.setup({ document: win.document })
    const state = {
      ...EMPTY_STATE,
      models: [
        { id: 'dual', name: 'OpenAI Dual', route: 'openai', published: true, selected: true, preference: {} },
        { id: 'dual', name: 'Responses Dual', route: 'responses', published: true, selected: true, preference: {} },
      ],
    }
    let reportRoute = 'responses'
    let runs = 0
    let forceQuota = false
    let forceCorrupt = false
    const { management } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage') {
          if (body.action === 'state') return state
          if (body.action === 'diagnose') {
            runs += 1
            if (forceCorrupt) {
              return { ok: false, mode: body.mode, model: body.model, ms: 10, detail: `run-${runs} invalid JSON`,
                route: 'openai', classification: 'stream-corrupt', code: 'stream-corrupt' }
            }
            if (forceQuota) {
              return { ok: false, mode: body.mode, model: body.model, status: 429, ms: 15, detail: `run-${runs} insufficient_quota`,
                route: 'openai', classification: 'quota-exhausted' }
            }
            return {
              ok: true, mode: body.mode, model: body.model, status: 200, ms: 42, detail: `run-${runs}`,
              ...reportRoute === undefined ? {} : { route: reportRoute },
            }
          }
        }
        return state
      },
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const modelSelect = await screen.findByLabelText('诊断模型')
    await user.selectOptions(modelSelect, 'responses/dual')
    const runDiagnosis = () => user.click(screen.getByRole('button', { name: '开始诊断' }))
    const settled = async (detail) => {
      await waitFor(() => assert.ok(document.querySelector('.ccg-diagnosis')?.textContent.includes(detail)))
      return document.querySelector('.ccg-diagnosis')
    }
    await runDiagnosis()
    let panel = await settled('run-1')
    assert.match(panel.textContent, /Responses Dual · HTTP 200 · 42 ms/)
    assert.equal(panel.textContent.includes('OpenAI Dual'), false)
    // Older host: the result carries no route. The model captured when the run
    // started is used, not the openai entry with the same id.
    reportRoute = undefined
    await waitFor(() => assert.equal(management.store.getSnapshot().busy, false))
    await runDiagnosis()
    panel = await settled('run-2')
    assert.match(panel.textContent, /Responses Dual · HTTP 200 · 42 ms/)
    assert.equal(panel.textContent.includes('OpenAI Dual'), false)
    // A Host that explicitly reports the other route is naming that route's
    // model: the reported route wins over the captured selection name.
    reportRoute = 'openai'
    await waitFor(() => assert.equal(management.store.getSnapshot().busy, false))
    await runDiagnosis()
    panel = await settled('run-3')
    assert.match(panel.textContent, /OpenAI Dual · HTTP 200 · 42 ms/)
    assert.equal(panel.textContent.includes('Responses Dual'), false)
    forceQuota = true
    await waitFor(() => assert.equal(management.store.getSnapshot().busy, false))
    await runDiagnosis()
    panel = await settled('run-4')
    assert.match(panel.textContent, /额度耗尽/)
    assert.match(panel.textContent, /HTTP 429 · 15 ms/)
    assert.equal(panel.textContent.includes('被限流'), false)
    forceQuota = false
    forceCorrupt = true
    await waitFor(() => assert.equal(management.store.getSnapshot().busy, false))
    await runDiagnosis()
    panel = await settled('run-5')
    assert.match(panel.textContent, /流损坏/)
    assert.equal(panel.textContent.includes('网络失败'), false)
  })

  it('shows per-model quota burn rate and priced historical usage, and sorts from cheapest or most used', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    Object.assign(fixture.state.models[0], { quotaRate: { kind: 'paid', multiplier: 0.276, baseMultiplier: 0.276, peakMultiplier: 0.552, isPeak: false, peakKnown: true, monthlyValue: 100 } })
    Object.assign(fixture.state.models[1], { quotaRate: { kind: 'paid', multiplier: 1.254, baseMultiplier: 1.254, peakMultiplier: undefined, isPeak: false, peakKnown: false, monthlyValue: 10 } })
    Object.assign(fixture.state.models[2], { quotaRate: { kind: 'paid', multiplier: 0.096, baseMultiplier: 0.096, isPeak: false, peakKnown: false, monthlyValue: 70 } })
    fixture.recompute()
    const base = managementHandler(fixture)
    const { calls } = await mountDom({ handler: (path, body) => path === '/session-usage' ? {
      totals: { totalTokens: 7_000_000 }, pricing: { status: 'estimated', approximate: true },
      gaps: [], coverage: { complete: true }, byModel: [
        { provider: 'commandcode-goat-autosync', model: 'alpha/model', samples: 3, totalTokens: 1_200_000, estimatedCostUsd: 0.4567, unpricedSamples: 0 },
        { provider: 'commandcode-goat-anthropic', model: 'beta/model', samples: 4, totalTokens: 5_000_000, estimatedCostUsd: 1.2345, unpricedSamples: 0 },
        { provider: 'commandcode-goat-responses', model: 'gamma/model', samples: 1, totalTokens: 800_000, estimatedCostUsd: 0.0999, unpricedSamples: 0 },
        { provider: 'other-provider', model: 'beta/model', samples: 99, totalTokens: 999_000_000, estimatedCostUsd: 999, unpricedSamples: 0 },
      ],
    } : base(path, body) })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const region = await screen.findByRole('region', { name: '模型列表' })
    await waitFor(() => assert.ok(within(region).getByText('0.28×', { selector: '[data-ccg-quota-rate]' })))
    const alpha = within(region).getByText('Alpha').closest('[data-model-row]')
    const rate = within(alpha).getByText('0.28×')
    assert.equal(rate.getAttribute('data-tone'), 'info')
    assert.match(rate.getAttribute('title'), /额度消耗倍率 0\.28×[\s\S]*月额度折算 \$100\.00[\s\S]*高峰约 0\.55×/)
    assert.match(within(alpha).getByText('已用 1.2M · ≈ $0.4567').getAttribute('title'), /实际报告的 Token[\s\S]*不是账单实收/)
    assert.match(within(alpha).getByText(/已用 1\.2M/).textContent, /≈ \$0\.4567$/)
    const beta = within(region).getByText('Beta').closest('[data-model-row]')
    assert.ok(within(beta).getByText('1.25×'))
    assert.ok(within(beta).getByText('已用 5.0M · ≈ $1.23'), 'other providers do not inflate Command Code usage')
    assert.ok(calls.some((call) => call.path === '/session-usage' && call.body.scope === 'all'))
    await user.selectOptions(screen.getByLabelText('模型排序'), 'rate')
    assert.deepEqual([...region.querySelectorAll('[data-model-row]')].map((row) => row.getAttribute('data-model-id')), ['gamma/model', 'alpha/model', 'beta/model'])
    await user.selectOptions(screen.getByLabelText('模型排序'), 'usage')
    assert.deepEqual([...region.querySelectorAll('[data-model-row]')].map((row) => row.getAttribute('data-model-id')), ['beta/model', 'alpha/model', 'gamma/model'])
    await user.selectOptions(screen.getByLabelText('模型排序'), 'cost')
    assert.deepEqual([...region.querySelectorAll('[data-model-row]')].map((row) => row.getAttribute('data-model-id')), ['beta/model', 'alpha/model', 'gamma/model'])
  })

  it('keeps model rows off non-model panes, reuses the account scan, and marks a truncated scan as incomplete', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    fixture.recompute()
    const base = managementHandler(fixture)
    const report = {
      totals: { totalTokens: 7_000_000 }, pricing: { status: 'estimated', approximate: true },
      coverage: { complete: false }, gaps: [{ code: 'session-usage-truncated', reason: 'time-budget', skippedSessions: 12 }],
      byModel: [{ provider: 'commandcode-goat-autosync', model: 'alpha/model', samples: 3, totalTokens: 1_200_000, estimatedCostUsd: 0.4567, unpricedSamples: 0 }],
    }
    const { calls } = await mountDom({ handler: (path, body) => path === '/session-usage' ? report : base(path, body) })
    await screen.findByText('已获取 43 个模型')
    const modelRows = () => document.querySelectorAll('[data-ccg-section="models"] [data-model-row]').length
    assert.equal(modelRows(), 0, 'overview does not build thousands of hidden model nodes')
    const accountScans = () => calls.filter((call) => call.path === '/session-usage' && call.body.scope === 'all').length

    await user.click(pageTab('模型'))
    await waitFor(() => assert.equal(modelRows(), 3, 'opening Models mounts the catalog rows'))
    await waitFor(() => assert.match(document.querySelector('[data-ccg-section="models"]').textContent, /部分会话未计入，模型用量为下限。/))
    assert.equal(accountScans(), 1)
    await user.click(pageTab('设置'))
    await waitFor(() => assert.equal(modelRows(), 0, 'leaving Models unmounts the catalog rows'))
    await user.click(pageTab('模型'))
    await waitFor(() => assert.equal(modelRows(), 3))
    assert.equal(accountScans(), 1, 'returning within the freshness window reuses the scan instead of starting another host fan-out')
  })

  it('does not render explanatory prose for a self-explanatory switch or an empty console subtitle', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom()
    await screen.findByText('ada')
    const title = document.querySelector('.ccg-consoleTitle')
    assert.equal(title.textContent, 'Command Code 控制台')
    assert.equal(title.parentElement.querySelector('.ccg-hint'), null, 'no filler sentence under the console title')
    await user.click(pageTab('设置'))
    const control = screen.getByRole('switch', { name: '对话中查询套餐与额度' })
    assert.equal(control.hasAttribute('aria-describedby'), false, 'a self-explanatory label is not described by an empty paragraph')
    assert.equal(control.closest('.ccg-switch').querySelector('.ccg-hint'), null)
  })

  it('shows the spec-v1 empty state with a numbered next-step card, then performs the real catalog refresh', async () => {
    const user = userEvent.setup({ document: win.document })
    const { calls } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, models: [] }
        return {}
      },
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    await screen.findByRole('heading', { name: '模型管理' })
    const empty = await waitFor(() => {
      const node = document.querySelector('[data-ccg-model-empty="no-models"]')
      assert.ok(node)
      return node
    })
    assert.ok(empty.classList.contains('ccg-emptyState'))
    assert.equal(empty.getAttribute('aria-live'), 'polite')
    assert.ok(empty.querySelector('.ccg-emptyIcon svg'))
    assert.equal(empty.querySelector('.ccg-emptyTitle').textContent, '// 还没有可用模型')
    assert.equal(empty.querySelector('.ccg-emptyBody').textContent, '刷新模型目录，或等待首次自动同步。')
    const action = within(empty).getByRole('button', { name: /刷新模型目录/ })
    assert.ok(action.classList.contains('ccg-actionCard'))
    assert.equal(action.classList.contains('ccg-fbBtnPrimary'), false, 'an empty-state next step never competes with the toolbar primary')
    assert.equal(within(action).getByText('[01]').getAttribute('aria-hidden'), 'true')
    await user.click(action)
    await waitFor(() => assert.ok(calls.some((call) => call.path === '/manage' && call.body.action === 'models')))
  })

  it('explains a no-match filter result and restores every model through its own action card', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    fixture.recompute()
    await mountDom({ handler: managementHandler(fixture) })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    await screen.findByRole('heading', { name: '模型管理' })
    const search = screen.getByLabelText('搜索模型')
    await user.type(search, 'zzzz-no-model')
    await waitFor(() => assert.ok(document.querySelector('[data-ccg-model-empty="no-match"]')))
    const empty = document.querySelector('[data-ccg-model-empty="no-match"]')
    assert.equal(empty.querySelector('.ccg-emptyTitle').textContent, '// 没有匹配的模型')
    assert.match(empty.querySelector('.ccg-emptyBody').textContent, /没有匹配的模型，请调整搜索或筛选条件。/)
    const clear = within(empty).getByRole('button', { name: /清除筛选/ })
    assert.equal(clear.classList.contains('ccg-fbBtnPrimary'), false)
    await user.click(clear)
    await waitFor(() => assert.equal(search.value, ''))
    await waitFor(() => assert.equal(document.querySelectorAll('[data-model-row]').length, 3))
    assert.equal(document.querySelector('[data-ccg-model-empty]'), null, 'the empty state disappears as soon as results return')
  })

  it('gives every visible interactive control an accessible name across management views', async () => {
    const user = userEvent.setup({ document: win.document })
    const fixture = managementFixture()
    fixture.recompute()
    await mountDom({ handler: managementHandler(fixture) })
    await screen.findByText('已获取 43 个模型')
    const violations = []
    const audit = (view) => violations.push(...accessibleNameViolations(view))
    audit('概览')
    for (const label of ['模型', '用量与提醒', '设置', '个性化', '概览']) {
      await user.click(pageTab(label))
      audit(label)
    }
    assert.deepEqual(violations, [], `controls without accessible names:\n${violations.join('\n')}`)
  })
})

describe('real React DOM: spec-v1 loading and empty quota feedback', () => {
  it('keeps a pending quota read busy with no false empty state, reveals the neutral skeleton, then removes it on success', async () => {
    let finishUsage
    const pendingUsage = new Promise((resolve) => { finishUsage = resolve })
    await mountDom({
      seat: 'main',
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return pendingUsage
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    await screen.findByRole('heading', { name: 'Command Code 控制台' })
    await waitFor(() => assert.equal(document.querySelector('.ccg-console')?.getAttribute('aria-busy'), 'true'))
    assert.equal(document.querySelector('.ccg-dashboardCard .ccg-emptyState'), null, 'the dashboard does not declare no-data while its read is in flight')
    // jsdom mount can take longer than the 400ms quiet budget on a busy CI
    // machine, so let the real delay elapse (if it has not already) instead of
    // asserting wall-clock absence after the fact. The in-flight empty-state
    // check above and the aria-busy check are the timing-independent claims.
    let line = document.querySelector('.ccg-console .ccg-skeletonLine')
    if (!line) {
      await new Promise((resolve) => setTimeout(resolve, 550))
      await act(async () => { await settle() })
      line = document.querySelector('.ccg-console .ccg-skeletonLine')
    }
    assert.ok(line, 'the neutral skeleton appears after the quiet loading budget')
    assert.equal(line.parentElement.classList.contains('ccg-skeleton'), true)
    assert.equal(line.parentElement.getAttribute('aria-hidden'), 'true')
    await act(async () => { finishUsage(usage()); await settle() })
    await waitFor(() => {
      assert.equal(document.querySelector('.ccg-console .ccg-skeletonLine'), null)
      assert.ok(screen.getByRole('progressbar', { name: '月度额度' }))
    })
  })

  it('shows // title, explanation and an outline retry when the usage read returns no data', async () => {
    await mountDom({
      seat: 'main',
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return null
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    const empty = await waitFor(() => {
      const node = document.querySelector('.ccg-console .ccg-emptyState')
      assert.ok(node)
      return node
    })
    assert.equal(empty.getAttribute('role'), 'status')
    assert.equal(empty.querySelector('.ccg-emptyTitle').textContent, '还没有数据。')
    assert.match(empty.querySelector('.ccg-emptyBody').textContent, /首次成功读取用量后/)
    const retry = within(empty).getByRole('button', { name: /刷新用量/ })
    assert.ok(retry.classList.contains('ccg-actionCard'), 'recovery uses the numbered next-step card from the empty-state pattern')
    assert.equal(retry.classList.contains('ccg-fbBtnPrimary'), false, 'recovery never competes with a filled primary action')
    assert.equal(within(retry).getByText('[01]').getAttribute('aria-hidden'), 'true')
    assert.match(retry.textContent, /重新读取账户额度和各周期窗口/)
  })
})

describe('real React DOM: lazy, visible-only polling', () => {
  it('loads usage only when its panel is visible and stops both cadences while hidden', async (t) => {
    const intervals = []
    t.mock.method(globalThis, 'setInterval', (fn, ms) => {
      const entry = { fn, ms, unref() {} }
      intervals.push(entry)
      return entry
    })
    t.mock.method(globalThis, 'clearInterval', () => {})
    const user = userEvent.setup({ document: win.document })
    const { calls, management } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, notifications: [{ id: 'u', type: 'quota', key: 'balance', value: 1, threshold: 5, at: Date.now(), read: false }] }
        return {}
      },
    })
    await screen.findByText('已获取 43 个模型')
    const usageInterval = intervals.find((entry) => entry.ms === 60_000)
    const managementInterval = intervals.find((entry) => entry.ms === 30_000)
    assert.ok(usageInterval && managementInterval)
    await waitFor(() => assert.ok(calls.some((call) => call.path === '/manage')))
    await waitFor(() => assert.ok(calls.some((call) => call.path === '/usage')), 'status-first overview loads the shared account glance')
    const beforeUsage = calls.filter((call) => call.path === '/usage').length
    assert.equal(beforeUsage, 1)
    await act(async () => { usageInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/usage').length, beforeUsage + 1, 'visible overview dashboard follows the usage cadence')
    await user.click(pageTab(/用量与提醒/))
    await screen.findByText('ada')
    await waitFor(() => assert.ok(calls.filter((call) => call.path === '/usage').length > 0))
    const beforeTick = calls.filter((call) => call.path === '/usage').length
    await act(async () => { usageInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/usage').length, beforeTick + 1, 'visible usage refreshes on cadence')
    const beforeManagement = calls.filter((call) => call.path === '/manage').length
    const beforeDescribe = calls.filter((call) => call.path === '/describe').length
    await act(async () => { managementInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/manage').length, beforeManagement + 1, 'visible management refreshes on cadence')
    assert.equal(calls.filter((call) => call.path === '/describe').length, beforeDescribe, 'routine management polling does not reread status')
    Object.defineProperty(win.document, 'hidden', { configurable: true, value: true })
    const hiddenUsage = calls.filter((call) => call.path === '/usage').length
    const hiddenManagement = calls.filter((call) => call.path === '/manage').length
    await act(async () => { usageInterval.fn(); managementInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/usage').length, hiddenUsage)
    assert.equal(calls.filter((call) => call.path === '/manage').length, hiddenManagement)
    Object.defineProperty(win.document, 'hidden', { configurable: true, value: false })
    await act(async () => { usageInterval.fn(); managementInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/usage').length, hiddenUsage + 1)
    assert.equal(calls.filter((call) => call.path === '/manage').length, hiddenManagement + 1)
    assert.equal(management.store.getSnapshot().data.notifications[0].id, 'u')
  })

  it('keeps the management cadence alive when the first matching node is hidden and a later one is visible', async (t) => {
    const user = userEvent.setup({ document: win.document })
    const intervals = []
    t.mock.method(globalThis, 'setInterval', (fn, ms) => {
      const entry = { fn, ms, unref() {} }
      intervals.push(entry)
      return entry
    })
    t.mock.method(globalThis, 'clearInterval', () => {})
    const { calls } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        return {}
      },
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('模型'))
    const interval = intervals.find((entry) => entry.ms === 30_000)
    const visible = document.querySelector('[data-ccg-management]')
    assert.ok(visible)
    const hiddenFirst = document.createElement('div')
    hiddenFirst.setAttribute('data-ccg-management', '')
    hiddenFirst.hidden = true
    document.body.prepend(hiddenFirst)
    assert.equal(document.querySelector('[data-ccg-management]'), hiddenFirst, 'the hidden node is the first querySelector match')
    const count = () => calls.filter((call) => call.path === '/manage' && call.body.action === 'state').length
    const before = count()
    await act(async () => { interval.fn(); await settle() })
    assert.equal(count(), before + 1, 'a later visible instance keeps the cadence alive')
    // Swap which instance is visible: the formerly hidden first node now
    // answers while the original node is hidden.
    visible.hidden = true
    hiddenFirst.hidden = false
    await act(async () => { interval.fn(); await settle() })
    assert.equal(count(), before + 2, 'the first node is polled once it becomes visible')
    hiddenFirst.remove()
  })

  it('checks updates through the host plugin manager and updates to the latest compatible version in one click', async () => {
    const user = userEvent.setup({ document: win.document })
    const pending = []
    const { calls, context } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'host-update-state') return new Promise((resolve) => { pending.push(['state', resolve]) })
        if (path === '/manage' && body.action === 'host-update-apply') return new Promise((resolve) => { pending.push(['apply', resolve]) })
        return {}
      },
    })
    await screen.findByText('ada')
    const before = structuredClone(context.scopeValue)
    await user.click(pageTab('设置'))
    await screen.findByRole('heading', { name: '插件更新' })
    const section = document.querySelector('[data-ccg-section="update"]')
    const host = section.querySelector('[data-ccg-host-update]')
    assert.ok(host)
    assert.equal(host.getAttribute('data-ccg-host-update-state'), 'idle')
    assert.equal(host.querySelector('.ccg-updateVersion').textContent, 'v0.8.3')
    assert.doesNotMatch(section.textContent, /通过 DSH 官方插件管理从 npm 检查并安装最新兼容版本/)
    assert.equal(section.querySelectorAll('[data-ccg-update-release],[data-ccg-update-download],select').length, 0)
    assert.equal(screen.queryByRole('button', { name: '检查 npm 更新' }), null)

    await user.click(within(host).getByRole('button', { name: '检查更新' }))
    await waitFor(() => assert.equal(pending.length, 1))
    assert.equal(pending[0][0], 'state')
    await waitFor(() => assert.equal(host.getAttribute('data-ccg-host-update-state'), 'loading'))
    assert.equal(within(host).getByRole('button', { name: '正在检查更新…' }).disabled, true)
    pending.shift()[1]({
      available: true, name: '@plocr/dsh-commandcode', currentVersion: '0.8.3', installedVersion: '0.8.3', source: 'registry',
      versions: [
        { version: '0.9.1', tags: ['latest'], prerelease: false, compatible: true },
        { version: '0.9.0', tags: [], prerelease: false, deprecated: 'old build', compatible: true },
        { version: '0.8.9', tags: [], prerelease: true, incompatible: true, compatible: false },
      ],
      noUpdates: false, checkedAt: new Date().toISOString(),
    })
    await waitFor(() => assert.equal(host.getAttribute('data-ccg-host-update-state'), 'available'))
    assert.match(host.textContent, /发现新版本 v0\.9\.1/)
    assert.match(host.textContent, /宿主已安装 v0\.8\.3/)
    assert.equal(host.querySelector('select'), null, 'no version dropdown: one click updates to the latest compatible version')
    const apply = within(host).getByRole('button', { name: '更新到 v0.9.1' })
    assert.equal(apply.disabled, false)
    await user.click(apply)
    await waitFor(() => assert.equal(pending.length, 1))
    assert.equal(pending[0][0], 'apply')
    assert.deepEqual(calls.filter((call) => call.body?.action === 'host-update-apply').map((call) => call.body.version), ['0.9.1'])
    await waitFor(() => assert.equal(within(host).getByRole('button', { name: '正在更新到 v0.9.1…' }).disabled, true))
    pending.shift()[1]({
      ok: true, from: '0.8.3', to: '0.9.1', step: 'install', application: 'restart-required',
      restartRequired: true, cancelled: false, restored: false, warnings: [],
    })
    await waitFor(() => assert.match(host.textContent, /已更新到 v0\.9\.1/))
    assert.match(host.textContent, /需要重启 DSH 后生效/)
    assert.equal(calls.filter((call) => call.body?.action === 'host-update-state').length, 1)
    assert.equal(calls.some((call) => call.body?.action === 'check-update'), false)
    assert.deepEqual(context.scopeValue.value, before.value)
  })

  it('reports up-to-date and non-registry update states cleanly', async () => {
    const user = userEvent.setup({ document: win.document })
    let mode = 'current'
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'host-update-state') return mode === 'current'
          ? { available: true, name: '@plocr/dsh-commandcode', installedVersion: '0.8.3', versions: [], noUpdates: true, checkedAt: new Date().toISOString() }
          : { available: false, name: '@plocr/dsh-commandcode', installedVersion: null, versions: [], reason: 'not-registry-install' }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const host = document.querySelector('[data-ccg-section="update"] [data-ccg-host-update]')
    await user.click(within(host).getByRole('button', { name: '检查更新' }))
    await waitFor(() => assert.equal(host.getAttribute('data-ccg-host-update-state'), 'current'))
    assert.match(host.textContent, /已是最新版本 v0\.8\.3/)
    mode = 'non-registry'
    await user.click(within(host).getByRole('button', { name: '检查更新' }))
    await waitFor(() => assert.equal(host.getAttribute('data-ccg-host-update-state'), 'unavailable'))
    assert.match(host.textContent, /当前不是 npm Registry 安装/)
  })

  it('shows ZDR inside Settings → Access & privacy, saves the switch and edits model overrides with validation', async () => {
    const user = userEvent.setup({ document: win.document })
    let zdr = { enabled: false, exceptions: {}, status: 'off', capability: 'unknown' }
    let rejectZdrSave = false
    const zdrOptionCalls = () => calls.filter((call) => call.body?.action === 'options' && call.body.options.zdrModelExceptions !== undefined)
    const { calls } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, zdr: { enabled: zdr.enabled, exceptions: zdr.exceptions } }
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, zdr }
        if (path === '/manage' && body.action === 'options') {
          if (body.options.zdrModelExceptions !== undefined) {
            if (rejectZdrSave) return refusal('host rejects ZDR exceptions')
            zdr = { ...zdr, exceptions: body.options.zdrModelExceptions }
          }
          if (body.options.zdrEnabled !== undefined) {
            zdr = { ...zdr, enabled: body.options.zdrEnabled, status: body.options.zdrEnabled ? 'on' : 'off' }
          }
          return { ...EMPTY_STATE, zdr }
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('用量与提醒'))
    const section = document.querySelector('[data-ccg-section="zdr"]')
    assert.ok(section)
    assert.equal(section.hidden, true, 'privacy leaves the usage page')
    await user.click(pageTab('设置'))
    await waitFor(() => assert.equal(section.hidden, false))
    assert.match(section.textContent, /访问与隐私/)
    const toggle = within(section).getByRole('switch', { name: '零数据保留（ZDR）' })
    assert.equal(toggle.getAttribute('aria-checked'), 'false')
    assert.match(section.textContent, /默认关闭。开启后请求携带 x-cmd-zdr；可能更贵，上游拒绝时不会自动重试/)
    assert.equal(within(section).queryByRole('checkbox'), null)

    await user.click(toggle)
    await waitFor(() => assert.equal(toggle.getAttribute('aria-checked'), 'true'))
    assert.equal(section.querySelector('[data-ccg-zdr-status]').getAttribute('data-ccg-zdr-status'), 'on')
    assert.deepEqual(calls.filter((call) => call.body?.action === 'options' && call.body.options.zdrEnabled !== undefined)
      .map((call) => call.body.options.zdrEnabled), [true])

    const advanced = section.querySelector('[data-ccg-zdr-advanced]')
    assert.equal(advanced.getAttribute('aria-expanded'), 'false')
    await user.click(advanced)
    assert.equal(advanced.getAttribute('aria-expanded'), 'true')
    const editorWrap = section.querySelector('[data-ccg-zdr-editor]')
    assert.ok(editorWrap.id, 'the expanded editor has an id for aria-controls')
    assert.equal(advanced.getAttribute('aria-controls'), editorWrap.id)
    const editor = await waitFor(() => {
      const node = section.querySelector('[data-ccg-zdr-exceptions]')
      assert.ok(node)
      return node
    })
    assert.equal(editor.value, '')
    await user.type(editor, 'vendor/model=on\nbad line')
    await user.click(within(section).getByRole('button', { name: '保存模型例外' }))
    assert.ok(await within(section).findByRole('alert'))
    assert.match(within(section).getByRole('alert').textContent, /格式错误/)
    assert.equal(zdrOptionCalls().length, 0, 'an invalid line never reaches the host')

    await user.clear(editor)
    await user.type(editor, 'vendor/model=on=off')
    await user.click(within(section).getByRole('button', { name: '保存模型例外' }))
    assert.match((await within(section).findByRole('alert')).textContent, /格式错误/)
    assert.equal(zdrOptionCalls().length, 0, 'an extra equals sign is not reinterpreted as part of the key')

    await user.clear(editor)
    await user.type(editor, 'vendor/model=on\nvendor/model=off')
    await user.click(within(section).getByRole('button', { name: '保存模型例外' }))
    assert.match((await within(section).findByRole('alert')).textContent, /格式错误/)
    assert.equal(zdrOptionCalls().length, 0, 'duplicate model keys are rejected instead of silently overwriting')

    await user.clear(editor)
    await user.type(editor, 'vendor/other=off')
    rejectZdrSave = true
    await user.click(within(section).getByRole('button', { name: '保存模型例外' }))
    const hostRefusal = await within(section).findByRole('alert')
    assert.match(hostRefusal.textContent, /host rejects ZDR exceptions|保存失败/)
    assert.equal(editor.value, 'vendor/other=off', 'the refused draft stays editable')
    assert.equal(section.querySelector('[data-ccg-zdr-saved]'), null)
    assert.equal(zdrOptionCalls().length, 1)
    rejectZdrSave = false

    await user.clear(editor)
    await user.type(editor, 'vendor/model=on\nvendor/other=off')
    await user.click(within(section).getByRole('button', { name: '保存模型例外' }))
    await waitFor(() => assert.ok(section.querySelector('[data-ccg-zdr-saved]')))
    assert.equal(zdrOptionCalls().length, 2)
    assert.deepEqual(zdrOptionCalls().at(-1).body.options.zdrModelExceptions, { 'vendor/model': 'on', 'vendor/other': 'off' })
    assert.equal(editor.value, 'vendor/model=on\nvendor/other=off')
    assert.equal(within(section).getByRole('button', { name: '保存模型例外' }).disabled, true)
  })

  it('shows Go experimental consent only for a Go account, requires explicit acceptance, and exposes kill switch controls', async () => {
    const user = userEvent.setup({ document: win.document })
    let go = {
      visible: true, allowed: false, registered: false, killSwitch: false,
      needsConsent: true, needsReconsent: false, reason: 'consent-required',
      modelCatalogReady: true, registrationError: null,
      versions: { consentVersion: '1', implementationVersion: '1', headerVersion: '1.100.3' },
      account: { kind: 'go', isGo: true },
    }
    const calls = []
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'go-compat') {
          calls.push(body)
          if (body.op === 'status') return { go }
          if (body.op === 'enable') {
            assert.equal(body.accepted, true)
            go = { ...go, allowed: true, registered: true, needsConsent: false, reason: 'allowed' }
          } else if (body.op === 'disable') {
            go = { ...go, allowed: false, registered: false, needsConsent: true, reason: 'consent-required' }
          } else if (body.op === 'kill-switch') {
            go = body.enabled === true
              ? { ...go, killSwitch: true, allowed: false, registered: false, reason: 'kill-switch' }
              : { ...go, killSwitch: false, allowed: false, registered: false, needsConsent: true, reason: 'consent-required' }
          }
          return { go }
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    await screen.findByRole('heading', { name: 'Go 档位实验兼容（非官方）' })
    const section = document.querySelector('[data-ccg-section="goCompat"]')
    assert.ok(section)
    assert.equal(section.hidden, false)
    assert.doesNotMatch(section.textContent, /官方只允许在 Command Code 自家的 CLI/, 'settings keeps the consent prompt concise and puts detail in the consent dialog')
    assert.doesNotMatch(section.textContent, /可能随时失效，并可能导致账号受限或封禁/)
    assert.equal(within(section).getByRole('button', { name: '同意并启用' }).disabled, true)
    const consent = within(section).getByRole('checkbox', { name: /我已知晓这是非官方兼容/ })
    assert.equal(consent.checked, false, 'consent is never pre-checked')
    await user.click(consent)
    const enable = within(section).getByRole('button', { name: '同意并启用' })
    assert.equal(enable.disabled, false)
    await user.click(enable)
    await waitFor(() => assert.equal(section.querySelector('[data-ccg-go-status]').textContent, '实验兼容已启用'))
    assert.deepEqual(calls.filter((call) => call.op === 'enable').map((call) => call.accepted), [true])
    assert.doesNotMatch(section.textContent, /host provider 路由已注册/)
    assert.equal(section.querySelector('[data-ccg-go-status]').getAttribute('title'), 'host provider 路由已注册。')

    await user.click(within(section).getByRole('button', { name: '立即停用（Kill Switch）' }))
    await waitFor(() => assert.match(section.textContent, /Kill Switch 已开启/))
    assert.deepEqual(calls.filter((call) => call.op === 'kill-switch').map((call) => call.enabled), [true])
    assert.equal(section.querySelector('[data-ccg-go-status]').textContent, '实验兼容已停用')
    await user.click(within(section).getByRole('button', { name: '解除 Kill Switch（不恢复同意）' }))
    await waitFor(() => assert.match(section.textContent, /尚未配置经验证的 Go 模型目录|同意并启用/))
    assert.deepEqual(calls.filter((call) => call.op === 'kill-switch').map((call) => call.enabled), [true, false])
    assert.equal(section.querySelector('[data-ccg-go-status]').textContent, '实验兼容已停用')
    const afterReleaseConsent = within(section).getByRole('checkbox', { name: /我已知晓这是非官方兼容/ })
    assert.equal(afterReleaseConsent.checked, false, 'releasing the kill switch does not restore consent')
  })

  it('automatically opens the Go compatibility consent prompt when a Go subscription is detected', async () => {
    const user = userEvent.setup({ document: win.document })
    let go = {
      visible: true, allowed: false, registered: false, killSwitch: false,
      needsConsent: true, needsReconsent: false, reason: 'consent-required',
      modelCatalogReady: true, registrationError: null,
      versions: { consentVersion: '1', implementationVersion: '1', headerVersion: '1.100.3' },
      account: { kind: 'go', isGo: true, planId: 'individual-go-v1' },
    }
    const calls = []
    const goSubscription = { plan: 'go', title: 'Go', source: 'personal', activePlanKnown: true, tierKnown: true }
    await mountDom({
      seat: 'sidebar.footer.action', extra: { wide: true },
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, plan: 'go', subscription: goSubscription }
        if (path === '/usage') return usage({ subscription: goSubscription })
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'go-compat') {
          calls.push(body)
          if (body.op === 'status') return { go }
          if (body.op === 'enable') {
            assert.equal(body.accepted, true)
            go = { ...go, allowed: true, registered: true, needsConsent: false, reason: 'allowed' }
            return { go }
          }
        }
        return {}
      },
    })
    const dialog = await screen.findByRole('dialog', { name: '检测到 Go 订阅' })
    assert.ok(dialog.closest('[data-ccg-go-prompt] .ccg-root.ccg-goPromptRoot'),
      'global prompt brings the theme-token and scoped control styles with it')
    assert.match(dialog.textContent, /已检测到订阅：individual-go-v1/)
    assert.match(dialog.textContent, /请求会以官方 CLI 身份发送/)
    assert.match(dialog.textContent, /默认模型与旧会话从旧档位路由自动切换为 Go/)
    const consent = within(dialog).getByRole('checkbox', { name: /我已知晓这是非官方兼容/ })
    assert.equal(consent.checked, false, 'consent is never pre-checked')
    const enable = within(dialog).getByRole('button', { name: '同意并启用' })
    assert.equal(enable.disabled, true)
    await user.click(consent)
    assert.equal(enable.disabled, false)
    await user.click(enable)
    await waitFor(() => assert.equal(screen.queryByRole('dialog', { name: '检测到 Go 订阅' }), null))
    assert.equal(calls.filter((call) => call.op === 'enable').length, 1)
    assert.equal(calls.filter((call) => call.op === 'status').length >= 1, true)
  })

  it('auto-imports the current account, adds a backup from only its API key, and groups accounts by plan', async () => {
    const user = userEvent.setup({ document: win.document })
    const calls = []
    const secret = 'sk-pool-backup-never-echo'
    let accounts = []
    let enabled = false
    let registered = false
    let reason = 'disabled'
    let activePlan = 'go'
    const poolView = () => ({
      multiAccount: {
        enabled, registered, reason, routeId: 'commandcode-pool', activePlan,
        currentAccountId: accounts.find((account) => account.current === true)?.id ?? null, accounts,
      },
    })
    const backupUsage = {
      account: { userName: 'backup-user' },
      plan: { name: 'GOAT', tier: 'goat', tierKnown: true, activePlanKnown: true },
      credits: {
        monthlyCredits: 40, purchasedCredits: 0, freeCredits: 0,
        fiveHour: { used: 2, cap: 14, usedKnown: true, capKnown: true, remaining: 12, resetAt: Date.now() + 600000 },
        weekly: { used: 10, cap: 35, usedKnown: true, capKnown: true, remaining: 25, resetAt: Date.now() + 3600000 },
      },
      monthly: { known: true, used: 30, remaining: 40, usedPercent: 42.86, cap: 70 },
      fetchedAt: new Date().toISOString(),
    }
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'account-pool') {
          calls.push(body)
          if (body.op === 'usage' || body.op === 'status') {
            return poolView()
          } else if (body.op === 'import-current') {
            if (!accounts.some((account) => account.credentialRef === 'COMMANDCODE_API_KEY')) {
              accounts = [{
                id: 'primary', label: 'Current', credentialRef: 'COMMANDCODE_API_KEY',
                priority: 0, enabled: true, modelRules: '*', status: { state: 'ready' },
                accountPlan: 'go', current: true,
                usage: {
                  account: { userName: 'current-user' },
                  plan: { name: 'Go', tier: 'go', tierKnown: true, activePlanKnown: true },
                  credits: {
                    monthlyCredits: 10, purchasedCredits: 0, freeCredits: 0,
                    fiveHour: { used: 0.1, cap: 3, usedKnown: true, capKnown: true, remaining: 2.9, resetAt: Date.now() + 600000 },
                    weekly: { used: 0.2, cap: 6, usedKnown: true, capKnown: true, remaining: 5.8, resetAt: Date.now() + 3600000 },
                  },
                  monthly: { known: true, used: 1, remaining: 9, usedPercent: 10, cap: 10 },
                },
              }]
              enabled = true
              registered = true
              reason = 'active'
            }
          } else if (body.op === 'add-account') {
            accounts = [...accounts, {
              id: 'backup-1', label: 'Plocr', credentialRef: 'COMMANDCODE_ACCOUNT_1_API_KEY',
              priority: 1, enabled: true, modelRules: '*', status: { state: 'ready' },
              accountPlan: 'goat', current: false, usage: backupUsage,
            }]
            enabled = true
            registered = true
            reason = 'active'
          }
          return poolView()
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-section="accountPool"]')
      assert.ok(node)
      return node
    })
    await user.click(section.querySelector('details > summary'))
    await waitFor(() => assert.ok(section.querySelector('[data-ccg-account-id="primary"]')))
    const field = (name) => section.querySelector(`[data-ccg-account-input="${name}"]`)
    await user.type(field('apiKey'), secret)
    await user.click(section.querySelector('[data-ccg-account-add]'))
    await waitFor(() => assert.ok(section.querySelector('[data-ccg-account-id="backup-1"]')))
    const backupAdd = calls.find((call) => call.op === 'add-account')
    assert.equal(backupAdd.apiKey, secret)
    assert.equal('account' in backupAdd, false, 'the UI sends only the API key')
    assert.equal(calls.some((call) => call.op === 'save-credential'), false)
    assert.equal(calls.some((call) => call.op === 'set-enabled'), false, 'no separate enable step is required')
    assert.equal(calls.some((call) => call.op === 'add'), false, 'no separate add-current step is required')
    assert.equal(calls.filter((call) => call.op === 'import-current').length >= 1, true)
    assert.equal(section.textContent.includes(secret), false, 'the write-only key never returns to the DOM')
    assert.equal(field('apiKey').value, '')
    assert.equal(section.querySelector('[data-ccg-account-input="label"]'), null)
    assert.ok(section.querySelector('[data-ccg-account-group="go"]'))
    assert.ok(section.querySelector('[data-ccg-account-group="goat"]'))
    assert.ok(section.querySelector('[data-ccg-account-id="primary"] [data-ccg-account-current]'))
    const backupRow = section.querySelector('[data-ccg-account-id="backup-1"]')
    assert.equal(backupRow.querySelector('[data-ccg-account-current]'), null)
    assert.match(backupRow.textContent, /GOAT/)
    assert.match(backupRow.textContent, /backup-user/)
    assert.ok(backupRow.querySelector('[data-ccg-account-quota="fiveHour"]'))
    assert.ok(backupRow.querySelector('[data-ccg-account-quota="weekly"]'))
    assert.ok(backupRow.querySelector('[data-ccg-account-quota="monthly"]'))
  })

  it('groups accounts by plan in the top multi-account selector and switches groups without summing quotas', async () => {
    const user = userEvent.setup({ document: win.document })
    const calls = []
    let activePlan = 'go'
    let currentId = 'primary'
    const accountUsage = (userName, credits, percentage) => ({
      account: { userName },
      plan: { name: 'Go', tier: 'go', tierKnown: true, activePlanKnown: true },
      credits: {
        monthlyCredits: credits,
        fiveHour: { used: 1, cap: 10, usedKnown: true, capKnown: true, remaining: 9 },
        weekly: { used: 1, cap: 10, usedKnown: true, capKnown: true, remaining: 9 },
      },
      monthly: { known: true, used: percentage, usedPercent: percentage, remaining: 100 - percentage, cap: 100 },
    })
    const baseAccounts = [
      {
        id: 'primary', label: 'Primary', credentialRef: 'COMMANDCODE_API_KEY', priority: 0,
        enabled: true, modelRules: '*', status: { state: 'ready' }, accountPlan: 'go',
        usage: accountUsage('primary-user', 10, 10),
      },
      {
        id: 'plocr', label: 'Plocr', credentialRef: 'COMMANDCODE_ACCOUNT_1_API_KEY', priority: 1,
        enabled: true, modelRules: '*', status: { state: 'ready' }, accountPlan: 'goat',
        usage: {
          ...accountUsage('plocr-user', 40, 50),
          plan: { name: 'GOAT', tier: 'goat', tierKnown: true, activePlanKnown: true },
        },
      },
    ]
    const poolView = () => ({
      multiAccount: {
        enabled: true, registered: true, reason: 'active', routeId: 'commandcode-pool',
        activePlan, currentAccountId: currentId,
        accounts: baseAccounts.map((account) => ({ ...account, current: account.id === currentId })),
      },
    })
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'account-pool') {
          calls.push(body)
          if (body.op === 'select') {
            currentId = body.id
            activePlan = body.id === 'plocr' ? 'goat' : 'go'
            const result = poolView()
            result.multiAccount.modelSwitch = { from: 'vendor/missing', to: 'vendor/b', changed: true }
            return result
          }
          return poolView()
        }
        return {}
      },
    })
    const trigger = await screen.findByText('多账户 · Primary')
    const callsBeforeOpen = calls.length
    await user.click(trigger.closest('summary'))
    const details = document.querySelector('[data-ccg-account-selector]')
    await waitFor(() => assert.equal(details.open, true))
    assert.equal(calls.length, callsBeforeOpen, 'opening the account selector does not start a refresh')
    const menu = await waitFor(() => {
      const node = document.querySelector('.ccg-accountSwitchMenu')
      assert.ok(node)
      return node
    })
    assert.ok(menu.querySelector('[data-ccg-account-group="go"]'))
    assert.ok(menu.querySelector('[data-ccg-account-select="primary"]'))
    assert.ok(menu.querySelector('[data-ccg-account-select="plocr"]'))
    const primaryItem = menu.querySelector('[data-ccg-account-select="primary"]')
    const goatItem = menu.querySelector('[data-ccg-account-select="plocr"]')
    assert.match(primaryItem.textContent, /10%/)
    assert.match(goatItem.textContent, /50%/)
    assert.doesNotMatch(goatItem.textContent, /60%/, 'the selector shows per-account quota, not a sum')
    await user.click(document.querySelector('.ccg-consoleTitle'))
    await waitFor(() => assert.equal(details.open, false), 'clicking outside closes the account selector')
    await user.click(trigger.closest('summary'))
    await waitFor(() => assert.equal(details.open, true))
    await user.keyboard('{Escape}')
    await waitFor(() => assert.equal(details.open, false), 'Escape closes the account selector')
    assert.equal(document.activeElement, trigger.closest('summary'))
    await user.click(trigger.closest('summary'))
    await waitFor(() => assert.equal(details.open, true))
    await waitFor(() => assert.equal(goatItem.disabled, false))
    await user.click(goatItem)
    await waitFor(() => assert.equal(calls.some((call) => call.op === 'select' && call.id === 'plocr'), true))
    await waitFor(() => assert.ok(screen.getByText(/当前账号：Plocr · GOAT/)))
    assert.match(screen.getByText(/当前账号：Plocr · GOAT/).textContent, /模型已切到 vendor\/b/)
    await screen.findByText('多账户 · Plocr')
  })

  it('marks the page for duplicate-provider hiding only while the host reports pooled routing active', async () => {
    let active = true
    const mounted = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') {
          return {
            ...DESCRIBE,
            multiAccount: { enabled: active, registered: active, active },
          }
        }
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'account-pool') {
          return {
            multiAccount: {
              enabled: active, registered: active, reason: active ? 'active' : 'disabled',
              activePlan: 'go', accounts: [], currentAccountId: null,
            },
          }
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await waitFor(() => assert.equal(document.body.classList.contains('ccg-multi-account-active'), true))
    active = false
    await mounted.actions.refreshStatus()
    await waitFor(() => assert.equal(document.body.classList.contains('ccg-multi-account-active'), false))
  })

  it('shows the current peak/off-peak pricing window and countdown on the overview', async () => {
    const now = Date.now()
    const stateWithPeak = {
      ...EMPTY_STATE,
      plan: 'go',
      pricingContext: { capturedAt: now, stale: false, ageDays: 0, staleAfterDays: 14 },
      models: [{
        id: 'vendor/a', route: 'go', name: 'Vendor A', selected: true, published: true,
        peak: { isPeak: true, peakSchedule: 'peak', nextPeakChangeAt: now + 45 * 60 * 1000 },
        pricing: { peak: { windows: '01–04 & 06–10 UTC, Mon–Fri' } },
      }],
    }
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return stateWithPeak
        return {}
      },
    })
    await screen.findByText('ada')
    const strip = await waitFor(() => {
      const node = document.querySelector('[data-ccg-peak-status]')
      assert.ok(node)
      return node
    })
    assert.equal(strip.getAttribute('data-ccg-peak-status'), 'peak')
    assert.match(strip.textContent, /峰谷价格/)
    assert.match(strip.textContent, /当前高峰价/)
    assert.match(strip.getAttribute('title'), /高峰时段：\d{2}:\d{2}–\d{2}:\d{2} & \d{2}:\d{2}–\d{2}:\d{2}/)
    assert.match(strip.getAttribute('title'), /本地时间/)
    assert.doesNotMatch(strip.getAttribute('title'), /01–04 & 06–10 UTC, Mon–Fri/)
    assert.match(strip.textContent, /距离恢复非高峰价约/)
  })

  it('shows compact peak/off-peak badges on the sidebar card and composer mini pill', async () => {
    const now = Date.now()
    const stateWithPeak = {
      ...EMPTY_STATE,
      plan: 'go',
      models: [{
        id: 'vendor/a', route: 'go', name: 'Vendor A', selected: true, published: true,
        peak: { isPeak: true, peakSchedule: 'peak', nextPeakChangeAt: now + 45 * 60 * 1000 },
        pricing: { peak: { windows: '01–04 & 06–10 UTC, Mon–Fri' } },
      }],
    }
    const handler = (path, body) => {
      if (path === '/describe') return DESCRIBE
      if (path === '/usage') return usage()
      if (path === '/manage' && body.action === 'state') return stateWithPeak
      return {}
    }
    await mountDom({ seat: 'sidebar.footer.action', extra: { wide: true }, handler })
    const sidebar = await waitFor(() => {
      const node = document.querySelector('[data-ccg-widget-peak="sidebar"]')
      assert.ok(node)
      return node
    })
    assert.equal(sidebar.textContent, '高峰')
    assert.equal(sidebar.getAttribute('data-peak'), 'peak')
    assert.match(sidebar.getAttribute('title'), /本地时间/)
    assert.doesNotMatch(sidebar.getAttribute('title'), /UTC, Mon–Fri/)
    cleanup()
    await mountDom({ seat: 'conversation.composer.dock', handler })
    const mini = await waitFor(() => {
      const node = document.querySelector('[data-ccg-widget-peak="mini"]')
      assert.ok(node)
      return node
    })
    assert.equal(mini.textContent, '峰')
    assert.equal(mini.getAttribute('data-peak'), 'peak')
    assert.match(mini.getAttribute('title'), /本地时间/)
  })

  it('replaces the shared DSH search provider from Settings and disables unavailable providers', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: false, enableUsageTool: true, onboardingCompleted: true },
      user: {}, base: {}, revision: 1,
    }
    const calls = []
    let status = {
      registered: true, enabled: false, rawWebSearch: false, goDisabled: false, plan: 'goat',
      selected: undefined, configured: undefined,
      providers: [
        { id: 'commandcode', title: 'Command Code', available: false },
        { id: 'deepseek-search-api', title: 'DeepSeek Search API', available: true },
        { id: 'deepseek-official', title: 'DeepSeek official', available: false },
      ],
    }
    await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'web-search') {
          calls.push(structuredClone(body))
          if (body.op === 'set-provider') {
            status = {
              ...status, configured: body.provider || undefined, selected: body.provider || undefined,
              enabled: body.provider === 'commandcode', rawWebSearch: body.provider === 'commandcode',
            }
          }
          return { search: status }
        }
        return {}
      },
    })
    await screen.findByText('ada')
    assert.equal(screen.queryByRole('dialog'), null, 'settings work no longer depends on completing the guide')
    await user.click(pageTab('设置'))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-section="search"]')
      assert.ok(node)
      return node
    })
    const select = within(section).getByRole('combobox', { name: '搜索提供方' })
    await waitFor(() => assert.equal(select.disabled, false))
    assert.equal(within(select).getByRole('option', { name: 'Command Code 搜索' }).disabled, false)
    assert.equal(within(select).getByRole('option', { name: 'DeepSeek Search API' }).disabled, false)
    assert.equal(within(select).getByRole('option', { name: /DeepSeek 服务端搜索.*不可用/ }).disabled, true)
    await user.selectOptions(select, 'deepseek-search-api')
    await waitFor(() => assert.equal(calls.some((call) => call.op === 'set-provider' && call.provider === 'deepseek-search-api'), true))
    await waitFor(() => assert.ok(within(section).getByText('已更新。')))
    assert.equal(calls.some((call) => call.op === 'status'), true)
  })

  it('allows selecting Command Code search from Settings on the Go route when enabled', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: {
        plan: 'go', webSearch: true, autoSync: true, enableUsageTool: true,
        showSidebarQuota: true, showComposerQuota: true, dashboardStyle: 'terminal', onboardingCompleted: true,
      },
      user: {}, base: {}, revision: 1,
    }
    const calls = []
    await mountDom({
      acceptWrites: true, scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'web-search') {
          calls.push(structuredClone(body))
          return {
            search: {
              registered: true, enabled: true, rawWebSearch: true, plan: 'go',
              selected: undefined, configured: undefined,
              providers: [
                { id: 'commandcode', title: 'Command Code', available: true },
                { id: 'deepseek-search-api', title: 'DeepSeek Search API', available: true },
              ],
            },
          }
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-section="search"]')
      assert.ok(node)
      return node
    })
    const select = within(section).getByRole('combobox', { name: '搜索提供方' })
    await waitFor(() => assert.equal(select.disabled, false))
    const option = within(select).getByRole('option', { name: 'Command Code 搜索' })
    assert.equal(option.disabled, false)
    assert.doesNotMatch(section.textContent, /Go 不可用|Go 路由不能使用/)
    await user.selectOptions(select, 'commandcode')
    await waitFor(() => assert.equal(calls.some((call) => call.op === 'set-provider' && call.provider === 'commandcode'), true))
  })

  it('hides standard pi-ai-only settings on Go and keeps shared adapter settings', async () => {
    const user = userEvent.setup({ document: win.document })
    const goSubscription = { plan: 'go', title: 'Go', source: 'personal', activePlanKnown: true, tierKnown: true }
    const goScope = {
      value: {
        plan: 'go', webSearch: false, autoSync: true, autoSyncIntervalMs: 21_600_000,
        autoEnableNewModels: true, resilientModelRetries: true, pruneOtherPlans: true,
        includeReasoningEfforts: true, enableUsageTool: true, zdrEnabled: false,
        onboardingCompleted: true,
      },
      user: {}, base: {}, revision: 1,
    }
    await mountDom({
      scopeValue: goScope,
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, plan: 'go', subscription: goSubscription }
        if (path === '/usage') return usage({ subscription: goSubscription, plan: { name: 'Go', status: 'active', source: 'personal', activePlanKnown: true, tierKnown: true } })
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, plan: 'go' }
        if (path === '/manage' && body.action === 'web-search') return { search: { registered: true, enabled: false, plan: 'go', providers: [] } }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    assert.ok(screen.getByRole('switch', { name: '用本账户密钥联网搜索' }))
    const autoSync = screen.getByRole('switch', { name: '自动创建与同步' })
    assert.equal(autoSync.getAttribute('aria-describedby'), null)
    assert.match(autoSync.getAttribute('title'), /按间隔刷新 Go 状态与价格；关闭后仅手动更新。/)
    assert.equal(screen.queryByText('按间隔刷新 Go 状态与价格；关闭后仅手动更新。'), null)
    assert.equal(screen.queryByRole('switch', { name: '新模型默认启用' }), null)
    assert.equal(screen.queryByRole('switch', { name: '网络瞬断自动重试' }), null)
    assert.equal(screen.queryByRole('switch', { name: '提供 Low / Medium / High / Max 档位' }), null)
    assert.equal(screen.queryByText('默认思考强度'), null)

    await user.click(screen.getByText('更多选项'))
    assert.ok(screen.getByRole('switch', { name: '切档后清理其他档位的路由' }))
    assert.ok(screen.getByRole('switch', { name: '对话中查询套餐与额度' }))
    assert.equal(screen.queryByRole('switch', { name: '提供 Low / Medium / High / Max 档位' }), null)

    await user.click(screen.getByRole('button', { name: '高级与诊断' }))
    await user.click(screen.getByText('部署与接口'))
    assert.equal(screen.queryByText('模型列表地址'), null)
    assert.equal(screen.queryByText('聊天接口地址'), null)
    assert.equal(screen.queryByText('额外模型 ID'), null)
    assert.ok(screen.getByText('能力目录地址'))
    assert.ok(screen.getByText('用量/搜索接口地址'))
    assert.ok(screen.getByText('凭据变量名'))
  })

  it('renders the model list as an official-style pricing table with context, intelligence and rates', async () => {
    const user = userEvent.setup({ document: win.document })
    const goSubscription = { plan: 'go', title: 'Go', source: 'personal', activePlanKnown: true, tierKnown: true }
    const goScope = {
      value: { plan: 'go', onboardingCompleted: true },
      user: {}, base: {}, revision: 1,
    }
    const tableModel = {
      id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash 1214 (latest)', route: 'go',
      published: true, selected: true, contextWindow: 1_000_000,
      pricing: {
        name: 'DeepSeek V4.1 Flash 1214 (latest)', intelligenceIndex: 40.6, free: false,
        base: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0.15 },
      },
    }
    await mountDom({
      scopeValue: goScope,
      handler: (path, body) => {
        if (path === '/describe') return { ...DESCRIBE, plan: 'go', subscription: goSubscription }
        if (path === '/usage') return usage({ subscription: goSubscription, plan: { name: 'Go', status: 'active', source: 'personal', activePlanKnown: true, tierKnown: true } })
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, plan: 'go', models: [tableModel] }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('模型'))
    const region = await screen.findByRole('region', { name: '模型列表' })
    const head = region.querySelector('.ccg-modelTableHead')
    assert.ok(head)
    assert.match(head.textContent, /模型上下文智能度输入输出缓存读取/)
    const row = region.querySelector('[data-model-row][data-model-id="deepseek/deepseek-v4.1-flash"]')
    assert.ok(row)
    assert.match(row.textContent, /DeepSeek V4\.1 Flash 1214 \(latest\)/)
    assert.equal(row.querySelector('[data-ccg-model-context]').textContent, '1M')
    assert.equal(row.querySelector('[data-ccg-model-intelligence]').textContent, '40.6')
    assert.equal(row.querySelector('[data-ccg-model-price="input"]').textContent, '$0.15')
    assert.equal(row.querySelector('[data-ccg-model-price="output"]').textContent, '$0.60')
    assert.equal(row.querySelector('[data-ccg-model-price="cacheRead"]').textContent, '$0.003')
    assert.equal(row.querySelector('[role=checkbox]'), null, 'Go hides standard model editing controls')
  })

  it('asks for a restart instead of showing a raw unknown action when the host is older than the client', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: { plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true, onboardingCompleted: true },
      user: {}, base: {}, revision: 1,
    }
    await mountDom({
      scopeValue: fresh,
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return EMPTY_STATE
        if (path === '/manage' && body.action === 'web-search') return refusal('unknown management action')
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-section="search"]')
      assert.ok(node)
      return node
    })
    const alert = await within(section).findByRole('alert')
    assert.match(alert.textContent, /当前 DSH 宿主尚未加载最新插件，请重启 DSH 后再试/)
    assert.doesNotMatch(section.textContent, /unknown management action/)
  })

})

describe('real React DOM: settings redesign', () => {
  it('renders interval and reasoning choices as radio bars, supports roving focus and saves the selection', async () => {
    const user = userEvent.setup({ document: win.document })
    const fresh = {
      value: {
        plan: 'goat', webSearch: false, autoSync: true, enableUsageTool: true,
        autoSyncIntervalMs: 15 * 60 * 1000, defaultReasoningEffort: 'medium', onboardingCompleted: true,
      },
      user: {}, base: {}, revision: 1,
    }
    const { context } = await mountDom({ acceptWrites: true, scopeValue: fresh })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const intervalGroup = screen.getByRole('radiogroup', { name: '同步间隔' })
    let radios = within(intervalGroup).getAllByRole('radio')
    assert.deepEqual(radios.map((radio) => radio.textContent), ['1h', '3h', '6h', '12h', '24h', '15m'])
    assert.equal(within(intervalGroup).getByRole('radio', { name: '15m' }).getAttribute('aria-checked'), 'true')
    assert.equal(within(intervalGroup).getByRole('radio', { name: '15m' }).getAttribute('tabindex'), '0')
    assert.equal(within(intervalGroup).getByRole('radio', { name: '6h' }).getAttribute('tabindex'), '-1')
    assert.equal(screen.queryByRole('combobox', { name: '同步间隔' }), null)
    radios.at(-1).focus()
    await user.keyboard('{Home}')
    await waitFor(() => assert.equal(within(intervalGroup).getAllByRole('radio')[0].getAttribute('aria-checked'), 'true'))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => assert.equal(within(intervalGroup).getAllByRole('radio')[1].getAttribute('aria-checked'), 'true'))
    assert.equal(document.activeElement === within(intervalGroup).getAllByRole('radio')[1], true, 'focus follows the bar selection')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => assert.equal(context.scopeValue.value.autoSyncIntervalMs, 3 * 60 * 60 * 1000))

    const reasoningGroup = screen.getByRole('radiogroup', { name: '默认思考强度' })
    assert.deepEqual(within(reasoningGroup).getAllByRole('radio').map((radio) => radio.textContent), ['自动', '关闭', '低', '中', '高', '最高'])
    assert.equal(within(reasoningGroup).getByRole('radio', { name: '中' }).getAttribute('aria-checked'), 'true')
    assert.equal(within(reasoningGroup).getByRole('radio', { name: '中' }).getAttribute('tabindex'), '0')
    assert.equal(screen.queryByRole('combobox', { name: '默认思考强度' }), null)
    await user.click(within(reasoningGroup).getByRole('radio', { name: '最高' }))
    await waitFor(() => assert.equal(within(reasoningGroup).getByRole('radio', { name: '最高' }).getAttribute('aria-checked'), 'true'))
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => assert.equal(within(reasoningGroup).getByRole('radio', { name: '高' }).getAttribute('aria-checked'), 'true'))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => assert.equal(context.scopeValue.value.defaultReasoningEffort, 'high'))
  })

  it('renders boolean alert and context switches as switches rather than checkboxes', async () => {
    const user = userEvent.setup({ document: win.document })
    let state = structuredClone(EMPTY_STATE)
    const { calls } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return state
        if (path === '/manage' && body.action === 'options') {
          const { recoverUpstreamOverflow, ...rest } = body.options
          state = {
            ...state, ...rest,
            ...(recoverUpstreamOverflow === undefined ? {} : {
              contextOptions: { ...state.contextOptions, recoverUpstreamOverflow },
            }),
          }
          return state
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('用量与提醒'))
    const alerts = document.querySelector('[data-ccg-section="alerts"]')
    assert.match(alerts.textContent, /通知与提醒/)
    assert.ok(alerts.querySelector('.ccg-noticeGrid'))
    assert.ok(alerts.querySelector('.ccg-noticeEmpty'))
    assert.equal(alerts.querySelector('details'), null, 'reminder rules are no longer hidden inside a fold')
    let alertSwitch = await within(alerts).findByRole('switch', { name: '额度提醒' })
    assert.equal(alertSwitch.getAttribute('aria-checked'), 'false')
    assert.equal(within(alerts).queryByRole('checkbox', { name: '额度提醒' }), null)
    await user.click(alertSwitch)
    await waitFor(() => assert.equal(alertSwitch.getAttribute('aria-checked'), 'true'))
    assert.ok(calls.some((call) => call.body?.action === 'options' && call.body.options.alertThresholds?.enabled === true))
    const notifySwitch = within(alerts).getByRole('switch', { name: '模型变化' })
    assert.equal(notifySwitch.getAttribute('aria-checked'), 'true')
    await user.click(notifySwitch)
    await waitFor(() => assert.equal(notifySwitch.getAttribute('aria-checked'), 'false'))
    assert.ok(calls.some((call) => call.body?.action === 'options' && call.body.options.modelChangeNotifications === false))

    const numberFields = [...alerts.querySelectorAll('.ccg-numberField')]
    assert.equal(numberFields.length, 3)
    assert.match(numberFields[0].querySelector('.ccg-numberUnit')?.textContent ?? '', /^%$/)
    assert.match(numberFields[1].querySelector('.ccg-numberUnit')?.textContent ?? '', /^%$/)
    assert.equal(numberFields[2].querySelector('.ccg-numberUnit')?.textContent, '积分')
    const fiveHourInput = within(numberFields[0]).getByRole('spinbutton')
    const optionsBefore = calls.filter((call) => call.body?.action === 'options' && call.body.options.alertThresholds !== undefined).length
    await user.clear(fiveHourInput)
    await user.type(fiveHourInput, '101')
    await user.tab()
    assert.equal(fiveHourInput.getAttribute('aria-invalid'), 'true')
    assert.match(within(numberFields[0]).getByRole('alert').textContent, /不能大于 100/)
    assert.equal(calls.filter((call) => call.body?.action === 'options' && call.body.options.alertThresholds !== undefined).length, optionsBefore,
      'a threshold above 100 never reaches the host')
    await user.clear(fiveHourInput)
    await user.type(fiveHourInput, '65')
    await user.tab()
    await waitFor(() => assert.equal(calls.some((call) => call.body?.action === 'options' && call.body.options.alertThresholds?.fiveHourPercent === 65), true))
    await waitFor(() => {
      assert.equal(fiveHourInput.value, '65')
      assert.equal(fiveHourInput.getAttribute('aria-invalid'), null)
      assert.equal(within(numberFields[0]).queryByRole('alert'), null)
    })

    await user.click(pageTab('设置'))
    const context = document.querySelector('[data-ccg-section="context"]')
    await user.click(context.querySelector('details > summary'))
    const protectionSwitch = await within(context).findByRole('switch', { name: '启用网关超限恢复' })
    assert.equal(protectionSwitch.getAttribute('aria-checked'), 'true')
    assert.equal(within(context).queryByRole('checkbox', { name: '启用网关超限恢复' }), null)
    await user.click(protectionSwitch)
    await waitFor(() => assert.equal(protectionSwitch.getAttribute('aria-checked'), 'false'))
    assert.ok(calls.some((call) => call.body?.action === 'options' && call.body.options.recoverUpstreamOverflow === false))
  })

  it('edits the official shared auxiliary model in Settings and preserves a current provider outside the generated route', async () => {
    const user = userEvent.setup({ document: win.document })
    let status = {
      available: true, writable: true, reasoningEffort: 'medium',
      current: { provider: 'deepseek-official', model: 'deepseek/deepseek-v4.1-flash' },
      provider: 'commandcode-goat-autosync',
      models: [{ id: 'alpha/model', name: 'Alpha' }, { id: 'beta/model', name: 'Beta' }],
    }
    const setCalls = []
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'auxiliary-model') {
          if (body.op === 'status') return status
          if (body.op === 'set') {
            setCalls.push(structuredClone(body.model))
            status = { ...status, current: body.model }
            return status
          }
        }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-section="auxiliary"]')
      assert.ok(node)
      return node
    })
    const select = await within(section).findByRole('combobox', { name: '默认辅助模型' })
    await waitFor(() => assert.equal(select.disabled, false))
    assert.deepEqual(within(select).getAllByRole('option').map((option) => option.textContent), [
      '自动（官方顺序）',
      'Alpha · commandcode-goat-autosync',
      'Beta · commandcode-goat-autosync',
      'deepseek/deepseek-v4.1-flash · deepseek-official',
    ])
    assert.equal(select.value, 'deepseek-official\u0001deepseek/deepseek-v4.1-flash')

    await user.selectOptions(select, 'automatic')
    await waitFor(() => assert.deepEqual(setCalls, ['automatic']))
    await waitFor(() => assert.equal(select.value, 'automatic'))
    await waitFor(() => assert.ok(within(section).getByText('辅助模型已更新。')))

    await user.selectOptions(select, within(select).getByRole('option', { name: 'Beta · commandcode-goat-autosync' }))
    await waitFor(() => assert.deepEqual(setCalls.at(-1), { provider: 'commandcode-goat-autosync', model: 'beta/model' }))
    await waitFor(() => assert.equal(select.value, 'commandcode-goat-autosync\u0001beta/model'))
    assert.equal(status.reasoningEffort, 'medium', 'editing the model leaves DSH reasoning effort untouched')
  })

  it('shows the auxiliary model card as unavailable when the host has no official auxiliary-model row', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'auxiliary-model') return { available: false, reason: 'unavailable' }
        return {}
      },
    })
    await screen.findByText('ada')
    await user.click(pageTab('设置'))
    const section = await waitFor(() => {
      const node = document.querySelector('[data-ccg-section="auxiliary"]')
      assert.ok(node)
      return node
    })
    await waitFor(() => assert.ok(section.querySelector('[data-ccg-auxiliary-model="unavailable"]')))
    assert.match(section.textContent, /当前 DSH 宿主没有提供可修改的辅助模型设置/)
    assert.equal(within(section).queryByRole('combobox', { name: '默认辅助模型' }), null)
  })
})
