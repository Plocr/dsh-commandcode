/**
 * Small cross-platform process helpers for the CI scripts.
 *
 * npm and node_modules `.bin` shims are `.cmd` files on Windows, so those
 * commands must go through a shell there. Everything else (node, git) is
 * spawned directly. Output is streamed for long commands so Actions logs stay
 * live and a failure points at the real tool rather than at a wrapper.
 */
import { spawnSync } from 'node:child_process'

export const isWindows = process.platform === 'win32'
export const npmCommand = isWindows ? 'npm.cmd' : 'npm'

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000

function needsShell(command) {
  return isWindows && /\.(?:cmd|bat)$/i.test(command)
}

/** Run a command with inherited stdio; throw when it cannot start or exits non-zero. */
export function run(command, args, { cwd, env = process.env, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const result = spawnSync(command, args, {
    cwd, env, stdio: 'inherit', shell: needsShell(command), timeout, windowsHide: true,
  })
  if (result.error) throw new Error(`${command} failed to start: ${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status ?? result.signal}`)
  }
  return result
}

/**
 * Run a command and return stdout. stderr is forwarded only when `echo` is set,
 * which keeps `npm view --json` output clean while still surfacing real errors
 * in the thrown message.
 */
export function runCapture(command, args, { cwd, env = process.env, timeout = 120_000, echo = true } = {}) {
  const result = spawnSync(command, args, {
    cwd, env, encoding: 'utf8', shell: needsShell(command), timeout, windowsHide: true,
  })
  if (result.error) throw new Error(`${command} failed to start: ${result.error.message}`)
  if (echo && result.stderr.trim() !== '') process.stderr.write(result.stderr)
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim()
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status ?? result.signal}${detail ? `:\n${detail}` : ''}`)
  }
  return result.stdout
}
