// `buddy maps:boundaries`: build a release's boundary index (#155) from
// Overture's divisions into <build dir>/<release>/boundaries.sqlite, or --out.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { buildConfig } from '../Data/BuildProgress'
import BuildBoundaryIndexJob from '../Jobs/BuildBoundaryIndexJob'

interface Options { release?: string, out?: string, overture?: string, countries?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:boundaries', 'Build the boundary index of a release')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--out <dir>', 'Write boundaries.sqlite here instead (a release directory)')
    .option('--overture <version>', 'Overture release to read (default: config.mapshq.build.overtureRelease)')
    .option('--countries <codes>', 'Comma-separated ISO alpha-2 codes (default: the launch countries)')
    .action(async (options: Options) => {
      try {
        const release = options.release ?? buildConfig().overtureRelease
        const countries = options.countries?.split(',').map(code => code.trim().toUpperCase()).filter(Boolean)
        await BuildBoundaryIndexJob.dispatchNow({
          release,
          ...(options.out ? { outDir: options.out } : {}),
          ...(options.overture ? { overture: options.overture } : {}),
          ...(countries?.length ? { countries } : {}),
        })
        log.success(`Boundary index built for ${release}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
