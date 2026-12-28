# Model display and price snapshots — post-0.15 progress

Status: **partially implemented on post-0.15 main; not part of the shipped
0.15.0 release.** The release tag and package version stay at 0.15.0 until a
later versioned release includes this work.

## Implemented now

- `modelPreferences.<modelId>.displayName`
  - added to the host config schema and `validateModelPreferences`;
  - trimmed, non-empty, 1–120 printable characters, rejects control
    characters, non-strings and empty/whitespace-only values;
  - accepted as a removable preference field by the host `preference` manage
    action, so clearing the field deletes the stored key instead of writing an
    empty name.
- `applyModelPreferences` applies the custom name to the DSH model `name`
  after catalog discovery/override preservation and auto-enable policy, so it
  works for both existing and newly discovered models without weakening
  favorites, hiding or capability caps.
- **Free deal retention**: the catalog currently communicates a Free deal only
  through the ` · Free` model-name suffix. A custom display name keeps one
  such suffix (`我的模型 · Free`) and does not duplicate it when the user
  already typed it; the management FREE badge continues to work.
- Structured deal facts (`label`, `free`, `discountPercent`, `term`) and the
  catalog's required `minPlanName` are preserved in the stored pricing
  snapshot. The model list shows deals such as `50% off` verbatim (FREE is
  shown for fully free deals) and a plan-requirement tag such as `需 Pro 档`,
  with the deal term and selected-plan context in tooltips. Terms are plain
  vendor text, so no fake discount countdown is derived from them.
- **Explicit deal expiry only**: `pricingSnapshot` also preserves
  `deal.expiresAt` when the catalog provides it as a machine-readable
  timestamp (positive epoch-ms number or ISO-8601 date-time with an explicit
  `Z`/offset). Date-only strings, ambiguous dates, invalid calendar dates and
  free-text `term` values are ignored and never turned into an expiry.
  `dealStateAt(deal, { at })` is the pure state helper: expiry is known only
  for a valid structured timestamp, and the deal is expired from
  `expiresAt` onward (`active` before it, `expired` at/after it). The Models
  page shows an `有效至 <UTC timestamp>` suffix in the deal tooltip when a
  supplied expiry is still active, and suppresses the deal/FREE badge once
  an explicit expiry has passed. No countdown is shown. The current vendor
  catalog does not supply `expiresAt`, so production display still has no
  absolute discount deadline until that field exists upstream.
- Peak/off-peak schedules now compute `nextPeakChangeAt` on the host (first
  future UTC hour boundary where the parsed schedule flips). `quotaRate`
  carries it to the client, which shows a live peak/off-peak countdown badge
  for the visible model rows. At the boundary the badge asks the user to wait
  for the catalog refresh; it does not claim a fresh price before the host
  role refreshes.
- Schedule parsing accepts only the documented UTC weekday/window form, with
  weekday names/ranges only. Trailing qualifiers such as `except holidays`
  now make the schedule unknown instead of silently widening it. If the
  schedule is missing or unrecognised, `ratesAt` leaves `peakSchedule`
  unknown, applies the selected base rates, and omits `nextPeakChangeAt`;
  `estimateUsageCostUsd().peakKnown` and `quotaBurnRate().peakKnown` are
  `false`. Unknown time rules are never labelled off-peak or peak.
- Price snapshot freshness uses the same strict 14-day window as the
  repository's dollar snapshot verification. `pricingFreshness` treats
  missing/invalid capture times as stale; the host returns `stale`,
  `ageDays` and `staleAfterDays` in `pricingContext`, and the Models page shows
  a warning with the capture date when stale (or missing a date) alongside the
  existing manual “Refresh models” action.
- `pricingRefreshDecision({ capturedAt, now, maxAgeDays?, lastAttemptAt?,
  inFlight?, cooldownMs? })` is a pure advisory helper for host-side
  automatic refresh: it returns `action: 'none'` (`fresh`), `'wait'` with
  reason `in-flight`/`cooldown` and optional `nextAttemptAt`, or `'refresh'`
  with reason `stale`/`missing-capture-time` and `dueAt`. Exactly 14 days old
  is still fresh; older than 14 days is stale and eligible. A missing
  capture time is stale for refresh purpose; the helper never invents an
  expiry date, performs no I/O, and leaves scheduling/concurrency/failure
  backoff to the host. The default cooldown is
  `PRICING_REFRESH_COOLDOWN_MS` (6 hours).
- Client Models editor
  - adds a **Display name / 显示名** text input (max 120) in each model's edit
    disclosure with the catalog name as placeholder;
  - edits stay in the local draft until **Save changes**;
  - clearing the input marks `displayName` for removal;
  - the model row shows a `显示名 / Name` override tag when set;
  - accessible label includes the model display name and id.
- Tests
  - management: trims without mutating caller input, rejects invalid names,
    replaces names, preserves one Free suffix;
  - DOM: local draft, save payload, and clear-to-remove payload plus stored
    preference after save.
  - model economics: explicit expiry parsing/boundary and `dealStateAt`,
    freshness refresh decisions at the 14-day and cooldown boundaries,
    unknown/holiday-qualified schedules staying unknown with base rates;
  - DOM: active expiry tooltip suffix and suppression of an expired deal.

## Still missing from the objective

- background snapshot refresh is wired behind an opt-in config but disabled
  by default: `lib/index.js` adds `pricingRefreshEnabled` (default `false`)
  and `createPricingRefreshLoop` (single-flight, unref'd timer, 15s first
  delay, 6h cooldown interval, stops on dispose). It calls the pure
  `pricingRefreshDecision` with the same evidence timestamp as
  `pricingContext`, records the attempt before I/O, and on `refresh` runs
  `refreshPricingSnapshot()` reading only the public catalog and persisting
  refreshed economics/facts; it never rewrites generated routes and leaves the
  previous snapshot on failure. With the default `false` the UI still prompts
  a manual catalog refresh (plus any configured normal sync). Missing vendor
  price facts remain unknown rather than guessed;
- the catalog itself does not supply a machine-readable `expiresAt` today,
  so production Models rows still have no absolute discount deadline; the
  snapshot client/UI supports one when upstream provides it. There is no
  discount countdown, and free-text terms are never parsed into dates;
- holiday/special-day pricing beyond the catalog's current facts is still
  unsupported. Schedules with holiday/special-day qualifiers now stay unknown
  (base rates, `peakKnown: false`) instead of guessing;

The existing FREE/Vision/Reasoning/context-window/quota-rate badges are
unchanged by this step.
