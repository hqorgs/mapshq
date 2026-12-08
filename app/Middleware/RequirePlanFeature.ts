import { getTraceId, Middleware } from '@stacksjs/router'
import type { MapsKeyContext } from './RequireMapsKey'
import { hasFeature } from '../Billing/entitlements'
import { upgradeUrl } from '../Billing/policy'
import { ApiError, problemResponse } from '../Support/ApiError'

interface FeatureRequest {
  method: string
  _maps?: MapsKeyContext
  _middlewareParams?: Record<string, unknown>
}

/**
 * Open a `/v1` route only to plans that include a feature (#157):
 * `.middleware('planFeature:ipGeolocation')` names a feature from
 * config/saas.ts. A team whose plan lacks it is refused with 403
 * `plan_not_entitled` and an upgrade link, before the request is metered, so a
 * refusal costs nothing. An internal account (#113) has every feature.
 */
export default new Middleware({
  name: 'RequirePlanFeature',
  // After the key (1) and the limiter (2), before metering (3).
  priority: 2.5,

  async handle(request) {
    const req = request as unknown as FeatureRequest
    if (req.method === 'OPTIONS')
      return
    const feature = String(req._middlewareParams?.planFeature ?? '').trim()
    if (!feature)
      throw new Error('RequirePlanFeature: name the feature, as in "planFeature:ipGeolocation"')
    const granted = req._maps?.entitlements
    // RequireMapsKey runs first on every /v1 route; without its context there is no team to check.
    if (!granted)
      throw problemResponse(new ApiError('internal_error', 'The request could not be completed'), getTraceId())
    if (!hasFeature(granted, feature))
      throw problemResponse(new ApiError('plan_not_entitled', `The ${granted.plan} plan does not include this endpoint; it is available on paid plans`, { upgradeUrl: upgradeUrl() }), getTraceId())
  },
})
