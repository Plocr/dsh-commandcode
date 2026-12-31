#!/usr/bin/env node
/**
 * Resolve and install one official `@deepseek-ai/dsh` host into an isolated
 * npm prefix, then verify the installed CLI reports the exact version.
 *
 * Usage:
 *   node scripts/ci/install-dsh.mjs --spec 0.4.0-rc.1 [--dir scratch/ci/dsh]
 *   node scripts/ci/install-dsh.mjs --spec latest-0.4.x
 *   node scripts/ci/install-dsh.mjs --spec latest-canary
 *   node scripts/ci/install-dsh.mjs --spec 0.4.0-rc.1 --allow-unsupported-node
 *
 * `latest-0.4.x` is resolved from the registry's full version list (the
 * `latest` dist-tag can move to another minor), picking the highest version
 * satisfying >=0.4.0-0 <0.5.0-0. The chosen version, binary path and engine
 * check are printed and, under Actions, exported as DSH_VERSION / DSH_BIN.
 * `latest-canary` picks the highest published version on any supported line
 * (currently >=0.4 including prereleases), so the scheduled canary workflow
 * turns red as soon as a new DSH prerelease such as 0.5.0-alpha.1 lands.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { npmCommand, run, runCapture } from './lib/process.mjs'
import { appendSummary, exportEnv, option, repoRoot } from './lib/github.mjs'
import { maxSatisfying, parse, satisfies } from './lib/semver.mjs'

const PACKAGE = '@deepseek-ai/dsh'
const spec = option('--spec', 'latest-0.4.x')
const dir = resolve(repoRoot, option('--dir', 'scratch/ci/dsh'))
const allowUnsupportedNode = process.argv.includes('--allow-unsupported-node')

if (dir === repoRoot || dir === resolve(dir, '..')) {
  throw new Error(`Refusing to use unsafe install directory: ${dir}`)
}

function view(target, field) {
  const stdout = runCapture(npmCommand, ['view', target, field, '--json'], {
    cwd: repoRoot, echo: false, timeout: 120_000,
  })
  return JSON.parse(stdout.trim())
}

const rawVersions = view(PACKAGE, 'versions')
const versions = Array.isArray(rawVersions) ? rawVersions : [rawVersions]
let version
if (spec === 'latest-0.4.x') {
  version = maxSatisfying(versions, '>=0.4.0-0 <0.5.0-0')
} else if (spec === 'latest-canary') {
  version = maxSatisfying(versions, '>=0.4.0-0') ?? maxSatisfying(versions, '>=0.3.0-0')
} else {
  parse(spec)
  version = versions.includes(spec) ? spec : undefined
}
if (version === undefined) {
  const available = spec === 'latest-canary'
    ? versions.slice(-12).join(', ')
    : versions.filter((v) => v.startsWith('0.4.')).join(', ')
  throw new Error(`No published ${PACKAGE} version satisfies "${spec}" (available: ${available})`)
}

const engines = view(`${PACKAGE}@${version}`, 'engines')
if (engines !== null && typeof engines === 'object' && typeof engines.node === 'string') {
  if (!satisfies(process.versions.node, engines.node)) {
    const message = `Node ${process.versions.node} does not satisfy ${PACKAGE}@${version} engines.node "${engines.node}"`
    if (!allowUnsupportedNode) throw new Error(`${message}; use a supported Node (CI pins 24.22.3)`)
    console.warn(`WARNING: ${message} (allowed locally by --allow-unsupported-node; never use this flag in CI)`)
  }
}

console.log(`Resolved ${PACKAGE}@${version} (requested ${spec}) for Node ${process.versions.node}`)
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })
run(npmCommand, [
  'install', '--prefix', dir, '--no-audit', '--no-fund', '--loglevel=error', `${PACKAGE}@${version}`,
], { cwd: repoRoot, timeout: 15 * 60 * 1000 })

const manifest = JSON.parse(readFileSync(join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), 'utf8'))
if (manifest.version !== version) {
  throw new Error(`Installed ${PACKAGE}@${manifest.version}, expected ${version}`)
}
const bin = join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
if (!existsSync(bin)) throw new Error(`Installed CLI shim not found: ${bin}`)
const printed = runCapture(bin, ['--version'], { cwd: repoRoot, echo: false, timeout: 60_000 }).trim()
if (!printed.split(/\r?\n/).some((line) => line.trim() === version)) {
  throw new Error(`dsh --version printed ${JSON.stringify(printed)}, expected ${version}`)
}

exportEnv({ DSH_BIN: bin, DSH_VERSION: version, DSH_SPEC: spec })
appendSummary(`- DSH host: \`${version}\` (requested \`${spec}\`) on Node \`${process.versions.node}\``)
console.log(`DSH ready: ${version} at ${dir}`)
