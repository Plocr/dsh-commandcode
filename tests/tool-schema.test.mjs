/**
 * Unit tests for the standalone tool-schema normalizer. These prove the pure
 * module's contract only: it is not imported by any production route yet.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  TOOL_SCHEMA_PROTOCOLS,
  normalizeToolDefinition,
  normalizeToolForProtocol,
  normalizeToolsForProtocol,
  toolProtocol,
} from '../lib/tool-schema.js'

const SCHEMA = {
  type: 'object',
  properties: {
    city: { type: 'string' },
    days: { type: 'integer', minimum: 1 },
  },
  required: ['city'],
  additionalProperties: false,
}

const NAME = 'lookup_weather'
const DESCRIPTION = 'Look up one city'

const VARIANTS = {
  openaiChat: { type: 'function', function: { name: NAME, description: DESCRIPTION, parameters: structuredClone(SCHEMA) } },
  openaiResponses: { type: 'function', name: NAME, description: DESCRIPTION, parameters: structuredClone(SCHEMA) },
  anthropic: { name: NAME, description: DESCRIPTION, input_schema: structuredClone(SCHEMA) },
  neutralParameters: { name: NAME, description: DESCRIPTION, parameters: structuredClone(SCHEMA) },
  neutralInputSchema: { name: NAME, description: DESCRIPTION, inputSchema: structuredClone(SCHEMA) },
}

const EXPECTED = {
  openai: { type: 'function', function: { name: NAME, description: DESCRIPTION, parameters: SCHEMA } },
  responses: { type: 'function', name: NAME, description: DESCRIPTION, parameters: SCHEMA },
  anthropic: { name: NAME, description: DESCRIPTION, input_schema: SCHEMA },
}

describe('tool schema normalization', () => {
  it('accepts each protocol shape and emits all three protocol shapes', () => {
    for (const [variantName, tool] of Object.entries(VARIANTS)) {
      assert.deepEqual(normalizeToolDefinition(tool), {
        name: NAME,
        description: DESCRIPTION,
        parameters: SCHEMA,
      }, `${variantName}: neutral definition`)
      for (const protocol of TOOL_SCHEMA_PROTOCOLS) {
        assert.deepEqual(normalizeToolForProtocol(tool, protocol), EXPECTED[protocol], `${variantName} -> ${protocol}`)
      }
    }
    assert.deepEqual(normalizeToolsForProtocol('openai-completions', Object.values(VARIANTS).slice(0, 1)), [EXPECTED.openai])
    assert.deepEqual(normalizeToolsForProtocol('openai-responses', [VARIANTS.openaiResponses]), [EXPECTED.responses])
    assert.deepEqual(normalizeToolsForProtocol('anthropic-messages', [VARIANTS.anthropic]), [EXPECTED.anthropic])
  })

  it('does not mutate its input and returns independent copies per protocol', () => {
    const input = VARIANTS.openaiChat
    const snapshot = structuredClone(input)
    const chat = normalizeToolForProtocol(input, 'openai')
    const responses = normalizeToolForProtocol(input, 'responses')
    assert.deepEqual(input, snapshot)
    assert.notEqual(chat.function.parameters, input.function.parameters)
    assert.notEqual(chat.function.parameters.properties, input.function.parameters.properties)
    assert.notEqual(chat.function.parameters, responses.parameters)
  })

  it('fills a missing type/properties root and defaults a tool with no schema to an empty object schema', () => {
    assert.deepEqual(normalizeToolForProtocol({ name: 'ping' }, 'openai'), {
      type: 'function',
      function: { name: 'ping', parameters: { type: 'object', properties: {} } },
    })
    assert.deepEqual(normalizeToolForProtocol({ name: 'ping' }, 'anthropic'), {
      name: 'ping',
      input_schema: { type: 'object', properties: {} },
    })
    const inferred = normalizeToolForProtocol({
      name: 'partial',
      parameters: { properties: { value: { type: 'string' } }, description: 'keeps keywords' },
    }, 'responses')
    assert.deepEqual(inferred.parameters, {
      type: 'object',
      properties: { value: { type: 'string' } },
      description: 'keeps keywords',
    })
    const noProperties = normalizeToolDefinition({ name: 'partial', parameters: { type: 'object' } })
    assert.deepEqual(noProperties.parameters, { type: 'object', properties: {} })
  })

  it('emits and applies strict only on the OpenAI shapes, leaving Anthropic semantics untouched', () => {
    const tool = {
      type: 'function',
      name: 'save',
      description: 'Save a record',
      strict: true,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          nested: { type: 'object', properties: { flag: { type: 'boolean' } } },
          rows: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' } } } },
        },
        required: ['name'],
        additionalProperties: true,
      },
    }
    const strictSchema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        nested: {
          type: 'object',
          properties: { flag: { type: 'boolean' } },
          additionalProperties: false,
          required: ['flag'],
        },
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: { id: { type: 'integer' } },
            additionalProperties: false,
            required: ['id'],
          },
        },
      },
      required: ['name', 'nested', 'rows'],
      additionalProperties: false,
    }
    const chat = normalizeToolForProtocol(tool, 'openai')
    const responses = normalizeToolForProtocol(tool, 'responses')
    assert.equal(chat.function.strict, true)
    assert.deepEqual(chat.function.parameters, strictSchema)
    assert.equal(responses.strict, true)
    assert.deepEqual(responses.parameters, strictSchema)
    const anthropic = normalizeToolForProtocol(tool, 'anthropic')
    assert.equal(Object.hasOwn(anthropic, 'strict'), false)
    assert.deepEqual(anthropic.input_schema, tool.parameters, 'Anthropic does not inherit an OpenAI-only strict rewrite')
    assert.equal(Object.hasOwn(normalizeToolDefinition({ name: 'x', strict: false }), 'strict'), false)
  })

  it('rejects malformed tools, names, wrappers and types with TypeError', () => {
    assert.throws(() => toolProtocol('bedrock'), /unsupported tool protocol/)
    assert.throws(() => toolProtocol(undefined), /unsupported tool protocol/)
    assert.throws(() => normalizeToolsForProtocol('openai', 'not-an-array'), /tools must be an array/)
    for (const bad of [null, [], 'tool', 42]) {
      assert.throws(() => normalizeToolForProtocol(bad, 'openai'), TypeError)
    }
    assert.throws(() => normalizeToolForProtocol({ type: 'web_search', name: 'web' }, 'openai'), /only function tools/)
    assert.throws(() => normalizeToolForProtocol({ type: 'function', function: 'x', name: 'x' }, 'openai'), /tool\.function must be an object/)
    for (const name of [undefined, '', 'has space', 'dotted.name', 'a'.repeat(65)]) {
      assert.throws(() => normalizeToolForProtocol({ name }, 'openai'), /tool name|non-empty name/, String(name))
    }
    assert.doesNotThrow(() => normalizeToolForProtocol({ name: 'a'.repeat(64) }, 'openai'))
    assert.throws(() => normalizeToolDefinition({ name: 'x', description: 5 }), /description must be a string/)
    assert.throws(() => normalizeToolDefinition({
      type: 'function', name: 'x', description: 'outer', function: { description: 'inner' },
    }), /conflicting descriptions/)
    assert.throws(() => normalizeToolDefinition({ name: 'x', strict: 'yes' }), /strict must be a boolean/)
    assert.throws(() => normalizeToolDefinition({
      type: 'function', name: 'x', strict: true, function: { strict: false },
    }), /conflicting strict/)
    assert.throws(() => normalizeToolDefinition({
      name: 'x', parameters: { type: 'object' }, inputSchema: { type: 'object' },
    }), /more than one parameter schema/)
  })

  it('rejects malformed schemas, non-JSON values, circular schemas and duplicate tool names', () => {
    for (const parameters of [null, [], 'object', 5]) {
      assert.throws(() => normalizeToolForProtocol({ name: 'x', parameters }, 'openai'), /must be a JSON Schema object/)
    }
    assert.throws(() => normalizeToolForProtocol({ name: 'x', parameters: { type: 'array' } }, 'openai'), /must describe an object/)
    assert.throws(() => normalizeToolForProtocol({
      name: 'x', parameters: { type: 'object', properties: [] },
    }, 'openai'), /properties must be an object/)
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => normalizeToolForProtocol({
        name: 'x', parameters: { type: 'object', properties: { n: { type: 'number', default: value } } },
      }, 'openai'), /finite/)
    }
    for (const value of [new Date(), /regex/, () => {}, new Map()]) {
      assert.throws(() => normalizeToolForProtocol({
        name: 'x', parameters: { type: 'object', properties: {}, default: value },
      }, 'openai'), /plain JSON values/)
    }
    const circular = { type: 'object', properties: {} }
    circular.properties.self = circular
    assert.throws(() => normalizeToolForProtocol({ name: 'loop', parameters: circular }, 'openai'), /circular/)

    const duplicate = { name: 'twice', parameters: { type: 'object', properties: {} } }
    assert.throws(() => normalizeToolsForProtocol('openai', [duplicate, structuredClone(duplicate)]), /duplicate tool name/)
    assert.deepEqual(normalizeToolsForProtocol('openai', []), [])
  })
})
