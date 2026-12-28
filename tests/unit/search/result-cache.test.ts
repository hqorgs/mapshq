import type { GeoParams } from '../../../app/Search/params'
import type { CacheableQuery } from '../../../app/Search/ResultCache'
import type { SuggestOutcome } from '../../../app/Search/suggest'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { cacheableQuery, cachedResults, cacheTiming, forgetResults, normalizeQuery, resultCacheKey, resultCacheStats } from '../../../app/Search/ResultCache'
import { setAddressStore } from '../../../app/Search/runtime'

const saved = { ...config.mapshq.suggest.resultCache }

beforeEach(() => {
  Object.assign(config.mapshq.suggest.resultCache, { maxEntries: 100, maxBytes: 1024 * 1024, ttlSeconds: 300, logIntervalSeconds: 0 })
  forgetResults()
})
afterEach(() => {
  Object.assign(config.mapshq.suggest.resultCache, saved)
  forgetResults()
})

const base: GeoParams = { limit: 5 }

/** A pipeline stand-in that counts its runs and answers with the query it was given. */
function pipeline(over: Partial<SuggestOutcome> = {}) {
  const seen: CacheableQuery[] = []
  const compute = async (query: CacheableQuery): Promise<SuggestOutcome> => {
    seen.push(query)
    return { body: { results: [{ text: query.q } as never], attribution: 'credit' }, timings: { tier1: 1 }, degraded: false, release: 'r1', ...over }
  }
  return { seen, compute }
}

describe('normalizeQuery', () => {
  it('has a comma for a line break (#440)', () => {
    for (const q of ['Hauptstr. 5\n50667 Köln', 'Hauptstr. 5,\r\n50667 Köln\n', '\nHauptstr. 5 \n\n 50667 Köln'])
      expect(normalizeQuery(q)).toBe('hauptstr. 5, 50667 köln')
  })

  it('trims, collapses whitespace and lower-cases', () => {
    expect(normalizeQuery('  Main   St\t ')).toBe('main st')
    expect(normalizeQuery('10 DOWNING st')).toBe('10 downing st')
    expect(normalizeQuery('Hauptstraße 12')).toBe('hauptstraße 12')
  })

  it('keeps the punctuation the tokenizer reads (commas, #, +)', () => {
    expect(normalizeQuery('12 Main St, Springfield')).toBe('12 main st, springfield')
    expect(normalizeQuery('8FVC9G8F+6X')).toBe('8fvc9g8f+6x')
    expect(normalizeQuery('#4 main')).toBe('#4 main')
  })
})

describe('cacheableQuery', () => {
  it('rounds proximity to 0.01 degrees without float noise', () => {
    const { params } = cacheableQuery('x', { ...base, proximity: { lat: 38.89768, lng: -77.03652 } })
    expect(params.proximity).toEqual({ lat: 38.9, lng: -77.04 })
    expect(cacheableQuery('x', { ...base, proximity: { lat: 0.3, lng: 0.1 + 0.2 } }).params.proximity).toEqual({ lat: 0.3, lng: 0.3 })
  })

  it('keeps 0.001 degrees when the request searches points of interest (#151)', () => {
    expect(cacheableQuery('pharmacy', { ...base, types: ['poi'], proximity: { lat: 38.89768, lng: -77.03652 } }).params.proximity).toEqual({ lat: 38.898, lng: -77.037 })
    expect(cacheableQuery('x', { ...base, types: ['address', 'poi'], proximity: { lat: 0.1 + 0.2, lng: 1.0006 } }).params.proximity).toEqual({ lat: 0.3, lng: 1.001 })
  })

  it('leaves the other parameters as they are and does not change its input', () => {
    const params: GeoParams = { ...base, countries: ['FR', 'DE'], bbox: [1, 2, 3, 4], types: ['street'], language: 'fr', biasCountry: 'FR', proximity: { lat: 1.234, lng: 5.678 } }
    const out = cacheableQuery('Rue', params)
    expect(out).toEqual({ q: 'rue', params: { ...params, proximity: { lat: 1.23, lng: 5.68 } } })
    expect(params.proximity).toEqual({ lat: 1.234, lng: 5.678 })
  })
})

