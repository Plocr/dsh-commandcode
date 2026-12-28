import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { loadSnapshotReport, parseTuiArgs, renderDashboard, runCli } from '../lib/tui.js'

const NOW = Date.UTC(2026, 11, 28, 4, 0, 0)
const REPORT = {
  account: { userName: 'ada', id: 'u1' },
  plan: { name: 'GOAT', status: 'active', source: 'personal', planId: 'individual-goat' },
  usage: {
    totalCount: 40, completedCount: 38, failedCount: 2, successRate: 0.95, totalCost: 1.2345,
    totalTokens: 120, totalTokensIn: 100, totalTokensOut: 20, periodBasis: 'billing-period',
  },
  credits: {
    monthlyCredits: 10, purchasedCredits: 0, freeCredits: 0,
    fiveHour: { used: 1, cap: 2, usedKnown: true, capKnown: true, resetAt: NOW + 3_600_000, exceeded: false },
    weekly: { used: 4, cap: 10, usedKnown: true, capKnown: true, resetAt: NOW + 2 * 86_400_000 },
  },
  monthly: { known: true, used: 60, remaining: 10, cap: 70, usedPercent: (60 / 70) * 100 },
  failures: ['summary: failed with Bearer secret-token-123456'],
  warnings: ['subscription-status-unavailable'],
  fetchedAt: '2026-12-28T04:00:00.000Z',
}

describe('TUI argument parsing and snapshots', () => {
  it('parses defaults and explicit options without reading the key', () => {
    assert.deepEqual(parseTuiArgs([], {}), {
      once: false, intervalSec: 30, baseURL: 'https://api.commandcode.ai',
      keyEnv: 'COMMANDCODE_API_KEY', snapshotPath: undefined, width: undefined,
      color: 'auto', help: false, version: false,
    })
    assert.equal(parseTuiArgs([], { NO_COLOR: '1' }).color, 'never')
    const parsed = parseTuiArgs(['--once', '--interval', '15', '--base-url', 'http://localhost:8080/v1/',
      '--key-env', 'MY_KEY', '--width', '60', '--no-color', '--snapshot', 'report.json'], {})
    assert.equal(parsed.once, true)
    assert.equal(parsed.intervalSec, 15)
    assert.equal(parsed.baseURL, 'http://localhost:8080/v1')
    assert.equal(parsed.keyEnv, 'MY_KEY')
    assert.equal(parsed.width, 60)
    assert.equal(parsed.color, 'never')
    assert.equal(parsed.snapshotPath, 'report.json')
    assert.equal('key' in parsed, false)
  })

  it('rejects malformed flags and unsafe credential environment names', () => {
    for (const argv of [
      ['--interval', '0'], ['--interval', '3601'], ['--interval', 'abc'], ['--interval'],
      ['--base-url', 'ftp://example.test'], ['--key-env', 'BAD-NAME'], ['--key-env', 'sk-live-secret'],
      ['--width', '39'], ['--width', '161'], ['--color', 'sometimes'], ['--mystery'], ['--snapshot'],
    ]) {
      assert.throws(() => parseTuiArgs(argv, {}), Error, JSON.stringify(argv))
    }
  })

  it('loads a usage report snapshot and rejects non-object or malformed JSON', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'commandcode-tui-'))
    try {
      const good = join(folder, 'good.json')
      const array = join(folder, 'array.json')
      const bad = join(folder, 'bad.json')
      await writeFile(good, JSON.stringify(REPORT))
      await writeFile(array, '[]')
      await writeFile(bad, '{bad')
      assert.deepEqual(await loadSnapshotReport(good), REPORT)
      await assert.rejects(loadSnapshotReport(array), /必须是 usage report JSON 对象/)
      await assert.rejects(loadSnapshotReport(bad), /不是有效 JSON/)
      await assert.rejects(loadSnapshotReport(join(folder, 'missing.json')), /无法读取 snapshot 文件/)
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  })
})

