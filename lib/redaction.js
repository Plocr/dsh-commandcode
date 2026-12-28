/**
 * Text redaction for diagnostic, probe and bridge error surfaces.
 *
 * Exact known secrets are removed first (including their URL-encoded form),
 * then common credential shapes and secret-bearing query parameters are
 * masked so an echoed upstream error or a malformed URL cannot carry a token
 * to the browser, logs or diagnostic detail. This is a safety net, not a
 * replacement for never placing secrets in those values in the first place.
 */

const SENSITIVE_HEADER = /auth|key|token|secret|credential|cookie/i
const REDACTED = '[redacted]'

const TOKEN_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, REDACTED],
  [/\b(https?:\/\/)([^/@\s]+)@/gi, `$1${REDACTED}@`],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, `Bearer ${REDACTED}`],
  [/\b(?:sk|pk)[-_][A-Za-z0-9_-]{8,}\b/gi, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{8,}\b/gi, REDACTED],
  [/\bnpm_[A-Za-z0-9]{8,}\b/gi, REDACTED],
  [/\bAKIA[0-9A-Z]{12,}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{12,}\b/g, REDACTED],
  [/\bxox[baprs]-[A-Za-z0-9-]{8,}\b/gi, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED],
  [/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)=)[^&#\s"']+/gi, `$1${REDACTED}`],
]

/** Values of headers whose names indicate authentication or secret material. */
export function sensitiveHeaderValues(headers) {
  if (headers === null || typeof headers !== 'object') return []
  const values = []
  const addValue = (name, raw) => {
    if (raw === undefined || raw === null) return
    const value = String(raw)
    values.push(value)
    if (!/cookie/i.test(name)) return
    // An upstream error often echoes only one cookie value, not the whole
    // `session=...` pair. Treat each cookie value as a secret as well.
    for (const part of value.split(';')) {
      const trimmed = part.trim()
      if (trimmed === '') continue
      const equals = trimmed.indexOf('=')
      const cookieValue = equals >= 0 ? trimmed.slice(equals + 1) : trimmed
      if (cookieValue !== '') values.push(cookieValue)
    }
  }
  for (const [name, value] of Object.entries(headers)) {
    if (!SENSITIVE_HEADER.test(name)) continue
    if (Array.isArray(value)) {
      for (const item of value) addValue(name, item)
    } else addValue(name, value)
  }
  return values
}

/**
 * Redact exact secrets and recognizable token shapes from one text value.
 * Very short values (<4 chars) are only pattern-redacted: replacing every
 * occurrence of a one-character credential would corrupt the diagnostic.
 */
export function redactText(value, secrets = [], { limit = 300, collapseWhitespace = false } = {}) {
  if (value === undefined || value === null) return ''
  let text = String(value)
  const candidates = new Set()
  const addSecret = (secret) => {
    if (typeof secret !== 'string' || secret.length < 4) return
    candidates.add(secret)
    try {
      const encoded = encodeURIComponent(secret)
      if (encoded !== secret) candidates.add(encoded)
    } catch { /* malformed surrogate: exact form is still redacted */ }
  }
  for (const secret of secrets ?? []) addSecret(secret)
  for (const secret of [...candidates].sort((left, right) => right.length - left.length)) {
    text = text.split(secret).join(REDACTED)
  }
  for (const [pattern, replacement] of TOKEN_PATTERNS) text = text.replace(pattern, replacement)
  if (collapseWhitespace) text = text.replace(/\s+/g, ' ')
  return Number.isFinite(limit) && limit >= 0 ? text.slice(0, limit) : text
}
