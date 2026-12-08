/**
 * The funnel's last step (#103): the first time any of a team's keys gets a
 * successful answer from `/v1`. Recorded once on the team
 * (`teams.first_request_at`) by a conditional update, so concurrent requests
 * on several processes still record it, and send `first_request`, exactly
 * once. Playground calls (#124) are a team member trying the API from the
 * dashboard, not an integration making its first call, so they do not count.
 */

import type { EndpointMeter } from '../Billing/meter'
import type { UsageSource } from '../Models/UsageDaily'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { trackProductEvent } from './events'

/** Teams this process knows have made their first request: they cost no further query. */
const known = new Set<number>()
const KNOWN_LIMIT = 100_000

/** Forget what this process knows. For tests. */
export function resetFirstRequests(): void {
  known.clear()
}

/**
 * Note an answered metered request. Returns whether it was the team's first,
 * in which case `first_request` was sent. Never throws: it runs after the
 * answer has gone.
 */
export async function noteFirstRequest(request: { teamId: number, endpoint: EndpointMeter, status: number, source: UsageSource }): Promise<boolean> {
  const { teamId, endpoint, status, source } = request
  if (source !== 'api' || status >= 400 || known.has(teamId))
    return false
  if (known.size >= KNOWN_LIMIT)
    known.clear()
  known.add(teamId)
  try {
    const result = await db.updateTable('teams')
      .set({ first_request_at: new Date().toISOString() } as never)
      .where('id', '=', teamId)
      .where('first_request_at', 'is', null)
      .executeTakeFirst()
    if (Number((result as { numUpdatedRows?: bigint | number } | undefined)?.numUpdatedRows ?? 0) !== 1)
      return false
  }
  catch (error) {
    known.delete(teamId)
    log.debug(`[analytics] could not record team ${teamId}'s first request: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
  await trackProductEvent('first_request', { endpoint })
  return true
}
