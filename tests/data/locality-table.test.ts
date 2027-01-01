import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import type { LocalityReport } from '../../app/Data/LocalityTable'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { clusterCountry, countryDocsFile, toDocument } from '../../app/Data/Clustering'
import { conflateCountry } from '../../app/Data/Conflation'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { buildLocalityTable, localityReportFile, MIN_MUNICIPALITY_SHARE, municipalitySourceOf, municipalName, streetMunicipalitiesFile } from '../../app/Data/LocalityTable'
import { sourceTable } from '../../app/Data/SourcePriority'
import { STAGING_COLUMN_NAMES } from '../../app/Data/StagingSchema'
import { zipBytes } from '../fixtures/ip'

/**
 * The locality table (#29): each street's municipality from the Census
 * Bureau's PLACE polygons, so a street the address source puts in a postal
 * community ("DORCHESTER") is also found under its city ("Boston"). The
 * polygons and streets below are invented squares and points.
 */

// Each case runs several DuckDB processes.
setDefaultTimeout(60_000)

describe('municipality names (#29)', () => {
  const name = (n: string, lsad: string | null = '25', classfp: string | null = 'C1'): string | null => municipalName({ name: n, lsad, classfp })

  it('keeps a place\'s name, hyphens included', () => {
    expect(name('Boston', '25', 'C5')).toBe('Boston')
    expect(name('Brookline', '57', 'U1')).toBe('Brookline')
    expect(name('Fleming-Neon')).toBe('Fleming-Neon')
    expect(name('Winston-Salem')).toBe('Winston-Salem')
  })

  it('takes the city out of a consolidated government\'s name', () => {
    expect(name('Nashville-Davidson metropolitan government (balance)', '00', 'C8')).toBe('Nashville')
    expect(name('Louisville/Jefferson County metro government (balance)', '00', 'C8')).toBe('Louisville')
    expect(name('Indianapolis city (balance)', '00', 'C8')).toBe('Indianapolis')
    expect(name('Athens-Clarke County unified government (balance)', '00', 'C8')).toBe('Athens')
    expect(name('Augusta-Richmond County consolidated government (balance)', '00', 'C8')).toBe('Augusta')
    expect(name('Butte-Silver Bow (balance)', '00', 'C8')).toBe('Butte')
    expect(name('Milford city (balance)', '00', 'C8')).toBe('Milford')
    expect(name('Lexington-Fayette', 'UC', 'C1')).toBe('Lexington')
    expect(name('Lynchburg, Moore County', 'MG', 'C1')).toBe('Lynchburg')
    expect(name('Hartsville/Trousdale County', '00', 'C1')).toBe('Hartsville')
  })

  it('takes the name people use, where the Census has two or one of its own (#493)', () => {
    expect(name('San Buenaventura (Ventura)')).toBe('Ventura')
    expect(name('El Paso de Robles (Paso Robles)')).toBe('Paso Robles')
    expect(name('Bath (Berkeley Springs)', '43')).toBe('Berkeley Springs')
    expect(name('Village of Oak Creek (Big Park)', '57', 'U2')).toBe('Village of Oak Creek')
    expect(name('Urban Honolulu', '57', 'U2')).toBe('Honolulu')
    expect(name('East Honolulu', '57', 'U1')).toBe('Honolulu')
    expect(name('East Hampton')).toBe('East Hampton')
    expect(name('Islamorada, Village of Islands', '47')).toBe('Islamorada')
  })

  it('names nothing when a consolidated name leaves only a county', () => {
    expect(name('Greeley County unified government (balance)', '00', 'C8')).toBeNull()
  })

  it('has a source for the United States only', () => {
    expect(municipalitySourceOf('us')?.slug).toBe('tiger-us')
    expect(municipalitySourceOf('FR')).toBeUndefined()
  })
})

/** (GEOID, NAME, LSAD, CLASSFP, west, south, east, north) */
type Area = [string, string, string, string, number, number, number, number]

