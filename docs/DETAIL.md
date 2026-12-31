# Command Code for DSH

Command Code for DSH is a third-party plugin for DeepSeek Harness (DSH). It connects a **Command Code** subscription (`Go` experimental compatibility, `GOAT`, `Pro`, or `Max`) to DSH: models published by the plugin appear in DSH's model picker, and model requests are handled by Command Code. It is not an official Command Code or DeepSeek product.

Official Provider API routes for GOAT / Pro / Max are generated through DSH's built-in `llm-pi-ai` integration; Go uses the separate experimental `commandcode-go` adapter, and multi-account uses the composite `commandcode-pool` route. The Command Code API key is kept in DSH's credential store. Plugin settings keep only the credential reference; exported preferences never include the key. Install and upgrade steps are in the [README](../README.en.md).

## Where it appears

Open **Command Code** from the sidebar, or **Settings → Command Code**. The workspace has these pages:

- **Overview** — the inline **Get started** checklist (connect, publish, choose a default model), connection state, the auto-detected subscription tier, model count, sync status, and account glance.
- **Models** — search, favorite, hide, and configure models; preview and publish them with **Create / Update** (`创建 / 更新`); run model diagnostics.
- **Usage & alerts** (`用量与提醒`) — account quota windows and balances, session token usage, and the merged **Notifications & alerts** card (rules on the left, recent notifications on the right).
- **Settings** (`设置`) — API key actions, browser authorization, the shared official **Auxiliary model**, search provider, **Access & privacy → ZDR**, endpoint fields, **host plugin-manager update** (npm), advanced options, and preference export/import.
- **Dashboard** (`仪表盘`) — the dashboard layout and the sidebar and composer quota display preferences.

On first run, Overview shows an actionable **Get started** checklist rather than a modal walkthrough. Its three rows connect the account (API key or browser authorization), publish the current tier's models, and write a recommended Command Code model as DSH's default. Completing all three collapses the card to **Command Code is ready**; **Later** only hides it without marking it complete, and **Get started** in the header reopens the full checklist at any time.

## What you can do

### Connect an account

- Supply the Command Code API key in Settings or the Overview checklist. It can also come from an environment variable: the default reference is `COMMANDCODE_API_KEY`, and the credential reference is configurable as `targetApiKeyEnv`.
- Settings supports verifying, replacing, and clearing the key. Verification reads the account endpoints and does not run a model.
- **Authorize in browser** (`使用浏览器授权`) obtains a new Command Code API key through Command Code Studio. It does not log you into DSH, and is unnecessary if a working key or environment variable already exists.
- Browser authorization binds a one-time callback to `127.0.0.1` with a random state value, stays valid for 15 minutes, and is held by the host until it completes, expires, or is explicitly cancelled. Leaving Settings does not cancel it; returning resumes the same attempt. A rejected or unreachable key leaves the previous credential untouched.
- If the plugin runs on a remote host, the loopback callback cannot reach that host from your browser. Save the key in that host's DSH or set the environment variable there instead; do not expose the callback port to a LAN or the public internet.

### Publish and configure models

- The account plan (`Go` / `GOAT` / `Pro` / `Max`) is detected automatically from the account endpoints and kept in sync with configuration; a manual tier selector remains only as a fallback when the plan is unconfirmed. Each tier publishes to its own provider routes, and `pruneOtherPlans` controls cleanup of old-tier routes. Go is experimental compatibility and additionally requires an explicitly consented account confirmation.
- The plugin reads the live model list and the official plan catalog. **Models** supports search, favorites, hiding, and per-model context window, output limit, and reasoning preset overrides.
- Reasoning presets are `Off`, `Low`, `Medium`, `High`, and `Max`. Adaptive Claude and GPT‑5.6/6 Responses models receive native `max`; other extended-reasoning models map `Max` to `high` before the request leaves the plugin, so unsupported models are not sent an invalid parameter.
- Auto-sync is on by default. **Create / Update** publishes the selected models and shows added, removed, and changed models before syncing. Generated provider names look like `Command | goat`; protocol channels are AutoSync (OpenAI-compatible chat), Anthropic messages, and Responses, chosen from each model's advertised endpoints.
- Optional private model IDs can be added with `extraIds` on the OpenAI-compatible route. `onlyFavorites` publishes only favorites; `autoEnableNewModels` controls whether newly discovered models are enabled on later syncs.

### Read usage and quota

