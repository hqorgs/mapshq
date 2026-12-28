import type { StreetDocument } from '../../app/Search/StreetIndex'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddressStore } from '../../app/Search/AddressStore'
import { reverse } from '../../app/Search/reverse'
import { SqliteStreetIndex } from '../../app/Search/SqliteStreetIndex'
import { buildAddressStore } from '../../app/Search/tier2/build'
import { fromDegrees } from '../../app/Search/tier2/codec'
import { FIXTURE, streetIndexContract } from './street-index.contract'

const root = mkdtempSync(join(tmpdir(), 'mapshq-sqlite-tier1-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let n = 0
streetIndexContract('SqliteStreetIndex', async () => new SqliteStreetIndex({ dir: join(root, String(n++)) }))

describe('SqliteStreetIndex', () => {
  it('matches a prefix with one typo once the exact prefix matches nothing', async () => {
    const index = new SqliteStreetIndex({ dir: join(root, 'typo-prefix') })
    await index.createRelease('r1')
    await index.import('r1', FIXTURE)
    await index.activate('r1')
    const [hits] = await index.search([{ text: 'pennsi' }])
    expect(hits!.map(h => h.document.id).sort()).toEqual(['1', '2', '3'])
    expect(hits!.every(h => h.typos === 1)).toBe(true)
  })

  it('keeps a release readable after the index that wrote it is gone', async () => {
    const dir = join(root, 'reopen')
    const writer = new SqliteStreetIndex({ dir })
    await writer.createRelease('r1')
    await writer.import('r1', FIXTURE)
    writer.close()
    const reader = new SqliteStreetIndex({ dir })
    await reader.activate('r1')
    expect((await reader.get(['7']))[0]?.name).toBe('rue de rivoli')
    expect(await reader.stats()).toMatchObject({ activeRelease: 'r1', documents: FIXTURE.length })
  })

  it('pushes town filters into FTS5 so streets buried past top candidates are still found (#224, #273)', async () => {
    const index = new SqliteStreetIndex({ dir: join(root, 'town-filter'), candidates: 40 })
    const crowd: StreetDocument[] = Array.from({ length: 120 }, (_, i) => ({
      id: String(1000 + i),
      kind: 'street',
      name: 'main st',
      locality: [`city${i}`],
      country: 'US',
      location: { lat: 40 + i / 100, lng: -80 },
      importance: 10_000 + i,
    }))
    const target: StreetDocument = {
      id: '9999',
      kind: 'street',
      name: 'main st',
      locality: ['springfield'],
      country: 'US',
      location: { lat: 39.78, lng: -89.65 },
      importance: 1,
    }
    const phTarget: StreetDocument = {
      id: '9998',
      kind: 'street',
      name: 'ayala ave',
      locality: ['makati', 'metro manila'],
      country: 'PH',
      location: { lat: 14.5547, lng: 121.0244 },
      importance: 5,
    }
    await index.createRelease('r-town')
    await index.import('r-town', [...crowd, target, phTarget])
    await index.activate('r-town')
    try {
      const [hits, phHits] = await index.search([
        { text: 'main st', town: 'springfield', countries: ['US'], prefix: false, typos: false },
        { text: 'ayala ave', town: 'makati', countries: ['PH'], prefix: false, typos: false },
      ])
      expect(hits!.map(h => h.document.id)).toEqual(['9999'])
      expect(phHits!.map(h => h.document.id)).toEqual(['9998'])
    }
    finally {
      index.close()
    }
  })

  it('passes the dense-city British street reverse test with and without Tier 2 street cells (#275, #224)', async () => {
    const dir = join(root, 'reverse-275')
    const downing: StreetDocument = {
      id: '5500574983276392794',
      kind: 'street',
      name: 'downing st',
      locality: ['london', 'city of westminster'],
      region: ['london'],
      postcodes: ['sw1a'],
      country: 'GB',
      location: { lat: 51.503196, lng: -0.127032 },
      importance: 194_494,
      display: { street: 'Downing Street', locality: 'London', region: 'London', postcode: 'SW1A' },
      source: 'os-open-names-gb',
    }
    const london: StreetDocument[] = Array.from({ length: 300 }, (_, i) => ({
      ...downing,
      id: String(5_600_000_000_000_000_000n + BigInt(i)),
      name: `busy st ${i}`,
      location: { lat: 51.52 + i / 10_000, lng: -0.1 },
      importance: 600_000 + i,
      display: { ...downing.display!, street: `Busy Street ${i}` },
    }))
    const index = new SqliteStreetIndex({ dir: join(dir, 'tier1') })
    await index.createRelease('r275')
    await index.import('r275', [downing, ...london])
    await index.activate('r275')

    const tier2Dir = join(dir, 'tier2')
    const british = await buildAddressStore([], {
      outDir: tier2Dir,
      shard: 'gb',
      release: 'r275',
      streetPoints: [...london, downing].map(s => ({
        id: BigInt(s.id),
        latE6: fromDegrees(s.location.lat),
        lngE6: fromDegrees(s.location.lng),
      })),
    })
    expect(british.manifest.streetCells).toBeGreaterThan(1)
    const store = await AddressStore.open({ path: tier2Dir, workers: 1 })
    try {
      const point = { lat: 51.5033, lng: -0.1270 }
      const attribution = (sources: readonly string[]) => sources.join('; ')
      for (const [limit, types] of [[1, undefined], [1, ['street'] as const], [10, ['street'] as const]] as const) {
        const res = await reverse(point, limit, { index, store, attribution }, { maxMeters: 25_000, ...(types ? { types } : {}) })
        expect(res.precision).toBe('street')
        expect(res.results.map(r => r.properties.street)).toEqual(['Downing Street'])
      }
      // Even without Tier 2 street cells, SqliteStreetIndex finds Downing Street by true distance.
      const withoutCells = await reverse(point, 10, { index, store: null, attribution }, { maxMeters: 25_000, types: ['street'] })
      expect(withoutCells.precision).toBe('street')
      expect(withoutCells.results.map(r => r.properties.street)).toEqual(['Downing Street'])
    }
    finally {
      await store.close()
      index.close()
    }
  })
})
