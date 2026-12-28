import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, requireMappingForSource, SOURCE_MAPPINGS, SourceMappingError } from '../../app/Data/sources'
import { OS_DOWNLOADS_API, OS_OPEN_NAMES_COLUMNS, OS_OPEN_NAMES_FILE, OS_OPEN_NAMES_POSTCODES_FILE, OS_OPEN_NAMES_VERSION_KEY, prepareOsOpenNames } from '../../app/Data/sources/os-open-names'
import { quoteSql, stageCountry, stagedFile, stagedPostcodesFile } from '../../app/Data/Staging'
import { zipBytes } from '../fixtures/ip'

// Each case runs DuckDB with the spatial extension.
setDefaultTimeout(60_000)

const VERSION = '2026-10'
const ZIP_URL = 'https://api.os.uk/downloads/v1/products/OpenNames/downloads?area=GB&format=CSV&redirect'

/** One OS Open Names CSV row: the columns `fields` names, empty elsewhere. */
function osRow(fields: Partial<Record<typeof OS_OPEN_NAMES_COLUMNS[number], string>>): string {
  return OS_OPEN_NAMES_COLUMNS.map((c) => {
    const v = fields[c] ?? ''
    return /[",]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
  }).join(',')
}

const road = (id: string, name1: string, x: number, y: number, more: Partial<Record<typeof OS_OPEN_NAMES_COLUMNS[number], string>> = {}): string =>
  osRow({ ID: id, NAMES_URI: `http://data.ordnancesurvey.co.uk/id/${id}`, NAME1: name1, NAME1_LANG: '', TYPE: 'transportNetwork', LOCAL_TYPE: 'Named Road', GEOMETRY_X: String(x), GEOMETRY_Y: String(y), ...more })

const WESTMINSTER = { POSTCODE_DISTRICT: 'SW1A', POPULATED_PLACE: 'City of Westminster', DISTRICT_BOROUGH: 'City of Westminster', COUNTY_UNITARY: '', REGION: 'London', COUNTRY: 'England' }

/** Two grid squares: named roads and unit postcodes, plus a place and a numbered road that are left behind. */
const SQUARE_TQ27 = [
  road('osgb4000000030000001', 'Downing Street', 530047, 179951, { ...WESTMINSTER, MBR_XMIN: '529950', MBR_YMIN: '179900', MBR_XMAX: '530150', MBR_YMAX: '180000' }),
  road('osgb4000000030000002', 'Horse Guards Road', 529850, 179900, WESTMINSTER),
  osRow({ ID: 'osgb4000000030000003', NAME1: 'City of Westminster', TYPE: 'populatedPlace', LOCAL_TYPE: 'Suburban Area', GEOMETRY_X: '529500', GEOMETRY_Y: '179500' }),
  osRow({ ID: 'SW1A2AA', NAME1: 'SW1A 2AA', TYPE: 'other', LOCAL_TYPE: 'Postcode', GEOMETRY_X: '530047', GEOMETRY_Y: '179951', POPULATED_PLACE: 'City of Westminster', DISTRICT_BOROUGH: 'City of Westminster', REGION: 'London', COUNTRY: 'England' }),
  osRow({ ID: 'osgb4000000030000004', NAME1: 'A3212', TYPE: 'transportNetwork', LOCAL_TYPE: 'Numbered Road', GEOMETRY_X: '530200', GEOMETRY_Y: '179000' }),
].join('\r\n')
const SQUARE_ST17 = [
  // A Welsh road: NAME2 is the other language, and a name with a comma is quoted.
  road('osgb4000000040000001', 'Queen Street', 318700, 176400, { NAME1_LANG: 'eng', NAME2: 'Heol y Frenhines', NAME2_LANG: 'cym', POSTCODE_DISTRICT: 'CF10', POPULATED_PLACE: 'Cardiff', COUNTY_UNITARY: 'Cardiff', REGION: 'Wales', COUNTRY: 'Wales' }),
  road('osgb4000000040000002', 'Bute Terrace, East', 318900, 176000, { POSTCODE_DISTRICT: 'CF10', COUNTY_UNITARY: 'Cardiff', REGION: 'Wales', COUNTRY: 'Wales' }),
  // A district OS names in both languages with one name: staged once.
  road('osgb4000000040000003', 'Broad Street', 318950, 176050, { POSTCODE_DISTRICT: 'CF10', DISTRICT_BOROUGH: 'Powys - Powys', COUNTY_UNITARY: 'Powys - Powys', REGION: 'Wales', COUNTRY: 'Wales' }),
  // A unit postcode with no populated place: the locality falls back to the unitary authority.
  osRow({ ID: 'CF101AA', NAME1: 'CF10 1AA', TYPE: 'other', LOCAL_TYPE: 'Postcode', GEOMETRY_X: '318284', GEOMETRY_Y: '176230', COUNTY_UNITARY: 'Caerdydd - Cardiff', REGION: 'Wales', COUNTRY: 'Wales' }),
].join('\r\n')

function archive(header = OS_OPEN_NAMES_COLUMNS.join(',')): Uint8Array {
  return zipBytes([
    { name: 'Doc/OS_Open_Names_Header.csv', text: `﻿${header}\r\n` },
    { name: 'Doc/licence.txt', text: 'Open Government Licence' },
    { name: 'Data/TQ27.csv', text: `${SQUARE_TQ27}\r\n` },
    { name: 'Data/ST17.csv', text: `${SQUARE_ST17}\r\n` },
  ])
}

const md5 = (bytes: Uint8Array): string => new Bun.CryptoHasher('md5').update(bytes).digest('hex')

/** A stand-in for the OS downloads API serving `zip` as release `version`; records the URLs asked for. */
function osApi(zip: Uint8Array, options: { version?: string, md5?: string, size?: number } = {}): { fetch: typeof fetch, asked: string[] } {
  const asked: string[] = []
  const impl = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input)
    asked.push(url)
    if (url === `${OS_DOWNLOADS_API}/OpenNames`)
      return Response.json({ id: 'OpenNames', version: options.version ?? VERSION })
    if (url === `${OS_DOWNLOADS_API}/OpenNames/downloads`) {
      return Response.json([
        { url: 'https://api.os.uk/downloads/v1/products/OpenNames/downloads?area=GB&format=GeoPackage&redirect', format: 'GeoPackage', area: 'GB', fileName: 'opname_gpkg_gb.zip', size: 1, md5: '0' },
        { url: ZIP_URL, format: 'CSV', area: 'GB', fileName: 'opname_csv_gb.zip', size: options.size ?? zip.byteLength, md5: options.md5 ?? md5(zip) },
      ])
    }
    if (url === ZIP_URL)
      return new Response(zip)
    return new Response('not found', { status: 404 })
  }
  return { fetch: impl as typeof fetch, asked }
}

