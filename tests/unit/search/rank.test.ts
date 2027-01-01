import type { RankCandidate } from '../../../app/Search/rank'
import type { Resolution } from '../../../app/Search/resolveHouseNumber'
import type { StreetDocument, StreetHit } from '../../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { foldText } from '../../../app/Search/normalize'
import { agreementOf, firstNameLeftOut, isNamedCity, linkWordsLeftOut, nameInQuery, nameMatch, phraseInQuery, rank, typeLeftOut } from '../../../app/Search/rank'

const doc = (id: string, extra: Partial<StreetDocument> = {}): StreetDocument =>
  ({ id, kind: 'street', name: id, locality: ['x'], country: 'US', location: { lat: 0, lng: 0 }, importance: 100, ...extra })
const hit = (id: string, textScore: number, extra: Partial<StreetDocument> = {}, distanceMeters?: number): StreetHit =>
  ({ document: doc(id, extra), textScore, typos: 0, ...(distanceMeters !== undefined ? { distanceMeters } : {}) })
const res = (numberHit: Resolution['numberHit'], houseNumber = '1600'): Resolution =>
  ({ confidence: numberHit === 'exact' ? 'rooftop' : numberHit === 'none' ? 'street' : 'interpolated', accuracy: 'rooftop', numberHit, location: null, sources: [], houseNumber })

