import { providerKey, ROUTE_ORDER } from './catalog.js'

export const REASONING_PRESETS = ['auto', 'off', 'balanced', 'deep', 'custom']
export const MODEL_OVERRIDE_FIELDS = ['name', 'input', 'contextWindow', 'maxTokens', 'reasoningEfforts', 'compat']
const EFFORTS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
const ALLOWED = new Set(['favorite', 'hidden', 'displayName', 'reasoningPreset', 'reasoningEfforts', 'contextWindow', 'maxTokens'])
export const MAX_DISPLAY_NAME_LENGTH = 120
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Remove the empty Chat-template switches DSH / Schemastery materializes onto
 * every parsed model profile. They state nothing; treating them as a manual
 * edit used to overwrite generated compat such as `forceAdaptiveThinking` and
 * pin the empty block forever.
 */
export function explicitCompat(value) {
  if (!object(value)) return {}
  const explicit = {}
  for (const [field, setting] of Object.entries(value)) {
    if ((field === 'chatTemplateArgs' || field === 'chatTemplateKwargs')
      && object(setting) && Object.keys(setting).length === 0) continue
    explicit[field] = setting
  }
  return explicit
}

/**
 * Canonical model shape for ownership/diff comparisons. Removes only fields
 * DSH materializes without adding a claim (empty compat switches, empty input
 * array), while keeping every real user or generated value intact.
 */
export function normalizeModelForComparison(model) {
  if (!object(model)) return model
  const copy = structuredClone(model)
  if ('compat' in copy) {
    const compat = explicitCompat(copy.compat)
    if (Object.keys(compat).length === 0) delete copy.compat
    else copy.compat = compat
  }
  if (Array.isArray(copy.input) && copy.input.length === 0) delete copy.input
  return copy
}

