/**
 * Postcodes for registers that leave them out (#348).
 *
 * Italy's and Serbia's registers give no address a postcode, and eight of
 * Germany's sixteen neither: 44 million addresses of release 2026-12-13.2 were
 * answered without one. Two sources the build uses already know them:
 *
 * - GeoNames' postal files (licence row S30) list the codes of each town. A
 *   town with one code has it at every address, if most of the `ASKED`
 *   businesses nearest to it say so too.
 * - Businesses (Overture places, S48) state their own code and have a
 *   position. In a town with several codes, or none listed, all `ASKED`
 *   nearest have to give the same one.
 *
 * GeoNames does not know every code of every town: Bitterfeld-Wolfen has only
 * 06731 there, and half of it lies in 06749. A code that `SAID_AT_LEAST` places
 * with businesses in a town give, and `SAID_SHARE` of them all, is the town's
 * too, which then has several (#378).
 *
 * Every other address stays without a postcode. Measured on six countries
 * whose registers do give them (Overture 2026-12-16.0), the rule is right for
 * 99.8% of Germany's and Portugal's addresses, 99.7% of Austria's, 99.4% of
 * Slovakia's and Slovenia's and 98.8% of Czechia's. A town's one code that no
 * business confirms is right for 75% of them in Czechia and 84% in Austria.
 * Greece has no postal file at GeoNames, so all three businesses have to agree
 * everywhere (#387): right for 99.2% of the codes three cities publish
 * themselves, and it gives 57% of the addresses one.
 * One the register gives is never changed: those only tell how often the rule
 * is right, and a country where that is less than `RIGHT_SHARE` takes none.
 *
 * Estonia's register has none either, but its codes are of single streets and
 * houses, which neither source tells well: businesses contradict the listed
 * code of a quarter of its villages' addresses. It publishes them in a file of
 * their own, which app/Data/RegisterPostcodes.ts reads.
 *
 * The United States' registers leave 8.3 million addresses without a ZIP code,
 * so that `190 Center St, New Braunfels 78130` answered another state's Center
 * Street (#362). There the Census says the ZIP code of each side of a block
 * that has house numbers (app/Data/TigerRanges.ts), and the `ASKED` nearest
 * within `BLOCK_M` have to agree. In the country no three blocks are that near:
 * 2.75 million addresses stayed without one, 350,000 of them without a town
 * either. They take the ZIP code of the area they lie well inside, by the
 * outlines the Census draws, where the codes known in that area confirm it
 * (#407, `PostcodeFiles.areas`).
 *
 * This runs on the conflated rows, after the streets have their keys and the
 * duplicates are found, so no id depends on a code from here. As with the
 * house numbers (app/Data/BusinessHouses.ts), only a business's code, country
 * and point are read, records Foursquare contributed to are left out, and
 * `HELD_OUT` stays unread for the accuracy run.
 */

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { HELD_OUT } from './bench/recall'
import { insideCountrySql } from './CountryBounds'
import { duckdbExec, duckdbRows } from './duckdb'
import { geonamesSourceFor } from './GeoNames'
import { withPostalFile } from './PostTowns'
import { assertCountry, meanSql, quoteSql } from './Staging'

interface PostcodeCountry {
  /** The fewest codes the country's postal file may hold: a cut-off download must not pass. None where GeoNames has no such file. */
  minCodes?: number
  /** A town's old code that was split into new ones, and those: where businesses write both, the old one says nothing. */
  split?: { old: string, into: string }
}

/** Countries whose register leaves out most postcodes. All write five digits. */
export const POSTCODE_COUNTRIES: Readonly<Record<string, PostcodeCountry>> = {
  DE: { minCodes: 10_000 },
  IT: { minCodes: 4_500 },
  RS: { minCodes: 1_000 },
  // Corfu's 491 00 became 491 31 to 33, and half the town still writes it; Preveza's 481 00 was never split.
  GR: { split: { old: '^\\d{2}100$', into: '^\\d{2}13\\d$' } },
}
const CODE = '^\\d{5}$'

