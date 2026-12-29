/**
 * Taking a release live on the serving host, and back (#41).
 *
 * MapsHQ runs on the shared HQ host, so a release is swapped in place:
 *
 *   fetch (if not on disk) ─▶ verify against its manifest ─▶ load into the
 *   engine beside the live release ─▶ canary queries on the new release ─▶
 *   pointer ─▶ every API process switches (runtime `followPointer`) ─▶
 *   confirmed through `/api/health/data` ─▶ build marked published
 *
 * Nothing moves until the new release has passed the canary: a corrupted
 * artifact or a release that answers badly leaves the live one serving. The
 * canary warms the new release first (each query once, with time to spare),
 * so it judges and traffic meets a release that is ready, not a cold one.
 *
 * Disk and engine each hold the live release and, from the swap until the
 * next publish, the one it replaced: a new release arrives only once every
 * other is gone from both (`pruneReleaseDirs`, `loadIntoEngine`).
 * The release it replaced stays loaded for `release.keepPreviousHours`, so
 * `maps:rollback` is a pointer change; `pruneEngineReleases` drops it after
 * that, and drops any other inactive release at once (each holds a full copy
 * of the index in Typesense's memory).
 */

import type { ManifestFileKind, ReleaseManifest } from '../Data/Manifest'
import type { GoldenRow } from './golden'
import type { StreetIndex } from './StreetIndex'
import type { SuggestConfig } from './suggest'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { fetchRelease } from '../Data/Artifacts'
import { MANIFEST_FILE_KINDS } from '../Data/ArtifactKinds'
import { canTransition } from '../Data/BuildState'
import { expectedDocuments, MANIFEST_FILE, readManifest, verifyRelease } from '../Data/Manifest'
import { recordReleaseBuild } from '../Data/ReleaseRecord'
import { readinessUrl } from '../Slo/slo'
import { AddressStore } from './AddressStore'
import { streetIndex } from './engine'
import { evaluateGolden, judgeGolden } from './golden'
import { goldenRowsFor } from './goldenSearch'
import { MemoryStreetIndex } from './MemoryStreetIndex'
import { SqliteStreetIndex } from './SqliteStreetIndex'
import { activateRelease, readPointer, releaseDir, shippedTier1File, streamStreetDocuments } from './release'
import { followPointer, suggestConfig } from './runtime'
import { suggest } from './suggest'

export class PublishError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublishError'
  }
}

export interface PublishOptions {
  /** The release directory, when it is not under the artifacts path. */
  dir?: string
  /** Golden rows per country the canary asks (`release.canaryRows`). */
  canaryRows?: number
  /** Where the canary's golden rows are read from (default `tests/golden`). */
  goldenDir?: string
  /** Wait for the API processes to report the release (default: yes, unless the engine is in this process). */
  confirm?: boolean
  /** How the API is asked; tests pass the in-process router. */
  fetcher?: typeof fetch
}

export interface PublishResult {
  release: string
  previous: string | null
  /** `imported`; `adopted` when the engine took the release's shipped SQLite file (#224); `reused` when it already held the whole release. */
  load: 'imported' | 'adopted' | 'reused'
  documents: number
  canary: { rows: number, ok: boolean, answered: boolean, reasons: string[] }
  confirmed: boolean
  dropped: string[]
}

/**
 * A release directory with a manifest, fetched from the bucket when it is not
 * on disk, and checked file by file. A directory an earlier fetch left
 * incomplete is completed from the bucket (files already right are kept)
 * before it is checked again.
 */
