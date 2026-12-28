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
- Peak/off-peak schedules now compute `nextPeakChangeAt` on the host (first
  future UTC hour boundary where the parsed schedule flips). `quotaRate`
  carries it to the client, which shows a live peak/off-peak countdown badge
  for the visible model rows. At the boundary the badge asks the user to wait
  for the catalog refresh; it does not claim a fresh price before the host
  role refreshes.
- Price snapshot freshness uses the same strict 14-day window as the
  repository's dollar snapshot verification. `pricingFreshness` treats
  missing/invalid capture times as stale; the host returns `stale`,
  `ageDays` and `staleAfterDays` in `pricingContext`, and the Models page shows
  a warning with the capture date when stale (or missing a date) alongside the
  existing manual “Refresh models” action.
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

## Still missing from the objective

- no automatic background refetch/repair of stale snapshots: the host only
  detects expiry and the UI prompts a manual catalog refresh (plus whatever
  normal sync the user configured); missing vendor price facts are still
  shown as unknown rather than guessed;
- no discount countdown because the catalog supplies free-text terms, not an
  absolute expiry timestamp; deal annotations show the vendor label/term;
- peak-schedule parsing still accepts only the documented UTC weekday/window
  form; unparseable schedules remain unknown and show no countdown;
- holiday/special-day pricing beyond the catalog's current facts.

The existing FREE/Vision/Reasoning/context-window/quota-rate badges are
unchanged by this step.
