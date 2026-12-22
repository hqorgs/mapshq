/**
 * The data pipeline as the admin area shows it (#126): index builds with
 * their steps, source releases and artifacts; data sources with their licence
 * and release history; per-country coverage against the previous published
 * build; and the release this box serves. Every figure comes from the rows
 * the build jobs write (#19) and the release pointer (#41); the actions staff
 * take on builds are in app/Admin/builds.ts.
 */
import type { BuildSteps } from '../Data/BuildProgress'
import type { BuildReport } from '../Data/BuildReport'
import type { GateReport } from '../Data/Gate'
import type { BuilderHeartbeat } from '../Data/RemoteBuild'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { COVERAGE_LEVEL_RANK } from '../Coverage/level'
import { parseSteps } from '../Data/BuildProgress'
import { readPointer } from '../Search/release'
import { dbJson, dbTime } from '../Support/dbValues'
import { configuredReplicaUrls } from '../Support/replicaCache'
import { activeRelease, followPointer } from '../Search/runtime'

export interface SourceReleaseRef {
  id: number
  source: string
  sourceName: string
  version: string
  rowCount: number | null
  fetchedAt: string | null
}

export interface BuildSummary {
  id: number
  release: string
  status: string
  /** `manual` or `refresh`, the scheduled refresh (#42). */
  trigger: string
  /** When staff cancelled it (#126). */
  cancelledAt: string | null
  startedAt: string | null
  finishedAt: string | null
  /** Seconds from start to finish, or to now while it runs; null before it started. */
  durationSeconds: number | null
  countries: string[]
  sourceReleases: SourceReleaseRef[]
  artifacts: { count: number, bytes: number }
  error: string | null
  /** Whether this box serves the build's release now. */
  live: boolean
}

export interface BuildArtifactRow {
  kind: string
  shard: string
  path: string
  bytes: number
  rows: number
  sha256: string
  contentHash: string | null
}

export interface CoverageChange {
  country: string
  level: string
  addressPoints: number
  streets: number
  /** The previous published build's address points, or null when it had none for this country. */
  previousAddressPoints: number | null
  /** Signed change as a fraction (-0.02 is a 2% drop); null without a previous figure. */
  change: number | null
  /** A drop larger than `config.mapshq.coverage.regressionDrop`, or a level that went down. */
  regression: boolean
  previousLevel: string | null
}

export interface BuildDetail extends BuildSummary {
  /** Per country, the state of each step (`IndexBuild.steps`). */
  steps: BuildSteps
  artifacts: { count: number, bytes: number }
  artifactRows: BuildArtifactRow[]
  coverage: CoverageChange[]
  /** The published build the coverage is compared with. */
  comparedWith: { id: number, release: string } | null
  idStability: unknown
  /** The rented machine the build ran on (#38) and its last heartbeat; null for a build on this host. */
  builder: { machine: string, heartbeat: BuilderHeartbeat | null } | null
  /** The release gate's report (#40, `GateReport`), when the build was gated. */
  gate: GateReport | null
  /** The build report (#42, `BuildReport`), written when the build stopped. */
  report: BuildReport | null
  /** What staff did to the build (start, resume, cancel), newest first, from the audit log. */
  actions: Array<{ type: string, description: string, reason: string | null, by: number | null, at: string | null }>
}

export interface LiveRelease {
  /** The release the pointer names, as `/api/health/data` will report it. */
  release: string | null
  dir: string | null
  activatedAt: string | null
  /** The release this process serves, if it differs from the pointer (a swap not yet picked up). */
  serving: string | null
  build: { id: number, status: string } | null
}

const LEVEL_RANK: Record<string, number> = COVERAGE_LEVEL_RANK

const num = (v: unknown): number => Number(v ?? 0) || 0

function duration(startedAt: string | null, finishedAt: string | null, now: number): number | null {
  if (!startedAt)
    return null
  const end = finishedAt ? Date.parse(finishedAt) : now
  return Math.max(0, Math.round((end - Date.parse(startedAt)) / 1000))
}

