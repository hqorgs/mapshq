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
 * | suffix that is a unit of the plain number      | as an exact hit | that point's placement |
 * | suffix the data lacks, the plain number found | `interpolated` | that point's placement |
 * | the number only with another suffix, or in a run (`98-100`) | `interpolated` | that point's placement |
 * | a TIGER-style range covering the number       | `interpolated` | `range`        |
 * | same-parity neighbours within the gap         | `interpolated` | `interpolated` |
 * | the nearest house on its side, few numbers away | `street`     | `nearest`      |
 * | anything else                                 | `street`       | `centroid`     |
 *
 * A parcel centroid is never `rooftop`; interpolation never mixes parities
 * and never spans more than `maxInterpolationGapMeters`. The function is
 * pure: suggest, search and verify all call it, and so does the B5 bench.
 */

import type { HouseNumberEntry, HouseNumberMatch, Placement, UnitEntry } from './tier2/codec'
import type { LatLng } from './StreetIndex'
import type { ResultAccuracy, ResultConfidence } from './types'
import { haversineMeters } from './StreetIndex'
import { canonicalSuffix, parseHouseNumber, toDegrees } from './tier2/codec'
import { interpolateHouseNumber } from './tier2/Interpolate'
import { canonicalUnitValue } from './tier2/UnitCodec'

/** `properties.confidence` (ADR 0004, ts-maps `AddressConfidence`). */
export type Confidence = ResultConfidence

/** The `config.mapshq.resolve.maxInterpolationGapMeters` default: about two city blocks. */
export const DEFAULT_MAX_INTERPOLATION_GAP_METERS = 300
/**
 * A number the street does not have is shown at the nearest one of its side up to this many numbers away, and in
 * the middle of the street beyond (#417, measured in docs/benchmarks/interpolation.md).
 */
export const MAX_NUMBERS_TO_NEAREST = 12
/** `properties.accuracy` (ADR 0004). */
export type Accuracy = ResultAccuracy
/** What the reranker (#51) reads: did the street have the number? */
export type NumberHit = 'exact' | 'interpolated' | 'none'

export interface ResolveInput {
  /** What the store found for this number on this street (`findHouseNumber`/`scanHouseNumber`). Absent when the store was unavailable or no number was typed. */
  match?: HouseNumberMatch | null
  /** The number the user typed, as classified (`12`, `12a`, `12 bis`, `12-14`). */
  houseNumber?: string | null
  /** The query names a unit of its own (`12a apt 3`), so the suffix is not read as one. */
  hasUnit?: boolean
  /** The number after a hyphen is always a flat's (`UnitStyle` `flat`): `10-12` is no run of houses. */
  hyphenedFlats?: boolean
  /** The street's own point (Tier 1 `location`), used when nothing better is found. */
  street?: LatLng | null
  /** Simplified street centreline polyline from Tier 2 `geometry` table (#146). */
  geometry?: readonly LatLng[] | null
  /** Street bounding box `[west, south, east, north]` (#146). */
  streetBbox?: readonly [number, number, number, number] | null
  /** Base maximum gap for close neighbours and address ranges, in metres (default 300 m). */
  maxInterpolationGapMeters: number
  /** Wider maximum gap for same-parity neighbours where a country's profile allows it (#416); tried only after a covering range. */
  maxNeighbourGapMeters?: number
}

