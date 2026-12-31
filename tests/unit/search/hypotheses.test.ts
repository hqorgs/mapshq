import { describe, expect, it } from 'bun:test'
import { buildHypotheses, MAX_HYPOTHESES, queryLanguage, selectProfiles } from '../../../app/Search/Query/hypotheses'
import { tokenize } from '../../../app/Search/Query/tokenize'
import { PROFILE_COUNTRIES } from '../../../app/Search/profiles'

const BERLIN = { lat: 52.52, lng: 13.4 }
const LONDON = { lat: 51.5, lng: -0.12 }
const PARIS = { lat: 48.86, lng: 2.35 }

describe('streets called after stairs and doors (#471)', () => {
  it.each([
    ['BE', '2 rue de l\'escalier bruxelles', 'rue de l escalier bruxelles', '2', undefined],
    ['IT', 'via della scala 10 firenze', 'via della scala firenze', '10', undefined],
    ['IT', 'via scala milano', 'via scala milano', undefined, undefined],
    ['ES', 'calle de la puerta nueva', 'calle puerta nueva', undefined, undefined],
    ['FR', 'rue porte dijeaux bordeaux', 'rue porte dijeaux bordeaux', undefined, undefined],
    // Flats.
    ['FR', '12 rue de la paix porte 3 paris', 'rue de la paix paris', '12', '3'],
    ['FR', '12 rue de l\'eglise escalier b', 'rue de l eglise', '12', 'b'],
    ['IT', 'via roma 5 scala b milano', 'via roma milano', '5', 'b'],
    ['ES', 'calle mayor 5 escalera 2 madrid', 'calle mayor madrid', '5', '2'],
    // The type stands last here, so a suite is no name.
    ['CA', '10020 100 st suite 5', '100 st', '10020', '5'],
  ])('%s: %s', (country, query, text, number, unit) => {
    const h = buildHypotheses(query, { countries: [country] })[0]!
    expect([h.search.text, h.houseNumber?.number, h.unit?.value]).toEqual([text, number, unit])
  })
})

describe('reference queries from the architecture ADR', () => {
  it('1600 pennsy: house number 1600, Tier 1 query pennsy', () => {
    const [h, ...rest] = buildHypotheses('1600 pennsy')
    expect(rest).toEqual([])
    expect(h!.country).toBe('US')
    expect(h!.houseNumber).toEqual({ number: '1600', suffix: '' })
    expect(h!.search).toMatchObject({ text: 'pennsy', prefix: true })
    expect(h!.postcode).toBeUndefined()
  })

  it('hauptstr 12 ber: house number 12, query haupt str ber under a number-last profile', () => {
    const [h, ...rest] = buildHypotheses('hauptstr 12 ber')
    expect(rest).toEqual([])
    expect(h!.country).toBe('DE')
    expect(h!.houseNumber).toEqual({ number: '12', suffix: '' })
    expect(h!.search).toMatchObject({ text: 'haupt str ber', prefix: true })
  })

  it('10 downing st: house number 10, query downing st', () => {
    for (const context of [{}, { proximity: LONDON }, { countries: ['GB'] }]) {
      const [h, ...rest] = buildHypotheses('10 downing st', context)
      expect(rest).toEqual([])
      expect(h!.houseNumber).toEqual({ number: '10', suffix: '' })
      expect(h!.search.text).toBe('downing st')
    }
    expect(buildHypotheses('10 downing st', { proximity: LONDON })[0]!.country).toBe('GB')
  })

  it('75008 rue de: postcode 75008 stays in the query, no house number', () => {
    for (const context of [{}, { proximity: PARIS }, { countries: ['FR'] }]) {
      const [h, ...rest] = buildHypotheses('75008 rue de', context)
      expect(rest).toEqual([])
      expect(h!.country).toBe('FR')
      expect(h!.postcode).toBe('75008')
      expect(h!.houseNumber).toBeUndefined()
      expect(h!.search.text).toBe('75008 rue de')
    }
  })
})

describe('country selection order', () => {
  it('uses the explicit countries parameter first, as a filter', () => {
    const [h] = buildHypotheses('hauptstr 12 ber', { countries: ['at', 'de'], proximity: PARIS, ipCountry: 'US' })
    expect(h!.source).toBe('countries')
    expect(['AT', 'DE']).toContain(h!.country)
    expect(h!.search.countries).toEqual(['AT', 'DE'])
  })

  it('then the country containing the proximity point', () => {
    const [choice] = selectProfiles(tokenize('12 main'), { proximity: BERLIN, ipCountry: 'US' })
    expect(choice).toMatchObject({ source: 'proximity' })
    expect(choice!.profile.code).toBe('DE')
  })

  it('then CF-IPCountry', () => {
    const [choice] = selectProfiles(tokenize('12 main'), { ipCountry: 'gb' })
    expect(choice).toMatchObject({ source: 'ip' })
    expect(choice!.profile.code).toBe('GB')
  })

  it('then the language implied by a street-type word', () => {
    expect(selectProfiles(tokenize('rue de rivoli'))[0]!.profile.code).toBe('FR')
    expect(selectProfiles(tokenize('via roma 1'))[0]!.profile.code).toBe('IT')
    expect(selectProfiles(tokenize('hauptstrasse 5'))[0]!.profile.code).toBe('DE')
    // Spanish is the canonical language of Mexico and Spain; registry order picks Mexico.
    expect(selectProfiles(tokenize('calle mayor 5'))[0]!.profile.languages[0]).toBe('es')
    expect(queryLanguage(tokenize('rue de'))).toBe('fr')
  })

  it('the small word after a type that several languages share tells which it is (#313)', () => {
    const language = (q: string) => queryLanguage(tokenize(q))
    expect(['avenue des champs élysées 50', 'place de la concorde', "place d'armes 3", 'boulevard de waterloo 10'].map(language)).toEqual(['fr', 'fr', 'fr', 'fr'])
    expect(['avenida da liberdade 10', 'avenida dos aliados', 'avenida de la constitución 3', 'plaza del sol'].map(language)).toEqual(['pt', 'pt', 'es', 'es'])
    expect(['avenue of the americas', 'avenue a', 'park avenue', 'place'].map(language)).toEqual(['en', 'en', 'en', 'en'])
    // All of them count, not only the first (#325).
    expect(['av. de los insurgentes sur 1602', 'av de las américas', 'av. de la grande armée'].map(language)).toEqual(['es', 'es', 'fr'])
    // So the postcode and the number are told apart.
    expect(buildHypotheses(tokenize('75008 avenue des champs élysées 50'))[0]).toMatchObject({ country: 'FR', postcode: '75008', houseNumber: { number: '50' } })
  })

  it('reads a shortened street type at the start in the language that writes it so (#250, #252)', () => {
    const language = (q: string) => queryLanguage(tokenize(q))
    expect(['c/ mayor 10 madrid', 'C. Mayor 10, Madrid'].map(language)).toEqual(['es', 'es'])
    expect(['c.so buenos aires 10 milano', 'p.zza duomo 1 milano', 'v. dante 4 milano'].map(language)).toEqual(['it', 'it', 'it'])
    expect(language('r. augusta 10 lisboa')).toBe('pt')
    // Where the letter follows the name it is still the type there.
    expect(['trzaska c. 5 ljubljana', 'kossuth u. 5 budapest'].map(language)).toEqual(['sl', 'hu'])
    // A letter counts less than a word.
    expect(['avenue c new york', 'c street nw washington'].map(language)).toEqual(['en', 'en'])
    expect(language('rosenørns alle 9 frederiksberg c')).toBe('da')

    const text = (q: string) => buildHypotheses(tokenize(q)).map(h => h.search.text)
    expect(text('c/ mayor 10 madrid')[0]).toBe('calle mayor madrid')
    expect(text('c.so buenos aires 10 milano')[0]).toBe('corso buenos aires milano')
  })

  it('falls back to the default profile', () => {
    expect(selectProfiles(tokenize('1600 pennsy'))).toMatchObject([{ source: 'default' }])
  })

  it('never filters by proximity or IP country, only biases', () => {
    const [h] = buildHypotheses('10 downing st', { proximity: LONDON, ipCountry: 'GB' })
    expect(h!.search.countries).toBeUndefined()
    expect(h!.search.proximity).toEqual(LONDON)
  })

  it('ignores countries outside the launch set', () => {
    const [h] = buildHypotheses('1600 pennsy', { countries: ['BR', 'us'] })
    expect(h!.search.countries).toEqual(['US'])
  })
})

