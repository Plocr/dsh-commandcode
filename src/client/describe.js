    // ── what `describe` says, read defensively ──────────────────────────────
    /**
     * The tabs the merged provider card shows: one per route slot the host
     * reports, in creation order.
     *
     * The slot list comes from `describe.targets` rather than from a constant,
     * so a host that grows a fourth protocol shows up here without a client
     * release. A host that reports no targets at all still has three routes to
     * talk about, and the slots are fixed by the protocols the account is
     * served over, so the strip falls back to the known order instead of going
     * empty.
     */
    function providerTabs(targets) {
      const source = targets !== null && typeof targets === 'object' ? targets : {}
      const present = Object.keys(source)
      const slots = present.length === 0
        ? [...ROUTE_ORDER]
        : [...ROUTE_ORDER.filter((slot) => present.includes(slot)), ...present.filter((slot) => !ROUTE_ORDER.includes(slot))]
      return slots.map((slot) => ({
        slot,
        // The host's own channel name when it sends one; the local table is the
        // fallback for a host that sends no channel at all.
        label: typeof source[slot]?.channel === 'string' && source[slot].channel !== ''
          ? source[slot].channel
          : ROUTE_LABELS[slot] ?? slot,
        target: source[slot] ?? {},
      }))
    }

    /**
     * The tiers the options section renders, in the host's order.
     *
     * `describe.tiers` is the whole card: quota, documentation, and which tier
     * the account's own subscription is on. A host older than that field
     * reports only `plans`, and the cards still render from those, without
     * quota or a link, rather than the section disappearing.
     */
    function tierList(status) {
      // Never offer a tier this bundle has retired, even while a hot-reloaded
      // host still remembers it during an upgrade. Go is the historical case.
      const supported = new Set(PLANS.map((entry) => entry.value))
      const tiers = Array.isArray(status?.tiers)
        ? status.tiers.filter((tier) => tier !== null && typeof tier === 'object' && supported.has(tier.plan))
        : []
      if (tiers.length > 0) return tiers
      const plans = Array.isArray(status?.plans) ? status.plans.filter((plan) => supported.has(plan)) : []
      return plans.map((plan) => ({ plan, title: planTitle(plan) }))
    }

    /** The sizes one tier is sold in, cheapest first. Not every host states any. */
    function tierVariants(tier) {
      const variants = Array.isArray(tier?.variants) ? tier.variants : []
      return variants.filter((variant) => variant !== null && typeof variant === 'object')
    }

    /** Which dictionary entry labels each quota figure. */
    const QUOTA_COPY = {
      price: 'quotaPrice',
      fiveHour: 'usageFiveHour',
      weekly: 'usageWeekly',
      monthly: 'usageCreditsMonthly',
      premiumMonthly: 'quotaPremiumMonthly',
    }

    /**
     * One size's quota as labelled rows, in a fixed order: the price, the two
     * rolling windows, the monthly pool, then the premium half the Max sizes
     * split out.
     *
     * A figure the host did not state is left out rather than printed as a
     * zero, and an unknown key is dropped rather than labelled with itself:
     * the card does not put a raw field name in front of a reader.
     */
    function tierQuotaRows(variant) {
      const rows = []
      for (const key of Object.keys(QUOTA_COPY)) {
        const value = variant?.[key]
        if (typeof value === 'number' && Number.isFinite(value)) rows.push({ key, value })
      }
      return rows
    }

    /** One quota figure. The price is money per month; every cap is credits. */
    const quotaValue = (key, value, t) => (key === 'price'
      ? t.quotaPriceValue(formatDollars(value))
      : t.credits(formatCredits(value)))

    /**
     * One size of a tier as a single line: its own label, then every figure the
     * vendor states for it.
     *
     * One line per size is deliberate: Max is sold as 10x and 20x, and a card
     * that rendered only the first would quietly describe a plan the reader may
     * not be on.
     */
    function quotaLine(t, variant) {
      const parts = [String(variant?.label ?? '')]
      for (const row of tierQuotaRows(variant)) parts.push(`${t[QUOTA_COPY[row.key]]} ${quotaValue(row.key, row.value, t)}`)
      return parts.filter((part) => part.trim() !== '').join(' · ')
    }

    /**
     * What a tier's model count reads as, and whether it is an answer at all.
     *
     * `models` is what the tier admits, `live` how many of those the live model
     * list currently serves. Before any sync has read the catalog both are
     * null, and the card says that instead of printing a zero, which would read
     * as "this tier has no models" rather than "nobody has looked yet".
     */
    function tierModelLine(tier, t) {
      const models = Number.isFinite(tier?.models) ? tier.models : null
      const live = Number.isFinite(tier?.live) ? tier.live : null
      const free = Number.isFinite(tier?.free) ? tier.free : null
      if (models === null) return { unknown: true, text: t.tierModelsUnknown }
      const base = live === null ? t.models(models) : t.tierModels(models, live)
      // Stated only when the account is actually being served some: `0` here is
      // a claim, and "0 free" beside a tier reads as "none exist" rather than
      // "none right now". Each free model's own name carries the marker, in the
      // picker where the choice is made; this is the count for the tier.
      if (free === null || free === 0) return { unknown: false, text: base }
      return { unknown: false, text: `${base} · ${t.tierFree(free)}` }
    }

    /**
     * The generated routes that belong to another tier, as rows.
     *
     * The host states them in `describe.stale`; the card adds the tier's human
     * title, because a row reading `commandcode-pro-autosync` beside the bare
     * word `pro` still makes the reader do the mapping themselves.
     */
    function staleRoutes(stale) {
      if (!Array.isArray(stale)) return []
      return stale
        .filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.key === 'string' && entry.key !== '')
        .map((entry) => ({
          key: entry.key,
          plan: String(entry.plan ?? ''),
          slot: String(entry.slot ?? ''),
          models: Number.isFinite(entry.models) ? entry.models : null,
          title: planTitle(entry.plan),
        }))
    }

    /** Whether the active subscription itself was confirmed (not inferred from a fallback). */
    const subscriptionIdentityKnown = (subscription) => subscription !== null && typeof subscription === 'object'
      && subscription.activePlanKnown !== false && subscription.organizationSubscriptionUnavailable !== true
    /**
     * The tier the account's own subscription maps to, or null when it is
     * unknown, unmapped, or only inferred from an unconfirmed fallback.
     */
    const subscriptionPlan = (subscription) => subscriptionIdentityKnown(subscription)
      && subscription.tierKnown !== false
      && typeof subscription.plan === 'string' && subscription.plan !== '' ? subscription.plan : null
    /** Which subscription the host reported: the organization's or the personal one. */
    const subscriptionSource = (subscription) => (subscription?.source === 'organization' ? 'organization' : subscription?.source === 'personal' ? 'personal' : null)

    /**
     * The build the host half reported, or undefined when it cannot say one.
     *
     * The bridge never omits the field: it forwards the host's own version, and
     * that falls back to the literal string `unknown` when the manifest cannot be
     * read. Treating "absent" as the only unknown state meant the restart notice
     * could never fire and the header printed `vunknown` — a version number that
     * is not one — in exactly the state the notice exists for.
     */
    function statusVersion(status) {
      const value = status?.version
      return typeof value === 'string' && value !== '' && value !== 'unknown' ? value : undefined
    }

    /**
     * The account's own plan as a header tag, e.g. `GOAT（组织）`.
     *
     * Which subscription it is belongs in the tag: an organization seat and a
     * personal one are the same tier name over different billing, and a reader
     * who cannot tell them apart cannot tell which one the card is describing.
     * Null when no subscription was read, so the header stays silent rather
     * than claiming "unknown".
     */
    function subscriptionTagText(subscription, t) {
      if (subscription === null || subscription === undefined || typeof subscription !== 'object') return null
      if (!subscriptionIdentityKnown(subscription)) return null
      const title = String(subscription.title ?? '').trim() !== '' ? subscription.title : planTitle(subscription.plan)
      if (title === undefined || title === null || String(title) === '') return null
      const source = subscriptionSource(subscription)
      if (source === 'organization') return t.subscriptionOrganization(title)
      if (source === 'personal') return t.subscriptionPersonal(title)
      // No source: state the name the host read without claiming which
      // subscription it belongs to, because those are different billings.
      return String(title)
    }

    /**
     * The tier the account says it is on when that is not the tier in use.
     *
     * This is the one state the card exists to explain: the account's
     * subscription is what it is, the config says another tier, and nothing is
     * broken. The reader just has to be told which two facts disagree.
     */
    function subscriptionMismatch(subscription, plan) {
      const subscribed = subscriptionPlan(subscription)
      return subscribed === null || subscribed === plan ? null : subscribed
    }

    /**
     * One line per channel the sync did not create, with the upstream fact that
     * explains it.
     *
     * "Not generated: responses" is true and useless: the reader cannot tell
     * whether the vendor serves nothing on that protocol or whether every model
     * that advertises it prefers another channel — and the second case reads as
     * a feature the plugin silently dropped. The counts the sync already
     * computed separate the two, so the card can state which one it is.
     */
    function skippedChannelNotes(syncResult, t) {
      const skipped = Array.isArray(syncResult?.skipped) ? syncResult.skipped : []
      const channels = syncResult?.channels ?? {}
      return skipped.map((route) => {
        const channel = channels[route]
        const endpoint = typeof channel?.endpoint === 'string' ? channel.endpoint : undefined
        const advertised = channel?.advertised
        // Nothing to explain: say what the older syncs said rather than inventing
        // a reason the report does not carry.
        if (endpoint === undefined || typeof advertised !== 'number') return t.syncSkipped(String(route))
        if (advertised === 0) return t.syncSkippedNothing(String(route), endpoint)
        return t.syncSkippedPreferred(String(route), endpoint, advertised)
      })
    }

    /**
     * What each written route answered when the sync put a request on it.
     *
     * This is the only check in the plugin that observes the route rather than
     * the config: a 404 here means the URL does not exist, a 403 means the URL
     * exists and something else was refused, and no answer at all means the
     * network — three states the harness's own model path cannot tell apart.
     * A probe that was never attempted says so; one that was cancelled says
     * nothing, because nothing happened.
     */
    function routeProbeNotes(syncResult, t) {
      const routes = Array.isArray(syncResult?.routes) ? syncResult.routes : []
      const lines = []
      for (const entry of routes) {
        const probe = entry?.probe
        if (probe === null || probe === undefined || probe.skipped === 'cancelled') continue
        if (probe.skipped === 'no-credential') {
          lines.push(t.syncProbeSkipped(String(entry.key), t.syncProbeNoCredential))
          continue
        }
        if (probe.skipped !== undefined) {
          lines.push(t.syncProbeSkipped(String(entry.key), String(probe.detail ?? probe.skipped)))
          continue
        }
        const seconds = typeof probe.ms === 'number' ? (probe.ms / 1000).toFixed(1) : '?'
        const detail = String(probe.detail ?? '')
        if (probe.ok === true) {
          lines.push(t.syncProbeOk(String(entry.key), probe.status, seconds))
        } else if (probe.status === 404) {
          lines.push(t.syncProbeMissing(String(entry.key), probe.status, detail))
        } else if (probe.status === 401 || probe.status === 403) {
          lines.push(t.syncProbeRefused(String(entry.key), probe.status, detail))
        } else if (typeof probe.status === 'number') {
          lines.push(t.syncProbeFailed(String(entry.key), probe.status, detail))
        } else {
          lines.push(t.syncProbeUnreachable(String(entry.key), probe.ms))
        }
      }
      return lines
    }

    /** The provider name the configured tier's routes carry. */
    function providerName(status, plan) {
      const tier = tierList(status).find((entry) => entry.plan === plan)
      if (typeof tier?.provider === 'string' && tier.provider !== '') return tier.provider
      // A host that states no tiers still names the route it wrote the models
      // to, and that name is what Settings → Models shows the reader.
      const routeName = status?.targets?.openai?.displayName
      if (typeof routeName === 'string' && routeName !== '') return routeName
      // Neither: the naming rule this module already mirrors, so the card never
      // prints a bare key as its title.
      return providerDisplayName(plan, 'openai')
    }
