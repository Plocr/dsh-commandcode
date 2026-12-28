import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'

// Contract + evidence test for the axe-core accessibility scan added to the
// real-host design verification (scripts/verify-host.mjs, VERIFY_DESIGN=1).
// The scan itself runs against a real DSH web host in headless Chrome; this
// test keeps the wiring, the archived dark/light evidence and the docs honest.
const require = createRequire(import.meta.url)
const axe = require('axe-core')
const axePackage = require('axe-core/package.json')

const read = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), 'utf8')
const pkg = JSON.parse(read('../package.json'))
const verifyHost = read('../scripts/verify-host.mjs')
const accessibilityDoc = read('../docs/design/accessibility.md')
const visualDoc = read('../docs/design/visual-verification.md')

const AXE_TABS = ['overview', 'models', 'account', 'settings', 'appearance']
const AXE_THEMES = ['dark', 'light']
const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const INCOMPLETE_OBSERVED = { overview: 53, models: 55, account: 57, settings: 36, appearance: 69 }
const PASSES_OBSERVED = { overview: 335, models: 338, account: 276, settings: 317, appearance: 369 }
const readAxeReport = (theme) => JSON.parse(read(`../assets/workspace-0.15-main/${theme}/axe-${theme}.json`))

test('axe-core is a devDependency only and ships its browser bundle', () => {
  assert.equal(pkg.dependencies?.['axe-core'], undefined, 'axe-core must not become a runtime dependency')
  assert.match(pkg.devDependencies?.['axe-core'] ?? '', /^\^?4\.\d+\.\d+$/, 'axe-core is pinned in devDependencies')
  assert.equal(axe.version, axePackage.version, 'loaded axe-core matches its package.json')
  assert.equal(typeof axe.run, 'function')
  assert.ok(existsSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url)), 'browser bundle exists for injection')
})

test('the WCAG A/AA tag group used by verify-host selects every A/AA axe rule', () => {
  const rules = axe.getRules().map((rule) => ({ id: rule.ruleId, tags: rule.tags }))
  const aaRules = rules.filter((rule) => rule.tags.some((tag) => WCAG_AA_TAGS.includes(tag)))
  const allWcag = rules.filter((rule) => rule.tags.some((tag) => /^wcag\d/.test(tag)))
  const outsideAA = allWcag.filter((rule) => !rule.tags.some((tag) => WCAG_AA_TAGS.includes(tag)))
  assert.ok(aaRules.length >= 66, `expected a broad A/AA rule set, got ${aaRules.length}`)
  for (const rule of outsideAA) {
    assert.ok(rule.tags.includes('wcag2aaa') || rule.tags.includes('wcag2a-obsolete'),
      `${rule.id} is neither AAA-only nor obsolete, so the A/AA tag group would miss it`)
  }
  const ids = new Set(aaRules.map((rule) => rule.id))
  for (const required of ['target-size', 'color-contrast', 'button-name', 'label', 'aria-valid-attr-value', 'nested-interactive', 'scrollable-region-focusable', 'select-name', 'summary-name']) {
    assert.ok(ids.has(required), `A/AA set should include ${required}`)
  }
  const targetSize = rules.find((rule) => rule.id === 'target-size')
  assert.ok(targetSize.tags.includes('wcag22aa'), 'target-size is the WCAG 2.2 AA rule enabled explicitly by verify-host')
})

