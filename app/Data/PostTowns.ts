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
 * An address gets the town of its ZIP code, from GeoNames' postal code file
 * (licence row S30), in a column of its own, `post_town`; also one whose
 * register does name a postal city, since registers often write the suburb
 * there: 2727 South Hurstbourne Parkway, 40220, is filed under Jeffersontown,
 * and its people write Louisville (#370). One without a ZIP code either takes that of its nearest
 * neighbour (app/Data/MissingPlaces.ts), and where none is near that of the ZIP code
 * the Census blocks around it give it (`townOfFilledCodeSql`).
 *
 * It is shown where the register names a county, a township or a borough, or
 * nothing. A municipality people write stays: an address in Amherst, NY 14226
 * is not shown in Buffalo, its post town, but is found there. For the same
 * reason a street keeps its municipality in its key, or the Main Streets of
 * both would be one; only a county or a missing name gives way.
 *
 * Canada's register names one town, and in Quebec that is the city of today:
 * a street in Hull is filed under Gatineau, one in Sainte-Foy under Québec
 * (#324). People still write the old name. GeoNames gives it for the first
 * three characters of a postal code, and a Canadian street is found by it, and
 * keyed and shown as before. In rural Alberta it names the county, for 61,000
 * addresses, and people write the village of the post office: an address in
 * Mountain View County, T0M 0K0, is in Bowden. The register's own houses in
 * Bowden have that code too, so its rows name the town of a code
 * (`codeTownsSql`), and GeoNames that of a town's own codes (#316).
 *
 * Finland, Switzerland, Luxembourg and Denmark name the village or the post
 * office, and people often write the municipality: Hyllykalliontie is in
 * Hyllykallio, 60510, and its people write Seinäjoki. Of the addresses that
 * businesses give and a search missed, that was the reason for 35 of 53 in
 * Finland and 41 of 67 in Luxembourg (#319). GeoNames has the municipality of
 * each postcode, and a street is found by it too.
 *
 * Portugal's register names the parish or the place of the post office, 53% of
 * its addresses in a municipality of another name: Angeja is in Albergaria-a-Velha.
 * Croatia's names the settlement, and its people write the municipality or the
 * post office: Palit 230 is written 51280 Rab. A Croatian settlement's
 * municipality (app/Data/Settlements.ts) goes before its post office (#357).
 *
 * Belgium's names today's municipality, and people write the one before the
 * mergers of 1977: 2100 Deurne is in Antwerpen, 3001 Heverlee in Leuven (#361).
 * A code that several of those share tells none of them.
 */

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from './duckdb'
import { geonamesSourceFor } from './GeoNames'
import { settlementCell } from './Settlements'
import { quoteSql } from './Staging'
import { findZipEntry, zipEntryStream } from './ZipEntry'

interface PostTownCountry {
  /** The fewest codes the country's file may hold: a cut-off download must not pass. */
  minCodes: number
  /** Characters of a postcode that name the town. */
  codeLength: number
  /** The codes to read, a regular expression; every one when left out. */
  codes?: string
  /** The codes to leave out. */
  without?: string
  /** What a code starts with in the file and not in an address: `L-4950`. */
  codePrefix?: string
  /** The file's column with the town: the place, unless the municipality is asked for. */
  column?: string
  /** The file writes regions with the register's codes (`VA`), so one that differs is a mistake in the row. */
  regionCodes?: boolean
  /** Addresses are written with this town. Without it a street is only found by it. */
  shown: boolean
  /** A DuckDB expression for the town in a file's place name, null for a name that is none. */
  town?: (name: string) => string
}

/**
 * The town in a Canadian name: `Hull Southwest`, `Quebec City Inner North`, `Cap-de-la-Madeleine
 * Central and southeast` and `Willowdale East (Willowdale)` without the part of town. Offices with
 * a code of their own (`Quebec Provincial Government`) and lists of towns are none.
 */
const PART_OF_TOWN = '( (Inner|Outer|Upper|Lower))*( ((Mid-)?Riverbank|Outskirts|Extremities|RCM)| (North|South|East|West)(east|west)? Central| (Northeast|Northwest|Southeast|Southwest|North|South|East|West|Central))( (and|&) \\w+)?$'
const NO_CANADIAN_TOWN = 'Government|Business Reply|PO Boxes|^Reserved|[,þ&]| and$| County$|^Rocky View$|^R[Mm] [Oo]f '

function canadianTown(name: string): string {
  const town = `regexp_replace(trim(regexp_replace(${name}, '\\s*\\(.*$', '')), ${quoteSql(PART_OF_TOWN)}, '')`
  // A town of its own until 2002, and the one name the rule above cannot give back.
  return `CASE WHEN regexp_matches(${town}, ${quoteSql(NO_CANADIAN_TOWN)}) THEN NULL WHEN ${town} = 'Montreal North' THEN 'Montréal-Nord' ELSE nullif(${town}, '') END`
}

/** A municipality without what the file adds: `Aesch (BL)`, `Aarhus Kommune`, `Ville de Luxembourg`. The Danish capital has its English name there. */
const municipality = (name: string): string =>
  `nullif(regexp_replace(CASE ${name} WHEN 'Copenhagen' THEN 'København' ELSE trim(${name}) END, '^Ville de | \\([^)]*\\)$| (Kommune|Municipality)$', '', 'g'), '')`

/** A Croatian post office without the Italian name, the region or the part of the city behind it: `Poreč (Parenzo)`, `Zagreb-Dubrava`. */
const croatianTown = (name: string): string =>
  `nullif(regexp_replace(trim(${name}), ' \\([^)]*\\)$|-(Novi Zagreb|Sloboština|Dubrava|Susedgrad|Caprag|Cittanova)$', ''), '')`

/**
 * New York City's ZIP codes. The post calls Queens by its neighbourhoods
 * (`Flushing`), and results name the borough and city (#236, #239), so their
 * addresses get no town from here.
 */
const NEW_YORK_CITY = '^(10[0-4]|11[1-4]|116)'
/**
 * Its boroughs by ZIP code. Each is a county, which no register calls a town, and the post writes `Flushing`
 * for Queens and `New York` for Manhattan. The rest of 110 is Nassau County's.
 */
const BOROUGHS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Manhattan', /^10[0-2]/],
  ['Staten Island', /^103/],
  ['Bronx', /^104/],
  ['Queens', /^(?:11[134]|116|1100[45])/],
  ['Brooklyn', /^112/],
]

/** The boroughs of New York City that a street's ZIP codes lie in: it is found by their names, and not shown with them. */
export function boroughsAt(country: string, postcodes: readonly string[]): string[] {
  return country === 'US' ? BOROUGHS.flatMap(([name, codes]) => postcodes.some(code => codes.test(code)) ? [name] : []) : []
}

/** The file writes McDonough, Georgia as `Mcdonough`, and Laveen, Arizona as `Laveen Annex`, its post office. Hawaii's `Mcbh Kaneohe Bay` is a base's initials. */
const americanTown = (name: string): string => `CASE WHEN regexp_matches(trim(${name}), '^Mc\\p{Ll}{3}') THEN 'Mc' || upper(substr(trim(${name}), 3, 1)) || substr(trim(${name}), 4) ELSE nullif(regexp_replace(trim(${name}), '^(\\S+) Annex$', '\\1'), '') END`

/** Countries whose postcodes name a town their register does not. Canada's codes with a zero (`J0E`) are the countryside's, named after a region. */
const POST_TOWN_COUNTRIES: Readonly<Record<string, PostTownCountry>> = {
  US: { minCodes: 35_000, codeLength: 5, without: NEW_YORK_CITY, regionCodes: true, shown: true, town: americanTown },
  CA: { minCodes: 1_400, codeLength: 3, codes: '^[A-Z][1-9][A-Z]$', regionCodes: true, shown: false, town: canadianTown },
  FI: { minCodes: 3_000, codeLength: 5, column: 'column07', shown: false, town: municipality },
  CH: { minCodes: 2_800, codeLength: 4, column: 'column07', shown: false, town: municipality },
  LU: { minCodes: 4_000, codeLength: 4, codePrefix: 'L-', column: 'column05', shown: false, town: municipality },
  DK: { minCodes: 1_000, codeLength: 4, column: 'column05', shown: false, town: municipality },
  PT: { minCodes: 180_000, codeLength: 8, column: 'column05', shown: false, town: municipality },
  HR: { minCodes: 290, codeLength: 5, column: 'column07', shown: false, town: croatianTown },
  BE: { minCodes: 550, codeLength: 4, shown: false },
}
/** A Canadian register's county or rural municipality: `Parkland County`, `County of Grande Prairie No. 1`, `MD of Greenview`, `Peace River Regional District`. */
const CANADIAN_COUNTY = '( county|regional district)$|^(county|md|rm) of '
const SHOWN_IN = Object.keys(POST_TOWN_COUNTRIES).filter(code => POST_TOWN_COUNTRIES[code]!.shown)

/** A register's county, which many streets of the same name share. RE2 and JavaScript both read these. */
const COUNTY = ' (county|parish)$'
/** A legal division people do not write in an address. */
const DIVISION = `${COUNTY}|( (township|twp\\.?|borough|boro|plantation)$)|(^(charter township|township|town|borough) of )`

/** What a register adds to a town's name, and the post does not. */
const KINDS = ['city', 'town', 'village'] as const
const KIND = new RegExp(` (?:${KINDS.join('|')})$`, 'i')
/** `Zachary city`: a word in small letters behind a name is never part of it. */
const KIND_IN_SMALL = new RegExp(`\\p{Lu}.* (?:${KINDS.join('|')})$`, 'u')

export const showsPostTown = (country: string): boolean => SHOWN_IN.includes(country.toUpperCase())

/**
 * Countries that write the name of the post office, which their register gives
 * beside the municipality or village. Norway's names 76,477 of 118,336 streets
 * by a municipality nobody writes: Kong Rings gate, 3510 Hønefoss, lies in
 * Ringerike, and Mosjøen in Vefsn. Klek 32, 1420 Trbovlje, is in the village
 * of Klek (#344).
 */
const WRITES_POSTAL_CITY: readonly string[] = ['NO', 'SI']
/** The part of the country in a post office's name: Kristiansand S, which people write as Kristiansand. */
const PART_LETTER = ' [NSØV]$'

const writesPostalCity = (row: string): string => `${row}.country IN (${WRITES_POSTAL_CITY.map(code => `'${code}'`).join(', ')})`

const inPostTownCountry = (row: string): string => `${row}.country IN (${SHOWN_IN.map(code => `'${code}'`).join(', ')})`

const inCanadianCounty = (row: string): string => `(${row}.country = 'CA' AND regexp_matches(${row}.locality, '${CANADIAN_COUNTY}', 'i'))`

/** The place that tells a row's street from others of its name; null when it names none. */
export const keyTownSql = (row: string): string =>
  `coalesce(CASE WHEN ${inCanadianCounty(row)} OR (${inPostTownCountry(row)} AND regexp_matches(${row}.locality, '${COUNTY}', 'i')) THEN coalesce(${row}.postal_city, ${row}.post_town) END, ${row}.locality, ${row}.postal_city, CASE WHEN ${inPostTownCountry(row)} THEN ${row}.post_town END)`

/** The town an address is written with, for a ZIP code's own towns. */
export const writtenTownSql = (row: string): string =>
  `CASE WHEN ${writesPostalCity(row)} THEN coalesce(regexp_replace(${row}.postal_city, '${PART_LETTER}', ''), ${row}.locality) WHEN ${inCanadianCounty(row)} OR (${inPostTownCountry(row)} AND (${row}.locality IS NULL OR regexp_matches(${row}.locality, '${DIVISION}', 'i') OR ${KINDS.map(kind => `lower(${row}.locality) = lower(coalesce(${row}.postal_city, ${row}.post_town)) || ' ${kind}'`).join(' OR ')})) THEN coalesce(CASE WHEN NOT regexp_matches(${row}.postal_city, '${DIVISION}', 'i') THEN ${row}.postal_city END, ${row}.post_town, ${row}.postal_city, ${row}.locality) ELSE ${row}.locality END`

const division = new RegExp(DIVISION, 'i')
const partLetter = new RegExp(PART_LETTER)
const canadianCounty = new RegExp(CANADIAN_COUNTY, 'i')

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
  /** It is a place without street names, which goes by its own name and not its post office's. */
  village?: boolean
}

/** The town a street is shown with. */
export function shownTown({ country, locality, postalCity, municipality, postTown, village }: TownsOfStreet): string | undefined {
  if (postalCity && !(village && locality) && WRITES_POSTAL_CITY.includes(country))
    return postalCity.replace(partLetter, '')
  if (country === 'CA' && locality && canadianCounty.test(locality))
    return postalCity ?? postTown ?? locality
  if (!showsPostTown(country))
    return locality ?? postalCity ?? municipality ?? undefined
  // Scranton's register calls it `SCRANTON City`, Idaho's capital is Boise City on paper (#375), and Virginia writes `Vienna Town`.
  const post = postalCity ?? postTown
  if (post && KINDS.some(kind => locality?.toLowerCase() === `${post.toLowerCase()} ${kind}`))
    return post
  const written = (town?: string | null): string | undefined => town && !division.test(town) ? town : undefined
  // Pennsylvania's register puts the township there too: `Hempfield Township` for Greensburg (#374).
  return written(locality) ?? written(postalCity) ?? (locality ? undefined : written(municipality)) ?? postTown ?? postalCity ?? locality ?? municipality ?? undefined
}

/**
 * An American town the way people write it (#374), for a name no place near it
 * is known by. Registers add what the town is in law (`Vienna Town` in
 * Virginia, `St George City` in Utah, `St. George city` in Louisiana), or the
 * part or post office of the ZIP code's town (`Mesa Falcon Field`). A known
 * place keeps its name, and so does a post town: Salt Lake City, Charles Town,
 * Teton Village.
 */
export function knownTown(town: string, postTown: string | null | undefined, known: (name: string) => boolean): string {
  const [name, post] = [town.toLowerCase(), postTown?.toLowerCase()]
  const bare = town.replace(KIND, '')
  const ofPost = !!post && name.startsWith(`${post} `)
  if ((bare === town && !ofPost) || name === post || known(town))
    return town
  if (bare !== town) {
    if (bare.toLowerCase() === post)
      return postTown!
    if (known(bare) || KIND_IN_SMALL.test(town))
      return bare
  }
  return ofPost && known(postTown!) ? postTown! : town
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
  const partial = join(options.cacheDir, `post-towns-${country}.${process.pid}.parquet`)
  try {
    const code = known.codePrefix ? `regexp_replace(trim(column01), ${quoteSql(`^${known.codePrefix}`)}, '')` : 'column01'
    const column = known.column ?? 'column02'
    const wanted = [known.codes && `regexp_matches(code, ${quoteSql(known.codes)})`, known.without && `NOT regexp_matches(code, ${quoteSql(known.without)})`].filter(Boolean)
    await withPostalFile({ country, cacheDir: options.cacheDir, fetch: options.fetch }, rows => duckdbExec(`COPY (
  SELECT code AS postcode, any_value(region) AS region, min(town) AS town
  FROM (SELECT ${code} AS code, ${known.regionCodes ? 'column04' : 'CAST(NULL AS VARCHAR)'} AS region, ${known.town?.(column) ?? `nullif(trim(${column}), '')`} AS town FROM ${rows})
  WHERE ${['town IS NOT NULL', `NOT regexp_matches(town, ${quoteSql(NO_TOWN)})`, ...wanted].join(' AND ')}
  GROUP BY code HAVING count(DISTINCT lower(town)) = 1
  ORDER BY code
) TO ${quoteSql(partial)} (FORMAT parquet)`))
    const [row] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM read_parquet(${quoteSql(partial)})`))
    const least = options.minCodes ?? known.minCodes
    if (row!.n < least)
      throw new Error(`GeoNames postal codes of ${country}: ${row!.n} codes with a town, fewer than the ${least} expected`)
    renameSync(partial, file)
    return file
  }
  finally {
    rmSync(partial, { force: true })
  }
}

/**
 * Downloads a country's GeoNames postal file and hands `use` a FROM clause of its rows: country, postal
 * code, place name, then the name and code of up to three levels (column03 and 04, 05 and 06, 07 and 08),
 * latitude and longitude. The files are gone afterwards.
 */
export async function withPostalFile(options: Pick<PostTownOptions, 'country' | 'cacheDir' | 'fetch'>, use: (rows: string) => Promise<unknown>): Promise<void> {
  const { country } = options
  const response = await (options.fetch ?? fetch)(postTownsUrl(country))
  if (!response.ok)
    throw new Error(`GeoNames postal codes of ${country}: download answered ${response.status}`)
  // Two countries' jobs can run at once: a half-written file must never be read.
  const own = join(options.cacheDir, `postal-${country}.${process.pid}`)
  const [zip, text] = [`${own}.zip`, `${own}.txt`]
  try {
    await Bun.write(zip, response)
    const entry = findZipEntry(zip, `${country}.txt`)
    if (!entry)
      throw new Error(`GeoNames postal codes of ${country}: the archive holds no ${country}.txt`)
    await Bun.write(text, new Response(zipEntryStream(zip, entry)))
    await use(`read_csv(${quoteSql(text)}, delim = '\t', header = false, all_varchar = true, quote = '', names = ['column00', 'column01', 'column02', 'column03', 'column04', 'column05', 'column06', 'column07', 'column08', 'column09', 'column10', 'column11'])`)
  }
  finally {
    for (const f of [zip, text]) rmSync(f, { force: true })
  }
}

/**
 * `rows` (a FROM clause) whose missing postcodes are filled in, with the town of the new code where a
 * row had no town at all (#314). Streets are keyed before, so their ids stay. Joined by an equality.
 */
export function townOfFilledCodeSql(rows: string, postTowns: string): string {
  return `(SELECT s.* REPLACE (coalesce(s.post_town, CASE WHEN t.region IS NULL OR s.region IS NULL OR t.region = s.region THEN t.town END) AS post_town) FROM ${rows} s
    LEFT JOIN read_parquet(${quoteSql(postTowns)}) t ON t.postcode = CASE WHEN s.post_town IS NULL AND s.locality IS NULL AND s.postal_city IS NULL THEN left(trim(s.postcode), 5) END)`
}

/** A Canadian postal code without its space. */
const FULL_CODE = (row: string): string => `upper(replace(${row}.postcode, ' ', ''))`
/** A code names a town when so many addresses have it there, and nearly all of the ones that name a town. */
const MIN_CODE_ADDRESSES = 5
const MIN_CODE_SHARE = 0.9

/** Countries whose register names a county for some addresses and the town of the same postcode for others (#316). */
export const namesCounties = (country: string): boolean => country.toUpperCase() === 'CA'

/** The DuckDB statement that writes `(code, town)`: the town the register's own rows give a postcode that county rows have. */
export function codeTownsSql(rows: string, out: string): string {
  return `COPY (
  SELECT code, arg_max(town, n) AS town
  FROM (SELECT ${FULL_CODE('s')} AS code, s.locality AS town, count(*) AS n FROM ${rows} s WHERE s.country = 'CA' AND s.postcode IS NOT NULL AND s.locality IS NOT NULL AND NOT ${inCanadianCounty('s')} GROUP BY ALL)
  WHERE length(code) = 6
  GROUP BY code HAVING max(n) >= ${MIN_CODE_ADDRESSES} AND max(n) >= ${MIN_CODE_SHARE} * sum(n)
  ORDER BY code
) TO ${quoteSql(out)} (FORMAT parquet)`
}

/**
 * `rows` (a FROM clause) with a `post_town` column: the municipality of its settlement from
 * `settlementTowns` (app/Data/Settlements.ts), else that of `codeTowns` for a row in a county, else the town of its code. `shownTown` shows it only
 * for a street with no other name. Each file has a key once. The joins have equalities only: with any other condition in
 * a left join DuckDB compares every row with every code, which 100M rows never get through.
 */
export function postTownRowsSql(rows: string, postTowns?: string, settlementTowns?: string, codeTowns?: string): string {
  const length = `CASE s.country ${Object.entries(POST_TOWN_COUNTRIES).map(([code, { codeLength }]) => `WHEN '${code}' THEN ${codeLength}`).join(' ')} END`
  const code = `regexp_replace(trim(s.postcode), ${quoteSql(`^(${Object.values(POST_TOWN_COUNTRIES).flatMap(({ codePrefix }) => codePrefix ?? []).join('|')})`)}, '')`
  const ofCode = postTowns && `CASE WHEN (s.region IS NULL OR coalesce(t.region, s.region) = s.region) THEN t.town END`
  const towns = [settlementTowns && 'm.town', codeTowns && 'c.town', ofCode].filter(Boolean)
  return `(SELECT s.*, ${towns.length ? `coalesce(${[...towns, 'NULL'].join(', ')})` : 'CAST(NULL AS VARCHAR)'} AS post_town FROM ${rows} s${settlementTowns
    ? ` LEFT JOIN read_parquet(${quoteSql(settlementTowns)}) m ON m.locality = s.locality AND m.postcode = coalesce(s.postcode, '') AND m.cell_lat = ${settlementCell('s.lat')} AND m.cell_lon = ${settlementCell('s.lon')}`
    : ''}${codeTowns ? ` LEFT JOIN read_parquet(${quoteSql(codeTowns)}) c ON c.code = CASE WHEN ${inCanadianCounty('s')} THEN ${FULL_CODE('s')} END` : ''}${postTowns ? ` LEFT JOIN read_parquet(${quoteSql(postTowns)}) t ON t.postcode = left(${code}, ${length})` : ''})`
}
