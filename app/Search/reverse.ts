/**
 * Address-level reverse geocoding (#140) with street and place fallback (#56).
 *
 * Resolution cascade for a coordinate `(lat, lng)`:
 * 1. Nearest address points within `radiusMeters` (default 75 m) from the
 *    Tier 2 zoom-16 quadkey `cell` table (`AddressStore.lookupReverseCells`),
 *    resolved against Tier 1 street documents by id. Typesense is not searched
 *    by geo sort for addresses. A house is answered without a flat, which no point can tell: a register
 *    that lists only a building's flats gives the first of them here (#450).
 * 2. Nearest street within `max(radiusMeters, streetFallbackMeters)` when no
 *    address point is inside the radius (or when `types` omits `address`): by
 *    its nearest address in the same cells, or its own points where it has no
 *    address (`AddressStore.lookupReverseStreets`, #275). Only an engine that
 *    keeps streets by distance (`streetsByDistance`) is asked after that.
 *    A district, region or country is never the nearest thing to a point: it is what the point lies in,
 *    which `include=boundaries` answers. Asking for only those types finds nothing.
 * 3. Nearest postcode when `types` explicitly asks for `postcode`.
 * 4. Nearest populated place within `maxMeters` (default 25 km, #56 fallback).
 *
 * Results keep the exact `{ results, attribution }` wire contract with ts-maps
 * `GeocodingResult` items, and report the achieved precision (`address`,
 * `street`, `postcode`, or `place`) for the `X-MapsHQ-Precision` header.
 */

import type { AddressStore, ReverseCellAddress } from './AddressStore'
import type { ResultCandidate } from './format'
import type { ResultType } from './params'
import type { LatLng, StreetDocument, StreetIndex } from './StreetIndex'
import type { ResultAccuracy, ResultConfidence, ResultEnvelope } from './types'
import { encodeFeatureId } from './FeatureId'
import { formatResults } from './format'
import { toDegrees } from './tier2/codec'

export type ReversePrecision = ResultType

export const REVERSE_PRECISION: ReversePrecision = 'place'

export interface ReverseConfig {
  /** Search radius for Tier 2 address points, in metres. Default 75 m. */
  radiusMeters?: number
  /** Fallback radius for street centroids when no address is within `radiusMeters`. Default 250 m. */
  streetFallbackMeters?: number
  /** Farthest a place may be from the point. Default 25 km. */
  maxMeters: number
  /** Restrict results to these types (`address`, `street`, `place`, `postcode`, and `poi` when asked for by name). */
  types?: readonly ResultType[]
  /** Only points of interest of these public categories (`categories=`, #151; implies `types=poi`). */
  categories?: readonly string[]
  /** BCP 47 language code for alternate display names. */
  language?: string
}

export const DEFAULT_REVERSE_CONFIG: ReverseConfig = {
  radiusMeters: 75,
  streetFallbackMeters: 250,
  maxMeters: 25_000,
}

export interface ReverseDeps {
  index: StreetIndex
  store?: Partial<Pick<AddressStore, 'lookupReverseCells' | 'lookupReverseStreets'>> | null
  attribution: (sources: readonly string[]) => string
}

export interface ReverseEnvelope extends ResultEnvelope {
  precision: ReversePrecision
  /** Why the address store could not be asked, when it could not: the answer may be coarser than the data allows. */
  degraded?: string
}

function allows(types: readonly ResultType[] | undefined, kind: ResultType): boolean {
  return !types || types.length === 0 || types.includes(kind)
}

