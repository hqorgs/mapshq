import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { HttpError } from '@stacksjs/error-handling'
import { response } from '@stacksjs/router'
import { listTeamBatches } from '../../Support/batch-dashboard'
import { requireTeamId } from '../../Support/projects'

/** The team's batch geocoding jobs (#142, #143), newest first, with their webhook deliveries. `project`, `limit` 1-100 (default 25). */
export default new Action({
  name: 'ListBatchesAction',
  description: 'List the team\'s batch geocoding jobs',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const project = request.get('project')
    const raw = request.get('limit')
    const limit = raw === undefined || raw === null || raw === '' ? 25 : Number(raw)
    if (project !== undefined && project !== null && project !== '' && !/^[0-9a-f-]{36}$/i.test(String(project)))
      throw new HttpError(422, 'project is a project id from GET /api/projects.')
    const data = await listTeamBatches(teamId, { ...(project ? { project: String(project) } : {}), limit })
    return response.json({ data })
  },
})
