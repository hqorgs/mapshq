/**
 * What the `/v1` endpoints run against in this process: the Tier 1 engine,
 * the Tier 2 address store, the active release and the source credits.
 *
 * Each is built once, on first use. The store is optional: when the release
 * directory is missing or cannot be opened, results come back at street
 * level (the same degraded mode as a Tier 2 timeout) and the reason is
 * logged once. The release swap (#41) replaces the store and the release
 * through `setAddressStore`. Credit lines are re-read from `DataSource`
 * every `CREDITS_TTL_MS`, so an edited credit shows without a rebuild.
 */

import type { CountryAttribution, SourceCredit, SourceDates } from './attribution'
import type { SuggestConfig, SuggestDeps } from './suggest'
import { existsSync } from 'node:fs'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { AddressStore, readRelease } from './AddressStore'
import { creditLine, groupByCountry, loadSourceCredits } from './attribution'
import { streetIndex } from './engine'
import { MemoryStreetIndex } from './MemoryStreetIndex'
import { forgetResults } from './ResultCache'
import { TypesenseStreetIndex } from './TypesenseStreetIndex'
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
let release: ActiveRelease | null | undefined
let tier1: Promise<void> | undefined
let credits: { at: number, value: Promise<Map<string, SourceCredit>> } | undefined
const STORE_RETRY_MS = 30_000

/** Where Tier 2 lives: the active release's directory when the pointer names one, else `config.mapshq.store.path`. */
function storePath(): string {
  return readPointer()?.dir ?? config.mapshq.store.path
}

async function openStore(): Promise<Store | null> {
  const { workers, mmapBytes, timeoutMs } = config.mapshq.store
  const path = storePath()
  if (!existsSync(path)) {
    log.warn(`[search] no Tier 2 release at ${path}; results are street level until one is installed`)
    return null
  }
  try {
    return await AddressStore.open({ path, workers, mmapBytes, timeoutMs })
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

/** Serve a different Tier 2 store, and the release it holds, from now on (the release swap, #41). */
export function setAddressStore(next: Store | null, nextRelease?: ActiveRelease | null): void {
  // Answers from the store being replaced must not be served from the result cache (#60).
  forgetResults()
  store = Promise.resolve(next)
  storeFailedAt = 0
  release = nextRelease
}

function readActiveRelease(): ActiveRelease | null {
  const pointer = readPointer()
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
 * Engines with their own storage (Typesense) were loaded by `maps:load`.
 * The readiness probes (#68) call it too, so a fresh process starts loading
 * as soon as a load balancer asks whether it is ready.
 */
export function ensureTier1(): Promise<void> {
  tier1 ??= (async () => {
    const index = streetIndex()
    const pointer = readPointer()
    if (!pointer)
      return
    // Typesense holds its releases itself (`buddy maps:load` imported them): serve the one the pointer names.
    if (index instanceof TypesenseStreetIndex) {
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
  })().catch((error) => {
    tier1 = undefined // try again on the next request
    log.error('[search] could not make the active release searchable', error)
  })
  return tier1
}

/** Everything `suggest()` needs, from this process's engine, store and credits. */
export async function suggestDeps(): Promise<SuggestDeps> {
  const [, store, credits] = await Promise.all([ensureTier1(), addressStore(), sourceCredits()])
  const current = activeRelease()
  return {
    index: streetIndex(),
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
  forgetResults()
  store = undefined
  storeFailedAt = 0
  release = undefined
  tier1 = undefined
  if (open && 'close' in open && typeof open.close === 'function')
    await open.close()
}

/** What `reverse()` needs: the engine (loaded from the release), Tier 2 store and credits. */
export async function reverseDeps(): Promise<import('./reverse').ReverseDeps> {
  const [, store, credits] = await Promise.all([ensureTier1(), addressStore(), sourceCredits()])
  return { index: streetIndex(), store, attribution: sources => creditLine(sources, credits, activeRelease()?.dates) }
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
