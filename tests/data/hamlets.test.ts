import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { findHamlets, HAMLETS_MAPPING, hamletsOf, hasHamlets, stageHamlets } from '../../app/Data/Hamlets'
import { stageDir, stagedFile } from '../../app/Data/Staging'
import { zipBytes } from '../fixtures/ip'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const [LAT, LON] = [48.04, 11.96]
/** About a metre north. */
const M = 1 / 111_320
const GRAFING = '09175122'

/** One line of GeoNames' table, `metres` north of Grafing's market square. */
const line = (id: number, name: string, metres: number, more: { kind?: string, land?: string, code?: string, at?: readonly [number, number] } = {}): string => {
  const [lat, lon] = more.at ?? [LAT, LON]
  const kind = more.kind ?? 'PPL'
  return [id, name, name, '', lat + metres * M, lon, kind.startsWith('P') ? 'P' : 'S', kind, 'DE', '', more.land ?? '02', '091', '09175', more.code ?? GRAFING, 0, '', 500, 'Europe/Berlin', '2026-01-0'].join('\t') + (id % 9 + 1)
}

describe('hamlets without a named street (#486)', () => {
  let root = ''
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-hamlets-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('is for Bavaria and Sweden, whose sources lack houses', () => {
    expect(['DE', 'de', 'SE', 'AT', 'US'].map(hasHamlets)).toEqual([true, true, true, false, false])
    expect(HAMLETS_MAPPING.sourceSlugs('DE')).toEqual([{ pattern: 'geonames', slug: 'geonames-de' }])
  })

  it('reads villages and farms with their municipality, no quarter, former place or note', () => {
    const lines = [line(1, 'Haidling', 0), line(2, 'Thalhof', 0, { kind: 'FRM' }), line(3, 'Altstadt', 0, { kind: 'PPLX' }), line(4, 'Wüstung', 0, { kind: 'PPLH' }),
      line(5, 'Lohhof', 0, { land: '06' }), line(6, 'Hangar 2', 0), line(7, 'Hof (Ruine)', 0), line(8, 'Ohne', 0, { code: '' }), line(9, 'Wolfersdorf b. Kastl', 0), '']
    expect(hamletsOf('DE', lines).map(({ name, fold, code }) => [name, fold, code])).toEqual([['Haidling', 'haidling', GRAFING], ['Thalhof', 'thalhof', GRAFING], ['Wolfersdorf bei Kastl', 'wolfersdorf bei kastl', GRAFING]])
  })

  it('stages those no street is near and nothing knows, in the town of their municipality', async () => {
    const buildDir = join(root, 'build')
    const cacheDir = join(root, 'geonames')
    mkdirSync(stageDir(buildDir, 'DE'), { recursive: true })
    const streets: Array<[street: string, district: string | null, locality: string, metres: number, region: string]> = [
      ['Marktplatz', null, 'Grafing bei München', 0, 'BY'], ['Rotter Straße', null, 'Grafing bei München', 400, 'BY'], ['Am Stadion', null, 'Grafing bei München', 300, 'BY'], ['Endfelln', 'Endfelln', 'Grafing bei München', 4000, 'BY'], ['Dorfstraße', 'Neuses am Sand', 'Grafing bei München', 3000, 'BY'],
      ['Lindenweg', null, 'Aßling', 9000, 'BY'], ['Hainham', 'Hainham', 'Aßling', 12_000, 'BY'], ['Haidling', null, 'Kassel', 6000, 'HE'],
    ]
    await duckdbExec(`COPY (SELECT street, district, 'x' AS source_id, region, locality, lat, lon FROM (VALUES ${streets.map(([s, d, l, m, r]) => `('${s}', ${d ? `'${d}'` : 'NULL::VARCHAR'}, '${l}', ${LAT + m * M}::DOUBLE, ${LON}::DOUBLE, '${r}')`)}) t(street, district, locality, lat, lon, region)) TO '${join(stageDir(buildDir, 'DE'), 'de-by-streets.parquet')}' (FORMAT parquet)`)
    const table = [
      line(1, 'Grafing', 700), line(2, 'Haidling', 6000), line(3, 'Eisendorf', 200), line(4, 'Neuses', 3500), line(5, 'Hainham', 12_900, { code: '09175111' }),
      line(6, 'Thalhof', 10_000, { kind: 'FRM', code: '09175111' }), line(7, 'Weit', 60_000, { code: '09999999' }), line(8, 'Oberöd', 8800), line(9, 'Endfellen', 4100),
      // Two places of one name in one town.
      line(10, 'Hub', 7000), line(11, 'Hub', 11_000),
    ].join('\n')
    const archive = zipBytes([{ name: 'DE.txt', text: table }])
    let asked = 0
    const options = { buildDir, country: 'DE', cacheDir, fetch: (async () => { asked++; return new Response(archive) }) as unknown as typeof fetch }
    const { report, changed } = await findHamlets(options)
    // `Oberöd` is Grafing's by its number, though its only street near is one of Aßling.
    expect(report).toMatchObject({ version: '2026-01-09', hamlets: 11, added: 3 })
    expect(changed).toBe(true)
    expect(await stageHamlets({ buildDir, country: 'DE', version: report.version, changed, blockedSlugs: [] })).toMatchObject({ rowsStaged: 3 })
    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT street, district, locality, region, number, source_slug FROM read_parquet('${stagedFile(buildDir, 'DE', 'hamlets')}') ORDER BY street`))
    const row = (street: string, locality: string): Record<string, unknown> => ({ street, district: street, locality, region: 'BY', number: null, source_slug: 'geonames-de' })
    expect(rows).toEqual([row('Haidling', 'Grafing bei München'), row('Oberöd', 'Grafing bei München'), row('Thalhof', 'Aßling')])

    // The same input keeps what is there, and asks GeoNames for nothing.
    expect(await findHamlets(options)).toEqual({ report, changed: false })
    expect(asked).toBe(1)
  })

  it('gives a Swedish hamlet the postal town that all streets around it have (#487)', async () => {
    // The build that has Bavaria's from another day.
    const buildDir = join(root, 'build')
    const at = [56.6, 14.88] as const
    const cacheDir = join(root, 'geonames-se')
    mkdirSync(stageDir(buildDir, 'SE'), { recursive: true })
    // Seven streets of Urshult, then seven of Tingsryd; the business of `Norrhult` lies far from its farm.
    const streets = [...Array.from({ length: 7 }, (_, i) => [`Urväg ${'abcdefg'[i]}`, i % 2 ? 'URSHULT' : 'Urshult', i * 200]), ...Array.from({ length: 7 }, (_, i) => [`Tingväg ${'abcdefg'[i]}`, 'Tingsryd', 12_000 + i * 200]), ['Norrhult', 'Urshult', 5000]] as Array<[string, string, number]>
    await duckdbExec(`COPY (SELECT street, NULL::VARCHAR AS district, 'x' AS source_id, NULL::VARCHAR AS region, locality, lat, lon FROM (VALUES ${streets.map(([s, l, m]) => `('${s}', '${l}', ${at[0] + m * M}::DOUBLE, ${at[1]}::DOUBLE)`)}) t(street, locality, lat, lon)) TO '${join(stageDir(buildDir, 'SE'), 'business-streets.parquet')}' (FORMAT parquet)`)
    const table = [line(1, 'Björkeryd', -3000, { at, code: '' }), line(2, 'Mellan', 7000, { at }), line(3, 'Norrhult', -4000, { at }), line(4, 'Höghult', 16_000, { at, kind: 'FRM', land: '12' })].join('\n')
    const options = { buildDir, country: 'SE', cacheDir, fetch: (async () => new Response(zipBytes([{ name: 'SE.txt', text: table }]))) as unknown as typeof fetch }
    const { report, changed } = await findHamlets(options)
    expect(report).toMatchObject({ version: '2026-01-05', hamlets: 4, added: 2 })
    expect(await stageHamlets({ buildDir, country: 'SE', version: report.version, changed, blockedSlugs: [] })).toMatchObject({ rowsStaged: 2 })
    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT street, locality, region, source_slug FROM read_parquet('${stagedFile(buildDir, 'SE', 'hamlets')}') ORDER BY street`))
    expect(rows).toEqual([{ street: 'Björkeryd', locality: expect.stringMatching(/^urshult$/i), region: null, source_slug: 'geonames-se' }, { street: 'Höghult', locality: 'Tingsryd', region: null, source_slug: 'geonames-se' }])
  })

  it('refuses a country whose register has its houses', async () => {
    expect(findHamlets({ buildDir: root, country: 'AT', cacheDir: root })).rejects.toThrow('takes no hamlets')
  })
})
