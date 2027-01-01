import type { RawRangeSide, StagedRange, TigerReport } from '../../app/Data/TigerRanges'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshDatabase } from '@stacksjs/testing/database'
import { tigerSourceRelease } from '../../app/Data/TigerRelease'
import { tier2InputFile } from '../../app/Data/Clustering'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { codesInListing, codesOfStates, tigerCacheDir, tigerFileName, tigerLayerDir } from '../../app/Data/sources/tiger'
import { downloadTigerLayer } from '../../app/Data/TigerDownload'
import { CONFLICT_RADIUS_M, currentTigerRanges, joinRangesSql, joinTigerRanges, rangeParity, rangesFile, stagedRangesFile, stageRangeSide, stageTigerRanges, streetParts, tigerReportFile, usStreetMatcher } from '../../app/Data/TigerRanges'
import { resolveHouseNumber } from '../../app/Search/resolveHouseNumber'
import { buildAddressStore, groupStagedRows, stagedRowsSql } from '../../app/Search/tier2/build'
import { MAX_NUMERIC_HOUSE_NUMBER, parseHouseNumber, scanHouseNumber } from '../../app/Search/tier2/codec'
import { openStoreFile } from '../../app/Search/tier2/reader'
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
    expect(tigerFileName('2026', 'ZCTA520', 'us')).toBe('tl_2026_us_zcta520.zip')
    expect(() => tigerFileName('2026', 'ZCTA520', '25')).toThrow('country')
    expect(codesInListing('<a href="tl_2026_us_zcta520.zip">', '2026', 'ZCTA520')).toEqual(['us'])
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
      return new Response(`PK\x03\x04 zip of ${url.split('/').pop()}`)
    }) as unknown as typeof fetch
    try {
      writeFileSync(join(dir, 'tl_2026_11001_addrfeat.zip'), 'PK\x03\x04 kept')
      await expect(downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['DC', 'md'], dir, fetch: fetchStub, concurrency: 1 })).rejects.toThrow('503')
      expect(existsSync(join(dir, 'tl_2026_24033_addrfeat.zip.part'))).toBe(false)
      expect(asked.some(u => u.includes('_11001_'))).toBe(false)

      const progress: number[] = []
      const result = await downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['DC', 'MD'], dir, fetch: fetchStub, onProgress: done => progress.push(done) })
      expect(result.files.map(f => f.code)).toEqual(['11001', '24031', '24033'])
      expect(result.fetched).toBe(1)
      expect(progress).toEqual([2, 3])
      expect(readFileSync(join(dir, 'tl_2026_11001_addrfeat.zip'), 'utf8')).toBe('PK\x03\x04 kept')
      expect(readFileSync(join(dir, 'tl_2026_24033_addrfeat.zip'), 'utf8')).toBe('PK\x03\x04 zip of tl_2026_24033_addrfeat.zip')
      expect(asked.filter(u => u.includes('_01001_'))).toEqual([])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('takes the year before for a file the server lists and refuses, never the page it sends instead', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-tiger-dl-'))
    const asked: string[] = []
    let refuseOlder = false
    const fetchStub = (async (url: string) => {
      asked.push(url.split('/').pop()!)
      if (url.endsWith('/ADDRFEAT/')) return new Response(listing)
      if (url.includes('tl_2026_24033') || (refuseOlder && url.includes('tl_2025'))) return new Response('<html><title>Request Rejected</title></html>')
      if (url.includes('tl_2026_24031') && asked.filter(name => name.includes('24031')).length === 1) return new Response('<html>busy</html>')
      return new Response(`PK\x03\x04 zip of ${url.split('/').pop()}`)
    }) as unknown as typeof fetch
    const download = () => downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['MD'], dir, fetch: fetchStub, retryMs: 0 })
    try {
      // What a build before this check left behind is not taken for the file.
      writeFileSync(join(dir, 'tl_2026_24033_addrfeat.zip'), '<html><title>Request Rejected</title></html>')
      refuseOlder = true
      await expect(download()).rejects.toThrow('no ADDRFEAT zip for 24033, nor one of 2025')
      refuseOlder = false
      const result = await download()
      expect(result.older).toEqual([{ code: '24033', vintage: '2025' }])
      expect(result.files).toEqual([
        { code: '24031', path: join(dir, 'tl_2026_24031_addrfeat.zip'), vintage: '2026' },
        { code: '24033', path: join(dir, 'tl_2025_24033_addrfeat.zip'), vintage: '2025' },
      ])
      expect(readFileSync(result.files[1]!.path, 'utf8')).toBe('PK\x03\x04 zip of tl_2025_24033_addrfeat.zip')
      expect(existsSync(join(dir, 'tl_2026_24033_addrfeat.zip'))).toBe(false)
      expect(existsSync(join(dir, 'tl_2026_24033_addrfeat.zip.part'))).toBe(false)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('asks the server once for a file, and reads our own copy after that', async () => {
    const copies = new Map<string, string>()
    const kept = (vintage: string, file: string) => ({
      fetch: async (local: string) => {
        if (!copies.has(`${vintage}/${file}`)) return false
        writeFileSync(local, copies.get(`${vintage}/${file}`)!)
        return true
      },
      keep: async (local: string) => { copies.set(`${vintage}/${file}`, readFileSync(local, 'utf8')) },
    })
    const asked: string[] = []
    let up = true
    const fetchStub = (async (url: string) => {
      asked.push(url.split('/').pop()!)
      if (!up) return new Response('', { status: 500 })
      return new Response(url.endsWith('/ADDRFEAT/') ? listing : url.includes('tl_2026_24033') ? '<html>refused</html>' : `PK\x03\x04 zip of ${url.split('/').pop()}`)
    }) as unknown as typeof fetch
    const dirs = [1, 2].map(() => mkdtempSync(join(tmpdir(), 'mapshq-tiger-dl-')))
    try {
      const first = await downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['DC', 'MD'], dir: dirs[0]!, fetch: fetchStub, retryMs: 0, kept })
      expect(first.fetched).toBe(3)
      expect([...copies.keys()].sort()).toEqual(['2025/tl_2025_24033_addrfeat.zip', '2026/addrfeat.html', '2026/tl_2026_11001_addrfeat.zip', '2026/tl_2026_24031_addrfeat.zip'])
      // Another machine, while the server is down.
      up = false
      asked.length = 0
      const second = await downloadTigerLayer({ vintage: '2026', layer: 'ADDRFEAT', states: ['DC'], dir: dirs[1]!, fetch: fetchStub, kept })
      expect(second).toMatchObject({ fetched: 0, files: [{ code: '11001' }] })
      expect(readFileSync(second.files[0]!.path, 'utf8')).toBe('PK\x03\x04 zip of tl_2026_11001_addrfeat.zip')
      expect(asked).toEqual([''])
    }
    finally {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('leaves the server alone for as long as it asks when there were too many requests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-tiger-dl-'))
    const now = Date.now
    let clock = now()
    const waits: number[] = []
    let refusals = 2
    const fetchStub = (async (url: string) => {
      if (url.endsWith('/ADDRFEAT/')) return new Response(listing)
      if (refusals-- > 0) return new Response('', { status: 429, headers: refusals ? { 'retry-after': '7' } : {} })
      return new Response('PK\x03\x04 zip')
    }) as unknown as typeof fetch
    const sleep = async (ms: number): Promise<void> => { waits.push(ms); clock += ms }
    Date.now = () => clock
    try {
      const options = { vintage: '2026', layer: 'ADDRFEAT' as const, states: ['DC'], dir, fetch: fetchStub, sleep, kept: () => null }
      expect((await downloadTigerLayer(options)).fetched).toBe(1)
      expect(waits).toEqual([7_000, 120_000])
      rmSync(join(dir, 'tl_2026_11001_addrfeat.zip'))
      refusals = Number.POSITIVE_INFINITY
      await expect(downloadTigerLayer({ ...options, fetch: (async (url: string) => url.endsWith('/ADDRFEAT/') ? new Response(listing) : new Response('', { status: 429, headers: { 'retry-after': '86400' } })) as unknown as typeof fetch })).rejects.toThrow('429')
      expect(waits).toHaveLength(2)
    }
    finally {
      Date.now = now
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
    expect(stageRangeSide(raw({}), '11001', matchKey)).toMatchObject({ prefix: '' })
    // Numbers in two parts run over the second (#493), whichever end comes first.
    expect(stageRangeSide(raw({ from_hn: '94-498', to_hn: '94-432' }), '15003', matchKey)).toMatchObject({ prefix: '94-', from_hn: 432, to_hn: 498, start_lng_e6: -77010000 })
    expect(stageRangeSide(raw({ from_hn: '89-01', to_hn: '89-99', parity: 'O' }), '36081', matchKey)).toMatchObject({ prefix: '89-', from_hn: 1, to_hn: 99, parity: 'odd' })
    // The street of numbers that cannot be counted, without a range.
    expect(stageRangeSide(raw({ from_hn: '12-34', to_hn: '13-98' }), '36081', matchKey)).toMatchObject({ prefix: '', from_hn: 0, to_hn: 0, zip: '20500' })
    expect(stageRangeSide(raw({ from_hn: '12-34', to_hn: '98' }), '36081', matchKey)).toMatchObject({ from_hn: 0, to_hn: 0 })
    expect(stageRangeSide(raw({ from_hn: '100A' }), '11001', matchKey)).toMatchObject({ from_hn: 0, to_hn: 0 })
    expect(stageRangeSide(raw({ street: null }), '11001', matchKey)).toBe('no_street')
    expect(stageRangeSide(raw({ street: '  ' }), '11001', matchKey)).toBe('no_street')
    expect(stageRangeSide(raw({ end_lat: null }), '11001', matchKey)).toBe('no_geometry')
    // One of these stopped the US build of 2026-12-16.2 at its address store.
    expect(stageRangeSide(raw({ from_hn: '1711486301', to_hn: '1711486399' }), '11001', matchKey)).toBe('too_large')
    expect(stageRangeSide(raw({ to_hn: '1711486399' }), '11001', matchKey)).toBe('too_large')
    expect(stageRangeSide(raw({ from_hn: '000000000100' }), '11001', matchKey)).toMatchObject({ from_hn: 100 })
    expect(stageRangeSide(raw({ zip: '2050' }), '11001', matchKey)).toMatchObject({ zip: null })
    expect(stageRangeSide(raw({ offset_flag: 'Y' }), '11001', matchKey)).toMatchObject({ offset: true })
  })

  it('takes exactly the numbers the address store keeps as numbers', () => {
    expect(parseHouseNumber(String(MAX_NUMERIC_HOUSE_NUMBER))).toEqual({ number: MAX_NUMERIC_HOUSE_NUMBER, suffix: '' })
    expect(parseHouseNumber(String(MAX_NUMERIC_HOUSE_NUMBER + 1)).number).toBe(0)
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
  // A range of numbers in two parts, as in Queens, one that cannot be counted, and a numbered edge with no name.
  [3, 'Queens Blvd', '12-34', '12-98', null, null, 'E', null, '20002', null, '-77.0000 38.9000, -77.0010 38.9010'],
  [24, 'Queens Blvd', '12-A', '12-Z', null, null, 'E', null, '20002', null, '-77.0010 38.9010, -77.0020 38.9020'],
  [4, null, '1', '99', null, null, 'O', null, '20002', null, '-77.0000 38.9100, -77.0010 38.9110'],
  // Main Street: one name in two localities of the same ZIP code.
  [5, 'Main St', '1', '99', null, null, 'O', null, '20002', null, '-76.9800 38.9000, -76.9810 38.9000'],
  // Oak Street: a block between its known points, one past them, one too long to interpolate along, and a side no point is on.
  [6, 'Oak St', null, null, '120', '138', null, 'E', null, '20003', '-76.9002 38.9000, -76.9008 38.9000'],
  [7, 'Oak St', '201', '299', '200', '298', 'O', 'E', '20003', '20003', '-76.9010 38.9000, -76.9030 38.9000'],
  [8, 'Oak St', null, null, '300', '398', null, 'E', null, '20003', '-76.9030 38.9000, -76.9100 38.9000'],
  // Birch Road's only point carries no ZIP code; the one Cedar Lane there is lies a kilometre off, in another.
  [9, 'Birch Rd', null, null, '2', '40', null, 'E', null, '20004', '-76.9500 38.9000, -76.9510 38.9000'],
  [10, 'Cedar Ln', null, null, '2', '40', null, 'E', null, '20005', '-76.9600 38.9000, -76.9610 38.9000'],
  // The register writes a compass word the Census lacks, and the other way round; and South Fir is not North Fir.
  [11, 'Timpview Dr', null, null, '2', '40', null, 'E', null, '20007', '-76.9700 38.9000, -76.9710 38.9000'],
  [12, 'W Old Potash Hwy', null, null, '2', '40', null, 'E', null, '20007', '-76.9800 38.9200, -76.9810 38.9200'],
  // One 4th Street in the register, two in the Census: both have a 2 to 40, only one an 80 to 98.
  [14, 'E 4th St', null, null, '2', '40', null, 'E', null, '20007', '-76.9900 38.9300, -76.9890 38.9300'],
  [15, 'W 4th St', null, null, '2', '40', null, 'E', null, '20007', '-76.9910 38.9300, -76.9920 38.9300'],
  [16, 'W 4th St', null, null, '80', '98', null, 'E', null, '20007', '-76.9920 38.9300, -76.9930 38.9300'],
  // Blocks of 485 metres: two points confirm Pine Road's, only one Spruce Road's. One of Willow Street's five points is off.
  [17, 'Pine Rd', null, null, '100', '298', null, 'E', null, '20008', '-76.8800 38.9400, -76.8744 38.9400'],
  [18, 'Spruce Rd', null, null, '100', '298', null, 'E', null, '20008', '-76.8800 38.9500, -76.8744 38.9500'],
  [19, 'Willow St', null, null, '2', '98', null, 'E', null, '20008', '-76.8800 38.9600, -76.8772 38.9600'],
  [20, 'Mc Cann Xing', null, null, '2', '40', null, 'E', null, '20009', '-76.8800 38.9700, -76.8810 38.9700'],
  [21, 'N Cll Seis', null, null, '2', '40', null, 'E', null, '20009', '-76.8800 38.9800, -76.8810 38.9800'],
  // Two of the numbers there fit Tombstone Canyon, one Red Tail Drive.
  [22, 'Tombstone Canyon Rd', null, null, '2', '40', null, 'E', null, '20009', '-76.8800 38.9900, -76.8810 38.9900'],
  [23, 'Red Tail Rd', null, null, '2', '40', null, 'E', null, '20009', '-76.8800 38.9950, -76.8810 38.9950'],
  // A side with two ranges, each of another street: the edge goes by both names.
  [25, 'Lake Rd', '501', '599', null, null, 'O', null, '20010', null, '-76.8000 38.9000, -76.8010 38.9000'],
  [25, 'County Rd 7', '501', '599', null, null, 'O', null, '20010', null, '-76.8000 38.9000, -76.8010 38.9000'],
  [25, 'Lake Rd', '7401', '7499', null, null, 'O', null, '20010', null, '-76.8000 38.9000, -76.8010 38.9000'],
  [13, 'S Fir St', null, null, '2', '40', null, 'E', null, '20007', '-76.9900 38.9200, -76.9910 38.9200'],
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

/** (street_id, street as written, postcode, number, lat, lon) */
type Point = [number, string, string, string, number, number]

const POINTS: Point[] = [
  // Even side: 1650 where the range puts it; 1610 two kilometres off.
  [101, 'Pennsylvania Avenue NW', '20500', '1650', 38.8970, -77.0351],
  [101, 'Pennsylvania Avenue NW', '20500-0004', '1610', 38.9150, -77.0310],
  // Odd side: 1651 where it should be.
  [101, 'Pennsylvania Avenue NW', '20500', '1651', 38.8971, -77.0351],
  // Main Street near edge 5, and its namesake across the ZIP code.
  [201, 'Main Street', '20002', '51', 38.9001, -76.9805],
  [202, 'Main Street', '20002', '9', 38.9300, -76.9500],
  // A house of edge 3, and one whose whole number only looks like one of it.
  [203, 'Queens Boulevard', '20002', '12-34', 38.9001, -77.0000],
  [203, 'Queens Boulevard', '20002', '70', 38.9100, -77.0000],
  [301, 'Oak Street', '20003', '100', 38.9001, -76.9000],
  [301, 'Oak Street', '20003', '140', 38.9001, -76.9009],
  [401, 'Birch Road', '', '20', 38.9001, -76.9505],
  [501, 'Cedar Lane', '20006', '20', 38.9100, -76.9605],
  [601, 'North Timpview Drive', '20007', '20', 38.9001, -76.9705],
  [602, 'Old Potash Highway', '20007', '20', 38.9201, -76.9805],
  [603, 'North Fir Street', '20007', '20', 38.9201, -76.9905],
  [701, 'Pine Road', '20008', '150', 38.9401, -76.878586],
  [701, 'Pine Road', '20008', '250', 38.9401, -76.875758],
  [702, 'Spruce Road', '20008', '200', 38.9501, -76.877172],
  ...([[30, 0], [40, 0], [50, 0], [60, 0], [70, 0.002]] as const).map(([n, off]): Point => [703, 'Willow Street', '20008', String(n), 38.9601 + off, -76.88 + (n - 2) / 96 * 0.0028]),
  [801, 'McCann Crossing', '20009', '20', 38.9701, -76.8805],
  [802, 'North Calle Seis', '20009', '20', 38.9801, -76.8805],
  [803, 'Tombstone Canyon', '20009', '10', 38.9901, -76.8802],
  [803, 'Tombstone Canyon', '20009', '20', 38.9901, -76.8805],
  [804, 'Red Tail Drive', '20009', '20', 38.9951, -76.8805],
  [604, '4th Street', '20007', '51', 38.9301, -76.9910],
  [901, 'Lake Road', '20010', '2', 38.9001, -76.7990],
]

async function writeAddresses(buildDir: string): Promise<void> {
  const out = tier2InputFile(buildDir, 'US')
  mkdirSync(join(out, '..'), { recursive: true })
  const values = POINTS.map(([id, street, pc, num, lat, lon]) =>
    `(${id}::BIGINT, ${lit(num)}, NULL::VARCHAR, ${lit(pc)}, ${Math.round(lat * 1e6)}::INTEGER, ${Math.round(lon * 1e6)}::INTEGER, 'rooftop', 'overture-us', NULL::INTEGER, NULL::VARCHAR, NULL::INTEGER, NULL::INTEGER, ${lit(street)})`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(street_id, house_number, unit, postcode, lat_e6, lng_e6, placement, source, range_end, range_parity, range_end_lat_e6, range_end_lng_e6, street)) TO '${out}' (FORMAT parquet)`)
}

interface Joined { tlid: string, side: string, street: string, street_id: string | null, from_hn: string, to_hn: string, start_lng_e6: number, points: string, conflicts: string, conflict: boolean, served: boolean }

describe('staging and joining a county (#28)', () => {
  let root: string
  let report: TigerReport
  let rows: Joined[] = []

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-tiger-'))
    const zip = await writeAddrfeat(join(root, 'downloads'), '2026', '11001')
    await writeAddresses(root)
    await stageTigerRanges({ buildDir: root, vintage: '2026', files: [{ county: '11001', path: zip }] })
    report = await joinTigerRanges(root)
    rows = []
    for await (const row of duckdbRows<Joined>(`SELECT tlid, side, street, CAST(street_id AS VARCHAR) AS street_id, from_hn, to_hn, start_lng_e6, points, conflicts, conflict, served FROM read_parquet('${rangesFile(root)}') ORDER BY tlid, side, part`))
      rows.push(row)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const range = (tlid: string, side: string): Joined | undefined => rows.find(r => String(r.tlid) === tlid && r.side === side)

  it('stages every numbered side and counts what it drops', () => {
    // 2 names × 2 sides of edge 1, one side each of edges 2 to 6 and 8 to 24, both of edge 7, and three rows of edge 25.
    expect(report).toMatchObject({ vintage: '2026', counties: 1, sides: 31, staged: 30, uncounted: 1, dropped: { no_street: 1, too_large: 0, no_geometry: 0 } })
    expect(JSON.parse(readFileSync(tigerReportFile(root), 'utf8')).join).toEqual(report.join)
  })

  it('keeps each edge side once, under the name that joins', () => {
    expect(rows.map(r => `${r.tlid}${r.side}`)).toEqual(['1L', '1R', '10R', '11R', '12R', '13R', '14R', '15R', '16R', '17R', '18R', '19R', '2R', '20R', '21R', '22R', '23R', '25L', '25L', '3L', '5L', '6R', '7L', '7R', '8R', '9R'])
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

  it('keeps every range of a side, once whatever its names (#494)', () => {
    expect(rows.filter(r => String(r.tlid) === '25').map(r => [Number(r.from_hn), Number(r.to_hn), r.street, r.street_id, r.served])).toEqual([[501, 599, 'Lake Rd', '901', true], [7401, 7499, 'Lake Rd', '901', true]])
  })

  it('finds a street whose points have no ZIP code by its place, and never one further off', () => {
    expect(range('9', 'R')).toMatchObject({ street: 'Birch Rd', street_id: '401', conflict: false, served: true })
    expect(range('10', 'R')).toMatchObject({ street_id: null, served: false })
    expect(report.join!.byPlace).toEqual({ joined: 8, withPoints: 5, conflicted: 0 })
  })

  it('reads the official short forms, and names whose spaces fall elsewhere', () => {
    expect(range('20', 'R')).toMatchObject({ street: 'Mc Cann Xing', street_id: '801', served: true })
    expect(range('21', 'R')).toMatchObject({ street: 'N Cll Seis', street_id: '802', served: true })
    const key = usStreetMatcher()
    for (const [short, long] of [['Laurel Crst', 'Laurel Crest'], ['Windy Pt', 'Windy Point'], ['S 69th Plz', 'South 69th Plaza'], ['Kennedy Hts N', 'Kennedy Heights North'], ['Pso Las Palmas', 'Paseo Las Palmas']] as const)
      expect(key(short)).toBe(key(long))
    // What Alameda County writes, and the Census does not (#349).
    for (const [short, long] of [['Mission Bl', 'Mission Blvd'], ['Santa Clara Bl S', 'Santa Clara Boulevard South'], ['Oak Wy', 'Oak Way'], ['Heron Lp', 'Heron Loop'], ['Bay Pw', 'Bay Parkway'], ['Elm Wk', 'Elm Walk']] as const)
      expect(key(short)).toBe(key(long))
    expect(key('Co Rd Lp')).toBe('county rd lp')
    expect(key('Wy Rd')).toBe('wy rd')
    // Only where the type stands, and never the whole name.
    expect(key('Pt Reyes Rd')).toBe('pt reyes rd')
    expect(key('Via')).toBe('via')
  })

  it('takes a street of another type only where its numbers fit', () => {
    expect(range('22', 'R')).toMatchObject({ street: 'Tombstone Canyon Rd', street_id: '803', served: true })
    expect(range('23', 'R')!.street_id).toBeNull()
  })

  it('takes a street whose name only one side gives a compass word, never one with another', () => {
    expect(range('11', 'R')).toMatchObject({ street: 'Timpview Dr', street_id: '601', conflict: false })
    expect(range('12', 'R')).toMatchObject({ street: 'W Old Potash Hwy', street_id: '602', conflict: false })
    expect(range('13', 'R')!.street_id).toBeNull()
    expect(['14', '15', '16'].map(id => [range(id, 'R')!.street_id, range(id, 'R')!.served])).toEqual([['604', false], ['604', false], ['604', true]])
    const types = new Set(['st', 'dr', 'ave'])
    const parts = (key: string): [string, string] => {
      const { name, compass } = streetParts(key, types)
      return [name, compass]
    }
    expect(['n timpview dr', 'timpview dr n', 'n broadway', 'main st nw', 'e 15 st s', 'county rd c2 w', 'cedar and pine st'].map(parts))
      .toEqual([['timpviewdr', 'n'], ['timpviewdr', 'n'], ['broadway', 'n'], ['mainst', 'nw'], ['15st', 'e s'], ['countyrdc2', 'w'], ['cedarpinest', '']])
    // A compass word that is the name stays: North Street, Avenue E, County Road E, and 400 South in Utah.
    expect(['n st', 'northern ave', 'ave e', 'county rd e', 'county rd e w', '400 s', 'e 400 s'].map(parts))
      .toEqual([['nst', ''], ['northernave', ''], ['avee', ''], ['countyrde', ''], ['countyrde', 'w'], ['400s', ''], ['400s', 'e']])
  })

  it('looks each range\'s street up, instead of comparing it with every street of the country', async () => {
    // The whole United States are some 40 million ranges and 5 million streets:
    // a join DuckDB cannot hash is a day's work there, and not seen on one county.
    const matches = join(root, 'matches.ndjson')
    writeFileSync(matches, `${JSON.stringify({ street: 'Main Street', street_match: 'main st' })}\n`)
    const undirected = join(root, 'undirected.ndjson')
    writeFileSync(undirected, `${JSON.stringify({ street_match: 'main st', name: 'mainst', bare: 'main', compass: '', gives: ['any main'], asks: 'only main' })}\n`)
    const statements = joinRangesSql({ staged: stagedRangesFile(root), addresses: tier2InputFile(root, 'US'), matches, undirected, out: join(root, 'unused.parquet'), maxGapMeters: 200 }).split(/;\n/)
    for (const table of ['by_zip', 'found', 'fitted', 'by_looser', 'twice']) {
      const at = statements.findIndex(s => s.includes(`CREATE TEMP TABLE ${table} AS`))
      expect(at).toBeGreaterThan(0)
      const plan = join(root, `plan-${table}.json`)
      await duckdbExec(`${statements.slice(0, at).join(';\n')}; PRAGMA enable_profiling = 'json'; SET profiling_output = '${plan}'; ${statements[at]};`)
      const text = readFileSync(plan, 'utf8')
      expect(text).toContain('HASH_JOIN')
      expect(text).not.toMatch(/NL_JOIN|NESTED_LOOP|CROSS_PRODUCT/)
    }
  })

  it(`flags a range whose covered points lie more than ${CONFLICT_RADIUS_M} m from where it puts them`, () => {
    expect(range('1', 'R')).toMatchObject({ conflict: true })
    expect(Number(range('1', 'R')!.points)).toBe(2)
    expect(Number(range('1', 'R')!.conflicts)).toBe(1)
    expect(range('1', 'L')).toMatchObject({ conflict: false })
    expect(Number(range('1', 'L')!.points)).toBe(1)
  })

  it('serves the ranges that place numbers the points leave open', () => {
    // Oak Street 200 to 298 lies past its last point, and no point is on its odd side.
    expect(range('7', 'R')!.served).toBe(true)
    expect(range('7', 'L')!.served).toBe(true)
    // 120 to 138 sits between 100 and 140: the points place it better.
    expect(range('6', 'R')!.served).toBe(false)
    // Interpolation refuses a block of 600 m, a conflict is not served, and a range without a street has nowhere to go.
    expect(range('8', 'R')!.served).toBe(false)
    expect(range('1', 'R')!.served).toBe(false)
    expect(range('2', 'R')!.served).toBe(false)
    expect(range('5', 'L')!.served).toBe(true)
  })

  it('places a number from a served range in the address store, without counting it as an address', async () => {
    const { manifest, path } = await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(tier2InputFile(root, 'US'), rangesFile(root)))), { outDir: join(root, 'tier2'), shard: 'us', verify: true })
    expect(manifest).toMatchObject({ streets: 19, addresses: POINTS.length, ranges: 16 })
    const store = openStoreFile(path)
    try {
      const { hn } = store.db.query('SELECT hn FROM street WHERE id = 301').get() as { hn: Uint8Array }
      const resolve = (houseNumber: string) => resolveHouseNumber({ match: scanHouseNumber(hn, houseNumber, store.sources), houseNumber, street: { lat: 38.9001, lng: -76.90045 }, streetBbox: [-76.9009, 38.9001, -76.9, 38.9001], maxInterpolationGapMeters: 300 })
      const beyond = resolve('249')
      expect(beyond).toMatchObject({ confidence: 'interpolated', accuracy: 'range', numberHit: 'interpolated', sources: ['tiger-us'] })
      // Halfway along the block, outside the box of the known points.
      expect(beyond.location!.lng).toBeCloseTo(-76.90198, 4)
      expect(beyond.location!.lat).toBeCloseTo(38.9, 4)
      // The first number of a range is placed, never called exact.
      expect(resolve('200')).toMatchObject({ confidence: 'interpolated', accuracy: 'range' })
      expect(resolve('120')).toMatchObject({ accuracy: 'interpolated', sources: ['overture-us'] })
      expect(resolve('350')).toMatchObject({ confidence: 'street' })

      // A number in two parts lies on the block whose numbers begin as it does (#493).
      const queens = (store.db.query('SELECT hn FROM street WHERE id = 203').get() as { hn: Uint8Array }).hn
      const inTwo = (houseNumber: string) => resolveHouseNumber({ match: scanHouseNumber(queens, houseNumber, store.sources), houseNumber, street: { lat: 38.9001, lng: -77 }, maxInterpolationGapMeters: 300 })
      const half = inTwo('12-66')
      expect(half).toMatchObject({ confidence: 'interpolated', accuracy: 'range', houseNumber: '12-66', sources: ['tiger-us'] })
      expect(half.location!.lat).toBeCloseTo(38.9005, 4)
      expect(half.location!.lng).toBeCloseTo(-77.0005, 4)
      expect(inTwo('12-34')).toMatchObject({ confidence: 'rooftop' })
      for (const other of ['66', '12-67', '13-66', '12-100'])
        expect(inTwo(other).accuracy).not.toBe('range')
    }
    finally {
      store.close()
    }
  })

  it('serves a long block its points confirm in pieces, and one with a stray point', async () => {
    expect(range('17', 'R')).toMatchObject({ served: true, conflict: false })
    expect(range('18', 'R')).toMatchObject({ served: false, conflict: false })
    expect(range('19', 'R')).toMatchObject({ served: true, conflict: true })
    const pieces: Array<{ house_number: string, range_end: number, lng_e6: number, range_end_lng_e6: number }> = []
    for await (const row of duckdbRows<typeof pieces[number] & { street_id: string, placement: string }>(stagedRowsSql(tier2InputFile(root, 'US'), rangesFile(root)))) {
      if (row.street_id === '701' && row.placement === 'range') pieces.push(row)
    }
    // Every even number from 100 to 298 once, half of them in each piece, where the whole block puts them.
    expect(pieces.map(p => [Number(p.house_number), Number(p.range_end)]).sort((a, b) => a[0]! - b[0]!)).toEqual([[100, 198], [200, 298]])
    const second = pieces.find(p => p.house_number === '200')!
    expect(Number(second.lng_e6)).toBeCloseTo((-76.88 + 100 / 198 * 0.0056) * 1e6, -1)
    expect(Number(second.range_end_lng_e6)).toBe(-76874400)
  })

  it('keeps ranges made from the same inputs, and redoes what changed', async () => {
    expect(await currentTigerRanges(root, '2026')).toMatchObject({ staged: true, joined: true })
    expect(await currentTigerRanges(root, '2027')).toMatchObject({ staged: false, joined: false })
    const file = tigerReportFile(root)
    const kept = readFileSync(file, 'utf8')
    try {
      writeFileSync(file, JSON.stringify({ ...report, states: ['DC'] }))
      expect(await currentTigerRanges(root, '2026')).toMatchObject({ staged: false, joined: false })
      writeFileSync(file, JSON.stringify({ ...report, join: { ...report.join, addressesSha256: 'other' } }))
      expect(await currentTigerRanges(root, '2026')).toMatchObject({ staged: true, joined: false })
    }
    finally {
      writeFileSync(file, kept)
    }
  })

  it('reports the join rate and the conflicts', () => {
    expect(report.join).toMatchObject({ ranges: 26, joinable: 26, joined: 22, joinRate: 0.8462, withPoints: 13, conflicted: 2, conflictRate: 0.1538, served: 15 })
    expect(report.join!.addressesSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses to join before staging, or without clustered US addresses', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'mapshq-tiger-empty-'))
    try {
      await expect(joinTigerRanges(empty)).rejects.toThrow('stage them first')
    }
    finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