test('verify-host injects axe-core into the real host and scans every management view', () => {
  const requiredSnippets = [
    "node_modules', 'axe-core', 'axe.min.js'",
    "axe.configure({ rules: [{ id: 'target-size', enabled: true }] })",
    "const results = await axe.run(context, { reporter: 'v2' })",
    "const context = document.querySelector('.ccg-workspace')",
    "const axeTabs = ['overview', 'models', 'account', 'settings', 'appearance']",
    'writeFileSync(join(designDir, `axe-${axeTheme}.json`)',
    "const axeWcagAATags = new Set(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])",
    'axeAppearanceOk && axeTargetSizeOk && axeCoverageOk && axeWcagViolations.length === 0 && axeSeriousOrCritical.length === 0',
    'axe-core is not installed (run npm install)',
    'appearanceDark',
    'targetSizeExecuted',
  ]
  for (const snippet of requiredSnippets) {
    assert.ok(verifyHost.includes(snippet), `verify-host.mjs must include: ${snippet}`)
  }
  assert.match(verifyHost, /if \(process\.env\.VERIFY_DESIGN === '1'\)/, 'axe scan stays inside the existing VERIFY_DESIGN branch')
  assert.match(verifyHost, /runAxeOnTab\(tab\)/, 'each view is scanned through the tab helper')
})

