import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec } from '../../app/Data/duckdb'
import { buildCountryPostcodes, canonicalPostcode, postcodeArea, postcodeId, postcodeLevel, readPostcodeUnits } from '../../app/Data/Postcodes'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { streetDocumentProblems } from '../../app/Data/StreetDocument'
import { openStoreFile } from '../../app/Search/tier2/reader'
import { buildAddressStore } from '../../app/Search/tier2/build'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

/** (id, locality, region, postcode, street, number, lat, lon) */
type Row = [string, string, string, string, string, string, number, number]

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
    `('reg-${country.toLowerCase()}', ${lit(id)}, '${country}', ${lit(region)}, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false)`).join(', ')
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

  it('keeps the full code as the area where the country has no unit postcodes, prefix or not', async () => {
    const { report } = await buildCountryPostcodes({ buildDir: root, country: 'FR' })
    expect(report).toMatchObject({ level: 'area', areas: 2, units: 0, addresses: 4, invalidCodes: 0, unitsFile: null })
    const docs = readDocs(report.docsFile)
    expect(docs.map(d => d.name).sort()).toEqual(['75001', '75008'])
    expect(docs.find(d => d.name === '75001')!.n_addr).toBe(2) // `F-75001` is 75001
    for (const d of docs) expect(streetDocumentProblems(d)).toEqual([])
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
})
