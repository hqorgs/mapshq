import type { TeamAuthRequest } from '@stacksjs/auth'
import type { EndpointMeter } from '../../Billing/meter'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedMembership } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { requestStatsReport } from '../../Billing/request-stats'
import { ENDPOINT_METERS } from '../../Models/UsageDaily'
import { readScopeFilters, UsageFilterError } from '../../Support/usage-filters'

/** The longest range one call reads: a quarter. */
const MAX_DAYS = 92
const DAY = /^\d{4}-\d{2}-\d{2}$/

function validDay(value: string): boolean {
  return DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

/**
 * `GET /api/usage/requests` (#121): the current team's requests over a range,
 * every answer counted, refusals included: the error rate, the median
 * latency, and the mix by status, by caller country and by day.
 *
 * `from` and `to` are UTC days, inclusive, at most 92 days apart; both default
 * to this month so far. `project_id` and `key_id` (uuids of the team's own) and
 * `endpoint` (an endpoint meter) narrow it.
 */
export default new Action({
  name: 'TeamRequestStatsAction',
  description: 'Requests of the current team over a range: errors, latency, status and country',
  method: 'GET',

  async handle(request) {
    const membership = await resolveAuthenticatedMembership(request as unknown as TeamAuthRequest)
    if (!membership)
      throw new HttpError(403, 'You must belong to a team to see its usage.')
    const get = (name: string): string => String(request.get(name) ?? '').trim()
    try {
      const today = new Date().toISOString().slice(0, 10)
      const from = get('from') || `${today.slice(0, 7)}-01`
      const to = get('to') || today
      if (!validDay(from))
        throw new UsageFilterError('from', 'from must be a day, YYYY-MM-DD')
      if (!validDay(to))
        throw new UsageFilterError('to', 'to must be a day, YYYY-MM-DD')
      if (from > to)
        throw new UsageFilterError('from', 'from must not be after to')
      if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1 > MAX_DAYS)
        throw new UsageFilterError('to', `a range is at most ${MAX_DAYS} days`)
      const endpoint = get('endpoint')
      if (endpoint && !(ENDPOINT_METERS as readonly string[]).includes(endpoint))
        throw new UsageFilterError('endpoint', `endpoint must be one of ${ENDPOINT_METERS.join(', ')}`)
      const scope = await readScopeFilters(membership.teamId, get)
      const report = await requestStatsReport(membership.teamId, {
        from,
        to,
        ...(scope.projectId !== undefined ? { projectId: scope.projectId } : {}),
        ...(scope.keyId !== undefined ? { keyId: scope.keyId } : {}),
        ...(endpoint ? { endpoint: endpoint as EndpointMeter } : {}),
      })
      return response.json({ ...report, filters: { ...scope.filters, ...(endpoint ? { endpoint } : {}) } })
    }
    catch (error) {
      if (error instanceof UsageFilterError)
        return response.json({ message: error.message, errors: { [error.param]: [error.message] } }, { status: 422 })
      throw error
    }
  },
})
