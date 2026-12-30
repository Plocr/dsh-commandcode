import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, it } from 'node:test'

import {
  DSH_GO_GUIDE_PANEL_ID,
  DSH_GO_MODELS_PANEL_ID,
  DSH_GO_PANEL_ID,
  DSH_GO_PLANS,
  DSH_GO_REFRESH_MS,
  DSH_GO_STRIP_ID,
  DSH_GO_STRIP_MAX_CHARS,
  buildGuideData,
  buildModelsData,
  buildPanelData,
  buildStripData,
  createDshGoUsageHub,
  createDshGoModelsHub,
  dshGoGuideView,
  dshGoModelsView,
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
  it('declares one strip plus usage, quick-start and tier panels with valid ids, icons and placements', () => {
    const manifest = pkg.dshGo
    assert.equal(manifest.v, 1)
    assert.equal(manifest.icon, 'chart')
    assert.equal(manifest.contributes['composer.strip'].length, 1)
    assert.equal(manifest.contributes.panels.length, 3)
    const strip = manifest.contributes['composer.strip'][0]
    const panel = manifest.contributes.panels[0]
    const guide = manifest.contributes.panels.find((item) => item.id === DSH_GO_GUIDE_PANEL_ID)
    const models = manifest.contributes.panels.find((item) => item.id === DSH_GO_MODELS_PANEL_ID)
    assert.equal(strip.id, DSH_GO_STRIP_ID)
    assert.equal(strip.panel, DSH_GO_PANEL_ID)
    assert.equal(panel.id, DSH_GO_PANEL_ID)
    assert.ok(panel.placement.includes('session.tab'))
    assert.ok(panel.placement.includes('features'))
    assert.ok(panel.placement.includes('plugin'), 'plugin details primarily show usage')
    assert.ok(guide, 'the guide panel is declared')
    assert.ok(guide.placement.includes('features'))
    assert.equal(guide.placement.includes('plugin'), false, 'the tutorial is no longer in plugin details')
    assert.ok(models, 'the tier and model panel is declared')
    assert.ok(models.placement.includes('features'))
    assert.equal(DSH_GO_PLANS.join(','), 'go,goat,pro,max')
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

  it('builds a compact localized usage panel with quota details, usage metrics and only models plus refresh actions', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const view = dshGoPanelView({ sessionId: 's1' }, { locale })
      assert.equal(view.type, 'stack')
      assert.doesNotThrow(() => JSON.stringify(view))
      const [row, peakText, label, details, usage, footer, actions] = view.children
      assert.equal(row.type, 'row')
      assert.equal(row.children.length, 3)
      assert.ok(row.children.every((metric) => metric.type === 'metric' && typeof metric.value.$ === 'string'))
      assert.equal(peakText.type, 'text')
      assert.equal(peakText.text.$, 'data.peakSummary')
      assert.equal(label.type, 'text')
      assert.match(label.text, /额度明细|Quota details/)
      assert.equal(details.type, 'keyValue')
      assert.equal(details.items.length, 3, 'quota rows only; account and totals moved out of the key-value list')
      assert.ok(details.items.every(([, value]) => typeof value.$ === 'string'))
      assert.equal(usage.type, 'row')
      assert.equal(usage.children.length, 3)
      assert.ok(usage.children.every((metric) => metric.type === 'metric'
        && typeof metric.value.$ === 'string' && typeof metric.caption.$ === 'string'))
      assert.equal(footer.type, 'text')
      assert.equal(footer.text.$, 'data.footer')
      assert.deepEqual(actions.items.map((item) => [item.action, item.icon]), [['models', 'robot'], ['refresh', 'refresh']])
      for (const binding of [...row.children.map((metric) => metric.value.$),
        peakText.text.$,
        ...details.items.map(([, value]) => value.$),
        ...usage.children.flatMap((metric) => [metric.value.$, metric.caption.$]),
        footer.text.$]) {
        assert.match(binding, /^data(\.[A-Za-z0-9_]+)+$/)
      }
    }
    assert.equal(dshGoPanelView({}, { locale: 'zh-CN' }).children[0].children[0].label, '5 小时')
    assert.equal(dshGoPanelView({}, { locale: 'en-US' }).children[0].children[0].label, '5 hours')
    assert.equal(dshGoPanelView({}, { locale: 'zh-CN' }).children[4].children[0].label, '本期调用')
    assert.equal(dshGoPanelView({}, { locale: 'en-US' }).children[4].children[0].label, 'Requests this period')
  })

  it('builds a native tier panel with plan choices, publish and the dsh-go models page', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const view = dshGoModelsView({}, { locale })
      assert.equal(view.type, 'stack')
      assert.doesNotThrow(() => JSON.stringify(view))
      const [current, plans, summary, sync, notice, goStatus, goHint, goActions, priceTitle, priceSummary, actions, hint] = view.children
      assert.equal(current.text.$, 'data.current')
      assert.deepEqual(plans.items.map((item) => item.action), ['planGo', 'planGoat', 'planPro', 'planMax'])
      assert.deepEqual(plans.items.map((item) => item.label), ['Go', 'GOAT', 'Pro', 'Max'])
      assert.equal(summary.text.$, 'data.summary')
      assert.equal(sync.text.$, 'data.sync')
      assert.equal(notice.text.$, 'data.notice')
      assert.equal(goStatus.text.$, 'data.goStatus')
      assert.equal(goHint.text.$, 'data.goHint')
      assert.deepEqual(goActions.items.map((item) => item.action), ['enableGo', 'disableGo'])
      assert.equal(priceTitle.type, 'text')
      assert.equal(priceSummary.text.$, 'data.priceSummary')
      assert.deepEqual(actions.items.map((item) => [item.action, item.icon]), [['publish', 'refresh'], ['openModels', 'link']])
      assert.equal(hint.type, 'text')
    }
    const data = buildModelsData({
      locale: 'zh-CN', plan: 'pro', hasInventory: true, selectedCount: 6, publishedCount: 4, autoSync: true,
    })
    assert.deepEqual(data, {
      plan: 'pro',
      current: '当前档位：PRO',
      summary: '已选 6 个 · 已发布 4 个',
      sync: '自动同步已开启。',
      notice: '',
      goStatus: '', goHint: '', goDetected: false, goEnabled: false, priceSummary: '',
    })
    const empty = buildModelsData({ locale: 'en-US', plan: 'unknown', loading: true, autoSync: false })
    assert.equal(empty.plan, 'goat')
    assert.equal(empty.current, 'Current tier: GOAT')
    assert.equal(empty.summary, 'No model inventory yet. Run a sync first.')
    assert.equal(empty.sync, 'Automatic sync is off. You can publish models manually.')
    assert.match(empty.notice, /Reading tier/)
    const go = buildModelsData({ locale: 'zh-CN', plan: 'go', go: { visible: true, needsConsent: true, allowed: false, registered: false, modelCatalogReady: true } })
    assert.equal(go.plan, 'go')
    assert.equal(go.current, '当前档位：GO')
    assert.match(go.goStatus, /检测到 Go 订阅，需同意后启用/)
    assert.match(go.goHint, /非官方实验兼容/)
  })

  it('publishes from the tier hub, reports sanitized failures and keeps the last readable tier', async () => {
    let plan = 'goat'
    let failPlan = false
    let failPublish = false
    const hub = createDshGoModelsHub({
      getModelState: async () => ({ plan, selectedCount: 1, publishedCount: 0, hasInventory: true, autoSync: true }),
      setPlan: async (next) => {
        if (failPlan) throw Object.assign(new Error('secret sk-model-hub'), { code: 'fail' })
        plan = next
      },
      publishModels: async () => {
        if (failPublish) throw new Error('secret sk-model-hub')
        return { selectedCount: 1, publishedCount: 1 }
      },
    })
    const feed = []
    const stop = hub.subscribe((value) => feed.push(value), 'zh-CN')
    await until(() => feed.at(-1).summary === '已选 1 个 · 已发布 0 个')
    assert.equal(await hub.changePlan('pro', 'zh-CN'), true)
    assert.equal(feed.at(-1).current, '当前档位：PRO')
    assert.equal(feed.at(-1).notice, '')
    assert.equal(await hub.publish('zh-CN'), true)
    assert.match(feed.at(-1).notice, /已发布 1 \/ 已选 1 个模型/)
    failPublish = true
    assert.equal(await hub.publish('zh-CN'), false)
    assert.match(feed.at(-1).notice, /模型发布失败/)
    assert.equal(JSON.stringify(feed.at(-1)).includes('sk-model-hub'), false)
    failPlan = true
    assert.equal(await hub.changePlan('max', 'zh-CN'), false)
    assert.equal(feed.at(-1).current, '当前档位：PRO')
    assert.match(feed.at(-1).notice, /档位未能保存/)
    assert.equal(JSON.stringify(feed.at(-1)).includes('sk-model-hub'), false)
    stop()
    hub.dispose()
    assert.equal(hub.subscriberCount, 0)
    assert.throws(() => hub.subscribe(() => {}, 'zh-CN'), /disposed/)
  })

  it('builds a localized native form that saves an API key and keeps all five steps inside dsh-go', () => {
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
      assert.equal(list.items.length, 5)
      assert.equal(list.items[0].trailing.$, 'data.step1')
      assert.equal(list.items[1].trailing.$, 'data.plan')
      assert.deepEqual(actions.items.map((item) => [item.action, item.icon]), [['models', 'robot'], ['refresh', 'refresh']])
    }
    assert.match(dshGoGuideView({}, { locale: 'zh-CN' }).children[4].items[0].title, /连接 Command Code 账户/)
    assert.match(dshGoGuideView({}, { locale: 'en-US' }).children[4].items[0].title, /Connect your Command Code account/)
    const zhSteps = dshGoGuideView({}, { locale: 'zh-CN' }).children[4].items
    assert.match(zhSteps[1].subtitle, /Go.*模型与档位/)
    assert.match(zhSteps[2].subtitle, /模型与档位/)
    assert.match(zhSteps[3].subtitle, /Web\/桌面版设置/)
    assert.match(zhSteps[4].subtitle, /模型选择器/)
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
    assert.equal(data.fiveHour.detail, '已用 12/60 · 4h 5m 后重置')
    assert.equal(data.weekly.detail, '已用 6/60 · 2d 3h 后重置')
    assert.equal(data.monthly.detail, '可用 56 · 已用 14 · 上限 70')
    assert.deepEqual(data.usage.calls, { value: '40', caption: '次 · 失败 2' })
    assert.deepEqual(data.usage.tokens, { value: '1.0k', caption: '入 1.0k · 出 20' })
    assert.deepEqual(data.usage.cost, { value: '$1.25', caption: '8 积分 · 估算' })
    assert.equal(data.account, 'Ada · GOAT')
    assert.equal(data.status, '')
    assert.match(data.updated, /^更新于 \d{2}:\d{2}$/)
    assert.match(data.footer, /^更新于 \d{2}:\d{2} · Ada · GOAT$/)

    const strip = buildStripData({ report: sampleReport(), locale: 'zh-CN' })
    assert.deepEqual(strip, { text: '5时20% · 周10% · 月20%', icon: 'chart', tone: 'good' })
    assert.ok(charCount(strip.text) <= DSH_GO_STRIP_MAX_CHARS)

    const en = buildPanelData({ report: sampleReport(), locale: 'en-US', now: NOW })
    assert.equal(en.fiveHour.detail, '12/60 used · resets in 4h 5m')
    assert.equal(en.monthly.detail, '56 left · 14 used · 70 max')
    assert.deepEqual(en.usage.calls, { value: '40', caption: 'requests · 2 failed' })
    assert.deepEqual(en.usage.tokens, { value: '1.0k', caption: '1.0k in · 20 out' })
    assert.deepEqual(en.usage.cost, { value: '$1.25', caption: '8 credits · estimated' })
    assert.equal(en.status, '')
    assert.match(en.footer, /^Updated \d{2}:\d{2} · Ada · GOAT$/)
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
    assert.equal(data.fiveHour.detail, '已用 4 · 上限未知 · 1m 后重置')
    assert.equal(data.weekly.percent, '—')
    assert.equal(data.weekly.detail, '上限 60 · 已用未知')
    assert.equal(data.monthly.percent, '—')
    assert.equal(data.monthly.detail, '可用 56 · 月度上限未知')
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
      assert.equal(loading.footer, loading.status)
      assert.equal(missing.footer, missing.status)
      assert.deepEqual(loading.usage.calls, { value: '—', caption: '' })
      assert.equal(stripLoading.tone, 'muted')
      assert.equal(stripMissing.tone, 'warn')
      assert.ok(charCount(stripLoading.text) <= DSH_GO_STRIP_MAX_CHARS)
      assert.ok(charCount(stripMissing.text) <= DSH_GO_STRIP_MAX_CHARS)
      for (const failure of ['invalid-key', 'offline', 'rate-limited', 'quota-exhausted', 'configuration', 'unavailable']) {
        const strip = buildStripData({ locale, failure })
        assert.ok(charCount(strip.text) <= DSH_GO_STRIP_MAX_CHARS)
        assert.ok(charCount(strip.text) > 0)
        assert.ok(['warn', 'bad'].includes(strip.tone))
      }
    }
    assert.match(buildPanelData({ locale: 'zh-CN', failure: 'offline' }).status, /网络/)
    assert.match(buildPanelData({ locale: 'en-US', failure: 'offline' }).status, /unreachable/)
    assert.match(buildPanelData({ locale: 'zh-CN', failure: 'rate-limited' }).status, /限流/)
    assert.match(buildPanelData({ locale: 'en-US', failure: 'rate-limited' }).status, /rate-limiting/)
    assert.match(buildPanelData({ locale: 'zh-CN', failure: 'quota-exhausted' }).status, /额度已用尽/)
    assert.match(buildPanelData({ locale: 'en-US', failure: 'quota-exhausted' }).status, /Quota exhausted/)
    assert.equal(buildStripData({ locale: 'en-US', failure: 'rate-limited' }).text, 'Command Code throttled')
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
    assert.equal(panelFeed.at(-1).usage.calls.value, '41')
    assert.equal(panelFeed.at(-1).usage.calls.caption, '次 · 失败 1')

    reader.push(sampleReport())
    timers.tick()
    await until(() => reader.calls.length === 3)
    assert.equal(reader.calls.at(-1).options.fresh, false)
    reader.push(sampleReport())
    await until(() => panelFeed.at(-1).usage.calls.value === '40')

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
    assert.equal(panelFeed.at(-1).status, '')
    assert.deepEqual(panelFeed.at(-1).usage.calls, { value: '45', caption: '次' })
    assert.equal(stripFeed.at(-1).tone, 'good')

    reader.push(sampleReport({ failures: ['subscription:503'], blocked: undefined }))
    assert.equal(await hub.refresh(), true)
    assert.match(panelFeed.at(-1).status, /部分账户数据/)
    assert.equal(stripFeed.at(-1).tone, 'warn')

    reader.push(sampleReport({ blocked: 'invalid-key', failures: ['whoami:401'] }))
    assert.equal(await hub.refresh(), false)
    assert.match(panelFeed.at(-1).status, /API Key 无效/)
    assert.equal(stripFeed.at(-1).tone, 'warn')

    reader.push(sampleReport({ blocked: 'rate-limited', failures: ['whoami:429'] }))
    assert.equal(await hub.refresh(), false)
    assert.match(panelFeed.at(-1).status, /限流/)
    assert.equal(stripFeed.at(-1).tone, 'warn')

    reader.push(sampleReport({ blocked: 'quota-exhausted', failures: ['whoami:402'] }))
    assert.equal(await hub.refresh(), false)
    assert.match(panelFeed.at(-1).status, /额度已用尽/)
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

  it('registers nothing active without dshGo and wires usage, guide, tier controls and disposal when present', async () => {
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
    let currentPlan = 'goat'
    let selectedCount = 6
    let publishedCount = 4
    let modelReads = 0
    const { hub, models } = registerDshGoNative(active, {
      readUsage: reader.readUsage,
      now: () => NOW,
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
      getConfig: () => ({ plan: 'goat', targetApiKeyEnv: 'COMMANDCODE_API_KEY' }),
      saveApiKey: async (raw) => { registered.saved = [...(registered.saved ?? []), raw.trim()]; return { configured: true } },
      getModelState: async () => {
        modelReads += 1
        return { plan: currentPlan, selectedCount, publishedCount, hasInventory: true, autoSync: true }
      },
      setPlan: async (plan) => {
        registered.plans = [...(registered.plans ?? []), plan]
        currentPlan = plan
      },
      publishModels: async () => {
        registered.publishes = [...(registered.publishes ?? []), currentPlan]
        publishedCount = selectedCount
        return { selectedCount, publishedCount: publishedCount }
      },
    })
    assert.deepEqual([...registered.strips.keys()], [DSH_GO_STRIP_ID])
    assert.deepEqual([...registered.panels.keys()], [DSH_GO_PANEL_ID, DSH_GO_GUIDE_PANEL_ID, DSH_GO_MODELS_PANEL_ID])
    const panel = registered.panels.get(DSH_GO_PANEL_ID)
    const guide = registered.panels.get(DSH_GO_GUIDE_PANEL_ID)
    const modelPanel = registered.panels.get(DSH_GO_MODELS_PANEL_ID)
    assert.equal(panel.view({}, { locale: 'zh-CN' }).type, 'stack')
    assert.equal(guide.view({}, { locale: 'en-US' }).type, 'form')
    assert.equal(modelPanel.view({}, { locale: 'zh-CN' }).type, 'stack')
    const stripValues = []
    const panelValues = []
    const guideValues = []
    const modelValues = []
    const stopStrip = registered.strips.get(DSH_GO_STRIP_ID)({}, (value) => stripValues.push(value), { locale: 'en-US' })
    const stopPanel = panel.data({ sessionId: 's1' }, (value) => panelValues.push(value), { locale: 'zh-CN' })
    const stopGuide = guide.data({}, (value) => guideValues.push(value), { locale: 'zh-CN' })
    const stopModels = modelPanel.data({}, (value) => modelValues.push(value), { locale: 'zh-CN' })
    assert.equal(reader.calls.length, 1)
    assert.equal(guideValues.at(-1).step1, '读取中')
    assert.equal(panel.actions.refresh({ sessionId: 's1' }, { locale: 'en-US' }), undefined)
    assert.equal(panel.actions.guide, undefined, 'the usage panel is not a tutorial launcher')
    assert.deepEqual(panel.actions.models({}, { locale: 'zh-CN' }), [{ type: 'open', page: `panel:${DSH_GO_MODELS_PANEL_ID}` }])
    assert.deepEqual(guide.actions.models({}, { locale: 'zh-CN' }), [{ type: 'open', page: `panel:${DSH_GO_MODELS_PANEL_ID}` }])
    assert.deepEqual(modelPanel.actions.openModels({}, { locale: 'zh-CN' }), [{ type: 'open', page: 'models' }])
    assert.equal(guide.actions.openWeb, undefined, 'native onboarding does not bounce to the web app')
    assert.equal(guide.actions.refresh({}, { locale: 'zh-CN' }), undefined)
    await until(() => modelValues.at(-1).summary === '已选 6 个 · 已发布 4 个')
    assert.equal(modelReads, 1)
    await modelPanel.actions.planPro({}, { locale: 'zh-CN' })
    assert.deepEqual(registered.plans, ['pro'])
    assert.equal(modelValues.at(-1).current, '当前档位：PRO')
    await modelPanel.actions.publish({}, { locale: 'zh-CN' })
    assert.deepEqual(registered.publishes, ['pro'])
    assert.equal(modelValues.at(-1).summary, '已选 6 个 · 已发布 6 个')
    assert.equal(modelValues.at(-1).notice, '已发布 6 / 已选 6 个模型。')
    reader.push(sampleReport())
    await until(() => panelValues.at(-1).hasData === true)
    assert.equal(stripValues.at(-1).text, '5h20% · W10% · M20%')
    assert.equal(guideValues.at(-1).step1, '已连接')
    assert.equal(guideValues.at(-1).plan, '当前 GOAT')
    assert.equal(panel.actions.refresh({}, { locale: 'zh-CN' }), undefined)
    await until(() => reader.calls.length === 2)
    assert.equal(reader.calls.at(-1).options.fresh, true)
    reader.push(sampleReport({ usage: { ...sampleReport().usage, totalCount: 41 } }))
    await until(() => panelValues.at(-1).usage.calls.value === '41')
    const updated = registered.events['credentials/reference-updated']
    assert.equal(typeof updated, 'function', 'saving the native credential announces a refresh')
    updated('SOME_OTHER_KEY')
    assert.equal(reader.calls.length, 2, 'another credential does not refresh this account')
    assert.equal(modelReads, 3, 'another credential does not reload the tier panel')
    updated('COMMANDCODE_API_KEY')
    await until(() => reader.calls.length === 3)
    await until(() => modelReads === 4)
    reader.push(sampleReport({ usage: { ...sampleReport().usage, totalCount: 42 } }))
    await until(() => panelValues.at(-1).usage.calls.value === '42')
    const patch = await guide.actions.save({}, {
      locale: 'zh-CN', value: { values: { 'data.apiKey': '  sk-native-guide-1234  ' } },
    })
    assert.deepEqual(patch, [{ type: 'patch', data: { apiKey: '' } }])
    assert.deepEqual(registered.saved, ['sk-native-guide-1234'])
    await until(() => reader.calls.length === 4)
    reader.push(sampleReport({ usage: { ...sampleReport().usage, totalCount: 43 } }))
    await until(() => panelValues.at(-1).usage.calls.value === '43')
    await assert.rejects(guide.actions.save({}, { locale: 'zh-CN', value: { values: { 'data.apiKey': '   ' } } }), /不能为空/)
    stopStrip()
    stopPanel()
    stopGuide()
    stopModels()
    assert.equal(models.subscriberCount, 0)
    registered.effects.forEach((dispose) => dispose())
    assert.equal(hub.subscriberCount, 0)
    assert.equal(models.subscriberCount, 0)
  })

  it('surfaces peak/off-peak pricing and local windows in native usage panel and strip', () => {
    const peak = {
      isPeak: true, nextPeakChangeAt: NOW + 45 * 60 * 1000,
      windows: '01–04 & 06–10 UTC, Mon–Fri',
    }
    const panel = buildPanelData({ report: sampleReport(), locale: 'zh-CN', now: NOW, peak })
    assert.match(panel.peakSummary, /^高峰 · 高峰时段：\d{2}:\d{2}–\d{2}:\d{2} & \d{2}:\d{2}–\d{2}:\d{2}/)
    assert.match(panel.peakSummary, /本地时间/)
    assert.doesNotMatch(panel.peakSummary, /01–04 & 06–10 UTC/)
    const strip = buildStripData({ report: sampleReport(), locale: 'zh-CN', peak })
    assert.equal(strip.text.startsWith('峰 '), true)
    assert.ok(charCount(strip.text) <= DSH_GO_STRIP_MAX_CHARS)
    const english = buildPanelData({ report: sampleReport(), locale: 'en-US', now: NOW, peak: { ...peak, isPeak: false } })
    assert.match(english.peakSummary, /^Off-peak · Peak window: \d{2}:\d{2}/)
    assert.match(english.peakSummary, /local time/)
    assert.equal(buildStripData({ report: sampleReport(), locale: 'en-US', peak: { ...peak, isPeak: false } }).text.startsWith('O '), true)
  })

  it('supports explicit Go consent, model pricing summary and price rows in the native model hub', async () => {
    let go = { visible: true, allowed: false, registered: false, needsConsent: true, killSwitch: false, modelCatalogReady: true }
    let enableCalls = 0
    let disableCalls = 0
    const hub = createDshGoModelsHub({
      getModelState: async () => ({
        plan: 'go', hasInventory: true, selectedCount: 7, publishedCount: 7, autoSync: true, go,
        priceModels: [{ name: 'DeepSeek V4.1 Flash 1214 (latest)', contextWindow: 1_000_000, intelligenceIndex: 40.6, input: 0.15, output: 0.6, cacheRead: 0.003 }],
      }),
      setPlan: async () => {},
      publishModels: async () => ({ selectedCount: 7, publishedCount: 7 }),
      enableGo: async (accepted) => {
        enableCalls += 1
        assert.equal(accepted, true)
        go = { ...go, allowed: true, registered: true, needsConsent: false }
      },
      disableGo: async () => {
        disableCalls += 1
        go = { ...go, allowed: false, registered: false, needsConsent: true }
      },
    })
    const values = []
    const stop = hub.subscribe((value) => values.push(value), 'zh-CN')
    await until(() => values.at(-1).current === '当前档位：GO')
    assert.match(values.at(-1).goStatus, /检测到 Go 订阅，需同意后启用/)
    assert.match(values.at(-1).goHint, /非官方实验兼容/)
    assert.match(values.at(-1).priceSummary, /DeepSeek V4\.1 Flash 1214 \(latest\).*1M.*40\.6.*\$0\.15\/\$0\.60\/\$0\.003/)
    assert.equal(await hub.enableGo('zh-CN'), true)
    assert.equal(enableCalls, 1)
    assert.match(values.at(-1).goStatus, /Go 实验适配器已启用/)
    assert.equal(values.at(-1).goEnabled, true)
    assert.equal(await hub.disableGo('zh-CN'), true)
    assert.equal(disableCalls, 1)
    assert.match(values.at(-1).goStatus, /检测到 Go 订阅，需同意后启用/)
    stop()
    hub.dispose()
  })
})
