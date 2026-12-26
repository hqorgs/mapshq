import type { DocumentRow } from '../../../app/Data/Clustering'
import { describe, expect, it } from 'bun:test'
import { toDocument } from '../../../app/Data/Clustering'
import { AreaTotals, toPostcodeDocument } from '../../../app/Data/Postcodes'
import { PROFILE_COUNTRIES, profileFor } from '../../../app/Search/profiles'

const street = (country: string, name: string, locality: string, districts: string[] | null = null, region: string | null = null) => {
  const row: DocumentRow = {
    id: '1', country, street: name, locality, region, postcode: null, localities: [locality], postal_cities: null, districts,
    regions: null, postcodes: null, n_addr: 5, lat: 59.43, lon: 24.75, min_lon: 24.7, min_lat: 59.4, max_lon: 24.8, max_lat: 59.5,
    locality_addresses: 100, source: 'test',
  }
  const doc = toDocument(row)
  return { shown: doc.d_locality, found: doc.locality }
}

describe('the town names people write (#246)', () => {
  it('drops the municipality code after a Portuguese town, not a word of its name (#321)', () => {
    const pt = profileFor('PT')!
    const names = { 'MARMELEIRA RMR': 'MARMELEIRA', 'SÃO JOÃO OVR': 'SÃO JOÃO', 'LUZ LGS': 'LUZ', 'CAMPO VLG': 'CAMPO' }
    for (const [registered, shown] of Object.entries(names))
      expect(pt.townName(registered), registered).toBe(shown)
    for (const name of ['CARREGAL DO SAL', 'PORTO DE MÓS', 'VILA DE ALA', 'MEIA VIA', 'FIGUEIRA DA FOZ', 'LUZ', 'ALA', 'Vila Rui', 'LISBOA'])
      expect(pt.townName(name), name).toBe(name)
    const beja = street('PT', 'RUA PAZ', 'TRINDADE BJA')
    expect(beja.shown).toBe('Trindade')
    expect(beja.found).toContain('trindade')
  })

  it('names the Estonian city, not its district, and drops "linn"', () => {
    const tallinn = street('EE', 'Pikk tänav', 'Kesklinna linnaosa', ['Tallinn'])
    expect(tallinn.shown).toBe('Tallinn')
    expect(tallinn.found).toEqual(expect.arrayContaining(['tallinn', 'kesklinna linnaosa']))
    expect(tallinn.found[0]).toBe('tallinn')
    expect(street('EE', 'Järveküla tee', 'Järve linnaosa', ['Kohtla-Järve linn']).shown).toBe('Kohtla-Järve')
    expect(street('EE', 'Riia tänav', 'Tartu linn', ['Tartu linn']).shown).toBe('Tartu')
    // The post writes a village's `küla`, and a town in a parish is not its parish.
    expect(street('EE', 'Viru tee', 'Lepaküla', ['Häädemeeste vald']).shown).toBe('Lepaküla')
    expect(street('EE', 'Kase tänav', 'Saku alevik', ['Saku vald']).shown).toBe('Saku alevik')
    expect(street('EE', 'Lossi tänav', 'Kuressaare linn', ['Saaremaa vald']).shown).toBe('Kuressaare')
    // But people write the parish, by its plain name, and find the street by it (#373).
    expect(street('EE', 'Metsa tänav', 'Tabasalu alevik', ['Harku vald'])).toEqual({ shown: 'Tabasalu alevik', found: ['tabasalu alevik', 'harku', 'harku vald'] })
  })

  it('names a Slovak town without its numbered part (#375)', () => {
    const prievidza = street('SK', 'Bojnická cesta', 'Prievidza II. Píly')
    expect(prievidza.shown).toBe('Prievidza')
    expect(prievidza.found).toEqual(expect.arrayContaining(['prievidza', 'prievidza ii pily']))
    expect(street('SK', 'Hlavná', 'Bratislava-Ružinov').shown).toBe('Bratislava-Ružinov')
  })

  it('finds an American town typed without its apostrophe (#374)', () => {
    const ofallon = street('US', 'Main St', 'O\'FALLON', null, 'MO')
    expect(ofallon.shown).toBe('O\'Fallon')
    expect(ofallon.found).toEqual(expect.arrayContaining(['o fallon', 'ofallon']))
    expect(street('US', 'Main St', 'Coeur d\'Alene', null, 'ID').found).toContain('coeur dalene')
    expect(street('US', 'Main St', 'Wood\'s Hole', null, 'MA').found).not.toContain('woods')
  })

  it('names Lithuanian towns in the nominative', () => {
    const vilnius = street('LT', 'Gedimino pr.', 'Vilniaus m.')
    expect(vilnius.shown).toBe('Vilnius')
    expect(vilnius.found).toEqual(expect.arrayContaining(['vilnius', 'vilniaus m']))
    const name = profileFor('LT')!.townName
    expect(['Kauno m.', 'Širvintų m.', 'Kudirkos Naumiesčio m.', 'Ditkūnų k.', 'Salako mstl.'].map(n => name(n)))
      .toEqual(['Kaunas', 'Širvintos', 'Kudirkos Naumiestis', 'Ditkūnų k.', 'Salako mstl.'])
  })

  it('names Paris, Lyon, Marseille and Berlin, not their districts (#252)', () => {
    const paris = street('FR', 'Boulevard Saint-Germain', 'Paris 5e Arrondissement')
    expect(paris.shown).toBe('Paris')
    expect(paris.found).toEqual(expect.arrayContaining(['paris', 'paris 5e arrondissement']))
    const name = profileFor('FR')!.townName
    expect(['Marseille 1er Arrondissement', 'Lyon 2e Arrondissement', 'Paris 20e Arrondissement', 'Paris-l\'Hôpital', 'Cormeilles-en-Parisis'].map(n => name(n)))
      .toEqual(['Marseille', 'Lyon', 'Paris', 'Paris-l\'Hôpital', 'Cormeilles-en-Parisis'])

    const berlin = street('DE', 'Unter den Linden', 'Mitte', null, 'BE')
    expect(berlin.shown).toBe('Berlin')
    expect(berlin.found).toEqual(expect.arrayContaining(['berlin', 'mitte']))
    // Only in the Land Berlin: Leipzig has a Mitte of its own.
    expect(street('DE', 'Hauptstraße', 'Mitte', null, 'SN').shown).toBe('Mitte')
  })

  it('leaves out what registers add to a town (#316)', () => {
    const names = (country: string, list: string[]): string[] => list.map(name => profileFor(country)!.townName(name))
    expect(names('DE', ['Hannover, Landeshauptstadt', 'Lübeck, Hansestadt', 'Halle (Saale), Stadt', 'Adelebsen, Flecken', 'Quedlinburg, Welterbestadt', 'Dissen am Teutob.Wald,St.', 'Wangerooge, Nordseebad', 'Stadt Artern']))
      .toEqual(['Hannover', 'Lübeck', 'Halle (Saale)', 'Adelebsen', 'Quedlinburg', 'Dissen am Teutob.Wald', 'Wangerooge', 'Artern'])
    const kept = ['Stadt Wehlen', 'Weil der Stadt', 'Gronau (Westf.)', 'Frankfurt (Oder)', 'Burkersdorf, Mulde', 'Bad Arolsen', 'Darmstadt']
    expect(names('DE', kept)).toEqual(kept)
    expect(names('IS', ['Selfoss, dreifbýli', 'Akureyri, utan Glerár', 'Reykjavík'])).toEqual(['Selfoss', 'Akureyri', 'Reykjavík'])
    expect(names('RS', ['Ćuprija (grad)', 'Ćuprija (van Grad)', 'Topola (varošica)', 'Topola (selo)', 'Niš "Bubanj"', 'Novi Sad'])).toEqual(['Ćuprija', 'Ćuprija', 'Topola', 'Topola', 'Niš', 'Novi Sad'])
    expect(names('HR', ['Donje Vratno-dio', 'Sušobreg-dio (Donji Sušobreg)', '12 Vela Luka', '2 Korčula', 'Split'])).toEqual(['Donje Vratno', 'Sušobreg', 'Vela Luka', 'Korčula', 'Split'])
    expect(names('CH', ['Lausanne 26', 'Laax GR 2', 'Root D4', 'Biel/Bienne', 'Rüthi (Rheintal)'])).toEqual(['Lausanne', 'Laax GR', 'Root', 'Biel/Bienne', 'Rüthi (Rheintal)'])

    const hannover = street('DE', 'Varrelheide', 'Hannover, Landeshauptstadt', null, 'NI')
    expect(hannover.found).toEqual(expect.arrayContaining(['hannover', 'hannover landeshauptstadt']))
    expect(hannover.found[0]).toBe('hannover')
  })

  it('shows a street in a part of Subotica in the city, and Belgrade\'s Stari Grad as it was (#361)', () => {
    const at = (lat: number, lon: number, town: string): string => profileFor('RS')!.townName(town, { at: { lat, lon } })
    expect(['Donji Grad', 'Novi Grad', 'Stari Grad'].map(town => at(46.1, 19.67, town))).toEqual(['Subotica', 'Subotica', 'Subotica'])
    expect(at(46.1036, 19.7775, 'Palić')).toBe('Palić')
    expect(at(44.82, 20.46, 'Stari Grad')).toBe('Stari Grad')
  })

  it('writes an Austrian town as its municipality does (#316)', () => {
    const shown = (name: string, municipality: string): string => profileFor('AT')!.townName(name, { region: municipality })
    for (const [name, municipality] of [
      ['Klagenfurt/Wörthersee', 'Klagenfurt am Wörthersee'], ['Bruck/Mur', 'Bruck an der Mur'], ['St.Veit/Glan', 'St. Veit an der Glan'],
      ['Ebenthal/Ktn.', 'Ebenthal in Kärnten'], ['Micheldorf/OÖ', 'Micheldorf in Oberösterreich'], ['Buch/T', 'Buch in Tirol'], ['Gerasdorf b.Wien', 'Gerasdorf bei Wien'],
      ['Wartberg o.d.Aist', 'Wartberg ob der Aist'], ['St.Pölten', 'St. Pölten'], ['Saalfelden/Steinernen Meer', 'Saalfelden am Steinernen Meer'], ['St.Michael/Stmk.', 'Sankt Michael in Obersteiermark'],
    ] as const)
      expect(shown(name, municipality)).toBe(municipality)
    // A place inside another municipality, or in one of the same first name, keeps its own.
    expect(shown('Thunau/Kamp', 'Gars am Kamp')).toBe('Thunau/Kamp')
    expect(shown('St.Georgen/Reith', 'St. Georgen am Ybbsfelde')).toBe('St. Georgen/Reith')
    expect(shown('St.Andrä', 'St. Andrä-Wördern')).toBe('St. Andrä')
    expect(shown('Mauer b.Amstetten', 'Amstetten')).toBe('Mauer bei Amstetten')
    expect(shown('Wien', 'Wien')).toBe('Wien')
    const bruck = street('AT', 'Wiener Straße', 'Bruck/Mur', null, 'Bruck an der Mur')
    expect(bruck).toEqual({ shown: 'Bruck an der Mur', found: expect.arrayContaining(['bruck an der mur', 'bruck mur']) })
  })

  it('writes out a Slovenian post office, in Slovenian only (#344)', () => {
    const si = profileFor('SI')!
    const names = {
      'Koper - Capodistria': 'Koper', 'Lendava - Lendva': 'Lendava', 'Prosenjakovci - Pártosfalva': 'Prosenjakovci', 'Hodoš - Hodos': 'Hodoš',
      'Sv. Ana v Slov. goricah': 'Sveta Ana v Slovenskih goricah', 'Sv. Trojica v Slov. goricah': 'Sveta Trojica v Slovenskih goricah', 'Sv.Tomaž': 'Sveti Tomaž', 'Sv. Duh na Ostrem Vrhu': 'Sveti Duh na Ostrem Vrhu',
      'Lenart v Slov. goricah': 'Lenart v Slovenskih goricah', 'Ljubljana - Polje': 'Ljubljana - Polje', 'Šmarje - Sap': 'Šmarje - Sap', 'Trbovlje': 'Trbovlje',
    }
    for (const [registered, shown] of Object.entries(names))
      expect(si.townName(registered), registered).toBe(shown)
  })

  it('writes the Finnish town of Ii as a word', () => {
    expect(street('FI', 'Asematie', 'II').shown).toBe('Ii')
    expect(street('FI', 'Asematie', 'OULU').shown).toBe('Oulu')
  })

  it('names a postcode\'s town the same way', () => {
    const totals = new AreaTotals()
    totals.add({ n: 3, points: 3, lat: 54.68, lon: 25.28, min_lon: 25.2, min_lat: 54.6, max_lon: 25.3, max_lat: 54.7, localities: [{ name: 'Vilniaus m.', n: 3 }], region: null, source: 'overture-lt' } as never)
    const doc = toPostcodeDocument('LT', '01103', totals)
    expect(doc.d_locality).toBe('Vilnius')
    expect(doc.d_localities).toEqual(['Vilnius'])
    expect(doc.locality).toEqual(expect.arrayContaining(['vilnius', 'vilniaus m']))
  })

  it('leaves every other country\'s names as they are', () => {
    for (const code of PROFILE_COUNTRIES.filter(c => !['EE', 'LT'].includes(c)))
      expect(profileFor(code)!.townName('Stari Grad', { district: 'Beograd', region: 'Beograd' })).toBe('Stari Grad')
  })
})
