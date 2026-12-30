<p align="center"><strong>English</strong> | <a href="README.md">简体中文</a></p>

<p align="center">
  <img src="assets/logo-native.png" width="112" height="112" alt="Command Code for DSH">
</p>

<h1 align="center">Command Code for DSH</h1>

<p align="center">Use Command Code subscription models inside DeepSeek Harness</p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="Current release" src="assets/badges/release.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/releases"><img alt="GitHub Release asset downloads (includes checksum files; not store installations)" src="assets/badges/downloads.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/stargazers"><img alt="GitHub stars" src="assets/badges/stars.svg"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="Supports DSH 0.3 and 0.4" src="assets/badges/dsh.svg"></a>
  <a href="https://github.com/ccch1mneyyy/dsh-Go"><img alt="Native dsh-go surfaces" src="assets/badges/dsh-go.svg"></a>
  <a href="https://awesome-dsh-plugin.com/p/Plocr/dsh-commandcode/"><img alt="Listed in the dsh-market community catalog" src="assets/badges/market.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="assets/badges/license.svg"></a>
</p>

Command Code for DSH is a third-party plugin that connects **GOAT / Pro / Max** subscriptions from Command Code to DeepSeek Harness. Synced models appear in DSH's model picker; requests are still sent to Command Code.

The plugin generates provider routes through DSH's built-in `llm-pi-ai` integration rather than implementing another model adapter. API keys are stored in the DSH credential store, and the plugin configuration only keeps the reference name. Exported settings do not include the key.

## Features

**Models**

- Sync models for the selected subscription and search, favorite, hide, or choose which models to publish in the Models tab.
- Set per-model context size, output limit, and reasoning presets. Extended reasoning models offer `Off / Low / Medium / High / Max`. Models with native Max receive `max`; other models map the selection to `high`.
- Preview added, removed, and changed models before syncing. Diagnostics can check a published model's connection, streaming response, or tool-call handling.

**Usage and quota**

- Read the 5-hour, weekly, and monthly quota windows, purchased balance, and free balance. Subscription amounts are shown as credits; dollar figures are limited to actual cost fields or estimates from the official model price table with its capture date.
- Three dashboard layouts are available: Terminal meter, Segmented board, and Cycle gauges. The sidebar quota card also has detailed rows, mini dials, and a compact column layout, with previews in Personalization.
- The composer mini supports inline text, segmented meters, or tinted pills and can be hidden separately. Click it to open usage details for each window, including used percentage, credit amounts and limits, reset countdown, and report time.
- Quota thresholds, balance, and model changes can raise notifications. Session token and estimated-cost summaries use counts reported upstream and do not keep prompt or tool text.

**ZDR (zero data retention, off by default)**

- **Usage & alerts** shows ZDR status, a global switch, and per-model overrides (one per line: `model=on` or `provider/model=off`). The model picker shows a `ZDR` badge when ZDR is actually enabled. By default no `x-cmd-zdr` header is sent.
- With the global switch on, models without an explicit capability declaration still carry `x-cmd-zdr: 1` by your choice, while the UI only says “on” and never claims model support. A per-model `off` override forces it off.
- The header is added only to each inference request for generated Command Code routes, never to unrelated providers or model discovery. Upstream rejections (including 422) never automatically retry without the header. **ZDR may cost more; actual unit prices are shown in Studio.**

**Credentials and web search**

- An API key can come from an environment variable or the DSH credential store. Settings support verifying, replacing, and clearing it, as well as signing in through Command Code Studio in a browser.
- Step 1 of the first-run Quick start accepts an API key directly or offers browser authorization; a successful save updates connection state and refreshes usage immediately without going to Settings. Reopen the walkthrough any time from Quick start in the header.
- Browser sign-in obtains a new Command Code API key; it does not log you into DSH. If you already have a working key or environment variable, you do not need it. Choosing **Authorize in browser** creates a one-time callback bound to `127.0.0.1` with a random state value, tries to open your default browser, and keeps an **Open Command Code authorization** button in Settings as the manual fallback. The link stays valid for 15 minutes. Leaving Settings does not cancel it; returning resumes the attempt, and **Cancel sign-in** ends it explicitly.
- The optional `web_search` and `commandcode_usage` tools share the same credential. `web_search` is off by default; once enabled it uses the current Command Code account on every tier, with actual availability determined by the call and DSH provider state. While `webSearch` is off, the plugin clears a stale `commandcode` search selection from the profile so DSH does not report an unavailable configured provider. Step 4 of Quick start and Settings let you replace it with another available DSH search provider (or Automatic) and adjust the dashboard style, quota visibility, and feature switches. **Settings switches apply immediately without a Save click.** Paid model calls are opt-in for diagnostics, and the confirmation text says when a test may consume quota.
- Go uses the independent `commandcode-go` adapter: Settings only shows shared options that affect Go, while standard `pi-ai`-route-only model enablement, retries, reasoning presets, and endpoint fields are hidden; `maxContextWindow`, context protection, and the ZDR policy are synced to the Go adapter.

**Connection recovery**

- Bounded retries handle transient network errors and selected upstream status codes.
- For long contexts, the plugin can use DSH's pruner to shrink oversized tool results near the gateway limit, then retry or compact if the gateway rejects the request. The thresholds follow the host version.

