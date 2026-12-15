import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  DEFAULT_RESULTS,
  MAX_RESULTS,
  SEARCH_PROVIDER_ID,
  SEARCH_ROUTE,
  clampResults,
  makeSearchProvider,
  makeSelectionController,
  mapSearchPayload,
} from '../lib/search.js'
import { COMMAND_CODE_CLI_VERSION } from '../lib/usage.js'

/** A provider whose dependencies are all answered from one mutable state object. */
function buildProvider(overrides = {}) {
  const state = {
    enabled: true,
    base: 'https://api.commandcode.ai',
    env: 'COMMANDCODE_API_KEY',
    key: 'cmd_test',
    ...overrides,
  }
  const provider = makeSearchProvider({
    isEnabled: () => state.enabled,
    apiBase: () => state.base,
    keyEnv: () => state.env,
    resolveKey: async () => state.key,
  })
  return { provider, state }
}

/** Run `body` with `fetch` replaced, restoring it afterwards. */
async function withFetch(handler, body) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    return handler(url, options)
  }
  try {
    return { result: await body(), calls }
  } finally {
    globalThis.fetch = original
  }
}

describe('clampResults', () => {
  it('keeps the request inside the range the endpoint accepts', () => {
    assert.equal(clampResults(undefined), DEFAULT_RESULTS)
    assert.equal(clampResults(0), 1)
    assert.equal(clampResults(999), MAX_RESULTS)
    assert.equal(clampResults(3.4), 3)
    assert.equal(clampResults(Number.NaN), DEFAULT_RESULTS)
    assert.equal(clampResults('nope'), DEFAULT_RESULTS)
  })
})

describe('mapSearchPayload', () => {
  it('maps results, drops junk and de-duplicates by URL', () => {
    const result = mapSearchPayload({
      results: [
        { url: 'https://a.test', title: ' A ', snippet: ' first ' },
        { url: 'https://a.test', title: 'duplicate' },
        { url: '  ' },
        null,
        { url: 'https://b.test' },
      ],
    })
    assert.deepEqual(result.sources, [
      { url: 'https://a.test', title: 'A', snippet: 'first' },
      { url: 'https://b.test' },
    ])
    assert.equal(result.truncated, false)
  })

  it('answers an empty list for anything that is not the documented shape', () => {
    assert.deepEqual(mapSearchPayload(undefined).sources, [])
    assert.deepEqual(mapSearchPayload({ results: 'nope' }).sources, [])
  })
})

