import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { emptyCitiesWarning, measureEmptyCities, readEmptyCities } from '../../app/Coverage/cities'
import { conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec } from '../../app/Data/duckdb'

setDefaultTimeout(60_000)

const place = (name: string, admin1: string, lat: number, lng: number, population: number, country = 'US'): GeoNamesPlace =>
  ({ id: 1, name, ascii: name, alternates: [], lat, lng, feature: 'PPL', country, admin1, population, timezone: 'America/Chicago' })

const PLACES = [
  place('Milwaukee', 'WI', 43.0389, -87.90647, 563_531),
  place('West Allis', 'WI', 43.01668, -88.00703, 60_000),
  place('Philadelphia', 'PA', 39.95238, -75.16362, 1_573_916),
  place('Chicago', 'IL', 41.85003, -87.65005, 2_700_000),
  place('Boston', 'MA', 42.35843, -71.05977, 650_000),
  place('Smallville', 'KS', 38, -98, 900),
  place('Toronto', '08', 43.70643, -79.39864, 2_600_000, 'CA'),
]

describe('cities with streets but no houses (#305)', () => {
  let root: string
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-empty-cities-'))
    const file = conflatedFile(root, 'US')
    mkdirSync(dirname(file), { recursive: true })
    const rows = (n: number, lat: number, lon: number, over = `'1', false, 'unknown'`): string => `SELECT ${lat} + (i % 10) * 0.001 AS lat, ${lon} AS lon, ${over} FROM range(${n}) t(i)`
    await duckdbExec(`COPY (SELECT lat, lon, number, duplicate, placement FROM (
      ${rows(600, 43.0167, -88.007)} UNION ALL ${rows(600, 41.85, -87.65)} UNION ALL ${rows(600, 42.358, -71.06)}
      UNION ALL ${rows(36, 39.952, -75.163)}
      -- Milwaukee has bare streets, numbers off a Census range, and another record of the same house: no houses.
      UNION ALL ${rows(900, 43.038, -87.906, 'NULL, false, \'unknown\'')} UNION ALL ${rows(900, 43.038, -87.906, '\'7\', false, \'range\'')} UNION ALL ${rows(900, 43.038, -87.906, '\'7\', true, \'unknown\'')}
    ) t(lat, lon, number, duplicate, placement)) TO '${file}' (FORMAT parquet)`)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('names the large cities without houses, the largest first, and not a covered neighbour', async () => {
    const cities = await measureEmptyCities(root, 'US', PLACES)
    expect(cities).toEqual([
      { name: 'Philadelphia', region: 'PA', people: 1_573_916, addresses: 36 },
      { name: 'Milwaukee', region: 'WI', people: 563_531, addresses: 0 },
    ])
    expect(readEmptyCities(root, 'US')).toEqual(cities)
    expect(emptyCitiesWarning('United States', cities)).toBe('United States has almost no houses in 2 cities of more than 30,000 people (2,137,447 people in all): Philadelphia, Milwaukee.')
  })

  it('says nothing of a country covered by streets alone, or one it has no file for', async () => {
    const onlyEmpty = PLACES.filter(p => p.name === 'Milwaukee' || p.name === 'Philadelphia' || p.name === 'Boston')
    expect(await measureEmptyCities(root, 'US', onlyEmpty)).toBeNull()
    expect(readEmptyCities(root, 'US')).toBeNull()
    expect(await measureEmptyCities(root, 'CA', PLACES)).toBeNull()
    expect(readEmptyCities(root, 'CA')).toBeNull()
    expect(emptyCitiesWarning('Canada', null)).toBeNull()
    expect(emptyCitiesWarning('Canada', [])).toBeNull()
  })

  it('names ten cities and counts the rest', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `City ${i}`, region: 'TX', people: 100_000, addresses: 0 }))
    expect(emptyCitiesWarning('United States', many)).toEndWith('City 8, City 9 and 2 more.')
    expect(emptyCitiesWarning('United States', many.slice(0, 1))).toBe('United States has almost no houses in one city of more than 30,000 people (100,000 people in all): City 0.')
  })
})
