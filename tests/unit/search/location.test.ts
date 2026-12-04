import type { GeoParams } from '../../../app/Search/params'
import type { StreetDocument, StreetHypothesis } from '../../../app/Search/StreetIndex'
import { beforeAll, describe, expect, it } from 'bun:test'
import { decodePointId, encodePointId } from '../../../app/Search/FeatureId'
import { formatCoordinate, resolveLocation } from '../../../app/Search/location'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { retrieve } from '../../../app/Search/retrieve'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'

const place = (id: string, name: string, country: string, region: string, lat: number, lng: number): StreetDocument => ({
  id,
  kind: 'place',
  name,
  locality: [name],
  region: [region],
  country,
  location: { lat, lng },
  importance: 1000,
  source: 'geonames',
})

let index: MemoryStreetIndex
let searches: StreetHypothesis[][] = []
const attribution = (sources: readonly string[]): string => sources.length ? `Data: ${sources.join(', ')}` : ''
const params = (extra: Partial<GeoParams> = {}): GeoParams => ({ limit: 5, ...extra })

beforeAll(async () => {
  index = new MemoryStreetIndex()
  await index.createRelease('places')
  await index.import('places', [
    place('9001', 'Paris', 'FR', 'Île-de-France', 48.8566, 2.3522),
    place('9002', 'Berlin', 'DE', 'Berlin', 52.52, 13.405),
    place('9003', 'New York', 'US', 'New York', 40.7128, -74.006),
  ])
  await index.activate('places')
  // Record what reaches the text index: a location query must never.
  const search = index.search.bind(index)
  index.search = async (hypotheses, options) => {
    searches.push(hypotheses)
    return search(hypotheses, options)
  }
})

const deps = () => ({ index, attribution })
const run = (q: string, extra: Partial<GeoParams> = {}, complete = false) =>
  suggest({ q, params: params(extra), complete }, deps(), { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 })

describe('point ids (#150)', () => {
  it('round-trips a point to six decimals, one spelling per point', () => {
    expect(encodePointId({ lat: 48.8584, lng: 2.2945 })).toBe('mhq:point:48.858400,2.294500')
    expect(encodePointId({ lat: -0.0000001, lng: 0 })).toBe('mhq:point:0.000000,0.000000')
    expect(decodePointId('mhq:point:-33.856800,151.215300')).toEqual({ lat: -33.8568, lng: 151.2153 })
    for (const bad of ['mhq:point:48.8584,2.2945', 'mhq:point:-0.000000,0.000000', 'mhq:point:91.000000,0.000000', 'mhq:place:9001', 'mhq:point:1.000000'])
      expect(decodePointId(bad), bad).toBeNull()
  })
})

