/**
 * The API edge cache: a Cloudflare Worker in front of `/v1/suggest` and
 * `/v1/search` on api.mapshq.org (#62, ADR 0011).
 *
 * Typeahead repeats itself across callers all day ("main", "10 down", "rue
 * de"), and every repeat the origin answers costs a round trip to one box in
 * us-east-1. This Worker answers repeats from Cloudflare's cache in the
 * caller's own data centre, and still leaves every decision about keys,
 * limits and billing to the origin:
 *
 * 1. A request it cannot cache (app/Edge/request.ts `planEdgeRequest`), or
 *    whose key the key store does not list (app/Edge/keyStore.ts), goes to the
 *    origin untouched.
 * 2. Otherwise it makes the checks the origin makes up front: the key is
 *    listed and not expired; a publishable key is used from one of its
 *    origins; a secret key is not used from a browser; a request for points of
 *    interest comes from a plan that has them.
 * 3. It looks the answer up under a key made of the canonical query, the live
 *    release (from the key store), the caller's country (`CF-IPCountry`, a
 *    soft ranking bias) and whether the plan includes points of interest
 *    (they change the default result types).
 * 4. On a hit it answers at once, then replays the request to the origin
 *    (`X-MapsHQ-Edge: replay`) without waiting. The origin runs the key check,
 *    region and spend cap, rate limit, quota and metering, bills the request,
 *    and answers 204 (app/Edge/origin.ts). If it refuses (401, 402, 403, 429)
 *    the Worker stops answering for that key in this isolate until the
 *    refusal's `Retry-After` (a minute without one), so the caller gets the
 *    origin's own refusal from then on.
 * 5. On a miss it forwards the canonical request and keeps the answer when the
 *    origin marked it as shared (`CDN-Cache-Control`), it sets no cookie, and
 *    it came from the release the key store names.
 *
 * Bindings: `MAPSHQ_API_KEYS`, the KV namespace app/Edge/keyStore.ts
 * publishes to. Without it every request goes to the origin. Requests the
 * Worker sends to its own zone pass Cloudflare's transform rules like any
 * other, so the origin-verification header (#93) is added for them too.
 */

import type { EdgeKeyStatus } from '../../app/Edge/request'
import {
  EDGE_REPLAY_HEADER,
  EDGE_REPLAY_VALUE,
  EDGE_RESULTS_HEADER,
  edgeKeyOf,
  edgeOriginAllowed,
  fromBrowser,
  planEdgeRequest,
  RELEASE_ENTRY,
  requestOriginOf,
} from '../../app/Edge/request'

/** The part of a Workers KV binding the Worker uses. */
export interface KvNamespaceLike {
  get: (key: string, options?: { type?: 'text', cacheTtl?: number }) => Promise<string | null>
}

/** The part of the Cache API the Worker uses (`caches.default`). */
export interface EdgeCacheLike {
  match: (request: Request) => Promise<Response | undefined>
  put: (request: Request, response: Response) => Promise<void>
}

export interface ExecutionContextLike {
  waitUntil: (promise: Promise<unknown>) => void
}

export interface ApiEdgeEnv {
  MAPSHQ_API_KEYS?: KvNamespaceLike
}

export interface ApiEdgeOptions {
  /** The cache; `caches.default` otherwise. */
  cache?: () => EdgeCacheLike
  /** Requests to the origin; the global `fetch` otherwise. */
  fetch?: (request: Request) => Promise<Response>
  /** The clock, in Unix milliseconds. */
  now?: () => number
}

/** How long an isolate remembers a key's status or the release, and how long KV may cache them. */
const MEMORY_MS = 60_000
/** Most key statuses one isolate remembers. */
const MAX_REMEMBERED = 10_000
/** How long a refused key is left to the origin when the refusal names no `Retry-After`. */
const BLOCK_MS = 60_000
/** The longest a refusal's `Retry-After` is honoured for. */
const MAX_BLOCK_MS = 3_600_000
/** What a browser may keep an edge answer for, as the origin tells it (`private, max-age=60`). */
const BROWSER_CACHE_CONTROL = 'private, max-age=60'
/** Statuses a replay answers with when the origin refuses the key. */
const REFUSALS = new Set([401, 402, 403, 429])
/** Headers of the origin's answer worth keeping with it. */
const KEPT_HEADERS = [
  'content-type',
  'x-mapshq-release',
  'x-mapshq-storage',
  'x-mapshq-region',
  'access-control-allow-origin',
  'access-control-expose-headers',
  'vary',
  'cache-tag',
] as const
/** Where the stored result count is kept on a cached answer; never sent to callers. */
const STORED_RESULTS = 'x-mapshq-edge-results'

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

