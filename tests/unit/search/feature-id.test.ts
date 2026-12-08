import type { FeatureRef } from '../../../app/Search/FeatureId'
import { describe, expect, it } from 'bun:test'
import { decodeFeatureId, encodeFeatureId, FeatureIdError } from '../../../app/Search/FeatureId'

describe('feature ids (#58)', () => {
  it('matches the ADR 0004 example', () => {
    expect(encodeFeatureId({ kind: 'address', id: '1234567890123456789', number: '1600' })).toBe('mhq:address:1234567890123456789:1600')
    expect(encodeFeatureId({ kind: 'street', id: '1234567890123456789' })).toBe('mhq:street:1234567890123456789')
  })

  it('round-trips every kind, and numbers and units with spaces, slashes and colons', () => {
    const refs: FeatureRef[] = [
      { kind: 'street', id: '0' },
      { kind: 'place', id: '18446744073709551615' },
      { kind: 'postcode', id: '42' },
      { kind: 'poi', id: '99' },
      { kind: 'address', id: '7', number: '12 bis' },
      { kind: 'address', id: '7', number: '12/3', unit: 'Apt 4:B' },
      { kind: 'address', id: '7', number: 'Hauptstraße 1½' },
    ]
    for (const ref of refs) {
      const id = encodeFeatureId(ref)
      expect(id).toMatch(/^mhq:[a-z]+:\d+(?::[\w.~%-]+){0,2}$/)
      expect(decodeFeatureId(id)).toEqual(ref)
    }
  })

  it('refuses anything this version did not produce', () => {
    for (const bad of ['', 'abc', 'mhq2:street:1', 'mhq:venue:1', 'mhq:poi:1:2', 'mhq:street:01', 'mhq:street:18446744073709551616', 'mhq:street:1:2', 'mhq:address:1', 'mhq:address:1:', 'mhq:address:1:%E0%A4%A', 'mhq:address:1:12:a:b', 'mhq:address:1:12%20bis:'])
      expect(() => decodeFeatureId(bad), bad).toThrow(FeatureIdError)
    // A second spelling of the same feature is refused, so each feature has one id.
    expect(() => decodeFeatureId('mhq:address:1:12%2Fa')).not.toThrow()
    expect(() => decodeFeatureId('mhq:address:1:12%2fa')).toThrow(FeatureIdError)
    expect(() => encodeFeatureId({ kind: 'street', id: '1', number: '2' })).toThrow(FeatureIdError)
  })
})
