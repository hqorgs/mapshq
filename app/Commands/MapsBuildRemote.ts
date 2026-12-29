// `buddy maps:build:remote --release <id>` (#38): build a release on the rented
// builder machine instead of this host. It returns once the build has started
// on the machine; ReapBuilderJob records the outcome on the build, mails the
// report, and terminates the machine. app/Data/RemoteBuild.ts has the steps;
// docs/runbooks/builder.md says how to follow and stop a run.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { startRemoteBuild } from '../Data/RemoteBuild'

export default defineCommand((cli) => {
  cli
    .command('maps:build:remote', 'Build an index release on the rented builder machine')
    .option('--release <id>', 'Release id (the Overture release id for a refresh)')
    .option('--countries <list>', 'Comma-separated ISO codes; every launch country with an approved source by default')
    .option('--overture <release>', 'Overture release to stage from; config.mapshq.build.overtureRelease by default')
    .option('--spot', 'Rent a Spot machine (cheaper, may be reclaimed mid-build); on-demand by default')
    .option('--commit <sha>', 'Commit to build; the one this host runs by default')
    .option('--resume', 'Go on from what the failed build of this release had finished, if it was kept')
    .action(async (options: { release?: string, countries?: string, overture?: string, spot?: boolean, commit?: string, resume?: boolean }) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        const started = await startRemoteBuild({
          release: options.release,
          ...(options.countries ? { countries: options.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean) } : {}),
          ...(options.overture ? { overture: options.overture } : {}),
          ...(options.commit ? { commit: options.commit } : {}),
          ...(options.resume ? { resume: true } : {}),
          market: options.spot ? 'spot' : 'on-demand',
        })
        log.success(`Build ${options.release} (#${started.buildId}) started as run ${started.runId} on ${started.instanceId} (${started.instanceType}, ${started.market}) at ${started.commit ?? 'main'}`)
        log.info(`Follow it with: cloud job:status index-build --run ${started.runId}`)
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
