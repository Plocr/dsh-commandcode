/**
 * Optional dsh-TUI profile integration.
 *
 * The terminal profile (`@deepseek-harness-tui/dsh-tui`, profile `dsh-tui`)
 * ships two host seams the Web profile never mounts:
 *
 * - `tuiSettingsSections` drives `/settings` pages from declarations. A TUI
 *   user has no Web Models page, so without this page there is nowhere to
 *   enter the Command Code API key. The one field we declare is a secret
 *   control: the literal goes to the DSH credential store under the configured
 *   reference and never enters this plugin's configuration document, and the
 *   page never reads or echoes a stored plaintext key.
 * - `commands` owns slash commands. `/commandcode` (and `/commandcode status`)
 *   renders the same account usage panel as the `commandcode_usage` tool, from
 *   the same `readUsage` -> `describeUsage` -> `reportDollar` pipeline.
 *
 * Everything here is optional. Registration rides the parent's
 * `ctx.inject([...], callback)` so a plain Web or headless profile never
 * activates these fibers, and a missing seam is a silent no-op rather than a
 * boot failure. Both registrations return a disposer and also attach it to the
 * injected child context's `effect` lifecycle, so unload/HMR withdraws the
 * section and command cleanly.
 *
 * This module deliberately carries no third-party types or imports: the seams
 * are duck-typed through `ctx.get(...)` / direct properties, and the settings
 * section is plain data that tests can pin without a TUI host.
 */

import { DEFAULT_API_KEY_ENV } from './catalog.js'
import { reportDollar } from './dollar-equivalents.js'
import { describeUsage } from './usage.js'

/** Default settings namespace when the caller has no row id. */
export const TUI_SETTINGS_NS = 'commandcode'

/** The only field on the TUI page, in the settings service's path vocabulary. */
export const TUI_API_KEY_PATH = Object.freeze(['apiKey'])

/** Slash command name without the leading slash. */
export const TUI_COMMAND_NAME = 'commandcode'

/** Hint advertised for the command's optional single argument. */
export const TUI_COMMAND_INPUT_HINT = 'status'

/**
 * Fixed failure text for `/commandcode`. Never interpolate a thrown error's
 * message here: it can carry upstream URLs, response bodies or a credential.
 */
export const TUI_COMMAND_ERROR_TEXT = 'Command Code 用量暂不可用。请确认 API Key 已配置且网络可达后重试。'

/** English failure text for `/commandcode`, used when the CLI locale is English. */
export const TUI_COMMAND_ERROR_TEXT_EN = 'Command Code usage is unavailable. Check that the API key is configured and the network is reachable, then try again.'

/** Fixed failure text per CLI locale. */
export const TUI_COMMAND_ERROR_TEXTS = Object.freeze({
  zh: TUI_COMMAND_ERROR_TEXT,
  en: TUI_COMMAND_ERROR_TEXT_EN,
})

/**
 * Panel chrome per CLI locale. The measured usage facts from `describeUsage`
 * stay as they are in both locales; only the title, the empty-report sentence
 * and the labels added here are shown in the CLI locale.
 */
const TUI_COMMAND_TEXTS = Object.freeze({
  zh: Object.freeze({
    title: 'Command Code 当前账号用量',
    description: 'Command Code 当前账号用量面板（account / plan / requests / cost / tokens / credits）',
    error: TUI_COMMAND_ERROR_TEXT,
    noReport: '账号没有返回数据',
    unavailable: '暂不可用',
  }),
  en: Object.freeze({
    title: 'Command Code account usage',
    description: 'Command Code account usage panel (account / plan / requests / cost / tokens / credits)',
    error: TUI_COMMAND_ERROR_TEXT_EN,
    noReport: 'the account reported nothing',
    unavailable: 'unavailable',
  }),
})

