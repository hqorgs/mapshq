/**
 * Northern Ireland's streets (#379), licence row S84.
 *
 * OS Open Names (#26) ends at the sea: Great Britain only. Ordnance Survey of
 * Northern Ireland, a part of Land & Property Services, publishes its own
 * street gazetteer: 25,643 streets with their official number (USRN) and a
 * point in Irish Grid, in capitals, without a town or a postcode.
 *
 * The town is the settlement the point lies in, by the outlines of the
 * statistics agency (NISRA, Settlement Development Limits 2015): 527 of them,
 * from Belfast to places of 50 people. A quarter of the streets lie outside
 * all, and take the nearest. People there write the post town, so a street is
 * found by the nearest town of some size as well. Of the streets whose town the
 * food hygiene register writes, 85% inside a settlement and 75% outside get
 * it this way; most of the others name only a county or a townland there.
 *
 * Postcodes stay away: Northern Ireland's need a licence of their own (S39).
 */

import type { SourceRule } from './index'
import type { CitySet, PrepareUsCitiesOptions, UsCitySource } from './us-cities'
import { quoteSql } from '../Staging'
import { prepareCities } from './us-cities'

export const NI_STREETS_VERSION_KEY = 'mapshq.ni_streets.version'

/**
 * Settlements whose outline is not named the way people write the town: the
 * name to show, and one the street is found by. Four of them are Belfast
 * beyond its old city limits; only Newtownabbey is written on its own.
 */
const WRITTEN: Readonly<Record<string, { town: string, also?: string }>> = {
  'BELFAST CITY': { town: 'Belfast' },
  'METROPOLITAN CASTLEREAGH': { town: 'Belfast', also: 'Castlereagh' },
  'METROPOLITAN LISBURN': { town: 'Belfast', also: 'Dunmurry' },
  'METROPOLITAN NORTH DOWN': { town: 'Belfast', also: 'Holywood' },
  'METROPOLITAN NEWTOWNABBEY': { town: 'Newtownabbey', also: 'Belfast' },
  'DERRY CITY': { town: 'Derry', also: 'Londonderry' },
  'LISBURN CITY': { town: 'Lisburn' },
  'OMAGH TOWN': { town: 'Omagh' },
  'HILLSBOROUGH AND CULCAVY': { town: 'Hillsborough' },
  'WARRENPOINT / BURREN': { town: 'Warrenpoint', also: 'Burren' },
  'CREGGAN-CRANFIELD': { town: 'Creggan-Cranfield' },
}

/** One outline holds the three towns that grew together: a street is in the nearest, and the post calls them all Craigavon. */
const CRAIGAVON = 'CRAIGAVON URBAN AREA including AGHACOMMON'
const CRAIGAVON_TOWNS = [
  { town: 'Portadown', lat: 54.4236, lon: -6.4439 },
  { town: 'Craigavon', lat: 54.4471, lon: -6.387 },
  { town: 'Lurgan', lat: 54.4642, lon: -6.3347 },
] as const

/** NISRA's size bands, from A (Belfast) to H (under 1,000 people): F and up have 2,500 or more. */
const SMALLEST_POST_TOWN = 'F'

const SETTLEMENT_COLUMNS = `{features: 'STRUCT(properties STRUCT("Name" VARCHAR, "Band" VARCHAR), geometry JSON)[]'}`
/** `HELEN'S BAY` as `Helen's Bay`, and `MILLTOWN (BENBURB)` without the note that tells it from the others. */
const TOWN = `array_to_string(list_transform(string_split(lower(regexp_replace(name, ' \\(.*\\)$', '')), ' '), lambda w: upper(w[1]) || w[2:]), ' ')`
const byName = (key: 'town' | 'also'): string => Object.entries(WRITTEN).flatMap(([name, written]) => written[key] ? [`WHEN ${quoteSql(name)} THEN ${quoteSql(written[key])}`] : []).join(' ')

