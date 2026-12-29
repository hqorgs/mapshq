import type { PoiRow } from '../../app/Data/Pois'
import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { refreshDatabase } from '@stacksjs/testing/database'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { placeImportance } from '../../app/Data/Importance'
import {
  BASIC_CATEGORY_WEIGHTS,
  boundsFilter,
  CATEGORY_WEIGHTS,
  categoryWeight,
  DEFAULT_CATEGORY_WEIGHT,
  MAX_POI_ALTERNATES,
  overturePlacesPath,
  placeCountry,
  POI_IMPORTANCE_SHARE,
  poiId,
  poiImportance,
  misplacedPoisSql,
  poiRowsSql,
  poiSourceSlug,
  splitAddressLine,
  toPoiDocument,
} from '../../app/Data/Pois'
import { streetDocumentProblems, toSearchDocument } from '../../app/Data/StreetDocument'
import { buildPois, importanceCutoff } from '../../app/Jobs/BuildPoisJob'
import DataSource from '../../app/Models/DataSource'

// The build cases run DuckDB over a Parquet fixture.
setDefaultTimeout(60_000)

const row = (over: Partial<PoiRow> = {}): PoiRow => ({
  id: '08f1fb9a-5e2d-4c6b-9b61-3f0f7d1a2c11',
  name: 'Café de Flore',
  alt_names: ['Cafe de Flore'],
  brand: null,
  category: 'cafe',
  path: ['food_and_drink', 'casual_eatery', 'cafe'],
  confidence: 0.95,
  sources: 2,
  street_line: '172 Boulevard Saint-Germain',
  locality: 'Paris',
  postcode: '75006',
  region: 'Île-de-France',
  country: 'FR',
  lat: 48.8541,
  lng: 2.3326,
  ...over,
})

