import { Action } from '@stacksjs/actions/runtime'
import { listApiKeys, revokeApiKey } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { projectOwner } from '../../Support/apiKeys'
import { findTeamProject } from '../../Support/projects'

/**
 * Archive a project: the row and its usage history stay; the project stops
 * accepting changes and its API keys are revoked (#70).
 */
export default new Action({
  name: 'ArchiveProjectAction',
  description: 'Archive a project of the current team',
  method: 'POST',

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    if (!project.archivedAt)
      await project.update({ archivedAt: new Date().toISOString() })
    for (const key of await listApiKeys(projectOwner(project.id as number))) {
      if (!key.revokedAt) await revokeApiKey(key.id)
    }
    return response.json({ data: project })
  },
})