const NORTHERN_IRELAND: UsCitySource = {
  sourceKey: 'gb/ni',
  slug: 'osni-gb-streetnames',
  licenceRow: 'S84',
  files: {
    streets: { url: 'https://admin.opendatani.gov.uk/dataset/8b3953f1-da42-4d98-b2b9-311e7c9c8075/resource/84b246cf-acf0-4313-b6dc-5995f8e3f122/download/osni_open_data_-_gazetteer_-_streetnames.csv', file: 'streets.csv' },
    settlements: { url: 'https://admin.opendatani.gov.uk/dataset/e3757f15-4833-496f-882a-8968c98f3cb4/resource/a1daf6e3-83da-4729-b444-84c7cfca18cc/download/settlements-2015.json', file: 'settlements.json' },
  },
  // Numbered roads are left out, as in Great Britain's file, and a name whose accented letter the publisher lost.
  sql: path => `WITH settlements AS (
    SELECT name, band, geom, CASE name ${byName('town')} ELSE ${TOWN} END AS town, CASE name ${byName('also')} END AS also
    FROM (SELECT f.properties."Name" AS name, f.properties."Band" AS band, ST_GeomFromGeoJSON(f.geometry) AS geom
      FROM (SELECT unnest(features) AS f FROM read_json(${quoteSql(path('settlements'))}, columns = ${SETTLEMENT_COLUMNS}, maximum_object_size = 100000000)))
  ), streets AS (
    SELECT USRN AS id, trim(regexp_replace(STREETNAME, '\\s+', ' ', 'g')) AS street, geom, ST_Transform(geom, 'EPSG:29902', 'EPSG:4326', true) AS p
    FROM (SELECT *, ST_Point(CAST(X AS DOUBLE), CAST(Y AS DOUBLE)) AS geom FROM read_csv(${quoteSql(path('streets'))}, header = true, all_varchar = true))
    WHERE trim(STREETNAME) <> '' AND NOT regexp_matches(STREETNAME, '^[ABM]\\d+$|\\?')
  ), near AS (
    SELECT streets.id, arg_min({'name': name, 'town': town, 'also': also}, (ST_Distance(settlements.geom, streets.geom), name)) AS here,
      arg_min(CASE name WHEN 'DERRY CITY' THEN 'Derry / Londonderry' WHEN ${quoteSql(CRAIGAVON)} THEN 'Craigavon' ELSE town END, (ST_Distance(settlements.geom, streets.geom), name)) FILTER (WHERE band <= ${quoteSql(SMALLEST_POST_TOWN)}) AS post
    FROM streets, settlements GROUP BY streets.id
  ), placed AS (
    SELECT streets.*, ST_Y(p) AS lat, ST_X(p) AS lon, near.here, near.post, near.here.name = ${quoteSql(CRAIGAVON)} AS craigavon,
      (SELECT arg_min(t.town, power(ST_Y(p) - t.lat, 2) + power((ST_X(p) - t.lon) * cos(radians(t.lat)), 2)) FROM (VALUES ${CRAIGAVON_TOWNS.map(t => `(${quoteSql(t.town)}, ${t.lat}, ${t.lon})`).join(', ')}) t(town, lat, lon)) AS grown
    FROM streets JOIN near USING (id)
  )
  SELECT id AS source_id, 'Northern Ireland' AS region, NULL AS district,
    CASE WHEN craigavon THEN grown ELSE here.town END AS locality,
    CASE WHEN craigavon THEN 'Craigavon' WHEN here.also IS NOT NULL THEN here.also ELSE post END AS postal_city,
    NULL AS postcode, street, NULL AS number, NULL AS unit, lat, lon, 'unknown' AS placement
  FROM placed`,
  capitals: true,
  minRows: 24_000,
}

export const NI_STREET_SOURCES: readonly UsCitySource[] = [NORTHERN_IRELAND]

const NI_STREET_SET: CitySet = { mapping: 'ni-streets', label: 'Northern Irish', setting: 'MAPS_NI_STREETS_VERSION', versionKey: NI_STREETS_VERSION_KEY, listKey: 'mapshq.ni_streets.sources', sources: NI_STREET_SOURCES }

export const niStreetRules = (): SourceRule[] => NI_STREET_SOURCES.map(s => ({ pattern: s.sourceKey, slug: s.slug }))

export const prepareNiStreets = (options: PrepareUsCitiesOptions): Promise<string> => prepareCities(NI_STREET_SET, options)
