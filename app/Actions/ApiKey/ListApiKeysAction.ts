import { Action } from '@stacksjs/actions/runtime'
import { listApiKeys } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { keyUsageTrend } from '../../Billing/usage'
import { presentKey, projectOwner } from '../../Support/apiKeys'
import { findTeamProject } from '../../Support/projects'

/**
 * The keys of a project of the current team (#70): hints only, never a key.
 * Each carries `usage_14d`, its units per day over the last 14 days, oldest
 * first, for the sparkline beside it (#122).
 */
export default new Action({
  name: 'ListApiKeysAction',
  description: 'List the API keys of a project',
  method: 'GET',

  async handle(request) {
    const project = await findTeamProject(request, String(request.getParam('project')))
    const keys = await listApiKeys(projectOwner(project.id as number))
    const trend = await keyUsageTrend(Number(project.team_id), Number(project.id))
    const none = Array.from({ length: 14 }, () => 0)
    return response.json({ data: keys.map(key => ({ ...presentKey(key), usage_14d: trend.get(Number(key.id)) ?? none })) })
  },
})
