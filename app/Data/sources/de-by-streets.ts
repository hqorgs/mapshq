/**
 * Bavaria's streets (#25), from the state survey's landscape model, ATKIS
 * Basis-DLM (Bayerische Vermessungsverwaltung, CC BY 4.0, licence review S53).
 *
 * Bavaria is the one Land whose house coordinates are sold, not open, so it
 * has no addresses here. Its landscape model is open, and holds the axis of
 * every road with its official name and 17-digit street key: the
 * municipality's number (`gemeindekennzeichen`, 8 digits), then a count that
 * tells streets of one name in one municipality apart. 218,000 streets.
 *
 * The state publishes one GeoPackage of about 5.5 GB, replaced every Sunday.
 * `prepareBavariaStreets` turns a week's file into one Parquet file:
 *
 * 1. A copy we kept of the pinned week is used when there is one
 *    (`KeptSources.ts`): the state serves only the latest.
 * 2. Else the archive's `Last-Modified` date must be the pinned week; a later
 *    one fails, naming it.
 * 3. DuckDB reads the named axes of `ROAD_LAYERS`, one row per stretch between
 *    two crossings, at a point on it in WGS 84.
 * 4. The municipality is the one the street key names, its name written out as
 *    people write it (`Dillingen a.d.Donau` is Dillingen an der Donau). The
 *    named settlement around the point is the district: a village's streets
 *    are found by the village, and three Hauptstraßen of one municipality are
 *    told apart.
 * 5. A hamlet without a named street is its own street (#486): its houses are
 *    `Haidling 2, 85567 Grafing`. About 5,400 built-up areas are such hamlets.
 *
 * Left out: names of car parks, rest areas, bus stations and climbing routes,
 * which are no streets, and roads in forests outside any municipality.
 */

import type { KeptSource } from '../KeptSources'
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../duckdb'
import { keptSource } from '../KeptSources'
import { quoteSql } from '../Staging'
import { findZipEntry, zipEntryStream } from '../ZipEntry'
import { SourceMappingError } from './index'

export const BAVARIA_STREETS_URL = 'https://geodaten.bayern.de/odd/m/2/basisdlm/plus/by_basisdlm_plus.zip'
export const BAVARIA_STREETS_FILE = 'streets.parquet'
export const BAVARIA_STREETS_VERSION_KEY = 'mapshq.de_by_streets.version'

/** The columns `prepareBavariaStreets` writes and `de-by-streets.sql` reads. */
export const BAVARIA_STREETS_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  id: 'VARCHAR',
  street: 'VARCHAR',
  street_key: 'VARCHAR',
  municipality: 'VARCHAR',
  settlement: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
}

/** The layers whose names are streets, and which of a layer's kinds are. */
export const ROAD_LAYERS: ReadonlyArray<{ layer: string, kinds?: { column: string, values: readonly string[] } }> = [
  { layer: 'L_42003_Strassenachse' },
  // Roads with separate carriageways.
  { layer: 'L_42005_Fahrbahnachse' },
  // Farm and forest roads: some are a village's named lanes.
  { layer: 'L_42008_Fahrwegachse' },
  // Named foot and cycle ways and alleys; climbing routes are not streets.
  { layer: 'L_53003_WegPfadSteig', kinds: { column: 'ART_art', values: ['Fußweg', 'Rad- und Fußweg', 'Radweg', 'Pfad'] } },
  // Squares; the layer also names car parks, rest areas and fairgrounds.
  { layer: 'F_42009_Platz', kinds: { column: 'FKT_funktion', values: ['Verkehrsfläche', 'Fußgängerzone'] } },
]

const MUNICIPALITIES = 'F_75003_KommunalesGebiet'
const SETTLEMENTS = 'F_52001_Ortslage'
/** A built-up area this near the town it is called after is that town's edge, not a hamlet of the name: `München` near Passau is one. */
const TOWN_EDGE_M = 3000
/** A forest or lake that belongs to no municipality. */
const UNINCORPORATED = 'Gemeindefreies Gebiet'

/**
 * How the survey shortens the names of 183 municipalities, longest forms
 * first: `Berg b.Neumarkt i.d.OPf.` is Berg bei Neumarkt in der Oberpfalz.
 */
