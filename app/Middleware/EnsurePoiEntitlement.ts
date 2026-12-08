import { config } from '@stacksjs/config'
import { getTraceId, Middleware } from '@stacksjs/router'
import type { MapsKeyContext } from './RequireMapsKey'
import { upgradeUrl } from '../Billing/policy'
import { asksForPois, poiEntitled, retrievesPoi } from '../Search/poiAccess'
import { ApiError, problemResponse } from '../Support/ApiError'

interface PoiRequest {
  url: string
  method?: string
  get?: (name: string) => unknown
  _maps?: MapsKeyContext
  _parsedSearchParams?: URLSearchParams
}

/**
 * Points of interest are a paid feature (#145): `types=poi` or a `categories=`
 * filter (#151) on suggest, search and reverse, and retrieving a point of interest's id (`mhq:poi:<n>`), from a
 * plan without `poiSearch` (config/saas.ts) is refused with 403
 * `plan_not_entitled` and an upgrade link, before the request is metered.
 * Where no release serves them the action answers 400 `invalid_parameter`
 * instead, for every plan, so this lets those requests through.
 */
export default new Middleware({
  name: 'EnsurePoiEntitlement',
  // After RequireMapsKey (1) and the limiter, before MeterUsage (3).
  priority: 2,

  async handle(request) {
    const req = request as unknown as PoiRequest
    if (req.method === 'OPTIONS' || !config.mapshq.poi.enabled)
      return
    const param = (name: string): unknown => req.url.includes(`${name}=`)
      ? (req._parsedSearchParams ??= new URL(req.url).searchParams).get(name)
      : typeof req.get === 'function' ? req.get(name) : undefined
    if (!asksForPois(param('types'), param('categories')) && !retrievesPoi(req.url))
      return
    const context = req._maps
    // RequireMapsKey runs first on every /v1 route; without its context there is no team to check.
    if (!context)
      throw problemResponse(new ApiError('internal_error', 'The request could not be completed'), getTraceId())
    if (!poiEntitled(context.entitlements))
      throw problemResponse(new ApiError('plan_not_entitled', `The ${context.entitlements.plan} plan does not include points of interest; they are available on paid plans`, { upgradeUrl: upgradeUrl() }), getTraceId())
  },
})
