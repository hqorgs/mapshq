/**
 * Address files US cities and counties publish themselves (#305), for cities the National
 * Address Database has no houses in: 156 cities of more than 30,000 people, a
 * hole in the middle of suburbs that are covered.
 *
 * A city is staged only when it is listed in `US_CITY_SOURCES` with
 *
 *  - a licence row of its own, read at the publisher, that is approved or
 *    conditional and carries no share-alike (docs/legal/data-licences.md);
 *  - its own statement from the city's files to `US_CITIES_INPUT_COLUMNS`:
 *    no two cities publish the same columns.
 *
 * Cities replace their files daily, under one address, so there is no release
 * to pin. A version is a snapshot instead: the first build that asks for it
 * takes every city's files as they are, and keeps the result
 * (`KeptSources.ts`); every later build of that version reads the kept copy.
 * A changed list of cities needs a new version, and a kept copy of another
 * list is refused.
 *
 * Property files name owners. A statement reads only the columns it needs, and
 * nothing about a person is staged or kept.
 */

import type { Language } from '../../Search/profiles/languages'
import type { KeptSource } from '../KeptSources'
import type { SourceRule } from './index'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { displayCase } from '../../Search/displayCase'
import { US_TYPES_AFTER } from '../../Search/profiles/usStreetTypes'
import { again, answered, TryAgain } from '../again'
import { duckdbExec, duckdbRows } from '../duckdb'
import { keptSource } from '../KeptSources'
import { quoteSql } from '../Staging'
import { SourceMappingError } from './index'

export const US_CITIES_FILE = 'us-cities.parquet'
export const US_CITIES_VERSION_KEY = 'mapshq.us_cities.version'
/** The cities a snapshot holds, by their source keys. */
export const US_CITIES_LIST_KEY = 'mapshq.us_cities.sources'

/** The columns `prepareUsCities` writes and `us-cities.sql` reads. */
export const US_CITIES_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  source_key: 'VARCHAR',
  source_id: 'VARCHAR',
  region: 'VARCHAR',
  district: 'VARCHAR',
  locality: 'VARCHAR',
  postal_city: 'VARCHAR',
  postcode: 'VARCHAR',
  street: 'VARCHAR',
  number: 'VARCHAR',
  unit: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
  placement: 'VARCHAR',
}

/** A file to download as it is. */
export interface CityFile {
  url: string
  file: string
}

/** A layer of a city's ArcGIS server, taken page by page: one JSON object a line, its `fields` with `lon` and `lat`. */
export interface CityLayer {
  /** The layer's address, up to its number. */
  layer: string
  file: string
  /** Its row id, which gives the pages an order. */
  id: string
  where: string
  fields: readonly string[]
}

export interface UsCitySource {
  /** State and city, or state and county, `us/wi/milwaukee`. */
  sourceKey: string
  /** The `DataSource` slug of its licence row. */
  slug: string
  licenceRow: string
  /** What the city publishes, by the name `sql` calls it. */
  files: Readonly<Record<string, CityFile | CityLayer>>
  /** A SELECT over the downloaded files giving `US_CITIES_INPUT_COLUMNS` but the first. */
  sql: (path: (name: string) => string) => string
  /** It writes street names in capitals. They are recased here: a town's other sources may outnumber them, and then `capitalsSql` leaves them. */
  capitals?: true
  /** Its `sql` gives `street_alt` too, the street's other name, for a set that has the column. */
  twoNames?: true
  /** `street_alt` for a street whose `sql` gives none, for a set that has the column. */
  otherName?: (street: string) => string
  /** The languages of its street names, for their capitals; English without it. */
  languages?: readonly Language[]
  /** Words of its names that stay in capitals when the rest is recased. */
  codes?: readonly string[]
  /** Fewer addresses than this is a changed or cut-off file, not the city. */
  minRows: number
}

export const caseSql = (value: string, words: Iterable<readonly [string, string]>, otherwise?: string): string =>
  `CASE ${value} ${[...words].map(([code, word]) => `WHEN ${quoteSql(code)} THEN ${quoteSql(word)}`).join(' ')}${otherwise ? ` ELSE ${otherwise}` : ''} END`

const COMPASS: Readonly<Record<string, string>> = { N: 'North', S: 'South', E: 'East', W: 'West', NE: 'Northeast', NW: 'Northwest', SE: 'Southeast', SW: 'Southwest' }
/** `N` as the word the National Address Database writes, so a street that crosses a city's limits is one street. */
export const compassSql = (column: string): string => caseSql(`upper(trim(${column}))`, Object.entries(COMPASS))

