// ── styles ──────────────────────────────────────────────────────────────
/**
 * Layout only. Every control comes from the harness's own primitives below,
 * so nothing here restates a button, a switch or a chip — what is left is
 * the page structure those controls sit in, expressed in the same design
 * tokens the shipped cards use.
 */
const CSS = [
  '.ccg-root{min-width:0;display:flex;flex-direction:column;gap:20px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,inherit)}',
  // header
  '.ccg-head{display:flex;align-items:flex-start;flex-wrap:wrap;gap:12px}',
  '.ccg-headIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-brand-primary,inherit)}',
  '.ccg-headText{min-width:0;flex:1 1 180px}',
  '.ccg-headTitle{margin:0;font-size:15px;font-weight:600;line-height:1.3;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-headIntro{margin:4px 0 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary,inherit)}',
  // The same two facts, on the seats where the shell already drew the title:
  // a right-aligned row rather than a second heading. Beside a real header
  // they belong on the title's own line, as they always did.
  '.ccg-headEnd{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;min-width:0;max-width:100%}',
  '.ccg-headInline{flex:none;max-width:100%;padding-top:2px}',
  // A tag that carries a leading glyph: the shell's tag is an inline-flex
  // box with no gap of its own, so a check mark would sit flush against the
  // first word without this.
  '.ccg-tagIcon{gap:4px}',
  '.ccg-tagIcon svg{flex:none}',
  '.ccg-srOnly{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}',
  // sections
  // One repeated unit for every block: a bordered box whose first row is its
  // own title. The card used to alternate between floating and boxed
  // sections, which is most of why it read as ragged.
  // The surface every block sits on, taken from the shell's own settings
  // card: the same .5px stroke, the same fill, the same corner. A card that
  // invents its own border colour reads as a plugin's panel dropped into
  // the page rather than as one more card in it.
  '.ccg-card{min-width:0;display:flex;flex-direction:column;gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l2,rgba(127,127,127,.22)));border-radius:var(--dsw-radius-xl,20px);background:var(--dsw-alias-settings-card-fill,transparent)}',
  '.ccg-cardHead{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-height:22px}',
  '.ccg-cardTitle{margin:0;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-section{display:flex;flex-direction:column;gap:10px}',
  // A folded section header is a heading, and it wears the shell's own
  // disclosure chrome: a 16px leading box, a 6px gap, and a 13px title on
  // the secondary label step. The leading glyph is drawn, not typed —
  // `▸`/`▾` are font-dependent and sit on a different baseline in every
  // platform's UI font.
  '.ccg-disclosure{display:flex;align-items:center;gap:6px;width:100%;min-height:24px;padding:0;border:0;background:none;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:13px;font-weight:500;line-height:24px;text-align:left;cursor:pointer}',
  '@media (hover:hover){.ccg-disclosure:hover{color:var(--dsw-alias-label-primary,inherit)}}',
  '.ccg-disclosure:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:2px;border-radius:var(--dsw-radius-sm,8px)}',
  '.ccg-disclosureMark{flex:0 0 16px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,inherit);transition:transform 120ms ease}',
  '.ccg-disclosureMarkOpen{transform:rotate(90deg)}',
  // rows
  '.ccg-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.ccg-spacer{flex:1 1 auto}',
  '.ccg-mono{font-family:var(--ds-font-family-code,var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace));font-size:12px;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-muted{font-size:12px;color:var(--dsw-alias-label-tertiary,inherit)}',
  '.ccg-strong{font-weight:600}',
  '.ccg-hint{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary,inherit)}',
  // Error text uses the current error-state token (the old
  // `--dsw-alias-label-error` alias is no longer defined by DSH 0.3).
  '.ccg-error{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-state-error-primary,#d9534f);color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d9534f) 76%,var(--dsw-alias-label-primary,#111));white-space:pre-wrap;overflow-wrap:anywhere}',
  '.ccg-ok{font-size:12px;color:var(--dsw-alias-state-success-primary,#3c9d5c);color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#3c9d5c) 52%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-warnText{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-label-secondary,inherit));color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 58%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-mgmtMeta{min-height:20px}',
  '.ccg-notice{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.08))}',
  '.ccg-notice > svg{flex:none;color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary,inherit))}',
  '.ccg-noticeText{flex:1 1 auto;min-width:0;margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,inherit)}',
  '.ccg-noticeAction{flex:none}',
  // A card body is a stack. These are written into the JSX in nine places,
  // and until this rule existed every block inside one of them sat flush
  // against the next: the pills, the switches, the meters and the tier
  // cards were all spaced by nothing.
  '.ccg-cardBody{min-width:0;display:flex;flex-direction:column;gap:12px}',
  '.ccg-page{box-sizing:border-box;width:100%;min-width:0;max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:16px;container-type:inline-size;container-name:ccgpage}',
  '.ccg-pageContent{min-width:0;display:flex;flex-direction:column;gap:20px}',
  '.ccg-modelList{max-height:min(420px,55vh);overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;scrollbar-gutter:stable;border-radius:8px}',
  '.ccg-modelList:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:2px}',
  '.ccg-modelList table{width:100%;min-width:760px;border-collapse:separate;border-spacing:0;font-size:12px}',
  '.ccg-modelList th{position:sticky;top:0;z-index:2;background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,#fff));text-align:left;padding:10px 8px;white-space:nowrap}',
  '.ccg-modelList th:first-child{left:0;z-index:3;box-shadow:inset -1px 0 0 var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
  '.ccg-modelList td{padding:8px;vertical-align:middle;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,#fff))}',
  '.ccg-modelList td:first-child{position:sticky;left:0;z-index:1;min-width:170px;max-width:240px;overflow-wrap:anywhere;box-shadow:inset -1px 0 0 var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
  '.ccg-overrideCell{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:96px}',
  '.ccg-rowDetails>summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary,inherit);border-radius:var(--dsw-radius-xs,4px)}',
  '.ccg-rowDetails>summary:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:2px}',
  '.ccg-rowDetails[open]>summary{color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-numberField{display:flex;flex-direction:column;gap:4px;min-width:0;width:100%}',
  '.ccg-numberLabel{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-numberInput{flex:0 0 auto;width:112px}',
  '.ccg-fieldError{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary,#d9534f);color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d9534f) 76%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-check{display:inline-flex;align-items:center;gap:8px;min-height:24px;font-size:13px;color:var(--dsw-alias-label-primary,inherit);cursor:pointer}',
  '.ccg-checkbox{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-state-business-primary,#4176e6);cursor:pointer}',
  '.ccg-checkbox:disabled{cursor:default}',
  '.ccg-textarea{box-sizing:border-box;width:100%;min-height:88px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.35));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-3,rgba(127,127,127,.08)));color:var(--dsw-alias-label-primary,inherit);font-family:var(--ds-font-family-code,var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace));font-size:12px;line-height:1.55;resize:vertical}',
  '.ccg-textarea:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary,#4176e6)}',
  '.ccg-fileLabel{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
  '.ccg-fileInput{max-width:100%;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}',
  '.ccg-notificationList{margin:0;padding-inline-start:20px;max-height:320px;overflow:auto;overscroll-behavior:contain}',
  '.ccg-notificationList li{margin:6px 0;overflow-wrap:anywhere}',
  '.ccg-diffList{margin:4px 0 0;padding-inline-start:20px;font-size:12px;line-height:1.6;overflow-wrap:anywhere}',
  '.ccg-diffList li{margin:4px 0}',
  '.ccg-diagnosis{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.08))}',
  '.ccg-page [hidden]{display:none!important}',
  '.ccg-surface:not([hidden]){display:contents}',
  '.ccg-pageNav{display:flex;gap:4px;overflow-x:auto;padding:4px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08))}',
  '.ccg-pageTab{flex:1 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;min-height:36px;padding:8px 12px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer;font:inherit;font-size:13px}',
  '.ccg-pageTab[aria-selected=true]{background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.16));box-shadow:var(--dsw-elevation-soft,0 1px 4px rgba(0,0,0,.12));color:var(--dsw-alias-label-primary,inherit);font-weight:600}',
  '.ccg-pageTab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:-2px}',
  '.ccg-tabBadge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-foreground,#fff);font-size:11px;font-weight:600;line-height:18px;font-variant-numeric:tabular-nums}',
  '.ccg-fold>summary{cursor:pointer;font-size:13px;font-weight:600;padding:3px 0;border-radius:var(--dsw-radius-xs,4px)}',
  '.ccg-fold>summary:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:2px}',
  '.ccg-fold[open]>.ccg-cardBody{margin-top:14px}',
  // plan picker — the shell's segmented control, reproduced here only for a
  // shell that serves none: same track, same 28px segment, same raised
  // indicator sliding under the chosen one. The capsule this replaces was
  // the card's own invention and read as a different control family beside
  // the shell's square-cornered surfaces.
  '.ccg-segments{position:relative;display:inline-grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:2px;padding:4px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-3))}',
  // The picker hugs its own content. Without this it inherits the card
  // body's stretched column and every segment becomes a wide empty band.
  '.ccg-planPicker{align-self:flex-start}',
  '.ccg-segment{box-sizing:border-box;height:28px;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:13px;line-height:20px;font-weight:500;white-space:nowrap;cursor:pointer;transition:color 120ms ease}',
  '@media (hover:hover){.ccg-segment:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit)}}',
  '.ccg-segment:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:-2px}',
  '.ccg-segment:disabled{cursor:default;opacity:.4}',
  '.ccg-segment[aria-checked=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary,inherit);box-shadow:var(--dsw-elevation-soft,0 1px 2px rgba(0,0,0,.08))}',
  // fields — the shell's own settings-field shape: a label row, the control,
  // then the hint that belongs to that field, with one hairline between
  // fields. The fixed 168px label column this replaces pushed every control
  // to the same x and left the hint for the last field floating under all of
  // them, where it read as a footnote to the section.
  '.ccg-fields{display:flex;flex-direction:column}',
  '.ccg-field{display:flex;flex-direction:column;gap:6px;padding:12px 0}',
  '.ccg-field + .ccg-field{border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
  '.ccg-fieldHead{display:flex;align-items:center;gap:8px;min-width:0}',
  '.ccg-fieldLabel{flex:1;min-width:0;font-size:13px;font-weight:500;line-height:1.5;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-fieldReset{border:0;background:none;padding:0;font:inherit;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
  '@media (hover:hover){.ccg-fieldReset:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit)}}',
  '.ccg-fieldReset:disabled{cursor:default;opacity:.45}',
  '.ccg-fieldReset:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:2px;border-radius:var(--dsw-radius-xs,4px)}',
  '.ccg-fieldControl{display:flex;align-items:center;gap:8px;min-width:0}',
  '.ccg-fieldHint{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary,inherit)}',
  // switches
  '.ccg-switch{display:flex;align-items:flex-start;gap:12px;padding:12px 0}',
  // A divider belongs between any two stacked rows of the section, whichever
  // shape the row above happens to be: the auto-sync interval is a `.field`
  // and the switch under it is a `.switch`, so matching like-for-like alone
  // would leave those two flush against each other.
  '.ccg-switch + .ccg-switch,.ccg-field + .ccg-switch{border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
  '.ccg-switchText{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}',
  '.ccg-switchTitle{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
  // the merged provider card: one tier, one tab per protocol
  '.ccg-provider{display:flex;flex-direction:column;gap:10px;padding:12px;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-2)}',
  '.ccg-providerHead{display:flex;align-items:center;gap:8px;min-width:0}',
  '.ccg-providerName{font-family:var(--ds-font-family-code,var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace));font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);word-break:break-all}',
  '.ccg-tabs{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);min-width:0;padding:4px;border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-module-platform)}',
  '.ccg-tabIndicator{position:absolute;top:4px;bottom:4px;left:4px;width:calc((100% - 8px)/var(--ccg-tab-count,1));box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.3));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3);transform:translateX(calc(var(--ccg-tab-index,0)*100%));transition:transform 180ms ease;pointer-events:none}',
  '.ccg-tab{box-sizing:border-box;position:relative;z-index:1;height:34px;min-width:0;padding:0 12px;border:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:14px;font-weight:500;line-height:20px;cursor:pointer;transition:color 180ms ease}',
  '@media (hover:hover){.ccg-tab:hover{color:var(--dsw-alias-label-primary,inherit)}}',
  // The shell's own segmented strip underlines the focused tab rather than
  // ringing it: the selection is already drawn by the raised segment, and a
  // second outline around it reads as two selections.
  '.ccg-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:-2px}',
  // The raised segment is the shell's indicator: one step up in surface, one
  // hairline in from the track, and the only 600-weight label in the strip.
  '.ccg-tab[aria-selected=true]{background:transparent;color:var(--dsw-alias-label-primary,inherit);font-weight:500}',
  '.ccg-tabPanel{display:flex;flex-direction:column;gap:6px}',
  // the ghost routes a tier switch leaves behind
  '.ccg-stale{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3)}',
  '.ccg-staleTitle{font-weight:600;color:var(--dsw-alias-state-warn-label,inherit)}',
  '.ccg-staleRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  // one card per tier, in the options section
  '.ccg-tiers{display:flex;flex-direction:column;gap:8px}',
  '.ccg-tier{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,12px)}',
  '.ccg-tierSelected{border-color:var(--dsw-alias-brand-primary,#4D6BFE)}',
  '.ccg-tierHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.ccg-tierTitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-tierFoot{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.ccg-quota{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,inherit)}',
  '.ccg-link{font-size:12px;color:var(--dsw-alias-link,inherit);color:color-mix(in srgb,var(--dsw-alias-link,inherit) 74%,var(--dsw-alias-label-primary,inherit));text-decoration:underline;text-underline-offset:2px}',
  // usage
  // A meter is four cells in a 2x2 grid, so every row's numbers land in the
  // same two columns instead of drifting with the length of its label.
  '.ccg-meter{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,auto);align-items:center;gap:6px 12px}',
  '.ccg-meterHead{grid-area:1/1;display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}',
  // Align labels while allowing the share and reset text to wrap on narrow screens.
  '.ccg-meterLabel{flex:0 0 86px;font-weight:600}',
  '.ccg-meterDetail{grid-area:1/2;min-width:0;text-align:right;font-size:11px;color:var(--dsw-alias-label-tertiary,inherit);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
  // The bar spans both columns: fixed geometry, so all of them start and end
  // together however wide the figures beside them happen to be.
  // `corner-shape:round` is not decoration: the shell gives every element a
  // superellipse corner (`--dsw-corner-shape`), and a superellipse *deforms*
  // full-round shapes, so the shipped Tag, Pill, Switch and StateDot each
  // opt out of it in their own sheet. Without the same opt-out a pill here
  // is visibly squarer than the pill beside it in the same toolbar.
  '.ccg-bar{grid-area:2/1/3/-1;height:6px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-bg-layer-3);overflow:hidden}',
  '.ccg-barFill{height:100%;border-radius:999px;corner-shape:round;background:var(--dsw-alias-brand-primary,#4D6BFE);transition:width .3s ease}',
  '.ccg-barFull{background:var(--dsw-alias-state-error-primary,#d9534f)}',
  '.ccg-percent{flex:0 0 auto;text-align:right;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}',
  '.ccg-metric{display:flex;flex-direction:column;gap:2px}',
  '.ccg-metricLabel{font-size:11px;color:var(--dsw-alias-label-tertiary,inherit)}',
  '.ccg-metricValue{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}',
  '.ccg-metricDetail{font-size:11px;color:var(--dsw-alias-label-tertiary,inherit)}',
  // raw / summary
  '.ccg-pre{margin:0;max-height:220px;overflow:auto;padding:10px 12px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.1));font-family:var(--ds-font-family-code,var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace));font-size:11px;line-height:1.55;white-space:pre-wrap;word-break:break-word}',
  '.ccg-foot{display:flex;align-items:center;gap:8px;padding-top:14px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
  '.ccg-summary{font-size:12px;color:var(--dsw-alias-label-tertiary,inherit)}',
  // Native controls owned by this bundle. Each one uses the host's public
  // theme tokens and the same geometry as the shell's visual language.
  '.ccg-fbBtn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:36px;padding:0 14px;border:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:14px;line-height:22px;cursor:pointer}',
  '.ccg-fbBtnSm{height:28px;padding:0 10px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px}',
  '@media (hover:hover){.ccg-fbBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}}',
  '.ccg-fbBtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6));outline-offset:1px}',
  '.ccg-fbBtn:disabled{opacity:.4;cursor:not-allowed}',
  '.ccg-fbBtnOutline{border:.5px solid transparent;box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsh-button-outline-color,var(--dsw-alias-border-l3,rgba(127,127,127,.35)))}',
  '.ccg-fbBtnPrimary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4D6BFE));color:var(--dsw-alias-label-primary-foreground,#fff)}',
  '@media (hover:hover){.ccg-fbBtnPrimary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#4D6BFE))}}',
  '.ccg-fbBtnIcon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}',
  '.ccg-fbTag{display:inline-flex;align-items:center;border-radius:999px;corner-shape:round;padding:1px 8px;font-size:11px;line-height:17px;font-weight:500;white-space:nowrap}',
  '.ccg-fbTag[data-tone=outline]{border:.5px solid var(--dsw-alias-border-l4);color:var(--dsw-alias-label-secondary,inherit)}',
  '.ccg-fbTag[data-tone=solid]{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}',
  '.ccg-fbTag[data-tone=neutral]{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary,inherit)}',
  '.ccg-fbTag[data-tone=quiet]{color:var(--dsw-alias-label-secondary,inherit)}',
  '.ccg-fbTag[data-tone=success]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary);color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 52%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-fbTag[data-tone=info]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary);color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 52%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-fbTag[data-tone=warning]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary);color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 56%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-fbTag[data-tone=danger]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary);color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ec1313) 58%,var(--dsw-alias-label-primary,#111))}',
  '.ccg-fbInput{flex:1 1 auto;min-width:0;height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.35));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-3,rgba(127,127,127,.08)));color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:13px}',
  '.ccg-fbInput::placeholder{color:var(--dsw-alias-label-dimmed,var(--dsw-alias-label-tertiary,inherit))}',
  '.ccg-fbInput:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}',
  '.ccg-select{height:32px;min-width:110px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l4,rgba(127,127,127,.35));border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-layer-3,rgba(127,127,127,.08)));color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:13px}',
  '.ccg-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary)}',
  '.ccg-fbSwitch{flex:none;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;cursor:pointer;background:var(--dsw-alias-border-l3);position:relative}',
  '.ccg-fbSwitch:disabled{cursor:default;opacity:.5}',
  '.ccg-fbSwitch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary,#4D6BFE));outline-offset:2px}',
  '.ccg-fbSwitch[aria-checked=true]{background:var(--dsw-alias-brand-primary,#4D6BFE)}',
  '.ccg-fbSwitch span{position:absolute;top:2px;left:2px;display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-label-primary-foreground,#fff);transition:transform 120ms ease}',
  '.ccg-fbSwitch[aria-checked=false] span{background:var(--dsw-alias-switch-thumb,var(--dsw-alias-label-primary-foreground,#fff))}',
  '.ccg-fbSwitch[aria-checked=true] span{transform:translateX(16px)}',
  '@container ccgpage (max-width:620px){.ccg-card{padding:10px 12px;border-radius:var(--dsw-radius-lg,16px)}.ccg-head{gap:8px}.ccg-headInline{padding-top:0}.ccg-cardHead{gap:6px}.ccg-pageNav{gap:2px;padding:3px;border-radius:var(--dsw-radius-sm,8px)}.ccg-pageTab{padding:8px 10px;font-size:12px}.ccg-meter{grid-template-columns:minmax(0,1fr);gap:4px}.ccg-meterHead{grid-area:auto}.ccg-meterDetail{grid-area:auto;text-align:left}.ccg-bar{grid-area:auto;margin:2px 0}.ccg-meterLabel{flex-basis:auto}.ccg-modelList table{min-width:680px}.ccg-modelList th:first-child,.ccg-modelList td:first-child{min-width:142px;max-width:160px}.ccg-foot{flex-wrap:wrap}}',
  '@media (pointer:coarse){.ccg-fbInput,.ccg-select,.ccg-textarea{font-size:16px}.ccg-fbInput,.ccg-select{height:40px}.ccg-fbBtnSm{height:32px}.ccg-checkbox{width:20px;height:20px}}',
  // Motion is decoration here: the bar's width, the disclosure's rotation and
  // the segment's colour all read the same without it. Every shipped module
  // that animates ships this block; a card inside those pages should too.
  '@media (prefers-reduced-motion: reduce){.ccg-barFill,.ccg-disclosureMark,.ccg-segment,.ccg-tab,.ccg-tabIndicator,.ccg-fbSwitch span{transition:none}}',
].join('')
