// `buddy maps:ip`: refresh the IP geolocation database behind GET /v1/ip
// (#157) now, as the daily RefreshIpDatabaseJob does.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import RefreshIpDatabaseJob from '../Jobs/RefreshIpDatabaseJob'

interface Options { force?: boolean, offline?: boolean, dir?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:ip', 'Refresh the IP geolocation database (IP2Location LITE and DB-IP Lite)')
    .option('--force', 'Rebuild even when no source has a new release')
    .option('--offline', 'Build from the files already in <dir>/sources/ instead of downloading')
    .option('--dir <dir>', 'Use this directory instead of config.mapshq.ip.dir')
    .action(async (options: Options) => {
      try {
        // The job logs whether it built a new database or kept the current one.
        await RefreshIpDatabaseJob.dispatchNow({
          ...(options.force ? { force: true } : {}),
          ...(options.offline ? { offline: true } : {}),
          ...(options.dir ? { dir: options.dir } : {}),
        })
        log.success('IP database refresh finished')
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