interface BuildRow {
  id: number
  release: string
  status: string
  started_at: string | null
  finished_at: string | null
  steps: string | null
  error: string | null
  id_stability: string | null
  trigger: string
  cancelled_at: string | null
  builder_machine: string | null
  builder_heartbeat: unknown
  gate: string | null
  report: string | null
}

async function sourceReleasesOf(buildIds: number[]): Promise<Map<number, SourceReleaseRef[]>> {
  const out = new Map<number, SourceReleaseRef[]>()
  if (buildIds.length === 0)
    return out
  const rows = await db.selectFrom('index_build_source_releases')
    .innerJoin('source_releases', 'source_releases.id', '=', 'index_build_source_releases.source_release_id')
    .innerJoin('data_sources', 'data_sources.id', '=', 'source_releases.data_source_id')
    .select(['index_build_source_releases.index_build_id as build', 'source_releases.id as id', 'data_sources.slug as source', 'data_sources.name as sourceName', 'source_releases.version as version', 'source_releases.row_count as rowCount', 'source_releases.fetched_at as fetchedAt'])
    .where('index_build_source_releases.index_build_id', 'in', buildIds)
    .orderBy('data_sources.slug')
    .execute() as Array<{ build: number, id: number, source: string, sourceName: string, version: string, rowCount: number | null, fetchedAt: string | null }>
  for (const row of rows) {
    const list = out.get(Number(row.build)) ?? []
    list.push({ id: Number(row.id), source: row.source, sourceName: row.sourceName, version: row.version, rowCount: row.rowCount === null ? null : num(row.rowCount), fetchedAt: dbTime(row.fetchedAt) })
    out.set(Number(row.build), list)
  }
  return out
}

async function artifactTotals(buildIds: number[]): Promise<Map<number, { count: number, bytes: number }>> {
  const out = new Map<number, { count: number, bytes: number }>()
  if (buildIds.length === 0)
    return out
  const rows = await db.selectFrom('build_artifacts')
    .select(['index_build_id as build', db.fn.count('id').as('count'), db.fn.sum('bytes').as('bytes')])
    .where('index_build_id', 'in', buildIds)
    .groupBy('index_build_id')
    .execute() as Array<{ build: number, count: number | string, bytes: number | string | null }>
  for (const row of rows)
    out.set(Number(row.build), { count: num(row.count), bytes: num(row.bytes) })
  return out
}

function summarize(row: BuildRow, sources: Map<number, SourceReleaseRef[]>, artifacts: Map<number, { count: number, bytes: number }>, live: string | null, now: number): BuildSummary {
  const startedAt = dbTime(row.started_at)
  const finishedAt = dbTime(row.finished_at)
  return {
    id: Number(row.id),
    release: row.release,
    status: row.status,
    trigger: row.trigger ?? 'manual',
    cancelledAt: dbTime(row.cancelled_at),
    startedAt,
    finishedAt,
    durationSeconds: duration(startedAt, finishedAt, now),
    countries: Object.keys(parseSteps(row.steps)).sort(),
    sourceReleases: sources.get(Number(row.id)) ?? [],
    artifacts: artifacts.get(Number(row.id)) ?? { count: 0, bytes: 0 },
    error: row.error ?? null,
    live: live !== null && row.release === live,
  }
}

const BUILD_COLUMNS = ['id', 'release', 'status', 'started_at', 'finished_at', 'steps', 'error', 'id_stability', 'trigger', 'cancelled_at', 'builder_machine', 'builder_heartbeat'] as const

/** The most recent builds, newest first. */
export async function listBuilds(limit = 50, now = Date.now()): Promise<BuildSummary[]> {
  const rows = await db.selectFrom('index_builds').select([...BUILD_COLUMNS]).orderBy('id', 'desc').limit(limit).execute() as BuildRow[]
  const ids = rows.map(r => Number(r.id))
  const [sources, artifacts] = await Promise.all([sourceReleasesOf(ids), artifactTotals(ids)])
  const live = readPointer()?.release ?? null
  return rows.map(row => summarize(row, sources, artifacts, live, now))
}

