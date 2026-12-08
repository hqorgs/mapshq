import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createGeocoder, GeocodingConfigError, GeocodingProviderError, geocodingDriverFromConfig, mapshqDriver } from '@stacksjs/maps'
import { bootContractApp, routerFetch } from '../../fixtures/contract'

/**
 * The Stacks `mapshq` geocoding driver (`@stacksjs/maps`, stacksjs/stacks#3564)
 * against MapsHQ's live `/v1` router (#195): every operation a Stacks app gets
 * by setting `MAPS_DRIVER=mapshq` after `buddy hq:connect mapshq`, with the
 * answers read the way the driver reads them.
 */

let apiKey = ''
let restore: () => Promise<void> = async () => {}

beforeAll(async () => {
  const app = await bootContractApp('stacks-driver-sample', 'stacks driver contract')
  apiKey = app.apiKey
  restore = app.restore
}, 60_000)

afterAll(async () => {
  await restore()
})

function geocoder(key = apiKey) {
  // `http://mapshq.test` stands for the `MAPSHQ_URL` hq:connect writes; the driver appends `/v1/<operation>`.
  return createGeocoder(mapshqDriver({ key, url: 'http://mapshq.test', fetch: routerFetch }))
}

describe('the Stacks mapshq driver against /v1 (#195)', () => {
  it('offers every operation', () => {
    const g = geocoder()
    for (const operation of ['search', 'suggest', 'retrieve', 'reverse', 'verify'] as const)
      expect(g.supports(operation)).toBe(true)
  })

  it('searches', async () => {
    const results = await geocoder().search('1600 Pennsylvania Ave NW, Washington', { limit: 3 })
    expect(results.length).toBeGreaterThan(0)
    expect(results[0]!.center.lat).toBeCloseTo(38.8977, 3)
    expect(results[0]!.center.lng).toBeCloseTo(-77.0365, 3)
    expect(results[0]!.text).toContain('Pennsylvania')
  })

  it('suggests, then retrieves a suggestion in the same session', async () => {
    const g = geocoder()
    const sessionToken = crypto.randomUUID()
    const suggestions = await g.suggest('1600 pennsy', { limit: 5, sessionToken })
    expect(suggestions.length).toBeGreaterThan(0)
    expect(suggestions[0]!.id).toMatch(/^mhq:/)
    expect(suggestions[0]!.text).toBeTruthy()

    const place = await g.retrieve(suggestions[0]!.id, { sessionToken })
    expect(place).not.toBeNull()
    expect(place!.center.lat).toBeCloseTo(38.8977, 3)
  })

  it('reverse geocodes', async () => {
    const results = await geocoder().reverse({ lat: 38.8977, lng: -77.0365 }, { limit: 3 })
    expect(Array.isArray(results)).toBe(true)
  })

  it('verifies an address at rooftop confidence', async () => {
    const verified = await geocoder().verify({
      line: '1600 Pennsylvania Ave NW',
      city: 'Washington',
      region: 'DC',
      postalCode: '20500',
      country: 'US',
    })
    expect(verified).not.toBeNull()
    expect(verified!.confidence).toBe('rooftop')
    expect(verified!.postalCode).toBe('20500')
    expect(verified!.source).toBeTruthy()
  })

  it('answers nothing for an empty query without a request', async () => {
    expect(await geocoder().search('   ')).toEqual([])
    expect(await geocoder().suggest('')).toEqual([])
  })

  it('reports a refused key as a provider error with its status', async () => {
    const refused = geocoder('mapshq_sk_invalid').search('1600 Pennsylvania Ave NW')
    await expect(refused).rejects.toBeInstanceOf(GeocodingProviderError)
    await expect(refused).rejects.toMatchObject({ driver: 'mapshq', status: 401 })
  })

  it('is chosen by config, and asks for a key when it has none', () => {
    expect(geocodingDriverFromConfig({ driver: 'mapshq', drivers: { mapshq: { key: apiKey, url: 'http://mapshq.test' } } }).name).toBe('mapshq')
    expect(() => geocodingDriverFromConfig({ driver: 'mapshq', drivers: { mapshq: { key: '' } } })).toThrow(GeocodingConfigError)
  })
})
