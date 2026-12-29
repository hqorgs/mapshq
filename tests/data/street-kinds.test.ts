import { describe, expect, it } from 'bun:test'
import { greekKindWrittenOut, kindWrittenOut } from '../../app/Data/StreetKinds'

describe('the kind of a street written out', () => {
  it.each([
    ['HR', 'Žutska ul.', 'Žutska ulica'],
    ['HR', 'Ul. Eugena Kvaternika', 'Ulica Eugena Kvaternika'],
    ['CZ', 'Staré nám.', 'Staré náměstí'],
    ['CZ', 'nám.Sv. Trojice', 'náměstí Sv. Trojice'],
    ['CZ', 'Tř. 5. května', 'Třída 5. května'],
    ['CZ', 'Palackého Nám.', 'Palackého Náměstí'],
    ['SK', 'Nám.1. mája', 'Námestie 1. mája'],
    ['SK', 'ul. Pri Jazere', 'ulica Pri Jazere'],
    ['SI', 'Ul. herojev Mašere in Spasića', 'Ulica herojev Mašere in Spasića'],
  ])('%s: %s is %s', (country, name, shown) => {
    expect(kindWrittenOut(name, country)).toBe(shown)
  })

  it('stays between other words, where it is declined, and where it is no short word', () => {
    for (const name of ['I odv. ul. Josipa Kolara', 'Okr. tř. Járy Cimrmana', 'Uvala Ul', 'Ulica Nám', 'Ul.'])
      for (const country of ['HR', 'CZ']) expect(kindWrittenOut(name, country)).toBe(name)
  })

  it('stays where people write it short', () => {
    expect(kindWrittenOut('ul. Żwirki i Wigury', 'PL')).toBe('ul. Żwirki i Wigury')
  })

  it.each([
    ['Λεωφ. Κηφισίας', 'Λεωφόρος Κηφισίας'],
    ['Λεωφ.αγ. Παρασκευής', 'Λεωφόρος Αγ. Παρασκευής'],
    ['Πλ. Νέας Τραπεζούντος', 'Πλατεία Νέας Τραπεζούντος'],
    ['Παρ. Αγ. Δημητρίου', 'Πάροδος Αγ. Δημητρίου'],
    ['Κασσάνδρου Παρ.', 'Κασσάνδρου Πάροδος'],
    ['1η Παρ. Κύπρου', '1η Πάροδος Κύπρου'],
    ['3 Παρ. Αθηνών', '3 Πάροδος Αθηνών'],
    ['Α΄παρ. Σελίνου', 'Α΄ Πάροδος Σελίνου'],
  ])('GR: %s is %s', (name, shown) => {
    expect(greekKindWrittenOut(name)).toBe(shown)
  })

  it('leaves Greek names that are something else', () => {
    for (const name of ['Πάροδος Λεωφ. Ειρήνης', 'Παρασκευοπούλου', 'Πλαταιών', 'Λεωφ.', '2ης Παρ. Φιλικής'])
      expect(greekKindWrittenOut(name)).toBe(name)
  })
})
