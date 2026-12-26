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
 * County`), where people and the register write the village (`Simcoe`), and
 * Nova Scotia names the community (`Cole Harbour`) where the post writes the
 * town (`Dartmouth`). Their rows name no place here, and take that of the
 * nearest house that does (app/Data/MissingPlaces.ts), so a street does not
 * come apart in two.
 */

import type { SourceRule } from './index'
import type { CityLayer, CitySet, PrepareUsCitiesOptions, UsCitySource } from './us-cities'
import { quoteSql } from '../Staging'
import { caseSql, layerRows, prepareCities, text, typeSql, US_CITIES_INPUT_COLUMNS } from './us-cities'

export const CA_CITIES_VERSION_KEY = 'mapshq.ca_cities.version'

/** As the US cities', with the other name of a street that has one in each language. */
export const CA_CITIES_INPUT_COLUMNS: Readonly<Record<string, string>> = { ...US_CITIES_INPUT_COLUMNS, street_alt: 'VARCHAR' }

const PEEL_POINTS: CityLayer = {
  layer: 'https://services6.arcgis.com/ONZht79c8QWuX759/arcgis/rest/services/Address_Points/FeatureServer/0',
  file: 'peel.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'STREETNUM', 'UNIT_IDENTIFIER', 'STREETNAME', 'STREETDIRECTION', 'STREETTYPE', 'MUNICIPALITY'],
}

/** Codes for a street's type that are not the US Postal Service's. */
const CA_TYPES: Readonly<Record<string, string>> = { 'CRT': 'Court', 'LANDNG': 'Landing', 'LKOUT': 'Lookout', 'ORCH': 'Orchard', 'PK': 'Park', 'PKY': 'Parkway', 'PROM': 'Promenade', 'SIDE RD': 'Sideroad', 'TERR': 'Terrace', 'TLINE': 'Townline' }
const SIDES = [['N', 'North'], ['S', 'South'], ['E', 'East'], ['W', 'West']] as const

/** A street's name, type and side as people write them. `50` of type `HWY` is Highway 50. */
function streetSql(name: string, type: string, side: string, own: Readonly<Record<string, string>> = {}): string {
  const written = caseSql(`upper(${text(side)})`, SIDES, text(side))
  return `CASE WHEN upper(trim(${type})) = 'HWY' AND regexp_matches(trim(${name}), '^\\d+[A-Za-z]?(\\+\\d+)?$') THEN concat_ws(' ', 'Highway', upper(trim(${name})), ${written})
      WHEN upper(trim(${type})) = 'HWY' AND regexp_matches(upper(${name}), 'HIGHWAY') THEN trim(${name})
      ELSE concat_ws(' ', ${text(name)}, ${typeSql(text(type), { ...CA_TYPES, ...own })}, ${written}) END`
}

/** Mississauga, Brampton and Caledon. `50 HWY` is Highway 50. */
const PEEL: UsCitySource = {
  sourceKey: 'ca/on/peel',
  slug: 'ca-on-peel',
  licenceRow: 'S70',
  files: { points: PEEL_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'ON' AS region, 'Peel' AS district, nullif(${text('MUNICIPALITY')}, 'Caledon') AS locality, CAST(NULL AS VARCHAR) AS postal_city, CAST(NULL AS VARCHAR) AS postcode,
    ${streetSql('STREETNAME', 'STREETTYPE', 'STREETDIRECTION')} AS street,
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

const NO_PLACE = 'CAST(NULL AS VARCHAR)'

const BARRIE_POINTS: CityLayer = {
  layer: 'https://gispublic.barrie.ca/arcgis/rest/services/Open_Data/AddressVW/MapServer/0',
  file: 'barrie.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'ADDRNUMBER', 'SSTRNAME', 'SSTRSUFF', 'SSTRDIR', 'UNITNUMBER', 'STATUS'],
}

/** Barrie. The register lacks 14% of its houses, most of them on whole streets built since. */
const BARRIE: UsCitySource = {
  sourceKey: 'ca/on/barrie',
  slug: 'ca-on-barrie',
  licenceRow: 'S72',
  files: { points: BARRIE_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'ON' AS region, 'Simcoe' AS district, 'Barrie' AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    ${streetSql('SSTRNAME', 'SSTRSUFF', 'SSTRDIR')} AS street, trim(ADDRNUMBER) AS number, ${text('UNITNUMBER')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), BARRIE_POINTS)}
  WHERE regexp_matches(trim(ADDRNUMBER), '^[1-9]') AND trim(SSTRNAME) <> '' AND STATUS = 'Current'`,
  capitals: true,
  minRows: 57_000,
}

