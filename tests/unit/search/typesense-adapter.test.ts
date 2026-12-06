import type { SearchEngineDriver } from '@stacksjs/types'
import { afterEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { IndexUnavailableError } from '../../../app/Search/StreetIndex'
import { TypesenseStreetIndex } from '../../../app/Search/TypesenseStreetIndex'

/** A driver that records multi-searches and answers with no hits, or never (until aborted). */
function fakeDriver(options: { hang?: boolean } = {}) {
  const calls: Array<Array<Record<string, unknown>>> = []
  const driver = {
    getIndex: async () => ({}),
    multiSearch: async (searches: Array<Record<string, unknown>>, _common: unknown, opts: { signal?: AbortSignal } = {}) => {
      calls.push(searches)
      if (options.hang) {
        await new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(new Error('The operation timed out.'))))
      }
      return { results: searches.map(s => ({ index: s.index, hits: [], query: '', processingTimeMs: 0, limit: 0, offset: 0, estimatedTotalHits: 0 })) }
    },
  } as unknown as SearchEngineDriver
  return { driver, calls }
}

const saved = { ...config.mapshq.typesense }
afterEach(() => Object.assign(config.mapshq.typesense, saved))

describe('Typesense adapter (#46)', () => {
  it('sends every hypothesis of a keystroke in one request', async () => {
    const { driver, calls } = fakeDriver()
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    await index.search([
      { text: 'pennsy', countries: ['US'] },
      { text: 'penn sy', proximity: { lat: 40, lng: -75 } },
      { text: 'paris', kinds: ['place'], proximity: { lat: 48.85, lng: 2.35 } },
    ])
    expect(calls.length).toBe(1)
    // Non-proximity (1) + street-capable proximity (near cell + global = 2) + place-only proximity (native geopoint = 1)
    expect(calls[0]!.length).toBe(4)
    expect(calls[0]![0]).toMatchObject({ index: 'streets_r1', q: 'pennsy', filter_by: 'country:=[`US`]', prefix: 'true,true,true,true,false' })
    expect(String(calls[0]![1]!.filter_by)).toMatch(/^cell:=\[\d+(,\d+){8}\]$/)
    expect(String(calls[0]![1]!.sort_by)).toBe('_text_match(buckets: 6):desc,importance:desc')
    expect(calls[0]![2]!.filter_by).toBeUndefined()
    expect(String(calls[0]![3]!.sort_by)).toBe('_text_match(buckets: 6):desc,location(48.85, 2.35, precision: 3km):asc,importance:desc')
  })

  it('takes its parameters from config.mapshq.typesense, with no code change', async () => {
    const { driver, calls } = fakeDriver()
    config.mapshq.typesense.queryByWeights = [10, 5, 3, 3, 1]
    config.mapshq.typesense.textMatchType = 'sum_score'
    config.mapshq.typesense.buckets = 4
    await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'downing st', prefix: false, dropTokens: true }])
    expect(calls[0]![0]).toMatchObject({ query_by_weights: '10,5,3,3,1', text_match_type: 'sum_score', prefix: 'false,false,false,false,false', drop_tokens_threshold: 1 })
    expect(String(calls[0]![0]!.sort_by)).toContain('_text_match(buckets: 4)')
  })

  it('reports an engine that does not answer in time as unavailable', async () => {
    const { driver } = fakeDriver({ hang: true })
    config.mapshq.typesense.timeoutMs = 50
    const started = performance.now()
    await expect(new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'pennsy' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('is unavailable with no active release', async () => {
    await expect(new TypesenseStreetIndex(fakeDriver().driver).search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
  })
})