describe('numbered streets and the number sign (#298)', () => {
  const reads = (q: string, country = 'MX') => {
    const [h] = buildHypotheses(q, { countries: [country] })
    return [h!.search.text, h!.houseNumber ? h!.houseNumber.number + h!.houseNumber.suffix : undefined, h!.unit?.value]
  }

  it('takes the number after the type as the street\'s own', () => {
    expect(reads('calle 60 mérida')).toEqual(['calle 60 merida', undefined, undefined])
    expect(reads('calle 60, mérida')).toEqual(['calle 60 merida', undefined, undefined])
    expect(reads('c. 60 491 mérida')).toEqual(['calle 60 merida', '491', undefined])
    expect(reads('97000 calle 60 491 mérida')[1]).toBe('491')
    expect(reads('Avenida Colón, Calle 21 200B, 97070 Mérida')[1]).toBe('200b')
    expect(reads('Calle 14, Calle 12-A 382, Mérida')[1]).toBe('382')
    expect(reads('calle 60, calle 47, mérida')[1]).toBeUndefined()
    expect(reads('calle juárez 60 mérida')).toEqual(['calle juarez merida', '60', undefined])
    // Elsewhere a type can be a street of its own: the Ring in Vienna.
    expect(reads('ring 1 wien', 'AT')[1]).toBe('1')
  })

  it('reads # as the sign of a house number, and after one as the flat\'s', () => {
    expect(reads('avenida juárez #20 guadalajara')).toEqual(['ave juarez guadalajara', '20', undefined])
    expect(reads('avenida juárez # 20, guadalajara')).toEqual(['ave juarez guadalajara', '20', undefined])
    expect(reads('calle 60 #491, mérida')).toEqual(['calle 60 merida', '491', undefined])
    expect(reads('calle 5 de mayo #10 puebla')[1]).toBe('10')
    expect(reads('avenida juárez 20 #3 guadalajara')).toEqual(['ave juarez guadalajara', '20', '3'])
    expect(reads('350 5th ave #12 new york', 'US').slice(1)).toEqual(['350', '12'])
  })
})

describe('a large town typed at the end (#296)', () => {
  const large: Record<string, string[]> = { 'montreal': ['CA'], 'quebec': ['CA'], 'trois rivieres': ['CA'], 'geneve': ['CH'], 'wien': ['AT'], 'guadalajara': ['ES', 'MX'], 'paris': ['FR'], 'madrid': ['ES'] }
  const towns = { countriesOf: (name: string) => large[name] ?? [] }
  const chosen = (q: string, context = {}) => selectProfiles(tokenize(q), { towns, ...context }).map(c => `${c.profile.code} ${c.source}`)

  it('chooses between the countries that speak the language', () => {
    expect(chosen('rue sherbrooke est montréal')).toEqual(['CA town'])
    expect(chosen('10 grande allée est, québec qc')).toEqual(['CA town'])
    expect(chosen('rue des forges trois-rivières')).toEqual(['CA town'])
    expect(chosen('rue du rhône 10 genève 1204')).toEqual(['CH town'])
    expect(chosen('mariahilfer straße 10 wien')).toEqual(['AT town'])
    expect(chosen('calle mayor 5 madrid')).toEqual(['ES town'])
    expect(chosen('rue de rivoli paris')).toEqual(['FR town'])
  })

  it('is not misled by a name that ends like a street type of another language', () => {
    expect(queryLanguage(tokenize('avenue bertie albrecht paris'))).toBe('en')
    expect(queryLanguage(tokenize('boulevard de la sortie lyon'))).not.toBe('fi')
    // An ending does count where no type is written, or where it is of the same language.
    expect(queryLanguage(tokenize('mannerheimintie 5 helsinki'))).toBe('fi')
    expect(queryLanguage(tokenize('hauptstraße am alten weg'))).toBe('de')
  })

  it('takes the country where the first word is a street type with a typo in it (#320)', () => {
    const towns = { countriesOf: (name: string) => ({ warszawa: ['PL'], cuauhtemoc: ['MX'], boston: ['US'], bergen: ['NO'] } as Record<string, string[]>)[name] ?? [] }
    const read = (q: string, context = {}) => buildHypotheses(q, { towns, ...context }).map(h => `${h.country} ${h.reason}: ${h.search.text}`)
    expect(read('54 ulic polna warszawa')).toEqual(['PL primary: ulic polna warszawa', 'PL street-type-typo: polna warszawa'])
    expect(read('73 cale aldana cuauhtémoc')).toEqual(['MX primary: cale aldana cuauhtemoc', 'MX street-type-typo: calle aldana cuauhtemoc'])
    // Beside the country the visitor is in, there is room for the corrected reading only.
    expect(read('54 ulic polna warszawa', { ipCountry: 'US' })).toEqual(['US primary: ulic polna warszawa', 'PL street-type-typo: polna warszawa'])
    // No street type there, whatever the town.
    for (const q of ['viva polska warszawa', 'color line bergen', '100 broadwey boston'])
      expect(read(q)[0]).toStartWith('US primary')
  })

  it('reads R. before a street of Quebec as rue (#250)', () => {
    expect(buildHypotheses('4664 R. Saint-Denis, Montréal', { countries: ['CA'] }).map(h => [h.search.text, h.houseNumber?.number])).toEqual([['rue st denis montreal', '4664']])
  })

  it('takes the country of a large town where people shorten one of the words so (#333)', () => {
    const towns = { countriesOf: (name: string) => ({ hamburg: ['DE'], kobenhavn: ['DK'], boston: ['US'], valencia: ['ES', 'VE'], london: ['GB'] } as Record<string, string[]>)[name] ?? [] }
    const read = (q: string, context = {}) => buildHypotheses(q, { towns, ...context }).map(h => `${h.country} ${h.reason}: ${h.search.text}`)
    expect(read('gr. bleichen 10 hamburg')).toEqual(['DE primary: gr bleichen hamburg'])
    expect(read('Große Bleichen 10, Hamburg')).toEqual(['DE primary: grosse bleichen hamburg'])
    // From the United States both readings ask for the same words, and the German short forms still count.
    expect(buildHypotheses('gr. bleichen 10 hamburg', { towns, ipCountry: 'US' }).map(h => [h.country, h.alsoIn, h.search.text])).toEqual([['US', 'DE', 'gr bleichen hamburg']])
    // Neither the town nor the word is enough alone.
    for (const q of ['bleichen 10 hamburg', 'gr bleichen 10', 'gr. bleichen 10 boston'])
      expect(read(q)[0]).toStartWith('US primary')
  })

  it('reads a street type written out for the country of the large town as well (#466)', () => {
    const towns = { countriesOf: (name: string) => ({ 'san diego': ['US'], 'lyon': ['FR'] } as Record<string, string[]>)[name] ?? [] }
    const read = (q: string, context = {}) => buildHypotheses(q, { towns, ...context }).map(h => `${h.country}: ${h.search.text}`)
    expect(read('el camino real san diego')).toEqual(['MX: el cno real san diego', 'US: el camino real san diego'])
    expect(buildHypotheses('el camino real san diego', { towns }).map(h => [h.country, h.spokenIn?.includes(h.country) ?? false])).toEqual([['MX', true], ['US', false]])
    expect(read('el camino real san diego', { ipCountry: 'US' })[0]).toBe('US: el camino real san diego')
    expect(read('rue de marseille lyon')).toEqual(['FR: rue de marseille lyon'])
  })

  it('tells which of two countries has the town by the region typed after it (#462)', () => {
    const towns = { countriesOf: (name: string) => ({ london: ['GB', 'CA'], toronto: ['CA'] } as Record<string, string[]>)[name] ?? [] }
    const read = (q: string) => buildHypotheses(q, { towns }).map(h => `${h.country}: ${h.search.text}`)
    expect(read('oxford street london ontario')).toEqual(['CA: oxford st london on'])
    expect(read('king street toronto ontario')).toEqual(['CA: king st toronto on'])
    expect(read('oxford street london')).toEqual(['US: oxford st london'])
    expect(read('king street ontario')).toEqual(['US: king st ontario'])
  })

  it('believes a large town before a word that only ends like a street type of another language (#465)', () => {
    const towns = { countriesOf: (name: string) => ({ manchester: ['GB'], leeds: ['GB'], oslo: ['NO'], wien: ['AT'], birmingham: ['GB', 'US'] } as Record<string, string[]>)[name] ?? [] }
    const read = (q: string, context = {}) => buildHypotheses(q, { towns, ...context }).map(h => `${h.country}: ${h.search.text}`)
    expect(read('deansgate manchester')).toEqual(['GB: deansgate manchester', 'NO: deans gata manchester'])
    expect(read('deansgate 10 manchester')[0]).toBe('GB: deansgate manchester')
    // From the United States both readings ask for the same words, so it is one search.
    expect(buildHypotheses('briggate leeds', { towns, ipCountry: 'US' }).map(h => [h.country, h.alsoIn, h.search.text])).toEqual([['US', 'GB', 'briggate leeds']])
    // The town speaks it, the type is a word of its own, no town says anything, or two countries have it.
    expect(read('storgate oslo')).toEqual(['NO: stor gata oslo'])
    expect(read('storgate')).toEqual(read('storgate', { towns: undefined }))
    expect(read('storgate birmingham')).toEqual(['NO: stor gata birmingham'])
  })

  it('reads a query that opens with an article Spain leaves out as Spanish too, in a large town there (#463)', () => {
    const towns = { countriesOf: (name: string) => ({ 'barcelona': ['ES'], 'madrid': ['ES'], 'los angeles': ['US'], 'wien': ['AT'] } as Record<string, string[]>)[name] ?? [] }
    const read = (q: string, context = {}) => buildHypotheses(q, { towns, ...context }).map(h => `${h.country}: ${h.search.text}`)
    expect(read('las ramblas barcelona')).toEqual(['US: las ramblas barcelona', 'ES: ramblas barcelona'])
    expect(read('las ramblas barcelona', { ipCountry: 'GB' })).toEqual(['GB: las ramblas barcelona', 'ES: ramblas barcelona'])
    expect(read('las ramblas barcelona', { ipCountry: 'ES' })).toEqual(['ES: ramblas barcelona'])
    for (const q of ['las vegas', 'la jolla los angeles', 'la mode wien', 'ramblas barcelona', 'barcelona'])
      expect([q, read(q)]).toEqual([q, [`US: ${q}`]])
  })

  it('names the countries that speak the language of the street type (#320)', () => {
    const spoken = (q: string, context = {}) => buildHypotheses(q, context)[0]!.spokenIn
    expect(spoken('via pontida mil')).toEqual(expect.arrayContaining(['IT']))
    expect(spoken('via pontida mil', { countries: ['IT'] })).toBeUndefined()
    // English is spoken where most of the streets are, and `polna` tells nothing.
    expect(spoken('100 main street bos')).toBeUndefined()
    expect(spoken('polna war')).toBeUndefined()
  })

  it('takes a French compass word for a sign too, but only with such a town (#250)', () => {
    expect(chosen('sherbrooke ouest montreal')).toEqual(['CA town'])
    expect(chosen('5000 sherbrooke est montréal qc')).toEqual(['CA town'])
    expect(chosen('sherbrooke ouest montreal', { ipCountry: 'US' })).toEqual(['US ip', 'CA town'])
    expect(chosen('sherbrooke ouest montreal', { ipCountry: 'CA' })).toEqual(['CA ip'])
    // Not in a town that speaks no French, without a town, or as the first or the unfinished word.
    expect(chosen('nord wien')).toEqual(['US default'])
    expect(chosen('mitte nord wien')).toEqual(['US default'])
    expect(chosen('sherbrooke ouest')).toEqual(['US default'])
    expect(chosen('ouest montreal')).toEqual(['US default'])
    expect(chosen('sherbrooke montreal')).toEqual(['US default'])
  })

  it('says nothing where two of them have the town, or it is not at the end', () => {
    expect(chosen('calle reforma guadalajara')).toEqual(['MX language'])
    expect(chosen('rue de montréal lyon')).toEqual(['FR language'])
    // Written out, the type says more than the town, whose country comes second (#466).
    expect(chosen('rue wien')).toEqual(['FR language', 'AT town'])
    // English is spoken in Canada, but no word here says it is English.
    expect(chosen('12 main montreal')).toEqual(['US default'])
  })

  it('is a second reading beside the country the person is in', () => {
    expect(chosen('rue sherbrooke est montréal', { ipCountry: 'FR' })).toEqual(['FR ip', 'CA town'])
    expect(chosen('rue sherbrooke est montréal', { ipCountry: 'US' })).toEqual(['US ip', 'CA town'])
    expect(chosen('rue sherbrooke est montréal', { ipCountry: 'CA' })).toEqual(['CA ip'])
    expect(chosen('rue de rivoli paris', { ipCountry: 'FR' })).toEqual(['FR ip'])
    expect(chosen('rue sherbrooke est montréal', { countries: ['FR'] })).toEqual(['FR countries'])
  })
})

