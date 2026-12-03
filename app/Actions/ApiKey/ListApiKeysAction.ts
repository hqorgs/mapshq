import { Action } from '@stacksjs/actions/runtime'
import { listApiKeys } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { presentKey, projectOwner } from '../../Support/apiKeys'
import { findTeamProject } from '../../Support/projects'

/** The keys of a project of the current team (#70): hints only, never a key. */
export default new Action({
  name: 'ListApiKeysAction',
  description: 'List the API keys of a project',
  method: 'GET',

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    const keys = await listApiKeys(projectOwner(project.id as number))
    return response.json({ data: keys.map(presentKey) })
  },
})
