# Command Code for DSH

Command Code for DSH is a third-party plugin for DeepSeek Harness (DSH). It connects a **Command Code** subscription (`GOAT`, `Pro`, or `Max`) to DSH: models published by the plugin appear in DSH's model picker, and model requests are handled by Command Code. It is not an official Command Code or DeepSeek product.

The plugin does not implement a separate model adapter. It writes provider routes through DSH's built-in `llm-pi-ai` integration, and the Command Code API key is kept in DSH's credential store. Plugin settings keep only the credential reference; exported preferences never include the key. Install and upgrade steps are in the [README](../README.en.md).

## Where it appears

Open **Command Code** from the sidebar, or **Settings → Command Code**. The workspace has these pages:

- **Overview** — connection state and the subscription tier (`GOAT`, `Pro`, `Max`), model count, sync status, and setup shortcuts.
- **Models** — search, favorite, hide, and configure models; preview and publish them with **Create / Update** (`创建 / 更新`); run model diagnostics.
- **Usage & alerts** — account quota windows and balances, session token usage, quota and model-change notifications, **ZDR** status/toggle/per-model exceptions, and model diagnostics.
- **Settings** (`设置`) — API key actions, browser authorization, endpoint fields, **host plugin-manager update** (npm), read-only GitHub Releases check, advanced options, and preference export/import.
- **Dashboard** (`仪表盘`) — the dashboard layout and the sidebar and composer quota display preferences.

A first-run **Quick start** (`使用教程`) walkthrough opens on a fresh profile. Step 1 accepts an API key or offers browser authorization directly; the walkthrough can be skipped and reopened from the workspace header.

## What you can do

### Connect an account

- Supply the Command Code API key in Settings or Quick start. It can also come from an environment variable: the default reference is `COMMANDCODE_API_KEY`, and the credential reference is configurable as `targetApiKeyEnv`.
- Settings supports verifying, replacing, and clearing the key. Verification reads the account endpoints and does not run a model.
- **Authorize in browser** (`使用浏览器授权`) obtains a new Command Code API key through Command Code Studio. It does not log you into DSH, and is unnecessary if a working key or environment variable already exists.
- Browser authorization binds a one-time callback to `127.0.0.1` with a random state value, stays valid for 15 minutes, and is held by the host until it completes, expires, or is explicitly cancelled. Leaving Settings does not cancel it; returning resumes the same attempt. A rejected or unreachable key leaves the previous credential untouched.
- If the plugin runs on a remote host, the loopback callback cannot reach that host from your browser. Save the key in that host's DSH or set the environment variable there instead; do not expose the callback port to a LAN or the public internet.

### Publish and configure models

- Select `GOAT`, `Pro`, or `Max` on **Overview**. Tiers are cumulative, and each tier is published to its own provider routes, so switching does not overwrite the routes of another tier unless the old tier is pruned by the configured cleanup behavior.
- The plugin reads the live model list and the official plan catalog. **Models** supports search, favorites, hiding, and per-model context window, output limit, and reasoning preset overrides.
- Reasoning presets are `Off`, `Low`, `Medium`, `High`, and `Max`. Adaptive Claude and GPT‑5.6/6 Responses models receive native `max`; other extended-reasoning models map `Max` to `high` before the request leaves the plugin, so unsupported models are not sent an invalid parameter.
- Auto-sync is on by default. **Create / Update** publishes the selected models and shows added, removed, and changed models before syncing. Generated provider names look like `Command | goat`; protocol channels are AutoSync (OpenAI-compatible chat), Anthropic messages, and Responses, chosen from each model's advertised endpoints.
- Optional private model IDs can be added with `extraIds` on the OpenAI-compatible route. `onlyFavorites` publishes only favorites; `autoEnableNewModels` controls whether newly discovered models are enabled on later syncs.

### Read usage and quota

