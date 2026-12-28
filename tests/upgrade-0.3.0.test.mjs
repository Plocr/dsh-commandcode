import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('DSH 0.3 and 0.4 compatibility contract', () => {
  it('pins the supported DSH line, current Schemastery, lazy web client and icon export', async () => {
    const pkg = JSON.parse(await read('package.json'))
    assert.equal(pkg.version, '0.16.0')
    assert.equal(pkg.name, '@plocr/dsh-commandcode')
    assert.deepEqual(pkg.publishConfig, { access: 'public' })
    assert.equal(pkg.engines.dsh, '^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0', 'supports the 0.3 line and the 0.4 alpha, beta and rc line')
    const patch = await read('cordis.patch.yml')
    assert.match(patch, /-\s+id:\s+commandcode\n\s+name:\s+['"]@plocr\/dsh-commandcode['"]/, 'bundled row uses the scoped package specifier')
    assert.equal(pkg.dependencies['@deepseek-ai/schemastery'], '^3.20.0')
    assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
    assert.equal(pkg.dsh.client.platform, 'web')
    assert.equal(pkg.dsh.client.immediately, undefined, 'a settings page has no reason to join the stage-one prefetch')
    assert.equal(pkg.exports['./client'].default, './lib/client.js')
    assert.equal(pkg.exports['./icon'], './assets/logo-native.png')
  })

  it('host code uses the Cordis 4 root symbol and the public web settings surface', async () => {
    const index = stripComments(await read('lib/index.js'))
    assert.doesNotMatch(index, /ctx\.root\b/, 'ctx.root throws in Cordis 4')
    assert.match(index, /Symbol\.for\('cordis\.root'\)/)
    assert.doesNotMatch(index, /requestRejection|hostAdmission/, 'the removed requestRejection seam is not used; WebServer owns admission')
    assert.match(index, /makeSelectionController\(webCtx\.settings/)
    const search = stripComments(await read('lib/search.js'))
    assert.doesNotMatch(search, /searchProviderId/, 'the private selection field was removed in DSH 0.3')
    assert.match(search, /SEARCH_SETTINGS_NS = 'web'/)
    assert.match(search, /SEARCH_PROVIDER_FIELD = 'searchProvider'/)
    const bridge = stripComments(await read('lib/bridge.js'))
    assert.match(bridge, /auth: 'required'/)
    assert.match(bridge, /async \(req, res, peer\) =>/)
    assert.doesNotMatch(bridge, /admissionFor|isLoopbackRequest|hostAdmission/, 'no duplicate legacy admission rules remain')
    const recovery = stripComments(await read('lib/recovery.js'))
    assert.match(recovery, /ctx\.on\('agent\/request-finish'/, 'DSH 0.4 replaces request-error with request-finish')
    assert.match(recovery, /reason\.kind !== 'error' && reason\.kind !== 'aborted'/, 'successful request-finish attempts must not be retried')
    assert.match(recovery, /payload\.config\?\.provider/)
    assert.match(recovery, /ctx\.on\('agent\/request-error'/, 'the 0.3 event remains supported')
  })

  it('client code uses current slots, theme tokens and its own controls', async () => {
    const client = stripComments(await read('lib/client.js'))
    assert.doesNotMatch(client, /settings\.plugins\.tab/, 'the old Settings plugins tab slot was removed')
    assert.doesNotMatch(client, /name: 'plugins\.item'/, 'plugins.item is reserved for official plugins')
    assert.match(client, /name: 'sidebar\.panellist'/, 'the sidebar entry remains the single launch point')
    assert.match(client, /name: 'main'/, 'the public main slot hosts the full workspace')
    assert.match(client, /name: 'conversation\.input\.model\.label'/, 'only the picker label stays in the composer')
    assert.match(client, /name: 'sidebar\.footer\.action'/, 'the public sidebar footer board remains')
    assert.doesNotMatch(client, /name: 'settings\.section'/, 'the Settings navigation entry was intentionally removed')
    assert.doesNotMatch(client, /name: 'plugins\.bundle\.config'/, 'the plugin-detail settings tab was intentionally removed')
    assert.doesNotMatch(client, /name: 'plugins\.row\.config'/, 'the plugin row settings tab was intentionally removed')
    assert.doesNotMatch(client, /name: 'conversation\.input\.model\.options'/, 'the model-menu quota entry was intentionally removed')
    assert.doesNotMatch(client, /name: 'conversation\.input\.model\.pane'/, 'the model-menu quota popover was intentionally removed')
    assert.doesNotMatch(client, /require\(['"]@deepseek-ai\/dsh-client-ui-primitives['"]\)/)
    assert.doesNotMatch(client, /--dsw-alias-(?:label-error|border-focus|background-secondary|border-primary)\b/)
    assert.match(client, /--ds-font-family-code/)
    assert.match(client, /meta:\s*\(\)\s*=>\s*\(\{\s*stylesheets:/, 'styles are published as client module metadata')
    assert.match(client, /'client\.css':\s*\{\s*text:\s*\(\)\s*=>\s*CSS\s*\}/)
    assert.doesNotMatch(client, /installStyles|data-plugin-css|document\.head/, 'the renderer owns style insertion and disposal')
  })

  it('generated lib/client.js matches the authored src/client parts', async () => {
    const { renderClient } = await import('../scripts/build-client.mjs')
    assert.equal(await read('lib/client.js'), await renderClient(), 'run npm run build:client after editing src/client')
  })
})





