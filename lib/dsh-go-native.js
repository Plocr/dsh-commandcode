/**
 * Optional native dsh-go surfaces for the Command Code account.
 *
 * The normal DSH host never gets a `dshGo` service, so the injected callback
 * does not run and this module has no timers or network activity. Inside the
 * dsh-go local engine the strip and panel subscribe to one small hub: it reads
 * the account usage through the host's existing readUsage function only while
 * at least one native surface is visible, coalesces subscribers and refreshes
 * at most once a minute. A failed refresh keeps the last good figures and
 * marks them stale; an absent credential never shows old account data.
 */

export const DSH_GO_STRIP_ID = 'cc-usage'
export const DSH_GO_PANEL_ID = 'cc-usage-panel'
export const DSH_GO_GUIDE_PANEL_ID = 'cc-guide'
export const DSH_GO_MODELS_PANEL_ID = 'cc-models'
export const DSH_GO_REFRESH_MS = 60_000
export const DSH_GO_STRIP_MAX_CHARS = 24
export const DSH_GO_PLANS = ['go', 'goat', 'pro', 'max']

const WORDS = {
  zh: {
    title: 'Command Code 用量',
    guide: '新手指南',
    guideIntro: '五步完成接入。API Key 只保存在 DSH 凭据库中，不会写入插件配置或导出文件。',
    guideStep1Title: '连接 Command Code 账户',
    guideStep1Body: '在下方粘贴 Command Code API Key，再点「保存密钥」。保存成功后会立刻刷新账户与用量；密钥只写入 DSH 凭据库，不回显，也不会进入插件配置或导出文件。',
    guideStep2Title: '自动识别套餐',
    guideStep2Body: '保存后自动识别 Go / GOAT / Pro / Max；Go 需在「模型与档位」点击同意并启用。',
    guideStep3Title: '同步模型',
    guideStep3Body: '自动同步默认开启；在「模型与档位」点「同步 / 发布模型」把当前档位模型发布到 DSH。',
    guideStep4Title: '个性化与功能设置',
    guideStep4Body: '搜索、ZDR、多账户与界面个性化请使用 Web/桌面版设置；原生面板提供用量、档位与模型价格概览。',
    guideStep5Title: '开始对话',
    guideStep5Body: '回到对话的模型选择器选择 Command Code 模型，或在「模型与档位」打开模型页。',
    apiKey: 'API 密钥',
    models: '模型与档位',
    modelsTitle: '模型与档位',
    modelsCurrent: (plan) => `当前档位：${plan}`,
    modelsSelect: '选择档位',
    modelsSync: '同步 / 发布模型',
    modelsOpen: '打开模型页',
    modelsSummary: (selected, published) => `已选 ${selected} 个 · 已发布 ${published} 个`,
    modelsEmpty: '暂无模型清单，先同步一次。',
    modelsAutoOn: '自动同步已开启。',
    modelsAutoOff: '自动同步已关闭，可手动发布模型。',
    modelsHint: '切换档位后点「同步 / 发布模型」。发布失败不会改动当前对话的模型设置。',
    modelsPublishing: '正在同步并发布模型…',
    modelsPublishDone: (selected, published) => `已发布 ${published} / 已选 ${selected} 个模型。`,
    modelsPublishFailed: '模型发布失败，请检查 API Key、网络和档位后重试。',
    modelsPlanFailed: '档位未能保存，请稍后重试。',
    modelsLoading: '正在读取档位与模型状态…',
    modelsPricing: '官方模型价格（前 8 个）',
    peakBadge: '高峰',
    offPeakBadge: '低谷',
    peakShort: '峰',
    offPeakShort: '谷',
    peakTitle: '峰谷价格',
    peakSchedule: (windows) => windows ? `高峰时段：${windows}；其余时间为低谷价` : '官方目录未给出明确的高峰时段',
    goStatusEnabled: 'Go 实验适配器已启用',
    goStatusConsent: '检测到 Go 订阅，需同意后启用（非官方）',
    goStatusKill: 'Go 实验兼容已被全局停用',
    goStatusNoModels: 'Go 模型目录尚未就绪',
    goStatusDetected: '当前为 Go 档，尚未启用实验适配器',
    goStatusIdle: 'Go 档由独立 commandcode-go 适配器提供',
    goEnable: '同意并启用 Go',
    goDisable: '撤销 Go 同意',
    goHint: 'Go 为非官方实验兼容，可能失效或导致账号受限；仅确认 Go 账户可启用。',
    goEnabling: '正在启用 Go…',
    goEnabledNotice: 'Go 已启用',
    goDisableNotice: 'Go 已停用',
    goEnableFailed: 'Go 启用失败，请确认同意与网络后重试。',
    goDisableFailed: 'Go 停用失败，请稍后重试。',
    guideStep1Done: '已连接',
    guideStep1Todo: '待配置',
    guideStep1Wait: '读取中',
    guidePlan: (plan) => `当前 ${plan}`,
    guideConnected: (account) => account ? `已连接：${account}` : '已连接 Command Code 账户',
    guideConnecting: '正在读取账户用量…',
    guideNotConnected: '尚未配置 API Key。',
    guideKeyPlaceholder: '粘贴 Command Code API Key',
    guideKeyHint: '保存后自动写入 DSH 凭据库并清空输入，不会回显到面板数据。',
    guideSaveKey: '保存密钥',
    guideKeyEmpty: 'API Key 不能为空。',
    guideKeyInvalid: 'API Key 只能包含不含空格的可见 ASCII 字符，最长 16384 个字符。',
    guideKeySaveFailed: '密钥未能保存，请确认 DSH 凭据库可写后重试。',
    refreshStatus: '刷新用量',
    fiveHour: '5 小时',
    weekly: '每周',
    monthly: '月度',
    quotaDetails: '额度明细 · 积分',
    requests: '本期调用',
    tokens: '本期 Token',
    cost: '本期成本',
    periodCredits: '本期积分消耗',
    account: '账户',
    refresh: '刷新用量',
    refreshing: '正在刷新用量…',
    loading: '正在读取 Command Code 用量…',
    waitingFirst: '等待首次读取',
    updatedAt: (time) => `更新于 ${time}`,
    noData: '暂无数据',
    noKey: '尚未配置 API Key，请到「全部功能 › 新手引导」粘贴密钥。',
    invalidKey: 'API Key 无效或已撤销，请检查 DSH 中保存的密钥。',
    offline: '暂时无法连接 Command Code，请检查网络后重试。',
    rateLimited: 'Command Code 账户接口正在限流，请稍后重试。',
    misconfigured: 'Command Code API 地址配置无效，请检查 DSH 设置。',
    unavailable: '用量数据暂时不可用，请稍后重试。',
    live: 'Command Code 账户汇总',
    partial: '部分账户数据暂时不可用，已显示能读到的部分。',
    stale: (reason) => `数据已过期：${reason}`,
    staleGeneric: '数据已过期，请刷新后重试。',
    resets: (duration) => `${duration} 后重置`,
    usedCap: (used, cap) => `已用 ${used}/${cap}`,
    usedOnly: (used) => `已用 ${used} · 上限未知`,
    capOnly: (cap) => `上限 ${cap} · 已用未知`,
    exhausted: '额度已用尽',
    monthlyDetail: (remaining, used) => `可用 ${remaining} · 已用 ${used}`,
    monthlyRemaining: (remaining) => `可用 ${remaining}`,
    monthlyCap: (cap) => `上限 ${cap}`,
    monthlyUnknown: (remaining) => `可用 ${remaining} · 月度上限未知`,
    callsUnit: '次',
    callsFailedShort: (failed) => `失败 ${failed}`,
    tokensInShort: (input) => `入 ${input}`,
    tokensOutShort: (output) => `出 ${output}`,
    estimatedShort: '估算',
    costUnknown: '成本未知',
    callsTotal: (total) => `共 ${total} 次`,
    callsFailed: (failed) => `失败 ${failed} 次`,
    tokensTotal: (total) => `总 ${total}`,
    tokensSplit: (input, output) => `输入 ${input} · 输出 ${output}`,
    tokensInput: (input) => `输入 ${input}`,
    tokensOutput: (output) => `输出 ${output}`,
    estimatedCost: (cost) => `${cost} · 估算`,
    consumedCredits: (credits) => `${credits} 积分`,
    strip: (five, weekly, monthly) => `5时${five} · 周${weekly} · 月${monthly}`,
    stripLoading: 'Command Code 读取中',
    stripNoKey: 'Command Code 未配置密钥',
    stripInvalid: 'Command Code 密钥无效',
    stripRateLimited: 'Command Code 限流',
    stripQuotaExhausted: 'Command Code 额度已用尽',
    stripOffline: 'Command Code 不可用',
    stripUnavailable: 'Command Code 暂无数据',
    stripEmpty: 'Command Code 暂无数据',
  },
  en: {
    title: 'Command Code usage',
    guide: 'Quick start',
    guideIntro: 'Get connected in five steps. The API key stays in DSH credentials and is never written into plugin config or exports.',
    guideStep1Title: 'Connect your Command Code account',
    guideStep1Body: 'Paste a Command Code API key below and tap Save key. Account status and usage refresh immediately after saving. The key goes only into DSH credentials, is never shown again, and never enters plugin config or exports.',
    guideStep2Title: 'Detect the plan automatically',
    guideStep2Body: 'Detects Go / GOAT / Pro / Max after saving. For Go, approve and enable it in Models & tier.',
    guideStep3Title: 'Sync models',
    guideStep3Body: 'Automatic sync is on by default. Open Models & tier and select Sync / publish models to publish them to DSH.',
    guideStep4Title: 'Personalization and feature settings',
    guideStep4Body: 'Use the Web/Desktop settings for search, ZDR, multi-account and UI personalization. Native panels show usage, plans and a compact price overview.',
    guideStep5Title: 'Start chatting',
    guideStep5Body: 'Go back to the chat model picker and choose a Command Code model, or open the models page from Models & tier.',
    apiKey: 'API key',
    models: 'Models & tier',
    modelsTitle: 'Models & tier',
    modelsCurrent: (plan) => `Current tier: ${plan}`,
    modelsSelect: 'Choose a tier',
    modelsSync: 'Sync / publish models',
    modelsOpen: 'Open models',
    modelsSummary: (selected, published) => `${selected} selected · ${published} published`,
    modelsEmpty: 'No model inventory yet. Run a sync first.',
    modelsAutoOn: 'Automatic sync is on.',
    modelsAutoOff: 'Automatic sync is off. You can publish models manually.',
    modelsHint: 'Choose a tier, then tap Sync / publish models. A failed publish leaves the current chat model setting unchanged.',
    modelsPublishing: 'Syncing and publishing models…',
    modelsPublishDone: (selected, published) => `Published ${published} of ${selected} selected models.`,
    modelsPublishFailed: 'Model publishing failed. Check the API key, network, and tier, then retry.',
    modelsPlanFailed: 'The tier could not be saved. Try again later.',
    modelsLoading: 'Reading tier and model status…',
    modelsPricing: 'Official model prices (first 8)',
    peakBadge: 'Peak',
    offPeakBadge: 'Off-peak',
    peakShort: 'P',
    offPeakShort: 'O',
    peakTitle: 'Peak pricing',
    peakSchedule: (windows) => windows ? `Peak window: ${windows}; all other times are off-peak` : 'The official catalog does not state a clear peak window',
    goStatusEnabled: 'Go experimental adapter enabled',
    goStatusConsent: 'Go subscription detected; consent is required (unofficial)',
    goStatusKill: 'Go experimental compatibility is disabled by kill switch',
    goStatusNoModels: 'Go model catalog is not ready',
    goStatusDetected: 'Go tier is configured but the experimental adapter is not enabled',
    goStatusIdle: 'Go tier uses the independent commandcode-go adapter',
    goEnable: 'Agree and enable Go',
    goDisable: 'Withdraw Go consent',
    goHint: 'Go is an unofficial experimental compatibility and may fail or risk account restrictions. Enable only for a confirmed Go account.',
    goEnabling: 'Enabling Go…',
    goEnabledNotice: 'Go enabled',
    goDisableNotice: 'Go disabled',
    goEnableFailed: 'Go could not be enabled. Check consent and network, then retry.',
    goDisableFailed: 'Go could not be disabled. Try again later.',
    guideStep1Done: 'Connected',
    guideStep1Todo: 'Needs setup',
    guideStep1Wait: 'Checking',
    guidePlan: (plan) => `Current ${plan}`,
    guideConnected: (account) => account ? `Connected: ${account}` : 'Command Code account connected',
    guideConnecting: 'Loading account usage…',
    guideNotConnected: 'No API key is configured yet.',
    guideKeyPlaceholder: 'Paste your Command Code API key',
    guideKeyHint: 'Saving writes to DSH credentials and clears the field. The value is never echoed in panel data.',
    guideSaveKey: 'Save key',
    guideKeyEmpty: 'API key cannot be empty.',
    guideKeyInvalid: 'API key must contain only visible ASCII characters without spaces, up to 16384 characters.',
    guideKeySaveFailed: 'The key was not saved. Check that DSH credentials are writable and try again.',
    refreshStatus: 'Refresh usage',
    fiveHour: '5 hours',
    weekly: 'Weekly',
    monthly: 'Monthly',
    quotaDetails: 'Quota details · credits',
    requests: 'Requests this period',
    tokens: 'Tokens this period',
    cost: 'Cost this period',
    periodCredits: 'Credits this period',
    account: 'Account',
    refresh: 'Refresh usage',
    refreshing: 'Refreshing usage…',
    loading: 'Loading Command Code usage…',
    waitingFirst: 'Waiting for the first read',
    updatedAt: (time) => `Updated ${time}`,
    noData: 'No data yet',
    noKey: 'No API key configured. Open All features › Quick start to add one.',
    invalidKey: 'The API key is invalid or revoked. Check the key saved in DSH.',
    offline: 'Command Code is unreachable. Check the network and try again.',
    rateLimited: 'Command Code is rate-limiting account requests. Try again shortly.',
    misconfigured: 'The Command Code API URL is invalid. Check DSH settings.',
    unavailable: 'Usage data is temporarily unavailable. Try again later.',
    live: 'Command Code account summary',
    partial: 'Some account data is unavailable; showing the parts that were read.',
    stale: (reason) => `Stale data: ${reason}`,
    staleGeneric: 'Stale data. Refresh and try again.',
    resets: (duration) => `resets in ${duration}`,
    usedCap: (used, cap) => `${used}/${cap} used`,
    usedOnly: (used) => `${used} used · cap unknown`,
    capOnly: (cap) => `${cap} max · usage unknown`,
    exhausted: 'Quota exhausted',
    monthlyDetail: (remaining, used) => `${remaining} left · ${used} used`,
    monthlyRemaining: (remaining) => `${remaining} left`,
    monthlyCap: (cap) => `${cap} max`,
    monthlyUnknown: (remaining) => `${remaining} left · monthly cap unknown`,
    callsUnit: 'requests',
    callsFailedShort: (failed) => `${failed} failed`,
    tokensInShort: (input) => `${input} in`,
    tokensOutShort: (output) => `${output} out`,
    estimatedShort: 'estimated',
    costUnknown: 'cost unknown',
    callsTotal: (total) => `${total} total`,
    callsFailed: (failed) => `${failed} failed`,
    tokensTotal: (total) => `${total} total`,
    tokensSplit: (input, output) => `${input} in · ${output} out`,
    tokensInput: (input) => `${input} in`,
    tokensOutput: (output) => `${output} out`,
    estimatedCost: (cost) => `${cost} · estimated`,
    consumedCredits: (credits) => `${credits} credits`,
    strip: (five, weekly, monthly) => `5h${five} · W${weekly} · M${monthly}`,
    stripLoading: 'Command Code: loading',
    stripNoKey: 'Command Code: no API key',
    stripInvalid: 'Command Code: invalid key',
    stripRateLimited: 'Command Code throttled',
    stripQuotaExhausted: 'Quota exhausted',
    stripOffline: 'Command Code offline',
    stripUnavailable: 'Command Code: unavailable',
    stripEmpty: 'Command Code: no data',
  },
}

