/**
 * Read-only plugin update discovery through the public GitHub Releases API.
 *
 * DSH's plugin-manager update flow works for its own registry / pinned-Git
 * installations. This bundle is also distributed as a release tarball and a
 * local link, and the npm name `dsh-commandcode` belongs to a different
 * project, so an npm lookup would be wrong. The canonical release source for
 * this project is therefore its GitHub repository's latest published release.
 *
 * This module only reports facts. It never downloads, replaces, deletes or
 * restarts an installed plugin, and it carries no GitHub credential.
 */

/** Canonical repository whose GitHub Releases describe this plugin. */
export const UPDATE_REPOSITORY = 'Plocr/dsh-commandcode'

/** Public latest-release endpoint (unauthenticated, read-only). */
export const UPDATE_RELEASE_API = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`

/** Browser destination for release notes when no individual release URL is returned. */
export const UPDATE_RELEASE_PAGE = `https://github.com/${UPDATE_REPOSITORY}/releases`

/** Maximum time one manual check may wait for GitHub. */
export const UPDATE_TIMEOUT_MS = 12_000

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const RELEASE_URL_PREFIX = `https://github.com/${UPDATE_REPOSITORY}/releases/`
const ASSET_URL_PREFIX = `https://github.com/${UPDATE_REPOSITORY}/releases/download/`

/** Parse a SemVer release tag or local package version. */
export function parseVersion(raw) {
  if (typeof raw !== 'string') return undefined
  const match = VERSION.exec(raw.trim())
  if (match === null) return undefined
  if ([match[1], match[2], match[3]].some((part) => part.length > 1 && part.startsWith('0'))) return undefined
  const prerelease = match[4] === undefined ? [] : match[4].split('.')
  if (prerelease.some((part) => part === '' || (!/^\d+$/.test(part) && !/^[0-9A-Za-z-]+$/.test(part)))) return undefined
  if (prerelease.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) return undefined
  return {
    major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]),
    prerelease: prerelease.map((part) => /^\d+$/.test(part) ? Number(part) : part),
  }
}

/** Compare two parsed SemVer values using SemVer 2.0 precedence. */
export function compareVersions(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  const a = left.prerelease
  const b = right.prerelease
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    if (index >= a.length) return -1
    if (index >= b.length) return 1
    if (a[index] === b[index]) continue
    const aNumber = typeof a[index] === 'number'
    const bNumber = typeof b[index] === 'number'
    if (aNumber && bNumber) return a[index] > b[index] ? 1 : -1
    if (aNumber !== bNumber) return aNumber ? -1 : 1
    return a[index] > b[index] ? 1 : -1
  }
  return 0
}

/** Normalise a known release link; unknown or non-HTTPS links are never exposed. */
function releaseLink(raw, prefix) {
  if (typeof raw !== 'string' || raw === '') return undefined
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined
    if (!url.href.startsWith(prefix)) return undefined
    return url.href
  } catch {
    return undefined
  }
}

/** A stable, friendly error code for every failure mode observed by the UI. */
function failure(currentVersion, code, status) {
  return {
    status: 'error', code, currentVersion,
    ...(Number.isFinite(status) ? { httpStatus: status } : {}),
  }
}

/**
 * Ask GitHub for the latest published release and compare it with this build.
 * The function returns a structured result for every expected network or data
 * failure; callers never need to display an upstream error body.
 *
 * @param {object} [options]
 * @param {string} options.currentVersion installed plugin version
 * @param {typeof fetch} [options.fetchImpl] injectable transport for tests
 * @param {number} [options.timeoutMs] per-check network budget
 * @param {() => number} [options.now] injectable clock for deterministic tests
 * @returns {Promise<object>} status, versions and a validated release link
 */
export async function checkForPluginUpdate(options = {}) {
  const currentVersion = options.currentVersion
  const current = parseVersion(currentVersion)
  if (current === undefined) return failure(currentVersion, 'invalid-current')
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') return failure(currentVersion, 'unavailable')
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : UPDATE_TIMEOUT_MS
  const now = typeof options.now === 'function' ? options.now : Date.now
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  let release
  try {
    response = await fetchImpl(UPDATE_RELEASE_API, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `dsh-commandcode/${String(currentVersion)}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
    if (response?.status === 404) return { status: 'no-release', currentVersion, checkedAt: new Date(now()).toISOString() }
    if (response?.status === 403 || response?.status === 429) return failure(currentVersion, 'rate-limited', response.status)
    if (response?.ok !== true) return failure(currentVersion, 'http-error', Number.isFinite(response?.status) ? response.status : undefined)
    try {
      release = await response.json()
    } catch {
      return failure(currentVersion, 'invalid-response', response.status)
    }
  } catch {
    return failure(currentVersion, 'network')
  } finally {
    clearTimeout(timer)
  }
  if (release === null || typeof release !== 'object' || Array.isArray(release)) return failure(currentVersion, 'invalid-release')
  const rawTag = typeof release.tag_name === 'string' ? release.tag_name.trim() : ''
  const latest = parseVersion(rawTag)
  if (latest === undefined) return failure(currentVersion, 'invalid-release')
  const latestVersion = rawTag.replace(/^v/, '')
  const url = releaseLink(release.html_url, RELEASE_URL_PREFIX)
  if (url === undefined) return failure(currentVersion, 'invalid-release')
  const assets = Array.isArray(release.assets) ? release.assets : []
  const assetUrl = assets
    .map((asset) => asset !== null && typeof asset === 'object' ? releaseLink(asset.browser_download_url, ASSET_URL_PREFIX) : undefined)
    .find((link) => link !== undefined && /\.tgz$/.test(new URL(link).pathname))
  const publishedAt = typeof release.published_at === 'string' && Number.isFinite(Date.parse(release.published_at))
    ? new Date(Date.parse(release.published_at)).toISOString() : null
  const comparison = compareVersions(latest, current)
  return {
    status: comparison > 0 ? 'update-available' : comparison === 0 ? 'up-to-date' : 'current-newer',
    currentVersion, latestVersion, tag: rawTag,
    title: typeof release.name === 'string' && release.name.trim() !== '' ? release.name.trim().slice(0, 180) : rawTag,
    releaseUrl: url,
    ...(assetUrl === undefined ? {} : { assetUrl }),
    publishedAt, prerelease: latest.prerelease.length > 0,
    checkedAt: new Date(now()).toISOString(),
  }
}