/** How many of the nearest businesses are asked. */
export const ASKED = 3
/** A code is a town's or a business's only this near to the code's own point: farther off it is a mistake, or a town of the same name. */
const CODE_KM = 20
/** How many places with businesses, and what share of the town's, have to give a code before it counts as one of the town's. */
const SAID_AT_LEAST = 10
const SAID_SHARE = 0.1
/** The share of known postcodes the rule must give back, once there are `CHECKED_AT_LEAST` to compare. */
export const RIGHT_SHARE = 0.99
export const CHECKED_AT_LEAST = 1_000

/** Addresses are asked for together by squares of about 100 m, and businesses looked for in the 3 by 3 squares of about 550 m around. */
const SPOT_LAT = 0.001
const SPOT_LON = 0.0016
const NEAR = 5

const metres = (a: string, b: string): string =>
  `(111195 * sqrt(pow(${a}.lat - ${b}.lat, 2) + pow((${a}.lon - ${b}.lon) * cos(radians(${b}.lat)), 2)))`
const cell = (value: string, size: number): string => `CAST(floor(${value} / ${size}) AS INTEGER)`
/** A town's name as the two sources both write it: `Hannover, Landeshauptstadt`, `Weiden i.d. OPf.` and `Halle (Saale)` lose what follows the name. */
const townKey = (name: string): string => `trim(regexp_replace(lower(strip_accents(regexp_replace(${name}, '[,(/].*$', ''))), '[^\\p{L}\\p{N}]+', ' ', 'g'))`

export interface PostcodeFiles {
  /** `(code, town, lat, lon)` of GeoNames; none where every point asked is itself a source for the code. */
  codes?: string
  /** `(code, lat, lon)` of what is asked: businesses, or the Census' blocks. */
  businesses: string
  /** `(code, town, lat, lon)` of the codes that businesses give with a town's name, beside those of `codes`. */
  said?: string
  /** How near, in metres, all that are asked have to be. */
  within?: number
  /** The share of known postcodes to give back, where it is not `RIGHT_SHARE`. */
  rightShare?: number
  /** `(code, wkb)` outlines of the codes, asked where the nearest say nothing. */
  areas?: string
  /** Asks about one in so many squares whose addresses all have a postcode; every one when left out. */
  checkOneIn?: number
}

/**
 * How near a block has to be to say an address's ZIP code. Within 200 m the
 * rule gives back 99.4% of the known codes of twelve counties (Overture
 * 2026-12-16.0, TIGER 2025), 98.0% in the worst of them (Jefferson, Alabama)
 * and 99.7% in the best, and 95% between 300 and 500 m. It fills 94% of the
 * missing ones around Birmingham, Denver, San Antonio and Oakland.
 */
export const BLOCK_M = 200
/** What the rule must give back there: two ZIP codes often meet in the middle of a street, and a neighbour's still leads to the right town. */
export const BLOCK_RIGHT_SHARE = 0.98
/** 118 million addresses have a ZIP code: asking about each would take the builder hours, and 2 million tell as much. */
const BLOCK_CHECK_ONE_IN = 50

/**
 * An address on the edge of a ZIP code's area may well have the code across
 * the road, so every point this far to its north, south, east and west has to
 * lie in the area too. Of 975,578 US addresses with a code of their own
 * (Overture 2026-12-16.0, TIGER 2026) 98.0% have that of the area they lie in,
 * and 98.8% of those this far inside.
 */
const INSIDE_M = 150
/**
 * The areas are of 2020. ZIP codes split since are right for half their
 * addresses or fewer (85142 beside Phoenix, 77803 in Bryan), and the codes
 * known inside one tell: where this share of them is the area's, 99% of the
 * addresses are right, and 95 to 99% in thinly settled country.
 */
