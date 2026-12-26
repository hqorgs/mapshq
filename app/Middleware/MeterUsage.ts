import type { Admission } from '@stacksjs/hq/meter'
import { formatUsageHeader, nextPeriodStart } from '@stacksjs/hq/meter'
import { getTraceId, Middleware } from '@stacksjs/router'
import type { BillingMeter } from '../Billing/entitlements'
import type { EndpointMeter, MeteredKey } from '../Billing/meter'
import type { BillableUnit } from '../Search/Session'
import type { MapsKeyContext } from './RequireMapsKey'
import { admitUnit, BILLING_METER_OF, ENDPOINT_METERS, isBillableKey, primeTeam, recordDaily, recordMonthly, recordUsage, releaseUnit } from '../Billing/meter'
import { allowanceOf, quotaPolicy, upgradeUrl } from '../Billing/policy'
import { parseSessionToken, predictRetrieve, predictSuggest } from '../Search/Session'
import { ApiError, problemResponse } from '../Support/ApiError'

/** What an action may say about its own billing (#54): the unit it chose and, for batches, how many. */
interface MeteredRequest {
  url: string
  _maps?: MapsKeyContext
  /** Set by EnsurePermanentEntitlement when `permanent=true` (#144). */
  _permanent?: boolean
  /** `session` (starts a billable session), `none` (inside one already counted) or `request`. */
  _billable?: BillableUnit
  /** Optional explicit endpoint meter override (e.g. `navigation` sessions, #180). */
  _billableMeter?: EndpointMeter
  /** Units in one request: a batch's rows. Default 1. */
  _billableQuantity?: number
  /**
   * Set by this middleware for the action: admit `quantity` units of this
   * request's billing meter at once, all or none, in place of the one unit
   * admitted before the action ran (a batch's rows, #142). Answers the
   * admission; a refused one leaves nothing counted.
   */
  _admitQuantity?: (quantity: number) => Promise<Admission>
  _middlewareParams?: Record<string, unknown>
  _responseHeaders?: Record<string, string>
  _afterResponse?: Array<(outcome: { status: number, durationMs: number }) => void>
  _parsedSearchParams?: URLSearchParams
}

/** Routes billed by suggest session (#54), named after the meter: `meter:geocode_requests,suggest`. */
const SESSION_ROUTES = ['suggest', 'retrieve'] as const
type SessionRoute = typeof SESSION_ROUTES[number]

const PARSED_PARAMS = new Map<string, { meter: EndpointMeter, session: SessionRoute | null }>()

function parseParams(raw: unknown): { meter: EndpointMeter, session: SessionRoute | null } {
  const key = String(raw ?? '')
  const cached = PARSED_PARAMS.get(key)
  if (cached)
    return cached
  const [meter, session, ...rest] = key.split(',').map(part => part.trim())
  if (!meter || !(ENDPOINT_METERS as readonly string[]).includes(meter))
    throw new Error(`MeterUsage: "meter:${String(raw)}" names no meter; one of ${ENDPOINT_METERS.join(', ')}`)
  if (rest.length > 0 || (session && !(SESSION_ROUTES as readonly string[]).includes(session)))
    throw new Error(`MeterUsage: "meter:${String(raw)}": after the meter only ${SESSION_ROUTES.join(' or ')} may follow`)
  const parsed = { meter: meter as EndpointMeter, session: (session as SessionRoute | undefined) ?? null }
  if (PARSED_PARAMS.size < 32)
    PARSED_PARAMS.set(key, parsed)
  return parsed
}

/** How this request is expected to be billed, before its action decides (see `predictSuggest`). */
async function predictUnit(request: MeteredRequest, session: SessionRoute | null): Promise<BillableUnit> {
  if (!session)
    return 'request'
  let token: string | null = null
  if (request.url.includes('session_token=')) {
    try {
      const params = (request._parsedSearchParams ??= new URL(request.url).searchParams)
      token = parseSessionToken(params.get('session_token'))
    }
    catch {
      // A malformed token fails the action with 400, which bills nothing.
      return 'none'
    }
  }
  const teamId = request._maps?.teamId
  return session === 'suggest' ? await predictSuggest(token, teamId) : await predictRetrieve(token, teamId)
}

/** The billing meter a unit counts against. */
function billingMeterOf(unit: BillableUnit, meter: EndpointMeter): BillingMeter {
  return unit === 'request' ? BILLING_METER_OF[meter] : 'sessions'
}

