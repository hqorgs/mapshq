/**
 * Address registers European cities publish themselves, in countries that have
 * no national one or one with gaps (#385). They are read as the US cities' are
 * (`us-cities.ts`): one statement and one licence row each, kept as a snapshot.
 *
 * Bulgaria has houses only where a business has its address; Sofia's register
 * has all of the capital's and its villages'. Greece's cadastre has what
 * owners declared; these municipalities number their streets themselves. Their
 * services give few decimals in degrees, so points are asked for in metres of
 * the Greek grid. Chania's and Corfu's rows also have the village and the
 * postcode, the first Greek ones we have.
 *
 * Gothenburg, Gävle and Borås publish theirs under CC0 too. They are not read:
 * Malmö withdrew the same kind of file over the national agency's licence
 * (docs/data/europe-gaps.md).
 */

import type { SourceRule } from './index'
import type { CitySet, PrepareUsCitiesOptions, UsCitySource } from './us-cities'
import municipalities from '../../../database/data/gr-municipalities.json'
import { quoteSql } from '../Staging'
import { bulgarianInLatin } from './business-streets'
import { caseSql, layerRows, prepareCities, text, US_CITIES_INPUT_COLUMNS } from './us-cities'

export const EU_CITIES_VERSION_KEY = 'mapshq.eu_cities.version'
export const EU_CITIES_INPUT_COLUMNS: Readonly<Record<string, string>> = { ...US_CITIES_INPUT_COLUMNS, street_alt: 'VARCHAR' }

/** A GeoJSON file's features: the wanted properties as text, and the numbers of the geometry, `at[1]` east and `at[2]` north. */
const featuresSql = (path: string, properties: readonly string[]): string => `(SELECT ${properties.map(p => `f.properties.${p} AS ${p}`).join(', ')}, regexp_extract_all(CAST(f.geometry.coordinates AS VARCHAR), '-?\\d+(?:\\.\\d+)?') AS at
      FROM (SELECT unnest(features) AS f FROM read_json(${quoteSql(path)}, columns = {features: 'STRUCT(properties STRUCT(${properties.map(p => `${p} VARCHAR`).join(', ')}), geometry STRUCT(coordinates JSON))[]'}, maximum_object_size = 400000000)))`

/**
 * Sofia. `ул. Варна` is Улица Варна, as the city's businesses are staged. Large estates have
 * no streets but blocks: the estate stands for the street, the block for the house. A building
 * has a row for every entrance; the first is its door.
 */
const SOFIA: UsCitySource = {
  sourceKey: 'bg/sofia',
  slug: 'bg-sofia',
  licenceRow: 'S88',
  files: { addresses: { url: 'https://urbandata.sofia.bg/dataset/5dd1b862-7b4e-4fed-9061-96f1f1288c1e/resource/7b32c5f8-5f25-4b24-92f9-43e265275587/download/address_sofia.geojson', file: 'sofia.geojson' } },
  sql: path => `WITH read AS (
    SELECT ${text('rn')} AS id, ${text('settlement')} AS settlement, coalesce(${text('street')}, ${text('lareaunit')}) AS street, ${text('street')} IS NULL AS estate,
      CASE WHEN ${text('street')} IS NULL THEN ${text('block')} ELSE ${text('streetnum')} END AS number, coalesce(entrance, '') AS entrance, CAST(at[2] AS DOUBLE) AS lat, CAST(at[1] AS DOUBLE) AS lon
    FROM ${featuresSql(path('addresses'), ['rn', 'settlement', 'lareaunit', 'block', 'street', 'streetnum', 'entrance'])}
  )
  SELECT id AS source_id, NULL AS region, NULL AS district, regexp_replace(split_part(settlement, ',', 1), '^(гр|с)\\. ?', '') AS locality,
    nullif(regexp_replace(split_part(settlement, ',', 2), '^ ?кв\\. ?', ''), '') AS postal_city, NULL AS postcode,
    regexp_replace(regexp_replace(regexp_replace(street, '^ул\\. ?', 'Улица '), '^бул\\. ?', 'Булевард '), '^пл\\. ?', 'Площад ') AS street,
    number, NULL AS unit, lat, lon, 'entrance' AS placement, CASE WHEN estate THEN regexp_replace(street, '^ж\\. ?к\\. ?', 'жк ') END AS street_alt
  FROM read WHERE settlement IS NOT NULL AND street IS NOT NULL AND regexp_matches(number, '^[1-9]')
  QUALIFY row_number() OVER (PARTITION BY settlement, street, number, round(lat, 3), round(lon, 3) ORDER BY length(entrance), entrance, id) = 1`,
  otherName: bulgarianInLatin,
  minRows: 105_000,
}

