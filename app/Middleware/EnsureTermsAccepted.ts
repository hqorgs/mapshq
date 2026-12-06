import type { TeamAuthRequest } from '@stacksjs/auth'
import { resolveAuthenticatedTeamId } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { Middleware } from '@stacksjs/router'
import { termsStatus } from '../Legal/terms'
import Team from '../Models/Team'

/** Bounded LRU cache of teams that have accepted the active terms version (30s TTL). */
const acceptedCache = new Map<string, number>()
const ACCEPTED_TTL_MS = 30_000
const MAX_ACCEPTED_CACHE = 5_000

export function forgetTermsAccepted(teamId?: number): void {
  if (teamId === undefined) {
    acceptedCache.clear()
    return
  }
  const prefix = `${teamId}:`
  for (const k of acceptedCache.keys()) {
    if (k.startsWith(prefix)) acceptedCache.delete(k)
  }
}

/**
 * Re-acceptance of the terms of service (#87).
 *
 * After `auth` and `team`: when the current team has not accepted the version
 * in `legal.termsVersion` (config/mapshq.ts), a page request is redirected to
 * /legal/accept, which shows the terms and comes back here once accepted, and
 * any other request is refused with 403 and `code: terms_not_accepted`, which
 * the dashboard turns into the same prompt.
 *
 * It is for the signed-in dashboard and account API only. The public `/v1`
 * API is authenticated by key, not session, and is never gated by it: an
 * integration in production must not stop because terms changed.
 *
 * Usage: `route.group({ middleware: ['auth', 'team', 'terms'] }, ...)` or
 * `definePageMeta({ middleware: ['auth', 'terms'] })`.
 */
export default new Middleware({
  name: 'EnsureTermsAccepted',
  priority: 4,

  async handle(request) {
    const teamId = await resolveAuthenticatedTeamId(request as unknown as TeamAuthRequest)
    if (!teamId)
      return

    const version = config.mapshq.legal.termsVersion
    const cacheKey = `${teamId}:${version}`
    // Cache accepted teams in production only; test runs reuse team ids across `refreshDatabase()`.
    const cacheEnabled = config.app.env === 'production'
    const now = Date.now()
    if (cacheEnabled) {
      const cachedUntil = acceptedCache.get(cacheKey)
      if (cachedUntil !== undefined && cachedUntil > now) {
        acceptedCache.delete(cacheKey)
        acceptedCache.set(cacheKey, cachedUntil)
        return
      }
    }

    const team = await Team.find(teamId)
    const status = termsStatus((team ?? {}) as never)
    if (!status.required) {
      if (cacheEnabled) {
        acceptedCache.delete(cacheKey)
        acceptedCache.set(cacheKey, now + ACCEPTED_TTL_MS)
        if (acceptedCache.size > MAX_ACCEPTED_CACHE)
          acceptedCache.delete(acceptedCache.keys().next().value!)
      }
      return
    }

    const url = new URL(request.url)
    const accept = request.headers.get('accept') ?? ''
    if (request.method === 'GET' && accept.includes('text/html')) {
      const next = `${url.pathname}${url.search}`
      throw new Response(null, { status: 303, headers: { Location: `/legal/accept?return=${encodeURIComponent(next)}` } })
    }

    // A Response rather than an HttpError, because the error renderer keeps only
    // the message and the client needs the code to show the prompt.
    throw Response.json({
      code: 'terms_not_accepted',
      message: `Your team must accept the terms of service (version ${status.current}) to continue.`,
      current: status.current,
      accepted: status.accepted,
      accept_url: '/legal/accept',
    }, { status: 403 })
  },
})
