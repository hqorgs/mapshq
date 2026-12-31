/**
 * Street clustering (#34): conflated addresses into Tier 1 street
 * documents, plus the Tier 2 staging rows keyed by the same ids.
 *
 *   <build>/cluster/country=<CC>/streets.jsonl.zst   documents, sorted by id
 *   <build>/cluster/country=<CC>/split-keys.parquet  ids of split streets (collision check)
 *   <build>/cluster/country=<CC>/report.json
 *   <build>/addresses/country=<CC>.parquet          Tier 2 input (StagedAddressRow)
 *   <build>/addresses/country=<CC>.streets.parquet  the points of street-only rows, by document id
 *   <build>/streets/streets-<shard>.jsonl.zst       the emitted shards, see `emitShards`
 *
 * One document per street key (`country|region|locality|street`). A key
 * whose points fall into clusters more than about `SPLIT_KM` apart becomes
 * one document per cluster: points are binned into a grid of `SPLIT_KM`
 * cells, occupied cells that touch (at a corner too) form a cluster,
 * so two clusters always have at least one empty cell between them. The
 * largest cluster takes the street id; every other cluster takes the id of
 * `key#cx:cy`, its lowest cell. Once a release has been published, each
 * cluster keeps the id that release gave it (`clusterIds`, #263): which
 * cluster is the largest, or where it begins, may change with new data, and an
 * id somebody saved must not move to another street of the same name.
 *
 * Addresses without a street name (villages addressed by house number
 * only) have an empty street part; their document is named after the
 * locality, so the village is findable by its name.
 *
 * Streets without address points come from street sources (OS Open Names,
 * #26): their rows carry no number, so a street with nothing else gets
 * `n_addr: 0` and no Tier 2 rows, and a street that also has addresses
 * gains the source's other-language names (`street_alt`) for search.
 *
 * Memory. The per-document lists and modes are aggregates whose state
 * DuckDB keeps in memory and cannot spill, a few kilobytes a document; a
 * country's documents are therefore aggregated in passes over ranges of
 * document id (`documentPasses`), each small enough for the process's
 * memory limit. Ids are hashes spread evenly over 0..2^63, and the ranges
 * are read in order, so the documents still come out sorted by id.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import type { StreetImportDocument } from './StreetDocument'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from '../Search/normalize'
import { streetDocumentProblems } from './StreetDocument'
import { canonicalStreet, inCityBox, placeNameForms, withoutOpeningType } from '../Search/CountryProfile'
import { displayCase } from '../Search/displayCase'
import { canadianRoadForms } from '../Search/canadianRoads'
import { europeanRoadForms } from '../Search/europeanRoads'
import { numberedRoadForms } from '../Search/numberedRoads'
import { numberedForms, writtenNumber } from '../Search/numberedStreets'
import { possessiveForms } from '../Search/possessiveStreets'
import { princelyForms } from '../Search/princelyStreets'
import { profileFor } from '../Search/profiles'
import { streetSpellings } from '../Search/streetSpellings'
import { conflatedFile, streetKeysFile } from './Conflation'
import { readBrackets } from './BracketedParts'
import { duckdbExec, duckdbRows } from './duckdb'
import type { KnownStreets } from './KnownStreets'
import type { LocalityPopulations } from './Populations'
import type { Extent, PreviousStreetIds } from './PreviousStreets'
import type { RoadExtents } from './sources/os-open-names'
import type { StreetNames } from './StreetNames'
import { frenchStreet } from './FrenchNames'
import { germanStreet, swissStreet } from './GermanNames'
import { greekStreet } from './GreekNames'
import { portugueseStreet } from './PortugueseNames'
import { IMPORTANCE_VERSION, streetImportance } from './Importance'
import { streetMunicipalitiesFile } from './LocalityTable'
import { extractStreetLanguageNames, mergeBilingualStreets } from './Multilingual'
import { coarsePostcode, compactPostcode } from './PostcodePatterns'
import { boroughsAt, knownTown, shownTown } from './PostTowns'
import { assertCountry, meanSql, quoteSql, sha256File } from './Staging'
import { fullestSpelling, writesTwoWays } from './SmallWords'
import { typedSpelling, withoutVowelMarks } from './UsStreetNames'
import { accentedStreet } from './StreetAccents'
import { roadCodes } from './RoadCodes'
import { bulgarianKindOnce, greekKindWrittenOut, kindOnce, kindWrittenOut, openingOnce } from './StreetKinds'
import { StreetIdCollisionError, streetIdOfKey, StreetIdRegistry } from './StreetKey'
import { partNamesAt } from './Territories'
import { wordsInFull } from './WordsInFull'
import { freshWriter } from './sink'
import { EXTENTS_SOURCE } from './sources/os-open-names'

/** Puts back what a register leaves out of its street names, by country. */
const AS_WRITTEN: Readonly<Record<string, (street: string, postcode?: string | null) => string>> = {
  ES: (street, postcode) => wordsInFull(street, 'ES', postcode),
  MX: street => wordsInFull(kindOnce(street), 'MX'),
  IT: street => wordsInFull(kindOnce(street), 'IT'),
  BG: bulgarianKindOnce,
  GR: street => greekKindWrittenOut(greekStreet(street)),
  CY: street => greekKindWrittenOut(greekStreet(street)),
  PT: street => portugueseStreet(openingOnce(wordsInFull(street, 'PT'))),
  FR: street => frenchStreet(openingOnce(street)),
  RO: street => kindOnce(wordsInFull(street, 'RO')),
  DE: germanStreet,
  AT: germanStreet,
  CH: swissStreet,
  LI: swissStreet,
  ...Object.fromEntries(['CZ', 'HR', 'SI', 'SK'].map(country => [country, (street: string) => kindWrittenOut(street, country)])),
}

