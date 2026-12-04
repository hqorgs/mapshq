import type { GeocodingResult } from '../../../app/Search/types'
import { beforeAll, describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { testKey } from '../../fixtures/keys'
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

  it('lists every pipeline stage in Server-Timing', async () => {
    const res = await suggest('1600 pennsy')
    const timing = res.headers.get('server-timing') ?? ''
    for (const stage of ['parse', 'tier1', 'tier2', 'rank', 'format'])
      expect(timing).toContain(`${stage};dur=`)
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
})
