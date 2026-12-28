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
  - adds `byHour` UTC hour rows (`YYYY-MM-DDTHH:00Z`) for timestamped usage
    samples with token buckets, samples, unpriced samples, estimated USD and
    share. Untimed samples remain in global groups only;
  - adds opt-in `byMinute` UTC minute rows (`YYYY-MM-DDTHH:MMZ`) with the same
    usage fields when the accumulator/summarizer is called with
    `includeMinuteBuckets: true`. The default is off to bound bridge payloads;
    `includeHourBuckets: false` can omit hourly rows. In the real host,
    `lib/index.js` `readSessionUsage` passes a request-scoped opt-in to the
    accumulator and the bridge `/session-usage` route forwards only an explicit
    boolean `includeMinuteBuckets: true` (any other value is dropped); the
    client task-usage panel requests it, so real-host reports carry `byMinute`.
    Minute rows are bounded: at most `MAX_MINUTE_BUCKETS` (1440) most-recent UTC
    minutes are returned, and `minuteBuckets: { limit, total, omitted }` reports
    how many older rows were dropped;
  - hour/minute rows are usage-only ledgers: outcomes, sanitized error classes,
    retry counters and observed stream spans remain UTC daily only;
  - each host `periods[7|30|90]` now also carries `samples`,
    `unpricedSamples` and `pricedSamples` for its rolling window. The window
    remains an exact rolling N×24h window ending at the accumulator's `now`
    (untimed and future-dated samples are excluded); the counts let CSV
    classify partial/unavailable cost per period instead of using global
    counts;
  - timestamps outside JavaScript's representable `Date` range (or
    non-finite/negative times) are treated as untimed for day/hour/minute
    rows instead of throwing; their usage still counts in global totals;
  - expands `privacy.fields` to include `turn`. Message content, prompts,
    tool output and stream text are still never retained.
  - adds `analytics.outcomes` from durable `assistant/message` and
    `assistant/attempt` events: success, failed, aborted and unknown counts,
    plus success rate when there is at least one terminal outcome;
  - records terminal failure classes only as sanitized `code` and optional
    HTTP `status` (raw failure messages, request ids and policy keys are
    discarded);
  - reads `llm/retry` (provider, scheduled delay, failure code/status) and
    `llm/retry-started`, matching by retry key to report scheduled/started
    counts, scheduled delay totals, observed wait totals and per-provider
    breakdowns;
  - adds `analytics.streamSpan` from the earliest persisted stream-record
    timestamp to the terminal event time. This is explicitly a lower-bound
    observed span, not full request latency or time-to-first-token;
  - expands the privacy field list with outcome, failure code, HTTP status,
    retry delay and stream timing. No error message, stream chunk content or
    prompt/tool text is retained.
  - adds `analytics.byDay` (sorted UTC date buckets) with the same outcome,
    sanitized error class, retry and stream-span counters for observations
    carrying a valid event timestamp; the long streamSpan note appears only
    on the top-level `analytics.streamSpan`.
  - adds date-tagged dimension rows `byDayModel`, `byDayKind`, `byDayTurn`
    and `byDayBranch` for every usage sample with a valid timestamp; each row
    carries token buckets/samples/unpriced count/estimated cost for that day
    only. Samples without timestamps remain in global groups but not these
    daily rows.
  - `byDayBranch` additionally carries `events` (timed durable events after
    the inherited prefix, including events that carry no usage sample) and
    `unreportedCalls` (assistant messages that require usage but report none),
    attributed to their UTC event day. An event-only or unreported-only day
    can therefore appear in `byDayBranch` without a `byDay` token row.
    Untimed events remain counted only in the global `branches` totals.
