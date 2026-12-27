import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import z from '@deepseek-ai/schemastery'

import {
  DEFAULT_OPENAI_COMPAT,
  COMMAND_CODE_RETRY_POLICY,
  LLM_PI_AI_NS,
  SYNC_CODES,
  SyncError,
  buildRouteProfile,
  piAiSection,
  providerRowCollisions,
  pruneGeneratedRoutes,
  readPiAiValue,
  sectionsReferencing,
  syncPlan,
  upsertProvider,
} from '../lib/pi-ai.js'

/** Apply one `{op,path,value}` op the way the settings service does. */
function applyOp(section, op) {
  const [head, ...rest] = op.path
  if (head === undefined) return op.op === 'unset' ? {} : { ...op.value }
  if (rest.length === 0) {
    if (op.op === 'set') return { ...section, [head]: op.value }
    const { [head]: _removed, ...kept } = section
    return kept
  }
  const child = section[head]
  const base = child !== null && typeof child === 'object' && !Array.isArray(child) ? child : {}
  return { ...section, [head]: applyOp(base, { ...op, path: rest }) }
}

/**
 * A stand-in for the settings service, faithful about the three things this
 * plugin depends on: `describe` returns resolved sections, `mutate` applies
 * path ops, and a write carries the revision it read.
 */
function fakeSettings({ value = {}, writable = true, registered = true, conflicts = 0, onConflict, onMutate, entries, schema } = {}) {
  const state = { value, revision: 7, writes: [], remainingConflicts: conflicts }
  return {
    writable,
    get value() {
      return state.value
    },
    get writes() {
      return state.writes
    },
    describe() {
      if (!registered) return []
      return entries ?? [{
        ns: LLM_PI_AI_NS,
        value: state.value,
        revision: state.revision,
        schema: schema ?? { type: 'object', dict: { providers: {} } },
      }]
    },
    async mutate(ns, ops, revision) {
      state.writes.push({ ns, ops, revision })
      if (state.remainingConflicts > 0) {
        state.remainingConflicts -= 1
        state.revision += 1
        if (onConflict) state.value = onConflict(state.value)
        throw Object.assign(new Error(`namespace "${ns}" changed since it was read`), { code: 'SETTINGS_CONFLICT' })
      }
      onMutate?.(ops)
      for (const op of ops) state.value = applyOp(state.value, op)
      state.revision += 1
      return state.value
    },
  }
}

/**
 * dsh 0.4's settings service returns Schemastery `toJSON()` graphs
 * (`{ uid, refs }`) after filtering the Config schema down to its volatile
 * fields and projecting the runtime value through that filtered form. These
 * helpers mirror `dsh-settings/src/schema.ts` (0.4.0-alpha.1) so descriptors
 * below have the shape the real host sends, rather than a plain `{ dict }`
 * stand-in that would hide the projection bug this suite guards against.
 */
function plainFormSchema(schema) {
  const result = new z(schema.toJSON())
  const walk = (node) => {
    delete node.meta.volatile
    if (node.meta.role === 'secret') { delete node.meta.default; delete node.meta.required }
    for (const child of Object.values(node.dict ?? {})) walk(child)
    if (node.inner) walk(node.inner)
    for (const child of node.list ?? []) walk(child)
  }
  walk(result)
  return result
}

function volatileForm(schema) {
  if (schema.meta.volatile) return plainFormSchema(schema)
  if (schema.type === 'object') {
    const dict = Object.fromEntries(Object.entries(schema.dict ?? {}).flatMap(([key, child]) => {
      const field = volatileForm(child)
      return field === undefined ? [] : [[key, field]]
    }))
    return Object.keys(dict).length === 0 ? undefined : z.object(dict)
  }
  return undefined
}

function projectForm(schema, value) {
  if (schema.type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(schema.dict ?? {}).flatMap(([key, child]) => {
      const field = value[key]
      return field === undefined ? [] : [[key, projectForm(child, field)]]
    }))
  }
  return value
}

const DESCRIPTOR_MODEL = z.object({
  id: z.string().required(),
  name: z.string(),
  contextWindow: z.number(),
  input: z.array(z.union(['text', 'image'])),
  reasoningEfforts: z.union([z.const(false), z.dict(z.union([z.string(), z.const(null)]))]),
  compat: z.object({ forceAdaptiveThinking: z.boolean(), supportsStrictTools: z.boolean() }),
})
const DESCRIPTOR_PROFILE = z.object({
  apiKeyEnv: z.string().role('credential-ref'),
  displayName: z.string(),
  api: z.union(['openai-completions', 'anthropic-messages', 'openai-responses']),
  baseURL: z.string(),
  models: z.array(DESCRIPTOR_MODEL),
  compat: z.object({
    thinkingFormat: z.union(['openai']),
    supportsReasoningEffort: z.boolean(),
    supportsDeveloperRole: z.boolean(),
    maxTokensField: z.union(['max_tokens']),
  }),
  defaultContextWindow: z.number().default(1_000_000),
  defaultMaxTokens: z.number().default(128_000),
  defaultInput: z.array(z.union(['text', 'image'])).default(['text']),
})
const DESCRIPTOR_CONFIG = z.object({ providers: z.dict(DESCRIPTOR_PROFILE).default({}).volatile() })
const DESCRIPTOR_PROVIDER_CONFIG = z.object({
  provider: z.string().required(),
  ...Object.fromEntries(Object.entries(DESCRIPTOR_PROFILE.dict).map(([field, schema]) => [field, schema.volatile()])),
})

/** One `settings.describe()` descriptor in the dsh 0.4 shape. */
function dsh04Descriptor(ns, form, value, revision = 7) {
  return { ns, revision, autoGenerate: true, applies: 'live', schema: form.toJSON(), value: projectForm(form, value) }
}

const ENTRIES = [
  { id: 'vendor/a', name: 'A', input: ['text'] },
  { id: 'claude-b', name: 'B', input: ['text', 'image'] },
]

