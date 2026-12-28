# commandcode-go provider adapter prototype (post-0.15)

Status: **isolated adapter prototype with fake-stream tests; not registered
with DSH yet.** This work continues the P1 gap left after the 0.15.0 release.
No real Command Code Go account or network request was used.

## Implemented files

- `lib/go-provider.js` — `createGoProviderAdapter(options)` returns an
  `LlmAdapter`-shaped object for the route id `commandcode-go`.
- `lib/go-runtime.js` — `createGoRuntime(options)` owns the opt-in lifecycle:
  it registers the route with `llm.registerAdapter` only while the guard
  allows a confirmed Go account, and disposes it on non-Go/unknown accounts,
  consent withdrawal, kill switch, failed persistence, or runtime disposal.
  It returns visible/allowed/registered/reason status for a future consent UI.
- `tests/go-provider.test.mjs` — 8 tests using a fake fetch, fake NDJSON
  streams, fake timers and the real `lib/go-compatibility.js` guard/helpers.
- `tests/go-runtime.test.mjs` — 7 lifecycle tests with a fake `llm` service:
  default-off, explicit consent, persistence rollback, account changes,
  kill switch, missing `llm`, registration failure, idempotent disposal.
- `docs/design/provider-integration.md` — live host extension points found
  with `cordis_inspect` and the multi-account follow-up design.

The prototype and runtime controller are **not imported by `lib/index.js`**;
consent UI/profile persistence still have to be wired deliberately.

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

1. Wire `createGoRuntime` inside `apply` via `ctx.inject(['llm'])`, pass the
   real account reader/credential resolver/model catalog and profile-backed
   `saveState`, and call `refresh()` on account/config changes or unload.
2. Render the explicit consent
   (unchecked by default, risks and non-official status), version-change
   re-consent, the experimental-mode status strip/panel marker and the
   one-click kill switch. Do not put Go in market keywords or README marketing.
3. Populate the model catalog from a verified Go source instead of the
   provisional placeholder; keep catalog failures explicit.
4. Add structured error presentation for 401/403 and confirm the host's retry
   coordinator never retries or downgrades a Go request (zero-retry policy is
   declared, but the live host path is not exercised yet).
5. Integrate only after separate consent and a real Go account can verify
   chat, tool calls, reasoning, cancellation, long output and quota. Until
   then the feature remains off and unavailable in shipped releases.

`imageRequestTarget` is currently a pass-through of the host image metadata;
the Go CLI image path is not yet verified and no image model is advertised.
The provisional default model id is a placeholder, not a verified Go model.
