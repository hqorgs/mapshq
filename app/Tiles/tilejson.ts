import { config } from '@stacksjs/config'
import { ApiError } from '../Support/ApiError'

/**
 * The TileJSON `GET /v1/tiles.json` hands out (ADR 0004, #161): the tiles
 * Worker's own document for `tiles.mapshq.org`, so the API never states its
 * own idea of the tiles. The Worker knows the current archive (its tile URLs
 * carry the build, `/planet/20261006/{z}/{x}/{y}.pbf`), the schema's vector
 * layers, and the MapsHQ name and attribution it presents on that host; all
 * of it passes through unchanged.
 *
 * The one change is the caller's key. Tile URLs get `?key=<publishable key>`,
 * as the Worker itself writes them for a TileJSON requested with `?key=`, so
 * a map library loads every tile with the key. The document is fetched with
 * the key in the `X-MapsHQ-Key` header instead, which the Worker answers with
 * the keyless, cacheable document; it is kept for the Worker's own `max-age`
 * and shared by every caller, so the API does not reach the edge per request.
 */

/** The Worker's TileJSON, as it served it. */
interface EdgeDocument {
  /** The parsed document; only `tiles` is ever rewritten, per caller. */
  document: Record<string, unknown> & { tiles: string[] }
  until: number
}

const DEFAULT_MAX_AGE_SECONDS = 60
const TIMEOUT_MS = 5_000

let kept: EdgeDocument | undefined
let pending: Promise<EdgeDocument> | undefined

/**
 * The planet build a tile URL names: `planet/20261006` from
 * `https://tiles.mapshq.org/planet/20261006/{z}/{x}/{y}.pbf`; empty when the
 * URL has no such path.
 */
export function tilesetOf(template: string): string {
  try {
    return new URL(template.replace(/\{[zxy]\}/g, '0')).pathname.replace(/^\/+/, '').split('/').slice(0, -3).join('/')
  }
  catch {
    return ''
  }
}

/** The build of the TileJSON kept from the Worker, if one is kept; asks the edge nothing. */
export function keptTileset(): string | undefined {
  return kept ? tilesetOf(kept.document.tiles[0] ?? '') || undefined : undefined
}

/** Forget the kept document (tests, or after the tiles origin changes). */
export function forgetEdgeTileJson(): void {
  kept = undefined
  pending = undefined
}

export interface EdgeTileJsonOptions {
  fetch?: typeof fetch
  now?: number
}

/**
 * The TileJSON for one caller: the Worker's document with `key` on every tile
 * URL. `key` must be a publishable key that may load tiles (the API's own key
 * check has passed); the Worker would refuse anything else.
 *
 * Throws `ApiError('unavailable')` when the Worker cannot be reached or does
 * not give a TileJSON, and when it does not know the key yet: a key reaches
 * the edge within about two minutes of being created or changed (#159).
 */
export async function edgeTileJson(key: string, options: EdgeTileJsonOptions = {}): Promise<Record<string, unknown>> {
  const document = await edgeTileDocument(key, options)
  const suffix = `key=${encodeURIComponent(key)}`
  return { ...document, tiles: document.tiles.map(url => `${url}${url.includes('?') ? '&' : '?'}${suffix}`) }
}

/**
 * The Worker's TileJSON exactly as it served it, shared by every caller
 * (the tile URLs carry no key). Tilequery (app/Tiles/TileReader.ts) reads
 * the current archive's tile URL and zoom range from it. Throws as
 * `edgeTileJson` does. Do not change the returned object.
 */
export async function edgeTileDocument(key: string, options: EdgeTileJsonOptions = {}): Promise<Readonly<EdgeDocument['document']>> {
  const now = options.now ?? Date.now()
  const edge = kept && kept.until > now ? kept : await fetchShared(key, options.fetch ?? fetch, now)
  return edge.document
}

/** One request to the edge at a time, whoever asks. */
function fetchShared(key: string, fetcher: typeof fetch, now: number): Promise<EdgeDocument> {
  pending ??= fetchEdge(key, fetcher, now)
    .then((edge) => {
      kept = edge
      return edge
    })
    .finally(() => {
      pending = undefined
    })
  return pending
}

async function fetchEdge(key: string, fetcher: typeof fetch, now: number): Promise<EdgeDocument> {
  const base = String(config.mapshq.tiles.baseUrl || 'https://tiles.mapshq.org').replace(/\/+$/, '')
  const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'

  let response: Response
  try {
    response = await fetcher(`${base}/tiles.json`, {
      headers: { [header]: key, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  }
  catch {
    throw new ApiError('unavailable', 'The tile service could not be reached', { retryAfter: 30 })
  }

  if (response.status === 401 || response.status === 403) {
    // The API accepted the key, so the edge has not heard of it yet.
    const code = await problemCode(response)
    if (code === 'invalid_key')
      throw new ApiError('unavailable', 'This key has not reached the tile service yet; it does within about two minutes of being created or changed', { retryAfter: 60 })
    throw new ApiError('unavailable', `The tile service refused the key (${code ?? response.status})`, { retryAfter: 60 })
  }
  if (!response.ok)
    throw new ApiError('unavailable', `The tile service answered ${response.status}`, { retryAfter: 30 })

  let document: unknown
  try {
    document = await response.json()
  }
  catch {
    throw new ApiError('unavailable', 'The tile service did not return a TileJSON document', { retryAfter: 30 })
  }
  if (!isTileJson(document))
    throw new ApiError('unavailable', 'The tile service did not return a TileJSON document', { retryAfter: 30 })

  return { document, until: now + maxAgeSeconds(response.headers.get('cache-control')) * 1000 }
}

function isTileJson(value: unknown): value is EdgeDocument['document'] {
  if (!value || typeof value !== 'object')
    return false
  const { tilejson, tiles } = value as { tilejson?: unknown, tiles?: unknown }
  return typeof tilejson === 'string' && Array.isArray(tiles) && tiles.length > 0 && tiles.every(url => typeof url === 'string' && url.length > 0)
}

/** How long the Worker lets its TileJSON be kept: `max-age`, or a minute; never when it says `no-store`. */
export function maxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl)
    return DEFAULT_MAX_AGE_SECONDS
  if (/(?:^|,)\s*(?:no-store|no-cache)\s*(?:,|$)/i.test(cacheControl))
    return 0
  const match = /(?:^|,)\s*max-age\s*=\s*(\d+)/i.exec(cacheControl)
  return match ? Math.min(Number(match[1]), 3600) : DEFAULT_MAX_AGE_SECONDS
}

async function problemCode(response: Response): Promise<string | undefined> {
  try {
    const body = await response.json() as { code?: unknown }
    return typeof body.code === 'string' ? body.code : undefined
  }
  catch {
    return undefined
  }
}