/**
 * Pick the CLI locale from the environment. `LC_ALL` wins over `LANG`; a tag
 * that starts with `zh` or `en` (as in `zh_CN.UTF-8`, `en-US`, `en`) selects
 * that language, and everything else — unset, empty, `C`, `POSIX`, unknown
 * languages — falls back to Chinese. Only these two environment variables are
 * read: no user profile data and no host locale service.
 *
 * @param {Record<string, string | undefined>} [env] - environment to read (default `process.env`).
 * @returns {'zh' | 'en'}
 */
export function resolveTuiLocale(env = process.env) {
  const source = env !== null && typeof env === 'object' ? env : {}
  const lcAll = typeof source.LC_ALL === 'string' ? source.LC_ALL.trim() : ''
  const lang = typeof source.LANG === 'string' ? source.LANG.trim() : ''
  const tag = (lcAll !== '' ? lcAll : lang).toLowerCase()
  if (/^en(?:[_.@-]|$)/.test(tag)) return 'en'
  return 'zh'
}

/** Panel copy for a resolved locale; an unknown value falls back to Chinese. */
function textsFor(locale) {
  return locale === 'en' ? TUI_COMMAND_TEXTS.en : TUI_COMMAND_TEXTS.zh
}

/**
 * Fields of a usage report that the TUI panel may render. `failures`,
 * `warnings` and `raw` are diagnostic detail from upstream responses and are
 * deliberately dropped: `describeUsage` would otherwise echo their messages.
 */
const PANEL_REPORT_FIELDS = Object.freeze([
  'account', 'plan', 'usage', 'credits', 'monthly', 'subscription', 'blocked',
])

/** Localized text pair; dsh-TUI falls back to the English copy. */
function localized(zh, en) {
  return { zh, en }
}

/** Resolve a string-or-getter credential reference, with the default fallback. */
function resolveApiKeyRef(apiKeyRef) {
  let value
  try {
    value = typeof apiKeyRef === 'function' ? apiKeyRef() : apiKeyRef
  } catch {
    value = undefined
  }
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed === '' ? DEFAULT_API_KEY_ENV : trimmed
}

/**
 * Build the `/settings` -> Command Code section descriptor.
 *
 * Only the API key field is exposed. The literal is never read here — the
 * descriptor carries only the credential reference, and the TUI host treats
 * `secret` fields as write-only controls that persist through the DSH
 * credentials seam.
 *
 * @param {object} [deps]
 * @param {string} [deps.ns] - settings namespace / row id (default `commandcode`).
 * @param {string|() => string} [deps.apiKeyRef] - current credential reference,
 *   read at registration time (default `COMMANDCODE_API_KEY`).
 * @returns the plain section descriptor handed to `tuiSettingsSections.register`.
 */
export function buildTuiSettingsSection(deps = {}) {
  const ns = typeof deps.ns === 'string' && deps.ns.trim() !== ''
    ? deps.ns.trim()
    : TUI_SETTINGS_NS
  const ref = resolveApiKeyRef(deps.apiKeyRef)
  return {
    ns,
    title: 'Command Code',
    descriptions: localized('Command Code（非官方）', 'Command Code (unofficial)'),
    fields: [
      {
        path: [...TUI_API_KEY_PATH],
        kind: 'text',
        label: 'API key',
        descriptions: localized('API 密钥', 'API key'),
        hint: `Stored in the DSH credential store as ${ref}; never written to configuration files or shown again.`,
        hintDescriptions: localized(
          `保存在 DSH 凭据库（${ref}），不会写入配置文件，保存后不回显。`,
          `Stored in the DSH credential store as ${ref}; never written to configuration files and never shown again.`,
        ),
        secret: { ref },
      },
    ],
  }
}

/**
 * Project a usage report onto the fields the terminal panel may show.
 *
 * The account report is already normalized by `readUsage`, but its
 * `failures`/`warnings` arrays can carry upstream error strings and `raw`
 * holds allowlisted diagnostic fields. The slash command is a human-facing
 * surface, so only the measured account/usage/credit sections pass through.
 *
 * @param {unknown} report
 * @returns a shallow object with allowlisted fields, or `undefined` when the
 *   value is not a report object.
 */
