/**
 * The in-process result cache for `/v1/suggest` and `/v1/search` (#60).
 *
 * Short prefixes repeat across users all day ("main", "10 down", "rue de"),
 * so answers are kept in a bounded LRU (`@stacksjs/cache`'s `LruCacheStore`)
 * and a repeat never reaches the engine or Tier 2. Each API process keeps its
 * own; Cloudflare's edge cache (#62) sits in front of all of them.
 *
 * A cached answer must be the answer the pipeline would give, so the key holds
 * everything the pipeline reads, and the two inputs that are normalized for
 * the key are normalized before the pipeline sees them too:
 *
 * - `q` is trimmed, its whitespace runs collapsed and lower-cased. Every stage
 *   already ignores case and spacing (words are folded, postcodes compacted,
 *   coordinate and plus-code patterns are case-insensitive), so this only
 *   lets "Main St" and "main  st" share an entry.
 * - `proximity` is rounded to 0.01° (~1.1 km), the precision the Typesense
 *   sort already uses (`TypesenseStreetIndex`), so nearby callers share an
 *   entry and the ranking reads the same point the engine sorted by. A
 *   request that searches points of interest keeps 0.001° (~110 m): they are
 *   dense, and category search ranks them by distance alone (#151).
 *
 * The rest of the parameters (`bbox`, `countries` in the order given,
 * `types`, `language`, `limit`, the `CF-IPCountry` bias) and the endpoint and
 * release id are part of the key as they are. A release swap
 * (`setAddressStore`) empties the cache as well, so the old release's answers
 * do not sit in memory until they are evicted.
 *
 * Not cached: debug answers (they carry the ranking breakdown and are only for
 * the playground and `debug` keys), and degraded answers (Tier 2 timed out, so
 * the next request may well do better). Failures throw and are never stored.
 *
 * The cache sits inside the action, after key checks, limits and metering,
 * which run as middleware or after the answer is known: a hit is
 * authenticated, limited and billed exactly like a miss.
 */

import type { LruCacheStats } from '@stacksjs/cache'
import type { GeoParams } from './params'
import type { SuggestOutcome } from './suggest'
import { LruCacheStore } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { normalizeQuery, roundCoordinate } from './queryKey'

export { normalizeQuery }

export type CachedEndpoint = 'suggest' | 'search'

export interface ResultCacheConfig {
  /** Entries kept, at most; 0 turns the cache off. */
  maxEntries: number
  /** Estimated bytes kept, at most. */
  maxBytes: number
  ttlSeconds: number
  /** How often the counters are logged while there is traffic; 0 never. */
  logIntervalSeconds: number
}

/** What a request looks like once normalized: what the key is built from and what the pipeline is given. */
export interface CacheableQuery {
  q: string
  params: GeoParams
}

export interface CachedAnswer {
  outcome: SuggestOutcome
  /** `hit`, `miss`, or `bypass` when the cache was off or not asked. */
  cache: 'hit' | 'miss' | 'bypass'
  /** Time spent reading the cache, for `Server-Timing`. */
  lookupMs: number
}

export interface ResultCacheStats extends LruCacheStats {
  /** Hits over lookups since the process started (or the last `forgetResults`), 0 with none. */
  hitRate: number
  maxEntries: number
  maxBytes: number
}

/** The precision `proximity` is honoured to, in degrees (see the module comment). */
export const PROXIMITY_STEP = 0.01

/** The precision `proximity` is honoured to when the request searches points of interest. */
export const POI_PROXIMITY_STEP = 0.001

/** The request with `q` and `proximity` normalized, as the pipeline should run it. */
export function cacheableQuery(q: string, params: GeoParams): CacheableQuery {
  const out: GeoParams = { ...params }
  if (params.proximity) {
    const step = params.types?.includes('poi') ? POI_PROXIMITY_STEP : PROXIMITY_STEP
    out.proximity = { lat: roundCoordinate(params.proximity.lat, step), lng: roundCoordinate(params.proximity.lng, step) }
  }
  return { q: normalizeQuery(q), params: out }
}

/**
 * The cache key. Every field of `params` is included, in a fixed order, so a
 * parameter added to `GeoParams` later is keyed without touching this.
 */
export function resultCacheKey(endpoint: CachedEndpoint, query: CacheableQuery, release: string | undefined): string {
  const rec = query.params as unknown as Record<string, unknown>
  const keys = Object.keys(rec)
  if (keys.length > 1) keys.sort()
  const rel = release ?? ''
  let out = `${endpoint}\0${rel.length}:${rel}\0${query.q.length}:${query.q}`
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!
    const v = rec[k]
    if (v === undefined) continue
    out += `\0${k}:`
    const t = typeof v
    if (t === 'number') {
      out += `n${v}`
    }
    else if (t === 'string') {
      out += `s${(v as string).length}:${v}`
    }
    else if (t === 'boolean') {
      out += v ? 'b1' : 'b0'
    }
    else if (Array.isArray(v)) {
      out += `a${v.length}:`
      for (let j = 0; j < v.length; j++) {
        const item = v[j]
        if (typeof item === 'string') out += `${item.length}:${item},`
        else out += `${String(item)},`
      }
    }
    else if (k === 'proximity' && v !== null) {
      const p = v as { lat: number, lng: number }
      out += `p${p.lat},${p.lng}`
    }
    else {
      out += `j${JSON.stringify(v)}`
    }
  }
  return out
}