- Session usage panel
  - shows up to the latest 14 UTC date aggregates and first 16 session-turn
    aggregates inside the existing details disclosure;
  - adds custom UTC start/end date inputs (inclusive, either side optional)
    that recompute a selected-range summary from `byDay` token/cost rows plus
    daily analytics and date-tagged dimension rows: days, total tokens,
    samples, estimated ≈ cost when at least one sample is priced, a partial
    marker when some samples are unpriced, explicit "not estimated" when all
    are unpriced, and an empty-range message when no selected daily row
    exists. Days count distinct UTC dates represented by selected `byDay` or
    daily dimension rows, so an event-only/unreported-only day still counts
    and enables the export. The start>end case is an alert and a clear button
    resets both inputs;
  - events/samples without a timestamp stay outside daily rows and the custom
    range; this caveat is shown in the panel;
  - when a valid range contains at least one day, an **Export range CSV**
    button downloads
    `commandcode-session-usage-<sessionId>-<from>_<to>.csv` containing range
    total, selected `date` rows, and filtered/re-aggregated `model`/`kind`/
    `session`/`turn` rows when daily dimension rows exist for those days
    (session rows carry `events` and `unreportedCalls` when present), using
    the same CSV quoting/costKind/pricing-evidence semantics, plus range
    `outcome`/`error`/`retry`/`retry-provider`/`retry-error`/`latency` rows
    when daily analytics exist; invalid or cleared ranges hide the button;
  - when daily analytics exist, the range block also shows outcomes/success
    rate, scheduled/started retries and waits, and observed stream span for
    the selected days;
  - when daily model rows exist, the range block shows a compact by-model
    token/estimated cost/share list for the selected days;
  - when daily branch rows exist, the range block shows a compact by-session
    token/share/event/incomplete-unreported-call list for the selected days;
  - when the report carries `byHour` (and opt-in `byMinute`) rows, the details
    disclosure shows compact lists of the latest 12 buckets with tokens,
    unpriced/estimated cost when priced, and no invented cost otherwise;
  - when a custom UTC date range is active and valid with selected days, the
    7/30/90-day selector reads the range-derived period window (anchored at
    the range end, or the latest selected UTC day when the end is open) and
    shows the exact inclusive UTC calendar window; while a range is active
    but invalid/empty, the panel does not fall back to the full-report period.
    Clearing the dates restores the host's full-report rolling periods;
  - shows the catalog capture date used for the estimate; when the evidence
    is missing or older than the 14-day window it renders a stale-price
    warning instead of silently presenting the estimate as current;
  - adds an **Export CSV** button and downloads
    `commandcode-session-usage-<sessionId>.csv`.
- `sessionUsageCsv(report)` (client helper)
  - exports total, 7/30/90-day periods, by-model, by-kind, by-session,
    by-date, by-turn, by-outcome, by-error, retry, retry-provider,
    retry-error and stream-span-latency rows;
  - exports `hour`/`minute` usage rows when the report carries them, with the
    bucket timestamp in the new `hour`/`minute` columns;
  - period rows include `windowFrom`/`windowTo` when the report period
    supplies date bounds (custom range); host rolling periods leave them
    empty rather than fabricating calendar dates;
  - columns include token buckets, samples, cost, unpriced samples, share,
    pricing status, coverage and generated time;
  - missing/unpriced cost is empty with `costKind=unknown` (or
    `estimated-partial` when some samples are priced), never a fabricated `0`;
  - adds columns for hour, minute, windowFrom/windowTo, outcome, error code, HTTP status, scheduled/started
    retries, scheduled/observed wait, stream-span samples/total/max and
    success rate; absent values remain empty;
  - adds `events` and `unreportedCalls` columns; session rows carry timed
    branch event counts and unreported-call counts when available, while
    absent values remain empty rather than zero;
  - adds `pricingCapturedAt`, `pricingAgeDays`, `pricingStale` and
    `pricingStaleAfterDays` so every exported estimate row identifies the
    dated catalog snapshot and its freshness;
  - RFC-4180 quotes cells containing commas/quotes/newlines and prepends a
    UTF-8 BOM in the downloaded file.
- `sessionUsageRangeSummary(rows, from, to, analyticsByDay?, dailyDimensions?)` (client helper)
  - validates strict UTC calendar dates and rejects reversed ranges;
  - performs inclusive filtering on `byDay` and returns token buckets,
    samples/priced/unpriced counts and `estimatedCostUsd` only when
    `pricedSamples > 0` (never invents a zero estimate for all-unpriced rows).
  - when at least one selected UTC day exists, returns `periodAnchor` and
    `periods[7|30|90]`: each period is N inclusive UTC calendar days ending
    at the anchor (`to`, or the latest selected date when `to` is empty),
    intersected with the selected range and summed from the selected
    `byDay` rows. Each period carries `days`, `from`, `to`, token buckets,
    `samples`, `unpricedSamples`, `pricedSamples` and conditional
    `estimatedCostUsd` using the same never-invent-zero rule. This calendar-day
    range window is distinct from the host's rolling N×24h full-report
    window anchored at `generatedAt`;
  - when `analyticsByDay` is supplied, aggregates selected UTC days' outcomes,
    sanitized error classes, retry totals/by-provider/by-failure and observed
    stream span into an analytics object (no long note per day).
  - when `dailyDimensions` (`byModel`/`byKind`/`byTurn`/`byBranch`) is
    supplied, filters its date-tagged rows to the range, re-aggregates each
    dimension, and computes share relative to the range total tokens.