export function usagePanelView(report) {
  if (report === null || typeof report !== 'object' || Array.isArray(report)) return undefined
  const view = {}
  for (const key of PANEL_REPORT_FIELDS) {
    if (Object.hasOwn(report, key)) view[key] = report[key]
  }
  return view
}

/**
 * Render the human-facing `/commandcode` usage panel.
 *
 * Uses the same `describeUsage` + `reportDollar` pair as the
 * `commandcode_usage` tool, on the allowlisted panel view. The six requested
 * categories are always present as labelled lines: a section the report does
 * not state is shown as unavailable in the CLI locale instead of being omitted.
 *
 * @param {unknown} report - a `readUsage` report (or anything; non-objects are
 *   treated as an empty report).
 * @param {string} [configuredPlan] - fallback tier for the dollar table.
 * @param {'zh' | 'en'} [locale] - CLI locale (default: `resolveTuiLocale()`).
 * @returns plain text suitable for a command success result.
 */
export function renderUsagePanel(report, configuredPlan, locale = resolveTuiLocale()) {
  const texts = textsFor(locale)
  const view = usagePanelView(report)
  const dollar = reportDollar(view, configuredPlan)
  const full = dollar === null || view === undefined
    ? view
    : { ...view, dollar }
  const described = view === undefined
    ? texts.noReport
    : describeUsage(full)

  const lines = [texts.title]
  lines.push(described)

  const missing = []
  if (!/(?:^|\n)account:/i.test(described)) missing.push('account')
  if (!/(?:^|\n)plan:/i.test(described)) missing.push('plan')
  if (!/(?:^|\n)requests:/i.test(described)) missing.push('requests')
  if (!/(?:^|\n)cost:/i.test(described)) missing.push('cost')
  if (!/(?:^|\n)tokens:/i.test(described)) missing.push('tokens')
  if (!/\bcredits?\b/i.test(described)) missing.push('credits')
  if (missing.length > 0) lines.push(missing.map((label) => `${label}: ${texts.unavailable}`).join('\n'))

  return lines.join('\n')
}

/**
 * Build the `/commandcode` command definition.
 *
 * `/commandcode` and `/commandcode status` both show the same dashboard. The
 * handler never throws: a failure settles as `{ kind: 'error', text }` with a
 * fixed message, so neither a missing credential nor an upstream error's raw
 * text can leak through the command result.
 *
 * @param {object} deps
 * @param {Function} deps.readUsage - `(base, signal) => Promise<report>`; the
 *   plugin passes its own `readUsage(undefined, lifetime.signal)` wrapper.
 * @param {() => object} [deps.getConfig] - live configuration (`plan` is read).
 * @param {AbortSignal|() => AbortSignal} [deps.signal] - fallback signal.
 * @param {Record<string, string | undefined>} [deps.env] - environment the
 *   CLI locale is read from (default `process.env`).
 * @returns the command definition for the `commands` service.
 */
export function buildUsageCommand(deps = {}) {
  const readUsage = deps.readUsage
  const getConfig = typeof deps.getConfig === 'function' ? deps.getConfig : () => ({})
  const envOf = () => (deps.env !== null && typeof deps.env === 'object' ? deps.env : process.env)
  const signalOf = () => {
    const configured = typeof deps.signal === 'function' ? deps.signal() : deps.signal
    return configured
  }
  return {
    name: TUI_COMMAND_NAME,
    description: textsFor(resolveTuiLocale(envOf())).description,
    input: { hint: TUI_COMMAND_INPUT_HINT },
    async handler(invocation) {
      const locale = resolveTuiLocale(envOf())
      try {
        if (typeof readUsage !== 'function') throw new TypeError('readUsage is required')
        const report = await readUsage(undefined, signalOf() ?? invocation?.signal)
        const configuredPlan = getConfig()?.plan
        return { kind: 'success', text: renderUsagePanel(report, configuredPlan, locale) }
      } catch {
        return { kind: 'error', text: textsFor(locale).error }
      }
    },
  }
}

/**
 * Read an optional service defensively — via `ctx.get` for an injected fiber,
 * falling back to a direct property for simple test/collection contexts.
 * Access never throws out of boot.
 */
