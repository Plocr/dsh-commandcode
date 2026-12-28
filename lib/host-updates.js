/**
 * Host-owned plugin updates.
 *
 * DSH's pluginManager knows whether this bundle was installed from the npm
 * registry, which newer versions exist, and how to replace it. This wrapper
 * only prepares a small, redacted view for our settings bridge and delegates
 * the actual replacement (including rollback on failure) to the host. It never
 * reads an API key, never touches profile files itself, and never updates a
 * Git or tarball installation behind the host's back.
 *
 * The module keeps no module-level mutable state and starts no timers. An
 * update can unload this plugin, so there is nothing to recover after teardown:
 * the host owns the replacement and the rollback.
 */

const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9._-]{0,63}$/i
const MAX_PACKAGE_NAME = 214
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/
const MAX_VERSION_LENGTH = 128
const DEFAULT_VERSION_LIMIT = 20
const MAX_VERSION_LIMIT = 50
const MAX_WARNINGS = 8

const READ_ONLY_REASONS = new Set(['management-required', 'unaddressable'])
const AVAILABILITIES = new Set(['installation', 'profile', 'missing'])
const APPLICATIONS = new Set(['applied', 'restart-required', 'overridden', 'failed', 'cancelled'])
const STEPS = new Set(['check', 'remove', 'install'])
const RESTART_REASONS = new Set(['no-hmr', 'package-moved', 'host-module', 'unmanaged-plugin', 'module-comparison'])
const REFUSAL_PROBLEMS = new Set(['not-updatable', 'not-found', 'network', 'unknown'])

const REFUSAL_FALLBACK = Object.freeze({
  'not-updatable': '宿主报告当前安装源不能从 Registry 更新。',
  'not-found': '宿主找不到该包或已发布版本。',
  network: '宿主未能连接 Registry。',
  unknown: '宿主未能列出已发布版本。',
})

const MESSAGES = Object.freeze({
  'plugin-manager-unavailable': '当前 DSH 宿主未提供可用的插件管理服务，未执行更新。',
  'invalid-version': '目标版本不是精确的语义化版本（SemVer），未执行更新。',
  'not-newer': '目标版本必须高于当前版本，未执行更新。',
  'not-listed': '目标版本不在宿主已列出的可更新版本中，未执行更新。',
  'not-installed': '宿主未找到此插件，无法通过插件管理更新。',
  'not-registry-install': '当前插件不是 npm Registry 安装，宿主插件管理不能就地更新；请使用 GitHub Release 只读检查。',
  'read-only': '当前插件管理为只读，无法执行更新。',
  'incompatible-version': '目标版本与当前 DSH 运行时不兼容，未执行更新。',
  'invalid-options': '更新请求选项无效，未执行更新。',
  busy: '已有更新正在执行，请等待当前更新结束。',
  network: '宿主未能连接更新源，请检查网络后重试。',
  'not-found': '宿主找不到目标版本或插件。',
  unknown: '宿主未能确定更新状态，请稍后重试。',
  'version-list-failed': '宿主无法列出可更新版本，请稍后重试。',
  'state-read-failed': '宿主无法读取插件状态，请稍后重试。',
  'stop-profile': '当前 profile 处于停止状态，无法完成更新。',
  cancelled: '宿主已取消更新。',
  overridden: '更新已写入，但插件启用状态被更高优先级配置覆盖。',
  'not-bundle': '目标版本不是可安装的 DSH bundle，未执行更新。',
  'not-removable': '当前插件不可由宿主移除更新。',
  'bundle-in-use': '插件当前正在使用，宿主无法替换。',
  'stale-approval': '构建脚本授权已过期，请重新确认。',
  'unsupported-platform': '目标版本不支持当前平台。',
  'unexpected-package': '宿主安装到了非预期的包，已中止。',
  'already-installed': '目标版本已安装。',
  'ambiguous-install': '插件有多种安装来源，无法确定更新方式。',
  permission: '宿主没有写入插件目录的权限。',
  'update-failed': '宿主未能完成更新。',
})

