import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { listAuditLog } from '../../Audit/log'
import { requireTeamId } from '../../Support/projects'

/**
 * The current team's audit log (#85), newest first: who changed keys,
 * projects, members, ownership and the plan, and when. Owners and admins only
 * (`audit.view` in config/mapshq.ts). Filter with `actor`, `action`, `target`,
 * `from` and `to`; page with `before` and `limit`.
 */
export default new Action({
  name: 'ListAuditLogAction',
  description: 'List the team\'s audit log',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const page = await listAuditLog(teamId, {
      actor: request.get('actor'),
      action: request.get('action'),
      target: request.get('target'),
      from: request.get('from'),
      to: request.get('to'),
      before: request.get('before'),
      limit: request.get('limit'),
    })
    return response.json(page)
  },
})