/** Bump when documents or the Tier 2 input change for the same conflated input (7: other-language street names from `street_alt`, #26; 8: a street without a city shows its municipality, #22; 9: names half in capitals are recased, #236; 10: a numbered street has every spelling of its number, #239; 11: Czech and Slovak two-part house numbers, #241; 12: a street in one of a city's districts names the city, and Serbian names in capitals with a small `j` are recased, #242; 13: a Serbian street after a prince has both its names, #243; 14: Estonian and Lithuanian towns have the name people write, #246; 15: so do Paris, Lyon, Marseille and Berlin, #252; 16: two streets that cross are no longer merged for being named in two languages, #254; 17: streets in Brussels, the Helsinki region and South Tyrol have their names in both languages, #257; 18: a street in a London borough names London, #268; 19: a north-south street far from longitude 0 is no longer cut at each row of the grid, #272, streets no address names are listed beside the addresses, #270, St Charles is not also Street Charles, #266, and a street's importance counts the people of its town, not of the city its district is called after, #274; 20: a street registered as `ulica Marszałkowska` is named without its `ulica`, as other cities register theirs, #287; 21: a US street is not in a town called after its county, #290; 22: a street in Cancún and other Mexican cities is not shown under its municipality, #299, and `Plz` is Plaza in the United States; 23: a US street registered as `Xing` is also under Crossing, #301; 24: a US town is shown without its legal title, #304; 25: a US street in a county, township or borough is shown with its post town, #314, and German, Austrian and four other countries' towns without the register's additions, #316, and `CHURCH Street` and `Rue Simone VEIL` in normal case, #318; 26: a street in a former town of Toronto, Ottawa, Hamilton, Halifax, Sudbury, Chatham-Kent or Kawartha Lakes names that city, #324; 27: `P.le`, `C.da`, `Rbla.` and other short forms are stored as the full word, #329; 28: a Norwegian or Slovenian street is shown with its post office, #344; 29: `Mission Bl` is found as Mission Blvd too, #349, a US highway or county, township, private or forest road under each way its number is written, #362, #368, and streets in all of Finland's bilingual towns have both names, #364; 30: a word behind a dot is one of its own and a name without capitals gets them, #375, and a town is found without its apostrophe, #374; 31: a street with a part of town in brackets is found by its name alone, #378; 32: farm roads, and state roads under the state's full name, have their short forms, #384, and Greek names their accents, #386; 33: a street is found by the other names its businesses write, #391; 34: a Canadian highway, range road or concession under each way it is written, #399; 35: a street after a person by the short and the full name, #402; 36: a Spanish, French, Italian, Portuguese or Romanian road, and an American one named by its number alone, under each way it is written, a street with a village behind a comma by its name alone, and Vilvoorde's with the first name in front, #405; 37: London streets in the eight London postcode areas are shown in London while keeping their suburb and borough searchable, #412; 39: initials with dots stay in capitals, #375; 40: a street written with and without its small words has both names, #418; 41: a street of Réunion or Åland is found by the island's name, #419; 42: German streets are shown with their type written out, #432; 43: a street of New York City is found by its borough, #236; 44: a street whose name is written with other breaks between its words has both spellings, #456; 45: French streets are shown with their words written out, #464; 46: the kind of a street written out, #469; 47: a small word behind a dot is one of its own, and initials with dots are all capitals, #375, and a street word given twice is shown once, #430; 48: Spanish, Mexican, Italian and Portuguese streets are shown with their words written out, #472, forest districts of Germany too, #432, and road codes in capitals, #475; 49: Catalan's l·l has its own dot, #375; 50: more words with a dot inside are written out, #375; 51: an American street is shown with its type where one source has it, #480; 52: a Greek street is shown as an avenue only where a twentieth of its houses say so, #473; 53: a French one without its village, #481; 54: a Spanish one with its kind, once, #482; 55: a street is shown with its words in full where a register has them, #482; 56: an American street with a mark between vowels is found without it, #485). */
export const CLUSTERING_VERSION = 56

/** Clusters of one street name farther apart than about this are separate documents. */
export const SPLIT_KM = 1.5

/** Regional shards of the Tier 1 import (four to eight, #34, #406). Every launch country is in exactly one. */
export const SHARDS: Readonly<Record<string, readonly string[]>> = {
  'na-us': ['US'],
  'na-other': ['CA', 'MX', 'GL'],
  'eu-west': ['FR', 'BE', 'NL', 'LU', 'ES', 'PT', 'GB', 'IE'],
  'eu-central': ['DE', 'AT', 'CH', 'LI', 'CZ', 'SK', 'PL', 'HU'],
  'eu-north': ['DK', 'NO', 'SE', 'FI', 'IS', 'FO', 'EE', 'LV', 'LT'],
  'eu-south': ['IT', 'SI', 'HR', 'RS', 'GR', 'RO', 'BG', 'CY', 'MT'],
  'ap-sea': ['PH'],
}

export function shardOf(country: string): string {
  const shard = Object.entries(SHARDS).find(([, cs]) => cs.includes(country))?.[0]
  if (!shard)
    throw new Error(`Country ${country} is in no shard; add it to SHARDS in app/Data/Clustering.ts`)
  return shard
}

export const clusterDir = (buildDir: string, country: string): string => join(buildDir, 'cluster', `country=${assertCountry(country)}`)
export const countryDocsFile = (buildDir: string, country: string): string => join(clusterDir(buildDir, country), 'streets.jsonl.zst')
export const splitKeysFile = (buildDir: string, country: string): string => join(clusterDir(buildDir, country), 'split-keys.parquet')
export const clusterReportFile = (buildDir: string, country: string): string => join(clusterDir(buildDir, country), 'report.json')
export const tier2InputFile = (buildDir: string, country: string): string => join(buildDir, 'addresses', `country=${assertCountry(country)}.parquet`)
/** The points of the streets no address names, by document id: what a street source staged without a number (#26, #270). */
export const streetOnlyFile = (buildDir: string, country: string): string => join(buildDir, 'addresses', `country=${assertCountry(country)}.streets.parquet`)
export const shardFile = (buildDir: string, shard: string): string => join(buildDir, 'streets', `streets-${shard}.jsonl.zst`)

/**
 * Most documents, and most address rows, one documents pass aggregates.
 * Great Britain's 864k street-only documents in one pass need over 2 GB.
 */
export const DOCUMENTS_PER_PASS = 150_000
export const ROWS_PER_PASS = 2_000_000

/** A half-open range of document ids; `to: null` runs to the largest id. */
export interface DocumentRange { from: bigint, to: bigint | null }

const ID_SPACE = 2n ** 63n

/** The ascending id ranges that cover every document id in passes of at most about `DOCUMENTS_PER_PASS` documents and `ROWS_PER_PASS` rows. */
export function documentPasses(documents: number, rows: number): DocumentRange[] {
  const passes = Math.max(1, Math.ceil(documents / DOCUMENTS_PER_PASS), Math.ceil(rows / ROWS_PER_PASS))
  if (passes === 1) return [{ from: 0n, to: null }]
  const step = ID_SPACE / BigInt(passes)
  return Array.from({ length: passes }, (_, i) => ({ from: step * BigInt(i), to: i === passes - 1 ? null : step * BigInt(i + 1) }))
}

/** Grid cell of a point, as DuckDB expressions (constant cosine factor per latitude row band). */
const CELL_DEG = SPLIT_KM / 111.32
const cellY = (lat = 'lat'): string => `CAST(floor(${lat} / ${CELL_DEG}) AS INTEGER)`
const cellX = (lat = 'lat', lon = 'lon'): string => `CAST(floor(${lon} * cos(radians((${cellY(lat)} + 0.5) * ${CELL_DEG})) / ${CELL_DEG}) AS INTEGER)`

/** Occupied cells per street, with the street's key. */
export function cellsSql(conflated: string, keys: string): string {
  return `SELECT CAST(c.street_id AS VARCHAR) AS id, any_value(k.street_key) AS key, ${cellX('c.lat', 'c.lon')} AS cx, ${cellY('c.lat')} AS cy, count(*) AS n
FROM read_parquet(${quoteSql(conflated)}) c
JOIN read_parquet(${quoteSql(keys)}) k ON k.street_id = c.street_id
WHERE NOT c.duplicate
GROUP BY c.street_id, cx, cy
ORDER BY c.street_id, cx, cy`
}

export interface Cell { cx: number, cy: number, n: number }

/** Share of a cell two cells of neighbouring rows may lie apart and still touch: rows of different widths never meet at a corner exactly. */
const TOUCH_SLACK = 0.25

/** A cell's width in degrees of longitude: each row is as wide as its latitude needs. */
const cellLng = (cy: number): number => CELL_DEG / Math.cos((cy + 0.5) * CELL_DEG * Math.PI / 180)

/**
 * The cells of row `to` that touch the cell `cx` of row `from`, first and last.
 * Rows differ in width, so far from longitude 0 a cell lies more than one
 * column from the one above it: 1.6 columns in Seattle (#272).
 */
