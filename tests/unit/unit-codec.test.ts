import type { AddressInput, UnitEntry } from '../../app/Search/tier2/codec'
import { describe, expect, it } from 'bun:test'
import { decodeStreet, encodeStreet, fromDegrees, Tier2FormatError, toAddresses } from '../../app/Search/tier2/codec'
import { canonicalUnitValue, decodeUnitList, encodeUnitList, matchUnit, normalizeUnit } from '../../app/Search/tier2/UnitCodec'

describe('unit normalization and matching (#147)', () => {
  it('normalizes unit designators across launch-country conventions', () => {
    expect(normalizeUnit('apartment 4b')).toBe('Apt 4B')
    expect(normalizeUnit('Apt. 4B')).toBe('Apt 4B')
    expect(normalizeUnit('suite 200')).toBe('Ste 200')
    expect(normalizeUnit('ste. 12a')).toBe('Ste 12A')
    expect(normalizeUnit('# 5')).toBe('#5')
    expect(normalizeUnit('flat 3')).toBe('Flat 3')
    expect(normalizeUnit('boîte 12')).toBe('Bte 12')
    expect(normalizeUnit('wohnung 7')).toBe('Whg 7')
    expect(normalizeUnit('4b')).toBe('4B')
  })

  it('extracts canonical unit values so different designators match the same unit', () => {
    expect(canonicalUnitValue('Apt 4B')).toBe('4b')
    expect(canonicalUnitValue('Apartment 4b')).toBe('4b')
    expect(canonicalUnitValue('#4B')).toBe('4b')
    expect(canonicalUnitValue('4B')).toBe('4b')
    expect(canonicalUnitValue('Boîte 12')).toBe('12')

    const units: UnitEntry[] = [
      { unit: 'Apt 4A', latE6: fromDegrees(40.71281), lngE6: fromDegrees(-74.00601) },
      { unit: 'Apt 4B', latE6: fromDegrees(40.71282), lngE6: fromDegrees(-74.00602) },
      { unit: 'Ste 200', latE6: fromDegrees(40.71285), lngE6: fromDegrees(-74.00605) },
    ]
    expect(matchUnit(units, '4b').exact?.unit).toBe('Apt 4B')
    expect(matchUnit(units, '#4b').exact?.unit).toBe('Apt 4B')
    expect(matchUnit(units, 'Apartment 4B').exact?.unit).toBe('Apt 4B')
    expect(matchUnit(units, '4').exact).toBeUndefined()
    expect(matchUnit(units, '4').prefix.map(u => u.unit)).toEqual(['Apt 4A', 'Apt 4B'])
    expect(matchUnit(units, '').prefix.length).toBe(3)
  })
})