function validPackageName(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_PACKAGE_NAME
    && !value.includes('..')
    && PACKAGE_NAME_RE.test(value)
}

function parseVersion(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_VERSION_LENGTH) return undefined
  const match = SEMVER_RE.exec(value)
  if (match === null) return undefined
  const prerelease = []
  if (match[4] !== undefined) {
    for (const part of match[4].split('.')) {
      if (part === '' || !/^[0-9A-Za-z-]+$/.test(part)) return undefined
      if (/^\d+$/.test(part) && part.length > 1 && part[0] === '0') return undefined
      prerelease.push(part)
    }
  }
  if (match[5] !== undefined) {
    for (const part of match[5].split('.')) {
      if (part === '' || !/^[0-9A-Za-z-]+$/.test(part)) return undefined
    }
  }
  return {
    raw: value,
    major: match[1], minor: match[2], patch: match[3],
    prerelease,
  }
}

function compareNumericStrings(left, right) {
  if (left.length !== right.length) return left.length < right.length ? -1 : 1
  return left < right ? -1 : left > right ? 1 : 0
}

function compareIdentifiers(left, right) {
  const leftNumeric = /^\d+$/.test(left)
  const rightNumeric = /^\d+$/.test(right)
  if (leftNumeric && rightNumeric) return compareNumericStrings(left, right)
  if (leftNumeric) return -1
  if (rightNumeric) return 1
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Compare two strict SemVer 2.0 strings by precedence. Build metadata is
 * validated but does not affect precedence.
 */
export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === undefined || b === undefined) throw new TypeError('compareVersions requires two strict semantic versions')
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return compareNumericStrings(a[key], b[key])
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    if (index >= a.prerelease.length) return -1
    if (index >= b.prerelease.length) return 1
    const order = compareIdentifiers(a.prerelease[index], b.prerelease[index])
    if (order !== 0) return order
  }
  return 0
}

/**
 * Make free-form host text safe to return across the bridge: strip terminal
 * escapes and private keys, redact credential patterns, collapse whitespace,
 * and cap the length so package-manager output never reaches the browser.
 */
function redact(value, limit = 240) {
  if (value === undefined || value === null) return ''
  let text = typeof value === 'string' ? value : String(value)
  text = text
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, '[redacted]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, '[redacted]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{8,}\b/gi, '[redacted]')
    .replace(/\bnpm_[A-Za-z0-9]{8,}\b/gi, '[redacted]')
    .replace(/\b(?:sk|pk)[-_][A-Za-z0-9_-]{8,}\b/gi, '[redacted]')
    .replace(/\bAKIA[0-9A-Z]{12,}\b/g, '[redacted]')
    .replace(/\bAIza[0-9A-Za-z_-]{12,}\b/g, '[redacted]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{8,}\b/gi, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]{6,}=*/gi, '[redacted]')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:api[_-]?key|_?authToken|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|pwd|auth)=)[^&#\s]+/gi, '$1[redacted]')
    .replace(/\b(api[_-]?key|_?authToken|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|pwd|authorization|auth)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
  return text.slice(0, limit)
}

function redactWarnings(lists) {
  const output = []
  const seen = new Set()
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const line of list) {
      if (typeof line !== 'string') continue
      const clean = redact(line, 180)
      if (clean === '' || seen.has(clean)) continue
      seen.add(clean)
      output.push(clean)
      if (output.length >= MAX_WARNINGS) return output
    }
  }
  return output
}

function messageFor(reason, from) {
  if (reason === 'not-newer') return `目标版本必须高于当前版本 v${from}，未执行更新。`
  if (reason === 'not-listed') return '目标版本不在宿主已列出的可更新版本中，未执行更新。'
  return MESSAGES[reason] ?? MESSAGES['update-failed']
}

