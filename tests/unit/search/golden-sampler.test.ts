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
})
