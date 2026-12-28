# Accessibility audit — post-0.15 progress

Status: **automated accessible-name, focus-style, computed-contrast and
axe-core rule checks added on post-0.15 main; not part of the shipped 0.15.0
release.** This is an audit-driven safety net, not a full WCAG conformance
certification.

## Implemented checks

- `tests/client.dom-ui.test.mjs` — `accessibleNameViolations(view)`:
  - collects visible native/ARIA interactive controls for roles button, link,
    tab, checkbox, combobox, textbox, radio, spinbutton, switch, plus native
    inputs/selects/textareas/buttons/links;
  - skips `hidden`, `aria-hidden="true"`, nested under `aria-hidden`, and
    `input[type=hidden]`;
  - computes each control's accessible name with `dom-accessibility-api`
    (`computeAccessibleName`, W3C accname implementation) and reports any
    empty name.
- Management page audit:
  - mounts the real React DOM fixture and visits 概览 / 模型 / 用量与提醒 /
    设置 / 个性化;
  - asserts every visible interactive control on every view has a non-empty
    accessible name. The audit currently finds **zero violations**.
- Onboarding dialog audit:
  - mounts the fresh-profile tutorial and walks all four steps via keyboard
    ArrowRight;
  - asserts initial keyboard focus is on the dialog, focus remains contained
    inside the dialog on each step, and every visible interactive control has
    an accessible name. The audit currently finds **zero violations**.
- `tests/client.test.mjs` — focus-style coverage:
  - asserts generated client CSS contains `:focus-visible` rules for primary
    buttons, icon buttons, text inputs, selects, textareas, checkboxes, page
    tabs, section tabs, switches, disclosures, model list, pill buttons and
    onboarding dialog/skip controls;
  - asserts a `prefers-reduced-motion: reduce` rule exists.
- Real DSH + headless Chrome design probe (`scripts/verify-host.mjs` with
  `VERIFY_DESIGN=1`, dark and light):
  - computed contrast on **145 rendered text samples per theme**, **0 failed**
    WCAG AA checks (details in [visual-verification](visual-verification.md));
  - keyboard walk reaches 8 named visible plugin controls and sees 2px solid
    focus rings on all; no ring failures;
  - busy-state button width remains 98px before/during/after loading.
  - zoom/reflow/text-spacing probes cover **720px (≈200% zoom)** and
    **320px (WCAG 1.4.10 reflow target)** viewports plus **WCAG 1.4.12 text
    spacing** overrides at 1440px: overview 15 controls / models 29 controls,
    0 controls outside the viewport, 0 clipped text elements, and no
    page-level horizontal scroll in either theme (raw measurements in
    `assets/workspace-0.15-main/<theme>/reflow-<theme>.json`).
  - **axe-core 4.14.1 real-host scan** (new): axe-core is installed as a
    devDependency only (`npm install`; runtime dependencies are unchanged).
    The isolated headless page evaluates `axe.min.js` and runs axe against the
    real `.ccg-workspace` after activating each of the five management views:
    overview / models / account (用量与提醒) / settings / appearance, at
    1440×1000 in both dark and light themes. `verify-host` now performs
    **65 checks per theme** (the previous 63 plus axe bundle load and the axe
    gate).
    - Rule selection: axe-core's default-enabled rules plus the WCAG 2.2 AA
      rule `target-size` (disabled by default in axe-core 4.14.1, explicitly
      enabled with `axe.configure`). **63 of the 70** WCAG 2.0/2.1/2.2 A/AA-
      tagged rules run per view (90 rule results per view including
      best-practice rules). The 7 not run are recorded in
      `wcagRules.notRun`: 2 deprecated (`aria-roledescription`,
      `audio-caption`), 4 experimental (`css-orientation-lock`, `p-as-heading`,
      `table-fake-caption`, `td-has-header`), and the page-level `bypass` rule
      that axe skips for element-scoped contexts.
    - WCAG result: **0 WCAG A/AA violations** (0 rules / 0 nodes) and **0
      serious/critical violations** of any rule across the 5 views in each
      theme. `target-size` executed on every view (22/25/20/26/23 pass nodes
      for overview/models/account/settings/appearance; 0 violations).
    - Best-practice advisories: **0 violations of any rule** in the
      2026-12-29 real-host re-scan (dark and light; 65 checks passed per
      theme). The first scan had 6 best-practice rule results / 8 nodes per
      theme — `aria-allowed-role` (minor, 3 nodes on overview:
      `<article role="group">` gauge tiles) and `heading-order` (moderate,
      1 node on each view: `<h4>` card titles after the `<h2>` console title).
      `src/client` was fixed (workspace cards/sections follow the host
      heading level h3/h4; quota tiles are `div[role="group"]`) and both
      rules now pass. The archived `axe-<theme>.json` files are from this
      re-scan.
    - `color-contrast` rule: **0 violations, 71 passing nodes and 270
      incomplete nodes per theme** (overview 53, models 55, account 57,
      settings 36, appearance 69). axe marks them incomplete (not pass) with
      reasons `bgOverlap` (227), `pseudoContent` (30), `nonBmp` (7),
      `shortTextContent` (5), `emptyValue` (1); it cannot resolve the effective
      background for those nodes. Contrast evidence therefore remains the
      computed 145-sample probe above, not an axe pass.
    - Passing rule nodes: **1643 per theme** — per view 339 / 339 / 277 / 318 /
      370 for overview / models / account / settings / appearance.
    - Archived: `assets/workspace-0.15-main/dark/axe-dark.json` and
      `assets/workspace-0.15-main/light/axe-light.json` (full violations,
      incomplete nodes with axe reason data, summarized passes, inapplicable
      rule ids, executed rule ids and WCAG rule coverage). No credentials or
      session tokens are written.
    - Fail-closed gate in `verify-host.mjs`: the run fails if axe-core is
      missing, the browser bundle/version does not load, the rendered
      appearance does not match `VERIFY_THEME`, `target-size` did not execute,
      WCAG rule coverage is inconsistent across views, or any WCAG A/AA
      violation / any serious or critical violation is present.
