# Provider integration path (post-0.15 follow-up)

Status: **design investigation + Go adapter/runtime, verified Go model snapshot, and settings-only consent UI; post-0.15 main also has a default-off multi-account host prototype (`lib/multi-account-host.js`) wired via the `account-pool` manage action.** Real Go account acceptance has completed two minimal `/v1/generate` requests (reasoning/max-tokens and tool-calls) with HTTP 200; still missing a live plain text-delta/cancellation/401/403/429/quota matrix, native Go status marker, multi-account UI, and two-credential live gateway acceptance. 0.15.0 itself shipped none of this wiring.
This note records the live DSH host APIs discovered after the 0.15.0 release,
so the remaining P1 gaps can be implemented without guessing.

## Verified host extension points (DSH 0.4.0-rc.1)

`cordis_inspect` on the live host reported:

- **`llm` service** (`ctx.get('llm')` / `ctx.inject(['llm'])`):
  - `registerAdapter(providers: string[], adapter: LlmAdapter)` registers a
    concrete provider route, with disposal tied to the calling plugin.
  - `registerConfigurableProviders(entries)` declares dormant/configurable
    provider routes for a settings surface.
  - `registerModelDiscovery(settingsNs, discover)` lets the plugin answer
    model discovery for its own namespace.
  - `stream(options)` is the streaming call API; `llm/stream` is a public
    waterfall `(options, next) => AsyncIterable<StreamChunk>`.
- **`piAiProviders` service**: `register(provider, profile)` adds one route to
  the pi-ai adapter. `PiAiProviderProfile` supports `apiKeyEnv`, `displayName`,
  `api`, `baseURL`, a full `models` list, `headers`, retry policy, etc.
- **`llm` adapter contract**: `providerInfo`, `providerRetryPolicy`,
  `imageRequestPricing`, `imageRequestTarget`, `listModels`, `resolveModel`,
  `prepareCall`, and `stream`. `stream` yields `StreamChunk` values
  (`block-start`, `text-delta`, `reasoning-delta`, `tool-call-delta`,
  `block-end`, `usage`, `finish`).
- `llm/stream` callers can wrap a resolved adapter's stream, retry before any
  useful output, or short-circuit with their own chunks. This is the public
  seam that was missing from the 0.15.0 account-pool document.

## Go experimental provider

The prototype `createGoProviderAdapter` (`lib/go-provider.js`, see
`go-provider.md`) can be registered as the single route
`commandcode-go` through `llm.registerAdapter`. It uses the existing
`lib/go-compatibility.js` guard for consent and `/v1/generate` wire helpers.
Registration should happen only while all of the following hold:

1. the account is explicitly classified as a Go plan (`individual-go`,
   `individual-go-v1`; unknown/conflict stays hidden);
2. the user has accepted the current consent and header fingerprints;
3. the kill switch is off.

When any condition changes, the registration must be disposed; removing the
provider route is the user-visible "off". A failed/older Go request must never
fall back to the paid provider or the normal `llm-pi-ai` route.

Update (post-0.15 main): runtime registration, `ctx.inject(['llm'])`, guard
persistence, `hasCredential` fail-closed behaviour, the settings-only consent
dialog and the real usage/account classifier are wired. `lib/go-models.js`
stores the verified 70-model Go snapshot from the official CLI remote catalog
`GET /provider/v1/models?view=client`; `lib/index.js` now passes
`models: () => goProviderModels()` and reports `modelCatalogReady: true` only
when that non-empty snapshot exists. Real Go requests (2026-12-28) confirmed
`POST /v1/generate` HTTP 200, CLI headers, real NDJSON reasoning/tool/usage/
finish events and StreamChunk conversion; see `go-provider.md` for redacted
details and `go-compat.md` for updated facts. Remaining: live plain text-delta,
cancellation/timeout, 401/403/429/quota error bodies, image inputs, multi-turn
tool results, native Go status strip/panel marker, stale-catalog refresh
process, and live host retry-coordinator verification. No key or Authorization
value was printed, stored or written into the repository.

## Multi-account and dedicated model routing

`llm/stream` makes an account-pool wrapper technically possible:

1. register one route per credential-backed upstream (or a small internal
   family) with `piAiProviders.register`;
2. register a composite adapter for a public route with `llm.registerAdapter`;
3. choose an account before the call, invoke the selected route via
   `ctx.llm.stream`, and only switch after a failure that occurred before any
   text/reasoning/tool output, reporting the switch reason;
4. never switch after content was emitted, never share keys between accounts,
   and never retry a request that could already be billed without recording
   the attempt and the user-visible reason.

Update (post-0.15 main): `lib/multi-account-host.js` now implements the composite-adapter path with
`piAiProviders.register` + `llm.registerAdapter(['commandcode-pool'], adapter)`, invoked from
`lib/index.js` through the `account-pool` manage action (default off; state in profile state; no client UI).
Each enabled pool account gets one internal pi-ai profile cloned from the current Command Code source profile
with only `apiKeyEnv` replaced by the account's credentialRef. The composite adapter routes each attempt with
`account-pool.select()` and `ctx.llm.stream({ provider: internalRoute })`; the existing router switches only on an
explicit RATE_LIMIT/QUOTA/AUTH rejection before any visible output. `tests/multi-account-host.test.mjs` has 14 tests
(13 host-module + 1 apply/manage wiring test) and `tests/multi-account-router.test.mjs` has 14 tests; the host module
also supports optional multi-protocol `getSourceProfiles()` composition and `skipMissingCredentials` opt-in (both
implemented and tested in the module, not yet passed by `lib/index.js`; see `multi-account.md` §10.3). Cordis `llm/stream` waterfall `next()` may be called only once, so
the supported seam is the composite adapter calling `llm.stream()` afresh for every attempt (not replaying
inside one waterfall listener).

Open problems that prevent calling this complete:

- per-account upstream routes (`commandcode-pool-acct-<base64url(id)>`) still
  appear in `llm.listProviders()` / model catalogs because DSH 0.4.0-rc.1 has
  no hide/internal-route facility; the client model selector can show duplicate
  models. A complete product needs host/client visibility control or an
  in-plugin protocol implementation;
- `providerRetryPolicy` from an adapter is captured at registration, while a
  TPM/RPM key pool needs per-request failover rather than the host's generic
  429 retry;
- `account-pool` manage actions exist, but there is no account list/manage UI,
  no serving-account/cooldown indicator, and the composite route copies only
  the first non-empty source profile (one protocol) of the current plan;
- real 429/quota/401 fixtures with two credentials are required to prove that
  no request is double-billed and that the UI names the serving account.

These gaps, plus the absence of a two-credential live 429/quota/AUTH
acceptance, are why this remains default-off with no account picker in the
shipped client; see `multi-account.md` sections 9–10 for the exact state.