function touchingColumns(cx: number, from: number, to: number): [number, number] {
  if (from === to)
    return [cx - 1, cx + 1]
  const scale = cellLng(from) / cellLng(to)
  return [Math.ceil(cx * scale - TOUCH_SLACK) - 1, Math.floor((cx + 1) * scale + TOUCH_SLACK)]
}

/** Clusters of touching cells (sides and corners), largest first, ties by lowest cell. */
export function clusterCells(cells: readonly Cell[]): Cell[][] {
  const index = new Map(cells.map((c, i) => [`${c.cx}:${c.cy}`, i]))
  const parent = cells.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]! }
    return i
  }
  for (const [i, c] of cells.entries()) {
    for (let cy = c.cy - 1; cy <= c.cy + 1; cy++) {
      const [first, last] = touchingColumns(c.cx, c.cy, cy)
      for (let cx = first; cx <= last; cx++) {
        const j = index.get(`${cx}:${cy}`)
        if (j !== undefined) parent[find(i)] = find(j)
      }
    }
  }
  const groups = new Map<number, Cell[]>()
  for (const [i, c] of cells.entries()) {
    const r = find(i)
    const g = groups.get(r) ?? []
    g.push(c)
    groups.set(r, g)
  }
  const lowest = (g: Cell[]): Cell => g.reduce((a, b) => (b.cx < a.cx || (b.cx === a.cx && b.cy < a.cy)) ? b : a)
  const size = (g: Cell[]): number => g.reduce((s, c) => s + c.n, 0)
  return [...groups.values()].sort((a, b) => size(b) - size(a) || lowest(a).cx - lowest(b).cx || lowest(a).cy - lowest(b).cy).map(g => g.sort((a, b) => a.cx - b.cx || a.cy - b.cy))
}

/** The key of a split cluster: the street key and the cluster's lowest cell. */
export function splitKey(streetKey: string, cluster: readonly Cell[]): string {
  return `${streetKey}#${cluster[0]!.cx}:${cluster[0]!.cy}`
}

/** How many of a cluster's points lie in cells the extent touches. */
function pointsWithin(cluster: readonly Cell[], extent: Extent): number {
  let points = 0
  for (const c of cluster) {
    const south = c.cy * CELL_DEG
    const lngDeg = cellLng(c.cy)
    const west = c.cx * lngDeg
    if (south <= extent[3] && south + CELL_DEG >= extent[1] && west <= extent[2] && west + lngDeg >= extent[0])
      points += c.n
  }
  return points
}

/**
 * The key whose hash is each cluster's id, in the clusters' order: the street
 * key itself for at most one of them, `key#cx:cy` for the others.
 *
 * Without a previous release the largest cluster has the street key. With one
 * (#263):
 *
 * 1. A cluster over the cell a previous id was made from keeps that id.
 * 2. The street's own id stays where the previous release had it: with the
 *    cluster that has the most points there. A cluster that kept an id by the
 *    first rule gets it only when no other is there and it lies mostly inside,
 *    as when two streets grew into one.
 * 3. An own id that is new goes to the largest cluster still without one. One
 *    that left the data does not come back, since it would be another street.
 * 4. The rest get the id of their lowest cell. Clusters share no cell, so no
 *    two can ask for the same one.
 */
export function clusterIds(streetKey: string, clusters: readonly (readonly Cell[])[], previous?: PreviousStreetIds): string[] {
  if (!previous)
    return clusters.map((cluster, i) => i === 0 ? streetKey : splitKey(streetKey, cluster))
  const streetId = streetIdOfKey(streetKey)
  const extent = previous.extent(streetId)
  // The common street by far: one cluster, where it was. No cell needs hashing.
  if (clusters.length === 1 && extent && pointsWithin(clusters[0]!, extent) > 0)
    return [streetKey]

  const kept = clusters.map(cluster => cluster.map(cell => splitKey(streetKey, [cell])).find(key => previous.extent(streetIdOfKey(key)) !== undefined))
  let own = -1
  if (extent) {
    const points = clusters.map(cluster => pointsWithin(cluster, extent))
    const most = (candidates: number[]): number => candidates.reduce((best, i) => best < 0 || points[i]! > points[best]! ? i : best, -1)
    const there = clusters.map((_, i) => i).filter(i => points[i]! > 0)
    own = most(there.filter(i => !kept[i]))
    if (own < 0)
      own = most(there.filter(i => points[i]! * 2 > clusters[i]!.reduce((sum, cell) => sum + cell.n, 0)))
  }
  else if (!previous.retired(streetId)) {
    own = kept.findIndex(key => !key)
  }
  return clusters.map((cluster, i) => i === own ? streetKey : kept[i] ?? splitKey(streetKey, cluster))
}

/** Street names in capitals a place needs before its register is taken to write them that way. */
const CAPITALS_MIN_STREETS = 3

/**
 * The places whose register writes street names in capitals beside a street
 * type that is not (`MAIN Street`, #236): most of their streets that have a
 * word long enough to tell. Numbered roads (`County Road 5`) say nothing about
 * it, and neither does the street type, which is taken off first. One `NASA
 * Parkway` among normally written names does not make a place one of these.
 */
export function capitalsSql(conflated: string, types: readonly string[], out: string): string {
  const name = types.length ? `regexp_replace(street, ${quoteSql(`(?i)(^|\\s)(${types.join('|')})(\\s|$)`)}, ' ', 'g')` : 'street'
  return `COPY (
  SELECT region, locality_fold, true AS capitals
  FROM (
    SELECT region, locality_fold, regexp_matches(name, '(^|\\s)\\p{Lu}{4,}(\\s|$)') AS upper_word, regexp_matches(name, '\\p{Lu}\\p{Ll}{3,}') AS normal_word
    FROM (
      SELECT DISTINCT region, locality_fold, ${name} AS name
      FROM read_parquet(${quoteSql(conflated)})
      WHERE NOT duplicate AND street IS NOT NULL AND NOT regexp_matches(street, '\\d')
    )
  )
  GROUP BY region, locality_fold
  HAVING count(*) FILTER (WHERE upper_word) >= ${CAPITALS_MIN_STREETS}
    AND count(*) FILTER (WHERE upper_word) > count(*) FILTER (WHERE NOT upper_word AND normal_word)
) TO ${quoteSql(out)} (FORMAT parquet)`
}

/**
 * Per-document aggregates; `cellmap` maps split streets' cells to their
 * document ids, `municipalities` (the locality table, #29) each street's
 * municipalities when the country has one, `capitals` (`capitalsSql`) the
 * places that write street names in capitals, `otherNames` what else people
 * call a street (#391), `extents` how far a road known by one point reaches
 * (#409); `spellings` lists all the ways a street is written (#418), else the
 * first and the last of them by the alphabet: a street is seldom written in three (#456).
 */
