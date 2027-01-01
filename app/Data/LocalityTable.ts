/**
 * The locality table (#29): the municipality each street lies in, so that a
 * street's `locality[]` names its city as well as whatever its address
 * source gives. Sources often give a postal community or a district instead:
 * Massachusetts' statewide addresses put Dorchester streets in "DORCHESTER",
 * never "Boston", so "Adams St Boston" could not use the locality at all.
 *
 * A country takes part when it has a municipality source cleared for the
 * search index (`MUNICIPALITY_SOURCES`). The boundary index (#155) cannot be
 * one: it is Overture divisions under the ODbL, kept apart from search by
 * licence rows S42 and S28. Today that is the United States, from the Census
 * Bureau's TIGER/Line PLACE layer (incorporated places and census-designated
 * places, a US federal work under the same licence row as the address
 * ranges, S34).
 *
 * The step runs between conflation and clustering and writes, under
 * `<build>/localities/country=CC/`:
 *
 *   areas.parquet                  one row per municipality: GEOID, the name
 *                                  people use (`municipalName`), its polygon
 *   street-municipalities.parquet  per street id, the municipalities holding
 *                                  at least `MIN_MUNICIPALITY_SHARE` of its
 *                                  address points, the largest share first
 *   report.json                    counts, and the conflated file's checksum
 *
 * Clustering adds those names to the searchable `locality[]`; the displayed
 * locality stays the source's (Dorchester, MA 02122 is how the address is
 * written).
 */

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { conflatedFile } from './Conflation'
import { duckdbExec, duckdbRows } from './duckdb'
import { freshWriter } from './sink'
import { TIGER_SOURCE_SLUG } from './sources/tiger'
import { quoteSql, sha256File } from './Staging'

/** Bump when the table changes for the same input. */
export const LOCALITY_TABLE_VERSION = 2

/** A municipality is a street's when it holds at least this share of the street's address points. */
export const MIN_MUNICIPALITY_SHARE = 0.2

/** The municipality source of each country that has one cleared for the search index. */
export const MUNICIPALITY_SOURCES: Readonly<Record<string, { slug: string, layer: 'PLACE', name: string }>> = {
  US: { slug: TIGER_SOURCE_SLUG, layer: 'PLACE', name: 'Census TIGER/Line places' },
}

export function municipalitySourceOf(country: string): (typeof MUNICIPALITY_SOURCES)[string] | undefined {
  return MUNICIPALITY_SOURCES[country.toUpperCase()]
}

export const localitiesDir = (buildDir: string, country: string): string => join(buildDir, 'localities', `country=${country.toUpperCase()}`)
export const municipalAreasFile = (buildDir: string, country: string): string => join(localitiesDir(buildDir, country), 'areas.parquet')
export const streetMunicipalitiesFile = (buildDir: string, country: string): string => join(localitiesDir(buildDir, country), 'street-municipalities.parquet')
export const localityReportFile = (buildDir: string, country: string): string => join(localitiesDir(buildDir, country), 'report.json')

/** One PLACE record's naming fields. */
export interface PlaceNaming {
  name: string
  /** Legal/statistical area description code: `25` city, `57` CDP, `MG` metropolitan government … */
  lsad: string | null
  /** Class code: `C8` is the balance of a consolidated city. */
  classfp: string | null
}

/** Legal descriptions that end a consolidated government's name. */
const GOVERNMENT_SUFFIX = /\s+(?:metropolitan government|metro government|consolidated government|unified government|urban county|city|town)$/i

/**
 * The name people use for a place. Most PLACE names already are
 * (`Boston`, `Fleming-Neon`). A consolidated city-county carries its
 * government in the name: the balance of Nashville is "Nashville-Davidson
 * metropolitan government (balance)", Lexington is "Lexington-Fayette", and
 * Hartsville is "Hartsville/Trousdale County". For those the city is the part
 * before the first `-`, `/` or `,`. A consolidated name that leaves only a
 * county (Greeley County, KS) names no municipality: null. A town with a second
 * name in brackets goes by that one (`San Buenaventura (Ventura)`), an area the
 * Census drew itself by the first (`Village of Oak Creek (Big Park)`), and nobody
 * but the Census divides Honolulu.
 */
