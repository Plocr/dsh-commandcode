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

- price snapshot automatic expiry checks/maintenance beyond the existing
  captured date shown with estimates;
- discount/plan/peak schedule annotations and countdowns in the model picker;
- holiday/peak price evidence where the catalog does not yet expose it.

The existing FREE/Vision/Reasoning/context-window/quota-rate badges are
unchanged by this step.
