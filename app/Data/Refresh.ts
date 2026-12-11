/**
 * The scheduled refresh (#42). Overture publishes a release about once a
 * month; the scheduler checks daily (CheckSourceReleasesJob) and, when a
 * release newer than any build was pinned to is out, starts a build of it on
 * the builds queue (RefreshIndexJob, `startBuild` with trigger `refresh`). The
 * build runs its countries, assembles and gates the release as any build does
 * (#37, #40); `config.mapshq.refresh.publish` decides whether a release that
 * passes is uploaded at once or waits for `buddy maps:gate`.
 *
 * - One at a time: no refresh starts while a build is queued, working or
 *   gated and waiting, and the check-and-start runs under a cache lock, so
 *   two checks at once cannot both start one.
 * - Every build ends with a report (app/Data/BuildReport.ts), kept on the
 *   build and mailed to `refresh.reportEmail`.
 * - No successful build within `refresh.staleDays` raises an alert there.
 *
 * Where the builds queue runs is the builder machine's business (#38); this
 * module only queues the work and reads the result.
 */

import type { OptionalPart } from './Assemble'
import type { BuildStatus } from './BuildState'
import { cache } from '@stacksjs/cache'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { isUniqueViolation } from '@stacksjs/orm'
import { startBuild } from '../Commands/MapsBuild'
import IndexBuild from '../Models/IndexBuild'
import { dbTime } from '../Support/dbValues'
import { siteUrl } from '../Support/seo'
import { minutesBetween, sendToOps, SUCCEEDED } from './BuildReport'
import { WORKING_STATUSES } from './BuildState'
import { BuildRefused } from './Orchestration'
import { RemoteBuildRefused, startRemoteBuild } from './RemoteBuild'

/** A build in one of these holds the refresh lock: it is queued, being built, or gated and waiting. */
export const REFRESH_BLOCKING: readonly BuildStatus[] = ['queued', ...WORKING_STATUSES, 'gating']
const RELEASE_ID = /^\d{4}-\d{2}-\d{2}\.\d+$/

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function prefixesOf(xml: string): string[] {
  return [...xml.matchAll(/<CommonPrefixes>\s*<Prefix>([^<]+)<\/Prefix>/g)].map(m => m[1]!)
}

/**
 * The newest Overture release that has the addresses theme, from an anonymous
 * listing of the public bucket; null when it cannot be listed. Release ids
 * (`2026-11-18.0`) sort by date, then by the patch number.
 */
export async function latestOvertureRelease(fetchImpl: FetchLike = fetch, base = config.mapshq.refresh.overtureBucketUrl): Promise<string | null> {
  const list = await fetchImpl(`${base}/?list-type=2&prefix=release/&delimiter=/`)
  if (!list.ok)
    throw new Error(`listing Overture releases failed: HTTP ${list.status}`)
  const releases = prefixesOf(await list.text())
    .map(p => p.slice('release/'.length).replace(/\/$/, ''))
    .filter(id => RELEASE_ID.test(id))
    .sort(compareReleases)
    .reverse()
  for (const id of releases) {
    // A release is listed as soon as its first theme lands; wait for addresses.
    const theme = await fetchImpl(`${base}/?list-type=2&prefix=release/${id}/theme=addresses/type=address/&max-keys=1`)
    if (theme.ok && /<KeyCount>[1-9]/.test(await theme.text()))
      return id
  }
  return null
}

/** Orders release ids `YYYY-MM-DD.n` by date, then patch. */
export function compareReleases(a: string, b: string): number {
  const [da, pa] = a.split('.')
  const [dbb, pb] = b.split('.')
  return da === dbb ? Number(pa) - Number(pb) : da! < dbb! ? -1 : 1
}

/** The newest Overture release any build has been pinned to, from the builds' source releases. */
export async function newestPinnedOverture(): Promise<string | null> {
  const rows = await db.selectFrom('source_releases')
    .innerJoin('index_build_source_releases', 'index_build_source_releases.source_release_id', '=', 'source_releases.id')
    .innerJoin('data_sources', 'data_sources.id', '=', 'source_releases.data_source_id')
    .select(['source_releases.version as version'])
    .where('data_sources.provider', '=', 'overture')
    .execute() as Array<{ version: string }>
  const versions = [...new Set(rows.map(r => r.version))].filter(v => RELEASE_ID.test(v)).sort(compareReleases)
  return versions.at(-1) ?? null
}

/** The build holding the refresh lock, if any: the record its query returns. */
export function blockingBuild() {
  return IndexBuild.whereIn('status', [...REFRESH_BLOCKING]).orderBy('id', 'desc').first() ?? null
}

export type RefreshDecision =
  | { action: 'start', overture: string, pinned: string | null }
  | { action: 'none' | 'busy' | 'disabled', overture: string | null, pinned: string | null, reason: string }