describe('resultCacheKey', () => {
  const key = (q: string, params: GeoParams, endpoint: 'suggest' | 'search' = 'suggest', release: string | null = 'r1') =>
    resultCacheKey(endpoint, cacheableQuery(q, params), release ?? undefined)

  it('is shared by spellings and nearby points the pipeline treats alike', () => {
    expect(key('Main  St', base)).toBe(key('main st', base))
    expect(key('main', { ...base, proximity: { lat: 38.8971, lng: -77.0362 } })).toBe(key('main', { ...base, proximity: { lat: 38.9024, lng: -77.0398 } }))
  })

  it('does not depend on the order parameters were set in', () => {
    expect(key('main', { limit: 5, countries: ['US'], language: 'en' })).toBe(key('main', { language: 'en', countries: ['US'], limit: 5 }))
  })

  it('differs by endpoint, release and every parameter', () => {
    const k = key('main', base)
    const variants = [
      key('main', base, 'search'),
      key('main', base, 'suggest', 'r2'),
      key('main', base, 'suggest', null),
      key('main st', base),
      key('main', { ...base, limit: 6 }),
      key('main', { ...base, countries: ['US'] }),
      key('main', { ...base, countries: ['US', 'CA'] }),
      key('main', { ...base, countries: ['CA', 'US'] }),
      key('main', { ...base, proximity: { lat: 38.9, lng: -77.04 } }),
      key('main', { ...base, bbox: [-78, 38, -77, 39] }),
      key('main', { ...base, types: ['street'] }),
      key('main', { ...base, language: 'en' }),
      key('main', { ...base, biasCountry: 'US' }),
    ]
    expect(new Set([k, ...variants]).size).toBe(variants.length + 1)
  })
})

describe('cachedResults', () => {
  it('answers a repeat from the cache without running the pipeline', async () => {
    const p = pipeline()
    const query = cacheableQuery('main', base)
    const first = await cachedResults('suggest', query, 'r1', p.compute)
    const second = await cachedResults('suggest', query, 'r1', p.compute)
    expect(p.seen).toHaveLength(1)
    expect(first.cache).toBe('miss')
    expect(second.cache).toBe('hit')
    expect(second.outcome.body).toEqual(first.outcome.body)
    expect(second.outcome.release).toBe('r1')
    expect(second.outcome.degraded).toBe(false)
    expect(second.outcome.timings).toEqual({})
    expect(cacheTiming(second)).toMatch(/^cache;desc=hit;dur=\d+\.\d$/)
    expect(cacheTiming(first)).toMatch(/^cache;desc=miss;dur=/)
  })

  it('gives the pipeline the normalized query', async () => {
    const p = pipeline()
    await cachedResults('suggest', cacheableQuery(' Main  ST ', { ...base, proximity: { lat: 1.2345, lng: 2.3456 } }), 'r1', p.compute)
    expect(p.seen[0]).toEqual({ q: 'main st', params: { ...base, proximity: { lat: 1.23, lng: 2.35 } } })
  })

  it('shares one pipeline run between identical misses that arrive together', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const p = pipeline()
    const slow = async (q: CacheableQuery) => {
      await gate
      return p.compute(q)
    }
    const query = cacheableQuery('main', base)
    const both = Promise.all([cachedResults('suggest', query, 'r1', slow), cachedResults('suggest', query, 'r1', slow)])
    release()
    const [a, b] = await both
    expect(p.seen).toHaveLength(1)
    expect(a.outcome.body).toBe(b.outcome.body)
  })

  it('does not keep a degraded answer', async () => {
    const degraded = pipeline({ degraded: true })
    const query = cacheableQuery('1600 penn', base)
    await cachedResults('suggest', query, 'r1', degraded.compute)
    const again = await cachedResults('suggest', query, 'r1', degraded.compute)
    expect(again.cache).toBe('miss')
    expect(degraded.seen).toHaveLength(2)
  })

  it('does not keep a failure', async () => {
    const query = cacheableQuery('main', base)
    await expect(cachedResults('suggest', query, 'r1', async () => {
      throw new Error('engine down')
    })).rejects.toThrow('engine down')
    const p = pipeline()
    expect((await cachedResults('suggest', query, 'r1', p.compute)).cache).toBe('miss')
  })

  it('bypass (debug) neither reads nor writes', async () => {
    const p = pipeline()
    const query = cacheableQuery('main', base)
    await cachedResults('suggest', query, 'r1', p.compute)
    const debug = await cachedResults('suggest', query, 'r1', p.compute, { bypass: true })
    expect(debug.cache).toBe('bypass')
    expect(cacheTiming(debug)).toBe('')
    expect(p.seen).toHaveLength(2)
    const stats = await resultCacheStats()
    expect(stats.hits + stats.misses).toBe(1)
  })

  it('is off with maxEntries 0', async () => {
    config.mapshq.suggest.resultCache.maxEntries = 0
    const p = pipeline()
    const query = cacheableQuery('main', base)
    await cachedResults('suggest', query, 'r1', p.compute)
    const again = await cachedResults('suggest', query, 'r1', p.compute)
    expect(again.cache).toBe('bypass')
    expect(p.seen).toHaveLength(2)
  })

  it('keeps at most maxEntries, evicting the least recently used', async () => {
    config.mapshq.suggest.resultCache.maxEntries = 3
    const p = pipeline()
    for (const q of ['aa', 'bb', 'cc'])
      await cachedResults('suggest', cacheableQuery(q, base), 'r1', p.compute)
    await cachedResults('suggest', cacheableQuery('aa', base), 'r1', p.compute) // aa is now the most recent
    await cachedResults('suggest', cacheableQuery('dd', base), 'r1', p.compute) // pushes out bb
    const stats = await resultCacheStats()
    expect(stats.keys).toBe(3)
    expect(stats.evictions).toBe(1)
    expect((await cachedResults('suggest', cacheableQuery('aa', base), 'r1', p.compute)).cache).toBe('hit')
    expect((await cachedResults('suggest', cacheableQuery('bb', base), 'r1', p.compute)).cache).toBe('miss')
  })

  it('stays under maxBytes', async () => {
    config.mapshq.suggest.resultCache.maxBytes = 4096
    const big = 'x'.repeat(400)
    for (let i = 0; i < 40; i++) {
      await cachedResults('suggest', cacheableQuery(`q${i}`, base), 'r1', async q => ({
        body: { results: [{ text: `${q.q} ${big}` } as never], attribution: '' },
        timings: {},
        degraded: false,
      }))
    }
    const stats = await resultCacheStats()
    expect(stats.vsize).toBeLessThanOrEqual(4096)
    expect(stats.keys).toBeGreaterThan(0)
    expect(stats.keys).toBeLessThan(40)
    expect(stats.evictions).toBe(40 - stats.keys)
  })

  it('expires entries after ttlSeconds', async () => {
    config.mapshq.suggest.resultCache.ttlSeconds = 1
    const p = pipeline()
    const query = cacheableQuery('main', base)
    await cachedResults('suggest', query, 'r1', p.compute)
    expect((await cachedResults('suggest', query, 'r1', p.compute)).cache).toBe('hit')
    await Bun.sleep(1100)
    expect((await cachedResults('suggest', query, 'r1', p.compute)).cache).toBe('miss')
  })

  it('reports hits, misses and the hit rate', async () => {
    const p = pipeline()
    const query = cacheableQuery('main', base)
    for (let i = 0; i < 4; i++)
      await cachedResults('suggest', query, 'r1', p.compute)
    const stats = await resultCacheStats()
    expect(stats).toMatchObject({ hits: 3, misses: 1, keys: 1, hitRate: 0.75, maxEntries: 100, maxBytes: 1024 * 1024 })
  })
})