/** `max-age` of a `CDN-Cache-Control` value, or 0 when there is none. */
export function cdnMaxAge(value: string | null): number {
  if (!value || /(?:^|,)\s*(?:no-store|private)\s*(?:,|$)/i.test(value))
    return 0
  const match = /(?:^|,)\s*(?:s-maxage|max-age)=(\d+)/i.exec(value)
  return match ? Number(match[1]) : 0
}

function retryAfterMs(value: string | null): number {
  if (value && /^\d+$/.test(value.trim()))
    return Math.min(MAX_BLOCK_MS, Math.max(1000, Number(value.trim()) * 1000))
  return BLOCK_MS
}

function parseStatus(raw: string | null): EdgeKeyStatus | null {
  if (!raw)
    return null
  try {
    const value = JSON.parse(raw) as Partial<EdgeKeyStatus>
    if ((value.kind !== 'publishable' && value.kind !== 'secret') || !Array.isArray(value.origins))
      return null
    return {
      kind: value.kind,
      origins: value.origins.map(String),
      poi: value.poi === true,
      ...(typeof value.expires === 'number' ? { expires: value.expires } : {}),
    }
  }
  catch {
    return null
  }
}

function resultCount(body: ArrayBuffer): number | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as { results?: unknown }
    return Array.isArray(parsed.results) ? parsed.results.length : null
  }
  catch {
    return null
  }
}

