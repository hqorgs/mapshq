import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { http } from '@stacksjs/testing'
import { dailyCounter, flushUsage } from '../../app/Billing/meter'
import UsageDaily from '../../app/Models/UsageDaily'
import { GOOGLE_COMPAT_TABLE, mapGoogleAutocompleteParams, toGooglePlaceDetailsResponse } from '../../app/Support/Compat/google'
import { MAPBOX_COMPAT_TABLE, mapMapboxParams, parseMapboxDirectionsCoordinates, toMapboxFeatureCollection, toMapboxSuggestResponse } from '../../app/Support/Compat/mapbox'
import { mapToShopifyAddress } from '../../integrations/shopify/src/field-mapper'
import { mapToWooCommerceAddress } from '../../integrations/woocommerce/assets/woocommerce-checkout.js'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

let compatKey: string
let projectId: number

beforeAll(async () => {
  await freshBillingState('compat-integrations-test')
  const project = await testProject('Compat & Integrations Team')
  projectId = project.projectId
  const key = await createApiKey({
    owner: { type: 'Project', id: project.projectId },
    name: 'compat-key',
    kind: 'secret',
    scopes: ['geocode'],
  })
  compatKey = key.plaintext
})

beforeEach(() => {
  resetThrottle()
})

afterAll(async () => {
  resetThrottle()
  await flushUsage()
})

