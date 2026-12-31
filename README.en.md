<p align="center"><strong>English</strong> | <a href="README.md">简体中文</a></p>

<p align="center">
  <img src="assets/logo-native.png" width="72" height="72" alt="Command Code for DSH">
</p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="Current release" src="assets/badges/release.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/releases"><img alt="GitHub Release asset downloads (includes checksum files; not store installations)" src="assets/badges/downloads.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/stargazers"><img alt="GitHub stars" src="assets/badges/stars.svg"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="Supports DSH 0.3 and 0.4" src="assets/badges/dsh.svg"></a>
  <a href="https://github.com/ccch1mneyyy/dsh-Go"><img alt="Native dsh-go surfaces" src="assets/badges/dsh-go.svg"></a>
  <a href="https://awesome-dsh-plugin.com/p/Plocr/dsh-commandcode/"><img alt="Listed in the dsh-market community catalog" src="assets/badges/market.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="assets/badges/license.svg"></a>
</p>

# Command Code for DSH

**Plan-isolated multi-account · OpenAI / Anthropic / Responses in one composite route · native dsh-go panels** — connect Command Code Go (experimental), GOAT, Pro, and Max to DeepSeek Harness. See [how it compares](docs/COMPARE.md).

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@latest
```

![Command Code for DSH overview and multi-account entry](assets/workspace-0.18-main/light/overview-terminal.png)

Command Code for DSH is a third-party plugin that connects **Go (experimental compatibility), GOAT, Pro, and Max** subscriptions from Command Code to DeepSeek Harness. Synced models appear in DSH's model picker; requests are still sent to Command Code.

Official Provider API routes for GOAT / Pro / Max are generated through DSH's built-in `llm-pi-ai` integration; Go uses the separate experimental `commandcode-go` adapter, and multi-account uses the composite `commandcode-pool` route. API keys are stored in the DSH credential store, and the plugin configuration only keeps the reference name. Exported settings do not include the key.

## Features

**Models**

- Sync models for the selected subscription and search, favorite, hide, or choose which models to publish in the Models tab.
- Set per-model context size, output limit, and reasoning presets. Extended reasoning models offer `Off / Low / Medium / High / Max`. Models with native Max receive `max`; other models map the selection to `high`.
- Preview added, removed, and changed models before syncing. Diagnostics can check a published model's connection, streaming response, or tool-call handling.

**Usage and quota**

- Read the 5-hour, weekly, and monthly quota windows, purchased balance, and free balance. Subscription amounts are shown as credits; dollar figures are limited to actual cost fields or estimates from the official model price table with its capture date.
- Three dashboard layouts are available: Terminal meter, Segmented board, and Cycle gauges. The sidebar quota card also has detailed rows, mini dials, and a compact column layout, with previews in Personalization.
- The composer mini supports inline text, segmented meters, or tinted pills and can be hidden separately. Click it to open usage details for each window, including used percentage, credit amounts and limits, reset countdown, report time, and the current model's quota multiplier plus estimated remaining turns (calculated from this account's remaining monthly credits and a typical turn; missing data shows unknown rather than 0). The estimate block shows only the multiplier, turn count, and full model name; the calculation basis is in the hover title, and unknown states show a short reason.
- Quota alerts, model-change alerts, and recent notifications share one Notifications & alerts card: rules and thresholds on the left, notification history on the right, with icon buttons for refresh, mark all read, and clear. Session token and estimated-cost summaries use counts reported upstream and do not keep prompt or tool text.

**Multi-account (experimental)**

- The current primary key is imported automatically as the first account. Adding another account requires only an API key: the plugin verifies it against the read-only account endpoints, detects the identity and plan (Go / GOAT / Pro / Max), and generates the display name and credential reference. Invalid keys are rejected and never left in the pool.
- Accounts are grouped by plan. **Go accounts fail over only within the Go group, and GOAT / Pro / Max each have their own group**; switching between different plans is manual and one plan never acts as another plan's fallback. Within a group, accounts run by priority and fail over before any visible output on 429 / exhausted quota / authentication errors.
- The former **Refresh usage** button at the top-right of the Command Code workspace is now the multi-account entry. It shows the current account and opens a menu of plan groups, every account, and that account's own 5-hour, weekly, and monthly quotas. Clicking an account switches the plan group and preferred account; if the current model is unavailable for the destination plan, the plugin selects an available model there and reports the change.
- The sidebar quota card, composer mini, and overview show **only the selected account's own quota**. They never sum accounts or percentages. Account add/remove/enable and quota refresh remain available in Settings.
- When multi-account routing is registered, the model picker keeps only the single `Command Code Multi-Account (Experimental)` group. DSH Settings → Models still shows the official generated pi-ai provider rows (such as `Command | goat`, `· Claude`, and `· Responses`) so you can check which route is in use; only internal `commandcode-pool-acct-*` account rows are hidden. The composite route exposes all synced OpenAI / Anthropic / Responses protocol catalogs for the active plan, so GPT, Claude, and other models can be selected and called directly from the same group; each account still registers a protocol-specific internal route.
- The model picker maps each model's quota burn multiplier (for example `1.38×`) beside its name, using the same `quotaRate` as the plugin's Models page; hover for the calculation basis. Free models keep their `FREE` badge and do not also show `0×`. Go uses the per-model Monthly credits published on the official Go page, with the official `$6` standard fallback for unlisted new or older models, so Go models display a multiplier too.

**ZDR (zero data retention, off by default)**

- **Settings → Access & privacy** provides the ZDR switch and a **Model exceptions** row (one per line: `model=on` or `provider/model=off`). The model picker shows a `ZDR` badge when ZDR is actually enabled. By default no `x-cmd-zdr` header is sent.
- With the global switch on, models without an explicit capability declaration still carry `x-cmd-zdr: 1` by your choice, while the UI only says “on” and never claims model support. A per-model `off` override forces it off.
- The header is added only to each inference request for generated Command Code routes, never to unrelated providers or model discovery. Upstream rejections (including 422) never automatically retry without the header. **ZDR may cost more; actual unit prices are shown in Studio.**

**Credentials and web search**

- An API key can come from an environment variable or the DSH credential store. Settings support verifying, replacing, and clearing it, as well as signing in through Command Code Studio in a browser.
- On first run, Overview shows an actionable **Get started** checklist: connect the account (paste an API key or use browser authorization), publish the current tier's models, and choose the recommended Command Code model in one click. Every step performs the real action instead of explaining where to click, and the checklist collapses to “Command Code is ready” when complete. **Later** hides it without marking it complete; **Get started** in the header reopens the full checklist at any time.
- Browser sign-in obtains a new Command Code API key; it does not log you into DSH. If you already have a working key or environment variable, you do not need it. Choosing **Authorize in browser** creates a one-time callback bound to `127.0.0.1` with a random state value, tries to open your default browser, and keeps an **Open Command Code authorization** button in Settings as the manual fallback. The link stays valid for 15 minutes. Leaving Settings does not cancel it; returning resumes the attempt, and **Cancel sign-in** ends it explicitly.
- The optional `web_search` and `commandcode_usage` tools share the same credential. `web_search` is off by default; once enabled it uses the current Command Code account on every tier, with actual availability determined by the call and DSH provider state. While `webSearch` is off, the plugin clears a stale `commandcode` search selection from the profile so DSH does not report an unavailable configured provider. Settings lets you replace it with another available DSH search provider (or Automatic); dashboard style, quota visibility, and feature switches live in their dedicated pages. Boolean settings use 44×24 square switches, and sync interval and default reasoning effort use a 2px-radius horizontal segmented bar. **Feature switches apply immediately without a Save click.** Paid model calls are opt-in for diagnostics; the cost warning lives in the button tooltip.
- The Settings **Auxiliary model** card reads and writes DSH's official shared `auxiliary-model` setting (used by session titles, timeline reports, and similar tasks), not a private plugin copy. Choose Automatic (official order) or a model from this plugin's current route; only the model is changed, while any existing reasoning effort is preserved.
- Go uses the independent `commandcode-go` adapter: Settings only shows shared options that affect Go, while standard `pi-ai`-route-only model enablement, retries, reasoning presets, and endpoint fields are hidden; `maxContextWindow`, context protection, and the ZDR policy are synced to the Go adapter.

**Connection recovery**

- Bounded retries handle transient network errors and selected upstream status codes.
- For long contexts, the plugin can use DSH's pruner to shrink oversized tool results near the gateway limit, then retry or compact if the gateway rejects the request. The thresholds follow the host version.

**Plugin updates**

- Settings has one **Plugin updates** entry: registry-installed copies use DSH's official `pluginManager` to check and install the latest compatible version; clicking Update delegates replacement to the host and restores the old version on failure. The plugin may unload or reload during the update.
- There is no separate read-only GitHub Release check or version dropdown; GitHub/tarball and other non-npm installs are told to update from DSH plugin management or reinstall the npm package.
- Starting with 0.16.0 the npm package is **`@plocr/dsh-commandcode`**, published under the `@plocr` scope owned by Plocr; npm installs can update directly from Settings.

**dsh-TUI terminal profile**

- Installing the same package into the `dsh-tui` profile adds a **Command Code (unofficial)** page under `/settings`: one **API key** secret field, written to the DSH credential store under the current `targetApiKeyEnv` (default `COMMANDCODE_API_KEY`), never echoed or written to profile config.
- `/commandcode` (or `/commandcode status`) shows the current account usage panel (account / plan / requests / cost / tokens / credits); `/model` can select models published by this plugin (for example under `Command | goat`; actual route ids look like `commandcode-goat-autosync/...`). Both optional TUI services no-op when absent; Web/headless profiles do not register them.
- Install with `dsh plugin --profile dsh-tui add @plocr/dsh-commandcode@latest` (the dsh-tui profile owns a separate plugin list). dsh-TUI 0.22.2's peer range stops at DSH 0.4.0-rc.2; on 0.4.1-alpha.1 accept the exact-version exemption or use an adapted TUI build. The standalone read-only `commandcode-tui` remains available.

**Mobile (dsh-go)**

- The same package contributes a native status strip, a **Command Code usage** panel, a **Models & tier** panel, and a **Quick start** panel to the local engine of the community [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) client. The strip and usage panel show peak/off-peak pricing with local windows; Models & tier provides the Go consent/enable flow, an official model-price summary (first 8 models), and a five-step guide.
- **Plugin details primarily show usage**: the compact usage panel keeps three quota percentages, three quota-detail rows with reset countdowns, three period metrics (calls, tokens, cost/credits), and one footer line with update time and account state. Its only buttons are **Models & tier** and **Refresh usage**. The tutorial no longer occupies plugin details.
- **Models and tiers work natively**: open **Models & tier** from the usage panel or guide to choose Go / GOAT / Pro / Max (Go requires explicit consent and enable), tap **Sync / publish models** to run the existing sync and publish to DSH, or tap **Open models** to enter dsh-go's models page. The panel also shows an official price summary for the first 8 models (name, context, intelligence, input/output/cache read). Search, ZDR, multi-account and UI personalization remain managed through Web/Desktop settings.
- **A saved key is written and cleared automatically**: the native **Quick start** panel is available from **All features** only. Step 1 accepts an API key and **Save key** directly. The host stores it in DSH credentials, clears the field, and refreshes account status and usage; it never echoes the key in panel data, plugin config, or exports. dsh-go native forms have no password field, so typing happens in a normal text field, a view-protocol limitation.
- The plugin also declares dsh-go's standard `apiKey` (secret) and `targetApiKeyEnv` (credential-ref) configuration fields. The current Android dsh-go 2.3.3 build has a known upstream issue affecting native settings pages for all external plugins ([dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)), which shows “not supported here”; this release does not depend on that page and accepts the key directly in the native Quick start panel. When the upstream issue is fixed, the plugin's Settings row will also expose the native API key form.
- The native surfaces reuse the same Command Code account summary. They read only while a strip or panel is open, refresh at most once every 60 seconds, and coalesce requests from those surfaces. A failed read keeps the previous result and marks it stale; removing the API key stops showing old account data. DSH Desktop and Web UI and behavior are unchanged.
- Native placements work only in the dsh-go **local engine**. When connected to an SSH, remote, or relay host, dsh-go falls back according to that host's available bridge surfaces and does not promise the strip, panels, or guide. Verification covers the official plugin checker, lifecycle and refresh tests, a simulated host, and device checks; see the release notes for details.
- Browser authorization binds its callback to `127.0.0.1` on the host running the plugin. The loopback callback is reachable only when the plugin and the browser showing the authorization page are on the same device. When the plugin runs on a remote host, save the API key in that host's DSH or set an environment variable there instead; do not expose the callback port to a LAN or the public internet.

## Screenshots

0.18.0 rendered in the real DSH 0.4.1-alpha.1 isolation profile with headless Chrome (data comes from the loopback fixture server, not a real account):

![0.18.0 overview and multi-account entry](assets/workspace-0.18-main/light/overview-terminal.png)

![0.18.0 inline Get started checklist on Overview](assets/workspace-0.18-main/light/onboarding-inline-steps.png)

![0.18.0 Usage & alerts: account usage and the merged notifications card](assets/workspace-0.18-main/light/workspace-account.png)

![0.18.0 model management](assets/workspace-0.18-main/light/workspace-models.png)

![0.18.0 Settings: API key, auxiliary model, search provider and switches](assets/workspace-0.18-main/light/workspace-settings.png)

The UI is available in Chinese and English, and controls follow DSH's light/dark themes. Reproduce with `npm run verify:host -- --keep`. Earlier historical screenshots are in [`assets/workspace-0.12.0/`](assets/workspace-0.12.0) and [`assets/workspace-0.15-main/`](assets/workspace-0.15-main).

## Installation

Requires DSH `^0.3.0-rc.2` or `>=0.4.0-alpha.1 <0.5.0-0`. The current release is **0.18.1**, retaining compatibility with **DSH 0.4.0-rc.2** and **DSH 0.4.1-alpha.1**.

Install from npm:

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.18.1
```

