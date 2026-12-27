import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { HOUSE_REGISTERS } from '../../app/Data/HouseRegisters'
import { DENUE_FILES, MEXICAN_BUSINESSES_SOURCE, prepareMexicanBusinesses } from '../../app/Data/MexicanBusinesses'
import { mappingForSource } from '../../app/Data/sources'
import matrixJson from '../../database/data/coverage-matrix.json'
import { zipBytes } from '../fixtures/ip'

setDefaultTimeout(60_000)

const HEADER = ['ID', 'NOM_ESTAB', 'TIPO_VIAL', 'NOM_VIAL', 'NUMERO_EXT', 'LETRA_EXT', 'TELEFONO', 'LATITUD', 'LONGITUD']
type Row = [kind: string, name: string, number: string, letter?: string]

describe('Mexico\'s directory of businesses (#383)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-denue-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** One state's archive as INEGI packs it: Latin-1, and a note beside the data. */
  function archive(rows: Row[]): Uint8Array {
    const lines = [HEADER, ...rows.map(([kind, street, number, letter = ''], i) => [String(i), 'TIENDA SECRETA', kind, street, number, letter, '5550000000', '21.88000', '-102.29000'])]
    return zipBytes([
      { name: 'metadatos/metadatos_denue.csv', text: 'DENUE' },
      { name: 'conjunto_de_datos/denue_inegi_01_.csv', bytes: Buffer.from(lines.map(line => line.map(cell => cell && `"${cell}"`).join(',')).join('\r\n'), 'latin1') },
    ])
  }
  const serving = (body: Uint8Array | string): typeof fetch => (async () => new Response(body, { headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/x-zip-compressed' } })) as unknown as typeof fetch

  it('has a cleared licence row, a file for every state, and no mapping that stages it', () => {
    expect((matrixJson as CoverageMatrix).sources.find(s => s.slug === MEXICAN_BUSINESSES_SOURCE)).toMatchObject({ country: 'MX', licenceRow: 'S87', status: 'conditional', shareAlike: false })
    expect(mappingForSource({ slug: MEXICAN_BUSINESSES_SOURCE, provider: 'national' })).toBeUndefined()
    expect(HOUSE_REGISTERS.MX!.slug).toBe(MEXICAN_BUSINESSES_SOURCE)
    expect(DENUE_FILES).toHaveLength(33)
  })

  it('reads the street, its number and the point, and nothing about the business', async () => {
    const zip = archive([
      ['CALLE', 'JOSÉ  MARÍA CHÁVEZ', '0120'], ['CALLE', 'JOSÉ MARÍA CHÁVEZ', '120'], ['AVENIDA', 'JUÁREZ', '1890', 'B'], ['OTRO (ESPECIFIQUE)', 'PROLONGACIÓN HIDALGO', '7'], ['', 'ZARAGOZA', '3'],
      ['CARRETERA', 'MÉXICO - QUERÉTARO KM 9.5', '8'], ['AVENIDA', 'CAMPO BELLO (CARRETERA A TUXCUECA KILÓMETRO 3)', '9'],
      // No street, or no number.
      ['CALLE', 'NINGUNO', '21'], ['CALLE', 'ALLENDE', '0'], ['CALLE', 'ALLENDE', ''], ['CALLE', 'ALLENDE', 'S/N'],
    ])
    const file = await prepareMexicanBusinesses({ version: '2026-12-27', dir: join(dir, 'out'), fetch: serving(zip), kept: null, files: ['01'], least: 3 })
    const rows = await Array.fromAsync(duckdbRows<{ line: number, reading: number, number: string, street: string, lat: number, lon: number }>(`SELECT line::INTEGER AS line, reading, number, street, lat, lon FROM read_parquet('${file}') ORDER BY line, reading`))
    expect(rows.filter(r => r.reading === 0).map(r => `${r.street} | ${r.number}`)).toEqual(['AVENIDA CAMPO BELLO | 9', 'CALLE JOSÉ MARÍA CHÁVEZ | 120', 'AVENIDA JUÁREZ | 1890B', 'CARRETERA MÉXICO - QUERÉTARO | 8', 'PROLONGACIÓN HIDALGO | 7', 'ZARAGOZA | 3'])
    expect(rows[0]).toMatchObject({ lat: 21.88, lon: -102.29 })
    // The other kinds come after the one written, and none twice.
    const juarez = rows.filter(r => r.number === '1890B').map(r => r.street)
    expect(juarez.slice(0, 2)).toEqual(['AVENIDA JUÁREZ', 'CALLE JUÁREZ'])
    expect(juarez.at(-1)).toBe('JUÁREZ')
    expect(new Set(juarez).size).toBe(juarez.length)
    const bytes = readFileSync(file)
    expect(bytes.includes('SECRETA') || bytes.includes('5550000000')).toBe(false)
  })

  it('refuses a page in place of an archive, and a cut-off download', async () => {
    const options = { version: '2026-12-27', kept: null, files: ['01'] }
    await expect(prepareMexicanBusinesses({ ...options, dir: join(dir, 'page'), fetch: serving('<html>') })).rejects.toThrow('no archive')
    const zip = archive([['CALLE', 'JUÁREZ', '1']])
    await expect(prepareMexicanBusinesses({ ...options, dir: join(dir, 'cut'), fetch: serving(zip) })).rejects.toThrow('1 houses, at least 2000000')
  })
})
