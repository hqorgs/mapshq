// `buddy maps:fetch --release <id>`: download a published release without
// taking it live, for a machine that measures it (#6, #7). Every file is
// checked against the release's manifest.
import type { ManifestFileKind } from '../Data/ArtifactKinds'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { MANIFEST_FILE_KINDS } from '../Data/ArtifactKinds'
import { fetchRelease } from '../Data/Artifacts'
import { releaseDir } from '../Search/release'

interface Options { release?: string, dir?: string, kinds?: string, refused?: boolean }

/** The kinds named in a comma-separated list; every kind for an empty one. */
export function releaseKinds(list?: string): ManifestFileKind[] {
  const names = (list ?? '').split(',').map(name => name.trim()).filter(Boolean)
  const unknown = names.filter(name => !MANIFEST_FILE_KINDS.includes(name as ManifestFileKind))
  if (unknown.length)
    throw new Error(`unknown kind ${unknown.join(', ')}; expected some of ${MANIFEST_FILE_KINDS.join(', ')}`)
  return names.length ? names as ManifestFileKind[] : [...MANIFEST_FILE_KINDS]
}

export default defineCommand((cli) => {
  cli
    .command('maps:fetch', 'Download a published release from the bucket without taking it live')
    .option('--release <id>', 'Release id')
    .option('--dir <path>', 'Where to put it, when not under the artifacts path')
    .option('--kinds <list>', `Only these kinds of file: ${MANIFEST_FILE_KINDS.join(',')}`)
    .option('--refused', 'Take a release the gate refused, kept for 30 days to look at', { default: false })
    .action(async (options: Options) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        const dir = options.dir ?? releaseDir(options.release)
        const { fetched, kept } = await fetchRelease(options.release, dir, releaseKinds(options.kinds), undefined, options.refused ? 'refused' : 'releases')
        log.success(`${options.release}: ${fetched.length} files downloaded to ${dir}, ${kept.length} already there`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
