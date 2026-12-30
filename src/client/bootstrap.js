    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')

    /**
     * The settings section this card edits.
     *
     * Since dsh 0.1.7 a section *is* a plugin entry, so the key is the row id
     * this bundle's patch declares — not a namespace the plugin registers. The
     * host reports its own row id through the bridge and the card rebinds if a
     * profile named the row differently; this constant is only the starting
     * guess.
     */
    const NS = 'commandcode'
    const BRIDGE = '/api/dsh-commandcode'
    /** Public client-slot ids for the sidebar console and composer quota pane. */
    const CONSOLE_PANEL_ID = 'commandcode-console'
    const QUOTA_MENU_ID = 'commandcode-quota-menu'
    const QUOTA_PANE_KEY = 'commandcode-quota-pane'

    /**
     * The two keys the Plugins page addresses this bundle's own configuration
     * by, since dsh 0.1.7-rc.2 moved a third-party bundle's config page here.
     *
     * The page declares three seats and keys them differently: `plugins.item`
     * by the registration `id`, `plugins.bundle.config` by the **bundle's npm
     * package name**, and `plugins.row.config` by `<package name>#<row id>`.
     * The row id is the one this bundle's `cordis.patch.yml` declares, which is
     * also the settings namespace — so the card's three seats all name the same
     * configuration, and a profile that renamed the row only has to be honoured
     * once.
     */
    const PACKAGE_NAME = '@plocr/dsh-commandcode'
    const ROW_CONFIG_KEY = `${PACKAGE_NAME}#${NS}`
    const DEFAULT_SOURCE_URL = 'https://api.commandcode.ai/provider/v1/models'
    const DEFAULT_CATALOG_URL = 'https://commandcode.ai/docs/plans/goat'
    const DEFAULT_BASE_URL = 'https://api.commandcode.ai/provider/v1'
    const DEFAULT_ALPHA_BASE_URL = 'https://api.commandcode.ai'
    const DEFAULT_API_KEY_ENV = 'COMMANDCODE_API_KEY'
    /** How often the account panel re-reads the account while the card is open. */
    const USAGE_REFRESH_MS = 60_000
    // Several public surfaces (settings, sidebar console, composer pane) can
    // show the same account. Automatic mounts share a short freshness window;
    // an explicit refresh button always bypasses it.
    const USAGE_SHARED_TTL_MS = 15_000
    const SESSION_USAGE_WINDOWS = [7, 30, 90]
    /** How long the "saved" confirmation stays up before it stops being news. */
    const SAVED_BADGE_MS = 4_000

    /**
     * The tiers, cheapest first, under the titles the vendor sells them by.
     *
     * These are the plugins' selectable tiers: GOAT, Pro and Max. Go is not
     * offered because Command Code refuses third-party harness API calls on
     * that plan. The order is the host's own (`describe.plans`), so the pills
     * and the tier cards cannot disagree about what "next tier up" means.
     */
    const PLANS = [
      { value: 'go', title: 'Go' },
      { value: 'goat', title: 'GOAT' },
      { value: 'pro', title: 'Pro' },
      { value: 'max', title: 'Max' },
    ]
    /**
     * Dashboard presets selectable in the single workspace page. `terminal`
     * is the default shown in the sidebar console: threshold rows + large
     * totals. `segmented` is a three-column window board; `gauge` is the
     * circular cycle instrument.
     */
    const DASHBOARD_STYLES = ['terminal', 'segmented', 'gauge']
    const resolveDashboardStyle = (value) => DASHBOARD_STYLES.includes(value) ? value : 'terminal'
    /**
     * Sidebar quota board presets, all designed for the narrow docked column.
     * `rows` preserves the original three detail rows; `rings` uses three
     * mini dials; `columns` is the shortest, three inline stat columns.
     */
    const SIDEBAR_QUOTA_STYLES = ['rows', 'rings', 'columns']
    const resolveSidebarQuotaStyle = (value) => SIDEBAR_QUOTA_STYLES.includes(value) ? value : 'rows'
    /** Composer-dock presets: inline readout, tiny meters, or tinted pills. */
    const COMPOSER_QUOTA_STYLES = ['inline', 'meters', 'pills']
    const resolveComposerQuotaStyle = (value) => COMPOSER_QUOTA_STYLES.includes(value) ? value : 'inline'
    const AUTO_SYNC_CHOICES = [
      { value: 60 * 60 * 1000, title: '1h' },
      { value: 3 * 60 * 60 * 1000, title: '3h' },
      { value: 6 * 60 * 60 * 1000, title: '6h' },
      { value: 12 * 60 * 60 * 1000, title: '12h' },
      { value: 24 * 60 * 60 * 1000, title: '24h' },
    ]
    /**
     * The interval options, plus the configured value when it is not one of them.
     *
     * The host accepts any interval at or above its one-minute floor, and this
     * card promises that a hand-edited `cordis.yml` still wins. A controlled
     * `<select>` whose value matches no option silently displays the first one,
     * so a profile syncing every fifteen minutes would read as "1h" here.
     */
    function intervalChoices(current) {
      if (AUTO_SYNC_CHOICES.some((choice) => choice.value === current)) {
        return AUTO_SYNC_CHOICES.map((choice) => h('option', { key: choice.value, value: String(choice.value) }, choice.title))
      }
      const title = Number.isFinite(current) ? formatDuration(current / 1000) : String(current)
      return [
        ...AUTO_SYNC_CHOICES.map((choice) => h('option', { key: choice.value, value: String(choice.value) }, choice.title)),
        h('option', { key: 'custom', value: String(current) }, title),
      ]
    }

    /** The route tail each wire protocol is published under. */
    const ROUTE_SUFFIX = { openai: 'autosync', anthropic: 'anthropic', responses: 'responses' }
    /** The provider key one tier's route is written to, mirrored from the host. */
    const providerKey = (plan, route) => `commandcode-${plan}-${ROUTE_SUFFIX[route] ?? ROUTE_SUFFIX.openai}`

    /**
     * The route slots in creation order, and what the card calls each one.
     *
     * The host states a slot's channel itself (`describe.targets[slot].channel`)
     * and that is what the card renders; this table is the fallback for a host
     * too old to send one, so a slot never reaches the screen unnamed.
     */
    const ROUTE_ORDER = ['openai', 'anthropic', 'responses']
    const ROUTE_LABELS = { openai: 'AutoSync', anthropic: 'Anthropic', responses: 'Responses' }
    /**
     * What a tier's provider name carries per slot, mirrored from the host.
     *
     * Two slots of one tier are one subscription over two protocols, so the
     * name has to say which protocol, or Settings → Models shows two rows that
     * read as the same provider written twice.
     */
    const CHANNEL_SUFFIX = { openai: '', anthropic: ' · Claude', responses: ' · Responses' }
    const providerDisplayName = (plan, route) => `Command | ${plan}${CHANNEL_SUFFIX[route] ?? ''}`
    /** The human title of a tier id, falling back to the id the host used. */
    const planTitle = (value) => PLANS.find((entry) => entry.value === value)?.title ?? String(value ?? '')
