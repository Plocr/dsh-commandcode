import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  BRIDGE_PREFIX,
  MAX_BODY_BYTES,
  acquireSharedBridgeRoutes,
  makeBridgeRoutes,
  readJsonBody,
} from '../lib/bridge.js'
import { planDollar } from '../lib/dollar-equivalents.js'

const LLM_PI_AI = 'llm-pi-ai'

/** A request good enough for the guard and the body reader. */
function request(overrides = {}) {
  const { body = '{}', ...rest } = overrides
  const chunks = typeof body === 'string' ? [Buffer.from(body)] : body
  return {
    method: 'POST',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
    ...rest,
  }
}

/** A response that records what was written. */
function response() {
  return {
    statusCode: undefined,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value
    },
    end(text) {
      this.body = text
    },
    get json() {
      return this.body === undefined ? undefined : JSON.parse(this.body)
    },
  }
}

/** The PeerScope shape WebServer hands an admitted route. */
const OWNER = Object.freeze({ principal: { kind: 'owner' } })

/** Drive one route by suffix as an authenticated host request. */
async function call(routes, suffix, req, peer = OWNER) {
  const route = routes.find((entry) => entry.path === `${BRIDGE_PREFIX}${suffix}`)
  assert.ok(route, `no route for ${suffix}`)
  const res = response()
  await route.handler(req, res, peer)
  return res
}

/** The host facts the bridge reads, all stubbed. */
function deps(overrides = {}) {
  const state = {
    settings: {
      writable: true,
      describe: () => [
        {
          ns: LLM_PI_AI,
          revision: 3,
          value: {
            providers: {
              'commandcode-goat-autosync': {
                api: 'openai-completions',
                displayName: 'Command | goat',
                models: [{ id: 'a' }, { id: 'b' }],
              },
            },
          },
        },
      ],
    },
    ...overrides,
  }
  return {
    state,
    config: () => ({ plan: 'goat', targetApiKeyEnv: 'COMMANDCODE_API_KEY', usageBaseURL: 'https://api.commandcode.ai' }),
    settings: () => state.settings,
    targetKeys: () => ({ openai: 'commandcode-goat-autosync', anthropic: 'commandcode-goat-anthropic', responses: 'commandcode-goat-responses' }),
    sync: async () => ({ plan: 'goat', live: 3, counts: { 'commandcode-goat-autosync': 3 }, diagnostics: [] }),
    usage: async () => ({ failures: [], plan: { name: 'GOAT' } }),
    search: () => ({ registered: true, enabled: false, selected: undefined, held: false }),
    keyState: async () => ({ configured: true, source: 'credentials', envName: 'COMMANDCODE_API_KEY' }),
    tiers: () => [
      { plan: 'goat', models: 63, live: 62 },
      { plan: 'pro', models: 77, live: 75 },
      { plan: 'max', models: 85, live: 84 },
    ],
    stale: () => [{ key: 'commandcode-pro-autosync', plan: 'pro', slot: 'openai', models: 72 }],
    subscription: () => ({
      plan: 'goat',
      title: 'GOAT',
      planId: 'individual-goat',
      status: 'active',
      source: 'personal',
      personalPlanId: 'individual-goat',
      organizationPlanId: '',
    }),
    prune: async (plan) => ({ plan: plan ?? 'goat', removed: ['commandcode-pro-autosync'], kept: [], protected: [] }),
  }
}

describe('readJsonBody', () => {
  it('reads an object, and treats an empty body as an empty object', async () => {
    assert.deepEqual(await readJsonBody(request({ body: '{"a":1}' })), { a: 1 })
    assert.deepEqual(await readJsonBody(request({ body: '' })), {})
  })

  it('answers undefined for everything it cannot accept', async () => {
    assert.equal(await readJsonBody(request({ body: '{oops' })), undefined)
    assert.equal(await readJsonBody(request({ body: '[1,2]' })), undefined)
    assert.equal(await readJsonBody(request({ body: 'null' })), undefined)
  })

  it('refuses a body past the limit without buffering all of it', async () => {
    const chunks = [Buffer.alloc(MAX_BODY_BYTES), Buffer.alloc(MAX_BODY_BYTES)]
    assert.equal(await readJsonBody(request({ body: chunks })), undefined)
  })
})

