import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { mexicanStreetShown, mexicanStreetWords, namesMexicanStreet } from '../../app/Data/MexicanStreets'
import { stageDir, stagedFile } from '../../app/Data/Staging'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { currentUnlistedStreets, findUnlistedStreets, stageUnlistedStreets, UNLISTED_STREETS_MAPPING } from '../../app/Data/UnlistedStreets'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const VERSION = '2026-12-27'
/** About a metre north. */
const M = 1 / 111_320

describe('Mexico\'s streets that no address names (#389)', () => {
  let root = ''
  let directory = ''
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-mx-streets-'))
    directory = join(root, 'denue.parquet')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  type Address = [street: string, town: string, lat: number, lon: number]
  type House = [street: string, number: string, lat: number, lon: number]
  async function build(name: string, addresses: Address[], houses: House[]): Promise<{ buildDir: string, country: string, businesses: string, version: string }> {
    const buildDir = join(root, name)
    mkdirSync(stageDir(buildDir, 'MX'), { recursive: true })
    const q = (s: string): string => `'${s.replaceAll('\'', '\'\'')}'`
    await duckdbExec(`COPY (SELECT street, 'MX-AGU' AS region, NULL::VARCHAR AS district, town AS locality, NULL::VARCHAR AS postal_city, lat, lon FROM (VALUES ${addresses.map(([s, t, lat, lon]) => `(${q(s)}, ${q(t)}, ${lat}::DOUBLE, ${lon}::DOUBLE)`).join(', ')}) v(street, town, lat, lon)) TO '${join(stageDir(buildDir, 'MX'), 'overture-addresses.parquet')}' (FORMAT parquet);
COPY (SELECT row_number() OVER () AS line, 0 AS reading, * FROM (VALUES ${houses.map(([s, n, lat, lon]) => `(${q(n)}, ${q(s)}, ${lat}::DOUBLE, ${lon}::DOUBLE)`).join(', ')}) v(number, street, lat, lon)) TO '${directory}' (FORMAT parquet)`)
    return { buildDir, country: 'MX', businesses: directory, version: VERSION }
  }

  it('compares names without kind, side and title', () => {
    expect(mexicanStreetWords('Av. Lic. Benito Juárez Sur')).toEqual(['benito', 'juarez'])
    expect(mexicanStreetWords('CALLE DÉCIMA PRIMERA ORIENTE')).toEqual(['11'])
    expect(mexicanStreetWords('PRIVADA 11 ORIENTE')).toEqual(['11'])
    expect(mexicanStreetWords('CALLE PRIMERA DE MAYO')).toEqual(['1', 'mayo'])
    expect(mexicanStreetWords('AVENIDA 11A. SUR ORIENTE')).toEqual(['11'])
    expect(mexicanStreetWords('CALLE VEINTIUNO')).toEqual(['21'])
    expect(mexicanStreetWords('CALLE 5B')).toEqual(['5b'])
    expect(mexicanStreetWords('CALLE GENERAL PEDRO MA ANAYA')).toEqual(['pedro', 'maria', 'anaya'])
    expect(namesMexicanStreet('CALLE SENDERO DEL FRESNO')).toBe(true)
    expect(namesMexicanStreet('CALLE 5B')).toBe(true)
    expect(namesMexicanStreet('CIRCUITO INTERIOR')).toBe(true)
    for (const none of ['AREA VERDE', 'CALLE', 'CALLE NORTE', 'CALLE MANZANA 5', 'KM 12', 'CALLE PASILLO DEL MERCADO', 'PROLONGACION UNIDAD HABITACIONAL', 'CERRADA MANZANA O EDIFICACION CONTIGUA', 'TERRENO BALDIO']) expect(namesMexicanStreet(none)).toBe(false)
  })

  it('shows one kind of street, the name\'s own', () => {
    expect(mexicanStreetShown('AVENIDA AV MULTIPARQUE')).toBe('AVENIDA MULTIPARQUE')
    expect(mexicanStreetShown('CALLE BLVRD PRADOS DE ARAGON')).toBe('BOULEVARD PRADOS DE ARAGON')
    expect(mexicanStreetShown('CALLE PROLONGACIÓN HERIBERTO ENRÍQUEZ')).toBe('PROLONGACIÓN HERIBERTO ENRÍQUEZ')
    expect(mexicanStreetShown('CARRETERA CARRETERA A ANAHUAC')).toBe('CARRETERA A ANAHUAC')
    expect(mexicanStreetShown('PRIVADA PDA EL QUETZAL')).toBe('PRIVADA EL QUETZAL')
    expect(mexicanStreetShown('CALLE PASEO DE LOS NOGALES')).toBe('PASEO DE LOS NOGALES')
    expect(mexicanStreetShown('CALLE CAMINO A SAN LORENZO')).toBe('CAMINO A SAN LORENZO')
    for (const name of ['CARRETERA CARRIZAL', 'PRIVADA PRIVANZA', 'CALLE PASEO', 'AVENIDA PASEO DE LA REFORMA', 'CALLE CAMINOS DEL SUR', 'AVENIDA AVIACION', 'CALLE PRIVADA', 'CIRCUITO SANTA ELENA']) expect(mexicanStreetShown(name)).toBe(name)
  })

  it('finds a street of a neighbourhood without addresses, with the town of the nearest one', async () => {
    const options = await build('new', [['CALLE MORELOS', 'Aguascalientes', 21.88, -102.29], ['CALLE MORELOS', 'Calvillo', 21.9, -102.29]], [
      ['CALLE SENDERO DEL FRESNO', '6', 21.88 + 600 * M, -102.29], ['CALLE SENDERO DEL FRESNO', '8', 21.88 + 620 * M, -102.29],
      // One house is enough where the register has nothing, but none is without a town.
      ['CALLE PAMPLONA', '118', 21.88 + 900 * M, -102.29], ['CALLE LEJANA', '1', 25, -110],
    ])
    expect(await findUnlistedStreets(options)).toMatchObject({ houses: 4, unknown: 4, placeless: 1, streets: 2, gained: 3 })
    const staged = await stageUnlistedStreets({ buildDir: options.buildDir, country: 'MX', version: VERSION, changed: true, blockedSlugs: [] })
    expect(staged).toMatchObject({ mapping: 'unlisted-streets', rowsStaged: 3 })
    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT * FROM read_parquet('${stagedFile(options.buildDir, 'MX', UNLISTED_STREETS_MAPPING.name)}') ORDER BY street, lat`))
    expect(Object.keys(rows[0]!).sort()).toEqual([...STAGING_COLUMN_NAMES].sort())
    expect(rows.map(r => [r.street, r.locality, r.region, r.number, r.source_slug])).toEqual([
      ['CALLE PAMPLONA', 'Aguascalientes', 'MX-AGU', null, 'inegi-mx-denue'],
      ['CALLE SENDERO DEL FRESNO', 'Aguascalientes', 'MX-AGU', null, 'inegi-mx-denue'],
      ['CALLE SENDERO DEL FRESNO', 'Aguascalientes', 'MX-AGU', null, 'inegi-mx-denue'],
    ])
  })

  it('adds no street the register has under another spelling or kind', async () => {
    const register = ['CALLE PUERTO YABAROS', 'CALLE JOSÉ MARÍA MORELOS', 'AVENIDA ESTANISLAO RAMÍREZ R.', 'PRIVADA 11 ORIENTE', 'CALLE XICOTÉNCATL', 'CALLE RÍO GRIJALVA', 'CALLE CAMINO VIEJO A HUIXQUILUCAN', 'CALLE 3', 'PASEO DE LA MARINA']
    const written = ['CALLE PUERTO YAVAROS', 'CALLE MORELOS', 'AVENIDA ESTANISLAO RAMIREZ RUIZ', 'CALLE DECIMA PRIMERA ORIENTE', 'CALLE XICOTENCALT', 'AVENIDA RÍO GRIJALVA', 'CALLE A HUIXQUILUCAN', 'CALLE TRES', 'BOULEVARD BOULEVAR MARINA']
    const options = await build('spelled', register.map((s, i) => [s, 'Aguascalientes', 21.88 + i * 5 * M, -102.29]), written.flatMap((s, i): House[] => [[s, '1', 21.88 + i * 5 * M, -102.29], [s, '2', 21.88 + i * 5 * M, -102.2901]]))
    expect(await findUnlistedStreets(options)).toMatchObject({ houses: 18, streets: 0 })
  })

  it('wants two houses of a street between others, and tells numbers apart', async () => {
    const options = await build('between', [['CALLE CERRO MONA', 'Aguascalientes', 21.88, -102.29], ['CALLE 5', 'Aguascalientes', 21.88, -102.2901]], [
      ['CALLE CERRO OLIMPO', '396', 21.88, -102.29], ['CALLE CERRO OLIMPO', '398', 21.8801, -102.29], ['CALLE 7', '1', 21.88, -102.29], ['CALLE 7', '3', 21.8801, -102.29],
      ['CALLE COLONIA CENTRO', '1', 21.88, -102.29],
    ])
    expect(await findUnlistedStreets(options)).toMatchObject({ unknown: 5, writtenOtherwise: 0, streets: 2, gained: 4 })
  })

  it('keeps what it found from the same inputs, and refuses to run without addresses', async () => {
    const options = await build('again', [['CALLE MORELOS', 'Aguascalientes', 21.88, -102.29]], [['CALLE PAMPLONA', '118', 21.889, -102.29]])
    expect(await currentUnlistedStreets(options)).toBeNull()
    await findUnlistedStreets(options)
    expect(await currentUnlistedStreets(options)).toMatchObject({ streets: 1 })
    expect(await currentUnlistedStreets({ ...options, version: '2027-01-01' })).toBeNull()
    await expect(findUnlistedStreets({ ...options, buildDir: join(root, 'none') })).rejects.toThrow('stage them first')
    expect(UNLISTED_STREETS_MAPPING.sourceSlugs('US')).toEqual([])
  })
})
