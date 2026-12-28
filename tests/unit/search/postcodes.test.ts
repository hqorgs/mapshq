import type { PostcodeAddress, PostcodeAddressLookup, PostcodeLookup } from '../../../app/Search/AddressStore'
import type { GeoParams } from '../../../app/Search/params'
import type { StreetDocument } from '../../../app/Search/StreetIndex'
import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { postcodeId } from '../../../app/Data/Postcodes'
import { coarsePostcode } from '../../../app/Data/PostcodePatterns'
import { decodeFeatureId, encodeFeatureId, FeatureIdError } from '../../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { areaPostcodeReadings, areasWithTown, besidePostcode, findAreas, findPostcode, findPostcodeAddresses, findUnitById, postcodeAreaPrefix, postcodeDisplay, readPostcode, unitPostcodeReadings } from '../../../app/Search/postcodes'
import { retrieve } from '../../../app/Search/retrieve'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { ApiError } from '../../../app/Support/ApiError'

function area(country: string, code: string, extra: Partial<StreetDocument> & { lat: number, lng: number, locality: string, region: string, addresses: number }): StreetDocument {
  const { lat, lng, locality, region, addresses, ...rest } = extra
  return {
    id: postcodeId(country, code),
    kind: 'postcode',
    name: code,
    locality: [locality.toLowerCase()],
    region: [region.toLowerCase()],
    postcodes: [code],
    country,
    location: { lat, lng },
    importance: Math.min(1000, addresses),
    display: { street: code.toUpperCase(), locality, region, postcode: code.toUpperCase() },
    bbox: [lng - 0.01, lat - 0.01, lng + 0.01, lat + 0.01],
    addresses,
    source: `reg-${country.toLowerCase()}`,
    ...rest,
  }
}

const DOCS: StreetDocument[] = [
  area('GB', 'sw1a', { lat: 51.502, lng: -0.135, locality: 'London', region: 'England', addresses: 4 }),
  area('GB', 'sw12', { lat: 51.445, lng: -0.148, locality: 'London', region: 'England', addresses: 9 }),
  area('GB', 'ec1a', { lat: 51.517, lng: -0.098, locality: 'London', region: 'England', addresses: 1 }),
  // A small district and a larger one that starts with its code.
  area('GB', 'eh2', { lat: 55.953, lng: -3.196, locality: 'Edinburgh', region: 'Scotland', addresses: 1 }),
  area('GB', 'eh22', { lat: 55.893, lng: -3.068, locality: 'Dalkeith', region: 'Scotland', addresses: 60 }),
  area('FR', '75001', { lat: 48.863, lng: 2.335, locality: 'Paris', region: 'Île-de-France', addresses: 2 }),
  area('FR', '75008', { lat: 48.868, lng: 2.311, locality: 'Paris', region: 'Île-de-France', addresses: 2, display: { street: '75008', locality: 'Paris', region: 'Île-de-France', postcode: '75008', localities: ['Paris', 'Neuilly-sur-Seine'] } }),
  area('US', '20500', { lat: 38.8977, lng: -77.0365, locality: 'Washington', region: 'District of Columbia', addresses: 5 }),
  area('US', '63670', { lat: 37.9814, lng: -90.0418, locality: 'Sainte Genevieve', region: 'Missouri', addresses: 3 }),
  area('PH', '1226', { lat: 14.5547, lng: 121.0244, locality: 'Makati', region: 'Metro Manila', addresses: 4 }),
  area('PH', '6000', { lat: 10.3157, lng: 123.8854, locality: 'Cebu City', region: 'Cebu', addresses: 4 }),
  area('NL', '2511', { lat: 52.0799, lng: 4.3113, locality: 's gravenhage', region: 'Zuid-Holland', addresses: 3, display: { street: '2511', locality: '\'s-Gravenhage', region: 'Zuid-Holland', postcode: '2511' } }),
  {
    id: '777',
    kind: 'street',
    name: 'downing street',
    locality: ['london'],
    region: ['england'],
    postcodes: ['sw1a2aa', 'sw1a'],
    country: 'GB',
    location: { lat: 51.5034, lng: -0.1276 },
    importance: 50,
    display: { street: 'Downing Street', locality: 'London', region: 'England', postcode: 'SW1A 2AA' },
    addresses: 3,
    source: 'reg-gb',
  },
]

