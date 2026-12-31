    // ── registration ────────────────────────────────────────────────────────
    exports.inject = ['slots', 'locale', 'configForms']

    exports.apply = function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-commandcode: dictionaries')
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
       * One workspace, one entry. The Configuration seats in DSH Settings and
       * the plugin detail were intentionally unregistered: the public sidebar
       * panel list is the only entry and its keyed `main` slot renders the
       * complete workspace (overview dashboard, models, usage/alerts, settings
       * and dashboard appearance). The model menu entry and its quota popover
       * are also removed; the sidebar footer board remains the quiet glance.
       *
       * No private host UI packages are imported. Every surface still reads
       * from the same controller instance and this activation's slots.
       */
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: CONSOLE_PANEL_ID,
        order: 60,
        label: () => bound('consoleLabel'),
        locale: NS,
      }, (props) => h(CommandCodeMark, { size: props.size })))
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: CONSOLE_PANEL_ID,
        locale: NS,
        inject: face,
      }, (props) => h(SettingsPage, { ...props, workspace: true })))

      ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
        name: 'conversation.input.model.label',
        locale: NS,
        inject: face,
      }, (props) => h(ModelPickerLabel, props)))
      // A quiet, always-visible quota board above the sidebar footer, matching
      // the reference provider's interaction model. Public slot only.
      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'commandcode-sidebar-quota',
        order: 100,
        locale: NS,
        inject: face,
      }, (props) => h(SidebarQuotaWidget, props)))

      // Mini account reading on DSH's public composer status strip, after the
      // built-in activity (order 0) and token usage (order 1) pills.
      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock',
        id: 'commandcode-composer-quota',
        order: 2,
        locale: NS,
        inject: face,
      }, (props) => h(ComposerQuotaPill, props)))

      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock', id: 'commandcode-composer-cost', order: 3, locale: NS, inject: face,
      }, (props) => h(ComposerSessionCost, props)))
      ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
        name: 'conversation.chat.turnTail', id: 'commandcode-turn-cost', order: 10, locale: NS, inject: face,
      }, (props) => h(TurnTailSessionCost, props)))
    }

    /** Pure helpers, exposed so the test suite can pin them without React. */
    exports.__internals = {
      parseIds,
      percentOf,
      percentValue,
      formatPercent,
      formatQuotaMultiplier,
      formatDollars,
      formatCredits,
      findQuotaModel,
      estimateRemainingTurns,
      TYPICAL_TURNS_PER_MONTH_AT_BASE,
      dollarRangeOf,
      formatDuration,
      formatCount,
      formatMoney,
      sameList,
      sessionUsageCsv,
      sessionUsageRangeSummary,
      sessionUsageRangeReport,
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
      SIDEBAR_QUOTA_STYLES,
      resolveSidebarQuotaStyle,
      COMPOSER_QUOTA_STYLES,
      resolveComposerQuotaStyle,
    }
    return module.exports
