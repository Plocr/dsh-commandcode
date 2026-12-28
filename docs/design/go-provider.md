# commandcode-go provider adapter prototype (post-0.15)

Status: **adapter, runtime lifecycle, host wiring and client consent UI are in
place on post-0.15 main; no verified Go model catalog and no real Go account
request yet.** The route stays unregistered by default in shipped 0.15.0. This
work continues the P1 gap left after that release. A read-only account check on
2026-12-28 with the current user credential returned `planId:
'individual-goat'`, `activePlanKnown: true`, `classifyAccount(...).kind:
'non-go'`, `isGo: false`; the current account is therefore correctly hidden by
the Go gate and cannot verify a Go catalog or fetch a real Go stream.

## Implemented files

- `lib/go-provider.js` — `createGoProviderAdapter(options)` returns an
  `LlmAdapter`-shaped object for the route id `commandcode-go`.
- `lib/go-runtime.js` — `createGoRuntime(options)` owns the opt-in lifecycle:
  it registers the route with `llm.registerAdapter` only while the guard
  allows a confirmed Go account, and disposes it on non-Go/unknown accounts,
  consent withdrawal, kill switch, failed persistence, or runtime disposal.
  An optional async `hasCredential` prerequisite is checked only after the
  account/consent/kill-switch gates allow; a missing or unreadable credential
  unregisters with `credential-unavailable`. Concurrent refreshes are
  serialized so overlapping notifications cannot double-register. It returns
  visible/allowed/registered/reason status for the consent UI.
- `lib/index.js` (post-0.15 main) — imports the runtime, adds the
  `goCompatKillSwitch` config field (default off, not portable), persists guard
  state in the profile state under `goCompat`, reads the account from the
  existing usage reader, resolves the key only through the existing credential
  resolver, exposes `go-compat` `status`/`enable`/`disable`/`kill-switch`
  manage operations, and probes the saved state on `ctx.inject(['llm'])`.
  Usage updates, saving a key and clearing a key trigger a runtime refresh;
  the key is consulted only after the guard allows registration and clearing
  a key does not revoke stored consent.
  The model catalog is deliberately empty until verified Go models are wired.
- `src/client/controller.js`, `src/client/copy.js` — a settings-only
  **Go tier experimental compatibility** section. It asks the host status
  action on entering Settings and renders only when the host reports a
  confirmed Go account. It shows non-official/risk text, requires an
  unchecked-by-default checkbox before calling enable, disables enable while
  the verified model catalog is missing, exposes withdraw-consent and kill
  switch/release buttons, shows version-change re-consent, and shows llm/
  registration errors. No Go marketing is added to README/market keywords.
- `tests/go-provider.test.mjs` — 8 tests using a fake fetch, fake NDJSON
  streams, fake timers and the real `lib/go-compatibility.js` guard/helpers.
- `tests/go-runtime.test.mjs` — 8 lifecycle tests with a fake `llm` service:
  default-off, explicit consent, persistence rollback, account changes,
  kill switch, missing `llm`, registration failure, idempotent disposal,
  credential-loss fail-closed behaviour and serialized concurrent refreshes.
- `tests/management-host.test.mjs` — host wiring test: a confirmed Go account
  enables the opt-in runtime, clearing the stored key unregisters it while
  retaining consent, saving a key re-registers, and a usage/account change to
  a non-Go plan unregisters again.
- `tests/client.dom-ui.test.mjs` — 1 new DOM scenario for the Go consent UI:
  consent unchecked by default, enable disabled, explicit acceptance, enable
  → registered, kill switch → forced off, release does not restore consent.
- `docs/design/provider-integration.md` — live host extension points found
  with `cordis_inspect` and the multi-account follow-up design.

The route still **has no usable model catalog**, so the client disables
enablement until verified Go models are wired (`modelCatalogReady: false` from
the host). Direct API consent alone must not be treated as a shipped feature.

## Verified DSH 0.4.0-rc.1 adapter contract

The host exposes `ctx.get('llm')` and `llm.registerAdapter(providers, adapter)`.
The base `LlmAdapter` supplies `providerInfo`, `providerRetryPolicy`,
`imageRequestPricing`, `imageRequestTarget`, `listModels`, `resolveModel` and
`prepareCall`; only `stream(options): AsyncIterable<StreamChunk>` is abstract.

