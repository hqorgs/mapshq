// `buddy maps:places`: build the Tier 1 place documents from GeoNames (#29) for the
// launch countries whose GeoNames source is approved, into <build dir>/places.
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { buildConfig } from '../Data/BuildProgress'
import { buildPlaces } from '../Jobs/BuildPlacesJob'
import IndexBuild from '../Models/IndexBuild'

interface Options { countries?: string, release?: string, dataset?: string }

export default defineCommand((cli) => {
  cli
    .command('maps:places', 'Build the Tier 1 place documents from GeoNames')
    .option('--countries <codes>', 'Comma-separated ISO codes (default: config.mapshq.countries)')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--dataset <name>', 'GeoNames table: cities500, cities1000, cities5000 or cities15000', { default: 'cities500' })
    .action(async (options: Options) => {
      try {
        const countries = options.countries ? options.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean) : config.mapshq.countries
        const release = options.release ?? buildConfig().overtureRelease
        // The build of this release, if `maps:build` started one: its coverage gets the place counts (#128).
        const build = IndexBuild.where('release', release).first()
        const report = await buildPlaces({
          ...(build ? { indexBuildId: Number(build.id) } : {}),
          countries,
          outDir: join(buildConfig().dir, release, 'places'),
          cacheDir: join(buildConfig().dir, 'sources', 'geonames'),
          dataset: options.dataset as never,
        })
        log.success(`${report.places.toLocaleString()} places in ${report.file}`)
        for (const [country, n] of Object.entries(report.counts).sort()) log.info(`  ${country}: ${n.toLocaleString()}`)
        const missing = countries.filter(c => !report.counts[c])
        if (missing.length) log.warn(`No places for ${missing.join(', ')}: their GeoNames source is not approved in DataSource, or GeoNames has none`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