/**
 * Meter and enforce a `/v1` route (#75, #80). `.middleware('meter:geocode_requests')`
 * names the endpoint meter a request on it counts against; suggest and
 * retrieve add `,suggest` or `,retrieve`, because with a `session_token` they
 * are billed by session instead (#54): a call that starts a session counts
 * one `suggest_sessions`, and one inside a session counts nothing.
 *
 * Before the action runs, the unit the request is expected to cost is
 * admitted against the team's monthly allowance (app/Billing/policy.ts),
 * across every API process. A Free team past its allowance is refused here
 * with 429 `quota_exceeded`; a paid team is served and `X-HQ-Usage` reports
 * `over`. A call inside a running session costs nothing and is never refused.
 *
 * The home page's demo key is every visitor's, so its typeahead sessions are
 * limited per visitor (config/security.ts) and take nothing from the team's
 * month (#359). They are in the key's daily rows. Everything else that key
 * can call counts as it does for any key.
 *
 * Once the answer is known (the router's after-response callbacks) the
 * admission is settled: kept for a success billed as admitted, given back
 * for anything but a 2xx, or a call that turned out to cost nothing. Recording
 * touches memory only; app/Billing/meter.ts writes it out on its own timer.
 */
export default new Middleware({
  name: 'MeterUsage',
  // After the key (1) and the limiter (2): a refused request never gets here.
  priority: 3,

  async handle(request) {
    const req = request as unknown as MeteredRequest
    const parsed = parseParams(req._middlewareParams?.meter)
    // Permanent geocoding (#144) counts solely against the `geocode_permanent` meter, never standard requests or sessions.
    const meter: EndpointMeter = req._permanent ? 'geocode_permanent' : parsed.meter
    const session = req._permanent ? null : parsed.session
    const context = req._maps
    if (!context || !isBillableKey(context.key))
      return

    const billed: MeteredKey = { teamId: context.teamId, projectId: context.projectId, keyId: context.key.id, source: context.source }
    const [, predicted] = await Promise.all([primeTeam(context.teamId), predictUnit(req, session)])
    let admission: Admission | null = null
    if (predicted !== 'none' && !(context.demo && predicted === 'session')) {
      const billingMeter = billingMeterOf(predicted, meter)
      const granted = context.entitlements
      admission = await admitUnit(context.teamId, billingMeter, allowanceOf(granted, billingMeter), quotaPolicy(granted))
      const usage = formatUsageHeader({
        meter: billingMeter,
        used: admission.used,
        limit: admission.limit,
        state: admission.state,
        upgradeUrl: granted.overage ? null : upgradeUrl(),
      })
      if (!admission.accept) {
        const resetAt = nextPeriodStart('month', new Date())!
        throw problemResponse(new ApiError('quota_exceeded', `The ${granted.plan} plan's ${admission.limit} ${billingMeter} this month are used up; upgrade for more, or wait until ${resetAt.toISOString().slice(0, 10)}`, {
          upgradeUrl: upgradeUrl(),
          resetAt,
          retryAfter: Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
          headers: { 'X-HQ-Usage': usage },
        }), getTraceId())
      }
      req._responseHeaders = { ...req._responseHeaders, 'X-HQ-Usage': usage }

      req._admitQuantity = async (quantity) => {
        // The request's own unit is one of the block: give it back first, so a
        // block that exactly fits what is left of the allowance is admitted.
        if (admission)
          releaseUnit(admission)
        const block = await admitUnit(context.teamId, billingMeter, allowanceOf(granted, billingMeter), quotaPolicy(granted), quantity)
        req._responseHeaders = {
          ...req._responseHeaders,
          'X-HQ-Usage': formatUsageHeader({ meter: billingMeter, used: block.used, limit: block.limit, state: block.state, upgradeUrl: granted.overage ? null : upgradeUrl() }),
        }
        if (block.accept)
          admission = block
        return block
      }
    }

    ;(req._afterResponse ??= []).push(({ status }) => {
      // Only a served answer is billed: not a refusal, an error, or a redirect
      // from a middleware that ran after this one (the dashboard's `terms`).
      const unit = status < 200 || status >= 300 ? 'none' : (req._permanent ? 'request' : (req._billable ?? 'request'))
      const quantity = Number.isFinite(req._billableQuantity) ? Math.max(0, Math.floor(req._billableQuantity!)) : 1
      const spent: EndpointMeter = req._permanent
        ? 'geocode_permanent'
        : (req._billableMeter ?? (unit === 'session' ? 'suggest_sessions' : meter))
      if (unit === 'none' || quantity === 0) {
        if (admission)
          releaseUnit(admission)
        return
      }
      if (admission && admission.meter === BILLING_METER_OF[spent]) {
        // The month already holds what was admitted: one unit, or a batch's
        // rows (#142). Count any units past it; give back any it did not use.
        const admitted = admission.counted?.quantity ?? 1
        recordDaily(billed, spent, quantity)
        if (quantity > admitted)
          recordMonthly(billed, spent, quantity - admitted)
        else if (quantity < admitted)
          releaseUnit(admission, admitted - quantity)
        return
      }
      // Billed differently than predicted (a session started or closed in
      // another process in between): give the admitted unit back and count
      // what was actually spent. The request was served; it is billed.
      if (admission)
        releaseUnit(admission)
      if (context.demo && spent === 'suggest_sessions')
        recordDaily(billed, spent, quantity)
      else
        recordUsage(billed, spent, quantity)
    })
  },
})
