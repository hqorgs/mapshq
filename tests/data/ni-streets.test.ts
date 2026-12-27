import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { UsCitySource } from '../../app/Data/sources/us-cities'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource, readMappingSql, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { NI_STREET_SOURCES, prepareNiStreets } from '../../app/Data/sources/ni-streets'
import { renderMappingSql } from '../../app/Data/Staging'
import matrixJson from '../../database/data/coverage-matrix.json'

setDefaultTimeout(60_000)

const [ulster] = NI_STREET_SOURCES
let root: string

/** A square kilometre around a point of the Irish Grid. */
const outline = (Name: string, Band: string, x: number, y: number): Record<string, unknown> => ({
  type: 'Feature',
  properties: { Name, Band },
  geometry: { type: 'MultiPolygon', coordinates: [[[[x - 500, y - 500], [x + 500, y - 500], [x + 500, y + 500], [x - 500, y + 500], [x - 500, y - 500]]]] },
})
const SETTLEMENTS = [
  outline('BELFAST CITY', 'A', 334000, 374000),
  outline('METROPOLITAN CASTLEREAGH', 'C', 338000, 372000),
  outline('METROPOLITAN NEWTOWNABBEY', 'C', 334000, 382000),
  outline('DERRY CITY', 'B', 243000, 417000),
  outline('STRATHFOYLE', 'G', 247000, 420000),
  { ...outline('CRAIGAVON URBAN AREA including AGHACOMMON', 'C', 303000, 356000), geometry: { type: 'MultiPolygon', coordinates: [[[[299000, 352000], [310000, 352000], [310000, 360000], [299000, 360000], [299000, 352000]]]] } },
  outline('MILLTOWN (CO. DOWN)', 'H', 320000, 345000),
  outline('HELEN\'S BAY', 'G', 345900, 382500),
]

const staged = async (streets: readonly (readonly [string, number, number])[], source: UsCitySource = { ...ulster!, minRows: 1 }): Promise<Record<string, unknown>[]> => {
  const csv = `\uFEFFX,Y,STREETNAME,USRN,X_Coord,Y_Coord,OBJECTID\n${streets.map(([name, x, y], i) => `${x},${y},"${name}",${100 + i},${x},${y},${i}`).join('\n')}\n`
  const get = (async (url: string) => url.endsWith('.csv') ? new Response(csv) : Response.json({ type: 'FeatureCollection', features: SETTLEMENTS })) as unknown as typeof fetch
  const file = await prepareNiStreets({ version: '2026-12-27', dir: mkdtempSync(join(root, 'ni-')), sources: [source], fetch: get, kept: null })
  return Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT * FROM (${renderMappingSql(readMappingSql('ni-streets'), { input: file, country: 'GB' })}) ORDER BY source_id`))
}

describe('Northern Ireland\'s streets (#379)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-ni-streets-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('has a cleared licence row of its own', () => {
    const row = (matrixJson as CoverageMatrix).sources.find(s => s.slug === ulster!.slug)
    expect(row).toMatchObject({ country: 'GB', provider: 'national', tier: 'street', licenceRow: 'S84', status: 'conditional', shareAlike: false })
    expect(mappingForSource({ slug: ulster!.slug, provider: 'national' })?.name).toBe('ni-streets')
    expect(SOURCE_MAPPINGS['ni-streets']!.sourceSlugs('GB')).toEqual([{ pattern: 'gb/ni', slug: ulster!.slug }])
    expect(SOURCE_MAPPINGS['ni-streets']!.sourceSlugs('IE')).toEqual([])
  })

  it('puts a street in the town people write, and finds it by the post town', async () => {
    const rows = await staged([
      ['DONEGALL PLACE', 334000, 374000],
      ['LOOPLAND DRIVE', 338000, 372000],
      ['CARNMONEY ROAD', 334100, 382000],
      ['SHIPQUAY STREET', 243000, 417000],
      ['BAWNMORE PLACE', 247000, 420000],
      ['CHURCH PLACE', 308000, 358500],
      ['MANDEVILLE STREET', 301000, 354000],
      ['MAIN STREET', 320000, 345000],
      ['CARRIAGE DRIVE', 345900, 382500],
    ])
    expect(rows.map(r => [r.street, r.locality, r.postal_city])).toEqual([
      ['Donegall Place', 'Belfast', 'Belfast'],
      ['Loopland Drive', 'Belfast', 'Castlereagh'],
      ['Carnmoney Road', 'Newtownabbey', 'Belfast'],
      ['Shipquay Street', 'Derry', 'Londonderry'],
      ['Bawnmore Place', 'Strathfoyle', 'Derry / Londonderry'],
      ['Church Place', 'Lurgan', 'Craigavon'],
      ['Mandeville Street', 'Portadown', 'Craigavon'],
      ['Main Street', 'Milltown', 'Craigavon'],
      ['Carriage Drive', 'Helen\'s Bay', 'Newtownabbey'],
    ])
    expect(rows[0]).toMatchObject({ source_key: 'gb/ni', source_id: '100', country: 'GB', region: 'Northern Ireland', postcode: null, number: null, placement: 'unknown' })
    // Donegall Place in the middle of Belfast.
    expect(Number(rows[0]!.lat)).toBeCloseTo(54.597, 2)
    expect(Number(rows[0]!.lon)).toBeCloseTo(-5.927, 1)
  })

  it('gives a street outside every settlement the nearest one', async () => {
    const [road] = await staged([['BALLYNAHATTY ROAD', 320000, 346200]])
    expect(road).toMatchObject({ street: 'Ballynahatty Road', locality: 'Milltown', postal_city: 'Craigavon' })
  })

  it('leaves out motorways and a name with a lost letter', async () => {
    const rows = await staged([['M2', 334000, 374000], ['AN CLUA?N GHLAS CRESCENT', 334000, 374000], ['ST. JAMES\'S CRESCENT', 334000, 374000]])
    expect(rows.map(r => r.street)).toEqual(['St. James\'s Crescent'])
  })

  it('refuses a cut-off file', async () => {
    await expect(staged([['HIGH STREET', 334000, 374000]], ulster!)).rejects.toThrow('fewer than')
  })
})