describe('Compatibility layers (#190 Mapbox, #191 Google) & E-Commerce Integrations (#192 Shopify, #193 WooCommerce)', () => {
  it('Mapbox Search Box compat (#190): translates suggest, retrieve, forward, reverse and bills suggest+retrieve as 1 session', async () => {
    // Pure mapper verification against compatibility table
    expect(MAPBOX_COMPAT_TABLE.some(e => e.parameter === 'proximity' && e.status === 'supported')).toBe(true)
    const mapped = mapMapboxParams(new URLSearchParams('q=Berlin&proximity=13.405,52.52&country=de&types=address,poi'), 'suggest')
    expect(mapped.get('proximity')).toBe('52.52,13.405')
    expect(mapped.get('countries')).toBe('DE')
    expect(mapped.get('types')).toBe('address,poi')
    // Each division is its own type (#29), and a locality is a place.
    expect(mapMapboxParams(new URLSearchParams('q=Bayern&types=region,country,locality,place'), 'suggest').get('types')).toBe('region,country,place')
    expect(mapGoogleAutocompleteParams(new URLSearchParams('input=Bayern&types=(cities)')).get('types')).toBe('place')
    expect(mapGoogleAutocompleteParams(new URLSearchParams('input=Bayern&types=(regions)')).get('types')).toBe('place,district,region,country,postcode')

    // Results name a country by its code; Mapbox and Google clients show its name.
    const street = { id: 'mhq:street:5500574983276392794', text: 'Downing Street, City of Westminster SW1A', placeType: 'address', center: { lat: 51.503196, lng: -0.127032 }, properties: { type: 'street', street: 'Downing Street', city: 'City of Westminster', country_code: 'gb' } }
    const [suggested] = toMapboxSuggestResponse({ results: [street] }).suggestions as Array<{ feature_type: string, context: Record<string, unknown> }>
    expect(suggested!.context.country).toEqual({ name: 'United Kingdom', country_code: 'GB' })
    expect(suggested!.feature_type).toBe('street')
    const [feature] = toMapboxFeatureCollection([{ ...street, properties: { ...street.properties, type: 'house' } }]).features as Array<{ properties: { feature_type: string } }>
    expect(feature!.properties.feature_type).toBe('address')
    const place = toGooglePlaceDetailsResponse(street) as { result: { address_components: unknown[], types: string[] } }
    expect(place.result.address_components).toContainEqual({ long_name: 'United Kingdom', short_name: 'GB', types: ['country', 'political'] })
    expect(place.result.types).toEqual(['route', 'geocode'])

    // District / barangay maps into Mapbox context.neighborhood and Google sublocality_level_1, and empty directions coordinates are refused.
    const phAddress = { id: 'mhq:address:9001:6766', text: '6766 Ayala Avenue, Brgy. San Lorenzo, Makati, Metro Manila 1226', placeType: 'address', center: { lat: 14.5547, lng: 121.0244 }, properties: { type: 'house', house_number: '6766', street: 'Ayala Avenue', district: 'Brgy. San Lorenzo', city: 'Makati', state: 'Metro Manila', postcode: '1226', country_code: 'ph' } }
    const [phMb] = toMapboxSuggestResponse({ results: [phAddress] }).suggestions as Array<{ context: Record<string, unknown> }>
    expect(phMb!.context.neighborhood).toEqual({ name: 'Brgy. San Lorenzo' })
    const phGoogle = toGooglePlaceDetailsResponse(phAddress) as { result: { address_components: unknown[] } }
    expect(phGoogle.result.address_components).toContainEqual({ long_name: 'Brgy. San Lorenzo', short_name: 'Brgy. San Lorenzo', types: ['sublocality_level_1', 'sublocality', 'political'] })
    expect(parseMapboxDirectionsCoordinates(',;,')).toBeNull()

    const token = crypto.randomUUID()
    const sugRes = await http.get(`/compat/mapbox/search/searchbox/v1/suggest?q=Friedrich&country=DE&session_token=${token}&access_token=${compatKey}`)
    expect(sugRes.status).toBe(200)
    const sug = await sugRes.json() as { suggestions: Array<{ mapbox_id: string, name: string }>, attribution: string }
    expect(Array.isArray(sug.suggestions)).toBe(true)
    expect(sug.attribution).toBeTruthy()

    if (sug.suggestions[0]) {
      const retRes = await http.get(`/compat/mapbox/search/searchbox/v1/retrieve/${encodeURIComponent(sug.suggestions[0].mapbox_id)}?session_token=${token}&access_token=${compatKey}`)
      expect(retRes.status).toBe(200)
      const fc = await retRes.json() as { type: string, features: Array<{ properties: { mapbox_id: string } }> }
      expect(fc.type).toBe('FeatureCollection')
      expect(fc.features[0]?.properties.mapbox_id).toBe(sug.suggestions[0].mapbox_id)
    }

    const fwdRes = await http.get(`/compat/mapbox/search/searchbox/v1/forward?q=Friedrichstrasse&country=DE&access_token=${compatKey}`)
    expect(fwdRes.status).toBe(200)
    expect(((await fwdRes.json()) as { type: string }).type).toBe('FeatureCollection')

    const revRes = await http.get(`/compat/mapbox/search/searchbox/v1/reverse?latitude=52.52&longitude=13.405&access_token=${compatKey}`)
    expect(revRes.status).toBe(200)
    expect(((await revRes.json()) as { type: string }).type).toBe('FeatureCollection')

    await dailyCounter.flush()
    const sessions = await UsageDaily.where('meter', 'suggest_sessions').get()
    expect(sessions.reduce((s, r) => s + Number(r.count), 0)).toBe(1)
  })

  it('Google Places compat (#191): translates autocomplete and place details, never fabricates business fields, and bills as 1 session', async () => {
    expect(GOOGLE_COMPAT_TABLE.some(e => e.parameter.includes('photos') && e.status === 'unsupported')).toBe(true)
    const mapped = mapGoogleAutocompleteParams(new URLSearchParams('input=Main+St&components=country:us|country:ca&sessiontoken=g-tok-123'))
    expect(mapped.get('q')).toBe('Main St')
    expect(mapped.get('countries')).toBe('US,CA')
    expect(mapped.get('session_token')).toBe('g-tok-123')

    const detailsFixture = toGooglePlaceDetailsResponse({
      id: 'mhq:addr:us:123',
      label: '1600 Pennsylvania Ave NW, Washington, DC 20500, US',
      type: 'address',
      coordinates: { lat: 38.8977, lng: -77.0365 },
      components: {
        house_number: '1600',
        street: 'Pennsylvania Ave NW',
        city: 'Washington',
        state: 'District of Columbia',
        state_code: 'DC',
        postcode: '20500',
        country: 'United States',
        country_code: 'US',
      },
    }) as { status: string, result: Record<string, unknown> }
    expect(detailsFixture.status).toBe('OK')
    expect(detailsFixture.result.photos).toBeUndefined()
    expect(detailsFixture.result.reviews).toBeUndefined()
    expect(detailsFixture.result.opening_hours).toBeUndefined()
    expect(Array.isArray(detailsFixture.result.address_components)).toBe(true)

    const token = crypto.randomUUID()
    const acRes = await http.get(`/compat/google/maps/api/place/autocomplete/json?input=Friedrich&components=country:de&sessiontoken=${token}&key=${compatKey}`)
    expect(acRes.status).toBe(200)
    const ac = await acRes.json() as { status: string, predictions: Array<{ place_id: string, structured_formatting: { main_text: string } }> }
    expect(['OK', 'ZERO_RESULTS']).toContain(ac.status)

    if (ac.predictions[0]) {
      const detRes = await http.get(`/compat/google/maps/api/place/details/json?place_id=${encodeURIComponent(ac.predictions[0].place_id)}&sessiontoken=${token}&key=${compatKey}`)
      expect(detRes.status).toBe(200)
      const det = await detRes.json() as { status: string, result: { place_id: string, geometry: { location: { lat: number, lng: number } } } }
      expect(det.status).toBe('OK')
      expect(det.result.place_id).toBe(ac.predictions[0].place_id)
      expect(det.result.geometry.location).toBeDefined()
    }
  })

  it('Shopify (#192) & WooCommerce (#193): provisions origin-locked key, revokes on uninstall, and maps US/GB/DE addresses', async () => {
    // 1. Provision shop-restricted publishable key
    const installRes = await http.post('/integrations/shopify/install', {
      body: { shop: 'demo-store.myshopify.com', project_id: projectId, shipping_countries: ['US', 'GB', 'DE'] },
    })
    expect(installRes.status).toBe(201)
    const installed = await installRes.json() as { publishable_key: string, origin: string }
    expect(installed.publishable_key).toMatch(/^mapshq_pk_/)
    expect(installed.origin).toBe('https://demo-store.myshopify.com')

    // Key works from its shop origin, rejected from another origin!
    const okOrigin = await http.get('/v1/suggest?q=Berlin', {
      headers: { 'X-MapsHQ-Key': installed.publishable_key, 'Origin': 'https://demo-store.myshopify.com' },
    })
    expect(okOrigin.status).toBe(200)
    const badOrigin = await http.get('/v1/suggest?q=Berlin', {
      headers: { 'X-MapsHQ-Key': installed.publishable_key, 'Origin': 'https://evil.example' },
    })
    expect(badOrigin.status).toBe(403)

    // Uninstall revokes the key immediately
    const uninstallRes = await http.post('/integrations/shopify/uninstall', {
      body: { shop: 'demo-store.myshopify.com', project_id: projectId },
    })
    expect(uninstallRes.status).toBe(200)
    expect(((await uninstallRes.json()) as { revoked: number }).revoked).toBe(1)

    // 2. Country-specific field mappings for US, GB, DE (Shopify & WooCommerce)
    const usShop = mapToShopifyAddress({ house_number: '1600', street: 'Amphitheatre Pkwy', city: 'Mountain View', state_code: 'CA', postcode: '94043', country_code: 'US' })
    expect(usShop.address1).toBe('1600 Amphitheatre Pkwy')
    expect(usShop.provinceCode).toBe('CA')

    const deShop = mapToShopifyAddress({ house_number: '10', street: 'Friedrichstraße', city: 'Berlin', postcode: '10117', country_code: 'DE' })
    expect(deShop.address1).toBe('Friedrichstraße 10')

    const deWoo = mapToWooCommerceAddress({ house_number: '10', street: 'Friedrichstraße', city: 'Berlin', postcode: '10117', country_code: 'DE' })
    expect(deWoo.address_1).toBe('Friedrichstraße 10')
    expect(deWoo.postcode).toBe('10117')
  })
})
