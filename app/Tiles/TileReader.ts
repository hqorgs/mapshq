import type { PreparedTile, TileAddress } from './FeatureQuery'
import { gunzipSync } from 'node:zlib'
import { LruCacheStore } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { decodeVectorTile } from 'ts-maps/mvt'
import { ApiError } from '../Support/ApiError'
import { prepareTile } from './FeatureQuery'
import { edgeTileDocument } from './tilejson'

/**
 * Reads planet tiles for tilequery (#168), through the tiles Worker on
 * tiles.mapshq.org, the same host and URLs a map loads.
 *
 * The archive lives in R2 behind the Worker (ADR 0005), which already reads
 * it with PMTiles range requests and keeps every tile in its edge cache, so
 * the API asks the Worker for `/{z}/{x}/{y}.pbf` and makes no request of its
 * own to the bucket. Only GETs are sent; nothing is written.
 *
 * The tile URL (it names the current build) and the zoom range come from the
 * Worker's own TileJSON (app/Tiles/tilejson.ts), so a new planet build is
 * picked up within a minute. Requests carry `tiles.query.key`, a publishable
 * key with the `tiles` scope that MapsHQ keeps for itself, in the key header;
 * the Worker counts those tiles against it, while the caller pays for the
 * tilequery request.
 *
 * Decoded tiles, with their geometry already read, are kept in a small
 * in-process LRU (`tiles.query.cache`), keyed by build and tile, so a busy
 * area is decoded once.
 */

export interface TileSource {
  /** The Worker's tile URL template, with `{z}`, `{x}` and `{y}`. */
  template: string
  minzoom: number
  maxzoom: number
}


const TIMEOUT_MS = 5_000
const EMPTY_TILE: PreparedTile = { layers: [], bytes: 64 }

let cache: LruCacheStore | undefined
const pending = new Map<string, Promise<PreparedTile>>()

function tileCache(): LruCacheStore {
  cache ??= new LruCacheStore({
    maxKeys: Number(config.mapshq.tiles.query.cache.tiles) || 256,
    maxBytes: Number(config.mapshq.tiles.query.cache.bytes) || 128 * 1024 * 1024,
    sizeOf: value => (value as PreparedTile).bytes,
    useClones: false,
  })
  return cache
}

/** Drop every kept tile (tests, or after the tiles origin changes). */
export function forgetQueryTiles(): void {
  cache = undefined
  pending.clear()
}

/** Hits, misses, evictions and the bytes kept by the decoded-tile cache. */
export function queryTileCacheStats(): ReturnType<LruCacheStore['getStats']> {
  return tileCache().getStats()
}

/** The key tilequery and static maps read tiles with; refuses with 503 when MapsHQ has none configured. */
export function tilequeryKey(): string {
  const key = String(config.mapshq.tiles.query.key || '')
  if (!key)
    throw new ApiError('unavailable', 'Map tiles are not configured on this server', { retryAfter: 300 })
  return key
}

export interface TileReaderOptions {
  fetch?: typeof fetch
}

/** The current archive's tile URL and zoom range, from the Worker's TileJSON. */
export async function tileSource(options: TileReaderOptions = {}): Promise<TileSource> {
  const document = await edgeTileDocument(tilequeryKey(), { fetch: options.fetch })
  // A TileJSON is only accepted with at least one tile URL (app/Tiles/tilejson.ts).
  const template = document.tiles[0] ?? ''
  const minzoom = Number(document.minzoom ?? 0)
  const maxzoom = Number(document.maxzoom ?? 14)
  return {
    template,
    minzoom: Number.isFinite(minzoom) ? minzoom : 0,
    maxzoom: Number.isFinite(maxzoom) ? maxzoom : 14,
  }
}

/** The zoom tilequery reads: `tiles.query.zoom` when set, otherwise the archive's most detailed, never outside its range. */
export function queryZoom(source: TileSource): number {
  const configured = Number(config.mapshq.tiles.query.zoom)
  const zoom = Number.isInteger(configured) && configured > 0 ? configured : source.maxzoom
  return Math.max(source.minzoom, Math.min(source.maxzoom, zoom))
}

/** One tile, decoded and prepared; a tile the archive does not have is empty. */
export async function readTile(source: TileSource, address: Pick<TileAddress, 'z' | 'fetchX' | 'y'>, options: TileReaderOptions = {}): Promise<PreparedTile> {
  const url = source.template
    .replace('{z}', String(address.z))
    .replace('{x}', String(address.fetchX))
    .replace('{y}', String(address.y))
  const store = tileCache()
  const kept = await store.get<PreparedTile>(url)
  if (kept)
    return kept

  let loading = pending.get(url)
  if (!loading) {
    loading = fetchTile(url, options.fetch ?? fetch)
      .then(async (tile) => {
        await store.set<PreparedTile>(url, tile)
        return tile
      })
      .finally(() => pending.delete(url))
    pending.set(url, loading)
  }
  return loading
}

async function fetchTile(url: string, fetcher: typeof fetch): Promise<PreparedTile> {
  const bytes = await fetchTileBytes(url, { fetch: fetcher })
  if (!bytes)
    return EMPTY_TILE
  try {
    return prepareTile(decodeVectorTile(bytes))
  }
  catch {
    throw new ApiError('unavailable', 'The tile service returned a tile that could not be decoded', { retryAfter: 30 })
  }
}

/**
 * One tile's bytes, unzipped, or null where the archive has none (open ocean
 * at high zoom, past the edge of the data). Refuses with 503 when the tile
 * could not be read. Static maps (#165) draw from these.
 */
export async function fetchTileBytes(url: string, options: TileReaderOptions & { signal?: AbortSignal } = {}): Promise<Uint8Array | null> {
  const header = config.auth.apiKeys?.header ?? 'X-MapsHQ-Key'
  const deadline = AbortSignal.timeout(TIMEOUT_MS)
  let response: Response
  let bytes: Uint8Array
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: 'GET',
      headers: { [header]: tilequeryKey(), Accept: 'application/x-protobuf' },
      signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
    })
    if (response.status === 204 || response.status === 404)
      return null
    if (response.status === 401 || response.status === 403)
      throw new ApiError('unavailable', `The tile service refused MapsHQ's own key (${response.status})`, { retryAfter: 60 })
    if (!response.ok)
      throw new ApiError('unavailable', `The tile service answered ${response.status}`, { retryAfter: 30 })
    bytes = new Uint8Array(await response.arrayBuffer())
  }
  catch (error) {
    if (error instanceof ApiError)
      throw error
    const reason = error instanceof Error && error.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000} s` : 'could not be reached'
    throw new ApiError('unavailable', `The tile service ${reason}`, { retryAfter: 30 })
  }

  // fetch undoes a `Content-Encoding: gzip`; a tile stored gzipped without one arrives as is.
  if (bytes.length >= 2 && bytes[0] === 0x1F && bytes[1] === 0x8B)
    bytes = new Uint8Array(gunzipSync(bytes))
  return bytes.length ? bytes : null
}
