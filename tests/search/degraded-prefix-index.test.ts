import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { http } from '@stacksjs/testing'
import { buildManifest, classifyReleaseFile } from '../../app/Data/Manifest'
import { streetIndex } from '../../app/Search/engine'
import { setDegradedPrefixIndex } from '../../app/Search/runtime'
import {
  buildPrefixIndex,
  findPrefixIndexPath,
  prefixIndexFileName,
  SqlitePrefixStreetIndex,
} from '../../app/Search/SqlitePrefixStreetIndex'
import { IndexTimeoutError, IndexUnavailableError } from '../../app/Search/StreetIndex'
import { suggest } from '../../app/Search/suggest'
import { WorkerPrefixStreetIndex } from '../../app/Search/WorkerPrefixStreetIndex'
import { freshBillingState } from '../fixtures/billing'
import { testKey } from '../fixtures/keys'
import { FIXTURE } from './street-index.contract'

const root = mkdtempSync(join(tmpdir(), 'mapshq-degraded-prefix-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('SqlitePrefixStreetIndex — ADR 0002 degraded mode (#9)', () => {
  let index: SqlitePrefixStreetIndex
  let dbPath: string

  beforeAll(async () => {
    dbPath = join(root, prefixIndexFileName('r1'))
    const built = await buildPrefixIndex(dbPath, FIXTURE, 'r1')
    expect(built.imported).toBe(FIXTURE.length)
    index = SqlitePrefixStreetIndex.open(dbPath, 'r1')
  })

  afterAll(() => {
    index.close()
  })

  const ids = (hits: { document: { id: string } }[]): string[] => hits.map(h => h.document.id)

  it('finds prefix-<release>.sqlite and classifies it for release manifests', async () => {
    expect(findPrefixIndexPath(root, 'r1')).toBe(dbPath)
    expect(classifyReleaseFile('prefix-2026-12-01.sqlite')).toEqual({ kind: 'prefix', shard: 'all' })
    expect(classifyReleaseFile('prefix.sqlite')).toEqual({ kind: 'prefix', shard: 'all' })

    const relDir = mkdtempSync(join(root, 'rel-'))
    writeFileSync(join(relDir, 'streets-eu.jsonl'), '{"id":"1"}\n')
    writeFileSync(join(relDir, 'prefix-r1.sqlite'), 'sqlite-placeholder')
    const manifest = await buildManifest(relDir, {
      release: 'r1',
      countries: { FR: { addressPoints: 1, interpolated: 0, streets: 1, places: 0, postcodes: 0 } },
      sources: [],
    })
    expect(manifest.files.find(f => f.path === 'prefix-r1.sqlite')).toMatchObject({ kind: 'prefix', shard: 'all' })
  })

  it('matches the last token as a prefix and honors prefix: false', async () => {
    expect(ids((await index.search([{ text: 'pennsy' }]))[0]!).sort()).toEqual(['1', '2', '3'])
    expect((await index.search([{ text: 'penn ave' }]))[0]).toEqual([])
    expect((await index.search([{ text: 'pennsy', prefix: false }]))[0]).toEqual([])
  })

  it('drops trailing unmatched tokens when dropTokens is true, with lower score', async () => {
    expect((await index.search([{ text: 'rue de rivoli pari', prefix: false }]))[0]).toEqual([])
    const [dropped] = await index.search([{ text: 'rue de rivoli pari', prefix: false, dropTokens: true }])
    expect(ids(dropped!)).toEqual(['7'])
    expect(dropped![0]!.droppedTokens).toBe(1)

    const [full] = await index.search([{ text: 'rue de rivoli paris', prefix: false, dropTokens: true }])
    expect(full![0]!.droppedTokens ?? 0).toBe(0)
    expect(full![0]!.textScore).toBeGreaterThan(dropped![0]!.textScore)

    // Kept tokens after a drop are complete words, never prefix-matched.
    expect((await index.search([{ text: 'penn zzzz', dropTokens: true }]))[0]).toEqual([])
  })

  it('searches across fields and reports matchedFields when explain is true', async () => {
    expect(ids((await index.search([{ text: 'haupt str ber' }]))[0]!)).toEqual(['4'])
    expect(ids((await index.search([{ text: '75008 rue de' }]))[0]!)).toEqual(['8'])

    const [[street]] = await index.search([{ text: 'pennsylvania ave washing' }], { explain: true })
    expect(street?.document.id).toBe('1')
    expect(street?.matchedFields).toEqual(['name', 'locality'])

    const [[byPostcode]] = await index.search([{ text: '75008 rue de' }], { explain: true })
    expect(byPostcode?.matchedFields).toEqual(['name', 'postcodes'])
  })

  it('filters by country, kind, and bbox; orders by proximity or importance', async () => {
    expect(ids((await index.search([{ text: 'pennsylvania', countries: ['DE'] }]))[0]!)).toEqual([])
    expect(ids((await index.search([{ text: 'paris', kinds: ['place'] }]))[0]!)).toEqual(['9'])

    const [proxHits] = await index.search([{ text: 'pennsylvania ave', proximity: { lat: 40.44, lng: -79.99 } }])
    expect(ids(proxHits!)[0]).toBe('2')
    expect(proxHits![0]!.distanceMeters).toBeLessThan(5_000)

    const [impHits] = await index.search([{ text: 'hauptstrasse' }])
    expect(ids(impHits!)).toEqual(['4', '5'])
  })

  it('supports get(), nearest(), health(), and stats()', async () => {
    expect((await index.get(['8', '404', '1'])).map(d => d.id)).toEqual(['8', '1'])
    const near = await index.nearest({ point: { lat: 48.857, lng: 2.352 }, limit: 3 })
    expect(ids(near)).toEqual(['9', '7', '8'])
    expect(ids(await index.nearest({ point: { lat: 48.857, lng: 2.352 }, kinds: ['street'], limit: 1 }))).toEqual(['7'])
    expect(await index.health()).toMatchObject({ ok: true, ready: true })
    expect(await index.stats()).toMatchObject({ activeRelease: 'r1', documents: FIXTURE.length })
  })

  it('falls back to degradedIndex in suggest() when Tier 1 throws IndexUnavailableError', async () => {
    const failingPrimary = {
      ...index,
      engine: 'typesense',
      search: async () => {
        throw new IndexUnavailableError('Typesense is warming up')
      },
      get: async () => {
        throw new IndexUnavailableError('Typesense is warming up')
      },
    }

    const outcome = await suggest(
      { q: 'rue de riv', params: { limit: 5 } },
      {
        index: failingPrimary,
        degradedIndex: index,
        release: 'r1',
        attribution: () => 'Test attribution',
      },
    )

    expect(outcome.degraded).toBe(true)
    expect(outcome.body.results.length).toBeGreaterThan(0)
    expect(outcome.body.results[0]!.text.toLowerCase()).toContain('rue de rivoli')
  })

  it('answers from a worker of its own, as the main-thread index would (#9, #41)', async () => {
    const inWorker = new WorkerPrefixStreetIndex(dbPath, 'r1', 5000)
    try {
      const hypotheses = [{ text: 'rue de riv' }, { text: 'baker' }]
      expect(ids((await inWorker.search(hypotheses))[0]!)).toEqual(ids((await index.search(hypotheses))[0]!))
      expect(ids((await inWorker.search(hypotheses))[1]!)).toEqual(ids((await index.search(hypotheses))[1]!))
      const first = (await index.search([{ text: 'rue de riv' }]))[0]![0]!.document.id
      expect((await inWorker.get([first])).map(d => d.id)).toEqual([first])
      expect((await inWorker.stats()).activeRelease).toBe('r1')
      expect((await inWorker.health()).ok).toBe(true)
    }
    finally {
      inWorker.close()
    }
    await expect(inWorker.search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
  })

  it('is unavailable, not stuck, when its file is missing', async () => {
    const missing = new WorkerPrefixStreetIndex(join(root, 'nope.sqlite'), 'r1', 5000)
    try {
      await expect(missing.search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    }
    finally {
      missing.close()
    }
  })

  it('sheds a request whose engine is up but slow instead of degrading it (#41, #61)', async () => {
    // Under load the engine times out; the degraded index is slower still and
    // runs on the event loop, so falling back would turn overload into an outage.
    let degradedSearches = 0
    const degraded = { ...index, search: async (...args: Parameters<typeof index.search>) => { degradedSearches++; return index.search(...args) } }
    const slowPrimary = {
      ...index,
      engine: 'typesense',
      search: async () => { throw new IndexTimeoutError('Typesense search did not answer within 100 ms') },
      get: async () => { throw new IndexTimeoutError('Typesense get did not answer within 100 ms') },
    }
    const run = suggest({ q: 'rue de riv', params: { limit: 5 } }, { index: slowPrimary, degradedIndex: degraded, release: 'r1', attribution: () => 'Test attribution' })
    await expect(run).rejects.toMatchObject({ code: 'unavailable', retryAfter: 1 })
    expect(degradedSearches).toBe(0)
  })

  it('serves HTTP /v1/suggest and /v1/search with X-MapsHQ-Degraded: 1 during Tier 1 outage', async () => {
    await freshBillingState('sample')
    const { headers } = await testKey()
    setDegradedPrefixIndex(index)

    const searchSpy = spyOn(streetIndex(), 'search').mockRejectedValue(new IndexUnavailableError('Typesense restarting'))
    try {
      const suggestRes = await http.get('/v1/suggest', {
        query: { q: 'rue de riv', limit: '3' },
        headers,
      })
      expect(suggestRes.status).toBe(200)
      expect(suggestRes.headers.get('x-mapshq-degraded')).toBe('1')
      expect(suggestRes.headers.get('cache-control')).toBe('no-store')
      const suggestBody = await suggestRes.json<{ results: Array<{ text: string }> }>()
      expect(suggestBody.results.length).toBeGreaterThan(0)
      expect(suggestBody.results[0]!.text.toLowerCase()).toContain('rue de rivoli')

      const searchRes = await http.get('/v1/search', {
        query: { q: 'hauptstrasse', limit: '3' },
        headers,
      })
      expect(searchRes.status).toBe(200)
      expect(searchRes.headers.get('x-mapshq-degraded')).toBe('1')
      expect(searchRes.headers.get('cache-control')).toBe('no-store')
      const searchBody = await searchRes.json<{ results: Array<{ text: string }> }>()
      expect(searchBody.results.length).toBeGreaterThan(0)
    }
    finally {
      searchSpy.mockRestore()
      setDegradedPrefixIndex(undefined)
    }
  })
})
