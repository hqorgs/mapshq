import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { findTeamProject } from '../../Support/projects'

/**
 * Archive a project: the row and its usage history stay; the project stops
 * accepting changes. Disabling its API keys lands with the ApiKey model
 * (stacksjs/stacks#3555, #70).
 */
export default new Action({
  name: 'ArchiveProjectAction',
  description: 'Archive a project of the current team',
  method: 'POST',

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    if (!project.archivedAt)
      await project.update({ archivedAt: new Date().toISOString() })
    return response.json({ data: project })
  },
})
