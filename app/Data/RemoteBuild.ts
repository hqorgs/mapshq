/**
 * Index builds on the rented builder machine (#38).
 *
 * A full build needs a machine of its own (64 GB, 16 vCPU, fast local disk),
 * not the serving host. `startRemoteBuild` rents one through ts-cloud's job
 * machines (`config/cloud.ts` `jobMachines['index-build']`, which runs
 * `scripts/index-build.sh`), at the commit this host is running, and records
 * the run on a build row. The machine builds, gates and uploads on its own,
 * then shuts itself down.
 *
 * `reapRemoteBuilds` (ReapBuilderJob, every ten minutes) ends what is over:
 * a machine that finished, fell silent, logged nothing new for
 * `STILL_HOURS` or outlived `maxAgeHours` is
 * terminated, leaked security groups and key pairs are removed, and each run's
 * outcome is mirrored onto its build row from the builder's own record
 * (`builds.json`: status, gate, report). A build whose gate passed and whose
 * release reached the bucket is then published on this host when
 * `config.mapshq.refresh.publish` is `auto` (PublishReleaseJob), or waits for
 * `buddy maps:publish --release <id>`. Every outcome is mailed to ops.
 */
import type { JobMachineApi, JobReapEvent, JobReapReport, JobStatus, ResolvedJobMachine } from '@stacksjs/ts-cloud/drivers'
import type { Build } from './BuildProgress'
import type { BuildStatus } from './BuildState'
import process from 'node:process'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { awsJobMachineApi, jobRunKeys, launchJobMachine, readJobLog, readJobRun, reapJobMachines, resolveJobMachine } from '@stacksjs/ts-cloud/drivers'
import { tsCloud } from '../../config/cloud'
import IndexBuild from '../Models/IndexBuild'
import { dbJson } from '../Support/dbValues'
import { activeBuild, buildDir, loadBuild } from './BuildProgress'
import { reportBuild, sendToOps } from './BuildReport'
import { canTransition, transition } from './BuildState'

/** The job machine declared in `config/cloud.ts`. */
export const BUILDER_JOB = 'index-build'
/** Benchmarks B2 and B4 on a rented machine (scripts/benchmark.sh); it shares the builder's region, bucket and keys. */
export const BENCHMARK_JOB = 'benchmark'

/** The pipeline order a mirrored build steps through to reach the builder's status. */
const MIRROR_PATH: readonly BuildStatus[] = ['queued', 'staging', 'conflating', 'clustering', 'emitting', 'gating', 'uploaded']

export class RemoteBuildRefused extends Error {
  override name = 'RemoteBuildRefused'
}

export interface RemoteBuildOptions {
  release: string
  /** Countries to build; every launch country with an approved source when absent. */
  countries?: readonly string[]
  /** The Overture release to stage from; the builder's default (`config.mapshq.build.overtureRelease`) when absent. */
  overture?: string
  trigger?: 'manual' | 'refresh'
  /** `on-demand` for a run that must not be reclaimed; the job's declared market by default. */
  market?: 'spot' | 'on-demand'
  /** The commit to build; the one this host runs (`APP_RELEASE`) by default. */
  commit?: string
  /** Go on from what the failed build of this release had finished (`app/Data/KeptBuilds.ts`, #457). */
  resume?: boolean
}

export interface RemoteBuildStarted {
  buildId: number
  runId: string
  instanceId: string
  instanceType: string
  market: 'spot' | 'on-demand'
  commit: string | null
}