- Account quota reads cover the 5-hour window, weekly window, monthly allowance, purchased balance, free balance, subscription plan, and period usage totals. Missing or unreadable numbers are shown as unavailable rather than zero.
- Subscription allowance is shown in **credits** (`积分`). Dollar amounts appear only where the upstream reports actual cost, or as estimates derived from the official model price table with a capture date; estimates are not billing statements.
- The **Dashboard** page offers three overview layouts (Terminal meter, Segmented board, Cycle gauges). The sidebar quota card supports Detailed rows, Mini dials, and Compact columns; the composer mini supports inline text, segmented meters, and tinted pills. Each can be hidden independently where offered.
- Clicking the composer mini opens a read-only usage details dialog with per-window percentages, credit amounts and limits, reset countdown, and report time. Stale data is marked; a failed refresh keeps the last good figures and reports the failure.
- **Notifications & alerts** is one card: the quota-alert switch, 5-hour / weekly percentage thresholds and low-balance threshold (with `%` / `积分` units), and model-change switch are on the left; recent notifications and 40×40 icon buttons for refresh / mark all read / clear (with confirmation) are on the right. Alerts are evaluated locally from account reports; they are not pushed to the plugin author.
- Session token and estimated-cost summaries are read-only and aggregate provider-reported counts by model. Prompt text, tool arguments, attachments, and stream chunks are not included in the summary.

### Zero data retention (ZDR)

- ZDR is **off by default** (`zdrEnabled: false`). Configure it under **Settings → Access & privacy**: a global switch and a **Model exceptions** row that expands in place to per-model exception lines (`model=on` or `provider/model=off`; stored as `zdrModelExceptions`). There is no duplicate status tag or nested fold. Viewing images normally does not require any privacy mode.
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

- **Models → Model diagnostics** (`调用诊断`) can run a connectivity check, a streaming check, or a tool-call check for a published model.
- Every diagnostic mode sends one real, minimal model request with a synthetic `ping` prompt: `connection` is a non-streaming request, `stream` requests a streamed response, and `tools` asks for a diagnostic tool call. Tool calls are inspected, never executed.
- Each diagnostic **may consume quota**. Run it deliberately. Error details are truncated and known secret values (API key and authentication-like headers) are redacted before being shown.

### Connection recovery

- Bounded retries handle transient network failures and selected upstream status codes. `resilientModelRetries` defaults to on for hosts that support `retryPolicy`.
- For long sessions, `contextGuardRatio` (default `0.7`) reduces oversized tool results through DSH's own pruner before a request would cross the gateway limit. `recoverUpstreamOverflow` (default on) can retry once and then compact one region when the gateway refuses or drops a request. Summarization remains DSH's decision at DSH's own threshold.
- `maxContextWindow` is an escape hatch, not a fix: setting it caps the context window written onto every generated model and makes DSH summarize earlier. `0` keeps the vendor's declared window.

### Plugin updates

- **Host plugin-manager update**: Settings offers a **Check for updates** button that asks the running DSH host's `pluginManager` for the latest compatible version of this package, then an **Update to v…** action. The host replaces the package and restores the previous version on failure; the result reports success, restart-required, or failure, and whether the host restored the old version. The plugin does not install packages itself.
- This one-click path is available only for a writable npm Registry installation. Git, tarball, and local installs report “not an npm Registry install” and do not pretend to auto-update; unavailable or read-only hosts report that state. During replacement DSH may unload and reload the plugin; if the page is interrupted, reopen DSH and re-check the installed version. Details are in the [host update design note](design/host-updates.md).
- **npm distribution status**: since 0.16.0 the npm package is **`@plocr/dsh-commandcode`**, published under the `@plocr` scope; the current release is **0.17.0**. Install it with `dsh plugin --profile web add @plocr/dsh-commandcode@0.17.0`. The unscoped npm name `dsh-commandcode` still resolves to version **0.3.0**, maintained by `code_tin` — a different project — and must not be installed as this plugin. 0.15.0 and earlier had only GitHub Release distribution. When migrating from an unscoped 0.15.x install, remove the old bundle before adding the scoped package; do not enable both in one profile because they declare the same `commandcode` row and settings namespace. GitHub/tarball installs update by reinstalling the new release or through DSH plugin management; there is no separate in-plugin GitHub Releases checker.

### Mobile: dsh-go native surfaces

