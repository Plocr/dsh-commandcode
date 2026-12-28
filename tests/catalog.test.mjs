import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildEntries,
  dealLabel,
  fetchCatalog,
  fetchModelList,
  isFreeModel,
  parseCatalogPayload,
  parseModelListPayload,
  planCatalogSummary,
  providerKey,
  requiresAdaptiveThinking,
  routeBaseURL,
  routeForModel,
  routeProtocol,
  slugify,
  tierAvailability,
  tierCounts,
} from '../lib/catalog.js'

/** Build a page in the shape the plan page actually serves. */
function rscPage(chunks) {
  return chunks
    .map((chunk) => `self.__next_f.push([1,"${chunk.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"])`)
    .join('\n')
}

const CATALOG_ENTRY = (overrides) => ({
  slug: 'model-one',
  id: 'vendor/model-one',
  name: 'Model One',
  vendor: 'Vendor',
  contextWindow: 200000,
  reasoning: true,
  vision: true,
  minPlanName: 'Go',
  caps: { text: true, vision: true, reasoning: true },
  ...overrides,
})

describe('parseModelListPayload', () => {
  it('normalizes the documented shape', () => {
    const models = parseModelListPayload({
      data: [
        { id: 'a/b', name: 'B', context_length: 1000, supported_endpoints: ['/chat/completions'] },
        { id: 'c/d', context_length: 2000 },
      ],
    })
    assert.deepEqual(models, [
      { id: 'a/b', name: 'B', contextWindow: 1000, supportedEndpoints: ['/chat/completions'] },
      { id: 'c/d', name: 'c/d', contextWindow: 2000 },
    ])
  })

  it('drops entries without an id and de-duplicates', () => {
    const models = parseModelListPayload({ data: [{ name: 'x' }, { id: 'a/b' }, { id: 'a/b' }, { id: '   ' }] })
    assert.deepEqual(models.map((model) => model.id), ['a/b'])
  })

  it('rejects a body that is not the documented envelope', () => {
    assert.throws(() => parseModelListPayload({ models: [] }), /expected \{ data: \[\.\.\.\] \}/)
  })

  it('ignores a context length that is not a positive number', () => {
    const [model] = parseModelListPayload({ data: [{ id: 'a', context_length: 0 }] })
    assert.equal('contextWindow' in model, false)
  })

  it('reads additive output-limit, modality and reasoning metadata when the API starts sending it', () => {
    const [model] = parseModelListPayload({
      data: [{
        id: 'gpt-future', name: 'GPT Future', context_length: 400000,
        supported_endpoints: ['/chat/completions', '/responses'],
        max_output_tokens: 64000, reasoning: false, modalities: { input: ['text', 'image', 'audio'] },
      }],
    })
    assert.equal(model.contextWindow, 400000)
    assert.equal(model.maxTokens, 64000)
    assert.deepEqual(model.input, ['text', 'image'])
    assert.equal(model.reasoning, false)
    const [bad] = parseModelListPayload({ data: [{ id: 'x', max_output_tokens: -1, modalities: { input: [] } }] })
    assert.equal('maxTokens' in bad, false)
    assert.equal('input' in bad, false)
  })
})

describe('parseCatalogPayload', () => {
  it('reads the array out of the RSC payload', () => {
    const catalog = [CATALOG_ENTRY(), CATALOG_ENTRY({ id: 'vendor/two', slug: 'two', minPlanName: 'Pro' })]
    const page = rscPage(['prefix ', JSON.stringify(catalog), ' trailing [not json]'])
    const parsed = parseCatalogPayload(page)
    assert.equal(parsed.length, 2)
    assert.equal(parsed[0].id, 'vendor/model-one')
    assert.equal(parsed[1].minPlanName, 'Pro')
  })

  it('joins fragments split across chunk boundaries', () => {
    const catalog = [CATALOG_ENTRY()]
    const json = JSON.stringify(catalog)
    const page = rscPage([json.slice(0, 10), json.slice(10)])
    assert.equal(parseCatalogPayload(page)[0].id, 'vendor/model-one')
  })

  it('turns the "$undefined" placeholder into null', () => {
    const page = rscPage([`[{"slug":"a","outputCost":0,"deal":"$undefined"}]`])
    assert.equal(parseCatalogPayload(page)[0].deal, null)
  })

  it('stops at the end of the array rather than the end of the payload', () => {
    const page = rscPage([`[{"slug":"a"}]\n[{"slug":"b"}]`])
    assert.deepEqual(parseCatalogPayload(page), [{ slug: 'a' }])
  })

  it('fails loudly when the payload is missing', () => {
    assert.throws(() => parseCatalogPayload('<html></html>'), /no RSC payload/)
    assert.throws(() => parseCatalogPayload(rscPage(['nothing here'])), /no model catalog array/)
    assert.throws(() => parseCatalogPayload(rscPage(['[{"slug":"a"}'])), /unterminated/)
  })
})

