import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// Static contract for the authored stylesheet: the component behavior contract
// lives in client.dom-ui.test.mjs and the rendered result is verified against a
// real DSH host by scripts/verify-host.mjs (light/dark, three width bands).
const source = readFileSync(new URL('../src/client/styles.js', import.meta.url), 'utf8')
const helpersSource = readFileSync(new URL('../src/client/helpers.js', import.meta.url), 'utf8')
const controllerSource = readFileSync(new URL('../src/client/controller.js', import.meta.url), 'utf8')
const componentsSource = readFileSync(new URL('../src/client/components.js', import.meta.url), 'utf8')
const context = {}
vm.runInNewContext(`${source}\n;globalThis.__specCss = CSS`, context)
const css = context.__specCss
const specCss = css.slice(css.indexOf('.ccg-page,.ccg-pickerLabel'))
const marker = 'Command Code UI spec v1.0 · semantic tokens'
const authoredIndex = source.indexOf(marker)
assert.ok(authoredIndex > 0, 'the v1.0 spec layer exists in the authored stylesheet')
const theme = source.slice(authoredIndex)

function declarations(text) {
  return Object.fromEntries([...text.matchAll(/--([a-z0-9-]+)\s*:\s*([^;}]+)/gi)].map((match) => [match[1], match[2].trim()]))
}
function blockFor(prefix) {
  const start = css.indexOf(prefix)
  assert.ok(start >= 0, `token block ${prefix} exists`)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}
function rule(selector) {
  const start = specCss.indexOf(selector)
  assert.ok(start >= 0, `rule ${selector} exists`)
  const open = specCss.indexOf('{', start)
  const close = specCss.indexOf('}', open)
  return specCss.slice(open + 1, close)
}
const light = declarations(blockFor('.ccg-page,.ccg-pickerLabel,.ccg-root'))
const dark = declarations(blockFor('body[data-ds-dark-theme] .ccg-page'))

function hex(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value).trim())
  assert.ok(match, `expected an opaque hex token, got ${value}`)
  const raw = match[1].length === 3 ? [...match[1]].map((c) => c + c).join('') : match[1]
  return [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16))
}
function luminance(value) {
  const [r, g, b] = hex(value).map((channel) => channel / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a, b) {
  const one = luminance(a)
  const two = luminance(b)
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)
}

test('spec table 3-1/3-2: light and dark semantic tokens are exact and inverted', () => {
  const expectedLight = {
    background: '#FFFFFF', foreground: '#09090B', card: '#FFFFFF', popover: '#FFFFFF',
    muted: '#F4F4F5', 'muted-foreground': '#71717A', border: '#E4E4E7', 'border-muted': '#EAEAEC',
    secondary: '#F4F4F5', accent: '#F4F4F5', input: '#E4E4E7', ring: '#18181B',
    primary: '#18181B', 'primary-foreground': '#FAFAFA', 'sidebar-background': '#FAFAFA',
    brand: '#2E1B9C', 'brand-foreground': '#FFFFFF', 'brand-text': '#556AF3',
    warning: '#D1AA24', danger: '#D1242F',
  }
  const expectedDark = {
    background: '#000000', foreground: '#FAFAFA', card: '#09090B', popover: '#09090B',
    muted: '#18181B', 'muted-foreground': '#A1A1AA', border: '#222225', 'border-muted': '#232324',
    secondary: '#27272A', accent: '#27272A', input: '#27272A', ring: '#D4D4D8',
    primary: '#FAFAFA', 'primary-foreground': '#18181B', 'sidebar-background': '#18181B',
    brand: '#2E1B9C', 'brand-foreground': '#FFFFFF', 'brand-text': '#556AF3',
    warning: '#D1AA24', danger: '#F85149',
  }
  for (const [name, value] of Object.entries(expectedLight)) assert.equal(light[name]?.toUpperCase(), value, `light --${name}`)
  for (const [name, value] of Object.entries(expectedDark)) assert.equal(dark[name]?.toUpperCase(), value, `dark --${name}`)
  assert.equal(light['brand-text'], dark['brand-text'], 'brand colour does not follow the theme')
  assert.equal(light['brand'], dark['brand'], 'brand indigo does not follow the theme')
})

