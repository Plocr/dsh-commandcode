/**
 * Isolated end-to-end smoke against the installed DSH 0.3.0-rc.2 runtime.
 *
 * It never touches the user's DSH_HOME or credentials:
 *   - creates a disposable profile under scratch/verify-host-0.3.0/home
 *   - links this checkout, points the plugin at a loopback fixture server and
 *     supplies a throwaway credential
 *   - boots `dsh web --no-open` on a free loopback port
 *   - exercises bridge auth, sync, usage/quota notifications, plan cleanup and
 *     backup restore through real DSH settings/HMR services
 *   - when Chrome is installed, opens the real Web UI in an isolated headless
 *     profile and checks that the plugin renders without runtime errors
 *
 * Run: npm run verify:host   (or node scripts/verify-host-0.3.0.mjs --keep --no-ui)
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
const scratch = join(root, 'scratch', 'verify-host-0.3.0')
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
const fixture = spawn(process.execPath, [join(root, 'scripts', 'fixture-server-0.8.0.mjs'), String(fixturePort)], { cwd: root, stdio: 'ignore', windowsHide: true })
const children = [fixture]
let chrome
let host
let cdps = []

async function cdpCheck(tokenUrl, uiDir) {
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
  await send('Page.navigate', { url: tokenUrl })
  await waitFor('plugin client style/module materialization', () => evaluate(`!!document.querySelector('style[data-path="client.css"]') && !!document.querySelector('[data-slot="settings.launcher"]')`), 25_000, 300)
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
  await sleep(900)
  console.log('dismiss preview:', JSON.stringify(await clickExpression(`[...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '继续')`)))
  await sleep(500)
  const launcherInfo = await evaluate(`(() => { const e = document.querySelector('[data-slot="settings.launcher"]'); return e ? { tag: e.tagName, html: e.outerHTML.slice(0, 360) } : null })()`)
  console.log('settings launcher:', JSON.stringify(launcherInfo))
  console.log('open launcher:', JSON.stringify(await clickExpression(`document.querySelector('[data-slot="settings.launcher"] button') || document.querySelector('[data-slot="settings.launcher"]')`)))
  await sleep(500)
  const menuNames = await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e => (e.innerText || '').trim()).filter(Boolean)`)
  console.log('launcher menu:', JSON.stringify(menuNames))
  console.log('open settings:', JSON.stringify(await clickExpression(`[...document.querySelectorAll('[role="menuitem"]')].find(e => /^(设置|Settings)/.test((e.innerText || '').trim()))`)))
  await sleep(900)
  const navNames = await evaluate(`[...document.querySelectorAll('[role="dialog"] nav button, [role="dialog"] nav a, [role="dialog"] nav [role="tab"]')].map(e => (e.innerText || '').trim())`)
  console.log('settings navigation:', JSON.stringify(navNames.slice(0, 30)))
  console.log('open Command Code:', JSON.stringify(await clickExpression(`[...document.querySelectorAll('[role="dialog"] nav button, [role="dialog"] nav a, [role="dialog"] nav [role="tab"]')].find(e => /Command Code/.test(e.innerText || ''))`)))
  await sleep(1200)
  const rendered = await evaluate(`(() => {
    const root = document.querySelector('[data-slot="settings.section"] .ccg-root, [role="dialog"] .ccg-root')
    const tabs = [...document.querySelectorAll('.ccg-pageTab')]
    const style = document.querySelector('style[data-path="client.css"]')
    return { root: !!root, text: root?.innerText?.slice(0, 500) ?? '', tabs: tabs.map(t => (t.innerText || '').trim()), style: !!style && (style.textContent || '').includes('.ccg-root') }
  })()`)
  try {
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(uiDir, 'settings-overview.png'), Buffer.from(shot.data, 'base64'))
  } catch (error) { console.log('screenshot failed:', error.message) }
  check('headless browser renders the plugin settings page', rendered.root && rendered.style && /fixture\/reasoner|Fixture Reasoner|GOAT/i.test(rendered.text), JSON.stringify(rendered))
  for (const [page, file, expected, label] of [
    ['models', 'settings-models.png', /模型管理[\s\S]*Fixture Reasoner[\s\S]*Fixture Vision/, 'model management'],
    ['account', 'settings-account.png', /账户用量[\s\S]*Fixture[\s\S]*5 小时窗口[\s\S]*月度额度[\s\S]*本期请求/, 'usage and alerts'],
    ['settings', 'settings-settings.png', /选项[\s\S]*自动创建与同步/, 'settings switches'],
  ]) {
    const clicked = await clickExpression(`document.querySelector('[data-ccg-page="${page}"]')`)
    if (!clicked) { check(`browser opens ${label} tab`, false, 'tab not found'); break }
    try {
      const text = await waitFor(`${label} content`, async () => {
        const current = await evaluate(`document.querySelector('.ccg-pageContent')?.innerText || ''`)
        return expected.test(current) ? current : null
      }, 5_000, 200)
      check(`browser renders ${label} tab`, true, text.slice(0, 140).replace(/\n/g, ' / '))
    } catch (error) {
      const selected = await evaluate(`document.querySelector('[data-ccg-page][aria-selected="true"]')?.innerText || ''`)
      const content = await evaluate(`document.querySelector('.ccg-pageContent')?.innerText.slice(0, 600) || ''`)
      console.log('tab debug:', JSON.stringify({ selected, content }))
      check(`browser renders ${label} tab`, false, error.message)
    }
    try {
      const shot = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(uiDir, file), Buffer.from(shot.data, 'base64'))
    } catch { /* screenshots are diagnostics */ }
  }
  check('browser plugin materialization raised no uncaught runtime errors', runtimeErrors.length === 0, runtimeErrors.join(' | ').slice(0, 300))
}

