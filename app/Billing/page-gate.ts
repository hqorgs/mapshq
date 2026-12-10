/**
 * The billing page's first answer, fetched while the page renders (#123, #130).
 *
 * The page opens with `GET /api/billing`: the plan for an owner or billing
 * member, or a 403 that says why anyone else cannot manage billing. Asked from
 * the browser, that answer waited for the runtime, the page's setup and a round
 * trip before the forbidden panel, the page's largest paint, could show. Asked
 * here, it is in the HTML the server sends.
 *
 * The request goes through `proxyToBackend`, the call the site's own `/api`
 * proxy makes, with the page request's headers, so it reaches the API exactly
 * as the browser's fetch would: the same session cookie, the same forwarded
 * address, and the API's middleware (verified email, two-factor, the team role,
 * accepted terms) deciding, not a copy of it here.
 */

import { config } from '@stacksjs/config'
import { proxyToBackend, resolveApiBase } from '@stacksjs/server'

/** `GET /api/billing` as the page needs it: the plan, or why it is refused. */
export interface BillingGate {
  status: 200 | 403
  data: Record<string, any>
}

/** Long enough for a loaded API; past it the page renders and the browser asks instead. */
const GATE_TIMEOUT_MS = 2500

/**
 * `GET /api/billing` on behalf of `page`, the request being rendered. Null when
 * there is no request (a standalone render), no API to ask, or an answer other
 * than the plan or a refusal: the page then asks from the browser as before.
 */
export async function billingGate(page: Request | undefined, apiBase: string | null = resolveApiBase(config.ports?.api)): Promise<BillingGate | null> {
  if (!page || !apiBase)
    return null
  const headers = new Headers(page.headers)
  headers.set('accept', 'application/json')
  try {
    const res = await proxyToBackend(new Request(new URL('/api/billing', page.url), { headers }), apiBase, undefined, page, { timeoutMs: GATE_TIMEOUT_MS })
    if (res.status !== 200 && res.status !== 403)
      return null
    const data = await res.json()
    return data && typeof data === 'object' ? { status: res.status, data } : null
  }
  catch {
    return null
  }
}
