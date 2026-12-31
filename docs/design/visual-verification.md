# Real DSH + headless Chrome visual verification (post-0.15 main)

Status: **real rendered-host verification evidence for post-0.15 `main`, not
part of the frozen 0.15.0 tag/release.** Runs use an isolated disposable DSH
profile, linked current checkout, loopback fixture upstream and no real API
key/model request.

## How it was run

`scripts/verify-host.mjs` boots the installed `dsh web` (0.4.0-rc.1 runtime on
this machine) in a disposable profile, opens the real Web UI in headless
Chrome over CDP, drives the actual plugin DOM, and captures design evidence:

```powershell
npm install                    # installs axe-core (4.14.1 at time of run) as a devDependency; runtime deps unchanged
$env:VERIFY_DESIGN = '1'
$env:VERIFY_THEME = 'dark'   # then 'light'
$env:VERIFY_DESIGN_DIR = 'scratch/verify-host-design-a11y/dark'
node scripts/verify-host.mjs --keep
```

The run writes `axe-<theme>.json` into `VERIFY_DESIGN_DIR`; the two axe files
archived under `assets/workspace-0.15-main/<theme>/` are copied from these
runs (existing screenshots/JSON were not regenerated or overwritten).

## Results

- **Host smoke**: dark run **65 checks passed**; light run **65 checks passed**
  (the original 63 plus axe bundle load and the axe gate).
  No uncaught browser runtime errors; only loopback fixture traffic.
- **Computed text contrast in the real rendered DOM**:
  - dark: 145 samples checked (overview 41, segmented 10, gauge 11, models 14,
    settings 21, appearance 36, sidebarRings 6, sidebarColumns 6), **0 failed**;
    visible sample ratios: hint 6.91:1 / 7.76:1, card title 19.06:1, weak text
    7.76:1 (WCAG AA thresholds applied per size/weight).
  - light: same 145 samples, **0 failed**; hint 4.83:1, card title 19.9:1,
    weak text 4.83:1, emphasis 19.9:1.
- **Keyboard walk in real DOM**: reaches 8 named visible plugin controls with
  focus-visible and 2px solid focus rings; no ring failures. (The saved walk
  includes one non-plugin stop; 8 plugin stops named.)
- **Busy button width stability**: 98px → 98px → 98px before/during/after
  loading, with spinner/ARIA busy feedback.
- **Zoom, reflow and text spacing** (new real-DOM probes, both themes):
  - 720px CSS viewport (approximating 200% zoom on a 1440px page) and 320px
    CSS viewport (WCAG 1.4.10 target, equivalent to 400% zoom on 1280px):
    overview 15 controls, models 29 controls, **0 controls outside the
    viewport**, **0 clipped text elements**, document scrollWidth equal to the
    viewport width, **0 page-level horizontal scroll**.
  - 1440px with WCAG 1.4.12 text spacing overrides on every `.ccg-root`
    (`line-height:1.5`, `letter-spacing:0.12em`, `word-spacing:0.16em`,
    paragraph margin `2em`): same 15/29 controls, **0 outside, 0 clipped, no
    horizontal page scroll**.
  - Plugin roots report a small internal `scrollWidth - clientWidth` delta of
    4px on some views; root bounds stay inside the viewport and no content is
    clipped. Recorded verbatim in `reflow-<theme>.json` rather than hidden.