describe('unit list binary codec (#147)', () => {
  it('round-trips unit lists losslessly with per-unit coordinates', () => {
    const baseLat = fromDegrees(40.7128)
    const baseLng = fromDegrees(-74.006)
    const units: UnitEntry[] = [
      { unit: 'Apt 1A', latE6: baseLat, lngE6: baseLng },
      { unit: 'Apt 1B', latE6: baseLat + 12, lngE6: baseLng - 8 },
      { unit: 'Ste 200', latE6: baseLat - 30, lngE6: baseLng + 45 },
      { unit: 'Tür 4', latE6: baseLat + 5, lngE6: baseLng + 3 },
    ]
    for (const isAddress of [true, false]) {
      const blob = encodeUnitList(units, baseLat, baseLng, isAddress)
      const decoded = decodeUnitList(blob, baseLat, baseLng)
      expect(decoded.isAddress).toBe(isAddress)
      expect(decoded.units).toEqual(units)
    }
  })

  it('rejects truncated or trailing unit-list blobs with Tier2FormatError', () => {
    const baseLat = fromDegrees(40.7128)
    const baseLng = fromDegrees(-74.006)
    const blob = encodeUnitList([{ unit: 'Apt 4B', latE6: baseLat, lngE6: baseLng }], baseLat, baseLng)
    expect(() => decodeUnitList(blob.slice(0, blob.length - 1), baseLat, baseLng)).toThrow(Tier2FormatError)
    const extra = new Uint8Array(blob.length + 1)
    extra.set(blob)
    expect(() => decodeUnitList(extra, baseLat, baseLng)).toThrow(Tier2FormatError)
  })

  it('round-trips a full synthetic state with multi-unit buildings and measures compact unit overhead', () => {
    let bytesWithoutUnits = 0
    let bytesWithUnits = 0
    let unitCount = 0

    for (let s = 0; s < 500; s++) {
      const baseAddrs: AddressInput[] = []
      const withUnits: AddressInput[] = []
      const sLat = fromDegrees(37.7 + (s % 25) * 0.01)
      const sLng = fromDegrees(-122.4 + Math.floor(s / 25) * 0.01)
      for (let h = 1; h <= 20; h++) {
        const base: AddressInput = {
          houseNumber: String(h * 10),
          latE6: sLat + h * 150,
          lngE6: sLng + (h % 2) * 100,
          postcode: '94107',
          sourceId: 0,
          placement: 'rooftop',
        }
        baseAddrs.push(base)
        withUnits.push(base)
        if (h % 5 === 0) {
          for (let u = 1; u <= 6; u++) {
            withUnits.push({ ...base, unit: `Apt ${u}B`, latE6: base.latE6 + u, lngE6: base.lngE6 - u })
            unitCount++
          }
        }
      }
      const b0 = encodeStreet(baseAddrs)
      const b1 = encodeStreet(withUnits)
      bytesWithoutUnits += b0.length
      bytesWithUnits += b1.length
      const decoded = toAddresses(decodeStreet(b1).entries)
      expect(decoded.length).toBe(withUnits.length)
    }

    const bytesPerUnit = (bytesWithUnits - bytesWithoutUnits) / unitCount
    expect(unitCount).toBe(12_000)
    // Shared string table + delta coordinates keep per-unit storage well under 8 bytes/unit.
    expect(bytesPerUnit).toBeLessThan(8)
  })
})

describe('strings that start with a byte-order mark', () => {
  // Roseland NJ's Nob Hill Drive: NAD writes its lettered units as `1\uFEFFL`.
  // Decoding with a default TextDecoder dropped the BOM, so the build's round
  // trip check failed on the US address store.
  it('keeps a U+FEFF at the start of a suffix, a unit and a postcode', () => {
    const input: AddressInput[] = [
      { houseNumber: '1\uFEFFL', unit: null, latE6: 40817905, lngE6: -74324791, postcode: '07068', sourceId: 0, placement: 'rooftop' },
      { houseNumber: '1\uFEFFM', unit: null, latE6: 40817863, lngE6: -74324707, postcode: '07068', sourceId: 0, placement: 'rooftop' },
      { houseNumber: '5', unit: '\uFEFFA', latE6: 40817700, lngE6: -74324600, postcode: '\uFEFF07068', sourceId: 0, placement: 'rooftop' },
    ]
    const decoded = toAddresses(decodeStreet(encodeStreet(input)).entries)
    expect(decoded.map(a => [a.houseNumber, a.unit, a.postcode]).sort()).toEqual(input.map(a => [a.houseNumber, a.unit, a.postcode]).sort())
  })

  it('keeps it in a standalone unit list', () => {
    const units: UnitEntry[] = [{ unit: '\uFEFFApt 2', latE6: fromDegrees(40.8), lngE6: fromDegrees(-74.3) }]
    expect(decodeUnitList(encodeUnitList(units, fromDegrees(40.8), fromDegrees(-74.3)), fromDegrees(40.8), fromDegrees(-74.3)).units.map(u => u.unit)).toEqual(['\uFEFFApt 2'])
  })
})