const ids = (docs: Array<{ id: string }>): bigint[] => docs.map(d => BigInt(d.id))
const sorted = (xs: bigint[]): bigint[] => [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

describe('points of interest from Overture places (#145)', () => {
  it('makes a valid Tier 1 document with a stable id, its category, credit and address', () => {
    const doc = toPoiDocument(row(), 'FR')!
    expect(streetDocumentProblems(doc)).toEqual([])
    expect(doc).toMatchObject({
      kind: 'poi',
      name: 'cafe de flore',
      locality: ['paris'],
      region: ['ile de france'],
      postcodes: ['75006'],
      country: 'FR',
      category: 'cafe',
      categories: ['coffee'],
      source: 'overture-places-fr',
      d_name: 'Café de Flore',
      d_number: '172',
      d_street: 'Boulevard Saint-Germain',
      d_locality: 'Paris',
      d_postcode: '75006',
      n_addr: 0,
    })
    expect(doc.location).toEqual([48.8541, 2.3326])
    expect(doc.id).toBe(poiId(row().id))
    expect(poiId(row().id)).not.toBe(poiId('another-gers-id'))
    expect(poiSourceSlug('FR')).toBe('overture-places-fr')

    const search = toSearchDocument(doc)
    expect(search.kind).toBe('poi')
    expect(search.category).toBe('cafe')
    expect(search.categories).toEqual(['coffee'])
    expect(search.display).toMatchObject({ name: 'Café de Flore', number: '172', street: 'Boulevard Saint-Germain' })
  })

  it('takes its public category from the most precise element of its taxonomy path that has one (#151)', () => {
    const category = (path: string[], basic: string): string[] | undefined => toPoiDocument(row({ path, category: basic }), 'FR')!.categories
    expect(category(['travel_and_transportation', 'fueling_station', 'ev_charging_station'], 'ev_charging_station')).toEqual(['ev_charging'])
    expect(category(['travel_and_transportation', 'fueling_station', 'gas_station'], 'gas_station')).toEqual(['fuel'])
    expect(category(['shopping', 'specialty_store', 'pharmacy_and_drug_store', 'pharmacy'], 'pharmacy_and_drug_store')).toEqual(['pharmacy'])
    expect(category(['food_and_drink', 'restaurant', 'european_restaurant', 'italian_restaurant', 'pizza_restaurant'], 'restaurant')).toEqual(['restaurant'])
    expect(category(['services_and_business', 'financial_service', 'bank_or_credit_union', 'bank'], 'bank_or_credit_union')).toEqual(['bank'])
    // Neither the path nor the basic category is in the public taxonomy: no public category, still a valid document.
    const lawyer = toPoiDocument(row({ path: ['services_and_business', 'legal_service', 'notary_public'], category: 'legal_service' }), 'FR')!
    expect(lawyer.categories).toBeUndefined()
    expect(streetDocumentProblems(lawyer)).toEqual([])
    expect(streetDocumentProblems({ ...lawyer, categories: ['Not A Key'] })).toContain('categories are not category keys')
  })

  it('answers to its brand and names in other languages, capped and folded', () => {
    const doc = toPoiDocument(row({ name: 'Starbucks Reserve Roastery', brand: 'Starbucks', alt_names: ['スターバックス', ...Array.from({ length: 20 }, (_, i) => `Roastery ${i}`)] }), 'US')!
    expect(doc.name_alt).toContain('starbucks')
    expect(doc.name_alt.length).toBeLessThanOrEqual(MAX_POI_ALTERNATES)
    expect(doc.name_alt).not.toContain(doc.name)
    expect(streetDocumentProblems(doc)).toEqual([])
  })

  it('reads the address line in the country\'s order, and a region code as its name', () => {
    expect(splitAddressLine('1600 Pennsylvania Ave NW', 'US')).toEqual({ number: '1600', street: 'Pennsylvania Ave NW' })
    expect(splitAddressLine('Unter den Linden 77', 'DE')).toEqual({ number: '77', street: 'Unter den Linden' })
    expect(splitAddressLine('12 bis Rue de Rivoli', 'FR')).toEqual({ number: '12 bis', street: 'Rue de Rivoli' })
    expect(splitAddressLine('Main Street', 'US')).toEqual({ number: '', street: 'Main Street' })
    // A number where the country does not write it stays part of the street.
    expect(splitAddressLine('77 Unter den Linden', 'DE')).toEqual({ number: '', street: '77 Unter den Linden' })
    // Canadian dashed business lines drop unit numbers and never leave a leading dash (#426).
    expect(splitAddressLine('201-391 av Brochu', 'CA')).toEqual({ number: '391', street: 'av Brochu' })
    expect(splitAddressLine('2005-928 Richards St', 'CA')).toEqual({ number: '928', street: 'Richards St' })
    expect(splitAddressLine('618 - 10 Street', 'CA')).toEqual({ number: '618', street: '10 Street' })
    expect(splitAddressLine('17115 - 100th Avenue NW', 'CA')).toEqual({ number: '17115', street: '100th Avenue NW' })
    expect(splitAddressLine('618 - 10e Rue Ouest', 'CA')).toEqual({ number: '618', street: '10e Rue Ouest' })
    expect(splitAddressLine('5-7 rue Principale', 'CA')).toEqual({ number: '5-7', street: 'rue Principale' })
    const us = toPoiDocument(row({ country: 'US', region: 'NY', locality: 'New York', postcode: '10019', street_line: '30 Rockefeller Plaza' }), 'US')!
    expect(us.d_region).toBe('New York')
    expect(us.region).toEqual(['new york'])
  })

  it('allows a place without an address, and nothing whose name folds away', () => {
    const doc = toPoiDocument(row({ street_line: null, postcode: null, locality: null, region: null }), 'FR')!
    expect(streetDocumentProblems(doc)).toEqual([])
    expect(doc.d_street).toBe('')
    expect(doc.d_number).toBeUndefined()
    expect(doc.locality).toEqual([])
    expect(toPoiDocument(row({ name: '★★★' }), 'FR')).toBeNull()
  })

  it('refuses a category on any other kind, and a point of interest without one', () => {
    const doc = toPoiDocument(row(), 'FR')!
    expect(streetDocumentProblems({ ...doc, category: 'Not A Key' })).toContain('category is not a category key')
    expect(streetDocumentProblems({ ...doc, kind: 'place' })).toContain('category, categories and d_name are for points of interest only')
    expect(streetDocumentProblems({ ...doc, d_name: '' })).toContain('d_name is empty')
  })

  it('ranks by category, confidence, brand and agreeing sources, below the largest places', () => {
    const base = { top: 'food_and_drink', category: 'cafe', confidence: 0.8, branded: false, sources: 1 }
    expect(poiImportance({ ...base, confidence: 0.95 })).toBeGreaterThan(poiImportance(base))
    expect(poiImportance({ ...base, branded: true })).toBeGreaterThan(poiImportance(base))
    expect(poiImportance({ ...base, sources: 3 })).toBeGreaterThan(poiImportance(base))
    expect(poiImportance({ ...base, sources: 40 })).toBe(poiImportance({ ...base, sources: 4 }))
    expect(Number.isInteger(poiImportance(base))).toBe(true)
    expect(poiImportance({ ...base, confidence: Number.NaN, sources: -1 })).toBeGreaterThanOrEqual(0)
    expect(categoryWeight('not_a_category', 'nor_this')).toBe(DEFAULT_CATEGORY_WEIGHT)
    // A landmark outranks a café, which outranks an office; a precise category overrides its branch.
    const same = { confidence: 0.8, branded: false, sources: 1 }
    const museum = poiImportance({ ...same, top: 'arts_and_entertainment', category: 'museum' })
    const cafe = poiImportance({ ...same, top: 'food_and_drink', category: 'cafe' })
    const office = poiImportance({ ...same, top: 'services_and_business', category: 'corporate_or_business_office' })
    expect(museum).toBeGreaterThan(cafe)
    expect(cafe).toBeGreaterThan(office)
    expect(categoryWeight('travel_and_transportation', 'airport')).toBe(1)
    expect(categoryWeight('travel_and_transportation', 'parking_lot')).toBeLessThan(categoryWeight('travel_and_transportation', 'travel_service'))
    for (const w of [...Object.values(CATEGORY_WEIGHTS), ...Object.values(BASIC_CATEGORY_WEIGHTS)])
      expect(w >= 0 && w <= 1).toBe(true)
    const best = poiImportance({ top: 'x', category: 'y', confidence: 1, branded: true, sources: 4 })
    expect(best).toBeLessThanOrEqual(Math.round(POI_IMPORTANCE_SHARE * 1_000_000))
    expect(best).toBeLessThan(placeImportance({ population: 2_000_000, level: 'city' }))
  })

  it('belongs to its address country, else the country its point is in, and only a wanted one', () => {
    const wanted = new Set(['FR', 'DE'])
    expect(placeCountry({ country: 'DE', lat: 48.85, lng: 2.33 }, wanted)).toBe('DE')
    expect(placeCountry({ country: null, lat: 48.85, lng: 2.33 }, wanted)).toBe('FR')
    expect(placeCountry({ country: 'ES', lat: 40.4, lng: -3.7 }, wanted)).toBeNull()
    expect(placeCountry({ country: 'xx-bad', lat: 52.52, lng: 13.4 }, wanted)).toBe('DE')
  })

  it('reads only open, named, categorized places above the confidence cut-off, inside the countries\' boxes', () => {
    const sql = poiRowsSql(overturePlacesPath('2026-11-18.0'), ['FR'], 0.6)
    expect(sql).toContain('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=places/type=place/*')
    expect(sql).toContain('confidence >= 0.6')
    expect(sql).toContain('operating_status IS NULL OR operating_status = \'open\'')
    expect(sql).toContain(boundsFilter(['FR']))
    expect(() => overturePlacesPath('latest')).toThrow('not an Overture release id')
    expect(() => poiRowsSql('x.parquet', ['FR'], 1.5)).toThrow('minConfidence must be between 0 and 1')
    expect(() => boundsFilter(['ZZ'])).toThrow('no bounds')
  })

  it('cuts off at the lowest importance that fits, leaving ties at the boundary out', () => {
    const histogram = new Map([[900, 2], [800, 3], [700, 5]])
    expect(importanceCutoff(histogram, 10)).toBe(0)
    expect(importanceCutoff(histogram, 20)).toBe(0)
    expect(importanceCutoff(histogram, 5)).toBe(800)
    expect(importanceCutoff(histogram, 4)).toBe(900)
    expect(importanceCutoff(histogram, 1)).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('BuildPoisJob (#145)', () => {
  let root: string
  let input: string

  beforeAll(async () => {
    await refreshDatabase()
    await DataSource.create({ slug: 'overture-places-fr', name: 'Overture Maps places: France', country: 'FR', provider: 'overture', tier: 'poi', status: 'conditional' })
    await DataSource.create({ slug: 'overture-places-de', name: 'Overture Maps places: Germany', country: 'DE', provider: 'overture', tier: 'poi', status: 'blocked' })
    root = mkdtempSync(join(tmpdir(), 'mapshq-pois-'))
    input = join(root, 'places.parquet')
    // The places theme's own column shapes (schema v2), cut down to what the build reads.
    const place = (id: string, name: string, category: string, top: string, confidence: number, status: string | null, country: string | null, lng: number, lat: number, brand: string | null = null): string =>
      `('${id}', {'primary': ${name === '' ? 'NULL' : `'${name.replace(/'/g, '\'\'')}'`}, 'common': MAP {'en': '${name.replace(/'/g, '\'\'')} (en)'}}, {'names': {'primary': ${brand ? `'${brand}'` : 'NULL'}}, 'wikidata': NULL::VARCHAR}, '${category}', {'primary': '${category}', 'hierarchy': ['${top}', '${category}'], 'alternates': []::VARCHAR[]}, ${confidence}, [{'dataset': 'meta'}, {'dataset': 'Foursquare'}], ${status ? `'${status}'` : 'NULL'}, [{'freeform': '1 Rue X', 'locality': 'Paris', 'postcode': '75001', 'region': NULL::VARCHAR, 'country': ${country ? `'${country}'` : 'NULL'}}], {'xmin': ${lng}, 'xmax': ${lng}, 'ymin': ${lat}, 'ymax': ${lat}})`
    await duckdbExec(`COPY (SELECT * FROM (VALUES
      ${place('p1', 'Louvre', 'museum', 'arts_and_entertainment', 0.99, 'open', 'FR', 2.3376, 48.8606)},
      ${place('p2', 'Boulangerie', 'bakery', 'food_and_drink', 0.7, null, 'FR', 2.35, 48.86)},
      ${place('p3', 'Closed shop', 'clothing_store', 'shopping', 0.9, 'permanently_closed', 'FR', 2.35, 48.86)},
      ${place('p4', 'Unsure', 'cafe', 'food_and_drink', 0.3, 'open', 'FR', 2.35, 48.86)},
      ${place('p5', '', 'cafe', 'food_and_drink', 0.9, 'open', 'FR', 2.35, 48.86)},
      ${place('p6', 'Brandenburger Tor', 'landmark_and_historical_building', 'arts_and_entertainment', 0.99, 'open', 'DE', 13.3777, 52.5163)},
      ${place('p7', 'Gare de Lyon', 'train_station', 'travel', 0.98, 'open', null, 2.3734, 48.8443, 'SNCF')},
      ${place('p8', 'Prado', 'museum', 'arts_and_entertainment', 0.99, 'open', 'ES', -3.6921, 40.4138)}
    ) v(id, names, brand, basic_category, taxonomy, confidence, sources, operating_status, addresses, bbox)) TO '${input}' (FORMAT parquet)`)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const read = (file: string): StreetImportDocument[] =>
    zstdDecompressSync(readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as StreetImportDocument)

  it('reads the places theme\'s columns as rows', async () => {
    const rows = await Array.fromAsync(duckdbRows<PoiRow>(poiRowsSql(input, ['FR', 'DE'], 0.6)))
    expect(rows.map(r => r.id).sort()).toEqual(['p1', 'p2', 'p6', 'p7'])
    const louvre = rows.find(r => r.id === 'p1')!
    expect(louvre).toMatchObject({ name: 'Louvre', category: 'museum', path: ['arts_and_entertainment', 'museum'], sources: 2, street_line: '1 Rue X', country: 'FR', lat: 48.8606, lng: 2.3376 })
    expect(louvre.alt_names).toEqual(['Louvre (en)'])
    expect(rows.find(r => r.id === 'p7')!.brand).toBe('SNCF')
  })

  it('tells places apart from those a geocoder put on a point that is not theirs (#392)', async () => {
    const row = (id: string, line: string | null, postcode: string, lat: number, lng: number): string =>
      `('${id}', ${line === null ? 'NULL' : `'${line}'`}, '${postcode}', 'DE', ${lat}::DOUBLE, ${lng}::DOUBLE)`
    const streets = ['Aarstraße', 'Borngasse', 'Dorfstraße', 'Estweg', 'Fasanenweg', 'Hafengasse', 'Industriestraße', 'Pragstraße', 'Reutergasse', 'Triftstraße', 'Vorstadt', 'Αθηνάς']
    const rows = [
      // 120 places of 12 streets on 10 houses, and 40 alone on a house, all given one postcode.
      ...Array.from({ length: 120 }, (_, i) => row(`lost${i}`, `${streets[i % 12]} ${1 + i % 10}`, '64823', 49.874 + Math.floor(i / 12) / 1000, 8.8869)),
      ...Array.from({ length: 40 }, (_, i) => row(`alone${i}`, `Im Seestall ${i}`, '64823', 49.88 + i / 1000, 8.9)),
      // A mall: many places at a point, one street in several spellings, and some without a line.
      ...Array.from({ length: 30 }, (_, i) => row(`mall${i}`, i % 5 ? `Limbecker Platz ${i}${i % 2 ? ', Laden' : ''}` : null, '45127', 51.4585, 7.0069)),
      // A hospital with a numbered street, and a building most of whose places name its street.
      ...['# Starr', '# Mb103', 'Rm M130', 'Ste J-130', 'Fl 16', '# Payson-6', '# Baker', '# F677', 'Box 141', '# Dept', '# Greenberg', '# Lobby'].map((unit, i) => row(`hospital${i}`, `525 E 68th St ${unit}`, '10065-4870', 40.76469, -73.95396)),
      ...Array.from({ length: 24 }, (_, i) => row(`clinic${i}`, `4150 V St ${i % 2 ? '#' : 'Ste'} ${i + 1}100`, '95817-2307', 38.55608, -121.45706)),
      ...Array.from({ length: 26 }, (_, i) => row(`tower${i}`, i < 12 ? `${streets[i]} 3` : 'Mainzer Landstraße 1', '60329', 50.11, 8.66)),
      // A city's middle holds twelve lost ones; the rest of its postcode is fine.
      ...streets.map((s, i) => row(`middle${i}`, `${s} 5`, '10117', 52.52, 13.405)),
      ...Array.from({ length: 20 }, (_, i) => row(`berlin${i}`, `Friedrichstraße ${i}`, '10117', 52.51 + i / 1000, 13.39)),
      // Nine streets at a point are not enough.
      ...streets.slice(0, 9).map((s, i) => row(`nine${i}`, `${s} 1`, '20095', 53.55, 10)),
    ]
    const sql = misplacedPoisSql(`SELECT * FROM (VALUES ${rows.join(', ')}) t(id, street_line, postcode, country, lat, lng)`)
    const got = await Array.fromAsync(duckdbRows<{ id: string, misplaced: boolean }>(sql))
    expect(got.length).toBe(rows.length)
    const counts: Record<string, [number, number]> = {}
    for (const { id, misplaced } of got) {
      const kind = id.replace(/\d+$/, '')
      counts[kind] ??= [0, 0]
      counts[kind][misplaced ? 1 : 0]++
    }
    // Kept and left out.
    expect(counts).toEqual({ lost: [0, 120], alone: [0, 40], mall: [30, 0], hospital: [12, 0], clinic: [24, 0], tower: [26, 0], middle: [0, 12], berlin: [20, 0], nine: [9, 0] })
  })

  it('keeps approved countries above the cut-off, sorted and the same on every run', async () => {
    const outDir = join(root, 'out')
    const report = await buildPois({ countries: ['FR', 'DE', 'ES'], overtureRelease: '2026-11-18.0', input, outDir, minConfidence: 0.6, maxDocuments: 100 })
    // Germany's source is blocked and Spain has none: only France is read.
    expect(report.counts).toEqual({ FR: 3 })
    expect(report.misplaced).toEqual({})
    expect(report).toMatchObject({ pois: 3, candidates: 3, minImportance: 0, minConfidence: 0.6, maxDocuments: 100 })
    const docs = read(report.file)
    expect(docs.map(d => d.d_name).sort()).toEqual(['Boulangerie', 'Gare de Lyon', 'Louvre'])
    for (const doc of docs) expect(streetDocumentProblems(doc)).toEqual([])
    expect(docs.find(d => d.d_name === 'Gare de Lyon')!.country).toBe('FR')
    expect(JSON.parse(readFileSync(join(outDir, 'pois.report.json'), 'utf8')).sha256).toBe(report.sha256)

    const again = await buildPois({ countries: ['FR'], overtureRelease: '2026-11-18.0', input, outDir: join(root, 'again'), minConfidence: 0.6, maxDocuments: 100 })
    expect(again.sha256).toBe(report.sha256)
  })

  it('keeps the most important documents when the release allows fewer', async () => {
    const report = await buildPois({ countries: ['FR'], overtureRelease: '2026-11-18.0', input, outDir: join(root, 'cut'), minConfidence: 0.6, maxDocuments: 2 })
    const docs = read(report.file)
    expect(report.candidates).toBe(3)
    expect(docs.length).toBeLessThanOrEqual(2)
    expect(docs.every(d => d.importance >= report.minImportance)).toBe(true)
    expect(docs.map(d => d.d_name)).not.toContain('Boulangerie')
  })

  it('refuses to build when no country has an approved places source', async () => {
    await expect(buildPois({ countries: ['DE'], overtureRelease: '2026-11-18.0', input, outDir: join(root, 'none'), minConfidence: 0.6, maxDocuments: 10 })).rejects.toThrow('no approved places source')
  })

  it('writes ids in bucket order, each bucket sorted', async () => {
    const report = await buildPois({ countries: ['FR'], overtureRelease: '2026-11-18.0', input, outDir: join(root, 'order'), minConfidence: 0, maxDocuments: 100 })
    const docs = read(report.file)
    const byBucket = new Map<number, bigint[]>()
    for (const id of ids(docs)) byBucket.set(Number(id % 64n), [...(byBucket.get(Number(id % 64n)) ?? []), id])
    for (const list of byBucket.values()) expect(list).toEqual(sorted(list))
    expect([...byBucket.keys()]).toEqual([...byBucket.keys()].sort((a, b) => a - b))
  })
})
