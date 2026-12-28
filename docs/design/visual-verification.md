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
$env:VERIFY_DESIGN = '1'
$env:VERIFY_THEME = 'dark'   # then 'light'
$env:VERIFY_DESIGN_DIR = 'scratch/verify-host-design-0.15/dark'
node scripts/verify-host.mjs --keep
```

## Results

- **Host smoke**: dark run **61 checks passed**; light run **61 checks passed**.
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
- **Design-breakpoint screenshots**: overview and models pages at viewport
  widths 330, 390, 480 and 760 in both dark and light themes.
- **Archived evidence** (current main, post-0.15):
  - `assets/workspace-0.15-main/dark/` and `light/` each contain:
    - `settings-overview-{330,390,480,760}.png`
    - `settings-models-{330,390,480,760}.png`
    - `contrast-<theme>.json`
    - `keyboard-<theme>.json`
    - `busy-button-<theme>.json`
  - 22 files total, 923,820 bytes.

## What this evidence is not

- Not a v0.15.0 release artifact: the frozen release predates post-0.15 main
  changes (including range filters/TUI/etc.). README labels this subsection
  explicitly as **current main, not in v0.15.0 tag**.
- No video recording. Android/dsh-go real-device evidence is recorded
  separately in [android-verification.md](android-verification.md) (vivo
  V2324A / Android 17 / dsh-go 2.3.3); that evidence does not include a real
  API key.
- Screenshots show loopback fixture data, not a real subscriber account or
  production credentials.
- Still no real screen-reader pass, browser zoom/reflow text-spacing test, or
  axe-core full WCAG scan; contrast/keyboard evidence covers the rendered
  plugin surfaces exercised by verify-host.
- Still no onboarding completion-rate metric (no telemetry) and no dsh-market
  directory update in this round.