describe('number position', () => {
  it('reads a leading number as the house number in number-first profiles', () => {
    expect(buildHypotheses('221b baker st', { countries: ['GB'] })[0]!.houseNumber).toEqual({ number: '221', suffix: 'b' })
    expect(buildHypotheses('12 rue de la paix', { countries: ['FR'] })[0]!.houseNumber).toEqual({ number: '12', suffix: '' })
  })

  it('reads the number after the street words as the house number in number-last profiles', () => {
    const [h] = buildHypotheses('straße des 17. juni 31', { countries: ['DE'] })
    expect(h!.houseNumber).toEqual({ number: '31', suffix: '' })
    expect(h!.search.text).toBe('str des 17 juni')
    expect(buildHypotheses('kalverstraat 1 ', { countries: ['NL'] })[0]!.houseNumber).toEqual({ number: '1', suffix: '' })
  })

  it('reads a leading five-digit token in a French or German context as the postcode', () => {
    for (const [q, country] of [['75008 rue de', 'FR'], ['10115 berlin', 'DE']] as const) {
      const hypotheses = buildHypotheses(q, { countries: [country] })
      expect(hypotheses).toHaveLength(1)
      expect(hypotheses[0]!.postcode).toBe(q.slice(0, 5))
      expect(hypotheses[0]!.houseNumber).toBeUndefined()
    }
  })

  it('keeps house-number suffixes', () => {
    expect(buildHypotheses('hauptstr 12 a', { countries: ['DE'] })[0]!.houseNumber).toEqual({ number: '12', suffix: 'a' })
    expect(buildHypotheses('12 bis rue de la paix', { countries: ['FR'] })[0]!.houseNumber).toEqual({ number: '12', suffix: 'bis' })
  })
})

