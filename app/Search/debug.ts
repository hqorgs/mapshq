/**
 * Whether a request may see why its results ranked as they did (#124): the
 * score parts, matched fields and query reading in the answer's `debug`.
 *
 * Only when it asks (`debug=1` or `debug=true`) and either comes from the
 * dashboard playground, which a signed-in member of the key's team reaches
 * (app/Middleware/PlaygroundKey.ts), or carries a key with the `debug` scope.
 * A publishable key can never hold that scope (app/Support/apiKeys.ts), so a
 * key a browser holds never gets the breakdown, and no key gets it by default.
 */

import type { MapsKeyContext } from '../Middleware/RequireMapsKey'
import { INTERNAL_SCOPE } from '../Billing/meter'

export const DEBUG_SCOPE = 'debug'

interface DebugRequest {
  get: (name: string) => unknown
  _maps?: Pick<MapsKeyContext, 'key' | 'source'>
}

export function debugRequested(request: Pick<DebugRequest, 'get'>): boolean {
  const raw = String(request.get('debug') ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true'
}

export function debugAllowed(request: DebugRequest): boolean {
  if (!debugRequested(request))
    return false
  const maps = request._maps
  if (!maps)
    return false
  return maps.source === 'playground' || maps.key.scopes.includes(DEBUG_SCOPE)
}

/** Whether the breakdown also has what the engine was asked and how long it took: for MapsHQ's own load tests and checks, on a key no customer can have. */
export function engineDebugAllowed(request: DebugRequest): boolean {
  return debugAllowed(request) && !!request._maps?.key.scopes.includes(INTERNAL_SCOPE)
}
