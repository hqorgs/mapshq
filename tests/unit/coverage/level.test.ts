import { describe, expect, it } from 'bun:test'
import { COVERAGE_LEVEL_RANK, COVERAGE_LEVELS, coverageLevel } from '../../../app/Coverage/level'
import { translatorFor } from '../../../app/Support/i18n'
import { LEVEL_ORDER, LEVELS, levelInfo } from '../../../resources/data/coverage'
import { ensureLocalesLoaded } from '@stacksjs/i18n'

/** A country's coverage level from its build counts (#128). */
describe('coverageLevel (#128)', () => {
  it('is rooftop when most address points sit on the building, interpolated when most come from ranges or parcels', () => {
    expect(coverageLevel('FR', { addressPoints: 100, streets: 10 })).toBe('rooftop')
    expect(coverageLevel('FR', { addressPoints: 100, interpolated: 50, streets: 10 })).toBe('rooftop')
    expect(coverageLevel('FR', { addressPoints: 100, interpolated: 51, streets: 10 })).toBe('interpolated')
  })

  it('falls back to streets, then postcodes, then places', () => {
    expect(coverageLevel('FR', { addressPoints: 0, streets: 3, postcodes: 9, places: 9 })).toBe('street')
    expect(coverageLevel('FR', { addressPoints: 0, streets: 0, postcodes: 9, places: 9 })).toBe('postcode')
    expect(coverageLevel('FR', { addressPoints: 0, streets: 0, places: 9 })).toBe('place')
  })

  it('ranks every level, best first, and the coverage pages describe each one in that order', async () => {
    await ensureLocalesLoaded()
    const ranked = [...COVERAGE_LEVELS].sort((a, b) => COVERAGE_LEVEL_RANK[b] - COVERAGE_LEVEL_RANK[a])
    expect(ranked).toEqual([...COVERAGE_LEVELS])
    expect(LEVEL_ORDER).toEqual([...COVERAGE_LEVELS, 'not_covered'])
    for (const locale of ['en', 'de']) {
      for (const level of LEVEL_ORDER) {
        const info = levelInfo(level, translatorFor(locale))
        expect(info.label).not.toStartWith('coverage.')
        expect(info.description).not.toStartWith('coverage.')
        expect(info.color).toBe(LEVELS[level].color)
      }
    }
  })

  it('never claims more than the coverage matrix gives the country (#323, #385)', () => {
    // Only the houses of businesses.
    expect(coverageLevel('HU', { addressPoints: 114_000, interpolated: 114_000, streets: 39_000, postcodes: 2_000, places: 9 })).toBe('place')
    // Sofia's register says nothing about the rest of Bulgaria, nor eight cities' about Greece.
    expect(coverageLevel('bg', { addressPoints: 162_000, streets: 22_000 })).toBe('place')
    expect(coverageLevel('GR', { addressPoints: 1_335_000, streets: 115_000 })).toBe('street')
    expect(coverageLevel('IE', { addressPoints: 47_000, interpolated: 47_000, streets: 14_000 })).toBe('place')
  })

  it('says so when a build falls short of the matrix, and takes the counts of a country not in it', () => {
    expect(coverageLevel('FR', { addressPoints: 0, streets: 3 })).toBe('street')
    expect(coverageLevel('ZZ', { addressPoints: 100, streets: 10 })).toBe('rooftop')
  })
})
