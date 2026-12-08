/**
 * The boundary index (#155): which administrative areas a point is in, from
 * country down to neighbourhood.
 *
 * The areas are Overture's divisions theme (`division_area`, land areas
 * only). It is ODbL, with OpenStreetMap as its main source
 * (docs/legal/data-licences.md, S42), so it is kept apart exactly like the
 * timezone index (S41): a separate database that is never joined to the
 * search index or the places tier, each answer a Produced Work carrying the
 * credit, and the index publishable under the ODbL with the build that made
 * it. Places and the admin hierarchy inside search results stay on GeoNames
 * and the address sources (S28).
 *
 * The build stages the launch countries' areas from Overture's bucket into
 * one Parquet file, simplified per level (`BOUNDARY_TOLERANCE`), then writes
 * `boundaries.sqlite` into the release directory, read-only at serving time
 * (app/Search/Lookup/BoundaryLookup.ts):
 *
 *   divisions(id, gers, level, country, region, name, names)
 *                                        one row per division: its Overture
 *                                        id, level rank, ISO codes, primary
 *                                        name and names by language
 *   polygons(id, division)               one row per polygon (outer ring and
 *                                        its holes)
 *   arrays('boxes')                      every polygon's division, level and
 *                                        bounding box as one Int32 array, so
 *                                        opening the index is one read
 *   edges(polygon, band, chains)         the rings cut into bands
 *                                        (app/Data/PolygonBands.ts)
 *   coverage(country, level, divisions)  how many divisions each country has
 *                                        at each level, from this build
 */

import type { Ring } from './PolygonBands'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duckdbExec, duckdbRows } from './duckdb'
import { BAND_MICRODEGREES, bandChains, encodeChains, ringBox } from './PolygonBands'

export const BOUNDARIES_FILE = 'boundaries.sqlite'
/** The index layout; a reader refuses any other. */
export const BOUNDARY_INDEX_SCHEMA = 1

/** Overture's division subtypes, from the largest down; the index stores a level as its position here. */
export const BOUNDARY_LEVELS = ['country', 'dependency', 'region', 'county', 'localadmin', 'locality', 'macrohood', 'neighborhood', 'microhood'] as const
export type BoundaryLevel = typeof BOUNDARY_LEVELS[number]

/**
 * Simplification per level, in degrees (Douglas-Peucker, topology kept): a
 * point within about this distance of a border may get either side. 0.001°
 * is about 110 m of latitude, 0.0001° about 11 m. Measured on the
 * 2026-11-18.0 release for the launch countries, it takes the areas from 163M
 * vertices to 46M.
 */
export const BOUNDARY_TOLERANCE: Record<BoundaryLevel, number> = {
  country: 0.001,
  dependency: 0.001,
  region: 0.0005,
  county: 0.0002,
  localadmin: 0.0002,
  locality: 0.0001,
  macrohood: 0.00005,
  neighborhood: 0.00005,
  microhood: 0.00005,
}

/**
 * The dataset's licence and credit (docs/legal/data-licences.md, S42). Like
 * the timezone boundaries, not a `DataSource`: it is no country's address
 * source. `GET /v1/boundaries` and `/v1/attribution` carry the credit.
 */
export const BOUNDARY_DATASET = {
  slug: 'overture-divisions',
  name: 'Overture Maps divisions',
  licenceRow: 'S42',
  licenseSpdx: 'ODbL-1.0',
  licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  attribution: 'Boundaries from Overture Maps Foundation divisions, © OpenStreetMap contributors (openstreetmap.org/copyright), ODbL',
  url: 'https://docs.overturemaps.org/guides/divisions/',
} as const

/** One staged area: a division's land polygon or polygons, simplified. */
export interface BoundaryArea {
  /** Overture's id for the division (GERS), stable across releases. */
  division_id: string
  subtype: BoundaryLevel
  /** ISO 3166-1 alpha-2. */
  country: string
  /** ISO 3166-2 of the first-level region the area is in (its own code for a region). */
  region: string | null
  name: string | null
  /** Names by language tag (`names.common`), or null. */
  common: Record<string, string> | null
  geometry: { type: 'Polygon', coordinates: Ring[] } | { type: 'MultiPolygon', coordinates: Ring[][] }
}

export interface BoundaryIndexReport {
  file: string
  /** The Overture release the areas came from. */
  version: string
  divisions: number
  polygons: number
  vertices: number
  bytes: number
  /** Divisions per country and level. */
  coverage: Record<string, Partial<Record<BoundaryLevel, number>>>
}

/** The ISO code a division of `level` answers with: the country's for a country, the region's for a region, else none. */
export function isoCodeFor(level: BoundaryLevel, country: string, region: string | null): string | null {
  if (level === 'country' || level === 'dependency')
    return country
  if (level === 'region')
    return region
  return null
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, '\'\'')}'`
}


/** `[minLng, minLat, maxLng, maxLat]` in degrees. */
export type BBox = readonly [number, number, number, number]

