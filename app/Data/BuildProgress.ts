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
import { path } from '@stacksjs/path'
import { setJobProgress } from '@stacksjs/queue'
import IndexBuild from '../Models/IndexBuild'
import { transition } from './BuildState'

export type StepState = 'running' | 'done' | 'failed'
export type BuildSteps = Record<string, Record<string, StepState>>

type Build = NonNullable<ReturnType<typeof IndexBuild.find>>

/** The job-progress id a build's jobs report under. */
export function buildProgressId(buildId: number): string {
  return `index-build:${buildId}`
}

/** `config.mapshq.build`: the builds directory and the pinned Overture release. */
export function buildConfig(): { dir: string, overtureRelease: string } {
  return config.mapshq.build
}

/** The working directory of a build: `<config.mapshq.build.dir>/<release>`. */
export function buildDir(release: string): string {
  if (!/^[\w.-]+$/.test(release))
    throw new Error(`Bad build release id: ${release}`)
  const root = buildConfig().dir
  return root.startsWith('/') ? join(root, release) : path.projectPath(join(root, release))
}

export function parseSteps(raw: unknown): BuildSteps {
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as BuildSteps
    }
    catch {
      return {}
    }
  }
  return raw as BuildSteps
}

export function loadBuild(id: number): Build {
  const build = IndexBuild.find(id)
  if (!build)
    throw new Error(`IndexBuild ${id} not found`)
  return build
}

/** Moves the build into `status` unless it is already there; throws on a move `transition` refuses. */
export async function enterStatus(build: Build, status: BuildStatus): Promise<void> {
  const current = build.status as BuildStatus
  if (current === status) return
  await build.update({ status: transition(current, status), ...(build.startedAt ? {} : { startedAt: new Date().toISOString() }) })
}

const stepQueues = new Map<number, Promise<void>>()

/** Records one country's step state on the build (serialized per build to prevent lost updates). */
export async function markStep(build: Build, country: string, step: string, state: StepState): Promise<void> {
  const id = build.id as number
  const prev = stepQueues.get(id) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(async () => {
    const fresh = loadBuild(id)
    const steps = parseSteps(fresh.steps)
    steps[country] = { ...steps[country], [step]: state }
    await fresh.update({ steps: JSON.stringify(steps) })
  })
  stepQueues.set(id, next)
  try {
    await next
  }
  finally {
    if (stepQueues.get(id) === next)
      stepQueues.delete(id)
  }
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
