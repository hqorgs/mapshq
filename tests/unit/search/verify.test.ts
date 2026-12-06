import type { MapsHqResult } from '../../../app/Search/types'
import type { VerifyAddressInput } from '../../../app/Search/verify'
import { describe, expect, it } from 'bun:test'
import { verifyConflict } from '../../../app/Search/verify'

/**
 * `POST /v1/verify` must not answer with a different address than the one it
 * was given: a candidate the input contradicts is never the result, however
 * well it ranked.
 */

function candidate(properties: Record<string, unknown>): MapsHqResult {
  return { id: 'x', text: 'x', place_name: 'x', center: { lat: 0, lng: 0 }, relevance: 1, properties } as unknown as MapsHqResult
}

const whiteHouse: VerifyAddressInput = { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' }
const match = { housenumber: '1600', street: 'Pennsylvania Avenue Northwest', city: 'Washington', postcode: '20500', country_code: 'us' }

describe('verifyConflict', () => {
  it('accepts the same address, however its street type and direction are written', () => {
    expect(verifyConflict(candidate(match), whiteHouse)).toBeNull()
    expect(verifyConflict(candidate({ ...match, street: 'Pennsylvania Ave NW' }), whiteHouse)).toBeNull()
  })

  it('accepts a typo in the street and a wrong postcode or a wrong city, which is what verifying corrects', () => {
    expect(verifyConflict(candidate(match), { ...whiteHouse, line: '1600 Pensylvania Ave NW' })).toBeNull()
    expect(verifyConflict(candidate(match), { ...whiteHouse, postalCode: '20501' })).toBeNull()
    expect(verifyConflict(candidate(match), { ...whiteHouse, city: 'Washingtn DC' })).toBeNull()
  })

  it('accepts a street-level answer when the store has no such number', () => {
    expect(verifyConflict(candidate({ ...match, housenumber: undefined }), whiteHouse)).toBeNull()
  })

  it('refuses another house number on the same street', () => {
    expect(verifyConflict(candidate({ ...match, housenumber: '1601' }), whiteHouse)).toBe('house-number')
    expect(verifyConflict(candidate({ ...match, housenumber: '12', street: 'Hauptstraße', city: 'Berlin', postcode: '10115', country_code: 'de' }), { line: 'Hauptstraße 12a', city: 'Berlin', postalCode: '10115', country: 'DE' })).toBe('house-number')
  })

  it('refuses another street, a place that is not a street, and another country', () => {
    expect(verifyConflict(candidate({ ...match, street: 'Constitution Avenue Northwest' }), whiteHouse)).toBe('street')
    expect(verifyConflict(candidate({ ...match, street: undefined }), whiteHouse)).toBe('not-a-street')
    expect(verifyConflict(candidate({ ...match, country_code: 'ca' }), whiteHouse)).toBe('country')
  })

  it('refuses an address whose postcode and city both disagree', () => {
    expect(verifyConflict(candidate({ ...match, city: 'Philadelphia', postcode: '19106' }), whiteHouse)).toBe('locality')
  })
})