/**
 * The DuckDB statement that stages the areas of `countries` from `release`
 * into `file`; only those whose box meets `bbox` when given (a sample).
 */
export function stageBoundariesSql(release: string, countries: readonly string[], file: string, bbox?: BBox): string {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release))
    throw new Error(`not an Overture release id: ${release}`)
  const codes = countries.map((code) => {
    if (!/^[A-Z]{2}$/.test(code))
      throw new Error(`not an ISO 3166-1 alpha-2 code: ${code}`)
    return sqlString(code)
  })
  if (bbox && (bbox.length !== 4 || !bbox.every(Number.isFinite)))
    throw new Error(`not a bounding box: ${bbox.join(',')}`)
  const within = bbox ? ` AND bbox.xmax >= ${bbox[0]} AND bbox.ymax >= ${bbox[1]} AND bbox.xmin <= ${bbox[2]} AND bbox.ymin <= ${bbox[3]}` : ''
  const tolerance = BOUNDARY_LEVELS.map(level => `WHEN ${sqlString(level)} THEN ${BOUNDARY_TOLERANCE[level]}`).join(' ')
  return `INSTALL spatial; LOAD spatial;
COPY (
  SELECT division_id, subtype, country, region, names."primary" AS name, to_json(names.common) AS common,
    ST_SimplifyPreserveTopology(geometry, CASE subtype ${tolerance} END) AS geometry
  FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=divisions/type=division_area/*', hive_partitioning=1)
  WHERE is_land AND subtype IN (${BOUNDARY_LEVELS.map(sqlString).join(', ')}) AND country IN (${codes.join(', ')})${within}
) TO ${sqlString(file)} (FORMAT parquet, COMPRESSION zstd);`
}

export interface StageBoundariesOptions {
  release: string
  countries: readonly string[]
  /** Where the staged Parquet is kept between builds. */
  cacheDir: string
  /** Only the areas meeting this box (a sample release). */
  bbox?: BBox
}

/** Stage the areas once per release, country set and box; returns the Parquet file. */
export async function stageBoundaries(options: StageBoundariesOptions): Promise<string> {
  const countries = [...new Set(options.countries.map(c => c.toUpperCase()))].sort()
  const key = new Bun.CryptoHasher('sha256').update(`${countries.join(',')}|${options.bbox?.join(',') ?? ''}`).digest('hex').slice(0, 12)
  const file = join(options.cacheDir, `division-areas-${options.release}-${key}.parquet`)
  if (existsSync(file) && statSync(file).size > 0)
    return file
  mkdirSync(options.cacheDir, { recursive: true })
  const partial = `${file}.part`
  rmSync(partial, { force: true })
  await duckdbExec(stageBoundariesSql(options.release, countries, partial, options.bbox), { s3: true })
  renameSync(partial, file)
  return file
}

interface StagedRow {
  division_id: string
  subtype: string
  country: string
  region: string | null
  name: string | null
  common: string | Record<string, string> | null
  /** JSON columns arrive as values in DuckDB's jsonlines output, or as text. */
  geometry: string | BoundaryArea['geometry']
}

/**
 * The staged areas, in file order. Not sorted: a sort carries every area's
 * geometry and does not fit DuckDB's memory cap, and nothing needs it, since
 * where two areas of one level hold a point the lookup takes the lower
 * division id whatever order they were written in.
 */
export async function* readStagedBoundaries(file: string): AsyncGenerator<BoundaryArea> {
  const sql = `INSTALL spatial; LOAD spatial; SET preserve_insertion_order=true;
SELECT division_id, subtype, country, region, name, common, ST_AsGeoJSON(geometry) AS geometry
FROM read_parquet(${sqlString(file)})
WHERE NOT ST_IsEmpty(geometry);`
  for await (const row of duckdbRows<StagedRow>(sql)) {
    const common = typeof row.common === 'string' ? JSON.parse(row.common) as Record<string, string> | null : row.common
    yield {
      division_id: row.division_id,
      subtype: row.subtype as BoundaryLevel,
      country: row.country,
      region: row.region,
      name: row.name,
      common: common && Object.keys(common).length > 0 ? common : null,
      geometry: typeof row.geometry === 'string' ? JSON.parse(row.geometry) as BoundaryArea['geometry'] : row.geometry,
    }
  }
}

/** Fields per polygon in the `boxes` array: division id, level rank, min x, min y, max x, max y. */
export const BOX_STRIDE = 6