describe('query-side canonicalization', () => {
  it('splits compounds and canonicalises street types like the index side', () => {
    expect(buildHypotheses('hauptstrasse 12 ', { countries: ['DE'] })[0]!.search.text).toBe('haupt str')
    expect(buildHypotheses('1 avenue des champs elysees ', { countries: ['FR'] })[0]!.search.text).toBe('ave des champs elysees')
    expect(buildHypotheses('1600 pennsylvania avenue northwest ', { countries: ['US'] })[0]!.search.text).toBe('pennsylvania ave nw')
  })

  it('treats the last token as a prefix and never as a complete street type or region code while typing', () => {
    const [typing] = buildHypotheses('10 downing stree', { countries: ['GB'] })
    expect(typing!.search).toMatchObject({ text: 'downing stree', prefix: true })
    const [done] = buildHypotheses('10 downing street ', { countries: ['GB'] })
    expect(done!.search).toMatchObject({ text: 'downing st', prefix: false })
    const [region] = buildHypotheses('1600 pennsylvania ave nw washington dc', { countries: ['US'] })
    expect(region!.regionCode).toBeUndefined()
    expect(buildHypotheses('1600 pennsylvania ave nw washington dc ', { countries: ['US'] })[0]!.regionCode).toBe('DC')
  })

  it('searches what the register writes when a line is written the everyday way (#250)', () => {
    const text = (country: string, q: string) => buildHypotheses(q, { countries: [country] })[0]!.search.text
    expect(text('ES', 'c/ mayor 10 madrid')).toBe('calle mayor madrid')
    expect(text('MX', 'c. madero 10 puebla')).toBe('calle madero puebla')
    expect(text('IT', 'v. dante 7 milano')).toBe('via dante milano')
    expect(text('ES', 'passeig de gracia 43 barcelona')).toBe('po gracia barcelona')
    expect(text('ES', 'paseo de la castellana 100 madrid')).toBe('po castellana madrid')
    expect(text('ES', 'la rambla 50 barcelona')).toBe('rambla barcelona')
    expect(text('ES', 'ronda de la universitat 10 barcelona')).toBe('rda universitat barcelona')
    expect(text('ES', 'la rambla barc')).toBe('rambla barc')
    // Galician. Not "dos", which is two in Spanish.
    expect(text('ES', 'as teixugueiras 32 vigo')).toBe('teixugueiras vigo')
    expect(text('ES', 'rua das teixugueiras 32 vigo')).toBe('rua teixugueiras vigo')
    expect(text('ES', 'calle dos de mayo 3 madrid')).toBe('calle dos mayo madrid')
    expect(text('ES', 'la cor')).toBe('la cor')
    expect(text('ES', 'la ')).toBe('la')
    expect(text('PL', 'ul. florianska 10 krakow')).toBe('florianska krakow')
    expect(text('CA', '1000 rue sherbrooke ouest montreal')).toBe('rue sherbrooke o montreal')
    // A letter inside the line, a word still being typed, and a type alone stay.
    expect(text('ES', 'bloque c mayor 10')).toBe('bloque c mayor')
    expect(text('ES', 'calle de')).toBe('calle de')
    expect(text('PL', 'ul ')).toBe('ul')
    // Verification compares whole names, so it keeps every word.
    expect(buildHypotheses('ul. Floriańska 10 ', { countries: ['PL'] })[0]!.words).toBe('ul florianska')
  })

  it('also searches a name in its other spelling (#253)', () => {
    const second = (country: string, q: string) => buildHypotheses(q, { countries: [country] })[1]
    expect(second('US', 'mlk dr atlanta')).toMatchObject({ reason: 'other-spelling', search: { text: 'martin luther king dr atlanta' } })
    expect(second('US', 'martin luther king jr blvd lubbock')!.search.text).toBe('mlk jr blvd lubbock')
    expect(second('US', '100 jfk blvd philadelphia')).toMatchObject({ search: { text: 'john f kennedy blvd philadelphia' }, houseNumber: { number: '100' } })
    // An official short ending (#301), before the reading for Great Britain.
    expect(second('US', '12 manchester xing waunakee')).toMatchObject({ reason: 'other-spelling', search: { text: 'manchester crossing waunakee' }, houseNumber: { number: '12' } })
    expect(buildHypotheses('regency rdg east')[1]).toMatchObject({ reason: 'other-spelling' })
    // A short form is a whole word: the `ridge` of `regency rdg` does not begin Ridgecrest. What follows one is still being typed.
    expect(second('US', 'regency rdg')).toMatchObject({ search: { text: 'regency ridge', prefix: false } })
    expect(second('US', 'kennedy hts madi')).toMatchObject({ search: { text: 'kennedy heights madi', prefix: true } })
    expect(second('US', '100 main st louisville ky')).toBeUndefined()
    expect(second('GB', 'manchester xing')).toBeUndefined()
    // A possessive, whether its apostrophe is typed or not.
    expect(second('GB', 'kings road london')!.search).toMatchObject({ text: 'king s rd london', typos: false })
    expect(second('GB', "king's road london")!.search.text).toBe('kings rd london')
    expect(second('GB', 'st marys rd southampton')!.search.text).toBe('st mary s rd southampton')
    // Nothing to add: no other form, a title's letters that are the street type, a short or double s.
    for (const [country, q] of [['GB', 'high street oxford'], ['US', '12 maple dr austin'], ['GB', 'gas street birmingham'], ['GB', 'cross street manchester'], ['FR', 'rue des fleurs paris']] as const)
      expect(second(country, q), q).toBeUndefined()
  })

  it('reads a block of Mannheim as a street, however it is written (#250)', () => {
    for (const q of ['K1, 5 Mannheim', 'k1 5 mannheim', 'k 1 5 mannheim', 'K 1, 5, 68159 Mannheim'])
      expect(buildHypotheses(q, { countries: ['DE'] })[0]).toMatchObject({ search: { text: expect.stringMatching(/^k 1 (68159 )?mannheim$/) }, houseNumber: { number: '5' } })
    const [block] = buildHypotheses('k 1 mannheim', { countries: ['DE'] })
    expect(block!.search.text).toBe('k 1 mannheim')
    expect(block!.houseNumber).toBeUndefined()
    // Only in Germany, and only where the line opens with one.
    expect(buildHypotheses('k1 5 paris', { countries: ['FR'] })[0]!.search.text).toBe('k1 paris')
    expect(buildHypotheses('hauptstr. a 4 berlin', { countries: ['DE'] })[0]!.search.text).not.toContain('a 4')
  })

  it('also searches a town by the name its register has', () => {
    const second = (country: string, q: string) => buildHypotheses(q, { countries: [country] })[1]
    expect(second('NL', 'kerkstraat 10 den haag')).toMatchObject({ reason: 'other-spelling', search: { text: 'kerk str s gravenhage' }, houseNumber: { number: '10', suffix: '' } })
    expect(second('NL', 'kerkstraat 10, 2514 KP Den Haag ')!.search.text).toBe('kerk str 2514kp s gravenhage')
    expect(second('IT', 'via condotti 10 rome')!.search.text).toBe('via condotti roma')
    // The street may still be mistyped.
    expect(second('IT', 'via condoti 10 rome')!.search.typos).toBeUndefined()
    expect(second('IT', 'via venice 5 milan')!.search.text).toBe('via venice milano')
    expect(second('CH', 'rue du rhone 10 geneva')!.search.text).toBe('rue du rhone geneve')
    // Read as the capital at once, as `cdmx` is (#434).
    expect(buildHypotheses('avenida juarez 50 mexico city', { countries: ['MX'] })[0]!.search.text).toBe('ave juarez ciudad de mexico')
    // Not the word that opens the line, a part of one, another country's town or one still being typed.
    for (const [country, q] of [['NL', 'den haag'], ['NL', 'den haagstraat 5 heerlen'], ['US', 'main street 10 rome'], ['AT', 'mariahilfer strasse 10 vien']] as const)
      expect(second(country, q), q).toBeUndefined()
  })

  it('never reads the letter that opens a town as part of the house number', () => {
    const first = (q: string) => buildHypotheses(q, { countries: ['NL'] })[0]!
    for (const q of ["hinthamerstraat 10 's-hertogenbosch", 'hinthamerstraat 10 s-hertogenbosch', 'hinthamerstraat 10 ’s-hertogenbosch'])
      expect(first(q), q).toMatchObject({ houseNumber: { number: '10', suffix: '' }, search: { text: 'hinthamer str s hertogenbosch' } })
    expect(first("dorpsstraat 5 't harde").houseNumber).toEqual({ number: '5', suffix: '' })
    expect(first('damrak 12 a amsterdam').houseNumber).toEqual({ number: '12', suffix: 'a' })
  })

  it('searches a Mexican state by its name when its short form is typed (#249)', () => {
    const text = (q: string) => buildHypotheses(q, { countries: ['MX'] })[0]!.search.text
    expect(text('avenida juarez 50 cdmx')).toBe('ave juarez ciudad de mexico')
    expect(text('madero 10 df ')).toBe('madero ciudad de mexico')
    expect(text('av vallarta 1500 guadalajara jal ')).toBe('ave vallarta guadalajara jalisco')
    // Still being typed ("jalapa"), and words that are not only a state.
    expect(text('hidalgo 5 jal')).toBe('hidalgo jal')
    expect(text('col roma 5 ')).toBe('col roma')
  })

  it("reads the old name of Mexico's capital where it closes an address (#429)", () => {
    const text = (q: string) => buildHypotheses(q, { countries: ['MX'] })[0]!.search.text
    const read = (q: string) => buildHypotheses(q, { countries: ['MX'] })[0]!.houseNumber
    expect(text('tamaulipas 150 condesa distrito federal 06170')).toBe('tamaulipas condesa ciudad de mexico 06170')
    expect(text('tamaulipas 150 distrito federal')).toBe('tamaulipas ciudad de mexico')
    expect(text('reforma 222, mexico, d. f. 06600')).toBe('reforma ciudad de mexico 06600')
    for (const q of ['reforma 222 mexico d.f.', 'reforma 222 mexico df', 'reforma 222 mexico distrito federal', 'reforma 222 df', 'reforma 222 cdmx', 'reforma 222 mexico cdmx']) {
      expect(text(q), q).toBe('reforma ciudad de mexico')
      expect(read(q), q).toEqual({ number: '222', suffix: '' })
    }
    // The `d` belongs to the region, not to the number.
    expect(read('tamaulipas 150 d.f.')).toEqual({ number: '150', suffix: '' })
    expect(text('avenida tulum 200 cancun q. roo ')).toBe('ave tulum cancun quintana roo')
    // Villages and streets of that name.
    for (const q of ['ejido distrito federal', 'calle distrito federal', 'calle distrito federal 88747', 'distrito federal'])
      expect(text(q), q).toBe(q)
    expect(text('calle distrito federal reynosa')).toBe('calle distrito federal reynosa')
    expect(text('calle distrito federal 100 reynosa')).toBe('calle distrito federal reynosa')
    expect(text('distrito federal 12 reynosa')).toBe('distrito federal reynosa')
  })

  it('keeps postcodes in the query in compact form and removes units', () => {
    const [h] = buildHypotheses('10 downing st, london sw1a 2aa', { countries: ['GB'] })
    expect(h!.postcode).toBe('sw1a2aa')
    // Britain's street register has the first half only (#286).
    expect(h!.search.text).toBe('downing st london sw1a')
    const [unit] = buildHypotheses('350 5th ave apt 5 ', { countries: ['US'] })
    expect(unit!.unit).toEqual({ designator: 'apt', value: '5' })
    expect(unit!.search.text).toBe('5th ave')
  })

  it('reads an ordinal as the street it counts, however much of the type is typed (#239)', () => {
    const read = (q: string, country = 'US') => {
      const [first] = buildHypotheses(q, { countries: [country] })
      return [first!.search.text, first!.houseNumber?.number]
    }
    for (const q of ['23rd street', '5th avenue', '23rd', '23rd s', '5th ave', '111th st'])
      expect(read(q)[1], q).toBeUndefined()
    expect(read('23rd street')[0]).toStartWith('23rd')
    expect(read('10 23rd street')[1]).toBe('10')
    // Not how English counts, or not English: the number of a house and its letters.
    expect(read('23th main')[1]).toBe('23')
    expect(read('10nd main')[1]).toBe('10')
    expect(read('12b main street')[1]).toBe('12')
  })

  it('reads the house number after a postcode that opens the query (#286)', () => {
    const read = (q: string, country?: string) => buildHypotheses(q, country ? { countries: [country] } : {}).map(h => [h.postcode, h.houseNumber?.number, h.search.text])
    expect(read('1012 lg 1', 'NL')).toEqual([['1012lg', '1', '1012lg']])
    expect(read('3511 ce 5 utrecht', 'NL')).toEqual([['3511ce', '5', '3511ce utrecht']])
    expect(read('sw1a 2aa 10 downing street', 'GB')).toEqual([['sw1a2aa', '10', 'sw1a downing street'], ['sw1a2aa', '10', 'downing street']])
    expect(read('m5h 2n2 100 queen st w ', 'CA')[0]).toEqual(['m5h2n2', '100', 'm5h queen st w'])
    expect(read('00186 roma via del corso 10', 'IT').map(r => r[2])).toEqual(['00186 roma via del corso', 'roma via del corso'])
    expect(read('10118 350 5th ave ', 'US')).toEqual([['10118', '350', '10118 5th ave'], ['10118', '350', '5th ave']])
    // One number before a numbered street stays the house's.
    expect(read('10118 42 st', 'US')[0]![1]).toBe('10118')
    expect(read('sw1a 2aa', 'GB')).toEqual([['sw1a2aa', undefined, 'sw1a2aa']])
  })

  it('takes the country from a full British or Canadian postcode (#286)', () => {
    const country = (q: string, context = {}) => buildHypotheses(q, context)[0]!.country
    expect(country('221b baker street nw1 6xe')).toBe('GB')
    expect(country('10 downing street sw1a2aa', { ipCountry: 'FR' })).toBe('GB')
    expect(country('100 queen st w m5h 2n2')).toBe('CA')
    expect(buildHypotheses('221b baker street nw1 6xe').map(h => h.search.countries)).toEqual([['GB']])
    expect(country('10 downing street sw1a 2aa', { countries: ['US'] })).toBe('US')
    for (const q of ['10 main st b2 2nd floor', '1200 nw 23rd st', '350 5th ave', 'apt e4 1st ave'])
      expect(country(q)).toBe('US')
  })

  it('takes the country from the way a postcode is written before its town (#367)', () => {
    const read = (q: string) => {
      const [first, ...more] = buildHypotheses(q)
      return [first!.country, first!.search.text, first!.houseNumber?.number, first!.search.countries?.slice().sort().join(' '), more.length]
    }
    expect(read('Štefánikova 16, 066 01 Humenné')).toEqual(['SK', 'stefanikova 06601 humenne', '16', 'SK', 0])
    expect(read('Hlavná 951/21, 924 01 Galanta')).toEqual(['SK', 'hlavna 92401 galanta', '951', 'SE SK', 0])
    expect(read('Hlavná 951/21 924 01 Galanta')).toEqual(['SK', 'hlavna 92401 galanta', '951', 'SE SK', 0])
    expect(read('Komenského 376, 671 68 Šanov')).toEqual(['CZ', 'komenskeho 67168 sanov', '376', 'CZ GR SE', 0])
    expect(read('Bublava 716, 358 01 Bublava')).toEqual(['CZ', 'bublava 35801 bublava', '716', 'CZ GR SE', 0])
    expect(read('Storgatan 12, 111 20 Stockholm')).toEqual(['SE', 'stor gata 11120 stockholm', '12', 'CZ GR SE', 0])
    expect(read('Mikołaja Kopernika 2, 86-100 Świecie')).toEqual(['PL', 'mikolaja kopernika 86100 swiecie', '2', 'PL', 0])
    expect(read('3 Maja 11, 40-096 Katowice')).toEqual(['PL', '3 maja 40096 katowice', '11', 'PL', 0])
    expect(read('Av. Miguel Bombarda 119a, 2745-175 Sintra')).toEqual(['PT', 'ave miguel bombarda 2745175 sintra', '119', 'PT', 0])
    // Greek and Serbian letters tell the language, and so the side the number is on.
    expect(read('Ερμού 10, 105 63 Αθήνα').slice(0, 3)).toEqual(['GR', 'ermou 10563 athina', '10'])
    expect(read('1300 kaplara br 10, 31210 Пожега').slice(0, 3)).toEqual(['RS', '1300 kaplara 31210 pozega', '10'])
    // Numbers of an American address are no postcode, and the country asked for stays.
    for (const q of ['31-10 47th Ave, Long Island City', '100 20 mile rd detroit', '123 Main St Apt 5, Chicago', 'Suite 210, 350 5th Ave, New York'])
      expect([q, buildHypotheses(q)[0]!.country, buildHypotheses(q)[0]!.search.countries]).toEqual([q, 'US', undefined])
    expect(buildHypotheses('Hlavná 951/21, 924 01 Galanta', { countries: ['CZ'] })[0]!.search.countries).toEqual(['CZ'])
  })

  it('takes the country from a large town after a house number at the end of its street (#367)', () => {
    const towns = { countriesOf: (name: string) => ({ chorzow: ['PL'], kosice: ['SK'], chicago: ['US'], birmingham: ['GB'] })[name] ?? [] }
    const read = (q: string) => buildHypotheses(q, { towns }).slice(0, 1).map(h => [h.country, h.search.text, h.houseNumber?.number])[0]
    expect(read('11 Listopada 42, Chorzów')).toEqual(['PL', '11 listopada chorzow', '42'])
    expect(read('Hlavná 12, Košice')).toEqual(['SK', 'hlavna kosice', '12'])
    // A house number in front is an American address, and so is a country that writes it there.
    expect(read('123 Kirkwood 5, Birmingham AL')![0]).toBe('US')
    expect(read('Kirkwood 5, Birmingham')![0]).toBe('US')
  })

  it('takes AL at the end of an American address for Alabama, not for a Polish avenue (#367)', () => {
    const country = (q: string) => buildHypotheses(q)[0]!.country
    for (const q of ['100 Dauphin, Mobile AL', '200 Broadway, Homewood, AL 35209', 'Broadway, Homewood AL 35209', '1 Dexter, Montgomery, AL '])
      expect([q, country(q)]).toEqual([q, 'US'])
    for (const q of ['al. Jerozolimskie 44, Warszawa', 'Warszawa, al. Jerozolimskie 44', 'Warszawa al'])
      expect([q, country(q)]).toEqual([q, 'PL'])
  })

  it('drops house-number markers', () => {
    const [h] = buildHypotheses('str lipscani nr 5 ', { countries: ['RO'] })
    expect(h!.houseNumber).toEqual({ number: '5', suffix: '' })
    expect(h!.search.text).toBe('str lipscani')
  })
})

