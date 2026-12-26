/**
 * Address files Canadian municipalities publish themselves (#331).
 *
 * Statistics Canada's register, which Overture carries, lacks houses: against
 * the Region of Peel's own file, live release 2026-12-13.2 has 94% of
 * Mississauga's, 92% of Brampton's and 69% of Caledon's, and whole streets
 * among them. The files are read as the US cities' are (`us-cities.ts`): one
 * statement and one licence row each, kept as a snapshot.
 *
 * A municipality of villages registers itself for every house (`Norfolk
 * County`), where people and the register write the village (`Simcoe`). Its
 * rows name no place here, and take that of the nearest house that does
 * (app/Data/MissingPlaces.ts), so a street does not come apart in two.
 */

import type { SourceRule } from './index'
import type { CityLayer, CitySet, PrepareUsCitiesOptions, UsCitySource } from './us-cities'
import { layerRows, prepareCities, text, typeSql } from './us-cities'

export const CA_CITIES_VERSION_KEY = 'mapshq.ca_cities.version'

const PEEL_POINTS: CityLayer = {
  layer: 'https://services6.arcgis.com/ONZht79c8QWuX759/arcgis/rest/services/Address_Points/FeatureServer/0',
  file: 'peel.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'STREETNUM', 'UNIT_IDENTIFIER', 'STREETNAME', 'STREETDIRECTION', 'STREETTYPE', 'MUNICIPALITY'],
}

/** Peel's codes for a street's type that are not the US Postal Service's. */
const PEEL_TYPES: Readonly<Record<string, string>> = { 'CRT': 'Court', 'LANDNG': 'Landing', 'LKOUT': 'Lookout', 'ORCH': 'Orchard', 'PK': 'Park', 'PROM': 'Promenade', 'SIDE RD': 'Sideroad', 'TERR': 'Terrace', 'TLINE': 'Townline' }
const compass = (column: string): string => `CASE ${text(column)} WHEN 'N' THEN 'North' WHEN 'S' THEN 'South' WHEN 'E' THEN 'East' WHEN 'W' THEN 'West' END`

/** Mississauga, Brampton and Caledon. `50 HWY` is Highway 50. */
const PEEL: UsCitySource = {
  sourceKey: 'ca/on/peel',
  slug: 'ca-on-peel',
  licenceRow: 'S70',
  files: { points: PEEL_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'ON' AS region, 'Peel' AS district, nullif(${text('MUNICIPALITY')}, 'Caledon') AS locality, CAST(NULL AS VARCHAR) AS postal_city, CAST(NULL AS VARCHAR) AS postcode,
    CASE WHEN trim(STREETTYPE) = 'HWY' AND regexp_matches(trim(STREETNAME), '^\\d+$') THEN concat_ws(' ', 'Highway', trim(STREETNAME), ${compass('STREETDIRECTION')})
      WHEN trim(STREETTYPE) = 'HWY' AND regexp_matches(trim(STREETNAME), 'HIGHWAY') THEN trim(STREETNAME)
      ELSE concat_ws(' ', ${text('STREETNAME')}, ${typeSql(text('STREETTYPE'), PEEL_TYPES)}, ${compass('STREETDIRECTION')}) END AS street,
    trim(STREETNUM) AS number, ${text('UNIT_IDENTIFIER')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), PEEL_POINTS)}
  WHERE regexp_matches(trim(STREETNUM), '^[1-9]') AND trim(STREETNAME) <> ''`,
  capitals: true,
  minRows: 480_000,
}

const NORFOLK_POINTS: CityLayer = {
  layer: 'https://services1.arcgis.com/mSGV2hCLXHNsfQqK/arcgis/rest/services/Civic_Addresses/FeatureServer/0',
  file: 'norfolk.ndjson',
  id: 'FID',
  where: '1=1',
  fields: ['FID', 'NUMBER_', 'ROAD_NAME', 'UnitNumber', 'TYPE'],
}

/** Norfolk County: Simcoe, Port Dover, Delhi, Waterford. It numbers campsites, boathouses and hydrants too; its `STR` and `ENR` roads are named after the old survey. */
const NORFOLK: UsCitySource = {
  sourceKey: 'ca/on/norfolk',
  slug: 'ca-on-norfolk',
  licenceRow: 'S71',
  files: { points: NORFOLK_POINTS },
  sql: path => `SELECT FID AS source_id, 'ON' AS region, 'Norfolk County' AS district, CAST(NULL AS VARCHAR) AS locality, CAST(NULL AS VARCHAR) AS postal_city, CAST(NULL AS VARCHAR) AS postcode,
    upper(regexp_replace(trim(ROAD_NAME), '\\s+', ' ', 'g')) AS street, trim(NUMBER_) AS number, ${text('UnitNumber')} AS unit, lat, lon, 'entrance' AS placement
  FROM ${layerRows(path('points'), NORFOLK_POINTS)}
  WHERE regexp_matches(trim(NUMBER_), '^[1-9]') AND trim(ROAD_NAME) <> '' AND NOT regexp_matches(coalesce(TYPE, ''), '^(CAMPSITE|BOATHOUSE|DRY HYDRANT|BEACH|UTILITY)')`,
  capitals: true,
  codes: ['STR', 'ENR', 'NTR'],
  minRows: 32_000,
}

export const CA_CITY_SOURCES: readonly UsCitySource[] = [PEEL, NORFOLK]

const CA_CITY_SET: CitySet = { mapping: 'ca-cities', label: 'Canadian', setting: 'MAPS_CA_CITIES_VERSION', versionKey: CA_CITIES_VERSION_KEY, listKey: 'mapshq.ca_cities.sources', sources: CA_CITY_SOURCES }

export const caCityRules = (sources: readonly UsCitySource[] = CA_CITY_SOURCES): SourceRule[] => sources.map(s => ({ pattern: s.sourceKey, slug: s.slug }))

export const prepareCaCities = (options: PrepareUsCitiesOptions): Promise<string> => prepareCities(CA_CITY_SET, options)
