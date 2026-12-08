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

/**
 * Per country, the dataset rules in order; the first match wins. A pattern is
 * an exact dataset name unless it holds `*`, which is used only where every
 * member of a family shares one licence row (the French départements of the
 * BAN, the California and Florida county records, the blocked Mississippi and
 * Nevada layers). Rules
 * that resolve to a blocked row keep their rows out of staging; a dataset no
 * rule names stops staging until it is reviewed. Bavaria, which Overture does
 * not carry, has no rule. Countries without Overture addresses have none.
 */
export const OVERTURE_DATASETS: Readonly<Record<string, readonly SourceRule[]>> = {
  CA: [
    { pattern: 'ca/countrywide', slug: 'overture-ca-statcan' },
    { pattern: 'ca/qc/province', slug: 'overture-ca-qc' },
    { pattern: 'ca/yt/province', slug: 'overture-ca-yt' },
  ],
  MX: [
    { pattern: 'mx/countrywide', slug: 'overture-mx-inegi' },
  ],
  // Licence rows S01-S07: county and city sources are named before the
  // California and Florida catch-alls. Colorado, Oregon, Oakland County MI,
  // New York City, Carson City NV and every Mississippi layer (MARIS, DeSoto
  // and the county layers the licence review has not read) are blocked until
  // their terms are read, and staging drops them.
  US: [
    { pattern: 'National Address Database', slug: 'overture-us-nad' },
    { pattern: 'us/ca/los_angeles', slug: 'overture-us-public-domain' },
    { pattern: 'us/ca/fresno', slug: 'overture-us-public-domain' },
    { pattern: 'us/ca/santa_cruz', slug: 'overture-us-public-domain' },
    { pattern: 'us/ca/napa', slug: 'overture-us-public-domain' },
    { pattern: 'us/ca/san_francisco', slug: 'overture-us-public-domain' },
    { pattern: 'us/ma/statewide', slug: 'overture-us-public-domain' },
    { pattern: 'us/la/city_of_new_orleans', slug: 'overture-us-public-domain' },
    { pattern: 'us/pa/lackawanna', slug: 'overture-us-public-domain' },
    { pattern: 'us/ca/nevada', slug: 'overture-us-cc-by' },
    { pattern: 'us/ca/sacramento', slug: 'overture-us-cc-by' },
    { pattern: 'us/fl/hillsborough', slug: 'overture-us-cc-by' },
    { pattern: 'us/fl/manatee', slug: 'overture-us-cc-by' },
    { pattern: 'us/ga/dekalb', slug: 'overture-us-cc-by' },
    { pattern: 'us/ga/clarke', slug: 'overture-us-cc-by' },
    { pattern: 'us/id/ada', slug: 'overture-us-cc-by' },
    { pattern: 'us/wi/waupaca', slug: 'overture-us-cc-by' },
    { pattern: 'us/ca/*', slug: 'overture-us-ca-fl-public-record' },
    { pattern: 'us/fl/*', slug: 'overture-us-ca-fl-public-record' },
    { pattern: 'us/mn/statewide', slug: 'overture-us-mn' },
    { pattern: 'us/mi/allegan', slug: 'overture-us-mi-counties' },
    { pattern: 'us/mi/kent', slug: 'overture-us-mi-counties' },
    { pattern: 'us/mi/muskegon', slug: 'overture-us-mi-counties' },
    { pattern: 'us/co/statewide', slug: 'overture-us-unread-local' },
    { pattern: 'us/or/statewide', slug: 'overture-us-unread-local' },
    { pattern: 'us/mi/oakland', slug: 'overture-us-unread-local' },
    { pattern: 'us/ms/*', slug: 'overture-us-unread-local' },
    { pattern: 'us/ny/city_of_new_york', slug: 'overture-us-unread-local' },
    { pattern: 'us/nv/*', slug: 'overture-us-unread-local' },
  ],
  AT: [
    { pattern: 'at/countrywide', slug: 'overture-at' },
  ],
  BE: [
    { pattern: 'be/bru/bosa-region-brussels-fr', slug: 'overture-be-brussels' },
    { pattern: 'be/vlg/bosa-region-flanders-nl', slug: 'overture-be-flanders' },
    { pattern: 'be/wal/bosa-region-wallonia-fr', slug: 'overture-be-wallonia' },
  ],
  CH: [
    { pattern: 'ch/countrywide', slug: 'overture-ch' },
  ],
  CZ: [
    { pattern: 'ČÚZK', slug: 'overture-cz' },
  ],
  DE: [
    { pattern: 'de/berlin', slug: 'overture-de-be' },
    { pattern: 'de/bb/statewide', slug: 'overture-de-bb' },
    { pattern: 'de/bw/statewide', slug: 'overture-de-bw' },
    { pattern: 'de/hb/statewide', slug: 'overture-de-hb' },
    { pattern: 'de/he/statewide', slug: 'overture-de-he' },
    { pattern: 'de/hh/statewide', slug: 'overture-de-hh' },
    { pattern: 'de/mv/statewide', slug: 'overture-de-mv' },
    { pattern: 'de/ni/statewide', slug: 'overture-de-ni' },
    { pattern: 'de/nw/statewide', slug: 'overture-de-nw' },
    { pattern: 'de/rp/statewide', slug: 'overture-de-rp' },
    { pattern: 'de/sh/statewide', slug: 'overture-de-sh' },
    { pattern: 'de/sl/statewide', slug: 'overture-de-sl' },
    { pattern: 'de/sn/statewide', slug: 'overture-de-sn' },
    { pattern: 'de/st/statewide', slug: 'overture-de-st' },
    { pattern: 'de/th/statewide', slug: 'overture-de-th' },
  ],
  DK: [
    { pattern: 'dk/countrywide', slug: 'overture-dk' },
  ],
  EE: [
    { pattern: 'ee/countrywide', slug: 'overture-ee' },
  ],
  ES: [
    { pattern: 'es/countrywide', slug: 'overture-es' },
  ],
  FI: [
    { pattern: 'fi/countrywide-fi', slug: 'overture-fi' },
  ],
  FO: [
    { pattern: 'fo/countrywide', slug: 'overture-fo' },
  ],
  FR: [
    { pattern: 'fr/*/statewide', slug: 'overture-fr' },
  ],
  GL: [
    { pattern: 'gl/countrywide', slug: 'overture-gl' },
  ],
  HR: [
    { pattern: 'hr/countrywide', slug: 'overture-hr' },
  ],
  IS: [
    { pattern: 'Stadfangaskrá', slug: 'overture-is' },
  ],
  IT: [
    { pattern: 'it/countrywide', slug: 'overture-it' },
  ],
  LI: [
    { pattern: 'li/countrywide', slug: 'overture-li' },
  ],
  LT: [
    { pattern: 'lt/countrywide', slug: 'overture-lt' },
  ],
  LU: [
    { pattern: 'lu/countrywide', slug: 'overture-lu' },
  ],
  LV: [
    { pattern: 'lv/countrywide', slug: 'overture-lv' },
  ],
  NL: [
    { pattern: 'BAG Light', slug: 'overture-nl' },
  ],
  NO: [
    { pattern: 'no/countrywide', slug: 'overture-no' },
  ],
  PL: [
    { pattern: 'pl/dolnoslaskie', slug: 'overture-pl' },
    { pattern: 'pl/kujawsko-pomorskie', slug: 'overture-pl' },
    { pattern: 'pl/lodzkie', slug: 'overture-pl' },
    { pattern: 'pl/lubelskie', slug: 'overture-pl' },
    { pattern: 'pl/lubuskie', slug: 'overture-pl' },
    { pattern: 'pl/malopolskie', slug: 'overture-pl' },
    { pattern: 'pl/mazowieckie', slug: 'overture-pl' },
    { pattern: 'pl/opolskie', slug: 'overture-pl' },
    { pattern: 'pl/podkarpackie', slug: 'overture-pl' },
    { pattern: 'pl/podlaskie', slug: 'overture-pl' },
    { pattern: 'pl/pomorskie', slug: 'overture-pl' },
    { pattern: 'pl/slaskie', slug: 'overture-pl' },
    { pattern: 'pl/swietokrzyskie', slug: 'overture-pl' },
    { pattern: 'pl/warminsko-mazurskie', slug: 'overture-pl' },
    { pattern: 'pl/wielkopolskie', slug: 'overture-pl' },
    { pattern: 'pl/zachodniopomorskie', slug: 'overture-pl' },
  ],
  PT: [
    { pattern: 'pt/countrywide', slug: 'overture-pt' },
  ],
  RS: [
    { pattern: 'rs/countrywide', slug: 'overture-rs' },
  ],
  SI: [
    { pattern: 'GURS', slug: 'overture-si' },
  ],
  SK: [
    { pattern: 'sk/countrywide', slug: 'overture-sk' },
  ],
}