describe('bridge error redaction', () => {
  it('masks token shapes in thrown handler messages before sending them to the browser', async () => {
    const base = deps()
    const routes = makeBridgeRoutes({
      ...base,
      manage: async () => {
        throw new Error('upstream failed Authorization: Bearer secret-token-123456 '
          + 'at https://api.example.test/v1?token=query-secret sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ')
      },
    })
    const res = await call(routes, '/manage', request({ body: '{"action":"state"}' }))
    assert.equal(res.statusCode, 200)
    assert.equal(res.json.ok, false)
    assert.match(res.json.message, /\[redacted\]/)
    for (const leaked of ['secret-token-123456', 'query-secret', 'sk-live-ABCDEFGH']) {
      assert.equal(res.body.includes(leaked), false, leaked)
    }
  })
})

describe('makeBridgeRoutes', () => {
  it('registers one POST route per endpoint', () => {
    const routes = makeBridgeRoutes(deps())
    assert.deepEqual(routes.map((route) => route.path), [
      `${BRIDGE_PREFIX}/describe`,
      `${BRIDGE_PREFIX}/sync`,
      `${BRIDGE_PREFIX}/prune`,
      `${BRIDGE_PREFIX}/usage`,
    ])
    assert.ok(routes.every((route) => route.kind === 'exact'))
    assert.ok(routes.every((route) => route.auth === 'required'))
  })

  it('fails closed when invoked without an authenticated Peer', async () => {
    const routes = makeBridgeRoutes(deps())
    for (const peer of [null, {}]) {
      const res = await call(routes, '/describe', request(), peer)
      assert.equal(res.statusCode, 401)
      assert.equal(res.json.code, 'authentication-required')
    }
    const direct = response()
    await routes[0].handler(request(), direct)
    assert.equal(direct.statusCode, 401)
    assert.equal(direct.json.code, 'authentication-required')
  })

  it('drives the route for a trusted non-loopback authority once WebServer supplies the authenticated Peer', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request({
      headers: { host: 'dsh.example.org', origin: 'https://dsh.example.org', 'sec-fetch-site': 'same-origin' },
    }))
    assert.equal(res.statusCode, 200)
    assert.equal(res.json.ok, true)
  })

  it('checks authentication before the method check', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request({ method: 'GET' }), null)
    assert.equal(res.statusCode, 401)
  })

  it('refuses anything but POST', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request({ method: 'GET' }))
    assert.equal(res.statusCode, 405)
    assert.equal(res.json.code, 'method-not-allowed')
  })

  it('refuses a body it cannot parse', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request({ body: '{oops' }))
    assert.equal(res.statusCode, 400)
    assert.equal(res.json.code, 'malformed-request')
  })

  it('describes the plan, the targets and the credential state', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request())
    assert.equal(res.statusCode, 200)
    const value = res.json.value
    assert.equal(value.plan, 'goat')
    assert.deepEqual(value.plans, ['go', 'goat', 'pro', 'max'])
    assert.equal(value.hasKey, true)
    assert.equal(value.writable, true)
    assert.deepEqual(value.targets.openai, {
      key: 'commandcode-goat-autosync',
      slot: 'openai',
      channel: 'AutoSync',
      api: 'openai-completions',
      created: true,
      models: 2,
      displayName: 'Command | goat',
    })
    // A route that does not exist yet states no protocol: the provider plugin
    // writes that field when it writes the route, and naming one here would
    // describe a route the host has not created.
    assert.deepEqual(value.targets.anthropic, {
      key: 'commandcode-goat-anthropic',
      slot: 'anthropic',
      channel: 'Anthropic',
      api: '',
      created: false,
      models: 0,
      displayName: 'Command | goat · Claude',
    })
    assert.equal(value.search.registered, true)
  })

  it('lists all four selectable tiers with their quota, their page and their state', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request())
    const value = res.json.value
    assert.deepEqual(value.tiers.map((tier) => tier.plan), ['go', 'goat', 'pro', 'max'])
    assert.deepEqual(value.tiers.map((tier) => tier.title), ['Go', 'GOAT', 'Pro', 'Max'])
    const goat = value.tiers.find((tier) => tier.plan === 'goat')
    assert.equal(goat.provider, 'Command | goat')
    assert.equal(goat.docURL, 'https://commandcode.ai/docs/plans/goat')
    const { dollar, ...goatQuota } = goat.variants[0]
    assert.deepEqual(goatQuota, { label: 'GOAT', price: 10, fiveHour: 14, weekly: 35, monthly: 70 })
    // The quota in credits travels beside the vendor's own dollar figures for
    // the same pool: a range across the official model table, quoted with the
    // date it was captured so a reader can judge how fresh it is.
    assert.equal(dollar.pool, 70)
    assert.ok(dollar.min > 0 && dollar.max >= dollar.min, 'a positive, ordered range')
    assert.match(dollar.capturedAt, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(dollar.source, /^https:\/\/commandcode\.ai\/docs\/plans\//)
    assert.equal(goat.models, 63)
    assert.equal(goat.live, 62)
    assert.equal(goat.selected, true)
    assert.equal(goat.subscribed, true)
    assert.equal(goat.source, 'personal')
    assert.deepEqual(goat.routes, ['openai'])
    // Max is sold in two sizes and states both, because nothing in the models
    // endpoint tells them apart. Each size quotes its own column of the
    // vendor's table: 150 credits and 300 credits are priced separately.
    const max = value.tiers.find((tier) => tier.plan === 'max')
    assert.deepEqual(max.variants.map((variant) => variant.label), ['Max 10×', 'Max 20×'])
    assert.deepEqual(max.variants.map((variant) => variant.dollar?.pool), [150, 300])
    assert.equal(max.selected, false)
    assert.equal(max.subscribed, false)
    assert.equal(max.source, null)
  })

  it('offers Go as an experimental tier and still surfaces a leftover Go route as stale', async () => {
    const routes = makeBridgeRoutes({ ...deps(), stale: () => [{ key: 'commandcode-go-autosync', plan: 'go', slot: 'openai', models: 69 }] })
    const value = (await call(routes, '/describe', request())).json.value
    const go = value.tiers.find((tier) => tier.plan === 'go')
    assert.ok(go, 'Go is selectable through the experimental compatibility provider')
    assert.equal(go.title, 'Go')
    assert.equal(go.docURL, 'https://commandcode.ai/docs/plans/go')
    assert.deepEqual(go.variants, [{ label: 'Go', fiveHour: 3, weekly: 6, monthly: 10, dollar: planDollar('go') }],
      'the live Go quota limits carry the official Go Monthly credits range')
    assert.equal(go.selected, false)
    assert.deepEqual(value.stale, [{ key: 'commandcode-go-autosync', plan: 'go', slot: 'openai', models: 69 }])
  })

  it('describes the selected Go tier through its experimental provider target', async () => {
    const routes = makeBridgeRoutes({
      ...deps(),
      config: () => ({ plan: 'go', targetApiKeyEnv: 'COMMANDCODE_API_KEY', usageBaseURL: 'https://api.commandcode.ai' }),
      targetKeys: () => ({ openai: 'commandcode-go-autosync', anthropic: 'commandcode-go-anthropic', responses: 'commandcode-go-responses' }),
      tiers: async () => [{ plan: 'go', provider: 'Command Code Go (Experimental)', models: 70, live: 70, free: null }],
      goTier: () => ({ providerName: 'Command Code Go (Experimental)', registered: true, models: 70 }),
    })
    const value = (await call(routes, '/describe', request())).json.value
    assert.equal(value.plan, 'go')
    assert.deepEqual(value.targets, {
      go: {
        key: 'commandcode-go',
        slot: 'go',
        channel: 'Command Code Go (Experimental)',
        api: 'experimental',
        created: true,
        models: 70,
        displayName: 'Command Code Go (Experimental)',
      },
    })
    const go = value.tiers.find((tier) => tier.plan === 'go')
    assert.equal(go.provider, 'Command Code Go (Experimental)')
    assert.equal(go.models, 70)
    assert.equal(go.live, 70)
    assert.equal(go.selected, true)
  })

  it('reports the tiers of other plans that still have routes, so nothing is a ghost', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/describe', request())
    const value = res.json.value
    assert.deepEqual(value.stale, [{ key: 'commandcode-pro-autosync', plan: 'pro', slot: 'openai', models: 72 }])
    const pro = value.tiers.find((tier) => tier.plan === 'pro')
    assert.deepEqual(pro.routes, ['openai'])
    assert.equal(pro.stale, true)
  })

  it('states the account subscription, and which side of the account it came from', async () => {
    const routes = makeBridgeRoutes(deps())
    const value = (await call(routes, '/describe', request())).json.value
    assert.deepEqual(value.subscription, {
      plan: 'goat',
      title: 'GOAT',
      planId: 'individual-goat',
      status: 'active',
      source: 'personal',
      personalPlanId: 'individual-goat',
      organizationPlanId: '',
    })
  })

  it('omits the subscription rather than inventing one when the account was never read', async () => {
    const routes = makeBridgeRoutes({ ...deps(), subscription: () => undefined })
    const value = (await call(routes, '/describe', request())).json.value
    assert.equal(Object.hasOwn(value, 'subscription'), false)
    assert.ok(value.tiers.every((tier) => tier.subscribed === false))
  })

  it('reports no key rather than failing when the credential does not resolve', async () => {
    const routes = makeBridgeRoutes({ ...deps(), keyState: async () => ({ configured: false, source: 'none', envName: 'COMMANDCODE_API_KEY' }) })
    const res = await call(routes, '/describe', request())
    assert.equal(res.json.value.hasKey, false)
    assert.equal(res.json.value.keySource, 'none')
  })

  it('reports no key rather than failing when resolution throws', async () => {
    const routes = makeBridgeRoutes({ ...deps(), keyState: async () => { throw new Error('no provider') } })
    const res = await call(routes, '/describe', request())
    assert.equal(res.json.value.hasKey, false)
  })

  it('states where the key came from, so the pill cannot contradict the usage panel', async () => {
    const environment = makeBridgeRoutes({ ...deps(), keyState: async () => ({ configured: true, source: 'environment', envName: 'MY_KEY' }) })
    const res = await call(environment, '/describe', request())
    assert.equal(res.json.value.hasKey, true)
    assert.equal(res.json.value.keySource, 'environment')
    assert.equal(res.json.value.apiKeyEnv, 'MY_KEY')
  })

  it('survives a deployment with no settings service at all', async () => {
    const routes = makeBridgeRoutes({ ...deps(), settings: () => undefined })
    const res = await call(routes, '/describe', request())
    assert.equal(res.statusCode, 200)
    assert.equal(res.json.value.writable, false)
    assert.equal(res.json.value.targets.openai.created, false)
  })

  it('returns the sync report as the value', async () => {
    const routes = makeBridgeRoutes(deps())
    const res = await call(routes, '/sync', request({ body: '{"dryRun":true}' }))
    assert.equal(res.json.ok, true)
    assert.equal(res.json.value.live, 3)
  })

  it('sweeps the other tiers on request, and defaults to the selected one', async () => {
    const seen = []
    const routes = makeBridgeRoutes({ ...deps(), prune: async (plan) => { seen.push(plan); return { plan: plan ?? 'goat', removed: [], kept: [], protected: [] } } })
    const bare = await call(routes, '/prune', request())
    assert.equal(bare.json.ok, true)
    const named = await call(routes, '/prune', request({ body: '{"plan":"max"}' }))
    assert.equal(named.json.value.plan, 'max')
    assert.deepEqual(seen, [undefined, 'max'])
  })

  it('answers a prune it cannot do with a coded failure rather than a crash', async () => {
    const { prune, ...rest } = deps()
    const routes = makeBridgeRoutes(rest)
    const res = await call(routes, '/prune', request())
    assert.equal(res.statusCode, 200)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.code, 'unsupported')
  })

  it('turns a coded failure into a 200 the card can read', async () => {
    const routes = makeBridgeRoutes({
      ...deps(),
      sync: async () => { throw Object.assign(new Error('nothing to write'), { code: 'nothing-to-write' }) },
    })
    const res = await call(routes, '/sync', request())
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.json, { ok: false, code: 'nothing-to-write', message: 'nothing to write' })
  })

  it('reports an uncoded throw as an internal failure', async () => {
    const routes = makeBridgeRoutes({ ...deps(), sync: async () => { throw 'plain string' } })
    const res = await call(routes, '/sync', request())
    assert.deepEqual(res.json, { ok: false, code: 'internal', message: 'plain string' })
  })

  it('forwards a usage base override and defaults it away', async () => {
    const seen = []
    const routes = makeBridgeRoutes({ ...deps(), usage: async (base) => { seen.push(base); return { failures: [] } } })
    await call(routes, '/usage', request({ body: '{"baseURL":"https://proxy.test"}' }))
    await call(routes, '/usage', request({ body: '{"baseURL":"   "}' }))
    await call(routes, '/usage', request())
    assert.deepEqual(seen, ['https://proxy.test', undefined, undefined])
  })

  it('attaches the vendor dollar table to the usage report', async () => {
    const routes = makeBridgeRoutes(deps())
    const value = (await call(routes, '/usage', request())).json.value
    // The report names no subscription, so the table follows the tier this
    // plugin writes — the pool the card is about to convert against.
    assert.equal(value.plan.name, 'GOAT')
    assert.equal(value.dollar.pool, 70)
    assert.ok(value.dollar.min > 0 && value.dollar.max >= value.dollar.min)
    assert.match(value.dollar.capturedAt, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(value.dollar.source, /^https:\/\/commandcode\.ai\/docs\/plans\//)
  })

  it('prices the usage report against the account plan when the report states one', async () => {
    const routes = makeBridgeRoutes({ ...deps(), usage: async () => ({ subscription: { plan: 'pro' } }) })
    const value = (await call(routes, '/usage', request())).json.value
    assert.equal(value.dollar.pool, 80)
  })

  it('leaves the report untouched when this build has no table to quote', async () => {
    const routes = makeBridgeRoutes({ ...deps(), config: () => ({ plan: 'enterprise' }) })
    const value = (await call(routes, '/usage', request())).json.value
    assert.deepEqual(value, { failures: [], plan: { name: 'GOAT' } })
  })
})