const TYPE_WORDS: readonly (readonly [string, string])[] = [...US_TYPES_AFTER].map(([code, word]) => [code.toUpperCase(), word[0]!.toUpperCase() + word.slice(1)])
/** `BLVD` as `Boulevard`; a word that is no short form stays as it is. `own` are the city's own codes. */
export const typeSql = (word: string, own: Readonly<Record<string, string>> = {}): string =>
  caseSql(`upper(${word})`, new Map([...TYPE_WORDS, ...Object.entries(own)]), word)

/** The rows of a `CityLayer`'s file, every field as text. */
export const layerRows = (path: string, { fields }: CityLayer): string =>
  `read_json(${quoteSql(path)}, format = 'newline_delimited', columns = {${fields.map(f => `${f}: 'VARCHAR'`).join(', ')}, lon: 'DOUBLE', lat: 'DOUBLE'})`

/** A field without its empty strings, which `concat_ws` would give a space of their own. */
export const text = (column: string): string => `nullif(trim(${column}), '')`

/** Milwaukee's street types, from the city's data dictionary: `PK` is a parkway there, `LA` a lane. */
export const MILWAUKEE_STREET_TYPES: Readonly<Record<string, string>> = {
  AV: 'Avenue',
  BL: 'Boulevard',
  CR: 'Circle',
  CT: 'Court',
  DR: 'Drive',
  LA: 'Lane',
  PK: 'Parkway',
  PL: 'Place',
  RD: 'Road',
  SQ: 'Square',
  ST: 'Street',
  SV: 'Service Road',
  TR: 'Terrace',
  WA: 'Way',
}

/**
 * Milwaukee's Master Address Index lists every address of the city with its
 * postcode and tax key, without a position. The parcel map has the parcel of
 * each tax key, so an address lies on its parcel.
 *
 * `ADJ`, `AD` and `EXT` after a number mark the land beside a house, not a
 * house. A few rows carry an owner's postcode from another state.
 */
const MILWAUKEE: UsCitySource = {
  sourceKey: 'us/wi/milwaukee',
  slug: 'us-wi-milwaukee',
  licenceRow: 'S60',
  files: {
    addresses: { url: 'https://data.milwaukee.gov/dataset/566af1a6-0499-4766-a89e-2f2a4b4d6e2d/resource/9f905487-720e-4f30-ae70-b5ec8a2a65a1/download/mai.csv', file: 'mai.csv' },
    parcels: { url: 'https://data.milwaukee.gov/dataset/3e238aee-5a21-4e2f-8ae7-803440c5d88a/resource/83503103-1049-4bc6-851f-2597d9cf580e/download/parcelpolygontax.zip', file: 'parcels.zip' },
  },
  sql: path => `WITH parcels AS (
    SELECT Taxkey AS tax_key, ST_Transform(ST_PointOnSurface(geom), 'EPSG:32054', 'EPSG:4326', true) AS p
    FROM ST_Read(${quoteSql(`/vsizip/${path('parcels')}`)}) WHERE geom IS NOT NULL
  )
  SELECT a.RCD_NBR AS source_id, 'WI' AS region, 'Milwaukee County' AS district, 'Milwaukee' AS locality, 'Milwaukee' AS postal_city,
    CASE WHEN a.ZIP_CODE LIKE '53%' THEN left(a.ZIP_CODE, 5) END AS postcode,
    concat_ws(' ', ${compassSql('a.DIR')}, trim(a.STREET), ${caseSql('trim(a.STTYPE)', Object.entries(MILWAUKEE_STREET_TYPES))}) AS street,
    concat(trim(a.HSE_NBR), trim(a.SFX)) AS number, nullif(trim(a.UNIT_NBR), '') AS unit,
    ST_Y(parcels.p) AS lat, ST_X(parcels.p) AS lon, 'parcel' AS placement
  FROM read_csv(${quoteSql(path('addresses'))}, header = true, all_varchar = true) a JOIN parcels ON parcels.tax_key = trim(a.TAXKEY)
  WHERE coalesce(trim(a.SFX), '') NOT IN ('ADJ', 'AD', 'EXT') AND trim(a.STREET) <> '' AND regexp_matches(trim(a.HSE_NBR), '^[1-9][0-9]*$')`,
  capitals: true,
  minRows: 250_000,
}

/** The four cities the county lists by ward, `19th Ward - PITTSBURGH`, and a borough it writes as one word. */
const ALLEGHENY_PLACES: Readonly<Record<string, string>> = { GREENTREE: 'Green Tree', PITTSBURGH: 'Pittsburgh', MCKEESPORT: 'McKeesport', DUQUESNE: 'Duquesne', CLAIRTON: 'Clairton' }

