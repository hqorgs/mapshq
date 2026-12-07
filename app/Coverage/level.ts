/**
 * What a country's data reaches (#128), decided from one build's counts in
 * one place, so the build, `maps:sample`, the admin pages and the public
 * coverage page always name a country's level the same way.
 *
 * - `rooftop`: address points, most of them placed on the building or its
 *   entrance (or with no placement stated, which Tier 2 stores as rooftop).
 * - `interpolated`: address points, most of them placed along an address
 *   range or on a parcel (`range`, `parcel`): a house number resolves near,
 *   not on, the address.
 * - `street`: streets but no address points.
 * - `postcode`: postcodes but no streets.
 * - `place`: cities, towns and villages only.
 *
 * `not_covered` is the coverage report's own word for a country with no row
 * or no licensed source (app/Coverage/report.ts); a build never stores it.
 */

import type { CoverageLevel } from '../Models/CountryCoverage'

export type { CoverageLevel }
export { COVERAGE_LEVELS } from '../Models/CountryCoverage'

/** Best first: a lower rank is a level that went down (the release gate's regression check). */
export const COVERAGE_LEVEL_RANK: Record<CoverageLevel, number> = { rooftop: 5, interpolated: 4, street: 3, postcode: 2, place: 1 }

export interface CoverageCounts {
  addressPoints: number
  /** Address points placed along a range or on a parcel; absent counts as none. */
  interpolated?: number
  streets: number
  postcodes?: number
  places?: number
}

export function coverageLevel(counts: CoverageCounts): CoverageLevel {
  if (counts.addressPoints > 0)
    return (counts.interpolated ?? 0) * 2 > counts.addressPoints ? 'interpolated' : 'rooftop'
  if (counts.streets > 0)
    return 'street'
  if ((counts.postcodes ?? 0) > 0)
    return 'postcode'
  return 'place'
}
