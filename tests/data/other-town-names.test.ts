import type { NamedTown } from '../../app/Data/OtherTownNames'
import { describe, expect, it } from 'bun:test'
import { chosenTownNames, foreignNames, leastPeople, townNameLanguages, townOfStreet } from '../../app/Data/OtherTownNames'
import { otherTownNames } from '../../app/Search/otherTownNames'

const town = (country: string, name: string, names: string[], shown: Record<string, number>, found: Record<string, number> = shown): NamedTown => ({
  country, name, names: { display: {}, names }, streets: Object.values(shown).reduce((a, b) => a + b, 0), shown: new Map(Object.entries(shown)), found: new Map(Object.entries(found)),
})

describe('the names of a town in other languages (#424)', () => {
  it('reads the country\'s own languages, its regions\' and English', () => {
    expect(townNameLanguages('IE')).toEqual(['en', 'ga'])
    expect(townNameLanguages('RO')).toEqual(['ro', 'hu', 'de', 'en'])
    expect(leastPeople('IE')).toBeLessThan(leastPeople('FR'))
  })

  it('leaves out the town\'s own name and one too short to tell from a word', () => {
    expect(foreignNames('IT', 'Roma', { display: {}, names: ['Roma', 'Rom', 'Rome', 'ROME'] })).toEqual(['rome'])
  })

  it('knows the town of a street in a part of it', () => {
    expect(townOfStreet(['galway'], ['galway', 'gaillimh'])).toBe('galway')
    expect(townOfStreet(['cluj napoca', 'cluj'], ['cluj', 'kolozsvar'])).toBe('cluj napoca')
    expect(townOfStreet(['kosice stare mesto'], ['kosice', 'kassa'])).toBe('kosice')
    expect(townOfStreet(['kosicke olsany'], ['kosice', 'kassa'])).toBeUndefined()
  })

  it('lists them by the name the register has', () => {
    expect(chosenTownNames([
      town('IE', 'Galway', ['Gaillimh', 'Galway'], { galway: 400, salthill: 20 }),
      town('RO', 'Cluj-Napoca', ['Kolozsvár', 'Klausenburg'], { 'cluj napoca': 900 }),
    ], () => 0)).toEqual({ IE: { galway: ['gaillimh'] }, RO: { 'cluj napoca': ['klausenburg', 'kolozsvar'] } })
  })

  it('leaves out a name the streets have, one that stands in the town\'s, and another town\'s', () => {
    // Alicante's streets are found by both already.
    expect(chosenTownNames([town('ES', 'Alicante', ['Alacant'], { 'alicante alacant': 90 }, { 'alicante alacant': 90, 'alacant': 90 })], () => 90)).toEqual({})
    // `Neustadt` is two towns' German name.
    expect(chosenTownNames([town('RO', 'Baia Mare', ['Neustadt'], { 'baia mare': 9 }), town('RO', 'Cristian', ['Neustadt'], { cristian: 9 })], () => 0)).toEqual({})
    // Vilafranca del Penedès is no Villafranca if streets elsewhere are in one.
    expect(chosenTownNames([town('ES', 'Vilafranca de Bonany', ['Villafranca'], { 'vilafranca de bonany': 81 })], () => 81)).toEqual({})
  })

  it('leaves out a word that many streets have in their name', () => {
    const baia = town('RO', 'Dumbrăveni', ['Erzsébetváros'], { dumbraveni: 60 })
    expect(chosenTownNames([baia], () => 0, () => 3)).toEqual({ RO: { dumbraveni: ['erzsebetvaros'] } })
    expect(chosenTownNames([baia], () => 0, () => 300)).toEqual({})
    // Streets all over Spain are called after La Coruña.
    expect(chosenTownNames([town('ES', 'A Coruña', ['La Coruña'], { 'a coruna': 1500 })], () => 0, () => 52)).toEqual({ ES: { 'a coruna': ['la coruna'] } })
  })

  it('reads the file as other name to register name', () => {
    expect(otherTownNames('IE', { source: '', licence: '', release: '', countries: { IE: { galway: ['gaillimh'], cork: ['corcaigh'] } } })).toEqual([['gaillimh', 'galway'], ['corcaigh', 'cork']])
    expect(otherTownNames('XX')).toEqual([])
  })
})
