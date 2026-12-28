# Provider integration path (post-0.15 follow-up)

Status: **design investigation + Go adapter/runtime and settings-only consent UI; post-0.15 main has host manage wiring but no verified model catalog, native status marker or real-Go acceptance.** 0.15.0 itself shipped none of this wiring.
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

Remaining work: register inside `apply` via `ctx.inject(['llm'])`, persist
guard state in the plugin/profile, add the consent dialog and status strip/
panel indicator, wire the real account classifier, and perform a controlled
real-Go-account verification. The prototype is tested only with fake streams.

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

Open problems that prevent calling this complete:

- per-account upstream routes would also appear in `modelController` unless
  the host offers a way to hide internal routes, or the plugin implements the
  complete paid API protocol itself;
- `providerRetryPolicy` from an adapter is captured at registration, while a
  TPM/RPM key pool needs per-request failover rather than the host's generic
  429 retry;
- the existing `profileState.canonical` status model has no account-field
  hydration, so a grouped provider's badge and model metadata need changes;
- real 429/quota/401 fixtures with two credentials are required to prove that
  no request is double-billed and that the UI names the serving account.

These gaps are why 0.15.0 ships `lib/account-pool.js` only as a tested module
and does not expose a misleading account picker.