describe('invalidation', () => {
  it('a release swap (setAddressStore) empties the cache', async () => {
    const p = pipeline()
    const query = cacheableQuery('main', base)
    await cachedResults('suggest', query, 'r1', p.compute)
    setAddressStore(null)
    expect((await resultCacheStats()).keys).toBe(0)
    expect((await cachedResults('suggest', query, 'r1', p.compute)).cache).toBe('miss')
  })

  it('an answer computed before a swap is not served after it', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const answer = (attribution: string): SuggestOutcome => ({ body: { results: [], attribution }, timings: {}, degraded: false })
    const query = cacheableQuery('main', base)
    const before = cachedResults('suggest', query, 'r1', async () => {
      await gate
      return answer('old')
    })
    await Bun.sleep(0)
    setAddressStore(null)
    // A request after the swap does not join the run that started before it.
    const after = await cachedResults('suggest', query, 'r1', async () => answer('new'))
    expect(after.cache).toBe('miss')
    release()
    expect((await before).outcome.body.attribution).toBe('old')
    const next = await cachedResults('suggest', query, 'r1', async () => answer('unused'))
    expect(next.cache).toBe('hit')
    expect(next.outcome.body.attribution).toBe('new')
  })

  it('answers for another release are never served', async () => {
    const p = pipeline()
    const query = cacheableQuery('main', base)
    await cachedResults('suggest', query, 'r1', p.compute)
    expect((await cachedResults('suggest', query, 'r2', p.compute)).cache).toBe('miss')
  })
})
