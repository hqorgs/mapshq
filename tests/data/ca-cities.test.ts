import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import type { UsCitySource } from '../../app/Data/sources/us-cities'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { findMissingPlaces, placedRowsSql } from '../../app/Data/MissingPlaces'
import { mappingForSource, readMappingSql, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { CA_CITY_SOURCES, prepareCaCities } from '../../app/Data/sources/ca-cities'
import { quoteSql, renderMappingSql } from '../../app/Data/Staging'
import matrixJson from '../../database/data/coverage-matrix.json'

setDefaultTimeout(60_000)

let root: string
const source = (slug: string): UsCitySource => ({ ...CA_CITY_SOURCES.find(s => s.slug === slug)!, minRows: 1 })

/** The staged rows of `rows`, served as the council's ArcGIS layer does. */
async function staged(slug: string, rows: Record<string, unknown>[]): Promise<{ input: string, rows: Record<string, string | null>[] }> {
  const get = (async (url: string) => Response.json(new URL(url).searchParams.has('returnCountOnly')
    ? { count: rows.length }
    : { features: rows.map((attributes, i) => ({ attributes, geometry: { x: -80.3, y: 42.83 + i * 0.001 } })) })) as unknown as typeof fetch
  const file = await prepareCaCities({ version: '2026-12-26', dir: join(root, slug), sources: [source(slug)], fetch: get, kept: null })
  const input = `(${renderMappingSql(readMappingSql('ca-cities'), { input: file, country: 'CA' })})`
  return { input, rows: await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT * FROM ${input} ORDER BY lat`)) }
}

describe('address files Canadian municipalities publish (#331)', () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-ca-cities-'))
  })
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('lists only councils whose own licence row is cleared, without share-alike', () => {
    for (const { slug, licenceRow, sourceKey } of CA_CITY_SOURCES) {
      const row = (matrixJson as CoverageMatrix).sources.find(s => s.slug === slug)
      expect(row).toMatchObject({ country: 'CA', provider: 'national', tier: 'address', licenceRow, shareAlike: false })
      expect(['approved', 'conditional']).toContain(String(row?.status))
      expect(mappingForSource({ slug, provider: 'national' })?.name).toBe('ca-cities')
      expect(SOURCE_MAPPINGS['ca-cities']!.sourceSlugs('CA')).toContainEqual({ pattern: sourceKey, slug })
    }
    expect(SOURCE_MAPPINGS['ca-cities']!.sourceSlugs('US')).toEqual([])
  })

  it('writes out Peel\'s streets, and leaves the village of a house in Caledon open', async () => {
    const peel = { UNIT_IDENTIFIER: null, STREETDIRECTION: null, MUNICIPALITY: 'Mississauga' }
    const { rows } = await staged('ca-on-peel', [
      { ...peel, STREETNUM: '487', STREETNAME: 'DOUGALL', STREETTYPE: 'AVE', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '12', STREETNAME: 'QUEEN', STREETTYPE: 'ST', STREETDIRECTION: 'S', UNIT_IDENTIFIER: '201' },
      { ...peel, STREETNUM: '8', STREETNAME: 'SNOW GOOSE', STREETTYPE: 'LANE' },
      { ...peel, STREETNUM: '90', STREETNAME: 'ARBOURVIEW', STREETTYPE: 'TERR' },
      { ...peel, STREETNUM: '13290', STREETNAME: '50', STREETTYPE: 'HWY', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '3', STREETNAME: 'OLD HIGHWAY 9', STREETTYPE: 'HWY', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '17', STREETNAME: 'OLD 20', STREETTYPE: 'SIDE RD', MUNICIPALITY: 'Caledon' },
      { ...peel, STREETNUM: '1200', STREETNAME: 'THE COLLEGEWAY', STREETTYPE: null },
      { ...peel, STREETNUM: '0', STREETNAME: 'MAVIS', STREETTYPE: 'RD' },
    ])
    expect(rows.map(r => [r.number, r.street, r.unit, r.locality, r.region])).toEqual([
      ['487', 'Dougall Avenue', null, null, 'ON'],
      ['12', 'Queen Street South', '201', 'Mississauga', 'ON'],
      ['8', 'Snow Goose Lane', null, 'Mississauga', 'ON'],
      ['90', 'Arbourview Terrace', null, 'Mississauga', 'ON'],
      ['13290', 'Highway 50', null, null, 'ON'],
      ['3', 'Old Highway 9', null, null, 'ON'],
      ['17', 'Old 20 Sideroad', null, null, 'ON'],
      ['1200', 'The Collegeway', null, 'Mississauga', 'ON'],
    ])
  })

  it('takes Norfolk County\'s houses, not its campsites, and gives each the town of its registered neighbour', async () => {
    const at = { UnitNumber: ' ', TYPE: ' ' }
    const { input, rows } = await staged('ca-on-norfolk', [
      { ...at, NUMBER_: '40', ROAD_NAME: 'NORFOLK STREET SOUTH' },
      { ...at, NUMBER_: '12', ROAD_NAME: 'McDOWELL ROAD EAST', UnitNumber: '2' },
      { ...at, NUMBER_: '7', ROAD_NAME: '1ST CONCESSION ROAD STR' },
      { ...at, NUMBER_: '9', ROAD_NAME: 'CEDAR DRIVE', TYPE: 'CAMPSITE' },
      { ...at, NUMBER_: '10', ROAD_NAME: 'CEDAR DRIVE', TYPE: 'DRY HYDRANT' },
      { ...at, NUMBER_: 'N12', ROAD_NAME: 'CEDAR DRIVE' },
    ])
    expect(rows.map(r => [r.number, r.street, r.unit, r.locality, r.placement])).toEqual([
      ['40', 'Norfolk Street South', null, null, 'entrance'],
      ['12', 'McDowell Road East', '2', null, 'entrance'],
      ['7', '1st Concession Road STR', null, null, 'entrance'],
    ])

    // The register has number 38, in Simcoe.
    const both = join(root, 'both.parquet')
    const register = `SELECT * REPLACE ('38' AS number, 'Simcoe' AS locality, 'ca/statcan' AS source_key, lat + 0.0002 AS lat) FROM ${input} WHERE number = '40'`
    await duckdbExec(`COPY (SELECT * FROM ${input} UNION ALL ${register}) TO ${quoteSql(both)} (FORMAT PARQUET)`)
    const from = `read_parquet(${quoteSql(both)})`
    const places = join(root, 'places.parquet')
    expect(await findMissingPlaces(from, places)).toEqual({ missing: 3, placed: 3 })
    const placed = await Array.fromAsync(duckdbRows<{ locality: string }>(`SELECT DISTINCT locality FROM ${placedRowsSql(from, places)}`))
    expect(placed.map(row => row.locality)).toEqual(['Simcoe'])
  })
})