const AREAS: Area[] = [
  ['2507000', 'Boston', '25', 'C5', -71.10, 42.25, -71.00, 42.35],
  ['2509175', 'Brookline', '57', 'U1', -71.16, 42.30, -71.10, 42.35],
  ['4752006', 'Nashville-Davidson metropolitan government (balance)', '00', 'C8', -86.90, 36.00, -86.60, 36.30],
  ['2000001', 'Greeley County unified government (balance)', '00', 'C8', -101.90, 38.40, -101.70, 38.60],
]

const lit = (v: string | null): string => (v === null ? 'NULL' : `'${v.replaceAll('\'', '\'\'')}'`)

/** One state's PLACE zip, written as the Census Bureau ships it. */
async function writePlaceZip(dir: string): Promise<string> {
  const name = 'tl_2026_25_place'
  const shpDir = join(dir, `${name}-files`)
  mkdirSync(shpDir, { recursive: true })
  const values = AREAS.map(([geoid, n, lsad, classfp, w, s, e, north]) =>
    `(${lit(geoid)}, ${lit(n)}, ${lit(lsad)}, ${lit(classfp)}, ST_GeomFromText('POLYGON((${w} ${s}, ${e} ${s}, ${e} ${north}, ${w} ${north}, ${w} ${s}))'))`).join(', ')
  await duckdbExec(`INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;
COPY (SELECT * FROM (VALUES ${values}) t(GEOID, NAME, LSAD, CLASSFP, geom))
TO '${join(shpDir, `${name}.shp`)}' (FORMAT GDAL, DRIVER 'ESRI Shapefile');`)
  const zip = join(dir, `${name}.zip`)
  writeFileSync(zip, zipBytes(readdirSync(shpDir).map(file => ({ name: file, bytes: new Uint8Array(readFileSync(join(shpDir, file))) }))))
  return zip
}

/** (id, region, locality, postcode, street, number, lat, lon) */
type Row = [string, string, string | null, string | null, string, string, number, number]

const ROWS: Row[] = [
  // Dorchester, a postal community inside Boston.
  ['d1', 'MA', 'DORCHESTER', '02122', 'Adams St', '10', 42.300, -71.060],
  ['d2', 'MA', 'DORCHESTER', '02122', 'Adams St', '12', 42.3002, -71.0602],
  ['d3', 'MA', 'DORCHESTER', '02122', 'Adams St', '14', 42.3004, -71.0604],
  // Beacon St: three addresses in Brookline, one over the line in Boston (25%).
  ['b1', 'MA', 'BROOKLINE', '02446', 'Beacon St', '1000', 42.3400, -71.1010],
  ['b2', 'MA', 'BROOKLINE', '02446', 'Beacon St', '1002', 42.3401, -71.1020],
  ['b3', 'MA', 'BROOKLINE', '02446', 'Beacon St', '1004', 42.3402, -71.1030],
  ['b4', 'MA', 'BROOKLINE', '02446', 'Beacon St', '998', 42.3400, -71.0990],
  // Harvard St: one address in ten over the line (10%), too few to name Boston.
  ...Array.from({ length: 9 }, (_, i): Row => [`h${i}`, 'MA', 'BROOKLINE', '02446', 'Harvard St', String(100 + 2 * i), 42.3200 + i * 0.0002, -71.1200]),
  ['h9', 'MA', 'BROOKLINE', '02446', 'Harvard St', '300', 42.3200, -71.0990],
  // A source that names no city (#22): one street per ZIP code, whatever its +4, not one per state.
  ['m1', 'MA', null, '02122-1001', 'Elm St', '1', 42.3010, -71.0600],
  ['m2', 'MA', null, '02122', 'Elm St', '3', 42.3012, -71.0602],
  ['m3', 'MA', null, '02446', 'Elm St', '1', 42.3400, -71.1200],
  ['m4', 'MA', null, null, 'Oak St', '1', 42.3400, -71.1200],
  ['m5', 'MA', null, null, 'Oak St', '1', 42.3010, -71.0600],
  // Outside every place.
  ['r1', 'MA', 'PLAINFIELD', '01070', 'Rural Rd', '5', 42.5000, -72.9000],
  // Inside the balance of Nashville, and inside a county-only government.
  ['n1', 'TN', 'NASHVILLE', '37203', 'Broadway', '100', 36.1500, -86.7800],
  ['g1', 'KS', 'TRIBUNE', '67879', 'Main St', '5', 38.4700, -101.7500],
]

