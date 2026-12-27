/**
 * What the `/v1` endpoints run against in this process: the Tier 1 engine,
 * the Tier 2 address store, the active release and the source credits.
 *
 * Each is built once, on first use. The store is optional: when the release
 * directory is missing or cannot be opened, results come back at street
 * level (the same degraded mode as a Tier 2 timeout) and the reason is
 * logged once. The release swap (#41) follows the pointer: `followPointer`
 * switches the pinned index, the store and the release together. Credit lines are re-read from `DataSource`
 * every `CREDITS_TTL_MS`, so an edited credit shows without a rebuild.
 */

import type { CountryAttribution, SourceCredit, SourceDates } from './attribution'
import type { SuggestConfig, SuggestDeps } from './suggest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { AddressStore, readRelease } from './AddressStore'
import { BigTowns, loadBigTowns } from './BigTowns'
import { creditLine, groupByCountry, loadSourceCredits } from './attribution'
import { streetIndex } from './engine'
import { MemoryStreetIndex } from './MemoryStreetIndex'
import { forgetResults } from './ResultCache'
import { findPrefixIndexPath } from './SqlitePrefixStreetIndex'
import { SqliteStreetIndex } from './SqliteStreetIndex'
import { WorkerPrefixStreetIndex } from './WorkerPrefixStreetIndex'
import { TypesenseStreetIndex } from './TypesenseStreetIndex'
import type { ReleasePointer } from './release'
import type { StreetIndex } from './StreetIndex'
import { IndexTimeoutError, IndexUnavailableError } from './StreetIndex'
import { loadRelease, readPointer, readReleaseInfo } from './release'

type Store = NonNullable<SuggestDeps['store']>

/** How long credit lines are kept before `DataSource` is read again. */
export const CREDITS_TTL_MS = 60_000

/** The release being served: its id and the `DataSource` slugs it was built from. */
export interface ActiveRelease {
  id: string
  sources: ReadonlySet<string>
  /** Per source, the dates its credit line is filled with (`release.json`). */
  dates?: ReadonlyMap<string, SourceDates>
}

let store: Promise<Store | null> | undefined
let storeFailedAt = 0
let degradedPrefix: WorkerPrefixStreetIndex | null | undefined
let degradedPrefixOverride: StreetIndex | null | undefined
let release: ActiveRelease | null | undefined
let tier1: Promise<void> | undefined
/** Whether the last try found the engine away, so it is logged once per outage. */
let engineAway = false
let credits: { at: number, value: Promise<Map<string, SourceCredit>> } | undefined
/** The index pinned to the release the last swap installed (#41); until a swap, the process's own. */
let pinned: StreetIndex | undefined
/** The pointer this process serves, as `release|dir|activatedAt`; undefined until first read. */
let followed: string | undefined
/** The largest towns of the release being served (#285), once they are read. */
let towns: { release: string, failedAt?: number, value?: BigTowns } | undefined
let followCheckedAt = 0
let following: Promise<void> | undefined
let failedKey: string | undefined
const STORE_RETRY_MS = 30_000

/** Where Tier 2 lives: the active release's directory when the pointer names one, else `config.mapshq.store.path`. */
function storePath(): string {
  return readPointer()?.dir ?? config.mapshq.store.path
}

async function openStore(): Promise<Store | null> {
  const { workers, mmapBytes, timeoutMs, reverseTimeoutMs } = config.mapshq.store
  const path = storePath()
  if (!existsSync(path)) {
    log.warn(`[search] no Tier 2 release at ${path}; results are street level until one is installed`)
    return null
  }
  try {
    return await AddressStore.open({ path, workers, mmapBytes, timeoutMs, reverseTimeoutMs })
  }
  catch (error) {
    log.error(`[search] could not open the Tier 2 release at ${path}; results are street level`, error)
    return null
  }
}

/** The Tier 2 store, or null when there is none to read. Retries after a cooldown when opening previously failed. */
export function addressStore(): Promise<Store | null> {
  if (storeFailedAt > 0 && Date.now() - storeFailedAt >= STORE_RETRY_MS) {
    store = undefined
    storeFailedAt = 0
  }
  store ??= openStore().then((opened) => {
    if (!opened)
      storeFailedAt = Date.now()
    return opened
  })
  return store
}

/** The release's degraded prefix index, in a worker of its own so its reads never block the event loop. */
function openDegradedPrefix(dir = storePath(), releaseId?: string): WorkerPrefixStreetIndex | null {
  const file = findPrefixIndexPath(dir, releaseId)
  if (!file)
    return null
  try {
    return new WorkerPrefixStreetIndex(file, releaseId ?? 'unknown', config.mapshq.store.prefixTimeoutMs, config.mapshq.store.prefixWorkers)
  }
  catch (error) {
    log.warn(`[search] could not open degraded prefix index at ${file}`, error)
    return null
  }
}

