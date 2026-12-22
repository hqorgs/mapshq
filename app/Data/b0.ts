/** Benchmark B0's counts per country (docs/benchmarks/b0.md), as the coverage matrix records them. */

import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { StageReport } from './Staging'
import matrix from '../../database/data/coverage-matrix.json'

const MATRIX = matrix as unknown as CoverageMatrix

/** How far a country's rows may be from B0's count of the same Overture release (#22). */
export const B0_TOLERANCE = 0.01

/** The measured counts of `country`; undefined for one B0 only estimated or left out. */
export function b0Counts(country: string): { addresses: number, streetKeys: number } | undefined {
  const b0 = MATRIX.countries.find(c => c.code === country.toUpperCase())?.b0
  return b0 && !b0.estimated ? b0 : undefined
}

/**
 * How the rows a country's staging read compare with B0's count, as a
 * fraction. B0 counted every row Overture has for the country, so this is
 * before any filter. Undefined unless both read the same Overture release.
 */
export function rowsAgainstB0(report: Pick<StageReport, 'mapping' | 'country' | 'version' | 'rowsBefore'>): number | undefined {
  const b0 = b0Counts(report.country)
  if (!b0 || report.mapping !== 'overture-addresses' || report.version !== MATRIX.overtureRelease)
    return undefined
  return report.rowsBefore / b0.addresses - 1
}