describe('ranking (#51)', () => {
  it('takes an initial for the first name of the street, so the town typed decides (#346)', () => {
    const garibaldi = (own: string, locality: string[]) => ({ name: 'corso giuseppe garibaldi', name_alt: [], locality, display: { street: 'Corso Giuseppe Garibaldi', locality: own }, country: 'IT', kind: 'street' as const })
    const words = 'corso g garibaldi milano'.split(' ')
    expect(agreementOf(words, garibaldi('Milano', ['milano']))).toBe(1)
    // Legnano is in the province of Milano.
    expect(agreementOf(words, garibaldi('Legnano', ['legnano', 'milano']))).toBe(0.75)
  })

  it('knows a misspelled town at the end, for a little less than one spelled right (#411)', () => {
    const street = (q: string, name: string, own: string, locality: string[], country = 'IT') => agreementOf(q.split(' '), { name, locality, display: { locality: own }, country, kind: 'street' })
    // Legnano is in the province of Milano.
    for (const town of ['milaon', 'milino', 'miano']) {
      expect(street(`via pontida ${town}`, 'via pontida', 'Milano', ['milano'])).toBe(0.925)
      expect(street(`via pontida ${town}`, 'via pontida', 'Legnano', ['legnano', 'milano'])).toBe(0.5)
    }
    expect(street('via pontida miano', 'via pontida', 'Miano', ['miano'])).toBe(1)
    // The street typed right comes before the town typed right.
    expect(street('calle allende caauhtemoc', 'calle allende', 'Cuauhtémoc', ['cuauhtemoc'], 'MX')).toBeGreaterThan(street('calle allende caauhtemoc', 'calle cuauhtemoc', 'Allende', ['allende'], 'MX'))
    // Neither a street's own last word nor a short word is a town misspelled.
    expect([street('via milani', 'via milani', 'Milano', ['milano']), street('via roma ro', 'via roma', 'Rho', ['rho'])]).toEqual([0.95, 0.5])
  })

  it('reads a region\'s code after the town typed as the region, not as the beginning of a part of town (#326)', () => {
    const main = (q: string, own: string, locality: string[], name = 'main st') => agreementOf(q.split(' '), { name, locality, region: ['massachusetts'], display: { locality: own, region: 'MA' }, country: 'US', kind: 'street' })
    expect(main('main st boston ma', 'Mattapan', ['mattapan', 'boston'], 'w main st')).toBe(0.75)
    expect(main('main st boston ma', 'Boston', ['boston'])).toBe(1)
    // Still the part of town where it is meant, and a town where none is typed before it.
    expect(main('main st boston mat', 'Mattapan', ['mattapan', 'boston'])).toBe(0.98)
    expect(main('main st mattapan ma', 'Mattapan', ['mattapan', 'boston'])).toBe(1)
    expect(main('main st ma', 'Mattapan', ['mattapan', 'boston'])).toBe(0.98)
  })

  it('puts a town typed in full before one that only begins with the word, unless that is much more important', () => {
    const street = (country: string, name: string, locality: string, importance: number): RankCandidate =>
      ({ hit: hit(locality, 1, { name, country, locality: [foldText(locality)], region: [], display: { locality }, importance }) })
    const order = (q: string, ...candidates: RankCandidate[]): string[] => rank(candidates, { hasNumber: false, hasProximity: false, queryText: q, limit: 5 }).map(r => r.hit.document.display!.locality!)
    // As production has them: the lesser town's street is the more important one.
    const polna = [street('PL', 'polna', 'Lubliniec', 426_399), street('PL', 'polna', 'Lublin', 409_199)]
    expect(order('polna lublin', ...polna)).toEqual(['Lublin', 'Lubliniec'])
    expect(order('polna lubli', ...polna)).toEqual(['Lubliniec', 'Lublin'])
    expect(order('polna lublini', ...polna)[0]).toBe('Lubliniec')
    expect(order('main st spring', street('US', 'main st', 'Spring', 150_000), street('US', 'main st', 'Springfield', 600_000))).toEqual(['Springfield', 'Spring'])
  })

  it('reads a town without what its register adds in brackets or after a comma', () => {
    const berg = (locality: string, importance: number): RankCandidate =>
      ({ hit: hit(locality, 1, { name: 'berg str', name_alt: ['bergstrasse'], country: 'DE', locality: [foldText(locality)], region: [], display: { locality }, importance }) })
    const towns = [berg('Hallenberg', 426_097), berg('Halle (Westf.)', 439_477), berg('Halle (Saale), Stadt', 405_005), berg('Steinbach-Hallenberg, Kurort', 398_747)]
    const order = (q: string): string[] => rank(towns, { hasNumber: false, hasProximity: false, queryText: q, limit: 5 }).map(r => r.hit.document.display!.locality!)
    expect(order('bergstrasse halle')).toEqual(['Halle (Westf.)', 'Halle (Saale), Stadt', 'Hallenberg', 'Steinbach-Hallenberg, Kurort'])
    expect(order('bergstrasse halle saale')[0]).toBe('Halle (Saale), Stadt')
    expect(order('bergstrasse halle westf')[0]).toBe('Halle (Westf.)')
    expect(order('bergstrasse hallenb')[0]).toBe('Hallenberg')
  })

  it('counts a town less that is not in the region typed after it (#326)', () => {
    const main = (q: string, code: string, region: string) => agreementOf(q.split(' '), { name: 'main st', locality: ['boston'], region: [region], display: { locality: 'Boston', region: code }, country: 'US', kind: 'street' })
    expect([main('main st boston ma', 'MA', 'massachusetts'), main('main st boston ma', 'IN', 'indiana')]).toEqual([1, 0.75])
    expect([main('main st boston in', 'IN', 'indiana'), main('main st boston in', 'MA', 'massachusetts')]).toEqual([1, 0.75])
    expect([main('main st boston', 'IN', 'indiana'), main('main st boston m', 'IN', 'indiana')]).toEqual([1, 1])
  })

  it('counts London for a street filed under one of its boroughs (#268)', () => {
    const london = (id: string, name: string, town: string, importance: number): RankCandidate =>
      ({ hit: hit(id, 0.9, { name, country: 'GB', locality: [town.toLowerCase()], region: ['london'], display: { locality: town }, importance }) })
    const order = (q: string, candidates: RankCandidate[]): string[] =>
      rank(candidates, { hasNumber: false, hasProximity: false, queryText: q, limit: 5 }).map(r => r.id)
    const oxford = [london('new-oxford', 'new oxford st', 'London', 260_000), london('oxford', 'oxford st', 'City of Westminster', 190_000)]
    expect(order('oxford st london', oxford)).toEqual(['oxford', 'new-oxford'])
    // A state is not one city: naming New York does not name Albany.
    const state = (locality: string[], town: string) => agreementOf(['main', 'st', 'new', 'york'], { name: 'main st', locality, region: ['new york'], display: { locality: town }, country: 'US' })
    expect([state(['new york'], 'New York'), state(['albany'], 'Albany')]).toEqual([1, 0.5])
    expect(agreementOf(['kurfurstendamm', 'berlin'], { name: 'kurfurstendamm', locality: ['halensee', 'berlin'], region: ['be'], display: { locality: 'Halensee' }, country: 'DE' })).toBe(1)
  })

  it('puts a street with the small words typed before one without, all else alike (#326)', () => {
    const paris = (id: string, name: string, importance: number): RankCandidate => ({ hit: { document: { id, kind: 'street', name, locality: ['paris'], country: 'FR', location: { lat: 48.9, lng: 2.3 }, importance, display: { locality: 'Paris' } }, textScore: 1, typos: 1 } })
    const order = (q: string) => rank([paris('piat', 'rue piat', 650_000), paris('paix', 'rue de la paix', 600_000)], { hasNumber: false, hasProximity: false, queryText: q, limit: 5 }).map(r => r.id)
    expect(order('rue de la piax paris')).toEqual(['paix', 'piat'])
    expect(order('rue piax paris')).toEqual(['piat', 'paix'])
  })

  it('knows the town of a street without what says where it lies (#330)', () => {
    const street = (q: string, town: string, country: string) => agreementOf(q.split(' '), { name: 'berliner str', locality: [town], display: { locality: town }, country })
    expect(street('berliner str 10 frankfurt', 'frankfurt am main', 'DE')).toBe(1)
    expect(street('berliner str 10 frankfurt am main', 'frankfurt am main', 'DE')).toBe(1)
    expect(street('berliner str villefranche', 'villefranche sur saone', 'FR')).toBe(1)
    // Another word after the town says which one is meant, unless it is of the street or the region.
    const main = (q: string) => agreementOf(q.split(' '), { name: 'berliner str', locality: ['frankfurt am main'], region: ['he'], display: { locality: 'Frankfurt am Main', region: 'HE' }, country: 'DE' })
    expect([main('berliner str 10 frankfurt oder'), main('berliner str frankfurt oder 10'), main('berliner str frankfurt an der oder'), main('berliner str frankfurt brandenburg')]).toEqual([0.5, 0.5, 0.5, 0.5])
    expect([main('berliner str frankfurt 10'), main('frankfurt berliner str 10'), main('berliner str frankfurt a'), main('berliner str frankfurt hessen'), main('berliner str frankfurt hess')]).toEqual([1, 1, 1, 1, 1])
    // `spring` is not Spring Valley, nor `neu` Neu Isenburg.
    expect([street('berliner str spring', 'spring valley', 'US'), street('berliner str neu isen', 'neu ulm', 'DE')]).toEqual([0.5, 0.5])

    const at = (id: string, town: string, importance: number): RankCandidate => ({ hit: { document: { id, kind: 'street', name: 'berliner str', locality: [town], country: 'DE', location: { lat: 50, lng: 8 }, importance, display: { locality: town } }, textScore: 1, typos: 0 } })
    const order = (q: string) => rank([at('oder', 'frankfurt', 500_000), at('main', 'frankfurt am main', 600_000)], { hasNumber: false, hasProximity: false, queryText: q, limit: 5 }).map(r => r.id)
    expect(order('berliner str frankfurt')).toEqual(['main', 'oder'])
    expect(order('berliner str frankfurt oder')).toEqual(['oder', 'main'])
  })

  it('knows a town of several words by all but one of them (#320)', () => {
    const town = (q: string, name: string) => agreementOf(q.split(' '), { name, locality: [], display: { locality: name }, country: 'PT', kind: 'place' })
    expect([town('salir do porto leiria', 'salir do porto'), town('salir do poro leiria', 'salir do porto'), town('salir do poro leiria', 'salir de matos')]).toEqual([1, 0.8, 0])
    // A single word says too little, and two wrong ones are another town.
    expect([town('poro leiria', 'porto'), town('saler do poro', 'salir do porto')]).toEqual([0, 0])
  })

  it('does not take the word that ends the street\'s name for the start of a town as well (#266)', () => {
    const missouri = { name: 'downing st', locality: ['unincorporated', 'stockton'], display: { locality: 'Unincorporated' }, country: 'US' }
    expect(agreementOf(['10', 'downing', 'st'], missouri)).toBe(0.5)
    // Typed after the name, it is the start of a town again.
    expect(agreementOf(['10', 'downing', 'st', 'st'], missouri)).toBe(0.75)
    expect(agreementOf(['10', 'downing', 'st', 'stockton'], missouri)).toBe(0.75)
    // Written out, it still names the town of the same name.
    // A street type counts in any of its forms, as the index spells it (#284).
    for (const type of ['avenida', 'avda', 'av', 'ave'])
      expect(agreementOf([type, 'hidalgo', 'mexico'], { name: 'ave hidalgo', name_alt: ['avenida hidalgo'], locality: ['iztapalapa'], country: 'MX' })).toBe(0.5)
    expect(agreementOf(['blvd', 'haussmann', 'paris'], { name: 'blvd haussmann', name_alt: ['boulevard haussmann'], locality: ['paris'], country: 'FR' })).toBe(1)
    expect(agreementOf(['bd', 'haussmann', 'paris'], { name: 'blvd haussmann', name_alt: ['boulevard haussmann'], locality: ['paris'], country: 'FR' })).toBe(1)
    // Quebec's compass word, read under Canada's profile or another's (#283).
    for (const ouest of ['ouest', 'o']) {
      const catherine = (name: string) => agreementOf(['rue', 'ste', 'catherine', ouest, 'montreal'], { name, locality: ['montreal'], country: 'CA' })
      expect(catherine('rue ste catherine o')).toBe(1)
      expect(catherine('rue ste catherine e')).toBe(0.5)
    }
    expect(agreementOf(['rue', 'ste', 'catherine', 'montreal'], { name: 'rue ste catherine e', locality: ['montreal'], country: 'CA' })).toBe(1)
    // One word misspelled still names the street, for less than the name as written (#282).
    const rambla = (name: string) => agreementOf(['ramblas', 'barcelona'], { name, locality: ['barcelona'], country: 'ES' })
    expect(rambla('rambla')).toBeCloseTo(0.9)
    expect(rambla('calle rambla')).toBeCloseTo(0.82)
    expect(rambla('rambla prim')).toBe(0.5)
    expect(agreementOf(['rue', 'de', 'rivol', 'paris'], { name: 'rue de rivoli', locality: ['paris'], country: 'FR' })).toBeCloseTo(0.9)
    // Another number, another first letter, a second mistake or a short word is another street.
    for (const [words, name] of [[['35th', 'ave'], '36th ave'], [['hanover', 'st'], 'canover st'], [['oxfrd', 'strret'], 'oxford street'], [['via', 'po'], 'vie po']] as const)
      expect(agreementOf(words, { name, locality: ['x'] })).toBe(0)
    expect(agreementOf(['york'], { name: 'york', locality: ['york'], country: 'US' })).toBe(1)
    // Shortened words in town names (`Ste Genevieve` for Sainte Genevieve, #411).
    expect(agreementOf(['22006', 'state', 'hwy', '32', 'ste', 'genevieve'], { kind: 'place', name: 'sainte genevieve', locality: ['sainte genevieve'], country: 'US' })).toBe(1)
    expect(agreementOf(['22006', 'state', 'hwy', '32', 'ste', 'genevieve'], { kind: 'street', name: 'state hwy 32', locality: ['sainte genevieve'], display: { locality: 'Sainte Genevieve' }, country: 'US' })).toBe(1)
    expect(agreementOf(['sault', 'ste', 'marie'], { kind: 'place', name: 'sault sainte marie', locality: ['sault sainte marie'], country: 'US' })).toBe(1)
  })

  it('puts a street named exactly as typed before a busier one whose type was left out (#267)', () => {
    const street = (id: string, name: string, alt: string[], importance: number, numberHit: Resolution['numberHit']): RankCandidate =>
      ({ hit: hit(id, 0.9, { name, name_alt: alt, country: 'NL', locality: ['amsterdam'], display: { locality: 'Amsterdam' }, importance }), resolution: res(numberHit, '20') })
    const order = (dam: Resolution['numberHit'], damstraat: Resolution['numberHit']): string => rank([
      street('damstraat', 'dam str', ['damstraat', 'dam straat'], 200, damstraat),
      street('dam', 'dam', [], 20, dam),
    ], { hasNumber: true, hasProximity: false, queryText: 'dam 20 amsterdam', limit: 5 })[0]!.hit.document.id
    expect(order('exact', 'exact')).toBe('dam')
    expect(order('none', 'none')).toBe('dam')
    // Only Damstraat has the number: that is still the better answer.
    expect(order('none', 'exact')).toBe('damstraat')
  })

  it('puts a street of that name before one that has it as another name, with a letter wrong too (#411)', () => {
    const street = (id: string, name: string, shown: string, alt: string[], importance: number, numberHit: Resolution['numberHit'] = 'exact'): RankCandidate =>
      ({ hit: hit(id, 1, { name, name_alt: alt, country: 'SI', locality: ['ljubljana'], display: { street: shown, locality: 'Ljubljana' }, importance }), resolution: res(numberHit, '4') })
    const marka = street('marka', 'ulica marka slajmerja', 'Ulica Marka Šlajmerja', ['slajmerjeva ul', 'slajmerjeva ulica'], 523_382)
    const own = (numberHit?: Resolution['numberHit']) => street('own', 'slajmerjeva ul', 'Šlajmerjeva ulica', ['slajmerjeva ulica'], 470_000, numberHit)
    const first = (queryText: string, candidates: RankCandidate[]): string => rank(candidates, { hasNumber: true, hasProximity: false, queryText, limit: 5 })[0]!.hit.document.id
    for (const q of ['4 slajmerjeva ulica ljubljana', '4 slkjmerjeva ulica ljubljana', '4 slajmerjeva ulica ljuwbljana'])
      expect([q, first(q, [marka, own()])]).toEqual([q, 'own'])
    // Unless only the other has the number.
    expect(first('4 slkjmerjeva ulica ljubljana', [marka, own('none')])).toBe('marka')
    // A name typed right is not put after one that is a letter away.
    expect(first('4 slajmerjeva ulica ljubljana', [marka, street('near', 'slajmarjeva ul', 'Šlajmarjeva ulica', [], 400_000)])).toBe('marka')
  })

  it('puts the typed one of a Place and a Plaza first, unless only the other has the number (#300)', () => {
    const street = (type: string, importance: number, numberHit: Resolution['numberHit'], country = 'US'): RankCandidate =>
      ({ hit: hit(type, 0.9, { name: 'franklin pl', name_alt: [`franklin ${type.toLowerCase()}`], country, locality: ['omaha'], display: { street: `Franklin ${type}`, locality: 'Omaha' }, importance }), resolution: res(numberHit, '12') })
    const first = (typed: string, place: Resolution['numberHit'], plaza: Resolution['numberHit'], country?: string): string => rank(
      [street('Plaza', 5000, plaza, country), street('Place', 20, place, country)],
      { hasNumber: true, hasProximity: false, queryText: `12 franklin ${typed} omaha`, limit: 5 },
    )[0]!.hit.document.id
    expect([first('place', 'exact', 'exact'), first('pl', 'none', 'none'), first('plaza', 'exact', 'exact'), first('plz', 'exact', 'exact')]).toEqual(['Place', 'Place', 'Plaza', 'Plaza'])
    expect([first('place', 'none', 'exact'), first('plaza', 'exact', 'none')]).toEqual(['Plaza', 'Place'])
    // In Spanish they are one word.
    expect(first('pl', 'exact', 'exact', 'ES')).toBe('Plaza')
  })

  it('shows a street that reads the same twice only once, and every address on it (#306)', () => {
    const stretch = (id: string, lng: number, importance: number, extra: Partial<StreetDocument['display']> = {}, numberHit?: Resolution['numberHit']): RankCandidate => ({
      hit: hit(id, 0.9, { name: 'e main st', locality: ['sun prairie'], location: { lat: 43.18, lng }, importance, display: { street: 'East Main Street', locality: 'Sun Prairie', region: 'WI', postcode: '53590', ...extra } }),
      ...(numberHit ? { resolution: res(numberHit, '300') } : {}),
    })
    const ids = (candidates: RankCandidate[], limit = 5): string[] =>
      rank(candidates, { hasNumber: candidates.some(c => c.resolution), hasProximity: false, queryText: 'east main street sun prairie', limit, shown: true }).map(r => r.hit.document.id)
    expect(ids([stretch('town', -89.17, 20), stretch('city', -89.21, 5000)])).toEqual(['city'])
    // The next result takes the place of the one left out.
    expect(ids([stretch('city', -89.21, 5000), stretch('town', -89.17, 4000), stretch('other', -89.2, 20, { postcode: '53591' })], 2)).toEqual(['city', 'other'])
    // Far apart, or written another way, they are two streets.
    expect(ids([stretch('city', -89.21, 5000), stretch('far', -88.9, 20)])).toEqual(['city', 'far'])
    expect(ids([stretch('city', -89.21, 5000), stretch('burke', -89.17, 20, { locality: 'Burke' })])).toEqual(['city', 'burke'])
    // The number is on the smaller stretch: its address comes first, and the street once.
    expect(ids([stretch('city', -89.21, 5000, {}, 'none'), stretch('town', -89.17, 20, {}, 'exact'), stretch('west', -89.25, 10, {}, 'none')])).toEqual(['town', 'city'])
  })

  it('counts a street without any known house numbers as unknown, not as a miss (#266)', () => {
    const order = (london: Partial<RankCandidate>): string[] => rank([
      { hit: hit('missouri', 0.9, {}, 6_750_000), resolution: res('exact', '10') },
      { hit: hit('london', 0.9, {}, 600), resolution: res('none', '10'), ...london },
    ], { hasNumber: true, hasProximity: true, limit: 5 }).map(r => r.id)
    expect(order({ numberUnknown: true })).toEqual(['london', 'missouri:10'])
    // Has house numbers, but not this one: the address found stays first.
    expect(order({})).toEqual(['missouri:10', 'london'])
    // At the same distance a number that was found, or estimated, beats an unknown one.
    const near = (numberHit: 'exact' | 'interpolated' | 'none') => rank([
      { hit: hit('unknown', 0.9), resolution: res('none'), numberUnknown: true },
      { hit: hit('known', 0.9), resolution: res(numberHit) },
    ], { hasNumber: true, hasProximity: false, limit: 5 })[0]!.hit.document.id
    expect([near('exact'), near('interpolated'), near('none')]).toEqual(['known', 'known', 'unknown'])
  })

  it('puts the Pennsylvania Avenue that has 1600 above those that do not', () => {
    const candidates: RankCandidate[] = [
      { hit: hit('pa-ave-pittsburgh', 0.9, { importance: 5000 }), resolution: res('none') },
      { hit: hit('pa-ave-dc', 0.9, { importance: 3000 }), resolution: res('exact') },
      { hit: hit('pa-ave-baltimore', 0.9, { importance: 4000 }), resolution: res('interpolated') },
    ]
    expect(rank(candidates, { hasNumber: true, hasProximity: false, limit: 10 }).map(r => r.id))
      .toEqual(['pa-ave-dc:1600', 'pa-ave-baltimore:1600', 'pa-ave-pittsburgh'])
  })

  it('keeps the text bucket primary: a stronger text match beats a number hit', () => {
    const out = rank([
      { hit: hit('weak', 0.4), resolution: res('exact') },
      { hit: hit('strong', 0.95), resolution: res('none') },
    ], { hasNumber: true, hasProximity: false, limit: 10 })
    expect(out.map(r => r.hit.document.id)).toEqual(['strong', 'weak'])
  })

  it('lets a place outrank a street only on a strictly stronger bucket', () => {
    const place = (s: number): RankCandidate => ({ hit: hit('paris', s, { kind: 'place', importance: 1_000_000 }) })
    const street = { hit: hit('rue-de-paris', 0.9, { importance: 1 }) }
    expect(rank([place(0.9), street], { hasNumber: false, hasProximity: false, limit: 5 })[0]!.hit.document.id).toBe('rue-de-paris')
    expect(rank([place(0.99), { hit: hit('rue-de-paris', 0.7) }], { hasNumber: false, hasProximity: false, limit: 5 })[0]!.hit.document.id).toBe('paris')
  })

  it('prefers the nearer of two equal streets when a proximity point is given', () => {
    const out = rank([
      { hit: hit('far', 0.9, {}, 400_000) },
      { hit: hit('near', 0.9, {}, 2_000) },
    ], { hasNumber: false, hasProximity: true, limit: 5 })
    expect(out.map(r => r.id)).toEqual(['near', 'far'])
  })

  it('compares a street found by the other spelling with that spelling (#253)', () => {
    const candidates: RankCandidate[] = [
      { hit: hit('st-marks', 0.9, { name: 'st marks rd', locality: ['southampton'] }), hypothesis: 0 },
      { hit: hit('st-marys', 0.9, { name: 'st mary s rd', locality: ['southampton'] }), hypothesis: 1 },
    ]
    const first = (otherTexts?: Array<string | undefined>) => rank(candidates, { hasNumber: false, hasProximity: false, queryText: 'st marys rd southampton', limit: 5, ...(otherTexts ? { otherTexts } : {}) })[0]!.id
    expect(first([undefined, 'st mary s rd southampton'])).toBe('st-marys')
  })

  it('collapses duplicates by id, keeping the best, and truncates after ranking', () => {
    const out = rank([
      { hit: hit('a', 0.5) },
      { hit: hit('a', 0.9) },
      { hit: hit('b', 0.8) },
      { hit: hit('c', 0.99) },
    ], { hasNumber: false, hasProximity: false, limit: 2 })
    // a (0.9) and c (0.99) share the top bucket and tie, so the id breaks it.
    expect(out.map(r => r.id)).toEqual(['a', 'c'])
    expect(out[0]!.hit.textScore).toBe(0.9)
  })

  it('is deterministic, in 0..1, and non-increasing', () => {
    const many: RankCandidate[] = Array.from({ length: 200 }, (_, i) => ({
      hit: hit(`s${(i * 7919) % 200}`, ((i * 31) % 100) / 100, { importance: (i * 13) % 50 }, (i * 977) % 50_000),
      resolution: res((['exact', 'interpolated', 'none'] as const)[i % 3]!, String(i)),
    }))
    const ctx = { hasNumber: true, hasProximity: true, limit: 500 }
    const a = rank(many, ctx)
    const b = rank([...many].reverse(), ctx)
    expect(a.map(r => r.id)).toEqual(b.map(r => r.id))
    for (let i = 0; i < a.length; i++) {
      expect(a[i]!.relevance).toBeGreaterThanOrEqual(0)
      expect(a[i]!.relevance).toBeLessThanOrEqual(1)
      if (i) expect(a[i]!.relevance).toBeLessThanOrEqual(a[i - 1]!.relevance)
    }
  })

  it('attaches score parts only when asked', () => {
    const c = [{ hit: hit('a', 0.9) }]
    expect(rank(c, { hasNumber: false, hasProximity: false, limit: 1 })[0]!.parts).toBeUndefined()
    expect(rank(c, { hasNumber: false, hasProximity: false, limit: 1, debug: true })[0]!.parts).toMatchObject({ bucket: 5, tier: 11 })
  })
})