export function stableJSON(value) {
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(',')}]`
  if (object(value)) return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort()
    .map((key) => `${JSON.stringify(key)}:${stableJSON(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

export function validateModelPreferences(value = {}) {
  if (!object(value)) throw new TypeError('modelPreferences must be an object')
  const entries = []
  for (const [id, preference] of Object.entries(value)) {
    if (!id.trim() || ['__proto__', 'prototype', 'constructor'].includes(id)) throw new TypeError('invalid model id')
    if (!object(preference)) throw new TypeError(`modelPreferences.${id} must be an object`)
    for (const key of Object.keys(preference)) if (!ALLOWED.has(key)) throw new TypeError(`unknown model preference: ${key}`)
    for (const key of ['favorite', 'hidden']) {
      if (preference[key] !== undefined && typeof preference[key] !== 'boolean') throw new TypeError(`${id}.${key} must be boolean`)
    }
    for (const key of ['contextWindow', 'maxTokens']) {
      if (preference[key] !== undefined && (!Number.isSafeInteger(preference[key]) || preference[key] <= 0)) {
        throw new TypeError(`${id}.${key} must be a positive integer`)
      }
    }
    if (preference.displayName !== undefined) {
      if (typeof preference.displayName !== 'string') throw new TypeError(`${id}.displayName must be a string`)
      const displayName = preference.displayName.trim()
      if (!displayName || displayName.length > MAX_DISPLAY_NAME_LENGTH
        || /[\u0000-\u001f\u007f]/.test(displayName)) {
        throw new TypeError(`${id}.displayName must be 1-${MAX_DISPLAY_NAME_LENGTH} printable characters`)
      }
    }
    if (preference.reasoningPreset !== undefined && !REASONING_PRESETS.includes(preference.reasoningPreset)) {
      throw new TypeError(`${id}: unknown reasoning preset`)
    }
    const mapping = preference.reasoningEfforts
    if (mapping !== undefined && mapping !== false) {
      if (!object(mapping) || !Object.keys(mapping).some((key) => key !== 'off')) throw new TypeError(`${id}: empty reasoning mapping`)
      for (const [level, wire] of Object.entries(mapping)) {
        if (!EFFORTS.has(level) || !(typeof wire === 'string' && wire.trim() || level === 'off' && wire === null)) {
          throw new TypeError(`${id}: invalid reasoning mapping ${level}`)
        }
      }
    }
    if (preference.reasoningPreset === 'custom' && mapping === undefined) throw new TypeError(`${id}: custom reasoning needs a mapping`)
    const copy = structuredClone(preference)
    if (copy.displayName !== undefined) copy.displayName = copy.displayName.trim()
    entries.push([id, copy])
  }
  return Object.fromEntries(entries)
}

/**
 * Models which a disabled "enable new models automatically" policy keeps off.
 * An explicit `hidden: false` is the durable manual opt-in; it is the only
 * user choice that can admit a model the policy does not yet know. Older
 * state without `knownModelIds` is treated as knowing its previous snapshot,
 * so an upgrade never disables models which were already offered.
 */
export function autoDisabledModelIds(routes, { preferences = {}, autoEnableNewModels = true, knownModelIds = [] } = {}) {
  if (autoEnableNewModels !== false) return new Set()
  const validated = validateModelPreferences(preferences)
  const known = new Set(Array.isArray(knownModelIds) ? knownModelIds : [])
  const disabled = new Set()
  for (const route of ROUTE_ORDER) for (const model of routes?.[route] ?? []) {
    const pref = validated[model.id] ?? {}
    if (pref.hidden === false) continue
    if (!known.has(model.id)) disabled.add(`${route}/${model.id}`)
  }
  return disabled
}

/** Apply explicit choices after discovery; hidden always wins over favorite. */
export function applyModelPreferences(routes, { preferences = {}, onlyFavorites = false, maxContextWindow = 0,
  autoEnableNewModels = true, knownModelIds = [] } = {}) {
  const validated = validateModelPreferences(preferences)
  const autoDisabled = autoDisabledModelIds(routes, { preferences: validated, autoEnableNewModels, knownModelIds })
  return Object.fromEntries(ROUTE_ORDER.map((route) => [route, (routes?.[route] ?? []).flatMap((model) => {
    const pref = validated[model.id] ?? {}
    if (pref.hidden || autoDisabled.has(`${route}/${model.id}`) || onlyFavorites && !pref.favorite) return []
    const next = structuredClone(model)
    for (const key of ['contextWindow', 'maxTokens']) if (pref[key] !== undefined) next[key] = pref[key]
    if (pref.displayName !== undefined) {
      // The catalog communicates a Free deal only through the name suffix; a
      // personal display name must not erase that shopping fact. Keep one suffix
      // even if the user already typed it.
      const freeSuffix = typeof next.name === 'string' && next.name.endsWith(' · Free') ? ' · Free' : ''
      next.name = pref.displayName.endsWith(' · Free') ? pref.displayName : `${pref.displayName}${freeSuffix}`
    }
    if (maxContextWindow > 0) next.contextWindow = Math.min(next.contextWindow ?? maxContextWindow, maxContextWindow)
    // DSH / pi-ai model metadata can explicitly declare a non-reasoning model
    // (`reasoningEfforts: false`). A UI preset must never turn that back into a
    // positive effort map, or the adapter sends a reasoning parameter the
    // vendor said the model does not accept.
    const nonReasoning = next.reasoningEfforts === false
    if (pref.reasoningPreset === 'off') next.reasoningEfforts = false
    if (pref.reasoningPreset === 'balanced' && !nonReasoning) next.reasoningEfforts = { off: null, medium: 'medium' }
    if (pref.reasoningPreset === 'deep' && !nonReasoning) {
      // The Deep preset keeps the strongest level a generated model actually
      // exposes. Models with an opt-in max mapping get both high and max in
      // the model picker; models without it keep the conservative high map.
      const original = next.reasoningEfforts
      next.reasoningEfforts = { off: null, high: 'high', ...original && typeof original === 'object' && typeof original.max === 'string' ? { max: original.max } : {} }
    }
    // A custom positive map is still a preset: it cannot opt a model the
    // catalog/API declared non-reasoning back into sending effort fields.
    if (pref.reasoningPreset === 'custom') next.reasoningEfforts = nonReasoning ? false : structuredClone(pref.reasoningEfforts)
    if (pref.reasoningEfforts === false && pref.reasoningPreset === undefined) next.reasoningEfforts = false
    return [next]
  })]))
}

/** Preserve explicit model edits by comparing live values to the last generated values. */
export function preserveModelOverrides(routes, providers, previousGenerated, plan) {
  const kept = []
  const next = Object.fromEntries(ROUTE_ORDER.map((route) => {
    const live = new Map((providers?.[providerKey(plan, route)]?.models ?? []).map((model) => [model.id, model]))
    const baseline = new Map((previousGenerated?.[route] ?? []).map((model) => [model.id, model]))
    return [route, (routes?.[route] ?? []).map((model) => {
      const current = live.get(model.id)
      if (!current) return structuredClone(model)
      const previous = baseline.get(model.id)
      const result = structuredClone(model)
      for (const field of MODEL_OVERRIDE_FIELDS) {
        if (current[field] === undefined) continue
        if (field === 'compat') {
          const currentExplicit = explicitCompat(current.compat)
          // Only materialized empty switches: nothing the reader chose.
          if (Object.keys(currentExplicit).length === 0) continue
          if (previous) {
            if (stableJSON(currentExplicit) === stableJSON(explicitCompat(previous.compat))) continue
          } else if (stableJSON(currentExplicit) === stableJSON(explicitCompat(model.compat))) {
            continue
          }
          // Keep generated fields (for example forceAdaptiveThinking) and let
          // only explicit reader edits win over them.
          result.compat = { ...(object(model.compat) ? model.compat : {}), ...currentExplicit }
          kept.push({ route, id: model.id, field, legacy: !previous })
          continue
        }
        // Legacy migration has no baseline. Keep differing capability values
        // conservatively; names remain managed until a baseline exists.
        if (!previous && field === 'name') continue
        if (stableJSON(current[field]) === stableJSON((previous ?? model)[field])) continue
        result[field] = structuredClone(current[field])
        kept.push({ route, id: model.id, field, legacy: !previous })
      }
      return result
    })]
  }))
  return { routes: next, kept }
}

export function inventoryFromProviders(providers, plan) {
  return Object.fromEntries(ROUTE_ORDER.map((route) => [route, structuredClone(providers?.[providerKey(plan, route)]?.models ?? [])]))
}

export function diffModels(previous, next) {
  // Compare canonical shapes: DSH materializes empty defaults (for example
  // `compat: { chatTemplateArgs: {}, chatTemplateKwargs: {} }`) onto parsed
  // models. Without normalizing both sides, every preview after the first
  // reports every model as changed on `compat` although nothing effective did.
  const flatten = (routes) => new Map(ROUTE_ORDER.flatMap((route) => (routes?.[route] ?? []).map((model) => [`${route}/${model.id}`, { route, ...normalizeModelForComparison(model) }])))
  const before = flatten(previous), after = flatten(next)
  const added = [], removed = [], updated = []
  for (const [key, model] of after) {
    if (!before.has(key)) added.push(model)
    else if (stableJSON(before.get(key)) !== stableJSON(model)) {
      const old = before.get(key)
      const fields = [...new Set([...Object.keys(old), ...Object.keys(model)])]
        .filter((field) => stableJSON(old[field]) !== stableJSON(model[field]))
      updated.push({ route: model.route, id: model.id, fields, before: old, after: model })
    }
  }
  for (const [key, model] of before) if (!after.has(key)) removed.push(model)
  return { added, removed, updated, unchanged: after.size - added.length - updated.length,
    summary: { added: added.length, removed: removed.length, updated: updated.length, total: after.size } }
}