export function documentsSql(conflated: string, cellmap: string, municipalities: string | undefined, capitals: string, range: DocumentRange = { from: 0n, to: null }, otherNames?: string, extents?: string, spellings = false): string {
  const docId = 'coalesce(m.doc_id, c.street_id)'
  const inRange = `${range.from > 0n ? ` AND ${docId} >= ${range.from}` : ''}${range.to !== null ? ` AND ${docId} < ${range.to}` : ''}`
  const mu = municipalities
    ? `,
mu AS (SELECT CAST(street_id AS BIGINT) AS street_id, municipalities FROM read_parquet(${quoteSql(municipalities)}))`
    : ''
  const other = otherNames ? `,\nother AS (SELECT street_id, names FROM read_parquet(${quoteSql(otherNames)}))` : ''
  return `WITH m AS (
  SELECT CAST(id AS BIGINT) AS street_id, cx, cy, CAST(doc AS BIGINT) AS doc_id
  FROM read_json(${quoteSql(cellmap)}, format = 'newline_delimited', columns = {id: 'VARCHAR', cx: 'INTEGER', cy: 'INTEGER', doc: 'VARCHAR'})
),
a AS (
  SELECT c.*, ${docId} AS doc_id
  FROM read_parquet(${quoteSql(conflated)}) c
  LEFT JOIN m ON m.street_id = c.street_id AND m.cx = ${cellX('c.lat', 'c.lon')} AND m.cy = ${cellY('c.lat')}
  WHERE NOT c.duplicate${inRange}
),
-- Over the whole country, whichever range of documents this pass reads.
loc AS (SELECT country, locality_fold, count(*) AS n FROM read_parquet(${quoteSql(conflated)}) WHERE NOT duplicate GROUP BY ALL)${mu}${other}
SELECT
  CAST(a.doc_id AS VARCHAR) AS id,
  any_value(a.country) AS country,
  mode(a.street ORDER BY a.street) AS street,
  mode(a.locality ORDER BY a.locality) AS locality,
  mode(a.postal_city ORDER BY a.postal_city) AS postal_city,
  mode(a.post_town ORDER BY a.post_town) AS post_town,
  mode(a.region ORDER BY a.region) AS region,
  mode(a.postcode ORDER BY a.postcode) AS postcode,
  list(DISTINCT a.locality) FILTER (WHERE a.locality IS NOT NULL) AS localities,
  list(DISTINCT a.postal_city) FILTER (WHERE a.postal_city IS NOT NULL) AS postal_cities,
  list(DISTINCT a.post_town) FILTER (WHERE a.post_town IS NOT NULL) AS post_towns,
  list(DISTINCT a.district) FILTER (WHERE a.district IS NOT NULL) AS districts,
  ${municipalities ? 'any_value(mu.municipalities)' : 'CAST(NULL AS VARCHAR[])'} AS municipalities,
  list(DISTINCT a.region) FILTER (WHERE a.region IS NOT NULL) AS regions,
  list(DISTINCT a.postcode) FILTER (WHERE a.postcode IS NOT NULL) AS postcodes,
  list(DISTINCT a.street_alt) FILTER (WHERE a.street_alt IS NOT NULL) AS street_alts,
  ${otherNames ? 'any_value(other.names)' : 'CAST(NULL AS VARCHAR[])'} AS other_names,
  ${spellings ? 'list(DISTINCT a.street ORDER BY a.street) FILTER (WHERE a.street IS NOT NULL)' : 'CASE WHEN min(a.street) <> max(a.street) THEN [min(a.street), max(a.street)] END'} AS spellings,
  ${spellings ? 'map_entries(histogram(a.street) FILTER (WHERE a.street IS NOT NULL AND a.number IS NOT NULL))' : 'NULL'} AS spelling_houses,
  count(a.number) AS n_addr,
  round(${meanSql('a.lat')}, 7) AS lat, round(${meanSql('a.lon')}, 7) AS lon,
  ${extents ? 'min(least(a.lon, x.west)) AS min_lon, min(least(a.lat, x.south)) AS min_lat, max(greatest(a.lon, x.east)) AS max_lon, max(greatest(a.lat, x.north)) AS max_lat' : 'min(a.lon) AS min_lon, min(a.lat) AS min_lat, max(a.lon) AS max_lon, max(a.lat) AS max_lat'},
  max(loc.n) AS locality_addresses,
  coalesce(bool_or(caps.capitals), false) AS capitals,
  -- The source behind most of the street's addresses: its credit when no house number is resolved (#44).
  mode(a.source_slug ORDER BY a.source_slug) AS source
FROM a
JOIN loc ON loc.country = a.country AND loc.locality_fold = a.locality_fold
LEFT JOIN read_parquet(${quoteSql(capitals)}) caps ON caps.region IS NOT DISTINCT FROM a.region AND caps.locality_fold = a.locality_fold${municipalities ? '\nLEFT JOIN mu ON mu.street_id = a.street_id' : ''}${otherNames ? '\nLEFT JOIN other ON other.street_id = a.street_id' : ''}${extents ? `\nLEFT JOIN (SELECT id, south, west, north, east FROM read_parquet(${quoteSql(extents)})) x ON a.source_slug = ${quoteSql(EXTENTS_SOURCE)} AND x.id = a.source_id` : ''}
GROUP BY a.doc_id
ORDER BY a.doc_id`
}

/** Every document row of a country, sorted by id, aggregated in `documentPasses(documents, rows)`. */
export async function* documentRows(conflated: string, cellmap: string, municipalities: string | undefined, capitals: string, documents: number, rows: number, otherNames?: string, extents?: string, spellings = false): AsyncGenerator<DocumentRow> {
  for (const range of documentPasses(documents, rows))
    yield * duckdbRows<DocumentRow>(documentsSql(conflated, cellmap, municipalities, capitals, range, otherNames, extents, spellings))
}

/**
 * The document a conflated row `c` belongs to: `WITH` tables, joins and the id
 * expression, from the map of split streets and that of merged bilingual ones.
 */
function documentOfRow(cellmap: string, mergemap?: string): { ctes: string, joins: string, id: string } {
  const split = 'coalesce(m.doc_id, c.street_id)'
  return {
    ctes: `m AS (
    SELECT CAST(id AS BIGINT) AS street_id, cx, cy, CAST(doc AS BIGINT) AS doc_id
    FROM read_json(${quoteSql(cellmap)}, format = 'newline_delimited', columns = {id: 'VARCHAR', cx: 'INTEGER', cy: 'INTEGER', doc: 'VARCHAR'})
  )${mergemap
    ? `,
  bm AS (
    SELECT CAST(old_id AS BIGINT) AS old_id, CAST(new_id AS BIGINT) AS new_id
    FROM read_json(${quoteSql(mergemap)}, format = 'newline_delimited', columns = {old_id: 'VARCHAR', new_id: 'VARCHAR'})
  )`
    : ''}`,
    joins: `LEFT JOIN m ON m.street_id = c.street_id AND m.cx = ${cellX('c.lat', 'c.lon')} AND m.cy = ${cellY('c.lat')}${mergemap ? `\n  LEFT JOIN bm ON bm.old_id = ${split}` : ''}`,
    id: mergemap ? 'coalesce(bm.new_id, m.doc_id, c.street_id)' : split,
  }
}