- `listModels(provider)` returns `LlmModelInfo` values the host validates:
  exact provider, non-empty id/name, no duplicate ids. The host keeps only
  `provider`, `id`, `name`, `description`, `inputModalities` and `badge`.
- `resolveModel` returns `LlmResolvedModelInfo`; context lives in
  `context: { contextWindow }`, output limit in `defaultMaxTokens`, and
  reasoning in `reasoning: { efforts: [{ id, name }], defaultEffort? }`.
  An explicit reasoning effort is rejected unless the resolved model declares it.
- `prepareCall` returns `{ model, stream(options) }`; the host binds that
  registration to the call.
- `StreamChunk` shapes used by the host assembler:
  `block-start{index,blockType}`, `text-delta{index,text}`, `reasoning-delta`,
  `tool-call-delta{index,id,name?,argumentsDelta}`, `block-end{index,block}`,
  `usage{usage}`, and a terminal `finish{reason}`. Text/reasoning blocks carry
  `{type,text}`; a tool-call block carries `{type:'tool-call',id,name,arguments}`
  with a JSON-string `arguments`. Usage arrives before finish and nothing may
  follow finish. `finish.reason.kind` is `stop`, `tool-calls`, `max-tokens`,
  `aborted` or `error`; failure chunks carry `{message,code,status?}`.

## What the prototype does

- Default deny: without a guard, for a non-Go/unknown/conflicting account, or
  while a kill switch is active, it yields `finish(kind:error,
  code:GO_COMPAT_POLICY_DENIED)` before resolving a key or calling fetch.
- On an allowed request, it resolves the API key once, builds the exact
  `/v1/generate` envelope with `buildGenerateRequest`, sends the observed CLI
  headers via `buildGoGenerateHeaders`, and performs **one fetch** with
  `redirect:'error'`. There is no retry, no alternate account and no fallback
  to the paid/official provider.
- It declares a zero-retry `providerRetryPolicy` (`maxRetries: 0`).
- It turns the official NDJSON stream into DSH `StreamChunk`s: text and
  reasoning blocks, complete tool calls (`tool-call` event → block-start,
  delta, block-end), reasoning effort/model metadata, disjoint token usage,
  finish reasons and `EMPTY_RESPONSE` for an empty stop.
- Unsupported `stop` sequences, unknown models and undeclared reasoning efforts
  fail before credentials are read. Upstream 401/403 bodies are preserved
  verbatim in the terminal failure, with no fallback flag.
- Cancellation aborts fetch/reader; timeout and incomplete streams become
  `ABORTED`/`TIMEOUT`/`STREAM_CLOSED` failures, never successful empty output.
- The API key never enters generated chunks, request body, failures or logs.

## Remaining work before runtime availability

1. Runtime wiring is in place, including automatic refresh on usage/account
   changes and key save/clear. Still wire a **verified** Go model catalog
   (currently `models: () => []`, intentionally unusable) from a verified Go
   source instead of a provisional placeholder, and keep catalog failures
   explicit.
   Blocker: the available credential is GOAT, not Go. Go is reported only in
   the official CLI client and Provider API returns `403 upgrade_required`;
   no Go-plan model list or `/v1/generate` response has been captured. A Go
   subscription plus a redacted capture from official CLI 1.100.3 is required
   before advertising models. Until then `modelCatalogReady` stays `false` and
   the client keeps enable disabled; direct manage enable may register the
   route with an empty catalog but no model can be resolved.
2. The settings-only consent UI, version-change re-consent and kill-switch
   buttons are in place. Still add the experimental-mode status strip/panel
   marker, and keep Go out of market keywords and README marketing.
3. Add structured error presentation for 401/403 and confirm the host's retry
   coordinator never retries or downgrades a Go request (zero-retry policy is
   declared, but the live host path is not exercised yet).
4. Integrate only after separate consent and a real Go account can verify
   chat, tool calls, reasoning, cancellation, long output and quota. Until
   then the feature remains off and unavailable in shipped releases.

`imageRequestTarget` is currently a pass-through of the host image metadata per
the base adapter contract; the Go CLI image path is not yet verified and no
image model is advertised. Any image block (inline, attachment, offloaded, or
inside a tool result) is explicitly rejected with `UNSUPPORTED_CONTENT` before
key resolution or fetch. Inline compatibility conversion also validates
supported MIME types and strict base64. See [vision audit](vision-audit.md).
The provisional default model id is a placeholder, not a verified Go model.
