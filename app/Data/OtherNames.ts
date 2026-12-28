/**
 * The other names people write for a street (#391): `Ulica Ljudevita Gaja` is
 * Gajeva ulica, `Lighthouse Rte` is Highway 3, and `Via Roma` in Orta Nova is
 * Corso Roma. The register has one of them, so the other finds nothing.
 *
 * The houses prove it. When businesses give the numbers 21, 23 and 40 on one
 * name exactly where the register has 21, 23 and 40 on another, both are the
 * same street. Overture's places give the street, the number and the point
 * (app/Data/BusinessHouses.ts, #322; licence row S48), and nothing else is read.
 *
 *   <build>/other-names/country=CC/names.parquet   street_id, names
 *   <build>/other-names/country=CC/report.json     counts, and the register's doubtful streets
 *
 * Runs on the conflated addresses, before clustering, which gives each street
 * its names to be found by. The street is still shown by its own.
 *
 * - **Enough houses.** Three numbers prove it. Two do when the names share
 *   their telling word (`Bušićeva` and `Ulica Brune Bušića`). They must be most
 *   of what that name's houses in the town lie on.
 * - **No street of its own.** A name the town has a street of is left alone.
 * - **One street, one place.** A street that collects many unrelated names, on
 *   more houses than businesses give its own, has a wrong name in the register.
 *   It gets none, and the report lists it. A highway has many names as well, but
 *   most of its businesses write its own.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalText } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { stageBusinessesSql } from './BusinessHouses'
import { conflatedFile } from './Conflation'
import { duckdbExec, duckdbRows } from './duckdb'
import { overturePlacesPath } from './Pois'
import { freshWriter } from './sink'
import { assertCountry, quoteSql, sha256File } from './Staging'

/** Bump when the names change for the same input. */
export const OTHER_NAMES_VERSION = 2

/** A business this near a house of its number is at that house. */
const HOUSE_M = 45
/** Numbers that prove a name whatever it is, and those that do when both names share a word. */
const PROVEN = 3
const LIKELY = 2
/** Here a house has a number in its municipality and one along the street, `677/10`, and people write either. */
const TWO_NUMBERS = new Set(['CZ', 'SK'])
/** The share of the name's houses in the town that lie on the street. */
const SHARE = 0.6
/** This many unrelated names on one street are the register's fault. */
const UNRELATED = 5
/** Names a street gets at most, those of the most houses first. */
const MOST = 6

/** Cells a little larger than `HOUSE_M`, up to 71 degrees north. */
const CELL_LAT = 0.0005
const CELL_LNG = 0.00125
const cell = (lat: string, lon: string): string => `CAST(floor(${lat} / ${CELL_LAT}) AS INTEGER) AS cy, CAST(floor(${lon} / ${CELL_LNG}) AS INTEGER) AS cx`

const namesDir = (buildDir: string, country: string): string => join(buildDir, 'other-names', `country=${country}`)
export const otherNamesFile = (buildDir: string, country: string): string => join(namesDir(buildDir, country), 'names.parquet')
const reportFile = (buildDir: string, country: string): string => join(namesDir(buildDir, country), 'report.json')

export interface OtherNamesReport {
  otherNamesVersion: number
  overtureRelease: string
  conflatedSha256: string
  /** Of the file of names: clustering repeats when it changes. */
  sha256: string
  /** Businesses with a street and number; those at a house of that number, whatever its street. */
  businesses: number
  atHouse: number
  /** Streets with another name, and the names. */
  streets: number
  names: number
  /** Streets with many unrelated names, those of the most houses first: a wrong name in the register. */
  doubtful: Array<{ street: string, locality: string | null, names: number, houses: number }>
  seconds: number
}

/** The words of a canonical name that tell it from others: without the kind of street. */
export function tellingWords(key: string, profile: CountryProfile): string[] {
  const kinds = new Set([...profile.streetTypes.values()].flatMap(kind => kind.split(' ')))
  return key.split(' ').filter(word => word && !kinds.has(word) && !profile.streetTypes.has(word))
}

