import type { RawRangeSide, StagedRange, TigerReport } from '../../app/Data/TigerRanges'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshDatabase } from '@stacksjs/testing/database'
import { tigerSourceRelease } from '../../app/Data/TigerRelease'
import { conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { codesInListing, codesOfStates, downloadTigerLayer, tigerCacheDir, tigerFileName, tigerLayerDir } from '../../app/Data/sources/tiger'
import { CONFLICT_RADIUS_M, joinTigerRanges, rangeParity, rangesFile, stageRangeSide, stageTigerRanges, tigerReportFile, usStreetMatcher } from '../../app/Data/TigerRanges'
import DataSource from '../../app/Models/DataSource'
import SourceRelease from '../../app/Models/SourceRelease'
import { zipBytes } from '../fixtures/ip'

/**
 * TIGER/Line address ranges (#28): an ADDRFEAT file in the real column
 * layout, staged one row per numbered side and joined to conflated US
 * streets by match key and ZIP code, with conflicts against the address
 * points a range covers. The streets and numbers are invented.
 */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const raw = (over: Partial<RawRangeSide>): RawRangeSide => ({
  tlid: '1',
  side: 'R',
  street: 'Main St',
  from_hn: '100',
  to_hn: '198',
  parity: 'E',
  zip: '20500',
  offset_flag: 'N',
  start_lat: 38.9,
  start_lng: -77.0,
  end_lat: 38.9,
  end_lng: -77.01,
  ...over,
})

describe('TIGER sources (#28)', () => {
  it('names a vintage\'s files of each layer and reads them off the directory listing', () => {
    expect(tigerLayerDir('2026', 'ADDRFEAT')).toBe('https://www2.census.gov/geo/tiger/TIGER2026/ADDRFEAT/')
    expect(tigerLayerDir('2026', 'PLACE')).toBe('https://www2.census.gov/geo/tiger/TIGER2026/PLACE/')
    expect(tigerFileName('2026', 'ADDRFEAT', '11001')).toBe('tl_2026_11001_addrfeat.zip')
    expect(tigerFileName('2026', 'PLACE', '25')).toBe('tl_2026_25_place.zip')
    expect(() => tigerFileName('26', 'ADDRFEAT', '11001')).toThrow('vintage')
    expect(() => tigerFileName('2026', 'ADDRFEAT', '1101')).toThrow('county')
    expect(() => tigerFileName('2026', 'PLACE', '250')).toThrow('state')
    expect(tigerCacheDir('/b', '2026', 'PLACE')).toBe('/b/sources/tiger/2026/place')
    const listing = '<a href="tl_2026_11001_addrfeat.zip">x</a> <a href="tl_2026_01001_addrfeat.zip">y</a> <a href="tl_2025_02013_addrfeat.zip">old</a> <a href="tl_2026_11001_addrfeat.zip">dup</a> <a href="tl_2026_11_place.zip">p</a>'
    expect(codesInListing(listing, '2026', 'ADDRFEAT')).toEqual(['01001', '11001'])
    expect(codesInListing(listing, '2026', 'PLACE')).toEqual(['11'])
  })

  it('picks the counties of the states asked for, and refuses a code that is not one', () => {
    const counties = ['01001', '11001', '24031', '72001']
    expect(codesOfStates(counties, [])).toEqual(counties)
    expect(codesOfStates(counties, ['dc', 'MD'])).toEqual(['11001', '24031'])
    expect(codesOfStates(counties, ['PR'])).toEqual(['72001'])
    expect(codesOfStates(['11', '24', '25'], ['MA'])).toEqual(['25'])
    expect(() => codesOfStates(counties, ['XX'])).toThrow('XX')
  })
})

describe('downloading a vintage (#28)', () => {
  const listing = ['01001', '11001', '24031', '24033'].map(c => `<a href="tl_2026_${c}_addrfeat.zip">`).join('')

  it('fetches the counties of the states asked for, keeps what an earlier run fetched, and leaves no partial file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-tiger-dl-'))
    const asked: string[] = []
    const fetchStub = (async (url: string) => {
      asked.push(url)
      if (url.endsWith('/ADDRFEAT/')) return new Response(listing)
      if (url.endsWith('_24033_addrfeat.zip') && asked.filter(u => u === url).length === 1) return new Response('gone', { status: 503 })
      return new Response(`zip of ${url.split('/').pop()}`)
    }) as unknown as typeof fetch
    try {
      writeFileSync(join(dir, 'tl_2026_11001_addrfeat.zip'), 'kept')
      await expect(downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['DC', 'md'], dir, fetch: fetchStub, concurrency: 1 })).rejects.toThrow('503')
      expect(existsSync(join(dir, 'tl_2026_24033_addrfeat.zip.part'))).toBe(false)
      expect(asked.some(u => u.includes('_11001_'))).toBe(false)

      const progress: number[] = []
      const result = await downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['DC', 'MD'], dir, fetch: fetchStub, onProgress: done => progress.push(done) })
      expect(result.files.map(f => f.code)).toEqual(['11001', '24031', '24033'])
      expect(result.fetched).toBe(1)
      expect(progress).toEqual([2, 3])
      expect(readFileSync(join(dir, 'tl_2026_11001_addrfeat.zip'), 'utf8')).toBe('kept')
      expect(readFileSync(join(dir, 'tl_2026_24033_addrfeat.zip'), 'utf8')).toBe('zip of tl_2026_24033_addrfeat.zip')
      expect(asked.filter(u => u.includes('_01001_'))).toEqual([])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a listing without the files asked for', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-tiger-dl-'))
    const fetchStub = (async () => new Response(listing)) as unknown as typeof fetch
    try {
      await expect(downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['PR'], dir, fetch: fetchStub })).rejects.toThrow('lists no ADDRFEAT files for PR')
      await expect(downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: [], dir, fetch: (async () => new Response('', { status: 404 })) as unknown as typeof fetch })).rejects.toThrow('404')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the tiger-us source release (#28)', () => {
  beforeAll(async () => {
    await refreshDatabase()
  })

  it('records a vintage once, and only while the source is cleared for ingest', async () => {
    await expect(tigerSourceRelease('2026')).rejects.toThrow('DataSourceSeeder')
    const source = await DataSource.create({ slug: 'tiger-us', name: 'Census TIGER/Line street names and address ranges', country: 'US', provider: 'tiger', tier: 'street', status: 'conditional' })
    const id = await tigerSourceRelease('2026')
    expect(await tigerSourceRelease('2026')).toBe(id)
    const release = SourceRelease.find(id)!
    expect(release).toMatchObject({ version: '2026', url: 'https://www2.census.gov/geo/tiger/TIGER2026/' })
    expect(Number(release.dataSourceId)).toBe(Number(source.id))
    await source.update({ status: 'blocked' })
    await expect(tigerSourceRelease('2025')).rejects.toThrow('blocked')
  })
})