const LISTED: PostcodeAddress[] = [
  { streetId: '777', houseNumber: '10', unit: null, latE6: 51_503_400, lngE6: -127_700, placement: 'rooftop', source: 'reg-gb' },
  { streetId: '777', houseNumber: '12', unit: 'Flat 1', latE6: 51_503_600, lngE6: -127_900, placement: 'parcel', source: 'os' },
  // On a street the index does not have (another release): left out.
  { streetId: '999', houseNumber: '1', unit: null, latE6: 51_500_000, lngE6: -127_000, placement: 'rooftop', source: 'reg-gb' },
]
let listedPages: Array<{ limit: number, offset: number }> = []
const listing = (supported: boolean) => async (code: string, country: string, page: { limit: number, offset: number }): Promise<PostcodeAddressLookup> => {
  listedPages.push(page)
  return code === 'SW1A2AA' && country === 'GB'
    ? { status: 'ok', release: 'sample', supported, total: supported ? 7 : 0, addresses: supported ? LISTED : [] }
    : { status: 'ok', release: 'sample', supported, total: 0, addresses: [] }
}

const UNITS: Record<string, Record<string, unknown>> = {
  SW1A2AA: { code: 'SW1A2AA', lat: 51.5035, lon: -0.1278, addresses: 3n, min_lon: -0.1279, min_lat: 51.5034, max_lon: -0.1277, max_lat: 51.5036, locality: 'London', region: 'England', source: 'reg-gb' },
  SW1A1AA: { code: 'SW1A1AA', lat: 51.501, lon: -0.1419, addresses: 1, min_lon: -0.1419, min_lat: 51.501, max_lon: -0.1419, max_lat: 51.501, locality: null, region: null, source: 'reg-gb' },
}

type Lookup = (code: string, country: string) => Promise<PostcodeLookup>
const workingStore: Lookup = async (code, country) => ({
  status: 'ok',
  release: 'sample',
  hit: country === 'GB' && UNITS[code] ? { code, country, shard: 'gb', row: UNITS[code]! } : null,
})
const downStore: Lookup = async () => ({ status: 'unavailable', reason: 'closed' } as PostcodeLookup)

let index: MemoryStreetIndex
const attribution = (sources: readonly string[]): string => sources.length ? `Data: ${sources.join(', ')}` : ''
const CONFIG = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 }

function deps(lookupPostcode: Lookup | null = workingStore): SuggestDeps {
  return {
    index,
    store: lookupPostcode ? { lookupStreets: async () => ({ status: 'ok', release: 'sample', streets: [] }), lookupPostcode } : null,
    attribution,
    release: 'sample',
  }
}
const run = (q: string, extra: Partial<GeoParams> = {}, store: Lookup | null = workingStore) =>
  suggest({ q, params: { limit: 5, ...extra } }, deps(store), CONFIG)

beforeAll(async () => {
  index = new MemoryStreetIndex()
  await index.createRelease('sample')
  await index.import('sample', DOCS)
  await index.activate('sample')
})

describe('reading a postcode (#156)', () => {
  it('reads full codes, areas and prefixed codes however they are written', () => {
    expect(readPostcode('gb', 'SW1A 2AA')).toEqual({ country: 'GB', code: 'sw1a2aa', area: 'sw1a', unit: true })
    expect(readPostcode('GB', 'sw1a-2aa')).toEqual({ country: 'GB', code: 'sw1a2aa', area: 'sw1a', unit: true })
    expect(readPostcode('GB', 'SW1A')).toEqual({ country: 'GB', code: 'sw1a', area: 'sw1a', unit: false })
    expect(readPostcode('CA', 'K1A')).toEqual({ country: 'CA', code: 'k1a', area: 'k1a', unit: false })
    expect(readPostcode('NL', 'NL-1012 AB')).toEqual({ country: 'NL', code: '1012ab', area: '1012', unit: true })
    expect(readPostcode('NL', '1012')).toEqual({ country: 'NL', code: '1012', area: '1012', unit: false })
    expect(readPostcode('FR', 'F-75001')).toEqual({ country: 'FR', code: '75001', area: '75001', unit: false })
    expect(readPostcode('LU', 'L-1009')).toEqual({ country: 'LU', code: '1009', area: '1009', unit: false })
  })

  it('answers a US ZIP+4 at its ZIP, in lookups and on street documents alike', () => {
    expect(readPostcode('US', '20500-0003')).toEqual({ country: 'US', code: '205000003', area: '20500', unit: false })
    expect(coarsePostcode('US', '20500-0003')).toBe('20500')
    expect(coarsePostcode('US', '20500')).toBe('20500')
    expect(coarsePostcode('GB', 'SW1A 2AA')).toBe('sw1a')
  })

  it('refuses what is not a postcode of the country, and countries without postcodes', () => {
    expect(readPostcode('GB', '75008')).toBeNull()
    expect(readPostcode('FR', '7500')).toBeNull()
    expect(readPostcode('GB', 'SW1A 2A')).toBeNull()
    expect(readPostcode('ZZ', '12345')).toBeNull()
    expect(readPostcode('GB', '')).toBeNull()
  })

  it('formats full codes and upper-cases areas', () => {
    expect(postcodeDisplay('GB', 'sw1a2aa')).toBe('SW1A 2AA')
    expect(postcodeDisplay('GB', 'sw1a')).toBe('SW1A')
    expect(postcodeDisplay('NL', '1012ab')).toBe('1012 AB')
    expect(postcodeDisplay('US', '205000003')).toBe('20500-0003')
  })

  it('finds unit readings only in countries with unit postcodes, within the countries asked', () => {
    expect(unitPostcodeReadings('SW1A 2AA').map(r => r.country)).toEqual(['GB'])
    expect(unitPostcodeReadings('SW1A 2AA', ['fr'])).toEqual([])
    expect(unitPostcodeReadings('75008')).toEqual([])
    expect(unitPostcodeReadings('1012AB').map(r => r.country)).toEqual(['NL'])
  })
})

