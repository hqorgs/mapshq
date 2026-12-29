/**
 * Postcodes (#30): postcode areas as Tier 1 documents, and full unit
 * postcodes for the Tier 2 store, both derived from a country's conflated
 * addresses.
 *
 *   <build>/postcodes/country=<CC>/postcodes.jsonl.zst  `kind: 'postcode'` documents, sorted by id
 *   <build>/postcodes/country=<CC>/units.ndjson         unit postcodes for `addr-<cc>.sqlite`
 *   <build>/postcodes/country=<CC>/report.json
 *
 * Where a country's codes have a coarse part (`coarse` in
 * app/Data/PostcodePatterns.ts: the UK outward code, the Canadian forward
 * sortation area, the Dutch four digits, the Irish routing key, the
 * Portuguese four digits), a full code names a handful of addresses: it is a
 * unit postcode, served from Tier 2 (`GET /v1/postcodes`, #156), and the
 * coarse part is the area a Tier 1 document stands for. Everywhere else the
 * full code is the area (`75008`, `10115`, `20500`).
 *
 * A value that is not a postcode of the country by its pattern is counted
 * and left out, never indexed.
 *
 * Where a source publishes unit postcodes on their own (OS Open Names in
 * Great Britain, #26, staged by app/Data/Staging.ts `stagePostcodes`), each
 * code no address names joins as a unit with no addresses: its point is its
 * centroid, the source's place names its locality, and an area's importance
 * counts such a unit as `ADDRESSES_PER_UNIT` addresses, never its `n_addr`.
 */

import type { StreetImportDocument } from './StreetDocument'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { placeNameForms } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { writeZstdLines } from './Clustering'
import { conflatedFile } from './Conflation'
import { duckdbRows } from './duckdb'
import { placeImportance, PEOPLE_PER_ADDRESS } from './Importance'
import { canonicalPostcode, POSTCODE_PATTERNS } from './PostcodePatterns'
import { writtenTownSql } from './PostTowns'
import { assertCountry, meanSql, quoteSql, sha256File, stagedPostcodeFiles } from './Staging'
import { streetIdOfKey } from './StreetKey'
import { freshWriter } from './sink'

/**
 * Bump when the documents or units change for the same conflated input
 * (2: street-only rows, which carry a postcode district and no address, are
 * left out; 3: staged unit postcodes join, #26; 4: towns have the name people
 * write, #246; 5: also in Paris, Lyon, Marseille and Berlin, #252; 6: St Charles is not also Street Charles, #266;
 * 7: an area of Cancún is not shown under its municipality, #299; 8: nor a US one under its town's legal title, #304; 9: a ZIP code has its post town, #314, and a town no register's title, #316; 10: a Norwegian or Slovenian one its post office, #344; 11: a US ZIP code's town without a `City` the post does not write, #375; 12: London postcodes in E, EC, N, NW, SE, SW, W and WC are shown in London, #412;
 * 13: an American town without its legal title or its post office, #374; 14: the same from run to run, #369).
 */
export const POSTCODES_VERSION = 14

/**
 * Addresses a unit postcode stands for when a source gives the unit and not
 * its addresses: in the UK a unit averages about 15 delivery points (ONS
 * Postcode Directory user guide). Used for ranking only.
 */
export const ADDRESSES_PER_UNIT = 15

/** Localities kept on a postcode document, most addresses first. */
export const MAX_POSTCODE_LOCALITIES = 8

export const postcodesDir = (buildDir: string, country: string): string => join(buildDir, 'postcodes', `country=${assertCountry(country)}`)
export const postcodeDocsFile = (buildDir: string, country: string): string => join(postcodesDir(buildDir, country), 'postcodes.jsonl.zst')
export const postcodeUnitsFile = (buildDir: string, country: string): string => join(postcodesDir(buildDir, country), 'units.ndjson')
export const postcodeReportFile = (buildDir: string, country: string): string => join(postcodesDir(buildDir, country), 'report.json')

/** Whether `country`'s full codes are unit postcodes, kept in Tier 2 with their coarse part as the area. */
export function hasUnitPostcodes(country: string): boolean {
  return Boolean(POSTCODE_PATTERNS[country.toUpperCase()]?.coarse)
}

