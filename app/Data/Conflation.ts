/**
 * Conflation (#33): every staged row of one country, from every source,
 * into one deduplicated address set with stable street ids.
 *
 *   <build>/conflate/country=<CC>/addresses.parquet   conflated addresses
 *   <build>/conflate/country=<CC>/street-keys.parquet (street_id, street_key)
 *   <build>/conflate/country=<CC>/report.json
 *
 * Street ids. The canonical key `COUNTRY|region|locality|street` is built
 * and hashed in Bun by `app/Data/StreetKey.ts`, so the fold is the shared
 * `foldText` (#31) and never a SQL imitation of it. DuckDB lists the
 * distinct raw (region, locality, street) tuples, Bun keys them through a
 * `StreetIdRegistry` (which fails on a collision), and DuckDB joins the ids
 * back. Locality is the staged locality, or the postal city when a source
 * has no locality. A row that names no place at all first takes its nearest
 * neighbour's (app/Data/MissingPlaces.ts, #242).
 *
 * Spellings. One source writes `Dunlop ST W`, another `Dunlop Street West`.
 * The second takes the key of the first, the country's largest source of the
 * two (`joinSpellings`), or the street would be there twice (#331); so does a
 * street whose other name (`street_alt`) is the one the largest has. Names that
 * one source itself tells apart (`Royal Oak PL`, `Royal Oak PLAZA`) stay apart.
 * Names with the same letters are one street wherever the words break
 * (`Willow Crest Dr`, `Willowcrest Dr`: app/Data/WordBreaks.ts, #456).
 * In Portugal and Spain two names that differ in small words only are one
 * street too, where their houses stand together (app/Data/SmallWords.ts, #418).
 *
 * Duplicates. Two rows are the same address when they share
 * `(cut, country, postcode or folded locality, folded street, number, unit)`
 * and lie within `DUPLICATE_RADIUS_M` of the group's best row (the anchor,
 * chosen by app/Data/SourcePriority.ts); they collapse into the anchor.
 * Rows of the same key farther away are kept and flagged `ambiguous`, as is
 * their anchor. A street-only row (no number: OS Open Names, #26) is never
 * ambiguous: one named road in a postcode district far apart from itself is
 * two stretches of road, not a doubtful address. A house without a postcode
 * first takes the one another source gives the same house (street, number and
 * unit within the radius), or the two would never share a key (#331). `cut` is `merged` for ordinary sources and the slug itself
 * for a separate layer (the OSM gap layer), so such a layer never
 * contributes to a merged record.
 *
 * Copies. A source that only republishes another staged one (`COPY_OF`) is
 * left out before any of this, and its rows are counted in the report.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import type { SourceTable } from './SourcePriority'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from './duckdb'
import { municipalitySourceOf } from './LocalityTable'
import { findMissingPlaces, placedRowsSql, type PlaceColumn } from './MissingPlaces'
import { type FilledPostcodes, filledRowsSql, findMissingPostcodes, type PostcodeFiles } from './MissingPostcodes'
import { codeTownsSql, keyTownSql, namesCounties, postTownRowsSql, showsPostTown, townOfFilledCodeSql } from './PostTowns'
import { findRegisterPostcodes, registerFilledRowsSql, type RegisterPostcodeFile } from './RegisterPostcodes'
import { type Settlement, writeSettlementTowns } from './Settlements'
import { type IsPlace, joinSmallWords, spotSql } from './SmallWords'
import { placementRankSql, sourceTableSql, supersededSources } from './SourcePriority'
import { assertCountry, quoteSql, sha256File } from './Staging'
import { canonicalStreetKey, StreetIdCollisionError, streetIdOfKey, type StreetIdRegistry } from './StreetKey'
import type { House, MisspeltPair } from './Misspelt'
import { housesSql, joinMisspelt, misspeltPairsSql } from './Misspelt'
import { commonStreetsSql, respelledPostTownsSql, respelledTownsSql, townSpellings, writesTownsTwice, writtenTownsSql, type WrittenTown } from './TownSpellings'
import { TIGER_SOURCE_SLUG } from './sources/tiger'
import { joinStreetTypes, TYPE_ROW } from './UsStreetNames'
import { joinWordBreaks } from './WordBreaks'
import { canonicalStreet } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { freshWriter } from './sink'

/**
 * Bump when conflated output changes for the same staged input (2: carries
 * `street_alt`, counts street-only rows apart, #26; 3: leaves out a copy of a
 * source that is staged itself, #23; 4: a row without a city is keyed by its
 * postcode's area or a map cell, #22; 5: a row that names no place takes its
 * nearest neighbour's, #242; 6: carries `post_town`, the town of a US ZIP code,
 * which keys a street instead of a county, #314; 7: carries it for Canada too, for finding only, #324;
 * 8: a house without a postcode takes the one another source gives it, and two sources' spellings of a street share its key, #331;
 * 9: `post_town` is a postcode's municipality in Finland, Switzerland, Luxembourg and Denmark, #319;
 * 10: Germany's, Italy's and Serbia's addresses without a postcode take one from their town and the businesses around,
 * and Estonia's from its register's own file, #348; `post_town` is the municipality in Portugal and Croatia too, #357;
 * 11: a US address without any town takes that of the ZIP code found for it, #314;
 * 12: Greek addresses take the postcode the businesses around them agree on, #387;
 * 13: a register's address wins over the same one of a business, #396;
 * 14: a Canadian county gives way to the town of the postcode, #316;
 * 15: a US address takes the ZIP code of the Census area it lies in, and a row without a region its neighbour's, #407;
 * 16: `post_town` writes McDonough, not `Mcdonough`, #374, and a town has the postcodes its businesses give, #378;
 * 17: a street written with and without its small words is one, #418;
 * 18: and one with its kind in Spanish and in Catalan or Galician, #418;
 * 19: a Portuguese street has the houses with a villa's name behind it, #435;
 * 20: names with the same letters are one street wherever the words break, #456;
 * 21: a street keeps the other names its duplicates have, #435, and a Greek avenue
 * written with its word and without is one street, #473;
 * 22: postcodes by neighbours are the same from run to run, #369;
 * 23: an American street written with and without its type is one, #480, and a Portuguese
 * street has a villa's houses also where it has as few of its own, #435;
 * 24: a French street written with and without its village is one, #481;
 * 25: so is one with and without a first name, its kind or its year, #482;
 * 26: and one with a word in full and shortened, #482;
 * 27: and one that a register writes with a letter wrong for some of its houses, #483;
 * 28: an American town under two spellings is one, #484;
 * 29: and a street with a village of several words behind it, or one that few streets have, #489,
 * and an American one that only the Census has with its type, #480;
 * 30: an American town is also one where the post writes it in another way, or its addresses have no ZIP code, #484,
 * and the flats of a Portuguese villa are one house, #435;
 * 31: a Mexican street may go on under a spelling a letter off, #483,
 * and an Italian one with its village behind it is one without a postcode too, #482;
 * 32: two American towns in one name (`Lakehills/Pipe Creek`) are the one the post has, #484).
 */
