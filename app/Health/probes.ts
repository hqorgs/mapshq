/**
 * Readiness probes for the search stack (#68).
 *
 * The framework serves two endpoints: `/api/health/live` says the process
 * answers and touches nothing, and `/api/health/ready` (with `/api/health`
 * as its alias) runs the database and cache probes plus the ones registered
 * in config/health.ts, answering 503 when a required one fails. Gate traffic,
 * the SLO evaluation (#111) and StatusHQ on readiness; restart
 * policies on liveness, so a box whose Typesense is still loading is not
 * killed for it.
 *
 * Each probe rejects with a `SearchNotReady` (`HealthProbeFailure`), whose
 * safe `reason` slug is surfaced directly in the `/api/health/ready` report
 * alongside `message: 'failed'` (`warming` when Typesense is still loading its
 * index, `release-mismatch` during a half-done swap, etc.), while detailed
 * diagnostics stay in server logs.
 */

import type { AddressStore } from '../Search/AddressStore'
import type { ReleasePointer } from '../Search/release'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { HealthProbeFailure } from '@stacksjs/router'
import { expectedDocuments, MANIFEST_FILE, readManifest } from '../Data/Manifest'
import { streetIndex } from '../Search/engine'
import { readPointer } from '../Search/release'
import { addressStore, ensureTier1, followPointer, recallAnswers } from '../Search/runtime'
import { warmSearch } from '../Search/warm'

export type NotReadyReason =
  /** The engine is reachable but still loading its index (Typesense 503 after restart). */
  | 'warming'
  /** The engine did not answer or reported an unhealthy error. */
  | 'engine-unavailable'
  /** The engine answers but serves no release. */
  | 'no-active-release'
  /** No Tier 2 release is open: results would be street level only. */
  | 'store-missing'
  /** The Tier 2 workers did not answer a lookup. */
  | 'store-unavailable'
  /** No release pointer: nothing says which release to serve. */
  | 'no-release-pointer'
  /** Tier 1 or Tier 2 serves a release other than the one the pointer names (a swap half done). */
  | 'release-mismatch'
  /** The engine serves the release, but holds fewer or more documents than its manifest lists (an import cut short). */
  | 'release-incomplete'

export class SearchNotReady extends HealthProbeFailure {
  declare readonly reason: NotReadyReason

  constructor(reason: NotReadyReason, detail?: string) {
    super(reason, detail ? `${reason}: ${detail}` : reason)
  }
}

/** The search engine answers and serves a release. */
export async function searchEngineProbe(): Promise<void> {
  await followPointer()
  await ensureTier1()
  const health = await streetIndex().health()
  if (!health.ok)
    throw new SearchNotReady(health.loading ? 'warming' : 'engine-unavailable', health.detail)
  if (!health.ready)
    throw new SearchNotReady('no-active-release', health.detail)
  await recallAnswers()
  warmSearch()
}

/** How often a lookup that ran out of time is asked again before the store counts as down. */
const STORE_ATTEMPTS = 3

/**
 * The Tier 2 store is open and its workers answer: one lookup of an id no
 * release has, which goes through a worker and its SQLite handle.
 *
 * A search gives its lookups `store.timeoutMs` (50 ms) and carries on without
 * them when that passes. Here the question is whether the workers answer at
 * all, so one slow read from disk is asked again: failing on it would take the
 * whole box out of service. A stuck worker still fails, after three of them.
 */
export async function addressStoreProbe(open: () => Promise<Pick<AddressStore, 'lookupStreets'> | null> = addressStore): Promise<string> {
  const store = await open()
  if (!store)
    throw new SearchNotReady('store-missing')
  for (let attempt = 1; ; attempt++) {
    const answer = await store.lookupStreets([{ id: '0' }])
    if (answer.status === 'ok')
      return answer.release
    if (answer.reason !== 'timeout' || attempt === STORE_ATTEMPTS)
      throw new SearchNotReady('store-unavailable', answer.detail ? `${answer.reason}, ${answer.detail}` : answer.reason)
  }
}

/**
 * The pointer names a release, and Tier 1 and Tier 2 both serve it: a search
 * and its house numbers come from the same build. Tier 1 holds every document
 * the release's manifest lists: on production an import cut short left the
 * engine serving 138,000 of 15.5 million documents while readiness said ok.
 */
export async function releaseProbe(pointer: ReleasePointer | null = readPointer()): Promise<void> {
  if (!pointer)
    throw new SearchNotReady('no-release-pointer')
  // A pointer that just moved is followed first: a swap in progress is not a mismatch.
  await followPointer()
  await ensureTier1()
  const [stats, tier2] = await Promise.all([streetIndex().stats(), addressStoreProbe()])
  if (stats.activeRelease !== pointer.release)
    throw new SearchNotReady('release-mismatch', `Tier 1 serves ${stats.activeRelease ?? 'nothing'}, the pointer names ${pointer.release}`)
  if (tier2 !== pointer.release)
    throw new SearchNotReady('release-mismatch', `Tier 2 serves ${tier2 || 'nothing'}, the pointer names ${pointer.release}`)
  const expected = expectedOf(pointer)
  if (expected !== null && stats.documents !== expected)
    throw new SearchNotReady('release-incomplete', `Tier 1 holds ${stats.documents} of the ${expected} documents ${pointer.release}'s manifest lists`)
}

const expectedByRelease = new Map<string, number>()

/**
 * The documents the live release's manifest lists, read once per release. A
 * release directory without a manifest (a development sample) is not
 * counted.
 */
function expectedOf(pointer: ReleasePointer): number | null {
  const key = `${pointer.release}\0${pointer.dir}`
  const known = expectedByRelease.get(key)
  if (known !== undefined)
    return known
  if (!existsSync(join(pointer.dir, MANIFEST_FILE)))
    return null
  const expected = expectedDocuments(readManifest(pointer.dir))
  expectedByRelease.set(key, expected)
  return expected
}