describe('makeSearchProvider', () => {
  it('is available only while the toggle is on and the base is usable', () => {
    const { provider, state } = buildProvider()
    assert.equal(provider.id, SEARCH_PROVIDER_ID)
    assert.equal(provider.available(), true)
    state.enabled = false
    assert.equal(provider.available(), false)
    state.enabled = true
    state.base = 'not a url'
    assert.equal(provider.available(), false)
  })

  it('does not consult the credential when answering availability', () => {
    // The seam resolves a provider synchronously, so availability must never
    // depend on an async key lookup. A missing key is reported by search().
    const { provider, state } = buildProvider({ key: undefined })
    assert.equal(provider.available(), true)
    assert.equal(state.enabled, true)
  })

  it('posts the query to the search route with the account key', async () => {
    const { provider } = buildProvider()
    const { result, calls } = await withFetch(
      async () => ({ ok: true, status: 200, json: async () => ({ results: [{ url: 'https://a.test' }] }) }),
      () => provider.search({ query: 'hello', maxResults: 99 }),
    )
    assert.equal(result.sources[0].url, 'https://a.test')
    assert.equal(calls[0].url, `https://api.commandcode.ai${SEARCH_ROUTE}`)
    assert.equal(calls[0].options.method, 'POST')
    assert.equal(calls[0].options.headers.authorization, 'Bearer cmd_test')
    assert.equal(calls[0].options.headers['x-command-code-version'], COMMAND_CODE_CLI_VERSION)
    assert.equal(COMMAND_CODE_CLI_VERSION, '1.96.2')
    assert.deepEqual(JSON.parse(calls[0].options.body), { query: 'hello', numResults: MAX_RESULTS })
  })

  it('tolerates a trailing slash on the base', async () => {
    const { provider } = buildProvider({ base: 'https://api.commandcode.ai/' })
    const { calls } = await withFetch(
      async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) }),
      () => provider.search({ query: 'x' }),
    )
    assert.equal(calls[0].url, `https://api.commandcode.ai${SEARCH_ROUTE}`)
  })

  it('names the credential it is missing', async () => {
    const { provider } = buildProvider({ key: undefined, env: 'MY_KEY' })
    await assert.rejects(() => provider.search({ query: 'x' }), /no API key.*MY_KEY/)
  })

  it('refuses an empty query before spending a request', async () => {
    const { provider } = buildProvider()
    const { calls } = await withFetch(async () => ({ ok: true, json: async () => ({}) }), async () => {
      await assert.rejects(() => provider.search({ query: '   ' }), /needs a query/)
      await assert.rejects(() => provider.search(undefined), /needs a query/)
    })
    assert.equal(calls.length, 0)
  })

  it('reports a misconfigured base rather than a network error', async () => {
    const { provider } = buildProvider({ base: 'nonsense' })
    await assert.rejects(() => provider.search({ query: 'x' }), /not a valid URL/)
  })

  it('surfaces the provider\u2019s own error detail on a non-2xx', async () => {
    const { provider } = buildProvider()
    await withFetch(async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: 'rate limited' }),
    }), async () => {
      await assert.rejects(() => provider.search({ query: 'x' }), /HTTP 429\): rate limited/)
    })
  })

  it('still names the status when the error body is not JSON', async () => {
    const { provider } = buildProvider()
    await withFetch(async () => ({ ok: false, status: 500, json: async () => { throw new Error('not json') } }), async () => {
      await assert.rejects(() => provider.search({ query: 'x' }), /HTTP 500/)
    })
  })

  it('reports an unparseable success body as such', async () => {
    const { provider } = buildProvider()
    await withFetch(async () => ({ ok: true, status: 200, json: async () => { throw new Error('boom') } }), async () => {
      await assert.rejects(() => provider.search({ query: 'x' }), /unparseable body/)
    })
  })

  it('turns an abort into the seam\u2019s cancellation wording, not a failure', async () => {
    const { provider } = buildProvider()
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(() => provider.search({ query: 'x' }, controller.signal), /aborted/)

    await withFetch(async () => { throw new TypeError('fetch failed') }, async () => {
      await assert.rejects(() => provider.search({ query: 'x' }), /request failed: fetch failed/)
    })
  })
})

