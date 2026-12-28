# Diagnostic and probe privacy audit — post-0.15 progress

Status: **hardening implemented on post-0.15 main; not part of the shipped
0.15.0 release.** Diagnostic checks issue one explicit model request; no
prompt/tool-stream content is returned as telemetry or stored by this helper.

## Implemented now

- `lib/redaction.js` — shared text redactor used by diagnostics, probes and
  bridge errors:
  - removes exact known secrets (4+ characters) and their URL-encoded forms;
  - extracts values of sensitive headers (`authorization`, `key`,
    `token`, `secret`, `credential`, `cookie` names) and, for Cookie /
    Set-Cookie headers, each individual cookie value as well;
  - masks common credential shapes: private-key blocks, URL user-info,
    Bearer tokens, `sk-`/`pk-` style keys, GitHub/npm/AWS/Google/Slack
    tokens and JWTs;
  - masks secret-bearing URL query parameters (`api_key`, `access_token`,
    `refresh_token`, `token`, `secret`, `password`);
  - redaction is applied before fixed-length truncation so a cut cannot
    leave half a secret.
- `lib/diagnostics.js` and `lib/probe.js`
  - both now use the shared redactor instead of separate ad-hoc loops;
  - probes now also treat `credential` and `cookie` header names as
    sensitive (the previous probe filter omitted them);
  - `describeAnswer` applies token-shape redaction to its quoted detail;
  - diagnostic failure detail from upstream HTTP answers and thrown errors
    is redacted before it crosses the bridge.
- `lib/bridge.js`
  - an unexpected handler exception has its message passed through the
  shared redactor before the browser sees it (token-shaped values and
  secret-bearing query parameters are masked without knowing the key).
- `lib/index.js`
  - host warning logs, sync diagnostics, session-usage gap messages,
    `readCatalog` failure messages and the thrown session-usage errors that
    interpolate raw exception text now pass through the same redactor;
  - no other module emits host logger warnings directly.
- `lib/usage.js`
  - only when every standard account endpoint fails (and only for a 429
    response) `getJson` reads at most 4 KiB of the error response and
    immediately cancels the rest of the stream; the input to
    `quotaSignalInPayload` is either the bounded JSON error envelope or the
    bounded raw slice, neither of which is retained;
  - the reader inspects only known error fields (`code`, `type`, `message`
    and nested `error`/`errors`/`details`/`detail`) for an allowlisted quota
    code or quota wording. Account metadata and arbitrary future fields are
    not interpreted;
  - the only value kept is a boolean on the private per-endpoint result used
    to choose `report.blocked` (`quota-exhausted` only when all failed
    endpoints carry the signal, otherwise `rate-limited`). `failures` strings
    remain `<path>: HTTP <status>`; error messages, codes from the body and
    the body itself never enter the report, logs or UI;
  - a stream or parse failure while inspecting the body degrades to "no quota
    signal observed" and never replaces the HTTP status or throws.
- Tests
  - `tests/redaction.test.mjs`: exact/encoded secret, token-shape matrix,
    sensitive header extraction (including cookie values), short-secret
    non-corruption and truncation;
  - diagnostics: encoded secrets, cookies, query credentials and thrown
    exception messages across connection/tools/stream modes;
  - probe: answer and network-error paths for credentials, cookies,
    encoded secrets and token shapes;
  - bridge: thrown handler token shapes masked before the JSON response.
  - usage: all-429 quota wording/code vs ordinary rate limit, partial signal
    not named, a 4 KiB bounded read that cancels the stream (a phrase beyond
    the bound is not read), and a marker in the error body never appearing in
    the report or `describeUsage`.

## Privacy properties kept

- No API key is included in request bodies sent by diagnostics/probes; the
  credential stays in request headers.
- Diagnostic responses keep only status, trimmed/redacted detail, timing,
  usage counters and stable classification — not the full raw body.
- Browser-auth callbacks still never return the credential; key state is a
  masked preview only.
- No telemetry or diagnostic upload is added.
- Account 429 error bodies are inspected only up to a 4 KiB bound; only a
  boolean quota signal survives that inspection, so raw error text is never
  included in `failures`, the report, logs or UI.

## Still missing / limits

- Arbitrary non-sensitive header names whose values happen to be secret and
  an unpatterned token (for example a fake custom token with no recognizable
  shape) are not guaranteed to be redacted in bridge-level errors, because
  the bridge has no credential context. Diagnostics/probes do receive the
  exact apiKey and sensitive header values.
- A non-sensitive header name whose value happens to be a secret with no
  recognizable token shape is unknown to the redactor; diagnostics/probes
  only know values from the configured sensitive header names and apiKey.
- Redaction reduces accidental disclosure; it does not prove an arbitrary
  upstream body contains no proprietary text. Diagnostic detail is still
  bounded to 300 characters per answer/error.
- A visual/real end-to-end check of the settings card against live upstream
  errors with real credentials is not performed (no real keys in this
  workspace).
- The 4 KiB bound can miss quota wording placed later in an unusually long
  error body; such a response stays `rate-limited`. Mixed failure states or
  only some endpoints carrying the signal are deliberately not named, and no
  live upstream 429 fixture was exercised (local Response fixtures only).
