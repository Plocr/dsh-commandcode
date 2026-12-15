    // ── controller ──────────────────────────────────────────────────────────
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
      const dirtyKeys = new Set()
      ctx.effect(() => () => {
        lifetime.abort()
        clearTimeout(savedTimer)
      }, 'dsh-commandcode-goat: card requests')
      const requestBridge = (path, body) => callBridge(path, body, lifetime.signal)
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
          pruneOtherPlans: true,
          autoSyncIntervalMs: 6 * 60 * 60 * 1000,
          includeReasoningEfforts: false,
          enableUsageTool: true,
        },
        overrides: {},
        dirty: false,
        phase: 'idle',
        error: null,
        status: null,
        statusError: null,
        sync: { phase: 'idle', result: undefined, error: null },
        prune: { phase: 'idle', result: undefined, error: null },
        usage: { phase: 'idle', report: undefined, error: null },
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
          // Same convention as `autoSync`: the host's schema default is on, and
          // the card must read an absent field the way the host does.
          pruneOtherPlans: value.pruneOtherPlans !== false,
          autoSyncIntervalMs: value.autoSyncIntervalMs ?? 6 * 60 * 60 * 1000,
          includeReasoningEfforts: value.includeReasoningEfforts === true,
          enableUsageTool: value.enableUsageTool !== false,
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
      }

      const refreshStatus = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (statusPending) return statusPending
        statusPending = (async () => {
          try {
            const status = await requestBridge('/describe', {})
            if (lifetime.signal.aborted) return
            store.update({ status, statusError: null })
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
        } catch (error) {
          store.update({ error: error instanceof Error ? error.message : String(error) })
        }
      }

      const runSync = async (dryRun) => {
        store.update({ sync: { phase: 'running', result: undefined, error: null } })
        try {
          const result = await requestBridge('/sync', { dryRun: dryRun === true })
          if (lifetime.signal.aborted) return
          store.update({ sync: { phase: 'idle', result, error: null } })
          // `refreshUsage` also re-reads the status, so one call after an action
          // leaves every panel describing the same moment.
          await refreshUsageAfter()
          if (typeof refreshManagement === 'function') await refreshManagement()
        } catch (error) {
          if (lifetime.signal.aborted) return
          store.update({
            sync: { phase: 'idle', result: undefined, error: error instanceof Error ? error.message : String(error) },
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

      const refreshUsage = () => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (usagePending) return usagePending
        usagePending = (async () => {
          const previous = store.getSnapshot().usage.report
          store.update({ usage: { phase: 'loading', report: previous, error: null } })
          try {
            const report = await requestBridge('/usage', {})
            if (lifetime.signal.aborted) return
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
      }, 'dsh-commandcode-goat: usage cadence')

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

      return {
        attachManagement: (managementActions) => {
          refreshManagement = typeof managementActions?.refresh === 'function' ? managementActions.refresh : undefined
        },
        store,
        actions: { edit, save, reset, reload, discard: () => sync(true), sync: syncSelection, prune, refreshUsage, refreshStatus, refreshStatusAfter },
      }
    }

    function createManagementController(ctx, main, dictionary) {
      const lifetime = new AbortController()
      const store = createStore({
        data: null, view: 'overview', busy: false, error: null, preview: null, diagnosis: null,
        diagnosisId: null, cancelling: false, transferText: '', importPreview: null, importMode: 'merge',
        refreshing: false, refreshError: null, lastUpdated: null,
      })
      let active, refreshPending, dataRevision = 0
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
      const perform = (work) => {
        if (lifetime.signal.aborted) return Promise.resolve()
        if (active) return active
        dataRevision++
        update({ busy: true, error: null })
        active = Promise.resolve().then(work).catch((error) => update({ error: errorMessage(error) }))
          .finally(() => { active = undefined; update({ busy: false }) })
        return active
      }
      const mutation = (action, body) => perform(async () => {
        const data = await request(action, body)
        // Any accepted configuration change invalidates a staged import
        // signature as well as a sync preview.
        updateData({ data, preview: null, importPreview: null, lastUpdated: Date.now(), refreshError: null })
        await main.actions.refreshStatus()
      })
      const beforePreview = async () => {
        if (!main.store.getSnapshot().dirty) return true
        const refused = await main.actions.save()
        return !refused && !main.store.getSnapshot().dirty
      }
      const parseTransfer = () => {
        try { return JSON.parse(store.getSnapshot().transferText) }
        catch (error) { throw new Error(dictionary().errInvalidJson(errorMessage(error))) }
      }
      const actions = {
        navigate: (view) => { if (['overview', 'models', 'account', 'settings'].includes(view)) update({ view }) },
        refresh,
        importMode: (mode) => update({ importMode: mode === 'replace' ? 'replace' : 'merge', importPreview: null }),
        discover: () => perform(async () => {
          const result = await request('models')
          const next = result !== null && typeof result === 'object' ? result : {}
          const { preview: offered = null, ...data } = next
          // The host's dry-run already produced a preview; showing it avoids
          // discarding that work and asking for a second identical dry-run.
          updateData({ data, preview: offered ?? null, lastUpdated: Date.now(), refreshError: null })
        }),
        preference: (id, preference, removeFields) => mutation('preference', { id, preference, removeFields }),
        options: (options) => mutation('options', { options }),
        preview: () => perform(async () => {
          if (!await beforePreview() || lifetime.signal.aborted) return
          const result = await callBridge('/sync', { dryRun: true }, lifetime.signal)
          if (lifetime.signal.aborted) return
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
          update({ preview: null })
          main.store.update({ sync: { phase: 'idle', result, error: null } })
          await Promise.all([refresh(), main.actions.refreshStatus()])
        }),
        dismissPreview: () => update({ preview: null }),
        diagnose: (model, mode) => perform(async () => {
          if (!model) throw new Error(dictionary().errSelectPublishedModel)
          const id = `diagnosis_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
          update({ diagnosisId: id, diagnosis: null, cancelling: false })
          try { update({ diagnosis: await request('diagnose', { id, route: model.route, model: model.id, mode }) }) }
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
        notificationsRead: () => mutation('notifications-read'),
        notificationsClear: () => mutation('notifications-clear'),
        export: () => perform(async () => {
          const result = await request('export')
          update({ transferText: JSON.stringify(result.document, null, 2), importPreview: null })
        }),
        transferText: (text) => update({ transferText: text, importPreview: null }),
        importPreview: (mode) => perform(async () => {
          const document = parseTransfer()
          const result = await request('import-preview', { document, mode })
          update({ importPreview: { ...result, mode } })
        }),
        importApply: () => perform(async () => {
          const preview = store.getSnapshot().importPreview
          if (!preview) throw new Error(dictionary().errPreviewImport)
          const document = parseTransfer()
          await request('import-apply', { document, mode: preview.mode, baseSignature: preview.baseSignature })
          update({ importPreview: null, preview: null })
          await Promise.all([refresh(), main.actions.reload()])
        }),
        error: (error) => update({ error: error?.message ?? String(error) }),
      }
      const visible = () => typeof document === 'undefined'
        || (document.hidden !== true && isElementVisible('[data-ccg-management],[data-ccg-summary]'))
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
      }, 'dsh-commandcode-goat: management requests')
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
    function NumberField({ label, ariaLabel, value, onCommit, disabled, min, max, integer = false, allowEmpty = false, step = 1, t }) {
      const inputId = domUid(React.useId())
      const [draft, setDraft] = React.useState(value === undefined || value === null ? '' : String(value))
      const [error, setError] = React.useState(null)
      React.useEffect(() => {
        setDraft(value === undefined || value === null ? '' : String(value))
        setError(null)
      }, [value])
      const errorId = `${inputId}-error`
      const commit = () => {
        const raw = draft.trim()
        if (raw === '') {
          if (allowEmpty) {
            setError(null)
            if (value !== undefined && value !== null) onCommit(undefined)
            return
          }
          setError(t.numberRequired)
          return
        }
        const parsed = Number(raw)
        if (!Number.isFinite(parsed)) { setError(t.numberFinite); return }
        if (integer && !Number.isInteger(parsed)) { setError(t.numberInteger); return }
        if (min !== undefined && parsed < min) { setError(t.numberMin(min)); return }
        if (max !== undefined && parsed > max) { setError(t.numberMax(max)); return }
        setError(null)
        if (value === undefined || value === null || parsed !== Number(value)) onCommit(parsed)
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
      return h('div', { className: 'ccg-numberField' },
        h('label', { className: 'ccg-numberLabel', htmlFor: inputId },
          h('span', null, label),
          h('input', {
            id: inputId,
            className: 'ccg-fbInput ccg-numberInput',
            type: 'number',
            value: draft,
            min,
            max,
            step,
            disabled,
            'aria-label': ariaLabel,
            'aria-invalid': error === null ? undefined : 'true',
            'aria-describedby': error === null ? undefined : errorId,
            onChange: (event) => {
              setDraft(event.target.value)
              if (error !== null) setError(null)
            },
            onBlur: commit,
            onKeyDown,
          })),
        error === null ? null : h('p', { id: errorId, className: 'ccg-fieldError', role: 'alert' }, error))
    }

    function ManagementPanel(props) {
      const controller = props.management
      const state = React.useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot)
      const t = props.t
      const english = t.lang === 'en'
      const actions = controller.actions
      const data = state.data ?? {}
      const busy = state.busy === true
      const uid = domUid(React.useId())
      const words = (zh, en) => english ? en : zh
      const [query, setQuery] = React.useState('')
      const [filter, setFilter] = React.useState('all')
      const [diagnosticModel, setDiagnosticModel] = React.useState('')
      const [diagnosticMode, setDiagnosticMode] = React.useState('connection')
      const [confirmClear, setConfirmClear] = React.useState(false)
      const view = props.pageView ?? 'overview'
      // Mounting or switching to a management view refreshes its mirror. The
      // controller's interval is only a fallback while a surface is visible.
      React.useEffect(() => {
        if (typeof actions.refresh === 'function') void actions.refresh()
      }, [view, actions])
      const models = Array.isArray(data.models) ? data.models : []
      const publishedModels = models.filter((model) => model.published === true)
      const selectedOf = (model) => typeof model.selected === 'boolean' ? model.selected : model.published === true
      const publishedCount = publishedModels.length
      const selectedCount = models.filter(selectedOf).length
      const needle = String(query ?? '').toLowerCase()
      const shown = models.filter((model) => `${model.name ?? ''} ${model.id}`.toLowerCase().includes(needle)
        && (filter === 'favorites' ? model.preference?.favorite : filter === 'hidden' ? model.preference?.hidden : true))
      const selectedDiagnostic = publishedModels.find((model) => `${model.route}/${model.id}` === diagnosticModel)
      React.useEffect(() => {
        if (diagnosticModel !== '' && !publishedModels.some((model) => `${model.route}/${model.id}` === diagnosticModel)) {
          setDiagnosticModel('')
        }
      }, [diagnosticModel, data.models])
      const button = (label, onClick, primary = false, disabled = busy, extra = {}) =>
        h(Button, { variant: primary ? 'primary' : 'outline', size: 'sm', disabled, onClick, ...extra }, label)
      const hint = (text, className = 'ccg-hint') => h('p', { className }, text)
      const check = (label, checked, onChange, describedBy) => h('label', { className: 'ccg-check' },
        h('input', {
          className: 'ccg-checkbox',
          type: 'checkbox',
          checked: checked === true,
          disabled: busy,
          'aria-describedby': describedBy,
          onChange: (event) => onChange(event.target.checked),
        }),
        h('span', null, label))
      const number = (label, value, onCommit, options = {}, ariaLabel) =>
        h(NumberField, { t, label, ariaLabel, value, onCommit, disabled: busy, ...options })
      const section = (id, title, ...children) => {
        const targetView = ({ models: 'models', diagnostic: 'models', alerts: 'account', transfer: 'settings', context: 'settings' })[id]
        const folded = ['diagnostic', 'transfer', 'context'].includes(id)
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
            h('div', { key: 'heading', className: 'ccg-cardHead' }, h('h4', { id: headingId, className: 'ccg-cardTitle' }, title)),
            h('div', { key: 'body', className: 'ccg-cardBody' }, ...children),
          ])
      }
      const preferences = (model) => model.preference ?? data.preferences?.[model.id] ?? {}
      const statusOf = (model) => {
        const published = model.published === true
        const selected = selectedOf(model)
        if (published && selected) return { tone: 'success', key: 'statusPublished' }
        if (!published && selected) return { tone: 'info', key: 'statusPendingPublish' }
        if (published && !selected) return { tone: 'warning', key: 'statusPendingRemoval' }
        return { tone: 'outline', key: 'statusNotSelected' }
      }
      const preview = state.preview
      const events = Array.isArray(data.notifications) ? data.notifications : []
      const alerts = data.alertThresholds ?? { enabled: false, fiveHourPercent: 80, weeklyPercent: 80, balanceBelow: 5 }
      const context = data.contextOptions ?? { recoverUpstreamOverflow: true, contextGuardRatio: 0.7, maxContextWindow: 0 }
      const importMode = state.importMode === 'replace' ? 'replace' : 'merge'
      const importPreview = state.importPreview
      const previewLabels = { added: words('新增', 'Added'), removed: words('移除', 'Removed'), updated: words('更新', 'Updated') }
      const quotaLabels = { fiveHour: words('5 小时用量', '5-hour usage'), weekly: words('每周用量', 'Weekly usage'), balance: words('余额', 'Balance') }
      const changeLabels = { added: words('新增', 'Added'), removed: words('下架', 'Removed'), updated: words('变化', 'Changed') }
      const meta = state.lastUpdated === null && state.refreshing !== true ? null : h('div', { className: 'ccg-row ccg-mgmtMeta' },
        state.lastUpdated === null ? null : h('span', { className: 'ccg-muted' }, t.mgmtLastUpdated(formatClockTime(state.lastUpdated, english))),
        state.refreshing === true ? h('span', { className: 'ccg-muted', role: 'status' }, t.refreshing) : null)
      return h('div', {
        className: 'ccg-root',
        'data-ccg-management': true,
        'data-commandcode-management': true,
        'aria-busy': busy || state.refreshing === true ? 'true' : undefined,
      },
      meta,
      state.refreshError ? h('p', { role: 'status', className: 'ccg-error' }, t.mgmtRefreshFailed(state.refreshError)) : null,
      state.error ? h('p', { role: 'alert', className: 'ccg-error' }, state.error) : null,
      data.persistence?.error ? hint(words('本地状态未能持久保存：', 'Local state could not be saved: ') + data.persistence.error) : null,
      preview ? section('preview', words('同步预览', 'Synchronization preview'),
        h('p', { className: 'ccg-hint' }, words('新增 / 移除 / 更新：', 'Add / remove / update: '),
          `${preview.diff?.summary?.added ?? 0} / ${preview.diff?.summary?.removed ?? 0} / ${preview.diff?.summary?.updated ?? 0}`),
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
        hint(words('应用前会再次校验；若目录或设置已变化，需要重新预览。', 'The preview is checked again before applying. Refresh it if models or settings changed.')),
        h('div', { className: 'ccg-row' },
          button(busy ? t.working : words('确认应用', 'Apply changes'), actions.applyPreview, true),
          button(words('取消', 'Cancel'), actions.dismissPreview))) : null,
      section('models', words('模型管理', 'Model management'),
        h('div', { className: 'ccg-row' },
          button(busy ? t.working : words('刷新模型目录', 'Refresh models'), actions.discover),
          button(busy ? t.working : words('预览同步', 'Preview synchronization'), actions.preview, true),
          check(words('仅同步收藏', 'Sync favorites only'), data.onlyFavorites, (value) => actions.options({ onlyFavorites: value }))),
        h('div', { className: 'ccg-row' },
          h(Input, {
            value: String(query ?? ''),
            placeholder: words('搜索模型名称或 ID', 'Search models'),
            'aria-label': words('搜索模型', 'Search models'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('select', { className: 'ccg-select', value: filter, disabled: busy, 'aria-label': words('模型筛选', 'Model filter'), onChange: (event) => setFilter(event.target.value) },
            h('option', { value: 'all' }, words('全部', 'All')),
            h('option', { value: 'favorites' }, words('收藏', 'Favorites')),
            h('option', { value: 'hidden' }, words('已隐藏', 'Hidden')))),
        hint(words('收藏、隐藏和预设在下一次同步时生效；手动同步先预览再确认。协议推理预设不代表网关已通过真实验证。',
          'Favorites, hidden models and presets take effect on the next synchronization. Protocol presets do not imply a verified gateway request.')),
        hint(t.favoriteHiddenNote),
        !models.length ? hint(words('刷新模型目录，或等待首次自动同步。', 'Refresh the model catalog or wait for the initial automatic sync.')) : null,
        models.length ? h('p', { className: 'ccg-hint', role: 'status' }, `${t.modelsCountSummary(publishedCount, selectedCount, models.length)} · ${words(`显示 ${shown.length} / ${models.length}`, `Showing ${shown.length} / ${models.length}`)}`) : null,
        data.onlyFavorites === true && models.length > 0 && selectedCount === 0
          ? h('p', { className: 'ccg-warnText', role: 'status' }, t.nothingWillPublish)
          : null,
        models.length && !shown.length ? hint(words('没有匹配的模型，请调整搜索或筛选条件。', 'No matching models. Adjust your search or filter.')) : null,
        h('div', { className: 'ccg-modelList', role: 'region', tabIndex: 0, 'aria-label': words('模型列表', 'Model list') }, h('table', null,
          h('thead', null, h('tr', null, ...[words('模型', 'Model'), words('状态', 'Status'), words('收藏', 'Favorite'), words('隐藏', 'Hidden'), words('推理预设', 'Reasoning preset'), words('覆盖配置', 'Overrides')].map((label) => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, shown.map((model) => {
            const pref = preferences(model)
            const modelName = model.name ?? model.id
            const status = statusOf(model)
            // Catalog/API can declare a non-reasoning model with
            // `reasoningEfforts:false`; the host refuses positive presets for
            // it, so do not offer controls that would silently do nothing.
            const nonReasoning = model.reasoningEfforts === false || model.reasoning === false
            const overrides = []
            if (pref.contextWindow !== undefined) overrides.push(t.overrideWindow)
            if (pref.maxTokens !== undefined) overrides.push(t.overrideOutput)
            if (pref.reasoningPreset === 'custom' && pref.reasoningEfforts !== undefined) overrides.push(t.overrideReasoning)
            return h('tr', { key: `${model.route}/${model.id}` },
              h('td', null,
                h('strong', null, modelName),
                h('div', { className: 'ccg-hint' }, `${model.id} · ${model.route}`)),
              h('td', null, h(Tag, { tone: status.tone }, t[status.key])),
              h('td', null, h('input', {
                className: 'ccg-checkbox', type: 'checkbox', checked: pref.favorite === true, disabled: busy,
                'aria-label': `${words('收藏', 'Favorite')} ${modelName} (${model.id})`,
                onChange: (event) => actions.preference(model.id, { favorite: event.target.checked }),
              })),
              h('td', null, h('input', {
                className: 'ccg-checkbox', type: 'checkbox', checked: pref.hidden === true, disabled: busy,
                'aria-label': `${words('隐藏', 'Hide')} ${modelName} (${model.id})`,
                onChange: (event) => actions.preference(model.id, { hidden: event.target.checked }),
              })),
              h('td', null, h('select', {
                value: pref.reasoningPreset ?? 'auto', disabled: busy || nonReasoning, className: 'ccg-select',
                title: nonReasoning ? t.reasoningUnsupported : undefined,
                'aria-label': `${modelName} (${model.id}) ${words('推理预设', 'reasoning preset')}`,
                onChange: (event) => actions.preference(model.id, {
                  reasoningPreset: event.target.value,
                  ...event.target.value === 'custom' ? { reasoningEfforts: pref.reasoningEfforts ?? { off: null, high: 'high' } } : {},
                }),
              }, ...[
                ['auto', t.reasoningDefault], ['off', t.reasoningOff], ['balanced', t.reasoningBalanced],
                ['deep', t.reasoningDeep], ['custom', t.reasoningCustom],
              ].map(([value, label]) => h('option', { key: value, value, disabled: nonReasoning && !['auto', 'off'].includes(value) }, label)))),
              h('td', null, h('div', { className: 'ccg-overrideCell' },
                overrides.length > 0 ? h(Tag, { tone: 'neutral' }, overrides.join(' · ')) : h('span', { className: 'ccg-muted' }, t.defaultOverrides),
                h('details', { className: 'ccg-rowDetails' },
                  h('summary', { 'aria-label': `${words('编辑', 'Edit')} ${modelName} (${model.id})` }, words('编辑', 'Edit')),
                  number(words('窗口', 'Context'), pref.contextWindow,
                    (value) => actions.preference(model.id, value === undefined ? {} : { contextWindow: value }, value === undefined ? ['contextWindow'] : []),
                    { min: 1, integer: true, allowEmpty: true }, `${modelName} (${model.id}) ${words('窗口', 'Context')}`),
                  number(words('输出上限', 'Output cap'), pref.maxTokens,
                    (value) => actions.preference(model.id, value === undefined ? {} : { maxTokens: value }, value === undefined ? ['maxTokens'] : []),
                    { min: 1, integer: true, allowEmpty: true }, `${modelName} (${model.id}) ${words('输出上限', 'Output cap')}`),
                  pref.reasoningPreset === 'custom' && !nonReasoning
                    ? h('textarea', {
                      className: 'ccg-textarea',
                      key: JSON.stringify(pref.reasoningEfforts ?? { off: null, high: 'high' }),
                      defaultValue: JSON.stringify(pref.reasoningEfforts ?? { off: null, high: 'high' }, null, 2),
                      rows: 4,
                      'aria-label': t.reasoningMappingLabel(`${modelName} (${model.id})`),
                      disabled: busy,
                      onBlur: (event) => {
                        try {
                          const mapping = JSON.parse(event.target.value)
                          void actions.preference(model.id, { reasoningPreset: 'custom', reasoningEfforts: mapping })
                        } catch (error) {
                          actions.error(new Error(t.errReasoningMapping(error instanceof Error ? error.message : String(error))))
                        }
                      },
                    })
                    : null))))
          }))))),
      section('diagnostic', words('调用诊断', 'Model diagnostics'),
        hint(words('每次诊断发送 1 次真实模型请求，可能消耗额度。工具测试只检查返回的调用，不执行工具。', 'Each diagnostic sends one real model request and may consume quota. Tool calls are inspected, never executed.')),
        publishedCount === 0 ? hint(t.noPublishedModels) : null,
        h('div', { className: 'ccg-row' },
          h('select', {
            className: 'ccg-select', value: diagnosticModel, disabled: busy || publishedCount === 0,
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
          button(busy ? t.working : words('开始诊断', 'Run diagnostic'), () => actions.diagnose(selectedDiagnostic, diagnosticMode), true, busy || !selectedDiagnostic),
          state.diagnosisId ? button(state.cancelling === true ? t.cancelling : words('取消诊断', 'Cancel diagnostic'), actions.cancelDiagnosis, false, state.cancelling === true) : null),
        state.diagnosis ? (() => {
          const diagnosis = state.diagnosis
          const name = diagnosis.model
            ? publishedModels.find((model) => model.id === diagnosis.model)?.name ?? diagnosis.model
            : undefined
          const meta = [
            diagnosticModeLabel(t, diagnosis.mode ?? diagnosticMode),
            name,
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
        })() : null),
      section('alerts', words('通知', 'Notifications'),
        h('details', { className: 'ccg-fold' }, h('summary', null, words('提醒设置', 'Alert settings')),
          h('div', { className: 'ccg-cardBody' },
            check(words('开启额度提醒（后台每分钟检查）', 'Quota alerts (checked every minute)'), alerts.enabled, (value) => actions.options({ alertThresholds: { ...alerts, enabled: value } })),
            number(words('5 小时用量提醒 %', '5-hour usage alert %'), alerts.fiveHourPercent, (value) => actions.options({ alertThresholds: { ...alerts, fiveHourPercent: value } }), { min: 1, max: 100, integer: true }),
            number(words('每周用量提醒 %', 'Weekly usage alert %'), alerts.weeklyPercent, (value) => actions.options({ alertThresholds: { ...alerts, weeklyPercent: value } }), { min: 1, max: 100, integer: true }),
            number(words('余额低于（额度点）', 'Balance below (credits)'), alerts.balanceBelow, (value) => actions.options({ alertThresholds: { ...alerts, balanceBelow: value } }), { min: 0, step: 0.01 }),
            check(words('记录模型新增、下架和能力变化', 'Notify on model additions, removals and capability changes'), data.modelChangeNotifications !== false, (value) => actions.options({ modelChangeNotifications: value })))),
        h('div', { className: 'ccg-row' },
          button(state.refreshing === true ? t.refreshing : words('刷新通知', 'Refresh notifications'), actions.refresh, false, busy || state.refreshing === true, { 'aria-busy': state.refreshing === true ? 'true' : undefined }),
          button(words('全部已读', 'Mark all read'), actions.notificationsRead),
          confirmClear
            ? h('span', { className: 'ccg-row' },
              button(words('确认清空', 'Confirm clear'), async () => { await actions.notificationsClear(); setConfirmClear(false) }),
              button(words('取消', 'Cancel'), () => setConfirmClear(false), false, false))
            : button(words('清空通知', 'Clear notifications'), () => setConfirmClear(true))),
        h('ul', { className: 'ccg-notificationList' }, ...events.map((event, index) => h('li', { key: event.id ?? `${event.at ?? ''}-${index}` },
          event.read === true ? null : h('span', { 'aria-hidden': 'true' }, '● '),
          event.read === true ? null : srOnly(`${t.notificationUnread} `),
          new Date(event.at).toLocaleString(english ? 'en-US' : 'zh-CN'), ' — ',
          event.type === 'quota'
            // Balance is credits (monthly + purchased + free), never USD.
            ? `${quotaLabels[event.key] ?? event.key}: ${Number(event.value).toFixed(2)}${event.key === 'balance' ? words(' 额度点', ' credits') : '%'} (${event.threshold})`
            : `${changeLabels[event.change] ?? event.change ?? ''} ${event.name ?? event.model ?? ''}`))),
        !events.length ? hint(words('暂无通知。相同阈值状态不会重复提醒。', 'No notifications. Unchanged threshold states are not repeated.')) : null),
      section('transfer', words('配置导出与恢复', 'Export and restore preferences'),
        hint(words('默认不包含密钥、凭据引用、接口地址和请求头。导入先预览，再确认应用。', 'Keys, credential references, endpoint URLs and headers are excluded. Preview imports before applying.')),
        h('div', { className: 'ccg-row' },
          button(busy ? t.working : words('生成导出文件', 'Export preferences'), actions.export),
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
                try { actions.transferText(await file.text()) } catch (error) { actions.error(error) }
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
          button(busy ? t.working : words('预览导入', 'Preview import'), () => actions.importPreview(importMode), false, busy || !state.transferText)),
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
            button(busy ? t.working : words('确认导入', 'Apply import'), actions.importApply, true))) : null),
      section('context', words('上下文保护', 'Context protection'),
        check(words('启用网关超限恢复', 'Enable gateway overflow recovery'), context.recoverUpstreamOverflow, (value) => actions.options({ recoverUpstreamOverflow: value })),
        number(words('提前剪枝比例（0 关闭）', 'Pre-request prune ratio (0 disables)'), context.contextGuardRatio, (value) => actions.options({ contextGuardRatio: value }), { min: 0, max: 1, step: 0.05 }),
        number(words('模型窗口上限（0 保留上游值）', 'Context window cap (0 keeps upstream)'), context.maxContextWindow, (value) => actions.options({ maxContextWindow: value }), { min: 0, integer: true }),
        hint(words('保护依赖宿主服务，不能保证网关接受任意长度的请求。窗口上限在下一次同步时应用。', 'Protection depends on host services and cannot guarantee arbitrary context sizes. Window caps apply on the next sync.')))
      )
    }
    function SettingsPage(props) {
      const state = React.useSyncExternalStore(props.management.store.subscribe, props.management.store.getSnapshot)
      const uid = domUid(React.useId())
      const view = state.view ?? 'overview'
      const t = props.t
      const english = t.lang === 'en'
      const pages = [['overview', english ? 'Overview' : '概览'], ['models', english ? 'Models' : '模型'],
        ['account', english ? 'Usage & alerts' : '用量与提醒'], ['settings', english ? 'Settings' : '设置']]
      const tabId = (id) => `${uid}-page-${id}`
      const contentId = `${uid}-page-content`
      const notifications = Array.isArray(state.data?.notifications) ? state.data.notifications : []
      const unreadCount = notifications.filter((event) => !event.read).length
      const navigate = props.management.actions.navigate
      return h('div', { className: 'ccg-page' },
        h('nav', { className: 'ccg-pageNav', role: 'tablist', 'aria-label': english ? 'Command Code sections' : 'Command Code 分区' },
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
            : null))),
        h('div', { id: contentId, className: 'ccg-pageContent', role: 'tabpanel', 'aria-labelledby': tabId(view) },
          h(CommandCodeCard, { ...props, pageView: view }), h(ManagementPanel, { ...props, pageView: view })))
    }
