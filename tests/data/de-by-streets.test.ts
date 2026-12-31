import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { Storage } from '@stacksjs/storage'
import { ARTIFACT_DISK } from '../../app/Data/Artifacts'
import { duckdbRows } from '../../app/Data/duckdb'
import { keptSource, keptSourceKey } from '../../app/Data/KeptSources'
import { SOURCE_MAPPINGS, SourceMappingError } from '../../app/Data/sources'
import { BAVARIA_STREETS_FILE, BAVARIA_STREETS_URL, currentBavariaRelease, prepareBavariaStreets } from '../../app/Data/sources/de-by-streets'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'
import { zipBytes } from '../fixtures/ip'

// Each case runs DuckDB with the spatial extension.
setDefaultTimeout(60_000)

const WEEK = '2026-12-20'
type Point = readonly [east: number, north: number]

function wkb(type: 'line' | 'area', points: readonly Point[]): Uint8Array {
  const area = type === 'area'
  const out = new DataView(new ArrayBuffer((area ? 9 + 9 + 4 : 9) + points.length * 16))
  let at = 0
  const byte = (): void => { out.setUint8(at, 1); at += 1 }
  const int = (n: number): void => { out.setUint32(at, n, true); at += 4 }
  byte()
  if (area) {
    int(6)
    int(1)
    byte()
    int(3)
    int(1)
  }
  else {
    int(2)
  }
  int(points.length)
  for (const [x, y] of points) {
    out.setFloat64(at, x, true)
    out.setFloat64(at + 8, y, true)
    at += 16
  }
  return new Uint8Array(out.buffer)
}

const square = ([x, y]: Point, half: number): Point[] => [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half], [x - half, y - half]]

/** A GeoPackage with the layers and columns of the state's file, in UTM 32N. */
function geopackage(file: string, layers: Record<string, { type: 'line' | 'area', rows: Array<{ at: readonly Point[] } & Record<string, unknown>> }>): void {
  const db = new Database(file, { create: true })
  db.run('PRAGMA application_id = 1196444487')
  db.run('PRAGMA user_version = 10300')
  db.run('CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT)')
  db.run('CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT, description TEXT, last_change TEXT, min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER)')
  db.run('CREATE TABLE gpkg_geometry_columns (table_name TEXT PRIMARY KEY, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL)')
  db.run('INSERT INTO gpkg_spatial_ref_sys VALUES (\'ETRS89 / UTM zone 32N\', 25832, \'EPSG\', 25832, \'undefined\', NULL)')
  for (const [name, { type, rows }] of Object.entries(layers)) {
    const columns = Object.keys(rows[0]!).filter(c => c !== 'at')
    db.run(`CREATE TABLE "${name}" (fid INTEGER PRIMARY KEY, geom BLOB, ${columns.map(c => `"${c}" TEXT`).join(', ')})`)
    db.run('INSERT INTO gpkg_contents (table_name, data_type, identifier, last_change, srs_id) VALUES (?, \'features\', ?, \'2026-12-20T00:00:00.000Z\', 25832)', [name, name])
    db.run('INSERT INTO gpkg_geometry_columns VALUES (?, \'geom\', ?, 25832, 0, 0)', [name, type === 'line' ? 'LINESTRING' : 'MULTIPOLYGON'])
    for (const row of rows) {
      const header = new Uint8Array([0x47, 0x50, 0, 1, 0, 0, 0, 0])
      new DataView(header.buffer).setInt32(4, 25832, true)
      db.run(`INSERT INTO "${name}" (geom, ${columns.map(c => `"${c}"`).join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`, [Buffer.concat([header, wkb(type, row.at)]), ...columns.map(c => (row[c] ?? null) as string | null)])
    }
  }
  db.close()
}