/** The builder job with one run's settings: what `job:run` reads from the environment, given here instead. */
export function builderJob(options: Pick<RemoteBuildOptions, 'release' | 'countries' | 'overture' | 'market' | 'commit' | 'resume'>): ResolvedJobMachine {
  const job = resolveJobMachine(tsCloud, BUILDER_JOB)
  const rate = config.mapshq.refresh.builderHourlyCost
  return {
    ...job,
    market: options.market ?? job.market,
    env: {
      ...job.env,
      MAPS_BUILD_RELEASE: options.release,
      MAPS_BUILD_COUNTRIES: options.countries?.length ? options.countries.join(',') : '',
      MAPS_BUILD_OVERTURE: options.overture ?? '',
      MAPS_BUILD_UPLOAD: 'true',
      MAPS_BUILDER_COMMIT: options.commit ?? '',
      MAPS_BUILD_RESUME: options.resume ? 'true' : '',
      // The builder's report prices its own hours (BuildReport `costUsd`).
      MAPS_BUILDER_HOURLY_COST: rate > 0 ? String(rate) : '',
    },
  }
}

/** The commit this host runs: Stacks loads it from the release's `.stacks-release` into `APP_RELEASE`. */
export function runningCommit(env: NodeJS.ProcessEnv = process.env): string | null {
  const sha = env.APP_RELEASE?.trim()
  return sha && /^[0-9a-f]{40}$/i.test(sha) ? sha : null
}

/**
 * Rent the builder for `release` and record the run on a build row. Refused
 * while another build holds the builder or when the release exists already.
 * The machine is gone again if anything fails before the build started on it.
 */
export async function startRemoteBuild(options: RemoteBuildOptions, api?: JobMachineApi): Promise<RemoteBuildStarted> {
  buildDir(options.release) // validates the release id
  const busy = activeBuild()
  if (busy)
    throw new RemoteBuildRefused(`build ${busy.release} is ${busy.status}; one build runs at a time`)
  const earlier = IndexBuild.where('release', options.release).first()
  if (options.resume && earlier?.status !== 'failed')
    throw new RemoteBuildRefused(`build ${options.release} ${earlier ? `is ${earlier.status}` : 'does not exist'}; only a failed one can be gone on with`)
  if (earlier && !options.resume)
    throw new RemoteBuildRefused(`build ${options.release} exists already; choose another release id`)

  const commit = options.commit ?? runningCommit()
  const job = builderJob({ ...options, commit: commit ?? undefined })
  const build = earlier ?? await IndexBuild.create({ release: options.release, trigger: options.trigger ?? 'manual' })
  const buildId = build.id as number
  try {
    const launched = await launchJobMachine(api ?? await awsJobMachineApi(job), job)
    const machine = `${launched.instanceId} ${launched.instanceType} ${job.market}`
    await loadBuild(buildId).update({
      status: transition(earlier ? 'failed' : 'queued', 'staging'),
      startedAt: new Date().toISOString(),
      ...(earlier ? { error: null, finishedAt: null, cancelledAt: null } : {}),
      builderRun: launched.runId,
      builderMachine: machine,
    })
    log.info(`[builder] ${options.release}: run ${launched.runId} started on ${machine} at ${commit ?? 'main'}${launched.skipped.length ? `; skipped ${launched.skipped.join('; ')}` : ''}`)
    return { buildId, runId: launched.runId, instanceId: launched.instanceId, instanceType: launched.instanceType, market: job.market, commit }
  }
  catch (error) {
    // Nothing runs for this build: a new row goes, so the release id stays free.
    if (!earlier)
      await loadBuild(buildId).delete()
    throw error
  }
}

/** What the builder recorded about its build (`builds.json`, one row per build on its own database). */
export interface BuilderRecord {
  release: string
  status: BuildStatus
  error: string | null
  gate: unknown
  report: unknown
  steps: unknown
}

/** The builder's record of `release` in run `runId`, from the run's artifacts; null when the run left none. */
export async function readBuilderRecord(api: JobMachineApi, job: ResolvedJobMachine, runId: string, release: string): Promise<BuilderRecord | null> {
  const body = await api.store.read(`${jobRunKeys(job, runId).artifacts}builds.json`)
  if (!body) return null
  let rows: Array<Record<string, unknown>>
  try {
    rows = JSON.parse(body) as Array<Record<string, unknown>>
  }
  catch {
    return null
  }
  const row = rows.find(r => r.release === release)
  if (!row) return null
  return {
    release,
    status: String(row.status) as BuildStatus,
    error: row.error === null || row.error === undefined ? null : String(row.error),
    gate: dbJson(row.gate) ?? null,
    report: dbJson(row.report) ?? null,
    steps: dbJson(row.steps) ?? null,
  }
}

