import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { applyModelPreferences, diffModels, preserveModelOverrides, validateModelPreferences } from '../lib/model-management.js'
import { evaluateAlerts, appendNotifications, modelChangeEvents, validateAlertThresholds } from '../lib/account-notifications.js'
import { exportConfiguration, previewConfigurationImport, CONFIGURATION_FORMAT } from '../lib/configuration-transfer.js'

const routes = { openai: [{ id: 'a', name: 'A', input: ['text'], contextWindow: 100000, reasoningEfforts: { medium: 'medium' } },
  { id: 'b', input: ['text', 'image'] }], anthropic: [], responses: [] }
describe('model selection and explicit policies', () => {
  it('keeps unseen models off when auto-enable is disabled, admits only an explicit manual opt-in, and preserves known models', () => {
    const before = [{
      openai: [{ id: 'known', name: 'Known' }, { id: 'unseen', name: 'Unseen' }, { id: 'manual', name: 'Manual' }],
      anthropic: [{ id: 'known', name: 'Known on another route' }], responses: [],
    }]
    const none = applyModelPreferences(routes, { autoEnableNewModels: false, knownModelIds: ['a'] })
    assert.deepEqual(none.openai.map((model) => model.id), ['a'], 'only the known model survives')
    const manual = applyModelPreferences(routes, { autoEnableNewModels: false, knownModelIds: ['a'], preferences: { b: { hidden: false } } })
    assert.deepEqual(manual.openai.map((model) => model.id), ['a', 'b'], 'hidden:false is the durable manual opt-in')
    const explicitHide = applyModelPreferences(routes, { autoEnableNewModels: false, knownModelIds: ['a', 'b'], preferences: { b: { hidden: true } } })
    assert.deepEqual(explicitHide.openai.map((model) => model.id), ['a'], 'manual hiding always wins')
    const on = applyModelPreferences(routes, { autoEnableNewModels: true, knownModelIds: [] })
    assert.deepEqual(on.openai.map((model) => model.id), ['a', 'b'], 'auto-enable needs no snapshot')
    const legacy = applyModelPreferences(before[0], { autoEnableNewModels: false, knownModelIds: ['known'] })
    assert.deepEqual(legacy.openai.map((model) => model.id), ['known'])
    assert.deepEqual(legacy.anthropic.map((model) => model.id), ['known'])
  })
  it('filters favorites and hidden models, and applies reasoning/cap preferences', () => {
    const next = applyModelPreferences(routes, { onlyFavorites: true, maxContextWindow: 16000,
      preferences: { a: { favorite: true, reasoningPreset: 'deep', maxTokens: 2048 }, b: { favorite: true, hidden: true } } })
    assert.deepEqual(next.openai.map((model) => model.id), ['a'])
    assert.deepEqual(next.openai[0].reasoningEfforts, { off: null, high: 'high' })
    assert.equal(next.openai[0].contextWindow, 16000)
    assert.equal(next.openai[0].maxTokens, 2048)
    assert.equal(routes.openai[0].contextWindow, 100000)
  })
  it('keeps the Max slot in the Deep preset, using native max where advertised and High as the safe fallback', () => {
    const generated = {
      openai: [{ id: 'deepseek', reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'high' } }],
      anthropic: [{ id: 'claude', reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' } }], responses: [],
    }
    const next = applyModelPreferences(generated, { preferences: {
      deepseek: { reasoningPreset: 'deep' }, claude: { reasoningPreset: 'deep' },
    } })
    assert.deepEqual(next.openai[0].reasoningEfforts, { off: null, high: 'high', max: 'high' })
    assert.deepEqual(next.anthropic[0].reasoningEfforts, { off: null, high: 'high', max: 'max' })
    assert.equal(next.openai[0].reasoningEfforts.max, 'high', 'unsupported native Max degrades to High instead of an invalid wire request')
  })
  it('rejects invalid mappings, bad caps and unsafe ids', () => {
    for (const preference of [{ contextWindow: 1.5 }, { maxTokens: -1 }, { reasoningPreset: 'custom' },
      { reasoningEfforts: { off: null } }, { reasoningEfforts: { high: null } }, { surprise: true }]) {
      assert.throws(() => validateModelPreferences({ a: preference }))
    }
    assert.throws(() => validateModelPreferences(JSON.parse('{"__proto__":{}}')))
  })
  it('validates, trims and applies custom display names while retaining a Free deal suffix', () => {
    const input = { a: { displayName: '  My Model  ' } }
    const validated = validateModelPreferences(input)
    assert.equal(validated.a.displayName, 'My Model')
    assert.equal(input.a.displayName, '  My Model  ', 'validation must not mutate the caller preference')
    for (const displayName of ['', '   ', 'x'.repeat(121), 'line\nbreak', 42, null]) {
      assert.throws(() => validateModelPreferences({ a: { displayName } }), TypeError)
    }
    const free = applyModelPreferences({
      openai: [{ id: 'a', name: 'Catalog A · Free' }], anthropic: [], responses: [],
    }, { preferences: { a: { displayName: '我的模型' } } })
    assert.equal(free.openai[0].name, '我的模型 · Free', 'Free is a deal fact and survives a custom display name once')
    const typedFree = applyModelPreferences({
      openai: [{ id: 'a', name: 'Catalog A · Free' }], anthropic: [], responses: [],
    }, { preferences: { a: { displayName: '我的模型 · Free' } } })
    assert.equal(typedFree.openai[0].name, '我的模型 · Free')
    const plain = applyModelPreferences({
      openai: [{ id: 'b', name: 'Catalog B' }], anthropic: [], responses: [],
    }, { preferences: { b: { displayName: 'B 自定义' } } })
    assert.equal(plain.openai[0].name, 'B 自定义')
  })
  it('accepts the schema-advertised false effort value and never flips a non-reasoning model back on', () => {
    assert.deepEqual(validateModelPreferences({ a: { reasoningPreset: 'custom', reasoningEfforts: false } }).a.reasoningEfforts, false)
    const nonReasoning = { openai: [{ id: 'mini', reasoningEfforts: false }], anthropic: [], responses: [] }
    for (const reasoningPreset of ['balanced', 'deep', 'auto']) {
      const result = applyModelPreferences(nonReasoning, { preferences: { mini: { reasoningPreset } } })
      assert.equal(result.openai[0].reasoningEfforts, false, reasoningPreset)
    }
    const customOnNonReasoning = applyModelPreferences(nonReasoning, { preferences: { mini: { reasoningPreset: 'custom', reasoningEfforts: { off: null, high: 'high' } } } })
    assert.equal(customOnNonReasoning.openai[0].reasoningEfforts, false, 'custom positive mappings do not re-enable non-reasoning models')
    const off = applyModelPreferences({ openai: [{ id: 'r', reasoningEfforts: { medium: 'medium' } }], anthropic: [], responses: [] }, { preferences: { r: { reasoningPreset: 'custom', reasoningEfforts: false } } })
    assert.equal(off.openai[0].reasoningEfforts, false)
  })
  it('keeps manual fields while refreshing fields that were not edited', () => {
    const before = { openai: [{ id: 'a', name: 'Old', contextWindow: 100000, maxTokens: 1000 }] }
    const providers = { 'commandcode-goat-autosync': { models: [{ id: 'a', name: 'Old', contextWindow: 50000, maxTokens: 1000 }] } }
    const proposed = { openai: [{ id: 'a', name: 'New', contextWindow: 200000, maxTokens: 2000 }] }
    const result = preserveModelOverrides(proposed, providers, before, 'goat')
    assert.deepEqual(result.routes.openai[0], { id: 'a', name: 'New', contextWindow: 50000, maxTokens: 2000 })
    assert.deepEqual(result.kept.map((field) => field.field), ['contextWindow'])
  })
  it('does not treat Schemastery-materialized empty model compat as a manual override', () => {
    const before = { anthropic: [{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', input: ['text', 'image'] }] }
    const providers = {
      'commandcode-goat-anthropic': {
        models: [{
          id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', input: ['text', 'image'],
          compat: { chatTemplateKwargs: {}, chatTemplateArgs: {} },
        }],
      },
    }
    const proposed = {
      anthropic: [{
        id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', input: ['text', 'image'],
        compat: { forceAdaptiveThinking: true },
      }],
    }
    const result = preserveModelOverrides(proposed, providers, before, 'goat')
    assert.deepEqual(result.routes.anthropic[0].compat, { forceAdaptiveThinking: true })
    assert.deepEqual(result.kept, [])

    // A genuine reader edit still survives, without the materialized noise.
    providers['commandcode-goat-anthropic'].models[0].compat = {
      chatTemplateKwargs: {}, chatTemplateArgs: {}, forceAdaptiveThinking: false,
    }
    const edited = preserveModelOverrides(proposed, providers, before, 'goat')
    assert.deepEqual(edited.routes.anthropic[0].compat, { forceAdaptiveThinking: false })
    assert.deepEqual(edited.kept.map((entry) => entry.field), ['compat'])
  })
  it('produces a preview diff with additions, removals and changed capabilities', () => {
    const next = { openai: [{ ...routes.openai[0], input: ['text', 'image'] }, { id: 'c' }] }
    const diff = diffModels(routes, next)
    assert.deepEqual(diff.summary, { added: 1, removed: 1, updated: 1, total: 2 })
    assert.deepEqual(diff.updated[0].fields, ['input'])
    assert.equal(modelChangeEvents(diff, 123).length, 3)
  })
  it('ignores Schemastery-materialized empty compat in preview diffs', () => {
    const parsed = {
      openai: [{ id: 'gpt-5.5', name: 'GPT-5.5', input: ['text', 'image'], compat: { chatTemplateKwargs: {}, chatTemplateArgs: {} } }],
      anthropic: [], responses: [],
    }
    const generated = { openai: [{ id: 'gpt-5.5', name: 'GPT-5.5', input: ['text', 'image'] }], anthropic: [], responses: [] }
    const diff = diffModels(parsed, generated)
    assert.deepEqual(diff.summary, { added: 0, removed: 0, updated: 0, total: 1 })
    assert.deepEqual(diffModels(generated, parsed).summary, { added: 0, removed: 0, updated: 0, total: 1 })
  })
})
describe('quota reminders and change notifications', () => {
  it('alerts once on crossing, re-arms after recovery and respects window reset', () => {
    const thresholds = { enabled: true }
    const report = (used, resetAt = 10) => ({ credits: { fiveHour: { used, cap: 100, resetAt } } })
    const first = evaluateAlerts(report(85), thresholds, {}, 1)
    assert.equal(first.events.length, 1)
    assert.equal(evaluateAlerts(report(90), thresholds, first.state, 2).events.length, 0)
    const outage = evaluateAlerts({}, thresholds, first.state, 2)
    assert.equal(evaluateAlerts(report(90), thresholds, outage.state, 3).events.length, 0)
    const recovered = evaluateAlerts(report(50), thresholds, first.state, 3)
    assert.equal(evaluateAlerts(report(85), thresholds, recovered.state, 4).events.length, 1)
    assert.equal(evaluateAlerts(report(85, 20), thresholds, first.state, 5).events.length, 1)
  })
  it('does not invent zero balances when fields are missing and bounds/deduplicates history', () => {
    assert.equal(evaluateAlerts({ credits: {} }, { enabled: true }).events.length, 0)
    assert.deepEqual(appendNotifications([{ id: 'old' }], [{ id: 'new' }, { id: 'new' }], 1), [{ id: 'new' }])
    assert.equal(evaluateAlerts({ credits: { monthlyCredits: 1, purchasedCredits: 0, freeCredits: 0 } }, { enabled: false }).events.length, 0)
  })
})
describe('portable configuration transfer', () => {
  it('does not export keys, credential references, endpoints or headers', () => {
    const doc = exportConfiguration({ plan: 'goat', modelPreferences: { a: { favorite: true } }, targetApiKeyEnv: 'SECRET_REF',
      targetBaseURL: 'https://secret-host.invalid', targetCompat: {}, headers: { authorization: 'secret' }, apiKey: 'secret' }, 0)
    const serialized = JSON.stringify(doc)
    assert.equal(serialized.includes('secret'), false)
    assert.equal(serialized.includes('SECRET_REF'), false)
    assert.deepEqual(Object.keys(doc.configuration), ['plan', 'modelPreferences'])
  })
  it('previews merge and replace without changing the current configuration', () => {
    const current = { plan: 'goat', modelPreferences: { a: { favorite: true } }, onlyFavorites: false }
    const doc = exportConfiguration({ plan: 'pro', modelPreferences: { b: { hidden: true } } }, 0)
    const merged = previewConfigurationImport(doc, current)
    assert.deepEqual(Object.keys(merged.configuration.modelPreferences), ['a', 'b'])
    assert.equal(current.plan, 'goat')
    const replaced = previewConfigurationImport(doc, current, 'replace')
    assert.ok(replaced.changes.some((op) => op.key === 'onlyFavorites' && op.op === 'unset'))
    assert.equal(merged.baseSignature.length, 64)
  })
  it('rejects unsupported or connection-changing imports', () => {
    assert.throws(() => previewConfigurationImport({ format: CONFIGURATION_FORMAT, version: 2 }, {}))
    assert.throws(() => previewConfigurationImport({ format: CONFIGURATION_FORMAT, version: 1,
      configuration: { targetBaseURL: 'https://evil.invalid' } }, {}))
  })
  it('merges only the alert threshold fields an older document actually contains', () => {
    const current = {
      plan: 'goat',
      alertThresholds: { enabled: true, fiveHourPercent: 95, weeklyPercent: 90, balanceBelow: 2 },
    }
    const partial = {
      format: CONFIGURATION_FORMAT,
      version: 1,
      configuration: { alertThresholds: { enabled: false } },
    }
    const merged = previewConfigurationImport(partial, current)
    assert.deepEqual(merged.configuration.alertThresholds, {
      enabled: false, fiveHourPercent: 95, weeklyPercent: 90, balanceBelow: 2,
    })
    // Replace is still a whole-document operation: a partial threshold object
    // gets the defaults for fields the document did not state.
    const replaced = previewConfigurationImport(partial, current, 'replace')
    assert.deepEqual(replaced.configuration.alertThresholds, {
      enabled: false, fiveHourPercent: 80, weeklyPercent: 80, balanceBelow: 5,
    })
  })
  it('rejects alert keys that exist only on Object.prototype', () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      assert.throws(() => validateAlertThresholds(JSON.parse(`{"${key}":true}`)), /unknown alert setting/)
      assert.throws(() => previewConfigurationImport({
        format: CONFIGURATION_FORMAT,
        version: 1,
        configuration: { alertThresholds: JSON.parse(`{"enabled":true,"${key}":true}`) },
      }, {}), /unknown alert setting/)
    }
  })
})