describe('routeForModel', () => {
  it('prefers the endpoints the gateway states', () => {
    assert.equal(routeForModel({ id: 'x', supportedEndpoints: ['/messages'] }), 'anthropic')
    assert.equal(routeForModel({ id: 'x', supportedEndpoints: ['/chat/completions'] }), 'openai')
    assert.equal(routeForModel({ id: 'x', supportedEndpoints: ['/responses'] }), 'responses')
  })

  it('prefers chat when a model answers on several endpoints', () => {
    assert.equal(routeForModel({ id: 'x', supportedEndpoints: ['/messages', '/chat/completions'] }), 'openai')
    assert.equal(routeForModel({ id: 'x', supportedEndpoints: ['/responses', '/chat/completions'] }), 'openai')
  })

  it('falls back to the vendor and the id prefix when the field is absent', () => {
    assert.equal(routeForModel({ id: 'claude-sonnet-5' }), 'anthropic')
    assert.equal(routeForModel({ id: 'x' }, { vendor: 'Anthropic' }), 'anthropic')
    assert.equal(routeForModel({ id: 'x' }, { vendor: 'DeepSeek' }), 'openai')
  })

  it('matches the official Command Code provider route selection for current families', () => {
    assert.equal(routeForModel({ id: 'gpt-5.5', supportedEndpoints: ['/chat/completions', '/responses'] }), 'responses')
    assert.equal(routeForModel({ id: 'gpt-5.4-mini', supportedEndpoints: ['/responses', '/chat/completions'] }), 'responses')
    assert.equal(routeForModel({ id: 'claude-sonnet-5-5', supportedEndpoints: ['/messages'] }), 'anthropic')
    assert.equal(routeForModel({ id: 'deepseek/deepseek-v4-flash', supportedEndpoints: ['/chat/completions', '/responses', '/messages'] }), 'openai')
    assert.equal(routeForModel({ id: 'z-ai/glm-5.3-flash', supportedEndpoints: ['/chat/completions', '/messages'] }), 'openai')
    assert.equal(routeForModel({ id: 'google/gemini-4-argon', supportedEndpoints: ['/chat/completions', '/responses'] }), 'openai')
    assert.equal(routeForModel({ id: 'new/only-messages', supportedEndpoints: ['/messages'] }), 'anthropic')
    assert.equal(routeForModel({ id: 'new/only-responses', supportedEndpoints: ['/responses'] }), 'responses')
    assert.equal(routeForModel({ id: 'gpt-no-endpoints' }), 'responses')
  })

  it('maps every route to a protocol the provider plugin declares', () => {
    assert.equal(routeProtocol('openai'), 'openai-completions')
    assert.equal(routeProtocol('anthropic'), 'anthropic-messages')
    assert.equal(routeProtocol('responses'), 'openai-responses')
    assert.throws(() => routeProtocol('nope'), /unknown route/)
    assert.throws(() => providerKey('goat', 'nope'), /unknown route/)
  })

  it('names providers after the tier and the route', () => {
    assert.equal(providerKey('goat', 'openai'), 'commandcode-goat-autosync')
    assert.equal(providerKey('pro', 'anthropic'), 'commandcode-pro-anthropic')
    assert.equal(providerKey('max', 'responses'), 'commandcode-max-responses')
  })
})

describe('routeBaseURL', () => {
  // The Anthropic client appends `/v1/messages` to whatever base it is given.
  // Handed the same versioned base the OpenAI-shaped routes need, it asks for
  // `…/provider/v1/v1/messages`, which the gateway answers with
  // "404 Not found. Check the docs for available routes." — so the Claude route
  // read as configured while every Claude model was unusable.
  it('drops the version segment the Anthropic client adds itself', () => {
    assert.equal(routeBaseURL('anthropic', 'https://api.commandcode.ai/provider/v1'), 'https://api.commandcode.ai/provider')
    assert.equal(routeBaseURL('anthropic', 'https://api.anthropic.com/v1'), 'https://api.anthropic.com')
  })

  it('leaves the OpenAI-shaped routes on their versioned base', () => {
    assert.equal(routeBaseURL('openai', 'https://api.commandcode.ai/provider/v1'), 'https://api.commandcode.ai/provider/v1')
    assert.equal(routeBaseURL('responses', 'https://api.commandcode.ai/provider/v1'), 'https://api.commandcode.ai/provider/v1')
  })

  it('is idempotent and tolerant of a trailing slash', () => {
    const once = routeBaseURL('anthropic', 'https://api.commandcode.ai/provider/v1')
    assert.equal(routeBaseURL('anthropic', once), once)
    assert.equal(routeBaseURL('anthropic', 'https://api.commandcode.ai/provider/v1/'), once)
    assert.equal(routeBaseURL('openai', 'https://gateway.test/v1/'), 'https://gateway.test/v1')
  })

  it('touches only that exact segment', () => {
    // A gateway mounted at another version, or at a bare root, is the operator's
    // decision and must survive: only `/v1` is the Anthropic client's own.
    assert.equal(routeBaseURL('anthropic', 'https://gateway.test/v2'), 'https://gateway.test/v2')
    assert.equal(routeBaseURL('anthropic', 'https://gateway.test/provider'), 'https://gateway.test/provider')
    assert.equal(routeBaseURL('anthropic', 'https://gateway.test/api/v1'), 'https://gateway.test/api')
    assert.equal(routeBaseURL('anthropic', ''), '')
    assert.throws(() => routeBaseURL('nope', 'https://gateway.test'), /unknown route/)
  })
})