/** The on-disk SQLite FTS5 prefix index for ADR 0002 degraded mode (#9), or null when not present. */
export function degradedPrefixIndex(): StreetIndex | null {
  if (degradedPrefixOverride !== undefined)
    return degradedPrefixOverride
  if (degradedPrefix === undefined) {
    const pointer = readPointer()
    degradedPrefix = openDegradedPrefix(pointer?.dir ?? config.mapshq.store.path, pointer?.release)
  }
  return degradedPrefix
}

/** Install a degraded prefix index (or null to disable it), used by tests and swaps. */
export function setDegradedPrefixIndex(next: StreetIndex | null | undefined): void {
  forgetResults()
  degradedPrefixOverride = next
}

/** Serve a different Tier 2 store, and the release it holds, from now on (the release swap, #41). */
export function setAddressStore(next: Store | null, nextRelease?: ActiveRelease | null): void {
  // Answers from the store being replaced must not be served from the result cache (#60).
  forgetResults()
  store = Promise.resolve(next)
  storeFailedAt = 0
  release = nextRelease
  pinned = undefined
  // Whoever installs a store says what serves now: the pointer as it stands is followed.
  followed = currentPointerKey()
}

function pointerKey(pointer: ReleasePointer | null): string {
  return pointer ? `${pointer.release}|${pointer.dir}|${pointer.activatedAt}` : ''
}

function currentPointerKey(): string {
  try {
    return pointerKey(readPointer())
  }
  catch {
    return ''
  }
}

/** The index requests search: pinned to the swapped-in release, or the process's own before any swap. */
function servingIndex(): StreetIndex {
  return pinned ?? streetIndex()
}

/**
 * Follow the release pointer (#41). Every `release.followMs`, each process
 * reads the pointer; when it names another release, the new Tier 1 release
 * and Tier 2 store are made ready first, then the index requests use and the
 * store are switched in one synchronous step, so a request sees either the
 * old pair or the new pair. The old store stays open `drainMs` for requests
 * that started on it. A release that cannot be served (not in the engine,
 * Tier 2 files missing) is refused and the current one stays live.
 */
export function followPointer(options: { force?: boolean } = {}): Promise<void> {
  const now = Date.now()
  if (!options.force && now - followCheckedAt < config.mapshq.release.followMs)
    return following ?? Promise.resolve()
  followCheckedAt = now
  following ??= swapIfMoved().finally(() => {
    following = undefined
  })
  return following
}

async function swapIfMoved(): Promise<void> {
  let pointer: ReleasePointer | null
  try {
    pointer = readPointer()
  }
  catch (error) {
    log.error('[search] the release pointer cannot be read; serving the current release', error)
    return
  }
  const key = pointerKey(pointer)
  const index = streetIndex()
  // First sight: when the engine serves nothing yet, or already this release,
  // the lazily opened store and engine serve this pointer; nothing to switch.
  // An engine that is down has nothing to switch either, and must not fail the
  // request: a process that started while Typesense was loading answered 500
  // to everything instead of searching the index on disk (ADR 0004).
  if (followed === undefined) {
    let live: string | null = null
    try {
      live = pointer ? (await index.stats()).activeRelease : null
    }
    catch (error) {
      if (error instanceof IndexUnavailableError || error instanceof IndexTimeoutError) return
      throw error
    }
    if (!pointer || live === null || live === pointer.release) {
      followed = key
      return
    }
  }
  if (!pointer || key === followed)
    return

  try {
    // Requests keep reading the release they have while the next one is prepared.
    if (!pinned) {
      const live = (await index.stats()).activeRelease
      if (live)
        pinned = index.pin(live)
    }
    const loaded = (await index.stats()).releases.includes(pointer.release)
    if (!loaded) {
      if (!(index instanceof MemoryStreetIndex))
        throw new Error(`release ${pointer.release} is not loaded into the ${index.engine} engine (buddy maps:publish loads it)`)
      await loadRelease(index, pointer.release, pointer.dir)
    }
    const { workers, mmapBytes, timeoutMs, reverseTimeoutMs } = config.mapshq.store
    const nextStore = await AddressStore.open({ path: pointer.dir, workers, mmapBytes, timeoutMs, reverseTimeoutMs })
    const nextPrefix = openDegradedPrefix(pointer.dir, pointer.release)
    const nextRelease = readActiveRelease(pointer)

    // The switch: one synchronous step.
    const replaced = store
    const replacedPrefix = degradedPrefix
    const was = release?.id ?? null
    pinned = index.pin(pointer.release)
    forgetResults()
    store = Promise.resolve(nextStore)
    storeFailedAt = 0
    degradedPrefix = nextPrefix
    release = nextRelease
    tier1 = Promise.resolve()
    followed = key
    failedKey = undefined

    // The process's own index follows, for the readiness probes and stats.
    await index.activate(pointer.release)
    log.info(`[search] now serving release ${pointer.release}${was ? ` (was ${was})` : ''}`)
    const timer = setTimeout(() => {
      void replaced?.then(old => old && 'close' in old && typeof old.close === 'function' ? old.close() : undefined).catch(() => {})
      replacedPrefix?.close()
    }, Math.max(0, config.mapshq.release.drainMs))
    ;(timer as { unref?: () => void }).unref?.()
  }
  catch (error) {
    if (failedKey !== key)
      log.error(`[search] cannot serve release ${pointer.release} yet; still serving ${release?.id ?? 'the current release'}`, error)
    failedKey = key
  }
}

