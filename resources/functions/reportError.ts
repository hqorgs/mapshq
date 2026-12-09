/**
 * Client-side browser error reporter (#101).
 *
 * Lightweight helper imported by interactive web UI islands (playground,
 * dashboard, live demo) to report caught errors to `POST /api/client-errors`,
 * which filters noise, scrubs secrets, tags the release, and forwards to BugHQ.
 */

import { scrubBrowserPayload, shouldDropBrowserError } from '../../app/Support/browserErrors'

export interface ReportBrowserErrorContext {
  route?: string
  component?: string
  breadcrumbs?: Array<{ message?: string, url?: string }>
}

/** Reports an Error or message to MapsHQ's browser error intake (`POST /api/client-errors`). */
export function reportBrowserError(error: unknown, context: ReportBrowserErrorContext = {}): boolean {
  const err = error instanceof Error ? error : new Error(String(error ?? 'Unknown error'))
  const raw = {
    name: err.name,
    message: err.message,
    stack: err.stack,
    url: typeof location !== 'undefined' ? location.href : undefined,
    route: context.route ?? (typeof location !== 'undefined' ? location.pathname : undefined),
    component: context.component,
    breadcrumbs: context.breadcrumbs,
  }
  if (shouldDropBrowserError(raw))
    return false

  const payload = JSON.stringify(scrubBrowserPayload(raw))
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([payload], { type: 'application/json' })
    return navigator.sendBeacon('/api/client-errors', blob)
  }
  if (typeof fetch === 'function') {
    void fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {})
    return true
  }
  return false
}