describe('the area being typed (types=postcode)', () => {
  it('takes the area part of a unit postcode', () => {
    expect(postcodeAreaPrefix('GB', 'SW1A 2')).toBe('sw1a')
    expect(postcodeAreaPrefix('GB', 'SW1A 2AA')).toBe('sw1a')
    expect(postcodeAreaPrefix('GB', 'SW1A2')).toBe('sw1a')
    expect(postcodeAreaPrefix('GB', 'SW1')).toBe('sw1')
    expect(postcodeAreaPrefix('GB', 'sw12')).toBe('sw12')
    expect(postcodeAreaPrefix('NL', '1012 a')).toBe('1012')
    expect(postcodeAreaPrefix('CA', 'K1A 0')).toBe('k1a')
  })

  it('takes the code so far where postcodes are areas, without the country prefix', () => {
    expect(postcodeAreaPrefix('FR', '750')).toBe('750')
    expect(postcodeAreaPrefix('FR', 'F-75')).toBe('75')
    expect(postcodeAreaPrefix('LU', 'L-10')).toBe('10')
  })

  it('is empty when the text could not start a postcode of the country', () => {
    expect(postcodeAreaPrefix('FR', 'rue')).toBe('')
    expect(postcodeAreaPrefix('GB', '123')).toBe('')
    expect(postcodeAreaPrefix('ZZ', '123')).toBe('')
    expect(postcodeAreaPrefix('GB', '')).toBe('')
  })
})

describe('postcode ids', () => {
  it('round-trips an area id and a unit id', () => {
    const areaId = postcodeId('GB', 'sw1a')
    expect(decodeFeatureId(encodeFeatureId({ kind: 'postcode', id: areaId }))).toEqual({ kind: 'postcode', id: areaId })
    const unitId = encodeFeatureId({ kind: 'postcode', id: areaId, postcode: 'SW1A2AA' })
    expect(unitId).toBe(`mhq:postcode:${areaId}:SW1A2AA`)
    expect(decodeFeatureId(unitId)).toEqual({ kind: 'postcode', id: areaId, postcode: 'SW1A2AA' })
  })

  it('refuses a unit on anything but a postcode, and a malformed unit', () => {
    const areaId = postcodeId('GB', 'sw1a')
    expect(() => encodeFeatureId({ kind: 'street', id: areaId, postcode: 'SW1A2AA' })).toThrow(FeatureIdError)
    expect(() => encodeFeatureId({ kind: 'postcode', id: areaId, postcode: 'sw1a 2aa' })).toThrow(FeatureIdError)
    expect(() => decodeFeatureId(`mhq:postcode:${areaId}:sw1a2aa`)).toThrow(FeatureIdError)
    expect(() => decodeFeatureId(`mhq:street:${areaId}:SW1A2AA`)).toThrow(FeatureIdError)
  })
})