describe('buildRouteProfile', () => {
  it('emits the patient bounded reconnect policy only when the host supports retryPolicy and the preference is on', () => {
    for (const route of ['openai', 'anthropic', 'responses']) {
      const supported = buildRouteProfile({
        key: `commandcode-goat-${route}`, route, entries: ENTRIES, plan: 'goat',
        cfg: { __retryPolicySupported: true },
      })
      assert.deepEqual(supported.retryPolicy, COMMAND_CODE_RETRY_POLICY)
      assert.equal(supported.retryPolicy.mode, 'normal')
      assert.equal(supported.retryPolicy.maxRetries, 8)
      assert.deepEqual(supported.retryPolicy.retryableCodes, ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'])
      assert.equal(supported.retryPolicy.retryableCodes.includes('INVALID_TOOL_ARGUMENTS'), false, 'malformed tool arguments are deterministic and not retried')
      assert.deepEqual(supported.retryPolicy.backoff, { initialDelayMs: 750, maxDelayMs: 15_000, jitterRatio: 0.2 })
      assert.equal('retryPolicy' in buildRouteProfile({ key: 'k', route, entries: ENTRIES, plan: 'goat' }), false, 'unknown host keeps DSH defaults')
      assert.equal('retryPolicy' in buildRouteProfile({ key: 'k', route, entries: ENTRIES, plan: 'goat', cfg: { __retryPolicySupported: true, resilientModelRetries: false } }), false, 'explicit opt-out restores DSH defaults')
    }
  })

  it('states everything a route needs to be served', () => {
    const profile = buildRouteProfile({ key: 'commandcode-goat-autosync', route: 'openai', entries: ENTRIES, plan: 'goat' })
    assert.equal(profile.api, 'openai-completions')
    assert.equal(profile.apiKeyEnv, 'COMMANDCODE_API_KEY')
    assert.equal(profile.baseURL, 'https://api.commandcode.ai/provider/v1')
    assert.equal(profile.models, ENTRIES)
    assert.deepEqual(profile.compat, DEFAULT_OPENAI_COMPAT)
    assert.equal(profile.displayName, 'Command | goat')
    assert.equal(profile.defaultContextWindow, 131072)
    assert.equal(profile.defaultMaxTokens, 32768)
    assert.deepEqual(profile.defaultInput, ['text'])
    assert.deepEqual(profile.compat, {
      thinkingFormat: 'openai',
      supportsReasoningEffort: true,
      supportsDeveloperRole: false,
      maxTokensField: 'max_tokens',
    })
  })

  it('gives the two channels of one tier names a reader can tell apart', () => {
    // This is the whole point of the naming rule: the harness prints one row per
    // route, so two routes sharing a name read as one provider listed twice.
    assert.equal(buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'go' }).displayName, 'Command | go')
    assert.equal(buildRouteProfile({ key: 'k', route: 'anthropic', entries: ENTRIES, plan: 'goat' }).displayName, 'Command | goat · Claude')
    assert.equal(buildRouteProfile({ key: 'k', route: 'responses', entries: ENTRIES, plan: 'max' }).displayName, 'Command | max · Responses')
    const names = ['openai', 'anthropic', 'responses'].map((route) => buildRouteProfile({ key: 'k', route, entries: ENTRIES, plan: 'pro' }).displayName)
    assert.equal(new Set(names).size, names.length)
  })

  it('never writes a compat block the protocol does not offer', () => {
    for (const route of ['anthropic', 'responses']) {
      const profile = buildRouteProfile({ key: `commandcode-pro-${route}`, route, entries: ENTRIES, plan: 'pro' })
      assert.equal('compat' in profile, false, `${route} must not carry compat`)
    }
    assert.equal(buildRouteProfile({ key: 'k', route: 'anthropic', entries: ENTRIES, plan: 'pro' }).api, 'anthropic-messages')
    assert.equal(buildRouteProfile({ key: 'k', route: 'responses', entries: ENTRIES, plan: 'pro' }).api, 'openai-responses')
  })

  it('supports protocol-specific YAML compat overrides without emitting empty route compat', () => {
    const openai = buildRouteProfile({
      key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat',
      cfg: { targetCompat: { requiresToolsWithToolHistory: true } },
    })
    assert.deepEqual(openai.compat, { ...DEFAULT_OPENAI_COMPAT, requiresToolsWithToolHistory: true })
    const responses = buildRouteProfile({
      key: 'k', route: 'responses', entries: ENTRIES, plan: 'goat',
      cfg: { targetResponsesCompat: { supportsDeveloperRole: true, promptCacheKeyMode: 'disabled' } },
    })
    assert.deepEqual(responses.compat, { supportsDeveloperRole: true, promptCacheKeyMode: 'disabled' })
    const anthropic = buildRouteProfile({
      key: 'k', route: 'anthropic', entries: ENTRIES, plan: 'goat',
      cfg: { targetAnthropicCompat: { supportsMessageThreads: true, supportsEagerToolInputStreaming: false } },
    })
    assert.deepEqual(anthropic.compat, { supportsMessageThreads: true, supportsEagerToolInputStreaming: false })
    assert.equal('compat' in buildRouteProfile({ key: 'k', route: 'responses', entries: ENTRIES, plan: 'goat', cfg: { targetResponsesCompat: {} } }), false)
  })

  it('honours a deployment override, and treats an empty one as absent', () => {
    const overridden = buildRouteProfile({
      key: 'k',
      route: 'openai',
      entries: ENTRIES,
      plan: 'max',
      cfg: { targetApiKeyEnv: 'MY_KEY', targetBaseURL: 'https://gateway.test/v1', targetCompat: { thinkingFormat: 'deepseek' } },
    })
    assert.equal(overridden.apiKeyEnv, 'MY_KEY')
    assert.equal(overridden.baseURL, 'https://gateway.test/v1')
    assert.deepEqual(overridden.compat, { ...DEFAULT_OPENAI_COMPAT, thinkingFormat: 'deepseek' })

    // Schemastery materializes an absent `targetCompat` as `{}`, which states
    // nothing — it must not replace the reasoning-enabling default.
    const empty = buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'max', cfg: { targetCompat: {} } })
    assert.deepEqual(empty.compat, DEFAULT_OPENAI_COMPAT)
  })

  it('gives the Claude route the API root, not the versioned base', () => {
    // The Anthropic client appends `/v1/messages` itself, so the versioned base
    // it shares with the OpenAI-shaped routes produced `/provider/v1/v1/messages`
    // — the gateway's 404 — while the route looked correctly configured.
    const anthropic = buildRouteProfile({ key: 'commandcode-goat-anthropic', route: 'anthropic', entries: ENTRIES, plan: 'goat' })
    assert.equal(anthropic.baseURL, 'https://api.commandcode.ai/provider')
    assert.equal(buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' }).baseURL, 'https://api.commandcode.ai/provider/v1')
    assert.equal(buildRouteProfile({ key: 'k', route: 'responses', entries: ENTRIES, plan: 'goat' }).baseURL, 'https://api.commandcode.ai/provider/v1')

    // The same rule holds for a deployment's own base URL.
    const overridden = buildRouteProfile({ key: 'k', route: 'anthropic', entries: ENTRIES, plan: 'goat', cfg: { targetBaseURL: 'https://gateway.test/v1' } })
    assert.equal(overridden.baseURL, 'https://gateway.test/v1'.replace(/\/v1$/, ''))
  })
})

