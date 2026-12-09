import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { decodeFeatureId } from '../../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { sampleGoldenRows } from '../../../app/Search/goldenSampler'
import { loadRelease } from '../../../app/Search/release'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { fromDegrees } from '../../../app/Search/tier2/codec'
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
  for (const country of ['us', 'de']) {
    const streets = SAMPLE_STREETS.filter(s => s.country.toLowerCase() === country).map(s => ({
      id: BigInt(s.id),
      addresses: s.numbers.map(([houseNumber, placement, north]) => ({ houseNumber, placement, latE6: fromDegrees(s.lat + north / 111_320), lngE6: fromDegrees(s.lng), postcode: s.postcode, source: 'sample' })),
    }))
    await buildAddressStore(streets, { outDir: dir, shard: country, verify: true })
  }
})

describe('golden rows sampled from a release (#59)', () => {
  it('gives one clean address row per street, expecting that address id, the same every time', () => {
    const rows = sampleGoldenRows(dir, { country: 'US', count: 10 })
    expect(rows.length).toBe(2) // the fixture has two US streets
    for (const row of rows) {
      expect(row.class).toBe('clean')
      expect(decodeFeatureId(row.expectId!).kind).toBe('address')
      expect(row.q).toBe(row.q.toLowerCase())
    }
    expect(sampleGoldenRows(dir, { country: 'US', count: 10 })).toEqual(rows)
    expect(sampleGoldenRows(dir, { country: 'US', count: 1 }).length).toBe(1)
  })

  it('samples rows the pipeline answers with the expected address first', async () => {
    const index = new MemoryStreetIndex()
    await loadRelease(index, 'golden', dir)
    for (const row of sampleGoldenRows(dir, { country: 'DE', count: 5 })) {
      const { body } = await suggest({ q: row.q, params: { limit: 5 } }, { index, store: null, attribution: () => '' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })
      expect(body.results[0]!.text.toLowerCase()).toContain('hauptstraße')
    }
  })

  it('refuses a country with no Tier 2 store in the release', () => {
    expect(() => sampleGoldenRows(dir, { country: 'FR', count: 1 })).toThrow(/no Tier 2 store for FR/)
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

      const streets = sampleGoldenRows(gbDir, { country: 'GB', count: 5, mode: 'street' })
      expect(streets).toHaveLength(2)
      expect(streets.every(r => decodeFeatureId(r.expectId!).kind === 'street')).toBe(true)

      const postcodes = sampleGoldenRows(gbDir, { country: 'GB', count: 5, mode: 'postcode' })
      expect(postcodes).toHaveLength(1)
      expect(postcodes[0]).toMatchObject({ q: 'sw1a 2aa', country: 'GB', expectId: 'mhq:postcode:9101:SW1A2AA' })

      const mixed = sampleGoldenRows(gbDir, { country: 'GB', count: 2, mode: 'street-and-postcode' })
      expect(mixed).toHaveLength(2)
      expect(mixed.map(r => decodeFeatureId(r.expectId!).kind).sort()).toEqual(['postcode', 'street'])
    }
    finally {
      rmSync(gbDir, { recursive: true, force: true })
    }
  })
})