/**
 * Pittsburgh and the other municipalities of Allegheny County. The
 * county's assessments give each property its address, and the centre of its
 * parcel comes from a second file by the parcel's id.
 *
 * `PROPERTYFRACTION` holds a half (`1/2`), a letter of the house number (`A`)
 * or a flat after a dash (`-307`), which may as well end a range, so it is
 * left out. Vacant land and sheds have a number and no house. The mail's city is
 * `PITTSBURGH` for half the county, the municipality is a field of its own.
 */
const ALLEGHENY: UsCitySource = {
  sourceKey: 'us/pa/allegheny',
  slug: 'us-pa-allegheny',
  licenceRow: 'S61',
  files: {
    assessments: { url: 'https://data.wprdc.org/dataset/2b3df818-601e-4f06-b150-643557229491/resource/9a1c60bd-f9f7-4aba-aeb7-af8c3aaa44e5/download/assessments.csv', file: 'assessments.csv' },
    centroids: { url: 'https://data.wprdc.org/dataset/2536e5e2-253b-4c58-969d-687828bb94c6/resource/3fab7152-3f11-4788-8372-4c33f86ea813/download/parcel_centroids_2025_march.csv', file: 'centroids.csv' },
  },
  sql: path => `WITH centroids AS (
    SELECT PIN, min(CAST(LAT AS DOUBLE)) AS lat, min_by(CAST(LONG AS DOUBLE), CAST(LAT AS DOUBLE)) AS lon
    FROM read_csv(${quoteSql(path('centroids'))}, header = true, all_varchar = true) GROUP BY PIN
  ), properties AS (
    SELECT PARID, trim(PROPERTYHOUSENUM) AS house, upper(trim(PROPERTYFRACTION)) AS fraction, trim(PROPERTYUNIT) AS unit, trim(PROPERTYCITY) AS city, trim(PROPERTYZIP) AS zip,
      string_split(regexp_replace(trim(PROPERTYADDRESS), '\\s+', ' ', 'g'), ' ') AS words, regexp_replace(trim(MUNIDESC), '^\\d+\\w\\w Ward\\s*-\\s*', '') AS place
    FROM read_csv(${quoteSql(path('assessments'))}, header = true, all_varchar = true)
    WHERE regexp_matches(trim(PROPERTYHOUSENUM), '^[1-9][0-9]*$') AND trim(PROPERTYADDRESS) <> '' AND NOT regexp_matches(upper(PROPERTYADDRESS), '^R OF W\\b')
      AND NOT regexp_matches(coalesce(USEDESC, ''), 'VACANT|BUILDERS LOT|NO HOUSE')
  ), named AS (
    -- The compass letter opens a name of three words or more (\`E CARSON ST\`, not \`E ST\`), and closes one only after its type.
    SELECT *, len(words) >= 3 AND words[1] IN ('N', 'S', 'E', 'W') AS opens, len(words) >= 3 AND words[-1] IN ('N', 'S', 'E', 'W') AND ${typeSql('words[-2]')} <> words[-2] AS closes
    FROM properties
  )
  SELECT p.PARID AS source_id, 'PA' AS region, 'Allegheny County' AS district,
    ${caseSql('upper(p.place)', Object.entries(ALLEGHENY_PLACES), `regexp_replace(regexp_replace(replace(replace(p.place, 'Mt.', 'Mount '), '  ', ' '), ' Boro$', ''), ' Twp$', ' Township')`)} AS locality,
    regexp_replace(p.city, '\\bMC ', 'MC') AS postal_city, CASE WHEN regexp_matches(p.zip, '^1[56]\\d{3}$') THEN p.zip END AS postcode,
    array_to_string(list_transform(p.words, lambda w, i: CASE
      WHEN i = 1 AND p.opens OR i = len(p.words) AND p.closes THEN ${compassSql('w')}
      WHEN i = 1 AND w = 'BLVD' THEN 'Boulevard'
      WHEN i > 1 AND i = len(p.words) - CASE WHEN p.closes THEN 1 ELSE 0 END THEN ${typeSql('w')}
      ELSE w END), ' ') AS street,
    concat(p.house, CASE WHEN regexp_matches(p.fraction, '^[A-Z]$') THEN p.fraction WHEN regexp_matches(p.fraction, '^\\d/\\d$') THEN ' ' || p.fraction END) AS number,
    nullif(regexp_replace(p.unit, '^UNIT\\s+', ''), '') AS unit, c.lat, c.lon, 'parcel' AS placement
  FROM named p JOIN centroids c ON c.PIN = p.PARID`,
  capitals: true,
  minRows: 400_000,
}

const OLMSTED_POINTS: CityLayer = {
  layer: 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/loc_addresses_open/FeatureServer/0',
  file: 'olmsted.ndjson',
  id: 'objectid',
  where: `co_name='Olmsted'`,
  fields: ['add_id', 'anumber', 'anumbersuf', 'st_pre_dir', 'st_pre_typ', 'st_name', 'st_pos_typ', 'st_pos_dir', 'zip', 'ctu_name', 'postcomm', 'status'],
}

