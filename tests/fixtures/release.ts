import type { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { sampleDocuments } from './sample'

/**
 * Make `release` (the sample streets) the active release of the shared
 * in-memory index for one test file, and hand back what puts the previous
 * release back. Feature files share one `streetIndex()`, so a file that only
 * imported when nothing was active searched whatever release an earlier file
 * left behind, while its Tier 2 store answered for its own release name.
 */
export async function activateSampleRelease(index: MemoryStreetIndex, release: string): Promise<() => Promise<void>> {
  const before = await index.stats()
  if (!before.releases.includes(release)) {
    await index.createRelease(release)
    await index.import(release, sampleDocuments())
  }
  await index.activate(release)
  return async () => {
    if (before.activeRelease && before.activeRelease !== release)
      await index.activate(before.activeRelease)
  }
}
