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
 * A build never claims more than the level the coverage matrix gives a country
 * (`expectedLevel`), which was set by hand from what its sources hold. Counts
 * alone cannot tell the houses of one city (Sofia, #385), or those of a few
 * businesses (#323), from a country's addresses. Its page says what there is
 * beside that level.
 *
 * `not_covered` is the coverage report's own word for a country with no row
 * or no licensed source (app/Coverage/report.ts); a build never stores it.
 */

import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { CoverageLevel } from '../Models/CountryCoverage'
import matrixJson from '../../database/data/coverage-matrix.json'

export type { CoverageLevel }
export { COVERAGE_LEVELS } from '../Models/CountryCoverage'

/** Best first: a lower rank is a level that went down (the release gate's regression check). */
export const COVERAGE_LEVEL_RANK: Record<CoverageLevel, number> = { rooftop: 5, interpolated: 4, street: 3, postcode: 2, place: 1 }

const matrix = matrixJson as CoverageMatrix
const MOST = new Map(matrix.countries.map(country => [country.code, country.expectedLevel as CoverageLevel]))

export interface CoverageCounts {
  addressPoints: number
  /** Address points placed along a range or on a parcel; absent counts as none. */
  interpolated?: number
  streets: number
  postcodes?: number
  places?: number
}

export function coverageLevel(country: string, counts: CoverageCounts): CoverageLevel {
  const built = builtLevel(counts)
  const most = MOST.get(country.toUpperCase())
  return most && COVERAGE_LEVEL_RANK[most] < COVERAGE_LEVEL_RANK[built] ? most : built
}

/** The level the counts alone would give. */
function builtLevel(counts: CoverageCounts): CoverageLevel {
  if (counts.addressPoints > 0)
    return (counts.interpolated ?? 0) * 2 > counts.addressPoints ? 'interpolated' : 'rooftop'
  if (counts.streets > 0)
    return 'street'
  if ((counts.postcodes ?? 0) > 0)
    return 'postcode'
  return 'place'
}
