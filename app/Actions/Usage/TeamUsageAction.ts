import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { resolveAuthenticatedMembership } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { usageReport } from '../../Billing/usage'
import { readUsageFilters, UsageFilterError } from '../../Support/usage-filters'

/**
 * This month's usage for the signed-in member's current team: the same report
 * as GET /v1/usage (#83), for the dashboard (#121, #123) rather than a key,
 * with the same `daily`, `project_id` and `key_id` parameters.
 */
export default new Action({
  name: 'TeamUsageAction',
  description: 'Usage this month for the current team, per billing meter',
  method: 'GET',

  async handle(request) {
    const membership = await resolveAuthenticatedMembership(request as unknown as TeamAuthRequest)
    if (!membership)
      throw new HttpError(403, 'You must belong to a team to see its usage.')
    try {
      const filters = await readUsageFilters(membership.teamId, name => String(request.get(name) ?? '').trim())
      return response.json(await usageReport(membership.teamId, filters))
    }
    catch (error) {
      if (error instanceof UsageFilterError)
        return response.json({ message: error.message, errors: { [error.param]: [error.message] } }, { status: 422 })
      throw error
    }
  },
})