// Marienplatz in Munich, and two villages of Dillingen an der Donau, in UTM 32N.
const MUNICH: Point = [691_600, 5_334_760]
const FRISTINGEN: Point = [611_000, 5_377_000]
const HAUSEN: Point = [614_000, 5_384_000]
const KNIPFELHOF: Point = [612_500, 5_379_000]
const road = (id: string, name: string | null, key: string | null, [x, y]: Point, more: Record<string, unknown> = {}): { at: Point[] } & Record<string, unknown> =>
  ({ at: [[x - 40, y], [x, y], [x + 40, y]], ONR_objektnummer: id, NAM_name: name, STS_strassenschluessel: key, ...more })
const town = (code: string, name: string, at: Point, kind = 'Gemeinde'): { at: Point[] } & Record<string, unknown> => ({ at: square(at, 9000), GKZ_gemeindekennzeichen: code, BEZ_bezeichnung: name, ADM_administrativeFunktion: kind })

let root: string
let archive: Uint8Array

/** The state's server: one file, changed on `day`. */
function server(day = WEEK): { fetch: typeof fetch, asked: string[] } {
  const asked: string[] = []
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    asked.push(`${init?.method ?? 'GET'} ${String(input)}`)
    const headers = { 'last-modified': new Date(`${day}T02:30:23Z`).toUTCString(), 'content-length': String(archive.byteLength) }
    return init?.method === 'HEAD' ? new Response(null, { headers }) : new Response(archive, { headers })
  }
  return { fetch: impl as typeof fetch, asked }
}

interface StreetRow { id: string, street: string, municipality: string, settlement: string | null, lat: number, lon: number }
const read = async (file: string): Promise<StreetRow[]> => Array.fromAsync(duckdbRows<StreetRow>(`SELECT id, street, municipality, settlement, lat, lon FROM read_parquet(${quoteSql(file)}) ORDER BY id`))

