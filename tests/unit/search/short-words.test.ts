import { describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { profileFor } from '../../../app/Search/profiles'
import { joinedAsNamed, otherSpellings, spelledAsNamed } from '../../../app/Search/shortWords'

describe('words people shorten inside a street\'s name (#333)', () => {
  it('asks with the other form, in either direction, as the index spells it', () => {
    expect(otherSpellings('gl konge vej kobenhavn', 'DK', false)[0]).toBe('gammel konge vej kobenhavn')
    expect(otherSpellings('sankt pauls gata aarhus', 'DK', false)).toContain('skt pauls gata aarhus')
    expect(otherSpellings('gt portland st london', 'GB', false)).toEqual(['great portland st london'])
    expect(otherSpellings('sanct bendts gata ringsted', 'DK', false)).toContain('sct bendts gata ringsted')
    expect(otherSpellings('rue des quatre vents lanmeur', 'FR', false)).toEqual(['rue des 4 vents lanmeur'])
    expect(otherSpellings('township rd 1186 lima', 'US', false)).toEqual(['twp rd 1186 lima'])
    expect(otherSpellings('via f lli bandiera roma', 'IT', false)).toEqual(['via fratelli bandiera roma'])
    expect(otherSpellings('o z voorburgwal amsterdam', 'NL', false)).toEqual(['oudezijds voorburgwal amsterdam'])
    expect(otherSpellings('via s vitale bologna', 'IT', false)).toEqual(['via san vitale bologna', 'via santa vitale bologna', 'via sant vitale bologna'])
  })

  it('knows the short words of Croatia, Slovenia and Serbia', () => {
    expect(otherSpellings('setaliste marka marojice mlini', 'HR', false)).toEqual(['set marka marojice mlini'])
    expect(otherSpellings('obala svetog jurja vis', 'HR', false)).toContain('obala sv jurja vis')
    expect(otherSpellings('ob kneza domagoja zadar', 'HR', false)).toContain('obala kneza domagoja zadar')
    expect(otherSpellings('sv petra izola', 'SI', false)).toEqual(['svetega petra izola', 'svete petra izola', 'sveti petra izola'])
    expect(otherSpellings('vojv putnika kikinda', 'RS', false)).toEqual(['vojvode putnika kikinda'])
    expect(otherSpellings('ave 1o de maio sintra', 'PT', false)).toEqual(['ave 1 de maio sintra', 'ave primeiro de maio sintra'])
    expect(otherSpellings('ave primeiro de maio sintra', 'PT', false)).toEqual(['ave 1 de maio sintra', 'ave 1o de maio sintra'])
    expect(otherSpellings('calle 1o de mayo madrid', 'ES', false)).toEqual(['calle 1 de mayo madrid', 'calle primero de mayo madrid'])
  })

  it('reads the short words of Portugal, also with the end of the word after a dot (#488)', () => {
    const profile = profileFor('PT')!
    const name = (street: string): string => canonicalStreet(street, profile).name
    for (const [short, full] of [['Pct. da Aldeia Velha', 'Praceta da Aldeia Velha'], ['Lrg. do Carmo', 'Largo do Carmo'], ['Urb. Vila Sol', 'Urbanização Vila Sol'], ['Bº da Cruz', 'Bairro da Cruz'], ['Bc. do Jasmim', 'Beco do Jasmim']] as const)
      expect(name(short)).toBe(name(full))
    const missed: string[] = []
    for (const [short, full] of [
      ['Av. Q.ta Grande', 'Avenida Quinta Grande'], ['R. Q.ta da Gala', 'Rua Quinta da Gala'], ['B.º da Cruz', 'Bairro da Cruz'], ['Rua Eng.º Duarte', 'Rua Engenheiro Duarte'], ['Rua Prof.ª Ana', 'Rua Professora Ana'],
      ['Rua N.ª S.ª da Paz', 'Rua Nossa Senhora da Paz'], ['Rua Arquitecto Santos', 'Rua Arquiteto Santos'], ['Rua Arquiteto Santos', 'Rua Arquitecto Santos'], ['Rua Maj. Santos', 'Rua Major Santos'], ['Rua Major Santos', 'Rua Maj. Santos'],
      ['PCT Arquitecto João Santos', 'Praceta Arquiteto João Santos'],
    ] as const) {
      const [typed, register] = [name(short), name(full)]
      if (!otherSpellings(`${typed} lisboa`, 'PT', false).includes(`${register} lisboa`) || spelledAsNamed(typed.split(' '), register, 'PT')?.join(' ') !== register)
        missed.push(`${typed} -> ${register}`)
    }
    expect(missed).toEqual([])
    // Never the other way round: a street of the register is not asked for as `q ta`.
    expect(otherSpellings('ave quinta grande lisboa', 'PT', false)).toEqual([])
  })

  it('finds the street of a register that shortens the word, and the other way round (#438)', () => {
    const missed: string[] = []
    for (const [country, short, full] of [
      ['BG', 'улица Ген. Гурко', 'улица Генерал Гурко'], ['BG', 'улица Проф. Марков', 'улица Професор Марков'], ['BG', 'улица Св. Атанасий', 'улица Свети Атанасий'],
      ['BG', 'улица Акад. Борис', 'улица Академик Борис'], ['BG', 'улица Арх. Мусман', 'улица Архитект Мусман'], ['BG', 'улица Полк. Таджер', 'улица Полковник Таджер'],
      ['BG', 'улица Кап. Райчо', 'улица Капитан Райчо'], ['BG', 'улица Инж. Иванов', 'улица Инженер Иванов'], ['BG', 'улица Хр. Ботев', 'улица Христо Ботев'], ['BG', 'улица Ал. Пушкин', 'улица Александър Пушкин'], ['BG', 'улица Д-р Лонг', 'улица Доктор Лонг'],
      ['GR', 'Βας. Κωνσταντίνου', 'Βασιλέως Κωνσταντίνου'], ['GR', 'Βας. Σοφίας', 'Βασιλίσσης Σοφίας'], ['GR', 'Μεγ. Αλεξάνδρου', 'Μεγάλου Αλεξάνδρου'], ['GR', 'Εθν. Αντίστασης', 'Εθνικής Αντίστασης'],
      ['GR', 'Πατρ. Ιωακείμ', 'Πατριάρχου Ιωακείμ'], ['GR', 'Κων. Παλαιολόγου', 'Κωνσταντίνου Παλαιολόγου'], ['GR', 'Αθ. Διάκου', 'Αθανασίου Διάκου'], ['GR', 'Ιωαν. Μεταξά', 'Ιωάννου Μεταξά'],
      ['GR', 'Δημ. Γούναρη', 'Δημητρίου Γούναρη'], ['GR', 'Νικ. Πλαστήρα', 'Νικολάου Πλαστήρα'], ['GR', 'Γρ. Λαμπράκη', 'Γρηγορίου Λαμπράκη'], ['GR', 'Στρ. Παπάγου', 'Στρατάρχου Παπάγου'], ['GR', 'Ελ. Βενιζέλου', 'Ελευθερίου Βενιζέλου'], ['GR', 'Αλ. Παπάγου', 'Αλεξάνδρου Παπάγου'],
      ['GR', 'Χρ. Λαδά', 'Χρήστου Λαδά'], ['GR', 'Σπ. Λούη', 'Σπύρου Λούη'], ['GR', 'Εμμ. Μπενάκη', 'Εμμανουήλ Μπενάκη'],
      ['NL', 'Mr. Treublaan', 'Meester Treublaan'], ['NL', 'Ir. Lelystraat', 'Ingenieur Lelystraat'], ['NL', 'Weth. Beerentshof', 'Wethouder Beerentshof'], ['NL', 'Pr. Beatrixlaan', 'Prinses Beatrixlaan'],
      ['BE', 'Gebr. Danhieuxstraat', 'Gebroeders Danhieuxstraat'], ['BE', 'Burgem. Heymanstraat', 'Burgemeester Heymanstraat'],
      ['PL', 'kard. Wyszyńskiego', 'kardynała Wyszyńskiego'], ['PL', 'ppłk. Wryczy', 'podpułkownika Wryczy'], ['PL', 'Gen. Wł. Andersa', 'generała Władysława Andersa'], ['PL', 'rtm. Pileckiego', 'rotmistrza Pileckiego'], ['PL', 'bł. Kolpinga', 'błogosławionego Kolpinga'],
      ['CZ', 'Čsl. armády', 'Československé armády'], ['CZ', 'Čs. armády', 'Československé armády'], ['CZ', 'Prof. Bechyně', 'Profesora Bechyně'], ['CZ', 'Fr. Kuny', 'Františka Kuny'],
      ['SK', 'Nám. Čsl. Arm.', 'Námestie Československej armády'], ['SK', 'Nám. SNP', 'Námestie Slovenského národného povstania'],
      ['LT', 'Šv. Jono g.', 'Šventojo Jono gatvė'], ['LT', 'Kun. Dzekano g.', 'Kunigo Dzekano gatvė'], ['LV', 'Kr. Barona iela', 'Krišjāņa Barona iela'],
      ['IT', 'Via Cav. Rossi', 'Via Cavaliere Rossi'], ['IT', 'Borgo Ss. Annunziata', 'Borgo Santissima Annunziata'], ['IT', 'Piazza Avv. Moroni', 'Piazza Avvocato Moroni'],
      ['ES', 'Avenida Alc. Domingo', 'Avenida Alcalde Domingo'], ['ES', 'Avenida Gl Riego', 'Avenida General Riego'], ['ES', 'Calle Pol. Ind. Cuquet', 'Calle Polígono Industrial Cuquet'],
      ['MX', 'Calle Jose Ma. Morelos', 'Calle José María Morelos'], ['MX', 'Avenida 5 de Feb.', 'Avenida 5 de Febrero'],
      ['RO', 'Strada Gh. Doja', 'Strada Gheorghe Doja'], ['RO', 'Aleea Slt. Mareș', 'Aleea Sublocotenent Mareș'], ['HU', 'Dózsa Gy. út', 'Dózsa György út'],
      ['DK', 'Chr. Adams Vej', 'Christian Adams Vej'], ['NO', 'Dr. Aamodts veg', 'Doktor Aamodts veg'], ['AT', 'Pfr. Künzleweg', 'Pfarrer Künzleweg'],
    ] as const) {
      const [a, b] = [short, full].map(street => canonicalStreet(street, profileFor(country)!).name) as [string, string]
      for (const [typed, register] of [[a, b], [b, a]] as const) {
        if (!otherSpellings(`${typed} x`, country, false).includes(`${register} x`))
          missed.push(`${country} ${typed} -> ${register}: ${otherSpellings(`${typed} x`, country, false).join(' | ')}`)
      }
    }
    expect(missed).toEqual([])
  })

  it('writes out a glued ending once, for the street and not its town', () => {
    expect(otherSpellings('bogstadvn oslo', 'NO', false)).toEqual(['bogstad vej oslo'])
    expect(otherSpellings('kungsg goteborg', 'SE', false)).toEqual(['kungs gata goteborg'])
  })

  it('writes out words that registers never shorten, and only those (#476)', () => {
    expect(otherSpellings('broad grn wellingborough', 'GB', false)).toEqual(['broad green wellingborough'])
    expect(otherSpellings('abbey wk cambridge', 'GB', false)).toEqual(['abbey walk cambridge'])
    expect(otherSpellings('am bhf 08112 wilkau hasslau', 'DE', false)).toEqual(['am bahnhof 08112 wilkau hasslau'])
    expect(otherSpellings('bhf str 5 pirna', 'DE', false)).toEqual(['bahnhof str 5 pirna'])
    expect(otherSpellings('blvd de la gr allee boisbriand', 'CA', false)[0]).toBe('blvd de la grande allee boisbriand')
    expect(otherSpellings('broad green wellingborough', 'GB', false)).toEqual([])
    expect(otherSpellings('am bahnhof pirna', 'DE', false)).toEqual([])
    // The first word of a name as well, and the east of a Canadian street stays that.
    expect(otherSpellings('pk vw rd boston', 'US', false)[0]).toBe('park view rd boston')
    expect(otherSpellings('rue ontario est montreal', 'CA', false)).toEqual([])
  })

  it('has nothing for a name without such a word, one still being typed, or another country', () => {
    expect(otherSpellings('marien pl munchen', 'DE', false)).toEqual([])
    expect(otherSpellings('rue du gal', 'FR', true)).toEqual([])
    expect(otherSpellings('gl konge vej kobenhavn', 'FR', false)).toEqual([])
    expect(otherSpellings('gt portland st london', 'XX', false)).toEqual([])
  })

  it('spells a query as the street\'s name does, or leaves it', () => {
    expect(spelledAsNamed(['gl', 'konge', 'vej', 'kobenhavn'], 'gammel konge vej', 'DK')).toEqual(['gammel', 'konge', 'vej', 'kobenhavn'])
    expect(spelledAsNamed(['via', 's', 'agnese'], 'via santa agnese', 'IT')).toEqual(['via', 'santa', 'agnese'])
    expect(spelledAsNamed(['gl', 'land', 'vej'], 'gl land vej', 'DK')).toBeNull()
    expect(spelledAsNamed(['gl', 'konge', 'vej'], 'ny konge vej', 'DK')).toBeNull()
  })

  it('joins a small word to the name after it, where names are written both ways', () => {
    expect(otherSpellings('rue la fayette toulouse', 'FR', false)).toEqual(['rue lafayette toulouse'])
    expect(otherSpellings('mc kinney av dallas', 'US', false)).toEqual(['mckinney av dallas'])
    // Never two small words, nor a word still being typed.
    expect(otherSpellings('rue de la paix paris', 'FR', false)).toEqual(['rue de lapaix paris'])
    expect(otherSpellings('rue la faye', 'FR', true)).toEqual([])
    expect(otherSpellings('mc kinney av dallas', 'DE', false)).toEqual([])
    expect(joinedAsNamed(['rue', 'la', 'fayette', 'toulouse'], 'rue lafayette', 'FR')).toEqual(['rue', 'lafayette', 'toulouse'])
    expect(joinedAsNamed(['rue', 'la', 'fayette', 'paris'], 'rue la fayette', 'FR')).toBeNull()
  })

  it('writes a word apart that names have in one word or two (#467)', () => {
    expect(otherSpellings('via montenapoleone milano', 'IT', false)).toEqual(['via monte napoleone milano'])
    expect(otherSpellings('via montenapo', 'IT', true)).toEqual(['via monte napo'])
    expect(otherSpellings('via monte grappa monza', 'IT', false)).toEqual(['via montegrappa monza'])
    // Too little is left of `montesi`, and the word is Italian.
    expect(otherSpellings('via montesi roma', 'IT', false)).toEqual([])
    expect(otherSpellings('rue montenapoleone paris', 'FR', false)).toEqual([])
    expect(joinedAsNamed(['via', 'montenapoleone', 'milano'], 'via monte napoleone', 'IT')).toEqual(['via', 'monte', 'napoleone', 'milano'])
    expect(joinedAsNamed(['via', 'montegrappa', 'monza'], 'via montegrappa', 'IT')).toBeNull()
  })

  it('knows Philippine expressway acronyms, titles, and paired initials (#406)', () => {
    expect(otherSpellings('epifanio de los santos ave quezon city', 'PH', false)[0]).toBe('edsa quezon city')
    expect(otherSpellings('edsa quezon city', 'PH', false)[0]).toBe('epifanio de los santos ave quezon city')
    expect(otherSpellings('j p laurel ave davao city', 'PH', false)).toContain('jp laurel ave davao city')
    expect(otherSpellings('jose p laurel ave davao city', 'PH', false)).toContain('jp laurel ave davao city')
    expect(otherSpellings('jp laurel ave davao city', 'PH', false)).toContain('j p laurel ave davao city')
    expect(otherSpellings('t m kalaw st manila', 'PH', false)).toContain('tm kalaw st manila')
    expect(joinedAsNamed(['t', 'm', 'kalaw', 'st', 'manila'], 'tm kalaw st', 'PH')).toEqual(['tm', 'kalaw', 'st', 'manila'])
    expect(otherSpellings('engr santos st makati', 'PH', false)).toContain('engineer santos st makati')
    expect(otherSpellings('atty cruz ave quezon city', 'PH', false)).toContain('attorney cruz ave quezon city')
  })
})
