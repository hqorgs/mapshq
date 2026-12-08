import type { BoundaryArea } from '../../../app/Data/Boundaries'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushUsage } from '../../../app/Billing/meter'
import { clearCoverageReport } from '../../../app/Coverage/report'
import { BOUNDARY_DATASET, writeBoundaryIndex } from '../../../app/Data/Boundaries'
import { streetIndex } from '../../../app/Search/engine'
import { BoundaryLookup, setBoundaryLookup } from '../../../app/Search/Lookup/BoundaryLookup'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { testKey } from '../../fixtures/keys'
import { activateSampleRelease } from '../../fixtures/release'

/**
 * `GET /v1/boundaries` (#155), end to end over a small index written the way
 * the build writes the real one: the United States with the District of
 * Columbia and Maryland, Washington inside the District, and Virginia
 * across the river with no locality.
 */

interface Body {
  boundaries: Array<{ level: string, id: string, name: string | null, iso_code: string | null }>
  attribution: string
}

const box = (w: number, s: number, e: number, n: number): Array<[number, number]> => [[w, s], [e, s], [e, n], [w, n], [w, s]]
const area = (id: string, subtype: BoundaryArea['subtype'], ring: Array<[number, number]>, extra: Partial<BoundaryArea> = {}): BoundaryArea =>
  ({ division_id: id, subtype, country: 'US', region: null, name: id, common: null, geometry: { type: 'Polygon', coordinates: [ring] }, ...extra })
const AREAS: BoundaryArea[] = [
  area('us', 'country', box(-80, 36, -74, 41), { name: 'United States', common: { es: 'Estados Unidos', fr: 'États-Unis' } }),
  area('dc', 'region', box(-77.12, 38.8, -76.9, 39), { region: 'US-DC', name: 'District of Columbia' }),
  area('md', 'region', box(-79.5, 39, -75, 40), { region: 'US-MD', name: 'Maryland' }),
  area('va', 'region', box(-80, 36, -75, 38.8), { region: 'US-VA', name: 'Virginia' }),
  area('washington', 'locality', box(-77.12, 38.8, -76.9, 39), { region: 'US-DC', name: 'Washington' }),
]

