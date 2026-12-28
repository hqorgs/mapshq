import type { DocumentRow } from '../../app/Data/Clustering'
import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clusterCountry, countryDocsFile, toDocument } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbPlan, duckdbRows } from '../../app/Data/duckdb'
import { placedRowsSql } from '../../app/Data/MissingPlaces'
import { buildCountryPostcodes } from '../../app/Data/Postcodes'
import { boroughsAt, keyTownSql, knownTown, postTownRowsSql, postTownsFile, postTownsUrl, shownTown, showsPostTown, writtenTownSql } from '../../app/Data/PostTowns'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { canonicalStreetKey, streetIdOfKey } from '../../app/Data/StreetKey'
import { zipBytes } from '../fixtures/ip'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const code = (zip: string, town: string, region: string): string => ['US', zip, town, 'State', region, 'County', '001', '', '', '40.0', '-74.0', '4'].join('\t')
const TOWNS = [
  code('22182', 'Vienna', 'VA'),
  code('02816', 'Coventry', 'RI'),
  code('14226', 'Buffalo', 'NY'),
  code('96860', 'Jbphh', 'HI'),
  code('96860', 'FPO AA', 'HI'),
  code('08742', 'Point Pleasant Beach', 'NJ'),
  code('14999', 'Two Names', 'NY'),
  code('14999', 'Another', 'NY'),
  // Queens is not shown by its post offices.
  code('11367', 'Flushing', 'NY'),
  code('30253', 'Mcdonough', 'GA'),
  code('96863', 'Mcbh Kaneohe Bay', 'HI'),
].join('\n')
const APPROVED = new Set(['geonames-global'])

/** (id, region, locality, postal city, postcode, street, number, lat, lon) */
type Row = [string, string, string | null, string | null, string | null, string, string, number, number]
const ROWS: Row[] = [
  ['va', 'VA', 'Fairfax County', null, '22182-1234', 'Towers Crescent Drive', '8000', 38.918, -77.222],
  ['ri', 'RI', null, null, '02816', 'Sandy Bottom Road', '100', 41.69, -71.57],
  ['nj', 'NJ', 'Point Pleasant Beach Borough', null, '08742', 'Arnold Avenue', '300', 40.092, -74.046],
  // Two streets of one name, number and post town, 1.4 km apart in two municipalities.
  ['ny1', 'NY', 'Amherst', null, '14226', 'Main Street', '3500', 42.953, -78.827],
  ['ny2', 'NY', 'Buffalo', null, '14226', 'Main Street', '3500', 42.945, -78.840],
  // Counties are no such difference: both halves of Maple Avenue are in Vienna.
  ['va1', 'VA', 'Fairfax County', null, '22182', 'Maple Avenue', '500', 38.901, -77.265],
  ['va2', 'VA', 'Vienna', 'Vienna', null, 'Maple Avenue', '502', 38.9011, -77.2651],
  // Neither town nor ZIP code: the post town of the house 300 m away, not of one 2 km away.
  ['tx1', 'RI', null, null, null, 'Hopkins Hill Road', '7', 41.6927, -71.57],
  ['tx2', 'RI', null, null, null, 'Harkney Hill Road', '7', 41.71, -71.57],
  ['nyc', 'NY', null, null, '11367', 'Kissena Boulevard', '1', 40.73, -73.81],
  // The register's own postal city stays, and the city of the ZIP code finds it too.
  ['own', 'NY', 'Amherst', 'Amherst', '14226', 'Bailey Avenue', '1', 42.97, -78.8],
  // A code of another state is a mistake in the row, not its town.
  ['typo', 'NY', 'Greece', null, '22182', 'Long Pond Road', '1', 43.2, -77.7],
  ['none', 'NY', 'Greece', null, null, 'Latta Road', '1', 43.25, -77.65],
]