for (const theme of AXE_THEMES) {
  test(`archived axe ${theme} report is real-host evidence with 0 WCAG A/AA and 0 serious/critical violations`, () => {
    const report = readAxeReport(theme)
    assert.equal(report.theme, theme)
    assert.equal(report.context, '.ccg-workspace')
    assert.match(report.tool, /^axe-core 4\.\d+\.\d+$/)
    assert.match(report.capture, /real DSH web host/)
    assert.match(report.browser, /HeadlessChrome|Chrome\//)
    assert.deepEqual(report.viewport, { width: 1440, height: 1000 })
    assert.deepEqual(Object.keys(report.tabs), AXE_TABS)
    assert.equal(report.summary.tabs, 5)
    // Snapshot of the observed run: 6 best-practice rule results / 8 nodes,
    // no WCAG A/AA violation and no serious/critical violation.
    assert.equal(report.summary.violationRules, 6)
    assert.equal(report.summary.violationNodes, 8)
    assert.deepEqual(report.summary.wcagA_AA, { rules: 0, nodes: 0 })
    assert.deepEqual(report.summary.seriousOrCritical, { rules: 0, nodes: 0 })
    assert.equal(report.summary.wcagRulesDefined, 70)
    assert.deepEqual(report.summary.wcagRulesRunPerTab, { overview: 63, models: 63, account: 63, settings: 63, appearance: 63 })
    assert.equal(report.summary.targetSizeExecuted, true)
    assert.equal(report.summary.incompleteRules, 5)
    assert.equal(report.summary.incompleteNodes, 270)
    assert.equal(report.summary.passesNodes, 1635)
    assert.equal(report.wcagRules.defined, 70)
    assert.deepEqual(report.wcagRules.notRun.map((rule) => rule.id),
      ['aria-roledescription', 'audio-caption', 'bypass', 'css-orientation-lock', 'p-as-heading', 'table-fake-caption', 'td-has-header'])
    for (const rule of report.wcagRules.notRun) assert.ok(rule.reason.length > 0, `${rule.id} records why it did not run`)

    const violationSummary = []
    let incompleteTotal = 0
    for (const tab of AXE_TABS) {
      const result = report.tabs[tab]
      assert.equal(result.tab, tab)
      assert.equal(result.appearanceDark, theme === 'dark', `${theme}/${tab} rendered appearance`)
      assert.deepEqual(result.viewport, { width: 1440, height: 1000 })
      assert.equal(result.targetSizeExecuted, true, `target-size ran on ${tab}`)
      assert.equal(result.counts.passes, PASSES_OBSERVED[tab])
      assert.ok(result.passes.length >= 27, `${tab} has many passing rule results`)
      const passIds = new Set(result.passes.map((item) => item.id))
      for (const id of ['button-name', 'color-contrast', 'target-size', 'aria-valid-attr-value']) {
        assert.ok(passIds.has(id), `${theme}/${tab} should have a passing ${id} rule`)
      }
      assert.equal(result.rulesRun.length, 90, `default rules + target-size = 90 rules executed on ${tab}`)
      assert.equal(result.wcagRulesRun.length, 63, `${tab} executed 63 of 70 WCAG A/AA-tagged rules`)
      for (const violation of result.violations) {
        assert.ok(!violation.tags.some((tag) => WCAG_AA_TAGS.includes(tag)), `${violation.id} must not carry a WCAG A/AA tag`)
        assert.ok(violation.impact === 'minor' || violation.impact === 'moderate', `${violation.id} must be a best-practice advisory only`)
        violationSummary.push(`${tab}:${violation.id}:${violation.nodes.length}`)
      }
      assert.equal(result.counts.violations, result.violations.reduce((total, item) => total + item.nodes.length, 0))
      assert.equal(result.incomplete.length, 1)
      assert.equal(result.incomplete[0].id, 'color-contrast')
      assert.equal(result.incomplete[0].nodes.length, INCOMPLETE_OBSERVED[tab])
      for (const node of result.incomplete[0].nodes) {
        assert.ok(node.any.some((check) => check.id === 'color-contrast' && check.data?.messageKey), 'incomplete contrast node keeps axe reason data')
      }
      incompleteTotal += result.counts.incomplete
    }
    assert.equal(incompleteTotal, 270)
    assert.deepEqual(violationSummary.sort(), [
      'account:heading-order:1', 'appearance:heading-order:1', 'models:heading-order:1',
      'overview:aria-allowed-role:3', 'overview:heading-order:1', 'settings:heading-order:1',
    ].sort())
    const raw = read(`../assets/workspace-0.15-main/${theme}/axe-${theme}.json`)
    assert.ok(!/offline-validation-key|host-validation-key|Bearer\s|token=|set-cookie/i.test(raw), 'archive must not contain credentials or session tokens')
  })
}

test('accessibility and visual-verification docs describe the axe evidence and remaining manual gaps', () => {
  const reports = AXE_THEMES.map(readAxeReport)
  for (const report of reports) {
    assert.ok(accessibilityDoc.includes(report.tool), `accessibility.md names ${report.tool}`)
    assert.ok(visualDoc.includes(report.tool), `visual-verification.md names ${report.tool}`)
    assert.ok(visualDoc.includes(`axe-${report.theme}.json`), `visual-verification.md lists axe-${report.theme}.json`)
  }
  for (const fact of ['63', '70', '270', '1635', 'aria-allowed-role', 'heading-order', 'bgOverlap', 'target-size', 'NVDA', 'VoiceOver', 'TalkBack']) {
    assert.ok(accessibilityDoc.includes(fact), `accessibility.md should include ${fact}`)
  }
  for (const fact of ['65 checks', '270', 'bgOverlap', 'screen-reader', 'No Web-host video recording', 'onboarding completion-rate', 'dsh-market']) {
    assert.ok(visualDoc.includes(fact), `visual-verification.md should include ${fact}`)
  }
  for (const gap of ['Web-host video', 'onboarding completion-rate', 'dsh-market', 'telemetry']) {
    assert.ok(accessibilityDoc.includes(gap), `accessibility.md should keep the gap: ${gap}`)
  }
  assert.ok(!/No full automated WCAG audit/.test(accessibilityDoc), 'the old "no axe-core" limitation must be replaced')
  assert.ok(!/Still no real screen-reader pass or axe-core full WCAG scan/.test(visualDoc), 'visual-verification must reflect the new axe scan')
})

test('Android 0.15 real-device evidence is untouched by the accessibility evidence update', () => {
  const dir = new URL('../assets/android-0.15-verify/', import.meta.url)
  const names = readdirSync(dir)
  assert.equal(names.filter((name) => /^\d{2}-.+\.png$/.test(name)).length, 10)
  assert.ok(names.includes('observations.json'))
  const mp4 = readFileSync(new URL('android-native-panels-walkthrough.mp4', dir))
  assert.equal(mp4.length, 8_408_062)
  assert.equal(createHash('sha256').update(mp4).digest('hex'), '714457295889bc4a4b7c5d015e12086e8ac7e5e50e80a5f72ef5371e6e9d7b14')
  const androidDoc = read('../docs/design/android-verification.md')
  assert.ok(androidDoc.includes('19.793 s'))
})