describe('makeSelectionController', () => {
  /**
   * The DSH 0.3 `web` settings namespace: one volatile `searchProvider` field.
   * `mutate` is revision-fenced exactly as the Host service is, so a test can
   * model concurrent UI edits and retry behavior.
   */
  function webSettings({ searchProvider, revision = 3 } = {}) {
    let value = searchProvider === undefined ? {} : { searchProvider }
    let currentRevision = revision
    const state = { mutations: [] }
    const settings = {
      get value() { return value },
      get revision() { return currentRevision },
      describe() {
        return [
          { ns: 'llm-pi-ai', revision: 1, value: { providers: {} } },
          { ns: 'web', revision: currentRevision, value: { ...value } },
        ]
      },
      async mutate(ns, ops, expected) {
        state.mutations.push({ ns, ops, expected })
        if (ns !== 'web') throw new Error(`unexpected namespace ${ns}`)
        if (expected !== currentRevision) throw Object.assign(new Error('conflict'), { code: 'SETTINGS_CONFLICT' })
        for (const op of ops) {
          assert.deepEqual(op.path, ['searchProvider'])
          if (op.op === 'unset') delete value.searchProvider
          else value = { ...value, searchProvider: op.value }
        }
        currentRevision += 1
      },
    }
    return {
      settings, state,
      bumpRevision() { currentRevision += 1 },
      externalSet(next) { value = next === undefined ? {} : { searchProvider: next } },
    }
  }

  it('takes an unclaimed selection through the public web settings and gives it back', async () => {
    const { settings, state } = webSettings()
    const select = makeSelectionController(settings)
    await select(true)
    assert.equal(settings.value.searchProvider, SEARCH_PROVIDER_ID)
    assert.equal(select.selected(), SEARCH_PROVIDER_ID)
    assert.deepEqual(state.mutations.map((entry) => entry.ns), ['web'])
    assert.equal(state.mutations[0].ops[0].op, 'set')
    await select(false)
    assert.equal('searchProvider' in settings.value, false, 'the previously absent override is unset, not set to undefined')
    assert.equal(select.selected(), undefined)
    assert.equal(state.mutations[1].ops[0].op, 'unset')
  })

  it('displaces a provider the deployment named, then restores it', async () => {
    const { settings } = webSettings({ searchProvider: 'deepseek-official' })
    const select = makeSelectionController(settings)
    await select(true)
    assert.equal(settings.value.searchProvider, SEARCH_PROVIDER_ID)
    await select(false)
    assert.equal(settings.value.searchProvider, 'deepseek-official')
  })

  it('is idempotent while it already owns the selection, and never deletes a choice it did not make', async () => {
    const { settings, state } = webSettings({ searchProvider: SEARCH_PROVIDER_ID })
    const select = makeSelectionController(settings)
    await select(true)
    await select(true)
    assert.equal(settings.value.searchProvider, SEARCH_PROVIDER_ID)
    assert.equal(state.mutations.length, 0, 'the deployment had already selected this provider')
    await select(false)
    assert.equal(settings.value.searchProvider, SEARCH_PROVIDER_ID)
    assert.equal(state.mutations.length, 0)
  })

  it('does not clobber a selection changed while it held the seat', async () => {
    const { settings, state, externalSet } = webSettings()
    const select = makeSelectionController(settings)
    await select(true)
    externalSet('changed-underneath')
    await select(false)
    assert.equal(settings.value.searchProvider, 'changed-underneath')
    assert.equal(state.mutations.length, 1, 'only our original set was written')
  })

  it('respects the official environment override without persisting a redundant selection', async () => {
    const previous = process.env.DSH_WEB_SEARCH_PROVIDER
    process.env.DSH_WEB_SEARCH_PROVIDER = SEARCH_PROVIDER_ID
    try {
      const { settings, state } = webSettings()
      const select = makeSelectionController(settings)
      await select(true)
      assert.equal(select.selected(), SEARCH_PROVIDER_ID)
      assert.equal(state.mutations.length, 0, 'the environment already selected Command Code')
      await select(false)
      assert.equal(state.mutations.length, 0)
      assert.equal('searchProvider' in settings.value, false)
    } finally {
      if (previous === undefined) delete process.env.DSH_WEB_SEARCH_PROVIDER
      else process.env.DSH_WEB_SEARCH_PROVIDER = previous
    }
  })

  it('releasing a seat it never took is a no-op', async () => {
    const { settings, state } = webSettings({ searchProvider: 'other' })
    const select = makeSelectionController(settings)
    await select(false)
    assert.equal(settings.value.searchProvider, 'other')
    assert.equal(state.mutations.length, 0)
  })

  it('retries a revision conflict against fresh state instead of overwriting the winner', async () => {
    const { settings, state, bumpRevision } = webSettings()
    const original = settings.mutate
    let conflicts = 1
    settings.mutate = async (ns, ops, expected) => {
      if (conflicts > 0) {
        conflicts -= 1
        // Another editor moved the shared document revision without changing searchProvider.
        state.mutations.push({ ns, ops, expected, conflicted: true })
        bumpRevision()
        throw Object.assign(new Error('conflict'), { code: 'SETTINGS_CONFLICT' })
      }
      return original(ns, ops, expected)
    }
    const select = makeSelectionController(settings)
    await select(true)
    assert.equal(settings.value.searchProvider, SEARCH_PROVIDER_ID)
    assert.equal(state.mutations.filter((entry) => entry.conflicted).length, 1)
  })

  it('keeps a hold shared when a hot replacement mounts before the old instance finishes disposing', async () => {
    const { settings, state } = webSettings({ searchProvider: 'deepseek-official' })
    const first = makeSelectionController(settings)
    await first(true)
    const second = makeSelectionController(settings)
    await second(true)
    await first.dispose()
    assert.equal(settings.value.searchProvider, SEARCH_PROVIDER_ID, 'the replacement still owns the selection')
    await second.dispose()
    assert.equal(settings.value.searchProvider, 'deepseek-official', 'the original previous selection returns once the last owner unloads')
    assert.equal(state.mutations.length, 2)
  })

  it('reports a refused write without rejecting or corrupting later writes', async () => {
    const { settings } = webSettings()
    const errors = []
    settings.mutate = async () => { throw new Error('settings are read-only') }
    const select = makeSelectionController(settings, { onError: (error) => errors.push(error.message) })
    await select(true)
    assert.deepEqual(errors, ['settings are read-only'])
    assert.equal(select.selected(), undefined)
    await select.dispose()
    assert.equal(errors.length, 1, 'releasing after a failed take does not attempt to restore anything')
  })

  it('does not treat a missing web namespace as writable', async () => {
    const settings = { describe: () => [{ ns: 'llm-pi-ai', revision: 1, value: {} }], mutate: async () => { assert.fail('must not write without a web namespace') } }
    const select = makeSelectionController(settings)
    await select(true)
    assert.equal(select.selected(), undefined)
    await select(false)
  })
})