async function prepare(dir: string): Promise<void> {
  const stage = join(dir, 'stage', 'country=US')
  mkdirSync(stage, { recursive: true })
  const values = ROWS.map(([id, region, loc, pc, street, num, lat, lon]) =>
    `('overture-us-public-domain', ${lit(id)}, 'US', ${lit(region)}, NULL::VARCHAR, ${lit(loc)}, NULL::VARCHAR, ${lit(pc)}, ${lit(street)}, ${lit(num)}, NULL::VARCHAR, ${lat}::DOUBLE, ${lon}::DOUBLE, 'unknown', false, NULL::VARCHAR)`).join(', ')
  await duckdbExec(`COPY (SELECT * FROM (VALUES ${values}) t(${STAGING_COLUMN_NAMES.join(', ')})) TO '${join(stage, 'fixture.parquet')}' (FORMAT parquet)`)
  await conflateCountry({ buildDir: dir, country: 'US', sources: sourceTable([{ slug: 'overture-us-public-domain', provider: 'overture' }]) })
}

function readDocs(file: string): StreetImportDocument[] {
  return new TextDecoder().decode(zstdDecompressSync(readFileSync(file))).trim().split('\n').map(l => JSON.parse(l) as StreetImportDocument)
}

describe('a city-state\'s streets name the city (production: "hauptstraße 12 berlin")', () => {
  const row = (region: string, locality: string) => ({
    id: '42', country: 'DE', street: 'Unter den Linden', locality, region, postcode: '10117',
    localities: [locality], postal_cities: null, districts: null, regions: [region], postcodes: ['10117'],
    n_addr: 40, lat: 52.517, lon: 13.389, min_lon: 13.38, min_lat: 52.51, max_lon: 13.4, max_lat: 52.52, locality_addresses: 4000, source: 'overture-de-be',
  })

  it('shows Berlin for a Berlin street whose source names only the district, and still lists the district (#252)', () => {
    const doc = toDocument(row('BE', 'Mitte'))
    expect(doc.locality).toEqual(['berlin', 'mitte'])
    expect(doc.d_locality).toBe('Berlin')
  })

  it('adds nothing outside a city-state, and nothing twice', () => {
    expect(toDocument(row('NW', 'Euskirchen')).locality).toEqual(['euskirchen'])
    expect(toDocument(row('HH', 'Hamburg')).locality).toEqual(['hamburg'])
  })
})

describe('a city known only by its districts (production: "makedonska 30 beograd", #242)', () => {
  const row = (locality: string, lat: number, lon: number) => ({
    id: '43', country: 'RS', street: 'МАКЕДОНСКА', locality, region: null, postcode: null,
    localities: [locality], postal_cities: null, districts: null, regions: null, postcodes: null,
    n_addr: 40, lat, lon, min_lon: lon - 0.01, min_lat: lat - 0.01, max_lon: lon + 0.01, max_lat: lat + 0.01, locality_addresses: 4000, source: 'overture-rs',
  })

  it('lists Belgrade, in Serbian and English, for a street in Stari Grad, and still shows Stari Grad', () => {
    const doc = toDocument(row('STARI GRAD', 44.815, 20.463))
    expect(doc.locality).toEqual(['stari grad', 'belgrade', 'beograd'])
    expect(doc.d_locality).toBe('Stari Grad')
  })

  it('keeps Belgrade out of the Stari Grad of Subotica, whose addresses say Subotica (#361), and of the towns around it', () => {
    const subotica = toDocument(row('STARI GRAD', 46.1, 19.66))
    expect(subotica.locality).toEqual(['subotica', 'stari grad'])
    expect(subotica.d_locality).toBe('Subotica')
    expect(toDocument(row('KALUĐERICA', 44.755, 20.558)).locality).toEqual(['kaluderica'])
  })
})

