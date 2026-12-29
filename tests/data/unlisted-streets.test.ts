import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { stageDir, stagedFile } from '../../app/Data/Staging'
import { findUnlistedStreets, hasUnlistedStreets, stageUnlistedStreets, typedStreet, UNLISTED_STREETS_MAPPING, unlistedSourceSlug } from '../../app/Data/UnlistedStreets'

/** Streets only Overture's businesses name (#390); Mexico's are in mexican-streets.test.ts. */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const RELEASE = '2026-12-16.0'
const [LAT, LON] = [38.72, -9.14]
/** About a metre north. */
const M = 1 / 111_320

type Address = [street: string, number: string, metres: number]

describe('streets only businesses name (#390)', () => {
  let root = ''
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-unlisted-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const quoted = (value: string): string => `'${value.replaceAll('\'', '\'\'')}'`
  /** Ids the build reads; the accuracy run keeps the others (`HELD_OUT`). */
  const read = (i: number): string => {
    for (let n = 0; ; n++) {
      const id = `b${i}-${n}`
      if (new Bun.CryptoHasher('md5').update(id).digest('hex') >= '08')
        return id
    }
  }

  async function build(name: string, addresses: Address[], businesses: Address[]): Promise<{ buildDir: string, country: string, businesses: string, version: string }> {
    const buildDir = join(root, name)
    mkdirSync(stageDir(buildDir, 'PT'), { recursive: true })
    const places = join(root, `${name}.parquet`)
    await duckdbExec(`COPY (SELECT street, number, 'PT-11' AS region, NULL::VARCHAR AS district, 'Lisboa' AS locality, NULL::VARCHAR AS postal_city, lat, lon FROM (VALUES ${addresses.map(([s, n, m]) => `(${quoted(s)}, ${quoted(n)}, ${LAT + m * M}::DOUBLE, ${LON}::DOUBLE)`).join(', ')}) v(street, number, lat, lon)) TO '${join(stageDir(buildDir, 'PT'), 'ine-pt.parquet')}' (FORMAT parquet);
COPY (SELECT * FROM (VALUES ${businesses.map(([s, n, m], i) => `('${read(i)}', {'primary': 'Secret Name'}, [{'freeform': ${quoted(`${s} ${n}`)}, 'country': 'PT', 'postcode': ''}], [{'dataset': 'meta'}], {'xmin': ${LON}::DOUBLE, 'xmax': ${LON}::DOUBLE, 'ymin': ${LAT + m * M}::DOUBLE, 'ymax': ${LAT + m * M}::DOUBLE})`).join(', ')}) t(id, names, addresses, sources, bbox)) TO '${places}' (FORMAT parquet)`)
    return { buildDir, country: 'PT', businesses: places, version: RELEASE }
  }

  it('is for the countries whose register lacks streets, each with its own source', () => {
    expect(['MX', 'PT', 'it'].map(hasUnlistedStreets)).toEqual([true, true, true])
    expect(['FR', 'US', 'HR'].map(hasUnlistedStreets)).toEqual([false, false, false])
    expect(unlistedSourceSlug('MX')).toBe('inegi-mx-denue')
    expect(unlistedSourceSlug('PT')).toBe('overture-places-pt')
    expect(UNLISTED_STREETS_MAPPING.sourceSlugs('PT')).toEqual([{ pattern: 'businesses', slug: 'overture-places-pt' }])
  })

  it('writes a short kind of street out, and takes only names that say what kind they are', () => {
    expect(typedStreet('PT', 'R. Robalo Gouveia')).toMatchObject({ shown: 'Rua Robalo Gouveia', own: true, words: ['robalo', 'gouveia'] })
    expect(typedStreet('CA', 'Rockingham Rd')).toMatchObject({ shown: 'Rockingham Rd', own: true })
    for (const none of ['Centro Comercial Colombo', 'Colombo', 'Rua', 'Rua do Polígono Industrial', 'Estrada Nacional']) expect(typedStreet('PT', none).own).toBe(false)
    for (const [road, own] of [['Strada Statale', false], ['Strada Statale 16', true], ['Via Nazionale', true]] as const) expect(typedStreet('IT', road).own).toBe(own)
    for (const [road, own] of [['Calle Carr. General', false], ['Carretera General Los Granados', true], ['Calle APDO. DE CORREOS', false]] as const) expect(typedStreet('ES', road).own).toBe(own)
  })

  it('finds a street with two houses, and none that the register writes otherwise', async () => {
    const options = await build('new', [
      ['Rua Augusta', '1', 0], ['Rua Primeiro de Maio', '10', 5000], ['Rua António José de Almeida', '3', 8000], ['Rua António José de Almeida', '5', 8060], ['Rua do Carmo', '2', 12_000],
    ], [
      ['R. Robalo Gouveia', '4', 1000], ['Rua Robalo Gouveia', '6', 1040],
      // One house; a name the register has near, in other words; its houses on another street; a street of the town elsewhere.
      ['Rua Nova', '1', 1500], ['Rua 1 de Maio', '12', 5010], ['Rua 1 de Maio', '14', 5050], ['Rua da Escola', '3', 8001], ['Rua da Escola', '5', 8061], ['Rua do Carmo', '20', 1100], ['Rua do Carmo', '22', 1140],
    ])
    expect(await findUnlistedStreets(options)).toMatchObject({ houses: 9, streets: 1, gained: 2 })
    expect(await stageUnlistedStreets({ buildDir: options.buildDir, country: 'PT', version: RELEASE, changed: true, blockedSlugs: [] })).toMatchObject({ rowsStaged: 2 })
    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT DISTINCT street, locality, number, country, source_slug FROM read_parquet('${stagedFile(options.buildDir, 'PT', UNLISTED_STREETS_MAPPING.name)}')`))
    expect(rows).toEqual([{ street: 'Rua Robalo Gouveia', locality: 'Lisboa', number: null, country: 'PT', source_slug: 'overture-places-pt' }])
  })

  it('refuses a country without the step', async () => {
    const options = await build('none', [['Rua Augusta', '1', 0]], [['Rua Nova', '1', 0]])
    await expect(findUnlistedStreets({ ...options, country: 'FR' })).rejects.toThrow('FR takes no streets')
  })
})
