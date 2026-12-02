import type { AddressParts } from '../../../../app/Search/CountryProfile'
import { describe, expect, it } from 'bun:test'
import { formatPostcode, isPartialPostcode, isPostcode } from '../../../../app/Data/PostcodePatterns'
import { canonicalStreet, canonicalText, formatAddress } from '../../../../app/Search/CountryProfile'
import { profileFor } from '../../../../app/Search/profiles'

export interface ProfileTable {
  /** Street names as written, and their canonical (indexed) form. */
  streets: Array<[string, string]>
  /** Query-side spellings that must reach the same canonical form as the index side. */
  queries?: Array<[string, string]>
  /** Valid postcodes, as written, with their display form. */
  postcodes: Array<[string, string]>
  /** Strings that are not complete postcodes of the country. */
  notPostcodes: string[]
  /** Prefixes of a postcode being typed. */
  partialPostcodes?: string[]
  /** Structured addresses and the display line. */
  formats: Array<[AddressParts, string]>
}

/** Run one country's table. Every country must supply at least twenty rows. */
export function profileTable(code: string, table: ProfileTable): void {
  const profile = profileFor(code)!

  describe(`${code} profile`, () => {
    it('exists', () => {
      expect(profile).toBeDefined()
      expect(profile.code).toBe(code)
    })

    it('has at least twenty real-format examples', () => {
      const rows = table.streets.length + (table.queries?.length ?? 0) + table.postcodes.length
        + table.notPostcodes.length + (table.partialPostcodes?.length ?? 0) + table.formats.length
      expect(rows).toBeGreaterThanOrEqual(20)
    })

    it.each(table.streets)('canonicalises street %p', (raw, canonical) => {
      expect(canonicalStreet(raw, profile).name).toBe(canonical)
      // The index side and the query side agree, and a second pass changes nothing.
      expect(canonicalText(raw, profile)).toBe(canonical)
      expect(canonicalText(canonical, profile)).toBe(canonical)
    })

    if (table.queries?.length) {
      it.each(table.queries)('reads query spelling %p as the indexed form', (query, canonical) => {
        expect(canonicalText(query, profile)).toBe(canonical)
      })
    }

    it.each(table.postcodes)('accepts postcode %p', (raw, display) => {
      expect(isPostcode(code, raw)).toBe(true)
      expect(formatPostcode(code, raw)).toBe(display)
    })

    it('accepts its own example postcode', () => {
      expect(isPostcode(code, profile.postcode.example)).toBe(true)
      expect(formatPostcode(code, profile.postcode.example)).toBe(profile.postcode.example)
    })

    it.each(table.notPostcodes)('rejects postcode %p', (raw) => {
      expect(isPostcode(code, raw)).toBe(false)
    })

    if (table.partialPostcodes?.length) {
      it.each(table.partialPostcodes)('accepts partial postcode %p', (raw) => {
        expect(isPartialPostcode(code, raw)).toBe(true)
      })
    }

    it.each(table.formats)('formats %p', (parts, line) => {
      expect(formatAddress(parts, profile)).toBe(line)
    })
  })
}