const NAMES = municipalities as Record<string, { name: string, town?: string }>
/** First names as they stand in a street's name. */
const FIRST_NAMES = 'Αθανασίου|Αλεξάνδρου|Αναστασίου|Ανδρέα|Αντωνίου|Αριστείδου|Αριστοτέλη|Αριστοτέλους|Βασιλείου|Γεωργίου|Γρηγορίου|Δημητρίου|Διονυσίου|Ελευθερίου|Εμμανουήλ|Ευαγγέλου|Θεοδώρου|Ιωάννου|Κωνσταντίνου|Κώστα|Μιχαήλ|Νικολάου|Νίκου|Παναγιώτη|Παναγιώτου|Παύλου|Πέτρου|Σπυρίδωνος|Στυλιανού|Σωτηρίου|Χαραλάμπους|Χαριλάου|Χρήστου'
/**
 * `Οδός` before a name says only that it is a street, `&` joins two names, and Piraeus adds the
 * municipal district (`ΚΑΛΛΕΡΓΗ (Ε Δ/ΣΜΑ)`). Thessaloniki, Chania and Corfu write a person's family
 * name first, `Σκουλά Νικολάου`, where people and the cadastre say Νικολάου Σκουλά; a saint or a king has none.
 */
const greekStreetSql = (column: string): string => `(SELECT CASE WHEN regexp_matches(name, '^(?:\\S+ος |Πλατεία )?(?:Αγ|Άγ|Οσ[ίι]|Βασιλ|Παπα |Πρίγκ|Καπετ|${FIRST_NAMES})') THEN name ELSE regexp_replace(name, '^((?:Λεωφόρος|Πάροδος|Πλατεία) )?(\\p{L}[\\p{L}-]{3,}) (${FIRST_NAMES})$', '\\1\\3 \\2') END
      FROM (SELECT nullif(trim(regexp_replace(regexp_replace(regexp_replace(replace(${column}, '&', ' ΚΑΙ '), '^(ΟΔΟΣ|Οδός|οδός) ', ''), ' ?\\([Α-Ω] Δ/ΣΜΑ\\)', ''), '\\s+', ' ', 'g')), '') AS name))`
/** `12`, `2Α`, `1-3`; `0` is none. */
const GREEK_NUMBER = '[1-9]\\d{0,2} ?\\p{L}?( ?[-/] ?[1-9]\\d{0,2} ?\\p{L}?)?'

interface GreekCity { key: string, code: string, url: string, layer: string, street: string, number: string, id: string, village?: string, postcode?: string, minRows: number }

/** A municipality's own numbering, from its GeoServer. `code` is the municipality's in database/data/gr-municipalities.json. */
function greekCity(city: GreekCity): UsCitySource {
  const { name, town } = NAMES[city.code]!
  const fields = [city.id, city.street, city.number, city.village, city.postcode].filter(field => field !== undefined)
  // `Λευκίμμη (Κερκύρας)`: the brackets tell it from another.
  const village = city.village ? `nullif(trim(regexp_replace(${city.village}, ' ?\\(.*\\)$', '')), '')` : 'NULL'
  return {
    sourceKey: `gr/${city.key}`,
    slug: `gr-${city.key}`,
    licenceRow: 'S89',
    files: { addresses: { url: `${city.url}?${new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: city.layer, outputFormat: 'application/json', srsName: 'EPSG:2100' })}`, file: `${city.key}.geojson` } },
    sql: path => greekRowsSql(`SELECT ${city.id} AS id, ${city.street} AS street, ${city.number} AS number, ${village} AS village, ${city.postcode ?? 'NULL'} AS postcode, ST_Transform(ST_Point(CAST(at[1] AS DOUBLE), CAST(at[2] AS DOUBLE)), 'EPSG:2100', 'EPSG:4326', true) AS p FROM ${featuresSql(path('addresses'), fields)} WHERE len(at) >= 2`, name, town),
    minRows: city.minRows,
  }
}

/** `rows` as staged ones: the village before the municipality where it has one, and only what has a street and a number. */
const greekRowsSql = (rows: string, name: string, town?: string): string => `SELECT id AS source_id, NULL AS region, NULL AS district, coalesce(village, ${quoteSql(name)}) AS locality,
    CASE WHEN village IS NULL THEN ${town ? quoteSql(town) : 'NULL'} END AS postal_city, CASE WHEN regexp_full_match(trim(postcode), '[1-8]\\d{4}') THEN trim(postcode) END AS postcode,
    ${greekStreetSql('street')} AS street, upper(regexp_replace(trim(number), '\\s+', ' ', 'g')) AS number, NULL AS unit, ST_Y(p) AS lat, ST_X(p) AS lon, 'unknown' AS placement, NULL AS street_alt
  FROM (${rows}) WHERE regexp_full_match(upper(regexp_replace(trim(number), '\\s+', ' ', 'g')), ${quoteSql(GREEK_NUMBER)}) AND regexp_matches(street, '\\p{L}{3}')`

