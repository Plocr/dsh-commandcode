import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { compareVersions, createHostUpdates } from '../lib/host-updates.js'

const NAME = 'dsh-commandcode'
const CURRENT = '0.15.0'
const NOW = () => 1_800_000_000_000

function fakeManager(options = {}) {
  const calls = []
  return {
    calls,
    async listBundles(request) {
      calls.push(['listBundles', request])
      if (options.bundleError) throw options.bundleError
      return options.bundles ?? [{
        name: NAME, version: CURRENT, installed: true, availability: 'profile', update: 'registry',
      }]
    },
    async listVersions(name) {
      calls.push(['listVersions', name])
      if (options.versionsError) throw options.versionsError
      return options.listed ?? {
        status: 'listed', installed: CURRENT, registry: 'https://registry.npmjs.org/', omitted: 0,
        versions: [
          { version: '0.16.0', publishedAt: '2026-12-30T00:00:00Z', tags: ['latest'], prerelease: false, bundle: true },
          { version: '0.17.0', bundle: false },
        ],
      }
    },
    async updateBundle(name, version) {
      calls.push(['updateBundle', name, version])
      if (options.updateError) throw options.updateError
      return options.updateResult ?? {
        from: CURRENT, to: version, step: 'install',
        result: { changed: true, application: 'applied', stage: 'install', target: name },
      }
    },
  }
}

