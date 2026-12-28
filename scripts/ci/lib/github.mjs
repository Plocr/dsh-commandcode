/** Write a key to the Actions environment file when running under Actions. */
import { appendFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function exportEnv(values) {
  const file = process.env.GITHUB_ENV
  if (!file) return false
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`)
  appendFileSync(file, `${lines.join('\n')}\n`)
  return true
}

/** Append a line to the step summary when running under Actions. */
export function appendSummary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY
  if (!file) return false
  const text = Array.isArray(lines) ? lines.join('\n') : lines
  appendFileSync(file, `${text}\n`)
  return true
}

/** Repository root, resolved from scripts/ci/lib/github.mjs. */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** Read a `--flag value` pair from argv, falling back to a default. */
export function option(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback
}