- `tests/accessibility-axe.test.mjs` — static + evidence contract for the axe
  scan: devDependency-only install, WCAG tag-group coverage, verify-host wiring
  (real host, `.ccg-workspace`, five views, `axe-<theme>.json` archive, gate),
  archived dark/light reports (0 WCAG A/AA, 0 serious/critical, observed
  best-practice and incomplete counts, no secret strings), documentation
  claims, and an untouched Android evidence guard (10 PNGs, observations.json,
  MP4 size/SHA-256).

## What the audit observed

- Main management controls (including icon-only controls with title/label
  fallbacks) already expose accessible names through text, `aria-label` or
  title/CSS-associated labels; no UI code change was needed for the audited
  views. The axe run also passes `button-name`, `link-name`, `label`,
  `select-name`, `summary-name`, `aria-progressbar-name`,
  `aria-valid-attr-value`, `aria-hidden-focus`, `nested-interactive`,
  `scrollable-region-focusable` and `target-size` on the rendered views.
- Onboarding already keeps initial focus and step focus in the dialog; no
  focus-containment defect appeared in the four-step walk.
- Primary interactive primitives already have visible focus styling in the
  generated CSS; inputs intentionally replace the outline with a border-color
  focus cue, while buttons/tabs/switches/checkboxes keep an outline.
- The first axe scan's only violations were two best-practice advisories
  (`aria-allowed-role`, `heading-order`, 6 rule results / 8 nodes per theme);
  they were never WCAG 2.0/2.1/2.2 A/AA failures, and after the `src/client`
  fixes the 2026-12-29 re-scan reports **0 violations of any rule** in both
  themes.

## Still missing / limits

- **No real screen-reader pass yet** (NVDA, VoiceOver, TalkBack). This needs a
  physical device or a human tester and cannot be automated or faked by this
  round; the DOM/axe checks do not replace it.
- The axe scan is an automated rule subset, not full WCAG conformance
  certification: 7 of the 70 A/AA-tagged rules were not run (2 deprecated, 4
  experimental, 1 page-level `bypass`), WCAG AAA rules were not scanned, and
  manual success criteria are still required.
- axe scan scope is the `.ccg-workspace` management views (overview, models,
  usage & alerts, settings, appearance) at 1440×1000 in dark and light only.
  It does not scan the DSH host chrome, sidebar quota card, composer mini
  usage, onboarding dialog or DSH settings dialog; the sidebar is covered by
  the computed-contrast probe and the onboarding by the jsdom focus/name test,
  not by axe. Other custom themes/tokens are not measured.
- axe marks 270 text nodes per theme as `color-contrast` incomplete
  (`bgOverlap` etc.); the custom computed contrast audit covers 145 selected
  text samples per theme, not every node. It is not a full visual audit.
- The jsdom accessible-name audit is not a layout engine and does not detect
  visual overlap, off-screen focus, or reading-order defects.
- No keyboard end-to-end test of every action (the four-step onboarding and
  tab navigation are covered; full destructive flows are not).
- The audit is UI-side only; terminal TUI accessibility (screen reader
  behaviour, colour-independent output) has not been assessed.
- Not done in this round: **Web-host video** recording,
  **onboarding completion-rate** measurement (no telemetry exists), and a
  **dsh-market** directory update. Android 0.15 real-device screenshots and
  recording under `assets/android-0.15-verify/` were not overwritten by this
  accessibility work.