describe('ambiguity rules', () => {
  it('asks for streets by the ZIP of a ZIP+4 (#345)', () => {
    const [h] = buildHypotheses(tokenize('10 Main St, Springfield, IL 62701-1234'), { countries: ['US'] })
    expect([h!.search.text, h!.postcode, h!.postcodeWord]).toEqual(['main st springfield il 62701', '627011234', '62701'])
  })

  it('adds a postcode reading when a leading number could be either', () => {
    const hypotheses = buildHypotheses('20500 pennsylvania', { countries: ['US'] })
    expect(hypotheses).toHaveLength(2)
    expect(hypotheses[0]).toMatchObject({ reason: 'primary', houseNumber: { number: '20500' } })
    expect(hypotheses[1]).toMatchObject({ reason: 'postcode-not-number', postcode: '20500' })
    expect(hypotheses[1]!.houseNumber).toBeUndefined()
    expect(hypotheses[1]!.search.text).toBe('20500 pennsylvania')
    // When the address already carries a full trailing postcode, the leading number is only the house number.
    expect(buildHypotheses('12345 Main St, Springfield 62701', { countries: ['US'] }).map(h => [h.reason, h.search.text, h.postcode])).toEqual([
      ['primary', 'main st springfield 62701', '62701'],
    ])
    expect(buildHypotheses('6766 Ayala Ave, Makati 1226', { countries: ['PH'] }).map(h => [h.reason, h.search.text, h.postcode])).toEqual([
      ['primary', 'ayala ave makati 1226', '1226'],
    ])
    // Freeing slot 2 lets synonyms still expand on five-digit house numbers with a trailing ZIP.
    expect(buildHypotheses('12345 MLK Blvd, Austin 78701', { countries: ['US'] }).map(h => [h.reason, h.search.text])).toEqual([
      ['primary', 'mlk blvd austin 78701'],
      ['other-spelling', 'martin luther king blvd austin 78701'],
    ])
  })

  it('adds a second profile when the IP country and the street language disagree', () => {
    const hypotheses = buildHypotheses('hauptstr 12 ber', { ipCountry: 'US' })
    expect(hypotheses.map(h => [h.country, h.reason])).toEqual([['US', 'primary'], ['DE', 'other-profile']])
    expect(hypotheses[1]!.search.text).toBe('haupt str ber')
  })

  it('does not add a second profile when the country speaks the street language', () => {
    expect(buildHypotheses('rue sherbrooke 12', { ipCountry: 'CA' })).toHaveLength(1)
    expect(buildHypotheses('bahnhofstrasse 1', { proximity: { lat: 47.37, lng: 8.54 } })).toHaveLength(1)
  })

  it('drops a second hypothesis that reads the same as the first', () => {
    expect(buildHypotheses('main 12', { countries: ['DE', 'AT'] })).toHaveLength(1)
  })

  it('never produces more than two hypotheses', () => {
    const queries = ['20500 hauptstrasse 12', '12345 rue de la paix 3, 75008', '1 2 3 4 5', 'apt 5 # 6 12 bis', 'sw1a 2aa 10 downing st', '00-950 ul marszalkowska 10/3']
    const contexts = [{}, { ipCountry: 'US' }, { proximity: BERLIN }, { countries: PROFILE_COUNTRIES.slice() }, { countries: ['US', 'DE', 'FR'] }]
    for (const q of queries) {
      for (const context of contexts)
        expect(buildHypotheses(q, context).length).toBeLessThanOrEqual(MAX_HYPOTHESES)
    }
  })

  it('adds a GB reading when uncontextualized US directionals would otherwise hide non-US English streets (#51)', () => {
    const hypotheses = buildHypotheses('east road finchley')
    expect(hypotheses.map(h => [h.country, h.reason, h.search.text])).toEqual([
      ['US', 'primary', 'e rd finchley'],
      ['GB', 'other-profile', 'east rd finchley'],
    ])
    // Explicit US context stays strictly on US.
    expect(buildHypotheses('east road finchley', { countries: ['US'] }).map(h => [h.country, h.search.text])).toEqual([
      ['US', 'e rd finchley'],
    ])
    // Without directionals or UK postcodes, GB collapses into US with no extra search,
    // including when the US reading parsed a five-digit ZIP code.
    expect(buildHypotheses('baker road finchley')).toHaveLength(1)
    expect(buildHypotheses('1600 Pennsylvania Ave Washington 20500')).toHaveLength(1)
    expect(buildHypotheses('2800 broadway st mt vernon 62864')).toHaveLength(1)
    // Keeping GB from filling slot 2 preserves synonyms, possessives and street-type typo fixes on global US ZIP queries.
    expect(buildHypotheses('100 mlk blvd austin 78701').map(h => [h.reason, h.search.text])).toEqual([
      ['primary', 'mlk blvd austin 78701'],
      ['other-spelling', 'martin luther king blvd austin 78701'],
    ])
    expect(buildHypotheses('100 kings rd austin 78701').map(h => [h.reason, h.search.text])).toEqual([
      ['primary', 'kings rd austin 78701'],
      ['other-spelling', 'king s rd austin 78701'],
    ])
    expect(buildHypotheses('100 woodfield cloe austin 78701').map(h => [h.reason, h.search.text])).toEqual([
      ['primary', 'woodfield cloe austin 78701'],
      ['street-type-typo', 'woodfield cl austin 78701'],
    ])
    // Directional English queries with a five-digit number still keep the GB reading.
    expect(buildHypotheses('100 East Rd 12345').map(h => [h.country, h.search.text])).toEqual([
      ['US', 'e rd 12345'],
      ['GB', 'east rd 12345'],
    ])
  })

  it('does not double a register town name that is already present in full', () => {
    expect(buildHypotheses('100 Osmena Blvd, Cebu City 6000', { countries: ['PH'] }).map(h => h.search.text)).toEqual([
      'osmena blvd cebu city 6000',
    ])
    expect(buildHypotheses('9 32nd St, Bonifacio Global City 1634', { countries: ['PH'] }).map(h => h.search.text)).toEqual([
      '32nd st bonifacio global city 1634',
      '32nd st bgc 1634',
    ])
    // Short everyday town aliases still expand to the register town name.
    expect(buildHypotheses('100 Osmena Blvd, Cebu 6000', { countries: ['PH'] }).map(h => [h.reason, h.search.text])).toEqual([
      ['primary', 'osmena blvd cebu 6000'],
      ['other-spelling', 'osmena blvd cebu city 6000'],
    ])
    expect(buildHypotheses('9 32nd St, Global City 1634', { countries: ['PH'] }).map(h => [h.reason, h.search.text])).toEqual([
      ['primary', '32nd st global city 1634'],
      ['other-spelling', '32nd st bonifacio global city 1634'],
    ])
  })

  it('keeps Philippine street initials, Unit 5F, and house number suffixes intact (#406)', () => {
    const [mf] = buildHypotheses('123 M. F. Jhocson St, Manila', { countries: ['PH'] })
    expect(mf).toMatchObject({ houseNumber: { number: '123', suffix: '' }, search: { text: 'm f jhocson st manila' } })
    expect(mf!.unit).toBeUndefined()

    const [houseF] = buildHypotheses('12F Ayala Ave, Makati 1226', { countries: ['PH'] })
    expect(houseF).toMatchObject({ houseNumber: { number: '12', suffix: 'f' }, postcode: '1226', search: { text: 'ayala ave makati 1226' } })
    expect(houseF!.unit).toBeUndefined()

    const [unitF] = buildHypotheses('Unit 5F, 6766 Ayala Ave, Makati 1226', { countries: ['PH'] })
    expect(unitF).toMatchObject({ houseNumber: { number: '6766', suffix: '' }, unit: { designator: 'unit', value: '5f' }, unitText: 'Unit 5F' })
    expect(unitF!.floor).toBeUndefined()

    const [hyphenBlk] = buildHypotheses('Blk-105 Lot-120, Sampaguita St, Parañaque', { countries: ['PH'] })
    expect(hyphenBlk).toMatchObject({ houseNumber: { number: '', suffix: 'blk 105 lot 120' }, search: { text: 'sampaguita st paranaque' } })

    const [parkingLot] = buildHypotheses('Parking Lot 2, Ayala Ave, Makati', { countries: ['PH'] })
    expect(parkingLot!.houseNumber?.suffix).not.toBe('lot 2')
    expect(parkingLot!.search.text).toBe('parking lot ayala ave makati')
  })

  it('adds a reading with a mistyped street type corrected, keeping the words as typed first (#59)', () => {
    const readings = (q: string, country: string) => buildHypotheses(q, { countries: [country] }).map(h => [h.reason, h.search.text])
    expect(readings('woodfield cloe marshfield', 'GB')).toEqual([['primary', 'woodfield cloe marshfield'], ['street-type-typo', 'woodfield cl marshfield']])
    expect(readings('28 randolph steet boston', 'US')).toEqual([['primary', 'randolph steet boston'], ['street-type-typo', 'randolph st boston']])
    expect(readings('16 plce du havre paris', 'FR')).toEqual([['primary', 'plce du havre paris'], ['street-type-typo', 'pl du havre paris']])
    // Without a country too, and the house number is still read.
    const [, corrected] = buildHypotheses('100 chandler stretet boston')
    expect(corrected).toMatchObject({ reason: 'street-type-typo', houseNumber: { number: '100', suffix: '' }, search: { text: 'chandler st boston', prefix: true } })
  })

  it('leaves the street type alone when one was recognised, is still being typed, or could be two', () => {
    const reasons = (q: string, country = 'GB') => buildHypotheses(q, { countries: [country] }).map(h => h.reason)
    expect(reasons('cloe street marshfield')).toEqual(['primary'])
    expect(reasons('woodfield cloe')).toEqual(['primary'])
    expect(reasons('woodfield marshfield bath')).toEqual(['primary'])
    // Another first letter is another word, and two candidates do not say which is the type.
    expect(reasons('10 rose hill marshfield')).toEqual(['primary'])
    expect(reasons('cloe plce marshfield')).toEqual(['primary'])
  })

  it('returns nothing for an empty query', () => {
    expect(buildHypotheses('')).toEqual([])
    expect(buildHypotheses('  , ')).toEqual([])
  })
})

