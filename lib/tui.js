#!/usr/bin/env node
/**
 * Standalone read-only terminal dashboard for Command Code account usage.
 *
 * It talks directly to the same read-only usage endpoints as the settings
 * page, resolves the API key only from an environment variable (never from a
 * file written here, never printed) and can replay a saved usage report with
 * --snapshot for offline or deterministic use. No DSH plugin service is
 * required, so this works when the host has no Web UI.
 */

import { readFileSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { fetchUsageReport, formatDuration, windowPercent } from './usage.js'
import { redactText } from './redaction.js'

const PACKAGE_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const ANSI = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m',
}
const HELP = [
  `commandcode-tui ${PACKAGE_VERSION} — Command Code 只读终端用量看板`,
  '',
  '用法:',
  '  commandcode-tui [选项]',
  '  node lib/tui.js [选项]',
  '',
  '选项:',
  '  --once                 只输出一次，不进入交互模式',
  '  --interval <秒>        自动刷新间隔，1–3600，默认 30',
  '  --base-url <URL>       用量 API 根地址，默认 https://api.commandcode.ai',
  '  --key-env <NAME>       API Key 环境变量名，默认 COMMANDCODE_API_KEY',
  '  --snapshot <FILE>      从保存的 usage report JSON 读取，不访问网络、不需要 Key',
  '  --width <列数>         渲染宽度 40–160，默认取终端宽度（最大 120）',
  '  --color <auto|always|never>  颜色输出，默认 auto（NO_COLOR 生效）',
  '  --no-color             等同于 --color never',
  '  -h, --help             显示帮助',
  '  -V, --version          显示版本',
  '',
  '交互键: q 退出 · r 立即刷新 · 自动刷新由 --interval 控制',
  '只读：不保存 Key、不修改模型或配置、不发送提示词。',
].join('\n')

function safeText(value, limit = 300) {
  return redactText(value, [], { limit, collapseWhitespace: true })
}

