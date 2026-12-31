/**
 * Records the real DSH Web management workspace (not Android / dsh-go) in an
 * isolated disposable DSH_HOME and encodes the CDP screencast to an MP4.
 * Pointer/click/wheel telemetry (~60Hz) is recorded alongside the frames for
 * post-record camera moves (scripts/video-camera.mjs, docs/video-production.md).
 *
 * Every network peer and every piece of account/model/quota data is a local
 * loopback fixture. No real API key, account, or browser profile is used.
 *
 * Run:
 *   node scripts/record-web-video.mjs
 *   node scripts/record-web-video.mjs --theme light
 *   node scripts/record-web-video.mjs --dsf 2 --fps 30 --out assets/workspace-0.17-web-video
 *
 * Requires `dsh` (or DSH_BIN), Chrome (or CHROME_BIN), ffmpeg and ffprobe.
 * Default output (physical frames are CSS viewport × --dsf):
 *   assets/workspace-0.17-web-video/web-host-management-walkthrough.mp4
 *   assets/workspace-0.17-web-video/observations.json
 *   assets/workspace-0.17-web-video/telemetry.json
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { createServer, connect } from 'node:net'
import { dirname, join, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const isWindows = process.platform === 'win32'
const scratch = join(root, 'scratch', 'record-web-video')
const home = join(scratch, 'home')
const chromeProfile = join(scratch, 'chrome-profile')
const framesDir = join(scratch, 'frames')
const tempVideo = join(scratch, 'web-host-management-walkthrough.mp4')
const args = process.argv.slice(2)
const argValue = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const keep = args.includes('--keep')
const theme = argValue('--theme', 'dark')
const outArg = argValue('--out', 'assets/workspace-0.17-web-video')
const outDir = isAbsolute(outArg) ? outArg : resolve(root, outArg)
const videoName = 'web-host-management-walkthrough.mp4'
const finalVideo = join(outDir, videoName)
const finalObservations = join(outDir, 'observations.json')
const sampleFps = Number(argValue('--fps', 30))
const dsf = Number(argValue('--dsf', 2))
const viewport = { width: 1440, height: 900, deviceScaleFactor: dsf, mobile: false }
const frameWidth = Math.round(viewport.width * dsf)
const frameHeight = Math.round(viewport.height * dsf)
const dshBin = process.env.DSH_BIN || (isWindows ? 'dsh.cmd' : 'dsh')
const ffmpegBin = process.env.FFMPEG_BIN || 'ffmpeg'
const ffprobeBin = process.env.FFPROBE_BIN || 'ffprobe'
const fixtureKey = 'offline-capture-fixture-key'
const pluginVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

if (!['dark', 'light'].includes(theme)) throw new Error(`--theme must be dark or light, got ${theme}`)
if (!Number.isInteger(sampleFps) || sampleFps < 5 || sampleFps > 30) throw new Error('--fps must be an integer between 5 and 30')
if (!Number.isFinite(dsf) || dsf < 1 || dsf > 3) throw new Error(`--dsf must be a number between 1 and 3, got ${dsf}`)

const sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
const sha256File = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const commandLabel = ['node scripts/record-web-video.mjs', ...args].join(' ')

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
function waitFor(what, probe, timeoutMs = 20_000, interval = 200) {
  const until = Date.now() + timeoutMs
  let lastError
  return (async () => {
    while (Date.now() < until) {
      try {
        const value = await probe()
        if (value) return value
      } catch (error) { lastError = error }
      await sleep(interval)
    }
    throw new Error(`timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ''}`)
  })()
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
function sanitizedEnv() {
  const env = {}
  const drop = new Set(['COMMANDCODE_API_KEY', 'DSH_HOME', 'DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL', 'DSH_WEB_SEARCH_PROVIDER'])
  for (const [key, value] of Object.entries(process.env)) {
    if (!drop.has(key)) env[key] = value
  }
  return {
    ...env,
    DSH_HOME: home,
    COMMANDCODE_API_KEY: fixtureKey,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  }
}
function killTree(child) {
  if (!child || child.exitCode !== null) return
  if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else child.kill('SIGTERM')
}
function processAlive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch { return false }
}
function captureCommand(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { cwd: root, encoding: 'utf8', timeout: 30_000, windowsHide: true, ...options })
  return result
}
function probeVideo(path) {
  const result = spawnSync(ffprobeBin, [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=index,codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,avg_frame_rate,duration,bit_rate,nb_frames,nb_read_frames:format=format_name,format_long_name,duration,size,bit_rate',
    '-of', 'json', path,
  ], { cwd: root, encoding: 'utf8', timeout: 120_000, windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`ffprobe failed (${result.status}): ${result.stderr || result.stdout}`)
  return JSON.parse(result.stdout)
}

let fixture = null
let host = null
let chrome = null
let socket = null
let sampleTimer = null
let telemetryTimer = null
let pointerSampler = null
let runtimeExceptions = []
let consoleErrors = []
let cleanupResult = null
let success = false

const rec = {
  latestFrame: null,
  framesWritten: 0,
  screencastFramesReceived: 0,
  startedAt: 0,
  endedAt: 0,
  samplingStartedPerf: 0,
  sampleFps,
  events: [],
  telemetrySamples: 0,
}

function recordEvent(type, x, y, extra = {}) {
  if (!rec.samplingStartedPerf) return
  rec.events.push({
    t: Number(((performance.now() - rec.samplingStartedPerf) / 1000).toFixed(3)),
    type,
    x: Number((x * dsf).toFixed(2)),
    y: Number((y * dsf).toFixed(2)),
    nx: Number((x / viewport.width).toFixed(5)),
    ny: Number((y / viewport.height).toFixed(5)),
    ...extra,
  })
}

function startSampling() {
  if (rec.latestFrame === null) throw new Error('cannot start sampling without a screencast frame')
  mkdirSync(framesDir, { recursive: true })
  rec.startedAt = Date.now()
  rec.samplingStartedPerf = performance.now()
  if (pointerSampler) {
    telemetryTimer = setInterval(() => {
      pointerSampler()
      rec.telemetrySamples += 1
    }, 1000 / 60)
  }
  let next = performance.now()
  const frameInterval = 1000 / sampleFps
  sampleTimer = setInterval(() => {
    if (!rec.latestFrame) return
    const now = performance.now()
    while (next <= now) {
      rec.framesWritten += 1
      const name = `frame-${String(rec.framesWritten).padStart(5, '0')}.jpg`
      writeFileSync(join(framesDir, name), rec.latestFrame)
      next += frameInterval
    }
  }, 8)
}
function stopSampling() {
  if (sampleTimer) { clearInterval(sampleTimer); sampleTimer = null }
  if (telemetryTimer) { clearInterval(telemetryTimer); telemetryTimer = null }
  rec.endedAt = Date.now()
}

async function cleanupResources() {
  stopSampling()
  const result = {
    fixture: fixture ? { pid: fixture.pid, stopped: false, exitCode: fixture.exitCode } : null,
    host: host ? { pid: host.pid, stopped: false, exitCode: host.exitCode } : null,
    chrome: chrome ? { pid: chrome.pid, stopped: false, exitCode: chrome.exitCode } : null,
    temporaryDirectoryRemoved: false,
    keptScratch: keep,
  }
  if (socket) { try { socket.close() } catch { /* ignore */ } }
  for (const child of [host, chrome, fixture]) {
    try { killTree(child) } catch { /* ignore */ }
  }
  await sleep(700)
  if (fixture) result.fixture.stopped = !processAlive(fixture.pid)
  if (host) result.host.stopped = !processAlive(host.pid)
  if (chrome) result.chrome.stopped = !processAlive(chrome.pid)
  if (!keep) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        rmSync(scratch, { recursive: true, force: true })
        if (!existsSync(scratch)) { result.temporaryDirectoryRemoved = true; break }
      } catch { /* Windows can hold the Chrome profile briefly */ }
      await sleep(300 * (attempt + 1))
    }
  }
  return result
}