describe('a country named at the end (#264)', () => {
  const read = (q: string, context = {}) => buildHypotheses(tokenize(q), context).map(h => [h.search.text, h.search.countries?.join() ?? 'any'])

  it('is where the search looks, and not a word to look for', () => {
    expect(read('oxford street, london, uk', { ipCountry: 'US' })).toEqual([['oxford st london', 'GB']])
    expect(read('Kärntner Straße 10, Wien, Österreich')[0]![1]).toBe('AT')
    expect(read('350 5th ave, new york, ny, united states')[0]).toEqual(['5th ave new york ny', 'US'])
  })

  it('leaves the query as typed as a second reading when no comma sets it apart', () => {
    expect(read('grafton street dublin ireland')).toEqual([['grafton st dublin', 'IE'], [expect.stringContaining('ireland'), 'any']])
    expect(read('main st, holland', { ipCountry: 'US' }).map(r => r[1])).toEqual(['NL', 'any'])
    // Trailing country right after a postcode without a comma (#264, #406).
    expect(read('6766 Ayala Ave Makati 1226 Philippines')[0]).toEqual(['ayala ave makati 1226', 'PH'])
    expect(read('100 Main St Austin 78701 USA')[0]).toEqual(['main st austin 78701', 'US'])
    expect(read('221B Baker St London NW1 6XE UK')[0]).toEqual(['baker st london nw1', 'GB'])
    expect(read('100 Queen St Toronto M5V 2T6 Canada')[0]).toEqual(['queen st toronto m5v', 'CA'])
  })

  it('is sure behind a town of it that is typed in another language (#431)', () => {
    expect(read('via cavour 10 florence italy')).toEqual([['via cavour florence', 'IT'], ['via cavour firenze', 'IT']])
    expect(read('via cavour 10 florence italy', { countries: ['IT'] }).map(r => r[0])).toEqual(['via cavour florence', 'via cavour firenze'])
    expect(read('hlavna 20 kassa slovakia').map(r => r[1])).toEqual(['SK', 'SK'])
    expect(read('via cavour 10 milano italy')[1]![1]).toBe('any')
  })

  it('is not read into a street, a town or a region of that name', () => {
    for (const q of ['rue de france', 'via italia', 'albuquerque new mexico', 'stylida central greece', 'bank of ireland', 'france', 'tell us', 'market center ph', 'paseo de la reforma 222 mexico df'])
      expect(read(q).every(r => r[1] === 'any'), q).toBe(true)
  })

  it('keeps a name that is also a town in the search', () => {
    expect(read('rue de la gare luxembourg')[0]).toEqual([expect.stringContaining('luxembourg'), 'LU'])
    expect(read('rue de la gare luxembourg', { countries: ['LU'] })).toHaveLength(1)
  })

  it('never leaves the countries the request asks for', () => {
    expect(read('oxford street, london, uk', { countries: ['CA'] }).every(r => r[1] === 'CA')).toBe(true)
    expect(read('oxford street, london, uk', { countries: ['CA', 'GB'] })).toEqual([['oxford st london', 'GB']])
  })
})

