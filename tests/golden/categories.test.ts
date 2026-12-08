import type { StreetDocument } from '../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { streetId } from '../../app/Data/StreetKey'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { detectCategoryQuery, listCategories, mapOvertureCategory } from '../../app/Search/Query/CategoryDetector'
import { toPoiDocument } from '../../app/Search/Schemas/pois'
import { suggest } from '../../app/Search/suggest'

describe('category search over POIs (#151)', () => {
  it('detects whole-query and localized proximity category queries without hijacking addresses', () => {
    expect(detectCategoryQuery('pharmacy')).toMatchObject({ id: 'pharmacy', proximityIntent: false })
    expect(detectCategoryQuery('coffee near me')).toMatchObject({ id: 'coffee', proximityIntent: true })
    expect(detectCategoryQuery('café près de moi', 'fr')).toMatchObject({ id: 'coffee', label: 'Café', proximityIntent: true })
    expect(detectCategoryQuery('Apotheke in der Nähe', 'de')).toMatchObject({ id: 'pharmacy', label: 'Apotheke', proximityIntent: true })
    expect(detectCategoryQuery('farmacia cerca de mi', 'es')).toMatchObject({ id: 'pharmacy', label: 'Farmacia', proximityIntent: true })
    expect(detectCategoryQuery('supermarkt in de buurt', 'nl')).toMatchObject({ id: 'grocery', proximityIntent: true })
    expect(detectCategoryQuery('kahvila lähellä', 'fi')).toMatchObject({ id: 'coffee', label: 'Kahvila', proximityIntent: true })

    // Addresses containing category words must NEVER be detected as category queries!
    expect(detectCategoryQuery('10 Park Lane')).toBeNull()
    expect(detectCategoryQuery('Bank Street London')).toBeNull()
    expect(detectCategoryQuery('221B Baker Street')).toBeNull()
    expect(detectCategoryQuery('15 Station Road')).toBeNull()

    expect(mapOvertureCategory('coffee_shop')).toBe('coffee')
    expect(mapOvertureCategory('gas_station')).toBe('fuel')
    expect(listCategories('de').find(c => c.id === 'pharmacy')?.label).toBe('Apotheke')
  })

  it('orders nearby POIs strictly by distance when proximity is given, and returns category suggestions without location', async () => {
    const index = new MemoryStreetIndex()
    await index.createRelease('cat-golden')
    const docs: StreetDocument[] = [
      // Three pharmacies at increasing distance from (51.5074, -0.1278)
      toPoiDocument({ id: 'ph-far', name: 'Far Chemist', category: 'pharmacy', confidence: 0.99, brand: 'Boots', hasContact: true, country: 'GB', lat: 51.5250, lng: -0.1278, street: 'Euston Road', locality: 'London', postcode: 'NW1 2RT' }),
      toPoiDocument({ id: 'ph-near', name: 'Trafalgar Pharmacy', category: 'pharmacy', confidence: 0.85, hasContact: true, country: 'GB', lat: 51.5080, lng: -0.1280, street: 'Strand', locality: 'London', postcode: 'WC2N 5DU' }),
      toPoiDocument({ id: 'ph-mid', name: 'Covent Garden Chemist', category: 'pharmacy', confidence: 0.95, brand: 'Superdrug', hasContact: true, country: 'GB', lat: 51.5120, lng: -0.1240, street: 'Long Acre', locality: 'London', postcode: 'WC2E 9LA' }),
      // Unrelated coffee shop very close by — must NOT appear in pharmacy search
      toPoiDocument({ id: 'cf-1', name: 'Monmouth Coffee', category: 'coffee_shop', publicCategory: 'coffee', confidence: 0.95, hasContact: true, country: 'GB', lat: 51.5075, lng: -0.1278, street: 'Monmouth Street', locality: 'London', postcode: 'WC2H 9EU' }),
      // A street containing a category word ("Park Lane")
      {
        id: streetId({ country: 'GB', region: '', locality: 'London', street: 'Park Lane' }).toString(),
        kind: 'street',
        name: 'park ln',
        name_alt: ['park lane'],
        locality: ['london'],
        country: 'GB',
        location: { lat: 51.5085, lng: -0.1538 },
        importance: 1000,
        display: { street: 'Park Lane', locality: 'London', postcode: 'W1K' },
        source: 'os-open-names',
      },
    ]
    await index.import('cat-golden', docs)
    await index.activate('cat-golden')

    const deps = { index, attribution: () => 'Overture Maps Foundation' }
    const cfg = { minLength: 2, deadlineMs: 500, candidatesPerHypothesis: 10, probeStreets: 5, maxInterpolationGapMeters: 300 }

    // 1. Category query WITH proximity -> POIs ordered strictly by distance (nearest first, regardless of brand importance).
    const nearRes = await suggest(
      { q: 'pharmacy near me', params: { proximity: { lat: 51.5074, lng: -0.1278 }, limit: 5 } },
      deps,
      cfg,
    )
    expect(nearRes.body.results.map(r => r.properties?.name)).toEqual([
      'Trafalgar Pharmacy',
      'Covent Garden Chemist',
      'Far Chemist',
    ])
    expect(nearRes.body.results.every(r => r.placeType === 'poi' && r.properties?.category === 'pharmacy')).toBe(true)

    // 2. Category query WITHOUT proximity or bbox -> category suggestion only (not an arbitrary global POI list).
    const noLocRes = await suggest(
      { q: 'pharmacy', params: { limit: 5, language: 'de' } },
      deps,
      cfg,
    )
    expect(noLocRes.body.results).toHaveLength(1)
    expect(noLocRes.body.results[0]!.id).toBe('mhq:category:pharmacy')
    expect(noLocRes.body.results[0]!.text).toBe('Apotheke')
    expect(noLocRes.body.results[0]!.properties?.suggestion_kind).toBe('category')

    // 3. Address query containing a category word ("Park Lane London") still resolves as a street/address!
    const addrRes = await suggest(
      { q: 'Park Lane London', params: { countries: ['GB'], limit: 5 } },
      deps,
      cfg,
    )
    expect(addrRes.body.results.length).toBeGreaterThan(0)
    expect(addrRes.body.results[0]!.placeType).toBe('address')
    expect(addrRes.body.results[0]!.properties?.street).toBe('Park Lane')
  })
})