describe('finding a postcode', () => {
  it('answers an area from its Tier 1 document, with every locality it spans', async () => {
    const record = (await findPostcode(readPostcode('FR', '75008')!, deps(null)))!
    expect(record).toMatchObject({ country: 'FR', level: 'area', postcode: '75008', area: '75008', addresses: 2, localities: ['Paris', 'Neuilly-sur-Seine'], region: 'Île-de-France', source: 'reg-fr' })
    expect(record.id).toBe(encodeFeatureId({ kind: 'postcode', id: postcodeId('FR', '75008') }))
    expect(record.center).toEqual({ lat: 48.868, lng: 2.311 })
    expect(await findPostcode(readPostcode('FR', '75020')!, deps(null))).toBeNull()
  })

  it('answers a ZIP+4 from its ZIP', async () => {
    const record = (await findPostcode(readPostcode('US', '20500-0003')!, deps(null)))!
    expect(record).toMatchObject({ level: 'area', postcode: '20500', area: '20500' })
  })

  it('answers a unit from the address store, under its area', async () => {
    const record = (await findPostcode(readPostcode('GB', 'sw1a2aa')!, deps()))!
    expect(record).toMatchObject({ country: 'GB', level: 'unit', postcode: 'SW1A 2AA', area: 'SW1A', addresses: 3, localities: ['London'], region: 'England', source: 'reg-gb' })
    expect(record.center).toEqual({ lat: 51.5035, lng: -0.1278 })
    expect(record.bbox).toEqual([-0.1279, 51.5034, -0.1277, 51.5036])
    expect(record.id).toBe(`mhq:postcode:${postcodeId('GB', 'sw1a')}:SW1A2AA`)
  })

  it('fills a unit\'s missing locality and region from its area', async () => {
    const record = (await findPostcode(readPostcode('GB', 'SW1A 1AA')!, deps()))!
    expect(record).toMatchObject({ localities: ['London'], region: 'England' })
  })

  it('is null for a unit the data does not have, and unavailable when the store cannot answer', async () => {
    expect(await findPostcode(readPostcode('GB', 'EC1A 1BB')!, deps())).toBeNull()
    for (const store of [null, downStore]) {
      const error = await findPostcode(readPostcode('GB', 'SW1A 2AA')!, deps(store)).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).code).toBe('unavailable')
    }
  })

  it('finds a unit by its id only under the area it belongs to', async () => {
    const sw1a = postcodeId('GB', 'sw1a')
    expect((await findUnitById(sw1a, 'SW1A2AA', deps()))?.postcode).toBe('SW1A 2AA')
    expect(await findUnitById(postcodeId('GB', 'ec1a'), 'SW1A2AA', deps())).toBeNull()
    expect(await findUnitById(postcodeId('FR', '75008'), 'SW1A2AA', deps())).toBeNull()
    expect(await findUnitById('1', 'SW1A2AA', deps())).toBeNull()
  })
})

