// `buddy maps:refresh`: the scheduled refresh check (#42) by hand. Says
// whether Overture has a release newer than any build and whether one can
// start now, and starts it unless --dry-run. `--overture <id>` refreshes a
// given release; `--stale-check` runs the stale-data alert as the daily job does.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { OPTIONAL_PARTS } from '../Data/Assemble'
import { checkRefreshFreshness, decideRefresh, startRefresh } from '../Data/Refresh'
import { parseWithout } from './MapsBuild'
import { closeRuntime } from '../Search/runtime'

interface Options { dryRun?: boolean, overture?: string, input?: string, without?: string, staleCheck?: boolean }

export default defineCommand((cli) => {
  cli
    .command('maps:refresh', 'Check for a newer Overture release and start its refresh build')
    .option('--dry-run', 'Only say what would happen')
    .option('--overture <id>', 'Refresh this Overture release instead of the newest')
    .option('--input <path>', 'Read Overture addresses from a local copy of the release (Parquet files or a glob)')
    .option('--without <parts>', `Leave release-wide parts out: ${OPTIONAL_PARTS.join(', ')}`)
    .option('--stale-check', 'Also run the stale-data alert')
    .action(async (options: Options) => {
      try {
        let overture = options.overture
        if (!overture) {
          // By hand the check runs even with the schedule off.
          const decision = await decideRefresh({ force: true })
          if (decision.action !== 'start') {
            log.info(decision.reason)
            overture = undefined
          }
          else {
            log.info(`Overture ${decision.overture} is newer than ${decision.pinned ?? 'any release built'}`)
            overture = decision.overture
          }
        }
        if (overture && !options.dryRun) {
          const result = await startRefresh(overture, { ...(options.input ? { inputs: { 'overture-addresses': options.input } } : {}), without: parseWithout(options.without) })
          if (result.started) log.success(`Build ${result.release} (#${result.buildId}) started: ${result.dispatched.join(', ') || 'nothing left to build'} on the builds queue`)
          else log.warn(`Not started: ${result.reason}`)
          process.exitCode = result.started ? ExitCode.Success : ExitCode.FatalError
        }
        else if (overture) {
          log.info(`Would start the refresh build of Overture ${overture}`)
        }
        if (options.staleCheck) {
          const f = await checkRefreshFreshness()
          if (f.stale) log.warn(`Stale: ${f.lastSuccess ? `last published ${f.lastSuccess.release}, ${Math.floor(f.ageDays!)} days ago` : 'nothing published yet'}${f.alerted ? '; alert mailed' : ''}`)
          else log.success(`Fresh: ${f.lastSuccess!.release}, ${Math.floor(f.ageDays!)} days ago`)
        }
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
      finally {
        await closeRuntime()
      }
    })
})
