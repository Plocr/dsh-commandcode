    // ── registration ────────────────────────────────────────────────────────
    exports.inject = ['slots', 'locale', 'configForms']

    exports.apply = function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-commandcode-goat: dictionaries')
      const bound = ctx.locale.bind(NS)
      /**
       * The active locale's dictionary as an object, resolved fresh on every
       * face read: entries are either finished strings or formatting
       * functions, and the card reads them by name. Resolving here rather than
       * caching means a locale change reaches the next render.
       */
      const dictionary = () => {
        const entries = {}
        for (const key of Object.keys(zh)) {
          const value = bound(key)
          entries[key] = value === undefined || value === null ? key : value
        }
        return entries
      }
      const controller = createController(ctx, dictionary)
      const management = createManagementController(ctx, controller, dictionary)
      controller.attachManagement(management.actions)
      const face = () => ({ store: controller.store, actions: controller.actions, management, t: dictionary() })

      /**
       * The card is registered into the three surfaces DSH 0.3 gives a
       * third-party bundle, and they are different entry points to one card:
       *
       *   - `settings.section` — a page in **Settings**. DSH 0.2.2-rc.3 removed
       *     the old `settings.plugins.tab` slot; `settings.section` is its
       *     replacement and gives the plugin a stable seat in Settings.
       *   - `plugins.bundle.config` / `plugins.row.config` — the bundle's own
       *     configuration, keyed by package name and by
       *     `<package name>#<row id>`. The Plugins page opens these from the
       *     bundle card, the row's configure control, and the plugin's detail
       *     page.
       *
       * `plugins.item` is deliberately not registered: DSH 0.3 documents that
       * list as the official built-in plugins and directs third-party bundles
       * to the two configuration seats above. Registering there duplicated the
       * card under the wrong group.
       *
       * Every seat renders the same card from the same controller, so they
       * cannot disagree about state. The non-`page` views — the item card's
       * one-liner, and a row page that falls back to it when the package has no
       * description — get the summary instead, which needs no controls.
       *
       * The Plugins page draws the plugin's label above its seats, so those
       * answers use `chrome: false`. Settings has no title above a section and
       * keeps the card's own header.
       */
      /** The card's own header, for the one seat that has no title above it. */
      const page = (props) => h(SettingsPage, props)
      /** The same card under a shell that already printed the plugin's name. */
      const pageWithoutHeader = (props) => h(SettingsPage, { ...props, chrome: false })
      /** Every seat answers both views the panel dispatches it with. */
      const view = (Card) => (props) => (props.view === 'page' ? Card(props) : h(CommandCodeSummary, props))

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: NS,
        order: 60,
        label: () => bound('tabLabel'),
        locale: NS,
        inject: face,
      }, page))

      /**
       * The bundle key is the package name, so this one page covers the whole
       * bundle. It is registered without `id` — the ledger reads `key` here,
       * and an `id` would be a second name for the same page.
       */
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: PACKAGE_NAME,
        order: 60,
        label: () => bound('title'),
        locale: NS,
        inject: face,
      }, view(pageWithoutHeader)))

      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config',
        key: ROW_CONFIG_KEY,
        order: 60,
        label: () => bound('title'),
        locale: NS,
        inject: face,
      }, view(pageWithoutHeader)))
    }

    /** Pure helpers, exposed so the test suite can pin them without React. */
    exports.__internals = {
      parseIds,
      percentOf,
      percentValue,
      formatPercent,
      formatDollars,
      formatCredits,
      dollarRangeOf,
      formatDuration,
      formatCount,
      formatMoney,
      sameList,
      providerKey,
      providerDisplayName,
      providerTabs,
      providerName,
      planTitle,
      tierList,
      tierVariants,
      tierQuotaRows,
      quotaLine,
      tierModelLine,
      staleRoutes,
      subscriptionTagText,
      subscriptionMismatch,
      statusVersion,
      PLANS,
      ROUTE_ORDER,
      ROUTE_LABELS,
      QUOTA_COPY,
      TEXT_FIELDS,
      BOOL_FIELDS,
      BOOL_COPY,
    }
    return module.exports
