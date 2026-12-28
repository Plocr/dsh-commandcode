#!/usr/bin/env node
/**
 * Release gate: the pushed tag must be exactly `v<package.json version>`,
 * the expected tarball must be in the downloaded artifact directory, and
 * SHA256SUMS (plus the per-file .sha256) must match the actual bytes.
 *
 * Usage: node scripts/ci/check-release.mjs --tag v0.16.0 --dist dist
 * Under Actions prints version/filename/sha256file as step outputs.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { appendSummary, option, repoRoot } from './lib/github.mjs'

const tag = option('--tag', process.env.GITHUB_REF_NAME ?? '')
const dist = resolve(repoRoot, option('--dist', 'dist'))
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))

if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(tag)) {
  throw new Error(`Tag "${tag}" is not a semantic version tag like v0.16.0`)
}
if (tag !== `v${pkg.version}`) {
  throw new Error(`Tag ${tag} does not match package.json version ${pkg.version} (expected tag v${pkg.version})`)
}
if (process.env.GITHUB_REF !== undefined && process.env.GITHUB_REF !== '' && process.env.GITHUB_REF !== `refs/tags/${tag}`) {
  throw new Error(`GITHUB_REF ${process.env.GITHUB_REF} is not refs/tags/${tag}`)
}
if (process.env.GITHUB_REF_TYPE !== undefined && process.env.GITHUB_REF_TYPE !== '' && process.env.GITHUB_REF_TYPE !== 'tag') {
  throw new Error(`GITHUB_REF_TYPE must be "tag", got ${process.env.GITHUB_REF_TYPE}`)
}

const filename = `${pkg.name.replace(/^@/, '').replace(/\//g, '-')}-${pkg.version}.tgz`
const tarball = join(dist, filename)
if (!existsSync(tarball)) throw new Error(`Expected release tarball is missing: ${tarball}`)

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

const sumsFile = join(dist, 'SHA256SUMS')
if (!existsSync(sumsFile)) throw new Error(`SHA256SUMS is missing from ${dist}`)
const lines = readFileSync(sumsFile, 'utf8').trim().split(/\r?\n/).filter(Boolean)
if (lines.length === 0) throw new Error('SHA256SUMS is empty')
const entries = new Map()
for (const line of lines) {
  const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
  if (!match) throw new Error(`Malformed SHA256SUMS line: ${line}`)
  if (entries.has(match[2])) throw new Error(`Duplicate SHA256SUMS entry: ${match[2]}`)
  entries.set(match[2], match[1])
}
if (!entries.has(filename)) throw new Error(`SHA256SUMS has no entry for ${filename}`)
for (const [file, expected] of entries) {
  const path = resolve(dist, file)
  if (resolve(path, '..') !== dist) throw new Error(`SHA256SUMS entry escapes the artifact directory: ${file}`)
  if (!existsSync(path)) throw new Error(`SHA256SUMS lists a missing file: ${file}`)
  const actual = sha256(path)
  if (actual !== expected) throw new Error(`Checksum mismatch for ${file}: expected ${expected}, got ${actual}`)
}
const single = join(dist, `${filename}.sha256`)
if (!existsSync(single)) throw new Error(`Per-file checksum is missing: ${single}`)
if (readFileSync(single, 'utf8').trim() !== `${entries.get(filename)}  ${filename}`) {
  throw new Error(`Per-file checksum does not match SHA256SUMS for ${filename}`)
}

const digest = entries.get(filename)
const outputs = { version: pkg.version, filename, sha256file: `${filename}.sha256`, sha256: digest }
const outputFile = process.env.GITHUB_OUTPUT
if (outputFile) {
  const { appendFileSync } = await import('node:fs')
  appendFileSync(outputFile, `${Object.entries(outputs).map(([key, value]) => `${key}=${value}`).join('\n')}\n`)
}
appendSummary([
  `- Release tag: \`${tag}\` matches \`package.json\` (\`${pkg.version}\`)`,
  `- Verified artifact: \`${filename}\` — SHA256 \`${digest}\``,
])
console.log(`release gate passed: ${tag}, ${filename}, sha256 ${digest}`)