export interface Resolution {
  confidence: Confidence
  accuracy: Accuracy
  numberHit: NumberHit
  /** Null only when falling back to a street that has no point. */
  location: LatLng | null
  /** The entry the location came from, for exact and plain-number hits. */
  entry?: HouseNumberEntry
  /** The unit the typed suffix names (`2a` where the data has 2 with a unit A). Its number is then `houseNumber`. */
  unit?: UnitEntry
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

/** A first point this near to the middle of the others is as good as any of them. */
const NEAR_MIDDLE_M = 50

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!

/**
 * The entry to show of several that are equally well placed: the first, but
 * where a number has three points or more and the first lies apart from them,
 * the one nearest to their middle. `2801 S University Ave` in Little Rock is a
 * campus of many points, and the first is 300 m from most of the others.
 */
function amongEquals(entries: readonly HouseNumberEntry[]): HouseNumberEntry | undefined {
  const first = entries[0]
  if (!first || entries.length < 3)
    return first
  const centre = { lat: toDegrees(middle(entries.map(e => e.latE6))), lng: toDegrees(middle(entries.map(e => e.lngE6))) }
  const away = entries.map(e => haversineMeters(point(e), centre))
  return away[0]! <= NEAR_MIDDLE_M ? first : entries[away.indexOf(Math.min(...away))]
}

/** The best point entry of a list: a real address over a units-only carrier, rooftop over entrance over parcel. */
function best(entries: readonly HouseNumberEntry[]): HouseNumberEntry | undefined {
  const rankOf = (e: HouseNumberEntry): number => (e.isAddress ? 0 : 10) + PLACEMENT_RANK[e.placement]
  let least = Number.POSITIVE_INFINITY
  let equals: HouseNumberEntry[] = []
  for (const e of entries) {
    if (e.placement === 'range')
      continue
    const rank = rankOf(e)
    if (rank < least) {
      least = rank
      equals = [e]
    }
    else if (rank === least) {
      equals.push(e)
    }
  }
  return amongEquals(equals)
}

/** The postcode of a house placed between `entries`: theirs when they agree, null when they do not, nothing when they have none. */
function sharedPostcode(entries: ReadonlyArray<HouseNumberEntry | undefined>): Pick<Resolution, 'postcode'> {
  const codes = new Set(entries.map(e => e?.postcode).filter(code => !!code))
  return codes.size ? { postcode: codes.size === 1 ? [...codes][0]! : null } : {}
}

/** The street, at its house nearest to the number: beyond the last house, or between two too far apart to estimate. The number itself stays unknown. */
function atNearestHouse(input: ResolveInput, number: number): Resolution | null {
  const away = (e: HouseNumberEntry): number => Math.abs(e.number - number)
  const nearest = [input.match?.below, input.match?.above]
    .filter(e => e !== undefined && e.number > 0 && e.placement !== 'range' && e.number % 2 === number % 2 && away(e) <= MAX_NUMBERS_TO_NEAREST)
    .sort((a, b) => away(a!) - away(b!))[0]
  return nearest ? { ...streetFallback(input), accuracy: 'nearest', location: point(nearest), sources: sourcesOf(nearest) } : null
}

function streetFallback(input: ResolveInput): Resolution {
  return { confidence: 'street', accuracy: 'centroid', numberHit: 'none', location: input.street ?? null, sources: [], ...(input.houseNumber ? { houseNumber: input.houseNumber } : {}) }
}

/**
 * The unit a typed suffix names. The registers of the Netherlands, Belgium,
 * Spain and Italy keep the `A` of `2A` and the `1` of `5-1` as a unit of 2 and
 * 5, and people write them as part of the number (#277). A larger number of
 * the same parity ends a run of houses instead (`12-14`), and is no unit,
 * but where flats are always written that way (`hyphenedFlats`).
 */
function unitOfSuffix(match: HouseNumberMatch, suffix: string, hyphenedFlats = false): { entry: HouseNumberEntry, unit: UnitEntry } | undefined {
  const typed = suffix.replace(/^[\s/-]+/, '')
  const wanted = canonicalUnitValue(typed)
  if (!wanted)
    return undefined
  for (const entry of match.sameNumber) {
    if (!hyphenedFlats && /^\d+$/.test(typed) && Number(typed) > entry.number && (Number(typed) - entry.number) % 2 === 0)
      continue
    const unit = entry.suffix === '' ? entry.units?.find(u => canonicalUnitValue(u.unit) === wanted) : undefined
    if (unit)
      return { entry, unit }
  }
  return undefined
}

/** Most numbers a run of houses spans (`26 - 28`). */
const MAX_RUN = 50
/** The same for a number inside the run: a longer one says too little about where it is. */
const MAX_RUN_INSIDE = 20

/**
 * The house of the number typed that the street has only written another way
 * (#340): 6 where it has 6D, 26 where it has `26 - 28`, `38-40` for `38/40`. A
 * lower number after a hyphen is a house of its own: 37-12 is one of the many
 * on a block of Queens.
 */
function writtenOtherwise(match: HouseNumberMatch, number: number, suffix: string): HouseNumberEntry | undefined {
  const second = (text: string): string | undefined => /^[-/](\d+)$/.exec(canonicalSuffix(text))?.[1]
  const typed = second(suffix)
  const isThere = (e: HouseNumberEntry): boolean => {
    const end = second(e.suffix)
    return end === undefined ? /^\p{L}/u.test(canonicalSuffix(e.suffix)) : canonicalSuffix(e.suffix).startsWith('/') || (Number(end) > number && Number(end) - number <= MAX_RUN)
  }
  const houses = match.sameNumber.filter(e => e.suffix !== '' && isThere(e)).sort((a, b) => a.suffix.localeCompare(b.suffix, 'en', { numeric: true }))
  return best(typed === undefined ? [] : houses.filter(e => second(e.suffix) === typed)) ?? best(houses)
}

/** The building whose run of numbers has the one typed: 100 is in `98-100` (#321). */
function runWith(entry: HouseNumberEntry | undefined, number: number): HouseNumberEntry | undefined {
  const end = Number(/^-(\d+)$/.exec(canonicalSuffix(entry?.suffix ?? ''))?.[1])
  return entry && number <= end && end - entry.number <= MAX_RUN_INSIDE ? entry : undefined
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

  // 2. A suffix that is a unit of the plain number: that very address.
  const named = suffix && !match.target && !input.hasUnit ? unitOfSuffix(match, suffix, input.hyphenedFlats) : undefined
  if (named) {
    const { entry, unit } = named
    return {
      confidence: entry.placement === 'parcel' ? 'interpolated' : 'rooftop',
      accuracy: entry.placement as Accuracy,
      numberHit: 'exact',
      location: { lat: toDegrees(unit.latE6), lng: toDegrees(unit.lngE6) },
      entry,
      unit,
      houseNumber: entry.houseNumber,
      ...(entry.postcode ? { postcode: entry.postcode } : {}),
      sources: sourcesOf(entry),
    }
  }

  // 3. A suffix (`12b`, `12-14`, `12/3`) the street does not have: the plain
  //    number stands in. Same building or plot as far as the data knows, so
  //    never better than `interpolated`.
  //    So does the house at the street number when its registry number is another (#241).
  //    Not where a block has numbers in two parts (#493): 12-34 says nothing about 12-98.
  const onItsBlock = match.rangeNumber !== undefined
  if (!onItsBlock && (suffix || match.target)) {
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

  // 4. The number with another suffix, or in a run.
  const other = match.target || onItsBlock ? undefined : writtenOtherwise(match, number, suffix) ?? (suffix || input.hyphenedFlats ? undefined : runWith(match.below, number))
  if (other) {
    return {
      confidence: 'interpolated',
      accuracy: other.placement as Accuracy,
      numberHit: 'interpolated',
      location: point(other),
      houseNumber,
      ...(other.postcode ? { postcode: other.postcode } : {}),
      sources: sourcesOf(other),
    }
  }

  // 5. Same-parity neighbours within `maxInterpolationGapMeters`, then covering
  //    range within `maxInterpolationGapMeters`, then same-parity neighbours up
  //    to `maxNeighbourGapMeters` (#416), following street centreline geometry when available (#146).
  const interpolated = interpolateHouseNumber({
    number,
    below: match.below,
    above: match.above,
    range: match.range,
    ...(match.rangeNumber !== undefined ? { rangeNumber: match.rangeNumber } : {}),
    geometry: input.geometry,
    streetBbox: input.streetBbox,
    maxGapMeters: input.maxInterpolationGapMeters,
    ...(input.maxNeighbourGapMeters !== undefined ? { maxNeighbourGapMeters: input.maxNeighbourGapMeters } : {}),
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

  // 6. The street, near where the number would be.
  return atNearestHouse(input, number) ?? streetFallback(input)
}
