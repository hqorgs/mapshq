import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { CityLayer, UsCitySource } from '../../app/Data/sources/us-cities'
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

const city = (slug: string, minRows = 1): UsCitySource => ({ ...US_CITY_SOURCES.find(s => s.slug === slug)!, minRows })
const milwaukee = (minRows: number): UsCitySource => city('us-wi-milwaukee', minRows)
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
      for (const file of Object.values(s.files))
        expect(new URL('layer' in file ? file.layer : file.url).protocol).toBe('https:')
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
      { number: '1328', street: 'North Astor Street', unit: '2', locality: 'Milwaukee', region: 'WI', postcode: '53202', placement: 'parcel', lat: 43.048, lon: -87.899 },
      // An owner's postcode in another state says nothing about the house.
      { number: '1330A', street: 'North Astor Street', unit: null, locality: 'Milwaukee', region: 'WI', postcode: null, placement: 'parcel', lat: 43.048, lon: -87.899 },
      { number: '722', street: 'North Water Street', unit: null, locality: 'Milwaukee', region: 'WI', postcode: '53202', placement: 'parcel', lat: 43.039, lon: -87.909 },
      { number: '2100', street: 'West Kinnickinnic River Parkway', unit: null, locality: 'Milwaukee', region: 'WI', postcode: '53215', placement: 'parcel', lat: 43.048, lon: -87.899 },
    ])
    // Owners' names stay in the city's file.
    expect(readFileSync(input).includes('PRIVATE OWNER')).toBe(false)
  })

  it('stages Allegheny County: the parcel\'s centre, names written out, towns apart from the mail\'s city', async () => {
    const assessments = ['PARID,PROPERTYHOUSENUM,PROPERTYFRACTION,PROPERTYADDRESS,PROPERTYCITY,PROPERTYUNIT,PROPERTYZIP,MUNIDESC,USEDESC,SALEPRICE',
      '1,414, ,GRANT ST,PITTSBURGH, ,15219,1st Ward  - PITTSBURGH,MUNICIPAL GOVERNMENT,123456',
      '2,1114, ,E  CARSON ST,PITTSBURGH,UNIT 5,15203,17th Ward - PITTSBURGH,CONDOMINIUM,123456',
      '3,185,1/2,SMITH ST W,MC KEESPORT,,15132,7th Ward  - McKEESPORT,SINGLE FAMILY,123456',
      '4,31,A,E ST,PITTSBURGH,,15228,Mt.Lebanon  ,SINGLE FAMILY,123456',
      '5,33,-307,MAPLE STREET EXT,ELIZABETH,,90210,Elizabeth Twp  ,SINGLE FAMILY,123456',
      '6,35, ,BLVD OF THE ALLIES,PITTSBURGH,,15220,Greentree  ,RETAIL,123456',
      // No house: vacant land, no number, a right of way, a parcel the map has not.
      '7,37, ,GRANT ST,PITTSBURGH,,15219,1st Ward  - PITTSBURGH,VACANT COMMERCIAL LAND,123456',
      '8,0, ,GRANT ST,PITTSBURGH,,15219,1st Ward  - PITTSBURGH,SINGLE FAMILY,123456',
      '9,39, ,R OF W,PITTSBURGH,,15219,Baldwin Boro  ,SINGLE FAMILY,123456',
      '99,41, ,GRANT ST,PITTSBURGH,,15219,Baldwin Boro  ,SINGLE FAMILY,123456'].join('\n')
    const centroids = ['LAT,LONG,PIN,COUNTY', ...Array.from({ length: 9 }, (_, i) => `40.43${i},-79.99,${i + 1},ALLEGHENY`), '40.5,-79.9,1,ALLEGHENY'].join('\n')
    const get = (async (url: string) => new Response(url.endsWith('assessments.csv') ? assessments : centroids)) as unknown as typeof fetch
    const file = await prepareUsCities({ version: VERSION, dir: join(root, 'pgh'), sources: [city('us-pa-allegheny')], fetch: get, kept: null })
    const rows = await Array.fromAsync(duckdbRows<Record<string, string | number | null>>(`SELECT number, street, unit, locality, postal_city, postcode, lat, lon, placement FROM read_parquet(${quoteSql(file)}) ORDER BY source_id`))
    const at = { lon: -79.99, placement: 'parcel' }
    expect(rows).toEqual([
      { number: '414', street: 'Grant Street', unit: null, locality: 'Pittsburgh', postal_city: 'PITTSBURGH', postcode: '15219', lat: 40.43, ...at },
      { number: '1114', street: 'East Carson Street', unit: '5', locality: 'Pittsburgh', postal_city: 'PITTSBURGH', postcode: '15203', lat: 40.431, ...at },
      { number: '185 1/2', street: 'Smith Street West', unit: null, locality: 'McKeesport', postal_city: 'MCKEESPORT', postcode: '15132', lat: 40.432, ...at },
      { number: '31A', street: 'E Street', unit: null, locality: 'Mount Lebanon', postal_city: 'PITTSBURGH', postcode: '15228', lat: 40.433, ...at },
      { number: '33', street: 'Maple Street Extension', unit: null, locality: 'Elizabeth Township', postal_city: 'ELIZABETH', postcode: null, lat: 40.434, ...at },
      { number: '35', street: 'Boulevard of the Allies', unit: null, locality: 'Green Tree', postal_city: 'PITTSBURGH', postcode: '15220', lat: 40.435, ...at },
    ])
  })

  /** An ArcGIS server that gives `rows` two at a time; `says` is the count it reports. */
  const arcgis = (rows: Record<string, unknown>[], says = rows.length): { get: typeof fetch, asked: URLSearchParams[] } => {
    const asked: URLSearchParams[] = []
    const get = (async (url: string) => {
      const query = new URL(url).searchParams
      asked.push(query)
      if (query.get('returnCountOnly'))
        return Response.json({ count: says })
      const from = Number(query.get('resultOffset'))
      return Response.json({ features: rows.slice(from, from + 2).map((attributes, i) => ({ attributes, geometry: { x: -84.3, y: 34 + (from + i) / 100 } })), exceededTransferLimit: from + 2 < rows.length })
    }) as unknown as typeof fetch
    return { get, asked }
  }
  const staged = async (slug: string, rows: Record<string, unknown>[]): Promise<{ rows: unknown[][], asked: URLSearchParams[] }> => {
    const { get, asked } = arcgis(rows)
    const file = await prepareUsCities({ version: VERSION, dir: join(root, slug), sources: [city(slug)], fetch: get, kept: null })
    const found = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT number, street, unit, locality, postcode, lat FROM read_parquet(${quoteSql(file)}) ORDER BY lat`))
    return { rows: found.map(row => Object.values(row)), asked }
  }

  it('takes a city\'s ArcGIS layer page by page, asking only for the fields it reads', async () => {
    const point = { GlobalID: '{A}', PreDir: '', PostDir: '', UnitActual: '', City: 'Alpharetta', Zip: '30009' }
    const { rows, asked } = await staged('us-ga-alpharetta', [
      { ...point, StNumber: 333, PreDir: null, Name: 'North Point', PostType: 'Center', PostDir: 'East', UnitActual: '600', PtClass: 'Commercial - Suite' },
      { ...point, StNumber: 12, PreDir: 'South', Name: 'Main', PostType: 'Street', PtClass: null },
      { ...point, StNumber: 14, Name: 'Main', PostType: 'Street', PtClass: 'Nonbuilding Structure - Water Meter' },
      { ...point, StNumber: 16, Name: 'Main', PostType: 'Street', PtClass: 'Residential - Undeveloped' },
      { ...point, StNumber: 18, Name: 'Andover', PostType: null, PtClass: 'Residential - Single Structure' },
    ])
    expect(rows).toEqual([
      ['333', 'North Point Center East', '600', 'Alpharetta', '30009', 34],
      ['12', 'South Main Street', null, 'Alpharetta', '30009', 34.01],
      ['18', 'Andover', null, 'Alpharetta', '30009', 34.04],
    ])
    expect(asked.map(q => q.get('resultOffset'))).toEqual([null, '0', '2', '4'])
    const layer = city('us-ga-alpharetta').files.points as CityLayer
    expect(asked[1]!.get('outFields')).toBe(layer.fields.join(','))
    expect(asked[1]!.get('where')).toBe(`Status='Active'`)
  })

  it('writes Rochester\'s numbered streets as its signs do, and Sandy Springs\' own street types', async () => {
    const mn = { add_id: 'x', anumbersuf: null, st_pre_dir: null, st_pre_typ: null, st_pos_dir: 'Northeast', zip: '55906', ctu_name: 'Rochester', postcomm: 'ROCHESTER', status: null }
    const olmsted = await staged('us-mn-olmsted', [
      ...['1', '2', '3', '10', '11', '12', '13', '21', '112', '10th'].map(st_name => ({ ...mn, anumber: 249, st_name, st_pos_typ: 'Street' })),
      { ...mn, anumber: 7301, st_pre_typ: 'Highway', st_name: '52', st_pos_typ: null, st_pos_dir: 'South' },
      { ...mn, anumber: 101, anumbersuf: '1/2', st_name: 'Berg', st_pos_typ: 'Lane' },
      { ...mn, anumber: 0, st_name: 'Berg', st_pos_typ: 'Lane' },
    ])
    expect(olmsted.rows.map(r => `${r[0]} ${r[1]}`)).toEqual([
      ...['1st', '2nd', '3rd', '10th', '11th', '12th', '13th', '21st', '112th', '10th'].map(n => `249 ${n} Street Northeast`),
      '7301 Highway 52 South',
      '101 1/2 Berg Lane Northeast',
    ])
    const ga = { GlobalID: 'x', Street_Dir: '', Post_Stree: '', Street_Apa: '', City: 'Sandy Springs', Zip_Codes: '30342' }
    const sandy = await staged('us-ga-sandy-springs', [
      { ...ga, Street_Num: 5555, Street_Nam: 'GLENRIDGE', Street_Suf: 'CONN', Street_Apa: 'STE 940' },
      { ...ga, Street_Num: 420, Street_Nam: 'MEADOW GATE', Street_Suf: 'CLOS' },
      { ...ga, Street_Num: 7, Street_Dir: 'W', Street_Nam: 'BELLE ISLE', Street_Suf: 'RD', Post_Stree: 'NE' },
      { ...ga, Street_Num: 9, Street_Nam: 'HUNTCLIFF', Street_Suf: '' },
    ])
    expect(sandy.rows.map(r => `${r[0]} ${r[1]}`)).toEqual(['5555 Glenridge Connector', '420 Meadow Gate Close', '7 West Belle Isle Road Northeast', '9 Huntcliff'])
  })

  it('takes the houses of DeKalb, Athens-Clarke and Ottawa counties, not their meters', async () => {
    const dk = { GlobalID: 'x', UNITTYPE: ' ', UNITID: ' ', ADDRESSTYP: ' ', POSTAL_CIT: 'Decatur', ZIPCODE: '30030' }
    const dekalb = await staged('us-ga-dekalb', [
      { ...dk, ADDRNUM: '4922', FULLNAME: 'Johnnye  Way', POSTAL_CIT: 'Altanta' },
      { ...dk, ADDRNUM: '2329', FULLNAME: 'Panola Road', UNITTYPE: 'Bldg', UNITID: 'A' },
      { ...dk, ADDRNUM: '4360', FULLNAME: 'Chamblee Dunwoody Road', UNITTYPE: 'Ste', UNITID: '105', ADDRESSTYP: 'OFFICE PARK' },
      { ...dk, ADDRNUM: '4362', FULLNAME: 'Chamblee Dunwoody Road', ADDRESSTYP: 'WATER METERS' },
      { ...dk, ADDRNUM: '15', FULLNAME: 'Melford Place', UNITTYPE: 'Side' },
    ])
    expect(dekalb.rows).toEqual([
      ['4922', 'Johnnye Way', null, 'Atlanta', '30030', 34],
      ['2329', 'Panola Road', 'Bldg A', 'Decatur', '30030', 34.01],
      ['4360', 'Chamblee Dunwoody Road', '105', 'Decatur', '30030', 34.02],
      ['15', 'Melford Place', null, 'Decatur', '30030', 34.04],
    ])
    const ac = { GlobalID: 'x', HouseNumEx: ' ', PreDir: ' ', PostDir: ' ', Unit: null, AddType: 'RESIDENTIAL', City: 'Athens', POSTALCITY: 'Athens', Zipcode: 30601 }
    const athens = await staged('us-ga-athens-clarke', [
      { ...ac, HouseNum: 2360, PreDir: 'W', StreetName: 'Broad', StreetType: 'St', Unit: 'R3' },
      { ...ac, HouseNum: 1465, StreetName: 'US 29', StreetType: 'Hwy', PostDir: 'N', City: 'ACC' },
      { ...ac, HouseNum: 336, HouseNumEx: '1/2', StreetName: 'Carr', StreetType: 'St' },
      { ...ac, HouseNum: 0, StreetName: 'Belmont', StreetType: 'Rd' },
      { ...ac, HouseNum: 5, StreetName: 'Belmont', StreetType: 'Rd', AddType: 'UTILITY' },
    ])
    expect(athens.rows).toEqual([
      ['2360', 'West Broad Street', 'R3', 'Athens', '30601', 34],
      ['1465', 'US Highway 29 North', null, 'Athens', '30601', 34.01],
      ['336 1/2', 'Carr Street', null, 'Athens', '30601', 34.02],
    ])
    const mi = { GlobalID: 'x', Fraction: null, UnitNumber: null, StreetNamePreDirectional: null, StreetNamePreType: null, StreetNamePostDirectional: null, PostalCommunityName: 'Holland', PostalCode: '49424' }
    const ottawa = await staged('us-mi-ottawa', [
      { ...mi, SiteNumber: '110', Fraction: '1/2', StreetNamePreDirectional: 'West', StreetName: '7th', StreetNamePostType: 'Street', IncorporatedMunicipality: 'City of Holland' },
      { ...mi, SiteNumber: '777', UnitNumber: 'B', StreetName: 'Butternut', StreetNamePostType: 'Drive', IncorporatedMunicipality: 'Holland Charter Township' },
      { ...mi, SiteNumber: '11863', StreetName: 'Northern', StreetNamePostType: 'Shores', IncorporatedMunicipality: null },
      { ...mi, SiteNumber: null, StreetName: 'Northern', StreetNamePostType: 'Shores', IncorporatedMunicipality: null },
    ])
    expect(ottawa.rows).toEqual([
      ['110 1/2', 'West 7th Street', null, 'Holland', '49424', 34],
      ['777', 'Butternut Drive', 'B', 'Holland Township', '49424', 34.01],
      ['11863', 'Northern Shores', null, 'Holland', '49424', 34.02],
    ])
  })

  it('refuses a layer that gives fewer rows than it counts, or an error with status 200', async () => {
    const dir = join(root, 'short')
    const take = (get: typeof fetch): Promise<string> => prepareUsCities({ version: VERSION, dir, sources: [city('us-ga-alpharetta')], fetch: get, kept: null })
    await expect(take(arcgis([{ StNumber: 1 }], 500).get)).rejects.toThrow('us/ga/alpharetta: received 1 of 500 rows')
    await expect(take((async () => Response.json({ error: { code: 400, message: 'Invalid query' } })) as unknown as typeof fetch)).rejects.toThrow('answered Invalid query')
    expect(readdirSync(dir)).toEqual([])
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