describe('agreement with what was typed (#40, the full US gate)', () => {
  const ctx = (q: string) => ({ hasNumber: true, hasProximity: false, limit: 10, queryText: q })
  const at = (id: string, name: string, own: string, localities: string[], importance: number): RankCandidate =>
    ({ hit: hit(id, 0.9, { name, locality: localities, display: { locality: own }, importance }), resolution: res('exact', '49') })

  it('puts the street in the locality the query names above one that only lists it', () => {
    // A Dorchester street lists Boston (its municipality); the query means the Boston one.
    const out = rank([
      at('church-dorchester', 'church street', 'Dorchester', ['dorchester', 'boston'], 4000),
      at('church-boston', 'church street', 'Boston', ['boston'], 900),
    ], ctx('49 church street boston'))
    expect(out.map(r => r.hit.document.id)).toEqual(['church-boston', 'church-dorchester'])
  })

  it('reads the street from the words in the order they were typed', () => {
    // "malden street boston" is Malden Street in Boston, not Boston Street in Malden.
    const out = rank([
      at('boston-st-malden', 'boston street', 'Malden', ['malden'], 9000),
      at('malden-st-boston', 'malden street', 'Boston', ['boston'], 800),
      at('w-boston-st-chandler', 'west boston street', 'Chandler', ['chandler'], 9000),
    ], ctx('50 malden street boston'))
    expect(out[0]!.hit.document.id).toBe('malden-st-boston')
    expect(rank([
      at('w-boston-st-chandler', 'west boston street', 'Chandler', ['chandler'], 9000),
      at('chandler-st-boston', 'chandler street', 'Boston', ['boston'], 800),
    ], ctx('100 chandler street boston'))[0]!.hit.document.id).toBe('chandler-st-boston')
    // Half typed: "bos" is the start of Boston, not of (West) Boston Street (the full US gate's prefix row, production importances).
    expect(rank([
      at('w-boston-st-chandler', 'west boston street', 'Chandler', ['chandler'], 9000),
      at('chandler-st-boston', 'chandler street', 'Boston', ['boston'], 800),
    ], ctx('100 chandler street bos'))[0]!.hit.document.id).toBe('chandler-st-boston')
  })

  it('never lifts a result above a stronger text bucket unless it is all the query says, and leaves queries that name nothing alone', () => {
    const strong: RankCandidate = { hit: hit('strong', 0.95, { name: 'elm street', locality: ['springfield'], display: { locality: 'Springfield' } }), resolution: res('exact', '49') }
    expect(rank([at('weak', 'church street', 'Boston', ['boston'], 1), { ...strong }].map(c => c.hit.document.id === 'weak' ? { ...c, hit: { ...c.hit, textScore: 0.4 } } : c), ctx('49 church street boston suffolk'))[0]!.hit.document.id).toBe('strong')
    // Rue de Paris in Clichy has two of the words in its name, Rue de Clichy in Paris one, and is what was typed.
    const clichy = hit('clichy', 0.7, { name: 'rue de clichy', locality: ['paris'], country: 'FR', display: { street: 'Rue de Clichy', locality: 'Paris' } })
    const paris = hit('paris', 1, { name: 'rue de paris', locality: ['clichy'], country: 'FR', display: { street: 'Rue de Paris', locality: 'Clichy' } })
    const first = (queryText: string) => rank([{ hit: paris }, { hit: clichy }], { hasNumber: false, hasProximity: false, queryText, limit: 5 })[0]!.hit.document.id
    expect(first('rue de clichy paris')).toBe('clichy')
    expect(first('rue de clichy par')).toBe('clichy')
    expect(first('rue de paris clichy')).toBe('paris')
    // The street called just that, before one with half the name in a town that starts with the rest.
    const ridge = hit('ridge', 0.9, { name: 'regency ridge', locality: ['andover'], country: 'US', importance: 600_000, display: { street: 'Regency Ridge', locality: 'Andover' } })
    const court = hit('court', 0.9, { name: 'regency ct', name_alt: ['regency court'], locality: ['ridgecrest'], country: 'US', importance: 700_000, display: { street: 'Regency Ct', locality: 'Ridgecrest' } })
    const regency = (queryText: string) => rank([{ hit: court }, { hit: ridge }], { hasNumber: false, hasProximity: false, queryText, limit: 5 })[0]!.hit.document.id
    expect(regency('regency ridge')).toBe('ridge')
    expect(regency('regency ridgec')).toBe('court')
    expect(regency('regency court ridgecrest')).toBe('court')
    // Its region typed too: the one in Queens, not one whose own name has more of the words.
    const queens = hit('queens', 0.7, { name: 'main st', locality: ['queens', 'new york'], region: ['ny', 'new york'], country: 'US', display: { street: 'Main St', locality: 'Queens', region: 'NY' } })
    const creek = hit('creek', 1, { name: 'n main st', locality: ['san tan valley', 'queen creek'], region: ['az', 'arizona'], country: 'US', display: { street: 'N Main St', locality: 'San Tan Valley', region: 'AZ' } })
    const main = (queryText: string) => rank([{ hit: creek }, { hit: queens }], { hasNumber: false, hasProximity: false, queryText, limit: 5 })[0]!.hit.document.id
    expect(['main st queens ny', 'main st queens new y', 'main st queens'].map(main)).toEqual(['queens', 'queens', 'queens'])
    expect(main('main st queens az')).toBe('creek')
    // Another word typed is the engine's to weigh.
    expect(first('rue de clichy paris 92110')).toBe('paris')
    // No query text: the same order as before agreement existed.
    const plain = { hasNumber: true, hasProximity: false, limit: 10 }
    const a = at('a', 'church street', 'Dorchester', ['dorchester', 'boston'], 4000)
    const b = at('b', 'church street', 'Boston', ['boston'], 900)
    expect(rank([a, b], plain).map(r => r.hit.document.id)).toEqual(['a', 'b'])
  })

  it('reads a street whose compass word was left out as named: 1600 Pennsylvania Ave, Washington (production)', () => {
    // Every Pennsylvania Avenue in a place called or listing Washington matched;
    // the one in Washington, DC is "pennsylvania ave nw", and people leave out the "nw".
    const out = rank([
      at('penn-nc', 'pennsylvania ave', 'Washington', ['washington'], 683786),
      at('penn-springfield', 'pennsylvania ave', 'Springfield Township', ['springfield township', 'fort washington'], 577224),
      at('penn-dc', 'pennsylvania ave nw', 'Washington', ['washington', 'district of columbia'], 882283),
      at('penn-dc-se', 'pennsylvania ave se', 'Washington', ['washington', 'district of columbia'], 909978),
    ], ctx('1600 pennsylvania ave washington'))
    // Both Washington, DC avenues come first; with no quadrant typed, the one with more addresses leads.
    expect(out.slice(0, 2).map(r => r.hit.document.id)).toEqual(['penn-dc-se', 'penn-dc'])
    // The quadrant typed: that one alone.
    expect(rank([
      at('penn-dc-se', 'pennsylvania ave se', 'Washington', ['washington', 'district of columbia'], 909978),
      at('penn-dc', 'pennsylvania ave nw', 'Washington', ['washington', 'district of columbia'], 882283),
    ], ctx('1600 pennsylvania ave nw washington'))[0]!.hit.document.id).toBe('penn-dc')
  })

  it('on a tie, puts the name typed as it is above one read without its compass word (durham road edinburgh, the full GB gate)', () => {
    const street = (id: string, name: string): RankCandidate =>
      ({ hit: hit(id, 0.9, { name, country: 'GB', locality: ['edinburgh', 'city of edinburgh'], display: { locality: 'Edinburgh' }, importance: 220859 }) })
    const noNumber = { hasNumber: false, hasProximity: false, limit: 10, queryText: 'durham road edinburgh' }
    // "durham-rd-south" sorts first by id, as the production ids did.
    expect(rank([street('a-durham-rd-south', 'durham road south'), street('b-durham-rd', 'durham road')], noNumber).map(r => r.hit.document.id))
      .toEqual(['b-durham-rd', 'a-durham-rd-south'])
    // Typed with its compass word, the South one is the name as typed.
    expect(rank([street('a-durham-rd-south', 'durham road south'), street('b-durham-rd', 'durham road')], { ...noNumber, queryText: 'durham road south edinburgh' })[0]!.hit.document.id)
      .toBe('a-durham-rd-south')
  })

  it('leaves out a compass word only when the query names none, and never down to one word', () => {
    expect(nameInQuery(['1600', 'pennsylvania', 'ave', 'washington'], 'pennsylvania ave nw')).toBe(true)
    expect(nameInQuery(['12', 'main', 'st'], 'n main st')).toBe(true)
    // The query names a compass word: it has to be the street's own.
    expect(nameInQuery(['1600', 'pennsylvania', 'ave', 'se'], 'pennsylvania ave nw')).toBe(false)
    // E Street NW is "e st", not "st".
    expect(nameInQuery(['5', 'st', 'washington'], 'e st nw')).toBe(false)
    expect(nameInQuery(['5', 'e', 'st', 'washington'], 'e st nw')).toBe(true)
    expect(nameMatch(['1600', 'pennsylvania', 'ave', 'nw', 'washington'], 'pennsylvania ave nw')).toBe('exact')
    expect(nameMatch(['1600', 'pennsylvania', 'ave', 'washington'], 'pennsylvania ave nw')).toBe('compass')
    expect(nameMatch(['1600', 'pennsylvania', 'ave', 'se'], 'pennsylvania ave nw')).toBe('none')
    // Still being typed: the rest of the name may end half typed, but not start so.
    expect(nameMatch(['12', 'main', 'str'], 'n main street')).toBe('compass')
    expect(nameMatch(['100', 'chandler', 'street', 'bos'], 'west boston street')).toBe('none')
    expect(agreementOf(['pennsylvania', 'ave', 'washington'], { name: 'pennsylvania ave nw', locality: ['washington'], display: { locality: 'Washington' } } as never)).toBe(1)
  })

  it('matches a phrase of whole words, the last one possibly half typed', () => {
    expect(phraseInQuery(['49', 'church', 'street', 'boston'], 'church street')).toBe(true)
    expect(phraseInQuery(['50', 'malden', 'street', 'boston'], 'boston street')).toBe(false)
    expect(phraseInQuery(['bay', 'street', 'bos'], 'boston')).toBe(true)
    expect(phraseInQuery(['bay', 'street', 'b'], 'boston')).toBe(false)
    expect(phraseInQuery(['northampton'], 'north')).toBe(false)
    expect(agreementOf(['49', 'church', 'street', 'boston'], { name: 'church street', locality: ['dorchester', 'boston'], display: { locality: 'Dorchester' } })).toBe(0.75)
    expect(agreementOf(['49', 'church', 'street', 'boston'], { name: 'church street', locality: ['boston'], display: { locality: 'Boston' } })).toBe(1)
  })
})