describe('GET /v1/boundaries', () => {
  let dir = ''
  let auth: { 'X-MapsHQ-Key': string }
  let keyId = 0
  let restoreRelease: () => Promise<void> = async () => {}
  const file = () => join(dir, 'boundaries.sqlite')

  beforeAll(async () => {
    await refreshDatabase()
    dir = mkdtempSync(join(tmpdir(), 'mapshq-boundaries-feature-'))
    await writeBoundaryIndex(AREAS, file(), 'fixture')
    setBoundaryLookup(BoundaryLookup.open(file()))
    const index = streetIndex()
    if (index instanceof MemoryStreetIndex)
      restoreRelease = await activateSampleRelease(index, 'boundaries-sample')
    auth = (await testKey(['geocode'])).headers
    keyId = Number((await db.selectFrom('api_keys').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst() as { id: number }).id)
  }, 60_000)

  beforeEach(() => {
    resetThrottle()
  })

  afterAll(async () => {
    resetThrottle()
    await restoreRelease()
    setBoundaryLookup(undefined)
    clearCoverageReport()
    rmSync(dir, { recursive: true, force: true })
  })

  const ask = (query: Record<string, string>) => http.get('/v1/boundaries', { query, headers: auth })

  it('answers the areas holding the point, country first, with the credit', async () => {
    const res = await ask({ lat: '38.8977', lng: '-77.0365' })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-boundaries')).toBe('fixture')
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(await res.json()).toEqual({
      boundaries: [
        { level: 'country', id: 'us', name: 'United States', iso_code: 'US' },
        { level: 'region', id: 'dc', name: 'District of Columbia', iso_code: 'US-DC' },
        { level: 'locality', id: 'washington', name: 'Washington', iso_code: null },
      ],
      attribution: BOUNDARY_DATASET.attribution,
    } satisfies Body)
  })

  it('tells neighbouring regions apart, and has fewer levels where the data has fewer', async () => {
    const virginia = await (await ask({ lat: '38.7', lng: '-77.2' })).json() as Body
    expect(virginia.boundaries.map(b => b.iso_code ?? b.id)).toEqual(['US', 'US-VA'])
    const maryland = await (await ask({ lat: '39.29', lng: '-76.61' })).json() as Body
    expect(maryland.boundaries.map(b => b.iso_code ?? b.id)).toEqual(['US', 'US-MD'])
  })

  it('filters levels and names areas in the requested language', async () => {
    const body = await (await ask({ lat: '38.8977', lng: '-77.0365', levels: 'country', language: 'es-MX' })).json() as Body
    expect(body.boundaries).toEqual([{ level: 'country', id: 'us', name: 'Estados Unidos', iso_code: 'US' }])
  })

  it('answers an empty list where no area holds the point', async () => {
    const res = await ask({ lat: '30', lng: '-40' })
    expect(res.status).toBe(200)
    expect((await res.json() as Body).boundaries).toEqual([])
  })

  it('refuses bad parameters by name', async () => {
    for (const [query, param] of [
      [{ lng: '-77' }, 'lat'],
      [{ lat: '38' }, 'lng'],
      [{ lat: '38', lng: '-181' }, 'lng'],
      [{ lat: '38', lng: '-77', levels: 'state' }, 'levels'],
      [{ lat: '38', lng: '-77', language: 'english please' }, 'language'],
    ] as const) {
      const res = await ask(query)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_parameter', param })
    }
  })

  it('answers unavailable while the release has no boundary index', async () => {
    setBoundaryLookup(null)
    try {
      const res = await ask({ lat: '38.9', lng: '-77' })
      expect(res.status).toBe(503)
      expect(res.headers.get('retry-after')).toBe('300')
      expect(await res.json()).toMatchObject({ code: 'unavailable' })
    }
    finally {
      setBoundaryLookup(BoundaryLookup.open(file()))
    }
  })

  it('bills one boundary_requests per answer, nothing for a refusal', async () => {
    await flushUsage()
    const before = await counted(keyId)
    await ask({ lat: '38.9', lng: '-77' })
    await ask({ lat: '30', lng: '-40' })
    await ask({ lat: '38.9', lng: '-77', levels: 'state' })
    await flushUsage()
    expect(await counted(keyId)).toBe(before + 2)
  })

  it('adds the areas to search and reverse results with include=boundaries, and only then', async () => {
    type Results = { results: Array<{ center: { lat: number, lng: number }, properties: Record<string, unknown> }> }
    const search = await http.get('/v1/search', { query: { q: 'Pennsylvania Avenue NW, Washington', include: 'boundaries' }, headers: auth })
    expect(search.status).toBe(200)
    const found = (await search.json() as Results).results
    expect(found.length).toBeGreaterThan(0)
    expect((found[0]!.properties.boundaries as Body['boundaries']).map(b => b.id)).toEqual(['us', 'dc', 'washington'])
    expect(found[0]!.properties).not.toHaveProperty('timezone')

    const both = await http.get('/v1/search', { query: { q: 'Pennsylvania Avenue NW, Washington', include: 'timezone,boundaries' }, headers: auth })
    expect((await both.json() as Results).results[0]!.properties).toMatchObject({ boundaries: expect.any(Array), timezone: null })

    const plain = await http.get('/v1/search', { query: { q: 'Pennsylvania Avenue NW, Washington' }, headers: auth })
    expect((await plain.json() as Results).results[0]!.properties).not.toHaveProperty('boundaries')

    const reverse = await http.get('/v1/reverse', { query: { lat: '38.8977', lng: '-77.0365', include: 'boundaries' }, headers: auth })
    expect(reverse.status).toBe(200)
    for (const result of (await reverse.json() as Results).results)
      expect(Array.isArray(result.properties.boundaries)).toBe(true)
  })

  it('lists the boundaries on /v1/attribution and each country\'s levels in the coverage report', async () => {
    const res = await http.get('/v1/attribution', { headers: auth })
    const body = await res.json() as { datasets: Array<Record<string, string>> }
    expect(body.datasets).toContainEqual(expect.objectContaining({ slug: 'overture-divisions', version: 'fixture', endpoint: '/v1/boundaries', licenseSpdx: 'ODbL-1.0' }))

    clearCoverageReport()
    const us = await (await http.get('/api/coverage/us')).json() as { country: { adminLevels: string[] } }
    expect(us.country.adminLevels).toEqual(['country', 'region', 'locality'])
    const fr = await (await http.get('/api/coverage/fr')).json() as { country: { adminLevels: string[] } }
    expect(fr.country.adminLevels).toEqual([])
  })
})

async function counted(keyId: number): Promise<number> {
  const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId).where('meter', '=', 'boundary_requests').execute() as Array<{ count: number }>
  return rows.reduce((n, r) => n + Number(r.count), 0)
}