const THESSALONIKI_POINTS = {
  layer: 'https://maps.thessaloniki.gr/server/rest/services/DataMapImage/MapServer/166',
  file: 'thessaloniki.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'ST_NAME', 'ST_NUM', 'ZIP'],
} as const

const THESSALONIKI: UsCitySource = {
  sourceKey: 'gr/thessaloniki',
  slug: 'gr-thessaloniki',
  licenceRow: 'S89',
  files: { addresses: THESSALONIKI_POINTS },
  sql: path => greekRowsSql(`SELECT OBJECTID AS id, ST_NAME AS street, ST_NUM AS number, NULL AS village, replace(ZIP, ' ', '') AS postcode, ST_Point(lon, lat) AS p FROM ${layerRows(path('addresses'), THESSALONIKI_POINTS)} WHERE lat IS NOT NULL`, NAMES['0701']!.name),
  minRows: 30_000,
}

export const EU_CITY_SOURCES: Readonly<Record<string, readonly UsCitySource[]>> = {
  BG: [SOFIA],
  GR: [
    THESSALONIKI,
    greekCity({ key: 'piraeus', code: '5101', url: 'https://sdi.piraeus.gov.gr/geoserver/wfs', layer: 'gis_vec_piraeus:v_geo_address', id: 'id', street: 'odos', number: 'arithmos', minRows: 30_000 }),
    greekCity({ key: 'ilion', code: '4705', url: 'https://gis.ilion.gr/geoserver/wfs', layer: 'ilionvec:roa_poi_diefthinseis', id: 'gid', street: 'addr', number: 'num', minRows: 21_000 }),
    greekCity({ key: 'chania', code: '7401', url: 'https://gisservices.chania.gr/geoserver/wfs', layer: 'chaniavec:roa_poi_arithmos_odos', id: 'gid', street: 'geodataname1', number: 'geodatanumber', village: 'areaoikismosname', postcode: 'geodatazipcode', minRows: 1_000 }),
    greekCity({ key: 'keratsini', code: '5102', url: 'https://services.keratsini-drapetsona.gr/geoserver/wfs', layer: 'vec:tsp_poi_dieythinseis', id: 'gid', street: 'addr', number: 'num', minRows: 18_000 }),
    greekCity({ key: 'chalandri', code: '4612', url: 'https://services.chalandri.gr/geoserver/Dimos_Chalandriou/wfs', layer: 'Dimos_Chalandriou:roa_poi_diefthinseis', id: 'gid', street: 'addr', number: 'num', minRows: 16_000 }),
    greekCity({ key: 'egaleo', code: '4704', url: 'https://gis.egaleo.gr/geoserver/wfs', layer: 'gis:tsp_poi_addresses', id: 'gid', street: 'addr', number: 'num', minRows: 14_000 }),
    greekCity({ key: 'corfu', code: '3201', url: 'https://services.opendatacorfu.gr/geoserver/wfs', layer: 'corfu:stat_arithmoi_odwn', id: 'gid', street: 'geodataname1', number: 'geodatanumber', village: 'areaoikismosname', postcode: 'geodatazipcode', minRows: 500 }),
  ],
}

export const EU_CITY_SLUGS: readonly string[] = Object.values(EU_CITY_SOURCES).flatMap(sources => sources.map(s => s.slug))

const euCitySet = (country: string): CitySet => ({ mapping: `eu-cities-${country.toLowerCase()}`, label: country, setting: 'MAPS_EU_CITIES_VERSION', versionKey: EU_CITIES_VERSION_KEY, listKey: 'mapshq.eu_cities.sources', sources: EU_CITY_SOURCES[country]!, columns: EU_CITIES_INPUT_COLUMNS })

export const euCityRules = (country: string): SourceRule[] => (EU_CITY_SOURCES[country.toUpperCase()] ?? []).map(s => ({ pattern: s.sourceKey, slug: s.slug }))

/** The snapshot of one country's cities. */
export const prepareEuCities = (country: string, options: PrepareUsCitiesOptions): Promise<string> => prepareCities(euCitySet(country.toUpperCase()), options)