describe('buildEntries', () => {
  const apiList = [
    { id: 'vendor/model-one', name: 'Model One', contextWindow: 200000, supportedEndpoints: ['/chat/completions'] },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', contextWindow: 1000000, supportedEndpoints: ['/messages'] },
    { id: 'vendor/pro-only', name: 'Pro Only', contextWindow: 500000, supportedEndpoints: ['/chat/completions'] },
    { id: 'vendor/top-tier', name: 'Top Tier', contextWindow: 900000, supportedEndpoints: ['/chat/completions'] },
  ]
  const catalog = [
    CATALOG_ENTRY(),
    CATALOG_ENTRY({ id: 'claude-sonnet-5', slug: 'claude-sonnet-5', name: 'Claude Sonnet 5', vendor: 'Anthropic', minPlanName: 'Pro' }),
    CATALOG_ENTRY({ id: 'vendor/pro-only', slug: 'pro-only', name: 'Pro Only', minPlanName: 'Pro' }),
    CATALOG_ENTRY({ id: 'vendor/top-tier', slug: 'top-tier', name: 'Top Tier', minPlanName: 'Max' }),
  ]

  it('splits routes and filters by the cumulative tier', () => {
    const goat = buildEntries({ apiList, catalog, plan: 'goat' })
    assert.deepEqual(goat.routes.openai.map((entry) => entry.id), ['vendor/model-one'])
    assert.deepEqual(goat.routes.anthropic, [])
    assert.deepEqual(goat.routes.responses, [])

    const pro = buildEntries({ apiList, catalog, plan: 'pro' })
    assert.deepEqual(pro.routes.openai.map((entry) => entry.id), ['vendor/model-one', 'vendor/pro-only'])
    assert.deepEqual(pro.routes.anthropic.map((entry) => entry.id), ['claude-sonnet-5'])

    const max = buildEntries({ apiList, catalog, plan: 'max' })
    assert.deepEqual(max.routes.openai.map((entry) => entry.id), ['vendor/model-one', 'vendor/pro-only', 'vendor/top-tier'])
  })

  it('refuses the retired Go tier instead of publishing models it could never use', () => {
    // Third-party harness calls on Go are rejected upstream. A stale config or
    // programmatic caller must not fall through to publishing every model.
    const go = buildEntries({ apiList, catalog, plan: 'go' })
    assert.deepEqual(go.routes.openai, [])
    assert.deepEqual(go.routes.anthropic, [])
    assert.deepEqual(go.routes.responses, [])
    assert.match(go.diagnostics.join(' '), /"go" is not supported by this build; no models were published/)
  })

  it('states, per protocol, what the vendor serves and what was written', () => {
    // The card has to explain an absent channel, and the two reasons for one are
    // only distinguishable from these counts: nothing advertises the endpoint,
    // or models advertise it and every one of them prefers another channel.
    const { channels } = buildEntries({ apiList, catalog, plan: 'goat' })
    assert.deepEqual(channels, {
      openai: { endpoint: '/chat/completions', advertised: 3, assigned: 1 },
      anthropic: { endpoint: '/messages', advertised: 1, assigned: 0 },
      responses: { endpoint: '/responses', advertised: 0, assigned: 0 },
    })
  })

  it('does not blame the tier for a channel the vendor serves nothing on', () => {
    // `advertised` counts the live list, not the tier: a model filtered out by
    // the plan still proves the endpoint exists, which is exactly what the
    // reader needs to know before being told to buy a bigger subscription.
    const goat = buildEntries({ apiList, catalog, plan: 'goat' })
    assert.equal(goat.channels.anthropic.advertised, 1, 'the Pro-tier Claude model still advertises /messages')
    assert.equal(goat.channels.anthropic.assigned, 0)
    assert.equal(goat.channels.openai.assigned, 1)
  })

  it('states capabilities the catalog actually declares', () => {
    const { routes } = buildEntries({ apiList, catalog, plan: 'goat' })
    const [model] = routes.openai
    assert.deepEqual(model.input, ['text', 'image'])
    assert.deepEqual(model.reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'high' })
    assert.equal(model.name, 'Model One')
    assert.equal(model.contextWindow, 200000)
  })

  it('blocks reasoning parameters the catalog says a model cannot take', () => {
    const silent = [CATALOG_ENTRY({ reasoning: false, vision: false, caps: { text: true, vision: false, reasoning: false } })]
    const { routes } = buildEntries({
      apiList: [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }],
      catalog: silent,
      plan: 'goat',
    })
    assert.equal(routes.openai[0].reasoningEfforts, false)
    assert.deepEqual(routes.openai[0].input, ['text'])
  })

  it('offers Max on every extended reasoning model and degrades unsupported native Max to High on the wire', () => {
    const { routes } = buildEntries({ apiList, catalog, plan: 'goat' })
    // Chat Completions has no explicit "off" wire value: omitting it keeps DSH's
    // provider-default entry, which sends no reasoning_effort field.
    assert.deepEqual(routes.openai[0].reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'high' })
    // Messages/Responses do have an explicit disable form, so Off stays listed.
    const pro = buildEntries({ apiList, catalog, plan: 'pro' })
    assert.deepEqual(pro.routes.anthropic[0].reasoningEfforts, { off: null, low: 'low', medium: 'medium', high: 'high', max: 'max' })
    const responses = buildEntries({
      apiList: [{ id: 'gpt-5.6-sol', name: 'GPT 5.6 Sol', supportedEndpoints: ['/responses'] }],
      catalog: [CATALOG_ENTRY({ id: 'gpt-5.6-sol', slug: 'gpt-5-6-sol', name: 'GPT 5.6 Sol', vendor: 'OpenAI' })],
      plan: 'goat',
    })
    assert.deepEqual(responses.routes.responses[0].reasoningEfforts, { off: null, low: 'low', medium: 'medium', high: 'high', max: 'max' })
    const nonAdaptive = buildEntries({
      apiList: [{ id: 'claude-legacy-3', name: 'Legacy', supportedEndpoints: ['/messages'] }],
      catalog: [CATALOG_ENTRY({ id: 'claude-legacy-3', slug: 'claude-legacy-3', name: 'Legacy', vendor: 'Anthropic' })],
      plan: 'pro',
    })
    assert.equal(nonAdaptive.routes.anthropic[0].reasoningEfforts.max, 'high', 'older Claude thinking budgets fall back to High when Max is selected')
    const olderGpt = buildEntries({
      apiList: [{ id: 'gpt-5.5', name: 'GPT 5.5', supportedEndpoints: ['/responses'] }],
      catalog: [CATALOG_ENTRY({ id: 'gpt-5.5', slug: 'gpt-5-5', name: 'GPT 5.5', vendor: 'OpenAI' })],
      plan: 'pro',
    })
    assert.equal(olderGpt.routes.responses[0].reasoningEfforts.max, 'high', 'older GPT Responses models degrade Max to High')
    // The concrete model the user reported: DeepSeek on Chat Completions now
    // exposes Max as a high-fallback choice rather than hiding it.
    const deepseek = buildEntries({
      apiList: [{ id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', supportedEndpoints: ['/chat/completions'] }],
      catalog: [CATALOG_ENTRY({ id: 'deepseek/deepseek-v4.1-flash', slug: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash', vendor: 'DeepSeek' })],
      plan: 'goat',
    })
    assert.equal(deepseek.routes.openai[0].reasoningEfforts.max, 'high', 'DeepSeek shows Max and safely downgrades its wire value to High')
    const nativeClaude = buildEntries({ apiList, catalog, plan: 'pro' }).routes.anthropic[0]
    assert.equal(nativeClaude.reasoningEfforts.max, 'max', 'adaptive Claude receives the native max effort')
    // The old two-level map remains available for deployments that want it.
    const legacy = buildEntries({ apiList, catalog, plan: 'goat', includeReasoningEfforts: false })
    assert.deepEqual(legacy.routes.openai[0].reasoningEfforts, { off: null, medium: 'medium' })
  })

  it('marks a model the vendor has put on a deal, in its name', () => {
    // The name is the only field a model picker shows — one line per model — so
    // it is the only place a reader can see, at the moment of choosing, that a
    // model costs nothing. The vendor states it structurally; the label is
    // passed through verbatim because it is already written for a reader and it
    // is the only wording that covers a partial discount honestly.
    const free = [CATALOG_ENTRY({ deal: { label: 'Free', free: true, discountPercent: 100, term: 'while the stealth preview lasts' } })]
    const freeEntries = buildEntries({
      apiList: [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }],
      catalog: free,
      plan: 'goat',
    })
    assert.equal(freeEntries.routes.openai[0].name, 'Model One · Free')

    const discounted = [CATALOG_ENTRY({ deal: { label: '99% off', free: false, discountPercent: 99 } })]
    const discountedEntries = buildEntries({
      apiList: [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }],
      catalog: discounted,
      plan: 'goat',
    })
    assert.equal(discountedEntries.routes.openai[0].name, 'Model One · 99% off')

    // No deal, or a deal that states no label: the name is left exactly as the
    // vendor wrote it rather than gaining a marker this module made up.
    for (const entry of [CATALOG_ENTRY({ deal: null }), CATALOG_ENTRY({ deal: {} }), CATALOG_ENTRY({ deal: { discountPercent: 10 } })]) {
      const { routes } = buildEntries({
        apiList: [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }],
        catalog: [entry],
        plan: 'goat',
      })
      assert.equal(routes.openai[0].name, 'Model One')
    }
  })

  it('caps the published window when the deployment says the route serves less', () => {
    // A gateway can refuse well below the model's own ceiling, and DSH compacts
    // at a fraction of whatever this number says — so over-claiming it does not
    // buy a longer conversation, it buys a rejected request instead of a summary.
    const windowed = [{ id: 'vendor/model-one', name: 'Model One', contextWindow: 1_000_000, supportedEndpoints: ['/chat/completions'] }]
    const plain = buildEntries({ apiList: windowed, catalog, plan: 'goat' })
    assert.equal(plain.routes.openai[0].contextWindow, 1_000_000, 'the vendor number passes through untouched by default')

    const capped = buildEntries({ apiList: windowed, catalog, plan: 'goat', maxContextWindow: 128_000 })
    assert.equal(capped.routes.openai[0].contextWindow, 128_000)

    // A cap above what the vendor states changes nothing, and 0 means "no cap".
    assert.equal(buildEntries({ apiList: windowed, catalog, plan: 'goat', maxContextWindow: 4_000_000 }).routes.openai[0].contextWindow, 1_000_000)
    assert.equal(buildEntries({ apiList: windowed, catalog, plan: 'goat', maxContextWindow: 0 }).routes.openai[0].contextWindow, 1_000_000)

    // A model the vendor gives a smaller window keeps it.
    const small = [{ id: 'vendor/model-one', name: 'Model One', contextWindow: 32_000, supportedEndpoints: ['/chat/completions'] }]
    assert.equal(buildEntries({ apiList: small, catalog, plan: 'goat', maxContextWindow: 128_000 }).routes.openai[0].contextWindow, 32_000)
  })

  it('reads the deal the way it reads every other capability: absent means unstated', () => {
    assert.equal(dealLabel(CATALOG_ENTRY({ deal: { label: 'Free', free: true } })), 'Free')
    // A free flag with no label still gets the vendor's own word for it.
    assert.equal(dealLabel(CATALOG_ENTRY({ deal: { free: true } })), 'Free')
    // A label with no free flag is a discount, and is not called free.
    assert.equal(isFreeModel(CATALOG_ENTRY({ deal: { label: '50% off', free: false } })), false)
    assert.equal(dealLabel(CATALOG_ENTRY({ deal: null })), undefined)
    assert.equal(dealLabel(CATALOG_ENTRY({})), undefined)
    assert.equal(dealLabel(undefined), undefined)
    assert.equal(isFreeModel(undefined), false)
  })

  it('uses the official family fallback when the catalog is silent and still honours a stated false', () => {
    // Official Command Code pi provider assumes reasoning until the catalog or
    // API states otherwise, and gives Claude/GPT/Google image input. A model
    // outside those families stays text-only.
    const undeclared = [CATALOG_ENTRY({ reasoning: undefined, vision: undefined, caps: { text: true } })]
    const { routes } = buildEntries({
      apiList: [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }],
      catalog: undeclared,
      plan: 'goat',
    })
    assert.deepEqual(routes.openai[0].reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'high' })
    assert.deepEqual(routes.openai[0].input, ['text'])

    // A `caps`-only answer is still an answer, in both directions.
    const capsOnly = [CATALOG_ENTRY({ reasoning: undefined, caps: { text: true, reasoning: false } })]
    const off = buildEntries({
      apiList: [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }],
      catalog: capsOnly,
      plan: 'goat',
    })
    assert.equal(off.routes.openai[0].reasoningEfforts, false)

    const unknownVision = buildEntries({
      apiList: [{ id: 'google/gemini-future', supportedEndpoints: ['/chat/completions'] }],
      catalog: [],
      plan: 'goat',
    })
    assert.deepEqual(unknownVision.routes.openai[0].input, ['text', 'image'])
    assert.deepEqual(unknownVision.routes.openai[0].reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'high' })
  })

  it('maps GPT and Claude families to the official latest pi protocols with the required compat flags', () => {
    const apiList = [
      { id: 'gpt-5.5', name: 'GPT-5.5', context_length: 400000, supportedEndpoints: ['/chat/completions', '/responses'] },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', context_length: 1000000, supportedEndpoints: ['/messages'] },
      { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', context_length: 200000, supportedEndpoints: ['/messages'] },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', context_length: 1000000, supportedEndpoints: ['/messages'] },
      { id: 'deepseek/deepseek-v4-flash', name: 'DeepSeek V4 Flash', context_length: 1000000, supportedEndpoints: ['/chat/completions', '/responses', '/messages'] },
    ]
    const catalog = [
      CATALOG_ENTRY({ id: 'gpt-5.5', slug: 'gpt-5-5', name: 'GPT-5.5', vendor: 'OpenAI', reasoning: true, vision: true }),
      CATALOG_ENTRY({ id: 'claude-sonnet-5-5', slug: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', vendor: 'Anthropic', reasoning: true, vision: true }),
      CATALOG_ENTRY({ id: 'claude-haiku-4-5', slug: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', vendor: 'Anthropic', reasoning: true, vision: true }),
      CATALOG_ENTRY({ id: 'claude-haiku-5-5', slug: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', vendor: 'Anthropic', reasoning: true, vision: true }),
      CATALOG_ENTRY({ id: 'deepseek/deepseek-v4-flash', slug: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', vendor: 'DeepSeek', reasoning: true, vision: false }),
    ]
    const { routes } = buildEntries({ apiList, catalog, plan: 'max' })
    assert.deepEqual(routes.responses.map((entry) => entry.id), ['gpt-5.5'])
    assert.deepEqual(routes.anthropic.map((entry) => entry.id).sort(), ['claude-haiku-4-5', 'claude-haiku-5-5', 'claude-sonnet-5-5'])
    assert.deepEqual(routes.openai.map((entry) => entry.id), ['deepseek/deepseek-v4-flash'])
    const sonnet = routes.anthropic.find((entry) => entry.id === 'claude-sonnet-5-5')
    const haiku = routes.anthropic.find((entry) => entry.id === 'claude-haiku-4-5')
    const haiku55 = routes.anthropic.find((entry) => entry.id === 'claude-haiku-5-5')
    assert.deepEqual(sonnet.compat, { forceAdaptiveThinking: true }, 'Sonnet 5.5 needs adaptive thinking')
    assert.equal('compat' in haiku, false, 'Haiku 4.5 still uses the budget form')
    assert.deepEqual(haiku55.compat, { forceAdaptiveThinking: true }, 'Haiku 5+ uses adaptive thinking like the installed pi-ai catalog says')
    assert.equal('compat' in routes.responses[0], false)
    assert.equal('compat' in routes.openai[0], false)
  })

  it('prefers additive API capability metadata over vendor guesses and carries known output limits', () => {
    const apiList = [{
      id: 'vendor/new-model', name: 'New Model', context_length: 128000, maxTokens: 16384,
      input: ['text'], reasoning: false, supportedEndpoints: ['/chat/completions'],
    }]
    const catalog = [CATALOG_ENTRY({ id: 'vendor/new-model', slug: 'new-model', reasoning: true, vision: true })]
    const { routes } = buildEntries({ apiList, catalog, plan: 'max' })
    assert.equal(routes.openai[0].maxTokens, 16384)
    assert.equal(routes.openai[0].reasoningEfforts, false)
    assert.deepEqual(routes.openai[0].input, ['text'])
  })

  it('recognises the Claude generations that require adaptive thinking', () => {
    for (const id of ['claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-5-6', 'claude-fable-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-mythos-5']) {
      assert.equal(requiresAdaptiveThinking(id), true, id)
    }
    for (const id of ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-5', 'claude-3-7-sonnet', 'gpt-5.5']) {
      assert.equal(requiresAdaptiveThinking(id), false, id)
    }
  })

  it('takes the catalog capability over a renamed id, by slug or by name', () => {
    const renamed = [{ id: 'vendor/model-1', name: 'Model One', supportedEndpoints: ['/chat/completions'] }]
    const { routes } = buildEntries({ apiList: renamed, catalog, plan: 'goat' })
    assert.deepEqual(routes.openai[0].input, ['text', 'image'])
  })

  it('applies the catalog vision capability consistently across openai, anthropic and responses routes', () => {
    for (const [endpoint, route] of [['/chat/completions', 'openai'], ['/messages', 'anthropic'], ['/responses', 'responses']]) {
      const vision = CATALOG_ENTRY({ id: 'vendor/a-vision', slug: 'a-vision', name: 'Vision', vision: true,
        caps: { text: true, vision: true } })
      const textOnly = CATALOG_ENTRY({ id: 'vendor/b-text', slug: 'b-text', name: 'Text', vision: false,
        caps: { text: true, vision: false } })
      const result = buildEntries({
        apiList: [
          { id: 'vendor/a-vision', name: 'Vision', supportedEndpoints: [endpoint] },
          { id: 'vendor/b-text', name: 'Text', supportedEndpoints: [endpoint] },
        ],
        catalog: [vision, textOnly], plan: 'goat',
      })
      assert.deepEqual(result.routes[route].map((model) => model.id), ['vendor/a-vision', 'vendor/b-text'], endpoint)
      assert.deepEqual(result.routes[route][0].input, ['text', 'image'], endpoint)
      assert.deepEqual(result.routes[route][1].input, ['text'], endpoint)
    }
  })

  it('falls back to a unique display name when same-id catalog snapshots make the id ambiguous (issue #5)', () => {
    // A dated snapshot and the "(latest)" alias both point at the same API id.
    // They are not byte-identical, so the id index is ambiguous; the live
    // model's unique display name still resolves the row that describes it.
    const id = 'deepseek/deepseek-v4.1-flash'
    const duplicateIdCatalog = [
      CATALOG_ENTRY({
        id, slug: 'deepseek-v4-1-flash-1214', name: 'DeepSeek V4.1 Flash 1214',
        minPlanName: 'Max', vision: false, reasoning: false, caps: { text: true, vision: false, reasoning: false },
      }),
      CATALOG_ENTRY({
        id, slug: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash (latest)',
        minPlanName: 'GOAT', vision: true, reasoning: true, caps: { text: true, vision: true, reasoning: true },
      }),
    ]
    const listed = [{
      id, name: 'DeepSeek V4.1 Flash (latest)', contextWindow: 128000,
      supportedEndpoints: ['/chat/completions', '/responses', '/messages'],
    }]
    const result = buildEntries({ apiList: listed, catalog: duplicateIdCatalog, plan: 'goat', includeReasoningEfforts: true })
    assert.deepEqual(result.routes.openai.map((model) => model.id), [id])
    assert.deepEqual(result.routes.openai[0].input, ['text', 'image'])
    assert.equal(result.routes.openai[0].name, 'DeepSeek V4.1 Flash (latest)')
    assert.deepEqual(result.routes.openai[0].reasoningEfforts, { low: 'low', medium: 'medium', high: 'high', max: 'high' })
    assert.equal(result.diagnostics.some((message) => message.includes('ambiguous')), false)
    assert.equal(result.diagnostics.some((message) => message.includes('not in the capability catalog')), false)
  })

  it('still leaves a model unpublished when the id and every fallback name are ambiguous', () => {
    const ambiguous = [
      CATALOG_ENTRY({ id: 'first', slug: 'first', name: 'Shared', vision: true }),
      CATALOG_ENTRY({ id: 'second', slug: 'second', name: 'Shared', vision: false }),
    ]
    const result = buildEntries({ apiList: [{ id: 'renamed', name: 'Shared' }], catalog: ambiguous })
    assert.deepEqual(result.routes.openai, [])
    assert.ok(result.diagnostics.some((message) => message.includes('ambiguous')))
  })

  it('never lets a same-name row under a different API id resolve an ambiguous id', () => {
    // The live id matches two catalog rows, so the id lookup is ambiguous. A
    // third row under another id happens to share the live display name; it
    // describes a different model and must not lend its capabilities here.
    const id = 'deepseek/deepseek-v4.1-flash'
    const catalogWithOtherId = [
      CATALOG_ENTRY({ id, slug: 'deepseek-v4-1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', minPlanName: 'Max', vision: false, reasoning: false }),
      CATALOG_ENTRY({ id, slug: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash Older', minPlanName: 'Max', vision: false, reasoning: false }),
      CATALOG_ENTRY({ id: 'vendor/other-model', slug: 'other-model', name: 'Shared Display Name', vision: true, reasoning: true, minPlanName: 'Go' }),
    ]
    const result = buildEntries({
      apiList: [{ id, name: 'Shared Display Name', supportedEndpoints: ['/chat/completions'] }],
      catalog: catalogWithOtherId,
      plan: 'max',
    })
    assert.deepEqual(result.routes.openai, [])
    assert.ok(result.diagnostics.some((message) => message.includes(`${id}: ambiguous capability catalog match`)))
  })

  it('still confirms an ambiguous id through a slug that carries the same id (issue #5)', () => {
    // Two rows share the API id: the id key is ambiguous. One of them publishes
    // a slug equal to the id's slug form, and that row has the same id — it is
    // a concrete answer for this model, unlike a same-name row from elsewhere.
    const id = 'vendor/model-one'
    const duplicateIdCatalog = [
      CATALOG_ENTRY({ id, slug: 'vendor-model-one', name: 'Model One Snapshot', minPlanName: 'Go', vision: false, reasoning: false }),
      CATALOG_ENTRY({ id, slug: 'model-one-latest', name: 'Model One (latest)', minPlanName: 'Max', vision: true, reasoning: true }),
    ]
    const result = buildEntries({
      apiList: [{ id, name: 'API display name that matches no catalog row', supportedEndpoints: ['/chat/completions'] }],
      catalog: duplicateIdCatalog,
      plan: 'goat',
    })
    assert.deepEqual(result.routes.openai.map((model) => model.id), [id])
    assert.deepEqual(result.routes.openai[0].input, ['text'], 'resolved from the same-id snapshot row')
    assert.equal(result.diagnostics.some((message) => message.includes('ambiguous')), false)
  })

  it('publishes extra ids on the OpenAI-shaped route only', () => {
    const { routes } = buildEntries({ apiList, catalog, plan: 'goat', extraIds: ['private/x', 'vendor/model-one', '  '] })
    assert.deepEqual(routes.openai.map((entry) => entry.id), ['private/x', 'vendor/model-one'])
    assert.deepEqual(routes.anthropic, [])
  })

  it('degrades to the plain list when the catalog is empty, and says so', () => {
    const { routes, diagnostics } = buildEntries({ apiList, catalog: [], plan: 'goat' })
    assert.equal(routes.openai.length, 3)
    assert.equal(routes.anthropic.length, 1)
    assert.match(diagnostics.join('\n'), /capability catalog unavailable/)
  })

  it('admits an unindexed model but reports that its tier is unchecked', () => {
    const { routes, diagnostics } = buildEntries({
      apiList: [...apiList, { id: 'vendor/brand-new', supportedEndpoints: ['/chat/completions'] }],
      catalog,
      plan: 'goat',
    })
    assert.ok(routes.openai.some((entry) => entry.id === 'vendor/brand-new'))
    assert.match(diagnostics.join('\n'), /not in the capability catalog/)
    assert.match(diagnostics.join('\n'), /were left out/)
  })

  it('trusts the flat capability field over a stale caps entry', () => {
    const drifted = [CATALOG_ENTRY({ reasoning: false, vision: false, caps: { vision: true, reasoning: true } })]
    const listed = [{ id: 'vendor/model-one', supportedEndpoints: ['/chat/completions'] }]
    const { routes } = buildEntries({ apiList: listed, catalog: drifted, plan: 'goat' })
    assert.deepEqual(routes.openai[0].input, ['text'])
    assert.equal(routes.openai[0].reasoningEfforts, false)
  })

  it('keeps a tier it does not recognize out of every tier but the top one', () => {
    const future = [CATALOG_ENTRY({ minPlanName: 'Ultra' })]
    const listed = [{ id: 'vendor/model-one', name: 'Model One', supportedEndpoints: ['/chat/completions'] }]
    assert.equal(buildEntries({ apiList: listed, catalog: future, plan: 'pro' }).routes.openai.length, 0)
    assert.equal(buildEntries({ apiList: listed, catalog: future, plan: 'max' }).routes.openai.length, 1)
    assert.match(buildEntries({ apiList: listed, catalog: future, plan: 'pro' }).diagnostics.join('\n'), /tier this build does not know/)
  })

  it('survives a malformed list', () => {
    const { routes } = buildEntries({ apiList: [null, {}, { id: '' }, 'nope'], catalog, plan: 'goat' })
    assert.deepEqual(routes, { openai: [], anthropic: [], responses: [] })
  })
})

describe('planCatalogSummary', () => {
  const catalog = [
    CATALOG_ENTRY({ id: 'vendor/go-plan', slug: 'go-plan', minPlanName: 'Go' }),
    CATALOG_ENTRY({ id: 'vendor/goat-plan', slug: 'goat-plan', minPlanName: 'GOAT' }),
    CATALOG_ENTRY({ id: 'vendor/pro-plan', slug: 'pro-plan', minPlanName: 'Pro' }),
    CATALOG_ENTRY({ id: 'vendor/max-plan', slug: 'max-plan', minPlanName: 'Max' }),
  ]

  it('counts cumulatively', () => {
    assert.equal(planCatalogSummary(catalog, 'goat'), 2)
    assert.equal(planCatalogSummary(catalog, 'pro'), 3)
    assert.equal(planCatalogSummary(catalog, 'max'), 4)
  })

  it('does not offer retired Go, while still granting the catalog Go floor to GOAT', () => {
    // The Go name shares a prefix with GOAT; substrings must not turn the Go
    // floor into GOAT-only models. Go itself is no longer selectable.
    assert.equal(planCatalogSummary(catalog, 'go'), 0)
    assert.equal(catalog.filter((entry) => entry.minPlanName === 'GOAT').length, 1)
  })

  it('counts a tier this build has never heard of towards the top tier only', () => {
    const future = [...catalog, CATALOG_ENTRY({ id: 'vendor/future-plan', slug: 'future-plan', minPlanName: 'Ultra' })]
    assert.equal(planCatalogSummary(future, 'go'), 0)
    assert.equal(planCatalogSummary(future, 'goat'), 2)
    assert.equal(planCatalogSummary(future, 'max'), 5)
  })
})

describe('tierCounts', () => {
  it('answers nothing for a catalog that carries no tiers', () => {
    // A zero here would be a claim that the tier grants nothing, which is a
    // different statement from "not read yet".
    assert.equal(tierCounts([]), undefined)
    assert.equal(tierCounts(undefined), undefined)
  })

  it('counts every tier in one pass', () => {
    const catalog = [
      CATALOG_ENTRY({ id: 'vendor/go-one', slug: 'go-one', minPlanName: 'Go' }),
      CATALOG_ENTRY({ id: 'vendor/go-two', slug: 'go-two', minPlanName: 'Go' }),
      CATALOG_ENTRY({ id: 'vendor/goat-one', slug: 'goat-one', minPlanName: 'GOAT' }),
      CATALOG_ENTRY({ id: 'vendor/pro-one', slug: 'pro-one', minPlanName: 'Pro' }),
    ]
    assert.deepEqual(tierCounts(catalog), { goat: 3, pro: 4, max: 4 })
  })

  it('counts duplicate rows for one API id once, at the most restrictive stated floor', () => {
    const id = 'deepseek/deepseek-v4.1-flash'
    const duplicates = [
      CATALOG_ENTRY({ id, slug: 'deepseek-v4-1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', minPlanName: 'GOAT' }),
      CATALOG_ENTRY({ id, slug: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash (latest)', minPlanName: 'GOAT' }),
      CATALOG_ENTRY({ id: 'vendor/same-id-max', slug: 'same-id-max', name: 'Same Id Max', minPlanName: 'Max' }),
      CATALOG_ENTRY({ id: 'vendor/same-id-max', slug: 'same-id-max-latest', name: 'Same Id Max Latest', minPlanName: 'Go' }),
      CATALOG_ENTRY({ id: 'vendor/other', slug: 'other', name: 'Other', minPlanName: 'Go' }),
    ]
    // GOAT aliases collapse to one GOAT model; conflicting Go/Max rows count as
    // Max (the conservative floor); the unrelated Go-floor model stays in every
    // selectable paid tier.
    assert.deepEqual(tierCounts(duplicates), { goat: 2, pro: 2, max: 3 })
  })
})

describe('tierAvailability', () => {
  const catalog = [
    CATALOG_ENTRY({ id: 'vendor/go-model', name: 'Go Model', minPlanName: 'Go' }),
    CATALOG_ENTRY({ id: 'vendor/goat-model', name: 'Goat Model', minPlanName: 'GOAT' }),
  ]

  it('states both numbers per tier: what the catalog grants and what is being served', () => {
    const rows = tierAvailability({
      catalog,
      // The GOAT-tier model is announced on the plan page but not served yet.
      apiList: [{ id: 'vendor/go-model' }],
    })
    assert.deepEqual(rows, [
      { plan: 'goat', models: 2, live: 1, free: 0 },
      { plan: 'pro', models: 2, live: 1, free: 0 },
      { plan: 'max', models: 2, live: 1, free: 0 },
    ])
  })

  it('counts the free models each tier is being served, and only the free ones', () => {
    // The deal is the vendor's own statement, in the same object it publishes
    // the model's capabilities in: `{ label, free, discountPercent, term }`.
    const deals = [
      CATALOG_ENTRY({ id: 'vendor/go-model', name: 'Go Model', minPlanName: 'Go', deal: { label: 'Free', free: true, discountPercent: 100, term: 'while it lasts' } }),
      CATALOG_ENTRY({ id: 'vendor/goat-model', name: 'Goat Model', minPlanName: 'GOAT', deal: { label: '50% off', free: false, discountPercent: 50 } }),
      CATALOG_ENTRY({ id: 'vendor/pro-model', name: 'Pro Model', minPlanName: 'Pro', deal: null }),
    ]
    const rows = tierAvailability({
      catalog: deals,
      apiList: [{ id: 'vendor/go-model' }, { id: 'vendor/goat-model' }, { id: 'vendor/pro-model' }],
    })
    // One free model, which every tier grants; the discounted one is not free.
    assert.deepEqual(rows.map((row) => row.free), [1, 1, 1])
    // And a model announced but not served is not counted either way.
    assert.deepEqual(tierAvailability({ catalog: deals, apiList: [{ id: 'vendor/pro-model' }] }).map((row) => row.free), [0, 0, 0])
  })

  it('answers null rather than zero for a source that has not been read', () => {
    assert.deepEqual(tierAvailability({}), [
      { plan: 'goat', models: null, live: null, free: null },
      { plan: 'pro', models: null, live: null, free: null },
      { plan: 'max', models: null, live: null, free: null },
    ])
    assert.deepEqual(tierAvailability({ catalog, apiList: [] })[0], { plan: 'goat', models: 2, live: null, free: null })
  })

  it('counts a model the catalog does not describe against every tier, as the sync does', () => {
    const rows = tierAvailability({ catalog, apiList: [{ id: 'vendor/go-model' }, { id: 'private/model' }] })
    assert.deepEqual(rows.map((row) => row.live), [2, 2, 2])
  })

  it('counts one model once when duplicate catalog rows share its API id', () => {
    const id = 'deepseek/deepseek-v4.1-flash'
    const duplicates = [
      CATALOG_ENTRY({ id, slug: 'deepseek-v4-1-flash-1214', name: 'DeepSeek V4.1 Flash 1214', minPlanName: 'Max' }),
      CATALOG_ENTRY({ id, slug: 'deepseek-v4-1-flash', name: 'DeepSeek V4.1 Flash (latest)', minPlanName: 'GOAT' }),
    ]
    const rows = tierAvailability({
      catalog: duplicates,
      apiList: [{ id, name: 'DeepSeek V4.1 Flash (latest)' }, { id, name: 'DeepSeek V4.1 Flash (latest)' }],
    })
    // Both catalog rows collapse to one id at the conservative Max floor; the
    // repeated live id is one served model, admitted only where that floor says.
    assert.deepEqual(rows, [
      { plan: 'goat', models: 0, live: 0, free: 0 },
      { plan: 'pro', models: 0, live: 0, free: 0 },
      { plan: 'max', models: 1, live: 1, free: 0 },
    ])
  })

  it('de-duplicates live rows that repeat one API id', () => {
    const rows = tierAvailability({ catalog, apiList: [{ id: 'vendor/go-model' }, { id: 'vendor/go-model', name: 'again' }] })
    assert.deepEqual(rows.map((row) => row.live), [1, 1, 1])
  })
})

describe('slugify', () => {
  it('normalizes the punctuation that differs between an id and a slug', () => {
    assert.equal(slugify('poolside/laguna-s-2.1-free'), 'poolside-laguna-s-2-1-free')
    assert.equal(slugify('  Meituan/LongCat-2.0:free '), 'meituan-longcat-2-0-free')
  })
})

describe('fetchers', () => {
  const withFetch = async (handler, run) => {
    const original = globalThis.fetch
    globalThis.fetch = handler
    try {
      return await run()
    } finally {
      globalThis.fetch = original
    }
  }

  it('fetchModelList parses a 200 and passes the signal through', async () => {
    const controller = new AbortController()
    let seen
    const models = await withFetch(async (url, options) => {
      seen = { url, signal: options.signal }
      return { ok: true, json: async () => ({ data: [{ id: 'a/b' }] }) }
    }, () => fetchModelList('https://example.test/models', controller.signal))
    assert.equal(models[0].id, 'a/b')
    assert.equal(seen.url, 'https://example.test/models')
    assert.equal(seen.signal, controller.signal)
  })

  it('fetchCatalog parses a 200 body', async () => {
    const page = rscPage([JSON.stringify([CATALOG_ENTRY()])])
    const catalog = await withFetch(async () => ({ ok: true, text: async () => page }), () => fetchCatalog('https://example.test/goat'))
    assert.equal(catalog.length, 1)
  })

  it('both fetchers report a non-2xx as a failure naming the status', async () => {
    await withFetch(async () => ({ ok: false, status: 503, statusText: 'Unavailable' }), async () => {
      await assert.rejects(() => fetchModelList('https://example.test/models'), /HTTP 503 Unavailable/)
      await assert.rejects(() => fetchCatalog('https://example.test/goat'), /HTTP 503 Unavailable/)
    })
  })

  it('revalidates unchanged sources with ETag and serves cached models on 304', async () => {
    const page = rscPage([JSON.stringify([CATALOG_ENTRY()])])
    const cache = {}
    const requests = []
    let step = 0
    const headers = (entries) => new Map(entries)
    const responses = [
      { ok: true, status: 200, headers: headers([['etag', '"models-1"']]), json: async () => ({ data: [{ id: 'a/b', name: 'B' }] }) },
      { ok: false, status: 304, statusText: 'Not Modified', headers: headers([['etag', '"models-1"']]) },
      { ok: true, status: 200, headers: headers([['etag', '"page-1"']]), text: async () => page },
      { ok: false, status: 304, statusText: 'Not Modified', headers: headers([['etag', '"page-1"']]) },
    ]
    const firstModels = await withFetch(async (url, options) => { requests.push(options.headers); return responses[step++] }, () => fetchModelList('https://example.test/models', undefined, cache))
    const secondModels = await withFetch(async (url, options) => { requests.push(options.headers); return responses[step++] }, () => fetchModelList('https://example.test/models', undefined, cache))
    assert.deepEqual(secondModels, firstModels)
    assert.equal(cache.notModified, true)
    assert.equal(requests[0]['if-none-match'], undefined)
    assert.equal(requests[1]['if-none-match'], '"models-1"')
    const firstCatalog = await withFetch(async (url, options) => { requests.push(options.headers); return responses[step++] }, () => fetchCatalog('https://example.test/goat', undefined, cache))
    const secondCatalog = await withFetch(async (url, options) => { requests.push(options.headers); return responses[step++] }, () => fetchCatalog('https://example.test/goat', undefined, cache))
    assert.deepEqual(secondCatalog, firstCatalog)
    assert.equal(requests[3]['if-none-match'], '"page-1"')
    // A cache entry never revalidates a different URL with the old validator.
    const switched = await withFetch(async (url, options) => { requests.push(options.headers); return { ok: true, status: 200, json: async () => ({ data: [{ id: 'other' }] }) } }, () => fetchModelList('https://example.test/other', undefined, cache))
    assert.equal(switched[0].id, 'other')
    assert.equal(requests[4]['if-none-match'], undefined)
  })
})
