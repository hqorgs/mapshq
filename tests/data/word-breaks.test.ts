import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toDocument } from '../../app/Data/Clustering'
import { conflateCountry, conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { joinWordBreaks, unbrokenName } from '../../app/Data/WordBreaks'
import { foldText } from '../../app/Search/normalize'
import { profileFor } from '../../app/Search/profiles'

const lit = (value: string | null): string => value === null ? 'NULL' : `'${value.replaceAll('\'', '\'\'')}'`

describe('one street wherever its words break (#456)', () => {
  let root: string
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mhq-breaks-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const same = (country: string, a: string, b: string): boolean => unbrokenName(a, profileFor(country)!) === unbrokenName(b, profileFor(country)!)

  it('knows a street written with and without an apostrophe or a space', () => {
    for (const [country, a, b] of [
      ['IE', 'St Assam\'s Park', 'St Assams Park'],
      ['IE', 'St Patricks Terrace', 'Saint Patrick’s Terrace'],
      ['IE', 'D’Olier Street', 'Dolier Street'],
      ['US', 'Willow Crest Drive', 'Willowcrest Dr'],
      ['US', 'Rain\'s Circle', 'Rains Cir'],
      ['CA', 'DEntremont Road', 'D\'Entremont Rd'],
      ['FR', 'Rue la Fayette', 'Rue Lafayette'],
      ['FR', 'Rue de l\'Église', 'Rue de l Eglise'],
      ['IT', 'Via Gabriele d\'Annunzio', 'Via Gabriele Dannunzio'],
      ['FI', 'Pitkä Kuja', 'Pitkäkuja'],
      ['ES', 'Calle Riotinto', 'Calle Río Tinto'],
    ] as const) expect([a, same(country, a, b)]).toEqual([a, true])
  })

  it('keeps a lone letter and every number', () => {
    for (const [country, a, b] of [
      ['US', 'Lake S Drive', 'Lakes Drive'],
      ['US', 'Grand E Avenue', 'Grande Avenue'],
      ['US', 'Road 1 23', 'Road 12 3'],
      ['US', 'N 11th Street', 'N 1 1th Street'],
      ['US', 'Willow Crest Drive', 'Willow Crest Lane'],
      ['MX', 'Andador Luis Valerio S', 'Andador Luis Valerios'],
      ['GR', 'Σ. Βενιζέλου', 'Βενιζέλους'],
    ] as const) expect([a, same(country, a, b)]).toEqual([a, false])
  })

  it('goes by the name of the largest source, then by the one with the most addresses', () => {
    const join = (country: string, order: string[], ...rows: Array<[street: string, addresses: number, ...sources: string[]]>): Record<string, string> =>
      Object.fromEntries(joinWordBreaks(rows.map(([street, addresses, ...sources]) => ({ street, name: foldText(street), addresses, sources })), order, profileFor(country)))
    expect(join('US', ['nad', 'tiger'], ['Willow Crest Dr', 90, 'tiger'], ['Willowcrest Drive', 6, 'nad'], ['Main Street', 5, 'nad'])).toEqual({ 'willow crest dr': 'willowcrest drive' })
    expect(join('FR', ['ban'], ['Rue Lafayette', 31, 'ban'], ['Rue la Fayette', 38, 'ban'])).toEqual({ 'rue lafayette': 'rue la fayette' })
    // Told apart by their kind, not by a break.
    expect(join('US', ['nad'], ['Royal Oak PL', 5, 'nad'], ['Royal Oak Place', 6, 'nad'], ['Royaloak PL', 1, 'nad'])).toEqual({})
    // The apostrophe says that the `s` is no compass letter, whichever source is read first.
    expect(join('US', ['nad'], ['Rain S Circle', 2, 'nad'], ['Rain\'s Circle', 9, 'nad'], ['Rains Circle', 1, 'nad'])).toEqual({ 'rains circle': 'rain s circle' })
    expect(joinWordBreaks([{ street: 'Rue la Fayette', name: 'rue la fayette', addresses: 1, sources: ['x'] }], ['x'], undefined).size).toBe(0)
  })

  it('puts the houses of both spellings on one street, once each, and finds it by both', async () => {
    const stage = join(root, 'stage', 'country=IE')
    mkdirSync(stage, { recursive: true })
    const ie: Array<[slug: string, id: string, street: string, number: string, lat: number]> = [
      ['list-ie', 'l63', 'St Assam\'s Park', '63', 53.3800],
      ['list-ie', 'l65', 'St Assam\'s Park', '65', 53.3801],
      ['shops-ie', 's61', 'St Assams Park', '61', 53.3799],
      ['shops-ie', 's63', 'St Assams Park', '63', 53.3800],
      ['shops-ie', 'x1', 'St Assams Road', '1', 53.3810],
    ]
    const values = ie.map(([slug, id, street, number, lat]) =>
      `(${lit(slug)}, ${lit(id)}, 'IE', NULL::VARCHAR, NULL::VARCHAR, 'Dublin', NULL::VARCHAR, NULL::VARCHAR, ${lit(street)}, ${lit(number)}, NULL::VARCHAR, ${lat}::DOUBLE, -6.15::DOUBLE, 'unknown', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const { report } = await conflateCountry({ buildDir: root, country: 'IE', sources: sourceTable([{ slug: 'list-ie', provider: 'national' }, { slug: 'shops-ie', provider: 'national' }]) })
    expect(report).toMatchObject({ rowsIn: 5, streets: 2, addresses: 4 })
    const streets = await Array.fromAsync(duckdbRows<{ numbers: string[] }>(`SELECT list(number ORDER BY number) AS numbers FROM read_parquet('${conflatedFile(root, 'IE')}') WHERE NOT duplicate GROUP BY street_id ORDER BY len(numbers)`))
    expect(streets.map(({ numbers }) => numbers)).toEqual([['1'], ['61', '63', '65']])

    const doc = toDocument({ id: '1', country: 'IE', street: 'St Assam\'s Park', spellings: ['St Assam\'s Park', 'St Assams Park'], locality: 'Dublin', region: null, postcode: null, localities: ['Dublin'], postal_cities: null, districts: null, regions: null, postcodes: null, n_addr: 3, locality_addresses: 4, source: 'list-ie', lat: 53.38, lon: -6.15, min_lat: 53.3799, min_lon: -6.15, max_lat: 53.3801, max_lon: -6.15 })
    const names = [doc.name, ...doc.name_alt]
    expect([names.some(name => name.includes('assam s')), names.some(name => name.includes('assams'))]).toEqual([true, true])
  })
})