/** The published build that finished before `build`, the baseline its coverage is compared with. */
async function baselineFor(build: BuildRow): Promise<{ id: number, release: string } | null> {
  let query = db.selectFrom('index_builds').select(['id', 'release']).where('status', '=', 'published').where('id', '!=', build.id)
  if (build.finished_at)
    query = query.where('finished_at', '<', build.finished_at)
  const row = await query.orderBy('finished_at', 'desc').executeTakeFirst() as { id: number, release: string } | undefined
  return row ? { id: Number(row.id), release: row.release } : null
}

interface CoverageRow { country: string, level: string, address_points: number | string, streets: number | string }

async function coverageOf(buildId: number): Promise<CoverageRow[]> {
  return await db.selectFrom('country_coverages').select(['country', 'level', 'address_points', 'streets']).where('index_build_id', '=', buildId).orderBy('country').execute() as CoverageRow[]
}

/** Per country, a build's counts against a baseline build's. */
export function compareCoverage(current: readonly CoverageRow[], previous: readonly CoverageRow[], maxDrop = config.mapshq.coverage.regressionDrop): CoverageChange[] {
  const before = new Map(previous.map(r => [r.country, r]))
  return current.map((row) => {
    const prior = before.get(row.country)
    const addressPoints = num(row.address_points)
    const previousAddressPoints = prior ? num(prior.address_points) : null
    const change = previousAddressPoints ? (addressPoints - previousAddressPoints) / previousAddressPoints : null
    const levelDown = prior ? (LEVEL_RANK[row.level] ?? 0) < (LEVEL_RANK[prior.level] ?? 0) : false
    return {
      country: row.country,
      level: row.level,
      addressPoints,
      streets: num(row.streets),
      previousAddressPoints,
      change,
      regression: levelDown || (change !== null && change < -maxDrop),
      previousLevel: prior?.level ?? null,
    }
  })
}

/** One build with its steps, artifacts and coverage, or null when it does not exist. */
export async function buildDetail(id: number, now = Date.now()): Promise<BuildDetail | null> {
  const row = await db.selectFrom('index_builds').select([...BUILD_COLUMNS, 'gate', 'report']).where('id', '=', id).executeTakeFirst() as BuildRow | undefined
  if (!row)
    return null
  const [sources, artifacts, artifactRows, current, baseline] = await Promise.all([
    sourceReleasesOf([id]),
    artifactTotals([id]),
    db.selectFrom('build_artifacts').select(['kind', 'shard', 'path', 'bytes', 'rows', 'sha256', 'content_hash']).where('index_build_id', '=', id).execute() as Promise<Array<{ kind: string, shard: string, path: string, bytes: unknown, rows: unknown, sha256: string, content_hash: string | null }>>,
    coverageOf(id),
    baselineFor(row),
  ])
  const previous = baseline ? await coverageOf(baseline.id) : []
  const actions = await db.selectFrom('activities')
    .select(['type', 'description', 'properties', 'created_at'])
    .where('subject_type', '=', 'IndexBuild')
    .where('subject_id', '=', id)
    // Every staff action filed on the build: starting, resuming, cancelling it, and rolling it back.
    .where('type', 'like', 'support.%')
    .orderBy('id', 'desc')
    .execute() as Array<{ type: string, description: string, properties: string | null, created_at: string | null }>
  return {
    ...summarize(row, sources, artifacts, readPointer()?.release ?? null, now),
    steps: parseSteps(row.steps),
    // Sorted here, not in SQL: `kind` is an enum on PostgreSQL, which orders
    // by declaration rather than by name, so the two databases listed them differently.
    artifactRows: artifactRows.sort((x, y) => x.kind.localeCompare(y.kind) || String(x.shard).localeCompare(String(y.shard))).map(a => ({ kind: a.kind, shard: a.shard, path: a.path, bytes: num(a.bytes), rows: num(a.rows), sha256: a.sha256, contentHash: a.content_hash ?? null })),
    coverage: compareCoverage(current, previous),
    comparedWith: baseline,
    idStability: dbJson(row.id_stability) ?? null,
    builder: row.builder_machine ? { machine: row.builder_machine, heartbeat: (dbJson(row.builder_heartbeat) ?? null) as BuilderHeartbeat | null } : null,
    gate: (dbJson(row.gate) ?? null) as GateReport | null,
    report: (dbJson(row.report) ?? null) as BuildReport | null,
    actions: actions.map((a) => {
      const props = (dbJson(a.properties) ?? {}) as { reason?: string, staff?: number }
      return { type: a.type, description: a.description, reason: props.reason ?? null, by: props.staff ?? null, at: dbTime(a.created_at) }
    }),
  }
}