function optionalService(ctx, name) {
  if (ctx === null || typeof ctx !== 'object') return undefined
  if (typeof ctx.get === 'function') {
    try {
      const value = ctx.get(name)
      if (value !== undefined && value !== null) return value
    } catch { /* service not injected into this fiber */ }
  }
  try {
    const value = ctx[name]
    return value === undefined || value === null ? undefined : value
  } catch {
    return undefined
  }
}

/** Generic, secret-free warning for a seam that refuses registration. */
function warnRegistrationFailed(ctx, seam) {
  try {
    ctx?.logger?.warn?.(`[dsh-commandcode] could not register the ${seam} surface`)
  } catch { /* logging must never break boot */ }
}

/** Run one disposer without letting host teardown throw back at us. */
function disposeQuietly(dispose) {
  try {
    dispose?.()
  } catch { /* the registry may already be gone */ }
}

/** A no-op registration result that still supports the `.refresh` protocol. */
function noopRegistration() {
  const noop = () => {}
  noop.refresh = () => {}
  return noop
}

/**
 * Register the Command Code settings section when `tuiSettingsSections` is
 * present on the (injected) context.
 *
 * The returned function is both the disposer and, via `.refresh`, a way to
 * re-declare the section when the configured credential reference changes.
 * Refresh withdraws the previous declaration before re-registering because a
 * TUI host keys one section per namespace; an unchanged section is a no-op.
 * The disposer is also attached to `ctx.effect` so fiber teardown withdraws it.
 *
 * @param {object} ctx - injected child context carrying the optional service.
 * @param {object} [deps] - `{ ns, apiKeyRef }` passed to the section builder.
 * @returns {() => void} idempotent cleanup; `.refresh()` re-declares on change.
 */
export function registerTuiSettingsSection(ctx, deps = {}) {
  const service = optionalService(ctx, 'tuiSettingsSections')
  if (service === undefined || typeof service.register !== 'function') return noopRegistration()

  let disposed = false
  let current

  const refresh = () => {
    if (disposed) return
    const section = buildTuiSettingsSection(deps)
    const signature = JSON.stringify(section)
    if (current?.signature === signature) return
    disposeQuietly(current?.dispose)
    current = undefined
    try {
      const dispose = service.register(section)
      current = { signature, dispose }
    } catch {
      warnRegistrationFailed(ctx, 'dsh-TUI settings section')
    }
  }

  refresh()

  const release = () => {
    if (disposed) return
    disposed = true
    const active = current
    current = undefined
    disposeQuietly(active?.dispose)
  }

  if (typeof ctx.effect === 'function') {
    try {
      ctx.effect(() => release, 'dsh-commandcode: tui settings section')
    } catch { /* a context without a usable effect scope still gets the disposer */ }
  }

  const cleanup = () => release()
  cleanup.refresh = refresh
  return cleanup
}

/**
 * Register the `/commandcode` slash command when the `commands` service is
 * present on the (injected) context. Missing service -> silent no-op. The
 * returned disposer unregisters the command; it is also attached to the child
 * context's `effect` lifecycle.
 *
 * @param {object} ctx - injected child context carrying the optional service.
 * @param {object} [deps] - `buildUsageCommand` dependencies.
 * @returns {() => void} idempotent cleanup.
 */
export function registerUsageCommand(ctx, deps = {}) {
  const service = optionalService(ctx, 'commands')
  if (service === undefined || typeof service.register !== 'function') return () => {}

  let dispose
  try {
    dispose = service.register(buildUsageCommand(deps))
  } catch {
    warnRegistrationFailed(ctx, '/commandcode command')
    return () => {}
  }

  let released = false
  const release = () => {
    if (released) return
    released = true
    disposeQuietly(dispose)
    dispose = undefined
  }

  if (typeof ctx.effect === 'function') {
    try {
      ctx.effect(() => release, 'dsh-commandcode: /commandcode command')
    } catch { /* a context without a usable effect scope still gets the disposer */ }
  }

  return release
}