/** Whether a refresh should start now, and of which Overture release. */
export async function decideRefresh(options: { fetch?: FetchLike, force?: boolean } = {}): Promise<RefreshDecision> {
  if (!config.mapshq.refresh.enabled && !options.force)
    return { action: 'disabled', overture: null, pinned: null, reason: 'the scheduled refresh is off (MAPS_REFRESH_ENABLED)' }
  const [overture, pinned] = await Promise.all([latestOvertureRelease(options.fetch), newestPinnedOverture()])
  if (!overture)
    return { action: 'none', overture, pinned, reason: 'no Overture release with addresses was found' }
  if (pinned && compareReleases(overture, pinned) <= 0)
    return { action: 'none', overture, pinned, reason: `Overture ${overture} is not newer than ${pinned}, the newest release built` }
  const busy = blockingBuild()
  if (busy)
    return { action: 'busy', overture, pinned, reason: `build ${busy.release} is ${busy.status}; Overture ${overture} waits until it is done` }
  return { action: 'start', overture, pinned }
}

export type RefreshStart =
  | { started: true, buildId: number, release: string, dispatched: string[] }
  | { started: false, reason: string }

/**
 * Starts the refresh build of `overture`: release id = the Overture release
 * id, every launch country with an approved source, gated, and uploaded only
 * when `publish` is `auto`. Refused while another build holds the lock; a
 * build the sources refuse is reported by mail, since no build row exists to
 * carry the report. `inputs` and `without` are `maps:build`'s `--input`
 * (a local copy of the release's files) and `--without`.
 */
export async function startRefresh(overture: string, options: { inputs?: Readonly<Record<string, string>>, without?: readonly OptionalPart[] } = {}): Promise<RefreshStart> {
  const lock = cache.lock('mapshq:refresh:start', 120)
  const result = await lock.get(async (): Promise<RefreshStart> => {
    const busy = blockingBuild()
    if (busy)
      return { started: false, reason: `build ${busy.release} is ${busy.status}` }
    if (IndexBuild.where('release', overture).first())
      return { started: false, reason: `build ${overture} exists already; resume it with buddy maps:build --release ${overture} --resume` }
    try {
      // Production builds on the rented builder (#38); it gates and uploads, and
      // ReapBuilderJob publishes the release here when `publish` is `auto`.
      if (config.mapshq.refresh.builder === 'remote') {
        const remote = await startRemoteBuild({ release: overture, overture, trigger: 'refresh', market: 'on-demand' })
        return { started: true, buildId: remote.buildId, release: overture, dispatched: [`builder run ${remote.runId} on ${remote.instanceType}`] }
      }
      const started = await startBuild({ release: overture, overture, trigger: 'refresh', gate: { upload: config.mapshq.refresh.publish === 'auto' }, ...(options.inputs ? { inputs: options.inputs } : {}), ...(options.without?.length ? { without: options.without } : {}) })
      return { started: true, buildId: started.buildId, release: overture, dispatched: started.dispatched }
    }
    catch (error) {
      if (isUniqueViolation(error))
        return { started: false, reason: `build ${overture} was started by another check` }
      if (error instanceof RemoteBuildRefused)
        return { started: false, reason: error.message }
      if (error instanceof BuildRefused) {
        await sendToOps({
          subject: `MapsHQ refresh ${overture}: refused before it started`,
          body: [`The scheduled refresh of Overture ${overture} did not start:`, ...error.problems.map(p => `- ${p}`), 'Fix the sources, then run buddy maps:build --release <id>.'].join('\n\n'),
          data: { overture, problems: error.problems },
        })
        return { started: false, reason: error.message }
      }
      throw error
    }
  })
  return result === false ? { started: false, reason: 'another refresh check holds the start lock' } : result
}

export interface FreshnessCheck {
  stale: boolean
  /** The newest build whose release reached the bucket. */
  lastSuccess: { release: string, finishedAt: string } | null
  ageDays: number | null
  alerted: boolean
}

/** Raises the stale-refresh alert when no build has been published within `staleDays`. */
export async function checkRefreshFreshness(options: { now?: Date, staleDays?: number } = {}): Promise<FreshnessCheck> {
  const now = options.now ?? new Date()
  const staleDays = options.staleDays ?? config.mapshq.refresh.staleDays
  const last = IndexBuild.whereIn('status', [...SUCCEEDED]).whereNotNull('finished_at').orderBy('finished_at', 'desc').first()
  const finishedAt = dbTime(last?.finishedAt)
  const ageDays = finishedAt ? minutesBetween(finishedAt, now) / (60 * 24) : null
  const stale = ageDays === null || ageDays > staleDays
  let alerted = false
  if (stale) {
    const since = finishedAt ? `The last published release is ${last!.release}, finished ${finishedAt.slice(0, 10)}, ${Math.floor(ageDays!)} days ago.` : 'No release has been published yet.'
    const busy = blockingBuild()
    alerted = await sendToOps({
      subject: `MapsHQ data is stale: no published build in ${staleDays} days`,
      body: [
        since,
        busy ? `Build ${busy.release} is ${busy.status}${busy.status === 'gating' ? '; if it passed, publish it with buddy maps:gate --release ' + busy.release : ''}.` : 'No build is running.',
        `The refresh checks for new Overture releases daily${config.mapshq.refresh.enabled ? '' : ', but it is off (MAPS_REFRESH_ENABLED)'}. See ${siteUrl()}/admin/builds.`,
      ].join('\n\n'),
      data: { lastSuccess: last ? { release: String(last.release), finishedAt } : null, staleDays },
    })
  }
  return { stale, lastSuccess: last && finishedAt ? { release: String(last.release), finishedAt } : null, ageDays, alerted }
}