const lit = (v: string | null): string => v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`

let root: string
const answer = (text: string, country = 'US'): typeof fetch => (async () => new Response(zipBytes([{ name: 'readme.txt', text: 'x' }, { name: `${country}.txt`, text }]))) as unknown as typeof fetch

describe('US post towns (#314)', () => {
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-post-towns-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('reads the towns of a country once, and leaves nothing half-written', async () => {
    const cacheDir = join(root, 'cache')
    const asked: string[] = []
    const fetched = (async (url: string) => { asked.push(url); return answer(TOWNS)(url) }) as unknown as typeof fetch
    const file = await postTownsFile({ country: 'us', cacheDir, approved: APPROVED, fetch: fetched, minCodes: 3 })
    expect(asked).toEqual([postTownsUrl('US')])
    expect(await Array.fromAsync(duckdbRows<{ postcode: string, region: string, town: string }>(`SELECT * FROM read_parquet('${file}')`))).toEqual([
      { postcode: '02816', region: 'RI', town: 'Coventry' },
      { postcode: '08742', region: 'NJ', town: 'Point Pleasant Beach' },
      { postcode: '14226', region: 'NY', town: 'Buffalo' },
      { postcode: '22182', region: 'VA', town: 'Vienna' },
      { postcode: '30253', region: 'GA', town: 'McDonough' },
      { postcode: '96860', region: 'HI', town: 'Jbphh' },
      { postcode: '96863', region: 'HI', town: 'Mcbh Kaneohe Bay' },
    ])
    expect(await postTownsFile({ country: 'US', cacheDir, approved: APPROVED, fetch: fetched })).toBe(file!)
    expect(asked).toHaveLength(1)
    expect(readdirSync(cacheDir)).toEqual(['post-towns-US.parquet'])
  })

  it('refuses a file that is cut off, and reads none without an approved source or for another country', async () => {
    const cacheDir = join(root, 'short')
    expect(postTownsFile({ country: 'US', cacheDir, approved: APPROVED, fetch: answer(TOWNS) })).rejects.toThrow('fewer than the 35000 expected')
    expect(postTownsFile({ country: 'US', cacheDir, approved: APPROVED, fetch: (async () => new Response('', { status: 503 })) as unknown as typeof fetch })).rejects.toThrow('503')
    expect(await postTownsFile({ country: 'US', cacheDir, approved: new Set(['nad-us']) })).toBeUndefined()
    expect(await postTownsFile({ country: 'FR', cacheDir, approved: APPROVED })).toBeUndefined()
    expect(existsSync(join(cacheDir, 'post-towns-US.parquet'))).toBe(false)
    expect([showsPostTown('us'), showsPostTown('CA')]).toEqual([true, false])
  })

  it('is joined by equality, as 100M rows with 40,000 codes have to be', async () => {
    const [rows, codes, places] = ['rows', 'codes', 'places'].map(name => join(root, `plan-${name}.parquet`)) as [string, string, string]
    await duckdbExec(`COPY (SELECT 'US' AS country, CASE WHEN i % 3 > 0 THEN 'NY' END AS region, 'Main Street' AS street, i / 1000 AS lat, 0.5 AS lon, NULL::VARCHAR AS locality, CASE WHEN i % 5 = 0 THEN 'Albany' END AS postal_city, CASE WHEN i % 2 = 0 THEN lpad((i % 50)::VARCHAR, 5, '0') END AS postcode FROM range(5000) t(i)) TO '${rows}' (FORMAT parquet);
      COPY (SELECT lpad(i::VARCHAR, 5, '0') AS postcode, CASE WHEN i < 40 THEN 'NY' ELSE 'NJ' END AS region, 'Town ' || i AS town FROM range(4000) t(i)) TO '${codes}' (FORMAT parquet);
      COPY (SELECT region, street, lat, lon, 'Troy' AS place, nullif(region, '') AS in_region FROM (SELECT DISTINCT coalesce(region, '') AS region, street, lat, lon FROM read_parquet('${rows}'))) TO '${places}' (FORMAT parquet)`)
    const from = placedRowsSql(postTownRowsSql(`read_parquet('${rows}')`, codes), places, 'post_town')
    const plan = await duckdbPlan(`SELECT post_town, count(*) FROM ${from} GROUP BY ALL`)
    expect(plan).toContain('HASH_JOIN')
    expect(plan).not.toContain('NL_JOIN')
    const [count] = await Array.fromAsync(duckdbRows<Record<string, number>>(`SELECT count(*)::INTEGER AS n, count(*) FILTER (post_town = 'Troy')::INTEGER AS lent, count(*) FILTER (post_town = 'Troy' AND (postcode IS NOT NULL OR postal_city IS NOT NULL))::INTEGER AS wrong, count(*) FILTER (postcode >= '00040' AND region = 'NY' AND post_town IS NOT NULL)::INTEGER AS elsewhere, count(*) FILTER (postcode IS NOT NULL AND postal_city IS NULL AND region IS NULL AND post_town IS NULL)::INTEGER AS unknown FROM ${from}`))
    expect(count).toEqual({ n: 5000, lent: 2000, wrong: 0, elsewhere: 0, unknown: 0 })
  })

  it('keeps a municipality people write, and gives up a legal division', () => {
    const shown = (locality: string | null, postTown: string | null = 'Post', country = 'US'): string | undefined => shownTown({ country, locality, postTown })
    for (const division of ['Fairfax County', 'Orleans Parish', 'Coventry Twp', 'Coventry Twp.', 'West Milford Township', 'Town of Greece', 'Seaside Park Borough', null])
      expect(shown(division)).toBe('Post')
    for (const town of ['Amherst', 'Parish', 'Lakewood', 'Virginia Beach City', 'Boroughs'])
      expect(shown(town)).toBe(town)
    expect(shown('Fairfax County', null)).toBe('Fairfax County')
    expect(shown('Orange County', 'Post', 'GB')).toBe('Orange County')
    expect(shown(null, null)).toBeUndefined()
    // A name of the register's own, then the outline the house lies in, before the ZIP code's.
    expect(shownTown({ country: 'US', locality: 'Fairfax County', postalCity: 'Vienna', municipality: 'Tysons', postTown: 'Mc Lean' })).toBe('Vienna')
    expect(shownTown({ country: 'US', municipality: 'Lakewood', postTown: 'Denver' })).toBe('Lakewood')
    // A register's `City` that the post does not write (#375).
    expect(shown('SCRANTON City', 'Scranton')).toBe('Scranton')
    expect(shown('Boise City', 'Boise')).toBe('Boise')
    expect(shown('Dodge City', 'Dodge City')).toBe('Dodge City')
    expect(shown('Lake City', 'Seattle')).toBe('Lake City')
    expect(shown('Vienna Town', 'Vienna')).toBe('Vienna')
    expect(shown('Charles Town', 'Charles Town')).toBe('Charles Town')
    // The township in the column of the post town (#374).
    expect(shownTown({ country: 'US', postalCity: 'Hempfield Township', postTown: 'Greensburg' })).toBe('Greensburg')
    expect(shownTown({ country: 'US', postalCity: 'Little Egg Harbor Twp' })).toBe('Little Egg Harbor Twp')
    expect(shownTown({ country: 'US', locality: 'Fairfax County', municipality: 'Tysons', postTown: 'Mc Lean' })).toBe('Mc Lean')
    expect(shownTown({ country: 'FR', postalCity: 'Paris', municipality: 'Paris 2e' })).toBe('Paris')
  })

  it('drops what a town is in law, and the part of it, from a name nobody knows (#374)', () => {
    const places = ['herriman', 'st george', 'salt lake city', 'south salt lake', 'charles town', 'mesa', 'camden', 'wyoming', 'queens', 'queens village']
    const town = (name: string, postTown: string | null = null): string => knownTown(name, postTown, asked => places.includes(asked.toLowerCase()))
    expect([town('Herriman Town'), town('St George City', 'Saint George'), town('South Salt Lake City', 'Salt Lake City')]).toEqual(['Herriman', 'St George', 'South Salt Lake'])
    expect([town('Mesa Falcon Field', 'Mesa'), town('Mesa Desert', 'Mesa')]).toEqual(['Mesa', 'Mesa'])
    // Too small for the list of places, but the post knows them.
    expect([town('Quantico Town', 'Quantico'), town('MiddleTown Town', 'Middletown'), town('St. George city', 'Baton Rouge')]).toEqual(['Quantico', 'Middletown', 'St. George'])
    expect(town('Teton Village', 'Teton Village')).toBe('Teton Village')
    for (const kept of ['Salt Lake City', 'Charles Town', 'Queens Village', 'Panorama City', 'Doney Park'])
      expect(town(kept, 'Flagstaff')).toBe(kept)
  })

  it('finds a street of New York City by its borough, and shows it as the post writes it (#236)', () => {
    expect(['10001', '10282', '10312', '10463', '11385', '11004', '11697', '11201'].map(zip => boroughsAt('US', [zip])))
      .toEqual([['Manhattan'], ['Manhattan'], ['Staten Island'], ['Bronx'], ['Queens'], ['Queens'], ['Queens'], ['Brooklyn']])
    // Nassau County, Westchester, and other countries' codes.
    expect([boroughsAt('US', ['11001', '11580', '10801', '10504']), boroughsAt('DE', ['11201', '10001']), boroughsAt('US', [])]).toEqual([[], [], []])
    const row = (over: Partial<DocumentRow>): DocumentRow => ({ id: '1', country: 'US', region: 'NY', locality: 'Flushing', postal_city: 'Flushing', street: 'Main Street', lat: 40.74, lon: -73.83, min_lat: 40.74, min_lon: -73.83, max_lat: 40.74, max_lon: -73.83, postcode: '11367', postcodes: ['11354', '11367'], districts: ['Queens'], n_addr: 491, locality_addresses: 30_000, source: 'nad-us', ...over }) as unknown as DocumentRow
    expect(toDocument(row({}))).toMatchObject({ locality: ['flushing', 'queens'], d_locality: 'Flushing' })
    // Jamaica Avenue begins in Brooklyn.
    expect(toDocument(row({ street: 'Jamaica Avenue', locality: 'Woodhaven', postal_city: 'Woodhaven', postcodes: ['11207', '11421'] })).locality).toEqual(['woodhaven', 'queens', 'brooklyn'])
    // Any other county still is no town.
    expect(toDocument(row({ locality: 'Mineola', postal_city: 'Mineola', postcode: '11501', postcodes: ['11501'], districts: ['Nassau'] })).locality).toEqual(['mineola'])
  })

  it('writes the post office of a Norwegian address, and its municipality where it has none (#344)', async () => {
    const shown = (postalCity: string | null, locality = 'Ringerike'): string | undefined => shownTown({ country: 'NO', locality, postalCity })
    expect(shown('HØNEFOSS')).toBe('HØNEFOSS')
    expect(shown('KRISTIANSAND S', 'Kristiansand')).toBe('KRISTIANSAND')
    expect(shown('SANDE I VESTFOLD', 'Holmestrand')).toBe('SANDE I VESTFOLD')
    expect(shown(null)).toBe('Ringerike')
    // A place without street names goes by its own name.
    expect(shownTown({ country: 'SI', locality: 'Klek', postalCity: 'Trbovlje' })).toBe('Trbovlje')
    expect(shownTown({ country: 'SI', locality: 'Klek', postalCity: 'Trbovlje', village: true })).toBe('Klek')
    expect(shownTown({ country: 'SE', locality: 'Malmö', postalCity: 'Limhamn' })).toBe('Malmö')
    const row = (country: string, locality: string, postal: string | null): string => `SELECT '${country}' AS country, '${locality}' AS locality, ${lit(postal)} AS postal_city, NULL::VARCHAR AS post_town`
    const rows = [row('NO', 'Ringerike', 'HØNEFOSS'), row('NO', 'Kristiansund', 'KRISTIANSUND N'), row('NO', 'Oslo', null), row('SE', 'Malmö', 'Limhamn')].join(' UNION ALL ')
    const written = await Array.fromAsync(duckdbRows<{ written: string, key: string }>(`SELECT ${writtenTownSql('r')} AS written, ${keyTownSql('r')} AS key FROM (${rows}) r`))
    expect(written.map(r => r.written).sort()).toEqual(['HØNEFOSS', 'KRISTIANSUND', 'Malmö', 'Oslo'])
    // The street keeps its id: that is still made with the municipality.
    expect(written.map(r => r.key).sort()).toEqual(['Kristiansund', 'Malmö', 'Oslo', 'Ringerike'])
  })

  it('shows a street and a ZIP code with their post town, and finds them by the municipality too', async () => {
    const buildDir = join(root, 'build')
    const stage = join(buildDir, 'stage', 'country=US')
    mkdirSync(stage, { recursive: true })
    const staged = ROWS.map(([id, region, locality, postal_city, postcode, street, number, lat, lon]) => {
      const row: Partial<Record<keyof StagingRow, string>> = {
        source_slug: '\'nad-us\'', source_id: lit(id), country: '\'US\'', region: lit(region), locality: lit(locality), postal_city: lit(postal_city), postcode: lit(postcode),
        street: lit(street), number: lit(number), lat: `${lat}::DOUBLE`, lon: `${lon}::DOUBLE`, placement: '\'rooftop\'', retired: 'false',
      }
      return `(${STAGING_COLUMN_NAMES.map(name => row[name as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
    })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const postTowns = await postTownsFile({ country: 'US', cacheDir: join(root, 'cache'), approved: APPROVED })
    await conflateCountry({ buildDir, country: 'US', sources: sourceTable([{ slug: 'nad-us', provider: 'nad' }]), postTowns })
    await clusterCountry({ buildDir, country: 'US' })
    const read = async (file: string): Promise<Array<Record<string, any>>> =>
      new TextDecoder().decode(Bun.zstdDecompressSync(await Bun.file(file).bytes())).trim().split('\n').map(line => JSON.parse(line))
    const docs = await read(countryDocsFile(buildDir, 'US'))
    const shown = docs.map(d => [d.d_street, d.d_locality, d.n_addr]).sort((a, b) => String(a).localeCompare(String(b)))
    expect(shown).toEqual([
      ['Arnold Avenue', 'Point Pleasant Beach', 1],
      ['Bailey Avenue', 'Amherst', 1],
      ['Harkney Hill Road', '', 1],
      ['Hopkins Hill Road', 'Coventry', 1],
      ['Kissena Boulevard', '', 1],
      ['Latta Road', 'Greece', 1],
      ['Long Pond Road', 'Greece', 1],
      ['Main Street', 'Amherst', 1],
      ['Main Street', 'Buffalo', 1],
      ['Maple Avenue', 'Vienna', 2],
      ['Sandy Bottom Road', 'Coventry', 1],
      ['Towers Crescent Drive', 'Vienna', 1],
    ])
    const found = (street: string, town: string): string[] => docs.find(d => d.d_street === street && d.d_locality === town)!.locality
    // The municipality and the post town both find it, the shown one first.
    expect(found('Main Street', 'Amherst')).toEqual(['amherst', 'buffalo'])
    expect(found('Bailey Avenue', 'Amherst')).toEqual(['amherst', 'buffalo'])
    expect(found('Towers Crescent Drive', 'Vienna')[0]).toBe('vienna')
    expect(found('Towers Crescent Drive', 'Vienna')).toContain('fairfax county')
    // The neighbour lends its town, and no ZIP code it might not share.
    expect(docs.find(d => d.d_street === 'Hopkins Hill Road')!.d_postcode ?? '').toBe('')
    const { report } = await buildCountryPostcodes({ buildDir, country: 'US' })
    const codes = await read(report.docsFile)
    const town = (zip: string): string => codes.find(d => d.d_postcode === zip)?.d_locality
    expect([town('02816'), town('08742')]).toEqual(['Coventry', 'Point Pleasant Beach'])
  })
})

