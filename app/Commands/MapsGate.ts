// `buddy maps:gate --release <id>`: the release gate (#40) for an assembled
// release, then its upload and `latest.json` (#39) when it passes and a
// bucket is configured. Prints the report gate.md holds, and stores and mails
// the build report (#42); this is also how a refresh held for approval is published.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { reportBuild } from '../Data/BuildReport'
import { GATE_MARKDOWN_FILE, gateAccepts } from '../Data/Gate'
import { buildCounts, gateAndPublish } from '../Data/Publish'
import { closeRuntime } from '../Search/runtime'
import { releaseDir } from '../Search/release'
import IndexBuild from '../Models/IndexBuild'

interface Options { release?: string, dir?: string, countries?: string, acceptRegression?: string, golden?: boolean, coverage?: boolean, upload?: boolean }

export default defineCommand((cli) => {
  cli
    .command('maps:gate', 'Gate an assembled release, and publish it when it passes')
    .option('--release <id>', 'The build\'s release id')
    .option('--dir <path>', 'Release directory, when it is not under the artifacts path')
    .option('--countries <codes>', 'Countries the build was asked for (default: every country it has counts for)')
    .option('--accept-regression <reason>', 'Accept a failing release; the reason is recorded on the build, in gate.md and in latest.json')
    .option('--no-golden', 'Skip the golden queries')
    .option('--no-coverage', 'Skip the coverage round trip')
    .option('--no-upload', 'Gate only; do not upload or move latest.json')
    .action(async (options: Options) => {
      try {
        if (!options.release)
          throw new Error('--release is required')
        const build = IndexBuild.where('release', options.release).first()
        if (!build)
          throw new Error(`no build for release ${options.release}; run buddy maps:build first`)
        const dir = options.dir ?? releaseDir(options.release)
        const countries = options.countries
          ? options.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)
          : Object.keys(buildCounts(build.id as number)).sort()
        const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries, override: options.acceptRegression, golden: options.golden, coverage: options.coverage, upload: options.upload })
          .finally(() => reportBuild(build.id as number))
        console.log(readFileSync(join(dir, GATE_MARKDOWN_FILE), 'utf8'))
        if (gateAccepts(report))
          log.success(`${report.release} ${report.passed ? 'passed' : 'accepted by override'}${uploaded ? ' and is published' : ''}`)
        else log.error(`${report.release} failed the release gate; latest.json is unchanged`)
        process.exitCode = gateAccepts(report) ? ExitCode.Success : ExitCode.FatalError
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