export const TOWN_ABBREVIATIONS: ReadonlyArray<readonly [pattern: string, full: string]> = [
  [' b\\.Hl\\.Blut', ' beim Heiligen Blut'],
  [' a\\.d\\. ?', ' an der '],
  [' i\\.d\\. ?', ' in der '],
  [' v\\.d\\. ?', ' vor der '],
  [' r\\.d\\. ?', ' rechts der '],
  ['OPf\\.', 'Oberpfalz'],
  [' i\\. ?OB$', ' in Oberbayern'],
  [' i\\. ?NB$', ' in Niederbayern'],
  [' i\\. ?OFr\\.', ' in Oberfranken'],
  [' i\\. ?MFr\\.', ' in Mittelfranken'],
  [' i\\. ?UFr\\.', ' in Unterfranken'],
  [' i\\. ?Schw\\.', ' in Schwaben'],
  [' i\\. ?Bay\\.', ' in Bayern'],
  [' a\\. ?', ' am '],
  [' b\\. ?', ' bei '],
  [' i\\. ?', ' im '],
]

const fullNameSql = (column: string): string =>
  TOWN_ABBREVIATIONS.reduce((sql, [pattern, full]) => `regexp_replace(${sql}, ${quoteSql(pattern)}, ${quoteSql(full)}, 'g')`, `trim(${column})`)

/** The statement that turns the state's GeoPackage into the staged input. */
export function bavariaStreetsSql(gpkg: string, out: string, version: string): string {
  const layer = (name: string): string => `ST_Read(${quoteSql(gpkg)}, layer = ${quoteSql(name)})`
  const roads = ROAD_LAYERS.map(({ layer: name, kinds }) => `SELECT ONR_objektnummer AS id, trim(NAM_name) AS street, STS_strassenschluessel AS street_key, ${name.startsWith('L_42')} AS carries_cars, geom, ST_PointOnSurface(geom) AS p
  FROM ${layer(name)} WHERE NAM_name IS NOT NULL${kinds ? ` AND ${kinds.column} IN (${kinds.values.map(quoteSql).join(', ')})` : ''}`)
  return `INSTALL spatial; LOAD spatial;
CREATE TEMP TABLE towns AS
  SELECT GKZ_gemeindekennzeichen AS code, ${fullNameSql('BEZ_bezeichnung')} AS name, geom
  FROM ${layer(MUNICIPALITIES)} WHERE ADM_administrativeFunktion IS DISTINCT FROM ${quoteSql(UNINCORPORATED)};
-- A built-up area that runs on past a town's limits carries the town's name into its neighbours, so a
-- settlement called like a municipality says nothing about where a street is.
CREATE TEMP TABLE areas AS
  SELECT ONR_objektnummer AS id, ${fullNameSql('NAM_name')} AS name, geom, ST_PointOnSurface(geom) AS p FROM ${layer(SETTLEMENTS)}
  WHERE trim(coalesce(NAM_name, '')) <> '';
CREATE TEMP TABLE settlements AS SELECT name, geom FROM areas WHERE name NOT IN (SELECT name FROM towns);
CREATE TEMP TABLE roads AS
  SELECT row_number() OVER () AS n, r.id, r.street, r.street_key, towns.name AS municipality, r.carries_cars, r.geom, r.p
  FROM (${roads.join('\n  UNION ALL ')}) r JOIN towns ON towns.code = left(r.street_key, 8)
  -- A name has two letters: a layer also labels car parks and paths 'A' or '8'.
  WHERE regexp_matches(r.street, '\\pL.*\\pL');
CREATE TEMP TABLE placed AS
  SELECT roads.n, min(settlements.name) AS settlement FROM roads JOIN settlements ON ST_Contains(settlements.geom, roads.p) GROUP BY roads.n;
-- Every built-up area with the municipality it lies in, and whether a named road runs through it.
CREATE TEMP TABLE crossed AS
  SELECT DISTINCT areas.id FROM areas JOIN roads ON ST_Intersects(areas.geom, roads.geom) WHERE roads.carries_cars;
CREATE TEMP TABLE parts AS
  SELECT areas.id, areas.name, areas.p, towns.code, towns.name AS municipality, crossed.id IS NOT NULL AS has_streets
  FROM areas JOIN towns ON ST_Contains(towns.geom, areas.p) LEFT JOIN crossed ON crossed.id = areas.id;
CREATE TEMP TABLE hamlets AS
  SELECT * FROM parts
  WHERE NOT EXISTS (SELECT 1 FROM parts same WHERE same.code = parts.code AND same.name = parts.name AND same.has_streets)
    AND NOT EXISTS (SELECT 1 FROM roads WHERE left(roads.street_key, 8) = parts.code AND lower(roads.street) = lower(parts.name))
    AND name <> 'Stadt ' || municipality
    AND id NOT IN (SELECT parts.id FROM parts JOIN towns ON towns.name = parts.name
      WHERE towns.code <> parts.code AND ST_Distance(towns.geom, parts.p) < ${TOWN_EDGE_M});
COPY (
  SELECT id, street, street_key, municipality, settlement, ST_Y(g) AS lat, ST_X(g) AS lon
  FROM (
    SELECT roads.id, roads.street, roads.street_key, roads.municipality, placed.settlement, ST_Transform(roads.p, 'EPSG:25832', 'EPSG:4326', true) AS g FROM roads LEFT JOIN placed USING (n)
    UNION ALL SELECT id, name, code || '000000000', municipality, name, ST_Transform(p, 'EPSG:25832', 'EPSG:4326', true) FROM hamlets
  )
  ORDER BY street_key, street, id, lat, lon
) TO ${quoteSql(out)} (FORMAT parquet, COMPRESSION zstd, KV_METADATA {${quoteSql(BAVARIA_STREETS_VERSION_KEY)}: ${quoteSql(version)}});`
}