describe('a Canadian city that merged with its neighbours (production: "harrison garden blvd toronto", #324)', () => {
  const row = (street: string, locality: string, region: string, lat: number, lon: number) => ({
    id: '45', country: 'CA', street, locality, region, postcode: 'M2N 0H1',
    localities: [locality], postal_cities: null, districts: null, regions: [region], postcodes: ['M2N 0H1'],
    n_addr: 40, lat, lon, min_lon: lon - 0.01, min_lat: lat - 0.01, max_lon: lon + 0.01, max_lat: lat + 0.01, locality_addresses: 4000, source: 'overture-ca-statcan',
  })

  it('lists Toronto for a street in North York, and still shows North York', () => {
    const doc = toDocument(row('HARRISON GARDEN BLVD', 'NORTH YORK', 'ON', 43.757, -79.407))
    expect(doc.locality).toEqual(['n york', 'north york', 'toronto'])
    expect(doc.d_locality).toBe('North York')
  })

  it.each([
    ['MARCH RD', 'KANATA', 'ON', 45.34, -75.91, 'ottawa'],
    ['ST JOSEPH BLVD', 'ORLÉANS', 'ON', 45.47, -75.51, 'ottawa'],
    ['WILSON ST E', 'ANCASTER', 'ON', 43.22, -79.98, 'hamilton'],
    ['PORTLAND ST', 'DARTMOUTH', 'NS', 44.67, -63.56, 'halifax'],
    ['MUNICIPAL RD 80', 'VAL CARON', 'ON', 46.61, -81.01, 'greater sudbury'],
    ['KENT ST W', 'LINDSAY', 'ON', 44.35, -78.74, 'kawartha lakes'],
  ])('lists the city for %s in %s', (street, town, region, lat, lon, city) => {
    expect(toDocument(row(street, town, region, lat, lon)).locality).toContain(city)
  })

  it('leaves towns of the same name elsewhere alone, and a street of the old city as it was', () => {
    expect(toDocument(row('MAIN ST', 'CARLISLE', 'ON', 43.13, -81.55)).locality).toEqual(['carlisle'])
    expect(toDocument(row('MAIN ST', 'LAWRENCETOWN', 'NS', 44.88, -65.16)).locality).toEqual(['lawrencetown'])
    expect(toDocument(row('YONGE ST', 'TORONTO', 'ON', 43.66, -79.38)).locality).toEqual(['toronto'])
  })
})

describe('a city its register gives by the municipality only (production: "avenida tulum cancún", #299)', () => {
  const row = (locality: string, lat: number, lon: number) => ({
    id: '44', country: 'MX', street: 'AVENIDA TULUM', locality, region: 'Quintana Roo', postcode: '77500',
    localities: [locality], postal_cities: null, districts: null, regions: null, postcodes: ['77500'],
    n_addr: 40, lat, lon, min_lon: lon - 0.01, min_lat: lat - 0.01, max_lon: lon + 0.01, max_lat: lat + 0.01, locality_addresses: 4000, source: 'overture-mx',
  })

  it('shows Cancún for a street there, and still lists Benito Juárez', () => {
    const doc = toDocument(row('Benito Juárez', 21.162, -86.827))
    expect(doc.d_locality).toBe('Cancún')
    expect(doc.locality).toEqual(['cancun', 'benito juarez'])
  })

  it('leaves another Benito Juárez, and a village outside the city, alone', () => {
    // The borough of Mexico City, and Leona Vicario in Cancún's own municipality.
    expect(toDocument(row('Benito Juárez', 19.38, -99.16))).toMatchObject({ d_locality: 'Benito Juárez', locality: ['benito juarez'] })
    expect(toDocument(row('Benito Juárez', 20.989, -87.202)).d_locality).toBe('Benito Juárez')
  })

  it('finds Apodaca as Ciudad Apodaca too, and still shows Apodaca', () => {
    const doc = toDocument(row('Apodaca', 25.78, -100.19))
    expect(doc.d_locality).toBe('Apodaca')
    expect(doc.locality).toEqual(['apodaca', 'ciudad apodaca'])
  })

  it('tells the two cities of Los Cabos apart', () => {
    expect(toDocument(row('Los Cabos', 22.89, -109.91)).d_locality).toBe('Cabo San Lucas')
    expect(toDocument(row('Los Cabos', 23.06, -109.7)).d_locality).toBe('San José del Cabo')
  })
})

