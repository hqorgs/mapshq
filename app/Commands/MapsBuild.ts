// `buddy maps:build`: run the index build steps for some countries (#21, #22, #33, #34),
// then the release-wide timezone (#154) and boundary (#155) indexes and, while
// points of interest are on (or with --only pois), their documents (#145).
// Each step is a job run in this process; a step whose output exists is skipped,
// so rerunning the command resumes. The full orchestrated build is #37.
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { ExitCode } from '@stacksjs/types'
import { buildConfig, buildDir } from '../Data/BuildProgress'
import { SOURCE_MAPPINGS } from '../Data/sources'
import BuildBoundaryIndexJob from '../Jobs/BuildBoundaryIndexJob'
import BuildPoisJob from '../Jobs/BuildPoisJob'
import BuildPostcodesJob from '../Jobs/BuildPostcodesJob'
import BuildTimezoneIndexJob from '../Jobs/BuildTimezoneIndexJob'
import ClusterStreetsJob from '../Jobs/ClusterStreetsJob'
import ConflateCountryJob from '../Jobs/ConflateCountryJob'
import StageSourceJob, { INGESTED_STATUSES } from '../Jobs/StageSourceJob'
import DataSource from '../Models/DataSource'
import IndexBuild from '../Models/IndexBuild'
import SourceRelease from '../Models/SourceRelease'

export const BUILD_STEPS = ['stage', 'conflate', 'cluster', 'postcodes', 'timezones', 'boundaries', 'pois'] as const
type Step = typeof BUILD_STEPS[number]

interface Options { release?: string, countries: string, only?: string }

/** Finds or creates the release of every Overture address source of `country` at `version`. */
async function overtureReleases(country: string, version: string): Promise<number[]> {
  const sources = DataSource.where('provider', 'overture').where('country', country).get()
    .filter(s => (INGESTED_STATUSES as readonly string[]).includes(s.status as string))
  const ids: number[] = []
  for (const source of sources) {
    const existing = SourceRelease.where('data_source_id', source.id).where('version', version).first()
    const release = existing ?? await SourceRelease.create({ dataSourceId: source.id, version, url: SOURCE_MAPPINGS['overture-addresses']!.input(version), fetchedAt: new Date().toISOString() })
    ids.push(release.id as number)
  }
  return ids
}

async function stage(buildId: number, countries: string[], version: string): Promise<void> {
  for (const country of countries) {
    const releases = await overtureReleases(country, version)
    if (releases.length === 0) {
      log.warn(`${country}: no approved Overture source in DataSource (run the DataSource seeder, or the country is not in Overture)`)
      continue
    }
    // One run stages the whole country; the job records counts on every release of the version.
    await StageSourceJob.dispatchNow({ indexBuildId: buildId, sourceReleaseId: releases[0]!, countries: [country] })
  }
}

export default defineCommand((cli) => {
  cli
    .command('maps:build', 'Run index build steps for some countries')
    .option('--release <id>', 'Build release id (default: the Overture release with a .0 build suffix)')
    .option('--countries <codes>', 'Comma-separated ISO alpha-2 codes', { default: 'FR' })
    .option('--only <step>', `Run one step: ${BUILD_STEPS.join(', ')}`)
    .action(async (options: Options) => {
      try {
        const version = buildConfig().overtureRelease
        const release = options.release ?? version
        const countries = options.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)
        const steps: Step[] = options.only ? [options.only as Step] : [...BUILD_STEPS]
        for (const step of steps) {
          if (!(BUILD_STEPS as readonly string[]).includes(step))
            throw new Error(`Unknown step ${step}; one of ${BUILD_STEPS.join(', ')}`)
        }
        const build = IndexBuild.where('release', release).first() ?? await IndexBuild.create({ release })
        log.info(`Build ${release} (#${build.id}), Overture ${version}, countries ${countries.join(', ')}`)
        for (const step of steps) {
          if (step === 'stage') await stage(build.id as number, countries, version)
          if (step === 'conflate') {
            for (const country of countries) await ConflateCountryJob.dispatchNow({ indexBuildId: build.id as number, country })
          }
          if (step === 'cluster') {
            for (let i = 0; i < countries.length; i++) {
              const last = i === countries.length - 1
              await ClusterStreetsJob.dispatchNow({
                indexBuildId: build.id as number,
                country: countries[i]!,
                emitCountries: last ? countries : undefined,
                skipEmit: !last,
              })
            }
          }
          if (step === 'postcodes') {
            for (const country of countries) await BuildPostcodesJob.dispatchNow({ indexBuildId: build.id as number, country })
          }
          if (step === 'timezones') await BuildTimezoneIndexJob.dispatchNow({ release })
          if (step === 'boundaries') await BuildBoundaryIndexJob.dispatchNow({ release, overture: version, countries })
          if (step === 'pois') {
            // A full scan of the places theme: only when a release will serve them, or when asked for by name.
            if (!config.mapshq.poi.enabled && !options.only) {
              log.info('Skipping pois: points of interest are off (MAPS_POI_ENABLED); run --only pois to build them anyway')
              continue
            }
            const { minConfidence, maxDocuments } = config.mapshq.poi
            await BuildPoisJob.dispatchNow({ countries, overtureRelease: version, outDir: join(buildDir(release), 'pois'), minConfidence, maxDocuments })
          }
        }
        log.success(`Done: ${steps.join(', ')}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
