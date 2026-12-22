import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { flushUsage } from '../../../app/Billing/meter'
import { toSearchDocument } from '../../../app/Data/StreetDocument'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { forgetResults } from '../../../app/Search/ResultCache'
import { freshBillingState } from '../../fixtures/billing'
import { POIS } from '../../fixtures/pois'
import { sampleDocuments } from '../../fixtures/sample'
import { testKey, testProject } from '../../fixtures/keys'

/**
 * Points of interest on `/v1` (#145), end to end: served only while
 * `config.mapshq.poi.enabled`, asked for with `types=poi`, and only for plans
 * with the `poiSearch` feature; Free is refused before metering.
 */

const RELEASE = 'poi-sample'

describe('points of interest on /v1', () => {
  let paid: { 'X-MapsHQ-Key': string }
  let free: { 'X-MapsHQ-Key': string }
  let freeKeyId = 0
  let before: { enabled: boolean, inDefaultTypes: boolean }
  let previous: string | undefined

  beforeAll(async () => {
    // Key ids start again here: usage an earlier file left in memory must not count for this one's.
    await freshBillingState('poi-base')
    before = { enabled: config.mapshq.poi.enabled, inDefaultTypes: config.mapshq.poi.inDefaultTypes }
    config.mapshq.poi.enabled = true
    config.mapshq.poi.inDefaultTypes = false
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('the feature suite runs on the memory engine')
    previous = (await index.stats()).activeRelease ?? undefined
    await index.createRelease(RELEASE)
    await index.import(RELEASE, [...sampleDocuments(), ...POIS.map(toSearchDocument)])
    await index.activate(RELEASE)
    forgetResults()
    // The shared feature team is on Business, which includes poiSearch.
    paid = (await testKey(['geocode'])).headers
    const { projectId } = await testProject('POI Free Team')
    free = { 'X-MapsHQ-Key': (await createApiKey({ owner: { type: 'Project', id: projectId }, name: 'free poi', kind: 'secret', scopes: ['geocode'] })).plaintext }
    freeKeyId = Number((await db.selectFrom('api_keys').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst() as { id: number }).id)
  }, 60_000)

  // Each case sends many requests from the same keys: start every one with an empty limiter.
  beforeEach(() => resetThrottle())

  afterAll(async () => {
    resetThrottle()
    config.mapshq.poi.enabled = before.enabled
    config.mapshq.poi.inDefaultTypes = before.inDefaultTypes
    const index = streetIndex()
    if (previous && index instanceof MemoryStreetIndex)
      await index.activate(previous)
    forgetResults()
  })

  it('finds points of interest with types=poi on suggest and search, with their category', async () => {
    const suggest = await http.get('/v1/suggest', { query: { q: 'louvre', types: 'poi' }, headers: paid })
    expect(suggest.status).toBe(200)
    const top = (await suggest.json() as { results: Array<{ placeType: string, text: string, properties: Record<string, unknown> }> }).results[0]!
    expect(top).toMatchObject({ placeType: 'poi', text: 'Musée du Louvre, Rue de Rivoli, 75001 Paris' })
    expect(top.properties).toMatchObject({ category: 'museum', source: 'overture-places-fr' })

    const search = await http.get('/v1/search', { query: { q: 'cafe de flore', types: 'poi', lat: '45.76', lng: '4.83' }, headers: paid })
    expect(search.status).toBe(200)
    const cities = (await search.json() as { results: Array<{ properties: { city: string } }> }).results.map(r => r.properties.city)
    expect(cities).toEqual(['Lyon', 'Paris'])
  })

  it('reverse geocodes to the nearest point of interest when types names them', async () => {
    const res = await http.get('/v1/reverse', { query: { lat: '48.8607', lng: '2.3378', types: 'poi', limit: '1' }, headers: paid })
    expect(res.status).toBe(200)
    expect(res.headers.get('x-mapshq-precision')).toBe('poi')
    expect((await res.json() as { results: Array<{ properties: { name: string } }> }).results.map(r => r.properties.name)).toEqual(['Musée du Louvre'])

    // With categories, only those: the metro station by the Louvre is no museum, the café is too far.
    const near = await http.get('/v1/reverse', { query: { lat: '48.8608', lng: '2.3409', categories: 'transit' }, headers: paid })
    expect(near.status).toBe(200)
    expect((await near.json() as { results: Array<{ properties: { name: string } }> }).results.map(r => r.properties.name)).toEqual(['Louvre Rivoli'])
    const none = await http.get('/v1/reverse', { query: { lat: '48.8608', lng: '2.3409', categories: 'coffee' }, headers: paid })
    expect((await none.json() as { results: unknown[] }).results).toEqual([])
  })

  it('refuses types=poi from a plan without points of interest before metering it', async () => {
    for (const path of ['/v1/suggest', '/v1/search', '/v1/reverse']) {
      const res = await http.get(path, { query: { q: 'louvre', lat: '48.86', lng: '2.34', types: 'address,poi' }, headers: free })
      expect(res.status).toBe(403)
      const body = await res.json() as { code: string, upgrade_url?: string }
      expect(body.code).toBe('plan_not_entitled')
      expect(body.upgrade_url).toBeTruthy()
    }
    // Nor may it retrieve one by id; a paid plan may.
    const louvre = (await (await http.get('/v1/suggest', { query: { q: 'louvre', types: 'poi' }, headers: paid })).json() as { results: Array<{ id: string }> }).results[0]!.id
    expect((await http.get(`/v1/retrieve/${encodeURIComponent(louvre)}`, { headers: free })).status).toBe(403)
    expect((await http.get(`/v1/retrieve/${louvre}`, { headers: free })).status).toBe(403)
    const retrieved = await http.get(`/v1/retrieve/${encodeURIComponent(louvre)}`, { headers: paid })
    expect(retrieved.status).toBe(200)
    expect((await retrieved.json() as { results: Array<{ properties: { name: string } }> }).results[0]!.properties.name).toBe('Musée du Louvre')
    await flushUsage()
    const rows = await db.selectFrom('usage_daily').select(['count']).where('api_key_id', '=', freeKeyId).execute() as Array<{ count: number }>
    expect(rows.reduce((n, r) => n + Number(r.count), 0)).toBe(0)
    // The same plan searches addresses as before.
    expect((await http.get('/v1/suggest', { query: { q: 'louvre' }, headers: free })).status).toBe(200)
  })

  it('filters on public categories and answers category searches nearest first, for paid plans only (#151)', async () => {
    const filtered = await http.get('/v1/suggest', { query: { q: 'cafe', categories: 'coffee', lat: '48.85', lng: '2.33' }, headers: paid })
    expect(filtered.status).toBe(200)
    const cafes = (await filtered.json() as { results: Array<{ placeType: string, properties: { city: string, categories?: string[] } }> }).results
    expect(cafes.map(r => r.properties.city)).toEqual(['Paris', 'Lyon'])
    expect(cafes.every(r => r.placeType === 'poi' && r.properties.categories?.includes('coffee'))).toBe(true)

    // "museum near me": a category search, so only museums, nearest first.
    const near = await http.get('/v1/suggest', { query: { q: 'museum near me', types: 'poi', lat: '48.8606', lng: '2.3376' }, headers: paid })
    expect(near.status).toBe(200)
    expect((await near.json() as { results: Array<{ properties: { name: string } }> }).results.map(r => r.properties.name)).toEqual(['Musée du Louvre'])

    // An unknown category is a client error; a category from Free is refused before metering, like types=poi.
    const unknown = await http.get('/v1/suggest', { query: { q: 'cafe', categories: 'dentist' }, headers: paid })
    expect(unknown.status).toBe(400)
    expect((await unknown.json() as { code: string }).code).toBe('invalid_parameter')
    const fromFree = await http.get('/v1/suggest', { query: { q: 'cafe', categories: 'coffee' }, headers: free })
    expect(fromFree.status).toBe(403)
    expect((await fromFree.json() as { code: string }).code).toBe('plan_not_entitled')
    // Without types=poi, a category phrase stays an ordinary query: no points of interest.
    const plain = await http.get('/v1/suggest', { query: { q: 'museum near me', lat: '48.8606', lng: '2.3376' }, headers: free })
    expect(plain.status).toBe(200)
    expect((await plain.json() as { results: Array<{ placeType: string }> }).results.some(r => r.placeType === 'poi')).toBe(false)
  })

  it('leaves them out without types, and adds them to the default only for plans that include them', async () => {
    const plain = await http.get('/v1/suggest', { query: { q: 'louvre' }, headers: paid })
    expect((await plain.json() as { results: Array<{ placeType: string }> }).results.some(r => r.placeType === 'poi')).toBe(false)

    config.mapshq.poi.inDefaultTypes = true
    try {
      const withPois = await http.get('/v1/suggest', { query: { q: 'louvre' }, headers: paid })
      expect((await withPois.json() as { results: Array<{ placeType: string }> }).results.some(r => r.placeType === 'poi')).toBe(true)
      // Free asks the same query: a cached answer for a paid team never reaches it.
      const freeAnswer = await http.get('/v1/suggest', { query: { q: 'louvre' }, headers: free })
      expect((await freeAnswer.json() as { results: Array<{ placeType: string }> }).results.some(r => r.placeType === 'poi')).toBe(false)
    }
    finally {
      config.mapshq.poi.inDefaultTypes = false
    }
  })

  it('answers 400 for types=poi and categories on every plan while no release serves them', async () => {
    config.mapshq.poi.enabled = false
    try {
      for (const headers of [paid, free]) {
        for (const query of [{ q: 'louvre', types: 'poi' }, { q: 'cafe', categories: 'coffee' }]) {
          const res = await http.get('/v1/suggest', { query, headers })
          expect(res.status).toBe(400)
          expect((await res.json() as { code: string }).code).toBe('invalid_parameter')
        }
      }
    }
    finally {
      config.mapshq.poi.enabled = true
    }
  })
})
