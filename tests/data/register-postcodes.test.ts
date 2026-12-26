import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conflateCountry, conflatedFile, streetKeysFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { type RegisterPostcodeFile, registerPostcodeFile } from '../../app/Data/RegisterPostcodes'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { zipBytes } from '../fixtures/ip'

/** Postcodes from a register's own file (#348). Places are Estonia's; the houses and their codes are invented. */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const lit = (value: string | null): string => value === null ? 'NULL::VARCHAR' : `'${value.replaceAll('\'', '\'\'')}'`

interface Entry { code: string, name: string, place: string, lat: number, lon: number }
interface House { street: string | null, number: string, town: string, lat: number, lon: number, postcode?: string }

describe('postcodes a register publishes apart (#348)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-register-postcodes-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const approved = new Set(['ads-ee-postcodes'])
  const answering = (text: string, status = 200): typeof fetch =>
    (async () => new Response(zipBytes([{ name: 'sihtnumbrid.csv', text, date: '2026-12-05' }]), { status })) as unknown as typeof fetch

  /** The file as the register writes it: its own projection, two decimals, the county and town before the address. */
  async function csv(entries: Entry[]): Promise<string> {
    const values = entries.map((e, i) => `(${i}, ${e.lat}, ${e.lon})`).join(', ')
    const points = await Array.fromAsync(duckdbRows<{ x: number, y: number }>(`INSTALL spatial; LOAD spatial; SELECT round(ST_X(p), 2) AS x, round(ST_Y(p), 2) AS y FROM (SELECT i, ST_Transform(ST_Point(lon, lat), 'EPSG:4326', 'EPSG:3301', true) AS p FROM (VALUES ${values}) t(i, lat, lon)) ORDER BY i`))
    return ['ADR_ID;SIHTNUMBER;LAHIAADRESS;TAISAADRESS;VIITEPUNKT_X;VIITEPUNKT_Y', ...entries.map((e, i) => [i, e.code, e.name, `Harju maakond, ${e.place}, ${e.name}`, points[i]!.x, points[i]!.y].join(';'))].join('\r\n')
  }

  async function conflate(name: string, houses: House[], postcodes?: RegisterPostcodeFile) {
    const buildDir = join(dir, name, postcodes ? 'with' : 'without')
    const stage = join(buildDir, 'stage', 'country=EE')
    mkdirSync(stage, { recursive: true })
    const staged = houses.map((h, i) => {
      const row: Partial<Record<keyof StagingRow, string>> = {
        source_slug: lit('reg'), source_id: lit(`a${String(i).padStart(2, '0')}`), country: lit('EE'), locality: lit(h.town), postcode: lit(h.postcode ?? null), street: lit(h.street), number: lit(h.number),
        lat: `${h.lat}::DOUBLE`, lon: `${h.lon}::DOUBLE`, placement: '\'rooftop\'', retired: 'false',
      }
      return `(${STAGING_COLUMN_NAMES.map(column => row[column as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
    })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const { report } = await conflateCountry({ buildDir, country: 'EE', sources: sourceTable([{ slug: 'reg', provider: 'national' }]), postcodes })
    const rows = await Array.fromAsync(duckdbRows<{ id: string, postcode: string | null }>(`SELECT CAST(street_id AS VARCHAR) AS id, postcode FROM read_parquet('${conflatedFile(buildDir, 'EE')}') ORDER BY source_id`))
    const keys = await Array.fromAsync(duckdbRows<{ street_key: string }>(`SELECT street_key FROM read_parquet('${streetKeysFile(buildDir, 'EE')}') ORDER BY street_key`))
    return { report, rows, keys: keys.map(k => k.street_key) }
  }

  it('takes the code of the entry an address stands on, of the one with its name, or of three neighbours, and changes no id', async () => {
    const entries: Entry[] = [
      { code: '76607', name: 'Pargi tn 2b', place: 'Keila linn', lat: 59.31, lon: 24.41 },
      { code: '76608', name: 'Pärnu mnt 10', place: 'Keila linn', lat: 59.32, lon: 24.42 },
      { code: '75401', name: 'Risti', place: 'Saku vald, Kiisa küla', lat: 59.2, lon: 24.6 },
      // The same farm name in another village, and one name twice in a town with two codes.
      { code: '94759', name: 'Risti', place: 'Saku vald, Kurtna küla', lat: 59.201, lon: 24.601 },
      { code: '11111', name: 'Aia tn 1', place: 'Tallinn, Pirita linnaosa', lat: 59.46, lon: 24.83 }, { code: '11112', name: 'Aia tn 1', place: 'Tallinn, Pirita linnaosa', lat: 59.465, lon: 24.83 },
      // Three that agree, and three that do not.
      ...[1, 2, 3].map(n => ({ code: '65001', name: `Uus tn ${n}`, place: 'Võru linn', lat: 57.84 + n * 0.0001, lon: 27 })),
      ...[1, 2, 3].map(n => ({ code: `6500${n + 1}`, name: `Vana tn ${n}`, place: 'Võru linn', lat: 57.85 + n * 0.0001, lon: 27 })),
    ]
    const houses: House[] = [
      { street: 'Pargi tänav', number: '2b', town: 'Keila linn', lat: 59.31, lon: 24.41 },
      // A flat has the point of its house and no entry of its own; a house drawn elsewhere has its name.
      { street: null, number: 'Kuur', town: 'Keila linn', lat: 59.31, lon: 24.41 },
      { street: 'Pärnu maantee', number: '10', town: 'Keila linn', lat: 59.3205, lon: 24.421 },
      { street: null, number: 'Risti', town: 'Kiisa küla', lat: 59.2004, lon: 24.6004 },
      { street: 'Aia tänav', number: '1', town: 'Pirita linnaosa', lat: 59.4625, lon: 24.83 },
      { street: 'Uus tänav', number: '9', town: 'Võru linn', lat: 57.84025, lon: 27 },
      { street: 'Vana tänav', number: '9', town: 'Võru linn', lat: 57.85025, lon: 27 },
      // Beyond the three, and one that has a code.
      { street: 'Uus tänav', number: '20', town: 'Võru linn', lat: 57.8407, lon: 27 },
      { street: 'Pargi tänav', number: '4', town: 'Keila linn', lat: 59.31, lon: 24.41, postcode: '76600' },
    ]
    const cacheDir = join(dir, 'ee', 'cache')
    const file = (await registerPostcodeFile({ country: 'EE', cacheDir, approved, fetch: answering(await csv(entries)), minRows: 1 }))!
    expect(file.version).toBe('2026-12-05')
    const before = await conflate('ee', houses)
    const after = await conflate('ee', houses, file)
    expect(after.rows.map(r => r.postcode ?? '')).toEqual(['76607', '76607', '76608', '75401', '', '65001', '', '', '76600'])
    expect(after.rows.map(r => r.id)).toEqual(before.rows.map(r => r.id))
    expect(after.keys).toEqual(before.keys)
    expect(after.report.postcodes).toEqual({ missing: 8, filled: 5, byPoint: 2, byName: 2, byNeighbours: 1, checked: 1, right: 1 })
    // Made once: a second step of the build downloads nothing.
    const again = await registerPostcodeFile({ country: 'EE', cacheDir, approved, fetch: answering('', 500) })
    expect(again).toEqual(file)
  })

  it('refuses a cut-off or failed download, and leaves nothing behind', async () => {
    const text = await csv([{ code: '76607', name: 'Pargi tn 2b', place: 'Keila linn', lat: 59.31, lon: 24.41 }])
    const options = { country: 'EE', cacheDir: join(dir, 'broken'), approved }
    await expect(registerPostcodeFile({ ...options, fetch: answering(text) })).rejects.toThrow('1 addresses with a postcode, fewer than the 1000000 expected')
    await expect(registerPostcodeFile({ ...options, cacheDir: join(dir, 'failed'), fetch: answering(text, 503) })).rejects.toThrow('download answered 503')
  })

  it('makes nothing for another country, or without its licence', async () => {
    const options = { cacheDir: join(dir, 'none'), fetch: (() => { throw new Error('no download') }) as unknown as typeof fetch }
    expect(await registerPostcodeFile({ ...options, country: 'LV', approved })).toBeUndefined()
    expect(await registerPostcodeFile({ ...options, country: 'EE', approved: new Set() })).toBeUndefined()
  })
})