- `sessionUsageRangeReport(report, from, to)` (client helper)
  - builds a report-shaped view whose totals are the range summary and whose
    `byDay` contains only selected rows;
  - carries range-derived `periods`/`periodAnchor` (when the source report
    has `byDay`), and filters `byHour`/`byMinute` rows to the selected UTC
    dates when those arrays exist;
  - includes the aggregated range analytics and range-reaggregated
    model/kind/branch/session/turn rows when their daily source rows exist;
    global-only dimensions (including global analytics) are intentionally
    omitted instead of mislabeled as range-limited. Pricing evidence is preserved and
    status/priced/unpriced counts are recomputed for the selected rows so the
    existing CSV helper renders `estimated`/`estimated-partial`/`unavailable`
    correctly.

## Still missing

- **Account dimension**: session events carry provider/model but no account
  label or credential reference; adding it needs the multi-account routing
  layer to record a serving-account id on durable events.
- **True request latency / TTFB**: DSH persists stream record timestamps but
  not the request start timestamp in the terminal event. `streamSpan` starts
  at the earliest persisted stream record, so time-to-first-byte and full
  request duration are still unknown; do not present it as request latency.
- **Complete failure taxonomy**: failed attempts are classified from the
  terminal finish failure code/status; an attempt with no finish record is
  `unknown` rather than guessed. Retry-started events have no provider field,
  so their attribution relies on matching a preceding scheduled retry; an
  unmatched start counts only in the global total.
- **Real vendor-billed cost**: only estimates from the captured model catalog
  are available. There is no actual-charge source.
- **Custom range scope**: the arbitrary date filter/range CSV cover `byDay`
  token/cost rows, daily analytics outcomes/errors/retries/stream span, and
  range-reaggregated model/kind/session/turn rows. Per-day branch rows now
  track timed `events` and `unreportedCalls`; range session rows and CSV
  export those fields, and event-only/unreported-only days count as selected
  UTC days. Custom-range periods are now UTC calendar-day windows anchored
  at the range end/latest selected day and clipped to the range; hourly rows
  are emitted by default and minute rows are supported behind
  `includeMinuteBuckets` (see wiring above). This is a day/hour/minute usage
  ledger only: outcomes/retries/stream span remain daily, and events/samples
  without timestamps still stay outside daily/hour/minute rows and range
  filters. The account dimension remains missing. Minute rows are enabled in
  the real host: `lib/index.js` `readSessionUsage` passes the request-scoped
  `includeMinuteBuckets` opt-in to `createSessionUsageAccumulator`, the bridge
  forwards only explicit `true`, the client task-usage panel requests it, and
  the accumulator bounds the payload with `MAX_MINUTE_BUCKETS` (1440) rows plus
  the `minuteBuckets` dropped-row counter. `scope: 'all'` account reports do
  not request minute rows.
- **Automatic snapshot repair**: `lib/index.js` now ships an opt-in
  `pricingRefreshEnabled` config (default `false`). When enabled,
  `createPricingRefreshLoop` arms one unref'd timer (first run 15s after ready,
  then `PRICING_REFRESH_COOLDOWN_MS` / 6h), calls the pure
  `pricingRefreshDecision(...)` with the same `capturedAt` evidence used for
  `pricingContext`, and on `action: 'refresh'` runs `refreshPricingSnapshot()`:
  it reads only the public capability/pricing catalog (`readCatalog`, cached),
  persists refreshed `economics` and `facts` for the current plan, and never
  touches the live model list or generated provider routes. It is single-flight,
  records the attempt time before I/O so failures share the cooldown, skips
  while another provider write or catalog warmup is active, stops on dispose,
  and leaves the previous snapshot untouched on failure. Missing vendor price
  facts remain unknown; see model-display.md and `tests/pricing-refresh.test.mjs`.

## Future data model

To add account/serving-reason/full latency without collecting content, extend the
durable attempt event with a small safe record:

`{ accountId, credentialRef?, model, provider, startedAt, finishedAt, outcome,
errorClass?, retryOf? }`.

The accounting fold should accept only that shape (finite non-negative times,
closed outcome ids, no raw error/body). CSV columns can then add
`account`, `latencyMs`, `outcome`, `retry` and `errorClass` without exposing
keys or prompts. Until those fields exist at the host/session boundary, the
CSV intentionally omits them.
