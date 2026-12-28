import { describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { europeanRoadForms } from '../../../app/Search/europeanRoads'
import { profileFor } from '../../../app/Search/profiles'

const key = (street: string, country: string): string => canonicalStreet(street, profileFor(country)!).name
/** Whether a street of the register is found by what someone types. */
const found = (street: string, typed: string, country: string): boolean => [key(street, country), ...europeanRoadForms(key(street, country), country)].includes(key(typed, country))

describe('the names of a numbered road in Spain, France, Italy, Portugal and Romania (#405)', () => {
  it('finds a main road by its code, joined or apart, and by its name in full', () => {
    for (const typed of ['N340', 'N-340', 'Carretera N-340', 'Ctra. Nacional 340']) expect(found('Carretera N-340', typed, 'ES')).toBe(true)
    for (const typed of ['N7', 'RN 7', 'RN7', 'Route Nationale 7']) expect(found('Route Nationale 7', typed, 'FR')).toBe(true)
    for (const typed of ['SS16 Adriatica', 'S.S. 16 Adriatica', 'Strada Statale 16 Adriatica']) expect(found('Strada Statale 16 Adriatica', typed, 'IT')).toBe(true)
    for (const typed of ['EN125', 'N125', 'N 125', 'E.N. 125', 'Estrada Nacional 125']) expect(found('En 125', typed, 'PT')).toBe(true)
    expect(found('En 11-1', 'Estrada Nacional 11-1', 'PT')).toBe(true)
    for (const typed of ['DN1', 'DN 1', 'Drumul Național 1']) expect(found('Drumul Național 1', typed, 'RO')).toBe(true)
  })

  it('finds a department\'s and a province\'s road, also inside a longer name', () => {
    for (const typed of ['D5', 'CD 5', 'Route départementale 5']) expect(found('RD 5', typed, 'FR')).toBe(true)
    expect(found('Ancienne Route de Nîmes D936', 'Ancienne Route de Nîmes RD 936', 'FR')).toBe(true)
    expect(found('Carretera CV-500', 'CV500', 'ES')).toBe(true)
    expect(found('Strada Provinciale 162', 'SP162', 'IT')).toBe(true)
  })

  it('writes every form as a search is written', () => {
    for (const [country, street] of [['ES', 'Carretera N-340'], ['FR', 'Route Nationale 7'], ['FR', 'RD 5'], ['IT', 'SS 16'], ['IT', 'SP 12'], ['PT', 'En 125'], ['PT', 'Er 1'], ['RO', 'DN 1']] as const)
      for (const form of europeanRoadForms(key(street, country), country)) expect(key(form, country)).toBe(form)
  })

  it('leaves dates, numbers and other countries alone', () => {
    for (const [country, street] of [['ES', 'Plaza Polígono N 3'], ['ES', 'Calle Mayor 3'], ['FR', 'Rue du 8 Mai 1945'], ['FR', 'Route Hubert Delisle N°1 Guillaume'], ['PT', 'Avenida 25 de Abril de 1974'], ['PT', 'Rua N 3'], ['IT', 'Via Roma'], ['DE', 'B 27']] as const)
      expect(europeanRoadForms(key(street, country), country)).toEqual([])
  })
})