let hostLog = ''
try {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  await waitPort(fixturePort)
  const env = { ...process.env, DSH_HOME: home, COMMANDCODE_API_KEY: 'offline-validation-key' }
  for (const key of ['DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL']) delete env[key]
  const installSpec = packedInstall ? join(root, 'dsh-commandcode-goat.tgz') : `link:${root}`
  console.log(`installing ${packedInstall ? 'packed tarball' : 'linked checkout'} into disposable profile...`)
  runDsh(['plugin', '--profile', 'web', 'add', installSpec], env)
  const profileDir = join(home, 'profiles', 'web')
  const patchPath = join(profileDir, 'cordis.patch.yml')
  const initialPatch = [
    '# Disposable verification profile — loopback fixture only.',
    '- id: commandcode-goat',
    '  name: dsh-commandcode-goat',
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
  const call = async (path, body = {}) => (await (await fetch(`${base}/api/dsh-commandcode-goat${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json())
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

  const status = await call('/describe')
  check('packed plugin version and DSH row load on the isolated host', status.ok === true && status.value.version === pkg.version && status.value.entryId === 'commandcode-goat', status.value?.version)
  check('web search provider registers and writes the public web.searchProvider setting', status.value.search.registered === true && status.value.search.selected === 'commandcode' && readFileSync(patchPath, 'utf8').includes('searchProvider: commandcode'))
  check('unauthenticated bridge call is rejected by the real host WebServer', (await fetch(`${base}/api/dsh-commandcode-goat/describe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 401)
  check('hostile Host header is rejected by the real host trust fence', await rawHttpStatus(hostPort, '/api/dsh-commandcode-goat/describe', { ...headers, host: 'evil.example' }) === 403)

  const synced = await call('/sync', {})
  check('sync writes fixture routes through the real llm-pi-ai settings surface', synced.ok === true && synced.value.routes.length === 1 && synced.value.routes[0].count === 2, JSON.stringify(synced.value?.diagnostics ?? synced))
  const parsedPatch = readFileSync(patchPath, 'utf8')
  check('generated profile carries pi-ai 1.9-safe compat and capacities', parsedPatch.includes('commandcode-goat-autosync:') && parsedPatch.includes('maxTokensField: max_tokens') && parsedPatch.includes('supportsDeveloperRole: false') && parsedPatch.includes('defaultMaxTokens: 32768'))
  const afterSync = await call('/describe')
  check('generated route is live in DSH model registry', afterSync.value.targets.openai.created === true && afterSync.value.targets.openai.models === 2)
  check('fixture received no model generation during sync', (await (await fetch(`http://127.0.0.1:${fixturePort}/counts`)).json()).generations === 0)

  const usage = await call('/usage')
  check('usage and monthly ledger come from the real bridge', usage.ok === true && usage.value.monthly?.known === true && usage.value.monthly.cap === 70 && usage.value.monthly.remaining === 4 && typeof usage.value.fetchedAt === 'string', JSON.stringify(usage.value?.monthly ?? usage))
  const state = await call('/manage', { action: 'state' })
  check('quota alert crossing is recorded once', state.ok === true && state.value.notifications.some((event) => event.type === 'quota' && event.key === 'fiveHour'))
  const exported = await call('/manage', { action: 'export' })
  check('portable export omits fake credential', exported.ok === true && !JSON.stringify(exported).includes('offline-validation-key'))

  // Live disable: edit the watched profile patch; DSH HMR disposes the row and
  // the plugin must remove its generated route while retaining a backup.
  const beforeDisable = readFileSync(patchPath, 'utf8')
  writeFileSync(patchPath, beforeDisable.replace('- id: commandcode-goat\n  name: dsh-commandcode-goat\n', '- id: commandcode-goat\n  name: dsh-commandcode-goat\n  disabled: true\n'))
  await waitFor('generated route removed on disable', () => !readFileSync(patchPath, 'utf8').includes('commandcode-goat-autosync:'), 20_000)
  const backupPath = `${patchPath}.commandcode-goat-backup.json`
  check('disable removes generated routes and writes a backup', existsSync(backupPath) && readFileSync(backupPath, 'utf8').includes('commandcode-goat-autosync'))
  check('disabled plugin unregisters its bridge routes', (await fetch(`${base}/api/dsh-commandcode-goat/describe`, { method: 'POST', headers, body: '{}' })).status === 404)

  // Live re-enable: backup is restored before any sync, and the search
  // selection is reclaimed without a manual action.
  writeFileSync(patchPath, readFileSync(patchPath, 'utf8').replace('  disabled: true\n', ''))
  await waitFor('generated route restored on enable', () => readFileSync(patchPath, 'utf8').includes('commandcode-goat-autosync:'), 20_000)
  const restored = await waitFor('restored bridge to answer describe', async () => {
    const answer = await call('/describe')
    const backup = readFileSync(backupPath, 'utf8').trim()
    return answer.ok === true && backup === '{}' ? answer : null
  })
  check('re-enable restores the route, consumes the backup and re-selects search', restored.ok === true && restored.value.targets.openai.created === true && restored.value.search.selected === 'commandcode' && readFileSync(backupPath, 'utf8').trim() === '{}')

  if (runUi) await cdpCheck(started, scratch)
  if (!keep) rmSync(scratch, { recursive: true, force: true })
  console.log(`\n${checks.length} host smoke checks passed${keep ? `; artifacts kept in ${scratch}` : ''}.`)
} catch (error) {
  console.error(`\nFAILED: ${error instanceof Error ? error.stack : String(error)}`)
  if (hostLog) console.error(`\n--- host output ---\n${hostLog.slice(-4000)}`)
  process.exitCode = 1
} finally {
  for (const socket of cdps) { try { socket.close() } catch { /* ignore */ } }
  for (const child of children.reverse()) killTree(child)
  await sleep(250)
}