describe('a street named without its small words', () => {
  const asked = (q: string, name: string, country: string): boolean => linkWordsLeftOut(q.split(' '), name, country)

  it('counts the name when only small words are missing, on either side', () => {
    expect(asked('via portici 10 bolzano', 'via dei portici', 'IT')).toBe(true)
    expect(asked('rue paix paris', 'rue de la paix', 'FR')).toBe(true)
    expect(asked('rue de paix paris', 'rue de la paix', 'FR')).toBe(true)
    expect(asked('laan meerdervoort 100 den haag', 'laan van meerdervoort', 'NL')).toBe(true)
    expect(asked('rua flores porto', 'rua das flores', 'PT')).toBe(true)
    expect(asked('passeig de gracia barcelona', 'passeig gracia', 'ES')).toBe(true)
  })

  it('leaves alone names that differ in anything else', () => {
    expect(asked('via portici merano', 'via portici', 'IT')).toBe(false)
    // The missing word is part of the name, the city is still being typed, the words are another language's.
    expect(asked('rue republique lyon', 'rue de lyon', 'FR')).toBe(false)
    expect(asked('rue pa', 'rue de la paix', 'FR')).toBe(false)
    expect(asked('avenue americas', 'avenue of the americas', 'US')).toBe(false)
    expect(asked('via portici', 'via dei portici', 'GB')).toBe(false)
  })

  it('puts Via dei Portici in Bolzano above Via Portici in Merano, in the province of Bolzano', () => {
    const merano = hit('merano', 1, { name: 'via portici', name_alt: [], country: 'IT', locality: ['merano', 'bolzano'], display: { street: 'Via Portici', locality: 'Merano' }, importance: 616_370 })
    const bolzano = hit('bolzano', 1, { name: 'via dei portici', name_alt: [], country: 'IT', locality: ['bolzano'], display: { street: 'Via dei Portici', locality: 'Bolzano' }, importance: 553_477 })
    const first = (queryText: string): string => rank([{ hit: merano }, { hit: bolzano }], { limit: 2, queryText })[0]!.id
    expect(first('via portici bolzano')).toBe('bolzano')
    expect(first('via portici merano')).toBe('merano')
  })
})

