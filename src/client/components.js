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
      return h('div', { className: 'ccg-field' },
        h('div', { className: 'ccg-fieldHead' },
          // A real `<label for>` where the caller gave the control an id, as the
          // shell's own settings fields do: a sibling span leaves the input with
          // no accessible name at all, and "edit text, blank" is what a screen
          // reader then announces for every field in this section.
          props.id === undefined || props.group === true
            ? h('span', { className: 'ccg-fieldLabel' }, props.label)
            : h('label', { className: 'ccg-fieldLabel', htmlFor: props.id }, props.label),
          overridden ? h(Tag, { tone: 'neutral' }, props.t.overridden) : null,
          overridden
            ? h('button', { type: 'button', className: 'ccg-fieldReset', disabled: props.disabled === true, onClick: props.onReset }, props.t.reset)
            : null),
        h('div', { className: 'ccg-fieldControl' }, props.children))
    }

    /**
     * The plugin's own relay mark: a command prompt driving three ascending
     * quota rails. The chevron says "terminal / command", while the stepped
     * rails stand for the subscription tiers, model routing and measured
     * usage this plugin brings into DSH. It is drawn here, not borrowed from
     * the vendor, and inherits `currentColor` so the same silhouette works in
     * headers, empty states, the sidebar board and the composer dock. The
     * full-colour midnight tile lives in assets/logo-native.svg / .png.
     */
    function CommandCodeMark(props) {
      const size = props?.size ?? 18
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2.25,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', { d: 'M5.16 8.25 8.34 12l-3.18 3.75' }),
      h('rect', { x: 10.97, y: 7.31, width: 8.81, height: 2.25, rx: 1.125, fill: 'currentColor', stroke: 'none' }),
      h('rect', { x: 10.97, y: 10.875, width: 6.84, height: 2.25, rx: 1.125, fill: 'currentColor', stroke: 'none' }),
      h('rect', { x: 10.97, y: 14.44, width: 4.97, height: 2.25, rx: 1.125, fill: 'currentColor', stroke: 'none' }))
    }

    /**
     * Convert the official `HH–HH UTC, weekdays` windows into the viewer's
     * current local clock. The official catalog publishes UTC, but showing UTC
     * to a user in Asia/Shanghai hides the actual working hours. Unrecognised
     * or date-crossing forms stay verbatim rather than being guessed.
     */
    function localPeakSchedule(windows, language = 'zh') {
      const text = String(windows ?? '').trim()
      const match = /^(.+?)\s+UTC,\s*(.+)$/i.exec(text)
      if (!match) return text
      const intervals = []
      for (const piece of match[1].split('&')) {
        const range = /^(\d{1,2})\s*[–—:-]\s*(\d{1,2})$/.exec(piece.trim())
        if (!range) return text
        intervals.push([Number(range[1]), Number(range[2])])
      }
      const dayIndex = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }
      const days = new Set()
      for (const part of match[2].split(',').map((item) => item.trim()).filter(Boolean)) {
        const range = /^([A-Za-z]{3})(?:\s*[–-]\s*([A-Za-z]{3}))?$/.exec(part)
        if (!range) return text
        const start = dayIndex[range[1].toLowerCase()]
        const end = range[2] ? dayIndex[range[2].toLowerCase()] : start
        if (start === undefined || end === undefined) return text
        for (let day = start; ; day = (day + 1) % 7) {
          days.add(day)
          if (day === end) break
        }
      }
      if (days.size === 0) return text
      const offset = -new Date().getTimezoneOffset()
      const shifts = new Set()
      const localIntervals = []
      for (const [start, end] of intervals) {
        const startMinute = start * 60 + offset
        const endMinute = end * 60 + offset
        const shift = Math.floor(startMinute / 1440)
        if (endMinute <= shift * 1440 || endMinute > (shift + 1) * 1440) return text
        const localStart = startMinute - shift * 1440
        const localEnd = endMinute - shift * 1440
        if (localStart < 0 || localStart >= 1440 || localEnd <= localStart || localEnd > 1440) return text
        shifts.add(shift)
        localIntervals.push([localStart, localEnd])
      }
      if (shifts.size !== 1) return text
      const shift = [...shifts][0]
      const localDays = new Set([...days].map((day) => ((day + shift) % 7 + 7) % 7))
      const ordered = [1, 2, 3, 4, 5, 6, 0]
      const names = language === 'en'
        ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
        : ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
      const runs = []
      for (const day of ordered) {
        if (!localDays.has(day)) continue
        const last = runs.at(-1)
        if (last && ordered.indexOf(last.end) + 1 === ordered.indexOf(day)) last.end = day
        else runs.push({ start: day, end: day })
      }
      const label = (day) => names[ordered.indexOf(day)]
      const dayText = runs.map((run) => run.start === run.end
        ? label(run.start) : `${label(run.start)}${language === 'en' ? '–' : '至'}${label(run.end)}`).join(language === 'en' ? ', ' : '、')
      const minutes = (value) => {
        const hour = Math.floor(value / 60)
        const minute = value % 60
        return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
      }
      const timeText = localIntervals.map(([start, end]) => `${minutes(start)}–${minutes(end)}`).join(' & ')
      let zone
      try {
        zone = new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', { timeZoneName: 'short' })
          .formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value
      } catch { /* the offset-formatted times still beat UTC for display */ }
      const zoneLabel = language === 'en'
        ? `local time${zone ? ` (${zone})` : ''}` : `本地时间${zone ? `（${zone}）` : ''}`
      return language === 'en' ? `${timeText} ${dayText}, ${zoneLabel}` : `${timeText} ${dayText}，${zoneLabel}`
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
      const percentLabel = known
        ? (props.percentUsed ? props.t.usagePercentUsed(formatPercent(percent)) : formatPercent(percent))
        : undefined
      // The bar's spoken value names the same facts as the row, including the
      // exceeded state that is already printed as a text tag beside it.
      const valueText = known
        ? [percentLabel, props.detail, props.exceeded === true ? props.t.usageExceeded : undefined]
          .filter((part) => typeof part === 'string' && part !== '').join(' · ')
        : undefined
      return h('div', { className: 'ccg-meter' },
        h('div', { className: 'ccg-meterHead' },
          h('span', { className: 'ccg-meterLabel' }, props.label),
          known
            ? h('span', { className: 'ccg-percent' }, percentLabel)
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
          'aria-valuetext': valueText,
        },
          h('div', {
            className: `ccg-barFill${percent >= 100 ? ' ccg-barFull' : ''}`,
            style: { width: percent <= 0 ? '0%' : `max(${percent}%, 4px)` },
            'aria-hidden': 'true',
          })) : null)
    }

    /** Neutral skeleton lines, revealed only after the loading delay elapses. */
    function LoadingSkeleton(props) {
      const widths = props.widths ?? ['38%', '100%', '72%', '100%', '64%']
      const count = Number.isFinite(props.lines) ? Math.max(1, Math.min(props.lines, widths.length)) : widths.length
      return h('div', { className: `ccg-skeleton${props.className ? ` ${props.className}` : ''}`, 'aria-hidden': 'true' },
        ...Array.from({ length: count }, (_, index) => h('span', {
          key: index,
          className: 'ccg-skeletonLine',
          style: { width: widths[index] },
        })))
    }

    /** Honest value explanation for an absent quota report; never invents figures. */
    const quotaEmptyHint = (t) => t.lang === 'en'
      ? 'Quota windows appear here after a successful usage read. Refresh to try again; if it still fails, check the API key.'
      : '首次成功读取用量后，这里会显示各额度窗口。可以刷新重试；仍失败时请检查 API 密钥。'

    /** Standard empty state for quota surfaces: line icon → // title → why → next step. */
    function QuotaEmptyState(props) {
      const t = props.t
      return h('div', { className: `ccg-emptyState${props.className ? ` ${props.className}` : ''}`, role: 'status' },
        h('span', { className: 'ccg-emptyIcon', 'aria-hidden': 'true' }, h(CommandCodeMark, { size: 18 })),
        h('div', { className: 'ccg-emptyHeading' },
          h('span', { className: 'ccg-emptySlash', 'aria-hidden': 'true' }, '//'),
          h('p', { className: 'ccg-emptyTitle' }, t.usageEmpty)),
        h('p', { className: 'ccg-emptyBody' }, props.hint ?? quotaEmptyHint(t)),
        typeof props.onRetry === 'function'
          ? h('div', { className: 'ccg-actionList', 'data-ccg-empty-actions': true },
            h('button', { type: 'button', className: 'ccg-actionCard', onClick: props.onRetry },
              h('span', { className: 'ccg-actionIndex', 'aria-hidden': 'true' }, '[01]'),
              h('span', { className: 'ccg-actionTitle' }, t.usageRefresh),
              h('span', { className: 'ccg-actionHint' },
                t.lang === 'en' ? 'Read the account quota and rolling windows again.' : '重新读取账户额度和各周期窗口。')))
          : null)
    }

    /** The account panel: identity, plan, windows, credits and period totals. */
    function UsagePanel(props) {
      const t = props.t
      const usage = props.usage
      // Inside the top-level workspace the page title is an h2, so card
      // titles sit one level below it (h3). Embedded seats that still carry
      // the plugin header (h3) keep the card titles at h4.
      const cardHeading = props.workspace === true ? 'h3' : 'h4'
      const report = usage.report !== null && typeof usage.report === 'object' ? usage.report : undefined
      const busy = usage.phase === 'loading'
      const delayed = useDelayedBusy(busy && report === undefined, 400)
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
      return h('section', {
        className: 'ccg-card', 'data-ccg-usage': true,
        'aria-busy': busy ? 'true' : undefined,
      },
        h('div', { className: 'ccg-cardHead ccg-cardHeadStack' },
          h('div', { className: 'ccg-cardHeadMain' },
            h(cardHeading, { className: 'ccg-cardTitle' }, t.usage),
            h('span', { className: 'ccg-spacer' }),
            h(Button, {
              variant: 'outline',
              size: 'sm',
              icon: IconRefresh === undefined ? null : h(IconRefresh, null),
              disabled: busy,
              'aria-busy': busy ? 'true' : undefined,
              onClick: props.onRefresh,
            }, busy ? t.usageLoading : t.usageRefresh)),
          fetchedKnown || fetchedStale
            ? h('div', { className: 'ccg-cardMetaRow' },
              fetchedKnown ? h('span', { className: 'ccg-muted' }, t.usageUpdatedAt(fetchedLabel)) : null,
              fetchedStale ? h(Tag, { tone: 'warning' }, t.usageStale) : null)
            : null),
        // `role="alert"` so a failure that arrives while the reader is looking
        // somewhere else is announced rather than only painted.
        usage.error === undefined || usage.error === null
          ? null
          : h('p', { className: 'ccg-error', role: 'alert' }, `${t.usageFailed}: ${usage.error}`),
        report === undefined
          ? (busy
            ? (delayed ? h(LoadingSkeleton, { lines: 4 }) : null)
            : h(QuotaEmptyState, {
              t,
              onRetry: typeof props.onRefresh === 'function' ? props.onRefresh : undefined,
            }))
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
              // A missing usage field is unknown, not zero. A stated total is
              // the report's own answer; without one, only the sum of *both*
              // measured halves is a total. A lone known half is a component:
              // printing it under "this period's tokens" understates usage.
              (() => {
                if (usageTotals === undefined) return null
                const totalKnown = Number.isFinite(usageTotals.totalTokens)
                const inKnown = Number.isFinite(usageTotals.totalTokensIn)
                const outKnown = Number.isFinite(usageTotals.totalTokensOut)
                if (!totalKnown && !inKnown && !outKnown) return null
                const detail = inKnown && outKnown ? t.usageTokenSplit(formatCount(usageTotals.totalTokensIn), formatCount(usageTotals.totalTokensOut)) : undefined
                if (totalKnown) return metric(t.usageTokens, formatCount(usageTotals.totalTokens), detail)
                if (inKnown && outKnown) return metric(t.usageTokens, formatCount(usageTotals.totalTokensIn + usageTotals.totalTokensOut), detail)
                const part = inKnown
                  ? t.usageTokenInput(formatCount(usageTotals.totalTokensIn))
                  : t.usageTokenOutput(formatCount(usageTotals.totalTokensOut))
                return metric(t.usageTokensPartial, part)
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
    /**
     * Single-account browser sign-in. The host owns the loopback listener and
     * credential storage; this view only asks for an attempt, exposes its
     * official authorization URL, polls sanitized status and offers cancel.
     */
    function BrowserAuthControl(props) {
      const t = props.t
      const [auth, setAuth] = React.useState({ phase: 'idle', attemptId: null, url: null, expiresAt: null, errorCode: null, account: null })
      const alive = React.useRef(true)
      const attemptRef = React.useRef(null)
      const startingRef = React.useRef(false)
      const onAuthorized = React.useRef(props.onAuthorized)
      onAuthorized.current = props.onAuthorized
      const adopt = (status) => {
        if (!alive.current || status === null || typeof status !== 'object') return
        const id = typeof status.attemptId === 'string' && status.attemptId !== '' ? status.attemptId : null
        if (status.status === 'waiting' && id !== null) {
          attemptRef.current = id
          setAuth((previous) => {
            // Polling `status` returns identity/state but not the authorization
            // URL again. Keep the URL already delivered by `start`/`current`;
            // clearing it here made the browser button disappear on the next
            // 800 ms poll.
            const incomingUrl = typeof status.authorizeUrl === 'string' && status.authorizeUrl !== '' ? status.authorizeUrl : null
            const sameAttempt = previous.attemptId === id
            const url = incomingUrl ?? (sameAttempt ? previous.url : null)
            if (previous.phase === 'waiting' && sameAttempt && previous.url === url && previous.expiresAt === (status.expiresAt ?? previous.expiresAt)) return previous
            return { phase: 'waiting', attemptId: id, url,
              expiresAt: status.expiresAt ?? previous.expiresAt ?? null, errorCode: null, account: null }
          })
          return
        }
        if (status.status === 'completing' && id !== null) {
          attemptRef.current = id
          setAuth((previous) => previous.phase === 'completing' && previous.attemptId === id ? previous
            : { ...previous, phase: 'completing', attemptId: id, expiresAt: status.expiresAt ?? previous.expiresAt, errorCode: null })
          return
        }
        if (status.status === 'succeeded') {
          attemptRef.current = null
          setAuth((previous) => ({ ...previous, phase: 'succeeded',
            account: status.key?.verifiedAccount ?? status.key?.keyVerifiedAccount ?? status.accountName ?? null }))
          void Promise.resolve(onAuthorized.current?.()).catch(() => {})
          return
        }
        if (['failed', 'expired', 'denied', 'cancelled'].includes(status.status)) {
          attemptRef.current = null
          setAuth((previous) => ({ ...previous, phase: 'failed', errorCode: status?.code ?? status.status ?? 'auth-completion-failed' }))
        }
      }
      React.useEffect(() => {
        alive.current = true
        let cancelled = false
        // The host owns the listener. Leaving this settings view only pauses
        // this view: unmounting must not cancel a sign-in already in progress.
        // On return, adopt the same attempt (including its existing URL).
        void (async () => {
          try {
            const status = await callBridge('/manage', { action: 'browser-auth', op: 'current' })
            if (!cancelled && !startingRef.current) adopt(status)
          } catch { /* an older host without current simply starts idle */ }
        })()
        return () => { cancelled = true; alive.current = false }
      }, [])
      React.useEffect(() => {
        if (!['waiting', 'completing'].includes(auth.phase) || !auth.attemptId) return undefined
        let stopped = false
        let busy = false
        const tick = async () => {
          if (busy || stopped) return
          busy = true
          try {
            const status = await callBridge('/manage', { action: 'browser-auth', op: 'status', attemptId: auth.attemptId })
            if (stopped || !alive.current) return
            if (status?.status === 'waiting') { adopt(status); return }
            if (status?.status === 'completing') { adopt(status); return }
            stopped = true
            adopt(status)
          } catch {
            if (!stopped && alive.current) {
              stopped = true
              attemptRef.current = null
              setAuth((previous) => ({ ...previous, phase: 'failed', errorCode: 'status-unreachable' }))
            }
          } finally { busy = false }
        }
        const timer = setInterval(() => { void tick() }, 800)
        void tick()
        return () => { stopped = true; clearInterval(timer) }
      }, [auth.phase, auth.attemptId])
      const begin = async () => {
        if (props.disabled === true || startingRef.current || auth.phase === 'starting' || auth.phase === 'waiting' || auth.phase === 'completing') return
        startingRef.current = true
        setAuth({ phase: 'starting', attemptId: null, url: null, expiresAt: null, errorCode: null, account: null })
        try {
          const started = await callBridge('/manage', { action: 'browser-auth', op: 'start' })
          // If this view unmounted while start was in flight the host keeps
          // the attempt; a later mount resumes it through `current`.
          if (!alive.current) return
          attemptRef.current = started?.attemptId ?? null
          const url = typeof started?.authorizeUrl === 'string' && started.authorizeUrl !== '' ? started.authorizeUrl : null
          setAuth({ phase: 'waiting', attemptId: started?.attemptId ?? null, url, expiresAt: started?.expiresAt ?? null, errorCode: null, account: null })
          // Best-effort auto-open replaces the user's click gesture across the
          // async bridge wait. Some browsers may still block it; the button
          // below stays visible as the manual fallback in either case.
          if (url !== null) {
            try {
              const link = document.createElement('a')
              link.href = url
              link.target = '_blank'
              link.rel = 'noopener noreferrer'
              link.style.display = 'none'
              document.body?.appendChild?.(link)
              link.click()
              link.remove()
            } catch { /* manual link remains available */ }
          }
        } catch (error) {
          if (alive.current) setAuth({ phase: 'failed', attemptId: null, url: null, expiresAt: null, errorCode: typeof error?.code === 'string' ? error.code : 'auth-completion-failed', account: null })
        } finally {
          startingRef.current = false
        }
      }
      const cancel = async () => {
        const attemptId = auth.attemptId ?? attemptRef.current
        attemptRef.current = null
        setAuth((previous) => ({ ...previous, phase: 'idle', attemptId: null, url: null, errorCode: null }))
        if (attemptId) await callBridge('/manage', { action: 'browser-auth', op: 'cancel', attemptId }).catch(() => {})
      }
      const active = auth.phase === 'starting' || auth.phase === 'waiting' || auth.phase === 'completing'
      return h('div', { className: 'ccg-browserAuth', 'data-ccg-browser-auth': auth.phase },
        h('div', { className: 'ccg-row' },
          h('strong', null, t.browserLogin),
          h('span', { className: 'ccg-spacer' }),
          auth.phase === 'waiting' || auth.phase === 'completing'
            ? h(Button, { variant: 'outline', size: 'sm', disabled: auth.phase === 'completing', onClick: () => { void cancel() } }, t.browserLoginCancel)
            : h(Button, { variant: 'outline', size: 'sm', disabled: props.disabled === true || auth.phase === 'starting', 'aria-busy': auth.phase === 'starting' ? 'true' : undefined, onClick: () => { void begin() } },
              auth.phase === 'starting' ? t.browserLoginStarting : t.browserLoginStart)),
        auth.phase === 'waiting'
          ? h('div', { className: 'ccg-row' },
            auth.url === null ? null : h('a', { className: 'ccg-authLink', href: auth.url, target: '_blank', rel: 'noopener noreferrer', 'data-ccg-browser-open': true }, t.browserLoginOpen),
            h('span', { className: 'ccg-muted', role: 'status', 'aria-live': 'polite' }, t.browserLoginWaiting))
          : null,
        auth.phase === 'completing' ? h('p', { className: 'ccg-ok', role: 'status', 'aria-live': 'polite' }, t.browserLoginCompleting) : null,
        auth.phase === 'succeeded' ? h('p', { className: 'ccg-ok', role: 'status', 'aria-live': 'polite' }, t.browserLoginSuccess(auth.account)) : null,
        auth.phase === 'failed' ? h('p', { className: 'ccg-error', role: 'alert' }, t.browserAuthFailure(auth.errorCode)) : null)
    }

    /**
     * Account connection right inside the quick-start walkthrough. It uses the
     * same write-only credential action and browser authorization control as
     * Settings, so a new user does not have to leave the tutorial to get a key.
     * The saved value never enters this component's state or rendered text.
     */
    function OnboardingAccountConnect(props) {
      const t = props.t
      const actions = props.actions ?? {}
      const status = props.status
      const knownStatus = status !== undefined && status !== null
      const keyState = props.keyState ?? { phase: 'idle', error: null, notice: null }
      const [draft, setDraft] = React.useState('')
      const [reveal, setReveal] = React.useState(false)
      const [editing, setEditing] = React.useState(false)
      const alive = React.useRef(true)
      React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      const value = draft.trim()
      const busy = keyState.phase === 'saving' || keyState.phase === 'clearing' || keyState.phase === 'verifying' || props.saving === true
      const writable = knownStatus && status.keyWritable === true
      const hasKey = knownStatus && status.hasKey === true
      const envKey = hasKey && status.keySource === 'environment'
      const showInput = writable && (!hasKey || editing)
      const envName = knownStatus && typeof status.apiKeyEnv === 'string' && status.apiKeyEnv !== ''
        ? status.apiKeyEnv : 'COMMANDCODE_API_KEY'
      const submit = async () => {
        if (busy || value === '' || !writable || typeof actions.saveKey !== 'function') return false
        const saved = await actions.saveKey(draft)
        if (saved === true && alive.current) {
          setDraft('')
          setReveal(false)
          setEditing(false)
          if (typeof actions.refreshUsage === 'function') void actions.refreshUsage({ ifFresh: true })
        }
        return saved === true
      }
      const resetFeedback = () => {
        if (typeof actions.clearKeyFeedback === 'function') actions.clearKeyFeedback()
      }
      const error = keyState.error
      const notice = keyState.notice
      const compact = props.compact === true
      return h('div', { className: 'ccg-onboardingConnect', 'data-ccg-onboarding-connect': true },
        h('div', { className: 'ccg-row ccg-onboardingConnectHead' },
          h('strong', null, t.apiKey),
          h('span', { className: 'ccg-spacer' }),
          knownStatus
            ? hasKey
              ? h(Tag, { tone: 'success' }, envKey ? t.keyReadyEnv : t.keyReady)
              : h(Tag, { tone: 'danger' }, t.keyMissing)
            : null),
        knownStatus
          ? h(React.Fragment, null,
            !compact && hasKey && status.keySource !== 'environment' && typeof status.keyMasked === 'string' && status.keyMasked !== ''
              ? h('div', { className: 'ccg-row ccg-apiKeyRow' },
                h('span', { className: 'ccg-muted' }, t.apiKeyStoredPreview),
                h('code', { className: 'ccg-mono ccg-apiKeyMask' }, status.keyMasked))
              : null,
            !writable && !hasKey ? h('p', { className: 'ccg-hint' }, t.apiKeyUnavailable) : null,
            !compact && hasKey && !editing
              ? h('div', { className: 'ccg-row' },
                writable
                  ? h(Button, {
                    variant: 'outline', size: 'sm', disabled: busy,
                    onClick: () => { resetFeedback(); setEditing(true) },
                  }, t.apiKeyChange)
                  : null,
                typeof actions.verifyKey === 'function'
                  ? h(Button, {
                    variant: 'outline', size: 'sm', disabled: busy,
                    'aria-busy': keyState.phase === 'verifying' ? 'true' : undefined,
                    onClick: () => { void actions.verifyKey() },
                  }, keyState.phase === 'verifying' ? t.apiKeyVerifying : t.apiKeyVerify)
                  : null)
              : null,
            showInput
              ? h(React.Fragment, null,
                h('div', { className: 'ccg-row' },
                  h(Input, {
                    name: 'commandcode-onboarding-api-key',
                    type: reveal ? 'text' : 'password',
                    value: draft,
                    placeholder: !hasKey
                      ? t.apiKeyPlaceholder
                      : envKey ? t.apiKeyPlaceholderEnv : t.apiKeyPlaceholderSaved,
                    autoComplete: 'new-password',
                    autoCapitalize: 'off',
                    autoCorrect: 'off',
                    spellCheck: false,
                    'aria-label': t.apiKey,
                    'aria-invalid': error === null || error === undefined ? undefined : 'true',
                    disabled: busy,
                    onChange: (event) => {
                      const next = event.target.value
                      setDraft(next)
                      if (next === '') setReveal(false)
                      resetFeedback()
                    },
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter' || event.nativeEvent?.isComposing === true) return
                      event.preventDefault()
                      event.stopPropagation()
                      void submit()
                    },
                  }),
                  draft === ''
                    ? null
                    : h(Button, {
                      variant: 'ghost', size: 'sm',
                      'aria-label': reveal ? t.apiKeyHide : t.apiKeyShow,
                      'aria-pressed': reveal ? 'true' : 'false',
                      disabled: busy,
                      onClick: () => setReveal(!reveal),
                    }, reveal ? t.apiKeyHide : t.apiKeyShow)),
                h('div', { className: 'ccg-row' },
                  h(Button, {
                    variant: 'primary', size: 'sm',
                    disabled: busy || value === '',
                    'aria-busy': keyState.phase === 'saving' ? 'true' : undefined,
                    onClick: () => { void submit() },
                  }, keyState.phase === 'saving' ? t.apiKeySaving : t.apiKeySave),
                  hasKey
                    ? h(Button, {
                      variant: 'ghost', size: 'sm', disabled: busy,
                      onClick: () => {
                        setDraft('')
                        setReveal(false)
                        setEditing(false)
                        resetFeedback()
                      },
                    }, t.apiKeyCancel)
                    : null))
              : null,
            error === null || error === undefined
              ? null
              : h('p', { className: 'ccg-error', role: 'alert' }, error),
            notice === null || notice === undefined
              ? null
              : h('p', { className: 'ccg-ok', role: 'status', 'aria-live': 'polite' }, notice))
          : h('p', { className: 'ccg-hint' }, props.statusError ?? t.apiKeyLoading),
        writable && (!compact || !hasKey)
          ? h(BrowserAuthControl, {
            t, disabled: busy, compact,
            onAuthorized: async () => {
              if (typeof actions.refreshStatus === 'function') await actions.refreshStatus()
              if (typeof actions.refreshUsage === 'function') await actions.refreshUsage({ ifFresh: true })
            },
          })
          : null)
    }

    function CommandCodeCard(props) {
      const t = props.t
      // Heading levels follow the containing page: the workspace console is
      // titled with an h2, so its cards are h3 (and the quick-action subhead
      // is h4); embedded seats titled with an h3 keep cards at h4/h5.
      const cardHeading = props.workspace === true ? 'h3' : 'h4'
      const cardSubHeading = props.workspace === true ? 'h4' : 'h5'
      // The single workspace shows one tab at a time; older embedded seats
      // kept every pane mounted and merely hid the inactive ones. For the
      // workspace, unmounting inactive panes avoids duplicate account values
      // and stale assistive text while the shared controller retains state.
      const surface = (view, node) => props.workspace === true
        ? (props.pageView === view ? h('div', { className: 'ccg-surface' }, node) : null)
        : h('div', { className: 'ccg-surface',
          hidden: props.pageView !== undefined && props.pageView !== view }, node)
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const [advanced, setAdvanced] = React.useState(false)
      /**
       * Which protocol's panel the merged provider card shows. Null means "the
       * first tab the host described", so a describe that renames its slots
       * still opens on a real one rather than on a slot that is gone.
       */
      const [providerTab, setProviderTab] = React.useState(null)
      // The API key draft lives only in this mounted card and is cleared after
      // a successful save. The saved secret is never read back into it.
      const [keyDraft, setKeyDraft] = React.useState('')
      const [keyReveal, setKeyReveal] = React.useState(false)
      const [keyEditing, setKeyEditing] = React.useState(false)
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
        if ((props.pageView === 'account' || props.pageView === 'overview') && typeof actions.refreshUsage === 'function') void actions.refreshUsage({ ifFresh: true })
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
      const keyState = state.key ?? { phase: 'idle', error: null, notice: null }
      const keyBusy = keyState.phase === 'saving' || keyState.phase === 'clearing' || keyState.phase === 'verifying'
      const keyWritable = status?.keyWritable === true
      const keyCanClear = status?.keyCanClear === true
      const apiKeyEnv = status?.apiKeyEnv ?? DEFAULT_API_KEY_ENV
      const keyValue = keyDraft.trim()
      // The main describe and the 30-second management refresh can arrive in a
      // different order; the one with the later finishedAt describes the run.
      const hostSync = [status?.syncStatus, managementState?.data?.syncStatus]
        .filter((entry) => entry !== undefined && entry !== null && typeof entry === 'object')
        .sort((left, right) => (right.finishedAt ?? right.startedAt ?? 0) - (left.finishedAt ?? left.startedAt ?? 0))[0] ?? null
      const syncPhase = state.sync.phase === 'running' ? 'running' : (hostSync?.phase ?? (state.sync.error ? 'error' : 'idle'))

      const textRow = (spec) => h(Row, {
        key: spec.key,
        id: fieldId(spec.key),
        label: t[spec.copy ?? spec.key],
        t,
        overridden: state.overrides[spec.key] === true,
        disabled: locked,
        onReset: () => actions.reset(spec.key),
      }, h(Input, {
        id: fieldId(spec.key),
        value: fields[spec.key] ?? '',
        placeholder: spec.fallback ?? '',
        disabled: locked,
        onChange: (event) => actions.edit(spec.key, event.target.value),
      }))

      /**
       * The tier picker: one value out of three. It is a real radio group with
       * roving focus and the arrow/Home/End walk, styled with the same token
       * geometry as the shell's segmented controls without importing them.
       */
      const planPicker = () => {
        if (detectedPlan !== null) {
          return h('div', { className: 'ccg-row ccg-planAuto', 'data-ccg-plan-auto': detectedPlan },
            h(Tag, { tone: 'info' }, t.planAutoDetected(planTitle(detectedPlan))))
        }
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
       * A wide segmented bar for a small fixed set of choices. It is a real
       * radio group with roving focus and the arrow/Home/End walk, so the
       * current value is visible at a glance and can be changed in one click.
       */
      const choiceBar = (name, label, value, choices, onSelect) => {
        const activeIndex = Math.max(0, choices.findIndex((choice) => choice.value === value))
        const move = (event, index) => {
          let next
          switch (event.key) {
            case 'ArrowRight': case 'ArrowDown': next = (index + 1) % choices.length; break
            case 'ArrowLeft': case 'ArrowUp': next = (index - 1 + choices.length) % choices.length; break
            case 'Home': next = 0; break
            case 'End': next = choices.length - 1; break
            default: return
          }
          event.preventDefault()
          event.stopPropagation()
          const buttons = event.currentTarget.parentElement?.querySelectorAll?.('[role="radio"]')
          const target = buttons?.[next]
          if (target === undefined || target === null) return
          target.focus?.()
          if (choices[next].value !== value) onSelect(choices[next].value)
        }
        return h('div', {
          id: fieldId(name),
          className: 'ccg-choiceBar',
          role: 'radiogroup',
          'aria-label': label,
          'data-ccg-choice-bar': name,
        }, choices.map((choice, index) => h('button', {
          key: String(choice.value),
          type: 'button',
          role: 'radio',
          className: 'ccg-choiceBarItem',
          'aria-checked': choice.value === value,
          tabIndex: index === activeIndex ? 0 : -1,
          disabled: locked,
          onClick: () => { if (choice.value !== value) onSelect(choice.value) },
          onKeyDown: (event) => move(event, index),
        }, choice.title)))
      }

      /**
       * One switch: its dictionary entry, the sentence explaining it, and the
       * control. The field name and the copy key differ wherever they would not
       * read the same (`webSearch` is labelled by `search`), so the mapping
       * decides both the label and which hint belongs underneath.
       */
      const toggle = (key) => {
        const copy = BOOL_COPY[key] ?? key
        const hint = key === 'autoSync' && fields.plan === 'go' && typeof t.autoSyncHintGo === 'string'
          ? t.autoSyncHintGo
          : t[`${copy}Hint`]
        const hasHint = typeof hint === 'string' && hint.trim() !== ''
        return h('div', { className: 'ccg-switch', key, title: hasHint ? hint : undefined },
          h('div', { className: 'ccg-switchText' },
            h('span', { className: 'ccg-switchTitle' }, t[copy])),
          h(Switch, {
            checked: fields[key] === true,
            label: t[copy],
            title: hasHint ? hint : undefined,
            disabled: locked,
            onChange: (next) => { void actions.setBooleanOption?.(key, next) },
          }))
      }

      /** Save the write-only draft through the host bridge, then forget it locally. */
      const submitApiKey = async () => {
        if (keyBusy || saving || keyValue === '' || !keyWritable) return
        const saved = await actions.saveKey(keyDraft)
        if (saved === true) {
          setKeyDraft('')
          setKeyReveal(false)
          setKeyEditing(false)
        }
      }

      /** Remove only the stored copy; an environment fallback stays in effect. */
      const clearStoredApiKey = async () => {
        if (keyBusy || saving || !keyCanClear) return
        const cleared = await actions.clearKey()
        if (cleared === true) {
          setKeyDraft('')
          setKeyReveal(false)
          setKeyEditing(false)
        }
      }

      /** Validate the saved or environment key; no model inference is sent. */
      const verifyStoredKey = async () => {
        if (keyBusy || saving || status?.hasKey !== true) return
        await actions.verifyKey()
      }

      /**
       * One place that says what the sync engine is doing. It replaces raw
       * English errors with a short localized status, an action when the user
       * can help, and an optional collapsed technical detail.
       */
      const syncStatusCard = () => {
        const sync = hostSync
        const localErrorAt = state.sync.errorAt ?? 0
        const localErrorCurrent = state.sync.error !== null && state.sync.error !== undefined
          && localErrorAt >= (sync?.finishedAt ?? 0)
        let phase = syncPhase
        if (localErrorCurrent && phase !== 'running' && phase !== 'queued') phase = 'error'
        // Settled success/idle is already evident from the working provider
        // and quota dashboard. A standalone card repeating last-success time
        // and a countdown just consumes the first screen. Keep the overview
        // clean and reserve this card for states that need attention or a retry.
        if (phase !== 'running' && phase !== 'queued' && phase !== 'retrying' && phase !== 'error') return null
        const relative = (ms) => {
          const seconds = Math.max(0, Math.ceil((ms - Date.now()) / 1000))
          return formatDuration(seconds)
        }
        let title = t.syncStatusError
        if (phase === 'running') title = t.syncStatusRunning
        else if (phase === 'queued') title = t.syncStatusQueued(sync?.queuedCount ?? 1)
        else if (phase === 'retrying') title = t.syncStatusRetrying(relative(sync?.retryAt ?? Date.now()))
        else if (phase === 'error') title = t.syncStatusError
        let syncError = null
        if (phase === 'error' || phase === 'retrying') {
          if (localErrorCurrent) syncError = { message: state.sync.error, detail: state.sync.errorDetail ?? null }
          else if (sync?.lastError !== null && sync?.lastError !== undefined) {
            syncError = localizeError(Object.assign(new Error(sync.lastError.message), { code: sync.lastError.code }), () => t)
          }
        }
        const retry = (phase === 'error' || phase === 'retrying') && writable
        const runNow = () => props.management ? props.management.actions.preview() : actions.sync()
        return h('section', { className: 'ccg-card ccg-syncCard', 'data-ccg-sync-status': true },
          h('div', { className: 'ccg-cardHead' },
            h(cardHeading, { className: 'ccg-cardTitle' }, t.syncStatusTitle),
            h('span', { className: 'ccg-spacer' }),
            retry
              ? h(Button, {
                variant: 'outline', size: 'sm', disabled: actionBusy || !writable,
                onClick: () => { void runNow() },
              }, t.syncRetry)
              : null),
          h('div', { className: 'ccg-cardBody' },
            h('p', { className: 'ccg-hint', role: 'status', 'aria-live': 'polite' }, title),
            syncError === null ? null : h('div', { className: 'ccg-syncError' },
              h('p', { className: 'ccg-error', role: 'alert' }, syncError.message),
              syncError.detail === null || syncError.detail === undefined
                ? null
                : h('details', { className: 'ccg-rowDetails' },
                  h('summary', null, t.syncErrorDetails),
                  h('pre', { className: 'ccg-errorDetail' }, syncError.detail)))))
      }

      /**
       * API key settings in the plugin's own Settings tab. The input is
       * write-only: `describe` reports whether a key exists, where it comes
       * from, whether it can be changed and optionally a masked preview. No
       * code path copies the saved value back into the field or into state.
       */
      const apiKeyCard = () => {
        const errorId = `${uid}-api-key-error`
        const knownStatus = status !== undefined && status !== null
        const english = t.lang === 'en'
        const verifiedAt = Number.isFinite(status?.keyVerifiedAt) ? status.keyVerifiedAt : null
        return h('section', { className: 'ccg-card', 'data-ccg-api-key': true },
          h('div', { className: 'ccg-cardHead' },
            h(cardHeading, { className: 'ccg-cardTitle' }, t.apiKey),
            h('span', { className: 'ccg-spacer' }),
            knownStatus
              ? status.hasKey === true
                ? h(Tag, { tone: 'success' }, status.keySource === 'environment' ? t.keyReadyEnv : t.keyReady)
                : h(Tag, { tone: 'danger' }, t.keyMissing)
              : null,
            verifiedAt === null ? null : h(Tag, { tone: 'info' }, t.apiKeyVerified)),
          h('div', { className: 'ccg-cardBody' },
            knownStatus && status.hasKey === true && status.keySource !== 'environment' && typeof status.keyMasked === 'string' && status.keyMasked !== ''
              ? h('div', { className: 'ccg-row ccg-apiKeyRow' },
                h('code', { className: 'ccg-mono ccg-apiKeyMask' }, status.keyMasked))
              : null,
            !knownStatus
              ? h('p', { className: 'ccg-hint' }, state.statusError ?? t.apiKeyLoading)
              : h(React.Fragment, null,
                keyWritable !== true ? h('p', { className: 'ccg-hint' }, t.apiKeyUnavailable) : null,
                status.hasKey === true && keyEditing !== true
                  ? h('div', { className: 'ccg-row' },
                    h(Button, {
                      variant: 'outline', size: 'sm', disabled: keyBusy || saving || keyWritable !== true,
                      onClick: () => setKeyEditing(true),
                    }, t.apiKeyChange),
                    h(Button, {
                      variant: 'outline', size: 'sm',
                      disabled: keyBusy || saving,
                      'aria-busy': keyState.phase === 'verifying' ? 'true' : undefined,
                      onClick: () => { void verifyStoredKey() },
                    }, keyState.phase === 'verifying' ? t.apiKeyVerifying : t.apiKeyVerify),
                    keyCanClear
                      ? h(Button, {
                        variant: 'danger', size: 'sm',
                        disabled: keyBusy || saving,
                        'aria-busy': keyState.phase === 'clearing' ? 'true' : undefined,
                        onClick: () => { void clearStoredApiKey() },
                      }, keyState.phase === 'clearing' ? t.apiKeyClearing : t.apiKeyClear)
                      : null)
                  : keyWritable === true ? h(React.Fragment, null,
                h('div', { className: 'ccg-row' },
                  h(Input, {
                    id: fieldId('apiKey'),
                    name: 'commandcode-api-key',
                    type: keyReveal ? 'text' : 'password',
                    value: keyDraft,
                    placeholder: status.hasKey !== true
                      ? t.apiKeyPlaceholder
                      : status.keySource === 'environment' ? t.apiKeyPlaceholderEnv : t.apiKeyPlaceholderSaved,
                    autoComplete: 'new-password',
                    autoCapitalize: 'off',
                    autoCorrect: 'off',
                    spellCheck: false,
                    'aria-label': t.apiKey,
                    'aria-describedby': keyState.error === null || keyState.error === undefined ? undefined : errorId,
                    'aria-invalid': keyState.error === null || keyState.error === undefined ? undefined : 'true',
                    disabled: keyBusy || saving,
                    onChange: (event) => {
                      const next = event.target.value
                      setKeyDraft(next)
                      if (next === '') setKeyReveal(false)
                      if (typeof actions.clearKeyFeedback === 'function') actions.clearKeyFeedback()
                    },
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter' || event.nativeEvent?.isComposing === true) return
                      event.preventDefault()
                      void submitApiKey()
                    },
                  }),
                  keyDraft === ''
                    ? null
                    : h(Button, {
                      variant: 'ghost', size: 'sm',
                      'aria-label': keyReveal ? t.apiKeyHide : t.apiKeyShow,
                      'aria-pressed': keyReveal ? 'true' : 'false',
                      disabled: keyBusy || saving,
                      onClick: () => setKeyReveal(!keyReveal),
                    }, keyReveal ? t.apiKeyHide : t.apiKeyShow)),
                h('div', { className: 'ccg-row' },
                  h(Button, {
                    variant: 'primary', size: 'sm',
                    disabled: keyBusy || saving || keyValue === '',
                    'aria-busy': keyState.phase === 'saving' ? 'true' : undefined,
                    onClick: () => { void submitApiKey() },
                  }, keyState.phase === 'saving' ? t.apiKeySaving : t.apiKeySave),
                  status.hasKey === true
                    ? h(Button, {
                      variant: 'ghost', size: 'sm',
                      disabled: keyBusy || saving,
                      onClick: () => {
                        setKeyDraft('')
                        setKeyReveal(false)
                        setKeyEditing(false)
                        if (typeof actions.clearKeyFeedback === 'function') actions.clearKeyFeedback()
                      },
                    }, t.apiKeyCancel)
                    : null))
                  : null,
                keyState.error === null || keyState.error === undefined
                  ? null
                  : h('p', { className: 'ccg-error', id: errorId, role: 'alert' }, keyState.error),
                keyState.notice === null || keyState.notice === undefined
                  ? null
                  : h('p', { className: 'ccg-ok', role: 'status', 'aria-live': 'polite' }, keyState.notice)),
            knownStatus && keyWritable === true
              ? h(BrowserAuthControl, { t, disabled: keyBusy || saving, onAuthorized: async () => {
                if (typeof actions.refreshStatus === 'function') await actions.refreshStatus()
                if (typeof actions.refreshUsage === 'function') await actions.refreshUsage({ ifFresh: true })
              } })
              : null)
        )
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
      const detectedPlan = subscriptionPlan(subscription)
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
        null)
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
                  variant: 'danger',
                  size: 'sm',
                  disabled: state.prune.phase === 'running',
                  busy: state.prune.phase === 'running',
                  onClick: () => actions.prune(),
                }, state.prune.phase === 'running' ? t.pruning : t.prune)),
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
       * three cards that each restate a tier nobody chose is most of why this
       * section read as a wall of text.
       */
      const tierCard = (tier) => {
        const selected = tier.selected === true
        // The subscription fact must come from the same latest snapshot the
        // header and the mismatch notice read (`usage.subscription` overrides
        // the older describe). Trusting `tier.subscribed` here left the tier
        // badge describing a different account state than the header beside it.
        const subscribed = subscriptionPlan(subscription) === tier.plan
        const subscriptionFrom = subscriptionSource(subscription)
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
              ? h(Tag, { tone: 'info' }, subscriptionFrom === 'organization'
                ? t.subscribedOrganization
                : subscriptionFrom === 'personal'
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
          tierVariants(tier).map((variant, index) =>
            h('p', { key: variant.label ?? index, className: 'ccg-quota' }, quotaLine(t, variant))),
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
       * The other two tiers are what the picker is for. A card each meant the
       * page printed three blocks of near-identical prose, two of which the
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

      /** Status-first overview: onboarding before a key exists, account glance after. */
      const overviewDashboard = () => {
        if (props.pageView !== 'overview' || status === undefined || status === null) return null
        if (status.hasKey !== true) return null
        const go = (view) => management?.actions?.navigate?.(view)
        const dashboardStyle = resolveDashboardStyle(fields.dashboardStyle ?? props.dashboardStyle)
        const report = state.usage.report !== undefined && state.usage.report !== null && typeof state.usage.report === 'object'
          ? state.usage.report : undefined
        const fetchedMs = typeof report?.fetchedAt === 'string' ? Date.parse(report.fetchedAt) : NaN
        const fetchedLabel = Number.isFinite(fetchedMs)
          ? new Date(fetchedMs).toLocaleString(t.lang === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null
        const fetchedStale = Number.isFinite(fetchedMs)
          && (state.usage.phase === 'error' || Date.now() - fetchedMs > USAGE_REFRESH_MS * 2)
        return h('section', {
          className: 'ccg-card ccg-consoleCard ccg-dashboardCard', 'data-ccg-dashboard': 'ready',
          'data-ccg-dashboard-style': dashboardStyle,
        },
          h('div', { className: 'ccg-cardHead ccg-cardHeadStack' },
            h('div', { className: 'ccg-cardHeadMain' },
              h(cardHeading, { className: 'ccg-cardTitle' }, t.quotaGlanceTitle),
              h('span', { className: 'ccg-spacer' }),
              Number.isFinite(status.keyVerifiedAt) ? h(Tag, { tone: 'success' }, t.apiKeyVerified) : null),
            fetchedLabel !== null || fetchedStale
              ? h('div', { className: 'ccg-cardMetaRow' },
                fetchedLabel === null ? null : h('span', { className: 'ccg-muted' }, t.usageUpdatedAt(fetchedLabel)),
                fetchedStale ? h(Tag, { tone: 'warning' }, t.usageStale) : null)
              : null),
          h('div', { className: 'ccg-cardBody ccg-dashboardBody' },
            h(QuotaGlance, {
              t,
              report: state.usage.report,
              loading: state.usage.phase === 'loading',
              style: dashboardStyle,
              onRetry: () => { if (typeof actions.refreshUsage === 'function') void actions.refreshUsage() },
            }),
            (() => {
              const models = Array.isArray(managementState?.data?.models) ? managementState.data.models : []
              const model = models.find((entry) => entry?.peak?.peakSchedule !== undefined)
              if (model === undefined) return null
              const peak = model.peak
              const windows = model.pricing?.peak?.windows
              const target = Number.isFinite(peak.nextPeakChangeAt) ? peak.nextPeakChangeAt : undefined
              return h('div', {
                className: 'ccg-peakStrip',
                'data-ccg-peak-status': peak.isPeak === true ? 'peak' : 'off-peak',
                title: t.modelPeakSchedule(localPeakSchedule(windows ?? '', t.lang === 'en' ? 'en' : 'zh')),
              },
                h('strong', { className: 'ccg-peakTitle' }, t.modelPeakTitle),
                h(Tag, { tone: peak.isPeak === true ? 'warning' : 'success' },
                  peak.isPeak === true ? t.modelPeakActive : t.modelPeakOffPeak),
                target === undefined ? null : h(PeakCountdown, {
                  target, isPeak: peak.isPeak === true, modelId: 'dashboard', t,
                }))
            })(),
            props.workspace || state.usage.error === undefined || state.usage.error === null ? null
              : h('p', { className: 'ccg-error', role: 'alert' }, `${t.usageFailed}: ${state.usage.error}`),
            h('div', { className: 'ccg-dashboardActions' },
              h(cardSubHeading, { className: 'ccg-dashboardSubTitle' }, t.dashboardQuick),
              h(Button, { variant: 'outline', size: 'sm', onClick: () => go('models') }, t.dashboardModels),
              h(Button, { variant: 'outline', size: 'sm', onClick: () => go('account') }, t.dashboardUsage),
              h(Button, { variant: 'outline', size: 'sm', onClick: () => go('settings') }, t.dashboardSettings),
              h(Button, { variant: 'outline', size: 'sm', onClick: () => go('appearance') }, t.appearanceTitle))))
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
              h('h3', { className: 'ccg-headTitle' }, (() => {
                // Keep the product name and the task label as two unbreakable
                // phrases. The only legal break is between them: after "｜"
                // for the Chinese header, or before "for DSH" in English.
                const title = t.headerTitle ?? t.title
                const comment = h('span', { className: 'ccg-titleComment', 'aria-hidden': 'true' }, '//')
                const separator = title.indexOf('｜')
                const english = separator < 0 ? title.indexOf(' for ') : -1
                if (separator > 0) {
                  return [
                    h('span', { className: 'ccg-titlePart', key: 'brand' }, comment, title.slice(0, separator + 1)),
                    h('wbr', { key: 'title-break' }),
                    h('span', { className: 'ccg-titlePart', key: 'task' }, title.slice(separator + 1)),
                  ]
                }
                if (english > 0) {
                  return [
                    h('span', { className: 'ccg-titlePart', key: 'brand' }, comment, title.slice(0, english)),
                    h('wbr', { key: 'title-break' }),
                    h('span', { className: 'ccg-titlePart', key: 'task' }, title.slice(english)),
                  ]
                }
                return [comment, title]
              })()),
              h('p', { className: 'ccg-headIntro' }, t.intro)),
            h('div', { className: 'ccg-headEnd ccg-headInline' },
              subscriptionTag === null ? null : h(Tag, { tone: 'neutral' }, subscriptionTag),
              h('span', { className: 'ccg-muted' }, `v${version ?? '?'}`)))
          : props.workspace ? null : h('div', { className: 'ccg-headEnd' },
            subscriptionTag === null ? null : h(Tag, { tone: 'neutral' }, subscriptionTag),
            h('span', { className: 'ccg-muted' }, `v${version ?? '?'}`)),

        // The one line worth reading: what the tier produced, and whether its
        // key is there. Everything else about the generated providers is
        // detail, and detail lives behind the disclosure below.
        props.workspace ? null : h('div', { className: 'ccg-row' },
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
        state.prune.error === undefined || state.prune.error === null ? null : problem(`${t.error}: ${state.prune.error}`),

        // ── tier and the two actions that act on it ────────────────────────
        surface('overview', overviewDashboard()),
        surface('overview', syncStatusCard()),

        surface('overview', h('section', { className: 'ccg-card' },
          h('div', { className: 'ccg-cardHead' },
            h(cardHeading, { className: 'ccg-cardTitle' }, t.plan),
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
            // The chosen tier's own figures sit directly under the control that
            // chose them, which is the one place the reader looks after moving
            // the selection.
            status === undefined || status === null ? null : selectedTierCard(),
            syncSummary(),
          ),
        )),

        surface('account', h(UsagePanel, { t, workspace: props.workspace, usage: state.usage, onRefresh: () => actions.refreshUsage() })),

        // ── API key: write-only input backed by DSH's credential store ──────
        surface('settings', apiKeyCard()),

        surface('settings', h('section', { className: 'ccg-card', 'data-ccg-section': 'auxiliary' },
          h('div', { className: 'ccg-cardHead' }, h(cardHeading, { className: 'ccg-cardTitle' }, t.auxiliaryTitle)),
          h('div', { className: 'ccg-cardBody' },
            h(AuxiliaryModelSetting, { t, management })))),

        surface('settings', h('section', { className: 'ccg-card', 'data-ccg-section': 'search' },
          h('div', { className: 'ccg-cardHead' }, h(cardHeading, { className: 'ccg-cardTitle' }, t.onboardingPrefSearch)),
          h('div', { className: 'ccg-cardBody' },
            h(SearchProviderSetting, { t, management })))),

        // ── the switches ───────────────────────────────────────────────────
        surface('settings', h('section', { className: 'ccg-card' },
          h('div', { className: 'ccg-cardHead' }, h(cardHeading, { className: 'ccg-cardTitle' }, t.options)),
          h('div', { className: 'ccg-cardBody' },
            toggle('webSearch'),
            toggle('autoSync'),
            fields.plan === 'go' ? null : toggle('autoEnableNewModels'),
            fields.plan === 'go' ? null : toggle('resilientModelRetries'),
            fields.autoSync === true
              ? h(Row, {
                id: fieldId('autoSyncIntervalMs'),
                label: t.autoSyncInterval,
                t,
                group: true,
                overridden: state.overrides.autoSyncIntervalMs === true,
                disabled: locked,
                onReset: () => actions.reset('autoSyncIntervalMs'),
              }, choiceBar(
                'autoSyncIntervalMs', t.autoSyncInterval, fields.autoSyncIntervalMs,
                intervalChoiceList(fields.autoSyncIntervalMs),
                (value) => actions.edit('autoSyncIntervalMs', Number(value)),
              ))
              : null,
            fields.plan === 'go' ? null : h(Row, {
              id: fieldId('defaultReasoningEffort'),
              label: t.defaultReasoningEffort,
              t,
              group: true,
              overridden: state.overrides.defaultReasoningEffort === true,
              disabled: locked,
              onReset: () => actions.reset('defaultReasoningEffort'),
            }, choiceBar(
              'defaultReasoningEffort', t.defaultReasoningEffort, fields.defaultReasoningEffort ?? 'medium',
              [
                { value: 'auto', title: t.effortChoiceAuto },
                { value: 'off', title: t.effortChoiceOff },
                { value: 'low', title: t.effortChoiceLow },
                { value: 'medium', title: t.effortChoiceMedium },
                { value: 'high', title: t.effortChoiceHigh },
                { value: 'max', title: t.effortChoiceMax },
              ],
              (value) => actions.edit('defaultReasoningEffort', value),
            )),
            h('details', { className: 'ccg-fold' }, h('summary', null, t.lang === 'en' ? 'More options' : '更多选项'),
              h('div', { className: 'ccg-cardBody' }, toggle('pruneOtherPlans'),
                fields.plan === 'go' ? null : toggle('includeReasoningEfforts'),
                toggle('enableUsageTool')))))),

        surface('settings', h(Disclosure, { title: t.advanced, open: advanced, onToggle: () => setAdvanced(!advanced) },
          h('div', { className: 'ccg-card' },
            h('div', { className: 'ccg-cardBody' },
              // Provider routes and deployment-only URLs live together behind
              // one disclosure instead of competing with everyday settings.
              fields.plan === 'go' ? null : h('details', { className: 'ccg-fold', 'data-ccg-provider-details': true },
                h('summary', null, t.targets),
                h('div', { className: 'ccg-cardBody' },
                  status === undefined || status === null
                    ? h('p', { className: 'ccg-hint' }, state.statusError ?? t.summaryPending)
                    : staleBlock(),
                  status === undefined || status === null ? null : providerCard())),
              h('details', { className: 'ccg-fold' },
                h('summary', null, t.lang === 'en' ? 'Deployment endpoints' : '部署与接口'),
                h('div', { className: 'ccg-cardBody' }, h('div', { className: 'ccg-fields' },
                  TEXT_FIELDS
                    .filter((spec) => fields.plan !== 'go' || !['sourceURL', 'targetBaseURL', 'extraIds'].includes(spec.key))
                    .map(textRow)))),
              h('p', { className: 'ccg-muted' }, `dsh-commandcode v${version ?? '?'}`))))),

        state.dirty === true && (props.pageView === undefined || props.pageView === 'settings' || props.pageView === 'overview')
          ? h('div', { className: 'ccg-foot' },
            h(Button, { variant: 'primary', size: 'sm', disabled: saving || !writable, 'aria-busy': saving ? 'true' : undefined, onClick: () => actions.save() },
            t.save),
            // Discarding while a save is in flight would be undone by the write
            // already on its way: the repaint lands first, the host's answer
            // second, and the card ends up showing the value it just dropped.
            h(Button, { variant: 'ghost', size: 'sm', disabled: saving, onClick: () => actions.discard() }, t.discard))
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

    /**
     * A compact, read-only quota overview shared by the standalone console and
     * the composer model-menu pane. Figures come from the same usage report as
     * the settings tab; unknown values stay unknown instead of becoming zero.
     */
    function QuotaGlance(props) {
      const t = props.t
      const report = props.report
      const loading = props.loading === true
      const delayed = useDelayedBusy(loading, 400)
      if (report === undefined || report === null || typeof report !== 'object') {
        const glanceClass = `ccg-quotaGlance${props.compact === true ? ' ccg-quotaGlanceCompact' : ''}`
        if (loading) {
          return h('div', {
            className: glanceClass, 'data-ccg-quota-glance': true, 'data-ccg-usage': true,
            role: 'status', 'aria-busy': 'true', 'aria-live': 'polite',
          }, delayed ? h(LoadingSkeleton, { lines: 3 }) : null)
        }
        return h('div', { className: glanceClass, 'data-ccg-quota-glance': true, 'data-ccg-usage': true },
          h(QuotaEmptyState, { t, onRetry: typeof props.onRetry === 'function' ? props.onRetry : undefined }))
      }
      const credits = report.credits !== null && typeof report.credits === 'object' ? report.credits : undefined
      const totals = report.usage !== null && typeof report.usage === 'object' ? report.usage : undefined
      const plan = report.plan !== null && typeof report.plan === 'object' ? report.plan : undefined
      const account = report.account !== null && typeof report.account === 'object' ? report.account : undefined
      const monthly = report.monthly !== null && typeof report.monthly === 'object' ? report.monthly : undefined
      const windowHasData = (window) => window !== null && typeof window === 'object'
        && (Number.isFinite(window.used) || Number.isFinite(window.cap) || Number.isFinite(window.resetAt) || window.exceeded === true)
      const windowDetail = (window) => {
        if (!windowHasData(window)) return t.usageWindowUnknown
        const used = window.usedKnown === true || (window.usedKnown === undefined && Number.isFinite(window.used))
        const cap = window.capKnown === true || (window.capKnown === undefined && Number.isFinite(window.cap))
        if (used && cap) return t.usageWindowDetail(t.credits(formatCredits(window.used)), t.credits(formatCredits(window.cap)))
        if (used) return t.usageWindowUsedOnly(t.credits(formatCredits(window.used)))
        if (cap) return t.usageWindowCapOnly(t.credits(formatCredits(window.cap)))
        return t.usageWindowUnknown
      }
      const windowEntries = [
        { key: 'fiveHour', label: t.usageFiveHour, window: credits?.fiveHour },
        { key: 'weekly', label: t.usageWeekly, window: credits?.weekly },
      ]
      const windows = windowEntries.filter((entry) => windowHasData(entry.window))
      const stat = (label, value) => value === undefined ? null : h('div', { className: 'ccg-stat', key: label },
        h('span', { className: 'ccg-statLabel' }, label), h('span', { className: 'ccg-statValue' }, value))
      const remaining = monthly?.known === true && Number.isFinite(monthly.remaining)
        ? t.credits(formatCredits(monthly.remaining)) : undefined
      if (props.compact === true) {
        const compactRow = (key, label, percent, resetText, detail) => {
          const known = Number.isFinite(percent)
          const clamped = known ? Math.min(Math.max(percent, 0), 100) : 0
          const title = [detail, resetText].filter((value) => typeof value === 'string' && value !== '').join(' · ')
          return h('div', { className: 'ccg-paneQuotaRow', key, title: title === '' ? undefined : title },
            h('div', { className: 'ccg-paneQuotaTop' },
              h('span', { className: 'ccg-paneQuotaLabel' }, label),
              resetText === undefined ? null : h('span', { className: 'ccg-paneQuotaReset' }, resetText),
              h('span', { className: `ccg-paneQuotaPct${known ? '' : ' ccg-muted'}` }, known ? formatPercent(clamped) : t.usagePercentUnknown)),
            h('div', { className: `ccg-paneQuotaTrack${known ? '' : ' ccg-paneQuotaUnknown'}`, role: 'progressbar', 'aria-label': label,
              'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': known ? Math.round(clamped) : undefined,
              'aria-valuetext': known ? formatPercent(clamped) : t.usagePercentUnknown },
            h('span', { className: `ccg-paneQuotaFill${percent >= 100 ? ' ccg-paneQuotaFull' : ''}`, style: { width: known && clamped > 0 ? `max(${clamped}%, 4px)` : '0%' }, 'aria-hidden': 'true' })))
        }
        return h('div', {
          className: 'ccg-quotaGlance ccg-quotaGlanceCompact', 'data-ccg-quota-glance': true, 'data-ccg-usage': true,
          'aria-busy': loading ? 'true' : undefined,
        },
          h('div', { className: 'ccg-row ccg-quotaIdentity ccg-paneIdentity' },
            h('span', { className: 'ccg-strong' }, account?.userName || account?.name || account?.id || t.consoleTitle),
            plan?.name ? h(Tag, { tone: 'info' }, `${t.usagePlan} ${plan.name}`) : null),
          ...windows.map(({ key, label, window }) => {
            const remainingSeconds = secondsUntil(window.resetAt)
            return compactRow(key, label, percentOf(window),
              remainingSeconds === undefined ? undefined : t.usageResets(formatDuration(remainingSeconds)), windowDetail(window))
          }),
          monthly === undefined ? null : monthly.known === true && Number.isFinite(monthly.usedPercent)
            ? compactRow('monthly', t.usageCreditsMonthly, monthly.usedPercent, undefined,
              Number.isFinite(monthly.remaining) && Number.isFinite(monthly.used)
                ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used))) : undefined)
            : h('p', { className: 'ccg-hint ccg-paneQuotaWarn' }, monthlyUnknownLabel(t, monthly)),
          h('div', { className: 'ccg-statGrid ccg-statGridCompact' },
            stat(t.usageRequests, Number.isFinite(totals?.totalCount) ? formatCount(totals.totalCount) : undefined),
            stat(t.usageCost, Number.isFinite(totals?.totalCost) ? formatMoney(totals.totalCost) : undefined),
            stat(t.usageCreditsMonthly, monthly?.known === true && Number.isFinite(monthly.remaining) ? formatCredits(monthly.remaining) : undefined)))
      }
      const style = props.style === 'segmented' || props.style === 'gauge' ? props.style : 'terminal'
      const statNodes = h('div', { className: `ccg-statGrid${style === 'terminal' ? '' : ' ccg-dashboardStats'}` },
        stat(t.usageRequests, Number.isFinite(totals?.totalCount) ? formatCount(totals.totalCount) : undefined),
        stat(t.usageCost, Number.isFinite(totals?.totalCost) ? formatMoney(totals.totalCost) : undefined),
        stat(t.usageCreditsMonthly, remaining))
      const identityNode = h('div', { className: 'ccg-row ccg-quotaIdentity' },
        h('span', { className: 'ccg-strong' }, account?.userName || account?.name || account?.id || t.consoleTitle),
        plan?.name ? h(Tag, { tone: 'info' }, `${t.usagePlan} ${plan.name}`) : null)
      if (style !== 'terminal') {
        // The two alternate presets are cycle boards: keep one card per
        // period so a missing upstream window is shown as unknown ("—")
        // instead of collapsing the three-column layout into an accidental
        // two-card grid. Its known figures still drive the terminal rows.
        const tiles = windowEntries.map(({ key, label, window }) => {
          const raw = percentOf(window)
          const known = Number.isFinite(raw)
          const clamped = known ? Math.min(Math.max(raw, 0), 100) : 0
          const resetSeconds = secondsUntil(window?.resetAt)
          return {
            key, label, known, clamped,
            exceeded: window?.exceeded === true || (Number.isFinite(raw) && raw >= 100),
            detail: windowDetail(window),
            resetText: resetSeconds === undefined ? undefined : t.usageResets(formatDuration(resetSeconds)),
            display: known ? formatPercent(clamped) : '—',
          }
        })
        const monthlyKnown = monthly?.known === true && Number.isFinite(monthly.usedPercent)
        if (monthlyKnown) {
          const resetSeconds = secondsUntil(monthly.resetAt)
          const raw = monthly.usedPercent
          tiles.push({
            key: 'monthly', label: t.usageCreditsMonthly, known: true,
            clamped: Math.min(Math.max(raw, 0), 100), exceeded: raw >= 100,
            detail: Number.isFinite(monthly.remaining) && Number.isFinite(monthly.used)
              ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used))) : undefined,
            resetText: resetSeconds === undefined ? undefined : t.usageResets(formatDuration(resetSeconds)),
            display: formatPercent(Math.min(Math.max(raw, 0), 100)),
          })
        } else tiles.push({
          key: 'monthly', label: t.usageCreditsMonthly, known: false, clamped: 0, exceeded: false,
          detail: monthly === undefined ? t.usageWindowUnknown : monthlyUnknownLabel(t, monthly),
          resetText: undefined, display: '—',
        })
        const monthlyNote = monthly === undefined || monthlyKnown ? null
          : h('p', { className: 'ccg-hint ccg-dashboardHint' }, monthlyUnknownLabel(t, monthly))
        const baseAttrs = {
          className: `ccg-quotaGlance ccg-dashboardVariant ccg-dashboard${style === 'segmented' ? 'Segmented' : 'Gauge'}`,
          'data-ccg-quota-glance': true, 'data-ccg-usage': true,
          'data-ccg-dashboard-style': style,
          'aria-busy': loading ? 'true' : undefined,
        }
        if (style === 'segmented') {
          return h('div', baseAttrs,
            identityNode,
            h('div', { className: 'ccg-windowGrid' }, ...tiles.map((item) => h('div', {
                key: item.key, className: `ccg-windowTile${item.exceeded ? ' ccg-windowTileOver' : ''}`,
                'data-ccg-quota-window': item.key, role: 'group', 'aria-label': item.label,
              },
              h('div', { className: 'ccg-windowHead' },
                h('span', { className: 'ccg-windowLabel' }, item.label),
                item.exceeded ? h(Tag, { tone: 'danger' }, t.usageExceeded) : null),
              h('span', { className: 'ccg-windowValue' }, item.display),
              h('div', {
                className: 'ccg-windowTrack', role: 'progressbar', 'aria-label': item.label,
                'aria-valuemin': 0, 'aria-valuemax': 100,
                'aria-valuenow': item.known ? Math.round(item.clamped) : undefined,
                'aria-valuetext': item.known ? [item.display, item.detail].filter(Boolean).join(' · ') : t.usagePercentUnknown,
              }, h('span', {
                className: `ccg-windowFill${item.exceeded ? ' ccg-windowFillOver' : ''}`,
                'aria-hidden': 'true', style: { width: item.known && item.clamped > 0 ? `max(${item.clamped}%, 4px)` : '0%' },
              })),
              item.detail === undefined ? null : h('p', { className: 'ccg-windowDetail' }, item.detail),
              item.resetText === undefined ? null : h('p', { className: 'ccg-windowReset' }, item.resetText)))),
            monthlyNote,
            statNodes)
        }
        const circumference = 2 * Math.PI * 38
        return h('div', baseAttrs,
          identityNode,
          h('div', { className: 'ccg-gaugeGrid' }, ...tiles.map((item) => h('div', {
              key: item.key, className: `ccg-gaugeTile${item.exceeded ? ' ccg-gaugeTileOver' : ''}`,
              'data-ccg-quota-window': item.key, role: 'group', 'aria-label': item.label,
            },
            h('div', {
              className: `ccg-gaugeDial${item.known ? '' : ' ccg-gaugeDialUnknown'}`,
              role: 'progressbar', 'aria-label': item.label,
              'aria-valuemin': 0, 'aria-valuemax': 100,
              'aria-valuenow': item.known ? Math.round(item.clamped) : undefined,
              'aria-valuetext': item.known ? [item.display, item.detail].filter(Boolean).join(' · ') : t.usagePercentUnknown,
            },
              h('svg', { viewBox: '0 0 96 96', width: 96, height: 96, 'aria-hidden': 'true', focusable: 'false' },
                h('circle', { className: 'ccg-gaugeTrack', cx: 48, cy: 48, r: 38, fill: 'none' }),
                item.known ? h('circle', {
                  className: 'ccg-gaugeArc', cx: 48, cy: 48, r: 38, fill: 'none',
                  transform: 'rotate(-90 48 48)',
                  style: { strokeDasharray: `${circumference} ${circumference}`, strokeDashoffset: `${circumference * (1 - item.clamped / 100)}` },
                }) : null),
              h('span', { className: 'ccg-gaugeValue' }, item.display)),
            h('span', { className: 'ccg-gaugeLabel' }, item.label),
            item.detail === undefined ? null : h('p', { className: 'ccg-gaugeDetail' }, item.detail),
            item.resetText === undefined ? null : h('p', { className: 'ccg-gaugeReset' }, item.resetText)))),
          monthlyNote,
          statNodes)
      }
      return h('div', {
        className: 'ccg-quotaGlance ccg-dashboardTerminal', 'data-ccg-quota-glance': true, 'data-ccg-usage': true,
        'data-ccg-dashboard-style': 'terminal',
        'aria-busy': loading ? 'true' : undefined,
      },
        h('div', { className: 'ccg-row ccg-quotaIdentity' },
          h('span', { className: 'ccg-strong' }, account?.userName || account?.name || account?.id || t.consoleTitle),
          plan?.name ? h(Tag, { tone: 'info' }, `${t.usagePlan} ${plan.name}`) : null),
        ...windows.map(({ key, label, window }) => {
          const remainingSeconds = secondsUntil(window.resetAt)
          return h(MeterRow, {
            key,
            label,
            percent: percentOf(window),
            detail: windowDetail(window),
            exceeded: window.exceeded === true,
            resetText: remainingSeconds === undefined ? undefined : t.usageResets(formatDuration(remainingSeconds)),
            t,
          })
        }),
        monthly === undefined ? null : monthly.known === true && Number.isFinite(monthly.usedPercent)
          ? h(MeterRow, {
            key: 'monthly',
            label: t.usageCreditsMonthly,
            percent: Math.min(Math.max(monthly.usedPercent, 0), 100),
            percentUsed: true,
            detail: Number.isFinite(monthly.remaining) && Number.isFinite(monthly.used)
              ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used))) : undefined,
            exceeded: monthly.usedPercent >= 100,
            t,
          })
          : h('p', { className: 'ccg-hint' }, monthlyUnknownLabel(t, monthly)),
        h('div', { className: 'ccg-statGrid' },
          stat(t.usageRequests, Number.isFinite(totals?.totalCount) ? formatCount(totals.totalCount) : undefined),
          stat(t.usageCost, Number.isFinite(totals?.totalCost) ? formatMoney(totals.totalCost) : undefined),
          stat(t.usageCreditsMonthly, remaining))
      )
    }

    /**
     * Dashboard appearance chooser (inspired by the Appearance page in
     * dsh-opencode-go): three selectable presets with immediate persistence,
     * roving radio-group keyboard support, and an honest live preview of the
     * actual Overview card. Preview numerals are decorative samples only.
     */
    /**
     * Immediate personalization preference for the sidebar footer quota board.
     * The footer widget subscribes to the same main store, so toggling this
     * switch hides or restores it without a save round-trip to the bridge.
     */
    function SidebarQuotaPreference(props) {
      const t = props.t
      const value = props.value !== false
      const [pending, setPending] = React.useState(false)
      const [error, setError] = React.useState(null)
      const change = async (next) => {
        if (props.disabled === true || pending || next === value) return
        setPending(true)
        setError(null)
        try {
          const accepted = await props.onChange?.(next)
          if (accepted === false) setError(t.sidebarCardApplyFailed)
        } catch {
          setError(t.sidebarCardApplyFailed)
        } finally {
          setPending(false)
        }
      }
      return h('div', {
        className: 'ccg-sideQuotaPreference', 'data-ccg-sidebar-quota-pref': true,
        'aria-busy': pending ? 'true' : undefined,
      },
        h('div', { className: 'ccg-switch', title: t.sidebarCardHint },
          h('div', { className: 'ccg-switchText' },
            h('span', { className: 'ccg-switchTitle' }, t.sidebarCardShow)),
          h(Switch, {
            checked: value,
            label: t.sidebarCardShow,
            title: t.sidebarCardHint,
            disabled: props.disabled === true || pending,
            className: 'ccg-squareSwitch',
            onChange: (next) => { void change(next) },
          })),
        error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, error))
    }

    /**
     * Immediate visibility preference for the composer-dock usage reading.
     * It shares the main store with the pill, so no second polling owner or
     * remount is needed: off removes only this ambient reading, and on restores
     * it in place. A refused write reverts to the previous visibility.
     */
    function ComposerQuotaPreference(props) {
      const t = props.t
      const value = props.value !== false
      const [pending, setPending] = React.useState(false)
      const [error, setError] = React.useState(null)
      const change = async (next) => {
        if (props.disabled === true || pending || next === value) return
        setPending(true)
        setError(null)
        try {
          const accepted = await props.onChange?.(next)
          if (accepted === false) setError(t.composerCardApplyFailed)
        } catch {
          setError(t.composerCardApplyFailed)
        } finally {
          setPending(false)
        }
      }
      return h('div', {
        className: 'ccg-sideQuotaPreference', 'data-ccg-composer-quota-pref': true,
        'aria-busy': pending ? 'true' : undefined,
      },
        h('div', { className: 'ccg-switch', title: t.composerCardHint },
          h('div', { className: 'ccg-switchText' },
            h('span', { className: 'ccg-switchTitle' }, t.composerCardShow)),
          h(Switch, {
            checked: value,
            label: t.composerCardShow,
            title: t.composerCardHint,
            disabled: props.disabled === true || pending,
            className: 'ccg-squareSwitch',
            onChange: (next) => { void change(next) },
          })),
        error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, error))
    }

    /**
     * The three visual grammars of the ambient usage reading, shared by the
     * real composer dock and the settings-page preview cards. Keeping one
     * renderer prevents a preview from promising a look the dock cannot make.
     */
    const noopStoreSubscribe = () => () => {}
    const noopStoreSnapshot = () => null

    function managementPeak(managementState) {
      const models = managementState?.data?.models
      if (!Array.isArray(models)) return undefined
      const candidates = models.filter((model) => model?.peak?.peakSchedule !== undefined && model?.pricing?.peak?.windows)
      const chosen = candidates.find((model) => Number.isFinite(model.peak.nextPeakChangeAt)) ?? candidates[0]
      return chosen === undefined ? undefined : {
        isPeak: chosen.peak.isPeak === true,
        nextPeakChangeAt: chosen.peak.nextPeakChangeAt,
        windows: chosen.pricing.peak.windows,
      }
    }

    /** Subscribe to the workspace mirror and load it once for global widgets. */
    function useManagementSnapshot(management) {
      const managementState = React.useSyncExternalStore(
        management?.store?.subscribe ?? noopStoreSubscribe,
        management?.store?.getSnapshot ?? noopStoreSnapshot,
      )
      React.useEffect(() => {
        if (typeof management?.actions?.refresh === 'function') void management.actions.refresh()
      }, [management])
      return managementState
    }

    function useManagementPeak(management) {
      const managementState = useManagementSnapshot(management)
      return managementPeak(managementState)
    }

    /** Tiny peak/off-peak badge for the sidebar card and composer mini pill. */
    function WidgetPeakBadge(props) {
      const { peak, t, variant } = props
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30000)
        timer?.unref?.()
        return () => clearInterval(timer)
      }, [])
      const target = Number.isFinite(peak?.nextPeakChangeAt) ? peak.nextPeakChangeAt : undefined
      let isPeak = peak?.isPeak === true
      if (target !== undefined && now >= target) isPeak = !isPeak
      const schedule = localPeakSchedule(peak?.windows, t.lang === 'en' ? 'en' : 'zh')
      const remaining = target !== undefined && now < target ? secondsUntil(target) : undefined
      const title = [
        `${t.modelPeakTitle} · ${isPeak ? t.modelPeakActive : t.modelPeakOffPeak}`,
        schedule ? t.modelPeakSchedule(schedule) : undefined,
        remaining === undefined ? undefined : t.modelPeakCountdown(formatDuration(remaining), isPeak, false),
      ].filter(Boolean).join(' · ')
      const label = variant === 'mini'
        ? (isPeak ? t.peakShort : t.offPeakShort)
        : (isPeak ? t.peakBadge : t.offPeakBadge)
      return h('span', {
        className: `ccg-widgetPeak ccg-widgetPeak--${variant}${isPeak ? ' is-peak' : ' is-off'}`,
        title, 'aria-label': title, 'data-ccg-widget-peak': variant,
        'data-peak': isPeak ? 'peak' : 'off-peak',
      }, label)
    }

    function ComposerQuotaReading(props) {
      const t = props.t
      const style = resolveComposerQuotaStyle(props.style)
      const shown = (value) => Number.isFinite(value) ? formatPercent(value) : '—'
      const parts = [
        ['five', t.dockFiveHourShort, props.five],
        ['week', t.dockWeeklyShort, props.week],
        ['month', t.dockMonthlyShort, props.month],
      ]
      const reading = (key, label, value) => h('span', { key, className: 'ccg-dockQuotaSegment' },
        `${label} `, h('span', { className: 'ccg-dockQuotaValue' }, shown(value)))
      const inline = h('span', { className: 'ccg-dockQuotaText' },
        ...parts.flatMap(([key, label, value], index) => index === 0 ? [reading(key, label, value)] : [
          h('span', { key: `${key}-sep`, className: 'ccg-dockQuotaSep', 'aria-hidden': 'true' }, '·'),
          reading(key, label, value),
        ]))
      const meters = h('span', { className: 'ccg-dockQuotaMeterList' },
        ...parts.map(([key, label, value]) => h('span', { key, className: 'ccg-dockQuotaMeterItem' },
          h('span', { className: 'ccg-dockQuotaMeterLabel' }, label),
          h('span', { className: 'ccg-dockQuotaMeterTrack', 'aria-hidden': 'true' },
            h('span', {
              className: `ccg-dockQuotaMeterFill ccg-dockQuotaMeterFill--${key}`,
              style: { width: Number.isFinite(value) ? `${Math.min(Math.max(value, 0), 100)}%` : '0%' },
            })),
          h('span', { className: 'ccg-dockQuotaValue' }, shown(value)))))
      const pills = h('span', { className: 'ccg-dockQuotaPills' },
        ...parts.map(([key, label, value]) => h('span', { key, className: `ccg-dockQuotaChip ccg-dockQuotaChip--${key}` },
          h('span', { className: 'ccg-dockQuotaChipDot', 'aria-hidden': 'true' }),
          h('span', { className: 'ccg-dockQuotaChipLabel' }, label),
          h('span', { className: 'ccg-dockQuotaValue' }, shown(value)))))
      return [
        h('span', { key: 'mark', className: 'ccg-dockQuotaMark' }, h(CommandCodeMark, { size: props.markSize ?? 14 })),
        style === 'meters' ? meters : style === 'pills' ? pills : inline,
      ]
    }

    /**
     * Settings-page secondary options with a true visual preview of each mini
     * preset. Each sample uses the same renderer and classes as the real dock;
     * only the data is illustrative. Writes immediately; refusal reverts.
     */
    function ComposerQuotaStyleChooser(props) {
      const t = props.t
      const value = resolveComposerQuotaStyle(props.value)
      const [pending, setPending] = React.useState(null)
      const [error, setError] = React.useState(null)
      const names = {
        inline: t.composerStyleInline,
        meters: t.composerStyleMeters,
        pills: t.composerStylePills,
      }
      const choose = async (next) => {
        if (props.disabled === true || pending !== null || next === value) return
        setPending(next)
        setError(null)
        try {
          const accepted = await props.onSelect?.(next)
          if (accepted === false) setError(t.composerStyleApplyFailed)
        } catch {
          setError(t.composerStyleApplyFailed)
        } finally {
          setPending(null)
        }
      }
      const move = (event, index) => {
        let next
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % COMPOSER_QUOTA_STYLES.length
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + COMPOSER_QUOTA_STYLES.length) % COMPOSER_QUOTA_STYLES.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = COMPOSER_QUOTA_STYLES.length - 1
        else return
        event.preventDefault()
        const id = COMPOSER_QUOTA_STYLES[next]
        event.currentTarget.parentElement?.querySelectorAll?.('[data-ccg-composer-style-option]')?.[next]?.focus?.()
        if (pending === null && id !== value) void choose(id)
      }
      return h('div', { className: 'ccg-composerStyleChooser', 'data-ccg-composer-style-chooser': true },
        h('strong', { className: 'ccg-composerStyleTitle' }, t.composerStyleTitle),
        error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, error),
        h('div', { className: 'ccg-composerStyleGrid', role: 'radiogroup', 'aria-label': t.composerStyleTitle },
          ...COMPOSER_QUOTA_STYLES.map((id, index) => {
            const selected = value === id
            return h('button', {
              key: id, type: 'button', role: 'radio', 'aria-checked': selected,
              'data-ccg-composer-style-option': id, tabIndex: selected ? 0 : -1,
              disabled: props.disabled === true || pending !== null, 'aria-busy': pending === id ? 'true' : undefined,
              className: `ccg-composerStyleOption${selected ? ' ccg-composerStyleOptionActive' : ''}`,
              onClick: () => { void choose(id) }, onKeyDown: (event) => move(event, index),
            },
              h('span', { className: 'ccg-composerStyleStage', 'aria-hidden': 'true' },
                h('span', { className: `ccg-composerPreviewSample ccg-dockQuota ccg-dockQuota--${id}` },
                  ...ComposerQuotaReading({ t, style: id, five: 62, week: 34, month: 51, markSize: 13 }))),
              h('span', { className: 'ccg-composerStyleMeta' },
                h('span', { className: 'ccg-composerStyleName' }, names[id]),
                selected ? h('span', { className: 'ccg-composerStyleActive' }, t.appearanceActive) : null))
          })))
    }

    /**
     * Three layouts for the narrow docked quota board. Each option renders a
     * small representative preview at sidebar scale, not a full-width card.
     */
    function SidebarQuotaStyleChooser(props) {
      const t = props.t
      const value = resolveSidebarQuotaStyle(props.value)
      const [pending, setPending] = React.useState(null)
      const [error, setError] = React.useState(null)
      const choose = async (id) => {
        if (props.disabled === true || pending !== null || id === value) return
        setPending(id)
        setError(null)
        try {
          const accepted = await props.onSelect?.(id)
          if (accepted === false) setError(t.sidebarCardStyleApplyFailed)
        } catch {
          setError(t.sidebarCardStyleApplyFailed)
        } finally {
          setPending(null)
        }
      }
      const move = (event, index) => {
        let next
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % SIDEBAR_QUOTA_STYLES.length
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + SIDEBAR_QUOTA_STYLES.length) % SIDEBAR_QUOTA_STYLES.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = SIDEBAR_QUOTA_STYLES.length - 1
        else return
        event.preventDefault()
        const id = SIDEBAR_QUOTA_STYLES[next]
        const buttons = event.currentTarget.parentElement?.querySelectorAll?.('[data-ccg-sidebar-style-option]')
        buttons?.[next]?.focus?.()
        if (pending === null && id !== value) void choose(id)
      }
      const previewHead = () => h('span', { className: 'ccg-sidePreviewHead' },
        h('span', { className: 'ccg-sidePreviewMark' }),
        h('span', { className: 'ccg-sidePreviewBrand' }),
        h('span', { className: 'ccg-sidePreviewPlan' }),
        h('span', { className: 'ccg-sidePreviewRefresh' }))
      const previewTrack = (pct) => h('span', { className: 'ccg-sidePreviewTrack' },
        h('span', { className: 'ccg-sidePreviewFill', style: { width: `${pct}%` } }))
      const preview = (style) => {
        if (style === 'rings') {
          const circumference = 2 * Math.PI * 18
          return h('span', { className: 'ccg-sidePreviewCard ccg-sidePreviewRings' },
            previewHead(),
            h('span', { className: 'ccg-sidePreviewRingGrid' },
              ...[62, 34, 51].map((pct) => h('span', { className: 'ccg-sidePreviewRingItem', key: pct },
                h('span', { className: 'ccg-sidePreviewRing' },
                  h('svg', { viewBox: '0 0 44 44', width: 34, height: 34, 'aria-hidden': 'true', focusable: 'false' },
                    h('circle', { className: 'ccg-sidePreviewRingTrack', cx: 22, cy: 22, r: 18, fill: 'none' }),
                    h('circle', {
                      className: 'ccg-sidePreviewRingArc', cx: 22, cy: 22, r: 18, fill: 'none',
                      transform: 'rotate(-90 22 22)',
                      style: { strokeDasharray: `${circumference} ${circumference}`, strokeDashoffset: `${circumference * (1 - pct / 100)}` },
                    })),
                  h('span', { className: 'ccg-sidePreviewRingText' }, `${pct}%`)),
                h('span', { className: 'ccg-sidePreviewRingLabel' })))))
        }
        if (style === 'columns') {
          return h('span', { className: 'ccg-sidePreviewCard ccg-sidePreviewColumns' },
            previewHead(),
            h('span', { className: 'ccg-sidePreviewColGrid' },
              ...[62, 34, 51].map((pct) => h('span', { className: 'ccg-sidePreviewCol', key: pct },
                h('span', { className: 'ccg-sidePreviewColLabel' }),
                h('span', { className: 'ccg-sidePreviewColValue' }, `${pct}%`),
                previewTrack(pct)))))
        }
        return h('span', { className: 'ccg-sidePreviewCard ccg-sidePreviewRows' },
          previewHead(),
          h('span', { className: 'ccg-sidePreviewRowsBody' },
            ...[62, 34, 51].map((pct) => h('span', { className: 'ccg-sidePreviewRow', key: pct },
              h('span', { className: 'ccg-sidePreviewLabel' }),
              previewTrack(pct),
              h('span', { className: 'ccg-sidePreviewValue' }, `${pct}%`)))))
      }
      const nameKeys = {
        rows: 'sidebarCardStyleRows', rings: 'sidebarCardStyleRings', columns: 'sidebarCardStyleColumns',
      }
      const tagKeys = {
        rows: 'sidebarCardStyleRowsTag', rings: 'sidebarCardStyleRingsTag', columns: 'sidebarCardStyleColumnsTag',
      }
      return h('div', { className: 'ccg-sidebarStyleChooser', 'data-ccg-sidebar-style-chooser': true },
        h('strong', { className: 'ccg-sidebarStyleTitle' }, t.sidebarCardStyleTitle),
        error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, error),
        h('div', { className: 'ccg-styleGrid', role: 'radiogroup', 'aria-label': t.sidebarCardStyleTitle },
          ...SIDEBAR_QUOTA_STYLES.map((id, index) => {
            const selected = value === id
            return h('button', {
              key: id, type: 'button', role: 'radio', 'aria-checked': selected,
              'data-ccg-sidebar-style-option': id, tabIndex: selected ? 0 : -1,
              disabled: props.disabled === true || pending !== null, 'aria-busy': pending === id ? 'true' : undefined,
              className: `ccg-styleOption${selected ? ' ccg-styleOptionActive' : ''}`,
              onClick: () => { void choose(id) }, onKeyDown: (event) => move(event, index),
            },
            h('span', { className: 'ccg-stylePreview', 'aria-hidden': 'true' }, preview(id)),
            h('span', { className: 'ccg-styleMeta' },
              h('span', { className: 'ccg-styleName' }, t[nameKeys[id]]),
              selected ? h('span', { className: 'ccg-styleActive' }, t.appearanceActive) : null),
            srOnly(t[tagKeys[id]]),
            pending === id ? h('span', { className: 'ccg-stylePending', 'aria-hidden': 'true' }, h('span', { className: 'ccg-spinner' })) : null)
          })),
        null)
    }

    function DashboardStyleChooser(props) {
      const t = props.t
      const value = resolveDashboardStyle(props.value)
      const [pending, setPending] = React.useState(null)
      const [error, setError] = React.useState(null)
      const choose = async (id) => {
        if (props.disabled === true || pending !== null || id === value) return
        setPending(id)
        setError(null)
        try {
          const accepted = await props.onSelect?.(id)
          if (accepted === false) setError(t.appearanceApplyFailed)
        } catch {
          setError(t.appearanceApplyFailed)
        } finally {
          setPending(null)
        }
      }
      const move = (event, index) => {
        let next
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % DASHBOARD_STYLES.length
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + DASHBOARD_STYLES.length) % DASHBOARD_STYLES.length
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = DASHBOARD_STYLES.length - 1
        else return
        event.preventDefault()
        const id = DASHBOARD_STYLES[next]
        const buttons = event.currentTarget.parentElement?.querySelectorAll?.('[data-ccg-style-option]')
        buttons?.[next]?.focus?.()
        if (pending === null && id !== value) void choose(id)
      }
      const miniTrack = (pct, over = false) => h('span', { className: 'ccg-previewTrack' },
        h('span', { className: `ccg-previewFill${over ? ' ccg-previewFillOver' : ''}`, style: { width: `${pct}%` } }))
      const preview = (style) => {
        if (style === 'segmented') {
          return h('span', { className: 'ccg-previewSegmented' },
            ...[62, 34, 51].map((pct) => h('span', { className: 'ccg-previewWindow', key: pct },
              h('span', { className: 'ccg-previewMiniLabel' }),
              h('strong', { className: 'ccg-previewBigValue' }, `${pct}%`),
              miniTrack(pct),
              h('span', { className: 'ccg-previewMiniLine', style: { width: '66%' } }))),
            h('span', { className: 'ccg-previewKpis ccg-previewBottom' },
              h('span', { className: 'ccg-previewKpi' }), h('span', { className: 'ccg-previewKpi' }), h('span', { className: 'ccg-previewKpi' })))
        }
        if (style === 'gauge') {
          const circumference = 2 * Math.PI * 15
          return h('span', { className: 'ccg-previewGaugeGrid' },
            ...[62, 34, 51].map((pct) => h('span', { className: 'ccg-previewGauge', key: pct },
              h('span', { className: 'ccg-previewGaugeDial' },
                h('svg', { viewBox: '0 0 40 40', width: 40, height: 40, 'aria-hidden': 'true', focusable: 'false' },
                  h('circle', { className: 'ccg-previewRingTrack', cx: 20, cy: 20, r: 15, fill: 'none' }),
                  h('circle', {
                    className: 'ccg-previewRingArc', cx: 20, cy: 20, r: 15, fill: 'none', transform: 'rotate(-90 20 20)',
                    style: { strokeDasharray: `${circumference} ${circumference}`, strokeDashoffset: `${circumference * (1 - pct / 100)}` },
                  })),
                h('span', { className: 'ccg-previewGaugeValue' }, `${pct}%`)),
              h('span', { className: 'ccg-previewMiniLine', style: { width: '72%' } }),
              h('span', { className: 'ccg-previewMiniLine', style: { width: '48%' } })))
          )
        }
        return h('span', { className: 'ccg-previewTerminal' },
          h('span', { className: 'ccg-previewRows' },
            ...[62, 34, 51].map((pct) => h('span', { className: 'ccg-previewRow', key: pct },
              h('span', { className: 'ccg-previewMiniLabel' }), miniTrack(pct)))),
          h('span', { className: 'ccg-previewKpis ccg-previewBottom' },
            h('span', { className: 'ccg-previewKpi' }), h('span', { className: 'ccg-previewKpi' }), h('span', { className: 'ccg-previewKpi' })))
      }
      const nameKeys = { terminal: 'appearanceStyleTerminal', segmented: 'appearanceStyleSegmented', gauge: 'appearanceStyleGauge' }
      const tagKeys = { terminal: 'appearanceStyleTerminalTag', segmented: 'appearanceStyleSegmentedTag', gauge: 'appearanceStyleGaugeTag' }
      return h('div', { className: 'ccg-appearance', 'data-ccg-appearance': true },
        error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, error),
        h('div', { className: 'ccg-styleGrid', role: 'radiogroup', 'aria-label': t.appearanceTitle },
          ...DASHBOARD_STYLES.map((id, index) => {
            const selected = value === id
            return h('button', {
              key: id, type: 'button', role: 'radio', 'aria-checked': selected,
              'data-ccg-style-option': id, tabIndex: selected ? 0 : -1,
              disabled: props.disabled === true || pending !== null, 'aria-busy': pending === id ? 'true' : undefined,
              className: `ccg-styleOption${selected ? ' ccg-styleOptionActive' : ''}`,
              onClick: () => { void choose(id) }, onKeyDown: (event) => move(event, index),
            },
            h('span', { className: 'ccg-stylePreview', 'aria-hidden': 'true' }, preview(id)),
            h('span', { className: 'ccg-styleMeta' },
              h('span', { className: 'ccg-styleName' }, t[nameKeys[id]]),
              selected ? h('span', { className: 'ccg-styleActive' }, t.appearanceActive) : null),
            srOnly(t[tagKeys[id]]),
            pending === id ? h('span', { className: 'ccg-stylePending', 'aria-hidden': 'true' }, h('span', { className: 'ccg-spinner' })) : null)
          })))
    }

    /** Standalone main-column console opened from the sidebar panel entry. */
    function CommandCodeConsole(props) {
      const t = props.t
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      React.useSyncExternalStore(props.management.store.subscribe, props.management.store.getSnapshot)
      React.useEffect(() => {
        if (typeof props.actions.refreshStatus === 'function') void props.actions.refreshStatus()
        if (typeof props.actions.refreshUsage === 'function') void props.actions.refreshUsage({ ifFresh: true })
        if (typeof props.management.actions.refresh === 'function') void props.management.actions.refresh()
      }, [props.actions, props.management])
      const status = state.status
      const usage = state.usage
      const report = usage.report !== undefined && usage.report !== null && typeof usage.report === 'object' ? usage.report : undefined
      const fetchedMs = typeof report?.fetchedAt === 'string' ? Date.parse(report.fetchedAt) : NaN
      const fetchedLabel = Number.isFinite(fetchedMs)
        ? new Date(fetchedMs).toLocaleString(t.lang === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null
      const fetchedStale = Number.isFinite(fetchedMs)
        && (usage.phase === 'error' || Date.now() - fetchedMs > USAGE_REFRESH_MS * 2)
      const busy = usage.phase === 'loading'
      return h('main', {
        className: 'ccg-console', 'data-ccg-console': true, 'data-ccg-usage': true, 'data-ccg-management': true,
        'aria-busy': busy ? 'true' : undefined,
      },
        h('header', { className: 'ccg-consoleHead' },
          h('div', { className: 'ccg-consoleTitleWrap' },
            h('span', { className: 'ccg-consoleMark' }, h(CommandCodeMark, { size: 22 })),
            h('div', null,
              h('h2', { className: 'ccg-consoleTitle' }, t.consoleTitle))),
          h('div', { className: 'ccg-row ccg-consoleActions' },
            status?.plan ? h(Tag, { tone: 'info' }, status.plan.toUpperCase()) : null,
            status?.hasKey === true
              ? h(Tag, { tone: 'success' }, status.keySource === 'environment' ? t.keyReadyEnv : t.keyReady)
              : h(Tag, { tone: 'danger' }, t.keyMissing),
            h(Button, {
              variant: 'outline', size: 'sm',
              icon: IconRefresh === undefined ? null : h(IconRefresh, null),
              disabled: busy,
              'aria-busy': busy ? 'true' : undefined,
              onClick: () => { void props.actions.refreshUsage() },
            }, busy ? t.usageLoading : t.usageRefresh))),
        usage.error === undefined || usage.error === null
          ? null
          : h('p', { className: 'ccg-error', role: 'alert' }, `${t.usageFailed}: ${usage.error}`),
        h('section', { className: 'ccg-card ccg-consoleCard' },
          h('div', { className: 'ccg-cardHead ccg-cardHeadStack' },
            h('div', { className: 'ccg-cardHeadMain' },
              h('h3', { className: 'ccg-cardTitle' }, t.quotaGlanceTitle),
              h('span', { className: 'ccg-spacer' })),
            fetchedLabel !== null || fetchedStale
              ? h('div', { className: 'ccg-cardMetaRow' },
                fetchedLabel === null ? null : h('span', { className: 'ccg-muted' }, t.usageUpdatedAt(fetchedLabel)),
                fetchedStale ? h(Tag, { tone: 'warning' }, t.usageStale) : null)
              : null),
          h('div', { className: 'ccg-cardBody' }, h(QuotaGlance, {
            t, report, loading: busy,
            onRetry: () => { void props.actions.refreshUsage() },
          }))),
        null
      )
    }

    /**
     * One-time, skippable four-step walkthrough for Command Code for DSH.
     * It is a real modal dialog with keyboard controls and progress semantics,
     * not a marketing carousel: every step points to an actual host surface or
     * action. The header's Quick start button can reopen it at any time.
     */
    /**
     * Search-provider replacement lives in Settings, not inside the guide.
     * It goes through the management bridge so Command Code can safely release
     * or take the shared `web.searchProvider` setting. Unavailable providers
     * stay disabled.
     */
    function SearchProviderSetting(props) {
      const t = props.t
      const management = props.management
      const [searchState, setSearchState] = React.useState({ phase: 'loading', data: null, error: null })
      const [pending, setPending] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const alive = React.useRef(true)
      const searchFailure = (failure) => {
        const raw = failure instanceof Error ? failure.message : String(failure)
        return /unknown management action/i.test(raw) ? t.onboardingPrefSearchHostOutdated : raw
      }
      React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      const loadSearch = React.useCallback(async () => {
        if (typeof management?.actions?.searchProviderStatus !== 'function') {
          setSearchState({ phase: 'error', data: null, error: t.onboardingPrefSearchUnavailable })
          return
        }
        setSearchState((previous) => ({ phase: 'loading', data: previous.data, error: null }))
        try {
          const data = await management.actions.searchProviderStatus()
          if (alive.current) setSearchState({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
        } catch (failure) {
          if (alive.current) {
            setSearchState((previous) => ({
              phase: 'error', data: previous.data,
              error: searchFailure(failure),
            }))
          }
        }
      }, [management, t])
      React.useEffect(() => { void loadSearch() }, [loadSearch])
      const data = searchState.data
      const providers = Array.isArray(data?.providers) ? data.providers : []
      const configured = data?.configured
      const selected = typeof configured === 'string' ? configured : ''
      const chooseSearch = async (event) => {
        const provider = typeof event.target.value === 'string' ? event.target.value : ''
        if (pending || typeof management?.actions?.searchProviderSet !== 'function') return
        setPending(true)
        setNotice(null)
        try {
          const next = await management.actions.searchProviderSet(provider)
          if (alive.current) {
            setSearchState({ phase: 'ready', data: next !== null && typeof next === 'object' ? next : null, error: null })
            setNotice(t.onboardingPrefSearchSaved)
          }
        } catch (failure) {
          if (alive.current) {
            setSearchState((previous) => ({
              phase: 'error', data: previous.data,
              error: searchFailure(failure),
            }))
          }
        } finally {
          if (alive.current) setPending(false)
        }
      }
      const providerName = (entry) => {
        if (entry?.id === 'commandcode') return t.searchProviderCommandCode
        if (entry?.id === 'deepseek-search-api') return t.searchProviderDeepseekApi
        if (entry?.id === 'deepseek-official') return t.searchProviderDeepseekOfficial
        return typeof entry?.title === 'string' && entry.title.trim() !== '' ? entry.title : String(entry?.id ?? '')
      }
      const searchMessage = searchState.error !== null
        ? searchState.error
        : notice !== null
          ? notice
          : searchState.phase === 'loading'
            ? t.onboardingPrefSearchLoading
            : null
      const needsMissing = typeof selected === 'string' && selected !== ''
        && !providers.some((entry) => entry?.id === selected)
      return h('div', { className: 'ccg-settingBlock', 'data-ccg-search-provider': true },
        h('select', {
          className: 'ccg-settingSelect', 'aria-label': t.onboardingPrefSearch,
          'data-ccg-search-provider-select': true,
          value: selected, disabled: pending || searchState.phase === 'loading',
          onChange: (event) => { void chooseSearch(event) },
        },
        h('option', { value: '' }, t.searchProviderAuto),
        needsMissing ? h('option', { value: selected }, selected) : null,
        ...providers.map((entry) => {
          const unavailable = entry?.id !== 'commandcode' && entry?.available === false
          const suffix = unavailable ? ` · ${t.searchProviderUnavailable}` : ''
          return h('option', {
            key: entry?.id ?? '', value: entry?.id ?? '',
            disabled: unavailable,
          }, `${providerName(entry)}${suffix}`)
        })),
        searchMessage === null
          ? null
          : h('p', {
            className: searchState.error !== null ? 'ccg-error' : 'ccg-hint',
            role: searchState.error !== null ? 'alert' : undefined,
            'data-ccg-search-provider-hint': true,
          }, searchMessage))
    }

    /**
     * Edit DSH's official shared auxiliary-model row from this settings page.
     * The host bridge validates the value and writes the same `auxiliary-model`
     * entry that DSH Settings → Models exposes, so titles, timeline reports and
     * other auxiliary tasks switch together without leaving Command Code.
     */
    function AuxiliaryModelSetting(props) {
      const t = props.t
      const management = props.management
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: null })
      const [pending, setPending] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const alive = React.useRef(true)
      React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      const load = React.useCallback(async () => {
        if (typeof management?.actions?.auxiliaryModelStatus !== 'function') {
          setState({ phase: 'ready', data: { available: false, reason: 'unavailable' }, error: null })
          return
        }
        setState((previous) => ({ phase: 'loading', data: previous.data, error: null }))
        try {
          const data = await management.actions.auxiliaryModelStatus()
          if (alive.current) setState({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
        } catch (failure) {
          if (alive.current) setState({ phase: 'ready', data: null, error: failure instanceof Error ? failure.message : String(failure) })
        }
      }, [management])
      React.useEffect(() => { void load() }, [load])
      const data = state.data
      const available = data?.available === true
      const writable = data?.writable !== false
      const encode = (value) => typeof value === 'string' ? value : `${value.provider}\u0001${value.model}`
      const current = available ? data.current : 'automatic'
      const currentValue = encode(current)
      const candidates = available && Array.isArray(data.models) ? data.models : []
      const target = available && typeof data.provider === 'string' ? data.provider : ''
      const targetOf = (model) => ({ provider: target, model: model.id })
      const hasCurrent = current === 'automatic'
        || candidates.some((model) => target === current.provider && model.id === current.model)
      const choose = async (event) => {
        const raw = event.target.value
        if (pending || typeof management?.actions?.auxiliaryModelSet !== 'function') return
        const separator = raw.indexOf('\u0001')
        const next = raw === 'automatic' ? 'automatic'
          : separator > 0 ? { provider: raw.slice(0, separator), model: raw.slice(separator + 1) }
            : undefined
        if (next === undefined) return
        setPending(true)
        setNotice(null)
        try {
          const updated = await management.actions.auxiliaryModelSet(next)
          if (alive.current) {
            setState({ phase: 'ready', data: updated !== null && typeof updated === 'object' ? updated : null, error: null })
            setNotice(t.auxiliarySaved)
          }
        } catch (failure) {
          if (alive.current) setNotice(failure instanceof Error ? failure.message : String(failure))
        } finally {
          if (alive.current) setPending(false)
        }
      }
      if (!available) {
        return h('div', { className: 'ccg-settingBlock', 'data-ccg-auxiliary-model': 'unavailable' },
          h('p', { className: 'ccg-hint' }, state.phase === 'loading' ? t.auxiliaryLoading : t.auxiliaryUnavailable))
      }
      const message = state.error ?? notice ?? (writable ? null : t.settingsReadOnly)
      return h('div', { className: 'ccg-settingBlock', 'data-ccg-auxiliary-model': 'available' },
        h('label', { className: 'ccg-settingLabel' },
          h('span', null, t.auxiliaryModelLabel),
          h('select', {
            className: 'ccg-settingSelect', 'aria-label': t.auxiliaryModelLabel,
            value: currentValue, disabled: pending || !writable || state.phase === 'loading',
            onChange: (event) => { void choose(event) },
          },
          h('option', { value: 'automatic' }, t.auxiliaryAuto),
          ...candidates.map((model) => {
            const value = targetOf(model)
            return h('option', { key: encode(value), value: encode(value) },
              `${model.name ?? model.id} · ${target}`)
          }),
          !hasCurrent && current !== 'automatic'
            ? h('option', { value: currentValue }, `${current.model} · ${current.provider}`)
            : null)),
        message === null
          ? null
          : h('p', {
            className: state.error !== null || (notice !== null && notice !== t.auxiliarySaved) ? 'ccg-error' : 'ccg-hint',
            role: notice !== null && notice !== t.auxiliarySaved ? 'alert' : undefined,
            'data-ccg-auxiliary-model-hint': true,
          }, message))
    }

    /**
     * Inline, action-driven setup card on Overview. Each row completes a real
     * step — connect, publish, choose a default model — instead of describing
     * where the reader should go.
     */
    function SetupGuide(props) {
      const t = props.t
      const actions = props.actions ?? {}
      const management = props.management
      const [modelState, setModelState] = React.useState({ phase: 'loading', data: null, error: null })
      const [selecting, setSelecting] = React.useState(false)
      const [actionError, setActionError] = React.useState(null)
      const alive = React.useRef(true)
      React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
      const hasKey = props.hasKey === true
      const syncing = props.syncing === true
      const models = Number.isFinite(props.modelsFound) ? props.modelsFound : 0
      const catalog = Number.isFinite(props.catalogCount) ? props.catalogCount : 0
      const planInfo = PLANS.find((entry) => entry.value === props.plan)
      const plan = planInfo?.title ?? (typeof props.plan === 'string' && props.plan !== '' ? props.plan : 'GOAT')
      const accountName = typeof props.usage?.account?.userName === 'string' && props.usage.account.userName !== ''
        ? props.usage.account.userName
        : null
      const keySource = props.status?.keySource === 'environment' ? t.setupSourceEnvironment : t.setupSourceCredential
      const loadModelStatus = React.useCallback(async () => {
        if (typeof management?.actions?.defaultModelStatus !== 'function') {
          setModelState({ phase: 'ready', data: { available: false, selected: false, current: null, recommended: null, selectedName: null }, error: null })
          return
        }
        setModelState((previous) => ({ phase: 'loading', data: previous.data, error: null }))
        try {
          const data = await management.actions.defaultModelStatus()
          if (alive.current) setModelState({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
        } catch (failure) {
          if (alive.current) {
            setModelState({
              phase: 'ready', data: null,
              error: /unknown management action/i.test(failure instanceof Error ? failure.message : String(failure))
                ? t.setupModelUnavailable
                : failure instanceof Error ? failure.message : String(failure),
            })
          }
        }
      }, [management, t])
      React.useEffect(() => { void loadModelStatus() }, [loadModelStatus, hasKey, models])
      const modelData = modelState.data
      const modelSelected = modelData?.selected === true
      const modelRecommended = modelData?.recommended ?? null
      const modelReady = hasKey && models > 0
      const modelAvailable = modelData?.available === true && modelRecommended !== null
      // Only a host that explicitly lacks agentDefaultModel (or reports the
      // official section unavailable) may skip this optional step. A transient
      // read failure must stay visible and retryable instead of pretending the
      // whole checklist is ready and persisting onboardingCompleted.
      const modelUnsupported = modelState.phase === 'ready'
        && (modelState.error === t.setupModelUnavailable || modelData?.available === false)
      const modelLoadFailed = modelState.phase === 'ready' && modelData === null
        && modelState.error !== null && !modelUnsupported
      const modelStepDone = modelReady && (modelSelected || modelUnsupported)
      const allDone = modelStepDone
      const completed = (hasKey ? 1 : 0) + (models > 0 ? 1 : 0) + (modelStepDone ? 1 : 0)
      const publish = async () => {
        if (!hasKey || syncing || typeof actions.sync !== 'function') return
        setActionError(null)
        try { await actions.sync() } catch (failure) {
          setActionError(failure instanceof Error ? failure.message : String(failure))
        }
      }
      const selectModel = async () => {
        if (!modelReady || selecting || !modelAvailable || typeof management?.actions?.defaultModelSelect !== 'function') return
        setActionError(null)
        setSelecting(true)
        try {
          const updated = await management.actions.defaultModelSelect()
          if (alive.current) setModelState({ phase: 'ready', data: updated !== null && typeof updated === 'object' ? updated : null, error: null })
        } catch (failure) {
          if (alive.current) {
            const raw = failure instanceof Error ? failure.message : String(failure)
            const code = typeof failure?.code === 'string' ? failure.code : ''
            setActionError(code === 'default-model-unavailable' || /default model settings are not available/i.test(raw)
              ? t.setupModelUnavailable
              : raw || t.setupError)
          }
        } finally {
          if (alive.current) setSelecting(false)
        }
      }
      const later = () => { if (typeof props.onLater === 'function') props.onLater() }
      const finish = () => { if (typeof props.onFinish === 'function') props.onFinish() }
      const failure = actionError ?? props.syncError ?? (modelState.error === t.setupModelUnavailable ? null : modelState.error) ?? null
      if (allDone && props.onboardingCompleted !== true) {
        return h('section', { className: 'ccg-card ccg-setup ccg-setupReady', 'data-ccg-onboarding': true, 'data-ccg-setup': 'ready' },
          h('div', { className: 'ccg-setupHead' },
            h('h3', { className: 'ccg-cardTitle' }, t.setupReady),
            h(Button, { variant: 'primary', onClick: finish }, t.setupFinish)))
      }
      const stepClass = (done, active) => done ? 'done' : active ? 'active' : 'pending'
      const step1 = stepClass(hasKey, !hasKey)
      const step2 = stepClass(hasKey && models > 0, hasKey && models === 0)
      const step3 = stepClass(modelStepDone, modelReady && !modelSelected && !modelUnsupported)
      const stepIcon = (done, icon) => h('span', { className: 'ccg-stepIcon', 'aria-hidden': 'true' },
        done ? h(IconCheck, { size: 22 }) : icon)
      const modelDescription = modelSelected
        ? t.setupSelectedMeta(modelData?.selectedName ?? modelData?.current?.model ?? '')
        : modelUnsupported
          ? t.setupModelUnavailable
          : modelLoadFailed
            ? t.setupModelError
            : modelRecommended
              ? t.setupSelectRecommended(modelRecommended.name ?? modelRecommended.model)
              : modelState.phase === 'ready'
                ? t.setupNoModel
                : t.setupSelectMeta
      return h('section', { className: 'ccg-card ccg-setup', 'data-ccg-onboarding': true, 'data-ccg-setup': 'steps' },
        h('div', { className: 'ccg-setupHead' },
          h('h3', { className: 'ccg-cardTitle' }, t.setupTitle),
          h(Tag, { tone: 'success', className: 'ccg-tagIcon' }, [
            h(IconCheck, { key: 'icon', size: 14 }),
            t.setupProgress(completed, 3),
          ])),
        h('p', { className: 'ccg-setupSub' }, t.setupSubtitle),
        h('div', { className: 'ccg-steps' },
          h('div', { className: `ccg-step ccg-step-${step1}`, 'data-ccg-setup-step': 'account' },
            stepIcon(hasKey, h(IconKey, { size: 22 })),
            h('div', { className: 'ccg-stepBody' },
              h('h4', { className: 'ccg-stepTitle' }, hasKey ? t.setupAccountTitle : t.onboardingStep1Title),
              h('p', { className: 'ccg-stepDesc' }, hasKey
                ? t.setupAccountMeta(accountName, plan, keySource)
                : t.onboardingStep1Body)),
            hasKey
              ? h('div', { className: 'ccg-stepActions' },
                h(Button, { variant: 'outline', onClick: () => { if (typeof props.onChangeAccount === 'function') props.onChangeAccount() } }, t.setupChangeAccount))
              : null),
          !hasKey
            ? h(OnboardingAccountConnect, {
                t, actions, status: props.status, statusError: props.statusError,
                keyState: props.keyState, saving: props.saving === true, compact: true,
              })
            : null,
          h('div', { className: `ccg-step ccg-step-${step2}`, 'data-ccg-setup-step': 'publish' },
            stepIcon(hasKey && models > 0, h(IconUpload, { size: 22 })),
            h('div', { className: 'ccg-stepBody' },
              h('h4', { className: 'ccg-stepTitle' }, t.setupPublishTitle),
              h('p', { className: 'ccg-stepDesc' }, models > 0 ? t.setupPublishedMeta(models) : t.setupPublishMeta(plan, catalog))),
            hasKey && models === 0
              ? h('div', { className: 'ccg-stepActions' },
                h(Button, {
                  variant: 'primary', size: 'lg', icon: h(IconUpload, { size: 18 }),
                  busy: syncing, disabled: syncing,
                  onClick: () => { void publish() },
                }, syncing ? t.setupPublishing : t.setupPublishAction))
              : null),
          h('div', { className: `ccg-step ccg-step-${step3}`, 'data-ccg-setup-step': 'model' },
            stepIcon(modelStepDone, h(IconSparkles, { size: 22 })),
            h('div', { className: 'ccg-stepBody' },
              h('h4', { className: 'ccg-stepTitle' }, t.setupSelectTitle),
              h('p', { className: 'ccg-stepDesc' }, modelDescription)),
            modelReady && !modelSelected && !modelUnsupported
              ? h('div', { className: 'ccg-stepActions' },
                modelLoadFailed
                  ? h(Button, {
                    variant: 'outline', size: 'lg', disabled: selecting,
                    onClick: () => { void loadModelStatus() },
                  }, t.setupRetry)
                  : h(Button, {
                    variant: 'primary', size: 'lg', icon: h(IconSparkles, { size: 18 }),
                    busy: selecting, disabled: selecting || modelState.phase === 'loading' || !modelAvailable,
                    title: modelAvailable || modelState.phase === 'loading' ? undefined : t.setupNoModel,
                    onClick: () => { void selectModel() },
                  }, selecting ? t.setupSelecting : t.setupSelectAction))
              : null)),
        failure === null
          ? null
          : h('p', { className: 'ccg-error ccg-setupError', role: 'alert' }, failure),
        h('div', { className: 'ccg-setupFoot' },
          allDone
            ? h(Button, { variant: 'primary', onClick: finish }, t.setupFinish)
            : h(Button, { variant: 'outline', onClick: later }, t.setupLater)))
    }

    /**
     * Docked sidebar quota card modelled after the reference provider's
     * compact footer board: one header and three labelled tracks. It reads the
     * same controller snapshot as Settings and the full console, and relies on
     * the shared automatic refresh cadence (no manual refresh button).
     */
    /**
     * Ambient usage pill in DSH's public composer dock. The resting pill is a
     * quiet one-line reading; clicking opens a read-only usage-detail dialog in
     * the browser top layer (native Popover API). It answers "how much is used,
     * out of what, and when does it reset" from the same live report as the
     * other quota surfaces. It is not a style picker: style belongs solely to
     * Personalization. Unknown periods stay an em dash, never a fabricated
     * zero. While hidden the pill renders nothing and initiates no requests.
     */
    /**
     * The mini's second-level sheet answers the question the three percentages
     * cannot: how many typical turns the current model can still consume from
     * this account's remaining monthly credits. It uses the same quotaRate and
     * synthetic-turn basis as the Models page, and never turns missing data
     * into a confident zero.
     */
    function ComposerModelEstimateView(props) {
      const t = props.t
      const selection = props.selection
      const chosen = selection?.next ?? selection?.lastUsed
      const providerId = typeof chosen?.provider === 'string' ? chosen.provider : ''
      const modelId = typeof chosen?.model === 'string' ? chosen.model : ''
      const model = findQuotaModel(props.managementState?.data?.models, providerId, modelId)
      const quota = model?.quotaRate
      const modelName = typeof model?.name === 'string' && model.name !== '' ? model.name : modelId || undefined
      const rateText = quota !== undefined && Number.isFinite(quota.multiplier)
        ? formatQuotaMultiplier(quota.multiplier) : undefined
      const estimate = estimateRemainingTurns(props.monthly, quota)
      const quotaTitle = quota === undefined ? undefined
        : quota.kind === 'free' ? t.usageModelEstimateNoCharge
          : rateText === undefined ? undefined
            : t.modelQuotaRateTooltip(rateText,
                Number.isFinite(quota.monthlyValue) ? formatMoney(quota.monthlyValue) : '—',
                quota.isPeak === true,
                quota.peakMultiplier === undefined ? undefined : formatQuotaMultiplier(quota.peakMultiplier))
      let state
      let value
      let hint
      if (modelId === '') {
        state = 'unknown'; value = '—'; hint = t.usageModelEstimateUnknownModel
      } else if (quota === undefined) {
        state = 'unknown'; value = '—'; hint = t.usageModelEstimateUnknownRate
      } else if (estimate?.kind === 'free') {
        state = 'free'; value = t.usageModelEstimateNoChargeShort; hint = t.usageModelEstimateNoCharge
      } else if (estimate?.kind === 'turns') {
        state = 'known'
        value = estimate.turns === 0 ? t.usageModelEstimateZero
          : estimate.turns < 1 ? t.usageModelEstimateLessThanOne
            : t.usageModelEstimateTurns(formatCount(Math.floor(estimate.turns)))
        hint = t.usageModelEstimateBasis
      } else {
        state = 'unknown'; value = '—'; hint = t.usageModelEstimateUnknownMonthly
      }
      const estimateTitle = state === 'unknown' ? hint
        : state === 'free' ? t.usageModelEstimateNoCharge : t.usageModelEstimateBasis
      return h('section', {
        className: 'ccg-dockQuotaEstimate', 'aria-label': t.usageModelEstimate, title: estimateTitle,
        'data-ccg-composer-model-estimate': state, 'data-state': state,
      },
        h('div', { className: 'ccg-dockQuotaEstimateHead' },
          h('span', { className: 'ccg-dockQuotaEstimateLabel' }, t.usageModelEstimate),
          h('span', {
            className: 'ccg-dockQuotaEstimateRate', 'data-ccg-composer-model-rate': true, title: quotaTitle,
          }, rateText ?? '—')),
        h('div', { className: 'ccg-dockQuotaEstimateMain' },
          h('strong', { className: 'ccg-dockQuotaEstimateValue', 'data-ccg-composer-model-turns': true }, value),
          modelName === undefined ? null : h('span', {
            className: 'ccg-dockQuotaEstimateModel', 'data-ccg-composer-model-name': true, title: modelName,
          }, modelName)),
        state === 'unknown'
          ? h('p', { className: 'ccg-dockQuotaEstimateHint', 'data-ccg-composer-model-hint': true }, t.usageModelEstimateUnknownShort)
          : null)
    }

    /** `useProjection` is a host-provided hook, so only the live wrapper calls it. */
    function ComposerModelEstimateLive(props) {
      const selection = props.useProjection('modelSelection')
      return h(ComposerModelEstimateView, { ...props, selection })
    }

    function ComposerModelEstimate(props) {
      return typeof props.useProjection === 'function'
        ? h(ComposerModelEstimateLive, props)
        : h(ComposerModelEstimateView, props)
    }

    const COST_TTL = 15000
    const costCache = new Map()
    function costEntry(id) {
      let entry = costCache.get(id)
      if (!entry) costCache.set(id, entry = { report: null, inflight: null, last: 0, listeners: new Set() })
      return entry
    }
    function loadCost(id, min = 0) {
      const entry = costEntry(id)
      if (entry.inflight !== null) return entry.inflight
      if (min > 0 && entry.last !== 0 && Date.now() - entry.last < min) return Promise.resolve(entry.report)
      entry.inflight = callBridge('/session-usage', { sessionId: id }).then((report) => {
        entry.report = report && typeof report === 'object' ? report : null
      }, () => {}).then(() => {
        entry.inflight = null
        entry.last = Date.now()
        for (const listener of entry.listeners) listener()
      })
      return entry.inflight
    }
    function useCostReport(id, min) {
      const [, tick] = React.useState(0)
      React.useEffect(() => {
        if (id === '') return undefined
        const entry = costEntry(id)
        const listener = () => tick((value) => value + 1)
        entry.listeners.add(listener)
        void loadCost(id, min)
        return () => { entry.listeners.delete(listener) }
      }, [id, min])
      return id === '' ? null : costEntry(id).report
    }
    function costFigure(amount, partial, t) {
      if (!Number.isFinite(amount) || amount <= 0) return undefined
      const value = `≈ ${amount < 0.0001 ? '<$0.0001' : formatMoney(amount)}${partial ? '+' : ''}`
      const note = partial ? `${t.taskPricingPartial} · ${t.taskCostPartial}` : t.taskPricingEstimated
      return { value, partial, title: `${t.taskCost} ${value} · ${note}` }
    }
    function composerCost(report, t) {
      const totals = report?.totals, pricing = report?.pricing
      if (!totals || !pricing || (pricing.status !== 'estimated' && pricing.status !== 'partial')) return undefined
      const priced = Number.isFinite(pricing.pricedSamples) ? pricing.pricedSamples
        : Number.isFinite(totals.samples) && Number.isFinite(totals.unpricedSamples) ? totals.samples - totals.unpricedSamples : 1
      if (priced <= 0) return undefined
      const partial = pricing.status === 'partial' || totals.unpricedSamples > 0 || report.coverage?.complete === false
      return costFigure(totals.estimatedCostUsd, partial, t)
    }
    function turnCost(report, sid, turn, t) {
      const row = Number.isFinite(turn) && Array.isArray(report?.byTurn)
        ? report.byTurn.find((entry) => entry?.branchId === sid && entry.turn === turn) : undefined
      if (row === undefined) return undefined
      const samples = Number.isFinite(row.samples) ? row.samples : 1
      const unpriced = Number.isFinite(row.unpricedSamples) ? row.unpricedSamples : 0
      return samples <= 0 || unpriced >= samples ? undefined : costFigure(row.estimatedCostUsd, unpriced > 0, t)
    }
    function CostFigure(props) {
      const { readout } = props
      return h('span', {
        className: `ccg-dockQuota ${props.className}`, [props.attr]: readout.partial ? 'partial' : 'estimated', title: readout.title,
      }, h('span', { className: 'ccg-dockQuotaValue', 'aria-hidden': 'true' }, readout.value),
      h('span', { className: 'ccg-srOnly' }, readout.title))
    }
    function ComposerSessionCost(props) {
      const sid = typeof props.sessionId === 'string' ? props.sessionId : ''
      const report = useCostReport(sid, COST_TTL)
      const readout = sid === '' ? undefined : composerCost(report, props.t)
      return readout === undefined ? null : h(CostFigure, { className: 'ccg-dockCost', attr: 'data-ccg-composer-cost', readout })
    }
    function TurnTailSessionCost(props) {
      const sid = typeof props.sessionId === 'string' ? props.sessionId : ''
      const turn = typeof props.turn === 'number' ? props.turn : Number.isFinite(props.turn?.turn) ? props.turn.turn : undefined
      const report = useCostReport(turn === undefined ? '' : sid, 0)
      const readout = sid === '' || turn === undefined ? undefined : turnCost(report, sid, turn, props.t)
      return readout === undefined ? null : h(CostFigure, { className: 'ccg-turnCost', attr: 'data-ccg-turn-cost', readout })
    }

    function ComposerQuotaPill(props) {
      const t = props.t
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const status = state.status
      const actions = props.actions
      const visible = state.fields?.showComposerQuota !== false
      const managementState = useManagementSnapshot(props.management)
      const peak = managementPeak(managementState)
      const [open, setOpen] = React.useState(false)
      const rootRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const panelRef = React.useRef(null)
      const idBase = domUid(React.useId())
      const panelId = `${idBase}-composer-quota-details`
      const titleId = `${idBase}-composer-quota-title`
      React.useEffect(() => {
        if (visible && typeof actions.refreshStatus === 'function') void actions.refreshStatus()
      }, [visible, actions])
      React.useEffect(() => {
        if (visible && status?.hasKey === true && typeof actions.refreshUsage === 'function') void actions.refreshUsage({ ifFresh: true })
      }, [visible, status?.hasKey, actions])
      React.useEffect(() => {
        if (!visible && open) setOpen(false)
      }, [visible, open])
      React.useEffect(() => {
        if (!open || !visible) return undefined
        const panel = panelRef.current
        if (panel === null) return undefined
        if (typeof panel.showPopover === 'function' && !panel.matches?.(':popover-open')) {
          try { panel.showPopover() } catch { /* Chromium without popovers keeps the inline fallback */ }
        }
        const place = () => {
          const trigger = triggerRef.current
          const surface = panelRef.current
          if (!trigger || !surface) return
          const rect = trigger.getBoundingClientRect()
          const viewportWidth = Number.isFinite(window?.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 1280
          const viewportHeight = Number.isFinite(window?.innerHeight) && window.innerHeight > 0 ? window.innerHeight : 800
          const width = surface.offsetWidth > 0 ? surface.offsetWidth : 360
          const height = surface.offsetHeight > 0 ? surface.offsetHeight : 300
          const gap = 8
          const inset = 12
          const above = Math.max(rect.top - gap - inset, 0)
          const below = Math.max(viewportHeight - rect.bottom - gap - inset, 0)
          surface.style.left = `${Math.max(inset, Math.min(rect.left, viewportWidth - width - inset))}px`
          surface.style.right = 'auto'
          if (height <= above || above >= below) {
            surface.style.top = 'auto'
            surface.style.bottom = `${Math.max(inset, viewportHeight - rect.top + gap)}px`
            surface.style.maxHeight = `${Math.max(above, 160)}px`
          } else {
            surface.style.bottom = 'auto'
            surface.style.top = `${Math.max(inset, Math.min(rect.bottom + gap, viewportHeight - height - inset))}px`
            surface.style.maxHeight = `${Math.max(below, 160)}px`
          }
        }
        place()
        const onPointerDown = (event) => {
          if (rootRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return
          setOpen(false)
        }
        const onClick = (event) => {
          if (rootRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return
          setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          setOpen(false)
          triggerRef.current?.focus?.()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('click', onClick, true)
        document.addEventListener('keydown', onKeyDown)
        window?.addEventListener?.('resize', place)
        window?.addEventListener?.('scroll', place, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('click', onClick, true)
          document.removeEventListener('keydown', onKeyDown)
          window?.removeEventListener?.('resize', place)
          window?.removeEventListener?.('scroll', place, true)
          if (typeof panel.hidePopover === 'function' && panel.matches?.(':popover-open')) {
            try { panel.hidePopover() } catch { /* already dismissed by the browser */ }
          }
        }
      }, [open, visible])
      const report = state.usage.report !== undefined && state.usage.report !== null && typeof state.usage.report === 'object' ? state.usage.report : undefined
      if (!visible || status === undefined || status === null || status.hasKey !== true || report === undefined) return null
      const credits = report.credits !== null && typeof report.credits === 'object' ? report.credits : undefined
      const monthly = report.monthly !== null && typeof report.monthly === 'object' ? report.monthly : undefined
      const five = percentOf(credits?.fiveHour)
      const week = percentOf(credits?.weekly)
      const month = monthly?.known === true && Number.isFinite(monthly.usedPercent) ? monthly.usedPercent : undefined
      const shown = (value) => Number.isFinite(value) ? formatPercent(value) : '—'
      const full = t.dockUsageAria(shown(five), shown(week), shown(month))
      const style = resolveComposerQuotaStyle(state.fields?.composerQuotaStyle)
      const onTriggerKeyDown = (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        if (open) panelRef.current?.focus?.()
        else {
          setOpen(true)
          setTimeout(() => panelRef.current?.focus?.(), 0)
        }
      }
      const windowHasData = (window) => window !== null && typeof window === 'object'
        && (Number.isFinite(window.used) || Number.isFinite(window.cap) || Number.isFinite(window.resetAt) || window.exceeded === true)
      const windowDetail = (window) => {
        if (!windowHasData(window)) return t.usageWindowUnknown
        const usedKnown = window.usedKnown === true || (window.usedKnown === undefined && Number.isFinite(window.used))
        const capKnown = window.capKnown === true || (window.capKnown === undefined && Number.isFinite(window.cap))
        if (usedKnown && capKnown) return t.usageWindowDetail(t.credits(formatCredits(window.used)), t.credits(formatCredits(window.cap)))
        if (usedKnown) return t.usageWindowUsedOnly(t.credits(formatCredits(window.used)))
        if (capKnown) return t.usageWindowCapOnly(t.credits(formatCredits(window.cap)))
        return t.usageWindowUnknown
      }
      const monthlyKnown = monthly?.known === true && Number.isFinite(monthly.usedPercent)
      const monthlyParts = monthlyKnown
        ? [
            Number.isFinite(monthly.remaining) && Number.isFinite(monthly.used)
              ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used))) : undefined,
            Number.isFinite(monthly.cap) ? t.usageMonthlyCap(t.credits(formatCredits(monthly.cap))) : undefined,
          ].filter((part) => typeof part === 'string' && part !== '') : []
      const monthlyDetail = monthlyKnown ? monthlyParts.join(' · ') : monthly === undefined ? t.usageMonthlyUnknown : monthlyUnknownLabel(t, monthly)
      const detailItems = [
        ...['fiveHour', 'weekly'].map((key, index) => {
          const window = credits?.[key]
          return {
            key,
            label: index === 0 ? t.usageFiveHour : t.usageWeekly,
            percent: percentOf(window), window, detail: windowDetail(window),
          }
        }),
        {
          key: 'monthly', label: t.usageCreditsMonthly,
          percent: monthlyKnown ? monthly.usedPercent : undefined, window: monthly, detail: monthlyDetail,
        },
      ].map((item) => {
        const known = Number.isFinite(item.percent)
        const clamped = known ? Math.min(Math.max(item.percent, 0), 100) : 0
        const exceeded = item.window?.exceeded === true || (known && item.percent >= 100)
        const resetSeconds = known ? secondsUntil(item.window?.resetAt) : undefined
        return {
          ...item, known, clamped, exceeded,
          display: known ? t.usagePercentUsed(formatPercent(clamped)) : '—',
          resetText: resetSeconds === undefined ? undefined : t.usageResets(formatDuration(resetSeconds)),
        }
      })
      const fetchedMs = typeof report?.fetchedAt === 'string' ? Date.parse(report.fetchedAt) : NaN
      const fetchedKnown = Number.isFinite(fetchedMs)
      const fetchedLabel = fetchedKnown
        ? new Date(fetchedMs).toLocaleString(t.lang === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : null
      const fetchedStale = fetchedKnown && (state.usage.phase === 'error' || Date.now() - fetchedMs > USAGE_REFRESH_MS * 2)
      const busy = state.usage.phase === 'loading'
      const plan = report.plan !== undefined && report.plan !== null && typeof report.plan === 'object' ? report.plan : undefined
      const planConfirmed = plan !== undefined && plan.activePlanKnown !== false && plan.tierKnown !== false && plan.source !== 'credits'
      const refreshUsage = () => { if (!busy && typeof actions.refreshUsage === 'function') void actions.refreshUsage() }
      const detailRow = (item) => h('div', {
        key: item.key, className: 'ccg-dockQuotaDetail', role: 'group', 'aria-label': item.label,
        'data-ccg-composer-detail-window': item.key, 'data-known': item.known,
      },
        h('div', { className: 'ccg-dockQuotaDetailTop' },
          h('span', { className: 'ccg-dockQuotaDetailLabel' },
            h('span', { className: `ccg-dockQuotaDetailDot ccg-dockQuotaDetailDot--${item.key}`, 'aria-hidden': 'true' }),
            item.label),
          h('span', {
            className: `ccg-dockQuotaDetailPercent${item.known ? '' : ' ccg-dockQuotaDetailPercentUnknown'}${item.exceeded ? ' ccg-dockQuotaDetailPercentOver' : ''}`,
            'data-ccg-composer-detail-percent': item.key,
          }, item.display, item.exceeded ? ` · ${t.usageExceeded}` : null)),
        h('div', {
          className: 'ccg-dockQuotaDetailTrack', role: 'progressbar', 'aria-label': item.label,
          'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': item.known ? Math.round(item.clamped) : undefined,
          'aria-valuetext': item.known
            ? [item.display, item.detail, item.resetText, item.exceeded ? t.usageExceeded : undefined].filter(Boolean).join(' · ')
            : t.usagePercentUnknown,
        }, h('span', {
          className: `ccg-dockQuotaDetailFill ccg-dockQuotaDetailFill--${item.key}${item.exceeded ? ' ccg-dockQuotaDetailFillOver' : ''}`,
          style: { width: item.known && item.clamped > 0 ? `max(${item.clamped}%, 4px)` : '0%' }, 'aria-hidden': 'true',
        })),
        h('div', { className: 'ccg-dockQuotaDetailMeta' },
          h('span', { className: 'ccg-dockQuotaDetailAmount', 'data-ccg-composer-detail-amount': item.key }, item.detail),
          item.resetText === undefined ? null : h('span', { className: 'ccg-dockQuotaDetailReset', 'data-ccg-composer-detail-reset': item.key }, item.resetText)))
      return h('span', { className: 'ccg-dockQuotaRoot', ref: rootRef, 'data-ccg-composer-quota-root': true },
        h('button', {
          type: 'button', ref: triggerRef,
          className: `ccg-dockQuota ccg-dockQuota--${style}`, 'data-ccg-composer-quota': true, 'data-ccg-composer-quota-style': style,
          title: open ? undefined : full, 'aria-label': full,
          'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? panelId : undefined,
          onClick: () => { setOpen((value) => !value) },
          onKeyDown: onTriggerKeyDown,
        }, ...ComposerQuotaReading({ t, style, five, week, month }),
        peak === undefined ? null : h(WidgetPeakBadge, { peak, t, variant: 'mini' })),
        open ? h('div', {
          ref: panelRef, id: panelId, role: 'dialog', 'aria-labelledby': titleId, tabIndex: -1,
          className: 'ccg-dockQuotaDetails', popover: 'auto', 'data-open': 'true', 'data-ccg-composer-quota-details': true,
        },
          h('div', { className: 'ccg-dockQuotaDetailsHead' },
            h('span', { className: 'ccg-dockQuotaDetailsMark', 'aria-hidden': 'true' }, h(CommandCodeMark, { size: 18 })),
            h('div', { className: 'ccg-dockQuotaDetailsHeading' },
              h('strong', { className: 'ccg-dockQuotaDetailsTitle', id: titleId }, t.composerDetailsTitle),
              planConfirmed && typeof plan.name === 'string' && plan.name !== ''
                ? h('span', { className: 'ccg-dockQuotaDetailsPlan' }, plan.name) : null),
            h('button', {
              type: 'button', className: 'ccg-dockQuotaDetailsRefresh', disabled: busy,
              'aria-busy': busy ? 'true' : undefined, onClick: refreshUsage,
            }, busy ? t.usageLoading : t.usageRefresh)),
          state.usage.error === undefined || state.usage.error === null
            ? null : h('p', { className: 'ccg-dockQuotaDetailsError', role: 'alert' }, `${t.usageFailed}: ${state.usage.error}`),
          h('div', { className: 'ccg-dockQuotaDetailsList', 'aria-busy': busy ? 'true' : undefined },
            ...detailItems.map(detailRow)),
          h(ComposerModelEstimate, { t, monthly, managementState, useProjection: props.useProjection }),
          fetchedLabel === null ? null : h('p', { className: 'ccg-dockQuotaDetailsUpdated', 'data-ccg-composer-detail-updated': fetchedStale ? 'stale' : 'fresh' },
            t.usageUpdatedAt(fetchedLabel), fetchedStale ? ` · ${t.usageStale}` : null))
        : null)
    }

    function SidebarQuotaWidget(props) {
      const t = props.t
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const status = state.status
      const actions = props.actions
      const visible = state.fields?.showSidebarQuota !== false
      const peak = useManagementPeak(props.management)
      React.useEffect(() => {
        if (visible && typeof actions.refreshStatus === 'function') void actions.refreshStatus()
      }, [visible, actions])
      React.useEffect(() => {
        if (visible && props.wide === true && status?.hasKey === true && typeof actions.refreshUsage === 'function') void actions.refreshUsage({ ifFresh: true })
      }, [visible, props.wide, status?.hasKey, actions])
      const report = state.usage.report !== undefined && state.usage.report !== null && typeof state.usage.report === 'object' ? state.usage.report : undefined
      const busy = state.usage.phase === 'loading'
      const delayed = useDelayedBusy(props.wide === true && busy && report === undefined, 400)
      // The Go-subscription consent host lives beside the quota card rather
      // than in a management tab, so detection can prompt from any surface.
      // It renders its own fixed overlay and returns null when no consent is
      // needed; hiding the quota card or collapsing the sidebar must not
      // suppress the prompt.
      const prompt = h(GoCompatPromptHost, { t, actions, management: props.management, store: props.store })
      if (!visible) return prompt
      if (props.wide !== true) {
        return h(React.Fragment, null,
          prompt,
          h('span', { className: 'ccg-sideQuotaMini', 'data-ccg-sidebar-quota': 'mini', 'aria-hidden': 'true' }, h(CommandCodeMark, { size: props.size ?? 18 })))
      }
      if (status === undefined || status === null || status.hasKey !== true) return prompt
      const credits = report?.credits !== null && typeof report?.credits === 'object' ? report.credits : undefined
      const monthly = report?.monthly !== null && typeof report?.monthly === 'object' ? report.monthly : undefined
      const percentText = (percent) => Number.isFinite(percent) ? formatPercent(percent) : '—'
      const row = (key, label, ariaLabel, percent, title) => h('div', { className: 'ccg-sideQuotaRow', key, title: title ?? ariaLabel },
        h('span', { className: 'ccg-sideQuotaLabel' }, label),
        h('span', { className: 'ccg-sideQuotaTrack', role: 'progressbar', 'aria-label': ariaLabel, 'aria-valuemin': 0, 'aria-valuemax': 100,
          'aria-valuenow': Number.isFinite(percent) ? Math.round(percent) : undefined,
          'aria-valuetext': Number.isFinite(percent) ? percentText(percent) : t.usagePercentUnknown },
        h('span', { className: 'ccg-sideQuotaFill', style: { width: Number.isFinite(percent) ? `max(${Math.min(Math.max(percent, 0), 100)}%, 3px)` : '0%' }, 'aria-hidden': 'true' })),
        h('span', { className: 'ccg-sideQuotaPercent' }, busy && report === undefined ? '…' : percentText(percent)))
      const rowDetail = (win) => {
        if (win === null || typeof win !== 'object') return undefined
        const seconds = secondsUntil(win.resetAt)
        return seconds === undefined ? undefined : t.usageResets(formatDuration(seconds))
      }
      const monthlyPercent = monthly?.known === true && Number.isFinite(monthly.usedPercent) ? Math.min(Math.max(monthly.usedPercent, 0), 100) : undefined
      const plan = report?.plan?.name ?? report?.subscription?.title ?? (typeof status.plan === 'string' ? status.plan.toUpperCase() : '')
      const style = resolveSidebarQuotaStyle(state.fields?.sidebarQuotaStyle)
      const shownPercent = (percent) => busy && report === undefined ? '…' : percentText(percent)
      const clampedPercent = (percent) => Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) : 0
      const items = [
        { key: 'fiveHour', label: t.sidebarFiveHour, ariaLabel: t.usageFiveHour, percent: percentOf(credits?.fiveHour), title: rowDetail(credits?.fiveHour) },
        { key: 'weekly', label: t.sidebarWeekly, ariaLabel: t.usageWeekly, percent: percentOf(credits?.weekly), title: rowDetail(credits?.weekly) },
        {
          key: 'monthly', label: t.sidebarMonthly, ariaLabel: t.usageCreditsMonthly, percent: monthlyPercent,
          title: monthly?.known === true && Number.isFinite(monthly.remaining)
            ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used))) : undefined,
        },
      ]
      const progressAttrs = (item) => ({
        role: 'progressbar', 'aria-label': item.ariaLabel, 'aria-valuemin': 0, 'aria-valuemax': 100,
        'aria-valuenow': Number.isFinite(item.percent) ? Math.round(item.percent) : undefined,
        'aria-valuetext': Number.isFinite(item.percent) ? percentText(item.percent) : t.usagePercentUnknown,
      })
      const ringCircumference = 2 * Math.PI * 18
      const body = style === 'rings'
        ? h('div', { className: 'ccg-sideQuotaRings' },
          ...items.map((item) => {
            const known = Number.isFinite(item.percent)
            const percent = clampedPercent(item.percent)
            return h('div', { key: item.key, className: 'ccg-sideQuotaRing', title: item.title ?? item.ariaLabel },
              h('div', { className: `ccg-sideQuotaRingDial${known ? '' : ' ccg-sideQuotaRingUnknown'}`, ...progressAttrs(item) },
                h('svg', { viewBox: '0 0 44 44', width: 44, height: 44, 'aria-hidden': 'true', focusable: 'false' },
                  h('circle', { className: 'ccg-sideQuotaRingTrack', cx: 22, cy: 22, r: 18, fill: 'none' }),
                  known ? h('circle', {
                    className: 'ccg-sideQuotaRingArc', cx: 22, cy: 22, r: 18, fill: 'none', transform: 'rotate(-90 22 22)',
                    style: { strokeDasharray: `${ringCircumference} ${ringCircumference}`, strokeDashoffset: `${ringCircumference * (1 - percent / 100)}` },
                  }) : null),
                h('span', { className: 'ccg-sideQuotaRingValue' }, shownPercent(item.percent))),
              h('span', { className: 'ccg-sideQuotaRingLabel' }, item.label))
          }))
        : style === 'columns'
          ? h('div', { className: 'ccg-sideQuotaColumns' },
            ...items.map((item) => {
              const known = Number.isFinite(item.percent)
              const percent = clampedPercent(item.percent)
              return h('div', { key: item.key, className: 'ccg-sideQuotaColumn', title: item.title ?? item.ariaLabel },
                h('span', { className: 'ccg-sideQuotaColLabel' }, item.label),
                h('span', { className: 'ccg-sideQuotaColValue' }, shownPercent(item.percent)),
                h('span', { className: 'ccg-sideQuotaColTrack', ...progressAttrs(item) },
                  h('span', {
                    className: 'ccg-sideQuotaColFill', 'aria-hidden': 'true',
                    style: { width: known && percent > 0 ? `max(${percent}%, 2px)` : '0%' },
                  })))
            }))
          : h('div', { className: 'ccg-sideQuotaRows' },
            row('fiveHour', t.sidebarFiveHour, t.usageFiveHour, percentOf(credits?.fiveHour), rowDetail(credits?.fiveHour)),
            row('weekly', t.sidebarWeekly, t.usageWeekly, percentOf(credits?.weekly), rowDetail(credits?.weekly)),
            row('monthly', t.sidebarMonthly, t.usageCreditsMonthly, monthlyPercent,
              monthly?.known === true && Number.isFinite(monthly.remaining) ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used))) : undefined))
      return h(React.Fragment, null, prompt, h('section', {
        className: `ccg-sideQuota ccg-sideQuotaStyled-${style}`, 'data-ccg-sidebar-quota': 'full',
        'data-ccg-sidebar-quota-style': style, 'aria-label': t.quotaGlanceTitle,
        'aria-busy': busy ? 'true' : undefined,
      },
        h('header', { className: 'ccg-sideQuotaHead' },
          h('span', { className: 'ccg-sideQuotaBrand' }, h(CommandCodeMark, { size: 17 }), h('strong', null, 'Command Code')),
          plan === '' ? null : h('span', { className: 'ccg-sideQuotaPlan' }, plan),
          peak === undefined ? null : h(WidgetPeakBadge, { peak, t, variant: 'sidebar' })),
        report === undefined
          ? (busy
            ? (delayed
              ? h('div', { className: 'ccg-sideQuotaSkeleton', 'aria-hidden': 'true' }, h('span', null), h('span', null), h('span', null))
              : null)
            : h(QuotaEmptyState, { t, onRetry: () => { void actions.refreshUsage() } }))
          : body,
        state.usage.error === undefined || state.usage.error === null ? null : h('p', { className: 'ccg-sideQuotaError', role: 'alert', title: state.usage.error }, t.usageFailed)))
    }

    /** Entry appended to the composer model menu; opens the quota pane above. */
    function ModelQuotaMenuButton(props) {
      const t = props.t
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      if (state.status?.hasKey !== true) return null
      return h('button', {
        type: 'button', role: 'menuitem', className: 'ccg-menuItem',
        'data-ccg-quota-menu': true,
        'data-model-menu-pane': props.paneKey,
        disabled: props.locked === true,
        onClick: () => { if (typeof props.openPane === 'function') props.openPane({ key: props.paneKey, title: t.quotaPaneTitle }) },
      },
        h('span', { className: 'ccg-menuItemIcon', 'aria-hidden': 'true' }, h(CommandCodeMark, { size: 16 })),
        h('span', null, t.quotaMenuEntry))
    }

    /** Read-only quota summary shown inside the composer model menu. */
    function ModelQuotaPane(props) {
      const t = props.t
      const state = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      React.useEffect(() => { if (typeof props.actions.refreshUsage === 'function') void props.actions.refreshUsage({ ifFresh: true }) }, [props.actions])
      const usage = state.usage
      const report = usage.report !== undefined && usage.report !== null && typeof usage.report === 'object' ? usage.report : undefined
      const busy = usage.phase === 'loading'
      return h('div', {
        className: 'ccg-menuPane', 'data-ccg-quota-pane': true,
        'aria-busy': busy ? 'true' : undefined,
      },
        h('div', { className: 'ccg-row' },
          h('strong', null, t.quotaPaneTitle),
          h('span', { className: 'ccg-spacer' }),
          h(Button, {
            variant: 'outline', size: 'sm', autoFocus: true,
            disabled: busy, 'aria-busy': busy ? 'true' : undefined,
            onClick: () => { void props.actions.refreshUsage() },
          }, busy ? t.usageLoading : t.usageRefresh)),
        usage.error === undefined || usage.error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, `${t.usageFailed}: ${usage.error}`),
        Number.isFinite(Date.parse(report?.fetchedAt)) && Date.now() - Date.parse(report.fetchedAt) > USAGE_REFRESH_MS * 2
          ? h(Tag, { tone: 'warning' }, t.usageStale) : null,
        h(QuotaGlance, {
          t, report, loading: busy, compact: true,
          onRetry: () => { void props.actions.refreshUsage() },
        }),
        props.sessionId ? h(SessionUsagePanel, { t, sessionId: props.sessionId }) : null)
    }

    /**
     * Current-task accounting from the host's read-only session projection.
     * The bridge returns numbers only; this component never sees prompts or
     * tool payloads. Missing usage, unpriced models and partial trees are
     * shown as gaps rather than as a complete-looking bill.
     */
    function SessionUsagePanel(props) {
      const t = props.t
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const [state, setState] = React.useState({ phase: 'idle', report: null, error: null })
      const [reload, setReload] = React.useState(0)
      const [days, setDays] = React.useState(30)
      const [rangeFrom, setRangeFrom] = React.useState('')
      const [rangeTo, setRangeTo] = React.useState('')
      React.useEffect(() => {
        if (sessionId === '') return undefined
        let live = true
        const controller = typeof AbortController === 'function' ? new AbortController() : undefined
        setState((previous) => ({ phase: 'loading', report: previous.report, error: null }))
        Promise.resolve(callBridge('/session-usage', { sessionId, includeMinuteBuckets: true }, controller?.signal)).then((report) => {
          if (live) setState({ phase: 'ready', report, error: null })
        }).catch((error) => {
          if (!live || controller?.signal.aborted === true) return
          setState((previous) => ({ phase: 'error', report: previous.report, error: error instanceof Error ? error.message : String(error) }))
        })
        return () => { live = false; controller?.abort() }
      }, [sessionId, reload])
      const currentReport = state.report !== null && typeof state.report === 'object' ? state.report : undefined
      const currentLoading = state.phase === 'loading'
      const delayed = useDelayedBusy(sessionId !== '' && currentLoading && currentReport === undefined, 400)
      if (sessionId === '') return null
      const report = currentReport
      const totals = report?.totals
      const loading = currentLoading
      const tokenValue = (value) => Number.isFinite(value) ? formatCount(value) : '—'
      const stat = (label, value, detail) => h('div', { className: 'ccg-stat' },
        h('span', { className: 'ccg-statLabel' }, label),
        h('span', { className: 'ccg-statValue' }, value),
        detail === undefined ? null : h('span', { className: 'ccg-statDetail' }, detail))
  const modelRows = Array.isArray(report?.byModel) ? report.byModel : []
  const branches = Array.isArray(report?.branches) ? report.branches : []
  const dayRows = Array.isArray(report?.byDay) ? report.byDay : []
  const hourRows = Array.isArray(report?.byHour) ? report.byHour : []
  const minuteRows = Array.isArray(report?.byMinute) ? report.byMinute : []
  const turnRows = Array.isArray(report?.byTurn) ? report.byTurn : []
  const rangeSummary = sessionUsageRangeSummary(dayRows, rangeFrom, rangeTo, report?.analytics?.byDay,
    { byModel: report?.byDayModel, byKind: report?.byDayKind, byTurn: report?.byDayTurn, byBranch: report?.byDayBranch })
  const rangeInvalid = rangeSummary !== undefined && rangeSummary !== null
    && typeof rangeSummary === 'object' && typeof rangeSummary.invalid === 'string' ? rangeSummary.invalid : undefined
  const rangeValid = rangeSummary !== undefined && rangeSummary !== null
    && typeof rangeSummary === 'object' && rangeInvalid === undefined ? rangeSummary : undefined
  const rangeActive = rangeFrom !== '' || rangeTo !== ''
  // A custom range computes its own 7/30/90-day windows from the selected UTC
  // calendar days. When a range is active but invalid/empty, never fall back
  // to the full-report window while it is on screen.
  const period = rangeActive
    ? (rangeValid !== undefined && rangeValid.days > 0
      ? (rangeValid.periods?.[days] ?? rangeValid.periods?.[String(days)]) : undefined)
    : report?.periods?.[String(days)] ?? report?.periods?.[days]
  const rangeAnalytics = rangeValid?.analytics
  const rangeSuccessRate = Number.isFinite(rangeAnalytics?.outcomes?.successRate)
    ? formatPercent(rangeAnalytics.outcomes.successRate * 100) : undefined
  const gaps = Array.isArray(report?.gaps) ? report.gaps : []
  const pricing = report?.pricing
  const pricingDate = pricing !== undefined && Number.isFinite(pricing.evidenceAt) ? new Date(pricing.evidenceAt) : undefined
  const pricingEvidenceDate = pricingDate !== undefined && !Number.isNaN(pricingDate.getTime())
    ? pricingDate.toISOString().slice(0, 10) : ''
  const analytics = report?.analytics !== null && typeof report?.analytics === 'object' ? report.analytics : undefined
  const outcomes = analytics?.outcomes
  const outcomeErrors = Array.isArray(analytics?.errors) ? analytics.errors : []
  const retries = analytics?.retries !== null && typeof analytics?.retries === 'object' ? analytics.retries : undefined
  const retryProviders = Array.isArray(retries?.byProvider) ? retries.byProvider : []
  const retryErrors = Array.isArray(retries?.byFailure) ? retries.byFailure : []
  const streamSpan = analytics?.streamSpan !== null && typeof analytics?.streamSpan === 'object' ? analytics.streamSpan : undefined
  const durationMs = (ms) => !Number.isFinite(ms) || ms < 0 ? '—'
    : ms < 1000 ? `${Math.round(ms)}ms` : formatDuration(Math.round(ms / 1000))
  const successRate = Number.isFinite(outcomes?.successRate) ? formatPercent(outcomes.successRate * 100) : undefined
  const hasAnalytics = (outcomes?.total ?? 0) > 0 || (retries?.scheduled ?? 0) > 0 || (retries?.started ?? 0) > 0
    || outcomeErrors.length > 0 || retryErrors.length > 0 || (streamSpan?.samples ?? 0) > 0
      const costKnown = (pricing?.status === 'estimated' || pricing?.status === 'partial') && Number.isFinite(totals?.estimatedCostUsd)
      const downloadCsvText = (csv, filename) => {
        if (typeof Blob !== 'function' || typeof URL === 'undefined'
          || typeof URL.createObjectURL !== 'function') return
        const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = filename
        anchor.style.display = 'none'
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 0)
      }
      const downloadCsv = () => {
        if (report === undefined) return
        downloadCsvText(sessionUsageCsv(report), `commandcode-session-usage-${sessionId}.csv`)
      }
      const downloadRangeCsv = () => {
        if (report === undefined || rangeValid === undefined || rangeValid.days === 0) return
        const derived = sessionUsageRangeReport(report, rangeFrom, rangeTo)
        if (derived === undefined) return
        const fromLabel = rangeValid.from === '' ? 'earliest' : rangeValid.from
        const toLabel = rangeValid.to === '' ? 'latest' : rangeValid.to
        downloadCsvText(sessionUsageCsv(derived),
          `commandcode-session-usage-${sessionId}-${fromLabel}_${toLabel}.csv`)
      }
      return h('section', {
        className: 'ccg-sessionUsage', 'data-ccg-session-usage': true, 'aria-label': t.taskUsageTitle,
        'aria-busy': loading ? 'true' : undefined,
      },
        h('div', { className: 'ccg-row' },
          h('strong', null, t.taskUsageTitle),
          report === undefined ? null : h(Tag, { tone: report.coverage?.complete === true ? 'success' : 'warning' },
            report.coverage?.complete === true ? t.taskUsageComplete : t.taskUsagePartial),
          h('span', { className: 'ccg-spacer' }),
          report === undefined ? null : h(Button, {
            variant: 'outline', size: 'sm', onClick: downloadCsv, 'data-ccg-session-usage-export': true,
          }, t.taskUsageExport),
          h(Button, { variant: 'outline', size: 'sm', disabled: loading, 'aria-busy': loading ? 'true' : undefined,
            onClick: () => setReload((value) => value + 1) }, loading ? t.usageLoading : t.taskUsageRefresh)),
        state.error === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, `${t.taskUsageFailed}: ${state.error}`),
        report === undefined
          ? (loading ? (delayed ? h(LoadingSkeleton, { lines: 3 }) : null) : null)
          : [
            h('div', { key: 'stats', className: 'ccg-statGrid' },
              stat(t.taskTokens, tokenValue(totals?.totalTokens), totals?.totalTokens === 0 ? undefined : t.taskUsageOutput(tokenValue(totals?.outputTokens))),
              stat(t.taskCost, costKnown ? `≈ ${formatMoney(totals.estimatedCostUsd)}` : `≈ ${t.taskCostUnavailable}`,
                pricing?.status === 'partial' ? t.taskCostPartial : undefined),
              stat(t.taskBranches, tokenValue(totals?.branches))),
            totals?.samples === 0 && gaps.length === 0 ? h('p', { key: 'empty', className: 'ccg-hint', role: 'status' }, t.taskUsageEmpty) : null,
            gaps.length === 0 ? null : h('ul', { key: 'gaps', className: 'ccg-diffList ccg-sessionGaps', role: 'status' },
              gaps.map((gap, index) => h('li', { key: `${gap.code}-${index}` }, t.taskGaps(gap.code)))),
            h('details', { key: 'details', className: 'ccg-modelDetails ccg-sessionDetail' },
              h('summary', null, t.taskUsageDetail),
              h('div', { className: 'ccg-sessionDetailBody' },
                h('div', { className: 'ccg-row', role: 'group', 'aria-label': t.taskUsageDetail },
                  ...SESSION_USAGE_WINDOWS.map((value) => h('button', {
                    key: value, type: 'button', className: 'ccg-pillBtn', 'aria-pressed': days === value ? 'true' : 'false',
                    onClick: () => setDays(value),
                  }, t.taskUsageRange(value)))),
                period === undefined ? null : h('div', {
                  className: 'ccg-sessionPeriod',
                  'data-ccg-session-period': rangeActive ? 'range' : 'report',
                },
                  h('span', null, `${t.taskTokens} ${tokenValue(period.totalTokens)}`),
                  costKnown && Number.isFinite(period.estimatedCostUsd) ? h('span', null, `≈ ${formatMoney(period.estimatedCostUsd)}`) : null,
                  h('span', { className: 'ccg-muted' }, `${t.taskUsageInput(tokenValue(period.inputTokens))} · ${t.taskUsageOutput(tokenValue(period.outputTokens))}`),
                  h('span', { className: 'ccg-muted' }, t.taskUsageCache(tokenValue(period.cacheReadTokens), tokenValue(period.cacheWriteTokens))),
                  rangeActive && typeof period.from === 'string' && typeof period.to === 'string'
                    ? h('span', { className: 'ccg-muted', 'data-ccg-session-range-period': true },
                      t.taskUsageRangePeriod(period.from, period.to)) : null),
                h('div', { className: 'ccg-sessionGroup', 'data-ccg-session-range': true },
                  h('strong', null, t.taskUsageDateFilter),
                  h('div', { className: 'ccg-row', role: 'group', 'aria-label': t.taskUsageDateFilter },
                    h('label', { className: 'ccg-modelField' },
                      h('span', { className: 'ccg-fieldLabel' }, t.taskUsageFrom),
                      h('input', {
                        className: 'ccg-fbInput ccg-numberInput', type: 'date', value: rangeFrom,
                        'aria-label': t.taskUsageFrom,
                        onChange: (event) => setRangeFrom(event.target.value),
                      })),
                    h('label', { className: 'ccg-modelField' },
                      h('span', { className: 'ccg-fieldLabel' }, t.taskUsageTo),
                      h('input', {
                        className: 'ccg-fbInput ccg-numberInput', type: 'date', value: rangeTo,
                        'aria-label': t.taskUsageTo,
                        onChange: (event) => setRangeTo(event.target.value),
                      })),
                    rangeFrom !== '' || rangeTo !== '' ? h(Button, {
                      variant: 'ghost', size: 'sm', onClick: () => { setRangeFrom(''); setRangeTo('') },
                    }, t.taskUsageRangeClear) : null),
                  rangeInvalid !== undefined ? h('p', { className: 'ccg-error', role: 'alert', 'data-ccg-session-range-invalid': true },
                    t.taskUsageRangeInvalid) : null,
                  rangeValid === undefined ? null : rangeValid.days === 0
                    ? h('p', { className: 'ccg-hint', role: 'status', 'data-ccg-session-range-summary': true }, t.taskUsageRangeEmpty)
                    : h('p', { className: 'ccg-hint', role: 'status', 'data-ccg-session-range-summary': true },
                      t.taskUsageRangeSummary(rangeValid.from, rangeValid.to, tokenValue(rangeValid.days),
                        tokenValue(rangeValid.totalTokens), tokenValue(rangeValid.samples),
                        rangeValid.pricedSamples > 0 ? `≈ ${formatMoney(rangeValid.estimatedCostUsd)}` : t.taskCostUnavailable),
                      rangeValid.pricedSamples > 0 && rangeValid.unpricedSamples > 0 ? ` · ${t.taskCostPartial}` : '')),
                  rangeValid !== undefined && rangeValid.days > 0
                    ? h('div', { className: 'ccg-row' },
                      h(Button, {
                        variant: 'outline', size: 'sm', onClick: downloadRangeCsv, 'data-ccg-session-range-export': true,
                      }, t.taskUsageRangeExport))
                    : null,
                  rangeAnalytics === undefined ? null : h(React.Fragment, null,
                    h('p', { className: 'ccg-hint', 'data-ccg-session-range-outcomes': true },
                      t.taskOutcomeSummary(tokenValue(rangeAnalytics.outcomes?.success ?? 0), tokenValue(rangeAnalytics.outcomes?.failed ?? 0),
                        tokenValue(rangeAnalytics.outcomes?.aborted ?? 0), tokenValue(rangeAnalytics.outcomes?.unknown ?? 0), rangeSuccessRate)),
                    h('p', { className: 'ccg-hint', 'data-ccg-session-range-retries': true },
                      t.taskRetrySummary(tokenValue(rangeAnalytics.retries?.scheduled ?? 0), tokenValue(rangeAnalytics.retries?.started ?? 0),
                        rangeAnalytics.retries?.delaySamples > 0 ? durationMs(rangeAnalytics.retries.totalScheduledDelayMs) : undefined,
                        rangeAnalytics.retries?.actualWaitSamples > 0 ? durationMs(rangeAnalytics.retries.totalActualWaitMs) : undefined)),
                    rangeAnalytics.streamSpan !== undefined && rangeAnalytics.streamSpan.samples > 0
                      ? h('p', { className: 'ccg-hint', 'data-ccg-session-range-span': true },
                        t.taskStreamSpan(durationMs(rangeAnalytics.streamSpan.averageMs), durationMs(rangeAnalytics.streamSpan.maxMs),
                          tokenValue(rangeAnalytics.streamSpan.samples)))
                      : null),
                  Array.isArray(rangeValid?.byModel) && rangeValid.byModel.length > 0
                    ? h('div', { className: 'ccg-sessionGroup', 'data-ccg-session-range-models': true },
                      h('strong', null, t.taskByModel),
                      h('ul', { className: 'ccg-diffList' }, rangeValid.byModel.slice(0, 16).map((entry) => h('li', { key: `range-model-${entry.provider}/${entry.model}` },
                        `${entry.provider}/${entry.model} · ${tokenValue(entry.totalTokens)}`,
                        Number.isFinite(entry.estimatedCostUsd) && entry.samples > entry.unpricedSamples
                          ? ` · ≈ ${formatMoney(entry.estimatedCostUsd)}` : '',
                        Number.isFinite(entry.share) ? ` · ${t.taskShare(formatPercent(entry.share * 100))}` : ''))))
                    : null,
                  Array.isArray(rangeValid?.branches) && rangeValid.branches.length > 0
                    ? h('div', { className: 'ccg-sessionGroup', 'data-ccg-session-range-branches': true },
                      h('strong', null, t.taskByBranch),
                      h('ul', { className: 'ccg-diffList' }, rangeValid.branches.slice(0, 16).map((entry) => h('li', { key: `range-branch-${entry.role}-${entry.id}` },
                        `${entry.role === 'subagent' ? t.taskSubagentBranch : t.taskMainBranch} · ${entry.id} · ${tokenValue(entry.totalTokens)}`,
                        Number.isFinite(entry.share) ? ` · ${t.taskShare(formatPercent(entry.share * 100))}` : '',
                        Number.isFinite(entry.events) ? ` · ${t.taskEvents(tokenValue(entry.events))}` : '',
                        entry.unreportedCalls > 0 ? ` · ${t.taskUsagePartial} (${entry.unreportedCalls})` : ''))))
                    : null,
                h('div', { className: 'ccg-sessionGroup' },
                  h('strong', null, t.taskByModel),
                  modelRows.length === 0 ? h('span', { className: 'ccg-muted' }, t.taskUsageEmpty) : h('ul', { className: 'ccg-diffList' }, modelRows.map((entry) => h('li', { key: `${entry.provider}/${entry.model}` },
                    h('span', { className: 'ccg-mono' }, `${entry.provider}/${entry.model}`), ` · ${tokenValue(entry.totalTokens)}`,
                    Number.isFinite(entry.estimatedCostUsd) && entry.samples > entry.unpricedSamples ? ` · ≈ ${formatMoney(entry.estimatedCostUsd)}` : '',
                    Number.isFinite(entry.share) ? ` · ${t.taskShare(formatPercent(entry.share * 100))}` : '')))),
                h('div', { className: 'ccg-sessionGroup' },
                  h('strong', null, t.taskByBranch),
                  branches.length === 0 ? null : h('ul', { className: 'ccg-diffList' }, branches.map((entry) => h('li', { key: entry.id },
                    `${entry.role === 'subagent' ? t.taskSubagentBranch : t.taskMainBranch} · ${entry.id}`, ` · ${tokenValue(entry.totalTokens)}`,
                    Number.isFinite(entry.share) ? ` · ${t.taskShare(formatPercent(entry.share * 100))}` : '',
                    entry.unreportedCalls > 0 ? ` · ${t.taskUsagePartial} (${entry.unreportedCalls})` : '')))),
                dayRows.length === 0 ? null : h('div', { className: 'ccg-sessionGroup' },
                  h('strong', null, t.taskByDay),
                  h('ul', { className: 'ccg-diffList' }, dayRows.slice(-14).map((entry) => h('li', { key: `date-${entry.date}` },
                    `${entry.date} · ${tokenValue(entry.totalTokens)}`,
                    Number.isFinite(entry.estimatedCostUsd) && Number.isFinite(entry.unpricedSamples) && entry.unpricedSamples < entry.samples
                      ? ` · ≈ ${formatMoney(entry.estimatedCostUsd)}` : ` · ${t.taskCostUnavailable}`)))),
                hourRows.length === 0 ? null : h('div', { className: 'ccg-sessionGroup', 'data-ccg-session-hours': true },
                  h('strong', null, t.taskByHour),
                  h('ul', { className: 'ccg-diffList' }, hourRows.slice(-12).map((entry) => h('li', { key: `hour-${entry.hour}` },
                    `${entry.hour} · ${tokenValue(entry.totalTokens)}`,
                    Number.isFinite(entry.estimatedCostUsd) && Number.isFinite(entry.unpricedSamples) && entry.unpricedSamples < entry.samples
                      ? ` · ≈ ${formatMoney(entry.estimatedCostUsd)}` : ` · ${t.taskCostUnavailable}`)))),
                minuteRows.length === 0 ? null : h('div', { className: 'ccg-sessionGroup', 'data-ccg-session-minutes': true },
                  h('strong', null, t.taskByMinute),
                  h('ul', { className: 'ccg-diffList' }, minuteRows.slice(-12).map((entry) => h('li', { key: `minute-${entry.minute}` },
                    `${entry.minute} · ${tokenValue(entry.totalTokens)}`,
                    Number.isFinite(entry.estimatedCostUsd) && Number.isFinite(entry.unpricedSamples) && entry.unpricedSamples < entry.samples
                      ? ` · ≈ ${formatMoney(entry.estimatedCostUsd)}` : ` · ${t.taskCostUnavailable}`)))),
                turnRows.length === 0 ? null : h('div', { className: 'ccg-sessionGroup' },
                  h('strong', null, t.taskByTurn),
                  h('ul', { className: 'ccg-diffList' }, turnRows.slice(0, 16).map((entry) => h('li', { key: `turn-${entry.branchId}-${entry.turn}` },
                    `${entry.branchId} #${entry.turn} · ${tokenValue(entry.totalTokens)}`,
                    Number.isFinite(entry.estimatedCostUsd) && Number.isFinite(entry.unpricedSamples) && entry.unpricedSamples < entry.samples
                      ? ` · ≈ ${formatMoney(entry.estimatedCostUsd)}` : ` · ${t.taskCostUnavailable}`)))),
                hasAnalytics ? h('div', { className: 'ccg-sessionGroup', 'data-ccg-session-analytics': true },
                  h('strong', null, t.taskOutcomes),
                  h('p', { className: 'ccg-hint' },
                    t.taskOutcomeSummary(tokenValue(outcomes?.success ?? 0), tokenValue(outcomes?.failed ?? 0),
                      tokenValue(outcomes?.aborted ?? 0), tokenValue(outcomes?.unknown ?? 0), successRate)),
                  outcomeErrors.length === 0 ? null : h(React.Fragment, null,
                    h('strong', null, t.taskErrors),
                    h('ul', { className: 'ccg-diffList' }, outcomeErrors.slice(0, 12).map((entry, index) => h('li', { key: `${entry.code}-${entry.status ?? 'none'}-${index}` },
                      t.taskErrorLine(entry.code, entry.status, tokenValue(entry.samples)))))),
                  h('strong', null, t.taskRetries),
                  h('p', { className: 'ccg-hint' },
                    t.taskRetrySummary(tokenValue(retries?.scheduled ?? 0), tokenValue(retries?.started ?? 0),
                      retries?.delaySamples > 0 ? durationMs(retries.totalScheduledDelayMs) : undefined,
                      retries?.actualWaitSamples > 0 ? durationMs(retries.totalActualWaitMs) : undefined)),
                  retryProviders.length === 0 ? null : h('ul', { className: 'ccg-diffList' }, retryProviders.map((entry) => h('li', { key: entry.provider },
                    t.taskRetryProviderLine(entry.provider, tokenValue(entry.scheduled), tokenValue(entry.started),
                      entry.delaySamples > 0 ? durationMs(entry.totalScheduledDelayMs) : undefined,
                      entry.actualWaitSamples > 0 ? durationMs(entry.totalActualWaitMs) : undefined)))),
                  retryErrors.length === 0 ? null : h(React.Fragment, null,
                    h('strong', null, t.taskRetryErrors),
                    h('ul', { className: 'ccg-diffList' }, retryErrors.slice(0, 12).map((entry, index) => h('li', { key: `${entry.code}-${entry.status ?? 'none'}-${index}` },
                      t.taskErrorLine(entry.code, entry.status, tokenValue(entry.samples)))))),
                  streamSpan !== undefined && streamSpan.samples > 0
                    ? h('p', { className: 'ccg-hint' }, t.taskStreamSpan(durationMs(streamSpan.averageMs), durationMs(streamSpan.maxMs), tokenValue(streamSpan.samples)))
                    : null) : null,
                pricing?.stale === true
                  ? h('p', { className: 'ccg-warnText', role: 'status', 'data-ccg-session-pricing-stale': true },
                    t.taskPricingEvidenceStale(pricingEvidenceDate,
                      Number.isFinite(pricing.ageDays) ? pricing.ageDays : '—',
                      Number.isFinite(pricing.staleAfterDays) ? pricing.staleAfterDays : 14))
                  : pricingEvidenceDate === '' ? null
                    : h('p', { className: 'ccg-hint', 'data-ccg-session-pricing-captured': true },
                      t.taskPricingEvidence(pricingEvidenceDate,
                        Number.isFinite(pricing.ageDays) ? pricing.ageDays : '—')),
                h('p', { className: 'ccg-hint' }, pricing?.status === 'estimated' || pricing?.status === 'partial'
                  ? (pricing.status === 'partial' ? t.taskPricingPartial : t.taskPricingEstimated) : t.taskPricingUnavailable)))]
      )
    }

    const PICKER_PLANS = { go: 'Go', goat: 'GOAT', pro: 'Pro', max: 'Max' }
    function pickerPlan(providerId, management) {
      const id = String(providerId ?? ''), routed = /^commandcode-(go|goat|pro|max)(?:-|$)/.exec(id)
      if (routed !== null) return routed[1]
      if (!/^commandcode-pool(?:-acct-.+)?$/.test(id)) return undefined
      const plan = typeof management?.data?.plan === 'string' ? management.data.plan.toLowerCase() : ''
      return Object.hasOwn(PICKER_PLANS, plan) ? plan : undefined
    }
    function pickerPeak(model) {
      const peak = model?.peak && typeof model.peak === 'object' ? model.peak : undefined
      const quota = model?.quotaRate && typeof model.quotaRate === 'object' ? model.quotaRate : undefined
      if (quota?.peakKnown === false || (peak?.peakSchedule === undefined && quota?.peakKnown !== true)) return undefined
      const next = Number.isFinite(quota?.nextPeakChangeAt) ? quota.nextPeakChangeAt
        : Number.isFinite(peak?.nextPeakChangeAt) ? peak.nextPeakChangeAt : undefined
      let isPeak = typeof quota?.isPeak === 'boolean' ? quota.isPeak : peak?.isPeak === true
      if (next !== undefined && Date.now() >= next) isPeak = !isPeak
      return { isPeak, nextPeakChangeAt: next }
    }
    function pickerPeakTitle(peak, t) {
      const left = Number.isFinite(peak.nextPeakChangeAt) && Date.now() < peak.nextPeakChangeAt ? secondsUntil(peak.nextPeakChangeAt) : undefined
      return [
        `${t.modelPeakTitle} · ${peak.isPeak ? t.modelPeakActive : t.modelPeakOffPeak}`,
        left === undefined ? undefined : t.modelPeakCountdown(formatDuration(left), peak.isPeak, false),
      ].filter(Boolean).join(' · ')
    }

    /**
     * Non-interactive label contributed through DSH's public model-label slot.
     * Only our generated providers are decorated; foreign providers keep their
     * plain catalog name. Every badge is derived from the exact catalog model
     * handed to this component, never from a guessed model family.
     */
    function ModelPickerLabel(props) {
      const model = props.model ?? {}
      const providerId = props.provider?.id ?? ''
      const store = props.store
      const state = React.useSyncExternalStore(
        store !== undefined && typeof store.subscribe === 'function' ? store.subscribe : noopSubscribe,
        store !== undefined && typeof store.getSnapshot === 'function' ? store.getSnapshot : nullSnapshot,
        store !== undefined && typeof store.getSnapshot === 'function' ? store.getSnapshot : nullSnapshot)
      const managementState = useManagementSnapshot(props.management)
      const zdrPolicy = state?.status?.zdr
      const zdrException = zdrPolicy?.exceptions?.[`${providerId}/${model.id}`] ?? zdrPolicy?.exceptions?.[model.id]
      const zdrOn = zdrException === 'on' || (zdrPolicy?.enabled === true && zdrException !== 'off')
      const supportedProvider = /^commandcode-(?:go|goat|pro|max)(?:-|$)/.test(providerId)
        || /^commandcode-pool(?:-acct-.+)?$/.test(providerId)
      if (!supportedProvider) return h('span', { className: 'ccg-pickerPlain' }, model.name ?? model.id ?? '')
      const rawName = typeof model.name === 'string' && model.name !== '' ? model.name : model.id
      const free = / · Free$/.test(rawName)
      const baseName = free ? rawName.replace(/ · Free$/, '') : rawName
      const vision = Array.isArray(model.input) && model.input.includes('image')
      const reasoning = model.reasoning === true || (model.reasoningEfforts !== null && typeof model.reasoningEfforts === 'object'
        && Object.keys(model.reasoningEfforts).some((level) => level !== 'off'))
      const context = Number.isFinite(model.contextWindow)
        ? model.contextWindow >= 1_000_000 ? `${Math.round(model.contextWindow / 100000) / 10}M` : `${Math.round(model.contextWindow / 1000)}K`
        : null
      const lang = props.t?.lang === 'en' ? 'en' : 'zh'
      const badge = (key, text, tone, title) => h('span', {
        key, className: 'ccg-pickBadge', 'data-tone': tone, 'aria-hidden': 'true', title,
      }, text)
      const quota = findQuotaModel(managementState?.data?.models, providerId, model.id)?.quotaRate
      const quotaText = quota?.kind === 'paid' && Number.isFinite(quota.multiplier)
        ? formatQuotaMultiplier(quota.multiplier) : null
      const quotaTitle = quotaText === null ? undefined : props.t?.modelQuotaRateTooltip?.(
        quotaText,
        Number.isFinite(quota.monthlyValue) ? formatMoney(quota.monthlyValue) : '—',
        quota.isPeak === true,
        quota.peakMultiplier === undefined ? undefined : formatQuotaMultiplier(quota.peakMultiplier))
      const plan = pickerPlan(providerId, managementState)
      const peak = pickerPeak(findQuotaModel(managementState?.data?.models, providerId, model.id))
      const peakText = peak === undefined ? undefined : props.placement === 'trigger'
        ? (peak.isPeak ? props.t?.peakShort : props.t?.offPeakShort)
        : (peak.isPeak ? props.t?.peakBadge : props.t?.offPeakBadge)
      return h('span', { className: 'ccg-pickerLabel', 'data-ccg-picker-label': providerId },
        h('span', { className: 'ccg-pickerName' }, baseName),
        plan === undefined ? null : h('span', {
          key: 'plan', className: 'ccg-pickBadge', 'data-tone': 'plan',
          'data-ccg-picker-plan': plan, 'aria-hidden': 'true', title: props.t?.pickerPlanTitle?.(PICKER_PLANS[plan]),
        }, PICKER_PLANS[plan]),
        free ? badge('free', 'FREE', 'free') : null,
        quotaText === null ? null : h('span', {
          key: 'rate', className: 'ccg-pickBadge', 'data-tone': 'rate',
          'data-ccg-picker-rate': true, title: quotaTitle,
        }, quotaText),
        peak === undefined ? null : h('span', {
          key: 'peak', className: `ccg-pickBadge ccg-widgetPeak ccg-pickPeak${peak.isPeak ? ' is-peak' : ' is-off'}`,
          'data-tone': peak.isPeak ? 'peak' : 'offpeak',
          'data-ccg-picker-peak': peak.isPeak ? 'peak' : 'off-peak', 'aria-hidden': 'true', title: pickerPeakTitle(peak, props.t),
        }, peakText),
        vision ? badge('vision', lang === 'en' ? 'Vision' : '视觉', 'quiet') : null,
        zdrOn ? badge('zdr', 'ZDR', 'quiet', props.t?.zdrPriceNotice) : null,
        reasoning && props.placement !== 'trigger' ? badge('reasoning', lang === 'en' ? 'Reasoning' : '推理', 'quiet') : null,
        context !== null && props.placement !== 'option' ? badge('context', context, 'quiet') : null)
    }
