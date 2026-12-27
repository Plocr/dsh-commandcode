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