async function verifiedRelease(release: string, dir: string, index: StreetIndex): Promise<ReleaseManifest> {
  const bucket = !!config.mapshq.artifacts.bucket
  // Every file the manifest lists: it is checked file by file below, and the
  // gate and coverage reports are the live release's record too. Tier 1 as a
  // SQLite file (#224) only on a host whose engine adopts it: elsewhere it is
  // 14 GB nothing reads.
  const kinds = releaseKindsFor(index)
  const fetch = async (why: string) => {
    log.info(`[publish] fetching release ${release} from the bucket (${why})`)
    await fetchRelease(release, dir, kinds)
  }
  if (!existsSync(join(dir, MANIFEST_FILE))) {
    if (!bucket)
      throw new PublishError(`${dir} has no ${MANIFEST_FILE} and no artifacts bucket is configured to fetch it from`)
    await fetch('not on disk')
  }
  let manifest = readManifest(dir)
  if (manifest.release !== release)
    throw new PublishError(`${dir} holds release ${manifest.release}, not ${release}`)
  let problems = await verifyRelease(dir, manifest, { kinds, gently: true })
  if (problems.length && bucket) {
    await fetch(problems.join('; '))
    manifest = readManifest(dir)
    problems = await verifyRelease(dir, manifest, { kinds, gently: true })
  }
  if (problems.length)
    throw new PublishError(`release ${release} does not match its manifest: ${problems.join('; ')}`)
  return manifest
}

/** The kinds of release file a host serving from `index` fetches and checks. */
export function releaseKindsFor(index: StreetIndex): ManifestFileKind[] {
  return MANIFEST_FILE_KINDS.filter(kind => kind !== 'tier1' || index instanceof SqliteStreetIndex)
}

