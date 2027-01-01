import type { SourceMapping } from '../../app/Data/sources'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { insideCountry, insideCountrySql } from '../../app/Data/CountryBounds'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { checkOvertureSchemaVersion, readMappingSql, resolveSourceSlug, SOURCE_MAPPINGS } from '../../app/Data/sources'
import { overtureAddressesPath } from '../../app/Data/sources/overture'
import { MixedReleaseError, renderMappingSql, stageCountry, stagedFile } from '../../app/Data/Staging'
import { columnProblems, STAGING_COLUMN_NAMES, StagingSchemaError } from '../../app/Data/StagingSchema'
import { UNLISTED_STREETS_MAPPING } from '../../app/Data/UnlistedStreets'
import { foldText } from '../../app/Search/normalize'

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

const overture = SOURCE_MAPPINGS['overture-addresses']!
const SCHEMA_V2 = JSON.stringify({ 'overture-schema-system': '2.0.0.post3' })

/** One Overture-shaped row: (id, country, street, number, levels, dataset, lon, lat, unit). */
type Row = [string, string, string | null, string | null, string[], string, number, number, (string | null)?, (string | null)?]

const ROWS: Row[] = [
  ['a1', 'FR', 'Rue de la Paix', '1', ['Paris'], 'fr/75/statewide', 2.3315, 48.8690],
  ['a2', 'FR', 'Rue de la Paix', '3', ['Paris'], 'fr/75/statewide', 2.3317, 48.8691],
  ['a3', 'FR', 'Impasse de la Cime', '15', ['Saint-Barthélemy'], 'fr/bl/statewide', -62.7916, 17.9042],
  ['a4', 'FR', 'Rue Fantôme', '2', ['Paris'], 'fr/75/statewide', 0, 0], // outside France
  ['a5', 'FR', null, '7', [], 'fr/75/statewide', 2.35, 48.85], // no street, no locality
  ['a6', 'FR', null, '9', ['Lieu-dit Village'], 'fr/29/statewide', -4.1, 48.2], // village without street: kept
  ['a7', 'FR', 'Rue Bloquée', '4', ['Brest'], 'fr/blocked/test', -4.48, 48.39], // blocked source
  ['b1', 'DE', 'Hauptstraße', '1', ['Berlin', 'Mitte', 'Berlin'], 'de/be/berlin', 13.4, 52.5], // other country
]

const lit = (v: string | null): string => v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`

async function writeOverture(file: string, rows: Row[], options: { dropColumn?: string, schema?: string } = {}): Promise<void> {
  const values = rows.map(([id, country, street, number, levels, dataset, lon, lat, unit, postalCity]) =>
    `(${lit(id)}, ${lit(country)}, ${lit(street)}, ${lit(number)}, ${lit(unit ?? null)}::VARCHAR, '75001', ${lit(postalCity ?? null)}::VARCHAR, [${levels.map(l => `{'value': ${lit(l)}}`).join(', ')}]::STRUCT(value VARCHAR)[], [{'property': '', 'dataset': ${lit(dataset)}, 'license': 'etalab-2.0', 'record_id': ${lit(id)}}]::STRUCT(property VARCHAR, dataset VARCHAR, license VARCHAR, record_id VARCHAR)[], {'xmin': ${lon}, 'xmax': ${lon}, 'ymin': ${lat}, 'ymax': ${lat}}::STRUCT(xmin DOUBLE, xmax DOUBLE, ymin DOUBLE, ymax DOUBLE))`).join(',\n')
  const select = options.dropColumn ? `SELECT * EXCLUDE (${options.dropColumn}) FROM t` : 'SELECT * FROM t'
  await duckdbExec(`CREATE TABLE t AS SELECT * FROM (VALUES ${values}) v(id, country, street, number, unit, postcode, postal_city, address_levels, sources, bbox);
