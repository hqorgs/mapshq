import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { UsCitySource } from '../../app/Data/sources/us-cities'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { prepareUsCities, US_CITIES_FILE, US_CITY_SOURCES } from '../../app/Data/sources/us-cities'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'
import matrixJson from '../../database/data/coverage-matrix.json'
import { zipBytes } from '../fixtures/ip'

// Each case runs DuckDB with the spatial extension.
setDefaultTimeout(60_000)

const VERSION = '2026-12-25'
const MAI_HEADER = '"TAXKEY","HSE_NBR","SFX","DIR","STREET","STTYPE","UNIT_NBR","ZIP_CODE","LAND_USE","RCD_NBR","UPD_DATE","WARD","MAIL_ERROR_COUNT","MAIL_STATUS","RES_COM_FLAG"'
const MAI = [
  MAI_HEADER,
  '"3920696100","722","","N","WATER","ST","","532024201","5947","437145","190815","0","0","","C"',
  '"3600474000","1328","","N","ASTOR","ST","2","532022824","8830","414108","040108","0","0","","R"',
  '"3600474000","1330","A","N","ASTOR","ST","","453200000","8830","414110","040108","0","0","","R"',
  '"3600474000","1332","ADJ","N","ASTOR","ST","","532022824","8830","414111","040108","0","0","N","C"',
  '"3600474000","2100","","W","KINNICKINNIC RIVER","PK","","532150000","8830","414112","040108","0","0","","R"',
  '"9999999999","1","","N","ASTOR","ST","","532022824","8830","414113","040108","0","0","","R"',
].join('\r\n')

let root: string
let parcels: Uint8Array

/** Milwaukee's parcel map as the city publishes it: state plane feet of 1927, owners and all. */
async function parcelZip(dir: string): Promise<Uint8Array> {
  const shp = join(dir, 'ParcelPolygonTax.shp')
  const square = (lon: number, lat: number): string => `ST_Transform(ST_MakeEnvelope(${lon - 0.0002}, ${lat - 0.0002}, ${lon + 0.0002}, ${lat + 0.0002}), 'EPSG:4326', 'EPSG:32054', true)`
  await duckdbExec(`INSTALL spatial; LOAD spatial; COPY (
    SELECT '3920696100' AS Taxkey, 'PRIVATE OWNER' AS Owner1, ${square(-87.90884, 43.0393)} AS geom
    UNION ALL SELECT '3600474000', 'PRIVATE OWNER', ${square(-87.89944, 43.04761)}
  ) TO ${quoteSql(shp)} (FORMAT GDAL, DRIVER 'ESRI Shapefile', SRS 'EPSG:32054')`)
  return zipBytes(readdirSync(dir).map(name => ({ name, bytes: new Uint8Array(readFileSync(join(dir, name))) })))
}

const milwaukee = (minRows: number): UsCitySource => ({ ...US_CITY_SOURCES.find(s => s.slug === 'us-wi-milwaukee')!, minRows })
const serve = (mai = MAI): typeof fetch => (async (url: string) => new Response(url.endsWith('.csv') ? mai : parcels as unknown as BodyInit)) as unknown as typeof fetch
const never = (() => { throw new Error('should not fetch') }) as unknown as typeof fetch

