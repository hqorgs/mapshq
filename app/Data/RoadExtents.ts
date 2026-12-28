/**
 * How far a road reaches, where its register gives a point and an extent
 * (#409): Great Britain's, from OS Open Names. A road known by its middle
 * alone is as long as a point, so a house at its far end lies on no road, and
 * a map opened on it shows a corner of it.
 */

import type { RoadExtents } from './sources/os-open-names'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildConfig, sourceCacheDir } from './BuildProgress'
import { sha256File } from './Staging'
import { OS_OPEN_NAMES_FILE } from './sources/os-open-names'

/** The extents of a country's roads, once its register is prepared for this build. */
export async function roadExtentsOf(country: string): Promise<RoadExtents | undefined> {
  if (country.toUpperCase() !== 'GB')
    return undefined
  const file = join(sourceCacheDir('os-open-names', buildConfig().osOpenNamesVersion), OS_OPEN_NAMES_FILE)
  return existsSync(file) ? { file, sha256: await sha256File(file) } : undefined
}
