import type { AlikeTowns, WrittenTown } from '../../app/Data/TownSpellings'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conflateCountry, conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { placesNear, townSpellings, writesTownsTwice } from '../../app/Data/TownSpellings'

setDefaultTimeout(60_000)

const town = (region: string, code: string, name: string, addresses: number, post: string | null = null): WrittenTown => ({ region, code, town: name, addresses, post, lat: 40, lng: -89 })
const none = (): boolean => false
const noShares = async (): Promise<Map<string, number>> => new Map()
/** `Duquoin > Du Quoin` for every spelling replaced. */
const joined = async (rows: WrittenTown[], isPlace: (name: string, lat: number, lng: number) => boolean = none, shares: (alike: AlikeTowns[]) => Promise<ReadonlyMap<string, number>> = noShares): Promise<string[]> =>
  (await townSpellings(rows, isPlace, shares)).map(({ written, town: to }) => `${written} > ${to}`)

describe('an American town under two spellings (#484)', () => {
  it('is one with a space or an apostrophe more, and with a word shortened', async () => {
    expect(writesTownsTwice('us')).toBe(true)
    expect(writesTownsTwice('CA')).toBe(false)
    expect(await joined([
      town('IL', '62832', 'Du Quoin', 3208),
      town('IL', '62832', 'Duquoin', 1657),
      // Fewer addresses have it so, and it is how the town is written.
      town('OH', '45651', 'Mc Arthur', 2396),
      town('OH', '45651', 'McArthur', 882),
      town('OK', '74434', 'Fort Gibson', 100),
      town('OK', '74434', 'Ft. Gibson', 1291),
      town('TN', '37179', 'Thompson\'s Station', 4432),
      town('TN', '37179', 'Thompsons Station', 1233),
      // `St` is no shortcoming: the way most addresses have it.
      town('FL', '33701', 'St Petersburg', 9000),
      town('FL', '33701', 'Saint Petersburg', 1),
      // As many of each: as the post has it.
      town('SD', '57718', 'Black Hawk', 3, 'Black Hawk'),
      town('SD', '57718', 'Blackhawk', 3, 'Black Hawk'),
      // Only a dot: one town as it is.
      town('MT', '59865', 'St. Ignatius', 371),
      town('MT', '59865', 'St Ignatius', 1216),
    ])).toEqual(['Saint Petersburg > St Petersburg', 'Duquoin > Du Quoin', 'Mc Arthur > McArthur', 'Ft. Gibson > Fort Gibson', 'Blackhawk > Black Hawk', 'Thompsons Station > Thompson\'s Station'])
  })

  it('with an article is written as its post office writes it, or with a capital behind it', async () => {
    expect(await joined([
      town('IL', '61301', 'Lasalle', 4479, 'La Salle'),
      town('IL', '61301', 'La Salle', 253, 'La Salle'),
      town('TN', '37766', 'Lafollette', 7829, 'La Follette'),
      town('TN', '37766', 'LaFollette', 3994, 'La Follette'),
      town('TN', '37766', 'La Follette', 1, 'La Follette'),
      // The post writes it in one word.
      town('KS', '67054', 'Lebanon', 90, 'Lebanon'),
      town('KS', '67054', 'Le Banon', 1, 'Lebanon'),
    ])).toEqual(['Lasalle > La Salle', 'Le Banon > Lebanon', 'La Follette > LaFollette', 'Lafollette > LaFollette'])
  })

  it('is the one the post names, for addresses that have only a ZIP code', async () => {
    expect(await joined([
      town('MO', '63301', 'St Charles', 22293, 'Saint Charles'),
      town('MO', '63020', 'Desoto', 9536, 'De Soto'),
      town('MO', '63366', 'Ofallon', 3701, 'O Fallon'),
      // The register's own way, as the post has it.
      town('MO', '63376', 'Saint Peters', 5, 'Saint Peters'),
    ])).toEqual(['Desoto > De Soto', 'Ofallon > O Fallon', 'Saint Charles > St Charles'])
  })

  it('needs no ZIP code where both are in one stretch of ground', async () => {
    const places = placesNear([{ name: 'Nashua', lat: 40, lng: -89 }, { name: 'Weston', lat: 40, lng: -89 }])
    expect(await joined([
      town('CA', 'cell 351 -1180', 'California City', 2922),
      town('CA', 'cell 351 -1180', 'Calif City', 2260),
      town('CA', 'cell 400 -890', 'Mc Farland', 30),
      town('CA', 'cell 351 -1180', 'McFarland', 3),
    ])).toEqual(['Calif City > California City'])
    const nashua = [town('IA', '50658', 'Nashua', 1, 'Nashua'), town('IA', 'cell 430 -926', 'Nashua', 1243), town('IA', 'cell 430 -926', 'Nahsua', 12)]
    expect(await joined(nashua, places)).toEqual(['Nahsua > Nashua'])
    // No post office has the other name, or no place does.
    expect(await joined([town('IA', 'cell 430 -926', 'Nashua', 1243), town('IA', 'cell 430 -926', 'Nahsua', 12)], places)).toEqual([])
    expect(await joined(nashua)).toEqual([])
  })

  it('needs a ZIP code that both are in', async () => {
    expect(await joined([town('TX', '75001', 'La Salle', 107), town('TX', '78001', 'Lasalle', 32)])).toEqual([])
  })

  it('with a letter wrong goes to the town of its ZIP code', async () => {
    const eagle = [town('TX', '78852', 'Eagle Pass', 23151, 'Eagle Pass'), town('TX', '78852', 'Eagle Pas', 38, 'Eagle Pass'), town('TX', '78852', 'Eaglepass', 23, 'Eagle Pass')]
    expect(await joined(eagle)).toEqual(['Eagle Pas > Eagle Pass', 'Eaglepass > Eagle Pass'])
    // A place near it is called so.
    expect(await joined(eagle, placesNear([{ name: 'Eagle Pas', lat: 40.1, lng: -89 }]))).toEqual(['Eaglepass > Eagle Pass'])
    expect(await joined(eagle, placesNear([{ name: 'Eagle Pas', lat: 45, lng: -89 }]))).toHaveLength(2)
    // The post has it for another ZIP code of the state.
    expect(await joined([...eagle, town('TX', '70000', 'Eagle Pas', 5, 'Eagle Pas')])).toEqual(['Eaglepass > Eagle Pass'])
    // And nothing says which of two is right without the post.
    expect(await joined([town('TX', '78852', 'Eagle Pass', 23151), town('TX', '78852', 'Eagle Pas', 38)])).toEqual([])
  })

  it('of many addresses needs streets that the town has too', async () => {
    const asked: AlikeTowns[] = []
    const rows = [
      town('IL', '60957', 'Paxton', 1940, 'Paxton'),
      town('IL', '60957', 'Patton', 422, 'Paxton'),
      town('WA', '99158', 'Oakesdale', 184, 'Oakesdale'),
      town('WA', '99158', 'Oakdesdale', 175, 'Oakesdale'),
    ]
    expect(await joined(rows, none, async (alike) => {
      asked.push(...alike)
      return new Map([['IL|Patton|Paxton', 0.02], ['WA|Oakdesdale|Oakesdale', 0.38]])
    })).toEqual(['Oakdesdale > Oakesdale'])
    expect(asked).toEqual([{ region: 'IL', a: 'Patton', b: 'Paxton' }, { region: 'WA', a: 'Oakdesdale', b: 'Oakesdale' }])
  })

  it('is the town of its ZIP code where two stand in one name', async () => {
    expect(await joined([
      town('TX', '78063', 'Lakehills/Pipe Creek', 6410, 'Pipe Creek'),
      town('TX', '78063', 'Pipe Creek', 20, 'Pipe Creek'),
      town('TX', '78003', 'Pipe Creek/Lakehills', 2, 'Bandera'),
      town('TX', '78063', 'Pipe Creek/Lakehills', 87, 'Pipe Creek'),
      town('TX', '76943', 'Ozona, Tx', 4, 'Ozona'),
      // The post has neither: the first that is a place.
      town('AL', '36040', 'Mosses/Gordonville', 697, 'Hayneville'),
      town('MD', '21742', 'Fiddlersburg/Security', 8, 'Hagerstown'),
      // No town's name behind the comma, nor before it.
      town('IA', '51555', 'Eagle Ridge Acres, Phase II', 31, 'Missouri Valley'),
    ], name => name === 'Mosses' || name === 'Gordonville' || name === 'Eagle Ridge Acres')).toEqual(['Mosses/Gordonville > Mosses', 'Lakehills/Pipe Creek > Pipe Creek', 'Ozona, Tx > Ozona', 'Pipe Creek/Lakehills > Pipe Creek'])
  })

  it('leaves towns apart that are called alike', async () => {
    expect(await joined([
      town('WA', '98011', 'Bothell East', 3836, 'Bothell'),
      town('WA', '98011', 'Bothell West', 8343, 'Bothell'),
      town('RI', '02864', 'Cumberland', 5335, 'Cumberland'),
      town('RI', '02864', 'Cumberland Hill', 3207, 'Cumberland'),
      town('ME', '04462', 'T1 R9 Wels', 3, 'Millinocket'),
      town('ME', '04462', 'T2 R9 Wels', 1, 'Millinocket'),
    ])).toEqual([])
  })

  describe('in a build', () => {
    let root: string
    beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'mapshq-towns-')) })
    afterAll(() => rmSync(root, { recursive: true, force: true }))

    it('has each street once, and keeps the other spelling to find it by', async () => {
      const stage = join(root, 'stage', 'country=US')
      mkdirSync(stage, { recursive: true })
      const rows: Array<[town: string | null, postal: string | null, street: string, number: string, lat: number, zip?: string]> = [
        ['Du Quoin', null, 'Main Street', '1', 38.011],
        ['Du Quoin', null, 'Main Street', '3', 38.012],
        ['Duquoin', null, 'Main Street', '5', 38.013],
        // The town only as the post's.
        [null, 'Duquoin', 'Main Street', '7', 38.014],
        // The same slip in both.
        ['Duquoin', 'Duquoin', 'Oak Street', '2', 38.03],
        // Its county, and its postal city beside another town.
        ['Perry County', 'Duquoin', 'Ash Street', '4', 38.04],
        ['Duquoin', 'Tamaroa', 'Birch Street', '6', 38.05],
        // A letter wrong, and a street that the town has too.
        ['Du Quin', null, 'Main Street', '9', 38.015],
        // Only its ZIP code.
        [null, null, 'Main Street', '11', 38.016],
        // And where the post writes the town in another way than its addresses.
        ['St Charles', null, 'River Road', '1', 41.911, '60174'],
        ['St Charles', null, 'River Road', '3', 41.912, '60174'],
        [null, null, 'River Road', '5', 41.913, '60174'],
      ]
      const text = (value: string | null): string => value === null ? 'NULL::VARCHAR' : `'${value}'`
      const values = rows.map(([locality, postal, street, number, lat, zip = '62832'], i) =>
        `('reg', 'r${i}', 'US', 'IL', NULL::VARCHAR, ${text(locality)}, ${text(postal)}, '${zip}', '${street}', '${number}', NULL::VARCHAR, ${lat}::DOUBLE, -89.23::DOUBLE, 'rooftop', false, NULL::VARCHAR)`).join(', ')
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'reg.parquet')}' (FORMAT parquet)`)
      const postTowns = join(root, 'post.parquet')
      await duckdbExec(`COPY (SELECT * FROM (VALUES ('62832', 'IL', 'Du Quoin'), ('60174', 'IL', 'Saint Charles')) t(postcode, region, town)) TO '${postTowns}' (FORMAT parquet)`)
      const { report } = await conflateCountry({ buildDir: root, country: 'US', sources: sourceTable([{ slug: 'reg', provider: 'national' }]), postTowns, isPlace: none })
      expect(report).toMatchObject({ rowsIn: 12, addresses: 12, streets: 5, respelledTowns: 3 })
      const found = await Array.fromAsync(duckdbRows<{ locality: string, street: string, numbers: string[], postal: string[] }>(`SELECT any_value(locality ORDER BY locality) AS locality, street, list(number ORDER BY number) AS numbers, list(DISTINCT postal_city ORDER BY postal_city) FILTER (WHERE postal_city IS NOT NULL) AS postal FROM read_parquet('${conflatedFile(root, 'US')}') GROUP BY street_id, street ORDER BY street`))
      expect(found.map(({ street, numbers, locality, postal }) => [street, numbers.join(' '), locality, postal])).toEqual([
        ['Ash Street', '4', 'Perry County', ['Du Quoin']],
        ['Birch Street', '6', 'Du Quoin', ['Tamaroa']],
        ['Main Street', '1 11 3 5 7 9', 'Du Quoin', ['Du Quin', 'Duquoin']],
        ['Oak Street', '2', 'Du Quoin', ['Duquoin']],
        ['River Road', '1 3 5', 'St Charles', null],
      ])
    })
  })
})
