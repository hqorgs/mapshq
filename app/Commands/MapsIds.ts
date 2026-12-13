// `buddy maps:ids --from <release> --to <release>`: id stability between two local
// releases (#58): the share of street and address ids of the older release that
// the newer one still serves, directly or through its redirects. The result is
// recorded on the newer release's IndexBuild when there is one.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import IndexBuild from '../Models/IndexBuild'
import { releaseStability } from '../Search/idStability'
import { releaseDir } from '../Search/release'

interface Options { from: string, to: string, json?: boolean }

export default defineCommand((cli) => {
  cli
    .command('maps:ids', 'Measure id stability between two local releases')
    .option('--from <id>', 'The older release')
    .option('--to <id>', 'The newer release')
    .option('--json', 'Print the result as JSON')
    .action(async (options: Options) => {
      try {
        if (!options.from || !options.to)
          throw new Error('--from and --to are required')
        const result = await releaseStability(releaseDir(options.from), releaseDir(options.to))
        const build = IndexBuild.where('release', options.to).first()
        if (build)
          await build.update({ idStability: JSON.stringify({ from: options.from, ...result }) })
        if (options.json) {
          console.log(JSON.stringify(result, null, 2))
        }
        else {
          for (const [kind, p] of Object.entries(result))
            log.info(`${kind}: ${p.kept.toLocaleString()} of ${p.before.toLocaleString()} kept (${(p.share * 100).toFixed(2)}%), ${p.added.toLocaleString()} new`)
        }
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