describe('TUI rendering', () => {
  it('renders account, plan, usage, credit windows, reset countdowns and redacted failures', () => {
    const text = renderDashboard(REPORT, { width: 80, color: false, now: NOW, source: 'snapshot' })
    assert.match(text, /COMMAND CODE \/\/ TERMINAL USAGE/)
    assert.match(text, /只读看板 · 来源: snapshot 文件 · 抓取: 2026-12-28 04:00:00 UTC/)
    assert.match(text, /账户  ada/)
    assert.match(text, /档位  GOAT · \(active\) · 来源 personal/)
    assert.match(text, /请求  总计 40 · 完成 38 · 失败 2 · 成功率 95%/)
    assert.match(text, /费用  \$1\.2345 · billing-period/)
    assert.match(text, /Token  总 120 · 输入 100 · 输出 20/)
    assert.match(text, /本月\s+\[#{20,24}-{0,4}\] 86% 60 \/ 70 credits · 余 10/)
    assert.match(text, /5 小时\s+\[#{10,24}-{0,14}\] 50% 1 \/ 2 credits · 1h 0m 后重置/)
    assert.match(text, /每周\s+\[#{10,24}-{0,14}\] 40% 4 \/ 10 credits · 2d 0h 后重置/)
    assert.match(text, /余额    购入 0 · 赠送 0 credits/)
    assert.match(text, /失败端点 \(1\)/)
    assert.match(text, /summary: failed with Bearer \[redacted\]/)
    assert.equal(text.includes('secret-token-123456'), false)
    assert.match(text, /警告 \(1\)/)
    assert.match(text, /subscription-status-unavailable/)
    assert.match(text, /单次输出/)
    assert.equal(text.includes('\x1b['), false)
    assert.equal(renderDashboard(REPORT, { color: true, now: NOW }).includes('\x1b['), true)
  })

  it('keeps unknown quotas and costs unknown instead of inventing zero', () => {
    const text = renderDashboard({
      credits: { fiveHour: { cap: 5, capKnown: true, usedKnown: false }, weekly: { used: 2, usedKnown: true, capKnown: false } },
      monthly: { known: false, reason: 'credit-balance-unavailable' },
    }, { now: NOW, color: false })
    assert.match(text, /账户  未知/)
    assert.match(text, /档位  未知/)
    assert.match(text, /请求  不可用/)
    assert.match(text, /费用  不可用/)
    assert.match(text, /本月\s+未知 · credit-balance-unavailable/)
    assert.match(text, /5 小时\s+上限 5 credits · 已用未知/)
    assert.match(text, /每周\s+已用 2 credits · 上限未知/)
    assert.equal(text.includes('上限 5 credits · 已用 0'), false)
    assert.match(renderDashboard(null, {}), /报告不可用/)
  })

  it('shows interactive controls and refresh errors with secret shapes redacted', () => {
    const text = renderDashboard(REPORT, { now: NOW, interactive: true, intervalSec: 15, color: false,
      error: 'refresh failed: Bearer refresh-secret-123456' })
    assert.match(text, /q 退出 · r 立即刷新 · 每 15s 自动刷新/)
    assert.match(text, /刷新错误  refresh failed: Bearer \[redacted\]/)
    assert.equal(text.includes('refresh-secret-123456'), false)
  })
})

describe('TUI CLI entry', () => {
  function memoryStream() {
    const chunks = []
    return {
      isTTY: false,
      chunks,
      write(value) { chunks.push(value) },
      text() { return chunks.join('') },
    }
  }

  it('prints help/version and exits zero', async () => {
    const stdout = memoryStream()
    const stderr = memoryStream()
    assert.equal(await runCli(['--help'], { env: {}, stdout, stderr }), 0)
    assert.match(stdout.text(), /Command Code 只读终端用量看板/)
    assert.match(stdout.text(), /--snapshot <FILE>/)
    const versionOut = memoryStream()
    assert.equal(await runCli(['--version'], { env: {}, stdout: versionOut, stderr, }),
      0)
    assert.match(versionOut.text(), /^\d+\.\d+\.\d+/)
  })

  it('renders a snapshot non-interactively with --once and no key', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'commandcode-tui-cli-'))
    try {
      const file = join(folder, 'usage.json')
      await writeFile(file, JSON.stringify(REPORT))
      const stdout = memoryStream()
      const stderr = memoryStream()
      const code = await runCli(['--snapshot', file, '--once', '--no-color'], { env: {}, stdout, stderr })
      assert.equal(code, 0, stderr.text())
      assert.match(stdout.text(), /COMMAND CODE \/\/ TERMINAL USAGE/)
      assert.match(stdout.text(), /档位  GOAT/)
      assert.equal(stdout.text().includes('\x1b['), false)
      assert.equal(stderr.text(), '')
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  })

  it('reports a missing credential without network access and redacts CLI errors', async () => {
    const stdout = memoryStream()
    const stderr = memoryStream()
    const code = await runCli(['--once', '--no-color'], { env: {}, stdout, stderr })
    assert.equal(code, 1)
    assert.equal(stdout.text(), '')
    assert.match(stderr.text(), /未设置环境变量 COMMANDCODE_API_KEY/)
    const badErr = memoryStream()
    const badOut = memoryStream()
    assert.equal(await runCli(['--sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ'], { env: {}, stdout: badOut, stderr: badErr }), 1)
    assert.equal(badErr.text().includes('sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ'), false)
    assert.match(badErr.text(), /未知选项: --\[redacted\]/)
  })

  it('handles raw-TTY interactive refresh and quit keys, reloads snapshots, and restores terminal state', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'commandcode-tui-interactive-'))
    const waitUntil = async (check, message) => {
      for (let attempt = 0; attempt < 500; attempt += 1) {
        if (check()) return
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      assert.fail(message)
    }
    try {
      const file = join(folder, 'usage.json')
      await writeFile(file, JSON.stringify(REPORT))
      const stdout = { ...memoryStream(), isTTY: true, columns: 90 }
      const stderr = memoryStream()
      const stdin = new EventEmitter()
      Object.assign(stdin, {
        isTTY: true, isRaw: false, rawModes: [], resumed: false, paused: false, encoding: null,
        setRawMode(value) { this.isRaw = value; this.rawModes.push(value); return this },
        resume() { this.resumed = true }, pause() { this.paused = true }, setEncoding(value) { this.encoding = value },
      })
      const processEvents = []
      const fakeProcess = {
        once(event, listener) { processEvents.push(['once', event, listener]) },
        removeListener(event, listener) { processEvents.push(['remove', event, listener]) },
      }
      const promise = runCli(['--snapshot', file, '--no-color', '--interval', '15'],
        { env: {}, stdout, stderr, stdin, process: fakeProcess })
      await waitUntil(() => stdout.text().includes('COMMAND CODE // TERMINAL USAGE')
        && stdin.isRaw === true && processEvents.some(([kind, event]) => kind === 'once' && event === 'SIGINT'),
      'first frame or raw-TTY setup did not complete')
      assert.equal(stdout.text().match(/COMMAND CODE \/\/ TERMINAL USAGE/g).length, 1, 'no clear-screen prefix in no-color mode')
      assert.equal(stdin.isRaw, true)
      assert.equal(stdin.resumed, true)
      assert.equal(stdin.encoding, 'utf8')
      assert.equal(processEvents.filter(([kind, event]) => kind === 'once' && event === 'SIGINT').length, 1)

      await writeFile(file, JSON.stringify({ ...REPORT, plan: { ...REPORT.plan, name: 'PRO' } }))
      stdin.emit('data', 'r')
      await waitUntil(() => stdout.text().includes('档位  PRO')
        && stdout.text().match(/COMMAND CODE \/\/ TERMINAL USAGE/g).length >= 2, 'refresh did not reload and redraw')
      stdin.emit('data', 'q')
      assert.equal(await promise, 0)
      assert.equal(stdin.isRaw, false)
      assert.deepEqual(stdin.rawModes, [true, false])
      assert.equal(stdin.paused, true)
      assert.equal(stdin.listenerCount('data'), 0)
      assert.equal(processEvents.filter(([kind, event]) => kind === 'remove' && event === 'SIGINT').length, 1)
      assert.equal(stderr.text(), '')

      const stdout2 = { ...memoryStream(), isTTY: true, columns: 90 }
      const stdin2 = new EventEmitter()
      Object.assign(stdin2, {
        isTTY: true, isRaw: false, rawModes: [],
        setRawMode(value) { this.isRaw = value; this.rawModes.push(value); return this },
        resume() {}, pause() {}, setEncoding() {},
      })
      const promise2 = runCli(['--snapshot', file, '--no-color'],
        { env: {}, stdout: stdout2, stderr: memoryStream(), stdin: stdin2, process: fakeProcess })
      await waitUntil(() => stdout2.text().includes('COMMAND CODE // TERMINAL USAGE'), 'second interactive frame did not render')
      assert.equal(stdin2.rawModes.includes(true), true)
      stdin2.emit('data', '\u0003')
      assert.equal(await promise2, 0)
      assert.equal(stdin2.isRaw, false)
      assert.deepEqual(stdin2.rawModes, [true, false])
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  })
})
