import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import Project from '../../Models/Project'
import { requireTeamId } from '../../Support/projects'

/** List the current team's projects, newest first. Pass `?archived=1` to include archived projects. */
export default new Action({
  name: 'ListProjectsAction',
  description: 'List projects of the current team',
  method: 'GET',

  async handle(request) {
    const teamId = await requireTeamId(request as never)
    const includeArchived = ['1', 'true', 'yes'].includes(String(request.get('archived') ?? '').toLowerCase())
    const all = await Project.where('team_id', teamId).orderByDesc('id').get()
    const filtered = includeArchived ? all : all.filter((p: any) => !p.archivedAt && !p.archived_at)
    return response.json({ data: filtered })
  },
})
