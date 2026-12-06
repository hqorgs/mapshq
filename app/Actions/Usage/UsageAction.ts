import { Action } from '@stacksjs/actions/runtime'
import { listApiKeys } from '@stacksjs/auth'
import { getTraceId } from '@stacksjs/router'
import type { MapsKeyContext } from '../../Middleware/RequireMapsKey'
import { usageReport } from '../../Billing/usage'
import Project from '../../Models/Project'
import { invalidParameter, problemResponse, problemResponses } from '../../Support/ApiError'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * `GET /v1/usage` (#83): the key's team, this month. Per billing meter the
 * used count, the allowance (`null` when unlimited), the state (`ok`, `warn`,
 * `over`), the overage so far and projected to the period's end; `daily=1`
 * adds the per-day series by endpoint meter, which `project_id` and `key_id`
 * narrow to one project or key of the team. (`key` is taken: it carries a
 * publishable key in tile and embed URLs.)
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
    200: { description: '`{ plan, status, period, meters, daily? }`; each meter `{ meter, used, limit, period, state, upgradeUrl, overage, projected, projectedOverage }`' },
    ...problemResponses('invalid_parameter', 'internal_error'),
  },

  async handle(request) {
    try {
      const context = (request as unknown as { _maps?: MapsKeyContext })._maps
      if (!context)
        throw new Error('UsageAction runs behind RequireMapsKey')
      const get = (name: string): string => String(request.get(name) ?? '').trim()

      const dailyParam = get('daily')
      if (dailyParam && !['0', '1', 'true', 'false'].includes(dailyParam))
        throw invalidParameter('daily', 'daily must be 1 or 0')
      const daily = dailyParam === '1' || dailyParam === 'true'

      const project = get('project_id')
      const key = get('key_id')
      let projectId: number | undefined
      let keyId: number | undefined
      if (project) {
        const found = UUID.test(project) ? await Project.where('uuid', project).first() : undefined
        if (!found || Number(found.team_id) !== context.teamId)
          throw invalidParameter('project_id', 'project_id must be the id of a project in this key\'s team')
        projectId = Number(found.id)
      }
      if (key) {
        let found: number | undefined
        if (UUID.test(key)) {
          const projects = await Project.where('team_id', context.teamId).get()
          for (const each of projects) {
            found = (await listApiKeys({ type: 'Project', id: Number(each.id) })).find(k => k.uuid === key)?.id
            if (found !== undefined)
              break
          }
        }
        if (found === undefined)
          throw invalidParameter('key_id', 'key_id must be the id of an API key in this key\'s team')
        keyId = found
      }
      if ((project || key) && !daily)
        throw invalidParameter(project ? 'project_id' : 'key_id', 'project_id and key_id narrow the daily series; add daily=1')

      const body = await usageReport(context.teamId, { daily, projectId, keyId, filters: { ...(project ? { project_id: project } : {}), ...(key ? { key_id: key } : {}) } })
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
