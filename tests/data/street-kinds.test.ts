import { describe, expect, it } from 'bun:test'
import { bulgarianKindOnce, greekKindWrittenOut, kindOnce, kindWrittenOut, openingOnce } from '../../app/Data/StreetKinds'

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
    ['Λεώφ Ικάρων', 'Λεωφόρος Ικάρων'],
    ['Λεφ. Βάρης', 'Λεωφόρος Βάρης'],
    ['Ιωνίας Λεώφ', 'Ιωνίας Λεωφόρος'],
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

  it('says a kind once that a register gives twice (#430)', () => {
    expect(['Rua Rua das Vinhas', 'Allée allée les ombrees', 'Strada strada 4', 'Zone Zone d\'Activités de Bel-Air', 'calea Calea Borsului'].map(kindOnce))
      .toEqual(['Rua das Vinhas', 'Allée les ombrees', 'Strada 4', 'Zone d\'Activités de Bel-Air', 'Calea Borsului'])
    for (const name of ['Village Village', 'Rua da Rua', 'Travessa da Travessa', 'Place Placette', 'Rue Rue', 'Rua R. Martins de Freitas'])
      expect(kindOnce(name)).toBe(name)
  })

  it('says any opening word once that France or Portugal gives twice, also in short (#430)', () => {
    expect(['Rua Rua das Vinhas', 'Lot Lot les Jardins de Lusigny', 'Lieu Lieu Dit la Panneterie', 'Painel Painel Ribeiro do Buraco', 'Bairro Bairro Novo', 'Rua R Doutor Luís Pinto da Fonseca', 'Avenida Av José Estevão', 'Estrada Estr Coucrel'].map(openingOnce))
      .toEqual(['Rua das Vinhas', 'Lot les Jardins de Lusigny', 'Lieu Dit la Panneterie', 'Painel Ribeiro do Buraco', 'Bairro Novo', 'Rua Doutor Luís Pinto da Fonseca', 'Avenida José Estevão', 'Estrada Coucrel'])
    for (const name of ['Le Le', 'Rua R', 'Rua R. Costa', 'Rua da Rua', 'Village Village', 'Avenida Avelino Dias', 'Rua Rainha Santa', 'Praça Pcim Xa'])
      expect(openingOnce(name)).toBe(name)
  })

  it('says a kind once in Mexico and Italy, and in Bulgaria by its register', () => {
    expect(['Avenida Avenida Juárez', 'Calle Calle 5', 'Via Via Roma'].map(kindOnce)).toEqual(['Avenida Juárez', 'Calle 5', 'Via Roma'])
    expect(['Улица ул. Никола Петков', 'Улица бул. Фритьоф Нансен'].map(bulgarianKindOnce)).toEqual(['Улица Никола Петков', 'Булевард Фритьоф Нансен'])
    for (const name of ['Улица Улпия', 'Улица Булаир', 'Площад Площад']) expect(bulgarianKindOnce(name)).toBe(name)
  })
})
