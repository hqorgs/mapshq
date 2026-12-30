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

  it('writes a Scandinavian "in" and "on" in lower case, and a king\'s number as it is', () => {
    expect(displayCase('MO I RANA', ['no'])).toBe('Mo i Rana')
    expect(displayCase('NES PÅ HEDMARKEN', ['no'])).toBe('Nes på Hedmarken')
    expect(displayCase('KRISTIANSAND S', ['no'])).toBe('Kristiansand S')
    expect(displayCase('NYKØBING I ODSHERRED', ['da'])).toBe('Nykøbing i Odsherred')
    expect(displayCase('KONG HÅKON I', ['no'])).toBe('Kong Håkon I')
    expect(displayCase('PLAÇA JAUME I DE BARCELONA', ['ca'])).toBe('Plaça Jaume I de Barcelona')
  })

  it('keeps compass points, single letters, Roman numerals and codes as written', () => {
    expect(displayCase('PENNSYLVANIA AVENUE NW', en)).toBe('Pennsylvania Avenue NW')
    expect(displayCase('E STREET SW', en)).toBe('E Street SW')
    expect(displayCase('POPE JOHN PAUL II PARK', en)).toBe('Pope John Paul II Park')
    expect(displayCase('US-1 FRONTAGE ROAD', en)).toBe('US-1 Frontage Road')
    expect(displayCase('ROUTE 3A', en)).toBe('Route 3A')
  })

  it('keeps route codes and initials, which are not words (#236)', () => {
    expect(displayCase('US HIGHWAY 19 N', en)).toBe('US Highway 19 N')
    expect(displayCase('FM 1960 WEST', en)).toBe('FM 1960 West')
    expect(displayCase('STATE HWY EE', en)).toBe('State Hwy EE')
    expect(displayCase('JFK MEMORIAL DRIVE', en)).toBe('JFK Memorial Drive')
    expect(displayCase('RD 5', en)).toBe('Rd 5')
  })

  it('leaves brackets and quotes out of the word', () => {
    expect(displayCase('CALHETA (SÃO JORGE)', ['pt'])).toBe('Calheta (São Jorge)')
    expect(displayCase('CALLE JUAN MARTÍNEZ (PEDRO ASENSO)', ['es'])).toBe('Calle Juan Martínez (Pedro Asenso)')
    expect(displayCase('CALLE 5 DE FEBRERO (DE LA CRUZ)', ['es'])).toBe('Calle 5 de Febrero (de la Cruz)')
    expect(displayCase('CALLE (B)', ['es'])).toBe('Calle (B)')
    expect(displayCase('CALLE SAETERO ANTONIO "PLAITO"', ['es'])).toBe('Calle Saetero Antonio "Plaito"')
    expect(displayCase('ST. MARY\'S RD.', en)).toBe('St. Mary\'s Rd.')
  })

  it('keeps a state before its highway, and a rural municipality', () => {
    expect(displayCase('LA HWY 1', en)).toBe('LA Hwy 1')
    expect(displayCase('OLD MS HWY 584', en)).toBe('Old MS Hwy 584')
    expect(displayCase('ST HWY 7', en)).toBe('St Hwy 7')
    expect(displayCase('RM OF DUNDURN', en)).toBe('RM of Dundurn')
  })

  it('recases a street type, or words in capitals where the place writes names so (#236)', () => {
    const types = new Set(['st', 'street', 'hwy'])
    expect(displayCase('Main ST', en, { types })).toBe('Main St')
    expect(displayCase('King ST W', en, { types })).toBe('King St W')
    expect(displayCase('JFK Drive', en, { types })).toBe('JFK Drive')
    expect(displayCase('NASA Way', en, { types })).toBe('NASA Way')
    expect(displayCase('South OAK Street', en, { capitals: true })).toBe('South Oak Street')
    expect(displayCase('McDONALD Street NW', en, { capitals: true })).toBe('McDONALD Street NW')
    expect(displayCase('MCDONALD Street NW', en, { capitals: true })).toBe('McDonald Street NW')
  })

  it('recases a name written in capitals beside a type that is not (#318)', () => {
    const types = new Set(['street', 'st', 'avenue', 'road', 'way', 'rue', 'calle'])
    const cased = (name: string, languages: readonly ('en' | 'fr' | 'es' | 'hr' | 'de')[] = en): string => displayCase(name, languages, { types })
    expect(['CHURCH Street', 'VAN NESS Avenue', 'SAN BERNARDINO Avenue', 'East WASHINGTON Street', 'OAK Street', 'SUN ORO Drive', 'OLD MILL Road', 'McDONALD Street'].map(name => cased(name)))
      .toEqual(['Church Street', 'Van Ness Avenue', 'San Bernardino Avenue', 'East Washington Street', 'Oak Street', 'Sun Oro Drive', 'Old Mill Road', 'McDONALD Street'])
    expect(['Rue Simone VEIL', 'Rue Jean DE LA ROCHE', 'Route des PLAGES', 'Avenue du 21 AOÛT', 'Place de l\'ÉGLISE'].map(name => cased(name, ['fr'])))
      .toEqual(['Rue Simone Veil', 'Rue Jean de la Roche', 'Route des Plages', 'Avenue du 21 Août', 'Place de l\'Église'])
    expect(cased('CALLE 1o DE MAYO', ['es'])).toBe('Calle 1o de Mayo')
    // Initials, numerals and codes stay, and so does all of it where a word in capitals is an abbreviation.
    for (const name of ['BNSF Road', 'NASA Road 1', 'VFW Road', 'BIA Road 12', 'JFK Drive', 'AVE G Northwest', 'County Road FF', 'Bay St NE'])
      expect(cased(name)).toBe(name)
    expect(cased('Le Cardenal - LA SESQUIERE', ['fr'])).toBe('Le Cardenal - La Sesquiere')
    for (const name of ['Rue de l\'UNESCO', 'Rue Vilain XIIII', 'Rue des ACEC', 'Avenue Jean XXIII', 'Rue Louis XVIII', 'Rue de la 2e DB'])
      expect(cased(name, ['fr'])).toBe(name)
    expect(cased('Ulica ZAVNOH', ['hr'])).toBe('Ulica ZAVNOH')
    expect(cased('Straße der OPFER', ['de'])).toBe('Straße der OPFER')
  })

  it('begins a name in quotes with a capital (#375)', () => {
    expect(displayCase('URBANIZACION "EL PLA"', ['es'])).toBe('Urbanizacion "El Pla"')
  })

  it('gives a word behind a dot its space and its capital (#375)', () => {
    expect(['VIA A.BULGARELLI', 'VIALE S.MARGHERITA'].map(name => displayCase(name, ['it']))).toEqual(['Via A. Bulgarelli', 'Viale S. Margherita'])
    expect(displayCase('ΛΕΩΦ.ΜΕΣΟΓΕΙΩΝ', ['el'])).toBe('Λεωφ. Μεσογειων')
    expect(['1.mája', 'M.R.Štefánika', 'Sv.Ladislava', 'Kpt.Nálepku'].map(name => displayCase(name, ['sk']))).toEqual(['1. mája', 'M.R. Štefánika', 'Sv. Ladislava', 'Kpt. Nálepku'])
    expect(displayCase('BULEVAR 12.FEBRUAR', ['sr'])).toBe('Bulevar 12. Februar')
    expect(['O.L.Vrouwestraat', 'St.-Annaparochie', 'Dr. H. Colijnlaan', 'Pierre J.B.'].map(name => displayCase(name, ['nl']))).toEqual(['O.L. Vrouwestraat', 'St.-Annaparochie', 'Dr. H. Colijnlaan', 'Pierre J.B.'])
  })

  it('keeps a letter by itself beside a dot a capital, and an abbreviation\'s last letters small (#375)', () => {
    expect(['J.T. DRIVE', 'C.K.P.C. RD', 'ST. JOHN\'S'].map(name => displayCase(name, en))).toEqual(['J.T. Drive', 'C.K.P.C. Rd', 'St. John\'s'])
    expect(['STRADA PROV.LE TIMMARI', 'VIA M.TE SEI BUSI', 'VIA CAV.C. SCOLARI'].map(name => displayCase(name, ['it']))).toEqual(['Strada Prov.le Timmari', 'Via M.te Sei Busi', 'Via Cav.C. Scolari'])
    expect(['CALLE DINAMARCA-A.H.', 'CALLE C.T.M.', 'PLAZA PADRE ALONSO S.J.'].map(name => displayCase(name, ['es']))).toEqual(['Calle Dinamarca-A.H.', 'Calle C.T.M.', 'Plaza Padre Alonso S.J.'])
    expect(displayCase('RUA Q.TA DO BOM RETIRO', ['pt'])).toBe('Rua Q.ta do Bom Retiro')
    expect(displayCase('M.A.DE RUIJTERLAAN', ['nl'])).toBe('M.A. de Ruijterlaan')
    expect(displayCase('J.N.A.', ['sr'])).toBe('J.N.A.')
  })

  it('gives a small word behind a dot its space, and initials their capitals (#375)', () => {
    for (const [languages, was, now] of [
      [['es', 'ca', 'gl', 'eu'], 'CALLE PTO.DE PAJARES', 'Calle Pto. de Pajares'],
      [['es', 'ca', 'gl', 'eu'], 'CARRETERA DE MANRESA-URB.PI S JUST', 'Carretera de Manresa-Urb. Pi S Just'], [['es'], 'PLAZA S.UR. LA CREUETA', 'Plaza S. Ur. la Creueta'],
      [['es'], 'LUGAR A FONTE - COSPEITO ST.MA', 'Lugar A Fonte - Cospeito St.ma'], [['es', 'ca'], 'CALLE VIL.LA ROMANA', 'Calle Vil.la Romana'], [['es'], 'AVENIDA EE.UU.', 'Avenida EE.UU.'], [['es'], 'LUGAR FRACC.LA CARRASCOSA', 'Lugar Fracc. la Carrascosa'], [['es'], 'Calle U.A.la Cruz', 'Calle U.A. la Cruz'],
      [['it', 'de'], 'PIAZZA A.DE GASPERI', 'Piazza A. De Gasperi'], [['nl'], 'Burg.de Jongplein', 'Burg. de Jongplein'], [['fr', 'nl', 'de'], 'M.A.de Ruijterstraat', 'M.A. de Ruijterstraat'], [['fr'], 'Rue P.de Winter', 'Rue P. de Winter'],
      [['fr'], 'Avenue Président J.f. Kennedy', 'Avenue Président J.F. Kennedy'], [['fr'], 'Rue du 5ème R.i', 'Rue du 5ème R.I'], [['fr'], 'Rue les Garrigues (z.a.)', 'Rue les Garrigues (z.a.)'], [['en'], 'B.v.d. Avenue', 'B.V.D. Avenue'],
      [['el'], '6η Παρ.αγ. Παρασκευής', '6η Παρ. Αγ. Παρασκευής'], [['el'], 'ΠΛ.ΑΓ. ΘΕΟΔΩΡΩΝ', 'Πλ. Αγ. Θεοδωρων'],
    ] as const) expect([was, displayCase(was, languages)]).toEqual([was, now])
    // An abbreviation's last letters, a Catalan l·l and Dutch or German small words stay as they are.
    for (const [languages, name] of [
      [['it', 'de'], 'Strada Prov.le del Bosco'], [['it', 'de'], 'Via M.te Sei Busi'], [['es', 'ca'], 'Calle Vil.la Romana'], [['es', 'ca'], 'Carrer Compostel.la Vell'], [['es'], 'Lugar Cospeito St.ma'], [['es'], 'Avenida EE.UU.'], [['nl'], 'Straat v.d. Berg'],
      [['nl'], 'Peter v.d. Voortstraat'], [['de'], 'A.v. Droste-Hülshoff-Weg'], [['de'], 'Zw. Gillbach u.d. Weg'], [['bg'], 'ж.к. Лагера'], [['fr'], 'Place S.t-Jacques'],
    ] as const) expect([name, displayCase(name, languages)]).toEqual([name, name])
  })

  it('cases a name without any capital, where names have them (#375)', () => {
    const types = new Set(['rue'])
    expect(['rue du général lambert', 'les baux', 'rue François Perrin', 'les Trémières', 'l\'église'].map(name => displayCase(name, ['fr'], { types }))).toEqual(['Rue du Général Lambert', 'Les Baux', 'Rue François Perrin', 'Les Trémières', 'L\'Église'])
    expect(['rue des Bruyères', 'de Merodelei'].map(name => displayCase(name, ['fr', 'nl', 'de'], { types }))).toEqual(['Rue des Bruyères', 'de Merodelei'])
    expect(displayCase('rue Sherbrooke O', ['en', 'fr'], { types })).toBe('rue Sherbrooke O')
    expect(displayCase('třída 5. května', ['cs'])).toBe('třída 5. května')
    expect(displayCase('am alten markt', ['de'])).toBe('am alten markt')
  })

  it('keeps initials of consonants only, where words have vowels (#375)', () => {
    expect(['NÁMESTIE SNP', 'SNP', 'KPT. NÁLEPKU'].map(name => displayCase(name, ['sk']))).toEqual(['Námestie SNP', 'SNP', 'Kpt. Nálepku'])
    expect(['PTTK', 'PCK', 'MJR HUBALA'].map(name => displayCase(name, ['pl']))).toEqual(['PTTK', 'PCK', 'Mjr Hubala'])
    expect(['SMRK', 'SRCH'].map(name => displayCase(name, ['cs']))).toEqual(['Smrk', 'Srch'])
    expect(displayCase('BOULEVARD CTM', ['es'])).toBe('Boulevard CTM')
    expect(displayCase('Strada NEDA MARINESCU', ['ro'], { types: new Set(['strada']) })).toBe('Strada Neda Marinescu')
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

  it('ends a possessive in a small letter', () => {
    expect(displayCase('ST JOHN\'S ROAD', en)).toBe('St John\'s Road')
    // A register's own software wrote these: 55,000 houses in Canada.
    expect(displayCase('St. John\'S', en)).toBe('St. John\'s')
    expect(displayCase('Bright\'S Grove')).toBe('Bright\'s Grove')
    expect(displayCase('O\'Sullivan')).toBe('O\'Sullivan')
    expect(displayCase('MCDONALD\'S LANE', en)).toBe('McDonald\'s Lane')
    expect(displayCase('O\'REILLY\'S WAY', en)).toBe('O\'Reilly\'s Way')
    expect(displayCase('O\'MCNALLY WAY', en)).toBe('O\'McNally Way')
  })

  it('cases each part of a hyphenated name', () => {
    expect(displayCase('RIVIÈRE-À-LA-TRUITE', ['en', 'fr'])).toBe('Rivière-à-la-Truite')
    expect(displayCase('CÔTE À VICTOR', ['fr'])).toBe('Côte à Victor')
    expect(displayCase('À LA CARTE', ['fr'])).toBe('À la Carte')
    expect(displayCase('RUE SAINT-GERMAIN-DES-PRÉS', ['fr'])).toBe('Rue Saint-Germain-des-Prés')
    expect(displayCase('WILKES-BARRE', en)).toBe('Wilkes-Barre')
  })

  it('cases Serbian capitals whose lj, nj and dž keep a small letter (#242)', () => {
    expect(displayCase('VELjKA STANOJEVIĆA', ['sr'])).toBe('Veljka Stanojevića')
    expect(displayCase('NjEGOŠEVA', ['sr'])).toBe('Njegoševa')
    expect(displayCase('HAJDUK-VELjKA', ['sr'])).toBe('Hajduk-Veljka')
    expect(displayCase('DžONA KENEDIJA', ['sr'])).toBe('Džona Kenedija')
    // Written normally, or not Serbian: the source's own spelling.
    expect(displayCase('Veljka Vlahovića', ['sr'])).toBe('Veljka Vlahovića')
    expect(displayCase('VELjKA', ['en'])).toBe('VELjKA')
  })

  it('leaves letters without case as they are, and comes to an end (#382)', () => {
    // Two businesses' addresses, in Dublin and in Nicosia: the first pass asked itself for ever.
    expect(displayCase('ካምደን ኮርት', ['en', 'ga'])).toBe('ካምደን ኮርት')
    expect(displayCase('ארמניה', ['el', 'tr', 'en'], { capitals: true })).toBe('ארמניה')
    expect(displayCase('ĸ', ['fr'])).toBe('ĸ')
    expect(displayCase('main street', ['en'])).toBe('Main Street')
  })

  it('keeps Philippine expressway and district acronyms in capitals (#406)', () => {
    const ph = ['en', 'tl', 'es'] as const
    expect(displayCase('EDSA', ph)).toBe('EDSA')
    expect(displayCase('NLEX CONNECTOR ROAD', ph)).toBe('NLEX Connector Road')
    expect(displayCase('SLEX SERVICE ROAD', ph)).toBe('SLEX Service Road')
    expect(displayCase('BGC HIGH STREET', ph)).toBe('BGC High Street')
  })

  it('writes the ending of a Hungarian year in small letters', () => {
    expect(['48-AS TÉR', '56-OS UTCA', 'OKTÓBER 6-A UTCA'].map(name => displayCase(name, ['hu']))).toEqual(['48-as Tér', '56-os Utca', 'Október 6-a Utca'])
    // A house's letter elsewhere is one.
    expect(displayCase('ROUTE 5-A', ['en'])).toBe('Route 5-A')
  })
})