function paint(text, code, color) {
  return color ? `${code}${text}${ANSI.reset}` : text
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function numberText(value) {
  const number = finiteNumber(value)
  if (number === undefined) return '—'
  return Number.isInteger(number) ? String(number) : String(Math.round(number * 100) / 100)
}

function percentText(value) {
  const number = finiteNumber(value)
  return number === undefined ? '—' : `${Math.round(Math.min(100, Math.max(0, number * 100)))}%`
}

function costText(value) {
  const number = finiteNumber(value)
  if (number === undefined) return '不可用'
  if (number === 0) return '$0'
  if (Math.abs(number) >= 0.0001) return `$${number.toFixed(4)}`
  return `$${number.toExponential(1)}`
}

function timestampText(value) {
  if (typeof value !== 'string' || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return safeText(value, 40)
  return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

function bar(percent, width) {
  if (!Number.isFinite(percent)) return `[${'?'.repeat(width)}] —`
  const clamped = Math.min(100, Math.max(0, percent))
  const filled = Math.round((clamped / 100) * width)
  return `[${'#'.repeat(filled)}${'-'.repeat(width - filled)}] ${Math.round(clamped)}%`
}

function usageColor(percent, exceeded) {
  if (exceeded === true || (Number.isFinite(percent) && percent >= 90)) return ANSI.red
  if (Number.isFinite(percent) && percent >= 70) return ANSI.yellow
  return ANSI.green
}

/**
 * Render one pure frame. All report strings are redacted and every unknown
 * number stays textually unknown instead of being shown as zero.
 */
export function renderDashboard(report, { width = 80, color = false, now = Date.now(),
  source = 'live', interactive = false, intervalSec = 30, error = undefined } = {}) {
  const columns = Math.max(40, Math.min(160, Number.isFinite(width) ? Math.floor(width) : 80))
  const barWidth = Math.max(10, Math.min(24, columns - 52))
  const lines = []
  const divider = '-'.repeat(Math.min(columns, 72))
  const section = (title) => lines.push(paint(`-- ${title} ${'-'.repeat(Math.max(4, divider.length - title.length - 4))}`, ANSI.dim, color))
  lines.push(paint('COMMAND CODE // TERMINAL USAGE', ANSI.bold + ANSI.cyan, color))
  const fetched = timestampText(report?.fetchedAt)
  lines.push(paint(`只读看板 · 来源: ${source === 'snapshot' ? 'snapshot 文件' : '实时用量 API'}${fetched === '' ? '' : ` · 抓取: ${fetched}`}`, ANSI.dim, color))
  if (report === null || typeof report !== 'object' || Array.isArray(report)) {
    lines.push('报告不可用：需要 usage report JSON 对象。')
    return lines.join('\n')
  }
  const account = report.account !== null && typeof report.account === 'object' ? report.account : {}
  const plan = report.plan !== null && typeof report.plan === 'object' ? report.plan : {}
  const who = account.userName ?? account.name ?? account.id
  lines.push(`账户  ${who === undefined || who === '' ? '未知' : safeText(who, 80)}`)
  const planParts = []
  if (typeof plan.name === 'string' && plan.name !== '') planParts.push(safeText(plan.name, 60))
  else if (typeof plan.planId === 'string' && plan.planId !== '') planParts.push(safeText(plan.planId, 60))
  if (typeof plan.status === 'string' && plan.status !== '') planParts.push(`(${safeText(plan.status, 30)})`)
  if (typeof plan.source === 'string' && plan.source !== '') planParts.push(`来源 ${safeText(plan.source, 30)}`)
  lines.push(`档位  ${planParts.length === 0 ? '未知' : planParts.join(' · ')}`)
  if (typeof report.blocked === 'string' && report.blocked !== '') {
    lines.push(paint(`阻断  ${safeText(report.blocked, 80)}`, ANSI.red, color))
  }

  section('用量与费用')
  const usage = report.usage !== null && typeof report.usage === 'object' ? report.usage : undefined
  if (usage === undefined) {
    lines.push('请求  不可用')
    lines.push('费用  不可用')
  } else {
    lines.push(`请求  总计 ${numberText(usage.totalCount)} · 完成 ${numberText(usage.completedCount)} · 失败 ${numberText(usage.failedCount)} · 成功率 ${percentText(usage.successRate)}`)
    const basis = typeof usage.periodBasis === 'string' && usage.periodBasis !== '' ? ` · ${safeText(usage.periodBasis, 40)}` : ''
    lines.push(`费用  ${costText(usage.totalCost)}${basis}`)
    lines.push(`Token  总 ${numberText(usage.totalTokens)} · 输入 ${numberText(usage.totalTokensIn)} · 输出 ${numberText(usage.totalTokensOut)}`)
  }

  section('额度窗口')
  const credits = report.credits !== null && typeof report.credits === 'object' ? report.credits : undefined
  const monthly = report.monthly !== null && typeof report.monthly === 'object' ? report.monthly : undefined
  let quotaLines = 0
  if (monthly?.known === true && Number.isFinite(monthly.usedPercent)) {
    const barText = bar(monthly.usedPercent, barWidth)
    lines.push(`${'本月'.padEnd(8)} ${paint(barText, usageColor(monthly.usedPercent, false), color)} ${numberText(monthly.used)} / ${numberText(monthly.cap)} credits · 余 ${numberText(monthly.remaining)}`)
    quotaLines += 1
  } else if (Number.isFinite(credits?.monthlyCredits)) {
    const reason = typeof monthly?.reason === 'string' ? ` · ${safeText(monthly.reason, 50)}` : ''
    lines.push(`${'本月'.padEnd(8)} 余额 ${numberText(credits.monthlyCredits)} credits · 上限未知${reason}`)
    quotaLines += 1
  } else if (monthly !== undefined) {
    lines.push(`${'本月'.padEnd(8)} 未知${typeof monthly.reason === 'string' ? ` · ${safeText(monthly.reason, 50)}` : ''}`)
    quotaLines += 1
  }
  const windowLine = (label, window) => {
    if (window === null || typeof window !== 'object') return
    const used = finiteNumber(window.used)
    const cap = finiteNumber(window.cap)
    const percent = windowPercent(window)
    let state
    if (Number.isFinite(percent) && used !== undefined && cap !== undefined) {
      state = `${paint(bar(percent, barWidth), usageColor(percent, window.exceeded), color)} ${numberText(used)} / ${numberText(cap)} credits`
    } else if (used !== undefined) state = `已用 ${numberText(used)} credits · 上限未知`
    else if (cap !== undefined) state = `上限 ${numberText(cap)} credits · 已用未知`
    else state = '未知'
    if (window.exceeded === true) state += ' · 已超限'
    if (Number.isFinite(window.resetAt)) {
      state += window.resetAt > now
        ? ` · ${formatDuration((window.resetAt - now) / 1000)} 后重置`
        : ' · 重置时间已过'
    }
    lines.push(`${label.padEnd(8)} ${state}`)
    quotaLines += 1
  }
  windowLine('5 小时', credits?.fiveHour)
  windowLine('每周', credits?.weekly)
  if (credits !== undefined) {
    const extras = []
    if (Number.isFinite(credits.purchasedCredits)) extras.push(`购入 ${numberText(credits.purchasedCredits)}`)
    if (Number.isFinite(credits.freeCredits)) extras.push(`赠送 ${numberText(credits.freeCredits)}`)
    if (extras.length > 0) {
      lines.push(`余额    ${extras.join(' · ')} credits`)
      quotaLines += 1
    }
  }
  if (quotaLines === 0) lines.push('额度  不可用（报告未包含额度窗口）')

  const failures = Array.isArray(report.failures) ? report.failures : []
  const warnings = Array.isArray(report.warnings) ? report.warnings : []
  if (failures.length > 0) {
    lines.push(paint(`失败端点 (${failures.length})`, ANSI.yellow, color))
    for (const failure of failures.slice(0, 8)) lines.push(`  - ${safeText(failure)}`)
  }
  if (warnings.length > 0) {
    lines.push(paint(`警告 (${warnings.length})`, ANSI.yellow, color))
    for (const warning of warnings.slice(0, 8)) lines.push(`  - ${safeText(warning)}`)
  }
  if (typeof error === 'string' && error !== '') {
    lines.push(paint(`刷新错误  ${safeText(error)}`, ANSI.red, color))
  }
  lines.push('')
  lines.push(paint(interactive
    ? `q 退出 · r 立即刷新 · 每 ${intervalSec}s 自动刷新`
    : '单次输出（--once / 非 TTY）。交互模式：q 退出 · r 刷新 · 每 --interval 秒自动刷新', ANSI.dim, color))
  return lines.join('\n')
}

/** Parse and validate CLI flags without reading or echoing any credential. */
export function parseTuiArgs(argv, env = process.env) {
  const options = {
    once: false, intervalSec: 30, baseURL: 'https://api.commandcode.ai',
    keyEnv: 'COMMANDCODE_API_KEY', snapshotPath: undefined, width: undefined,
    color: env?.NO_COLOR !== undefined ? 'never' : 'auto', help: false, version: false,
  }
  const args = Array.isArray(argv) ? argv : []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    const valueOf = () => {
      if (index + 1 >= args.length) throw new Error(`选项 ${arg} 需要一个值`)
      index += 1
      return args[index]
    }
    if (arg === '--once') options.once = true
    else if (arg === '--no-color') options.color = 'never'
    else if (arg === '-h' || arg === '--help') options.help = true
    else if (arg === '-V' || arg === '--version') options.version = true
    else if (arg === '--interval') {
      const value = valueOf()
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 3600) {
        throw new Error('--interval 必须是 1–3600 的整数秒')
      }
      options.intervalSec = Number(value)
    } else if (arg === '--base-url') {
      const value = valueOf()
      let url
      try { url = new URL(value) } catch { throw new Error('--base-url 不是有效 URL') }
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('--base-url 只支持 http/https')
      options.baseURL = value.replace(/\/+$/, '')
    } else if (arg === '--key-env') {
      const value = valueOf()
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new Error('--key-env 必须是环境变量名')
      options.keyEnv = value
    } else if (arg === '--snapshot') options.snapshotPath = valueOf()
    else if (arg === '--width') {
      const value = valueOf()
      if (!/^\d+$/.test(value) || Number(value) < 40 || Number(value) > 160) {
        throw new Error('--width 必须是 40–160 的整数')
      }
      options.width = Number(value)
    } else if (arg === '--color') {
      const value = valueOf()
      if (!['auto', 'always', 'never'].includes(value)) throw new Error('--color 只能是 auto、always 或 never')
      options.color = value
    } else throw new Error(`未知选项: ${arg}`)
  }
  return options
}

/** Read an offline usage report from a saved JSON snapshot. */
export async function loadSnapshotReport(path) {
  let text
  try { text = await readFile(path, 'utf8') } catch (error) {
    throw new Error(`无法读取 snapshot 文件: ${error instanceof Error ? error.code ?? error.message : String(error)}`)
  }
  let report
  try { report = JSON.parse(text) } catch { throw new Error('snapshot 文件不是有效 JSON') }
  if (report === null || typeof report !== 'object' || Array.isArray(report)) {
    throw new Error('snapshot 文件必须是 usage report JSON 对象')
  }
  return report
}

async function loadReport(options, env) {
  if (options.snapshotPath !== undefined) {
    return { report: await loadSnapshotReport(options.snapshotPath), source: 'snapshot' }
  }
  const key = typeof env?.[options.keyEnv] === 'string' ? env[options.keyEnv].trim() : ''
  if (key === '') throw new Error(`未设置环境变量 ${options.keyEnv}；请设置 API Key，或使用 --snapshot FILE`)
  return { report: await fetchUsageReport(key, options.baseURL), source: 'live' }
}

async function runInteractive(options, env, runtime, color, width) {
  const stdout = runtime.stdout ?? process.stdout
  const stdin = runtime.stdin ?? process.stdin
  const processRef = runtime.process ?? process
  let report
  let source = 'live'
  let lastError
  let busy = false
  let stopped = false
  let resolveDone
  const done = new Promise((resolvePromise) => { resolveDone = resolvePromise })
  const draw = () => {
    const frame = renderDashboard(report, {
      width, color, source, interactive: true, intervalSec: options.intervalSec, error: lastError,
    })
    stdout.write(`${color ? '\x1b[2J\x1b[H' : ''}${frame}\n`)
  }
  const refresh = async (initial = false) => {
    if (busy || stopped) return
    busy = true
    try {
      const loaded = await loadReport(options, env)
      report = loaded.report
      source = loaded.source
      lastError = undefined
    } catch (error) {
      lastError = safeText(error instanceof Error ? error.message : error, 300)
      if (initial) {
        busy = false
        throw error
      }
    } finally { busy = false }
    if (!stopped) draw()
  }
  await refresh(true)
  const rawBefore = typeof stdin.isRaw === 'boolean' ? stdin.isRaw : undefined
  try {
    if (typeof stdin.setRawMode === 'function') stdin.setRawMode(true)
    stdin.resume?.()
    stdin.setEncoding?.('utf8')
  } catch { /* input may be a non-raw pipe; timed refresh still works */ }
  let timer
  const quit = () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    stdin.removeListener?.('data', onData)
    processRef.removeListener?.('SIGINT', quit)
    try {
      if (typeof stdin.setRawMode === 'function') stdin.setRawMode(rawBefore === true)
      stdin.pause?.()
    } catch { /* terminal already closed */ }
    stdout.write(`${ANSI.reset}\n`)
    resolveDone()
  }
  const onData = (chunk) => {
    for (const character of String(chunk)) {
      if (character === 'q' || character === 'Q' || character === '\u0003') { quit(); return }
      if (character === 'r' || character === 'R') { void refresh(); return }
    }
  }
  processRef.once?.('SIGINT', quit)
  stdin.on?.('data', onData)
  timer = setInterval(() => { void refresh() }, options.intervalSec * 1000)
  await done
  return 0
}