COPY (${select}) TO '${file}' (FORMAT parquet, KV_METADATA {schema_versions: '${options.schema ?? SCHEMA_V2}'});`)
}

const mapping: SourceMapping = {
  ...overture,
  sourceSlugs: country => country === 'FR'
    ? [{ pattern: 'fr/blocked/*', slug: 'overture-fr-blocked' }, { pattern: 'fr/*', slug: 'overture-fr' }]
    : [{ pattern: 'de/*', slug: 'overture-de-be' }],
}

let root: string
let input: string
const base = { mapping, country: 'FR', version: '2026-11-18.0', blockedSlugs: ['overture-fr-blocked'] }

describe('staging schema (#21)', () => {
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-stage-'))
    input = join(root, 'overture.parquet')
    await writeOverture(input, ROWS)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('names every missing or mistyped column', () => {
    const problems = columnProblems([{ column_name: 'lat', column_type: 'VARCHAR' }], { lat: 'DOUBLE', street: 'VARCHAR' })
    expect(problems).toEqual(['staging output column "lat" is VARCHAR, expected DOUBLE', 'staging output is missing required column "street" (VARCHAR)'])
  })

  it('substitutes placeholders as literals and rejects unknown ones', () => {
    expect(renderMappingSql('{{input}} {{country}}', { input: 'a\'b', country: 'FR' })).toBe('\'a\'\'b\' \'FR\'')
    expect(() => renderMappingSql('{{nope}}', { input: 'x', country: 'FR' })).toThrow('{{nope}}')
    expect(() => renderMappingSql('{{country}}', { input: 'x', country: 'FR\' --' })).toThrow()
  })

  it('maps datasets with ordered rules, first match wins', () => {
    const rules = mapping.sourceSlugs('FR')
    expect(resolveSourceSlug(rules, 'fr/75/statewide')).toBe('overture-fr')
    expect(resolveSourceSlug(rules, 'fr/blocked/test')).toBe('overture-fr-blocked')
    expect(resolveSourceSlug(rules, 'de/be/berlin')).toBeUndefined()
    expect(resolveSourceSlug(rules, null)).toBeUndefined()
  })

  it('accepts Overture schema 2.x only and says why', () => {
    expect(checkOvertureSchemaVersion({ schema_versions: SCHEMA_V2 })).toBe('2.0.0.post3')
    expect(() => checkOvertureSchemaVersion({ schema_versions: JSON.stringify({ 'overture-schema-system': '1.9.0' }) })).toThrow('not supported')
    expect(() => checkOvertureSchemaVersion({})).toThrow('no schema_versions')
  })

  it('keeps a release change to one value', () => {
    expect(overtureAddressesPath('2026-12-17.0')).toBe('s3://overturemaps-us-west-2/release/2026-12-17.0/theme=addresses/type=address/*')
    expect(() => overtureAddressesPath('latest')).toThrow()
  })

  it('checks points against every part of a country', async () => {
    expect(insideCountry('FR', 2.35, 48.85)).toBe(true)
    expect(insideCountry('FR', -62.79, 17.90)).toBe(true) // Saint-Barthélemy
    expect(insideCountry('FR', 0, 0)).toBe(false)
    for (const [lon, lat] of [[-64.93, 18.34], [-64.70, 17.75], [-66.11, 18.47], [144.75, 13.47], [145.75, 15.18], [-170.70, -14.28], [-157.86, 21.31]] as const)
      expect(insideCountry('US', lon, lat)).toBe(true) // Charlotte Amalie, Christiansted, San Juan, Hagåtña, Saipan, Pago Pago, Honolulu
    const [row] = await Array.fromAsync(duckdbRows<{ inside: boolean }>(`SELECT ${insideCountrySql('FR', '55.45', '-21.1')} AS inside`))
    expect(row!.inside).toBe(true) // Réunion
  })

  it('leaves out an Italian house far from its region: the register puts Stalettì in Calabria near Rome (#420)', async () => {
    const file = join(root, 'overture-it-regions.parquet')
    const at = (id: string, region: string, town: string, lon: number, lat: number): Row => [id, 'IT', 'VIA DEL MARE', '5', [region, town], 'it/countrywide', lon, lat]
    await writeOverture(file, [
      at('i1', 'Calabria', 'Stalettì', 12.48796, 41.66297), at('i2', 'Calabria', 'Stalettì', 16.5395, 38.7644), at('i3', 'Sicilia', 'Lampedusa e Linosa', 12.6, 35.5),
      at('i4', 'Lazio', 'Roma', 12.48796, 41.66297), at('i5', 'Valle d\'Aosta/Vallée d\'Aoste', 'Aosta', 7.32, 45.737), at('i6', 'Trentino-Alto Adige/Südtirol', 'Bolzano', 12.5, 41.9),
      at('i7', 'CALABRIA', 'Stalettì', 12.48796, 41.66297), at('i8', 'SICILIA', 'Lampedusa e Linosa', 12.6, 35.5),
    ])
    const dir = join(root, 'build-regions')
    const it = { ...mapping, sourceSlugs: () => [{ pattern: 'it/*', slug: 'overture-it' }] }
    const { report } = await stageCountry({ ...base, mapping: it, country: 'IT', buildDir: dir, input: file })
    expect(report.dropped).toMatchObject({ outside_country: 0, outside_region: 3 })
    const kept = await Array.fromAsync(duckdbRows<{ source_id: string }>(`SELECT source_id FROM '${stagedFile(dir, 'IT', 'overture-addresses')}' ORDER BY source_id`))
    expect(kept.map(row => row.source_id)).toEqual(['i2', 'i3', 'i4', 'i5', 'i8'])
  })

  it('leaves out a Mexican street called "none", and keeps its postcode (production: "Calle Ninguno 5", #302)', async () => {
    const file = join(root, 'overture-mx.parquet')
    const at = (id: string, street: string): Row => [id, 'MX', street, '5', ['Chihuahua', 'Delicias'], 'mx/test', -105.47, 28.19]
    await writeOverture(file, [
      at('m1', 'CALLE NINGUNO'), at('m2', 'OTRO SIN REFERENCIA'), at('m3', 'RASGO ARROYO'), at('m4', 'CALLE SN'), at('m5', 'PEATONAL CERRADA NINGUNO'),
      at('m6', 'OTRO CARRETERA NACIONAL'), at('m7', 'CALLE NO REELECCIÓN'), at('m8', 'CIRCUITO SN ANTONIO'), at('m9', 'PRIVADA SIN NOMBRE 736'),
    ])
    const dir = join(root, 'build-nameless')
    const mx = { ...mapping, sourceSlugs: () => [{ pattern: 'mx/*', slug: 'overture-mx' }] }
    const { report } = await stageCountry({ ...base, mapping: mx, country: 'MX', buildDir: dir, input: file })
    expect(report.dropped.nameless_street).toBe(6)
    const streets = await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM '${stagedFile(dir, 'MX', 'overture-addresses')}' ORDER BY source_id`))
    expect(streets.map(row => row.street)).toEqual(['CARRETERA NACIONAL', 'CALLE NO REELECCIÓN', 'CIRCUITO SN ANTONIO'])
    const codes = await Array.fromAsync(duckdbRows<{ code: string, locality: string, region: string, source_slug: string }>(`SELECT code, locality, region, source_slug FROM read_parquet('${report.postcodes!.file}', hive_partitioning = false)`))
    expect(codes).toEqual([{ code: '75001', locality: 'Delicias', region: 'Chihuahua', source_slug: 'overture-mx' }])
  })

  it('says a street\'s name once where a county\'s file says it twice, and only there (#353)', async () => {
    const file = join(root, 'said-twice.parquet')
    const cases: Array<[dataset: string, written: string, street: string]> = [
      ['us/ca/calaveras', 'EGAN EGAN ST', 'EGAN ST'], ['us/ca/calaveras', 'HILLTOP VIEW HILLTOP VIEW RD', 'HILLTOP VIEW RD'], ['us/ca/calaveras', 'HWY 4 HWY 4', 'HWY 4'],
      ['us/ca/calaveras', 'WEST WEST ST', 'WEST ST'], ['us/ca/calaveras', 'E E ST', 'E ST'], ['us/ca/calaveras', 'EAST WEST EAST WEST ST', 'EAST WEST ST'],
      ['us/ca/calaveras', 'HIGDON SPINK CUTOFF HIGDON SPINK CUTOFF RD', 'HIGDON SPINK CUTOFF RD'], ['us/ca/lassen', 'CR-A1 CR-A1', 'CR-A1'],
      ['us/ca/calaveras', 'LUMPY HASKILL LN', 'LUMPY HASKILL LN'], ['us/ca/calaveras', 'BROADWAY', 'BROADWAY'],
      ['us/ca/tuolumne', 'PAW PAW LN', 'PAW PAW LN'], ['us/wa/statewide', 'WALLA WALLA AVE', 'WALLA WALLA AVE'],
    ]
    await writeOverture(file, cases.map(([dataset, street], i) => [`t${String(i).padStart(2, '0')}`, 'US', street, '1', ['CA', 'Murphys'], dataset, -120.46, 38.14]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'US' })
    const got = await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM (${sql}) ORDER BY source_id`))
    expect(got.map(row => row.street)).toEqual(cases.map(([, , street]) => street))
  })

  it('takes a postcode of zeros only for none, and keeps one that starts with them', async () => {
    const [made, file] = [join(root, 'postcodes-made.parquet'), join(root, 'postcodes-fi.parquet')]
    await writeOverture(made, ['f1', 'f2', 'f3'].map(id => [id, 'FI', 'Mannerheimintie', '5', ['Helsinki'], 'fi/test', 24.94, 60.17]))
    await duckdbExec(`COPY (SELECT * REPLACE (MAP {'f1': '00000', 'f2': '00100', 'f3': ' '}[id] AS postcode) FROM '${made}') TO '${file}' (FORMAT parquet)`)
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'FI' })
    const got = await Array.fromAsync(duckdbRows<{ postcode: string | null }>(`SELECT postcode FROM (${sql}) ORDER BY source_id`))
    expect(got.map(row => row.postcode)).toEqual([null, '00100', null])
    // What American and Mexican registers write for one, and a ZIP code with its four more digits (#407).
    const written = ['75104', '7510432', '34461-', '78130-4512', '-7', 'TEXAS', '754', '02128']
    const [us, usFile] = [join(root, 'postcodes-us-made.parquet'), join(root, 'postcodes-us.parquet')]
    await writeOverture(us, written.map((_, i) => [`u${i}`, 'US', 'Main Street', '5', ['TX', 'Ennis'], 'us/test', -96.6, 32.3]))
    await duckdbExec(`COPY (SELECT * REPLACE ([${written.map(code => `'${code}'`).join(', ')}][CAST(substr(id, 2) AS INTEGER) + 1] AS postcode) FROM '${us}') TO '${usFile}' (FORMAT parquet)`)
    const zips = await Array.fromAsync(duckdbRows<{ postcode: string | null }>(`SELECT postcode FROM (${renderMappingSql(readMappingSql(overture.name), { input: usFile, country: 'US' })}) ORDER BY source_id`))
    expect(zips.map(row => row.postcode)).toEqual(['75104', '75104', '34461', '78130-4512', null, null, null, '02128'])
  })

  it('knows what other registers write for no name, and leaves real names alone (#302)', async () => {
    const said = async (country: string, street: string): Promise<boolean> => {
      const pattern = overture.namelessStreets?.[country]
      if (!pattern) return false
      const [row] = await Array.fromAsync(duckdbRows<{ hit: boolean }>(`SELECT regexp_matches(upper(trim(${lit(street)})), ${lit(pattern)}) AS hit`))
      return row!.hit
    }
    for (const [country, street] of [['FR', 'Impasse à nommer (coralita)'], ['FR', 'Voie sans nom 12'], ['PT', 'R Sem Nome'], ['PT', 'SEM NOME'], ['PT', 'SEM DESIGNACAO CCI'], ['FR', 'Non Renseigné'], ['FR', 'Non concerné'], ['FR', 'Inconnue'], ['ES', 'CALLE SIN NOMBRE'], ['ES', 'DESCONOCIDO DISEMINADOS'], ['FI', 'Tuntematon'], ['RS', 'NAZIV ULICE NIJE UPISAN'], ['US', 'Unnamed Road'], ['US', 'UNKNOWN'], ['US', 'Not Yet Named'], ['US', 'Unassigned 463118001 St'],
      ['US', 'Unnamed Segment'], ['US', 'Unname Rd'], ['US', 'N/A'], ['US', 'Hwy'], ['US', 'Unnamed Road 276 10'], ['US', 'UNNAMED UNNAMED'], ['US', 'Unnamed Road (2)'], ['US', 'South Unnamed Road'], ['US', 'Unnamed Road 4 Street'], ['US', 'Avenue'], ['US', 'Rd'], ['US', 'Street East'], ['US', ', KERN COUNTY'], ['US', 'Unnamed Driveway'], ['US', '(Unnamed)'], ['US', 'Unnamed Road B'], ['US', 'Tbd Miller Road'], ['US', 'Unk'], ['US', 'To Be Named Lane'], ['US', 'Unknown Street Name']] as const)
      expect([street, await said(country, street)]).toEqual([street, true])
    for (const [country, street] of [['FR', 'Rue Sans Nom'], ['FR', 'Rue du Soldat Inconnu'], ['ES', 'CALLE SOLDADO DESCONOCIDO'], ['RS', 'Neznanog Junaka'], ['FR', 'Rue Nommée'], ['IT', 'Via None'], ['FI', 'Tuntemattoman Sotilaan tie'], ['MX', 'CALLE NO ME OLVIDES'], ['PT', 'R Nome de Deus'], ['US', 'No Name Road'], ['US', 'Unknown Soldier Road'], ['US', 'Unknown Trail'], ['US', 'Unkefer Road'],
      ['US', 'Avenue S'], ['US', 'Private Road'], ['US', 'Highway 6'], ['US', 'Boulevard'], ['US', 'Parkway'], ['US', 'Boulevard East'], ['US', 'South Street'], ['US', 'Street Road']] as const)
      expect([street, await said(country, street)]).toEqual([street, false])
  })

  it('stages one country with the filters applied and counted', async () => {
    const dir = join(root, 'build-a')
    const { report, skipped } = await stageCountry({ ...base, buildDir: dir, input })
    expect(skipped).toBe(false)
    expect(report.rowsBefore).toBe(7)
    expect(report.rowsStaged).toBe(4)
    expect(report.dropped).toEqual({ blocked: 1, retired: 0, outside_country: 1, outside_region: 0, no_street_or_locality: 1, nameless_street: 0 })
    expect(report.sources).toEqual({ 'overture-fr': 4 })
    expect(report.schemaVersion).toBe('2.0.0.post3')

    const file = stagedFile(dir, 'FR', 'overture-addresses')
    const cols = await Array.fromAsync(duckdbRows<{ column_name: string, column_type: string }>(`DESCRIBE SELECT * FROM '${file}'`))
    expect(cols.map(c => c.column_name)).toEqual(STAGING_COLUMN_NAMES)
    const rows = await Array.fromAsync(duckdbRows<{ source_id: string, locality: string | null, region: string | null, street: string | null, placement: string }>(`SELECT source_id, locality, region, street, placement FROM '${file}'`))
    expect(rows.map(r => r.source_id)).toEqual(['a6', 'a1', 'a2', 'a3'])
    expect(rows[1]).toEqual({ source_id: 'a1', locality: 'Paris', region: null, street: 'Rue de la Paix', placement: 'unknown' })
    expect(rows[0]!.street).toBeNull()
  })

  it('takes a name with no letter or digit for no name', async () => {
    // A placeholder street folds to nothing; the full build's release failed
    // on a street document named ''. Such a row is a village row, or dropped.
    const file = join(root, 'placeholders.parquet')
    await writeOverture(file, [
      ['p1', 'FR', '-', '5', ['Plouguerneau'], 'fr/29/statewide', -4.5, 48.6], // kept, found by its locality
      ['p2', 'FR', '…', '6', ['?'], 'fr/29/statewide', -4.5, 48.6], // nothing left to find it by: dropped
      ['p3', 'FR', 'Rue 8', '7', ['Brest'], 'fr/29/statewide', -4.48, 48.39], // a digit is a name
      ['p4', 'FR', '\u02BB', '8', [], 'fr/29/statewide', -4.5, 48.6], // a modifier letter alone folds to nothing: dropped
    ])
    const dir = join(root, 'build-placeholders')
    const { report } = await stageCountry({ ...base, buildDir: dir, input: file })
    expect(report.rowsStaged).toBe(2)
    expect(report.dropped.no_street_or_locality).toBe(2)
    const rows = await Array.fromAsync(duckdbRows<{ source_id: string, street: string | null, locality: string | null }>(`SELECT source_id, street, locality FROM '${stagedFile(dir, 'FR', 'overture-addresses')}' ORDER BY source_id`))
    expect(rows).toEqual([
      { source_id: 'p1', street: null, locality: 'Plouguerneau' },
      { source_id: 'p3', street: 'Rue 8', locality: 'Brest' },
    ])
  })

  it('produces byte-identical Parquet when staged twice', async () => {
    const a = await stageCountry({ ...base, buildDir: join(root, 'build-b1'), input })
    const b = await stageCountry({ ...base, buildDir: join(root, 'build-b2'), input })
    expect(a.report.sha256).toBe(b.report.sha256)
    expect(Buffer.compare(readFileSync(a.report.file), readFileSync(b.report.file))).toBe(0)
  })

  it('maps three address levels to region, district and locality', async () => {
    const { report } = await stageCountry({ ...base, country: 'DE', buildDir: join(root, 'build-de'), input, blockedSlugs: [] })
    const [row] = await Array.fromAsync(duckdbRows<{ region: string, district: string, locality: string }>(`SELECT region, district, locality FROM '${report.file}'`))
    expect(row).toEqual({ region: 'Berlin', district: 'Mitte', locality: 'Berlin' })
  })

  it('takes a US record\'s only address level for its state, never its city', async () => {
    const file = join(root, 'us-levels.parquet')
    await writeOverture(file, [
      ['u1', 'US', 'Main St', '1', ['NC'], 'us/test', -79.05, 35.91],
      ['u2', 'US', 'Main St', '2', ['NC', 'CARRBORO'], 'us/test', -79.07, 35.91],
      ['f1', 'FR', 'Rue de la Paix', '1', ['Paris'], 'fr/75/statewide', 2.3315, 48.869],
    ])
    const us: SourceMapping = { ...overture, sourceSlugs: country => [{ pattern: '*', slug: country === 'US' ? 'overture-us-nad' : 'overture-fr' }] }
    const levels = async (country: string) => {
      const { report } = await stageCountry({ mapping: us, country, version: '2026-11-18.0', blockedSlugs: [], buildDir: join(root, 'build-levels'), input: file })
      return await Array.fromAsync(duckdbRows(`SELECT region, locality FROM '${report.file}' ORDER BY source_id`))
    }
    expect(await levels('US')).toEqual([{ region: 'NC', locality: null }, { region: 'NC', locality: 'CARRBORO' }])
    expect(await levels('FR')).toEqual([{ region: null, locality: 'Paris' }])
  })

  it('reads a Czech street number as part of the house number, not as a flat (#241)', async () => {
    const file = join(root, 'czech.parquet')
    await writeOverture(file, [
      ['c1', 'CZ', 'Vodičkova', '677', ['Praha'], 'ČÚZK', 14.4221, 50.0790, '10'],
      ['c2', 'CZ', 'Vodičkova', '2108', ['Praha'], 'ČÚZK', 14.4246, 50.0819, '39a'],
      ['c3', 'CZ', null, '57', ['Lhota'], 'ČÚZK', 14.5, 50.1], // a village house has the registry number only
      ['c4', 'AT', 'Hauptstraße', '12', ['Wien'], 'ČÚZK', 16.37, 48.21, '3'],
    ])
    const numbers = async (country: string): Promise<unknown> => {
      const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country })
      return Array.fromAsync(duckdbRows(`SELECT number, unit FROM (${sql}) ORDER BY source_id`))
    }
    expect(await numbers('CZ')).toEqual([{ number: '677/10', unit: null }, { number: '2108/39a', unit: null }, { number: '57', unit: null }])
    expect(await numbers('AT')).toEqual([{ number: '12', unit: '3' }])
  })

  it('keeps the villages of a Czech municipality apart, each with its own numbers (#347)', async () => {
    const file = join(root, 'czech-villages.parquet')
    await writeOverture(file, [
      ['c1', 'CZ', null, '27', ['Dubá'], 'ČÚZK', 14.57, 50.54, null, 'Korce'],
      ['c2', 'CZ', null, '27', ['Dubá'], 'ČÚZK', 14.54, 50.54, null, 'Dubá'],
      ['c3', 'CZ', 'Dlouhá', '27', ['Dubá'], 'ČÚZK', 14.54, 50.54, '3', 'Dubá'],
      ['c4', 'CZ', 'Mánesova', '97', ['Praha'], 'ČÚZK', 14.44, 50.07, '56', 'Vinohrady'],
      ['c5', 'CZ', null, '5', ['Lhota'], 'ČÚZK', 14.5, 50.1],
    ])
    const rows = await Array.fromAsync(duckdbRows<{ street: string | null, number: string, locality: string }>(`SELECT street, number, locality FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'CZ' })}) ORDER BY source_id`))
    expect(rows.map(r => [r.street, r.number, r.locality])).toEqual([['Korce', '27', 'Dubá'], [null, '27', 'Dubá'], ['Dlouhá', '27/3', 'Dubá'], ['Mánesova', '97/56', 'Praha'], [null, '5', 'Lhota']])
  })

  it('drops the N in front of a Portuguese number (#294)', async () => {
    const file = join(root, 'portugal.parquet')
    await writeOverture(file, ['N 11', 'Nº 8', 'N 44A', '12', 'NORBERT', 'LOTE 15'].map((number, i) => [`p${i}`, 'PT', 'R Nogueiras', number, ['Braga', 'Braga'], 'pt/countrywide', -8.42, 41.55]))
    const rows = await Array.fromAsync(duckdbRows<{ number: string }>(`SELECT number FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'PT' })}) ORDER BY source_id`))
    expect(rows.map(row => row.number)).toEqual(['11', '8', '44A', '12', 'NORBERT', 'LOTE 15'])
  })

  it('takes no Austrian parcel for a house number', async () => {
    const file = join(root, 'parcels.parquet')
    await writeOverture(file, [
      ['a', 'AT', 'Rätikonstraße', 'GNR .980', ['Schruns'], 'at/countrywide', 9.92, 47.08],
      ['b', 'AT', 'Innere Gosta', 'neben 11d', ['Gaschurn'], 'at/countrywide', 10.03, 46.98],
      ['c', 'AT', 'Wiener Straße', '5 - 7', ['Enns'], 'at/countrywide', 14.48, 48.21],
      ['d', 'AT', 'Laubeplatz', 'W', ['Wien'], 'at/countrywide', 16.38, 48.17],
    ])
    const read = await Array.fromAsync(duckdbRows<{ street: string, number: string | null }>(`SELECT street, number FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'AT' })}) ORDER BY source_id`))
    expect(read.map(r => [r.street, r.number])).toEqual([['Rätikonstraße', null], ['Innere Gosta', null], ['Wiener Straße', '5 - 7'], ['Laubeplatz', 'W']])
  })

  it('takes the flat off a house number in Belgium and Quebec', async () => {
    const file = join(root, 'flats.parquet')
    await writeOverture(file, [
      ['a', 'BE', 'Watervoort', '46_2', ['Herentals'], 'be/flanders', 4.83, 51.17],
      ['b', 'BE', 'Poseidonlaan', '1_0119', ['De Haan'], 'be/flanders', 3.03, 51.27],
      ['c', 'BE', 'Steenstraat', '4A_8', ['Middelkerke'], 'be/flanders', 2.82, 51.18],
      ['d', 'BE', 'Rue du Village', '7/1', ['Celles'], 'be/wallonia', 3.45, 50.71],
      ['e', 'BE', 'Rue du Village', '9', ['Celles'], 'be/wallonia', 3.45, 50.71, '3'],
      ['f', 'CA', 'rte Édouard-VII', '221 101', ['QC'], 'ca/qc/province', -73.5, 45.3],
      ['g', 'CA', '10 AVE', '136.0 A', ['BC'], 'ca/bc/province', -123.1, 49.2],
      ['h', 'CA', 'av. Queen', '1 1/2', ['QC'], 'ca/qc/province', -73.8, 45.4],
    ])
    const read = async (country: string): Promise<unknown[]> => (await Array.fromAsync(duckdbRows<{ number: string, unit: string | null }>(`SELECT number, unit FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country })}) ORDER BY source_id`))).map(r => [r.number, r.unit])
    expect(await read('BE')).toEqual([['46', '2'], ['1', '0119'], ['4A', '8'], ['7/1', null], ['9', '3']])
    expect(await read('CA')).toEqual([['221', '101'], ['136 A', null], ['1 1/2', null]])
  })

  it('writes out the types and titles of the Portuguese register (#321)', async () => {
    const file = join(root, 'portugal-names.parquet')
    const names: [string, string][] = [
      ['R DR CARLOS MOREIRA', 'RUA DOUTOR CARLOS MOREIRA'],
      ['AV COMEND ABILIO FERREIRA DE OLIVEIRA', 'AVENIDA COMENDADOR ABILIO FERREIRA DE OLIVEIRA'],
      ['R PRESID WILSON', 'RUA PRESIDENTE WILSON'],
      ['AV CONG BERNARDO CHOUZAL', 'AVENIDA CÓNEGO BERNARDO CHOUZAL'],
      ['PCT NSA SRA DO CARMO', 'PRACETA NOSSA SENHORA DO CARMO'],
      ['ESTR N S FÁTIMA', 'ESTRADA NOSSA SENHORA FÁTIMA'],
      ['TV S BENTO', 'TRAVESSA SÃO BENTO'],
      ['BC S MARINHA', 'BECO SANTA MARINHA'],
      ['LG S ANTÓNIO', 'LARGO SANTO ANTÓNIO'],
      ['AV D JOÃO V', 'AVENIDA DOM JOÃO V'],
      ['R D MARIA PIA', 'RUA DONA MARIA PIA'],
      // `d'Almeida` is no Dom, and streets named by a letter keep it.
      ['AV ANTÓNIO MARTINS D ALMEIDA', 'AVENIDA ANTÓNIO MARTINS D ALMEIDA'],
      ['R D', 'RUA D'],
      ['R S', 'RUA S'],
      ['AZ AZINHAGA FONTINHA', 'AZINHAGA FONTINHA'],
      ['SIT SITIO DO VALE', 'SÍTIO DO VALE'],
      ['EN 125', 'EN 125'],
      ['S BRÁS', 'SÃO BRÁS'],
    ]
    await writeOverture(file, names.map(([street], i) => [`p${String(i).padStart(2, '0')}`, 'PT', street, ['CCI 9', 'S N', 'CASA 9'][i] ?? '1', ['LISBOA'], 'pt/countrywide', -9.14, 38.71]))
    const rows = await Array.fromAsync(duckdbRows<{ street: string, number: string | null }>(`SELECT street, number FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'PT' })}) ORDER BY source_id`))
    expect(rows.map(row => row.street)).toEqual(names.map(([, written]) => written))
    expect(rows.slice(0, 3).map(row => row.number)).toEqual(['9', null, 'CASA 9'])
  })

  it('reads the houses and flats of Portuguese numbers (#321)', async () => {
    const file = join(root, 'portugal-numbers.parquet')
    const numbers: Array<[string, string | null, string | null]> = [
      ['36', '36', null], ['012 CASA 03', '12', 'CASA 3'], ['5 BL 2', '5', 'BL 2'], ['09 C09', '9', 'C 9'], ['12A ENTRADA 1', '12A', 'ENT 1'], ['7 CASA', '7', 'CASA'], ['33 R C', '33', 'R C'], ['65 LT B', '65', 'LT B'],
      ['98 100', '98-100', null], ['08 010', '8-10', null], ['98-100', '98-100', null],
      // No run of numbers, and a letter of the house.
      ['941 3', '941 3', null], ['12 400', '12 400', null], ['14 A', '14 A', null], ['CCI 103', '103', null], ['LOTE 5', 'LOTE 5', null], ['C8 P5', 'C8 P5', null],
    ]
    await writeOverture(file, numbers.map(([number], i) => [`n${String(i).padStart(2, '0')}`, 'PT', 'R AUGUSTA', number, ['LISBOA'], 'pt/countrywide', -9.14, 38.71]))
    const rows = await Array.fromAsync(duckdbRows<{ number: string, unit: string | null }>(`SELECT number, unit FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'PT' })}) ORDER BY source_id`))
    expect(rows.map((row, i) => [numbers[i]![0], row.number, row.unit])).toEqual(numbers)
  })

  it('takes an Estonian small place for the street of its village (#293)', async () => {
    const file = join(root, 'estonia.parquet')
    await writeOverture(file, [
      ['e1', 'EE', null, '5', ['Tartu maakond', 'Kambja vald', 'Külitse alevik,Ülase väikekoht'], 'ee/countrywide', 26.59, 58.33],
      ['e2', 'EE', 'Pikk tänav', '7', ['Saare maakond', 'Saaremaa vald', 'Kuressaare linn,Lossihoov'], 'ee/countrywide', 22.48, 58.25],
      ['e3', 'EE', null, 'Tohvri', ['Tartu maakond', 'Tartu vald', 'Laeva küla'], 'ee/countrywide', 26.35, 58.47],
      ['i1', 'IS', 'Vallholt', '1', ['Selfoss, dreifbýli'], 'is/countrywide', -21, 63.93],
    ])
    const read = async (country: string): Promise<unknown> => Array.fromAsync(duckdbRows(`SELECT street, number, locality FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country })}) ORDER BY source_id`))
    expect(await read('EE')).toEqual([
      { street: 'Ülase väikekoht', number: '5', locality: 'Külitse alevik' },
      { street: 'Pikk tänav', number: '7', locality: 'Kuressaare linn' },
      { street: null, number: 'Tohvri', locality: 'Laeva küla' },
    ])
    expect(await read('IS')).toEqual([{ street: 'Vallholt', number: '1', locality: 'Selfoss, dreifbýli' }])
  })

  it('takes the land of an Estonian road for the road, and a farm for a farm (#451)', async () => {
    const names: Array<[written: string, street: string | null, number: string | null]> = [
      ['Kase tänav L2', 'Kase tänav', null], ['Narva maantee T100', 'Narva maantee', null], ['39 Tartu-Jõgeva-Aravete tee', 'Tartu-Jõgeva-Aravete tee', null],
      ['11410 Kiia - Vääna-Viti kergliiklustee L26', 'Kiia - Vääna-Viti kergliiklustee', null], ['Talli tee', 'Talli tee', null], ['52 Viljandi - Rõngu tee', 'Viljandi - Rõngu tee', null],
      ['1590090 Ahaste põik', 'Ahaste põik', null], ['Raekoja plats T1', 'Raekoja plats', null], ['Arkna tee J1', 'Arkna tee', null],
      ['Kase Tänav L2a', 'Kase Tänav', null], ['NARVA MAANTEE T100', 'NARVA MAANTEE', null], ['11410 Kiia - Vääna-Viti jalgrattatee L26', 'Kiia - Vääna-Viti jalgrattatee', null],
      ['22103 Tartu kõrvalmaantee T2', 'Tartu kõrvalmaantee', null], ['Viljandi ringtee L1', 'Viljandi ringtee', null],
      // Farms, a green, a substation, and a plot of a farm's.
      ['Arutee', null, 'Arutee'], ['Tohvri', null, 'Tohvri'], ['Saare-Peedo', null, 'Saare-Peedo'], ['Piiri haljasala P1', null, 'Piiri haljasala P1'], ['Kooli alajaam', null, 'Kooli alajaam'], ['Rehe 2', null, 'Rehe 2'], ['15a', null, '15a'],
    ]
    const file = join(root, 'estonian-roads.parquet')
    await writeOverture(file, [
      ...names.map(([written], i): Parameters<typeof writeOverture>[1][number] => [`r${String(i).padStart(2, '0')}`, 'EE', null, written, ['Tartu maakond', 'Tartu vald', 'Laeva küla'], 'ee/countrywide', 26.35, 58.47]),
      // On a street of its own a number stays one, whatever it looks like.
      ['s1', 'EE', 'Pikk tänav', 'T1', ['Saare maakond', 'Saaremaa vald', 'Kuressaare linn'], 'ee/countrywide', 22.48, 58.25],
    ])
    const rows = await Array.fromAsync(duckdbRows<{ street: string | null, number: string | null }>(`SELECT street, number FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'EE' })}) ORDER BY source_id`))
    expect(rows.map((row, i) => [names[i]?.[0] ?? 'on a street', row.street, row.number])).toEqual([...names, ['on a street', 'Pikk tänav', 'T1']])
  })

  it('drops the decimal of a Canadian number with a letter or a fraction (#292)', async () => {
    const file = join(root, 'canada.parquet')
    await writeOverture(file, ['624.0 A', '345.0 1/2', '97.0', '10', '12.5'].map((number, i) => [`t${i}`, 'CA', 'King St', number, ['ON', 'Toronto'], 'ca/on', -79.4, 43.64]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'CA' })
    const rows = await Array.fromAsync(duckdbRows<{ number: string }>(`SELECT number FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => row.number)).toEqual(['624 A', '345 1/2', '97', '10', '12.5'])
  })

  it('writes Canada\'s numbered roads the way people do', async () => {
    const file = join(root, 'canada-roads.parquet')
    const roads: Record<string, string> = {
      '6 HWY': 'Highway 6',
      '97a HWY': 'Highway 97a',
      '16 HWY W': 'Highway 16 W',
      '93+95 HWY': 'Highway 93+95',
      '16114 2 HWY': '16114 Highway 2',
      'Old 3 HWY': 'Old Highway 3',
      'Provincial Trunk 59 HWY': 'Provincial Trunk Highway 59',
      '19 RTE': 'Route 19',
      '500 ROUTE W': 'Route 500 W',
      // These are names as they are.
      'Route 230 E': 'Route 230 E',
      '53222 Range Road 272': '53222 Range Road 272',
      // A numbered road with a name in front (#331).
      'County 23 RD': 'County Road 23',
      'Norfolk County 19 RD E': 'Norfolk County Road 19 E',
      'Stephenson 2 RD W': 'Stephenson Road 2 W',
      'Drummond Concession 4c RD': 'Drummond Concession Road 4c',
      'Perth 72 LINE': 'Perth Line 72',
      'Merritt-Spences Bridge 8 HWY': 'Merritt-Spences Bridge Highway 8',
      // The number is the name's own.
      'No. 5 RD': 'No. 5 RD',
      'Line 6 RD': 'Line 6 RD',
      'Old Route 5 RD': 'Old Route 5 RD',
      // Its type is there already.
      'Range Road 222 RD S': 'Range Road 222 S',
      'Range Road 242.3 RD': 'Range Road 242.3',
      'Mackenzie Hwy 20 HWY': 'Mackenzie Hwy 20',
      // Prince Edward Island's route is another name of the road.
      'Blooming Point - RTE 218 RD': 'Blooming Point RD',
      'Maple Leaf - RTE 179 LANE': 'Maple Leaf Lane',
      'Trans Canada - RTE 1 HWY': 'Trans Canada HWY',
    }
    await writeOverture(file, Object.keys(roads).map((street, i) => [`t${String(i).padStart(2, '0')}`, 'CA', street, '12', ['BC', 'Nakusp'], 'ca/countrywide', -117.8, 50.24]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'CA' })
    const rows = await Array.fromAsync(duckdbRows<{ street: string, street_alt: string | null }>(`SELECT street, street_alt FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => row.street)).toEqual(Object.values(roads))
    expect(rows.flatMap(row => row.street_alt ?? [])).toEqual(['Route 218', 'Route 179', 'Route 1'])
  })

  it('puts the type of a French street in front outside Quebec too (#331)', async () => {
    const file = join(root, 'french.parquet')
    const streets: Array<[region: string, line: string, street: string]> = [
      ['NB', 'Curry RUE', 'rue Curry'], ['NB', 'de l\'Église RUE', 'rue de l\'Église'], ['NB', 'Saulnier CH O', 'ch. Saulnier O'], ['NB', 'des Acadiens BOUL', 'boul. des Acadiens'],
      ['NB', 'Ben-Martin AV', 'av. Ben-Martin'], ['NB', 'Adrien ALLÉE', 'allée Adrien'], ['NB', 'Riverside PROM', 'promenade Riverside'], ['ON', 'Lafontaine RUE E', 'rue Lafontaine E'],
      // An ordinal comes first in French as well, and these are English or already right.
      ['NB', '1re AV', '1re AV'], ['NB', 'Champlain ST', 'Champlain ST'], ['ON', 'Duckett AV', 'Duckett AV'], ['BC', 'Malaspina PROM', 'Malaspina Promenade'], ['QC', 'Grande ALLÉE', 'Grande Allée'], ['QC', 'rue Sherbrooke O', 'rue Sherbrooke O'],
    ]
    await writeOverture(file, streets.map(([region, line], i) => [`t${String(i).padStart(2, '0')}`, 'CA', line, '12', [region, 'Town'], 'test', -75, 45]))
    const rows = await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'CA' })}) ORDER BY source_id`))
    expect(rows.map(row => row.street)).toEqual(streets.map(([, , street]) => street))
  })

  it('takes a unit and leading zeros out of a house number (#307)', async () => {
    const cases: Record<string, Array<[number: string, house: string | null, unit: string | null]>> = {
      FR: [['239horizon51', '239', 'horizon 51'], ['152bât 47', '152', 'bât 47'], ['4bât d', '4', 'bât d'], ['40bis', '40bis', null], ['40bis 2', '40bis 2', null], ['12quater', '12quater', null], ['7a', '7a', null]],
      ES: [['01', '1', null], ['00', null, null], ['S-N', 'S-N', null], ['10', '10', null]],
      PT: [['05', '5', null], ['NUM 2', '2', null], ['N 19', '19', null], ['7 A', '7 A', null], ['10', '10', null]],
    }
    for (const [country, numbers] of Object.entries(cases)) {
      const file = join(root, `numbers-${country}.parquet`)
      await writeOverture(file, numbers.map(([number], i) => [`t${i}`, country, 'Rua Nova', number, ['X'], 'test', -8, 40]))
      const rows = await Array.fromAsync(duckdbRows<{ number: string | null, unit: string | null }>(`SELECT number, unit FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country })}) ORDER BY source_id`))
      expect(rows.map(row => [row.number, row.unit])).toEqual(numbers.map(([, house, unit]) => [house, unit]))
    }
  })

  it('takes a Canadian province in the place of the town for the province (#331)', async () => {
    const file = join(root, 'no-town.parquet')
    await writeOverture(file, [['t0', 'CA', 'Shore RD', '12', ['', 'NS'], 'test', -63, 45], ['t1', 'CA', 'Shore RD', '14', ['NS', 'Tatamagouche'], 'test', -63, 45]])
    const rows = await Array.fromAsync(duckdbRows<{ region: string, locality: string | null }>(`SELECT region, locality FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'CA' })}) ORDER BY source_id`))
    expect(rows).toEqual([{ region: 'NS', locality: null }, { region: 'NS', locality: 'Tatamagouche' }])
  })

  it('names a town in New Brunswick without its district or county (#331)', async () => {
    const file = join(root, 'new-brunswick.parquet')
    const towns = { 'Dsl de Drummond': 'Drummond', 'Harvey York Co': 'Harvey', 'Glencoe Restigouche County': 'Glencoe', 'Saint John': 'Saint John', 'Upper Kent': 'Upper Kent' }
    await writeOverture(file, Object.keys(towns).map((town, i) => [`t${i}`, 'CA', 'Main ST', '12', ['NB', town], 'test', -66, 46]))
    const rows = await Array.fromAsync(duckdbRows<{ locality: string }>(`SELECT locality FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country: 'CA' })}) ORDER BY source_id`))
    expect(rows.map(row => row.locality)).toEqual(Object.values(towns))
  })

  it('writes out the street types nobody types as they are registered (#317)', async () => {
    const file = join(root, 'endings.parquet')
    const streets: Array<[country: string, line: string, street: string]> = [
      ['CA', 'Marina LANDNG SE', 'Marina Landing SE'], ['CA', 'Queensville SIDERD W', 'Queensville Sideroad W'], ['CA', 'Alison Korn PVT', 'Alison Korn Private'],
      ['CA', 'Devaney Marsh RTOFWY', 'Devaney Marsh Right of Way'], ['CA', 'Lower Cove Rd EXTEN', 'Lower Cove Rd Extension'], ['CA', '4th LINE', '4th Line'],
      ['CA', 'Grande ALLÉE', 'Grande Allée'], ['CA', 'Queens QUAY W', 'Queens Quay W'], ['CA', 'Masson BAIE O', 'Masson Baie O'],
      ['CH', 'Chemin MASSENET', 'Chemin Massenet'], ['CH', 'Rue du Docteur BOISSIER', 'Rue du Docteur Boissier'],
      ['RS', '7.JULA', '7. JULA'], ['RS', '22.Decembra 1941', '22. Decembra 1941'],
      // The usual types are cased when shown, and these are no types.
      ...['Yonge ST', '15 AVE SW', 'rue des PME', 'ch. PT', 'Rang XXIII', 'Pope John Paul II SQ', 'MAIN LINE', 'Trans Canada HWY', 'rue Sherbrooke O'].map(name => ['CA', name, name === 'ch. PT' ? 'ch. Point' : name] as [string, string, string]),
      ...['Route des CFF', 'Bahnhofstrasse', 'Via Centro TV'].map(name => ['CH', name, name] as [string, string, string]),
      ['RS', 'Kralja Petra 1.', 'Kralja Petra 1.'],
    ]
    for (const country of ['CA', 'CH', 'RS']) {
      const own = streets.filter(([c]) => c === country)
      await writeOverture(file, own.map(([, street], i) => [`t${String(i).padStart(2, '0')}`, country, street, '12', country === 'CA' ? ['ON', 'Ottawa'] : ['Town'], 'test', -75, 45]))
      const rows = await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country })}) ORDER BY source_id`))
      expect(rows.map(row => row.street)).toEqual(own.map(([,, street]) => street))
    }
  })

  it('takes a US line apart into its street, number and flat (#307)', async () => {
    const file = join(root, 'us-lines.parquet')
    const lines: Array<[line: [string, string, string?], street: string | null, number: string | null, unit: string | null]> = [
      [['CENTRAL PARK DR APT 2421', '1500'], 'CENTRAL PARK DR', '1500', 'APT 2421'],
      [['Gulf Breeze Pkwy Bldg 2 Suite 101', '10'], 'Gulf Breeze Pkwy', '10', 'Bldg 2 Suite 101'],
      [['GILMORE RD #33', '10'], 'GILMORE RD', '10', '#33'],
      [['SHARON WY UNIT B', '10', '7'], 'SHARON WY', '10', '7'],
      [['W Church St', '55 2205'], 'W Church St', '55', '2205'],
      [['South STATE Street', '308 0'], 'South STATE Street', '308', null],
      [['East 3rd Street', '5010 5010'], 'East 3rd Street', '5010', null],
      [['Fairgrounds Road', '331 <Null>'], 'Fairgrounds Road', '331', null],
      [['BAUGHMAN', '0054'], 'BAUGHMAN', '54', null],
      [['LYMAN STREET', '00'], 'LYMAN STREET', null, null],
      [['S CARRIE ST <Null>', '1'], 'S CARRIE ST', '1', null],
      [['<Null> INVERNESS BLVD', '1'], 'INVERNESS BLVD', '1', null],
      [['S BERSSHINE ST ST <Null>', '1'], 'S BERSSHINE ST', '1', null],
      [['SW RODGERS AVE AVE SW', '1'], 'SW RODGERS AVE', '1', null],
      [['Grand Ave Avenue', '1'], 'Grand Avenue', '1', null],
      [['N N 15TH ST', '1'], 'N 15TH ST', '1', null],
      [['LINK RD (NO ACCESS)', '1'], 'LINK RD', '1', null],
      [['MAIN (SB) ST', '1'], 'MAIN ST', '1', null],
      [['Meadow Dr(GREENWICH)', '1'], 'Meadow Dr', '1', null],
      [['CALLOWAY (STE', '1'], 'CALLOWAY', '1', null],
      // These are as they should be.
      ...['E E ST', 'W WEST RD', 'PARK PLACE', 'SE HIGHWAY 31 SE', 'S Avenue 8 1/2 E', 'Dixon #1 Road', 'N RM 620', 'Lot Whitcomb Dr', 'WALLA WALLA', 'E ST', 'Via Stel', 'Sun Stem', '(USA)', ', KERN COUNTY']
        .map((street): [[string, string], string, string, null] => [[street, '101 1/2'], street, '101 1/2', null]),
    ]
    await writeOverture(file, lines.map(([[street, number, unit]], i) => [`t${String(i).padStart(2, '0')}`, 'US', street, number, ['CA'], 'us/ca/test', -118, 34, unit ?? null]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'US' })
    const rows = await Array.fromAsync(duckdbRows<{ street: string, number: string, unit: string }>(`SELECT street, number, unit FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => [row.street, row.number, row.unit])).toEqual(lines.map(([, ...expected]) => expected))
  })

  it('writes a Mexican street\'s type once, and knows what its register says for no number (#307)', async () => {
    const file = join(root, 'mexico-types.parquet')
    const rows: Array<[string, string, string, string, string?]> = [
      ['CALLE CALLE DEL QUINTO SOL', '09', 'CALLE DEL QUINTO SOL', '9'],
      ['RETORNO RETORNO DE TRUENO', 'SIN VALOR', 'RETORNO DE TRUENO', 'SN'],
      ['CALLE CALLE', '* SN', 'CALLE CALLE', 'SN'],
      ['CALLE JALISCO', 'LOTE BALDIO', 'CALLE JALISCO', 'SN'],
      ['CALLE JALISCO', 'SN', 'CALLE JALISCO', 'SN'],
      ['CALLE JALISCO', '105-A', 'CALLE JALISCO', '105-A'],
      // The same type shortened, or without its accent (#352).
      ['AVENIDA AV. HIDALGO', '1', 'AVENIDA HIDALGO', '1'],
      ['AVENIDA AV.VILLA DEL CARBÓN', '1', 'AVENIDA VILLA DEL CARBÓN', '1'],
      ['CALLEJÓN CALLEJON FELIPA GARCIA', '1', 'CALLEJÓN FELIPA GARCIA', '1'],
      ['CALLE C. 102', '1', 'CALLE 102', '1'],
      // February in full, and no other word that begins so (#438).
      ['CALLE 5 DE FEB.', '1', 'CALLE 5 DE FEBRERO', '1'],
      ['AVENIDA 5 DE FEB NORTE', '1', 'AVENIDA 5 DE FEBRERO NORTE', '1'],
      ['CALLE 5 DE FEBRERO', '1', 'CALLE 5 DE FEBRERO', '1'],
      ['CALLE FEB', '1', 'CALLE FEB', '1'],
      // What the street really is, and the register's name for search.
      ['CALLE AVENIDA MORELOS', '1', 'AVENIDA MORELOS', '1', 'CALLE AVENIDA MORELOS'],
      ['CALLE BLVD. UNIVERSITARIO', '1', 'BOULEVARD UNIVERSITARIO', '1', 'CALLE BLVD. UNIVERSITARIO'],
      ['CALLE RETORNO 44 DE AVENIDA DEL TALLER', '1', 'RETORNO 44 DE AVENIDA DEL TALLER', '1', 'CALLE RETORNO 44 DE AVENIDA DEL TALLER'],
      // A name of its own, a street named by a letter, and a private one off a street.
      ['CALLE PRIVADA', '1', 'CALLE PRIVADA', '1'],
      ['CALLE C NORTE', '1', 'CALLE C NORTE', '1'],
      ['PRIVADA CALLE QUINTA', '1', 'PRIVADA CALLE QUINTA', '1'],
      ['OTRO CARRETERA NACIONAL', '1', 'CARRETERA NACIONAL', '1'],
      ['AVENIDA PASEO DE LA REFORMA', '1', 'AVENIDA PASEO DE LA REFORMA', '1'],
      // A second name, in brackets or behind a comma (#354).
      ['EJE VIAL 2 PONIENTE (GABRIEL MANCERA)', '1', 'EJE VIAL 2 PONIENTE (GABRIEL MANCERA)', '1', 'GABRIEL MANCERA'],
      ['EJE VIAL 8 SUR(CALZADA ERMITA IZTAPALAPA)', '1', 'EJE VIAL 8 SUR (CALZADA ERMITA IZTAPALAPA)', '1', 'CALZADA ERMITA IZTAPALAPA'],
      ['CALLE MIER Y TERÁN (19)', '1', 'CALLE MIER Y TERÁN (19)', '1', 'CALLE 19'],
      ['CALLE PINO SUÁREZ (ANTES CALLE REAL)', '1', 'CALLE PINO SUÁREZ (ANTES CALLE REAL)', '1', 'CALLE REAL'],
      ['AVENIDA FIDEL VELAZQUEZ, CALLE 59', '1', 'AVENIDA FIDEL VELAZQUEZ, CALLE 59', '1', 'CALLE 59'],
      ['EJE VIAL 4 SUR (XOLA)', '1', 'EJE VIAL 4 SUR (XOLA)', '1', 'XOLA'],
      ['CALLE MELCHOR OCAMPO (SÉPTIMA)', '1', 'CALLE MELCHOR OCAMPO (SÉPTIMA)', '1', 'CALLE SÉPTIMA'],
      ['ANDADOR CAMILO MANZO (2)', '1', 'ANDADOR CAMILO MANZO (2)', '1', 'ANDADOR 2'],
      ['CALLE PASCUAL CORAL HEREDIA (C. 4)', '1', 'CALLE PASCUAL CORAL HEREDIA (C. 4)', '1', 'CALLE 4'],
      // A remark, not a name.
      ['AVENIDA 5 (NORTE)', '1', 'AVENIDA 5 (NORTE)', '1'],
      ['PEATONAL F.C. DE CUERNAVACA (CICLOPISTA)', '1', 'PEATONAL F.C. DE CUERNAVACA (CICLOPISTA)', '1'],
      ['CALLE FEDERICO DEL TORO (EJE)', '1', 'CALLE FEDERICO DEL TORO (EJE)', '1'],
      ['CALLE HIDALGO (2A SECCIÓN)', '1', 'CALLE HIDALGO (2A SECCIÓN)', '1'],
      ['CALLE (B)', '1', 'CALLE (B)', '1'],
    ]
    await writeOverture(file, rows.map(([street, number], i) => [`t${String(i).padStart(2, '0')}`, 'MX', street, number, ['Chihuahua', 'Delicias'], 'mx/test', -105.47, 28.19]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'MX' })
    const got = await Array.fromAsync(duckdbRows<{ street: string, number: string, street_alt: string | null }>(`SELECT street, number, street_alt FROM (${sql}) ORDER BY source_id`))
    expect(got.map(row => [row.street, row.number, row.street_alt])).toEqual(rows.map(([, , street, number, other]) => [street, number, other ?? null]))
  })

  it('keeps the number people type of one written with something behind it (#307)', async () => {
    const read = async (country: string, rows: Array<[number: string, street: string]>): Promise<Array<[string | null, string | null]>> => {
      const file = join(root, `numbers-${country}.parquet`)
      await writeOverture(file, rows.map(([number, street], i) => [`t${String(i).padStart(2, '0')}`, country, street, number, ['Region', 'Town'], 'x/test', -105.47, 28.19]))
      const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country })
      return (await Array.fromAsync(duckdbRows<{ number: string | null, unit: string | null }>(`SELECT number, unit FROM (${sql}) ORDER BY source_id`))).map(row => [row.number, row.unit])
    }
    const mexican = ['16(202)', '61 (21)', '24(24A)', '57A(58)', '14(B)', '08(12)', '8-MZ 11 LOTE 8', '341 LOTE 2', '56ALTOS', '610BIS', 'SN,LOTE10', 'SN,L5', 'SN,ALTOS', 'SN-740', 'MZ 44 LOTE 1', '4-A', '231-2']
    expect(await read('MX', mexican.map(number => [number, 'CALLE ROMA']))).toEqual([
      ['16', null], ['61', null], ['24', null], ['57A', null], ['14B', null], ['8', null], ['8', 'MZ 11 LOTE 8'], ['341', 'LOTE 2'], ['56', 'ALTOS'], ['610BIS', null],
      ['LOTE 10', null], ['SN', null], ['SN', null], ['SN', null], ['MZ 44 LOTE 1', null], ['4-A', null], ['231-2', null],
    ])
    expect(await read('US', [
      ['COCOA DR', 'COCOA DRIVE'], ['1ST', '1ST ST'], ['(1800)', 'Oak Rd'], ['5540 -15', 'Hwy 359'], ['2221 F204', 'East Frontage Road'], ['302 D-8', 'East BROADWAY Street'], ['378 4B', 'Pennsylvania Avenue'],
      ['348 Casita 1', 'South River Road'], ['1144 SPC 8', 'West MCCALL Road'], ['6S 455', 'COUNTY LINE Road'], ['801 1/2', 'North SILVER Avenue'], ['2050 G', 'Territory Lane'], ['LOT A', 'Oak Rd'], ['W389N8440', 'Pennsylvania Street'],
    ])).toEqual([
      [null, null], [null, null], ['1800', null], ['5540', '15'], ['2221', 'F204'], ['302', 'D-8'], ['378', '4B'],
      ['348', 'Casita 1'], ['1144', 'SPC 8'], ['6S 455', null], ['801 1/2', null], ['2050 G', null], ['LOT A', null], ['W389N8440', null],
    ])
  })

  it('reads the section of Charleroi off the street (#307)', async () => {
    const file = join(root, 'charleroi.parquet')
    const at = (id: string, street: string, town: string): Row => [id, 'BE', street, '1', ['Wallonie', town], 'be/test', 4.44, 50.41]
    await writeOverture(file, [at('t0', 'Rue de la Paix (MT)', 'Charleroi'), at('t1', 'Rue de la Paix', 'Charleroi'), at('t2', 'Rue du Centre (WT)', 'Hastière'), at('t3', 'Rue Neuve - Nieuwstraat', 'Bruxelles')])
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'BE' })
    const got = await Array.fromAsync(duckdbRows<{ street: string, locality: string, postal_city: string | null }>(`SELECT street, locality, postal_city FROM (${sql}) ORDER BY source_id`))
    expect(got.map(row => [row.street, row.locality, row.postal_city])).toEqual([
      ['Rue de la Paix', 'Charleroi', 'Montignies-sur-Sambre'],
      ['Rue de la Paix', 'Charleroi', null],
      ['Rue du Centre', 'Hastière', null],
      ['Rue Neuve - Nieuwstraat', 'Bruxelles', null],
    ])
  })

  it('takes no record id for a German house number', async () => {
    const file = join(root, 'germany.parquet')
    await writeOverture(file, ['49532163', '00131054', '12', '27110', '7a'].map((number, i) => [`t${i}`, 'DE', 'Alte Straße', number, ['BW', 'Weil am Rhein'], 'de/bw/statewide', 7.62, 47.59]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'DE' })
    const rows = await Array.fromAsync(duckdbRows<{ number: string | null, street: string }>(`SELECT number, street FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => row.number)).toEqual([null, null, '12', '27110', '7a'])
    expect(new Set(rows.map(row => row.street))).toEqual(new Set(['Alte Straße']))
  })

  it('takes a street without the letters of its district, or its kind said twice (#375)', async () => {
    const read = async (country: string, town: string, streets: string[]): Promise<string[]> => {
      const file = join(root, `marks-${country}-${town.length}.parquet`)
      await writeOverture(file, streets.map((street, i) => [`t${String(i).padStart(2, '0')}`, country, street, '1', ['X', town], 'de/bw/statewide', 7.62, 47.59]))
      const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country })
      return (await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM (${sql}) ORDER BY source_id`))).map(row => row.street)
    }
    expect(await read('DE', 'Köln', ['Germaniastr. Po', 'Hohe Str. En', 'Trankgasse Zü', 'Gerhart-Hauptmann-Str. We', 'An der Au', 'Hohe Straße', 'Im Zi']))
      .toEqual(['Germaniastr.', 'Hohe Str.', 'Trankgasse', 'Gerhart-Hauptmann-Str.', 'An der Au', 'Hohe Straße', 'Im Zi'])
    expect(await read('DE', 'Aurich', ['Esenser Postweg-Df-', 'Moordorfer Straße -Ge-', 'Germaniastr. Po', 'Karl-May-Weg'])).toEqual(['Esenser Postweg', 'Moordorfer Straße', 'Germaniastr. Po', 'Karl-May-Weg'])
    expect(await read('IT', 'Camposano', ['VIA PROVINCIALE PROVINCIALE', 'VIA VECCHIA VECCHIA PER CASTELLO', 'VIA ERCOLE ERCOLE', 'VIA PROVINCIALE', 'PIAZZA LIBERTA\'']))
      .toEqual(['VIA PROVINCIALE', 'VIA VECCHIA PER CASTELLO', 'VIA ERCOLE ERCOLE', 'VIA PROVINCIALE', 'PIAZZA LIBERTÀ'])
    expect(await read('MX', 'Chetumal', ['CALLE CEDR0', 'CALLE LAG0 DE CATEMACO', 'CALLE 10', 'CALLE GIRAS0LES'])).toEqual(['CALLE CEDRO', 'CALLE LAGO DE CATEMACO', 'CALLE 10', 'CALLE GIRASOLES'])
  })

  it('leaves out the marks some French towns put around a street (#477)', async () => {
    const read = async (town: string, streets: string[]): Promise<string[]> => {
      const file = join(root, `marks-${town}.parquet`)
      await writeOverture(file, streets.map((street, i) => [`t${i}`, 'FR', street, '1', [town], 'fr/49/statewide', 1.2, 47.4]))
      const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'FR' })
      return (await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM (${sql}) ORDER BY source_id`))).map(row => row.street)
    }
    expect(await read('Cholet', ['Rue de la Vendée Psb', 'Rue de Pontoise Abd', 'quai danton abd', 'None la Combrie', 'Rue Abd El Kader', 'Rue Abd', 'Avenue du Système Métrique']))
      .toEqual(['Rue de la Vendée', 'Rue de Pontoise', 'quai danton', 'la Combrie', 'Rue Abd El Kader', 'Rue Abd', 'Avenue du Système Métrique'])
    expect(await read('Trets', ['Avenue Cambois métrique', 'Chemin de la Grande Pugère Metrique'])).toEqual(['Avenue Cambois', 'Chemin de la Grande Pugère'])
    expect(await read('Corcy', ['Ruelle des Bois métrique', 'Chemin du Clôt partie métrique', 'rue rue saint denis abd', 'Rue Métrique'])).toEqual(['Ruelle des Bois', 'Chemin du Clôt', 'rue saint denis', 'Rue Métrique'])
    expect(await read('Marseille', ['Impasse charmasson ramifiee', 'Boulevard de brazza ramifie'])).toEqual(['Impasse charmasson', 'Boulevard de brazza'])
  })

  it('takes the village, the postcode and the town off a street of Pontorson, and keeps the village (#430)', async () => {
    const file = join(root, 'pontorson.parquet')
    const streets = ['Le Haut Verdun - Vessey 50170 Pontorson', 'Rue de la Plaine - Pontorson -50170 Pontorson', 'Rue de la Plaine - 50170 Pontorson', 'Rue du Pont-Neuf 50170 Pontorson', 'Le Domaine de l’Est - Voie de la Croix Lorin 50170 Pontorson', 'Rue du 8 Mai 1945', 'Rue Couesnon - Bas', 'Rue Leconte de Lisle - Pontorson50170 Pontorson', 'Impasse Chanoine Chapdelaine - Boucey 50170', 'Rue des 11000 Vierges']
    await writeOverture(file, streets.map((street, i) => [`t${i}`, 'FR', street, '1', ['Pontorson'], 'fr/50/statewide', -1.51, 48.55]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'FR' })
    const rows = await Array.fromAsync(duckdbRows<{ street: string, locality: string, postal_city: string | null }>(`SELECT street, locality, postal_city FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => [row.street, row.postal_city])).toEqual([
      ['Le Haut Verdun', 'Vessey'], ['Rue de la Plaine', 'Pontorson'], ['Rue de la Plaine', null], ['Rue du Pont-Neuf', null], ['Le Domaine de l’Est - Voie de la Croix Lorin', null], ['Rue du 8 Mai 1945', null], ['Rue Couesnon - Bas', null],
      ['Rue Leconte de Lisle', 'Pontorson'], ['Impasse Chanoine Chapdelaine', 'Boucey'], ['Rue des 11000 Vierges', null],
    ])
    expect(new Set(rows.map(row => row.locality))).toEqual(new Set(['Pontorson']))
  })

  it('takes house numbers out of a German street\'s name, and a type said twice out of others (#405)', async () => {
    const read = async (country: string, given: [string, string][]): Promise<(string | null)[][]> => {
      const file = join(root, `parted-${country}.parquet`)
      await writeOverture(file, given.map(([street, number], i) => [`t${String(i).padStart(2, '0')}`, country, street, number, ['X', 'Jade'], 'de/ni/statewide', 8.2, 53.3]))
      const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country })
      return (await Array.fromAsync(duckdbRows<{ street: string | null, number: string }>(`SELECT street, number FROM (${sql}) ORDER BY source_id`))).map(row => [row.street, row.number])
    }
    expect(await read('DE', [
      ['Jader Straße (27-59,26-46)', '31a'], ['Stedinger Straße 1-59,63,65,69', '63'], ['Strückhauser Straße 67,69-109', '67'], ['Berner Straße (12a-33c)', '12a'], ['Rosenstraße 25/', '3'], ['Stellenfleth (Hs.Nr. 1-52)', '7'],
      // Not one of its numbers, no range, and names of their own.
      ['Weg 3-5', '12'], ['Straße 12', '12'], ['Heinrich-Heine-Straße', '7'], ['Straße des 17. Juni', '17'],
    ])).toEqual([
      ['Jader Straße', '31a'], ['Stedinger Straße', '63'], ['Strückhauser Straße', '67'], ['Berner Straße', '12a'], ['Rosenstraße', '25/3'], ['Stellenfleth', '7'],
      ['Weg 3-5', '12'], ['Straße 12', '12'], ['Heinrich-Heine-Straße', '7'], ['Straße des 17. Juni', '17'],
    ])
    expect(await read('PL', [['Plac Plac Wojska Polskiego', '1'], ['gen. gen. Sowińskiego', '2'], ['Plac Wolności', '3'], ['Stefana Stefana', '4']])).toEqual([['Plac Wojska Polskiego', '1'], ['gen. Sowińskiego', '2'], ['Plac Wolności', '3'], ['Stefana Stefana', '4']])
    expect(await read('FR', [['Place place Alfred d\'Agard', '1'], ['Rue Rue', '2'], ['Lotissement Lotissement les Buissons', '3'], ['Boulevard Boulevard Haussmann', '4']])).toEqual([['place Alfred d\'Agard', '1'], ['Rue Rue', '2'], ['Lotissement les Buissons', '3'], ['Boulevard Haussmann', '4']])
    expect(await read('PT', [['Rua Rua Manuel Salgueiral', '1'], ['Rua Rua', '2'], ['Calçada Calçada da Ajuda', '3']])).toEqual([['Rua Manuel Salgueiral', '1'], ['Rua Rua', '2'], ['Calçada da Ajuda', '3']])
    // The kind once more in short, and one word twice (#430).
    expect(await read('FR', [['Route Rte Du Stade', '1'], ['ALLÉE allée les ombrees', '2'], ['Boulevard Bd de Buffon', '3'], ['Village Village', '4'], ['Route Départementale 5', '5'], ['Impasse Impériale', '6']]))
      .toEqual([['Route Du Stade', '1'], ['allée les ombrees', '2'], ['Boulevard de Buffon', '3'], ['Village', '4'], ['Route Départementale 5', '5'], ['Impasse Impériale', '6']])
    expect(await read('PT', [['Estrada Estr Mato Serrão', '1'], ['Avenida Av José Estevão', '2'], ['Avenida Avelino Ferreira', '3'], ['Rua R', '4'], ['Rua da Rua', '5']]))
      .toEqual([['Estrada Mato Serrão', '1'], ['Avenida José Estevão', '2'], ['Avenida Avelino Ferreira', '3'], ['Rua R', '4'], ['Rua da Rua', '5']])
    // In short and then in full, in short both times, and behind two spaces.
    expect(await read('FR', [['Imp Impasse du Mas Azor', '1'], ['Impasse  Impasse Marc Pergola', '2'], ['Rte Route d’Albi', '3'], ['Zone Zone d\'Activités de Bel-Air', '4'], ['Impasse Parc Bihan', '5'], ['Allée  Résidence Récamier', '6']]))
      .toEqual([['Impasse du Mas Azor', '1'], ['Impasse Marc Pergola', '2'], ['Route d’Albi', '3'], ['Zone d\'Activités de Bel-Air', '4'], ['Impasse Parc Bihan', '5'], ['Allée  Résidence Récamier', '6']])
    expect(await read('PT', [['R RUA MANUEL SALGUEIRAL', '1'], ['R R DOUTOR JAIME GOULART', '2'], ['AV AV JOSE ESTEVAO', '3'], ['BAIRRO BAIRRO NOVO', '4'], ['R BAIRRO NOVO', '5'], ['R R', '6'], ['R DA RUA', '7'], ['R R. COSTA', '8']]))
      .toEqual([['RUA MANUEL SALGUEIRAL', '1'], ['RUA DOUTOR JAIME GOULART', '2'], ['AVENIDA JOSE ESTEVAO', '3'], ['BAIRRO NOVO', '4'], ['RUA BAIRRO NOVO', '5'], ['RUA R', '6'], ['RUA DA RUA', '7'], ['RUA R. COSTA', '8']])
    expect(await read('IT', [['LOCALITA\' LOC. SARTIANO', '1'], ['LOCALITA\' LOCALITA\' AMENDOLA', '2'], ['VICO VICO', '3'], ['GALLERIA GALLERIA DEI PORTICI', '4'], ['LOCALITA\' LOCANDA', '5']]))
      .toEqual([['LOCALITÀ SARTIANO', '1'], ['LOCALITÀ AMENDOLA', '2'], ['VICO', '3'], ['GALLERIA DEI PORTICI', '4'], ['LOCALITÀ LOCANDA', '5']])
    expect(await read('HR', [['Montiron - Montiron', '1'], ['Galići - Galici', '2'], ['Obala Alda Rismonda - Riva Aldo Rismondo', '3'], ['Ulica 5 - Ulica 5', '4']]))
      .toEqual([['Montiron', '1'], ['Galići', '2'], ['Obala Alda Rismonda - Riva Aldo Rismondo', '3'], ['Ulica 5 - Ulica 5', '4']])
    expect(await read('FI', [['Vuorlahdentie rak 2', '14'], ['Vuorlahdentie', '16'], ['Rakennustie', '2']])).toEqual([['Vuorlahdentie', '14'], ['Vuorlahdentie', '16'], ['Rakennustie', '2']])
    // The letters of the house number again (#435), and streets that are called by a letter.
    expect(await read('PT', [
      ['R IGREJA A', 'A'], ['ESTR S SOFIA P', 'P9'], ['VR VICENTES CCI', 'CCI 72'],
      ['ZN A', 'A'], ['ZN INDUSTRIAL ZONA B', 'B2'], ['AV D JOÃO I', 'I'], ['R IGREJA A', '4'], ['R IGREJA A', 'B'],
    ])).toEqual([
      ['RUA IGREJA', 'A'], ['ESTRADA SANTA SOFIA', 'P9'], ['VEREDA VICENTES', '72'],
      ['ZONA A', 'A'], ['ZONA INDUSTRIAL ZONA B', 'B2'], ['AVENIDA DOM JOÃO I', 'I'], ['RUA IGREJA A', '4'], ['RUA IGREJA A', 'B'],
    ])
    expect(await read('RS', [['NAZIV ULICE NIJE UPISAN', '1'], ['KNEZA MILOŠA', '2']])).toEqual([[null, '1'], ['KNEZA MILOŠA', '2']])
  })

  it('writes Spanish streets forwards, with one type or none', async () => {
    const file = join(root, 'spain.parquet')
    const streets: Array<[string, string, string, string | null, number?, number?]> = [
      ['ALDEA, ALAMEDA REQUEJO,EL', 'Mieres', 'EL REQUEJO', 'ALAMEDA EL REQUEJO'],
      ['CALLEJA, CALLEJON DEL MONTE', 'Melilla', 'CALLEJON DEL MONTE', 'CALLEJA DEL MONTE'],
      ['PASAJE, PASADIZO DIAZ, LOS', 'Cartagena', 'PASAJE LOS DIAZ', 'PASADIZO LOS DIAZ'],
      ['CALLE CAÑADA, LA', 'San Javier', 'CALLE LA CAÑADA', null],
      ['CALLE UNICA; VILAMUR', 'Soriguera', 'CALLE UNICA (VILAMUR)', null],
      ['CALLE CARME;GUARDIA DE TREMP', 'Castell de Mur', 'CALLE CARME (GUARDIA DE TREMP)', null],
      ['CALLE GARDENIA, DE LA', 'Montserrat', 'CALLE DE LA GARDENIA', null],
      ['CALLE FALLA, MANUEL DE', 'Huesca', 'CALLE MANUEL DE FALLA', null],
      ['LUGAR PARRES, SAN JUAN DE', 'Parres', 'LUGAR SAN JUAN DE PARRES', null],
      ['CALLE FLEMING, DOCTOR', 'Huesca', 'CALLE DOCTOR FLEMING', null],
      ['CALLE ALBENIZ, ISAAC', 'Huesca', 'CALLE ISAAC ALBENIZ', null],
      ['CALLE REAL, SAN PEDRO', 'Huesca', 'CALLE REAL, SAN PEDRO', null],
      ["CALLE ANGLATERRA,D'", 'Terrassa', "CALLE D'ANGLATERRA", null],
      ['LUGAR CHOUSELAS, AS - PQ BOLMEN', 'Sober', 'LUGAR AS CHOUSELAS - BOLMEN', null],
      ['CAMINO MORALES, DE LOS (CENERO)', 'Gijón', 'CAMINO DE LOS MORALES (CENERO)', null],
      ['AVENIDA ROBLES DE LOS', 'Torrelodones', 'AVENIDA DE LOS ROBLES', null],
      ['AVENIDA ARAGO D\'', 'Sant Boi de Llobregat', 'AVENIDA D\'ARAGO', null],
      ['CALLE ESCORIAL DE L\'', 'Moià', 'CALLE DE L\'ESCORIAL', null],
      ['CALLE LOMA (DE LA)', 'Benahavís', 'CALLE DE LA LOMA', null],
      ['CALLE SALINES DE LES', 'Sitges', 'CALLE DE LES SALINES', null],
      ['AVENIDA CORTS VALENCIANES DE LES', 'Benicarló', 'AVENIDA DE LES CORTS VALENCIANES', null],
      ['RUA CELESTINO FERNANDEZ DE LA', 'Lugo', 'RUA CELESTINO FERNANDEZ DE LA', null],
      ['CALLE CARMEN_DEL', 'Archena', 'CALLE DEL CARMEN', null],
      ['PLAZA LA', 'Carcastillo', 'LA PLAZA', null],
      ['AVENIDA DOLORES,A LOS', 'Cartagena', 'AVENIDA A LOS DOLORES', null],
      ['CARRETERA MANGA, A LA', 'Cartagena', 'CARRETERA A LA MANGA', null],
      ['PLAZA TORRE DE SA', 'Sóller', 'PLAZA DE SA TORRE', null],
      ['CALLE GREMI (DELS)', 'Llíria', 'CALLE DELS GREMI', null],
      ['CALLE FLORS (DE LES)', 'Llíria', 'CALLE DE LES FLORS', null],
      ['CALLE CARPIO TAJO SA', 'Escalona', 'CALLE CARPIO TAJO SA', null],
      ['CALLE COVA SANTA / CUEVA SANTA', 'València', 'CALLE COVA SANTA', 'CALLE CUEVA SANTA'],
      ['CALLE / KALEA SANTIAGO / DONE JAKUE', 'Pueyo/Puiu', 'CALLE SANTIAGO', 'DONE JAKUE KALEA'],
      ['CALLE / KALEA ARALAR', 'Pamplona/Iruña', 'CALLE ARALAR', 'ARALAR KALEA'],
      ['CALLE MAYOR / KALE NAGUSIA', 'Lodosa', 'CALLE MAYOR', 'KALE NAGUSIA'],
      ['PLAZA SUS/SE-1', 'Palma del Río', 'PLAZA SUS/SE-1', null],
      ['LUGAR VILAR - PQ VILELA', 'Taboada', 'LUGAR VILAR - VILELA', null],
      ['LUGAR PASCAIS - PQ PASCAIS', 'Samos', 'LUGAR PASCAIS', null],
      ['CARRETERA CO - 743', 'Puente Genil', 'CARRETERA CO-743', null],
      ['CARRETERA TIAS - MASDACHE', 'Tías', 'CARRETERA TIAS - MASDACHE', null],
      ['CALLEJA, CALLEJON SEVILLANAS (DE LAS)', 'Pilas', 'CALLEJON DE LAS SEVILLANAS', 'CALLEJA DE LAS SEVILLANAS'],
      ['CALLE A (VEGA)', 'Gijón', 'CALLE A (VEGA)', null],
      ['PLAZA RELOJ DEL', 'Estepona', 'PLAZA DEL RELOJ', null],
      ['CALLE UNAMUNO, MIGUEL DE', 'Zaragoza', 'CALLE MIGUEL DE UNAMUNO', null],
      ['DISEMINADOS DISEMINADO P019', 'Casinos', 'DISEMINADO P019', null],
      ['DISEMINADOS DISEMINADOS', 'Yecla', 'DISEMINADOS', null],
      // The kind again in short, behind a dash, or in the other language (#430).
      ['CARRETERA CRTA DEL RINCON', 'Las Palmas de Gran Canaria', 'CARRETERA DEL RINCON', null],
      ['URBANIZACION URB. LLANOS CARRETAS', 'Ávila', 'URBANIZACION LLANOS CARRETAS', null],
      ['PLAZA PLAZA-GRADO DEL PICO', 'Ayllón', 'PLAZA GRADO DEL PICO', null],
      ['CALLE CARRER B', 'Cambrils', 'CARRER B', null],
      ['PASEO PASSEIG', 'Campins', 'PASSEIG', null],
      ['PLAZA PLAÇA DE LA VILA', 'Campins', 'PLAÇA DE LA VILA', null],
      ['CALLE RUA MAYOR', 'Salamanca', 'RUA MAYOR', null],
      // An industrial estate, a road's number, and words that only begin so.
      ['PLAZA PL IND SANTA ISABEL', 'Cáceres', 'PLAZA PL IND SANTA ISABEL', null],
      ['CALLE CLAVEL', 'Peligros', 'CALLE CLAVEL', null],
      ['CALLE RUA', 'Ibdes', 'CALLE RUA', null],
      ['CARRETERA CL-626', 'León', 'CARRETERA CL-626', null],
      ['AVENIDA AVILA', 'Peligros', 'AVENIDA AVILA', null],
      ['PUERTO MANACOR', 'Palma', 'MANACOR', 'CARRER MANACOR', 39.57, 2.66],
      ['PUERTO DE LA MAR', 'Calvià', 'LA MAR', 'CARRER DE LA MAR', 39.51, 2.51],
      ['PUERTO 5', 'Palma', 'CARRER 5', null, 39.57, 2.66],
      ['PUERTO 44 - 3', 'Palma', 'CARRER 44 - 3', null, 39.57, 2.66],
      ['PUERTO A', 'Palma', 'CARRER A', null, 39.57, 2.66],
      // These are names as they are.
      ['PUERTO GINESTA', 'Sitges', 'PUERTO GINESTA', null, 41.25, 1.92],
      ['CALLE B, AG MONTE SODETO', 'Alberuela de Tubo', 'CALLE B, AG MONTE SODETO', null],
      ['CALLE RIBERA, LA GRP', 'Zaragoza', 'CALLE RIBERA, LA GRP', null],
      ['CALLE MAQUEDA SA', 'Escalona', 'CALLE MAQUEDA SA', null],
      ['CALLE COMTESSA DE CARLET Y SU DE LA', 'Carlet', 'CALLE COMTESSA DE CARLET Y SU DE LA', null],
      ['CALLE', 'Peligros', 'CALLE', null],
      ['CALLE MARIA ZAYAS', 'Peligros', 'CALLE MARIA ZAYAS', null],
    ]
    await writeOverture(file, streets.map(([street, place,,, lat = 40.4, lon = -3.7], i) => [`s${String(i).padStart(2, '0')}`, 'ES', street, '4', [place], 'es/countrywide', lon, lat]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'ES' })
    const rows = await Array.fromAsync(duckdbRows<{ street: string, street_alt: string | null }>(`SELECT street, street_alt FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => [row.street, row.street_alt])).toEqual(streets.map(row => [row[2], row[3]]))
  })

  it('gives Italian names their accents, under the same id', async () => {
    const file = join(root, 'italy.parquet')
    const streets: Record<string, string> = {
      'PIAZZA LIBERTA\'': 'PIAZZA LIBERTÀ',
      'LOCALITA\' CANNAS DI SOPRA': 'LOCALITÀ CANNAS DI SOPRA',
      'VIA GIOSUE\' CARDUCCI': 'VIA GIOSUÈ CARDUCCI',
      'VIA NICOLO` FERRACCIU': 'VIA NICOLÒ FERRACCIU',
      'VIA FORLI\'': 'VIA FORLÌ',
      'VIA GESU\'': 'VIA GESÙ',
      'VIA FABRIZIO DE ANDRE\'': 'VIA FABRIZIO DE ANDRÉ',
      'VICOLO UNITA` D` ITALIA': 'VICOLO UNITÀ D\'ITALIA',
      'PIAZZA DELL\'UNIVERSITA\'': 'PIAZZA DELL\'UNIVERSITÀ',
      'VICOLO SANT` ANTONIO': 'VICOLO SANT\'ANTONIO',
      'VIA DELL\' AMORE': 'VIA DELL\'AMORE',
      // These words are shortened and keep their apostrophe.
      'VIA CA\' DE BO\'': 'VIA CA\' DE BO\'',
      'VIA DE\' SERENAI': 'VIA DE\' SERENAI',
      'VIA FRA\' NICOLA': 'VIA FRA\' NICOLA',
      'LOCALITA\' CASA\' POZZINO': 'LOCALITÀ CASA\' POZZINO',
      'VIA ROMA': 'VIA ROMA',
    }
    await writeOverture(file, Object.keys(streets).map((street, i) => [`i${String(i).padStart(2, '0')}`, 'IT', street, '4', ['Torino'], 'it/countrywide', 7.68, 45.07]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'IT' })
    const rows = await Array.fromAsync(duckdbRows<{ street: string }>(`SELECT street FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => row.street)).toEqual(Object.values(streets))
    expect(Object.entries(streets).filter(([old, now]) => foldText(old) !== foldText(now))).toEqual([])
  })

  it('takes a Finnish house number out of the street name', async () => {
    const file = join(root, 'finland.parquet')
    const rows: Array<[string, string | null, string | null, string | null]> = [
      ['Koivusaarentie 90B', null, 'Koivusaarentie', '90B'], ['Mikko Erichin katu 3 a', null, 'Mikko Erichin katu', '3a'], ['Tikanniementie 89', '89', 'Tikanniementie', '89'],
      // A house of its own on a road with a number, a short name, and a name with none.
      ['Manamansalontie 1A', '220', 'Manamansalontie 1A', '220'], ['Kp 9', null, 'Kp 9', null], ['Tie 5', null, 'Tie 5', null], ['Mannerheimintie', '12', 'Mannerheimintie', '12'], ['Torpvägen', null, 'Torpvägen', null],
    ]
    await writeOverture(file, rows.flatMap(([street, number], i) => ['FI', 'SE'].map(country => [`${country}${i}`, country, street, number, ['Helsinki'], 'fi/countrywide', country === 'FI' ? 24.94 : 18.06, country === 'FI' ? 60.17 : 59.33] as Row)))
    const read = async (country: string): Promise<Array<{ street: string, number: string | null }>> =>
      Array.fromAsync(duckdbRows<{ street: string, number: string | null }>(`SELECT street, number FROM (${renderMappingSql(readMappingSql(overture.name), { input: file, country })}) ORDER BY source_id`))
    expect((await read('FI')).map(row => [row.street, row.number])).toEqual(rows.map(([, , street, number]) => [street, number]))
    expect((await read('SE')).map(row => [row.street, row.number])).toEqual(rows.map(([street, number]) => [street, number]))
  })

  it('puts a Croatian house number back that was taken from the street name', async () => {
    const file = join(root, 'croatia.parquet')
    await writeOverture(file, [
      ['h1', 'HR', 'Ulica 53', '53', ['2 Korčula'], 'hr/countrywide', 17.135, 42.960],
      ['h2', 'HR', 'Ulica 108. brigade ZNG', '108.', ['brigade ZNG 1A Gromačnik'], 'hr/countrywide', 17.93, 45.18],
      ['h3', 'HR', 'Ulica 3. imotske bojne', '3.', ['imotske bojne 34/2 Donji Proložac'], 'hr/countrywide', 17.21, 43.45],
      // Records that are right already stay as they are, a number in the place's name included.
      ['h4', 'HR', 'Ulica 53', '7', ['Korčula'], 'hr/countrywide', 17.135, 42.961],
      ['h5', 'HR', 'Donja Batina Ko.', '251A', ['Donja Batina-dio (217-258)'], 'hr/countrywide', 16.06, 46.18],
      ['h6', 'HR', 'Ulica 8', '8', ['Vela Luka'], 'hr/countrywide', 16.71, 42.96],
      ['h7', 'HR', null, '12', ['Najevi'], 'hr/countrywide', 16.3, 43.6],
      // Another country's records are never rewritten.
      ['s1', 'RS', 'ŠIRINE 3', '3', ['1 PETROVARADIN'], 'rs/countrywide', 19.87, 45.24],
    ])
    const read = async (country: string): Promise<unknown> => {
      const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country })
      return Array.fromAsync(duckdbRows(`SELECT street, number, locality FROM (${sql}) ORDER BY source_id`))
    }
    expect(await read('HR')).toEqual([
      { street: 'Ulica 53', number: '2', locality: 'Korčula' },
      { street: 'Ulica 108. brigade ZNG', number: '1A', locality: 'Gromačnik' },
      { street: 'Ulica 3. imotske bojne', number: '34/2', locality: 'Donji Proložac' },
      { street: 'Ulica 53', number: '7', locality: 'Korčula' },
      { street: 'Donja Batina Ko.', number: '251A', locality: 'Donja Batina-dio (217-258)' },
      { street: 'Ulica 8', number: '8', locality: 'Vela Luka' },
      { street: null, number: '12', locality: 'Najevi' },
    ])
    expect(await read('RS')).toEqual([{ street: 'ŠIRINE 3', number: '3', locality: '1 PETROVARADIN' }])
  })

  it('reads a Serbian town without the part of the cadastre (#361)', async () => {
    const file = join(root, 'serbia.parquet')
    const towns = {
      'KRAGUJEVAC III': 'KRAGUJEVAC', 'NOVI SAD I': 'NOVI SAD', 'GROŠNICA 1': 'GROŠNICA', 'NIŠ "ĆELE KULA"': 'NIŠ', 'PIROT-GRAD': 'PIROT', 'PIROT-VAN VAROŠ': 'PIROT', 'ĆIĆEVAC -GRAD': 'ĆIĆEVAC',
      'ĆUPRIJA (VAN GRAD)': 'ĆUPRIJA', 'TOPOLA (VAROŠICA)': 'TOPOLA', 'KOCELJEVA-VAROŠICA': 'KOCELJEVA', 'PROKUPLJE GRAD': 'PROKUPLJE', 'ALEKSINAC VAN VAROŠ': 'ALEKSINAC',
      // Names that only look like it, and villages beside a town.
      'STARI GRAD': 'STARI GRAD', 'NOVA VAROŠ': 'NOVA VAROŠ', 'VAROŠ': 'VAROŠ', 'NOVO SELO': 'NOVO SELO', 'TOPOLA (SELO)': 'TOPOLA (SELO)', 'KOSTOLAC SELO': 'KOSTOLAC SELO', 'DIMITROVGRAD': 'DIMITROVGRAD',
      'BALUGA (TRNAVSKA)': 'BALUGA (TRNAVSKA)', 'VIGOŠTE-POGLED': 'VIGOŠTE-POGLED', '1 PETROVARADIN': '1 PETROVARADIN',
    }
    await writeOverture(file, Object.keys(towns).map((town, i) => [`r${String(i).padStart(2, '0')}`, 'RS', 'GLAVNA', '4', [town], 'rs/countrywide', 20.9, 44]))
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'RS' })
    const rows = await Array.fromAsync(duckdbRows<{ locality: string }>(`SELECT locality FROM (${sql}) ORDER BY source_id`))
    expect(rows.map(row => row.locality)).toEqual(Object.values(towns))
  })

  it('files a Greenland address under its town, and its building number is not a flat (#245)', async () => {
    const file = join(root, 'greenland.parquet')
    await writeOverture(file, [
      ['g1', 'GL', 'Attartu', '5', ['Nuuk', 'Kommuneqarfik Sermersooq'], 'gl/countrywide', -51.7087, 64.1929, 'B-2924'],
      ['g2', 'GL', 'Siorapaluk', '633', ['Siorapaluk', 'Avannaata Kommunia'], 'gl/countrywide', -70.63, 77.79, 'B-633'],
      ['g3', 'GL', 'Margrethevej', null, ['Qasigiannguit', 'Kommune Qeqertalik'], 'gl/countrywide', -51.19, 68.82, 'B-721'],
    ])
    const sql = renderMappingSql(readMappingSql(overture.name), { input: file, country: 'GL' })
    expect(await Array.fromAsync(duckdbRows(`SELECT region, locality, number, unit FROM (${sql}) ORDER BY source_id`))).toEqual([
      { region: 'Kommuneqarfik Sermersooq', locality: 'Nuuk', number: '5', unit: null },
      { region: 'Avannaata Kommunia', locality: 'Siorapaluk', number: '633', unit: null },
      // A building without a street number: its building number is not passed off as one.
      { region: 'Kommune Qeqertalik', locality: 'Qasigiannguit', number: null, unit: null },
    ])
  })

  it('is resumable: a staged country is skipped on rerun', async () => {
    const dir = join(root, 'build-c')
    const first = await stageCountry({ ...base, buildDir: dir, input })
    const again = await stageCountry({ ...base, buildDir: dir, input: join(root, 'does-not-exist.parquet') })
    expect(again.skipped).toBe(true)
    expect(again.report.sha256).toBe(first.report.sha256)
  })

  it('refuses to mix two releases of one source in a build', async () => {
    const dir = join(root, 'build-d')
    await stageCountry({ ...base, buildDir: dir, input })
    expect(stageCountry({ ...base, country: 'DE', version: '2026-12-17.0', buildDir: dir, input })).rejects.toBeInstanceOf(MixedReleaseError)
  })

  it('takes a version of each publisher where a mapping has several (#390)', async () => {
    const dir = join(root, 'build-origins')
    const mapping = { ...base.mapping, origin: (country: string) => country === 'DE' ? 'inegi' : 'overture' }
    await stageCountry({ ...base, mapping, buildDir: dir, input })
    expect(await stageCountry({ ...base, mapping, country: 'DE', version: '2026-12-17.0', buildDir: dir, input }).catch(error => error)).not.toBeInstanceOf(MixedReleaseError)
    expect(stageCountry({ ...base, mapping, country: 'AT', version: '2026-12-17.0', buildDir: dir, input })).rejects.toBeInstanceOf(MixedReleaseError)
    expect(['MX', 'ES', 'CA'].map(country => UNLISTED_STREETS_MAPPING.origin!(country))).toEqual(['inegi', 'overture', 'overture'])
  })

  it('fails naming a required column missing from the source file', async () => {
    const broken = join(root, 'no-street.parquet')
    await writeOverture(broken, ROWS, { dropColumn: 'street' })
    expect(stageCountry({ ...base, buildDir: join(root, 'build-e'), input: broken })).rejects.toThrow('missing required column "street"')
    expect(stageCountry({ ...base, buildDir: join(root, 'build-e'), input: broken })).rejects.toBeInstanceOf(StagingSchemaError)
  })

  it('fails on an unsupported Overture schema version', async () => {
    const old = join(root, 'schema-v1.parquet')
    await writeOverture(old, ROWS, { schema: JSON.stringify({ 'overture-schema-system': '1.12.0' }) })
    expect(stageCountry({ ...base, buildDir: join(root, 'build-f'), input: old })).rejects.toThrow('1.12.0 is not supported')
  })

  it('fails on a dataset that no rule maps, naming it', async () => {
    const unmapped: SourceMapping = { ...mapping, sourceSlugs: () => [{ pattern: 'fr/75/*', slug: 'overture-fr' }] }
    expect(stageCountry({ ...base, mapping: unmapped, buildDir: join(root, 'build-g'), input })).rejects.toThrow('fr/bl/statewide')
  })

  it('fails when a mapped slug is not in DataSource', async () => {
    expect(stageCountry({ ...base, buildDir: join(root, 'build-h'), input, knownSlugs: new Set(['overture-fr-blocked']) })).rejects.toThrow('not in DataSource: overture-fr')
  })
})
