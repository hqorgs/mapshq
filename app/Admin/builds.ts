/**
 * Staff actions on index builds (#126): start a build, resume a failed one
 * (only its unfinished countries run again, #37) and cancel one. Each needs a
 * reason and files a `support.build_*` audit entry on the build. The
 * confirmation the admin page shows states the cost from `buildEstimate`: the
 * last finished build's duration at the builder's hourly rate.
 *
 * One build runs at a time: start and resume are refused while another build
 * is queued, working or gated and waiting, as the scheduled refresh is (#42).
 */

import type { Staff } from './support'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { Batch } from '@stacksjs/queue'
import { startBuild } from '../Commands/MapsBuild'
import { failBuild, parseSteps } from '../Data/BuildProgress'
import { reportBuild, SUCCEEDED } from '../Data/BuildReport'
import { BuildRefused, parseCountries } from '../Data/Orchestration'
import { blockingBuild } from '../Data/Refresh'
import IndexBuild from '../Models/IndexBuild'
import { rollbackRelease } from '../Search/publish'
import { readPointer } from '../Search/release'
import { dbMs } from '../Support/dbValues'
import { requireReason, recordSupport } from './support'

type Build = NonNullable<ReturnType<typeof IndexBuild.find>>

export interface BuildEstimate {
  /** The last finished build's duration, the best guess for the next. */
  basedOn: { release: string, hours: number } | null
  hourlyCostUsd: number
  /** Null when the hourly rate (`MAPS_BUILDER_HOURLY_COST`) or a finished build is missing. */
  estimatedUsd: number | null
  /** The build holding the builder now; start and resume are refused while there is one. */
  busy: { id: number, release: string, status: string } | null
}

const hoursBetween = (from: unknown, to: unknown): number => Math.max(0, (dbMs(to) - dbMs(from)) / 3_600_000)

/** What starting or resuming a build would cost, and whether the builder is free. */
export function buildEstimate(): BuildEstimate {
  const last = IndexBuild.whereIn('status', [...SUCCEEDED]).whereNotNull('started_at').whereNotNull('finished_at').orderBy('finished_at', 'desc').first()
  const hourlyCostUsd = config.mapshq.refresh.builderHourlyCost
  const basedOn = last ? { release: String(last.release), hours: Math.round(hoursBetween(last.startedAt, last.finishedAt) * 10) / 10 } : null
  const busy = blockingBuild()
  return {
    basedOn,
    hourlyCostUsd,
    estimatedUsd: basedOn && hourlyCostUsd > 0 ? Math.round(basedOn.hours * hourlyCostUsd * 100) / 100 : null,
    busy: busy ? { id: busy.id as number, release: String(busy.release), status: String(busy.status) } : null,
  }
}

function requireBuild(id: number): Build {
  const build = Number.isInteger(id) && id > 0 ? IndexBuild.find(id) : undefined
  if (!build)
    throw new HttpError(404, 'No such build.')
  return build
}

function refuseWhileBusy(except?: number): void {
  const busy = blockingBuild()
  if (busy && busy.id !== except)
    throw new HttpError(409, `Build ${busy.release} is ${busy.status}; one build runs at a time.`)
}

async function start(fn: () => ReturnType<typeof startBuild>): ReturnType<typeof startBuild> {
  try {
    return await fn()
  }
  catch (error) {
    if (error instanceof BuildRefused)
      throw new HttpError(422, error.problems.join(' '))
    throw error
  }
}

export interface StartInput { release: unknown, countries?: unknown, reason: unknown }

/** Starts a build of `release` for the given countries (every launch country with a source when empty). */
export async function startAdminBuild(staff: Staff, input: StartInput): Promise<{ buildId: number, release: string, dispatched: string[] }> {
  const reason = requireReason(input.reason)
  const release = typeof input.release === 'string' ? input.release.trim() : ''
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release))
    throw new HttpError(422, 'A release id looks like 2026-12-16.0 (the Overture release it is built from).')
  let countries: string[] | undefined
  try {
    countries = typeof input.countries === 'string' && input.countries.trim() ? parseCountries(input.countries) : undefined
  }
  catch (error) {
    throw new HttpError(422, error instanceof BuildRefused ? error.problems.join(' ') : String(error))
  }
  refuseWhileBusy()
  if (IndexBuild.where('release', release).first())
    throw new HttpError(409, `Build ${release} exists; resume it instead.`)
  const started = await start(() => startBuild({ release, overture: release, countries }))
  await recordSupport(staff, 'build_started', null, `Started build ${release}`, reason, { countries: started.countries, estimate: buildEstimate().estimatedUsd }, { type: 'IndexBuild', id: started.buildId })
  return { buildId: started.buildId, release, dispatched: started.dispatched }
}

