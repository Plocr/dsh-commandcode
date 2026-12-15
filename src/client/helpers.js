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
      const element = typeof document.querySelector === 'function' ? document.querySelector(selector) : null
      if (element === null || typeof element.closest === 'function' && element.closest('[hidden]') !== null) return false
      if (typeof element.checkVisibility === 'function') {
        try { return element.checkVisibility({ checkVisibilityCSS: true }) } catch { /* fall back to DOM presence */ }
      }
      return true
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
    const Button = ({ variant, size, icon, className, children, disabled, ...rest }) =>
      h('button', {
        type: 'button',
        disabled,
        className: [
          'ccg-fbBtn',
          size === 'sm' ? 'ccg-fbBtnSm' : '',
          variant === 'primary' ? 'ccg-fbBtnPrimary' : variant === 'outline' ? 'ccg-fbBtnOutline' : '',
          className ?? '',
        ].filter((name) => name !== '').join(' '),
        ...rest,
      }, icon === undefined || icon === null ? null : h('span', { className: 'ccg-fbBtnIcon' }, icon), children)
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

