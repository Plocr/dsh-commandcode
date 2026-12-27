<p align="center"><strong>English</strong> | <a href="README.md">简体中文</a></p>

<p align="center">
  <img src="assets/logo-native.png" width="112" height="112" alt="Command Code for DSH">
</p>

<h1 align="center">Command Code for DSH</h1>

<p align="center">Use Command Code subscription models inside DeepSeek Harness</p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Plocr/dsh-commandcode?style=flat-square&color=4B36D9&labelColor=18181B"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="DSH 0.4.0" src="https://img.shields.io/badge/DSH-0.4.0-4B36D9?style=flat-square&labelColor=18181B"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/License-MIT-3F3F46?style=flat-square"></a>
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
- Browser sign-in obtains a new Command Code API key; it does not log you into DSH. If you already have a working key or environment variable, you do not need it. Choosing **Authorize in browser** creates a one-time callback bound to `127.0.0.1` with a random state value, tries to open your default browser, and keeps an **Open Command Code authorization** button in Settings as the manual fallback. The link stays valid for 15 minutes. Leaving Settings does not cancel it; returning resumes the attempt, and **Cancel sign-in** ends it explicitly.
- The optional `web_search` and `commandcode_usage` tools share the same credential. Paid model calls are opt-in for diagnostics, and the confirmation text says when a test may consume quota.

**Connection recovery**

- Bounded retries handle transient network errors and selected upstream status codes.
- For long contexts, the plugin can use DSH's pruner to shrink oversized tool results near the gateway limit, then retry or compact if the gateway rejects the request. The thresholds follow the host version.

**Plugin updates**

- Settings shows the installed version. **Check for updates** asks the host to read the latest stable GitHub Release, compare SemVer, and report a newer release, up to date, a local build ahead of the release, or an error.
- This check is read-only. It never downloads or installs a plugin, overwrites files, or changes configuration. When a newer release exists, it only links to the release notes and tarball.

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

Requires DSH `^0.3.0-rc.2` or `>=0.4.0-alpha.1 <0.5.0-0`. The current release is **0.12.2**.

Install from GitHub:

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.12.2
```

Or download [dsh-commandcode-0.12.2.tgz](release/dsh-commandcode-0.12.2.tgz) from the release and install it locally:

```sh
dsh plugin --profile web add ./release/dsh-commandcode-0.12.2.tgz
```

DSH Desktop's plugin manager can also install a local package. Open **Command Code** from the sidebar afterwards.

## Getting started

1. Open **Command Code**, then either enter an API key or choose **Authorize in browser** under Settings. `COMMANDCODE_API_KEY` works as an environment fallback.
2. Pick GOAT, Pro, or Max on the Overview tab.
3. Auto-sync is enabled by default. In Models, choose the models you want; after changing model selection or reasoning settings, click **Create / Update** to publish them to DSH.
4. Return to a conversation and pick a Command Code model from the picker. The composer mini and sidebar card use their own visibility settings.

## Compatibility

The current release is installed and tested on **DSH 0.4.0-rc.1** in a real Desktop session and disposable profiles. `engines.dsh` covers the 0.3 prerelease line from 0.3.0-rc.2 and the 0.4 prerelease line. Detailed results for each tested host are in the [release notes](RELEASE_NOTES_0.12.2.md) and [changelog](CHANGELOG.md).

The DSH 0.4.0-rc.1 package declares Node `^24.22.3 || >=26.13.1`. This repository ran its disposable compatibility tests on Node 24.15.0; for production, use a Node version supported by DSH. This repository does not bundle or modify DSH.

## Development

```sh
npm install
npm test                 # offline test suite
npm run build:client     # build lib/client.js from src/client/*.js
npm run verify:client    # confirm the bundle matches its sources
npm run verify:host      # real-host smoke test in a disposable DSH_HOME
```

Host code lives in `lib/`, browser code in `src/client/`, and `lib/client.js` is generated by the build; do not edit it by hand. Run `npm run build:client` after changing browser code.

`verify:host` boots a disposable DSH Web profile. It uses `dsh.cmd` from PATH by default; set `DSH_BIN` to test another CLI. Temporary files stay under `scratch/` and are not included in the package.

## Documentation

- [CHANGELOG.md](CHANGELOG.md): release history and fixes
- [RELEASE_NOTES_0.12.2.md](RELEASE_NOTES_0.12.2.md): browser sign-in fix, verification, and upgrade notes
- [简体中文 README](README.md)

## License

[MIT](LICENSE)
