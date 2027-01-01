import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import type { StreetGapsReport } from '../../app/Data/StreetGaps'
import type { StageReport } from '../../app/Data/Staging'
import type { TigerReport } from '../../app/Data/TigerRanges'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { clusterCountry, streetOnlyFile, tier2InputFile } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { currentStreetGaps, findStreetGaps, stageStreetGaps, streetGapsFile, streetGapsSql, TIGER_STREETS_MAPPING, usStreetKeys } from '../../app/Data/StreetGaps'
import { joinTigerRanges, rangesFile, stagedRangesFile, stageTigerRanges, usStreetMatcher } from '../../app/Data/TigerRanges'
import { roadNumberKey } from '../../app/Search/numberedRoads'
import { AddressStore } from '../../app/Search/AddressStore'
import { buildAddressStore, groupStagedRows, stagedRowsSql, streetPointsOf, streetPointsSql } from '../../app/Search/tier2/build'
import { scanHouseNumber } from '../../app/Search/tier2/codec'
import { openStoreFile } from '../../app/Search/tier2/reader'
import { resolveHouseNumber } from '../../app/Search/resolveHouseNumber'
import { zipBytes } from '../fixtures/ip'

/**
 * Streets no address point names (#270): one invented Nevada county, from
 * staged addresses and Census edges to documents, ranges and a house number.
 */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

