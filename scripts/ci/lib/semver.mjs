/**
 * Minimal SemVer 2.0 comparison and range matching for CI resolution and
 * engine checks. It covers exactly the forms this repository uses:
 * exact versions, `>=`/`>`/`<=`/`<`/`=`, caret, tilde and `||` alternatives.
 * It is intentionally not a general replacement for `node-semver`.
 */

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export function parse(value) {
  const match = VERSION_RE.exec(String(value).trim())
  if (!match) throw new TypeError(`Invalid semantic version: ${value}`)
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

function compareIdentifiers(a, b) {
  const aNumeric = /^\d+$/.test(a)
  const bNumeric = /^\d+$/.test(b)
  if (aNumeric && bNumeric) return Math.sign(Number(a) - Number(b))
  if (aNumeric) return -1
  if (bNumeric) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** SemVer precedence: returns -1, 0 or 1. Build metadata is ignored. */
export function compare(a, b) {
  const left = typeof a === 'string' ? parse(a) : a
  const right = typeof b === 'string' ? parse(b) : b
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return Math.sign(left[key] - right[key])
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
  if (left.prerelease.length === 0) return 1
  if (right.prerelease.length === 0) return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const x = left.prerelease[index]
    const y = right.prerelease[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const order = compareIdentifiers(x, y)
    if (order !== 0) return order
  }
  return 0
}

function partial(token) {
  const raw = token.replace(/^v/, '')
  const dash = raw.indexOf('-')
  const core = dash >= 0 ? raw.slice(0, dash) : raw
  const prerelease = dash >= 0 ? `-${raw.slice(dash + 1)}` : ''
  const parts = core.split('.')
  if (parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) {
    throw new TypeError(`Unsupported version token in range: ${token}`)
  }
  const numbers = parts.map(Number)
  const major = numbers[0]
  const minor = numbers[1]
  const patch = numbers[2]
  return { major, minor, patch, prerelease }
}

function exact(raw) {
  let text = raw.replace(/^v/, '')
  if (!/-/.test(text.split('+')[0])) {
    const core = text.split('+')[0]
    const parts = core.split('.')
    if (parts.length === 1) text = `${parts[0]}.0.0`
    else if (parts.length === 2) text = `${parts[0]}.${parts[1]}.0`
  }
  return text
}

function nullRange() {
  return { any: true, test: () => true }
}

function upperFor(kind, head) {
  if (kind === 'caret') {
    if (head.major > 0) return `${head.major + 1}.0.0-0`
    if (head.minor > 0) return `0.${head.minor + 1}.0-0`
    return `0.0.${(head.patch ?? 0) + 1}-0`
  }
  if (head.minor !== undefined) return `${head.major}.${head.minor + 1}.0-0`
  return `${head.major + 1}.0.0-0`
}

function comparator(token) {
  if (token === '*' || token === 'x' || token === 'X') return nullRange()
  const match = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(token)
  const operator = match[1] ?? '='
  const raw = match[2]
  if (raw === '*' || raw === 'x' || raw === 'X') return nullRange()
  const head = partial(raw)
  const lower = exact(raw.replace(/x|X/g, '0'))
  switch (operator) {
    case '>=': return { test: (v) => compare(v, lower) >= 0 }
    case '>': return { test: (v) => compare(v, lower) > 0 }
    case '<=': return { test: (v) => compare(v, lower) <= 0 }
    case '<': return { test: (v) => compare(v, lower) < 0 }
    case '=': return { test: (v) => compare(v, lower) === 0 }
    case '^':
    case '~': {
      const upper = upperFor(operator === '^' ? 'caret' : 'tilde', head)
      return { test: (v) => compare(v, lower) >= 0 && compare(v, upper) < 0 }
    }
    default: throw new TypeError(`Unsupported comparator: ${token}`)
  }
}

/** Whether `version` satisfies `range` (OR of whitespace-separated comparators). */
export function satisfies(version, range) {
  const value = parse(version)
  const alternatives = String(range).split('||')
  return alternatives.some((alternative) => {
    const tokens = alternative.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return true
    return tokens.every((token) => comparator(token).test(value))
  })
}

/** Highest version in `versions` satisfying `range`, or undefined. */
export function maxSatisfying(versions, range) {
  let best
  for (const version of versions) {
    let valid = true
    try { parse(version) } catch { valid = false }
    if (!valid || !satisfies(version, range)) continue
    if (best === undefined || compare(version, best) > 0) best = version
  }
  return best
}