export const AREA_CONFIRMED = 0.9
/** Fewer known codes than this confirm nothing. */
export const AREA_ASKED = 5
/** One block side in so many is asked: every area still has hundreds. */
const AREA_BLOCK_ONE_IN = 8
/**
 * What the areas must give back of the codes known where the blocks say nothing, which is the country and the edges
 * of towns: 97.5% of 268,795 there (Overture 2026-12-16.0). 2.14 million addresses get theirs this way.
 */
export const AREA_RIGHT_SHARE = 0.97

/** The outlines of a Census ZIP code area file as `(code, wkb)`, made once for each file. */
export async function postcodeAreas(zip: string): Promise<string> {
  const out = zip.replace(/\.zip$/, '.parquet')
  if (existsSync(out))
    return out
  const partial = `${out}.${process.pid}`
  try {
    const shp = `${zip.replace(/^.*\//, '').replace(/\.zip$/, '')}.shp`
    await duckdbExec(`INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
COPY (SELECT ZCTA5CE20 AS code, ST_AsWKB(geom) AS wkb FROM ST_Read(${quoteSql(`/vsizip/${zip}/${shp}`)})) TO ${quoteSql(partial)} (FORMAT parquet, COMPRESSION zstd);`)
    renameSync(partial, out)
    return out
  }
  finally {
    rmSync(partial, { force: true })
  }
}

/** The ZIP code and middle of every block side of the staged ranges, one per code and 50 metres, beside the outlines of `areas`; undefined without ranges, or in another country. */
export async function blockPostcodes(country: string, ranges: string, out: string, areas?: string): Promise<PostcodeFiles | undefined> {
  if (country !== 'US' || !existsSync(ranges))
    return undefined
  await duckdbExec(`COPY (
  SELECT DISTINCT zip AS code, round((start_lat_e6 + end_lat_e6) / 2e6 * 2000) / 2000 AS lat, round((start_lng_e6 + end_lng_e6) / 2e6 * 1400) / 1400 AS lon
  FROM read_parquet(${quoteSql(ranges)}) WHERE regexp_matches(zip, ${quoteSql(CODE)}) ORDER BY lat, lon, code
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd)`)
  return { businesses: out, within: BLOCK_M, rightShare: BLOCK_RIGHT_SHARE, checkOneIn: BLOCK_CHECK_ONE_IN, ...areas ? { areas } : {} }
}

export interface PostcodeFilesOptions {
  country: string
  cacheDir: string
  /** Slugs of the sources a build may use. */
  approved: ReadonlySet<string>
  /** The places theme and its release; absent while the country's places source is not cleared for ingest. */
  businesses?: { places: string, release: string }
  fetch?: typeof fetch
  minCodes?: number
}

/** New codes that this many points have are no slips of the pen. */
const SPLIT_AT_LEAST = 20

/** Greeks write `106 71` as often as `10671`. */
const GIVEN = `replace(trim(addresses[1].postcode), ' ', '')`

/**
 * Writes the code and point of every business of `country`, one per code and 50 metres: a shopping street says it once.
 * `said` gets the codes that enough of them give with the same town.
 */
