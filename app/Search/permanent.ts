/**
 * Permanent geocoding tier (#144): storable results with per-source licence
 * filtering and explicit response markers.
 *
 * Every data source is treated as NOT permanently storable unless its
 * `data_sources.allows_permanent_storage` flag is set (and status is usable)
 * after the licence review (#10). Permanent responses never return a result
 * from a non-storable source, stamp `properties.permanent = true` on every
 * returned result, include `storage: 'permanent'`, set
 * `X-MapsHQ-Storage: permanent`, and emit attribution covering the retained
 * sources that must be kept alongside the stored record.
 */

import type { MapsHqResult } from './types'
import type { VerifiedAddress } from './verify'
import { db } from '@stacksjs/database'
import { invalidParameter } from '../Support/ApiError'

export type StorageMode = 'temporary' | 'permanent'

const CACHE_TTL_MS = 60_000

let cached: { at: number, slugs: Promise<Set<string>> } | undefined

/** Parse `permanent` from a query param or JSON body value. Absent/empty defaults to `false`. */
export function parsePermanentFlag(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === '')
    return false
  if (raw === true || raw === 'true' || raw === '1')
    return true
  if (raw === false || raw === 'false' || raw === '0')
    return false
  throw invalidParameter('permanent', 'permanent must be true or false')
}

/** Forget the cached set of storable sources (tests, and after admin edits). */
export function clearStorableSourcesCache(): void {
  cached = undefined
}

async function loadStorableSources(): Promise<Set<string>> {
  const rows = await db.selectFrom('data_sources')
    .select(['slug', 'allows_permanent_storage', 'status'])
    .where('status', 'in', ['approved', 'conditional'])
    .execute() as Array<{ slug: string, allows_permanent_storage: boolean | number | null }>
  const slugs = new Set<string>()
  for (const row of rows) {
    if (row.allows_permanent_storage === true || Number(row.allows_permanent_storage) === 1)
      slugs.add(String(row.slug))
  }
  return slugs
}

/** Source slugs whose licence permits permanent storage by customers (#144). */
export function storableSources(now = Date.now()): Promise<ReadonlySet<string>> {
  if (!cached || now - cached.at >= CACHE_TTL_MS) {
    const slugs = loadStorableSources()
    const entry = { at: now, slugs }
    cached = entry
    slugs.catch(() => {
      if (cached === entry) cached = undefined
    })
  }
  return cached.slugs
}

/**
 * Filter a list of geocoding results for a permanent response:
 * - Drop any result whose `properties.source` is not in `storable`.
 * - Stamp `properties.permanent = true` on every retained result.
 * - Recompute `attribution` for only the retained sources.
 */
export function filterPermanentResults(
  results: readonly MapsHqResult[],
  storable: ReadonlySet<string>,
  attribution: (sources: readonly string[]) => string,
): { results: MapsHqResult[], attribution: string } {
  const kept: MapsHqResult[] = []
  const sources = new Set<string>()
  for (const r of results) {
    const props = r.properties ?? {}
    const src = typeof props.source === 'string' ? props.source : ''
    if (!src || !storable.has(src))
      continue
    sources.add(src)
    kept.push({
      ...r,
      properties: {
        ...props,
        permanent: true,
      },
    })
  }
  return {
    results: kept,
    attribution: kept.length ? attribution([...sources]) : '',
  }
}

/**
 * Filter a verification answer for a permanent response: if the matched
 * source does not allow permanent storage, return `null` rather than leaking
 * a non-storable record.
 */
export function filterPermanentVerification(
  result: VerifiedAddress | null,
  storable: ReadonlySet<string>,
  attribution: (sources: readonly string[]) => string,
): { result: (VerifiedAddress & { permanent: true }) | null, attribution: string } {
  if (!result)
    return { result: null, attribution: '' }
  const src = result.source ?? ''
  if (!src || !storable.has(src))
    return { result: null, attribution: '' }
  return {
    result: { ...result, permanent: true },
    attribution: attribution([src]),
  }
}
