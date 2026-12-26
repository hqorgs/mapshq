// `buddy maps:build`: build an index release (#37).
//
// The whole pipeline is a queue batch with one BuildCountryJob per country
// (stage, conflate, cluster, postcodes, Tier 2 store), failures allowed, and
// AssembleReleaseJob as its persistent `finally` handler: it assembles the
// release directory once every country is done and hands it to the release
// gate (#40), which publishes it (#39) when it passes. Progress is in
// `index_builds.steps` per country and step, and in the build's job progress.
// `--resume` continues a build, skipping every country that is done.
// `--only <step>` runs one step for the countries in this process instead.
import type { OptionalPart } from '../Data/Assemble'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { Batch, batchable } from '@stacksjs/queue'
import { ExitCode } from '@stacksjs/types'
import { OPTIONAL_PARTS } from '../Data/Assemble'
import { buildConfig, buildDir, parseSteps } from '../Data/BuildProgress'
import { attachSourceReleases, BuildRefused, buildableCountries, longestFirst, parseCountries, pendingCountries, pinSources, stagingVersions } from '../Data/Orchestration'
import AssembleReleaseJob from '../Jobs/AssembleReleaseJob'
import BuildBoundaryIndexJob from '../Jobs/BuildBoundaryIndexJob'
import BuildCountryJob from '../Jobs/BuildCountryJob'
import BuildLocalitiesJob from '../Jobs/BuildLocalitiesJob'
import BuildBusinessHousesJob from '../Jobs/BuildBusinessHousesJob'
import BuildPoisJob from '../Jobs/BuildPoisJob'
import BuildPostcodesJob from '../Jobs/BuildPostcodesJob'
import BuildRangesJob from '../Jobs/BuildRangesJob'
import BuildTimezoneIndexJob from '../Jobs/BuildTimezoneIndexJob'
import ClusterStreetsJob from '../Jobs/ClusterStreetsJob'
import ConflateCountryJob from '../Jobs/ConflateCountryJob'
import StageSourceJob from '../Jobs/StageSourceJob'
import StageStreetGapsJob from '../Jobs/StageStreetGapsJob'
import IndexBuild from '../Models/IndexBuild'

/** Steps `--only` runs on their own, in this process. */
export const BUILD_STEPS = ['stage', 'conflate', 'localities', 'cluster', 'postcodes', 'ranges', 'businesses', 'timezones', 'boundaries', 'pois'] as const
type Step = typeof BUILD_STEPS[number]

/** Build statuses a build cannot be resumed from: its release has been handed on. */
const HANDED_ON = ['uploaded', 'published', 'rolled_back']

interface Options {
  release?: string
  countries?: string
  input?: string
  only?: string
  resume?: boolean
  /** Go through the countries that are done too: each step keeps what is current, and redoes what older code made (#457). */
  recheck?: boolean
  without?: string
  acceptRegression?: string
  golden?: boolean
  coverage?: boolean
  upload?: boolean
}

export interface StartBuildOptions {
  release: string
  /** Countries to build; every launch country with an approved address source when absent. */
  countries?: readonly string[]
  resume?: boolean
  /** Go through the countries that are done too: each step keeps what is current, and redoes what older code made (#457). */
  recheck?: boolean
  without?: readonly OptionalPart[]
  gate?: { override?: string, golden?: boolean, coverage?: boolean, upload?: boolean }
  /** Per staging mapping, a local copy of the release's files to read instead of its release path. */
  inputs?: Readonly<Record<string, string>>
  /** The Overture release to stage from; `config.mapshq.build.overtureRelease` by default. */
  overture?: string
  /** What started the build (#42); `manual` by default. */
  trigger?: 'manual' | 'refresh'
}

export interface StartedBuild {
  buildId: number
  countries: string[]
  /** Countries this run dispatched; the others were done already. */
  dispatched: string[]
  batchId: string | null
}

/**
 * Creates or resumes a build and dispatches its work (#37). Refuses, before
 * any work, a release that exists without `resume`, one already uploaded,
 * and countries without an approved or conditional address source.
 */
