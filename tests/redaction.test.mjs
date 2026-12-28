import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { redactText, sensitiveHeaderValues } from '../lib/redaction.js'

describe('diagnostic redaction helper', () => {
  it('removes exact and URL-encoded secrets plus common credential shapes', () => {
    const secret = 'custom secret/with+symbols'
    const encoded = encodeURIComponent(secret)
    const text = [
      `echo ${secret} and ${encoded}`,
      'Authorization: Bearer bearer-token-123456',
      'key sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
      'github ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'npm npm_abcdefghijklmnopqrstuvwxyz',
      'url https://api.example.test/v1?api_key=query-secret&token=another-secret',
      'userinfo https://user:pass@example.test/path',
      'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456',
      '-----BEGIN PRIVATE KEY-----\nprivate-material\n-----END PRIVATE KEY-----',
    ].join('\n')
    const redacted = redactText(text, [secret], { limit: 2000 })
    for (const leaked of [secret, encoded, 'bearer-token-123456', 'sk-live-ABCDEFGH', 'ghp_abcdefghijk',
      'npm_abcdefghijk', 'query-secret', 'another-secret', 'user:pass', 'eyJhbGciOiJIUzI1NiJ9',
      'private-material']) {
      assert.equal(redacted.includes(leaked), false, leaked)
    }
    assert.match(redacted, /\[redacted\]/)
    assert.match(redacted, /https:\/\/api\.example\.test\/v1\?api_key=\[redacted\]&token=\[redacted\]/)
  })

  it('extracts only sensitive header values, including arrays and cookie/credential names', () => {
    assert.deepEqual(sensitiveHeaderValues({
      authorization: 'Bearer a', 'x-api-key': 'key-value', Cookie: ['a=1', 'b=2'],
      'x-credential': 'cred', 'x-secret-token': 'token', accept: 'application/json', 'user-agent': 'cli',
    }), ['Bearer a', 'key-value', 'a=1', '1', 'b=2', '2', 'cred', 'token'])
    assert.deepEqual(sensitiveHeaderValues(null), [])
  })

  it('does not corrupt diagnostics for sub-4-character secrets and truncates safely', () => {
    assert.equal(redactText('OK: key K accepted', ['K']), 'OK: key K accepted')
    assert.equal(redactText('value 1234567890', [], { limit: 8 }), 'value 12')
    assert.equal(redactText(undefined, ['secret']), '')
    assert.equal(redactText('Bearer abcdef', [], { collapseWhitespace: true }), 'Bearer [redacted]')
  })
})
