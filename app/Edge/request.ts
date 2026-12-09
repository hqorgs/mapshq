/**
 * Which `/v1` requests the API edge Worker may answer from its cache, and in
 * what form it forwards them (#62, ADR 0011).
 *
 * Pure and free of framework imports, so the Worker (cloud/workers/api-edge.ts)
 * bundles it and the tests run it as is.
 *
 * A request is cacheable when its answer is the same for every caller whose
 * key passes the edge checks: the shared pipeline answer, before anything
 * per-project or per-caller is mixed in. So these always go to the origin:
 *
 * - `debug` (the ranking breakdown is for the playground and `debug` keys);
 * - `permanent` (filtered by storage licence and billed on its own meter);
 * - `proximity=ip` (the caller's own city);
 * - a repeated parameter (the origin reads only one of them, and which one
 *   is not the edge's business);
 * - a missing or empty `q`, or one longer than the origin accepts;
 * - a `proximity`, `lat` or `lng` that is not a plain decimal (the origin
 *   refuses it with the right error).
 *
 * The forwarded request is canonical: parameters sorted, `q` normalized as the
 * result cache normalizes it (app/Search/queryKey.ts), and the proximity point
 * rounded to 0.001° (~110 m). That is finer than the origin's own rounding
 * (0.01°, or 0.001° for points of interest), and the origin is given the
 * rounded point, so every request that shares a cache entry is answered for
 * exactly the same input. The key never goes in the forwarded URL: the Worker
 * sends it in the header.
 */

import { normalizeQuery, roundCoordinate } from '../Search/queryKey'

export type EdgeEndpoint = 'suggest' | 'search'

/** The paths the Worker caches, and the endpoint each one is. */
export const EDGE_PATHS: Readonly<Record<string, EdgeEndpoint>> = Object.freeze({
  '/v1/suggest': 'suggest',
  '/v1/search': 'search',
})

/** Longest `q` the edge caches; the origin refuses past 200 characters (ADR 0004). */
export const EDGE_MAX_QUERY = 200

/** The precision the edge rounds proximity to, in degrees. */
export const EDGE_PROXIMITY_STEP = 0.001

/** Parameters never part of the cache key: who is asking, not what. */
const CALLER_PARAMS = new Set(['key', 'session_token'])

/** Parameters whose presence alone sends the request to the origin. */
const ORIGIN_ONLY_PARAMS = ['debug', 'permanent', 'format', 'fields'] as const

const DECIMAL = /^-?\d{1,3}(?:\.\d{1,12})?$/

export type EdgePassReason =
  | 'method'
  | 'path'
  | 'repeated_param'
  | 'debug'
  | 'permanent'
  | 'format'
  | 'fields'
  | 'proximity_ip'
  | 'empty_query'
  | 'long_query'
  | 'invalid_point'

export type EdgeRequestPlan =
  | { cacheable: false, reason: EdgePassReason }
  | {
    cacheable: true
    endpoint: EdgeEndpoint
    /** The canonical query string sent to the origin, `session_token` included, `key` never. */
    forward: string
    /** The canonical query string the cache entry is keyed by: no `key`, no `session_token`. */
    cacheQuery: string
    /** True when the request names points of interest (`types=poi…` or `categories`). */
    asksForPois: boolean
  }

function formatCoordinate(raw: string): string | null {
  if (!DECIMAL.test(raw.trim()))
    return null
  return String(roundCoordinate(Number(raw.trim()), EDGE_PROXIMITY_STEP))
}

/**
 * Whether the Worker may answer `method url` from its cache, and if so the
 * canonical forms to forward and to key by.
 */
export function planEdgeRequest(method: string, url: URL): EdgeRequestPlan {
  if (method !== 'GET')
    return { cacheable: false, reason: 'method' }
  const endpoint = EDGE_PATHS[url.pathname]
  if (!endpoint)
    return { cacheable: false, reason: 'path' }

  const params = new Map<string, string>()
  for (const [name, value] of url.searchParams) {
    if (params.has(name))
      return { cacheable: false, reason: 'repeated_param' }
    params.set(name, value)
  }
  for (const name of ORIGIN_ONLY_PARAMS) {
    if (params.has(name))
      return { cacheable: false, reason: name }
  }

  const q = normalizeQuery(params.get('q') ?? '')
  if (!q)
    return { cacheable: false, reason: 'empty_query' }
  if (q.length > EDGE_MAX_QUERY)
    return { cacheable: false, reason: 'long_query' }
  params.set('q', q)

  const proximity = params.get('proximity')
  if (proximity !== undefined) {
    if (proximity.trim().toLowerCase() === 'ip')
      return { cacheable: false, reason: 'proximity_ip' }
    const parts = proximity.split(',')
    const lat = parts.length === 2 ? formatCoordinate(parts[0]!) : null
    const lng = parts.length === 2 ? formatCoordinate(parts[1]!) : null
    if (lat === null || lng === null)
      return { cacheable: false, reason: 'invalid_point' }
    params.set('proximity', `${lat},${lng}`)
  }
  for (const axis of ['lat', 'lng']) {
    const raw = params.get(axis)
    if (raw === undefined)
      continue
    const rounded = formatCoordinate(raw)
    if (rounded === null)
      return { cacheable: false, reason: 'invalid_point' }
    params.set(axis, rounded)
  }

  params.delete('key')
  const sorted = [...params].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const forward = new URLSearchParams(sorted).toString()
  const cacheQuery = new URLSearchParams(sorted.filter(([name]) => !CALLER_PARAMS.has(name))).toString()
  const types = (params.get('types') ?? '').toLowerCase().split(',').map(t => t.trim())
  const asksForPois = types.includes('poi') || Boolean(params.get('categories')?.trim())
  return { cacheable: true, endpoint, forward, cacheQuery, asksForPois }
}

