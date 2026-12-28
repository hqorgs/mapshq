import type { ParamOptions } from '../../../app/Search/params'
import { describe, expect, it } from 'bun:test'
import { parseGeoParams } from '../../../app/Search/params'
import { ApiError } from '../../../app/Support/ApiError'

const OPTIONS: ParamOptions = { covered: ['US', 'CA', 'FR', 'DE'], maxCountries: 3, maxLimit: 10, defaultLimit: 5 }

const parse = (query: string, options: Partial<ParamOptions> = {}) => {
  const q = new URLSearchParams(query)
  return parseGeoParams(name => q.get(name), { ...OPTIONS, ...options })
}

function refused(query: string, param: string, options: Partial<ParamOptions> = {}): void {
  let error: unknown
  try {
    parse(query, options)
  }
  catch (e) {
    error = e
  }
  expect(error).toBeInstanceOf(ApiError)
  expect({ code: (error as ApiError).code, param: (error as ApiError).param }).toEqual({ code: 'invalid_parameter', param })
}

describe('request parameters (#57)', () => {
  it('defaults the limit and leaves everything else unset', () => {
    expect(parse('')).toEqual({ limit: 5 })
  })

  it('proximity: lat,lng or the Gazetteer lat and lng pair', () => {
    expect(parse('proximity=38.8977,-77.0365').proximity).toEqual({ lat: 38.8977, lng: -77.0365 })
    expect(parse('lat=38.8977&lng=-77.0365').proximity).toEqual({ lat: 38.8977, lng: -77.0365 })
    // Full IEEE 754 browser/GPS coordinates (13-17 fractional digits) are valid decimals.
    expect(parse('lat=14.554710000000001&lng=121.02440000000001').proximity).toEqual({ lat: 14.554710000000001, lng: 121.02440000000001 })
    expect(parse('proximity=38.897676300000004,-77.03652980000001').proximity).toEqual({ lat: 38.897676300000004, lng: -77.03652980000001 })
    refused('proximity=91,0', 'proximity')
    refused('proximity=1e1,2', 'proximity')
    refused('proximity=1,2,3', 'proximity')
    refused('lat=10', 'lng')
    refused('lng=10', 'lat')
    refused('lat=0&lng=181', 'lng')
    refused('proximity=1,2&lat=1&lng=2', 'proximity')
  })

  it('proximity=ip: the caller\'s city point, or no proximity when it cannot be placed (#157)', () => {
    const at = { lat: 37.4, lng: -122.1 }
    expect(parse('proximity=ip', { callerPoint: () => at }).proximity).toEqual(at)
    expect(parse('proximity=IP', { callerPoint: () => at }).proximity).toEqual(at)
    const unplaced = parse('proximity=ip', { callerPoint: () => null, originVerified: true, ipCountry: 'fr' })
    expect(unplaced.proximity).toBeUndefined()
    // Without a point, the CF-IPCountry bias applies as it does with no proximity at all.
    expect(unplaced.biasCountry).toBe('FR')
    refused('proximity=ip', 'proximity')
    refused('proximity=ip&lat=1&lng=2', 'proximity', { callerPoint: () => at })
  })

  it('bbox: west,south,east,north, antimeridian allowed', () => {
    expect(parse('bbox=-77.1,38.8,-77.0,38.9').bbox).toEqual([-77.1, 38.8, -77.0, 38.9])
    expect(parse('bbox=170,-10,-170,10').bbox).toEqual([170, -10, -170, 10])
    refused('bbox=1,2,3', 'bbox')
    refused('bbox=0,10,1,5', 'bbox')
    refused('bbox=0,0,0,1', 'bbox')
    refused('bbox=0,0,1,95', 'bbox')
  })

  it('countries: any case, upper-cased, capped, covered only', () => {
    expect(parse('countries=us,Ca,US').countries).toEqual(['US', 'CA'])
    refused('countries=us,ca,fr,de', 'countries')
    refused('countries=usa', 'countries')
    refused('countries=gb', 'countries')
    expect(() => parse('countries=gb')).toThrow(/GET \/v1\/attribution lists the covered countries/)
  })

  it('language: a BCP 47 tag, lower-cased', () => {
    expect(parse('language=fr-CA').language).toBe('fr-ca')
    refused('language=french!', 'language')
  })

  it('types: a subset of address, street, place, postcode, and poi where the release serves points of interest (#145)', () => {
    expect(parse('types=street,PLACE,street').types).toEqual(['street', 'place'])
    expect(parse('types=street,PLACE,poi,street', { poi: true }).types).toEqual(['street', 'place', 'poi'])
    refused('types=street,unknown', 'types')
    refused('types=poi', 'types')
  })

  it('categories: known public categories, implying types=poi, only where points of interest are served (#151)', () => {
    const served = { poi: true }
    expect(parse('categories=Pharmacy,coffee,pharmacy', served)).toMatchObject({ categories: ['pharmacy', 'coffee'], types: ['poi'] })
    expect(parse('categories=coffee&types=poi', served)).toMatchObject({ categories: ['coffee'], types: ['poi'] })
    expect(() => parse('categories=dentist', served)).toThrow(/GET \/v1\/categories lists them/)
    refused('categories=dentist', 'categories', served)
    refused('categories=coffee&types=address', 'categories', served)
    refused('categories=coffee&types=poi,street', 'categories', served)
    refused('categories=,', 'categories', served)
    refused(`categories=${['coffee', 'restaurant', 'pharmacy', 'hospital', 'grocery', 'fuel', 'ev_charging', 'hotel', 'bank', 'atm', 'parking'].join(',')}`, 'categories', served)
    refused('categories=coffee', 'categories')
  })

  it('limit: 1 to the maximum', () => {
    expect(parse('limit=10').limit).toBe(10)
    refused('limit=0', 'limit')
    refused('limit=11', 'limit')
    refused('limit=2.5', 'limit')
  })

  it('biases by CF-IPCountry only when verified and nothing more specific was sent', () => {
    expect(parse('', { originVerified: true, ipCountry: 'fr' }).biasCountry).toBe('FR')
    expect(parse('', { originVerified: false, ipCountry: 'FR' }).biasCountry).toBeUndefined()
    expect(parse('', { originVerified: true, ipCountry: 'GB' }).biasCountry).toBeUndefined()
    expect(parse('countries=us', { originVerified: true, ipCountry: 'FR' }).biasCountry).toBeUndefined()
    expect(parse('lat=1&lng=2', { originVerified: true, ipCountry: 'FR' }).biasCountry).toBeUndefined()
  })
})