function settings(): ResultCacheConfig {
  const c = config.mapshq.suggest.resultCache
  return {
    maxEntries: Math.max(0, Math.floor(Number(c.maxEntries) || 0)),
    maxBytes: Math.max(0, Number(c.maxBytes) || 0),
    ttlSeconds: Math.max(0, Number(c.ttlSeconds) || 0),
    logIntervalSeconds: Math.max(0, Number(c.logIntervalSeconds) || 0),
  }
}

interface Entry {
  body: SuggestOutcome['body']
  release?: string
}

let store: LruCacheStore | undefined
let storeSettings: ResultCacheConfig | undefined
let logTimer: ReturnType<typeof setInterval> | undefined
let logged = { hits: 0, misses: 0 }
const pending = new Map<string, Promise<SuggestOutcome>>()

function cache(): LruCacheStore | undefined {
  const s = settings()
  if (!s.maxEntries)
    return undefined
  if (!store || storeSettings?.maxEntries !== s.maxEntries || storeSettings.maxBytes !== s.maxBytes || storeSettings.ttlSeconds !== s.ttlSeconds) {
    store = new LruCacheStore({
      maxKeys: s.maxEntries,
      ...(s.maxBytes ? { maxBytes: s.maxBytes } : {}),
      ...(s.ttlSeconds ? { stdTTL: s.ttlSeconds } : {}),
      // Entries are never changed after they are stored, and the actions
      // build new objects from them (`withIncludes`), so they are shared.
      useClones: false,
    })
    storeSettings = s
  }
  startLogging(s.logIntervalSeconds)
  return store
}

function startLogging(seconds: number): void {
  if (logTimer || !seconds)
    return
  logTimer = setInterval(() => {
    void logStats()
  }, seconds * 1000)
  logTimer.unref?.()
}

async function logStats(): Promise<void> {
  if (!store)
    return
  const stats = await resultCacheStats()
  const hits = stats.hits - logged.hits
  const misses = stats.misses - logged.misses
  logged = { hits: stats.hits, misses: stats.misses }
  if (!hits && !misses)
    return // nothing happened since the last line
  const rate = hits / (hits + misses)
  log.info(`[search] result cache: ${hits} hits, ${misses} misses (${(rate * 100).toFixed(1)}%) since last report; ${stats.keys} entries, ${Math.round(stats.vsize / 1024)} KiB, ${stats.evictions} evicted in total`)
}

/**
 * Answer `query` from the cache, or run `compute` (the pipeline) with the
 * normalized query and keep its answer. Identical misses that arrive together
 * share one run.
 *
 * `query` must already be normalized (`cacheableQuery`), so a hit and a miss
 * for the same key are the same answer. `bypass` skips the cache entirely
 * (debug requests).
 */
export async function cachedResults(
  endpoint: CachedEndpoint,
  query: CacheableQuery,
  release: string | undefined,
  compute: (query: CacheableQuery) => Promise<SuggestOutcome>,
  options: { bypass?: boolean } = {},
): Promise<CachedAnswer> {
  const lru = options.bypass ? undefined : cache()
  if (!lru)
    return { outcome: await compute(query), cache: 'bypass', lookupMs: 0 }

  const key = resultCacheKey(endpoint, query, release)
  const started = performance.now()
  const entry = await lru.get<Entry>(key)
  const lookupMs = performance.now() - started
  if (entry)
    return { outcome: { body: entry.body, timings: {}, degraded: false, ...(entry.release ? { release: entry.release } : {}) }, cache: 'hit', lookupMs }

  let run = pending.get(key)
  if (!run) {
    const owner = store
    run = compute(query).then(async (outcome) => {
      // Not kept: a degraded answer (Tier 2 may answer next time), or one
      // computed while the cache was emptied for a release swap.
      if (!outcome.degraded && store === owner)
        await lru.set<Entry>(key, { body: outcome.body, ...(outcome.release ? { release: outcome.release } : {}) })
      return outcome
    }).finally(() => {
      if (pending.get(key) === run)
        pending.delete(key)
    })
    pending.set(key, run)
  }
  return { outcome: await run, cache: 'miss', lookupMs }
}

/** The `Server-Timing` entry for the cache, or '' when it was not asked. */
export function cacheTiming(answer: Pick<CachedAnswer, 'cache' | 'lookupMs'>): string {
  return answer.cache === 'bypass' ? '' : `cache;desc=${answer.cache};dur=${answer.lookupMs.toFixed(1)}`
}

/** Counters and size, for the admin release view and the periodic log line. */
export async function resultCacheStats(): Promise<ResultCacheStats> {
  const s = settings()
  const stats = store ? await store.getStats() : { hits: 0, misses: 0, keys: 0, ksize: 0, vsize: 0, evictions: 0 }
  const lookups = stats.hits + stats.misses
  return { ...stats, hitRate: lookups ? stats.hits / lookups : 0, maxEntries: s.maxEntries, maxBytes: s.maxBytes }
}

/** Empty the cache and reset its counters: a release swap, `closeRuntime`, or a test. */
export function forgetResults(): void {
  store = undefined
  storeSettings = undefined
  logged = { hits: 0, misses: 0 }
  pending.clear()
}
