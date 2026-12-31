    // ── formatting ──────────────────────────────────────────────────────────
    // Period cost is real money and benefits from sub-cent precision when it
    // is below one dollar (four places), while plan prices and dollar ranges
    // are display amounts with at most cents / significant digits.
    const formatMoney = (value) => {
      const amount = Number(value)
      if (!Number.isFinite(amount)) return '—'
      const sign = amount < 0 ? '-' : ''
      return `${sign}$${Math.abs(amount).toFixed(Math.abs(amount) < 1 ? 4 : 2)}`
    }
    const formatCount = (value) => {
      const n = Number(value ?? 0)
      if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
      if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`
      return String(n)
    }
    /**
     * A dollar figure, for the figures that are actually money: a tier's
     * monthly price and the period's dollar cost.
     *
     * Every quota the vendor states — the five-hour cap of 14, the weekly cap
     * of 35, the ~70 the plan grants each month — is counted in *credits*,
     * not dollars: the account API returns `fiveHour.cap = 14`, and
     * `monthlyCredits` plus the matching weekly `used` sums to exactly 70
     * while the same period's `totalCost` is a couple of dollars. Those take
     * {@link formatCredits}, because a card that printed `$70` read to its
     * author as a quota that had shrunk against the vendor's per-model table.
     * Whole dollars stay whole — a plan's price is a round number — anything
     * else takes two places, and a value too small for two keeps a third so it
     * never reads as zero.
     */
    /** Same significant-digit ladder as the host's usage formatter. */
    const formatSmall = (value) => {
      const absolute = Math.abs(value)
      if (absolute >= 0.01) return value.toFixed(2)
      if (absolute >= 0.001) return value.toFixed(3)
      if (absolute >= 0.0001) return value.toFixed(4)
      return value.toExponential(1)
    }
    const formatDollars = (value) => {
      const n = Number(value ?? 0)
      if (!Number.isFinite(n)) return '$0'
      if (Number.isInteger(n)) return n < 0 ? `-$${Math.abs(n)}` : `$${n}`
      const sign = n < 0 ? '-' : ''
      return `${sign}$${formatSmall(Math.abs(n))}`
    }
    /**
     * A credit figure: the same precision as {@link formatDollars} without the
     * currency mark — whole credits stay whole, a fraction takes two places,
     * and a sliver too small for two keeps three so it never reads as zero.
     * The unit word comes from the dictionary (`credits` / `额度点`), because
     * a bare number beside a label is exactly the ambiguity this fixes.
     */
    const formatCredits = (value) => {
      const n = Number(value ?? 0)
      if (!Number.isFinite(n)) return '0'
      if (Number.isInteger(n)) return String(n)
      return `${n < 0 ? '-' : ''}${formatSmall(Math.abs(n))}`
    }
    /**
     * What some credits are worth on the official table the host attached, as
     * a range: the table prices a whole monthly pool, so any other amount
     * scales against it, and the endpoints stay the vendor's own figures —
     * which model the credits land on is the reader's choice, so the card
     * never collapses the range into one number.
     *
     * @returns `{ min, max }` in dollars, or null when there is no table to
     *   quote — an absent or malformed one is not a figure to invent.
     */
    const dollarRangeOf = (dollar, credits) => {
      const finite = (value) => typeof value === 'number' && Number.isFinite(value)
      if (dollar === null || typeof dollar !== 'object' || Array.isArray(dollar)) return null
      const amount = credits
      const min = dollar.min
      const max = dollar.max
      const pool = dollar.pool
      if (dollar?.maxMultiplier !== undefined && dollar.maxMultiplier !== 10 && dollar.maxMultiplier !== 20) return null
      if (!finite(amount) || amount < 0 || !finite(min) || !finite(max) || min < 0 || max < min || !finite(pool) || pool <= 0) return null
      return { min: amount * min / pool, max: amount * max / pool }
    }
    /**
     * How much of a quota is spent, as a number in 0–100.
     *
     * Non-finite inputs answer 0 rather than propagating: `NaN` here would reach
     * both the label and the bar's `width`, which renders as "NaN%" beside a bar
     * with no width — a quota that reads as broken rather than as unknown.
     */
    const percentValue = (used, total) => {
      const spent = Number(used)
      const cap = Number(total)
      if (!Number.isFinite(spent) || !Number.isFinite(cap) || cap <= 0) return 0
      return Math.min(Math.max((spent / cap) * 100, 0), 100)
    }
    /**
     * A percentage at the precision its magnitude deserves: a quota barely
     * touched reads as "0.02%" rather than being rounded away to "0%", and a
     * large one does not claim more precision than it has.
     */
    const formatPercent = (value) => {
      const n = Math.max(Math.min(value, 100), 0)
      if (n === 0) return '0%'
      if (n < 1) return `${n.toFixed(2)}%`
      if (n < 10) return `${n.toFixed(1)}%`
      return `${Math.round(n)}%`
    }
    /** Quota burn multiplier, using the same precision ladder as the reference provider. */
    const formatQuotaMultiplier = (value) => {
      const n = Number(value)
      if (!Number.isFinite(n) || n < 0) return ''
      if (n === 0) return '0×'
      if (n < 0.01) return '<0.01×'
      if (n < 9.995) return `${n.toFixed(2)}×`
      if (n < 99.95) return `${n.toFixed(1)}×`
      return `${Math.round(n)}×`
    }
    /**
     * A rolling window's share, or undefined when either half was not
     * measured. A missing cap is not zero use and must not draw an empty bar.
     */
    const percentOf = (window) => {
      if (window === null || typeof window !== 'object') return undefined
      if (window.usedKnown === false || window.capKnown === false) return undefined
      if (!Number.isFinite(window.used) || !Number.isFinite(window.cap) || window.cap <= 0) return undefined
      return percentValue(window.used, window.cap)
    }
    const formatDuration = (seconds) => {
      const total = Math.max(Math.round(Number(seconds) || 0), 0)
      if (total < 60) return `${total}s`
      const minutes = Math.floor(total / 60)
      if (minutes < 60) return `${minutes}m`
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return `${hours}h ${minutes % 60}m`
      return `${Math.floor(hours / 24)}d ${hours % 24}h`
    }
    /** Seconds remaining until a window's `resetAt`, which the API states in milliseconds. */
    const secondsUntil = (resetAt) => (typeof resetAt === 'number' && resetAt > 0
      ? Math.max(Math.round((resetAt - Date.now()) / 1000), 0)
      : undefined)

    /**
     * The quota model mirror carries every protocol route for the active plan.
     * A generated provider key names its protocol, so prefer the matching route
     * and fall back to any same-id entry (the pool and Go adapters expose one
     * composite route while their economics are identical across protocols).
     */
    const modelRouteFromProviderId = (providerId) => {
      const match = /^commandcode-(?:go|goat|pro|max)-([a-z0-9]+)$/i.exec(String(providerId ?? ''))
      if (!match) return undefined
      const suffix = match[1].toLowerCase()
      return suffix === 'autosync' ? 'openai' : suffix === 'anthropic' || suffix === 'responses' ? suffix : undefined
    }
    const findQuotaModel = (models, providerId, modelId) => {
      if (!Array.isArray(models) || typeof modelId !== 'string' || modelId === '') return undefined
      const sameId = models.filter((model) => model?.id === modelId)
      if (sameId.length === 0) return undefined
      const route = modelRouteFromProviderId(providerId)
      const routed = route === undefined ? sameId : sameId.filter((model) => model.route === route)
      const candidates = routed.length > 0 ? routed : sameId
      return candidates.find((model) => model.quotaRate !== undefined) ?? candidates[0]
    }
    /** The reference estimate is a fixed synthetic turn, never observed billing. */
    const TYPICAL_TURNS_PER_MONTH_AT_BASE = 50_000
    const estimateRemainingTurns = (monthly, quota) => {
      if (quota?.kind === 'free') return { kind: 'free' }
      if (quota?.kind !== 'paid' || !Number.isFinite(quota.multiplier) || quota.multiplier < 0) return undefined
      if (quota.multiplier === 0) return { kind: 'free' }
      if (monthly?.known !== true || !Number.isFinite(monthly.remaining) || monthly.remaining < 0
        || !Number.isFinite(monthly.cap) || monthly.cap <= 0) return undefined
      const turns = (monthly.remaining / monthly.cap) * TYPICAL_TURNS_PER_MONTH_AT_BASE / quota.multiplier
      return Number.isFinite(turns) && turns >= 0 ? { kind: 'turns', turns } : undefined
    }
