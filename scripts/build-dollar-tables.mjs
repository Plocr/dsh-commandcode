/**
 * Refresh `lib/dollar-equivalents.js` from the official plan pages.
 *
 * The plugin shows what a plan's monthly credits are worth in dollars on the
 * vendor's own model table. The table changes whenever the vendor reprices a
 * model, so the shipped copy carries the date it was captured and this script
 * exists to recapture it: `node scripts/build-dollar-tables.mjs` rewrites the
 * data block and stamps a fresh capture date.
 *
 * The parser is exported and side-effect-free so tests can exercise the table
 * shapes without fetching the network or writing the generated module.
 * `--check --allow-drift` keeps the live catalog check in CI but lets a vendor
 * price change newer than the committed snapshot warn instead of blocking a
 * release; an expired snapshot (default 14 days) still fails.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export const BASE = 'https://commandcode.ai/docs/plans/'
export const PAGES = ['go', 'goat', 'pro', 'max']
export const PAGE_POOLS = { go: 10, goat: 70, pro: 80 }
const GENERATED = new URL('../lib/dollar-equivalents.js', import.meta.url)

/**
 * Parse `--max-age-days=N` for `--check`. Absent means the historical 14-day
 * window; anything present must be a finite positive number. `Number('abc')`
 * is NaN and `ageDays > NaN` is false, which used to report a stale table as
 * fresh — reject the argument instead of silently disabling the check.
 */
