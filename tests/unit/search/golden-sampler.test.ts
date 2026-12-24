import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { decodeFeatureId } from '../../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { expandRows } from '../../../app/Search/golden'
import { sampleGoldenRows } from '../../../app/Search/goldenSampler'
import { loadRelease } from '../../../app/Search/release'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { openStoreFile } from '../../../app/Search/tier2/reader'
import { fromDegrees } from '../../../app/Search/tier2/codec'
import { postcodeId } from '../../../app/Data/Postcodes'
import { SAMPLE_STREETS, sampleDocuments } from '../../fixtures/sample'

const dir = mkdtempSync(join(tmpdir(), 'mapshq-golden-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

beforeAll(async () => {
  // Tier 1: the fixture's documents as import lines; Tier 2: the fixture's numbers.
  const lines = sampleDocuments().map(d => JSON.stringify({
    id: d.id, name: d.name, name_alt: d.name_alt ?? [], locality: d.locality, region: d.region ?? [], postcodes: d.postcodes ?? [],
    country: d.country, location: [d.location.lat, d.location.lng], bbox: d.bbox ?? [d.location.lng, d.location.lat, d.location.lng, d.location.lat],
    importance: d.importance, n_addr: d.addresses ?? 1, d_street: d.display?.street ?? d.name, d_locality: d.display?.locality ?? '',
    d_region: d.display?.region ?? '', d_postcode: d.display?.postcode ?? '', source: 'sample',
  }))
  writeFileSync(join(dir, 'streets-sample.jsonl'), `${lines.join('\n')}\n`)
  // Great Britain at street level (#26): two streets without house numbers,
  // one name shared by two clustered halves, and unit postcodes under one area.
  const gbStreet = (id: string, name: string, display: string, locality: string, lat: number) => JSON.stringify({
    id, name, name_alt: [], locality: [locality.toLowerCase()], region: ['scotland'], postcodes: [], country: 'GB', location: [lat, -3.19], bbox: [-3.19, lat, -3.19, lat],
    importance: 10, n_addr: 0, d_street: display, d_locality: locality, d_region: 'Scotland', d_postcode: '', source: 'os-open-names',
  })
  writeFileSync(join(dir, 'streets-gb.jsonl'), `${[
    gbStreet('5001', 'princes street', 'Princes Street', 'Edinburgh', 55.951),
    gbStreet('5002', 'long road', 'Long Road', 'Leith', 55.97),
    gbStreet('5003', 'long road', 'Long Road', 'Leith', 55.99),
  ].join('\n')}\n`)
  writeFileSync(join(dir, 'postcodes-gb.jsonl'), `${JSON.stringify({
    id: postcodeId('GB', 'eh2'), kind: 'postcode', name: 'eh2', name_alt: [], locality: ['edinburgh'], region: ['scotland'], postcodes: ['eh2'], country: 'GB',
    location: [55.953, -3.196], bbox: [-3.2, 55.95, -3.19, 55.956], importance: 30, n_addr: 0, d_street: 'EH2', d_locality: 'Edinburgh', d_region: 'Scotland', d_postcode: 'EH2', source: 'os-open-names',
  })}\n`)
  const unit = (code: string, lat: number) => ({ code, lat, lon: -3.196, addresses: 0, min_lon: -3.196, min_lat: lat, max_lon: -3.196, max_lat: lat, locality: 'Edinburgh', region: 'Scotland', source: 'os-open-names' })
  // EH99 has no area document in the release, so its unit is never sampled.
  await buildAddressStore([], { outDir: dir, shard: 'gb', postcodes: [unit('EH22AB', 55.952), unit('EH24AD', 55.954), unit('EH991SP', 55.952)] })

  for (const country of ['us', 'de']) {
    const streets = SAMPLE_STREETS.filter(s => s.country.toLowerCase() === country).map(s => ({
      id: BigInt(s.id),
      addresses: s.numbers.map(([houseNumber, placement, north]) => ({ houseNumber, placement, latE6: fromDegrees(s.lat + north / 111_320), lngE6: fromDegrees(s.lng), postcode: s.postcode, source: 'sample' })),
    }))
    await buildAddressStore(streets, { outDir: dir, shard: country, verify: true })
  }
})

describe('golden rows sampled from a release (#59)', () => {
  it('gives one clean address row per street, expecting that address id, the same every time', async () => {
    const rows = await sampleGoldenRows(dir, { country: 'US', count: 10 })
    expect(rows.length).toBe(2) // the fixture has two US streets
    for (const row of rows) {
      expect(row.class).toBe('clean')
      expect(decodeFeatureId(row.expectId!).kind).toBe('address')
      expect(row.q).toBe(row.q.toLowerCase())
      // The default profile reads a US query as the US: no country needed.
      expect(row.countries).toBeUndefined()
    }
    expect(await sampleGoldenRows(dir, { country: 'US', count: 10 })).toEqual(rows)
    expect((await sampleGoldenRows(dir, { country: 'US', count: 1 })).length).toBe(1)
  })

  it('samples towns with their region for a country without addresses, and cuts the region for the prefix', async () => {
    const own = mkdtempSync(join(tmpdir(), 'mapshq-golden-places-'))
    try {
      const place = (id: string, name: string, region: string, alt: string[] = []) => JSON.stringify({
        id, kind: 'place', name: name.toLowerCase(), name_alt: alt, locality: [name.toLowerCase()], region: region ? [region.toLowerCase()] : [], postcodes: [], country: 'RO', location: [46.7, 23.6], bbox: [23.6, 46.7, 23.6, 46.7],
        importance: 10, n_addr: 0, d_street: name, d_locality: name, d_region: region, d_postcode: '', source: 'geonames-ro',
      })
      // Two villages of one name in one region cannot both be first, nor one whose name is
      // another's alternate (Dej, and Iara with its region); the same name in another region can.
      writeFileSync(join(own, 'places-ro.jsonl'), `${[place('9001', 'Valea', 'Cluj'), place('9002', 'Valea', 'Cluj'), place('9003', 'Valea', 'Dolj'), place('9004', 'Turda', 'Cluj'), place('9005', 'Dej', 'Cluj'), place('9006', 'Ocna', 'Cluj', ['dej', 'cluj iara']), place('9007', 'Iara', 'Cluj')].join('\n')}\n`)
      const rows = await sampleGoldenRows(own, { country: 'RO', count: 10, mode: 'place' })
      expect(rows.map(r => [r.q, r.expectId, r.countries]).sort()).toEqual([['ocna cluj', 'mhq:place:9006', ['RO']], ['turda cluj', 'mhq:place:9004', ['RO']], ['valea dolj', 'mhq:place:9003', ['RO']]])
      // A country without regions (Malta) asks for the town alone.
      writeFileSync(join(own, 'places-mt.jsonl'), `${place('9101', 'San Pawl', '').replaceAll('"RO"', '"MT"')}\n`)
      expect((await sampleGoldenRows(own, { country: 'MT', count: 10, mode: 'place' })).map(r => r.q)).toEqual(['san pawl'])
      expect(expandRows(rows.filter(r => r.q.startsWith('turda'))).map(r => [r.class, r.class === 'typo' ? '' : r.q])).toEqual([['clean', 'turda cluj'], ['prefix', 'turda cl'], ['typo', '']])
      expect(sampleGoldenRows(own, { country: 'RO', count: 10 })).rejects.toThrow('no Tier 2 store for RO')
    }
    finally {
      rmSync(own, { recursive: true, force: true })
    }
  })

  it('skips streets that share a name and locality, and house numbers the query reader cannot read back (the full US gate)', async () => {
    const own = mkdtempSync(join(tmpdir(), 'mapshq-golden-ambiguous-'))
    try {
      const street = (id: string, name: string, lat: number) => JSON.stringify({
        id, name: name.toLowerCase(), name_alt: [], locality: ['boston'], region: ['ma'], postcodes: [], country: 'US', location: [lat, -71.07], bbox: [-71.07, lat, -71.07, lat],
        importance: 10, n_addr: 2, d_street: name, d_locality: 'Boston', d_region: 'MA', d_postcode: '', source: 'sample',
      })
      // Two clusters of one Bay Street in Boston, a Union Park whose only number
      // is the source's `11 HF`, and an Elm Street with `11 HF` and `12`.
      writeFileSync(join(own, 'streets-us.jsonl'), `${[
        street('7001', 'Bay Street', 42.35),
        street('7002', 'Bay Street', 42.31),
        street('7003', 'Union Park', 42.34),
        street('7004', 'Elm Street', 42.33),
      ].join('\n')}\n`)
      const at = (houseNumber: string, lat: number) => ({ houseNumber, placement: 'rooftop' as const, latE6: fromDegrees(lat), lngE6: fromDegrees(-71.07), postcode: '02116', source: 'sample' })
      await buildAddressStore([
        { id: 7001n, addresses: [at('1', 42.35)] },
        { id: 7002n, addresses: [at('1', 42.31)] },
        { id: 7003n, addresses: [at('11 HF', 42.34)] },
        { id: 7004n, addresses: [at('11 HF', 42.33), at('12', 42.3301)] },
      ], { outDir: own, shard: 'us' })
      const rows = await sampleGoldenRows(own, { country: 'US', count: 10 })
      expect(rows.map(r => r.q)).toEqual(['12 elm street boston'])
    }
    finally {
      rmSync(own, { recursive: true, force: true })
    }
  })

  it('samples rows the pipeline answers with the expected address first', async () => {
    const index = new MemoryStreetIndex()
    await loadRelease(index, 'golden', dir)
    for (const row of await sampleGoldenRows(dir, { country: 'DE', count: 5 })) {
      const { body } = await suggest({ q: row.q, params: { limit: 5 } }, { index, store: null, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })
      expect(body.results[0]!.text.toLowerCase()).toContain('hauptstraße')
    }
  })

  it('samples a street-level country by street and unit postcode (#26)', async () => {
    const rows = await sampleGoldenRows(dir, { country: 'GB', count: 10, mode: 'street-and-postcode' })
    // Every street with a name and locality of its own, numbers or not; Long Road is two documents with one name and locality: neither can be first, so neither is sampled.
    expect(rows.filter(r => decodeFeatureId(r.expectId!).kind === 'street').map(r => r.q).sort()).toEqual(['downing street london', 'princes street edinburgh'])
    // EH99 has no area document in the release: left out.
    expect(rows.filter(r => decodeFeatureId(r.expectId!).kind === 'postcode').map(r => r.q).sort()).toEqual(['eh2 2ab', 'eh2 4ad'])
    expect(await sampleGoldenRows(dir, { country: 'GB', count: 10, mode: 'street-and-postcode' })).toEqual(rows)
    // An English street query alone is read as the US, so the row asks for Great Britain; a unit postcode never needs to.
    expect(rows.map(r => [r.q, r.countries])).toEqual(expect.arrayContaining([['princes street edinburgh', ['GB']], ['eh2 2ab', undefined]]))
    expect(await sampleGoldenRows(dir, { country: 'GB', count: 10, mode: 'street' })).toHaveLength(2)
    expect(await sampleGoldenRows(dir, { country: 'GB', count: 1, mode: 'postcode' })).toHaveLength(1)
    // The GB store holds no house numbers (Downing Street's fixture numbers are not in it): no address rows.
    expect(await sampleGoldenRows(dir, { country: 'GB', count: 10 })).toEqual([])
    await expect(sampleGoldenRows(dir, { country: 'GB', count: 1, mode: 'units' as never })).rejects.toThrow(/unknown golden sample mode/)

    // Each row is answered with its expected id first.
    const index = new MemoryStreetIndex()
    await loadRelease(index, 'golden-gb', dir)
    const gb = openStoreFile(join(dir, 'addr-gb.sqlite'))
    try {
      const store = {
        lookupStreets: async () => ({ status: 'ok' as const, release: 'golden-gb', streets: [] }),
        lookupPostcode: async (code: string, country: string) => ({ status: 'ok' as const, release: 'golden-gb', hit: country === 'GB' && gb.postcode!.get(code) ? { code, country, shard: 'gb', row: gb.postcode!.get(code) as Record<string, unknown> } : null }),
      }
      for (const row of rows) {
        const { body } = await suggest({ q: row.q, params: { limit: 5, ...(row.countries ? { countries: row.countries } : {}) } }, { index, store, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })
        expect([row.q, body.results[0]?.id]).toEqual([row.q, row.expectId])
      }
    }
    finally {
      gb.close()
    }
  })

  it('refuses a country with no Tier 2 store in the release', async () => {
    await expect(sampleGoldenRows(dir, { country: 'FR', count: 1 })).rejects.toThrow(/no Tier 2 store for FR/)
  })

  it('samples street-only and unit-postcode golden rows for Great Britain (#26)', async () => {
    const gbDir = mkdtempSync(join(tmpdir(), 'mapshq-golden-gb-'))
    try {
      const gbStreets = [
        JSON.stringify({
          id: '9001',
          kind: 'street',
          name: 'downing street',
          name_alt: [],
          locality: ['city of westminster', 'london'],
          region: ['london'],
          postcodes: ['sw1a'],
          country: 'GB',
          location: [51.5034, -0.1276],
          bbox: [-0.1276, 51.5034, -0.1276, 51.5034],
          importance: 500_000,
          n_addr: 0,
          d_street: 'Downing Street',
          d_locality: 'City of Westminster',
          d_region: 'London',
          d_postcode: 'SW1A',
          source: 'os-open-names-gb',
        }),
        JSON.stringify({
          id: '9002',
          kind: 'street',
          name: 'baker street',
          name_alt: [],
          locality: ['city of westminster', 'london'],
          region: ['london'],
          postcodes: ['nw1'],
          country: 'GB',
          location: [51.5237, -0.1585],
          bbox: [-0.1585, 51.5237, -0.1585, 51.5237],
          importance: 500_000,
          n_addr: 0,
          d_street: 'Baker Street',
          d_locality: 'City of Westminster',
          d_region: 'London',
          d_postcode: 'NW1',
          source: 'os-open-names-gb',
        }),
      ]
      const gbPostcodeAreas = [
        JSON.stringify({
          id: '9101',
          kind: 'postcode',
          name: 'sw1a',
          name_alt: [],
          locality: ['city of westminster'],
          region: ['london'],
          postcodes: ['sw1a'],
          country: 'GB',
          location: [51.5034, -0.1276],
          bbox: [-0.1276, 51.5034, -0.1276, 51.5034],
          importance: 400_000,
          n_addr: 0,
          d_street: 'SW1A',
          d_locality: 'City of Westminster',
          d_region: 'London',
          d_postcode: 'SW1A',
          source: 'os-open-names-gb',
        }),
      ]
      writeFileSync(join(gbDir, 'streets-gb.jsonl'), `${gbStreets.join('\n')}\n`)
      writeFileSync(join(gbDir, 'postcodes-gb.jsonl'), `${gbPostcodeAreas.join('\n')}\n`)
      await buildAddressStore([], {
        outDir: gbDir,
        shard: 'gb',
        verify: true,
        postcodes: [
          {
            code: 'SW1A2AA',
            lat: 51.5034,
            lon: -0.1276,
            addresses: 0,
            min_lon: -0.1276,
            min_lat: 51.5034,
            max_lon: -0.1276,
            max_lat: 51.5034,
            locality: 'City of Westminster',
            region: 'London',
            source: 'os-open-names-gb',
            streets: [],
          },
        ],
      })

      const streets = await sampleGoldenRows(gbDir, { country: 'GB', count: 5, mode: 'street' })
      expect(streets).toHaveLength(2)
      expect(streets.every(r => decodeFeatureId(r.expectId!).kind === 'street')).toBe(true)

      const postcodes = await sampleGoldenRows(gbDir, { country: 'GB', count: 5, mode: 'postcode' })
      expect(postcodes).toHaveLength(1)
      expect(postcodes[0]).toMatchObject({ q: 'sw1a 2aa', country: 'GB', expectId: 'mhq:postcode:9101:SW1A2AA' })

      const mixed = await sampleGoldenRows(gbDir, { country: 'GB', count: 2, mode: 'street-and-postcode' })
      expect(mixed).toHaveLength(2)
      expect(mixed.map(r => decodeFeatureId(r.expectId!).kind).sort()).toEqual(['postcode', 'street'])
    }
    finally {
      rmSync(gbDir, { recursive: true, force: true })
    }
  })
})
