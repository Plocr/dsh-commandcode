/**
 * Pure tool-definition normalization for the three provider protocols.
 *
 * STATUS: implemented and unit-tested as a standalone module, but NOT wired
 * into any production path in this repository. Model routes and tool requests
 * are still generated/streamed by the host adapter; nothing here is executed
 * at runtime, so it must not be counted as a delivered runtime capability.
 *
 * It accepts the wire shapes the three protocols use —
 *   OpenAI Chat Completions: { type: 'function', function: { name, description, parameters, strict } }
 *   OpenAI Responses:        { type: 'function', name, description, parameters, strict }
 *   Anthropic Messages:      { name, description, input_schema }
 * — plus a neutral { name, description, parameters } / `inputSchema` form, and
 * emits the requested protocol's shape. Invalid wrappers, names, schema roots
 * and duplicate tool names are rejected rather than guessed at.
 *
 * No I/O, no mutation of the input, no reference sharing with the output.
 */

export const TOOL_SCHEMA_PROTOCOLS = Object.freeze(['openai', 'responses', 'anthropic'])

const PROTOCOL_ALIASES = {
  openai: 'openai',
  'openai-completions': 'openai',
  'openai-chat': 'openai',
  responses: 'responses',
  'openai-responses': 'responses',
  anthropic: 'anthropic',
  'anthropic-messages': 'anthropic',
}

/** Resolve a protocol or route name, rejecting anything unsupported. */
export function toolProtocol(protocol) {
  if (typeof protocol === 'string' && Object.hasOwn(PROTOCOL_ALIASES, protocol)) return PROTOCOL_ALIASES[protocol]
  throw new TypeError(`unsupported tool protocol; expected one of: ${TOOL_SCHEMA_PROTOCOLS.join(', ')}`)
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function cloneJson(value, seen, depth) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('schema numbers must be finite')
    return value
  }
  if (depth > 32) throw new TypeError('schema nesting exceeds 32 levels')
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new TypeError('schema must not contain circular references')
    seen.add(value)
    const copy = value.map((item) => cloneJson(item, seen, depth + 1))
    seen.delete(value)
    return copy
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) throw new TypeError('schema must not contain circular references')
    seen.add(value)
    const copy = {}
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue
      copy[key] = cloneJson(item, seen, depth + 1)
    }
    seen.delete(value)
    return copy
  }
  throw new TypeError('schema must contain only plain JSON values')
}

/** An empty object schema for a tool that declares no parameters. */
function emptyObjectSchema() {
  return { type: 'object', properties: {} }
}

/**
 * Validate and clone one root parameter schema. A root must describe an
 * object; a missing `type` is filled as `object`, and a missing `properties` is
 * filled as `{}`. Other JSON Schema keywords are preserved as given.
 */
function normalizeParameters(value) {
  if (value === undefined) return emptyObjectSchema()
  if (!isPlainObject(value)) throw new TypeError('tool parameters must be a JSON Schema object')
  const schema = cloneJson(value, new Set(), 0)
  if (schema.type !== undefined && schema.type !== 'object') {
    throw new TypeError('tool parameters must describe an object')
  }
  if (schema.properties !== undefined && !isPlainObject(schema.properties)) {
    throw new TypeError('tool parameters.properties must be an object')
  }
  if (schema.type === undefined) schema.type = 'object'
  if (schema.properties === undefined) schema.properties = {}
  return schema
}

/**
 * OpenAI strict function schemas require `additionalProperties: false` and a
 * `required` list naming every property on every object node. Apply that only
 * to the cloned schema of a tool that declared `strict: true`.
 */
function applyStrict(node) {
  if (!isPlainObject(node)) return
  if (node.type === 'object' || isPlainObject(node.properties)) {
    if (node.type === undefined) node.type = 'object'
    const properties = isPlainObject(node.properties) ? node.properties : {}
    if (!isPlainObject(node.properties)) node.properties = properties
    node.additionalProperties = false
    node.required = Object.keys(properties)
    for (const child of Object.values(properties)) applyStrict(child)
  }
  if (isPlainObject(node.items)) applyStrict(node.items)
  for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
    if (Array.isArray(node[key])) for (const child of node[key]) applyStrict(child)
  }
  for (const key of ['$defs', 'definitions']) {
    if (isPlainObject(node[key])) for (const child of Object.values(node[key])) applyStrict(child)
  }
}

