import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, it } from 'node:test'

import {
  DSH_GO_GUIDE_PANEL_ID,
  DSH_GO_PANEL_ID,
  DSH_GO_REFRESH_MS,
  DSH_GO_STRIP_ID,
  DSH_GO_STRIP_MAX_CHARS,
  buildGuideData,
  buildPanelData,
  buildStripData,
  createDshGoUsageHub,
  dshGoGuideView,
  dshGoPanelView,
  registerDshGoNative,
} from '../lib/dsh-go-native.js'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const NOW = Date.parse('2026-12-28T05:30:00+08:00')
const FETCHED = '2026-12-27T21:22:00.000Z'

function sampleReport(overrides = {}) {
  return {
    account: { id: 'u-1', userName: 'Ada' },
    plan: { name: 'GOAT', tier: 'goat', activePlanKnown: true },
    fetchedAt: FETCHED,
    credits: {
      fiveHour: {
        used: 12, cap: 60, usedKnown: true, capKnown: true, exceeded: false,
        resetAt: NOW + (4 * 60 + 5) * 60 * 1000,
      },
      weekly: {
        used: 6, cap: 60, usedKnown: true, capKnown: true, exceeded: false,
        resetAt: NOW + (2 * 24 + 3) * 60 * 60 * 1000,
      },
    },
    monthly: { known: true, used: 14, usedPercent: 20, cap: 70, remaining: 56 },
    usage: {
      totalCount: 40, completedCount: 38, failedCount: 2,
      totalTokens: 1020, totalTokensIn: 1000, totalTokensOut: 20,
      totalCost: 1.25, totalCredits: 8,
    },
    failures: [],
    ...overrides,
  }
}

function charCount(text) {
  return Array.from(text).length
}

async function until(check, timeout = 1500) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('condition not reached before deadline')
    await sleep(5)
  }
}

function timerControl() {
  let callback
  let interval
  let cleared = 0
  return {
    setInterval(fn, ms) {
      callback = fn
      interval = ms
      return { unref() {}, id: 1 }
    },
    clearInterval() { cleared += 1 },
    tick() {
      if (callback === undefined) throw new Error('no interval was registered')
      callback()
    },
    get interval() { return interval },
    get cleared() { return cleared },
  }
}

function queueReader() {
  const calls = []
  const waiting = []
  const queued = []
  const settle = (entry, value) => {
    if (value instanceof Error) entry.reject(value)
    else entry.resolve(value)
  }
  return {
    calls,
    push(value) {
      const entry = waiting.shift()
      if (entry !== undefined) settle(entry, value)
      else queued.push(value)
    },
    readUsage(_base, signal, options) {
      return new Promise((resolve, reject) => {
        calls.push({ signal, options })
        const entry = { resolve, reject }
        const next = queued.shift()
        if (next === undefined) waiting.push(entry)
        else settle(entry, next)
      })
    },
  }
}

