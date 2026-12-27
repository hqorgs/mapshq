import type { CoverageMatrix } from '../../database/data/coverage-matrix.schema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbRows } from '../../app/Data/duckdb'
import { FOOD_REGISTER_SOURCE, prepareFoodRegister, registerHouse, streetReadings } from '../../app/Data/FoodRegister'
import { mappingForSource } from '../../app/Data/sources'
import matrixJson from '../../database/data/coverage-matrix.json'

setDefaultTimeout(60_000)

const Geocode = { Latitude: '51.5', Longitude: '-0.1' }
const read = (...lines: string[]): string | undefined => {
  const house = registerHouse({ AddressLine1: lines[0], AddressLine2: lines[1], AddressLine3: lines[2], AddressLine4: lines[3], Geocode })
  return house && `${house.number} | ${house.street}`
}

/** The register as the agency serves it: a list of authorities and a file for each. The businesses are invented. */
const served = (files: Record<string, unknown[] | number>): typeof fetch => (async (url: string) => {
  if (url.endsWith('/Authorities'))
    return Response.json({ authorities: Object.keys(files).map(LocalAuthorityIdCode => ({ LocalAuthorityIdCode })) })
  const file = files[/FHRS(\w+)en-GB/.exec(url)![1]!]!
  return typeof file === 'number' ? new Response('', { status: file }) : Response.json({ FHRSEstablishment: { EstablishmentCollection: file } })
}) as unknown as typeof fetch

describe('the food hygiene register\'s houses (#380)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-food-register-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('has a cleared licence row, and no mapping stages it', () => {
    const row = (matrixJson as CoverageMatrix).sources.find(s => s.slug === FOOD_REGISTER_SOURCE)
    expect(row).toMatchObject({ country: 'GB', licenceRow: 'S85', status: 'conditional', shareAlike: false })
    expect(mappingForSource({ slug: FOOD_REGISTER_SOURCE, provider: 'national' })).toBeUndefined()
  })

  it('reads the number before a street, wherever the name of the business ends', () => {
    expect(read('', '52 Regent Quay', 'Aberdeen')).toBe('52 | Regent Quay')
    expect(read('Fish And Chip Shop', '5 The Street', 'Botesdale')).toBe('5 | The Street')
    expect(read('615a Great Northern Road')).toBe('615A | Great Northern Road')
    expect(read('83 - 85 Water Street', 'Chorley')).toBe('83 | Water Street')
    expect(read('173', 'Queens Road', 'London')).toBe('173 | Queens Road')
    expect(read('12-18, Ragstone Street, London')).toBe('12 | Ragstone Street')
    // The number of a shop in a building is not one of the street outside.
    expect(read('10 Arndale House', 'Durham Road', 'Birtley')).toBe('10 | Arndale House')
    expect(read('Unit 8', 'Rheola Industrial Estate', 'Porth')).toBeUndefined()
    expect(read('Mansfield Road')).toBeUndefined()
    expect(registerHouse({ AddressLine1: '5 High Street', Geocode: null })).toBeUndefined()
  })

  it('takes the town off a street written without a comma, and never a part of its name', () => {
    expect(streetReadings('Church Street Ladybank Cupar')).toEqual(['Church Street Ladybank Cupar', 'Church Street Ladybank', 'Church Street'])
    expect(streetReadings('Station Road Industrial Estate')).toEqual(['Station Road Industrial Estate'])
    expect(streetReadings('Park Lane North')).toEqual(['Park Lane North'])
    expect(streetReadings('Broadwalk')).toEqual(['Broadwalk'])
  })

  it('keeps no name, and refuses a cut-off or refused download', async () => {
    const one = [{ BusinessName: 'Secret Name', AddressLine1: 'Secret Name', AddressLine2: '5 High Street', PostCode: 'AB1 2CD', Geocode }]
    const least = { authorities: 2, houses: 2 }
    const run = (name: string, files: Record<string, unknown[] | number>): Promise<string> => prepareFoodRegister({ version: '2026-12-27', dir: join(dir, name), fetch: served(files), kept: null, least })
    const file = await run('all', { 197: one, 30: one, 31: [] })
    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT * EXCLUDE (line) FROM read_parquet('${file}')`))
    expect(rows).toEqual([1, 2].map(() => ({ reading: 0, number: '5', street: 'High Street', lat: 51.5, lon: -0.1 })))
    expect(readFileSync(file).includes('Secret')).toBe(false)
    await expect(run('few', { 197: one })).rejects.toThrow('1 authorities')
    await expect(run('empty', { 197: one, 30: [] })).rejects.toThrow('1 houses')
    await expect(run('refused', { 197: one, 30: 503 })).rejects.toThrow('answered 503')
  })
})