async function main() {
  if (!Number.isFinite(sampleFps)) throw new Error('invalid sample fps')
  if (!chromePath()) throw new Error('Chrome/Edge not found; set CHROME_BIN')
  for (const [label, bin, probeArgs] of [['ffmpeg', ffmpegBin, ['-version']], ['ffprobe', ffprobeBin, ['-version']]]) {
    const check = spawnSync(bin, probeArgs, { encoding: 'utf8', timeout: 20_000, windowsHide: true })
    if (check.error || check.status !== 0) throw new Error(`${label} is not runnable: ${check.error?.message ?? check.stderr}`)
  }

  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  mkdirSync(chromeProfile, { recursive: true })
  mkdirSync(outDir, { recursive: true })

  const fixturePort = await freePort()
  const hostPort = await freePort()
  const debugPort = await freePort()
  fixture = spawn(process.execPath, [join(root, 'scripts', 'fixture-server.mjs'), String(fixturePort), '2'], {
    cwd: root, stdio: 'ignore', windowsHide: true,
  })
  await waitPort(fixturePort)

  const env = sanitizedEnv()
  console.log('creating disposable DSH profile and linking the current checkout...')
  const add = spawnSync(dshBin, ['plugin', '--profile', 'web', 'add', `link:${root}`], {
    cwd: root, env, encoding: 'utf8', timeout: 120_000, shell: isWindows, windowsHide: true,
  })
  if (add.error) throw add.error
  if (add.status !== 0) throw new Error(`dsh plugin add failed (${add.status}):\n${add.stdout}\n${add.stderr}`)
  const profileDir = join(home, 'profiles', 'web')
  const patchPath = join(profileDir, 'cordis.patch.yml')
  writeFileSync(patchPath, [
    '# Disposable recording profile — loopback fixture only.',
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
  ].join('\n'))

  let hostLog = ''
  host = spawn(dshBin, ['web', '--no-open', '--port', String(hostPort)], {
    cwd: root, env, shell: isWindows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  host.stderr.on('data', (chunk) => { hostLog += chunk.toString() })
  const started = await new Promise((resolveStart, rejectStart) => {
    const timer = setTimeout(() => rejectStart(new Error(`dsh web did not print its URL\n${hostLog.slice(-3000)}`)), 30_000)
    let buffered = ''
    host.stdout.on('data', (chunk) => {
      buffered += chunk.toString()
      hostLog += chunk.toString()
      const match = buffered.match(/dsh web: (http:\/\/\S+)/)
      if (match) { clearTimeout(timer); resolveStart(match[1].trim()) }
    })
    host.once('exit', (code) => { clearTimeout(timer); rejectStart(new Error(`dsh web exited early (${code})\n${hostLog.slice(-3000)}`)) })
  })
  const base = new URL(started).origin
  const tokenResponse = await fetch(started, { redirect: 'manual' })
  if (tokenResponse.status !== 303 || !tokenResponse.headers.get('set-cookie')) {
    throw new Error(`host did not issue a browser session cookie (status ${tokenResponse.status})`)
  }
  const cookie = tokenResponse.headers.get('set-cookie').split(';')[0]
  const headers = { 'content-type': 'application/json', origin: base, cookie }
  const callBridge = async (path, body = {}) => {
    const response = await fetch(`${base}/api/dsh-commandcode${path}`, {
      method: 'POST', headers, body: JSON.stringify(body),
    })
    const text = await response.text()
    let parsed
    try { parsed = JSON.parse(text) } catch { throw new Error(`bridge ${path} returned non-JSON (${response.status}): ${text.slice(0, 200)}`) }
    if (!response.ok) throw new Error(`bridge ${path} failed (${response.status}): ${text.slice(0, 300)}`)
    return parsed
  }
  const described = await callBridge('/describe')
  if (!described.ok) throw new Error(`bridge describe was not ok: ${JSON.stringify(described).slice(0, 300)}`)
  const synced = await callBridge('/sync', {})
  if (!synced.ok) throw new Error(`bridge sync was not ok: ${JSON.stringify(synced).slice(0, 300)}`)
  console.log('isolated host ready; fixture routes synced; starting headless Chrome...')

  chrome = spawn(chromePath(), [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${chromeProfile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-proxy-server',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--metrics-recording-only', '--mute-audio', '--hide-crash-restore-bubble',
    `--window-size=${frameWidth},${frameHeight}`, `--force-device-scale-factor=${dsf}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true })
  let page
  await waitFor('headless Chrome DevTools endpoint', async () => {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
    page = list.find((entry) => entry.type === 'page')
    return page || null
  }, 20_000, 200)
  const browserVersion = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json()
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolveOpen, rejectOpen) => { socket.onopen = resolveOpen; socket.onerror = rejectOpen })
  let nextId = 0
  const pending = new Map()
  const eventHandlers = new Map()
  const on = (method, handler) => {
    if (!eventHandlers.has(method)) eventHandlers.set(method, new Set())
    eventHandlers.get(method).add(handler)
  }
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id !== undefined) {
      const waiter = pending.get(message.id)
      pending.delete(message.id)
      if (waiter) message.error ? waiter.reject(new Error(JSON.stringify(message.error))) : waiter.resolve(message.result)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const detail = message.params.exceptionDetails
      runtimeExceptions.push((detail.exception?.description ?? detail.text ?? 'unknown runtime exception').slice(0, 500))
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      const text = (message.params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' ').slice(0, 500)
      consoleErrors.push(text)
    }
    const handlers = eventHandlers.get(message.method)
    if (handlers) for (const handler of handlers) { try { handler(message.params) } catch { /* ignore */ } }
  }
  socket.onclose = () => {
    for (const waiter of pending.values()) waiter.reject(new Error('CDP socket closed'))
    pending.clear()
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
  await send('Emulation.setDeviceMetricsOverride', viewport)
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  await send('Page.navigate', { url: started })
  try {
    await waitFor('plugin client style/module materialization', () => evaluate(
      `!!document.querySelector('style[data-path="client.css"]') && !!document.querySelector('[data-slot="settings.launcher"]')`,
    ), 30_000, 300)
  } catch (error) {
    const diagnostics = await evaluate(`(() => ({
      href: location.origin + location.pathname,
      title: document.title,
      readyState: document.readyState,
      bodyText: (document.body?.innerText || '').slice(0, 1200),
      bodyHtml: (document.body?.innerHTML || '').slice(0, 1200),
      styleCount: document.querySelectorAll('style').length,
      stylePaths: [...document.querySelectorAll('style[data-path]')].map((node) => node.getAttribute('data-path')).slice(0, 20),
      pluginStyles: [...document.querySelectorAll('style')].filter((node) => (node.textContent || '').includes('ccg-workspace')).map((node) => ({
        path: node.getAttribute('data-path'), id: node.id, length: node.textContent.length,
      })).slice(0, 5),
      scriptCount: document.querySelectorAll('script').length,
      launcherCount: document.querySelectorAll('[data-slot="settings.launcher"]').length,
      launcherHtml: (document.querySelector('[data-slot="settings.launcher"]')?.outerHTML || '').slice(0, 500),
      ccgRoots: document.querySelectorAll('.ccg-root, .ccg-workspace, [data-slot="settings.launcher"] .ccg-launcher').length,
      buttonLabels: [...document.querySelectorAll('button')].map((button) => (button.innerText || button.getAttribute('aria-label') || '').trim().slice(0, 40)).filter(Boolean).slice(0, 40),
    }))()`).catch((probeError) => ({ evalError: probeError.message }))
    console.error('page diagnostics at materialization timeout:', JSON.stringify(diagnostics, null, 2))
    console.error('runtime exceptions:', JSON.stringify(runtimeExceptions.slice(0, 10)))
    console.error('console errors:', JSON.stringify(consoleErrors.slice(0, 10)))
    console.error('host log tail:', hostLog.slice(-1500))
    throw error
  }
  await sleep(350)

  let pointer = { x: Math.round(viewport.width / 2), y: Math.round(viewport.height / 2) }
  pointerSampler = () => recordEvent('move', pointer.x, pointer.y)
  const moveMouseTo = async (x, y, steps = 9) => {
    const from = { ...pointer }
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      const px = from.x + (x - from.x) * eased
      const py = from.y + (y - from.y) * eased
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py })
      recordEvent('move', px, py)
      await sleep(18)
    }
    pointer = { x, y }
  }
  const clickExpression = async (expression) => {
    const box = await evaluate(`(() => {
      const el = ${expression}
      if (!el || !(el instanceof Element)) return null
      el.scrollIntoView({ block: 'center', inline: 'center' })
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) return null
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })()`)
    if (!box) return null
    await sleep(60)
    await moveMouseTo(box.x, box.y)
    await sleep(80)
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 })
    recordEvent('click', box.x, box.y, { button: 'left' })
    await sleep(240)
    return box
  }
  const wheel = async (deltaY, steps = 8) => {
    const each = deltaY / steps
    for (let i = 0; i < steps; i += 1) {
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pointer.x, y: pointer.y, deltaX: 0, deltaY: each })
      recordEvent('wheel', pointer.x, pointer.y, { deltaY: Number(each.toFixed(2)) })
      await sleep(45)
    }
  }
  const workspaceSelector = '.ccg-workspace[data-ccg-console]'
  const waitForContent = async (label, pattern, timeoutMs = 8_000) => {
    const text = await waitFor(label, async () => {
      const current = await evaluate(`document.querySelector(${JSON.stringify(workspaceSelector)})?.querySelector('.ccg-pageContent')?.innerText || ''`)
      return pattern.test(current) ? current : null
    }, timeoutMs, 150)
    return text
  }
  const activateTab = async (pageName) => {
    const clicked = await clickExpression(`document.querySelector('[data-ccg-page="${pageName}"]')`)
    if (!clicked) throw new Error(`workspace tab ${pageName} not found`)
    await waitFor(`active workspace view ${pageName}`, () => evaluate(
      `document.querySelector(${JSON.stringify(workspaceSelector)})?.getAttribute('data-ccg-active-view') === ${JSON.stringify(pageName)}`,
    ), 6_000, 120)
    return clicked
  }
  const readWorkspaceText = () => evaluate(`document.querySelector(${JSON.stringify(workspaceSelector)})?.querySelector('.ccg-pageContent')?.innerText || ''`)
  const scrollState = () => evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(workspaceSelector)})
    if (!node) return null
    const style = getComputedStyle(node)
    return { overflowY: style.overflowY, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop }
  })()`)
  const readDashboard = () => evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(workspaceSelector)})
    const dashboard = node?.querySelector('[data-ccg-dashboard="ready"]')
    if (!node || !dashboard) return null
    const style = dashboard.getAttribute('data-ccg-dashboard-style')
    const variant = style ? dashboard.querySelector('[data-ccg-dashboard-style="' + style + '"]') : null
    return {
      activeView: node.getAttribute('data-ccg-active-view'),
      style,
      variantPresent: !!variant,
      variantClasses: variant?.className || '',
      progressbars: variant ? variant.querySelectorAll('[role="progressbar"]').length : 0,
      knownProgressbars: variant ? [...variant.querySelectorAll('[role="progressbar"]')].filter((bar) => bar.getAttribute('aria-valuenow') !== null && bar.getAttribute('aria-valuenow') !== '').length : 0,
    }
  })()`)
  const readAppearance = () => evaluate(`(() => {
    const group = document.querySelector('.ccg-appearance [role="radiogroup"]')
    if (!group) return null
    const options = [...group.querySelectorAll('[data-ccg-style-option]')].map((button) => ({
      id: button.getAttribute('data-ccg-style-option'),
      checked: button.getAttribute('aria-checked'),
      busy: button.getAttribute('aria-busy'),
      text: (button.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 60),
    }))
    return { count: options.length, options, hint: group.closest('.ccg-appearance')?.querySelector('.ccg-appearanceNote')?.innerText?.trim().slice(0, 120) || '' }
  })()`)
  const markersPresent = (text, markers) => markers.filter((marker) => typeof marker === 'string' ? text.includes(marker) : marker.test(text))
    .map((marker) => typeof marker === 'string' ? marker : marker.source.replace(/\\s\+/g, ' '))

  // Dismiss DSH's own first-run preview notice if present, then open the
  // public sidebar entry for Command Code. The plugin quick-start is skipped
  // before recording so the video focuses on the five management views.
  let previewDismissed = false
  try {
    const previewButton = await waitFor('first-run preview notice', () => clickExpression(
      `[...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === '继续')`,
    ), 12_000, 250)
    previewDismissed = !!previewButton
    await waitFor('first-run preview notice dismissed', () => evaluate(
      `![...document.querySelectorAll('button')].some(b => (b.innerText || '').trim() === '继续')`,
    ), 5_000, 150).catch(() => {})
  } catch { /* no preview notice on this build */ }
  await sleep(350)
  const sidebarButton = await waitFor('Command Code sidebar entry', () => evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === 'Command Code' && !b.closest('[role="dialog"]'))
    return button ? true : null
  })()`), 20_000, 250)
  if (!sidebarButton) throw new Error('Command Code sidebar entry not found')
  const sidebarClicked = await clickExpression(`[...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === 'Command Code' && !b.closest('[role="dialog"]'))`)
  if (!sidebarClicked) throw new Error('could not click Command Code sidebar entry')
  await waitFor('plugin workspace mounted', () => evaluate(`!!document.querySelector('[data-ccg-workspace-root], ${workspaceSelector}')`), 12_000, 200)

  // 0.17 renders the quick-start checklist inline on Overview. It is recorded
  // before being collapsed, so nothing is skipped before recording starts.
  const onboardingSeen = await evaluate(`!!document.querySelector('[data-ccg-onboarding]')`)
  const onboardingSkipped = false
  await waitFor('settled overview dashboard', () => evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(workspaceSelector)})
    return node?.getAttribute('data-ccg-active-view') === 'overview'
      && !!node.querySelector('[data-ccg-dashboard="ready"]')
  })()`), 15_000, 200)
  await sleep(700)
  const themeProbe = await evaluate(`({ dark: document.body.hasAttribute('data-ds-dark-theme'), width: window.innerWidth, height: window.innerHeight })`)
  if (themeProbe.width !== viewport.width || themeProbe.height !== viewport.height) {
    throw new Error(`unexpected viewport ${themeProbe.width}x${themeProbe.height}`)
  }

  // Screencast honors the physical surface only when Chrome itself starts at
  // --force-device-scale-factor=<dsf> and --window-size=<frameWidth>,<frameHeight>.
  // With that flag combination the stream is HiDPI (2880x1800 at dsf=2).
  on('Page.screencastFrame', (params) => {
    rec.latestFrame = Buffer.from(params.data, 'base64')
    rec.screencastFramesReceived += 1
    send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
  })
  await send('Page.startScreencast', {
    format: 'jpeg', quality: 92, maxWidth: frameWidth, maxHeight: frameHeight, everyNthFrame: 1,
  })
  await waitFor('first screencast frame', () => rec.latestFrame !== null, 8_000, 50)
  startSampling()
  await sleep(180)

  const views = []
  const markView = (view, evidence, extra = {}) => {
    views.push({
      view,
      approxStartSeconds: Number((rec.framesWritten / sampleFps).toFixed(1)),
      atMs: rec.samplingStartedPerf ? Math.round(performance.now() - rec.samplingStartedPerf) : null,
      ...extra,
      evidence,
    })
  }
  const interactions = {
    sidebarEntryClicked: true,
    previewDismissed,
    onboarding: { present: onboardingSeen, skippedBeforeRecording: onboardingSkipped },
    tabClicks: [],
    dashboardStylesObserved: [],
    settingsScroll: null,
    screenshotsTaken: 0,
    apiKey: 'Synthetic environment fallback only; no key entered, revealed, or saved through the UI.',
  }

  let firstDashboard = await readDashboard()
  // 0.17 renders the quick-start checklist inline at the top of Overview.
  // Record it first, then collapse it with 稍后继续 before touring the tabs.
  let setupGuide = null
  if (await evaluate(`!!document.querySelector('[data-ccg-onboarding]')`)) {
    const setupState = await evaluate(`(() => {
      const node = document.querySelector('[data-ccg-onboarding]')
      return {
        state: node?.getAttribute('data-ccg-setup') || null,
        steps: [...document.querySelectorAll('[data-ccg-setup-step]')].map((step) => ({
          id: step.getAttribute('data-ccg-setup-step'),
          className: step.className,
          text: (step.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
        })),
      }
    })()`)
    const setupText = (await readWorkspaceText()).replace(/\s+/g, ' ')
    markView('setup', markersPresent(setupText, ['开始使用', '连接账户', '发布', '模型']), { setup: setupState })
    await sleep(1000)
    await moveMouseTo(860, 400, 12)
    await sleep(1100)
    await moveMouseTo(980, 540, 10)
    await sleep(700)
    const laterButton = await clickExpression(`[...document.querySelectorAll('.ccg-setupFoot button')].find(b => (b.innerText || '').trim() === '稍后继续')`)
    let collapsed = false
    if (laterButton) {
      collapsed = await waitFor('inline quick-start guide collapsed', () => evaluate(`!document.querySelector('[data-ccg-onboarding]')`), 6_000, 120)
        .then(() => true).catch(() => false)
    }
    setupGuide = { state: setupState, dismissedBy: laterButton ? '稍后继续' : null, collapsed }
    await evaluate(`(() => { const n = document.querySelector(${JSON.stringify(workspaceSelector)}); if (n) n.scrollTop = 0; return true })()`)
    await sleep(400)
  }
  interactions.setupGuide = setupGuide

  if (!firstDashboard || firstDashboard.style !== 'terminal' || !firstDashboard.variantPresent) {
    throw new Error(`unexpected initial dashboard: ${JSON.stringify(firstDashboard)}`)
  }
  let overviewText = await waitForContent('overview content', /额度概览[\s\S]*5 小时窗口[\s\S]*月度额度/, 8_000)
  markView('overview', markersPresent(overviewText, ['额度概览', '5 小时窗口', 'Fixture', '月度额度']), {
    dashboard: firstDashboard,
  })
  interactions.dashboardStylesObserved.push(firstDashboard.style)
  await moveMouseTo(860, 470)
  await sleep(700)
  const overviewScroll = await scrollState()
  if (overviewScroll && overviewScroll.scrollHeight > overviewScroll.clientHeight + 20) {
    await moveMouseTo(880, 560)
    await wheel(300, 7)
    await sleep(650)
    await wheel(-300, 7)
    await sleep(450)
    await evaluate(`(() => { const n = document.querySelector(${JSON.stringify(workspaceSelector)}); if (n) n.scrollTop = 0; return true })()`)
    await sleep(200)
  } else {
    await sleep(900)
  }

  await activateTab('models')
  interactions.tabClicks.push('models')
  const modelsText = await waitForContent('models content', /模型管理[\s\S]*Fixture Reasoner[\s\S]*Fixture Vision/, 8_000)
  markView('models', markersPresent(modelsText, ['模型管理', 'Fixture Reasoner', 'Fixture Vision']))
  await sleep(1700)
  await moveMouseTo(930, 480)
  await sleep(650)

  await activateTab('account')
  interactions.tabClicks.push('account')
  const accountText = await waitForContent('account content', /账户用量[\s\S]*Fixture[\s\S]*5 小时窗口[\s\S]*月度额度/, 8_000)
  markView('account', markersPresent(accountText, ['账户用量', 'Fixture', '5 小时窗口', '月度额度', '本期请求']))
  await sleep(2000)
  await moveMouseTo(920, 500)
  await sleep(500)

  interactions.accountScroll = null
  const accountBefore = await scrollState()
  if (accountBefore && accountBefore.scrollHeight > accountBefore.clientHeight + 20) {
    await moveMouseTo(900, 520)
    await sleep(250)
    await wheel(400, 8)
    await sleep(900)
    const accountAfter = await scrollState()
    markView('account', markersPresent((await readWorkspaceText()).replace(/\s+/g, ' '), ['通知', '提醒', '历史']), {
      section: 'notifications', scrollTop: accountAfter?.scrollTop ?? null,
    })
    await sleep(900)
    await wheel(-400, 8)
    await sleep(500)
    await evaluate(`(() => { const n = document.querySelector(${JSON.stringify(workspaceSelector)}); if (n) n.scrollTop = 0; return true })()`)
    await sleep(150)
    interactions.accountScroll = { before: accountBefore.scrollTop, after: accountAfter?.scrollTop ?? null }
  }

  // 0.17 multi-account entry in the console header: open, dwell, close.
  let accountSelector = null
  try {
    const entry = await clickExpression(`document.querySelector('[data-ccg-account-entry]')`)
    if (entry) {
      const opened = await waitFor('multi-account selector open', () => evaluate(`(() => {
        const details = document.querySelector('details[data-ccg-account-selector]')
        return details ? details.open === true : false
      })()`), 4_000, 120).then(() => true).catch(() => false)
      if (opened) {
        const accountMenuText = (await evaluate(`document.querySelector('.ccg-accountSwitchMenu')?.innerText || ''`)).replace(/\s+/g, ' ').slice(0, 500)
        markView('accounts', markersPresent(accountMenuText, ['GOAT', 'Pro', 'Max', 'Go', '账号', '账户', '多账户', '添加', '管理', '额度']), { menuText: accountMenuText })
        await sleep(1200)
        await moveMouseTo(1120, 360, 10)
        await sleep(1000)
        await clickExpression(`document.querySelector('[data-ccg-account-entry]')`)
        await waitFor('multi-account selector closed', () => evaluate(`(() => {
          const details = document.querySelector('details[data-ccg-account-selector]')
          return details ? details.open === false : true
        })()`), 4_000, 120).catch(() => {})
        accountSelector = { opened, menuText: accountMenuText }
      } else {
        accountSelector = { opened: false }
      }
    }
  } catch (error) { accountSelector = { error: String(error).slice(0, 200) } }
  interactions.accountSelector = accountSelector
  await sleep(300)

  await activateTab('settings')
  interactions.tabClicks.push('settings')
  const settingsText = await waitForContent('settings content', /API 密钥[\s\S]*(更换密钥|辅助模型|插件更新)/, 8_000)
  markView('settings', markersPresent(settingsText, ['API 密钥', '辅助模型', '插件更新', 'ZDR', '联网搜索', '访问与隐私']))
  await sleep(800)
  await moveMouseTo(900, 520)
  await sleep(300)
  const beforeScroll = await scrollState()
  if (!beforeScroll) throw new Error('workspace scroll container not found on settings')
  if (beforeScroll.scrollHeight > beforeScroll.clientHeight + 20) {
    await wheel(480, 10)
    await sleep(900)
    const afterScroll = await scrollState()
    if (!afterScroll || afterScroll.scrollTop <= beforeScroll.scrollTop) {
      throw new Error(`settings mouse wheel did not scroll: before=${beforeScroll.scrollTop} after=${afterScroll?.scrollTop}`)
    }
    await wheel(-480, 10)
    await sleep(650)
    let returnedScroll = await scrollState()
    if (returnedScroll && returnedScroll.scrollTop !== 0) {
      await evaluate(`(() => { const n = document.querySelector(${JSON.stringify(workspaceSelector)}); if (n) n.scrollTop = 0; return true })()`)
      await sleep(200)
      returnedScroll = await scrollState()
    }
    interactions.settingsScroll = {
      method: 'CDP Input.dispatchMouseEvent mouseWheel',
      before: beforeScroll.scrollTop,
      after: afterScroll.scrollTop,
      returned: returnedScroll?.scrollTop ?? null,
      clientHeight: beforeScroll.clientHeight,
      scrollHeight: beforeScroll.scrollHeight,
      overflowY: beforeScroll.overflowY,
    }
  } else {
    interactions.settingsScroll = { method: 'not needed at this viewport', scrollable: false, clientHeight: beforeScroll.clientHeight, scrollHeight: beforeScroll.scrollHeight }
  }
  await sleep(250)

  await activateTab('appearance')
  interactions.tabClicks.push('appearance')
  const initialAppearance = await waitFor('appearance preset chooser', async () => {
    const value = await readAppearance()
    return value && value.count === 3 ? value : null
  }, 8_000, 150)
  if (!/分段看板/.test(initialAppearance.options[1]?.text || '') || !/周期仪表/.test(initialAppearance.options[2]?.text || '')) {
    throw new Error(`appearance options did not match: ${JSON.stringify(initialAppearance)}`)
  }
  markView('appearance', {
    options: initialAppearance.options.map((option) => option.id),
    activeOption: initialAppearance.options.find((option) => option.checked === 'true')?.id || null,
    labels: initialAppearance.options.map((option) => option.text),
  })
  await sleep(1400)
  await moveMouseTo(920, 490)
  await sleep(500)

  const chooseStyle = async (style) => {
    const clicked = await clickExpression(`document.querySelector('[data-ccg-style-option="${style}"]')`)
    if (!clicked) throw new Error(`dashboard style option ${style} not found`)
    await waitFor(`dashboard style option ${style} selected`, () => evaluate(`(() => {
      const button = document.querySelector('[data-ccg-style-option="${style}"]')
      return button?.getAttribute('aria-checked') === 'true' && button?.getAttribute('aria-busy') !== 'true' && button.disabled !== true
    })()`), 8_000, 150)
    await waitFor(`dashboard style ${style} persisted to plugin config`, () => {
      try { return new RegExp(`dashboardStyle:\\s*${style}(?:\\s|$)`).test(readFileSync(patchPath, 'utf8')) }
      catch { return null }
    }, 8_000, 150)
    return clicked
  }
  const openOverviewStyle = async (style) => {
    await activateTab('overview')
    const dashboard = await waitFor(`overview dashboard ${style}`, async () => {
      const value = await readDashboard()
      return value && value.activeView === 'overview' && value.style === style && value.variantPresent ? value : null
    }, 8_000, 150).catch(async (error) => {
      const latest = await readDashboard()
      throw new Error(`${error.message}; latest=${JSON.stringify(latest)}`)
    })
    const text = await waitForContent(`overview ${style} content`, /额度概览[\s\S]*Fixture[\s\S]*5 小时窗口[\s\S]*月度额度/, 8_000).catch(async (error) => {
      const latest = (await readWorkspaceText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600)
      throw new Error(`${error.message}; text=${latest}`)
    })
    return { dashboard, text }
  }
  const returnToAppearance = async () => {
    await activateTab('appearance')
    await waitFor('appearance chooser after return', async () => {
      const value = await readAppearance()
      return value && value.count === 3 ? value : null
    }, 6_000, 150)
  }

  for (const style of ['segmented', 'gauge', 'terminal']) {
    await chooseStyle(style)
    await sleep(520)
    const { dashboard, text } = await openOverviewStyle(style)
    markView('overview', markersPresent(text, ['额度概览', '5 小时窗口', 'Fixture', '月度额度']), {
      dashboard,
      selectedFromAppearance: style,
    })
    interactions.dashboardStylesObserved.push(style)
    await sleep(style === 'terminal' ? 1500 : 1800)
    await moveMouseTo(950, 500)
    await sleep(550)
    if (style !== 'terminal') {
      await returnToAppearance()
      await sleep(500)
      await moveMouseTo(920, 490)
      await sleep(250)
    }
  }
  const finalDashboard = await readDashboard()
  if (!finalDashboard || finalDashboard.style !== 'terminal' || !finalDashboard.variantPresent) {
    throw new Error(`final dashboard did not return to terminal: ${JSON.stringify(finalDashboard)}`)
  }
  await sleep(600)

  stopSampling()
  await send('Page.stopScreencast').catch(() => {})
  if (rec.framesWritten < sampleFps * 10) throw new Error(`recorded too few frames: ${rec.framesWritten}`)
  const realElapsedSeconds = Number(((rec.endedAt - rec.startedAt) / 1000).toFixed(2))
  console.log(`recording finished: ${rec.framesWritten} sampled frames at ${sampleFps} fps; real elapsed ${realElapsedSeconds}s`)

  const telemetryCounts = rec.events.reduce((counts, event) => {
    counts[event.type] = (counts[event.type] ?? 0) + 1
    return counts
  }, {})
  const telemetryPath = join(outDir, 'telemetry.json')
  writeFileSync(telemetryPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    viewport: { cssWidth: viewport.width, cssHeight: viewport.height, deviceScaleFactor: dsf, width: frameWidth, height: frameHeight },
    sampleFps,
    pointerHz: 60,
    durationSeconds: realElapsedSeconds,
    coordinateSpace: 'x/y are physical pixels in the recorded frame; nx/ny are normalized to the CSS viewport',
    eventCounts: telemetryCounts,
    events: rec.events,
  }, null, 2) + '\n')
  console.log(`telemetry: ${telemetryPath} (${rec.events.length} events: ${JSON.stringify(telemetryCounts)})`)

  const ffmpeg = spawnSync(ffmpegBin, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-framerate', String(sampleFps), '-start_number', '1',
    '-i', join(framesDir, 'frame-%05d.jpg'),
    '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
    '-pix_fmt', 'yuv420p', '-vf', 'format=yuv420p', '-r', String(sampleFps),
    '-movflags', '+faststart',
    '-metadata', `title=Command Code for DSH ${pluginVersion} — Web host management walkthrough`,
    '-metadata', 'comment=Isolated DSH_HOME; loopback fixture only; synthetic data; silent CDP screencast with pointer telemetry',
    tempVideo,
  ], { cwd: root, encoding: 'utf8', timeout: 600_000, windowsHide: true })
  if (ffmpeg.error) throw ffmpeg.error
  if (ffmpeg.status !== 0) throw new Error(`ffmpeg encode failed (${ffmpeg.status}): ${ffmpeg.stderr || ffmpeg.stdout}`)
  if (!existsSync(tempVideo) || statSync(tempVideo).size === 0) throw new Error('ffmpeg did not produce a usable video file')

  const probe = probeVideo(tempVideo)
  const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
  const audioStreams = probe.streams.filter((stream) => stream.codec_type === 'audio')
  if (!videoStream) throw new Error('ffprobe found no video stream')
  const frameCount = Number(videoStream.nb_read_frames ?? videoStream.nb_frames)
  const durationSeconds = Number(probe.format.duration)
  if (videoStream.codec_name !== 'h264') throw new Error(`unexpected codec ${videoStream.codec_name}`)
  if (Number(videoStream.width) !== frameWidth || Number(videoStream.height) !== frameHeight) {
    throw new Error(`unexpected encoded dimensions ${videoStream.width}x${videoStream.height}`)
  }
  if (!(durationSeconds > 10) || !(frameCount > 0)) throw new Error(`implausible video: duration=${durationSeconds}, frames=${frameCount}`)
  if (Math.abs(frameCount - rec.framesWritten) > 2) throw new Error(`encoded frame count ${frameCount} does not match sampled frames ${rec.framesWritten}`)

  const videoBytes = statSync(tempVideo).size
  const videoSha256 = sha256File(tempVideo)
  const ffmpegVersion = (spawnSync(ffmpegBin, ['-version'], { encoding: 'utf8', windowsHide: true }).stdout || '').split(/\r?\n/)[0] || 'ffmpeg'
  const dshVersion = (captureCommand(dshBin, ['--version'], { shell: isWindows }).stdout || '').trim().split(/\r?\n/)[0] || 'unknown'
  const gitHeadResult = captureCommand('git', ['rev-parse', '--short', 'HEAD'])
  const gitHead = gitHeadResult.status === 0 ? gitHeadResult.stdout.trim() : null

  // Keep the final directory limited to the finished MP4 and the lightweight JSON.
  copyFileSync(tempVideo, finalVideo)
  const archivedVideoBytes = statSync(finalVideo).size
  const archivedVideoSha256 = sha256File(finalVideo)
  if (archivedVideoBytes !== videoBytes || archivedVideoSha256 !== videoSha256) throw new Error('archived video copy did not match the encoded file')

  // Avoid holding observations longer than needed; write them after cleanup so
  // the cleanup facts in JSON are measured, not assumed.
  const observations = {
    capturedAt: new Date().toISOString(),
    scope: 'Real DSH Web host (not Android/dsh-go and not DSH Desktop) in a disposable DSH_HOME; loopback fixture only; no real API key, account, or browser profile.',
    command: commandLabel,
    environment: {
      os: `${process.platform} ${process.release?.name ?? ''} ${process.arch}`.trim(),
      node: process.version,
      dsh: dshVersion,
      plugin: `@plocr/dsh-commandcode@${pluginVersion} (linked checkout)`,
      gitHead,
      browser: browserVersion.Browser ?? null,
      ffmpeg: ffmpegVersion,
      viewport: `${viewport.width}x${viewport.height}`,
      deviceScaleFactor: dsf,
      frame: `${frameWidth}x${frameHeight}`,
      themeRequested: theme,
      hostDarkTheme: themeProbe.dark,
      network: '127.0.0.1 loopback only',
    },
    fixture: {
      server: 'scripts/fixture-server.mjs',
      models: ['Fixture Reasoner', 'Fixture Vision'],
      account: 'offline-fixture / Fixture',
      quota: 'synthetic fixture: 5h 90/100, monthly 66/70 (4 remaining)',
      credential: 'COMMANDCODE_API_KEY=synthetic offline fixture string only; never displayed or persisted by the UI in this run',
    },
    recording: {
      method: `CDP Page.startScreencast from a force-device-scale-factor=${dsf} window (JPEG quality 92, ${frameWidth}x${frameHeight} HiDPI) sampled at constant fps; ffmpeg libx264 MP4; ~60Hz pointer/click/wheel telemetry`,
      sampleFps,
      screencastFramesReceived: rec.screencastFramesReceived,
      sampledFrames: rec.framesWritten,
      realElapsedSeconds,
      telemetry: {
        file: 'telemetry.json',
        events: rec.events.length,
        eventCounts: telemetryCounts,
        pointerTimerSamples: rec.telemetrySamples,
      },
      interactions,
      views,
    },
    video: {
      file: videoName,
      bytes: archivedVideoBytes,
      sha256: archivedVideoSha256,
      container: probe.format.format_name,
      containerLongName: probe.format.format_long_name,
      durationSeconds,
      width: Number(videoStream.width),
      height: Number(videoStream.height),
      codec: videoStream.codec_name,
      profile: videoStream.profile ?? null,
      pixelFormat: videoStream.pix_fmt ?? null,
      rFrameRate: videoStream.r_frame_rate,
      avgFrameRate: videoStream.avg_frame_rate,
      frameCount,
      bitRate: Number(probe.format.bit_rate),
      audioStreams: audioStreams.length,
    },
    notCovered: [
      'Android / dsh-go real-device shell and DSH Desktop native shell (covered by separate evidence)',
      'Real account login, browser authorization callback, real API key entry/validation/clearing, real billing or quota',
      'Model publish / sync mutations against a real provider (only fixture-backed management views and appearance presets are recorded)',
      'Real quick-start actions: the 0.17 inline checklist is recorded, then collapsed with 稍后继续; no real account connection or model publishing happens',
      'Real multi-account add/switch/remove flows (only the header account selector is opened; fixture account data only)',
      'Light theme in this recording (theme is pinned; post-0.15 screenshots cover dark/light separately)',
      'Viewport/zoom reflow variants and touch/mobile input',
      'Audio narration or music (video is silent)',
      'DSH host Settings dialog and non-Command Code pages',
    ],
    runtime: {
      uncaughtRuntimeExceptions: runtimeExceptions.length,
      consoleErrors: consoleErrors.length,
      exceptionSamples: runtimeExceptions.slice(0, 3),
      consoleErrorSamples: consoleErrors.slice(0, 3),
    },
    cleanup: null,
  }
  success = true
  return observations
}

let observations = null
let failure = null
try {
  observations = await main()
} catch (error) {
  failure = error
  console.error(`\nFAILED: ${error instanceof Error ? error.stack : String(error)}`)
  process.exitCode = 1
} finally {
  cleanupResult = await cleanupResources()
  if (observations) {
    observations.cleanup = cleanupResult
    writeFileSync(finalObservations, JSON.stringify(observations, null, 2) + '\n')
    console.log(`observations: ${finalObservations}`)
  }
  if (failure && existsSync(finalVideo) && !success) {
    // A failed rerun must not leave a file that looks like a fresh success.
    try { rmSync(finalVideo, { force: true }) } catch { /* ignore */ }
  }
  if (cleanupResult && !keep) {
    const allStopped = (!cleanupResult.fixture || cleanupResult.fixture.stopped)
      && (!cleanupResult.host || cleanupResult.host.stopped)
      && (!cleanupResult.chrome || cleanupResult.chrome.stopped)
    console.log(`cleanup: tempDirRemoved=${cleanupResult.temporaryDirectoryRemoved}, fixtureStopped=${cleanupResult.fixture?.stopped}, hostStopped=${cleanupResult.host?.stopped}, chromeStopped=${cleanupResult.chrome?.stopped}`)
    if (!allStopped || !cleanupResult.temporaryDirectoryRemoved) {
      console.error('cleanup incomplete — inspect leftover processes/directories under scratch/record-web-video')
      if (!failure) process.exitCode = 1
    }
  } else if (keep) {
    console.log(`--keep: retained scratch directory at ${scratch}`)
  }
}
if (success) {
  console.log(`\nvideo: ${finalVideo}`)
  console.log(`video sha256: ${observations.video.sha256}`)
  console.log(`video bytes: ${observations.video.bytes}; duration ${observations.video.durationSeconds}s; ${observations.video.width}x${observations.video.height}; ${observations.video.codec} ${observations.video.profile}; ${observations.video.rFrameRate} fps; frames ${observations.video.frameCount}; audio streams ${observations.video.audioStreams}`)
  console.log(`views: ${observations.recording.views.map((item) => `${item.view}${item.dashboard ? `(${item.dashboard.style})` : ''}@${item.approxStartSeconds}s`).join(', ')}`)
  console.log(`runtime exceptions: ${runtimeExceptions.length}; console errors: ${consoleErrors.length}`)
}
