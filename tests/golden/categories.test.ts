import type { StreetDocument } from '../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { streetId } from '../../app/Data/StreetKey'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { detectCategoryQuery, listCategories, mapOvertureCategory, publicCategoryOf } from '../../app/Search/Query/CategoryDetector'
import { toPoiDocument } from '../../app/Data/Pois'
import { toSearchDocument } from '../../app/Data/StreetDocument'
import { suggest } from '../../app/Search/suggest'
import { place } from '../fixtures/pois'

/** A London pharmacy as Overture describes one: `basic_category` `pharmacy_and_drug_store`, public category `pharmacy`. */
function pharmacy(id: string, name: string, lat: number, lng: number, street: string, postcode: string, brand: string | null = null): StreetDocument {
  return poi(place({ id, name, alt_names: [], brand, category: 'pharmacy_and_drug_store', path: ['shopping', 'specialty_store', 'pharmacy_and_drug_store', 'pharmacy'], confidence: 0.9, sources: 2, country: 'GB', lat, lng, street_line: street, locality: 'London', postcode, region: null }))
}

function poi(row: ReturnType<typeof place>): StreetDocument {
  return toSearchDocument(toPoiDocument(row, 'GB')!)
}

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
    expect(mapOvertureCategory('pharmacy_and_drug_store')).toBe('pharmacy')
    expect(publicCategoryOf(['travel_and_transportation', 'fueling_station', 'ev_charging_station'])).toBe('ev_charging')
    expect(publicCategoryOf(['services_and_business', 'legal_service'], 'legal_service')).toBeUndefined()
    expect(listCategories('de').find(c => c.id === 'pharmacy')?.label).toBe('Apotheke')
  })

  it('orders nearby POIs strictly by distance when proximity is given, and returns category suggestions without location', async () => {
    const index = new MemoryStreetIndex()
    await index.createRelease('cat-golden')
    const docs: StreetDocument[] = [
      // Three pharmacies at increasing distance from (51.5074, -0.1278); the farthest is a brand, so more important.
      pharmacy('ph-far', 'Far Chemist', 51.5250, -0.1278, 'Euston Road', 'NW1 2RT', 'Boots'),
      pharmacy('ph-near', 'Trafalgar Pharmacy', 51.5080, -0.1280, 'Strand', 'WC2N 5DU'),
      pharmacy('ph-mid', 'Covent Garden Chemist', 51.5120, -0.1240, 'Long Acre', 'WC2E 9LA', 'Superdrug'),
      // Beyond the category radius: never answered, however close the others are.
      pharmacy('ph-oxford', 'Oxford Pharmacy', 51.7520, -1.2577, 'High Street', 'OX1 4AA', 'Boots'),
      // Unrelated coffee shop very close by — must NOT appear in pharmacy search
      poi(place({ id: 'cf-1', name: 'Monmouth Coffee', alt_names: [], category: 'coffee_shop', path: ['food_and_drink', 'non_alcoholic_beverage_venue', 'coffee_shop'], confidence: 0.95, sources: 2, country: 'GB', lat: 51.5075, lng: -0.1278, street_line: 'Monmouth Street', locality: 'London', postcode: 'WC2H 9EU', region: null })),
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
    const cfg = { minLength: 2, deadlineMs: 500, candidatesPerHypothesis: 10, probeStreets: 5, maxInterpolationGapMeters: 300, poi: true, categoryRadiusMeters: 25_000 }
    const london = { lat: 51.5074, lng: -0.1278 }

    // 1. Category query WITH proximity -> POIs ordered strictly by distance (nearest first, regardless of brand importance),
    //    none beyond the category radius (Oxford is ~83 km away).
    const nearRes = await suggest(
      { q: 'pharmacy near me', params: { proximity: london, types: ['poi'], limit: 5 } },
      deps,
      cfg,
    )
    expect(nearRes.body.results.map(r => r.properties?.name)).toEqual([
      'Trafalgar Pharmacy',
      'Covent Garden Chemist',
      'Far Chemist',
    ])
    expect(nearRes.body.results.every(r => r.placeType === 'poi' && r.properties?.category === 'pharmacy_and_drug_store')).toBe(true)
    expect(nearRes.body.results.every(r => (r.properties?.categories as string[] | undefined)?.includes('pharmacy'))).toBe(true)

    // A wider radius lets Oxford in, last.
    const wide = await suggest({ q: 'pharmacy near me', params: { proximity: london, types: ['poi'], limit: 5 } }, deps, { ...cfg, categoryRadiusMeters: 100_000 })
    expect(wide.body.results.map(r => r.properties?.name)).toEqual(['Trafalgar Pharmacy', 'Covent Garden Chemist', 'Far Chemist', 'Oxford Pharmacy'])

    // Points of interest are opt-in (#145): without types=poi a category phrase is no category search.
    const optIn = await suggest({ q: 'pharmacy near me', params: { proximity: london, limit: 5 } }, deps, cfg)
    expect(optIn.body.results.some(r => r.placeType === 'poi')).toBe(false)
    // Nor where the release serves none.
    const off = await suggest({ q: 'pharmacy near me', params: { proximity: london, types: ['poi'], limit: 5 } }, deps, { ...cfg, poi: false })
    expect(off.body.results.some(r => r.properties?.suggestion_kind === 'category')).toBe(false)

    // 2. Category query WITHOUT proximity or bbox -> category suggestion only (not an arbitrary global POI list).
    const noLocRes = await suggest(
      { q: 'pharmacy', params: { types: ['poi'], limit: 5, language: 'de' } },
      deps,
      cfg,
    )
    expect(noLocRes.body.results).toHaveLength(1)
    expect(noLocRes.body.results[0]!.id).toBe('mhq:category:pharmacy')
    expect(noLocRes.body.results[0]!.text).toBe('Apotheke')
    expect(noLocRes.body.results[0]!.properties?.suggestion_kind).toBe('category')

    // Forward geocoding has no place to answer a bare category with, so it searches the text instead.
    const complete = await suggest({ q: 'pharmacy', params: { types: ['poi'], limit: 5 }, complete: true }, deps, cfg)
    expect(complete.body.results.some(r => r.properties?.suggestion_kind === 'category')).toBe(false)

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