/** Key prefixes, as `config.auth.apiKeys.prefixes` sets them. */
export const KEY_PREFIXES = Object.freeze({ publishable: 'mapshq_pk_', secret: 'mapshq_sk_' })

export interface EdgeKey {
  key: string
  /** Where it came from: the URL is allowed for publishable keys only. */
  from: 'header' | 'authorization' | 'query'
}

/**
 * The key a request carries, read the way the origin reads it
 * (`RequireMapsKey`, `apiKeyFromRequest`): `X-MapsHQ-Key`, then a
 * `Bearer` token with a MapsHQ prefix, then a publishable key in `?key=`.
 * Null when there is none the edge should act on; a secret key in the URL is
 * null too, and the origin refuses it.
 */
export function edgeKeyOf(headers: Headers, url: URL): EdgeKey | null {
  const header = headers.get('x-mapshq-key')?.trim()
  if (header)
    return { key: header, from: 'header' }
  const bearer = /^Bearer\s+(\S+)$/i.exec(headers.get('authorization') ?? '')?.[1]
  if (bearer && (bearer.startsWith(KEY_PREFIXES.publishable) || bearer.startsWith(KEY_PREFIXES.secret)))
    return { key: bearer, from: 'authorization' }
  const query = url.searchParams.getAll('key')
  if (query.length === 1 && query[0]!.startsWith(KEY_PREFIXES.publishable))
    return { key: query[0]!, from: 'query' }
  return null
}

/**
 * The origin a browser request came from, as the origin's key check reads it:
 * `Origin` (but not `null`), else the origin of `Referer`. Lower case.
 */
export function requestOriginOf(headers: Headers): string | null {
  const origin = headers.get('origin')
  if (origin !== null) {
    const normalized = origin.trim().toLowerCase()
    return normalized && normalized !== 'null' ? normalized : null
  }
  const referer = headers.get('referer')
  if (!referer)
    return null
  try {
    return new URL(referer).origin.toLowerCase()
  }
  catch {
    return null
  }
}

/**
 * Whether `origin` matches one of a key's allowed origins: exact, a
 * `https://*.example.com` subdomain wildcard, or `*`. The same rule as
 * `originAllowed` in `@stacksjs/auth`.
 */
export function edgeOriginAllowed(origin: string, allowed: readonly string[]): boolean {
  let parsed: URL
  try {
    parsed = new URL(origin)
  }
  catch {
    return false
  }
  return allowed.some((entry) => {
    const rule = entry.trim().toLowerCase().replace(/\/+$/, '')
    if (rule === '*')
      return true
    const wildcard = /^(https?):\/\/\*\.(.+)$/.exec(rule)
    if (wildcard)
      return parsed.protocol === `${wildcard[1]}:` && parsed.host.endsWith(`.${wildcard[2]}`)
    return parsed.origin === rule
  })
}

/** Whether a browser sent the request: the origin refuses a secret key from one. */
export function fromBrowser(headers: Headers): boolean {
  return headers.has('origin') || headers.has('sec-fetch-mode')
}

/** What the key store says about a key (app/Edge/keyStore.ts writes it). */
export interface EdgeKeyStatus {
  kind: 'publishable' | 'secret'
  /** Allowed origins of a publishable key; empty for a secret key. */
  origins: string[]
  /** The key's plan includes points of interest (#145). */
  poi: boolean
  /** When the key stops working, in Unix milliseconds. */
  expires?: number
}

/** The KV entry holding the release the API serves. Not a key hash, so never mistaken for a key. */
export const RELEASE_ENTRY = 'release'

/** The request header the Worker marks a replay with (a hit it already answered), and its value. */
export const EDGE_REPLAY_HEADER = 'X-MapsHQ-Edge'
export const EDGE_REPLAY_VALUE = 'replay'

/** The result count the Worker passes on a replay, for the request log. */
export const EDGE_RESULTS_HEADER = 'X-MapsHQ-Edge-Results'

/** The cache tag every cacheable answer carries for its release. */
export function releaseCacheTag(release: string): string {
  return `mapshq-release-${release}`
}
