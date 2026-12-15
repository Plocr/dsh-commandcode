import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { JSDOM } from 'jsdom'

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
const NS = 'commandcode-goat'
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
const reply = (value) => ({ ok: true, status: 200, json: async () => ({ ok: true, value }) })
const refusal = (message) => ({ ok: true, status: 200, json: async () => ({ ok: false, message }) })

function installFetch(handler) {
  const calls = []
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url).replace('/api/dsh-commandcode-goat', '')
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
    value: { plan: 'goat', webSearch: false, autoSync: false, enableUsageTool: true, autoSyncIntervalMs: 21_600_000 },
    user: {}, base: {}, revision: 1,
  }
  const effects = []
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
      inject(_name, callback) { callback() },
      register(options, component) {
        registrations.push({ slot: options.name, options, component, face: options.inject?.() ?? {} })
        return () => {}
      },
    },
  }
  const context = { ctx, registrations, dictionaries, effects, scopeValue }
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
  entryId: NS, version: '0.8.3', plan: 'goat', plans: ['go', 'goat', 'pro', 'max'],
  apiKeyEnv: 'COMMANDCODE_API_KEY', hasKey: true, keySource: 'environment', writable: true,
  targets: {
    openai: { key: 'commandcode-goat-autosync', slot: 'openai', channel: 'AutoSync', api: 'openai-completions', created: true, models: 43, displayName: 'Command | goat' },
    anthropic: { key: 'commandcode-goat-anthropic', slot: 'anthropic', channel: 'Anthropic', api: '', created: false, models: 0, displayName: 'Command | goat · Claude' },
    responses: { key: 'commandcode-goat-responses', slot: 'responses', channel: 'Responses', api: '', created: false, models: 0, displayName: 'Command | goat · Responses' },
  },
  tiers: [
    { plan: 'go', title: 'Go', variants: [{ label: 'Go', fiveHour: 3, weekly: 6, monthly: 10, price: 1 }], models: 10, live: 10 },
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

const EMPTY_STATE = {
  plan: 'goat', preferences: {}, onlyFavorites: false,
  alertThresholds: { enabled: false, fiveHourPercent: 80, weeklyPercent: 80, balanceBelow: 5 },
  modelChangeNotifications: true,
  contextOptions: { recoverUpstreamOverflow: true, contextGuardRatio: 0.7, maxContextWindow: 0 },
  models: [], notifications: [], persistence: { persistent: true },
}

async function mountDom({ locale = 'zh', scopeValue, acceptWrites = false, handler, seat = 'settings.section', extra = {}, count = 1 } = {}) {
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
  const reg = context.registrations.find((entry) => entry.slot === seat)
  const props = { ...reg.face, ...seat === 'settings.section' ? {} : { view: 'page' }, ...extra }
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
    const disclosure = await screen.findByRole('button', { name: '目标供应商' })
    assert.equal(disclosure.getAttribute('aria-expanded'), 'false')
    await user.click(disclosure)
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

  it('operates the tier radio group with arrows and describes switches by their hints', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom()
    await screen.findByText('已获取 43 个模型')
    const group = screen.getByRole('radiogroup', { name: '订阅档位' })
    let radios = within(group).getAllByRole('radio')
    assert.deepEqual(radios.map((radio) => radio.textContent), ['Go', 'GOAT', 'Pro', 'Max'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('aria-checked')), ['false', 'true', 'false', 'false'])
    assert.deepEqual(radios.map((radio) => radio.getAttribute('tabindex')), ['-1', '0', '-1', '-1'])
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
    await user.click(pageTab('设置'))
    const toggle = screen.getByRole('switch', { name: '用本账户提供 web_search' })
    const hint = document.getElementById(toggle.getAttribute('aria-describedby'))
    assert.ok(hint)
    assert.match(hint.textContent, /联网搜索改走 Command Code/)
    await user.click(toggle)
    assert.equal(toggle.getAttribute('aria-checked'), 'true')
  })

  it('disables editing and route writes when settings are read-only', async () => {
    const user = userEvent.setup({ document: win.document })
    await mountDom({ handler: (path, body) => path === '/describe' ? { ...DESCRIBE, writable: false } : path === '/usage' ? usage() : EMPTY_STATE })
    await screen.findByText('已获取 43 个模型')
    assert.equal(screen.getByText('当前部署没有提供可写的设置服务。').getAttribute('data-tone'), 'danger')
    for (const radio of screen.getAllByRole('radio')) assert.equal(radio.disabled, true)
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
    const advanced = screen.getAllByRole('button', { name: '高级' })
    assert.equal(advanced.length, 2)
    await user.click(advanced[0])
    await user.click(screen.getAllByRole('button', { name: '高级' })[1])
    const labels = await screen.findAllByLabelText('模型列表地址')
    assert.equal(labels.length, 2)
    assert.notEqual(labels[0].id, labels[1].id)
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
    assert.equal(new Set(ids).size, ids.length, 'no duplicate ids across simultaneous instances')
    for (const label of document.querySelectorAll('label[for]')) assert.ok(document.getElementById(label.getAttribute('for')))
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
    assert.match(screen.getByText(/可用 56 额度点/).textContent, /可用 56 额度点 · 本期已用 14 额度点 · 上限 70 额度点 · ≈ \$8–\$80/)
    assert.equal(screen.getByText('购买余额').parentElement.textContent, '购买余额0 额度点')
    assert.equal(screen.getByText('赠送余额').parentElement.textContent, '赠送余额0 额度点')
    assert.equal(screen.getByText('套餐 GOAT').getAttribute('data-tone'), 'info')
    assert.match(screen.getByText(/^数据时间 /).textContent, /^数据时间 /)
    assert.equal(screen.queryByText('数据可能已过期') === null, true)
    assert.equal(screen.queryByText('账户档位未确认') === null, true)
    for (const name of ['5 小时窗口', '每周窗口']) assert.ok(screen.getByRole('progressbar', { name }))
    assert.match(screen.getByRole('progressbar', { name: '5 小时窗口' }).getAttribute('aria-valuetext'), /^20% · 已用 12 额度点/)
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
    assert.equal(screen.getByText('购买余额').parentElement.textContent, '购买余额0 额度点')
    assert.equal(screen.getByText('赠送余额').parentElement.textContent, '赠送余额0 额度点')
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
    assert.ok(screen.getByText('已用 12 额度点 · 上限未知'))
    assert.ok(screen.getByText('已用未知 · 上限 60 额度点'))
    assert.ok(screen.getByRole('progressbar', { name: '月度额度' }))
    assert.equal(screen.getByText('购买余额').parentElement.textContent, '购买余额2 额度点')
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
    assert.match(screen.getByText(/可用 69\.99 额度点/).textContent, /可用 69\.99 额度点 · 本期已用 0\.01 额度点 · ≈ \$10\.00–\$99\.98/)
    assert.equal(screen.queryByText(/^数据时间 /) === null, true)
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
    let alphaRow = within(region).getByText('Alpha').closest('tr')
    const betaRow = within(region).getByText('Beta').closest('tr')
    let gammaRow = within(region).getByText('Gamma').closest('tr')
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
    alphaRow = within(region).getByText('Alpha').closest('tr')
    gammaRow = within(region).getByText('Gamma').closest('tr')
    const fav = within(alphaRow).getByLabelText('收藏 Alpha (alpha/model)')
    assert.equal(fav.checked, true)
    await user.click(fav)
    await waitFor(() => assert.equal(calls.some((call) => call.path === '/manage' && call.body.action === 'preference' && call.body.id === 'alpha/model' && call.body.preference.favorite === false), true))
    await waitFor(() => assert.equal(within(region).getByLabelText('收藏 Alpha (alpha/model)').checked, false))
    assert.equal(screen.getByText('收藏与隐藏同时勾选时，隐藏优先。').textContent, '收藏与隐藏同时勾选时，隐藏优先。')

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
    assert.ok(screen.getByText('No published models. Sync and apply changes first.'))
    assert.equal(screen.queryByRole('button', { name: /Run diagnostic/ }).disabled, true)
  })

  it('invalidates an import preview when mode changes, then applies the selected mode', async () => {
    const user = userEvent.setup({ document: win.document })
    const applied = []
    const previewModes = []
    const fixture = managementFixture()
    fixture.recompute()
    const { calls } = await mountDom({
      handler: managementHandler(fixture, {
        'import-preview': (body) => { previewModes.push(body.mode); return { changes: [{ key: 'plan', op: 'set', value: 'go' }], baseSignature: 'sig-1' } },
        'import-apply': (body) => { applied.push(body); return { changed: true } },
      }),
    })
    await screen.findByText('已获取 43 个模型')
    await user.click(pageTab('设置'))
    const summary = await screen.findByText('配置导出与恢复')
    await user.click(summary)
    const textarea = screen.getByLabelText('配置 JSON')
    fireEvent.change(textarea, { target: { value: '{"format":"dsh-commandcode-goat/preferences","version":1,"configuration":{"plan":"go"}}' } })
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
    assert.match(screen.getByText(/^设置 plan/).closest('li').textContent, /设置 plan = "go"/)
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
    assert.match(screen.getByText(/新增 \/ 移除 \/ 更新/).textContent, /1 \/ 0 \/ 1/)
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
    const diagnosed = []
    const { calls, management } = await mountDom({
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage') {
          if (body.action === 'state') return state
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
    assert.equal(document.querySelectorAll('.ccg-notificationList li').length, 31, 'no silent 30-item truncation')
    assert.equal(screen.getByText('未读').textContent.trim(), '未读')
    const clearCallsBefore = calls.filter((call) => call.body.action === 'notifications-clear').length
    await user.click(screen.getByRole('button', { name: '清空通知' }))
    assert.equal(calls.filter((call) => call.body.action === 'notifications-clear').length, clearCallsBefore, 'first click only asks for confirmation')
    assert.ok(screen.getByRole('button', { name: '确认清空' }))
    await user.click(screen.getByRole('button', { name: '确认清空' }))
    await waitFor(() => assert.equal(calls.filter((call) => call.body.action === 'notifications-clear').length, clearCallsBefore + 1))
    await waitFor(() => assert.equal(document.querySelectorAll('.ccg-notificationList li').length, 0))
    assert.ok(screen.getByText(/暂无通知/))
    assert.equal(management.store.getSnapshot().data.notifications.length, 0)
  })

  it('surfaces a manual refresh failure and recovers with a timestamp', async () => {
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
    await screen.findByText(/^更新于 /)
    fail = true
    await user.click(screen.getByRole('button', { name: '刷新通知' }))
    assert.ok(await screen.findByText('刷新失败：state service down'))
    fail = false
    await user.click(screen.getByRole('button', { name: '刷新通知' }))
    await waitFor(() => assert.equal(screen.queryByText(/刷新失败/) === null, true))
    assert.ok(screen.getByText(/^更新于 /))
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
    assert.equal(calls.some((call) => call.path === '/usage'), false, 'overview never loads usage')
    const beforeUsage = calls.filter((call) => call.path === '/usage').length
    await act(async () => { usageInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/usage').length, beforeUsage, 'hidden usage panel does not poll')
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

  it('loads the plugin-list summary badge on mount, labels it for assistive tech, and polls only while visible', async (t) => {
    const intervals = []
    t.mock.method(globalThis, 'setInterval', (fn, ms) => {
      const entry = { fn, ms, unref() {} }
      intervals.push(entry)
      return entry
    })
    t.mock.method(globalThis, 'clearInterval', () => {})
    const { calls } = await mountDom({
      seat: 'plugins.bundle.config', extra: { view: 'summary' },
      handler: (path, body) => {
        if (path === '/describe') return DESCRIBE
        if (path === '/usage') return usage()
        if (path === '/manage' && body.action === 'state') return { ...EMPTY_STATE, notifications: [{ id: 'u1', read: false }, { id: 'u2', read: false }] }
        return {}
      },
    })
    await waitFor(() => assert.ok(calls.some((call) => call.path === '/manage')))
    assert.equal(calls.some((call) => call.path === '/usage'), false)
    assert.ok(await screen.findByLabelText('2 条未读通知'))
    const managementInterval = intervals.find((entry) => entry.ms === 30_000)
    const before = calls.filter((call) => call.path === '/manage').length
    Object.defineProperty(win.document, 'hidden', { configurable: true, value: true })
    await act(async () => { managementInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/manage').length, before)
    Object.defineProperty(win.document, 'hidden', { configurable: true, value: false })
    await act(async () => { managementInterval.fn(); await settle() })
    assert.equal(calls.filter((call) => call.path === '/manage').length, before + 1)
  })
})
