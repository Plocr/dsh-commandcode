#!/usr/bin/env node
/**
 * Isolated install smoke for the npm tarball.
 *
 * 1. Installs the packed tarball (and its runtime dependency) into a fresh
 *    directory under scratch/ci-smoke, completely outside this checkout.
 * 2. Checks the installed manifest, every export target and that development
 *    trees (tests/, src/, scripts/, node_modules/) were not shipped.
 * 3. Imports the installed package from that isolated directory and asserts
 *    the public plugin surface (apply, default.apply, Config, PLUGIN_VERSION).
 *
 * Usage: node scripts/ci/smoke-install.mjs [--tgz path/to/tarball.tgz]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { npmCommand, run, runCapture } from './lib/process.mjs'
import { appendSummary, option, repoRoot } from './lib/github.mjs'

function findTarball() {
  const explicit = option('--tgz')
  if (explicit !== undefined) return resolve(repoRoot, explicit)
  const dist = resolve(repoRoot, 'scratch/ci/dist')
  const candidates = readdirSync(dist).filter((name) => name.endsWith('.tgz'))
  if (candidates.length !== 1) throw new Error(`Expected one tarball in ${dist}, found ${JSON.stringify(candidates)}`)
  return join(dist, candidates[0])
}

function walkFiles(directory, prefix = '') {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) files.push(...walkFiles(join(directory, entry.name), relative))
    else files.push(relative)
  }
  return files
}

function exportTargets(value) {
  if (typeof value === 'string') return [value]
  if (value && typeof value === 'object') return Object.values(value).flatMap(exportTargets)
  return []
}

const tarball = findTarball()
if (!existsSync(tarball)) throw new Error(`Tarball not found: ${tarball}`)
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
const smokeRoot = resolve(repoRoot, 'scratch/ci-smoke')
if (smokeRoot === repoRoot || smokeRoot === resolve(smokeRoot, '..')) throw new Error(`Unsafe smoke directory: ${smokeRoot}`)
rmSync(smokeRoot, { recursive: true, force: true })
mkdirSync(smokeRoot, { recursive: true })
writeFileSync(join(smokeRoot, 'package.json'), `${JSON.stringify({ name: 'ci-smoke', private: true, type: 'module' }, null, 2)}\n`)

console.log(`installing ${tarball} into isolated directory ${smokeRoot}`)
run(npmCommand, ['install', '--no-audit', '--no-fund', '--loglevel=error', tarball], {
  cwd: smokeRoot, timeout: 5 * 60 * 1000,
})

const installedDir = join(smokeRoot, 'node_modules', pkg.name)
const installedPkg = JSON.parse(readFileSync(join(installedDir, 'package.json'), 'utf8'))
if (installedPkg.name !== pkg.name || installedPkg.version !== pkg.version) {
  throw new Error(`Installed manifest ${installedPkg.name}@${installedPkg.version} does not match ${pkg.name}@${pkg.version}`)
}

const files = walkFiles(installedDir)
for (const forbidden of ['tests/', 'src/', 'scripts/', 'node_modules/', 'scratch/', '.github/']) {
  if (files.some((file) => file.startsWith(forbidden))) throw new Error(`Packed tarball unexpectedly ships ${forbidden}`)
}
for (const [key, value] of Object.entries(installedPkg.exports ?? {})) {
  for (const target of exportTargets(value)) {
    const relative = target.replace(/^\.\//, '')
    if (relative.includes('*')) {
      const pattern = new RegExp(`^${relative.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}$`)
      if (!files.some((file) => pattern.test(file))) throw new Error(`Export "${key}" target ${target} matched no packed file`)
    } else if (!existsSync(join(installedDir, relative))) {
      throw new Error(`Export "${key}" target ${target} is missing from the installed package`)
    }
  }
}
const selfTarget = exportTargets(installedPkg.exports?.['./package.json'])[0]
if (selfTarget === undefined || !existsSync(join(installedDir, selfTarget))) throw new Error('./package.json export target is missing')

const client = readFileSync(join(installedDir, 'lib', 'client.js'), 'utf8')
const registration = client.match(/window\.__ModuleLoader__\.load\(\{\s*id: (?:'([^']+)'|"([^"]+)")/)
if (registration === null) {
  throw new Error('installed lib/client.js does not register a module loader bundle')
}
const moduleId = registration[1] ?? registration[2]
if (moduleId !== installedPkg.name) {
  throw new Error(`installed lib/client.js registers module id ${JSON.stringify(moduleId)}, expected package name ${JSON.stringify(installedPkg.name)}`)
}

const probe = [
  "const mod = await import(" + JSON.stringify(pkg.name) + ")",
  "if (typeof mod.apply !== 'function') throw new Error('named export apply is not a function')",
  "if (!mod.default || typeof mod.default.apply !== 'function') throw new Error('default export is missing apply')",
  "if (!mod.Config) throw new Error('Config export is missing')",
  "if (mod.PLUGIN_VERSION && mod.PLUGIN_VERSION !== " + JSON.stringify(pkg.version) + ") throw new Error('PLUGIN_VERSION mismatch: ' + mod.PLUGIN_VERSION)",
  "console.log(JSON.stringify({ version: mod.PLUGIN_VERSION ?? null, exports: Object.keys(mod).length }))",
  '',
].join('\n')
writeFileSync(join(smokeRoot, 'probe.mjs'), probe)
const output = runCapture(process.execPath, ['probe.mjs'], { cwd: smokeRoot, echo: false, timeout: 60_000 }).trim()
console.log(`isolated import probe passed: ${output}`)

rmSync(smokeRoot, { recursive: true, force: true })
appendSummary(`- Isolated install smoke: \`${pkg.name}@${pkg.version}\` exports load from tarball; dev trees not packed`)
console.log(`isolated install smoke passed for ${pkg.name}@${pkg.version} (${files.length} packed files)`)