/** What a country's postcode data supports: `unit` (Tier 2 and areas), `area` (Tier 1 only) or `none`. */
export type PostcodeLevel = 'unit' | 'area' | 'none'

export function postcodeLevel(country: string): PostcodeLevel {
  const p = POSTCODE_PATTERNS[country.toUpperCase()]
  return !p ? 'none' : p.coarse ? 'unit' : 'area'
}

export { canonicalPostcode }

/** The display form of a canonical code. */
export function displayPostcode(country: string, code: string): string {
  return POSTCODE_PATTERNS[country.toUpperCase()]!.format(code)
}

/** The area a canonical code belongs to: its coarse part, the code a longer form stands for (ZIP+4 to ZIP), or the code itself. */
export function postcodeArea(country: string, code: string): string {
  const p = POSTCODE_PATTERNS[country.toUpperCase()]
  return p?.coarse ? p.coarse(code) : p?.area ? p.area(code) : code
}

/** The 63-bit Tier 1 id of a postcode area, in the street id space and stable across releases. */
export function postcodeId(country: string, area: string): string {
  return streetIdOfKey(`postcode|${country.toUpperCase()}|${area}`).toString()
}

/** One distinct postcode value of a country's addresses, with spaces and punctuation removed. */
export interface PostcodeGroupRow {
  code: string
  /** Addresses with the code; 0 for a unit only a postcode source gives. */
  n: number
  /** Points behind the centroid: the addresses, or 1 for a source's unit. */
  points: number
  lat: number
  lon: number
  min_lon: number
  min_lat: number
  max_lon: number
  max_lat: number
  region: string | null
  source: string
  localities: Array<{ name: string, n: number }> | null
}

const compactCodeSql = (col: string): string => `upper(regexp_replace(${col}, '[^0-9A-Za-z]', '', 'g'))`

/**
 * Addresses per distinct postcode, with their centroid, extent and leading
 * localities, sorted by code. A code's towns, regions and sources are counted
 * first and ranked after: DuckDB keeps every address of every code in memory
 * to rank them itself (`mode(… ORDER BY …)`) and can't spill that, which took
 * more than 12 GB for Canada's 17 million addresses and 900,000 codes (#369).
 */
export function postcodeGroupsSql(conflated: string): string {
  const counted = (column: string): string => `SELECT code, ${column}, count(*) AS n FROM a WHERE ${column} IS NOT NULL GROUP BY code, ${column}`
  return `WITH a AS (
  SELECT ${compactCodeSql('postcode')} AS code, lat, lon, ${writtenTownSql('c')} AS locality, region, source_slug
  FROM read_parquet(${quoteSql(conflated)}) c
  WHERE NOT duplicate AND postcode IS NOT NULL AND number IS NOT NULL
),
codes AS (
  SELECT code, count(*)::INTEGER AS n, ${meanSql('lat')} AS lat, ${meanSql('lon')} AS lon,
    min(lon) AS min_lon, min(lat) AS min_lat, max(lon) AS max_lon, max(lat) AS max_lat
  FROM a WHERE code <> '' GROUP BY code
),
towns AS (SELECT code, list_slice(list({'name': locality, 'n': n} ORDER BY n DESC, locality), 1, ${MAX_POSTCODE_LOCALITIES}) AS localities FROM (${counted('locality')}) GROUP BY code),
regions AS (SELECT code, list(region ORDER BY n DESC, region)[1] AS region FROM (${counted('region')}) GROUP BY code),
sources AS (SELECT code, list(source_slug ORDER BY n DESC, source_slug)[1] AS source FROM (${counted('source_slug')}) GROUP BY code)
SELECT codes.code AS code, n, n AS points, lat, lon, min_lon, min_lat, max_lon, max_lat, regions.region AS region, sources.source AS source, towns.localities AS localities
FROM codes
LEFT JOIN towns ON towns.code = codes.code
LEFT JOIN regions ON regions.code = codes.code
LEFT JOIN sources ON sources.code = codes.code
ORDER BY codes.code`
}

/** One staged unit postcode (`STAGED_POSTCODE_COLUMNS`), its code compacted. */
interface StagedUnitRow { code: string, lat: number, lon: number, locality: string | null, region: string | null, source_slug: string }