describe('a street called what its town is (#479)', () => {
  const street = (name: string, town: string) => ({ kind: 'street' as const, country: 'CZ', name, name_alt: [], locality: [town], region: [] })

  it('counts a word typed once for its name or for its town, not for both', () => {
    expect(agreementOf(['horni', 'praha'], street('horni', 'praha'))).toBe(1)
    expect(agreementOf(['horni', 'praha'], street('praha', 'praha'))).toBe(0.5)
    expect(agreementOf(['12', 'praha', 'praha'], street('praha', 'praha'))).toBe(1)
  })

  it('still has its town where the name is all that was typed', () => {
    expect(agreementOf(['praha'], street('praha', 'praha'))).toBeGreaterThan(agreementOf(['praha'], street('praha', 'kladno')))
  })
})

describe('a street named without the first name (#273)', () => {
  const asked = (q: string, name: string, country: string, towns: string[] = []): boolean => firstNameLeftOut(q.split(' '), name, country, towns)

  it('counts the surname after the street type, with titles and small words left out', () => {
    expect(asked('via garibaldi 5 genova', 'via giuseppe garibaldi', 'IT')).toBe(true)
    expect(asked('avenue foch 10 paris', 'avenue du marechal foch', 'FR')).toBe(true)
    expect(asked('calle machado 5 madrid', 'calle antonio machado', 'ES')).toBe(true)
    // Registered surname first.
    expect(asked('via garibaldi 10 torino', 'via garibaldi giuseppe', 'IT', ['torino'])).toBe(true)
    expect(asked('via garibaldi', 'via garibaldi giuseppe', 'IT', ['torino'])).toBe(true)
  })

  it('leaves alone other names, other types and what is still being typed', () => {
    expect(asked('via san marco milano', 'via san giovanni', 'IT', ['milano'])).toBe(false)
    expect(asked('corso garibaldi milano', 'via giuseppe garibaldi', 'IT', ['milano'])).toBe(false)
    expect(asked('via gari', 'via giuseppe garibaldi', 'IT')).toBe(false)
    expect(asked('via garibaldi', 'via garibaldi', 'IT')).toBe(false)
    expect(asked('rue 1918 lille', 'rue du 11 novembre 1918', 'FR', ['lille'])).toBe(false)
    expect(asked('main st', 'north main st', 'US')).toBe(false)
  })

  it('answers the street in the city typed, also with an estimated number, before an exact one in its province', () => {
    const via = (id: string, name: string, locality: string[], importance: number) => hit(id, 1, { name, name_alt: [], country: 'IT', locality, display: { street: name, locality: locality[0]! }, importance })
    const order = (queryText: string, village: StreetHit, city: StreetHit, numberHit: Resolution['numberHit']) => rank([
      { hit: village, resolution: res('exact', '10') },
      { hit: city, resolution: res(numberHit, '10') },
    ], { hasNumber: true, hasProximity: false, queryText, limit: 2 }).map(r => r.hit.document.id)
    const olevano = via('olevano', 'via cavour', ['olevano romano', 'roma'], 620_000)
    expect(order('via cavour 10 roma', olevano, via('roma', 'via cavour', ['roma'], 560_000), 'interpolated')).toEqual(['roma', 'olevano'])
    const levante = via('levante', 'via garibaldi', ['sestri levante', 'genova'], 620_000)
    for (const numberHit of ['exact', 'interpolated'] as const)
      expect(order('via garibaldi 10 genova', levante, via('genova', 'via giuseppe garibaldi', ['genova'], 560_000), numberHit)).toEqual(['genova', 'levante'])
    expect(order('via garibaldi 10 sestri levante', levante, via('genova', 'via giuseppe garibaldi', ['genova'], 560_000), 'exact')).toEqual(['levante', 'genova'])
    // In the town named, the address that is known still comes before an estimate.
    expect(order('via cavour 10 roma', via('known', 'via cavour', ['roma'], 500_000), via('estimated', 'via cavour', ['roma'], 560_000), 'interpolated')).toEqual(['known', 'estimated'])
  })
})

