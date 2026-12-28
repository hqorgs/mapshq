import { describe, expect, it } from 'bun:test'
import { germanStreet, swissStreet } from '../../app/Data/GermanNames'

describe('German street names with their type written out (#432)', () => {
  it('writes the type out, on its own or at the end of a word', () => {
    expect(germanStreet('Mommsenstr.')).toBe('Mommsenstraße')
    expect(germanStreet('Velper Str.')).toBe('Velper Straße')
    expect(germanStreet('Maria-Montessori-Str.')).toBe('Maria-Montessori-Straße')
    expect(germanStreet('Alte Ascheberger Str')).toBe('Alte Ascheberger Straße')
    expect(germanStreet('Ringstr')).toBe('Ringstraße')
    expect(germanStreet('Querstr. IV')).toBe('Querstraße IV')
    expect(germanStreet('Cuxhavener Str. (Hedendorf)')).toBe('Cuxhavener Straße (Hedendorf)')
    expect(germanStreet('Str. des Friedens')).toBe('Straße des Friedens')
    expect(swissStreet('Binziker-Str.')).toBe('Binziker-Strasse')
  })

  it('leaves every other word alone', () => {
    for (const name of ['Distr. Feldberg', 'Gemeindewald, Distr. Platte', 'Gdewd. Distr. Förstel', 'Hauptstraße', 'Schlossstrasse', 'Dr. Behm-Ring', 'Strandweg', 'Am Strom', 'Astrid-Lindgren-Weg', 'Elsterweg'])
      expect(germanStreet(name)).toBe(name)
  })
})