describe('comparing US street names (#270)', () => {
  it('has one key for a numbered street however it is written', () => {
    const key = usStreetMatcher()
    for (const name of ['5th Ave', '5 Avenue', 'Fifth Avenue']) expect(key(name)).toBe('5 ave')
    expect(key('Main Street')).toBe('main st')
    for (const [census, written] of [['Franklin St Exd', 'Franklin Street Extended'], ['Love Loop Spr', 'Love Loop Spur'], ['Spring St Exn', 'Spring St Extension'], ['Cll Seis', 'Calle Seis']]) expect(key(census!)).toBe(key(written!))
  })

  it('has one key for a numbered road however it is written, and keeps kinds of road apart', () => {
    const key = usStreetMatcher()
    for (const name of ['Co Rd 210', 'CR 210', 'County Road 210']) expect(key(name)).toBe('county rd 210')
    for (const name of ['Vz County Road 3501', 'County Road 3501', 'Vz Co Rd 3501', 'Rs Co Rd3501', 'Vz CR 3501', 'Vz 3501']) expect(key(name)).toBe('county rd 3501')
    expect(key('Bottoms Wc 4692')).toBe(key('Bottoms'))
    for (const name of ['US Hwy 60', 'US 60', 'U.S. Highway 60']) expect(key(name)).toBe('us hwy 60')
    for (const name of ['State Hwy 60', 'STH 60', 'NC 60 Hwy', 'State Highway 60 Highway']) expect(key(name)).toBe('state hwy 60')
    for (const name of ['CTH MM', 'Co Hwy Mm', 'County Road MM', 'County Trunk Highway MM']) expect(key(name)).toBe('county rd mm')
    for (const name of ['Old US 19 23 Hwy', 'OLD United States Highway 19 23 Highway']) expect(key(name)).toBe('old us hwy 19 23')
    expect(key('County Road Ext')).toBe('county rd extension')
    expect(roadNumberKey('county line rd')).toBe('county line rd')
    expect(roadNumberKey('state st')).toBe('state st')
  })

  it('has a looser key without compass words and street type, never an empty one', () => {
    const keys = usStreetKeys()
    expect(keys('N Hardee St')).toMatchObject({ key: 'n hardee st', near: 'hardee st', bare: 'hardee', numbered: false })
    expect(keys('Hardee')).toMatchObject({ key: 'hardee', near: 'hardee', bare: 'hardee', numbered: false })
    expect(keys('North St').near).toBe('n st')
    expect(keys('Las Vegas Blvd S').near).toBe('las vegas blvd')
    expect(keys('US Hwy 60')).toMatchObject({ near: 'road 60', numbered: true })
    expect(keys('Highway 60').near).toBe('road 60')
    expect(keys('State Rte 9A').near).toBe('road 9a')
  })

  it('knows a name with and without its street type, and a road without whose it is (#480)', () => {
    const keys = usStreetKeys()
    const covers = (register: string, census: string): boolean => keys(census).asks.some(name => keys(register).gives.includes(name))
    for (const [one, other] of [['Royal Port Drive', 'Royal Port'], ['South 100 East', 'S 100 East St'], ['Union Park Street', 'Union Park'], ['Main Street South', 'Main S'], ['Road 13', 'Co Rd 13'], ['Lane 34', 'Co Ln 34'], ['Road 22.7', 'Co Rd 22.7'], ['Road G', 'Co Rd G'], ['Highway 189', 'State Hwy 189'], ['Route 9', 'US Hwy 9'], ['Highway FF', 'State Hwy Ff']])
      expect([one, other, covers(one!, other!), covers(other!, one!)]).toEqual([one, other, true, true])
    for (const [one, other] of [['Royal Port Drive', 'Royal Port Ct'], ['North St', 'North Ave'], ['N Hardee St', 'Hardee'], ['US Hwy 9', 'State Hwy 9'], ['Road 13', 'Lane 13'], ['Road 13', 'Township Rd 13'], ['Road 13 N', 'Co Rd 13 S'], ['100 East', '100 South'], ['Main St', 'Main St Ext']])
      expect([one, other, covers(one!, other!), covers(other!, one!)]).toEqual([one, other, false, false])
  })

  it('knows a name with and without its compass word, and a numbered road in any order of its words (#490)', () => {
    const keys = usStreetKeys()
    const covers = (register: string, census: string): boolean => keys(census).asks.some(name => keys(register).gives.includes(name))
    for (const [register, census] of [
      ['North Peyton Highway', 'Peyton Hwy'], ['Peyton Highway', 'N Peyton Hwy'], ['Humphries Drive Southwest', 'Humphries Dr'],
      ['East County Road 475 North', 'E 475 N'], ['County Road 1600 East', 'N Co Rd 1600 E'], ['County Road 705', 'N 705 E'],
      ['6055 Private Road', 'Pvt Rd 6055'], ['Private Drive 1422', 'Pvt Rd 1422'], ['County Road 179', 'Lee Road 179'], ['County Street 2984', 'Cs 2984'],
      ['Farm Road 2256', 'Fr 2256'], ['County Road 26', 'County 26'], ['West State Highway 29', 'State Hwy 29'], ['South County Lane 282', 'S Co Ln 282'],
    ])
      expect([register, census, covers(register!, census!)]).toEqual([register, census, true])
    for (const [register, census] of [
      // Two halves of a town, and two roads of a county that cross.
      ['North Main Street', 'S Main St'], ['East County Road 100 North', 'N 100 E'], ['County Road 100 North', 'Co Rd 100 E'],
      ['West 100 North', 'N 100 W'], ['County Road 26', 'Private Road 26'], ['Main Street', '26 Main St'],
    ])
      expect([register, census, covers(register!, census!)]).toEqual([register, census, false])
    expect(keys('Poppywood Cv')).toMatchObject({ alike: 'poppywood', sort: 'cove poppywood', type: 'cove' })
    // A court and a circle are taken for one another, a place and a square are not.
    expect(keys('Bruce Cir')!.sort).toBe(keys('Bruce Court')!.sort)
    expect(keys('Concord Pl')!.sort).not.toBe(keys('Concord Square')!.sort)
    expect(keys('Paris Ct')!.sort).not.toBe(keys('Paris Street')!.sort)
    expect(keys('Poppy Wood Cove')).toMatchObject({ alike: 'poppywood', type: 'cove' })
    for (const name of ['5th St', 'B St', 'Oak St', 'Co Rd 13', 'North St']) expect([name, keys(name).alike]).toEqual([name, null])
  })
})

