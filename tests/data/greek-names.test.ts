import type { GreekAccentsFile } from '../../app/Data/GreekNames'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { toDocument } from '../../app/Data/Clustering'
import { agreedAccent, greekAccents, greekAccentsFile, greekStreet, smallGreek, withoutAccents } from '../../app/Data/GreekNames'

describe('Greek street names as people write them (#386)', () => {
  const accents = greekAccents(['παπανδρέου', 'ροδόπολης', 'αγίας', 'φωτεινής', 'πάροδος', 'πολίτη', 'άνδρου', 'λεώφ', 'κρήτης'])

  it('gives words their accents, and leaves what has one or is cut short', () => {
    expect(greekStreet('Ροδοπολης', accents)).toBe('Ροδόπολης')
    expect(greekStreet('Αγιας Φωτεινης', accents)).toBe('Αγίας Φωτεινής')
    expect(greekStreet('Ανδρου', accents)).toBe('Άνδρου')
    for (const name of ['Λεωφ. Κρήτης', 'Ροδοπόλης', 'Αγνωστου', 'Ermou'])
      expect(greekStreet(name, accents)).toBe(name)
  })

  it('puts a shortened first name first, but no other short word', () => {
    expect(greekStreet('Παπανδρεου Αν.', accents)).toBe('Αν. Παπανδρέου')
    expect(greekStreet('Παροδος Πολιτη Κ.', accents)).toBe('Πάροδος Κ. Πολίτη')
    expect(greekStreet('Κρητης Παρ.', accents)).toBe('Κρήτης Παρ.')
    expect(greekStreet('Κρητης Λεωφ.', accents)).toBe('Λεωφ. Κρήτης')
  })

  it('takes an accent only where the writers agree', () => {
    expect(agreedAccent('αλεξανδρου', new Map([['αλεξάνδρου', 1810], ['αλέξανδρου', 488], ['αλεξανδρου', 150]]))).toBe('αλεξάνδρου')
    expect(agreedAccent('σταυρου', new Map([['σταύρου', 123], ['σταυρού', 167]]))).toBeUndefined()
    expect(agreedAccent('τριδημα', new Map([['τριδημά', 2]]))).toBeUndefined()
    // One syllable has no accent.
    expect(agreedAccent('των', new Map([['τών', 9]]))).toBeUndefined()
  })

  it('has single accented words in its list, each once', () => {
    const { words, licence } = JSON.parse(readFileSync(greekAccentsFile(), 'utf8')) as GreekAccentsFile
    expect(licence).toBe('CDLA-Permissive-2.0')
    expect(words.length).toBeGreaterThan(4000)
    expect(words.filter(word => word !== smallGreek(word) || withoutAccents(word) === word || !/^\p{Script=Greek}+$/u.test(word))).toEqual([])
    expect(new Set(words.map(withoutAccents)).size).toBe(words.length)
  })

  it('changes what is shown and nothing a search uses', () => {
    const row = { id: '7', country: 'GR', region: null, postcode: null, locality: 'Ελληνικό', localities: ['Ελληνικό'], postal_cities: null, districts: null, regions: null, postcodes: null, lat: 37.9, lon: 23.7, min_lon: 23.7, min_lat: 37.9, max_lon: 23.7, max_lat: 37.9, n_addr: 12, locality_addresses: 800, source: 'reg' }
    const document = toDocument({ ...row, street: 'ΡΟΔΟΠΟΛΗΣ' })
    expect(document.d_street).toBe('Ροδόπολης')
    expect(document.name).toBe(toDocument({ ...row, street: 'Ροδόπολης' }).name)
  })
})
