    const h = React.createElement
    /** React ids contain punctuation; keep them safe in `for`/`aria-*` references. */
    const domUid = (raw) => String(raw).replace(/[^a-zA-Z0-9_-]/g, '') || 'ccg'
    const srOnly = (text) => h('span', { className: 'ccg-srOnly' }, text)
    const noopSubscribe = () => () => {}
    const nullSnapshot = () => null
    const diagnosticModeLabel = (t, mode) => mode === 'stream'
      ? t.modeStream
      : mode === 'tools' ? t.modeTools : t.modeConnection
    const monthlyUnknownLabel = (t, monthly) => monthly?.suspect === true
      ? t.usageMonthlyUnknownSuspect
      : monthly?.reason === 'unknown-plan' ? t.usageMonthlyUnknownPlan
        : monthly?.reason === 'ambiguous-max-variant' ? t.usageMonthlyUnknownAmbiguousMax
          : monthly?.reason === 'invalid-plan-cap' ? t.usageMonthlyUnknownInvalid
            : monthly?.reason === 'credit-balance-unavailable' ? t.usageMonthlyUnknownCredit
              : t.usageMonthlyUnknown
    const usageWarningLabel = (t, code) => code === 'personal-subscription-unavailable'
      ? t.usageWarningPersonal
      : code === 'organization-subscription-unavailable' ? t.usageWarningOrganization
        : code === 'subscription-status-unavailable' ? t.usageWarningSubscription
          : t.usageWarningGeneric(String(code))

    /**
     * Whether one of the card's real surfaces is currently shown. The DOM
     * query is deliberate: a controller lives for the whole activation, and
     * polling must stop when its page is closed or its tab is hidden.
     */
    function isElementVisible(selector) {
      if (typeof document === 'undefined') return true
      const nodeVisible = (element) => {
        if (element === null || element === undefined) return false
        if (typeof element.closest === 'function' && element.closest('[hidden]') !== null) return false
        if (typeof element.checkVisibility === 'function') {
          try { return element.checkVisibility({ checkVisibilityCSS: true }) } catch { /* fall back to DOM presence */ }
        }
        return true
      }
      // One controller serves every seat. When two surfaces are mounted at
      // once (a hidden page and its visible summary, two settings instances),
      // `querySelector` only ever answers for the first node — a hidden one
      // would stop the cadence even though another visible instance exists.
      if (typeof document.querySelectorAll === 'function') {
        for (const element of document.querySelectorAll(selector)) {
          if (nodeVisible(element)) return true
        }
        return false
      }
      // Minimal document stubs in unit tests may only provide querySelector.
      return nodeVisible(typeof document.querySelector === 'function' ? document.querySelector(selector) : null)
    }


    /**
     * The card's own controls.
     *
     * DSH 0.3's plugin guidance is explicit: third-party clients must not
     * `require('@deepseek-ai/dsh-client-ui-primitives')` or any other Harness
     * Client package, because those modules are internal and change without
     * notice. The controls below use the host's public `--dsw-*` theme tokens
     * directly and expose the same accessible roles and names.
     *
     * `size`, `icon`, `variant`, etc. are consumed here rather than spread onto
     * a DOM element, where they would leak as invalid attributes.
     */
    const Button = ({
      variant, size, icon, className, children, disabled, busy, onClick, type, title, 'aria-busy': ariaBusy, ...rest
    }) => {
      // A caller can say "busy" either explicitly or through the ARIA state it
      // already emits. While busy the control stays in place with its label
      // and width; it is not natively disabled here (that remains the caller's
      // decision), but repeated clicks cannot start a second submission.
      const loading = busy === true || ariaBusy === 'true'
      const variantClass = variant === 'primary' ? 'ccg-fbBtnPrimary'
        : variant === 'outline' ? 'ccg-fbBtnOutline'
          : variant === 'ghost' ? 'ccg-fbBtnGhost'
            : variant === 'danger' ? 'ccg-fbBtnDanger' : ''
      const buttonClass = [
        'ccg-fbBtn',
        size === 'sm' ? 'ccg-fbBtnSm' : '',
        size === 'lg' ? 'ccg-fbBtnLg' : '',
        variantClass,
        loading ? 'ccg-fbBtnLoading' : '',
        loading && (icon === undefined || icon === null) ? 'ccg-fbBtnGainedIcon' : '',
        className ?? '',
      ].filter((name) => name !== '').join(' ')
      // One spinner only: while busy it takes the single leading icon slot.
      const leadingIcon = loading
        ? h('span', { className: 'ccg-fbBtnIcon ccg-spinner', 'aria-hidden': 'true' })
        : icon === undefined || icon === null ? null : h('span', { className: 'ccg-fbBtnIcon' }, icon)
      const handleClick = loading && typeof onClick === 'function'
        ? (event) => { if (!loading) onClick(event) }
        : onClick
      return h(StableWidthButton, {
        loading,
        ...rest,
        type: type ?? 'button',
        disabled,
        title,
        'aria-busy': loading ? 'true' : ariaBusy,
        className: buttonClass,
        onClick: handleClick,
      }, leadingIcon, children)
    }

    /**
     * A loading button must not make the toolbar jump under the pointer. The
     * idle bounding width is captured only when layout exists (a real browser)
     * and pinned inline while busy; CSS also compensates the margin consumed
     * by a newly appearing spinner, so its label never overflows. JSDOM has
     * no layout box (width 0), so it simply leaves the inline style alone.
     */
    function StableWidthButton({ loading, children, ...props }) {
      const ref = React.useRef(null)
      const idleWidth = React.useRef(null)
      React.useLayoutEffect(() => {
        const element = ref.current
        if (!element || typeof element.getBoundingClientRect !== 'function') return
        if (loading) {
          if (idleWidth.current !== null && idleWidth.current > 0) element.style.width = `${idleWidth.current}px`
          return
        }
        element.style.width = ''
        const width = element.getBoundingClientRect().width
        if (Number.isFinite(width) && width > 0) idleWidth.current = width
      })
      return h('button', { ...props, ref }, children)
    }
    const Tag = ({ tone = 'outline', className, children, ...rest }) => h('span', { className: `ccg-fbTag ${className ?? ''}`, 'data-tone': tone, ...rest }, children)
    const Switch = ({ checked, onChange, label, disabled, title, className, describedBy }) => h('button', {
      type: 'button',
      role: 'switch',
      'aria-checked': checked,
      'aria-label': label,
      'aria-describedby': describedBy,
      title,
      disabled,
      className: `ccg-fbSwitch ${className ?? ''}`,
      onClick: () => onChange(!checked),
    }, h('span', null))
    const Input = ({ className, ...rest }) => h('input', { className: `ccg-fbInput ${className ?? ''}`, ...rest })

    /** Small original SVG glyphs owned by this plugin, inheriting the label colour. */
    const icon = (...children) => ({ size = 16 } = {}) => h('svg', {
      width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false',
    }, ...children)
    const IconRefresh = icon(h('path', { key: 'arc', d: 'M13 8a5 5 0 1 1-1.46-3.54' }), h('path', { key: 'arrow', d: 'M13 3v3h-3' }))
    const IconWarning = icon(h('path', { key: 'triangle', d: 'M8 2.5 14 13H2L8 2.5Z' }), h('path', { key: 'stem', d: 'M8 6.5v3' }), h('circle', { key: 'dot', cx: 8, cy: 11, r: 0.6, fill: 'currentColor', stroke: 'none' }))
    const IconCheck = icon(h('path', { key: 'tick', d: 'm3.5 8.5 3 3 6-7' }))
    const IconChevronRight = icon(h('path', { key: 'chevron', d: 'm6 3.5 4.5 4.5L6 12.5' }))
    const IconBell = icon(h('path', { key: 'bell', d: 'M3.5 11V7a4.5 4.5 0 0 1 9 0v4l1.3 1.3H2.2L3.5 11Z' }), h('path', { key: 'clapper', d: 'M6.3 13.2h3.4' }))
    const IconTrash = icon(h('path', { key: 'lid', d: 'M2.8 4.5h10.4M6.2 4.5V2.8h3.6v1.7M4.2 4.5l.7 9h6.2l.7-9M6.6 7v4M9.4 7v4' }))
    const IconCheckAll = icon(h('path', { key: 'first', d: 'm2 8.2 2.6 2.6 4.1-4.8' }), h('path', { key: 'second', d: 'm6.8 10.1 1.5 1.5 5.2-6' }))
    const IconKey = icon(h('circle', { key: 'bow', cx: 5.2, cy: 10.2, r: 2.4 }), h('path', { key: 'shaft', d: 'm7 8.5 5.7-5.7M10.2 5l1.6 1.6M12.3 2.9l1.6 1.6' }))
    const IconUpload = icon(h('path', { key: 'stem', d: 'M8 10.5V2.8M5.2 5.5 8 2.8l2.8 2.7M2.8 10.5v2.7h10.4v-2.7' }))
    const IconSparkles = icon(h('path', { key: 'star', d: 'm8 2 1.1 3.2L12.2 6.3l-3.1 1.1L8 10.5 6.9 7.4 3.8 6.3l3.1-1.1L8 2Z' }), h('path', { key: 'spark', d: 'm12.5 9.7.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6.6-1.4Z' }))
    const IconShield = icon(h('path', { key: 'shield', d: 'M8 2 3.4 3.8v3.7c0 2.8 1.6 4.8 4.6 6 3-1.2 4.6-3.2 4.6-6V3.8L8 2Z' }), h('path', { key: 'tick', d: 'm5.9 7.6 1.4 1.4 2.8-2.8' }))
    const IconSliders = icon(h('path', { key: 'lines', d: 'M2.8 5h5.4M10.2 5h3M2.8 11h2.8M8.4 11h4.8' }), h('circle', { key: 'upper', cx: 9, cy: 5, r: 1.2 }), h('circle', { key: 'lower', cx: 7, cy: 11, r: 1.2 }))
    const IconLayers = icon(h('path', { key: 'top', d: 'M8 2.2 13.5 5 8 7.8 2.5 5 8 2.2Z' }), h('path', { key: 'middle', d: 'm2.5 7.6 5.5 2.8 5.5-2.8' }), h('path', { key: 'bottom', d: 'm2.5 10.2 5.5 2.8 5.5-2.8' }))

    /**
     * Loading that stays quiet for short reads.
     *
     * `active` may flip true on mount and false a few milliseconds later when
     * a cached report answers. Only once it has stayed true for `delay` does
     * this return true, so callers can reveal a skeleton after the budget
     * instead of flashing one on every read. `aria-busy` is the caller's job
     * and is set from the very first frame, independently of this hook.
     */
    function useDelayedBusy(active, delay = 400) {
      const [shown, setShown] = React.useState(false)
      const on = active === true
      React.useEffect(() => {
        setShown(false)
        if (!on) return undefined
        const timer = setTimeout(() => setShown(true), delay)
        return () => clearTimeout(timer)
      }, [on, delay])
      return on && shown
    }

    /** Strict UTC calendar day (`YYYY-MM-DD`) that round-trips without rollover. */
    const sessionUsageDay = (value) => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
      const date = new Date(`${value}T00:00:00.000Z`)
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined
    }

    /** Shift a validated UTC calendar day without touching local time. */
    const sessionUsageAddDays = (day, offset) => {
      const date = new Date(`${day}T00:00:00.000Z`)
      date.setUTCDate(date.getUTCDate() + offset)
      return date.toISOString().slice(0, 10)
    }

    /**
     * Sum selected daily usage rows. All-unpriced selections keep
     * `estimatedCostUsd` absent/undefined rather than claiming a zero amount.
     */
    const sessionUsageDayTotals = (entries) => {
      const sum = (field) => entries.reduce((total, entry) => total + (Number.isFinite(entry[field]) ? entry[field] : 0), 0)
      const samples = sum('samples')
      const unpricedSamples = sum('unpricedSamples')
      const pricedSamples = Math.max(samples - unpricedSamples, 0)
      return {
        samples, unpricedSamples, pricedSamples,
        inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'),
        cacheReadTokens: sum('cacheReadTokens'), cacheWriteTokens: sum('cacheWriteTokens'),
        reasoningTokens: sum('reasoningTokens'), totalTokens: sum('totalTokens'),
        estimatedCostUsd: pricedSamples > 0 ? sum('estimatedCostUsd') : undefined,
      }
    }

    /**
     * 7/30/90-day windows for a custom range, expressed as inclusive UTC
     * calendar days ending at `anchor` (the range end, or its latest selected
     * day when the end is open). Each window is further intersected with the
     * already-filtered range entries. Missing/unpriced cost stays unknown.
     */
    const sessionUsageRangePeriods = (entries, anchor, rangeFrom) => {
      const periods = {}
      for (const days of [7, 30, 90]) {
        const windowStart = sessionUsageAddDays(anchor, -(days - 1))
        const from = rangeFrom !== '' && rangeFrom > windowStart ? rangeFrom : windowStart
        const selected = entries.filter((entry) => typeof entry.date === 'string'
          && entry.date >= windowStart && entry.date <= anchor)
        periods[days] = { days, from, to: anchor, ...sessionUsageDayTotals(selected) }
      }
      return periods
    }

    const aggregateSessionUsageAnalytics = (rows, start, end) => {
      if (!Array.isArray(rows)) return undefined
      const selected = rows.filter((entry) => entry !== null && typeof entry === 'object'
        && typeof entry.date === 'string'
        && (start === undefined || entry.date >= start)
        && (end === undefined || entry.date <= end))
      if (selected.length === 0) return undefined
      const counts = { success: 0, failed: 0, aborted: 0, unknown: 0 }
      const errorMap = new Map()
      const providerMap = new Map()
      const failureMap = new Map()
      const retries = {
        scheduled: 0, started: 0, delaySamples: 0, totalScheduledDelayMs: 0, maxScheduledDelayMs: 0,
        actualWaitSamples: 0, totalActualWaitMs: 0, maxActualWaitMs: 0,
      }
      const span = { samples: 0, totalMs: 0, maxMs: 0 }
      const addCount = (total, field, value) => total[field] += Number.isFinite(value) ? value : 0
      const addRange = (target, totalKey, maxKey, samplesKey, value) => {
        if (!Number.isFinite(value) || value < 0) return
        target[totalKey] += value
        target[maxKey] = Math.max(target[maxKey], value)
        target[samplesKey] += 1
      }
      for (const day of selected) {
        if (day.outcomes !== null && typeof day.outcomes === 'object') {
          for (const key of ['success', 'failed', 'aborted', 'unknown']) addCount(counts, key, day.outcomes[key])
        }
        for (const failure of Array.isArray(day.errors) ? day.errors : []) {
          if (failure === null || typeof failure !== 'object') continue
          const key = `${failure.code ?? 'UNKNOWN'}\0${failure.status ?? ''}`
          const entry = errorMap.get(key) ?? { code: failure.code ?? 'UNKNOWN', ...failure.status === undefined ? {} : { status: failure.status }, samples: 0 }
          entry.samples += Number.isFinite(failure.samples) ? failure.samples : 0
          errorMap.set(key, entry)
        }
        const dayRetries = day.retries !== null && typeof day.retries === 'object' ? day.retries : undefined
        if (dayRetries !== undefined) {
          for (const key of ['scheduled', 'started', 'delaySamples', 'totalScheduledDelayMs', 'actualWaitSamples', 'totalActualWaitMs']) {
            retries[key] += Number.isFinite(dayRetries[key]) ? dayRetries[key] : 0
          }
          for (const key of ['maxScheduledDelayMs', 'maxActualWaitMs']) {
            retries[key] = Math.max(retries[key], Number.isFinite(dayRetries[key]) ? dayRetries[key] : 0)
          }
          for (const provider of Array.isArray(dayRetries.byProvider) ? dayRetries.byProvider : []) {
            if (provider === null || typeof provider !== 'object') continue
            const name = typeof provider.provider === 'string' ? provider.provider : 'unknown'
            const entry = providerMap.get(name) ?? { provider: name, scheduled: 0, started: 0, delaySamples: 0,
              totalScheduledDelayMs: 0, maxScheduledDelayMs: 0, actualWaitSamples: 0, totalActualWaitMs: 0, maxActualWaitMs: 0 }
            for (const key of ['scheduled', 'started', 'delaySamples', 'totalScheduledDelayMs', 'actualWaitSamples', 'totalActualWaitMs']) {
              entry[key] += Number.isFinite(provider[key]) ? provider[key] : 0
            }
            for (const key of ['maxScheduledDelayMs', 'maxActualWaitMs']) {
              entry[key] = Math.max(entry[key], Number.isFinite(provider[key]) ? provider[key] : 0)
            }
            providerMap.set(name, entry)
          }
          for (const failure of Array.isArray(dayRetries.byFailure) ? dayRetries.byFailure : []) {
            if (failure === null || typeof failure !== 'object') continue
            const key = `${failure.code ?? 'UNKNOWN'}\0${failure.status ?? ''}`
            const entry = failureMap.get(key) ?? { code: failure.code ?? 'UNKNOWN', ...failure.status === undefined ? {} : { status: failure.status }, samples: 0 }
            entry.samples += Number.isFinite(failure.samples) ? failure.samples : 0
            failureMap.set(key, entry)
          }
        }
        const daySpan = day.streamSpan !== null && typeof day.streamSpan === 'object' ? day.streamSpan : undefined
        if (daySpan !== undefined) {
          span.samples += Number.isFinite(daySpan.samples) ? daySpan.samples : 0
          span.totalMs += Number.isFinite(daySpan.totalMs) ? daySpan.totalMs : 0
          span.maxMs = Math.max(span.maxMs, Number.isFinite(daySpan.maxMs) ? daySpan.maxMs : 0)
        }
      }
      const total = counts.success + counts.failed + counts.aborted + counts.unknown
      const sortFailure = (left, right) => right.samples - left.samples
        || String(left.code).localeCompare(String(right.code)) || (left.status ?? 0) - (right.status ?? 0)
      return {
        outcomes: { total, ...counts, ...total > 0 ? { successRate: counts.success / total } : {} },
        errors: [...errorMap.values()].sort(sortFailure),
        retries: {
          ...retries,
          byProvider: [...providerMap.values()].sort((left, right) => right.scheduled - left.scheduled
            || left.provider.localeCompare(right.provider)),
          byFailure: [...failureMap.values()].sort(sortFailure),
        },
        streamSpan: { ...span, ...span.samples > 0 ? { averageMs: span.totalMs / span.samples } : {} },
      }
    }

    const aggregateSessionUsageDailyGroups = (rows, start, end, fields) => {
      if (!Array.isArray(rows) || !Array.isArray(fields) || fields.length === 0) return undefined
      const selected = rows.filter((entry) => entry !== null && typeof entry === 'object'
        && typeof entry.date === 'string'
        && (start === undefined || entry.date >= start)
        && (end === undefined || entry.date <= end))
      if (selected.length === 0) return undefined
      const map = new Map()
      for (const entry of selected) {
        const key = fields.map((field) => String(entry[field] ?? '')).join('\0')
        let group = map.get(key)
        if (group === undefined) {
          group = Object.fromEntries(fields.map((field) => [field, entry[field]]))
          for (const field of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens',
            'reasoningTokens', 'totalTokens', 'samples', 'unpricedSamples']) group[field] = 0
          group.estimatedCostUsd = 0
          map.set(key, group)
        }
        for (const field of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens',
          'reasoningTokens', 'totalTokens', 'samples', 'unpricedSamples', 'estimatedCostUsd']) {
          if (Number.isFinite(entry[field])) group[field] += entry[field]
        }
        for (const field of ['events', 'unreportedCalls']) {
          if (!Number.isFinite(entry[field])) continue
          if (!Number.isFinite(group[field])) group[field] = 0
          group[field] += entry[field]
        }
      }
      return [...map.values()].sort((left, right) => right.totalTokens - left.totalTokens
        || fields.map((field) => String(left[field] ?? '').localeCompare(String(right[field] ?? ''))).find((value) => value !== 0) || 0)
    }

    /**
     * Filter an existing accounting-only report's `byDay` UTC rows by an
     * optional inclusive date range. Unknown cost is never invented as zero:
     * a range with only unpriced samples has `pricedSamples: 0` and no
     * estimatedCostUsd. Samples without a timestamp are not in `byDay`.
     */
    const sessionUsageRangeSummary = (rows, from, to, analyticsByDay, dailyDimensions) => {
      const fromEmpty = from === undefined || from === null || from === ''
      const toEmpty = to === undefined || to === null || to === ''
      const start = fromEmpty ? undefined : sessionUsageDay(from)
      const end = toEmpty ? undefined : sessionUsageDay(to)
      if (!fromEmpty && start === undefined) return { invalid: 'from' }
      if (!toEmpty && end === undefined) return { invalid: 'to' }
      if (start !== undefined && end !== undefined && start > end) return { invalid: 'order' }
      if (start === undefined && end === undefined) return undefined
      const entries = (Array.isArray(rows) ? rows : []).filter((entry) => entry !== null && typeof entry === 'object'
        && typeof entry.date === 'string'
        && (start === undefined || entry.date >= start) && (end === undefined || entry.date <= end))
      const selectedDates = new Set(entries.map((entry) => entry.date))
      if (dailyDimensions !== null && typeof dailyDimensions === 'object') {
        for (const dimensionRows of [dailyDimensions.byModel, dailyDimensions.byKind,
          dailyDimensions.byTurn, dailyDimensions.byBranch]) {
          if (!Array.isArray(dimensionRows)) continue
          for (const entry of dimensionRows) {
            if (entry === null || typeof entry !== 'object' || typeof entry.date !== 'string') continue
            if (start !== undefined && entry.date < start) continue
            if (end !== undefined && entry.date > end) continue
            selectedDates.add(entry.date)
          }
        }
      }
      const totals = sessionUsageDayTotals(entries)
      const analytics = aggregateSessionUsageAnalytics(analyticsByDay, start, end)
      const periodAnchor = end ?? (selectedDates.size > 0 ? [...selectedDates].sort().at(-1) : undefined)
      const result = {
        from: start ?? '', to: end ?? '', days: selectedDates.size,
        ...totals,
        ...periodAnchor === undefined || !Array.isArray(rows) ? {} : {
          periodAnchor, periods: sessionUsageRangePeriods(entries, periodAnchor, start ?? ''),
        },
        ...analytics === undefined ? {} : { analytics },
      }
      if (dailyDimensions !== null && typeof dailyDimensions === 'object') {
        const byModel = aggregateSessionUsageDailyGroups(dailyDimensions.byModel, start, end, ['provider', 'model'])
        const byKind = aggregateSessionUsageDailyGroups(dailyDimensions.byKind, start, end, ['kind'])
        const byTurn = aggregateSessionUsageDailyGroups(dailyDimensions.byTurn, start, end, ['branchId', 'role', 'turn'])
        const branches = aggregateSessionUsageDailyGroups(dailyDimensions.byBranch, start, end, ['id', 'role'])
        for (const [key, groups] of [['byModel', byModel], ['byKind', byKind], ['byTurn', byTurn], ['branches', branches]]) {
          if (groups === undefined) continue
          for (const group of groups) {
            group.share = result.totalTokens > 0 ? group.totalTokens / result.totalTokens : undefined
          }
          result[key] = groups
        }
      }
      return result
    }

    /**
     * Build a report-shaped view for exporting only a selected UTC date range.
     * Uses per-day token/cost rows, daily analytics and date-tagged model/kind/
     * turn/branch rows when present; full-report periods and global-only rows
     * are intentionally omitted rather than mislabeled as belonging to the
     * range. The existing CSV helper then supplies the same quoting,
     * unknown-cost and pricing-evidence semantics.
     */
    const sessionUsageRangeReport = (report, from, to) => {
      if (report === null || typeof report !== 'object' || Array.isArray(report)) return undefined
      const rows = Array.isArray(report.byDay) ? report.byDay : []
      const summary = sessionUsageRangeSummary(rows, from, to, report.analytics?.byDay,
        { byModel: report.byDayModel, byKind: report.byDayKind, byTurn: report.byDayTurn, byBranch: report.byDayBranch })
      if (summary === undefined || summary === null || typeof summary !== 'object' || summary.invalid !== undefined) return undefined
      const selected = rows.filter((entry) => entry !== null && typeof entry === 'object'
        && typeof entry.date === 'string'
        && (summary.from === '' || entry.date >= summary.from)
        && (summary.to === '' || entry.date <= summary.to))
      const basePricing = report.pricing !== null && typeof report.pricing === 'object' ? report.pricing : {}
      const priced = summary.pricedSamples
      const unpriced = summary.unpricedSamples
      const status = priced > 0 ? (unpriced > 0 ? 'partial' : 'estimated') : 'unavailable'
      const totals = {
        inputTokens: summary.inputTokens, outputTokens: summary.outputTokens,
        cacheReadTokens: summary.cacheReadTokens, cacheWriteTokens: summary.cacheWriteTokens,
        reasoningTokens: summary.reasoningTokens, totalTokens: summary.totalTokens,
        samples: summary.samples, unpricedSamples: unpriced,
        estimatedCostUsd: summary.estimatedCostUsd ?? 0,
      }
      const filterTimeRows = (rows, keyName) => Array.isArray(rows) ? rows.filter((entry) => entry !== null && typeof entry === 'object'
        && typeof entry[keyName] === 'string'
        && (summary.from === '' || entry[keyName].slice(0, 10) >= summary.from)
        && (summary.to === '' || entry[keyName].slice(0, 10) <= summary.to)) : []
      return {
        targetId: report.targetId, generatedAt: report.generatedAt, totals,
        periods: Array.isArray(report.byDay) && summary.periods !== undefined ? summary.periods : {},
        ...summary.periodAnchor === undefined ? {} : { periodAnchor: summary.periodAnchor },
        byModel: summary.byModel ?? [], byKind: summary.byKind ?? [],
        branches: summary.branches ?? [], byDay: selected, byTurn: summary.byTurn ?? [],
        byHour: filterTimeRows(report.byHour, 'hour'), byMinute: filterTimeRows(report.byMinute, 'minute'),
        pricing: {
          ...basePricing, status, pricedSamples: priced, unpricedSamples: unpriced,
          complete: priced > 0 && unpriced === 0,
        },
        coverage: report.coverage !== null && typeof report.coverage === 'object'
          ? report.coverage : { complete: false },
        ...summary.analytics === undefined ? {} : { analytics: summary.analytics },
      }
    }

    /**
     * CSV view of the host's accounting-only session-usage report. It exports
     * only aggregate counters already present in that report: never prompts,
     * tool output or conversation text. Missing cost is textually unknown,
     * never a fabricated zero.
     */
    const sessionUsageCsv = (report) => {
      const columns = ['scope', 'key', 'date', 'hour', 'minute', 'windowFrom', 'windowTo',
        'session', 'turn', 'role', 'provider', 'model', 'kind',
        'samples', 'events', 'unreportedCalls', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens',
        'totalTokens', 'estimatedCostUsd', 'costKind', 'unpricedSamples', 'share', 'pricingStatus',
        'coverageComplete', 'generatedAt', 'outcome', 'errorCode', 'httpStatus', 'retriesScheduled',
        'retriesStarted', 'retryDelayMs', 'retryWaitMs', 'streamSpanSamples', 'streamSpanTotalMs',
        'streamSpanMaxMs', 'successRate', 'pricingCapturedAt', 'pricingAgeDays', 'pricingStale',
        'pricingStaleAfterDays']
      const cell = (value) => {
        if (value === undefined || value === null) return ''
        const text = String(value)
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
      }
      if (report === null || typeof report !== 'object') return columns.join(',')
      const pricing = report.pricing !== null && typeof report.pricing === 'object' ? report.pricing : {}
      const priceStatus = typeof pricing.status === 'string' ? pricing.status : 'unavailable'
      const priceDate = Number.isFinite(pricing.evidenceAt) ? new Date(pricing.evidenceAt) : undefined
      const pricingCapturedAt = priceDate !== undefined && !Number.isNaN(priceDate.getTime()) ? priceDate.toISOString() : ''
      const pricingAgeDays = Number.isFinite(pricing.ageDays) ? pricing.ageDays : ''
      const pricingStale = typeof pricing.stale === 'boolean' ? String(pricing.stale) : ''
      const pricingStaleAfterDays = Number.isFinite(pricing.staleAfterDays) ? pricing.staleAfterDays : ''
      const pricedCount = Number.isFinite(pricing.pricedSamples) ? pricing.pricedSamples : undefined
      const unpricedCount = Number.isFinite(pricing.unpricedSamples) ? pricing.unpricedSamples : undefined
      const coverageText = report.coverage !== null && typeof report.coverage === 'object'
        && typeof report.coverage.complete === 'boolean' ? String(report.coverage.complete) : ''
      const generatedAt = Number.isFinite(report.generatedAt) ? new Date(report.generatedAt).toISOString() : ''
      const analytics = report.analytics !== null && typeof report.analytics === 'object' ? report.analytics : undefined
      const tokenFields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']
      const rows = []
      const row = (scope, key, fields = {}) => {
        const line = [scope, key, fields.date, fields.hour, fields.minute, fields.windowFrom, fields.windowTo,
          fields.session, fields.turn, fields.role, fields.provider, fields.model, fields.kind,
          fields.samples, fields.events, fields.unreportedCalls]
        for (const field of tokenFields) line.push(fields[field])
        line.push(fields.cost, fields.costKind ?? 'unknown', fields.unpricedSamples, fields.share, priceStatus,
          fields.coverage, generatedAt, fields.outcome, fields.errorCode, fields.httpStatus,
          fields.retriesScheduled, fields.retriesStarted, fields.retryDelayMs, fields.retryWaitMs,
          fields.streamSpanSamples, fields.streamSpanTotalMs, fields.streamSpanMaxMs, fields.successRate,
          pricingCapturedAt, pricingAgeDays, pricingStale, pricingStaleAfterDays)
        rows.push(line.map(cell).join(','))
      }
      const copyTokens = (target, entry) => {
        for (const field of tokenFields) if (Number.isFinite(entry?.[field])) target[field] = entry[field]
        return target
      }
      const groupFields = (entry, extra = {}) => {
        const fields = copyTokens({ ...extra }, entry)
        if (Number.isFinite(entry?.samples)) fields.samples = entry.samples
        if (Number.isFinite(entry?.unpricedSamples)) fields.unpricedSamples = entry.unpricedSamples
        if (Number.isFinite(entry?.events)) fields.events = entry.events
        if (Number.isFinite(entry?.unreportedCalls)) fields.unreportedCalls = entry.unreportedCalls
        const samples = Number.isFinite(entry?.samples) ? entry.samples : undefined
        const unpriced = Number.isFinite(entry?.unpricedSamples) ? entry.unpricedSamples : undefined
        if (samples !== undefined && unpriced !== undefined && samples - unpriced > 0
          && Number.isFinite(entry?.estimatedCostUsd)) {
          fields.cost = entry.estimatedCostUsd
          fields.costKind = unpriced > 0 ? 'estimated-partial' : 'estimated'
        }
        return fields
      }
      const totalFields = copyTokens({
        samples: report.totals?.samples, unpricedSamples: unpricedCount, coverage: coverageText,
      }, report.totals)
      if (pricedCount !== undefined && pricedCount > 0 && Number.isFinite(report.totals?.estimatedCostUsd)) {
        totalFields.cost = report.totals.estimatedCostUsd
        totalFields.costKind = unpricedCount !== undefined && unpricedCount > 0 ? 'estimated-partial' : 'estimated'
      }
      if (analytics !== undefined) {
        if (Number.isFinite(analytics.outcomes?.successRate)) totalFields.successRate = analytics.outcomes.successRate
        if (Number.isFinite(analytics.streamSpan?.samples) && analytics.streamSpan.samples > 0) {
          totalFields.streamSpanSamples = analytics.streamSpan.samples
          totalFields.streamSpanTotalMs = analytics.streamSpan.totalMs
          totalFields.streamSpanMaxMs = analytics.streamSpan.maxMs
        }
      }
      row('total', 'all', totalFields)
      for (const days of [7, 30, 90]) {
        const period = report.periods?.[days] ?? report.periods?.[String(days)]
        if (period === undefined) continue
        const periodUnpriced = Number.isFinite(period.unpricedSamples) ? period.unpricedSamples : unpricedCount
        const periodSamples = Number.isFinite(period.samples) ? period.samples : undefined
        const periodPriced = Number.isFinite(period.pricedSamples)
          ? period.pricedSamples
          : periodSamples !== undefined && periodUnpriced !== undefined
            ? Math.max(periodSamples - periodUnpriced, 0)
            : pricedCount
        const fields = copyTokens({
          unpricedSamples: periodUnpriced, coverage: coverageText,
          ...Number.isFinite(period.samples) ? { samples: period.samples } : {},
          ...typeof period.from === 'string' ? { windowFrom: period.from } : {},
          ...typeof period.to === 'string' ? { windowTo: period.to } : {},
        }, period)
        if (periodPriced !== undefined && periodPriced > 0 && Number.isFinite(period.estimatedCostUsd)
          && (priceStatus === 'estimated' || priceStatus === 'partial')) {
          fields.cost = period.estimatedCostUsd
          fields.costKind = periodUnpriced !== undefined && periodUnpriced > 0 ? 'estimated-partial' : 'estimated'
        }
        row('period', `${days}d`, fields)
      }
      for (const entry of Array.isArray(report.byModel) ? report.byModel : []) {
        row('model', `${entry.provider}/${entry.model}`, groupFields(entry, { provider: entry.provider, model: entry.model }))
      }
      for (const entry of Array.isArray(report.byKind) ? report.byKind : []) {
        row('kind', entry.kind, groupFields(entry, { kind: entry.kind }))
      }
      for (const entry of Array.isArray(report.branches) ? report.branches : []) {
        row('session', entry.id, groupFields(entry, { session: entry.id, role: entry.role }))
      }
      for (const entry of Array.isArray(report.byDay) ? report.byDay : []) {
        row('date', entry.date, groupFields(entry, { date: entry.date }))
      }
      for (const entry of Array.isArray(report.byHour) ? report.byHour : []) {
        row('hour', entry.hour, groupFields(entry, { hour: entry.hour }))
      }
      for (const entry of Array.isArray(report.byMinute) ? report.byMinute : []) {
        row('minute', entry.minute, groupFields(entry, { minute: entry.minute }))
      }
      for (const entry of Array.isArray(report.byTurn) ? report.byTurn : []) {
        row('turn', `${entry.branchId}#${entry.turn}`, groupFields(entry, {
          session: entry.branchId, turn: entry.turn, role: entry.role,
        }))
      }
      if (analytics !== undefined) {
        const outcomes = analytics.outcomes !== null && typeof analytics.outcomes === 'object' ? analytics.outcomes : {}
        for (const outcome of ['success', 'failed', 'aborted', 'unknown']) {
          if (Number.isFinite(outcomes[outcome])) row('outcome', outcome, { samples: outcomes[outcome], outcome })
        }
        for (const entry of Array.isArray(analytics.errors) ? analytics.errors : []) {
          row('error', `${entry.code}${entry.status === undefined ? '' : `@${entry.status}`}`, {
            samples: entry.samples, errorCode: entry.code, httpStatus: entry.status,
          })
        }
        const retries = analytics.retries !== null && typeof analytics.retries === 'object' ? analytics.retries : {}
        if (Number.isFinite(retries.scheduled) || Number.isFinite(retries.started)) {
          row('retry', 'session', {
            samples: retries.scheduled, retriesScheduled: retries.scheduled, retriesStarted: retries.started,
            retryDelayMs: retries.delaySamples > 0 ? retries.totalScheduledDelayMs : undefined,
            retryWaitMs: retries.actualWaitSamples > 0 ? retries.totalActualWaitMs : undefined,
          })
        }
        for (const entry of Array.isArray(retries.byProvider) ? retries.byProvider : []) {
          row('retry-provider', entry.provider, {
            provider: entry.provider, samples: entry.scheduled, retriesScheduled: entry.scheduled,
            retriesStarted: entry.started,
            retryDelayMs: entry.delaySamples > 0 ? entry.totalScheduledDelayMs : undefined,
            retryWaitMs: entry.actualWaitSamples > 0 ? entry.totalActualWaitMs : undefined,
          })
        }
        for (const entry of Array.isArray(retries.byFailure) ? retries.byFailure : []) {
          row('retry-error', `${entry.code}${entry.status === undefined ? '' : `@${entry.status}`}`, {
            samples: entry.samples, errorCode: entry.code, httpStatus: entry.status,
          })
        }
        const span = analytics.streamSpan !== null && typeof analytics.streamSpan === 'object' ? analytics.streamSpan : {}
        if (Number.isFinite(span.samples)) {
          row('latency', 'stream-span', {
            samples: span.samples, streamSpanSamples: span.samples, streamSpanTotalMs: span.totalMs,
            streamSpanMaxMs: span.maxMs,
          })
        }
      }
      return `${columns.join(',')}\n${rows.join('\n')}${rows.length > 0 ? '\n' : ''}`
    }
