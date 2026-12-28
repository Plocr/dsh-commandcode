# commandcode-go provider adapter prototype (post-0.15)

Status: **verified Go model catalog snapshot, adapter/runtime/host wiring, client
consent UI and basic real Go account acceptance are in place (post-0.15 main).**
The route stays unregistered by default in shipped 0.15.0; enabling it still
requires a confirmed Go account, explicit current consent and the kill switch
being off. On 2026-12-28 a real Go credential (`planId=individual-go-v1`,
`activePlanKnown=true`, `classifyAccount(...).kind='go'`, `isGo=true`,
credits monthly 10 / purchased 0 / free 0) completed two minimal `/v1/generate`
requests with HTTP 200: a `deepseek/deepseek-v4.1-flash` reasoning request and a
`moonshotai/Kimi-K2.7-Code` tool-call request. The earlier `individual-goat`
read-only result is historical; the Go gate now hides/denies that old account
and allows only the confirmed Go one. No key or Authorization value is stored
or printed by these checks.

## Implemented files

- `lib/go-provider.js` — `createGoProviderAdapter(options)` returns an
  `LlmAdapter`-shaped object for the route id `commandcode-go`. Its
  `DEFAULT_GO_MODELS` is now the verified snapshot from `lib/go-models.js`
  (options.models remains an override for tests/deployments).
- `lib/go-models.js` — frozen, reviewable `GO_MODEL_SNAPSHOT` of the 70 Go-plan
  models taken from the official CLI remote catalog endpoint
  `GET https://api.commandcode.ai/provider/v1/models?view=client`
  (`catalogVersion 8b7e791c1520d73e2b41fc336971713f3a64dc93914725525cd041fa3d201814`,
  captured 2026-12-28, 144 catalog entries filtered by CLI 1.100.3 Go plan
  access). Exports `GO_PROVIDER_MODELS`, `goProviderModels()` and
  `isGoModelCatalogReady()`.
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
  The model catalog is now the verified snapshot via `goProviderModels()`; the
  manage status `modelCatalogReady` is `isGoModelCatalogReady()` (true only when
  the verified non-empty snapshot is present).
- `src/client/controller.js`, `src/client/copy.js` — a settings-only
  **Go tier experimental compatibility** section. It asks the host status
  action on entering Settings and renders only when the host reports a
  confirmed Go account. It shows non-official/risk text, requires an
  unchecked-by-default checkbox before calling enable, disables enable while
  the verified model catalog is missing, exposes withdraw-consent and kill
  switch/release buttons, shows version-change re-consent, and shows llm/
  registration errors. No Go marketing is added to README/market keywords.
- `tests/go-provider.test.mjs` — 21 tests using a fake fetch, fake NDJSON
  streams, fake timers and the real `lib/go-compatibility.js` guard/helpers.
  Beyond the original 9 core cases they cover: pure text-delta split across
  byte boundaries; empty stop / missing tool call / `pause_turn` failing closed
  (never auto-continue); missing/incomplete usage never inventing figures; long
  multi-chunk output closed on max-tokens; complete tool-call emitted once and
  invalid arguments rejected; 401/402/403/429/quota classification with echoed
  credential redaction on every failure surface; stalled fetch/stream timeout
  and abort cleanup; dropped connection as TRANSPORT with the partial block
  kept; abort settling pending credential/catalog lookups; multi-turn
  assistant tool-call + tool-result envelope mapping; unsupported
  content/role/system preflight rejection before key resolution or fetch.
- `tests/go-models.test.mjs` — 3 tests: snapshot provenance/filter/frozen
  invariants, default adapter catalog/listModels/resolveModel metadata with
  fail-closed unknown models, and runtime registration only after consent with
  the 70-model catalog exposed through the registered adapter.
- `tests/go-runtime.test.mjs` — 8 lifecycle tests with a fake `llm` service:
  default-off, explicit consent, persistence rollback, account changes,
  kill switch, missing `llm`, registration failure, idempotent disposal,
  credential-loss fail-closed behaviour and serialized concurrent refreshes.
- `tests/management-host.test.mjs` — host wiring test: a confirmed Go account
  enables the opt-in runtime (`modelCatalogReady: true`, registered adapter
  lists 70 models), clearing the stored key unregisters it while retaining
  consent, saving a key re-registers, and a usage/account change to a non-Go
  plan unregisters again.
- `tests/client.dom-ui.test.mjs` — 1 new DOM scenario for the Go consent UI:
  consent unchecked by default, enable disabled, explicit acceptance, enable
  → registered, kill switch → forced off, release does not restore consent.
- `docs/design/provider-integration.md` — live host extension points found
  with `cordis_inspect` and the multi-account follow-up design.

