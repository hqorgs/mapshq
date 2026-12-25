/**
 * The town the post delivers to, for countries that write addresses with it (#314).
 *
 * A US address names its post town, not the municipality the house stands in:
 * 8000 Towers Crescent Drive is in Vienna, VA 22182, though Fairfax County
 * registers it, and 100 Sandy Bottom Road is in Coventry, RI 02816, though the
 * register names no town at all. Of the 115M US addresses of trial release
 * 2026-12-16.6 with a town and a ZIP code, 24.7M named another town than the
 * post does, every one in Virginia and New Jersey among them.
 *
 * An address that names no postal city gets the town of its ZIP code, from
 * GeoNames' postal code file (licence row S30), in a column of its own,
 * `post_town`. One without a ZIP code either takes that of its nearest
 * neighbour (app/Data/MissingPlaces.ts).
 *
 * It is shown where the register names a county, a township or a borough, or
 * nothing. A municipality people write stays: an address in Amherst, NY 14226
 * is not shown in Buffalo, its post town, but is found there. For the same
 * reason a street keeps its municipality in its key, or the Main Streets of
 * both would be one; only a county or a missing name gives way.
 */

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from './duckdb'
import { geonamesSourceFor } from './GeoNames'
import { quoteSql } from './Staging'
import { findZipEntry, zipEntryStream } from './ZipEntry'

/** Countries whose addresses are written with the post town, with the fewest codes their file may hold: a cut-off download must not pass. */
const POST_TOWN_COUNTRIES: Readonly<Record<string, { minCodes: number }>> = {
  US: { minCodes: 35_000 },
}

/** A register's county, which many streets of the same name share. RE2 and JavaScript both read these. */
const COUNTY = ' (county|parish)$'
/** A legal division people do not write in an address. */
const DIVISION = `${COUNTY}|( (township|twp\\.?|borough|plantation)$)|(^(charter township|township|town|borough) of )`

/**
 * New York City's ZIP codes. The post calls Queens by its neighbourhoods
 * (`Flushing`), and results name the borough and city (#236, #239), so their
 * addresses get no town from here.
 */
const NEW_YORK_CITY = '^(10[0-4]|11[1-4]|116)'

export const showsPostTown = (country: string): boolean => country.toUpperCase() in POST_TOWN_COUNTRIES

const inPostTownCountry = (row: string): string => `${row}.country IN (${Object.keys(POST_TOWN_COUNTRIES).map(code => `'${code}'`).join(', ')})`

/** The place that tells a row's street from others of its name; null when it names none. */
export const keyTownSql = (row: string): string =>
  `coalesce(CASE WHEN ${inPostTownCountry(row)} AND regexp_matches(${row}.locality, '${COUNTY}', 'i') THEN coalesce(${row}.postal_city, ${row}.post_town) END, ${row}.locality, ${row}.postal_city, ${row}.post_town)`

/** The town an address is written with, for a ZIP code's own towns. */
export const writtenTownSql = (row: string): string =>
  `CASE WHEN ${inPostTownCountry(row)} AND (${row}.locality IS NULL OR regexp_matches(${row}.locality, '${DIVISION}', 'i')) THEN coalesce(${row}.postal_city, ${row}.post_town, ${row}.locality) ELSE ${row}.locality END`

const division = new RegExp(DIVISION, 'i')

export interface TownsOfStreet {
  country: string
  /** The municipality its register names. */
  locality?: string | null
  /** The postal city its register names. */
  postalCity?: string | null
  /** The municipality whose outline it lies in. */
  municipality?: string | null
  /** The town of its ZIP code. */
  postTown?: string | null
}

/** The town a street is shown with. */
export function shownTown({ country, locality, postalCity, municipality, postTown }: TownsOfStreet): string | undefined {
  if (!showsPostTown(country))
    return locality ?? postalCity ?? municipality ?? undefined
  const written = (town?: string | null): string | undefined => town && !division.test(town) ? town : undefined
  return written(locality) ?? postalCity ?? (locality ? undefined : written(municipality)) ?? postTown ?? locality ?? municipality ?? undefined
}

