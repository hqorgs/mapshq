import type { TeamAuthRequest } from '@stacksjs/auth'
import type { EndpointMeter } from '../../Billing/meter'
import { Action } from '@stacksjs/actions/runtime'
import { listApiKeys, resolveAuthenticatedMembership } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { keyUsageTotals } from '../../Billing/usage'
import Project from '../../Models/Project'
import { ENDPOINT_METERS } from '../../Models/UsageDaily'
import { readDayRange, readScopeFilters, UsageFilterError } from '../../Support/usage-filters'

/**
 * `GET /api/usage/keys` (#121): every key of the current team with the units
 * it spent over a range, by billing meter: the usage page's "by key" table and
 * its project and key filters.
 *
 * `from` and `to` are UTC days, inclusive, at most 92 days apart, defaulting to
 * this month so far; `project_id` (a uuid of the team's own) and `endpoint` (an
 * endpoint meter) narrow it. Each key is listed by name and project, never by
 * any part of its secret, so every role that may see usage may see this; keys
 * with no use in the range are listed with zeros, revoked ones included, so a
 * filter can still pick them.
 */
export default new Action({
  name: 'TeamKeyUsageAction',
  description: 'Units each key of the current team spent over a range',
  method: 'GET',

  async handle(request) {
    const membership = await resolveAuthenticatedMembership(request as unknown as TeamAuthRequest)
    if (!membership)
      throw new HttpError(403, 'You must belong to a team to see its usage.')
    const get = (name: string): string => String(request.get(name) ?? '').trim()
    try {
      const { from, to } = readDayRange(get)
      const endpoint = get('endpoint')
      if (endpoint && !(ENDPOINT_METERS as readonly string[]).includes(endpoint))
        throw new UsageFilterError('endpoint', `endpoint must be one of ${ENDPOINT_METERS.join(', ')}`)
      if (get('key_id'))
        throw new UsageFilterError('key_id', 'this report lists every key; narrow it with project_id')
      const scope = await readScopeFilters(membership.teamId, get)
      const totals = await keyUsageTotals(membership.teamId, {
        from,
        to,
        ...(scope.projectId !== undefined ? { projectId: scope.projectId } : {}),
        ...(endpoint ? { endpoint: endpoint as EndpointMeter } : {}),
      })
      const projects = await Project.where('team_id', membership.teamId).get()
      const data: Array<{ key_id: string, name: string, kind: string, revoked: boolean, project_id: string, project: string, sessions: number, requests: number, total: number }> = []
      for (const project of projects) {
        if (scope.projectId !== undefined && Number(project.id) !== scope.projectId)
          continue
        for (const key of await listApiKeys({ type: 'Project', id: Number(project.id) })) {
          const used = totals.get(Number(key.id)) ?? { sessions: 0, requests: 0 }
          data.push({
            key_id: String(key.uuid ?? ''),
            name: key.name,
            kind: key.kind,
            revoked: Boolean(key.revokedAt),
            project_id: String(project.uuid),
            project: String(project.name),
            sessions: used.sessions,
            requests: used.requests,
            total: used.sessions + used.requests,
          })
        }
      }
      data.sort((a, b) => b.total - a.total || a.project.localeCompare(b.project) || a.name.localeCompare(b.name))
      return response.json({ from, to, data, filters: { ...scope.filters, ...(endpoint ? { endpoint } : {}) } })
    }
    catch (error) {
      if (error instanceof UsageFilterError)
        return response.json({ message: error.message, errors: { [error.param]: [error.message] } }, { status: 422 })
      throw error
    }
  },
})
