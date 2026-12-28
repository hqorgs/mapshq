import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { phSampleImportDocuments, writePhSampleRelease } from '../../app/Data/PhSample'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { AddressStore } from '../../app/Search/AddressStore'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { loadRelease, readReleaseInfo } from '../../app/Search/release'
import { reverse } from '../../app/Search/reverse'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../app/Search/suggest'

const root = mkdtempSync(join(tmpdir(), 'mapshq-ph-sample-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('Philippines compact sample release builder (#406)', () => {
  it('produces schema-valid Tier 1 street, place, and barangay import documents', () => {
    const { streets, places } = phSampleImportDocuments()
    expect(streets.length).toBeGreaterThanOrEqual(10)
    expect(places.length).toBeGreaterThanOrEqual(10)
    for (const doc of [...streets, ...places])
      expect(streetDocumentProblems(doc), doc.id).toEqual([])
  })

  it('writes a complete offline release loadable by release.ts and AddressStore', async () => {
    const outDir = join(root, 'ph-sample')
    const summary = await writePhSampleRelease(outDir, 'ph-sample')
    expect(summary.streets).toBeGreaterThanOrEqual(10)
    expect(summary.addresses).toBeGreaterThanOrEqual(20)
    expect(summary.places).toBeGreaterThanOrEqual(10)
    expect(existsSync(join(outDir, 'streets-ap-sea.jsonl.zst'))).toBe(true)
    expect(existsSync(join(outDir, 'places-ap-sea.jsonl.zst'))).toBe(true)
    expect(existsSync(join(outDir, 'addr-ph.sqlite'))).toBe(true)

    const info = readReleaseInfo(outDir)
    expect(info?.release).toBe('ph-sample')
    expect(Object.keys(info?.sources ?? {})).toEqual(expect.arrayContaining(['overture-business-ph', 'geonames-ph', 'psgc-ph']))

    const index = new MemoryStreetIndex()
    const loaded = await loadRelease(index, 'ph-sample', outDir)
    expect(loaded.documents).toBe(summary.streets + summary.places)

    const store = await AddressStore.open({ path: outDir, workers: 1, timeoutMs: 5000 })
    try {
      const deps = { index, store, release: 'ph-sample', attribution: (s: readonly string[]) => s.join('; ') }
      const res = await suggest({ q: '6766 Ayala Ave, Makati 1226', params: { countries: ['PH'], limit: 3 } }, deps, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 5_000 })
      expect(res.body.results[0]?.text).toBe('6766 Ayala Avenue, Brgy. San Lorenzo, Makati, Metro Manila 1226')
      expect(res.body.results[0]?.properties?.confidence).toBe('rooftop')

      const blk = await suggest({ q: 'Blk 5 Lot 12 Sampaguita St, Paranaque', params: { countries: ['PH'], limit: 3 } }, deps, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 5_000 })
      expect(blk.body.results[0]?.text).toBe('Blk 5 Lot 12 Sampaguita Street, Brgy. BF Homes, Parañaque, Metro Manila 1720')
      expect(blk.body.results[0]?.properties?.confidence).toBe('rooftop')

      const rev = await reverse({ lat: 14.5547, lng: 121.0244 }, 3, deps)
      expect(rev.precision).toBe('address')
      expect(rev.results[0]?.text).toBe('6766 Ayala Avenue, Brgy. San Lorenzo, Makati, Metro Manila 1226')
    }
    finally {
      await store.close()
    }
  })
})
