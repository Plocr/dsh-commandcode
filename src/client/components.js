    // ── components ──────────────────────────────────────────────────────────
    /**
     * One labelled field, in the shape the shell's own settings form uses: the
     * label and its badges on one row, the control under them, and the hint that
     * belongs to *this* field under that.
     *
     * The reset is a text button rather than a bordered one — the same choice
     * `fields.module.css` makes, because a field that carries a user override
     * would otherwise grow a second button-sized control beside the one it is
     * describing.
     */
    function Row(props) {
      const overridden = props.overridden === true
      const hintId = props.id === undefined ? undefined : `${props.id}-hint`
      return h('div', { className: 'ccg-field' },
        h('div', { className: 'ccg-fieldHead' },
          // A real `<label for>` where the caller gave the control an id, as the
          // shell's own settings fields do: a sibling span leaves the input with
          // no accessible name at all, and "edit text, blank" is what a screen
          // reader then announces for every field in this section.
          props.id === undefined
            ? h('span', { className: 'ccg-fieldLabel' }, props.label)
            : h('label', { className: 'ccg-fieldLabel', htmlFor: props.id }, props.label),
          overridden ? h(Tag, { tone: 'neutral' }, props.t.overridden) : null,
          overridden
            ? h('button', { type: 'button', className: 'ccg-fieldReset', disabled: props.disabled === true, onClick: props.onReset }, props.t.reset)
            : null),
        h('div', { className: 'ccg-fieldControl' }, props.children),
        props.hint === undefined ? null : h('p', { className: 'ccg-fieldHint', id: hintId }, props.hint))
    }

    /**
     * The plugin's own mark: a terminal prompt — a chevron and a caret — drawn
     * here from two strokes rather than borrowed from the vendor, so it is
     * unambiguously this project's to license while still reading as "command
     * line" at the 18px the header renders it at. The tile behind it comes from
     * the header, which supplies the colour.
     */
    function CommandCodeMark(props) {
      const size = props?.size ?? 18
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2.2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', { d: 'M6 7.5 10.5 12 6 16.5' }),
      h('path', { d: 'M12.5 16.5H18' }))
    }

    /**
     * One quota line: its label, the share consumed, a bar, and — for a rolling
     * window — when it resets.
     *
     * The percentage leads because the share is the question a quota answers;
     * the absolute figures stay beside it in smaller type so the number can be
     * checked rather than taken on trust.
     */
    /**
     * A folded section: a left-aligned title row that opens its content.
     *
     * Drawn from plain elements rather than the shell's Button, three of whose
     * own styles fight this use — it stretches to the row, centres its label,
     * and paints a background, so a folded section read as a centred call to
     * action. A disclosure header is a heading; it should look like the title
     * row inside the boxes above it, which is what this reproduces.
     */
    /**
     * The disclosure's leading glyph: one chevron, rotated a quarter turn when
     * the section is open.
     *
     * Drawn rather than typed. The `▸`/`▾` pair this replaces is a pair of
     * font glyphs, and the platform UI font is not guaranteed to have either —
     * where it does not, the reader gets a tofu box in the one place that says
     * the section can be opened.
     */
    function DisclosureMark(props) {
      return h('span', {
        className: `ccg-disclosureMark${props.open === true ? ' ccg-disclosureMarkOpen' : ''}`,
        'aria-hidden': 'true',
      }, h('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        focusable: 'false',
      }, h('path', { d: 'M9 5.5 15.5 12 9 18.5' })))
    }

    function Disclosure(props) {
      const open = props.open === true
      return h('section', { className: 'ccg-section' },
        h('button', {
          type: 'button',
          className: 'ccg-disclosure',
          'aria-expanded': open,
          onClick: props.onToggle,
        },
        h(DisclosureMark, { open }),
        h('span', null, props.title)),
        open ? props.children : null)
    }

    function MeterRow(props) {
      const percent = props.percent
      const known = Number.isFinite(percent)
      return h('div', { className: 'ccg-meter' },
        h('div', { className: 'ccg-meterHead' },
          h('span', { className: 'ccg-meterLabel' }, props.label),
          known
            ? h('span', { className: 'ccg-percent' }, props.percentUsed ? props.t.usagePercentUsed(formatPercent(percent)) : formatPercent(percent))
            : h('span', { className: 'ccg-percent ccg-muted' }, props.t.usagePercentUnknown),
          props.exceeded === true ? h(Tag, { tone: 'danger' }, props.t.usageExceeded) : null,
          props.resetText === undefined ? null : h('span', { className: 'ccg-muted' }, props.resetText)),
        props.detail === undefined ? null : h('span', { className: 'ccg-meterDetail' }, props.detail),
        known ? h('div', {
          className: 'ccg-bar',
          role: 'progressbar',
          'aria-label': props.label,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': Math.round(percent),
          'aria-valuetext': `${props.percentUsed ? props.t.usagePercentUsed(formatPercent(percent)) : formatPercent(percent)}${props.detail === undefined ? '' : ` · ${props.detail}`}`,
        },
          h('div', {
            className: `ccg-barFill${percent >= 100 ? ' ccg-barFull' : ''}`,
            style: { width: `${percent}%` },
            'aria-hidden': 'true',
          })) : null)
    }

    /** The account panel: identity, plan, windows, credits and period totals. */
    function UsagePanel(props) {
      const t = props.t
      const usage = props.usage
      const report = usage.report !== null && typeof usage.report === 'object' ? usage.report : undefined
      const busy = usage.phase === 'loading'
      /**
       * One figure. The optional third line exists because a bare `a / b` makes
       * the reader guess what `b` is — an input/output split, a share of a
       * total, or two unrelated numbers. Every ratio on this panel names both
       * of its halves.
       */
      const metric = (label, value, detail) => h('div', { className: 'ccg-metric' },
        h('span', { className: 'ccg-metricLabel' }, label),
        h('span', { className: 'ccg-metricValue' }, value),
        detail === undefined ? null : h('span', { className: 'ccg-metricDetail' }, detail))
      /**
       * The account panel reads a report the host assembled, so a sub-object
       * that arrives as `null` rather than absent must not take the whole card
       * down with it — there is no error boundary above this, and a render
       * throw blanks every section, not just this one.
       */
      const credits = report?.credits ?? undefined
      const usageTotals = report?.usage ?? undefined
      const plan = report?.plan ?? undefined
      const account = report?.account ?? undefined
      /**
       * The official dollar table the host attached to this report, when it
       * could quote one. The balance stays credits on screen; the range below
       * it is what those credits are worth on the vendor's own model table.
       */
      const dollar = report?.dollar !== null && typeof report?.dollar === 'object' ? report.dollar : undefined
      /**
       * The monthly row's figures, plus the dollar range for what is left once
       * the official table is known. The host's `report.monthly` is the single
       * source of truth; the old sum of two differently-clocked aggregates is
       * only a compatibility fallback for a host that does not send it.
       */
      const monthlyDetail = (pool) => {
        const parts = [t.usageMonthlyDetail(t.credits(formatCredits(pool.left)), t.credits(formatCredits(pool.used)))]
        if (Number.isFinite(pool.cap)) parts.push(t.usageMonthlyCap(t.credits(formatCredits(pool.cap))))
        const base = parts.join(' · ')
        const range = dollarRangeOf(dollar, pool.left)
        return range === null ? base : `${base} · ${t.dollarApprox(t.dollarRange(formatDollars(range.min), formatDollars(range.max)))}`
      }
      const rawMonthly = report?.monthly !== null && typeof report?.monthly === 'object' ? report.monthly : undefined
      let monthly
      if (rawMonthly !== undefined) {
        if (rawMonthly.known === true && Number.isFinite(rawMonthly.usedPercent)
          && Number.isFinite(rawMonthly.used) && Number.isFinite(rawMonthly.remaining)) {
          monthly = {
            known: true,
            percent: Math.min(Math.max(rawMonthly.usedPercent, 0), 100),
            left: rawMonthly.remaining,
            used: rawMonthly.used,
            cap: Number.isFinite(rawMonthly.cap) ? rawMonthly.cap : undefined,
            suspect: rawMonthly.suspect === true,
          }
        } else {
          monthly = { known: false, reason: rawMonthly.reason, suspect: rawMonthly.suspect === true }
        }
      } else if (credits !== undefined) {
        const legacyLeft = credits.monthlyCredits
        const legacyUsed = usageTotals?.totalMonthlyCredits ?? usageTotals?.totalCredits
        if (credits.monthlyCreditsKnown !== false && Number.isFinite(legacyLeft)
          && usageTotals !== undefined && usageTotals.monthlyCreditsUsedKnown !== false
          && Number.isFinite(legacyUsed) && legacyLeft + legacyUsed > 0) {
          monthly = { known: true, left: legacyLeft, used: legacyUsed, percent: percentValue(legacyUsed, legacyLeft + legacyUsed), legacy: true }
        } else {
          monthly = {
            known: false,
            reason: credits.monthlyCreditsKnown === false || !Number.isFinite(legacyLeft) ? 'credit-balance-unavailable' : undefined,
          }
        }
      }
      const windowHasData = (window) => window !== null && typeof window === 'object'
        && (Number.isFinite(window.used) || Number.isFinite(window.cap) || Number.isFinite(window.resetAt) || window.exceeded === true)
      const windowUsedKnown = (window) => window.usedKnown === true
        || (window.usedKnown === undefined && Number.isFinite(window.used))
      const windowCapKnown = (window) => window.capKnown === true
        || (window.capKnown === undefined && Number.isFinite(window.cap))
      const windowDetail = (window) => {
        const used = windowUsedKnown(window)
        const cap = windowCapKnown(window)
        if (used && cap) return t.usageWindowDetail(t.credits(formatCredits(window.used)), t.credits(formatCredits(window.cap)))
        if (used) return t.usageWindowUsedOnly(t.credits(formatCredits(window.used)))
        if (cap) return t.usageWindowCapOnly(t.credits(formatCredits(window.cap)))
        return t.usageWindowUnknown
      }
      /**
       * Whether any rolling window is on screen, so its note has something to
       * explain. A window missing a measured half still appears with its known
       * figure and an unknown percentage instead of an invented zero.
       */
      const windowCount = [credits?.fiveHour, credits?.weekly].filter(windowHasData).length
      /** A rolling window as a quota line, or nothing when the host omitted it. */
      const windowMeter = (window, label) => {
        if (!windowHasData(window)) return null
        const remaining = secondsUntil(window.resetAt)
        return h(MeterRow, {
          key: label,
          label,
          percent: percentOf(window),
          detail: windowDetail(window),
          exceeded: window.exceeded === true,
          resetText: remaining === undefined ? undefined : t.usageResets(formatDuration(remaining)),
          t,
        })
      }
      const planConfirmed = plan !== undefined && plan.activePlanKnown !== false && plan.tierKnown !== false && plan.source !== 'credits'
      const showUnconfirmedPlan = !planConfirmed && (plan !== undefined || report?.subscription !== undefined
        || (Array.isArray(report?.warnings) && report.warnings.length > 0))
      const warnings = Array.isArray(report?.warnings) ? report.warnings : []
      const fetchedMs = typeof report?.fetchedAt === 'string' ? Date.parse(report.fetchedAt) : NaN
      const fetchedKnown = Number.isFinite(fetchedMs)
      const fetchedStale = fetchedKnown && Date.now() - fetchedMs > USAGE_REFRESH_MS * 2
      const fetchedLabel = fetchedKnown
        ? new Date(fetchedMs).toLocaleString(t.lang === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : ''
      return h('section', { className: 'ccg-card', 'data-ccg-usage': true },
        h('div', { className: 'ccg-cardHead' },
          h('h4', { className: 'ccg-cardTitle' }, t.usage),
          fetchedKnown ? h('span', { className: 'ccg-muted' }, t.usageUpdatedAt(fetchedLabel)) : null,
          fetchedStale ? h(Tag, { tone: 'warning' }, t.usageStale) : null,
          h('span', { className: 'ccg-spacer' }),
          h(Button, {
            variant: 'outline',
            size: 'sm',
            icon: IconRefresh === undefined ? null : h(IconRefresh, null),
            disabled: busy,
            'aria-busy': busy ? 'true' : undefined,
            onClick: props.onRefresh,
          }, busy ? t.usageLoading : t.usageRefresh)),
        // `role="status"` so a failure that arrives while the reader is looking
        // somewhere else is announced rather than only painted.
        usage.error === undefined || usage.error === null
          ? null
          : h('p', { className: 'ccg-error', role: 'status' }, `${t.usageFailed}: ${usage.error}`),
        report === undefined
          ? (busy ? null : h('p', { className: 'ccg-hint' }, t.usageEmpty))
          : h('div', { className: 'ccg-cardBody' },
            h('div', { className: 'ccg-row' },
              h('span', { className: 'ccg-strong' },
                account?.userName || account?.name || account?.id || ''),
              planConfirmed ? h(Tag, { tone: 'info' }, `${t.usagePlan} ${plan.name}`) : null,
              showUnconfirmedPlan ? h(Tag, { tone: 'outline' }, t.usagePlanUnverified) : null),
            // The two rolling windows bracket the near term, so they lead; the
            // monthly pool is the slowest-moving number and reads last.
            windowMeter(credits?.fiveHour, t.usageFiveHour),
            windowMeter(credits?.weekly, t.usageWeekly),
            windowCount > 0 ? h('p', { className: 'ccg-hint' }, t.usageWindowNote) : null,
            monthly === undefined
              ? null
              : monthly.known
                ? [
                  h(MeterRow, {
                    key: 'monthly',
                    label: t.usageCreditsMonthly,
                    percent: monthly.percent,
                    percentUsed: true,
                    detail: monthlyDetail(monthly),
                    exceeded: monthly.percent >= 100,
                    t,
                  }),
                  monthly.percent >= 100
                    ? h('p', { key: 'monthlyExhausted', className: 'ccg-warnText', role: 'status' }, t.usageMonthlyExhausted)
                    : null,
                  monthly.suspect === true
                    ? h('p', { key: 'monthlySuspect', className: 'ccg-hint' }, t.usageMonthlySuspect)
                    : null,
                ]
                : h('p', { key: 'monthlyUnknown', className: 'ccg-hint' }, monthlyUnknownLabel(t, monthly)),
            h('div', { className: 'ccg-metrics' },
              credits === undefined || !Number.isFinite(credits.purchasedCredits)
                ? null
                : metric(t.usageCreditsPurchased, t.credits(formatCredits(credits.purchasedCredits))),
              credits === undefined || !Number.isFinite(credits.freeCredits)
                ? null
                : metric(t.usageCreditsFree, t.credits(formatCredits(credits.freeCredits))),
              usageTotals === undefined || !Number.isFinite(usageTotals.totalCount)
                ? null
                : metric(
                  t.usageRequests,
                  formatCount(usageTotals.totalCount),
                  Number.isFinite(usageTotals.failedCount) && usageTotals.failedCount > 0 ? t.usageFailedCount(usageTotals.failedCount) : undefined,
                ),
              usageTotals === undefined || !Number.isFinite(usageTotals.totalCost)
                ? null
                : metric(t.usageCost, formatMoney(usageTotals.totalCost)),
              // A missing usage field is unknown, not zero. Prefer the stated
              // total, otherwise sum only halves the host actually measured.
              (() => {
                if (usageTotals === undefined) return null
                const totalKnown = Number.isFinite(usageTotals.totalTokens)
                const inKnown = Number.isFinite(usageTotals.totalTokensIn)
                const outKnown = Number.isFinite(usageTotals.totalTokensOut)
                if (!totalKnown && !inKnown && !outKnown) return null
                const total = totalKnown ? usageTotals.totalTokens : (inKnown ? usageTotals.totalTokensIn : 0) + (outKnown ? usageTotals.totalTokensOut : 0)
                const detail = inKnown && outKnown ? t.usageTokenSplit(formatCount(usageTotals.totalTokensIn), formatCount(usageTotals.totalTokensOut)) : undefined
                return metric(t.usageTokens, formatCount(total), detail)
              })()),
            Array.isArray(report.failures) && report.failures.length > 0
              ? h('p', { className: 'ccg-hint' }, report.failures.join(' · '))
              : null,
            warnings.length > 0
              ? h('ul', { className: 'ccg-diffList', role: 'status' },
                ...warnings.map((code, index) => h('li', { key: `${code}-${index}` }, usageWarningLabel(t, code))))
              : null,
            report.raw === undefined
              ? null
              : h('details', null,
                h('summary', { className: 'ccg-muted' }, t.usageRaw),
                h('pre', { className: 'ccg-pre' }, JSON.stringify(report.raw, null, 2)))))
    }

    /** The full page behind one Plugins-page card. */
    function CommandCodeCard(props) {
      const t = props.t
      const surface = (view, node) => h('div', { className: 'ccg-surface',
        hidden: props.pageView !== undefined && props.pageView !== view }, node)
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const [advanced, setAdvanced] = React.useState(false)
      const [providersOpen, setProvidersOpen] = React.useState(false)
      /**
       * Which protocol's panel the merged provider card shows. Null means "the
       * first tab the host described", so a describe that renames its slots
       * still opens on a real one rather than on a slot that is gone.
       */
      const [providerTab, setProviderTab] = React.useState(null)
      const uid = domUid(React.useId())
      const actions = props.actions
      const management = props.management
      const managementState = React.useSyncExternalStore(
        management?.store?.subscribe ?? noopSubscribe,
        management?.store?.getSnapshot ?? nullSnapshot,
      )
      const managementBusy = managementState?.busy === true
      React.useEffect(() => {
        if (typeof actions.refreshStatus === 'function') void actions.refreshStatus()
      }, [actions])
      React.useEffect(() => {
        if (props.pageView === 'account' && typeof actions.refreshUsage === 'function') void actions.refreshUsage()
      }, [props.pageView, actions])
      const status = state.status
      const fields = state.fields
      const saving = state.phase === 'saving'
      const running = state.sync.phase === 'running'
      const syncResult = state.sync.result
      const writable = status?.writable !== false
      const locked = saving || !writable
      const actionBusy = running || saving || managementBusy
      const fieldId = (key) => `${uid}-field-${key}`
      /** Whether this seat renders its own header, or the shell prints one above. */
      const chrome = props.chrome !== false
      /** The build the host reported, or undefined when it could not say one. */
      const version = statusVersion(status)
      /**
       * A card newer than the process serving it.
       *
       * The client half is re-read from disk on every page load, the host half
       * only at boot, so this state is reachable after every update — and it is
       * otherwise indistinguishable from "the fix did nothing".
       */
      const hostStale = status !== undefined && status !== null && version === undefined
      /**
       * Everything the tier has produced, as one number. This is the question
       * the card exists to answer, and for most readers the only thing worth
       * knowing about the generated providers — their names and per-route
       * states live behind a disclosure further down.
       *
       * Only the create states and a stated count contribute. A target the host
       * reports as created without a count makes the *sum* unknown, not zero, and
       * `undefined` would poison it into NaN — which reads as "nothing has been
       * created" beside routes that exist.
       */
      const modelsFound = Object.values(status?.targets ?? {})
        .filter((target) => target !== null && typeof target === 'object' && target.created === true)
        .reduce((total, target) => total + (Number.isFinite(target.models) ? target.models : 0), 0)

      const textRow = (spec) => h(Row, {
        key: spec.key,
        id: fieldId(spec.key),
        label: t[spec.copy ?? spec.key],
        hint: spec.hint === undefined ? undefined : t[spec.hint],
        t,
        overridden: state.overrides[spec.key] === true,
        disabled: locked,
        onReset: () => actions.reset(spec.key),
      }, h(Input, {
        id: fieldId(spec.key),
        'aria-describedby': spec.hint === undefined ? undefined : `${fieldId(spec.key)}-hint`,
        value: fields[spec.key] ?? '',
        placeholder: spec.fallback ?? '',
        disabled: locked,
        onChange: (event) => actions.edit(spec.key, event.target.value),
      }))

      /**
       * The tier picker: one value out of four. It is a real radio group with
       * roving focus and the arrow/Home/End walk, styled with the same token
       * geometry as the shell's segmented controls without importing them.
       */
      const planPicker = () => {
        const movePlan = (event, index) => {
          let next
          switch (event.key) {
            case 'ArrowRight': case 'ArrowDown': next = (index + 1) % PLANS.length; break
            case 'ArrowLeft': case 'ArrowUp': next = (index - 1 + PLANS.length) % PLANS.length; break
            case 'Home': next = 0; break
            case 'End': next = PLANS.length - 1; break
            default: return
          }
          event.preventDefault()
          event.stopPropagation()
          const buttons = event.currentTarget.parentElement?.querySelectorAll?.('[role="radio"]')
          const target = buttons?.[next]
          if (target === undefined || target === null) return
          target.focus?.()
          if (fields.plan !== PLANS[next].value) actions.edit('plan', PLANS[next].value)
        }
        return h('div', { className: 'ccg-segments ccg-planPicker', role: 'radiogroup', 'aria-label': t.plan },
          PLANS.map((plan, index) => h('button', {
            key: plan.value,
            type: 'button',
            role: 'radio',
            className: 'ccg-segment',
            'aria-checked': fields.plan === plan.value,
            tabIndex: fields.plan === plan.value ? 0 : -1,
            disabled: locked,
            onClick: () => { if (fields.plan !== plan.value) actions.edit('plan', plan.value) },
            onKeyDown: (event) => movePlan(event, index),
          }, plan.title)))
      }

      /**
       * One switch: its dictionary entry, the sentence explaining it, and the
       * control. The field name and the copy key differ wherever they would not
       * read the same (`webSearch` is labelled by `search`), so the mapping
       * decides both the label and which hint belongs underneath.
       */
      const toggle = (key) => {
        const copy = BOOL_COPY[key] ?? key
        const hintId = `${uid}-hint-${key}`
        return h('div', { className: 'ccg-switch', key },
          h('div', { className: 'ccg-switchText' },
            h('span', { className: 'ccg-switchTitle' }, t[copy]),
            h('p', { className: 'ccg-hint', id: hintId }, t[`${copy}Hint`] ?? '')),
          h(Switch, {
            checked: fields[key] === true,
            label: t[copy],
            describedBy: hintId,
            disabled: locked,
            onChange: (next) => actions.edit(key, next),
          }))
      }

      /** A failure the reader can act on, in the one place the card keeps them. */
      const problem = (text) => h('div', { className: 'ccg-notice' },
        IconWarning === undefined ? null : h(IconWarning, { size: 16 }),
        // `role="status"` so a failure that arrives without a click — a failed
        // background read, a refused sync — is announced rather than only drawn.
        h('p', { className: 'ccg-error', role: 'status' }, text))

      /** What the last sync did, when there was one. */
      const syncSummary = () => {
        if (syncResult === undefined) return null
        return h('div', { className: 'ccg-cardBody' },
          h('div', { className: 'ccg-row' },
            h(Tag, { tone: 'info' }, syncResult.dryRun === true ? t.syncDryRun : t.syncDone),
            h('span', { className: 'ccg-muted' }, t.syncResult(syncResult.live ?? 0, syncResult.plan ?? fields.plan)),
          ),
          Array.isArray(syncResult.skipped) && syncResult.skipped.length > 0
            ? skippedChannelNotes(syncResult, t).map((line, index) => h('p', { key: `skipped-${index}`, className: 'ccg-hint' }, line))
            : null,
          routeProbeNotes(syncResult, t).map((line, index) => h('p', { key: `probe-${index}`, className: 'ccg-hint' }, line)),
          Array.isArray(syncResult.diagnostics) && syncResult.diagnostics.length > 0
            ? syncResult.diagnostics.map((line, index) => h('p', { key: index, className: 'ccg-hint' }, line))
            : null,
        )
      }

      /**
       * The freshest account subscription: a usage report just read overrides
       * the snapshot `describe` returned earlier. Keeping the old header tag
       * after a failed/unconfirmed account lookup would label the user with a
       * tier the latest read explicitly refused to confirm.
       */
      const usageReport = state.usage.report !== null && typeof state.usage.report === 'object' ? state.usage.report : undefined
      const subscription = usageReport !== undefined ? usageReport.subscription ?? null : status?.subscription ?? null
      const subscriptionTag = subscriptionTagText(subscription, t)
      /**
       * The tier the account's subscription maps to but the config is not using.
       *
       * This is the one mismatch a reader cannot see coming: they bought a
       * subscription, installed the plugin, and the card says the account is on
       * GOAT while the plugin writes Pro. Naming both here is the whole fix.
       */
      const subscribedPlan = subscriptionMismatch(subscription, fields.plan)
      const subscribedTier = subscribedPlan === null ? undefined : tierList(status).find((tier) => tier.plan === subscribedPlan)

      /**
       * The tab strip of the merged provider card: one tab per protocol slot,
       * rendered locally with equal-width columns, a sliding indicator and the
       * roving tab stop / Left-Right-Home-End walk the host's tab pattern uses.
       */
      const tabId = (slot) => `${uid}-tab-${domUid(slot)}`
      const panelId = (slot) => `${uid}-panel-${domUid(slot)}`
      const tabStrip = (tabs, active) => {
        const activeIndex = Math.max(tabs.findIndex((tab) => tab.slot === active.slot), 0)
        const move = (event, index) => {
          let next
          switch (event.key) {
            case 'ArrowRight': next = (index + 1) % tabs.length; break
            case 'ArrowLeft': next = (index - 1 + tabs.length) % tabs.length; break
            case 'Home': next = 0; break
            case 'End': next = tabs.length - 1; break
            default: return
          }
          event.preventDefault()
          event.stopPropagation()
          const buttons = event.currentTarget.parentElement?.querySelectorAll?.('[role="tab"]')
          buttons?.[next]?.focus?.()
          setProviderTab(tabs[next].slot)
        }
        return h('div', {
          className: 'ccg-tabs',
          role: 'tablist',
          'aria-label': t.targetTabs,
          style: { '--ccg-tab-count': String(tabs.length), '--ccg-tab-index': String(activeIndex) },
        },
          h('span', { className: 'ccg-tabIndicator', 'aria-hidden': 'true' }),
          tabs.map((tab, index) => h('button', {
            key: tab.slot,
            type: 'button',
            role: 'tab',
            id: tabId(tab.slot),
            className: 'ccg-tab',
            'aria-selected': tab.slot === active.slot,
            'aria-controls': panelId(tab.slot),
            // Only the selected tab stays in the tab order, which is what a
            // tablist is: Tab leaves the strip, the arrows move inside it.
            tabIndex: tab.slot === active.slot ? 0 : -1,
            onClick: () => setProviderTab(tab.slot),
            onKeyDown: (event) => move(event, index),
          }, tab.label)))
      }

      /** One slot: the key it is written to, its protocol, and where its key lives. */
      const tabPanel = (tab) => {
        const target = tab.target ?? {}
        const created = target.created === true
        const key = typeof target.key === 'string' && target.key !== '' ? target.key : providerKey(fields.plan, tab.slot)
        const api = typeof target.api === 'string' ? target.api : ''
        return h('div', {
          className: 'ccg-tabPanel',
          role: 'tabpanel',
          id: panelId(tab.slot),
          'aria-labelledby': tabId(tab.slot),
          tabIndex: 0,
        },
        h('div', { className: 'ccg-row' },
          h('span', { className: 'ccg-mono' }, key),
          h('span', { className: 'ccg-spacer' }),
          created ? h(Tag, { tone: 'info' }, t.created) : h(Tag, { tone: 'outline' }, t.missing)),
        // A route that was never created states no protocol: the host writes
        // that field when it writes the route, and naming one here would
        // describe a route the host has not decided about.
        api === ''
          ? null
          : h('div', { className: 'ccg-row' },
            h('span', { className: 'ccg-muted' }, t.protocol),
            h('span', { className: 'ccg-mono' }, api)),
        created ? h('span', { className: 'ccg-muted' }, t.models(Number.isFinite(target.models) ? target.models : 0)) : null,
        h('p', { className: 'ccg-hint' }, t.keyWhere),
        status.hasKey === true
          ? h('p', { className: 'ccg-hint' }, t.keyWhereEnv(status.apiKeyEnv ?? DEFAULT_API_KEY_ENV))
          : null)
      }

      /**
       * The generated providers: one card, one tab per route slot.
       *
       * The section used to render a row per slot, so a single subscription
       * read as two providers whose keys differed by a suffix, and the reader
       * had to work out that `commandcode-goat-autosync` and
       * `commandcode-goat-anthropic` are one tier over two protocols. The name
       * is stated once here and the protocol, which is the only thing that
       * actually differs, is the tab.
       */
      const providerCard = () => {
        const tabs = providerTabs(status.targets)
        const active = tabs.find((tab) => tab.slot === providerTab) ?? tabs[0]
        return h('div', { className: 'ccg-provider' },
          h('div', { className: 'ccg-providerHead' },
            h('span', { className: 'ccg-providerName' }, providerName(status, fields.plan))),
          tabStrip(tabs, active),
          tabPanel(active))
      }

      /**
       * The routes another tier left behind.
       *
       * These are the ghosts of a tier switch: the host writes the new tier's
       * routes and leaves the old ones in llm-pi-ai, where they keep showing up
       * in Settings → Models beside the live ones. One muted line when there are
       * none, because the absence answers the same question.
       */
      const staleBlock = () => {
        const rows = staleRoutes(status.stale)
        const removed = state.prune.result?.removed
        /**
         * The leftovers the sweep refused to touch.
         *
         * A route with custom configuration or an unknown baseline is left in
         * place and reported instead. The
         * result has always carried that list; the card used to print only the
         * removal count, so pressing 清理残留 over such a route answered
         * "已清理 0 条残留路由" while the row it named stayed on screen.
         */
        const kept = state.prune.result?.protected
        return h('div', { className: 'ccg-section' },
          rows.length === 0
            ? h('p', { className: 'ccg-muted' }, t.staleEmpty)
            : h('div', { className: 'ccg-stale' },
              h('div', { className: 'ccg-row' },
                h('span', { className: 'ccg-staleTitle' }, t.stale),
                h('span', { className: 'ccg-spacer' }),
                h(Button, {
                  variant: 'outline',
                  size: 'sm',
                  disabled: state.prune.phase === 'running',
                  onClick: () => actions.prune(),
                }, state.prune.phase === 'running' ? t.pruning : t.prune)),
              h('p', { className: 'ccg-hint' }, t.staleHint),
              rows.map((row) => h('div', { key: row.key, className: 'ccg-staleRow' },
                h('span', { className: 'ccg-mono' }, row.key),
                h(Tag, { tone: 'outline' }, t.staleTier(row.title)),
                row.models === null ? null : h('span', { className: 'ccg-muted' }, t.models(row.models))))),
          // The result outlives the list it describes: a prune that emptied
          // `stale` still has to say what it removed — and what it would not.
          Array.isArray(removed) ? h('p', { className: 'ccg-hint' }, t.pruneResult(removed.length)) : null,
          Array.isArray(kept) && kept.length > 0
            ? h('p', { className: 'ccg-hint' }, t.pruneKept(kept.join(', ')))
            : null)
      }

      /**
       * One tier, as a card.
       *
       * Its body carries no click handler on purpose: the tier picker above is
       * the control that stages a tier, and a card that switched the tier when
       * clicked would make the figures it prints the trigger for changing them.
       *
       * Only the selected tier is ever drawn, so the card never carries a
       * "switch to this tier" button: the picker beside it is that control, and
       * four cards that each restate a tier nobody chose is most of why this
       * section read as a wall of text.
       */
      const tierCard = (tier) => {
        const selected = tier.selected === true
        const subscribed = tier.subscribed === true
        const models = tierModelLine(tier, t)
        // A host that states an empty string stated nothing; the card would
        // otherwise render a blank heading where the tier's name belongs.
        const title = typeof tier.title === 'string' && tier.title !== '' ? tier.title : planTitle(tier.plan)
        const provider = typeof tier.provider === 'string' && tier.provider !== ''
          ? tier.provider
          : providerDisplayName(tier.plan, 'openai')
        const docURL = typeof tier.docURL === 'string' ? tier.docURL : ''
        return h('div', { key: tier.plan, className: `ccg-tier${selected ? ' ccg-tierSelected' : ''}` },
          h('div', { className: 'ccg-tierHead' },
            h('span', { className: 'ccg-tierTitle' }, title),
            h('span', { className: 'ccg-muted' }, provider),
            h('span', { className: 'ccg-spacer' }),
            // `solid` names the current selection, which is what the shell
            // reserves that tone for; the subscription is a different fact
            // about the same tier and wears `info`.
            selected ? h(Tag, { tone: 'solid' }, t.tierSelected) : null,
            subscribed
              ? h(Tag, { tone: 'info' }, tier.source === 'organization'
                ? t.subscribedOrganization
                : tier.source === 'personal'
                  ? t.subscribedPersonal
                  : t.subscribedUnknown)
              : null),
          // A host that cannot describe its tiers is not waiting for a sync: no
          // sync will ever add the field, and telling the reader to wait for one
          // sends them looking for a problem that is a restart away.
          hostTooOld ? null : h('p', { className: models.unknown ? 'ccg-muted' : 'ccg-hint' }, models.text),
          // Each size states its quota in credits, and under it the vendor's
          // own dollar figures for that pool — a range, because which model
          // the credits land on is the reader's choice, dated, because the
          // table is a capture rather than a live reading.
          tierVariants(tier).flatMap((variant, index) => {
            const quota = h('p', { key: variant.label ?? index, className: 'ccg-quota' }, quotaLine(t, variant))
            const dollar = variant.dollar
            const min = Number(dollar?.min)
            const max = Number(dollar?.max)
            const capturedAt = typeof dollar?.capturedAt === 'string' ? dollar.capturedAt : ''
            if (!Number.isFinite(min) || !Number.isFinite(max) || capturedAt === '') return [quota]
            const range = t.dollarRange(formatDollars(min), formatDollars(max))
            return [quota, h('p', { key: `${variant.label ?? index}:dollar`, className: 'ccg-quota ccg-muted' },
              t.dollarNote(range, capturedAt))]
          }),
          docURL === ''
            ? null
            : h('div', { className: 'ccg-tierFoot' },
              h('a', { className: 'ccg-link', href: docURL, target: '_blank', rel: 'noreferrer' }, t.tierDoc)))
      }

      /**
       * Whether the host half predates the tier descriptions.
       *
       * The client half is re-read from disk on every page load; the host half
       * only when the process starts. Between an update and the next restart the
       * card is therefore newer than the process serving it, and the tiers it
       * renders come from the `plans` fallback: names and buttons, no model
       * counts, no quota, no documentation links. That state is *not* "wait for
       * the first sync" — no sync can add a field the running code does not
       * know — so it says what it actually is.
       *
       * It is checked only when the build *is* known: a host that cannot say
       * which build it is has told us everything it can, and the notice below
       * already covers that case. Printing both would be two sentences for one
       * problem.
       */
      const hostTiers = Array.isArray(status?.tiers) && status.tiers.length > 0
      const hostTooOld = hostStale === false && status !== undefined && status !== null && !hostTiers
        && Array.isArray(status.plans) && status.plans.length > 0

      /**
       * The selected tier, and only that one.
       *
       * This is the section the reader actually came for: what the tier they
       * just chose grants — its models, its price, its rolling caps, and the
       * page those figures come from. It follows the *staged* tier rather than
       * the saved one, so picking Pro in the control above shows Pro's figures
       * immediately; the "current tier" tag stays keyed to what the host has
       * actually written, which is why it can be absent for a moment.
       *
       * The other three tiers are what the picker is for. A card each meant the
       * page printed four blocks of near-identical prose, three of which the
       * reader had already decided against — and the one they chose was buried
       * among them.
       *
       * A host that lists no tiers (an older process, or a failed `describe`)
       * still has a tier selected, so the block falls back to the plan it was
       * given: the card then states the tier's name and the provider it writes
       * and leaves the figures to the notice that explains why they are absent.
       */
      const selectedTierCard = () => {
        const tier = tierList(status).find((entry) => entry.plan === fields.plan)
        return h('div', { className: 'ccg-tiers' }, tierCard(tier ?? { plan: fields.plan }))
      }

      return h('div', { className: 'ccg-root' },
        /**
         * The card's own header, but only where nothing above it already says
         * the same thing.
         *
         * The Plugins panel draws `item.label` as a 20px page title and this
         * card's *summary* view as the 14px line under it, then renders the page
         * view below — so the header below those two printed
         * "Command Code 订阅接入" a second time, in a third size, with the intro
         * sentence duplicated as prose. The `settings.plugins.tab` seat has no
         * such title above it, which is why that one seat still asks for the
         * full header; the panel seats keep only the two facts nothing else
         * states — which subscription the account is on, and which build.
         */
        chrome
          ? h('header', { className: 'ccg-head' },
            h('span', { className: 'ccg-headIcon' }, h(CommandCodeMark, { size: 18 })),
            h('div', { className: 'ccg-headText' },
              h('h3', { className: 'ccg-headTitle' }, t.title),
              h('p', { className: 'ccg-headIntro' }, t.intro)),
            h('div', { className: 'ccg-headEnd ccg-headInline' },
              subscriptionTag === null ? null : h(Tag, { tone: 'neutral' }, subscriptionTag),
              h('span', { className: 'ccg-muted' }, `v${version ?? '?'}`)))
          : h('div', { className: 'ccg-headEnd' },
            subscriptionTag === null ? null : h(Tag, { tone: 'neutral' }, subscriptionTag),
            h('span', { className: 'ccg-muted' }, `v${version ?? '?'}`)),

        // The one line worth reading: what the tier produced, and whether its
        // key is there. Everything else about the generated providers is
        // detail, and detail lives behind the disclosure below.
        h('div', { className: 'ccg-row' },
          modelsFound > 0
            ? h(Tag, { tone: 'success', className: 'ccg-tagIcon' }, [
              IconCheck === undefined ? null : h(IconCheck, { key: 'icon', size: 14 }),
              t.modelsReady(modelsFound),
            ])
            : h(Tag, { tone: 'outline' }, t.summaryPending),
          status === undefined || status === null
            ? null
            : status.hasKey === true
              ? h(Tag, { tone: 'success' }, status.keySource === 'environment' ? t.keyReadyEnv : t.keyReady)
              : h(Tag, { tone: 'danger' }, t.keyMissing),
          status?.writable === false ? h(Tag, { tone: 'danger' }, t.settingsUnavailable) : null),

        // The account and the config disagreeing is not an error, so it is a
        // notice rather than a problem: nothing is broken, the reader is just
        // pointed at the wrong tier. It carries the switch itself, because the
        // next thing they will want is to be on the tier they pay for.
        subscribedPlan === null
          ? null
          : h('div', { className: 'ccg-notice' },
            h('p', { className: 'ccg-noticeText' },
              t.subscriptionNotice(planTitle(subscribedPlan), planTitle(fields.plan))),
            subscribedTier === undefined
              ? null
              : h('span', { className: 'ccg-noticeAction' },
                h(Button, {
                  size: 'sm',
                  variant: 'outline',
                  disabled: locked || actionBusy,
                  onClick: () => actions.edit('plan', subscribedPlan),
                }, t.tierSwitchSubscribed))),

        // The explanation for a missing key stays in the open: it is the one
        // detail a reader needs while something is actually wrong, and the
        // disclosure further down is exactly where they would not look.
        status !== undefined && status !== null && status.hasKey !== true
          ? h('p', { className: 'ccg-hint' }, t.keyMissingHint(status.apiKeyEnv ?? DEFAULT_API_KEY_ENV))
          : null,

        // A host that cannot describe its tiers is the same class of state, one
        // version later: the card renders, the tiers it lists are real, and the
        // figures that belong beside them can only appear after a restart. This
        // is the notice that turns "why is every tier blank" into a restart.
        hostTooOld
          ? problem(t.hostOld(`v${version}`))
          : null,

        // A card newer than the process serving it is a real and confusing
        // state: the client half is re-read from disk on every page load, the
        // host half only at boot. Say so instead of letting the reader conclude
        // that a fix did nothing.
        hostStale ? problem(t.hostStale) : null,
        // A refused read is a state the reader has to be told about: without
        // this the card said "no provider created yet" and drew `v?`, which is
        // the *absence* of a provider, not the absence of an answer.
        state.statusError === undefined || state.statusError === null
          ? null
          : problem(`${t.error}: ${state.statusError}`),
        state.error === undefined || state.error === null ? null : problem(`${t.error}: ${state.error}`),
        state.sync.error === undefined || state.sync.error === null ? null : problem(`${t.error}: ${state.sync.error}`),
        state.prune.error === undefined || state.prune.error === null ? null : problem(`${t.error}: ${state.prune.error}`),

        // ── tier and the two actions that act on it ────────────────────────
        surface('overview', h('section', { className: 'ccg-card' },
          h('div', { className: 'ccg-cardHead' },
            h('h4', { className: 'ccg-cardTitle' }, t.plan),
            state.overrides.plan === true ? h(Tag, { tone: 'neutral' }, t.overridden) : null,
            h('span', { className: 'ccg-spacer' }),
            h('span', { className: state.phase === 'saved' ? 'ccg-ok' : 'ccg-srOnly', role: 'status', 'aria-live': 'polite' },
              state.phase === 'saved' ? t.saved : ''),
            h(Button, {
              variant: 'outline',
              size: 'sm',
              disabled: running || saving || managementBusy,
              'aria-busy': managementBusy ? 'true' : undefined,
              onClick: () => actions.reload(),
            }, t.refresh),
            h(Button, {
              variant: 'primary',
              size: 'sm',
              disabled: actionBusy || !writable,
              'aria-busy': running || managementBusy ? 'true' : undefined,
              icon: IconRefresh === undefined ? null : h(IconRefresh, null),
              onClick: () => props.management ? props.management.actions.preview() : actions.sync(),
            }, managementBusy ? t.working : running ? t.syncing : t.sync)),
          h('div', { className: 'ccg-cardBody' },
            planPicker(),
            h('p', { className: 'ccg-hint' }, t.planHint),
            // The chosen tier's own figures sit directly under the control that
            // chose them, which is the one place the reader looks after moving
            // the selection.
            status === undefined || status === null ? null : selectedTierCard(),
            syncSummary(),
          ),
        )),

        surface('account', h(UsagePanel, { t, usage: state.usage, onRefresh: () => actions.refreshUsage() })),

        // ── the switches ───────────────────────────────────────────────────
        surface('settings', h('section', { className: 'ccg-card' },
          h('div', { className: 'ccg-cardHead' }, h('h4', { className: 'ccg-cardTitle' }, t.options)),
          h('div', { className: 'ccg-cardBody' },
            toggle('webSearch'),
            toggle('autoSync'),
            fields.autoSync === true
              ? h(Row, {
                id: fieldId('autoSyncIntervalMs'),
                label: t.autoSyncInterval,
                t,
                overridden: state.overrides.autoSyncIntervalMs === true,
                disabled: locked,
                onReset: () => actions.reset('autoSyncIntervalMs'),
              }, h('select', {
                id: fieldId('autoSyncIntervalMs'),
                className: 'ccg-select',
                value: String(fields.autoSyncIntervalMs),
                disabled: locked,
                onChange: (event) => actions.edit('autoSyncIntervalMs', Number(event.target.value)),
              }, intervalChoices(fields.autoSyncIntervalMs)))
              : null,
            h('details', { className: 'ccg-fold' }, h('summary', null, t.lang === 'en' ? 'More options' : '更多选项'),
              h('div', { className: 'ccg-cardBody' }, toggle('pruneOtherPlans'), toggle('includeReasoningEfforts'), toggle('enableUsageTool')))))),

        // ── the generated providers, folded away ───────────────────────────
        // Their names are only interesting when something is wrong with them;
        // the line under the header already answers "did it work", and the tier
        // the reader chose already stated its own figures beside the control
        // that chose it. What is left here is whatever another tier left behind
        // and the one merged provider card.
        surface('settings', h(Disclosure, { title: t.targets, open: providersOpen, onToggle: () => setProvidersOpen(!providersOpen) },
          h('div', { className: 'ccg-card' },
            h('div', { className: 'ccg-cardBody' },
              status === undefined || status === null
                ? h('p', { className: 'ccg-hint' }, state.statusError ?? t.summaryPending)
                : staleBlock(),
              status === undefined || status === null ? null : providerCard())))),

        surface('settings', h(Disclosure, { title: t.advanced, open: advanced, onToggle: () => setAdvanced(!advanced) },
          h('div', { className: 'ccg-card' },
            h('div', { className: 'ccg-cardBody' },
              // Each field carries its own hint now. The extra-ids sentence used
              // to sit here, under all six fields, where it read as a footnote to
              // the section rather than as the explanation of the one text box it
              // describes.
              h('div', { className: 'ccg-fields' }, TEXT_FIELDS.map(textRow)),
              h('p', { className: 'ccg-muted' }, `dsh-commandcode-goat v${version ?? '?'}`))))),

        state.dirty === true
          ? h('div', { className: 'ccg-foot' },
            h(Button, { variant: 'primary', size: 'sm', disabled: saving || !writable, 'aria-busy': saving ? 'true' : undefined, onClick: () => actions.save() },
              saving ? t.saving : t.save),
            // Discarding while a save is in flight would be undone by the write
            // already on its way: the repaint lands first, the host's answer
            // second, and the card ends up showing the value it just dropped.
            h(Button, { variant: 'outline', size: 'sm', disabled: saving, onClick: () => actions.discard() }, t.discard))
          : null)
    }

    /** The one-liner the Plugins page shows under the card title. */
    function CommandCodeSummary(props) {
      const t = props.t
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const management = React.useSyncExternalStore(props.management.store.subscribe, props.management.store.getSnapshot)
      React.useEffect(() => {
        if (typeof props.actions.refreshStatus === 'function') void props.actions.refreshStatus()
        if (typeof props.management.actions.refresh === 'function') void props.management.actions.refresh()
      }, [props.actions, props.management])
      const unread = (management.data?.notifications ?? []).filter((event) => !event.read).length
      const badge = unread ? h(Tag, { tone: 'neutral', 'aria-label': t.unreadNotifications(unread) }, unread) : null
      const status = state.status
      const planValue = status?.plan ?? state.fields.plan
      const plan = PLANS.find((entry) => entry.value === planValue)?.title ?? planValue
      const created = status === undefined || status === null
        ? []
        : Object.values(status.targets ?? {}).filter((target) => target !== null && typeof target === 'object' && target.created === true)
      if (created.length === 0) return h('span', { className: 'ccg-summary', 'data-ccg-summary': true }, t.summaryPending, badge)
      // Same guard as the header's count: `undefined + n` is NaN, and "NaN
      // models" in the Plugins list is worse than a slightly low number.
      const models = created.reduce((total, target) => total + (Number.isFinite(target.models) ? target.models : 0), 0)
      return h('span', { className: 'ccg-summary', 'data-ccg-summary': true }, t.summaryReady(plan, models), badge)
    }

