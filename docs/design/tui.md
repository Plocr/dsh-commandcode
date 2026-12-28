# Standalone terminal usage dashboard (post-0.15)

Status: **initial read-only TUI implemented on post-0.15 main; not part of the
shipped 0.15.0 release.** It is an independent terminal program; it does not
require the DSH Web UI or plugin host services.

## Entry points

- Package bin: `commandcode-tui` (package.json `bin` → `lib/tui.js`).
- Direct: `node lib/tui.js`.
- From this repository: `npm run tui -- --help`.

Examples:

```powershell
# Live account view (key only from the environment; never stored or printed)
$env:COMMANDCODE_API_KEY = '...'
node lib/tui.js
node lib/tui.js --once
node lib/tui.js --base-url https://api.commandcode.ai --key-env COMMANDCODE_API_KEY --interval 20

# Offline deterministic frame from a saved usage report JSON (no network/key)
node lib/tui.js --snapshot usage-report.json --once --no-color
```

## Options and keys

- `--once` — render one frame and exit.
- default when stdout/stdin are both TTY — interactive raw-mode screen with
  `q`/Ctrl-C to quit and `r` to refresh immediately.
- `--interval <1–3600>` — automatic refresh seconds (default 30).
- `--base-url <http/https URL>` — read-only usage API root
  (default `https://api.commandcode.ai`).
- `--key-env <NAME>` — environment variable holding the API key
  (default `COMMANDCODE_API_KEY`; must be a valid environment variable name).
- `--snapshot <FILE>` — replay a saved usage report JSON; no network or key
  needed. Must be a JSON object.
- `--width <40–160>` — render width; default is terminal width capped at 120.
- `--color auto|always|never`, `--no-color` — ANSI colors; `NO_COLOR` disables
  color in auto mode.

## Frame contents

- Account name/id and plan name/status/source.
- Usage period counters: total/completed/failed requests, success rate,
  estimated service dollar cost, input/output/total tokens.
- Credit windows:
  - monthly known ledger with bar, used/cap/remaining credits, or known
    balance with cap explicitly unknown;
  - rolling 5-hour and weekly windows with used/cap bars and reset countdowns
    (`resetAt` minus now), or explicit unknown halves when only one side is
    reported.
  - purchased/free credits when the account reports them.
- Endpoint failures and warnings, each bounded and redacted.
- Refresh errors are shown in-frame without dropping the last good report.

Unknown values print textually unknown (`未知` / `不可用`) and are never
invented as zero.

## Privacy properties

- The API key is read only from the chosen environment variable; there is no
  login, prompt, key file writer or key echo.
- The program uses only the same read-only usage endpoints as the settings
  page and sends the key in request headers, never in a prompt/body.
- Snapshot mode never accesses the network and needs no key.
- All external report strings and error messages pass through
  `lib/redaction.js` (token shapes, Bearer, provider tokens, URL credentials
  and query parameters, sensitive headers), and failure detail is bounded.
- The key is never included in CLI help, parse results, errors or frames.

## Tests

`tests/tui.test.mjs` covers:

- flag parsing/defaults, invalid interval/base URL/key-env/width/color/unknown
  flags, and `NO_COLOR`;
- snapshot JSON loading, invalid/non-object/missing-file failures;
- rendered account/plan/usage/cost/tokens/monthly/5-hour/weekly bars, reset
  countdowns, unknown halves, redacted failure tokens, interactive footer and
  refresh-error redaction;
- `runCli` help/version, non-interactive `--snapshot --once`, missing key, and
  redacted CLI parse errors (using in-memory non-TTY output streams).
- simulated raw-TTY interactive path with injected stdin/stdout/process event
  sources: `r` re-reads a modified snapshot and redraws, `q` and Ctrl-C exit
  cleanly, `setRawMode(true/false)` is restored, stdin pauses and its data
  listener is removed, and the SIGINT listener is registered then removed.

## Still missing

- Automated raw-TTY behavior is tested with injected TTY-like streams, but not
  through an actual OS pseudo-terminal (`node-pty`/ConPTY/POSIX PTY); real
  terminal resize/width-change events and terminal-driver quirks remain
  unverified.
- It shows account usage only; it does not read DSH session/task usage, model
  catalog/sync, model preferences, diagnostics or Go runtime state, and is not
  embedded in DSH Desktop or the native dsh-go panel.
- No interactive API-key entry (environment variable or snapshot only), no
  mouse support, no localization switch beyond the current Chinese labels.
- Terminal width is applied to bar sizing and dividers; very narrow terminals
  still rely on terminal wrapping for long content lines.