/** The Worker, with its cache, fetch and clock injectable for tests. */
export function createApiEdge(options: ApiEdgeOptions = {}) {
  const cacheOf = options.cache ?? (() => (globalThis as unknown as { caches: { default: EdgeCacheLike } }).caches.default)
  const send = options.fetch ?? ((request: Request) => fetch(request))
  const now = options.now ?? (() => Date.now())

  const statuses = new Map<string, { status: EdgeKeyStatus | null, until: number }>()
  const blocked = new Map<string, number>()
  let release: { value: string | null, until: number } | undefined

  async function keyStatus(kv: KvNamespaceLike, hash: string): Promise<EdgeKeyStatus | null> {
    const remembered = statuses.get(hash)
    if (remembered && remembered.until > now())
      return remembered.status
    const status = parseStatus(await kv.get(hash, { type: 'text', cacheTtl: MEMORY_MS / 1000 }))
    if (statuses.size >= MAX_REMEMBERED)
      statuses.delete(statuses.keys().next().value!)
    statuses.set(hash, { status, until: now() + MEMORY_MS })
    return status
  }

  async function liveRelease(kv: KvNamespaceLike): Promise<string | null> {
    if (release && release.until > now())
      return release.value
    const value = (await kv.get(RELEASE_ENTRY, { type: 'text', cacheTtl: MEMORY_MS / 1000 }))?.trim() || null
    release = { value, until: now() + MEMORY_MS }
    return value
  }

  function isBlocked(hash: string): boolean {
    const until = blocked.get(hash)
    if (until === undefined)
      return false
    if (until > now())
      return true
    blocked.delete(hash)
    return false
  }

  /** Replay a request the edge answered, so the origin checks, limits and bills it. */
  async function replay(url: string, headers: Headers, results: string | null, hash: string): Promise<void> {
    const replayHeaders = new Headers(headers)
    replayHeaders.set(EDGE_REPLAY_HEADER, EDGE_REPLAY_VALUE)
    if (results !== null)
      replayHeaders.set(EDGE_RESULTS_HEADER, results)
    try {
      const response = await send(new Request(url, { method: 'GET', headers: replayHeaders }))
      if (REFUSALS.has(response.status)) {
        blocked.set(hash, now() + retryAfterMs(response.headers.get('retry-after')))
        // A key the origin no longer knows is looked up afresh once the block ends.
        if (response.status === 401)
          statuses.delete(hash)
      }
      await response.body?.cancel()
    }
    catch {
      // The origin could not be reached: the answer was served, and the next
      // request's replay tries again. Nothing to do from here.
    }
  }

  return {
    async fetch(request: Request, env: ApiEdgeEnv, ctx: ExecutionContextLike): Promise<Response> {
      const url = new URL(request.url)
      const plan = planEdgeRequest(request.method, url)
      const kv = env.MAPSHQ_API_KEYS
      if (!plan.cacheable || !kv)
        return send(request)

      const found = edgeKeyOf(request.headers, url)
      if (!found)
        return send(request)
      const hash = await sha256(found.key)
      if (isBlocked(hash))
        return send(request)

      const [status, live] = await Promise.all([keyStatus(kv, hash), liveRelease(kv)])
      if (!status || !live || (status.expires !== undefined && status.expires <= now()))
        return send(request)
      if (status.kind === 'secret' && fromBrowser(request.headers))
        return send(request)
      if (status.kind === 'publishable') {
        const origin = requestOriginOf(request.headers)
        if (!origin || !edgeOriginAllowed(origin, status.origins))
          return send(request)
      }
      if (plan.asksForPois && !status.poi)
        return send(request)

      const country = (request.headers.get('cf-ipcountry') ?? (request as { cf?: { country?: string } }).cf?.country ?? '').trim().toUpperCase() || 'XX'
      const cacheKey = new Request(`${url.origin}/__edge-cache/${plan.endpoint}?${new URLSearchParams([['release', live], ['country', country], ['poi', status.poi ? '1' : '0']]).toString()}&${plan.cacheQuery}`)

      // What the origin is sent, on a miss and on a replay: the canonical URL,
      // the key in its header, and one request id for both.
      const forwardUrl = `${url.origin}${url.pathname}?${plan.forward}`
      const headers = new Headers(request.headers)
      if (found.from === 'query')
        headers.set('X-MapsHQ-Key', found.key)
      if (!headers.get('x-request-id'))
        headers.set('X-Request-Id', crypto.randomUUID())

      const cache = cacheOf()
      const hit = await cache.match(cacheKey)
      if (hit) {
        const answer = new Headers()
        for (const name of KEPT_HEADERS) {
          const value = hit.headers.get(name)
          if (value !== null && name !== 'cache-tag')
            answer.set(name, value)
        }
        answer.set('Cache-Control', BROWSER_CACHE_CONTROL)
        answer.set('X-MapsHQ-Cache', 'edge')
        answer.set('X-Request-Id', headers.get('x-request-id')!)
        ctx.waitUntil(replay(forwardUrl, headers, hit.headers.get(STORED_RESULTS), hash))
        return new Response(hit.body, { status: 200, headers: answer })
      }

      const response = await send(new Request(forwardUrl, { method: 'GET', headers }))
      const maxAge = cdnMaxAge(response.headers.get('cdn-cache-control'))
      const storable = response.status === 200
        && maxAge > 0
        && !response.headers.has('set-cookie')
        && response.headers.get('x-mapshq-release') === live
      const answer = new Headers(response.headers)
      answer.delete('cdn-cache-control')
      answer.delete('cache-tag')
      answer.set('X-MapsHQ-Cache', 'miss')
      if (!storable)
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers: answer })

      const body = await response.arrayBuffer()
      const count = resultCount(body)
      if (count !== null) {
        const stored = new Headers()
        for (const name of KEPT_HEADERS) {
          const value = response.headers.get(name)
          if (value !== null)
            stored.set(name, value)
        }
        stored.set('Cache-Control', `public, max-age=${maxAge}`)
        stored.set(STORED_RESULTS, String(count))
        ctx.waitUntil(cache.put(cacheKey, new Response(body, { status: 200, headers: stored })).catch(() => {}))
      }
      return new Response(body, { status: response.status, statusText: response.statusText, headers: answer })
    },
  }
}

export default createApiEdge()