describe('shared bridge registration', () => {
  it('registers one route table across owners and dispatches to the current owner until the last release', async () => {
    const registered = []
    const webServer = {
      register(route) {
        if (registered.some((entry) => entry.path === route.path)) throw new Error(`duplicate route ${route.path}`)
        registered.push(route)
        return () => {
          const index = registered.indexOf(route)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    }
    const calls = []
    const path = `${BRIDGE_PREFIX}/describe`
    const routesA = [{ kind: 'exact', path, auth: 'required', handler: () => { calls.push('A') } }]
    const routesB = [{ kind: 'exact', path, auth: 'required', handler: () => { calls.push('B') } }]
    const releaseA = acquireSharedBridgeRoutes(webServer, routesA)
    const releaseB = acquireSharedBridgeRoutes(webServer, routesB)
    assert.equal(registered.length, 1)
    assert.equal(registered[0].path, path)
    await registered[0].handler({}, {}, {})
    assert.deepEqual(calls, ['A'])
    releaseA()
    assert.equal(registered.length, 1, 'the second owner keeps the route table alive')
    await registered[0].handler({}, {}, {})
    assert.deepEqual(calls, ['A', 'B'])
    releaseB()
    assert.equal(registered.length, 0)
  })

  it('rolls back the already registered leading routes when a later register throws', () => {
    const registered = []
    let attempts = 0
    const webServer = {
      register(route) {
        attempts += 1
        if (attempts === 3) throw new Error('third route refused')
        registered.push(route.path)
        return () => {
          const index = registered.indexOf(route.path)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    }
    const routes = ['describe', 'usage', 'manage'].map((tail) => ({
      kind: 'exact', path: `${BRIDGE_PREFIX}/${tail}`, auth: 'required', handler: () => {},
    }))
    assert.throws(() => acquireSharedBridgeRoutes(webServer, routes), /third route refused/)
    assert.equal(attempts, 3)
    assert.deepEqual(registered, [], 'the first two registrations were released in reverse order')
    // A clean retry is not poisoned by the failed shared-host entry.
    const later = []
    const retrying = { register(route) { later.push(route.path); return () => { later.pop() } } }
    const release = acquireSharedBridgeRoutes(retrying, routes.slice(0, 1))
    assert.deepEqual(later, [`${BRIDGE_PREFIX}/describe`])
    release()
    assert.deepEqual(later, [])
  })
})