/** Whether two names can be one street's by their words alone: one's longest word opens as the other's does. */
export function sharesTellingWord(a: readonly string[], b: readonly string[]): boolean {
  const longest = (words: readonly string[]): string => words.filter(word => !/\d/.test(word)).reduce((most, word) => word.length > most.length ? word : most, '')
  const [one, other] = [longest(a), longest(b)]
  // `4 Novembre` is not `27 Novembre`.
  const numbers = (words: readonly string[]): string => words.filter(word => /\d/.test(word)).join(' ')
  if (numbers(a) !== numbers(b))
    return false
  const letters = Math.min(4, one.length, other.length)
  // `IH 10 West` is Interstate 10: beside its number a highway has no word of its own.
  return letters >= 3 ? one.slice(0, letters) === other.slice(0, letters) : numbers(a) !== ''
}

/** The register's houses with the number of a business beside them: `b` the business, `street_id` and `street` of the house, `d` metres. */
const atHouseSql = (input: { conflated: string, staged: string, out: string, country: string }): string => `
CREATE TEMP TABLE b AS SELECT row_number() OVER (ORDER BY street, number, lat, lon) AS id, street, number, lat, lon, ${cell('lat', 'lon')} FROM read_parquet(${quoteSql(input.staged)});
CREATE TEMP TABLE q AS SELECT * REPLACE (cy + dy AS cy, cx + dx AS cx) FROM b, (SELECT unnest([-1, 0, 1]) AS dy) y, (SELECT unnest([-1, 0, 1]) AS dx) x;
COPY (
  SELECT q.id, q.street AS written, q.number, c.street_id, c.street, c.locality, c.locality_fold, min(d) AS d
  FROM (
    SELECT street_id, street, locality, locality_fold, ${TWO_NUMBERS.has(input.country) ? `unnest(list_distinct([upper(replace(number, ' ', '')), split_part(upper(replace(number, ' ', '')), '/', 1), split_part(upper(replace(number, ' ', '')), '/', -1)]))` : `upper(replace(number, ' ', ''))`} AS number, lat, lon, ${cell('lat', 'lon')}
    FROM read_parquet(${quoteSql(input.conflated)}) WHERE NOT duplicate AND number IS NOT NULL AND street IS NOT NULL
  ) c JOIN q USING (cy, cx, number), LATERAL (SELECT 111320 * sqrt(pow(c.lat - q.lat, 2) + pow((c.lon - q.lon) * cos(radians(q.lat)), 2)) AS d)
  WHERE d <= ${HOUSE_M} GROUP BY ALL
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd)`

interface Candidate { id: string, street: string, locality: string | null, written: string, key: string, of: string, numbers: number, of_numbers: number, own: number }