function readActiveRelease(pointer: ReleasePointer | null = readPointer()): ActiveRelease | null {
  const path = pointer?.dir ?? config.mapshq.store.path
  if (!existsSync(path))
    return null
  try {
    const { label, shards } = readRelease(path)
    const info = readReleaseInfo(path)
    const dates = new Map(Object.entries(info?.sources ?? {}))
    return { id: pointer?.release ?? label, sources: new Set([...shards.flatMap(s => s.manifest?.sources ?? []), ...dates.keys()]), dates }
  }
  catch (error) {
    log.error(`[search] could not read the release at ${path}`, error)
    return null
  }
}

let recalled: { index: TypesenseStreetIndex, done: Promise<void> } | undefined

/**
 * Gives the engine's index the costly answers earlier processes kept for the
 * release being served, once (#393). The readiness probe waits for it, so a
 * new version has them before its first visitor. Search does without when the
 * file cannot be used.
 */
export function recallAnswers(): Promise<void> {
  const index = servingIndex()
  if (recalled?.index === index)
    return recalled.done
  const dir = readPointer()?.dir
  if (!config.mapshq.release.warm || !dir || !(index instanceof TypesenseStreetIndex))
    return Promise.resolve()
  void recalled?.done.then((was => () => was.stopRemembering())(recalled.index))
  const start = performance.now()
  const done = index.rememberIn(join(dir, config.mapshq.typesense.costlyFile)).then(
    count => log.info(`[search] begins with ${count} answers the engine gave before, read in ${Math.round(performance.now() - start)} ms`),
    error => log.warn(`[search] cannot keep the engine's answers in ${dir}`, error),
  )
  recalled = { index, done }
  return done
}

/** The release being served, or null when none is installed. */
export function activeRelease(): ActiveRelease | null {
  if (release === undefined)
    release = readActiveRelease()
  return release
}

/** Every usable source's credit, re-read from `DataSource` once `CREDITS_TTL_MS` has passed. */
export function sourceCredits(now = Date.now()): Promise<Map<string, SourceCredit>> {
  if (!credits || now - credits.at >= CREDITS_TTL_MS) {
    const value = loadSourceCredits()
    const entry = { at: now, value }
    credits = entry
    value.catch(() => {
      if (credits === entry) credits = undefined // try again on the next request
    })
  }
  return credits.value
}

/** Read the credit lines again on the next request. */
export function reloadCredits(): void {
  credits = undefined
}

/**
 * The in-memory engine holds nothing until something imports into it: on
 * first use it loads the release the pointer names (`buddy maps:load`).
 * Engines with their own storage (Typesense, SQLite) were loaded by
 * `maps:load`. The readiness probes (#68) call it too, so a fresh process
 * starts loading as soon as a load balancer asks whether it is ready.
 */
export function ensureTier1(): Promise<void> {
  tier1 ??= (async () => {
    const index = streetIndex()
    const pointer = readPointer()
    if (!pointer)
      return
    // Typesense and SQLite hold their releases themselves (`buddy maps:load` imported them): serve the one the pointer names.
    if (index instanceof TypesenseStreetIndex || index instanceof SqliteStreetIndex) {
      await index.activate(pointer.release)
      return
    }
    if (!(index instanceof MemoryStreetIndex))
      return
    // A release imported into this process already (a test, a command) wins over the pointer.
    if ((await index.stats()).activeRelease)
      return
    const { documents } = await loadRelease(index, pointer.release, pointer.dir)
    log.info(`[search] loaded release ${pointer.release} into the memory engine: ${documents} streets`)
  })().then(() => { engineAway = false }, (error) => {
    tier1 = undefined // try again on the next request
    // An engine that is restarting fails every request until it is back: say it once.
    // The index on disk answers meanwhile, and readiness reports the engine.
    if (error instanceof IndexUnavailableError) {
      if (!engineAway)
        log.warn(`[search] the engine is not serving; searching the index on disk until it is (${error.message})`)
      engineAway = true
      return
    }
    log.error('[search] could not make the active release searchable', error)
  })
  return tier1
}