/**
 * The staged unit postcodes, sorted by compact code then source. A plain
 * sort, which DuckDB spills: Great Britain's 1.74 million units grouped or
 * windowed in SQL came near the process's memory limit.
 */
export function stagedUnitsSql(units: readonly string[]): string {
  return `SELECT ${compactCodeSql('code')} AS code, lat, lon, locality, region, source_slug
FROM read_parquet([${units.map(quoteSql).join(', ')}], hive_partitioning = false)
WHERE ${compactCodeSql('code')} <> ''
ORDER BY 1, source_slug, lat, lon`
}

/**
 * The address groups, then each staged unit no address names (the first of
 * a code given twice), merged in code order. Both inputs are sorted by the
 * compact code, which is ASCII, so DuckDB's order and JavaScript's agree.
 */
export async function* postcodeGroups(groups: AsyncIterable<PostcodeGroupRow>, units: AsyncIterable<StagedUnitRow>): AsyncGenerator<PostcodeGroupRow> {
  const a = groups[Symbol.asyncIterator]()
  const b = units[Symbol.asyncIterator]()
  let x = await a.next()
  let y = await b.next()
  let lastUnit = ''
  while (!x.done || !y.done) {
    if (!y.done && (y.value.code === lastUnit || (!x.done && y.value.code === x.value.code))) {
      y = await b.next() // named by an address, or given twice
      continue
    }
    if (!x.done && (y.done || x.value.code < y.value.code)) {
      yield x.value
      x = await a.next()
      continue
    }
    const u = y.value!
    lastUnit = u.code
    yield { code: u.code, n: 0, points: 1, lat: u.lat, lon: u.lon, min_lon: u.lon, min_lat: u.lat, max_lon: u.lon, max_lat: u.lat, region: u.region, source: u.source_slug, localities: u.locality ? [{ name: u.locality, n: 1 }] : null }
    y = await b.next()
  }
}

/** A full unit postcode as the Tier 2 store keeps it (app/Search/tier2/build.ts `postcode` table). */
export interface PostcodeUnit {
  /** Compact and upper case: `SW1A2AA`. */
  code: string
  lat: number
  lon: number
  addresses: number
  min_lon: number
  min_lat: number
  max_lon: number
  max_lat: number
  /** Display text of the locality with most of the code's addresses. */
  locality: string | null
  region: string | null
  /** `DataSource` slug behind most of its addresses: the credit of a postcode result (#44). */
  source: string
}

const round6 = (v: number): number => Math.round(v * 1e6) / 1e6

/** Running totals of one postcode area. */
export class AreaTotals {
  n = 0
  lat = 0
  lon = 0
  minLon = Infinity
  minLat = Infinity
  maxLon = -Infinity
  maxLat = -Infinity
  units = 0
  /** Units only a postcode source gives, with no addresses. */
  sourceUnits = 0
  /** Points behind the centroid. */
  points = 0
  readonly localities = new Map<string, number>()
  readonly regions = new Map<string, number>()
  readonly sources = new Map<string, number>()

  add(row: PostcodeGroupRow): void {
    const n = Number(row.n)
    const w = Number(row.points)
    this.n += n
    this.points += w
    if (n === 0) this.sourceUnits++
    this.lat += row.lat * w
    this.lon += row.lon * w
    this.minLon = Math.min(this.minLon, row.min_lon)
    this.minLat = Math.min(this.minLat, row.min_lat)
    this.maxLon = Math.max(this.maxLon, row.max_lon)
    this.maxLat = Math.max(this.maxLat, row.max_lat)
    for (const l of row.localities ?? []) this.localities.set(l.name, (this.localities.get(l.name) ?? 0) + Number(l.n))
    if (row.region) this.regions.set(row.region, (this.regions.get(row.region) ?? 0) + w)
    this.sources.set(row.source, (this.sources.get(row.source) ?? 0) + w)
  }
}

/** Keys of a count map, most first, ties alphabetical. */
function ranked(counts: ReadonlyMap<string, number>): string[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k)
}

/** The importance of a postcode area: like a town of the people at its addresses. */
export function postcodeImportance(addresses: number): number {
  return placeImportance({ population: addresses * PEOPLE_PER_ADDRESS, level: 'town' })
}

