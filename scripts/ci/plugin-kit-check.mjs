#!/usr/bin/env node
/**
 * Download the official dsh-go author kit at a pinned tag/commit and run its
 * native plugin checker against this package, including the `--load` host-half
 * check (manifest + views + plugin apply()).
 *
 * Pin: github.com/ccch1mneyyy/dsh-Go tag v2.3.3
 *      commit da15c4d81b3c56b58c070838898fcb7a3df33d73 (sdk/plugin-kit)
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { run, runCapture } from './lib/process.mjs'
import { appendSummary, option, repoRoot } from './lib/github.mjs'

const KIT = {
  repository: 'https://github.com/ccch1mneyyy/dsh-Go.git',
  tag: 'v2.3.3',
  commit: 'da15c4d81b3c56b58c070838898fcb7a3df33d73',
  directory: 'sdk/plugin-kit',
}

const work = resolve(repoRoot, option('--dir', 'scratch/ci/dsh-go'))
if (work === repoRoot || work === dirname(work)) throw new Error(`Refusing to use unsafe work directory: ${work}`)
const reuseExisting = process.argv.includes('--use-existing')
if (reuseExisting) {
  if (!existsSync(work)) throw new Error(`--use-existing was given but ${work} does not exist`)
  console.log(`Reusing existing plugin-kit checkout at ${work} (local/debug only)`)
} else {
  let lastError
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    rmSync(work, { recursive: true, force: true })
    mkdirSync(dirname(work), { recursive: true })
    try {
      run('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', '--branch', KIT.tag, KIT.repository, work], {
        cwd: repoRoot, timeout: 5 * 60 * 1000,
      })
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      console.error(`plugin-kit clone attempt ${attempt}/3 failed: ${error instanceof Error ? error.message : String(error)}`)
      if (attempt < 3) await new Promise((resolveDelay) => setTimeout(resolveDelay, 10_000))
    }
  }
  if (lastError !== undefined) throw lastError
  run('git', ['-C', work, 'sparse-checkout', 'set', KIT.directory], { cwd: repoRoot, timeout: 2 * 60 * 1000 })
}

const head = runCapture('git', ['-C', work, 'rev-parse', 'HEAD'], { cwd: repoRoot, echo: false }).trim()
if (head !== KIT.commit) {
  throw new Error(`plugin-kit pin mismatch: ${KIT.tag} resolved to ${head}, expected ${KIT.commit}`)
}

const kitDir = join(work, ...KIT.directory.split('/'))
const manifest = JSON.parse(readFileSync(join(kitDir, 'package.json'), 'utf8'))
if (manifest.name !== '@dsh-go/plugin-kit') {
  throw new Error(`Unexpected plugin-kit package: ${manifest.name}`)
}
const checker = join(kitDir, 'bin', 'check.mjs')
if (!existsSync(checker)) throw new Error(`plugin-kit checker not found: ${checker}`)

console.log(`Using @dsh-go/plugin-kit from ${KIT.tag} (${head})`)
run(process.execPath, [checker, repoRoot, '--load'], { cwd: repoRoot, timeout: 3 * 60 * 1000 })
appendSummary(`- dsh-go plugin-kit: \`check --load\` passed (${KIT.tag}, ${head.slice(0, 12)})`)
console.log(`plugin-kit check --load passed for ${repoRoot}`)
