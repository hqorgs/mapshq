import { describe, expect, it } from 'bun:test'
import { displayCase } from '../../../app/Search/displayCase'

describe('display case for names in capitals only (#52)', () => {
  const en = ['en'] as const

  it('leaves any name with a lower-case letter as the source wrote it', () => {
    for (const name of ['Rue de la Paix', 'McDonald Avenue', 'iPhone Way', 'DeKalb Avenue', 'Avenue of the AMERICAS'])
      expect(displayCase(name, en)).toBe(name)
    expect(displayCase('', en)).toBe('')
    expect(displayCase('123', en)).toBe('123')
  })

  it('capitalises words and keeps joining words of the language in lower case', () => {
    expect(displayCase('AGUADILLA STREET', en)).toBe('Aguadilla Street')
    expect(displayCase('BOSTON', en)).toBe('Boston')
    expect(displayCase('AVENUE OF THE AMERICAS', en)).toBe('Avenue of the Americas')
    expect(displayCase('THE FENWAY', en)).toBe('The Fenway')
    expect(displayCase('JAMES J STORROW MEMORIAL DRIVE', en)).toBe('James J Storrow Memorial Drive')
  })

  it('keeps compass points, single letters, Roman numerals and codes as written', () => {
    expect(displayCase('PENNSYLVANIA AVENUE NW', en)).toBe('Pennsylvania Avenue NW')
    expect(displayCase('E STREET SW', en)).toBe('E Street SW')
    expect(displayCase('POPE JOHN PAUL II PARK', en)).toBe('Pope John Paul II Park')
    expect(displayCase('US-1 FRONTAGE ROAD', en)).toBe('US-1 Frontage Road')
    expect(displayCase('ROUTE 3A', en)).toBe('Route 3A')
  })

  it('writes ordinals with the ending in lower case', () => {
    expect(displayCase('WEST 42ND STREET', en)).toBe('West 42nd Street')
    expect(displayCase('1ST AVENUE', en)).toBe('1st Avenue')
    expect(displayCase('3E AVENUE', ['fr'])).toBe('3e Avenue')
    // An ending the language does not use is a code, not an ordinal.
    expect(displayCase('3E AVENUE', en)).toBe('3E Avenue')
  })

  it('writes Greek capitals with final sigmas, joining words and ordinals', () => {
    const el = ['el'] as const
    expect(displayCase('ΚΑΡΑΟΛΗ ΚΑΙ ΔΗΜΗΤΡΙΟΥ', el)).toBe('Καραολη και Δημητριου')
    expect(displayCase('28ΗΣ ΟΚΤΩΒΡΙΟΥ', el)).toBe('28ης Οκτωβριου')
    expect(displayCase('ΚΑΝΑΡΗ Κ.', el)).toBe('Καναρη Κ.')
    expect(displayCase('ΑΣ ΠΑΡΟΔΟΣ', el)).toBe('Ας Παροδος')
  })

  it('handles Mc, O\' and elided articles', () => {
    expect(displayCase('MCDONALD STREET', en)).toBe('McDonald Street')
    expect(displayCase('O\'BRIEN HIGHWAY', en)).toBe('O\'Brien Highway')
    expect(displayCase('RUE DE L\'ÉGLISE', ['fr'])).toBe('Rue de l\'Église')
    expect(displayCase('L\'ÉGLISE', ['fr'])).toBe('L\'Église')
    expect(displayCase('RUE JEANNE-D\'ARC', ['fr'])).toBe('Rue Jeanne-d\'Arc')
  })

  it('cases each part of a hyphenated name', () => {
    expect(displayCase('RUE SAINT-GERMAIN-DES-PRÉS', ['fr'])).toBe('Rue Saint-Germain-des-Prés')
    expect(displayCase('WILKES-BARRE', en)).toBe('Wilkes-Barre')
  })
})