describe('address files US cities publish (#305)', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-us-cities-'))
    const dir = join(root, 'shape')
    mkdirSync(dir)
    parcels = await parcelZip(dir)
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('lists only cities whose own licence row is approved, without share-alike', () => {
    const matrix = matrixJson as CoverageMatrix
    expect(new Set(US_CITY_SOURCES.map(s => s.sourceKey)).size).toBe(US_CITY_SOURCES.length)
    for (const s of US_CITY_SOURCES) {
      const row = matrix.sources.find(m => m.slug === s.slug)!
      expect([s.slug, row.licenceRow, row.country, row.tier]).toEqual([s.slug, s.licenceRow, 'US', 'address'])
      expect(['approved', 'conditional']).toContain(row.status)
      expect(row.shareAlike).toBe(false)
      expect(mappingForSource({ slug: s.slug, provider: row.provider })?.name).toBe('us-cities')
      for (const { url } of Object.values(s.files))
        expect(new URL(url).protocol).toBe('https:')
    }
  })

  it('stages Milwaukee: each address on its parcel, types written out, land beside a house left out', async () => {
    const input = await prepareUsCities({ version: VERSION, dir: join(root, 'mke'), sources: [milwaukee(1)], fetch: serve(), kept: null })
    const buildDir = join(root, 'build')
    const { report } = await stageCountry({ buildDir, country: 'US', mapping: SOURCE_MAPPINGS['us-cities']!, input, version: VERSION, knownSlugs: new Set(['us-wi-milwaukee']), blockedSlugs: [] })
    expect(report.sources).toEqual({ 'us-wi-milwaukee': 4 })
    expect(report.schemaVersion).toBe(VERSION)

    const staged = quoteSql(stagedFile(buildDir, 'US', 'us-cities'))
    const rows = await Array.fromAsync(duckdbRows<Record<string, string | number | null>>(`SELECT number, street, unit, locality, region, postcode, placement, round(lat, 3) AS lat, round(lon, 3) AS lon FROM read_parquet(${staged}) ORDER BY street, number`))
    expect(rows).toEqual([
      { number: '1328', street: 'North ASTOR Street', unit: '2', locality: 'Milwaukee', region: 'WI', postcode: '53202', placement: 'parcel', lat: 43.048, lon: -87.899 },
      // An owner's postcode in another state says nothing about the house.
      { number: '1330A', street: 'North ASTOR Street', unit: null, locality: 'Milwaukee', region: 'WI', postcode: null, placement: 'parcel', lat: 43.048, lon: -87.899 },
      { number: '722', street: 'North WATER Street', unit: null, locality: 'Milwaukee', region: 'WI', postcode: '53202', placement: 'parcel', lat: 43.039, lon: -87.909 },
      { number: '2100', street: 'West KINNICKINNIC RIVER Parkway', unit: null, locality: 'Milwaukee', region: 'WI', postcode: '53215', placement: 'parcel', lat: 43.048, lon: -87.899 },
    ])
    // Owners' names stay in the city's file.
    expect(readFileSync(input).includes('PRIVATE OWNER')).toBe(false)
  })

  it('reads a kept snapshot, and refuses one of another list of cities', async () => {
    const store = join(root, 'kept.parquet')
    const kept = {
      fetch: async (local: string) => { if (!existsSync(store)) return false; copyFileSync(store, local); return true },
      keep: async (local: string) => { copyFileSync(local, store) },
    }
    const sources = [milwaukee(1)]
    await prepareUsCities({ version: VERSION, dir: join(root, 'first'), sources, fetch: serve(), kept })
    expect(existsSync(store)).toBe(true)
    const again = await prepareUsCities({ version: VERSION, dir: join(root, 'second'), sources, fetch: never, kept })
    expect(readFileSync(again)).toEqual(readFileSync(store))
    expect(readdirSync(join(root, 'second'))).toEqual([US_CITIES_FILE])

    const more = [...sources, { ...milwaukee(1), sourceKey: 'us/wi/other' }]
    await expect(prepareUsCities({ version: VERSION, dir: join(root, 'third'), sources: more, fetch: never, kept })).rejects.toThrow('hold us/wi/milwaukee, not us/wi/milwaukee,us/wi/other')
    expect(readdirSync(join(root, 'third'))).toEqual([])
  })

  it('refuses a cut-off file and a failed download, and leaves nothing behind', async () => {
    const dir = join(root, 'refused')
    await expect(prepareUsCities({ version: VERSION, dir, sources: [milwaukee(100)], fetch: serve(), kept: null })).rejects.toThrow('gave 4 addresses, fewer than the 100 expected')
    const gone = (async () => new Response('gone', { status: 404 })) as unknown as typeof fetch
    await expect(prepareUsCities({ version: VERSION, dir, sources: [milwaukee(1)], fetch: gone, kept: null })).rejects.toThrow('answered 404')
    expect(readdirSync(dir)).toEqual([])
  })
})