describe('Bavaria\'s streets (#25)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-de-by-streets-'))
    const gpkg = join(root, 'by_basisdlm_plus.gpkg')
    geopackage(gpkg, {
      L_42003_Strassenachse: { type: 'line', rows: [
        road('A1', 'Marienplatz', '09162000000100000', MUNICH),
        road('A2', 'Hauptstraße', '09773125000100000', FRISTINGEN),
        road('A3', 'Hauptstraße', '09773125000200000', HAUSEN),
        road('A4', null, null, MUNICH),
        road('A5', 'Forststraße', '09175451000100000', [710_000, 5_330_000]),
      ] },
      L_42005_Fahrbahnachse: { type: 'line', rows: [road('B1', 'Leopoldstraße', '09162000000100000', [691_900, 5_337_000])] },
      L_42008_Fahrwegachse: { type: 'line', rows: [road('C1', 'Mühlweg', '09773125000100000', FRISTINGEN), road('C2', '8', '09773125000100000', FRISTINGEN)] },
      L_53003_WegPfadSteig: { type: 'line', rows: [
        road('D1', 'Sterkgäßchen', '09162000000100000', MUNICH, { ART_art: 'Fußweg' }),
        road('D2', 'Hochalmsteig', '09162000000100000', MUNICH, { ART_art: 'Klettersteig im Gebirge' }),
      ] },
      F_42009_Platz: { type: 'area', rows: [
        { at: square(MUNICH, 50), ONR_objektnummer: 'E1', NAM_name: 'Max-Joseph-Platz', STS_strassenschluessel: '09162000000100000', FKT_funktion: 'Verkehrsfläche' },
        { at: square(MUNICH, 50), ONR_objektnummer: 'E2', NAM_name: 'P2 Sportzentrum', STS_strassenschluessel: '09162000000100000', FKT_funktion: 'Parkplatz' },
      ] },
      F_75003_KommunalesGebiet: { type: 'area', rows: [
        town('09162000', 'München', MUNICH, 'Kreisfreie Stadt'),
        town('09773125', 'Dillingen a.d.Donau', FRISTINGEN, 'Große Kreisstadt'),
        { ...town('09184148', 'Vaterstetten', MUNICH), at: square([701_700, 5_334_760], 1000) },
        town('09373112', 'Berg b.Neumarkt i.d.OPf.', [670_000, 5_466_000]),
        town('09175451', 'Ebersberger Forst', [710_000, 5_330_000], 'Gemeindefreies Gebiet'),
      ] },
      F_52001_Ortslage: { type: 'area', rows: [
        // Munich's built-up area is Munich: nothing to add.
        { at: square(MUNICH, 4000), ONR_objektnummer: 'F0', NAM_name: 'München' },
        { at: square(FRISTINGEN, 500), ONR_objektnummer: 'F6', NAM_name: 'Fristingen' },
        { at: square(HAUSEN, 500), ONR_objektnummer: 'F7', NAM_name: 'Hausen a.d.Donau' },
        // No named road: a hamlet whose houses are numbered under its own name.
        { at: square(KNIPFELHOF, 100), ONR_objektnummer: 'F1', NAM_name: 'Hof a.d.Donau' },
        // A second part of a village with streets, and one called like a street of the town.
        { at: square([611_000, 5_378_500], 100), ONR_objektnummer: 'F2', NAM_name: 'Fristingen' },
        { at: square([609_000, 5_379_000], 100), ONR_objektnummer: 'F3', NAM_name: 'Mühlweg' },
        // The edge of Munich inside its neighbour, and a hamlet of the name far from it.
        { at: square([701_000, 5_334_760], 100), ONR_objektnummer: 'F4', NAM_name: 'München' },
        { at: square([670_000, 5_466_000], 100), ONR_objektnummer: 'F5', NAM_name: 'München' },
      ] },
    })
    archive = zipBytes([{ name: 'by_basisdlm_plus.qgs', text: '<qgis/>' }, { name: 'by_basisdlm_plus.gpkg', bytes: new Uint8Array(readFileSync(gpkg)) }])
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('takes the named streets with their municipality and village, and leaves the rest', async () => {
    const dir = join(root, 'prepare', WEEK)
    const api = server()
    const out = await prepareBavariaStreets({ version: WEEK, dir, fetch: api.fetch, kept: null })
    expect(out).toBe(join(dir, BAVARIA_STREETS_FILE))
    expect(readdirSync(dir)).toEqual([BAVARIA_STREETS_FILE])
    expect(api.asked).toEqual([`HEAD ${BAVARIA_STREETS_URL}`, `GET ${BAVARIA_STREETS_URL}`])

    const rows = await read(out)
    // No unnamed road, no `8`, no climbing route, no car park, no forest outside any municipality.
    expect(rows.map(r => [r.id, r.street, r.municipality, r.settlement])).toEqual([
      ['A1', 'Marienplatz', 'München', null],
      ['A2', 'Hauptstraße', 'Dillingen an der Donau', 'Fristingen'],
      ['A3', 'Hauptstraße', 'Dillingen an der Donau', 'Hausen an der Donau'],
      ['B1', 'Leopoldstraße', 'München', null],
      ['C1', 'Mühlweg', 'Dillingen an der Donau', 'Fristingen'],
      ['D1', 'Sterkgäßchen', 'München', null],
      ['E1', 'Max-Joseph-Platz', 'München', null],
      ['F1', 'Hof an der Donau', 'Dillingen an der Donau', 'Hof an der Donau'],
      ['F5', 'München', 'Berg bei Neumarkt in der Oberpfalz', 'München'],
    ])
    // Marienplatz is at 48.1373 N, 11.5754 E.
    expect(rows[0]!.lat).toBeCloseTo(48.137, 2)
    expect(rows[0]!.lon).toBeCloseTo(11.575, 2)

    // A rerun with the file in place asks nothing of the state.
    const again = server()
    expect(await prepareBavariaStreets({ version: WEEK, dir, fetch: again.fetch, kept: null })).toBe(out)
    expect(again.asked).toEqual([])
  })

  it('refuses a week the state no longer serves, naming the current one', async () => {
    expect(await currentBavariaRelease(server('2026-12-27').fetch)).toBe('2026-12-27')
    const run = prepareBavariaStreets({ version: WEEK, dir: join(root, 'stale'), fetch: server('2026-12-27').fetch, kept: null })
    await expect(run).rejects.toThrow(SourceMappingError)
    await expect(run).rejects.toThrow('MAPS_DE_BY_STREETS_VERSION=2026-12-27')
  })

  it('keeps the prepared week, and builds from that copy once the state has moved on', async () => {
    // The bucket is a local disk here: the same Storage adapter contract as S3.
    const bucket = config.mapshq.artifacts.bucket
    ;(config.mapshq.artifacts as { bucket: string }).bucket = 'here'
    Storage.configure(ARTIFACT_DISK, { driver: 'local', root: join(root, 'bucket'), visibility: 'private' })
    mkdirSync(join(root, 'bucket'), { recursive: true })
    try {
      const first = await prepareBavariaStreets({ version: WEEK, dir: join(root, 'first'), fetch: server().fetch })
      const later = server('2027-01-03')
      const second = await prepareBavariaStreets({ version: WEEK, dir: join(root, 'second'), fetch: later.fetch })
      expect(later.asked).toEqual([])
      expect(await read(second)).toEqual(await read(first))
      expect(readdirSync(join(root, 'second'))).toEqual([BAVARIA_STREETS_FILE])
      // A copy once kept is never replaced.
      const key = join(root, 'bucket', keptSourceKey('de-by-streets', WEEK, BAVARIA_STREETS_FILE))
      const before = readFileSync(key)
      const other = join(root, 'other.parquet')
      writeFileSync(other, 'not the same')
      await keptSource('de-by-streets', WEEK, BAVARIA_STREETS_FILE)!.keep(other)
      expect(readFileSync(key).equals(before)).toBe(true)
    }
    finally {
      ;(config.mapshq.artifacts as { bucket: string }).bucket = bucket
    }
  })

  it('stages them as streets of the Land without numbers', async () => {
    const input = await prepareBavariaStreets({ version: WEEK, dir: join(root, 'prepare', WEEK), fetch: server().fetch, kept: null })
    const buildDir = join(root, 'build')
    mkdirSync(buildDir, { recursive: true })
    const { report } = await stageCountry({ buildDir, mapping: SOURCE_MAPPINGS['de-by-streets']!, country: 'DE', version: WEEK, input, knownSlugs: new Set(['basis-dlm-de-by']) })
    expect(report.rowsStaged).toBe(9)
    expect(report.schemaVersion).toBe(WEEK)
    const [street] = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT source_slug, region, district, locality, postcode, street, number, placement FROM read_parquet(${quoteSql(stagedFile(buildDir, 'DE', 'de-by-streets'))}) WHERE source_id = 'A2'`))
    expect(street).toEqual({ source_slug: 'basis-dlm-de-by', region: 'BY', district: 'Fristingen', locality: 'Dillingen an der Donau', postcode: null, street: 'Hauptstraße', number: null, placement: 'unknown' })
  })
})

describe('kept source releases (#25)', () => {
  it('keeps nothing where releases stay local, and takes no path for a name', () => {
    const bucket = config.mapshq.artifacts.bucket
    ;(config.mapshq.artifacts as { bucket: string }).bucket = ''
    try {
      expect(keptSource('de-by-streets', WEEK, BAVARIA_STREETS_FILE)).toBeNull()
    }
    finally {
      ;(config.mapshq.artifacts as { bucket: string }).bucket = bucket
    }
    expect(keptSourceKey('de-by-streets', WEEK, BAVARIA_STREETS_FILE)).toBe('sources/de-by-streets/2026-12-20/streets.parquet')
    expect(() => keptSourceKey('../releases', WEEK, 'x')).toThrow('Bad kept source name')
  })
})