test('only the four measured data colours are admitted for charts, progress and state dots', () => {
  const expected = { 'ccg-data-1': '#967AED', 'ccg-data-2': '#C7B8F5', 'ccg-data-3': '#F6D1AC', 'ccg-data-4': '#76DEC8' }
  for (const [name, value] of Object.entries(expected)) {
    assert.equal(light[name]?.toUpperCase(), value)
    assert.equal(dark[name]?.toUpperCase(), value)
  }
  const authored = css.slice(css.indexOf('.ccg-page,.ccg-pickerLabel'), css.lastIndexOf('}') + 1)
  // Data colours only enter fill/point/border variables; never a primary button.
  assert.doesNotMatch(authored, /\.ccg-fbBtnPrimary[^{]*\{[^}]*ccg-data-/)
  assert.match(authored, /\.ccg-root \.ccg-barFill[^{]*\{[^}]*background:repeating-linear-gradient\(90deg,var\(--ccg-data-1\)/)
  assert.match(authored, /\.ccg-sideQuotaFill\{[^}]*var\(--ccg-data-1\)/)
  assert.match(authored, /\.ccg-paneQuotaFill\{[^}]*var\(--ccg-data-1\)/)
})

test('contrast red lines: inverted primary 16.97:1, brand 11.98:1, readable danger and muted roles', () => {
  for (const scheme of [light, dark]) {
    const primary = contrast(scheme.primary, scheme['primary-foreground'])
    assert.ok(primary > 16.9 && primary < 17.1, `inverted primary ${primary.toFixed(2)}:1`)
    const brand = contrast(scheme.brand, scheme['brand-foreground'])
    assert.ok(brand > 11.9 && brand < 12.1, `brand button ${brand.toFixed(2)}:1`)
    for (const [role, fg] of [['foreground', scheme.foreground], ['muted-foreground', scheme['muted-foreground']], ['danger', scheme.danger], ['success', scheme['ccg-success']], ['warning text', scheme['ccg-warning-text']], ['info', scheme['ccg-info']]]) {
      assert.ok(contrast(fg, scheme.background) >= 4.5, `${role} text on page background meets AA (${(contrast(fg, scheme.background)).toFixed(2)}:1)`)
    }
    assert.ok(contrast(scheme['ccg-muted-on-muted'], scheme.muted) >= 4.5, 'secondary text remains readable on a muted surface')
  }
  // The raw measured red #F85149 is only allowed on the dark host; light uses #D1242F for text and outlines.
  assert.equal(light.danger.toUpperCase(), '#D1242F')
  assert.equal(contrast('#F85149', '#FFFFFF') < 4.5, true)
  assert.ok(contrast('#D1242F', '#FFFFFF') > 5.2)
})

test('legacy rainbow terminal colours, gradients and host overrides are removed from the spec layer', () => {
  assert.doesNotMatch(theme, /#b6a4ff|#ffb18a|#79e5d0|#050506|#f1f1ec|#fafaf5|#0d0d12|#070709/i)
  assert.doesNotMatch(theme, /radial-gradient|conic-gradient/)
  assert.doesNotMatch(theme, /box-shadow:[^;}]*rgba?\(/)
  assert.doesNotMatch(theme, /border-radius:\s*999px[^}]*\.ccg-fbBtn/)
  assert.doesNotMatch(source.slice(authoredIndex), /--cc-c-[0-9a-f]+/)
})

test('geometry: 1px solid structure, 1px dashed rhythm, low radii and no raised stable cards', () => {
  assert.match(css, /\.ccg-root \.ccg-card,\.ccg-console \.ccg-card,\.ccg-page \.ccg-card,\.ccg-menuPane \.ccg-card\{[^}]*border:1px solid var\(--border\);border-radius:2px;[^}]*background:var\(--card\)[^}]*box-shadow:none/)
  for (const selector of [
    '.ccg-root .ccg-modelRow', '.ccg-root .ccg-modelDetails',
    '.ccg-consoleHead{', '.ccg-menuPane .ccg-sessionUsage', '.ccg-root .ccg-browserAuth',
  ]) {
    assert.match(rule(selector), /1px dashed var\(--border\)/, `${selector} uses a 1px dashed rhythm line`)
  }
  assert.match(css, /\.ccg-root \.ccg-field \+ \.ccg-field,[^{]*\{[^}]*border-top:1px dashed var\(--border-muted\)/)
  assert.match(css, /\.ccg-page \.ccg-pageNav\{[^}]*border-bottom:1px dashed var\(--border\)/)
  assert.match(rule('.ccg-root .ccg-fbBtn,'), /height:40px;.*border-radius:6px/)
  assert.match(rule('.ccg-root .ccg-fbBtnSm,'), /height:36px;.*border-radius:6px/)
  assert.match(rule('.ccg-root .ccg-fbBtnLg,'), /height:44px;.*border-radius:6px/)
  assert.match(rule('.ccg-root .ccg-fbTag,'), /min-height:24px;.*border-radius:4px/)
  assert.ok(specCss.includes('flex:1 1 auto;height:36px;padding:0 12px'), 'text inputs use the 36px default control height')
  assert.match(rule('.ccg-root .ccg-fbInput,'), /border:1px solid var\(--input\);border-radius:6px;background-color:var\(--background\)/)
  // The host owns the outermost canvas. Plugin pages stay transparent so
  // there is no hard black rectangle inside a DSH modal; cards keep tokens.
  assert.match(css, /\.ccg-root\{[^}]*border:0;border-radius:0;background:transparent/)
  assert.match(css, /\.ccg-page\{[^}]*border:0;border-radius:0;background:transparent/)
  assert.match(css, /\.ccg-console\{[^}]*border:0;border-radius:0;background:transparent/)
  assert.match(css, /\.ccg-sideQuota\{[^}]*border:1px solid var\(--border\);border-radius:2px;background:var\(--sidebar-background\)/)
  assert.match(css, /\.ccg-menuPane\{[^}]*border:0;border-radius:0;background:transparent/)
  assert.match(css, /\.ccg-root \.ccg-card,\.ccg-console \.ccg-card,\.ccg-page \.ccg-card,\.ccg-menuPane \.ccg-card\{[^}]*border:1px solid var\(--border\);border-radius:2px;[^}]*background:var\(--card\)/)
  assert.match(css, /\.ccg-console \.ccg-consoleCard::before[^{]*\{[^}]*width:8px;height:8px;[^}]*border:1px solid var\(--ccg-anchor\)/)
})

test('button hierarchy: inverted primary states, outline, ghost, danger, loading and focus', () => {
  const primaryRule = css.match(/\.ccg-root \.ccg-fbBtnPrimary[^{]*\{([^}]*)\}/)?.[1] ?? ''
  for (const piece of ['--ccg-btn-bg:var(--primary)', '--ccg-btn-fg:var(--primary-foreground)', '--ccg-btn-hover-bg:var(--ccg-primary-hover)', '--ccg-btn-active-bg:var(--ccg-primary-pressed)']) assert.ok(primaryRule.includes(piece), piece)
  assert.match(css, /\.ccg-fbBtnGhost[^{]*\{[^}]*--ccg-btn-bg:transparent;--ccg-btn-fg:var\(--muted-foreground\)/)
  assert.match(css, /\.ccg-fbBtnDanger[^{]*\{[^}]*--ccg-btn-bg:transparent;--ccg-btn-fg:var\(--danger\);--ccg-btn-border:var\(--danger\)/)
  assert.match(css, /--ccg-primary-hover:#27272A;--ccg-primary-pressed:#09090B/)
  assert.match(css, /--ccg-primary-hover:#FFFFFF;--ccg-primary-pressed:#E4E4E7/)
  assert.match(css, /\.ccg-root \.ccg-fbBtn:focus-visible,[^{]*\{[^}]*outline:2px solid var\(--ring\);outline-offset:2px/)
  assert.match(css, /\.ccg-root \.ccg-fbBtn:disabled[^{]*\{[^}]*background:var\(--ccg-disabled-bg\)[^}]*cursor:not-allowed/)
  assert.match(css, /\.ccg-fbBtnLoading,\.ccg-fbBtnBusy\{pointer-events:none;cursor:progress\}/)
  assert.match(css, /\.ccg-spinner,[^{]*\{[^}]*border:2px solid currentColor;border-right-color:transparent;[^}]*animation:ccg-spin/)
  assert.match(css, /@keyframes ccg-spin/)
  assert.match(css, /--ccg-disabled-bg:#F4F4F5;--ccg-disabled-fg:#A1A1AA;--ccg-disabled-border:#E4E4E7/)
  assert.match(css, /--ccg-disabled-bg:#18181B;--ccg-disabled-fg:#71717A;--ccg-disabled-border:#27272A/)
  assert.match(css, /\.ccg-root \.ccg-fbBtn\.ccg-fbBtnGainedIcon[^{]*\{[^}]*padding-left:5px;padding-right:5px;overflow:hidden;text-overflow:ellipsis/)
  assert.match(css, /\.ccg-root \.ccg-fbBtnSm\.ccg-fbBtnGainedIcon[^{]*\{[^}]*padding-left:2px;padding-right:2px;gap:6px/)
  assert.doesNotMatch(primaryRule + css.match(/\.ccg-root \.ccg-fbBtnDanger[^{]*\{([^}]*)\}/)?.[1], /--ccg-data-/)
})

test('forms and native controls are owned and follow both themes', () => {
  assert.match(css, /\.ccg-root \.ccg-checkbox[^{]*\{appearance:none;-webkit-appearance:none;[^}]*border:1px solid var\(--border\);border-radius:2px;background:var\(--background\)/)
  assert.match(css, /\.ccg-root \.ccg-checkbox:checked[^{]*\{[^}]*background-color:var\(--primary\);background-image:url\("data:image\/svg\+xml,[^"]*%23FAFAFA/)
  assert.match(css, /body\[data-ds-dark-theme\] \.ccg-root \.ccg-checkbox:checked[^{]*\{[^}]*%2318181B/)
  assert.match(css, /\.ccg-root \.ccg-checkbox:focus-visible[^{]*\{outline:2px solid var\(--ring\);outline-offset:2px\}/)
  assert.match(css, /\.ccg-root \.ccg-modelToggle \.ccg-checkbox[^{]*\{position:absolute;[^}]*opacity:0;pointer-events:none/)
  assert.match(css, /\.ccg-root \.ccg-modelToggle:has\(input:focus-visible\)[^{]*\{outline:2px solid var\(--ring\);outline-offset:2px\}/)
  assert.match(css, /\.ccg-root \.ccg-modelToggle:has\(input:checked\)[^{]*\{background:var\(--muted\);border-color:var\(--border\);color:var\(--foreground\);font-weight:600\}/)
  assert.match(css, /\.ccg-root \.ccg-select[^{]*\{appearance:none;-webkit-appearance:none;[^}]*background-image:url\("data:image\/svg\+xml,[^"]*%2371717A/)
  assert.match(css, /body\[data-ds-dark-theme\] \.ccg-root \.ccg-select[^{]*\{background-image:url\("data:image\/svg\+xml,[^"]*%23A1A1AA/)
  assert.match(css, /\.ccg-root \.ccg-fbInput:focus-visible[^{]*\{[^}]*outline:2px solid var\(--ring\);outline-offset:2px/)
  assert.match(css, /\.ccg-root \.ccg-textarea,[^\n]*\{[^}]*min-height:88px;padding:12px/)
  assert.match(css, /\.ccg-root \.ccg-fbSwitch\[aria-checked=true\][^{]*\{background:var\(--primary\);border-color:var\(--primary\)\}/)
  assert.match(css, /\.ccg-root summary[^{]*\{[^}]*list-style:none\}/)
  assert.match(css, /\.ccg-root details>summary::before[^{]*\{content:"›"/)
  assert.match(css, /\.ccg-root details\[open\]>summary::before[^{]*\{transform:rotate\(90deg\)/)
  assert.match(css, /\.ccg-root \.ccg-segment\[aria-checked=true\][^{]*\{background:var\(--secondary\);color:var\(--foreground\);font-weight:600;box-shadow:none\}/)
  assert.match(css, /@media \(hover:hover\)\{\.ccg-root \.ccg-fbBtn:hover/)
})

test('typography, mono metadata and tabular numerals follow the prescribed hierarchy', () => {
  assert.match(css, /--ccg-font-sans:Geist,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif/)
  assert.match(css, /--ccg-font-mono:"Geist Mono","Cascadia Code","SFMono-Regular",Consolas,"Microsoft YaHei",monospace/)
  assert.match(css, /\.ccg-root \.ccg-headTitle\{[^}]*word-break:keep-all;[^}]*text-wrap:pretty\}/)
  assert.match(css, /\.ccg-root \.ccg-headTitle \.ccg-titlePart\{white-space:nowrap\}/)
  const narrowHeader = specCss.slice(specCss.indexOf('@container ccgpage (max-width:719px)'))
  assert.ok(narrowHeader.slice(0, 500).includes('.ccg-root .ccg-headEnd{flex:0 0 100%;justify-content:flex-start}'), 'narrow headers move metadata below the title instead of squeezing the brand')
  assert.doesNotMatch(css, /\.ccg-root \.ccg-headTitle::before/, 'the comment mark is grouped with the brand so it cannot sit alone')
  assert.match(css, /\.ccg-root \.ccg-headTitle \.ccg-titleComment\{[^}]*font-family:var\(--ccg-font-mono\)/)
  assert.match(css, /\.ccg-root \.ccg-headIntro,\.ccg-root \.ccg-headSubtitle\{[^}]*max-width:100%;[^}]*word-break:keep-all;overflow-wrap:anywhere;text-wrap:pretty\}/)
  assert.match(css, /\.ccg-root \.ccg-headEnd \.ccg-muted,[^{]*\{[^}]*font-family:var\(--ccg-font-mono\)[^}]*font-variant-numeric:tabular-nums\}/)
  for (const rule of [
    /\.ccg-root \.ccg-headTitle\{[^}]*font-size:24px;font-weight:650;line-height:1\.25/,
    /\.ccg-consoleTitle\{[^}]*font-size:28px;font-weight:650;line-height:1\.25/,
    /\.ccg-root \.ccg-cardTitle,[^{]*\{[^}]*font-size:15px;font-weight:600;line-height:1\.35/,
    /\.ccg-root \.ccg-statValue,[^{]*\{[^}]*font-variant-numeric:tabular-nums/,
    /\.ccg-console \.ccg-statGrid \.ccg-statValue\{font-size:32px;line-height:1\.05;font-weight:650/,
    /\.ccg-sideQuotaPercent\{[^}]*font-family:var\(--ccg-font-mono\)[^}]*font-variant-numeric:tabular-nums/,
    /\.ccg-root \.ccg-modelIdentity \.ccg-hint,[^{]*\{[^}]*font-family:var\(--ccg-font-mono\)[^}]*color:var\(--muted-foreground\)/,
  ]) assert.match(css, rule)
  assert.match(theme, /gap:16px;padding:24px;[^}]*font-family:var\(--ccg-font-sans\)/)
})

test('navigation shows selection with weight, muted surface and an accent underline', () => {
  assert.match(css, /\.ccg-page \.ccg-pageTab\{[^}]*color:var\(--muted-foreground\);[^}]*font-size:13px;[^}]*font-weight:500/)
  assert.match(css, /\.ccg-page \.ccg-pageTab\[aria-selected=true\]\{background:var\(--muted\);color:var\(--foreground\);font-weight:600;box-shadow:inset 0 -2px 0 var\(--ccg-tab-accent\)\}/)
  assert.match(css, /--ccg-tab-accent:#2E1B9C/)
  assert.match(css, /--ccg-tab-accent:#556AF3/)
  assert.match(css, /\.ccg-page \.ccg-tabBadge,[^{]*\{[^}]*border:1px solid var\(--border\);border-radius:4px;background:var\(--muted\)[^}]*font-family:var\(--ccg-font-mono\)/)
})

test('empty, error, loading and success feedback each own a visual and accessible contract class', () => {
  for (const ready of [
    '.ccg-emptyState{', '.ccg-emptyIcon{', '.ccg-emptyHeading{', '.ccg-emptyTitle{', '.ccg-emptyBody{', '.ccg-emptyActions{',
    '.ccg-actionList{', '.ccg-actionCard{', '.ccg-actionIndex{', '.ccg-actionTitle{', '.ccg-actionHint{',
    '.ccg-commandBlock{', '.ccg-commandPrompt{', '.ccg-skeleton,', '.ccg-skeletonLine,',
  ]) assert.ok(css.includes(ready), `${ready} is authored`)
  assert.match(css, /\.ccg-emptyIcon\{[^}]*width:36px;height:36px;[^}]*border:1px solid var\(--border\)/)
  assert.match(css, /\.ccg-emptyTitle\{[^}]*font-size:15px;[^}]*font-weight:600;color:var\(--foreground\)/)
  assert.match(css, /\.ccg-emptyBody\{[^}]*font-size:13px;line-height:1\.6;color:var\(--muted-foreground\)/)
  assert.match(css, /\.ccg-actionCard\{[^}]*border:1px solid var\(--border\);border-radius:2px;background:var\(--card\)[^}]*box-shadow:none/)
  assert.match(css, /\.ccg-actionCard:focus-visible\{outline:2px solid var\(--ring\);outline-offset:2px\}/)
  assert.match(css, /\.ccg-commandBlock\{[^}]*border:1px solid var\(--border\);border-radius:4px;background:var\(--muted\)[^}]*font-family:var\(--ccg-font-mono\);font-size:12\.5px;line-height:1\.55[^}]*white-space:nowrap;overflow-x:auto/)
  assert.match(css, /\.ccg-skeletonLine,[^{]*\{[^}]*background:var\(--muted\);?\}/)
  assert.doesNotMatch(css.match(/\.ccg-skeletonLine,[^{]*\{[^}]*\}/)?.[0] ?? '', /animation|linear-gradient/)
})

test('container bands and touch targets are authored at the prescribed breakpoints', () => {
  for (const query of ['@container ccgpage (max-width:719px)', '@container ccgpage (max-width:479px)', '@container ccgpage (max-width:359px)', '@media (max-width:640px)', '@media (max-width:479px)', '@media (max-width:359px)', '@media (pointer:coarse)', '@media (prefers-reduced-motion: reduce)']) assert.ok(specCss.includes(query), query)
  const coarse = specCss.slice(specCss.indexOf('@media (pointer:coarse)'), specCss.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(coarse, /min-height:44px;height:44px;padding:0 16px/)
  assert.match(coarse, /\.ccg-root \.ccg-modelToggle,[^{]*\{min-height:44px\}/)
  assert.match(coarse, /\.ccg-root \.ccg-modelDetails>summary,[^{]*\{display:flex;align-items:center;min-height:44px/)
  assert.match(coarse, /\.ccg-root \.ccg-fold>summary,[^{]*\{[^}]*min-height:44px/)
  assert.match(coarse, /\.ccg-root \.ccg-rowDetails>summary,[^{]*\{[^}]*min-height:44px/)
  const compact = specCss.slice(specCss.indexOf('@container ccgpage (max-width:359px)'), specCss.indexOf('@container ccgpage (max-width:359px)') + 600)
  assert.match(compact, /\.ccg-root \.ccg-headEnd \.ccg-muted\{display:none\}/)
  assert.match(compact, /\.ccg-root \.ccg-statGrid[^}]*grid-template-columns:minmax\(0,1fr\)/)
  const reduced = specCss.slice(specCss.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(reduced, /transition:none!important;animation:none!important/)
  assert.match(css, /transition:background-color 150ms ease-out/)
})

test('both button factories pin the idle width while loading and compensate the new spinner slot', () => {
  assert.match(helpersSource, /function StableWidthButton\(\{ loading, children, \.\.\.props \}\)/)
  assert.match(helpersSource, /React\.useLayoutEffect\(\(\) => \{[\s\S]*?element\.style\.width = `\$\{idleWidth\.current\}px`/)
  assert.match(helpersSource, /element\.getBoundingClientRect\(\)\.width/)
  assert.match(helpersSource, /loading && \(icon === undefined \|\| icon === null\) \? 'ccg-fbBtnGainedIcon' : ''/)
  assert.match(helpersSource, /return h\(StableWidthButton, \{\s*loading,/)
  assert.match(controllerSource, /loading \? 'ccg-fbBtnGainedIcon' : ''/)
  assert.match(controllerSource, /return h\(StableWidthButton, \{\s*loading,/)
})

test('quota and model empty states share the numbered action-card pattern; duplicate plan tags are removed', () => {
  assert.match(componentsSource, /className: 'ccg-actionList', 'data-ccg-empty-actions': true/)
  assert.match(componentsSource, /className: 'ccg-actionCard', onClick: props\.onRetry/)
  assert.match(componentsSource, /'\[01\]'/)
  assert.match(componentsSource, /h\(QuotaEmptyState, \{ t, onRetry: \(\) => \{ void actions\.refreshUsage\(\) \} \}\)/)
  assert.doesNotMatch(componentsSource.match(/data-ccg-dashboard': 'ready'[\s\S]{0,480}/)?.[0] ?? '', /status\.plan \? h\(Tag/)
  assert.match(helpersSource, /function useDelayedBusy\(active, delay = 400\)/)
})

test('the bounded workspace owns vertical scrolling and never shrinks its header or page body', () => {
  const workspace = css.match(/\.ccg-console\.ccg-workspace\{[^}]*\}/)?.[0] ?? ''
  assert.match(workspace, /height:100%;max-height:100%;min-height:0/)
  assert.match(workspace, /overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable/)
  assert.doesNotMatch(workspace, /min-height:100vh/, 'the host center column is overflow:hidden; a viewport-tall child would be clipped without a scroll owner')
  assert.match(css, /\.ccg-console\.ccg-workspace>\*\{flex-shrink:0\}/)
  assert.match(css, /\.ccg-workspace \.ccg-consoleTitle\{font-size:25px\}/)
  assert.match(css, /\.ccg-workspace \.ccg-consoleCard\{padding:16px 20px\}/)
})

test('every primary workspace card shares the two anchor corners of the dashboard card', () => {
  const shared = css.match(/\.ccg-console \.ccg-consoleCard::before,\.ccg-console \.ccg-consoleCard::after,\.ccg-workspace \.ccg-card::before,\.ccg-workspace \.ccg-card::after\{[^}]+\}/)?.[0] ?? ''
  assert.match(shared, /content:"";position:absolute;width:8px;height:8px;box-sizing:border-box/)
  assert.match(shared, /border:1px solid var\(--ccg-anchor\);background:var\(--card\);pointer-events:none;z-index:2/)
  assert.match(css, /\.ccg-console \.ccg-consoleCard::before,\.ccg-workspace \.ccg-card::before\{top:-5px;left:-5px\}/)
  assert.match(css, /\.ccg-console \.ccg-consoleCard::after,\.ccg-workspace \.ccg-card::after\{right:-5px;bottom:-5px\}/)
  assert.match(css, /\.ccg-root \.ccg-card,\.ccg-console \.ccg-card,\.ccg-page \.ccg-card,\.ccg-menuPane \.ccg-card\{position:relative/)
  assert.doesNotMatch(shared, /ccg-windowTile|ccg-gaugeTile|ccg-styleOption|ccg-modelRow/, 'nested tiles and controls stay undecorated')
})

test('personalization owns the sidebar quota card visibility preference and hides both widget sizes', () => {
  assert.match(controllerSource, /const setSidebarQuotaVisible = async \(visible\) => \{/)
  assert.match(controllerSource, /write\('set', 'showSidebarQuota', next\)/)
  assert.match(controllerSource, /const setSidebarQuotaStyle = async \(style\) => \{/)
  assert.match(controllerSource, /write\('set', 'sidebarQuotaStyle', next\)/)
  assert.match(controllerSource, /sidebarQuotaStyle: resolveSidebarQuotaStyle\(value\.sidebarQuotaStyle\)/)
  assert.match(controllerSource, /sidebarQuota: 'appearance'/)
  assert.match(controllerSource, /section\('sidebarQuota', t\.sidebarCardTitle/)
  assert.match(componentsSource, /function SidebarQuotaPreference\(props\)/)
  assert.match(componentsSource, /function SidebarQuotaStyleChooser\(props\)/)
  assert.match(componentsSource, /data-ccg-sidebar-style-option/)
  assert.match(componentsSource, /resolveSidebarQuotaStyle\(state\.fields\?\.sidebarQuotaStyle\)/)
  assert.match(componentsSource, /ccg-sideQuotaRings/)
  assert.match(componentsSource, /ccg-sideQuotaColumns/)
  assert.doesNotMatch(componentsSource, /ccg-sideQuotaFoot|sidebarQuotaFoot|用量详情/, 'the sidebar card no longer renders a usage-details footer link')
  assert.match(componentsSource, /const visible = state\.fields\?\.showSidebarQuota !== false/)
  assert.match(componentsSource, /if \(visible && typeof actions\.refreshStatus === 'function'\)/)
  assert.match(componentsSource, /if \(visible && props\.wide === true && status\?\.hasKey === true/)
  assert.match(componentsSource, /if \(!visible\) return prompt/, 'a hidden quota board still keeps the global Go consent host mounted')
  assert.match(componentsSource, /className: 'ccg-squareSwitch'/, 'the sidebar visibility switch uses the rectangular control')
  assert.match(css, /\.ccg-root \.ccg-switch \[role=switch\]\.ccg-squareSwitch\{width:44px;height:24px;border-radius:3px\}/)
  assert.match(css, /\.ccg-squareSwitch\[aria-checked=true\] span\{transform:translateX\(20px\)\}/)
  assert.match(css, /\.ccg-root \.ccg-fbSwitch,[^{]*\{[^}]*width:44px;height:24px;[^}]*border-radius:3px/, 'all setting switches use the rectangular geometry')
  assert.match(css, /\.ccg-root \.ccg-fbSwitch span,[^{]*\{[^}]*width:18px;height:18px;[^}]*border-radius:2px/, 'switch thumbs stay rectangular')
  assert.match(componentsSource, /function ComposerQuotaPill\(props\)/)
  assert.match(componentsSource, /'data-ccg-composer-quota': true/)
  assert.match(componentsSource, /status\.hasKey !== true \|\| report === undefined\) return null/)
  assert.match(componentsSource, /function CommandCodeMark\(props\)/)
  assert.match(componentsSource, /M5\.16 8\.25 8\.34 12l-3\.18 3\.75/, 'inline brand mark is the prompt-plus-quota-rails relay')
  assert.match(componentsSource, /\{ x: 10\.97, y: 7\.31, width: 8\.81, height: 2\.25, rx: 1\.125, fill: 'currentColor'/)
  assert.doesNotMatch(componentsSource, /M12\.5 16\.5H18/, 'the generic old prompt-caret glyph is gone')
  assert.match(componentsSource, /function ComposerQuotaPreference\(props\)/)
  assert.match(componentsSource, /'data-ccg-composer-quota-pref': true/)
  assert.match(componentsSource, /composerCardApplyFailed/)
  assert.match(componentsSource, /const visible = state\.fields\?\.showComposerQuota !== false/)
  assert.match(componentsSource, /if \(visible && typeof actions\.refreshStatus === 'function'\)/)
  assert.match(componentsSource, /if \(visible && status\?\.hasKey === true && typeof actions\.refreshUsage === 'function'\)/)
  assert.match(componentsSource, /if \(!visible \|\| status === undefined/)
  assert.match(componentsSource, /function ComposerQuotaStyleChooser\(props\)/)
  assert.match(componentsSource, /COMPOSER_QUOTA_STYLES\.map/)
  assert.match(componentsSource, /ccg-dockQuota--\$\{style\}/)
  assert.match(componentsSource, /ccg-dockQuotaMeterFill ccg-dockQuotaMeterFill--\$\{key\}/)
  assert.match(componentsSource, /ccg-dockQuotaChip ccg-dockQuotaChip--\$\{key\}/)
  assert.match(componentsSource, /function ComposerQuotaReading\(props\)/)
  assert.match(componentsSource, /className: 'ccg-dockQuotaRoot'/)
  assert.match(componentsSource, /'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open \? panelId : undefined/)
  assert.match(componentsSource, /popover: 'auto', 'data-open': 'true', 'data-ccg-composer-quota-details': true/)
  assert.match(componentsSource, /role: 'dialog', 'aria-labelledby': titleId, tabIndex: -1/)
  assert.match(componentsSource, /typeof panel\.showPopover === 'function'/)
  assert.match(componentsSource, /'data-ccg-composer-detail-window': item\.key, 'data-known': item\.known/)
  assert.match(componentsSource, /'data-ccg-composer-detail-percent': item\.key/)
  assert.match(componentsSource, /t\.usageWindowDetail\(t\.credits\(formatCredits\(window\.used\)\), t\.credits\(formatCredits\(window\.cap\)\)\)/)
  assert.match(componentsSource, /t\.usageMonthlyDetail\(t\.credits\(formatCredits\(monthly\.remaining\)\), t\.credits\(formatCredits\(monthly\.used\)\)\)/)
  assert.match(componentsSource, /className: 'ccg-dockQuotaDetailsRefresh', disabled: busy/)
  assert.match(componentsSource, /'data-ccg-composer-detail-updated': fetchedStale \? 'stale' : 'fresh'/)
  assert.doesNotMatch(componentsSource, /menuitemradio|data-ccg-composer-menu-style|ccg-dockQuotaMenu|chooseStyle/, 'the dock details never offer style selection; that stays in Personalization')
  assert.doesNotMatch(css, /\.ccg-dockQuotaMenu/, 'the retired mini style-menu skin is removed')
  assert.match(componentsSource, /className: 'ccg-composerStyleGrid', role: 'radiogroup', 'aria-label': t\.composerStyleTitle/)
  assert.match(componentsSource, /'data-ccg-composer-style-option': id/)
  assert.match(componentsSource, /className: 'ccg-composerStyleStage', 'aria-hidden': 'true'/)
  assert.match(componentsSource, /ccg-composerPreviewSample ccg-dockQuota ccg-dockQuota--\$\{id\}/)
  assert.match(css, /\.ccg-dockQuotaDetails\[popover\]\{[^}]*position:fixed[^}]*z-index:1200/)
  assert.match(css, /\.ccg-dockQuotaDetailTrack\{[^}]*height:4px[^}]*overflow:hidden/)
  assert.match(css, /\.ccg-dockQuotaDetailFillOver\{background:var\(--dsw-alias-state-error-primary/)
  assert.match(css, /\.ccg-root \.ccg-composerStyleGrid\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
  assert.match(css, /\.ccg-root \.ccg-composerStyleStage\{[^}]*border:1px dashed var\(--border\)/)
  assert.match(componentsSource, /function SetupGuide\(props\)/)
  assert.match(componentsSource, /'data-ccg-setup': 'steps'/)
  assert.match(componentsSource, /'data-ccg-setup': 'ready'/)
  assert.doesNotMatch(componentsSource, /function OnboardingGuide\(props\)/)
  assert.doesNotMatch(componentsSource, /ccg-sideQuotaRefresh/, 'the sidebar quota header has no manual refresh control')
  assert.doesNotMatch(css, /\.ccg-sideQuotaRefresh|ccg-side-spin/, 'refresh control styles are removed with the button')
  assert.match(css, /\.ccg-dockQuota\{[^}]*font-size:calc\(var\(--dsh-content-font-size-secondary,13px\) - 1px\)/)
  assert.match(css, /\.ccg-dockQuotaText\{[^}]*overflow:hidden;text-overflow:ellipsis/)
  assert.match(componentsSource, /title: hasHint \? hint : undefined/, 'option explanations moved into tooltips')
  assert.doesNotMatch(componentsSource, /describedBy: hasHint \? hintId : undefined/, 'switches no longer carry an explanatory paragraph')
  assert.doesNotMatch(componentsSource, /typeof t\.consoleSubtitle === 'string' && t\.consoleSubtitle\.trim\(\) !== ''/)
  assert.match(controllerSource, /const subtitle = typeof t\.consoleSubtitle === 'string' \? t\.consoleSubtitle\.trim\(\) : ''/)
  assert.match(controllerSource, /const loadAccountUsage = \(\) => \{/)
  assert.match(controllerSource, /if \(accountUsagePending\) return accountUsagePending/)
  assert.match(controllerSource, /current\.phase === 'ready' && current\.report !== null && Date\.now\(\) - current\.at < 60_000/)
  assert.match(controllerSource, /const modelsInView = props\.pageView === undefined \|\| view === 'models'/)
  assert.match(controllerSource, /\['models', 'account', 'settings'\]\.includes\(store\.getSnapshot\(\)\.view\)/)
  assert.match(controllerSource, /showComposerQuota: true/)
  assert.match(controllerSource, /showComposerQuota: value\.showComposerQuota !== false/)
  assert.match(controllerSource, /const setComposerQuotaVisible = async \(visible\) => \{/)
  assert.match(controllerSource, /write\('set', 'showComposerQuota', next\)/)
  assert.match(controllerSource, /composerQuota: 'appearance'/)
  assert.match(controllerSource, /section\('composerQuota', t\.composerCardTitle/)
  assert.match(controllerSource, /composerQuotaVisible: mainState\.fields\?\.showComposerQuota !== false/)
  assert.match(controllerSource, /const setComposerQuotaStyle = async \(style\) => \{/)
  assert.match(controllerSource, /write\('set', 'composerQuotaStyle', next\)/)
  assert.match(controllerSource, /h\(ComposerQuotaStyleChooser, \{/)
  assert.match(controllerSource, /const completeOnboarding = async \(\) => \{/)
  assert.match(controllerSource, /const guideOpen = workspace && \(guideOverride === null \? !onboardingDone : guideOverride\)/)
      assert.match(controllerSource, /h\(Button, \{ variant: 'ghost', 'data-ccg-guide-trigger': true, onClick: \(\) => \{ navigate\('overview'\); setGuideOverride\(true\) \} \}, t\.onboardingOpen\)/)
  assert.doesNotMatch(css, /\.ccg-styleTag/, 'removed visual prose leaves no dead style hook')
  assert.match(css, /\.ccg-sideQuotaRings\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
  assert.match(css, /\.ccg-sideQuotaColumns\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
  assert.doesNotMatch(css, /\.ccg-sideQuotaFoot/, 'legacy usage-details footer styles are removed')
})

test('model editor numeric fields align with text/select fields and the mini model name can wrap', () => {
  assert.match(rule('.ccg-root .ccg-modelEditorGrid > .ccg-numberField,'),
    /display:flex;flex-direction:column;align-items:stretch;gap:6px/)
  assert.match(rule('.ccg-root .ccg-modelEditorGrid > .ccg-numberField .ccg-numberLabel,'),
    /flex-direction:column;align-items:stretch;gap:6px/)
  assert.match(rule('.ccg-root .ccg-modelEditorGrid > .ccg-numberField .ccg-numberInput,'),
    /width:100%;min-width:0;height:36px/)
  assert.match(rule('.ccg-dockQuotaEstimateMain{'), /flex-direction:column/)
  assert.match(rule('.ccg-dockQuotaEstimateModel{'), /overflow-wrap:anywhere;white-space:normal/)
  assert.match(rule('.ccg-root .ccg-cardHeadStack,'), /flex-direction:column;align-items:stretch;gap:6px/)
  assert.match(rule('.ccg-root .ccg-cardMetaRow,'), /display:flex;align-items:center;flex-wrap:wrap/)
  assert.match(css, /\.ccg-root \.ccg-step-active,\.ccg-console \.ccg-step-active\{border-color:var\(--foreground\);background:var\(--card\)\}/)
  assert.match(css, /\.ccg-root \.ccg-noticeGrid,\.ccg-console \.ccg-noticeGrid\{display:grid;grid-template-columns:minmax\(0,1\.06fr\) minmax\(0,\.94fr\)/)
  assert.match(css, /\.ccg-root \.ccg-privacyRow,\.ccg-console \.ccg-privacyRow\{[^}]*width:100%[^}]*padding:20px 0/)
})

test('plugin icon carries the command-to-quota relay identity in native PNG and SVG forms', () => {
  const png = readFileSync(new URL('../assets/logo-native.png', import.meta.url))
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16), 256, 'native plugin icon width')
  assert.equal(png.readUInt32BE(20), 256, 'native plugin icon height')
  assert.equal(png[25], 6, 'RGBA tile keeps transparent corners and full alpha inside')
  assert.ok(png.length > 20000 && png.length < 80000, 'high-resolution anti-aliased icon rather than the retired tiny glyph')
  const svg = readFileSync(new URL('../assets/logo-native.svg', import.meta.url), 'utf8')
  assert.match(svg, /viewBox="0 0 256 256"/)
  assert.match(svg, /prompt chevron feeding three ascending quota rails/)
  assert.match(svg, /id="rail-five"[\s\S]*#93f4da/)
  assert.match(svg, /id="rail-week"[\s\S]*#c9b7ff/)
  assert.match(svg, /id="rail-month"[\s\S]*#ffc2a1/)
  assert.match(svg, /stroke="#f7f6f1"/, 'ivory prompt chevron')
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.icon, './assets/logo-native.png')
  assert.equal(pkg.exports['./icon'], './assets/logo-native.png')
})

test('settings use square switches and square choice bars while generated pi-ai provider rows stay visible', () => {
  assert.match(rule('.ccg-root .ccg-settingSwitch{'), /align-items:center;gap:16px;padding:14px 0/)
  assert.match(rule('.ccg-root .ccg-settingSwitchCompact{'), /align-items:center;gap:8px;padding:0/)
  assert.match(css, /\.ccg-root \.ccg-fbSwitch,[^{]*\{[^}]*width:44px;height:24px;[^}]*border-radius:3px/, 'all switches stay square')
  assert.match(css, /\.ccg-root \.ccg-fbSwitch span,[^{]*\{[^}]*width:18px;height:18px;[^}]*border-radius:2px/, 'switch thumbs stay square')
  assert.doesNotMatch(source, /ccg-switch \[role=switch\]:not\(\.ccg-squareSwitch\)\{[^}]*border-radius:999px/, 'the pill override is gone')
  assert.match(source, /\.ccg-root \.ccg-choiceBar \.ccg-choiceBarItem,\.ccg-console[^{]*\{[^}]*flex:1 1 0;min-width:52px;min-height:38px/)
  assert.match(source, /\.ccg-choiceBar\{[^}]*border-radius:2px/)
  assert.match(source, /ccg-choiceBarItem\[aria-checked=true\][^{]*\{[^}]*box-shadow:inset 0 0 0 1px var\(--foreground\)/)
  assert.match(source, /li\[class\*="rowCard"\]:has\(button\[aria-label\*="commandcode-pool-acct-"\].*display:none!important/)
  assert.match(source, /body\.ccg-multi-account-active \[data-model-menu\][\s\S]*?commandcode-pool/)
  assert.doesNotMatch(source, /li\[class\*="rowCard"\]:has\(button\[aria-label\*="\(commandcode-\/"\]\)\{display:none/)
})