describe('postcodes in suggest and retrieve', () => {
  it('puts a full unit postcode first', async () => {
    const { body, degraded } = await run('SW1A 2AA')
    expect(degraded).toBe(false)
    const top = body.results[0]!
    expect(top.id).toBe(`mhq:postcode:${postcodeId('GB', 'sw1a')}:SW1A2AA`)
    expect(top.properties).toMatchObject({ type: 'postcode', postcode: 'SW1A 2AA', city: 'London', country_code: 'gb', accuracy: 'centroid' })
    expect(top.center).toEqual({ lat: 51.5035, lng: -0.1278 })
  })

  it('puts a whole area code first, above larger areas it is the start of, and lists it once (#26)', async () => {
    const { body } = await run('EH2')
    const codes = body.results.map(r => r.properties?.postcode)
    expect(codes[0]).toBe('EH2')
    expect(codes.filter(c => c === 'EH2')).toHaveLength(1)
    expect(codes).toContain('EH22')
    expect(body.results[0]!.id).toBe(encodeFeatureId({ kind: 'postcode', id: postcodeId('GB', 'eh2') }))
    expect(areaPostcodeReadings('EH2').map(r => [r.country, r.code])).toEqual([['GB', 'eh2']])
    // Digits may be the start of a house number: only five of them, or where the number comes after the street, in a country asked for.
    expect(areaPostcodeReadings('1012', ['NL']).map(r => r.code)).toEqual(['1012'])
    expect(areaPostcodeReadings('90210', ['US']).map(r => r.code)).toEqual(['90210'])
    expect(areaPostcodeReadings('6000', ['PH'])).toEqual([])
    expect(areaPostcodeReadings('10115')).toEqual([])
    // A full unit is not an area reading, and the countries asked rule others out.
    expect(areaPostcodeReadings('SW1A 2AA')).toEqual([])
    expect(areaPostcodeReadings('EH2', ['FR'])).toEqual([])
    // The letters of another script are letters too: these name a street.
    for (const [country, q] of [['GR', 'Μενελάου, 185 43 Πειραιάς'], ['GR', 'Μενελάου 18543'], ['CY', 'Λήδρας, 1011 Λευκωσία'], ['BG', 'Улица Мелник, 2820 Сандански'], ['RS', 'Кнеза Милоша, 11000'], ['CZ', 'Úžlabí, 100 00']] as const)
      expect({ q, areas: areaPostcodeReadings(q, [country]) }).toEqual({ q, areas: [] })
    expect(['185 43', 'GR-18543', 'Τ.Κ. 185 43', 'ΤΚ 18543'].map(q => areaPostcodeReadings(q, ['GR']).map(r => r.code))).toEqual([['18543'], ['18543'], ['18543'], ['18543']])
  })

  it('puts the area of a postcode and its town first, and the town where the index has no such area (#288)', async () => {
    const first = async (q: string, params: Parameters<typeof run>[1] = {}) => (await run(q, params)).body.results.map(r => r.text)[0]
    for (const q of ['75008', '75008 paris', '75008 par', 'paris 75008', '75008 neuilly sur seine', '75008 paris ile de france'])
      expect([q, await first(q, { countries: ['FR'] })]).toEqual([q, '75008 Paris'])
    expect(await first('20500 washington dc')).toBe('Washington, District of Columbia 20500')
    // Not a town of that postcode: what is typed may be a street.
    const areas = async (q: string, complete = false) => (await findAreas([], areasWithTown(q, ['FR']), deps().index, complete)).map(area => area.postcode)
    expect(await areas('75008 par')).toEqual(['75008'])
    expect(await areas('75008 par', true)).toEqual([])
    for (const q of ['75008 rue de paris', '75008 lyon', '75008 pa', '75009 paris'])
      expect([q, await areas(q)]).toEqual([q, []])
    expect(besidePostcode('111 20 stockholm', '11120')).toBe('stockholm')
    expect(besidePostcode('stockholm 111 20', '11120')).toBe('stockholm')
    expect(besidePostcode('11120', '11120')).toBeUndefined()
    // Shortened town words and register aliases still match the postcode area (#288, #406, #411).
    expect((await findAreas([], areasWithTown('63670 ste genevieve', ['US']), deps().index, true)).map(a => a.postcode)).toEqual(['63670'])
    expect((await findAreas([], areasWithTown('63670 ste genevieve mo', ['US']), deps().index, true)).map(a => a.postcode)).toEqual(['63670'])
    expect((await findAreas([], areasWithTown('1226 makati city', ['PH']), deps().index, true)).map(a => a.postcode)).toEqual(['1226'])
    expect((await findAreas([], areasWithTown('1226 makati city ncr', ['PH']), deps().index, true)).map(a => a.postcode)).toEqual(['1226'])
    expect((await findAreas([], areasWithTown('6000 cebu', ['PH']), deps().index, true)).map(a => a.postcode)).toEqual(['6000'])
    expect((await findAreas([], areasWithTown('2511 den haag', ['NL']), deps().index, true)).map(a => a.postcode)).toEqual(['2511'])
  })

  it('leaves the unit out when types or countries rule it out', async () => {
    expect((await run('SW1A 2AA', { countries: ['FR'] })).body.results.some(r => r.id?.endsWith(':SW1A2AA'))).toBe(false)
    expect((await run('SW1A 2AA', { types: ['street'] })).body.results.some(r => r.id?.endsWith(':SW1A2AA'))).toBe(false)
  })

  it('still answers, degraded, when the store cannot look a unit up', async () => {
    const { body, degraded } = await run('SW1A 2AA', {}, downStore)
    expect(degraded).toBe(true)
    expect(body.results.some(r => r.id?.endsWith(':SW1A2AA'))).toBe(false)
  })

  it('types=postcode: the area of a unit being typed', async () => {
    const { body } = await run('SW1A 2', { types: ['postcode'] })
    expect(body.results.map(r => r.properties?.postcode)).toEqual(['SW1A'])
    expect(body.results[0]!.id).toBe(encodeFeatureId({ kind: 'postcode', id: postcodeId('GB', 'sw1a') }))
  })

  it('types=postcode: areas by prefix, an exact area first, the unit before them', async () => {
    expect((await run('SW1', { types: ['postcode'], countries: ['GB'] })).body.results.map(r => r.properties?.postcode).sort()).toEqual(['SW12', 'SW1A'])
    expect((await run('750', { types: ['postcode'], countries: ['FR'] })).body.results.map(r => r.properties?.postcode).sort()).toEqual(['75001', '75008'])
    expect((await run('75008', { types: ['postcode'] })).body.results[0]!.properties?.postcode).toBe('75008')
    const withUnit = (await run('SW1A 2AA', { types: ['postcode'] })).body.results
    expect(withUnit.map(r => r.properties?.postcode)).toEqual(['SW1A 2AA', 'SW1A'])
  })

  it('types=postcode: nothing for text that is no postcode, and limit holds', async () => {
    expect((await run('rue de rivoli', { types: ['postcode'] })).body.results).toEqual([])
    expect((await run('SW1', { types: ['postcode'], countries: ['GB'], limit: 1 })).body.results).toHaveLength(1)
  })

  it('retrieves a unit id, and refuses one the data does not have', async () => {
    const id = `mhq:postcode:${postcodeId('GB', 'sw1a')}:SW1A2AA`
    const { body } = await retrieve(id, deps(), { maxInterpolationGapMeters: 100 })
    expect(body.results).toHaveLength(1)
    expect(body.results[0]).toMatchObject({ id, center: { lat: 51.5035, lng: -0.1278 }, properties: { type: 'postcode', postcode: 'SW1A 2AA' } })
    const missing = await retrieve(`mhq:postcode:${postcodeId('GB', 'ec1a')}:EC1A1BB`, deps(), { maxInterpolationGapMeters: 100 }).catch((e: unknown) => e)
    expect((missing as ApiError).code).toBe('not_found')
  })

  it('retrieves an area id as a postcode result', async () => {
    const id = encodeFeatureId({ kind: 'postcode', id: postcodeId('FR', '75008') })
    const { body } = await retrieve(id, deps(null), { maxInterpolationGapMeters: 100 })
    expect(body.results[0]).toMatchObject({ id, properties: { type: 'postcode', postcode: '75008', city: 'Paris' } })
  })
})