/** Every name with the street its houses lie on, how many numbers do, how many of that name lie on any street of the town, and how many have the street's own. */
const candidatesSql = (input: { atHouse: string, conflated: string, names: string }): string => `
WITH k AS (SELECT * FROM read_json(${quoteSql(input.names)}, format = 'newline_delimited', columns = {street: 'VARCHAR', key: 'VARCHAR'})),
h AS (SELECT a.*, w.key, r.key AS of FROM read_parquet(${quoteSql(input.atHouse)}) a JOIN k w ON w.street = a.written JOIN k r ON r.street = a.street),
-- A business that stands on its own street, too, says nothing about the one round the corner.
nearest AS (
  SELECT id, any_value(written) AS written, any_value(key) AS key, any_value(number) AS number, arg_min({street_id: street_id, street: street, locality: locality, fold: locality_fold, of: of}, (d, street_id)) AS n
  FROM h GROUP BY id HAVING NOT bool_or(key = of)
),
own AS (SELECT DISTINCT k.key, c.locality_fold AS fold FROM read_parquet(${quoteSql(input.conflated)}) c JOIN k USING (street) WHERE NOT c.duplicate),
itself AS (SELECT street_id, count(DISTINCT number) AS own FROM h WHERE key = of GROUP BY street_id),
town AS (SELECT key, n.fold AS fold, count(DISTINCT number) AS of_numbers FROM nearest GROUP BY ALL)
SELECT CAST(n.street_id AS VARCHAR) AS id, mode(n.street ORDER BY n.street) AS street, any_value(n.locality) AS locality, mode(written ORDER BY written) AS written, g.key, any_value(n.of) AS of,
  count(DISTINCT number)::INTEGER AS numbers, any_value(town.of_numbers)::INTEGER AS of_numbers, coalesce(any_value(itself.own), 0)::INTEGER AS own
FROM nearest g JOIN town ON town.key = g.key AND town.fold IS NOT DISTINCT FROM g.n.fold LEFT JOIN itself ON itself.street_id = n.street_id
WHERE NOT EXISTS (SELECT 1 FROM own WHERE own.key = g.key AND own.fold IS NOT DISTINCT FROM g.n.fold)
GROUP BY n.street_id, g.key HAVING count(DISTINCT number) >= ${LIKELY}
ORDER BY n.street_id, numbers DESC, g.key`

/** The names to keep of one street's candidates, and how many unrelated ones make its own doubtful. */
export function otherNamesOf(candidates: readonly Pick<Candidate, 'written' | 'key' | 'of' | 'numbers' | 'of_numbers' | 'own' | 'locality'>[], profile: CountryProfile): { names: string[], unrelated: number } {
  let unrelated = 0
  let elsewhere = 0
  const names: string[] = []
  for (const name of candidates) {
    const words = tellingWords(name.key, profile)
    // `Rue`, or the town's own name, is no street's.
    if (!words.some(word => word.length > 2 || /\d/.test(word)) || name.key === foldText(name.locality ?? ''))
      continue
    // `Radčická ev. č.` and `Husova č. p.` end in the Czech for "number", whose number was read off.
    if (/\s(?:ev\.\s*č|č\.\s*(?:ev|[po]))\.?$/iu.test(name.written))
      continue
    if (name.numbers < SHARE * name.of_numbers)
      continue
    const alike = sharesTellingWord(words, tellingWords(name.of, profile))
    if (!alike) {
      unrelated++
      elsewhere += name.numbers
    }
    if (alike || name.numbers >= PROVEN)
      names.push(name.written)
  }
  return unrelated >= UNRELATED && elsewhere > (candidates[0]?.own ?? 0) ? { names: [], unrelated } : { names: names.slice(0, MOST), unrelated: 0 }
}

export interface OtherNamesOptions {
  buildDir: string
  country: string
  overtureRelease: string
  /** Overture's places, for tests. */
  places?: string
}