- Account quota reads cover the 5-hour window, weekly window, monthly allowance, purchased balance, free balance, subscription plan, and period usage totals. Missing or unreadable numbers are shown as unavailable rather than zero.
- Subscription allowance is shown in **credits** (`积分`). Dollar amounts appear only where the upstream reports actual cost, or as estimates derived from the official model price table with a capture date; estimates are not billing statements.
- The **Dashboard** page offers three overview layouts (Terminal meter, Segmented board, Cycle gauges). The sidebar quota card supports Detailed rows, Mini dials, and Compact columns; the composer mini supports inline text, segmented meters, and tinted pills. Each can be hidden independently where offered.
- Clicking the composer mini opens a read-only usage details dialog with per-window percentages, credit amounts and limits, reset countdown, and report time. Stale data is marked; a failed refresh keeps the last good figures and reports the failure.
- Notifications can alert on quota thresholds, low balance, and model changes. Alerts are evaluated locally from account reports and recorded as plugin notifications; they are not pushed to the plugin author.
- Session token and estimated-cost summaries are read-only and aggregate provider-reported counts by model. Prompt text, tool arguments, attachments, and stream chunks are not included in the summary.

### Zero data retention (ZDR)

- ZDR is **off by default** (`zdrEnabled: false`). Configure it under **Usage & alerts → ZDR (zero data retention)**: a status line, a global switch, and per-model exception lines (`model=on` or `provider/model=off`; stored as `zdrModelExceptions`).
- When ZDR is in effect, the plugin adds `x-cmd-zdr: 1` to each inference request for its generated Command Code routes through DSH's `llm-pi-ai/request-headers` waterfall. It is not attached to unrelated providers or to model-discovery requests.
- When the global switch is on, requests also carry the header for models whose ZDR capability is not explicitly declared by the catalog — this follows your explicit global choice. The UI shows only that ZDR is on; it does not claim the model supports ZDR, and the capability remains `unknown`. An explicit `on` exception forces the header; an explicit `off` exception forces it off.
- The model picker shows a `ZDR` badge when ZDR is actually enabled for that model, with the notice “ZDR may cost more; actual unit prices are shown in Studio.”
- If a request is rejected upstream (including HTTP 422), it is **not** automatically retried without `x-cmd-zdr`. The failure is reported; enable ZDR only where you accept its behavior and pricing.
- ZDR relies on the DSH 0.4 `llm-pi-ai/request-headers` extension point; DSH 0.3 hosts have not been verified to provide it. See the [ZDR design note](design/zdr.md).

### Web search and account tool

- The optional `web_search` tool can be backed by the same Command Code account (`/v1/web-search`) instead of a separate search credential. It is **off by default** (`webSearch: false`).
- The `commandcode_usage` tool lets a model read the account summary through the same credential. It is enabled by default (`enableUsageTool: true`).
- Both tools use the Command Code account. Search requests and any resulting usage follow Command Code's terms and limits; the usage tool only reads the account summary. Disable either tool if you do not want model-initiated calls.

### Model diagnostics

- **Usage & alerts → Model diagnostics** (`调用诊断`) can run a connectivity check, a streaming check, or a tool-call check for a published model.
- Every diagnostic mode sends one real, minimal model request with a synthetic `ping` prompt: `connection` is a non-streaming request, `stream` requests a streamed response, and `tools` asks for a diagnostic tool call. Tool calls are inspected, never executed.
- Each diagnostic **may consume quota**. Run it deliberately. Error details are truncated and known secret values (API key and authentication-like headers) are redacted before being shown.

### Connection recovery

- Bounded retries handle transient network failures and selected upstream status codes. `resilientModelRetries` defaults to on for hosts that support `retryPolicy`.
- For long sessions, `contextGuardRatio` (default `0.7`) reduces oversized tool results through DSH's own pruner before a request would cross the gateway limit. `recoverUpstreamOverflow` (default on) can retry once and then compact one region when the gateway refuses or drops a request. Summarization remains DSH's decision at DSH's own threshold.
- `maxContextWindow` is an escape hatch, not a fix: setting it caps the context window written onto every generated model and makes DSH summarize earlier. `0` keeps the vendor's declared window.