export function municipalName(place: PlaceNaming): string | null {
  let name = place.name.trim().replace(/\s*\(balance\)$/i, '')
  const called = /^(.+?)\s*\((.+)\)$/.exec(name)
  if (called)
    name = (place.lsad === '57' ? called[1] : called[2])!
  if (/^(?:urban|east) honolulu$/i.test(name))
    return 'Honolulu'
  if (/^Islamorada, /.test(name))
    return 'Islamorada'
  const consolidated = place.classfp === 'C8'
    || ['CG', 'MG', 'UC', 'UG'].includes(place.lsad ?? '')
    || /\/.+ County$/i.test(name)
  if (consolidated) {
    name = name.replace(GOVERNMENT_SUFFIX, '')
    name = name.split(/[-/,]/)[0]!.trim()
    if (/ County$/i.test(name))
      return null
  }
  return name || null
}

/** One state's PLACE file on disk. */
export interface PlaceFile { code: string, path: string }

/** The DuckDB statements that read every PLACE file into one Parquet file, geometry as WKB. */
export function placeAreasSql(files: readonly PlaceFile[], out: string): string {
  const reads = files.map((file) => {
    const shp = `${file.path.replace(/^.*\//, '').replace(/\.zip$/, '')}.shp`
    return `SELECT GEOID AS geoid, NAME AS name, LSAD AS lsad, CLASSFP AS classfp, ST_AsWKB(geom) AS wkb FROM ST_Read(${quoteSql(`/vsizip/${file.path}/${shp}`)})`
  })
  return `INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
COPY (${reads.join('\nUNION ALL ')}) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd);`
}

/** The DuckDB statements that find each street's municipalities and write them to `out`. */
export function streetMunicipalitiesSql(input: { conflated: string, areas: string, names: string, out: string, minShare: number }): string {
  return `INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
CREATE TEMP TABLE n AS SELECT * FROM read_json(${quoteSql(input.names)}, format = 'newline_delimited', columns = {geoid: 'VARCHAR', municipality: 'VARCHAR'});
CREATE TEMP TABLE p AS SELECT n.municipality, ST_GeomFromWKB(r.wkb) AS geom FROM read_parquet(${quoteSql(input.areas)}) r JOIN n USING (geoid);
CREATE TEMP TABLE pts AS SELECT street_id, lat, lon FROM read_parquet(${quoteSql(input.conflated)}) WHERE NOT duplicate AND street_id IS NOT NULL AND lat IS NOT NULL AND lon IS NOT NULL;
CREATE TEMP TABLE hits AS
  SELECT pts.street_id, p.municipality, count(*) AS n
  FROM pts JOIN p ON ST_Contains(p.geom, ST_Point(pts.lon, pts.lat))
  GROUP BY ALL;
CREATE TEMP TABLE tot AS SELECT street_id, count(*) AS n FROM pts GROUP BY ALL;
COPY (
  SELECT h.street_id, list(h.municipality ORDER BY h.n DESC, h.municipality) AS municipalities
  FROM hits h JOIN tot t USING (street_id)
  WHERE h.n >= ${input.minShare} * t.n
  GROUP BY h.street_id
  ORDER BY h.street_id
) TO ${quoteSql(input.out)} (FORMAT parquet, COMPRESSION zstd);
COPY (SELECT (SELECT count(*) FROM pts) AS addresses, (SELECT sum(n) FROM hits) AS in_area, (SELECT count(*) FROM tot) AS streets) TO ${quoteSql(`${input.out}.counts.json`)} (FORMAT json);`
}