Or install from GitHub:

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.18.1
```

Or download `plocr-dsh-commandcode-0.18.1.tgz` from the release and install it locally:

```sh
dsh plugin --profile web add ./plocr-dsh-commandcode-0.18.1.tgz
```

DSH Desktop's plugin manager can also install a local package. Open **Command Code** from the sidebar afterwards.

When migrating from the unscoped `dsh-commandcode` package (0.15.0 or earlier), remove the old bundle before installing `@plocr/dsh-commandcode`. Do not enable both packages in one profile: they declare the same `commandcode` row and settings namespace. API keys already in the DSH credential store are unaffected.

## Getting started

1. Open **Command Code**: the **Get started** checklist on Overview walks through three real actions — connect the account (paste an API key or use browser authorization), publish the current tier's models, and choose a default model that is written to DSH. **Later** only hides the checklist; **Get started** in the header reopens it at any time. Settings can replace, verify, or clear the key later; `COMMANDCODE_API_KEY` works as an environment fallback.
2. Saving and verifying an API key automatically detects the account plan (Go / GOAT / Pro / Max) and selects the matching tier; Overview shows “Detected automatically” and no manual switch is needed. Go uses experimental compatibility: the account must be confirmed as Go and you must read the risk notice and explicitly consent under Settings → Go tier experimental compatibility (unofficial). GOAT / Pro / Max keep using the official Provider API.
3. Auto-sync is enabled by default, and the checklist's **Publish models** action runs a real sync. In Models, choose the models you want; after changing model selection or reasoning settings, click **Create / Update** to publish them to DSH.
4. Return to a conversation and pick a Command Code model from the picker. The composer mini and sidebar card use their own visibility settings.

## Compatibility

0.18.1 completed real-host verification in the DSH 0.4.1-alpha.1 isolation profile (including headless Chrome UI: 74 `verify:host` checks and 21 with `--no-ui`). The dsh-TUI 0.22.2 terminal acceptance record remains from 0.18.0 (0.18.1 changes neither the TUI registration code, the client bundle, nor the `engines.dsh` declaration). 0.16.2 was adapted and verified against DSH 0.4.0-rc.2 and 0.4.1-alpha.1. The dsh-go local engine is checked against the native plugin protocol described above rather than included in the DSH Desktop host verification suite. Detailed results are in the [0.18.1 release notes](RELEASE_NOTES_0.18.1.md), [0.18.0 release notes](RELEASE_NOTES_0.18.0.md), and [changelog](CHANGELOG.md).

The CI matrix runs `verify:host --no-ui` on Ubuntu / Windows against DSH `0.3.0-rc.2`, `0.4.0-rc.1`, `0.4.0-rc.2`, `0.4.1-alpha.1`, and `latest-0.4.x`. A daily [DSH prerelease canary](.github/workflows/dsh-canary.yml) resolves the newest published `>=0.4` version (including alpha / rc builds) and runs the build check, offline tests, dollar verification, and no-UI host smoke, so a new 0.5 prerelease raises an alert there first. Versions outside the matrix within `engines.dsh` are "declared compatible / not individually tested". For upstream or Go compatibility incidents, follow [upstream incident response](docs/upstream-emergency.md).

The DSH 0.4.0-rc.2 and 0.4.1-alpha.1 packages declare Node `^24.22.3 || >=26.13.1`; this release's host verification ran on Node **24.22.3**. For production, use a Node version supported by DSH. This repository does not bundle or modify DSH.

## Development

```sh
npm install
npm test                 # offline test suite
npm run build:client     # build lib/client.js from src/client/*.js
npm run verify:client    # confirm the bundle matches its sources
npm run verify:dollar    # check the credit-value tables against the vendor's live plan pages
npm run verify:host      # real-host smoke test in a disposable DSH_HOME
node scripts/build-badges.mjs  # refresh in-repo README badges (reads GitHub numbers)
```

Host code lives in `lib/`, browser code in `src/client/`, and `lib/client.js` is generated by the build; do not edit it by hand. Run `npm run build:client` after changing browser code.

`verify:host` boots a disposable DSH Web profile. It uses `dsh.cmd` from PATH by default; set `DSH_BIN` to test another CLI. Temporary files stay under `scratch/` and are not included in the package.

## Documentation

- [CHANGELOG.md](CHANGELOG.md): release history and fixes
- [RELEASE_NOTES_0.18.1.md](RELEASE_NOTES_0.18.1.md): fixes the missing Go consent prompt and unregistered Go pool route when multi-account selects a Go account; restores the README header
- [RELEASE_NOTES_0.18.0.md](RELEASE_NOTES_0.18.0.md): dsh-TUI integration, picker plan/peak annotations, composer/turn-tail ≈ cost estimates, and positioning cleanup
- [RELEASE_NOTES_0.17.0.md](RELEASE_NOTES_0.17.0.md): 0.17.0 unified square design language, inline Get started checklist, notifications/privacy reorganization, official auxiliary model, and multi-account wrap-up
- [RELEASE_NOTES_0.16.2.md](RELEASE_NOTES_0.16.2.md): 0.16.2 automatic Go / GOAT / Pro / Max detection from the API key and tier switching
- [RELEASE_NOTES_0.16.1.md](RELEASE_NOTES_0.16.1.md): DSH 0.4.0-rc.2 / 0.4.1-alpha.1 adaptation, Go tier entry, and client registration id fix
- [RELEASE_NOTES_0.16.0.md](RELEASE_NOTES_0.16.0.md): scoped npm distribution, Go provider, multi-account, analytics, accessibility, verification, and upgrade notes
- [docs/COMPARE.md](docs/COMPARE.md): honest comparison of the three differentiators and the known gaps
- [Community discussion on dsh-market](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/discussions/28700): the 0.18.x overview, install commands, and the 0.17 walkthrough video
- [docs/upstream-emergency.md](docs/upstream-emergency.md): incident response and fallback steps for upstream or Go compatibility failures
- [docs/DETAIL.md](docs/DETAIL.md): English plugin details (features, data flow, and limits)
- [docs/design/ui-standard.md](docs/design/ui-standard.md): square design language, information hierarchy, setup checklist, and accessibility review checklist
- [docs/compatibility.md](docs/compatibility.md): DSH / dsh-go compatibility matrix and verification scope
- [docs/privacy.md](docs/privacy.md): privacy and data flow
- [docs/FAQ.md](docs/FAQ.md) / [docs/troubleshooting.md](docs/troubleshooting.md): FAQ and troubleshooting
- [docs/experimental.md](docs/experimental.md) and [docs/versioning.md](docs/versioning.md): experimental-feature boundaries and versioning policy
- [docs/roadmap.md](docs/roadmap.md) / [ROADMAP.md](ROADMAP.md): roadmap and current status
- [CONTRIBUTING.md](CONTRIBUTING.md) / [SECURITY.md](SECURITY.md): contributing and vulnerability reporting
- [简体中文 README](README.md)

## Listing authorization

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

## License

[MIT](LICENSE)