/** Load `release` into the engine, or reuse it when the engine already holds every document. */
async function loadIntoEngine(index: StreetIndex, release: string, dir: string, expected: number): Promise<{ load: PublishResult['load'], documents: number }> {
  const stats = await index.stats()
  if (stats.releases.includes(release)) {
    const held = (await index.pin(release).stats()).documents
    if (held === expected && expected > 0)
      return { load: 'reused', documents: held }
    if (stats.activeRelease === release)
      throw new PublishError(`release ${release} is live with ${held} documents, its manifest says ${expected}; publish a new release instead`)
    log.warn(`[publish] the engine holds ${held} of ${expected} documents of ${release}; loading it again`)
    await index.drop(release)
  }
  // Imported beside the live release and not activated: processes switch on the pointer.
  // Each release is a full copy of the index in the engine's memory, so the
  // engine is sized for two, the live one and this one (config/cloud.ts). Any
  // other is dropped first: the switch would retire it anyway, the release kept
  // for rollback being the one this replaces.
  const live = readPointer()?.release ?? stats.activeRelease
  for (const other of stats.releases.filter(r => r !== live && r !== release)) {
    await index.drop(other)
    log.info(`[publish] dropped release ${other} from the ${index.engine} engine to make room for ${release}`)
  }
  // Shipped as one SQLite file (#224): the engine takes the file the builder
  // wrote, already checked against the manifest, instead of importing.
  const shipped = shippedTier1File(index, release, dir)
  let documents = 0
  if (shipped) {
    try {
      documents = (await (index as SqliteStreetIndex).adopt(release, shipped)).documents
    }
    catch (error) {
      throw new PublishError(`release ${release} could not be adopted from ${shipped}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  else {
    await index.createRelease(release)
    try {
      const result = await index.import(release, streamStreetDocuments(dir))
      if (result.failed)
        throw new PublishError(`${result.failed} documents of ${release} did not import: ${result.errors.slice(0, 3).join('; ')}`)
      documents = result.imported
    }
    catch (error) {
      await index.drop(release).catch(() => {})
      throw error
    }
  }
  if (documents !== expected) {
    await index.drop(release).catch(() => {})
    throw new PublishError(`release ${release} loaded ${documents} documents, its manifest says ${expected}`)
  }
  return { load: shipped ? 'adopted' : 'imported', documents }
}

/** How long the canary's warming pass gives each query: the build gate's deadline (app/Data/Gate.ts). */
const CANARY_WARM_DEADLINE_MS = 10_000

/** Golden queries against the new release before any traffic sees it. */
/**
 * The status probes (#68, `config.mapshq.monitoring.queries`) whose countries
 * the release covers, as golden rows: StatusHQ asks them as soon as the
 * release is live, so a release that fails one is not switched to.
 */
export function probeRows(countries: readonly string[]): GoldenRow[] {
  const covered = new Set(countries.map(c => c.toUpperCase()))
  const queries = Object.values(config.mapshq.monitoring.queries as Record<string, Array<Omit<GoldenRow, 'class' | 'country'>>>).flat()
  return queries
    .filter(q => q.countries?.length && q.countries.every(c => covered.has(c.toUpperCase())))
    .map(q => ({ ...q, class: 'clean' as const, country: q.countries![0]!.toUpperCase(), maxRank: q.maxRank ?? 3 }))
}

async function canary(index: StreetIndex, release: string, dir: string, manifest: ReleaseManifest, rowsPerCountry: number, goldenDir?: string): Promise<PublishResult['canary']> {
  const rows = Object.keys(manifest.countries).flatMap(c => (goldenDir ? goldenRowsFor(c, goldenDir) : goldenRowsFor(c)).slice(0, rowsPerCountry))
  const probes = probeRows(Object.keys(manifest.countries))
  if (!rows.length && !probes.length) {
    log.warn(`[publish] no golden rows for the countries of ${release}; the canary only checks that the release answers`)
    const [hits] = await index.pin(release).search([{ text: 'a' }], {})
    return { rows: 0, ok: true, answered: !!hits?.length, reasons: hits?.length ? [] : ['the release answered nothing'] }
  }
  const { workers, mmapBytes, timeoutMs } = config.mapshq.store
  const store = await AddressStore.open({ path: dir, workers, mmapBytes, timeoutMs })
  try {
    const deps = { index: index.pin(release), store, release, attribution: () => '' }
    const cfg = suggestConfig()
    const ask = (q: string, extra: Pick<GoldenRow, 'proximity' | 'countries' | 'types'>, config: SuggestConfig) =>
      suggest({ q, params: { limit: 5, ...(extra.proximity ? { proximity: extra.proximity } : {}), ...(extra.countries ? { countries: extra.countries } : {}), ...(extra.types ? { types: extra.types } : {}) } }, deps, config)
    let answered = false
    const search = async ({ q, proximity, countries, types }: Pick<GoldenRow, 'q' | 'proximity' | 'countries' | 'types'>) => {
      const { body } = await ask(q, { proximity, countries, types }, cfg)
      answered ||= body.results.length > 0
      return body.results.map(r => ({ id: (r as { id?: string }).id, text: r.text }))
    }
    // A just-imported collection is cold: its first reads come from disk and
    // can overrun the request deadline, when the engine answers with what it
    // found so far. Ask every row once with time to spare, then judge them at
    // the API's own deadline; traffic switched over meets a warm release too.
    for (const row of [...rows, ...probes])
      await ask(row.q, row, { ...cfg, deadlineMs: CANARY_WARM_DEADLINE_MS }).catch(() => {})
    const verdict = rows.length ? judgeGolden(await evaluateGolden(rows, search)) : { ok: true, reasons: [] as string[] }
    // Judged one by one, not as a share: each is a check the status page shows.
    const probeFailures = (await evaluateGolden(probes, search)).flatMap(r => r.failures)
      .map(f => `status probe "${f.q}" did not return ${f.expected} in its top ${probes.find(p => p.q === f.q)?.maxRank ?? 3}`)
    return { rows: rows.length + probes.length, ok: verdict.ok && !probeFailures.length, answered, reasons: [...verdict.reasons, ...probeFailures] }
  }
  finally {
    await store.close()
  }
}

/** Wait until the API reports `release` as live and served, through `/api/health/data`. */
async function confirmServed(release: string, fetcher: typeof fetch, timeoutMs: number): Promise<boolean> {
  const url = readinessUrl().replace(/\/api\/health\/ready$/, '/api/health/data')
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      const res = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(3000) })
      const body = await res.json().catch(() => null) as { release?: string | null, serving?: string | null } | null
      if (body?.release === release && !body.serving)
        return true
    }
    catch {}
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  return false
}

/** Whether `release` is, or was, the one the API served: here by the pointer, on any box by its build. */
async function hasServed(release: string, pointer: ReturnType<typeof readPointer>): Promise<boolean> {
  if (pointer?.release === release || pointer?.previous?.release === release)
    return true
  const row = await db.selectFrom('index_builds').select(['status']).where('release', '=', release).executeTakeFirst() as { status: string } | undefined
  return row?.status === 'published' || row?.status === 'rolled_back'
}

async function setBuildStatus(release: string, to: 'published' | 'rolled_back'): Promise<void> {
  const row = await db.selectFrom('index_builds').select(['id', 'status']).where('release', '=', release).executeTakeFirst() as { id: number, status: string } | undefined
  if (!row || row.status === to)
    return
  if (!canTransition(row.status as never, to)) {
    log.warn(`[publish] build ${row.id} (${release}) is ${row.status}; not marking it ${to}`)
    return
  }
  await db.updateTable('index_builds').set({ status: to, updated_at: new Date().toISOString() } as never).where('id', '=', Number(row.id)).execute()
}

/**
 * Drop every release the engine holds except the live one and, within
 * `keepPreviousHours` of the swap, the one it replaced.
 */
export async function pruneEngineReleases(now: Date = new Date(), index: StreetIndex = streetIndex()): Promise<string[]> {
  const pointer = readPointer()
  if (!pointer)
    return []
  const keep = new Set([pointer.release])
  const swappedAt = Date.parse(pointer.activatedAt)
  const graceMs = Number(config.mapshq.release.keepPreviousHours) * 3_600_000
  if (pointer.previous && Number.isFinite(swappedAt) && now.getTime() - swappedAt < graceMs)
    keep.add(pointer.previous.release)
  const stats = await index.stats()
  if (stats.activeRelease)
    keep.add(stats.activeRelease)
  const dropped: string[] = []
  for (const release of stats.releases.filter(r => !keep.has(r))) {
    await index.drop(release)
    dropped.push(release)
    log.info(`[publish] dropped release ${release} from the ${index.engine} engine`)
  }
  return dropped
}

/**
 * Remove the release directories in `root` other than `keep`: before a new
 * release is fetched, only the live one stays on disk beside it, as only the
 * live one stays in the engine (`loadIntoEngine`). Each is a full copy of
 * the index on disk (18 GB for the launch countries), so the one the live
 * release replaced has to go before the next arrives; a rollback to it
 * fetches it from the bucket again. Only directories holding a manifest are
 * releases: anything else in `root` is left alone.
 */
export function pruneReleaseDirs(keep: readonly string[], root: string): string[] {
  if (!existsSync(root))
    return []
  const removed: string[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || keep.includes(entry.name))
      continue
    const dir = join(root, entry.name)
    if (!existsSync(join(dir, MANIFEST_FILE)))
      continue
    rmSync(dir, { recursive: true, force: true })
    removed.push(entry.name)
    log.info(`[publish] removed release ${entry.name} from ${root} to make room`)
  }
  return removed
}

/** A release loaded and checked on this box, not yet switched to (#99). */
export interface PreparedRelease {
  release: string
  dir: string
  manifest: ReleaseManifest
  load: PublishResult['load']
  documents: number
  canary: PublishResult['canary']
  /** `performance.now()` at the start, after the load and after the canary, for the "is live" line. */
  timings: { started: number, loadedAt: number, checkedAt: number }
}

/** The file a prepared release leaves in its directory, so a later switch, in any process, knows it passed. */
export const PREPARED_FILE = '.prepared.json'

/**
 * Verify, load and canary a release on this box without switching to it: the
 * first half of `maps:publish`, and what each box does before any of them
 * switches when a release goes to several (#99, app/Data/replicaPublish.ts).
 * A release that fails the canary is dropped again and nothing changes.
 */
export async function prepareRelease(release: string, options: PublishOptions = {}): Promise<PreparedRelease> {
  const settings = config.mapshq.release
  const started = performance.now()
  const dir = options.dir ?? releaseDir(release)
  const before = readPointer()
  // Only the managed releases directory is pruned, never around a directory given by hand.
  const root = config.mapshq.artifacts.path
  if (before && before.release !== release && dir === releaseDir(release, root))
    pruneReleaseDirs([before.release, release], root)
  const index = streetIndex()
  const manifest = await verifiedRelease(release, dir, index)
  const loaded = await loadIntoEngine(index, release, dir, expectedDocuments(manifest))
  const loadedAt = performance.now()

  const check = await canary(index, release, dir, manifest, options.canaryRows ?? Number(settings.canaryRows), options.goldenDir)
  // The queries a release must answer grow over time. One that has served before
  // is not refused for missing the newer ones, or there would be no way back.
  if (!check.ok && check.answered && await hasServed(release, before)) {
    log.warn(`[publish] ${release} has served before; going back to it although it misses ${check.reasons.join('; ')}`)
  }
  else if (!check.ok) {
    if (loaded.load !== 'reused' && before?.release !== release)
      await index.drop(release).catch(() => {})
    throw new PublishError(`release ${release} failed the canary, nothing was switched: ${check.reasons.join('; ')}`)
  }
  const checkedAt = performance.now()
  await Bun.write(join(dir, PREPARED_FILE), JSON.stringify({ release, preparedAt: new Date().toISOString(), load: loaded.load, documents: loaded.documents, canary: check }))
  return { release, dir, manifest, load: loaded.load, documents: loaded.documents, canary: check, timings: { started, loadedAt, checkedAt } }
}

/**
 * A release an earlier `prepareRelease` left ready on this box, read back from
 * its directory: what a switch in another process (the API, after a queued
 * prepare) goes by. Null when it was never prepared here.
 */
export async function preparedRelease(release: string, dir: string = releaseDir(release)): Promise<PreparedRelease | null> {
  const file = Bun.file(join(dir, PREPARED_FILE))
  if (!await file.exists())
    return null
  const saved = await file.json().catch(() => null) as { release?: string, load?: PublishResult['load'], documents?: number, canary?: PublishResult['canary'] } | null
  if (!saved || saved.release !== release)
    return null
  const now = performance.now()
  return { release, dir, manifest: readManifest(dir), load: saved.load ?? 'reused', documents: Number(saved.documents ?? 0), canary: saved.canary ?? { rows: 0, ok: true, answered: true, reasons: [] }, timings: { started: now, loadedAt: now, checkedAt: now } }
}

/** Switch this box to a prepared release and confirm it is served: the second half of `maps:publish`. */
export async function switchRelease(prepared: PreparedRelease, options: PublishOptions = {}): Promise<PublishResult> {
  const settings = config.mapshq.release
  const { release, dir, manifest } = prepared
  const { started, loadedAt, checkedAt } = prepared.timings
  const index = streetIndex()

  // Its build and coverage on this host's record before the switch, so the
  // listeners of the switch (the changelog, the coverage pages) find them.
  await recordReleaseBuild(release, dir, manifest)

  // Republishing the live release keeps the release it replaced as the rollback target.
  const { previous } = await activateRelease(release, dir)
  const inProcess = index instanceof MemoryStreetIndex
  let confirmed = false
  if (inProcess) {
    await followPointer({ force: true })
    confirmed = true
  }
  else if (options.confirm !== false) {
    confirmed = await confirmServed(release, options.fetcher ?? fetch, Number(settings.confirmTimeoutMs))
    if (!confirmed)
      log.warn(`[publish] the API did not report ${release} within ${settings.confirmTimeoutMs} ms; check /api/health/data`)
  }
  await setBuildStatus(release, 'published')
  const dropped = await pruneEngineReleases()
  const seconds = (from: number, to: number): string => `${((to - from) / 1000).toFixed(1)} s`
  const done = performance.now()
  log.info(`[publish] release ${release} is live in ${seconds(started, done)} (${prepared.load} ${seconds(started, loadedAt)}, canary ${seconds(loadedAt, checkedAt)}, switch ${seconds(checkedAt, done)}; ${prepared.documents} documents)${previous ? `; ${previous.release} kept for rollback` : ''}`)
  return { release, previous: previous?.release ?? null, load: prepared.load, documents: prepared.documents, canary: prepared.canary, confirmed, dropped }
}

/** `buddy maps:publish --release <id>` on one box: verify, load, canary, switch, confirm. */
export async function publishRelease(release: string, options: PublishOptions = {}): Promise<PublishResult> {
  return await switchRelease(await prepareRelease(release, options), options)
}

/** `buddy maps:rollback`: back to the release the live one replaced. */
export async function rollbackRelease(options: Omit<PublishOptions, 'dir'> = {}): Promise<PublishResult> {
  const pointer = readPointer()
  if (!pointer?.previous)
    throw new PublishError('the release pointer names no previous release to roll back to')
  const bad = pointer.release
  const result = await publishRelease(pointer.previous.release, { ...options, dir: pointer.previous.dir })
  await setBuildStatus(bad, 'rolled_back')
  return result
}