export const postTownsUrl = (country: string): string => `https://download.geonames.org/export/zip/${country.toUpperCase()}.zip`

/** Military mail (`FPO AA`) goes to no town, and a few codes list it beside one. */
const NO_TOWN = '^(APO|FPO|DPO)( |$)'

export interface PostTownOptions {
  country: string
  cacheDir: string
  /** Slugs of the sources a build may use. */
  approved: ReadonlySet<string>
  fetch?: typeof fetch
  minCodes?: number
}

/** The country's `(postcode, region, town)` Parquet file, fetched once; undefined for a country that has none, or whose source is not approved. */
export async function postTownsFile(options: PostTownOptions): Promise<string | undefined> {
  const country = options.country.toUpperCase()
  const known = POST_TOWN_COUNTRIES[country]
  if (!known || !geonamesSourceFor(country, options.approved))
    return undefined
  const file = join(options.cacheDir, `post-towns-${country}.parquet`)
  if (existsSync(file))
    return file
  mkdirSync(options.cacheDir, { recursive: true })
  const response = await (options.fetch ?? fetch)(postTownsUrl(country))
  if (!response.ok)
    throw new Error(`GeoNames postal codes of ${country}: download answered ${response.status}`)
  // Two countries' jobs can run at once: a half-written file must never be read.
  const own = join(options.cacheDir, `post-towns-${country}.${process.pid}`)
  const [zip, text, partial] = [`${own}.zip`, `${own}.txt`, `${own}.parquet`]
  try {
    await Bun.write(zip, response)
    const entry = findZipEntry(zip, `${country}.txt`)
    if (!entry)
      throw new Error(`GeoNames postal codes of ${country}: the archive holds no ${country}.txt`)
    await Bun.write(text, new Response(zipEntryStream(zip, entry)))
    // country, postal code, place name, admin name 1, admin code 1, …
    await duckdbExec(`COPY (
  SELECT column01 AS postcode, any_value(column04) AS region, min(trim(column02)) AS town
  FROM read_csv(${quoteSql(text)}, delim = '\t', header = false, all_varchar = true, quote = '', names = ['column00', 'column01', 'column02', 'column03', 'column04', 'column05', 'column06', 'column07', 'column08', 'column09', 'column10', 'column11'])
  WHERE trim(column02) <> '' AND NOT regexp_matches(column02, ${quoteSql(NO_TOWN)}) AND NOT regexp_matches(column01, ${quoteSql(NEW_YORK_CITY)})
  GROUP BY column01 HAVING count(DISTINCT trim(column02)) = 1
  ORDER BY column01
) TO ${quoteSql(partial)} (FORMAT parquet)`)
    const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM read_parquet(${quoteSql(partial)})`))
    const least = options.minCodes ?? known.minCodes
    if (row!.n < least)
      throw new Error(`GeoNames postal codes of ${country}: ${row!.n} codes with a town, fewer than the ${least} expected`)
    renameSync(partial, file)
    return file
  }
  finally {
    for (const f of [zip, text, partial]) rmSync(f, { force: true })
  }
}

/** `rows` (a FROM clause) with a `post_town` column: the town of its code for each row that names no postal city. */
export function postTownRowsSql(rows: string, postTowns?: string): string {
  if (!postTowns)
    return `(SELECT s.*, CAST(NULL AS VARCHAR) AS post_town FROM ${rows} s)`
  return `(SELECT s.*, CASE WHEN s.postal_city IS NULL THEN t.town END AS post_town FROM ${rows} s LEFT JOIN read_parquet(${quoteSql(postTowns)}) t
    ON t.postcode = left(trim(s.postcode), 5) AND (s.region IS NULL OR t.region = s.region))`
}