describe('a US town given by its legal title (production: "state street madison wi", #304)', () => {
  const shown = (locality: string, region: string, postal?: string): { d_locality: string, locality: string[] } => {
    const { d_locality, locality: found } = toDocument({
      id: '45', country: 'US', street: 'State Street', locality, region, postcode: null,
      localities: [locality], postal_cities: postal ? [postal] : null, districts: null, regions: null, postcodes: null,
      n_addr: 40, lat: 43.07, lon: -89.39, min_lon: -89.4, min_lat: 43.06, max_lon: -89.38, max_lat: 43.08, locality_addresses: 4000, source: 'overture-us',
    })
    return { d_locality, locality: found }
  }

  it('shows the town by its name, and still finds it by its title', () => {
    expect(shown('City of Madison', 'WI')).toEqual({ d_locality: 'Madison', locality: ['madison', 'city of madison'] })
    expect(shown('VILLAGE OF WAUNAKEE', 'WI').d_locality).toBe('Waunakee')
    expect(shown('Town of Sun Prairie', 'WI').d_locality).toBe('Sun Prairie')
    expect(shown('City of Shasta Lake', 'CA').d_locality).toBe('Shasta Lake')
  })

  it('knows a postal city by its name too, and Angels as Angels Camp', () => {
    expect(shown('San Elizario', 'TX', 'CITY OF SOCORRO').locality).toEqual(['san elizario', 'city of socorro', 'socorro'])
    expect(shown('CITY OF ANGELS', 'CA')).toEqual({ d_locality: 'Angels Camp', locality: ['angels camp', 'city of angels'] })
  })

  it('keeps a name that only looks like a title', () => {
    for (const [name, region] of [['City of Industry', 'CA'], ['Village of Oak Creek', 'AZ'], ['Village of the Branch', 'NY'], ['Town of Pines', 'IN'], ['Village of Four Seasons', 'MO'], ['City of the Sun', 'NM']] as const)
      expect(shown(name, region).d_locality.toLowerCase()).toBe(name.toLowerCase())
    // Oak Creek in Wisconsin is a town with a title.
    expect(shown('City of Oak Creek', 'WI').d_locality).toBe('Oak Creek')
    for (const name of ['Township of Washington', 'Bay City', 'Townsend', 'City of'])
      expect(shown(name, 'NJ').d_locality.toLowerCase()).toBe(name.toLowerCase())
  })
})

