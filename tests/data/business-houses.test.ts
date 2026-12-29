import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HELD_OUT } from '../../app/Data/bench/recall'
import { buildBusinessHouses, businessesAgree, businessHousesFile, stageBusinessesSql } from '../../app/Data/BusinessHouses'
import { streetOnlyFile, tier2InputFile } from '../../app/Data/Clustering'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { prepareFoodRegister } from '../../app/Data/FoodRegister'
import { resolveHouseNumber } from '../../app/Search/resolveHouseNumber'
import { buildAddressStore, groupStagedRows, stagedRowsSql } from '../../app/Search/tier2/build'
import { scanHouseNumber } from '../../app/Search/tier2/codec'
import { openStoreFile } from '../../app/Search/tier2/reader'

/**
 * Business addresses as house numbers (#322): places in Overture's column
 * layout, read without their names, attached to the streets of a small build.
 * The streets, numbers and businesses are invented.
 */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

interface Business { line: string, lat: number, lon: number, country?: string, postcode?: string, id?: string, confidence?: number, status?: string, dataset?: string }

const md5 = (text: string): string => new Bun.CryptoHasher('md5').update(text).digest('hex')
/** An id the build reads (`HELD_OUT` keeps the others from it), or one it does not. */
function idOf(name: string, held = false): string {
  for (let i = 0; ; i++) {
    if ((md5(`${name}${i}`) < '08') === held)
      return `${name}${i}`
  }
}

async function writePlaces(file: string, businesses: readonly Business[]): Promise<void> {
  const rows = businesses.map((b, i) => `(${[
    `'${b.id ?? idOf(`p${i}-`)}'`,
    `{'primary': 'Secret Name'}`,
    `[{'freeform': '${b.line.replaceAll('\'', '\'\'')}', 'country': '${b.country ?? 'GB'}', 'postcode': '${(b.postcode ?? '').replaceAll('\'', '\'\'')}' }]`,
    b.confidence ?? 0.9,
    b.status ? `'${b.status}'` : 'NULL::VARCHAR',
    `[{'dataset': '${b.dataset ?? 'meta'}'}]`,
    `{'xmin': ${b.lon}::DOUBLE, 'xmax': ${b.lon}::DOUBLE, 'ymin': ${b.lat}::DOUBLE, 'ymax': ${b.lat}::DOUBLE}`,
  ].join(', ')})`)
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${rows.join(', ')}) t(id, names, addresses, confidence, operating_status, sources, bbox)) TO '${file}' (FORMAT parquet)`)
}

