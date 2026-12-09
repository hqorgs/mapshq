import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { response } from '@stacksjs/router'
import { entitlementsFor } from '../../Billing/entitlements'
import { usageCounter } from '../../Billing/meter'
import { sanitizeRequestId, signSupportIdentity } from '../../Support/supportIdentity'

/**
 * Signs the current user and team context for HQ.support (#108).
 * Never exposes API keys, hashes, or billing secrets.
 */
export default new Action({
  name: 'SignIdentityAction',
  description: 'Return signed customer identity payload for HQ.support widget (#108)',
  method: 'GET',

  async handle(request: RequestInstance) {
    const req = request as RequestInstance & { user?: () => Promise<{ id?: number, email?: string, name?: string } | null> }
    const user = typeof req.user === 'function' ? await req.user() : null
    const teamId = await resolveAuthenticatedTeamId(request as never)
    if (!user?.id || !teamId)
      return response.json({ error: 'Unauthenticated' }, 401)

    const support = config.services?.supporthq
    const secret = support?.key || ''
    const lastErrorRequestId = sanitizeRequestId(request.get('request_id'))

    const entitlements = await entitlementsFor(teamId)
    const [sessions, requests] = await Promise.all([
      usageCounter.read(teamId, 'sessions').catch(() => 0),
      usageCounter.read(teamId, 'requests').catch(() => 0),
    ])
    const usageMonth = Number(sessions || 0) + Number(requests || 0)

    const identity = {
      userId: String(user.id),
      email: String(user.email ?? ''),
      name: String(user.name ?? ''),
      teamId: String(teamId),
      plan: entitlements.plan,
      usageMonth,
      ...(lastErrorRequestId ? { lastErrorRequestId } : {}),
      issuedAt: Math.floor(Date.now() / 1000),
    }

    const enabled = Boolean(support?.enabled && secret)
    const signature = enabled ? signSupportIdentity(identity, secret) : null

    return response.json({
      data: {
        enabled,
        url: support?.url || 'https://hq.support',
        loaderUrl: support?.messenger?.loaderUrl || 'https://hq.support/support.js',
        project: support?.project || null,
        emailFallback: 'support@mapshq.org',
        identity,
        signature,
      },
    })
  },
})