export function businessPostcodesSql(input: { places: string, country: string, out: string, said: string }): string {
  const country = assertCountry(input.country)
  const split = POSTCODE_COUNTRIES[country]?.split
  return `CREATE TEMP TABLE given AS
  SELECT DISTINCT ${GIVEN} AS code, ${townKey(`coalesce(addresses[1].locality, '')`)} AS town, round((bbox.ymin + bbox.ymax) / 2 * 2000) / 2000 AS lat, round((bbox.xmin + bbox.xmax) / 2 * 1400) / 1400 AS lon
  FROM read_parquet(${quoteSql(input.places)}, hive_partitioning = 0)
  WHERE ${insideCountrySql(country, 'bbox.xmin', 'bbox.ymin')}
    AND upper(addresses[1].country) = ${quoteSql(country)}
    AND regexp_matches(${GIVEN}, ${quoteSql(CODE)})
    AND len(list_filter(sources, lambda s: s.dataset ILIKE '%foursquare%')) = 0
    AND NOT ${HELD_OUT};
COPY (
  SELECT code, town, median(lat) AS lat, median(lon) AS lon FROM given WHERE town <> '' GROUP BY code, town
  QUALIFY count(*) >= ${SAID_AT_LEAST} AND count(*) >= ${SAID_SHARE} * sum(count(*)) OVER (PARTITION BY town) ORDER BY code, town
) TO ${quoteSql(input.said)} (FORMAT parquet);
COPY (
  SELECT DISTINCT code, lat, lon FROM given${split ? ` WHERE NOT (regexp_matches(code, ${quoteSql(split.old)}) AND left(code, 2) IN (SELECT left(code, 2) FROM given WHERE regexp_matches(code, ${quoteSql(split.into)}) GROUP BY left(code, 2) HAVING count(*) >= ${SPLIT_AT_LEAST}))` : ''}
  ORDER BY lat, lon, code
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd)`
}

