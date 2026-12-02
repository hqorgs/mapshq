/**
 * The Overture addresses theme (#22): release path, supported schema
 * versions and the per-record dataset to `DataSource` slug rules.
 *
 * Every Overture address row names the dataset it came from
 * (`sources[].dataset` of the whole-feature entry, e.g. `fr/75/statewide`).
 * The rules below map those datasets to the slugs of the coverage matrix
 * (database/data/coverage-matrix.json), which carry the licence decision of
 * docs/legal/data-licences.md. A dataset no rule matches stops staging, so a
 * new Overture source cannot be served before it has been reviewed.
 * Datasets were listed from release 2026-11-18.0.
 */

import type { SourceRule } from './index'

/** Overture schema major versions the overture-addresses mapping reads. */
export const OVERTURE_SUPPORTED_SCHEMA_MAJORS: readonly number[] = [2]

/** The address files of one Overture release. */
export function overtureAddressesPath(release: string): string {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release))
    throw new Error(`Not an Overture release id: ${release} (expected e.g. 2026-11-18.0)`)
  return `s3://overturemaps-us-west-2/release/${release}/theme=addresses/type=address/*`
}

/** Per country, the dataset rules in order; the first match wins. */
export const OVERTURE_DATASETS: Readonly<Record<string, readonly SourceRule[]>> = {
  FR: [{ pattern: 'fr/*', slug: 'overture-fr' }],
}