/** Step `build` through the pipeline to `target`, or to `failed`, the way a local build would have moved. */
export async function mirrorStatus(build: Build, target: BuildStatus): Promise<void> {
  let current = String(loadBuild(build.id as number).status) as BuildStatus
  if (current === target) return
  if (target === 'failed') {
    if (canTransition(current, 'failed'))
      await loadBuild(build.id as number).update({ status: 'failed' })
    return
  }
  for (const next of MIRROR_PATH.slice(MIRROR_PATH.indexOf(current) + 1)) {
    if (!canTransition(current, next)) break
    current = next
    if (current === target) break
  }
  if (current !== target)
    throw new Error(`build ${build.release}: cannot mirror ${target} from ${String(loadBuild(build.id as number).status)}`)
  await loadBuild(build.id as number).update({ status: target })
}

/** What the builder machine last said about a run, kept on its build (`index_builds.builder_heartbeat`). */
export interface BuilderHeartbeat {
  at: string
  state: JobStatus['state']
  /** The last lines of the run's log, oldest first. */
  tail: string[]
  /** When the last of those lines was first seen. */
  since?: string
}

/** Lines of a heartbeat's tail kept on the build. */
const HEARTBEAT_LINES = 10

/**
 * A run that logs nothing new for this long hangs. Its machine goes on
 * reporting, so `silenceMinutes` never ends it: one looped for 18 hours. The
 * longest step of a country, clustering the United States, took 20 minutes.
 */
export const STILL_HOURS = 3

/** Since when a running build has logged nothing new, once that is longer than `STILL_HOURS`. */
export function stillSince(beat: BuilderHeartbeat | null, now: number): string | null {
  return beat?.since && beat.state === 'RUNNING' && now - Date.parse(beat.since) > STILL_HOURS * 3_600_000 ? beat.since : null
}

const heartbeatOf = (build: Build): BuilderHeartbeat | null => (dbJson(build.builderHeartbeat) ?? null) as BuilderHeartbeat | null

/**
 * Copy each unfinished run's heartbeat onto its build, so the build page says
 * when the machine last reported and what it was doing, and end the machine of
 * one that hangs; the reaper then finds it gone. A run that cannot be read is
 * logged and left: the reaper must still get to judge it.
 */