describe('the addresses on a unit postcode (include=addresses)', () => {
  const withList = (lookupPostcodeAddresses: ReturnType<typeof listing> | null) => ({
    index,
    store: { lookupPostcode: workingStore, ...(lookupPostcodeAddresses ? { lookupPostcodeAddresses } : {}) },
  })

  it('answers a page of results with address ids, the store\'s points and the postcode', async () => {
    listedPages = []
    const record = (await findPostcode(readPostcode('GB', 'SW1A 2AA')!, deps()))!
    const page = (await findPostcodeAddresses(record, withList(listing(true)), { limit: 3, offset: 4 }))!
    expect(listedPages).toEqual([{ limit: 3, offset: 4 }])
    expect(page).toMatchObject({ total: 7, offset: 4, limit: 3 })
    expect(page.results.map(r => r.id)).toEqual(['mhq:address:777:10', 'mhq:address:777:12:Flat%201'])
    expect(page.results[0]).toMatchObject({ center: { lat: 51.5034, lng: -0.1277 }, properties: { house_number: '10', street: 'Downing Street', postcode: 'SW1A 2AA', confidence: 'rooftop', accuracy: 'rooftop', source: 'reg-gb' } })
    expect(page.results[1]!.properties).toMatchObject({ unit: 'Flat 1', confidence: 'interpolated', accuracy: 'parcel', source: 'os' })
  })

  it('is null for an area or where the data keeps no lists, and unavailable without the store', async () => {
    const area = (await findPostcode(readPostcode('GB', 'SW1A')!, deps()))!
    expect(await findPostcodeAddresses(area, withList(listing(true)), { limit: 3, offset: 0 })).toBeNull()
    const unit = (await findPostcode(readPostcode('GB', 'SW1A 2AA')!, deps()))!
    expect(await findPostcodeAddresses(unit, withList(listing(false)), { limit: 3, offset: 0 })).toBeNull()
    const error = await findPostcodeAddresses(unit, withList(null), { limit: 3, offset: 0 }).catch((e: unknown) => e)
    expect((error as ApiError).code).toBe('unavailable')
    const down = await findPostcodeAddresses(unit, { index, store: { lookupPostcodeAddresses: async () => ({ status: 'unavailable', reason: 'timeout' }) } }, { limit: 3, offset: 0 }).catch((e: unknown) => e)
    expect((down as ApiError).code).toBe('unavailable')
  })
})
