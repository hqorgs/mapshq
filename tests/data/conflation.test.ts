import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertNoBuildCollisions, BuildIdCollisionError, conflateCountry, conflatedFile, joinSpellings, streetKeysFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { COPY_OF, sourceTable, supersededSources } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { profileFor } from '../../app/Search/profiles'
import { streetId } from '../../app/Data/StreetKey'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

/** (slug, id, locality, postcode, street, number, lat, lon, placement) */
type Row = [string, string, string, string | null, string | null, string | null, number, number, string]

const ROWS: Row[] = [
  // The same address from a register (unknown placement) and OpenAddresses (rooftop), 10 m apart.
  ['reg-fr', 'r1', 'Paris', '75002', 'Rue de la Paix', '1', 48.86900, 2.33150, 'unknown'],
  ['oa-fr', 'o1', 'Paris', '75002', 'Rue de la Paix', '1', 48.86909, 2.33150, 'rooftop'],
  // Same key, 2 km away: kept, both flagged ambiguous.
  ['reg-fr', 'r2', 'Paris', '75002', 'Rue de la Paix', '3', 48.86900, 2.33200, 'unknown'],
  ['reg-fr', 'r3', 'Paris', '75002', 'RUE DE LA PAIX', '3', 48.88700, 2.33200, 'unknown'],
  // Same register twice, a parcel centroid and a rooftop: the rooftop wins.
  ['reg-fr', 'r4', 'Paris', '75002', 'Rue de la Paix', '5', 48.86920, 2.33160, 'parcel'],
  ['reg-fr', 'r5', 'Paris', '75002', 'Rue de la Paix', '5', 48.86921, 2.33161, 'rooftop'],
  // The OSM gap layer duplicates address 1 exactly: never merged with anything else.
  ['osm-fr', 'w1', 'Paris', '75002', 'Rue de la Paix', '1', 48.86900, 2.33150, 'unknown'],
  // A village without street names.
  ['reg-fr', 'v1', 'Kerlouan', '29890', null, '12', 48.6450, -4.3660, 'unknown'],
]

const SOURCES = sourceTable([
  { slug: 'reg-fr', provider: 'national' },
  { slug: 'oa-fr', provider: 'openaddresses' },
  { slug: 'osm-fr', provider: 'osm' },
])

