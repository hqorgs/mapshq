import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { auditActors } from '../../Audit/log'
import { requireTeamId } from '../../Support/projects'

/**
 * `GET /api/audit-log/actors`: everyone who appears in the current team's
 * audit log, past members included, for the page's actor filter (#125).
 */
export default new Action({
  name: 'AuditActorsAction',
  description: 'List the people in the team\'s audit log',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    return response.json({ data: await auditActors(teamId) })
  },
})