/** (TLID, FULLNAME, right from, right to, ZIP, line as lng lat pairs) */
type Edge = [number, string, string, string, string | null, string]

const EDGES: Edge[] = [
  // Two blocks of a street with no address point.
  [1, 'Fremont St', '100', '198', '89101', '-115.1400 36.1700, -115.1390 36.1700'],
  [2, 'Fremont St', '200', '298', '89101', '-115.1390 36.1700, -115.1380 36.1700'],
  // A road under two names.
  [3, 'State Hwy 582', '10', '98', '89101', '-115.1300 36.1500, -115.1300 36.1510'],
  [3, 'Boulder Rd', '10', '98', '89101', '-115.1300 36.1500, -115.1300 36.1510'],
  // Covered: the same name in the ZIP code, however far off.
  [4, '5th Ave', '1', '99', '89102', '-115.2000 36.1000, -115.2000 36.1010'],
  // Covered: nearly the same name next to it, of a register without ZIP codes.
  [5, 'N Hardee St', '1', '99', '89103', '-115.2200 36.1200, -115.2200 36.1206'],
  // Covered: the same name nearby in another ZIP code.
  [6, 'Co Rd 210', '1', '99', '89104', '-115.3000 36.2000, -115.3000 36.2010'],
  // Not covered: the only address of that name is 40 km away. Outside every place.
  [7, 'Elm St', '1', '99', '89105', '-115.6000 36.5000, -115.6000 36.5010'],
  // Not covered either, and no names of a street (#302).
  [9, 'Unnamed Driveway', '1', '99', '89105', '-115.6100 36.5000, -115.6100 36.5010'],
  [10, 'Proposed Timberlake A', '1', '99', '89105', '-115.6200 36.5000, -115.6200 36.5010'],
  // Not covered: the other half of the avenue, a kilometre off.
  [8, 'W Hardee Ave', '1', '99', '89101', '-115.1500 36.1600, -115.1500 36.1606'],
  // Covered a kilometre off: the register leaves the street type out, the Census does, or the register leaves out whose road it is (#480).
  [11, 'S 100 East St', '1', '99', '89101', '-115.1000 36.1000, -115.1000 36.1006'],
  [12, 'Royal Port', '1', '99', '89101', '-115.1000 36.1000, -115.1000 36.1006'],
  [13, 'Co Rd 13', '1', '99', '89101', '-115.1000 36.1000, -115.1000 36.1006'],
  // The register has them without a type: one is a street, a cove and a numbered one each, of two nobody knows which.
  [14, 'Brommer St', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  [15, 'Whistlers Cv', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  [16, '16th Ave', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  [17, 'Sable Dr', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  [18, 'Sable Ct', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  // It has this one as it is.
  [19, 'Broadway', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  [20, 'Broadway Ct', '1', '99', '89101', '-115.0800 36.0800, -115.0800 36.0806'],
  // Not covered, with numbers that begin with the district, on a block of 400 m (#493).
  [21, 'Ukee St', '94-432', '94-498', '89101', '-115.0700 36.0700, -115.0700 36.0736'],
]

/** (id, locality, postcode, street, number, lat, lon) */
type Address = [string, string | null, string | null, string, string, number, number]

const ADDRESSES: Address[] = [
  ['a1', 'Las Vegas', '89102', '5 Avenue', '7', 36.1300, -115.1700],
  ['a2', null, null, 'Hardee', '12', 36.1203, -115.2203],
  ['a3', null, null, 'CR 210', '12', 36.2050, -115.3030],
  ['a4', 'Henderson', '89015', 'Elm Street', '3', 36.0500, -115.0000],
  ['a5', 'Las Vegas', '89102', 'E Hardee Avenue', '3', 36.1700, -115.1500],
  ['a6', 'Las Vegas', null, 'South 100 East', '3', 36.1090, -115.1000],
  ['a7', 'Las Vegas', null, 'Royal Port Drive', '3', 36.1090, -115.1000],
  ['a8', 'Las Vegas', null, 'Road 13', '3', 36.1090, -115.1000],
  ['b1', 'Las Vegas', null, 'Brommer', '3', 36.0802, -115.0800],
  ['b2', 'Las Vegas', null, 'Brommer', '5', 36.0804, -115.0801],
  ['b3', 'Las Vegas', null, 'Whistlers', '3', 36.0802, -115.0800],
  ['b4', 'Las Vegas', null, '16th', '3', 36.0802, -115.0800],
  ['b5', 'Las Vegas', null, 'Sable', '3', 36.0802, -115.0800],
  ['b6', 'Las Vegas', null, 'Broadway', '3', 36.0802, -115.0800],
]

const lit = (v: string | null): string => (v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`)

/** A Census zip of one shapefile. */
async function writeShapeZip(dir: string, name: string, select: string): Promise<string> {
  const shpDir = join(dir, `${name}-files`)
  mkdirSync(shpDir, { recursive: true })
  await duckdbExec(`INSTALL spatial; LOAD spatial; SET geometry_always_xy = true; COPY (${select}) TO '${join(shpDir, `${name}.shp`)}' (FORMAT GDAL, DRIVER 'ESRI Shapefile');`)
  const zip = join(dir, `${name}.zip`)
  writeFileSync(zip, zipBytes(readdirSync(shpDir).map(file => ({ name: file, bytes: new Uint8Array(readFileSync(join(shpDir, file))) }))))
  return zip
}

async function writeAddresses(buildDir: string, addresses: readonly Address[]): Promise<void> {
  const stage = join(buildDir, 'stage', 'country=US')
  mkdirSync(stage, { recursive: true })
  const values = addresses.map(([id, loc, pc, street, num, lat, lon]) =>
    `('overture-us-nad', ${lit(id)}, 'US', 'NV', NULL::VARCHAR, ${lit(loc)}::VARCHAR, NULL::VARCHAR, ${lit(pc)}::VARCHAR, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false, NULL::VARCHAR)`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'overture.parquet')}' (FORMAT parquet)`)
}

interface Gap { tlid: string, street: string, street_alt: string | null, state: string, place: string | null, zip: string | null }

describe('a county with streets no address names (#270)', () => {
  let root: string
  let places: { code: string, path: string }[]
  let report: StreetGapsReport
  let staged: StageReport
  let docs: StreetImportDocument[]
  let ranges: TigerReport
  const gaps = new Map<string, Gap>()

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-gaps-'))
    const downloads = join(root, 'downloads')
    const edges = EDGES.map(([tlid, name, from, to, zip, line]) =>
      `(${tlid}::BIGINT, ${lit(name)}, NULL::VARCHAR, NULL::VARCHAR, ${lit(from)}, ${lit(to)}, NULL::VARCHAR, ${lit(Number(from) % 2 ? 'O' : 'E')}, NULL::VARCHAR, ${lit(zip)}, 'N', 'N', ST_GeomFromText('LINESTRING(${line})'))`).join(', ')
    const county = await writeShapeZip(downloads, 'tl_2026_32003_addrfeat', `SELECT * FROM (VALUES ${edges}) t(TLID, FULLNAME, LFROMHN, LTOHN, RFROMHN, RTOHN, PARITYL, PARITYR, ZIPL, ZIPR, OFFSETL, OFFSETR, geom)`)
    const place = await writeShapeZip(downloads, 'tl_2026_32_place', `SELECT '3240000' AS GEOID, 'Las Vegas' AS NAME, '25' AS LSAD, 'C1' AS CLASSFP, ST_GeomFromText('POLYGON((-115.25 36.05, -115.05 36.05, -115.05 36.25, -115.25 36.25, -115.25 36.05))') AS geom`)
    places = [{ code: '32', path: place }]
    await writeAddresses(root, ADDRESSES)
    await stageTigerRanges({ buildDir: root, vintage: '2026', files: [{ county: '32003', path: county }] })
    report = await findStreetGaps({ buildDir: root, vintage: '2026', places })
    for await (const row of duckdbRows<Gap>(`SELECT tlid, street, street_alt, state, place, zip FROM read_parquet('${streetGapsFile(root)}')`))
      gaps.set(String(row.tlid), row)
    staged = await stageStreetGaps({ buildDir: root, vintage: '2026', changed: true, blockedSlugs: [], knownSlugs: new Set(['tiger-us']) })
    await conflateCountry({ buildDir: root, country: 'US', sources: sourceTable([{ slug: 'overture-us-nad', provider: 'overture' }, { slug: 'tiger-us', provider: 'tiger' }]) })
    const clustered = await clusterCountry({ buildDir: root, country: 'US' })
    docs = new TextDecoder().decode(zstdDecompressSync(readFileSync(clustered.report.docsFile))).trim().split('\n').map(line => JSON.parse(line) as StreetImportDocument)
    ranges = await joinTigerRanges(root)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('finds the edges of streets no address names, and leaves out the ones an address covers', () => {
    expect([...gaps.keys()].filter(id => !id.startsWith('type-')).sort()).toEqual(['1', '10', '2', '21', '3', '7', '8', '9'])
    expect(report).toMatchObject({ vintage: '2026', edges: 21, covered: 13, gaps: 8, placed: 5 })
  })

  it('gives a register\'s street the one type the Census has for it, in the register\'s town (#480)', () => {
    expect(report.typed).toBe(3)
    const types = [...gaps.values()].filter(({ tlid }) => tlid.startsWith('type-'))
    // At the outermost houses: two of Brommer's.
    expect(types.map(({ street }) => street).sort()).toEqual(['16th Ave', 'Brommer St', 'Brommer St', 'Whistlers Cv'])
    expect(types.every(({ place, state }) => place === 'Las Vegas' && state === 'NV')).toBe(true)
    const shown = (name: RegExp): Array<[string, number]> => docs.filter(doc => name.test(doc.d_street)).map(doc => [doc.d_street, doc.n_addr])
    expect(shown(/^Brommer/)).toEqual([['Brommer St', 2]])
    expect(shown(/^Whistlers/)).toEqual([['Whistlers Cv', 1]])
    expect(shown(/^16th/)).toEqual([['16th Ave', 1]])
    // Two types, and a name the Census has too.
    expect(shown(/^(?:Sable|Broadway)/).sort()).toEqual([['Broadway', 1], ['Sable', 1]])
  })

  it('names a street by what people call it, with its road number beside it', () => {
    expect(gaps.get('3')).toMatchObject({ street: 'Boulder Rd', street_alt: 'State Hwy 582' })
    expect(gaps.get('1')).toMatchObject({ street: 'Fremont St', street_alt: null, state: 'NV', zip: '89101' })
  })

  it('takes the city from the place an edge lies in, and none outside every place', () => {
    expect(gaps.get('1')!.place).toBe('Las Vegas')
    expect(gaps.get('7')!.place).toBeNull()
  })

  it('stages them as rows without a number, and none for what is no name', () => {
    expect(staged.dropped.nameless_street).toBe(2)
    expect(staged).toMatchObject({ mapping: 'tiger-streets', version: '2026', schemaVersion: '2026', rowsStaged: 10, sources: { 'tiger-us': 10 } })
  })

  it('makes one document per street, without addresses, in its city', () => {
    for (const doc of docs) expect(streetDocumentProblems(doc)).toEqual([])
    const fremont = docs.filter(doc => doc.d_street === 'Fremont St')
    expect(fremont).toHaveLength(1)
    expect(fremont[0]).toMatchObject({ n_addr: 0, d_locality: 'Las Vegas', postcodes: ['89101'], source: 'tiger-us' })
    // The addresses' own streets are there once: 5 Avenue, Hardee, CR 210, Elm Street, E Hardee Avenue, South 100 East, Royal Port Drive, Road 13 and the five without a type, beside the five gaps.
    expect(docs).toHaveLength(18)
    expect(docs.filter(doc => doc.n_addr === 0).map(doc => doc.d_street).sort()).toEqual(['Boulder Rd', 'Elm St', 'Fremont St', 'Ukee St', 'W Hardee Ave'])
  })

  it('joins the ranges of a gap to its document, and a numbered street\'s to the register\'s spelling', async () => {
    const streetOf = new Map<string, string | null>()
    for await (const row of duckdbRows<{ tlid: string, street_id: string | null }>(`SELECT tlid, CAST(street_id AS VARCHAR) AS street_id FROM read_parquet('${rangesFile(root)}')`))
      streetOf.set(String(row.tlid), row.street_id)
    const id = (name: string): string => docs.find(doc => doc.d_street === name)!.id
    expect(streetOf.get('1')).toBe(id('Fremont St'))
    expect(streetOf.get('2')).toBe(id('Fremont St'))
    expect(streetOf.get('3')).toBe(id('Boulder Rd'))
    expect(streetOf.get('7')).toBe(id('Elm St'))
    expect(streetOf.get('4')).toBe(docs.find(doc => doc.postcodes.includes('89102') && doc.n_addr > 0 && /^5/.test(doc.d_street))!.id)
    // The Census' own were left out for the register's, which take their numbers (#480).
    expect(['6', '11', '12', '13', '14', '15', '16', '19'].map(edge => streetOf.get(edge))).toEqual(['CR 210', 'South 100 East', 'Royal Port Drive', 'Road 13', 'Brommer St', 'Whistlers Cv', '16th Ave', 'Broadway'].map(id))
    expect(ranges.join!.states).toEqual({ NV: { joinable: 21, joined: 18, joinRate: 0.8571 } })
    expect(ranges.join!.streetOnlySha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('finds a street without address points by coordinate (#275)', async () => {
    const outDir = join(root, 'tier2-streets')
    const { manifest } = await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(root, 'US'), rangesFile(root)))), {
      outDir,
      shard: 'us',
      streetPoints: streetPointsOf(duckdbRows(streetPointsSql(streetOnlyFile(root, 'US')))),
    })
    expect(manifest.streetCells).toBeGreaterThan(0)
    const fremont = docs.find(doc => doc.d_street === 'Fremont St')!
    const [lat, lng] = fremont.location
    const store = await AddressStore.open({ path: outDir, workers: 1 })
    try {
      const found = await store.lookupReverseStreets({ lat, lng }, { radiusMeters: 250, limit: 5 })
      expect(found.status === 'ok' && found.hits[0]?.streetId).toBe(fremont.id)
    }
    finally {
      await store.close()
    }
  })

  it('places a house number on a street without address points, and calls it interpolated', async () => {
    const { path } = await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(root, 'US'), rangesFile(root)))), { outDir: join(root, 'tier2'), shard: 'us', verify: true })
    const store = openStoreFile(path)
    try {
      const fremont = docs.find(doc => doc.d_street === 'Fremont St')!
      const { hn } = store.db.query('SELECT hn FROM street WHERE id = ?').get(BigInt(fremont.id)) as { hn: Uint8Array }
      const [lat, lng] = fremont.location
      const hit = resolveHouseNumber({ match: scanHouseNumber(hn, '250', store.sources), houseNumber: '250', street: { lat, lng }, streetBbox: [-115.14, 36.17, -115.138, 36.17], maxInterpolationGapMeters: 200 })
      expect(hit).toMatchObject({ confidence: 'interpolated', accuracy: 'range', sources: ['tiger-us'] })
      expect(hit.location!.lng).toBeCloseTo(-115.13849, 4)

      // Nobody lists a house of Ukee Street, so its long block counts too, in the pieces interpolation spans.
      const ukee = docs.find(doc => doc.d_street === 'Ukee St')!
      const block = (store.db.query('SELECT hn FROM street WHERE id = ?').get(BigInt(ukee.id)) as { hn: Uint8Array }).hn
      const inTwo = resolveHouseNumber({ match: scanHouseNumber(block, '94-466', store.sources), houseNumber: '94-466', street: { lat: 0, lng: 0 }, maxInterpolationGapMeters: 300 })
      expect(inTwo).toMatchObject({ confidence: 'interpolated', accuracy: 'range', houseNumber: '94-466' })
      expect(inTwo.location!.lat).toBeCloseTo(36.07185, 4)
    }
    finally {
      store.close()
    }
  })

  it('keeps gaps found from the same inputs, and finds them again when the addresses change', async () => {
    expect(await currentStreetGaps(root, '2026')).toMatchObject({ gaps: 8 })
    expect(await currentStreetGaps(root, '2027')).toBeNull()
    const again = mkdtempSync(join(tmpdir(), 'mapshq-gaps-again-'))
    try {
      mkdirSync(join(again, 'tiger', 'country=US'), { recursive: true })
      writeFileSync(stagedRangesFile(again), readFileSync(stagedRangesFile(root)))
      await writeAddresses(again, ADDRESSES)
      await findStreetGaps({ buildDir: again, vintage: '2026', places })
      await stageStreetGaps({ buildDir: again, vintage: '2026', changed: true, blockedSlugs: [] })
      expect(await currentStreetGaps(again, '2026')).not.toBeNull()
      await writeAddresses(again, [...ADDRESSES, ['a6', 'Las Vegas', '89101', 'Fremont Street', '110', 36.17, -115.1395]])
      expect(await currentStreetGaps(again, '2026')).toBeNull()
      expect(await findStreetGaps({ buildDir: again, vintage: '2026', places })).toMatchObject({ gaps: 6, covered: 15 })
      expect(await stageStreetGaps({ buildDir: again, vintage: '2026', changed: true, blockedSlugs: [] })).toMatchObject({ rowsStaged: 8 })
    }
    finally {
      rmSync(again, { recursive: true, force: true })
    }
  })

  it('leaves out a street the register calls a little differently, with a house beside it (#490)', async () => {
    const other = mkdtempSync(join(tmpdir(), 'mapshq-gaps-alike-'))
    try {
      const names: [string, number][] = [
        // Beside the register's house: another type, a space, a letter.
        ['Harvard St', 36.1], ['Poppywood Cv', 36.1], ['Cavanaugh Rd', 36.1],
        // A kilometre off: a compass word, and a road's words in another order.
        ['Peyton Hwy', 36.11], ['E 475 N', 36.11],
        // And these are others: a kilometre off by another type and another letter, a numbered street that crosses, a letter and a type.
        ['Harvest St', 36.11], ['Merrillwood Dr', 36.11], ['5th St', 36.1], ['Turnerr Ct', 36.1],
        // And a court off the street.
        ['Paris Ct', 36.1],
      ]
      const edges = names.map(([name, lat], i) => `(${i + 1}::BIGINT, ${lit(name)}, NULL::VARCHAR, NULL::VARCHAR, '1', '99', NULL::VARCHAR, 'O', NULL::VARCHAR, '89101', 'N', 'N', ST_GeomFromText('LINESTRING(-115.1000 ${lat}, -115.1000 ${lat + 0.0006})'))`).join(', ')
      const county = await writeShapeZip(join(other, 'downloads'), 'tl_2026_32003_addrfeat', `SELECT * FROM (VALUES ${edges}) t(TLID, FULLNAME, LFROMHN, LTOHN, RFROMHN, RTOHN, PARITYL, PARITYR, ZIPL, ZIPR, OFFSETL, OFFSETR, geom)`)
      await writeAddresses(other, ['Harvard Avenue', 'Poppy Wood Cove', 'Cavanagh Road', 'North Peyton Highway', 'East County Road 475 North', 'Harvest Avenue', 'Merrellwood Drive', '5 Avenue', 'Turner Street', 'Paris Street']
        .map((street, i): Address => [`c${i}`, 'Las Vegas', null, street, '3', 36.1002, -115.1002]))
      await stageTigerRanges({ buildDir: other, vintage: '2026', files: [{ county: '32003', path: county }] })
      const found = await findStreetGaps({ buildDir: other, vintage: '2026', places })
      const left: string[] = []
      for await (const row of duckdbRows<Gap>(`SELECT street FROM read_parquet('${streetGapsFile(other)}') ORDER BY street`)) left.push(row.street)
      expect(left).toEqual(['5th St', 'Harvest St', 'Merrillwood Dr', 'Paris Ct', 'Turnerr Ct'])
      expect(found).toMatchObject({ edges: 10, covered: 5, gaps: 5, typed: 0 })
    }
    finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('stages nothing while the source is not cleared for ingest', async () => {
    const report = await stageStreetGaps({ buildDir: root, vintage: '2026', changed: true, blockedSlugs: ['tiger-us'] })
    expect(report).toMatchObject({ rowsStaged: 0, dropped: { blocked: 12 } })
  })

  it('looks every edge\'s street up, instead of comparing it with every street of the country', async () => {
    const names = join(root, 'plan-names.ndjson')
    writeFileSync(names, `${JSON.stringify({ street: 'Elm St', ...usStreetKeys()('Elm St') })}\n`)
    const addresses = `read_parquet('${join(root, 'stage', 'country=US', 'overture.parquet')}')`
    const statements = streetGapsSql({ addresses, ranges: stagedRangesFile(root), names, areas: 'unused', places: 'unused', out: 'unused', version: '2026' }).split(/;\n/)
    const covered = statements.findIndex(s => s.includes('CREATE TEMP TABLE covered'))
    expect(covered).toBeGreaterThan(0)
    const plan = join(root, 'plan.json')
    await duckdbExec(`${statements.slice(0, covered).join(';\n')}; PRAGMA enable_profiling = 'json'; SET profiling_output = '${plan}'; ${statements[covered]};`)
    const text = readFileSync(plan, 'utf8')
    expect(text).toContain('HASH_JOIN')
    expect(text).not.toMatch(/NL_JOIN|NESTED_LOOP|CROSS_PRODUCT/)
    const letter = statements.findIndex(s => s.includes('INSERT INTO covered'))
    expect(letter).toBe(covered + 1)
    await duckdbExec(`${statements.slice(0, letter).join(';\n')}; PRAGMA enable_profiling = 'json'; SET profiling_output = '${plan}'; ${statements[letter]};`)
    expect(readFileSync(plan, 'utf8')).not.toMatch(/NL_JOIN|NESTED_LOOP|CROSS_PRODUCT/)
  })

  it('needs staged ranges and staged addresses first', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'mapshq-gaps-empty-'))
    try {
      await expect(findStreetGaps({ buildDir: empty, vintage: '2026', places })).rejects.toThrow('No staged TIGER ranges')
      mkdirSync(join(empty, 'tiger', 'country=US'), { recursive: true })
      writeFileSync(stagedRangesFile(empty), readFileSync(stagedRangesFile(root)))
      await expect(findStreetGaps({ buildDir: empty, vintage: '2026', places })).rejects.toThrow('No staged US addresses')
    }
    finally {
      rmSync(empty, { recursive: true, force: true })
    }
    expect(() => TIGER_STREETS_MAPPING.input('2026')).toThrow('findStreetGaps')
    expect(existsSync(streetOnlyFile(root, 'US'))).toBe(true)
  })
})