export async function mirrorHeartbeats(api: JobMachineApi, job: ResolvedJobMachine): Promise<number> {
  let mirrored = 0
  for (const build of IndexBuild.whereNotNull('builder_run').whereNull('finished_at').get() as Build[]) {
    try {
      const run = await readJobRun(api.store, job, String(build.builderRun))
      if (!run)
        continue
      const tail = (run.tail ?? (run.line ? [run.line] : [])).slice(-HEARTBEAT_LINES)
      const before = heartbeatOf(build)
      const since = before?.since && before.tail.at(-1) === tail.at(-1) ? before.since : new Date(api.now()).toISOString()
      const beat: BuilderHeartbeat = { at: run.updatedAt, state: run.state, tail, since }
      await build.update({ builderHeartbeat: JSON.stringify(beat) })
      mirrored++
      const machine = String(build.builderMachine ?? '').split(' ')[0]
      if (machine && stillSince(beat, api.now())) {
        log.warn(`[builder] ${build.release} has logged nothing new since ${since}; ending ${machine}`)
        await api.ec2.terminateInstances([machine])
      }
    }
    catch (error) {
      log.warn(`[builder] could not read the heartbeat of run ${build.builderRun} (${build.release}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return mirrored
}

/** Tell ops how a run without a build row ended. */
async function mailRun(kind: 'builder' | 'benchmark', event: JobReapEvent): Promise<void> {
  await sendToOps({
    subject: `MapsHQ ${kind} run ${event.runId}: ${event.outcome}`,
    body: [`The ${kind} run ${event.runId} ${event.outcome === 'succeeded' ? 'finished' : `failed: ${event.reason}`}.`, ...(event.tail.length ? ['Last lines:', event.tail.join('\n')] : [])].join('\n\n'),
    data: { runId: event.runId, outcome: event.outcome },
  })
}

export interface MirroredOutcome {
  release: string
  status: BuildStatus
  /** Whether this host should now publish it (`refresh.publish` is `auto` and it reached the bucket). */
  publish: boolean
}

/**
 * Mirror a finished run onto its build row. Repeating it is harmless: the
 * reaper retries a run whose handling threw.
 */
export async function mirrorRun(event: JobReapEvent, api: JobMachineApi, job: ResolvedJobMachine): Promise<MirroredOutcome | null> {
  const build = IndexBuild.where('builder_run', event.runId).first() as Build | undefined
  if (!build) {
    // A run started by hand (`cloud job:run index-build`): nothing to mirror, but ops hears of it.
    await mailRun('builder', event)
    return null
  }
  const release = String(build.release)
  const record = await readBuilderRecord(api, job, event.runId, release)
  const finishedAt = new Date().toISOString()
  if (record && event.outcome === 'succeeded' && (record.status === 'uploaded' || record.status === 'gating')) {
    await loadBuild(build.id as number).update({
      gate: record.gate === null ? null : JSON.stringify(record.gate),
      steps: record.steps === null ? null : JSON.stringify(record.steps),
      finishedAt,
    })
    await mirrorStatus(build, record.status)
  }
  else {
    // The run failed, or finished without a build that passed: say why from the builder's own words.
    const runLog = event.outcome === 'failed' ? await readJobLog(api.store, job, event.runId).catch(() => null) : null
    const still = stillSince(heartbeatOf(build), api.now())
    const why = record?.error
      ?? (still ? `the builder hung: it logged nothing new after ${still}, so its machine was ended` : null)
      ?? (event.outcome === 'failed' ? `the builder run failed: ${event.reason}` : `the builder run finished but recorded build ${release} as ${record?.status ?? 'missing'}`)
    const tail = (runLog ? runLog.trimEnd().split('\n').slice(-20) : event.tail).join('\n')
    await loadBuild(build.id as number).update({
      ...(record?.gate ? { gate: JSON.stringify(record.gate) } : {}),
      ...(record?.steps ? { steps: JSON.stringify(record.steps) } : {}),
      error: `${why}${tail ? `\n\nLast lines of the run:\n${tail}` : ''}`.slice(0, 10_000),
      finishedAt,
    })
    await mirrorStatus(build, 'failed')
  }
  // The report is this host's: duration from its own start, cost at the configured rate.
  await reportBuild(build.id as number)
  const status = String(loadBuild(build.id as number).status) as BuildStatus
  return { release, status, publish: status === 'uploaded' && config.mapshq.refresh.publish === 'auto' }
}

/**
 * One reaper pass over the builder's runs and the benchmarks'. `onPublish` is
 * called for each release this host should take live now.
 */
export async function reapRemoteBuilds(onPublish: (release: string) => Promise<void>, api?: JobMachineApi): Promise<JobReapReport> {
  const job = resolveJobMachine(tsCloud, BUILDER_JOB)
  const machineApi = api ?? await awsJobMachineApi(job)
  await mirrorHeartbeats(machineApi, job)
  return reapJobMachines(machineApi, [job, resolveJobMachine(tsCloud, BENCHMARK_JOB)], async (event) => {
    if (event.job === BENCHMARK_JOB) {
      await mailRun('benchmark', event)
      return
    }
    const outcome = await mirrorRun(event, machineApi, job)
    if (outcome?.publish)
      await onPublish(outcome.release)
  })
}
