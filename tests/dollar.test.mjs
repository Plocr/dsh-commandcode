import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { CAPTURED_AT, SOURCE_BASE, dollarRange, planDollar, reportDollar } from '../lib/dollar-equivalents.js'
import { collectTables, dollars, renderModule } from '../scripts/build-dollar-tables.mjs'

/**
 * The shipped dollar tables are a capture of the vendor's pages, so these
 * tests pin the invariants a reader depends on rather than the figures
 * themselves: a recapture legitimately moves the numbers, and must not turn
 * the suite red for it.
 */
describe('dollar equivalents', () => {
  it('quotes a positive, ordered range for every plan the pages publish', () => {
    for (const [plan, pool] of [['go', 10], ['goat', 70], ['pro', 80]]) {
      const dollar = planDollar(plan, { monthly: pool })
      assert.ok(dollar, `${plan} has a table`)
      assert.equal(dollar.pool, pool)
      assert.ok(dollar.min > 0, `${plan} floor is a real price, not a free model`)
      assert.ok(dollar.max >= dollar.min, `${plan} range is ordered`)
      assert.equal(dollar.capturedAt, CAPTURED_AT)
      assert.equal(dollar.source, `${SOURCE_BASE}${plan}`)
    }
  })

  it('prices the two Max sizes from their own columns and refuses an ambiguous Max', () => {
    const small = planDollar('max', { monthly: 150 })
    const large = planDollar('max', { monthly: 300 })
    const byMultiplier = planDollar('max', { maxMultiplier: 20 })
    const byLabel = planDollar('max', { label: 'Max 10×' })
    assert.equal(small.pool, 150)
    assert.equal(large.pool, 300)
    assert.equal(byMultiplier.pool, 300)
    assert.equal(byLabel.pool, 150)
    assert.ok(small.max <= large.max, 'twice the credits are never worth less')
    // A report that does not name a size (the usage tool never does) must not
    // silently stand for 10×.
    assert.equal(planDollar('max'), null)
    assert.equal(planDollar('max', { monthly: 123 }), null)
  })

  it('answers nothing for a plan this build has no table for', () => {
    assert.equal(planDollar('enterprise'), null)
    assert.equal(planDollar(undefined), null)
  })

  it('scales a whole pool to the table, and half a pool to half of it', () => {
    const dollar = planDollar('goat')
    assert.deepEqual(dollarRange(dollar, dollar.pool), { min: dollar.min, max: dollar.max })
    const half = dollarRange(dollar, dollar.pool / 2)
    assert.equal(half.min, dollar.min / 2)
    assert.equal(half.max, dollar.max / 2)
    // Nothing to quote is not a number to invent.
    assert.equal(dollarRange(null, 10), null)
    assert.equal(dollarRange(dollar, Number.NaN), null)
    assert.equal(dollarRange(dollar, -1), null)
    assert.equal(dollarRange({ min: 1, max: 2, pool: 0 }, 10), null)
    assert.equal(dollarRange({ min: 2, max: 1, pool: 10 }, 10), null)
  })

  it('prefers the plan the account states over the tier the plugin writes', () => {
    assert.equal(reportDollar({ subscription: { plan: 'pro' } }, 'goat').pool, 80)
    assert.equal(reportDollar({}, 'goat').pool, 70)
    // A subscription object is evidence. An empty/unmapped plan must not fall
    // back to the configured tier.
    assert.equal(reportDollar({ subscription: { plan: '' } }, 'goat'), null)
    assert.equal(reportDollar({ subscription: { plan: '', planId: 'individual-ultra' } }, 'goat'), null)
    assert.equal(reportDollar({ subscription: { plan: '', source: 'organization', activePlanKnown: false } }, 'goat'), null)
    assert.equal(reportDollar(undefined, undefined), null)
  })

  it('infers the Max size from the report, or declines when both sizes remain possible', () => {
    const max20 = {
      subscription: { plan: 'max' },
      monthly: { maxMultiplier: 20 },
      credits: { fiveHour: { cap: 90 }, weekly: { cap: 180 } },
    }
    assert.equal(reportDollar(max20, 'goat').pool, 300)
    assert.equal(reportDollar({
      subscription: { plan: 'max' }, credits: { fiveHour: { cap: 45 }, weekly: { cap: 90 } },
    }, 'goat').pool, 150)
    assert.equal(reportDollar({ subscription: { plan: 'max' }, monthly: { cap: 300 } }, 'goat').pool, 300)
    assert.equal(reportDollar({ subscription: { plan: 'max' } }, 'goat'), null)
    assert.equal(reportDollar({
      subscription: { plan: 'max' },
      credits: { fiveHour: { cap: 45 }, weekly: { cap: 180 } },
    }, 'goat'), null)
  })

  it('stamps a capture date a reader can hold against a calendar', () => {
    assert.match(CAPTURED_AT, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(Date.parse(CAPTURED_AT) > 0, 'an ISO date the reader can parse')
    assert.match(SOURCE_BASE, /^https:\/\//)
  })
})

describe('dollar table builder', () => {
  const table = (rows) => `<table>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`
  const header = ['Model', 'Input', 'Output', 'Cache Read', 'Cache Write', 'Extra', 'Monthly credits']

  it('distinguishes free from unavailable cells', () => {
    assert.equal(dollars('$150'), 150)
    assert.equal(dollars('$1,200.50'), 1200.5)
    assert.equal(dollars('Free'), 0)
    assert.equal(dollars('$0.00'), 0)
    assert.equal(dollars('—'), undefined)
    assert.equal(dollars('N/A'), undefined)
    assert.equal(dollars(''), undefined)
    assert.equal(dollars('-'), undefined)
    assert.equal(dollars('-$10'), undefined)
  })

  it('finds columns by header and keeps the paid duplicate of a Max model', () => {
    const pages = {
      go: table([header, ['Go model', '$0.15', '$0.60', '$0.003', '-', 'x', '$10']]),
      goat: table([header, ['Goat model', '$0.15', '$0.60', '$0.003', '-', 'x', '$70']]),
      pro: table([header, ['Pro model', '$0.15', '$0.60', '$0.003', '-', 'x', '$80']]),
      max: table([
        ['Model', 'Input', 'Output', 'Cache Read', 'Cache Write', 'Max 10× credits', 'Max 20× credits'],
        ['Muse Promo', '$0.00', '$0.00', '$0.00', '-', 'Free', 'Free'],
        ['Muse Promo', '$0.10', '$0.50', '$0.004', '-', '$150', '$300'],
      ]),
    }
    const tables = collectTables(pages)
    assert.equal(tables.go.values['Go model'], 10)
    assert.equal(tables.goat.values['Goat model'], 70)
    assert.equal(tables.pro.values['Pro model'], 80)
    assert.equal(tables['max-10x'].values['Muse Promo'], 150)
    assert.equal(tables['max-20x'].values['Muse Promo'], 300)
    assert.equal(tables['max-10x'].pool, 150)
    assert.equal(tables['max-20x'].pool, 300)
  })

  it('renders a module whose generated API keeps the host-facing invariants', () => {
    const pages = {
      go: table([header, ['Go model', '$0.15', '$0.60', '$0.003', '-', 'x', '$10']]),
      goat: table([header, ['Goat model', '$0.15', '$0.60', '$0.003', '-', 'x', '$70']]),
      pro: table([header, ['Pro model', '$0.15', '$0.60', '$0.003', '-', 'x', '$80']]),
      max: table([
        ['Model', 'Input', 'Output', 'Cache Read', 'Cache Write', 'Max 10× credits', 'Max 20× credits'],
        ['Paid', '$0.10', '$0.50', '$0.004', '-', '$150', '$300'],
      ]),
    }
    const source = renderModule(collectTables(pages), '2026-12-15')
    assert.match(source, /export const CAPTURED_AT = "2026-12-15"/)
    assert.match(source, /export function planDollar/)
    assert.match(source, /export function reportDollar/)
    assert.match(source, /if \(size === undefined\) return null/)
    assert.doesNotMatch(source, /const key = plan === 'max'\s*\n\s*\?\s*\(Number\(variant\?\.monthly\) >= 300/)
  })

  it('fails closed when a required page/table is missing', () => {
    assert.throws(() => collectTables({}), /no page captured/)
    assert.throws(() => collectTables({
      go: '<table></table>', goat: '<table></table>', pro: '<table></table>', max: '<table></table>',
    }), /no dollar table captured/)
  })
})