The same package contributes native surfaces to the **local engine** of the community Android client [dsh-go](https://github.com/ccch1mneyyy/dsh-Go):

- A composer status strip showing 5-hour, weekly, and monthly percentages.
- A **Command Code usage** (`Command Code 用量`) panel, available from **All features**, the session tab, and the plugin details. Its layout is compact: three top metrics for the 5-hour, weekly, and monthly percentages; **Quota details · credits** (`额度明细 · 积分`) rows per window with reset countdown; three metric tiles for period calls, tokens, and cost; one footer line for status, report time, and account/tier; and actions for **Models & tier** and **Refresh usage**. The strip and panel include peak/off-peak markers with local-time windows.
- A **Models & tier** (`模型与档位`) panel under **All features**. It shows the current tier, **Go** / **GOAT** / **Pro** / **Max** choices (Go requires explicit consent and enable), selected/published model counts, auto-sync status, a summary of official prices for the first 8 models, and actions **Sync / publish models** (`同步 / 发布模型`) and **Open models** (`打开模型页`). Publishing runs a provider sync; model selection itself stays in the host's model page opened by **Open models**.
- A **Quick start** (`新手引导`) panel under **All features** whose first step accepts an API key and **Save key** (`保存密钥`) directly in the native form. Saving writes through the host to DSH's credential store, clears the field, and refreshes account state and usage. The key is never echoed into panel data, plugin config, or exports. The five-step native guide points to **Models & tier** for tier selection, **Sync / publish models**, and **Open models**; its actions are **Models & tier** and **Refresh usage**.
- Native usage readers open only while a strip or panel is visible, refresh at most once every 60 seconds, and coalesce requests. A failed read keeps the last result and marks it stale; removing the key stops showing old account data. The models panel reads state when opened and after a tier change or publish; a new or removed key refreshes the native surfaces through the host's credential-reference update event.

dsh-go is a community client, not an official Command Code or DeepSeek client. Native placements are designed for its local engine; on SSH, remote, or relay hosts, dsh-go falls back according to the host it is connected to and does not guarantee the strip, panels, or guide. The Android dsh-go 2.3.3 build has an upstream issue affecting the native settings page for third-party plugins ([dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)), which shows “not supported here”; the plugin does not depend on that page and accepts the key in its Quick start panel.

The plugin also declares dsh-go's standard `apiKey` (secret role) and `targetApiKeyEnv` (credential-reference role) configuration fields. When the upstream settings page works, the native API key form is rendered from those fields.

The compact usage panel, the **Models & tier** panel, and the five-step **Quick start** affect only the dsh-go native surfaces; the DSH Desktop and Web workspace behavior is unchanged. Official dsh-go plugin-kit checks report 10 views per language, 0 fatal, and 4 native contributions; test-host actions pass. Android real-device verification history and current scope are in [compatibility](compatibility.md) and [CHANGELOG](../CHANGELOG.md).

## How to use it

1. Open **Command Code** from the sidebar. On **Overview**, follow the inline **Get started** checklist: connect the account (or set the environment variable), publish the detected tier's models, and choose the recommended default model.
2. The account plan is detected automatically (`Go` / `GOAT` / `Pro` / `Max`). Go only becomes available after explicit consent in the Go prompt/settings; GOAT / Pro / Max use the official Provider API.
3. Open **Models** to pick the models you want and adjust favorites, visibility, context window, output limit, or reasoning preset if needed. Auto-sync is on by default; click **Create / Update** after changing selections. Optional model diagnostics are here too.
4. Return to a conversation in DSH and pick a published Command Code model in DSH's model picker.
5. Use **Usage & alerts** for quota windows, session usage, and the merged notifications card. Use **Dashboard** for layouts and sidebar/composer quota displays.
6. Use **Settings** for API key actions, the official shared **Auxiliary model**, search provider, **Access & privacy → ZDR**, and host plugin-manager updates. Turn `web_search` on only if you want search queries to use this account.

## Data flow and privacy

- Model requests and tool calls made through published routes go from DSH to Command Code using the configured key. With ZDR in effect, those generated-route requests also carry `x-cmd-zdr: 1`. The plugin reads account metadata and usage from Command Code's account endpoints.
- With `web_search` enabled, search queries go to Command Code's web-search endpoint. Diagnostics send synthetic probe requests only when you run them. There is no in-plugin GitHub Releases API check.
- Host plugin-manager update delegates to DSH's `pluginManager` only when you click **Check for updates** or confirm an update; the host itself may query the npm Registry (or the DSH plugin market/registry configured in that host) and download/replace the package using its own mechanisms. Update summaries exclude tokens and raw install logs.
- The plugin has no telemetry or analytics upload to its author. Cost analytics with new dimensions and CSV export are not implemented in this release.
- The full data-flow table, local storage details, and retention/removal behavior are in [privacy](privacy.md).

## Limitations and non-goals

- The plugin depends on Command Code's subscription, Provider API, and account endpoints. Those are operated by Command Code and may change; the account endpoints are not documented public contracts and are read defensively. Upstream availability, quotas, model catalogs, and terms are outside this plugin's control.
- **Multi-account** is experimental and opt-in. Accounts are grouped by plan (`Go` / `GOAT` / `Pro` / `Max`); failover happens only within the current plan group, while switching across plans is explicit. By default the plugin still runs from one active credential reference; add accounts only if you enable the pool. A composite route exposes all synced OpenAI / Anthropic / Responses catalogs for the active plan. See the [multi-account design note](design/multi-account.md).
- **Go-tier experimental compatibility** is available in DSH behind the default-off guard: it needs a confirmed Go account, explicit consent (version re-confirmation when consent/implementation/header versions change), and the global kill switch. It registers the independent `commandcode-go` provider and exposes the curated Go catalog; it is not an official or upstream-authorized integration. See the [Go compatibility design note](design/go-compat.md).
- ZDR capability reporting remains `unknown` (never a support claim); ZDR depends on the DSH 0.4 request-header extension point and may cost more. Other unverified or non-goal areas (real multi-account gateway failover across two live accounts, full Go error/cancel/multimodal matrices, screen-reader review, real billing reconciliation, and true Desktop/device runs for every build) are tracked in [roadmap](roadmap.md), [experimental](experimental.md), and [compatibility](compatibility.md).
- Browser authorization requires the plugin and the browser to be on the same device because the callback is loopback-only. It is not a DSH login and does not use OAuth/PKCE.
- One-click updates are delegated only to DSH's `pluginManager` for writable npm Registry installations. GitHub and tarball installs are upgraded by reinstalling the new release tarball or GitHub install flow documented in the README, or through DSH plugin management where available.
- dsh-go native surfaces are not guaranteed on remote, SSH, or relay hosts; only the local engine is targeted.

## Release scope and verification (0.17.0)

- 0.17.0 unifies the square, low-radius design language, replaces the three-step modal tutorial with the actionable Overview **Get started** checklist, merges notifications and alert rules into one card, moves ZDR to **Settings → Access & privacy**, exposes DSH's official shared auxiliary-model setting, restores the official pi-ai provider rows in DSH Settings → Models while hiding only internal account routes, and wraps up the plan-grouped multi-account selector and OpenAI / Anthropic / Responses composite routing.
- Release notes and full per-change history are in [`RELEASE_NOTES_0.17.0.md`](../RELEASE_NOTES_0.17.0.md), [`RELEASE_NOTES_0.16.2.md`](../RELEASE_NOTES_0.16.2.md), and [`CHANGELOG.md`](../CHANGELOG.md). This repository does not run or commit a release automatically; the maintainer tags `v0.17.0` and pushes it to trigger `.github/workflows/release.yml`.
- Current validation status, budgets, host matrix, and unverified boundaries are maintained in [compatibility](compatibility.md), [performance](design/performance.md), and [visual verification](design/visual-verification.md). Offline regressions cover the client, host, native dsh-go surfaces, account pool, Go compatibility, ZDR, and reliability; real Chrome host checks cover the packed plugin on an isolated profile.

## Turning the plugin off or removing it

- Disabling or unloading the plugin aborts its lifetime operations, stops timers and optional native surfaces, and removes the model provider routes it generated (restoring the provider backup; a failure is reported and the backup retained). The credential stored in DSH's credential store is not deleted by unloading; clear it explicitly in Settings if you want it removed.
- Plugin preferences remain in the profile's settings/config. Exporting preferences includes non-secret preferences only and excludes API keys, credential references, endpoint URLs, and request headers.
- See [troubleshooting](troubleshooting.md) for common issues and [compatibility](compatibility.md) for the version matrix and verification scope.

## Selected settings

| Setting | Default | Effect |
| --- | --- | --- |
| `plan` | `goat` | Initial subscription tier and fallback for generated routes (`goat`, `go`, `pro`, `max`); the account plan is auto-detected when confirmed. |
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