The host now reports `modelCatalogReady: true` for a confirmed Go account with
the verified snapshot; the settings-only consent UI still requires explicit
unchecked-by-default acceptance before registering anything. Direct API consent
alone is not a shipped feature; releases keep the route off by default.

## Verified Go model catalog (2026-12-28)

- **Official CLI endpoint**: static inspection of `command-code@1.100.3`
  (`dist/cli.mjs`) found `Si="/provider/v1/models?view=client"` as the remote
  catalog URL fetched by `createModelCatalogManager` with only
  `accept: application/json` and conditional `if-none-match`; the CLI also
  embeds a fallback catalog and parses `{ schemaVersion, catalogVersion,
  refreshAfterSeconds, roles, data }`.
- **Real fetch**: anonymous `GET https://api.commandcode.ai/provider/v1/models?view=client`
  returned HTTP 200, 144 entries, `schemaVersion: 1`, `refreshAfterSeconds: 900`,
  `catalogVersion: 8b7e791c1520d73e2b41fc336971713f3a64dc93914725525cd041fa3d201814`.
  No credential was sent for this public catalog request.
- **Go plan filter**: the CLI bundle plan access table ranks
  `individual-go`, `individual-go-v1` before GOAT/Pro/Max/Ultra; a model is
  selectable only when not `hidden`, category is `opensource`, and
  `minimumPlan` rank is within the plan's rank (models with no `minimumPlan`
  fall back to category access). Applying this to `individual-go-v1` produced
  **70** eligible models out of 144 (25 `individual-go` hidden + 16 GOAT
  `individual-goat/opensource` + premium models excluded).
- **Snapshot**: `lib/go-models.js` stores each of the 70 ids/names,
  `contextWindow` (`context_length`), `maxTokens` only where the vendor states
  `maxOutputTokens`, `reasoning` only where `reasoningEfforts` is declared,
  `upstreamInputModalities` for audit, plus `minimumPlan`, `category`, `zdr`.
  No model id or capability was invented. Aliases are omitted. The DSH provider
  advertises `inputModalities: ['text']` for every entry because the Go adapter
  still rejects image/file inputs fail-closed; upstream image capability is
  recorded only in the audit field.
- **Staleness**: this is a frozen snapshot tied to the vendor
  `catalogVersion`/date above; a future catalog change needs deliberate
  re-verification and snapshot regeneration rather than runtime guessing.

## Real Go account requests (2026-12-28, key only in memory)

Both requests used the real Go credential through `createGoProviderAdapter`
(`guard` enabled for the read-only `individual-go-v1` account; `buildGenerateRequest`
with a neutral `workingDir: '/'`, `maxTokens` small; key and Authorization were
never printed, logged or written to the repository) and verified headers:
`POST /v1/generate`, Authorization present, `content-type: application/json`,
`user-agent: cli`, `x-command-code-version: 1.100.3`,
`x-cli-environment: production`, `x-cli-surface: cli`,
`x-taste-learning: false`, and no `x-co-flag` or SSE `accept`.

1. **Reasoning request** — model `deepseek/deepseek-v4.1-flash`, user prompt
   `Reply with only the single word: pong`, `max_tokens: 32`, temperature 0.
   HTTP **200**. Upstream NDJSON event types: `start`, `start-step`,
   `reasoning-start`, 14× `reasoning-delta`, `reasoning-end`, `finish-step`,
   `finish`. `finishReason`/`rawFinishReason` were both `length` → DSH
   `finish.kind = 'max-tokens'`; `totalUsage` was input 7590
   (`inputTokenDetails.noCacheTokens: 166`, `cacheReadTokens: 7424`), output 32
   (`reasoningTokens: 32`, text 0), total 7622. The adapter emitted
   `block-start(reasoning)`, 14× `reasoning-delta`, `block-end(reasoning
   text length 143)`, `usage {inputTokens:166, cacheReadTokens:7424,
   outputTokens:32, reasoningTokens:32, totalTokens:7622}`, `finish(max-tokens)`.
   No text-delta occurred because all 32 output tokens were reasoning; no raw
   body or reasoning text is reproduced here.
