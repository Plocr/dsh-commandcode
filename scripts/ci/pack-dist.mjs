#!/usr/bin/env node
/**
 * Pack the package with `npm pack` (which runs prepack -> build:client --check),
 * verify the tarball name, and write checksum files.
 *
 * Outputs (under scratch/ci/dist, which is gitignored):
 *   <unscoped-name>-<version>.tgz (for example plocr-dsh-commandcode-0.16.0.tgz)
 *   <unscoped-name>-<version>.tgz.sha256
 *   SHA256SUMS
 * Also copies the tarball to dsh-commandcode.tgz at the repo root for
 * `scripts/verify-host.mjs --packed`.
 */
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { npmCommand, run } from './lib/process.mjs'
import { appendSummary, option, repoRoot } from './lib/github.mjs'

const out = resolve(repoRoot, option('--out', 'scratch/ci/dist'))
if (out === repoRoot || out === resolve(out, '..')) throw new Error(`Refusing to use unsafe output directory: ${out}`)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
const expected = `${pkg.name.replace(/^@/, '').replace(/\//g, '-')}-${pkg.version}.tgz`
run(npmCommand, ['pack', '--pack-destination', out], { cwd: repoRoot, timeout: 5 * 60 * 1000 })

const tarballs = readdirSync(out).filter((name) => name.endsWith('.tgz'))
if (tarballs.length !== 1 || tarballs[0] !== expected) {
  throw new Error(`Expected exactly ${expected} in ${out}, found ${JSON.stringify(tarballs)}`)
}
const tarball = join(out, expected)
if (statSync(tarball).size === 0) throw new Error(`npm pack produced an empty tarball: ${tarball}`)

const hash = createHash('sha256').update(readFileSync(tarball)).digest('hex')
const checksumLine = `${hash}  ${expected}\n`
writeFileSync(join(out, 'SHA256SUMS'), checksumLine)
writeFileSync(join(out, `${expected}.sha256`), checksumLine)
copyFileSync(tarball, join(repoRoot, 'dsh-commandcode.tgz'))

appendSummary([
  `- Tarball: \`${expected}\` (${statSync(tarball).size} bytes)`,
  `- SHA256: \`${hash}\``,
])
console.log(`packed ${expected} (${statSync(tarball).size} bytes)`)
console.log(`sha256 ${hash}`)
console.log(`wrote ${join(out, 'SHA256SUMS')} and ${expected}.sha256; root alias dsh-commandcode.tgz updated`)
