import { Action } from '@stacksjs/actions/runtime'
import { listApiKeys, revokeApiKey } from '@stacksjs/auth'
import { dispatch } from '@stacksjs/events'
import { response } from '@stacksjs/router'
import { projectOwner } from '../../Support/apiKeys'
import { auditKey } from '../../Support/audit'
import { evictProjectTeamCache, findTeamProject } from '../../Support/projects'
import { clearDefaultProject } from '../../Support/team-settings'

/**
 * Archive a project: the row and its usage history stay; the project stops
 * accepting changes and its API keys are revoked (#70). A project that was
 * the team's default stops being it (#125).
 */
export default new Action({
  name: 'ArchiveProjectAction',
  description: 'Archive a project of the current team',
  method: 'POST',

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    if (!project.archivedAt)
      await project.update({ archivedAt: new Date().toISOString() })
    evictProjectTeamCache(Number(project.id))
    await clearDefaultProject(Number(project.team_id), Number(project.id))
    for (const key of await listApiKeys(projectOwner(project.id as number))) {
      if (!key.revokedAt) {
        await revokeApiKey(key.id)
        await auditKey('revoked', project, key, { properties: { reason: 'project_archived' } })
        dispatch('key:revoked', { teamId: Number(project.team_id), projectId: project.id, project: String(project.uuid), key: key.uuid, name: key.name, kind: key.kind })
      }
    }
    return response.json({ data: project })
  },
})
