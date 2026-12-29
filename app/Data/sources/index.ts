/**
 * Source mappings (#21): how each kind of source file becomes staging rows.
 *
 * A mapping is a DuckDB SQL file in this directory plus the metadata the
 * staging step needs around it: where a release's files live, which input
 * columns the SQL reads (checked before it runs, so a missing column fails
 * with its name), how to read the schema version, and how a row's
 * per-record source (`source_key`) maps to a `DataSource` slug.
 *
 * The SQL selects every staging column except `source_slug`, plus
 * `source_key`; staging joins `source_key` to the slug table itself. It may
 * use these placeholders, substituted as quoted SQL literals:
 * `{{input}}` (the files to read) and `{{country}}` (ISO alpha-2).
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { IRISH_VALUATION_COLUMNS, IRISH_VALUATION_SOURCE, IRISH_VALUATION_URL, IRISH_VALUATION_VERSION_KEY, prepareIrishValuation } from '../IrishValuation'
import { BUSINESS_STREET_SLUGS, businessStreetRules, BUSINESS_STREETS_INPUT_COLUMNS, BUSINESS_STREETS_VERSION_KEY, prepareBusinessStreets } from './business-streets'
import { BAVARIA_STREETS_INPUT_COLUMNS, BAVARIA_STREETS_URL, BAVARIA_STREETS_VERSION_KEY, prepareBavariaStreets } from './de-by-streets'
import { DE_BY_INPUT_COLUMNS, DE_BY_VERSION_KEY } from './de-coverage'
import { NI_STREET_SOURCES, NI_STREETS_VERSION_KEY, niStreetRules, prepareNiStreets } from './ni-streets'
import { OPENADDRESSES_INPUT_COLUMNS, OPENADDRESSES_SOURCES, OPENADDRESSES_VERSION_KEY, openAddressesRulesForCountry, prepareOpenAddresses } from './openaddresses'
import { OS_DOWNLOADS_API, OS_OPEN_NAMES_POSTCODES_FILE, OS_OPEN_NAMES_PRODUCT, OS_OPEN_NAMES_VERSION_KEY, prepareOsOpenNames } from './os-open-names'
import { OSM_GAP_INPUT_COLUMNS, OSM_GAP_SLUGS, OSM_GAP_VERSION_KEY, osmGapRulesForCountry } from './osm-gap'
import { OVERTURE_DATASETS, OVERTURE_SUPPORTED_SCHEMA_MAJORS, overtureAddressesPath } from './overture'
import { EU_CITIES_INPUT_COLUMNS, EU_CITIES_VERSION_KEY, EU_CITY_SLUGS, EU_CITY_SOURCES, euCityRules, prepareEuCities } from './eu-cities'
import { CA_CITIES_INPUT_COLUMNS, CA_CITIES_VERSION_KEY, CA_CITY_SOURCES, caCityRules, prepareCaCities } from './ca-cities'
import { prepareUsCities, US_CITIES_INPUT_COLUMNS, US_CITIES_VERSION_KEY, US_CITY_SOURCES, usCityRules } from './us-cities'
import { prepareUsNad, US_NAD_INPUT_COLUMNS, US_NAD_VERSION_KEY, usNadReleaseUrl } from './us-nad'

export interface SourceMapping {
  /** File name without `.sql`, also the staged file name: `stage/country=XX/<name>.parquet`. */
  name: string
  /** `DataSource.provider` values this mapping stages. */
  providers: readonly string[]
  /**
   * When set, the only `DataSource` slugs this mapping stages: for a provider
   * that names a kind of publisher (`national`) rather than one source.
   */
  slugs?: readonly string[]
  /** Where one release version is published (its files, or its download listing). */
  input: (version: string) => string
  /**
   * For a source published in a form staging cannot read directly: fetches
   * one release into `dir` and returns the local Parquet to stage from. A mapping
   * of several countries writes one file for each: they are staged side by side.
   */
  prepare?: (version: string, dir: string, onProgress: ((message: string) => void | Promise<void>) | undefined, country: string) => Promise<string>
  /** Read the input through httpfs. */
  s3: boolean
  /** Input columns the SQL reads, name to DuckDB type prefix. */
  inputColumns: Readonly<Record<string, string>>
  /**
   * Rules from per-record source key to `DataSource` slug, per country; the
   * first matching rule wins. A key no rule matches fails the staging run:
   * every source must pass the licence review (docs/legal/data-licences.md)
   * before its rows are staged.
   */
  sourceSlugs: (country: string) => readonly SourceRule[]
  /**
   * Whose releases a country's rows are staged from, where that differs by
   * country: only countries of one origin have to be of one version. Default:
   * the same for all.
   */
  origin?: (country: string) => string
  /**
   * Checks the input's schema version; throws when the mapping does not
   * support it. Receives the Parquet key-value metadata of one input file.
   */
  checkSchemaVersion?: (metadata: Readonly<Record<string, string>>) => string
  /**
   * Per country, what the register writes for a street without a name: a
   * regular expression on the mapped street in capitals. Such a row is not
   * staged, since a number on a street called "none" finds no house (#302).
   */
  namelessStreets?: Readonly<Record<string, string>>
  /**
   * Unit postcodes the source publishes on their own, staged beside its rows
   * by `app/Data/sources/<name>-postcodes.sql` (`source_key`, then the
   * `STAGED_POSTCODE_COLUMNS` but `source_slug`). `input` is the file next to
   * the staged input; slugs come from the same `sourceSlugs` rules.
   */
  postcodes?: {
    /** Only these countries; every country the mapping covers when left out. */
    countries?: readonly string[]
    input: (stagedInput: string) => string
    inputColumns: Readonly<Record<string, string>>
  }
}

