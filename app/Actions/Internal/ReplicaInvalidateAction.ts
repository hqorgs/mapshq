import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { response } from '@stacksjs/router'
import { forgetResults } from '../../Search/ResultCache'
import {
  REPLICA_SECRET_HEADER,
  replicaKeyCache,
  verifyReplicaSecret,
} from '../../Support/replicaCache'

/**
 * `POST /api/internal/replica/invalidate` (#99): push-invalidation endpoint on
 * regional replicas (`eu-central-1`) so revoked/rotated API keys and updated
 * team entitlements take effect immediately instead of waiting for the 30 s
 * replica cache TTL.
 */
export default new Action({
  name: 'ReplicaInvalidateAction',
  description: 'Invalidate cached API keys and entitlements on a regional replica',
  method: 'POST',

  async handle(request) {
    const secret = config.mapshq.replica.secret
    if (!secret)
      return response.json({ error: 'Replica invalidation is not configured' }, 503)

    const provided = request.headers.get(REPLICA_SECRET_HEADER)
    if (!verifyReplicaSecret(provided, secret))
      return response.json({ error: 'Unauthorized replica invalidation request' }, 401)

    const rawKeys = request.get('keyIds')
    const rawTeams = request.get('teamIds')
    const clearAll = Boolean(request.get('clearAll'))

    const keyIds = Array.isArray(rawKeys)
      ? rawKeys.map(Number).filter(n => Number.isInteger(n) && n > 0)
      : []
    const teamIds = Array.isArray(rawTeams)
      ? rawTeams.map(Number).filter(n => Number.isInteger(n) && n > 0)
      : []

    const invalidated = replicaKeyCache.apply({ keyIds, teamIds, clearAll })
    if (clearAll)
      forgetResults()

    return response.json({
      ok: true,
      region: config.mapshq.replica.region || 'us-east-1',
      invalidated,
    }, 200)
  },
})