describe('a house number in a part of its own between commas (#335)', () => {
  const read = (q: string, country: string) => {
    const { search, houseNumber } = buildHypotheses(q, { countries: [country] })[0]!
    return [search.text, houseNumber && Number(houseNumber.number)]
  }

  it('is the number of the street before it', () => {
    for (const [q, country, text, number] of [
      ['Viale Santuario, 10, 26012 Castelleone', 'IT', 'viale santuario 26012 castelleone', 10],
      ['Via Roma, n. 10, Torino', 'IT', 'via roma torino', 10],
      ['Via Roma, 10 Torino', 'IT', 'via roma torino', 10],
      ['Calle Mayor, nº 5, 28013 Madrid', 'ES', 'calle mayor 28013 madrid', 5],
      ['Edificio Sol, Calle Mayor, 5, Madrid', 'ES', 'edificio sol calle mayor madrid', 5],
      ['Av. Insurgentes Sur, 1602, 03940 Ciudad de México', 'MX', 'ave insurgentes sur 03940 ciudad de mexico', 1602],
      ['Calle 60, 491, Mérida', 'MX', 'calle 60 merida', 491],
      ['Gedimino pr., 10, Vilnius', 'LT', 'gedimino pr vilnius', 10],
      ['Nørrebrogade, 20, 2200 København', 'DK', 'norrebro gata 2200 kobenhavn', 20],
      ['Kalverstraat, 5, 1012 NX Amsterdam', 'NL', 'kalver str 1012nx amsterdam', 5],
      ['Main Street, 10, Springfield', 'US', 'main st springfield', 10],
    ] as const)
      expect([q, ...read(q, country)]).toEqual([q, text, number])
  })

  it('is not a postcode, a date or a street\'s own number', () => {
    for (const [q, country] of [['Via Roma, 10121 Torino', 'IT'], ['Rue de Rivoli, 75001 Paris', 'FR'], ['Nørrebrogade, 2200 København', 'DK'], ['Laugavegur, 101 Reykjavík', 'IS'], ['Hotel Sol, 5th Avenue, New York', 'US'], ['Centro, 5 de Mayo 10, Puebla', 'MX'], ['Vodičkova, Praha 1', 'CZ']] as const)
      expect([q, read(q, country)[1]]).toEqual([q, undefined])
  })
})

describe('a number behind its sign, and with two letters (#433)', () => {
  const read = (q: string, country: string) => {
    const { search, houseNumber } = buildHypotheses(q, { countries: [country] })[0]!
    return [search.text, houseNumber && houseNumber.number + houseNumber.suffix]
  }

  it('leaves the sign out of the street', () => {
    for (const [q, country, text, number] of [
      ['Rua 5 de Outubro Nr. 509, 4100-176 Porto', 'PT', 'rua 5 outubro 4100176 porto', '509'],
      ['Hauptstr. Nr. 5, Berlin', 'DE', 'haupt str berlin', '5'],
      ['Hauptstraße Hausnummer 5, Berlin', 'DE', 'haupt str berlin', '5'],
      ['Bahnhofstrasse Nr. 5, Zürich', 'CH', 'bahnhof str zurich', '5'],
      ['Kerkstraat nr. 5, Amsterdam', 'NL', 'kerk str amsterdam', '5'],
      ['Via Roma nr. 5, Milano', 'IT', 'via roma milano', '5'],
      ['Calle Mayor nr. 5, Madrid', 'ES', 'calle mayor madrid', '5'],
      ['Storgatan nr 5, Lund', 'SE', 'stor gata lund', '5'],
      ['rue de Rivoli n° 5, Paris', 'FR', 'rue de rivoli paris', '5'],
      ['rue Haute N°. 5, Bruxelles', 'BE', 'rue haute bruxelles', '5'],
    ] as const)
      expect([q, ...read(q, country)]).toEqual([q, text, number])
  })

  it('leaves a street that starts with the same letters alone', () => {
    expect(read('Nr. Voldgade 5, København', 'DK')).toEqual(['nr vold gata kobenhavn', '5'])
    expect(read('Route N 10, Poitiers', 'FR')[0]).toContain('n')
  })

  it('takes two letters behind the number for a part of it', () => {
    expect(read('Carrer d\'Anselm Clavé, 62 AB, 08186 Lliçà d\'Amunt', 'ES')).toEqual(['calle anselm clave 08186 llica amunt', '62ab'])
    expect(read('Hauptstr. 62 ab, 10115 Berlin', 'DE')).toEqual(['haupt str 10115 berlin', '62ab'])
    // A word of its own, a postcode's letters, a province, and one still typed.
    expect(read('Hauptstr. 62 ab Berlin', 'DE')[1]).toBe('62')
    expect(read('Damrak 1, 1012 AB Amsterdam', 'NL')).toEqual(['damrak 1012ab amsterdam', '1'])
    expect(read('Calle Hidalgo 5 BC, Tijuana', 'MX')[1]).toBe('5')
    expect(read('Hauptstr. 62 ab', 'DE')[1]).toBe('62')
  })
})

describe('a floor written before its word (#338)', () => {
  const read = (q: string, country: string) => {
    const { search, houseNumber, unit } = buildHypotheses(q, { countries: [country] })[0]!
    return [search.text, Number(houseNumber?.number), unit?.value]
  }

  it('is the unit, and no word of the street', () => {
    for (const [q, country, text, number, floor] of [
      ['350 5th avenue 34th floor new york', 'US', '5th ave new york', 350, '34'],
      ['350 5th Ave, 34th Floor, New York, NY 10118', 'US', '5th ave new york ny 10118', 350, '34'],
      ['350 5th ave 34th fl new york', 'US', '5th ave new york', 350, '34'],
      ['350 5th ave, suite 100, 34th floor, New York', 'US', '5th ave new york', 350, '100'],
      ['10 Downing Street, ground floor, London', 'GB', 'downing st london', 10, 'ground'],
      ['2nd Floor, 221 Baker Street, London', 'GB', 'baker st london', 221, '2'],
      ['12 rue de Rivoli, 2e étage, 75001 Paris', 'FR', 'rue de rivoli 75001 paris', 12, '2'],
      ['Hauptstraße 5, 3. OG, 10827 Berlin', 'DE', 'haupt str 10827 berlin', 5, '3'],
      ['Hauptstraße 5 EG Berlin', 'DE', 'haupt str berlin', 5, 'eg'],
      ['Kalverstraat 5, 2e verdieping, Amsterdam', 'NL', 'kalver str amsterdam', 5, '2'],
      ['Via Roma 10, 2° piano, Torino', 'IT', 'via roma torino', 10, '2'],
      ['Via Roma 10, piano 2, Torino', 'IT', 'via roma torino', 10, '2'],
      ['Váci utca 10, 2. em. 5, Budapest', 'HU', 'vaci u budapest', 10, '2 5'],
      ['Drottninggatan 5, 2 tr, Stockholm', 'SE', 'drottning gata stockholm', 5, '2'],
      ['Marszałkowska 10, 2 piętro, Warszawa', 'PL', 'marszalkowska warszawa', 10, '2'],
    ] as const)
      expect([q, ...read(q, country)]).toEqual([q, text, number, floor])
  })

  it('leaves streets, towns and states with such a word', () => {
    for (const [q, country, text] of [
      ['1 First Street, Boston', 'US', 'first st boston'],
      ['100 NE 5th FL 33132', 'US', 'ne 5th fl 33132'],
      ['Straße des 17. Juni 135, Berlin', 'DE', 'str des 17 juni berlin'],
      ['Hauptstraße 5 Eg', 'DE', 'haupt str eg'],
      ['Hauptstraße 5 Stock', 'DE', 'haupt str stock'],
    ] as const)
      expect([q, read(q, country)[0], read(q, country)[2]]).toEqual([q, text, undefined])
  })
})