/** `pattern` is matched against the whole key; `*` matches any run of characters. */
export interface SourceRule {
  pattern: string
  slug: string
}

/** The slug of the first rule matching `key`, or undefined. */
export function resolveSourceSlug(rules: readonly SourceRule[], key: string | null): string | undefined {
  if (key === null)
    return undefined
  for (const rule of rules) {
    const re = new RegExp(`^${rule.pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`)
    if (re.test(key))
      return rule.slug
  }
  return undefined
}

export class SourceMappingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SourceMappingError'
  }
}

/** Parses Overture's `schema_versions` file metadata and checks the major version. */
export function checkOvertureSchemaVersion(metadata: Readonly<Record<string, string>>): string {
  const raw = metadata.schema_versions
  if (!raw)
    throw new SourceMappingError('Overture file has no schema_versions metadata; cannot tell which schema it uses')
  let versions: Record<string, string>
  try {
    versions = JSON.parse(raw) as Record<string, string>
  }
  catch {
    throw new SourceMappingError(`Overture schema_versions metadata is not JSON: ${raw.slice(0, 200)}`)
  }
  const version = versions['overture-schema-system'] ?? versions['overture-schema']
  if (!version)
    throw new SourceMappingError(`Overture schema_versions names no schema version: ${raw.slice(0, 200)}`)
  const major = Number.parseInt(version, 10)
  if (!OVERTURE_SUPPORTED_SCHEMA_MAJORS.includes(major))
    throw new SourceMappingError(`Overture schema version ${version} is not supported by the overture-addresses mapping (supported majors: ${OVERTURE_SUPPORTED_SCHEMA_MAJORS.join(', ')})`)
  return version
}

/**
 * What US registers write for a street without a name. `No Name Road` is not one: people call roads that.
 * Ulster County, New York, adds a number of its own: `Unnamed Road 276 10`, and others `Unnamed Road (2)`, `South
 * Unnamed Road` or `Unnamed Road 4 Street`.
 * Some lost the names and kept the types: 10,354 of the 14,104 addresses of Freeborn County, Minnesota, are on
 * `Avenue` or `Street East`, and 15,000 in Colorado on `Rd` (#307). A `Boulevard` or `Parkway` can be a name.
 * Kern County, California, has the town in the street's place: `, KERN COUNTY`.
 * `Unnamed Driveway`, `Tbd Miller Road` and `Unk` are none either (#302). `Unknown Soldier Road` is a name.
 * Nor are `Unname Rd`, `N/A` and `Hwy` (#302); `Private Road` is what people on one write.
 */
export const US_NAMELESS_STREET = '^((NORTH|SOUTH|EAST|WEST|N|S|E|W) )?(UNNAMED|UNKNOWN|NOT YET NAMED|NOT NAMED)( (ROAD|RD|STREET|ST|DRIVE|DR|LANE|LN|AVENUE|AVE|COURT|CT|SEGMENT|UNNAMED|\\(?\\d[\\d -]*\\)?))*$|^UNASSIGNED( |$)|^[,(]'
  + '|^(AVENUE|AVE|STREET|ST|ROAD|RD|DRIVE|DR|LANE|LN|PLACE|PL|CIRCLE|CIR|COURT|CT|WAY)$|^(AVENUE|STREET|ROAD|DRIVE) (NORTH|SOUTH|EAST|WEST)(EAST|WEST)?$'
  + '|^((NORTH|SOUTH|EAST|WEST|N|S|E|W) )?\\(?UNNAMED\\b|^(TBD|UNK|TO BE NAMED)\\b|^UNKNOWN (STREET )?NAME$'
  + '|^(UNNAME|UNMAMED|UNAMED) (ROAD|RD|STREET|ST|DRIVE|DR|LANE|LN)$|^(N/A|HWY|HIGHWAY|COUNTY|PRIVATE|ACCESS|EASEMENT|RAMP|AV|MM)$'

