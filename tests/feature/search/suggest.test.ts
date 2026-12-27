import type { GeocodingResult } from '../../../app/Search/types'
import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../../app/Search/ResultCache'
import { setAddressStore } from '../../../app/Search/runtime'
import { featureProject, testKey } from '../../fixtures/keys'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

interface Body { results: GeocodingResult[], attribution: string }

let auth: Record<string, string> = {}
const suggest = (q: string, query: Record<string, string> = {}) => http.get('/v1/suggest', { query: { q, ...query }, headers: auth })

describe('GET /v1/suggest (#53)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine (MAPS_ENGINE=memory)')
    await index.createRelease('sample')
    await index.import('sample', sampleDocuments())
    await index.activate('sample')
    setAddressStore(sampleStore())
    auth = (await testKey()).headers
  }, 60_000)

  it.each([
    ['1600 pennsy', 'Pennsylvania', '1600'],
    ['hauptstr 12 ber', 'Hauptstraße 12', '12'],
    ['10 downing st', 'Downing Street', '10'],
  ])('%s returns the expected top result', async (q, text, number) => {
    const res = await suggest(q)
    expect(res.status).toBe(200)
    const body = await res.json<Body>()
    expect(body.results[0]!.text).toContain(text)
    expect(body.results[0]!.properties!.house_number).toBe(number)
    expect(typeof body.attribution).toBe('string')
  })

  it('75008 rue de: a street in the 8th arrondissement', async () => {
    const body = await (await suggest('75008 rue de')).json<Body>()
    expect(body.results[0]!.text).toContain('Rue de Miromesnil')
  })

  it('lists every pipeline stage in Server-Timing, and the cache lookup', async () => {
    forgetResults() // a computed answer, not one an earlier test left in the result cache (#60)
    const res = await suggest('1600 pennsy')
    const timing = res.headers.get('server-timing') ?? ''
    for (const stage of ['parse', 'tier1', 'tier2', 'rank', 'format'])
      expect(timing).toContain(`${stage};dur=`)
    expect(timing).toContain('cache;desc=miss;dur=')
    expect((await suggest('1600 pennsy')).headers.get('server-timing')).toMatch(/^cache;desc=hit;dur=[\d.]+$/)
  })

  it('answers an empty or too-short query with no results, not an error', async () => {
    for (const q of ['', 'a', '   ']) {
      const res = await suggest(q)
      expect(res.status).toBe(200)
      expect((await res.json<Body>()).results).toEqual([])
    }
  })

  it('a Tier 2 timeout still answers 200 at street level', async () => {
    setAddressStore({ lookupStreets: async () => ({ status: 'unavailable', reason: 'timeout' }) as never })
    try {
      const res = await suggest('1600 pennsy')
      expect(res.status).toBe(200)
      expect(res.headers.get('x-mapshq-degraded')).toBe('1')
      const top = (await res.json<Body>()).results[0]!
      expect(top.text).toContain('Pennsylvania')
      expect(top.properties!.confidence).toBe('street')
    }
    finally {
      setAddressStore(sampleStore())
    }
  })

  it('answers a coordinate or plus code from the point, and retrieves its point id (#150)', async () => {
    const res = await suggest('38.8977, -77.0365')
    expect(res.status).toBe(200)
    const top = (await res.json<Body>()).results[0]! as GeocodingResult & { id: string }
    expect(top.center).toEqual({ lat: 38.8977, lng: -77.0365 })
    expect(top.id).toBe('mhq:point:38.897700,-77.036500')
    expect(top.properties).toMatchObject({ type: 'coordinate', plus_code: '87C4VXX7+3C' })

    const got = await http.get(`/v1/retrieve/${encodeURIComponent(top.id)}`, { headers: auth })
    expect(got.status).toBe(200)
    expect((await got.json<Body>()).results[0]!.center).toEqual(top.center)

    const searched = await http.get('/v1/search', { query: { q: '87C4VXX7+3C' }, headers: auth })
    expect(searched.status).toBe(200)
    const code = (await searched.json<Body>()).results[0]!
    expect(code.properties).toMatchObject({ type: 'plus_code', plus_code: '87C4VXX7+3C' })
    expect(code.bbox).toHaveLength(4)
  })

  it('rejects a bad parameter with a problem body', async () => {
    const res = await suggest('1600 pennsy', { limit: '0' })
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
    expect(await res.json()).toMatchObject({ param: 'limit' })
  })

  it('renders a framework validation failure in the catalogue shape', async () => {
    const res = await suggest('x'.repeat(201))
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
    expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param: 'q' })
  })

  it('names the response X-Request-ID in the problem body, keeping a well-formed client id', async () => {
    const res = await http.get('/v1/suggest', { query: { q: 'x', limit: '99' }, headers: { ...auth, 'X-Request-Id': 'req_test-12345' } })
    expect(res.headers.get('x-request-id')).toBe('req_test-12345')
    expect(await res.json()).toMatchObject({ request_id: 'req_test-12345' })
  })

  it('shows the ranking breakdown with debug=1 only to a key with the debug scope (#124)', async () => {
    // A secret key without the scope: the answer, no breakdown.
    const plain = await (await suggest('1600 pennsy', { debug: '1' })).json<Body & { debug?: unknown }>()
    expect(plain.results.length).toBeGreaterThan(0)
    expect(plain.debug).toBeUndefined()

    const { headers } = await testKey(['geocode', 'debug'])
    const res = await http.get('/v1/suggest', { query: { q: '1600 pennsy', debug: '1', lat: '38.9', lng: '-77.03' }, headers })
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json<Body & { debug?: Array<Record<string, any>> }>()
    expect(body.debug!.length).toBe(body.results.length)
    // Joined to each result by its public id, with the whole explanation.
    body.results.forEach((result, i) => expect(body.debug![i]!.id).toBe(result.properties!.id))
    const top = body.debug![0]!
    expect(top).toMatchObject({
      kind: 'street',
      relevance: body.results[0]!.relevance,
      text: { typos: 0, droppedTokens: 0 },
      resolution: { numberHit: 'exact', houseNumber: '1600' },
      hypothesis: { index: 0, reason: 'primary', country: 'US', houseNumber: '1600' },
    })
    expect(top.text.fields).toContain('name')
    expect(typeof top.distanceMeters).toBe('number')
    expect(typeof top.importanceRaw).toBe('number')
    // The shares that applied (a number, a proximity point and the query's words) add up to the blend.
    expect(top.shares.map((x: { part: string }) => x.part).sort()).toEqual(['agreement', 'distance', 'importance', 'number'])
    const total = top.shares.reduce((sum: number, x: { weight: number }) => sum + x.weight, 0)
    expect(top.shares.reduce((sum: number, x: { part: string, weight: number }) => sum + x.weight * top[x.part], 0) / total).toBeCloseTo(top.blend, 12)

    // What the engine was asked is for MapsHQ's own keys alone.
    expect(body).not.toHaveProperty('debug_searches')
    expect(body).not.toHaveProperty('debug_host')
    const internal = await testKey(['geocode', 'debug', 'internal'])
    const own = await (await http.get('/v1/suggest', { query: { q: '1600 pennsy', debug: '1' }, headers: internal.headers })).json<Body & { debug_searches?: unknown[], debug_host?: { uptimeSeconds: number } }>()
    expect(own.debug_searches).toBeArray()
    expect(own.debug_host?.uptimeSeconds).toBeNumber()
    const unasked = await (await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: internal.headers })).json()
    expect(unasked).not.toHaveProperty('debug_searches')

    // Without debug=1 a debug key gets the ordinary answer.
    expect((await (await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers })).json<{ debug?: unknown }>()).debug).toBeUndefined()

    // A browser key never gets it, and cannot be given the scope.
    const { projectId } = await featureProject()
    const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'browser', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://shop.example'] })
    const browserRes = await http.get('/v1/suggest', { query: { q: '1600 pennsy', debug: '1' }, headers: { 'X-MapsHQ-Key': plaintext, 'Origin': 'https://shop.example' } })
    expect(browserRes.status).toBe(200)
    const browser = await browserRes.json<Body & { debug?: unknown }>()
    expect(browser.results.length).toBeGreaterThan(0)
    expect(browser.debug).toBeUndefined()
  })

  it('shows the same breakdown on /v1/search to a debug key', async () => {
    const { headers } = await testKey(['geocode', 'debug'])
    const body = await (await http.get('/v1/search', { query: { q: '1600 pennsylvania ave nw washington', debug: '1' }, headers })).json<Body & { debug?: Array<{ id: string }> }>()
    expect(body.results.length).toBeGreaterThan(0)
    expect(body.debug?.[0]?.id).toBe(body.results[0]!.properties!.id)
    expect((await (await http.get('/v1/search', { query: { q: '1600 pennsylvania ave nw washington', debug: '1' }, headers: auth })).json<{ debug?: unknown }>()).debug).toBeUndefined()
  })

  describe('result cache (#60)', () => {
    /** Count the engine's searches while `run` runs. */
    async function engineCalls(run: () => Promise<void>): Promise<number> {
      const index = streetIndex() as MemoryStreetIndex
      const original = index.search
      let calls = 0
      index.search = function (this: MemoryStreetIndex, ...args: Parameters<MemoryStreetIndex['search']>) {
        calls++
        return original.apply(this, args)
      }
      try {
        await run()
      }
      finally {
        index.search = original
      }
      return calls
    }

    it('answers a repeat without the engine, whatever its case and spacing, from a point nearby', async () => {
      forgetResults()
      let first!: Response
      let again!: Response
      const firstCalls = await engineCalls(async () => {
        first = await suggest('10 downing st', { proximity: '51.5034,-0.1276' })
      })
      const againCalls = await engineCalls(async () => {
        again = await suggest('  10 Downing  ST ', { proximity: '51.5011,-0.1302' })
      })
      expect(firstCalls).toBeGreaterThan(0)
      expect(againCalls).toBe(0)
      expect(first.headers.get('server-timing')).toContain('cache;desc=miss')
      const timing = again.headers.get('server-timing') ?? ''
      expect(timing).toContain('cache;desc=hit')
      expect(timing).not.toContain('tier1')
      expect(again.headers.get('x-mapshq-release')).toBe(first.headers.get('x-mapshq-release'))
      expect(await again.json<Body>()).toEqual(await first.json<Body>())
    })

    it('keeps /v1/suggest and /v1/search apart', async () => {
      forgetResults()
      await suggest('downing st')
      const res = await http.get('/v1/search', { query: { q: 'downing st' }, headers: auth })
      expect(res.headers.get('server-timing')).toContain('cache;desc=miss')
    })

    it('never answers debug=1 from the cache', async () => {
      forgetResults()
      const { headers } = await testKey(['geocode', 'debug'])
      await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers })
      let res!: Response
      const calls = await engineCalls(async () => {
        res = await http.get('/v1/suggest', { query: { q: '1600 pennsy', debug: '1' }, headers })
      })
      expect(calls).toBeGreaterThan(0)
      expect(res.headers.get('server-timing')).not.toContain('cache;')
      expect((await res.json<{ debug?: unknown[] }>()).debug?.length).toBeGreaterThan(0)
    })

    it('a release swap empties it', async () => {
      forgetResults()
      await suggest('hauptstr 12 ber')
      expect((await suggest('hauptstr 12 ber')).headers.get('server-timing')).toContain('cache;desc=hit')
      setAddressStore(sampleStore())
      expect((await suggest('hauptstr 12 ber')).headers.get('server-timing')).toContain('cache;desc=miss')
    })
  })
})
