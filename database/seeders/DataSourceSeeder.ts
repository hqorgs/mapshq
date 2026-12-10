import type { CoverageMatrix, CoverageSource } from '../data/coverage-matrix.schema'
import { Seeder } from '@stacksjs/database'
import DataSource from '../../app/Models/DataSource'
import { validateCoverageMatrix } from '../data/coverage-matrix.schema'
import matrixJson from '../data/coverage-matrix.json'

/**
 * Source registry (#20): one `DataSource` row per source in the coverage matrix (#11,
 * docs/adr/0003-data-sources.md), upserted by slug so reruns leave the same rows.
 */

/** Licences that require no credit, so an empty `attributionText` is allowed. */
export const NO_ATTRIBUTION_LICENCES = new Set(['CC0-1.0', 'PDDL-1.0', 'LicenseRef-PublicDomain', 'LicenseRef-USGov-PD', 'LicenseRef-US-State-PD-Judicial'])

/** Sources whose licence requires a credit but which have no `attributionText`. */
export function missingAttribution(sources: CoverageSource[]): string[] {
  return sources
    .filter(source => !source.attributionText?.trim() && !NO_ATTRIBUTION_LICENCES.has(source.licenseSpdx ?? ''))
    .map(source => source.slug)
}

/** The `data_sources` row for a matrix source. The licence-review row leads the notes. */
export function dataSourceRow(source: CoverageSource): Record<string, unknown> {
  return {
    slug: source.slug,
    name: source.name,
    country: source.country,
    region: source.region ?? null,
    provider: source.provider,
    tier: source.tier,
    licenseSpdx: source.licenseSpdx ?? null,
    licenseName: source.licenseName,
    licenseUrl: source.licenseUrl ?? null,
    attributionText: source.attributionText,
    shareAlike: source.shareAlike,
    status: source.status,
    notes: source.notes ? `Licence review ${source.licenceRow}. ${source.notes}` : `Licence review ${source.licenceRow}.`,
  }
}

export function loadCoverageMatrix(): CoverageMatrix {
  const problems = validateCoverageMatrix(matrixJson)
  if (problems.length > 0)
    throw new Error(`database/data/coverage-matrix.json is invalid:\n${problems.join('\n')}`)
  return matrixJson as CoverageMatrix
}

/** Worldwide GeoNames gazetteer source (licence review S30, CC BY 4.0) for places outside the launch matrix. */
export const GLOBAL_GEONAMES_SOURCE = {
  slug: 'geonames-global',
  name: 'GeoNames (worldwide)',
  country: 'GLOBAL',
  region: null as string | null,
  provider: 'geonames',
  tier: 'place',
  licenseSpdx: 'CC-BY-4.0',
  licenseName: 'Creative Commons Attribution 4.0 International',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  attributionText: 'GeoNames (geonames.org), CC BY 4.0',
  shareAlike: false,
  status: 'conditional',
  notes: 'Licence review S30. Worldwide populated places (cities500) outside the launch matrix.',
} as const

export default class DataSourceSeeder extends Seeder {
  static override tags = ['deploy']

  async run(): Promise<void> {
    const { sources } = loadCoverageMatrix()
    const missing = missingAttribution(sources)
    if (missing.length > 0)
      throw new Error(`Sources without attributionText whose licence requires one: ${missing.join(', ')}`)

    for (const source of sources) {
      const { slug, ...values } = dataSourceRow(source)
      await DataSource.updateOrCreate({ slug: String(slug) }, values)
    }
    const { slug: globalSlug, ...globalValues } = GLOBAL_GEONAMES_SOURCE
    await DataSource.updateOrCreate({ slug: globalSlug }, { ...globalValues })
  }
}
