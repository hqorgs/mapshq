import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clusterCountry, countryDocsFile } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { buildCountryPostcodes } from '../../app/Data/Postcodes'
import { postTownsFile, postTownsUrl, shownTown, showsPostTown } from '../../app/Data/PostTowns'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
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
  // The register's own postal city stays.
  ['own', 'NY', 'Amherst', 'Amherst', '14226', 'Bailey Avenue', '1', 42.97, -78.8],
  // A code of another state is a mistake in the row, not its town.
  ['typo', 'NY', 'Greece', null, '22182', 'Long Pond Road', '1', 43.2, -77.7],
  ['none', 'NY', 'Greece', null, null, 'Latta Road', '1', 43.25, -77.65],
]

const lit = (v: string | null): string => v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`

let root: string
const answer = (text: string): typeof fetch => (async () => new Response(zipBytes([{ name: 'readme.txt', text: 'x' }, { name: 'US.txt', text }]))) as unknown as typeof fetch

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
      { postcode: '96860', region: 'HI', town: 'Jbphh' },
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
    expect(shownTown({ country: 'US', locality: 'Fairfax County', municipality: 'Tysons', postTown: 'Mc Lean' })).toBe('Mc Lean')
    expect(shownTown({ country: 'FR', postalCity: 'Paris', municipality: 'Paris 2e' })).toBe('Paris')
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
