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

**Credentials and web search**

- An API key can come from an environment variable or the DSH credential store. Settings support verifying, replacing, and clearing it, as well as signing in through Command Code Studio in a browser.
- Step 1 of the first-run Quick start accepts an API key directly or offers browser authorization; a successful save updates connection state and refreshes usage immediately without going to Settings. Reopen the walkthrough any time from Quick start in the header.
- Browser sign-in obtains a new Command Code API key; it does not log you into DSH. If you already have a working key or environment variable, you do not need it. Choosing **Authorize in browser** creates a one-time callback bound to `127.0.0.1` with a random state value, tries to open your default browser, and keeps an **Open Command Code authorization** button in Settings as the manual fallback. The link stays valid for 15 minutes. Leaving Settings does not cancel it; returning resumes the attempt, and **Cancel sign-in** ends it explicitly.
- The optional `web_search` and `commandcode_usage` tools share the same credential. Paid model calls are opt-in for diagnostics, and the confirmation text says when a test may consume quota.

**Connection recovery**

- Bounded retries handle transient network errors and selected upstream status codes.
- For long contexts, the plugin can use DSH's pruner to shrink oversized tool results near the gateway limit, then retry or compact if the gateway rejects the request. The thresholds follow the host version.

**Plugin updates**

- Settings shows the installed version. **Check for updates** asks the host to read the latest stable GitHub Release, compare SemVer, and report a newer release, up to date, a local build ahead of the release, or an error.
- This check is read-only. It never downloads or installs a plugin, overwrites files, or changes configuration. When a newer release exists, it only links to the release notes and tarball.

**Mobile (dsh-go)**

- The same package contributes a native status strip, a **Command Code usage** panel, and a **Quick start** panel to the local engine of the community [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) client. The strip above the composer shows 5-hour, weekly, and monthly percentages. Opening it shows each window's details and reset countdown, calls, tokens, estimated cost, and credits for the period, with a manual refresh action.
- Quick start is available from the plugin details, All features, and the Quick start button in the usage panel. Its first section includes an API key field and a Save key action directly in the native panel. Saving writes only to DSH credentials through the host, clears the field, immediately refreshes account status and usage, and never echoes the key in panel data, plugin config, or exports. The rest of the guide covers choosing a tier, publishing models, and starting a chat.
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

Requires DSH `^0.3.0-rc.2` or `>=0.4.0-alpha.1 <0.5.0-0`. The current release is **0.14.0**.

Install from GitHub:

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.14.0
```

Or download [dsh-commandcode-0.14.0.tgz](release/dsh-commandcode-0.14.0.tgz) from the release and install it locally:

```sh
dsh plugin --profile web add ./release/dsh-commandcode-0.14.0.tgz
```

DSH Desktop's plugin manager can also install a local package. Open **Command Code** from the sidebar afterwards.

## Getting started

1. Open **Command Code**: the first-run guide can connect with an API key or browser authorization right inside step 1. Settings can replace, verify, or clear the key later; `COMMANDCODE_API_KEY` works as an environment fallback.
2. Pick GOAT, Pro, or Max on the Overview tab.
3. Auto-sync is enabled by default. In Models, choose the models you want; after changing model selection or reasoning settings, click **Create / Update** to publish them to DSH.
4. Return to a conversation and pick a Command Code model from the picker. The composer mini and sidebar card use their own visibility settings.

## Compatibility

The current release is installed and tested on **DSH 0.4.0-rc.1** in a real Desktop session and disposable profiles. `engines.dsh` covers the 0.3 prerelease line from 0.3.0-rc.2 and the 0.4 prerelease line. The dsh-go local engine is checked against the native plugin protocol described above rather than included in the DSH Desktop host verification suite. Detailed results for each tested host are in the [release notes](RELEASE_NOTES_0.14.0.md) and [changelog](CHANGELOG.md).

The DSH 0.4.0-rc.1 package declares Node `^24.22.3 || >=26.13.1`. This repository ran its disposable compatibility tests on Node 24.15.0; for production, use a Node version supported by DSH. This repository does not bundle or modify DSH.

## Development

```sh
npm install
npm test                 # offline test suite
npm run build:client     # build lib/client.js from src/client/*.js
npm run verify:client    # confirm the bundle matches its sources
npm run verify:host      # real-host smoke test in a disposable DSH_HOME
node scripts/build-badges.mjs  # refresh in-repo README badges (reads GitHub numbers)
```

Host code lives in `lib/`, browser code in `src/client/`, and `lib/client.js` is generated by the build; do not edit it by hand. Run `npm run build:client` after changing browser code.

`verify:host` boots a disposable DSH Web profile. It uses `dsh.cmd` from PATH by default; set `DSH_BIN` to test another CLI. Temporary files stay under `scratch/` and are not included in the package.

## Documentation

- [CHANGELOG.md](CHANGELOG.md): release history and fixes
- [RELEASE_NOTES_0.14.0.md](RELEASE_NOTES_0.14.0.md): dsh-go quick start, inline web setup, verification, and upgrade notes
- [简体中文 README](README.md)

## License

[MIT](LICENSE)