### Plugin updates

- **Host plugin-manager update** (`宿主插件管理更新`): Settings offers **Check npm updates** (`检查 npm 更新`), which asks the running DSH host's `pluginManager` for newer updatable npm versions of this package. Choose a version and select **Update to v… through the host** (`通过宿主更新到 v…`). The host replaces the package and restores the previous version on failure; the result reports success, restart-required, or failure, and whether the host restored the old version. The plugin does not install packages itself.
- This one-click path is available only for a writable npm Registry installation. Git, tarball, and local installs report “not an npm Registry install” and do not pretend to auto-update; unavailable or read-only hosts report that state. During replacement DSH may unload and reload the plugin; if the page is interrupted, reopen DSH and re-check the installed version. Details are in the [host update design note](design/host-updates.md).
- **Read-only GitHub Releases check** (`检查更新`): queries the latest stable GitHub Release for `Plocr/dsh-commandcode`, compares SemVer, and reports newer, up-to-date, local-ahead, no-release, or error states. It never downloads, installs, replaces, restarts, or changes configuration, uses no GitHub credential, and only links to release notes and the release asset. This remains the fallback and the practical upgrade path for GitHub and tarball installs.
- **npm distribution status**: starting with 0.16.0 the npm package is **`@plocr/dsh-commandcode`**, published under the `@plocr` scope (version **0.16.0**). Install it with `dsh plugin --profile web add @plocr/dsh-commandcode@0.16.0`. The unscoped npm name `dsh-commandcode` still resolves to version **0.3.0**, maintained by `code_tin` — a different project — and must not be installed as this plugin. 0.15.0 and earlier had only GitHub Release distribution. When migrating from an unscoped 0.15.x install, remove the old bundle before adding the scoped package; do not enable both in one profile because they declare the same `commandcode` row and settings namespace. npm-installed copies can use the host plugin-manager update path, while GitHub/tarball installs keep the read-only check and manual upgrade path.

### Mobile: dsh-go native surfaces

