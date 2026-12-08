import type { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { config } from '@stacksjs/config'
import { closeRuntime } from '../../app/Search/runtime'
import { sampleDocuments } from './sample'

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