**Plugin updates**

- Settings has one **Plugin updates** entry: registry-installed copies use DSH's official `pluginManager` to check and install the latest compatible version; clicking Update delegates replacement to the host and restores the old version on failure. The plugin may unload or reload during the update.
- There is no separate read-only GitHub Release check or version dropdown; GitHub/tarball and other non-npm installs are told to update from DSH plugin management or reinstall the npm package.
- Starting with 0.16.0 the npm package is **`@plocr/dsh-commandcode`**, published under the `@plocr` scope owned by Plocr; npm installs can update directly from Settings.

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

Dark theme:

![Terminal meter overview](assets/workspace-0.12.0/dark/workspace-overview-terminal.png)

![Sidebar and composer personalization](assets/workspace-0.12.0/dark/workspace-appearance.png)

![Usage details opened from the composer mini](assets/workspace-0.12.0/live-desktop-quota-details.png)

![Checking for plugin updates](assets/workspace-0.12.0/live-desktop-update-check.png)

Light theme, Settings page:

![Settings in the light theme](assets/workspace-0.12.0/light/workspace-settings.png)

Screenshots of the segmented board, cycle gauges, first-run guide, and light Personalization page are in [`assets/workspace-0.12.0/`](assets/workspace-0.12.0). The plugin UI itself is localized in Chinese and English.

## Installation

Requires DSH `^0.3.0-rc.2` or `>=0.4.0-alpha.1 <0.5.0-0`. The current release is **0.16.2**, adapted and verified against **DSH 0.4.0-rc.2** and **DSH 0.4.1-alpha.1**.

Install from npm:

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.16.2
```

Or install from GitHub:

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.16.2
```

Or download `plocr-dsh-commandcode-0.16.2.tgz` from the release and install it locally:

```sh
dsh plugin --profile web add ./plocr-dsh-commandcode-0.16.2.tgz
```

DSH Desktop's plugin manager can also install a local package. Open **Command Code** from the sidebar afterwards.

When migrating from the unscoped `dsh-commandcode` package (0.15.0 or earlier), remove the old bundle before installing `@plocr/dsh-commandcode`. Do not enable both packages in one profile: they declare the same `commandcode` row and settings namespace. API keys already in the DSH credential store are unaffected.

## Getting started

1. Open **Command Code**: the first-run guide can connect with an API key or browser authorization right inside step 1. Settings can replace, verify, or clear the key later; `COMMANDCODE_API_KEY` works as an environment fallback.
2. Saving and verifying an API key automatically detects the account plan (Go / GOAT / Pro / Max) and selects the matching tier; Overview shows “Detected automatically” and no manual switch is needed. Go uses experimental compatibility: the account must be confirmed as Go and you must read the risk notice and explicitly consent under Settings → Go tier experimental compatibility (unofficial). GOAT / Pro / Max keep using the official Provider API.
3. Auto-sync is enabled by default. In Models, choose the models you want; after changing model selection or reasoning settings, click **Create / Update** to publish them to DSH.
4. Return to a conversation and pick a Command Code model from the picker. The composer mini and sidebar card use their own visibility settings.

## Compatibility

This release is verified on **DSH 0.4.0-rc.2** and **DSH 0.4.1-alpha.1** in disposable profiles with the real Chrome UI. `engines.dsh` covers the 0.3 prerelease line from 0.3.0-rc.2 and the 0.4 prerelease line. The dsh-go local engine is checked against the native plugin protocol described above rather than included in the DSH Desktop host verification suite. Detailed results for each tested host are in the [release notes](RELEASE_NOTES_0.16.2.md) and [changelog](CHANGELOG.md).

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
- [RELEASE_NOTES_0.16.2.md](RELEASE_NOTES_0.16.2.md): automatic Go / GOAT / Pro / Max detection from the API key and tier switching
- [RELEASE_NOTES_0.16.1.md](RELEASE_NOTES_0.16.1.md): DSH 0.4.0-rc.2 / 0.4.1-alpha.1 adaptation, Go tier entry, and client registration id fix
- [RELEASE_NOTES_0.16.0.md](RELEASE_NOTES_0.16.0.md): scoped npm distribution, Go provider, multi-account, analytics, accessibility, verification, and upgrade notes
- [docs/DETAIL.md](docs/DETAIL.md): English plugin details (features, data flow, and limits)
- [docs/compatibility.md](docs/compatibility.md): DSH / dsh-go compatibility matrix and verification scope
- [docs/privacy.md](docs/privacy.md): privacy and data flow
- [docs/FAQ.md](docs/FAQ.md) / [docs/troubleshooting.md](docs/troubleshooting.md): FAQ and troubleshooting
- [docs/experimental.md](docs/experimental.md) and [docs/versioning.md](docs/versioning.md): experimental-feature boundaries and versioning policy
- [docs/roadmap.md](docs/roadmap.md) / [ROADMAP.md](ROADMAP.md): roadmap and current status
- [CONTRIBUTING.md](CONTRIBUTING.md) / [SECURITY.md](SECURITY.md): contributing and vulnerability reporting
- [简体中文 README](README.md)

## License

[MIT](LICENSE)