export function parseMaxAgeDays(argv = process.argv) {
  const prefix = '--max-age-days='
  const arg = argv.find((value) => typeof value === 'string' && value.startsWith(prefix))
  if (arg === undefined) return 14
  const raw = arg.slice(prefix.length).trim()
  const value = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${prefix} must be a finite positive number (got ${JSON.stringify(raw)})`)
  }
  return value
}

/** Parse every table on one plan page as arrays of cell strings. */
export function tablesOfHtml(html) {
  const tables = []
  for (const block of String(html ?? '').matchAll(/<table[\s\S]*?<\/table>/g)) {
    const rows = []
    for (const tr of block[0].matchAll(/<tr[\s\S]*?<\/tr>/g)) {
      const cells = [...tr[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)]
        .map((cell) => cell[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
      if (cells.length > 0) rows.push(cells)
    }
    if (rows.length > 1) tables.push(rows)
  }
  return tables
}

/**
 * `$100` / `Free` → a number. A dash, `N/A`, or any other cell without a
 * number is *unknown*, not zero: returning zero here would make a missing
 * allowance look like a free model and drag the quoted floor down.
 */
export function dollars(cell) {
  const text = String(cell ?? '').trim()
  if (/\bfree\b/i.test(text)) return 0
  if (!/\d/.test(text)) return undefined
  if (/-\s*\$|\$\s*-/.test(text)) return undefined
  const match = text.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  if (!match) return undefined
  const value = Number(match[0])
  return Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Column index by header text, without assuming the vendor never adds one. */
function columnOf(header, pattern) {
  return header.findIndex((cell) => pattern.test(cell))
}

/**
 * `{ key: { page, pool, values } }` for every table the pages publish.
 * A later duplicate model row wins; the vendor publishes a "Free" promo row
 * before the paid row for some Max models.
 */
export function collectTables(pages) {
  const tables = {}
  for (const plan of PAGES) {
    const html = pages?.[plan]
    if (typeof html !== 'string') throw new Error(`no page captured for ${plan}`)
    for (const rows of tablesOfHtml(html)) {
      const header = rows[0]
      if (!Array.isArray(header) || header.length === 0) continue
      const max10 = columnOf(header, /Max\s*10(?:\s*[×x])\s*credits/i)
      const max20 = columnOf(header, /Max\s*20(?:\s*[×x])\s*credits/i)
      if (max10 >= 0 && max20 >= 0) {
        for (const [key, column, pool] of [['max-10x', max10, 150], ['max-20x', max20, 300]]) {
          const values = {}
          for (const row of rows.slice(1)) {
            const value = dollars(row[column])
            if (value !== undefined && row[0]) values[row[0]] = value
          }
          tables[key] = { page: plan, pool, values }
        }
        continue
      }
      const monthly = columnOf(header, /^Monthly credits$/i)
      if (monthly < 0) continue
      const pool = PAGE_POOLS[plan]
      if (pool === undefined) continue
      const target = tables[plan] ?? { page: plan, pool, values: {} }
      for (const row of rows.slice(1)) {
        const value = dollars(row[monthly])
        if (value !== undefined && row[0]) target.values[row[0]] = value
      }
      tables[plan] = target
    }
  }
  for (const key of ['go', 'goat', 'pro', 'max-10x', 'max-20x']) {
    if (!tables[key] || Object.keys(tables[key].values).length === 0) {
      throw new Error(`no dollar table captured for ${key}`)
    }
  }
  return tables
}

function emit(value, indent) {
  if (Array.isArray(value)) return `[${value.map((item) => emit(item, indent)).join(', ')}]`
  if (value !== null && typeof value === 'object') {
    const pad = ' '.repeat(indent)
    const inner = ' '.repeat(indent + 2)
    const entries = Object.entries(value).map(([key, item]) => `${inner}${JSON.stringify(key)}: ${emit(item, indent + 2)}`)
    return `{\n${entries.join(',\n')}\n${pad}}`
  }
  return JSON.stringify(value)
}

/** Render the complete generated module. Pure, so a test can snapshot it. */
export function renderModule(tables, capturedAt) {
  return `/**
 * The vendor's per-model dollar value of a plan's monthly credits.
 *
 * Every figure here is quoted from the official plan pages, not derived: the
 * Go and GOAT pages publish a "Monthly credits" column that says what the
 * plan's credits are worth on each model (\`$10\` on DeepSeek V4.1 Flash for
 * Go, \`$100\` for GOAT, \`$70\` on GLM-5.2), and the Max page publishes one
 * column per size. Models not listed on the Go page use the vendor's stated
 * \`$6\` standard fallback. Those dollar
 * figures move whenever the vendor reprices a model, so the block below is a
 * capture with a date rather than a live reading — \`capturedAt\` is when this
 * build scraped the pages, and the card prints it beside every converted
 * figure so a reader can judge how fresh the number is.
 *
 * Refresh with \`node scripts/build-dollar-tables.mjs\`.
 */

/** When the tables below were captured (UTC date). */
export const CAPTURED_AT = ${JSON.stringify(capturedAt)}

/** The plan pages the tables were read from. */
export const SOURCE_BASE = ${JSON.stringify(BASE)}

export const GO_STANDARD_MONTHLY_VALUE = 6

const TABLES = ${emit(tables, 0)}

function maxSizeOf(variant) {
  if (variant === null || variant === undefined) return undefined
  if (typeof variant === 'number' || typeof variant === 'string') {
    const number = Number(variant)
    if (number === 10 || number === 20) return number
    const label = String(variant)
    if (/20(?:\\s*[×x])/i.test(label)) return 20
    if (/10(?:\\s*[×x])/i.test(label)) return 10
    return undefined
  }
  if (variant.maxMultiplier === 10 || variant.maxMultiplier === 20) return variant.maxMultiplier
  const label = typeof variant.label === 'string' ? variant.label : ''
  if (/20(?:\\s*[×x])/i.test(label)) return 20
  if (/10(?:\\s*[×x])/i.test(label)) return 10
  const monthly = Number(variant.monthly ?? variant.monthlyCredits ?? variant.cap)
  if (monthly === 300) return 20
  if (monthly === 150) return 10
  return undefined
}

/**
 * The dollar figures for one plan size, or null when this build has no table
 * for it — an unknown plan is not a number to guess at, and Max without a
 * stated size cannot select between the two columns.
 *
 * @param plan - the plan id (\`go\`, \`goat\`, \`pro\`, \`max\`).
 * @param variant - Max size as \`{ monthly: 150|300 }\`, \`{ maxMultiplier: 10|20 }\`
 *   or a label such as "Max 20×".
 * @returns \`{ capturedAt, source, pool, min, max }\` for a known table.
 */
export function planDollar(plan, variant) {
  const size = plan === 'max' ? maxSizeOf(variant) : undefined
  const key = plan === 'max' ? (size === 20 ? 'max-20x' : size === 10 ? 'max-10x' : undefined) : plan
  const table = key === undefined ? undefined : TABLES[key]
  if (!table) return null
  // Free models publish $0 because credits are not needed to use them; they
  // would drag the floor to zero and turn "worth $100–$150" into a range that
  // reads as "possibly nothing".
  const positive = Object.values(table.values).filter((value) => value > 0)
  if (positive.length === 0) return null
  return {
    capturedAt: CAPTURED_AT,
    source: \`\${SOURCE_BASE}\${table.page}\`,
    pool: table.pool,
    min: Math.min(...positive),
    max: Math.max(...positive),
    ...plan === 'max' ? { maxMultiplier: size } : {},
  }
}

/**
 * The official dollar value of one model's share of a plan's monthly credits.
 * This is the allowance denominator used by the model-list quota burn rate.
 * A missing model/table is undefined; a genuinely free model is zero.
 */
export function modelPlanValue(plan, variant, modelName) {
  if (typeof modelName !== 'string' || modelName === '') return undefined
  const size = plan === 'max' ? maxSizeOf(variant) : undefined
  const key = plan === 'max' ? (size === 20 ? 'max-20x' : size === 10 ? 'max-10x' : undefined) : plan
  const table = key === undefined ? undefined : TABLES[key]
  if (!table) return undefined
  if (Object.hasOwn(table.values, modelName)) {
    const value = table.values[modelName]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
  }
  return plan === 'go' ? GO_STANDARD_MONTHLY_VALUE : undefined
}

function sizeFromReport(report, subscription) {
  const direct = [
    report?.monthly?.maxMultiplier,
    report?.monthly?.variant,
    subscription?.maxMultiplier,
  ]
  for (const value of direct) {
    const size = maxSizeOf(value)
    if (size !== undefined) return size
  }
  const monthlyCap = Number(report?.monthly?.cap)
  if (monthlyCap === 150) return 10
  if (monthlyCap === 300) return 20
  // The rolling caps are exact in the API and are the best discriminator when
  // the subscription object only says "max".
  const five = Number(report?.credits?.fiveHour?.cap)
  const weekly = Number(report?.credits?.weekly?.cap)
  const byFive = five === 45 ? 10 : five === 90 ? 20 : undefined
  const byWeekly = weekly === 90 ? 10 : weekly === 180 ? 20 : undefined
  if (byFive !== undefined && byWeekly !== undefined && byFive !== byWeekly) return undefined
  return byFive ?? byWeekly
}

const DECIMAL_AMOUNT = /^(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?$/

/**
 * A credit amount that may be converted: a finite non-negative number, or a
 * decimal numeral string (the usage surface occasionally quotes counts). Null,
 * booleans, arrays, blanks and objects are not amounts — \`Number(null)\` and
 * \`Number('')\` are 0, which would quietly invent a zero balance.
 */
function creditAmountOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '' || !DECIMAL_AMOUNT.test(text)) return undefined
    const number = Number(text)
    return Number.isFinite(number) && number >= 0 ? number : undefined
  }
  return undefined
}

/** The dollar table's own fields are JSON numbers; numeric strings are not accepted. */
function strictNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * What some credits are worth on the same table, as a range.
 *
 * @param dollar - a {@link planDollar} result, or null/undefined.
 * @param credits - the credit amount to convert; negative is not a real
 *   balance and gets no dollar value.
 * @returns \`{ min, max }\` in dollars, or null when there is no table.
 */
export function dollarRange(dollar, credits) {
  if (dollar === null || typeof dollar !== 'object' || Array.isArray(dollar)) return null
  const amount = creditAmountOf(credits)
  const pool = strictNumber(dollar.pool)
  const min = strictNumber(dollar.min)
  const max = strictNumber(dollar.max)
  if (amount === undefined || pool === undefined || pool <= 0
    || min === undefined || max === undefined || min < 0 || max < min) return null
  return {
    min: amount * min / pool,
    max: amount * max / pool,
  }
}

/**
 * The table for one usage report: the account's own plan when the report
 * states a usable one, otherwise the tier this plugin writes.
 *
 * A subscription object is authoritative evidence. If it exists but carries no
 * mapped plan — Ultra, Teams Pro, Provider, or a failed organization lookup —
 * this returns null instead of silently pricing the configured tier. Max needs
 * one of: \`report.monthly.maxMultiplier\`, \`report.monthly.variant\`,
 * \`report.monthly.cap\`, the rolling caps, or a subscription multiplier. With
 * no discriminator it returns null rather than assuming 10×.
 */
export function reportDollar(report, configuredPlan) {
  const subscription = report?.subscription !== null && typeof report?.subscription === 'object'
    ? report.subscription
    : undefined
  let plan
  if (subscription !== undefined) {
    if (typeof subscription.plan !== 'string' || subscription.plan === '') return null
    plan = subscription.plan
  } else {
    plan = configuredPlan
  }
  if (plan === 'max') {
    const size = sizeFromReport(report, subscription)
    if (size === undefined) return null
    return planDollar('max', { monthly: size === 20 ? 300 : 150 })
  }
  return planDollar(plan)
}
`
}

async function fetchPage(plan) {
  const response = await fetch(`${BASE}${plan}`, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${plan}: HTTP ${response.status}`)
  return response.text()
}

/** Stable ordering: page rosters occasionally reorder rows without changing a single price. */
function canonicalTables(tables) {
  return Object.fromEntries(Object.keys(tables).sort().map((key) => {
    const table = tables[key]
    return [key, {
      ...table,
      values: Object.fromEntries(Object.entries(table.values).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)),
    }]
  }))
}

async function main() {
  const maxAgeDays = parseMaxAgeDays(process.argv)
  const allowDrift = process.argv.includes('--allow-drift')
  const pages = {}
  for (const plan of PAGES) pages[plan] = await fetchPage(plan)
  const tables = canonicalTables(collectTables(pages))
  const counts = Object.fromEntries(Object.entries(tables).map(([key, table]) => [key, Object.keys(table.values).length]))
  if (process.argv.includes('--check')) {
    const current = await readFile(GENERATED, 'utf8')
    const capturedAt = current.match(/export const CAPTURED_AT = "([^"]+)"/)?.[1]
    const ageDays = capturedAt === undefined ? Number.POSITIVE_INFINITY : (Date.now() - Date.parse(`${capturedAt}T00:00:00Z`)) / 86_400_000
    const storedMatch = current.match(/const TABLES = (\{[\s\S]*?\})\n\nfunction maxSizeOf/)
    let stored
    try { stored = storedMatch === null ? undefined : canonicalTables(JSON.parse(storedMatch[1])) } catch { stored = undefined }
    const drift = capturedAt === undefined || stored === undefined || renderModule(tables, capturedAt) !== renderModule(stored, capturedAt)
    const stale = !Number.isFinite(ageDays) || ageDays > maxAgeDays
    const changes = []
    if (stored !== undefined) {
      for (const key of Object.keys(tables)) {
        const before = stored[key]?.values ?? {}
        const after = tables[key].values
        for (const model of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if (before[model] !== after[model]) changes.push(`${key}/${model}: ${before[model]} -> ${after[model]}`)
        }
      }
    }
    console.log(JSON.stringify({ drift, allowedDrift: drift && allowDrift, stale, capturedAt, ageDays: Number.isFinite(ageDays) ? Math.round(ageDays * 10) / 10 : null, maxAgeDays, counts, changes: changes.slice(0, 20) }, null, 2))
    if ((drift && !allowDrift) || stale) process.exitCode = 1
    return
  }
  const capturedAt = new Date().toISOString().slice(0, 10)
  await writeFile(GENERATED, renderModule(tables, capturedAt))
  console.log(`wrote lib/dollar-equivalents.js (captured ${capturedAt})`, counts)
}

const invoked = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invoked) await main()
