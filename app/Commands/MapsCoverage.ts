// `buddy maps:coverage --release <id>`: reruns the coverage round trip (#43)
// of an assembled release, for every country or some, and prints how many
// sampled records suggest found per country and variant. The release gate
// runs the same check on every build; this is for looking again, with a
// bigger sample or after a ranking change.
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { ROUND_TRIP_VARIANTS } from '../Coverage/roundTrip'
import { rerunCoverage } from '../Coverage/rerun'
import IndexBuild from '../Models/IndexBuild'
import { closeRuntime } from '../Search/runtime'

interface Options { release?: string, dir?: string, countries?: string, sample?: string | number }

const pct = (n: number | undefined): string => n === undefined ? '-' : `${(n * 100).toFixed(1)}%`

export default defineCommand((cli) => {
  cli
    .command('maps:coverage', 'Round-trip sampled records of a release through suggest, per country')
    .option('--release <id>', 'The build\'s release id')
    .option('--dir <path>', 'Release directory, when it is not under the artifacts path')
    .option('--countries <codes>', 'Only these countries, comma separated (default: every country of the release)')
    .option('--sample <n>', 'Records per country (default: MAPS_COVERAGE_SAMPLE)')
    .action(async (options: Options) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        const build = IndexBuild.where('release', options.release).first()
        if (!build)
          throw new Error(`no build for release ${options.release}; run buddy maps:build first`)
        const sample = options.sample === undefined ? undefined : Number(options.sample)
        if (sample !== undefined && (!Number.isInteger(sample) || sample < 1))
          throw new Error('--sample must be a positive whole number')
        const countries = options.countries?.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)
        const { report, file } = await rerunCoverage({ indexBuildId: build.id as number, countries, dir: options.dir, sample })

        console.table(report.countries.map(c => ({
          country: c.code,
          level: c.level,
          sampled: c.roundTrip.sampled,
          ...Object.fromEntries(ROUND_TRIP_VARIANTS.map(v => [`${v} top1`, pct(c.roundTrip.variants[v]?.top1)])),
          'full top5': pct(c.roundTrip.variants.full?.top5),
          'level verified': c.roundTrip.levelVerified ? 'yes' : 'no',
          passed: c.roundTrip.passed ? 'yes' : 'no',
        })))
        for (const line of report.flagged) log.warn(line)
        if (file)
          log.info(`${file} and the manifest of ${report.release} were updated`)
        if (report.flagged.length)
          log.error(`${report.flagged.length} of ${report.countries.length} countries flagged`)
        else log.success(`all ${report.countries.length} countries meet their round-trip thresholds`)
        process.exitCode = report.flagged.length ? ExitCode.FatalError : ExitCode.Success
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
