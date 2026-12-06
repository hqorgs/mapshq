import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { logActivity } from '@stacksjs/orm'
import { exportAuditLog } from '../../Audit/log'
import { requireTeamId } from '../../Support/projects'

/**
 * `GET /api/audit-log/export`: the current team's audit log as CSV (#125),
 * with the same `actor`, `action`, `target`, `from` and `to` filters as the
 * list. Owners and admins only (`audit.view`). Exporting is itself recorded.
 */
export default new Action({
  name: 'ExportAuditLogAction',
  description: 'Export the team\'s audit log as CSV',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const filters = {
      actor: request.get('actor'),
      action: request.get('action'),
      target: request.get('target'),
      from: request.get('from'),
      to: request.get('to'),
    }
    const { csv, rows } = await exportAuditLog(teamId, filters)
    await logActivity({
      type: 'audit_log.exported',
      description: 'Exported the audit log',
      subject: { type: 'Team', id: teamId },
      teamId,
      properties: { rows, filters: Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined && value !== null && value !== '')) },
    })
    const stamp = new Date().toISOString().slice(0, 10)
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="mapshq-audit-log-${stamp}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  },
})
