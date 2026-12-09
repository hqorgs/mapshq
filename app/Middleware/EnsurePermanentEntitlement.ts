import type { MapsKeyContext, MapsPublicContext } from './RequireMapsKey'
import { config } from '@stacksjs/config'
import { getTraceId, Middleware } from '@stacksjs/router'
import { upgradeUrl } from '../Billing/policy'
import { parsePermanentFlag } from '../Search/permanent'
import { ApiError, problemResponse } from '../Support/ApiError'

interface PermanentRequest {
  url: string
  method?: string
  headers?: Headers
  get?: (name: string) => unknown
  clone?: () => Request
  _maps?: MapsKeyContext
  _mapsPublic?: MapsPublicContext
  _permanent?: boolean
  _parsedSearchParams?: URLSearchParams
}

async function readPermanentRaw(req: PermanentRequest): Promise<unknown> {
  if (req.url.includes('permanent=')) {
    const params = (req._parsedSearchParams ??= new URL(req.url).searchParams)
    const fromQuery = params.get('permanent')
    if (fromQuery !== null)
      return fromQuery
  }
  if (typeof req.get === 'function') {
    const fromGet = req.get('permanent')
    if (fromGet !== undefined && fromGet !== null && fromGet !== '')
      return fromGet
  }
  const method = (req.method ?? 'GET').toUpperCase()
  const contentType = (req.headers?.get('content-type') ?? '').toLowerCase()
  if (method === 'POST' && contentType.includes('application/json') && typeof req.clone === 'function') {
    try {
      const cloned = await req.clone().json() as Record<string, unknown> | null
      if (cloned && typeof cloned === 'object' && !Array.isArray(cloned) && 'permanent' in cloned)
        return cloned.permanent
    }
    catch {
      // Malformed JSON is reported by the action's own body parser.
    }
  }
  return undefined
}

/**
 * Enforces the `permanentGeocoding` entitlement before metering runs (#144).
 *
 * Reads `permanent` from query parameters (and JSON bodies for `POST /v1/verify`
 * and `POST /v1/batch`). When `permanent=true`:
 * - Refuses teams without the `permanentGeocoding` entitlement with 403
 *   `plan_not_entitled` and `upgrade_url` before any usage is admitted.
 * - Marks `request._permanent = true` so `MeterUsage` bills the call solely
 *   against the `geocode_permanent` meter.
 */
export default new Middleware({
  name: 'EnsurePermanentEntitlement',
  // After RequireMapsKey (1) and Throttle, before MeterUsage (3).
  priority: 2,

  async handle(request) {
    const req = request as unknown as PermanentRequest
    let permanent = false
    try {
      permanent = parsePermanentFlag(await readPermanentRaw(req))
    }
    catch (error) {
      throw problemResponse(error, getTraceId())
    }
    req._permanent = permanent
    if (!permanent)
      return

    const context = req._maps
    if (!context) {
      if (req._mapsPublic) {
        const signupUrl = config.mapshq.suggest.public.signupUrl
        throw problemResponse(
          new ApiError(
            'plan_not_entitled',
            `Permanent geocoding requires a paid plan; sign up at ${signupUrl} or view plans at ${upgradeUrl()}`,
            { signupUrl, upgradeUrl: upgradeUrl() },
          ),
          getTraceId(),
        )
      }
      return
    }
    if (!context.entitlements.permanentGeocoding) {
      throw problemResponse(
        new ApiError(
          'plan_not_entitled',
          `The ${context.entitlements.plan} plan does not include permanent geocoding; upgrade to store results indefinitely`,
          { upgradeUrl: upgradeUrl() },
        ),
        getTraceId(),
      )
    }
  },
})