describe('staging a side (#28)', () => {
  const matchKey = usStreetMatcher()

  it('keeps the lower number first, with the end of the line it belongs to', () => {
    const range = stageRangeSide(raw({ from_hn: '198', to_hn: '100' }), '11001', matchKey) as StagedRange
    expect(range).toMatchObject({ from_hn: 100, to_hn: 198, start_lng_e6: -77010000, end_lng_e6: -77000000, state: 'DC', county: '11001', zip: '20500', parity: 'even', offset: false })
    const forward = stageRangeSide(raw({}), '11001', matchKey) as StagedRange
    expect(forward).toMatchObject({ from_hn: 100, to_hn: 198, start_lng_e6: -77000000, end_lng_e6: -77010000 })
  })

  it('gives each street the shared match key, so abbreviations meet the written-out form', () => {
    expect((stageRangeSide(raw({ street: 'N Main St' }), '11001', matchKey) as StagedRange).street_match).toBe(matchKey('North Main Street'))
    expect((stageRangeSide(raw({ street: 'Pennsylvania Ave NW' }), '11001', matchKey) as StagedRange).street_match).toBe('pennsylvania ave nw')
  })

  it('reads the parity code, or what the two numbers share when there is none', () => {
    expect(rangeParity('O', 101, 199)).toBe('odd')
    expect(rangeParity('E', 100, 198)).toBe('even')
    expect(rangeParity('B', 100, 199)).toBe('all')
    expect(rangeParity(null, 101, 199)).toBe('odd')
    expect(rangeParity('', 100, 198)).toBe('even')
    expect(rangeParity(null, 100, 199)).toBe('all')
  })

  it('takes a side with one number as a range of one, and drops what cannot be a range', () => {
    expect(stageRangeSide(raw({ to_hn: null }), '11001', matchKey)).toMatchObject({ from_hn: 100, to_hn: 100 })
    expect(stageRangeSide(raw({ from_hn: '12-34', to_hn: '12-98' }), '36081', matchKey)).toBe('non_numeric')
    expect(stageRangeSide(raw({ from_hn: '100A' }), '11001', matchKey)).toBe('non_numeric')
    expect(stageRangeSide(raw({ street: null }), '11001', matchKey)).toBe('no_street')
    expect(stageRangeSide(raw({ street: '  ' }), '11001', matchKey)).toBe('no_street')
    expect(stageRangeSide(raw({ end_lat: null }), '11001', matchKey)).toBe('no_geometry')
    expect(stageRangeSide(raw({ zip: '2050' }), '11001', matchKey)).toMatchObject({ zip: null })
    expect(stageRangeSide(raw({ offset_flag: 'Y' }), '11001', matchKey)).toMatchObject({ offset: true })
  })
})