/** The release this box serves, from the pointer, with its build when one is recorded. */
export async function liveRelease(): Promise<LiveRelease> {
  // A pointer that just moved is followed first, so `serving` names a process that lags, not one that has not looked.
  await followPointer()
  const pointer = readPointer()
  const serving = activeRelease()?.id ?? null
  const build = pointer
    ? await db.selectFrom('index_builds').select(['id', 'status']).where('release', '=', pointer.release).executeTakeFirst() as { id: number, status: string } | undefined
    : undefined
  return {
    release: pointer?.release ?? null,
    dir: pointer?.dir ?? null,
    activatedAt: pointer?.activatedAt || null,
    serving: serving !== (pointer?.release ?? null) ? serving : null,
    build: build ? { id: Number(build.id), status: build.status } : null,
  }
}

/** What one regional replica (#99) says it serves, from its own `/api/health/data`. */
export interface ReplicaRelease {
  url: string
  release: string | null
  /** The release its process serves, when it differs from its pointer. */
  serving: string | null
  activatedAt: string | null
  /** Its data freshness (`fresh`, `stale`, `none`); `null` when it did not answer. */
  state: string | null
  /** Why it did not answer; `null` when it did. */
  error: string | null
}

/**
 * Ask each configured regional replica (`MAPS_REPLICA_URLS`, #99) which
 * release it serves, through the same `/api/health/data` StatusHQ reads, at
 * once and with a short timeout, so one box that is down only marks its own
 * row. Empty on a host without replicas.
 */
export async function replicaReleases(timeoutMs = 3000): Promise<ReplicaRelease[]> {
  return await Promise.all(configuredReplicaUrls().map(async (url): Promise<ReplicaRelease> => {
    try {
      const res = await fetch(`${url}/api/health/data`, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } })
      const body = await res.json().catch(() => null) as { release?: unknown, serving?: unknown, activatedAt?: unknown, state?: unknown } | null
      if (!body || typeof body !== 'object')
        return { url, release: null, serving: null, activatedAt: null, state: null, error: `HTTP ${res.status} without a health report` }
      const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
      return { url, release: text(body.release), serving: text(body.serving), activatedAt: text(body.activatedAt), state: text(body.state), error: null }
    }
    catch (error) {
      return { url, release: null, serving: null, activatedAt: null, state: null, error: error instanceof Error ? error.message : String(error) }
    }
  }))
}

export interface SourceSummary {
  id: number
  slug: string
  name: string
  country: string
  region: string | null
  provider: string
  tier: string
  status: string
  license: string | null
  licenseUrl: string | null
  credit: string | null
  shareAlike: boolean
  latest: { version: string, rowCount: number | null, fetchedAt: string | null } | null
  /** When the source was last checked: its latest release's fetch time, else its last edit. */
  checkedAt: string | null
}

interface SourceRow {
  id: number
  slug: string
  name: string
  country: string
  region: string | null
  provider: string
  tier: string
  status: string
  license_spdx: string | null
  license_name: string | null
  license_url: string | null
  attribution_text: string | null
  share_alike: number | boolean
  notes: string | null
  updated_at: string | null
}

const SOURCE_COLUMNS = ['id', 'slug', 'name', 'country', 'region', 'provider', 'tier', 'status', 'license_spdx', 'license_name', 'license_url', 'attribution_text', 'share_alike', 'notes', 'updated_at'] as const

interface ReleaseRow { id: number, data_source_id: number, version: string, row_count: number | null, fetched_at: string | null, checksum: string | null, url: string | null }

function presentSource(row: SourceRow, latest: ReleaseRow | undefined): SourceSummary {
  return {
    id: Number(row.id),
    slug: row.slug,
    name: row.name,
    country: row.country,
    region: row.region ?? null,
    provider: row.provider,
    tier: row.tier,
    status: row.status,
    license: row.license_spdx ?? row.license_name ?? null,
    licenseUrl: row.license_url ?? null,
    credit: row.attribution_text ?? null,
    shareAlike: Boolean(row.share_alike),
    latest: latest ? { version: latest.version, rowCount: latest.row_count === null ? null : num(latest.row_count), fetchedAt: dbTime(latest.fetched_at) } : null,
    checkedAt: dbTime(latest?.fetched_at) ?? dbTime(row.updated_at),
  }
}