export const CONFLATION_VERSION = 32

/** Rows of one duplicate key within this distance of the anchor are one address. */
export const DUPLICATE_RADIUS_M = 75

export function conflateDir(buildDir: string, country: string): string {
  return join(buildDir, 'conflate', `country=${assertCountry(country)}`)
}

export const conflatedFile = (buildDir: string, country: string): string => join(conflateDir(buildDir, country), 'addresses.parquet')
export const streetKeysFile = (buildDir: string, country: string): string => join(conflateDir(buildDir, country), 'street-keys.parquet')
export const conflateReportFile = (buildDir: string, country: string): string => join(conflateDir(buildDir, country), 'report.json')

/** The staged files of one country (every mapping). */
export function stagedGlob(buildDir: string, country: string): string {
  return join(buildDir, 'stage', `country=${assertCountry(country)}`, '*.parquet')
}

/** A neighbour lends its post town where that is what an address is written with, else its municipality. */
const placeColumn = (country: string, postTowns?: string): PlaceColumn => postTowns && showsPostTown(country) ? 'post_town' : 'locality'

/** What fills in a row's town: `places` found for rows that name none (#242), as the column `lent`, the `postTowns` of postcodes (#314) and the `settlementTowns` of settlements (#357) and the `codeTowns` of a county's postcodes (#316). */
export interface TownFiles { places?: string, lent?: PlaceColumn, postTowns?: string, settlementTowns?: string, codeTowns?: string, spellings?: string }

/** The staged rows conflation reads: every file, without the `superseded` sources, with the towns filled in. */
export function stagedRowsSql(staged: string, superseded: readonly string[] = [], { places, lent = 'locality', postTowns, settlementTowns, codeTowns, spellings }: TownFiles = {}): string {
  const files = `read_parquet(${quoteSql(staged)})`
  const used = superseded.length ? `(SELECT * FROM ${files} WHERE source_slug NOT IN (${superseded.map(quoteSql).join(', ')}))` : files
  const rows = spellings ? respelledTownsSql(used, spellings) : used
  const placed = postTownRowsSql(rows, postTowns, settlementTowns, codeTowns)
  return places ? placedRowsSql(placed, places, lent) : placed
}

/** The area a postcode names, without a ZIP's +4 or a Canadian code's block, which one street has many of. */
const postcodeArea = (postcode: string): string => `regexp_replace(regexp_replace(trim(${postcode}), '^(\\d{5})-?\\d{4}$', '\\1'), '^([A-Za-z]\\d[A-Za-z]) ?\\d[A-Za-z]\\d$', '\\1')`

/**
 * Street-key locality of a staged row: the locality, else the postal city;
 * a US county gives way to the post town (#314).
 * A row with neither, and no neighbour to name its place, is keyed by its
 * postcode's area, and without that by a cell of a twentieth of a
 * degree (about 5 km), or every "Main St" of a state would be one street.
 */
const keyLocality = (row: string): string => `coalesce(${keyTownSql(row)}, ${postcodeArea(`${row}.postcode`)}, 'cell ' || CAST(round(${row}.lat * 20) AS INTEGER) || ' ' || CAST(round(${row}.lon * 20) AS INTEGER), '')`

/**
 * Distinct raw key tuples, numbered, for keying in Bun, the spellings of one
 * town together. `main` says whether the country's largest source has the
 * tuple, `first` and `last` which others do: a list of them would be state
 * that DuckDB cannot spill. `other` is the street's other name there. For a
 * `country` whose registers write streets in two ways also where its addresses
 * stand (#418), and for the United States the outermost of them, how many houses there are, and whether
 * the Census names the street's type (#480).
 */
