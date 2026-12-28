# Cross-protocol Vision / image budget audit — post-0.15 progress

Status: **partial audit and hardening on post-0.15 main; not part of the
shipped 0.15.0 release.** No real provider image response or real Go account
image request was verified.

## Verified contracts (DSH 0.4.0-rc.1 package inspection)

- DSH normalizes request images as durable attachment references
  (`attachmentId`, media type, dimensions and bytes) and expects adapters to
  materialize them through the attachment service (`readImageRequest`).
- The base `LlmAdapter.imageRequestTarget` preserves normalized dimensions
  and bytes; adapters that resize or impose a different route budget override
  it. `imageRequestPricing` is optional.
- DSH `llm-pi-ai` enforces request image budgets through
  `requestImageBudgetFailure` before serialization. The generated route
  profiles in this plugin do not override DSH's framework defaults; they are
  recognized as known defaults when syncing (`maxRequestImageBytes`
  20,971,520; `maxRequestImages` 50; `imageOffloadCountQuantum` 10;
  `requestImageBudgetCount` 20; `requestImagePixelBudget` 4,194,304;
  `requestImageMaxBytes` 1,048,576).
- Catalog vision capability controls `input: ['text']` vs
  `['text', 'image']`. A new test covers the same true/false result on the
  `/chat/completions` (openai), `/messages` (anthropic) and `/responses`
  routes rather than assuming one protocol behaves differently.

## Implemented hardening in the Go prototype

- **No image model is advertised.** The host still passes `models: () => []`;
  the provisional Go provider test catalog is reasoning/text-only. The
  adapter's `imageRequestTarget` preserves the normalized target per the base
  contract but is not an image-support claim.
- **Images now fail explicitly and early.** Any top-level image block
  (including offloaded attachment blocks) or an image nested inside a
  tool-result is rejected with `UNSUPPORTED_CONTENT` at request-control
  validation, before API-key resolution, request serialization or fetch. It is
  never silently dropped and never reported as a generic request-build error.
- **Inline image conversion is strict.** The Go compatibility helper used for
  inline image data accepts only `image/png`, `image/jpeg` (`image/jpg` alias
  normalized to `image/jpeg`), `image/webp` and `image/gif`; data URLs must use
  `;base64,`; base64 must be non-empty standard base64 (padded or unpadded);
  a declared block MIME type must agree with the data URL MIME type.
  `image/svg+xml`, `text/html`, malformed data URLs and invalid base64 are
  rejected.

## Tests added

- Go provider: explicit image rejection for inline, data-URL, normalized
  attachment, offloaded attachment and tool-result-nested images; zero key
  reads and zero fetch calls; no image ids/data/keys in failure chunks.
- Go compatibility: MIME and base64 matrix plus normalization of the
  `image/jpg` alias.
- Catalog: vision true/false capability consistency across all three route
  protocols.

## Still missing

- End-to-end image request acceptance on live DSH pi-ai routes with real
  provider credentials and response checks (budget offload, actual encoded
  size, vision output).
- Any verified Go CLI image path. Until it is verified against a real Go
  account, Go image input stays refused and no Go image model may be
  advertised.
- Screenshot/coordinate mapping around resized images, provider-specific
  limits not exposed in the catalog, and image-cost billing evidence.