/** (TLID, FULLNAME, LFROMHN, LTOHN, RFROMHN, RTOHN, PARITYL, PARITYR, ZIPL, ZIPR, line as lng lat pairs) */
type Edge = [number, string | null, string | null, string | null, string | null, string | null, string | null, string | null, string | null, string | null, string]

const EDGES: Edge[] = [
  // Pennsylvania Avenue NW, running west, listed under two names: odd numbers left, even right.
  [1, 'Pennsylvania Ave NW', '1601', '1699', '1600', '1698', 'O', 'E', '20500', '20500', '-77.0300 38.8970, -77.0400 38.8970'],
  [1, 'Pennsylvania Ave', '1601', '1699', '1600', '1698', 'O', 'E', '20500', '20500', '-77.0300 38.8970, -77.0400 38.8970'],
  // Elm Street, numbered against the line's direction; no address points name it.
  [2, 'Elm St', null, null, '198', '100', null, 'E', null, '20001', '-77.0100 38.9000, -77.0100 38.9100'],
  // A Queens-style hyphenated range, and a numbered edge with no name.
  [3, 'Queens Blvd', '12-34', '12-98', null, null, 'E', null, '20002', null, '-77.0000 38.9000, -77.0010 38.9010'],
  [4, null, '1', '99', null, null, 'O', null, '20002', null, '-77.0000 38.9100, -77.0010 38.9110'],
  // Main Street: one name in two localities of the same ZIP code.
  [5, 'Main St', '1', '99', null, null, 'O', null, '20002', null, '-76.9800 38.9000, -76.9810 38.9000'],
]

const lit = (v: string | null): string => (v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`)

/** One county's ADDRFEAT zip, written as the Census Bureau ships it. */
async function writeAddrfeat(dir: string, vintage: string, county: string): Promise<string> {
  const name = `tl_${vintage}_${county}_addrfeat`
  const shpDir = join(dir, `${name}-files`)
  mkdirSync(shpDir, { recursive: true })
  const values = EDGES.map(([tlid, fullname, lf, lt, rf, rt, pl, pr, zl, zr, line]) =>
    `(${tlid}::BIGINT, ${lit(fullname)}, ${lit(lf)}, ${lit(lt)}, ${lit(rf)}, ${lit(rt)}, ${lit(pl)}, ${lit(pr)}, ${lit(zl)}, ${lit(zr)}, 'N', 'N', ST_GeomFromText('LINESTRING(${line})'))`).join(', ')
  await duckdbExec(`INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
COPY (SELECT * FROM (VALUES ${values}) t(TLID, FULLNAME, LFROMHN, LTOHN, RFROMHN, RTOHN, PARITYL, PARITYR, ZIPL, ZIPR, OFFSETL, OFFSETR, geom))
TO '${join(shpDir, `${name}.shp`)}' (FORMAT GDAL, DRIVER 'ESRI Shapefile');`)
  const zip = join(dir, `${name}.zip`)
  writeFileSync(zip, zipBytes(readdirSync(shpDir).map(file => ({ name: file, bytes: new Uint8Array(readFileSync(join(shpDir, file))) }))))
  return zip
}

/** (street_id, street_fold, postcode, number, lat, lon, duplicate) */
type Point = [number, string, string, string, number, number, boolean]

const POINTS: Point[] = [
  // Even side: 1650 where the range puts it; 1610 two kilometres off.
  [101, 'pennsylvania avenue northwest', '20500', '1650', 38.8970, -77.0351, false],
  [101, 'pennsylvania avenue northwest', '20500-0004', '1610', 38.9150, -77.0310, false],
  // Odd side: 1651 where it should be; a removed duplicate is not counted.
  [101, 'pennsylvania avenue northwest', '20500', '1651', 38.8971, -77.0351, false],
  [101, 'pennsylvania avenue northwest', '20500', '1651', 38.9500, -77.0351, true],
  // Main Street near edge 5, and its namesake across the ZIP code.
  [201, 'main street', '20002', '51', 38.9001, -76.9805, false],
  [202, 'main street', '20002', '9', 38.9300, -76.9500, false],
]

async function writeConflated(buildDir: string): Promise<void> {
  const out = conflatedFile(buildDir, 'US')
  mkdirSync(join(out, '..'), { recursive: true })
  const values = POINTS.map(([id, fold, pc, num, lat, lon, dup]) =>
    `(${id}::BIGINT, 'US', ${lit(pc)}, ${lit(fold)}, ${lit(num)}, ${lat}::DOUBLE, ${lon}::DOUBLE, ${dup})`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(street_id, country, postcode, street_fold, number, lat, lon, duplicate)) TO '${out}' (FORMAT parquet)`)
}

