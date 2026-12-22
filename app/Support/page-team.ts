import type { StacksRequestContext } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { resolveMembershipForUser } from '@stacksjs/auth'

/**
 * The team the signed-in person is looking at, for a page being rendered (#101).
 *
 * The person comes from the request the server already authenticated, and the
 * team from the resolver the `team` middleware uses, so a page and the actions
 * it calls agree. Null for a visitor, for someone without a team, and in a
 * render without a request. The team only labels error reports, so a failed
 * lookup is logged and never costs anyone their page.
 */
export async function pageTeamId(context: StacksRequestContext | undefined): Promise<number | null> {
  const userId = (context?.auth().user as { id?: number | string } | null | undefined)?.id
  if (!context || !userId)
    return null

  try {
    const membership = await resolveMembershipForUser(userId, { cookies: { get: name => context.cookie(name) } })
    return membership?.teamId ?? null
  }
  catch (error) {
    log.warn(`[page-team] could not resolve the team of a dashboard page: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}