/** Write the index for `areas` to `file`, replacing it only once complete. */
export async function writeBoundaryIndex(areas: AsyncIterable<BoundaryArea> | Iterable<BoundaryArea>, file: string, version: string): Promise<BoundaryIndexReport> {
  mkdirSync(dirname(file), { recursive: true })
  const partial = `${file}.part`
  rmSync(partial, { force: true })
  const db = new Database(partial, { create: true })
  const divisions = new Map<string, number>()
  const coverage: BoundaryIndexReport['coverage'] = {}
  const boxes: number[] = []
  let polygons = 0
  let vertices = 0
  try {
    db.run('PRAGMA journal_mode = OFF')
    db.run('PRAGMA synchronous = OFF')
    db.run('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.run('CREATE TABLE divisions (id INTEGER PRIMARY KEY, gers TEXT NOT NULL UNIQUE, level INTEGER NOT NULL, country TEXT NOT NULL, region TEXT, name TEXT, names TEXT)')
    db.run('CREATE TABLE polygons (id INTEGER PRIMARY KEY, division INTEGER NOT NULL)')
    db.run('CREATE TABLE edges (polygon INTEGER NOT NULL, band INTEGER NOT NULL, chains BLOB NOT NULL, PRIMARY KEY (polygon, band)) WITHOUT ROWID')
    db.run('CREATE TABLE arrays (name TEXT PRIMARY KEY, data BLOB NOT NULL)')
    db.run('CREATE TABLE coverage (country TEXT NOT NULL, level TEXT NOT NULL, divisions INTEGER NOT NULL, PRIMARY KEY (country, level)) WITHOUT ROWID')
    const insertDivision = db.prepare('INSERT INTO divisions (id, gers, level, country, region, name, names) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertPolygon = db.prepare('INSERT INTO polygons (id, division) VALUES (?, ?)')
    const insertEdges = db.prepare('INSERT INTO edges (polygon, band, chains) VALUES (?, ?, ?)')

    // Batches of areas per transaction: the areas stream from DuckDB, so the
    // whole set is never in memory.
    let batch: BoundaryArea[] = []
    const flush = db.transaction((items: BoundaryArea[]) => {
      for (const area of items) {
        const level = BOUNDARY_LEVELS.indexOf(area.subtype)
        if (level < 0)
          throw new Error(`division ${area.division_id} has an unknown subtype ${area.subtype}`)
        let division = divisions.get(area.division_id)
        if (division === undefined) {
          division = divisions.size + 1
          divisions.set(area.division_id, division)
          insertDivision.run(division, area.division_id, level, area.country, area.region, area.name, area.common ? JSON.stringify(area.common) : null)
          const counts = coverage[area.country] ??= {}
          counts[area.subtype] = (counts[area.subtype] ?? 0) + 1
        }
        const parts = area.geometry.type === 'Polygon' ? [area.geometry.coordinates] : area.geometry.coordinates
        for (const rings of parts) {
          const outer = rings[0]
          if (!outer || outer.length < 4)
            continue
          const id = ++polygons
          insertPolygon.run(id, division)
          boxes.push(division, level, ...ringBox(outer))
          for (const [band, chains] of bandChains(rings))
            insertEdges.run(id, band, encodeChains(chains))
          vertices += rings.reduce((sum, ring) => sum + ring.length, 0)
        }
      }
    })
    for await (const area of areas) {
      batch.push(area)
      if (batch.length >= 500) {
        flush(batch)
        batch = []
      }
    }
    flush(batch)

    db.transaction(() => {
      db.prepare('INSERT INTO arrays (name, data) VALUES (?, ?)').run('boxes', new Uint8Array(Int32Array.from(boxes).buffer))
      const insertCoverage = db.prepare('INSERT INTO coverage (country, level, divisions) VALUES (?, ?, ?)')
      for (const [country, counts] of Object.entries(coverage)) {
        for (const [level, n] of Object.entries(counts))
          insertCoverage.run(country, level, n)
      }
      const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
      meta.run('schema', String(BOUNDARY_INDEX_SCHEMA))
      meta.run('source', BOUNDARY_DATASET.slug)
      meta.run('version', version)
      meta.run('band', String(BAND_MICRODEGREES))
      meta.run('tolerance', JSON.stringify(BOUNDARY_TOLERANCE))
      meta.run('built_at', new Date().toISOString())
    })()
    db.run('VACUUM')
  }
  finally {
    db.close()
  }
  renameSync(partial, file)
  return { file, version, divisions: divisions.size, polygons, vertices, bytes: statSync(file).size, coverage }
}

export interface BuildBoundaryIndexOptions {
  /** The release directory the index is written into. */
  outDir: string
  /** Where the staged areas are kept between builds. */
  cacheDir: string
  /** The Overture release to read. */
  release: string
  countries: readonly string[]
  bbox?: BBox
}

/** Stage the areas (once) and write `boundaries.sqlite` into `outDir`. */
export async function buildBoundaryIndex(options: BuildBoundaryIndexOptions): Promise<BoundaryIndexReport> {
  const staged = await stageBoundaries({ release: options.release, countries: options.countries, cacheDir: options.cacheDir, ...(options.bbox ? { bbox: options.bbox } : {}) })
  return writeBoundaryIndex(readStagedBoundaries(staged), join(options.outDir, BOUNDARIES_FILE), options.release)
}
