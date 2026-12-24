// `buddy maps:test-error`: send one deliberate error through the same path a
// failing request takes, and say where it went (#100). Run it after a deploy:
// the error should be in BugHQ within a minute, tagged with the release. It
// exits non-zero when BugHQ is not attached here, which is expected locally,
// where config/monitoring.ts only builds the BugHQ reporter in production and
// staging.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { queueTestError, sendTestError } from '../Support/testError'

export default defineCommand((cli) => {
  cli
    .command('maps:test-error', 'Send a deliberate error to BugHQ to check error reporting after a deploy')
    .option('--job', 'Let a queue job fail instead, to check the queue workers\' error reporting')
    .action(async (options: { job?: boolean }) => {
      try {
        if (options.job) {
          const marker = await queueTestError()
          log.info(`Queued a job that fails on purpose. Once a worker has run it, find it in BugHQ by searching for ${marker}`)
          process.exitCode = ExitCode.Success
          return
        }
        const receipt = await sendTestError()
        log.info(`Sent test error ${receipt.marker} to: ${receipt.reporters.join(', ') || 'no reporter'}`)
        if (!receipt.release)
          log.warn('No release here (no .stacks-release, APP_RELEASE or BUGHQ_RELEASE), so the event carries none')
        if (!receipt.bughq) {
          log.error('BugHQ is not attached in this environment: set BUGHQ_KEY, and run this in production or staging')
          process.exitCode = ExitCode.FatalError
          return
        }
        log.info(`Find it in BugHQ by searching for ${receipt.marker}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
