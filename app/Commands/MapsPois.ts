// `buddy maps:pois`: build the Tier 1 point-of-interest documents from the
// Overture places theme (#145) for the launch countries whose places source is
// approved, into <build dir>/<release>/pois (the `pois` step of `buddy maps:build`,
// on its own). Copy `pois.jsonl.zst` into a release directory as
// `pois-<shard>.jsonl.zst` and set MAPS_POI_ENABLED (docs/api/pois.md).
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { buildConfig, buildDir } from '../Data/BuildProgress'
import { buildPois } from '../Jobs/BuildPoisJob'

interface Options { countries?: string, release?: string, overture?: string, minConfidence?: string, maxDocuments?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:pois', 'Build the Tier 1 point-of-interest documents from Overture places')
    .option('--countries <codes>', 'Comma-separated ISO codes (default: config.mapshq.countries)')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--overture <version>', 'Overture release to read (default: config.mapshq.build.overtureRelease)')
    .option('--min-confidence <n>', 'Lowest Overture confidence kept, 0 to 1 (default: config.mapshq.poi.minConfidence)')
    .option('--max-documents <n>', 'Most documents kept, the most important first (default: config.mapshq.poi.maxDocuments)')
    .action(async (options: Options) => {
      try {
        const countries = options.countries ? options.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean) : config.mapshq.countries
        const overtureRelease = options.overture ?? buildConfig().overtureRelease
        const release = options.release ?? overtureRelease
        const minConfidence = options.minConfidence !== undefined ? Number(options.minConfidence) : config.mapshq.poi.minConfidence
        const maxDocuments = options.maxDocuments !== undefined ? Number(options.maxDocuments) : config.mapshq.poi.maxDocuments
        if (!(minConfidence >= 0 && minConfidence <= 1))
          throw new Error('--min-confidence must be a number from 0 to 1')
        if (!Number.isSafeInteger(maxDocuments) || maxDocuments < 1)
          throw new Error('--max-documents must be a positive integer')

        const report = await buildPois({ countries, overtureRelease, outDir: join(buildDir(release), 'pois'), minConfidence, maxDocuments })
        log.success(`${report.pois.toLocaleString()} points of interest in ${report.file} (${report.candidates.toLocaleString()} candidates, importance >= ${report.minImportance})`)
        for (const [country, n] of Object.entries(report.counts)) log.info(`  ${country}: ${n.toLocaleString()}`)
        const missing = countries.filter(c => !report.counts[c])
        if (missing.length) log.warn(`No points of interest for ${missing.join(', ')}: their places source is not approved in DataSource, or Overture has none above the cut-off`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