describe('a name before the address (#341)', () => {
  const read = (q: string, country: string) => buildHypotheses(q, { countries: [country] }).map(h => [h.reason, h.search.text, h.houseNumber && Number(h.houseNumber.number), h.nameWords])

  it('is left out by a second reading, and the number is the street\'s', () => {
    for (const [q, country, whole, address, number, words] of [
      ['Hotel Sacher, Philharmonikerstraße 4, 1010 Wien', 'AT', 'hotel sacher philharmoniker str 1010 wien', 'philharmoniker str 1010 wien', 4, 2],
      ['La Fauna, Erlenmattstrasse 93, 4058 Basel', 'CH', 'la fauna erlenmatt str 4058 basel', 'erlenmatt str 4058 basel', 93, 2],
      ['Museum Ludwig, Heinrich-Böll-Platz, 50667 Köln', 'DE', 'museum ludwig heinrich boll pl 50667 koln', 'heinrich boll pl 50667 koln', undefined, 2],
      ['Rose Cottage, 5 Main Street, Oxford', 'GB', 'rose cottage main st oxford', 'main st oxford', 5, 2],
      ['Empire State Building, 350 5th Ave, New York', 'US', 'empire state 5th ave new york', '5th ave new york', 350, 3],
    ] as const)
      expect([q, read(q, country)]).toEqual([q, [['primary', whole, number, undefined], ['without-name', address, number, words]]])
  })

  it('comes before a street without a type, by its house number, and may be a flat (#350)', () => {
    for (const [q, country, address, number, words] of [
      ['Kiosk, Grandagarður 35, 101 Reykjavík', 'IS', 'grandagardur 101 reykjavik', 35, 1],
      ['Hotel Parc Naziunal, Il Fuorn 560, 7530 Zernez', 'CH', 'il fuorn 7530 zernez', 560, 3],
      ['4, Strojírenská 396, 591 01 Žďár nad Sázavou', 'CZ', 'strojirenska 59101 zdar nad sazavou', 396, 1],
      ['Room 410, Kaļķu iela 1, Rīga', 'LV', 'kalku iela riga', 1, 2],
      ['City syd, Østre Rosten 28-30, 7075 Trondheim', 'NO', 'ostre rosten 7075 trondheim', 28, 2],
      ['Pizza Roma, 12 Broadway, New York', 'US', 'broadway new york', 12, 2],
    ] as const)
      expect([q, read(q, country)[1]]).toEqual([q, ['without-name', address, number, words]])
    for (const [q, country] of [
      // The street comes first, with its number; what follows is a district or a postcode.
      ['Vodičkova 12, Praha 1, Nové Město', 'CZ'],
      ['Strojírenská 396, 591 01 Žďár nad Sázavou', 'CZ'],
      ['Herrengasse, Wien 1010, Innere Stadt', 'AT'],
      ['Budapest, Rákóczi 10', 'HU'],
    ] as const)
      expect([q, read(q, country).some(([reason]) => reason === 'without-name')]).toEqual([q, false])
  })

  it('may be the town, which stays', () => {
    expect(read('Budapest, Váci utca 10', 'HU')).toEqual([['primary', 'budapest vaci u', 10, undefined]])
    for (const [q, country] of [['Main Street, Springfield, IL', 'US'], ['Vodičkova, Praha 1', 'CZ'], ['Avenida Colón, Calle 21 200', 'MX'], ['Houston, TX', 'US']] as const)
      expect([q, read(q, country).some(([reason]) => reason === 'without-name')]).toEqual([q, false])
  })

  it('leaves out a leading building, business, or flat before the town is typed when proximity is given (#452)', () => {
    const towns = { countriesOf: (name: string) => ({ wien: ['AT'], praha: ['CZ'], budapest: ['HU'] } as Record<string, string[]>)[name] ?? [] }
    const near = { lat: 48.204, lng: 16.369 }
    const readNear = (q: string, country: string) => buildHypotheses(q, { countries: [country], proximity: near, towns }).map(h => [h.reason, h.search.text, h.houseNumber && Number(h.houseNumber.number), h.nameWords])
    for (const [q, country, address, number, words] of [
      ['Hotel Sacher, Philharmonikerstraße 4', 'AT', 'philharmoniker str', 4, 2],
      ['Museum Ludwig, Heinrich-Böll-Platz', 'DE', 'heinrich boll platz', undefined, 2],
      ['Room 410, Kaļķu iela 1', 'LV', 'kalku iela', 1, 2],
      ['Kiosk, Grandagarður 35', 'IS', 'grandagardur', 35, 1],
      ['4, Strojírenská 396', 'CZ', 'strojirenska', 396, 1],
      ['Rose Cottage, 5 Main Street', 'GB', 'main street', 5, 2],
      ['Empire State Building, 350 5th Ave', 'US', '5th ave', 350, 3],
      ['Acme Corp, Suite 4, 419 Main St', 'US', 'main st', 419, 4],
    ] as const)
      expect([q, readNear(q, country)[1]]).toEqual([q, ['without-name', address, number, words]])
    // City-first countries (HU), leading big towns, numbered big-town districts, and intersections stay untouched.
    for (const [q, country] of [
      ['Budapest, Váci utca 10', 'HU'],
      ['Wien, Philharmonikerstraße 4', 'AT'],
      ['Vodičkova, Praha 1', 'CZ'],
      ['Avenida Colón, Calle 21 200', 'MX'],
      ['Main Street, Springfield', 'US'],
    ] as const)
      expect([q, readNear(q, country).some(([reason]) => reason === 'without-name')]).toEqual([q, false])
  })
})

describe('a flat before the house number in Canada (#342)', () => {
  const read = (q: string, country: string) => {
    const { houseNumber, unit } = buildHypotheses(q, { countries: [country] })[0]!
    return [`${houseNumber?.number}${houseNumber?.suffix}`, unit?.value]
  }

  it('is the first of two numbers, but not of a run of houses, nor in Queens', () => {
    expect(read('314-41105 Tantalus Road, Squamish V8B 0N3', 'CA')).toEqual(['41105', '314'])
    expect(read('1200-55 Metcalfe St, Ottawa', 'CA')).toEqual(['55', '1200'])
    expect(read('12-14 rue Principale, Laval', 'CA')).toEqual(['12-14', undefined])
    expect(read('37-12 75th St, Queens', 'US')).toEqual(['37-12', undefined])
  })
})

describe('a mark between two vowels in the United States (#485)', () => {
  const read = (q: string, country: string) => buildHypotheses(q, { countries: [country] }).map(h => h.search.text)

  it.each(['ʻ', 'ʼ', '‘', '’', '\'', '`'])('is left out, and the text as typed is the second reading: %s', (mark) => {
    expect(read(`kapi${mark}olani blvd honolulu`, 'US')).toEqual(['kapiolani blvd honolulu', 'kapi olani blvd honolulu'])
  })

  it('also in towns, in one word twice, after a macron and while typing', () => {
    expect(read('Kāneʻohe', 'US')[0]).toBe('kaneohe')
    expect(read('94-800 Ukeʻe St, Waipahu', 'US')[0]).toBe('ukee st waipahu')
    expect(read('Aʻaliʻi Pl', 'US')[0]).toBe('aalii pl')
    expect(buildHypotheses('75 Ali\'i', { countries: ['US'] })[0]!.search).toMatchObject({ text: 'alii', prefix: true })
  })

  it('but not beside a consonant, nor in another country', () => {
    expect(read('12 O\'Connor St', 'US')[0]).toBe('o connor st')
    expect(read('D\'Iberville', 'US')[0]).toBe('d iberville')
    expect(read('via de\'amicis 4 milano', 'IT')[0]).toBe('via de amicis milano')
  })
})