export const SOURCE_MAPPINGS: Readonly<Record<string, SourceMapping>> = {
  'overture-addresses': {
    name: 'overture-addresses',
    providers: ['overture'],
    input: overtureAddressesPath,
    s3: true,
    inputColumns: {
      id: 'VARCHAR',
      country: 'VARCHAR',
      street: 'VARCHAR',
      number: 'VARCHAR',
      unit: 'VARCHAR',
      postcode: 'VARCHAR',
      postal_city: 'VARCHAR',
      address_levels: 'STRUCT',
      sources: 'STRUCT',
      bbox: 'STRUCT',
    },
    sourceSlugs: country => OVERTURE_DATASETS[country.toUpperCase()] ?? [],
    checkSchemaVersion: checkOvertureSchemaVersion,
    // Mexico: `CALLE NINGUNO`, `PRIVADA SIN NOMBRE` and `PRIVADA SIN NOMBRE 736`, `CALLE SN`; `RASGO ARROYO` is a feature (here a stream), not a street.
    // Not France's `Rue Sans Nom` or Italy's `Via None`: those are names.
    // Germany's `fiktiver Straßenschlüssel` is a made-up street number.
    namelessStreets: {
      DE: '^FIKTIVER STRA(ß|ẞ|SS)ENSCHL',
      ES: '^(CALLE|CAMINO) SIN NOMBRE$|^DESCONOCIDO DISEMINADOS?$',
      FI: '^TUNTEMATON$',
      FR: '^\\S+ (À|A) (D[ÉE])?NOMMER\\b|^VOIE SANS NOM\\b|^NON (RENSEIGN|CONCERN)[ÉE]E?$|^INCONNUE?$',
      PT: '^(\\S+ )?SEM (NOME|DESIGNA[CÇ][AÃ]O)( CCI)?$',
      RS: '^NAZIV ULICE NIJE UPISAN$',
      US: US_NAMELESS_STREET,
      MX: '^(\\S+ ){0,2}(NINGUN[OA]|SIN NOMBRE|SIN REFERENCIA|NO DISPONIBLE|NO APLICA)( \\d+[A-Z]?)?$|^(CALLE|AVENIDA|PRIVADA|CERRADA|ANDADOR|CALLEJÓN|CIRCUITO|CAMINO|RETORNO|PEATONAL) S/?N$|^RASGO ',
    },
    // Of Mexico's 20,705 postcodes, 1,458 are only on addresses without a street name (2026-11-18.0).
    postcodes: {
      countries: ['MX'],
      input: staged => staged,
      inputColumns: { country: 'VARCHAR', postcode: 'VARCHAR', address_levels: 'STRUCT', sources: 'STRUCT', bbox: 'STRUCT' },
    },
  },
  'os-open-names': {
    name: 'os-open-names',
    providers: ['national'],
    slugs: ['os-open-names-gb'],
    input: () => `${OS_DOWNLOADS_API}/${OS_OPEN_NAMES_PRODUCT}`,
    prepare: (version, dir, onProgress) => prepareOsOpenNames({ version, dir, onProgress }),
    s3: false,
    inputColumns: {
      id: 'VARCHAR',
      name1: 'VARCHAR',
      name2: 'VARCHAR',
      postcode_district: 'VARCHAR',
      populated_place: 'VARCHAR',
      district_borough: 'VARCHAR',
      county_unitary: 'VARCHAR',
      region: 'VARCHAR',
      lat: 'DOUBLE',
      lon: 'DOUBLE',
    },
    sourceSlugs: country => country.toUpperCase() === 'GB' ? [{ pattern: 'os-open-names', slug: 'os-open-names-gb' }] : [],
    checkSchemaVersion: (metadata) => {
      const version = metadata[OS_OPEN_NAMES_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('OS Open Names input has no release in its metadata; stage the file prepareOsOpenNames writes')
      return version
    },
    postcodes: {
      input: staged => join(dirname(staged), OS_OPEN_NAMES_POSTCODES_FILE),
      inputColumns: { name1: 'VARCHAR', populated_place: 'VARCHAR', district_borough: 'VARCHAR', county_unitary: 'VARCHAR', region: 'VARCHAR', lat: 'DOUBLE', lon: 'DOUBLE' },
    },
  },
  'us-nad': {
    name: 'us-nad',
    providers: ['nad'],
    slugs: ['nad-us'],
    input: usNadReleaseUrl,
    prepare: (version, dir, onProgress) => prepareUsNad({ version, dir, onProgress }),
    s3: false,
    inputColumns: US_NAD_INPUT_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'US' ? [{ pattern: 'nad-us', slug: 'nad-us' }] : [],
    namelessStreets: { US: US_NAMELESS_STREET },
    checkSchemaVersion: (metadata) => {
      const version = metadata[US_NAD_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('USDOT NAD input has no release in its metadata; stage the file prepareUsNad writes')
      return version
    },
  },
  'us-cities': {
    name: 'us-cities',
    providers: ['national'],
    get slugs() { return US_CITY_SOURCES.map(s => s.slug) },
    input: () => { const [file] = Object.values(US_CITY_SOURCES[0]!.files); return 'layer' in file! ? file.layer : file!.url },
    prepare: (version, dir, onProgress) => prepareUsCities({ version, dir, onProgress }),
    s3: false,
    inputColumns: US_CITIES_INPUT_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'US' ? usCityRules() : [],
    namelessStreets: { US: US_NAMELESS_STREET },
    checkSchemaVersion: (metadata) => {
      const version = metadata[US_CITIES_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('US city input has no release in its metadata; stage the file prepareUsCities writes')
      return version
    },
  },
  'ca-cities': {
    name: 'ca-cities',
    providers: ['national'],
    get slugs() { return CA_CITY_SOURCES.map(s => s.slug) },
    input: () => { const [file] = Object.values(CA_CITY_SOURCES[0]!.files); return 'layer' in file! ? file.layer : file!.url },
    prepare: (version, dir, onProgress) => prepareCaCities({ version, dir, onProgress }),
    s3: false,
    inputColumns: CA_CITIES_INPUT_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'CA' ? caCityRules() : [],
    checkSchemaVersion: (metadata) => {
      const version = metadata[CA_CITIES_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('Canadian city input has no release in its metadata; stage the file prepareCaCities writes')
      return version
    },
  },
  'ni-streets': {
    name: 'ni-streets',
    providers: ['national'],
    get slugs() { return NI_STREET_SOURCES.map(s => s.slug) },
    input: () => { const { streets } = NI_STREET_SOURCES[0]!.files; return 'layer' in streets! ? streets.layer : streets!.url },
    prepare: (version, dir, onProgress) => prepareNiStreets({ version, dir, onProgress }),
    s3: false,
    inputColumns: US_CITIES_INPUT_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'GB' ? niStreetRules() : [],
    checkSchemaVersion: (metadata) => {
      const version = metadata[NI_STREETS_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('Northern Irish street input has no release in its metadata; stage the file prepareNiStreets writes')
      return version
    },
  },
  'ie-valuation': {
    name: 'ie-valuation',
    providers: ['national'],
    slugs: [IRISH_VALUATION_SOURCE],
    input: () => IRISH_VALUATION_URL,
    prepare: (version, dir, onProgress) => prepareIrishValuation({ version, dir, onProgress }),
    s3: false,
    inputColumns: IRISH_VALUATION_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'IE' ? [{ pattern: 'ie/valuation', slug: IRISH_VALUATION_SOURCE }] : [],
    checkSchemaVersion: (metadata) => {
      const version = metadata[IRISH_VALUATION_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('Irish valuation input has no release in its metadata; stage the file prepareIrishValuation writes')
      return version
    },
  },
  'eu-cities': {
    name: 'eu-cities',
    providers: ['national'],
    slugs: EU_CITY_SLUGS,
    input: () => { const [file] = Object.values(EU_CITY_SOURCES.BG![0]!.files); return 'layer' in file! ? file.layer : file!.url },
    prepare: (version, dir, onProgress, country) => prepareEuCities(country, { version, dir, onProgress }),
    s3: false,
    inputColumns: EU_CITIES_INPUT_COLUMNS,
    sourceSlugs: euCityRules,
    checkSchemaVersion: (metadata) => {
      const version = metadata[EU_CITIES_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('European city input has no release in its metadata; stage the file prepareEuCities writes')
      return version
    },
  },
  openaddresses: {
    name: 'openaddresses',
    providers: ['openaddresses'],
    // One source today; a second one needs its own release row, and so its own mapping.
    input: () => OPENADDRESSES_SOURCES[0]!.url,
    prepare: (version, dir, onProgress) => prepareOpenAddresses({ version, dir, onProgress }),
    s3: false,
    inputColumns: OPENADDRESSES_INPUT_COLUMNS,
    sourceSlugs: country => openAddressesRulesForCountry(country),
    checkSchemaVersion: (metadata) => {
      const version = metadata[OPENADDRESSES_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('OpenAddresses input has no release in its metadata; stage the file prepareOpenAddresses writes')
      return version
    },
  },
  'business-streets': {
    name: 'business-streets',
    providers: ['overture'],
    get slugs() { return BUSINESS_STREET_SLUGS },
    input: version => `s3://overturemaps-us-west-2/release/${version}/theme=places/type=place/*`,
    prepare: (version, dir, onProgress, country) => prepareBusinessStreets({ version, dir, country, onProgress }),
    s3: false,
    get inputColumns() { return BUSINESS_STREETS_INPUT_COLUMNS },
    sourceSlugs: country => businessStreetRules(country),
    checkSchemaVersion: (metadata) => {
      const version = metadata[BUSINESS_STREETS_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('Business street input has no release in its metadata; stage the file prepareBusinessStreets writes')
      return version
    },
  },
  'de-by-streets': {
    name: 'de-by-streets',
    providers: ['national'],
    slugs: ['basis-dlm-de-by'],
    input: () => BAVARIA_STREETS_URL,
    prepare: (version, dir, onProgress) => prepareBavariaStreets({ version, dir, onProgress }),
    s3: false,
    inputColumns: BAVARIA_STREETS_INPUT_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'DE' ? [{ pattern: 'basis-dlm-de-by', slug: 'basis-dlm-de-by' }] : [],
    checkSchemaVersion: (metadata) => {
      const version = metadata[BAVARIA_STREETS_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('Bavaria street input has no release in its metadata; stage the file prepareBavariaStreets writes')
      return version
    },
  },
  'de-by': {
    name: 'de-by',
    providers: ['osm'],
    slugs: ['osm-de-by'],
    input: version => `osm-de-by-${version}.parquet`,
    s3: false,
    inputColumns: DE_BY_INPUT_COLUMNS,
    sourceSlugs: country => country.toUpperCase() === 'DE' ? [{ pattern: 'osm-de-by', slug: 'osm-de-by' }] : [],
    checkSchemaVersion: (metadata) => {
      const version = metadata[DE_BY_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('Bavaria OSM input has no release in its metadata')
      return version
    },
  },
  'osm-gap': {
    name: 'osm-gap',
    providers: ['osm'],
    slugs: OSM_GAP_SLUGS,
    input: version => `osm-gap-${version}.parquet`,
    s3: false,
    inputColumns: OSM_GAP_INPUT_COLUMNS,
    sourceSlugs: osmGapRulesForCountry,
    checkSchemaVersion: (metadata) => {
      const version = metadata[OSM_GAP_VERSION_KEY]
      if (!version)
        throw new SourceMappingError('OSM gap input has no release in its metadata')
      return version
    },
  },
}

/** The mapping that stages a source: one naming its slug, else one reading its provider for any slug. */
export function mappingForSource(source: { slug: string, provider: string }): SourceMapping | undefined {
  const mappings = Object.values(SOURCE_MAPPINGS)
  return mappings.find(m => m.slugs?.includes(source.slug))
    ?? mappings.find(m => !m.slugs && m.providers.includes(source.provider))
}

/** `mappingForSource`, or an error naming the source. */
export function requireMappingForSource(source: { slug: string, provider: string }): SourceMapping {
  const mapping = mappingForSource(source)
  if (!mapping)
    throw new SourceMappingError(`No staging mapping for ${source.slug} (provider ${source.provider}); add one in app/Data/sources/`)
  return mapping
}

export function mappingSqlPath(name: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
    throw new SourceMappingError(`Bad mapping name: ${name}`)
  return join(import.meta.dir, `${name}.sql`)
}

/** Reads a mapping's SQL file. */
export function readMappingSql(name: string): string {
  return readFileSync(mappingSqlPath(name), 'utf8')
}
