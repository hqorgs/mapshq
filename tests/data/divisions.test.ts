import type { GeoNamesPlace } from 'ts-maps/gazetteer'
import type { Division, DivisionInput } from '../../app/Data/Divisions'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { divisionDocuments, downloadAdmin2, parseCountries, parseDivisions, parsePlaceDistricts } from '../../app/Data/Divisions'
import { placeDocuments, placeId } from '../../app/Data/Places'
import { streetDocumentProblems, toSearchDocument } from '../../app/Data/StreetDocument'
import { encodeFeatureId, decodeFeatureId } from '../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { formatResults } from '../../app/Search/format'
import { kindsFor } from '../../app/Search/suggest'

const ADMIN1 = ['US.NY\tNew York\tNew York\t5128638', 'US.WY\tWyoming\tWyoming\t5843591', 'DE.02\tBavaria\tBavaria\t2951839', 'DE.16\tBerlin\tBerlin\t2950157', 'XX\tbad', ''].join('\n')
const ADMIN2 = ['US.NY.029\tErie County\tErie County\t5116642', 'DE.16.00\tBerlin, Stadt\tBerlin, Stadt\t6547383', 'DE.02.091\tUpper Bavaria\tUpper Bavaria\t2861322'].join('\n')
const COUNTRIES = [
  '#ISO\tISO3\tISO-Numeric\tfips\tCountry',
  'US\tUSA\t840\tUS\tUnited States\tWashington\t9629091\t327167434\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\tCA,MX,CU\t',
  'DE\tDEU\t276\tGM\tGermany\tBerlin\t357021\t82927922\tEU\t.de\tEUR\tEuro\t49\t\t\tde\t2921044\tCH,PL\t',
].join('\n')

let next = 100
const place = (over: Partial<GeoNamesPlace>): GeoNamesPlace => ({ id: next++, name: 'Town', ascii: 'Town', alternates: [], lat: 0, lng: 0, feature: 'PPL', country: 'US', admin1: '', population: 0, timezone: '', ...over })

const newYork = place({ id: 5128581, name: 'New York City', lat: 40.71, lng: -74.0, feature: 'PPLA2', admin1: 'NY', population: 8_000_000 })
const brooklyn = place({ name: 'Brooklyn', lat: 40.65, lng: -73.95, feature: 'PPLX', admin1: 'NY', population: 2_500_000 })
const buffalo = place({ name: 'Buffalo', lat: 42.89, lng: -78.88, admin1: 'NY', population: 260_000 })
const upstate = place({ name: 'Rest of the state', lat: 43.0, lng: -76.0, admin1: 'NY', population: 9_000_000 })
const munich = place({ name: 'Munich', lat: 48.14, lng: 11.58, country: 'DE', admin1: '02', population: 1_500_000 })
const hof = place({ name: 'Hof', lat: 50.31, lng: 11.91, country: 'DE', admin1: '02', population: 46_000 })
const berlin = place({ name: 'Berlin', lat: 52.52, lng: 13.41, feature: 'PPLC', country: 'DE', admin1: '16', population: 3_400_000 })
const PLACES = [newYork, brooklyn, buffalo, upstate, munich, hof, berlin]

const NAMES = new Map([
  [5128638, { display: { en: 'New York' }, names: ['New York'] }],
  [5128581, { display: { en: 'New York City' }, names: ['New York City', 'New York'] }],
  [2951839, { display: { de: 'Bayern', en: 'Bavaria' }, names: ['Bayern', 'Bavaria', 'Freistaat Bayern'] }],
])

