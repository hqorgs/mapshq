import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { prepareUsNad, US_NAD_COLUMNS, US_NAD_DOWNLOAD_URL, US_NAD_FILE, US_NAD_METADATA_URL, usNadCompileDate, usNadReleaseUrl } from '../../app/Data/sources/us-nad'
import { quoteSql, stageCountry, stagedFile } from '../../app/Data/Staging'
import { zipBytes } from '../fixtures/ip'

setDefaultTimeout(60_000)

function nadRow(fields: Partial<Record<typeof US_NAD_COLUMNS[number], string>>): string {
  return US_NAD_COLUMNS.map((col) => {
    const val = fields[col] ?? ''
    return /[",]/.test(val) ? `"${val.replaceAll('"', '""')}"` : val
  }).join(',')
}

const SAMPLE_NAD_CSV = [
  US_NAD_COLUMNS.join(','),
  nadRow({
    OID_: '1',
    UUID: 'nad-uuid-1',
    State: 'MA',
    County: 'Suffolk',
    Inc_Muni: 'Boston',
    Post_City: 'Not stated',
    Zip_Code: '02118',
    St_PreDir: 'W',
    St_Name: 'Concord',
    St_PosTyp: 'St',
    Add_Number: '120',
    Unit: 'Apt 3B',
    Placement: 'Structure - Rooftop',
    DateUpdate: '2026-01-10',
    Latitude: '42.3401',
    Longitude: '-71.0742',
  }),
  nadRow({
    OID_: '2',
    UUID: 'nad-uuid-2',
    State: 'TX',
    County: 'Travis',
    Inc_Muni: 'Austin',
    Post_City: 'Austin',
    Zip_Code: '78701',
    St_Name: 'Congress',
    St_PosTyp: 'Ave',
    Add_Number: '301',
    Placement: 'Site',
    DateUpdate: '2026-01-10',
    Latitude: '30.2654',
    Longitude: '-97.7431',
  }),
  nadRow({
    OID_: '3',
    UUID: 'nad-uuid-3',
    State: 'WA',
    County: 'King',
    Inc_Muni: 'Seattle',
    Post_City: 'Seattle',
    Zip_Code: '98101',
    St_Name: 'Pine',
    St_PosTyp: 'St',
    Add_Number: '500',
    Placement: 'Structure - Entrance',
    Expire: '2027-06-30',
    DateUpdate: '2026-01-10',
    Latitude: '47.6119',
    Longitude: '-122.3365',
  }),
  nadRow({
    OID_: '4',
    UUID: 'nad-uuid-4',
    State: 'MA',
    County: 'Suffolk',
    Inc_Muni: 'Boston',
    Post_City: 'Boston',
    Zip_Code: '02118',
    St_Name: 'Old',
    St_PosTyp: 'Ln',
    Add_Number: '9',
    Placement: 'Structure - Rooftop',
    DateUpdate: '2025-05-01',
    Lifecycle: 'Retired',
    Latitude: '42.3410',
    Longitude: '-71.0750',
  }),
  nadRow({
    OID_: '5',
    UUID: 'nad-uuid-5',
    State: 'WA',
    County: 'King',
    Inc_Muni: 'Seattle',
    Post_City: 'Seattle',
    // Seven digits: the ZIP code is the first five (#407).
    Zip_Code: '9810104',
    St_Name: 'Pine',
    St_PosTyp: 'St',
    Add_Number: '502',
    AddNum_Suf: '1/2',
    Placement: 'Property Access',
    DateUpdate: '2026-01-10',
    Latitude: '47.6120',
    Longitude: '-122.3366',
  }),
].join('\n')

let root: string

describe('USDOT NAD direct ingest (#23)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-us-nad-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('registers the us-nad mapping for nad-us', () => {
    expect(mappingForSource({ slug: 'nad-us', provider: 'nad' })?.name).toBe('us-nad')
    expect(usNadReleaseUrl('2026-09-30')).toBe(US_NAD_DOWNLOAD_URL)
  })

  it('reads the compile date from the dataset description', () => {
    expect(usNadCompileDate('The Address Points from National Address Database dataset was compiled on September 30, 2026 by the US Department of Transportation.')).toBe('2026-09-30')
    expect(usNadCompileDate('compiled on March 1, 2027')).toBe('2027-03-01')
    expect(usNadCompileDate('no date here')).toBeNull()
  })

  it('names the columns a changed NAD schema no longer has', async () => {
    const csv = SAMPLE_NAD_CSV.replace(/^OID_,UUID,/, 'OID_,NAD_UUID,')
    const file = join(root, 'renamed.csv')
    await Bun.write(file, csv)
    await expect(prepareUsNad({ version: '2026-09-30', dir: join(root, 'src', 'renamed'), localPath: file })).rejects.toThrow('USDOT NAD 2026-09-30 has no UUID column; its schema has changed')
  })

  it('refuses to stage a compile the dataset no longer holds', async () => {
    const metadata = (async (url: string) => url === US_NAD_METADATA_URL
      ? Response.json({ description: 'was compiled on December 31, 2026 by the US Department of Transportation' })
      : new Response('unexpected download', { status: 500 })) as unknown as typeof fetch
    await expect(prepareUsNad({ version: '2026-09-30', dir: join(root, 'src', 'stale'), fetch: metadata })).rejects.toThrow('now holds the 2026-12-31 compile, not 2026-09-30; set MAPS_US_NAD_VERSION=2026-12-31')
  })

  it('takes the first column that names a city: neither "Unincorporated" nor "Not stated" does (#236)', async () => {
    const row = (OID_: string, fields: Parameters<typeof nadRow>[0]): string => nadRow({ OID_, UUID: `city-${OID_}`, State: 'NY', Zip_Code: '11367', St_Name: 'Main', St_PosTyp: 'Street', Add_Number: OID_, Latitude: '40.7300', Longitude: '-73.8240', ...fields })
    const csv = join(root, 'cities.csv')
    await Bun.write(csv, [
      US_NAD_COLUMNS.join(','),
      row('1', { Inc_Muni: 'Unincorporated', Uninc_Comm: 'Unincorporated', Post_City: 'Flushing' }),
      row('2', { Inc_Muni: 'UNINCORPORATED', Uninc_Comm: 'Kew Gardens Hills', Post_City: 'Flushing' }),
      row('3', { Inc_Muni: 'Not stated', Post_City: 'Not stated' }),
      row('4', { Inc_Muni: 'Unincorporated', Post_City: 'Unincorporated' }),
      row('5', { County: 'Ocean', Inc_Muni: 'Ocean, Point Pleasant Beach Borough', Post_City: 'Not stated' }),
      row('6', { County: 'Essex County', Inc_Muni: 'Essex, Newark', Post_City: 'Newark' }),
    ].join('\n'))
    const input = await prepareUsNad({ version: '2026-09-30', dir: join(root, 'src', 'cities'), localPath: csv })
    const buildDir = join(root, 'cities')
    await stageCountry({ buildDir, country: 'US', mapping: SOURCE_MAPPINGS['us-nad']!, input, version: '2026-09-30', knownSlugs: new Set(['nad-us']), blockedSlugs: [] })
    const rows = await Array.fromAsync(duckdbRows<{ locality: string | null, postal_city: string | null }>(`SELECT locality, postal_city FROM read_parquet(${quoteSql(stagedFile(buildDir, 'US', 'us-nad'))}) ORDER BY source_id`))
    expect(rows).toEqual([
      { locality: 'Flushing', postal_city: 'Flushing' },
      { locality: 'Kew Gardens Hills', postal_city: 'Flushing' },
      { locality: null, postal_city: null },
      { locality: null, postal_city: null },
      { locality: 'Point Pleasant Beach Borough', postal_city: null },
      { locality: 'Newark', postal_city: 'Newark' },
    ])
  })

  it('keeps once what a county filled into two fields (#307)', async () => {
    type Fields = Parameters<typeof nadRow>[0]
    const cases: Array<[Fields, string, string | null, string | null]> = [
      [{ St_Name: 'Grand Ave', St_PosTyp: 'Avenue', Add_Number: '29860', AddNum_Suf: '<Null>' }, 'Grand Avenue', '29860', null],
      [{ St_Name: 'Chloe Road', St_PosTyp: 'Road', Add_Number: '1033', AddNum_Suf: '101' }, 'Chloe Road', '1033', '101'],
      [{ St_PreDir: 'West', St_Name: 'W Main St', St_PosTyp: 'Street', Add_Number: '308', AddNum_Suf: '0' }, 'West Main Street', '308', null],
      [{ St_PreDir: 'North', St_Name: 'High', St_PosTyp: 'Street', St_PosDir: 'North', Add_Number: '0054' }, 'North High Street', '54', null],
      [{ St_Name: 'Highway 70 West', St_PosDir: 'West', Add_Number: '1', AddNum_Suf: '1/2' }, 'Highway 70 West', '1 1/2', null],
      [{ St_Name: 'Matawan', St_PosTyp: 'Avenue', St_PosDir: '<Null>', Add_Number: '12', AddNum_Suf: '7', Unit: 'Apt 3' }, 'Matawan Avenue', '12', 'Apt 3'],
      // The type before the name is in it too (#353).
      [{ St_PreTyp: 'Highway', St_Name: 'HIGHWAY 946', Add_Number: '1' }, 'Highway 946', '1', null],
      // These are as they should be.
      [{ St_PreTyp: 'Highway', St_Name: '946', Add_Number: '1' }, 'Highway 946', '1', null],
      [{ St_Name: 'Fee Fee', St_PosTyp: 'Road', Add_Number: '1' }, 'Fee Fee Road', '1', null],
      [{ St_PreDir: 'East', St_Name: 'E', St_PosTyp: 'Street', Add_Number: '1', AddNum_Suf: 'A' }, 'East E Street', '1A', null],
      [{ St_PreDir: 'East', St_Name: 'E St', Add_Number: '0' }, 'East E St', null, null],
      [{ St_PreDir: 'South', St_Name: 'South Shore', St_PosTyp: 'Drive', Add_Number: '1' }, 'South South Shore Drive', '1', null],
      [{ St_Name: 'North Shore', St_PosTyp: 'Circle', St_PosDir: 'North', Add_Number: '1' }, 'North Shore Circle North', '1', null],
      [{ St_Name: 'Lane', St_PosTyp: 'Lane', Add_Number: '1' }, 'Lane Lane', '1', null],
      [{ St_PreTyp: 'County Road', St_Name: 'E', St_PosDir: 'East', Add_Number: '1' }, 'County Road E East', '1', null],
    ]
    const csv = join(root, 'twice.csv')
    await Bun.write(csv, [
      US_NAD_COLUMNS.join(','),
      ...cases.map(([fields], i) => nadRow({ OID_: String(i), UUID: `twice-${String(i).padStart(2, '0')}`, State: 'NE', Inc_Muni: 'Fremont', Zip_Code: '68025', Latitude: '41.44', Longitude: '-96.49', ...fields })),
    ].join('\n'))
    const input = await prepareUsNad({ version: '2026-09-30', dir: join(root, 'src', 'twice'), localPath: csv })
    const buildDir = join(root, 'twice')
    await stageCountry({ buildDir, country: 'US', mapping: SOURCE_MAPPINGS['us-nad']!, input, version: '2026-09-30', knownSlugs: new Set(['nad-us']), blockedSlugs: [] })
    const rows = await Array.fromAsync(duckdbRows<{ street: string, number: string | null, unit: string | null }>(`SELECT street, number, unit FROM read_parquet(${quoteSql(stagedFile(buildDir, 'US', 'us-nad'))}) ORDER BY source_id`))
    expect(rows.map(row => [row.street, row.number, row.unit])).toEqual(cases.map(([, ...expected]) => expected))
  })

  it('names a flat once, and none where every field says 0 (#448)', async () => {
    type Fields = Parameters<typeof nadRow>[0]
    const cases: Array<[Fields, string | null]> = [
      [{ Building: 'Apartment 1', Unit: 'Apartment 1' }, 'Apartment 1'],
      [{ Building: 'OFFICE', Unit: 'Office' }, 'OFFICE'],
      [{ Building: '2', Floor: '2', Unit: 'UNIT 203' }, '2 UNIT 203'],
      [{ Floor: '0' }, null],
      [{ Building: '00', Floor: '0', Unit: '<Null>' }, null],
      [{ Floor: '0', Unit: 'APT 1' }, 'APT 1'],
      [{ Floor: '0', AddNum_Suf: '101' }, '101'],
      // How high the house is, and a floor beside a flat.
      [{ Floor: '1' }, null],
      [{ Floor: '1.5 STORY' }, null],
      [{ Building: '2', Floor: '3' }, '2'],
      [{ Floor: '1', Unit: 'APT A' }, 'APT A'],
      [{ Floor: 'Floor 2' }, 'Floor 2'],
      [{ State: 'TX', Floor: '101' }, '101'],
      [{ State: 'TX', Floor: '3', Unit: '' }, '3'],
      [{ State: 'TX', Floor: '1603', Unit: '16' }, '1603 16'],
      [{ State: 'WI', Floor: '14379' }, null],
      // The longer of two says both.
      [{ Building: 'Floor 2 Apartment 2', Unit: 'Apartment 2' }, 'Floor 2 Apartment 2'],
      [{ Unit: 'UNIT 208', Room: '208' }, 'UNIT 208'],
      // The house's own number, words that name no flat, and what is neither a room nor a seat.
      [{ Building: 'Building 1' }, null],
      [{ Building: '1', Unit: 'APT 54' }, 'APT 54'],
      [{ Unit: '1' }, null],
      [{ Building: 'RESIDENCE' }, null],
      [{ Building: 'VACANT PARCEL' }, null],
      [{ Floor: '1', Unit: 'APT' }, null],
      [{ Building: 'APT', Unit: '2' }, 'APT 2'],
      [{ Building: '0.0000', Unit: '2|||' }, '2'],
      [{ Room: 'Paradise Pines Bar and Grill' }, null],
      [{ Room: 'ROOM B' }, 'ROOM B'],
      [{ Unit: 'Unit 100', Seat: 'National Communication X-Change' }, 'Unit 100'],
      [{ Seat: 'SPC 143' }, 'SPC 143'],
      // These say two things, or a number with a zero in it.
      [{ Building: 'A', Unit: '10' }, 'A 10'],
      [{ Unit: '0A' }, '0A'],
      [{ Unit: '100' }, '100'],
      [{}, null],
    ]
    const csv = join(root, 'flats.csv')
    await Bun.write(csv, [
      US_NAD_COLUMNS.join(','),
      ...cases.map(([fields], i) => nadRow({ OID_: String(i), UUID: `flat-${String(i).padStart(2, '0')}`, State: 'NE', Inc_Muni: 'Fremont', Zip_Code: '68025', St_Name: 'Main', St_PosTyp: 'Street', Add_Number: '1', Latitude: '41.44', Longitude: '-96.49', ...fields })),
    ].join('\n'))
    const input = await prepareUsNad({ version: '2026-09-30', dir: join(root, 'src', 'flats'), localPath: csv })
    const buildDir = join(root, 'flats')
    await stageCountry({ buildDir, country: 'US', mapping: SOURCE_MAPPINGS['us-nad']!, input, version: '2026-09-30', knownSlugs: new Set(['nad-us']), blockedSlugs: [] })
    const rows = await Array.fromAsync(duckdbRows<{ unit: string | null }>(`SELECT unit FROM read_parquet(${quoteSql(stagedFile(buildDir, 'US', 'us-nad'))}) ORDER BY source_id`))
    expect(rows.map(row => row.unit)).toEqual(cases.map(([, unit]) => unit))
  })

  it('drops an address that expired, not a county whose every row carries one filler date', async () => {
    const row = (id: string, County: string, Expire: string): string => nadRow({ OID_: id, UUID: id, State: 'MN', County, Inc_Muni: 'Town', Zip_Code: '55401', St_Name: 'Main', St_PosTyp: 'Street', Add_Number: '1', Expire, Latitude: '44.9800', Longitude: '-93.2700' })
    const many = (prefix: string, county: string, n: number, expire: string): string[] => Array.from({ length: n }, (_, i) => row(`${prefix}-${i}`, county, expire))
    const csv = join(root, 'expiry.csv')
    await Bun.write(csv, [
      US_NAD_COLUMNS.join(','),
      // An empty date some systems write as day zero, on a few rows or on all of them.
      ...many('zero', 'Hennepin', 120, '1900-01-01 00:00:00'),
      ...many('few', 'Butler', 3, '1899-12-30 00:00:00'),
      ...many('blank', 'Butler', 150, ''),
      // One later day on every row, and one address there that did expire.
      ...many('same', 'Boone', 120, '2001-01-01 00:00:00'),
      row('gone-boone', 'Boone', '2025-05-09 00:00:00'),
      // Days of their own: these expired. The last is still to come.
      ...many('live', 'McKenzie', 150, ''),
      row('gone-1', 'McKenzie', '2019-03-18 00:00:00'),
      row('gone-2', 'McKenzie', '2026-09-30 00:00:00'),
      row('later', 'McKenzie', '2026-10-01 00:00:00'),
      // A handful of rows is too few to tell a filler from an expiry.
      ...many('gone-small', 'Small', 2, '2024-12-31 00:00:00'),
    ].join('\n'))
    const input = await prepareUsNad({ version: '2026-09-30', dir: join(root, 'src', 'expiry'), localPath: csv })
    const buildDir = join(root, 'expiry')
    const { report } = await stageCountry({ buildDir, country: 'US', mapping: SOURCE_MAPPINGS['us-nad']!, input, version: '2026-09-30', knownSlugs: new Set(['nad-us']), blockedSlugs: [] })
    expect(report.dropped.retired).toBe(5)
    expect(report.rowsStaged).toBe(120 + 3 + 150 + 120 + 150 + 1)
    const gone = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*)::INT AS n FROM read_parquet(${quoteSql(stagedFile(buildDir, 'US', 'us-nad'))}) WHERE source_id LIKE 'gone-%'`))
    expect(gone).toEqual([{ n: 0 }])
  })

  it('prepares a NAD zip archive to Parquet and stages placement and retired lifecycle columns', async () => {
    const srcDir = join(root, 'src', '2026-09-30')
    const zip = zipBytes([{ name: 'NAD_r17.txt', text: SAMPLE_NAD_CSV }])
    const mockFetch = (async (url: string) => url === US_NAD_METADATA_URL
      ? Response.json({ description: 'The Address Points from National Address Database dataset was compiled on September 30, 2026 by the US Department of Transportation.' })
      : new Response(zip)) as unknown as typeof fetch

    const parquetPath = await prepareUsNad({ version: '2026-09-30', dir: srcDir, fetch: mockFetch })
    expect(parquetPath).toBe(join(srcDir, US_NAD_FILE))
    expect(readdirSync(srcDir)).toEqual([US_NAD_FILE])

    // Rerunning does not re-download.
    const rerun = await prepareUsNad({ version: '2026-09-30', dir: srcDir, fetch: (() => { throw new Error('should not fetch') }) as unknown as typeof fetch })
    expect(rerun).toBe(parquetPath)

    const buildDir = join(root, 'build')
    const { report } = await stageCountry({
      buildDir,
      country: 'US',
      mapping: SOURCE_MAPPINGS['us-nad']!,
      input: parquetPath,
      version: '2026-09-30',
      knownSlugs: new Set(['nad-us']),
      blockedSlugs: [],
    })

    expect(report.rowsStaged).toBe(4)
    expect(report.dropped.retired).toBe(1)

    const rows = await Array.fromAsync(duckdbRows<{
      source_slug: string
      source_id: string
      region: string
      street: string
      number: string
      unit: string | null
      placement: string
      retired: boolean
    }>(`SELECT source_slug, source_id, region, street, number, unit, placement, retired FROM read_parquet(${quoteSql(stagedFile(buildDir, 'US', 'us-nad'))}) ORDER BY source_id`))

    expect(rows).toHaveLength(4)
    expect(rows[0]).toMatchObject({
      source_slug: 'nad-us',
      source_id: 'nad-uuid-1',
      region: 'MA',
      street: 'W Concord St',
      number: '120',
      unit: 'Apt 3B',
      placement: 'rooftop',
      retired: false,
    })
    // 'Not stated' is no postal city; the incorporated municipality names the locality.
    const [first] = await Array.fromAsync(duckdbRows<{ locality: string, postal_city: string | null }>(`SELECT locality, postal_city FROM read_parquet(${quoteSql(stagedFile(buildDir, 'US', 'us-nad'))}) WHERE source_id = 'nad-uuid-1'`))
    expect(first).toEqual({ locality: 'Boston', postal_city: null })
    // A point on the site, not the structure, stays strictly `parcel`, never promoted to `rooftop`.
    expect(rows[1]).toMatchObject({
      source_id: 'nad-uuid-2',
      region: 'TX',
      street: 'Congress Ave',
      placement: 'parcel',
    })
    expect(rows[2]).toMatchObject({
      source_id: 'nad-uuid-3',
      region: 'WA',
      street: 'Pine St',
      placement: 'entrance',
    })
    // Where the drive meets the road is not the building's entrance.
    expect(rows[3]).toMatchObject({ source_id: 'nad-uuid-5', placement: 'parcel', number: '502 1/2' })
  })
})