describe('the locality table and clustering (#29)', () => {
  let root: string
  let zip: string
  let report: LocalityReport
  const municipalities = new Map<string, string[]>()

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'mapshq-localities-'))
    zip = await writePlaceZip(join(root, 'downloads'))
    await prepare(root)
    report = await buildLocalityTable({ buildDir: root, country: 'US', version: '2026', files: [{ code: '25', path: zip }] })
    const streets = new Map<string, string>()
    for await (const row of duckdbRows<{ street_id: string, street: string }>(`SELECT DISTINCT CAST(street_id AS VARCHAR) AS street_id, street FROM read_parquet('${join(root, 'conflate', 'country=US', 'addresses.parquet')}')`))
      streets.set(row.street_id, row.street)
    for await (const row of duckdbRows<{ street_id: string, municipalities: string[] }>(`SELECT CAST(street_id AS VARCHAR) AS street_id, municipalities FROM read_parquet('${streetMunicipalitiesFile(root, 'US')}')`))
      municipalities.set(streets.get(row.street_id)!, row.municipalities)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it(`gives a street every municipality with at least ${MIN_MUNICIPALITY_SHARE * 100}% of its addresses, the largest first`, () => {
    expect(municipalities.get('Adams St')).toEqual(['Boston'])
    expect(municipalities.get('Beacon St')).toEqual(['Brookline', 'Boston'])
    expect(municipalities.get('Harvard St')).toEqual(['Brookline'])
    expect(municipalities.get('Broadway')).toEqual(['Nashville'])
    // Outside every place, or in one that names only a county: nothing.
    expect(municipalities.has('Rural Rd')).toBe(false)
    expect(municipalities.has('Main St')).toBe(false)
  })

  it('reports what it read and placed', () => {
    expect(report).toMatchObject({ country: 'US', source: 'tiger-us', version: '2026', areas: 4, named: 3, addresses: ROWS.length, inArea: ROWS.length - 2, streets: 10, streetsNamed: 8 })
    expect(report.conflatedSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.parse(readFileSync(localityReportFile(root, 'US'), 'utf8'))).toEqual(report)
  })

  it('adds the municipalities to the searchable locality, keeping the source\'s for display', async () => {
    const { report: clustered } = await clusterCountry({ buildDir: root, country: 'US' })
    expect(clustered.localitiesSha256).toMatch(/^[0-9a-f]{64}$/)
    const docs = readDocs(countryDocsFile(root, 'US'))
    const adams = docs.find(d => d.d_street === 'Adams St')!
    // The source writes its localities in capitals; the display form is cased (#52).
    expect(adams.d_locality).toBe('Dorchester')
    expect(adams.locality[0]).toBe('dorchester')
    expect(adams.locality).toContain('boston')
    expect(docs.find(d => d.d_street === 'Beacon St')!.locality).toEqual(expect.arrayContaining(['brookline', 'boston']))
    expect(docs.find(d => d.d_street === 'Harvard St')!.locality).not.toContain('boston')
    expect(docs.find(d => d.d_street === 'Rural Rd')!.locality).toEqual(['plainfield'])
  })

  it('names a street its source gives no city for by the municipality it lies in', async () => {
    const elms = readDocs(countryDocsFile(root, 'US')).filter(d => d.d_street === 'Elm St')
    expect(elms.map(d => [d.d_locality, d.n_addr, d.region]).sort()).toEqual([['Boston', 2, ['ma']], ['Brookline', 1, ['ma']]])
    const oaks = readDocs(countryDocsFile(root, 'US')).filter(d => d.d_street === 'Oak St')
    expect(oaks.map(d => d.d_locality).sort()).toEqual(['Boston', 'Brookline'])
    expect(elms.find(d => d.d_locality === 'Boston')!.locality).toContain('boston')
  })

  it('reclusters when the table changes, and only then', async () => {
    expect((await clusterCountry({ buildDir: root, country: 'US' })).skipped).toBe(true)
    rmSync(streetMunicipalitiesFile(root, 'US'))
    const again = await clusterCountry({ buildDir: root, country: 'US' })
    expect(again.skipped).toBe(false)
    expect(again.report.localitiesSha256).toBeNull()
    expect(readDocs(countryDocsFile(root, 'US')).find(d => d.d_street === 'Adams St')!.locality).not.toContain('boston')
  })

  it('refuses a country without a source, or without conflated addresses', async () => {
    await expect(buildLocalityTable({ buildDir: root, country: 'FR', version: '2026', files: [{ code: '25', path: zip }] })).rejects.toThrow('no municipality source')
    const empty = mkdtempSync(join(tmpdir(), 'mapshq-localities-empty-'))
    try {
      await expect(buildLocalityTable({ buildDir: empty, country: 'US', version: '2026', files: [{ code: '25', path: zip }] })).rejects.toThrow('conflate it first')
    }
    finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
