import type { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { shardOf } from '../../app/Data/Clustering'
import { buildManifest, writeManifest } from '../../app/Data/Manifest'
import { closeRuntime } from '../../app/Search/runtime'
import { buildAddressStore } from '../../app/Search/tier2/build'
import { fromDegrees } from '../../app/Search/tier2/codec'
import { SAMPLE_STREETS, sampleDocuments } from './sample'

/**
 * Make `release` (the sample streets) the active release of the shared
 * in-memory index for one test file, and hand back what puts the previous
 * release back. Feature files share one `streetIndex()`, so a file that only
 * imported when nothing was active searched whatever release an earlier file
 * left behind, while its Tier 2 store answered for its own release name.
 * Also detaches `config.mapshq.release.pointer` for the duration of the test so
 * a machine-local release pointer on disk cannot overwrite the in-memory sample.
 */
export async function activateSampleRelease(index: MemoryStreetIndex, release: string): Promise<() => Promise<void>> {
  const prevPointer = config.mapshq.release.pointer
  ;(config.mapshq.release as { pointer: string }).pointer = `/nonexistent/mapshq-test-pointer-${release}.json`
  await closeRuntime()
  const before = await index.stats()
  if (!before.releases.includes(release)) {
    await index.createRelease(release)
    await index.import(release, sampleDocuments())
  }
  await index.activate(release)
  return async () => {
    ;(config.mapshq.release as { pointer: string }).pointer = prevPointer
    await closeRuntime()
    if (before.activeRelease && before.activeRelease !== release)
      await index.activate(before.activeRelease)
  }
}

/**
 * A complete release of the sample's German streets in `dir`: Tier 1 shard,
 * Tier 2 store and manifest, as the publish (#41) and multi-box publish (#99)
 * tests take live. The manifest names `country`: one without golden queries
 * gives a release the real canary lets through.
 */
export async function makeSampleRelease(dir: string, id: string, country = 'DE'): Promise<string> {
  mkdirSync(dir, { recursive: true })
  const docs = sampleDocuments().filter(d => d.country === 'DE')
  const lines = docs.map(d => JSON.stringify({
    id: d.id, name: d.name, name_alt: d.name_alt ?? [], locality: d.locality, region: d.region ?? [], postcodes: d.postcodes ?? [],
    country: d.country, location: [d.location.lat, d.location.lng], bbox: d.bbox ?? [d.location.lng, d.location.lat, d.location.lng, d.location.lat],
    importance: d.importance, n_addr: d.addresses ?? 1, d_street: d.display?.street ?? d.name, d_locality: d.display?.locality ?? '',
    d_region: d.display?.region ?? '', d_postcode: d.display?.postcode ?? '', source: 'sample',
  }))
  writeFileSync(join(dir, `streets-${shardOf('DE')}.jsonl`), `${lines.join('\n')}\n`)
  const streets = SAMPLE_STREETS.filter(s => s.country === 'DE').map(s => ({
    id: BigInt(s.id),
    addresses: s.numbers.map(([houseNumber, placement, north]) => ({ houseNumber, placement, latE6: fromDegrees(s.lat + north / 111_320), lngE6: fromDegrees(s.lng), postcode: s.postcode, source: 'sample' })),
  }))
  await buildAddressStore(streets, { outDir: dir, shard: 'de', release: id, verify: true })
  const manifest = await buildManifest(dir, { release: id, countries: { [country]: { addressPoints: 2, interpolated: 0, streets: docs.length, places: 0, postcodes: 0 } }, sources: [], commit: null })
  writeManifest(dir, manifest)
  return dir
}