function safeProblem(value) {
  return typeof value === 'string' && REFUSAL_PROBLEMS.has(value) ? value : 'unknown'
}

function refusalProblemForReason(reason) {
  if (reason === 'network') return 'network'
  if (reason === 'not-found') return 'not-found'
  if (reason === 'not-registry-install' || reason === 'not-updatable') return 'not-updatable'
  return 'unknown'
}

function refusalReasonForProblem(problem, rawProblem) {
  if (typeof rawProblem === 'string' && REFUSAL_PROBLEMS.has(rawProblem)) {
    return rawProblem === 'not-updatable' ? 'not-registry-install' : rawProblem
  }
  if (problem === 'not-updatable') return 'not-registry-install'
  if (problem === 'not-found' || problem === 'network' || problem === 'unknown') return problem
  return 'version-list-failed'
}

function sanitizeRefusal(listed, fallbackReason) {
  const problem = safeProblem(listed?.problem)
  const reasonCode = refusalReasonForProblem(problem, typeof listed?.problem === 'string' ? listed.problem : undefined)
  const reason = redact(listed?.reason, 240) || REFUSAL_FALLBACK[problem]
  return { problem, reasonCode, reason }
}

function errorReason(error, fallback = 'update-failed') {
  const rawCode = typeof error?.code === 'string' ? error.code.trim().toLowerCase() : ''
  const code = rawCode.startsWith('plugin-manager/') ? rawCode.slice('plugin-manager/'.length) : rawCode
  const mapped = {
    'not-updatable': 'not-registry-install',
    'not-registry-install': 'not-registry-install',
    'not-found': 'not-found',
    'unknown-bundle': 'not-found',
    'unknown-plugin': 'not-found',
    network: 'network',
    'incompatible-version': 'incompatible-version',
    'stop-profile': 'stop-profile',
    'management-required': 'read-only',
    unaddressable: 'read-only',
    readonly: 'read-only',
    'read-only': 'read-only',
    'profile-read-only': 'read-only',
    cancelled: 'cancelled',
    canceled: 'cancelled',
    aborted: 'cancelled',
    'abort-err': 'cancelled',
    permission: 'permission',
    eacces: 'permission',
    eperm: 'permission',
    busy: 'busy',
    'not-bundle': 'not-bundle',
    'not-removable': 'not-removable',
    'bundle-in-use': 'bundle-in-use',
    'stale-approval': 'stale-approval',
    'unsupported-platform': 'unsupported-platform',
    'unexpected-package': 'unexpected-package',
    'already-installed': 'already-installed',
    'ambiguous-install': 'ambiguous-install',
  }[code]
  if (mapped !== undefined) return mapped
  if (typeof error?.name === 'string' && /abort/i.test(error.name)) return 'cancelled'
  const message = typeof error?.message === 'string' ? error.message : ''
  if (/timed?\s*out|timeout|etimedout|econnreset|econnrefused|enotfound|eai_again|fetch failed|network/i.test(message)) return 'network'
  if (/abort|cancel/i.test(code)) return 'cancelled'
  return fallback
}

function normalizeDate(value) {
  if (typeof value !== 'string' || value.length > 128) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined
}

function sanitizeIncompatibility(info) {
  if (info === null || typeof info !== 'object' || Array.isArray(info)) return null
  const result = {}
  if (typeof info.runtimeVersion === 'string' && info.runtimeVersion.trim() !== '') {
    result.runtimeVersion = redact(info.runtimeVersion, 64)
  }
  if (info.requirements !== null && typeof info.requirements === 'object' && !Array.isArray(info.requirements)) {
    const requirements = {}
    let count = 0
    for (const [key, value] of Object.entries(info.requirements)) {
      if (count >= 12) break
      const cleanKey = redact(key, 80)
      const cleanValue = redact(value, 120)
      if (cleanKey === '' || cleanValue === '' || ['__proto__', 'constructor', 'prototype'].includes(cleanKey)) continue
      requirements[cleanKey] = cleanValue
      count += 1
    }
    if (count > 0) result.requirements = requirements
  }
  if (result.runtimeVersion === undefined && result.requirements === undefined) return null
  return result
}