/** The Tier 2 staging rows (app/Search/tier2/build.ts `StagedAddressRow`), keyed by document id. */
export function tier2InputSql(conflated: string, cellmap: string, out: string, mergemap?: string): string {
  // Tier 2 has no `unknown` placement: an unstated placement is stored as `rooftop`, the level of
  // detail Overture's registers give (ADR 0003, decision 9); a parcel or range stays what it is.
  const document = documentOfRow(cellmap, mergemap)
  return `COPY (
  WITH ${document.ctes}
  SELECT
    ${document.id} AS street_id,
    c.number AS house_number,
    c.unit,
    c.postcode,
    CAST(round(c.lat * 1e6) AS INTEGER) AS lat_e6,
    CAST(round(c.lon * 1e6) AS INTEGER) AS lng_e6,
    -- Staging's vocabulary meets Tier 2's here. Tier 2 keeps range for an
    -- entry with a span (range_end); a staged range row is one number placed
    -- along a street (NAD's Linear Geocode) with no span, so it is stored as
    -- parcel, Tier 2's approximate placement, answered as interpolated.
    CASE c.placement WHEN 'unknown' THEN 'rooftop' WHEN 'range' THEN 'parcel' ELSE c.placement END AS placement,
    c.source_slug AS source,
    CAST(NULL AS INTEGER) AS range_end,
    CAST(NULL AS VARCHAR) AS range_parity,
    CAST(NULL AS INTEGER) AS range_end_lat_e6,
    CAST(NULL AS INTEGER) AS range_end_lng_e6,
    -- The street as written, which keys address verification's index (#141).
    c.street
  FROM read_parquet(${quoteSql(conflated)}) c
  ${document.joins}
  WHERE NOT c.duplicate AND c.number IS NOT NULL
  ORDER BY street_id, house_number, unit, source, lat_e6, lng_e6
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 1000000)`
}

/** The points of the rows without a number, keyed by document id: the streets only a street source names, for what joins to them later (#270). */
export function streetOnlySql(conflated: string, cellmap: string, out: string, mergemap?: string): string {
  const document = documentOfRow(cellmap, mergemap)
  return `COPY (
  WITH ${document.ctes}
  SELECT
    ${document.id} AS street_id,
    c.street,
    c.postcode,
    CAST(round(c.lat * 1e6) AS INTEGER) AS lat_e6,
    CAST(round(c.lon * 1e6) AS INTEGER) AS lng_e6,
    c.source_slug,
    c.source_id
  FROM read_parquet(${quoteSql(conflated)}) c
  ${document.joins}
  WHERE NOT c.duplicate AND c.number IS NULL AND c.street IS NOT NULL
  ORDER BY street_id, source_slug, source_id
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd)`
}