/** Programmatic/CLI entry. Returns an exit code instead of calling process.exit. */
export async function runCli(argv, runtime = {}) {
  const env = runtime.env ?? process.env
  const stdout = runtime.stdout ?? process.stdout
  const stderr = runtime.stderr ?? process.stderr
  const stdin = runtime.stdin ?? process.stdin
  let options
  try {
    options = parseTuiArgs(argv, env)
    if (options.help) {
      stdout.write(`${HELP}\n`)
      return 0
    }
    if (options.version) {
      stdout.write(`${PACKAGE_VERSION}\n`)
      return 0
    }
    const color = options.color === 'always'
      || (options.color === 'auto' && stdout.isTTY === true && env?.NO_COLOR === undefined && env?.TERM !== 'dumb')
    const width = options.width ?? (Number.isInteger(stdout.columns)
      ? Math.min(120, Math.max(40, stdout.columns)) : 80)
    const interactive = options.once !== true && stdout.isTTY === true && stdin.isTTY === true
    if (interactive) return await runInteractive(options, env, { ...runtime, stdout, stdin }, color, width)
    const { report, source } = await loadReport(options, env)
    stdout.write(`${renderDashboard(report, { width, color, source })}\n`)
    return 0
  } catch (error) {
    stderr.write(`commandcode-tui: ${safeText(error instanceof Error ? error.message : error, 500)}\n`)
    return 1
  }
}

const invokedPath = process.argv[1] === undefined ? undefined
  : await realpath(resolve(process.argv[1])).catch(() => resolve(process.argv[1]))
const invoked = invokedPath === undefined ? '' : pathToFileURL(invokedPath).href
const current = pathToFileURL(await realpath(fileURLToPath(import.meta.url))).href
if (invoked === current) {
  process.exitCode = await runCli(process.argv.slice(2))
}
