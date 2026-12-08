import type { TeamAuthRequest } from '@stacksjs/auth'
import { Action } from '@stacksjs/actions/runtime'
import { logActivity } from '@stacksjs/orm'
import { requireTeamId } from '../../Support/projects'
import { teamExport } from '../../Support/team-export'

/**
 * `GET /api/team/export` (#112): everything MapsHQ holds for the current
 * team as one JSON file: the team and its people, projects and key
 * metadata, usage, billing records, webhooks, the audit log and the team's
 * content (app/Support/team-export.ts). No secrets. Owners and admins only
 * (`data.export`); each export is itself recorded in the audit log.
 */
export default new Action({
  name: 'ExportTeamDataAction',
  description: 'Download all of the current team\'s data as JSON',
  method: 'GET',

  responses: {
    200: { description: 'A `mapshq.team-export` JSON document, as an attachment' },
  },

  async handle(request) {
    const teamId = await requireTeamId(request as unknown as TeamAuthRequest)
    const data = await teamExport(teamId)
    await logActivity({
      type: 'team.exported',
      description: 'Exported the team\'s data',
      subject: { type: 'Team', id: teamId },
      teamId,
      properties: { projects: data.projects.length, members: data.members.length },
    })
    const stamp = data.generatedAt.slice(0, 10)
    return new Response(`${JSON.stringify(data, null, 2)}\n`, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="mapshq-team-${teamId}-${stamp}.json"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  },
})