2. **Tool-call request** — model `moonshotai/Kimi-K2.7-Code`, one tool `ping`
   (`{type:'object', properties:{}}`), prompt to call `ping` once,
   `max_tokens: 256`, temperature 0. HTTP **200**. Upstream event types:
   `start`, `start-step`, `reasoning-start`, 4× `reasoning-delta`,
   `reasoning-end`, `tool-input-start`, `tool-input-delta`, `tool-input-end`,
   `tool-call`, `finish-step`, `finish`. The complete `tool-call` had
   `toolName: ping`, `input: {}` (object), and a 29-character toolCallId.
   `finishReason` was `tool_calls` (`rawFinishReason: tool_calls`) → DSH
   `finish.kind = 'tool-calls'`; `totalUsage` input 7343 (noCache 7343,
   cacheRead 0), output 41 (text 12, reasoning 29), total 7384. The adapter
   emitted reasoning block, then one tool block:
   `block-start(tool-call)`, `tool-call-delta {id, name:'ping',
   argumentsDelta:'{}'}`, `block-end {type:'tool-call', id, name:'ping',
   arguments:'{}'}`, `usage {inputTokens:7343, outputTokens:41,
   reasoningTokens:29, cacheReadTokens:0, totalTokens:7384}`, `finish(tool-calls)`.
   The upstream `tool-input-start/delta/end` events are ignored on purpose; the
   complete `tool-call` is emitted once, so no duplicate call is produced.

## Real Go account requests (2026-12-29): boundary matrix

Same real Go credential (`planId=individual-go-v1`, supplied only through an
environment variable to a scratch runner; never printed or written to the
repository), through `createGoProviderAdapter` with the enabled guard and the
70-model snapshot. Seven boundary cases were exercised live (evidence JSON kept
in the gitignored scratch directory):

1. **Plain text stream** — `deepseek/deepseek-v4.1-flash`, `reasoningEffort:
   'off'`, `maxTokens: 24`: 1 fetch; `block-start(text)`, 1 `text-delta`
   (2 chars), `block-end`, `usage {inputTokens:15, outputTokens:2,
   totalTokens:17}`, `finish(stop)`.
2. **Long output** — same model, `maxTokens: 400`: 104 `text-delta` chunks,
   630 chars, `usage {inputTokens:34, outputTokens:396, totalTokens:430}`,
   `finish(stop)` — multi-chunk stream closes cleanly.
3. **Multi-turn tool-result round trip** — history carries a system text, a
   user text, an assistant `tool-call` (`call_live_1`, `ping`, `{}`) and a user
   `tool-result` (`pong`) followed by a text, with the `ping` tool declared:
   1 fetch, `usage.inputTokens: 331` (envelope accepted upstream), 1
   `text-delta` (2 chars), `finish(stop)`.
4. **Caller cancellation mid-stream** — aborted after the first reasoning
   delta: settles in ~1.3 s with `finish(aborted, failure.code='ABORTED')`,
   1 fetch, no retry or second attempt.
5. **Invalid credential (401)** — bogus `user_` key: 1 fetch, `finish(error)`
   with `failure.status=401`, `failure.code='AUTH'`; the bogus key never
   appears in chunks or messages.
6. **Image input fail-closed** — image block in the user content: 0 fetches,
   0 key resolutions, `finish(error)` with `failure.code='UNSUPPORTED_CONTENT'`
   and the inline image data not echoed.
7. **Timeout budget** — `timeoutMs: 1`: `finish(error)` with
   `failure.code='TIMEOUT'`, 1 fetch attempt aborted, no retry.

Still not exercised live: 402/403 (`upgrade_required`)/429/quota error bodies
(triggering them needs quota exhaustion or a paid-tier model, not deliberately
burned), a real pause-turn/long continuation beyond max-tokens, and the live
host retry-coordinator path. Local boundary tests cover every one of these
shapes against fake streams (see `tests/go-provider.test.mjs`).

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

1. Verified model catalog and runtime wiring are now in place (70-model frozen
   snapshot + `modelCatalogReady: true`). Still define a deliberate refresh
   process when the vendor catalogVersion changes; the snapshot must not be
   silently mutated at runtime.
2. The settings-only consent UI, version-change re-consent and kill-switch
   buttons are in place. Still add the experimental-mode status strip/panel
   marker, and keep Go out of market keywords and README marketing.
3. Add structured error presentation for 401/403 and confirm the host's retry
   coordinator never retries or downgrades a Go request (zero-retry policy is
   declared, but the live host path is not exercised yet).
4. Real-account acceptance is still incomplete: plain live `text-delta`,
   cancellation/timeout, 401/403/429/quota, image inputs, long output and
   multi-turn tool-result round trips have not been exercised against the
   vendor. Keep the route default-off until that matrix is complete; the two
   verified minimal requests (reasoning + tool call) do not prove every path.

`imageRequestTarget` is currently a pass-through of the host image metadata per
the base adapter contract; the Go CLI image path is not yet verified and the
snapshot advertises `inputModalities: ['text']` only. Any image block (inline,
attachment, offloaded, or inside a tool result) is explicitly rejected with
`UNSUPPORTED_CONTENT` before key resolution or fetch. Inline compatibility
conversion also validates supported MIME types and strict base64. See
[vision audit](vision-audit.md). The default model catalog is now the verified
snapshot in `lib/go-models.js`, not a placeholder.