/** Finds the other names of a country's streets; kept while the addresses and the places are the ones they came from. */
export async function findOtherNames(options: OtherNamesOptions): Promise<{ report: OtherNamesReport, skipped: boolean }> {
  const { buildDir, overtureRelease } = options
  const country = assertCountry(options.country)
  const started = performance.now()
  const profile = profileFor(country)
  if (!profile)
    throw new Error(`No country profile for ${country}`)
  const conflated = conflatedFile(buildDir, country)
  const out = otherNamesFile(buildDir, country)
  const inputs = { otherNamesVersion: OTHER_NAMES_VERSION, overtureRelease, conflatedSha256: await sha256File(conflated) }
  if (existsSync(out) && existsSync(reportFile(buildDir, country))) {
    const report = await Bun.file(reportFile(buildDir, country)).json() as OtherNamesReport
    if (Object.entries(inputs).every(([key, value]) => report[key as keyof typeof inputs] === value))
      return { report, skipped: true }
  }

  const dir = namesDir(buildDir, country)
  mkdirSync(dir, { recursive: true })
  const [staged, atHouse, names, found, tmp] = ['staged.tmp.parquet', 'at-house.tmp.parquet', 'names.tmp.ndjson', 'found.tmp.ndjson', 'names.tmp.parquet'].map(file => join(dir, file)) as [string, string, string, string, string]
  try {
    const places = options.places ?? overturePlacesPath(overtureRelease)
    await duckdbExec(stageBusinessesSql({ places, country, out: staged }), { s3: places.startsWith('s3://') })
    await duckdbExec(atHouseSql({ conflated, staged, out: atHouse, country }))

    // The fold is Bun's, never a SQL imitation of it.
    const wanted = new Set<string>()
    const writer = freshWriter(names)
    for await (const { street } of duckdbRows<{ street: string }>(`SELECT DISTINCT written AS street FROM read_parquet(${quoteSql(atHouse)})`))
      wanted.add(canonicalText(street, profile))
    for await (const { street, near } of duckdbRows<{ street: string, near: boolean }>(`SELECT street, bool_or(near) AS near FROM (
      SELECT DISTINCT street, false AS near FROM read_parquet(${quoteSql(conflated)}) WHERE NOT duplicate
      UNION ALL SELECT DISTINCT street, true FROM read_parquet(${quoteSql(atHouse)}) UNION ALL SELECT DISTINCT written, true FROM read_parquet(${quoteSql(atHouse)})) WHERE street IS NOT NULL GROUP BY street`)) {
      const key = canonicalText(street, profile)
      if (near || wanted.has(key))
        writer.write(`${JSON.stringify({ street, key })}\n`)
    }
    await writer.end()

    const doubtful: OtherNamesReport['doubtful'] = []
    let [streets, count] = [0, 0]
    const foundWriter = freshWriter(found)
    let of: Candidate[] = []
    const flush = (): void => {
      const [first] = of
      if (!first)
        return
      const { names: kept, unrelated } = otherNamesOf(of, profile)
      if (unrelated)
        doubtful.push({ street: first.street, locality: first.locality, names: unrelated, houses: of.reduce((sum, name) => sum + name.numbers, 0) })
      if (kept.length) {
        streets++
        count += kept.length
        foundWriter.write(`${JSON.stringify({ street_id: first.id, names: kept })}\n`)
      }
    }
    for await (const row of duckdbRows<Candidate>(candidatesSql({ atHouse, conflated, names }))) {
      if (of.length && of[0]!.id !== row.id) {
        flush()
        of = []
      }
      of.push(row)
    }
    flush()
    await foundWriter.end()
    const rows = count ? `SELECT CAST(street_id AS BIGINT) AS street_id, names FROM read_json(${quoteSql(found)}, format = 'newline_delimited', columns = {street_id: 'VARCHAR', names: 'VARCHAR[]'})` : 'SELECT CAST(NULL AS BIGINT) AS street_id, CAST(NULL AS VARCHAR[]) AS names WHERE false'
    await duckdbExec(`COPY (${rows} ORDER BY street_id) TO ${quoteSql(tmp)} (FORMAT parquet, COMPRESSION zstd)`)
    const [read] = await Array.fromAsync(duckdbRows<{ businesses: number, at_house: number }>(`SELECT (SELECT count(*) FROM read_parquet(${quoteSql(staged)})) AS businesses, (SELECT count(DISTINCT id) FROM read_parquet(${quoteSql(atHouse)})) AS at_house`))
    const report: OtherNamesReport = {
      ...inputs,
      sha256: await sha256File(tmp),
      businesses: Number(read!.businesses),
      atHouse: Number(read!.at_house),
      streets,
      names: count,
      doubtful: doubtful.sort((a, b) => b.houses - a.houses).slice(0, 100),
      seconds: Math.round((performance.now() - started) / 1000),
    }
    renameSync(tmp, out)
    await Bun.write(reportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
    return { report, skipped: false }
  }
  finally {
    for (const file of [staged, atHouse, names, found, tmp]) rmSync(file, { force: true })
  }
}
