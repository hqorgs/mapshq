/**
 * The origin's half of the API edge cache (#62, ADR 0011).
 *
 * `/v1/suggest` and `/v1/search` tell the edge Worker (cloud/workers/api-edge.ts)
 * which answers it may keep, with `CDN-Cache-Control: public, max-age=N` and a
 * `Cache-Tag` naming the release. Browsers still see `Cache-Control: private`:
 * only MapsHQ's own edge keeps an answer, and only after checking the key.
 *
 * An answer is kept only when it is the shared pipeline answer, the same for
 * every caller whose key the edge accepts: not degraded, not a debug answer,
 * without overlay places, not permanent, and not biased by the caller's own
 * address (`proximity=ip`, or the country looked up when `CF-IPCountry` is
 * absent).
 *
 * Every request the edge answers is replayed here with `X-MapsHQ-Edge:
 * replay`, through the same middleware as any request: the key, the region
 * and spend cap, the rate limit, quotas and metering, and enumeration
 * watching. The action then skips the search, records what billing needs (a
 * suggest session's unit), and answers 204: the 2xx is what bills it. A
 * refusal (401, 403, 429) tells the Worker to stop answering for the key.
 *
 * The header needs no secret: a replay returns no results, so a client that
 * sends one itself only pays for a request it gets nothing from.
 */

import { config } from '@stacksjs/config'
import { EDGE_REPLAY_HEADER, EDGE_REPLAY_VALUE, EDGE_RESULTS_HEADER, releaseCacheTag } from './request'

interface HeaderBag {
  headers: { get: (name: string) => string | null }
}

/** Whether this request is the edge replaying a request it already answered. */
export function isEdgeReplay(request: HeaderBag): boolean {
  return request.headers.get(EDGE_REPLAY_HEADER)?.trim().toLowerCase() === EDGE_REPLAY_VALUE
}

/** The number of results the edge answered a replayed request with, for the request log. */
export function replayResultCount(request: HeaderBag): number | undefined {
  const raw = request.headers.get(EDGE_RESULTS_HEADER)
  if (raw === null || !/^\d{1,4}$/.test(raw.trim()))
    return undefined
  return Number(raw.trim())
}

/** The status a replay is answered with; request stats count it as an edge hit (#62). */
export const EDGE_REPLAY_STATUS = 204

/** The answer to a replay: nothing, never stored. */
export function replayResponse(): Response {
  return new Response(null, { status: EDGE_REPLAY_STATUS, headers: { 'Cache-Control': 'no-store' } })
}

/**
 * Mark `headers` so the edge may keep the answer, when it may: `cacheable`
 * (the shared answer, see the module comment), a release to tag it with, and
 * an edge lifetime above zero.
 */
export function markEdgeCacheable(headers: Headers, cacheable: boolean, release: string | undefined): void {
  const seconds = Math.floor(Number(config.mapshq.edge.cacheSeconds) || 0)
  if (!cacheable || !release || seconds <= 0)
    return
  headers.set('CDN-Cache-Control', `public, max-age=${seconds}`)
  headers.set('Cache-Tag', releaseCacheTag(release))
}