export function keyTuplesSql(staged: string, out: string, main: string, superseded: readonly string[] = [], towns: TownFiles = {}, country = ''): string {
  const spot = spotSql(country, 's')
  return `COPY (
  SELECT row_number() OVER (ORDER BY region, lower(strip_accents(regexp_replace(locality, '[^\\p{L}\\p{N}]+', ' ', 'g'))), locality, street) - 1 AS k, *
  FROM (
    SELECT coalesce(s.region, '') AS region, ${keyLocality('s')} AS locality, coalesce(s.street, '') AS street,
      bool_or(s.source_slug = ${quoteSql(main)}) AS main, min(s.source_slug) FILTER (WHERE s.source_slug <> ${quoteSql(main)}) AS first, max(s.source_slug) FILTER (WHERE s.source_slug <> ${quoteSql(main)}) AS last,
      min(s.street_alt) FILTER (WHERE s.source_slug <> ${quoteSql(main)}) AS other,
      count(*) AS addresses${spot ? `, list(DISTINCT ${spot}) FILTER (WHERE ${spot} IS NOT NULL) AS spots` : ''}${country === 'PT' ? `, count(DISTINCT coalesce(s.number, '')) AS numbers` : ''}${country === 'US' ? `, min(s.lat) AS south, max(s.lat) AS north, min(s.lon) AS west, max(s.lon) AS east, count(s.number) AS houses, bool_or(s.source_slug = ${quoteSql(TIGER_SOURCE_SLUG)} AND starts_with(s.source_id, ${quoteSql(TYPE_ROW)})) AS census` : ''}
    FROM ${stagedRowsSql(staged, superseded, towns)} s GROUP BY ALL
  )
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd)`
}

/** The outermost degrees a street's rows stand at. */
interface Box { south: number, north: number, west: number, east: number, houses: number, census: boolean }

export interface Spelling { street: string, sources: readonly string[], other?: string | null }

/**
 * The street each spelling of one town is keyed by: itself, or the spelling of
 * the largest source (`order`, largest first) that means the same street.
 * Only when each source involved writes the street in one way: a source that
 * has two such names in a town has two streets. New Brunswick gives a street
 * its name in both languages, and the register has one of the two: a street
 * whose own name the largest source lacks goes by its other one.
 */
export function joinSpellings(town: readonly Spelling[], order: readonly string[], profile: CountryProfile | undefined): string[] {
  const keyed = town.map(({ street }) => foldText(street))
  if (!profile || new Set(town.flatMap(({ sources }) => sources)).size < 2)
    return keyed
  const groups = new Map<string, Map<string, Set<string>>>()
  for (const [i, { street, sources }] of town.entries()) {
    if (!keyed[i])
      continue
    const { name } = canonicalStreet(street, profile)
    const spellings = groups.get(name) ?? new Map<string, Set<string>>()
    const by = spellings.get(keyed[i]!) ?? new Set<string>()
    for (const source of sources) by.add(source)
    groups.set(name, spellings.set(keyed[i]!, by))
  }
  const joined = new Map<string, string>()
  for (const [name, spellings] of groups) {
    // `N Street` is a letter where streets are named after them, and no `North Street`.
    if (spellings.size < 2 || /^[nsew] \S+$/.test(name))
      continue
    const ways = new Map<string, string[]>()
    for (const [spelling, sources] of spellings) {
      for (const source of sources) ways.set(source, [...ways.get(source) ?? [], spelling])
    }
    const largest = ways.get(order.find(source => ways.has(source)) ?? '')
    if (largest?.length !== 1)
      continue
    for (const [spelling, sources] of spellings) {
      if ([...sources].every(source => ways.get(source)!.length === 1))
        joined.set(spelling, largest[0]!)
    }
  }
  return keyed.map((spelling, i) => {
    const { street, other, sources } = town[i]!
    const has = (name: string): string[] => [...groups.get(name) ?? []].filter(([, by]) => by.has(order[0]!)).map(([way]) => way)
    if (other && !sources.includes(order[0]!) && !has(canonicalStreet(street, profile).name).length) {
      const ways = has(canonicalStreet(other, profile).name)
      if (ways.length === 1)
        return ways[0]!
    }
    return joined.get(spelling) ?? spelling
  })
}

/** Compact form of a house number or unit for the duplicate key: lower case, no spaces. */
const compact = (col: string): string => `lower(replace(coalesce(${col}, ''), ' ', ''))`

/** Grid cells at least twice as wide as the radius up to 70 degrees of latitude, so the same house is in a row's own cell or the one beyond its nearer edge. */
const LEND_CELL_DEG = 2 * DUPLICATE_RADIUS_M / 111_195 / 0.34

const lendCell = (col: string): string => `CAST(floor(${col} / ${LEND_CELL_DEG}) AS INTEGER)`
const lendCells = (col: string): string => `(VALUES (${lendCell(col)}), (CAST(round(${col} / ${LEND_CELL_DEG}) AS INTEGER) * 2 - ${lendCell(col)} - 1))`

/** A postcode as it is compared: lower case, no spaces or hyphens. */
const postcodeKey = (col: string): string => `lower(replace(replace(coalesce(${col}, ''), ' ', ''), '-', ''))`

/**
 * CTEs that end in `keyed`: `keyed_raw` with the postcode of the same house
 * filled in where a row has none (#331). Only equalities join, so a country
 * of 138M rows stays a hash join; the distance is a filter on the matches.
 */