- **axe-core WCAG scan** (new real-DOM probe, both themes):
  - axe-core 4.14.1 (devDependency only; browser bundle injected into the
    same isolated headless page) ran against `.ccg-workspace` after activating
    each of the five management views: overview, models, usage & alerts
    (`account`), settings, appearance, at 1440×1000.
  - Rule set: axe-core default-enabled rules plus the WCAG 2.2 AA rule
    `target-size` (disabled by default in 4.14.1, enabled explicitly with
    `axe.configure`). **63 of 70** A/AA-tagged rules executed per view (90 rule
    results per view including best-practice rules); the 7 not run are 2
    deprecated, 4 experimental, and the page-level `bypass` rule (skipped by
    axe for element-scoped contexts). Recorded under `wcagRules.notRun`.
  - Result (identical in dark and light): **0 WCAG A/AA violations, 0
    serious/critical violations and 0 violations of any rule** across the five
    views in the 2026-12-29 real-host re-scan (65 checks passed per theme).
    The first scan had 6 best-practice rule results / 8 nodes per theme —
    `aria-allowed-role` (minor, 3 nodes on overview) and `heading-order`
    (moderate, 1 node on each view); both were fixed in `src/client`
    (workspace heading levels h3/h4, quota tiles as `div[role="group"]`) and
    now pass.
  - `target-size` executed on every view (22/25/20/26/23 pass nodes for
    overview/models/account/settings/appearance). Passing rule nodes total
    **1643 per theme** (339/339/277/318/370 per view).
  - `color-contrast`: **0 violations, 71 passing nodes, 270 incomplete nodes
    per theme** (overview 53, models 55, account 57, settings 36,
    appearance 69). Incomplete reasons: `bgOverlap` 227, `pseudoContent` 30,
    `nonBmp` 7, `shortTextContent` 5, `emptyValue` 1. `incomplete` is not a
    pass: axe could not resolve the effective background for those nodes, so
    the 145-sample computed contrast probe above remains the contrast evidence.
- **Design-breakpoint screenshots**: overview and models pages at viewport
  widths 330, 390, 480 and 760 in both dark and light themes.
- **Archived evidence** (current main, post-0.15):
  - `assets/workspace-0.15-main/dark/` and `light/` each contain:
    - `settings-overview-{330,390,480,760}.png`
    - `settings-models-{330,390,480,760}.png`
    - `contrast-<theme>.json`
    - `keyboard-<theme>.json`
    - `busy-button-<theme>.json`
    - `reflow-<theme>.json`
    - `axe-dark.json` / `axe-light.json` (one file per theme folder; the
      axe-core 4.14.1 report)
  - 26 files total, 1,620,910 bytes (dark 13 files / 811,141 bytes; light
    13 files / 809,769 bytes). The two `axe-<theme>.json` files are the
    2026-12-29 re-scan results (0 violations of any rule).

## What this evidence is not

- Not a v0.15.0 release artifact: the frozen release predates post-0.15 main
  changes (including range filters/TUI/etc.). README labels this subsection
  explicitly as **current main, not in v0.15.0 tag**.
- No Web-host video recording is part of this 0.15-main evidence set (a separate
  Web-host walkthrough video was recorded on 2026-12-29; see below).
  Android/dsh-go real-device screenshots and a 19.793 s screen recording are
  archived separately in
  [android-verification.md](android-verification.md) (vivo V2324A / Android
  17 / dsh-go 2.3.3). A later real-key follow-up verified save/refresh/usage
  and restart persistence on device; raw screenshots from that follow-up are
  not archived (privacy), as noted in that document.
- Screenshots show loopback fixture data, not a real subscriber account or
  production credentials.
- The axe scan is automated WCAG A/AA rule coverage, not a WCAG conformance
  certification: 7 of 70 A/AA-tagged rules did not run (2 deprecated,
  4 experimental, page-level `bypass`), AAA rules were not scanned, and manual
  checks remain. axe's `color-contrast` rule returned 270 incomplete nodes per
  theme (`bgOverlap` etc., not a pass), so contrast relies on the computed
  145-sample probe, not an axe pass. Coverage is limited to the
  `.ccg-workspace` management views at 1440×1000 in dark/light; DSH host
  chrome, sidebar quota card, composer mini usage, onboarding dialog, DSH
  settings dialog and other themes were not scanned by axe.
- Still no real screen-reader pass (NVDA / VoiceOver / TalkBack); it needs a
  physical device or a human tester and cannot be automated.
