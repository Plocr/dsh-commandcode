import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  CONFIGURATION_FORMAT,
  CONFIGURATION_VERSION,
  previewConfigurationImport,
} from '../lib/configuration-transfer.js'

const LIMIT = 1024 * 1024
const envelope = (configuration) => ({ format: CONFIGURATION_FORMAT, version: CONFIGURATION_VERSION, configuration })

/** A valid portable document whose JSON encoding is exactly `size` bytes. */
function documentOfSize(size) {
  const base = Buffer.byteLength(JSON.stringify(envelope({ extraIds: [''] })), 'utf8')
  const padding = size - base
  assert.ok(padding >= 0)
  return envelope({ extraIds: ['x'.repeat(padding)] })
}

describe('configuration transfer size limit', () => {
  it('measures an already-parsed object by its JSON bytes, not only a string document', () => {
    const huge = envelope({ extraIds: ['x'.repeat(LIMIT)] })
    assert.throws(() => previewConfigurationImport(huge, {}, 'merge'), /exceeds 1 MiB/)
    assert.throws(() => previewConfigurationImport(JSON.stringify(huge), {}, 'merge'), /exceeds 1 MiB/)
    // The check runs before field validation, so an oversized body cannot be
    // smuggled through as a merely invalid field.
    const hugeUnknown = envelope({ notPortable: 'x'.repeat(LIMIT) })
    assert.throws(() => previewConfigurationImport(hugeUnknown, {}, 'merge'), /exceeds 1 MiB/)
  })

  it('accepts a document exactly at 1 MiB and rejects one byte over, for both forms', () => {
    const exact = documentOfSize(LIMIT)
    assert.equal(Buffer.byteLength(JSON.stringify(exact), 'utf8'), LIMIT)
    const accepted = previewConfigurationImport(exact, {}, 'merge')
    assert.equal(accepted.configuration.extraIds[0].length, LIMIT - Buffer.byteLength(JSON.stringify(envelope({ extraIds: [''] })), 'utf8'))
    assert.doesNotThrow(() => previewConfigurationImport(JSON.stringify(exact), {}, 'merge'))

    const over = documentOfSize(LIMIT + 1)
    assert.equal(Buffer.byteLength(JSON.stringify(over), 'utf8'), LIMIT + 1)
    assert.throws(() => previewConfigurationImport(over, {}, 'merge'), /exceeds 1 MiB/)
    assert.throws(() => previewConfigurationImport(JSON.stringify(over), {}, 'merge'), /exceeds 1 MiB/)
    // Whitespace counts toward the on-disk JSON size too.
    assert.throws(() => previewConfigurationImport(`${JSON.stringify(exact)} `, {}, 'merge'), /exceeds 1 MiB/)
  })
})