describe('reasoning defaults on generated routes', () => {
  const reasoningModel = { id: 'vendor/reasoner', input: ['text'], reasoningEfforts: { off: null, low: 'low', medium: 'medium', high: 'high' } }
  const nonReasoningModel = { id: 'vendor/plain', input: ['text'], reasoningEfforts: false }

  it('writes the configured route default only when every published model declares that level', () => {
    const safe = buildRouteProfile({ key: 'k', route: 'anthropic', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'medium' } })
    assert.equal(safe.reasoning, 'medium')
    const auto = buildRouteProfile({ key: 'k', route: 'anthropic', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'auto' } })
    assert.equal('reasoning' in auto, false)
    const missingLevel = buildRouteProfile({ key: 'k', route: 'anthropic', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'auto' } })
    assert.equal('reasoning' in missingLevel, false)

    // A mixed route cannot carry profile.reasoning: DSH would apply it to the
    // non-reasoning model too and reject the request.
    const mixed = buildRouteProfile({ key: 'k', route: 'openai', entries: [reasoningModel, nonReasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'medium' } })
    assert.equal('reasoning' in mixed, false)
    const onlyReasoning = buildRouteProfile({ key: 'k', route: 'openai', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'high' } })
    assert.equal(onlyReasoning.reasoning, 'high')
    const invalid = buildRouteProfile({ key: 'k', route: 'anthropic', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'xhigh' } })
    assert.equal('reasoning' in invalid, false)
  })

  it('refreshes or removes a generated default while preserving an unsupported hand-written level', async () => {
    const existing = {
      apiKeyEnv: 'COMMANDCODE_API_KEY', api: 'anthropic-messages', baseURL: 'https://api.commandcode.ai/provider',
      displayName: 'Command | goat · Claude', defaultContextWindow: 131072, defaultMaxTokens: 32768, defaultInput: ['text'],
      reasoning: 'low', models: [],
    }
    const settings = fakeSettings({ value: { providers: { k: structuredClone(existing) } } })
    const profile = buildRouteProfile({ key: 'k', route: 'anthropic', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'medium' } })
    await upsertProvider({ settings, key: 'k', profile })
    assert.equal(settings.value.providers.k.reasoning, 'medium')

    // Selecting "auto" removes the plugin-owned default.
    const clearProfile = buildRouteProfile({ key: 'k', route: 'anthropic', entries: [reasoningModel], plan: 'goat', cfg: { defaultReasoningEffort: 'auto' } })
    await upsertProvider({ settings, key: 'k', profile: clearProfile })
    assert.equal('reasoning' in settings.value.providers.k, false)

    // A hand-written value outside the levels this plugin owns is not touched.
    settings.value.providers.k.reasoning = 'xhigh'
    await upsertProvider({ settings, key: 'k', profile })
    assert.equal(settings.value.providers.k.reasoning, 'xhigh')
  })
})

describe('piAiSection', () => {
  it('returns undefined when the service or the namespace is absent', () => {
    assert.equal(piAiSection(undefined), undefined)
    assert.equal(piAiSection({}), undefined)
    assert.equal(piAiSection(fakeSettings({ registered: false })), undefined)
  })

  it('finds the section under a renamed row', () => {
    // dsh 0.1.7 keys a settings section by the row the profile composed it
    // under, and the profile owns that id — so the section is identified by the
    // `providers` dict its schema carries when the shipped id is not there.
    const renamed = fakeSettings({
      entries: [{ ns: 'pi-ai', revision: 3, value: { providers: {} }, schema: { type: 'object', dict: { providers: {} } } }],
    })
    assert.equal(piAiSection(renamed)?.ns, 'pi-ai')
  })

  it('finds a renamed section through the dsh 0.4 toJSON refs graph', () => {
    // dsh 0.4 serializes the volatile form, so `providers` is not a direct
    // `schema.dict.providers` member: the root dict holds a uid into `refs`.
    const adapter = dsh04Descriptor('pi-ai-renamed', volatileForm(DESCRIPTOR_CONFIG), { providers: {} })
    const row = dsh04Descriptor('llm-pi-ai-team', volatileForm(DESCRIPTOR_PROVIDER_CONFIG), {
      provider: 'team',
      displayName: 'Team Gateway',
      apiKeyEnv: 'TEAM_KEY',
      api: 'openai-completions',
      baseURL: 'https://team.example/v1',
      models: [{ id: 'team/large' }],
    })
    assert.equal(adapter.schema.dict, undefined, 'the descriptor really is the new refs shape')
    const root = adapter.schema.refs[adapter.schema.uid]
    assert.equal(typeof root.dict.providers, 'number')
    assert.equal(adapter.schema.refs[root.dict.providers].type, 'dict')
    // The provider row's form is a flat object, not the adapter section.
    const rowRoot = row.schema.refs[row.schema.uid]
    assert.equal('providers' in rowRoot.dict, false)
    assert.equal(piAiSection({ describe: () => [row, adapter] })?.ns, 'pi-ai-renamed')
  })

  it('reads an empty section when the provider serves nothing yet', () => {
    assert.deepEqual(readPiAiValue(fakeSettings({ value: {} })), {})
  })

  it('reports provider-row entries that shadow a generated dict route', () => {
    const settings = {
      describe: () => [
        { ns: 'pi-ai', schema: { dict: { providers: {} } }, value: { providers: {} } },
        {
          ns: 'llm-pi-ai-commandcode-team',
          schema: { dict: { provider: {}, apiKeyEnv: {}, baseURL: {}, models: {} } },
          value: { provider: 'commandcode-goat-autosync', apiKeyEnv: 'TEAM_KEY', baseURL: 'https://team.example/v1' },
        },
        { ns: 'agent-default-model', schema: { dict: { provider: {} } }, value: { provider: 'commandcode-goat-autosync' } },
      ],
    }
    assert.deepEqual(providerRowCollisions(settings, ['commandcode-goat-autosync', 'commandcode-goat-anthropic']), ['llm-pi-ai-commandcode-team -> commandcode-goat-autosync'])
    assert.deepEqual(providerRowCollisions(settings, ['other']), [])
    assert.deepEqual(providerRowCollisions(undefined, ['x']), [])
  })
})

describe('providerRowCollisions (dsh 0.4 descriptors)', () => {
  const key = 'commandcode-goat-autosync'

  it('recognises a provider row whose route key the settings projection dropped', () => {
    const profile = buildRouteProfile({ key, route: 'openai', entries: ENTRIES, plan: 'goat' })
    const adapter = dsh04Descriptor(LLM_PI_AI_NS, volatileForm(DESCRIPTOR_CONFIG), { providers: { [key]: profile } })
    const row = dsh04Descriptor('llm-pi-ai-team-gateway', volatileForm(DESCRIPTOR_PROVIDER_CONFIG), {
      provider: key,
      ...profile,
    })
    // This is the real dsh 0.4 descriptor: `provider` is not volatile, so it is
    // gone from the schema dict and from the projected value; only the rest of
    // the copied profile still ties the row to the generated route.
    assert.equal('provider' in row.value, false)
    const rowRoot = row.schema.refs[row.schema.uid]
    assert.equal('provider' in rowRoot.dict, false)
    assert.equal(typeof rowRoot.dict.baseURL, 'number')
    assert.deepEqual(
      providerRowCollisions({ describe: () => [adapter, row] }, [key, 'commandcode-goat-anthropic']),
      [`llm-pi-ai-team-gateway -> ${key}`],
    )
  })

  it('does not attribute a provider row that mirrors no generated route', () => {
    const profile = buildRouteProfile({ key, route: 'openai', entries: ENTRIES, plan: 'goat' })
    const unrelated = buildRouteProfile({
      key: 'team-gateway', route: 'openai', entries: [{ id: 'team/large', input: ['text'] }], plan: 'goat',
    })
    const adapter = dsh04Descriptor(LLM_PI_AI_NS, volatileForm(DESCRIPTOR_CONFIG), { providers: { [key]: profile } })
    const row = dsh04Descriptor('llm-pi-ai-team-gateway', volatileForm(DESCRIPTOR_PROVIDER_CONFIG), {
      provider: key,
      ...unrelated,
    })
    assert.deepEqual(providerRowCollisions({ describe: () => [adapter, row] }, [key]), [])
  })
})