function sanitizeVersion(entry, installedVersion) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || entry.bundle !== true) return undefined
  const parsed = parseVersion(entry.version)
  if (parsed === undefined) return undefined
  if (compareVersions(parsed.raw, installedVersion) <= 0) return undefined
  const tags = []
  const seenTags = new Set()
  if (Array.isArray(entry.tags)) {
    for (const tag of entry.tags) {
      if (typeof tag !== 'string') continue
      const clean = redact(tag, 32)
      if (clean === '' || seenTags.has(clean)) continue
      seenTags.add(clean)
      tags.push(clean)
      if (tags.length >= 8) break
    }
  }
  const publishedAt = normalizeDate(entry.publishedAt)
  const deprecated = typeof entry.deprecated === 'string'
    ? redact(entry.deprecated, 160)
    : entry.deprecated === true ? true : undefined
  const incompatible = entry.incompatible !== undefined && entry.incompatible !== null && entry.incompatible !== false
  const incompatibility = incompatible ? sanitizeIncompatibility(entry.incompatible) : null
  return {
    version: parsed.raw,
    ...(publishedAt === undefined ? {} : { publishedAt }),
    tags,
    prerelease: entry.prerelease === true || parsed.prerelease.length > 0,
    bundle: true,
    ...(deprecated === undefined || deprecated === '' ? {} : { deprecated }),
    compatible: !incompatible,
    ...(incompatible ? {
      incompatible: true,
      ...(incompatibility === null ? {} : { incompatibility }),
    } : {}),
    eligible: !incompatible,
  }
}

function normalizeUpdateMode(value) {
  return value === 'registry' || value === 'git' ? value : null
}