describe('host plugin manager updates', () => {
  it('reports unavailable without a usable plugin manager and never calls it', async () => {
    const updates = createHostUpdates(undefined, { name: NAME, currentVersion: CURRENT, now: NOW })
    assert.equal(updates.available, false)
    const state = await updates.state()
    assert.equal(state.available, false)
    assert.equal(state.reason, 'plugin-manager-unavailable')
    assert.deepEqual(state.versions, [])
    const result = await updates.apply('0.16.0')
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'plugin-manager-unavailable')
    assert.equal(result.code, 'plugin-manager-unavailable')
    assert.equal(result.to, null)
    assert.equal(typeof result.message, 'string')
    assert.ok(result.message.length > 0)
  })

  it('only offers manager-driven updates for registry installations', async () => {
    const git = fakeManager({ bundles: [{ name: NAME, version: '0.15.0', installed: true, update: 'git' }] })
    const gitUpdates = createHostUpdates(git, { name: NAME, currentVersion: CURRENT, now: NOW })
    const gitState = await gitUpdates.state()
    assert.equal(gitState.available, false)
    assert.equal(gitState.reason, 'not-registry-install')
    assert.equal(gitState.source, 'git')
    assert.equal(git.calls.some(([call]) => call === 'listVersions'), false)

    const missing = fakeManager({ bundles: [] })
    const missingState = await createHostUpdates(missing, { name: NAME, currentVersion: CURRENT, now: NOW }).state()
    assert.equal(missingState.reason, 'not-installed')

    const readOnly = fakeManager({ bundles: [{ name: NAME, version: CURRENT, installed: true, update: 'registry', readOnlyReason: 'management-required' }] })
    const readOnlyState = await createHostUpdates(readOnly, { name: NAME, currentVersion: CURRENT, now: NOW }).state()
    assert.equal(readOnlyState.reason, 'read-only')
  })

  it('lists only newer, distinct, bundled versions in descending order and redacts notes', async () => {
    const manager = fakeManager({
      listed: {
        status: 'listed', installed: '0.15.0', registry: null, omitted: 2,
        versions: [
          { version: '0.16.0', tags: ['latest', 7], prerelease: false, bundle: true, deprecated: 'use sk-verysecret12345 instead' },
          { version: '0.16.0-rc.1', tags: ['next'], prerelease: true, bundle: true },
          { version: '0.15.1', bundle: true, incompatible: { name: NAME } },
          { version: '0.15.0', bundle: true },
          { version: '0.14.9', bundle: true },
          { version: 'not-semver', bundle: true },
          { version: '0.18.0', bundle: false },
          { version: '0.16.0', bundle: true },
        ],
      },
    })
    const state = await createHostUpdates(manager, { name: NAME, currentVersion: CURRENT, now: NOW }).state()
    assert.equal(state.available, true)
    assert.equal(state.installedVersion, CURRENT)
    assert.equal(state.source, 'registry')
    assert.equal(state.checkedAt, NOW())
    assert.equal(state.noUpdates, false)
    assert.deepEqual(state.versions.map((entry) => entry.version), ['0.16.0', '0.16.0-rc.1', '0.15.1'])
    assert.deepEqual(state.versions[0].tags, ['latest'])
    assert.equal(state.versions[0].deprecated, 'use [redacted] instead')
    assert.equal(state.versions[1].prerelease, true)
    assert.equal(state.versions[2].incompatible, true)
    assert.equal(JSON.stringify(state).includes('verysecret'), false)
  })

  it('returns a sanitized refusal when the host cannot list versions or reads versions failed', async () => {
    const refused = fakeManager({
      listed: {
        status: 'refused', problem: 'network',
        reason: 'request https://user:password@registry.example/ failed Bearer abcdefghijklmnop',
        attempts: [{ registry: null, problem: 'network', reason: 'ETIMEDOUT' }],
      },
    })
    const refusedState = await createHostUpdates(refused, { name: NAME, currentVersion: CURRENT, now: NOW }).state()
    assert.equal(refusedState.available, false)
    assert.equal(refusedState.reason, 'network')
    assert.equal(refusedState.installedVersion, CURRENT)
    assert.equal(refusedState.source, 'registry')
    assert.equal(refusedState.message.includes('password'), false)
    assert.equal(refusedState.message.includes('abcdefghijklmnop'), false)

    const thrown = fakeManager({ versionsError: Object.assign(new Error('registry says sk-throwawaysecret12'), { code: 'network' }) })
    const thrownState = await createHostUpdates(thrown, { name: NAME, currentVersion: CURRENT, now: NOW }).state()
    assert.equal(thrownState.reason, 'network')
    assert.equal(thrownState.message.includes('throwawaysecret'), false)
  })

  it('delegates the replacement to the host and summarizes applied updates without logs', async () => {
    const manager = fakeManager()
    const updates = createHostUpdates(manager, { name: NAME, currentVersion: CURRENT, now: NOW })
    const result = await updates.apply('0.16.0')
    assert.equal(result.ok, true)
    assert.equal(result.from, CURRENT)
    assert.equal(result.to, '0.16.0')
    assert.equal(result.step, 'install')
    assert.equal(result.application, 'applied')
    assert.equal(result.restartRequired, false)
    assert.equal(result.cancelled, false)
    assert.equal(result.restored, false)
    assert.deepEqual(result.warnings, [])
    assert.equal(typeof result.message, 'string')
    assert.deepEqual(manager.calls.filter(([call]) => call === 'updateBundle'), [['updateBundle', NAME, '0.16.0']])
  })

  it('surfaces the host restore and redacts a failed update', async () => {
    const manager = fakeManager({
      updateResult: {
        from: CURRENT, to: '0.16.0', step: 'install',
        result: {
          changed: false, application: 'failed', stage: 'install', target: NAME,
          warnings: ['used token sk-warningtoken1234 at https://user:pw@host/x', 'plain warning'],
          error: { code: 'incompatible-version', diagnostic: 'failed with ghp_abcdefgh12345678' },
          packageResult: { output: 'sk-unused-secret-123456789 raw install output' },
        },
        restore: { changed: true, application: 'applied', stage: 'install', target: NAME },
      },
    })
    const result = await createHostUpdates(manager, { name: NAME, currentVersion: CURRENT, now: NOW }).apply('0.16.0')
    assert.equal(result.ok, false)
    assert.equal(result.application, 'failed')
    assert.equal(result.reason, 'incompatible-version')
    assert.equal(result.restored, true)
    assert.equal(result.restore.changed, true)
    assert.equal(result.warnings.length, 2)
    assert.equal(JSON.stringify(result).includes('warningtoken'), false)
    assert.equal(JSON.stringify(result).includes('abcdefgh12345678'), false)
    assert.equal(JSON.stringify(result).includes('unused-secret'), false)
    assert.equal(JSON.stringify(result).includes('pw@'), false)
  })

  it('rejects invalid, older, and unlisted versions before asking the host to update', async () => {
    const manager = fakeManager()
    const updates = createHostUpdates(manager, { name: NAME, currentVersion: CURRENT, now: NOW })
    assert.equal((await updates.apply('nope')).reason, 'invalid-version')
    assert.equal((await updates.apply(CURRENT)).reason, 'not-newer')
    assert.equal((await updates.apply('0.14.0')).reason, 'not-newer')
    assert.equal((await updates.apply('0.19.0')).reason, 'not-listed')
    assert.equal(manager.calls.some(([call]) => call === 'updateBundle'), false)
    const explicit = await updates.apply('0.19.0', { acceptUnverified: true })
    assert.equal(explicit.ok, true)
    assert.equal(manager.calls.filter(([call]) => call === 'updateBundle').length, 1)
  })

  it('classifies thrown host errors and supports restart-required and cancelled results', async () => {
    const boom = fakeManager({ updateError: Object.assign(new Error('npm exploded Bearer abcdefghijklmnop'), { code: 'network' }) })
    const failed = await createHostUpdates(boom, { name: NAME, currentVersion: CURRENT, now: NOW }).apply('0.16.0', { acceptUnverified: true })
    assert.equal(failed.ok, false)
    assert.equal(failed.reason, 'network')
    assert.equal(failed.message.includes('abcdefghijklmnop'), false)

    const restart = fakeManager({
      updateResult: { from: CURRENT, to: '0.16.0', step: 'install', result: { application: 'restart-required', changed: true, stage: 'install', target: NAME } },
    })
    const restarted = await createHostUpdates(restart, { name: NAME, currentVersion: CURRENT, now: NOW }).apply('0.16.0', { acceptUnverified: true })
    assert.equal(restarted.ok, true)
    assert.equal(restarted.restartRequired, true)

    const cancelled = fakeManager({
      updateResult: { from: CURRENT, to: '0.16.0', step: 'remove', result: { application: 'cancelled', changed: false, stage: 'install', target: NAME }, restore: { application: 'applied', changed: true } },
    })
    const cancelledResult = await createHostUpdates(cancelled, { name: NAME, currentVersion: CURRENT, now: NOW }).apply('0.16.0', { acceptUnverified: true })
    assert.equal(cancelledResult.ok, false)
    assert.equal(cancelledResult.cancelled, true)
    assert.equal(cancelledResult.restored, true)
  })

  it('compares semantic versions for the host wrapper', () => {
    assert.equal(compareVersions('0.15.0', '0.15.0'), 0)
    assert.equal(compareVersions('0.16.0', '0.15.9'), 1)
    assert.equal(compareVersions('0.16.0-rc.1', '0.16.0'), -1)
    assert.equal(compareVersions('0.16.0-rc.2', '0.16.0-rc.10'), -1)
    assert.equal(compareVersions('0.16.0-alpha.beta', '0.16.0-alpha.1'), 1)
    assert.throws(() => compareVersions('x', '0.15.0'), /semantic/)
  })
})