interface Joined { tlid: string, side: string, street: string, street_id: string | null, from_hn: string, to_hn: string, start_lng_e6: number, points: string, conflicts: string, conflict: boolean }

describe('staging and joining a county (#28)', () => {
  let root: string
  let report: TigerReport
  let rows: Joined[] = []

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-tiger-'))
    const zip = await writeAddrfeat(join(root, 'downloads'), '2026', '11001')
    await writeConflated(root)
    await stageTigerRanges({ buildDir: root, vintage: '2026', files: [{ county: '11001', path: zip }] })
    report = await joinTigerRanges(root)
    rows = []
    for await (const row of duckdbRows<Joined>(`SELECT tlid, side, street, CAST(street_id AS VARCHAR) AS street_id, from_hn, to_hn, start_lng_e6, points, conflicts, conflict FROM read_parquet('${rangesFile(root)}') ORDER BY tlid, side`))
      rows.push(row)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const range = (tlid: string, side: string): Joined | undefined => rows.find(r => String(r.tlid) === tlid && r.side === side)

  it('stages every numbered side and counts what it drops', () => {
    // 2 names × 2 sides of edge 1, one side each of edges 2 to 5.
    expect(report).toMatchObject({ vintage: '2026', counties: 1, sides: 8, staged: 6, dropped: { no_street: 1, non_numeric: 1, no_geometry: 0 } })
    expect(JSON.parse(readFileSync(tigerReportFile(root), 'utf8')).join).toEqual(report.join)
  })

  it('keeps each edge side once, under the name that joins', () => {
    expect(rows.map(r => `${r.tlid}${r.side}`)).toEqual(['1L', '1R', '2R', '5L'])
    expect(range('1', 'R')).toMatchObject({ street: 'Pennsylvania Ave NW', street_id: '101' })
    expect(range('1', 'L')!.street_id).toBe('101')
  })

  it('joins by match key and ZIP code, and to the nearest street where a name repeats', () => {
    expect(range('5', 'L')!.street_id).toBe('201')
    // No address point names Elm Street: staged, not joined, numbers in order.
    expect(range('2', 'R')).toMatchObject({ street_id: null, start_lng_e6: -77010000 })
    expect(Number(range('2', 'R')!.from_hn)).toBe(100)
    expect(Number(range('2', 'R')!.to_hn)).toBe(198)
  })

  it(`flags a range whose covered points lie more than ${CONFLICT_RADIUS_M} m from where it puts them`, () => {
    expect(range('1', 'R')).toMatchObject({ conflict: true })
    expect(Number(range('1', 'R')!.points)).toBe(2)
    expect(Number(range('1', 'R')!.conflicts)).toBe(1)
    expect(range('1', 'L')).toMatchObject({ conflict: false })
    expect(Number(range('1', 'L')!.points)).toBe(1)
  })

  it('reports the join rate and the conflicts', () => {
    expect(report.join).toMatchObject({ ranges: 4, joinable: 4, joined: 3, joinRate: 0.75, withPoints: 3, conflicted: 1, conflictRate: 0.3333 })
    expect(report.join!.conflatedSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses to join before staging, or without conflated US addresses', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'mapshq-tiger-empty-'))
    try {
      await expect(joinTigerRanges(empty)).rejects.toThrow('stage them first')
    }
    finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