/**
 * Rochester and the rest of Olmsted County, from Minnesota's file of the
 * counties that share their address points. Its numbered streets are plain
 * numbers, `10 Street Northeast`, which its signs and people write `10th`.
 */
const OLMSTED: UsCitySource = {
  sourceKey: 'us/mn/olmsted',
  slug: 'us-mn-olmsted',
  licenceRow: 'S62',
  files: { points: OLMSTED_POINTS },
  sql: path => `SELECT add_id AS source_id, 'MN' AS region, 'Olmsted County' AS district, ${text('ctu_name')} AS locality, ${text('postcomm')} AS postal_city, ${text('zip')} AS postcode,
    concat_ws(' ', ${text('st_pre_dir')}, ${text('st_pre_typ')}, CASE
      WHEN st_pos_typ IS NULL OR NOT regexp_matches(trim(st_name), '^\\d+$') THEN ${text('st_name')}
      WHEN regexp_matches(trim(st_name), '1[123]$') THEN trim(st_name) || 'th'
      ELSE trim(st_name) || CASE right(trim(st_name), 1) WHEN '1' THEN 'st' WHEN '2' THEN 'nd' WHEN '3' THEN 'rd' ELSE 'th' END
    END, ${text('st_pos_typ')}, ${text('st_pos_dir')}) AS street,
    concat_ws(' ', anumber, ${text('anumbersuf')}) AS number, NULL AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), OLMSTED_POINTS)}
  WHERE CAST(anumber AS INTEGER) > 0 AND trim(st_name) <> '' AND coalesce(status, '') NOT ILIKE 'retired'`,
  minRows: 60_000,
}

/** Alpharetta and Johns Creek number what has no door as well: signs, water meters, ponds. */
const NO_HOUSE = `coalesce(PtClass, '') NOT LIKE 'Nonbuilding%' AND coalesce(PtClass, '') NOT LIKE '%Undeveloped' AND coalesce(PtClass, '') NOT IN ('Residential - Riser Room', 'Residential - Common Area')`

const ALPHARETTA_POINTS: CityLayer = {
  layer: 'https://alphagis.alpharetta.ga.us/arcgis/rest/services/OpenData/AddressPoints_OD/FeatureServer/0',
  file: 'alpharetta.ndjson',
  id: 'OBJECTID',
  where: `Status='Active'`,
  fields: ['GlobalID', 'StNumber', 'PreDir', 'Name', 'PostType', 'PostDir', 'UnitActual', 'City', 'Zip', 'PtClass'],
}

const ALPHARETTA: UsCitySource = {
  sourceKey: 'us/ga/alpharetta',
  slug: 'us-ga-alpharetta',
  licenceRow: 'S63',
  files: { points: ALPHARETTA_POINTS },
  sql: path => `SELECT GlobalID AS source_id, 'GA' AS region, 'Fulton County' AS district, ${text('City')} AS locality, ${text('City')} AS postal_city, ${text('Zip')} AS postcode,
    concat_ws(' ', ${text('PreDir')}, ${text('Name')}, ${text('PostType')}, ${text('PostDir')}) AS street, trim(StNumber) AS number, ${text('UnitActual')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), ALPHARETTA_POINTS)}
  WHERE regexp_matches(trim(StNumber), '^[1-9]') AND trim(Name) <> '' AND ${NO_HOUSE}`,
  minRows: 28_000,
}

const JOHNS_CREEK_POINTS: CityLayer = {
  layer: 'https://services1.arcgis.com/bqfNVPUK3HOnCFmA/arcgis/rest/services/Address_Points_New/FeatureServer/0',
  file: 'johns-creek.ndjson',
  id: 'OBJECTID',
  where: `Status='Active'`,
  fields: ['GlobalID', 'StreetNumber', 'PreDir', 'StreetName', 'PostType', 'UnitActual', 'City', 'Zip', 'PtClass'],
}

const JOHNS_CREEK: UsCitySource = {
  sourceKey: 'us/ga/johns-creek',
  slug: 'us-ga-johns-creek',
  licenceRow: 'S64',
  files: { points: JOHNS_CREEK_POINTS },
  sql: path => `SELECT GlobalID AS source_id, 'GA' AS region, 'Fulton County' AS district, ${text('City')} AS locality, ${text('City')} AS postal_city, ${text('Zip')} AS postcode,
    concat_ws(' ', ${text('PreDir')}, ${text('StreetName')}, ${text('PostType')}) AS street, trim(StreetNumber) AS number, ${text('UnitActual')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), JOHNS_CREEK_POINTS)}
  WHERE regexp_matches(trim(StreetNumber), '^[1-9]') AND trim(StreetName) <> '' AND ${NO_HOUSE}`,
  minRows: 28_000,
}