export function dshGoWords(locale) {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? WORDS.en : WORDS.zh
}

const finite = (value) => typeof value === 'number' && Number.isFinite(value)
const nonNegative = (value) => (finite(value) && value >= 0 ? value : undefined)
const clear = (value) => Math.min(Math.max(value, 0), 100)

function compactCount(value) {
  if (!finite(value)) return undefined
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`
  return String(value)
}

function formatCredits(value) {
  if (!finite(value)) return undefined
  if (Number.isInteger(value)) return String(value)
  const magnitude = Math.abs(value)
  const digits = magnitude >= 0.01 ? value.toFixed(2) : magnitude >= 0.001 ? value.toFixed(3) : value.toExponential(1)
  return value < 0 && !digits.startsWith('-') ? `-${digits}` : digits
}

function formatCost(value) {
  if (!finite(value)) return undefined
  const sign = value < 0 ? '-' : ''
  const magnitude = Math.abs(value)
  if (magnitude === 0 || magnitude >= 0.0001) return `${sign}$${magnitude.toFixed(magnitude < 1 ? 4 : 2)}`
  return `${sign}${magnitude.toExponential(1)}`
}

function formatPercent(value) {
  const n = clear(value)
  if (n === 0) return '0%'
  if (n < 1) return `${n.toFixed(2)}%`
  if (n < 10) return `${n.toFixed(1)}%`
  return `${Math.round(n)}%`
}

function stripPercent(value) {
  if (!finite(value)) return '—'
  const n = clear(value)
  if (n === 0) return '0%'
  if (n < 1) return '<1%'
  return `${Math.round(n)}%`
}

function formatDuration(seconds) {
  const total = Math.max(Math.round(Number(seconds) || 0), 0)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

function hashTime(ms) {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fitStrip(text) {
  return Array.from(String(text)).slice(0, DSH_GO_STRIP_MAX_CHARS).join('')
}

function windowPercent(window) {
  if (window === null || typeof window !== 'object') return undefined
  const usedKnown = window.usedKnown !== false && finite(window.used)
  const capKnown = window.capKnown !== false && finite(window.cap)
  if (!usedKnown || !capKnown || window.cap <= 0) return undefined
  return clear((window.used / window.cap) * 100)
}

function windowDetail(window, w, nowMs) {
  if (window === null || typeof window !== 'object') return w.noData
  const usedKnown = window.usedKnown !== false && finite(window.used)
  const capKnown = window.capKnown !== false && finite(window.cap)
  const used = usedKnown ? formatCredits(window.used) : undefined
  const cap = capKnown ? formatCredits(window.cap) : undefined
  const parts = []
  if (used !== undefined && cap !== undefined) parts.push(w.usedCap(used, cap))
  else if (used !== undefined) parts.push(w.usedOnly(used))
  else if (cap !== undefined) parts.push(w.capOnly(cap))
  else if (window.exceeded === true) parts.push(w.exhausted)
  if (finite(window.resetAt) && window.resetAt > 0) {
    const seconds = Math.max(Math.round((window.resetAt - nowMs) / 1000), 0)
    parts.push(w.resets(formatDuration(seconds)))
  }
  return parts.length > 0 ? parts.join(' · ') : w.noData
}

function monthlyInfo(monthly, w) {
  if (monthly === null || typeof monthly !== 'object') return { percent: undefined, detail: w.noData }
  if (monthly.known !== true) {
    const remaining = nonNegative(monthly.remaining)
    return {
      percent: undefined,
      detail: remaining !== undefined ? w.monthlyUnknown(formatCredits(remaining)) : w.noData,
    }
  }
  const percent = finite(monthly.usedPercent) ? clear(monthly.usedPercent) : undefined
  const remaining = nonNegative(monthly.remaining)
  const used = nonNegative(monthly.used)
  const cap = nonNegative(monthly.cap)
  const parts = []
  if (remaining !== undefined && used !== undefined) parts.push(w.monthlyDetail(formatCredits(remaining), formatCredits(used)))
  else if (remaining !== undefined) parts.push(w.monthlyRemaining(formatCredits(remaining)))
  if (cap !== undefined) parts.push(w.monthlyCap(formatCredits(cap)))
  return { percent, detail: parts.length > 0 ? parts.join(' · ') : w.noData }
}

function callsMetric(usage, w) {
  const empty = { value: '—', caption: '' }
  if (usage === null || typeof usage !== 'object') return empty
  const totalCount = nonNegative(usage.totalCount)
  const completed = nonNegative(usage.completedCount)
  const failed = nonNegative(usage.failedCount)
  const total = totalCount ?? (completed !== undefined && failed !== undefined ? completed + failed : undefined)
  if (total === undefined) return empty
  const caption = [w.callsUnit]
  if (failed !== undefined && failed > 0) caption.push(w.callsFailedShort(compactCount(failed)))
  return { value: compactCount(total), caption: caption.join(' · ') }
}

function tokensMetric(usage, w) {
  const empty = { value: '—', caption: '' }
  if (usage === null || typeof usage !== 'object') return empty
  const input = nonNegative(usage.totalTokensIn)
  const output = nonNegative(usage.totalTokensOut)
  const total = nonNegative(usage.totalTokens) ?? (input !== undefined && output !== undefined ? input + output : undefined)
  const parts = []
  if (input !== undefined) parts.push(w.tokensInShort(compactCount(input)))
  if (output !== undefined) parts.push(w.tokensOutShort(compactCount(output)))
  return { value: total === undefined ? '—' : compactCount(total), caption: parts.join(' · ') }
}

function costMetric(totalCost, creditsUsed, w) {
  const value = totalCost === undefined ? '—' : formatCost(totalCost)
  const parts = []
  if (creditsUsed !== undefined) parts.push(w.consumedCredits(creditsUsed))
  if (totalCost !== undefined) parts.push(w.estimatedShort)
  else if (creditsUsed !== undefined) parts.push(w.costUnknown)
  return { value: value ?? '—', caption: parts.join(' · ') }
}

function accountLabel(report) {
  const account = report?.account !== null && typeof report?.account === 'object' ? report.account : {}
  const plan = report?.plan !== null && typeof report?.plan === 'object' ? report.plan : {}
  const name = typeof account.userName === 'string' && account.userName
    ? account.userName
    : typeof account.name === 'string' && account.name ? account.name : ''
  const tier = typeof plan.name === 'string' && plan.name
    ? plan.name
    : typeof report?.subscription?.title === 'string' && report.subscription.title ? report.subscription.title : ''
  return [name, tier].filter(Boolean).join(' · ') || '—'
}

/** Official windows are UTC; the native client displays the device's local clock. */
function localPeakSchedule(windows, language = 'zh') {
  const text = String(windows ?? '').trim()
  const match = /^(.+?)\s+UTC,\s*(.+)$/i.exec(text)
  if (!match) return text
  const intervals = []
  for (const piece of match[1].split('&')) {
    const range = /^(\d{1,2})\s*[–—:-]\s*(\d{1,2})$/.exec(piece.trim())
    if (!range) return text
    intervals.push([Number(range[1]), Number(range[2])])
  }
  const dayIndex = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }
  const days = new Set()
  for (const part of match[2].split(',').map((item) => item.trim()).filter(Boolean)) {
    const range = /^([A-Za-z]{3})(?:\s*[–-]\s*([A-Za-z]{3}))?$/.exec(part)
    if (!range) return text
    const start = dayIndex[range[1].toLowerCase()]
    const end = range[2] ? dayIndex[range[2].toLowerCase()] : start
    if (start === undefined || end === undefined) return text
    for (let day = start; ; day = (day + 1) % 7) {
      days.add(day)
      if (day === end) break
    }
  }
  if (days.size === 0) return text
  const offset = -new Date().getTimezoneOffset()
  const shifts = new Set()
  const localIntervals = []
  for (const [start, end] of intervals) {
    const startMinute = start * 60 + offset
    const endMinute = end * 60 + offset
    const shift = Math.floor(startMinute / 1440)
    if (endMinute <= shift * 1440 || endMinute > (shift + 1) * 1440) return text
    const localStart = startMinute - shift * 1440
    const localEnd = endMinute - shift * 1440
    if (localStart < 0 || localStart >= 1440 || localEnd <= localStart || localEnd > 1440) return text
    shifts.add(shift)
    localIntervals.push([localStart, localEnd])
  }
  if (shifts.size !== 1) return text
  const shift = [...shifts][0]
  const localDays = new Set([...days].map((day) => ((day + shift) % 7 + 7) % 7))
  const ordered = [1, 2, 3, 4, 5, 6, 0]
  const names = language === 'en'
    ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    : ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const runs = []
  for (const day of ordered) {
    if (!localDays.has(day)) continue
    const last = runs.at(-1)
    if (last && ordered.indexOf(last.end) + 1 === ordered.indexOf(day)) last.end = day
    else runs.push({ start: day, end: day })
  }
  const label = (day) => names[ordered.indexOf(day)]
  const dayText = runs.map((run) => run.start === run.end
    ? label(run.start) : `${label(run.start)}${language === 'en' ? '–' : '至'}${label(run.end)}`).join(language === 'en' ? ', ' : '、')
  const minutes = (value) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
  const timeText = localIntervals.map(([start, end]) => `${minutes(start)}–${minutes(end)}`).join(' & ')
  let zone
  try {
    zone = new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', { timeZoneName: 'short' })
      .formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value
  } catch { /* offset-formatted times still beat UTC for display */ }
  const zoneLabel = language === 'en'
    ? `local time${zone ? ` (${zone})` : ''}` : `本地时间${zone ? `（${zone}）` : ''}`
  return language === 'en' ? `${timeText} ${dayText}, ${zoneLabel}` : `${timeText} ${dayText}，${zoneLabel}`
}

function peakSummaryText(peak, locale) {
  if (peak === null || typeof peak !== 'object' || typeof peak.windows !== 'string' || peak.windows === '') return ''
  const w = dshGoWords(locale)
  const language = typeof locale === 'string' && locale.toLowerCase().startsWith('en') ? 'en' : 'zh'
  return `${peak.isPeak === true ? w.peakBadge : w.offPeakBadge} · ${w.peakSchedule(localPeakSchedule(peak.windows, language))}`
}

function failureText(failure, w) {
  if (failure === 'missing') return w.noKey
  if (failure === 'invalid-key') return w.invalidKey
  if (failure === 'offline') return w.offline
  if (failure === 'rate-limited') return w.rateLimited
  if (failure === 'quota-exhausted') return w.exhausted
  if (failure === 'configuration') return w.misconfigured
  return w.unavailable
}

/**
 * Build the full JSON data model for the native usage panel.
 *
 * @param {{ report?: object, locale?: string, loading?: boolean, failure?: string,
 *           stale?: boolean, updatedAt?: number, now?: number }} state
 */
export function buildPanelData(state = {}) {
  const w = dshGoWords(state.locale)
  const nowMs = finite(state.now) ? state.now : Date.now()
  const report = state.report !== null && typeof state.report === 'object' ? state.report : undefined
  const loading = state.loading === true
  const stale = state.stale === true
  const failure = typeof state.failure === 'string' ? state.failure : undefined
  const emptyMessage = loading ? w.loading : failure ? failureText(failure, w) : w.noData
  const emptyUsage = {
    calls: { value: '—', caption: '' },
    tokens: { value: '—', caption: '' },
    cost: { value: '—', caption: '' },
  }
  const empty = {
    fiveHour: { percent: '—', detail: '—' },
    weekly: { percent: '—', detail: '—' },
    monthly: { percent: '—', detail: '—' },
    usage: emptyUsage,
    peakSummary: '',
  }
  if (report === undefined) {
    return {
      hasData: false,
      ...empty,
      peakSummary: peakSummaryText(state.peak, state.locale),
      account: '—',
      updated: loading ? w.waitingFirst : '',
      status: emptyMessage,
      footer: emptyMessage,
    }
  }

  const credits = report.credits !== null && typeof report.credits === 'object' ? report.credits : undefined
  const fiveHour = windowPercent(credits?.fiveHour)
  const weekly = windowPercent(credits?.weekly)
  const monthly = monthlyInfo(report.monthly, w)
  const usage = report.usage
  const totalCost = nonNegative(usage?.totalCost)
  const totalCredits = nonNegative(usage?.totalCredits)
  const creditsUsed = formatCredits(totalCredits)
  const updatedMs = Number.isFinite(Date.parse(report.fetchedAt)) ? Date.parse(report.fetchedAt) : state.updatedAt
  const time = hashTime(updatedMs)
  const updated = time === '' ? '' : w.updatedAt(time)
  const partial = Array.isArray(report.failures) && report.failures.length > 0

  let status = ''
  if (loading) status = w.refreshing
  else if (stale) status = failure ? w.stale(failureText(failure, w)) : w.staleGeneric
  else if (partial) status = w.partial
  else if (failure) status = failureText(failure, w)
  const account = accountLabel(report)
  const footer = [status, updated, account].filter(Boolean).join(' · ')

  return {
    hasData: true,
    fiveHour: {
      percent: fiveHour === undefined ? '—' : formatPercent(fiveHour),
      detail: windowDetail(credits?.fiveHour, w, nowMs),
    },
    weekly: {
      percent: weekly === undefined ? '—' : formatPercent(weekly),
      detail: windowDetail(credits?.weekly, w, nowMs),
    },
    monthly: {
      percent: monthly.percent === undefined ? '—' : formatPercent(monthly.percent),
      detail: monthly.detail,
    },
    usage: {
      calls: callsMetric(usage, w),
      tokens: tokensMetric(usage, w),
      cost: costMetric(totalCost, creditsUsed, w),
    },
    peakSummary: peakSummaryText(state.peak, state.locale),
    account,
    updated: loading && updated !== '' ? `${updated} · ${w.refreshing}` : updated,
    status,
    footer,
  }
}

/**
 * Build the one-line composer strip that opens the usage panel.
 *
 * @param {{ report?: object, locale?: string, loading?: boolean, failure?: string,
 *           stale?: boolean }} state
 */
export function buildStripData(state = {}) {
  const w = dshGoWords(state.locale)
  const report = state.report !== null && typeof state.report === 'object' ? state.report : undefined
  const loading = state.loading === true
  const stale = state.stale === true
  const failure = typeof state.failure === 'string' ? state.failure : undefined
  if (report === undefined) {
    let text
    if (loading) text = w.stripLoading
    else if (failure === 'missing') text = w.stripNoKey
    else if (failure === 'invalid-key') text = w.stripInvalid
    else if (failure === 'offline') text = w.stripOffline
    else if (failure === 'rate-limited') text = w.stripRateLimited
    else if (failure === 'quota-exhausted') text = w.stripQuotaExhausted
    else if (failure === 'configuration' || failure === 'unavailable') text = w.stripUnavailable
    else text = w.stripEmpty
    const tone = loading ? 'muted' : failure === 'missing' ? 'warn' : failure ? 'bad' : 'muted'
    return { text: fitStrip(text), icon: 'chart', tone }
  }
  const credits = report.credits !== null && typeof report.credits === 'object' ? report.credits : undefined
  const five = windowPercent(credits?.fiveHour)
  const weekly = windowPercent(credits?.weekly)
  const monthly = report.monthly?.known === true && finite(report.monthly.usedPercent) ? clear(report.monthly.usedPercent) : undefined
  const base = w.strip(stripPercent(five), stripPercent(weekly), stripPercent(monthly))
  const peakPrefix = state.peak !== null && typeof state.peak === 'object'
    ? `${state.peak.isPeak === true ? w.peakShort : w.offPeakShort} ` : ''
  const exceeded = credits?.fiveHour?.exceeded === true || credits?.weekly?.exceeded === true
    || (five !== undefined && five >= 100) || (weekly !== undefined && weekly >= 100)
    || (monthly !== undefined && monthly >= 100)
  const partial = Array.isArray(report.failures) && report.failures.length > 0 && !report.blocked
  const tone = stale || partial ? 'warn' : exceeded ? 'bad' : 'good'
  return { text: fitStrip(`${peakPrefix}${stale ? '!' : ''}${base}`), icon: 'chart', tone }
}

/**
 * Build the localized data model for the native quick-start panel. The guide
 * explains the native flow while making it explicit that the credential itself
 * is entered through DSH's web settings/onboarding, never in a native custom
 * view (dsh-go has no password field for plugin views).
 */
export function buildGuideData(state = {}) {
  const w = dshGoWords(state.locale)
  const report = state.report !== null && typeof state.report === 'object' ? state.report : undefined
  const loading = state.loading === true
  const stale = state.stale === true
  const failure = typeof state.failure === 'string' ? state.failure : undefined
  let connection
  let step1
  if (loading && report === undefined) {
    connection = w.guideConnecting
    step1 = w.guideStep1Wait
  } else if (stale) {
    connection = failure ? w.stale(failureText(failure, w)) : w.staleGeneric
    step1 = w.guideStep1Todo
  } else if (report !== undefined) {
    const label = accountLabel(report)
    connection = w.guideConnected(label === '—' ? '' : label)
    step1 = w.guideStep1Done
  } else if (failure === 'missing') {
    connection = w.guideNotConnected
    step1 = w.guideStep1Todo
  } else if (failure !== undefined) {
    connection = failureText(failure, w)
    step1 = w.guideStep1Todo
  } else {
    connection = w.guideNotConnected
    step1 = w.guideStep1Todo
  }
  const planned = state.plan ?? report?.plan?.name ?? report?.subscription?.title ?? 'GOAT'
  const plan = String(planned).trim() === '' ? 'GOAT' : String(planned).trim().toUpperCase()
  return { apiKey: '', step1, plan: w.guidePlan(plan), connection }
}

function classifyBlocked(report) {
  if (report?.blocked === 'invalid-key') return 'invalid-key'
  if (report?.blocked === 'rate-limited') return 'rate-limited'
  if (report?.blocked === 'quota-exhausted') return 'quota-exhausted'
  if (report?.blocked === 'network' || report?.blocked === 'service-unavailable') return 'offline'
  return undefined
}

function classifyError(error) {
  const code = error?.code
  if (code === 'no-api-key') return 'missing'
  if (code === 'api-key-rejected') return 'invalid-key'
  if (code === 'usage-misconfigured') return 'configuration'
  if (code === 'usage-unavailable' || code === 'fetch-failed') return 'offline'
  return 'unavailable'
}

function hasAccountData(report) {
  return report !== null && typeof report === 'object'
    && (report.usage !== undefined || report.credits !== undefined || report.monthly !== undefined
      || report.plan !== undefined || report.subscription !== undefined)
}

/**
 * A shared, on-demand reader for the strip and panel. Exported for direct
 * tests without a dsh-go process.
 */
export function createDshGoUsageHub(options = {}) {
  const readUsage = options.readUsage
  if (typeof readUsage !== 'function') throw new TypeError('createDshGoUsageHub requires readUsage')
  const now = typeof options.now === 'function' ? options.now : Date.now
  const setIntervalFn = typeof options.setInterval === 'function' ? options.setInterval : setInterval
  const clearIntervalFn = typeof options.clearInterval === 'function' ? options.clearInterval : clearInterval
  const refreshMs = finite(options.refreshMs) && options.refreshMs >= 1000 ? options.refreshMs : DSH_GO_REFRESH_MS
  const subscribers = new Map()
  let nextId = 0
  let timer
  let disposed = false
  let loading = false
  let refreshing
  let controller
  let report
  let updatedAt = 0
  let failure
  let stale = false
  const planned = () => {
    try {
      const value = typeof options.getConfig === 'function' ? options.getConfig() : undefined
      return typeof value?.plan === 'string' && value.plan !== '' ? value.plan : 'goat'
    } catch {
      return 'goat'
    }
  }

  const readPeak = () => {
    if (typeof options.getPeak !== 'function') return undefined
    try { return options.getPeak() } catch { return undefined }
  }
  const state = (locale) => ({ report, locale, loading, failure, stale, updatedAt, plan: planned(), now: now(), peak: readPeak() })

  function emitAll() {
    for (const subscriber of subscribers.values()) {
      if (subscriber.kind === 'strip') subscriber.emit(buildStripData(state(subscriber.locale)))
      else if (subscriber.kind === 'guide') subscriber.emit(buildGuideData(state(subscriber.locale)))
      else subscriber.emit(buildPanelData(state(subscriber.locale)))
    }
  }

  function stopTimer() {
    if (timer === undefined) return
    clearIntervalFn(timer)
    timer = undefined
  }

  function startTimer() {
    if (timer !== undefined || disposed) return
    timer = setIntervalFn(() => { void refresh(false) }, refreshMs)
    timer?.unref?.()
  }

  function refresh(fresh = false) {
    if (disposed || subscribers.size === 0) return Promise.resolve(false)
    if (refreshing !== undefined) return refreshing
    loading = true
    // A background refresh with existing figures stays on screen without a
    // loading flash. Initial reads and explicit user refreshes show progress.
    if (report === undefined || fresh === true) emitAll()
    const abort = new AbortController()
    controller = abort
    refreshing = (async () => {
      try {
        const result = await readUsage(undefined, abort.signal, { fresh: fresh === true })
        if (disposed || abort.signal.aborted) return false
        const blockedFailure = classifyBlocked(result)
        if (blockedFailure !== undefined) {
          failure = blockedFailure
          stale = report !== undefined
          return false
        }
        if (hasAccountData(result)) {
          report = result
          failure = undefined
          stale = false
          const parsed = Number.isFinite(Date.parse(result.fetchedAt)) ? Date.parse(result.fetchedAt) : now()
          updatedAt = parsed
          return true
        }
        failure = 'unavailable'
        stale = report !== undefined
        return false
      } catch (error) {
        if (disposed || abort.signal.aborted) return false
        const kind = classifyError(error)
        if (kind === 'missing') {
          report = undefined
          updatedAt = 0
          stale = false
        } else {
          stale = report !== undefined
        }
        failure = kind
        return false
      } finally {
        if (controller === abort) {
          controller = undefined
          refreshing = undefined
          loading = false
          if (!disposed && subscribers.size > 0) emitAll()
        }
      }
    })()
    return refreshing
  }

  function subscribe(kind, emit, locale) {
    if (disposed) throw new Error('Command Code dsh-go usage hub is disposed')
    const id = ++nextId
    const subscriber = { kind, emit, locale }
    subscribers.set(id, subscriber)
    emit(kind === 'strip' ? buildStripData(state(locale))
      : kind === 'guide' ? buildGuideData(state(locale)) : buildPanelData(state(locale)))
    startTimer()
    if (refreshing === undefined) void refresh(false)
    let active = true
    return () => {
      if (!active) return
      active = false
      if (subscribers.get(id) === subscriber) subscribers.delete(id)
      if (subscribers.size === 0) stopTimer()
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    stopTimer()
    controller?.abort()
    controller = undefined
    subscribers.clear()
  }

  return {
    subscribe(kind, emit, locale) { return subscribe(kind, emit, locale) },
    refresh() { return refresh(true) },
    state(locale) { return state(locale) },
    dispose,
    get subscriberCount() { return subscribers.size },
  }
}

function normalizePlan(plan) {
  const value = typeof plan === 'string' ? plan.toLowerCase() : ''
  return DSH_GO_PLANS.includes(value) ? value : 'goat'
}

function modelNotice(error, w, fallback) {
  const code = error?.code
  if (code === 'no-api-key' || code === 'api-key-rejected' || code === 'usage-misconfigured'
    || code === 'usage-unavailable' || code === 'fetch-failed') {
    return failureText(classifyError(error), w)
  }
  return fallback
}

function compactContext(value) {
  if (!finite(value) || value <= 0) return '—'
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(Math.round(value))
}

function rateText(value) {
  if (!finite(value)) return '—'
  if (value === 0) return '$0'
  const amount = Math.abs(value)
  const raw = amount < 0.01 ? amount.toFixed(5) : amount < 1 ? amount.toFixed(4) : amount.toFixed(2)
  let text = raw.replace(/0+$/, '').replace(/\.$/, '')
  if (text.includes('.')) {
    const [whole, fraction] = text.split('.')
    text = `${whole}.${fraction.padEnd(2, '0')}`
  } else text = `${text}.00`
  return `$${text}`
}

function modelPriceSummary(state, w) {
  if (!Array.isArray(state.priceModels) || state.priceModels.length === 0) return ''
  return state.priceModels.map((model) => {
    if (model === null || typeof model !== 'object') return ''
    const context = compactContext(model.contextWindow)
    const intel = finite(model.intelligenceIndex) ? ` · ${model.intelligenceIndex.toFixed(1)}` : ''
    return `${model.name ?? '—'} · ${context}${intel} · ${rateText(model.input)}/${rateText(model.output)}/${rateText(model.cacheRead)}`
  }).filter(Boolean).join('\n')
}

/**
 * Build the compact data model for the native tier/model panel.
 *
 * @param {{ plan?: string, locale?: string, loading?: boolean, hasInventory?: boolean,
 *           selectedCount?: number, publishedCount?: number, autoSync?: boolean,
 *           notice?: string, failure?: string }} state
 */
export function buildModelsData(state = {}) {
  const w = dshGoWords(state.locale)
  const plan = normalizePlan(state.plan)
  const hasInventory = state.hasInventory === true
  const selected = nonNegative(state.selectedCount)
  const published = nonNegative(state.publishedCount)
  const summary = hasInventory && (selected !== undefined || published !== undefined)
    ? w.modelsSummary(selected ?? 0, published ?? 0)
    : w.modelsEmpty
  const go = state.go !== null && typeof state.go === 'object' ? state.go : {}
  let goStatus = ''
  if (go.registered === true) goStatus = w.goStatusEnabled
  else if (go.killSwitch === true) goStatus = w.goStatusKill
  else if (go.modelCatalogReady === false && go.visible === true) goStatus = w.goStatusNoModels
  else if (go.needsConsent === true) goStatus = w.goStatusConsent
  else if (go.visible === true) goStatus = w.goStatusDetected
  const goHint = go.visible === true || go.needsConsent === true ? w.goHint : ''
  const priceSummary = modelPriceSummary(state, w)
  let notice = ''
  if (state.loading === true) notice = w.modelsLoading
  else if (typeof state.notice === 'string' && state.notice !== '') notice = state.notice
  else if (typeof state.failure === 'string') notice = failureText(state.failure, w)
  return {
    plan,
    current: w.modelsCurrent(plan.toUpperCase()),
    summary,
    sync: state.autoSync === false ? w.modelsAutoOff : w.modelsAutoOn,
    notice,
    goStatus,
    goHint,
    goDetected: go.visible === true,
    goEnabled: go.registered === true,
    priceSummary,
  }
}

/**
 * A small on-demand state reader for the native tier/model panel. It never
 * touches credentials itself; the host callbacks are responsible for writing
 * plugin config or running a provider sync.
 */
export function createDshGoModelsHub(options = {}) {
  const subscribers = new Map()
  let nextId = 0
  let disposed = false
  let reading
  let state = {
    plan: 'goat', loading: true, hasInventory: false, selectedCount: 0, publishedCount: 0,
    autoSync: true, notice: '', failure: undefined, go: null, priceModels: [],
  }

  function emit() {
    for (const subscriber of subscribers.values()) {
      subscriber.emit(buildModelsData({ ...state, locale: subscriber.locale }))
    }
  }

  async function reload() {
    if (disposed) return state
    if (reading !== undefined) return reading
    state = { ...state, loading: true, failure: undefined }
    emit()
    reading = (async () => {
      try {
        if (typeof options.getModelState !== 'function') throw Object.assign(new Error('model state unavailable'), { code: 'unavailable' })
        const value = await options.getModelState()
        if (disposed) return state
        const selected = nonNegative(value?.selectedCount)
        const published = nonNegative(value?.publishedCount)
        state = {
          ...state,
          loading: false,
          plan: normalizePlan(value?.plan),
          hasInventory: value?.hasInventory === true || selected !== undefined || published !== undefined,
          selectedCount: selected ?? 0,
          publishedCount: published ?? 0,
          autoSync: value?.autoSync !== false,
          go: value?.go !== null && typeof value?.go === 'object' ? value.go : null,
          priceModels: Array.isArray(value?.priceModels) ? value.priceModels : [],
          failure: undefined,
        }
      } catch (error) {
        if (!disposed) state = { ...state, loading: false, failure: classifyError(error) }
      } finally {
        if (!disposed) emit()
      }
      return state
    })()
    try {
      return await reading
    } finally {
      reading = undefined
    }
  }

  function subscribe(emitData, locale) {
    if (disposed) throw new Error('Command Code dsh-go model hub is disposed')
    const id = ++nextId
    const subscriber = { emit: emitData, locale }
    subscribers.set(id, subscriber)
    emitData(buildModelsData({ ...state, locale }))
    void reload()
    return () => { subscribers.delete(id) }
  }

  async function changePlan(plan, locale) {
    if (disposed || !DSH_GO_PLANS.includes(plan)) return false
    const w = dshGoWords(locale)
    state = { ...state, notice: '', failure: undefined }
    emit()
    try {
      if (typeof options.setPlan !== 'function') throw Object.assign(new Error('tier changes unavailable'), { code: 'unavailable' })
      await options.setPlan(plan)
      await reload()
      return true
    } catch (error) {
      await reload()
      state = { ...state, notice: modelNotice(error, w, w.modelsPlanFailed) }
      emit()
      return false
    }
  }

  async function publish(locale) {
    if (disposed) return false
    const w = dshGoWords(locale)
    state = { ...state, notice: w.modelsPublishing, failure: undefined }
    emit()
    try {
      if (typeof options.publishModels !== 'function') throw Object.assign(new Error('model publishing unavailable'), { code: 'unavailable' })
      const result = await options.publishModels()
      await reload()
      const selected = nonNegative(result?.selectedCount) ?? state.selectedCount
      const published = nonNegative(result?.publishedCount) ?? state.publishedCount
      state = { ...state, notice: w.modelsPublishDone(selected, published) }
      emit()
      return true
    } catch (error) {
      await reload()
      state = { ...state, notice: modelNotice(error, w, w.modelsPublishFailed) }
      emit()
      return false
    }
  }

  async function enableGo(locale) {
    if (disposed) return false
    const w = dshGoWords(locale)
    state = { ...state, notice: w.goEnabling, failure: undefined }
    emit()
    try {
      if (typeof options.enableGo !== 'function') throw Object.assign(new Error('Go enable unavailable'), { code: 'unavailable' })
      await options.enableGo(true)
      await reload()
      state = { ...state, notice: w.goEnabledNotice }
      emit()
      return true
    } catch (error) {
      await reload()
      state = { ...state, notice: modelNotice(error, w, w.goEnableFailed) }
      emit()
      return false
    }
  }

  async function disableGo(locale) {
    if (disposed) return false
    const w = dshGoWords(locale)
    state = { ...state, notice: '', failure: undefined }
    emit()
    try {
      if (typeof options.disableGo !== 'function') throw Object.assign(new Error('Go disable unavailable'), { code: 'unavailable' })
      await options.disableGo()
      await reload()
      state = { ...state, notice: w.goDisableNotice }
      emit()
      return true
    } catch (error) {
      await reload()
      state = { ...state, notice: modelNotice(error, w, w.goDisableFailed) }
      emit()
      return false
    }
  }

  return {
    subscribe,
    reload,
    changePlan,
    publish,
    enableGo,
    disableGo,
    state(locale) { return { ...state, locale } },
    dispose() { disposed = true; subscribers.clear() },
    get subscriberCount() { return subscribers.size },
  }
}

/**
 * The native panel view. All changing values are bindings so the bridge can
 * send compact updates to the same view.
 */
export function dshGoPanelView(_scope, caps) {
  const w = dshGoWords(caps?.locale)
  return {
    type: 'stack',
    children: [
      {
        type: 'row',
        children: [
          { type: 'metric', label: w.fiveHour, value: { $: 'data.fiveHour.percent' } },
          { type: 'metric', label: w.weekly, value: { $: 'data.weekly.percent' } },
          { type: 'metric', label: w.monthly, value: { $: 'data.monthly.percent' } },
        ],
      },
      { type: 'text', text: { $: 'data.peakSummary' } },
      { type: 'text', text: w.quotaDetails, tone: 'muted' },
      {
        type: 'keyValue',
        items: [
          [w.fiveHour, { $: 'data.fiveHour.detail' }],
          [w.weekly, { $: 'data.weekly.detail' }],
          [w.monthly, { $: 'data.monthly.detail' }],
        ],
      },
      {
        type: 'row',
        children: [
          {
            type: 'metric',
            label: w.requests,
            value: { $: 'data.usage.calls.value' },
            caption: { $: 'data.usage.calls.caption' },
          },
          {
            type: 'metric',
            label: w.tokens,
            value: { $: 'data.usage.tokens.value' },
            caption: { $: 'data.usage.tokens.caption' },
          },
          {
            type: 'metric',
            label: w.cost,
            value: { $: 'data.usage.cost.value' },
            caption: { $: 'data.usage.cost.caption' },
          },
        ],
      },
      { type: 'text', text: { $: 'data.footer' }, tone: 'muted' },
      {
        type: 'actions',
        items: [
          { label: w.models, icon: 'robot', action: 'models' },
          { label: w.refresh, icon: 'refresh', action: 'refresh' },
        ],
      },
    ],
  }
}

/** The native tier and model-publishing panel. */
export function dshGoModelsView(_scope, caps) {
  const w = dshGoWords(caps?.locale)
  return {
    type: 'stack',
    children: [
      { type: 'text', text: { $: 'data.current' }, tone: 'muted' },
      {
        type: 'actions',
        items: [
          { label: 'Go', action: 'planGo' },
          { label: 'GOAT', action: 'planGoat' },
          { label: 'Pro', action: 'planPro' },
          { label: 'Max', action: 'planMax' },
        ],
      },
      { type: 'text', text: { $: 'data.summary' } },
      { type: 'text', text: { $: 'data.sync' }, tone: 'muted' },
      { type: 'text', text: { $: 'data.notice' }, tone: 'muted' },
      { type: 'text', text: { $: 'data.goStatus' }, tone: 'muted' },
      { type: 'text', text: { $: 'data.goHint' }, tone: 'muted' },
      {
        type: 'actions',
        items: [
          { label: w.goEnable, action: 'enableGo' },
          { label: w.goDisable, action: 'disableGo' },
        ],
      },
      { type: 'text', text: w.modelsPricing, tone: 'muted' },
      { type: 'text', text: { $: 'data.priceSummary' } },
      {
        type: 'actions',
        items: [
          { label: w.modelsSync, icon: 'refresh', action: 'publish' },
          { label: w.modelsOpen, icon: 'link', action: 'openModels' },
        ],
      },
      { type: 'text', text: w.modelsHint, tone: 'muted' },
    ],
  }
}

/** The native quick-start guide; account setup and native model controls stay in dsh-go. */
export function dshGoGuideView(_scope, caps) {
  const w = dshGoWords(caps?.locale)
  return {
    v: 2,
    type: 'form',
    submit: 'save',
    submitLabel: w.guideSaveKey,
    children: [
      { type: 'text', text: w.guideIntro, tone: 'muted' },
      { type: 'text', text: { $: 'data.connection' }, tone: 'muted' },
      {
        type: 'textField',
        label: w.apiKey,
        bind: 'data.apiKey',
        placeholder: w.guideKeyPlaceholder,
        maxLength: 2000,
        required: true,
      },
      { type: 'text', text: w.guideKeyHint, tone: 'muted' },
      {
        type: 'list',
        items: [
          { title: `1. ${w.guideStep1Title}`, subtitle: w.guideStep1Body, trailing: { $: 'data.step1' } },
          { title: `2. ${w.guideStep2Title}`, subtitle: w.guideStep2Body, trailing: { $: 'data.plan' } },
          { title: `3. ${w.guideStep3Title}`, subtitle: w.guideStep3Body },
          { title: `4. ${w.guideStep4Title}`, subtitle: w.guideStep4Body },
          { title: `5. ${w.guideStep5Title}`, subtitle: w.guideStep5Body },
        ],
      },
      {
        type: 'actions',
        items: [
          { label: w.models, icon: 'robot', action: 'models' },
          { label: w.refreshStatus, icon: 'refresh', action: 'refresh' },
        ],
      },
    ],
  }
}

/**
 * Register the package's optional native contributions. Normal DSH never
 * exposes `dshGo`; `ctx.inject` then keeps this callback dormant.
 */
export function registerDshGoNative(ctx, options = {}) {
  const hub = createDshGoUsageHub(options)
  const models = createDshGoModelsHub(options)
  ctx.inject(['dshGo'], (goCtx) => {
    goCtx.effect?.(() => () => { hub.dispose(); models.dispose() }, 'dsh-commandcode: dsh-go native hubs')
    goCtx.dshGo.strip(DSH_GO_STRIP_ID, (scope, emit, caps) => hub.subscribe('strip', emit, caps?.locale))
    goCtx.dshGo.panel(DSH_GO_PANEL_ID, {
      view: (scope, caps) => dshGoPanelView(scope, caps),
      data: (scope, emit, caps) => hub.subscribe('panel', emit, caps?.locale),
      actions: {
        models: () => [{ type: 'open', page: `panel:${DSH_GO_MODELS_PANEL_ID}` }],
        refresh: () => {
          void hub.refresh()
        },
      },
    })
    goCtx.dshGo.panel(DSH_GO_GUIDE_PANEL_ID, {
      view: (scope, caps) => dshGoGuideView(scope, caps),
      data: (scope, emit, caps) => hub.subscribe('guide', emit, caps?.locale),
      actions: {
        save: async (_scope, event) => {
          const w = dshGoWords(event?.locale)
          const raw = event?.value?.values?.['data.apiKey']
          if (typeof raw !== 'string' || raw.trim() === '') throw new Error(w.guideKeyEmpty)
          if (typeof options.saveApiKey !== 'function') throw new Error(w.guideKeySaveFailed)
          try {
            await options.saveApiKey(raw)
          } catch (error) {
            const code = error?.code
            if (code === 'api-key-empty') throw new Error(w.guideKeyEmpty)
            if (code === 'api-key-invalid') throw new Error(w.guideKeyInvalid)
            throw new Error(w.guideKeySaveFailed)
          }
          void hub.refresh()
          return [{ type: 'patch', data: { apiKey: '' } }]
        },
        refresh: () => {
          void hub.refresh()
        },
        models: () => [{ type: 'open', page: `panel:${DSH_GO_MODELS_PANEL_ID}` }],
      },
    })
    goCtx.dshGo.panel(DSH_GO_MODELS_PANEL_ID, {
      view: (scope, caps) => dshGoModelsView(scope, caps),
      data: (scope, emit, caps) => models.subscribe(emit, caps?.locale),
      actions: {
        planGo: async (_scope, event) => { await models.changePlan('go', event?.locale) },
        planGoat: async (_scope, event) => { await models.changePlan('goat', event?.locale) },
        planPro: async (_scope, event) => { await models.changePlan('pro', event?.locale) },
        planMax: async (_scope, event) => { await models.changePlan('max', event?.locale) },
        publish: async (_scope, event) => { await models.publish(event?.locale) },
        enableGo: async (_scope, event) => { await models.enableGo(event?.locale) },
        disableGo: async (_scope, event) => { await models.disableGo(event?.locale) },
        openModels: () => [{ type: 'open', page: 'models' }],
      },
    })
    // Native guides and settings save the API key into the credential store;
    // once the host announces it, refresh every native surface so a key saved
    // elsewhere is reflected immediately. Older hosts may not emit this event.
    if (typeof goCtx.on === 'function') {
      goCtx.on('credentials/reference-updated', (reference) => {
        let configuredReference = 'COMMANDCODE_API_KEY'
        try {
          const value = typeof options.getConfig === 'function' ? options.getConfig()?.targetApiKeyEnv : undefined
          if (typeof value === 'string' && value !== '') configuredReference = value
        } catch { /* keep the default reference */ }
        if (reference === configuredReference) {
          void hub.refresh()
          void models.reload()
        }
      })
    }
  })
  return { hub, models }
}
