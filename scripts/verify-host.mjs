/**
 * Isolated end-to-end smoke against the installed DSH runtime (verified against
 * DSH 0.4.0-alpha.1 and the 0.3 profile layout it inherited).
 *
 * It never touches the user's DSH_HOME or credentials:
 *   - creates a disposable profile under scratch/verify-host/home
 *   - links this checkout, points the plugin at a loopback fixture server and
 *     supplies a throwaway credential
 *   - boots `dsh web --no-open` on a free loopback port
 *   - exercises bridge auth, sync, usage/quota notifications, plan cleanup and
 *     backup restore through real DSH settings/HMR services
 *   - when Chrome is installed, opens the real Web UI in an isolated headless
 *     profile and checks that the plugin renders without runtime errors
 *
 * Run: npm run verify:host   (or node scripts/verify-host.mjs --keep --no-ui)
 * Requires the `dsh` command on PATH (override with DSH_BIN). No network access
 * beyond loopback and no paid model requests are made.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { createServer, connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = join(root, 'scratch', 'verify-host')
const home = join(scratch, 'home')
const keep = process.argv.includes('--keep')
const runUi = !process.argv.includes('--no-ui')
const packedInstall = process.argv.includes('--packed')
const isWindows = process.platform === 'win32'
const dshBin = process.env.DSH_BIN || (isWindows ? 'dsh.cmd' : 'dsh')
const checks = []
const check = (label, condition, detail = '') => {
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`)
  checks.push(label)
  console.log(`ok  ${label}${detail ? ` — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer()
    server.once('error', rejectPort)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}
function waitPort(port, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs
  return new Promise((resolveWait, rejectWait) => {
    const attempt = () => {
      const socket = connect({ port, host: '127.0.0.1' })
      socket.once('connect', () => { socket.destroy(); resolveWait() })
      socket.once('error', () => {
        socket.destroy()
        if (Date.now() > until) rejectWait(new Error(`port ${port} did not open`))
        else setTimeout(attempt, 120)
      })
    }
    attempt()
  })
}
function runDsh(args, env, timeout = 120_000) {
  const result = spawnSync(dshBin, args, {
    cwd: root, env, encoding: 'utf8', timeout,
    shell: isWindows, windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`dsh ${args.join(' ')} failed (${result.status}):\n${result.stdout}\n${result.stderr}`)
  return result
}
function killTree(child) {
  if (!child || child.exitCode !== null) return
  if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else child.kill('SIGTERM')
}
function rawHttpStatus(port, path, headers, body = '{}') {
  return new Promise((resolveStatus, rejectStatus) => {
    const request = httpRequest({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (response) => {
      response.resume()
      response.once('end', () => resolveStatus(response.statusCode))
    })
    request.once('error', rejectStatus)
    request.end(body)
  })
}
async function waitFor(what, probe, timeoutMs = 20_000, interval = 200) {
  const until = Date.now() + timeoutMs
  let lastError
  while (Date.now() < until) {
    try {
      const value = await probe()
      if (value) return value
    } catch (error) { lastError = error }
    await sleep(interval)
  }
  throw new Error(`timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ''}`)
}
function chromePath() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN
  const candidates = isWindows ? [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  return candidates.find((candidate) => candidate && existsSync(candidate))
}

const fixturePort = await freePort()
const hostPort = await freePort()
const fixture = spawn(process.execPath, [join(root, 'scripts', 'fixture-server.mjs'), String(fixturePort)], { cwd: root, stdio: 'ignore', windowsHide: true })
const children = [fixture]
let chrome
let host
let cdps = []

async function cdpCheck(tokenUrl, uiDir, patchFile) {
  const debugPort = await freePort()
  const chromeBinary = chromePath()
  if (!chromeBinary) { console.log('skip browser UI — Chrome/Edge not found'); return }
  const chromeProfile = join(scratch, 'chrome-profile')
  mkdirSync(chromeProfile, { recursive: true })
  chrome = spawn(chromeBinary, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${chromeProfile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore', windowsHide: true })
  children.push(chrome)
  let page
  await waitFor('headless Chrome DevTools endpoint', async () => {
    const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
    page = target.find((entry) => entry.type === 'page')
    return page
  })
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  cdps.push(socket)
  await new Promise((resolveOpen, rejectOpen) => { socket.onopen = resolveOpen; socket.onerror = rejectOpen })
  let nextId = 0
  const pending = new Map()
  const runtimeErrors = []
  const evidence = { alertsMarkedRead: false }
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined) {
      const waiter = pending.get(message.id)
      pending.delete(message.id)
      if (waiter) message.error ? waiter.reject(new Error(JSON.stringify(message.error))) : waiter.resolve(message.result)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') {
      runtimeErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    }
  }
  const send = (method, params = {}) => new Promise((resolveSend, rejectSend) => {
    const id = ++nextId
    pending.set(id, { resolve: resolveSend, reject: rejectSend })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  // The default follows the host OS appearance. VERIFY_THEME lets a visual
  // check pin DSH's built-in light or dark palette in the isolated browser.
  if (process.env.VERIFY_THEME === 'light' || process.env.VERIFY_THEME === 'dark') {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: process.env.VERIFY_THEME }] })
  }
  await send('Page.navigate', { url: tokenUrl })
  await waitFor('plugin client style/module materialization', () => evaluate(`!!document.querySelector('style[data-path="client.css"]') && !!document.querySelector('[data-slot="settings.launcher"]')`), 25_000, 300).catch(async (error) => {
    console.log('materialization diagnostics:', JSON.stringify(await evaluate(`({
      href: location.href,
      ready: document.readyState,
      title: document.title,
      styles: [...document.querySelectorAll('style[data-path]')].map((node) => node.getAttribute('data-path')),
      slots: [...document.querySelectorAll('[data-slot]')].map((node) => node.getAttribute('data-slot')).slice(0, 20),
      body: (document.body?.innerText || '').slice(0, 600),
      html: (document.body?.innerHTML || '').slice(0, 600),
    })`).catch((probeError) => ({ probeError: probeError.message }))), 'runtimeErrors:', JSON.stringify(runtimeErrors.slice(0, 6)))
    throw error
  })
  // Real pointer events: the first-run preview overlay ignores synthetic DOM
  // clicks, and native buttons opened from the sidebar behave the same way.
  const clickExpression = async (expression) => {
    const box = await evaluate(`(() => {
      const el = ${expression}
      if (!el || !(el instanceof Element)) return null
      el.scrollIntoView({ block: 'center', inline: 'center' })
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName, text: (el.innerText || '').trim().slice(0, 80) }
    })()`)
    if (!box) return null
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 })
    await sleep(350)
    return box
  }
  // The first-run notice can arrive a few frames after the shell materializes;
  // wait for its real button instead of assuming a fixed delay is enough.
  const previewButton = await waitFor('first-run preview notice', () => clickExpression(
    `[...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '继续')`,
  ), 20_000, 250).catch(() => null)
  console.log('dismiss preview:', JSON.stringify(previewButton))
  if (previewButton) {
    await waitFor('first-run preview notice dismissed', () => evaluate(
      `![...document.querySelectorAll('button')].some(b => (b.innerText || '').trim() === '继续')`,
    ), 5_000, 150).catch(() => {})
  }
  await sleep(300)
  // 0.10 public sidebar panel: the row is owned by DSH's real sidebar, the
  // main content by our keyed `main` registration. Open it before Settings so
  // a missing/broken public slot is visible instead of being hidden by a modal.
  const sidebarCandidates = await evaluate(`[...document.querySelectorAll('button')].map(b => ({ text: (b.innerText || '').trim().slice(0, 80), aria: b.getAttribute('aria-label') || '' })).filter(x => /Command Code/i.test(x.text + ' ' + x.aria)).slice(0, 12)`)
  console.log('sidebar Command Code candidates:', JSON.stringify(sidebarCandidates))
  let footerRows = null
  try {
    const footer = await waitFor('docked sidebar quota board', async () => {
      const current = await evaluate(`document.querySelector('[data-ccg-sidebar-quota="full"]')?.innerText || ''`)
      return /(?:Command Code|COMMAND CODE)[\s\S]*5 小时[\s\S]*每周[\s\S]*每月/i.test(current) && !/用量详情/i.test(current) ? current : null
    }, 8_000, 200)
    footerRows = await evaluate(`(() => {
      const node = document.querySelector('[data-ccg-sidebar-quota="full"]')
      return { style: node?.getAttribute('data-ccg-sidebar-quota-style') || '', foot: !!node?.querySelector('.ccg-sideQuotaFoot'), text: node?.innerText || '', width: Math.round(node?.getBoundingClientRect().width || 0), height: Math.round(node?.getBoundingClientRect().height || 0), clientWidth: node?.clientWidth || 0, scrollWidth: node?.scrollWidth || 0 }
    })()`)
    check('public sidebar footer docks the detailed rows board with no usage-details footer link',
      footerRows.style === 'rows' && footerRows.foot === false && !/用量详情/.test(footerRows.text) && footerRows.width > 0 && footerRows.scrollWidth <= footerRows.clientWidth,
      JSON.stringify(footerRows).replace(/"text":"[^"]*"/, `"text":"${footerRows.text.replace(/\n+/g, ' / ').slice(0, 120)}"`))
  } catch (error) {
    check('public sidebar footer docks a compact three-row quota board', false, error.message)
  }
  const workspaceSelector = '.ccg-workspace[data-ccg-console]'
  const capture = async (name) => {
    try {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      writeFileSync(join(uiDir, name), Buffer.from(shot.data, 'base64'))
    } catch (error) { console.log(`screenshot ${name} failed:`, error.message) }
  }
  const captureElement = async (selector, name) => {
    try {
      const box = await evaluate(`(() => {
        const node = document.querySelector(${JSON.stringify(selector)})
        if (!node) return null
        const rect = node.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return null
        return { x: Math.max(0, rect.left - 8), y: Math.max(0, rect.top - 8), width: rect.width + 16, height: rect.height + 16 }
      })()`)
      if (!box) return false
      const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } })
      writeFileSync(join(uiDir, name), Buffer.from(shot.data, 'base64'))
      return true
    } catch (error) {
      console.log(`element screenshot ${name} failed:`, error.message)
      return false
    }
  }
  const goWorkspaceTab = async (page) => {
    const clicked = await clickExpression(`document.querySelector('[data-ccg-page="${page}"]')`)
    if (!clicked) return false
    try {
      await waitFor(`workspace tab ${page}`, () => evaluate(`document.querySelector('${workspaceSelector}')?.getAttribute('data-ccg-active-view') === '${page}'`), 5_000, 150)
      return true
    } catch { return false }
  }
  const checkCardCorners = async (tab) => {
    const audit = await evaluate(`(() => {
      const cards = [...document.querySelectorAll('${workspaceSelector} .ccg-card')]
        .filter(card => !card.closest('[hidden]') && card.getClientRects().length > 0)
      return cards.map(card => {
        const before = getComputedStyle(card, '::before')
        const after = getComputedStyle(card, '::after')
        const title = card.querySelector('.ccg-cardTitle, summary, h3, h4')
        return {
          title: (title?.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
          before: { content: before.content, position: before.position, width: before.width, height: before.height, top: before.top, left: before.left, borderWidth: before.borderTopWidth, borderStyle: before.borderTopStyle, pointerEvents: before.pointerEvents, zIndex: before.zIndex, background: before.backgroundColor },
          after: { content: after.content, position: after.position, width: after.width, height: after.height, right: after.right, bottom: after.bottom, borderWidth: after.borderTopWidth, borderStyle: after.borderTopStyle, pointerEvents: after.pointerEvents, zIndex: after.zIndex, background: after.backgroundColor },
        }
      })
    })()`)
    const hasCorner = (pseudo) => pseudo.content !== 'none' && pseudo.content !== 'normal'
      && pseudo.position === 'absolute' && pseudo.width === '8px' && pseudo.height === '8px'
      && pseudo.borderWidth === '1px' && pseudo.borderStyle === 'solid'
      && pseudo.pointerEvents === 'none' && pseudo.zIndex === '2'
      && pseudo.background !== 'rgba(0, 0, 0, 0)' && pseudo.background !== 'transparent'
    const failures = audit.filter(({ before, after }) => !(
      hasCorner(before) && before.top === '-5px' && before.left === '-5px'
      && hasCorner(after) && after.right === '-5px' && after.bottom === '-5px'))
    console.log(`card corners ${tab}:`, JSON.stringify({ count: audit.length, titles: audit.map((card) => card.title), failures }))
    check(`every visible ${tab} primary card carries both anchor corners`,
      audit.length > 0 && failures.length === 0, JSON.stringify({ count: audit.length, failures: failures.slice(0, 3) }))
  }
  await captureElement('[data-ccg-sidebar-quota="full"]', 'sidebar-quota-rows.png')
  const composerInFreshProfile = await waitFor('active composer dock', () => evaluate(`(document.querySelector('[data-composer-dock]')?.children.length ?? 0) > 0`), 3_000, 200).catch(() => false)
  if (!composerInFreshProfile) console.log('composer mini usage: skipped — fresh isolated profile has no active conversation composer (covered by real React DOM slot test and live Desktop)')
  if (composerInFreshProfile) try {
    const mini = await waitFor('mini Command Code usage in the real composer dock', async () => {
      const state = await evaluate(`(() => {
        const node = document.querySelector('[data-composer-dock] [data-ccg-composer-quota]')
        if (!node || node.getClientRects().length === 0) return null
        const style = getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        const dock = node.closest('[data-composer-dock]')
        return {
          tag: node.tagName.toLowerCase(), text: node.innerText.replace(/\\s+/g, ' ').trim(),
          aria: node.getAttribute('aria-label'), title: node.getAttribute('title'),
          haspopup: node.getAttribute('aria-haspopup'), expanded: node.getAttribute('aria-expanded'),
          buttons: node.querySelectorAll('button,[role=button],a').length, icons: node.querySelectorAll('svg').length,
          display: style.display, fontSize: style.fontSize, lineHeight: style.lineHeight, color: style.color,
          width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100,
          dockText: (dock?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 260),
          dockWidth: dock?.clientWidth || 0, dockScrollWidth: dock?.scrollWidth || 0,
        }
      })()`)
      return state && /5小时 90%/.test(state.text) ? state : null
    }, 10_000, 200)
    console.log('composer mini usage:', JSON.stringify(mini))
    check('public composer dock shows one compact mini usage trigger that opens read-only details beside built-in stats',
      mini.tag === 'button' && mini.haspopup === 'dialog' && mini.expanded === 'false' && mini.buttons === 0 && mini.icons === 1
        && mini.text === '5小时 90%·周 —·月 94%'
        && mini.aria === 'Command Code 用量：5 小时窗口 90%，每周窗口 —，月度额度 94%' && mini.title === mini.aria
        && mini.display === 'inline-flex' && mini.width > 0 && mini.height <= 30 && mini.dockScrollWidth <= mini.dockWidth,
      JSON.stringify(mini))
    await capture('conversation-dock-mini.png')
    await captureElement('[data-ccg-composer-quota]', 'composer-quota-mini.png')
    const miniClicked = await clickExpression(`document.querySelector('[data-composer-dock] [data-ccg-composer-quota]')`)
    const details = await waitFor('real composer mini usage details', async () => {
      const state = await evaluate(`(() => {
        const trigger = document.querySelector('[data-composer-dock] [data-ccg-composer-quota]')
        const dialog = document.querySelector('[data-ccg-composer-quota-details]')
        if (!trigger || !dialog) return null
        const rect = dialog.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return null
        const title = dialog.querySelector('.ccg-dockQuotaDetailsTitle')
        return {
          role: dialog.getAttribute('role'), labelledby: dialog.getAttribute('aria-labelledby'), titleId: title?.id || '', title: title?.innerText?.trim() || '',
          plan: dialog.querySelector('.ccg-dockQuotaDetailsPlan')?.innerText?.trim() || '',
          expanded: trigger.getAttribute('aria-expanded'), controls: trigger.getAttribute('aria-controls'), dialogId: dialog.id, triggerTitle: trigger.getAttribute('title'),
          buttons: [...dialog.querySelectorAll('button')].map(button => button.innerText.replace(/\\s+/g, ' ').trim()),
          choices: dialog.querySelectorAll('[role="menu"],[role="menuitemradio"],[role="radio"],[role="radiogroup"],[data-ccg-composer-style-option],.ccg-composerPreviewSample').length,
          rows: [...dialog.querySelectorAll('[data-ccg-composer-detail-window]')].map(row => ({
            key: row.getAttribute('data-ccg-composer-detail-window'), known: row.getAttribute('data-known'),
            percent: row.querySelector('.ccg-dockQuotaDetailPercent')?.innerText?.trim() || '',
            amount: row.querySelector('.ccg-dockQuotaDetailAmount')?.innerText?.trim() || '',
            reset: row.querySelector('.ccg-dockQuotaDetailReset')?.innerText?.trim() || null,
            now: row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? null,
            valueText: row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext') || '',
            fillPixels: row.querySelector('.ccg-dockQuotaDetailFill')?.getBoundingClientRect().width || 0,
          })),
          updated: dialog.querySelector('[data-ccg-composer-detail-updated]')?.innerText?.trim() || '',
          updatedState: dialog.querySelector('[data-ccg-composer-detail-updated]')?.getAttribute('data-ccg-composer-detail-updated') || '',
          left: Math.round(rect.left * 100) / 100, top: Math.round(rect.top * 100) / 100,
          right: Math.round(rect.right * 100) / 100, bottom: Math.round(rect.bottom * 100) / 100,
          viewport: [window.innerWidth, window.innerHeight], text: dialog.innerText.replace(/\\s+/g, ' ').trim(),
        }
      })()`)
      return state?.rows?.length === 3 && state?.title === '用量详情' && state.expanded === 'true' ? state : null
    }, 8_000, 200)
    console.log('composer usage details:', JSON.stringify(details))
    const detailsKeys = (details.rows || []).map(row => row.key)
    check('clicking the mini opens a read-only dialog with real period breakdowns, reset timing and no style choices',
      Boolean(miniClicked) && details.role === 'dialog' && details.labelledby === details.titleId && details.title === '用量详情'
        && details.plan === 'GOAT' && details.controls === details.dialogId && details.triggerTitle === null && details.buttons.length === 1 && details.buttons[0] === '刷新用量' && details.choices === 0
        && JSON.stringify(detailsKeys) === JSON.stringify(['fiveHour', 'weekly', 'monthly'])
        && details.rows[0].known === 'true' && details.rows[0].percent === '已用 90%' && details.rows[0].amount === '已用 90 积分 / 上限 100 积分' && /后重置$/.test(details.rows[0].reset || '') && details.rows[0].now === '90' && details.rows[0].fillPixels > 0
        && details.rows[1].known === 'false' && details.rows[1].percent === '—' && details.rows[1].amount === '用量与上限暂缺' && details.rows[1].reset === null && details.rows[1].now === null && details.rows[1].fillPixels === 0
        && details.rows[2].known === 'true' && details.rows[2].percent === '已用 94%' && details.rows[2].amount === '可用 4 积分 · 本期已用 66 积分 · 上限 70 积分' && details.rows[2].reset === null && details.rows[2].now === '94' && details.rows[2].fillPixels > 0
        && details.updated.startsWith('数据时间 ') && details.updatedState === 'fresh'
        && details.left >= 0 && details.top >= 0 && details.right <= details.viewport[0] && details.bottom <= details.viewport[1]
        && !/显示样式|简洁文字|分段刻度|色点胶囊/.test(details.text),
      JSON.stringify(details))
    await captureElement('[data-ccg-composer-quota-details]', 'composer-quota-details.png')
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await waitFor('composer details dismissed', () => evaluate(`!document.querySelector('[data-ccg-composer-quota-details]') && document.querySelector('[data-composer-dock] [data-ccg-composer-quota]')?.getAttribute('aria-expanded') === 'false'`), 3_000, 150)
    check('Escape dismisses the details and returns the resting reading to collapsed state', true)
  } catch (error) {
    check('public composer dock shows one compact mini trigger with live usage details beside built-in stats', false, error.message)
  }
  // rc.1 adds an adjacent unpin button whose aria-label also mentions Command
  // Code; select the actual entry by its visible label, not any matching aria.
  const sidebarClicked = await clickExpression(`[...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === 'Command Code' && !b.closest('[role="dialog"]'))`)
  if (sidebarClicked) {
    try {
      const workspaceText = await waitFor('public sidebar workspace', async () => {
        const current = await evaluate(`document.querySelector('${workspaceSelector}')?.innerText || ''`)
        return /Command Code 控制台[\s\S]*额度概览[\s\S]*5 小时窗口/.test(current) ? current : null
      }, 10_000, 200)
      check('public sidebar slot opens the unified workspace with quota', true, workspaceText.slice(0, 180).replace(/\n/g, ' / '))
      // 0.17.0 replaces the standalone four-step dialog with an inline action
      // checklist on the overview. Validate the real inline guide, that Later
      // only hides it, that the header action reopens it, and that its actions
      // complete the steps and persist onboardingCompleted:true.
      const setupProbe = () => evaluate(`(() => {
        const guide = document.querySelector('${workspaceSelector} [data-ccg-onboarding]')
        if (!guide) return null
        const workspace = document.querySelector('${workspaceSelector}')
        const buttonsOf = (node) => [...(node?.querySelectorAll('button') || [])].map(button => ({
          text: (button.innerText || '').trim().replace(/\\s+/g, ' '),
          disabled: button.disabled === true, busy: button.getAttribute('aria-busy'), title: button.getAttribute('title') || '',
        }))
        const rect = guide.getBoundingClientRect()
        return {
          tag: guide.tagName.toLowerCase(), setup: guide.getAttribute('data-ccg-setup') || '',
          activeView: workspace?.getAttribute('data-ccg-active-view') || '',
          dialogs: document.querySelectorAll('[data-ccg-onboarding] [role="dialog"]').length,
          insideDialog: !!guide.closest('[role="dialog"]'),
          backdrop: !!document.querySelector('.ccg-onboardingBackdrop'),
          visible: rect.width > 0 && rect.height > 0 && !guide.hidden,
          inset: !!guide.closest('.ccg-pageContent'),
          title: guide.querySelector('.ccg-setupHead .ccg-cardTitle')?.innerText?.trim() || '',
          progress: guide.querySelector('.ccg-setupHead .ccg-tagIcon')?.innerText?.replace(/\\s+/g, ' ').trim() || '',
          subtitle: guide.querySelector('.ccg-setupSub')?.innerText?.replace(/\\s+/g, ' ').trim() || '',
          headButtons: buttonsOf(guide.querySelector('.ccg-setupHead')),
          connectInputs: guide.querySelectorAll('[data-ccg-onboarding-connect]').length,
          steps: [...guide.querySelectorAll('[data-ccg-setup-step]')].map(step => ({
            key: step.getAttribute('data-ccg-setup-step'), cls: step.className,
            title: step.querySelector('.ccg-stepTitle')?.innerText?.trim() || '',
            desc: step.querySelector('.ccg-stepDesc')?.innerText?.trim() || '',
            buttons: buttonsOf(step),
          })),
          footButtons: buttonsOf(guide.querySelector('.ccg-setupFoot')),
          text: guide.innerText.replace(/\\s+/g, ' ').trim(),
        }
      })()`)
      const intro = await waitFor('inline overview setup guide', async () => {
        const state = await setupProbe()
        return state && state.setup === 'steps' && state.steps.length === 3 ? state : null
      }, 8_000, 200)
      console.log('inline setup guide:', JSON.stringify(intro))
      const [accountStep, publishStep, modelStep] = intro.steps
      check('new profile shows the inline setup checklist on the overview, not a blocking dialog',
        intro.tag === 'section' && intro.setup === 'steps' && intro.visible === true && intro.inset === true
          && intro.activeView === 'overview' && intro.dialogs === 0 && intro.insideDialog === false && intro.backdrop === false
          && intro.title === '开始使用' && intro.progress === '已完成 2 / 3'
          && intro.subtitle === '完成三步后，就能在对话里使用 Command Code。'
          && intro.headButtons.length === 0 && intro.connectInputs === 0
          && JSON.stringify(intro.steps.map(step => step.key)) === JSON.stringify(['account', 'publish', 'model']),
        JSON.stringify(intro))
      check('the inline checklist reports the connected account and published fixtures as completed steps',
        accountStep.cls.includes('ccg-step-done') && accountStep.title === '账户已连接' && accountStep.desc === 'Fixture · GOAT · 环境变量'
          && JSON.stringify(accountStep.buttons.map(button => button.text)) === JSON.stringify(['更换账户'])
          && publishStep.cls.includes('ccg-step-done') && publishStep.title === '发布模型' && publishStep.desc === '已发布 2 个模型。'
          && publishStep.buttons.length === 0
          && modelStep.cls.includes('ccg-step-active') && modelStep.title === '选择模型' && modelStep.desc === '使用 Fixture Reasoner，或再选其他模型。'
          && modelStep.buttons.length === 1 && modelStep.buttons[0].text === '选择模型' && modelStep.buttons[0].disabled === false && modelStep.buttons[0].busy === null,
        JSON.stringify(intro.steps))
      check('the inline checklist offers Later until the final step is completed',
        JSON.stringify(intro.footButtons.map(button => button.text)) === JSON.stringify(['稍后继续']) && intro.footButtons[0].disabled === false,
        JSON.stringify(intro.footButtons))
      await capture('onboarding-inline-steps.png')
      // Later is a local dismiss only: it must hide the checklist without
      // writing onboardingCompleted:true to the profile config.
      const laterClicked = await clickExpression(`[...document.querySelectorAll('[data-ccg-setup="steps"] .ccg-setupFoot button')].find(b => (b.innerText || '').trim() === '稍后继续')`)
      let laterHidden = false
      try {
        laterHidden = await waitFor('inline setup hidden after Later', () => evaluate(`!document.querySelector('[data-ccg-onboarding]') && document.querySelector('${workspaceSelector}')?.getAttribute('data-ccg-active-view') === 'overview'`), 8_000, 150)
      } catch { laterHidden = false }
      await sleep(1_200)
      const patchAfterLater = readFileSync(patchFile, 'utf8')
      const laterPersistedCompleted = /onboardingCompleted:\s*true(?:\s|$)/.test(patchAfterLater)
      const overviewStillReady = await evaluate(`Boolean(document.querySelector('${workspaceSelector} [data-ccg-dashboard="ready"]'))`)
      check('Later hides the inline checklist immediately without persisting onboardingCompleted:true',
        Boolean(laterClicked && laterHidden && !laterPersistedCompleted && overviewStillReady),
        JSON.stringify({ laterClicked: Boolean(laterClicked), laterHidden, laterPersistedCompleted, overviewStillReady }))
      // The header Quick start action reopens the inline checklist on overview.
      const headerReopen = await clickExpression(`[...document.querySelectorAll('${workspaceSelector} .ccg-consoleHead button')].find(b => (b.innerText || '').trim() === '开始使用')`)
      let reopened = null
      try {
        reopened = await waitFor('inline setup reopened from the header', async () => {
          const state = await setupProbe()
          return state && state.setup === 'steps' && state.dialogs === 0 && state.activeView === 'overview' ? state : null
        }, 8_000, 200)
      } catch { reopened = null }
      check('header Quick start reopens the inline checklist on the overview',
        Boolean(headerReopen && reopened && reopened.title === '开始使用' && reopened.progress === '已完成 2 / 3'
          && reopened.dialogs === 0 && reopened.insideDialog === false && reopened.backdrop === false
          && JSON.stringify(reopened.steps.map(step => step.key)) === JSON.stringify(['account', 'publish', 'model'])),
        JSON.stringify({ headerReopen, reopened: reopened && { setup: reopened.setup, title: reopened.title, progress: reopened.progress, dialogs: reopened.dialogs, insideDialog: reopened.insideDialog, backdrop: reopened.backdrop } }))
      // The final step is a real single-click action: choose the recommended
      // default model and let the host save the selection.
      const chooseClicked = await clickExpression(`[...document.querySelectorAll('[data-ccg-setup="steps"] [data-ccg-setup-step="model"] button')].find(b => (b.innerText || '').trim() === '选择模型')`)
      let ready = null
      try {
        ready = await waitFor('inline checklist ready after choosing the default model', async () => {
          const state = await setupProbe()
          return state && state.setup === 'ready' ? state : null
        }, 15_000, 200)
      } catch {
        const diagnostic = await evaluate(`(() => { const guide = document.querySelector('${workspaceSelector} [data-ccg-onboarding]'); return { setup: guide?.getAttribute('data-ccg-setup') || '', text: (guide?.innerText || '').slice(0, 400), error: guide?.querySelector('.ccg-setupError')?.innerText || '' } })()`)
        console.log('setup ready diagnostic:', JSON.stringify(diagnostic))
      }
      const readyOk = Boolean(ready && ready.tag === 'section' && ready.visible === true && ready.activeView === 'overview'
        && ready.dialogs === 0 && ready.insideDialog === false && ready.backdrop === false
        && ready.title === 'Command Code 已就绪' && ready.steps.length === 0
        && ready.headButtons.length === 1 && ready.headButtons[0].text === '完成' && ready.headButtons[0].disabled === false
        && ready.footButtons.length === 0)
      check('choosing the recommended model completes the inline checklist and collapses it to the ready state',
        Boolean(chooseClicked && readyOk), JSON.stringify({ chooseClicked: Boolean(chooseClicked), ready }))
      await capture('onboarding-inline-ready.png')
      // Finish is the only action that persists completion.
      const finishClicked = await clickExpression(`[...document.querySelectorAll('[data-ccg-setup="ready"] button')].find(b => (b.innerText || '').trim() === '完成')`)
      let completed = false
      try {
        completed = await waitFor('inline setup dismissed after completion', () => evaluate(`!document.querySelector('[data-ccg-onboarding]') && document.querySelector('${workspaceSelector}')?.getAttribute('data-ccg-active-view') === 'overview'`), 8_000, 150)
      } catch { completed = false }
      let completedPersisted = false
      try {
        completedPersisted = await waitFor('onboardingCompleted:true persisted', () => readFileSync(patchFile, 'utf8').match(/onboardingCompleted:\s*true(?:\s|$)/) ? true : null, 8_000, 150)
      } catch { completedPersisted = false }
      check('clicking Finish dismisses the inline checklist and persists onboardingCompleted:true',
        Boolean(finishClicked && completed && completedPersisted), JSON.stringify({ finishClicked: Boolean(finishClicked), completed, completedPersisted }))
      // Reopening after completion must reflect the persisted state: all three
      // steps done, the saved default model named, and only Finish offered.
      const reopenAfterDone = await clickExpression(`[...document.querySelectorAll('${workspaceSelector} .ccg-consoleHead button')].find(b => (b.innerText || '').trim() === '开始使用')`)
      let completedView = null
      try {
        completedView = await waitFor('completed checklist reopened from the header', async () => {
          const state = await setupProbe()
          return state && state.setup === 'steps' && state.steps.length === 3 ? state : null
        }, 8_000, 200)
      } catch { completedView = null }
      const doneSteps = completedView?.steps || []
      let closedAgain = false
      if (reopenAfterDone && completedView) {
        await clickExpression(`[...document.querySelectorAll('[data-ccg-setup="steps"] .ccg-setupFoot button')].find(b => (b.innerText || '').trim() === '完成')`)
        try {
          closedAgain = await waitFor('completed checklist dismissed again', () => evaluate(`!document.querySelector('[data-ccg-onboarding]')`), 8_000, 150)
        } catch { closedAgain = false }
      }
      check('reopening after completion shows all three steps done with the saved model, and Finish closes it',
        Boolean(reopenAfterDone && completedView && closedAgain && completedView.progress === '已完成 3 / 3'
          && doneSteps.length === 3 && doneSteps.every(step => step.cls.includes('ccg-step-done'))
          && doneSteps[0].title === '账户已连接' && doneSteps[0].desc === 'Fixture · GOAT · 环境变量'
          && doneSteps[1].desc === '已发布 2 个模型。'
          && doneSteps[2].title === '选择模型' && doneSteps[2].desc === '当前模型：Fixture Reasoner'
          && JSON.stringify(completedView.footButtons.map(button => button.text)) === JSON.stringify(['完成'])),
        JSON.stringify(completedView))
      await capture('workspace-overview-terminal.png')
    } catch (error) {
      const debug = await evaluate(`({ console: document.querySelector('[data-ccg-console]')?.innerText?.slice(0, 500) || '', selected: [...document.querySelectorAll('button[aria-current="page"]')].map(b => (b.innerText || b.getAttribute('aria-label') || '').trim()), workspaceNodes: document.querySelectorAll('[data-ccg-workspace-root], [data-ccg-onboarding]').length, mainChildren: document.querySelector('main')?.children.length ?? -1 })`)
      debug.runtimeErrors = runtimeErrors.slice(-8)
      check('public sidebar slot opens the unified workspace with quota', false, error.message + ' ' + JSON.stringify(debug))
    }
  } else check('public sidebar slot opens the unified workspace with quota', false, 'no Command Code sidebar entry was found')
  const workspaceInfo = await evaluate(`(() => {
    const node = document.querySelector('${workspaceSelector}')
    if (!node) return null
    const dashboard = node.querySelector('[data-ccg-dashboard="ready"]')
    const style = node.querySelector('[data-ccg-dashboard-style]')
    return {
      tag: node.tagName.toLowerCase(), role: node.getAttribute('role'), view: node.getAttribute('data-ccg-active-view'),
      heading: node.querySelector('.ccg-consoleTitle')?.innerText?.trim() || '',
      tabs: [...node.querySelectorAll('.ccg-pageNav .ccg-pageTab')].map(tab => (tab.innerText || '').trim().split(/\\r?\\n/)[0]),
      dashboard: dashboard?.getAttribute('data-ccg-dashboard') || '', style: dashboard?.getAttribute('data-ccg-dashboard-style') || '',
      variant: style?.className || '', hasLegacyMenu: !!document.querySelector('[data-ccg-quota-menu], .ccg-menuPane'),
      hasSettledSyncCard: !!node.querySelector('[data-ccg-sync-status]'),
    }
  })()`)
  console.log('workspace shell:', JSON.stringify(workspaceInfo))
  check('sidebar main slot is the single full-page workspace with five sections',
    workspaceInfo?.tag === 'main' && workspaceInfo.role === null && workspaceInfo.heading === 'Command Code 控制台'
      && workspaceInfo.dashboard === 'ready' && workspaceInfo.style === 'terminal'
      && JSON.stringify(workspaceInfo.tabs) === JSON.stringify(['概览', '模型', '用量与提醒', '设置', '个性化'])
      && workspaceInfo.hasLegacyMenu === false,
    JSON.stringify(workspaceInfo))
  check('settled overview omits the redundant sync status card',
    workspaceInfo?.hasSettledSyncCard === false, JSON.stringify({ hasSettledSyncCard: workspaceInfo?.hasSettledSyncCard }))
  await checkCardCorners('overview')
  for (const [page, file, expected, label] of [
    ['models', 'workspace-models.png', /模型管理[\s\S]*Fixture Reasoner[\s\S]*Fixture Vision/, 'model management'],
    ['account', 'workspace-account.png', /账户用量[\s\S]*Fixture[\s\S]*5 小时窗口[\s\S]*月度额度[\s\S]*本期请求/, 'usage and alerts'],
    ['settings', 'workspace-settings.png', /API 密钥[\s\S]*更换密钥[\s\S]*验证密钥[\s\S]*选项[\s\S]*自动创建与同步/, 'settings switches and compact API key controls'],
  ]) {
    const opened = await goWorkspaceTab(page)
    if (!opened) { check(`browser opens ${label} tab`, false, 'tab not found'); break }
    try {
      const text = await waitFor(`${label} content`, async () => {
        const current = await evaluate(`document.querySelector('${workspaceSelector} .ccg-pageContent')?.innerText || ''`)
        return expected.test(current) ? current : null
      }, 5_000, 200)
      check(`browser renders ${label} tab`, true, text.slice(0, 140).replace(/\n/g, ' / '))
    } catch (error) {
      const selected = await evaluate(`document.querySelector('[data-ccg-page][aria-selected="true"]')?.innerText || ''`)
      const content = await evaluate(`document.querySelector('${workspaceSelector} .ccg-pageContent')?.innerText.slice(0, 600) || ''`)
      console.log('tab debug:', JSON.stringify({ selected, content }))
      check(`browser renders ${label} tab`, false, error.message)
    }
    await capture(file)
    await checkCardCorners(page)
    if (page === 'account') {
      // 0.17.0 merges the alert rules and the recent-notifications panel into
      // one card on the 用量与提醒 tab; settings no longer shows that card.
      const alertsProbe = () => evaluate(`(() => {
        const section = document.querySelector('${workspaceSelector} [data-ccg-section="alerts"]')
        if (!section) return null
        const visible = section.hidden === false && section.getClientRects().length > 0
        const rules = section.querySelector('.ccg-noticeRules')
        const panel = section.querySelector('.ccg-noticePanel')
        const inputs = [...section.querySelectorAll('.ccg-thresholdGrid input.ccg-numberInput')]
        const items = [...(panel?.querySelectorAll('.ccg-notificationList li') || [])]
        return {
          visible, title: section.querySelector('.ccg-cardTitle')?.innerText?.trim() || '',
          grid: !!section.querySelector('.ccg-noticeGrid'),
          rulesVisible: !!rules && rules.getClientRects().length > 0,
          panelVisible: !!panel && panel.getClientRects().length > 0,
          rulesLabel: rules?.querySelector('.ccg-noticeRulesLabel')?.innerText?.trim() || '',
          ruleSwitches: [...(rules?.querySelectorAll('.ccg-switchRow [role="switch"]') || [])].map(button => ({ label: button.getAttribute('aria-label'), checked: button.getAttribute('aria-checked'), disabled: button.disabled })),
          thresholdLabels: inputs.map(input => input.closest('label')?.querySelector('span')?.innerText?.trim() || ''),
          thresholdValues: inputs.map(input => input.value),
          thresholdDisabled: inputs.map(input => input.disabled),
          panelTitle: panel?.querySelector('.ccg-noticeTitle')?.innerText?.trim() || '',
          actions: [...(panel?.querySelectorAll('.ccg-noticeActions button') || [])].map(button => ({ label: button.getAttribute('aria-label') || (button.innerText || '').trim(), disabled: button.disabled })),
          items: items.map(li => (li.innerText || '').replace(/\\s+/g, ' ').trim()),
          unreadItems: items.filter(li => (li.innerText || '').includes('●')).length,
          empty: !!panel?.querySelector('.ccg-noticeEmpty'),
          badgeCount: section.closest('main')?.querySelector('[data-ccg-page="account"] .ccg-tabBadge span')?.innerText?.trim() || '',
        }
      })()`)
      const alerts = await waitFor('merged notifications and alerts card on the usage tab', async () => {
        const state = await alertsProbe()
        return state && state.visible && state.items.length >= 2 ? state : null
      }, 8_000, 200)
      console.log('notifications and alerts card:', JSON.stringify(alerts))
      check('notifications and alert rules share one card on the usage tab, moved out of settings',
        alerts.title === '通知与提醒' && alerts.grid === true && alerts.rulesVisible === true && alerts.panelVisible === true
          && alerts.rulesLabel === '提醒规则'
          && JSON.stringify(alerts.ruleSwitches) === JSON.stringify([
            { label: '额度提醒', checked: 'true', disabled: false }, { label: '模型变化', checked: 'true', disabled: false },
          ])
          && JSON.stringify(alerts.thresholdLabels) === JSON.stringify(['5 小时用量', '每周用量', '余额低于'])
          && JSON.stringify(alerts.thresholdValues) === JSON.stringify(['80', '80', '5'])
          && alerts.thresholdDisabled.every(disabled => disabled === false)
          && alerts.panelTitle === '最近通知'
          && JSON.stringify(alerts.actions.map(action => action.label)) === JSON.stringify(['刷新通知', '全部已读', '清空通知'])
          && alerts.empty === false && alerts.items.length >= 2 && alerts.unreadItems === alerts.items.length
          && Number(alerts.badgeCount) === alerts.items.length
          && alerts.items.every(item => /● .*(?:5 小时用量: 90\.00% \(80\)|余额: 4\.00 积分 \(5\))/.test(item)),
        JSON.stringify(alerts))
      const readAllClicked = await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-section="alerts"] .ccg-noticeActions button[aria-label="全部已读"]')`)
      let readAll = null
      try {
        readAll = await waitFor('notifications marked read in the merged card', async () => {
          const state = await alertsProbe()
          return state && state.badgeCount === '' && state.unreadItems === 0 && state.items.length >= 2 ? state : null
        }, 8_000, 150)
      } catch { readAll = await alertsProbe() }
      check('mark-all-read clears the unread badge and markers while retaining the notifications',
        Boolean(readAllClicked && readAll && readAll.badgeCount === '' && readAll.unreadItems === 0 && readAll.items.length >= 2
          && readAll.items.every(item => !item.includes('●') && /— (?:5 小时用量: 90\.00% \(80\)|余额: 4\.00 积分 \(5\))$/.test(item))),
        JSON.stringify({ readAllClicked: Boolean(readAllClicked), badgeCount: readAll?.badgeCount, unreadItems: readAll?.unreadItems, items: readAll?.items }))
      evidence.alertsMarkedRead = Boolean(readAllClicked && readAll && readAll.unreadItems === 0 && readAll.badgeCount === '')
    }
    if (page === 'settings') {
      // Regression: the host's center column is fixed-height with overflow
      // hidden, so the workspace itself must own vertical scrolling. Exercise
      // a real wheel event over the page rather than only checking CSS text.
      const scrollState = () => evaluate(`(() => {
        const node = document.querySelector('${workspaceSelector}')
        const style = getComputedStyle(node)
        return { overflowY: style.overflowY, height: style.height, minHeight: style.minHeight, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop }
      })()`)
      const beforeWheel = await scrollState()
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 600, deltaX: 0, deltaY: 520 })
      await sleep(500)
      const afterWheel = await scrollState()
      console.log('workspace scroll:', JSON.stringify({ beforeWheel, afterWheel }))
      check('workspace scrolls the overflowing settings page with the mouse wheel',
        beforeWheel.overflowY === 'auto' && beforeWheel.clientHeight <= 1000 && beforeWheel.scrollHeight > beforeWheel.clientHeight
          && afterWheel.scrollTop > beforeWheel.scrollTop, JSON.stringify({ beforeWheel, afterWheel }))
      await evaluate(`(() => { document.querySelector('${workspaceSelector}').scrollTop = 0; return true })()`)
      await sleep(250)
      const expectedPluginVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
      const updateCard = await evaluate(`(() => {
        const section = document.querySelector('[data-ccg-section="update"]')
        if (!section) return null
        const root = section.querySelector('[data-ccg-host-update]')
        const button = root ? root.querySelector('[data-ccg-host-update-check]') : null
        const status = root ? root.querySelector('[data-ccg-host-update-status]') : null
        return {
          sectionHidden: section.hidden, title: section.querySelector('.ccg-cardTitle')?.innerText?.trim() || '',
          version: section.querySelector('.ccg-updateVersion')?.innerText?.trim() || '',
          status: root?.getAttribute('data-ccg-host-update-state') || '', live: status?.getAttribute('aria-live') || '',
          statusText: status?.innerText?.trim() || '', alert: !!section.querySelector('[role="alert"]'),
          hintPresent: !!section.querySelector('.ccg-updateHint'), describedBy: button?.getAttribute('aria-describedby') ?? null,
          buttonTag: button?.tagName.toLowerCase() || '', buttonText: button?.innerText?.replace(/\\s+/g, ' ').trim() || '',
          buttonBusy: button?.getAttribute('aria-busy') ?? null, buttonDisabled: button?.disabled === true,
          releaseLinks: section.querySelectorAll('[data-ccg-update-release],[data-ccg-update-download]').length,
          selects: section.querySelectorAll('select').length,
        }
      })()`)
      console.log('plugin update card:', JSON.stringify(updateCard))
      check('settings exposes the official host plugin update with the loaded version and one clear action',
        Boolean(updateCard) && updateCard.sectionHidden === false && updateCard.title === '插件更新'
          && updateCard.version === 'v' + expectedPluginVersion && updateCard.status === 'idle' && updateCard.live === 'polite'
          && updateCard.statusText === '' && updateCard.alert === false && updateCard.releaseLinks === 0 && updateCard.selects === 0
          && updateCard.hintPresent === false && updateCard.describedBy === null
          && updateCard.buttonTag === 'button' && updateCard.buttonText === '检查更新'
          && updateCard.buttonBusy === null && updateCard.buttonDisabled === false,
        JSON.stringify({ expectedPluginVersion, updateCard }))
      await evaluate(`(() => { document.querySelector('[data-ccg-section="update"]').scrollIntoView({ block: 'center' }); return true })()`)
      await sleep(250)
      await captureElement('[data-ccg-section="update"]', 'update-card.png')
      await evaluate(`(() => { document.querySelector('${workspaceSelector}').scrollTop = 0; return true })()`)
      await sleep(150)
      // 0.17.0 moves ZDR into Settings → 访问与隐私: a simple switch plus a
      // collapsed per-model exception editor. Exercise both and restore off.
      const zdrProbe = () => evaluate(`(() => {
        const section = document.querySelector('${workspaceSelector} [data-ccg-section="zdr"]')
        if (!section) return null
        const row = section.querySelector('.ccg-privacyRow[data-ccg-zdr-status]')
        const toggle = row?.querySelector('[role="switch"]')
        const advanced = section.querySelector('[data-ccg-zdr-advanced]')
        const editor = section.querySelector('[data-ccg-zdr-editor]')
        const textarea = editor?.querySelector('[data-ccg-zdr-exceptions]')
        const save = editor?.querySelector('[data-ccg-zdr-save]')
        const restore = editor?.querySelector('[data-ccg-zdr-restore]')
        const alertsSection = document.querySelector('${workspaceSelector} [data-ccg-section="alerts"]')
        return {
          visible: section.hidden === false && section.getClientRects().length > 0,
          alertsHidden: alertsSection?.hidden === true,
          title: section.querySelector('.ccg-cardTitle')?.innerText?.trim() || '',
          status: row?.getAttribute('data-ccg-zdr-status') || '',
          statusTitle: row?.querySelector('.ccg-privacyTitle')?.innerText?.trim() || '',
          desc: row?.querySelector('.ccg-privacyDesc')?.innerText?.trim() || '',
          toggleLabel: toggle?.getAttribute('aria-label') || '', checked: toggle?.getAttribute('aria-checked') || '', disabled: toggle?.disabled === true,
          advancedLabel: (advanced?.innerText || '').replace(/\\s+/g, ' ').trim(), expanded: advanced?.getAttribute('aria-expanded') || '',
          editorVisible: !!editor && editor.getClientRects().length > 0,
          textarea: textarea ? { label: textarea.getAttribute('aria-label') || '', placeholder: textarea.getAttribute('placeholder') || '', value: textarea.value, disabled: textarea.disabled === true } : null,
          save: save ? { text: (save.innerText || '').trim(), disabled: save.disabled === true } : null,
          restore: restore ? { text: (restore.innerText || '').trim(), disabled: restore.disabled === true } : null,
          alert: editor?.querySelector('[role="alert"]')?.innerText?.trim() || '',
          visibleSections: [...document.querySelectorAll('${workspaceSelector} [data-ccg-section]')].filter(node => !node.hidden && node.getClientRects().length > 0).map(node => node.getAttribute('data-ccg-section')),
        }
      })()`)
      const zdrBefore = await waitFor('access and privacy card in settings', async () => {
        const state = await zdrProbe()
        return state && state.visible && state.title === '访问与隐私' && state.toggleLabel === '零数据保留（ZDR）'
          && state.checked === 'false' && state.advancedLabel === '模型例外' ? state : null
      }, 8_000, 200)
      console.log('access and privacy:', JSON.stringify(zdrBefore))
      check('settings hosts Access & privacy with ZDR off by default, exceptions collapsed, and alerts removed',
        zdrBefore.title === '访问与隐私' && zdrBefore.status === 'off' && zdrBefore.statusTitle === '零数据保留（ZDR）'
          && zdrBefore.desc === '默认关闭。开启后请求携带 x-cmd-zdr；可能更贵，上游拒绝时不会自动重试。'
          && zdrBefore.checked === 'false' && zdrBefore.disabled === false
          && zdrBefore.expanded === 'false' && zdrBefore.editorVisible === false
          && zdrBefore.alertsHidden === true
          && ['auxiliary', 'search', 'accountPool', 'zdr', 'transfer', 'context', 'update'].every(id => zdrBefore.visibleSections.includes(id))
          && !['alerts', 'models', 'appearance', 'sidebarQuota', 'composerQuota'].some(id => zdrBefore.visibleSections.includes(id)),
        JSON.stringify(zdrBefore))
      await evaluate(`(() => { document.querySelector('${workspaceSelector} [data-ccg-section="zdr"]').scrollIntoView({ block: 'center' }); return true })()`)
      await sleep(250)
      await captureElement('[data-ccg-section="zdr"]', 'settings-zdr-off.png')
      const zdrOnClicked = await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-section="zdr"] .ccg-privacyRow[data-ccg-zdr-status] [role="switch"]')`)
      let zdrOn = null
      let zdrOnPersisted = false
      try {
        zdrOn = await waitFor('ZDR enabled in settings', async () => {
          const state = await zdrProbe()
          return state && state.status === 'on' && state.checked === 'true' && state.disabled === false ? state : null
        }, 8_000, 150)
        zdrOnPersisted = await waitFor('zdrEnabled:true persisted', () => readFileSync(patchFile, 'utf8').match(/zdrEnabled:\s*true(?:\s|$)/) ? true : null, 8_000, 150).then(() => true).catch(() => false)
      } catch { zdrOn ??= await zdrProbe() }
      check('turning on ZDR from Access & privacy persists zdrEnabled:true and updates the card state',
        Boolean(zdrOnClicked && zdrOn && zdrOn.status === 'on' && zdrOn.checked === 'true' && zdrOnPersisted),
        JSON.stringify({ zdrOnClicked: Boolean(zdrOnClicked), zdrOn, zdrOnPersisted }))
      await evaluate(`(() => { document.querySelector('${workspaceSelector} [data-ccg-section="zdr"]').scrollIntoView({ block: 'center' }); return true })()`)
      await sleep(200)
      await captureElement('[data-ccg-section="zdr"]', 'settings-zdr-on.png')
      const advancedClicked = await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-zdr-advanced]')`)
      let editorOpen = null
      try {
        editorOpen = await waitFor('ZDR model exceptions editor', async () => {
          const state = await zdrProbe()
          return state && state.expanded === 'true' && state.editorVisible && state.textarea ? state : null
        }, 8_000, 150)
      } catch { editorOpen = await zdrProbe() }
      const editorOk = Boolean(advancedClicked && editorOpen && editorOpen.expanded === 'true' && editorOpen.editorVisible === true
        && editorOpen.textarea && editorOpen.textarea.label === '按模型设置（每行 模型=on 或 provider/模型=off）'
        && editorOpen.textarea.placeholder === 'deepseek/deepseek-v4-pro=on' && editorOpen.textarea.value === '' && editorOpen.textarea.disabled === false
        && editorOpen.save && editorOpen.save.text === '保存模型例外' && editorOpen.save.disabled === true
        && editorOpen.restore && editorOpen.restore.text === '放弃未保存修改' && editorOpen.restore.disabled === true)
      check('model exceptions editor opens with format guidance and save disabled until the draft is edited',
        editorOk, JSON.stringify({ advancedClicked: Boolean(advancedClicked), editor: editorOpen && { expanded: editorOpen.expanded, editorVisible: editorOpen.editorVisible, textarea: editorOpen.textarea, save: editorOpen.save, restore: editorOpen.restore } }))
      let draftState = null
      if (editorOk) {
        await evaluate(`(() => { document.querySelector('${workspaceSelector} [data-ccg-zdr-editor] [data-ccg-zdr-exceptions]').focus(); return true })()`)
        await send('Input.insertText', { text: 'not-a-valid-exception' })
        try {
          draftState = await waitFor('edited ZDR exceptions draft enables save', async () => {
            const state = await zdrProbe()
            return state && state.textarea && state.textarea.value === 'not-a-valid-exception' && state.save && state.save.disabled === false && state.restore && state.restore.disabled === false ? state : null
          }, 4_000, 150)
        } catch { draftState = await zdrProbe() }
      }
      check('editing the model exceptions textarea enables save and discard',
        Boolean(draftState && draftState.textarea?.value === 'not-a-valid-exception' && draftState.save?.disabled === false && draftState.restore?.disabled === false),
        JSON.stringify({ textarea: draftState?.textarea, save: draftState?.save, restore: draftState?.restore }))
      let invalidState = null
      if (draftState && draftState.save?.disabled === false) {
        await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-zdr-editor] [data-ccg-zdr-save]')`)
        try {
          invalidState = await waitFor('invalid ZDR exception rejected inline', async () => {
            const state = await zdrProbe()
            return state && state.alert ? state : null
          }, 4_000, 150)
        } catch { invalidState = await zdrProbe() }
      }
      check('an invalid model exception is rejected inline without discarding the draft or writing config',
        Boolean(invalidState && invalidState.alert === '格式错误：每行应为 模型=on 或 provider/模型=off。 (#1)'
          && invalidState.textarea?.value === 'not-a-valid-exception' && invalidState.editorVisible === true
          && !/zdrModelExceptions:\s*\S/.test(readFileSync(patchFile, 'utf8'))),
        JSON.stringify({ alert: invalidState?.alert, textarea: invalidState?.textarea?.value, editorVisible: invalidState?.editorVisible }))
      let restoredDraft = null
      if (invalidState) {
        await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-zdr-editor] [data-ccg-zdr-restore]')`)
        try {
          restoredDraft = await waitFor('ZDR exceptions draft discarded', async () => {
            const state = await evaluate(`(() => {
              const editor = document.querySelector('${workspaceSelector} [data-ccg-zdr-editor]')
              if (!editor) return null
              const textarea = editor.querySelector('[data-ccg-zdr-exceptions]')
              const save = editor.querySelector('[data-ccg-zdr-save]')
              const restore = editor.querySelector('[data-ccg-zdr-restore]')
              const alert = editor.querySelector('[role="alert"]')
              return { value: textarea?.value, saveDisabled: save?.disabled === true, restoreDisabled: restore?.disabled === true, alert: alert?.innerText?.trim() || '' }
            })()`)
            return state && state.value === '' && state.saveDisabled === true && state.restoreDisabled === true && state.alert === '' ? state : null
          }, 4_000, 150)
        } catch { restoredDraft = null }
      }
      check('discarding the draft clears the invalid exception and disables save again',
        Boolean(restoredDraft), JSON.stringify(restoredDraft))
      const collapseClicked = await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-zdr-advanced]')`)
      let zdrCollapsed = false
      try {
        zdrCollapsed = await waitFor('ZDR exceptions editor collapsed', () => evaluate(`document.querySelector('${workspaceSelector} [data-ccg-zdr-advanced]')?.getAttribute('aria-expanded') === 'false' && !document.querySelector('${workspaceSelector} [data-ccg-zdr-editor]')`), 4_000, 150)
      } catch { zdrCollapsed = false }
      const zdrOffClicked = await clickExpression(`document.querySelector('${workspaceSelector} [data-ccg-section="zdr"] .ccg-privacyRow[data-ccg-zdr-status] [role="switch"]')`)
      let zdrOff = null
      let zdrOffPersisted = false
      try {
        zdrOff = await waitFor('ZDR disabled in settings', async () => {
          const state = await zdrProbe()
          return state && state.status === 'off' && state.checked === 'false' && state.disabled === false ? state : null
        }, 8_000, 150)
        zdrOffPersisted = await waitFor('zdrEnabled:false persisted', () => readFileSync(patchFile, 'utf8').match(/zdrEnabled:\s*false(?:\s|$)/) ? true : null, 8_000, 150).then(() => true).catch(() => false)
      } catch { zdrOff ??= await zdrProbe() }
      check('turning ZDR back off persists zdrEnabled:false and restores the default status',
        Boolean(collapseClicked && zdrCollapsed && zdrOffClicked && zdrOff && zdrOff.status === 'off' && zdrOff.checked === 'false' && zdrOffPersisted),
        JSON.stringify({ collapseClicked: Boolean(collapseClicked), zdrCollapsed, zdrOffClicked: Boolean(zdrOffClicked), zdrOff, zdrOffPersisted }))
      await evaluate(`(() => { document.querySelector('${workspaceSelector}').scrollTop = 0; return true })()`)
      await sleep(150)
    }
  }
  const appearanceOpened = await goWorkspaceTab('appearance')
  if (appearanceOpened) {
    await checkCardCorners('appearance')
    try {
      const appearance = await waitFor('dashboard appearance chooser', async () => {
        const value = await evaluate(`(() => {
          const group = document.querySelector('.ccg-appearance [role="radiogroup"]')
          const section = group?.closest('[data-ccg-section]')
          if (!group || !section || section.hidden) return null
          return {
            hint: group.closest('.ccg-appearance')?.querySelector('.ccg-appearanceNote')?.innerText?.trim() || '',
            options: [...group.querySelectorAll('[data-ccg-style-option]')].map(button => ({
              id: button.getAttribute('data-ccg-style-option'), checked: button.getAttribute('aria-checked'),
              busy: button.getAttribute('aria-busy'), text: (button.innerText || '').trim().replace(/\\s+/g, ' '),
              preview: button.querySelector('.ccg-stylePreview')?.getAttribute('aria-hidden'),
            })),
          }
        })()`)
        return value && value.options.length === 3 ? value : null
      }, 6_000, 200)
      console.log('appearance chooser:', JSON.stringify(appearance))
      check('appearance page offers three illustrated presets with the default selected',
        JSON.stringify(appearance.options.map(option => option.id)) === JSON.stringify(['terminal', 'segmented', 'gauge'])
          && JSON.stringify(appearance.options.map(option => option.checked)) === JSON.stringify(['true', 'false', 'false'])
          && appearance.options.every(option => option.preview === 'true')
          && /分段看板/.test(appearance.options[1].text) && /周期仪表/.test(appearance.options[2].text),
        JSON.stringify(appearance.options))
      await capture('workspace-appearance.png')
      // Personalization also owns the sidebar footer board visibility. The
      // switch shares the main store with the footer widget: turning it off
      // removes the full card immediately (not merely opacity/visibility),
      // persists showSidebarQuota:false, and turning it on restores both.
      const sidebarPreference = () => evaluate(`(() => {
        const button = document.querySelector('[data-ccg-sidebar-quota-pref] [role="switch"]')
        if (!button) return null
        const hint = document.getElementById(button.getAttribute('aria-describedby'))
        const box = getComputedStyle(button)
        const thumb = getComputedStyle(button.querySelector('span'))
        return {
          checked: button.getAttribute('aria-checked'), disabled: button.disabled,
          label: button.getAttribute('aria-label'), describedBy: button.getAttribute('aria-describedby'),
          hint: hint?.innerText?.trim() || '', title: button.getAttribute('title') || '',
          containerTitle: button.closest('.ccg-switch')?.getAttribute('title') || '',
          footerFull: !!document.querySelector('[data-ccg-sidebar-quota="full"]'),
          footerMini: !!document.querySelector('[data-ccg-sidebar-quota="mini"]'),
          shape: { width: box.width, height: box.height, radius: box.borderRadius, thumbWidth: thumb.width, thumbHeight: thumb.height, thumbRadius: thumb.borderRadius, thumbTransform: thumb.transform },
        }
      })()`)
      const prefBefore = await waitFor('sidebar quota preference switch', async () => {
        const state = await sidebarPreference()
        return state && state.checked === 'true' && state.footerFull ? state : null
      }, 8_000, 200)
      check('personalization page offers an enabled sidebar quota card switch with its consequence explained',
        prefBefore.label === '显示侧栏额度卡' && prefBefore.describedBy === null && prefBefore.hint === ''
          && prefBefore.title === '仅控制侧栏显示，不影响额度、同步或提醒。' && prefBefore.containerTitle === prefBefore.title
          && prefBefore.shape.width === '44px' && prefBefore.shape.height === '24px' && prefBefore.shape.radius === '3px'
          && prefBefore.shape.thumbWidth === '18px' && prefBefore.shape.thumbHeight === '18px' && prefBefore.shape.thumbRadius === '2px'
          && /matrix\(1, 0, 0, 1, 20, 0\)/.test(prefBefore.shape.thumbTransform),
        JSON.stringify(prefBefore))
      await clickExpression(`document.querySelector('[data-ccg-sidebar-quota-pref] [role="switch"]')`)
      let prefHidden = null
      try {
        prefHidden = await waitFor('sidebar quota hidden and settled', async () => {
          const state = await sidebarPreference()
          return state && state.checked === 'false' && state.disabled === false && !state.footerFull ? state : null
        }, 8_000, 150)
      } catch { prefHidden = await sidebarPreference() }
      let hiddenPersisted = false
      try {
        hiddenPersisted = await waitFor('showSidebarQuota: false persisted', () => readFileSync(patchFile, 'utf8').match(/showSidebarQuota:\s*false(?:\s|$)/) ? true : null, 8_000, 150)
      } catch { hiddenPersisted = false }
      check('turning the sidebar quota switch off removes the footer card and persists showSidebarQuota:false',
        Boolean(prefHidden && prefHidden.checked === 'false' && prefHidden.footerFull === false && hiddenPersisted),
        JSON.stringify({ prefHidden, hiddenPersisted }))
      await capture('workspace-appearance-sidebar-hidden.png')
      await clickExpression(`document.querySelector('[data-ccg-sidebar-quota-pref] [role="switch"]')`)
      let prefRestored = null
      try {
        prefRestored = await waitFor('sidebar quota restored and settled', async () => {
          const state = await sidebarPreference()
          return state && state.checked === 'true' && state.disabled === false && state.footerFull ? state : null
        }, 8_000, 150)
      } catch { prefRestored = await sidebarPreference() }
      let restoredPersisted = false
      try {
        restoredPersisted = await waitFor('showSidebarQuota: true persisted', () => readFileSync(patchFile, 'utf8').match(/showSidebarQuota:\s*true(?:\s|$)/) ? true : null, 8_000, 150)
      } catch { restoredPersisted = false }
      check('turning the switch back on restores the footer quota card and persists showSidebarQuota:true',
        Boolean(prefRestored && prefRestored.checked === 'true' && prefRestored.footerFull === true && restoredPersisted),
        JSON.stringify({ prefRestored, restoredPersisted }))
      // Personalization also owns the composer mini usage visibility. The
      // fresh isolated profile has no active conversation dock, so the pill's
      // rendering is covered by the real React DOM suite and live Desktop;
      // here verify the dedicated rectangular switch, its persisted write and
      // restoration in the real host config form.
      const composerPreference = () => evaluate(`(() => {
        const button = document.querySelector('[data-ccg-composer-quota-pref] [role="switch"]')
        if (!button) return null
        const hint = document.getElementById(button.getAttribute('aria-describedby'))
        const box = getComputedStyle(button)
        const thumb = getComputedStyle(button.querySelector('span'))
        const section = button.closest('[data-ccg-section]')
        return {
          checked: button.getAttribute('aria-checked'), disabled: button.disabled,
          label: button.getAttribute('aria-label'), describedBy: button.getAttribute('aria-describedby'),
          hint: hint?.innerText?.trim() || '', title: button.getAttribute('title') || '',
          containerTitle: button.closest('.ccg-switch')?.getAttribute('title') || '',
          sectionHidden: section?.hidden === true, sectionTitle: section?.querySelector('.ccg-cardTitle')?.innerText?.trim() || '',
          shape: { width: box.width, height: box.height, radius: box.borderRadius, thumbWidth: thumb.width, thumbHeight: thumb.height, thumbRadius: thumb.borderRadius, thumbTransform: thumb.transform },
        }
      })()`)
      const composerBefore = await waitFor('composer mini usage visibility switch', async () => {
        const state = await composerPreference()
        return state && state.checked === 'true' && state.disabled === false && state.sectionHidden === false ? state : null
      }, 8_000, 200)
      check('personalization offers a rectangular visibility switch for the composer mini usage',
        composerBefore.label === '显示底栏 mini 用量' && composerBefore.sectionTitle === '底栏 mini 用量'
          && composerBefore.describedBy === null && composerBefore.hint === ''
          && composerBefore.title === '仅控制底栏显示，不影响额度与同步。' && composerBefore.containerTitle === composerBefore.title
          && composerBefore.shape.width === '44px' && composerBefore.shape.height === '24px' && composerBefore.shape.radius === '3px'
          && composerBefore.shape.thumbRadius === '2px' && /matrix\(1, 0, 0, 1, 20, 0\)/.test(composerBefore.shape.thumbTransform),
        JSON.stringify(composerBefore))
      await clickExpression(`document.querySelector('[data-ccg-composer-quota-pref] [role="switch"]')`)
      let composerOff = null
      let composerOffPersisted = false
      try {
        composerOff = await waitFor('composer mini usage hidden', async () => {
          const state = await composerPreference()
          return state && state.checked === 'false' && state.disabled === false ? state : null
        }, 8_000, 150)
        composerOffPersisted = await waitFor('showComposerQuota: false persisted', () => readFileSync(patchFile, 'utf8').match(/showComposerQuota:\s*false(?:\s|$)/) ? true : null, 8_000, 150).then(() => true).catch(() => false)
      } catch { composerOff ??= await composerPreference() }
      check('turning the composer mini usage off persists showComposerQuota:false without changing the sidebar card',
        Boolean(composerOff && composerOff.checked === 'false' && composerOffPersisted && await evaluate(`!!document.querySelector('[data-ccg-sidebar-quota="full"]')`)),
        JSON.stringify({ composerOff, composerOffPersisted }))
      await clickExpression(`document.querySelector('[data-ccg-composer-quota-pref] [role="switch"]')`)
      let composerOn = null
      let composerOnPersisted = false
      try {
        composerOn = await waitFor('composer mini usage restored', async () => {
          const state = await composerPreference()
          return state && state.checked === 'true' && state.disabled === false ? state : null
        }, 8_000, 150)
        composerOnPersisted = await waitFor('showComposerQuota: true persisted', () => readFileSync(patchFile, 'utf8').match(/showComposerQuota:\s*true(?:\s|$)/) ? true : null, 8_000, 150).then(() => true).catch(() => false)
      } catch { composerOn ??= await composerPreference() }
      check('turning the composer mini usage back on persists showComposerQuota:true',
        Boolean(composerOn && composerOn.checked === 'true' && composerOnPersisted),
        JSON.stringify({ composerOn, composerOnPersisted }))
      const composerStyles = () => evaluate(`(() => {
        const chooser = document.querySelector('[data-ccg-composer-style-chooser]')
        const options = [...(chooser?.querySelectorAll('[data-ccg-composer-style-option]') || [])]
        return options.length ? {
          options: options.map(option => ({
            id: option.getAttribute('data-ccg-composer-style-option'),
            checked: option.getAttribute('aria-checked'),
            busy: option.getAttribute('aria-busy'), disabled: option.disabled,
            preview: option.querySelector('.ccg-composerPreviewSample')?.innerText?.replace(/\\s+/g, ' ').trim() || '',
            meters: option.querySelectorAll('.ccg-dockQuotaMeterItem').length,
            chips: option.querySelectorAll('.ccg-dockQuotaChip').length,
          })),
        } : null
      })()`)
      const stylesBefore = await waitFor('composer mini style previews', async () => {
        const state = await composerStyles()
        return state?.options?.length === 3 && state.options[0].checked === 'true' ? state : null
      }, 8_000, 200)
      check('personalization previews all three mini styles with real sampled content',
        JSON.stringify(stylesBefore.options.map(option => option.id)) === JSON.stringify(['inline', 'meters', 'pills'])
          && stylesBefore.options[0].preview === '5小时 62%·周 34%·月 51%'
          && stylesBefore.options[1].meters === 3 && stylesBefore.options[2].chips === 3,
        JSON.stringify(stylesBefore))
      await clickExpression(`document.querySelector('[data-ccg-composer-style-option="meters"]')`)
      let stylesAfter = null
      let stylePersisted = false
      try {
        stylesAfter = await waitFor('composer mini style switched to meters', async () => {
          const state = await composerStyles()
          return state?.options?.[1]?.checked === 'true' && state.options.every(option => option.busy === null && option.disabled === false) ? state : null
        }, 8_000, 150)
        stylePersisted = await waitFor('composerQuotaStyle: meters persisted', () => readFileSync(patchFile, 'utf8').match(/composerQuotaStyle:\s*meters(?:\s|$)/) ? true : null, 8_000, 150).then(() => true).catch(() => false)
      } catch { stylesAfter ??= await composerStyles() }
      check('choosing a previewed mini style persists composerQuotaStyle:meters immediately',
        Boolean(stylesAfter && stylePersisted), JSON.stringify({ checked: stylesAfter?.options?.map(option => option.checked), stylePersisted }))
      await clickExpression(`document.querySelector('[data-ccg-composer-style-option="inline"]')`)
      let inlineRestored = false
      try {
        inlineRestored = await waitFor('composer mini style restored inline', async () => {
          const state = await composerStyles()
          return state?.options?.[0]?.checked === 'true' && state.options.every(option => option.busy === null && option.disabled === false) && readFileSync(patchFile, 'utf8').match(/composerQuotaStyle:\s*inline(?:\s|$)/) ? true : null
        }, 8_000, 150)
      } catch { inlineRestored = false }
      check('restoring the inline mini style persists composerQuotaStyle:inline', Boolean(inlineRestored), String(inlineRestored))
      // Personalization presets for the narrow sidebar board. Each one must
      // render immediately in the real footer, stay inside its measured
      // column width, and persist its token in plugin config.
      const auditSidebarBoard = () => evaluate(`(() => {
        const node = document.querySelector('[data-ccg-sidebar-quota="full"]')
        if (!node) return null
        const rect = node.getBoundingClientRect()
        const bars = [...node.querySelectorAll('[role="progressbar"]')].map(bar => ({
          label: bar.getAttribute('aria-label'), now: bar.getAttribute('aria-valuenow'), text: bar.getAttribute('aria-valuetext'),
        }))
        return {
          style: node.getAttribute('data-ccg-sidebar-quota-style'), cls: node.className,
          width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100,
          clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, bars,
          rows: node.querySelectorAll('.ccg-sideQuotaRow').length, rings: node.querySelectorAll('.ccg-sideQuotaRing').length,
          arcs: node.querySelectorAll('.ccg-sideQuotaRingArc').length, columns: node.querySelectorAll('.ccg-sideQuotaColumn').length,
          foot: !!node.querySelector('.ccg-sideQuotaFoot'), text: node.innerText.replace(/\\s+/g, ' ').trim().slice(0, 180),
        }
      })()`)
      const chooseSidebarLayout = async (style) => {
        const clicked = await clickExpression(`document.querySelector('[data-ccg-sidebar-style-option="${style}"]')`)
        if (!clicked) return { clicked: null }
        let settled = false
        try {
          await waitFor(`sidebar quota layout ${style} accepted`, () => evaluate(`(() => { const b = document.querySelector('[data-ccg-sidebar-style-option="${style}"]'); const f = document.querySelector('[data-ccg-sidebar-quota="full"]'); return b?.getAttribute('aria-checked') === 'true' && b?.getAttribute('aria-busy') !== 'true' && !b.disabled && f?.getAttribute('data-ccg-sidebar-quota-style') === '${style}' })()`), 8_000, 150)
          settled = true
        } catch { /* audited below */ }
        let persisted = false
        try {
          persisted = await waitFor(`sidebarQuotaStyle: ${style} saved`, () => readFileSync(patchFile, 'utf8').match(new RegExp('sidebarQuotaStyle:\\s*' + style + '(?:\\s|$)')) ? true : null, 8_000, 150)
        } catch { persisted = false }
        return { clicked, settled, persisted, audit: await auditSidebarBoard() }
      }
      const sidebarNames = ['5 小时窗口', '每周窗口', '月度额度']
      const ringsChoice = await chooseSidebarLayout('rings')
      console.log('sidebar layout rings:', JSON.stringify(ringsChoice))
      const ringsBoard = ringsChoice.audit
      check('sidebar layout rings renders three mini dials inside the narrow footer and persists',
        Boolean(ringsChoice.clicked && ringsChoice.settled && ringsChoice.persisted && ringsBoard && ringsBoard.style === 'rings'
          && ringsBoard.cls.includes('ccg-sideQuotaStyled-rings') && ringsBoard.rings === 3 && ringsBoard.arcs === 2 && ringsBoard.rows === 0 && ringsBoard.columns === 0 && ringsBoard.foot === false
          && ringsBoard.bars.length === 3 && JSON.stringify(ringsBoard.bars.map(bar => bar.label)) === JSON.stringify(sidebarNames)
          && ringsBoard.bars[1].now === null && ringsBoard.width > 0 && ringsBoard.width <= 320 && ringsBoard.scrollWidth <= ringsBoard.clientWidth),
        JSON.stringify(ringsBoard))
      await captureElement('[data-ccg-sidebar-quota="full"]', 'sidebar-quota-rings.png')
      await capture('workspace-sidebar-rings.png')
      const columnsChoice = await chooseSidebarLayout('columns')
      console.log('sidebar layout columns:', JSON.stringify(columnsChoice))
      const columnsBoard = columnsChoice.audit
      check('sidebar layout columns renders three compact columns with no overflow, is the shortest preset, and persists',
        Boolean(columnsChoice.clicked && columnsChoice.settled && columnsChoice.persisted && columnsBoard && columnsBoard.style === 'columns'
          && columnsBoard.cls.includes('ccg-sideQuotaStyled-columns') && columnsBoard.columns === 3 && columnsBoard.rings === 0 && columnsBoard.arcs === 0 && columnsBoard.rows === 0 && columnsBoard.foot === false
          && columnsBoard.bars.length === 3 && JSON.stringify(columnsBoard.bars.map(bar => bar.label)) === JSON.stringify(sidebarNames)
          && columnsBoard.bars[1].now === null && columnsBoard.width > 0 && columnsBoard.width <= 320 && columnsBoard.scrollWidth <= columnsBoard.clientWidth
          && ringsBoard && footerRows && columnsBoard.height < ringsBoard.height && columnsBoard.height < footerRows.height),
        JSON.stringify({ columnsBoard, ringsHeight: ringsBoard?.height, rowsHeight: footerRows.height }))
      await captureElement('[data-ccg-sidebar-quota="full"]', 'sidebar-quota-columns.png')
      await capture('workspace-sidebar-columns.png')
      const rowsRestored = await chooseSidebarLayout('rows')
      console.log('sidebar layout restored rows:', JSON.stringify(rowsRestored))
      check('sidebar layout selection returns to the detailed rows default and persists',
        Boolean(rowsRestored.clicked && rowsRestored.settled && rowsRestored.persisted && rowsRestored.audit
          && rowsRestored.audit.style === 'rows' && rowsRestored.audit.rows === 3 && rowsRestored.audit.foot === false && rowsRestored.audit.scrollWidth <= rowsRestored.audit.clientWidth),
        JSON.stringify(rowsRestored.audit))
      const selectDashboardStyle = async (style) => {
        const clicked = await clickExpression(`document.querySelector('[data-ccg-style-option="${style}"]')`)
        if (!clicked) return { clicked: null }
        let settled = false
        try {
          await waitFor(`dashboard style ${style} accepted`, () => evaluate(`(() => { const b = document.querySelector('[data-ccg-style-option="${style}"]'); return b?.getAttribute('aria-checked') === 'true' && b?.getAttribute('aria-busy') !== 'true' })()`), 8_000, 150)
          settled = true
        } catch { /* checked below */ }
        let persisted = false
        try {
          persisted = await waitFor(`dashboardStyle: ${style} saved`, () => readFileSync(patchFile, 'utf8').match(new RegExp('dashboardStyle:\\s*' + style + '(?:\\s|$)')) ? true : null, 8_000, 150)
        } catch { persisted = false }
        return { clicked, settled, persisted }
      }
      for (const style of ['segmented', 'gauge', 'terminal']) {
        const chosen = await selectDashboardStyle(style)
        if (style === 'gauge') await capture('workspace-appearance-gauge.png')
        check(`dashboard style ${style} selection persists to the plugin config`, chosen.clicked && chosen.settled && chosen.persisted, JSON.stringify({ clicked: chosen.clicked, settled: chosen.settled, persisted: chosen.persisted }))
        const overviewOpened = await goWorkspaceTab('overview')
        if (!overviewOpened) { check(`dashboard renders ${style} preset`, false, 'could not return to overview'); break }
        try {
          const state = await waitFor(`dashboard ${style} layout`, async () => {
            const value = await evaluate(`(() => {
              const dashboard = document.querySelector('${workspaceSelector} [data-ccg-dashboard="ready"]')
              if (!dashboard || dashboard.getAttribute('data-ccg-dashboard-style') !== '${style}') return null
              const variant = dashboard.querySelector('[data-ccg-dashboard-style="${style}"]')
              const bars = variant ? [...variant.querySelectorAll('[role="progressbar"]')].map(bar => ({ label: bar.getAttribute('aria-label'), now: bar.getAttribute('aria-valuenow') })) : []
              return { style: dashboard.getAttribute('data-ccg-dashboard-style'), variant: !!variant, cls: variant?.className || '', bars, tiles: variant?.querySelectorAll('.ccg-windowTile, .ccg-gaugeTile').length ?? 0, arcs: variant?.querySelectorAll('.ccg-gaugeArc').length ?? 0 }
            })()`)
            return value && value.variant ? value : null
          }, 8_000, 200)
          console.log(`dashboard ${style}:`, JSON.stringify(state))
          const knownBars = state.bars.filter(bar => bar.now !== null)
          const shape = style === 'terminal'
            ? state.cls.includes('ccg-dashboardTerminal') && state.bars.length >= 2 && knownBars.length === state.bars.length && state.bars.every(bar => bar.label)
            : style === 'segmented'
              ? state.cls.includes('ccg-dashboardSegmented') && state.tiles === 3 && state.bars.length === 3 && state.bars.every(bar => bar.label) && knownBars.length >= 2
              : state.cls.includes('ccg-dashboardGauge') && state.tiles === 3 && state.bars.length === 3 && state.bars.every(bar => bar.label) && knownBars.length >= 2 && state.arcs === knownBars.length
          check(`overview renders the ${style} dashboard preset from the saved choice`, shape, JSON.stringify(state))
          await capture(`workspace-overview-${style}.png`)
        } catch (error) {
          check(`overview renders the ${style} dashboard preset from the saved choice`, false, error.message)
        }
        if (style !== 'terminal') {
          const returned = await goWorkspaceTab('appearance')
          if (!returned) { check(`returns to appearance before choosing the next preset`, false); break }
        }
      }
    } catch (error) {
      check('appearance page offers three illustrated presets with the default selected', false, error.message)
    }
  } else check('appearance page offers three illustrated presets with the default selected', false, 'appearance tab not found')

  // The three red-box entries from 0.10.8 must be gone. The real DSH Settings
  // dialog is inspected for the removed navigation entry; the other two
  // removals are asserted by the client test suite from the slot registry.
  const launcherInfo = await evaluate(`(() => { const e = document.querySelector('[data-slot="settings.launcher"]'); return e ? { tag: e.tagName, html: e.outerHTML.slice(0, 360) } : null })()`)
  console.log('settings launcher:', JSON.stringify(launcherInfo))
  console.log('open launcher:', JSON.stringify(await clickExpression(`document.querySelector('[data-slot="settings.launcher"] button') || document.querySelector('[data-slot="settings.launcher"]')`)))
  await sleep(500)
  const menuNames = await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').trim()).filter(Boolean)`)
  console.log('launcher menu:', JSON.stringify(menuNames))
  console.log('open settings:', JSON.stringify(await clickExpression(`[...document.querySelectorAll('[role="menuitem"]')].find(e => /^(设置|Settings)/.test((e.innerText || '').trim()))`)))
  await sleep(900)
  const settingsAudit = await evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]')
    const navEntries = dialog ? [...dialog.querySelectorAll('nav button, nav a, nav [role="tab"]')].map(e => (e.innerText || '').trim()).filter(Boolean) : []
    return { dialog: !!dialog, navEntries, dialogButtons: dialog ? [...dialog.querySelectorAll('button')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 40) : [] }
  })()`)
  console.log('settings navigation:', JSON.stringify(settingsAudit.navEntries.slice(0, 40)))
  console.log('settings dialog buttons:', JSON.stringify(settingsAudit.dialogButtons))
  check('DSH Settings navigation no longer lists the Command Code section', settingsAudit.dialog && settingsAudit.navEntries.length > 0 && !settingsAudit.navEntries.some(name => /Command Code/i.test(name)), JSON.stringify(settingsAudit.navEntries.slice(0, 24)))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await sleep(700)
  const settingsClosed = await evaluate(`!document.querySelector('[role="dialog"]')`)
  if (!settingsClosed) {
    await clickExpression(`[...document.querySelectorAll('[role="dialog"] button')].find(b => /关闭|Close/.test((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')))`)
    await sleep(700)
  }
  // Design-spec v1.0 evidence: capture the visible plugin at the three
  // container-width bands inside the real DSH dialog, on whichever appearance
  // VERIFY_THEME pinned. Never infer these measurements from a mock page.
  if (process.env.VERIFY_DESIGN === '1') {
    // Closing the real DSH Settings dialog leaves the host on its own view;
    // re-enter the Command Code sidebar workspace before measuring it.
    if (!await evaluate(`!document.querySelector('[role="dialog"]')`)) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await sleep(700)
    }
    const designReopen = await clickExpression(`[...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === 'Command Code' && !b.closest('[role="dialog"]'))`)
    console.log('design reopen sidebar:', JSON.stringify(designReopen))
    if (designReopen) {
      try {
        await waitFor('workspace reopened for design evidence', () => evaluate(`!!document.querySelector('${workspaceSelector} [data-ccg-dashboard="ready"]') && !!document.querySelector('${workspaceSelector} .ccg-root')`), 10_000, 200)
      } catch (error) { console.log('design reopen failed:', error.message) }
    }
    await sleep(300)
    const designDir = process.env.VERIFY_DESIGN_DIR ? resolve(root, process.env.VERIFY_DESIGN_DIR) : join(uiDir, 'design')
    mkdirSync(designDir, { recursive: true })
    const designProbe = async () => evaluate(`(() => {
      const root = document.querySelector('.ccg-workspace .ccg-root')
      const page = document.querySelector('.ccg-workspace .ccg-page')
      const roots = [...document.querySelectorAll('.ccg-workspace .ccg-root')]
      const pick = (selector) => root?.querySelector(selector) ?? document.querySelector(selector)
      const rect = (element) => element ? { x: Math.round(element.getBoundingClientRect().left), width: Math.round(element.getBoundingClientRect().width), height: Math.round(element.getBoundingClientRect().height) } : null
      const css = (selector) => {
        const element = pick(selector)
        if (!element) return null
        const s = getComputedStyle(element)
        return { color: s.color, background: s.backgroundColor, backgroundImage: s.backgroundImage.slice(0, 180), borderTop: s.borderTopWidth + ' ' + s.borderTopStyle + ' ' + s.borderTopColor, borderBottom: s.borderBottomWidth + ' ' + s.borderBottomStyle + ' ' + s.borderBottomColor, radius: s.borderTopLeftRadius, shadow: s.boxShadow, font: s.fontSize + ' / ' + s.lineHeight + ' ' + s.fontWeight, family: s.fontFamily.slice(0, 120), outline: s.outlineWidth + ' ' + s.outlineStyle + ' ' + s.outlineColor, offset: s.outlineOffset, padding: s.padding }
      }
      const selectedTab = pick('.ccg-pageTab[aria-selected="true"]')
      const buttons = [...document.querySelectorAll('.ccg-root button')].map((b) => (b.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 48)).filter(Boolean)
      return {
        dark: document.body.hasAttribute('data-ds-dark-theme'), viewport: { width: innerWidth, height: innerHeight }, root: rect(root),
        page: rect(page), overflow: { pageClient: page?.clientWidth ?? null, pageScroll: page?.scrollWidth ?? null, rootFrames: roots.map((node) => ({ client: node.clientWidth, scroll: node.scrollWidth })), documentScroll: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth, viewportWidth: innerWidth },
        selectedTab: selectedTab ? { text: selectedTab.innerText.trim().replace(/\\s+/g, ' ').slice(0, 36), selected: selectedTab.getAttribute('aria-selected') } : null,
        tokens: root ? { bg: getComputedStyle(root).getPropertyValue('--background').trim(), fg: getComputedStyle(root).getPropertyValue('--foreground').trim(), primary: getComputedStyle(root).getPropertyValue('--primary').trim(), border: getComputedStyle(root).getPropertyValue('--border').trim(), brand: getComputedStyle(root).getPropertyValue('--brand').trim(), accent: getComputedStyle(root).getPropertyValue('--ccg-tab-accent').trim(), data: getComputedStyle(root).getPropertyValue('--ccg-data-1').trim() } : null,
        rootStyle: css('.ccg-root'), card: css('.ccg-root .ccg-card'), cardTitle: css('.ccg-root .ccg-cardTitle'), hint: css('.ccg-root .ccg-hint'), selectedTabStyle: css('.ccg-pageTab[aria-selected="true"]'), tabRail: css('.ccg-pageNav'),
        primary: css('.ccg-root .ccg-fbBtnPrimary'), outline: css('.ccg-root .ccg-fbBtnOutline'), ghost: css('.ccg-root .ccg-fbBtnGhost'), danger: css('.ccg-root .ccg-fbBtnDanger'), input: css('.ccg-root .ccg-fbInput, .ccg-root .ccg-select'), tag: css('.ccg-root .ccg-fbTag'), barFill: css('.ccg-root .ccg-barFill'), barTrack: css('.ccg-root .ccg-bar'), checkbox: css('.ccg-root .ccg-checkbox, .ccg-root .ccg-modelToggle'),
        modelRow: css('.ccg-root .ccg-modelList .ccg-modelRow:nth-child(2)'), modelRowSeparators: [...document.querySelectorAll('.ccg-modelRow')].map((row) => getComputedStyle(row).borderTopStyle), modelDetails: css('.ccg-root .ccg-modelDetails'), empty: css('.ccg-root .ccg-emptyState'),
        actionable: buttons,
      }
    })()`)
    for (const width of [330, 390, 480, 760]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 900 : 1000, deviceScaleFactor: 1, mobile: false })
      await sleep(450)
      const activePage = await evaluate(`document.querySelector('[data-ccg-page][aria-selected="true"]')?.getAttribute('data-ccg-page') || ''`)
      if (activePage !== 'overview') await clickExpression(`document.querySelector('[data-ccg-page="overview"]')`)
      await sleep(350)
      const overview = await designProbe()
      console.log(`design ${width} overview:`, JSON.stringify(overview))
      writeFileSync(join(designDir, `settings-overview-${width}.json`), JSON.stringify(overview, null, 2))
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
        writeFileSync(join(designDir, `settings-overview-${width}.png`), Buffer.from(shot.data, 'base64'))
      } catch { /* optional screenshot */ }
      await clickExpression(`document.querySelector('[data-ccg-page="models"]')`)
      await sleep(500)
      const models = await designProbe()
      console.log(`design ${width} models:`, JSON.stringify({ dark: models.dark, viewport: models.viewport, overflow: models.overflow, root: models.root, modelRow: models.modelRow, modelDetails: models.modelDetails, input: models.input, tag: models.tag, checkbox: models.checkbox, actionable: models.actionable }))
      writeFileSync(join(designDir, `settings-models-${width}.json`), JSON.stringify(models, null, 2))
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
        writeFileSync(join(designDir, `settings-models-${width}.png`), Buffer.from(shot.data, 'base64'))
      } catch { /* optional screenshot */ }
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
    await sleep(350)
    // Computed foreground/background contrast in the real rendered DOM. The
    // threshold follows WCAG AA as named by the spec: 4.5 normal text, 3.0 for
    // large text (>=24px or >=18.66px at weight >=700). Disabled controls are
    // exempt by the spec; purely decorative marks carry no text.
    const contrastAudit = async (tab, selectors) => {
      const active = await evaluate(`document.querySelector('[data-ccg-page][aria-selected="true"]')?.getAttribute('data-ccg-page') || ''`)
      if (active !== tab) { await clickExpression(`document.querySelector('[data-ccg-page="${tab}"]')`); await sleep(500) }
      return evaluate(`(() => {
        const selectors = ${JSON.stringify(selectors)}
        const rgba = (text) => {
          const match = String(text).match(/rgba?\\(([^)]+)\\)/)
          if (!match) return null
          const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number)
          return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
        }
        const over = (top, lower) => ({ r: top.r * top.a + lower.r * (1 - top.a), g: top.g * top.a + lower.g * (1 - top.a), b: top.b * top.a + lower.b * (1 - top.a), a: 1 })
        const channel = (value) => { const s = value / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
        const luminance = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
        const ratio = (a, b) => { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
        const effectiveBg = (element) => {
          const stack = []
          let opaque = null
          for (let node = element; node; node = node.parentElement) {
            const s = getComputedStyle(node)
            const c = rgba(s.backgroundColor)
            if (c && c.a > 0) { stack.push(c); if (c.a >= 0.999) { opaque = stack.pop(); break } }
            if (node === document.body) break
          }
          const dark = document.body.hasAttribute('data-ds-dark-theme')
          let base = opaque ?? (dark ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 })
          for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base)
          return base
        }
        const rows = []
        for (const [label, selector] of selectors) {
          for (const element of [...document.querySelectorAll(selector)]) {
            if (element.closest('[hidden]')) continue
            const s = getComputedStyle(element)
            if (s.display === 'none' || s.visibility === 'hidden') continue
            const elementRect = element.getBoundingClientRect()
            if (elementRect.width === 0 || elementRect.height === 0) continue
            const ownText = [...element.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()
            const grandchildrenText = element.children.length === 0 ? (element.innerText || '').trim() : ''
            const text = ownText || grandchildrenText
            if (!text) continue
            const foreground = rgba(s.color)
            const background = effectiveBg(element)
            if (!foreground) continue
            const composited = foreground.a < 1 ? over({ ...foreground, a: foreground.a * (s.opacity === '0' ? 1 : 1) }, background) : foreground
            const value = Math.round(ratio(composited, background) * 100) / 100
            const size = parseFloat(s.fontSize)
            const weight = Number(s.fontWeight) || 400
            const large = size >= 24 || (size >= 18.66 && weight >= 700)
            const required = large ? 3 : 4.5
            const disabled = element.matches(':disabled') || element.closest(':disabled') !== null
            rows.push({ label, selector, text: text.replace(/\\s+/g, ' ').slice(0, 38), ratio: value, required, size, weight, disabled, pass: disabled || value >= required, fg: s.color, bg: 'rgb(' + Math.round(background.r) + ', ' + Math.round(background.g) + ', ' + Math.round(background.b) + ')' })
          }
        }
        return rows
      })()`)
    }
    const allContrast = {}
    const auditStyle = async (style) => {
      await clickExpression(`document.querySelector('[data-ccg-page="appearance"]')`)
      await sleep(500)
      await clickExpression(`document.querySelector('[data-ccg-style-option="${style}"]')`)
      await waitFor(`audit style ${style}`, () => evaluate(`document.querySelector('[data-ccg-style-option="${style}"]')?.getAttribute('aria-checked') === 'true' && document.querySelector('[data-ccg-style-option="${style}"]')?.getAttribute('aria-busy') !== 'true'`), 8_000, 150)
      await clickExpression(`document.querySelector('[data-ccg-page="overview"]')`)
      await waitFor(`audit ${style} dashboard`, () => evaluate(`document.querySelector('.ccg-workspace [data-ccg-dashboard="ready"]')?.getAttribute('data-ccg-dashboard-style') === '${style}'`), 8_000, 150)
      await sleep(350)
    }
    allContrast.overview = await contrastAudit('overview', [
      ['说明', '.ccg-root .ccg-hint'],
      ['卡片标题', '.ccg-root .ccg-cardTitle'], ['强调文字', '.ccg-root .ccg-strong'], ['弱文字', '.ccg-root .ccg-muted'],
      ['标签 info', '.ccg-root .ccg-fbTag[data-tone="info"]'], ['标签 success', '.ccg-root .ccg-fbTag[data-tone="success"]'],
      ['标签 warning', '.ccg-root .ccg-fbTag[data-tone="warning"]'], ['标签 danger', '.ccg-root .ccg-fbTag[data-tone="danger"]'],
      ['标签 neutral', '.ccg-root .ccg-fbTag[data-tone="neutral"]'], ['主按钮', '.ccg-root .ccg-fbBtnPrimary'],
      ['描边按钮', '.ccg-root .ccg-fbBtnOutline'], ['指标值', '.ccg-root .ccg-statValue'], ['指标标签', '.ccg-root .ccg-statLabel'],
      ['控制台标题', '.ccg-consoleTitle'], ['控制台说明', '.ccg-console .ccg-hint'], ['控制台 KPI', '.ccg-console .ccg-statValue'], ['控制台标签', '.ccg-console .ccg-statLabel'],
      ['侧栏品牌', '.ccg-sideQuotaBrand strong'], ['侧栏行标签', '.ccg-sideQuotaLabel'], ['侧栏百分比', '.ccg-sideQuotaPercent'], ['侧栏档位', '.ccg-sideQuotaPlan'], ['侧栏页脚', '.ccg-sideQuotaFoot'],
    ])
    await auditStyle('segmented')
    allContrast.segmented = await contrastAudit('overview', [
      ['周期卡标签', '.ccg-root .ccg-windowLabel'], ['周期卡数值', '.ccg-root .ccg-windowValue'],
      ['周期卡明细', '.ccg-root .ccg-windowDetail'], ['重置倒计时', '.ccg-root .ccg-windowReset'],
      ['已超限标签', '.ccg-root .ccg-windowTileOver .ccg-fbTag'],
    ])
    await auditStyle('gauge')
    allContrast.gauge = await contrastAudit('overview', [
      ['环形标签', '.ccg-root .ccg-gaugeLabel'], ['环形读数', '.ccg-root .ccg-gaugeValue'],
      ['环形明细', '.ccg-root .ccg-gaugeDetail'], ['环形重置', '.ccg-root .ccg-gaugeReset'],
      ['未知周期读数', '.ccg-root .ccg-gaugeDialUnknown .ccg-gaugeValue'], ['未知周期说明', '.ccg-root .ccg-gaugeTileOver .ccg-fbTag'],
    ])
    allContrast.models = await contrastAudit('models', [
      ['模型名', '.ccg-root .ccg-modelIdentity strong'], ['模型ID', '.ccg-root .ccg-modelIdentity .ccg-hint'],
      ['额度倍率', '.ccg-root [data-ccg-quota-rate]'], ['模型用量', '.ccg-root [data-ccg-model-usage]'],
      ['收藏芯片', '.ccg-root .ccg-modelToggle'], ['模型标签', '.ccg-root .ccg-modelRow .ccg-fbTag'], ['编辑摘要', '.ccg-root .ccg-modelDetails>summary'],
    ])
    allContrast.settings = await contrastAudit('settings', [
      ['字段标签', '.ccg-root .ccg-fieldLabel'], ['字段提示', '.ccg-root .ccg-fieldHint'], ['开关标题', '.ccg-root .ccg-switchTitle'],
      ['开关说明', '.ccg-root .ccg-switch .ccg-hint'],
      ['下拉框', '.ccg-root .ccg-select'], ['危险文字', '.ccg-root .ccg-error, .ccg-root .ccg-fbBtnDanger'],
      ['插件更新标题', '.ccg-root [data-ccg-section="update"] .ccg-cardTitle'], ['插件更新版本', '.ccg-root .ccg-updateVersion'],
      ['插件更新按钮', '.ccg-root [data-ccg-host-update-check]'], ['插件更新说明', '.ccg-root .ccg-updateHint'],
    ])
    allContrast.appearance = await contrastAudit('appearance', [
      ['外观提示', '.ccg-root .ccg-appearanceHint'], ['示意图说明', '.ccg-root .ccg-appearanceNote'],
      ['样式名称', '.ccg-root .ccg-styleName'], ['当前使用', '.ccg-root .ccg-styleActive'],
      ['mini样式名称', '.ccg-root .ccg-composerStyleName'], ['mini样式当前使用', '.ccg-root .ccg-composerStyleActive'],
      ['mini样式预览标签', '.ccg-root .ccg-composerPreviewSample .ccg-dockQuotaMeterLabel, .ccg-root .ccg-composerPreviewSample .ccg-dockQuotaChipLabel, .ccg-root .ccg-composerPreviewSample .ccg-dockQuotaSegment'],
      ['mini样式预览值', '.ccg-root .ccg-composerPreviewSample .ccg-dockQuotaValue'],
      ['侧栏额度卡开关标题', '.ccg-root [data-ccg-sidebar-quota-pref] .ccg-switchTitle'], ['侧栏额度卡开关说明', '.ccg-root [data-ccg-sidebar-quota-pref] .ccg-hint'],
      ['底栏用量开关标题', '.ccg-root [data-ccg-composer-quota-pref] .ccg-switchTitle'], ['底栏用量开关说明', '.ccg-root [data-ccg-composer-quota-pref] .ccg-hint'],
    ])
    if (composerInFreshProfile) {
      await clickExpression(`document.querySelector('[data-composer-dock] [data-ccg-composer-quota]')`)
      await waitFor('open usage details for contrast audit', () => evaluate(`document.querySelector('[data-ccg-composer-quota-details][data-open="true"]')?.getBoundingClientRect().height > 0 && document.querySelector('[data-ccg-composer-quota-details] [data-ccg-composer-detail-window="fiveHour"]') ? true : null`), 8_000, 150)
      allContrast.composerDetails = await contrastAudit('appearance', [
        ['详情标题', '.ccg-dockQuotaDetailsTitle'], ['详情套餐', '.ccg-dockQuotaDetailsPlan'], ['详情刷新', '.ccg-dockQuotaDetailsRefresh'],
        ['详情周期名称', '.ccg-dockQuotaDetailLabel'], ['详情比例', '.ccg-dockQuotaDetailPercent'],
        ['详情用量', '.ccg-dockQuotaDetailAmount'], ['详情重置倒计时', '.ccg-dockQuotaDetailReset'], ['详情数据时间', '.ccg-dockQuotaDetailsUpdated'],
      ])
      await captureElement('[data-ccg-composer-quota-details]', 'composer-quota-details.png')
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await waitFor('close details after contrast audit', () => evaluate(`!document.querySelector('[data-ccg-composer-quota-details]') && document.querySelector('[data-composer-dock] [data-ccg-composer-quota]')?.getAttribute('aria-expanded') === 'false'`), 3_000, 150)
    }
    const auditSidebarLayout = async (style, selectors) => {
      await clickExpression(`document.querySelector('[data-ccg-page="appearance"]')`)
      await sleep(450)
      await clickExpression(`document.querySelector('[data-ccg-sidebar-style-option="${style}"]')`)
      await waitFor(`sidebar contrast layout ${style}`, () => evaluate(`(() => { const b = document.querySelector('[data-ccg-sidebar-style-option="${style}"]'); const f = document.querySelector('[data-ccg-sidebar-quota="full"]'); return b?.getAttribute('aria-checked') === 'true' && b?.getAttribute('aria-busy') !== 'true' && f?.getAttribute('data-ccg-sidebar-quota-style') === '${style}' })()`), 8_000, 150)
      return contrastAudit('overview', selectors)
    }
    allContrast.sidebarRings = await auditSidebarLayout('rings', [
      ['侧栏环读数', '.ccg-sideQuotaRingValue'], ['侧栏环标签', '.ccg-sideQuotaRingLabel'],
    ])
    allContrast.sidebarColumns = await auditSidebarLayout('columns', [
      ['侧栏列读数', '.ccg-sideQuotaColValue'], ['侧栏列标签', '.ccg-sideQuotaColLabel'],
    ])
    await clickExpression(`document.querySelector('[data-ccg-page="appearance"]')`)
    await sleep(450)
    await clickExpression(`document.querySelector('[data-ccg-sidebar-style-option="rows"]')`)
    await waitFor('restore rows for final design checks', () => evaluate(`document.querySelector('[data-ccg-sidebar-style-option="rows"]')?.getAttribute('aria-checked') === 'true' && document.querySelector('[data-ccg-sidebar-quota="full"]')?.getAttribute('data-ccg-sidebar-quota-style') === 'rows'`), 8_000, 150)
    const failedContrast = Object.values(allContrast).flat().filter((row) => !row.pass)
    console.log('design contrast summary:', JSON.stringify({
      checked: Object.fromEntries(Object.entries(allContrast).map(([tab, rows]) => [tab, rows.length])),
      failed: failedContrast,
      samples: allContrast.overview.slice(0, 6).map((row) => `${row.label} ${row.ratio}:1`),
    }, null, 2))
    writeFileSync(join(designDir, `contrast-${process.env.VERIFY_THEME || 'auto'}.json`), JSON.stringify(allContrast, null, 2))
    check(`computed text contrast meets WCAG AA in the real ${process.env.VERIFY_THEME || 'default'} appearance`, failedContrast.length === 0, failedContrast.slice(0, 4).map((row) => `${row.label} "${row.text}" ${row.ratio} < ${row.required} (${row.fg} on ${row.bg})`).join(' | '))

    // Keyboard walk inside the real rendered workspace. Start on the overview
    // tab intentionally so subsequent Tabs traverse the dashboard, quick
    // actions and management controls rather than stopping after a lone radio.
    // Every plugin-owned stop must expose a visible 2px solid focus ring.
    await clickExpression(`document.querySelector('[data-ccg-page="overview"]')`)
    await sleep(450)
    await clickExpression(`document.querySelector('[data-ccg-page][aria-selected="true"]')`)
    const keyboardWalk = []
    for (let step = 0; step < 24; step++) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await sleep(90)
      const stop = await evaluate(`(() => {
        const active = document.activeElement
        if (!active || active === document.body || !active.closest('.ccg-workspace')) return null
        const paint = active.closest('.ccg-modelToggle') || active
        const style = getComputedStyle(paint)
        return { tag: active.tagName.toLowerCase(), role: active.getAttribute('role') || '', type: active.getAttribute('type') || '', name: (active.getAttribute('aria-label') || active.innerText || active.getAttribute('placeholder') || active.getAttribute('name') || (active.id ? '#' + active.id : '')).trim().replace(/\\s+/g, ' ').slice(0, 46), focusVisible: active.matches(':focus-visible') || paint.matches(':has(input:focus-visible)'), outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle, outlineOffset: style.outlineOffset, tabIndex: active.tabIndex, disabled: active.disabled === true }
      })()`)
      if (stop) keyboardWalk.push({ step: step + 1, ...stop })
      else {
        const outside = await evaluate(`(() => { const e = document.activeElement; return e ? { tag: e.tagName.toLowerCase(), text: (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 32), plugin: !!e.closest('.ccg-workspace') } : null })()`)
        if (outside?.plugin === false && outside.text) { keyboardWalk.push({ step: step + 1, ...outside }); break }
      }
    }
    const pluginStops = keyboardWalk.filter((row) => row.plugin !== false)
    const ringFailures = pluginStops.filter((row) => row.focusVisible !== true || row.outlineWidth !== '2px' || row.outlineStyle !== 'solid')
    console.log('design keyboard walk:', JSON.stringify(keyboardWalk))
    writeFileSync(join(designDir, `keyboard-${process.env.VERIFY_THEME || 'auto'}.json`), JSON.stringify(keyboardWalk, null, 2))
    check(`keyboard walk reaches ${pluginStops.length} visible plugin controls with 2px solid focus rings`, pluginStops.length >= 4 && ringFailures.length === 0, ringFailures.slice(0, 4).map((row) => `${row.tag} "${row.name}" focusVisible=${row.focusVisible} outline=${row.outlineWidth} ${row.outlineStyle}`).join(' | '))

    // Busy-width evidence: delay only this browser's own bridge fetches, make
    // the real toolbar action enter loading, and compare its border box with
    // the idle measurement. This mutates no source, profile or host; the
    // original fetch is restored in finally before the next request can wait.
    await clickExpression(`document.querySelector('[data-ccg-page="models"]')`)
    await sleep(700)
    const refreshExpr = `[...document.querySelectorAll('.ccg-workspace button')].find(b => (b.innerText || '').trim() === '刷新模型目录')`
    const refreshState = () => evaluate(`(() => {
      const visible = (node) => node && node.isConnected && node.getClientRects().length > 0
      const buttons = [...document.querySelectorAll('.ccg-workspace button')]
      let button = visible(window.__ccgBusyButton) ? window.__ccgBusyButton : undefined
      if (!button) button = buttons.find(b => (b.innerText || '').trim() === '刷新模型目录')
      if (!button) button = buttons.find(b => visible(b) && b.closest('.ccg-workspace') && b.getAttribute('aria-busy') === 'true')
      if (!button) return null
      if ((button.innerText || '').trim() === '刷新模型目录' && button.getAttribute('aria-busy') !== 'true') window.__ccgBusyButton = button
      const rect = button.getBoundingClientRect()
      return { text: (button.innerText || '').trim(), width: Math.round(rect.width * 1000) / 1000, left: Math.round(rect.left * 1000) / 1000, center: Math.round((rect.left + rect.width / 2) * 1000) / 1000, cls: button.className, ariaBusy: button.getAttribute('aria-busy'), spinner: Boolean(button.querySelector('.ccg-spinner')) }
    })()`)
    await waitFor('idle refresh model catalog button', async () => {
      const state = await refreshState()
      return state && state.text === '刷新模型目录' && state.ariaBusy !== 'true' ? state : null
    }, 8_000, 200)
    const busyBefore = await refreshState()
    let busyDuring
    let busyAfter
    await evaluate(`(() => { const originalFetch = window.fetch; window.__ccgSpecFetch = originalFetch; window.fetch = (...args) => new Promise((resolve, reject) => setTimeout(() => Promise.resolve(originalFetch(...args)).then(resolve, reject), 1500)); return Boolean(originalFetch) })()`)
    try {
      await clickExpression(refreshExpr)
      busyDuring = await refreshState()
    } finally {
      await evaluate(`(() => { if (window.__ccgSpecFetch) { window.fetch = window.__ccgSpecFetch; delete window.__ccgSpecFetch } return true })()`)
    }
    try {
      busyAfter = await waitFor('refresh model catalog idle again', async () => {
        const state = await refreshState()
        return state && state.text === '刷新模型目录' && state.ariaBusy !== 'true' ? state : null
      }, 8_000, 200)
    } catch { busyAfter = await refreshState() }
    const busyFeedback = Boolean(busyDuring && busyDuring.cls.includes('ccg-fbBtnLoading') && busyDuring.cls.includes('ccg-fbBtnGainedIcon') && busyDuring.spinner && busyDuring.ariaBusy === 'true' && busyDuring.text !== busyBefore.text)
    const busyWidthStable = Boolean(busyDuring && Math.abs(busyBefore.width - busyDuring.width) < 0.6)
    console.log('design busy button:', JSON.stringify({ busyBefore, busyDuring, busyAfter }))
    writeFileSync(join(designDir, `busy-button-${process.env.VERIFY_THEME || 'auto'}.json`), JSON.stringify({ busyBefore, busyDuring, busyAfter }, null, 2))
    check(`loading feedback keeps the toolbar button width unchanged (${busyBefore.width}px -> ${busyDuring?.width}px)`, busyFeedback && busyWidthStable, JSON.stringify({ busyFeedback, busyWidthStable, text: busyDuring?.text, cls: busyDuring?.cls }))

    // Reflow and text-spacing evidence in the real rendered DOM. 320 CSS px is
    // the WCAG 1.4.10 target (equivalent to 400% zoom on a 1280px page); 720
    // CSS px approximates 200% zoom on a 1440px page. Text-spacing applies the
    // WCAG 1.4.12 overrides inside the plugin root only and removes the style
    // before returning to the ordinary layout.
    const layoutProbe = () => evaluate(`(() => {
      const roots = [...document.querySelectorAll('.ccg-workspace .ccg-root')]
      const page = document.querySelector('.ccg-workspace .ccg-page')
      if (roots.length === 0) return { error: 'plugin roots missing' }
      const visible = (el) => {
        const s = getComputedStyle(el)
        if (s.display === 'none' || s.visibility === 'hidden') return false
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0
      }
      const labelOf = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || '').trim().replace(/\\s+/g, ' ').slice(0, 44)
      const controls = [...new Set(roots.flatMap((root) => [...root.querySelectorAll('button,input,select,textarea,a[href],summary,[role="button"],[role="tab"]')]))].filter(visible)
      const outside = controls.map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.left < -1 || r.right > innerWidth + 1).slice(0, 12)
        .map(({ el, r }) => ({ tag: el.tagName.toLowerCase(), text: labelOf(el), left: Math.round(r.left), right: Math.round(r.right) }))
      const clipped = [...new Set(roots.flatMap((root) => [...root.querySelectorAll('*')]))].filter((el) => {
        if (!visible(el)) return false
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()
        if (!own) return false
        const s = getComputedStyle(el)
        if (!/(hidden|clip)/.test(s.overflowX + ' ' + s.overflowY)) return false
        return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
      }).slice(0, 16).map((el) => {
        const s = getComputedStyle(el)
        return { cls: String(el.className || ''), text: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 48),
          clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight,
          overflow: s.overflowX + '/' + s.overflowY }
      })
      const rootRects = roots.map((root) => {
        const rect = root.getBoundingClientRect()
        return { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth, left: Math.round(rect.left), right: Math.round(rect.right) }
      })
      return {
        viewport: { width: innerWidth, height: innerHeight },
        documentScroll: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth,
        roots: rootRects,
        page: page ? { clientWidth: page.clientWidth, scrollWidth: page.scrollWidth } : null,
        controls: controls.length, outside, clipped,
      }
    })()`)
    const layoutRun = async (label, width, height, spaced) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await sleep(350)
      if (spaced) {
        await evaluate(`(() => {
          const old = document.getElementById('__ccgTextSpacingProbe')
          if (old) old.remove()
          const style = document.createElement('style')
          style.id = '__ccgTextSpacingProbe'
          style.textContent = '.ccg-workspace .ccg-root, .ccg-workspace .ccg-root * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } .ccg-workspace .ccg-root p { margin-bottom: 2em !important; }'
          document.head.appendChild(style)
          return true
        })()`)
        await sleep(250)
      }
      const views = {}
      try {
        for (const tab of ['overview', 'models']) {
          await clickExpression(`document.querySelector('[data-ccg-page="${tab}"]')`)
          await sleep(450)
          views[tab] = await layoutProbe()
        }
      } finally {
        if (spaced) await evaluate(`(() => { document.getElementById('__ccgTextSpacingProbe')?.remove(); return true })()`)
      }
      return { label, width, height, textSpacing: spaced, ...views }
    }
    let layoutResults
    try {
      layoutResults = [
        await layoutRun('zoom-200pct-720px', 720, 900, false),
        await layoutRun('reflow-320px', 320, 900, false),
        await layoutRun('text-spacing-1440px', 1440, 1000, true),
      ]
    } finally {
      await evaluate(`(() => { document.getElementById('__ccgTextSpacingProbe')?.remove(); return true })()`)
      await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
      await sleep(300)
    }
    writeFileSync(join(designDir, `reflow-${process.env.VERIFY_THEME || 'auto'}.json`), JSON.stringify(layoutResults, null, 2))
    const layoutRows = layoutResults.flatMap((run) => ['overview', 'models'].map((tab) => ({ label: `${run.label}/${tab}`, run, view: run[tab] })))
    const layoutIssues = layoutRows.flatMap(({ label, run, view }) => {
      if (!view || view.error) return [`${label}: ${view?.error || 'probe failed'}`]
      const issues = []
      if (view.documentScroll > run.width + 1 || view.bodyScroll > run.width + 1) issues.push(`${label}: horizontal page scroll ${view.documentScroll}/${view.bodyScroll} > ${run.width}`)
      const outsideRoots = view.roots.filter((root) => root.left < -1 || root.right > run.width + 1)
      if (outsideRoots.length > 0) issues.push(`${label}: plugin root outside viewport ${outsideRoots.map((root) => `${root.left}..${root.right}`).join(', ')}`)
      for (const item of view.outside) issues.push(`${label}: control outside viewport ${item.tag} "${item.text}" ${item.left}..${item.right}`)
      for (const item of view.clipped) issues.push(`${label}: clipped text .${item.cls} "${item.text}" (${item.clientWidth}x${item.clientHeight} < ${item.scrollWidth}x${item.scrollHeight})`)
      return issues
    })
    const spacingIssues = layoutIssues.filter((issue) => issue.startsWith('text-spacing-1440px/'))
    const reflowIssues = layoutIssues.filter((issue) => !issue.startsWith('text-spacing-1440px/'))
    console.log('design reflow/text spacing:', JSON.stringify({ runs: layoutResults.map((run) => ({
      label: run.label, width: run.width, textSpacing: run.textSpacing,
      overview: run.overview && { documentScroll: run.overview.documentScroll, controls: run.overview.controls, outside: run.overview.outside.length, clipped: run.overview.clipped.length },
      models: run.models && { documentScroll: run.models.documentScroll, controls: run.models.controls, outside: run.models.outside.length, clipped: run.models.clipped.length },
    })), issueCount: layoutIssues.length }))
    check('200% zoom and 320px reflow keep plugin controls within the viewport without horizontal page scroll', reflowIssues.length === 0, reflowIssues.slice(0, 5).join(' | ').slice(0, 360))
    check('WCAG text spacing keeps plugin content unclipped and controls within the viewport', spacingIssues.length === 0, spacingIssues.slice(0, 5).join(' | ').slice(0, 360))

    // axe-core WCAG audit in the real rendered management workspace. Runs
    // against `.ccg-workspace` after activating every management view
    // (overview, models, usage & alerts, settings, appearance), so what is
    // measured is the actual host DOM, not jsdom or a static mock. axe-core's
    // default-enabled rules run plus `target-size` (WCAG 2.2 AA, disabled by
    // default in axe-core 4.14.1) explicitly enabled via axe.configure; the
    // remaining A/AA-tagged rules are deprecated or experimental in axe-core,
    // or the page-level `bypass` rule that axe skips for element-scoped
    // contexts, and are recorded in the report as not run. axe-core is a
    // devDependency; its browser bundle is evaluated in the isolated headless
    // page. Results are archived per theme and the gate requires zero WCAG
    // 2.0/2.1/2.2 A/AA violations and zero serious/critical violations of any
    // rule (moderate or minor best-practice findings stay in the archive as
    // advisories rather than being silently dropped).
    const axeTheme = process.env.VERIFY_THEME || 'auto'
    const axeMetaPath = join(root, 'node_modules', 'axe-core', 'package.json')
    const axeSourcePath = join(root, 'node_modules', 'axe-core', 'axe.min.js')
    let axeMeta = null
    let axeSource = ''
    try {
      axeMeta = JSON.parse(readFileSync(axeMetaPath, 'utf8'))
      axeSource = readFileSync(axeSourcePath, 'utf8')
    } catch { /* reported by the check below */ }
    if (!axeMeta || !axeSource) {
      check(`axe-core WCAG scan in the real ${axeTheme} management views`, false, `axe-core is not installed (run npm install): ${axeSourcePath}`)
    }
    const axeLoaded = await evaluate(`${axeSource}\n;typeof axe === 'object' && typeof axe.run === 'function' ? axe.version : null`)
    check(`axe-core ${axeMeta.version} browser bundle loads in the real rendered host page`, axeLoaded === axeMeta.version, `loaded=${axeLoaded} expected=${axeMeta.version}`)
    const axeRuleMeta = await evaluate(`(() => {
      const group = new Set(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      axe.configure({ rules: [{ id: 'target-size', enabled: true }] })
      const rules = axe.getRules().map((rule) => ({ id: rule.ruleId, tags: rule.tags }))
      return { totalRules: rules.length, wcagDefined: rules.filter((rule) => rule.tags.some((tag) => group.has(tag))) }
    })()`)
    const axeWcagAATags = new Set(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    const runAxeOnTab = async (tab) => {
      await clickExpression(`document.querySelector('[data-ccg-page="${tab}"]')`)
      await waitFor(`axe ${tab} view active`, () => evaluate(`document.querySelector('.ccg-workspace')?.getAttribute('data-ccg-active-view') === '${tab}' && document.querySelector('[data-ccg-page="${tab}"][aria-selected="true"]') !== null`), 8_000, 150)
      await sleep(500)
      return evaluate(`(async () => {
        const context = document.querySelector('.ccg-workspace')
        if (!context) return { error: 'workspace missing' }
        if (typeof axe !== 'object' || typeof axe.run !== 'function') return { error: 'axe not loaded' }
        const results = await axe.run(context, { reporter: 'v2' })
        const slimChecks = (checks) => (checks || []).map((check) => ({ id: check.id, impact: check.impact ?? null, message: check.message ?? '', data: check.data ?? null }))
        const slim = (items) => (items || []).map((item) => ({
          id: item.id, impact: item.impact ?? null, tags: item.tags ?? [], description: item.description, help: item.help, helpUrl: item.helpUrl,
          nodes: (item.nodes || []).map((node) => ({
            html: node.html, target: node.target, failureSummary: node.failureSummary ?? null, impact: node.impact ?? null,
            any: slimChecks(node.any), all: slimChecks(node.all), none: slimChecks(node.none),
          })),
        }))
        const summarize = (items) => (items || []).map((item) => ({ id: item.id, impact: item.impact ?? null, tags: item.tags ?? [], help: item.help, nodes: (item.nodes || []).length }))
        const nodeCount = (items) => (items || []).reduce((total, item) => total + (item.nodes || []).length, 0)
        const rulesRun = [...new Set([...(results.passes || []), ...(results.violations || []), ...(results.incomplete || []), ...(results.inapplicable || [])].map((item) => item.id))]
        return {
          tab: ${JSON.stringify(tab)},
          appearanceDark: document.body.hasAttribute('data-ds-dark-theme'),
          viewport: { width: innerWidth, height: innerHeight },
          counts: { passes: nodeCount(results.passes), violations: nodeCount(results.violations), incomplete: nodeCount(results.incomplete), rulesInapplicable: (results.inapplicable || []).length },
          passes: summarize(results.passes),
          violations: slim(results.violations),
          incomplete: slim(results.incomplete),
          inapplicable: (results.inapplicable || []).map((item) => item.id),
          rulesRun,
          targetSizeExecuted: rulesRun.includes('target-size'),
        }
      })()`)
    }
    const axeTabs = ['overview', 'models', 'account', 'settings', 'appearance']
    const axeResults = {}
    for (const tab of axeTabs) {
      const result = await runAxeOnTab(tab)
      if (result.error) throw new Error(`axe-core ${tab} scan failed: ${result.error}`)
      axeResults[tab] = result
      console.log(`design axe ${tab}:`, JSON.stringify({
        violations: result.violations.map((item) => ({ id: item.id, impact: item.impact, nodes: item.nodes.length })),
        incomplete: result.incomplete.map((item) => ({ id: item.id, impact: item.impact, nodes: item.nodes.length })),
        passes: result.counts.passes, inapplicableRules: result.counts.rulesInapplicable,
        targetSizeExecuted: result.targetSizeExecuted,
      }))
    }
    const axeWcagRuleIdSet = new Set(axeRuleMeta.wcagDefined.map((rule) => rule.id))
    for (const tab of axeTabs) {
      axeResults[tab].wcagRulesRun = axeResults[tab].rulesRun.filter((id) => axeWcagRuleIdSet.has(id))
    }
    const axeWcagRulesNotRun = axeRuleMeta.wcagDefined.filter((rule) => !axeResults.overview.rulesRun.includes(rule.id)).map((rule) => ({
      id: rule.id,
      reason: rule.tags.includes('deprecated') ? 'deprecated in axe-core'
        : rule.tags.includes('experimental') ? 'experimental in axe-core'
          : rule.id === 'bypass' ? 'skipped by axe-core for element-scoped context (page-level rule)'
            : 'not executed',
      wcagTags: rule.tags.filter((tag) => /^wcag/.test(tag)),
    }))
    const axeWcagRunCounts = Object.fromEntries(axeTabs.map((tab) => [tab, axeResults[tab].wcagRulesRun.length]))
    const axeWcagViolations = axeTabs.flatMap((tab) => axeResults[tab].violations.filter((item) => item.tags.some((tag) => axeWcagAATags.has(tag))).map((item) => ({ tab, ...item })))
    const axeAllViolations = axeTabs.flatMap((tab) => axeResults[tab].violations.map((item) => ({ tab, ...item })))
    const axeSeriousOrCritical = axeAllViolations.filter((item) => item.impact === 'critical' || item.impact === 'serious')
    const axeIncomplete = axeTabs.flatMap((tab) => axeResults[tab].incomplete.map((item) => ({ tab, ...item })))
    const axeReport = {
      tool: `axe-core ${axeMeta.version}`,
      theme: axeTheme,
      context: '.ccg-workspace',
      capture: 'real DSH web host in a disposable profile + headless Chrome over CDP; loopback fixture upstream; no real API key',
      ruleSelection: 'axe-core default-enabled rules plus the WCAG 2.2 AA rule target-size (disabled by default in axe-core 4.14.1, enabled via axe.configure); deprecated and experimental rules are recorded under wcagRules.notRun; WCAG 2.0/2.1/2.2 A/AA violations carry wcag2a, wcag2aa, wcag21a, wcag21aa or wcag22aa tags',
      wcagRules: {
        defined: axeRuleMeta.wcagDefined.length,
        runPerTab: axeWcagRunCounts,
        notRun: axeWcagRulesNotRun,
        targetSizeExecutedPerTab: Object.fromEntries(axeTabs.map((tab) => [tab, axeResults[tab].targetSizeExecuted])),
      },
      viewport: { width: 1440, height: 1000 },
      browser: await evaluate(`navigator.userAgent`),
      generatedAt: new Date().toISOString(),
      tabs: axeResults,
      summary: {
        tabs: axeTabs.length,
        violationRules: axeAllViolations.length,
        violationNodes: axeTabs.reduce((total, tab) => total + axeResults[tab].counts.violations, 0),
        wcagA_AA: { rules: axeWcagViolations.length, nodes: axeWcagViolations.reduce((total, item) => total + item.nodes.length, 0) },
        seriousOrCritical: { rules: axeSeriousOrCritical.length, nodes: axeSeriousOrCritical.reduce((total, item) => total + item.nodes.length, 0) },
        wcagRulesDefined: axeRuleMeta.wcagDefined.length,
        wcagRulesRunPerTab: axeWcagRunCounts,
        targetSizeExecuted: axeTabs.every((tab) => axeResults[tab].targetSizeExecuted === true),
        incompleteRules: axeIncomplete.length,
        incompleteNodes: axeTabs.reduce((total, tab) => total + axeResults[tab].counts.incomplete, 0),
        passesNodes: axeTabs.reduce((total, tab) => total + axeResults[tab].counts.passes, 0),
      },
    }
    writeFileSync(join(designDir, `axe-${axeTheme}.json`), JSON.stringify(axeReport, null, 2))
    console.log('design axe summary:', JSON.stringify({
      summary: axeReport.summary,
      violations: axeAllViolations.map((item) => ({ tab: item.tab, id: item.id, impact: item.impact, nodes: item.nodes.length, tags: item.tags })),
      incomplete: axeIncomplete.map((item) => ({ tab: item.tab, id: item.id, impact: item.impact, nodes: item.nodes.length })),
    }))
    const axeAppearanceOk = axeTheme === 'dark' ? axeTabs.every((tab) => axeResults[tab].appearanceDark === true)
      : axeTheme === 'light' ? axeTabs.every((tab) => axeResults[tab].appearanceDark === false) : true
    const axeTargetSizeOk = axeTabs.every((tab) => axeResults[tab].targetSizeExecuted === true)
    const axeCoverageOk = new Set(Object.values(axeWcagRunCounts)).size === 1
      && axeWcagRunCounts.overview === axeRuleMeta.wcagDefined.length - axeWcagRulesNotRun.length
    check(`axe-core ${axeMeta.version} WCAG A/AA scan (incl. target-size) finds 0 WCAG A/AA violations and 0 serious/critical violations in the real ${axeTheme} management views`,
      axeAppearanceOk && axeTargetSizeOk && axeCoverageOk && axeWcagViolations.length === 0 && axeSeriousOrCritical.length === 0,
      `${axeWcagViolations.concat(axeSeriousOrCritical).slice(0, 5).map((item) => `${item.tab}:${item.id}(${item.impact}) x${item.nodes.length}`).join(' | ') || 'none'}${axeAppearanceOk ? '' : ` | appearance did not match theme ${axeTheme}`}${axeTargetSizeOk && axeCoverageOk ? '' : ` | WCAG rule coverage incomplete: target-size=${axeTargetSizeOk}, rulesRun=${JSON.stringify(axeWcagRunCounts)}`}`)
  }
  check('browser plugin materialization raised no uncaught runtime errors', runtimeErrors.length === 0, runtimeErrors.join(' | ').slice(0, 300))
  return evidence
}