const SANDY_SPRINGS_POINTS: CityLayer = {
  layer: 'https://gis2.sandyspringsga.gov/arcgis/rest/services/OpenData/General_Reference/MapServer/100',
  file: 'sandy-springs.ndjson',
  id: 'OBJECTID',
  where: `AddressStatus='ACTIVE'`,
  fields: ['GlobalID', 'Street_Num', 'Street_Dir', 'Street_Nam', 'Street_Suf', 'Post_Stree', 'Street_Apa', 'City', 'Zip_Codes'],
}

/** Sandy Springs' street types that are not the Postal Service's, as its whole addresses write them out. */
const SANDY_SPRINGS_TYPES: Readonly<Record<string, string>> = { CHAC: 'Chace', CHAS: 'Chase', CLOS: 'Close', COL: 'Colony', CONN: 'Connector', OVER: 'Overlook', PTE: 'Pointe' }

const SANDY_SPRINGS: UsCitySource = {
  sourceKey: 'us/ga/sandy-springs',
  slug: 'us-ga-sandy-springs',
  licenceRow: 'S65',
  files: { points: SANDY_SPRINGS_POINTS },
  sql: path => `SELECT GlobalID AS source_id, 'GA' AS region, 'Fulton County' AS district, ${text('City')} AS locality, ${text('City')} AS postal_city, ${text('Zip_Codes')} AS postcode,
    concat_ws(' ', ${compassSql('Street_Dir')}, ${text('Street_Nam')}, ${typeSql(text('Street_Suf'), SANDY_SPRINGS_TYPES)}, ${compassSql('Post_Stree')}) AS street,
    trim(Street_Num) AS number, ${text('Street_Apa')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), SANDY_SPRINGS_POINTS)}
  WHERE regexp_matches(trim(Street_Num), '^[1-9]') AND trim(Street_Nam) <> ''`,
  capitals: true,
  minRows: 55_000,
}

const DEKALB_POINTS: CityLayer = {
  layer: 'https://services2.arcgis.com/IxVN2oUE9EYLSnPE/arcgis/rest/services/Address/FeatureServer/0',
  file: 'dekalb.ndjson',
  id: 'FID',
  where: `STATUS='Current'`,
  fields: ['GlobalID', 'ADDRNUM', 'FULLNAME', 'UNITTYPE', 'UNITID', 'ADDRESSTYP', 'POSTAL_CIT', 'ZIPCODE'],
}

/** What DeKalb County numbers besides houses. */
const DEKALB_NO_HOUSE = ['TELEPHONE BOXES', 'WATER METERS', 'SIGN/MONUMENT', 'CABLE BOX', 'CELL TOWER', 'ELECTRIC METER', 'ELECTRICAL GATE', 'POWER POLE', 'MARTA BUS STOP', 'CONSTR TRAILER', 'CONSTR.TRAILER', 'TRASH COMPACTOR', 'PUMP STATION', 'TRAFFIC SIGNAL', 'STREAM MONITOR', 'EMISSION STATION', 'COMMON AREA', 'MAIL KIOSK']

/** DeKalb County, the east of Atlanta. It gives the post's town only, some of them mistyped. */
const DEKALB: UsCitySource = {
  sourceKey: 'us/ga/dekalb',
  slug: 'us-ga-dekalb',
  licenceRow: 'S66',
  files: { points: DEKALB_POINTS },
  sql: path => `SELECT GlobalID AS source_id, 'GA' AS region, 'DeKalb County' AS district, town AS locality, town AS postal_city, ${text('ZIPCODE')} AS postcode,
    regexp_replace(trim(FULLNAME), '\\s+', ' ', 'g') AS street, trim(ADDRNUM) AS number,
    CASE WHEN UNITTYPE ILIKE 'bldg' THEN 'Bldg ' || ${text('UNITID')} ELSE ${text('UNITID')} END AS unit, lat, lon, 'unknown' AS placement
  FROM (SELECT *, ${caseSql(`upper(trim(POSTAL_CIT))`, [['ALTANTA', 'Atlanta'], ['ATLANDA', 'Atlanta'], ['STONE MOUNTAIN CID', 'Stone Mountain'], ['LILBURN', 'Lilburn']], text('POSTAL_CIT'))} AS town
    FROM ${layerRows(path('points'), DEKALB_POINTS)})
  WHERE regexp_matches(trim(ADDRNUM), '^[1-9]') AND trim(FULLNAME) <> '' AND coalesce(ADDRESSTYP, '') NOT IN (${DEKALB_NO_HOUSE.map(quoteSql).join(', ')})`,
  minRows: 340_000,
}