function normalizeName(value) {
  if (typeof value !== 'string' || value === '') throw new TypeError('each tool must have a non-empty name')
  if (value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new TypeError('tool name must be 1-64 characters of [A-Za-z0-9_-]')
  }
  return value
}

/**
 * Turn one tool definition of any accepted wire shape into a protocol-neutral
 * `{ name, description?, parameters, strict? }`. Throws TypeError for anything
 * that cannot be normalized without guessing (wrong wrapper type, missing or
 * malformed name, conflicting or multiple schema declarations, non-object
 * root, non-JSON schema values, non-boolean strict).
 */
export function normalizeToolDefinition(tool) {
  if (!isPlainObject(tool)) throw new TypeError('each tool must be a plain object')
  if (tool.type !== undefined && tool.type !== 'function') {
    throw new TypeError('only function tools can be normalized')
  }
  const fn = tool.function
  if (fn !== undefined && !isPlainObject(fn)) throw new TypeError('tool.function must be an object')
  const name = normalizeName(fn?.name ?? tool.name)

  let description
  for (const candidate of [fn?.description, tool.description]) {
    if (candidate === undefined) continue
    if (typeof candidate !== 'string') throw new TypeError(`tool "${name}" description must be a string`)
    if (description === undefined) description = candidate
    else if (description !== candidate) throw new TypeError(`tool "${name}" declares conflicting descriptions`)
  }

  const schemas = [
    ['input_schema', tool.input_schema],
    ['inputSchema', tool.inputSchema],
    ['function.parameters', fn?.parameters],
    ['parameters', tool.parameters],
  ].filter(([, value]) => value !== undefined)
  if (schemas.length > 1) {
    throw new TypeError(`tool "${name}" declares more than one parameter schema`)
  }
  const parameters = normalizeParameters(schemas[0]?.[1])

  let strict
  for (const candidate of [fn?.strict, tool.strict]) {
    if (candidate === undefined) continue
    if (typeof candidate !== 'boolean') throw new TypeError(`tool "${name}" strict must be a boolean`)
    if (strict === undefined) strict = candidate
    else if (strict !== candidate) throw new TypeError(`tool "${name}" declares conflicting strict flags`)
  }
  return {
    name,
    ...(description === undefined ? {} : { description }),
    parameters,
    ...(strict === true ? { strict: true } : {}),
  }
}

/**
 * Emit one tool in the wire shape of `protocol`. `strict` is emitted only on
 * the two OpenAI shapes; Anthropic's tool shape has no strict flag.
 */
export function normalizeToolForProtocol(tool, protocol) {
  const target = toolProtocol(protocol)
  const definition = normalizeToolDefinition(tool)
  // `strict` is an OpenAI flag; Anthropic ignores it entirely rather than
  // rewriting its schema to OpenAI's requirements.
  if (target !== 'anthropic' && definition.strict === true) applyStrict(definition.parameters)
  const common = {
    name: definition.name,
    ...(definition.description === undefined ? {} : { description: definition.description }),
  }
  if (target === 'openai') {
    return {
      type: 'function',
      function: {
        ...common,
        parameters: definition.parameters,
        ...(definition.strict === true ? { strict: true } : {}),
      },
    }
  }
  if (target === 'responses') {
    return {
      type: 'function',
      ...common,
      parameters: definition.parameters,
      ...(definition.strict === true ? { strict: true } : {}),
    }
  }
  return {
    ...common,
    input_schema: definition.parameters,
  }
}

/**
 * Normalize a whole tool list for a protocol. Duplicate tool names are
 * rejected because provider APIs treat the name as the call identifier.
 */
export function normalizeToolsForProtocol(protocol, tools) {
  const target = toolProtocol(protocol)
  if (!Array.isArray(tools)) throw new TypeError('tools must be an array')
  const names = new Set()
  return tools.map((tool) => {
    const wire = normalizeToolForProtocol(tool, target)
    const name = target === 'openai' ? wire.function.name : wire.name
    if (names.has(name)) throw new TypeError(`duplicate tool name "${name}"`)
    names.add(name)
    return wire
  })
}
