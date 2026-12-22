import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { usageReport } from '../../Billing/usage'
import { invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'
import { readUsageFilters, UsageFilterError } from '../../Support/usage-filters'

/**
 * `GET /v1/usage` (#83): the key's team, this month. Per billing meter the
 * used count, the allowance (`null` when unlimited), the state (`ok`, `warn`,
 * `over`), the overage so far and projected to the period's end; `daily=1`
 * adds the per-day series by endpoint meter, which `project_id` and `key_id`
 * narrow to one project or key of the team; `period=previous` reports last
 * month instead; `from` and `to` (UTC days, at most 92) set the days the
 * series covers. (`key` is taken: it carries a publishable key in tile and
 * embed URLs.)
 *
 * Needs a secret key with the `usage:read` scope; publishable keys cannot
 * hold it. The numbers are the ones quotas decide on (app/Billing/usage.ts),
 * including units not yet written. Never billed.
 */
export default new Action({
  name: 'UsageAction',
  description: 'Usage this month for the key\'s team, per billing meter, with an optional daily series',
  method: 'GET',

  responses: {
    200: { description: '`{ plan, status, period, meters, daily?, range? }`; each meter `{ meter, used, limit, period, state, upgradeUrl, overage, projected, projectedOverage }`; each daily row `{ day, meter, count, playground }`' },
    ...problemResponses('invalid_parameter', 'internal_error'),
  },

  async handle(request) {
    try {
      const context = (request as unknown as { _maps?: MapsKeyContext })._maps
      if (!context)
        throw new Error('UsageAction runs behind RequireMapsKey')
      const get = (name: string): string => String(request.get(name) ?? '').trim()

      let parsed
      try {
        parsed = await readUsageFilters(context.teamId, get)
      }
      catch (error) {
        if (error instanceof UsageFilterError)
          throw invalidParameter(error.param, error.message)
        throw error
      }

      const body = await usageReport(context.teamId, parsed)
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
