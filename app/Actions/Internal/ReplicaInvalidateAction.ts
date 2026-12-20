import { Action } from '@stacksjs/actions/runtime'
import { clearApiKeyCache } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { invalidateEntitlements } from '@stacksjs/payments'
import { response } from '@stacksjs/router'
import { forgetResults } from '../../Search/ResultCache'
import { REPLICA_SECRET_HEADER, verifyReplicaSecret } from '../../Support/replicaCache'
import { clearTeamSuspensionCache, forgetTeamSuspension } from '../../Support/suspension'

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

    // Key checks are the framework's, cached for config.auth.apiKeys.cacheTtlSeconds
    // in this process; it forgets them all at once, so every key is checked
    // afresh once (the framework has no forget for one key). Entitlements and
    // suspensions go by team.
    if (clearAll || keyIds.length || teamIds.length)
      clearApiKeyCache()
    if (clearAll) {
      invalidateEntitlements()
      clearTeamSuspensionCache()
      forgetResults()
    }
    else {
      for (const id of teamIds) {
        invalidateEntitlements({ type: 'team', id })
        forgetTeamSuspension(id)
      }
    }
    const invalidated = { keys: keyIds.length, teams: teamIds.length, cleared: clearAll }

    return response.json({
      ok: true,
      region: config.mapshq.replica.region || 'us-east-1',
      invalidated,
    }, 200)
  },
})