export interface DocumentRow {
  id: string
  country: string
  street: string | null
  locality: string | null
  region: string | null
  postcode: string | null
  localities: string[] | null
  /** The postal city most of the street's addresses name. */
  postal_city?: string | null
  /** The town of most of its ZIP codes, where an address names no postal city (#314). */
  post_town?: string | null
  post_towns?: string[] | null
  postal_cities: string[] | null
  districts: string[] | null
  /** The municipalities the locality table (#29) puts the street in; null without one. */
  municipalities?: string[] | null
  regions: string[] | null
  postcodes: string[] | null
  /** Other-language names a street source gives (OS Open Names' Welsh and Gaelic, #26). */
  street_alts?: string[] | null
  /** What else people call the street, by its houses (#391). */
  other_names?: string[] | null
  /** The ways its register writes it, in a country where they are joined (#418). */
  spellings?: string[] | null
  /** How many houses each of those has. */
  spelling_houses?: Array<{ key: string, value: number | string }> | null
  n_addr: number
  lat: number
  lon: number
  min_lon: number
  min_lat: number
  max_lon: number
  max_lat: number
  locality_addresses: number
  /** Whether the street's place writes its street names in capitals (`capitalsSql`). */
  capitals?: boolean | null
  source: string
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6

/** `O'Fallon`, `Coeur d'Alene`: one letter and an apostrophe before the rest of the word. */
const ELISION = /(?<=(?<!\p{L})[OD])['’](?=\p{L})/giu

/** Folds, drops empties and duplicates, keeps `first` in front and sorts the rest. */
export function foldedList(values: Iterable<string | null | undefined>, first?: string): string[] {
  const out = new Set<string>()
  for (const v of values) {
    const f = v ? foldText(v) : ''
    if (f) out.add(f)
  }
  const head = first ? foldText(first) : ''
  const rest = [...out].filter(v => v !== head).sort()
  return head && out.has(head) ? [head, ...rest] : rest
}

/**
 * Like `foldedList`, with each name's canonical form too (`placeNameForms`): the
 * query side canonicalizes every word (`saint` to `st`), so a locality must
 * be findable in that form as well as folded. `first`'s forms lead.
 */
export function localityList(values: Iterable<string | null | undefined>, profile: CountryProfile | undefined, first?: string): string[] {
  const out = new Set<string>()
  for (const v of values) {
    if (!v) continue
    for (const f of placeNameForms(v, profile)) out.add(f)
    // A bilingual place (`Barri / Barry`, `Bro Morgannwg - the Vale of Glamorgan`) is also each of its names.
    for (const half of bilingualHalves(v)) for (const f of placeNameForms(half, profile)) out.add(f)
    // Typed without its apostrophe: `ofallon`, `coeur dalene`, `diberville` (#374).
    if (profile?.languages.includes('en')) for (const f of placeNameForms(v.replace(ELISION, ''), profile)) out.add(f)
  }
  const head = first ? placeNameForms(first, profile).filter(f => out.has(f)) : []
  return [...head, ...[...out].filter(v => !head.includes(v)).sort()]
}

/** The city a city-state region is (`CountryProfile.cityRegions`), for a street in one. */
function cityOfRegion(row: Pick<DocumentRow, 'region' | 'regions'>, profile: CountryProfile | undefined): string[] {
  if (!profile)
    return []
  const cities = new Set<string>()
  for (const region of [row.region, ...(row.regions ?? [])]) {
    const city = region ? profile.cityRegions[region.toUpperCase()] : undefined
    if (city)
      cities.add(city)
  }
  return [...cities]
}

/** The names of a city known here only by its districts (`CountryProfile.cityDistricts`), for a street in one. */
function cityOfDistrict(row: Pick<DocumentRow, 'locality' | 'localities' | 'lat' | 'lon'>, profile: CountryProfile | undefined): string[] {
  if (!profile?.cityDistricts.length)
    return []
  const places = new Set([row.locality, ...(row.localities ?? [])].filter(v => v !== null).map(foldText))
  return profile.cityDistricts
    .filter(city => inCityBox(city, row) && city.districts.some(district => places.has(foldText(district))))
    .flatMap(city => city.names)
}

/** Bilingual names written `A / B` or `A - B` (Brussels, South Tyrol, Basque Country) give each half. */
function bilingualHalves(raw: string): string[] {
  const parts = raw.split(/\s+[/–-]\s+/)
  return parts.length > 1 ? parts : []
}

/** Builds one document from its aggregate row. */
/**
 * A row's document, checked as the release will check it, so a bad one fails
 * here naming its country and street, not at assembly naming a shard line.
 */
export function checkedDocument(row: DocumentRow, populations?: LocalityPopulations, streetNames?: StreetNames, knownStreets?: KnownStreets): StreetImportDocument {
  const doc = toDocument(row, populations, streetNames, knownStreets)
  const problems = streetDocumentProblems(doc)
  if (problems.length)
    throw new Error(`${row.country}: the document for street ${JSON.stringify(row.street)} (locality ${JSON.stringify(row.locality)}) is invalid: ${problems.join('; ')}`)
  return doc
}

export function toDocument(row: DocumentRow, populations?: LocalityPopulations, streetNames?: StreetNames, knownStreets?: KnownStreets): StreetImportDocument {
  const profile = profileFor(row.country)
  const spelled = (row.street ?? '').trim()
  const written = row.country === 'US' ? typedSpelling(spelled, row.spellings ?? []) : fullestSpelling(spelled, row.spellings ?? [], row.country, row.spelling_houses ? new Map(row.spelling_houses.map(({ key, value }) => [key, Number(value)])) : undefined)
  const village = written === ''
  // A source that names no city at all: the municipality the street's points lie in (#29).
  // A US county, township or borough is not what people write: the town of the post is (#314).
  const registered = shownTown({ country: row.country, locality: row.locality, postalCity: row.postal_city ?? row.postal_cities?.[0], municipality: row.municipalities?.[0], postTown: row.post_town, village }) ?? ''
  const place = row.country === 'US' && populations ? knownTown(registered, row.post_town, name => populations.knows(name, row.lat, row.lon)) : registered
  const postcode = row.postcode ?? row.postcodes?.[0]
  const townName = (place: string): string => profile?.townName(place, { district: row.districts?.[0], region: row.region, postcode, at: row }) ?? place
  const dLocality = townName(place)
  const brackets = readBrackets(written, row.country, dLocality, profile)
  const display = brackets.shown
  let name: string
  let alt: string[]
  if (village) {
    // A village without street names is found by its locality name, in every form.
    const forms = placeNameForms(dLocality, profile)
    name = forms[0] ?? ''
    alt = forms.slice(1)
  }
  else if (profile) {
    const c = canonicalStreet(display, profile)
    const short = withoutOpeningType(c.name, profile)
    name = short ?? c.name
    alt = short ? [c.name, ...c.alt] : c.alt
  }
  else {
    name = foldText(display)
    alt = []
  }
  const altSet = new Set(alt)
  // The street's names in the country's other language, from the region that publishes both (#257).
  const published = village ? undefined : streetNames?.of(written, registered, [...row.postcode ? [row.postcode] : [], ...row.postcodes ?? []])
  const publishedNames = Object.values(published ?? {})
  const unmarked = row.country === 'US' && !village ? withoutVowelMarks(display) : undefined
  for (const other of [...unmarked ? [unmarked] : [], ...row.street_alts ?? [], ...row.other_names ?? [], ...row.spellings ?? [], ...publishedNames.map(entry => entry.street), ...brackets.plain ? [brackets.plain] : [], ...!village && profile ? possessiveForms(display, profile) : []]) {
    const c = profile ? canonicalStreet(other, profile) : { name: foldText(other), alt: [] }
    for (const f of [c.name, ...c.alt]) if (f) altSet.add(f)
  }
  for (const half of bilingualHalves(display)) {
    const f = profile ? canonicalStreet(half, profile).name : foldText(half)
    if (f) altSet.add(f)
  }
  const langExtracted = extractStreetLanguageNames(display, dLocality, profile)
  for (const a of langExtracted.alt) altSet.add(a)
  const languageNames = { ...langExtracted.names }
  for (const [language, entry] of Object.entries(published ?? {}))
    languageNames[language] = { ...languageNames[language], ...entry }
  // Registers write in capitals; a name shown for its language is cased as the street's own is.
  for (const [language, entry] of Object.entries(languageNames)) {
    languageNames[language] = {
      ...(entry.street ? { street: displayCase(entry.street, profile?.languages, { types: profile?.streetTypes, capitals: row.capitals ?? false }) } : {}),
      ...(entry.locality ? { locality: displayCase(entry.locality, profile?.languages) } : {}),
    }
  }
  if (profile)
    for (const written of [name, ...altSet]) for (const form of [...numberedForms(written, profile), ...streetSpellings(written, row.country), ...princelyForms(written, profile), ...village ? [] : row.country === 'US' ? numberedRoadForms(written, row.region) : row.country === 'CA' ? canadianRoadForms(written, row.region) : europeanRoadForms(written, row.country)]) altSet.add(form)
  altSet.delete(name)
  altSet.delete('')

  const postcodes = new Set<string>()
  for (const pc of row.postcodes ?? []) {
    const full = compactPostcode(pc)
    if (!full) continue
    postcodes.add(full)
    const coarse = coarsePostcode(row.country, pc)
    if (coarse) postcodes.add(coarse)
  }

  const towns = [dLocality, registered, ...(row.localities ?? []).map(townName), ...(row.postal_cities ?? []).map(townName), ...(row.postal_cities ?? []), ...(row.localities ?? []), ...publishedNames.map(entry => entry.locality), ...(row.municipalities ?? []), ...cityOfRegion(row, profile), ...cityOfDistrict(row, profile)]
  const districts = profile && !profile.districtIsPlace ? [] : row.districts ?? []
  // Estonia's register puts Metsa tänav 4 in Tabasalu alevik, Harku vald, and people write Harku (#373).
  const municipality = row.country === 'EE' ? districts.map(townName) : []
  // Found by its post town or New York borough too, which is no reason to rank a suburb as high as the city.
  const locality = localityList([...towns, ...(row.post_towns ?? []).map(townName), ...boroughsAt(row.country, row.postcodes ?? []), ...municipality, ...districts, ...brackets.parts], profile, dLocality)
  // Found by its district's name, but as large as its town: Arluno, in the province of Milan, is not a city of 1.3 million (#274).
  const articles = village ? 0 : knownStreets?.articlesOf([name, ...altSet], [row.min_lat, row.min_lon, row.max_lat, row.max_lon]) ?? 0
  const shown = displayCase(writtenNumber(display, row.country, row.region, profile), profile?.languages, { types: profile?.streetTypes, capitals: row.capitals ?? false })
  const population = populations?.of(localityList(towns, profile, dLocality), row.lat, row.lon)

  return {
    id: row.id,
    name: name || foldText(dLocality),
    name_alt: [...altSet].sort(),
    locality,
    region: [...new Set([...foldedList(row.regions ?? [], row.region ?? undefined), ...partNamesAt(row.country, postcode)])],
    postcodes: [...postcodes].sort(),
    country: row.country,
    location: [round6(row.lat), round6(row.lon)],
    bbox: [round6(row.min_lon), round6(row.min_lat), round6(row.max_lon), round6(row.max_lat)],
    importance: streetImportance({ addresses: Number(row.n_addr), localityAddresses: Number(row.locality_addresses), localityPopulation: population, name: name || foldText(dLocality), articles }),
    n_addr: Number(row.n_addr),
    d_street: village ? displayCase(dLocality, profile?.languages) : roadCodes(accentedStreet(AS_WRITTEN[row.country]?.(shown, row.postcode) ?? shown, row.country, row.postcode), row.country),
    d_locality: displayCase(dLocality, profile?.languages),
    d_region: row.region ?? '',
    d_postcode: row.postcode ?? '',
    ...(Object.keys(languageNames).length > 0 ? { d_names: languageNames } : {}),
    source: row.source,
  }
}

/** Uncompressed bytes per zstd frame. Frames concatenate into one valid stream. */
export const ZSTD_FRAME_BYTES = 8 * 1024 * 1024

/**
 * Writes lines as zstd while hashing the uncompressed text. Frames are cut
 * at fixed uncompressed sizes, so the same lines always give the same bytes
 * (a streaming compressor's frame boundaries follow write timing). No lines at
 * all give one empty frame: a 0-byte file is not a zstd stream.
 */
export async function writeZstdLines(lines: AsyncIterable<string>, out: string): Promise<{ sha256: string, lines: number, bytes: number }> {
  const hasher = new Bun.CryptoHasher('sha256')
  const writer = freshWriter(out)
  const encoder = new TextEncoder()
  let parts: string[] = []
  let size = 0
  let count = 0
  const flush = async (): Promise<void> => {
    writer.write(Bun.zstdCompressSync(encoder.encode(parts.join('')), { level: 9 }))
    parts = []
    size = 0
    await writer.flush()
  }
  for await (const line of lines) {
    const text = `${line}\n`
    hasher.update(text)
    parts.push(text)
    size += text.length
    count++
    if (size >= ZSTD_FRAME_BYTES) await flush()
  }
  if (size > 0 || count === 0) await flush()
  await writer.end()
  return { sha256: hasher.digest('hex'), lines: count, bytes: Bun.file(out).size }
}

export interface ClusterReport {
  clusteringVersion: number
  importanceVersion: number
  country: string
  conflatedSha256: string
  /** SHA-256 of the locality table the documents took municipalities from (#29); null without one. */
  localitiesSha256?: string | null
  /** Hash of the locality populations importance used (#36); null without them. */
  populationsSha256?: string | null
  /** Hash of the known streets importance used (#328); null without them. */
  knownStreetsSha256?: string | null
  /** Of the streets' other names (#391). Absent in reports before clustering version 33. */
  otherNamesSha256?: string | null
  extentsSha256?: string | null
  /** Where street names in a second language came from (#257), credited by the release; null without them. */
  streetNames?: { slug: string, sha256: string, downloaded: string } | null
  /** The release whose street ids were kept (#263); null for a first release. */
  previousRelease?: string | null
  /** Documents whose id is not the one a first release would give them, because the previous release had another. */
  keptIds?: number
  streetKeys: number
  splitStreets: number
  /** Duplicate same-street documents merged across official languages (#149). */
  bilingualMerged?: number
  documents: number
  villageDocuments: number
  addresses: number
  docsFile: string
  docsBytes: number
  /** SHA-256 of the uncompressed JSONL. */
  contentHash: string
  tier2File: string
  tier2Bytes: number
  tier2Rows: number
  seconds: number
  clusteredAt: string
}

export interface ClusterOptions {
  buildDir: string
  country: string
  /** The country's locality populations (#36); a locality's address count stands in without them. */
  populations?: LocalityPopulations
  /** The country's street names in its other official language (#257). */
  streetNames?: StreetNames
  /** The country's streets that Wikipedia writes about (#328); none counts as known without them. */
  knownStreets?: KnownStreets
  /** What else people call the country's streets (#391, app/Data/OtherNames.ts). */
  otherNames?: { file: string, sha256: string, names: number }
  /** How far the country's roads reach, where the register gives it (#409). */
  extents?: RoadExtents
  /** The ids the previous release gave this country's streets (#263). */
  previous?: PreviousStreetIds
  onProgress?: (percent: number, message: string) => void | Promise<void>
}

export async function readClusterReport(buildDir: string, country: string): Promise<ClusterReport | undefined> {
  const f = clusterReportFile(buildDir, country)
  return existsSync(f) ? await Bun.file(f).json() as ClusterReport : undefined
}

/** Clusters one country. A country already clustered by this version of the code is skipped; an older report is rebuilt. */
export async function clusterCountry(options: ClusterOptions): Promise<{ report: ClusterReport, skipped: boolean }> {
  const country = assertCountry(options.country)
  const { buildDir } = options
  const progress = async (p: number, m: string): Promise<void> => { await options.onProgress?.(p, m) }
  const existing = await readClusterReport(buildDir, country)
  const municipalities = existsSync(streetMunicipalitiesFile(buildDir, country)) ? streetMunicipalitiesFile(buildDir, country) : undefined
  const localitiesSha256 = municipalities ? await sha256File(municipalities) : null
  const current = existing?.clusteringVersion === CLUSTERING_VERSION && existing.importanceVersion === IMPORTANCE_VERSION
    && (existing.localitiesSha256 ?? null) === localitiesSha256
    && (existing.populationsSha256 ?? null) === (options.populations?.sha256 ?? null)
    && (existing.knownStreetsSha256 ?? null) === (options.knownStreets?.sha256 ?? null)
    && (existing.otherNamesSha256 ?? null) === (options.otherNames?.sha256 ?? null)
    && (existing.extentsSha256 ?? null) === (options.extents?.sha256 ?? null)
    && (existing.streetNames?.sha256 ?? null) === (options.streetNames?.sha256 ?? null)
    && (existing.previousRelease ?? null) === (options.previous?.release ?? null)
  if (existing && current && existsSync(existing.docsFile) && existsSync(existing.tier2File) && existsSync(streetOnlyFile(buildDir, country)))
    return { report: existing, skipped: true }

  const started = performance.now()
  const conflated = conflatedFile(buildDir, country)
  const keys = streetKeysFile(buildDir, country)
  if (!existsSync(conflated))
    throw new Error(`${country}: not conflated (${conflated} is missing)`)
  const dir = clusterDir(buildDir, country)
  mkdirSync(dir, { recursive: true })
  mkdirSync(join(buildDir, 'addresses'), { recursive: true })
  const cellmap = join(dir, 'cellmap.tmp.ndjson')
  const mergemap = join(dir, 'mergemap.tmp.ndjson')
  const capitals = join(dir, 'capitals.tmp.parquet')
  const splitText = join(dir, 'split-keys.tmp.ndjson')
  const docsOut = countryDocsFile(buildDir, country)
  const docsTmp = `${docsOut}.tmp`
  const splitOut = splitKeysFile(buildDir, country)
  const tier2Out = tier2InputFile(buildDir, country)
  const tier2Tmp = `${tier2Out}.tmp`
  const streetOnlyOut = streetOnlyFile(buildDir, country)
  const streetOnlyTmp = `${streetOnlyOut}.tmp`

  let streetKeys = 0
  let splitStreets = 0
  let splitDocuments = 0
  let mapped = 0
  let keptIds = 0
  let rowsIn = 0
  let bilingualMerged = 0
  let documents = 0
  let villages = 0
  let addresses = 0
  const countryProfile = profileFor(country)
  const isBilingual = Boolean(countryProfile && countryProfile.languages.length > 1)
  try {
    await progress(5, `${country}: clustering points by street`)
    const splitRegistry = new StreetIdRegistry()
    const mapWriter = freshWriter(cellmap)
    const splitWriter = freshWriter(splitText)
    let currentId = ''
    let currentKey = ''
    let cells: Cell[] = []
    const flush = (): void => {
      if (!currentId) return
      streetKeys++
      const clusters = clusterCells(cells)
      if (clusters.length > 1) splitStreets++
      splitDocuments += clusters.length - 1
      const parentId = BigInt(currentId)
      const docKeys = clusterIds(currentKey, clusters, options.previous)
      if (options.previous) {
        const first = clusterIds(currentKey, clusters)
        keptIds += docKeys.filter((key, i) => key !== first[i]).length
      }
      for (const [i, cluster] of clusters.entries()) {
        const key = docKeys[i]!
        if (key !== currentKey) {
          mapped++
          const docId = splitRegistry.addKey(key)
          if (docId === parentId)
            throw new StreetIdCollisionError(docId, currentKey, key)
          const doc = docId.toString()
          splitWriter.write(`${JSON.stringify({ id: doc, key })}\n`)
          for (const c of cluster) mapWriter.write(`${JSON.stringify({ id: currentId, cx: c.cx, cy: c.cy, doc })}\n`)
        }
      }
    }
    for await (const row of duckdbRows<{ id: string, key: string, cx: number, cy: number, n: number }>(cellsSql(conflated, keys))) {
      if (row.id !== currentId) {
        flush()
        currentId = row.id
        currentKey = row.key
        cells = []
      }
      cells.push({ cx: row.cx, cy: row.cy, n: Number(row.n) })
      rowsIn += Number(row.n)
    }
    flush()
    // An empty map still has to be readable as NDJSON with the declared columns.
    if (mapped === 0) mapWriter.write(`${JSON.stringify({ id: '0', cx: 0, cy: 0, doc: '0' })}\n`)
    await mapWriter.end()
    await splitWriter.end()
    const splitRows = mapped === 0 ? 'SELECT CAST(NULL AS BIGINT) AS street_id, CAST(NULL AS VARCHAR) AS street_key WHERE false' : `SELECT CAST(id AS BIGINT) AS street_id, key AS street_key FROM read_json(${quoteSql(splitText)}, format = 'newline_delimited', columns = {id: 'VARCHAR', key: 'VARCHAR'})`
    await duckdbExec(`COPY (${splitRows} ORDER BY street_id) TO ${quoteSql(splitOut)} (FORMAT parquet, COMPRESSION zstd);`)
    rmSync(splitText, { force: true })

    await progress(35, `${country}: writing documents`)
    await duckdbExec(capitalsSql(conflated, [...countryProfile?.streetTypes.keys() ?? []], capitals))
    let hasMergeMap = false
    let written: { sha256: string, lines: number, bytes: number }
    if (isBilingual) {
      const collected: StreetImportDocument[] = []
      for await (const row of documentRows(conflated, cellmap, municipalities, capitals, streetKeys + splitDocuments, rowsIn, options.otherNames?.file, options.extents?.file, writesTwoWays(country))) {
        const doc = checkedDocument(row, options.populations, options.streetNames, options.knownStreets)
        if (!(row.street ?? '').trim()) villages++
        collected.push(doc)
      }
      const merged = mergeBilingualStreets(collected)
      bilingualMerged = merged.mergedCount
      if (merged.redirects.size > 0) {
        const mw = freshWriter(mergemap)
        for (const [oldId, newId] of merged.redirects)
          mw.write(`${JSON.stringify({ old_id: oldId, new_id: newId })}\n`)
        await mw.end()
        hasMergeMap = true
      }
      async function* mergedLines(): AsyncGenerator<string> {
        for (const doc of merged.documents) {
          documents++
          addresses += doc.n_addr
          yield JSON.stringify(doc)
        }
      }
      written = await writeZstdLines(mergedLines(), docsTmp)
    }
    else {
      async function* lines(): AsyncGenerator<string> {
        for await (const row of documentRows(conflated, cellmap, municipalities, capitals, streetKeys + splitDocuments, rowsIn, options.otherNames?.file, options.extents?.file, writesTwoWays(country))) {
          const doc = checkedDocument(row, options.populations, options.streetNames, options.knownStreets)
          documents++
          addresses += doc.n_addr
          if (!(row.street ?? '').trim()) villages++
          yield JSON.stringify(doc)
        }
      }
      written = await writeZstdLines(lines(), docsTmp)
    }

    await progress(75, `${country}: writing Tier 2 input`)
    await duckdbExec(`SET preserve_insertion_order=true; ${tier2InputSql(conflated, cellmap, tier2Tmp, hasMergeMap ? mergemap : undefined)};`)
    await duckdbExec(`${streetOnlySql(conflated, cellmap, streetOnlyTmp, hasMergeMap ? mergemap : undefined)};`)
    rmSync(cellmap, { force: true })
    rmSync(mergemap, { force: true })
    const [t2] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM read_parquet(${quoteSql(tier2Tmp)})`))
    renameSync(docsTmp, docsOut)
    renameSync(tier2Tmp, tier2Out)
    renameSync(streetOnlyTmp, streetOnlyOut)

    const report: ClusterReport = {
      clusteringVersion: CLUSTERING_VERSION,
      importanceVersion: IMPORTANCE_VERSION,
      country,
      conflatedSha256: await sha256File(conflated),
      localitiesSha256,
      populationsSha256: options.populations?.sha256 ?? null,
      knownStreetsSha256: options.knownStreets?.sha256 ?? null,
      otherNamesSha256: options.otherNames?.sha256 ?? null,
      extentsSha256: options.extents?.sha256 ?? null,
      streetNames: options.streetNames ? { slug: options.streetNames.slug, sha256: options.streetNames.sha256, downloaded: options.streetNames.downloaded } : null,
      previousRelease: options.previous?.release ?? null,
      ...(options.previous ? { keptIds } : {}),
      streetKeys,
      splitStreets,
      ...(bilingualMerged > 0 ? { bilingualMerged } : {}),
      documents,
      villageDocuments: villages,
      addresses,
      docsFile: docsOut,
      docsBytes: written.bytes,
      contentHash: written.sha256,
      tier2File: tier2Out,
      tier2Bytes: Bun.file(tier2Out).size,
      tier2Rows: Number(t2!.n),
      seconds: Math.round((performance.now() - started) / 1000),
      clusteredAt: new Date().toISOString(),
    }
    await Bun.write(clusterReportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
    return { report, skipped: false }
  }
  finally {
    for (const f of [cellmap, mergemap, capitals, splitText, docsTmp, tier2Tmp, streetOnlyTmp]) rmSync(f, { force: true })
  }
}

export interface ShardManifest {
  shard: string
  file: string
  countries: string[]
  documents: number
  bytes: number
  sha256: string
  /** SHA-256 over the countries' content hashes in order: equal when the content is equal. */
  contentHash: string
  importanceVersion: number
}

/**
 * Concatenates the clustered countries of each shard (zstd frames
 * concatenate into one valid stream) into `streets-<shard>.jsonl.zst`, in
 * country order. Shards with no clustered country are not written.
 */
export async function emitShards(buildDir: string, countries: readonly string[]): Promise<ShardManifest[]> {
  mkdirSync(join(buildDir, 'streets'), { recursive: true })
  const out: ShardManifest[] = []
  for (const [shard, members] of Object.entries(SHARDS)) {
    const reports: ClusterReport[] = []
    for (const c of [...members].sort()) {
      if (!countries.includes(c)) continue
      const r = await readClusterReport(buildDir, c)
      if (!r) throw new Error(`${c}: not clustered`)
      reports.push(r)
    }
    if (reports.length === 0) continue
    const file = shardFile(buildDir, shard)
    const tmp = `${file}.tmp`
    const writer = freshWriter(tmp)
    const fileHasher = new Bun.CryptoHasher('sha256')
    let bufferedBytes = 0
    for (const r of reports) {
      for await (const chunk of Bun.file(r.docsFile).stream()) {
        fileHasher.update(chunk)
        writer.write(chunk)
        bufferedBytes += chunk.byteLength
        if (bufferedBytes >= ZSTD_FRAME_BYTES) {
          await writer.flush()
          bufferedBytes = 0
        }
      }
    }
    await writer.end()
    renameSync(tmp, file)
    const manifest: ShardManifest = {
      shard,
      file,
      countries: reports.map(r => r.country),
      documents: reports.reduce((s, r) => s + r.documents, 0),
      bytes: Bun.file(file).size,
      sha256: fileHasher.digest('hex'),
      contentHash: new Bun.CryptoHasher('sha256').update(reports.map(r => r.contentHash).join('\n')).digest('hex'),
      importanceVersion: IMPORTANCE_VERSION,
    }
    await Bun.write(`${file.replace(/\.jsonl\.zst$/, '')}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
    out.push(manifest)
  }
  return out
}
