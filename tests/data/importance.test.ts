import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { IMPORTANCE_MAX, IMPORTANCE_VERSION, placeImportance, roadClass, streetImportance } from '../../app/Data/Importance'

describe('importance (#36)', () => {
  it('never lowers with more addresses, all else equal', () => {
    let previous = -1
    for (const addresses of [0, 1, 2, 5, 10, 50, 100, 500, 1999, 2000, 5000, 1e6]) {
      const v = streetImportance({ addresses, localityAddresses: 10_000, name: 'rue de la paix' })
      expect(v).toBeGreaterThanOrEqual(previous)
      previous = v
    }
  })

  it('never lowers with a larger locality or population', () => {
    let previous = -1
    for (const localityAddresses of [0, 10, 1_000, 100_000, 1e7]) {
      const v = streetImportance({ addresses: 20, localityAddresses, name: 'rue de la paix' })
      expect(v).toBeGreaterThanOrEqual(previous)
      previous = v
    }
    expect(placeImportance({ population: 2_000_000, level: 'city' })).toBeGreaterThan(placeImportance({ population: 2_000, level: 'city' }))
  })

  it('is an integer in the fixed range, comparable across countries', () => {
    for (const v of [
      streetImportance({ addresses: 0, localityAddresses: 0, name: 'x' }),
      streetImportance({ addresses: 1e9, localityAddresses: 1e12, name: 'route nationale 7' }),
      streetImportance({ addresses: Number.NaN, localityAddresses: -5, name: '' }),
      placeImportance({ population: null, level: 'village' }),
      placeImportance({ population: 1e12, level: 'country' }),
    ]) {
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(IMPORTANCE_MAX)
    }
    expect(placeImportance({ population: 1e12, level: 'country' })).toBe(IMPORTANCE_MAX)
  })

  it('boosts route numbers and named major roads', () => {
    expect(roadClass('route nationale 7')).toBe('route')
    expect(roadClass('d 123')).toBe('route')
    expect(roadClass('rn7')).toBe('route')
    expect(roadClass('us 1')).toBe('route')
    expect(roadClass('avenue des champs elysees')).toBe('major')
    expect(roadClass('rue de la paix')).toBe('minor')
    expect(roadClass('rue de la paix', true)).toBe('route')
    const base = { addresses: 30, localityAddresses: 5_000 }
    expect(streetImportance({ ...base, name: 'boulevard voltaire' })).toBeGreaterThan(streetImportance({ ...base, name: 'rue voltaire' }))
  })

  /**
   * The evaluation set: for each prefix, candidates that match the prefix
   * equally well and are equally far (or with no proximity), with the
   * expected first result. Locality sizes are address counts of the
   * localities as the France build measured them; other launch countries
   * join as their builds land.
   */
  const EVALUATION: Array<{ country: string, prefix: string, expected: string, candidates: Array<{ label: string, addresses: number, localityAddresses: number, name: string }> }> = [
    { country: 'AT', prefix: 'ring', expected: 'Kärntner Ring, Wien', candidates: [{ label: 'Kärntner Ring, Wien', addresses: 95, localityAddresses: 450_000, name: 'karntner ring' }, { label: 'Ringgasse, Rust', addresses: 14, localityAddresses: 900, name: 'ringgasse' }] },
    { country: 'BE', prefix: 'louise', expected: 'Avenue Louise, Bruxelles', candidates: [{ label: 'Avenue Louise, Bruxelles', addresses: 240, localityAddresses: 320_000, name: 'avenue louise' }, { label: 'Rue Louise, Durbuy', addresses: 15, localityAddresses: 3_000, name: 'rue louise' }] },
    { country: 'BG', prefix: 'vitosha', expected: 'Boulevard Vitosha, Sofia', candidates: [{ label: 'Boulevard Vitosha, Sofia', addresses: 180, localityAddresses: 380_000, name: 'boulevard vitosha' }, { label: 'Ulitsa Vitosha, Bansko', addresses: 22, localityAddresses: 3_500, name: 'ulitsa vitosha' }] },
    { country: 'CA', prefix: 'yonge', expected: 'Yonge Street, Toronto', candidates: [{ label: 'Yonge Street, Toronto', addresses: 900, localityAddresses: 850_000, name: 'yonge street' }, { label: 'Yonge Street, Midland', addresses: 35, localityAddresses: 6_500, name: 'yonge street' }] },
    { country: 'CH', prefix: 'bahnhof', expected: 'Bahnhofstrasse, Zürich', candidates: [{ label: 'Bahnhofstrasse, Zürich', addresses: 110, localityAddresses: 160_000, name: 'bahnhofstrasse' }, { label: 'Bahnhofstrasse, Glarus', addresses: 24, localityAddresses: 4_500, name: 'bahnhofstrasse' }] },
    { country: 'CY', prefix: 'makariou', expected: 'Makariou Avenue, Nicosia', candidates: [{ label: 'Makariou Avenue, Nicosia', addresses: 110, localityAddresses: 95_000, name: 'makariou avenue' }, { label: 'Makariou Street, Lefkara', addresses: 10, localityAddresses: 600, name: 'makariou street' }] },
    { country: 'CZ', prefix: 'vaclav', expected: 'Václavské náměstí, Praha', candidates: [{ label: 'Václavské náměstí, Praha', addresses: 120, localityAddresses: 360_000, name: 'vaclavske namesti' }, { label: 'Václavská, Třeboň', addresses: 18, localityAddresses: 3_200, name: 'vaclavska' }] },
    { country: 'DE', prefix: 'kurfurstend', expected: 'Kurfürstendamm, Berlin', candidates: [{ label: 'Kurfürstendamm, Berlin', addresses: 230, localityAddresses: 600_000, name: 'kurfurstendamm' }, { label: 'Kurfürstendamm, Ahrensfelde', addresses: 30, localityAddresses: 4_000, name: 'kurfurstendamm' }] },
    { country: 'DK', prefix: 'bredgade', expected: 'Bredgade, København', candidates: [{ label: 'Bredgade, København', addresses: 140, localityAddresses: 280_000, name: 'bredgade' }, { label: 'Bredgade, Lemvig', addresses: 25, localityAddresses: 3_100, name: 'bredgade' }] },
    { country: 'EE', prefix: 'parnu', expected: 'Pärnu maantee, Tallinn', candidates: [{ label: 'Pärnu maantee, Tallinn', addresses: 260, localityAddresses: 160_000, name: 'parnu maantee' }, { label: 'Pärnu tänav, Paide', addresses: 30, localityAddresses: 3_500, name: 'parnu tanav' }] },
    { country: 'ES', prefix: 'castellana', expected: 'Paseo de la Castellana, Madrid', candidates: [{ label: 'Paseo de la Castellana, Madrid', addresses: 310, localityAddresses: 900_000, name: 'paseo de la castellana' }, { label: 'Calle Castellana, Chinchón', addresses: 14, localityAddresses: 2_100, name: 'calle castellana' }] },
    { country: 'FI', prefix: 'mannerheim', expected: 'Mannerheimintie, Helsinki', candidates: [{ label: 'Mannerheimintie, Helsinki', addresses: 210, localityAddresses: 240_000, name: 'mannerheimintie' }, { label: 'Mannerheiminkatu, Naantali', addresses: 18, localityAddresses: 6_500, name: 'mannerheiminkatu' }] },
    { country: 'FO', prefix: 'niels', expected: 'Niels Finsens gøta, Tórshavn', candidates: [{ label: 'Niels Finsens gøta, Tórshavn', addresses: 48, localityAddresses: 6_000, name: 'niels finsengota' }, { label: 'Niels gøta, Sandur', addresses: 6, localityAddresses: 220, name: 'niels gota' }] },
    { country: 'FR', prefix: 'champs', expected: 'Avenue des Champs-Élysées, Paris', candidates: [{ label: 'Avenue des Champs-Élysées, Paris', addresses: 120, localityAddresses: 150_000, name: 'avenue des champs elysees' }, { label: 'Rue des Champs, Ploudalmézeau', addresses: 40, localityAddresses: 3_500, name: 'rue des champs' }, { label: 'Chemin des Champs, Saint-Aubin', addresses: 200, localityAddresses: 900, name: 'chemin des champs' }] },
    { country: 'FR', prefix: 'canebi', expected: 'La Canebière, Marseille', candidates: [{ label: 'La Canebière, Marseille', addresses: 90, localityAddresses: 400_000, name: 'la canebiere' }, { label: 'Impasse de la Canebière, Lourmarin', addresses: 8, localityAddresses: 1_200, name: 'impasse de la canebiere' }] },
    { country: 'GB', prefix: 'oxford', expected: 'Oxford Street, London', candidates: [{ label: 'Oxford Street, London', addresses: 320, localityAddresses: 1_400_000, name: 'oxford street' }, { label: 'Oxford Street, Daventry', addresses: 22, localityAddresses: 9_000, name: 'oxford street' }] },
    { country: 'GL', prefix: 'imaneq', expected: 'Imaneq, Nuuk', candidates: [{ label: 'Imaneq, Nuuk', addresses: 55, localityAddresses: 7_500, name: 'imaneq' }, { label: 'Imaneq, Paamiut', addresses: 8, localityAddresses: 550, name: 'imaneq' }] },
    { country: 'GR', prefix: 'ermou', expected: 'Ermou, Athens', candidates: [{ label: 'Ermou, Athens', addresses: 160, localityAddresses: 420_000, name: 'ermou' }, { label: 'Ermou, Nafplio', addresses: 19, localityAddresses: 6_000, name: 'ermou' }] },
    { country: 'HR', prefix: 'ilica', expected: 'Ilica, Zagreb', candidates: [{ label: 'Ilica, Zagreb', addresses: 380, localityAddresses: 280_000, name: 'ilica' }, { label: 'Ilica, Samobor', addresses: 16, localityAddresses: 11_000, name: 'ilica' }] },
    { country: 'HU', prefix: 'andrassy', expected: 'Andrássy út, Budapest', candidates: [{ label: 'Andrássy út, Budapest', addresses: 150, localityAddresses: 520_000, name: 'andrassy ut' }, { label: 'Andrássy utca, Eger', addresses: 22, localityAddresses: 18_000, name: 'andrassy utca' }] },
    { country: 'IE', prefix: 'grafton', expected: 'Grafton Street, Dublin', candidates: [{ label: 'Grafton Street, Dublin', addresses: 120, localityAddresses: 350_000, name: 'grafton street' }, { label: 'Grafton Street, Sligo', addresses: 14, localityAddresses: 7_500, name: 'grafton street' }] },
    { country: 'IS', prefix: 'laugaveg', expected: 'Laugavegur, Reykjavík', candidates: [{ label: 'Laugavegur, Reykjavík', addresses: 170, localityAddresses: 55_000, name: 'laugavegur' }, { label: 'Laugavegur, Siglufjörður', addresses: 12, localityAddresses: 520, name: 'laugavegur' }] },
    { country: 'IT', prefix: 'corso', expected: 'Corso Buenos Aires, Milano', candidates: [{ label: 'Corso Buenos Aires, Milano', addresses: 190, localityAddresses: 480_000, name: 'corso buenos aires' }, { label: 'Via Buenos Aires, Ostuni', addresses: 15, localityAddresses: 11_000, name: 'via buenos aires' }] },
    { country: 'LI', prefix: 'stadtle', expected: 'Städtle, Vaduz', candidates: [{ label: 'Städtle, Vaduz', addresses: 45, localityAddresses: 2_600, name: 'stadtle' }, { label: 'Städtle, Planken', addresses: 6, localityAddresses: 220, name: 'stadtle' }] },
    { country: 'LT', prefix: 'gedimino', expected: 'Gedimino prospektas, Vilnius', candidates: [{ label: 'Gedimino prospektas, Vilnius', addresses: 130, localityAddresses: 210_000, name: 'gedimino prospektas' }, { label: 'Gedimino gatvė, Trakai', addresses: 20, localityAddresses: 2_500, name: 'gedimino gatve' }] },
    { country: 'LU', prefix: 'liberte', expected: 'Avenue de la Liberté, Luxembourg', candidates: [{ label: 'Avenue de la Liberté, Luxembourg', addresses: 110, localityAddresses: 55_000, name: 'avenue de la liberte' }, { label: 'Rue de la Liberté, Vianden', addresses: 12, localityAddresses: 900, name: 'rue de la liberte' }] },
    { country: 'LV', prefix: 'brivibas', expected: 'Brīvības iela, Rīga', candidates: [{ label: 'Brīvības iela, Rīga', addresses: 360, localityAddresses: 240_000, name: 'brivibas iela' }, { label: 'Brīvības iela, Cēsis', addresses: 35, localityAddresses: 6_500, name: 'brivibas iela' }] },
    { country: 'MT', prefix: 'republic', expected: 'Republic Street, Valletta', candidates: [{ label: 'Republic Street, Valletta', addresses: 180, localityAddresses: 18_000, name: 'republic street' }, { label: 'Republic Street, Rabat', addresses: 24, localityAddresses: 4_500, name: 'republic street' }] },
    { country: 'MX', prefix: 'reforma', expected: 'Paseo de la Reforma, Ciudad de México', candidates: [{ label: 'Paseo de la Reforma, Ciudad de México', addresses: 420, localityAddresses: 1_900_000, name: 'paseo de la reforma' }, { label: 'Calle Reforma, Tequila', addresses: 30, localityAddresses: 9_000, name: 'calle reforma' }] },
    { country: 'NL', prefix: 'kalver', expected: 'Kalverstraat, Amsterdam', candidates: [{ label: 'Kalverstraat, Amsterdam', addresses: 230, localityAddresses: 420_000, name: 'kalverstraat' }, { label: 'Kalverstraat, Doesburg', addresses: 18, localityAddresses: 4_800, name: 'kalverstraat' }] },
    { country: 'NO', prefix: 'karl johan', expected: 'Karl Johans gate, Oslo', candidates: [{ label: 'Karl Johans gate, Oslo', addresses: 110, localityAddresses: 260_000, name: 'karl johans gate' }, { label: 'Karl Johans gate, Halden', addresses: 16, localityAddresses: 11_000, name: 'karl johans gate' }] },
    { country: 'PH', prefix: 'ayala', expected: 'Ayala Avenue, Makati', candidates: [{ label: 'Ayala Avenue, Makati', addresses: 260, localityAddresses: 630_000, name: 'ayala avenue' }, { label: 'Ayala Street, San Carlos', addresses: 18, localityAddresses: 12_000, name: 'ayala street' }] },
    { country: 'PL', prefix: 'marszal', expected: 'Ulica Marszałkowska, Warszawa', candidates: [{ label: 'Ulica Marszałkowska, Warszawa', addresses: 250, localityAddresses: 620_000, name: 'ulica marszalkowska' }, { label: 'Ulica Marszałkowska, Płock', addresses: 20, localityAddresses: 40_000, name: 'ulica marszalkowska' }] },
    { country: 'PT', prefix: 'liberdade', expected: 'Avenida da Liberdade, Lisboa', candidates: [{ label: 'Avenida da Liberdade, Lisboa', addresses: 210, localityAddresses: 290_000, name: 'avenida da liberdade' }, { label: 'Rua da Liberdade, Óbidos', addresses: 14, localityAddresses: 3_500, name: 'rua da liberdade' }] },
    { country: 'RO', prefix: 'victoriei', expected: 'Calea Victoriei, București', candidates: [{ label: 'Calea Victoriei, București', addresses: 260, localityAddresses: 640_000, name: 'calea victoriei' }, { label: 'Strada Victoriei, Sighișoara', addresses: 22, localityAddresses: 10_000, name: 'strada victoriei' }] },
    { country: 'RS', prefix: 'knez', expected: 'Knez Mihailova, Beograd', candidates: [{ label: 'Knez Mihailova, Beograd', addresses: 120, localityAddresses: 480_000, name: 'knez mihailova' }, { label: 'Knez Mihailova, Valjevo', addresses: 25, localityAddresses: 24_000, name: 'knez mihailova' }] },
    { country: 'SE', prefix: 'drottning', expected: 'Drottninggatan, Stockholm', candidates: [{ label: 'Drottninggatan, Stockholm', addresses: 180, localityAddresses: 360_000, name: 'drottninggatan' }, { label: 'Drottninggatan, Karlshamn', addresses: 28, localityAddresses: 9_000, name: 'drottninggatan' }] },
    { country: 'SI', prefix: 'slovenska', expected: 'Slovenska cesta, Ljubljana', candidates: [{ label: 'Slovenska cesta, Ljubljana', addresses: 150, localityAddresses: 120_000, name: 'slovenska cesta' }, { label: 'Slovenska ulica, Ptuj', addresses: 20, localityAddresses: 8_000, name: 'slovenska ulica' }] },
    { country: 'SK', prefix: 'obchodna', expected: 'Obchodná ulica, Bratislava', candidates: [{ label: 'Obchodná ulica, Bratislava', addresses: 110, localityAddresses: 190_000, name: 'obchodna ulica' }, { label: 'Obchodná ulica, Modra', addresses: 16, localityAddresses: 3_600, name: 'obchodna ulica' }] },
    { country: 'US', prefix: 'broadway', expected: 'Broadway, New York', candidates: [{ label: 'Broadway, New York', addresses: 1_800, localityAddresses: 1_950_000, name: 'broadway' }, { label: 'Broadway, Saratoga Springs', addresses: 120, localityAddresses: 13_000, name: 'broadway' }] },
  ]

  it('covers every launch country in the coverage matrix', () => {
    const matrix = JSON.parse(readFileSync('database/data/coverage-matrix.json', 'utf8')) as { countries: Array<{ code: string }> }
    const expected = matrix.countries.map(c => c.code).sort()
    const covered = [...new Set(EVALUATION.map(e => e.country))].sort()
    expect(covered).toEqual(expected)
  })

  for (const e of EVALUATION) {
    it(`ranks ${e.expected} first for "${e.prefix}" (${e.country})`, () => {
      const ranked = [...e.candidates].sort((a, b) => streetImportance(b) - streetImportance(a))
      expect(ranked[0]!.label).toBe(e.expected)
    })
  }

  it('puts a street people know before a longer one of the same name (production: "unter den linden", #328)', () => {
    const duisburg = streetImportance({ addresses: 190, localityAddresses: 0, localityPopulation: 498_000, name: 'unter den linden' })
    const berlin = { addresses: 40, localityAddresses: 0, localityPopulation: 3_426_000, name: 'unter den linden' }
    expect(streetImportance(berlin)).toBeLessThan(duisburg)
    expect(streetImportance({ ...berlin, articles: 50 })).toBeGreaterThan(duisburg)
    // Nobody wrote about it: the value is what it was.
    expect(streetImportance({ ...berlin, articles: 0 })).toBe(streetImportance(berlin))
    expect(streetImportance({ addresses: 1e9, localityAddresses: 1e12, name: 'route nationale 7', articles: 1e6 })).toBe(IMPORTANCE_MAX)
  })

  it('changes output only with a version bump', () => {
    // Pinned outputs of formula version 2. If these change, bump IMPORTANCE_VERSION and re-pin.
    const pinned: Record<number, number[]> = {
      2: [
        streetImportance({ addresses: 10, localityAddresses: 1_000, name: 'rue de la paix' }),
        streetImportance({ addresses: 200, localityAddresses: 150_000, name: 'avenue foch' }),
        placeImportance({ population: 50_000, level: 'town' }),
        streetImportance({ addresses: 200, localityAddresses: 150_000, name: 'avenue foch', articles: 10 }),
      ],
    }
    expect(IMPORTANCE_VERSION).toBe(2)
    expect(pinned[IMPORTANCE_VERSION]).toEqual([341100, 743072, 542770, 872966])
  })
})
