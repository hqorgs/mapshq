/**
 * Place-level reverse geocoding (#56): the places nearest a point.
 *
 * Results are places (cities, towns, villages) within `maxMeters`, closest
 * first, formatted like every other result with `placeType` set and no
 * `confidence`. A point farther than that from any place (the open sea)
 * answers no results. Address-level reverse geocoding is #140; until then
 * the precision is `place`, which the action states in a header.
 */

import type { LatLng, StreetIndex } from './StreetIndex'
import type { ResultEnvelope } from './types'
import { encodeFeatureId } from './FeatureId'
import { formatResults } from './format'

export const REVERSE_PRECISION = 'place'

export interface ReverseConfig {
  /** Farthest a place may be from the point. Default 25 km. */
  maxMeters: number
  /** BCP 47 language code for alternate display names. */
  language?: string
}

export const DEFAULT_REVERSE_CONFIG: ReverseConfig = { maxMeters: 25_000 }

export interface ReverseDeps {
  index: StreetIndex
  attribution: (sources: readonly string[]) => string
}

export async function reverse(point: LatLng, limit: number, deps: ReverseDeps, config: ReverseConfig = DEFAULT_REVERSE_CONFIG): Promise<ResultEnvelope> {
  const hits = await deps.index.nearest({ point, kinds: ['place'], maxMeters: config.maxMeters, limit })
  const sources = new Set<string>()
  const candidates = hits.map((hit) => {
    const source = hit.document.source ?? 'mapshq'
    sources.add(source)
    return {
      document: hit.document,
      id: encodeFeatureId({ kind: 'place', id: hit.document.id }),
      source,
      // Closer is more relevant: 1 at the point, falling to 0 at the edge of the radius.
      relevance: Math.max(0, 1 - (hit.distanceMeters ?? 0) / config.maxMeters),
    }
  })
  return formatResults(candidates, deps.attribution([...sources]), { ...(config.language ? { language: config.language } : {}) })
}
