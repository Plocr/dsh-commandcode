import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  UPDATE_RELEASE_API, UPDATE_REPOSITORY, checkForPluginUpdate, compareVersions, parseVersion,
} from '../lib/update-check.js'

const NOW = Date.parse('2026-12-27T13:30:00.000Z')
const TAG = 'https://github.com/Plocr/dsh-commandcode/releases/tag/v0.13.0'
const ASSET = 'https://github.com/Plocr/dsh-commandcode/releases/download/v0.13.0/dsh-commandcode-0.13.0.tgz'

function releaseResponse(overrides = {}) {
  return {
    ok: true, status: 200,
    async json() {
      return {
        tag_name: 'v0.13.0', name: 'Command Code for DSH 0.13.0', html_url: TAG,
        published_at: '2026-12-27T12:00:00Z', prerelease: false,
        assets: [{ name: 'dsh-commandcode-0.13.0.tgz', browser_download_url: ASSET }],
        body: 'untrusted release notes are never copied into the UI',
        ...overrides,
      }
    },
  }
}

describe('plugin update discovery through GitHub Releases', () => {
  it('compares SemVer including prerelease precedence', () => {
    for (const [left, right, expected] of [
      ['v0.13.0', '0.12.0', 1], ['v0.12.0', '0.12.0', 0], ['v0.11.9', '0.12.0', -1],
      ['0.12.0-rc.2', '0.12.0-rc.1', 1], ['0.12.0', '0.12.0-rc.9', 1],
      ['0.12.0-alpha.2', '0.12.0-alpha.10', -1], ['0.12.1', '0.12.0-rc.9', 1],
      ['0.12.0-1', '0.12.0-alpha', -1], ['0.12.0-alpha.1', '0.12.0-alpha.beta', -1],
    ]) assert.equal(Math.sign(compareVersions(parseVersion(left), parseVersion(right))), expected, `${left} vs ${right}`)
    for (const invalid of ['', 'latest', 'v1.2', 'v01.2.3', '1.2.3-', '1.2.3+bad build', null, 12]) {
      assert.equal(parseVersion(invalid), undefined, `invalid version ${String(invalid)}`)
    }
  })

  it('reports a newer official release with only validated HTTPS release links', async () => {
    const seen = []
    const result = await checkForPluginUpdate({
      currentVersion: '0.12.0', now: () => NOW,
      fetchImpl: async (url, options) => { seen.push({ url, options }); return releaseResponse() },
    })
    assert.deepEqual(seen.map(({ url }) => url), [UPDATE_RELEASE_API])
    assert.equal(seen[0].url, `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`)
    assert.equal(seen[0].options.method, 'GET')
    assert.equal(seen[0].options.headers.Accept, 'application/vnd.github+json')
    assert.equal(seen[0].options.headers.Authorization, undefined, 'the read-only check carries no credential')
    assert.ok(seen[0].options.signal instanceof AbortSignal)
    assert.deepEqual(result, {
      status: 'update-available', currentVersion: '0.12.0', latestVersion: '0.13.0', tag: 'v0.13.0',
      title: 'Command Code for DSH 0.13.0', releaseUrl: TAG, assetUrl: ASSET,
      publishedAt: '2026-12-27T12:00:00.000Z', prerelease: false, checkedAt: '2026-12-27T13:30:00.000Z',
    })
    assert.equal('body' in result, false, 'untrusted release markup is not handed to the browser')
  })

  it('distinguishes up-to-date, newer local prerelease and a repository with no release', async () => {
    const api = (overrides) => async () => releaseResponse(overrides)
    const same = await checkForPluginUpdate({ currentVersion: '0.13.0', now: () => NOW, fetchImpl: api({}) })
    assert.equal(same.status, 'up-to-date')
    const ahead = await checkForPluginUpdate({ currentVersion: '0.14.0-rc.1', now: () => NOW, fetchImpl: api({}) })
    assert.equal(ahead.status, 'current-newer')
    assert.equal(ahead.latestVersion, '0.13.0')
    const pre = await checkForPluginUpdate({ currentVersion: '0.13.0-rc.1', now: () => NOW, fetchImpl: api({}) })
    assert.equal(pre.status, 'update-available', 'a stable release outranks its prerelease')
    const noRelease = await checkForPluginUpdate({ currentVersion: '0.12.0', now: () => NOW, fetchImpl: async () => ({ ok: false, status: 404 }) })
    assert.equal(noRelease.status, 'no-release')
    assert.equal(noRelease.checkedAt, '2026-12-27T13:30:00.000Z')
  })

  it('returns stable failure codes for rate limiting, network failure, timeout and malformed releases', async () => {
    const run = (fetchImpl, currentVersion = '0.12.0', timeoutMs) => checkForPluginUpdate({ currentVersion, fetchImpl, timeoutMs, now: () => NOW })
    assert.deepEqual(await run(async () => ({ ok: false, status: 403 })), { status: 'error', code: 'rate-limited', currentVersion: '0.12.0', httpStatus: 403 })
    assert.deepEqual(await run(async () => { throw new Error('offline') }), { status: 'error', code: 'network', currentVersion: '0.12.0' })
    const timedOut = await run((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }), '0.12.0', 8)
    assert.equal(timedOut.code, 'network')
    assert.equal((await run(async () => ({ ok: false, status: 503 }))).code, 'http-error')
    assert.equal((await run(async () => ({ ok: false, status: 503 }))).httpStatus, 503)
    assert.equal((await run(api => api, 'unknown')).code, 'invalid-current')
    for (const overrides of [
      { json: async () => { throw new Error('not json') }, status: 200 },
      { json: async () => null, status: 200 },
      { json: async () => ({ tag_name: 'nightly', html_url: TAG }), status: 200 },
      { json: async () => ({ tag_name: 'v0.13.0', html_url: 'javascript:alert(1)' }), status: 200 },
      { json: async () => ({ tag_name: 'v0.13.0', html_url: 'https://evil.example/releases/v0.13.0' }), status: 200 },
    ]) {
      const result = await run(async () => ({ ok: true, status: 200, ...overrides }))
      assert.equal(result.status, 'error')
      assert.ok(['invalid-response', 'invalid-release'].includes(result.code), result.code)
    }
  })

  it('drops unsafe or non-tarball asset links without losing the valid release page', async () => {
    const response = releaseResponse({
      assets: [
        { browser_download_url: 'https://evil.example/dsh-commandcode-0.13.0.tgz' },
        { browser_download_url: 'https://github.com/Plocr/dsh-commandcode/releases/download/v0.13.0/notes.txt' },
        { browser_download_url: 'javascript:alert(1)' },
      ],
    })
    const result = await checkForPluginUpdate({ currentVersion: '0.12.0', fetchImpl: async () => response, now: () => NOW })
    assert.equal(result.status, 'update-available')
    assert.equal(result.releaseUrl, TAG)
    assert.equal('assetUrl' in result, false)
  })
})