function build(over: Partial<DivisionInput> = {}): ReturnType<typeof divisionDocuments> {
  const { documents } = placeDocuments(PLACES, new Map(), ['*'], () => 'geonames-global', NAMES)
  const importance = new Map(documents.map(d => [d.id, d.importance]))
  return divisionDocuments({
    countries: parseCountries(COUNTRIES),
    regions: parseDivisions(ADMIN1, 'region'),
    districts: parseDivisions(ADMIN2, 'district'),
    places: PLACES,
    placeDistricts: new Map([[buffalo.id, 'US.NY.029'], [munich.id, 'DE.02.091'], [berlin.id, 'DE.16.00']]),
    importance: p => importance.get(placeId(p.id)) ?? 0,
    sourceFor: c => `geonames-${c.toLowerCase()}`,
    names: NAMES,
    ...over,
  })
}
const find = (name: string): ReturnType<typeof divisionDocuments>['documents'][number] | undefined => build().documents.find(d => d.d_street === name)

describe('countries, regions and districts from GeoNames (#29)', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-divisions-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('reads the three tables, skipping comments and bad lines', () => {
    expect(parseDivisions(ADMIN1, 'region').map(d => [d.code, d.id, d.country])).toEqual([['US.NY', 5128638, 'US'], ['US.WY', 5843591, 'US'], ['DE.02', 2951839, 'DE'], ['DE.16', 2950157, 'DE']])
    expect(parseCountries(COUNTRIES).map((d: Division) => [d.code, d.name, d.id, d.population])).toEqual([['US', 'United States', 6252001, 327167434], ['DE', 'Germany', 2921044, 82927922]])
    const city = ['5110629', 'Buffalo', 'Buffalo', '', '42.88', '-78.87', 'P', 'PPLA2', 'US', '', 'NY', '029', '', '', '261310'].join('\t')
    expect(parsePlaceDistricts(`${city}\nbad line`)).toEqual(new Map([[5110629, 'US.NY.029']]))
  })

  it('writes valid documents with the population, box and middle of the places inside', () => {
    const { documents, counts } = build()
    for (const doc of documents)
      expect([doc.d_street, streetDocumentProblems(doc)]).toEqual([doc.d_street, []])
    expect(counts).toEqual({ country: 2, region: 2, district: 2 })

    const bavaria = find('Bavaria')!
    expect(bavaria).toMatchObject({ kind: 'region', country: 'DE', source: 'geonames-de', bbox: [11.58, 48.14, 11.91, 50.31], id: placeId(2951839), d_region: '' })
    // Its middle lies by Munich, where its people are, not halfway to Hof.
    expect(bavaria.location[0]).toBeLessThan(48.3)
    expect(bavaria.name_alt).toEqual(expect.arrayContaining(['bayern', 'freistaat bayern']))
    expect(find('Erie County')).toMatchObject({ kind: 'district', d_region: 'New York', region: ['new york'] })
    // No populated place lies in Wyoming here, so it has no point.
    expect(find('Wyoming')).toBeUndefined()
    expect(build({ sourceFor: () => undefined }).documents).toEqual([])
  })

  it('leaves out a region that is its city, and ranks one that only shares the name below it', () => {
    expect(build().documents.filter(d => d.name.includes('berlin'))).toEqual([])
    const city = placeDocuments([newYork], new Map(), ['US'], () => 's', NAMES).documents[0]!
    expect(find('New York')!.importance).toBe(city.importance - 1)
    expect(find('United States')!.importance).toBeGreaterThan(city.importance)
  })

  it('counts a numbered arrondissement in its city, and knows a county by its largest city', () => {
    const paris = place({ name: 'Paris', country: 'FR', admin1: '11', population: 2_100_000 })
    const parts = [15, 18, 20].map(n => place({ name: `Paris ${n} Quartier`, country: 'FR', admin1: '11', population: 900_000 }))
    const la = place({ name: 'Los Angeles', admin1: 'CA', population: 3_900_000 })
    const others = place({ name: 'Long Beach', admin1: 'CA', population: 450_000 })
    const rest = place({ name: 'Virginia', admin1: 'CA', population: 10 })
    const more = Array.from({ length: 12 }, (_, i) => place({ name: `Suburb ${i}`, admin1: 'CA', population: 440_000 }))
    const places = [paris, ...parts, la, others, rest, ...more]
    const la037 = [la, others, rest, ...more]
    const { documents } = divisionDocuments({
      countries: [],
      regions: [],
      districts: parseDivisions(['FR.11.75\tParis\tParis\t2968815', 'US.CA.037\tLos Angeles County\tLos Angeles County\t5368381', 'US.CA.999\tWest Virginia County\tWest Virginia County\t9'].join('\n'), 'district'),
      places,
      placeDistricts: new Map<number, string>([...[paris, ...parts].map((p): [number, string] => [p.id, 'FR.11.75']), ...la037.map((p): [number, string] => [p.id, 'US.CA.037'])]),
      importance: p => (p === la ? 500 : 1),
      sourceFor: () => 's',
    })
    expect(documents.map(d => [d.d_street, d.importance])).toEqual([['Los Angeles County', 499]])
    // A small town whose name is only a word of the county's does not hold it down.
    const small = divisionDocuments({ countries: [], regions: [], districts: parseDivisions('US.CA.999\tWest Virginia County\tWest Virginia County\t9', 'district'), places: la037, placeDistricts: new Map(la037.map((p): [number, string] => [p.id, 'US.CA.999'])), importance: () => 1, sourceFor: () => 's' })
    expect(small.documents[0]!.importance).toBeGreaterThan(1)
  })

  it('is found by its own type, with its own kind and id, and never the nearest place to a point', async () => {
    expect(kindsFor(['region', 'country'])).toEqual(['region', 'country'])
    expect(kindsFor(undefined, { poi: true })).toContain('region')
    const id = encodeFeatureId({ kind: 'region', id: placeId(2951839) })
    expect(decodeFeatureId(id)).toEqual({ kind: 'region', id: placeId(2951839) })

    const index = new MemoryStreetIndex()
    await index.createRelease('r1')
    await index.import('r1', build().documents.map(toSearchDocument))
    await index.activate('r1')
    const [hits] = await index.search([{ text: 'bayern', kinds: kindsFor(['region']) }])
    expect(hits!.map(h => [h.document.kind, h.document.display?.locality])).toEqual([['region', 'Bavaria']])
    expect(await index.nearest({ point: { lat: 48.14, lng: 11.58 }, kinds: ['place'], maxMeters: 100_000, limit: 5 })).toEqual([])
  })

  it('answers as a region, district or country, never as a city', () => {
    const answer = (name: string, language?: string): Record<string, unknown> => {
      const doc = toSearchDocument(find(name)!)
      const [result] = formatResults([{ document: doc, id: encodeFeatureId({ kind: doc.kind, id: doc.id }), source: 'geonames', relevance: 1 }], '', language ? { language } : {}).results
      return { text: result!.text, placeType: result!.placeType, type: result!.properties!.type, city: result!.properties!.city, state: result!.properties!.state, bbox: Boolean(result!.bbox) }
    }
    expect(answer('Bavaria')).toEqual({ text: 'Bavaria', placeType: 'region', type: 'region', city: null, state: 'Bavaria', bbox: true })
    expect(answer('Bavaria', 'de')).toMatchObject({ text: 'Bayern', state: 'Bayern' })
    expect(answer('Erie County')).toEqual({ text: 'Erie County, New York', placeType: 'district', type: 'district', city: null, state: 'New York', bbox: true })
    expect(answer('Germany')).toEqual({ text: 'Germany', placeType: 'country', type: 'country', city: null, state: null, bbox: true })
  })

  it('downloads the district names once', async () => {
    let calls = 0
    const get = (async () => { calls++; return new Response(ADMIN2) }) as unknown as typeof fetch
    expect(await downloadAdmin2(dir, get)).toBe(ADMIN2)
    expect(await downloadAdmin2(dir, get)).toBe(ADMIN2)
    expect(calls).toBe(1)
    await expect(downloadAdmin2(join(dir, 'other'), (async () => new Response('', { status: 503 })) as unknown as typeof fetch)).rejects.toThrow('answered 503')
  })
})
