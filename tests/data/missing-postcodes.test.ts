import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conflateCountry, conflatedFile, streetKeysFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { BLOCK_RIGHT_SHARE, blockPostcodes, postcodeAreas, postcodeFiles, type PostcodeFiles, postcodesAgree } from '../../app/Data/MissingPostcodes'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { zipBytes } from '../fixtures/ip'

/** Postcodes for addresses whose register gives none (#348). Streets, houses and businesses are invented. */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const lit = (value: string | null): string => value === null ? 'NULL::VARCHAR' : `'${value.replaceAll('\'', '\'\'')}'`
const md5 = (text: string): string => new Bun.CryptoHasher('md5').update(text).digest('hex')
/** An id the build reads, or one of those it leaves to the accuracy run. */
function idOf(name: string, held = false): string {
  for (let i = 0; ; i++) {
    if ((md5(`${name}${i}`) < '08') === held)
      return `${name}${i}`
  }
}

interface House { street: string, number: string, town: string | null, lat: number, lon: number, postcode?: string }
interface Shop { code: string, town?: string, lat: number, lon: number, dataset?: string, held?: boolean }

describe('postcodes for registers without them (#348)', () => {
  let dir = ''
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-missing-postcodes-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** GeoNames' columns: country, code, place, three levels with their codes, position. */
  const code = (country: string, postcode: string, place: string, lat: number, lon: number): string =>
    [country, postcode, place, 'Region', '1', 'District', '2', '', '3', lat, lon, '6'].join('\t')

  async function files(name: string, country: string, codes: string[], shops: Shop[]): Promise<PostcodeFiles> {
    const cacheDir = join(dir, name, 'cache')
    mkdirSync(cacheDir, { recursive: true })
    const places = join(dir, name, 'places.parquet')
    const rows = shops.map((shop, i) => `(${[
      `'${idOf(`${name}${i}-`, shop.held)}'`, `[{'postcode': '${shop.code}', 'locality': ${lit(shop.town ?? null)}, 'country': '${country}'}]`, `[{'dataset': '${shop.dataset ?? 'meta'}'}]`,
      `{'xmin': ${shop.lon}::DOUBLE, 'xmax': ${shop.lon}::DOUBLE, 'ymin': ${shop.lat}::DOUBLE, 'ymax': ${shop.lat}::DOUBLE}`,
    ].join(', ')})`)
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${rows.join(', ')}) t(id, addresses, sources, bbox)) TO '${places}' (FORMAT parquet)`)
    const answer = (async () => new Response(zipBytes([{ name: `${country}.txt`, text: codes.join('\n') }]))) as unknown as typeof fetch
    return (await postcodeFiles({ country, cacheDir, approved: new Set(['geonames-global']), businesses: { places, release: '2026-12-16.0' }, fetch: answer, minCodes: 1 }))!
  }

  async function conflate(name: string, country: string, houses: House[], postcodes?: PostcodeFiles, postTowns?: string) {
    const buildDir = join(dir, name, postcodes ? 'with' : 'without')
    const stage = join(buildDir, 'stage', `country=${country}`)
    mkdirSync(stage, { recursive: true })
    const staged = houses.map((h, i) => {
      const row: Partial<Record<keyof StagingRow, string>> = {
        source_slug: lit('reg'), source_id: lit(`a${i}`), country: lit(country), locality: lit(h.town), postcode: lit(h.postcode ?? null), street: lit(h.street), number: lit(h.number),
        lat: `${h.lat}::DOUBLE`, lon: `${h.lon}::DOUBLE`, placement: '\'rooftop\'', retired: 'false',
      }
      return `(${STAGING_COLUMN_NAMES.map(column => row[column as keyof StagingRow] ?? 'NULL::VARCHAR').join(', ')})`
    })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${staged.join(', ')}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const { report } = await conflateCountry({ buildDir, country, sources: sourceTable([{ slug: 'reg', provider: 'national' }]), postcodes, postTowns })
    const rows = await Array.fromAsync(duckdbRows<{ id: string, street: string, number: string, postcode: string | null, post_town: string | null }>(`SELECT CAST(street_id AS VARCHAR) AS id, street, number, postcode, post_town FROM read_parquet('${conflatedFile(buildDir, country)}') ORDER BY source_id`))
    const keys = await Array.fromAsync(duckdbRows<{ street_key: string }>(`SELECT street_key FROM read_parquet('${streetKeysFile(buildDir, country)}') ORDER BY street_key`))
    return { report, rows, keys: keys.map(k => k.street_key) }
  }

  const around = (lat: number, lon: number, codes: string[]): Shop[] => codes.map((c, i) => ({ code: c, lat: lat + (i + 1) * 0.0006, lon }))

  it('takes the one code of a town that businesses confirm, or the one three of them agree on, and changes no id', async () => {
    const codes = [
      code('DE', '37619', 'Kleinstadt', 51.9, 9.5), code('DE', '30159', 'Großstadt', 52.37, 9.73), code('DE', '30161', 'Großstadt', 52.38, 9.75),
      // The same name far away is another town.
      code('DE', '01234', 'Kleinstadt', 50.9, 13.9),
    ]
    const houses: House[] = [
      { street: 'Hauptstraße', number: '1', town: 'Kleinstadt', lat: 51.9, lon: 9.5 },
      { street: 'Marktstraße', number: '2', town: 'Großstadt, Landeshauptstadt', lat: 52.37, lon: 9.73 },
      // Businesses of two codes around, and none at all.
      { street: 'Grenzweg', number: '3', town: 'Großstadt, Landeshauptstadt', lat: 52.375, lon: 9.76 },
      { street: 'Feldweg', number: '4', town: 'Großstadt, Landeshauptstadt', lat: 52.4, lon: 9.8 },
      // The town says one code, the businesses another.
      { street: 'Am Rand', number: '5', town: 'Kleinstadt', lat: 51.92, lon: 9.52 },
      // The register's own code stays, whatever the businesses say.
      { street: 'Marktstraße', number: '6', town: 'Großstadt, Landeshauptstadt', lat: 52.37, lon: 9.73, postcode: '30161' },
      // Two of three confirm the town's code, one of two does not, and nobody is there to ask.
      { street: 'Bergstraße', number: '7', town: 'Kleinstadt', lat: 51.94, lon: 9.5 },
      { street: 'Talstraße', number: '8', town: 'Kleinstadt', lat: 51.96, lon: 9.5 },
      { street: 'Waldweg', number: '9', town: 'Kleinstadt', lat: 51.98, lon: 9.5 },
    ]
    const shops = [
      ...around(52.37, 9.73, ['30159', '30159', '30159', '30161']), ...around(52.375, 9.76, ['30161', '30159', '30161']), ...around(51.92, 9.52, ['37603', '37603', '37603']),
      ...around(51.9, 9.5, ['37619']), ...around(51.94, 9.5, ['37603', '37619', '37619']), ...around(51.96, 9.5, ['37619', '37603']),
    ]
    const found = await files('de', 'DE', [...codes, code('DE', '37603', 'Nachbarort', 51.93, 9.53)], shops)
    const before = await conflate('de', 'DE', houses)
    const after = await conflate('de', 'DE', houses, found)
    expect(after.rows.map(r => r.postcode ?? '')).toEqual(['37619', '30159', '', '', '', '30161', '37619', '', ''])
    expect(after.rows.map(r => [r.id, r.street, r.number])).toEqual(before.rows.map(r => [r.id, r.street, r.number]))
    expect(after.keys).toEqual(before.keys)
    expect(before.report.postcodes).toBeUndefined()
    expect(after.report.postcodes).toEqual({ missing: 8, filled: 3, byTown: 2, byBusinesses: 1, disagreeing: 2, checked: 1, right: 0 })
  })

  it('takes a code the list lacks for one of the town\'s, where enough of its businesses give it (#378)', async () => {
    const codes = [code('DE', '06731', 'Bitterfeld-Wolfen', 51.62, 12.32), code('DE', '06749', 'Bitterfeld', 51.62, 12.33)]
    const houses: House[] = [
      { street: 'Saarstraße', number: '16', town: 'Bitterfeld-Wolfen, Stadt', lat: 51.62, lon: 12.33 },
      { street: 'Thalheimer Straße', number: '1', town: 'Bitterfeld-Wolfen, Stadt', lat: 51.66, lon: 12.3 },
    ]
    const filled = async (name: string, elsewhere: number): Promise<Array<string | null>> => {
      const town = 'Bitterfeld-Wolfen'
      const shops: Shop[] = [
        ...around(51.62, 12.33, ['06749', '06749', '06749']).map(shop => ({ ...shop, town })), ...around(51.66, 12.3, ['06731', '06731', '06731']).map(shop => ({ ...shop, town })),
        ...Array.from({ length: elsewhere }, (_, i) => ({ code: '06749', town, lat: 51.63 + i * 0.001, lon: 12.36 })),
      ]
      return (await conflate(name, 'DE', houses, await files(name, 'DE', codes, shops))).rows.map(row => row.postcode)
    }
    expect(await filled('said', 7)).toEqual(['06749', '06731'])
    // Nine places with that code could be the next town's.
    expect(await filled('hardly-said', 6)).toEqual([null, '06731'])
  })

  it('leaves out Foursquare\'s records, those of the accuracy run, and a code far from its town', async () => {
    const codes = [code('DE', '30159', 'Großstadt', 52.37, 9.73), code('DE', '30161', 'Großstadt', 52.38, 9.75), code('DE', '80331', 'Weitweg', 48.14, 11.57)]
    const house: House = { street: 'Marktstraße', number: '2', town: 'Großstadt', lat: 52.37, lon: 9.73 }
    const filled = async (name: string, change: Partial<Shop>): Promise<string | null> => {
      const [first, ...others] = around(52.37, 9.73, ['30159', '30159', '30159'])
      return (await conflate(name, 'DE', [house], await files(name, 'DE', codes, [{ ...first!, ...change }, ...others]))).rows[0]!.postcode
    }
    expect(await filled('all', {})).toBe('30159')
    expect(await filled('foursquare', { dataset: 'Foursquare' })).toBeNull()
    expect(await filled('held', { held: true })).toBeNull()
    expect(await filled('far', { code: '80331' })).toBeNull()
  })

  it('asks the businesses alone where GeoNames lists no codes, as in Greece (#387)', async () => {
    const shops = [...around(40.63, 22.95, ['546 23', '54623', '54623', '54624']), ...around(40.65, 22.95, ['54630', '54629', '54630'])]
    const cacheDir = join(dir, 'gr', 'cache')
    const found = await files('gr', 'GR', [], shops)
    expect(found.codes).toBeUndefined()
    expect(await Array.fromAsync(new Bun.Glob('postcodes-*').scan(cacheDir))).toEqual([])
    const after = await conflate('gr', 'GR', [
      { street: 'ΤΣΙΜΙΣΚΗ', number: '1', town: 'Θεσσαλονίκη', lat: 40.63, lon: 22.95 },
      { street: 'ΜΟΝΑΣΤΗΡΙΟΥ', number: '2', town: 'Θεσσαλονίκη', lat: 40.65, lon: 22.95 },
    ], found)
    expect(after.rows.map(r => r.postcode)).toEqual(['54623', null])

    // The old code of a town that has new ones is no answer; where it was never split it is.
    const newer = Array.from({ length: 20 }, (_, i) => ({ code: '49131', lat: 39.6 + i * 0.001, lon: 19.9 }))
    const split = await conflate('gr-split', 'GR', [
      { street: 'ΚΑΠΟΔΙΣΤΡΙΟΥ', number: '1', town: 'Κέρκυρα', lat: 39.65, lon: 19.92 },
      { street: 'ΣΠΗΛΙΑΔΟΥ', number: '2', town: 'Πρέβεζα', lat: 38.95, lon: 20.75 },
    ], await files('gr-split', 'GR', [], [...newer, ...around(39.65, 19.92, ['49100', '49100', '49100']), ...around(38.95, 20.75, ['48100', '48100', '48100'])]))
    expect(split.rows.map(r => r.postcode)).toEqual([null, '48100'])
  })

  it('gives the same answer in whatever order two equally near businesses are read (#369)', async () => {
    // One step is 50 m: nearer to each other, businesses of one code count once.
    const beside = (code: string, steps: number): Shop => ({ code, lat: 40.63 + steps * 0.0005, lon: 22.95 })
    const asked = async (name: string, shops: Shop[]): Promise<string | null> =>
      (await conflate(name, 'GR', [{ street: 'ΤΣΙΜΙΣΚΗ', number: '1', town: 'Θεσσαλονίκη', lat: 40.63, lon: 22.95 }], await files(name, 'GR', [], shops))).rows[0]!.postcode
    const near = [beside('54623', 1), beside('54623', 2)]
    // Two at one spot: the lower code is the third nearest, which agrees with the others or does not.
    for (const [name, other, answer] of [['higher', '54624', '54623'], ['lower', '54622', null]] as const) {
      const tied = [beside('54623', 3), beside(other, 3)]
      expect(await asked(`tie-${name}`, [...near, ...tied])).toBe(answer)
      expect(await asked(`tie-${name}-turned`, [...tied.reverse(), ...near])).toBe(answer)
    }
  })

  it('makes nothing for a country with postcodes, or without both its sources', async () => {
    const options = { cacheDir: join(dir, 'none'), businesses: { places: 'places.parquet', release: '2026-12-16.0' }, fetch: (() => { throw new Error('no download') }) as unknown as typeof fetch }
    expect(await postcodeFiles({ ...options, country: 'FR', approved: new Set(['geonames-global']) })).toBeUndefined()
    expect(await postcodeFiles({ ...options, country: 'IT', approved: new Set() })).toBeUndefined()
    expect(await postcodeFiles({ ...options, country: 'IT', approved: new Set(['geonames-global']), businesses: undefined })).toBeUndefined()
  })

  it('takes the ZIP code the three nearest Census blocks agree on, in the United States only', async () => {
    // (ZIP, lat, lon) of the middle of a block side of 100 m.
    const sides: [string | null, number, number][] = [
      ['78130', 29.7030, -98.1240], ['78130', 29.7030, -98.1232], ['78130', 29.7036, -98.1240], [null, 29.7031, -98.1239],
      // Where two ZIP codes meet, and only two blocks near.
      ['78130', 29.7200, -98.1240], ['78132', 29.7205, -98.1240], ['78130', 29.7195, -98.1240],
      ['78130', 29.7400, -98.1240], ['78130', 29.7405, -98.1240], ['78130', 29.7440, -98.1240],
    ]
    const ranges = join(dir, 'ranges.parquet')
    const e6 = (n: number): number => Math.round(n * 1e6)
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${sides.map(([zip, lat, lon]) => `(${lit(zip)}, ${e6(lat)}, ${e6(lon - 0.0005)}, ${e6(lat)}, ${e6(lon + 0.0005)})`).join(', ')}) t(zip, start_lat_e6, start_lng_e6, end_lat_e6, end_lng_e6)) TO '${ranges}' (FORMAT parquet)`)
    const blocks = (await blockPostcodes('US', ranges, join(dir, 'blocks.parquet')))!
    const houses: House[] = [
      { street: 'Center St', number: '190', town: 'New Braunfels', lat: 29.7031, lon: -98.1239 },
      { street: 'Border Rd', number: '1', town: 'New Braunfels', lat: 29.7201, lon: -98.1240 },
      { street: 'Ranch Rd', number: '2', town: 'New Braunfels', lat: 29.7402, lon: -98.1240 },
      { street: 'Center St', number: '194', town: 'New Braunfels', lat: 29.7031, lon: -98.1239, postcode: '78130-4512' },
    ]
    const after = await conflate('us', 'US', houses, blocks)
    expect(after.rows.map(r => r.postcode ?? '')).toEqual(['78130', '', '', '78130-4512'])
    // The nine-digit code of the register is the same ZIP code.
    expect(after.report.postcodes).toMatchObject({ missing: 3, filled: 1, byBusinesses: 1, byTown: 0, checked: 1, right: 1 })
    // Houses beside each other share a square: each gets the code once.
    const beside = Array.from({ length: 6 }, (_, i): House => ({ street: 'Center St', number: String(200 + i), town: 'New Braunfels', lat: 29.7031 + i * 0.00002, lon: -98.1239 }))
    const row = await conflate('us-beside', 'US', beside, blocks)
    expect(row.rows.map(r => [r.number, r.postcode])).toEqual(beside.map(h => [h.number, '78130']))
    expect(row.report).toMatchObject({ rowsIn: 6, addresses: 6, postcodes: { missing: 6, filled: 6 } })
    // A square where every address has one may be left out of the check, and nothing there changes.
    const known = await conflate('us-known', 'US', houses.slice(3), blocks)
    expect(known.report.postcodes!.checked).toBeLessThanOrEqual(1)
    expect(known.rows[0]!.postcode).toBe('78130-4512')
    // An address without any town takes the one of the ZIP code found for it, and its street keeps its id (#314).
    const towns = join(dir, 'towns.parquet')
    await duckdbExec(`COPY (SELECT '78130' AS postcode, 'New Braunfels' AS town, 'TX' AS region) TO '${towns}' (FORMAT parquet)`)
    const nowhere = houses.slice(0, 3).map(house => ({ ...house, town: null }))
    const [lone, named] = [await conflate('us-lone', 'US', nowhere, blocks), await conflate('us-named', 'US', nowhere, blocks, towns)]
    expect(named.rows.map(r => [r.postcode, r.post_town])).toEqual([['78130', 'New Braunfels'], [null, null], [null, null]])
    expect(named.rows.map(r => r.id)).toEqual(lone.rows.map(r => r.id))
    expect(await blockPostcodes('PR', ranges, join(dir, 'other.parquet'))).toBeUndefined()
    expect(await blockPostcodes('US', join(dir, 'none.parquet'), join(dir, 'other.parquet'))).toBeUndefined()
  })

  it('takes the ZIP code of the Census area an address lies well inside, where the codes known there confirm it (#407)', async () => {
    const name = 'tl_2026_us_zcta520'
    const shapes = join(dir, `${name}-files`)
    mkdirSync(shapes, { recursive: true })
    /** Squares of 0.2 degrees side by side, from 100 degrees west: Miles, Rowena and Ballinger. */
    const [miles, rowena, ballinger] = [-100, -99.8, -99.6]
    const square = (zip: string, w: number): string => `('${zip}', ST_GeomFromText('POLYGON((${w} 31.4, ${w + 0.2} 31.4, ${w + 0.2} 31.6, ${w} 31.6, ${w} 31.4))'))`
    await duckdbExec(`INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
COPY (SELECT * FROM (VALUES ${[square('76861', miles), square('76875', rowena), square('76821', ballinger)].join(', ')}) t(ZCTA5CE20, geom)) TO '${join(shapes, `${name}.shp`)}' (FORMAT GDAL, DRIVER 'ESRI Shapefile');`)
    const zip = join(dir, `${name}.zip`)
    writeFileSync(zip, zipBytes(readdirSync(shapes).map(file => ({ name: file, bytes: new Uint8Array(readFileSync(join(shapes, file))) }))))
    const areas = await postcodeAreas(zip)
    expect(await postcodeAreas(zip)).toBe(areas)

    // Block sides far from every house: Miles' have its code, Rowena's a newer one, and Ballinger has none.
    const sides = [['76861', miles], ['76999', rowena]].flatMap(([code, w]) => Array.from({ length: 400 }, (_, i) => `('${code}', ${31.41 + Math.floor(i / 20) * 0.001}, ${Number(w) + 0.01 + (i % 20) * 0.001})`))
    const businesses = join(dir, 'far-blocks.parquet')
    await duckdbExec(`COPY (SELECT code, lat::DOUBLE AS lat, lon::DOUBLE AS lon FROM (VALUES ${sides.join(', ')}) t(code, lat, lon)) TO '${businesses}' (FORMAT parquet)`)
    const towns = join(dir, 'area-towns.parquet')
    await duckdbExec(`COPY (SELECT '76861' AS postcode, 'Miles' AS town, 'TX' AS region) TO '${towns}' (FORMAT parquet)`)
    const houses: House[] = [
      { street: 'FM 380', number: '1', town: null, lat: 31.55, lon: miles + 0.1 },
      // 100 metres from the edge, in the area whose code was split, and in the one nothing is known of.
      { street: 'FM 381', number: '1', town: null, lat: 31.5991, lon: miles + 0.1 },
      { street: 'FM 382', number: '1', town: null, lat: 31.55, lon: rowena + 0.1 },
      { street: 'FM 383', number: '1', town: null, lat: 31.55, lon: ballinger + 0.1 },
      { street: 'FM 384', number: '1', town: 'Ballinger', lat: 31.55, lon: miles + 0.12, postcode: '76821' },
    ]
    const files: PostcodeFiles = { businesses, within: 200, rightShare: BLOCK_RIGHT_SHARE, checkOneIn: 1 }
    const [before, after] = [await conflate('area-before', 'US', houses, files, towns), await conflate('area-after', 'US', houses, { ...files, areas }, towns)]
    expect(before.rows.map(r => r.postcode)).toEqual([null, null, null, null, '76821'])
    expect(after.rows.map(r => [r.street, r.postcode, r.post_town])).toEqual([
      ['FM 380', '76861', 'Miles'], ['FM 381', null, null], ['FM 382', null, null], ['FM 383', null, null], ['FM 384', '76821', null],
    ])
    expect(after.rows.map(r => r.id)).toEqual(before.rows.map(r => r.id))
    expect(after.report.postcodes).toMatchObject({ missing: 4, filled: 1, byArea: 1, byBusinesses: 0, checked: 0 })
    expect(before.report.postcodes).not.toHaveProperty('byArea')
  })

  it('is not used where it gives back too few of the known codes', () => {
    expect(postcodesAgree({ checked: 1000, right: 990 })).toBe(true)
    expect(postcodesAgree({ checked: 1000, right: 989 })).toBe(false)
    expect(postcodesAgree({ checked: 999, right: 0 })).toBe(true)
    expect(postcodesAgree({ checked: 1000, right: 981 }, BLOCK_RIGHT_SHARE)).toBe(true)
    expect(postcodesAgree({ checked: 1000, right: 979 }, BLOCK_RIGHT_SHARE)).toBe(false)
  })
})
