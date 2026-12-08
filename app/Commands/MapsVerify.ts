// `buddy maps:verify --release <id>`: check a release against its manifest
// (#39), locally or, with --remote, as published in the bucket.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { verifyRemoteRelease } from '../Data/Artifacts'
import { readManifest, verifyRelease } from '../Data/Manifest'
import { releaseDir } from '../Search/release'

interface Options { release?: string, dir?: string, remote?: boolean, fast?: boolean }

export default defineCommand((cli) => {
  cli
    .command('maps:verify', 'Check a release\'s files against its manifest')
    .option('--release <id>', 'Release id')
    .option('--dir <path>', 'Release directory, when it is not under the artifacts path')
    .option('--remote', 'Check the published copy in the bucket instead of the local one')
    .option('--fast', 'With --remote, trust the sha256 stored at upload instead of downloading every file')
    .action(async (options: Options) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        let files = 0
        let problems: string[]
        if (options.remote) {
          const result = await verifyRemoteRelease(options.release, { fast: options.fast })
          files = result.manifest?.files.length ?? 0
          problems = result.problems
        }
        else {
          const dir = options.dir ?? releaseDir(options.release)
          const manifest = readManifest(dir)
          files = manifest.files.length
          problems = await verifyRelease(dir, manifest)
        }
        for (const p of problems) log.error(p)
        if (problems.length)
          log.error(`${options.release}: ${problems.length} of ${files} files do not match the manifest`)
        else log.success(`${options.release}: all ${files} files match the manifest${options.remote ? ' in the bucket' : ''}`)
        process.exitCode = problems.length ? ExitCode.FatalError : ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
