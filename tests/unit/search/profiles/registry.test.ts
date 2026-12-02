import { describe, expect, it } from 'bun:test'
import { canonicalStreet, canonicalText } from '../../../../app/Search/CountryProfile'
import { PROFILE_COUNTRIES, PROFILES, profileFor } from '../../../../app/Search/profiles'

/**
 * The launch countries (North America and Europe). `config/maps.ts` (#16)
 * will carry this list as `countries`; until it lands the registry is
 * checked against the list written out here.
 */
const LAUNCH = [
  'US', 'CA', 'MX', 'GL',
  'AT', 'BE', 'CH', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FO', 'FR', 'HR', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'NL', 'NO', 'PL', 'PT', 'RS', 'SI', 'SK',
  'GB', 'IE', 'SE', 'HU', 'RO', 'GR',
]

const NUMBER_FIRST = ['US', 'CA', 'GB', 'IE', 'FR', 'LU']

describe('country profile registry', () => {
  it('has exactly one profile per launch country', () => {
    expect([...PROFILE_COUNTRIES].sort()).toEqual([...LAUNCH].sort())
    expect(new Set(PROFILE_COUNTRIES).size).toBe(PROFILE_COUNTRIES.length)
  })

  it('has a test table for every profile', async () => {
    for (const code of PROFILE_COUNTRIES)
      expect(await Bun.file(new URL(`./${code.toLowerCase()}.test.ts`, import.meta.url)).exists()).toBe(true)
  })

  it('looks profiles up by code in any case', () => {
    expect(profileFor('de')?.code).toBe('DE')
    expect(profileFor('DE')?.code).toBe('DE')
    expect(profileFor('BR')).toBeUndefined()
  })

  it('puts the house number first only where that is the convention', () => {
    for (const profile of PROFILES)
      expect(profile.numberPosition).toBe(NUMBER_FIRST.includes(profile.code) ? 'first' : 'last')
  })

  it('gives every profile a postcode pattern, a template and street types', () => {
    for (const profile of PROFILES) {
      expect(profile.template).toContain('{street}')
      expect(profile.template).toContain('{number}')
      expect(profile.streetTypes.size).toBeGreaterThan(0)
      expect(profile.languages.length).toBeGreaterThan(0)
    }
  })

  it('canonicalises idempotently for every form in every profile', () => {
    for (const profile of PROFILES) {
      const forms = [...profile.streetTypes.keys(), ...profile.words.keys(), ...profile.compoundSuffixes.map(s => `haupt${s}`)]
      for (const form of forms) {
        for (const text of [form, `alpha ${form}`, `${form} omega`, `abcd${form}`]) {
          const once = canonicalText(text, profile)
          expect(canonicalText(once, profile)).toBe(once)
        }
      }
    }
  })

  it('maps every abbreviation to the same string on the index and the query side', () => {
    for (const profile of PROFILES) {
      for (const [form, canonical] of profile.streetTypes) {
        const indexed = canonicalStreet(`Alpha ${form}`, profile).name
        expect(canonicalText(`alpha ${canonical}`, profile)).toBe(indexed)
      }
    }
  })
})

describe('compatibility with ts-maps', () => {
  it('agrees with ts-maps US_STREET_ABBREVIATIONS', () => {
    // The table ts-maps' address verifier uses (core-map/services/providers/AddressVerifier.ts).
    const tsMaps: Record<string, string> = {
      avenue: 'ave', boulevard: 'blvd', circle: 'cir', court: 'ct', drive: 'dr', highway: 'hwy', lane: 'ln', parkway: 'pkwy',
      place: 'pl', road: 'rd', street: 'st', terrace: 'ter', way: 'way', north: 'n', east: 'e', south: 's', west: 'w',
    }
    const us = profileFor('US')!
    for (const [word, abbreviation] of Object.entries(tsMaps))
      expect(canonicalText(word, us)).toBe(abbreviation)
  })
})

describe('reference queries from the architecture ADR', () => {
  it('canonicalises the street words of each reference query', () => {
    // House numbers and postcodes are separated by the classifier (#47); these are the remaining words.
    expect(canonicalText('pennsy', profileFor('US')!, { keepLast: true })).toBe('pennsy')
    expect(canonicalText('hauptstr ber', profileFor('DE')!, { keepLast: true })).toBe('haupt str ber')
    expect(canonicalText('downing st', profileFor('GB')!, { keepLast: true })).toBe('downing st')
    expect(canonicalText('rue de', profileFor('FR')!, { keepLast: true })).toBe('rue de')
  })

  it('reaches one German street document from every spelling', () => {
    const de = profileFor('DE')!
    const doc = canonicalStreet('Hauptstraße', de)
    const reachable = [doc.name, ...doc.alt]
    for (const typed of ['hauptstr', 'hauptstrasse', 'haupt str', 'Hauptstr.', 'Haupt Straße'])
      expect(reachable).toContain(canonicalText(typed, de))
    // While typing, the last word stays as typed and prefix-matches a stored spelling.
    for (const partial of ['hauptst', 'hauptstra', 'hauptstras'])
      expect(reachable.some(text => text.startsWith(canonicalText(partial, de, { keepLast: true })))).toBe(true)
  })

  it('keeps the written-out street type in name_alt for prefix matching', () => {
    const doc = canonicalStreet('Downing Street', profileFor('GB')!)
    expect(doc.name).toBe('downing st')
    expect(doc.alt).toContain('downing street')
  })
})