describe('dsh-go native usage surfaces', () => {
  it('declares one strip, a usage panel and a quick-start panel with valid ids, icons, locale lengths and bindings', () => {
    const manifest = pkg.dshGo
    assert.equal(manifest.v, 1)
    assert.equal(manifest.icon, 'chart')
    assert.equal(manifest.contributes['composer.strip'].length, 1)
    assert.equal(manifest.contributes.panels.length, 2)
    const strip = manifest.contributes['composer.strip'][0]
    const panel = manifest.contributes.panels[0]
    const guide = manifest.contributes.panels.find((item) => item.id === DSH_GO_GUIDE_PANEL_ID)
    assert.equal(strip.id, DSH_GO_STRIP_ID)
    assert.equal(strip.panel, DSH_GO_PANEL_ID)
    assert.equal(panel.id, DSH_GO_PANEL_ID)
    assert.ok(panel.placement.includes('session.tab'))
    assert.ok(panel.placement.includes('features'))
    assert.ok(guide, 'the guide panel is declared')
    assert.ok(guide.placement.includes('plugin'))
    assert.ok(guide.placement.includes('features'))
    for (const item of [strip, ...manifest.contributes.panels]) {
      assert.match(item.id, /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/)
      assert.match(item.icon, /^[a-z][a-z0-9-]{0,31}$/)
    }
    for (const locale of ['zh', 'en']) {
      assert.ok(charCount(manifest.title[locale]) <= 24)
      assert.ok(charCount(strip.text[locale]) <= DSH_GO_STRIP_MAX_CHARS)
      for (const item of manifest.contributes.panels) assert.ok(charCount(item.title[locale]) <= 16)
    }
  })

  it('builds localized v1 panel views that bind every changing value and expose guide plus refresh actions', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const view = dshGoPanelView({ sessionId: 's1' }, { locale })
      assert.equal(view.type, 'stack')
      assert.doesNotThrow(() => JSON.stringify(view))
      const [row, details, status, updated, actions] = view.children
      assert.equal(row.type, 'row')
      assert.equal(row.children.length, 3)
      assert.ok(row.children.every((metric) => metric.type === 'metric' && typeof metric.value.$ === 'string'))
      assert.equal(details.type, 'keyValue')
      assert.equal(details.items.length, 8)
      assert.ok(details.items.every(([, value]) => typeof value.$ === 'string'))
      assert.equal(status.type, 'text')
      assert.equal(status.text.$, 'data.status')
      assert.equal(updated.text.$, 'data.updated')
      assert.deepEqual(actions.items.map((item) => [item.action, item.icon]), [['guide', 'book'], ['refresh', 'refresh']])
      for (const binding of [...row.children.map((metric) => metric.value.$), ...details.items.map(([, value]) => value.$), status.text.$, updated.text.$]) {
        assert.match(binding, /^data(\.[A-Za-z0-9_]+)+$/)
      }
    }
    assert.equal(dshGoPanelView({}, { locale: 'zh-CN' }).children[0].children[0].label, '5 小时')
    assert.equal(dshGoPanelView({}, { locale: 'en-US' }).children[0].children[0].label, '5 hours')
  })

  it('builds a localized native form that saves an API key and still walks through four steps', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const view = dshGoGuideView({}, { locale })
      assert.equal(view.v, 2)
      assert.equal(view.type, 'form')
      assert.equal(view.submit, 'save')
      assert.equal(typeof view.submitLabel, 'string')
      assert.doesNotThrow(() => JSON.stringify(view))
      const [, status, field, hint, list, actions] = view.children
      assert.equal(status.text.$, 'data.connection')
      assert.equal(field.type, 'textField')
      assert.equal(field.bind, 'data.apiKey')
      assert.equal(field.required, true)
      assert.equal(field.maxLength, 2000)
      assert.equal(hint.type, 'text')
      assert.equal(list.type, 'list')
      assert.equal(list.items.length, 4)
      assert.equal(list.items[0].trailing.$, 'data.step1')
      assert.equal(list.items[1].trailing.$, 'data.plan')
      assert.deepEqual(actions.items.map((item) => [item.action, item.icon]), [['refresh', 'refresh']])
    }
    assert.match(dshGoGuideView({}, { locale: 'zh-CN' }).children[4].items[0].title, /连接 Command Code 账户/)
    assert.match(dshGoGuideView({}, { locale: 'en-US' }).children[4].items[0].title, /Connect your Command Code account/)
    assert.match(dshGoGuideView({}, { locale: 'zh-CN' }).children[4].items[0].subtitle, /在下方粘贴 Command Code API Key/)
    assert.match(dshGoGuideView({}, { locale: 'zh-CN' }).children[4].items[0].subtitle, /保存密钥/)
    assert.doesNotMatch(dshGoGuideView({}, { locale: 'zh-CN' }).children[4].items[0].subtitle, /网页版|设置/)
    assert.equal(dshGoGuideView({}, { locale: 'zh-CN' }).children[2].label, 'API 密钥')
    assert.equal(dshGoGuideView({}, { locale: 'en-US' }).children[2].label, 'API key')
  })

  it('reports guide connection state without inventing a key or account', () => {
    assert.deepEqual(buildGuideData({ locale: 'zh-CN', failure: 'missing', plan: 'goat' }), {
      apiKey: '', step1: '待配置', plan: '当前 GOAT', connection: '尚未配置 API Key。',
    })
    const connected = buildGuideData({ locale: 'zh-CN', report: sampleReport(), plan: 'pro' })
    assert.equal(connected.step1, '已连接')
    assert.equal(connected.plan, '当前 PRO')
    assert.equal(connected.connection, '已连接：Ada · GOAT')
    const en = buildGuideData({ locale: 'en-US', report: sampleReport(), plan: 'max' })
    assert.equal(en.step1, 'Connected')
    assert.equal(en.plan, 'Current MAX')
    assert.equal(en.connection, 'Connected: Ada · GOAT')
    const loading = buildGuideData({ locale: 'zh-CN', loading: true, plan: 'goat' })
    assert.equal(loading.step1, '读取中')
    assert.match(loading.connection, /正在读取/)
    const stale = buildGuideData({ locale: 'zh-CN', report: sampleReport(), failure: 'offline', stale: true, plan: 'goat' })
    assert.equal(stale.step1, '待配置')
    assert.match(stale.connection, /数据已过期/)
  })

  it('formats account quotas, call count, tokens, cost and credits for the native panel and strip', () => {
    const data = buildPanelData({ report: sampleReport(), locale: 'zh-CN', now: NOW })
    assert.equal(data.hasData, true)
    assert.equal(data.fiveHour.percent, '20%')
    assert.equal(data.weekly.percent, '10%')
    assert.equal(data.monthly.percent, '20%')
    assert.equal(data.fiveHour.detail, '已用 12 / 上限 60 积分 · 4h 5m 后重置')
    assert.equal(data.weekly.detail, '已用 6 / 上限 60 积分 · 2d 3h 后重置')
    assert.equal(data.monthly.detail, '可用 56 积分 · 本期已用 14 积分 · 上限 70 积分')
    assert.equal(data.calls.detail, '共 40 次 · 失败 2 次')
    assert.equal(data.tokens.detail, '总 1.0k · 输入 1.0k · 输出 20')
    assert.equal(data.cost.detail, '$1.25 · 估算')
    assert.equal(data.periodCredits.detail, '8 积分')
    assert.equal(data.account, 'Ada · GOAT')
    assert.equal(data.status, 'Command Code 账户汇总')
    assert.match(data.updated, /^更新于 \d{2}:\d{2}$/)

    const strip = buildStripData({ report: sampleReport(), locale: 'zh-CN' })
    assert.deepEqual(strip, { text: '5时20% · 周10% · 月20%', icon: 'chart', tone: 'good' })
    assert.ok(charCount(strip.text) <= DSH_GO_STRIP_MAX_CHARS)

    const en = buildPanelData({ report: sampleReport(), locale: 'en-US', now: NOW })
    assert.equal(en.fiveHour.detail, '12 used / 60 max credits · resets in 4h 5m')
    assert.equal(en.monthly.detail, '56 credits left · 14 used this period · 70 credit cap')
    assert.equal(en.calls.detail, '40 total · 2 failed')
    assert.equal(en.tokens.detail, '1.0k total · 1.0k in · 20 out')
    assert.equal(en.cost.detail, '$1.25 · estimated')
    assert.equal(en.status, 'Command Code account summary')
    assert.equal(buildStripData({ report: sampleReport(), locale: 'en-US' }).text, '5h20% · W10% · M20%')
  })

  it('never invents percentages for incomplete quota readings and clamps an exceeded quota', () => {
    const partial = sampleReport({
      credits: {
        fiveHour: { used: 4, cap: 60, usedKnown: true, capKnown: false, resetAt: NOW + 90 * 1000 },
        weekly: { cap: 60, usedKnown: false, capKnown: true },
      },
      monthly: { known: false, remaining: 56 },
    })
    const data = buildPanelData({ report: partial, locale: 'zh-CN', now: NOW })
    assert.equal(data.fiveHour.percent, '—')
    assert.equal(data.fiveHour.detail, '已用 4 积分 · 上限未知 · 1m 后重置')
    assert.equal(data.weekly.percent, '—')
    assert.equal(data.weekly.detail, '上限 60 积分 · 已用未知')
    assert.equal(data.monthly.percent, '—')
    assert.equal(data.monthly.detail, '可用 56 积分 · 月度上限暂无法确认')
    const strip = buildStripData({ report: partial, locale: 'zh-CN' })
    assert.equal(strip.text, '5时— · 周— · 月—')
    assert.equal(strip.tone, 'good')

    const exceeded = sampleReport({
      credits: {
        fiveHour: { used: 80, cap: 60, usedKnown: true, capKnown: true, exceeded: true },
        weekly: { used: 0, cap: 60, usedKnown: true, capKnown: true },
      },
    })
    assert.equal(buildPanelData({ report: exceeded, locale: 'zh-CN' }).fiveHour.percent, '100%')
    assert.equal(buildStripData({ report: exceeded, locale: 'zh-CN' }).tone, 'bad')

    const tiny = sampleReport({
      credits: {
        fiveHour: { used: 0.12, cap: 60, usedKnown: true, capKnown: true },
        weekly: { used: 0, cap: 60, usedKnown: true, capKnown: true },
      },
      monthly: { known: true, usedPercent: 0.2, cap: 70, remaining: 69.86, used: 0.14 },
    })
    assert.equal(buildPanelData({ report: tiny, locale: 'zh-CN' }).fiveHour.percent, '0.20%')
    assert.equal(buildPanelData({ report: tiny, locale: 'zh-CN' }).monthly.percent, '0.20%')
    assert.equal(buildStripData({ report: tiny, locale: 'zh-CN' }).text, '5时<1% · 周0% · 月<1%')
    assert.ok(charCount(buildStripData({ report: tiny, locale: 'en-US' }).text) <= DSH_GO_STRIP_MAX_CHARS)
  })

  it('uses short locale-aware states before data arrives and keeps Chinese and English strips within 24 characters', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const loading = buildPanelData({ locale, loading: true })
      const stripLoading = buildStripData({ locale, loading: true })
      const missing = buildPanelData({ locale, failure: 'missing' })
      const stripMissing = buildStripData({ locale, failure: 'missing' })
      assert.equal(loading.hasData, false)
      assert.equal(loading.fiveHour.percent, '—')
      assert.equal(stripLoading.tone, 'muted')
      assert.equal(stripMissing.tone, 'warn')
      assert.ok(charCount(stripLoading.text) <= DSH_GO_STRIP_MAX_CHARS)
      assert.ok(charCount(stripMissing.text) <= DSH_GO_STRIP_MAX_CHARS)
      for (const failure of ['invalid-key', 'offline', 'configuration', 'unavailable']) {
        const strip = buildStripData({ locale, failure })
        assert.ok(charCount(strip.text) <= DSH_GO_STRIP_MAX_CHARS)
        assert.ok(charCount(strip.text) > 0)
        assert.ok(['warn', 'bad'].includes(strip.tone))
      }
    }
    assert.match(buildPanelData({ locale: 'zh-CN', failure: 'offline' }).status, /网络/)
    assert.match(buildPanelData({ locale: 'en-US', failure: 'offline' }).status, /unreachable/)
  })

  it('coalesces strip and panel subscribers, polls only while visible, and refreshes on demand', async () => {
    const timers = timerControl()
    const reader = queueReader()
    const hub = createDshGoUsageHub({ readUsage: reader.readUsage, now: () => NOW, setInterval: timers.setInterval, clearInterval: timers.clearInterval })
    const panelFeed = []
    const stripFeed = []
    const stopPanel = hub.subscribe('panel', (data) => panelFeed.push(data), 'zh-CN')
    const stopStrip = hub.subscribe('strip', (data) => stripFeed.push(data), 'en-US')
    assert.equal(hub.subscriberCount, 2)
    assert.equal(timers.interval, DSH_GO_REFRESH_MS)
    assert.equal(reader.calls.length, 1)
    assert.equal(panelFeed.at(-1).hasData, false)
    assert.equal(stripFeed.at(-1).text, 'Command Code: loading')
    assert.equal(reader.calls[0].options.fresh, false)
    assert.ok(reader.calls[0].signal instanceof AbortSignal)
    reader.push(sampleReport())
    await until(() => panelFeed.at(-1).hasData === true)
    assert.equal(panelFeed.at(-1).fiveHour.percent, '20%')
    assert.equal(stripFeed.at(-1).text, '5h20% · W10% · M20%')
    assert.equal(reader.calls.length, 1)

    reader.push(sampleReport({ usage: { totalCount: 41, failedCount: 1, totalTokens: 2040, totalTokensIn: 2000, totalTokensOut: 40, totalCost: 2, totalCredits: 9 } }))
    const manual = hub.refresh()
    assert.equal(reader.calls.at(-1).options.fresh, true)
    await manual
    assert.equal(panelFeed.at(-1).calls.detail, '共 41 次 · 失败 1 次')

    reader.push(sampleReport())
    timers.tick()
    await until(() => reader.calls.length === 3)
    assert.equal(reader.calls.at(-1).options.fresh, false)
    reader.push(sampleReport())
    await until(() => panelFeed.at(-1).calls.detail === '共 40 次 · 失败 2 次')

    stopPanel()
    assert.equal(timers.cleared, 0)
    stopStrip()
    assert.equal(hub.subscriberCount, 0)
    assert.equal(timers.cleared, 1)
    assert.equal(await hub.refresh(), false)
    assert.equal(reader.calls.length, 3)
    stopStrip()
    assert.equal(timers.cleared, 1)
    hub.dispose()
    assert.equal(await hub.refresh(), false)
  })

  it('keeps the last good figures as stale on a failed read, then clears stale state on recovery', async () => {
    const timers = timerControl()
    const reader = queueReader()
    const hub = createDshGoUsageHub({ readUsage: reader.readUsage, now: () => NOW, setInterval: timers.setInterval, clearInterval: timers.clearInterval })
    const panelFeed = []
    const stripFeed = []
    const stopPanel = hub.subscribe('panel', (data) => panelFeed.push(data), 'zh-CN')
    const stopStrip = hub.subscribe('strip', (data) => stripFeed.push(data), 'zh-CN')
    reader.push(sampleReport())
    await until(() => panelFeed.at(-1).hasData === true)

    const failure = Object.assign(new Error('network included secret sk-do-not-display'), { code: 'fetch-failed' })
    reader.push(failure)
    assert.equal(await hub.refresh(), false)
    assert.equal(panelFeed.at(-1).hasData, true)
    assert.equal(panelFeed.at(-1).fiveHour.percent, '20%')
    assert.match(panelFeed.at(-1).status, /数据已过期/)
    assert.equal(stripFeed.at(-1).tone, 'warn')
    assert.ok(stripFeed.at(-1).text.startsWith('!'))
    assert.ok(charCount(stripFeed.at(-1).text) <= DSH_GO_STRIP_MAX_CHARS)
    assert.equal(JSON.stringify(panelFeed.at(-1)).includes('sk-do-not-display'), false)

    reader.push(sampleReport({ usage: { totalCount: 45, failedCount: 0, totalTokens: 3000, totalTokensIn: 2800, totalTokensOut: 200, totalCost: 2.5, totalCredits: 10 } }))
    assert.equal(await hub.refresh(), true)
    assert.equal(panelFeed.at(-1).status, 'Command Code 账户汇总')
    assert.equal(panelFeed.at(-1).calls.detail, '共 45 次')
    assert.equal(stripFeed.at(-1).tone, 'good')

    reader.push(sampleReport({ failures: ['subscription:503'], blocked: undefined }))
    assert.equal(await hub.refresh(), true)
    assert.match(panelFeed.at(-1).status, /部分账户数据/)
    assert.equal(stripFeed.at(-1).tone, 'warn')

    reader.push(sampleReport({ blocked: 'invalid-key', failures: ['whoami:401'] }))
    assert.equal(await hub.refresh(), false)
    assert.match(panelFeed.at(-1).status, /API Key 无效/)
    assert.equal(stripFeed.at(-1).tone, 'warn')
    stopPanel()
    stopStrip()
    hub.dispose()
  })

  it('clears old account data when the API key is removed and aborts on disposal', async () => {
    const timers = timerControl()
    const reader = queueReader()
    const hub = createDshGoUsageHub({ readUsage: reader.readUsage, now: () => NOW, setInterval: timers.setInterval, clearInterval: timers.clearInterval })
    const feed = []
    const stop = hub.subscribe('panel', (data) => feed.push(data), 'zh-CN')
    reader.push(sampleReport())
    await until(() => feed.at(-1).hasData === true)
    const missing = Object.assign(new Error('no credential'), { code: 'no-api-key' })
    reader.push(missing)
    assert.equal(await hub.refresh(), false)
    assert.equal(feed.at(-1).hasData, false)
    assert.match(feed.at(-1).status, /尚未配置 API Key/)
    assert.equal(buildStripData(hub.state('zh-CN')).text, 'Command Code 未配置密钥')
    stop()

    const pending = hub.subscribe('strip', () => {}, 'zh-CN')
    assert.equal(hub.subscriberCount, 1)
    const signal = reader.calls.at(-1).signal
    assert.equal(signal.aborted, false)
    hub.dispose()
    assert.equal(signal.aborted, true)
    assert.equal(hub.subscriberCount, 0)
    assert.equal(timers.cleared, 2)
    assert.throws(() => hub.subscribe('strip', () => {}, 'zh-CN'), /disposed/)
    pending()
  })

  it('registers nothing active without dshGo and wires strip, panel, refresh toast and disposal when present', async () => {
    const normal = { inject(deps, callback) { assert.deepEqual(deps, ['dshGo']) }, effect() {} }
    let reads = 0
    const dormant = registerDshGoNative(normal, {
      readUsage: async () => { reads += 1; return sampleReport() },
      now: () => NOW,
      setInterval: timerControl().setInterval,
      clearInterval: timerControl().clearInterval,
    })
    assert.equal(reads, 0)
    assert.equal(dormant.hub.subscriberCount, 0)
    dormant.hub.dispose()

    const registered = { strips: new Map(), panels: new Map(), effects: [], events: {} }
    const go = {
      strip(id, data) { registered.strips.set(id, data) },
      panel(id, def) { registered.panels.set(id, def) },
    }
    const timers = timerControl()
    const reader = queueReader()
    const inner = {
      dshGo: go,
      effect(factory) { const dispose = factory(); registered.effects.push(dispose) },
      on(event, handler) { registered.events[event] = handler },
    }
    const active = {
      inject(deps, callback) { assert.deepEqual(deps, ['dshGo']); callback(inner) },
    }
    const { hub } = registerDshGoNative(active, {
      readUsage: reader.readUsage,
      now: () => NOW,
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
      getConfig: () => ({ plan: 'goat', targetApiKeyEnv: 'COMMANDCODE_API_KEY' }),
      saveApiKey: async (raw) => { registered.saved = [...(registered.saved ?? []), raw.trim()]; return { configured: true } },
    })
    assert.deepEqual([...registered.strips.keys()], [DSH_GO_STRIP_ID])
    assert.deepEqual([...registered.panels.keys()], [DSH_GO_PANEL_ID, DSH_GO_GUIDE_PANEL_ID])
    const panel = registered.panels.get(DSH_GO_PANEL_ID)
    const guide = registered.panels.get(DSH_GO_GUIDE_PANEL_ID)
    assert.equal(panel.view({}, { locale: 'zh-CN' }).type, 'stack')
    assert.equal(guide.view({}, { locale: 'en-US' }).type, 'form')
    const stripValues = []
    const panelValues = []
    const guideValues = []
    const stopStrip = registered.strips.get(DSH_GO_STRIP_ID)({}, (value) => stripValues.push(value), { locale: 'en-US' })
    const stopPanel = panel.data({ sessionId: 's1' }, (value) => panelValues.push(value), { locale: 'zh-CN' })
    const stopGuide = guide.data({}, (value) => guideValues.push(value), { locale: 'zh-CN' })
    assert.equal(reader.calls.length, 1)
    assert.equal(guideValues.at(-1).step1, '读取中')
    assert.equal(panel.actions.refresh({ sessionId: 's1' }, { locale: 'en-US' }), undefined)
    assert.deepEqual(panel.actions.guide({}, { locale: 'zh-CN' }), [{ type: 'open', page: `panel:${DSH_GO_GUIDE_PANEL_ID}` }])
    assert.equal(guide.actions.openWeb, undefined, 'native onboarding does not bounce to the web app')
    assert.equal(guide.actions.refresh({}, { locale: 'zh-CN' }), undefined)
    reader.push(sampleReport())
    await until(() => panelValues.at(-1).hasData === true)
    assert.equal(stripValues.at(-1).text, '5h20% · W10% · M20%')
    assert.equal(guideValues.at(-1).step1, '已连接')
    assert.equal(guideValues.at(-1).plan, '当前 GOAT')
    assert.equal(panel.actions.refresh({}, { locale: 'zh-CN' }), undefined)
    await until(() => reader.calls.length === 2)
    assert.equal(reader.calls.at(-1).options.fresh, true)
    reader.push(sampleReport({ usage: { ...sampleReport().usage, totalCount: 41 } }))
    await until(() => panelValues.at(-1).calls.detail.startsWith('共 41 次'))
    const updated = registered.events['credentials/reference-updated']
    assert.equal(typeof updated, 'function', 'saving the native credential announces a refresh')
    updated('SOME_OTHER_KEY')
    assert.equal(reader.calls.length, 2, 'another credential does not refresh this account')
    updated('COMMANDCODE_API_KEY')
    await until(() => reader.calls.length === 3)
    reader.push(sampleReport({ usage: { ...sampleReport().usage, totalCount: 42 } }))
    await until(() => panelValues.at(-1).calls.detail.startsWith('共 42 次'))
    const patch = await guide.actions.save({}, {
      locale: 'zh-CN', value: { values: { 'data.apiKey': '  sk-native-guide-1234  ' } },
    })
    assert.deepEqual(patch, [{ type: 'patch', data: { apiKey: '' } }])
    assert.deepEqual(registered.saved, ['sk-native-guide-1234'])
    await until(() => reader.calls.length === 4)
    reader.push(sampleReport({ usage: { ...sampleReport().usage, totalCount: 43 } }))
    await until(() => panelValues.at(-1).calls.detail.startsWith('共 43 次'))
    await assert.rejects(guide.actions.save({}, { locale: 'zh-CN', value: { values: { 'data.apiKey': '   ' } } }), /不能为空/)
    stopStrip()
    stopPanel()
    stopGuide()
    registered.effects.forEach((dispose) => dispose())
    assert.equal(hub.subscriberCount, 0)
  })
})