describe('coordinates and plus codes as input (#150)', () => {
  it('answers a coordinate from the point, named after the nearest place, without a text search', async () => {
    searches = []
    const { body } = await run('48.8584, 2.2945')
    expect(searches).toEqual([])
    const [top, swapped] = body.results
    expect(top!.center).toEqual({ lat: 48.8584, lng: 2.2945 })
    expect(top!.text).toBe('48.85840°N 2.29450°E, Paris, Île-de-France')
    expect(top!.id).toBe('mhq:point:48.858400,2.294500')
    expect(top!.properties).toMatchObject({
      id: 'mhq:point:48.858400,2.294500',
      type: 'coordinate',
      input_kind: 'coordinate',
      plus_code: '8FW4V75V+9R',
      city: 'Paris',
      country_code: 'fr',
      near: 'Paris, Île-de-France',
      source: 'geonames',
    })
    expect(top!.properties!.near_meters as number).toBeGreaterThan(4000)
    expect(top!.relevance).toBe(1)
    expect(top!.bbox).toBeUndefined()
    // The swapped reading (2.29°N 48.86°E, off Somalia) comes second, named after nothing.
    expect(swapped!.center).toEqual({ lat: 2.2945, lng: 48.8584 })
    expect(swapped!.text).toBe('2.29450°N 48.85840°E')
    expect(swapped!.relevance).toBeLessThan(1)
    expect(body.attribution).toBe('Data: geonames')
  })

  it('orders the two readings by proximity, and filters them by country', async () => {
    const byProximity = await run('2.2945, 48.8584', { proximity: { lat: 48.8, lng: 2.3 } })
    expect(byProximity.body.results[0]!.center).toEqual({ lat: 48.8584, lng: 2.2945 })
    const byCountry = await run('2.2945, 48.8584', { countries: ['FR'] })
    expect(byCountry.body.results.map(r => r.center)).toEqual([{ lat: 48.8584, lng: 2.2945 }])
  })

  it('answers degrees, minutes and seconds the same way', async () => {
    const top = (await run('40°42\'46"N 74°0\'22"W')).body.results[0]!
    expect(top.text).toMatch(/^40\.71278°N 74\.00611°W, New York/)
    expect(top.properties!.country_code).toBe('us')
  })

  it('answers a full plus code at the middle of its cell, with the cell as bbox on search', async () => {
    searches = []
    const suggested = (await run('8FW4V75V+8Q')).body.results[0]!
    expect(searches).toEqual([])
    expect(suggested.center).toEqual({ lat: 48.8583125, lng: 2.2944375 })
    expect(suggested.text).toBe('8FW4V75V+8Q, Paris, Île-de-France')
    expect(suggested.properties).toMatchObject({ type: 'plus_code', plus_code: '8FW4V75V+8Q' })
    expect(suggested.bbox).toBeUndefined()
    const searched = (await run('8FW4V75V+8Q', {}, true)).body.results[0]!
    expect(searched.bbox).toEqual([2.294375, 48.85825, 2.2945, 48.858375])
  })

  it('recovers a short plus code near the proximity point, or near the place named after it', async () => {
    const byProximity = (await run('V75V+8Q', { proximity: { lat: 48.86, lng: 2.35 } })).body.results[0]!
    expect(byProximity.properties!.plus_code).toBe('8FW4V75V+8Q')
    expect(byProximity.text).toBe('V75V+8Q, Paris, Île-de-France')

    searches = []
    const byLocality = (await run('V75V+8Q Paris')).body.results[0]!
    expect(byLocality.properties!.plus_code).toBe('8FW4V75V+8Q')
    // The one text search is for the place, never for the code.
    expect(searches).toHaveLength(1)
    expect(searches[0]![0]).toMatchObject({ text: 'paris', kinds: ['place'] })
  })

  it('answers a short code with nothing to recover it against with no results', async () => {
    expect((await run('V75V+8Q')).body.results).toEqual([])
    expect((await run('V75V+8Q Atlantis')).body.results).toEqual([])
  })

  it('leaves address text to the text search', async () => {
    searches = []
    await run('12,5 main st')
    expect(searches.length).toBeGreaterThan(0)
  })

  it('retrieves a point id as the same result', async () => {
    const shown = (await run('48.8584, 2.2945')).body.results[0]!
    const { body } = await retrieve(shown.id!, deps(), { maxInterpolationGapMeters: 300 })
    expect(body.results).toHaveLength(1)
    expect(body.results[0]!.center).toEqual(shown.center)
    expect(body.results[0]!.text).toBe(shown.text)
    expect(body.results[0]!.id).toBe(shown.id)
  })

  it('formats coordinates without a comma, so a typeahead label splits after them', () => {
    expect(formatCoordinate({ lat: -33.8568, lng: -151.2153 })).toBe('33.85680°S 151.21530°W')
    expect(formatCoordinate({ lat: 0, lng: 0 })).toBe('0.00000°N 0.00000°E')
  })

  it('resolveLocation honours limit', async () => {
    const body = await resolveLocation({ kind: 'coordinate', candidates: [{ lat: 1, lng: 2 }, { lat: 2, lng: 1 }] }, params({ limit: 1 }), deps())
    expect(body.results).toHaveLength(1)
  })
})