const ATHENS_POINTS: CityLayer = {
  layer: 'https://enigma.accgov.com/server/rest/services/ACC_Address_Point/FeatureServer/0',
  file: 'athens.ndjson',
  id: 'OBJECTID',
  where: `Status='Active'`,
  fields: ['GlobalID', 'HouseNum', 'HouseNumEx', 'PreDir', 'StreetName', 'StreetType', 'PostDir', 'Unit', 'AddType', 'City', 'POSTALCITY', 'Zipcode'],
}

/** Athens and the rest of Clarke County. `ACC` is the county's government, not a town; `US 29 Hwy N` is US Highway 29 North. */
const ATHENS: UsCitySource = {
  sourceKey: 'us/ga/athens-clarke',
  slug: 'us-ga-athens-clarke',
  licenceRow: 'S67',
  files: { points: ATHENS_POINTS },
  sql: path => `SELECT GlobalID AS source_id, 'GA' AS region, 'Clarke County' AS district, coalesce(nullif(${text('City')}, 'ACC'), ${text('POSTALCITY')}, 'Athens') AS locality, ${text('POSTALCITY')} AS postal_city, ${text('Zipcode')} AS postcode,
    concat_ws(' ', ${compassSql('PreDir')}, CASE WHEN regexp_matches(trim(StreetName), '^US \\d+$') AND trim(StreetType) = 'Hwy' THEN 'US Highway ' || substr(trim(StreetName), 4)
      ELSE concat_ws(' ', ${text('StreetName')}, ${typeSql(text('StreetType'))}) END, ${compassSql('PostDir')}) AS street,
    concat_ws(' ', trim(HouseNum), ${text('HouseNumEx')}) AS number, ${text('Unit')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), ATHENS_POINTS)}
  WHERE regexp_matches(trim(HouseNum), '^[1-9]') AND trim(StreetName) <> '' AND coalesce(AddType, '') <> 'UTILITY'`,
  minRows: 65_000,
}

const OTTAWA_POINTS: CityLayer = {
  layer: 'https://gis.miottawa.org/arcgis/rest/services/HostedServices/Addresses/FeatureServer/0',
  file: 'ottawa.ndjson',
  id: 'OBJECTID',
  where: `AddressPointType IS NULL OR AddressPointType NOT LIKE 'Nonaddressed%'`,
  fields: ['GlobalID', 'SiteNumber', 'Fraction', 'UnitNumber', 'StreetNamePreDirectional', 'StreetNamePreType', 'StreetName', 'StreetNamePostType', 'StreetNamePostDirectional', 'IncorporatedMunicipality', 'PostalCommunityName', 'PostalCode'],
}

/** Ottawa County, Michigan: Holland, Grand Haven, Hudsonville. Its terms ask for the date we took the file, and that nobody polls its server: a snapshot reads it once. */
const OTTAWA: UsCitySource = {
  sourceKey: 'us/mi/ottawa',
  slug: 'us-mi-ottawa',
  licenceRow: 'S68',
  files: { points: OTTAWA_POINTS },
  sql: path => `SELECT GlobalID AS source_id, 'MI' AS region, 'Ottawa County' AS district,
    coalesce(regexp_replace(regexp_replace(${text('IncorporatedMunicipality')}, '^(City|Village) of ', ''), ' Charter Township$', ' Township'), ${text('PostalCommunityName')}) AS locality,
    ${text('PostalCommunityName')} AS postal_city, ${text('PostalCode')} AS postcode,
    concat_ws(' ', ${text('StreetNamePreDirectional')}, ${text('StreetNamePreType')}, ${text('StreetName')}, ${text('StreetNamePostType')}, ${text('StreetNamePostDirectional')}) AS street,
    concat_ws(' ', trim(SiteNumber), ${text('Fraction')}) AS number, ${text('UnitNumber')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), OTTAWA_POINTS)}
  WHERE regexp_matches(trim(SiteNumber), '^[1-9]') AND trim(StreetName) <> ''`,
  minRows: 130_000,
}

export const US_CITY_SOURCES: readonly UsCitySource[] = [MILWAUKEE, ALLEGHENY, OLMSTED, ALPHARETTA, JOHNS_CREEK, SANDY_SPRINGS, DEKALB, ATHENS, OTTAWA]

export function usCityRules(sources: readonly UsCitySource[] = US_CITY_SOURCES): SourceRule[] {
  return sources.map(s => ({ pattern: s.sourceKey, slug: s.slug }))
}

/** The city files of one country: a staging mapping, and a snapshot, of their own. */
export interface CitySet {
  /** The mapping's name, `us-cities`; the snapshot's file is called after it. */
  mapping: string
  /** The country in a message, `US`. */
  label: string
  /** The setting that names the snapshot. */
  setting: string
  versionKey: string
  listKey: string
  sources: readonly UsCitySource[]
  /** The columns of its Parquet; `US_CITIES_INPUT_COLUMNS` without it. */
  columns?: Readonly<Record<string, string>>
}

