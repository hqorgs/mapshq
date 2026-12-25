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
 * A country whose streets and houses are only those of businesses (#323) stays
 * at `place`: a few houses in a hundred are no coverage of its addresses. Its
 * page says what there is beside the places.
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
const usable = new Set(matrix.sources.filter(s => s.status === 'approved' || s.status === 'conditional').map(s => s.slug))
const BUSINESSES_ONLY = new Set(matrix.countries.filter((country) => {
  const sources = [...country.address.sources, ...country.street.sources].filter(slug => usable.has(slug))
  return sources.length > 0 && sources.every(slug => slug.startsWith('overture-business-'))
}).map(country => country.code))

export interface CoverageCounts {
  addressPoints: number
  /** Address points placed along a range or on a parcel; absent counts as none. */
  interpolated?: number
  streets: number
  postcodes?: number
  places?: number
}

export function coverageLevel(country: string, counts: CoverageCounts): CoverageLevel {
  if (BUSINESSES_ONLY.has(country.toUpperCase()))
    return 'place'
  if (counts.addressPoints > 0)
    return (counts.interpolated ?? 0) * 2 > counts.addressPoints ? 'interpolated' : 'rooftop'
  if (counts.streets > 0)
    return 'street'
  if ((counts.postcodes ?? 0) > 0)
    return 'postcode'
  return 'place'
}