const lentPostcodesSql = (): string => `bare AS (
  SELECT DISTINCT cut, country, street_fold, num, un, lat, lon FROM keyed_raw
  WHERE pc = '' AND num <> '' AND street_fold <> ''
),
around AS (
  SELECT b.*, cy.v AS y, cx.v AS x
  FROM bare b, LATERAL ${lendCells('b.lat')} cy(v), LATERAL ${lendCells('b.lon')} cx(v)
),
lenders AS (
  SELECT cut, country, street_fold, num, un, lat, lon, postcode, ${lendCell('lat')} AS y, ${lendCell('lon')} AS x FROM keyed_raw
  WHERE pc <> '' AND num <> '' AND street_fold <> ''
),
met AS (
  SELECT a.cut, a.country, a.street_fold, a.num, a.un, a.lat, a.lon, l.postcode,
    6371008.8 * sqrt(power(radians(l.lat - a.lat), 2) + power(radians(l.lon - a.lon) * cos(radians((l.lat + a.lat) / 2)), 2)) AS d
  FROM around a JOIN lenders l USING (cut, country, street_fold, num, un, y, x)
),
lent AS (
  SELECT cut, country, street_fold, num, un, lat, lon, min({'d': round(d, 1), 'postcode': postcode}).postcode AS postcode
  FROM met WHERE d <= ${DUPLICATE_RADIUS_M} GROUP BY ALL
),
keyed AS (
  SELECT r.* REPLACE (CASE WHEN r.pc = '' THEN coalesce(l.postcode, r.postcode) ELSE r.postcode END AS postcode)
  FROM keyed_raw r LEFT JOIN lent l
    ON l.cut = r.cut AND l.country = r.country AND l.street_fold = r.street_fold AND l.num = r.num AND l.un = r.un AND l.lat = r.lat AND l.lon = r.lon
)`

/** The order of the conflated file: a town's streets together, and the same on every run. */
const CONFLATED_ORDER = 'ORDER BY locality_fold, street_fold, street_id, number, unit, source_slug, source_id, lat, lon'

/**
 * The conflation query. `keys` is the numbered tuple Parquet, `ids` the
 * NDJSON Bun wrote: `{ k, id, sf, lf }` (street id, folded street, folded
 * locality).
 */
export function conflateSql(input: { staged: string, keys: string, ids: string, sources: SourceTable, out: string, superseded?: readonly string[], towns?: TownFiles }): string {
  return `COPY (
WITH src AS (${sourceTableSql(input.sources)}),
ids AS (SELECT k, CAST(id AS BIGINT) AS street_id, sf AS street_fold, lf AS locality_fold FROM read_json(${quoteSql(input.ids)}, format = 'newline_delimited', columns = {k: 'BIGINT', id: 'VARCHAR', sf: 'VARCHAR', lf: 'VARCHAR'})),
keyed_raw AS (
  SELECT s.*, i.street_id, i.street_fold, i.locality_fold, src.source_rank, src.cut,
    ${postcodeKey('s.postcode')} AS pc, ${compact('s.number')} AS num, ${compact('s.unit')} AS un
  FROM ${stagedRowsSql(input.staged, input.superseded, input.towns)} s
  JOIN read_parquet(${quoteSql(input.keys)}) t
    ON t.region = coalesce(s.region, '') AND t.locality = ${keyLocality('s')} AND t.street = coalesce(s.street, '')
  JOIN ids i ON i.k = t.k
  JOIN src ON src.source_slug = s.source_slug
),
${lentPostcodesSql()},
ranked AS (
  SELECT * REPLACE (${postcodeKey('postcode')} AS pc),
    row_number() OVER w AS pos,
    first_value(lat) OVER w AS a_lat,
    first_value(lon) OVER w AS a_lon,
    first_value(source_slug) OVER w AS a_slug,
    first_value(street) OVER w AS a_street
  FROM keyed
  WINDOW w AS (
    PARTITION BY cut, country, CASE WHEN coalesce(postcode, '') <> '' THEN ${postcodeKey('postcode')} ELSE locality_fold END, street_fold, num, un,
      -- A row without a number says only that its street is there, and by which name: each name stays (#435).
      CASE WHEN number IS NULL THEN concat_ws('|', lower(strip_accents(street)), street_alt) END
    ORDER BY ${placementRankSql()}, source_rank, source_slug, source_id
  )
),
measured AS (
  SELECT *,
    6371008.8 * sqrt(power(radians(lat - a_lat), 2) + power(radians(lon - a_lon) * cos(radians((lat + a_lat) / 2)), 2)) AS d
  FROM ranked
),
flagged AS (
  SELECT *,
    pos > 1 AND d <= ${DUPLICATE_RADIUS_M} AS duplicate,
    min(street_alt) FILTER (WHERE d <= ${DUPLICATE_RADIUS_M}) OVER same AS any_alt,
    min(street) FILTER (WHERE d <= ${DUPLICATE_RADIUS_M} AND lower(strip_accents(street)) <> lower(strip_accents(a_street))) OVER same AS any_street,
    number IS NOT NULL AND max(CASE WHEN d > ${DUPLICATE_RADIUS_M} THEN 1 ELSE 0 END) OVER same = 1 AS ambiguous
  FROM measured
  WINDOW same AS (PARTITION BY cut, country, CASE WHEN pc <> '' THEN pc ELSE locality_fold END, street_fold, num, un)
)
SELECT
  street_id, source_slug, source_id, a_slug AS anchor_slug, duplicate,
  ambiguous AND NOT duplicate AS ambiguous,
  cut, country, region, district, locality, postal_city, post_town, postcode, street, number, unit, lat, lon, placement,
  -- The one that is kept takes over the other name a duplicate of it has.
  CASE WHEN pos = 1 AND number IS NOT NULL THEN coalesce(street_alt, any_alt, any_street) ELSE street_alt END AS street_alt, street_fold, locality_fold
FROM flagged
${CONFLATED_ORDER}
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 1000000)`
}

