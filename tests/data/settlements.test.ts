import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clusterCountry, countryDocsFile } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { postTownsFile } from '../../app/Data/PostTowns'
import { lithuanianGenitives, settlementsOf, writeSettlementTowns } from '../../app/Data/Settlements'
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

describe('the municipality of a Serbian settlement (#361)', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-serbia-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const row = (id: number, name: string, feature: string, municipality: string, lat: number, lng: number): string =>
    [id, name, name, '', lat, lng, feature === 'ADM3' ? 'A' : 'P', feature, 'RS', '', 'VO', '1', municipality, '', 0, '', '', 'Europe/Belgrade', '2026-01-01'].join('\t')
  // The municipalities come after their settlements, as they may in the file.
  const TABLE = [
    row(1, 'Subotica', 'PPLA2', '80438', 46.1, 19.6667), row(2, 'Palić', 'PPL', '80438', 46.1065, 19.7565), row(3, 'Kelebija', 'PPL', '80438', 46.163, 19.62),
    row(4, 'Zemun', 'PPLA3', '70157', 44.8458, 20.4011), row(5, 'Batajnica', 'PPL', '70157', 44.9033, 20.2803),
    row(6, 'Niš', 'PPLA2', '', 43.3247, 21.9033), row(7, 'Brzi Brod', 'PPL', '71331', 43.308, 21.97),
    row(8, 'Trnava', 'PPL', '70033', 43.95, 20.4), row(9, 'Trnava', 'PPL', '80438', 45.99, 19.55),
    row(20, 'Opština Subotica', 'ADM3', '80438', 46.05, 19.65), row(21, 'Opština Beograd-Zemun', 'ADM3', '70157', 44.88, 20.3), row(22, 'Opština Niš-Medijana', 'ADM3', '71331', 43.31, 21.94), row(23, 'Čačak-grad', 'ADM3', '70033', 43.9, 20.35),
  ].join('\n')
  const fetchTable = (async (url: string) => String(url).endsWith('dump/RS.zip') ? new Response(zipBytes([{ name: 'RS.txt', text: TABLE }]).buffer as ArrayBuffer) : new Response('', { status: 404 })) as unknown as typeof fetch

  it('comes from the table of the country, whatever the name has around it', async () => {
    const settlements = await settlementsOf({ country: 'RS', cacheDir: dir, approved: APPROVED, fetch: fetchTable })
    expect(settlements!.map(({ key, municipality }) => [key, municipality])).toEqual([
      ['subotica', 'Subotica'], ['palic', 'Subotica'], ['kelebija', 'Subotica'], ['zemun', 'Zemun'], ['batajnica', 'Zemun'], ['brzi brod', 'Niš'], ['trnava', 'Čačak'], ['trnava', 'Subotica'],
    ])
  })

  it('tells namesakes apart without a postcode, and asks the settlements around where none has the name', async () => {
    const settlements = (await settlementsOf({ country: 'RS', cacheDir: dir, approved: APPROVED, fetch: fetchTable }))!
    const rows = [
      ['PALIĆ', 46.1, 19.76], ['PALIĆ', 46.11, 19.77], ['SUBOTICA', 46.1, 19.66], ['DONJI GRAD', 46.08, 19.66], ['BATAJNICA', 44.9, 20.28],
      ['TRNAVA', 43.951, 20.401], ['TRNAVA', 45.991, 19.551],
      // In no table: three settlements of Subotica are nearest to the first, and too few are near the second.
      ['ŠUPLJAK', 46.13, 19.7], ['NIGDE', 43.31, 21.95],
    ].map(([town, lat, lon]) => `('${town}', NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE)`).join(', ')
    const out = join(dir, 'towns.parquet')
    expect(await writeSettlementTowns('RS', `(SELECT * FROM (VALUES ${rows}) t(locality, postcode, lat, lon))`, settlements, out)).toBe(5)
    const towns = await Array.fromAsync(duckdbRows<{ locality: string, town: string }>(`SELECT locality, town FROM read_parquet('${out}') ORDER BY locality, cell_lat`))
    expect(towns.map(({ locality, town }) => [locality, town])).toEqual([['BATAJNICA', 'Zemun'], ['PALIĆ', 'Subotica'], ['TRNAVA', 'Čačak'], ['TRNAVA', 'Subotica'], ['ŠUPLJAK', 'Subotica']])
  })
})

describe('Lithuanian villages, registered in the genitive (#365)', () => {
  it('knows the genitive of a name', () => {
    for (const [name, genitive] of [
      ['Rinkuškiai', 'Rinkuškių'], ['Jankovicai', 'Jankovicų'], ['Mikališkės', 'Mikališkių'], ['Palūšė', 'Palūšės'], ['Domeikava', 'Domeikavos'],
      ['Užupis', 'Užupio'], ['Paežerys', 'Paežerio'], ['Juodkrantė', 'Juodkrantės'], ['Alytus', 'Alytaus'], ['Beržynas', 'Beržyno'], ['Naujamiestis', 'Naujamiesčio'],
      ['Didieji Gulbinai', 'Didžiųjų Gulbinų'], ['Naujoji Vilnia', 'Naujosios Vilnios'], ['Senasis Daugėliškis', 'Senojo Daugėliškio'], ['Kazlų Rūda', 'Kazlų Rūdos'], ['Pagiriai II', 'Pagirių II'], ['Neveronys', 'Neveronių'],
    ] as const)
      expect(lithuanianGenitives(name), name).toContain(genitive)
    expect(lithuanianGenitives('Vileikiu')).toEqual([])
  })

  it('finds the village near whose genitive the register writes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-lithuania-'))
    try {
      const line = (id: number, name: string, lat: number, lng: number): string => [id, name, name, '', lat, lng, 'P', 'PPL', 'LT', '', '60', '', '', '', 0, '', '', 'Europe/Vilnius', '2026-01-01'].join('\t')
      const table = (async () => new Response(zipBytes([{ name: 'LT.txt', text: [line(1, 'Rinkuškiai', 56.21, 24.77), line(2, 'Pagiriai', 54.59, 25.18), line(3, 'Avižieniai', 54.75, 25.19)].join('\n') }]).buffer as ArrayBuffer)) as unknown as typeof fetch
      const settlements = (await settlementsOf({ country: 'LT', cacheDir: join(dir, 'cache'), approved: APPROVED, fetch: table }))!
      const rows = `(VALUES ('Rinkuškių k.', '41188', 56.209, 24.771), ('Pagirių mstl.', '14117', 54.591, 25.181), ('Pagirių k.', '57000', 55.35, 24.4), ('Vilniaus m.', '01141', 54.68, 25.28)) t(locality, postcode, lat, lon)`
      const out = join(dir, 'towns.parquet')
      // The other Pagirių k. is a hundred kilometres off, and the town of Vilnius has its name from the profile.
      expect(await writeSettlementTowns('LT', rows, settlements, out)).toBe(2)
      expect(await Array.fromAsync(duckdbRows(`SELECT locality, town FROM read_parquet('${out}') ORDER BY 1`))).toEqual([{ locality: 'Pagirių mstl.', town: 'Pagiriai' }, { locality: 'Rinkuškių k.', town: 'Rinkuškiai' }])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