const KINGSTON_POINTS: CityLayer = {
  layer: 'https://utility.arcgis.com/usrsvcs/servers/d76e1fe447e84cb1983c76e1cb9dadb4/rest/services/Planning/Civic_Address_Point_Public/FeatureServer/0',
  file: 'kingston.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'ADDRESS_NUMBER', 'ADDRESS_NUMBER_SUFFIX', 'STREET_BODY_NAME', 'STREET_TYPE_SUFFIX', 'DIRECTION_SUFFIX', 'UNIT', 'POSTAL_CODE'],
}

/** Kingston, with a postcode on 98% of its rows. It says `KINGSTON` for the villages the register names, Glenburnie and Elginburg. A suffix like `B500` is a building of an estate. */
const KINGSTON: UsCitySource = {
  sourceKey: 'ca/on/kingston',
  slug: 'ca-on-kingston',
  licenceRow: 'S73',
  files: { points: KINGSTON_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'ON' AS region, 'Frontenac' AS district, ${NO_PLACE} AS locality, ${NO_PLACE} AS postal_city, ${text('POSTAL_CODE')} AS postcode,
    ${streetSql('STREET_BODY_NAME', 'STREET_TYPE_SUFFIX', 'DIRECTION_SUFFIX', { CL: 'Circle' })} AS street,
    trim(ADDRESS_NUMBER) || CASE WHEN regexp_matches(trim(ADDRESS_NUMBER_SUFFIX), '^[A-Z]$') THEN trim(ADDRESS_NUMBER_SUFFIX) WHEN trim(ADDRESS_NUMBER_SUFFIX) = '1/2' THEN ' 1/2' ELSE '' END AS number,
    ${text('UNIT')} AS unit, lat, lon, 'unknown' AS placement
  FROM ${layerRows(path('points'), KINGSTON_POINTS)}
  WHERE regexp_matches(trim(ADDRESS_NUMBER), '^[1-9]') AND trim(STREET_BODY_NAME) <> ''`,
  capitals: true,
  minRows: 74_000,
}

const KAMLOOPS_POINTS: CityLayer = {
  layer: 'https://maps.kamloops.ca/arcgis/rest/services/OpenData/OpenDataAdminCad/MapServer/65',
  file: 'kamloops.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'STREETNO', 'NAME', 'NAMETYPE', 'SUFFIX', 'UNIT', 'ADDRESSSTATUS', 'PLACEMENTMETHOD'],
}

const KAMLOOPS: UsCitySource = {
  sourceKey: 'ca/bc/kamloops',
  slug: 'ca-bc-kamloops',
  licenceRow: 'S74',
  files: { points: KAMLOOPS_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'BC' AS region, 'Thompson-Nicola' AS district, ${NO_PLACE} AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    ${streetSql('NAME', 'NAMETYPE', 'SUFFIX')} AS street, trim(STREETNO) AS number, ${text('UNIT')} AS unit, lat, lon,
    ${caseSql('PLACEMENTMETHOD', [['STRUCTURE', 'rooftop'], ['PARCEL', 'parcel'], ['PROPERTY ACCESS', 'entrance']], quoteSql('unknown'))} AS placement
  FROM ${layerRows(path('points'), KAMLOOPS_POINTS)}
  WHERE regexp_matches(trim(STREETNO), '^[1-9]') AND trim(NAME) <> '' AND ADDRESSSTATUS = 'LIVE'`,
  capitals: true,
  minRows: 47_000,
}

const NANAIMO_POINTS: CityLayer = {
  layer: 'https://services1.arcgis.com/D2GiQOd2jzaj2Pzh/arcgis/rest/services/Address_Point/FeatureServer/0',
  file: 'nanaimo.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'AddNum_Pre', 'Add_Number', 'St_Name', 'St_PosTyp', 'St_PosDir', 'Placement', 'AddressStatus'],
}

/** Nanaimo writes a unit before the number, and shortens Captain. `PENDING` is a house that is not built yet. */
const NANAIMO: UsCitySource = {
  sourceKey: 'ca/bc/nanaimo',
  slug: 'ca-bc-nanaimo',
  licenceRow: 'S75',
  files: { points: NANAIMO_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'BC' AS region, 'Nanaimo' AS district, 'Nanaimo' AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    regexp_replace(${streetSql('St_Name', 'St_PosTyp', 'St_PosDir')}, '^Capt ', 'Captain ') AS street, trim(Add_Number) AS number, ${text('AddNum_Pre')} AS unit, lat, lon,
    ${caseSql('Placement', [['Structure', 'rooftop'], ['Parcel', 'parcel'], ['PropertyAccess', 'entrance']], quoteSql('unknown'))} AS placement
  FROM ${layerRows(path('points'), NANAIMO_POINTS)}
  WHERE regexp_matches(trim(Add_Number), '^[1-9]') AND trim(St_Name) <> '' AND AddressStatus <> 'PENDING'`,
  minRows: 34_000,
}

const PRINCE_GEORGE_POINTS: CityLayer = {
  layer: 'https://services2.arcgis.com/CnkB6jCzAsyli34z/arcgis/rest/services/OpenData_Address/FeatureServer/4',
  file: 'prince-george.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'AddrUnitID', 'AddrNumber', 'StrPrefix', 'StrName', 'StrType', 'StrSuffix', 'LifeCycleStatus'],
}

/** Prince George writes `N Ospika Blvd`; people and the register write Ospika Boulevard North. */
const PRINCE_GEORGE: UsCitySource = {
  sourceKey: 'ca/bc/prince-george',
  slug: 'ca-bc-prince-george',
  licenceRow: 'S76',
  files: { points: PRINCE_GEORGE_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'BC' AS region, 'Fraser-Fort George' AS district, 'Prince George' AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    regexp_replace(${streetSql('StrName', 'StrType', 'side')}, '^Hwy (\\d+)', 'Highway \\1') AS street, trim(AddrNumber) AS number, ${text('AddrUnitID')} AS unit, lat, lon, 'parcel' AS placement
  FROM (SELECT *, coalesce(${text('StrSuffix')}, ${text('StrPrefix')}) AS side FROM ${layerRows(path('points'), PRINCE_GEORGE_POINTS)})
  WHERE regexp_matches(trim(AddrNumber), '^[1-9]') AND trim(StrName) <> '' AND LifeCycleStatus = 'ACT'`,
  minRows: 28_000,
}

const ABBOTSFORD_POINTS: CityLayer = {
  layer: 'https://services8.arcgis.com/ZYlQy38aWlfDG1Qh/arcgis/rest/services/Address_pnts/FeatureServer/0',
  file: 'abbotsford.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'STREET_NUM', 'STREET_NAME', 'ADDRESSTYPE'],
}

/** Abbotsford keeps a street in one field, with short forms of its own; past Tenth Avenue the register has the bare number. */
const ABBOTSFORD: UsCitySource = {
  sourceKey: 'ca/bc/abbotsford',
  slug: 'ca-bc-abbotsford',
  licenceRow: 'S77',
  files: { points: ABBOTSFORD_POINTS },
  sql: path => `WITH named AS (
    SELECT *, ${[['\\bMTN\\b', 'MOUNTAIN'], ['^NO\\.(\\d)', 'NO. \\1'], ['^ABB ', 'ABBOTSFORD '], [' RD EXT$', ' ROAD EXTENSION'], ['^([1-9]\\d)(?:ST|ND|RD|TH) ', '\\1 ']].reduce((sql, [from, to]) => `regexp_replace(${sql}, '${from}', '${to}')`, 'upper(trim(STREET_NAME))')} AS written
    FROM ${layerRows(path('points'), ABBOTSFORD_POINTS)}
  ), parted AS (
    SELECT *, regexp_extract(written, '^(.+?) (RD|DR|AVE|ST|CR|CRES|PL|CT|HWY|LANE|BLVD|PARKWAY|CL|GR)(?: (E|W|N|S|EAST|WEST|NORTH|SOUTH))?$', ['name', 'type', 'side']) AS part FROM named
  )
  SELECT OBJECTID AS source_id, 'BC' AS region, 'Fraser Valley' AS district, ${NO_PLACE} AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    CASE WHEN part.type <> '' THEN ${streetSql('part.name', 'part.type', 'part.side', { CR: 'Crescent', CL: 'Close', GR: 'Green' })} ELSE written END AS street,
    trim(STREET_NUM) AS number, ${NO_PLACE} AS unit, lat, lon, 'unknown' AS placement
  FROM parted
  WHERE regexp_matches(trim(STREET_NUM), '^[1-9]') AND regexp_matches(written, '[A-Z]') AND NOT regexp_matches(written, 'N/A$|^INDIAN RESERVE') AND coalesce(ADDRESSTYPE, '') NOT IN ('VACANT', 'LAND', 'Cell Tower')`,
  capitals: true,
  minRows: 29_000,
}

const DURHAM_POINTS: CityLayer = {
  layer: 'https://maps.durham.ca/arcgis/rest/services/Open_Data/Durham_OpenData/MapServer/0',
  file: 'durham.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'CIVIC_NUM', 'CIVIC_SFX', 'UNIT_NUM', 'ROAD_NAME', 'ROAD_TYPE', 'ROAD_DIR', 'TOWN', 'POSTAL_CODE'],
}

/** The Region of Durham, with a postcode on 98% of its rows. Its hamlets (`Brooklin`, `Wilmot Creek`) are Whitby and Newcastle to the register. */
const DURHAM: UsCitySource = {
  sourceKey: 'ca/on/durham',
  slug: 'ca-on-durham',
  licenceRow: 'S78',
  files: { points: DURHAM_POINTS },
  sql: path => `SELECT OBJECTID AS source_id, 'ON' AS region, 'Durham' AS district, CASE WHEN TOWN IN ('Oshawa', 'Whitby', 'Ajax', 'Pickering', 'Bowmanville', 'Courtice') THEN TOWN END AS locality, ${NO_PLACE} AS postal_city, ${text('POSTAL_CODE')} AS postcode,
    regexp_replace(${streetSql('name', 'type', 'ROAD_DIR')}, '\\b(Concession|Regional) Rd (\\d)', '\\1 Road \\2') AS street,
    trim(CIVIC_NUM) || CASE WHEN regexp_matches(trim(CIVIC_SFX), '^[A-Z]$') THEN trim(CIVIC_SFX) WHEN trim(CIVIC_SFX) = '1/2' THEN ' 1/2' ELSE '' END AS number, ${text('UNIT_NUM')} AS unit, lat, lon, 'unknown' AS placement
  FROM (SELECT *, replace(ROAD_NAME, ' & ', '+') AS name, CASE ROAD_TYPE WHEN 'Highway' THEN 'HWY' WHEN 'Height' THEN 'Heights' ELSE ROAD_TYPE END AS type FROM ${layerRows(path('points'), DURHAM_POINTS)})
  WHERE regexp_matches(trim(CIVIC_NUM), '^[1-9]') AND trim(ROAD_NAME) <> ''`,
  minRows: 240_000,
}

/** Nova Scotia's civic address file. A lot without a building, a trail or a pump has a number there too. */
const NOVA_SCOTIA: UsCitySource = {
  sourceKey: 'ca/ns',
  slug: 'ca-ns-civic',
  licenceRow: 'S79',
  files: { points: { url: `https://data.novascotia.ca/resource/tntn-er5g.csv?${new URLSearchParams({ $select: 'pntid,civicnum,civsuffix,unit_num,add_loc,strprefix,strname,strsuffix,strdir,county,lat,long', $order: 'pntid', $limit: '1000000' })}`, file: 'nova-scotia.csv' } },
  sql: path => `SELECT concat_ws('-', pntid, ${text('unit_num')}) AS source_id, 'NS' AS region, county AS district, ${NO_PLACE} AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    CASE WHEN ${text('strprefix')} IS NOT NULL THEN concat_ws(' ', ${caseSql('strprefix', [['Allee', 'Allée'], ['Crois', 'Croissant'], ['Ruel', 'Ruelle']], 'strprefix')}, trim(strname))
      ELSE ${streetSql('strname', 'strsuffix', 'strdir', { WA: 'Way', PTWAY: 'Pathway', LNKWY: 'Linkway', CROSSNG: 'Crossing', CRSOVER: 'Crossover', DIVERS: 'Diversion', CNR: 'Corner', EXTEN: 'Extension' })} END AS street,
    trim(civicnum) || CASE WHEN regexp_matches(upper(trim(civsuffix)), '^[A-Z]$') THEN upper(trim(civsuffix)) WHEN trim(civsuffix) = '1/2' THEN ' 1/2' ELSE '' END AS number,
    ${text('unit_num')} AS unit, CAST(lat AS DOUBLE) AS lat, CAST(long AS DOUBLE) AS lon,
    CASE WHEN add_loc = 'Building Centroid' THEN 'rooftop' WHEN add_loc IN ('Building Entrance', 'Driveway Entrance') THEN 'entrance' ELSE 'unknown' END AS placement
  FROM read_csv(${quoteSql(path('points'))}, header = true, all_varchar = true)
  WHERE regexp_matches(trim(civicnum), '^[1-9]') AND trim(strname) <> '' AND add_loc NOT IN ('Vacant Lot', 'Utility', 'Trail Head', 'Fire Dept Water Source', 'Rail Crossing', 'Phone Booth', 'Tower')`,
  minRows: 460_000,
}

const NEW_BRUNSWICK_POINTS: CityLayer = {
  layer: 'https://geonb.snb.ca/arcgis/rest/services/GeoNB_DPS_Civic_Address/MapServer/0',
  file: 'new-brunswick.ndjson',
  id: 'OBJECTID',
  where: '1=1',
  fields: ['OBJECTID', 'CIVIC_NUM', 'NUM_SUFFIX', 'STREET', 'ST_TYPE_E', 'ST_TYPE_F', 'ST_DIR_E', 'ST_DIR_F', 'COMMUNITY', 'COUNTY', 'ADD_TYPE_E', 'STRUCT_E'],
}

/**
 * New Brunswick's civic address file. It gives each street a type in both
 * languages: a street has one name, in the language of the place (nine of ten
 * by this rule), and the other beside it, by which it finds the register's
 * (`joinSpellings`). `39 IÈME` is 39e.
 */
const NEW_BRUNSWICK: UsCitySource = {
  sourceKey: 'ca/nb',
  slug: 'ca-nb-civic',
  licenceRow: 'S80',
  files: { points: NEW_BRUNSWICK_POINTS },
  sql: path => `WITH named AS (
    SELECT *, regexp_replace(regexp_replace(regexp_replace(trim(STREET), '(\\d) ?I?[ÈE]ME\\b', '\\1E'), '\\b1 I?ER\\b', '1ER'), '\\s+', ' ', 'g') AS name,
      regexp_matches(trim(STREET), '^(OLD )?ROUTE \\d+[A-Z]?$') AS numbered
    FROM ${layerRows(path('points'), NEW_BRUNSWICK_POINTS)}
  ), both_names AS (
    SELECT *, concat_ws(' ', name, CASE WHEN NOT numbered THEN ${text('ST_TYPE_E')} END, ${text('ST_DIR_E')}) AS english,
      CASE WHEN NOT numbered THEN concat_ws(' ', CASE WHEN NOT regexp_matches(name, '^\\d') THEN ST_TYPE_F END, name, CASE WHEN regexp_matches(name, '^\\d') THEN ST_TYPE_F END, nullif(ST_DIR_F, 'Aucun')) END AS french,
      COUNTY IN ('Madawaska', 'Gloucester') OR COMMUNITY IN ('Dieppe', 'Memramcook', 'Cap-Pelé') OR regexp_matches(name, '(^|[ -])(DE|DES|DU|LA|LE|LES|AUX?|À)([ -]|$)|(^|[ -])[DL]''|^STE-|^SAINTE-|[ÉÈÊÀÂÔÎÇ]') AS is_french
    FROM named
  )
  SELECT OBJECTID AS source_id, 'NB' AS region, COUNTY AS district, CASE WHEN COMMUNITY LIKE 'DSL de Grand-Sault%' THEN 'Grand-Sault/Grand Falls' ELSE regexp_replace(regexp_replace(COMMUNITY, '^DSL de ', ''), ' ?, ?[A-Z].* Co(unty)?$', '') END AS locality, ${NO_PLACE} AS postal_city, ${NO_PLACE} AS postcode,
    CASE WHEN is_french AND french IS NOT NULL THEN french ELSE english END AS street, CASE WHEN is_french AND french IS NOT NULL THEN english ELSE french END AS street_alt,
    trim(CIVIC_NUM) || CASE WHEN regexp_matches(trim(NUM_SUFFIX), '^[A-Z]$') THEN trim(NUM_SUFFIX) WHEN trim(NUM_SUFFIX) IN ('1/2', '.5', '0.5') THEN ' 1/2' ELSE '' END AS number,
    ${NO_PLACE} AS unit, lat, lon, ${caseSql('ADD_TYPE_E', [['Parcel', 'parcel'], ['Driveway', 'entrance']], quoteSql('unknown'))} AS placement
  FROM both_names
  WHERE regexp_matches(trim(CIVIC_NUM), '^[1-9]') AND regexp_matches(name, '^[^#]') AND coalesce(STRUCT_E, '') NOT IN ('Tower Site', 'Pay Phone/Phone Booth', 'Intersection', 'Boundary', 'End of Designation')`,
  capitals: true,
  twoNames: true,
  languages: ['fr', 'en'],
  minRows: 355_000,
}

export const CA_CITY_SOURCES: readonly UsCitySource[] = [PEEL, NORFOLK, BARRIE, KINGSTON, KAMLOOPS, NANAIMO, PRINCE_GEORGE, ABBOTSFORD, DURHAM, NOVA_SCOTIA, NEW_BRUNSWICK]

const CA_CITY_SET: CitySet = { mapping: 'ca-cities', label: 'Canadian', setting: 'MAPS_CA_CITIES_VERSION', versionKey: CA_CITIES_VERSION_KEY, listKey: 'mapshq.ca_cities.sources', sources: CA_CITY_SOURCES, columns: CA_CITIES_INPUT_COLUMNS }

export const caCityRules = (sources: readonly UsCitySource[] = CA_CITY_SOURCES): SourceRule[] => sources.map(s => ({ pattern: s.sourceKey, slug: s.slug }))

export const prepareCaCities = (options: PrepareUsCitiesOptions): Promise<string> => prepareCities(CA_CITY_SET, options)