/** One area as a Tier 1 document. */
export function toPostcodeDocument(country: string, area: string, totals: AreaTotals): StreetImportDocument {
  const profile = profileFor(country)
  const registered = ranked(totals.localities).slice(0, MAX_POSTCODE_LOCALITIES)
  const region = ranked(totals.regions)[0] ?? ''
  const within = { region, postcode: area, at: { lat: totals.lat / totals.points, lon: totals.lon / totals.points } }
  const mapped = registered.map(name => profile?.townName(name, within) ?? name)
  const inferred = !mapped.length ? profile?.townName('', within) : ''
  const localityNames = [...new Set(inferred ? [inferred] : mapped)]
  const locality = new Set<string>()
  for (const name of [...localityNames, ...registered]) for (const form of placeNameForms(name, profile)) locality.add(form)
  const pattern = POSTCODE_PATTERNS[country]!
  // The area as written when it is a full code (`110 00`, `00-950`): folded, a second searchable form.
  const written = pattern.full.test(area) ? foldText(pattern.format(area)) : ''
  const display = pattern.full.test(area) ? pattern.format(area) : area.toUpperCase()
  return {
    id: postcodeId(country, area),
    kind: 'postcode',
    name: area,
    name_alt: written && written !== area ? [written] : [],
    locality: [...locality],
    region: region ? [foldText(region)].filter(Boolean) : [],
    postcodes: [area],
    country,
    location: [round6(totals.lat / totals.points), round6(totals.lon / totals.points)],
    bbox: [round6(totals.minLon), round6(totals.minLat), round6(totals.maxLon), round6(totals.maxLat)],
    importance: postcodeImportance(totals.n + totals.sourceUnits * ADDRESSES_PER_UNIT),
    n_addr: totals.n,
    d_street: display,
    d_locality: localityNames[0] ?? '',
    d_region: region,
    d_postcode: display,
    ...(localityNames.length ? { d_localities: localityNames } : {}),
    source: ranked(totals.sources)[0]!,
  }
}

export interface PostcodeReport {
  postcodesVersion: number
  country: string
  level: PostcodeLevel
  conflatedSha256: string
  /** Tier 1 documents written. */
  areas: number
  /** Unit postcodes for Tier 2 (0 where the level is `area`). */
  units: number
  /** Addresses whose postcode is valid for the country. */
  addresses: number
  /** Units from a postcode source that no address names (#26); absent before version 3. */
  sourceUnits?: number
  /** SHA-256 of each staged postcode file read (#26). */
  stagedPostcodesSha256?: Record<string, string>
  /** Distinct values that are not a postcode of the country, and their addresses. */
  invalidCodes: number
  invalidAddresses: number
  docsFile: string
  unitsFile: string | null
  contentHash: string
  seconds: number
  builtAt: string
}

export async function readPostcodeReport(buildDir: string, country: string): Promise<PostcodeReport | undefined> {
  const f = postcodeReportFile(buildDir, country)
  return existsSync(f) ? await Bun.file(f).json() as PostcodeReport : undefined
}

/**
 * Builds the postcode areas and units of one conflated country. A country
 * already built by this version of the code from the same input is skipped.
 */