/**
 * The release's largest towns, read once in the background: a search does not
 * wait for them, and finds a half-typed city as the engine does until then.
 */
function bigTowns(index: StreetIndex, id: string): BigTowns | undefined {
  if (towns?.release !== id || (towns.failedAt !== undefined && Date.now() - towns.failedAt >= STORE_RETRY_MS)) {
    const entry: NonNullable<typeof towns> = { release: id }
    towns = entry
    loadBigTowns(index).then((value) => { entry.value = value }, (error) => {
      entry.failedAt = Date.now()
      log.warn('[search] could not read the largest towns; a half-typed city may be missed until they are', error)
    })
  }
  return towns.value
}

/** Everything `suggest()` needs, from this process's engine, store and credits. */
export async function suggestDeps(): Promise<SuggestDeps> {
  await followPointer()
  const [, store, credits] = await Promise.all([ensureTier1(), addressStore(), sourceCredits()])
  const current = activeRelease()
  const degradedIndex = degradedPrefixIndex()
  const index = servingIndex()
  const largest = bigTowns(index, current?.id ?? '')
  return {
    index,
    ...(largest ? { towns: largest } : {}),
    ...(degradedIndex ? { degradedIndex } : {}),
    store,
    ...(current?.id ? { release: current.id } : {}),
    attribution: sources => creditLine(sources, credits, current?.dates),
  }
}

/** `config.mapshq.suggest` and `.resolve` / `.rank` as the pipeline's config. */
export function suggestConfig(): SuggestConfig {
  const { suggest, resolve, rank, poi } = config.mapshq
  return {
    minLength: suggest.minLength,
    deadlineMs: suggest.deadlineMs,
    candidatesPerHypothesis: suggest.candidatesPerHypothesis,
    probeStreets: suggest.probeStreets,
    maxInterpolationGapMeters: resolve.maxInterpolationGapMeters,
    rank,
    poi: poi.enabled,
    categoryRadiusMeters: poi.maxCategoryRadiusMeters,
  }
}

/**
 * Stop the Tier 2 workers. A server never needs this; a command that ran
 * queries in-process (`maps:golden`) calls it, or the workers keep the
 * process alive after its work is done.
 */
export async function closeRuntime(): Promise<void> {
  const open = await store
  const openPrefix = degradedPrefix
  forgetResults()
  store = undefined
  storeFailedAt = 0
  degradedPrefix = undefined
  degradedPrefixOverride = undefined
  release = undefined
  tier1 = undefined
  pinned = undefined
  followed = undefined
  towns = undefined
  followCheckedAt = 0
  failedKey = undefined
  openPrefix?.close()
  if (open && 'close' in open && typeof open.close === 'function')
    await open.close()
}

/** What `reverse()` needs: the engine (loaded from the release), Tier 2 store and credits. */
export async function reverseDeps(): Promise<import('./reverse').ReverseDeps> {
  await followPointer()
  const [, store, credits] = await Promise.all([ensureTier1(), addressStore(), sourceCredits()])
  return { index: servingIndex(), store, attribution: sources => creditLine(sources, credits, activeRelease()?.dates) }
}

/** The credits of the live release: what `GET /v1/attribution`, the coverage page and the data sources page show. */
export interface LiveAttribution {
  release: string | null
  /** Every credit line on one line, `; `-separated. */
  attribution: string
  countries: CountryAttribution[]
}

/** Credits for the sources the live release was built from, optionally for some countries only. */
export async function liveAttribution(countries?: readonly string[]): Promise<LiveAttribution> {
  const live = activeRelease()
  const credits = await sourceCredits()
  const grouped = groupByCountry(credits.values(), { present: live?.sources ?? new Set<string>(), ...(live?.dates ? { dates: live.dates } : {}), ...(countries ? { countries } : {}) })
  return {
    release: live?.id ?? null,
    attribution: creditLine(grouped.flatMap(c => c.sources.map(s => s.slug)), credits, live?.dates),
    countries: grouped,
  }
}