/** The files the rule reads, each made once; undefined for a country that needs none, or one of whose sources is not approved. */
export async function postcodeFiles(options: PostcodeFilesOptions): Promise<PostcodeFiles | undefined> {
  const country = options.country.toUpperCase()
  const known = POSTCODE_COUNTRIES[country]
  if (!known || !options.businesses || (known.minCodes && !geonamesSourceFor(country, options.approved)))
    return undefined
  mkdirSync(options.cacheDir, { recursive: true })
  const codes = known.minCodes ? join(options.cacheDir, `postcodes-${country}.parquet`) : undefined
  if (codes && !existsSync(codes)) {
    const partial = `${codes}.${process.pid}`
    try {
      await withPostalFile({ country, cacheDir: options.cacheDir, fetch: options.fetch }, file => duckdbExec(`COPY (
  SELECT DISTINCT trim(column01) AS code, ${townKey('column02')} AS town, TRY_CAST(column09 AS DOUBLE) AS lat, TRY_CAST(column10 AS DOUBLE) AS lon
  FROM ${file} WHERE regexp_matches(trim(column01), ${quoteSql(CODE)}) AND TRY_CAST(column09 AS DOUBLE) IS NOT NULL AND TRY_CAST(column10 AS DOUBLE) IS NOT NULL
  ORDER BY code, town
) TO ${quoteSql(partial)} (FORMAT parquet)`))
      const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(DISTINCT code)::INTEGER AS n FROM read_parquet(${quoteSql(partial)})`))
      const least = options.minCodes ?? known.minCodes!
      if (row!.n < least)
        throw new Error(`GeoNames postal codes of ${country}: ${row!.n} codes with a position, fewer than the ${least} expected`)
      renameSync(partial, codes)
    }
    finally {
      rmSync(partial, { force: true })
    }
  }
  const { places, release } = options.businesses
  const businesses = join(options.cacheDir, `business-postcodes-2-${release}-${country}.parquet`)
  const said = join(options.cacheDir, `business-towns-${release}-${country}.parquet`)
  if (!existsSync(businesses) || !existsSync(said)) {
    const partial = `${businesses}.${process.pid}`
    try {
      await duckdbExec(businessPostcodesSql({ places, country, out: partial, said: `${partial}.said` }), { s3: places.startsWith('s3://') })
      renameSync(`${partial}.said`, said)
      renameSync(partial, businesses)
    }
    finally {
      rmSync(partial, { force: true })
      rmSync(`${partial}.said`, { force: true })
    }
  }
  return { ...codes ? { codes, said } : {}, businesses }
}

export interface FilledPostcodes {
  /** Rows whose register gives no postcode, and how many got one here. */
  missing: number
  filled: number
  /** Rows with a code of the register the rule had an answer for, and how many it gave back. */
  checked: number
  right: number
  /** Of those filled, by the one code of their town, and by the businesses in a town without one. */
  byTown?: number
  byBusinesses?: number
  /** Of those filled, by the area they lie in; and the rows with a code of the register that rule had an answer for, and how many it gave back. */
  byArea?: number
  areaChecked?: number
  areaRight?: number
  /** Rows whose town has one code that businesses near them do not confirm, left without one. */
  disagreeing?: number
  /** Of those filled from a register's own postcode file, by its entry at that point, of that name, and by its three nearest (app/Data/RegisterPostcodes.ts). */
  byPoint?: number
  byName?: number
  byNeighbours?: number
}

/** Whether the rule gives back the register's own codes often enough; with too few to compare, the other countries speak for it. */
export const postcodesAgree = (counts: Pick<FilledPostcodes, 'checked' | 'right'>, share = RIGHT_SHARE): boolean =>
  counts.checked < CHECKED_AT_LEAST || counts.right / counts.checked >= share

/**
 * The statements that find the area of each square the nearest blocks say nothing of (`by_area`). Half of the squares
 * with a code of their own confirm the areas together with the blocks, and the other half tell how often they are right.
 */
function byAreaSql(areas: string, blocks: string): string {
  const own = `known > 0 AND regexp_matches(own, ${quoteSql(CODE)})`
  const votes = 'hash(x, y) % 2 = 0'
  const [north, east] = [INSIDE_M / 111_195, `${INSIDE_M} / (111195 * cos(radians(f.lat)))`]
  return `INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
CREATE TEMP TABLE outlines AS SELECT code, ST_GeomFromWKB(wkb) AS geom FROM read_parquet(${quoteSql(areas)});
CREATE TEMP TABLE confirmed AS
  SELECT o.code FROM (
    SELECT code, lat, lon FROM read_parquet(${quoteSql(blocks)}) WHERE hash(lat, lon) % ${AREA_BLOCK_ONE_IN} = 0
    UNION ALL SELECT own, lat, lon FROM spots WHERE ${own} AND ${votes}
  ) v JOIN outlines o ON ST_Contains(o.geom, ST_Point(v.lon, v.lat))
  GROUP BY o.code HAVING count(*) >= ${AREA_ASKED} AND count(*) FILTER (v.code = o.code) >= ${AREA_CONFIRMED} * count(*);
CREATE TEMP TABLE trusted AS SELECT * FROM outlines SEMI JOIN confirmed USING (code);
CREATE TEMP TABLE in_area AS
  SELECT p.y, p.x, p.town, any_value(p.checking) AS checking, any_value(p.known) AS known, any_value(p.own) AS own, any_value(t.code) AS code
  FROM (
    SELECT f.y, f.x, f.town, f.known, f.own, ${own} AND NOT (${votes}) AS checking, ST_Point(f.lon + d.east * ${east}, f.lat + d.north * ${north}) AS point
    FROM found f, (VALUES (0, 0), (0, 1), (0, -1), (1, 0), (-1, 0)) d(east, north)
    WHERE f.code IS NULL AND (f.missing > 0 OR (${own} AND NOT (${votes})))
  ) p JOIN trusted t ON ST_Contains(t.geom, p.point)
  GROUP BY p.y, p.x, p.town HAVING count(*) = 5 AND count(DISTINCT t.code) = 1;
CREATE TEMP TABLE by_area AS
  SELECT y, x, town, code, checking, (SELECT coalesce(sum(known), 0) < ${CHECKED_AT_LEAST} OR sum(known) FILTER (code = own) >= ${AREA_RIGHT_SHARE} * sum(known) FROM in_area WHERE checking) AS used
  FROM in_area`
}

/**
 * The statements that write `(y, x, town, code)` for each square of `rows` with a postcode by the rule, and the
 * counts. The squares name their groups: `GROUP BY ALL` also takes the columns `HAVING` reads, so each point was
 * a square of its own, and `filledRowsSql` gave an address one copy for every point beside it.
 */
export function missingPostcodesSql(input: { rows: string, files: PostcodeFiles, out: string, counts: string }): string {
  const { rows, files } = input
  return `CREATE TEMP TABLE codes AS ${files.codes ? `SELECT * FROM read_parquet(${quoteSql(files.codes)})` : 'SELECT \'\' AS code, \'\' AS town, 0.0 AS lat, 0.0 AS lon WHERE false'};
-- Counted by code first: ranking them within a group keeps every address in memory.
CREATE TEMP TABLE by_code AS
  SELECT ${cell('lat', SPOT_LAT)} AS y, ${cell('lon', SPOT_LON)} AS x, ${townKey(`coalesce(locality, postal_city, '')`)} AS town, left(nullif(trim(postcode), ''), 5) AS own, coalesce(postcode, '') = '' AS bare,
    count(*) AS n, sum(CAST(round(lat * 1e7) AS BIGINT)) AS lat_e7, sum(CAST(round(lon * 1e7) AS BIGINT)) AS lon_e7
  FROM ${rows} GROUP BY y, x, town, own, bare;
CREATE TEMP TABLE spots AS
  SELECT y, x, town, sum(lat_e7) / (sum(n) * 1e7) AS lat, sum(lon_e7) / (sum(n) * 1e7) AS lon,
    coalesce(sum(n) FILTER (bare), 0)::BIGINT AS missing, arg_min(own, (-n, own)) FILTER (own IS NOT NULL) AS own, coalesce(sum(n) FILTER (NOT bare), 0)::BIGINT AS known
  FROM by_code GROUP BY y, x, town${files.checkOneIn ? ` HAVING bool_or(bare) OR hash(y, x) % ${files.checkOneIn} = 0` : ''};
CREATE TEMP TABLE by_town AS
  SELECT s.y, s.x, s.town, min(c.code) AS code FROM spots s JOIN (SELECT * FROM codes${files.said ? ` UNION ALL SELECT code, town, lat, lon FROM read_parquet(${quoteSql(files.said)}) SEMI JOIN codes USING (code)` : ''}) c ON c.town = s.town AND c.town <> ''
  WHERE ${metres('s', 'c')} <= ${CODE_KM * 1000} GROUP BY ALL HAVING count(DISTINCT c.code) = 1;
CREATE TEMP TABLE shops AS
  SELECT b.*, ${cell('b.lat', SPOT_LAT * NEAR)} AS ny, ${cell('b.lon', SPOT_LON * NEAR)} AS nx
  FROM read_parquet(${quoteSql(files.businesses)}) b${files.codes ? ` JOIN (SELECT code, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon FROM codes GROUP BY code) c USING (code) WHERE ${metres('b', 'c')} <= ${CODE_KM * 1000}` : ''};
CREATE TEMP TABLE by_shops AS
  SELECT s.y, s.x, s.town, arg_min(b.code, (${metres('b', 's')}, b.code), ${ASKED}) AS near
  FROM (SELECT *, ${cell('lat', SPOT_LAT * NEAR)} + dy.v AS ny, ${cell('lon', SPOT_LON * NEAR)} + dx.v AS nx FROM spots, (VALUES (-1), (0), (1)) dy(v), (VALUES (-1), (0), (1)) dx(v)) s
  JOIN shops b ON b.ny = s.ny AND b.nx = s.nx${files.within ? ` WHERE ${metres('b', 's')} <= ${files.within}` : ''} GROUP BY ALL;
CREATE TEMP TABLE found AS
  SELECT s.*, t.code AS town_code, b.near, CASE WHEN t.code IS NULL THEN if(len(b.near) = ${ASKED} AND list_unique(b.near) = 1, b.near[1], NULL)
    WHEN 2 * len(list_filter(b.near, lambda given: given = t.code)) > len(b.near) THEN t.code END AS code
  FROM spots s LEFT JOIN by_town t USING (y, x, town) LEFT JOIN by_shops b USING (y, x, town);
${files.areas ? byAreaSql(files.areas, files.businesses) : 'CREATE TEMP TABLE by_area AS SELECT y, x, town, code, false AS checking, false AS used FROM found WHERE false'};
CREATE TEMP TABLE answers AS
  SELECT f.* EXCLUDE (code), coalesce(f.code, CASE WHEN a.used THEN a.code END) AS code, f.code AS near_code, a.code AS area_code, coalesce(a.checking, false) AS checking
  FROM found f LEFT JOIN by_area a USING (y, x, town);
COPY (SELECT coalesce(sum(missing), 0)::BIGINT AS missing, coalesce(sum(missing) FILTER (code IS NOT NULL), 0)::BIGINT AS filled,
  coalesce(sum(missing) FILTER (near_code IS NOT NULL AND town_code IS NOT NULL), 0)::BIGINT AS by_town, coalesce(sum(missing) FILTER (near_code IS NOT NULL AND town_code IS NULL), 0)::BIGINT AS by_businesses,
  coalesce(sum(missing) FILTER (near_code IS NULL AND town_code IS NOT NULL AND len(near) > 0), 0)::BIGINT AS disagreeing,
  coalesce(sum(known) FILTER (near_code IS NOT NULL), 0)::BIGINT AS checked, coalesce(sum(known) FILTER (near_code = own), 0)::BIGINT AS right_ones,
  coalesce(sum(missing) FILTER (near_code IS NULL AND code IS NOT NULL), 0)::BIGINT AS by_area,
  coalesce(sum(known) FILTER (checking), 0)::BIGINT AS area_checked, coalesce(sum(known) FILTER (checking AND area_code = own), 0)::BIGINT AS area_right FROM answers) TO ${quoteSql(input.counts)} (FORMAT json);
COPY (SELECT y, x, town, code FROM answers WHERE code IS NOT NULL AND missing > 0 ORDER BY y, x, town) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd);`
}

/** `rows` (a FROM clause) with the codes of `found` where a row has none. An equality only, as in `postTownRowsSql`: a row with a code has no key. */
export function filledRowsSql(rows: string, found: string): string {
  return `(SELECT s.* REPLACE (coalesce(nullif(trim(s.postcode), ''), f.code) AS postcode) FROM ${rows} s LEFT JOIN read_parquet(${quoteSql(found)}) f
    ON f.y = CASE WHEN coalesce(trim(s.postcode), '') = '' THEN ${cell('s.lat', SPOT_LAT)} END AND f.x = ${cell('s.lon', SPOT_LON)} AND f.town = ${townKey(`coalesce(s.locality, s.postal_city, '')`)})`
}

/** Finds the postcodes for `rows` and writes them to `found`; the counts say 0 filled where the rule is not right often enough here. */
export async function findMissingPostcodes(rows: string, files: PostcodeFiles, found: string): Promise<FilledPostcodes> {
  const countsFile = `${found}.json`
  try {
    await duckdbExec(missingPostcodesSql({ rows, files, out: found, counts: countsFile }))
    const c = await Bun.file(countsFile).json() as Record<'missing' | 'filled' | 'by_town' | 'by_businesses' | 'disagreeing' | 'checked' | 'right_ones' | 'by_area' | 'area_checked' | 'area_right', number>
    const counts = { missing: Number(c.missing), filled: Number(c.filled), byTown: Number(c.by_town), byBusinesses: Number(c.by_businesses), disagreeing: Number(c.disagreeing), checked: Number(c.checked), right: Number(c.right_ones),
      ...files.areas ? { byArea: Number(c.by_area), areaChecked: Number(c.area_checked), areaRight: Number(c.area_right) } : {} }
    return postcodesAgree(counts, files.rightShare) ? counts : { ...counts, filled: 0, byTown: 0, byBusinesses: 0, ...files.areas ? { byArea: 0 } : {} }
  }
  finally {
    rmSync(countsFile, { force: true })
  }
}
