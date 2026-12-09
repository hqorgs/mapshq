/**
 * Isolated OpenStreetMap gap layer for European countries missing open national
 * registers in Overture (#26, #27, licence row S31).
 *
 * All slugs here carry `status: 'counsel'` in `database/data/coverage-matrix.json`
 * until legal counsel approves the ODbL isolation boundary (docs/legal/data-licences.md).
 * While blocked, `stageCountry` drops every row automatically.
 */

import type { SourceRule } from './index'

export const OSM_GAP_VERSION_KEY = 'mapshq.osm_gap.version'

export const OSM_GAP_SLUGS = [
  'osm-gb',
  'osm-ie',
  'osm-se',
  'osm-hu',
  'osm-ro',
  'osm-gr',
] as const

export const OSM_GAP_COUNTRIES: Readonly<Record<string, string>> = {
  GB: 'osm-gb',
  IE: 'osm-ie',
  SE: 'osm-se',
  HU: 'osm-hu',
  RO: 'osm-ro',
  GR: 'osm-gr',
}

export const OSM_GAP_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  osm_id: 'VARCHAR',
  country: 'VARCHAR',
  region: 'VARCHAR',
  district: 'VARCHAR',
  city: 'VARCHAR',
  postcode: 'VARCHAR',
  street: 'VARCHAR',
  street_alt: 'VARCHAR',
  housenumber: 'VARCHAR',
  unit: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
}

export function osmGapRulesForCountry(country: string): SourceRule[] {
  const slug = OSM_GAP_COUNTRIES[country.toUpperCase()]
  return slug ? [{ pattern: slug, slug }] : []
}

export interface EuropeGapCountryStatus {
  country: string
  name: string
  nationalRegister: string
  registerStatus: 'commercial-or-restricted' | 'view-only-or-fragmented' | 'hvd-pending'
  fallbackLayer: string
  currentLevel: 'place' | 'street'
}

/** Research summary of European launch countries absent from Overture 2026-11-18.0 (#27). */
export const EUROPE_GAP_COUNTRIES: readonly EuropeGapCountryStatus[] = [
  {
    country: 'IE',
    name: 'Ireland',
    nationalRegister: 'GeoDirectory (An Post / Tailte Éireann) & Eircode',
    registerStatus: 'commercial-or-restricted',
    fallbackLayer: 'osm-ie (S31, counsel pending)',
    currentLevel: 'place',
  },
  {
    country: 'SE',
    name: 'Sweden',
    nationalRegister: 'Lantmäteriet Belägenhetsadresser (HVD rollout)',
    registerStatus: 'hvd-pending',
    fallbackLayer: 'osm-se (S31, counsel pending)',
    currentLevel: 'place',
  },
  {
    country: 'HU',
    name: 'Hungary',
    nationalRegister: 'KCR / Lechner Tudásközpont address register',
    registerStatus: 'commercial-or-restricted',
    fallbackLayer: 'osm-hu (S31, counsel pending)',
    currentLevel: 'place',
  },
  {
    country: 'RO',
    name: 'Romania',
    nationalRegister: 'RENNS (ANCPI National Electronic Register of Street Nomenclature)',
    registerStatus: 'view-only-or-fragmented',
    fallbackLayer: 'osm-ro (S31, counsel pending)',
    currentLevel: 'place',
  },
  {
    country: 'GR',
    name: 'Greece',
    nationalRegister: 'Hellenic Cadastre / ELSTAT municipal street lists',
    registerStatus: 'view-only-or-fragmented',
    fallbackLayer: 'osm-gr (S31, counsel pending)',
    currentLevel: 'place',
  },
  {
    country: 'BG',
    name: 'Bulgaria',
    nationalRegister: 'GRAO / Cadastre-Administrative Information System (KAIS)',
    registerStatus: 'commercial-or-restricted',
    fallbackLayer: 'GeoNames places (S30)',
    currentLevel: 'place',
  },
  {
    country: 'CY',
    name: 'Cyprus',
    nationalRegister: 'Department of Lands and Surveys (DLS) INSPIRE addresses',
    registerStatus: 'hvd-pending',
    fallbackLayer: 'GeoNames places (S30)',
    currentLevel: 'place',
  },
  {
    country: 'MT',
    name: 'Malta',
    nationalRegister: 'Planning Authority Malta street/door register',
    registerStatus: 'view-only-or-fragmented',
    fallbackLayer: 'GeoNames places (S30)',
    currentLevel: 'place',
  },
]