let hostLog = ''
let passed = false
try {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  await waitPort(fixturePort)
  const env = { ...process.env, DSH_HOME: home, COMMANDCODE_API_KEY: 'offline-validation-key' }
  for (const key of ['DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL']) delete env[key]
  const installSpec = packedInstall ? join(root, 'dsh-commandcode.tgz') : `link:${root}`
  console.log(`installing ${packedInstall ? 'packed tarball' : 'linked checkout'} into disposable profile...`)
  runDsh(['plugin', '--profile', 'web', 'add', installSpec], env)
  const profileDir = join(home, 'profiles', 'web')
  const patchPath = join(profileDir, 'cordis.patch.yml')
  const initialPatch = [
    '# Disposable verification profile — loopback fixture only.',
    '- id: commandcode',
    "  name: '@plocr/dsh-commandcode'",
    '  config:',
    `    sourceURL: http://127.0.0.1:${fixturePort}/provider/v1/models`,
    `    catalogURL: http://127.0.0.1:${fixturePort}/docs/plans/goat`,
    `    targetBaseURL: http://127.0.0.1:${fixturePort}/provider/v1`,
    `    usageBaseURL: http://127.0.0.1:${fixturePort}`,
    '    webSearch: true',
    '    autoSync: false',
    '    alertThresholds:',
    '      enabled: true',
    '      fiveHourPercent: 80',
    '      weeklyPercent: 80',
    '      balanceBelow: 5',
    '',
  ].join('\n')
  writeFileSync(patchPath, initialPatch)
  host = spawn(dshBin, ['web', '--no-open', '--port', String(hostPort)], { cwd: root, env, shell: isWindows, windowsHide: true })
  children.push(host)
  const started = await new Promise((resolveStart, rejectStart) => {
    const timer = setTimeout(() => rejectStart(new Error(`dsh web did not print its URL\n${hostLog}`)), 30_000)
    let buffered = ''
    host.stdout.on('data', (chunk) => {
      buffered += chunk.toString()
      hostLog += chunk.toString()
      const match = buffered.match(/dsh web: (http:\/\/\S+)/)
      if (match) { clearTimeout(timer); resolveStart(match[1].trim()) }
    })
    host.stderr.on('data', (chunk) => { hostLog += chunk.toString() })
    host.once('exit', (code) => { clearTimeout(timer); rejectStart(new Error(`dsh web exited early (${code})\n${hostLog}`)) })
  })
  const base = new URL(started).origin
  const tokenResponse = await fetch(started, { redirect: 'manual' })
  check('host issues a browser session cookie', tokenResponse.status === 303 && !!tokenResponse.headers.get('set-cookie'))
  const cookie = tokenResponse.headers.get('set-cookie').split(';')[0]
  const headers = { 'content-type': 'application/json', origin: base, cookie }
  const call = async (path, body = {}) => (await (await fetch(`${base}/api/dsh-commandcode${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json())
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

  const status = await call('/describe')
  check('packed plugin version and DSH row load on the isolated host', status.ok === true && status.value.version === pkg.version && status.value.entryId === 'commandcode', status.value?.version)
  check('web search provider registers and writes the public web.searchProvider setting', status.value.search.registered === true && status.value.search.selected === 'commandcode' && readFileSync(patchPath, 'utf8').includes('searchProvider: commandcode'))
  check('unauthenticated bridge call is rejected by the real host WebServer', (await fetch(`${base}/api/dsh-commandcode/describe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401)
  check('hostile Host header is rejected by the real host trust fence', await rawHttpStatus(hostPort, '/api/dsh-commandcode/describe', { ...headers, host: 'evil.example' }) === 403)

  const synced = await call('/sync', {})
  check('sync writes fixture routes through the real llm-pi-ai settings surface', synced.ok === true && synced.value.routes.length === 1 && synced.value.routes[0].count === 2, JSON.stringify(synced.value?.diagnostics ?? synced))
  const parsedPatch = readFileSync(patchPath, 'utf8')
  check('generated profile carries pi-ai-safe compat and capacities', parsedPatch.includes('commandcode-goat-autosync:') && parsedPatch.includes('maxTokensField: max_tokens') && parsedPatch.includes('supportsDeveloperRole: false') && parsedPatch.includes('defaultMaxTokens: 32768'))
  check('generated route carries the bounded patient reconnect policy on a supporting host',
    parsedPatch.includes('retryPolicy:') && parsedPatch.includes('maxRetries: 8') && parsedPatch.includes('initialDelayMs: 750')
      && parsedPatch.includes('maxDelayMs: 15000') && parsedPatch.includes('jitterRatio: 0.2')
      && parsedPatch.includes('TIMEOUT') && parsedPatch.includes('TRANSPORT')
      && !parsedPatch.includes('INVALID_TOOL_ARGUMENTS'),
    parsedPatch.match(/retryPolicy:[\s\S]{0,420}/)?.[0]?.replace(/\n/g, ' / ').slice(0, 320))
  const afterSync = await call('/describe')
  check('generated route is live in DSH model registry', afterSync.value.targets.openai.created === true && afterSync.value.targets.openai.models === 2)
  check('fixture received no model generation during sync', (await (await fetch(`http://127.0.0.1:${fixturePort}/counts`)).json()).generations === 0)

  const validationKey = 'host-validation-key'
  const keySaved = await call('/manage', { action: 'api-key', op: 'save', apiKey: `  ${validationKey}  ` })
  const afterKeySave = await call('/describe')
  const credentialsPath = join(home, '.credentials.yaml')
  const storedKeyOutsideConfig = existsSync(credentialsPath) && readFileSync(credentialsPath, 'utf8').includes(validationKey)
  check('API key saves write-only into the real DSH credential store, not the profile patch',
    keySaved.ok === true && keySaved.value.source === 'credentials' && keySaved.value.canClear === true
      && afterKeySave.value.hasKey === true && afterKeySave.value.keySource === 'credentials'
      && afterKeySave.value.keyWritable === true && afterKeySave.value.keyCanClear === true
      && storedKeyOutsideConfig && !JSON.stringify(keySaved).includes(validationKey)
      && !JSON.stringify(afterKeySave).includes(validationKey) && !readFileSync(patchPath, 'utf8').includes(validationKey),
    JSON.stringify({ source: afterKeySave.value.keySource, writable: afterKeySave.value.keyWritable, canClear: afterKeySave.value.keyCanClear }))
  const keyCleared = await call('/manage', { action: 'api-key', op: 'clear' })
  const afterKeyClear = await call('/describe')
  check('clearing the stored key restores the environment fallback without touching other settings',
    keyCleared.ok === true && keyCleared.value.configured === true && keyCleared.value.source === 'environment'
      && afterKeyClear.value.hasKey === true && afterKeyClear.value.keySource === 'environment' && afterKeyClear.value.keyCanClear === false
      && !readFileSync(credentialsPath, 'utf8').includes(validationKey) && !JSON.stringify(keyCleared).includes(validationKey),
    JSON.stringify({ source: afterKeyClear.value.keySource, canClear: afterKeyClear.value.keyCanClear }))

  // Browser sign-in state is owned by the host and can be resumed by a
  // remounted settings view. This is a local-only check: no browser login or
  // real credential is used, and the invalid-state probe never reaches it.
  const browserStarted = await call('/manage', { action: 'browser-auth', op: 'start' })
  const browserUrl = browserStarted.value?.authorizeUrl === undefined ? null : new URL(browserStarted.value.authorizeUrl)
  const browserCallback = browserUrl === null ? null : new URL(browserUrl.searchParams.get('callback'))
  check('browser authorization starts a loopback listener with a fifteen-minute manual sign-in window',
    browserStarted.ok === true && browserStarted.value.status === 'waiting'
      && browserUrl !== null && `${browserUrl.origin}${browserUrl.pathname}` === 'https://commandcode.ai/studio/auth/cli'
      && browserUrl.searchParams.get('mode') === 'redirect' && typeof browserUrl.searchParams.get('state') === 'string' && browserUrl.searchParams.get('state').length >= 40
      && browserCallback !== null && browserCallback.hostname === '127.0.0.1' && browserCallback.pathname === '/callback'
      && browserStarted.value.expiresAt - Date.now() > 14.5 * 60_000 && browserStarted.value.expiresAt - Date.now() <= 15 * 60_000
      && !JSON.stringify(browserStarted.value).includes('apiKey'),
    JSON.stringify({ status: browserStarted.value?.status, callback: browserCallback?.origin || null, ttlMs: browserStarted.value?.expiresAt - Date.now() }))
  const browserCurrent = await call('/manage', { action: 'browser-auth', op: 'current' })
  const browserProbe = browserCallback === null ? null : await fetch(browserCallback, { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ state: 'invalid', apiKey: 'not-a-key', userId: 'x', userName: 'x', keyName: 'x' }) })
  check('the host retains the live browser attempt for a remounted settings view and accepts POST callback validation',
    browserCurrent.ok === true && browserCurrent.value.status === 'waiting'
      && browserCurrent.value.attemptId === browserStarted.value.attemptId
      && browserCurrent.value.authorizeUrl === browserStarted.value.authorizeUrl
      && !JSON.stringify(browserCurrent.value).includes('apiKey') && !Object.hasOwn(browserCurrent.value, 'state')
      && browserProbe !== null && browserProbe.status === 403,
    JSON.stringify({ status: browserCurrent.value?.status, sameAttempt: browserCurrent.value?.attemptId === browserStarted.value.attemptId, callbackStatus: browserProbe?.status }))
  const browserCancelled = await call('/manage', { action: 'browser-auth', op: 'cancel', attemptId: browserStarted.value.attemptId })
  const browserAfterCancel = await call('/manage', { action: 'browser-auth', op: 'current' })
  const browserCancelledStatus = await call('/manage', { action: 'browser-auth', op: 'status', attemptId: browserStarted.value.attemptId })
  let browserClosed = false
  if (browserCallback !== null) {
    try { await fetch(browserCallback); browserClosed = false } catch { browserClosed = true }
  }
  check('explicit cancellation ends the retained browser attempt and closes its loopback port',
    browserCancelled.ok === true && browserCancelled.value.cancelled === true
      && browserAfterCancel.value.status === 'unknown'
      && browserCancelledStatus.value.status === 'cancelled' && browserCancelledStatus.value.code === 'auth-cancelled' && browserClosed,
    JSON.stringify({ cancelled: browserCancelled.value?.cancelled, remountStatus: browserAfterCancel.value?.status, status: browserCancelledStatus.value?.status, code: browserCancelledStatus.value?.code, closed: browserClosed }))

  const usage = await call('/usage')
  check('usage and monthly ledger come from the real bridge', usage.ok === true && usage.value.monthly?.known === true && usage.value.monthly.cap === 70 && usage.value.monthly.remaining === 4 && typeof usage.value.fetchedAt === 'string', JSON.stringify(usage.value?.monthly ?? usage))
  const state = await call('/manage', { action: 'state' })
  check('quota alert crossing is recorded once', state.ok === true && state.value.notifications.some((event) => event.type === 'quota' && event.key === 'fiveHour'))
  const exported = await call('/manage', { action: 'export' })
  check('portable export omits fake credential', exported.ok === true && !JSON.stringify(exported).includes('offline-validation-key'))

  // Live disable: edit the watched profile patch; DSH HMR disposes the row and
  // the plugin must remove its generated route while retaining a backup.
  const beforeDisable = readFileSync(patchPath, 'utf8')
  writeFileSync(patchPath, beforeDisable.replace('- id: commandcode\n  name: \'@plocr/dsh-commandcode\'\n', '- id: commandcode\n  name: \'@plocr/dsh-commandcode\'\n  disabled: true\n'))
  await waitFor('generated route removed on disable', () => !readFileSync(patchPath, 'utf8').includes('commandcode-goat-autosync:'), 20_000)
  const backupPath = `${patchPath}.commandcode-backup.json`
  check('disable removes generated routes and writes a backup', existsSync(backupPath) && readFileSync(backupPath, 'utf8').includes('commandcode-goat-autosync'))
  check('disabled plugin unregisters its bridge routes', (await fetch(`${base}/api/dsh-commandcode/describe`, { method: 'POST', headers, body: '{}' })).status === 404)

  // Live re-enable: backup is restored before any sync, and the search
  // selection is reclaimed without a manual action.
  writeFileSync(patchPath, readFileSync(patchPath, 'utf8').replace('  disabled: true\n', ''))
  await waitFor('generated route restored on enable', () => readFileSync(patchPath, 'utf8').includes('commandcode-goat-autosync:'), 20_000)
  const restored = await waitFor('restored bridge to answer describe', async () => {
    const answer = await call('/describe')
    const backup = readFileSync(backupPath, 'utf8').trim()
    return answer.ok === true && backup === '{}'
      && answer.value?.targets?.openai?.created === true
      && answer.value?.search?.selected === 'commandcode'
      ? answer : null
  })
  check('re-enable restores the route, consumes the backup and re-selects search', restored.ok === true && restored.value.targets.openai.created === true && restored.value.search.selected === 'commandcode' && readFileSync(backupPath, 'utf8').trim() === '{}', JSON.stringify({ targets: restored.value?.targets, search: restored.value?.search, backup: readFileSync(backupPath, 'utf8').trim() }))

  if (runUi) {
    const uiEvidence = await cdpCheck(started, scratch, patchPath)
    // Cross-check the browser interaction against the real host state: the
    // mark-all-read click must have persisted, not only repainted the DOM.
    if (uiEvidence?.alertsMarkedRead) {
      const stateAfterUi = await call('/manage', { action: 'state' })
      check('mark-all-read from the real UI persists in host state: notifications are retained and all read',
        stateAfterUi.ok === true && stateAfterUi.value.notifications.length >= 2 && stateAfterUi.value.notifications.every((event) => event.read === true),
        JSON.stringify({ count: stateAfterUi.value.notifications.length, read: stateAfterUi.value.notifications.filter((event) => event.read === true).length }))
    }
  }
  passed = true
  console.log(`\n${checks.length} host smoke checks passed${keep ? `; artifacts kept in ${scratch}` : '; cleaning up disposable artifacts'}.`)
} catch (error) {
  console.error(`\nFAILED: ${error instanceof Error ? error.stack : String(error)}`)
  if (hostLog) console.error(`\n--- host output ---\n${hostLog.slice(-4000)}`)
  process.exitCode = 1
} finally {
  for (const socket of cdps) { try { socket.close() } catch { /* ignore */ } }
  for (const child of children.reverse()) killTree(child)
  await sleep(500)
  if (passed && !keep) {
    // Windows can hold the headless Chrome profile briefly after taskkill.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { rmSync(scratch, { recursive: true, force: true }); break } catch { await sleep(300 * (attempt + 1)) }
    }
    if (existsSync(scratch)) console.log(`note: disposable artifacts could not be fully removed yet: ${scratch}`)
  }
}
