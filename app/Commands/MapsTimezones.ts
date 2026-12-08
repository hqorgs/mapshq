// `buddy maps:timezones`: build a release's timezone index (#154) from
// timezone-boundary-builder into <build dir>/<release>/timezones.sqlite, or --out.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { buildConfig } from '../Data/BuildProgress'
import { TIMEZONE_BOUNDARY_VERSION } from '../Data/Timezones'
import BuildTimezoneIndexJob from '../Jobs/BuildTimezoneIndexJob'

interface Options { release?: string, out?: string, version?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:timezones', 'Build the timezone index of a release')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--out <dir>', 'Write timezones.sqlite here instead (a release directory)')
    .option('--version <tag>', `timezone-boundary-builder release (default: ${TIMEZONE_BOUNDARY_VERSION})`)
    .action(async (options: Options) => {
      try {
        const release = options.release ?? buildConfig().overtureRelease
        await BuildTimezoneIndexJob.dispatchNow({ release, ...(options.out ? { outDir: options.out } : {}), ...(options.version ? { version: options.version } : {}) })
        log.success(`Timezone index built for ${release}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