/** Resumes a failed or cancelled build: its finished countries are kept, the rest run again. */
export async function resumeAdminBuild(staff: Staff, id: number, rawReason: unknown): Promise<{ buildId: number, dispatched: string[] }> {
  const reason = requireReason(rawReason)
  const build = requireBuild(id)
  if (build.status !== 'failed')
    throw new HttpError(409, `Build ${build.release} is ${build.status}; only a failed or cancelled build is resumed.`)
  refuseWhileBusy(id)
  const countries = Object.keys(parseSteps(build.steps)).sort()
  const pinned = await db.selectFrom('index_build_source_releases')
    .innerJoin('source_releases', 'source_releases.id', '=', 'index_build_source_releases.source_release_id')
    .innerJoin('data_sources', 'data_sources.id', '=', 'source_releases.data_source_id')
    .select(['source_releases.version as version'])
    .where('index_build_source_releases.index_build_id', '=', id)
    .where('data_sources.provider', '=', 'overture')
    .executeTakeFirst() as { version: string } | undefined
  const started = await start(() => startBuild({ release: String(build.release), resume: true, ...(countries.length ? { countries } : {}), ...(pinned ? { overture: pinned.version } : {}) }))
  await recordSupport(staff, 'build_resumed', null, `Resumed build ${build.release}`, reason, { dispatched: started.dispatched }, { type: 'IndexBuild', id })
  return { buildId: id, dispatched: started.dispatched }
}

/**
 * Cancels a build that has not reached the bucket: its batch stops handing
 * out countries, a running country stops at its next step, nothing is
 * assembled, and the build is failed with the reason and reported.
 */
export async function cancelAdminBuild(staff: Staff, id: number, rawReason: unknown): Promise<{ buildId: number }> {
  const reason = requireReason(rawReason)
  const build = requireBuild(id)
  const status = String(build.status)
  if (SUCCEEDED.includes(status as never) || status === 'rolled_back')
    throw new HttpError(409, `Build ${build.release} is ${status}; a release in the bucket is rolled back, not cancelled.`)
  if (build.cancelledAt)
    throw new HttpError(409, `Build ${build.release} is already cancelled.`)
  await build.update({ cancelledAt: new Date().toISOString() })
  if (build.batchId) {
    const batch = await Batch.find(String(build.batchId))
    if (batch && !(await batch.finished())) await batch.cancel()
  }
  await failBuild(IndexBuild.find(id)!, new Error(`Cancelled by staff: ${reason}`))
  await recordSupport(staff, 'build_cancelled', null, `Cancelled build ${build.release}`, reason, { was: status }, { type: 'IndexBuild', id })
  await reportBuild(id)
  return { buildId: id }
}

/** LogHQ URL filtered to MapsHQ's channel and an optional release id (#126, #102). */
export function buildLogHqUrl(release?: string | null): string | null {
  const base = config.services?.loghq?.url?.replace(/\/$/, '')
  if (!base)
    return null
  const params = new URLSearchParams({ channel: 'mapshq' })
  if (release)
    params.set('q', release)
  return `${base}/logs?${params.toString()}`
}

/**
 * Rolls back the live release pointer on this host through the #41 swap path
 * and records an audited staff action (#126).
 */
export async function rollbackAdminRelease(staff: Staff, rawReason: unknown): Promise<{ release: string, previous: string | null, confirmed: boolean }> {
  const reason = requireReason(rawReason)
  const before = readPointer()
  if (!before?.previous)
    throw new HttpError(409, 'No previous release is recorded on the release pointer to roll back to.')
  const result = await rollbackRelease({ confirm: false })
  // Filed on the build that was rolled back, so its page says who did it and why;
  // a release with no build recorded on this host is filed about no row.
  const left = IndexBuild.where('release', before.release).first() as { id: number } | undefined
  await recordSupport(
    staff,
    'release_rolled_back',
    null,
    `Rolled back live release from ${before.release} to ${result.release}`,
    reason,
    { from: before.release, to: result.release },
    left ? { type: 'IndexBuild', id: Number(left.id) } : null,
  )
  return { release: result.release, previous: result.previous, confirmed: result.confirmed }
}