The same package contributes native surfaces to the **local engine** of the community Android client [dsh-go](https://github.com/ccch1mneyyy/dsh-Go):

- A composer status strip showing 5-hour, weekly, and monthly percentages.
- A **Command Code usage** (`Command Code 用量`) panel, available from **All features**, the session tab, and the plugin details. In 0.15.0 its layout is compact: three top metrics for the 5-hour, weekly, and monthly percentages; **Quota details · credits** (`额度明细 · 积分`) rows per window with reset countdown; three metric tiles for period calls, tokens, and cost (with captions for failed calls, input/output tokens, credits, and estimated cost); one footer line for status, report time, and account/tier; and actions for **Models & tier** and **Refresh usage**.
- A **Models & tier** (`模型与档位`) panel under **All features**. It shows the current tier, **GOAT** / **Pro** / **Max** buttons, selected/published model counts, auto-sync status, and actions **Sync / publish models** (`同步 / 发布模型`) and **Open models** (`打开模型页`). Choosing a tier saves the plugin's tier selection; publishing runs a provider sync. A failed publish is reported in the panel and does not change the model selected in the current chat. Model selection itself stays in the host's model page opened by **Open models**.
- A **Quick start** (`新手引导`) panel under **All features** whose first step accepts an API key and **Save key** (`保存密钥`) directly in the native form. Saving writes through the host to DSH's credential store, clears the field, and refreshes account state and usage. The key is never echoed into panel data, plugin config, or exports. The four steps point to **Models & tier** for tier selection, **Sync / publish models**, and **Open models**; its actions are **Models & tier** and **Refresh usage**.
- Native usage readers open only while a strip or panel is visible, refresh at most once every 60 seconds, and coalesce requests. A failed read keeps the last result and marks it stale; removing the key stops showing old account data. The models panel reads state when opened and after a tier change or publish; a new or removed key refreshes the native surfaces through the host's credential-reference update event.

dsh-go is a community client, not an official Command Code or DeepSeek client. Native placements are designed for its local engine; on SSH, remote, or relay hosts, dsh-go falls back according to the host it is connected to and does not guarantee the strip, panels, or guide. The Android dsh-go 2.3.3 build has an upstream issue affecting the native settings page for third-party plugins ([dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)), which shows “not supported here”; the plugin does not depend on that page and accepts the key in its Quick start panel.

The plugin also declares dsh-go's standard `apiKey` (secret role) and `targetApiKeyEnv` (credential-reference role) configuration fields. When the upstream settings page works, the native API key form is rendered from those fields.

The compact usage panel, the **Models & tier** panel, and the updated **Quick start** steps are the 0.15.0 dsh-go additions. They affect only the dsh-go native surfaces; the DSH Desktop and Web workspace behavior is unchanged. Official dsh-go plugin-kit checks report 10 views per language, 0 fatal, and 4 native contributions; test-host actions pass. Android real-device re-verification for 0.15.0 remains pending — see [compatibility](compatibility.md) and [CHANGELOG](../CHANGELOG.md).

## How to use it

1. Open **Command Code** from the sidebar. In Quick start, paste a Command Code API key and save it, authorize in the browser, or set the configured environment variable. The key is written only to DSH's credential store.
2. On **Overview**, choose `GOAT`, `Pro`, or `Max`.
3. Open **Models**, pick the models you want, and adjust favorites, visibility, context window, output limit, or reasoning preset if needed. Auto-sync is on by default; click **Create / Update** after changing selections.
4. Return to a conversation in DSH and pick a published Command Code model in DSH's model picker.
5. Use **Usage & alerts** for quota windows, session usage, notifications, **ZDR** status/toggle/exceptions, and (optionally) diagnostics. Use **Dashboard** to choose layouts and manage the sidebar and composer quota displays.
6. Turn `web_search` on only if you want search queries to use this account. In **Settings**, use **Host plugin-manager update** for a writable npm Registry install, or **Check for updates** for the read-only GitHub Releases check on GitHub/tarball installs.

## Data flow and privacy

- Model requests and tool calls made through published routes go from DSH to Command Code using the configured key. With ZDR in effect, those generated-route requests also carry `x-cmd-zdr: 1`. The plugin reads account metadata and usage from Command Code's account endpoints.
- With `web_search` enabled, search queries go to Command Code's web-search endpoint. Diagnostics send synthetic probe requests only when you run them. The read-only update check contacts the public GitHub Releases API only when you click **Check for updates**.
- Host plugin-manager update delegates to DSH's `pluginManager` only when you click **Check npm updates** or confirm an update; the host itself may query the npm Registry and download/replace the package using its own mechanisms. Update summaries exclude tokens and raw install logs.
- The plugin has no telemetry or analytics upload to its author. Cost analytics with new dimensions and CSV export are not implemented in this release.
- The full data-flow table, local storage details, and retention/removal behavior are in [privacy](privacy.md).

## Limitations and non-goals

- The plugin depends on Command Code's subscription, Provider API, and account endpoints. Those are operated by Command Code and may change; the account endpoints are not documented public contracts and are read defensively. Upstream availability, quotas, model catalogs, and terms are outside this plugin's control.
- It is a bridge, not an account manager. One active credential reference is used per plugin configuration; switching accounts means replacing the stored key or changing the credential reference. The multi-account pool is a tested base module (`lib/account-pool.js`) but is **not wired** into `llm-pi-ai` or the request path; runtime remains single-account. See the [multi-account design note](design/multi-account.md).
- Go-tier experimental compatibility is **not available in DSH**. A tested base module (`lib/go-compatibility.js`) provides the default-off guard, explicit consent state, kill switch, and pure helpers for the CLI-observed `/v1/generate` envelope, `x-cli-surface` headers, NDJSON (not SSE) events, and `individual-go-v1` detection; it does **not** register a `commandcode-go` provider and is not connected to normal or paid-plan requests. Real Go-account acceptance has not been performed. See the [Go compatibility design note](design/go-compat.md).
- Not implemented in 0.15.0: cost analytics with new dimensions (by date/account/turn, timing, failure/retry statistics) and CSV export; automatic price-snapshot expiration checks; a standalone TUI; cross-protocol Vision audit; and P2 screenshot/video/accessibility work. ZDR capability reporting remains `unknown` (never a support claim); ZDR depends on the DSH 0.4 request-header extension point and may cost more. See [roadmap](roadmap.md) and [experimental](experimental.md).
- Browser authorization requires the plugin and the browser to be on the same device because the callback is loopback-only. It is not a DSH login and does not use OAuth/PKCE.
- One-click updates are delegated only to DSH's `pluginManager` for writable npm Registry installations. GitHub and tarball installs use the read-only GitHub Releases check and manual upgrade through the release tarball or GitHub install flow documented in the README.
- dsh-go native surfaces are not guaranteed on remote, SSH, or relay hosts; only the local engine is targeted.

## Release scope and verification (0.15.0)

- 0.15.0 adds the compact dsh-go usage panel, the native **Models & tier** panel, host plugin-manager updates with GitHub read-only fallback, ZDR (off by default), and a distribution/trust foundation: CI and release workflows, security/contribution docs, issue/PR templates, design notes, and the reliability matrix. The multi-account and Go compatibility modules remain unwired base modules.
- **Release (0.15.0)**: 0.15.0 was published on **2026-12-28** as GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0) (`publishedAt` 2026-12-28T00:58:16Z; not draft or prerelease). Tag `v0.15.0` points to commit `75e33851479cf056d1c9594aecfeffdc7d33445c`, the same as `main`. Assets: `dsh-commandcode-0.15.0.tgz` (1,344,325 bytes; SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`), `dsh-commandcode-0.15.0.tgz.sha256`, and `SHA256SUMS`. 0.15.0 is distributed through the GitHub Release only; **it is not published to npm**.
- **CI**: GitHub Actions workflows cover `ubuntu-latest` and `windows-latest` across DSH `0.3.0-rc.2`, `0.4.0-rc.1`, and the latest `0.4.x`, plus Node 20 and package jobs: build checks, offline tests, dollar-table verification, host smoke, the official dsh-go plugin-kit check, and pack/install smoke. Main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) finished with **all 8 jobs successful**. Tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) finished with **all 10 jobs successful** (reused CI gate, GitHub Release, npm job). The npm job was reported successful but actually **skipped publishing** — its log states “NPM_TOKEN repository secret is not configured; no fake publish was performed.” `NPM_TOKEN`, package-name ownership and the `@plocr` scope remain unresolved. The CI dollar step uses `npm run verify:dollar -- --allow-drift`: live-catalog drift is a warning that does not block the release, while a snapshot older than **14 days** still fails; strict `npm run verify:dollar` passes locally.
- **Verification status**: the offline suite is **796 tests / 114 suites passing** (DOM 69, plugin 83, dsh-go native 13, account-pool 29, go-compatibility 20, zdr 27, host-updates 9, reliability 15, dollar 14). Local final-tarball isolated-host verification passed: DSH **0.4.0-rc.1** — `node scripts/verify-host.mjs --packed --keep` — **58 checks pass**; DSH **0.3.0-rc.2** and **0.4.0-rc.1** — `--packed --no-ui` — **21 checks each pass**. Official dsh-go kit checks report 10 views per language, 0 fatal, and 4 native contributions; test-host actions pass. GitHub Actions main CI and the tag Release workflow are green as described above. These checks are **not** a real Desktop session or a real Android device: real Desktop-session verification and Android real-device re-verification for 0.15.0 remain **pending**. See [compatibility](compatibility.md).
- **Docs**: this detail document, compatibility matrix, privacy, FAQ, troubleshooting, experimental features, versioning, roadmap, CONTRIBUTING, SECURITY, issue/PR templates ([docs index](README.md)), plus design notes ([host updates](design/host-updates.md), [multi-account](design/multi-account.md), [Go compatibility](design/go-compat.md), [ZDR](design/zdr.md)) and the [reliability matrix](reliability.md).

## Turning the plugin off or removing it

- Disabling or unloading the plugin aborts its lifetime operations, stops timers and optional native surfaces, and removes the model provider routes it generated (restoring the provider backup; a failure is reported and the backup retained). The credential stored in DSH's credential store is not deleted by unloading; clear it explicitly in Settings if you want it removed.
- Plugin preferences remain in the profile's settings/config. Exporting preferences includes non-secret preferences only and excludes API keys, credential references, endpoint URLs, and request headers.
- See [troubleshooting](troubleshooting.md) for common issues and [compatibility](compatibility.md) for the version matrix and verification scope.

## Selected settings

| Setting | Default | Effect |
| --- | --- | --- |
| `plan` | `goat` | Subscription tier used for generated routes (`goat`, `pro`, `max`). |
| `autoSync` | `true` | Create and refresh routes on load and on the configured interval. |
| `autoSyncIntervalMs` | 21600000 | Auto-sync cadence, at least 60000 ms. |
| `pricingRefreshEnabled` | `false` | Background refresh of a stale (>14 days) official pricing snapshot: reads only the public catalog, 6h cooldown, never rewrites generated routes. |
| `pruneOtherPlans` | `true` | After a sync, remove this plugin's generated routes for other tiers. |
| `targetApiKeyEnv` | `COMMANDCODE_API_KEY` | Credential reference used by generated routes and native surfaces. |
| `webSearch` | `false` | Back `web_search` with this account. |
| `enableUsageTool` | `true` | Register the `commandcode_usage` tool. |
| `zdrEnabled` | `false` | Global ZDR opt-in: add `x-cmd-zdr: 1` to generated-route inference requests; capability stays unknown. |
| `zdrModelExceptions` | `{}` | Per-model ZDR overrides (`on`/`off`); keys may be a model ID or `provider/model`. |
| `includeReasoningEfforts` | `true` | Declare low/medium/high presets on reasoning models. |
| `defaultReasoningEffort` | `medium` | Default effort when all published models on a route support it; `auto` writes no default. |
| `contextGuardRatio` | `0.7` | Share of the route window at which oversized tool results are pruned; `0` disables. |
| `recoverUpstreamOverflow` | `true` | Prune/retry and optionally compact when the gateway refuses or drops a request. |
| `maxContextWindow` | `0` | Override context window written onto models; `0` keeps vendor values. |
| `showSidebarQuota` / `showComposerQuota` | `true` | Independently show or hide the sidebar card and composer mini. |
| `dashboardStyle` | `terminal` | Overview layout: `terminal`, `segmented`, or `gauge`. |
| `composerQuotaStyle` | `inline` | Composer mini style: `inline`, `meters`, or `pills`. |
| `sidebarQuotaStyle` | `rows` | Sidebar card layout: `rows`, `rings`, or `columns`. |
| `modelChangeNotifications` | `true` | Record model additions, removals, and capability changes. |
| `alertThresholds.enabled` | `false` | Enable local quota and balance alerts. |
| `resilientModelRetries` | `true` | Use extended bounded retry behavior where the host supports it. |

Advanced endpoint fields (`sourceURL`, `catalogURL`, `targetBaseURL`, `usageBaseURL`) are for deployments with a trusted alternative or proxy endpoint. Leave them at their defaults unless you have verified the replacement.

Related documents: [Compatibility and verification scope](compatibility.md) · [Privacy and data flow](privacy.md) · [FAQ](FAQ.md) · [Troubleshooting](troubleshooting.md) · [Experimental features](experimental.md) · [Versioning policy](versioning.md) · [Roadmap](roadmap.md).