- No onboarding completion-rate metric (no telemetry) and no dsh-market
  directory update in this round. Android 0.15 real-device evidence was not
  overwritten by the accessibility work. A Web-host walkthrough video was
  recorded separately on 2026-12-29 (see the section below).

## Web host walkthrough video

`scripts/record-web-video.mjs` records the real DSH **Web** management workspace
(not Android/dsh-go, not DSH Desktop) in a disposable `DSH_HOME` with a linked
checkout, a loopback fixture upstream (no real key, account or browser profile),
real headless Chrome over CDP and an ffmpeg H.264 encode:

```powershell
node scripts/record-web-video.mjs   # optional: --theme light --out <dir> --fps 30 --dsf 2 --keep
```

Result (0.17.0, dark theme, 2026-12-31, DSF 2):

- `assets/workspace-0.17-web-video/web-host-management-walkthrough.mp4` —
  3,940,104 bytes, 50.0 s, 2880×1800, H.264 High, 30/1 fps, 1500 sampled
  frames, no audio stream; SHA-256
  `5699759f9bd56c9631da6f1bd8931576f081c9fd738ed21e2823f8269844472a`.
- `assets/workspace-0.17-web-video/observations.json` — environment (DSH
  0.4.1-alpha.1, linked `@plocr/dsh-commandcode@0.17.0`, Chrome 159, ffmpeg
  9.0.2, gitHead `2c990cc`), CSS viewport 1440×900 at deviceScaleFactor 2
  (2880×1800 frames), fixture description, per-view walk timestamps with
  `atMs`, pointer interactions, telemetry summary (2552 events: 2501 move,
  15 click, 36 wheel), runtime exceptions 0, console errors 0.
- `assets/workspace-0.17-web-video/telemetry.json` — ~60Hz pointer samples plus
  click and wheel events in physical-frame pixels and normalized CSS-viewport
  coordinates (`nx`/`ny`), for post-record cursor tracking and camera moves.
- Views walked: setup@0.2s (inline 开始使用 checklist, collapsed with
  稍后继续), overview(terminal)@4.9s, models@7.5s, account@11s,
  account/notifications@15.7s, accounts (multi-account selector opened)@18.5s,
  settings@22.8s, appearance@28.1s, overview(segmented)@33s,
  overview(gauge)@40s, overview(terminal)@47s.
- HiDPI capture note: Chrome must be launched with
  `--force-device-scale-factor=2 --window-size=2880,1800`; with
  `--force-device-scale-factor=1`, `Page.startScreencast` still returns
  1440×900 frames even if the CDP viewport override sets DSF 2.

Result (0.16.0, dark theme, 2026-12-29):

- `assets/workspace-0.16-web-video/web-host-management-walkthrough.mp4` —
  2,007,201 bytes, 37.333 s, 1440×900, H.264 High, 15/1 fps, 560 sampled
  frames, no audio stream; SHA-256
  `4f34dd71b70e721579c731ba8f7ac03860c51fa93a2a07652e370c4ba3367897`.
- `assets/workspace-0.16-web-video/observations.json` — environment (DSH
  0.4.0-rc.1, linked `@plocr/dsh-commandcode@0.16.0`, Chrome 159, ffmpeg 9.0.2,
  gitHead `8d3a7b2`), fixture description, per-view walk timestamps, pointer
  interactions, dashboard styles observed (`terminal`, `segmented`, `gauge`),
  runtime exceptions 0, console errors 0.
- Views walked: overview(terminal)@0.2s, models@4.3s, account@7.7s,
  settings@11.3s, appearance@16.4s, overview(segmented)@20.9s,
  overview(gauge)@27.7s, overview(terminal)@34.4s.
- Runs cleanly after the scoped-package client-module id fix (registration id
  `@plocr/dsh-commandcode`, matching the boot entry id); the script's combined
  workspace selector and the overview marker order were corrected to match the
  real DOM.