describe('business addresses as house numbers (#322)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-business-test-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const parsed = async (country: string, lines: string[], at: { lat: number, lon: number }): Promise<string[]> => {
    const places = join(dir, `lines-${country}.parquet`)
    const out = join(dir, `lines-${country}-staged.parquet`)
    await writePlaces(places, lines.map((line, i) => ({ line, country, lat: at.lat + i / 10_000, lon: at.lon })))
    await duckdbExec(stageBusinessesSql({ places, country, out }))
    return (await Array.fromAsync(duckdbRows<{ number: string, street: string }>(`SELECT number, street FROM read_parquet('${out}') ORDER BY lat`))).map(r => `${r.number} | ${r.street}`)
  }

  it('reads the number where the country writes it', async () => {
    expect(await parsed('GB', ['12 High Street', 'Unit 3, 14a High Street', '5-7 The Green, Ealing', 'The Old Mill', 'Suite 9'], { lat: 51.5, lon: -0.1 }))
      .toEqual(['12 | High Street', '14A | High Street', '5 | The Green'])
    expect(await parsed('US', ['1600 5th Ave Ste 400', '350 5th Ave # 12', '20 N Main St, Suite 5', '0 Main St'], { lat: 40.7, lon: -74 }))
      .toEqual(['1600 | 5th Ave', '350 | 5th Ave', '20 | N Main St'])
    expect(await parsed('DE', ['Hauptstraße 12 a', 'Straße des 17. Juni 135', 'Hauptstr. 5-7', 'Am Markt'], { lat: 52.5, lon: 13.4 }))
      .toEqual(['12A | Hauptstraße', '135 | Straße des 17. Juni', '5 | Hauptstr.'])
    expect(await parsed('ES', ['Calle Mayor, 5', 'Calle Mayor nº 7, bajo', 'Calle 2 de Mayo 23'], { lat: 40.4, lon: -3.7 }))
      .toEqual(['5 | Calle Mayor', '7 | Calle Mayor', '23 | Calle 2 de Mayo'])
    expect(await parsed('PT', ['Av. 29 de Agosto 20 Lj 4', 'Tv. Gaiteiro nr 121', 'Rua do Sol 10 e 12', 'Rua das Flores 7 A', 'Rua do Norte 3 r/c'], { lat: 38.7, lon: -9.1 }))
      .toEqual(['20 | Av. 29 de Agosto', '121 | Tv. Gaiteiro', '10 | Rua do Sol', '7A | Rua das Flores', '3 | Rua do Norte'])
    expect(await parsed('FR', ['12 bis rue du Lot', '3, rue Pasteur'], { lat: 48.8, lon: 2.3 })).toEqual(['12BIS | rue du Lot', '3 | rue Pasteur'])
  })

  it('tells a unit, a range and a numbered street behind a dash in Canada (#426)', async () => {
    expect(await parsed('CA', ['618 - 10 Street', '17115 - 100th Avenue NW', '1202-17 Ave SW', '910-103a St SW', '5047 \u2013 11 ST SE', '11100 - 51 Ave 601', '400 - Bayfield St', '618 - 10e Rue Ouest', '120 - 1re Avenue Est', '618 - 10 Rd', '200 - 4th Dr SW'], { lat: 51, lon: -114 }))
      .toEqual(['618 | 10 Street', '17115 | 100th Avenue NW', '1202 | 17 Ave SW', '910 | 103a St SW', '5047 | 11 ST SE', '11100 | 51 Ave 601', '400 | Bayfield St', '618 | 10e Rue Ouest', '120 | 1re Avenue Est', '618 | 10 Rd', '200 | 4th Dr SW'])
    expect(await parsed('CA', ['201-391 av Brochu', '300-330 St. Mary Avenue', '2005-928 Richards St', '101A - 2000 Credit Valley Road', '208-8128 128 St', '10-12B King St', '5-7 rue Principale', '12 Main St'], { lat: 49, lon: -97 }))
      .toEqual(['391 | av Brochu', '330 | St. Mary Avenue', '928 | Richards St', '2000 | Credit Valley Road', '8128 | 128 St', '10 | King St', '5 | rue Principale', '12 | Main St'])
    expect(await parsed('US', ['300-330 Main St'], { lat: 40.7, lon: -74 })).toEqual(['300 | Main St'])
  })

  it('reads no name, and leaves out what is held out or Foursquare\'s, not what is closed or unsure (#382)', async () => {
    const places = join(dir, 'kept.parquet')
    const out = join(dir, 'kept-staged.parquet')
    const at = { lat: 51.5, lon: -0.1 }
    await writePlaces(places, [
      { line: '1 High Street', ...at },
      { line: '2 High Street', status: 'permanently_closed', ...at },
      { line: '3 High Street', confidence: 0.3, ...at },
      { line: '4 High Street', id: idOf('held-', true), ...at },
      { line: '5 High Street', dataset: 'Foursquare', ...at },
      { line: '6 High Street', country: 'IE', ...at },
      { line: '7 High Street', status: 'open', ...at },
    ])
    expect(HELD_OUT).toBe(`md5(id) < '08'`)
    await duckdbExec(stageBusinessesSql({ places, country: 'GB', out }))
    const rows = await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT * FROM read_parquet('${out}') ORDER BY number`))
    expect(rows).toEqual(['1', '2', '3', '7'].map(number => ({ number, street: 'High Street', ...at })))
  })

  it('leaves out the point where a geocoder gave up, a corrupted postcode, and keeps a mall written in many ways (#392)', async () => {
    const places = join(dir, 'lost.parquet')
    const out = join(dir, 'lost-staged.parquet')
    const streets = ['Kirchgasse', 'Mainzer Str.', 'Eichenweg', 'Harzweg', 'Deichweg', 'Bassumer Str.', 'Ringstr.', 'Am Markt', 'Schulstr.', 'Goethestr.', 'Bahnhofstr.', 'Waldweg']
    await writePlaces(places, [
      // 120 businesses of 12 streets at 10 crowded points plus 20 alone in one corrupted postcode (Groß-Umstadt 64823).
      ...Array.from({ length: 120 }, (_, i) => ({ line: `${streets[i % 12]} ${(i % 10) + 1}`, country: 'DE', postcode: '64823', lat: 49.87 + Math.floor(i / 12) / 1000, lon: 8.92 })),
      ...Array.from({ length: 20 }, (_, i) => ({ line: `Im Seestall ${i + 1}`, country: 'DE', postcode: '64823', lat: 49.89 + i / 1000, lon: 8.93 })),
      // A mall at one point on one street stays, and a normal city postcode stays.
      ...streets.slice(0, 10).map((_, i) => ({ line: `Centerstraße ${i + 1}`, country: 'DE', postcode: '45127', lat: 49.88, lon: 8.92 })),
      { line: 'Kirchgasse 1', country: 'DE', postcode: '10117', lat: 52.5, lon: 13.4 },
    ])
    await duckdbExec(stageBusinessesSql({ places, country: 'DE', out }))
    const rows = await Array.fromAsync(duckdbRows<{ street: string, n: number }>(`SELECT street, count(*)::INTEGER AS n FROM read_parquet('${out}') GROUP BY street ORDER BY street`))
    expect(rows).toEqual([{ street: 'Centerstraße', n: 10 }, { street: 'Kirchgasse', n: 1 }])
  })

  it('attaches numbers to streets without houses, and leaves a register\'s streets alone', async () => {
    const buildDir = join(dir, 'build')
    mkdirSync(join(buildDir, 'addresses'), { recursive: true })
    const addresses = tier2InputFile(buildDir, 'GB')
    // Station Road has houses of its own; High Street is one point, as a street source gives it.
    await duckdbExec(`COPY (SELECT 7::BIGINT AS street_id, n::VARCHAR AS house_number, NULL::VARCHAR AS unit, NULL::VARCHAR AS postcode, (51600000 + n * 100)::INTEGER AS lat_e6, 200000::INTEGER AS lng_e6, 'rooftop' AS placement, 'register' AS source,
      NULL::INTEGER AS range_end, NULL::VARCHAR AS range_parity, NULL::INTEGER AS range_end_lat_e6, NULL::INTEGER AS range_end_lng_e6, 'Station Road' AS street FROM (VALUES (1), (3), (5)) t(n)) TO '${addresses}' (FORMAT parquet);
      COPY (SELECT 9::BIGINT AS street_id, 'High Street' AS street, NULL::VARCHAR AS postcode, 51500000::INTEGER AS lat_e6, -100000::INTEGER AS lng_e6, 'streets' AS source_slug, 'x' AS source_id) TO '${streetOnlyFile(buildDir, 'GB')}' (FORMAT parquet)`)
    const places = join(dir, 'places.parquet')
    await writePlaces(places, [
      { line: '12 High St', lat: 51.501, lon: -0.1 },
      { line: '18 HIGH STREET', lat: 51.502, lon: -0.1 },
      { line: '18 High Street', lat: 51.5022, lon: -0.1 },
      // One number in two places 600 m apart is neither.
      { line: '20 High Street', lat: 51.503, lon: -0.1 },
      { line: '20 High Street', lat: 51.4976, lon: -0.1 },
      // Another town's High Street, and a street nobody knows.
      { line: '9 High Street', lat: 51.56, lon: -0.1 },
      { line: '4 Nowhere Lane', lat: 51.5, lon: -0.1 },
      { line: '5 Station Rd', lat: 51.6006, lon: 0.2 },
      { line: '7 Station Road', lat: 51.6007, lon: 0.2 },
    ])
    const options = { buildDir, country: 'GB', overtureRelease: '2026-12-16.0', places }
    const { report, skipped } = await buildBusinessHouses(options)
    expect(skipped).toBe(false)
    expect(report).toMatchObject({ slug: 'overture-places-gb', read: 9, onStreet: 7, covered: 2, compared: 1, agreeing: 1, houses: 2, apart: 1 })
    const houses = businessHousesFile(buildDir, 'GB')
    expect(await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT CAST(street_id AS VARCHAR) AS street_id, house_number, lat_e6, lng_e6, placement, source FROM read_parquet('${houses}')`))).toEqual([
      { street_id: '9', house_number: '12', lat_e6: 51501000, lng_e6: -100000, placement: 'parcel', source: 'overture-places-gb' },
      { street_id: '9', house_number: '18', lat_e6: 51502100, lng_e6: -100000, placement: 'parcel', source: 'overture-places-gb' },
    ])
    expect((await buildBusinessHouses(options)).skipped).toBe(true)
    expect((await buildBusinessHouses({ ...options, overtureRelease: '2026-12-16.1' })).skipped).toBe(false)

    const outDir = join(dir, 'store')
    await buildAddressStore(groupStagedRows(duckdbRows(stagedRowsSql(addresses, undefined, houses))), { outDir, shard: 'gb', release: 'r1', verify: true, collectSizes: false })
    const store = openStoreFile(join(outDir, 'addr-gb.sqlite'))
    try {
      const { hn } = store.db.query('SELECT hn FROM street WHERE id = 9').get() as { hn: Uint8Array }
      const at = (houseNumber: string): ReturnType<typeof resolveHouseNumber> => resolveHouseNumber({ match: scanHouseNumber(hn, houseNumber, store.sources), houseNumber, street: { lat: 51.5, lng: -0.1 }, streetBbox: [-0.1, 51.5, -0.1, 51.5], maxInterpolationGapMeters: 300 })
      expect(at('12')).toMatchObject({ confidence: 'interpolated', accuracy: 'parcel' })
      // A third of the way from 12 to 18, though the street itself is known by one point.
      expect(at('14')).toMatchObject({ confidence: 'interpolated', accuracy: 'interpolated' })
      expect(at('14').location!.lat).toBeCloseTo(51.501367, 5)
      expect(at('90').confidence).toBe('street')
    }
    finally {
      store.close()
    }
    expect(existsSync(join(buildDir, 'businesses', 'country=GB', 'staged.parquet'))).toBe(false)
  })

  it('adds the numbers a register with gaps lacks on its own streets, and none where it is complete (#408)', async () => {
    const buildDir = join(dir, 'build-gaps')
    mkdirSync(join(buildDir, 'addresses'), { recursive: true })
    // Two towns with 40 businesses on one street each: the first town's register has half of the numbers, the second's all but two.
    const house = (id: number, n: number, lat: number): string => `(${id}::BIGINT, '${n}', NULL::VARCHAR, NULL::VARCHAR, ${Math.round((lat + n / 100_000) * 1e6)}::INTEGER, 23710000::INTEGER, 'rooftop', 'register', NULL::INTEGER, NULL::VARCHAR, NULL::INTEGER, NULL::INTEGER, '${id === 1 ? 'Ερμού' : 'Αθηνάς'}')`
    const numbers = Array.from({ length: 40 }, (_, i) => i + 1)
    const known = [...numbers.filter(n => n <= 20).map(n => house(1, n, 37.96)), ...numbers.filter(n => n !== 7 && n !== 9).map(n => house(2, n, 38.26))]
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${known.join(', ')}) t(street_id, house_number, unit, postcode, lat_e6, lng_e6, placement, source, range_end, range_parity, range_end_lat_e6, range_end_lng_e6, street)) TO '${tier2InputFile(buildDir, 'GR')}' (FORMAT parquet);
      COPY (SELECT 0::BIGINT AS street_id, ''::VARCHAR AS street, NULL::VARCHAR AS postcode, 0::INTEGER AS lat_e6, 0::INTEGER AS lng_e6, 'streets' AS source_slug, 'x' AS source_id WHERE false) TO '${streetOnlyFile(buildDir, 'GR')}' (FORMAT parquet)`)
    const places = join(dir, 'places-gaps.parquet')
    await writePlaces(places, [[1, 37.96], [2, 38.26]].flatMap(([id, lat]) => numbers.map(n => ({ line: `${id === 1 ? 'Ερμού' : 'Αθηνάς'} ${n}`, country: 'GR', lat: lat! + n / 100_000, lon: 23.71 }))))
    const { report } = await buildBusinessHouses({ buildDir, country: 'GR', overtureRelease: '2026-12-16.0', places })
    expect(report).toMatchObject({ onStreet: 80, covered: 80, compared: 58, agreeing: 58, houses: 20, gapHouses: 20, gapAreas: 1 })
    const added = await Array.fromAsync(duckdbRows<{ street: string, number: number }>(`SELECT CAST(street_id AS VARCHAR) AS street, house_number::INTEGER AS number FROM read_parquet('${businessHousesFile(buildDir, 'GR')}') ORDER BY 2`))
    expect(added).toEqual(numbers.slice(20).map(number => ({ street: '1', number })))

    // A Slovak register is not lacking the numbers it writes behind the building's: `1234/5`.
    await duckdbExec(`COPY (SELECT * REPLACE ('Hlavná' AS street, lat_e6 + 9890000 AS lat_e6, 17110000 AS lng_e6, (1000 + house_number::INTEGER) || '/' || house_number || CASE WHEN house_number = '3' THEN 'A' ELSE '' END AS house_number) FROM read_parquet('${tier2InputFile(buildDir, 'GR')}') WHERE street_id = 2) TO '${tier2InputFile(buildDir, 'SK')}' (FORMAT parquet);
      COPY (SELECT * FROM read_parquet('${streetOnlyFile(buildDir, 'GR')}')) TO '${streetOnlyFile(buildDir, 'SK')}' (FORMAT parquet)`)
    const slovak = join(dir, 'places-sk.parquet')
    await writePlaces(slovak, numbers.map(n => ({ line: `Hlavná ${n === 5 ? '1005' : n === 6 ? '1006/6' : n}`, country: 'SK', lat: 48.15 + n / 100_000, lon: 17.11 })))
    expect((await buildBusinessHouses({ buildDir, country: 'SK', overtureRelease: '2026-12-16.0', places: slovak })).report).toMatchObject({ covered: 40, compared: 38, agreeing: 38, houses: 0, gapAreas: 0 })
  })

  it('takes a name without the kind of street for the only street near that has it (#408)', async () => {
    const buildDir = join(dir, 'build-bare')
    mkdirSync(join(buildDir, 'addresses'), { recursive: true })
    const house = (id: number, street: string, n: number, lat: number): string => `(${id}::BIGINT, '${n}', NULL::VARCHAR, NULL::VARCHAR, ${Math.round((lat + n / 100_000) * 1e6)}::INTEGER, -99130000::INTEGER, 'rooftop', 'register', NULL::INTEGER, NULL::VARCHAR, NULL::INTEGER, NULL::INTEGER, '${street}'::VARCHAR)`
    const numbers = Array.from({ length: 40 }, (_, i) => i + 1)
    // Half of the houses of one Pólvora are known; Allende is a private road and an avenue at once.
    const known = numbers.filter(n => n <= 20).flatMap(n => [house(1, 'PRIVADA PÓLVORA', n, 19.40), house(2, 'PRIVADA ALLENDE', n, 19.60), house(3, 'AVENIDA ALLENDE', n, 19.60)])
    const write = async (country: string): Promise<void> => duckdbExec(`COPY (SELECT * FROM (VALUES ${known.join(', ')}) t(street_id, house_number, unit, postcode, lat_e6, lng_e6, placement, source, range_end, range_parity, range_end_lat_e6, range_end_lng_e6, street)) TO '${tier2InputFile(buildDir, country)}' (FORMAT parquet);
      COPY (SELECT 0::BIGINT AS street_id, ''::VARCHAR AS street, NULL::VARCHAR AS postcode, 0::INTEGER AS lat_e6, 0::INTEGER AS lng_e6, 'streets' AS source_slug, 'x' AS source_id WHERE false) TO '${streetOnlyFile(buildDir, country)}' (FORMAT parquet)`)
    const built = async (country: string): Promise<Awaited<ReturnType<typeof buildBusinessHouses>>['report']> => {
      await write(country)
      const places = join(dir, `places-bare-${country}.parquet`)
      await writePlaces(places, numbers.flatMap(n => [{ line: `Pólvora ${n}`, country, lat: 19.40 + n / 100_000, lon: -99.13 }, { line: `Allende ${n}`, country, lat: 19.60 + n / 100_000, lon: -99.13 }]))
      return (await buildBusinessHouses({ buildDir, country, overtureRelease: '2026-12-16.0', places })).report
    }
    expect(await built('MX')).toMatchObject({ onStreet: 40, compared: 20, agreeing: 20, houses: 20, gapHouses: 20 })
    const added = await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT DISTINCT CAST(street_id AS VARCHAR) AS street FROM read_parquet('${businessHousesFile(buildDir, 'MX')}')`))
    expect(added).toEqual([{ street: '1' }])
  })

  it('finds a long road by how far it reaches, not by its middle (#409)', async () => {
    const buildDir = join(dir, 'build-extents')
    mkdirSync(join(buildDir, 'addresses'), { recursive: true })
    const extents = join(dir, 'extents.parquet')
    // Two roads of one name, 4 km and 200 m long with their middles 2.6 km apart, a third without an extent, and one of another register.
    await duckdbExec(`COPY (SELECT 0::BIGINT AS street_id, ''::VARCHAR AS house_number, NULL::VARCHAR AS unit, NULL::VARCHAR AS postcode, 0::INTEGER AS lat_e6, 0::INTEGER AS lng_e6, 'rooftop' AS placement, 'register' AS source, ''::VARCHAR AS street WHERE false) TO '${tier2InputFile(buildDir, 'GB')}' (FORMAT parquet);
      COPY (SELECT * FROM (VALUES (1::BIGINT, 'Fulwood Road', 53370000, -1520000, 'os-open-names-gb', 'long'), (2, 'Fulwood Road', 53393000, -1520000, 'os-open-names-gb', 'short'), (3, 'Mill Lane', 53370000, -1520000, 'os-open-names-gb', 'pointed'), (4, 'Bog Road', 53370000, -1520000, 'ni-streets', 'long'))
        t(street_id, street, lat_e6, lng_e6, source_slug, source_id)) TO '${streetOnlyFile(buildDir, 'GB')}' (FORMAT parquet);
      COPY (SELECT * FROM (VALUES ('long', 53.352, -1.521, 53.388, -1.519), ('short', 53.392, -1.521, 53.394, -1.519), ('pointed', NULL, NULL, NULL, NULL)) t(id, south, west, north, east)) TO '${extents}' (FORMAT parquet)`)
    const places = join(dir, 'places-extents.parquet')
    const at = (line: string, lat: number): { line: string, lat: number, lon: number } => ({ line, lat, lon: -1.52 })
    await writePlaces(places, [
      at('216 Fulwood Road', 53.3521), // 2 km from the long road's middle, in its extent
      at('300 Fulwood Road', 53.3895), // 170 m beyond the long road, 280 m short of the short one
      at('2 Fulwood Road', 53.3931), // in the short one
      at('9 Fulwood Road', 53.3490), // 330 m beyond the long road
      at('5 Mill Lane', 53.3760), // 670 m from a point, which is all there is
      at('6 Bog Road', 53.3760),
    ])
    const options = { buildDir, country: 'GB', overtureRelease: '2026-12-16.0', places }
    const houses = async (): Promise<string[]> => (await Array.fromAsync(duckdbRows<{ s: string, house_number: string }>(`SELECT street_id::VARCHAR AS s, house_number FROM read_parquet('${businessHousesFile(buildDir, 'GB')}') ORDER BY street_id, house_number`))).map(r => `${r.s} ${r.house_number}`)
    await buildBusinessHouses({ ...options, extents: { file: extents, sha256: 'a' } })
    expect(await houses()).toEqual(['1 216', '1 300', '2 2', '3 5', '4 6'])
    // By their middles alone the far end is lost.
    expect((await buildBusinessHouses(options)).skipped).toBe(false)
    expect(await houses()).toEqual(['2 2', '2 300', '3 5', '4 6'])
  })

  it('takes the food register\'s houses beside those of businesses (#380)', async () => {
    const buildDir = join(dir, 'build-register')
    mkdirSync(join(buildDir, 'addresses'), { recursive: true })
    await duckdbExec(`COPY (SELECT 0::BIGINT AS street_id, ''::VARCHAR AS house_number, NULL::VARCHAR AS unit, NULL::VARCHAR AS postcode, 0::INTEGER AS lat_e6, 0::INTEGER AS lng_e6, 'rooftop' AS placement, 'register' AS source, ''::VARCHAR AS street WHERE false) TO '${tier2InputFile(buildDir, 'GB')}' (FORMAT parquet);
      COPY (SELECT 9::BIGINT AS street_id, 'Church Street' AS street, NULL::VARCHAR AS postcode, 56270000::INTEGER AS lat_e6, -3130000::INTEGER AS lng_e6, 'streets' AS source_slug, 'x' AS source_id) TO '${streetOnlyFile(buildDir, 'GB')}' (FORMAT parquet)`)
    const places = join(dir, 'places-register.parquet')
    await writePlaces(places, [{ line: '83 Church Street', lat: 56.2712, lon: -3.13 }, { line: '7 Church Street', lat: 56.2705, lon: -3.13 }])
    const premises = (AddressLine1: string, Latitude: string): Record<string, unknown> => ({ AddressLine1, PostCode: 'KY15 7ND', Geocode: { Latitude, Longitude: '-3.13' } })
    const get = (async (url: string) => Response.json(url.endsWith('/Authorities')
      ? { authorities: [{ LocalAuthorityIdCode: '1' }] }
      : { FHRSEstablishment: { EstablishmentCollection: [premises('83 Church Street Ladybank Cupar Fife', '56.2710'), premises('90 Church Street Mews', '56.2710'), premises('11 Church Street, Ladybank', '56.2706')] } })) as unknown as typeof fetch
    const file = await prepareFoodRegister({ version: '2026-12-27', dir: join(dir, 'register'), fetch: get, kept: null, least: { authorities: 1, houses: 1 } })
    const options = { buildDir, country: 'GB', overtureRelease: '2026-12-16.0', places }
    const { report } = await buildBusinessHouses({ ...options, register: { file, slug: 'fsa-gb-food-hygiene', version: '2026-12-27' } })
    expect(report).toMatchObject({ read: 5, onStreet: 4, houses: 3, registerHouses: 2, registerSlug: 'fsa-gb-food-hygiene', registerVersion: '2026-12-27' })
    // Number 83 is in both, 22 m apart (#409).
    expect(report).toMatchObject({ compared: 0, registerCompared: 0, givenByBoth: 1, bothAgreeing: 1 })
    expect(await Array.fromAsync(duckdbRows<Record<string, unknown>>(`SELECT house_number, lat_e6, placement, source FROM read_parquet('${businessHousesFile(buildDir, 'GB')}') ORDER BY lat_e6`))).toEqual([
      { house_number: '7', lat_e6: 56270500, placement: 'parcel', source: 'overture-places-gb' },
      { house_number: '11', lat_e6: 56270600, placement: 'parcel', source: 'fsa-gb-food-hygiene' },
      { house_number: '83', lat_e6: 56271000, placement: 'parcel', source: 'fsa-gb-food-hygiene' },
    ])
    // Without the register again: its houses go.
    expect(await buildBusinessHouses(options)).toMatchObject({ skipped: false, report: { houses: 2, registerHouses: 0 } })
  })

  it('adds the numbers an official list has and a street with houses lacks, if the list agrees with the register (#383)', async () => {
    const run = async (name: string, off: number): Promise<{ numbers: string[], report: Awaited<ReturnType<typeof buildBusinessHouses>>['report'] }> => {
      const buildDir = join(dir, name)
      mkdirSync(join(buildDir, 'addresses'), { recursive: true })
      // 600 houses of the register on one street, every other number.
      await duckdbExec(`COPY (SELECT 5::BIGINT AS street_id, (i * 2)::VARCHAR AS house_number, NULL::VARCHAR AS unit, NULL::VARCHAR AS postcode, (19400000 + i * 20)::INTEGER AS lat_e6, -99100000::INTEGER AS lng_e6, 'rooftop' AS placement, 'register' AS source, 'Avenida Juárez' AS street FROM range(1, 601) t(i)) TO '${tier2InputFile(buildDir, 'MX')}' (FORMAT parquet);
        COPY (SELECT 9::BIGINT AS street_id, 'x' AS street, NULL::VARCHAR AS postcode, 0::INTEGER AS lat_e6, 0::INTEGER AS lng_e6, 's' AS source_slug, 'x' AS source_id WHERE false) TO '${streetOnlyFile(buildDir, 'MX')}' (FORMAT parquet);
        COPY (SELECT i AS line, r.reading, i::VARCHAR AS number, r.street, 19.4 + i / 100000 + ${off} AS lat, -99.1 AS lon FROM range(1, 1201) t(i), (VALUES (0, 'CALLE JUÁREZ'), (1, 'AVENIDA JUÁREZ')) r(reading, street)) TO '${join(buildDir, 'list.parquet')}' (FORMAT parquet)`)
      const places = join(buildDir, 'places.parquet')
      await writePlaces(places, [{ line: 'Avenida Juárez 301', country: 'MX', lat: 19.403, lon: -99.1 }])
      const { report } = await buildBusinessHouses({ buildDir, country: 'MX', overtureRelease: '2026-12-16.0', places, register: { file: join(buildDir, 'list.parquet'), slug: 'inegi-mx-denue', version: '2026-12-27' } })
      const numbers = await Array.fromAsync(duckdbRows<{ n: string }>(`SELECT house_number AS n FROM read_parquet('${businessHousesFile(buildDir, 'MX')}') ORDER BY house_number::INTEGER`))
      return { numbers: numbers.map(r => r.n), report }
    }
    const near = await run('list-near', 0)
    expect(near.numbers).toEqual(Array.from({ length: 600 }, (_, i) => String(i * 2 + 1)))
    expect(near.report).toMatchObject({ registerCompared: 600, registerAgreeing: 600, registerHouses: 600, compared: 0 })
    // The same list 220 m off: it says otherwise, and none is used.
    const off = await run('list-off', 0.002)
    expect(off.numbers).toEqual([])
    expect(off.report).toMatchObject({ registerCompared: 600, registerAgreeing: 0, registerHouses: 0 })
  })

  it('uses none where the register too often says otherwise', () => {
    expect(businessesAgree({ compared: 1000, agreeing: 949 })).toBe(true)
    expect(businessesAgree({ compared: 1000, agreeing: 791 })).toBe(false)
    // Nothing to compare with: judged by the countries that have a register.
    expect(businessesAgree({ compared: 0, agreeing: 0 })).toBe(true)
  })
})