export async function buildCountryPostcodes(options: { buildDir: string, country: string }): Promise<{ report: PostcodeReport, skipped: boolean }> {
  const country = assertCountry(options.country)
  const { buildDir } = options
  const conflated = conflatedFile(buildDir, country)
  if (!existsSync(conflated))
    throw new Error(`${country}: not conflated (${conflated} is missing)`)
  const level = postcodeLevel(country)
  const conflatedSha256 = await sha256File(conflated)
  const stagedUnits = level === 'none' ? [] : stagedPostcodeFiles(buildDir, country)
  const stagedPostcodesSha256: Record<string, string> = {}
  for (const f of stagedUnits) stagedPostcodesSha256[basename(f)] = await sha256File(f)
  const existing = await readPostcodeReport(buildDir, country)
  if (existing?.postcodesVersion === POSTCODES_VERSION && existing.conflatedSha256 === conflatedSha256 && JSON.stringify(existing.stagedPostcodesSha256 ?? {}) === JSON.stringify(stagedPostcodesSha256) && existsSync(existing.docsFile) && (!existing.unitsFile || existsSync(existing.unitsFile)))
    return { report: existing, skipped: true }

  const started = performance.now()
  mkdirSync(postcodesDir(buildDir, country), { recursive: true })
  const docsOut = postcodeDocsFile(buildDir, country)
  const unitsOut = postcodeUnitsFile(buildDir, country)
  const docsTmp = `${docsOut}.tmp`
  const unitsTmp = `${unitsOut}.tmp`
  const units = level === 'unit'
  const profile = profileFor(country)
  const areas = new Map<string, AreaTotals>()
  let unitCount = 0
  let sourceUnits = 0
  let addresses = 0
  let invalidCodes = 0
  let invalidAddresses = 0
  try {
    const unitWriter = units ? freshWriter(unitsTmp) : undefined
    if (level !== 'none') {
      const groups = duckdbRows<PostcodeGroupRow>(postcodeGroupsSql(conflated))
      const rows = stagedUnits.length ? postcodeGroups(groups, duckdbRows<StagedUnitRow>(stagedUnitsSql(stagedUnits))) : groups
      for await (const row of rows) {
        const code = canonicalPostcode(country, row.code)
        if (!code) {
          invalidCodes++
          invalidAddresses += Number(row.n)
          continue
        }
        addresses += Number(row.n)
        if (Number(row.n) === 0) sourceUnits++
        const area = postcodeArea(country, code)
        let totals = areas.get(area)
        if (!totals) areas.set(area, totals = new AreaTotals())
        totals.add(row)
        totals.units++
        if (unitWriter) {
          const rawLocality = row.localities?.[0]?.name ?? null
          const unitWithin = { region: row.region, postcode: code, at: { lat: row.lat, lon: row.lon } }
          const unitLocality = (profile?.townName(rawLocality ?? '', unitWithin) || rawLocality) || null
          const unit: PostcodeUnit = {
            code: code.toUpperCase(),
            lat: round6(row.lat),
            lon: round6(row.lon),
            addresses: Number(row.n),
            min_lon: round6(row.min_lon),
            min_lat: round6(row.min_lat),
            max_lon: round6(row.max_lon),
            max_lat: round6(row.max_lat),
            locality: unitLocality,
            region: row.region,
            source: row.source,
          }
          unitWriter.write(`${JSON.stringify(unit)}\n`)
          unitCount++
        }
      }
    }
    await unitWriter?.end()

    const docs = [...areas.entries()].map(([area, totals]) => toPostcodeDocument(country, area, totals))
    docs.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0))
    for (let i = 1; i < docs.length; i++) {
      if (docs[i]!.id === docs[i - 1]!.id)
        throw new Error(`${country}: postcode areas ${docs[i - 1]!.name} and ${docs[i]!.name} hash to the same id`)
    }
    const written = await writeZstdLines((async function* () { for (const d of docs) yield JSON.stringify(d) })(), docsTmp)
    renameSync(docsTmp, docsOut)
    if (units) renameSync(unitsTmp, unitsOut)
    else rmSync(unitsOut, { force: true })

    const report: PostcodeReport = {
      postcodesVersion: POSTCODES_VERSION,
      country,
      level,
      conflatedSha256,
      areas: docs.length,
      units: unitCount,
      addresses,
      sourceUnits,
      ...(stagedUnits.length ? { stagedPostcodesSha256 } : {}),
      invalidCodes,
      invalidAddresses,
      docsFile: docsOut,
      unitsFile: units ? unitsOut : null,
      contentHash: written.sha256,
      seconds: Math.round((performance.now() - started) / 1000),
      builtAt: new Date().toISOString(),
    }
    await Bun.write(postcodeReportFile(buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
    return { report, skipped: false }
  }
  finally {
    for (const f of [docsTmp, unitsTmp]) rmSync(f, { force: true })
  }
}

/** The unit postcodes of a built country, for `buildAddressStore`'s `postcodes` (empty where there are none). */
export async function* readPostcodeUnits(file: string | null | undefined): AsyncGenerator<PostcodeUnit> {
  if (!file || !existsSync(file)) return
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of Bun.file(file).stream()) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) if (line) yield JSON.parse(line) as PostcodeUnit
  }
  if (rest.trim()) yield JSON.parse(rest) as PostcodeUnit
}