/** Every data source, by country then slug, with its latest release. */
export async function listSources(): Promise<SourceSummary[]> {
  const rows = await db.selectFrom('data_sources').select([...SOURCE_COLUMNS]).orderBy('country').orderBy('slug').execute() as SourceRow[]
  const releases = await db.selectFrom('source_releases').select(['id', 'data_source_id', 'version', 'row_count', 'fetched_at', 'checksum', 'url']).orderBy('id', 'desc').execute() as ReleaseRow[]
  const latest = new Map<number, ReleaseRow>()
  for (const r of releases) {
    if (!latest.has(Number(r.data_source_id)))
      latest.set(Number(r.data_source_id), r)
  }
  return rows.map(row => presentSource(row, latest.get(Number(row.id))))
}

export interface SourceDetail extends SourceSummary {
  /** The licence review's notes (docs/legal/data-licences.md). */
  notes: string | null
  /** Every release ingested, newest first, with its record count: the trend. */
  releases: Array<{ id: number, version: string, rowCount: number | null, fetchedAt: string | null, checksum: string | null, url: string | null, builds: Array<{ id: number, release: string }> }>
}

/** One source with its release history, or null when it does not exist. */
export async function sourceDetail(id: number): Promise<SourceDetail | null> {
  const row = await db.selectFrom('data_sources').select([...SOURCE_COLUMNS]).where('id', '=', id).executeTakeFirst() as SourceRow | undefined
  if (!row)
    return null
  const releases = await db.selectFrom('source_releases').select(['id', 'data_source_id', 'version', 'row_count', 'fetched_at', 'checksum', 'url']).where('data_source_id', '=', id).orderBy('id', 'desc').execute() as ReleaseRow[]
  const used = releases.length
    ? await db.selectFrom('index_build_source_releases')
      .innerJoin('index_builds', 'index_builds.id', '=', 'index_build_source_releases.index_build_id')
      .select(['index_build_source_releases.source_release_id as releaseId', 'index_builds.id as id', 'index_builds.release as release'])
      .where('index_build_source_releases.source_release_id', 'in', releases.map(r => Number(r.id)))
      .orderBy('index_builds.id', 'desc')
      .execute() as Array<{ releaseId: number, id: number, release: string }>
    : []
  return {
    ...presentSource(row, releases[0]),
    notes: row.notes ?? null,
    releases: releases.map(r => ({
      id: Number(r.id),
      version: r.version,
      rowCount: r.row_count === null ? null : num(r.row_count),
      fetchedAt: dbTime(r.fetched_at),
      checksum: r.checksum ?? null,
      url: r.url ?? null,
      builds: used.filter(u => Number(u.releaseId) === Number(r.id)).map(u => ({ id: Number(u.id), release: u.release })),
    })),
  }
}

/** Per country, the latest build's coverage against the published build before it. */
export async function coverageOverview(): Promise<{ build: { id: number, release: string, status: string } | null, comparedWith: { id: number, release: string } | null, countries: CoverageChange[] }> {
  const newest = await db.selectFrom('country_coverages').select(['index_build_id']).orderBy('index_build_id', 'desc').executeTakeFirst() as { index_build_id: number } | undefined
  const latest = newest
    ? await db.selectFrom('index_builds').select([...BUILD_COLUMNS]).where('id', '=', Number(newest.index_build_id)).executeTakeFirst() as BuildRow | undefined
    : undefined
  if (!latest)
    return { build: null, comparedWith: null, countries: [] }
  const baseline = await baselineFor(latest)
  const [current, previous] = await Promise.all([coverageOf(Number(latest.id)), baseline ? coverageOf(baseline.id) : Promise.resolve([])])
  return { build: { id: Number(latest.id), release: latest.release, status: latest.status }, comparedWith: baseline, countries: compareCoverage(current, previous) }
}