const US_CITY_SET: CitySet = { mapping: 'us-cities', label: 'US', setting: 'MAPS_US_CITIES_VERSION', versionKey: US_CITIES_VERSION_KEY, listKey: US_CITIES_LIST_KEY, sources: US_CITY_SOURCES }

const listOf = (sources: readonly UsCitySource[]): string => sources.map(s => s.sourceKey).sort().join(',')

export interface PrepareUsCitiesOptions {
  /** The snapshot's name, `YYYY-MM-DD` (config.mapshq.build.usCitiesVersion). */
  version: string
  dir: string
  /** Replaces the listed cities (tests). */
  sources?: readonly UsCitySource[]
  fetch?: typeof fetch
  /** Where a snapshot is kept; null keeps none. */
  kept?: KeptSource | null
  onProgress?: (message: string) => void | Promise<void>
}

async function download(url: string, to: string, get: typeof fetch, name: string): Promise<void> {
  await again(async () => {
    const response = await get(url)
    if (!response.ok)
      throw answered(response.status, `${name}: ${url} answered ${response.status}`)
    await Bun.write(to, response)
    const size = Number(response.headers.get('content-length') ?? 0)
    if (size > 0 && !response.headers.get('content-encoding') && statSync(to).size !== size)
      throw new TryAgain(`${name}: received ${statSync(to).size} of ${size} bytes from ${url}`)
  })
}

interface LayerPage {
  features?: { attributes: Record<string, unknown>, geometry?: { x?: number, y?: number } }[]
  count?: number
  exceededTransferLimit?: boolean
  error?: { message?: string }
}

/** Every row of `source`, in the order of its ids. A server says how many rows a page may have by giving fewer. */
async function downloadLayer(source: CityLayer, to: string, get: typeof fetch, name: string): Promise<void> {
  const ask = (query: Record<string, string>): Promise<LayerPage> => again(async () => {
    const response = await get(`${source.layer}/query?${new URLSearchParams({ where: source.where, f: 'json', ...query })}`)
    if (!response.ok)
      throw answered(response.status, `${name}: ${source.layer} answered ${response.status}`)
    const page = await response.json() as LayerPage
    // ArcGIS reports its errors with status 200.
    if (page.error)
      throw new Error(`${name}: ${source.layer} answered ${page.error.message || 'an error'}`)
    return page
  })
  const expected = (await ask({ returnCountOnly: 'true' })).count ?? 0
  const sink = Bun.file(to).writer()
  let rows = 0
  try {
    for (let more = true; more;) {
      const page = await ask({ outFields: source.fields.join(','), outSR: '4326', orderByFields: source.id, resultOffset: String(rows), resultRecordCount: '2000' })
      const features = page.features ?? []
      for (const { attributes, geometry } of features)
        sink.write(`${JSON.stringify({ ...attributes, lon: geometry?.x ?? null, lat: geometry?.y ?? null })}\n`)
      rows += features.length
      more = features.length > 0 && page.exceededTransferLimit === true
    }
  }
  finally {
    await sink.end()
  }
  // A city edits while we read, so a few rows may come or go.
  if (rows < expected * 0.99)
    throw new Error(`${name}: received ${rows} of ${expected} rows from ${source.layer}`)
}

/** `file` with its streets out of capitals, as a SELECT; `names` is where the pairs of names go. */
async function recasedSql(file: string, names: string, { codes = [], languages = ['en'], twoNames }: UsCitySource): Promise<string> {
  const sink = Bun.file(names).writer()
  const column = (name: string): string => `SELECT ${name} AS street FROM read_parquet(${quoteSql(file)}) WHERE ${name} IS NOT NULL`
  for await (const { street } of duckdbRows<{ street: string }>(`${column('street')} UNION ${column(twoNames ? 'street_alt' : 'street')}`))
    sink.write(`${JSON.stringify({ street, cased: displayCase(street, languages, { capitals: true }).split(' ').map(word => codes.includes(word.toUpperCase()) ? word.toUpperCase() : word).join(' ') })}\n`)
  await sink.end()
  const cased = `read_json(${quoteSql(names)}, format = 'newline_delimited', columns = {street: 'VARCHAR', cased: 'VARCHAR'})`
  return `SELECT rows.* REPLACE (names.cased AS street${twoNames ? ', others.cased AS street_alt' : ''}) FROM read_parquet(${quoteSql(file)}) rows LEFT JOIN ${cased} names ON names.street = rows.street${twoNames ? ` LEFT JOIN ${cased} others ON others.street = rows.street_alt` : ''}`
}