export async function reverse(
  point: LatLng,
  limit: number,
  deps: ReverseDeps,
  config: ReverseConfig = DEFAULT_REVERSE_CONFIG,
): Promise<ReverseEnvelope> {
  const radiusMeters = config.radiusMeters ?? DEFAULT_REVERSE_CONFIG.radiusMeters!
  const streetFallbackMeters = config.streetFallbackMeters ?? DEFAULT_REVERSE_CONFIG.streetFallbackMeters!
  const formatOpts = config.language ? { language: config.language } : {}
  let degraded: string | undefined
  const unavailable = (lookup: { reason: string, detail?: string }): [] => {
    degraded = lookup.detail ? `${lookup.reason}: ${lookup.detail}` : lookup.reason
    return []
  }
  /** The addresses around the point; none when the store cannot say. */
  const nearbyAddresses = async (): Promise<ReverseCellAddress[]> => {
    const lookup = await deps.store?.lookupReverseCells?.(point, { radiusMeters, limit })
    if (!lookup) return []
    return lookup.status === 'ok' ? lookup.supported ? lookup.hits : [] : unavailable(lookup)
  }
  /** The streets within `meters` of the point, closest first. */
  const nearbyStreets = async (meters: number): Promise<Array<{ document: StreetDocument, distanceMeters?: number }>> => {
    const lookup = await deps.store?.lookupReverseStreets?.(point, { radiusMeters: meters, limit })
    const found = !lookup ? [] : lookup.status === 'ok' ? lookup.hits : unavailable(lookup)
    if (found.length) {
      const documents = new Map((await deps.index.get(found.map(s => s.streetId))).map(d => [d.id, d]))
      const known = found.flatMap(s => documents.has(s.streetId) ? [{ document: documents.get(s.streetId)!, distanceMeters: s.distanceMeters }] : [])
      if (known.length) return known
    }
    return deps.index.streetsByDistance ? deps.index.nearest({ point, kinds: ['street'], maxMeters: meters, limit }) : []
  }
  const answer = (envelope: ReverseEnvelope): ReverseEnvelope => degraded ? { ...envelope, degraded } : envelope

  // 0. Points of interest (#145), only when `types` names them: the nearest places within the street fallback radius.
  if (config.types?.includes('poi')) {
    const hits = await deps.index.nearest({ point, kinds: ['poi'], maxMeters: streetFallbackMeters, limit, ...(config.categories?.length ? { categories: [...config.categories] } : {}) })
    if (hits.length > 0 || config.types.length === 1) {
      const sources = new Set<string>()
      const candidates: ResultCandidate[] = hits.map((hit) => {
        const source = hit.document.source ?? 'mapshq'
        sources.add(source)
        return {
          document: hit.document,
          id: encodeFeatureId({ kind: 'poi', id: hit.document.id }),
          source,
          relevance: Math.max(0, 1 - (hit.distanceMeters ?? 0) / Math.max(streetFallbackMeters, 1)),
        }
      })
      return { ...formatResults(candidates, deps.attribution([...sources]), formatOpts), precision: 'poi' }
    }
  }

  // 1. Address-level reverse geocoding from Tier 2 quadkey cells (#140).
  if (allows(config.types, 'address')) {
    const hits = await nearbyAddresses()
    if (hits.length > 0) {
      const uniqueIds = [...new Set(hits.map(h => h.streetId))]
      const docs = await deps.index.get(uniqueIds)
      const byId = new Map(docs.map(d => [d.id, d]))
      const sources = new Set<string>()
      const candidates: ResultCandidate[] = []
      for (const hit of hits) {
        const doc = byId.get(hit.streetId)
        if (!doc) continue
        const source = hit.source || doc.source || 'mapshq'
        sources.add(source)
        const confidence: ResultConfidence = hit.placement === 'parcel' || hit.placement === 'range' ? 'interpolated' : 'rooftop'
        const accuracy: ResultAccuracy = hit.placement === 'range' ? 'range' : hit.placement
        candidates.push({
          document: doc,
          id: encodeFeatureId({
            kind: 'address',
            id: doc.id,
            number: hit.houseNumber,
          }),
          houseNumber: hit.houseNumber,
          postcode: hit.postcode,
          location: { lat: toDegrees(hit.latE6), lng: toDegrees(hit.lngE6) },
          confidence,
          accuracy,
          source,
          relevance: Math.max(0, 1 - hit.distanceMeters / Math.max(radiusMeters, 1)),
        })
      }
      if (candidates.length > 0) {
        return answer({
          ...formatResults(candidates, deps.attribution([...sources]), formatOpts),
          precision: 'address',
        })
      }
    }
  }

  // 2. Street fallback when no address is inside the radius.
  if (allows(config.types, 'street')) {
    const streetRadius = Math.max(radiusMeters, streetFallbackMeters)
    const streetHits = await nearbyStreets(streetRadius)
    if (streetHits.length > 0) {
      const sources = new Set<string>()
      const candidates: ResultCandidate[] = streetHits.map((hit) => {
        const source = hit.document.source ?? 'mapshq'
        sources.add(source)
        return {
          document: hit.document,
          id: encodeFeatureId({ kind: 'street', id: hit.document.id }),
          confidence: 'street',
          accuracy: 'centroid',
          source,
          relevance: Math.max(0, 1 - (hit.distanceMeters ?? 0) / Math.max(streetRadius, 1)),
        }
      })
      return answer({
        ...formatResults(candidates, deps.attribution([...sources]), formatOpts),
        precision: 'street',
      })
    }
  }

  // 3. Postcode fallback when explicitly requested via `types=postcode`.
  if (config.types && config.types.includes('postcode')) {
    const postcodeHits = await deps.index.nearest({ point, kinds: ['postcode'], maxMeters: config.maxMeters, limit })
    if (postcodeHits.length > 0) {
      const sources = new Set<string>()
      const candidates: ResultCandidate[] = postcodeHits.map((hit) => {
        const source = hit.document.source ?? 'mapshq'
        sources.add(source)
        return {
          document: hit.document,
          id: encodeFeatureId({ kind: 'postcode', id: hit.document.id }),
          placeType: 'postcode',
          accuracy: 'centroid',
          source,
          relevance: Math.max(0, 1 - (hit.distanceMeters ?? 0) / Math.max(config.maxMeters, 1)),
        }
      })
      return answer({
        ...formatResults(candidates, deps.attribution([...sources]), formatOpts),
        precision: 'postcode',
      })
    }
  }

  // 4. Place-level fallback (#56).
  if (allows(config.types, 'place')) {
    const hits = await deps.index.nearest({ point, kinds: ['place'], maxMeters: config.maxMeters, limit })
    const sources = new Set<string>()
    const candidates: ResultCandidate[] = hits.map((hit) => {
      const source = hit.document.source ?? 'mapshq'
      sources.add(source)
      return {
        document: hit.document,
        id: encodeFeatureId({ kind: 'place', id: hit.document.id }),
        source,
        relevance: Math.max(0, 1 - (hit.distanceMeters ?? 0) / Math.max(config.maxMeters, 1)),
      }
    })
    return answer({
      ...formatResults(candidates, deps.attribution([...sources]), formatOpts),
      precision: 'place',
    })
  }

  return answer({
    results: [],
    attribution: deps.attribution([]),
    precision: config.types?.[0] ?? 'place',
  })
}
