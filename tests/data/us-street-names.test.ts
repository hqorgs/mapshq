import type { DocumentRow } from '../../app/Data/Clustering'
import type { PlacedName } from '../../app/Data/UsStreetNames'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toDocument } from '../../app/Data/Clustering'
import { conflateCountry, conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { joinStreetTypes, typedSpelling, typeForms, usStreetMatcher, withoutVowelMarks } from '../../app/Data/UsStreetNames'

/** A street of 1 km from west to east at `lat`, with the houses of its sources. */
const street = (name: string, houses: number, sources: string[], lat = 37, west = -122): PlacedName => ({ name, houses, sources, south: lat, north: lat + 0.001, west, east: west + 0.01 })
const joined = (...names: PlacedName[]): Record<string, string> => Object.fromEntries(joinStreetTypes(names))

describe('American streets written with and without their type (#480)', () => {
  it('joins the name without a type to the one with it, whichever source has more houses', () => {
    expect(joined(street('royal port', 40, ['county']), street('royal port drive', 30, ['nad']))).toEqual({ 'royal port': 'royal port drive' })
    expect(joined(street('s 100 e', 4, ['county']), street('s 100 e st', 30, ['nad']))).toEqual({ 's 100 e': 's 100 e st' })
    // A few houses of the same source, and streets of the Census map, which has no houses.
    expect(joined(street('royal port', 3, ['nad']), street('royal port drive', 30, ['nad']))).toEqual({ 'royal port': 'royal port drive' })
    expect(joined(street('royal port', 0, ['tiger-us']), street('royal port drive', 0, ['tiger-us']))).toEqual({ 'royal port': 'royal port drive' })
  })

  it('keeps two streets of one source, of two types, or in two places', () => {
    expect(joined(street('union park', 60, ['boston']), street('union park street', 40, ['boston']))).toEqual({})
    expect(joined(street('royal port', 40, ['county']), street('royal port drive', 30, ['nad']), street('royal port court', 9, ['nad']))).toEqual({})
    expect(joined(street('royal port', 40, ['county']), street('royal port drive', 30, ['nad'], 37.1))).toEqual({})
    expect(joined(street('royal port', 40, ['county']), street('n royal port drive', 30, ['nad']))).toEqual({})
    // Broadway runs on for miles beyond Broadway Court.
    expect(joined({ ...street('broadway', 40, ['county']), east: -121.9 }, street('broadway court', 30, ['nad']))).toEqual({})
    // The type of one stray house says little about a street of forty.
    expect(joined(street('broadway', 40, ['county']), street('broadway street', 1, ['nad']))).toEqual({})
  })

  it('joins a road with and without whose it is', () => {
    expect(joined(street('highway 189', 40, ['county']), street('state highway 189', 30, ['nad']))).toEqual({ 'highway 189': 'state highway 189' })
    expect(joined(street('road 13', 40, ['county']), street('county road 13', 30, ['nad']))).toEqual({ 'county road 13': 'road 13' })
    expect(joined(street('road 13', 4, ['county']), street('county road 13', 30, ['nad']))).toEqual({ 'road 13': 'county road 13' })
    expect(joined(street('highway 9', 4, ['county']), street('state highway 9', 30, ['nad']), street('us highway 9', 30, ['nad']))).toEqual({})
  })

  it('joins a numbered street, and one with a type that search takes for a part of the name', () => {
    expect(joined(street('16th', 30, ['county']), street('16th ave', 30, ['nad']))).toEqual({ '16th': '16th ave' })
    expect(joined(street('w 9th', 30, ['county']), street('west 9th street', 30, ['nad']))).toEqual({ 'w 9th': 'west 9th street' })
    expect(joined(street('whistlers', 30, ['county']), street('whistlers cv', 30, ['nad']))).toEqual({ whistlers: 'whistlers cv' })
    expect(joined(street('16th', 30, ['county']), street('16th ave', 30, ['nad']), street('16th st', 30, ['nad']))).toEqual({})
    expect(joined(street('whistlers', 30, ['county']), street('whistlers way', 30, ['nad']), street('whistlers dr', 30, ['nad']))).toEqual({})
    // `Fox Run` lacks a type, or has one.
    expect(joined(street('fox run', 30, ['county']), street('fox run road', 30, ['nad']))).toEqual({ 'fox run': 'fox run road' })
    expect(joined(street('fox', 20, ['city']), street('fox run', 30, ['county']), street('fox run road', 30, ['nad']))).toEqual({ 'fox': 'fox run road', 'fox run': 'fox run road' })
  })

  it('goes by the Census where that knows the street by one name only', () => {
    const census = { ...street('royal port drive', 0, ['tiger-us']), census: true }
    expect(joined(street('royal port', 40, ['county']), census)).toEqual({ 'royal port': 'royal port drive' })
    // Also where one register has houses under both.
    expect(joined(street('royal port', 40, ['nad']), street('royal port drive', 30, ['nad']), census)).toEqual({ 'royal port': 'royal port drive' })
    // A street of its map alone says nothing of it.
    expect(joined(street('royal port', 40, ['county']), street('royal port drive', 0, ['tiger-us']))).toEqual({})
  })

  it('joins a main road in a town where one owner has the number, however long each part is', () => {
    const north = (name: string, houses: number, sources: string[], lat: number): PlacedName => ({ ...street(name, houses, sources, lat), north: lat + 0.03 })
    expect(joined(north('highway 54', 40, ['nad'], 37), north('state highway 54', 5, ['nad'], 37.02))).toEqual({ 'highway 54': 'state highway 54' })
    expect(joined(north('highway 54', 40, ['nad'], 37), north('state highway 54', 5, ['nad'], 37.2))).toEqual({})
    expect(joined(north('highway 54', 40, ['nad'], 37), north('state highway 54', 5, ['nad'], 37.02), north('us highway 54', 5, ['nad'], 37.02))).toEqual({})
    // Or it may be the county's.
    expect(joined(north('highway 54', 40, ['nad'], 37), north('state highway 54', 5, ['nad'], 37.02), north('county highway 54', 5, ['nad'], 37.02))).toEqual({})
  })

  it('tells what a name lacks and what it is without its type', () => {
    const forms = (name: string): ReturnType<typeof typeForms> => typeForms(usStreetMatcher()(name))
    expect(forms('Brommer')).toEqual({ bare: 'brommer', typeless: [] })
    expect(forms('Brommer St')).toEqual({ typeless: ['brommer'] })
    expect(forms('16th Ave N')).toEqual({ typeless: ['16 n'] })
    expect(forms('Legacy Loop')).toEqual({ bare: 'legacy loop', typeless: ['legacy'] })
    expect(forms('N Loop')).toEqual({ bare: 'n loop', typeless: [] })
    for (const road of ['State Hwy 54', 'Hwy 54', 'Co Rd 13'])
      expect(forms(road)).toEqual({ typeless: [] })
  })

  it('knows a spelling of the same street by its key, and is told of each name once', () => {
    expect(joined(street('royal port', 10, ['county']), street('royal port', 30, ['city']), street('royal port dr', 30, ['nad']), street('royal port drive', 20, ['nad']))).toEqual({ 'royal port': 'royal port dr' })
  })

  it('shows the street with its type', () => {
    expect(typedSpelling('Royal Port', ['Royal Port', 'Royal Port Drive'])).toBe('Royal Port Drive')
    expect(typedSpelling('Royal Port Drive', ['Royal Port', 'Royal Port Drive'])).toBe('Royal Port Drive')
    expect(typedSpelling('Highway 189', ['Highway 189', 'State Highway 189'])).toBe('State Highway 189')
    expect(typedSpelling('Royal Port', ['Royal Port', 'Royal Portal'])).toBe('Royal Port')
    expect(typedSpelling('Royal Port', [])).toBe('Royal Port')
    expect(typedSpelling('16th', ['16th', '16th Ave'])).toBe('16th Ave')
    expect(typedSpelling('Whistlers', ['Whistlers', 'Whistlers Cv'])).toBe('Whistlers Cv')
  })
})

describe('a mark between two vowels (#485)', () => {
  it('is left out, however it is typed', () => {
    expect(['Maka\'ala St', 'Kapi\u02BBolani Boulevard', 'Ali\u2018i Drive', '\'Ihi\'ihi Ave', 'Ka\'oko\'a Pl', 'P\u016B\u02BBolo Drive'].map(withoutVowelMarks))
      .toEqual(['Makaala St', 'Kapiolani Boulevard', 'Alii Drive', '\'Ihiihi Ave', 'Kaokoa Pl', 'P\u016Bolo Drive'])
    for (const street of ['O\'Connor Street', 'Queen Emma\'s Dr', 'D\'Iberville Boulevard', 'Moe \'Uhane Ln', 'Kapiolani Boulevard'])
      expect(withoutVowelMarks(street)).toBeUndefined()
  })

  it('finds an American street without it, and changes no other country\'s', () => {
    const row = (country: string, street: string): DocumentRow => ({ id: '1', country, region: country === 'US' ? 'HI' : null, locality: 'Hanapepe', postal_city: null, postcode: null, street, street_alts: null, localities: null, postal_cities: null, postcodes: null, regions: null, lat: 21.9, lon: -159.6, min_lat: 21.9, min_lon: -159.6, max_lat: 21.9, max_lon: -159.6, n_addr: 0, source: 'tiger-us', cluster: 0 } as unknown as DocumentRow)
    const document = toDocument(row('US', 'Maka\'ala Street'))
    expect(document.d_street).toBe('Maka\'ala Street')
    expect(document.name).toBe('maka ala st')
    expect(document.name_alt).toContain('makaala st')
    expect(toDocument(row('IT', 'Via De\'Amicis')).name_alt).not.toContain('via deamicis')
  })
})

describe('a town whose two sources disagree on street types (#480)', () => {
  let root: string
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mhq-us-names-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('has each house once, on the street with its type, and leaves two real streets apart', async () => {
    const stage = join(root, 'stage', 'country=US')
    mkdirSync(stage, { recursive: true })
    const rows: Array<[slug: string, street: string, number: string, lat: number]> = [
      ['county-us', 'Royal Port', '10', 37.0010], ['county-us', 'Royal Port', '12', 37.0012], ['county-us', 'Royal Port', '14', 37.0014],
      ['nad-us', 'Royal Port Drive', '10', 37.0010], ['nad-us', 'Royal Port Drive', '12', 37.0012], ['nad-us', 'Royal Port Drive', '16', 37.0016],
      ['nad-us', 'Union Park', '1', 37.0100], ['nad-us', 'Union Park', '3', 37.0102], ['nad-us', 'Union Park Street', '1', 37.0101], ['nad-us', 'Union Park Street', '3', 37.0103],
    ]
    const values = rows.map(([slug, street, number, lat], i) =>
      `('${slug}', 'a${i}', 'US', 'CA', NULL::VARCHAR, 'Santa Cruz', NULL::VARCHAR, '95060', '${street}', '${number}', NULL::VARCHAR, ${lat}::DOUBLE, -122.0::DOUBLE, 'unknown', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const { report } = await conflateCountry({ buildDir: root, country: 'US', sources: sourceTable([{ slug: 'county-us', provider: 'national' }, { slug: 'nad-us', provider: 'national' }]) })
    expect(report).toMatchObject({ rowsIn: 10, streets: 3, addresses: 8 })
    const streets = await Array.fromAsync(duckdbRows<{ numbers: string[] }>(`SELECT list(number ORDER BY number) AS numbers FROM read_parquet('${conflatedFile(root, 'US')}') WHERE NOT duplicate GROUP BY street_id ORDER BY len(numbers) DESC, 1`))
    expect(streets.map(({ numbers }) => numbers)).toEqual([['10', '12', '14', '16'], ['1', '3'], ['1', '3']])
  })
})
