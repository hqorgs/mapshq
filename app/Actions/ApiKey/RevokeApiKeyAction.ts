import { Action } from '@stacksjs/actions/runtime'
import { revokeApiKey } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { findTeamKey } from '../../Support/apiKeys'

/**
 * Revoke a key (#70). It stops working at once in this process and within
 * `config.auth.apiKeys.cacheTtlSeconds` (30 s) in every other one.
 */
export default new Action({
  name: 'RevokeApiKeyAction',
  description: 'Revoke an API key',
  method: 'POST',

  async handle(request) {
    const { key } = await findTeamKey(request, String(request.getParam('project')), String(request.getParam('key')))
    await revokeApiKey(key.id)
    return response.json({ data: { id: key.uuid, revoked: true } })
  },
})