describe('a street named without its type (#247)', () => {
  it('counts the name typed out in full, never the start of one or another type', () => {
    expect(typeLeftOut(['viru', '4', 'tallinn'], 'viru tn', 'EE')).toBe(true)
    expect(typeLeftOut(['viru', '4', 'tallinn'], 'tallinna mnt', 'EE')).toBe(false)
    expect(typeLeftOut(['pilies', '10', 'vilnius'], 'pilies g', 'LT')).toBe(true)
    expect(typeLeftOut(['ledra', '5'], 'odos ledra', 'CY')).toBe(true)
    // "durham road" asks for a road; one word of a longer name is not the name.
    expect(typeLeftOut(['durham', 'road'], 'durham st', 'GB')).toBe(false)
    expect(typeLeftOut(['main', 'boston'], 'north main st', 'US')).toBe(false)
  })

  it('puts a street whose name is all that was typed before one in a town that begins so', () => {
    const at = (id: string, textScore: number, name: string, town: string, country: string, importance: number, other: string[] = []) =>
      hit(id, textScore, { name, name_alt: other, country, locality: [town], display: { street: id, locality: town }, importance })
    const first = (queryText: string, hits: StreetHit[], number?: string) =>
      rank(hits.map(h => number ? { hit: h, resolution: res('exact') } : { hit: h }), { limit: 5, hasNumber: !!number, number, hasProximity: false, queryText })[0]!.hit.document.display.street
    const clichy = at('in paris', 0.7, 'rue de clichy', 'paris', 'FR', 700_000)
    const paris = at('in clichy', 1, 'rue de paris', 'clichy', 'FR', 600_000)
    expect(first('rue de clich', [paris, clichy])).toBe('in paris')
    expect(first('25 rue de clich', [paris, clichy], '25')).toBe('in paris')
    const street = at('street', 0.7, 'oxford st', 'birmingham', 'GB', 500_000, ['oxford street'])
    const avenue = at('avenue', 1, 'oxford ave', 'st albans', 'GB', 400_000, ['oxford avenue'])
    for (const typed of ['oxford st', 'oxford stre', 'oxford street'])
      expect(first(typed, [avenue, street])).toBe('street')
    // The town is typed out, so it is the town that is meant.
    expect(first('rue de paris clich', [paris, clichy])).toBe('in clichy')
    // A longer name gains nothing: this is all of the shorter one.
    const longer = at('longer', 0.7, 'rue de clichy nord', 'lille', 'FR', 900_000)
    expect(first('rue de clichy', [longer, clichy])).toBe('in paris')
  })

  it('takes no name for one being typed when its other words were typed before', () => {
    const road = (name: string, town: string) => ({ name: `${name} mnt`, name_alt: [`${name} maantee`], country: 'EE', kind: 'street' as const, locality: [town] })
    for (const text of ['parnu maante tallinn', 'parnu maantee tallinn', 'parnu mnt tallinn', '43a parnu maante tallinn']) {
      expect(agreementOf(text.split(' '), road('tallinna', 'parnu'))).toBe(0.5)
      expect(agreementOf(text.split(' '), road('parnu', 'tallinn'))).toBeGreaterThanOrEqual(0.9)
    }
    // Here it is still to come, or typed in full.
    expect(agreementOf(['parnu', 'tallinn'], road('tallinna', 'parnu'))).toBe(1)
    expect(agreementOf(['parnu', 'tallinna', 'maantee'], road('tallinna', 'parnu'))).toBe(1)
    const known = hit('known', 1, { ...road('parnu', 'tallinn'), importance: 916_221 })
    const other = hit('other', 0.99999999992, { ...road('tallinna', 'parnu'), importance: 674_761 })
    for (const queryText of ['43a parnu maante tallinn', '43a parnu maantee tallinn']) {
      const out = rank([{ hit: other, resolution: res('interpolated') }, { hit: known, resolution: res('exact') }], { limit: 5, hasNumber: true, number: '43a', hasProximity: false, queryText })
      expect(out[0]!.hit).toBe(known)
    }
  })

  it('puts the street and town typed before a house number somewhere else (#411)', () => {
    const street = (id: string, name: string, country: string, town: string, numbered: boolean): RankCandidate =>
      ({ hit: hit(id, 1, { name, name_alt: [], country, locality: [town], region: [], display: { locality: town }, importance: 500_000 }), ...(numbered ? { resolution: res('exact', '10') } : {}) })
    const order = (queryText: string, candidates: RankCandidate[]) => rank(candidates, { hasNumber: true, number: '10', hasProximity: false, queryText, limit: 5 }).map(r => r.hit.document.id)
    const montreal = street('montreal', 'rue saint denis', 'CA', 'montreal', false)
    expect(order('10 rue saint denis montreal', [street('village', 'rue de montreal', 'FR', 'saint leger du bourg denis', true), montreal])).toEqual(['montreal', 'village'])
    // The next town has a street of that name with the number.
    expect(order('10 rue saint denis montreal', [montreal, street('laval', 'rue saint denis', 'CA', 'laval', true)])).toEqual(['laval', 'montreal'])
    // Without a town the house comes first, though the other street is written just so.
    const quevedo = (id: string, name: string, town: string, numbered: boolean): RankCandidate => street(id, name, 'MX', town, numbered)
    expect(order('av miguel angel de quevedo 10', [quevedo('avenue', 'av miguel angel de quevedo', 'coyoacan', false), quevedo('house', 'calle miguel angel de quevedo', 'veracruz', true)])).toEqual(['house', 'avenue'])
  })

  it('puts viale montegrappa milano in Milan, whose street is written Monte Grappa (#467)', () => {
    const street = (id: string, name: string, alt: string[], town: string, importance: number): RankCandidate =>
      ({ hit: hit(id, 1, { name, name_alt: alt, country: 'IT', locality: [town], region: ['lombardia', 'milano'], display: { locality: town }, importance }) })
    const found = [street('truccazzano', 'viale montegrappa', ['viale monte grappa'], 'truccazzano', 400_000), street('milano', 'viale monte grappa', ['viale montegrappa'], 'milano', 300_000)]
    expect(rank(found, { hasNumber: false, hasProximity: false, queryText: 'viale montegrappa milano', limit: 5 })[0]!.hit.document.id).toBe('milano')
  })

  it('puts Viru tänav in Tallinn above Tallinna maantee in Ida-Viru', () => {
    const narva = hit('narva', 1, { name: 'tallinna mnt', name_alt: [], country: 'EE', locality: ['narva linn'], display: { street: 'Tallinna maantee', locality: 'Narva linn' }, importance: 480_000 })
    const viru = hit('viru', 1, { name: 'viru tn', name_alt: [], country: 'EE', locality: ['kesklinna linnaosa', 'tallinn'], display: { street: 'Viru tänav', locality: 'Kesklinna linnaosa' }, importance: 420_000 })
    for (const queryText of ['viru 4 tallinn', 'viru tallinn'])
      expect(rank([{ hit: narva }, { hit: viru }], { hasNumber: false, hasProximity: false, queryText, limit: 5 }).map(r => r.hit.document.id)).toEqual(['viru', 'narva'])
  })
})

