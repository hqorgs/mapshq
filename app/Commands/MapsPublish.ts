// `buddy maps:publish --release <id>` and `buddy maps:rollback` (#41): take a
// release live on the serving host, in place, or go back to the one it
// replaced. app/Search/publish.ts has the steps; docs/runbooks/rollback.md
// says when to use which.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { publishRelease, rollbackRelease } from '../Search/publish'
import type { PublishResult } from '../Search/publish'

function report(result: PublishResult): void {
  log.info(`Loaded: ${result.load}, ${result.documents} documents`)
  log.info(`Canary: ${result.canary.rows} golden queries, ${result.canary.ok ? 'passed' : 'failed'}`)
  if (result.dropped.length)
    log.info(`Dropped from the engine: ${result.dropped.join(', ')}`)
  if (result.confirmed)
    log.success(`Release ${result.release} is live${result.previous ? `; ${result.previous} is kept for maps:rollback` : ''}`)
  else
    log.warn(`Release ${result.release} is the pointer's, but the API has not confirmed serving it; check /api/health/data`)
}

export default defineCommand((cli) => {
  cli
    .command('maps:publish', 'Take an index release live on this host: verify, load, canary, switch')
    .option('--release <id>', 'Release id, a directory under config.mapshq.artifacts.path (fetched from the bucket when missing)')
    .option('--dir <path>', 'Release directory, when it is not under the artifacts path')
    .option('--no-confirm', 'Do not wait for the API to report the release')
    .action(async (options: { release?: string, dir?: string, confirm?: boolean }) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        const result = await publishRelease(options.release, { ...(options.dir ? { dir: options.dir } : {}), confirm: options.confirm !== false })
        report(result)
        process.exitCode = result.confirmed || options.confirm === false ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })

  cli
    .command('maps:rollback', 'Go back to the index release the live one replaced')
    .option('--no-confirm', 'Do not wait for the API to report the release')
    .action(async (options: { confirm?: boolean }) => {
      try {
        const result = await rollbackRelease({ confirm: options.confirm !== false })
        report(result)
        process.exitCode = result.confirmed || options.confirm === false ? ExitCode.Success : ExitCode.FatalError
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
