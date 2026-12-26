import type { StagingRow } from '../../app/Data/StagingSchema'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conflateCountry, conflatedFile, streetKeysFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { postcodeFiles, type PostcodeFiles, postcodesAgree } from '../../app/Data/MissingPostcodes'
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

interface House { street: string, number: string, town: string, lat: number, lon: number, postcode?: string }
interface Shop { code: string, lat: number, lon: number, dataset?: string, held?: boolean }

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
      `'${idOf(`${name}${i}-`, shop.held)}'`, `[{'postcode': '${shop.code}', 'country': '${country}'}]`, `[{'dataset': '${shop.dataset ?? 'meta'}'}]`,
      `{'xmin': ${shop.lon}::DOUBLE, 'xmax': ${shop.lon}::DOUBLE, 'ymin': ${shop.lat}::DOUBLE, 'ymax': ${shop.lat}::DOUBLE}`,
    ].join(', ')})`)
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${rows.join(', ')}) t(id, addresses, sources, bbox)) TO '${places}' (FORMAT parquet)`)
    const answer = (async () => new Response(zipBytes([{ name: `${country}.txt`, text: codes.join('\n') }]))) as unknown as typeof fetch
    return (await postcodeFiles({ country, cacheDir, approved: new Set(['geonames-global']), businesses: { places, release: '2026-12-16.0' }, fetch: answer, minCodes: 1 }))!
  }

  async function conflate(name: string, country: string, houses: House[], postcodes?: PostcodeFiles) {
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
    const { report } = await conflateCountry({ buildDir, country, sources: sourceTable([{ slug: 'reg', provider: 'national' }]), postcodes })
    const rows = await Array.fromAsync(duckdbRows<{ id: string, street: string, number: string, postcode: string | null }>(`SELECT CAST(street_id AS VARCHAR) AS id, street, number, postcode FROM read_parquet('${conflatedFile(buildDir, country)}') ORDER BY source_id`))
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

  it('makes nothing for a country with postcodes, or without both its sources', async () => {
    const options = { cacheDir: join(dir, 'none'), businesses: { places: 'places.parquet', release: '2026-12-16.0' }, fetch: (() => { throw new Error('no download') }) as unknown as typeof fetch }
    expect(await postcodeFiles({ ...options, country: 'FR', approved: new Set(['geonames-global']) })).toBeUndefined()
    expect(await postcodeFiles({ ...options, country: 'IT', approved: new Set() })).toBeUndefined()
    expect(await postcodeFiles({ ...options, country: 'IT', approved: new Set(['geonames-global']), businesses: undefined })).toBeUndefined()
  })

  it('is not used where it gives back too few of the known codes', () => {
    expect(postcodesAgree({ checked: 1000, right: 990 })).toBe(true)
    expect(postcodesAgree({ checked: 1000, right: 989 })).toBe(false)
    expect(postcodesAgree({ checked: 999, right: 0 })).toBe(true)
  })
})
