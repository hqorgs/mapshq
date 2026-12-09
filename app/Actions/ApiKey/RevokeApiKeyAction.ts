import { Action } from '@stacksjs/actions/runtime'
import { revokeApiKey } from '@stacksjs/auth'
import { dispatch } from '@stacksjs/events'
import { response } from '@stacksjs/router'
import { findTeamKey } from '../../Support/apiKeys'
import { auditKey } from '../../Support/audit'
import { invalidateClientTokenParent } from '../../Support/clientTokens'
import { notifyReplicas } from '../../Support/replicaCache'

/**
 * Revoke a key (#70). It stops working at once in this process and within
 * `config.auth.apiKeys.cacheTtlSeconds` (30 s) in every other one.
 */
export default new Action({
  name: 'RevokeApiKeyAction',
  description: 'Revoke an API key',
  method: 'POST',

  async handle(request) {
    const { project, key } = await findTeamKey(request, String(request.getParam('project')), String(request.getParam('key')))
    if (key.revokedAt)
      return response.json({ data: { id: key.uuid, revoked: true } })
    await revokeApiKey(key.id)
    invalidateClientTokenParent(Number(key.id))
    void notifyReplicas({ keyIds: [Number(key.id)] })
    await auditKey('revoked', project, key)
    // Customer webhooks (#86) and the key managers' mail (#105) listen for this.
    dispatch('key:revoked', { teamId: Number(project.team_id), projectId: project.id, project: String(project.uuid), key: key.uuid, name: key.name, kind: key.kind, hint: key.hint })
    return response.json({ data: { id: key.uuid, revoked: true } })
  },
})
