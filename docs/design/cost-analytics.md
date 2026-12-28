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
  - shows the catalog capture date used for the estimate; when the evidence
    is missing or older than the 14-day window it renders a stale-price
    warning instead of silently presenting the estimate as current;
  - adds an **Export CSV** button and downloads
    `commandcode-session-usage-<sessionId>.csv`.
- `sessionUsageCsv(report)` (client helper)
  - exports total, 7/30/90-day periods, by-model, by-kind, by-session,
    by-date, by-turn, by-outcome, by-error, retry, retry-provider,
    retry-error and stream-span-latency rows;
  - columns include token buckets, samples, cost, unpriced samples, share,
    pricing status, coverage and generated time;
  - missing/unpriced cost is empty with `costKind=unknown` (or
    `estimated-partial` when some samples are priced), never a fabricated `0`;
  - adds columns for outcome, error code, HTTP status, scheduled/started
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
  - when `analyticsByDay` is supplied, aggregates selected UTC days' outcomes,
    sanitized error classes, retry totals/by-provider/by-failure and observed
    stream span into an analytics object (no long note per day).
  - when `dailyDimensions` (`byModel`/`byKind`/`byTurn`/`byBranch`) is
    supplied, filters its date-tagged rows to the range, re-aggregates each
    dimension, and computes share relative to the range total tokens.
- `sessionUsageRangeReport(report, from, to)` (client helper)
  - builds a report-shaped view whose totals are the range summary and whose
    `byDay` contains only selected rows;
  - includes the aggregated range analytics and range-reaggregated
    model/kind/branch/session/turn rows when their daily source rows exist;
    full-report periods and global-only dimensions are intentionally omitted
    instead of mislabeled as range-limited. Pricing evidence is preserved and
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
  UTC days. Events/samples without timestamps still stay outside daily rows
  and range filters. Periods remain full-report only, there is no hour/minute
  granularity, and the account dimension remains missing.
- **Automatic snapshot repair**: the cost report carries the dated evidence
  and freshness status, but it still does not refetch or repair a stale
  catalog snapshot in the background.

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
