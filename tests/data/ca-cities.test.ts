import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { UsCitySource } from '../../app/Data/sources/us-cities'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { findMissingPlaces, placedRowsSql } from '../../app/Data/MissingPlaces'
import { mappingForSource, readMappingSql, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { CA_CITY_SOURCES, prepareCaCities } from '../../app/Data/sources/ca-cities'
import { quoteSql, renderMappingSql } from '../../app/Data/Staging'
import matrixJson from '../../database/data/coverage-matrix.json'

setDefaultTimeout(60_000)

let root: string
const source = (slug: string): UsCitySource => ({ ...CA_CITY_SOURCES.find(s => s.slug === slug)!, minRows: 1 })

/** The staged rows of `rows`, served as the council's ArcGIS layer does, or of a text file as it is. */
async function staged(slug: string, rows: Record<string, unknown>[] | string): Promise<{ input: string, rows: Record<string, string | null>[] }> {
  const get = (async (url: string) => typeof rows === 'string' ? new Response(rows) : Response.json(new URL(url).searchParams.has('returnCountOnly')
    ? { count: rows.length }
    : { features: rows.map((attributes, i) => ({ attributes, geometry: { x: -80.3, y: 42.83 + i * 0.001 } })) })) as unknown as typeof fetch
  const file = await prepareCaCities({ version: '2026-12-26', dir: mkdtempSync(join(root, slug)), sources: [source(slug)], fetch: get, kept: null })
  const input = `(${renderMappingSql(readMappingSql('ca-cities'), { input: file, country: 'CA' })})`
  return { input, rows: await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT * FROM ${input} ORDER BY lat`)) }
}

describe('address files Canadian municipalities publish (#331)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-ca-cities-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('lists only councils whose own licence row is cleared, without share-alike', () => {
    for (const { slug, licenceRow, sourceKey } of CA_CITY_SOURCES) {
      const row = (matrixJson as CoverageMatrix).sources.find(s => s.slug === slug)
      expect(row).toMatchObject({ country: 'CA', provider: 'national', tier: 'address', licenceRow, shareAlike: false })
      expect(['approved', 'conditional']).toContain(String(row?.status))
      expect(mappingForSource({ slug, provider: 'national' })?.name).toBe('ca-cities')
      expect(SOURCE_MAPPINGS['ca-cities']!.sourceSlugs('CA')).toContainEqual({ pattern: sourceKey, slug })
    }
    expect(SOURCE_MAPPINGS['ca-cities']!.sourceSlugs('US')).toEqual([])
  })

  it('writes out Peel\'s streets, and leaves the village of a house in Caledon open', async () => {
    const peel = { UNIT_IDENTIFIER: null, STREETDIRECTION: null, MUNICIPALITY: 'Mississauga' }
    const { rows } = await staged('ca-on-peel', [
      { ...peel, STREETNUM: '487', STREETNAME: 'DOUGALL', STREETTYPE: 'AVE', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '12', STREETNAME: 'QUEEN', STREETTYPE: 'ST', STREETDIRECTION: 'S', UNIT_IDENTIFIER: '201' },
      { ...peel, STREETNUM: '8', STREETNAME: 'SNOW GOOSE', STREETTYPE: 'LANE' },
      { ...peel, STREETNUM: '90', STREETNAME: 'ARBOURVIEW', STREETTYPE: 'TERR' },
      { ...peel, STREETNUM: '13290', STREETNAME: '50', STREETTYPE: 'HWY', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '3', STREETNAME: 'OLD HIGHWAY 9', STREETTYPE: 'HWY', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '17', STREETNAME: 'OLD 20', STREETTYPE: 'SIDE RD', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '1200', STREETNAME: 'THE COLLEGEWAY', STREETTYPE: null },
      { ...peel, STREETNUM: '0', STREETNAME: 'MAVIS', STREETTYPE: 'RD' },
    ])
    expect(rows.map(r => [r.number, r.street, r.unit, r.locality, r.region])).toEqual([
      ['487', 'Dougall Avenue', null, null, 'ON'],
      ['12', 'Queen Street South', '201', 'Mississauga', 'ON'],
      ['8', 'Snow Goose Lane', null, 'Mississauga', 'ON'],
      ['90', 'Arbourview Terrace', null, 'Mississauga', 'ON'],
      ['13290', 'Highway 50', null, null, 'ON'],
      ['3', 'Old Highway 9', null, null, 'ON'],
      ['17', 'Old 20 Sideroad', null, null, 'ON'],
      ['1200', 'The Collegeway', null, 'Mississauga', 'ON'],
    ])
  })

  it('takes Norfolk County\'s houses, not its campsites, and gives each the town of its registered neighbour', async () => {
    const at = { UnitNumber: ' ', TYPE: ' ' }
    const { input, rows } = await staged('ca-on-norfolk', [
      { ...at, NUMBER_: '40', ROAD_NAME: 'NORFOLK STREET SOUTH' },
      { ...at, NUMBER_: '12', ROAD_NAME: 'McDOWELL ROAD EAST', UnitNumber: '2' },
      { ...at, NUMBER_: '7', ROAD_NAME: '1ST CONCESSION ROAD STR' },
      { ...at, NUMBER_: '9', ROAD_NAME: 'CEDAR DRIVE', TYPE: 'CAMPSITE' },
      { ...at, NUMBER_: '10', ROAD_NAME: 'CEDAR DRIVE', TYPE: 'DRY HYDRANT' },
      { ...at, NUMBER_: 'N12', ROAD_NAME: 'CEDAR DRIVE' },
    ])
    expect(rows.map(r => [r.number, r.street, r.unit, r.locality, r.placement])).toEqual([
      ['40', 'Norfolk Street South', null, null, 'entrance'],
      ['12', 'McDowell Road East', '2', null, 'entrance'],
      ['7', '1st Concession Road STR', null, null, 'entrance'],
    ])

    // The register has number 38, in Simcoe.
    const both = join(root, 'both.parquet')
    const register = `SELECT * REPLACE ('38' AS number, 'Simcoe' AS locality, 'ca/statcan' AS source_key, lat + 0.0002 AS lat) FROM ${input} WHERE number = '40'`
    await duckdbExec(`COPY (SELECT * FROM ${input} UNION ALL ${register}) TO ${quoteSql(both)} (FORMAT PARQUET)`)
    const from = `read_parquet(${quoteSql(both)})`
    const places = join(root, 'places.parquet')
    expect(await findMissingPlaces(from, places)).toEqual({ missing: 3, placed: 3 })
    const placed = await Array.fromAsync(duckdbRows<{ locality: string }>(`SELECT DISTINCT locality FROM ${placedRowsSql(from, places)}`))
    expect(placed.map(row => row.locality)).toEqual(['Simcoe'])
  })

  it('reads each city\'s own columns, codes and marks', async () => {
    const none = { SSTRDIR: null, UNITNUMBER: null, STATUS: 'Current' }
    const cases: Array<[slug: string, rows: Record<string, unknown>[], staged: unknown[][]]> = [
      ['ca-on-barrie', [
        { ...none, ADDRNUMBER: '70', SSTRNAME: 'COLLIER', SSTRSUFF: 'ST', UNITNUMBER: '4' },
        { ...none, ADDRNUMBER: '9', SSTRNAME: 'DUNLOP', SSTRSUFF: 'ST', SSTRDIR: 'W' },
        { ...none, ADDRNUMBER: '11', SSTRNAME: 'DUNLOP', SSTRSUFF: 'ST', STATUS: 'Retired' },
      ], [['70', 'Collier Street', '4', 'Barrie', 'unknown'], ['9', 'Dunlop Street West', null, 'Barrie', 'unknown']]],
      ['ca-on-kingston', [
        { ADDRESS_NUMBER: '12', ADDRESS_NUMBER_SUFFIX: 'A', STREET_BODY_NAME: 'KING', STREET_TYPE_SUFFIX: 'ST', DIRECTION_SUFFIX: 'E', UNIT: null, POSTAL_CODE: 'K7L 3A1' },
        { ADDRESS_NUMBER: '8', ADDRESS_NUMBER_SUFFIX: 'B500', STREET_BODY_NAME: 'MOWAT', STREET_TYPE_SUFFIX: 'CL', DIRECTION_SUFFIX: null, UNIT: null, POSTAL_CODE: null },
      ], [['12A', 'King Street East', null, null, 'unknown'], ['8', 'Mowat Circle', null, null, 'unknown']]],
      ['ca-bc-kamloops', [
        { STREETNO: '105', NAME: 'SEYMOUR', NAMETYPE: 'ST', SUFFIX: 'W', UNIT: null, ADDRESSSTATUS: 'LIVE', PLACEMENTMETHOD: 'STRUCTURE' },
        { STREETNO: '107', NAME: 'SEYMOUR', NAMETYPE: 'ST', SUFFIX: 'W', UNIT: null, ADDRESSSTATUS: 'RETIRED', PLACEMENTMETHOD: 'PARCEL' },
      ], [['105', 'Seymour Street West', null, null, 'rooftop']]],
      ['ca-bc-nanaimo', [
        { AddNum_Pre: '2', Add_Number: '1450', St_Name: 'Capt Cook', St_PosTyp: 'Ave', St_PosDir: null, Placement: 'Parcel', AddressStatus: 'CURRENT' },
        { AddNum_Pre: null, Add_Number: '1452', St_Name: 'Capt Cook', St_PosTyp: 'Ave', St_PosDir: null, Placement: 'Parcel', AddressStatus: 'PENDING' },
      ], [['1450', 'Captain Cook Avenue', '2', 'Nanaimo', 'parcel']]],
      ['ca-bc-prince-george', [
        { AddrUnitID: null, AddrNumber: '700', StrPrefix: 'N', StrName: 'Ospika', StrType: 'Blvd', StrSuffix: null, LifeCycleStatus: 'ACT' },
        { AddrUnitID: null, AddrNumber: '702', StrPrefix: null, StrName: 'Hwy 16', StrType: null, StrSuffix: 'W', LifeCycleStatus: 'ACT' },
      ], [['700', 'Ospika Boulevard North', null, 'Prince George', 'parcel'], ['702', 'Highway 16 West', null, 'Prince George', 'parcel']]],
      ['ca-bc-abbotsford', [
        { STREET_NUM: '32315', STREET_NAME: 'SOUTH FRASER WAY', ADDRESSTYPE: null },
        { STREET_NUM: '2050', STREET_NAME: 'SUMAS MTN RD', ADDRESSTYPE: null },
        { STREET_NUM: '900', STREET_NAME: '16TH AVE', ADDRESSTYPE: null },
        { STREET_NUM: '901', STREET_NAME: 'NO.3 RD', ADDRESSTYPE: null },
        { STREET_NUM: '902', STREET_NAME: 'WELLS CR', ADDRESSTYPE: 'VACANT' },
      ], [['32315', 'South Fraser Way', null, null, 'unknown'], ['2050', 'Sumas Mountain Road', null, null, 'unknown'], ['900', '16 Avenue', null, null, 'unknown'], ['901', 'No. 3 Road', null, null, 'unknown']]],
      ['ca-on-durham', [
        { CIVIC_NUM: '50', CIVIC_SFX: '1/2', UNIT_NUM: null, ROAD_NAME: 'Simcoe', ROAD_TYPE: 'Street', ROAD_DIR: 'North', TOWN: 'Oshawa', POSTAL_CODE: 'L1G 4S1' },
        { CIVIC_NUM: '2400', CIVIC_SFX: null, UNIT_NUM: null, ROAD_NAME: '7 & 12', ROAD_TYPE: 'Highway', ROAD_DIR: null, TOWN: null, POSTAL_CODE: null },
        { CIVIC_NUM: '10', CIVIC_SFX: null, UNIT_NUM: null, ROAD_NAME: 'Regional Rd 57', ROAD_TYPE: null, ROAD_DIR: null, TOWN: 'Burketon', POSTAL_CODE: null },
      ], [['50 1/2', 'Simcoe Street North', null, 'Oshawa', 'unknown'], ['2400', 'Highway 7+12', null, null, 'unknown'], ['10', 'Regional Road 57', null, null, 'unknown']]],
    ]
    for (const [slug, rows, expected] of cases)
      expect((await staged(slug, rows)).rows.map(r => [r.number, r.street, r.unit, r.locality, r.placement])).toEqual(expected)
  })

  it('takes Nova Scotia\'s buildings, not its trails and pumps', async () => {
    const { rows } = await staged('ca-ns-civic', `pntid,civicnum,civsuffix,unit_num,add_loc,strprefix,strname,strsuffix,strdir,county,lat,long
1,2371,,,Building Centroid,,Eatonville,Rd,,Cumberland County,45.40,-64.89
2,12,b,3,Driveway Entrance,,Lake Charlotte,Wa,,Halifax County,45.41,-64.89
3,20,,,Unknown,Chemin,Tittle,Rd,,Digby County,45.42,-64.89
4,7201,,,Building Centroid,,Highway 7,,,Halifax County,45.43,-64.89
5,9,,,Trail Head,,Eatonville,Rd,,Cumberland County,45.44,-64.89
6,0,,,Building Centroid,,Eatonville,Rd,,Cumberland County,45.45,-64.89
`)
    expect(rows.map(r => [r.source_id, r.number, r.street, r.unit, r.locality, r.placement])).toEqual([
      ['1', '2371', 'Eatonville Road', null, null, 'rooftop'],
      ['2-3', '12B', 'Lake Charlotte Way', '3', null, 'entrance'],
      ['3', '20', 'Chemin Tittle', null, null, 'unknown'],
      ['4', '7201', 'Highway 7', null, null, 'rooftop'],
    ])
  })

  it('names a street of New Brunswick in the language of the place, with the other beside it', async () => {
    const row = { NUM_SUFFIX: null, ST_DIR_E: null, ST_DIR_F: 'Aucun', COUNTY: 'York', ADD_TYPE_E: 'Driveway', STRUCT_E: 'Residence' }
    const { rows } = await staged('ca-nb-civic', [
      { ...row, CIVIC_NUM: 700, STREET: 'PRIESTMAN', ST_TYPE_E: 'Street', ST_TYPE_F: 'Rue', COMMUNITY: 'Fredericton' },
      { ...row, CIVIC_NUM: 5, NUM_SUFFIX: '.5', STREET: 'CHAMPLAIN', ST_TYPE_E: 'Street', ST_TYPE_F: 'Rue', ST_DIR_E: 'East', ST_DIR_F: 'Est', COMMUNITY: 'Dieppe', COUNTY: 'Westmorland', ADD_TYPE_E: 'Parcel' },
      { ...row, CIVIC_NUM: 8, STREET: 'DE LA MER', ST_TYPE_E: 'Road', ST_TYPE_F: 'Chemin', COMMUNITY: 'Cocagne', COUNTY: 'Kent' },
      { ...row, CIVIC_NUM: 9, STREET: '39 IÈME', ST_TYPE_E: 'Avenue', ST_TYPE_F: 'Avenue', COMMUNITY: 'DSL de Saint-Jacques', COUNTY: 'Madawaska' },
      { ...row, CIVIC_NUM: 3100, STREET: 'ROUTE 105', ST_TYPE_E: 'Highway', ST_TYPE_F: 'Route', COMMUNITY: 'Harvey, York County' },
      { ...row, CIVIC_NUM: 1, STREET: 'HILL', ST_TYPE_E: 'Road', ST_TYPE_F: 'Chemin', COMMUNITY: 'Harvey, York County', STRUCT_E: 'Tower Site' },
    ])
    expect(rows.map(r => [r.number, r.street, r.street_alt, r.locality, r.placement])).toEqual([
      ['700', 'Priestman Street', 'Rue Priestman', 'Fredericton', 'entrance'],
      ['5 1/2', 'Rue Champlain Est', 'Champlain Street East', 'Dieppe', 'parcel'],
      ['8', 'Chemin de la Mer', 'De la Mer Road', 'Cocagne', 'entrance'],
      ['9', '39e Avenue', '39e Avenue', 'Saint-Jacques', 'entrance'],
      ['3100', 'Route 105', null, 'Harvey', 'entrance'],
    ])
  })

  it('gives a house with a postcode and no town its neighbour\'s too: a Canadian postcode\'s area is no town', async () => {
    const at = { ADDRESS_NUMBER_SUFFIX: null, STREET_BODY_NAME: 'UNITY', STREET_TYPE_SUFFIX: 'RD', DIRECTION_SUFFIX: null, UNIT: null }
    const { input } = await staged('ca-on-kingston', [{ ...at, ADDRESS_NUMBER: '10', POSTAL_CODE: 'K0H 1S0' }, { ...at, ADDRESS_NUMBER: '12', POSTAL_CODE: 'K0H 1S0' }])
    const both = `(SELECT * REPLACE (CASE WHEN number = '12' THEN 'Glenburnie' END AS locality) FROM ${input})`
    const places = join(root, 'kingston-places.parquet')
    expect(await findMissingPlaces(both, places)).toEqual({ missing: 1, placed: 1 })
    const placed = await Array.fromAsync(duckdbRows(`SELECT DISTINCT locality, postcode FROM ${placedRowsSql(both, places)}`))
    expect(placed).toEqual([{ locality: 'Glenburnie', postcode: 'K0H 1S0' }])
    // One whose register leaves out the province as well takes both (#407); another province's says nothing to one that names its own.
    const nowhere = `(SELECT * REPLACE (CASE WHEN number = '12' THEN region END AS region) FROM ${both})`
    expect(await findMissingPlaces(nowhere, places)).toEqual({ missing: 1, placed: 1 })
    const [region] = await Array.fromAsync(duckdbRows<{ region: string }>(`SELECT DISTINCT region FROM ${both}`))
    expect(region!.region).toBeTruthy()
    expect(await Array.fromAsync(duckdbRows(`SELECT number, region, locality FROM ${placedRowsSql(nowhere, places)} ORDER BY number`))).toEqual([
      { number: '10', region: region!.region, locality: 'Glenburnie' }, { number: '12', region: region!.region, locality: 'Glenburnie' },
    ])
    expect(await findMissingPlaces(`(SELECT * REPLACE (CASE WHEN number = '12' THEN region ELSE 'QC' END AS region) FROM ${both})`, places)).toEqual({ missing: 1, placed: 0 })
  })
})