export async function startBuild(options: StartBuildOptions): Promise<StartedBuild> {
  const overture = options.overture ?? buildConfig().overtureRelease
  buildDir(options.release) // validates the release id
  const countries = options.countries?.length ? [...options.countries] : buildableCountries(config.mapshq.countries)
  if (!countries.length)
    throw new BuildRefused(['no launch country has an approved or conditional address source; run the DataSource seeder'])

  const existing = IndexBuild.where('release', options.release).first()
  if (existing && !options.resume)
    throw new BuildRefused([`build ${options.release} exists (${existing.status}); pass --resume to continue it, or choose another release id`])
  if (existing && HANDED_ON.includes(String(existing.status)))
    throw new BuildRefused([`build ${options.release} is ${existing.status}; a release is never rebuilt once it has been uploaded`])

  const { stages, releaseIds } = await pinSources(countries, stagingVersions(overture))
  const build = existing ?? await IndexBuild.create({ release: options.release, trigger: options.trigger ?? 'manual' })
  const buildId = build.id as number
  // Resuming a cancelled build (#126) takes the cancel back.
  if (existing?.cancelledAt)
    await existing.update({ cancelledAt: null })
  await attachSourceReleases(buildId, releaseIds)

  const steps = parseSteps(IndexBuild.find(buildId)!.steps)
  const pending = options.resume && !options.recheck ? pendingCountries(steps, countries) : countries
  const assemble = {
    indexBuildId: buildId,
    countries,
    overture,
    ...(options.without?.length ? { without: [...options.without] } : {}),
    ...(options.gate ? { gate: options.gate } : {}),
  }
  if (!pending.length) {
    log.info(`Build ${options.release}: every country is done; assembling the release`)
    await AssembleReleaseJob.dispatch(assemble)
    return { buildId, countries, dispatched: [], batchId: null }
  }

  const jobs = longestFirst(pending).map(country => batchable(BuildCountryJob, {
    indexBuildId: buildId,
    country,
    overtureRelease: overture,
    stages: stages.filter(s => s.country === country).map(s => ({ sourceReleaseId: s.sourceReleaseId, ...(options.inputs?.[s.mapping] ? { input: options.inputs[s.mapping] } : {}) })),
  }))
  const batch = await Batch.create(jobs)
    .name(`maps:build ${options.release}`)
    .onQueue('builds')
    .allowFailures()
    .finallyHandler({ kind: 'job', name: 'AssembleReleaseJob', payload: assemble })
    .dispatch()
  await IndexBuild.find(buildId)!.update({ batchId: batch.id })
  return { buildId, countries, dispatched: pending, batchId: batch.id }
}

/** Whether the countries are built in this process, as on a builder, and not by a queue's workers. */
const runsHere = (): boolean => (config.queue?.default ?? 'sync') === 'sync'

/**
 * Builds the countries that did not finish once more, where they were built in
 * this process: no worker gives a failed one its second try there, and a
 * builder's disk is gone, with every country on it, when the command ends
 * (#453). Not those of a build staff cancelled.
 */
export async function tryUnfinishedAgain(started: StartedBuild, options: StartBuildOptions): Promise<StartedBuild> {
  const build = IndexBuild.find(started.buildId)!
  const left = pendingCountries(parseSteps(build.steps), started.countries)
  if (!runsHere() || !left.length || build.cancelledAt)
    return started
  log.warn(`Build ${options.release}: ${String(build.error ?? '')} Trying ${left.join(', ')} once more`)
  return startBuild({ ...options, resume: true, recheck: false })
}

/** Runs one step for `countries` in this process (`--only`). */
async function runStep(step: Step, release: string, countries: string[]): Promise<void> {
  const overture = buildConfig().overtureRelease
  const build = IndexBuild.where('release', release).first() ?? await IndexBuild.create({ release })
  const id = build.id as number
  if (step === 'stage') {
    const { stages, releaseIds } = await pinSources(countries, stagingVersions(overture))
    await attachSourceReleases(id, releaseIds)
    for (const s of stages) await StageSourceJob.dispatchNow({ indexBuildId: id, sourceReleaseId: s.sourceReleaseId, countries: [s.country] })
    for (const country of countries) await StageStreetGapsJob.dispatchNow({ indexBuildId: id, country, overtureRelease: overture })
  }
  if (step === 'conflate') {
    for (const country of countries) await ConflateCountryJob.dispatchNow({ indexBuildId: id, country, overtureRelease: overture })
  }
  if (step === 'localities') {
    for (const country of countries) await BuildLocalitiesJob.dispatchNow({ indexBuildId: id, country })
  }
  if (step === 'cluster') {
    // Shards are emitted once, after the last country.
    for (const [i, country] of countries.entries()) {
      const last = i === countries.length - 1
      await ClusterStreetsJob.dispatchNow({ indexBuildId: id, country, emitCountries: last ? countries : undefined, skipEmit: !last, overtureRelease: overture })
    }
  }
  if (step === 'postcodes') {
    for (const country of countries) await BuildPostcodesJob.dispatchNow({ indexBuildId: id, country })
  }
  if (step === 'ranges') {
    for (const country of countries) await BuildRangesJob.dispatchNow({ indexBuildId: id, country })
  }
  if (step === 'businesses') {
    for (const country of countries) await BuildBusinessHousesJob.dispatchNow({ indexBuildId: id, country, overtureRelease: overture })
  }
  if (step === 'timezones') await BuildTimezoneIndexJob.dispatchNow({ release })
  if (step === 'boundaries') await BuildBoundaryIndexJob.dispatchNow({ release, overture, countries })
  if (step === 'pois') {
    const { minConfidence, maxDocuments } = config.mapshq.poi
    await BuildPoisJob.dispatchNow({ countries, overtureRelease: overture, outDir: join(buildDir(release), 'pois'), minConfidence, maxDocuments })
  }
}

