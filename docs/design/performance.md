# Client bundle, lazy-loading and power audit — post-0.15 progress

Status: **measured budgets and regression checks added on post-0.15 main; not
part of the shipped 0.15.0 release.** These are local static/runtime fixture
measurements, not real-device battery or real-browser field profiling.

## Measurements (2026-12-28, current tree)

| Artifact | Raw | gzip |
| --- | --- | --- |
| `lib/client.js` browser bundle | 655,289 bytes | 148,855 bytes |
| Generated client CSS (`meta().stylesheets['client.css']`) | 146,317 chars/bytes | 20,934 bytes |

`npm pack --dry-run` on this tree produces `dsh-commandcode-0.15.0.tgz` at
2,241,349 bytes; 1,636,592 bytes of that are the 26 archived current-main visual
verification PNG/JSON files under `assets/workspace-0.15-main/` (not browser
runtime code). The runtime browser bundle remains 655,289 bytes.

Regression budgets asserted in `tests/client.test.mjs`:

- client bundle raw ≤ 665,000 bytes, gzip ≤ 152,000 bytes;
- generated CSS ≤ 155,000 bytes, gzip ≤ 23,000 bytes;
- the browser artifact must not include server-only entry points/strings:
  terminal TUI heading, `createAccountPool`, `createMultiAccountRouter`,
  `diagnoseModel`, `fetchUsageReport`, `createGoRuntime`;
- the browser bundle must contain no `require("node:...")` Node built-in.

The bundle remains DSH's lazy-CJS `window.__ModuleLoader__.load` registration
inside a single IIFE; the existing bundle-shape tests still ensure one
registration per evaluation and host-owned stylesheet insertion.

## Lazy loading and polling already verified

Existing `tests/client.dom-ui.test.mjs` tests under
`real React DOM: lazy, visible-only polling` verify:

- usage is fetched/refreshed by its panel cadence only while visible;
- routine management polling does not reread `/describe` status;
- both usage and management cadences stop when `document.hidden` is true and
  resume when visible again;
- the cadence remains alive when the first matching host node is hidden and a
  later one is visible;
- timers call `unref()` where available, so timers do not keep a Node process
  alive on their own;
- model rows are built only when the Models view is active
  (`modelsInView` gating), not in every hidden pane;
- the client honours `prefers-reduced-motion: reduce` for its animated
  dashboard rules;
- `tests/tui.test.mjs`/build checks keep the standalone TUI as a Node bin
  (`lib/tui.js`), not part of the browser client bundle.

## What is still missing / not measured

- No JavaScript minifier/code splitting is applied; the bundle is readable
  unminified source, and budgets are headroom guards rather than a size
  optimization. Adding a minifier would need a pinned dev dependency and a
  reproducible build.
- Management sections are still mounted in the DOM and hidden by the `hidden`
  attribute when another page is active; only model rows/data and polling are
  view-gated. Fully unmounting hidden sections or splitting per-tab modules
  has not been implemented.
- No real Chrome/Lighthouse TTI, INP, LCP, long-task or memory profile is
  recorded; the DOM tests use jsdom, not a layout/render benchmark.
  (Real DSH + headless Chrome *functional/visual* host smoke was run for dark
  and light themes: 65 checks each, including 720px/320px reflow, 1440px
  WCAG text-spacing probes and axe-core 4.14.1 five-view scans, no uncaught browser runtime errors; see
  [visual-verification](visual-verification.md). This still does not measure
  TTI/INP/LCP/memory or battery.)
- No real-device/Android/desktop battery, wake-lock, CPU or network-energy
  measurement is available in this environment; the power assessment is
  limited to visibility gating, timer cadence/unref and reduced-motion rules.
- No size/perf trend dashboard in CI beyond the failing budget thresholds and
  the existing packed-host smoke tests.