describe('a big city typed by its name (#248)', () => {
  const city = hit('london', 1, { kind: 'place', name: 'london', name_alt: ['londres'], region: ['england'], country: 'GB', locality: ['london'], display: { street: 'London', locality: 'London' }, importance: 815_000 })
  const hamlet = hit('main', 1, { kind: 'place', name: 'main', name_alt: [], region: ['bavaria'], country: 'DE', locality: ['main'], display: { street: 'Main', locality: 'Main' }, importance: 320_000 })
  const street = (id: string, name: string, locality: string) => hit(id, 1, { name, name_alt: [], locality: [locality], display: { street: name, locality }, importance: 560_000 })
  const order = (queryText: string, hits: StreetHit[]) => rank(hits.map(h => ({ hit: h })), { hasNumber: false, hasProximity: false, queryText, limit: 5 }).map(r => r.hit.document.id)

  it('offers a village with its region begun before a street of its name in a town of that region (#413)', () => {
    const mertola = hit('mertola', 0.8, { kind: 'place', name: 'mertola', name_alt: [], region: ['beja', 'mertola'], country: 'PT', locality: ['mertola'], display: { street: 'Mértola', locality: 'Mértola' }, importance: 380_000 })
    const rua = hit('rua', 1, { name: 'rua mertola', name_alt: [], region: [], country: 'PT', locality: ['santa clara de louredo', 'beja'], display: { street: 'Rua Mértola', locality: 'Santa Clara de Louredo' }, importance: 400_000 })
    expect(order('mertola be', [rua, mertola])).toEqual(['mertola', 'rua'])
    expect(order('rua mertola be', [mertola, rua])[0]).toBe('rua')
  })

  it('offers the city before the streets named after it', () => {
    const streets = [street('parker', 'london', 'parker'), street('road', 'london rd', 'salem')]
    for (const q of ['london', 'londres', 'london england'])
      expect(order(q, [...streets, city])[0]).toBe('london')
  })

  it('offers the city while its last word is typed, unless a street has that word (#297)', () => {
    const newYork = hit('new-york', 1, { kind: 'place', name: 'new york city', name_alt: ['new york'], region: ['new york'], country: 'US', locality: ['new york city'], display: { street: 'New York City', locality: 'New York City' }, importance: 900_000 })
    const mainz = hit('mainz', 1, { kind: 'place', name: 'mainz', name_alt: [], region: ['rhineland palatinate'], country: 'DE', locality: ['mainz'], display: { street: 'Mainz', locality: 'Mainz' }, importance: 680_000 })
    const streets = [street('parker', 'london', 'parker'), street('road', 'londonderry rd', 'salem')]
    expect(order('lond', [...streets, city])[0]).toBe('london')
    expect(order('new yor', [street('ny-ave', 'new york ave', 'brooklyn'), newYork])[0]).toBe('new-york')
    // Main Street is as good an answer to `main` as it can get, and so it stays.
    expect(order('main', [street('main-st', 'main st', 'boston'), mainz])[0]).toBe('main-st')
    expect(order('mainz', [street('main-st', 'mainzer str', 'berlin'), mainz])[0]).toBe('mainz')
    // A street with the letters as a word elsewhere in its name does not finish the word: Lago Di Grata Circle.
    const sanDiego = hit('san-diego', 1, { kind: 'place', name: 'san diego', name_alt: [], region: ['california'], country: 'US', locality: ['san diego'], display: { street: 'San Diego', locality: 'San Diego' }, importance: 747_000 })
    expect(order('san di', [street('avenue', 'san diego ave', 'san diego'), street('lago', 'lago di grata cir', 'san diego'), sanDiego])[0]).toBe('san-diego')
    // A smaller one comes after a street named so, though not after five of them; the largest does.
    const town = (id: string, importance: number) => hit(id, 1, { kind: 'place', name: 'palm springs', name_alt: [], region: [id], country: 'US', location: { lat: 33.83, lng: -116.54 }, locality: ['palm springs'], display: { street: 'Palm Springs', locality: 'Palm Springs' }, importance })
    const named = Array.from({ length: 6 }, (_, n) => street(`palm-${n}`, 'palm springs dr', `town ${n}`))
    expect(rank([...named, town('florida', 400_000), town('california', 480_000)].map(h => ({ hit: h })), { hasNumber: false, hasProximity: false, queryText: 'palm sp', limit: 5, shown: true }).map(r => r.hit.document.id)[1]).toBe('california')
    // Too short, too small, or not all of the query.
    expect(order('lo', [...streets, city])[0]).not.toBe('london')
    expect(order('mai', [street('main-st', 'main st', 'boston'), hamlet])[0]).toBe('main-st')
    expect(order('old lond', [street('old', 'old london rd', 'salem'), city])[0]).toBe('old')
  })

  it('keeps streets first for a small place, and for a query that is more than the city', () => {
    expect(order('main', [hamlet, street('main-st', 'main st', 'boston')])).toEqual(['main-st', 'main'])
    expect(order('london rd', [city, street('road', 'london rd', 'salem')])).toEqual(['road', 'london'])
    expect(isNamedCity('london bridge', city.document)).toBe(false)
  })
})