/**
 * Every staged row is in the conflated file once: a duplicate is marked and not left out, and each
 * join finds one match at most. One that found more once gave the United States 126 million rows too
 * many, unnoticed for hours of the build.
 */
export async function assertEveryRowOnce(country: string, file: string, staged: number): Promise<void> {
  const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM read_parquet(${quoteSql(file)})`))
  if (Number(row!.n) !== staged)
    throw new Error(`${country}: ${staged} rows were staged and ${row!.n} conflated; a join lost rows or repeated them`)
}

export interface PairCount { kept: string, removed: string, rows: number }

export interface ConflateReport {
  conflationVersion: number
  country: string
  stagedSha256: Record<string, string>
  rowsIn: number
  /** Staged rows left out because their source copies another staged one, per slug. Absent in reports before conflation version 3. */
  superseded?: Record<string, number>
  /** Staged rows that name no place, and how many took a neighbour's (#242). Absent for a country with a municipality source and no post towns, and before conflation version 5. */
  placeless?: { missing: number, placed: number }
  /** Settlements, told apart by their postcode and cell, that lie in a municipality of another name (#357). Absent for other countries. */
  settlementTowns?: number
  /** Names of towns that took another spelling of theirs (#484). Absent for other countries. */
  respelledTowns?: number
  /** Rows without a postcode and how many were given one (#348). Absent for the other countries, and before conflation version 10. */
  postcodes?: FilledPostcodes
  /** Streets of a town that took another spelling of them, another source's (#331) or the one with or without small words (#418). Absent in reports before conflation version 8. */
  respelled?: number
  duplicatesRemoved: number
  duplicateRate: number
  ambiguous: number
  /** Conflated rows with a house number: address points. */
  addresses: number
  /** Conflated rows without one: a street's place from a street source (OS Open Names, #26), never an address. Absent in reports before conflation version 2. */
  streetOnly?: number
  /** Conflated addresses placed along an address range or on a parcel (`range`, `parcel`): the coverage level's `interpolated` share (#128). */
  interpolated: number
  streets: number
  /** Duplicates removed per (kept source, removed source). */
  pairs: PairCount[]
  file: string
  bytes: number
  sha256: string
  seconds: number
  conflatedAt: string
}

export interface ConflateOptions {
  buildDir: string
  country: string
  sources: SourceTable
  /** `postTownsFile` of a country that writes the post town (#314). */
  postTowns?: string
  /** Whether a place is called so near a point, for a country whose registers write towns in two ways (#484). */
  isPlace?: IsPlace
  /** `settlementsOf` a country whose register names the settlement and not its municipality (#357). */
  settlements?: readonly Settlement[]
  /** `postcodeFiles` of a country whose register leaves postcodes out, or `registerPostcodeFile` of one that publishes them apart (#348). */
  postcodes?: PostcodeFiles | RegisterPostcodeFile
  /** Ids of other countries already keyed in this build; collisions across countries fail too. */
  registry?: StreetIdRegistry
  onProgress?: (percent: number, message: string) => void | Promise<void>
}

export async function readConflateReport(buildDir: string, country: string): Promise<ConflateReport | undefined> {
  const file = conflateReportFile(buildDir, country)
  return existsSync(file) ? await Bun.file(file).json() as ConflateReport : undefined
}

/**
 * Conflates one country. A country whose report exists is skipped. The
 * intermediate key files are deleted as soon as the join has used them,
 * and the input stays untouched.
 */
export async function conflateCountry(options: ConflateOptions): Promise<{ report: ConflateReport, skipped: boolean }> {
  const country = assertCountry(options.country)
  const { buildDir } = options
  const progress = async (p: number, m: string): Promise<void> => { await options.onProgress?.(p, m) }
  const existing = await readConflateReport(buildDir, country)
  if (existing && existsSync(existing.file))
    return { report: existing, skipped: true }

  const started = performance.now()
  const staged = stagedGlob(buildDir, country)
  const dir = conflateDir(buildDir, country)
  mkdirSync(dir, { recursive: true })
  const keys = join(dir, 'keys.tmp.parquet')
  const ids = join(dir, 'ids.tmp.ndjson')
  const out = conflatedFile(buildDir, country)
  const tmp = `${out}.tmp`
  const keysOut = streetKeysFile(buildDir, country)
  const keysTmp = `${keysOut}.tmp`
  const keyText = join(dir, 'street-keys.tmp.ndjson')
  const placesFile = join(dir, 'places.tmp.parquet')
  const settlementsFile = join(dir, 'settlements.tmp.parquet')
  const codeTownsFile = join(dir, 'code-towns.tmp.parquet')
  const spellingsFile = join(dir, 'town-spellings.tmp.parquet')
  const postTownsSpelled = join(dir, 'post-towns.tmp.parquet')
  const postcodesFound = join(dir, 'postcodes.tmp.parquet')
  const filledTmp = `${out}.filled.tmp`

  const stagedSha256: Record<string, string> = {}
  for await (const f of new Bun.Glob('*.parquet').scan({ cwd: join(buildDir, 'stage', `country=${country}`) }))
    stagedSha256[f] = await sha256File(join(buildDir, 'stage', `country=${country}`, f))
  if (Object.keys(stagedSha256).length === 0)
    throw new Error(`${country}: nothing staged under ${staged}`)

  const perSource = await Array.fromAsync(duckdbRows<{ slug: string, rows: number }>(`SELECT source_slug AS slug, count(*) AS rows FROM read_parquet(${quoteSql(staged)}) GROUP BY source_slug`))
  const copies = supersededSources(perSource.map(s => s.slug))
  /** The sources used, largest first. */
  const order = perSource.filter(s => !copies.includes(s.slug)).sort((a, b) => Number(b.rows) - Number(a.rows) || (a.slug < b.slug ? -1 : 1)).map(s => s.slug)
  const profile = profileFor(country)
  const superseded = Object.fromEntries(copies.map(slug => [slug, Number(perSource.find(s => s.slug === slug)!.rows)]))

  let respelledStreets = 0
  let missingPlaces: { missing: number, placed: number } | undefined
  let settlementTowns: number | undefined
  let respelledTowns: number | undefined
  let filledPostcodes: FilledPostcodes | undefined
  try {
    await progress(2, `${country}: naming places`)
    let { postTowns } = options
    if (postTowns && writesTownsTwice(country))
      respelledTowns = await writeTownSpellings(stagedRowsSql(staged, copies, { postTowns }), options.isPlace ?? (() => false), spellingsFile)
    const spellings = respelledTowns ? spellingsFile : undefined
    if (postTowns && spellings) {
      await duckdbExec(respelledPostTownsSql(postTowns, spellings, postTownsSpelled))
      postTowns = postTownsSpelled
    }
    // A country with municipality polygons (#29) reads the place from them at clustering, which is exact, but not its post town.
    missingPlaces = municipalitySourceOf(country) && !postTowns ? undefined : await findMissingPlaces(stagedRowsSql(staged, copies, { postTowns, spellings }), placesFile, placeColumn(country, postTowns))
    settlementTowns = options.settlements && await writeSettlementTowns(country, stagedRowsSql(staged, copies), options.settlements, settlementsFile)
    if (postTowns && namesCounties(country))
      await duckdbExec(codeTownsSql(stagedRowsSql(staged, copies), codeTownsFile))
    const towns: TownFiles = { places: missingPlaces?.placed ? placesFile : undefined, lent: placeColumn(country, postTowns), postTowns, settlementTowns: settlementTowns ? settlementsFile : undefined, codeTowns: existsSync(codeTownsFile) ? codeTownsFile : undefined, spellings }

    await progress(5, `${country}: listing street keys`)
    await duckdbExec(`${keyTuplesSql(staged, keys, order[0]!, copies, towns, country)};`)

    await progress(15, `${country}: hashing street keys`)
    const registry = options.registry
    const idWriter = freshWriter(ids)
    const keyWriter = freshWriter(keyText)
    let town: Array<Spelling & { k: number, region: string, locality: string, addresses?: number, numbers?: number, spots?: string[] | null, box?: Box }> = []
    let townKey = ''
    let respelled = 0
    const writeTown = (): void => {
      const named = joinSpellings(town, order, profile)
      const unbroken = joinWordBreaks(named.map((name, i) => ({ street: town[i]!.street, name, addresses: Number(town[i]!.addresses ?? 0), sources: town[i]!.sources })), order, profile)
      const spelled = named.map(name => unbroken.get(name) ?? name)
      const whole = joinSmallWords(spelled.map((name, i) => ({ name, addresses: Number(town[i]!.addresses ?? 0), houses: town[i]!.numbers, spots: town[i]!.spots ?? [] })), country, options.isPlace)
      const typed = joinStreetTypes(town.flatMap(({ sources, box }, i) => box ? [{ name: spelled[i]!, sources, ...box }] : []))
      const streets = spelled.map(name => whole.get(name) ?? typed.get(name) ?? name)
      for (const [i, row] of town.entries()) {
        const street = streets[i]!
        if (street !== foldText(row.street))
          respelled++
        const key = canonicalStreetKey({ country, region: row.region, locality: row.locality, street })
        let id: bigint
        let writeKey = true
        if (registry) {
          const before = registry.size
          id = registry.addKey(key)
          writeKey = registry.size !== before
        }
        else {
          id = streetIdOfKey(key)
        }
        const idStr = id.toString()
        idWriter.write(`${JSON.stringify({ k: row.k, id: idStr, sf: street, lf: foldText(row.locality), r: foldText(row.region), n: profile ? canonicalStreet(street, profile).name : street })}\n`)
        if (writeKey)
          keyWriter.write(`${JSON.stringify({ id: idStr, key })}\n`)
      }
      town = []
    }
    for await (const row of duckdbRows<{ k: number, region: string, locality: string, street: string, main: boolean, first: string | null, last: string | null, other: string | null, addresses?: number, numbers?: number, spots?: string[] | null } & Partial<Box>>(`SELECT * FROM read_parquet(${quoteSql(keys)}) ORDER BY k`)) {
      const at = `${foldText(row.region)}|${foldText(row.locality)}`
      if (at !== townKey) {
        writeTown()
        townKey = at
      }
      town.push({ k: row.k, region: row.region, locality: row.locality, street: row.street, other: row.other, addresses: row.addresses, numbers: row.numbers === undefined ? undefined : Number(row.numbers), spots: row.spots, ...(row.south === undefined ? {} : { box: { south: row.south, north: row.north!, west: row.west!, east: row.east!, houses: Number(row.houses), census: row.census! } }), sources: [...new Set([...row.main ? [order[0]!] : [], ...row.first ? [row.first] : [], ...row.last ? [row.last] : []])] })
    }
    writeTown()
    respelledStreets = respelled
    await idWriter.end()
    await keyWriter.end()
    respelledStreets += await respellMisspelt(country, dir, { staged, keys, ids, keyText, superseded: copies, towns })

    await duckdbExec(`COPY (SELECT DISTINCT CAST(id AS BIGINT) AS street_id, key AS street_key FROM read_json(${quoteSql(keyText)}, format = 'newline_delimited', columns = {id: 'VARCHAR', key: 'VARCHAR'}) ORDER BY street_id) TO ${quoteSql(keysTmp)} (FORMAT parquet, COMPRESSION zstd);`)
    rmSync(keyText, { force: true })
    if (!registry) {
      const collisions = await Array.fromAsync(duckdbRows<{ id: string, keys: string[] }>(
        `SELECT CAST(street_id AS VARCHAR) AS id, list(DISTINCT street_key ORDER BY street_key) AS keys FROM read_parquet(${quoteSql(keysTmp)}) GROUP BY street_id HAVING count(DISTINCT street_key) > 1 LIMIT 1`,
      ))
      if (collisions.length > 0)
        throw new StreetIdCollisionError(BigInt(collisions[0]!.id), collisions[0]!.keys[0]!, collisions[0]!.keys[1]!)
    }

    await progress(30, `${country}: deduplicating`)
    await duckdbExec(`SET preserve_insertion_order=true; ${conflateSql({ staged, keys, ids, sources: options.sources, out: tmp, superseded: copies, towns })};`)
    rmSync(keys, { force: true })
    rmSync(ids, { force: true })
    if (options.postcodes) {
      // Last, so neither a street's key nor a duplicate depends on it.
      await progress(70, `${country}: finding missing postcodes`)
      const rows = `read_parquet(${quoteSql(tmp)})`
      const apart = 'register' in options.postcodes
      filledPostcodes = 'register' in options.postcodes
        ? await findRegisterPostcodes(rows, options.postcodes, postcodesFound)
        : await findMissingPostcodes(rows, options.postcodes, postcodesFound)
      if (filledPostcodes.filled) {
        const filled = apart ? registerFilledRowsSql(rows, postcodesFound) : filledRowsSql(rows, postcodesFound)
        const named = postTowns && showsPostTown(country) ? townOfFilledCodeSql(filled, postTowns) : filled
        await duckdbExec(`SET preserve_insertion_order=true; COPY (SELECT * FROM ${named} ${CONFLATED_ORDER}) TO ${quoteSql(filledTmp)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 1000000);`)
        renameSync(filledTmp, tmp)
      }
    }
    await assertEveryRowOnce(country, tmp, order.reduce((sum, slug) => sum + Number(perSource.find(s => s.slug === slug)!.rows), 0))
    renameSync(keysTmp, keysOut)
    renameSync(tmp, out)
  }
  finally {
    for (const f of [keys, ids, tmp, keysTmp, keyText, placesFile, settlementsFile, codeTownsFile, spellingsFile, postTownsSpelled, postcodesFound, filledTmp]) rmSync(f, { force: true })
  }

  await progress(85, `${country}: counting`)
  const [totals] = await Array.fromAsync(duckdbRows<{ rows: number, dup: number, amb: number, addr: number, street_only: number, interp: number, streets: number }>(
    `SELECT count(*) AS rows, count(*) FILTER (WHERE duplicate) AS dup, count(*) FILTER (WHERE ambiguous) AS amb, count(*) FILTER (WHERE NOT duplicate AND number IS NOT NULL) AS addr, count(*) FILTER (WHERE NOT duplicate AND number IS NULL) AS street_only, count(*) FILTER (WHERE NOT duplicate AND number IS NOT NULL AND placement IN ('range', 'parcel')) AS interp, count(DISTINCT street_id) FILTER (WHERE NOT duplicate) AS streets FROM read_parquet(${quoteSql(out)})`,
  ))
  const pairs = (await Array.fromAsync(duckdbRows<PairCount>(
    `SELECT anchor_slug AS kept, source_slug AS removed, count(*) AS rows FROM read_parquet(${quoteSql(out)}) WHERE duplicate GROUP BY ALL ORDER BY rows DESC, kept, removed`,
  ))).map(p => ({ ...p, rows: Number(p.rows) }))
  const rowsIn = Number(totals!.rows)
  const duplicatesRemoved = Number(totals!.dup)
  const report: ConflateReport = {
    conflationVersion: CONFLATION_VERSION,
    country,
    stagedSha256,
    rowsIn,
    superseded,
    ...(missingPlaces ? { placeless: missingPlaces } : {}),
    ...(settlementTowns === undefined ? {} : { settlementTowns }),
    ...(respelledTowns === undefined ? {} : { respelledTowns }),
    ...(filledPostcodes ? { postcodes: filledPostcodes } : {}),
    respelled: respelledStreets,
    duplicatesRemoved,
    duplicateRate: rowsIn ? duplicatesRemoved / rowsIn : 0,
    ambiguous: Number(totals!.amb),
    addresses: Number(totals!.addr),
    streetOnly: Number(totals!.street_only),
    interpolated: Number(totals!.interp),
    streets: Number(totals!.streets),
    pairs,
    file: out,
    bytes: Bun.file(out).size,
    sha256: await sha256File(out),
    seconds: Math.round((performance.now() - started) / 1000),
    conflatedAt: new Date().toISOString(),
  }
  await Bun.write(conflateReportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
  return { report, skipped: false }
}

/** Writes the `(region, written, town)` file of towns to respell (#484). Returns how many there are. */
async function writeTownSpellings(rows: string, isPlace: IsPlace, out: string): Promise<number> {
  const list = `${out}.ndjson`
  const asLines = async (values: readonly object[]): Promise<void> => { await Bun.write(list, values.map(value => `${JSON.stringify(value)}\n`).join('')) }
  try {
    const spellings = await townSpellings(await Array.fromAsync(duckdbRows<WrittenTown>(writtenTownsSql(rows))), isPlace, async (alike) => {
      await asLines(alike)
      const shares = await Array.fromAsync(duckdbRows<{ region: string, a: string, b: string, streets: number, common: number }>(commonStreetsSql(rows, list)))
      return new Map(shares.map(({ region, a, b, streets, common }) => [`${region}|${a}|${b}`, common / streets]))
    })
    if (!spellings.length)
      return 0
    await asLines(spellings)
    await duckdbExec(`COPY (SELECT * FROM read_json(${quoteSql(list)}, format = 'newline_delimited', columns = {region: 'VARCHAR', written: 'VARCHAR', town: 'VARCHAR'})) TO ${quoteSql(out)} (FORMAT parquet)`)
    return spellings.length
  }
  finally {
    rmSync(list, { force: true })
  }
}

/**
 * Gives the houses of a street written with a letter wrong the id of the street they stand in (#483), in the
 * file of `ids` and the one of street keys. Returns how many spellings that were.
 */
async function respellMisspelt(country: string, dir: string, { staged, keys, ids, keyText, superseded, towns }: { staged: string, keys: string, ids: string, keyText: string, superseded: readonly string[], towns: TownFiles }): Promise<number> {
  const pairsFile = join(dir, 'misspelt.tmp.parquet')
  const joinedFile = join(dir, 'misspelt.tmp.ndjson')
  const respelled = `${ids}.respelled`
  try {
    await duckdbExec(`${misspeltPairsSql(ids, pairsFile)};`)
    const pairs = await Array.fromAsync(duckdbRows<MisspeltPair>(`SELECT * FROM read_parquet(${quoteSql(pairsFile)}) ORDER BY a, b`))
    if (!pairs.length)
      return 0
    const numbered = `read_json(${quoteSql(ids)}, format = 'newline_delimited', columns = {k: 'BIGINT', id: 'VARCHAR', sf: 'VARCHAR', lf: 'VARCHAR'})`
    const rows = `(SELECT i.id, s.number, s.lat, s.lon FROM ${stagedRowsSql(staged, superseded, towns)} s
      JOIN read_parquet(${quoteSql(keys)}) t ON t.region = coalesce(s.region, '') AND t.locality = ${keyLocality('s')} AND t.street = coalesce(s.street, '')
      JOIN ${numbered} i ON i.k = t.k)`
    const houses = new Map<string, House[]>()
    for await (const row of duckdbRows<{ id: string, houses: [string, string, string, string][] }>(housesSql(rows, pairsFile)))
      houses.set(row.id, row.houses.map(([number, suffix, lat, lon]) => [Number(number), suffix, Number(lat), Number(lon)]))
    const joined = joinMisspelt(pairs, houses, country)
    if (!joined.size)
      return 0
    await Bun.write(joinedFile, [...joined].map(([id, street]) => `${JSON.stringify({ id, street })}\n`).join(''))
    const moved = `read_json(${quoteSql(joinedFile)}, format = 'newline_delimited', columns = {id: 'VARCHAR', street: 'VARCHAR'})`
    await duckdbExec(`COPY (
      SELECT i.k, coalesce(m.street, i.id) AS id, coalesce(t.sf, i.sf) AS sf, i.lf FROM ${numbered} i
      LEFT JOIN ${moved} m ON m.id = i.id LEFT JOIN (SELECT id, min(sf) AS sf FROM ${numbered} GROUP BY id) t ON t.id = m.street
      ORDER BY i.k
    ) TO ${quoteSql(respelled)} (FORMAT json);`)
    renameSync(respelled, ids)
    const text = `read_json(${quoteSql(keyText)}, format = 'newline_delimited', columns = {id: 'VARCHAR', key: 'VARCHAR'})`
    await duckdbExec(`COPY (SELECT * FROM ${text} t WHERE NOT EXISTS (FROM ${moved} m WHERE m.id = t.id)) TO ${quoteSql(`${keyText}.kept`)} (FORMAT json);`)
    renameSync(`${keyText}.kept`, keyText)
    return joined.size
  }
  finally {
    for (const file of [pairsFile, joinedFile, respelled, `${keyText}.kept`]) rmSync(file, { force: true })
  }
}

export class BuildIdCollisionError extends Error {
  constructor(readonly collisions: Array<{ id: string, keys: string[] }>) {
    super(`Street id collision in the build: ${collisions.slice(0, 5).map(c => `${c.id} is ${c.keys.join(' and ')}`).join('; ')}`)
    this.name = 'BuildIdCollisionError'
  }
}

/**
 * Checks every keyed country of the build together: no id may stand for two
 * keys. Throws `BuildIdCollisionError` naming the first collisions.
 */
export async function assertNoBuildCollisions(buildDir: string, extraFiles: readonly string[] = []): Promise<number> {
  const glob = join(buildDir, 'conflate', 'country=*', 'street-keys.parquet')
  const files = [glob, ...extraFiles].map(quoteSql).join(', ')
  const collisions = await Array.fromAsync(duckdbRows<{ id: string, keys: string[] }>(
    `SELECT CAST(street_id AS VARCHAR) AS id, list(DISTINCT street_key ORDER BY street_key) AS keys FROM read_parquet([${files}]) GROUP BY street_id HAVING count(DISTINCT street_key) > 1 LIMIT 20`,
  ))
  if (collisions.length > 0)
    throw new BuildIdCollisionError(collisions)
  const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(DISTINCT street_id) AS n FROM read_parquet([${files}])`))
  return Number(row!.n)
}
