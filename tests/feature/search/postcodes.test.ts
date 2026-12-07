import type { StreetDocument } from '../../../app/Search/StreetIndex'
import type { GeocodingResult } from '../../../app/Search/types'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushUsage, resetUsageMeters } from '../../../app/Billing/meter'
import { postcodeId } from '../../../app/Data/Postcodes'
import { AddressStore } from '../../../app/Search/AddressStore'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { setAddressStore } from '../../../app/Search/runtime'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { testKey, testProject } from '../../fixtures/keys'

/**
 * `GET /v1/postcodes/{country}/{code}` (#156), end to end: area documents in
 * the memory engine, unit postcodes in a real Tier 2 file read through the
 * address store's workers.
 */

interface PostcodeBody {
  postcode: { id: string, code: string, country_code: string, level: string, area: string, center: { lat: number, lng: number }, bbox: number[] | null, addresses: number, localities: string[], hierarchy: Array<{ type: string, name?: string, code?: string }>, source: string }
  attribution: string
}
interface Problem { code: string, param?: string }

function area(country: string, code: string, lat: number, lng: number, locality: string, region: string, addresses: number): StreetDocument {
  return {
    id: postcodeId(country, code),
    kind: 'postcode',
    name: code,
    locality: [locality.toLowerCase()],
    region: [region.toLowerCase()],
    postcodes: [code],
    country,
    location: { lat, lng },
    importance: addresses,
    display: { street: code.toUpperCase(), locality, region, postcode: code.toUpperCase() },
    bbox: [lng - 0.01, lat - 0.01, lng + 0.01, lat + 0.01],
    addresses,
    source: `reg-${country.toLowerCase()}`,
  }
}

const root = mkdtempSync(join(tmpdir(), 'mapshq-postcode-api-'))
let store: AddressStore
let auth: Record<string, string> = {}
let keyId = 0
const lookup = (country: string, code: string, query: Record<string, string> = {}) => http.get(`/v1/postcodes/${country}/${encodeURIComponent(code)}`, { query, headers: auth })

