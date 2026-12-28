import { describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { SHARDS } from '../../../../app/Data/Clustering'
import { canonicalStreet, canonicalText, nameForms, placeNameForms, withoutShortEndings } from '../../../../app/Search/CountryProfile'
import { PROFILE_COUNTRIES, PROFILES, profileFor } from '../../../../app/Search/profiles'
import { OPENING_PAIRS } from '../../../../app/Search/profiles/languages'

/** The launch countries (North America and Europe), from `config.mapshq.countries` (#16). */
const LAUNCH = config.mapshq.countries

const NUMBER_FIRST = ['US', 'CA', 'GB', 'IE', 'FR', 'LU', 'MT', 'PH']

describe('the spellings of a town\'s name (#266)', () => {
  const us = profileFor('US')

  it('reads St as Saint and Dr as Doctor, never as a street type', () => {
    expect(placeNameForms('St Charles', us)).toEqual(['st charles', 'saint charles'])
    expect(placeNameForms('Port St Lucie', us)).toEqual(['port st lucie', 'port saint lucie'])
    expect(placeNameForms('Dr Phillips', us)).toEqual(['dr phillips', 'doctor phillips'])
    expect(placeNameForms('Sainte Genevieve', us)).toEqual(['sainte genevieve', 'ste genevieve'])
    expect(placeNameForms('Ste. Genevieve', us)).toEqual(['ste genevieve', 'sainte genevieve'])
    expect(placeNameForms('Sault Ste. Marie', us)).toEqual(['sault ste marie', 'sault sainte marie'])
  })

  it('leads with the form a search asks for, however the town is written', () => {
    expect(placeNameForms('Saint Charles', us)).toEqual(['st charles', 'saint charles'])
    expect(placeNameForms('Saint-Étienne', profileFor('FR'))[0]).toBe('st etienne')
  })

  it('leaves every other name, and a street type that ends one, as they were', () => {
    for (const name of ['Boston', 'Park City', 'Mountain View', 'Chester-le-Street', 'High St'])
      expect(placeNameForms(name, us)).toEqual(nameForms(name, us))
    expect(placeNameForms('', us)).toEqual([])
    expect(placeNameForms('Köln', undefined)).toEqual(nameForms('Köln', undefined))
  })
})

describe('country profile registry', () => {
  it('has exactly one profile per launch country', () => {
    expect([...PROFILE_COUNTRIES].sort()).toEqual([...LAUNCH].sort())
    expect(new Set(PROFILE_COUNTRIES).size).toBe(PROFILE_COUNTRIES.length)
  })

  it('covers every country the pipeline has a shard for (#244)', () => {
    expect([...LAUNCH].sort()).toEqual(Object.values(SHARDS).flat().sort())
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
        const named = (type: string): string => OPENING_PAIRS.has(form) ? `${type} alpha` : `alpha ${type}`
        expect(canonicalText(named(canonical), profile)).toBe(canonicalStreet(named(form), profile).name)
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

  it('lists a US street under its official short ending written out, and leaves other words alone (#301)', () => {
    const us = profileFor('US')!
    expect(canonicalStreet('Manchester Xing', us)).toEqual({ name: 'manchester xing', alt: ['manchester crossing'] })
    expect(canonicalStreet('Regency Rdg', us).alt).toContain('regency ridge')
    // First in a name it is another word: Crst is no crest there, and Point Pleasant is `Pt`.
    expect(canonicalStreet('Pt Pleasant Road', us).alt).not.toContain('point pleasant rd')
    for (const name of ['Joan of Arc', 'W Fry Boulevard', 'La Via Drive', 'Ave Sta Maria', 'Old KY 80'])
      expect([name, canonicalStreet(name, us).alt.filter(alt => /arcade|ferry|viaduct|station|key/.test(alt))]).toEqual([name, []])
    expect(profileFor('GB')!.shortEndings.size).toBe(0)
  })

  it('lists a US street under the usual form of a short type only its county uses (#349)', () => {
    const us = profileFor('US')!
    const forms = (street: string) => {
      const { name, alt } = canonicalStreet(street, us)
      return [name, ...alt]
    }
    for (const [registered, usual] of [['Mission Bl', 'Mission Blvd'], ['Indian Oak Lp', 'Indian Oak Loop'], ['Oak Wk', 'Oak Walk'], ['Lake Ridge Pw', 'Lake Ridge Parkway'], ['Evergreen Wy', 'Evergreen Way'], ['Evergreen Wy SE', 'Evergreen Way SE'], ['Casita Te', 'Casita Terrace'], ['Moonbrook Ci', 'Moonbrook Circle'], ['Himalaya Cm', 'Himalaya Common'], ['Taft Hw', 'Taft Highway'], ['Lerdo Hy', 'Lerdo Highway'], ['Ivy Tl', 'Ivy Trail']] as const)
      expect(forms(registered)).toContain(canonicalStreet(usual, us).name)
    // Wyoming's state highways, and a street of that name alone.
    for (const name of ['Wy 120', 'Wy'])
      expect([name, forms(name).filter(form => /way/.test(form))]).toEqual([name, []])
    // Wisconsin's county roads are named by letters.
    for (const name of ['Co Rd Te', 'County Road Tl', 'County Highway Cm', 'CTH CI'])
      expect([name, forms(name).filter(form => /\b(?:ter|trl|common|cir)\b/.test(form))]).toEqual([name, []])
    // In a query it is Wyoming.
    expect(withoutShortEndings(['oak', 'st', 'cheyenne', 'wy'], us)).toBeUndefined()
    expect(withoutShortEndings(['mission', 'bl', 'fremont'], us)).toEqual(['mission', 'blvd', 'fremont'])
  })

  it('finds a Canadian street by the short form of its type, and leaves French names alone (#317)', () => {
    const ca = profileFor('CA')!
    for (const [short, long] of [['Slopes Pt SW', 'Slopes Point SW'], ['Mount Gibraltar Hts SE', 'Mount Gibraltar Heights SE'], ['Prairie Springs Pk SW', 'Prairie Springs Park SW'], ['Alison Korn Pvt', 'Alison Korn Private']] as const) {
      const typed = canonicalStreet(short, ca)
      expect([typed.name, ...typed.alt]).toContain(canonicalStreet(long, ca).name)
    }
    // The compass letters stay last, where the search looks for them (#315).
    expect(canonicalStreet('Marina Landing SE', ca).name).toBe('marina landing se')
    // The street's own name comes first; the written-out one is only another way to it.
    expect(canonicalStreet('rue du Pt', ca).name).toBe('rue du pt')
    for (const name of ['rue du Pont', 'chemin du Parc', 'rue de la Pointe', 'rue Sherbrooke O'])
      expect(canonicalStreet(name, ca).alt.filter(alt => /\b(point|park)\b/.test(alt))).toEqual([])
  })

  it('gives a US Plaza one name, however the address register and the Census shorten it', () => {
    const us = profileFor('US')!
    expect(canonicalStreet('South 68th Plz', us).name).toBe(canonicalStreet('South 68th Plaza', us).name)
    expect(canonicalStreet('Wright Plz', us).name).toBe(canonicalStreet('WRIGHT PLAZA', us).name)
  })

  it('keeps the written-out street type in name_alt for prefix matching', () => {
    const doc = canonicalStreet('Downing Street', profileFor('GB')!)
    expect(doc.name).toBe('downing st')
    expect(doc.alt).toContain('downing street')
  })
})