describe('the former towns of Canadian cities (production: "boulevard saint-joseph hull", #324)', () => {
  const name = (postcode: string, place: string, region = 'QC'): string => ['CA', postcode, place, 'Province', region, '', '', '', '', '45.0', '-75.0', '6'].join('\t')
  const NAMES = [
    name('J8Y', 'Hull Central'), name('J9A', 'Hull Southwest'), name('J8P', 'Gatineau Southeast'), name('G8T', 'Cap-de-la-Madeleine Central and southeast'),
    name('G2J', 'Quebec City Inner North'), name('G1J', 'Quebec City Lower Riverbank'), name('H3H', 'Downtown Montreal South & West'), name('H1G', 'Montreal North North'),
    name('H3C', 'Griffintown (Includes Île Notre-Dame & Île Sainte-Hélène)'), name('H2J', 'Plateau Mont-Royal North Central'),
    name('M2N', 'Willowdale South (Willowdale)', 'ON'), name('V7S', 'West Vancouver North', 'BC'),
    // Offices, lists of towns, a name spoilt in the file, the countryside, and a full code.
    name('G1A', 'Quebec Provincial Government'), name('E2E', 'Rothesay, Quispamsis', 'NB'), name('H7B', 'Saint-Franþois'), name('J0E', 'Estrie-Ouest (Fulford)'), name('V3Y 0H2', 'Pitt Meadows', 'BC'),
  ].join('\n')
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-ca-towns-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('reads the town out of the name of a part of it', async () => {
    const file = await postTownsFile({ country: 'CA', cacheDir: dir, approved: APPROVED, fetch: answer(NAMES, 'CA'), minCodes: 3 })
    const towns = await Array.fromAsync(duckdbRows<{ postcode: string, town: string }>(`SELECT postcode, town FROM read_parquet('${file}')`))
    expect(Object.fromEntries(towns.map(row => [row.postcode, row.town]))).toEqual({
      G1J: 'Quebec City', G2J: 'Quebec City', G8T: 'Cap-de-la-Madeleine', H1G: 'Montréal-Nord', H2J: 'Plateau Mont-Royal', H3C: 'Griffintown', H3H: 'Downtown Montreal',
      J8P: 'Gatineau', J8Y: 'Hull', J9A: 'Hull', M2N: 'Willowdale', V7S: 'West Vancouver',
    })
  })

  it('finds a street by its former town, and shows and keys it as before', async () => {
    const rows: Array<[string, string | null, string | null, string, string, number, number]> = [
      ['hull', 'Gatineau', 'J8Y 3X6', 'Boulevard Saint-Joseph', '100', 45.4433, -75.7345],
      ['gatineau', 'Gatineau', 'J8P 1A1', 'Rue Notre-Dame', '5', 45.4771, -75.6402],
      // With neither town nor code it takes its neighbour's town, not the old one.
      ['none', null, null, 'Rue Montcalm', '7', 45.4434, -75.7344],
    ]
    const build = async (buildDir: string, postTowns?: string): Promise<Array<Record<string, any>>> => {
      const stage = join(buildDir, 'stage', 'country=CA')
      mkdirSync(stage, { recursive: true })
      const staged = rows.map(([id, locality, postcode, street, number, lat, lon]) => {
        const row: Partial<Record<keyof StagingRow, string>> = {
          source_slug: '\'overture-ca-qc\'', source_id: lit(id), country: '\'CA\'', region: '\'QC\'', locality: lit(locality), postcode: lit(postcode),
          street: lit(street), number: lit(number), lat: `${lat}::DOUBLE`, lon: `${lon}::DOUBLE`, placement: '\'rooftop\'', retired: 'false',
        }
        return `(${STAGING_COLUMN_NAMES.map(column => row[column as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
      })
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
      await conflateCountry({ buildDir, country: 'CA', sources: sourceTable([{ slug: 'overture-ca-qc', provider: 'overture' }]), postTowns })
      await clusterCountry({ buildDir, country: 'CA' })
      return new TextDecoder().decode(Bun.zstdDecompressSync(await Bun.file(countryDocsFile(buildDir, 'CA')).bytes())).trim().split('\n').map(line => JSON.parse(line))
    }
    const postTowns = await postTownsFile({ country: 'CA', cacheDir: dir, approved: APPROVED })
    const before = await build(join(dir, 'before'))
    const after = await build(join(dir, 'after'), postTowns)
    const by = (docs: Array<Record<string, any>>, street: string): Record<string, any> => docs.find(d => d.d_street === street)!
    expect(by(after, 'Boulevard Saint-Joseph').locality).toEqual(['gatineau', 'hull'])
    expect(by(after, 'Rue Montcalm').locality).toEqual(['gatineau'])
    expect(by(after, 'Rue Notre-Dame').locality).toEqual(['gatineau'])
    expect(after.map(d => [d.id, d.d_street, d.d_locality]).sort()).toEqual(before.map(d => [d.id, d.d_street, d.d_locality]).sort())
  })

  it('shows an address in a county with the town of its postcode (#316)', async () => {
    const buildDir = join(dir, 'counties')
    const stage = join(buildDir, 'stage', 'country=CA')
    mkdirSync(stage, { recursive: true })
    const rows: Array<[string, string | null, string, string]> = [
      ...Array.from({ length: 6 }, (_, i) => ['Bowden', 'T0M 0K0', '20 Avenue', String(100 + i)] as [string, string, string, string]),
      // One house of a neighbour's: not enough to name a code.
      ['Delburne', 'T0M 0V0', '21 Avenue', '1'],
      ['Mountain View County', 'T0M0K0', 'Range Road 10', '5'], ['Red Deer County', 'T0M 0V0', 'Range Road 230', '6'],
      // A town's own codes are GeoNames', and a county is no town there either.
      ['Parkland County', 'T7Y 2A1', 'Range Road 10', '7'], ['Red Deer County', 'T4E 1A1', 'Range Road 280', '8'], ['Brazeau County', null, 'Range Road 65', '9'],
    ]
    const staged = rows.map(([locality, postcode, street, number], i) => {
      const row: Partial<Record<keyof StagingRow, string>> = {
        source_slug: '\'overture-ca-ab\'', source_id: lit(`r${i}`), country: '\'CA\'', region: '\'AB\'', locality: lit(locality), postcode: lit(postcode),
        street: lit(street), number: lit(number), lat: `${51.9 + i / 1000}::DOUBLE`, lon: '-114.0::DOUBLE', placement: '\'rooftop\'', retired: 'false',
      }
      return `(${STAGING_COLUMN_NAMES.map(column => row[column as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
    })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const alberta = [['T7Y', 'Spruce Grove South'], ['T4E', 'Red Deer County'], ['T1Z', 'Rocky View']].map(([code, name]) => ['CA', code, name, 'Alberta', 'AB', '', '', '', '', '53.5', '-114', '6'].join('\t')).join('\n')
    const codes = join(dir, 'alberta')
    const postTowns = await postTownsFile({ country: 'CA', cacheDir: codes, approved: APPROVED, fetch: answer(alberta, 'CA'), minCodes: 1 })
    await conflateCountry({ buildDir, country: 'CA', sources: sourceTable([{ slug: 'overture-ca-ab', provider: 'overture' }]), postTowns })
    await clusterCountry({ buildDir, country: 'CA' })
    const docs = new TextDecoder().decode(Bun.zstdDecompressSync(await Bun.file(countryDocsFile(buildDir, 'CA')).bytes())).trim().split('\n').map(line => JSON.parse(line) as Record<string, any>)
    expect(docs.filter(d => d.d_street.startsWith('Range')).map(d => [d.d_street, d.d_locality]).sort()).toEqual([
      ['Range Road 10', 'Bowden'], ['Range Road 10', 'Spruce Grove'], ['Range Road 230', 'Red Deer County'], ['Range Road 280', 'Red Deer County'], ['Range Road 65', 'Brazeau County'],
    ])
    // The county still finds it.
    expect(docs.find(d => d.d_locality === 'Bowden' && d.d_street === 'Range Road 10')!.locality).toEqual(['bowden', 'mountain view county'])
  })
})

describe('the municipality of a postcode (#319, #357, #361)', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-municipalities-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** GeoNames' columns: country, code, place, three levels with their codes, position. */
  const line = (country: string, postcode: string, place: string, level2: string, level3 = ''): string => [country, postcode, place, 'Region', '14', level2, '142', level3, '743', '62.8', '22.9', '6'].join('\t')
  const LINES: Record<string, string[]> = {
    FI: [line('FI', '60510', 'Hyllykallio', 'Seinäjoki', 'Seinäjoki'), line('FI', '62185', 'Mäki-Paavola', 'Seinäjoki', 'Lapua')],
    CH: [line('CH', '8804', 'Au ZH', 'Bezirk Horgen', 'Wädenswil'), line('CH', '4147', 'Aesch BL', 'Bezirk Arlesheim', 'Aesch (BL)'), line('CH', '1000', 'Two', 'Bezirk', 'One'), line('CH', '1000', 'Two', 'Bezirk', 'Another')],
    LU: [line('LU', 'L-3762', 'Tétange', 'Kayl'), line('LU', 'L-1111', 'Luxembourg', 'Ville de Luxembourg')],
    DK: [line('DK', '8520', 'Lystrup', 'Aarhus Kommune'), line('DK', '2300', 'København S', 'Copenhagen')],
    PT: [line('PT', '3850-401', 'Angeja', 'Albergaria-a-Velha', 'Angeja'), line('PT', '8400-303', 'Lagoa', 'Lagoa (Algarve)', 'Lagoa')],
    HR: [
      line('HR', '44250', 'Moščenica', '', 'Petrinja'),
      line('HR', '52440', 'Poreč (Parenzo)', '', 'Poreč (Parenzo)'),
      line('HR', '21238', 'Otok', '', 'Otok (Dalmacija)'),
      line('HR', '10040', 'Dubrava', '', 'Zagreb-Dubrava'),
      // One post office, written in two ways.
      line('HR', '23210', 'Turanj', '', 'Biograd na Moru'),
      line('HR', '23210', 'Biograd na Moru', '', 'Biograd na moru '),
    ],
    // Two former municipalities share 9050, so it names neither.
    BE: [line('BE', '2100', 'Deurne', 'Antwerp', 'Arrondissement Antwerpen'), line('BE', '9050', 'Ledeberg', 'East Flanders'), line('BE', '9050', 'Gentbrugge', 'East Flanders'), line('BE', '3001', 'Heverlee', 'Provincie Vlaams-Brabant')],
  }
  const TOWNS_OF: Record<string, Record<string, string>> = {
    FI: { 60510: 'Seinäjoki', 62185: 'Lapua' },
    CH: { 8804: 'Wädenswil', 4147: 'Aesch' },
    LU: { 3762: 'Kayl', 1111: 'Luxembourg' },
    DK: { 8520: 'Aarhus', 2300: 'København' },
    PT: { '3850-401': 'Albergaria-a-Velha', '8400-303': 'Lagoa' },
    HR: { 44250: 'Petrinja', 52440: 'Poreč', 21238: 'Otok', 10040: 'Zagreb', 23210: 'Biograd na Moru' },
    BE: { 2100: 'Deurne', 3001: 'Heverlee' },
  }

  for (const country of Object.keys(LINES)) {
    it(`reads it for ${country}, and gives it to a row whatever its own towns are`, async () => {
      const file = (await postTownsFile({ country, cacheDir: dir, approved: APPROVED, fetch: answer(LINES[country]!.join('\n'), country), minCodes: 1 }))!
      const towns = await Array.fromAsync(duckdbRows<{ postcode: string, town: string }>(`SELECT postcode, town FROM read_parquet('${file}')`))
      expect(Object.fromEntries(towns.map(row => [row.postcode, row.town]))).toEqual(TOWNS_OF[country]!)
      const [first] = Object.entries(TOWNS_OF[country]!)
      const written = country === 'LU' ? `L-${first![0]}` : first![0]
      // The register's region is no code of GeoNames', and it names the post office itself.
      const rows = `(SELECT '${country}' AS country, 'Region of its own' AS region, '${written}' AS postcode, 'Village' AS locality, 'Post office' AS postal_city)`
      const [row] = await Array.fromAsync(duckdbRows<{ post_town: string }>(`SELECT post_town FROM ${postTownRowsSql(rows, file)}`))
      expect(row!.post_town).toBe(first![1])
      expect(showsPostTown(country)).toBe(false)
    })
  }
})

describe('the post office of a Norwegian or Slovenian street (#344)', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-post-offices-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('is shown on it, and the street is found by its municipality or village too', async () => {
    const build = async (country: string, rows: Array<[string, string, string | null, string, string | null, string, number, number]>): Promise<Array<Record<string, any>>> => {
      const buildDir = join(dir, country)
      const stage = join(buildDir, 'stage', `country=${country}`)
      const slug = `overture-${country.toLowerCase()}`
      mkdirSync(stage, { recursive: true })
      const staged = rows.map(([id, locality, postal, postcode, street, number, lat, lon]) => {
        const row: Partial<Record<keyof StagingRow, string>> = {
          source_slug: lit(slug), source_id: lit(id), country: lit(country), locality: lit(locality), postal_city: lit(postal), postcode: lit(postcode),
          street: lit(street), number: lit(number), lat: `${lat}::DOUBLE`, lon: `${lon}::DOUBLE`, placement: '\'rooftop\'', retired: 'false',
        }
        return `(${STAGING_COLUMN_NAMES.map(column => row[column as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
      })
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
      await conflateCountry({ buildDir, country, sources: sourceTable([{ slug, provider: 'overture' }]) })
      await clusterCountry({ buildDir, country })
      return new TextDecoder().decode(Bun.zstdDecompressSync(await Bun.file(countryDocsFile(buildDir, country)).bytes())).trim().split('\n').map(line => JSON.parse(line))
    }
    const norway = await build('NO', [
      ['a', 'RINGERIKE', 'HØNEFOSS', '3510', 'Kong Rings gate', '7', 60.1677, 10.2578],
      ['b', 'RANA', 'MO I RANA', '8622', 'Nordahl Griegs gate', '1', 66.3128, 14.1428],
      ['c', 'OSLO', null, '0166', 'Pilestredet', '31', 59.9188, 10.7374],
    ])
    expect(norway.map(d => [d.d_street, d.d_locality]).sort()).toEqual([['Kong Rings gate', 'Hønefoss'], ['Nordahl Griegs gate', 'Mo i Rana'], ['Pilestredet', 'Oslo']])
    const kongRings = norway.find(d => d.d_street === 'Kong Rings gate')!
    expect(kongRings.locality).toEqual(['honefoss', 'ringerike'])
    // Made with the municipality, as in every release before.
    expect(kongRings.id).toBe(String(streetIdOfKey(canonicalStreetKey({ country: 'NO', locality: 'RINGERIKE', street: 'Kong Rings gate' }))))
    const slovenia = await build('SI', [['a', 'Klek', 'Trbovlje', '1420', 'Klek', '32', 46.13, 15.03], ['b', 'Dobovec', 'Trbovlje', '1420', null, '5', 46.11, 15.06]])
    expect(slovenia.map(d => [d.d_street, d.d_locality, d.locality]).sort()).toEqual([['Dobovec', 'Dobovec', ['dobovec', 'trbovlje']], ['Klek', 'Trbovlje', ['trbovlje', 'klek']]])
  })
})