let root: string

describe('OS Open Names (#26)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-os-open-names-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('prepares the named roads and unit postcodes of a release as Parquet in WGS 84, and does nothing on a rerun', async () => {
    const dir = join(root, 'prepare', VERSION)
    const api = osApi(archive())
    const messages: string[] = []
    const out = await prepareOsOpenNames({ version: VERSION, dir, fetch: api.fetch, onProgress: m => void messages.push(m) })

    expect(out).toBe(join(dir, OS_OPEN_NAMES_FILE))
    // The archive and the intermediate CSVs are gone; only the Parquet files stay.
    expect(readdirSync(dir).sort()).toEqual([OS_OPEN_NAMES_FILE, OS_OPEN_NAMES_POSTCODES_FILE])
    expect(messages.some(m => m.startsWith('downloading opname_csv_gb.zip'))).toBe(true)

    const rows = await Array.fromAsync(duckdbRows<{ id: string, name1: string, name2: string | null, postcode_district: string | null, populated_place: string | null, region: string, lat: number, lon: number }>(
      `SELECT id, name1, nullif(name2, '') AS name2, nullif(postcode_district, '') AS postcode_district, nullif(populated_place, '') AS populated_place, region, lat, lon FROM read_parquet(${quoteSql(out)}) ORDER BY id`,
    ))
    expect(rows.map(r => r.name1)).toEqual(['Downing Street', 'Horse Guards Road', 'Queen Street', 'Bute Terrace, East', 'Broad Street'])
    const downing = rows[0]!
    expect(downing.postcode_district).toBe('SW1A')
    expect(downing.populated_place).toBe('City of Westminster')
    // 10 Downing Street is at 51.5034 N, 0.1276 W; the transformation is good to a few metres.
    expect(downing.lat).toBeCloseTo(51.5034, 3)
    expect(downing.lon).toBeCloseTo(-0.1276, 3)
    const queen = rows[2]!
    expect(queen.name2).toBe('Heol y Frenhines')
    expect(queen.lat).toBeGreaterThan(51.47)
    expect(queen.lat).toBeLessThan(51.49)
    expect(queen.lon).toBeGreaterThan(-3.19)
    expect(queen.lon).toBeLessThan(-3.16)

    // How far a road reaches (#409): 200 by 100 metres around Downing Street, and nothing where OS gives none.
    const [box, none] = await Array.fromAsync(duckdbRows<Record<'south' | 'west' | 'north' | 'east', number | null>>(`SELECT south, west, north, east FROM read_parquet(${quoteSql(out)}) ORDER BY id LIMIT 2`))
    expect((box!.north! - box!.south!) * 111_320).toBeGreaterThan(99)
    expect((box!.north! - box!.south!) * 111_320).toBeLessThan(110)
    expect((box!.east! - box!.west!) * 111_320 * Math.cos(51.5 * Math.PI / 180)).toBeCloseTo(200, -1)
    expect(box!.south! < downing.lat && downing.lat < box!.north! && box!.west! < downing.lon && downing.lon < box!.east!).toBe(true)
    expect(none).toEqual({ south: null, west: null, north: null, east: null })

    const postcodes = await Array.fromAsync(duckdbRows<{ name1: string, populated_place: string | null, county_unitary: string | null, lat: number, lon: number }>(
      `SELECT name1, nullif(populated_place, '') AS populated_place, nullif(county_unitary, '') AS county_unitary, lat, lon FROM read_parquet(${quoteSql(join(dir, OS_OPEN_NAMES_POSTCODES_FILE))}) ORDER BY id`,
    ))
    expect(postcodes.map(r => r.name1)).toEqual(['CF10 1AA', 'SW1A 2AA'])
    expect(postcodes[1]!.populated_place).toBe('City of Westminster')
    expect(postcodes[1]!.lat).toBeCloseTo(51.5034, 3)

    const [meta] = await Array.fromAsync(duckdbRows<{ v: string }>(
      `SELECT decode(value) AS v FROM parquet_kv_metadata(${quoteSql(out)}) WHERE decode(key) = '${OS_OPEN_NAMES_VERSION_KEY}'`,
    ))
    expect(meta?.v).toBe(VERSION)

    // A rerun with the Parquet in place asks nothing of OS.
    const again = osApi(archive())
    expect(await prepareOsOpenNames({ version: VERSION, dir, fetch: again.fetch })).toBe(out)
    expect(again.asked).toEqual([])
  })

  it('refuses a pinned release OS no longer serves, naming the current one', async () => {
    const dir = join(root, 'stale', '2026-07')
    const api = osApi(archive())
    const run = prepareOsOpenNames({ version: '2026-07', dir, fetch: api.fetch })
    await expect(run).rejects.toThrow(SourceMappingError)
    await expect(prepareOsOpenNames({ version: '2026-07', dir, fetch: api.fetch })).rejects.toThrow('MAPS_OS_OPEN_NAMES_VERSION=2026-10')
    // Nothing was downloaded.
    expect(api.asked.includes(ZIP_URL)).toBe(false)
  })

  it('removes a download whose MD5 or size differs from the listing', async () => {
    const dir = join(root, 'damaged', VERSION)
    const zip = archive()
    await expect(prepareOsOpenNames({ version: VERSION, dir, fetch: osApi(zip, { md5: '0'.repeat(32) }).fetch })).rejects.toThrow(/MD5 [0-9a-f]{32}; OS lists \d+ bytes and 0{32}/)
    expect(existsSync(join(dir, 'opname_csv_gb.zip'))).toBe(false)
    expect(existsSync(join(dir, OS_OPEN_NAMES_FILE))).toBe(false)
  })

  it('reuses an archive already downloaded at the listed size', async () => {
    const dir = join(root, 'reuse', VERSION)
    const zip = archive()
    mkdirSync(dir, { recursive: true })
    await Bun.write(join(dir, 'opname_csv_gb.zip'), zip)
    const api = osApi(zip)
    await prepareOsOpenNames({ version: VERSION, dir, fetch: api.fetch })
    expect(api.asked.includes(ZIP_URL)).toBe(false)
    expect(existsSync(join(dir, OS_OPEN_NAMES_FILE))).toBe(true)
  })

  it('refuses an archive whose columns changed', async () => {
    const dir = join(root, 'columns', VERSION)
    const changed = [...OS_OPEN_NAMES_COLUMNS.slice(0, 6), 'NEW_COLUMN', ...OS_OPEN_NAMES_COLUMNS.slice(6)].join(',')
    await expect(prepareOsOpenNames({ version: VERSION, dir, fetch: osApi(archive(changed)).fetch })).rejects.toThrow('OS Open Names columns changed')
    expect(existsSync(join(dir, OS_OPEN_NAMES_FILE))).toBe(false)
  })

  it('is staged by its own mapping, chosen by slug and not by the shared national provider', () => {
    expect(mappingForSource({ slug: 'os-open-names-gb', provider: 'national' })?.name).toBe('os-open-names')
    expect(mappingForSource({ slug: 'overture-gb', provider: 'overture' })?.name).toBe('overture-addresses')
    // Another national register is not read by the OS mapping just because it shares the provider.
    expect(mappingForSource({ slug: 'ie-eircode', provider: 'national' })).toBeUndefined()
    expect(() => requireMappingForSource({ slug: 'ie-eircode', provider: 'national' })).toThrow('No staging mapping for ie-eircode (provider national)')
  })

  it('stages Great Britain\'s named roads as streets without numbers, with the other-language name as street_alt', async () => {
    const sourceDir = join(root, 'prepare', VERSION)
    const buildDir = join(root, 'build')
    const mapping = SOURCE_MAPPINGS['os-open-names']!
    // The prepared file from the first case is in place, so `prepare` returns it without fetching.
    const { report } = await stageCountry({ buildDir, mapping, country: 'GB', version: VERSION, sourceDir, blockedSlugs: [], knownSlugs: new Set(['os-open-names-gb']) })
    expect(report.rowsStaged).toBe(5)
    expect(report.sources).toEqual({ 'os-open-names-gb': 5 })
    expect(report.schemaVersion).toBe(VERSION)

    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(
      `SELECT source_slug, source_id, country, region, district, locality, postal_city, postcode, street, street_alt, number, unit, placement FROM read_parquet(${quoteSql(stagedFile(buildDir, 'GB', 'os-open-names'))}) ORDER BY source_id`,
    ))
    expect(rows[0]).toEqual({ source_slug: 'os-open-names-gb', source_id: 'osgb4000000030000001', country: 'GB', region: 'London', district: 'City of Westminster', locality: 'City of Westminster', postal_city: 'London', postcode: 'SW1A', street: 'Downing Street', street_alt: null, number: null, unit: null, placement: 'unknown' })
    // No populated place: the locality falls back to the county or unitary authority.
    expect(rows[3]).toMatchObject({ street: 'Bute Terrace, East', locality: 'Cardiff', district: 'Cardiff', postal_city: null })
    expect(rows[2]).toMatchObject({ street: 'Queen Street', street_alt: 'Heol y Frenhines', locality: 'Cardiff', region: 'Wales' })
    // `Powys - Powys` is one name; `Caerdydd - Cardiff` (two names) stays as OS writes it.
    expect(rows[4]).toMatchObject({ street: 'Broad Street', locality: 'Powys', district: 'Powys' })

    // The unit postcodes are staged beside the rows, outside the files conflation reads.
    expect(report.postcodes).toMatchObject({ rowsBefore: 2, rowsStaged: 2, dropped: { blocked: 0, outside_country: 0, no_code: 0 } })
    expect(report.postcodes!.file).toBe(stagedPostcodesFile(buildDir, 'GB', 'os-open-names'))
    const units = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT source_slug, code, locality, region FROM read_parquet(${quoteSql(report.postcodes!.file)})`))
    expect(units).toEqual([
      { source_slug: 'os-open-names-gb', code: 'CF10 1AA', locality: 'Caerdydd - Cardiff', region: 'Wales' },
      { source_slug: 'os-open-names-gb', code: 'SW1A 2AA', locality: 'London', region: 'London' },
    ])
  })

  it('drops the unit postcodes of a blocked source with its rows', async () => {
    const buildDir = join(root, 'build-blocked')
    const { report } = await stageCountry({ buildDir, mapping: SOURCE_MAPPINGS['os-open-names']!, country: 'GB', version: VERSION, sourceDir: join(root, 'prepare', VERSION), blockedSlugs: ['os-open-names-gb'] })
    expect(report.rowsStaged).toBe(0)
    expect(report.postcodes).toMatchObject({ rowsBefore: 2, rowsStaged: 0, dropped: { blocked: 2 } })
  })

  it('stages nothing outside Great Britain, and needs a source directory to fetch into', async () => {
    const mapping = SOURCE_MAPPINGS['os-open-names']!
    expect(mapping.sourceSlugs('IE')).toEqual([])
    await expect(stageCountry({ buildDir: join(root, 'build-nodir'), mapping, country: 'GB', version: VERSION, blockedSlugs: [] })).rejects.toThrow('os-open-names fetches its release before staging; pass sourceDir')
  })
})
