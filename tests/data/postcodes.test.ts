import type { PostcodeGroupRow } from '../../app/Data/Postcodes'
import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { conflateCountry, conflatedFile } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { ADDRESSES_PER_UNIT, buildCountryPostcodes, canonicalPostcode, postcodeArea, postcodeGroupsSql, postcodeId, postcodeImportance, postcodeLevel, readPostcodeUnits } from '../../app/Data/Postcodes'
import { sourceTable } from '../../app/Data/SourcePriority'
import { stagedPostcodesFile } from '../../app/Data/Staging'
import { STAGED_POSTCODE_COLUMN_NAMES, STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { AddressStore } from '../../app/Search/AddressStore'
import { openStoreFile } from '../../app/Search/tier2/reader'
import { buildAddressStore } from '../../app/Search/tier2/build'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

/** (id, locality, region, postcode, street, number, lat, lon) */
type Row = [string, string, string, string, string, string | null, number, number]

const GB: Row[] = [
  // SW1A 2AA, written three ways, all one unit postcode.
  ['g1', 'London', 'England', 'SW1A 2AA', 'Downing Street', '10', 51.50340, -0.12770],
  ['g2', 'London', 'England', 'sw1a2aa', 'Downing Street', '11', 51.50350, -0.12780],
  ['g3', 'London', 'England', 'SW1A-2AA', 'Downing Street', '12', 51.50360, -0.12790],
  // A second unit of the same outward code.
  ['g4', 'London', 'England', 'SW1A 1AA', 'The Mall', '1', 51.50100, -0.14190],
  // Another outward code.
  ['g5', 'London', 'England', 'EC1A 1BB', 'King Edward Street', '1', 51.51710, -0.09800],
  // Not a UK postcode: counted, never indexed.
  ['g6', 'London', 'England', '75008', 'Nowhere Lane', '1', 51.50000, -0.10000],
  // A street-only row (OS Open Names, #26): its postcode district is no address, so neither an area nor an invalid code.
  ['g7', 'London', 'England', 'SW1A', 'Whitehall', null, 51.50450, -0.12650],
]

const FR: Row[] = [
  ['f1', 'Paris', 'Île-de-France', '75008', 'Rue du Faubourg Saint-Honoré', '55', 48.87070, 2.31650],
  ['f2', 'Paris', 'Île-de-France', '75008', 'Avenue Montaigne', '2', 48.86600, 2.30500],
  ['f3', 'Paris', 'Île-de-France', '75001', 'Rue de Rivoli', '1', 48.86300, 2.33500],
  ['f4', 'Paris', 'Île-de-France', 'F-75001', 'Rue de Rivoli', '3', 48.86310, 2.33510],
]

const lit = (v: string | null): string => v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`

async function prepare(dir: string, country: string, rows: Row[]): Promise<void> {
  const stage = join(dir, 'stage', `country=${country}`)
  mkdirSync(stage, { recursive: true })
  const values = rows.map(([id, loc, region, pc, street, num, lat, lon]) =>
    `('reg-${country.toLowerCase()}', ${lit(id)}, '${country}', ${lit(region)}, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false, NULL::VARCHAR)`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
  await conflateCountry({ buildDir: dir, country, sources: sourceTable([{ slug: `reg-${country.toLowerCase()}`, provider: 'national' }]) })
}

function readDocs(file: string): StreetImportDocument[] {
  const text = new TextDecoder().decode(zstdDecompressSync(readFileSync(file))).trim()
  return text ? text.split('\n').map(l => JSON.parse(l) as StreetImportDocument) : []
}

let root: string

describe('postcodes (#30)', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-postcodes-'))
    await prepare(root, 'GB', GB)
    await prepare(root, 'FR', FR)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('knows which countries have unit postcodes and canonicalizes codes as written', () => {
    expect(['GB', 'CA', 'NL', 'IE', 'PT'].map(postcodeLevel)).toEqual(['unit', 'unit', 'unit', 'unit', 'unit'])
    expect(['FR', 'US', 'DE'].map(postcodeLevel)).toEqual(['area', 'area', 'area'])
    expect(postcodeLevel('ZZ')).toBe('none')
    expect(canonicalPostcode('GB', 'SW1A2AA')).toBe('sw1a2aa')
    expect(canonicalPostcode('NL', 'NL1012AB')).toBe('1012ab')
    expect(canonicalPostcode('LU', 'L1009')).toBe('1009')
    expect(canonicalPostcode('GB', '75008')).toBeNull()
    expect(postcodeArea('GB', 'sw1a2aa')).toBe('sw1a')
    expect(postcodeArea('CA', 'k1a0b1')).toBe('k1a')
    expect(postcodeArea('FR', '75008')).toBe('75008')
    expect(postcodeId('GB', 'sw1a')).toBe(postcodeId('gb', 'sw1a'))
    expect(postcodeId('GB', 'sw1a')).not.toBe(postcodeId('IE', 'sw1a'))
  })

  it('makes one area document per outward code and one unit per full code, however it was written', async () => {
    const { report, skipped } = await buildCountryPostcodes({ buildDir: root, country: 'GB' })
    expect(skipped).toBe(false)
    expect(report).toMatchObject({ level: 'unit', areas: 2, units: 3, addresses: 5, invalidCodes: 1, invalidAddresses: 1 })

    const docs = readDocs(report.docsFile)
    for (const d of docs) expect(streetDocumentProblems(d)).toEqual([])
    expect(docs.map(d => BigInt(d.id))).toEqual(docs.map(d => BigInt(d.id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    const sw1a = docs.find(d => d.name === 'sw1a')!
    expect(sw1a).toMatchObject({ kind: 'postcode', postcodes: ['sw1a'], country: 'GB', n_addr: 4, d_postcode: 'SW1A', d_street: 'SW1A', d_locality: 'London', d_region: 'England', region: ['england'], source: 'reg-gb' })
    expect(sw1a.locality).toContain('london')
    expect(sw1a.id).toBe(postcodeId('GB', 'sw1a'))
    expect(sw1a.bbox[0]).toBeLessThan(sw1a.bbox[2])
    expect(docs.find(d => d.name === 'ec1a')!.n_addr).toBe(1)

    const units = await Array.fromAsync(readPostcodeUnits(report.unitsFile))
    expect(units.map(u => u.code).sort()).toEqual(['EC1A1BB', 'SW1A1AA', 'SW1A2AA'])
    const downing = units.find(u => u.code === 'SW1A2AA')!
    expect(downing).toMatchObject({ addresses: 3, locality: 'London', region: 'England', source: 'reg-gb' })
    expect(downing.lat).toBeCloseTo(51.5035, 4)

    expect((await buildCountryPostcodes({ buildDir: root, country: 'GB' })).skipped).toBe(true)
  })

  it('names a postcode after the town, region and source most of its addresses have, the first by name of two alike (#369)', async () => {
    const dir = join(root, 'usual')
    await prepare(dir, 'FR', [
      ['a', 'Lyon', 'Rhône', '69001', 'Rue A', '1', 45.76, 4.83], ['b', 'Lyon', 'Rhône', '69001', 'Rue A', '3', 45.761, 4.831], ['c', 'Bron', 'Ain', '69001', 'Rue B', '1', 45.762, 4.832],
      ['d', 'Vienne', 'Isère', '38200', 'Rue C', '1', 45.52, 4.87], ['e', 'Ampuis', 'Drôme', '38200', 'Rue D', '1', 45.49, 4.81],
    ])
    const rows = await Array.fromAsync(duckdbRows<PostcodeGroupRow>(postcodeGroupsSql(conflatedFile(dir, 'FR'))))
    expect(rows.map(row => [row.code, row.n, row.region, row.source, row.localities])).toEqual([
      ['38200', 2, 'Drôme', 'reg-fr', [{ name: 'Ampuis', n: 1 }, { name: 'Vienne', n: 1 }]],
      ['69001', 3, 'Rhône', 'reg-fr', [{ name: 'Lyon', n: 2 }, { name: 'Bron', n: 1 }]],
    ])
  })

  it('keeps the full code as the area where the country has no unit postcodes, prefix or not', async () => {
    const { report } = await buildCountryPostcodes({ buildDir: root, country: 'FR' })
    expect(report).toMatchObject({ level: 'area', areas: 2, units: 0, addresses: 4, invalidCodes: 0, unitsFile: null })
    const docs = readDocs(report.docsFile)
    expect(docs.map(d => d.name).sort()).toEqual(['75001', '75008'])
    expect(docs.find(d => d.name === '75001')!.n_addr).toBe(2) // `F-75001` is 75001
    for (const d of docs) expect(streetDocumentProblems(d)).toEqual([])
  })

  it('adds the unit postcodes a source stages that no address names, as units with no addresses (#26)', async () => {
    const dir = join(root, 'staged-units')
    // One address on SW1A 2AA; the rest of Great Britain's codes come from OS Open Names alone.
    await prepare(dir, 'GB', [['a1', 'London', 'England', 'SW1A 2AA', 'Downing Street', '10', 51.50340, -0.12770]])
    const units = stagedPostcodesFile(dir, 'GB', 'os-open-names')
    mkdirSync(join(dir, 'stage', 'country=GB', 'postcodes'), { recursive: true })
    const unit = (code: string, lat: number, lon: number, locality: string | null, region: string): string =>
      `('os-open-names-gb', ${lit(code)}, ${lat}::DOUBLE, ${lon}::DOUBLE, ${lit(locality)}::VARCHAR, ${lit(region)})`
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${[
      unit('SW1A 2AA', 51.50300, -0.12800, 'City of Westminster', 'London'), // an address names it: the address wins
      unit('SW1A 1AA', 51.50100, -0.14190, 'City of Westminster', 'London'),
      unit('sw1a1aa', 51.60000, -0.14190, 'Elsewhere', 'London'), // the same code again: the first is kept
      unit('SW1A 0AA', 51.49980, -0.12460, 'City of Westminster', 'London'),
      unit('CF10 1AA', 51.48000, -3.17900, 'Caerdydd - Cardiff', 'Wales'),
      unit('NOT A CODE', 51.5, -0.1, null, 'London'),
    ].join(', ')}) t(${STAGED_POSTCODE_COLUMN_NAMES.join(', ')})) TO '${units}' (FORMAT parquet)`)

    const { report } = await buildCountryPostcodes({ buildDir: dir, country: 'GB' })
    expect(report).toMatchObject({ level: 'unit', areas: 2, units: 4, addresses: 1, sourceUnits: 3, invalidCodes: 1, invalidAddresses: 0 })
    expect(Object.keys(report.stagedPostcodesSha256 ?? {})).toEqual(['os-open-names.parquet'])

    const docs = readDocs(report.docsFile)
    for (const d of docs) expect(streetDocumentProblems(d)).toEqual([])
    const sw1a = docs.find(d => d.name === 'sw1a')!
    // Three units, one of them with an address: n_addr stays the addresses, importance counts the others too.
    expect(sw1a.n_addr).toBe(1)
    expect(sw1a.importance).toBe(postcodeImportance(1 + 2 * ADDRESSES_PER_UNIT))
    expect(sw1a.location[0]).toBeCloseTo((51.50340 + 51.50100 + 51.49980) / 3, 5)
    const cf10 = docs.find(d => d.name === 'cf10')!
    expect(cf10).toMatchObject({ n_addr: 0, d_locality: 'Caerdydd - Cardiff', source: 'os-open-names-gb', importance: postcodeImportance(ADDRESSES_PER_UNIT) })

    const read = await Array.fromAsync(readPostcodeUnits(report.unitsFile))
    expect(read.map(u => [u.code, u.addresses, u.source])).toEqual([
      ['CF101AA', 0, 'os-open-names-gb'],
      ['SW1A0AA', 0, 'os-open-names-gb'],
      ['SW1A1AA', 0, 'os-open-names-gb'],
      ['SW1A2AA', 1, 'reg-gb'],
    ])
    expect(read[0]).toMatchObject({ lat: 51.48, lon: -3.179, min_lat: 51.48, max_lat: 51.48, locality: 'Caerdydd - Cardiff', region: 'Wales' })

    // A store with no streets still answers its unit postcodes (Great Britain has streets only from OS Open Names).
    const { manifest, path } = await buildAddressStore([], { outDir: join(dir, 'tier2'), shard: 'gb', postcodes: read })
    expect(manifest).toMatchObject({ streets: 0, postcodes: 4 })
    const store = openStoreFile(path)
    try {
      const row = store.postcode!.get('CF101AA') as { addresses: number | bigint, locality: string }
      expect(Number(row.addresses)).toBe(0)
      expect(row.locality).toBe('Caerdydd - Cardiff')
    }
    finally {
      store.close()
    }

    // A changed staged file rebuilds; an unchanged one is skipped.
    expect((await buildCountryPostcodes({ buildDir: dir, country: 'GB' })).skipped).toBe(true)
    await duckdbExec(`COPY (SELECT * FROM read_parquet('${units}', hive_partitioning = false) WHERE code <> 'CF10 1AA') TO '${units}.new' (FORMAT parquet)`)
    renameSync(`${units}.new`, units)
    const again = await buildCountryPostcodes({ buildDir: dir, country: 'GB' })
    expect(again.skipped).toBe(false)
    expect(again.report.areas).toBe(1)
  })

  it('stores unit postcodes in the Tier 2 file, merging a code given twice', async () => {
    const { report } = await buildCountryPostcodes({ buildDir: root, country: 'GB' })
    const units = await Array.fromAsync(readPostcodeUnits(report.unitsFile))
    const twice = [...units, { ...units.find(u => u.code === 'SW1A2AA')!, addresses: 1, lat: 51.6, locality: 'Westminster' }]
    const outDir = join(root, 'tier2')
    const { manifest, path } = await buildAddressStore([
      { id: 1n, addresses: [{ houseNumber: '10', latE6: 51503400, lngE6: -127700, postcode: 'SW1A 2AA', source: 'reg-gb', placement: 'rooftop' }] },
    ], { outDir, shard: 'gb', postcodes: twice })
    expect(manifest.postcodes).toBe(3)
    const store = openStoreFile(path)
    try {
      const row = store.postcode!.get('SW1A2AA') as { lat: number, addresses: number | bigint, locality: string }
      expect(Number(row.addresses)).toBe(4)
      expect(row.lat).toBeCloseTo((51.5035 * 3 + 51.6) / 4, 4)
      expect(row.locality).toBe('London') // the code's larger share stays
      expect(store.postcode!.get('NOPE')).toBeNull()
    }
    finally {
      store.close()
    }

    const { manifest: plain, path: plainPath } = await buildAddressStore([
      { id: 1n, addresses: [{ houseNumber: '1', latE6: 0, lngE6: 0, source: 'x', placement: 'rooftop' }] },
    ], { outDir, shard: 'fr' })
    expect(plain.postcodes).toBe(0)
    const noTable = openStoreFile(plainPath)
    expect(noTable.postcode).toBeUndefined()
    noTable.close()
  })

  it('lists the addresses on a unit postcode, a page at a time, however each was written', async () => {
    const { report } = await buildCountryPostcodes({ buildDir: root, country: 'GB' })
    const outDir = join(root, 'tier2-list')
    const at = (lat: number, lng: number) => ({ latE6: Math.round(lat * 1e6), lngE6: Math.round(lng * 1e6) })
    const { manifest } = await buildAddressStore([
      { id: 10n, addresses: [
        { houseNumber: '10', ...at(51.5034, -0.1277), postcode: 'SW1A 2AA', source: 'reg-gb', placement: 'rooftop' },
        { houseNumber: '11', ...at(51.5035, -0.1278), postcode: 'sw1a2aa', source: 'reg-gb', placement: 'entrance' },
        { houseNumber: '12', unit: 'Flat 1', ...at(51.5036, -0.1279), postcode: 'SW1A-2AA', source: 'reg-gb', placement: 'rooftop' },
        { houseNumber: '70', ...at(51.5010, -0.1419), postcode: 'SW1A 1AA', source: 'reg-gb', placement: 'rooftop' },
        // Not a code the units name: never listed.
        { houseNumber: '99', ...at(51.5000, -0.1400), postcode: 'SW1A 9ZZ', source: 'reg-gb', placement: 'rooftop' },
      ] },
      { id: 20n, addresses: [
        { houseNumber: '1', ...at(51.5171, -0.0980), postcode: 'EC1A 1BB', source: 'reg-gb', placement: 'parcel' },
        { houseNumber: '2', ...at(51.5040, -0.1270), postcode: 'SW1A 2AA', source: 'os', placement: 'rooftop' },
      ] },
    ], { outDir, shard: 'gb', release: 'list', postcodes: readPostcodeUnits(report.unitsFile!) })
    // SW1A2AA on both streets, SW1A1AA and EC1A1BB on one each; SW1A9ZZ dropped.
    expect(manifest.postcodeStreets).toBe(4)
    await buildAddressStore([{ id: 30n, addresses: [{ houseNumber: '1', latE6: 48_863_000, lngE6: 2_335_000, postcode: '75001', source: 'ban', placement: 'rooftop' }] }], { outDir, shard: 'fr', release: 'list' })

    const store = await AddressStore.open({ path: outDir, workers: 1, timeoutMs: 2000 })
    try {
      const page = await store.lookupPostcodeAddresses('SW1A 2AA', 'gb', { limit: 10, offset: 0 })
      expect(page.status).toBe('ok')
      if (page.status !== 'ok') return
      expect(page).toMatchObject({ supported: true, total: 4 })
      expect(page.addresses.map(a => [a.streetId, a.houseNumber, a.unit, a.placement, a.source])).toEqual([
        ['10', '10', null, 'rooftop', 'reg-gb'],
        ['10', '11', null, 'entrance', 'reg-gb'],
        ['10', '12', 'Flat 1', 'rooftop', 'reg-gb'],
        ['20', '2', null, 'rooftop', 'os'],
      ])
      expect(page.addresses[0]).toMatchObject({ latE6: 51_503_400, lngE6: -127_700 })

      const second = await store.lookupPostcodeAddresses('SW1A2AA', 'GB', { limit: 2, offset: 2 })
      expect(second.status === 'ok' && second.addresses.map(a => a.houseNumber)).toEqual(['12', '2'])
      const none = await store.lookupPostcodeAddresses('EC1A9ZZ', 'GB', { limit: 10, offset: 0 })
      expect(none.status === 'ok' && [none.supported, none.total]).toEqual([true, 0])
      const fr = await store.lookupPostcodeAddresses('75001', 'FR', { limit: 10, offset: 0 })
      expect(fr.status === 'ok' && fr.supported).toBe(false)
    }
    finally {
      await store.close()
    }
  })
})
