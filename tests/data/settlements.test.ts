import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clusterCountry, countryDocsFile } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec } from '../../app/Data/duckdb'
import { postTownsFile } from '../../app/Data/PostTowns'
import { settlementsOf } from '../../app/Data/Settlements'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { canonicalStreetKey, streetIdOfKey } from '../../app/Data/StreetKey'
import { zipBytes } from '../fixtures/ip'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const APPROVED = new Set(['geonames-global'])
const place = (id: number, name: string, admin1: string, admin2: string, lat: number, lng: number): string =>
  [id, name, name, '', lat, lng, 'P', 'PPL', 'HR', '', admin1, admin2, '', '', 0, '', '', 'Europe/Zagreb', '2026-01-01'].join('\t')
const code = (postcode: string, settlement: string, office: string): string => ['HR', postcode, settlement, 'Region', '14', '', '', office, '', '45.4', '16.3', '4'].join('\t')
const FILES: Record<string, () => Response> = {
  'dump/HR.zip': () => new Response(zipBytes([{
    name: 'HR.txt',
    text: [
      place(1, 'Mošćenica', '14', '101', 45.4383, 16.3611),
      place(2, 'Silba', '19', '102', 44.3737, 14.6964),
      place(3, 'Petrinja', '14', '101', 45.4375, 16.29),
      place(4, 'Palit', '12', '103', 44.7735, 14.7563),
      place(7, 'Lučko', '21', '106', 45.7636, 15.8772),
      // Two of one name.
      place(5, 'Grab', '19', '104', 44.2833, 15.9),
      place(6, 'Grab', '15', '105', 43.6469, 16.7614),
    ].join('\n'),
  }]).buffer as ArrayBuffer),
  'admin2Codes.txt': () => new Response([
    'HR.14.101\tGrad Petrinja\tGrad Petrinja\t1', 'HR.19.102\tZadar\tZadar\t2', 'HR.12.103\tPalit\tPalit\t3',
    'HR.19.104\tGračac Općina\tGracac Opcina\t4', 'HR.15.105\tTown of Trilj\tTown of Trilj\t5', 'HR.21.106\tNovi Zagreb - zapad\tNovi Zagreb - zapad\t7', 'SI.01.1\tOther\tOther\t6',
  ].join('\n')),
  'zip/HR.zip': () => new Response(zipBytes([{ name: 'HR.txt', text: [code('23295', 'Silba', 'Silba'), code('51280', 'Palit', 'Rab'), code('44250', 'Petrinja', 'Petrinja')].join('\n') }]).buffer as ArrayBuffer),
}
const answer = (async (url: string) => Object.entries(FILES).find(([path]) => String(url).endsWith(path))?.[1]() ?? new Response('', { status: 404 })) as unknown as typeof fetch

const lit = (value: string | null): string => value === null ? 'NULL' : `'${value}'`
/** (id, settlement, postcode, street, number, lat, lon) */
const ROWS: Array<[string, string, string, string, string, number, number]> = [
  ['a', 'Mošćenica', '44253', 'Ante Starčevića', '153', 45.4371, 16.3561],
  ['b', 'Silba', '23295', 'Silba', '119', 44.3741, 14.698],
  ['c', 'Palit', '51280', 'Palit', '230', 44.774, 14.755],
  ['d', 'Petrinja', '44250', 'Gundulićeva', '1', 45.44, 16.28],
  ['e', 'Grab', '23440', 'Grab', '7', 44.29, 15.91],
  ['f', 'Grab', '21240', 'Donji Grab', '7', 43.65, 16.76],
  ['h', 'Lučko', '10250', 'Hojnikova', '3', 45.762, 15.875],
  // Of the name, but a hundred kilometres from the one GeoNames knows.
  ['g', 'Silba', '10000', 'Nova', '1', 45.8, 16],
]

describe('the municipality of a Croatian settlement (#357)', () => {
  let dir: string
  let docs: Array<Record<string, any>>
  let report: Awaited<ReturnType<typeof conflateCountry>>['report']
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-settlements-'))
    const stage = join(dir, 'stage', 'country=HR')
    mkdirSync(stage, { recursive: true })
    const staged = ROWS.map(([id, locality, postcode, street, number, lat, lon]) => {
      const row: Partial<Record<keyof StagingRow, string>> = {
        source_slug: lit('overture-hr'), source_id: lit(id), country: lit('HR'), locality: lit(locality), postcode: lit(postcode),
        street: lit(street), number: lit(number), lat: `${lat}::DOUBLE`, lon: `${lon}::DOUBLE`, placement: '\'rooftop\'', retired: 'false',
      }
      return `(${STAGING_COLUMN_NAMES.map(column => row[column as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
    })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const files = { country: 'HR', cacheDir: join(dir, 'cache'), approved: APPROVED, fetch: answer }
    const done = await conflateCountry({
      buildDir: dir,
      country: 'HR',
      sources: sourceTable([{ slug: 'overture-hr', provider: 'overture' }]),
      postTowns: await postTownsFile({ ...files, minCodes: 1 }),
      settlements: await settlementsOf(files),
    })
    report = done.report
    await clusterCountry({ buildDir: dir, country: 'HR' })
    docs = new TextDecoder().decode(Bun.zstdDecompressSync(await Bun.file(countryDocsFile(dir, 'HR')).bytes())).trim().split('\n').map(line => JSON.parse(line))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const townsOf = (street: string): string[] => docs.find(doc => doc.d_street === street)!.locality

  it('finds a street by it, and by the post office where the settlement is its own municipality', () => {
    expect(townsOf('Ante Starčevića')).toEqual(['moscenica', 'petrinja'])
    expect(townsOf('Silba')).toEqual(['silba', 'zadar'])
    expect(townsOf('Palit')).toEqual(['palit', 'rab'])
    expect(townsOf('Gundulićeva')).toEqual(['petrinja'])
    expect(townsOf('Hojnikova')).toEqual(['lucko', 'zagreb'])
    expect(report.settlementTowns).toBe(5)
  })

  it('tells two settlements of one name apart, and takes none from far away', () => {
    expect(townsOf('Grab')).toEqual(['grab', 'gracac'])
    expect(townsOf('Donji Grab')).toEqual(['grab', 'trilj'])
    expect(townsOf('Nova')).toEqual(['silba'])
  })

  it('shows the settlement, and keeps the id', () => {
    const street = docs.find(doc => doc.d_street === 'Ante Starčevića')!
    expect(street.d_locality).toBe('Mošćenica')
    expect(street.id).toBe(String(streetIdOfKey(canonicalStreetKey({ country: 'HR', locality: 'Mošćenica', street: 'Ante Starčevića' }))))
    expect(existsSync(join(dir, 'conflate', 'country=HR', 'settlements.tmp.parquet'))).toBe(false)
  })

  it('has nothing for a country whose register names the municipality, or without the source', async () => {
    expect(await settlementsOf({ country: 'FR', cacheDir: dir, approved: APPROVED, fetch: answer })).toBeUndefined()
    expect(await settlementsOf({ country: 'HR', cacheDir: dir, approved: new Set(), fetch: answer })).toBeUndefined()
  })
})
