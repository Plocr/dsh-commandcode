    // ── host bridge ─────────────────────────────────────────────────────────
    /**
     * Call one bridge endpoint.
     *
     * The bridge answers 200 with `{ok:false}` for expected failures and a
     * non-200 only for a request it refused outright, so both paths are read
     * here and turned into one thrown message.
     */
    async function callBridge(path, body, signal) {
      const response = await fetch(`${BRIDGE}${path}`, {
        signal,
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        // DSH 0.3's WebServer enforces route auth before our handler runs and
        // answers with plain text. Name the actionable cause instead of just
        // surfacing an opaque status to someone behind a proxy.
        if (response.status === 401) throw new Error('Authentication required: reopen the URL dsh web printed for this deployment.')
        if (response.status === 403) throw new Error('Rejected by the host request fence: reach dsh through a loopback address or a name declared with --trusted-host.')
        if (response.status === 503) throw new Error('Authentication is currently unavailable; reopen the URL dsh web printed.')
        throw new Error(`HTTP ${response.status}`)
      }
      if (!response.ok || payload?.ok === false) {
        const error = new Error(payload?.message ?? `HTTP ${response.status}`)
        // Keep the host's stable code so the UI can explain what happened and
        // what to do without showing an internal English sentence as the title.
        if (typeof payload?.code === 'string' && payload.code !== '') error.code = payload.code
        throw error
      }
      return payload.value
    }
