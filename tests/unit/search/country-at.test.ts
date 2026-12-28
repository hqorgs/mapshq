import { describe, expect, it } from 'bun:test'
import { countriesNear, countryAt } from '../../../app/Search/Query/countryAt'
import { PROFILE_COUNTRIES } from '../../../app/Search/profiles'
import shapes from '../../../resources/data/country-shapes.json'

/** A point well inside every launch country (a capital or main city). */
const POINTS: Record<string, [number, number]> = {
  US: [38.9, -77.04], CA: [45.42, -75.7], MX: [19.43, -99.13], GL: [64.18, -51.72],
  AT: [48.21, 16.37], BE: [50.85, 4.35], CH: [46.95, 7.45], CZ: [50.08, 14.43], DE: [52.52, 13.4],
  DK: [55.68, 12.57], EE: [59.44, 24.75], ES: [40.42, -3.7], FI: [60.17, 24.94], FO: [62.01, -6.77],
  FR: [48.86, 2.35], HR: [45.81, 15.98], IS: [64.15, -21.94], IT: [41.9, 12.5], LI: [47.14, 9.52],
  LT: [54.69, 25.28], LU: [49.61, 6.13], LV: [56.95, 24.1], NL: [52.37, 4.9], NO: [59.91, 10.75],
  PL: [52.23, 21.01], PT: [38.72, -9.14], RS: [44.8, 20.47], SI: [46.05, 14.5], SK: [48.15, 17.11],
  GB: [51.5, -0.12], IE: [53.35, -6.26], SE: [59.33, 18.07], HU: [47.5, 19.04], RO: [44.43, 26.1], GR: [37.98, 23.73],
  BG: [42.7, 23.32], CY: [35.17, 33.36], MT: [35.9, 14.51], PH: [14.5995, 120.9842],
}

describe('countriesNear', () => {
  it('names every country within half a degree of the point, and none for the open sea', () => {
    for (const code of PROFILE_COUNTRIES) {
      const [lat, lng] = POINTS[code]!
      expect([code, countriesNear({ lat, lng }).includes(code)]).toEqual([code, true])
    }
    expect(countriesNear({ lat: 47.56, lng: 7.59 }).sort()).toEqual(['CH', 'DE', 'FR'])
    expect(countriesNear({ lat: 48.86, lng: 2.35 })).toEqual(['FR'])
    expect(countriesNear({ lat: 40, lng: -40 })).toEqual([])
    expect(countriesNear({ lat: Number.NaN, lng: 0 })).toEqual([])
  })
})

describe('countryAt', () => {
  it('bundles a shape for every launch country', () => {
    const codes = new Set(shapes.countries.map(c => c.code))
    for (const code of PROFILE_COUNTRIES)
      expect(codes.has(code)).toBe(true)
  })

  it('finds every launch country from a point inside it', () => {
    for (const code of PROFILE_COUNTRIES) {
      const [lat, lng] = POINTS[code]!
      expect({ code, found: countryAt({ lat, lng }) }).toEqual({ code, found: code })
    }
  })

  it('prefers an enclave or microstate over the country around it', () => {
    expect(countryAt({ lat: 47.14, lng: 9.52 })).toBe('LI')
  })

  it('snaps a point just off a simplified coastline to the nearest country', () => {
    expect(countryAt({ lat: 45.44, lng: 12.33 })).toBe('IT') // Venice lagoon
  })

  it('returns null at sea and for invalid points', () => {
    expect(countryAt({ lat: 40, lng: -40 })).toBeNull()
    expect(countryAt({ lat: Number.NaN, lng: 0 })).toBeNull()
  })

  it('resolves major Philippine cities across Luzon, Visayas and Mindanao to PH (#406)', () => {
    const cities: Array<[string, number, number]> = [
      ['Manila', 14.5995, 120.9842],
      ['Makati', 14.5547, 121.0244],
      ['BGC Taguig', 14.5515, 121.0510],
      ['Quezon City', 14.6760, 121.0437],
      ['Pasig', 14.5764, 121.0851],
      ['Baguio', 16.4023, 120.5960],
      ['Cebu City', 10.3157, 123.8854],
      ['Iloilo City', 10.7202, 122.5621],
      ['Puerto Princesa', 9.7392, 118.7353],
      ['Davao City', 7.1907, 125.4553],
      ['Cagayan de Oro', 8.4542, 124.6319],
    ]
    for (const [city, lat, lng] of cities)
      expect([city, countryAt({ lat, lng })]).toEqual([city, 'PH'])
  })
})
