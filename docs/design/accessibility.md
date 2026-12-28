# Accessibility audit — post-0.15 progress

Status: **automated accessible-name and focus-style regression checks added on
post-0.15 main; not part of the shipped 0.15.0 release.** This is an
audit-driven safety net, not a full WCAG conformance certification.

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
  - zoom/reflow/text-spacing probes now cover **720px (≈200% zoom)** and
    **320px (WCAG 1.4.10 reflow target)** viewports plus **WCAG 1.4.12 text
    spacing** overrides at 1440px: overview 15 controls / models 29 controls,
    0 controls outside the viewport, 0 clipped text elements, and no
    page-level horizontal scroll in either theme (raw measurements in
    `assets/workspace-0.15-main/<theme>/reflow-<theme>.json`).
- Existing DOM tests continue to cover roving tab focus, Home/End/Arrow keys,
  dialog keyboard navigation and explicit button/field labels; these new
  checks catch unnamed controls across whole views rather than one query at a
  time.

## What the audit observed

- Main management controls (including icon-only controls with title/label
  fallbacks) already expose accessible names through text, `aria-label` or
  title/CSS-associated labels; no UI code change was needed for the audited
  views.
- Onboarding already keeps initial focus and step focus in the dialog; no
  focus-containment defect appeared in the four-step walk.
- Primary interactive primitives already have visible focus styling in the
  generated CSS; inputs intentionally replace the outline with a border-color
  focus cue, while buttons/tabs/switches/checkboxes keep an outline.

## Still missing / limits

- No full automated WCAG audit (for example axe-core); real rendered contrast
  measurements exist for dark and light themes and 145 samples per theme
  (see visual-verification), not for arbitrary custom themes/tokens.
- No real screen-reader (NVDA/VoiceOver/TalkBack) pass. Browser zoom,
  320px reflow and text-spacing now have real-DOM probes in both themes,
  but they cover the overview/models plugin views and do not replace a full
  manual accessibility pass or axe-core scan.
- The accessible-name audit skips CSS `display:none` content only where
  jsdom/RTL role queries exclude it; it is not a layout engine and does not
  detect visual overlap, off-screen focus, or reading-order defects.
- No keyboard end-to-end test of every action (the four-step onboarding and
  tab navigation are covered; full destructive flows are not).
- The audit is UI-side only; terminal TUI accessibility (screen reader
  behaviour, colour-independent output) has not been assessed.
