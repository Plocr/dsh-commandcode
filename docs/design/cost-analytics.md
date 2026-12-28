# Cost and model analytics — post-0.15 progress

Status: **partially implemented on post-0.15 main; not part of the shipped
0.15.0 release.** It extends the existing accounting-only session-usage fold;
no conversation text is read into the report or exported.

## Implemented now

- `lib/session-usage.js`
  - reads `data.turn` from assistant/attempt/compaction events as accounting
    metadata;
  - adds `byDay` (UTC `YYYY-MM-DD`) and `byTurn` (`branchId` + `turn`)
    aggregates with disjoint token buckets, sample counts, unpriced sample
    counts, estimated USD and total token share;
  - expands `privacy.fields` to include `turn`. Message content, prompts,
    tool output and stream text are still never retained.
- Session usage panel
  - shows up to the latest 14 UTC date aggregates and first 16 session-turn
    aggregates inside the existing details disclosure;
  - adds an **Export CSV** button and downloads
    `commandcode-session-usage-<sessionId>.csv`.
- `sessionUsageCsv(report)` (client helper)
  - exports total, 7/30/90-day periods, by-model, by-kind, by-session,
    by-date and by-turn rows;
  - columns include token buckets, samples, cost, unpriced samples, share,
    pricing status, coverage and generated time;
  - missing/unpriced cost is empty with `costKind=unknown` (or
    `estimated-partial` when some samples are priced), never a fabricated `0`;
  - RFC-4180 quotes cells containing commas/quotes/newlines and prepends a
    UTF-8 BOM in the downloaded file.

## Still missing

- **Account dimension**: session events carry provider/model but no account
  label or credential reference; adding it needs the multi-account routing
  layer to record a serving-account id on durable events.
- **Latency, failure and retry rates**: the current fold can count usage
  attempts and unreported calls, but reliable wall-clock durations and
  success/retry status require reading additional host attempt metadata and a
  documented contract; these columns are not invented.
- **Real vendor-billed cost**: only estimates from the captured model catalog
  are available. There is no actual-charge source.
- **Time-range UI beyond 7/30/90 days** and arbitrary date filtering: not built.
- **Price snapshot maintenance**: the report does not currently carry a
  reliable catalog capture timestamp for CSV; a freshness indicator and
  automatic check still belong to the separate pricing task.

## Future data model

To add account/serving-reason/latency without collecting content, extend the
durable attempt event with a small safe record:

`{ accountId, credentialRef?, model, provider, startedAt, finishedAt, outcome,
errorClass?, retryOf? }`.

The accounting fold should accept only that shape (finite non-negative times,
closed outcome ids, no raw error/body). CSV columns can then add
`account`, `latencyMs`, `outcome`, `retry` and `errorClass` without exposing
keys or prompts. Until those fields exist at the host/session boundary, the
CSV intentionally omits them.
