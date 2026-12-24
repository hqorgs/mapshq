/**
 * House-number resolution (#50): from what the Tier 2 store found on one
 * street and the number the user typed, the best coordinate and how much
 * to trust it.
 *
 * Two values come out, matching ADR 0004 and the ts-maps verifier:
 * - `confidence` (`properties.confidence`): `rooftop`, `interpolated` or
 *   `street`, the coarse level customers accept or reject an address on.
 * - `accuracy` (`properties.accuracy`): the finer reason behind it.
 *
 * | Found                                         | confidence     | accuracy       |
 * |-----------------------------------------------|----------------|----------------|
 * | exact number + suffix, rooftop point          | `rooftop`      | `rooftop`      |
 * | exact number + suffix, entrance point         | `rooftop`      | `entrance`     |
 * | exact number + suffix, parcel centroid        | `interpolated` | `parcel`       |
 * | suffix the data lacks, the plain number found | `interpolated` | that point's placement |
 * | a TIGER-style range covering the number       | `interpolated` | `range`        |
 * | same-parity neighbours within the gap         | `interpolated` | `interpolated` |
 * | anything else                                 | `street`       | `centroid`     |
 *
 * A parcel centroid is never `rooftop`; interpolation never mixes parities
 * and never spans more than `maxInterpolationGapMeters`. The function is
 * pure: suggest, search and verify all call it, and so does the B5 bench.
 */

import type { HouseNumberEntry, HouseNumberMatch, Placement } from './tier2/codec'
import type { LatLng } from './StreetIndex'
import type { ResultAccuracy, ResultConfidence } from './types'
import { parseHouseNumber, toDegrees } from './tier2/codec'
import { interpolateHouseNumber } from './tier2/Interpolate'

/** `properties.confidence` (ADR 0004, ts-maps `AddressConfidence`). */
export type Confidence = ResultConfidence

/** The `config.mapshq.resolve.maxInterpolationGapMeters` default: about two city blocks. */
export const DEFAULT_MAX_INTERPOLATION_GAP_METERS = 300
/** `properties.accuracy` (ADR 0004). */
export type Accuracy = ResultAccuracy
/** What the reranker (#51) reads: did the street have the number? */
export type NumberHit = 'exact' | 'interpolated' | 'none'

export interface ResolveInput {
  /** What the store found for this number on this street (`findHouseNumber`/`scanHouseNumber`). Absent when the store was unavailable or no number was typed. */
  match?: HouseNumberMatch | null
  /** The number the user typed, as classified (`12`, `12a`, `12 bis`, `12-14`). */
  houseNumber?: string | null
  /** The street's own point (Tier 1 `location`), used when nothing better is found. */
  street?: LatLng | null
  /** Simplified street centreline polyline from Tier 2 `geometry` table (#146). */
  geometry?: readonly LatLng[] | null
  /** Street bounding box `[west, south, east, north]` (#146). */
  streetBbox?: readonly [number, number, number, number] | null
  /** Neighbours further apart than this are not interpolated between. */
  maxInterpolationGapMeters: number
}

export interface Resolution {
  confidence: Confidence
  accuracy: Accuracy
  numberHit: NumberHit
  /** Null only when falling back to a street that has no point. */
  location: LatLng | null
  /** The entry the location came from, for exact and plain-number hits. */
  entry?: HouseNumberEntry
  /** The house number the location stands for (the source's spelling on a hit, else what was typed). */
  houseNumber?: string
  /**
   * The house's own postcode. Null for an estimated house whose neighbours
   * have different ones: the street's may be wrong for it too, so none is
   * shown. Absent when the data gives houses no postcode, and the street's stands.
   */
  postcode?: string | null
  /** Source slugs behind the location (one for a hit, two for an interpolation). */
  sources: string[]
}

/** Placement preference among exact entries: best first. */
const PLACEMENT_RANK: Record<Placement, number> = { rooftop: 0, entrance: 1, parcel: 2, range: 3 }