function classifySource(bundle, updateMode) {
  if (updateMode !== null) return updateMode
  const raw = []
  if (typeof bundle?.source === 'string') raw.push(bundle.source)
  if (typeof bundle?.installTarget?.spec === 'string') raw.push(bundle.installTarget.spec)
  const text = raw.join(' ').trim().toLowerCase()
  if (/^(?:git\+|github:|gitlab:|bitbucket:|git@|ssh:\/\/)/.test(text) || /\bgit\b/.test(text)) return 'git'
  if (/\.(?:tgz|tar\.gz)(?:$|[?#])/.test(text) || /tarball|release package|release archive/.test(text)) return 'tarball'
  if (/^(?:file:|link:|workspace:|portal:|\.{1,2}[\\/]|[a-z]:[\\/]|[\\/])/.test(text) || /\b(?:local|path|link)\b/.test(text)) return 'tarball'
  if (/\bregistry\b/.test(text)) return 'registry'
  if (bundle?.availability === 'installation') return 'installation'
  return 'unknown'
}

function bundleSummary(bundle) {
  const updateMode = normalizeUpdateMode(bundle.update)
  return {
    installed: bundle.installed === true,
    availability: AVAILABILITIES.has(bundle.availability) ? bundle.availability : 'unknown',
    source: classifySource(bundle, updateMode),
    updateMode,
  }
}

function normalizeVersionLimit(value) {
  if (Number.isInteger(value) && value > 0) return Math.min(MAX_VERSION_LIMIT, value)
  return DEFAULT_VERSION_LIMIT
}

/**
 * @param manager the host's `pluginManager` service, or undefined.
 * @param options `{ name, currentVersion, versionLimit?, now? }`.
 */
export function createHostUpdates(manager, options = {}) {
  const config = options !== null && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const name = typeof config.name === 'string' ? config.name : ''
  const currentVersion = typeof config.currentVersion === 'string' ? config.currentVersion : ''
  const now = typeof config.now === 'function' ? config.now : Date.now
  const versionLimit = normalizeVersionLimit(config.versionLimit)
  if (!validPackageName(name)) throw new TypeError('a valid package name is required')
  if (parseVersion(currentVersion) === undefined) throw new TypeError('a strict semantic currentVersion is required')

  let applying = false

  const hasManager = () => manager !== null && manager !== undefined
    && (typeof manager === 'object' || typeof manager === 'function')
    && typeof manager.listBundles === 'function'
    && typeof manager.listVersions === 'function'
    && typeof manager.updateBundle === 'function'

  function unavailable(reason, extra = {}) {
    return {
      available: false,
      name,
      currentVersion,
      installedVersion: null,
      source: null,
      updateMode: null,
      versions: [],
      status: 'unavailable',
      reason,
      message: messageFor(reason, currentVersion),
      ...extra,
    }
  }

  function failure(reason, extra = {}) {
    const code = typeof reason === 'string' && /^[a-z0-9-]{1,64}$/i.test(reason) ? reason : 'update-failed'
    const from = parseVersion(extra.from)?.raw ?? currentVersion
    const to = parseVersion(extra.to)?.raw ?? null
    return {
      ok: false,
      reason: code,
      code,
      message: redact(extra.message, 240) || messageFor(code, from),
      from,
      to,
      step: STEPS.has(extra.step) ? extra.step : null,
      application: APPLICATIONS.has(extra.application) ? extra.application : null,
      restartRequired: extra.restartRequired === true,
      cancelled: extra.cancelled === true,
      restored: extra.restored === true,
      warnings: redactWarnings([extra.warnings]),
      ...(extra.restore === undefined ? {} : { restore: extra.restore }),
      ...(extra.refused === undefined ? {} : { refused: extra.refused }),
    }
  }

  async function readBundle() {
    const bundles = await manager.listBundles({ names: [name] })
    if (!Array.isArray(bundles)) return undefined
    return bundles.find((bundle) => bundle?.name === name)
  }

  /**
   * Read-only status. Nothing is installed, removed, or modified here.
   * listVersions is only asked for an installed, writable Registry bundle;
   * Git/local/tarball installs stay on the read-only GitHub Release fallback.
   */
  async function state() {
    if (!hasManager()) return unavailable('plugin-manager-unavailable')

    let bundle
    try {
      bundle = await readBundle()
    } catch (error) {
      const reason = errorReason(error, 'state-read-failed')
      const problem = refusalProblemForReason(reason)
      const clean = redact(error?.message, 240) || REFUSAL_FALLBACK[problem]
      return unavailable(reason, { refused: { problem, reason: clean } })
    }
    if (bundle === undefined) return unavailable('not-installed')

    const summary = bundleSummary(bundle)
    const installedVersion = parseVersion(bundle.version)?.raw ?? currentVersion
    if (typeof bundle.readOnlyReason === 'string' && bundle.readOnlyReason !== '') {
      const readOnlyReason = READ_ONLY_REASONS.has(bundle.readOnlyReason)
        ? bundle.readOnlyReason
        : redact(bundle.readOnlyReason, 64) || 'read-only'
      return unavailable('read-only', {
        ...summary,
        installedVersion,
        readOnlyReason,
        status: 'read-only',
      })
    }
    if (bundle.installed !== true) {
      return unavailable('not-installed', { ...summary, installedVersion, status: 'not-installed' })
    }
    const updateMode = normalizeUpdateMode(bundle.update)
    if (updateMode !== 'registry') {
      return unavailable('not-registry-install', { ...summary, installedVersion, status: 'not-registry' })
    }

    let listed
    try {
      listed = await manager.listVersions(name)
    } catch (error) {
      const reason = errorReason(error, 'version-list-failed')
      const problem = refusalProblemForReason(reason)
      const clean = redact(error?.message, 240) || REFUSAL_FALLBACK[problem]
      return unavailable(reason, {
        ...summary,
        installedVersion,
        source: 'registry',
        updateMode: 'registry',
        refused: { problem, reason: clean },
      })
    }
    if (listed?.status !== 'listed') {
      const { problem, reasonCode, reason } = sanitizeRefusal(listed)
      const message = messageFor(reasonCode, installedVersion)
      return unavailable(reasonCode, {
        ...summary,
        installedVersion,
        source: 'registry',
        updateMode: 'registry',
        message,
        refused: { problem, reason },
      })
    }

    const seen = new Set()
    const candidates = []
    for (const entry of Array.isArray(listed.versions) ? listed.versions : []) {
      const sanitized = sanitizeVersion(entry, installedVersion)
      if (sanitized === undefined || seen.has(sanitized.version)) continue
      seen.add(sanitized.version)
      candidates.push(sanitized)
    }
    candidates.sort((a, b) => compareVersions(b.version, a.version))
    const versions = candidates.slice(0, versionLimit)
    const hostOmitted = Number.isSafeInteger(listed.omitted) && listed.omitted > 0 ? listed.omitted : 0
    const omitted = Math.min(1_000_000, hostOmitted + Math.max(0, candidates.length - versions.length))
    const registry = listed.registry === null
      ? null
      : typeof listed.registry === 'string' ? (redact(listed.registry, 240) || null) : undefined
    return {
      available: true,
      name,
      currentVersion,
      installedVersion,
      source: 'registry',
      updateMode: 'registry',
      ...summary,
      status: 'listed',
      ...(registry === undefined ? {} : { registry }),
      versions,
      versionLimit,
      omitted,
      noUpdates: versions.length === 0,
      checkedAt: now(),
      refused: null,
    }
  }

  function summarizeUpdateResult(rawResult, requested, listedEntry) {
    const raw = rawResult !== null && typeof rawResult === 'object' && !Array.isArray(rawResult) ? rawResult : {}
    const change = raw.result !== null && typeof raw.result === 'object' && !Array.isArray(raw.result) ? raw.result : {}
    const rawApplication = typeof change.application === 'string' ? change.application : 'failed'
    const application = APPLICATIONS.has(rawApplication) ? rawApplication : 'failed'
    const ok = application === 'applied' || application === 'restart-required'
    const from = parseVersion(raw.from)?.raw ?? currentVersion
    const to = parseVersion(raw.to)?.raw ?? requested
    const step = STEPS.has(raw.step) ? raw.step : null
    const restartRequired = application === 'restart-required'
    const cancelled = application === 'cancelled'

    const rawRestore = raw.restore !== null && typeof raw.restore === 'object' && !Array.isArray(raw.restore) ? raw.restore : null
    const restoreRawApplication = rawRestore !== null && typeof rawRestore.application === 'string' ? rawRestore.application : null
    const restoreApplication = restoreRawApplication !== null && APPLICATIONS.has(restoreRawApplication)
      ? restoreRawApplication : null
    const restoreChanged = rawRestore?.changed === true
    const restored = rawRestore !== null && (
      restoreApplication === 'applied'
      || restoreApplication === 'restart-required'
      || (restoreApplication === null && restoreChanged)
    )

    const warnings = redactWarnings([
      change.warnings,
      rawRestore?.warnings,
      listedEntry?.deprecated === true || typeof listedEntry?.deprecated === 'string'
        ? [typeof listedEntry.deprecated === 'string'
          ? `所选版本已被 npm 标记为弃用：${listedEntry.deprecated}`
          : '所选版本已被 npm 标记为弃用。']
        : [],
    ])
    if (rawRestore !== null && !restored) {
      const notice = '更新失败后，宿主恢复旧版本也未确认成功；请重新打开 DSH 核对当前版本。'
      if (!warnings.includes(notice) && warnings.length < MAX_WARNINGS) warnings.push(notice)
    }

    const result = {
      ok,
      from,
      to,
      step,
      application,
      restartRequired,
      cancelled,
      restored,
      warnings,
    }
    if (rawRestore !== null) {
      result.restore = {
        application: restoreApplication ?? 'unknown',
        changed: restoreChanged,
        restartRequired: restoreApplication === 'restart-required',
        restored,
      }
    }
    if (typeof change.restartReason === 'string' && RESTART_REASONS.has(change.restartReason)) {
      result.restartReason = change.restartReason
    }

    if (ok) {
      result.message = application === 'restart-required'
        ? `已通过宿主更新到 v${to}，需要重启 DSH 后生效。`
        : `已通过宿主更新到 v${to}。`
      return result
    }

    const reason = application === 'cancelled'
      ? 'cancelled'
      : application === 'overridden'
        ? 'overridden'
        : errorReason(change.error, 'update-failed')
    result.reason = reason
    result.code = reason
    result.message = application === 'overridden'
      ? messageFor('overridden', from)
      : reason === 'cancelled'
        ? (restored ? `更新已取消，宿主已恢复旧版本 v${from}。` : '更新已取消。')
        : (restored
          ? `更新失败（${reason}），宿主已恢复旧版本 v${from}。`
          : rawRestore !== null
            ? `更新失败（${reason}），且宿主未能确认旧版本恢复成功；请重新打开 DSH 核对当前版本。`
            : `更新失败（${reason}）。`)
    return result
  }

  /**
   * Ask the host to replace this bundle with a newer registry version. The
   * host performs the install and restores the previous version if it fails.
   * Only a redacted summary is returned.
   *
   * `options.acceptUnverified` is an explicit host-side escape hatch for a
   * trusted caller that already verified the target elsewhere. The settings
   * bridge never forwards arbitrary client options into it.
   */
  async function apply(version, applyOptions = {}) {
    if (!hasManager()) return failure('plugin-manager-unavailable')
    const parsed = parseVersion(version)
    if (parsed === undefined) return failure('invalid-version')
    const requested = parsed.raw
    if (compareVersions(requested, currentVersion) <= 0) {
      return failure('not-newer', { from: currentVersion, to: requested })
    }

    if (applyOptions === null || typeof applyOptions !== 'object' || Array.isArray(applyOptions)) {
      return failure('invalid-options', { to: requested })
    }
    const prototype = Object.getPrototypeOf(applyOptions)
    if (prototype !== Object.prototype && prototype !== null) {
      return failure('invalid-options', { to: requested })
    }
    if (Object.keys(applyOptions).some((key) => key !== 'acceptUnverified')) {
      return failure('invalid-options', { to: requested })
    }
    if (Object.hasOwn(applyOptions, 'acceptUnverified') && typeof applyOptions.acceptUnverified !== 'boolean') {
      return failure('invalid-options', { to: requested })
    }
    const unverified = Object.hasOwn(applyOptions, 'acceptUnverified') && applyOptions.acceptUnverified === true

    if (applying) return failure('busy', { from: currentVersion, to: requested })
    applying = true
    try {
      let listedEntry
      if (!unverified) {
        const current = await state()
        const from = parseVersion(current.installedVersion)?.raw ?? currentVersion
        if (!current.available) {
          return failure(current.reason, {
            from,
            to: requested,
            message: current.message,
            ...(current.refused === undefined ? {} : { refused: current.refused }),
          })
        }
        listedEntry = current.versions.find((entry) => entry.version === requested)
        if (listedEntry === undefined) return failure('not-listed', { from, to: requested })
        if (listedEntry.compatible === false || listedEntry.incompatible === true) {
          return failure('incompatible-version', { from, to: requested })
        }
      }

      const result = await manager.updateBundle(name, requested)
      return summarizeUpdateResult(result, requested, listedEntry)
    } catch (error) {
      const reason = errorReason(error, 'update-failed')
      return failure(reason, {
        from: currentVersion,
        to: requested,
        cancelled: reason === 'cancelled',
        message: messageFor(reason, currentVersion),
      })
    } finally {
      applying = false
    }
  }

  return { name, currentVersion, available: hasManager(), state, apply }
}