/** `file` with a second name for each street that has none, as a SELECT. */
async function otherNamesSql(file: string, names: string, otherName: (street: string) => string): Promise<string> {
  const sink = Bun.file(names).writer()
  for await (const { street } of duckdbRows<{ street: string }>(`SELECT DISTINCT street FROM read_parquet(${quoteSql(file)}) WHERE street IS NOT NULL`))
    sink.write(`${JSON.stringify({ street, other: otherName(street) })}\n`)
  await sink.end()
  return `SELECT rows.* REPLACE (coalesce(rows.street_alt, names.other) AS street_alt) FROM read_parquet(${quoteSql(file)}) rows LEFT JOIN read_json(${quoteSql(names)}, format = 'newline_delimited', columns = {street: 'VARCHAR', other: 'VARCHAR'}) names ON names.street = rows.street`
}

export const prepareUsCities = (options: PrepareUsCitiesOptions): Promise<string> => prepareCities(US_CITY_SET, options)

/** One snapshot of every city of `set` as Parquet (see the module comment); returns the file's path. */
export async function prepareCities(set: CitySet, options: PrepareUsCitiesOptions): Promise<string> {
  const { version, dir } = options
  const sources = options.sources ?? set.sources
  const name = `${set.mapping}.parquet`
  const out = join(dir, name)
  if (existsSync(out))
    return out
  const kept = options.kept === undefined ? keptSource(set.mapping, version, name) : options.kept
  const progress = async (m: string): Promise<void> => { await options.onProgress?.(m) }
  // Two countries of one set of cities may be prepared at the same time.
  const work = join(dir, `.work-${set.mapping}`)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const part = join(work, name)
  try {
    if (await kept?.fetch(part)) {
      const [held] = await Array.fromAsync(duckdbRows<{ list: string }>(`SELECT decode(value) AS list FROM parquet_kv_metadata(${quoteSql(part)}) WHERE decode(key) = ${quoteSql(set.listKey)}`))
      if (held?.list !== listOf(sources))
        throw new SourceMappingError(`The kept ${set.label} city files of ${version} hold ${held?.list || 'no list of cities'}, not ${listOf(sources)}. Set ${set.setting} to today to take a new snapshot`)
      await progress(`using the kept ${set.label} city files of ${version}`)
      renameSync(part, out)
      return out
    }

    const selects: string[] = []
    for (const [i, source] of sources.entries()) {
      await progress(`downloading ${source.sourceKey}`)
      const paths = new Map<string, string>()
      for (const [key, file] of Object.entries(source.files)) {
        const to = join(work, `${i}-${file.file}`)
        if ('layer' in file)
          await downloadLayer(file, to, options.fetch ?? fetch, source.sourceKey)
        else
          await download(file.url, to, options.fetch ?? fetch, source.sourceKey)
        paths.set(key, to)
      }
      const city = join(work, `${i}.parquet`)
      const columns = Object.entries(set.columns ?? US_CITIES_INPUT_COLUMNS).filter(([c]) => c !== 'source_key')
      await duckdbExec(`INSTALL spatial; LOAD spatial; COPY (SELECT ${quoteSql(source.sourceKey)} AS source_key, ${columns.map(([c, type]) => `CAST(${c === 'street_alt' && !source.twoNames && !source.otherName ? 'NULL' : c} AS ${type}) AS ${c}`).join(', ')} FROM (${source.sql(name => paths.get(name)!)})) TO ${quoteSql(city)} (FORMAT PARQUET)`)
      const [counted] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM read_parquet(${quoteSql(city)}) WHERE lat IS NOT NULL AND lon IS NOT NULL`))
      if (Number(counted?.n ?? 0) < source.minRows)
        throw new SourceMappingError(`${source.sourceKey} gave ${Number(counted?.n ?? 0)} addresses, fewer than the ${source.minRows} expected; review its files and its mapping`)
      await progress(`${source.sourceKey}: ${Number(counted!.n)} addresses`)
      selects.push(source.capitals ? await recasedSql(city, join(work, `${i}-names.ndjson`), source) : source.otherName ? await otherNamesSql(city, join(work, `${i}-names.ndjson`), source.otherName) : `SELECT * FROM read_parquet(${quoteSql(city)})`)
    }
    await duckdbExec(`COPY (SELECT * FROM (${selects.join(' UNION ALL ')}) ORDER BY source_key, street, number, unit, source_id) TO ${quoteSql(part)} (FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { ${quoteSql(set.versionKey)}: ${quoteSql(version)}, ${quoteSql(set.listKey)}: ${quoteSql(listOf(sources))} })`)
    renameSync(part, out)
  }
  finally {
    rmSync(work, { recursive: true, force: true })
  }
  await kept?.keep(out)
  return out
}
