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

import type { SourceCredit } from './attribution'
import type { SuggestConfig, SuggestDeps } from './suggest'
import { existsSync } from 'node:fs'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { AddressStore, readRelease } from './AddressStore'
import { creditLine, loadSourceCredits } from './attribution'
import { streetIndex } from './engine'

type Store = NonNullable<SuggestDeps['store']>

/** How long credit lines are kept before `DataSource` is read again. */
export const CREDITS_TTL_MS = 60_000

/** The release being served: its id and the `DataSource` slugs it was built from. */
export interface ActiveRelease {
  id: string
  sources: ReadonlySet<string>
}

let store: Promise<Store | null> | undefined
let release: ActiveRelease | null | undefined
let credits: { at: number, value: Promise<Map<string, SourceCredit>> } | undefined

async function openStore(): Promise<Store | null> {
  const { path, workers, mmapBytes, timeoutMs } = config.mapshq.store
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

/** The Tier 2 store, or null when there is none to read. */
export function addressStore(): Promise<Store | null> {
  store ??= openStore()
  return store
}

/** Serve a different Tier 2 store, and the release it holds, from now on (the release swap, #41). */
export function setAddressStore(next: Store | null, nextRelease?: ActiveRelease | null): void {
  store = Promise.resolve(next)
  release = nextRelease
}

function readActiveRelease(): ActiveRelease | null {
  const { path } = config.mapshq.store
  if (!existsSync(path))
    return null
  try {
    const { label, shards } = readRelease(path)
    return { id: label, sources: new Set(shards.flatMap(s => s.manifest?.sources ?? [])) }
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

/** Everything `suggest()` needs, from this process's engine, store and credits. */
export async function suggestDeps(): Promise<SuggestDeps> {
  const [store, credits] = await Promise.all([addressStore(), sourceCredits()])
  return {
    index: streetIndex(),
    store,
    attribution: sources => creditLine(sources, credits),
  }
}

/** `config.mapshq.suggest` and `.resolve` / `.rank` as the pipeline's config. */
export function suggestConfig(): SuggestConfig {
  const { suggest, resolve, rank } = config.mapshq
  return {
    minLength: suggest.minLength,
    deadlineMs: suggest.deadlineMs,
    candidatesPerHypothesis: suggest.candidatesPerHypothesis,
    probeStreets: suggest.probeStreets,
    maxInterpolationGapMeters: resolve.maxInterpolationGapMeters,
    rank,
  }
}