/** The day the state last replaced its file, `YYYY-MM-DD`. */
export async function currentBavariaRelease(get: typeof fetch = fetch): Promise<string> {
  const response = await get(BAVARIA_STREETS_URL, { method: 'HEAD' })
  if (!response.ok)
    throw new Error(`Bavaria's Basis-DLM: ${BAVARIA_STREETS_URL} answered ${response.status}`)
  const modified = new Date(response.headers.get('last-modified') ?? '')
  if (Number.isNaN(modified.getTime()))
    throw new Error(`Bavaria's Basis-DLM: ${BAVARIA_STREETS_URL} does not say when it was last changed`)
  return modified.toISOString().slice(0, 10)
}

export interface PrepareBavariaStreetsOptions {
  /** The pinned week, `YYYY-MM-DD` (config.mapshq.build.bavariaStreetsVersion). */
  version: string
  dir: string
  fetch?: typeof fetch
  /** Where a prepared week is kept; null keeps none. */
  kept?: KeptSource | null
  onProgress?: (message: string) => void | Promise<void>
}

/** One week's streets as Parquet (see the module comment); returns the file's path. */
export async function prepareBavariaStreets(options: PrepareBavariaStreetsOptions): Promise<string> {
  const { version, dir } = options
  const out = join(dir, BAVARIA_STREETS_FILE)
  if (existsSync(out))
    return out
  const kept = options.kept === undefined ? keptSource('de-by-streets', version, BAVARIA_STREETS_FILE) : options.kept
  const progress = async (m: string): Promise<void> => { await options.onProgress?.(m) }
  mkdirSync(dir, { recursive: true })
  if (await kept?.fetch(out)) {
    await progress(`using the kept copy of Bavaria's streets of ${version}`)
    return out
  }

  const get = options.fetch ?? fetch
  const current = await currentBavariaRelease(get)
  if (current !== version)
    throw new SourceMappingError(`Bavaria's Basis-DLM of ${version} is no longer served and no copy was kept; the state now serves ${current}. Set MAPS_DE_BY_STREETS_VERSION=${current} to build from it`)

  const work = join(dir, '.work')
  mkdirSync(work, { recursive: true })
  try {
    await progress(`downloading Bavaria's Basis-DLM of ${version}`)
    const response = await get(BAVARIA_STREETS_URL)
    if (!response.ok)
      throw new Error(`Bavaria's Basis-DLM: ${BAVARIA_STREETS_URL} answered ${response.status}`)
    const zip = join(work, 'basisdlm.zip')
    // Streamed to disk: the archive is 1.9 GB, the GeoPackage in it 5.5 GB.
    await Bun.write(zip, response)
    const size = Number(response.headers.get('content-length') ?? 0)
    if (size > 0 && statSync(zip).size !== size)
      throw new Error(`Bavaria's Basis-DLM: received ${statSync(zip).size} of ${size} bytes`)
    const entry = findZipEntry(zip, /\.gpkg$/i)
    if (!entry)
      throw new SourceMappingError('Bavaria\'s Basis-DLM archive has no GeoPackage; review the de-by-streets mapping')
    const gpkg = join(work, 'basisdlm.gpkg')
    await Bun.write(gpkg, new Response(zipEntryStream(zip, entry)))
    rmSync(zip, { force: true })

    await progress('reading Bavaria\'s streets')
    const tmp = join(work, BAVARIA_STREETS_FILE)
    await duckdbExec(bavariaStreetsSql(gpkg, tmp, version))
    const [counted] = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM read_parquet(${quoteSql(tmp)})`))
    if (!Number(counted?.n))
      throw new SourceMappingError('Bavaria\'s Basis-DLM gave no named street; its layers have changed, review the de-by-streets mapping')
    renameSync(tmp, out)
  }
  finally {
    rmSync(work, { recursive: true, force: true })
  }
  await kept?.keep(out)
  return out
}
