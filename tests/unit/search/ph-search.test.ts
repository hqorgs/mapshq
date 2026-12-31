import type { GoldenRow } from '../../../app/Search/golden'
import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { evaluateGolden, expandRows, judgeGolden } from '../../../app/Search/golden'
import { readGoldenFile } from '../../../app/Search/goldenSearch'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import phProfile from '../../../app/Search/profiles/ph'
import { reverse } from '../../../app/Search/reverse'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { phSampleDocuments, phSampleStore } from '../../fixtures/ph-sample'

let index: MemoryStreetIndex
let deps: SuggestDeps

beforeAll(async () => {
  index = new MemoryStreetIndex()
  await index.createRelease('ph-sample')
  await index.import('ph-sample', phSampleDocuments())
  await index.activate('ph-sample')
  deps = {
    index,
    store: phSampleStore(),
    release: 'ph-sample',
    attribution: sources => sources.join('; '),
  }
})

async function ask(q: string, params: Parameters<typeof suggest>[0]['params'] = {}) {
  return suggest({ q, params: { limit: 5, ...params } }, deps, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 5_000 })
}

describe('Philippines (PH) end-to-end search, suggest, geocode, and reverse (#406)', () => {
  it('ranks Metro Manila addresses across Makati, BGC/Taguig, Quezon City, Manila, and Pasig', async () => {
    const cases: Array<[string, string, string]> = [
      ['6766 Ayala Ave, Makati 1226', '6766 Ayala Avenue', 'Makati'],
      ['Unit 12A 5/F Enterprise Center, 6766 Ayala Ave, Makati', '6766 Ayala Avenue', 'Makati'],
      ['9 32nd St, BGC, Taguig 1634', '9 32nd Street', 'Taguig'],
      ['9 32nd St, Bonifacio Global City', '9 32nd Street', 'Taguig'],
      ['299 Katipunan Ave, QC 1108', '299 Katipunan Avenue', 'Quezon City'],
      ['2400 EDSA, Quezon City', '2400 Epifanio de los Santos Avenue', 'Quezon City'],
      ['123 Rizal Ave cor. Recto Ave, Sta. Cruz, Manila 1003', '123 Rizal Avenue', 'Manila'],
      ['16 Emerald Ave, Ortigas, Pasig 1605', '16 Emerald Avenue', 'Pasig'],
      ['450 Chino Roces Ave. Ext., Makati', '450 Chino Roces Avenue Extension', 'Makati'],
      ['150 Paseo de Roxas, Legaspi Village, Makati', '150 Paseo de Roxas', 'Makati'],
    ]
    for (const [query, expectedPrefix, expectedCity] of cases) {
      const { body } = await ask(query, { countries: ['PH'] })
      expect(body.results.length, query).toBeGreaterThan(0)
      const top = body.results[0]!
      expect(top.text, query).toContain(expectedPrefix)
      expect(top.properties?.city, query).toBe(expectedCity)
      expect(top.properties?.country_code, query).toBe('ph')
      expect(top.properties?.confidence, query).toBe('rooftop')
    }
  })

  it('resolves Philippine Blk/Lot subdivision addresses in every common notation', async () => {
    for (const query of [
      'Blk 5 Lot 12 Sampaguita St, BF Homes Subd, Parañaque 1720',
      'Block 5, Lot 12 Sampaguita Street, BF Homes Subdivision, Paranaque',
      'B5 L12 Sampaguita St, Paranaque',
      'Lot 12 Blk 5 Sampaguita St, Paranaque',
    ]) {
      const { body } = await ask(query, { countries: ['PH'] })
      expect(body.results.length, query).toBeGreaterThan(0)
      const top = body.results[0]!
      expect(top.text, query).toContain('Blk 5 Lot 12 Sampaguita Street')
      expect(top.properties?.district, query).toBe('Brgy. BF Homes')
      expect(top.properties?.city, query).toBe('Parañaque')
      expect(top.properties?.confidence, query).toBe('rooftop')
    }
  })

  it('ranks Cebu City, Davao City, and Filipino street types accurately', async () => {
    const cebu = await ask('100 Osmena Blvd, Cebu City 6000', { countries: ['PH'] })
    expect(cebu.body.results[0]?.text).toContain('100 Osmeña Boulevard')
    expect(cebu.body.results[0]?.properties?.city).toBe('Cebu City')
    expect(cebu.body.results[0]?.properties?.confidence).toBe('rooftop')

    const davao = await ask('200 JP Laurel Ave, Davao City 8000', { countries: ['PH'] })
    expect(davao.body.results[0]?.text).toContain('200 J.P. Laurel Avenue')
    expect(davao.body.results[0]?.properties?.city).toBe('Davao City')
    expect(davao.body.results[0]?.properties?.confidence).toBe('rooftop')

    const kalye = await ask('88 Kly. Mabini, Brgy. Pob., Makati', { countries: ['PH'] })
    expect(kalye.body.results[0]?.text).toContain('88 Kalye Mabini')
    expect(kalye.body.results[0]?.properties?.district).toBe('Brgy. Poblacion')
    expect(kalye.body.results[0]?.properties?.confidence).toBe('rooftop')

    const kalyeNoComma = await ask('88 kalye mabini brgy poblacion makati', { countries: ['PH'] })
    expect(kalyeNoComma.body.results[0]?.text).toContain('88 Kalye Mabini')
    expect(kalyeNoComma.body.results[0]?.properties?.city).toBe('Makati')
  })

  it('disambiguates real Philippine barangays across Makati, Mandaluyong, Quezon City, Manila, Cebu City, Davao City, and Bohol', async () => {
    const cases: Array<[string, string]> = [
      ['Brgy. Poblacion, Makati', 'Brgy. Poblacion, Makati'],
      ['Brgy. Poblacion, Makati City', 'Brgy. Poblacion, Makati'],
      ['Bgy. Pob., Makati, NCR', 'Brgy. Poblacion, Makati'],
      ['Brgy. Poblacion, Mandaluyong', 'Brgy. Poblacion, Mandaluyong'],
      ['Brgy. Loyola Heights, QC', 'Brgy. Loyola Heights, Quezon City'],
      ['Brgy. Sta. Cruz, Manila', 'Brgy. Sta. Cruz, Manila'],
      ['Brgy. Santa Cruz, Manila', 'Brgy. Sta. Cruz, Manila'],
      ['Barangay Apas, Cebu City', 'Brgy. Apas, Cebu City'],
      ['Brgy. Lahug, Cebu City', 'Brgy. Lahug, Cebu City'],
      ['Brgy. Buhangin, Davao City', 'Brgy. Buhangin, Davao City'],
      ['Brgy. Poblacion, Valencia, Bohol', 'Brgy. Poblacion, Valencia'],
    ]
    for (const [query, expected] of cases) {
      const { body } = await ask(query, { countries: ['PH'] })
      expect(body.results.length, query).toBeGreaterThan(0)
      expect(body.results[0]?.text, query).toContain(expected)
    }
  })

  it('auto-detects PH queries without countries=PH from Filipino markers, country names, and proximity', async () => {
    const byMarker = await ask('Brgy. Poblacion, Makati')
    expect(byMarker.body.results[0]?.properties?.country_code).toBe('ph')
    expect(byMarker.body.results[0]?.text).toContain('Brgy. Poblacion, Makati')

    const byBlkLot = await ask('Blk 5 Lot 12 Sampaguita St, Paranaque')
    expect(byBlkLot.body.results[0]?.properties?.country_code).toBe('ph')
    expect(byBlkLot.body.results[0]?.text).toContain('Blk 5 Lot 12 Sampaguita Street')

    const byCountry = await ask('6766 Ayala Ave, Makati, Philippines')
    expect(byCountry.body.results[0]?.properties?.country_code).toBe('ph')
    expect(byCountry.body.results[0]?.text).toContain('6766 Ayala Avenue')

    const byProximity = await ask('6766 Ayala Ave', { proximity: { lat: 14.5547, lng: 121.0244 } })
    expect(byProximity.body.results[0]?.properties?.country_code).toBe('ph')
    expect(byProximity.body.results[0]?.text).toContain('6766 Ayala Avenue')
  })

  it('validates the full tests/golden/ph.jsonl suite and passes all sample-covered clean, prefix, and typo variants', async () => {
    const allGolden = readGoldenFile('tests/golden/ph.jsonl')
    expect(allGolden.length).toBeGreaterThanOrEqual(100)
    expect(new Set(allGolden.map(r => r.q)).size).toBe(allGolden.length)
    expect(allGolden.every(r => r.country === 'PH' && (r.expectText || r.expectId))).toBe(true)
    // Cebu City and Davao City have no barangay named bare Poblacion in PSA PSGC or GeoNames.
    expect(allGolden.some(r => r.q === 'brgy poblacion cebu city' || r.q === 'brgy poblacion davao city')).toBe(false)

    // Run every sample-covered golden row (first 18 core streets/addresses) plus sample barangay rows against phSampleDocuments.
    const sampleRows: GoldenRow[] = [
      ...allGolden.slice(0, 18),
      { q: 'brgy poblacion makati', class: 'clean', country: 'PH', countries: ['PH'], expectText: 'Poblacion, Makati' },
      { q: 'brgy apas cebu city', class: 'clean', country: 'PH', countries: ['PH'], expectText: 'Apas, Cebu City' },
      { q: 'brgy buhangin davao city', class: 'clean', country: 'PH', countries: ['PH'], expectText: 'Buhangin, Davao City' },
    ]
    const rows = expandRows(sampleRows, 1)
    const search = async ({ q, countries, types, proximity }: Pick<GoldenRow, 'q' | 'countries' | 'types' | 'proximity'>) => {
      const { body } = await ask(q, { ...(countries ? { countries } : {}), ...(types ? { types } : {}), ...(proximity ? { proximity } : {}) })
      return body.results.map(r => ({ id: r.id, text: r.text }))
    }
    const reports = await evaluateGolden(rows, search)
    const misses = reports.flatMap(r => r.failures.map(f => `${f.class} ${JSON.stringify(f.q)} rank ${f.rank ?? '-'}`))
    expect(misses).toEqual([])
    expect(judgeGolden(reports, { clean: 1, typo: 1 }).ok).toBe(true)

    for (const [query, expected] of [
      ['ayalla ave makati', 'Ayala Avenue'],
      ['katipunn ave quezon city', 'Katipunan Avenue'],
      ['osmena boulvard cebu city', 'Osmeña Boulevard'],
      ['rizal ave cor recto ave manial', 'Rizal Avenue'],
      ['brgy poblacoin makati', 'Brgy. Poblacion, Makati'],
    ] as const) {
      const { body } = await ask(query, { countries: ['PH'] })
      expect(body.results[0]?.text, query).toContain(expected)
    }
  })

  it('reverse-geocodes Metro Manila, Cebu City, and Davao City coordinates to rooftop addresses', async () => {
    const revDeps = {
      index,
      store: phSampleStore(),
      attribution: (sources: readonly string[]) => sources.join('; '),
    }
    const makati = await reverse({ lat: 14.5547, lng: 121.0244 }, 3, revDeps)
    expect(makati.precision).toBe('address')
    expect(makati.results[0]?.text).toContain('6766 Ayala Avenue')
    expect(makati.results[0]?.properties?.district).toBe('Brgy. San Lorenzo')
    expect(makati.results[0]?.properties?.city).toBe('Makati')

    const bgc = await reverse({ lat: 14.5515, lng: 121.0510 }, 3, revDeps)
    expect(bgc.precision).toBe('address')
    expect(bgc.results[0]?.text).toContain('1 32nd Street')
    expect(bgc.results[0]?.properties?.city).toBe('Taguig')

    const cebu = await reverse({ lat: 10.3157, lng: 123.8854 }, 3, revDeps)
    expect(cebu.precision).toBe('address')
    expect(cebu.results[0]?.text).toContain('100 Osmeña Boulevard')
    expect(cebu.results[0]?.properties?.city).toBe('Cebu City')

    const davao = await reverse({ lat: 7.0906, lng: 125.6128 }, 3, revDeps)
    expect(davao.precision).toBe('address')
    expect(davao.results[0]?.text).toContain('200 J.P. Laurel Avenue')
    expect(davao.results[0]?.properties?.city).toBe('Davao City')
  })

  it('resolves EDSA full name and spaced paired initials against Overture-style PH streets (#406)', async () => {
    const overtureIndex = new MemoryStreetIndex()
    await overtureIndex.createRelease('ph-overture')
    const mkStreet = (id: string, street: string, locality: string, region: string) => {
      const { name, alt } = canonicalStreet(street, phProfile)
      return {
        id,
        kind: 'street' as const,
        name,
        name_alt: alt,
        locality: [locality.toLowerCase()],
        region: [region.toLowerCase()],
        postcodes: [],
        country: 'PH',
        location: { lat: 14.6, lng: 121.0 },
        importance: 5000,
        display: { street, locality, region },
        addresses: 5,
        source: 'overture-business-ph',
      }
    }
    await overtureIndex.import('ph-overture', [
      mkStreet('1', 'EDSA', 'Quezon City', 'Metro Manila'),
      mkStreet('2', 'JP Laurel Avenue', 'Davao City', 'Davao del Sur'),
      mkStreet('3', 'JP Rizal Avenue', 'Makati', 'Metro Manila'),
      mkStreet('4', 'TM Kalaw Street', 'Manila', 'Metro Manila'),
      mkStreet('5', 'CP Garcia Avenue', 'Quezon City', 'Metro Manila'),
      mkStreet('6', 'Laurel Street', 'Davao City', 'Davao del Sur'),
      mkStreet('7', 'Rizal Avenue', 'Makati', 'Metro Manila'),
      mkStreet('8', 'Kalaw Street', 'Manila', 'Metro Manila'),
      mkStreet('9', 'Garcia Avenue', 'Quezon City', 'Metro Manila'),
      mkStreet('10', 'Ayala Avenue', 'Makati', 'Metro Manila'),
      mkStreet('11', 'Katipunan Avenue', 'Quezon City', 'Metro Manila'),
      mkStreet('12', 'Sampaguita Street', 'Parañaque', 'Metro Manila'),
    ])
    await overtureIndex.activate('ph-overture')
    const overtureDeps: SuggestDeps = { index: overtureIndex, store: null, release: 'ph-overture', attribution: s => s.join('; ') }
    const cases: Array<[string, string]> = [
      ['epifanio de los santos avenue quezon city', 'EDSA, Quezon City'],
      ['j.p. laurel avenue davao city', 'JP Laurel Avenue, Davao City'],
      ['jose p laurel avenue davao city', 'JP Laurel Avenue, Davao City'],
      ['j.p. rizal avenue makati', 'JP Rizal Avenue, Makati'],
      ['t.m. kalaw street manila', 'TM Kalaw Street, Manila'],
      ['c.p. garcia avenue quezon city', 'CP Garcia Avenue, Quezon City'],
      // Unlabelled subdivision, village, and barangay segments drop cleanly against city-only Overture streets.
      ['6766 Ayala Ave, Salcedo Village, Makati', 'Ayala Avenue, Makati'],
      ['#123 Katipunan Ave, Loyola Heights, Quezon City 1108', 'Katipunan Avenue, Quezon City'],
      ['Blk 5 Lot 12 Sampaguita St, BF Homes Subd, Parañaque 1720', 'Sampaguita Street, Parañaque'],
    ]
    for (const [query, expected] of cases) {
      const { body } = await suggest({ q: query, params: { countries: ['PH'], limit: 3 } }, overtureDeps, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 5_000 })
      expect(body.results[0]?.text, query).toContain(expected)
    }
  })
})
