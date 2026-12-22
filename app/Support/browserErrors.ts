/**
 * Browser error reporting filters and scrubbing (#101).
 *
 * Keeps third-party noise (browser extensions, ResizeObserver warnings,
 * aborted typeahead fetches, opaque cross-origin `Script error.`) out of
 * BugHQ and strips API keys, tokens, card numbers, and query text before any
 * browser report leaves the page or enters `report()`.
 */

export interface BrowserErrorPayload {
  message: string
  name?: string
  stack?: string
  url?: string
  filename?: string
  route?: string
  component?: string
  breadcrumbs?: Array<{ message?: string, url?: string, data?: Record<string, unknown> }>
}

/** Our API keys (config/auth.ts `apiKeys.prefixes`), wherever they turn up in a message, stack or URL. */
export const API_KEY_PATTERN = /\bmapshq_(?:sk|pk)_[A-Za-z0-9_-]{8,}/g

const EXTENSION_URL = /^(?:chrome|moz|safari|safari-web|edge)-extension:\/\//i
const NOISE_MESSAGES = [
  /^Script error\.?$/i,
  /^ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i,
  /\bAbortError\b/i,
  /The user aborted a request/i,
  /Load failed/i,
]

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi
const CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g
const SENSITIVE_QUERY_PARAM = /([?&](?:key|api_key|access_token|token|q|query|password|secret)=)[^&#]*/gi

/** Returns true when a browser error is known noise that must not reach BugHQ. */
export function shouldDropBrowserError(payload: Pick<BrowserErrorPayload, 'message' | 'name' | 'filename' | 'stack'>): boolean {
  const message = String(payload.message ?? '').trim()
  if (!message)
    return true
  if (payload.name === 'AbortError')
    return true
  if (NOISE_MESSAGES.some(re => re.test(message)))
    return true
  const filename = String(payload.filename ?? '').trim()
  if (filename && EXTENSION_URL.test(filename))
    return true
  const stack = String(payload.stack ?? '')
  if (stack && /(?:chrome|moz|safari|safari-web|edge)-extension:\/\//i.test(stack))
    return true
  return false
}

/** Redacts API keys, bearer tokens, card numbers, and sensitive query params from a string. */
export function scrubBrowserText(text: string): string {
  return text
    .replace(API_KEY_PATTERN, '[REDACTED_KEY]')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(SENSITIVE_QUERY_PARAM, '$1[REDACTED]')
    .replace(CARD_PATTERN, '[REDACTED_CARD]')
}

/** Strips query strings and fragments from a URL down to origin + path (with scrubbed path). */
export function sanitizeBrowserUrl(raw?: string): string | undefined {
  if (!raw)
    return undefined
  try {
    const parsed = new URL(raw)
    return `${parsed.origin}${scrubBrowserText(parsed.pathname)}`
  }
  catch {
    return scrubBrowserText(raw.split('?')[0]!.split('#')[0]!)
  }
}

/** Scrubs a browser error payload before forwarding to BugHQ via `report()`. */
export function scrubBrowserPayload(payload: BrowserErrorPayload): BrowserErrorPayload {
  return {
    message: scrubBrowserText(String(payload.message ?? '')).slice(0, 1000),
    name: payload.name ? scrubBrowserText(String(payload.name)).slice(0, 120) : 'BrowserError',
    stack: payload.stack ? scrubBrowserText(String(payload.stack)).slice(0, 8000) : undefined,
    url: sanitizeBrowserUrl(payload.url),
    filename: sanitizeBrowserUrl(payload.filename),
    route: payload.route ? sanitizeBrowserUrl(payload.route) : undefined,
    component: payload.component ? scrubBrowserText(String(payload.component)).slice(0, 120) : undefined,
    breadcrumbs: Array.isArray(payload.breadcrumbs)
      ? payload.breadcrumbs.slice(-20).map(b => ({
          message: b.message ? scrubBrowserText(String(b.message)).slice(0, 300) : undefined,
          url: sanitizeBrowserUrl(b.url),
        }))
      : undefined,
  }
}