describe('GET /v1/postcodes/{country}/{code} (#156)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    resetUsageMeters()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine (MAPS_ENGINE=memory)')
    await index.createRelease('postcodes')
    await index.import('postcodes', [
      area('GB', 'sw1a', 51.502, -0.135, 'London', 'England', 4),
      area('FR', '75008', 48.868, 2.311, 'Paris', 'Île-de-France', 2),
      { id: '1', kind: 'street', name: 'downing street', locality: ['london'], region: ['england'], postcodes: ['sw1a2aa', 'sw1a'], country: 'GB', location: { lat: 51.5034, lng: -0.1277 }, importance: 10, display: { street: 'Downing Street', locality: 'London', region: 'England', postcode: 'SW1A 2AA' }, addresses: 1, source: 'reg-gb' },
    ])
    await index.activate('postcodes')

    await buildAddressStore([
      { id: 1n, addresses: [{ houseNumber: '10', latE6: 51503400, lngE6: -127700, postcode: 'SW1A 2AA', source: 'reg-gb', placement: 'rooftop' }] },
    ], {
      outDir: root,
      shard: 'gb',
      release: 'postcodes',
      postcodes: [{ code: 'SW1A2AA', lat: 51.5035, lon: -0.1278, addresses: 3, min_lon: -0.1279, min_lat: 51.5034, max_lon: -0.1277, max_lat: 51.5036, locality: 'London', region: 'England', source: 'reg-gb' }],
    })
    store = await AddressStore.open({ path: root, workers: 1, timeoutMs: 2000 })
    setAddressStore(store)

    const key = await testKey()
    auth = key.headers
    keyId = Number((await db.selectFrom('api_keys').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst() as { id: number }).id)
  }, 60_000)

  afterAll(async () => {
    setAddressStore(null)
    await store?.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('answers a unit postcode from Tier 2, however it is written', async () => {
    for (const written of ['SW1A 2AA', 'sw1a2aa', 'Sw1a-2aA']) {
      const res = await lookup('gb', written)
      expect(res.status).toBe(200)
      const { postcode, attribution } = await res.json<PostcodeBody>()
      expect(postcode).toMatchObject({ code: 'SW1A 2AA', country_code: 'gb', level: 'unit', area: 'SW1A', addresses: 3, localities: ['London'], source: 'reg-gb' })
      expect(postcode.id).toBe(`mhq:postcode:${postcodeId('GB', 'sw1a')}:SW1A2AA`)
      expect(postcode.center).toEqual({ lat: 51.5035, lng: -0.1278 })
      expect(postcode.bbox).toEqual([-0.1279, 51.5034, -0.1277, 51.5036])
      expect(postcode.hierarchy).toEqual([{ type: 'locality', name: 'London' }, { type: 'region', name: 'England' }, { type: 'country', code: 'gb' }])
      expect(typeof attribution).toBe('string')
    }
  })

  it('answers an area from Tier 1', async () => {
    const gb = await lookup('GB', 'SW1A')
    expect(gb.status).toBe(200)
    expect((await gb.json<PostcodeBody>()).postcode).toMatchObject({ code: 'SW1A', level: 'area', area: 'SW1A', addresses: 4 })
    const fr = await lookup('FR', 'F-75008')
    expect(fr.status).toBe(200)
    expect((await fr.json<PostcodeBody>()).postcode).toMatchObject({ code: '75008', level: 'area', localities: ['Paris'], country_code: 'fr' })
  })

  it('names the parameter that is wrong', async () => {
    const country = await lookup('ZZ', '12345')
    expect(country.status).toBe(400)
    expect(await country.json<Problem>()).toMatchObject({ code: 'invalid_parameter', param: 'country' })
    const code = await lookup('GB', '75008')
    expect(code.status).toBe(400)
    expect(await code.json<Problem>()).toMatchObject({ code: 'invalid_parameter', param: 'code' })
  })

  it('answers 404 for a postcode the data does not have', async () => {
    for (const [country, code] of [['GB', 'EC1A 1BB'], ['GB', 'EC1A'], ['FR', '75020']] as const) {
      const res = await lookup(country, code)
      expect(res.status).toBe(404)
      expect((await res.json<Problem>()).code).toBe('not_found')
    }
  })

  it('answers 503, never a false 404, when the address store is gone', async () => {
    setAddressStore(null)
    try {
      const res = await lookup('GB', 'SW1A 2AA')
      expect(res.status).toBe(503)
      expect((await res.json<Problem>()).code).toBe('unavailable')
      // An area does not need the store.
      expect((await lookup('GB', 'SW1A')).status).toBe(200)
    }
    finally {
      setAddressStore(store)
    }
  })

  it('include=addresses lists the addresses on a unit postcode, paged within the plan', async () => {
    const res = await lookup('GB', 'SW1A 2AA', { include: 'addresses' })
    expect(res.status).toBe(200)
    const body = await res.json<PostcodeBody & { addresses: { total: number, offset: number, limit: number, results: GeocodingResult[] } }>()
    expect(body.addresses).toMatchObject({ total: 1, offset: 0, limit: 25 })
    expect(body.addresses.results[0]).toMatchObject({ id: 'mhq:address:1:10', properties: { house_number: '10', street: 'Downing Street', postcode: 'SW1A 2AA' } })
    expect((await (await lookup('GB', 'SW1A 2AA', { include: 'addresses', offset: '1' })).json<typeof body>()).addresses.results).toEqual([])
    // The page is capped by the plan's `postcodeAddresses`: 500 on Business, the suite's plan...
    expect((await lookup('GB', 'SW1A 2AA', { include: 'addresses', limit: '500' })).status).toBe(200)
    const tooMany = await lookup('GB', 'SW1A 2AA', { include: 'addresses', limit: '501' })
    expect(tooMany.status).toBe(400)
    expect(await tooMany.json<Problem>()).toMatchObject({ code: 'invalid_parameter', param: 'limit' })
    // ...and 25 on Free.
    const { projectId } = await testProject('Postcode Free')
    const { plaintext } = await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'free', kind: 'secret', scopes: ['geocode'] })
    const onFree = (limit: string) => http.get('/v1/postcodes/GB/SW1A%202AA', { query: { include: 'addresses', limit }, headers: { 'X-MapsHQ-Key': plaintext } })
    expect((await onFree('25')).status).toBe(200)
    const overFree = await onFree('26')
    expect(overFree.status).toBe(400)
    expect(await overFree.json<Problem>()).toMatchObject({ code: 'invalid_parameter', param: 'limit' })
  })

  it('refuses include=addresses on an area, an unknown include, and paging without it', async () => {
    for (const [code, query, param] of [
      ['SW1A', { include: 'addresses' }, 'include'],
      ['SW1A 2AA', { include: 'streets' }, 'include'],
      ['SW1A 2AA', { limit: '5' }, 'limit'],
    ] as const) {
      const res = await lookup('GB', code, query)
      expect(res.status).toBe(400)
      expect(await res.json<Problem>()).toMatchObject({ code: 'invalid_parameter', param })
    }
  })

  it('needs a key', async () => {
    expect((await http.get('/v1/postcodes/GB/SW1A2AA')).status).toBe(401)
  })

  it('retrieves the id it hands out, and suggest finds the unit', async () => {
    const { postcode } = await (await lookup('GB', 'SW1A 2AA')).json<PostcodeBody>()
    const retrieved = await http.get(`/v1/retrieve/${encodeURIComponent(postcode.id)}`, { headers: auth })
    expect(retrieved.status).toBe(200)
    const result = (await retrieved.json<{ results: GeocodingResult[] }>()).results[0]!
    expect(result.properties).toMatchObject({ type: 'postcode', postcode: 'SW1A 2AA' })
    const suggested = await http.get('/v1/suggest', { query: { q: 'sw1a 2aa' }, headers: auth })
    expect((await suggested.json<{ results: GeocodingResult[] }>()).results[0]!.id).toBe(postcode.id)
  })

  it('bills one postcode_requests per successful lookup, nothing for a refusal', async () => {
    await flushUsage()
    const before = await counted()
    await lookup('GB', 'SW1A 2AA')
    await lookup('FR', '75008')
    await lookup('GB', '75008') // 400
    await lookup('GB', 'EC1A 1BB') // 404
    await flushUsage()
    expect(await counted()).toBe(before + 2)
  })
})

async function counted(): Promise<number> {
  const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', keyId).where('meter', '=', 'postcode_requests').execute() as Array<{ count: number }>
  return rows.reduce((n, r) => n + Number(r.count), 0)
}