describe('upsertProvider', () => {
  it('creates a route that does not exist yet', async () => {
    const settings = fakeSettings()
    const profile = buildRouteProfile({ key: 'commandcode-goat-autosync', route: 'openai', entries: ENTRIES, plan: 'goat' })
    const result = await upsertProvider({ settings, key: 'commandcode-goat-autosync', profile })
    assert.deepEqual(result, { key: 'commandcode-goat-autosync', count: 2, created: true })
    assert.deepEqual(settings.writes[0].ops, [
      { op: 'set', path: ['providers', 'commandcode-goat-autosync'], value: profile },
    ])
    assert.equal(settings.value.providers['commandcode-goat-autosync'].models.length, 2)
  })

  it('passes the revision it read to the write', async () => {
    const settings = fakeSettings()
    await upsertProvider({ settings, key: 'k', profile: { models: [] } })
    assert.equal(settings.writes[0].revision, 7)
  })

  it('refreshes an existing route without overwriting explicit key, base URL or compat overrides', async () => {
    const existing = {
      apiKeyEnv: 'MY_KEY',
      baseURL: 'https://my.proxy/v1',
      api: 'openai-completions',
      compat: { thinkingFormat: 'deepseek', supportsReasoningEffort: false },
      defaultContextWindow: 131072,
      defaultMaxTokens: 32768,
      defaultInput: ['text'],
      models: [{ id: 'stale' }],
    }
    const settings = fakeSettings({ value: { providers: { 'commandcode-goat-autosync': existing } } })
    const profile = buildRouteProfile({ key: 'commandcode-goat-autosync', route: 'openai', entries: ENTRIES, plan: 'goat' })
    const result = await upsertProvider({ settings, key: 'commandcode-goat-autosync', profile })

    assert.equal(result.created, false)
    const paths = settings.writes[0].ops.map((op) => op.path.at(-1))
    assert.deepEqual(paths, ['displayName', 'compat', 'models'])
    const written = settings.value.providers['commandcode-goat-autosync']
    assert.equal(written.apiKeyEnv, 'MY_KEY')
    assert.equal(written.baseURL, 'https://my.proxy/v1')
    // Explicit choices survive; newly required safe defaults are filled in.
    assert.deepEqual(written.compat, {
      thinkingFormat: 'deepseek',
      supportsReasoningEffort: false,
      supportsDeveloperRole: false,
      maxTokensField: 'max_tokens',
    })
    assert.deepEqual(written.models, ENTRIES)
  })

  it('repairs the Claude base URL an earlier version of this plugin wrote', async () => {
    // The route was written with the versioned base, which the Anthropic client
    // turns into `/provider/v1/v1/messages` — a 404 for every Claude model. That
    // value is unsatisfiable rather than chosen, so a re-sync replaces it.
    const settings = fakeSettings({
      value: {
        providers: {
          'commandcode-goat-anthropic': {
            apiKeyEnv: 'COMMANDCODE_API_KEY',
            api: 'anthropic-messages',
            baseURL: 'https://api.commandcode.ai/provider/v1',
            displayName: 'Command | goat · Claude',
            models: [],
          },
        },
      },
    })
    const profile = buildRouteProfile({ key: 'commandcode-goat-anthropic', route: 'anthropic', entries: ENTRIES, plan: 'goat' })
    const result = await upsertProvider({ settings, key: 'commandcode-goat-anthropic', profile })
    assert.equal(result.created, false)
    assert.equal(settings.value.providers['commandcode-goat-anthropic'].baseURL, 'https://api.commandcode.ai/provider')
  })

  it('still leaves a Claude base URL the user chose alone', async () => {
    for (const base of ['https://my.proxy/provider', 'https://my.proxy/v2', 'https://my.proxy/provider/v1/']) {
      const settings = fakeSettings({
        value: { providers: { k: { apiKeyEnv: 'A', api: 'anthropic-messages', baseURL: base, displayName: 'Mine', models: [] } } },
      })
      await upsertProvider({ settings, key: 'k', profile: buildRouteProfile({ key: 'k', route: 'anthropic', entries: ENTRIES, plan: 'goat' }) })
      // A base that cannot be served from is repaired; every other answer stands.
      const expected = base.endsWith('/v1/') ? 'https://my.proxy/provider' : base
      assert.equal(settings.value.providers.k.baseURL, expected, base)
      assert.equal(settings.value.providers.k.displayName, 'Mine')
    }
  })

  it('leaves a display name the user chose alone', async () => {
    const settings = fakeSettings({
      value: { providers: { k: { displayName: '我的网关', api: 'openai-completions', baseURL: 'x', apiKeyEnv: 'A', models: [] } } },
    })
    await upsertProvider({ settings, key: 'k', profile: buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' }) })
    assert.equal(settings.value.providers.k.displayName, '我的网关')
  })

  it('renames a route this plugin named before the naming rule, so the upgrade is visible', async () => {
    // 0.6.x wrote `Command Code GOAT` onto every route of a tier, which is what
    // made two channels of one subscription read as two identical providers.
    // A name that is on this plugin's own historical list is therefore
    // rewritten; a name the reader typed is not.
    const settings = fakeSettings({
      value: { providers: { k: { displayName: 'Command Code GOAT', api: 'openai-completions', baseURL: 'x', apiKeyEnv: 'A', models: [] } } },
    })
    await upsertProvider({ settings, key: 'k', profile: buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' }) })
    assert.equal(settings.value.providers.k.displayName, 'Command | goat')
  })

  it('leaves an already-correct generated name out of the write', async () => {
    const settings = fakeSettings({
      value: {
        providers: {
          k: {
            displayName: 'Command | goat',
            api: 'openai-completions',
            baseURL: 'x',
            apiKeyEnv: 'A',
            compat: {
              thinkingFormat: 'openai',
              supportsReasoningEffort: true,
              supportsDeveloperRole: false,
              maxTokensField: 'max_tokens',
            },
            defaultContextWindow: 131072,
            defaultMaxTokens: 32768,
            defaultInput: ['text'],
            models: [],
          },
        },
      },
    })
    await upsertProvider({ settings, key: 'k', profile: buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' }) })
    assert.deepEqual(settings.writes[0].ops, [{ op: 'set', path: ['providers', 'k', 'models'], value: ENTRIES }])
  })

  it('migrates generated legacy compat and DSH 0.3 framework defaults to the conservative official profile', async () => {
    const settings = fakeSettings({
      value: {
        providers: {
          k: {
            displayName: 'Command | goat',
            api: 'openai-completions',
            baseURL: 'x',
            apiKeyEnv: 'A',
            // Shape materialized by DSH 0.2 / 0.8.2 after a write on 0.3.
            compat: { thinkingFormat: 'openai', supportsReasoningEffort: true, chatTemplateKwargs: {}, chatTemplateArgs: {} },
            defaultContextWindow: 1_000_000,
            defaultMaxTokens: 128_000,
            defaultInput: ['text'],
            streamIdleTimeoutMs: 300_000,
            maxRequestImages: 50,
            models: [],
          },
        },
      },
    })
    const profile = buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' })
    await upsertProvider({ settings, key: 'k', profile })
    const written = settings.value.providers.k
    assert.deepEqual(written.compat, { ...DEFAULT_OPENAI_COMPAT })
    assert.equal(written.defaultContextWindow, 131_072)
    assert.equal(written.defaultMaxTokens, 32_768)
    assert.equal(written.streamIdleTimeoutMs, 300_000, 'unrelated framework defaults stay untouched')
    assert.deepEqual(written.models, ENTRIES)
  })

  it('fills in a compat dict schemastery left empty', async () => {
    const settings = fakeSettings({ value: { providers: { k: { api: 'openai-completions', baseURL: 'x', apiKeyEnv: 'A', compat: {}, models: [] } } } })
    const profile = buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' })
    await upsertProvider({ settings, key: 'k', profile })
    assert.deepEqual(settings.value.providers.k.compat, DEFAULT_OPENAI_COMPAT)
  })

  it('refuses to overwrite a route the user built with modelOverrides', async () => {
    const settings = fakeSettings({ value: { providers: { k: { modelOverrides: { 'x/y': { contextWindow: 1000 } } } } } })
    await assert.rejects(
      () => upsertProvider({ settings, key: 'k', profile: buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' }) }),
      (error) => {
        assert.ok(error instanceof SyncError)
        assert.equal(error.code, SYNC_CODES.overrides)
        assert.match(error.message, /modelOverrides/)
        return true
      },
    )
    assert.equal(settings.writes.length, 0)
  })

  it('resyncs a route whose modelOverrides the settings service materialized as an empty dict', async () => {
    // `settings.describe()` returns the section schemastery already parsed, and
    // schemastery turns an absent dict into `{}`. Reading the *presence* of the
    // key instead of its content made every re-sync of an existing route refuse
    // itself with "declares modelOverrides" — on a route that declared none.
    const settings = fakeSettings({
      value: {
        providers: {
          k: {
            api: 'openai-completions',
            baseURL: 'https://api.commandcode.ai/provider/v1',
            apiKeyEnv: 'COMMANDCODE_API_KEY',
            compat: { thinkingFormat: 'openai', supportsReasoningEffort: true },
            modelOverrides: {},
            models: [],
          },
        },
      },
    })
    const profile = buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' })
    const result = await upsertProvider({ settings, key: 'k', profile })
    assert.equal(result.created, false)
    assert.deepEqual(settings.value.providers.k.models, ENTRIES)
  })

  it('retries once when the section moved under it', async () => {
    const settings = fakeSettings({ conflicts: 1 })
    const result = await upsertProvider({ settings, key: 'k', profile: { models: ENTRIES } })
    assert.equal(result.created, true)
    assert.equal(settings.writes.length, 2)
    assert.equal(settings.writes[1].revision, 8, 'the second attempt re-read the moved revision')
  })

  it('reports a conflict that survives the retry as a coded failure', async () => {
    const settings = fakeSettings({ conflicts: 5 })
    await assert.rejects(
      () => upsertProvider({ settings, key: 'k', profile: { models: [] } }),
      (error) => error.code === SYNC_CODES.conflict,
    )
  })

  it('refuses to write where there is nowhere to write', async () => {
    await assert.rejects(() => upsertProvider({ settings: undefined, key: 'k', profile: {} }), (error) => error.code === SYNC_CODES.noSettings)
    await assert.rejects(
      () => upsertProvider({ settings: fakeSettings({ registered: false }), key: 'k', profile: {} }),
      (error) => {
        assert.equal(error.code, SYNC_CODES.noProvider)
        assert.match(error.message, /llm-pi-ai/)
        return true
      },
    )
    await assert.rejects(
      () => upsertProvider({ settings: fakeSettings({ writable: false }), key: 'k', profile: {} }),
      (error) => error.code === SYNC_CODES.readOnly,
    )
  })

  it('turns a provider-plugin rejection into a coded failure with its message', async () => {
    const settings = fakeSettings({
      onMutate() {
        throw new Error('llm-pi-ai: provider "k" model "vendor/a" needs an api')
      },
    })
    await assert.rejects(
      () => upsertProvider({ settings, key: 'k', profile: { models: [] } }),
      (error) => {
        assert.equal(error.code, SYNC_CODES.rejected)
        assert.match(error.message, /needs an api/)
        return true
      },
    )
  })
})

describe('concurrent settings edits', () => {
  it('preserves a route created by another writer before retrying', async () => {
    const settings = fakeSettings({ conflicts: 1, onConflict: () => ({ providers: {
      k: { apiKeyEnv: 'USER_KEY', baseURL: 'https://proxy.test', displayName: 'Custom', models: [] },
    } }) })
    const profile = buildRouteProfile({ key: 'k', route: 'openai', entries: ENTRIES, plan: 'goat' })
    const result = await upsertProvider({ settings, key: 'k', profile })
    assert.equal(result.created, false)
    assert.equal(settings.value.providers.k.apiKeyEnv, 'USER_KEY')
    assert.equal(settings.value.providers.k.baseURL, 'https://proxy.test')
    assert.equal(settings.value.providers.k.displayName, 'Custom')
    assert.deepEqual(settings.value.providers.k.models, ENTRIES)
  })

  it('rejects overrides added while an upsert was conflicting', async () => {
    const settings = fakeSettings({ conflicts: 1, onConflict: () => ({ providers: {
      k: { modelOverrides: { a: {} } },
    } }) })
    await assert.rejects(() => upsertProvider({ settings, key: 'k', profile: { models: ENTRIES } }),
      (error) => error.code === SYNC_CODES.overrides)
    assert.equal(settings.writes.length, 1)
  })

  it('protects overrides added while a deletion was conflicting', async () => {
    const key = 'commandcode-pro-autosync'
    const settings = fakeSettings({ value: { providers: { [key]: { models: [] } } }, conflicts: 1,
      onConflict: () => ({ providers: { [key]: { modelOverrides: { a: {} } } } }) })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat' })
    assert.deepEqual(result.removed, [])
    assert.deepEqual(result.protected, [key])
    assert.ok(settings.value.providers[key])
    assert.equal(settings.writes.length, 1)
  })
})

describe('syncPlan', () => {
  const routes = { openai: ENTRIES, anthropic: [], responses: [] }

  it('writes the patient retry policy only on supporting hosts, removes it on opt-out, and preserves a hand-written policy', async () => {
    const key = 'commandcode-goat-autosync'
    const settings = fakeSettings({ schema: { type: 'object', dict: { providers: {}, retryPolicy: { type: 'object' } } } })
    await syncPlan({ settings, plan: 'goat', routes, cfg: {} })
    assert.deepEqual(settings.value.providers[key].retryPolicy, COMMAND_CODE_RETRY_POLICY)
    settings.value.providers[key].retryPolicy = {
      ...COMMAND_CODE_RETRY_POLICY,
      retryableCodes: ['EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
    }
    await syncPlan({ settings, plan: 'goat', routes, cfg: {} })
    assert.deepEqual(settings.value.providers[key].retryPolicy, COMMAND_CODE_RETRY_POLICY, 'the previous generated policy is upgraded, not mistaken for a hand-written override')
    await syncPlan({ settings, plan: 'goat', routes, cfg: { resilientModelRetries: false } })
    assert.equal('retryPolicy' in settings.value.providers[key], false, 'turning the preference off removes only the generated policy')
    const custom = { mode: 'normal', maxRetries: 2, retryableCodes: ['SERVER'], backoff: { initialDelayMs: 100, maxDelayMs: 500, jitterRatio: 0 } }
    settings.value.providers[key].retryPolicy = structuredClone(custom)
    await syncPlan({ settings, plan: 'goat', routes, cfg: {} })
    assert.deepEqual(settings.value.providers[key].retryPolicy, custom, 'a hand-written route policy is never overwritten by the generated default')
  })

  it('does not emit retryPolicy into a host schema that does not understand the field', async () => {
    const key = 'commandcode-goat-autosync'
    const settings = fakeSettings()
    await syncPlan({ settings, plan: 'goat', routes, cfg: {} })
    assert.equal('retryPolicy' in settings.value.providers[key], false)
  })

  it('keeps an empty route with hand-edited configuration or models', async () => {
    const key = 'commandcode-goat-anthropic'
    for (const customized of [
      { modelOverrides: { a: { contextWindow: 4096 } } },
      { baseURL: 'https://custom.example', models: [{ id: 'old' }] },
      { headers: { 'x-custom': 'value' }, models: [{ id: 'old' }] },
      { models: [{ id: 'old', contextWindow: 4096 }] },
    ]) {
      const settings = fakeSettings({ value: { providers: { [key]: customized } } })
      const result = await syncPlan({ settings, plan: 'goat', routes,
        previousInventory: { anthropic: [{ id: 'old', contextWindow: 8192 }] } })
      assert.deepEqual(result.protected, [key])
      assert.deepEqual(settings.value.providers[key], customized)
    }
  })

  it('refuses a changed provider snapshot on settings conflict retry', async () => {
    const key = 'commandcode-goat-autosync'
    const original = { [key]: { models: [{ id: 'old' }] } }
    const settings = fakeSettings({ value: { providers: structuredClone(original) }, conflicts: 1,
      onConflict: () => ({ providers: { [key]: { models: [{ id: 'old', contextWindow: 1234 }] } } }) })
    await assert.rejects(() => syncPlan({ settings, plan: 'goat', routes, expectedProviders: original,
      staleCode: 'preview-stale' }), { code: 'preview-stale' })
    assert.equal(settings.value.providers[key].models[0].contextWindow, 1234)
    assert.equal(settings.writes.length, 1)
  })

  it('validates every channel before writing the tier', async () => {
    const settings = fakeSettings({ value: { providers: {
      'commandcode-pro-anthropic': { modelOverrides: { a: {} } },
    } } })
    await assert.rejects(() => syncPlan({ settings, plan: 'pro', routes: {
      openai: ENTRIES, anthropic: ENTRIES,
    } }), (error) => error.code === SYNC_CODES.overrides)
    assert.equal(settings.writes.length, 0)
    assert.equal(settings.value.providers['commandcode-pro-autosync'], undefined)
  })

  it('commits all channels in a single mutation', async () => {
    const settings = fakeSettings()
    const result = await syncPlan({ settings, plan: 'pro', routes: {
      openai: ENTRIES, anthropic: ENTRIES,
    } })
    assert.equal(settings.writes.length, 1)
    assert.equal(result.routes.length, 2)
    assert.ok(settings.value.providers['commandcode-pro-anthropic'])
    assert.ok(settings.value.providers['commandcode-pro-autosync'])
  })

  it('writes the routes that hold models and reports the empty ones as skipped', async () => {
    const settings = fakeSettings()
    const result = await syncPlan({ settings, plan: 'goat', routes })
    assert.equal(result.routes.length, 1)
    assert.equal(result.routes[0].key, 'commandcode-goat-autosync')
    assert.deepEqual(result.skipped, ['anthropic', 'responses'])
  })

  it('writes a second route for a tier that holds Claude models', async () => {
    const settings = fakeSettings()
    const result = await syncPlan({ settings, plan: 'pro', routes: { openai: [], anthropic: ENTRIES, responses: [] } })
    assert.deepEqual(result.routes.map((route) => route.key), ['commandcode-pro-anthropic'])
    assert.equal(settings.value.providers['commandcode-pro-anthropic'].api, 'anthropic-messages')
  })

  it('reports an empty selection rather than creating an unservable route', async () => {
    const settings = fakeSettings()
    await assert.rejects(
      () => syncPlan({ settings, plan: 'goat', routes: { openai: [], anthropic: [], responses: [] } }),
      (error) => {
        assert.equal(error.code, SYNC_CODES.nothing)
        assert.match(error.message, /GOAT/)
        return true
      },
    )
    assert.equal(settings.writes.length, 0)
  })
})

describe('sectionsReferencing', () => {
  /** The two sections that name a provider in the profile this plugin runs in. */
  const profile = {
    describe: () => [
      { ns: LLM_PI_AI_NS, value: { providers: {} } },
      { ns: 'agent-default-model', value: { provider: 'commandcode-goat-autosync', model: 'x' } },
      { ns: 'subagent-model-selection', value: { allowedModels: [{ provider: 'commandcode-pro-autosync', model: 'y' }] } },
      { ns: 'ui-theme', value: { preference: 'system' } },
    ],
  }

  it('names the sections that still point at a route that was just removed', () => {
    // Deleting a provider row can strand the profile's default model, and a
    // dangling provider reference is a model picker that loses its default with
    // no explanation at all.
    assert.deepEqual(sectionsReferencing(profile, ['commandcode-goat-autosync']), ['agent-default-model: commandcode-goat-autosync'])
    assert.deepEqual(
      sectionsReferencing(profile, ['commandcode-goat-autosync', 'commandcode-pro-autosync']),
      ['agent-default-model: commandcode-goat-autosync', 'subagent-model-selection: commandcode-pro-autosync'],
    )
  })

  it('never reports the provider section it just wrote to', () => {
    assert.deepEqual(sectionsReferencing({ describe: () => [{ ns: LLM_PI_AI_NS, value: { providers: { 'commandcode-goat-autosync': {} } } }] }, ['commandcode-goat-autosync']), [])
  })

  it('skips a renamed provider section and matches complete keys', () => {
    const key = 'commandcode-goat-autosync'
    const settings = { describe: () => [
      { ns: 'renamed-pi', schema: { dict: { providers: {} } }, value: { providers: { [key]: {} } } },
      { ns: 'other', value: { provider: `${key}-custom` } },
      { ns: 'default-model', value: { provider: key } },
    ] }
    assert.deepEqual(sectionsReferencing(settings, [key]), [`default-model: ${key}`])
  })

  it('also catches a route written as one provider-qualified model id', () => {
    // `"commandcode-goat-autosync/deepseek/deepseek-v4.1-flash"` names the same
    // route as the two-field form, and the profile is not the only place that
    // can hold it. A key that merely *starts* the same way still must not match.
    const key = 'commandcode-goat-autosync'
    const settings = { describe: () => [
      { ns: 'qualified', value: { model: `${key}/deepseek/deepseek-v4.1-flash` } },
      { ns: 'similar', value: { model: `${key}-2/deepseek/deepseek-v4.1-flash` } },
      { ns: 'bare-prefix', value: { note: `${key} rules` } },
    ] }
    assert.deepEqual(sectionsReferencing(settings, [key]), [`qualified: ${key}`])
  })

  it('answers nothing for nothing, and survives a section it cannot read', async () => {
    assert.deepEqual(sectionsReferencing(profile, []), [])
    assert.deepEqual(sectionsReferencing(undefined, ['k']), [])
    const circular = { self: undefined }
    circular.self = circular
    assert.deepEqual(sectionsReferencing({ describe: () => [{ ns: 'weird', value: circular }] }, ['k']), [])
  })
})

describe('pruneGeneratedRoutes', () => {
  const providers = {
    'commandcode-goat-autosync': { models: [{ id: 'a' }] },
    'commandcode-goat-anthropic': { models: [{ id: 'claude-a' }] },
    'commandcode-pro-autosync': { models: [{ id: 'a' }, { id: 'b' }] },
    'commandcode-max-autosync': { models: [{ id: 'a' }] },
  }

  it('removes the other tiers and keeps the selected one', async () => {
    const settings = fakeSettings({ value: { providers: { ...providers } } })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat' })

    assert.deepEqual(result.removed.sort(), ['commandcode-max-autosync', 'commandcode-pro-autosync'])
    assert.deepEqual(result.kept.sort(), ['commandcode-goat-anthropic', 'commandcode-goat-autosync'])
    assert.deepEqual(Object.keys(settings.value.providers).sort(), ['commandcode-goat-anthropic', 'commandcode-goat-autosync'])
    // One write for the whole sweep, so a partial prune cannot happen.
    assert.equal(settings.writes.length, 1)
    assert.deepEqual(settings.writes[0].ops, [
      { op: 'unset', path: ['providers', 'commandcode-pro-autosync'] },
      { op: 'unset', path: ['providers', 'commandcode-max-autosync'] },
    ])
  })

  it('never touches a route it did not generate', async () => {
    const settings = fakeSettings({
      value: {
        providers: {
          ...providers,
          'my-own-gateway': { models: [] },
          'commandcode-goat-custom': { models: [] },
          commandcode: { models: [] },
        },
      },
    })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat' })
    assert.deepEqual(result.removed.sort(), ['commandcode-max-autosync', 'commandcode-pro-autosync'])
    for (const key of ['my-own-gateway', 'commandcode-goat-custom', 'commandcode']) {
      assert.ok(settings.value.providers[key] !== undefined, `${key} must survive`)
    }
  })

  it('reports a route the user customized instead of deleting it', async () => {
    const settings = fakeSettings({
      value: {
        providers: {
          ...providers,
          'commandcode-pro-anthropic': { modelOverrides: { 'x/y': { contextWindow: 1000 } }, models: [] },
        },
      },
    })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat' })
    assert.deepEqual(result.protected, ['commandcode-pro-anthropic'])
    assert.ok(settings.value.providers['commandcode-pro-anthropic'] !== undefined)
    assert.ok(!result.removed.includes('commandcode-pro-anthropic'))
  })

  it('protects custom connection settings and modified models while pruning', async () => {
    const settings = fakeSettings({ value: { providers: {
      'commandcode-pro-autosync': { baseURL: 'https://custom.example', models: [{ id: 'a' }] },
      'commandcode-max-autosync': { models: [{ id: 'a', contextWindow: 1234 }] },
    } } })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat', previousInventories: {
      pro: { openai: [{ id: 'a' }] }, max: { openai: [{ id: 'a', contextWindow: 8192 }] },
    } })
    assert.deepEqual(result.removed, [])
    assert.deepEqual(result.protected.sort(), ['commandcode-max-autosync', 'commandcode-pro-autosync'])
  })

  it('prunes a parsed generated route whose only model delta is materialized empty compat', async () => {
    // DSH parses every model through Schemastery and materializes empty Chat
    // template switches. Comparing that parsed shape against the raw generated
    // baseline used to make every real route look hand-edited, so switching
    // plans left ghost providers behind.
    const settings = fakeSettings({ value: { providers: {
      'commandcode-pro-anthropic': {
        apiKeyEnv: 'COMMANDCODE_API_KEY',
        displayName: 'Command | pro · Claude',
        api: 'anthropic-messages',
        baseURL: 'https://api.commandcode.ai/provider',
        defaultContextWindow: 131072,
        defaultMaxTokens: 32768,
        defaultInput: ['text'],
        streamIdleTimeoutMs: 300000,
        maxRequestImages: 50,
        requestImagePixelBudget: 4194304,
        compat: { chatTemplateKwargs: {}, chatTemplateArgs: {} },
        models: [{
          id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', contextWindow: 1000000,
          input: ['text', 'image'], reasoningEfforts: { off: null, medium: 'medium' },
          compat: { chatTemplateKwargs: {}, chatTemplateArgs: {} },
        }],
      },
      'commandcode-pro-responses': {
        apiKeyEnv: 'COMMANDCODE_API_KEY',
        displayName: 'Command | pro · Responses',
        api: 'openai-responses',
        baseURL: 'https://api.commandcode.ai/provider/v1',
        defaultContextWindow: 131072,
        defaultMaxTokens: 32768,
        defaultInput: ['text'],
        compat: { chatTemplateKwargs: {}, chatTemplateArgs: {} },
        models: [{ id: 'gpt-5.5', name: 'GPT-5.5', contextWindow: 400000, input: ['text', 'image'], reasoningEfforts: { off: null, medium: 'medium' } }],
      },
    } } })
    const previousInventories = {
      pro: {
        anthropic: [{
          id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', contextWindow: 1000000,
          input: ['text', 'image'], reasoningEfforts: { off: null, medium: 'medium' },
        }],
        responses: [{ id: 'gpt-5.5', name: 'GPT-5.5', contextWindow: 400000, input: ['text', 'image'], reasoningEfforts: { off: null, medium: 'medium' } }],
      },
    }
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat', previousInventories })
    assert.deepEqual(result.removed.sort(), ['commandcode-pro-anthropic', 'commandcode-pro-responses'])
    assert.deepEqual(result.protected, [])
    assert.equal(settings.value.providers['commandcode-pro-anthropic'], undefined)
    assert.equal(settings.value.providers['commandcode-pro-responses'], undefined)
  })

  it('recognises a parsed legacy two-field generated compat as plugin-owned while pruning', async () => {
    const settings = fakeSettings({ value: { providers: {
      'commandcode-pro-autosync': {
        apiKeyEnv: 'COMMANDCODE_API_KEY',
        displayName: 'Command | pro',
        api: 'openai-completions',
        baseURL: 'https://api.commandcode.ai/provider/v1',
        defaultContextWindow: 1000000,
        defaultMaxTokens: 128000,
        defaultInput: ['text'],
        // Shape produced by 0.8.2 / DSH 0.2 schema materialization.
        compat: { thinkingFormat: 'openai', supportsReasoningEffort: true, chatTemplateKwargs: {}, chatTemplateArgs: {} },
        models: [{ id: 'vendor/a', input: ['text'], reasoningEfforts: { off: null, medium: 'medium' } }],
      },
    } } })
    const previousInventories = { pro: { openai: [{ id: 'vendor/a', input: ['text'], reasoningEfforts: { off: null, medium: 'medium' } }] } }
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat', previousInventories })
    assert.deepEqual(result.removed, ['commandcode-pro-autosync'])
    assert.deepEqual(result.protected, [])

    const custom = fakeSettings({ value: { providers: {
      'commandcode-pro-autosync': {
        apiKeyEnv: 'COMMANDCODE_API_KEY', displayName: 'Command | pro', api: 'openai-completions',
        baseURL: 'https://api.commandcode.ai/provider/v1',
        compat: { thinkingFormat: 'deepseek', supportsReasoningEffort: true },
        models: [{ id: 'vendor/a', input: ['text'] }],
      },
    } } })
    const protectedResult = await pruneGeneratedRoutes({ settings: custom, plan: 'goat', previousInventories })
    assert.deepEqual(protectedResult.protected, ['commandcode-pro-autosync'])
  })

  it('uses the configured deployment target as the generated baseline when cfg is passed', async () => {
    const cfg = {
      targetApiKeyEnv: 'TEAM_KEY',
      targetBaseURL: 'https://gateway.team.example/v1',
      targetCompat: { requiresToolsWithToolHistory: true },
      targetAnthropicCompat: { supportsMessageThreads: true },
      targetResponsesCompat: { supportsDeveloperRole: true },
    }
    const build = () => ({
      'commandcode-pro-autosync': buildRouteProfile({ key: 'commandcode-pro-autosync', route: 'openai', entries: [{ id: 'a' }], plan: 'pro', cfg }),
      'commandcode-pro-anthropic': buildRouteProfile({ key: 'commandcode-pro-anthropic', route: 'anthropic', entries: [{ id: 'claude-a' }], plan: 'pro', cfg }),
      'commandcode-pro-responses': buildRouteProfile({ key: 'commandcode-pro-responses', route: 'responses', entries: [{ id: 'gpt-a' }], plan: 'pro', cfg }),
    })
    const settings = fakeSettings({ value: { providers: build() } })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat', cfg })
    assert.deepEqual(result.removed.sort(), [
      'commandcode-pro-anthropic', 'commandcode-pro-autosync', 'commandcode-pro-responses',
    ])
    assert.deepEqual(result.protected, [])

    // Without cfg every one of those target fields looks hand-written: the
    // generated baseline is still the built-in default profile.
    const blind = fakeSettings({ value: { providers: build() } })
    const withoutCfg = await pruneGeneratedRoutes({ settings: blind, plan: 'goat' })
    assert.deepEqual(withoutCfg.removed, [])
    assert.deepEqual(withoutCfg.protected.sort(), [
      'commandcode-pro-anthropic', 'commandcode-pro-autosync', 'commandcode-pro-responses',
    ])
  })

  it('recognises the versioned Anthropic baseURL earlier releases wrote as plugin-owned', async () => {
    for (const cfg of [{}, { targetBaseURL: 'https://api.commandcode.ai/provider/v1' }]) {
      const generated = buildRouteProfile({
        key: 'commandcode-pro-anthropic', route: 'anthropic', entries: [{ id: 'claude-a' }], plan: 'pro', cfg,
      })
      const legacyBase = `${cfg.targetBaseURL ?? 'https://api.commandcode.ai/provider/v1'}`
      assert.equal(generated.baseURL, 'https://api.commandcode.ai/provider')
      const settings = fakeSettings({ value: { providers: {
        'commandcode-pro-anthropic': { ...generated, baseURL: legacyBase },
      } } })
      const result = await pruneGeneratedRoutes({ settings, plan: 'goat', cfg })
      assert.deepEqual(result.removed, ['commandcode-pro-anthropic'], legacyBase)
      assert.deepEqual(result.protected, [], legacyBase)
    }
  })

  it('still protects a genuinely custom Anthropic baseURL, with or without a trailing /v1', async () => {
    for (const base of ['https://my.proxy/provider/v1', 'https://my.proxy/provider', 'https://my.proxy/v2']) {
      const generated = buildRouteProfile({
        key: 'commandcode-pro-anthropic', route: 'anthropic', entries: [{ id: 'claude-a' }], plan: 'pro',
      })
      const settings = fakeSettings({ value: { providers: {
        'commandcode-pro-anthropic': { ...generated, baseURL: base },
      } } })
      const result = await pruneGeneratedRoutes({ settings, plan: 'goat' })
      assert.deepEqual(result.protected, ['commandcode-pro-anthropic'], base)
      assert.deepEqual(result.removed, [], base)
    }
  })

  it('keeps genuinely custom connection settings and compat protected when cfg is supplied', async () => {
    const cfg = {
      targetApiKeyEnv: 'TEAM_KEY',
      targetBaseURL: 'https://gateway.team.example/v1',
      targetCompat: { requiresToolsWithToolHistory: true },
      targetAnthropicCompat: { supportsMessageThreads: true },
    }
    const cases = [
      ['commandcode-pro-autosync', 'openai', { apiKeyEnv: 'OTHER_KEY' }],
      ['commandcode-pro-autosync', 'openai', { baseURL: 'https://custom.example/v1' }],
      ['commandcode-pro-autosync', 'openai', { compat: { thinkingFormat: 'deepseek', supportsReasoningEffort: true } }],
      ['commandcode-pro-anthropic', 'anthropic', { baseURL: 'https://custom.example' }],
      ['commandcode-pro-anthropic', 'anthropic', { compat: { supportsMessageThreads: false } }],
    ]
    for (const [key, route, override] of cases) {
      const base = buildRouteProfile({ key, route, entries: [{ id: 'x' }], plan: 'pro', cfg })
      const settings = fakeSettings({ value: { providers: { [key]: { ...base, ...override } } } })
      const result = await pruneGeneratedRoutes({ settings, plan: 'goat', cfg })
      assert.deepEqual(result.protected, [key], JSON.stringify(override))
      assert.ok(settings.value.providers[key] !== undefined)
    }
  })

  it('writes nothing when there is nothing stale, and limits itself to the keys it is given', async () => {
    const settings = fakeSettings({ value: { providers: { 'commandcode-goat-autosync': { models: [] } } } })
    const result = await pruneGeneratedRoutes({ settings, plan: 'goat' })
    assert.deepEqual(result, { plan: 'goat', removed: [], kept: ['commandcode-goat-autosync'], protected: [] })
    assert.equal(settings.writes.length, 0)

    const scoped = fakeSettings({ value: { providers: { ...providers } } })
    const limited = await pruneGeneratedRoutes({ settings: scoped, plan: 'goat', keys: ['commandcode-pro-autosync'] })
    assert.deepEqual(limited.removed, ['commandcode-pro-autosync'])
    assert.ok(scoped.value.providers['commandcode-max-autosync'] !== undefined)
  })

  it('refuses to sweep where there is nowhere to write', async () => {
    await assert.rejects(
      () => pruneGeneratedRoutes({ settings: fakeSettings({ registered: false }), plan: 'goat' }),
      (error) => error.code === SYNC_CODES.noProvider,
    )
  })
})