/** The distinct regions (USPS state codes in the US) of a country's conflated addresses, to fetch only their files. */
export async function conflatedRegions(buildDir: string, country: string): Promise<string[]> {
  const regions: string[] = []
  for await (const row of duckdbRows<{ region: string }>(`SELECT DISTINCT region FROM read_parquet(${quoteSql(conflatedFile(buildDir, country))}) WHERE region IS NOT NULL ORDER BY region`))
    regions.push(row.region)
  return regions
}

export interface LocalityReport {
  localityTableVersion: number
  country: string
  source: string
  /** The source's release (a TIGER/Line vintage). */
  version: string
  /** Municipality polygons read, and how many of them name a municipality. */
  areas: number
  named: number
  /** Address points (duplicates removed), and how many lie in a municipality. */
  addresses: number
  inArea: number
  streets: number
  /** Streets given at least one municipality. */
  streetsNamed: number
  conflatedSha256: string
}

export interface BuildLocalityOptions {
  buildDir: string
  country: string
  /** The source's release, recorded in the report. */
  version: string
  files: readonly PlaceFile[]
  minShare?: number
}

/**
 * Writes a country's locality table from its municipality files and its
 * conflated addresses. Replaces an earlier table for the build.
 */
export async function buildLocalityTable(options: BuildLocalityOptions): Promise<LocalityReport> {
  const country = options.country.toUpperCase()
  const source = municipalitySourceOf(country)
  if (!source)
    throw new Error(`${country} has no municipality source cleared for the search index (MUNICIPALITY_SOURCES)`)
  const conflated = conflatedFile(options.buildDir, country)
  if (!existsSync(conflated))
    throw new Error(`No conflated addresses for ${country} at ${conflated}: conflate it first (#33)`)
  if (!options.files.length)
    throw new Error(`No ${source.name} files for ${country}`)

  const dir = localitiesDir(options.buildDir, country)
  mkdirSync(dir, { recursive: true })
  const areas = municipalAreasFile(options.buildDir, country)
  const out = streetMunicipalitiesFile(options.buildDir, country)
  const names = join(dir, 'names.ndjson')
  for (const file of [`${areas}.tmp`, `${out}.tmp`, `${out}.tmp.counts.json`]) rmSync(file, { force: true })

  await duckdbExec(placeAreasSql(options.files, `${areas}.tmp`))
  renameSync(`${areas}.tmp`, areas)

  // The naming rule is Bun's: DuckDB lists the places, Bun names each, DuckDB joins them back.
  let read = 0
  let named = 0
  const writer = freshWriter(names)
  try {
    for await (const row of duckdbRows<{ geoid: string, name: string, lsad: string | null, classfp: string | null }>(`SELECT geoid, name, lsad, classfp FROM read_parquet(${quoteSql(areas)})`)) {
      read++
      const municipality = municipalName(row)
      if (!municipality) continue
      named++
      writer.write(`${JSON.stringify({ geoid: row.geoid, municipality })}\n`)
    }
  }
  finally {
    await writer.end()
  }

  await duckdbExec(streetMunicipalitiesSql({ conflated, areas, names, out: `${out}.tmp`, minShare: options.minShare ?? MIN_MUNICIPALITY_SHARE }))
  const counts = await Bun.file(`${out}.tmp.counts.json`).json() as { addresses: number, in_area: number | null, streets: number }
  rmSync(`${out}.tmp.counts.json`, { force: true })
  renameSync(`${out}.tmp`, out)
  rmSync(names, { force: true })

  let streetsNamed = 0
  for await (const row of duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM read_parquet(${quoteSql(out)})`))
    streetsNamed = Number(row.n)

  const report: LocalityReport = {
    localityTableVersion: LOCALITY_TABLE_VERSION,
    country,
    source: source.slug,
    version: options.version,
    areas: read,
    named,
    addresses: Number(counts.addresses),
    inArea: Number(counts.in_area ?? 0),
    streets: Number(counts.streets),
    streetsNamed,
    conflatedSha256: await sha256File(conflated),
  }
  await Bun.write(localityReportFile(options.buildDir, country), `${JSON.stringify(report, null, 2)}\n`)
  return report
}