const lit = (v: string | null): string => v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`

async function writeStaged(dir: string): Promise<void> {
  const stage = join(dir, 'stage', 'country=FR')
  mkdirSync(stage, { recursive: true })
  const values = ROWS.map(([slug, id, loc, pc, street, num, lat, lon, placement]) =>
    `(${lit(slug)}, ${lit(id)}, 'FR', NULL::VARCHAR, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, ${lit(placement)}, false, NULL::VARCHAR)`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
}

interface Out { source_id: string, street_id: string, duplicate: boolean, ambiguous: boolean, anchor_slug: string }

let root: string

describe('conflation (#33)', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-conflate-'))
    await writeStaged(join(root, 'a'))
    await writeStaged(join(root, 'b'))
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('fails when a join repeats a row, and leaves no file behind', async () => {
    const dir = join(root, 'repeated')
    const stage = join(dir, 'stage', 'country=US')
    mkdirSync(stage, { recursive: true })
    await duckdbExec(`COPY (SELECT * FROM (VALUES ('nad-us', 'n1', 'US', 'NY', NULL::VARCHAR, 'Albion', NULL::VARCHAR, '14411', 'Main Street', '1', NULL::VARCHAR, 43.2::DOUBLE, -78.2::DOUBLE, 'rooftop', false, NULL::VARCHAR)) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    const twice = join(dir, 'towns.parquet')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ('14411', 'NY', 'Albion'), ('14411', 'NY', 'Carlton')) t(postcode, region, town)) TO '${twice}' (FORMAT parquet)`)
    const sources = sourceTable([{ slug: 'nad-us', provider: 'nad' }])
    await expect(conflateCountry({ buildDir: dir, country: 'US', sources, postTowns: twice })).rejects.toThrow('US: 1 rows were staged and 2 conflated')
    expect(existsSync(conflatedFile(dir, 'US'))).toBe(false)
    expect((await conflateCountry({ buildDir: dir, country: 'US', sources })).report).toMatchObject({ rowsIn: 1, addresses: 1 })
  })

  it('collapses duplicates by priority, keeps far pairs as ambiguous, and reports per pair', async () => {
    const { report } = await conflateCountry({ buildDir: join(root, 'a'), country: 'FR', sources: SOURCES })
    const rows = await Array.fromAsync(duckdbRows<Out>(`SELECT source_id, CAST(street_id AS VARCHAR) AS street_id, duplicate, ambiguous, anchor_slug FROM '${conflatedFile(join(root, 'a'), 'FR')}' ORDER BY source_id`))
    const by = Object.fromEntries(rows.map(r => [r.source_id, r]))
    expect(by.o1!.duplicate).toBe(false) // rooftop beats unknown placement
    expect(by.r1!.duplicate).toBe(true)
    expect(by.r1!.anchor_slug).toBe('oa-fr')
    expect([by.r2!.duplicate, by.r2!.ambiguous, by.r3!.duplicate, by.r3!.ambiguous]).toEqual([false, true, false, true])
    expect([by.r4!.duplicate, by.r5!.duplicate]).toEqual([true, false])
    expect(by.w1!.duplicate).toBe(false) // separate layer
    expect(report).toMatchObject({ rowsIn: 8, duplicatesRemoved: 2, ambiguous: 2, addresses: 6 })
    expect(report.duplicateRate).toBeCloseTo(0.25)
    expect(report.pairs).toEqual([{ kept: 'oa-fr', removed: 'reg-fr', rows: 1 }, { kept: 'reg-fr', removed: 'reg-fr', rows: 1 }])
  })

  it('never merges a do-not-merge source into another record', async () => {
    const rows = await Array.fromAsync(duckdbRows<{ n: number }>(`SELECT count(*) AS n FROM '${conflatedFile(join(root, 'a'), 'FR')}' WHERE (source_slug = 'osm-fr' OR anchor_slug = 'osm-fr') AND source_slug <> anchor_slug`))
    expect(Number(rows[0]!.n)).toBe(0)
  })

  it('keys streets with the shared street key, the same on every run', async () => {
    await conflateCountry({ buildDir: join(root, 'b'), country: 'FR', sources: SOURCES })
    const ids = async (dir: string): Promise<string[]> => (await Array.fromAsync(duckdbRows<{ id: string }>(`SELECT CAST(street_id AS VARCHAR) AS id FROM '${streetKeysFile(dir, 'FR')}' ORDER BY 1`))).map(r => r.id)
    const a = await ids(join(root, 'a'))
    expect(a).toEqual(await ids(join(root, 'b')))
    expect(a).toContain(streetId({ country: 'FR', locality: 'Paris', street: 'Rue de la Paix' }).toString())
    expect(a).toContain(streetId({ country: 'FR', locality: 'Kerlouan', street: '' }).toString())
    expect(a.length).toBe(2) // spelling variants share one key
  })

  it('skips a conflated country on rerun', async () => {
    const again = await conflateCountry({ buildDir: join(root, 'a'), country: 'FR', sources: SOURCES })
    expect(again.skipped).toBe(true)
  })

  it('fails the build on an id collision', async () => {
    const dir = join(root, 'a')
    expect(await assertNoBuildCollisions(dir)).toBe(2)
    const fake = join(root, 'fake-keys.parquet')
    const id = streetId({ country: 'FR', locality: 'Paris', street: 'Rue de la Paix' })
    await duckdbExec(`COPY (SELECT ${id}::BIGINT AS street_id, 'XX|other|key|' AS street_key) TO '${fake}' (FORMAT parquet)`)
    expect(assertNoBuildCollisions(dir, [fake])).rejects.toBeInstanceOf(BuildIdCollisionError)
  })

  it('keeps street-only rows apart from addresses: never ambiguous, counted on their own, with street_alt carried (#26)', async () => {
    const dir = join(root, 'gb')
    const stage = join(dir, 'stage', 'country=GB')
    mkdirSync(stage, { recursive: true })
    // (slug, id, locality, postcode, street, number, lat, lon, street_alt)
    const gb: Array<[string, string, string, string, string, string | null, number, number, string | null]> = [
      ['os-gb', 's1', 'City of Westminster', 'SW1A', 'Downing Street', null, 51.50340, -0.12760, null],
      // The same road 20 m on: one street.
      ['os-gb', 's2', 'City of Westminster', 'SW1A', 'Downing Street', null, 51.50358, -0.12760, null],
      // The same name in the same district 2 km away: another stretch of road, not a doubtful address.
      ['os-gb', 's3', 'City of Westminster', 'SW1A', 'Downing Street', null, 51.52140, -0.12760, null],
      ['os-gb', 's4', 'Cardiff', 'CF10', 'Queen Street', null, 51.48160, -3.17600, 'Heol y Frenhines'],
      // An address point on the same street, from an address source.
      ['oa-gb', 'a1', 'City of Westminster', 'SW1A', 'Downing Street', '10', 51.50340, -0.12760, null],
    ]
    const values = gb.map(([slug, id, loc, pc, street, num, lat, lon, alt]) =>
      `(${lit(slug)}, ${lit(id)}, 'GB', NULL::VARCHAR, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false, ${lit(alt)})`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)

    const { report } = await conflateCountry({ buildDir: dir, country: 'GB', sources: sourceTable([{ slug: 'os-gb', provider: 'national' }, { slug: 'oa-gb', provider: 'openaddresses' }]) })
    expect(report).toMatchObject({ rowsIn: 5, duplicatesRemoved: 1, ambiguous: 0, addresses: 1, streetOnly: 3, streets: 2 })
    const rows = await Array.fromAsync(duckdbRows<{ source_id: string, duplicate: boolean, ambiguous: boolean, street_alt: string | null }>(`SELECT source_id, duplicate, ambiguous, street_alt FROM '${conflatedFile(dir, 'GB')}' ORDER BY source_id`))
    expect(rows).toEqual([
      { source_id: 'a1', duplicate: false, ambiguous: false, street_alt: null },
      { source_id: 's1', duplicate: false, ambiguous: false, street_alt: null },
      { source_id: 's2', duplicate: true, ambiguous: false, street_alt: null },
      { source_id: 's3', duplicate: false, ambiguous: false, street_alt: null },
      { source_id: 's4', duplicate: false, ambiguous: false, street_alt: 'Heol y Frenhines' },
    ])
  })

  it('gives a row that names no place its nearest neighbour\'s, so it joins the street it belongs to (#242)', async () => {
    const dir = join(root, 'rs')
    const stage = join(dir, 'stage', 'country=RS')
    mkdirSync(stage, { recursive: true })
    // (id, region, locality, postcode, street, number, lat, lon); 0.001 of latitude is 111 m.
    const rs: Array<[string, string | null, string | null, string | null, string, string, number, number]> = [
      ['a1', null, 'STARI GRAD', null, 'MAKEDONSKA', '28', 44.8150, 20.4630],
      ['a2', null, null, null, 'MAKEDONSKA', '30', 44.8155, 20.4632],
      // Another municipality's house is nearer, but not on this street.
      ['b1', null, 'PALILULA', null, 'TAKOVSKA', '1', 44.8156, 20.4632],
      // No house of its own street names a place: the nearest of any does, up to 500 m away.
      ['c1', null, null, null, 'CETINJSKA', '2', 44.8160, 20.4632],
      ['c2', null, null, null, 'DALEKA', '2', 44.8260, 20.4632],
      // A postcode is a place of its own, and a neighbour in another region says nothing.
      ['d1', null, null, '11000', 'MAKEDONSKA', '32', 44.8156, 20.4633],
      ['e1', 'X', null, null, 'MAKEDONSKA', '34', 44.8156, 20.4634],
    ]
    const values = rs.map(([id, region, loc, pc, street, num, lat, lon]) =>
      `('reg-rs', ${lit(id)}, 'RS', ${lit(region)}::VARCHAR, NULL::VARCHAR, ${lit(loc)}::VARCHAR, NULL::VARCHAR, ${lit(pc)}::VARCHAR, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)

    const { report } = await conflateCountry({ buildDir: dir, country: 'RS', sources: sourceTable([{ slug: 'reg-rs', provider: 'national' }]) })
    expect(report.placeless).toEqual({ missing: 4, placed: 2 })
    expect(report.rowsIn).toBe(rs.length)
    const rows = await Array.fromAsync(duckdbRows<{ source_id: string, locality: string | null, street_id: string }>(`SELECT source_id, locality, CAST(street_id AS VARCHAR) AS street_id FROM '${conflatedFile(dir, 'RS')}'`))
    const by = Object.fromEntries(rows.map(r => [r.source_id, r]))
    expect(Object.fromEntries(rows.map(r => [r.source_id, r.locality]).sort())).toEqual({ a1: 'STARI GRAD', a2: 'STARI GRAD', b1: 'PALILULA', c1: 'PALILULA', c2: null, d1: null, e1: null })
    expect(by.a2!.street_id).toBe(by.a1!.street_id)
  })

  it('gives a house without a postcode the one another source gives it, and keeps it once (#331)', async () => {
    const dir = join(root, 'ca')
    const stage = join(dir, 'stage', 'country=CA')
    mkdirSync(stage, { recursive: true })
    // (slug, id, locality, postcode, number, unit, lat); 0.0001 of latitude is 11 m.
    const ca: Array<[string, string, string | null, string | null, string, string | null, number]> = [
      ['reg-ca', 'r10', 'Barrie', 'L4M 1A1', '10', null, 44.3900],
      ['city-ca', 'c10', 'Barrie', null, '10', null, 44.3902],
      // The town's name in capitals does not matter.
      ['reg-ca', 'r12', 'Barrie', 'L4M 1A1', '12', null, 44.3910],
      ['city-ca', 'c12', 'BARRIE', null, '12', null, 44.3911],
      // The nearer of two postcodes.
      ['reg-ca', 'r14a', 'Barrie', 'L4M 2B2', '14', null, 44.3925],
      ['reg-ca', 'r14b', 'Barrie', 'L4M 3C3', '14', null, 44.3920],
      ['city-ca', 'c14', 'Barrie', null, '14', null, 44.39205],
      // Another flat, a house the register lacks, and one of the same number 330 m on.
      ['city-ca', 'c10b', 'Barrie', null, '10', 'B', 44.3902],
      ['city-ca', 'c16', 'Barrie', null, '16', null, 44.3930],
      ['reg-ca', 'r18', 'Barrie', 'L4M 1A1', '18', null, 44.3940],
      ['city-ca', 'c18', 'Barrie', null, '18', null, 44.3970],
    ]
    const values = ca.map(([slug, id, loc, pc, num, unit, lat]) =>
      `(${lit(slug)}, ${lit(id)}, 'CA', 'ON', NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}::VARCHAR, ${lit(slug === 'city-ca' ? 'Dunlop Street West' : 'Dunlop ST W')}, ${lit(num)}, ${lit(unit)}::VARCHAR, ${lat}::DOUBLE, -79.69::DOUBLE, ${lit(slug === 'city-ca' ? 'rooftop' : 'unknown')}, false, NULL::VARCHAR)`).join(', ')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)

    const { report } = await conflateCountry({ buildDir: dir, country: 'CA', sources: sourceTable([{ slug: 'reg-ca', provider: 'national' }, { slug: 'city-ca', provider: 'national' }]) })
    expect(report.rowsIn).toBe(ca.length)
    const rows = await Array.fromAsync(duckdbRows<{ source_id: string, postcode: string | null, duplicate: boolean }>(`SELECT source_id, postcode, duplicate FROM '${conflatedFile(dir, 'CA')}'`))
    expect(Object.fromEntries(rows.map(r => [r.source_id, [r.postcode, r.duplicate]]).sort())).toEqual({
      c10: ['L4M 1A1', false],
      c10b: [null, false],
      c12: ['L4M 1A1', false],
      c14: ['L4M 3C3', false],
      c16: [null, false],
      c18: [null, false],
      r10: ['L4M 1A1', true],
      r12: ['L4M 1A1', true],
      r14a: ['L4M 2B2', false],
      r14b: ['L4M 3C3', true],
      r18: ['L4M 1A1', false],
    })
    // Two spellings of one street: one key, the one of the larger source.
    expect(report).toMatchObject({ streets: 1, respelled: 1 })
    expect(await Array.fromAsync(duckdbRows(`SELECT street_key AS key FROM '${streetKeysFile(dir, 'CA')}'`))).toEqual([{ key: 'CA|on|barrie|dunlop street west' }])
  })

  it('joins two sources\' spellings of a street, and never two streets of one source (#331)', () => {
    const joined = (order: string[], ...town: Array<[string, ...string[]]>): string[] => joinSpellings(town.map(([street, ...sources]) => ({ street, sources })), order, profileFor('CA'))
    expect(joined(['reg', 'city'], ['Dunlop ST W', 'reg'], ['Dunlop Street West', 'city'], ['Dunlop Street East', 'city'])).toEqual(['dunlop st w', 'dunlop st w', 'dunlop street east'])
    // A place and a plaza have one short name, and are two streets in Calgary.
    expect(joined(['reg', 'city'], ['Royal Oak PL NW', 'reg'], ['Royal Oak PLAZA NW', 'reg'], ['Royal Oak Place Northwest', 'city'])).toEqual(['royal oak pl nw', 'royal oak plaza nw', 'royal oak place northwest'])
    expect(joined(['reg', 'city'], ['Royal Oak PL NW', 'reg'], ['Royal Oak Plaza NW', 'city'], ['Royal Oak Place NW', 'city'])).toEqual(['royal oak pl nw', 'royal oak plaza nw', 'royal oak place nw'])
    // French and English are two names, unless the source says that a street has both.
    expect(joined(['reg', 'city'], ['rue Carroll', 'reg'], ['Carroll Street', 'city'])).toEqual(['rue carroll', 'carroll street'])
    const both = (...reg: string[]): string[] => joinSpellings([...reg.map(street => ({ street, sources: ['reg'] })), { street: 'Carroll Street', other: 'Rue Carroll', sources: ['nb'] }], ['reg', 'nb'], profileFor('CA'))
    expect(both('rue Carroll')).toEqual(['rue carroll', 'rue carroll'])
    expect(both('Carroll ST')).toEqual(['carroll st', 'carroll st'])
    expect(both('rue Carroll', 'Carroll ST')).toEqual(['rue carroll', 'carroll st', 'carroll st'])
    expect(both('Main ST')).toEqual(['main st', 'carroll street'])
    expect(joined(['reg', 'city'], ['N Street', 'reg'], ['North Street', 'city'])).toEqual(['n street', 'north street'])
    // A town with one source is left as it is.
    expect(joined(['reg', 'city'], ['Main ST', 'reg'], ['Main Street', 'reg'])).toEqual(['main st', 'main street'])
  })

  it('keeps the register\'s house and not a business\'s, where both are on the parcel (#396)', async () => {
    const stageIn = async (dir: string, country: string, rows: Array<[string, string, string, number]>) => {
      const stage = join(dir, 'stage', `country=${country}`)
      mkdirSync(stage, { recursive: true })
      const values = rows.map(([slug, id, num, lat]) =>
        `(${lit(slug)}, ${lit(id)}, ${lit(country)}, NULL::VARCHAR, NULL::VARCHAR, 'Cork', NULL::VARCHAR, NULL::VARCHAR, 'Oliver Plunkett Street', ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, -8.4700::DOUBLE, 'parcel', false, NULL::VARCHAR)`).join(', ')
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    }
    // A national register, and one read through OpenAddresses, whose name also comes after the businesses'.
    for (const [country, slug, provider] of [['IE', 'tailte-ie-valuation', 'national'], ['HU', 'register-hu', 'openaddresses']] as const) {
      const business = `overture-business-${country.toLowerCase()}`
      const dir = join(root, `business-${country}`)
      await stageIn(dir, country, [[business, 'b1', '5', 51.89800], [slug, 'r1', '5', 51.89810], [business, 'b2', '7', 51.89820]])
      const { report } = await conflateCountry({ buildDir: dir, country, sources: sourceTable([{ slug: business, provider: 'overture' }, { slug, provider }]) })
      const kept = await Array.fromAsync(duckdbRows<{ source_id: string }>(`SELECT source_id FROM '${conflatedFile(dir, country)}' WHERE NOT duplicate ORDER BY source_id`))
      expect([country, kept.map(r => r.source_id)]).toEqual([country, ['b2', 'r1']])
      expect([report.pairs, report.streets]).toEqual([[{ kept: slug, removed: business, rows: 1 }], 1])
    }
  })

  it('ranks a business\'s address below every register, and above a guess on a range (#396)', () => {
    const { rank } = sourceTable([
      ...['national', 'overture', 'nad', 'openaddresses', 'tiger', 'osm'].map(provider => ({ slug: provider, provider })),
      { slug: 'overture-business-ie', provider: 'overture' },
    ])
    expect([...rank].sort((a, b) => a[1] - b[1]).map(([slug]) => slug)).toEqual(['national', 'overture', 'nad', 'openaddresses', 'overture-business-ie', 'tiger', 'osm'])
  })

  it('refuses a source without a priority', () => {
    expect(() => sourceTable([{ slug: 'x', provider: 'mystery' }])).toThrow('No source priority')
  })

  it('leaves out a copy of a source that is staged itself: a parcel point stays one, a retired address stays gone (#23)', async () => {
    const stageUs = async (dir: string, rows: Array<[string, string, string, number, string]>) => {
      const stage = join(dir, 'stage', 'country=US')
      mkdirSync(stage, { recursive: true })
      const values = rows.map(([slug, id, num, lat, placement]) =>
        `(${lit(slug)}, ${lit(id)}, 'US', 'TX', NULL::VARCHAR, 'Austin', NULL::VARCHAR, '78701', ${lit(slug === 'overture-us-nad' && num === '9' ? 'Old Ln' : 'Congress Ave')}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, -97.7431::DOUBLE, ${lit(placement)}, false, NULL::VARCHAR)`).join(', ')
      await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
    }
    const sources = sourceTable([{ slug: 'overture-us-nad', provider: 'overture' }, { slug: 'nad-us', provider: 'nad' }, { slug: 'overture-us-cc-by', provider: 'overture' }])
    const copy: Array<[string, string, string, number, string]> = [
      ['overture-us-nad', 'c1', '301', 30.26541, 'unknown'],
      // Retired by USDOT since: staging dropped it from the direct file.
      ['overture-us-nad', 'c9', '9', 30.27, 'unknown'],
      ['overture-us-cc-by', 'k1', '500', 30.268, 'unknown'],
    ]
    const both = join(root, 'us-both')
    await stageUs(both, [...copy, ['nad-us', 'n1', '301', 30.26540, 'parcel']])
    const { report } = await conflateCountry({ buildDir: both, country: 'US', sources })
    expect(report).toMatchObject({ rowsIn: 2, superseded: { 'overture-us-nad': 2 }, duplicatesRemoved: 0, addresses: 2, interpolated: 1, streets: 1 })
    const kept = await Array.fromAsync(duckdbRows<{ source_id: string, placement: string }>(`SELECT source_id, placement FROM '${conflatedFile(both, 'US')}' ORDER BY source_id`))
    expect(kept).toEqual([{ source_id: 'k1', placement: 'unknown' }, { source_id: 'n1', placement: 'parcel' }])
    // No street of the copy's own is keyed either.
    expect(await Array.fromAsync(duckdbRows(`SELECT street_id FROM '${streetKeysFile(both, 'US')}'`))).toHaveLength(1)

    // Without the direct file the copy is what there is.
    const alone = join(root, 'us-alone')
    await stageUs(alone, copy)
    expect((await conflateCountry({ buildDir: alone, country: 'US', sources })).report).toMatchObject({ rowsIn: 3, superseded: {}, addresses: 3 })
  })

  it('names as copies only sources the coverage matrix has', async () => {
    const matrix = await Bun.file('database/data/coverage-matrix.json').text()
    for (const slug of Object.entries(COPY_OF).flat())
      expect(matrix).toContain(`"${slug}"`)
    expect(supersededSources(['nad-us', 'tiger-us'])).toEqual([])
  })
})