const point = (e: HouseNumberEntry): LatLng => ({ lat: toDegrees(e.latE6), lng: toDegrees(e.lngE6) })
const sourcesOf = (...entries: HouseNumberEntry[]): string[] => [...new Set(entries.map(e => e.source).filter((s): s is string => !!s))]

/** The best point entry of a list: rooftop over entrance over parcel, a real address over a units-only carrier. */
function best(entries: readonly HouseNumberEntry[]): HouseNumberEntry | undefined {
  let pick: HouseNumberEntry | undefined
  for (const e of entries) {
    if (e.placement === 'range')
      continue
    if (!pick
      || (e.isAddress && !pick.isAddress)
      || (e.isAddress === pick.isAddress && PLACEMENT_RANK[e.placement] < PLACEMENT_RANK[pick.placement]))
      pick = e
  }
  return pick
}

/** The postcode of a house placed between `entries`: theirs when they agree, null when they do not, nothing when they have none. */
function sharedPostcode(entries: ReadonlyArray<HouseNumberEntry | undefined>): Pick<Resolution, 'postcode'> {
  const codes = new Set(entries.map(e => e?.postcode).filter(code => !!code))
  return codes.size ? { postcode: codes.size === 1 ? [...codes][0]! : null } : {}
}

function streetFallback(input: ResolveInput): Resolution {
  return { confidence: 'street', accuracy: 'centroid', numberHit: 'none', location: input.street ?? null, sources: [], ...(input.houseNumber ? { houseNumber: input.houseNumber } : {}) }
}

export function resolveHouseNumber(input: ResolveInput): Resolution {
  const { match, houseNumber } = input
  if (!match || !houseNumber)
    return streetFallback(input)
  const { number, suffix } = match.target ?? parseHouseNumber(houseNumber)

  // 1. Exact number and suffix.
  const exact = best(match.exact)
  if (exact) {
    const parcel = exact.placement === 'parcel'
    return {
      confidence: parcel ? 'interpolated' : 'rooftop',
      accuracy: exact.placement as Accuracy,
      numberHit: 'exact',
      location: point(exact),
      entry: exact,
      houseNumber: exact.houseNumber,
      ...(exact.postcode ? { postcode: exact.postcode } : {}),
      sources: sourcesOf(exact),
    }
  }
  if (number === 0)
    return streetFallback(input)

  // 2. A suffix (`12b`, `12-14`, `12/3`) the street does not have: the plain
  //    number stands in. Same building or plot as far as the data knows, so
  //    never better than `interpolated`.
  //    So does the house at the street number when its registry number is another (#241).
  if (suffix || match.target) {
    const plain = best(match.sameNumber.filter(e => e.suffix === suffix)) ?? best(match.sameNumber.filter(e => e.suffix === ''))
    if (plain) {
      return {
        confidence: 'interpolated',
        accuracy: plain.placement as Accuracy,
        numberHit: 'interpolated',
        location: point(plain),
        entry: plain,
        houseNumber,
        ...(plain.postcode ? { postcode: plain.postcode } : {}),
        sources: sourcesOf(plain),
      }
    }
  }

  // 3. Same-parity neighbours first, then covering range, following street centreline geometry when available (#146).
  // Preserve legacy preference: when a range covers the number and there are no same-parity neighbours, range wins.
  const interpolated = interpolateHouseNumber({
    number,
    below: match.below,
    above: match.above,
    range: match.range,
    geometry: input.geometry,
    streetBbox: input.streetBbox,
    maxGapMeters: input.maxInterpolationGapMeters,
  })
  if (interpolated) {
    return {
      confidence: interpolated.confidence,
      accuracy: interpolated.accuracy,
      numberHit: 'interpolated',
      location: interpolated.location,
      houseNumber,
      ...sharedPostcode(interpolated.accuracy === 'range' ? [match.range] : [match.below, match.above]),
      sources: interpolated.sources,
    }
  }

  return streetFallback(input)
}
