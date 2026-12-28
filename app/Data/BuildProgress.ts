/**
 * Progress bookkeeping shared by the build jobs (#21, #33, #34).
 *
 * Per-country step state lives in `IndexBuild.steps`
 * (`{ "FR": { "staging": "done" } }`), the live percentage in the queue's
 * job progress under `buildProgressId(build)`, and status changes go
 * through `transition` (app/Data/BuildState.ts).
 */

import type { BuildStatus } from './BuildState'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db, mutationCount } from '@stacksjs/database'
import { path } from '@stacksjs/path'
import { setJobProgress } from '@stacksjs/queue'
import IndexBuild from '../Models/IndexBuild'
import { dbJson } from '../Support/dbValues'
import { alreadyPassed, holdsBuilder, transition, WORKING_STATUSES } from './BuildState'

export type StepState = 'running' | 'done' | 'failed'
export type BuildSteps = Record<string, Record<string, StepState>>

export type Build = NonNullable<ReturnType<typeof IndexBuild.find>>

/** The job-progress id a build's jobs report under. */
export function buildProgressId(buildId: number): string {
  return `index-build:${buildId}`
}

/** `config.mapshq.build`: the builds directory and the pinned source releases. */
export function buildConfig(): { dir: string, overtureRelease: string, tigerVintage: string, osOpenNamesVersion: string, usNadVersion: string, usCitiesVersion: string, caCitiesVersion: string, niStreetsVersion: string, foodRegisterVersion: string, denueVersion: string, irishValuationVersion: string, euCitiesVersion: string, bavariaStreetsVersion: string } {
  return config.mapshq.build
}

/**
 * Where a staging mapping keeps the files it fetched for one source release
 * (`prepare`, #26): `<config.mapshq.build.dir>/sources/<mapping>/<version>`,
 * shared by every build that pins that release.
 */
export function sourceCacheDir(mapping: string, version: string): string {
  if (!/^[\w.-]+$/.test(mapping) || !/^[\w.-]+$/.test(version))
    throw new Error(`Bad source cache name: ${mapping}/${version}`)
  const root = buildConfig().dir
  return join(root.startsWith('/') ? root : path.projectPath(root), 'sources', mapping, version)
}

/** The working directory of a build: `<config.mapshq.build.dir>/<release>`. */
export function buildDir(release: string): string {
  if (!/^[\w.-]+$/.test(release))
    throw new Error(`Bad build release id: ${release}`)
  const root = buildConfig().dir
  return root.startsWith('/') ? join(root, release) : path.projectPath(join(root, release))
}

/** A build's `steps` column (text on SQLite, `jsonb` on PostgreSQL); `{}` when empty or unreadable. */
export function parseSteps(raw: unknown): BuildSteps {
  const value = dbJson(raw)
  return value && typeof value === 'object' ? value as BuildSteps : {}
}

export function loadBuild(id: number): Build {
  const build = IndexBuild.find(id)
  if (!build)
    throw new Error(`IndexBuild ${id} not found`)
  return build
}

/** The build that keeps another from starting (`holdsBuilder`), if any: the newest one. */
export function activeBuild(): Build | null {
  const rows = IndexBuild.whereIn('status', ['queued', ...WORKING_STATUSES, 'gating']).orderBy('id', 'desc').get() as Build[]
  return rows.find(holdsBuilder) ?? null
}

/**
 * Moves the build into `status` unless it is already there or, among the
 * working statuses, already past it (another country of the build is further
 * along, #37); throws on a move `transition` refuses. Reads the build afresh,
 * since country jobs of one build update it side by side.
 */
export async function enterStatus(build: Build, status: BuildStatus): Promise<void> {
  const fresh = loadBuild(build.id as number)
  const current = fresh.status as BuildStatus
  if (current === status || alreadyPassed(current, status)) return
  await fresh.update({
    status: transition(current, status),
    ...(fresh.startedAt ? {} : { startedAt: new Date().toISOString() }),
    // A resumed build is at work again, so it holds the builder (`holdsBuilder`).
    ...(fresh.finishedAt && WORKING_STATUSES.includes(status) ? { finishedAt: null } : {}),
  })
}

/**
 * Records one country's step state on the build. Country jobs of one build
 * run on separate workers, so the write is a compare-and-swap on the column:
 * it only lands when `steps` still holds what was read, and is retried on the
 * fresh value otherwise, so two countries finishing at once both keep their
 * state.
 */
export async function markStep(build: Build, country: string, step: string, state: StepState): Promise<void> {
  const id = build.id as number
  for (let attempt = 0; attempt < 50; attempt++) {
    const row = await db.selectFrom('index_builds').select('steps').where('id', '=', id).executeTakeFirst() as { steps: string | null } | undefined
    if (!row)
      throw new Error(`IndexBuild ${id} not found`)
    const steps = parseSteps(row.steps)
    steps[country] = { ...steps[country], [step]: state }
    let update = db.updateTable('index_builds')
      .set({ steps: JSON.stringify(steps), updated_at: new Date().toISOString().replace('T', ' ').slice(0, 19) } as never)
      .where('id', '=', id)
    update = row.steps === null ? update.where('steps', 'is', null) : update.where('steps', '=', row.steps)
    const result = await update.executeTakeFirst()
    if (mutationCount(result) > 0)
      return
    await Bun.sleep(5 + Math.random() * 20)
  }
  throw new Error(`IndexBuild ${id}: could not record ${country} ${step} ${state}; steps kept changing under it`)
}

/** Reports the build's live progress (0 to 100). */
export async function reportProgress(buildId: number, percent: number, message: string): Promise<void> {
  await setJobProgress(buildProgressId(buildId), percent, message)
}

/** Records a failure on the build: status `failed` and the message. */
export async function failBuild(build: Build, error: unknown): Promise<void> {
  const fresh = loadBuild(build.id as number)
  const message = error instanceof Error ? error.message : String(error)
  const current = fresh.status as BuildStatus
  await fresh.update({ status: current === 'failed' ? current : transition(current, 'failed'), error: message.slice(0, 10_000) })
}

/** Thrown at a step boundary of a build staff cancelled (#126). */
export class BuildCancelled extends Error {
  constructor(readonly release: string) {
    super(`build ${release} was cancelled`)
    this.name = 'BuildCancelled'
  }
}

/** Whether staff cancelled the build. */
export function isCancelled(buildId: number): boolean {
  return !!loadBuild(buildId).cancelledAt
}

/** Stops work on a cancelled build: called before each step, so a running country stops at the next one. */
export function assertNotCancelled(buildId: number): void {
  const build = loadBuild(buildId)
  if (build.cancelledAt)
    throw new BuildCancelled(String(build.release))
}
