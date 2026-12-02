import type { B5Report } from '../../app/Data/bench/addressStore'
import type { HouseNumberEntry, HouseNumberMatch } from '../../app/Search/tier2/codec'
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { path } from '@stacksjs/path'
import { B0_ADDRESSES, B0_STREET_KEYS, confidenceOf, extractSql, percentiles, projectStore, renderReport, sizeModel, stagingSql } from '../../app/Data/bench/addressStore'
import { evictFile, residentFraction } from '../../app/Data/bench/pageCache'

const entry = (number: number, placement: HouseNumberEntry['placement'] = 'rooftop'): HouseNumberEntry => ({ number, suffix: '', houseNumber: String(number), latE6: 0, lngE6: 0, placement, sourceId: 0, isAddress: true })

describe('benchmark B5', () => {
  it('reads one country from Overture and cannot be injected through it', () => {
    expect(extractSql('2026-11-18.0', 'FR', '/tmp/x.parquet')).toContain('WHERE country = \'FR\'')
    expect(() => extractSql('2026-11-18.0', 'FR\' OR 1=1 --', '/tmp/x.parquet')).toThrow()
    expect(() => extractSql('latest', 'FR', '/tmp/x.parquet')).toThrow()
    expect(stagingSql('/tmp/a\'b.parquet', '/k.parquet', '/m.csv', '/o.parquet')).toContain('\'/tmp/a\'\'b.parquet\'')
  })

  it('computes nearest-rank percentiles', () => {
    const p = percentiles(Array.from({ length: 100 }, (_, i) => i + 1))
    expect([p.p50, p.p95, p.p99, p.max, p.n]).toEqual([50, 95, 99, 100, 100])
    expect(percentiles([]).n).toBe(0)
  })

  it('classifies lookups with the API resolver (#50)', () => {
    const m = (x: Partial<HouseNumberMatch>): HouseNumberMatch => ({ exact: [], sameNumber: [], ...x })
    expect(confidenceOf(m({ exact: [entry(5)] }), '5')).toBe('rooftop')
    expect(confidenceOf(m({ exact: [entry(5, 'entrance')] }), '5')).toBe('rooftop')
    expect(confidenceOf(m({ exact: [entry(5, 'parcel')] }), '5')).toBe('interpolated')
    expect(confidenceOf(m({ below: entry(3), above: entry(7) }), '5')).toBe('interpolated')
    expect(confidenceOf(m({ below: entry(3) }), '5')).toBe('street')
  })

  it('splits size into per-street and per-address cost and projects it to B0', () => {
    const model = sizeModel({ fileBytes: 1000, blobBytes: 800, headerBytes: 100, streets: 10, addresses: 100 })
    expect(model.perAddress).toBeCloseTo(7)
    expect(model.perStreet).toBeCloseTo(30)
    const p = projectStore(model, 10)
    expect(p.modelled).toBeCloseTo(30 * B0_STREET_KEYS + 7 * B0_ADDRESSES)
    expect(p.flat).toBe(10 * B0_ADDRESSES)
    expect(p.withGaps).toBeGreaterThan(p.modelled)
  })

  it('renders the gates and the 8 GiB reading', () => {
    const stats = percentiles([0.01, 0.02, 0.03])
    const report: B5Report = {
      release: '2026-11-18.0',
      country: 'FR',
      measuredAt: '2026-12-02',
      platform: 'test',
      extractRows: 110,
      unkeyable: 10,
      manifest: { bytes: 863, streets: 9, addresses: 100, sources: 2, quickCheck: 'ok', quickCheckMs: 5, pageSize: 4096 },
      blobBytes: 706,
      headerBytes: 105,
      blobSizes: percentiles([50, 60, 70]),
      pages: { internal: 1, leaf: 2, overflow: 0 },
      verified: 100,
      confidence: { rooftop: 90, interpolated: 3, street: 7 },
      hot: stats,
      hotScan: stats,
      cold: percentiles([0.7, 1.5]),
      partial: [{ label: '90%', resident: 0.9, stats: percentiles([0.01, 0.5]) }, { label: '25%', resident: 0.25, stats: percentiles([0.2, 1.1]) }],
      coldFirst: 0.3,
      device: percentiles([0.4, 1]),
      loop: { mainMaxMs: 90, mainP99Ms: 90, workerMaxMs: 2, workerP99Ms: 0.3, requests: 10, lookupsPerRequest: 5, resident: 0.5 },
      overflowPagesPerLookup: 0,
      command: 'buddy bench:address-store',
    }
    const text = renderReport(report)
    expect(text).toContain('**8.63 bytes per address**')
    expect(text).toContain('against the gate of 10: **PASS**')
    expect(text).toContain('p95 under 1 ms: **PASS**')
    expect(text).toContain('down to 90% of the file resident')
    expect(text).not.toContain('—')
  })

  it('evicts a file from the page cache and reports residency', async () => {
    // On disk, not in a tmpfs that has no page cache to drop.
    mkdirSync(path.projectPath('storage/framework/cache'), { recursive: true })
    const dir = mkdtempSync(path.projectPath('storage/framework/cache/pagecache-'))
    try {
      const file = join(dir, 'f.bin')
      writeFileSync(file, new Uint8Array(4 * 1024 * 1024).fill(7))
      await Bun.file(file).arrayBuffer()
      expect(residentFraction(file)).toBeGreaterThan(0.5)
      evictFile(file)
      expect(residentFraction(file)).toBeLessThan(0.5)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