export function parseWithout(raw: string | undefined): OptionalPart[] {
  if (!raw) return []
  const parts = raw.split(',').map(p => p.trim()).filter(Boolean)
  const bad = parts.filter(p => !(OPTIONAL_PARTS as readonly string[]).includes(p))
  if (bad.length)
    throw new BuildRefused([`--without takes ${OPTIONAL_PARTS.join(', ')}; not ${bad.join(', ')}`])
  return parts as OptionalPart[]
}

export default defineCommand((cli) => {
  cli
    .command('maps:build', 'Build an index release: every country as a queue batch, then the release gate')
    .option('--release <id>', 'Build release id (default: the pinned Overture release)')
    .option('--countries <codes>', 'Comma-separated ISO alpha-2 codes (default: every launch country with an approved address source)')
    .option('--resume', 'Continue an existing build, skipping countries that are done')
    .option('--recheck', 'With --resume: go through the countries that are done too, and redo what older code made')
    .option('--input <path>', 'Read Overture addresses from a local copy of the pinned release (Parquet files or a glob) instead of its S3 path')
    .option('--only <step>', `Run one step in this process: ${BUILD_STEPS.join(', ')}`)
    .option('--without <parts>', `Leave release-wide parts out: ${OPTIONAL_PARTS.join(', ')}`)
    .option('--accept-regression <reason>', 'Publish even when the release gate fails; the reason is recorded')
    .option('--no-golden', 'Skip the golden queries in the release gate')
    .option('--no-coverage', 'Skip the coverage round trip in the release gate')
    .option('--no-upload', 'Gate the release but keep it local')
    .action(async (options: Options) => {
      try {
        const release = options.release ?? buildConfig().overtureRelease
        const countries = options.countries ? parseCountries(options.countries) : undefined
        if (options.only) {
          if (!(BUILD_STEPS as readonly string[]).includes(options.only))
            throw new BuildRefused([`unknown step ${options.only}; one of ${BUILD_STEPS.join(', ')}`])
          const list = countries ?? buildableCountries(config.mapshq.countries)
          await runStep(options.only as Step, release, list)
          log.success(`Done: ${options.only} for ${list.join(', ')}`)
          process.exitCode = ExitCode.Success
          return
        }
        if (options.acceptRegression !== undefined && !options.acceptRegression.trim())
          throw new BuildRefused(['--accept-regression needs a reason'])
        const gate = {
          ...(options.acceptRegression ? { override: options.acceptRegression.trim() } : {}),
          ...(options.golden === false ? { golden: false } : {}),
          ...(options.coverage === false ? { coverage: false } : {}),
          ...(options.upload === false ? { upload: false } : {}),
        }
        const asked: StartBuildOptions = { release, countries, resume: options.resume, recheck: options.recheck, without: parseWithout(options.without), gate, ...(options.input ? { inputs: { 'overture-addresses': options.input } } : {}) }
        const started = await tryUnfinishedAgain(await startBuild(asked), asked)
        const skipped = started.countries.filter(c => !started.dispatched.includes(c))
        log.info(`Build ${release} (#${started.buildId}): ${started.dispatched.length ? `${started.dispatched.join(', ')} dispatched as batch ${started.batchId}` : 'nothing left to build'}${skipped.length ? `; ${skipped.join(', ')} already done` : ''}`)
        const build = IndexBuild.find(started.buildId)!
        if (runsHere()) {
          const state = String(build.status)
          if (state === 'failed') {
            log.error(`Build ${release} failed: ${String(build.error ?? '')}`)
            process.exitCode = ExitCode.FatalError
            return
          }
          log.success(`Build ${release}: ${state}`)
        }
        else {
          log.success(`Build ${release} queued on the builds queue; follow it in index_builds.steps or the admin pipeline page`)
        }
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
