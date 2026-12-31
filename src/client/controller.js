    // ── controller ──────────────────────────────────────────────────────────
    /** Stable host codes mapped to concise, actionable copy; raw text stays as technical detail. */
    const SYNC_ERROR_COPY = {
      'config-changed': 'syncErrConfigChanged',
      'preview-stale': 'syncErrPreviewStale',
      'sync-busy': 'syncErrBusy',
      'fetch-failed': 'syncErrFetch',
      'catalog-unavailable': 'syncErrCatalog',
      'settings-read-only': 'syncErrReadOnly',
      'settings-unavailable': 'syncErrSettings',
      'provider-plugin-missing': 'syncErrProviderMissing',
      'protocol-conflict': 'syncErrProtocolConflict',
      'settings-conflict': 'syncErrConflict',
      'settings-rejected': 'syncErrRejected',
      'no-api-key': 'syncErrNoKey',
      'api-key-rejected': 'syncErrApiKeyRejected',
      'key-verify-unavailable': 'syncErrKeyVerifyUnavailable',
      'key-verify-network': 'syncErrKeyVerifyNetwork',
      'key-verify-rate-limited': 'syncErrKeyVerifyRateLimited',
      'key-verify-quota-exhausted': 'syncErrKeyVerifyQuotaExhausted',
      'credentials-unavailable': 'syncErrCredentialsUnavailable',
      'credentials-read-only': 'syncErrCredentialsReadOnly',
      'credentials-write-failed': 'syncErrCredentialsWriteFailed',
      'credentials-clear-failed': 'syncErrCredentialsClearFailed',
      'nothing-to-write': 'syncErrNothing',
    }
    function localizeError(error, dictionary) {
      const t = dictionary()
      const code = typeof error?.code === 'string' ? error.code : ''
      const key = SYNC_ERROR_COPY[code]
      const raw = error instanceof Error ? error.message : String(error ?? '')
      const message = key === undefined ? raw : (t[key] ?? raw)
      return {
        message,
        code: code === '' ? null : code,
        detail: key !== undefined && raw !== '' && raw !== message ? raw : null,
      }
    }
    /** Hide duplicated single-account/internal provider entries while the pool is active. */
    function markMultiAccountVisibility(active) {
      if (typeof document === 'undefined' || !document.body) return
      document.body.classList.toggle('ccg-multi-account-active', active === true)
    }
    /** Move focus after the next committed render without retaining a live timer. */
    function focusLater(selector) {
      if (typeof document === 'undefined') return
      setTimeout(() => {
        const target = document.querySelector(selector)
        if (target && typeof target.focus === 'function') target.focus()
      }, 0)
    }
    function markMultiAccountFromStatus(status) {
      markMultiAccountVisibility(status?.multiAccount?.active === true)
    }
    function markMultiAccountFromPool(data) {
      markMultiAccountVisibility(data?.enabled === true && data?.registered === true)
    }

    /**
     * Owns the card's staged draft, the writes it makes through the client
     * settings scope, and the host data it mirrors.
     */
    function createController(ctx, dictionary) {
      const lifetime = new AbortController()
      let statusPending
      let usagePending
      let savePending
      let syncPending
      let prunePending
      let savedTimer
      let refreshManagement
      let invalidateSyncPreview
      let invalidateConfigPreviews
      const dirtyKeys = new Set()
      ctx.effect(() => () => {
        lifetime.abort()
        clearTimeout(savedTimer)
        markMultiAccountVisibility(false)
      }, 'dsh-commandcode: card requests')
      const requestBridge = (path, body) => callBridge(path, body, lifetime.signal)
      /** Same transport grammar as the host, checked before anything leaves the card. */
      const checkApiKeyDraft = (raw) => {
        const value = typeof raw === 'string' ? raw.trim() : ''
        if (value === '') return { ok: false, reason: 'empty' }
        if (value.length > 16384 || /[^\x21-\x7E]/.test(value)) return { ok: false, reason: 'illegalCharacters' }
        return { ok: true, value }
      }
      /**
       * The form for this plugin's own entry, and the entry id it is bound to.
       *
       * `configForms.get(id)` returns the shared form for a host plugin entry,
       * keyed by that entry's row id. The id is the profile's to choose, so the
       * card starts from the one its patch declares and rebinds when the host
       * reports a different one.
       */
      let entryId = NS
      let scope = ctx.configForms?.get(entryId)
      let unsubscribeScope
      const bind = (id) => {
        if (typeof id !== 'string' || id === '' || id === entryId) return
        unsubscribeScope?.()
        entryId = id
        scope = ctx.configForms?.get(id)
        if (scope?.subscribe) unsubscribeScope = scope.subscribe(() => sync())
        sync()
      }
      const store = createStore({
        fields: {
          plan: 'goat',
          webSearch: false,
          autoSync: true,
          autoEnableNewModels: true,
          resilientModelRetries: true,
          pruneOtherPlans: true,
          autoSyncIntervalMs: 6 * 60 * 60 * 1000,
          includeReasoningEfforts: true,
          defaultReasoningEffort: 'medium',
          enableUsageTool: true,
          dashboardStyle: 'terminal',
          showSidebarQuota: true,
          showComposerQuota: true,
          composerQuotaStyle: 'inline',
          onboardingCompleted: false,
          sidebarQuotaStyle: 'rows',
        },
        overrides: {},
        dirty: false,
        phase: 'idle',
        error: null,
        status: null,
        statusError: null,
        sync: { phase: 'idle', result: undefined, error: null, errorCode: null, errorDetail: null, errorAt: null },
        prune: { phase: 'idle', result: undefined, error: null },
        usage: { phase: 'idle', report: undefined, error: null },
        // API key input is write-only and separate from the config draft. Only
        // progress, an error message, or a confirmation lives here — never the
        // saved key or the draft the reader typed.
        key: { phase: 'idle', error: null, notice: null },
      })

      /**
       * What a save would do for one field: nothing, a write, or a clear.
       *
       * Comparing against the *resolved* value rather than the user layer is
       * what keeps a save from writing an override that states what the
       * composition already said — and clearing an emptied text field back to
       * the layer below, rather than storing an empty string that means
       * something else to the host.
       */
      const planFor = (key, staged) => {
        const snapshot = scope?.getSnapshot()
        const resolved = snapshot?.value?.[key]
        const user = snapshot?.user
        const overridden = user !== undefined && Object.hasOwn(user, key)
        const spec = TEXT_FIELDS.find((field) => field.key === key)

        if (BOOL_FIELDS.includes(key)) {
          return staged === (resolved === true) ? undefined : { write: 'set', value: staged === true }
        }
        if (spec === undefined) {
          return staged === resolved ? undefined : { write: 'set', value: staged }
        }
        if (spec.kind === 'list') {
          const list = parseIds(staged)
          if (list.length === 0) return overridden ? { write: 'unset' } : undefined
          return sameList(list, Array.isArray(resolved) ? resolved : []) ? undefined : { write: 'set', value: list }
        }
        const text = String(staged ?? '').trim()
        if (text === '') return overridden ? { write: 'unset' } : undefined
        return text === resolved ? undefined : { write: 'set', value: text }
      }

      /** Pull the resolved section back into the staged draft. */
      const sync = (discardDraft = false) => {
        if (!scope || typeof scope.getSnapshot !== 'function') return
        const snapshot = scope.getSnapshot()
        const value = snapshot?.value ?? {}
        const user = snapshot?.user ?? {}
        const fields = {
          plan: value.plan ?? 'goat',
          webSearch: value.webSearch === true,
          // Absent means "on", matching the host's schema default: the plugin
          // exists to make the subscription selectable, and a route that is
          // never created is a plugin that looks like it did nothing.
          autoSync: value.autoSync !== false,
          autoEnableNewModels: value.autoEnableNewModels !== false,
          resilientModelRetries: value.resilientModelRetries !== false,
          // Same convention as `autoSync`: the host's schema default is on, and
          // the card must read an absent field the way the host does.
          pruneOtherPlans: value.pruneOtherPlans !== false,
          autoSyncIntervalMs: value.autoSyncIntervalMs ?? 6 * 60 * 60 * 1000,
          includeReasoningEfforts: value.includeReasoningEfforts !== false,
          defaultReasoningEffort: value.defaultReasoningEffort ?? 'medium',
          enableUsageTool: value.enableUsageTool !== false,
          dashboardStyle: resolveDashboardStyle(value.dashboardStyle),
          showSidebarQuota: value.showSidebarQuota !== false,
          showComposerQuota: value.showComposerQuota !== false,
          composerQuotaStyle: resolveComposerQuotaStyle(value.composerQuotaStyle),
          onboardingCompleted: value.onboardingCompleted === true,
          sidebarQuotaStyle: resolveSidebarQuotaStyle(value.sidebarQuotaStyle),
        }
        for (const spec of TEXT_FIELDS) {
          fields[spec.key] = spec.kind === 'list'
            ? (Array.isArray(value[spec.key]) ? value[spec.key].join(', ') : '')
            : (value[spec.key] ?? '')
        }
        const overrides = {}
        for (const key of DRAFT_KEYS) overrides[key] = Object.hasOwn(user, key)
        if (discardDraft) dirtyKeys.clear()
        const draft = store.getSnapshot().fields
        for (const key of [...dirtyKeys]) {
          // An edit that lands back on the value the host already serves is not a
          // pending change. Keeping it dirty froze that field against every later
          // host refresh and left a Save button offering a write nobody wanted.
          if (planFor(key, draft[key]) === undefined) dirtyKeys.delete(key)
          else fields[key] = draft[key]
        }
        store.update({ fields, overrides, dirty: dirtyKeys.size > 0 })
      }

      const edit = (key, next) => {
        if (lifetime.signal.aborted) return
        dirtyKeys.add(key)
        const fields = { ...store.getSnapshot().fields, [key]: next }
        store.update({ fields, dirty: true, phase: 'idle', error: null })
        // A staged edit changes what the next sync baseline will be; a preview
        // produced before it no longer describes what Create / Update would do.
        invalidateSyncPreview?.()
      }

      const refreshStatus = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (statusPending) return statusPending
        statusPending = (async () => {
          try {
            const status = await requestBridge('/describe', {})
            if (lifetime.signal.aborted) return
            store.update({ status, statusError: null })
            markMultiAccountFromStatus(status)
            // The profile owns the row id, so the form to bind is whatever the
            // host says it composed — not the id this bundle shipped with.
            bind(status?.entryId)
          } catch (error) {
            if (lifetime.signal.aborted) return
            store.update({ status: null, statusError: error instanceof Error ? error.message : String(error) })
          }
        })().finally(() => { statusPending = undefined })
        return statusPending
      }

      /**
       * Write one field and report whether the Host actually took it.
       *
       * `set`/`unset` resolve to a **boolean** — "whether the Host accepted the
       * write, after any recovery read" — and answer `false` for a refused
       * mutation (revision conflict, a namespace this deployment cannot write)
       * as well as for a form whose persistence is `memory`, without throwing.
       * Awaiting them and discarding the answer is what let the card print
       * "已保存 / Saved" over a write that never landed, and then quietly put the
       * old values back on the next read.
       */
      const write = async (op, key, value) => {
        const accepted = op === 'unset' ? await scope.unset(key) : await scope.set(key, value)
        if (accepted !== true) throw new Error(dictionary().writeRefused)
      }

      /**
       * Commit the staged draft.
       *
       * @returns how many fields the Host refused — zero when everything landed.
       *   The count is what lets Create / Update refuse to run against a config
       *   the reader did not actually manage to save.
       */
      const saveOnce = async () => {
        if (!scope) {
          store.update({ error: dictionary().settingsUnavailable })
          return 1
        }
        if (scope.getSnapshot?.()?.writable === false) {
          store.update({ error: dictionary().settingsReadOnly })
          return 1
        }
        store.update({ phase: 'saving', error: null })
        const staged = Object.fromEntries(Object.entries(store.getSnapshot().fields)
          .filter(([key]) => dirtyKeys.has(key)))
        const failures = []
        const planned = Object.entries(staged).map(([key, value]) => ({ key, value, plan: planFor(key, value) }))
        if (typeof scope.mutate === 'function') {
          const ops = planned.filter(({ plan }) => plan).map(({ key, plan }) => ({ op: plan.write, path: [key],
            ...plan.write === 'set' ? { value: plan.value } : {} }))
          try {
            if (ops.length && await scope.mutate(ops) !== true) throw new Error(dictionary().writeRefused)
            if (lifetime.signal.aborted) return 1
            for (const { key, value } of planned) if (store.getSnapshot().fields[key] === value) dirtyKeys.delete(key)
          } catch (error) { failures.push(error instanceof Error ? error.message : String(error)) }
        } else for (const [key, value] of Object.entries(staged)) {
          if (lifetime.signal.aborted) return 1
          const plan = planFor(key, value)
          if (plan === undefined) {
            if (store.getSnapshot().fields[key] === value) dirtyKeys.delete(key)
            continue
          }
          try {
            await write(plan.write, key, plan.value)
            if (lifetime.signal.aborted) return 1
            if (store.getSnapshot().fields[key] === value) dirtyKeys.delete(key)
          } catch (error) {
            failures.push(`${key}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        sync()
        // A status read that was already in flight when this save started
        // describes the section *before* the write, so the refresh that follows
        // a mutation must not be served by it.
        // A committed write changes the config baseline both previews were
        // computed against.
        invalidateConfigPreviews?.()
        await refreshStatusAfter()
        if (lifetime.signal.aborted) return 1
        if (failures.length > 0) {
          store.update({ phase: 'idle', error: failures.join('\n') })
          return failures.length
        }
        store.update({ phase: store.getSnapshot().dirty ? 'idle' : 'saved', error: null })
        // Plan/capability changes made here also change what the Models page
        // considers published, so refresh its mirror after a committed save.
        if (typeof refreshManagement === 'function') void refreshManagement()
        // The badge celebrates one write, it does not describe a state. Without
        // this it stayed on screen for the rest of the session, including past a
        // later sync failure, which reads as "everything is fine" at the exact
        // moment it is not. `unref` where the runtime has it, so a pending
        // confirmation never holds a process open.
        clearTimeout(savedTimer)
        const handle = savedTimer = setTimeout(() => {
          if (store.getSnapshot().phase === 'saved') store.update({ phase: 'idle' })
        }, SAVED_BADGE_MS)
        if (typeof handle?.unref === 'function') handle.unref()
        return 0
      }

      // Repeated clicks share the current commit; newer edits remain a draft
      // for a subsequent save instead of racing a second set of host writes.
      const save = () => {
        if (lifetime.signal.aborted) return Promise.resolve(1)
        if (savePending) return savePending
        savePending = saveOnce().finally(() => { savePending = undefined })
        return savePending
      }

      const reset = async (key) => {
        if (!scope || lifetime.signal.aborted) return
        const before = store.getSnapshot().fields[key]
        try {
          await write('unset', key)
          if (lifetime.signal.aborted) return
          if (store.getSnapshot().fields[key] === before) dirtyKeys.delete(key)
          sync()
          invalidateConfigPreviews?.()
        } catch (error) {
          store.update({ error: error instanceof Error ? error.message : String(error) })
        }
      }

      const runSync = async (dryRun) => {
        store.update({ sync: { phase: 'running', result: undefined, error: null, errorCode: null, errorDetail: null, errorAt: null } })
        try {
          const result = await requestBridge('/sync', { dryRun: dryRun === true })
          if (lifetime.signal.aborted) return
          store.update({ sync: { phase: 'idle', result, error: null, errorCode: null, errorDetail: null, errorAt: null } })
          // Writing routes changes the published baseline a staged preview or
          // import signature refers to.
          invalidateConfigPreviews?.()
          // `refreshUsage` also re-reads the status, so one call after an action
          // leaves every panel describing the same moment.
          await refreshUsageAfter()
          if (typeof refreshManagement === 'function') await refreshManagement()
        } catch (error) {
          if (lifetime.signal.aborted) return
          const localized = localizeError(error, dictionary)
          store.update({
            sync: { phase: 'idle', result: undefined, error: localized.message, errorCode: localized.code, errorDetail: localized.detail, errorAt: Date.now() },
          })
          // A refused sync is exactly when the route list and the key state are
          // worth re-reading, so the card cannot report a stale reason twice.
          await refreshStatusAfter()
        }
      }

      /**
       * Create / Update: commit a staged choice first, then write the routes.
       *
       * The button sits beside the tier picker, and the picker stages a draft —
       * so without this, choosing Pro and pressing Create / Update wrote GOAT,
       * because `/sync` reads the *host's* config and the draft had never been
       * saved. The card then showed Pro's figures over a route set built for
       * GOAT. Saving first is what makes the button mean what its neighbour
       * says; a refused write stops the sync rather than writing a tier the
       * reader did not choose.
       */
      const syncSelectionOnce = async () => {
        if (store.getSnapshot().dirty === true) {
          const refused = await save()
          if (refused > 0 || store.getSnapshot().dirty) return
        }
        await runSync(false)
      }
      const syncSelection = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (syncPending) return syncPending
        syncPending = syncSelectionOnce().finally(() => { syncPending = undefined })
        return syncPending
      }

      /**
       * Remove the routes another tier left behind.
       *
       * No plan travels with the request: the host removes what its own config
       * calls stale, which is not necessarily what this card has staged and not
       * saved. The status is re-read straight after, because the list that
       * justified the button is the thing that just changed.
       */
      const pruneOnce = async () => {
        store.update({ prune: { phase: 'running', result: undefined, error: null } })
        try {
          const result = await requestBridge('/prune')
          if (lifetime.signal.aborted) return
          store.update({ prune: { phase: 'idle', result, error: null } })
          invalidateConfigPreviews?.()
        } catch (error) {
          if (lifetime.signal.aborted) return
          store.update({
            prune: { phase: 'idle', result: undefined, error: error instanceof Error ? error.message : String(error) },
          })
        }
        // The list that justified the button is the thing that just changed, so
        // this read must be issued after the removal, not joined to one that was
        // already in flight before it.
        await refreshStatusAfter()
      }
      const prune = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (prunePending) return prunePending
        prunePending = pruneOnce().finally(() => { prunePending = undefined })
        return prunePending
      }

      const updateKeyState = (patch) => {
        if (!lifetime.signal.aborted) store.update({ key: { ...store.getSnapshot().key, ...patch } })
      }
      const clearKeyFeedback = () => {
        const current = store.getSnapshot().key
        if (current?.error !== null || current?.notice !== null) updateKeyState({ error: null, notice: null })
      }
      const keyFailure = (error) => localizeError(error, dictionary).message

      /**
       * Save the pasted API key through the host bridge into DSH's credential
       * store. The value is deliberately not copied into the controller's
       * snapshot, config draft, console or confirmation text.
       */
      const saveKey = async (raw) => {
        if (lifetime.signal.aborted) return false
        const checked = checkApiKeyDraft(raw)
        if (!checked.ok) {
          updateKeyState({ phase: 'idle', error: checked.reason === 'empty' ? dictionary().apiKeyEmpty : dictionary().apiKeyInvalid, notice: null })
          return false
        }
        updateKeyState({ phase: 'saving', error: null, notice: null })
        try {
          await requestBridge('/manage', { action: 'api-key', op: 'save', apiKey: checked.value })
          if (lifetime.signal.aborted) return false
          updateKeyState({ phase: 'done', error: null, notice: dictionary().apiKeySaved })
          await refreshStatusAfter()
          return true
        } catch (error) {
          if (!lifetime.signal.aborted) updateKeyState({ phase: 'idle', error: keyFailure(error), notice: null })
          return false
        }
      }

      /** Remove only the stored copy. The refreshed status states any env fallback. */
      const clearKey = async () => {
        if (lifetime.signal.aborted) return false
        updateKeyState({ phase: 'clearing', error: null, notice: null })
        try {
          const result = await requestBridge('/manage', { action: 'api-key', op: 'clear' })
          if (lifetime.signal.aborted) return false
          const stillFromEnvironment = result?.configured === true && result?.source === 'environment'
          updateKeyState({
            phase: 'done', error: null,
            notice: stillFromEnvironment ? dictionary().apiKeyClearedEnv(result.envName ?? store.getSnapshot().status?.apiKeyEnv ?? DEFAULT_API_KEY_ENV) : dictionary().apiKeyCleared,
          })
          await refreshStatusAfter()
          return true
        } catch (error) {
          if (!lifetime.signal.aborted) updateKeyState({ phase: 'idle', error: keyFailure(error), notice: null })
          return false
        }
      }

      /** Validate the saved/environment key through read-only account endpoints. */
      const verifyKey = async () => {
        if (lifetime.signal.aborted) return false
        updateKeyState({ phase: 'verifying', error: null, notice: null })
        try {
          const result = await requestBridge('/manage', { action: 'api-key', op: 'verify' })
          if (lifetime.signal.aborted) return false
          const plan = result?.verifiedPlan ?? result?.plan ?? null
          const account = result?.verifiedAccount ?? result?.account ?? null
          updateKeyState({ phase: 'done', error: null, notice: dictionary().apiKeyVerifiedNotice(plan, account) })
          await refreshStatusAfter()
          return true
        } catch (error) {
          if (!lifetime.signal.aborted) updateKeyState({ phase: 'idle', error: keyFailure(error), notice: null })
          await refreshStatusAfter().catch(() => {})
          return false
        }
      }

      let usageLoadedAt = 0
      const refreshUsage = (options = {}) => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (usagePending) return usagePending
        if (options.ifFresh === true && usageLoadedAt > 0 && Date.now() - usageLoadedAt < USAGE_SHARED_TTL_MS) {
          return Promise.resolve()
        }
        usagePending = (async () => {
          const previous = store.getSnapshot().usage.report
          store.update({ usage: { phase: 'loading', report: previous, error: null } })
          try {
            const report = await requestBridge('/usage', {})
            if (lifetime.signal.aborted) return
            usageLoadedAt = Date.now()
            store.update({ usage: { phase: 'ready', report, error: null } })
          } catch (error) {
            if (lifetime.signal.aborted) return
            store.update({
              usage: { phase: 'error', report: previous, error: error instanceof Error ? error.message : String(error) },
            })
          }
          // Reading the account is also the moment to re-check whether its key
          // resolves: the credential document is loaded and hot-reloaded by the
          // host, so a pill that said "not configured" a moment ago may be stale.
          // Joining a read already in flight is fine here — this one asks about
          // the key, not about a mutation this call just made.
          await refreshStatus()
        })().finally(() => { usagePending = undefined })
        return usagePending
      }

      /**
       * Re-read after a mutation, rather than joining a read that predates it.
       *
       * `refreshStatus`/`refreshUsage` share their in-flight request, which is
       * what makes a burst of callers cost one round trip — but the request a
       * caller joins may have been issued before the write it is meant to
       * report on. Waiting it out and asking again is the only way to be sure
       * the card describes the state after the action, not before it.
       */
      const refreshStatusAfter = async () => {
        await statusPending?.catch(() => {})
        return refreshStatus()
      }
      const refreshUsageAfter = async () => {
        await usagePending?.catch(() => {})
        return refreshUsage()
      }

      if (scope?.subscribe) unsubscribeScope = scope.subscribe(() => sync())
      ctx.effect(() => () => unsubscribeScope?.())
      sync()
      void refreshStatus()
      // Usage is read lazily when its own panel mounts; opening Settings or
      // merely loading the plugin must not fan out five upstream account reads.

      /**
       * The windows move on their own, so the panel re-reads them on a cadence
       * rather than only when asked.
       *
       * The tick is gated on the usage panel itself being mounted and shown,
       * not merely on some `.ccg-root` existing elsewhere (the Models page and
       * closed plugin seats share the controller but never display usage).
       */
      ctx.effect(() => {
        const onScreen = () => typeof document === 'undefined'
          || (document.hidden !== true && isElementVisible('[data-ccg-usage]'))
        const timer = setInterval(() => {
          if (onScreen()) void refreshUsage()
        }, USAGE_REFRESH_MS)
        timer?.unref?.()
        const onVisibilityChange = () => {
          if (onScreen()) void refreshUsage()
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisibilityChange)
        }
        return () => {
          clearInterval(timer)
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisibilityChange)
          }
        }
      }, 'dsh-commandcode: usage cadence')

      /**
       * Re-read everything the host knows: the draft, the routes and the account.
       *
       * The header's 重新读取 / Reload button means "ask again", and the local
       * re-read it used to do could not change a single pixel unless the draft
       * was dirty. Discarding a draft is a different action and keeps its own
       * name, so the footer button still says 放弃修改 / Discard.
       */
      const reload = async () => {
        // Re-reads the host's values into every field the reader has not edited;
        // an unsaved edit survives, because dropping one is what the footer's
        // 放弃修改 / Discard button is for.
        sync()
        await Promise.all([refreshStatus(), refreshUsage()])
      }

      /**
       * Appearance choices are preferences, not part of a staged provider
       * draft. Write the single dashboard style token immediately and keep the
       * previous style if the host refuses it. Other unsaved edits stay in the
       * draft because `sync` preserves dirty keys.
       */
      const setDashboardStyle = async (style) => {
        const next = resolveDashboardStyle(style)
        const previous = resolveDashboardStyle(store.getSnapshot().fields.dashboardStyle)
        if (next === previous) return true
        store.update({ fields: { ...store.getSnapshot().fields, dashboardStyle: next }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', 'dashboardStyle', next)
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          const current = store.getSnapshot().fields
          store.update({ fields: { ...current, dashboardStyle: previous }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      /**
       * Show/hide the sidebar footer quota card. Like the dashboard style this
       * is an immediate presentation preference, not staged provider config:
       * the footer widget reads the same main store, so it disappears or
       * returns in the same optimistic update. A refused write restores the
       * previous visibility and leaves other draft edits untouched.
       */
      const setSidebarQuotaVisible = async (visible) => {
        const next = visible === true
        const previous = store.getSnapshot().fields.showSidebarQuota !== false
        if (next === previous) return true
        store.update({ fields: { ...store.getSnapshot().fields, showSidebarQuota: next }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', 'showSidebarQuota', next)
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          const current = store.getSnapshot().fields
          store.update({ fields: { ...current, showSidebarQuota: previous }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      /**
       * Show/hide only the ambient composer-dock usage reading. The dock pill
       * subscribes to this same store, so its visibility changes in the same
       * optimistic update. Failure restores the previous visibility; the
       * sidebar card and the user's other preferences stay untouched.
       */
      const setComposerQuotaVisible = async (visible) => {
        const next = visible === true
        const previous = store.getSnapshot().fields.showComposerQuota !== false
        if (next === previous) return true
        store.update({ fields: { ...store.getSnapshot().fields, showComposerQuota: next }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', 'showComposerQuota', next)
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          const current = store.getSnapshot().fields
          store.update({ fields: { ...current, showComposerQuota: previous }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      /**
       * Apply a boolean feature preference immediately. A switch is the user's
       * decision, so off really means off and on really means on without a
       * second Save click. Other staged draft fields stay untouched and remain
       * savable; a refused write rolls only this switch back.
       */
      const setBooleanOption = async (key, value) => {
        if (!BOOL_FIELDS.includes(key)) return false
        const next = value === true
        const previous = store.getSnapshot().fields[key] === true
        if (next === previous) return true
        store.update({ fields: { ...store.getSnapshot().fields, [key]: next }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', key, next)
          dirtyKeys.delete(key)
          const fields = { ...store.getSnapshot().fields, [key]: next }
          store.update({ fields, dirty: dirtyKeys.size > 0, phase: 'idle', error: null })
          invalidateSyncPreview?.()
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          const current = store.getSnapshot().fields
          store.update({ fields: { ...current, [key]: previous }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      const setSidebarQuotaStyle = async (style) => {
        const next = resolveSidebarQuotaStyle(style)
        const previous = resolveSidebarQuotaStyle(store.getSnapshot().fields.sidebarQuotaStyle)
        if (next === previous) return true
        store.update({ fields: { ...store.getSnapshot().fields, sidebarQuotaStyle: next }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', 'sidebarQuotaStyle', next)
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          const current = store.getSnapshot().fields
          store.update({ fields: { ...current, sidebarQuotaStyle: previous }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      const setComposerQuotaStyle = async (style) => {
        const next = resolveComposerQuotaStyle(style)
        const previous = resolveComposerQuotaStyle(store.getSnapshot().fields.composerQuotaStyle)
        if (next === previous) return true
        store.update({ fields: { ...store.getSnapshot().fields, composerQuotaStyle: next }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', 'composerQuotaStyle', next)
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          const current = store.getSnapshot().fields
          store.update({ fields: { ...current, composerQuotaStyle: previous }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      /** Remember that the first-run walkthrough was finished or skipped. */
      const completeOnboarding = async () => {
        if (store.getSnapshot().fields.onboardingCompleted === true) return true
        store.update({ fields: { ...store.getSnapshot().fields, onboardingCompleted: true }, error: null })
        try {
          if (!scope) throw new Error(dictionary().settingsUnavailable)
          if (scope.getSnapshot?.()?.writable === false) throw new Error(dictionary().settingsReadOnly)
          await write('set', 'onboardingCompleted', true)
          invalidateConfigPreviews?.()
          return true
        } catch (error) {
          store.update({ fields: { ...store.getSnapshot().fields, onboardingCompleted: false }, error: error instanceof Error ? error.message : String(error) })
          return false
        }
      }

      return {
        attachManagement: (managementActions) => {
          refreshManagement = typeof managementActions?.refresh === 'function' ? managementActions.refresh : undefined
          invalidateSyncPreview = typeof managementActions?.invalidateSyncPreview === 'function'
            ? managementActions.invalidateSyncPreview : undefined
          invalidateConfigPreviews = typeof managementActions?.invalidatePreviews === 'function'
            ? managementActions.invalidatePreviews : undefined
        },
        store,
        actions: {
          edit, save, reset, reload, discard: () => sync(true), sync: syncSelection, prune, refreshUsage, refreshUsageAfter, refreshStatus, refreshStatusAfter,
          setDashboardStyle,
          setSidebarQuotaVisible,
          setComposerQuotaVisible,
          setComposerQuotaStyle,
          setBooleanOption,
          setAutoSync: (value) => setBooleanOption('autoSync', value),
          setEnableUsageTool: (value) => setBooleanOption('enableUsageTool', value),
          completeOnboarding,
          setSidebarQuotaStyle,
          saveKey, clearKey, verifyKey, clearKeyFeedback,
        },
      }
    }

    function createManagementController(ctx, main, dictionary) {
      const lifetime = new AbortController()
      const store = createStore({
        data: null, view: 'overview', busy: false, error: null, errorCode: null, errorDetail: null, preview: null, diagnosis: null,
        accountUsage: { phase: 'idle', report: null, error: null, at: 0 },
        diagnosisId: null, diagnosisSelection: null, cancelling: false, transferText: '', importPreview: null, importMode: 'merge',
        refreshing: false, refreshError: null, lastUpdated: null,
      })
      let active, refreshPending, dataRevision = 0, accountUsagePending
      // Every transfer-text/mode change takes a new revision. An import-preview
      // response answers the exact text and revision it captured, never
      // whatever the box holds when the response happens to land.
      let transferRevision = 0
      // The document behind the preview currently shown. importApply submits
      // this snapshot, not a re-parse of text that may have changed since.
      let importSnapshot = null
      // In-flight dry-run previews answer the config they started against.
      // `previewRevision` invalidates them on any main-page draft edit;
      // `configRevision` additionally covers the persisted import baseline.
      let previewRevision = 0
      let configRevision = 0
      const update = (patch) => { if (!lifetime.signal.aborted) store.update(patch) }
      const updateData = (patch) => { dataRevision++; update(patch) }
      const errorMessage = (error) => error instanceof Error ? error.message : String(error)
      const request = (action, body = {}) => callBridge('/manage', { action, ...body }, lifetime.signal)
      const refresh = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (refreshPending) return refreshPending
        const revision = dataRevision
        update({ refreshing: true, refreshError: null })
        refreshPending = request('state').then((data) => {
          if (lifetime.signal.aborted) return
          // A response older than a just-applied mutation must not replace the
          // newer management snapshot. The next visible refresh will try again.
          if (revision === dataRevision) updateData({ data, lastUpdated: Date.now() })
          update({ refreshError: null })
        }).catch((error) => {
          if (!lifetime.signal.aborted) update({ refreshError: errorMessage(error) })
        }).finally(() => {
          refreshPending = undefined
          update({ refreshing: false })
        })
        return refreshPending
      }
      /**
       * Re-read after a mutation without joining a state request that was
       * issued before it. `refresh()` shares its in-flight promise, and that
       * older response is deliberately discarded by the revision check above,
       * so joining it leaves the page on the pre-mutation snapshot until some
       * later poll happens to run. Wait it out, then ask again.
       */
      const refreshAfter = async () => {
        await refreshPending?.catch(() => {})
        return refresh()
      }
      /**
       * Account-wide usage is an expensive host read over persisted sessions.
       * Share one in-flight request across page returns and keep a successful
       * result briefly, instead of starting another full scan each time the
       * Models pane mounts. A retained report stays visible while refreshing;
       * a failed refresh exposes the error without inventing a zero total.
       */
      const loadAccountUsage = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (accountUsagePending) return accountUsagePending
        const current = store.getSnapshot().accountUsage
        if (current.phase === 'ready' && current.report !== null && Date.now() - current.at < 60_000) return Promise.resolve(current.report)
        update({ accountUsage: { phase: 'loading', report: current.report, error: null, at: current.at } })
        accountUsagePending = callBridge('/session-usage', { scope: 'all' }, lifetime.signal).then((report) => {
          if (!lifetime.signal.aborted) update({ accountUsage: { phase: 'ready', report, error: null, at: Date.now() } })
          return report
        }).catch((error) => {
          if (!lifetime.signal.aborted) update({ accountUsage: { phase: 'error', report: current.report, error: errorMessage(error), at: current.at } })
        }).finally(() => { accountUsagePending = undefined })
        return accountUsagePending
      }
      const invalidateSyncPreview = () => {
        previewRevision++
        if (store.getSnapshot().preview !== null) update({ preview: null })
      }
      const invalidatePreviews = () => {
        previewRevision++
        configRevision++
        importSnapshot = null
        update({ preview: null, importPreview: null })
      }
      const invalidateTransfer = (patch) => {
        transferRevision++
        importSnapshot = null
        update({ importPreview: null, ...patch })
      }
      const perform = (work) => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (active) return active
        dataRevision++
        update({ busy: true, error: null, errorCode: null, errorDetail: null })
        active = Promise.resolve().then(work).catch((error) => {
          const localized = localizeError(error, dictionary)
          update({ error: localized.message, errorCode: localized.code, errorDetail: localized.detail })
          // Callers that need to surface a field-level failure (number inputs)
          // can distinguish a refused write from an accepted one.
          return false
        })
          .finally(() => { active = undefined; update({ busy: false }) })
        return active
      }
      /**
       * One management mutation. Configuration changes invalidate both staged
       * previews; notification bookkeeping has no side effect on the config
       * baseline, so it must not discard a preview the user is about to apply.
       */
      const mutation = (action, body, { invalidates = true } = {}) => perform(async () => {
        const data = await request(action, body)
        if (invalidates) {
          previewRevision++
          configRevision++
          importSnapshot = null
          updateData({ data, preview: null, importPreview: null, lastUpdated: Date.now(), refreshError: null })
          await main.actions.refreshStatus()
        } else {
          updateData({ data, lastUpdated: Date.now(), refreshError: null })
        }
        return true
      })
      const beforePreview = async () => {
        if (!main.store.getSnapshot().dirty) return true
        const refused = await main.actions.save()
        return !refused && !main.store.getSnapshot().dirty
      }
      const actions = {
        navigate: (view) => { if (['overview', 'models', 'account', 'settings', 'appearance'].includes(view)) update({ view }) },
        refresh,
        loadAccountUsage,
        invalidateSyncPreview,
        invalidatePreviews,
        importMode: (mode) => invalidateTransfer({ importMode: mode === 'replace' ? 'replace' : 'merge' }),
        discover: () => {
          const revision = previewRevision
          return perform(async () => {
            const result = await request('models')
            const next = result !== null && typeof result === 'object' ? result : {}
            const { preview: offered = null, ...data } = next
            // The host's dry-run already produced a preview; showing it avoids
            // discarding that work and asking for a second identical dry-run.
            // If the draft moved while this was in flight, that preview belongs
            // to the old baseline and must not be staged.
            updateData({
              data,
              preview: revision === previewRevision ? offered ?? null : null,
              lastUpdated: Date.now(),
              refreshError: null,
            })
          })
        },
        preference: (id, preference, removeFields) => mutation('preference', { id, preference, removeFields }),
        options: (options) => mutation('options', { options }),
        preview: () => perform(async () => {
          if (!await beforePreview() || lifetime.signal.aborted) return
          const revision = previewRevision
          const result = await callBridge('/sync', { dryRun: true }, lifetime.signal)
          if (lifetime.signal.aborted) return
          if (revision !== previewRevision) return
          updateData({
            preview: result.preview ?? null,
            data: { ...store.getSnapshot().data, models: result.inventory },
            lastUpdated: Date.now(),
            refreshError: null,
          })
        }),
        applyPreview: () => perform(async () => {
          const token = store.getSnapshot().preview?.token
          if (!token) throw new Error(dictionary().errRefreshPreview)
          const result = await callBridge('/sync', { previewToken: token }, lifetime.signal)
          if (lifetime.signal.aborted) return
          // Applying the sync writes providers, so an import preview's base
          // signature no longer describes the config it was checked against.
          previewRevision++
          configRevision++
          importSnapshot = null
          update({ preview: null, importPreview: null })
          main.store.update({ sync: { phase: 'idle', result, error: null, errorCode: null, errorDetail: null, errorAt: null } })
          await Promise.all([refreshAfter(), main.actions.refreshStatus()])
        }),
        dismissPreview: () => { previewRevision++; update({ preview: null }) },
        diagnose: (model, mode, effort) => perform(async () => {
          if (!model) throw new Error(dictionary().errSelectPublishedModel)
          const id = `diagnosis_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
          // Capture which route/model was chosen: the response's display name
          // must never fall back to a same-id model on another route.
          const selection = {
            route: typeof model.route === 'string' ? model.route : undefined,
            id: typeof model.id === 'string' ? model.id : undefined,
            name: typeof model.name === 'string' && model.name !== '' ? model.name : undefined,
            effort: typeof effort === 'string' && effort !== '' ? effort : undefined,
          }
          update({ diagnosisId: id, diagnosis: null, diagnosisSelection: selection, cancelling: false })
          try {
            update({ diagnosis: await request('diagnose', {
              id, route: model.route, model: model.id, mode,
              ...typeof effort === 'string' && effort !== '' ? { effort } : {},
            }) })
          }
          finally { update({ diagnosisId: null, cancelling: false }) }
        }),
        cancelDiagnosis: async () => {
          const id = store.getSnapshot().diagnosisId
          if (!id) return
          update({ cancelling: true })
          try { await request('cancel-diagnosis', { id }) }
          catch (error) { update({ error: errorMessage(error) }) }
          finally { update({ cancelling: false }) }
        },
        notificationsRead: () => mutation('notifications-read', undefined, { invalidates: false }),
        notificationsClear: () => mutation('notifications-clear', undefined, { invalidates: false }),
        export: () => perform(async () => {
          const revision = transferRevision
          const result = await request('export')
          if (lifetime.signal.aborted) return
          // The export was generated from the host state read at request time.
          // If the user replaced the box (a file read finishing late, a new
          // text) while it was in flight, do not clobber that newer text.
          if (revision !== transferRevision) return
          transferRevision++
          importSnapshot = null
          update({ transferText: JSON.stringify(result.document, null, 2), importPreview: null })
        }),
        /**
         * Reserve a transfer revision before an async file read. Any preview
         * already in flight belongs to older text and must not land; and a
         * slower read cannot overwrite text typed after this reservation.
         */
        reserveTransfer: () => {
          invalidateTransfer({})
          return transferRevision
        },
        transferText: (text, token) => {
          if (typeof token === 'number' && token !== transferRevision) return
          transferRevision++
          importSnapshot = null
          update({ transferText: text, importPreview: null })
        },
        importPreview: (mode) => {
          // Capture the request's inputs synchronously. `perform` starts in a
          // microtask, and a text/mode change queued before it must invalidate
          // this request rather than become the "captured" text it previews.
          const revision = transferRevision
          const configAtRequest = configRevision
          const text = store.getSnapshot().transferText
          const requestedMode = mode === 'replace' ? 'replace' : 'merge'
          return perform(async () => {
            let document
            try { document = JSON.parse(text) }
            catch (error) { throw new Error(dictionary().errInvalidJson(errorMessage(error))) }
            // A new dry-run replaces whatever preview was staged before it.
            importSnapshot = null
            update({ importPreview: null })
            const result = await request('import-preview', { document, mode: requestedMode })
            if (lifetime.signal.aborted) return
            if (revision !== transferRevision || configAtRequest !== configRevision
              || store.getSnapshot().transferText !== text) return
            const preview = { ...result, mode: requestedMode }
            importSnapshot = { document, mode: requestedMode, text, revision, preview }
            update({ importPreview: preview })
          })
        },
        importApply: () => perform(async () => {
          const preview = store.getSnapshot().importPreview
          const snapshot = importSnapshot
          // Submit exactly the document that was previewed. If the text or mode
          // moved on (a late file read, a stale response), there is no valid
          // preview to apply — never re-parse the current text against the old
          // preview's baseSignature.
          if (!preview || snapshot === null || snapshot.preview !== preview
            || snapshot.text !== store.getSnapshot().transferText) {
            importSnapshot = null
            update({ importPreview: null })
            throw new Error(dictionary().errPreviewImport)
          }
          await request('import-apply', { document: snapshot.document, mode: snapshot.mode, baseSignature: preview.baseSignature })
          if (lifetime.signal.aborted) return
          transferRevision++
          previewRevision++
          configRevision++
          importSnapshot = null
          update({ importPreview: null, preview: null })
          await Promise.all([refreshAfter(), main.actions.reload()])
        }),
        hostUpdateState: () => request('host-update-state'),
        hostUpdateApply: async (version) => {
          const result = await request('host-update-apply', { version })
          return result?.update ?? result
        },
        goCompatStatus: async () => {
          const result = await request('go-compat', { op: 'status' })
          return result?.go ?? result
        },
        goCompatEnable: async (accepted) => {
          const result = await request('go-compat', { op: 'enable', accepted: accepted === true })
          return result?.go ?? result
        },
        goCompatDisable: async () => {
          const result = await request('go-compat', { op: 'disable' })
          return result?.go ?? result
        },
        goCompatKillSwitch: async (enabled) => {
          const result = await request('go-compat', { op: 'kill-switch', enabled: enabled === true })
          return result?.go ?? result
        },
        accountPoolStatus: async () => {
          const result = await request('account-pool', { op: 'status' })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolSetEnabled: async (enabled) => {
          const result = await request('account-pool', { op: 'set-enabled', enabled: enabled === true })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolAdd: async (account, enable = false) => {
          const result = await request('account-pool', { op: 'add', account, enable: enable === true })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolAddCredential: async (account, apiKey) => {
          const result = await request('account-pool', { op: 'add-account', account, apiKey })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolAddKey: async (apiKey) => {
          const result = await request('account-pool', { op: 'add-account', apiKey })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolImportCurrent: async () => {
          const result = await request('account-pool', { op: 'import-current' })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolSelect: async (id) => {
          const result = await request('account-pool', { op: 'select', id })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolRefreshUsage: async (id) => {
          const result = await request('account-pool', {
            op: 'usage',
            ...(typeof id === 'string' && id !== '' ? { id } : {}),
          })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolRemove: async (id) => {
          const result = await request('account-pool', { op: 'remove', id })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolReset: async (id) => {
          const result = await request('account-pool', { op: 'reset', id })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolSetAccountEnabled: async (id, enabled) => {
          const result = await request('account-pool', { op: 'set-account-enabled', id, enabled: enabled === true })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolReorder: async (ids) => {
          const result = await request('account-pool', { op: 'reorder', ids })
          const data = result?.multiAccount ?? result
          markMultiAccountFromPool(data)
          return data
        },
        accountPoolSaveCredential: async (credentialRef, apiKey) => {
          const result = await request('account-pool', { op: 'save-credential', credentialRef, apiKey })
          return result?.multiAccount ?? result
        },
        searchProviderStatus: async () => {
          const result = await request('web-search', { op: 'status' })
          return result?.search ?? result
        },
        searchProviderSet: async (provider) => {
          const result = await request('web-search', { op: 'set-provider', provider: typeof provider === 'string' ? provider : '' })
          return result?.search ?? result
        },
        auxiliaryModelStatus: async () => request('auxiliary-model', { op: 'status' }),
        auxiliaryModelSet: async (model) => request('auxiliary-model', { op: 'set', model }),
        defaultModelStatus: async () => request('default-model', { op: 'status' }),
        defaultModelSelect: async () => request('default-model', { op: 'set' }),
        error: (error) => update({ error: error?.message ?? String(error) }),
      }
      // The overview reads live quota/status from the main controller. Its
      // management mirror is needed when entering a data pane, but polling it
      // every 30 seconds while the user reads Overview or Appearance only
      // remounts hidden sections and recomputes catalogs. Visibility is still
      // checked on every tick; returning to a data pane refreshes immediately.
      const visible = () => typeof document === 'undefined'
        || (document.hidden !== true && ['models', 'account', 'settings'].includes(store.getSnapshot().view)
          && isElementVisible('[data-ccg-management],[data-ccg-summary]'))
      ctx.effect(() => {
        const timer = setInterval(() => { if (visible()) void refresh() }, 30000)
        timer?.unref?.()
        const onVisibilityChange = () => { if (visible()) void refresh() }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisibilityChange)
        }
        return () => {
          const id = store.getSnapshot().diagnosisId
          if (id) void callBridge('/manage', { action: 'cancel-diagnosis', id }).catch(() => {})
          lifetime.abort()
          clearInterval(timer)
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisibilityChange)
          }
        }
      }, 'dsh-commandcode: management requests')
      return { store, actions }
    }

    const shortJson = (value) => {
      if (value === undefined) return '—'
      let text
      try { text = JSON.stringify(value) } catch { text = String(value) }
      if (text === undefined) text = String(value)
      return text.length > 140 ? `${text.slice(0, 137)}…` : text
    }
    const formatClockTime = (ms, english) => new Date(ms)
      .toLocaleTimeString(english ? 'en-US' : 'zh-CN', { hour: '2-digit', minute: '2-digit' })

    /**
     * A numeric preference input with local constraint validation. It keeps a
     * draft while focused, commits on blur/Enter, and resets to the accepted
     * host value when that value changes.
     */
    function NumberField({ label, ariaLabel, value, onCommit, disabled, min, max, integer = false, allowEmpty = false, step = 1, invalid = false, unit, t }) {
      const inputId = domUid(React.useId())
      const [draft, setDraft] = React.useState(value === undefined || value === null ? '' : String(value))
      const [error, setError] = React.useState(null)
      // Only the newest commit may report back: an older refused write must
      // not paint an error over a draft the user has already moved on from.
      const commitSeq = React.useRef(0)
      React.useEffect(() => {
        commitSeq.current++
        setDraft(value === undefined || value === null ? '' : String(value))
        setError(null)
      }, [value])
      const errorId = `${inputId}-error`
      const submit = (next) => {
        const seq = ++commitSeq.current
        const failed = (message) => {
          if (commitSeq.current !== seq) return
          setError(message)
        }
        try {
          const outcome = onCommit(next)
          if (outcome !== null && typeof outcome === 'object' && typeof outcome.then === 'function') {
            outcome.then((accepted) => {
              if (accepted === false) failed(t.writeRefused)
            }, (error) => failed(error instanceof Error ? error.message : String(error)))
          } else if (outcome === false) failed(t.writeRefused)
        } catch (error) { failed(error instanceof Error ? error.message : String(error)) }
      }
      const commit = () => {
        const raw = draft.trim()
        if (raw === '') {
          if (allowEmpty) {
            setError(null)
            if (value !== undefined && value !== null) submit(undefined)
            return
          }
          setError(t.numberRequired)
          return
        }
        const parsed = Number(raw)
        if (!Number.isFinite(parsed)) { setError(t.numberFinite); return }
        // A finite integer above 2^53 has already lost precision in `Number`;
        // sending it would let the Host reject (or round) a value the input
        // presented as exact. Keep the failure local and localized.
        if (integer && !Number.isSafeInteger(parsed)) {
          setError(Number.isInteger(parsed) ? t.numberSafeInteger : t.numberInteger)
          return
        }
        if (min !== undefined && parsed < min) { setError(t.numberMin(min)); return }
        if (max !== undefined && parsed > max) { setError(t.numberMax(max)); return }
        setError(null)
        if (value === undefined || value === null || parsed !== Number(value)) submit(parsed)
      }
      const onKeyDown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          if (typeof event.currentTarget.blur === 'function') event.currentTarget.blur()
          else commit()
        } else if (event.key === 'Escape') {
          setDraft(value === undefined || value === null ? '' : String(value))
          setError(null)
        }
      }
      const input = h('input', {
        id: inputId,
        className: 'ccg-fbInput ccg-numberInput',
        type: 'number',
        value: draft,
        min,
        max,
        step,
        disabled,
        'aria-label': ariaLabel,
        'aria-invalid': error === null && invalid !== true ? undefined : 'true',
        'aria-describedby': error === null ? undefined : errorId,
        onChange: (event) => {
          commitSeq.current++
          setDraft(event.target.value)
          if (error !== null) setError(null)
        },
        onBlur: commit,
        onKeyDown,
      })
      return h('div', { className: 'ccg-numberField' },
        h('label', { className: 'ccg-numberLabel', htmlFor: inputId },
          h('span', null, label),
          unit === undefined || unit === null || unit === ''
            ? input
            : h('span', { className: 'ccg-numberControl' }, input, h('span', { className: 'ccg-numberUnit', 'aria-hidden': 'true' }, unit))),
        error === null ? null : h('p', { id: errorId, className: 'ccg-fieldError', role: 'alert' }, error))
    }

    /** Visible countdown to the next published peak/off-peak window boundary. */
    function PeakCountdown({ target, isPeak, modelId, t }) {
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 1000)
        timer?.unref?.()
        return () => clearInterval(timer)
      }, [target])
      const pending = now >= target
      const seconds = Math.max(1, Math.ceil((target - now) / 1000))
      return h(Tag, { tone: 'quiet', 'data-ccg-peak-countdown': modelId },
        t.modelPeakCountdown(pending ? '' : formatDuration(seconds), isPeak, pending))
    }

    function ManagementPanel(props) {
      const controller = props.management
      const state = React.useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot)
      const t = props.t
      const english = t.lang === 'en'
      const actions = controller.actions
      const view = props.pageView ?? 'overview'
      const data = state.data ?? {}
      const goPlan = data.plan === 'go'
      const compactContext = (value) => {
        if (!Number.isFinite(value) || value <= 0) return '—'
        if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`
        if (value >= 1_000) return `${Math.round(value / 1_000)}K`
        return String(Math.round(value))
      }
      const formatRate = (value) => {
        if (!Number.isFinite(value)) return '—'
        const amount = Math.abs(value)
        if (amount === 0) return '$0'
        const raw = amount < 0.01 ? amount.toFixed(5) : amount < 1 ? amount.toFixed(4) : amount.toFixed(2)
        let text = raw.replace(/0+$/, '').replace(/\.$/, '')
        if (text.includes('.')) {
          const [whole, fraction] = text.split('.')
          text = `${whole}.${fraction.padEnd(2, '0')}`
        } else text = `${text}.00`
        return `$${text}`
      }
      const modelPrice = (model, rate) => {
        if (free(model) || model.pricing?.free === true) return words('免费', 'Free')
        return formatRate(model.pricing?.base?.[rate])
      }
      const intelligenceOf = (model) => Number.isFinite(model.pricing?.intelligenceIndex)
        ? model.pricing.intelligenceIndex : undefined
      const pricingContext = data.pricingContext !== null && typeof data.pricingContext === 'object'
        ? data.pricingContext : {}
      const busy = state.busy === true
      const uid = domUid(React.useId())
      const words = (zh, en) => english ? en : zh
      const [query, setQuery] = React.useState('')
      const [filter, setFilter] = React.useState('all')
      const [diagnosticModel, setDiagnosticModel] = React.useState('')
      const [diagnosticMode, setDiagnosticMode] = React.useState('connection')
      const [diagnosticEffort, setDiagnosticEffort] = React.useState('')
      const [confirmClear, setConfirmClear] = React.useState(false)
      const [drafts, setDrafts] = React.useState({})
      const [sortBy, setSortBy] = React.useState('default')
      const [hostUpdateCheck, setHostUpdateCheck] = React.useState({ phase: 'idle', result: null, error: null })
      const [hostUpdateApply, setHostUpdateApply] = React.useState({ phase: 'idle', version: null, result: null, error: null })
      const hostUpdatePending = React.useRef(false)
      const hostApplyPending = React.useRef(false)
      const [zdrDraft, setZdrDraft] = React.useState(null)
      const [zdrDraftError, setZdrDraftError] = React.useState(null)
      const [zdrSaved, setZdrSaved] = React.useState(false)
      const [zdrAdvanced, setZdrAdvanced] = React.useState(false)
      const [goCompat, setGoCompat] = React.useState({ phase: 'idle', result: null, error: null })
      const [goAccepted, setGoAccepted] = React.useState(false)
      const goPending = React.useRef(false)
      const zdr = data.zdr !== null && typeof data.zdr === 'object'
        ? data.zdr : { enabled: false, exceptions: {}, status: 'off', capability: 'unknown' }
      const zdrExceptions = zdr.exceptions !== null && typeof zdr.exceptions === 'object' && !Array.isArray(zdr.exceptions)
        ? zdr.exceptions : {}
      const zdrSerialized = Object.keys(zdrExceptions).sort()
        .map((key) => `${key}=${zdrExceptions[key]}`).join('\n')
      const zdrDraftText = zdrDraft === null ? zdrSerialized : zdrDraft
      const zdrDraftDirty = zdrDraft !== null && zdrDraft !== zdrSerialized
      const accountUsage = state.accountUsage ?? { phase: 'idle', report: null, error: null }
      React.useEffect(() => {
        if (view === 'models') void actions.loadAccountUsage()
      }, [view, actions])
      // Mounting or switching to a management view refreshes its mirror. The
      // controller's interval is only a fallback while a surface is visible.
      React.useEffect(() => {
        if (typeof actions.refresh === 'function') void actions.refresh()
      }, [view, actions])
      React.useEffect(() => {
        if (view === 'settings' && typeof actions.goCompatStatus === 'function') void refreshGoCompat()
      }, [view, actions])
      // Only the Models pane (including its diagnostics section) consumes the
      // catalog rows. Building thousands of hidden nodes on every other pane
      // used to make appearance and account tabs pay for a UI nobody sees.
      const modelsInView = props.pageView === undefined || view === 'models'
      const models = modelsInView && Array.isArray(data.models) ? data.models : []
      const publishedModels = models.filter((model) => model.published === true)
      const selectedOf = (model) => typeof model.selected === 'boolean' ? model.selected : model.published === true
      const publishedCount = publishedModels.length
      const selectedCount = models.filter(selectedOf).length
      const needle = String(query ?? '').toLowerCase()
      const matchesQuery = models.filter((model) => `${model.name ?? ''} ${model.id}`.toLowerCase().includes(needle))
      const reasoning = (model) => model.reasoning === true || (model.reasoningEfforts !== null && typeof model.reasoningEfforts === 'object'
        && Object.keys(model.reasoningEfforts).some((level) => level !== 'off'))
      const vision = (model) => Array.isArray(model.input) && model.input.includes('image')
        const free = (model) => model.pricing?.deal?.free === true
          || (typeof model.name === 'string' && / · Free$/.test(model.name))
      const customized = (model) => {
const pref = model.preference ?? {}
return pref.displayName !== undefined || pref.contextWindow !== undefined || pref.maxTokens !== undefined || pref.reasoningPreset !== undefined
          || pref.reasoningEfforts !== undefined || pref.favorite === true || pref.hidden !== undefined
      }
      const predicates = {
        all: () => true,
        favorites: (model) => model.preference?.favorite === true,
        hidden: (model) => model.preference?.hidden === true || model.autoDisabled === true,
        custom: customized,
        free,
        vision,
        reasoning,
        recent: (model) => Number.isFinite(model.addedAt) && Date.now() - model.addedAt <= 7 * 24 * 60 * 60 * 1000,
      }
      const activeFilter = typeof predicates[filter] === 'function' ? filter : 'all'
      const usageById = {}
      if (Array.isArray(accountUsage.report?.byModel)) {
        for (const entry of accountUsage.report.byModel) {
          if (typeof entry?.provider !== 'string' || !/^commandcode-/.test(entry.provider) || typeof entry.model !== 'string') continue
          const current = usageById[entry.model] ?? { tokens: 0, samples: 0, estimatedCostUsd: 0, unpricedSamples: 0 }
          current.tokens += Number.isFinite(entry.totalTokens) ? entry.totalTokens : 0
          current.samples += Number.isFinite(entry.samples) ? entry.samples : 0
          current.estimatedCostUsd += Number.isFinite(entry.estimatedCostUsd) ? entry.estimatedCostUsd : 0
          current.unpricedSamples += Number.isFinite(entry.unpricedSamples) ? entry.unpricedSamples : 0
          // Several protocol routes can publish the same API model id; usage
          // belongs to the model the reader sees, so sum those aliases.
          usageById[entry.model] = current
        }
      }
      const quotaValue = (model) => typeof model.quotaRate?.baseMultiplier === 'number' ? model.quotaRate.baseMultiplier
        : typeof model.quotaRate?.multiplier === 'number' ? model.quotaRate.multiplier : Number.POSITIVE_INFINITY
      const shown = matchesQuery.filter(predicates[activeFilter])
      const orderedShown = [...shown]
      if (sortBy === 'rate') orderedShown.sort((left, right) => quotaValue(left) - quotaValue(right) || String(left.name ?? left.id).localeCompare(String(right.name ?? right.id)))
      else if (sortBy === 'usage') orderedShown.sort((left, right) => (usageById[right.id]?.tokens ?? -1) - (usageById[left.id]?.tokens ?? -1) || String(left.name ?? left.id).localeCompare(String(right.name ?? right.id)))
      else if (sortBy === 'cost') orderedShown.sort((left, right) => (usageById[right.id]?.estimatedCostUsd ?? -1) - (usageById[left.id]?.estimatedCostUsd ?? -1) || String(left.name ?? left.id).localeCompare(String(right.name ?? right.id)))
      const filterCounts = Object.fromEntries(Object.entries(predicates).map(([key, test]) => [key, matchesQuery.filter(test).length]))
      const selectedDiagnostic = publishedModels.find((model) => `${model.route}/${model.id}` === diagnosticModel)
      React.useEffect(() => {
        if (diagnosticModel !== '' && !publishedModels.some((model) => `${model.route}/${model.id}` === diagnosticModel)) {
          setDiagnosticModel('')
        }
      }, [diagnosticModel, data.models])
      /**
       * The management panel's own button. It emits the compact tool-button
       * markup itself (`ccg-fbBtn`, `ccg-fbBtnSm`, a primary/outline/ghost/
       * danger variant) instead of depending on the shared Button. A caller
       * signals a pending action as `extra.busy === true` or through the
       * `aria-busy="true"` it already emits: that adds the loading class, a
       * single leading currentColor spinner, keeps the original label in
       * place and exposes `aria-busy="true"`. Busy never changes native
       * `disabled` on its own (that stays the caller's decision); repeated
       * clicks are ignored while loading. `variant: 'ghost'` is the tertiary
       * cancel, `variant: 'danger'` the destructive outline.
       */
      const button = (label, onClick, primary = false, disabled = busy, extra = {}) => {
        const {
          busy: busyFlag, variant, children: extraChildren, className: extraClassName,
          onClick: extraOnClick, disabled: extraDisabled, type: extraType, ...attrs
        } = extra ?? {}
        const loading = busyFlag === true || attrs['aria-busy'] === 'true'
        const variantClass = variant === 'ghost' ? 'ccg-fbBtnGhost'
          : variant === 'danger' ? 'ccg-fbBtnDanger'
            : primary ? 'ccg-fbBtnPrimary' : 'ccg-fbBtnOutline'
        const className = [
          'ccg-fbBtn',
          'ccg-fbBtnSm',
          variantClass,
          loading ? 'ccg-fbBtnLoading' : '',
          loading ? 'ccg-fbBtnGainedIcon' : '',
          extraClassName ?? '',
        ].filter((name) => name !== '').join(' ')
        const isDisabled = disabled === true || extraDisabled === true
        const clickTarget = typeof onClick === 'function' ? onClick : extraOnClick
        const handleClick = typeof clickTarget !== 'function'
          ? clickTarget
          : (event) => { if (!loading && !isDisabled) clickTarget(event) }
        // One indicator only: it leads, and the label the caller passed stays
        // in the same place so the button keeps its width while loading.
        const content = []
        if (loading) content.push(h('span', { key: 'loading', className: 'ccg-spinner ccg-fbBtnIcon', 'aria-hidden': 'true' }))
        if (!(loading && React.isValidElement(label))) content.push(label)
        if (extraChildren !== undefined && extraChildren !== null && extraChildren !== false) {
          content.push(h(React.Fragment, { key: 'extra' }, extraChildren))
        }
        return h(StableWidthButton, {
          loading,
          ...attrs,
          type: extraType ?? 'button',
          disabled: isDisabled,
          'aria-busy': loading ? 'true' : attrs['aria-busy'],
          className,
          onClick: handleClick,
        }, ...content)
      }
      const iconButton = (icon, label, onClick, extra = {}) => button(icon, onClick, false, extra.disabled === true, {
        ...extra, 'aria-label': label, title: label, className: `${extra.className ?? ''} ccg-iconBtn`.trim(),
      })
      const switchRow = (title, checked, onChange, icon, extra = {}) => h('div', { className: 'ccg-switchRow' },
        icon === undefined || icon === null
          ? null
          : h('span', { className: `ccg-switchGlyph${extra.green === true ? ' ccg-green' : ''}`, 'aria-hidden': 'true' }, icon),
        h('span', { className: 'ccg-switchRowTitle' }, title),
        h(Switch, { checked: checked === true, label: title, disabled: busy === true, onChange }))
      const hint = (text, className = 'ccg-hint') => h('p', { className }, text)
      /**
       * One numbered next-step card for the empty state. It is a plain
       * tab-order button (never a primary action) with its loading state kept
       * inside the label: index → title → short hint. The hint stays part of
       * the accessible name, so it never collides with the toolbar button of
       * the same visible title.
       */
      const actionCard = (index, title, hintText, onClick, loading = false) => {
        const isDisabled = loading === true
        const number = `[${String(index).padStart(2, '0')}]`
        return h('button', {
          type: 'button',
          className: 'ccg-actionCard',
          disabled: isDisabled,
          'aria-busy': loading ? 'true' : undefined,
          onClick: (event) => {
            if (isDisabled || event?.currentTarget?.getAttribute?.('aria-busy') === 'true') return
            onClick(event)
          },
        },
        loading ? h('span', { key: 'loading', className: 'ccg-spinner', 'aria-hidden': 'true' }) : null,
        h('span', { key: 'index', className: 'ccg-actionIndex', 'aria-hidden': 'true' }, number),
        h('span', { key: 'title', className: 'ccg-actionTitle' }, title),
        h('span', { key: 'hint', className: 'ccg-actionHint' }, hintText))
      }
      /**
       * Empty model states: a thin-line mark in its box, a `//`-prefixed
       * title, the existing explanation (kept verbatim as the body), and one
       * executable next step. `aria-live="polite"` announces the change in
       * place; no `role="status"` is added here because the model count
       * summary and a diagnostic result already own that role on this page.
       */
      const emptyPanel = (kind, title, body, actions) => h('div', {
        className: 'ccg-emptyState',
        'data-ccg-model-empty': kind,
        'aria-live': 'polite',
      },
      h('span', { key: 'icon', className: 'ccg-emptyIcon', 'aria-hidden': 'true' }, h(CommandCodeMark, { size: 18 })),
      h('p', { key: 'title', className: 'ccg-emptyTitle' }, title),
      h('p', { key: 'body', className: 'ccg-emptyBody' }, body),
      Array.isArray(actions) && actions.length > 0
        ? h('div', { key: 'actions', className: 'ccg-actionList' }, ...actions)
        : null)
      const check = (label, checked, onChange, describedBy, compact) => h('div', { className: `ccg-switch ccg-settingSwitch${compact === true ? ' ccg-settingSwitchCompact' : ''}` },
        h('span', { className: 'ccg-switchTitle' }, label),
        h(Switch, {
          checked: checked === true, label, disabled: busy, describedBy,
          onChange: (next) => onChange(next),
        }))
      const number = (label, value, onCommit, options = {}, ariaLabel) =>
        h(NumberField, { t, label, ariaLabel, value, onCommit, disabled: busy, ...options })
      // The workspace page title is an h2, so section cards are h3 there;
      // embedded seats titled with an h3 keep section cards at h4.
      const sectionHeading = props.workspace === true ? 'h3' : 'h4'
      const section = (id, title, ...children) => {
        const targetView = ({ sidebarQuota: 'appearance', composerQuota: 'appearance', appearance: 'appearance', models: 'models', diagnostic: 'models', alerts: 'account', zdr: 'settings', goCompat: 'settings', accountPool: 'settings', transfer: 'settings', context: 'settings', update: 'settings' })[id]
        const folded = ['diagnostic', 'transfer', 'context', 'accountPool'].includes(id)
        const headingId = `${uid}-section-${id}`
        return h('section', {
          className: 'ccg-card',
          'data-ccg-section': id,
          hidden: props.pageView !== undefined && targetView !== undefined && props.pageView !== targetView,
          ...folded ? {} : { 'aria-labelledby': headingId },
        },
        folded
          ? h('details', { className: 'ccg-fold' }, h('summary', null, title), h('div', { className: 'ccg-cardBody' }, ...children))
          : [
            h('div', { key: 'heading', className: 'ccg-cardHead' }, h(sectionHeading, { id: headingId, className: 'ccg-cardTitle' }, title)),
            h('div', { key: 'body', className: 'ccg-cardBody' }, ...children),
          ])
      }
      const preferences = (model) => model.preference ?? data.preferences?.[model.id] ?? {}
      const updateDraft = (id, mutate) => setDrafts((previous) => {
        const current = previous[id] ?? { preference: {}, removeFields: [] }
        const next = { preference: { ...current.preference }, removeFields: [...current.removeFields] }
        mutate(next)
        return { ...previous, [id]: next }
      })
      const clearDraft = (id) => setDrafts((previous) => {
        if (!(id in previous)) return previous
        const next = { ...previous }
        delete next[id]
        return next
      })
      const saveDraft = async (id) => {
        const draft = drafts[id]
        if (!draft) return
        const ok = await actions.preference(id, draft.preference, draft.removeFields)
        if (ok === true) clearDraft(id)
      }
      const draftNumber = (id, field, value) => updateDraft(id, (draft) => {
        if (value === undefined) {
          delete draft.preference[field]
          if (!draft.removeFields.includes(field)) draft.removeFields.push(field)
        } else {
          draft.preference[field] = value
          draft.removeFields = draft.removeFields.filter((key) => key !== field)
        }
      })
      const diagnosticReasoning = (() => {
        if (selectedDiagnostic === undefined) return []
        const pref = preferences(selectedDiagnostic)
        let levels = selectedDiagnostic.reasoningEfforts
        if (pref.reasoningPreset === 'off') return []
        if (pref.reasoningPreset === 'balanced') levels = { off: null, medium: 'medium' }
        if (pref.reasoningPreset === 'deep') levels = { off: null, high: 'high' }
        if (pref.reasoningPreset === 'custom') levels = pref.reasoningEfforts
        return levels !== null && typeof levels === 'object' && !Array.isArray(levels) ? Object.keys(levels) : []
      })()
      React.useEffect(() => {
        if (diagnosticEffort !== '' && !diagnosticReasoning.includes(diagnosticEffort)) setDiagnosticEffort('')
      }, [diagnosticModel, diagnosticEffort, diagnosticReasoning.join(',')])
      const statusOf = (model) => {
        const published = model.published === true
        const selected = selectedOf(model)
        if (model.autoDisabled === true && !selected) return { tone: 'outline', key: 'statusAutoDisabled' }
        if (published && selected) return { tone: 'success', key: 'statusPublished' }
        if (!published && selected) return { tone: 'info', key: 'statusPendingPublish' }
        if (published && !selected) return { tone: 'warning', key: 'statusPendingRemoval' }
        return { tone: 'outline', key: 'statusNotSelected' }
      }
      const preview = state.preview
      const events = Array.isArray(data.notifications) ? data.notifications : []
      const hasUnreadNotifications = events.some((event) => event.read !== true)
      const hasNotifications = events.length > 0
      const alerts = data.alertThresholds ?? { enabled: false, fiveHourPercent: 80, weeklyPercent: 80, balanceBelow: 5 }
      const context = data.contextOptions ?? { recoverUpstreamOverflow: true, contextGuardRatio: 0.7, maxContextWindow: 0 }
      const importMode = state.importMode === 'replace' ? 'replace' : 'merge'
      const importPreview = state.importPreview
      const previewLabels = { added: words('新增', 'Added'), removed: words('移除', 'Removed'), updated: words('更新', 'Updated') }
      const quotaLabels = { fiveHour: words('5 小时用量', '5-hour usage'), weekly: words('每周用量', 'Weekly usage'), balance: words('余额', 'Balance') }
      const changeLabels = { added: words('新增', 'Added'), removed: words('下架', 'Removed'), updated: words('变化', 'Changed') }
      const currentVersion = typeof props.pluginVersion === 'string' && props.pluginVersion !== '' ? props.pluginVersion : 'unknown'
      const checkHostUpdates = async () => {
        if (hostUpdatePending.current || typeof actions.hostUpdateState !== 'function') return
        hostUpdatePending.current = true
        setHostUpdateCheck({ phase: 'loading', result: null, error: null })
        setHostUpdateApply({ phase: 'idle', version: null, result: null, error: null })
        try {
          const result = await actions.hostUpdateState()
          if (result === null || typeof result !== 'object' || Array.isArray(result)) {
            setHostUpdateCheck({ phase: 'error', result: null, error: 'invalid-response' })
          } else {
            setHostUpdateCheck({ phase: 'ready', result, error: null })
          }
        } catch (error) {
          setHostUpdateCheck({
            phase: 'error', result: null,
            error: typeof error?.code === 'string' ? error.code : (error instanceof Error ? error.message : String(error)),
          })
        } finally {
          hostUpdatePending.current = false
        }
      }
      const applyHostUpdate = async (version) => {
        if (hostApplyPending.current || typeof version !== 'string' || version === '' || typeof actions.hostUpdateApply !== 'function') return
        hostApplyPending.current = true
        setHostUpdateApply({ phase: 'applying', version, result: null, error: null })
        try {
          const result = await actions.hostUpdateApply(version)
          if (result === null || typeof result !== 'object' || Array.isArray(result)) {
            setHostUpdateApply({ phase: 'error', version, result: null, error: 'invalid-response' })
          } else {
            setHostUpdateApply({ phase: 'done', version, result, error: null })
          }
        } catch (error) {
          setHostUpdateApply({
            phase: 'error', version, result: null,
            error: typeof error?.code === 'string' ? error.code : (error instanceof Error ? error.message : String(error)),
          })
        } finally {
          hostApplyPending.current = false
        }
      }
      const refreshGoCompat = async () => {
        if (goPending.current || typeof actions.goCompatStatus !== 'function') return
        goPending.current = true
        setGoCompat((previous) => ({ phase: 'loading', result: previous.result, error: null }))
        try {
          const result = await actions.goCompatStatus()
          setGoCompat({ phase: 'ready', result: result !== null && typeof result === 'object' ? result : null, error: null })
          setGoAccepted(false)
        } catch (error) {
          setGoCompat((previous) => ({
            phase: 'error', result: previous.result,
            error: typeof error?.code === 'string' ? error.code : (error instanceof Error ? error.message : String(error)),
          }))
        } finally {
          goPending.current = false
        }
      }
      const applyGoCompatAction = async (run) => {
        if (goPending.current) return
        goPending.current = true
        setGoCompat((previous) => ({ phase: 'loading', result: previous.result, error: null }))
        try {
          const result = await run()
          setGoCompat({ phase: 'ready', result: result !== null && typeof result === 'object' ? result : null, error: null })
          setGoAccepted(false)
        } catch (error) {
          setGoCompat((previous) => ({
            phase: 'error', result: previous.result,
            error: typeof error?.code === 'string' ? error.code : (error instanceof Error ? error.message : String(error)),
          }))
        } finally {
          goPending.current = false
        }
      }
      const hostUpdateReason = (reason) => reason === 'plugin-manager-unavailable' ? t.hostUpdateUnavailable
        : reason === 'not-installed' ? t.hostUpdateNotInstalled
          : reason === 'not-registry-install' || reason === 'not-updatable' ? t.hostUpdateManualOnly
            : reason === 'read-only' ? t.hostUpdateReadOnly
              : reason === 'incompatible-version' ? t.hostUpdateIncompatible
                : ['network', 'not-found', 'unknown', 'version-list-failed', 'state-read-failed'].includes(reason) ? t.hostUpdateCheckFailed
                  : t.hostUpdateFailed
      const renderHostUpdate = () => {
        const check = hostUpdateCheck
        const apply = hostUpdateApply
        const result = check.result
        const versions = result?.available === true && Array.isArray(result.versions) ? result.versions : []
        const target = versions.find((entry) => entry.compatible !== false && entry.deprecated === undefined) ?? versions[0]
        const applying = apply.phase === 'applying'
        const applyStatus = () => {
          if (apply.phase === 'applying') {
            return h('p', { className: 'ccg-hint ccg-updateMessage', role: 'status', 'aria-live': 'polite' }, t.hostUpdateApplying(apply.version))
          }
          if (apply.phase === 'error') {
            return h('p', { className: 'ccg-error ccg-updateMessage', role: 'alert' }, t.hostUpdateBridgeFailed)
          }
          if (apply.phase === 'done' && apply.result !== null && typeof apply.result === 'object') {
            const answer = apply.result
            if (answer.ok === true) {
              return h('div', { className: 'ccg-updateResult' },
                h('div', { className: 'ccg-row ccg-updateResultHead' },
                  h(Tag, { tone: 'success' }, t.hostUpdateApplied(answer.to ?? apply.version)),
                  answer.restartRequired === true ? h('span', { className: 'ccg-muted' }, t.hostUpdateRestart) : null))
            }
            return h('p', { className: 'ccg-error ccg-updateMessage', role: 'alert' },
              answer.restored === true ? t.hostUpdateRestored : `${t.hostUpdateFailed} (${answer.reason ?? 'update-failed'})`)
          }
          return null
        }
        let body = null
        if (check.phase === 'error') {
          body = h('p', { className: 'ccg-error ccg-updateMessage', role: 'alert' }, t.hostUpdateBridgeFailed)
        } else if (check.phase === 'loading') {
          body = h('p', { className: 'ccg-hint ccg-updateMessage' }, t.updateChecking)
        } else if (check.phase === 'ready' && result !== null && typeof result === 'object') {
          if (result.available !== true) {
            body = h('p', { className: 'ccg-hint ccg-updateMessage' }, hostUpdateReason(result.reason))
          } else if (target === undefined) {
            body = h('div', { className: 'ccg-updateResult' },
              h('div', { className: 'ccg-row ccg-updateResultHead' },
                h(Tag, { tone: 'success' }, t.hostUpdateCurrent(result.installedVersion ?? currentVersion))))
          } else {
            const unavailable = target.compatible === false || target.incompatible === true || Boolean(target.deprecated)
            body = h('div', { className: 'ccg-updateResult' },
              h('div', { className: 'ccg-row ccg-updateResultHead' },
                h(Tag, { tone: 'info' }, t.hostUpdateAvailable(target.version)),
                h('span', { className: 'ccg-muted' }, t.hostUpdateInstalled(result.installedVersion ?? currentVersion))),
              target.deprecated === true || typeof target.deprecated === 'string'
                ? h('p', { className: 'ccg-hint ccg-updateMessage' }, `${t.hostUpdateDeprecated}${typeof target.deprecated === 'string' && target.deprecated !== '' ? ` ${target.deprecated}` : ''}`)
                : null,
              target.compatible === false || target.incompatible === true
                ? h('p', { className: 'ccg-error ccg-updateMessage', role: 'alert' }, t.hostUpdateIncompatible)
                : null,
              h('div', { className: 'ccg-row' },
                button(applying ? t.hostUpdateApplying(target.version) : t.hostUpdateApply(target.version),
                  () => { void applyHostUpdate(target.version) }, true,
                  applying || unavailable,
                  { busy: applying, 'data-ccg-host-update-apply': true })),
              h('p', { className: 'ccg-hint ccg-updateMessage' }, t.hostUpdateUnverifiedNote),
              applyStatus())
          }
        }
        const stateKey = check.phase === 'ready' && result
          ? (result.available === true ? (target === undefined ? 'current' : 'available') : 'unavailable')
          : check.phase
        return h('div', {
          className: 'ccg-updateHost', 'data-ccg-host-update': true,
          'data-ccg-host-update-state': stateKey,
        },
          h('div', { className: 'ccg-row ccg-updateResultHead' },
            h('div', { className: 'ccg-updateCurrent' },
              h('span', { className: 'ccg-fieldLabel' }, t.updateInstalled),
              h('span', { className: 'ccg-mono ccg-updateVersion' }, `v${currentVersion}`)),
            h('span', { className: 'ccg-spacer' }),
            button(check.phase === 'loading' ? t.updateChecking : t.updateCheck,
              () => { void checkHostUpdates() }, false, check.phase === 'loading' || applying,
              { busy: check.phase === 'loading', 'data-ccg-host-update-check': true })),
          h('div', { className: 'ccg-updateStatus', role: 'status', 'aria-live': 'polite', 'data-ccg-host-update-status': true }, body))
      }
      const renderGoCompat = () => {
        const status = goCompat.result
        if (status === null || status === undefined || status.visible !== true) return null
        const working = goCompat.phase === 'loading'
        const killSwitch = status.killSwitch === true
        const allowed = status.allowed === true
        const live = allowed && status.registered === true
        const needsConsent = status.needsConsent === true || status.needsReconsent === true
        const catalogReady = status.modelCatalogReady === true
        const versions = status.versions !== null && typeof status.versions === 'object' ? status.versions : {}
        const consentRow = h('label', { className: 'ccg-check' },
          h('input', {
            className: 'ccg-checkbox', type: 'checkbox', checked: goAccepted, disabled: working,
            'data-ccg-go-accept': true, onChange: (event) => setGoAccepted(event.target.checked),
          }), h('span', null, t.goCompatNotChecked))
        const killButton = button(t.goCompatKill, () => {
          void applyGoCompatAction(() => actions.goCompatKillSwitch(true))
        }, false, working || killSwitch, { 'data-ccg-go-kill': true })
        let body
        if (killSwitch) {
          body = [
            h('p', { key: 'kill', className: 'ccg-hint' }, t.goCompatKillActive),
            h('div', { key: 'actions', className: 'ccg-row' },
              button(t.goCompatReleaseKill, () => {
                void applyGoCompatAction(() => actions.goCompatKillSwitch(false))
              }, false, working, { 'data-ccg-go-release': true })),
          ]
        } else if (allowed) {
          body = [
            status.registered === true
              ? null
              : h('p', { key: 'registered', className: 'ccg-error ccg-updateMessage', role: 'status' }, status.registrationError === 'llm-unavailable' ? t.goCompatNoLlm : t.goCompatRegistrationFailed),
            h('div', { key: 'actions', className: 'ccg-row' },
              button(t.goCompatDisable, () => {
                void applyGoCompatAction(() => actions.goCompatDisable())
              }, false, working, { 'data-ccg-go-disable': true }), killButton),
          ]
        } else if (needsConsent) {
          body = [
            status.needsReconsent === true ? h('p', { key: 'reconsent', className: 'ccg-hint' }, t.goCompatReconsent) : null,
            h('div', { key: 'accept' }, consentRow),
            catalogReady === false ? h('p', { key: 'catalog', className: 'ccg-hint' }, t.goCompatNoModels) : null,
            h('div', { key: 'actions', className: 'ccg-row' },
              button(t.goCompatEnable, () => {
                if (goAccepted !== true) return
                void applyGoCompatAction(() => actions.goCompatEnable(true))
              }, true, working || !goAccepted || catalogReady === false, { 'data-ccg-go-enable': true }), killButton),
          ]
        } else {
          body = [
            h('p', { key: 'hint', className: 'ccg-hint' }, t.goCompatNoModels),
            h('div', { key: 'actions', className: 'ccg-row' }, killButton),
          ]
        }
        return section('goCompat', t.goCompatTitle,
          h('div', { className: 'ccg-row' },
            h(Tag, { tone: live ? 'info' : killSwitch ? 'warning' : 'neutral', 'data-ccg-go-status': true, title: live ? t.goCompatRegistered : undefined },
              live ? t.goCompatEnabled : t.goCompatDisabled)),
          h('details', { className: 'ccg-rowDetails' },
            h('summary', null, t.goCompatDetailsTitle),
            h('p', { className: 'ccg-hint' },
              t.goCompatVersions(versions.consentVersion ?? '—', versions.implementationVersion ?? '—', versions.headerVersion ?? '—'))),
          ...body,
          goCompat.error === null ? null : h('p', { role: 'alert', className: 'ccg-error ccg-updateMessage' }, t.goCompatBridgeFailed))
      }
      const saveZdrExceptions = async () => {
        setZdrDraftError(null)
        setZdrSaved(false)
        const entries = {}
        for (const [index, rawLine] of zdrDraftText.split(/\r?\n/).entries()) {
          const line = rawLine.trim()
          if (line === '') continue
          const split = line.indexOf('=')
          const key = split > 0 ? line.slice(0, split).trim() : ''
          const value = split > 0 ? line.slice(split + 1).trim().toLowerCase() : ''
          const invalidKey = key === '' || /[=\s]/.test(key) || key.startsWith('/') || key.endsWith('/')
          if (invalidKey || (value !== 'on' && value !== 'off') || Object.prototype.hasOwnProperty.call(entries, key)) {
            setZdrDraftError(`${t.zdrExceptionsInvalid} (#${index + 1})`)
            return false
          }
          entries[key] = value
        }
        let accepted
        try {
          accepted = await actions.options({ zdrModelExceptions: entries })
        } catch (failure) {
          setZdrDraftError(failure instanceof Error ? failure.message : t.zdrExceptionsSaveFailed)
          return false
        }
        if (accepted !== true) {
          const detail = props.management?.store?.getSnapshot?.().error
          setZdrDraftError(typeof detail === 'string' && detail !== '' ? detail : t.zdrExceptionsSaveFailed)
          return false
        }
        setZdrDraft(null)
        setZdrDraftError(null)
        setZdrSaved(true)
        return true
      }
      return h('div', {
        className: 'ccg-root',
        'data-ccg-management': true,
        'data-commandcode-management': true,
        'aria-busy': busy || state.refreshing === true ? 'true' : undefined,
      },
      state.refreshError ? h('p', { role: 'status', className: 'ccg-error' }, t.mgmtRefreshFailed(state.refreshError)) : null,
      state.error ? h('div', { className: 'ccg-syncError' },
        h('p', { role: 'alert', className: 'ccg-error' }, state.error),
        state.errorDetail && state.errorDetail !== state.error
          ? h('details', { className: 'ccg-rowDetails' }, h('summary', null, t.syncErrorDetails), h('pre', { className: 'ccg-errorDetail' }, state.errorDetail))
          : null) : null,
      data.persistence?.error ? hint(words('本地状态未能持久保存：', 'Local state could not be saved: ') + data.persistence.error) : null,
      section('sidebarQuota', t.sidebarCardTitle,
        h(SidebarQuotaPreference, {
          t,
          value: props.sidebarQuotaVisible !== false,
          onChange: props.actions?.setSidebarQuotaVisible,
          disabled: props.appearanceDisabled === true,
        }),
        h(SidebarQuotaStyleChooser, {
          t,
          value: resolveSidebarQuotaStyle(props.sidebarQuotaStyle),
          onSelect: props.actions?.setSidebarQuotaStyle,
          disabled: props.appearanceDisabled === true,
        })),
      section('composerQuota', t.composerCardTitle,
        h(ComposerQuotaPreference, {
          t,
          value: props.composerQuotaVisible !== false,
          onChange: props.actions?.setComposerQuotaVisible,
          disabled: props.appearanceDisabled === true,
        }),
        h(ComposerQuotaStyleChooser, {
          t,
          value: resolveComposerQuotaStyle(props.composerQuotaStyle),
          onSelect: props.actions?.setComposerQuotaStyle,
          disabled: props.appearanceDisabled === true,
        })),
      section('appearance', t.appearanceTitle,
        h(DashboardStyleChooser, {
          t,
          value: resolveDashboardStyle(props.dashboardStyle),
          onSelect: props.actions?.setDashboardStyle,
          disabled: props.appearanceDisabled === true,
        })),
      preview ? section('preview', words('同步预览', 'Synchronization preview'),
        ...['added', 'removed', 'updated'].map((kind) => {
          const list = Array.isArray(preview.diff?.[kind]) ? preview.diff[kind] : []
          return h('details', { key: kind },
            h('summary', null, `${previewLabels[kind]} (${list.length})`),
            h('ul', { className: 'ccg-diffList' }, list.map((model, index) => h('li', { key: `${kind}-${model.route}/${model.id}-${index}` },
              h('strong', null, model.name ?? model.id),
              model.name ? ` · ${model.id}` : '', ` · ${model.route}`,
              kind === 'updated' && Array.isArray(model.fields) && model.fields.length > 0
                ? ` — ${model.fields.map((field) => model.after !== undefined && model.before !== undefined
                  ? `${field}: ${shortJson(model.before?.[field])} → ${shortJson(model.after?.[field])}`
                  : field).join(' · ')}`
                : ''))))
        }),
        h('div', { className: 'ccg-row' },
          button(busy ? t.working : words('确认应用', 'Apply changes'), actions.applyPreview, true, busy, { busy }),
          button(words('取消', 'Cancel'), actions.dismissPreview, false, busy, { variant: 'ghost' }))) : null,
      section('models', words('模型管理', 'Model management'),
        goPlan
          ? null
          : h('div', { className: 'ccg-row' },
            button(busy ? t.working : words('刷新模型目录', 'Refresh models'), actions.discover, false, busy, { busy }),
            button(busy ? t.working : words('预览同步', 'Preview synchronization'), actions.preview, true, busy, { busy }),
            check(words('仅同步收藏', 'Sync favorites only'), data.onlyFavorites, (value) => actions.options({ onlyFavorites: value }), undefined, true)),
        h('div', { className: 'ccg-row' },
          h(Input, {
            value: String(query ?? ''),
            placeholder: words('搜索模型名称或 ID', 'Search models'),
            'aria-label': words('搜索模型', 'Search models'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('select', { className: 'ccg-select', value: activeFilter, disabled: busy, 'aria-label': words('模型筛选', 'Model filter'), onChange: (event) => setFilter(event.target.value) },
            ...[['all', words('全部', 'All')], ['favorites', words('收藏', 'Favorites')], ['hidden', words('已隐藏', 'Hidden')],
              ['custom', words('已自定义', 'Customized')], ['free', words('免费中', 'Free now')], ['vision', words('视觉', 'Vision')],
              ['reasoning', words('推理', 'Reasoning')], ['recent', words('最近 7 天新增', 'Added in 7 days')]]
              .map(([value, label]) => h('option', { key: value, value }, `${label} (${filterCounts[value]})`))),
          h('select', { className: 'ccg-select', value: sortBy, 'aria-label': words('模型排序', 'Model sort'), onChange: (event) => setSortBy(event.target.value) },
            h('option', { value: 'default' }, words('默认排序', 'Default order')),
            h('option', { value: 'rate' }, words('额度倍率：低 → 高', 'Quota burn rate: low → high')),
            h('option', { value: 'usage' }, words('用量：多 → 少', 'Usage: high → low')),
            h('option', { value: 'cost' }, words('估算费用：高 → 低', 'Estimated cost: high → low')))),
        pricingContext.stale === true
          ? h('p', { className: 'ccg-warnText', role: 'status', 'data-ccg-pricing-stale': true },
            t.modelPricingStale(
              Number.isFinite(pricingContext.capturedAt) ? new Date(pricingContext.capturedAt).toISOString().slice(0, 10) : '',
              Number.isFinite(pricingContext.ageDays) ? pricingContext.ageDays : '—',
              Number.isFinite(pricingContext.staleAfterDays) ? pricingContext.staleAfterDays : 14))
          : null,
        accountUsage.phase === 'error' ? hint(t.modelUsageUnavailable, 'ccg-warnText') : null,
        accountUsage.phase === 'ready' && accountUsage.report !== null && accountUsage.report.coverage?.complete !== true
          ? hint(t.modelUsageIncomplete, 'ccg-warnText') : null,
        !models.length ? emptyPanel('no-models',
          words('// 还没有可用模型', '// No models yet'),
          words('刷新模型目录，或等待首次自动同步。', 'Refresh the model catalog or wait for the initial automatic sync.'),
          [
            actionCard(1, words('刷新模型目录', 'Refresh model catalog'),
              words('重新读取 Command Code 模型目录', 'Reload the Command Code model catalog'),
              () => { void actions.discover() }, busy),
          ]) : null,
        models.length ? h('p', { className: 'ccg-hint', role: 'status' }, `${t.modelsCountSummary(publishedCount, selectedCount, models.length)} · ${words(`显示 ${shown.length} / ${models.length}`, `Showing ${shown.length} / ${models.length}`)}`) : null,
        !goPlan && data.onlyFavorites === true && models.length > 0 && selectedCount === 0
          ? h('p', { className: 'ccg-warnText', role: 'status' }, t.nothingWillPublish)
          : null,
        models.length && !shown.length ? emptyPanel('no-match',
          words('// 没有匹配的模型', '// No matching models'),
          words('没有匹配的模型，请调整搜索或筛选条件。', 'No matching models. Adjust your search or filter.'),
          [
            actionCard(1, words('清除筛选', 'Clear filters'), words('显示全部模型', 'Show all models'), () => {
              setQuery('')
              setFilter('all')
            }),
          ]) : null,
        h('div', { className: 'ccg-modelList', role: 'region', tabIndex: 0, 'aria-label': words('模型列表', 'Model list') },
          h('div', { className: 'ccg-modelTableHead', 'aria-hidden': 'true' },
            h('span', null, words('模型', 'Model')),
            h('span', { className: 'ccg-modelNum' }, words('上下文', 'Context')),
            h('span', null, words('智能度', 'Intelligence')),
            h('span', { className: 'ccg-modelNum' }, words('输入', 'Input')),
            h('span', { className: 'ccg-modelNum' }, words('输出', 'Output')),
            h('span', { className: 'ccg-modelNum' }, words('缓存读取', 'Cache read'))),
          orderedShown.map((model) => {
            const storedPref = preferences(model)
            const draft = drafts[model.id]
            const pref = { ...storedPref, ...(draft?.preference ?? {}) }
            const dirty = draft !== undefined
            const modelName = model.name ?? model.id
            const status = statusOf(model)
            const nonReasoning = model.reasoningEfforts === false || model.reasoning === false
            const overrides = []
            if (pref.displayName !== undefined) overrides.push(words('显示名', 'Name'))
            if (pref.contextWindow !== undefined) overrides.push(t.overrideWindow)
            if (pref.maxTokens !== undefined) overrides.push(t.overrideOutput)
            if (pref.reasoningPreset === 'custom' && pref.reasoningEfforts !== undefined) overrides.push(t.overrideReasoning)
            const isHidden = pref.hidden === true || model.autoDisabled === true
            const quota = model.quotaRate
            const deal = model.pricing?.deal !== null && typeof model.pricing?.deal === 'object' ? model.pricing.deal : undefined
            const dealExpiry = Number.isFinite(deal?.expiresAt) && deal.expiresAt > 0 ? deal.expiresAt : undefined
            const dealExpired = dealExpiry !== undefined && Date.now() >= dealExpiry
            const dealUntilDate = dealExpiry !== undefined && !dealExpired ? new Date(dealExpiry) : undefined
            const dealUntil = dealUntilDate !== undefined && !Number.isNaN(dealUntilDate.getTime())
              ? `${dealUntilDate.toISOString().slice(0, 16).replace('T', ' ')} UTC` : undefined
            const dealLabel = deal === undefined
              ? undefined
              : typeof deal.label === 'string' && deal.label !== '' ? deal.label : deal.free === true ? 'Free' : undefined
            const dealText = dealExpired ? null
              : dealLabel === undefined ? (free(model) ? 'FREE' : null)
                : deal.free === true || /^free$/i.test(dealLabel) ? 'FREE' : dealLabel
            const requiredPlan = typeof model.pricing?.requiredPlan === 'string' && model.pricing.requiredPlan !== ''
              ? model.pricing.requiredPlan : undefined
            const peak = model.peak
            const nextPeakChangeAt = Number.isFinite(quota?.nextPeakChangeAt) ? quota.nextPeakChangeAt
              : Number.isFinite(peak?.nextPeakChangeAt) ? peak.nextPeakChangeAt : undefined
            const peakActive = quota?.isPeak === true || peak?.isPeak === true
            const used = usageById[model.id]
            const quotaText = Number.isFinite(quota?.multiplier) && quota.kind === 'paid' ? formatQuotaMultiplier(quota.multiplier) : null
            const usageText = used === undefined || used.samples === 0 ? null
              : `${t.modelUsageLabel} ${formatCount(used.tokens)}${used.unpricedSamples === 0 ? ` · ≈ ${formatMoney(used.estimatedCostUsd)}` : ''}`
            return h('div', { key: `${model.route}/${model.id}`, className: 'ccg-modelRow', 'data-model-row': true, 'data-model-id': model.id },
              h('div', { className: 'ccg-modelRowHead' },
                h('div', { className: 'ccg-modelPrimary' },
                  h('div', { className: 'ccg-modelIdentity' },
                    h('strong', null, modelName),
                    h('div', { className: 'ccg-hint' }, `${model.id} · ${model.route}`)),
                  h('div', { className: 'ccg-modelBadges' },
                    h(Tag, { tone: status.tone }, t[status.key]),
                    quotaText === null ? null : h(Tag, {
                      tone: quota.isPeak === true ? 'warning' : 'info',
                      'data-ccg-quota-rate': true,
                      title: t.modelQuotaRateTooltip(quotaText, formatMoney(quota.monthlyValue), quota.isPeak, quota.peakMultiplier === undefined ? undefined : formatQuotaMultiplier(quota.peakMultiplier)),
                    }, quotaText),
                    nextPeakChangeAt === undefined ? null : h(PeakCountdown, {
                      target: nextPeakChangeAt, isPeak: peakActive, modelId: model.id, t,
                    }),
                    usageText === null ? null : h(Tag, {
                      tone: 'neutral', 'data-ccg-model-usage': true,
                      title: t.modelUsageTooltip(used.unpricedSamples > 0),
                    }, usageText),
                    dirty ? h(Tag, { tone: 'warning' }, words('有未保存修改', 'Unsaved changes')) : null,
                    model.autoDisabled === true ? h(Tag, { tone: 'outline' }, words('新模型 · 待手动启用', 'New · enable manually')) : null,
                    dealText === null ? null : h(Tag, {
                      tone: 'info', 'data-ccg-model-deal': true,
                      title: t.modelDealTooltip(dealLabel ?? dealText, deal?.term, dealUntil),
                    }, dealText),
                    requiredPlan === undefined ? null : h(Tag, {
                      tone: 'quiet', 'data-ccg-model-plan': requiredPlan,
                      title: t.modelPlanRequired(requiredPlan, data.plan ?? pricingContext.plan ?? '—'),
                    }, t.modelPlanRequiredShort(requiredPlan)),
                    vision(model) ? h(Tag, { tone: 'quiet' }, words('视觉', 'Vision')) : null,
                    reasoning(model) ? h(Tag, { tone: 'quiet' }, words('推理', 'Reasoning')) : null,
                    overrides.length > 0 ? h(Tag, { tone: 'neutral' }, overrides.join(' · ')) : null),
                  goPlan ? null : h('div', { className: 'ccg-modelActions' },
                    h('label', { className: 'ccg-iconToggle ccg-modelToggle' },
                      h('input', {
                        className: 'ccg-checkbox', type: 'checkbox', checked: pref.favorite === true, disabled: busy,
                        'aria-label': `${words('收藏', 'Favorite')} ${modelName} (${model.id})`,
                        onChange: (event) => actions.preference(model.id, { favorite: event.target.checked }),
                      }),
                      h('span', { 'aria-hidden': 'true' }, pref.favorite === true ? '★' : '☆'),
                      h('span', null, words('收藏', 'Favorite'))),
                    h('label', { className: 'ccg-iconToggle ccg-modelToggle' },
                      h('input', {
                        className: 'ccg-checkbox', type: 'checkbox', checked: isHidden, disabled: busy,
                        'aria-label': `${words('隐藏', 'Hide')} ${modelName} (${model.id})`,
                        onChange: (event) => actions.preference(model.id, { hidden: event.target.checked }),
                      }),
                      h('span', { 'aria-hidden': 'true' }, isHidden ? '◉' : '○'),
                      h('span', null, words('隐藏', 'Hidden'))))),
                h('div', { className: 'ccg-modelCell ccg-modelContext', 'data-ccg-model-context': true }, compactContext(model.contextWindow)),
                h('div', { className: 'ccg-modelCell ccg-modelIntelligence', 'data-ccg-model-intelligence': true },
                  intelligenceOf(model) === undefined ? '—' : [
                    h('span', { key: 'bar', className: 'ccg-modelIntelBar', 'aria-hidden': 'true' },
                      h('span', { className: 'ccg-modelIntelFill', style: { width: `${Math.max(0, Math.min(100, intelligenceOf(model)))}%` } })),
                    h('span', { key: 'value', className: 'ccg-modelIntelValue' }, intelligenceOf(model).toFixed(1)),
                  ]),
                h('div', { className: 'ccg-modelCell ccg-modelPrice', 'data-ccg-model-price': 'input' }, modelPrice(model, 'input')),
                h('div', { className: 'ccg-modelCell ccg-modelPrice', 'data-ccg-model-price': 'output' }, modelPrice(model, 'output')),
                h('div', { className: 'ccg-modelCell ccg-modelPrice', 'data-ccg-model-price': 'cacheRead' }, modelPrice(model, 'cacheRead'))),
              goPlan ? null : h('details', { className: 'ccg-modelDetails' },
                h('summary', { 'aria-label': `${words('编辑', 'Edit')} ${modelName} (${model.id})` }, words('编辑', 'Edit')),
                h('div', { className: 'ccg-modelEditor' },
                  h('div', { className: 'ccg-modelEditorGrid' },
                    h('label', { className: 'ccg-modelField' },
                      h('span', { className: 'ccg-fieldLabel' }, words('显示名', 'Display name')),
                      h('input', {
                        className: 'ccg-fbInput', type: 'text', maxLength: 120, disabled: busy,
                        value: pref.displayName ?? '',
                        placeholder: model.name ?? model.id,
                        'data-ccg-model-display-name': model.id,
                        'aria-label': `${modelName} (${model.id}) ${words('显示名', 'display name')}`,
                        onChange: (event) => updateDraft(model.id, (next) => {
                          const value = event.target.value
                          if (value.trim() === '') {
                            delete next.preference.displayName
                            if (!next.removeFields.includes('displayName')) next.removeFields.push('displayName')
                          } else {
                            next.preference.displayName = value
                            next.removeFields = next.removeFields.filter((key) => key !== 'displayName')
                          }
                        }),
                      })),
                    h('label', { className: 'ccg-modelField' },
                      h('span', { className: 'ccg-fieldLabel' }, words('推理预设', 'Reasoning preset')),
                      h('select', {
                        value: pref.reasoningPreset ?? 'auto', disabled: busy || nonReasoning, className: 'ccg-select',
                        title: nonReasoning ? t.reasoningUnsupported : undefined,
                        'aria-label': `${modelName} (${model.id}) ${words('推理预设', 'reasoning preset')}`,
                        onChange: (event) => updateDraft(model.id, (next) => {
                          next.preference.reasoningPreset = event.target.value
                          if (event.target.value === 'custom') next.preference.reasoningEfforts = pref.reasoningEfforts ?? { high: 'high' }
                        }),
                      }, ...[['auto', t.reasoningDefault], ['off', t.reasoningOff], ['balanced', t.reasoningBalanced],
                        ['deep', t.reasoningDeep], ['custom', t.reasoningCustom]]
                        .map(([value, label]) => h('option', { key: value, value, disabled: nonReasoning && !['auto', 'off'].includes(value) }, label)))),
                    number(words('窗口', 'Context'), pref.contextWindow,
                      (value) => draftNumber(model.id, 'contextWindow', value),
                      { min: 1, integer: true, allowEmpty: true, invalid: dirty && state.error !== null && state.error !== undefined }, `${modelName} (${model.id}) ${words('窗口', 'Context')}`),
                    number(words('输出上限', 'Output cap'), pref.maxTokens,
                      (value) => draftNumber(model.id, 'maxTokens', value),
                      { min: 1, integer: true, allowEmpty: true, invalid: dirty && state.error !== null && state.error !== undefined }, `${modelName} (${model.id}) ${words('输出上限', 'Output cap')}`)),
                  pref.reasoningPreset === 'custom' && !nonReasoning
                    ? h('div', { className: 'ccg-modelField' },
                      h('span', { className: 'ccg-fieldLabel' }, words('自定义推理映射 JSON（高级）', 'Custom reasoning mapping JSON (advanced)')),
                      h('textarea', {
                        className: 'ccg-textarea',
                        key: JSON.stringify(pref.reasoningEfforts ?? { high: 'high' }),
                        defaultValue: JSON.stringify(pref.reasoningEfforts ?? { high: 'high' }, null, 2),
                        rows: 4,
                        'aria-label': t.reasoningMappingLabel(`${modelName} (${model.id})`),
                        disabled: busy,
                        onBlur: (event) => {
                          try {
                            const mapping = JSON.parse(event.target.value)
                            updateDraft(model.id, (next) => {
                              next.preference.reasoningPreset = 'custom'
                              next.preference.reasoningEfforts = mapping
                            })
                          } catch (error) {
                            actions.error(new Error(t.errReasoningMapping(error instanceof Error ? error.message : String(error))))
                          }
                        },
                      }))
                    : null,
                  dirty ? h('div', { className: 'ccg-row ccg-draftActions' },
                    button(busy ? t.working : words('保存更改', 'Save changes'), () => { void saveDraft(model.id) }, true, busy, { busy }),
                    button(words('放弃', 'Discard'), () => clearDraft(model.id), false, busy, { variant: 'ghost' })) : null,
                  dirty && state.error !== null && state.error !== undefined ? h('p', { className: 'ccg-error', role: 'alert' }, t.writeRefused) : null,
                  overrides.length === 0 ? h('span', { className: 'ccg-muted' }, t.defaultOverrides) : null)))
          }),
        )),
      goPlan ? null : section('diagnostic', words('调用诊断', 'Model diagnostics'),
        h('div', { className: 'ccg-row' },
          h('select', {
            className: 'ccg-select', value: diagnosticModel, disabled: busy || publishedCount === 0,
            title: publishedCount === 0 ? words('先同步并应用更改，发布至少一个模型', 'Sync and apply changes to publish a model first') : undefined,
            'aria-label': words('诊断模型', 'Diagnostic model'),
            onChange: (event) => setDiagnosticModel(event.target.value),
          },
          h('option', { value: '' }, words('选择已发布模型', 'Select a published model')),
          ...publishedModels.map((model) => h('option', { key: `${model.route}/${model.id}`, value: `${model.route}/${model.id}` },
            `${model.name ?? model.id} · ${model.id} · ${model.route}`))),
          h('select', {
            className: 'ccg-select', value: diagnosticMode, disabled: busy,
            'aria-label': words('诊断类型', 'Diagnostic mode'),
            onChange: (event) => setDiagnosticMode(event.target.value),
          },
          h('option', { value: 'connection' }, t.modeConnection),
          h('option', { value: 'stream' }, t.modeStream),
          h('option', { value: 'tools' }, t.modeTools)),
          diagnosticReasoning.length > 0
            ? h('select', {
              className: 'ccg-select', value: diagnosticEffort,
              disabled: busy || diagnosticMode === 'connection',
              title: diagnosticMode === 'connection' ? words('连接测试只检查 HTTP 连通性，不验证思考档位', 'Connection mode checks HTTP connectivity only; it does not verify an effort level') : undefined,
              'aria-label': words('诊断思考档位', 'Diagnostic reasoning effort'),
              onChange: (event) => setDiagnosticEffort(event.target.value),
            },
            h('option', { value: '' }, words('不指定思考档位', 'No effort override')),
            ...diagnosticReasoning.map((level) => h('option', { key: level, value: level }, level)))
            : null,
          button(busy ? t.working : words('开始诊断', 'Run diagnostic'), () => actions.diagnose(
            selectedDiagnostic, diagnosticMode,
            diagnosticReasoning.length > 0 && diagnosticMode !== 'connection' && diagnosticEffort !== '' ? diagnosticEffort : undefined,
          ), true, busy || !selectedDiagnostic, {
            busy,
            title: selectedDiagnostic === undefined
              ? words('先选择已发布的模型', 'Select a published model first')
              : words('每次诊断会发送 1 次真实模型请求，可能消耗额度。', 'Each diagnostic sends one real model request and may consume quota.'),
          }),
          state.diagnosisId ? button(state.cancelling === true ? t.cancelling : words('取消诊断', 'Cancel diagnostic'), actions.cancelDiagnosis, false, state.cancelling === true, {
            busy: state.cancelling === true,
            variant: 'ghost',
          }) : null),
        state.diagnosis ? (() => {
          const diagnosis = state.diagnosis
          /**
           * Name the model the Host actually diagnosed. `model.id` alone is
           * ambiguous: the same id can be published over several routes with
           * different display names. Prefer the route reported in the result,
           * match route+id, and fall back to the model captured when the run
           * was started — never to a same-id model on another route.
           */
          const reportedRoute = typeof diagnosis.route === 'string' && diagnosis.route !== '' ? diagnosis.route : undefined
          const captured = state.diagnosisSelection ?? null
          const route = reportedRoute ?? (captured !== null && captured.route !== undefined ? captured.route : undefined)
          // Never resolve a name by id alone when the route is unknown: that is
          // exactly how a same-id model from another route got mislabelled.
          const matched = diagnosis.model !== undefined && route !== undefined
            ? publishedModels.find((model) => model.id === diagnosis.model && model.route === route)
            : undefined
          const capturedName = captured !== null && diagnosis.model !== undefined
            && captured.id === diagnosis.model && (route === undefined || captured.route === route)
            ? captured.name : undefined
          const name = diagnosis.model
            ? matched?.name ?? capturedName ?? diagnosis.model
            : undefined
          const meta = [
            diagnosticModeLabel(t, diagnosis.mode ?? diagnosticMode),
            name,
            typeof diagnosis.effort === 'string' && diagnosis.effort !== '' ? words('档位 ', 'effort ') + diagnosis.effort : undefined,
            typeof diagnosis.classification === 'string' ? ({
              accepted: words('已接受', 'accepted'),
              'effort-rejected': words('档位被拒', 'effort rejected'),
              'credential-invalid': words('密钥无效', 'credential invalid'),
              'permission-denied': words('权限不足', 'permission denied'),
              'rate-limited': words('被限流', 'rate limited'),
              'quota-exhausted': words('额度耗尽', 'quota exhausted'),
              'stream-corrupt': words('流损坏', 'corrupt stream'),
              'model-unavailable': words('模型不可用', 'model unavailable'),
              'request-rejected': words('请求被拒', 'request rejected'),
              'stream-failed': words('流式失败', 'stream failed'),
              'unexpected-answer': words('应答不符合预期', 'unexpected answer'),
              timeout: words('超时', 'timeout'),
              cancelled: words('已取消', 'cancelled'),
              network: words('网络失败', 'network error'),
            }[diagnosis.classification] ?? diagnosis.classification) : undefined,
            diagnosis.status !== undefined && diagnosis.status !== null ? `HTTP ${diagnosis.status}` : undefined,
            diagnosis.code ? String(diagnosis.code) : undefined,
            Number.isFinite(diagnosis.ms) ? `${diagnosis.ms} ms` : undefined,
          ].filter((part) => part !== undefined && part !== null && part !== '')
          return h('div', { className: 'ccg-diagnosis', role: 'status', 'aria-live': 'polite' },
            h('div', { className: 'ccg-row' },
              h(Tag, { tone: diagnosis.ok === true ? 'success' : diagnosis.code === 'cancelled' ? 'neutral' : 'danger' },
                diagnosis.ok === true ? words('成功', 'Passed') : diagnosis.code === 'cancelled' ? words('已取消', 'Cancelled') : words('失败', 'Failed')),
              ...meta.map((part, index) => h('span', { key: `${index}-${part}`, className: index === 0 ? 'ccg-strong' : 'ccg-muted' }, `${index === 0 ? '' : ' · '}${part}`))),
            diagnosis.detail ? h('pre', { className: 'ccg-pre' }, String(diagnosis.detail)) : null)
        })() : state.diagnosisId ? h('div', {
          className: 'ccg-diagnosis',
          role: 'status',
          'aria-live': 'polite',
          'aria-busy': 'true',
          'data-ccg-diagnosis-phase': state.cancelling === true ? 'cancelling' : 'running',
        },
        h('div', { className: 'ccg-row' },
          h('span', { className: 'ccg-spinner', 'aria-hidden': 'true' }),
          h('span', { className: 'ccg-muted' }, state.cancelling === true
            ? words('正在取消诊断…', 'Cancelling diagnostic…')
            : words('正在诊断，等待模型响应…', 'Running diagnostic; waiting for the model…')))) : null),
      section('alerts', t.noticeTitle,
        h('div', { className: 'ccg-noticeGrid' },
          h('div', { className: 'ccg-noticeRules' },
            h('p', { className: 'ccg-noticeRulesLabel' }, t.noticeRules),
            switchRow(t.alertQuota, alerts.enabled, (value) => actions.options({ alertThresholds: { ...alerts, enabled: value } }), h(IconBell, { size: 18 })),
            h('div', { className: 'ccg-thresholdGrid' },
              number(t.alertFiveHour, alerts.fiveHourPercent, (value) => actions.options({ alertThresholds: { ...alerts, fiveHourPercent: value } }), { min: 1, max: 100, integer: true, unit: t.alertPercentUnit }),
              number(t.alertWeekly, alerts.weeklyPercent, (value) => actions.options({ alertThresholds: { ...alerts, weeklyPercent: value } }), { min: 1, max: 100, integer: true, unit: t.alertPercentUnit }),
              number(t.alertBalance, alerts.balanceBelow, (value) => actions.options({ alertThresholds: { ...alerts, balanceBelow: value } }), { min: 0, step: 0.01, unit: t.alertCreditUnit })),
            switchRow(t.alertModelChanges, data.modelChangeNotifications !== false, (value) => actions.options({ modelChangeNotifications: value }), h(IconLayers, { size: 18 }), { green: true })),
          h('div', { className: 'ccg-noticePanel' },
            h('div', { className: 'ccg-noticeHead' },
              h('span', { className: 'ccg-noticeTitle' }, t.noticeRecent),
              h('div', { className: 'ccg-noticeActions' },
                iconButton(h(IconRefresh, { size: 18 }), t.noticeRefresh,
                  () => { void actions.refresh() }, { busy: state.refreshing === true, disabled: busy || state.refreshing === true, 'aria-busy': state.refreshing === true ? 'true' : undefined, 'data-ccg-notice-refresh': true }),
                iconButton(h(IconCheckAll, { size: 18 }), t.noticeReadAll,
                  () => { void actions.notificationsRead() }, { disabled: busy || !hasUnreadNotifications }),
                confirmClear
                  ? h(React.Fragment, null,
                    button(t.noticeConfirmClear, async () => {
                      const cleared = await actions.notificationsClear()
                      setConfirmClear(false)
                      focusLater(cleared === true ? '[data-ccg-notice-refresh]' : '[data-ccg-notice-clear-trigger]')
                    }, false, busy || !hasNotifications, { variant: 'danger', 'data-ccg-notice-confirm': true }),
                    button(words('取消', 'Cancel'), () => {
                      setConfirmClear(false)
                      focusLater('[data-ccg-notice-clear-trigger]')
                    }, false, false, { variant: 'ghost', 'data-ccg-notice-cancel': true }))
                  : iconButton(h(IconTrash, { size: 18 }), t.noticeClear, () => {
                    setConfirmClear(true)
                    focusLater('[data-ccg-notice-confirm]')
                  }, { disabled: busy || !hasNotifications, variant: 'danger', 'data-ccg-notice-clear-trigger': true }))),
            events.length === 0
              ? h('div', { className: 'ccg-noticeEmpty' },
                h('span', { className: 'ccg-noticeEmptyIcon', 'aria-hidden': 'true' }, h(IconBell, { size: 22 })),
                h('p', { className: 'ccg-noticeEmptyTitle' }, t.noticeEmpty))
              : h('ul', { className: 'ccg-notificationList' }, ...events.map((event, index) => h('li', { key: event.id ?? `${event.at ?? ''}-${index}` },
                event.read === true ? null : h('span', { 'aria-hidden': 'true' }, '● '),
                event.read === true ? null : srOnly(`${t.notificationUnread} `),
                new Date(event.at).toLocaleString(english ? 'en-US' : 'zh-CN'), ' — ',
                event.type === 'quota'
                  ? `${quotaLabels[event.key] ?? event.key}: ${Number(event.value).toFixed(2)}${event.key === 'balance' ? words(' 积分', ' credits') : '%'} (${event.threshold})`
                  : `${changeLabels[event.change] ?? event.change ?? ''} ${event.name ?? event.model ?? ''}`)))))),
      section('accountPool', t.multiAccountTitle,
        h(MultiAccountSettings, {
          t, actions, plan: data.plan, primaryCredentialRef: data.credentialRef,
          active: props.pageView === undefined || props.pageView === 'settings',
        })),
      renderGoCompat(),
      section('zdr', t.zdrTitle,
        h('div', { className: 'ccg-privacyRow', 'data-ccg-zdr-status': zdr.enabled === true ? 'on' : 'off' },
          h('span', { className: 'ccg-privacyIcon', 'aria-hidden': 'true' }, h(IconShield, { size: 20 })),
          h('div', { className: 'ccg-privacyText' },
            h('div', { className: 'ccg-privacyTitle' }, t.zdrEnable),
            h('div', { className: 'ccg-privacyDesc' }, t.zdrSimpleHint)),
          h(Switch, {
            checked: zdr.enabled === true, label: t.zdrEnable, disabled: busy,
            onChange: (value) => { setZdrSaved(false); void actions.options({ zdrEnabled: value }) },
          })),
        h('button', {
          type: 'button', className: 'ccg-privacyRow', 'aria-expanded': zdrAdvanced,
          'aria-controls': zdrAdvanced ? `${uid}-zdr-editor` : undefined,
          'data-ccg-zdr-advanced': true, onClick: () => setZdrAdvanced(!zdrAdvanced),
        },
        h('span', { className: 'ccg-privacyIcon ccg-info', 'aria-hidden': 'true' }, h(IconSliders, { size: 20 })),
        h('span', { className: 'ccg-privacyText' }, h('span', { className: 'ccg-privacyTitle' }, t.zdrAdvancedTitle)),
        h('span', { className: 'ccg-privacyChevron', 'aria-hidden': 'true' }, h(IconChevronRight, { size: 18 }))),
        zdrAdvanced
          ? h('div', { className: 'ccg-privacyEditor', id: `${uid}-zdr-editor`, 'data-ccg-zdr-editor': true },
            h('label', { className: 'ccg-field' },
              h('span', { className: 'ccg-fieldLabel' }, t.zdrExceptionsLabel),
              h('textarea', {
                className: 'ccg-textarea', rows: 4, value: zdrDraftText, disabled: busy,
                placeholder: t.zdrExceptionsPlaceholder,
                'aria-label': t.zdrExceptionsLabel, 'data-ccg-zdr-exceptions': true,
                onChange: (event) => {
                  setZdrDraft(event.target.value)
                  setZdrDraftError(null)
                  setZdrSaved(false)
                },
              })),
            zdrDraftError === null ? null : h('p', { className: 'ccg-error', role: 'alert' }, zdrDraftError),
            zdrSaved === true ? h('p', { className: 'ccg-ok', role: 'status', 'data-ccg-zdr-saved': true }, t.zdrExceptionsSaved) : null,
            h('div', { className: 'ccg-row' },
              button(t.zdrExceptionsSave, () => { void saveZdrExceptions() }, false, busy || !zdrDraftDirty, { 'data-ccg-zdr-save': true }),
              button(t.zdrExceptionsRestore, () => {
                setZdrDraft(null)
                setZdrDraftError(null)
                setZdrSaved(false)
              }, false, busy || zdrDraft === null, { 'data-ccg-zdr-restore': true, variant: 'ghost' })))
          : null),
      section('transfer', words('配置导出与恢复', 'Export and restore preferences'),
        h('div', { className: 'ccg-row' },
          button(busy ? t.working : words('生成导出文件', 'Export preferences'), actions.export, false, busy, { busy }),
          state.transferText ? button(words('下载 JSON', 'Download JSON'), () => {
            try {
              const url = URL.createObjectURL(new Blob([state.transferText], { type: 'application/json' }))
              const link = document.createElement('a')
              link.href = url
              link.download = 'commandcode-preferences.json'
              link.style.display = 'none'
              document.body?.appendChild?.(link)
              link.click()
              link.remove?.()
              setTimeout(() => URL.revokeObjectURL(url), 1000)
            } catch (error) { actions.error(error) }
          }) : null,
          h('label', { className: 'ccg-fileLabel' }, words('读取 JSON 文件', 'Open JSON file'),
            h('input', {
              className: 'ccg-fileInput', type: 'file', accept: '.json,application/json', disabled: busy,
              onChange: async (event) => {
                const input = event.currentTarget
                const file = input.files?.[0]
                if (!file) return
                if (file.size > 1024 * 1024) {
                  actions.error(new Error(t.errFileTooLarge))
                  try { input.value = '' } catch { /* file inputs may reject clearing in some engines */ }
                  return
                }
                // The read is asynchronous. Reserve a revision *now*, so a
                // preview still in flight for the old text is already stale,
                // and drop this read if newer text arrives while it loads.
                const token = actions.reserveTransfer()
                try { actions.transferText(await file.text(), token) } catch (error) { actions.error(error) }
                try { input.value = '' } catch { /* ignore */ }
              },
            }))),
        h('textarea', {
          className: 'ccg-textarea', rows: 9, value: state.transferText, disabled: busy,
          'aria-label': words('配置 JSON', 'Configuration JSON'),
          onChange: (event) => actions.transferText(event.target.value),
        }),
        h('div', { className: 'ccg-row' },
          h('select', {
            className: 'ccg-select', value: importMode, disabled: busy,
            'aria-label': words('导入方式', 'Import mode'),
            onChange: (event) => actions.importMode(event.target.value),
          },
          h('option', { value: 'merge' }, words('合并', 'Merge')),
          h('option', { value: 'replace' }, words('替换可迁移设置', 'Replace portable settings'))),
          button(busy ? t.working : words('预览导入', 'Preview import'), () => actions.importPreview(importMode), false, busy || !state.transferText, { busy })),
        importPreview ? h('div', { className: 'ccg-section', role: 'status' },
          h('p', { className: 'ccg-hint' }, `${words('导入方式：', 'Import mode: ')}${importPreview.mode === 'replace' ? words('替换可迁移设置', 'Replace portable settings') : words('合并', 'Merge')}`),
          Array.isArray(importPreview.changes) && importPreview.changes.length > 0
            ? h('div', null,
              h('p', { className: 'ccg-hint' }, words('将修改：', 'Will change:')),
              h('ul', { className: 'ccg-diffList' }, importPreview.changes.map((change, index) => h('li', { key: `${change.key}-${index}` },
                h('span', { className: 'ccg-mono' }, `${change.op === 'unset' ? words('清除', 'Unset') : words('设置', 'Set')} ${change.key}`),
                change.op === 'set' ? ` = ${shortJson(change.value)}` : ''))))
            : hint(words('配置没有变化。', 'No configuration changes.')),
          h('div', { className: 'ccg-row' },
            button(busy ? t.working : words('确认导入', 'Apply import'), actions.importApply, true, busy, { busy }))) : null),
      section('context', words('上下文保护', 'Context protection'),
        check(words('启用网关超限恢复', 'Enable gateway overflow recovery'), context.recoverUpstreamOverflow, (value) => actions.options({ recoverUpstreamOverflow: value })),
        number(words('提前剪枝比例（0 关闭）', 'Pre-request prune ratio (0 disables)'), context.contextGuardRatio, (value) => actions.options({ contextGuardRatio: value }), { min: 0, max: 1, step: 0.05 }),
        number(words('模型窗口上限（0 保留上游值）', 'Context window cap (0 keeps upstream)'), context.maxContextWindow, (value) => actions.options({ maxContextWindow: value }), { min: 0, integer: true })),
      section('update', t.updateTitle,
        renderHostUpdate())
      )
    }
    function SettingsPage(props) {
      const state = React.useSyncExternalStore(props.management.store.subscribe, props.management.store.getSnapshot)
      const mainState = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const [guideOverride, setGuideOverride] = React.useState(null)
      const uid = domUid(React.useId())
      const view = state.view ?? 'overview'
      const t = props.t
      const english = t.lang === 'en'
      const workspace = props.workspace === true
      const dashboardStyle = resolveDashboardStyle(mainState.fields?.dashboardStyle ?? props.dashboardStyle)
      const mainStatus = mainState.status
      const mainUsage = mainState.usage ?? { phase: 'idle', report: undefined, error: null }
      const usageBusy = mainUsage.phase === 'loading'
      const usageReport = mainUsage.report !== null && typeof mainUsage.report === 'object' ? mainUsage.report : undefined
      const subscription = usageReport !== undefined ? usageReport.subscription ?? null : mainStatus?.subscription ?? null
      const subscriptionTag = subscriptionTagText(subscription, t)
      const subtitle = typeof t.consoleSubtitle === 'string' ? t.consoleSubtitle.trim() : ''
      const modelsFound = Object.values(mainStatus?.targets ?? {})
        .filter((target) => target !== null && typeof target === 'object' && target.created === true)
        .reduce((total, target) => total + (Number.isFinite(target.models) ? target.models : 0), 0)
      const catalogCount = Array.isArray(state.data?.models) ? state.data.models.length : 0
      const version = statusVersion(mainStatus)
      const onboardingDone = mainState.fields?.onboardingCompleted === true
      const guideOpen = workspace && (guideOverride === null ? !onboardingDone : guideOverride)
      const finishGuide = () => {
        setGuideOverride(false)
        if (!onboardingDone) void props.actions.completeOnboarding?.()
        focusLater('[data-ccg-guide-trigger]')
      }
      const deferGuide = () => {
        setGuideOverride(false)
        focusLater('[data-ccg-guide-trigger]')
      }
      const refreshAfterAccountChange = async () => {
        await props.management.actions.refresh?.()
        await props.actions.refreshStatusAfter?.()
        await props.actions.refreshUsageAfter?.()
      }
      const pages = [['overview', english ? 'Overview' : '概览'], ['models', english ? 'Models' : '模型'],
        ['account', english ? 'Usage & alerts' : '用量与提醒'], ['settings', english ? 'Settings' : '设置'],
        ['appearance', t.appearanceTab ?? (english ? 'Dashboard' : '仪表盘')]]
      const tabId = (id) => `${uid}-page-${id}`
      const contentId = `${uid}-page-content`
      const notifications = Array.isArray(state.data?.notifications) ? state.data.notifications : []
      const unreadCount = notifications.filter((event) => !event.read).length
      const navigate = props.management.actions.navigate
      const tabs = h('nav', { className: 'ccg-pageNav', role: 'tablist', 'aria-label': english ? 'Command Code sections' : 'Command Code 分区' },
        ...pages.map(([id, label], index) => h('button', {
          key: id, id: tabId(id), type: 'button', role: 'tab', className: 'ccg-pageTab',
          'data-ccg-page': id,
          'aria-selected': view === id, 'aria-controls': contentId, tabIndex: view === id ? 0 : -1,
          onClick: () => navigate(id), onKeyDown: (event) => {
            const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? pages.length - 1 : (index + delta + pages.length) % pages.length
            if (!delta && !['Home', 'End'].includes(event.key)) return
            event.preventDefault(); navigate(pages[next][0])
            event.currentTarget.parentElement?.querySelector?.(`[data-ccg-page="${pages[next][0]}"]`)?.focus?.()
          },
        }, label, id === 'account' && unreadCount > 0
          ? h('span', { className: 'ccg-tabBadge' },
            h('span', { 'aria-hidden': 'true' }, String(unreadCount)),
            srOnly(` ${t.unreadNotifications(unreadCount)}`))
          : null)))
      const pageBody = h('div', { className: 'ccg-page' },
        tabs,
        h('div', { id: contentId, className: 'ccg-pageContent', role: 'tabpanel', 'aria-labelledby': tabId(view) },
          workspace && view === 'overview' && guideOpen
            ? h(SetupGuide, {
              t, hasKey: mainStatus?.hasKey === true, plan: mainState.fields?.plan,
              modelsFound, catalogCount, syncing: mainState.sync?.phase === 'running',
              onboardingCompleted: onboardingDone, onFinish: finishGuide, onLater: deferGuide,
              onChangeAccount: () => navigate('settings'),
              actions: props.actions, status: mainStatus, statusError: mainState.statusError,
              keyState: mainState.key, saving: mainState.phase === 'saving',
              usage: usageReport, management: props.management, syncError: mainState.sync?.error ?? null,
            })
            : null,
          h(CommandCodeCard, { ...props, chrome: workspace ? false : props.chrome, pageView: view, dashboardStyle, workspace }),
          h(ManagementPanel, {
          ...props, pageView: view, dashboardStyle, appearanceDisabled: mainStatus?.writable === false,
          pluginVersion: version,
          sidebarQuotaVisible: mainState.fields?.showSidebarQuota !== false,
          composerQuotaVisible: mainState.fields?.showComposerQuota !== false,
          composerQuotaStyle: resolveComposerQuotaStyle(mainState.fields?.composerQuotaStyle),
          sidebarQuotaStyle: resolveSidebarQuotaStyle(mainState.fields?.sidebarQuotaStyle ?? props.sidebarQuotaStyle),
          }),
          workspace && view === 'account' && typeof props.sessionId === 'string' && props.sessionId !== ''
            ? h('div', { className: 'ccg-root ccg-workspaceSession' },
              h('section', { className: 'ccg-card' }, h(SessionUsagePanel, { t, sessionId: props.sessionId })))
            : null))
      if (!workspace) return pageBody
      return h('main', {
        className: 'ccg-console ccg-workspace', 'data-ccg-console': true, 'data-ccg-usage': true, 'data-ccg-management': true,
        'data-ccg-active-view': view,
        'aria-busy': usageBusy ? 'true' : undefined,
      },
        h('header', { className: 'ccg-consoleHead' },
          h('div', { className: 'ccg-consoleTitleWrap' },
            h('span', { className: 'ccg-consoleMark' }, h(CommandCodeMark, { size: 22 })),
            h('div', null,
              h('h2', { className: 'ccg-consoleTitle' }, t.consoleTitle),
              subtitle === '' ? null : h('p', { className: 'ccg-hint' }, subtitle))),
          h('div', { className: 'ccg-row ccg-consoleActions' },
            subscriptionTag !== null
              ? h(Tag, { tone: 'neutral' }, subscriptionTag)
              : mainStatus?.plan ? h(Tag, { tone: 'info' }, mainStatus.plan.toUpperCase()) : null,
            modelsFound > 0
              ? h(Tag, { tone: 'success', className: 'ccg-tagIcon' }, [
                IconCheck === undefined ? null : h(IconCheck, { key: 'icon', size: 14 }),
                t.modelsReady(modelsFound),
              ]) : null,
            mainStatus === undefined || mainStatus === null ? null
              : mainStatus.hasKey === true
                ? h(Tag, { tone: 'success' }, mainStatus.keySource === 'environment' ? t.keyReadyEnv : t.keyReady)
                : h(Tag, { tone: 'danger' }, t.keyMissing),
            mainStatus?.writable === false ? h(Tag, { tone: 'danger' }, t.settingsUnavailable) : null,
            version === undefined ? null : h('span', { className: 'ccg-muted' }, `v${version}`),
            h(Button, { variant: 'ghost', 'data-ccg-guide-trigger': true, onClick: () => { navigate('overview'); setGuideOverride(true) } }, t.onboardingOpen),
            h(MultiAccountSelector, {
              t, actions: props.management.actions,
              afterChange: refreshAfterAccountChange,
              onManage: () => navigate('settings'),
            }))),
        mainUsage.error === undefined || mainUsage.error === null
          ? null
          : h('p', { className: 'ccg-error', role: 'alert' }, `${t.usageFailed}: ${mainUsage.error}`),
        pageBody)
    }

    /**
     * Global Go-subscription consent prompt.
     *
     * Mounted from the always-present sidebar footer slot, not from a
     * management tab, so a detected Go account is asked for consent on any
     * main surface. Dismissing suppresses the prompt for the same consent
     * versions until the page reloads; accepting enables the experimental
     * provider and closes the dialog.
     */
    function GoCompatPromptHost(props) {
      const t = props.t
      const actions = props.management?.actions ?? props.actions
      const mainState = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const uid = domUid(React.useId())
      const status = mainState.status
      const usage = mainState.usage ?? { phase: 'idle', report: undefined, error: null }
      const usageReport = usage.report !== null && usage.report !== undefined && typeof usage.report === 'object'
        ? usage.report : undefined
      const subscription = usageReport !== undefined ? usageReport.subscription ?? null : status?.subscription ?? null
      const detectedGo = subscriptionPlan(subscription) === 'go' || mainState.fields?.plan === 'go'
      const [goCompat, setGoCompat] = React.useState({ phase: 'idle', result: null, error: null })
      const [goAccepted, setGoAccepted] = React.useState(false)
      const [dismissedFor, setDismissedFor] = React.useState(null)
      const [onboardingOpen, setOnboardingOpen] = React.useState(false)
      const goPending = React.useRef(false)

      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return undefined
        const sync = () => setOnboardingOpen(document.querySelector('[data-ccg-onboarding]') !== null)
        sync()
        if (!document.body) return undefined
        const observer = new MutationObserver(sync)
        observer.observe(document.body, { childList: true, subtree: true })
        return () => observer.disconnect()
      }, [])

      const refreshGoCompat = async () => {
        if (goPending.current || typeof actions.goCompatStatus !== 'function') return
        goPending.current = true
        setGoCompat((previous) => ({ phase: 'loading', result: previous.result, error: null }))
        try {
          const result = await actions.goCompatStatus()
          setGoCompat({ phase: 'ready', result: result !== null && typeof result === 'object' ? result : null, error: null })
          setGoAccepted(false)
        } catch (error) {
          setGoCompat((previous) => ({
            phase: 'error', result: previous.result,
            error: typeof error?.code === 'string' ? error.code : (error instanceof Error ? error.message : String(error)),
          }))
        } finally {
          goPending.current = false
        }
      }
      React.useEffect(() => {
        if (detectedGo && typeof actions.goCompatStatus === 'function') void refreshGoCompat()
      }, [detectedGo, actions, usageReport?.fetchedAt])

      const applyGoCompatAction = async (run) => {
        if (goPending.current) return
        goPending.current = true
        setGoCompat((previous) => ({ phase: 'loading', result: previous.result, error: null }))
        try {
          const result = await run()
          setGoCompat({ phase: 'ready', result: result !== null && typeof result === 'object' ? result : null, error: null })
          setGoAccepted(false)
        } catch (error) {
          setGoCompat((previous) => ({
            phase: 'error', result: previous.result,
            error: typeof error?.code === 'string' ? error.code : (error instanceof Error ? error.message : String(error)),
          }))
        } finally {
          goPending.current = false
        }
      }

      const goStatus = goCompat.result
      if (goStatus === null || goStatus === undefined || goStatus.visible !== true) return null
      if (goStatus.killSwitch === true || goStatus.allowed === true) return null
      if (!(goStatus.needsConsent === true || goStatus.needsReconsent === true)) return null
      if (onboardingOpen) return null
      const versions = goStatus.versions !== null && typeof goStatus.versions === 'object' ? goStatus.versions : {}
      const promptKey = `${goStatus.account?.planId ?? goStatus.account?.kind ?? ''}:${versions.consentVersion ?? ''}:${versions.implementationVersion ?? ''}:${versions.headerVersion ?? ''}`
      if (dismissedFor === promptKey) return null
      const working = goCompat.phase === 'loading'
      const catalogReady = goStatus.modelCatalogReady === true
      const titleId = `${uid}-go-prompt-title`
      const dismiss = () => setDismissedFor(promptKey)
      return h('div', { className: 'ccg-onboardingBackdrop ccg-goPromptBackdrop', 'data-ccg-go-prompt': true },
        // The sidebar slot is outside `.ccg-root`, so bring the theme token
        // scope (and scoped Button/Tag/Checkbox styles) with the dialog. The
        // `display:contents` wrapper adds no box of its own.
        h('div', { className: 'ccg-root ccg-goPromptRoot' },
          h('section', { className: 'ccg-onboardingDialog ccg-goPromptDialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
            h('header', { className: 'ccg-onboardingHead' },
              h('span', { className: 'ccg-onboardingMark', 'aria-hidden': 'true' }, h(CommandCodeMark, { size: 22 })),
              h('div', { className: 'ccg-onboardingBrand' },
                h('h2', { id: titleId, className: 'ccg-onboardingTitle' }, t.goCompatPromptTitle))),
            h('p', { className: 'ccg-onboardingIntro' }, t.goCompatPromptIntro),
            h('div', { className: 'ccg-goPromptDetected' },
              h(Tag, { tone: 'info' }, t.goCompatPromptDetected(goStatus.account?.planId ?? '')),
              h('span', { className: 'ccg-muted' }, t.goCompatPromptEffect)),
            h('label', { className: 'ccg-check' },
              h('input', {
                className: 'ccg-checkbox', type: 'checkbox', checked: goAccepted, disabled: working,
                'data-ccg-go-prompt-accept': true, onChange: (event) => setGoAccepted(event.target.checked),
              }), h('span', null, t.goCompatNotChecked)),
            catalogReady === false ? h('p', { className: 'ccg-hint' }, t.goCompatNoModels) : null,
            goCompat.error === null ? null : h('p', { role: 'alert', className: 'ccg-error ccg-updateMessage' }, t.goCompatBridgeFailed),
            h('div', { className: 'ccg-row ccg-goPromptActions' },
              h(Button, {
                variant: 'primary', size: 'sm',
                disabled: working || goAccepted !== true || catalogReady === false,
                'aria-busy': working ? 'true' : undefined,
                'data-ccg-go-prompt-enable': true,
                onClick: () => { if (goAccepted === true) void applyGoCompatAction(() => actions.goCompatEnable(true)) },
              }, working ? t.goCompatEnabling : t.goCompatEnable),
              h(Button, { variant: 'ghost', size: 'sm', disabled: working, onClick: dismiss, 'data-ccg-go-prompt-later': true }, t.goCompatLater)))))
    }

    /** Multi-account pool and route management for the Command Code workspace. */
    function MultiAccountSettings(props) {
      const t = props.t
      const actions = props.actions
      const plan = typeof props.plan === 'string' ? props.plan : ''
      const [pool, setPool] = React.useState({ phase: 'idle', data: null, error: null })
      const [draft, setDraft] = React.useState({ apiKey: '' })
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const alive = React.useRef(true)
      const triedImportCurrent = React.useRef(false)
      React.useEffect(() => () => { alive.current = false }, [])

      const refresh = async () => {
        if (typeof actions.accountPoolStatus !== 'function') return
        setPool((previous) => ({ phase: 'loading', data: previous.data, error: null }))
        try {
          const data = await actions.accountPoolStatus()
          if (alive.current) setPool({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
        } catch (failure) {
          if (alive.current) setPool((previous) => ({
            phase: 'error', data: previous.data,
            error: typeof failure?.code === 'string' ? failure.code : (failure instanceof Error ? failure.message : String(failure)),
          }))
        }
      }
      const failureText = (failure) => {
        const code = typeof failure?.code === 'string'
          ? failure.code
          : (failure instanceof Error ? failure.message : String(failure ?? ''))
        const mapped = {
          'api-key-rejected': t.multiAccountKeyRejected,
          'api-key-invalid': t.multiAccountKeyInvalid,
          'api-key-empty': t.multiAccountApiKeyRequired,
          'credentials-unavailable': t.multiAccountCredentialUnsupported,
          'credentials-read-only': t.multiAccountCredentialReadOnly,
          'key-verify-unavailable': t.syncErrKeyVerifyUnavailable,
          'key-verify-network': t.syncErrKeyVerifyNetwork,
          'key-verify-rate-limited': t.syncErrKeyVerifyRateLimited,
          'key-verify-quota-exhausted': t.syncErrKeyVerifyQuotaExhausted,
          'account-key-missing': t.multiAccountCredentialMissing,
          'GO_PROVIDER_UNAVAILABLE': t.multiAccountReasonGo,
        }[code]
        return typeof mapped === 'string' && mapped !== '' ? mapped : code
      }
      const importCurrentIfEmpty = async (data) => {
        if (Array.isArray(data?.accounts) && data.accounts.length > 0) return data
        if (triedImportCurrent.current || typeof actions.accountPoolImportCurrent !== 'function') return data
        triedImportCurrent.current = true
        try {
          return await actions.accountPoolImportCurrent()
        } catch (failure) {
          const code = typeof failure?.code === 'string' ? failure.code : ''
          if (!['no-api-key', 'account-key-missing', 'api-key-empty'].includes(code)) {
            if (alive.current) setError(failureText(failure))
          }
          return data
        }
      }
      const refreshUsage = async (id) => {
        if (typeof actions.accountPoolRefreshUsage !== 'function') {
          await refresh()
          return
        }
        setPool((previous) => ({ phase: 'loading', data: previous.data, error: null }))
        setError(null)
        try {
          const data = await importCurrentIfEmpty(await actions.accountPoolRefreshUsage(id))
          if (alive.current) setPool({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
        } catch (failure) {
          if (alive.current) {
            setPool((previous) => ({ phase: 'error', data: previous.data, error: failureText(failure) }))
            setError(failureText(failure))
          }
        }
      }
      React.useEffect(() => {
        if (props.active !== false) {
          if (typeof actions.accountPoolRefreshUsage === 'function') void refreshUsage()
          else void refresh()
        }
      }, [props.active, actions])

      const run = async (operation, noticeText) => {
        if (busy) return false
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          const data = await operation()
          if (alive.current) {
            setPool({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
            setNotice(noticeText ?? null)
          }
          return true
        } catch (failure) {
          if (alive.current) setError(failureText(failure))
          return false
        } finally {
          if (alive.current) setBusy(false)
        }
      }
      const field = (key) => (event) => setDraft((previous) => ({ ...previous, [key]: event.target.value }))
      const addAccount = async () => {
        if (busy) return
        const apiKey = draft.apiKey.trim()
        if (apiKey === '') {
          setError(t.multiAccountApiKeyRequired)
          return
        }
        const existing = Array.isArray(pool.data?.accounts) ? pool.data.accounts : []
        const previousIds = new Set(existing.map((entry) => entry.id))
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          let data
          let credentialRef
          if (typeof actions.accountPoolAddKey === 'function') {
            data = await actions.accountPoolAddKey(apiKey)
          } else {
            let index = existing.length + 1
            while (existing.some((entry) => entry.id === `backup-${index}` || entry.credentialRef === `COMMANDCODE_ACCOUNT_${index}_API_KEY`)) index += 1
            const id = `backup-${index}`
            const label = t.multiAccountDefaultLabel(index)
            credentialRef = `COMMANDCODE_ACCOUNT_${index}_API_KEY`
            if (typeof actions.accountPoolSaveCredential !== 'function') throw new Error(t.multiAccountCredentialUnsupported)
            await actions.accountPoolSaveCredential(credentialRef, apiKey)
            data = await actions.accountPoolAdd({
              id, label, credentialRef, enabled: true, modelRules: '*',
            }, true)
          }
          if (alive.current) {
            setPool({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
            setDraft({ apiKey: '' })
            const added = Array.isArray(data?.accounts)
              ? (credentialRef === undefined
                ? data.accounts.find((entry) => !previousIds.has(entry.id))
                : data.accounts.find((entry) => entry.credentialRef === credentialRef))
              : undefined
            const label = added?.label ?? t.multiAccountDefaultLabel(existing.length + 1)
            const planName = typeof added?.usage?.plan?.name === 'string' && added.usage.plan.name !== ''
              ? added.usage.plan.name
              : (typeof added?.accountPlan === 'string' ? added.accountPlan.toUpperCase() : '')
            setNotice(planName !== '' ? t.multiAccountAddedRecognized(label, planName) : t.multiAccountAdded(label))
          }
        } catch (failure) {
          if (alive.current) setError(failureText(failure))
        } finally {
          if (alive.current) setBusy(false)
        }
      }

      const data = pool.data
      const enabled = data?.enabled === true
      const registered = data?.registered === true
      const accounts = Array.isArray(data?.accounts) ? data.accounts : []
      const activePlan = typeof data?.activePlan === 'string' ? data.activePlan : ''
      const planOrder = ['go', 'goat', 'pro', 'max', 'unknown']
      const accountGroupKey = (account) => {
        if (typeof account.accountPlan === 'string' && account.accountPlan !== '') return account.accountPlan
        const tier = account.usage?.plan?.tier
        return typeof tier === 'string' && tier !== '' ? tier.toLowerCase() : 'unknown'
      }
      const groupedAccounts = new Map()
      for (const account of accounts) {
        const key = accountGroupKey(account)
        if (!groupedAccounts.has(key)) groupedAccounts.set(key, [])
        groupedAccounts.get(key).push(account)
      }
      const accountGroups = [...planOrder.filter((key) => groupedAccounts.has(key) && key !== 'unknown'),
        ...(groupedAccounts.has('unknown') ? ['unknown'] : [])]
      const activeGroupAccounts = accounts.filter((account) => account.enabled === true && accountGroupKey(account) === activePlan)
      const reasonLabel = (reason) => ({
        active: t.multiAccountReasonActive,
        disabled: t.multiAccountReasonDisabled,
        'no-accounts': t.multiAccountReasonNoAccounts,
        'source-profile-unavailable': t.multiAccountReasonNoSource,
        'source-catalog-empty': t.multiAccountReasonNoSource,
        'pi-ai-providers-unavailable': t.multiAccountReasonHost,
        'GO_PROVIDER_UNAVAILABLE': t.multiAccountReasonGo,
        'profile-invalid': t.multiAccountReasonInvalid,
        'registration-failed': t.multiAccountReasonRegistration,
        'internal-route-registration-failed': t.multiAccountReasonRegistration,
      })[reason] ?? reason ?? '—'
      const accountStateLabel = (state) => state === 'cooldown' ? t.multiAccountCooldown
        : state === 'unauthorized' ? t.multiAccountUnauthorized : t.multiAccountReady
      const accountPlanLabel = (account) => {
        if (typeof account.accountPlan === 'string' && account.accountPlan !== '') return account.accountPlan.toUpperCase()
        const plan = account.usage?.plan
        if (plan === null || typeof plan !== 'object') return ''
        if (typeof plan.name === 'string' && plan.name !== '') return plan.name
        return typeof plan.tier === 'string' ? plan.tier.toUpperCase() : ''
      }
      const accountIdentityLabel = (account) => {
        const identity = account.usage?.account
        if (identity === null || typeof identity !== 'object') return ''
        return identity.userName || identity.name || identity.id || ''
      }
      const accountUsageIssue = (account) => {
        const errorCode = account.usageError?.code
        if (typeof errorCode === 'string' && errorCode !== '') {
          const mapped = failureText({ code: errorCode })
          return mapped === errorCode ? t.multiAccountUsageUnavailable : mapped
        }
        const blocked = account.usage?.blocked
        if (typeof blocked === 'string' && blocked !== '') {
          const blockedCode = {
            'invalid-key': 'api-key-rejected',
            'service-unavailable': 'key-verify-unavailable',
            network: 'key-verify-network',
            'rate-limited': 'key-verify-rate-limited',
            'quota-exhausted': 'key-verify-quota-exhausted',
          }[blocked]
          const mapped = typeof blockedCode === 'string' ? failureText({ code: blockedCode }) : ''
          return mapped !== '' && mapped !== blockedCode ? mapped : t.multiAccountUsageUnavailable
        }
        return ''
      }
      const accountQuotaTile = (key, label, percent, detail, resetAt) => {
        const known = Number.isFinite(percent)
        const clamped = known ? Math.min(Math.max(percent, 0), 100) : 0
        const resetSeconds = secondsUntil(resetAt)
        return h('div', {
          key, className: 'ccg-accountQuota', 'data-ccg-account-quota': key,
          role: 'group', 'aria-label': label,
        },
        h('div', { className: 'ccg-accountQuotaHead' },
          h('span', { className: 'ccg-accountQuotaLabel' }, label),
          h('strong', { className: 'ccg-accountQuotaValue' }, known ? formatPercent(clamped) : '—')),
        h('div', {
          className: 'ccg-accountQuotaTrack', role: 'progressbar', 'aria-label': label,
          'aria-valuemin': 0, 'aria-valuemax': 100,
          'aria-valuenow': known ? Math.round(clamped) : undefined,
          'aria-valuetext': known ? `${formatPercent(clamped)} · ${detail}` : t.usagePercentUnknown,
        }, h('span', {
          className: `ccg-accountQuotaFill${known && clamped >= 100 ? ' is-over' : ''}`,
          'aria-hidden': 'true', style: { width: known && clamped > 0 ? `max(${clamped}%, 4px)` : '0%' },
        })),
        detail ? h('span', { className: 'ccg-accountQuotaDetail' }, detail) : null,
        resetSeconds === undefined ? null : h('span', { className: 'ccg-accountQuotaReset' }, t.usageResets(formatDuration(resetSeconds))))
      }
      const accountUsagePanel = (account) => {
        if (account.usage === null || typeof account.usage !== 'object') {
          const issue = accountUsageIssue(account)
          return h('div', {
            className: 'ccg-accountUsage ccg-accountUsageEmpty', 'data-ccg-account-usage': account.id,
          }, h('div', { className: 'ccg-accountUsageHead' },
            h('strong', null, t.multiAccountUsage)),
          issue === '' ? null : h('p', { className: 'ccg-hint' }, issue))
        }
        const usage = account.usage
        const credits = usage.credits !== null && typeof usage.credits === 'object' ? usage.credits : undefined
        const monthly = usage.monthly !== null && typeof usage.monthly === 'object' ? usage.monthly : undefined
        const windowDetail = (window) => {
          if (window === null || typeof window !== 'object') return t.usageWindowUnknown
          const used = window.usedKnown === true || (window.usedKnown === undefined && Number.isFinite(window.used))
          const cap = window.capKnown === true || (window.capKnown === undefined && Number.isFinite(window.cap))
          if (used && cap) return t.usageWindowDetail(t.credits(formatCredits(window.used)), t.credits(formatCredits(window.cap)))
          if (used) return t.usageWindowUsedOnly(t.credits(formatCredits(window.used)))
          if (cap) return t.usageWindowCapOnly(t.credits(formatCredits(window.cap)))
          return t.usageWindowUnknown
        }
        const monthlyKnown = monthly?.known === true && Number.isFinite(monthly.usedPercent)
        const monthlyDetail = monthlyKnown && Number.isFinite(monthly.remaining) && Number.isFinite(monthly.used)
          ? t.usageMonthlyDetail(t.credits(formatCredits(monthly.remaining)), t.credits(formatCredits(monthly.used)))
          : t.usageWindowUnknown
        const issue = accountUsageIssue(account)
        return h('div', { className: 'ccg-accountUsage', 'data-ccg-account-usage': account.id },
          h('div', { className: 'ccg-accountUsageHead' },
            h('strong', null, t.multiAccountUsage)),
          h('div', { className: 'ccg-accountQuotaGrid' },
            accountQuotaTile('fiveHour', t.usageFiveHour, percentOf(credits?.fiveHour),
              windowDetail(credits?.fiveHour), credits?.fiveHour?.resetAt),
            accountQuotaTile('weekly', t.usageWeekly, percentOf(credits?.weekly),
              windowDetail(credits?.weekly), credits?.weekly?.resetAt),
            accountQuotaTile('monthly', t.usageCreditsMonthly,
              monthlyKnown ? monthly.usedPercent : undefined, monthlyDetail, monthly?.resetAt)),
          issue !== '' ? h('p', { className: 'ccg-hint ccg-warnText', 'data-ccg-account-usage-error': true }, issue) : null)
      }
      const statusTag = enabled
        ? h(Tag, { tone: registered ? 'success' : 'warning', 'data-ccg-account-pool-status': true },
          registered ? t.multiAccountActive(activeGroupAccounts.length) : t.multiAccountNeedsAttention)
        : h(Tag, { tone: 'neutral', 'data-ccg-account-pool-status': true }, t.multiAccountDisabledStatus)
      const planLabel = (key) => key === 'unknown' ? t.multiAccountPlanUnknown : key.toUpperCase()
      const accountRows = accountGroups.flatMap((groupKey) => {
        const groupAccounts = groupedAccounts.get(groupKey) ?? []
        return [
          h('div', {
            key: `group-${groupKey}`, className: 'ccg-accountGroupHead',
            'data-ccg-account-group': groupKey,
          },
          h('strong', null, planLabel(groupKey)),
          groupKey === activePlan ? h(Tag, { tone: 'info' }, t.multiAccountActiveGroup) : null),
          ...groupAccounts.map((account) => h('div', {
            key: account.id, className: 'ccg-accountRow', 'data-ccg-account-id': account.id,
          },
            h('div', { className: 'ccg-accountHead' },
              h('strong', null, account.label),
              h('code', { className: 'ccg-mono' }, account.id),
              account.current === true ? h(Tag, { tone: 'success', 'data-ccg-account-current': true }, t.multiAccountCurrent) : null,
              h(Tag, { tone: account.enabled === true ? 'success' : 'neutral' }, account.enabled === true ? t.multiAccountAccountOn : t.multiAccountAccountOff),
              h(Tag, { tone: account.status?.state === 'ready' ? 'neutral' : 'warning' }, accountStateLabel(account.status?.state)),
              accountPlanLabel(account) !== ''
                ? h(Tag, { tone: 'info', 'data-ccg-account-plan': account.id }, accountPlanLabel(account))
                : h(Tag, { tone: 'outline', 'data-ccg-account-plan': account.id }, t.multiAccountPlanUnknown)),
            accountIdentityLabel(account) !== ''
              ? h('div', { className: 'ccg-accountIdentity', 'data-ccg-account-identity': account.id },
                `${t.multiAccountIdentity}: ${accountIdentityLabel(account)}`)
              : null,
            accountUsagePanel(account),
            h('div', { className: 'ccg-accountActions' },
              h(Button, {
                variant: 'outline', size: 'sm', disabled: busy || typeof actions.accountPoolSetAccountEnabled !== 'function',
                'data-ccg-account-toggle': account.id,
                onClick: () => { void run(() => actions.accountPoolSetAccountEnabled(account.id, account.enabled !== true)) },
              }, account.enabled === true ? t.multiAccountDisableAccount : t.multiAccountEnableAccount),
              account.status?.state === 'ready' ? null : h(Button, {
                variant: 'ghost', size: 'sm', disabled: busy || typeof actions.accountPoolReset !== 'function',
                'data-ccg-account-reset': account.id,
                onClick: () => { void run(() => actions.accountPoolReset(account.id)) },
              }, t.multiAccountResetAccount),
              h(Button, {
                variant: 'danger', size: 'sm', disabled: busy || typeof actions.accountPoolRemove !== 'function',
                'data-ccg-account-remove': account.id,
                onClick: () => { void run(() => actions.accountPoolRemove(account.id)) },
              }, t.multiAccountRemoveAccount)))),
        ]
      })

      return h(React.Fragment, null,
        h('div', { className: 'ccg-row' },
          statusTag,
          !enabled && accounts.length > 0 ? h(Button, {
            variant: 'primary', size: 'sm', disabled: busy || typeof actions.accountPoolSetEnabled !== 'function',
            'data-ccg-account-pool-enable': true,
            onClick: () => { void run(() => actions.accountPoolSetEnabled(true), t.multiAccountEnabledNotice) },
          }, t.multiAccountEnable) : null,
          enabled ? h(Button, {
            variant: 'outline', size: 'sm', disabled: busy || typeof actions.accountPoolSetEnabled !== 'function',
            'data-ccg-account-pool-disable': true,
            onClick: () => { void run(() => actions.accountPoolSetEnabled(false), t.multiAccountDisabledNotice) },
          }, t.multiAccountDisable) : null,
          h(Button, {
            variant: 'ghost', size: 'sm', disabled: busy, onClick: () => { void refresh() },
          }, t.multiAccountRefresh),
          h(Button, {
            variant: 'ghost', size: 'sm',
            disabled: busy || typeof actions.accountPoolRefreshUsage !== 'function',
            'data-ccg-account-refresh-usage': true,
            onClick: () => { void refreshUsage() },
          }, t.multiAccountRefreshUsage)),
        error === null ? null : h('p', { role: 'alert', className: 'ccg-error ccg-updateMessage', 'data-ccg-account-pool-error': true }, error),
        notice === null ? null : h('p', { role: 'status', className: 'ccg-ok', 'data-ccg-account-pool-notice': true }, notice),
        !accounts.length
          ? h('p', { className: 'ccg-hint', 'data-ccg-account-pool-empty': true }, t.multiAccountEmpty)
          : h('div', { className: 'ccg-accountList' }, ...accountRows),
        h('div', { className: 'ccg-accountForm' },
          h('strong', null, t.multiAccountAddTitle),
          h('div', { className: 'ccg-accountFields' },
            h('label', { className: 'ccg-accountField' }, h('span', { className: 'ccg-fieldLabel' }, t.multiAccountApiKey),
              h('input', { className: 'ccg-fbInput', type: 'password', autoComplete: 'new-password', value: draft.apiKey, disabled: busy, placeholder: t.multiAccountKeyPlaceholder, 'data-ccg-account-input': 'apiKey', onChange: field('apiKey') }))),
          h('div', { className: 'ccg-row' },
            h(Button, {
              variant: 'primary', size: 'sm', disabled: busy || typeof actions.accountPoolAdd !== 'function',
              'data-ccg-account-add': true, onClick: () => { void addAccount() },
            }, busy ? t.working : t.multiAccountAdd))))
    }

    /**
     * Top-right multi-account entry. Replaces the old "refresh usage" button:
     * it shows the active account, groups every account by its own plan, lets
     * the user switch within or across plan groups, and exposes the one-field
     * API-key add flow. Quotas are shown per account, never summed.
     */
    function MultiAccountSelector(props) {
      const t = props.t
      const actions = props.actions
      const detailsRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const alive = React.useRef(true)
      const triedImport = React.useRef(false)
      const [open, setOpen] = React.useState(false)
      const [pool, setPool] = React.useState({ phase: 'idle', data: null, error: null })
      const [keyDraft, setKeyDraft] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      React.useEffect(() => () => { alive.current = false }, [])

      const failureText = (failure) => {
        const code = typeof failure?.code === 'string'
          ? failure.code
          : (failure instanceof Error ? failure.message : String(failure ?? ''))
        const mapped = {
          'api-key-rejected': t.multiAccountKeyRejected,
          'api-key-invalid': t.multiAccountKeyInvalid,
          'api-key-empty': t.multiAccountApiKeyRequired,
          'credentials-unavailable': t.multiAccountCredentialUnsupported,
          'credentials-read-only': t.multiAccountCredentialReadOnly,
          'key-verify-unavailable': t.syncErrKeyVerifyUnavailable,
          'key-verify-network': t.syncErrKeyVerifyNetwork,
          'key-verify-rate-limited': t.syncErrKeyVerifyRateLimited,
          'key-verify-quota-exhausted': t.syncErrKeyVerifyQuotaExhausted,
          'account-key-missing': t.multiAccountCredentialMissing,
          'GO_PROVIDER_UNAVAILABLE': t.multiAccountReasonGo,
        }[code]
        return typeof mapped === 'string' && mapped !== '' ? mapped : code
      }
      const importCurrentIfEmpty = async (data) => {
        if (Array.isArray(data?.accounts) && data.accounts.length > 0) return data
        if (triedImport.current || typeof actions.accountPoolImportCurrent !== 'function') return data
        triedImport.current = true
        try {
          return await actions.accountPoolImportCurrent()
        } catch (failure) {
          const code = typeof failure?.code === 'string' ? failure.code : ''
          if (!['no-api-key', 'account-key-missing', 'api-key-empty'].includes(code)) {
            if (alive.current) setPool({ phase: 'error', data, error: failureText(failure) })
          }
          return data
        }
      }
      const load = async (fresh) => {
        if (busy) return
        setBusy(true)
        setNotice(null)
        try {
          let data = fresh && typeof actions.accountPoolRefreshUsage === 'function'
            ? await actions.accountPoolRefreshUsage()
            : await actions.accountPoolStatus()
          data = await importCurrentIfEmpty(data)
          if (alive.current) setPool({ phase: 'ready', data: data !== null && typeof data === 'object' ? data : null, error: null })
          if (fresh && typeof props.afterChange === 'function') await props.afterChange()
        } catch (failure) {
          if (alive.current) setPool({ phase: 'error', data: null, error: failureText(failure) })
        } finally {
          if (alive.current) setBusy(false)
        }
      }
      React.useEffect(() => {
        if (typeof actions.accountPoolStatus === 'function') void load(false)
      }, [actions])
      React.useEffect(() => {
        if (!open) return undefined
        const close = (restoreFocus = false) => {
          if (detailsRef.current) detailsRef.current.open = false
          setOpen(false)
          if (restoreFocus && triggerRef.current) triggerRef.current.focus?.()
        }
        const onPointerDown = (event) => {
          if (!detailsRef.current?.contains(event.target)) close()
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            close(true)
          }
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open])

      const data = pool.data
      const accounts = Array.isArray(data?.accounts) ? data.accounts : []
      const current = accounts.find((account) => account.current === true)
        ?? accounts.find((account) => account.id === data?.currentAccountId)
      const planOf = (account) => {
        if (typeof account.accountPlan === 'string' && account.accountPlan !== '') return account.accountPlan
        const tier = account.usage?.plan?.tier
        return typeof tier === 'string' && tier !== '' ? tier.toLowerCase() : 'unknown'
      }
      const planLabel = (key) => key === 'unknown' ? t.multiAccountPlanUnknown : key.toUpperCase()
      const groupOrder = ['go', 'goat', 'pro', 'max', 'unknown']
      const grouped = new Map()
      for (const account of accounts) {
        const key = planOf(account)
        if (!grouped.has(key)) grouped.set(key, [])
        grouped.get(key).push(account)
      }
      const groups = groupOrder.filter((key) => grouped.has(key))
      const triggerLabel = current === undefined
        ? t.multiAccountBadge
        : (accounts.length > 1
          ? `${t.multiAccountBadge} · ${current.label}`
          : `${current.label} · ${planLabel(planOf(current))}`)
      const quotaSummary = (account) => {
        const usage = account.usage
        if (usage === null || typeof usage !== 'object') return t.multiAccountUsageHint
        const credits = usage.credits !== null && typeof usage.credits === 'object' ? usage.credits : undefined
        const monthly = usage.monthly !== null && typeof usage.monthly === 'object' ? usage.monthly : undefined
        const percent = (value) => Number.isFinite(value) ? formatPercent(value) : '—'
        return `${t.dockFiveHourShort} ${percent(percentOf(credits?.fiveHour))} · ${t.dockWeeklyShort} ${percent(percentOf(credits?.weekly))} · ${t.dockMonthlyShort} ${percent(monthly?.usedPercent)}`
      }
      const noticeForResult = (result) => {
        if (result?.modelSwitch?.changed === true && typeof result.modelSwitch.to === 'string') {
          return t.multiAccountSwitchedModel(result.modelSwitch.to)
        }
        return null
      }
      const selectAccount = async (id) => {
        if (busy || typeof actions.accountPoolSelect !== 'function') return
        const account = accounts.find((entry) => entry.id === id)
        setBusy(true)
        setPool((previous) => ({ ...previous, error: null }))
        setNotice(null)
        try {
          const result = await actions.accountPoolSelect(id)
          if (!alive.current) return
          setPool({ phase: 'ready', data: result !== null && typeof result === 'object' ? result : data, error: null })
          const switched = t.multiAccountSwitched(account?.label ?? id, planLabel(account === undefined ? 'unknown' : planOf(account)))
          const modelNotice = noticeForResult(result)
          setNotice(modelNotice === null ? switched : `${switched} · ${modelNotice}`)
          if (detailsRef.current) detailsRef.current.open = false
          setOpen(false)
          if (typeof props.afterChange === 'function') await props.afterChange()
        } catch (failure) {
          if (alive.current) setPool((previous) => ({ ...previous, error: failureText(failure) }))
        } finally {
          if (alive.current) setBusy(false)
        }
      }
      const addKey = async () => {
        const apiKey = keyDraft.trim()
        if (busy) return
        if (apiKey === '') {
          setPool((previous) => ({ ...previous, error: t.multiAccountApiKeyRequired }))
          return
        }
        if (typeof actions.accountPoolAddKey !== 'function') {
          setPool((previous) => ({ ...previous, error: t.multiAccountCredentialUnsupported }))
          return
        }
        const beforeIds = new Set(accounts.map((account) => account.id))
        setBusy(true)
        setNotice(null)
        try {
          const result = await actions.accountPoolAddKey(apiKey)
          if (!alive.current) return
          setPool({ phase: 'ready', data: result !== null && typeof result === 'object' ? result : data, error: null })
          setKeyDraft('')
          const added = Array.isArray(result?.accounts)
            ? result.accounts.find((account) => !beforeIds.has(account.id))
            : undefined
          const label = added?.label ?? t.multiAccountAddTitle
          const plan = added === undefined ? 'unknown' : planOf(added)
          const addedNotice = t.multiAccountAddedRecognized(label, planLabel(plan))
          const modelNotice = noticeForResult(result)
          setNotice(modelNotice === null ? addedNotice : `${addedNotice} · ${modelNotice}`)
          if (typeof props.afterChange === 'function') await props.afterChange()
        } catch (failure) {
          if (alive.current) setPool((previous) => ({ ...previous, error: failureText(failure) }))
        } finally {
          if (alive.current) setBusy(false)
        }
      }
      const manage = () => {
        if (detailsRef.current) detailsRef.current.open = false
        setOpen(false)
        if (typeof props.onManage === 'function') props.onManage()
      }
      const renderAccount = (account) => h('button', {
        key: account.id, type: 'button', role: 'menuitemradio', 'aria-checked': account.current === true,
        className: `ccg-accountSwitchItem${account.current === true ? ' is-current' : ''}${account.enabled === true ? '' : ' is-off'}`,
        'data-ccg-account-select': account.id, disabled: busy || typeof actions.accountPoolSelect !== 'function',
        onClick: () => { void selectAccount(account.id) },
      },
        h('span', { className: 'ccg-accountSwitchItemMain' },
          h('span', { className: 'ccg-accountSwitchItemName' }, account.label),
          account.current === true ? h(Tag, { tone: 'success' }, t.multiAccountCurrent) : null,
          account.enabled === true ? null : h(Tag, { tone: 'neutral' }, t.multiAccountAccountOff),
          account.status?.state === 'cooldown'
            ? h(Tag, { tone: 'warning' }, t.multiAccountCooldown)
            : account.status?.state === 'unauthorized' ? h(Tag, { tone: 'warning' }, t.multiAccountUnauthorized) : null),
        h('span', { className: 'ccg-accountSwitchItemMeta' }, quotaSummary(account)))
      return h(React.Fragment, null,
        notice === null ? null : h('span', {
          className: 'ccg-accountSwitchNotice', role: 'status', 'data-ccg-account-switch-notice': true,
        }, notice),
        h('details', {
          ref: detailsRef, className: 'ccg-accountSwitch', 'data-ccg-account-selector': true,
          onToggle: (event) => { setOpen(event.currentTarget.open === true) },
        },
          h('summary', {
            ref: triggerRef,
            className: 'ccg-accountSwitchTrigger', 'data-ccg-account-entry': true,
            title: t.multiAccountTitle, 'aria-label': `${t.multiAccountTitle}: ${triggerLabel}`,
          }, h('span', { className: 'ccg-accountSwitchLabel' }, triggerLabel), h('span', { 'aria-hidden': 'true' }, '▾')),
          h('div', { className: 'ccg-accountSwitchMenu', role: 'group' },
            groups.length === 0
              ? h('p', { className: 'ccg-hint', 'data-ccg-account-selector-empty': true }, t.multiAccountEmpty)
              : groups.map((groupKey) => h('div', { key: groupKey, className: 'ccg-accountSwitchGroup' },
                h('div', { className: 'ccg-accountSwitchGroupHead', 'data-ccg-account-group': groupKey }, planLabel(groupKey),
                  groupKey === data?.activePlan ? h(Tag, { tone: 'info' }, t.multiAccountActiveGroup) : null),
                ...(grouped.get(groupKey) ?? []).map(renderAccount))),
            pool.error === null || pool.error === undefined
              ? null
              : h('p', { role: 'alert', className: 'ccg-error ccg-accountSwitchError', 'data-ccg-account-selector-error': true }, pool.error),
            h('div', { className: 'ccg-accountSwitchAdd' },
              h('input', {
                className: 'ccg-fbInput ccg-accountSwitchKey', type: 'password', autoComplete: 'new-password',
                value: keyDraft, disabled: busy,
                placeholder: t.multiAccountKeyPlaceholder, 'aria-label': t.multiAccountApiKey,
                'data-ccg-account-selector-input': true,
                onChange: (event) => { setKeyDraft(event.target.value) },
                onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void addKey() } },
              }),
              h(Button, {
                variant: 'primary', size: 'sm', disabled: busy || typeof actions.accountPoolAddKey !== 'function',
                'data-ccg-account-selector-add': true, onClick: () => { void addKey() },
              }, busy ? t.working : t.multiAccountAdd)),
            h('div', { className: 'ccg-accountSwitchFooter' },
              h(Button, {
                variant: 'ghost', size: 'sm', disabled: busy || typeof actions.accountPoolRefreshUsage !== 'function',
                'data-ccg-account-selector-refresh': true, onClick: () => { void load(true) },
              }, t.multiAccountRefreshUsage),
              h(Button, {
                variant: 'ghost', size: 'sm', 'data-ccg-account-selector-manage': true, onClick: manage,
              }, t.multiAccountManage)))))
    }
