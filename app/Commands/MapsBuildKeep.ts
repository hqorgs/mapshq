// `buddy maps:build:keep`: upload what a failed build had finished, or put it back (#457).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { buildConfig, parseSteps } from '../Data/BuildProgress'
import { keepBuild, restoreBuild } from '../Data/KeptBuilds'
import type { KeptFile } from '../Data/KeptBuilds'
import { builderCommit, MANIFEST_FILE } from '../Data/Manifest'
import { countryDone } from '../Data/Orchestration'
import IndexBuild from '../Models/IndexBuild'
import { releaseDir } from '../Search/release'

interface Options { release?: string, database?: string, restore?: boolean }

const GB = 1024 ** 3

export default defineCommand((cli) => {
  cli
    .command('maps:build:keep', 'Keep what a failed build had finished in the bucket for 30 days, or put it back')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--database <file>', 'The builder\'s SQLite database')
    .option('--restore', 'Download the kept build into this machine\'s build folder')
    .action(async (options: Options) => {
      try {
        const { database } = options
        if (!database)
          throw new Error('Give the builder\'s database with --database')
        const release = options.release ?? buildConfig().overtureRelease
        const started = performance.now()
        const onFile = (file: KeptFile): void => {
          if (file.bytes > GB)
            log.info(`${file.path}: ${(file.bytes / GB).toFixed(1)} GB`)
        }
        if (!options.restore) {
          // An assembled release is kept already, among the refused ones, and one country's work is not worth keeping.
          const steps = parseSteps(IndexBuild.where('release', release).first()?.steps)
          const done = Object.keys(steps).filter(country => countryDone(steps, country))
          if (existsSync(join(releaseDir(release), MANIFEST_FILE)) || !done.length) {
            log.info(`Build ${release}: ${done.length ? 'assembled, so kept as a release' : 'no country is done'}; nothing to keep`)
            process.exitCode = ExitCode.Success
            return
          }
          log.info(`Build ${release}: keeping ${done.length} finished countries`)
        }
        const { files, commit } = options.restore
          ? await restoreBuild(release, { database, onFile })
          : await keepBuild(release, { database, commit: builderCommit(), onFile })
        const size = (files.reduce((sum, file) => sum + file.bytes, 0) / GB).toFixed(1)
        log.success(`Build ${release}: ${files.length.toLocaleString()} files, ${size} GB, ${options.restore ? `put back; made at ${commit ?? 'an unknown commit'}` : 'kept for 30 days'}; ${Math.round((performance.now() - started) / 1000)} s`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
