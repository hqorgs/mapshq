/**
 * Our own copy of a prepared source release, for a publisher that replaces its
 * file so often that a pinned release would be gone before the next build
 * (Bavaria's is new every week, #25). Without it a build could not be repeated,
 * and every refresh would stop until someone moved the pin.
 *
 * The prepared Parquet file, not the publisher's archive, is kept beside the
 * releases on the `artifacts` disk, as `sources/<mapping>/<version>/<file>`,
 * written once and never replaced. Only for sources whose licence lets us keep
 * and copy them (docs/legal/data-licences.md).
 */

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { config } from '@stacksjs/config'
import { ArtifactError, artifactDisk, downloadVerified, putVerified, remoteSha256 } from './Artifacts'
import { hashFile } from './Manifest'

export interface KeptSource {
  /** Downloads the kept copy to `local`; false when there is none. */
  fetch: (local: string) => Promise<boolean>
  /** Keeps `local`, unless a copy is there already. */
  keep: (local: string) => Promise<void>
}

export const KEPT_SOURCES_PREFIX = 'sources'

export function keptSourceKey(mapping: string, version: string, file: string): string {
  for (const part of [mapping, version, file]) {
    if (!/^[\w.-]+$/.test(part))
      throw new ArtifactError(`Bad kept source name: ${mapping}/${version}/${file}`)
  }
  return `${KEPT_SOURCES_PREFIX}/${mapping}/${version}/${file}`
}

/** The kept copy of one prepared file; null where releases stay local, as in development. */
export function keptSource(mapping: string, version: string, file: string): KeptSource | null {
  if (!config.mapshq.artifacts.bucket)
    return null
  const key = keptSourceKey(mapping, version, file)
  return {
    async fetch(local) {
      const disk = artifactDisk()
      if (!await disk.fileExists(key))
        return false
      mkdirSync(dirname(local), { recursive: true })
      await downloadVerified(disk, key, local, await remoteSha256(disk, key))
      return true
    },
    async keep(local) {
      const disk = artifactDisk()
      if (await disk.fileExists(key))
        return
      await putVerified(disk, key, Bun.file(local).stream(), (await hashFile(local)).sha256)
    },
  }
}
