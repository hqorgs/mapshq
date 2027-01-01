import type { GeoParams } from '../../../app/Search/params'
import type { StreetIndex } from '../../../app/Search/StreetIndex'
import { beforeAll, describe, expect, it } from 'bun:test'
import { BigTowns, loadBigTowns } from '../../../app/Search/BigTowns'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { firstNamesAsNamed, otherNameFits, otherNames } from '../../../app/Search/givenNames'
import { isInShorterTown, shorterTowns } from '../../../app/Search/longerTowns'
import { foldText } from '../../../app/Search/normalize'
import { possessiveForms } from '../../../app/Search/possessiveStreets'
import { profileFor } from '../../../app/Search/profiles'
import { IndexUnavailableError } from '../../../app/Search/StreetIndex'
import { isOtherTownThere } from '../../../app/Search/longerTowns'
import { DEFAULT_SUGGEST_CONFIG, serverTiming, suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { ApiError } from '../../../app/Support/ApiError'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

let index: MemoryStreetIndex
const attribution = (sources: readonly string[]): string => sources.length ? `Data: ${sources.join(', ')}` : ''
const params = (extra: Partial<GeoParams> = {}): GeoParams => ({ limit: 5, ...extra })
// Generous deadline: the in-memory engine is fast, but CI machines are not.
const CONFIG = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 }

beforeAll(async () => {
  index = new MemoryStreetIndex()
  await index.createRelease('sample')
  await index.import('sample', sampleDocuments())
  await index.activate('sample')
})

/** As Typesense answers a town's name once the town has many streets: they are more important, and the town is not among the first. */
function onlyStreetsAtFirst(index: MemoryStreetIndex): void {
  const search = index.search.bind(index)
  index.search = async (hypotheses, options) => {
    const lists = await search(hypotheses, options)
    return lists.map((list, i) => hypotheses[i]!.kinds?.join() === 'place' ? list : list.filter(hit => hit.document.kind === 'street'))
  }
}

const run = (q: string, extra: Partial<GeoParams> = {}, store: ReturnType<typeof sampleStore> | null = sampleStore()) =>
  suggest({ q, params: params(extra) }, { index, store, attribution }, CONFIG)

describe('suggest pipeline (#53)', () => {
  it('1600 pennsy: the Washington street with 1600 first, at rooftop confidence', async () => {
    const { body } = await run('1600 pennsy')
    const top = body.results[0]!
    expect(top.properties).toMatchObject({ house_number: '1600', confidence: 'rooftop', accuracy: 'rooftop', source: 'sample' })
    expect(top.text).toContain('Pennsylvania')
    expect(top.text).toContain('Washington')
    expect(top.id).toBe('mhq:address:1001:1600')
    expect(body.results.map(r => r.text).some(n => n.includes('Pittsburgh'))).toBe(true)
  })

  it('hauptstr 12 ber: Hauptstraße 12 in Berlin', async () => {
    const top = (await run('hauptstr 12 ber')).body.results[0]!
    expect(top.text).toContain('Hauptstraße 12')
    expect(top.properties!.confidence).toBe('rooftop')
  })

  it('10 downing steet london: a typo in the street type still finds the address (#59)', async () => {
    const top = (await run('10 downing steet london')).body.results[0]!
    expect(top.text).toContain('10 Downing Street')
    expect(top.properties!.confidence).toBe('rooftop')
  })

  it('puts the street of the typed word first where a town has a Place and a Plaza of one name (#300)', async () => {
    const streets = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const street = (id: string, display: string, town: string, importance: number) => {
      const { name, alt } = canonicalStreet(display, profileFor('US')!)
      return { ...base, id, name, name_alt: alt, locality: [town.toLowerCase()], region: ['ne'], country: 'US', importance, display: { street: display, locality: town, region: 'NE' } }
    }
    await streets.createRelease('places')
    await streets.import('places', [street('1', 'Franklin Plaza', 'Omaha', 0.6), street('2', 'Franklin Place', 'Omaha', 0.4), street('3', 'Elm Place', 'Omaha', 0.6), street('4', 'Elm Plaza', 'Omaha', 0.4), street('5', 'Tara Plaza', 'Omaha', 0.4)])
    await streets.activate('places')
    const answers = async (q: string): Promise<string[]> => (await suggest({ q, params: params() }, { index: streets, store: null, attribution }, CONFIG)).body.results.map(r => r.text.split(',')[0]!)
    for (const [typed, first] of [['franklin place omaha', 'Franklin Place'], ['franklin pl omaha', 'Franklin Place'], ['franklin plaza omaha', 'Franklin Plaza'], ['elm plaza omaha', 'Elm Plaza'], ['elm plz omaha', 'Elm Plaza'], ['elm place omaha', 'Elm Place']] as const)
      expect([typed, (await answers(typed))[0]]).toEqual([typed, first])
    // Both stay in the answer, and a Plaza is found as a Place where there is no other.
    expect((await answers('elm plaza omaha')).slice(0, 2).sort()).toEqual(['Elm Place', 'Elm Plaza'])
    expect((await answers('tara place omaha'))[0]).toBe('Tara Plaza')
  })

  it('manchester xing: finds Manchester Crossing, and a street registered as Xing (#301)', async () => {
    const streets = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const street = (id: string, display: string, town: string) => {
      const { name, alt } = canonicalStreet(display, profileFor('US')!)
      return { ...base, id, name, name_alt: alt, locality: [town.toLowerCase()], region: ['wi'], country: 'US', display: { street: display, locality: town, region: 'WI' } }
    }
    await streets.createRelease('endings')
    await streets.import('endings', [street('1', 'Manchester Crossing', 'Waunakee'), street('2', 'Regency Xing', 'Madison'), street('3', 'Manchester Road', 'Waunakee'), street('4', 'Regency Ridge', 'Madison')])
    await streets.activate('endings')
    const first = async (q: string): Promise<string | undefined> => (await suggest({ q, params: params() }, { index: streets, store: null, attribution }, CONFIG)).body.results[0]?.text
    expect(await first('manchester xing')).toStartWith('Manchester Crossing')
    expect(await first('manchester xing waunakee')).toStartWith('Manchester Crossing')
    expect(await first('regency xing madison')).toStartWith('Regency Xing')
    expect(await first('regency crossing madison')).toStartWith('Regency Xing')
    expect(await first('regency rdg')).toStartWith('Regency Ridge')
  })

  it('answers the town of an address whose street the index does not have (#264)', async () => {
    const towns = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const town = (id: string, name: string, country: string) => ({ ...base, id, kind: 'place' as const, name: name.toLowerCase(), name_alt: [], locality: [], postcodes: [], country, addresses: 0, display: { locality: name } })
    await towns.createRelease('towns')
    await towns.import('towns', [town('1', 'Budapest', 'HU'), town('2', 'Dublin', 'IE'), { ...base, id: '3', name: 'n grafton st', name_alt: ['north grafton street'], locality: ['dublin'], region: ['tx'], country: 'US', display: { street: 'North Grafton Street', locality: 'Dublin', region: 'TX' } }])
    await towns.activate('towns')
    let searches = 0
    const counted = { engine: towns.engine, get: towns.get.bind(towns), search: (...args: Parameters<StreetIndex['search']>) => (searches++, towns.search(...args)) } as unknown as StreetIndex
    const find = async (q: string, countries?: string[]) => {
      searches = 0
      const { body } = await suggest({ q, params: params(countries ? { countries } : {}) }, { index: counted, store: null, attribution }, CONFIG)
      return [body.results[0]?.id, body.results[0]?.placeType, searches]
    }
    // The town, and then the street under another type there (#311).
    // The last is for house 60 of a village called Budapest (#403).
    expect(await find('andrassy ut 60 budapest', ['HU'])).toEqual(['mhq:place:1', 'place', 4])
    // A postcode the index does not have, and the town alone.
    expect(await find('1051 budapest', ['HU'])).toEqual(['mhq:place:1', 'place', 2])
    expect(await find('1051 budapest andrassy ut 60', ['HU'])).toEqual(['mhq:place:1', 'place', 2])
    expect(await find('nowhere', ['HU'])).toEqual([undefined, undefined, 1])
    // Once more for a Grafton of another type in Dublin (#371).
    expect(await find('grafton street 20 dublin', ['IE'])).toEqual(['mhq:place:2', 'place', 5])
    expect((await find('grafton street dublin, ireland'))[0]).toBe('mhq:place:2')
    // Without the comma too: only without its last word does a street in Texas match.
    expect((await find('grafton street dublin ireland'))[0]).toBe('mhq:place:2')
    // Found at the first try: no second search. One or two letters are no town yet.
    expect(await find('grafton street dublin', ['US'])).toEqual(['mhq:street:3', 'address', 1])
    expect((await find('andrassy ut bu', ['HU']))[2]).toBe(1)
  })

  it('answers Munich for an address there, not a house in another city (#269)', async () => {
    const towns = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const street = (id: string, name: string, locality: string, country = 'DE', region: string[] = []) => ({ ...base, id, name, name_alt: [], locality: [locality.toLowerCase()], region, postcodes: [], country, display: { street: name, locality } })
    await towns.createRelease('munich')
    await towns.import('munich', [
      street('1', 'marien pl', 'Ravensburg'),
      { ...street('2', 'munchen', 'München'), kind: 'place' as const, name_alt: ['munich'], locality: [], addresses: 0 },
      street('3', 'main st', 'Springfield', 'US', ['il']),
      { ...street('4', 'springfield', 'Springfield', 'US'), kind: 'place' as const, locality: [], addresses: 0 },
    ])
    await towns.activate('munich')
    let searches = 0
    const counted = { engine: towns.engine, get: towns.get.bind(towns), search: (...args: Parameters<StreetIndex['search']>) => (searches++, towns.search(...args)) } as unknown as StreetIndex
    const find = async (q: string) => {
      searches = 0
      const { body } = await suggest({ q, params: params() }, { index: counted, store: null, attribution }, CONFIG)
      return [body.results.map(r => r.id).join(), searches]
    }
    expect(await find('marienplatz 1 münchen')).toEqual(['mhq:place:2', 5])
    expect(await find('marienplatz 1 munich')).toEqual(['mhq:place:2', 5])
    // No town of exactly that name: what was found stays.
    expect((await find('marienplatz 1 munichen'))[0]).toBe('mhq:street:1')
    expect((await find('marienplatz 1 xyzzy'))[0]).toBe('mhq:street:1')
    // Only the postcode was left out, so the street is in the right town and nothing more is asked.
    expect(await find('10 main st springfield 99999')).toEqual(['mhq:street:3', 1])
  })

  it('answers a town typed with a short word for an address there, not a house in another state (#411)', async () => {
    const towns = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'US')!
    const street = (id: string, name: string, locality: string, region: string) => ({ ...base, id, name, name_alt: [], locality: [locality.toLowerCase()], region: [region], postcodes: [], display: { street: name, locality } })
    await towns.createRelease('sainte')
    await towns.import('sainte', [
      street('1', 'state hwy 32', 'Ashland', 'ky'),
      { ...street('2', 'sainte genevieve', 'Sainte Genevieve', 'mo'), kind: 'place' as const, locality: [], addresses: 0 },
    ])
    await towns.activate('sainte')
    const first = async (q: string) => (await suggest({ q, params: params() }, { index: towns, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('22006 State Hwy 32, Ste Genevieve')).toBe('mhq:place:2')
    expect(await first('22006 State Hwy 32, Sainte Genevieve')).toBe('mhq:place:2')
    expect(await first('22006 State Hwy 32, Ashland')).toBe('mhq:street:1')
  })

  it('keeps the street in the town that was typed when a typo made the engine leave the town out (#269)', async () => {
    const index = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const street = (id: string, name: string, locality: string[], country: string) => ({ ...base, id, name, name_alt: [], locality, region: [], postcodes: [], country, display: { street: name, locality: locality[0]! } })
    const town = (id: string, name: string, country: string, alt: string[] = []) => ({ ...street(id, name, [], country), kind: 'place' as const, name_alt: alt, addresses: 0, display: { locality: name } })
    await index.createRelease('typed')
    await index.import('typed', [
      street('1', 'aia tanav', ['kesklinna linnaosa', 'tallinn'], 'EE'),
      town('2', 'tallinn', 'EE'),
      street('3', 'rue darcet', ['paris 17e arrondissement', 'paris'], 'FR'),
      town('4', 'paris 17 batignolles monceau', 'FR', ['paris 17e arrondissement']),
      street('5', 'totoriu g', ['vilnius'], 'LT'),
      town('6', 'vilnius', 'LT', ['vilnus']),
      // Only its type is in the query: no reason to answer it for a street in Warsaw.
      street('7', 'rue lepic', ['lyon'], 'FR'),
      town('8', 'bordeaux', 'FR'),
    ])
    await index.activate('typed')
    // An engine that gives up on the words from the first one it cannot find, as Typesense does.
    const search = async (q: string, countries: string[], hits: string[]) => {
      const real = index.search.bind(index)
      const engine = { engine: index.engine, search: async (hypotheses: Parameters<StreetIndex['search']>[0], options: Parameters<StreetIndex['search']>[1]) => {
        if (hypotheses.some(h => (h.kinds?.length === 1 && h.kinds[0] === 'place') || h.town)) return real(hypotheses, options)
        const all = (await real([{ text: hits[0]!, countries, limit: 10 }], options))[0]!
        return hypotheses.map(() => all.map(hit => ({ ...hit, droppedTokens: q.split(' ').length - 2 })))
      } } as unknown as StreetIndex
      return (await suggest({ q, params: params({ countries }) }, { index: engine, store: null, attribution }, CONFIG)).body.results[0]?.id
    }
    expect(await search('6 aia tnav tallinn', ['EE'], ['aia'])).toBe('mhq:street:1')
    expect(await search('7 rue darcet pari 17e arrondissement', ['FR'], ['darcet'])).toBe('mhq:street:3')
    // The town by a name its streets do not have.
    expect(await search('28a totoriu g vilnus', ['LT'], ['totoriu'])).toBe('mhq:street:5')
    expect(await search('7 rue sainte catherine bordeaux', ['FR'], ['lepic'])).toBe('mhq:place:8')
  })

  it('finds a street whose type is too short to be allowed a typo, below one really named that (#59)', async () => {
    const streets = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, name: string, alt: string[], town = 'Marshfield', importance = 1) => ({ ...base, id, name, name_alt: alt, locality: [town.toLowerCase()], postcodes: [], importance, display: { ...base.display, street: alt[0] ?? name, locality: town } })
    await streets.createRelease('typos')
    await streets.import('typos', [street('9001', 'woodfield cl', ['woodfield close']), street('9002', 'cloe walk', []), street('9003', 'woodfield rd', ['woodfield road'], 'Leeds', 9000), street('9004', 'woodfield ave', ['woodfield avenue'], 'Marshfield', 9000)])
    await streets.activate('typos')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['GB'] }) }, { index: streets, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('woodfield cloe marshfield'))[0]).toBe('mhq:street:9001')
    expect((await find('cloe walk marshfield'))[0]).toBe('mhq:street:9002')
  })

  it('10 downing st near London: number 10 at rooftop', async () => {
    const top = (await run('10 downing st', { proximity: { lat: 51.5, lng: -0.12 } })).body.results[0]!
    expect(top.text).toContain('10 Downing Street')
    expect(top.properties!.confidence).toBe('rooftop')
  })

  it('10 downing st near London, without open house numbers for the country: the street, not a house in Missouri (#266)', async () => {
    const streets = new MemoryStreetIndex()
    const [us, gb] = ['US', 'GB'].map(country => sampleDocuments().find(d => d.kind === 'street' && d.country === country)!)
    const downing = { name: 'downing st', name_alt: ['downing street'], postcodes: [], importance: 10 }
    // The sample store has number 1600 on the American street and is not asked for the British one's id.
    await streets.createRelease('downing')
    await streets.import('downing', [
      { ...us!, ...downing, locality: ['ofallon'], region: ['mo'], location: { lat: 38.8, lng: -90.7 }, display: { street: 'Downing Street', locality: 'O’Fallon', region: 'MO' } },
      { ...gb!, ...downing, id: '9010', locality: ['city of westminster'], region: [], location: { lat: 51.5032, lng: -0.127 }, display: { street: 'Downing Street', locality: 'City of Westminster' } },
    ])
    await streets.activate('downing')
    const find = async (extra: Partial<GeoParams>) => (await suggest({ q: '1600 downing st', params: params(extra) }, { index: streets, store: sampleStore(), attribution }, CONFIG)).body.results
    const near = await find({ proximity: { lat: 51.5, lng: -0.12 } })
    expect(near.map(r => r.id)).toEqual(['mhq:street:9010', `mhq:address:${us!.id}:1600`])
    expect(near[0]!.properties!.confidence).toBe('street')
    // Asked from nowhere in particular, the house that is known comes first.
    expect((await find({}))[0]!.id).toBe(`mhq:address:${us!.id}:1600`)
  })

  it('via verdi 5 milano: the street in Milan, among a province full of them (#273)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const via = (id: string, name: string, localities: string[], importance: number) => ({ ...base, id, name, name_alt: [], country: 'IT', locality: localities.map(l => l.toLowerCase()), region: [], postcodes: [], importance, display: { street: name, locality: localities[0]! } })
    const italy = new MemoryStreetIndex()
    await italy.createRelease('italy')
    await italy.import('italy', [
      ...Array.from({ length: 40 }, (_, i) => via(String(9100 + i), 'via verdi', [`Comune${i}`, 'Milano'], 600_000 + i)),
      ...Array.from({ length: 40 }, (_, i) => via(String(9200 + i), 'via milano', [`Comune${i}`, 'Milano'], 600_000 + i)),
      via('9001', 'via giuseppe verdi', ['Milano'], 500_000),
      via('9002', 'via torino', ['Milano'], 700_000),
    ])
    await italy.activate('italy')
    const asked: Array<string | undefined> = []
    const search = italy.search.bind(italy)
    italy.search = (hypotheses, options) => {
      asked.push(...hypotheses.map(h => h.town))
      return search(hypotheses, options)
    }
    const find = async (q: string) => {
      asked.length = 0
      const { body, degraded } = await suggest({ q, params: params({ countries: ['IT'] }) }, { index: italy, store: null, attribution }, CONFIG)
      expect(degraded).toBe(q.includes('5'))
      return body.results.map(r => r.id)
    }
    expect((await find('via verdi 5 milano'))[0]).toBe('mhq:street:9001')
    expect((await find('via verdi milano'))[0]).toBe('mhq:street:9001')
    // The town still being typed.
    expect((await find('via verdi mila'))[0]).toBe('mhq:street:9001')
    // A street called after the town is one of many, and the town is not asked for.
    expect(await find('via milano')).not.toContain('mhq:street:9002')
    expect(asked.filter(Boolean)).toEqual([])
    // Nor when the first search has a street of the town.
    expect((await find('via torino milano'))[0]).toBe('mhq:street:9002')
    expect(asked.filter(Boolean)).toEqual([])
  })

  it('via verdi roma: the street in Rome, though one in Romano di Lombardia is found first', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const via = (id: string, localities: string[], importance: number) => ({ ...base, id, name: 'via verdi', name_alt: [], country: 'IT', locality: localities.map(foldText), region: [], postcodes: [], importance, display: { street: 'Via Verdi', locality: localities[0]! } })
    const italy = new MemoryStreetIndex()
    await italy.createRelease('italy')
    await italy.import('italy', [
      via('9000', ['Romano di Lombardia', 'Bergamo'], 700_000),
      ...Array.from({ length: 10 }, (_, i) => via(String(9100 + i), [`Comune${i}`, 'Roma'], 600_000 + i)),
      via('9001', ['Roma'], 500_000),
    ])
    await italy.activate('italy')
    // The engine gives the most important ones, and that in Rome is none of them.
    const search = italy.search.bind(italy)
    italy.search = async (hypotheses, options) => (await search(hypotheses, options)).map((hits, i) => hypotheses[i]!.town ? hits : hits.filter(hit => hit.document.id !== '9001'))
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['IT'] }) }, { index: italy, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('via verdi roma'))[0]).toBe('mhq:street:9001')
    expect((await find('via verdi romano'))[0]).toBe('mhq:street:9000')
  })

  it('horní praha: the street of Prague, where the quarter Horní Počernice is full of others (#479)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const ulice = (id: string, name: string, localities: string[], importance: number) => ({ ...base, id, name: foldText(name), name_alt: [], country: 'CZ', locality: localities.map(foldText), region: [], postcodes: [], importance, display: { street: name, locality: localities[0]! } })
    const prague = new MemoryStreetIndex()
    await prague.createRelease('prague')
    await prague.import('prague', [
      ...Array.from({ length: 40 }, (_, i) => ulice(String(9100 + i), `Náchodská ${i}`, ['Praha', 'Horní Počernice'], 600_000 + i)),
      ...Array.from({ length: 40 }, (_, i) => ulice(String(9150 + i), `Dolnoměcholupská ${i}`, ['Praha', 'Dolní Měcholupy'], 600_000 + i)),
      // Prague has a street called after itself, in a quarter with the same word.
      ulice('9200', 'Praha', ['Praha', 'Horní Počernice'], 900_000),
      ulice('9001', 'Horní', ['Praha', 'Nusle'], 400_000),
      ulice('9002', 'Horní', ['Ostrava'], 800_000),
      ulice('9003', 'Dolní', ['Praha', 'Nusle'], 400_000),
    ])
    await prague.activate('prague')
    // As Typesense does: two words in one field come before two words in two.
    const search = prague.search.bind(prague)
    prague.search = async (hypotheses, options) => (await search(hypotheses, options)).map((hits, i) => hypotheses[i]!.town ? hits : hits.filter(hit => hit.document.locality.includes('horni pocernice') || hit.document.locality.includes('dolni mecholupy')))
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['CZ'] }) }, { index: prague, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('horní praha'))[0]).toBe('mhq:street:9001')
    expect((await find('1463/4 horní praha'))[0]).toBe('mhq:street:9001')
    expect((await find('horní 1463/4 praha'))[0]).toBe('mhq:street:9001')
    expect((await find('dolní praha'))[0]).toBe('mhq:street:9003')
  })

  it('via xx settembre genova: the street Genoa writes Via Venti Settembre, before a village\'s XX Settembre (#279)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const via = (id: string, name: string, localities: string[], importance: number) => ({ ...base, id, name, name_alt: [], country: 'IT', locality: localities.map(l => l.toLowerCase()), region: [], postcodes: [], importance, display: { street: name, locality: localities[0]! } })
    const italy = new MemoryStreetIndex()
    await italy.createRelease('dates')
    await italy.import('dates', [
      via('9301', 'via xx settembre', ['Camogli', 'Genova'], 900_000),
      via('9302', 'via venti settembre', ['Genova'], 500_000),
      via('9303', 'corso vittorio emanuele secondo', ['Milano'], 500_000),
      via('9304', 'corso vittorio emanuele ii', ['Bari'], 900_000),
    ])
    await italy.activate('dates')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['IT'] }) }, { index: italy, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await find('via xx settembre 20 genova')).toBe('mhq:street:9302')
    expect(await find('via 20 settembre genova')).toBe('mhq:street:9302')
    expect(await find('via venti settembre camogli')).toBe('mhq:street:9301')
    expect(await find('corso vittorio emanuele ii 20 milano')).toBe('mhq:street:9303')
    expect(await find('corso vittorio emanuele ii 20 bari')).toBe('mhq:street:9304')
  })

  it('marszałkowska war: the street in Warsaw while its name is typed, though the engine completes "war" to others (#285)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, alt: string[], town: string, importance: number, region: string[] = []) =>
      ({ ...base, id, kind, name, name_alt: alt, country, locality: kind === 'street' ? [town.toLowerCase()] : [], region, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const documents = [
      doc('9401', 'place', 'PL', 'warsaw', ['warszawa'], 'Warsaw', 900_000),
      doc('9402', 'place', 'PL', 'warta', [], 'Warta', 100_000),
      doc('9403', 'street', 'PL', 'marszalkowska', [], 'Warszawa', 700_000),
      doc('9404', 'street', 'PL', 'marszalkowska', [], 'Wegorzewo', 800_000, ['warminsko mazurskie']),
      doc('9411', 'place', 'FR', 'marseille', [], 'Marseille', 900_000),
      doc('9412', 'street', 'FR', 'rue de la republique', [], 'Marseille', 700_000),
      doc('9413', 'street', 'FR', 'rue de la republique', [], 'Sainte Marie', 600_000),
      doc('9414', 'street', 'FR', 'rue du general leclerc', [], 'Lyon', 600_000),
      doc('9415', 'place', 'FR', 'gennevilliers', [], 'Gennevilliers', 800_000),
    ]
    const europe = new MemoryStreetIndex()
    await europe.createRelease('typed')
    await europe.import('typed', documents)
    await europe.activate('typed')
    // An engine that never completes a word to one of the two cities.
    const asked: Array<string | undefined> = []
    const search = europe.search.bind(europe)
    europe.search = async (hypotheses, options) => {
      asked.push(...hypotheses.map(h => h.town))
      return (await search(hypotheses, options)).map((hits, i) => hypotheses[i]!.town ? hits : hits.filter(hit => !['9401', '9403', '9411', '9412'].includes(hit.document.id)))
    }
    const towns = (await loadBigTowns(europe))!
    expect(towns.size).toBe(4)
    const find = async (q: string, country: string, extra: Partial<GeoParams> = {}) => {
      asked.length = 0
      return (await suggest({ q, params: params({ countries: [country], ...extra }) }, { index: europe, store: null, attribution, towns }, CONFIG)).body.results.map(r => r.id)
    }
    expect((await find('marszałkowska war', 'PL'))[0]).toBe('mhq:street:9403')
    expect(await find('rue de la république mar', 'FR')).toContain('mhq:street:9412')
    expect((await find('mar', 'FR', { types: ['place'] }))[0]).toBe('mhq:place:9411')
    // The town as it is typed, where streets write its first word short: `ft wo`.
    const fortWorth = new BigTowns([doc('9421', 'place', 'US', 'fort worth', [], 'Fort Worth', 800_000)])
    const typed = await suggest({ q: 'fort wo', params: params({ countries: ['US'] }) }, { index: europe, store: null, attribution, towns: fortWorth }, CONFIG)
    expect(typed.body.results.map(r => r.id)).toEqual(['mhq:place:9421'])
    // A word of the street's own name is not a town, though one starts with it.
    expect((await find('rue du gen', 'FR'))[0]).toBe('mhq:street:9414')
    expect(asked.filter(Boolean)).toEqual([])
    // Nothing is asked of a town in another country, nor when places are not wanted.
    expect(await find('marszałkowska mar', 'PL')).not.toContain('mhq:street:9412')
    expect(await find('mar', 'FR', { types: ['street'] })).not.toContain('mhq:place:9411')
  })

  it('rue victor hugo pa: the street in the largest towns that start with two letters (#394)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, importance: number, region: string[] = []) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: kind === 'street' ? [town.toLowerCase()] : [], region, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('two')
    await index.import('two', [
      doc('9601', 'place', 'FR', 'paris', 'Paris', 950_000),
      doc('9602', 'place', 'FR', 'pau', 'Pau', 700_000),
      doc('9603', 'street', 'FR', 'rue victor hugo', 'Pau', 400_000),
      doc('9604', 'street', 'FR', 'rue victor hugo', 'Saint Paul', 500_000),
      doc('9605', 'street', 'FR', 'rue pasteur', 'Lyon', 500_000),
      doc('9606', 'place', 'US', 'ilion', 'Ilion', 600_000),
      doc('9607', 'street', 'US', 'main st', 'Ilion', 500_000, ['ny']),
      doc('9608', 'street', 'US', 'main st', 'Peoria', 500_000, ['il', 'illinois']),
    ])
    await index.activate('two')
    // An engine that tries a few of the words that start with `pa`, and Pau is not among them.
    const asked: string[] = []
    const search = index.search.bind(index)
    index.search = async (hypotheses, options) => {
      asked.push(...hypotheses.flatMap(h => h.town ? [`${h.text}: ${h.town}`] : []))
      return (await search(hypotheses, options)).map((hits, i) => hypotheses[i]!.town ? hits : hits.filter(hit => hit.document.id !== '9603'))
    }
    const towns = (await loadBigTowns(index))!
    const find = async (q: string, extra: Partial<GeoParams> = {}) => {
      asked.length = 0
      return (await suggest({ q, params: params(extra) }, { index, store: null, attribution, towns }, CONFIG)).body.results.map(r => r.id)
    }
    expect(await find('rue victor hugo pa', { countries: ['FR'] })).toEqual(['mhq:street:9603', 'mhq:street:9604'])
    expect(asked.some(one => one.endsWith(': pau'))).toBe(true)
    // `rue` says the country as well.
    expect(await find('rue victor hugo pa')).toContain('mhq:street:9603')
    // Two letters that begin the street's own name, one letter, or no name before them: nothing more is asked.
    for (const q of ['rue pa', 'rue victor hugo p', 'hugo pa']) {
      await find(q, { countries: ['FR'] })
      expect([q, asked]).toEqual([q, []])
    }
    // Illinois is meant by `il`, not a town that starts so.
    expect(await find('main st il', { countries: ['US'] })).toContain('mhq:street:9608')
    expect(asked).toEqual([])
  })

  it('via pontida mil, via di mone tarpeo roma: looks where the street\'s language is spoken when no country is asked for (#320)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: kind === 'street' ? [town.toLowerCase()] : [], region: [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('spoken')
    await index.import('spoken', [
      doc('9501', 'place', 'US', 'milwaukee', 'Milwaukee', 950_000),
      doc('9502', 'place', 'IT', 'milano', 'Milano', 900_000),
      doc('9503', 'street', 'IT', 'via pontida', 'Milano', 500_000),
      // Has every word typed, by the end of its town's name.
      doc('9504', 'street', 'IT', 'via pontida', 'San Giuliano Milanese', 600_000),
      doc('9505', 'street', 'IT', 'via di monte tarpeo', 'Roma', 500_000),
      doc('9506', 'place', 'IT', 'roma', 'Roma', 940_000),
      doc('9509', 'street', 'LV', 'roberta hirsa iela', 'Riga', 500_000),
      doc('9510', 'place', 'LV', 'riga', 'Riga', 900_000),
      doc('9511', 'street', 'FR', 'r jean roberta hira', 'Le Moule', 500_000),
      doc('9512', 'street', 'US', 'calle real', 'Santa Barbara', 500_000),
      doc('9513', 'street', 'ES', 'c real', 'Santa Cruz', 600_000),
      doc('9507', 'street', 'PL', 'polna', 'Warszawa', 500_000),
      doc('9508', 'place', 'PL', 'warszawa', 'Warszawa', 930_000),
    ])
    await index.activate('spoken')
    // An engine whose few common words hold neither Milano nor Tarpeo, unless it looks in few countries.
    const asked: Array<string | undefined> = []
    const search = index.search.bind(index)
    index.search = async (hypotheses, options) => {
      asked.push(...hypotheses.map(h => h.town))
      return (await search(hypotheses, options)).map((hits, i) => hypotheses[i]!.town || hypotheses[i]!.countries ? hits : hits.filter(hit => !['9502', '9503', '9505', '9509'].includes(hit.document.id)))
    }
    const towns = (await loadBigTowns(index))!
    const find = async (q: string, extra: Partial<GeoParams> = {}) => (await suggest({ q, params: params(extra) }, { index, store: null, attribution, towns }, CONFIG)).body.results.map(r => r.id)
    expect((await find('via di mone tarpeo roma'))[0]).toBe('mhq:street:9505')
    // A street elsewhere has more of its words, but not the town.
    expect(await find('roberta hira iela riga')).toEqual(['mhq:street:9509'])
    expect(await find('roberta hira iela')).toEqual(['mhq:street:9509'])
    // The town typed is in a country that speaks another language.
    expect((await find('calle real xyzzy santa barbara'))[0]).toBe('mhq:street:9512')
    asked.length = 0
    expect(await find('via pontida mil')).toContain('mhq:street:9503')
    expect(asked.filter(Boolean)[0]).toBe('milano')
    // The town tells the country, and the country that `ulic` is a street.
    expect((await find('54 ulic polna warszawa'))[0]).toBe('mhq:street:9507')
  })

  it('av. de los insurgentes sur: finds a street typed with a small word too many (#325)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: kind === 'street' ? [foldText(town)] : [], region: [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('links')
    await index.import('links', [
      doc('9601', 'place', 'MX', 'ciudad insurgentes', 'Ciudad Insurgentes', 500_000),
      doc('9602', 'street', 'MX', 'ave insurgentes sur', 'Ciudad de México', 700_000),
      doc('9603', 'street', 'MX', 'ave de los insurgentes', 'Irapuato', 700_000),
      doc('9604', 'place', 'FR', 'paris', 'Paris', 990_000),
      doc('9605', 'street', 'FR', 'rue de rivoli', 'Paris', 700_000),
      doc('9606', 'street', 'FR', 'rue de la paix', 'Paris', 700_000),
    ])
    await index.activate('links')
    const asked: string[] = []
    const search = index.search.bind(index)
    index.search = (hypotheses, options) => {
      asked.push(...hypotheses.map(h => h.text))
      // As Typesense scores: the more words matched, the higher, in all searches of a request together.
      const length = (text: string) => text.split(' ').length
      const longest = Math.max(...hypotheses.map(h => length(h.text)))
      return search(hypotheses, options).then(lists => lists.map((list, i) => list.map(hit => ({ ...hit, textScore: hit.textScore * length(hypotheses[i]!.text) / longest }))))
    }
    const find = async (q: string, extra: Partial<GeoParams> = {}) => (await suggest({ q, params: params(extra) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('av. de los insurgentes sur 1602'))[0]).toBe('mhq:street:9602')
    expect((await find('av. de los insurgentes sur 1602', { countries: ['MX'] }))[0]).toBe('mhq:street:9602')
    expect((await find('rue de la rivoli paris', { countries: ['FR'] }))[0]).toBe('mhq:street:9605')
    asked.length = 0
    // Found as typed: nothing more is asked.
    expect(await find('rue de la paix paris', { countries: ['FR'] })).toEqual(['mhq:street:9606'])
    expect(asked).toEqual(['rue de la paix paris'])
  })

  it('mian street boston, pakr avenue: corrects a word of four letters when nothing has all the words (#326)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: kind === 'street' ? [foldText(town)] : [], region: [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('short')
    await index.import('short', [
      doc('9701', 'place', 'US', 'boston', 'Boston', 900_000),
      doc('9702', 'street', 'US', 'main st', 'Boston', 700_000),
      doc('9703', 'street', 'US', 'mian st', 'Ferndale', 300_000),
      doc('9704', 'street', 'US', 'park ave', 'New York', 800_000),
      doc('9705', 'place', 'US', 'new york', 'New York', 990_000),
      doc('9706', 'place', 'IT', 'roma', 'Roma', 950_000),
      doc('9707', 'street', 'IT', 'via del corso', 'Roma', 800_000),
      doc('9708', 'place', 'IT', 'romano banco', 'Romano Banco', 200_000),
    ])
    await index.activate('short')
    const asked: Array<boolean | undefined> = []
    const search = index.search.bind(index)
    index.search = (hypotheses, options) => {
      asked.push(...hypotheses.map(h => h.shortTypos))
      return search(hypotheses, options)
    }
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('mian street boston', 'US'))[0]).toBe('mhq:street:9702')
    expect((await find('350 pakr avenue new york', 'US'))[0]).toBe('mhq:street:9704')
    expect((await find('via del cors roma', 'IT'))[0]).toBe('mhq:street:9707')
    // A street that has the words as typed is the one meant, and nothing more is asked.
    asked.length = 0
    expect((await find('mian street ferndale', 'US'))[0]).toBe('mhq:street:9703')
    expect(asked.some(Boolean)).toBe(false)
  })

  it('rue sherbrooke est montréal: Montréal read by the rules of Canada, not France (#296)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', name: string, town: string, folded: string, importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country: 'CA', locality: [folded], region: ['quebec', 'qc'], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const canada = new MemoryStreetIndex()
    await canada.createRelease('canada')
    await canada.import('canada', [
      doc('9601', 'place', 'montreal', 'Montréal', 'montreal', 900_000),
      doc('9602', 'street', 'rue sherbrooke e', 'Montréal', 'montreal', 500_000),
      doc('9603', 'street', 'rue sherbrooke', 'Montréal-Est', 'montreal est', 600_000),
    ])
    await canada.activate('canada')
    const deps = { index: canada, store: null, attribution }
    const find = async (q: string, towns: Awaited<ReturnType<typeof loadBigTowns>>, extra: Partial<GeoParams> = {}) =>
      (await suggest({ q, params: params(extra) }, { ...deps, ...(towns ? { towns } : {}) }, CONFIG)).body.results[0]?.id
    const towns = await loadBigTowns(canada)
    expect(await find('rue sherbrooke est montréal', undefined)).toBe('mhq:street:9603')
    expect(await find('rue sherbrooke est montréal', towns)).toBe('mhq:street:9602')
    expect(await find('rue sherbrooke est montréal', towns, { biasCountry: 'FR' })).toBe('mhq:street:9602')
    expect(await find('rue sherbrooke montréal-est', towns)).toBe('mhq:street:9603')
  })

  it('rafína att: the town in Attica, though a street of it starts the same (#291)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, region: string[], importance = 500_000) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: [town.toLowerCase()], region, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const both = new MemoryStreetIndex()
    await both.createRelease('regions')
    await both.import('regions', [
      doc('9501', 'place', 'GR', 'rafina', 'Rafina', ['attica'], 400_000),
      doc('9502', 'street', 'GR', 'attikis', 'Rafina', [], 700_000),
      doc('9503', 'place', 'GR', 'rafina', 'Rafina', ['crete'], 450_000),
      doc('9511', 'place', 'US', 'springfield', 'Springfield', ['maine'], 300_000),
      doc('9512', 'street', 'US', 'main st', 'Springfield', ['ma'], 700_000),
      doc('9513', 'place', 'US', 'springfield', 'Springfield', ['massachusetts'], 590_000),
    ])
    await both.activate('regions')
    let searches = 0
    const search = both.search.bind(both)
    both.search = (hypotheses, options) => (searches++, search(hypotheses, options))
    const find = async (q: string, country: string, extra: Partial<GeoParams> = {}) => {
      searches = 0
      return (await suggest({ q, params: params({ countries: [country], ...extra }) }, { index: both, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    }
    expect(await find('rafína att', 'GR')).toEqual(['mhq:place:9501', 'mhq:street:9502'])
    // What follows the town is a whole word of its street's name.
    expect((await find('springfield main', 'US'))[0]).toBe('mhq:street:9512')
    expect(searches).toBe(1)
    // The street first, as addresses are written, asks for no town.
    expect((await find('main st springfield', 'US'))[0]).toBe('mhq:street:9512')
    expect(searches).toBe(1)
    // Nor when places are not wanted.
    expect(await find('rafína att', 'GR', { types: ['street'] })).toEqual(['mhq:street:9502'])
  })

  it('harju tänav tallinn: the street, though all of Tallinn is in Harju maakond', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, name: string, town: string, importance: number) => ({ ...base, id, name, name_alt: [], country: 'EE', locality: [town.toLowerCase()], region: ['harju maakond'], postcodes: [], importance, display: { street: name, locality: town } })
    const index = new MemoryStreetIndex()
    await index.createRelease('tallinn')
    const documents = [...Array.from({ length: 8 }, (_, i) => street(`971${i}`, `linna${i} tn`, 'Tallinn', 900_000 - i)), street('9799', 'harju tn', 'Tallinn', 100)]
    await index.import('tallinn', documents)
    await index.activate('tallinn')
    let searches = 0
    const search = index.search.bind(index)
    // Typesense finds every word of the query in any street of the town, one of them in its region, and offers the most important ones.
    index.search = async (hypotheses, options) => {
      searches++
      const lists = await search(hypotheses, options)
      return lists.map((list, i) => hypotheses[i]!.town || !hypotheses[i]!.text.startsWith('harju')
        ? list
        : documents.filter(d => d.id !== '9799').map(document => ({ document, textScore: 1, typos: 0 })))
    }
    const first = async (q: string) => {
      searches = 0
      return (await suggest({ q, params: params({ countries: ['EE'] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    }
    expect(await first('harju tänav tallinn')).toBe('mhq:street:9799')
    // A street found by its name needs no second look.
    expect(await first('linna3 tänav tallinn')).toBe('mhq:street:9713')
    expect(searches).toBe(1)
  })

  it('finds a number on either stretch of a street that reads the same, and lists the street once (#306)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const stretch = (id: string, lng: number, importance: number) => ({ ...base, id, name: 'e main st', name_alt: ['east main st'], country: 'US', locality: ['sun prairie'], region: ['wi'], postcodes: ['53590'], importance, location: { lat: 43.18, lng }, display: { street: 'East Main Street', locality: 'Sun Prairie', region: 'WI', postcode: '53590' } })
    const index = new MemoryStreetIndex()
    await index.createRelease('stretches')
    await index.import('stretches', [stretch('9801', -89.21, 500_000), stretch('9802', -89.17, 200_000)])
    await index.activate('stretches')
    const blob = (houseNumber: string) => decodeStreet(encodeStreet([{ houseNumber, unit: null, postcode: null, placement: 'rooftop', sourceId: 0, latE6: fromDegrees(43.18), lngE6: fromDegrees(-89.17) }]), ['register'])
    const numbers = new Map([['9801', blob('100')], ['9802', blob('4000')]])
    const store = {
      lookupStreets: async (refs: ReadonlyArray<{ id: string | bigint, houseNumber?: string }>) => ({
        status: 'ok',
        release: 'stretches',
        streets: refs.map(r => ({ id: String(r.id), found: true, addresses: 1, match: findHouseNumber(numbers.get(String(r.id))!, r.houseNumber!) })),
      }),
    } as unknown as NonNullable<Parameters<typeof suggest>[1]['store']>
    const texts = async (q: string) => (await suggest({ q, params: params({ countries: ['US'] }) }, { index, store, attribution }, CONFIG)).body.results.map(r => r.text)
    expect(await texts('east main st sun prairie')).toEqual(['East Main Street, Sun Prairie, WI 53590'])
    expect((await texts('4000 east main st sun prairie'))[0]).toBe('4000 East Main Street, Sun Prairie, WI 53590')
    expect((await texts('100 east main st sun prairie'))[0]).toBe('100 East Main Street, Sun Prairie, WI 53590')
  })

  it('lombard avenue san francisco: the street in that town, under the type it has (#311)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, hidden: string[] = [], importance = 600_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: shown.toLowerCase(), alt: [] }
      return { ...base, id, kind, name, name_alt: [...alt, ...hidden], country, locality: [town.toLowerCase()], region: [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('types')
    await index.import('types', [
      doc('8101', 'street', 'US', 'Lombard Street', 'San Francisco'),
      doc('8102', 'street', 'US', 'Lombard Avenue', 'Oxnard', [], 700_000),
      doc('8103', 'place', 'US', 'San Francisco', 'San Francisco', [], 800_000),
      // Palma's register gives no type: `calle` and `carrer` are only searchable.
      doc('8111', 'street', 'ES', 'Joan Miró', 'Palma', ['calle joan miro', 'carrer joan miro']),
      doc('8112', 'street', 'ES', 'Avinguda Joan Miró', 'Barcelona', [], 700_000),
      doc('8113', 'street', 'ES', 'Manacor', 'Palma', ['calle manacor', 'carrer manacor']),
      doc('8114', 'street', 'ES', 'Calle Vía Palma', 'Manacor', [], 700_000),
    ])
    await index.activate('types')
    // As production runs it, a town typed in full may still be one that is begun.
    const towns = (await loadBigTowns(index))!
    const ask = async (q: string, country: string, more: { towns?: BigTowns }) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution, ...more }, CONFIG)).body.results.map(r => r.id)
    const find = async (q: string, country: string) => {
      const found = await ask(q, country, { towns })
      expect([q, (await ask(q, country, {}))[0]]).toEqual([q, found[0]])
      return found
    }
    expect((await find('lombard avenue san francisco', 'US'))[0]).toBe('mhq:street:8101')
    expect((await ask('lombard avenue san fran', 'US', { towns }))[0]).toBe('mhq:street:8101')
    expect((await find('lombard st san francisco', 'US'))[0]).toBe('mhq:street:8101')
    // Where a town has the street typed, that one, and without a town every one.
    expect((await find('lombard avenue oxnard', 'US'))[0]).toBe('mhq:street:8102')
    expect((await find('lombard avenue', 'US'))[0]).toBe('mhq:street:8102')
    expect((await find('avinguda joan miró palma', 'ES'))[0]).toBe('mhq:street:8111')
    expect((await find('avinguda joan miró barcelona', 'ES'))[0]).toBe('mhq:street:8112')
    for (const q of ['carrer de manacor palma', 'c/ manacor palma', 'manacor palma'])
      expect([q, (await find(q, 'ES'))[0]]).toEqual([q, 'mhq:street:8113'])
    // A name no street of the town has stays the town's.
    expect((await find('mulholland avenue san francisco', 'US'))[0]).toBe('mhq:place:8103')
  })

  it('sherbrooke street west montreal: the French street, and the half that was typed (#315)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, importance = 600_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('CA')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'CA', locality: [foldText(town)], region: [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('montreal')
    await index.import('montreal', [
      doc('8301', 'street', 'rue Sherbrooke O', 'Montréal'),
      doc('8302', 'street', 'rue Sherbrooke E', 'Montréal', 700_000),
      doc('8303', 'street', 'rue Sainte-Catherine O', 'Montréal'),
      doc('8304', 'street', 'rue Sainte-Catherine E', 'Montréal', 700_000),
      doc('8305', 'street', 'rue Crescent', 'Montréal'),
      doc('8306', 'street', 'Crescent ST', 'Toronto', 700_000),
      doc('8307', 'place', 'Montréal', 'Montréal', 800_000),
    ])
    await index.activate('montreal')
    const towns = (await loadBigTowns(index))!
    const first = async (q: string) => (await suggest({ q, params: params({ countries: ['CA'] }) }, { index, store: null, attribution, towns }, CONFIG)).body.results[0]?.id
    for (const [q, id] of [['sherbrooke street west montreal', '8301'], ['sherbrooke st w montreal', '8301'], ['sherbrooke ouest montreal', '8301'], ['sherbrooke street east montreal', '8302'], ['saint catherine street west montreal', '8303'], ['sainte catherine st e montreal', '8304'], ['crescent street montreal', '8305'], ['crescent street toronto', '8306']] as const)
      expect([q, await first(q)]).toEqual([q, `mhq:street:${id}`])
  })

  it('madrid madrid: the town in a region of its name, before the streets (#309)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, region: string, importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: [town.toLowerCase()], region: [region], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('double')
    await index.import('double', [
      doc('9901', 'place', 'ES', 'madrid', 'Madrid', 'madrid', 300_000),
      ...Array.from({ length: 6 }, (_, i) => doc(`991${i}`, 'street', 'ES', 'avenida madrid', `Town ${i}`, 'madrid', 700_000 + i)),
      doc('9902', 'place', 'LI', 'triesen', 'Triesen', 'triesen', 5000),
      ...Array.from({ length: 6 }, (_, i) => doc(`992${i}`, 'street', 'LI', `gasse${i}`, 'Triesen', 'triesen', 700_000 + i)),
      doc('9903', 'place', 'DE', 'baden baden', 'Baden-Baden', 'baden wurttemberg', 300_000),
      doc('9904', 'place', 'DE', 'baden', 'Baden', 'baden wurttemberg', 1000),
    ])
    await index.activate('double')
    onlyStreetsAtFirst(index)
    const first = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('madrid madrid', 'ES')).toBe('mhq:place:9901')
    expect(await first('triesen triesen', 'LI')).toBe('mhq:place:9902')
    expect(await first('baden-baden', 'DE')).toBe('mhq:place:9903')
  })

  it('dornbirn: the town typed by its whole name, before the streets that lie in it (#310)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: [town.toLowerCase()], region: [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('towns')
    await index.import('towns', [
      doc('8001', 'place', 'AT', 'dornbirn', 'Dornbirn', 540_000),
      ...Array.from({ length: 6 }, (_, i) => doc(`801${i}`, 'street', 'AT', `gasse${i}`, 'Dornbirn', 700_000 + i)),
      doc('8002', 'place', 'FR', 'narbonne', 'Narbonne', 540_000),
      ...Array.from({ length: 6 }, (_, i) => doc(`802${i}`, 'street', 'US', 'narbonne ave', `Town ${i}`, 700_000 + i)),
      doc('8003', 'place', 'US', 'spring valley', 'Spring Valley', 540_000),
      ...Array.from({ length: 6 }, (_, i) => doc(`803${i}`, 'street', 'US', `lane${i}`, 'Spring Valley', 700_000 + i)),
    ])
    await index.activate('towns')
    onlyStreetsAtFirst(index)
    let searches = 0
    const search = index.search.bind(index)
    index.search = (hypotheses, options) => (searches++, search(hypotheses, options))
    const find = async (q: string, extra: Partial<GeoParams> = {}) => {
      searches = 0
      return (await suggest({ q, params: params(extra) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    }
    expect((await find('Dornbirn', { countries: ['AT'] }))[0]).toBe('mhq:place:8001')
    expect((await find('spring valley', { countries: ['US'] }))[0]).toBe('mhq:place:8003')
    // Streets of that very name come first, but never without the town.
    const narbonne = await find('narbonne')
    expect(narbonne[0]).toStartWith('mhq:street:802')
    expect(narbonne[1]).toBe('mhq:place:8002')
    // A name still being typed asks for no town, nor does an address, nor a search for streets.
    await find('narbo')
    expect(searches).toBe(1)
    await find('gasse3 dornbirn', { countries: ['AT'] })
    expect(searches).toBe(1)
    expect(await find('dornbirn', { countries: ['AT'], types: ['street'] })).not.toContain('mhq:place:8001')
    expect(searches).toBe(1)
  })

  it('state highway 35 s palacios: the street without a word its register lacks (#360)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, country: string, street: string, town: string) => {
      const { name, alt } = canonicalStreet(street, profileFor(country)!)
      return { ...base, id, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance: 100, display: { street, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('spare')
    await index.import('spare', [
      doc('9301', 'US', 'State Highway 35', 'Palacios'), doc('9302', 'US', 'State Highway 35 South', 'Port Lavaca'),
      doc('9303', 'US', 'North Main Street', 'Fargo'), doc('9304', 'US', 'Main Street', 'Moorhead'),
      doc('9305', 'HR', 'Trg Nikole Zrinskog', 'Zagreb'), doc('9306', 'HR', 'Trg Nikole Tesle', 'Zagreb'), doc('9307', 'HR', 'Trg Nikole Šubića Zrinskog', 'Split'),
      doc('9308', 'IT', 'Via Giuseppe Verdi', 'Milano'),
      doc('9309', 'MX', 'Avenida Farías', 'Tuxtla Chico'), doc('9310', 'MX', 'Calle Francisco Farías', 'Tuxtla Chico'), doc('9311', 'MX', 'Avenida Farías Sur', 'Tapachula'),
    ])
    await index.activate('spare')
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('state highway 35 s palacios', 'US'))[0]).toBe('mhq:street:9301')
    expect((await find('state highway 35 s port lavaca', 'US'))[0]).toBe('mhq:street:9302')
    expect((await find('trg nikole šubića zrinskog zagreb', 'HR'))[0]).toBe('mhq:street:9305')
    expect((await find('trg nikole šubića zrinskog split', 'HR'))[0]).toBe('mhq:street:9307')
    expect((await find('av farías sur tuxtla chico', 'MX'))[0]).toBe('mhq:street:9309')
    expect((await find('av farías sur tapachula', 'MX'))[0]).toBe('mhq:street:9311')
  })

  it('n main st quakertown pa: no street of another state, but the town or a street around it (#400)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, name: string, town: string, region: string, location = { lat: 35, lng: -90 }) => {
      const { name: own, alt } = canonicalStreet(name, profileFor('US')!)
      return { ...base, id, name: own, name_alt: alt, country: 'US', locality: [foldText(town)], region: [region.toLowerCase()], postcodes: [], importance: 900, location, display: { street: name, locality: town, region } }
    }
    const place = (id: string, name: string, region: string, location: { lat: number, lng: number }) => ({ ...base, id, kind: 'place' as const, name: foldText(name), name_alt: [], country: 'US', locality: [foldText(name)], region: [foldText(region)], postcodes: [], importance: 500, location, display: { locality: name, region } })
    const index = new MemoryStreetIndex()
    await index.createRelease('states')
    await index.import('states', [
      street('9501', 'North Main Street', 'Logan', 'UT'), street('9502', 'North Broad Street', 'New Orleans', 'LA'),
      street('9503', 'Old Bethlehem Pike', 'Lower Gwynedd Township', 'PA', { lat: 40.19, lng: -75.25 }), street('9504', 'Butler Avenue', 'Lower Gwynedd Township', 'PA', { lat: 40.17, lng: -75.23 }),
      street('9505', 'Butler Avenue', 'Fresno', 'CA'), street('9506', 'Evergreen Wy', 'Manteca', 'CA'), street('9507', 'Evergreen Way', 'Everett', 'WA'),
      place('9511', 'Quakertown', 'Pennsylvania', { lat: 40.44, lng: -75.34 }), place('9512', 'Quakertown', 'New Jersey', { lat: 40.56, lng: -74.94 }),
      place('9513', 'Ambler', 'Pennsylvania', { lat: 40.15, lng: -75.22 }), place('9514', 'Philadelphia', 'Mississippi', { lat: 32.77, lng: -89.11 }),
    ])
    await index.activate('states')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['US'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect(await find('n main st quakertown pa')).toEqual(['mhq:place:9511'])
    expect(await find('12 n main st quakertown pa 18951')).toEqual(['mhq:place:9511'])
    // The register has it 28 km away, which is another town's, and Ambler's post office delivers to the township.
    expect(await find('2360 n old bethlehem pike quakertown pa')).toEqual(['mhq:place:9511'])
    expect(await find('butler ave ambler pa')).toEqual(['mhq:street:9504'])
    expect((await find('n old bethlehem pike pa'))[0]).toBe('mhq:street:9503')
    // Without the town in that state, what was found is all there is.
    expect((await find('n broad st philadelphia pa'))[0]).toBe('mhq:street:9502')
    // `wy` is Wyoming, but not before another state.
    expect((await find('evergreen wy everett wa'))[0]).toBe('mhq:street:9507')
  })

  it('high st: asks nothing where only houses are wanted and no number is typed (#343)', async () => {
    const counting = new MemoryStreetIndex()
    await counting.createRelease('sample')
    await counting.import('sample', sampleDocuments())
    await counting.activate('sample')
    let searches = 0
    const search = counting.search.bind(counting)
    counting.search = (hypotheses, options) => {
      searches += 1
      return search(hypotheses, options)
    }
    const find = async (q: string, types: GeoParams['types']) => (await suggest({ q, params: params({ types }) }, { index: counting, store: sampleStore(), attribution }, CONFIG)).body.results
    expect(await find('pennsylvania avenue', ['address'])).toEqual([])
    expect(searches).toBe(0)
    // With a number the house is found, and with streets wanted too the street.
    expect((await find('1600 pennsylvania avenue', ['address'])).length).toBeGreaterThan(0)
    expect((await find('pennsylvania avenue', ['address', 'street'])).length).toBeGreaterThan(0)
  })

  it('av. miguel angel de quevedo 4040: the house the Mexican register has under Calle', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, country: string, street: string, town: string, lat: number, lng: number) => {
      const { name, alt } = canonicalStreet(street, profileFor(country)!)
      return { ...base, id, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance: 100, location: { lat, lng }, display: { street, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('types')
    await index.import('types', [
      doc('9201', 'MX', 'Avenida Miguel Ángel de Quevedo', 'Coyoacán', 19.34, -99.16), doc('9202', 'MX', 'Calle Miguel Angel de Quevedo', 'Veracruz', 19.18, -96.14),
      doc('9203', 'MX', 'Calle Miguel Ángel de Quevedo', 'Guadalajara', 20.67, -103.38),
      doc('9204', 'US', 'Lombard Street', 'San Francisco', 37.8, -122.42), doc('9205', 'US', 'Lombard Avenue', 'San Francisco', 37.7, -122.4),
    ])
    await index.activate('types')
    let searches = 0
    const search = index.search.bind(index)
    index.search = (hypotheses, options) => {
      searches += 1
      return search(hypotheses, options)
    }
    const houses = new Map([['9201', '120'], ['9202', '4040'], ['9203', '8'], ['9204', '500'], ['9205', '7']].map(([id, houseNumber]) =>
      [id!, decodeStreet(encodeStreet([{ houseNumber: houseNumber!, unit: null, postcode: null, placement: 'rooftop', sourceId: 0, latE6: fromDegrees(19.18), lngE6: fromDegrees(-96.14) }]), ['register'])]))
    const store = {
      lookupStreets: async (refs: ReadonlyArray<{ id: string | bigint, houseNumber?: string }>) => ({
        status: 'ok',
        release: 'types',
        streets: refs.map(r => ({ id: String(r.id), found: true, addresses: 1, match: findHouseNumber(houses.get(String(r.id))!, r.houseNumber!) })),
      }),
    } as unknown as NonNullable<Parameters<typeof suggest>[1]['store']>
    const find = async (q: string, country: string) => {
      searches = 0
      const { body } = await suggest({ q, params: params({ countries: [country] }) }, { index, store, attribution }, CONFIG)
      return body.results.map(r => r.text)
    }
    const found = await find('av. miguel angel de quevedo 4040', 'MX')
    expect(found[0]).toStartWith('Calle Miguel Angel de Quevedo 4040, Veracruz')
    // The avenue typed is still offered, a street elsewhere without the house is not.
    expect(found.some(text => text.startsWith('Avenida Miguel Ángel de Quevedo, Coyoacán'))).toBeTrue()
    expect(found.some(text => text.includes('Guadalajara'))).toBeFalse()
    // Nothing more is asked where the avenue has the house.
    expect((await find('av. miguel angel de quevedo 120', 'MX'))[0]).toStartWith('Avenida Miguel Ángel de Quevedo 120')
    expect(searches).toBe(1)
    // In the US a street and an avenue of one name are two streets.
    expect((await find('lombard ave 500 san francisco', 'US')).some(text => text.includes('Street'))).toBeFalse()
  })

  it('gudja: a town before the streets named after it nearby, also half typed, misspelt or before its region (#358)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    type At = readonly [lat: number, lng: number]
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, [lat, lng]: At, region: string[] = [], importance = kind === 'place' ? 500_000 : 600_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region, postcodes: [], importance, addresses: 0, location: { lat, lng }, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const [gudja, ghaxaq, giljan, porto, murca, vilaReal] = [[35.85, 14.5], [35.845, 14.52], [35.92, 14.49], [41.15, -8.61], [41.41, -7.45], [41.3, -7.74]] as const
    const documents = [
      doc('9101', 'place', 'MT', 'Gudja', 'Gudja', gudja), doc('9102', 'street', 'MT', 'Triq il-Gudja', 'Għaxaq', ghaxaq),
      doc('9103', 'place', 'MT', 'San Ġiljan', 'San Ġiljan', giljan),
      ...Array.from({ length: 6 }, (_, i) => doc(`911${i}`, 'street', 'MT', `Triq Numru${i}`, 'San Ġiljan', giljan)),
      ...Array.from({ length: 6 }, (_, i) => doc(`912${i}`, 'street', 'MT', `Triq Dahla${i}`, 'Gudja', gudja)),
      // A region of its own, and a street named after the town in another.
      doc('9104', 'place', 'PT', 'Murça', 'Murça', murca, ['vila real']), doc('9105', 'place', 'PT', 'Vila Real', 'Vila Real', vilaReal, ['vila real'], 700_000),
      doc('9106', 'street', 'PT', 'Rua Concelho Murça', 'Vila Real', vilaReal), doc('9107', 'place', 'PT', 'Porto', 'Porto', porto, ['porto'], 900_000),
      // Named after a hamlet far from it: the street comes first, as before.
      doc('9108', 'place', 'PT', 'Falcão', 'Falcão', [38.7, -9.1], [], 300_000), doc('9109', 'street', 'PT', 'Rua Falcão', 'Porto', porto),
      // A street of the town's name on the other island, or called as the town is, and one of a small street far from a larger town.
      doc('9121', 'place', 'MT', 'Fgura', 'Fgura', [35.87, 14.52]), doc('9122', 'street', 'MT', 'Sqaq il-Fgura', 'Kerċem', [36.04, 14.22], [], 260_000),
      doc('9123', 'place', 'MT', 'Żabbar', 'Żabbar', [35.87, 14.53]), doc('9124', 'street', 'MT', 'Zabbar', 'Fgura', [35.87, 14.52], [], 260_000),
      doc('9125', 'place', 'FR', 'Clichy', 'Clichy', [48.9, 2.31]), doc('9126', 'street', 'FR', 'Allée Clichy', 'Domont', [49.03, 2.33], [], 300_000),
      // Towns people mean, though a street in a large city weighs more, and one whose street is called just that (#447).
      doc('9131', 'place', 'IT', 'Lodi', 'Lodi', [45.31, 9.5], [], 540_000), doc('9132', 'street', 'IT', 'Corso Lodi', 'Milano', [45.44, 9.2], [], 690_000),
      doc('9133', 'place', 'IT', 'Cavour', 'Cavour', [44.78, 7.37], [], 460_000), doc('9134', 'street', 'IT', 'Via Cavour', 'Roma', [41.89, 12.49], [], 690_000),
      doc('9135', 'place', 'CZ', 'Vinohrady', 'Vinohrady', [48.9, 16.6], [], 480_000), doc('9136', 'street', 'CZ', 'Vinohrady', 'Brno', [49.18, 16.58], [], 600_000),
      // The city goes by its name without `City`, though York has it as a former name, and not where a town is called so (#449).
      doc('9141', 'place', 'US', 'New York City', 'New York City', [40.71, -74.01], ['new york'], 990_000), { ...doc('9142', 'place', 'US', 'York', 'York', [40.87, -97.59], ['nebraska'], 480_000), name_alt: ['new york'] },
      doc('9143', 'street', 'US', 'New York Avenue', 'Brooklyn', [40.66, -73.95], ['ny'], 700_000),
      doc('9144', 'place', 'US', 'Carson City', 'Carson City', [39.16, -119.77], ['nevada'], 700_000), doc('9145', 'place', 'US', 'Carson', 'Carson', [33.83, -118.28], ['california'], 590_000),
      // A known town and the code of its state, beside streets whose names go on with those letters (#454).
      doc('9151', 'place', 'US', 'York', 'York', [39.96, -76.73], ['pennsylvania'], 640_000), doc('9152', 'street', 'US', 'York Park Street', 'York', [34.99, -81.24], ['south carolina'], 700_000),
      doc('9153', 'place', 'US', 'Hartford', 'Hartford', [41.76, -72.68], ['connecticut'], 760_000), doc('9154', 'street', 'US', 'Hartford Ct', 'Dover', [39.16, -75.52], ['delaware'], 700_000),
      doc('9155', 'place', 'US', 'Salem', 'Salem', [41.49, -72.27], ['connecticut'], 430_000), doc('9156', 'street', 'US', 'Salem Ct', 'Dover', [39.17, -75.53], ['delaware'], 700_000),
      // The province's code is no beginning of Milanese, and D.C. no street (#455).
      doc('9161', 'place', 'IT', 'Milano', 'Milano', [45.46, 9.19], ['lombardia'], 960_000), doc('9162', 'street', 'IT', 'Viale Milano', 'San Giuliano Milanese', [45.4, 9.28], ['lombardia'], 700_000),
      doc('9163', 'street', 'IT', 'Via Dante', 'Milano', [45.467, 9.184], ['lombardia'], 600_000), doc('9164', 'street', 'IT', 'Via Dante Alighieri', 'San Giuliano Milanese', [45.39, 9.29], ['lombardia'], 700_000),
      doc('9165', 'place', 'US', 'Washington', 'Washington', [38.9, -77.04], ['dc', 'district of columbia'], 970_000), doc('9166', 'street', 'US', 'D Street Southeast', 'Washington', [38.88, -76.99], ['dc'], 700_000),
      // A part of a town with the name of its street.
      doc('9110', 'place', 'GB', 'Piccadilly', 'Piccadilly', [51.51, -0.14]), doc('9111', 'street', 'GB', 'Piccadilly', 'London', [51.51, -0.14]),
    ]
    const index = new MemoryStreetIndex()
    await index.createRelease('named')
    await index.import('named', documents)
    await index.activate('named')
    onlyStreetsAtFirst(index)
    const towns = new BigTowns(documents.filter(d => d.kind === 'place'))
    const find = async (q: string, country: string, proximity?: { lat: number, lng: number }) => (await suggest({ q, params: params({ countries: [country], ...(proximity ? { proximity } : {}) }) }, { index, store: null, towns, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, country, id] of [
      ['fgura', 'MT', '9121'], ['żabbar', 'MT', '9123'], ['clichy', 'FR', '9125'],
      ['lodi', 'IT', '9131'], ['new york', 'US', '9141'], ['New York, NY', 'US', '9141'], ['york pa', 'US', '9151'], ['York, PA', 'US', '9151'], ['hartford ct', 'US', '9153'], ['milano mi', 'IT', '9161'], ['Milano (MI)', 'IT', '9161'], ['washington d.c.', 'US', '9165'], ['new york new york', 'US', '9141'], ['carson', 'US', '9145'],
      ['gudja', 'MT', '9101'], ['gudjq', 'MT', '9101'], ['san ġil', 'MT', '9103'], ['san ġiljn', 'MT', '9103'],
      ['murça vila re', 'PT', '9104'], ['murça vila real', 'PT', '9104'], ['murçm vila real', 'PT', '9104'], ['murça vila rela', 'PT', '9104'],
    ] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, `mhq:place:${id}`])
    // Beside the street, it is the one meant.
    expect((await find('clichy', 'FR', { lat: 49.03, lng: 2.33 }))[0]).toBe('mhq:street:9126')
    expect((await find('falcão', 'PT')).slice(0, 2)).toEqual(['mhq:street:9109', 'mhq:place:9108'])
    expect((await find('piccadilly', 'GB'))[0]).toBe('mhq:street:9111')
    expect((await find('cavour', 'IT'))[0]).toBe('mhq:street:9134')
    expect((await find('new york avenue brooklyn', 'US'))[0]).toBe('mhq:street:9143')
    expect((await find('salem ct', 'US'))[0]).toBe('mhq:street:9156')
    expect((await find('Via Dante, 20123 Milano MI', 'IT'))[0]).toBe('mhq:street:9163')
    expect((await find('vinohrady', 'CZ'))[0]).toBe('mhq:street:9136')
    expect((await find('lodi', 'IT', { lat: 45.44, lng: 9.2 }))[0]).toBe('mhq:street:9132')
    expect((await find('triq il-gudja', 'MT'))[0]).toBe('mhq:street:9102')
  })

  it('80331 münchen: the town before streets named after it, where the index has no such postcode (#288)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, importance: number, postcodes: string[] = []) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('DE')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'DE', locality: [foldText(town)], region: ['bayern'], postcodes, importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('codes')
    await index.import('codes', [
      doc('9301', 'place', 'München', 'München', 900_000), doc('9302', 'place', 'Aying', 'Aying', 100_000),
      ...Array.from({ length: 6 }, (_, i) => doc(`931${i}`, 'street', 'München Straße', `Ort ${i}`, 700_000)),
      ...Array.from({ length: 6 }, (_, i) => doc(`932${i}`, 'street', 'Aying Weg', `Ort ${i}`, 700_000, ['85999'])),
    ])
    await index.activate('codes')
    onlyStreetsAtFirst(index)
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['DE'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const q of ['80331 münchen', 'münchen 80331'])
      expect([q, (await find(q))[0]]).toEqual([q, 'mhq:place:9301'])
    expect((await find('85653 aying'))[0]).toBe('mhq:place:9302')
  })

  describe('streets by another name (#411)', () => {
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, region: string[], postcodes: string[] = []) => {
      const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region, postcodes, importance: 400_000, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const first = async (documents: ReturnType<typeof doc>[], q: string, country: string) => {
      const index = new MemoryStreetIndex()
      await index.createRelease('named')
      await index.import('named', documents)
      await index.activate('named')
      return (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    }

    it('finds the first of May at the postcode typed, however the register writes the day', async () => {
      const days = ['Rua 1 de Maio', 'Rua 1º de Maio', 'Rua Primeiro de Maio']
      for (const own of days) {
        for (const elsewhere of days) {
          const documents = [doc('1', 'street', 'PT', own, 'Rio de Moinhos', ['evora'], ['7150321']), ...['Lisboa', 'Porto', 'Braga', 'Faro', 'Sintra', 'Loures'].map((town, i) => doc(`2${i}`, 'street', 'PT', elsewhere, town, [], [`130047${i}`]))]
          for (const typed of days)
            expect([own, elsewhere, typed, await first(documents, `${typed}, 7150-321`, 'PT')]).toEqual([own, elsewhere, typed, 'mhq:street:1'])
        }
      }
    })

    it('finds the street in a town whose name begins as the street does (#411)', async () => {
      const around = ['Sollenau', 'Kottingbrunn', 'Bad Vöslau', 'Winzendorf', 'Puchberg'].flatMap((town, i) => [
        doc(`2${i}`, 'street', 'AT', 'Wiener Neustädter Straße', town, ['wiener neustadt land'], [`26${10 + i}`]),
        doc(`3${i}`, 'street', 'AT', 'Wr. Neustädter Straße', `${town} Ost`, ['wiener neustadt land'], [`27${10 + i}`]),
      ])
      const index = new MemoryStreetIndex()
      await index.createRelease('named')
      await index.import('named', [
        ...around,
        doc('1', 'street', 'AT', 'Wiener Straße', 'Wiener Neustadt', [], ['2700']),
        { ...doc('2', 'place', 'AT', 'Wiener Neustadt', 'Wiener Neustadt', ['lower austria']), importance: 700_000 },
        doc('41', 'street', 'IT', 'Via Roma', 'Roma', ['lazio']),
        ...['Milano', 'Torino', 'Bari'].map((town, i) => doc(`5${i}`, 'street', 'IT', 'Via Roma', town, [])),
        { ...doc('4', 'place', 'IT', 'Roma', 'Roma', ['lazio']), importance: 900_000 },
        // Too small to be among the largest towns, and nothing here has its name.
        doc('61', 'street', 'DE', 'Tiergartenstraße', 'Tiergarten', ['berlin'], ['10785']),
        ...['Hannover', 'Krefeld', 'Dresden'].map((town, i) => doc(`7${i}`, 'street', 'DE', 'Tiergartenstraße', town, [])),
        // Gedimino g. in Vilnius has `vilniaus` a letter wrong.
        doc('81', 'street', 'LT', 'Vilniaus g.', 'Vilnius', []),
        doc('82', 'street', 'LT', 'Vilniaus g.', 'Kaunas', []),
        { ...doc('83', 'street', 'LT', 'Gedimino g.', 'Vilnius', []), importance: 800_000 },
      ])
      await index.activate('named')
      const towns = await loadBigTowns(index)
      // The engine has the many streets elsewhere first, and not the one in the town.
      const search = index.search.bind(index)
      index.search = async (asked, options) => (await search(asked, options)).map((hits, i) => asked[i]!.town ? hits : hits.filter(hit => !['1', '41', '61', '81'].includes(hit.document.id)))
      const first = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution, towns }, CONFIG)).body.results[0]?.id
      for (const q of ['wiener straße wiener neustadt', 'wiener straße 127 wiener neustadt', 'wr. str. 127 wiener neustadt', 'Wr. Str. 127, 2700 Wiener Neustadt'])
        expect([q, await first(q, 'AT')]).toEqual([q, 'mhq:street:1'])
      for (const q of ['via roma roma', 'via roma rom'])
        expect([q, await first(q, 'IT')]).toEqual([q, 'mhq:street:41'])
      for (const q of ['tiergartenstraße tiergarten', '6 tiergartenstraße tierg'])
        expect([q, await first(q, 'DE')]).toEqual([q, 'mhq:street:61'])
      expect(await first('vilniaus g. vilnius', 'LT')).toBe('mhq:street:81')
      expect(await first('wiener neustädter straße sollenau', 'AT')).toBe('mhq:street:20')
    })

    it('finds a Portuguese street written with its short words (#488)', async () => {
      const documents = [
        doc('1', 'street', 'PT', 'Praceta Arquiteto João Santos', 'Oliveira de Azeméis'), doc('2', 'street', 'PT', 'Praceta Henrique Galvão', 'Setúbal'), doc('3', 'street', 'PT', 'Praceta da Aldeia Velha', 'Castro Marim'),
        doc('4', 'street', 'PT', 'Avenida Quinta Grande', 'Amadora'), doc('5', 'street', 'PT', 'Rua Quinta da Gala', 'Oliveira do Bairro'), doc('6', 'street', 'PT', 'Rua Major Leopoldo da Silva', 'Viseu'),
        doc('7', 'street', 'PT', 'Rua João Santos', 'Oliveira de Azeméis'), doc('8', 'street', 'PT', 'Rua Grande', 'Amadora'), doc('9', 'street', 'PT', 'Rua da Aldeia Velha', 'Castro Marim'),
      ]
      const found: Array<[string, string | undefined]> = []
      const typed = ['PCT Arquitecto João Santos 39, Oliveira de Azeméis', 'PCT Henrique Galvão 7, Setúbal', 'Pct. da Aldeia Velha 22, Castro Marim', 'Av. Q.ta Grande 22, Amadora', 'R. Q.ta da Gala 31, Oliveira do Bairro', 'R. Maj. Leopoldo da Silva 24, Viseu']
      for (const q of typed)
        found.push([q, await first(documents, q, 'PT')])
      expect(found).toEqual(typed.map((q, i) => [q, `mhq:street:${i + 1}`]))
    })

    it('keeps the street at the postcode typed before those of other readings, however the engine scores it', async () => {
      const cases = [['Rua 1 de Maio', 'Rua 1 de Maio', ['rua primeiro de maio'], 'Rua 1 de Maio, 7150-321'], ['Lugar das Travessas', 'Travessa do Lugar', [], 'Lugar das Travessas, 5050-343']] as const
      for (const [own, elsewhere, other, typed] of cases) {
        const code = typed.slice(-8).replace('-', '')
        const index = new MemoryStreetIndex()
        await index.createRelease('named')
        await index.import('named', [
          { ...doc('1', 'street', 'PT', own, 'Rio de Moinhos', [], [code]), importance: 100 },
          ...['Lisboa', 'Porto', 'Braga', 'Faro', 'Sintra', 'Loures'].map((town, i) => {
            const there = doc(`2${i}`, 'street', 'PT', elsewhere, town, [], [`${code.slice(0, 2)}${10 + i}100`])
            return { ...there, name_alt: [...there.name_alt, ...other] }
          }),
        ])
        await index.activate('named')
        const search = index.search.bind(index)
        index.search = async (...args) => (await search(...args)).map(list => list.map(hit => hit.droppedTokens ? hit : { ...hit, textScore: hit.textScore * 0.65 }))
        for (const countries of [['PT'], undefined])
          expect((await suggest({ q: typed, params: params(countries ? { countries } : {}) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id).toBe('mhq:street:1')
      }
    })

    it('puts the street called so before one that has it as another name in a part of the town', async () => {
      const documents = [
        { ...doc('1', 'street', 'SI', 'Ulica Mirka Tomšiča', 'Ljubljana - Šmartno', ['ljubljana']), name_alt: ['tomsiceva ulica'], locality: ['ljubljana smartno', 'ljubljana'], importance: 900_000 },
        doc('2', 'street', 'SI', 'Tomšičeva ulica', 'Ljubljana', ['ljubljana']),
      ]
      expect(await first(documents, 'tomšičeva ulica ljubl', 'SI')).toBe('mhq:street:2')
      expect(await first(documents, 'tomšičeva ulica ljubljana šmartno', 'SI')).toBe('mhq:street:1')
    })

    it('puts a street without a type before the hamlet of the same name in its town', async () => {
      const documents = [doc('1', 'place', 'LI', 'Runkels', 'Runkels', ['triesen']), doc('2', 'street', 'LI', 'Runkels', 'Triesen', ['oberland'], ['9495']), doc('3', 'street', 'LI', 'Landstrasse', 'Triesen', ['oberland'], ['9495'])]
      expect(await first(documents, 'Runkels, Triesen', 'LI')).toBe('mhq:street:2')
      expect(await first(documents, 'Landstrasse, Triesen', 'LI')).toBe('mhq:street:3')
      // Without a street there, the hamlet is meant.
      expect(await first(documents.filter(({ id }) => id !== '2'), 'Runkels, Triesen', 'LI')).toBe('mhq:place:1')
    })
  })

  it('portimão fa: a place and the first letters of its region before the streets that have both words (#411)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, region: string[], importance = kind === 'place' ? 400_000 : 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const documents = [
      doc('9201', 'place', 'PT', 'Portimão', 'Portimão', ['faro', 'portimao']), doc('9202', 'street', 'PT', 'Rua Cidade de Portimão', 'Famões', ['lisboa']),
      doc('9203', 'place', 'PT', 'Mértola', 'Mértola', ['beja', 'mertola']), doc('9204', 'street', 'PT', 'Rua Mertola', 'Beja', ['beja']), doc('9205', 'street', 'PT', 'Rua Mertola', 'Salvada', ['beja']),
      doc('9206', 'place', 'PT', 'Meadela', 'Meadela', ['viana do castelo']), doc('9207', 'street', 'PT', 'Rua Fonte da Meadela', 'Viana do Castelo', ['viana do castelo']),
      doc('9208', 'place', 'PT', 'Gafanha', 'Gafanha', ['aveiro', 'ilhavo']), ...['Fernandes Lavrador', 'João Corte Real', 'José Estêvão'].map((name, i) => doc(`921${i}`, 'street', 'PT', `Avenida ${name}`, 'Gafanha da Nazaré', ['aveiro'])),
      doc('9220', 'place', 'PT', 'Trigaches', 'Trigaches', ['beja']), doc('9221', 'street', 'PT', 'Estrada Trigaches', 'Beringel', ['beja']), doc('9222', 'street', 'PT', 'Rua Beja', 'Trigaches', ['beja']),
      doc('9230', 'place', 'SE', 'Särna', 'Särna', ['dalarna', 'alvdalens', 'alvdalen']), doc('9231', 'street', 'SE', 'Sannå Dalavägen', 'Särö', ['vastra gotaland']),
      doc('9240', 'place', 'PT', 'Vila Real de Santo António', 'Vila Real de Santo António', ['faro']), doc('9241', 'street', 'PT', 'Rua Vila Real de Santo António', 'Famões', ['lisboa']),
      // More streets than a few, none with its region: they lie in the town, and one word of each begins like the region.
      doc('9250', 'place', 'PT', 'Mombeja', 'Mombeja', ['beja']), ...['Bela Vista', 'Beatriz Costa', 'Beco Novo', 'Bento Gonçalves', 'Bernardo Santareno', 'Belém', 'Benfica'].map((name, i) => doc(`926${i}`, 'street', 'PT', `Rua ${name}`, 'Mombeja', [])),
      // A street's name that goes on with those letters is what is typed.
      doc('9250', 'place', 'GB', 'Regent', 'Regent', ['staffordshire']), doc('9251', 'street', 'GB', 'Regent Street', 'London', ['greater london']),
      doc('9252', 'place', 'GB', 'Park', 'Park', ['lancashire']), doc('9253', 'street', 'GB', 'Park Lane', 'London', ['greater london']),
      doc('9254', 'place', 'PT', 'Falcão', 'Falcão', ['faro']), doc('9255', 'street', 'PT', 'Rua Falcão Fabião', 'Porto', ['porto']),
    ]
    const index = new MemoryStreetIndex()
    await index.createRelease('regions')
    await index.import('regions', documents)
    await index.activate('regions')
    onlyStreetsAtFirst(index)
    // None of the largest towns lies in these regions.
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, towns: new BigTowns([]), attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, country, id] of [
      ['portimão fa', 'PT', '9201'], ['portimão faro', 'PT', '9201'], ['mértola be', 'PT', '9203'], ['meadela viana do cast', 'PT', '9206'], ['gafanha ave', 'PT', '9208'],
      ['trigaches be', 'PT', '9220'], ['särna dala', 'SE', '9230'], ['vila real de santo antónio fa', 'PT', '9240'],
      ['mombeja be', 'PT', '9250'],
    ] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, `mhq:place:${id}`])
    for (const [q, country, id] of [['regent st', 'GB', '9251'], ['park la', 'GB', '9253'], ['falcão fa', 'PT', '9255'], ['rua mertola be', 'PT', '9204']] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, `mhq:street:${id}`])
  })

  it('estói fa: a village whose streets of that name lie in the capital of its region (#413)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, region: string[], importance: number) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('PT')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'PT', locality: [foldText(town)], region, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const faro = doc('9601', 'place', 'Faro', 'Faro', ['faro'], 700_000)
    const documents = [
      faro, doc('9602', 'place', 'Estói', 'Estói', ['faro'], 416_064),
      ...['Rua Estói', 'Estrada Estói', 'Travessa Estói', 'Beco Estói', 'Largo Estói', 'Praça Estói'].map((name, i) => doc(`961${i}`, 'street', name, 'Faro', [], 314_841 - i)),
    ]
    const index = new MemoryStreetIndex()
    await index.createRelease('capitals')
    await index.import('capitals', documents)
    await index.activate('capitals')
    onlyStreetsAtFirst(index)
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['PT'] }) }, { index, store: null, towns: new BigTowns([faro]), attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('estói fa'))[0]).toBe('mhq:place:9602')
    // The street that is named so far.
    expect((await find('rua estói fa'))[0]).toBe('mhq:street:9610')
  })

  it('šlajmerjeva ulica: a street of that name before one that has it as another name (#402)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, shown: string, town: string, importance: number) => {
      const profile = profileFor('SI')!
      const { name, alt } = canonicalStreet(shown, profile)
      return { ...base, id, name, name_alt: [...alt, ...possessiveForms(shown, profile).flatMap((other) => { const form = canonicalStreet(other, profile); return [form.name, ...form.alt] })], country: 'SI', locality: [foldText(town)], region: [], postcodes: [], importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('people')
    await index.import('people', [
      street('7701', 'Ulica Marka Šlajmerja', 'Ljubljana', 900_000), street('7702', 'Šlajmerjeva ulica', 'Ljubljana', 300_000), street('7703', 'Ulica Marka Šlajmerja', 'Celje', 950_000),
    ])
    await index.activate('people')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['SI'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('šlajmerjeva ulica ljubljana')).slice(0, 2)).toEqual(['mhq:street:7702', 'mhq:street:7701'])
    // With a letter wrong in the street or in the town, too (#411).
    expect((await find('šlkjmerjeva ulica ljubljana')).slice(0, 2)).toEqual(['mhq:street:7702', 'mhq:street:7701'])
    expect((await find('šlajmerjeva ulica ljuwbljana')).slice(0, 2)).toEqual(['mhq:street:7702', 'mhq:street:7701'])
    // Where no street is called so, the other name finds it.
    expect((await find('šlajmerjeva ulica celje'))[0]).toBe('mhq:street:7703')
    expect((await find('ulica marka šlajmerja ljubljana'))[0]).toBe('mhq:street:7701')
  })

  it('hart weiz: the village of that district, and the best known where none is named (#377)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const village = (id: string, shown: string, state: string, importance: number, near: string, district?: string) => ({ ...base, id, kind: 'place' as const, name: foldText(shown), name_alt: [], country: 'AT', locality: [foldText(shown)], region: [foldText(state), foldText(near)], postcodes: [], importance, addresses: 0, display: { street: shown, locality: shown, region: state, ...(district ? { district } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('hart')
    const harts = [village('8301', 'Hart', 'Styria', 380_000, 'Graz-Umgebung'), village('8302', 'Hart', 'Styria', 80_000, 'Weiz', 'Weiz'), village('8303', 'Hart', 'Styria', 80_001, 'Liezen', 'Liezen'), village('8304', 'Hart', 'Tyrol', 300_000, 'Schwaz')]
    await index.import('hart', [...harts, village('8305', 'Weiz', 'Styria', 420_000, 'Weiz')])
    await index.activate('hart')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['AT'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.text)
    expect((await find('hart weiz'))[0]).toBe('Hart, Weiz, Styria')
    expect((await find('Hart, Weiz, Styria'))[0]).toBe('Hart, Weiz, Styria')
    expect((await find('hart liezen'))[0]).toBe('Hart, Liezen, Styria')
    expect(await find('hart')).toEqual(['Hart, Styria', 'Hart, Tyrol', 'Hart, Liezen, Styria', 'Hart, Weiz, Styria'])
    expect((await find('hart styria'))[0]).toBe('Hart, Styria')
    expect((await find('weiz'))[0]).toBe('Weiz, Styria')
  })

  it('krems: the town that goes by the start of its official name, second at the latest (#312)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const town = (id: string, country: string, shown: string, importance = 520_000) => ({ ...base, id, kind: 'place' as const, name: foldText(shown), name_alt: [], country, locality: [], region: [], postcodes: [], importance, addresses: 0, display: { locality: shown } })
    const streets = (id: string, country: string, shown: string) => Array.from({ length: 6 }, (_, i) => {
      const { name, alt } = canonicalStreet(shown, profileFor(country)!)
      return { ...base, id: `${id}${i}`, name, name_alt: alt, country, locality: [`ort ${i}`], region: [], postcodes: [], importance: 700_000 + i, display: { street: shown, locality: `Ort ${i}` } }
    })
    const index = new MemoryStreetIndex()
    await index.createRelease('short')
    await index.import('short', [
      town('8201', 'AT', 'Krems an der Donau'), ...streets('821', 'AT', 'Kremser Straße'),
      town('8202', 'DE', 'Kempten (Allgäu)'), ...streets('822', 'DE', 'Kemptener Straße'),
      town('8203', 'FR', 'Villefranche-sur-Saône'), town('8204', 'FR', 'Villefranche-de-Rouergue', 510_000), ...streets('823', 'FR', 'Rue Villefranche'),
      town('8205', 'GB', 'Stratford-upon-Avon'), ...streets('825', 'GB', 'Stratford Avenue'),
      // A village of just that name does not hide the town, nor a small town the city.
      town('8206', 'DE', 'Rothenburg ob der Tauber'), town('8207', 'DE', 'Rothenburg', 400_000), ...streets('827', 'DE', 'Rothenburg Straße'),
      town('8208', 'ES', 'Palma', 640_000), town('8209', 'ES', 'Palma del Río'), ...streets('828', 'ES', 'Calle Palma'),
      // The larger of two, also where the smaller has the short name as a second one, and is all that was found at first.
      { ...town('8211', 'ES', 'Alcalá del Río', 500_000), name_alt: ['alcala'] }, town('8212', 'ES', 'Alcalá de Henares', 590_000), ...streets('824', 'ES', 'Calle Alcalá'),
      // Its name goes on in another way: that is another name.
      town('8210', 'US', 'Spring Valley'), ...streets('829', 'US', 'Spring Street'),
    ])
    await index.activate('short')
    onlyStreetsAtFirst(index)
    // The first search finds one small place of the name.
    const search = index.search.bind(index)
    index.search = async (hypotheses, options) => (await search(hypotheses, options)).map((list, i) => hypotheses[i]!.text === 'alcala' && !hypotheses[i]!.kinds
      ? [...list, { document: { ...town('8211', 'ES', 'Alcalá del Río', 500_000), name_alt: ['alcala'] }, textScore: 1, typos: 0 }]
      : list)
    const find = async (q: string, country: string, extra: Partial<GeoParams> = {}) => (await suggest({ q, params: params({ countries: [country], ...extra }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, country, id] of [['krems', 'AT', '8201'], ['Kempten', 'DE', '8202'], ['villefranche', 'FR', '8203'], ['stratford', 'GB', '8205'], ['rothenburg', 'DE', '8206'], ['alcala', 'ES', '8212']] as const)
      expect([q, (await find(q, country)).slice(0, 2).includes(`mhq:place:${id}`)]).toEqual([q, true])
    const palma = await find('palma', 'ES')
    expect(palma[0]).toBe('mhq:place:8208')
    expect(palma[1]).not.toBe('mhq:place:8209')
    expect((await find('spring', 'US')).slice(0, 3)).not.toContain('mhq:place:8210')
    expect(await find('stratford', 'GB', { types: ['street'] })).not.toContain('mhq:place:8205')
  })

  it('krems donau: the town by the words of its name that tell it apart (#332)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const town = (id: string, country: string, shown: string) => ({ ...base, id, kind: 'place' as const, name: foldText(shown), name_alt: [], country, locality: [], region: [], postcodes: [], importance: 520_000, addresses: 0, display: { locality: shown } })
    const streetsIn = (id: string, country: string, name: string, shown: string) => Array.from({ length: 6 }, (_, i) =>
      ({ ...base, id: `${id}${i}`, name: `${name}${i}`, name_alt: [], country, locality: [foldText(shown)], region: [], postcodes: [], importance: 700_000 + i, display: { street: `${name}${i}`, locality: shown } }))
    const index = new MemoryStreetIndex()
    await index.createRelease('telling')
    await index.import('telling', [
      town('8301', 'AT', 'Krems an der Donau'), ...streetsIn('831', 'AT', 'gasse', 'Krems/Donau'),
      town('8302', 'DE', 'Frankfurt (Oder)'), town('8303', 'DE', 'Frankfurt am Main'), ...streetsIn('832', 'DE', 'an der wiese', 'Frankfurt am Main'),
      town('8304', 'GB', 'Newcastle upon Tyne'), town('8305', 'GB', 'Newcastle under Lyme'), ...streetsIn('833', 'GB', 'lane', 'Newcastle upon Tyne'),
      town('8306', 'FR', 'Villefranche-sur-Saône'), ...streetsIn('834', 'FR', 'rue', 'Villefranche-sur-Saône'),
    ])
    await index.activate('telling')
    onlyStreetsAtFirst(index)
    const find = async (q: string, country: string, extra: Partial<GeoParams> = {}) => (await suggest({ q, params: params({ countries: [country], ...extra }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, country, id] of [['krems donau', 'AT', '8301'], ['krems an der donau', 'AT', '8301'], ['frankfurt an der oder', 'DE', '8302'], ['frankfurt oder', 'DE', '8302'], ['newcastle tyne', 'GB', '8304'], ['villefranche saone', 'FR', '8306']] as const)
      expect([q, (await find(q, country)).slice(0, 2).includes(`mhq:place:${id}`)]).toEqual([q, true])
    // Another site is another town, and a street with its town is no town.
    expect(await find('newcastle avon', 'GB')).not.toContain('mhq:place:8304')
    expect((await find('gasse3 krems donau', 'AT'))[0]).toBe('mhq:street:8313')
    expect(await find('krems donau', 'AT', { types: ['street'] })).not.toContain('mhq:place:8301')
  })

  it('gl. kongevej: the street by the other form of a shortened word, only when nothing has all of them (#333)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, country: string, shown: string, town: string, importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor(country)!)
      return { ...base, id, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('shortened')
    await index.import('shortened', [
      street('8401', 'DK', 'Gammel Kongevej', 'København'), street('8402', 'DK', 'Ny Kongevej', 'København', 700_000), street('8403', 'DK', 'Gl. Landevej', 'Herning'), street('8404', 'DK', 'Skt. Pauls Gade', 'Aarhus'),
      street('8405', 'GB', 'Great Portland Street', 'London'), street('8406', 'GB', 'Portland Street', 'London', 700_000),
      street('8407', 'IT', 'Via Santa Agnese', 'Roma'),
    ])
    await index.activate('shortened')
    let searches = 0
    const search = index.search.bind(index)
    index.search = (hypotheses, options) => (searches++, search(hypotheses, options))
    const first = async (q: string, country: string) => {
      searches = 0
      return (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    }
    for (const [q, country, id] of [['gl. kongevej københavn', 'DK', '8401'], ['sankt pauls gade aarhus', 'DK', '8404'], ['gt portland st london', 'GB', '8405'], ['via s. agnese roma', 'IT', '8407']] as const)
      expect([q, await first(q, country)]).toEqual([q, `mhq:street:${id}`])
    // A register's own short form is found at once.
    expect(await first('gl. landevej herning', 'DK')).toBe('mhq:street:8403')
    expect(searches).toBe(1)
  })

  it('rue la fayette toulouse: the street whose name is written in one word (#411), via montenapoleone: in two (#467)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, importance = 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('joined')
    await index.import('joined', [
      doc('8451', 'street', 'FR', 'Rue Lafayette', 'Toulouse'), doc('8452', 'street', 'FR', 'Rue la Fayette', 'Paris', 700_000), doc('8453', 'place', 'FR', 'Rue', 'Rue', 600_000),
      doc('8454', 'street', 'FR', 'Place Duguesclin', 'Nîmes'), doc('8455', 'street', 'FR', 'Place du Guesclin', 'Dinan'), doc('8456', 'place', 'FR', 'Nîmes', 'Nîmes', 900_000),
      doc('8457', 'street', 'US', 'McKinney Avenue', 'Dallas'), doc('8458', 'place', 'US', 'Dallas', 'Dallas', 900_000),
      doc('8459', 'street', 'IT', 'Via Monte Napoleone', 'Milano'), doc('8460', 'street', 'IT', 'Via Montegrappa', 'Inveruno', 600_000), doc('8461', 'street', 'IT', 'Via Monte Grappa', 'Monza'),
      doc('8462', 'place', 'IT', 'Milano', 'Milano', 900_000), doc('8463', 'place', 'IT', 'Monza', 'Monza', 800_000), doc('8464', 'place', 'IT', 'Inveruno', 'Inveruno', 400_000),
    ])
    await index.activate('joined')
    const first = async (q: string, country: string) =>
      (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    for (const [q, country, id] of [['rue la fayette toulouse', 'FR', '8451'], ['rue la fayette paris', 'FR', '8452'], ['place du guesclin nimes', 'FR', '8454'], ['place du guesclin dinan', 'FR', '8455'], ['mc kinney ave dallas', 'US', '8457'],
      ['via montenapoleone milano', 'IT', '8459'], ['via montenapo', 'IT', '8459'], ['via montegrappa monza', 'IT', '8461'], ['via monte grappa inveruno', 'IT', '8460']] as const)
      expect([q, await first(q, country)]).toEqual([q, `mhq:street:${id}`])
  })

  it('22006 state hwy 32, ste genevieve: Ste counts as Sainte in town lookups without noisy route splits (#411)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'US')!
    const inner = new MemoryStreetIndex()
    await inner.createRelease('ste-towns')
    await inner.import('ste-towns', [
      { ...base, id: '8471', kind: 'place', country: 'US', name: 'sainte genevieve', name_alt: [], locality: ['sainte genevieve'], region: ['missouri'], postcodes: [], importance: 500_000, location: { lat: 37.98, lng: -90.04 }, display: { locality: 'Sainte Genevieve', region: 'Missouri' } },
      { ...base, id: '8472', kind: 'place', country: 'US', name: 'sault sainte marie', name_alt: [], locality: ['sault sainte marie'], region: ['michigan'], postcodes: [], importance: 550_000, location: { lat: 46.50, lng: -84.35 }, display: { locality: 'Sault Sainte Marie', region: 'Michigan' } },
      { ...base, id: '8473', kind: 'street', country: 'US', name: 'state hwy 32', name_alt: [], locality: ['morehead'], region: ['ky'], postcodes: ['40351'], importance: 400_000, location: { lat: 38.18, lng: -83.43 }, display: { street: 'State Highway 32', locality: 'Morehead', region: 'KY', postcode: '40351' } },
      { ...base, id: '8474', kind: 'street', country: 'US', name: 'main st', name_alt: [], locality: ['chicago'], region: ['il'], postcodes: ['60601'], importance: 700_000, location: { lat: 41.88, lng: -87.63 }, display: { street: 'Main Street', locality: 'Chicago', region: 'IL', postcode: '60601' } },
    ])
    await inner.activate('ste-towns')
    const asked: StreetHypothesis[] = []
    const index = new Proxy(inner, { get(target, key) {
      const value = Reflect.get(target, key, target) as unknown
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (key === 'search') asked.push(...(args[0] as StreetHypothesis[]))
        return (value as (...args: unknown[]) => unknown).apply(target, args)
      }
    } })
    const ask = async (q: string) => {
      asked.length = 0
      return (await suggest({ q, params: params({ countries: ['US'] }) }, { index, store: null, attribution }, CONFIG)).body.results
    }
    const ste = await ask('22006 State Hwy 32, Ste Genevieve')
    expect(ste[0]?.id).toBe('mhq:place:8471')
    expect(ste[0]?.text).toBe('Sainte Genevieve, Missouri')
    // Neither `state 22006` nor bare `state` nor digit-leading towns (`32 ste genevieve`) are searched.
    expect(asked.some(s => s.text === 'state' || s.text === 'state 22006' || /^\d/.test(s.town ?? ''))).toBeFalse()
    // Duplicate `(street, town)` lookups across hypotheses are sent once.
    const townKeys = asked.filter(s => s.town).map(s => `${s.text}|${s.town}`)
    expect(townKeys.length).toBe(new Set(townKeys).size)
    // Three-word towns with `Ste` (`Sault Ste Marie`) are found the same way.
    const sault = await ask('100 Main St, Sault Ste Marie')
    expect(sault[0]?.id).toBe('mhq:place:8472')
    expect(sault[0]?.text).toBe('Sault Sainte Marie, Michigan')
  })

  it('78148 šiauliai: the street at the postcode typed, whatever its town is called (#339)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, postcodes: string[], lat: number, importance = 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes, importance, location: { lat, lng: 13 }, display: { street: shown, locality: town } }
    }
    const documents = [
      doc('8601', 'street', 'LT', 'Pramonės g.', 'Šiaulių m.', ['78148'], 55.9), doc('8602', 'place', 'LT', 'Šiauliai', 'Šiauliai', [], 55.9, 900_000),
      doc('8603', 'street', 'LU', 'Rue de la Gare', 'Helmsange', ['7228'], 49.6), doc('8604', 'place', 'LU', 'Walferdange', 'Walferdange', [], 49.6, 900_000),
      doc('8605', 'street', 'DE', 'Hauptstraße', 'Schöneberg', ['10827'], 52.5), doc('8606', 'place', 'DE', 'München', 'München', [], 48.1, 900_000),
      doc('8607', 'street', 'LU', 'Rue de la Gare', 'Diekirch', ['9233'], 49.8, 800_000),
      doc('8608', 'street', 'HR', 'Ulica svete Ane', 'Tenja', ['31207'], 45.5), doc('8609', 'place', 'HR', 'Osijek', 'Osijek', [], 45.55, 900_000),
    ]
    const inner = new MemoryStreetIndex()
    await inner.createRelease('postcode')
    await inner.import('postcode', documents)
    await inner.activate('postcode')
    let rounds = 0
    const index = new Proxy(inner, { get(target, key) {
      const value = Reflect.get(target, key, target) as unknown
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (key === 'search') rounds++
        return (value as (...args: unknown[]) => unknown).apply(target, args)
      }
    } })
    const towns = new BigTowns(documents.filter(d => d.kind === 'place'))
    const find = async (q: string, country: string) => {
      rounds = 0
      const { body } = await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, towns, attribution }, CONFIG)
      return body.results[0]?.id
    }
    for (const [q, country, id] of [['Pramonės g. 6, 78148 Šiauliai', 'LT', '8601'], ['Pramonės g. 6, 78148 Šiaul', 'LT', '8601'], ['17 Rue de la Gare, 7228 Walferdange', 'LU', '8603'], ['Ulica svete Ane 11, 31207 Osijek', 'HR', '8608']] as const) {
      expect([q, await find(q, country)]).toEqual([q, `mhq:street:${id}`])
      expect([q, rounds]).toEqual([q, 1])
    }
    // The postcode is the mistake, or another street is meant.
    expect(await find('Hauptstraße 5, 10827 München', 'DE')).toBe('mhq:place:8606')
    expect(await find('17 Rue de la Gare Prolongée, 7228 Walferdange', 'LU')).toBe('mhq:place:8604')
  })

  it('40050 castello d\'argile: the town typed has the street too, without its postcode (#433)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, shown: string, town: string, postcodes: string[], lat: number, importance = 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes, importance, location: { lat, lng: 11 }, display: { street: shown, locality: town } }
    }
    const documents = [
      doc('8701', 'street', 'IT', 'Via Guglielmo Marconi', 'Valsamoggia', ['40050'], 44.5, 600_000), doc('8702', 'street', 'IT', 'Via Guglielmo Marconi', 'Castello d\'Argile', [], 44.7),
      // Of the same name in another part of the country.
      doc('8703', 'street', 'IT', 'Via Garibaldi', 'Valsamoggia', ['40050'], 44.5), doc('8704', 'street', 'IT', 'Via Garibaldi', 'Castello d\'Argile', [], 40.1, 900_000),
      // A large town, written for one around it.
      doc('8705', 'street', 'DK', 'Skolegade', 'Valby', ['2500'], 55.66), doc('8706', 'street', 'DK', 'Skolegade', 'København', ['1000'], 55.68, 900_000), doc('8707', 'place', 'DK', 'København', 'København', [], 55.68, 950_000),
      doc('8708', 'street', 'HR', 'Ulica Lipa', 'Poreč', ['52440'], 45.2, 700_000), doc('8709', 'street', 'HR', 'Ulica Lipa', 'Vrsar', ['52450'], 45.15),
    ]
    const index = new MemoryStreetIndex()
    await index.createRelease('beside')
    await index.import('beside', documents)
    await index.activate('beside')
    const towns = new BigTowns(documents.filter(d => d.kind === 'place'))
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, towns, attribution }, CONFIG)).body.results.map(result => result.id)
    for (const [q, country, id] of [
      ['Via Guglielmo Marconi, 5, 40050 Castello d\'Argile', 'IT', '8702'],
      ['Via Guglielmo Marconi, 5, 40050 Valsamoggia', 'IT', '8701'],
      ['Via Garibaldi, 5, 40050 Castello d\'Argile', 'IT', '8703'],
      ['Skolegade 5, 2500 København', 'DK', '8705'],
      ['Ulica Lipa 3, 52440 Vrsar', 'HR', '8709'],
      ['Ulica Lipa 3, 52440 Poreč', 'HR', '8708'],
    ] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, `mhq:street:${id}`])
    // The one at the postcode stays in the list.
    expect(await find('Via Guglielmo Marconi, 5, 40050 Castello d\'Argile', 'IT')).toContain('mhq:street:8701')
  })

  it('hotel sacher, philharmonikerstraße: the address after a name, below one that has every word (#341)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, postcodes: string[], importance = 500_000) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('AT')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'AT', locality: [foldText(town)], region: [], postcodes, importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('named')
    await index.import('named', [
      doc('8701', 'street', 'Philharmonikerstraße', 'Wien', ['1010']), doc('8702', 'place', 'Wien', 'Wien', [], 900_000), doc('8703', 'place', 'Wiener Neustadt', 'Wiener Neustadt', [], 800_000),
      { ...doc('8704', 'street', 'Hauptstraße', 'Krems', ['3500']), location: { lat: 48.41, lng: 15.60 } }, doc('8705', 'street', 'Hauptstraße', 'Mautern', ['3512'], 900_000),
      doc('8706', 'street', 'Graben', 'Wien', ['1010']), { ...doc('8707', 'street', 'Graben', 'Krems', ['3500'], 900_000), location: { lat: 48.41, lng: 15.60 } },
      { ...doc('8708', 'street', 'Hotelstraße', 'Wertheim', ['97877'], 900_000), location: { lat: 49.76, lng: 9.51 } },
    ])
    await index.activate('named')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['AT'] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await find('Hotel Sacher, Philharmonikerstraße 4, 1010 Wien')).toBe('mhq:street:8701')
    expect(await find('Hotel Sacher, Philharmonikerstraße, Wien')).toBe('mhq:street:8701')
    expect(await find('Krems, Hauptstraße 5')).toBe('mhq:street:8704')
    // A street without a type is known by its house number (#350).
    expect(await find('Hotel Sacher, Graben 21, 1010 Wien')).toBe('mhq:street:8706')
    expect(await find('4, Graben 21, 1010 Wien')).toBe('mhq:street:8706')
    expect(await find('Krems, Graben 21, Wien')).toBe('mhq:street:8706')
    // With proximity, a leading business or flat is found even before the town is typed (#452),
    // while a typed town before the street still beats a closer street in another town.
    const findNear = async (q: string) => (await suggest({ q, params: params({ countries: ['AT'], proximity: base.location }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await findNear('Hotel Sacher, Philharmonikerstraße 4')).toBe('mhq:street:8701')
    expect(await findNear('Hotel Sacher, Graben 21')).toBe('mhq:street:8706')
    expect(await findNear('4, Graben 21')).toBe('mhq:street:8706')
    expect(await findNear('Krems, Hauptstraße 5')).toBe('mhq:street:8704')
  })

  it('bernau bei berlin: the street in a town typed with more of its name than the register has (#337)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, shown: string, town: string, importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor('DE')!)
      return { ...base, id, name, name_alt: alt, country: 'DE', locality: [foldText(town)], region: [], postcodes: [], importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('longer')
    await index.import('longer', [
      street('8501', 'Jahnstraße', 'Bernau'), street('8502', 'Jahnstraße', 'Berlin', 900_000), street('8503', 'Jahnstraße', 'Nauen', 800_000),
      street('8504', 'Bahnhofstraße', 'Kempten (Allgäu)'), street('8505', 'Bahnhofstraße', 'Wangen im Allgäu', 900_000),
      street('8506', 'Marktplatz', 'Weiden i.d. OPf.'), street('8507', 'Marktplatz', 'Neumarkt in der Oberpfalz', 900_000),
      { ...street('8508', 'Gewerbering', 'Frankenberg'), region: ['sn'] }, street('8509', 'Gewerbering', 'Sachsen bei Ansbach', 900_000),
      street('8510', 'Lindenweg', 'Neustadt an der Weinstraße', 900_000),
      { ...street('8513', 'Berliner Straße', 'Frankfurt am Main', 400_000), region: ['hessen'] },
      { ...street('8514', 'Berliner Straße', 'Frankfurt', 900_000), region: ['brandenburg'] },
      { ...street('8511', 'x', 'Kempten (Allgäu)'), kind: 'place' as const, name: 'kempten allgau', name_alt: [] },
      { ...street('8512', 'x', 'Wangen im Allgäu', 900_000), kind: 'place' as const, name: 'wangen im allgau', name_alt: [] },
    ])
    await index.activate('longer')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['DE'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, id] of [['Jahnstraße Bernau bei Berlin', '8501'], ['Bahnhofstraße Kempten im Allgäu', '8504'], ['Marktplatz Weiden in der Oberpfalz', '8506'], ['Gewerbering Frankenberg/Sachsen', '8508'], ['Jahnstraße Berlin', '8502'], ['Berliner Straße 10 Frankfurt Hessen', '8513'], ['Berliner Straße 10 Frankfurt Brandenburg', '8514']] as const)
      expect([q, (await find(q))[0]]).toEqual([q, `mhq:street:${id}`])
    // Where the street is not known, the town typed and not another with the same last words.
    expect(await find('Rosenweg Kempten im Allgäu').then(ids => ids[0])).toBe('mhq:place:8511')
    // What follows the name in the register has to be what was typed.
    const lindenweg = { kind: 'street' as const, country: 'DE', locality: ['neustadt an der weinstrasse'], display: { locality: 'Neustadt an der Weinstraße' } }
    const [aisch] = shorterTowns('linden weg neustadt an der aisch', 'DE')
    expect(isInShorterTown(lindenweg, aisch!)).toBe(false)
    expect(isInShorterTown({ ...lindenweg, locality: ['neustadt a d aisch'], display: { locality: 'Neustadt a.d. Aisch' } }, aisch!)).toBe(true)
  })

  it('hafenstraße 5 31582 nienburg: the street in the town typed whose record lacks the postcode (#345)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, shown: string, town: string, postcodes: string[], importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor('DE')!)
      return { ...base, id, name, name_alt: alt, country: 'DE', locality: [foldText(town)], region: [], postcodes, importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('postcodes')
    await index.import('postcodes', [
      street('8601', 'Hafenstraße', 'Nienburg (Weser)', []), street('8602', 'Hafenstraße', 'Hamburg', ['20359'], 900_000),
      street('8603', 'Graniczna', 'Katowice', ['40018']), street('8604', 'Graniczna', 'Opole', ['45001'], 900_000),
      street('8605', 'Marktstraße', 'Burgdorf', ['31300']), street('8606', 'Marktstraße', 'Burgdorf', ['38272'], 900_000),
      // Lithuania's register has the town in another case.
      { ...street('8609', 'Pylimo g.', 'Vilniaus m.', ['01307']), country: 'LT', name: 'pylimo g' },
      { ...street('8610', 'x', 'Vilnius', []), country: 'LT', kind: 'place' as const, name: 'vilnius', name_alt: [] },
      street('8611', 'An der Springlake', 'Geseke', []), { ...street('8612', 'x', 'Geseke', []), kind: 'place' as const, name: 'geseke', name_alt: [] },
      { ...street('8607', 'x', 'Nienburg', []), kind: 'place' as const, name: 'nienburg', name_alt: [] },
      { ...street('8608', 'x', 'Burgdorf', []), kind: 'place' as const, name: 'burgdorf', name_alt: [] },
    ])
    await index.activate('postcodes')
    const find = async (q: string, country = 'DE') => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('Hafenstraße 5, 31582 Nienburg'))[0]).toBe('mhq:street:8601')
    // Its name is written another way as well: asked for so without the postcode, for the engine leaves words out from the end only.
    const asked: string[] = []
    const search = index.search.bind(index)
    index.search = (hypotheses, options) => (asked.push(...hypotheses.map(h => h.text)), search(hypotheses, options))
    expect((await find('An d. Springlake 22, 59590 Geseke'))[0]).toBe('mhq:street:8611')
    index.search = search
    expect(asked).toContain('an der springlake geseke')
    expect((await find('Pylimo g. 58, 01337 Vilnius', 'LT'))[0]).toBe('mhq:street:8609')
    expect((await find('Gedimino pr. 10, 01103 Vilnius', 'LT'))[0]).toBe('mhq:place:8610')
    expect((await find('Graniczna 26, 40019 Katowice'))[0]).toBe('mhq:street:8603')
    // The Burgdorf of the postcode typed, not the larger one.
    const burgdorf = await find('Marktstraße 1, 31303 Burgdorf')
    expect(burgdorf[0]).toBe('mhq:street:8605')
    expect(burgdorf).not.toContain('mhq:street:8606')
    // A street the town does not have is no reason to answer one elsewhere.
    expect(await find('Hafenstraße 5, 31303 Burgdorf')).not.toContain('mhq:street:8602')
  })

  it('jono dailidės g.: a street whose first name the register has as an initial, in full or not at all (#346)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, country: string, shown: string, town: string, importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor(country)!)
      return { ...base, id, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('people')
    await index.import('people', [
      street('8801', 'LT', 'J. Dailidės g.', 'Marijampolė'), street('8802', 'LT', 'Vytauto g.', 'Marijampolė', 900_000),
      street('8803', 'IT', 'Piazza G. Cesare', 'Gonars'), street('8804', 'IT', 'Piazza Municipio', 'Gonars', 900_000),
      street('8805', 'AT', 'R.H.Bartsch-Gasse', 'Leibnitz'), street('8806', 'NL', 'Mgr. Nolenslaan', 'Dongen'),
      street('8807', 'HR', 'Trg bana Josipa Jelačića', 'Zagreb'), street('8808', 'HR', 'Trg kralja Tomislava', 'Zagreb', 900_000),
      street('8809', 'PL', 'Sienkiewicza', 'Białystok'), street('8810', 'PL', 'Henryka Sienkiewicza', 'Kraków', 900_000),
      street('8811', 'DE', 'Reichenstraße', 'Hamburg'), street('8812', 'HR', 'Jelačićev trg', 'Karlovac'),
      street('8813', 'IT', 'Corso Garibaldi', 'Milano'), street('8814', 'IT', 'Corso Giuseppe Garibaldi', 'Legnano', 900_000),
      street('8815', 'IT', 'Corso Giuseppe Garibaldi', 'Torino'), { ...street('8816', 'IT', 'Corso Giuseppe Garibaldi', 'Ivrea', 900_000), locality: ['ivrea', 'torino'] },
      { ...street('8817', 'SK', 'J. Kráľa', 'Senica'), postcodes: ['90501'] }, street('8818', 'SK', 'Hviezdoslavova', 'Senica', 900_000),
      street('8819', 'CZ', 'Nerudova', 'Kolín', 900_000), street('8820', 'CZ', 'Karla Čapka', 'Kolín'), street('8821', 'PL', 'por. Francisa Akinsa', 'Łomianki'),
    ])
    await index.activate('people')
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, country, id] of [
      ['Jono Dailidės g. 6, Marijampolė', 'LT', '8801'],
      ['Piazza Giulio Cesare 16, Gonars', 'IT', '8803'],
      ['Rudolf-Hans-Bartsch-Gasse 33, Leibnitz', 'AT', '8805'],
      ['Monseigneur Nolenslaan 77, Dongen', 'NL', '8806'],
      ['trg b. jelačića 5 zagreb', 'HR', '8807'],
      ['corso g. garibaldi 10 milano', 'IT', '8813'],
      // Ivrea is in the province of Torino.
      ['corso g. garibaldi 10 torino', 'IT', '8815'],
      ['Henryka Sienkiewicza 57, Białystok', 'PL', '8809'],
      ['Henryka Sienkiewicza 57, Kraków', 'PL', '8810'],
      ['Janka Kráľa 727, 905 01 Senica', 'SK', '8817'],
      ['K. Čapka 5, Kolín', 'CZ', '8820'],
      ['Porucznika Francisa Akinsa 6, Łomianki', 'PL', '8821'],
    ] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, `mhq:street:${id}`])
    // Any other word tells one street from another.
    expect(otherNames('kleine reichen str hamburg', 'DE').every(name => !name.without)).toBe(true)
    // A direction is nobody's initial, and `Calle María` in Mérida no Calle of any name there.
    expect(otherNames('n main st dayton', 'US')).toEqual([])
    // English streets are not searched by the first letter of their first word.
    expect(otherNames('spring hill rd boise', 'US')).toEqual([])
    expect(otherNames('calle maria merida', 'ES')).toEqual([])
    // Two first names, from the registers' own (#402), and a river and a harbour that are called like one.
    expect(otherNames('ul antuna gustava matosa split', 'HR').at(-1)).toMatchObject({ text: 'ul matosa split', family: ['matosa'], without: 2 })
    expect(otherNames('bulevar mihajla pupina beograd', 'RS').at(-1)!.text).toBe('bulevar pupina beograd')
    expect(otherNames('obala save zagreb', 'HR')).toEqual([])
    expect(otherNames('cesta luke koper', 'SI')).toEqual([])
    // Nor is the town before the street.
    expect(otherNames('1010 wien mariahilfer str', 'AT')).toEqual([])
    const asNamed = (words: string, name: string, country: string) => firstNamesAsNamed(words.split(' '), name, country).map(form => form.join(' '))
    expect(asNamed('corso g garibaldi torino', 'corso giuseppe garibaldi', 'IT')).toEqual(['corso giuseppe garibaldi torino', 'corso garibaldi torino'])
    expect(asNamed('jono dailides g marijampole', 'j dailides g', 'LT')).toEqual(['j dailides g marijampole'])
    expect(asNamed('rudolf hans bartsch gasse', 'r h bartsch gasse', 'AT')).toEqual(['r h bartsch gasse'])
    expect(asNamed('plein den haag', 'd plein', 'NL')).toEqual([])
    const [letter] = otherNames('trg b jelacica zagreb', 'HR')
    const named = (name: string) => otherNameFits({ kind: 'street', name, name_alt: [] }, 'trg b jelacica zagreb', letter!)
    expect([named('trg bana josipa jelacica'), named('trg jelacica'), named('trg kralja jelacica')]).toEqual([1, 0.5, 0])
  })

  it('finds a street whose name has no title where one is typed (#439)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, country: string, shown: string, town: string) => {
      const { name, alt } = canonicalStreet(shown, profileFor(country)!)
      return { ...base, id, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance: 500_000, display: { street: shown, locality: town } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('titles')
    await index.import('titles', [
      street('9901', 'PL', 'Władysława Andersa', 'Koszalin'),
      street('9902', 'PL', 'Generała Władysława Andersa', 'Kraków'),
      street('9903', 'PL', 'Władysława Andersa', 'Kraków'),
      street('9904', 'ES', 'Avenida Gomez Laguna', 'Zaragoza'),
      street('9905', 'ES', 'Calle Fleming', 'Madrid'),
      street('9906', 'DE', 'Sauerbruchstr.', 'Köln'),
      street('9907', 'NL', 'Lorentzlaan', 'Utrecht'),
      street('9908', 'CZ', 'Píky', 'Ostrava'),
      street('9909', 'PL', 'Świętej Jadwigi', 'Gdynia'),
    ])
    await index.activate('titles')
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, country, id] of [
      ['generała władysława andersa koszalin', 'PL', '9901'],
      ['gen. władysława andersa koszalin', 'PL', '9901'],
      ['generała andersa koszalin', 'PL', '9901'],
      // The one with its title comes first where a town has both.
      ['generała władysława andersa kraków', 'PL', '9902'],
      ['avenida alcalde gómez laguna zaragoza', 'ES', '9904'],
      // The small words go with the title.
      ['calle del doctor fleming madrid', 'ES', '9905'],
      ['professor sauerbruch straße köln', 'DE', '9906'],
      ['professor lorentzlaan utrecht', 'NL', '9907'],
      ['generála píky ostrava', 'CZ', '9908'],
    ] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, `mhq:street:${id}`])
    // A saint is nobody's queen.
    expect(await find('królowej jadwigi gdynia', 'PL')).not.toContain('mhq:street:9909')
    // Without a name behind it, it is the street's own name.
    expect(otherNames('rue general paris', 'FR')).toEqual([])
    // Two first names are two people, and one that nobody typed is none.
    const [title] = otherNames('generala andersa koszalin', 'PL').slice(-1)
    const [both] = otherNames('generala jana andersa koszalin', 'PL').slice(-1)
    const fits = (name: string, typed: string, other: typeof title) => otherNameFits({ kind: 'street', name, name_alt: [] }, typed, other!)
    expect([fits('wladyslawa andersa', 'generala andersa koszalin', title), fits('swietej andersa', 'generala andersa koszalin', title)]).toEqual([0.5, 0])
    expect(fits('wladyslawa andersa', 'generala jana andersa koszalin', both)).toBe(0)
  })

  it('finds a street by its shortened name at the postcode, with a neighbour\'s town (#443)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, shown: string, town: string, postcode: string, importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor('CH')!)
      return { ...base, id, name, name_alt: alt, country: 'CH', locality: [foldText(town)], region: [], postcodes: [postcode], importance, display: { street: shown, locality: town, postcode } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('neighbours')
    await index.import('neighbours', [street('9931', 'Untere Zulgstrasse', 'Steffisburg', '3613'), street('9932', 'Obere Zulgstrasse', 'Steffisburg', '3613', 900_000), street('9933', 'Untere Zulgstrasse', 'Schwarzenegg', '3616', 900_000)])
    await index.activate('neighbours')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['CH'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const q of ['untere Zulgstrasse 1, 3613 Heimberg', 'u. Zulgstrasse 1, 3613 Heimberg', 'u. Zulgstrasse 1, 3613 Steffisburg'])
      expect([q, (await find(q))[0]]).toEqual([q, 'mhq:street:9931'])
  })

  it('answers the town typed, not another in the same region, when it has no such street (#446)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, importance: number) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('DE')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country: 'DE', locality: [foldText(town)], region: ['bayern'], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('regions')
    await index.import('regions', [
      doc('9941', 'place', 'Weiden', 'Weiden', 500_000),
      doc('9942', 'place', 'Neumarkt in der Oberpfalz', 'Neumarkt in der Oberpfalz', 700_000),
      doc('9943', 'street', 'Marktstraße', 'Neumarkt in der Oberpfalz', 600_000),
      { ...doc('9945', 'place', 'Auerbach', 'Auerbach', 600_000), name_alt: ['auerbach in der oberpfalz', 'auerbach oberpfalz'] },
      doc('9944', 'street', 'Klostergasse', 'Neumarkt in der Oberpfalz', 400_000),
    ])
    await index.activate('regions')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['DE'] }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const q of ['Marktplatz 1 Weiden in der Oberpfalz', 'Sedanstraße Weiden in der Oberpfalz', 'Marktplatz Weiden'])
      expect([q, (await find(q))[0]]).toEqual([q, 'mhq:place:9941'])
    expect((await find('Klostergasse Neumarkt in der Oberpfalz'))[0]).toBe('mhq:street:9944')
    expect((await find('Sedanstraße Neumarkt in der Oberpfalz'))[0]).toBe('mhq:place:9942')
    const other = (town: string, query: string, country: string) => isOtherTownThere(town, query.split(' '), country)
    expect(other('neumarkt in der oberpfalz', 'markt pl weiden in der oberpfalz', 'DE')).toBe(true)
    expect(other('neumarkt in der oberpfalz', 'markt pl neumarkt in der oberpfalz', 'DE')).toBe(false)
    expect(other('auerbach oberpfalz', 'markt pl weiden in der oberpfalz', 'DE')).toBe(true)
    expect(other('auerbach oberpfalz', 'markt pl auerbach in der oberpfalz', 'DE')).toBe(false)
    expect(other('las rozas de madrid', 'calle mayor alcala de madrid', 'ES')).toBe(true)
    expect(other('la rochelle', 'rue du port la rochelle', 'FR')).toBe(false)
  })

  it('answers the town typed when it has no such street, not one called like the street\'s type (#458)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, country: string) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes: [], importance: 500_000, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('types')
    await index.import('types', [
      doc('9951', 'place', 'Rue', 'Rue', 'FR'), doc('9952', 'place', 'Nancy', 'Nancy', 'FR'), doc('9953', 'place', 'Pont de Vaux', 'Pont de Vaux', 'FR'),
      doc('9954', 'street', 'Rue de Lattre', 'Lyon', 'FR'), doc('9955', 'place', 'Stuttgart', 'Stuttgart', 'DE'), doc('9956', 'place', 'Hamburg', 'Hamburg', 'DE'),
    ])
    await index.activate('types')
    const first = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('rue de lattre nancy', 'FR')).toBe('mhq:place:9952')
    expect(await first('strasse am stadt park hamburg', 'DE')).toBe('mhq:place:9956')
    expect(await first('rue foch pont de vaux', 'FR')).toBe('mhq:place:9953')
  })

  it('answers a town typed with the code of its canton or state (#460)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, country: string, region: string, importance: number, alts: string[] = []) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: [...alt, ...alts.map(foldText)], country, locality: [foldText(town)], region: region ? [foldText(region)] : [], postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}), ...(region ? { region } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('cantons')
    await index.import('cantons', [
      doc('9961', 'place', 'Zürich', 'Zürich', 'CH', 'Zurich', 900_000, ['Zurich']),
      ...Array.from({ length: 10 }, (_, i) => doc(String(9800 + i), 'street', 'Zürichstrasse', `Wetzikon ${i} ZH`, 'CH', 'Zurich', 500_000 + i)),
      doc('9962', 'place', 'Wetzikon', 'Wetzikon', 'CH', 'Zurich', 500_000),
      doc('9963', 'place', 'Lausanne', 'Lausanne', 'CH', 'Vaud', 800_000),
      ...Array.from({ length: 10 }, (_, i) => doc(String(9820 + i), 'street', 'Rue de Lausanne', `Renens ${i} VD`, 'CH', '', 600_000 + i)),
      doc('9964', 'street', 'Rue de Lausanne', 'Renens VD', 'CH', '', 600_000),
      doc('9965', 'place', 'Buchs', 'Buchs', 'CH', 'Aargau', 500_000),
      doc('9966', 'place', 'Buchs', 'Buchs', 'CH', 'Zurich', 510_000),
      doc('9967', 'street', 'Bahnhofstrasse', 'Buchs ZH', 'CH', '', 500_000),
      doc('9968', 'place', 'München', 'München', 'DE', 'Bavaria', 900_000, ['Munich']),
      doc('9969', 'street', 'Münchenstraße', 'Bayreuth', 'DE', 'by', 500_000),
      doc('9970', 'place', 'Magdeburg', 'Magdeburg', 'DE', 'Saxony-Anhalt', 700_000),
      doc('9971', 'street', 'Magdeburg Straße', 'Barby', 'DE', 'st', 500_000),
      doc('9972', 'place', 'Genève', 'Genève', 'CH', 'Geneva', 880_000, ['Geneva', 'Genf']),
      ...Array.from({ length: 10 }, (_, i) => doc(String(9840 + i), 'street', `Quai du Général-Guisan ${i}`, 'Genève', 'CH', 'Geneva', 500_000 + i)),
      doc('9973', 'place', 'Sankt Gallen', 'Sankt Gallen', 'CH', 'Saint Gallen', 750_000, ['St. Gallen']),
      ...Array.from({ length: 10 }, (_, i) => doc(String(9860 + i), 'street', `St. Gallerstrasse ${i}`, `Gossau ${i} SG`, 'CH', 'Saint Gallen', 500_000 + i)),
      doc('9974', 'place', 'Sion', 'Sion', 'CH', 'Valais', 700_000, ['Sitten']),
      ...Array.from({ length: 10 }, (_, i) => doc(String(9880 + i), 'street', 'Route de Sion', `Sierre ${i} VS`, 'CH', 'Valais', 500_000 + i)),
      doc('9975', 'place', 'Küsnacht', 'Küsnacht', 'CH', 'Zurich', 520_000),
      doc('9976', 'place', 'Mértola', 'Mértola', 'PT', 'Beja', 450_000),
      doc('9977', 'street', 'Rua de Beja', 'Mértola', 'PT', 'Beja', 400_000),
    ])
    await index.activate('cantons')
    const first = async (q: string, country?: string) => (await suggest({ q, params: params(country ? { countries: [country] } : {}) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    const wanted = [
      ['Zürich ZH', 'CH', 'place:9961'],
      ['genève ge', 'CH', 'place:9972'],
      ['st. gallen sg', 'CH', 'place:9973'],
      ['lausanne vd', 'CH', 'place:9963'],
      ['sion vs', 'CH', 'place:9974'],
      ['buchs ag', 'CH', 'place:9965'],
      ['buchs zh', 'CH', 'place:9966'],
      ['küsnacht zh', 'CH', 'place:9975'],
      ['bahnhofstrasse buchs zh', 'CH', 'street:9967'],
      ['münchen by', 'DE', 'place:9968'],
      ['magdeburg st', 'DE', 'street:9971'],
      // Prefix-region lookup in another country (`be` -> Beja in Portugal) stays intact beside CH/DE `BE`.
      ['mértola be', 'PT', 'place:9976'],
    ] as const
    for (const [q, country, id] of wanted) {
      expect([`scoped:${q}`, await first(q, country)]).toEqual([`scoped:${q}`, `mhq:${id}`])
      expect([`global:${q}`, await first(q)]).toEqual([`global:${q}`, `mhq:${id}`])
    }
  })

  it('expands Grn, Bhf, and Gr. end-to-end across GB, DE, and CA streets (#476)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, shown: string, town: string, country: string, postcodes: string[], importance = 500_000) => {
      const { name, alt } = canonicalStreet(shown, profileFor(country)!)
      return { ...base, id, kind: 'street' as const, name, name_alt: alt, country, locality: [foldText(town)], region: [], postcodes, importance, addresses: 0, display: { street: shown, locality: town, postcode: postcodes[0] } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('short-words-e2e')
    await index.import('short-words-e2e', [
      street('9701', 'Broad Green', 'Wellingborough', 'GB', ['nn8 4lh']),
      street('9702', 'Am Bahnhof', 'Wilkau-Haßlau', 'DE', ['08112']),
      street('9703', 'Am Schmelzbach', 'Wilkau-Haßlau', 'DE', ['08112'], 600_000),
      street('9704', 'Boulevard de la Grande-Allée', 'Boisbriand', 'CA', ['j7h']),
    ])
    await index.activate('short-words-e2e')
    const first = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index, store: null, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('49 Broad Grn, Wellingborough NN8 4LH', 'GB')).toBe('mhq:street:9701')
    expect(await first('Am Bhf 7, 08112 Wilkau-Haßlau', 'DE')).toBe('mhq:street:9702')
    expect(await first('1000 Boul De La Gr. Allee, Boisbriand', 'CA')).toBe('mhq:street:9704')
    expect(await first('1000 Boul De La Gr.', 'CA')).toBe('mhq:street:9704')
  })

  it('puts the streets of a far larger town before those of its namesake in another country (#462)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, towns: string[], country: string, importance: number) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: towns.map(foldText), region: country === 'CA' ? ['on'] : [], postcodes: [], importance, addresses: 0, display: { locality: towns[0]!, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('namesakes')
    await index.import('namesakes', [
      doc('9971', 'place', 'London', ['London'], 'GB', 815_920), doc('9972', 'place', 'London', ['London'], 'CA', 698_640),
      doc('9973', 'place', 'Cambridge', ['Cambridge'], 'GB', 662_613), doc('9974', 'place', 'Cambridge', ['Cambridge'], 'CA', 658_315),
      doc('9981', 'street', 'Oxford Street', ['City of Westminster', 'London'], 'GB', 500_000), doc('9982', 'street', 'New Oxford Street', ['London'], 'GB', 450_000),
      doc('9983', 'street', 'Oxford Street West', ['London'], 'CA', 700_000), doc('9984', 'street', 'King Street', ['London'], 'CA', 600_000), doc('9985', 'street', 'King Street', ['London'], 'GB', 400_000),
      doc('9986', 'street', 'King Street', ['Cambridge'], 'CA', 600_000), doc('9987', 'street', 'King Street', ['Cambridge'], 'GB', 400_000),
      doc('9988', 'street', 'Dundas Street', ['London'], 'CA', 600_000),
      doc('9975', 'place', 'Birmingham', ['Birmingham'], 'GB', 739_323),
      doc('9989', 'street', 'Church Street', ['Birmingham'], 'US', 600_000), doc('9990', 'street', 'Church Street', ['Birmingham'], 'GB', 400_000),
      { ...doc('9991', 'street', 'Baker Street', ['City of Westminster'], 'GB', 400_000), region: ['london'] }, doc('9992', 'street', 'Baker Street', ['London'], 'CA', 600_000),
      ...Array.from({ length: 3 }, (_, i) => doc(String(9993 + i), 'place', `Big Town ${i}`, [`Big Town ${i}`], 'US', 900_000 - i * 100_000)),
    ])
    await index.activate('namesakes')
    const towns = (await loadBigTowns(index, ['GB', 'CA', 'US']))!
    const first = async (q: string, extra: Partial<GeoParams> = {}) => (await suggest({ q, params: params(extra) }, { index, store: null, attribution, towns }, CONFIG)).body.results[0]?.id
    for (const [q, id] of [['oxford street london', '9981'], ['oxford street lond', '9981'], ['king street london', '9985'], ['dundas street london', '9988'], ['king street london on', '9984'], ['king street cambridge', '9986'], ['church street birmingham', '9990'], ['baker street london', '9991']] as const)
      expect([q, await first(q)]).toEqual([q, `mhq:street:${id}`])
    // A location and a country decide by themselves.
    expect(await first('king street london', { countries: ['CA'] })).toBe('mhq:street:9984')
    expect(await first('king street london', { proximity: { lat: base.location.lat, lng: base.location.lng } })).toBe('mhq:street:9984')
    expect(towns.isFarLarger('london', 'GB', 'CA')).toBe(true)
    expect(towns.isFarLarger('london', 'CA', 'GB')).toBe(false)
    // Not among the largest of the United States, so no larger than the smallest of them. None are known for France.
    expect(towns.isFarLarger('birmingham', 'GB', 'US')).toBe(true)
    expect(towns.isFarLarger('cambridge', 'GB', 'US')).toBe(false)
    expect(towns.isFarLarger('london', 'GB', 'FR')).toBe(false)
  })

  it('puts the streets of a large town before those of a hamlet called the same in its own country (#326)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'US')!
    const [massachusetts, indiana, oregon, maine, missouri, kansas] = [[42.358, -71.06], [39.741, -84.852], [45.52, -122.67], [43.66, -70.26], [39.1, -94.58], [39.11, -94.63]].map(([lat, lng]) => ({ lat: lat!, lng: lng! }))
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, region: string, location: { lat: number, lng: number } | undefined, importance: number) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor('US')!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, locality: [foldText(town)], region: [region], location: location!, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('hamlets')
    await index.import('hamlets', [
      doc('9951', 'place', 'Boston', 'Boston', 'massachusetts', massachusetts, 820_000), doc('9952', 'place', 'Portland', 'Portland', 'oregon', oregon, 810_000),
      doc('9953', 'place', 'Kansas City', 'Kansas City', 'missouri', missouri, 800_000),
      doc('9961', 'street', 'West Main Street', 'Boston', 'indiana', indiana, 478_438), doc('9962', 'street', 'Main Street', 'Boston', 'massachusetts', massachusetts, 401_929),
      doc('9963', 'street', 'Congress Street', 'Portland', 'maine', maine, 600_000),
      doc('9964', 'street', 'Main Street', 'Kansas City', 'kansas', kansas, 500_000), doc('9965', 'street', 'Main Street', 'Kansas City', 'missouri', missouri, 400_000),
      doc('9966', 'street', 'Elm Street', 'Boston', 'indiana', indiana, 300_000),
    ])
    await index.activate('hamlets')
    const towns = (await loadBigTowns(index, ['US']))!
    const first = async (q: string, extra: Partial<GeoParams> = {}) => (await suggest({ q, params: params({ countries: ['US'], ...extra }) }, { index, store: null, attribution, towns }, CONFIG)).body.results[0]?.id
    for (const [q, id] of [['main st boston', '9962'], ['main street bosto', '9962'], ['main street boston in', '9961'], ['mian street boston ma', '9962'], ['elm street boston', '9966'], ['congress street portland', '9963'], ['main street kansas city', '9964']] as const)
      expect([q, await first(q)]).toEqual([q, `mhq:street:${id}`])
    // Somebody in the hamlet means their own street.
    expect(await first('main st boston', { proximity: indiana! })).toBe('mhq:street:9961')
  })

  it('finds Spanish-named streets in American cities without a country, including round-two typo recovery (#466)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'US')!
    const doc = (id: string, kind: 'street' | 'place', shown: string, town: string, region: string, country: string, importance: number) => {
      const { name, alt } = kind === 'street' ? canonicalStreet(shown, profileFor(country)!) : { name: foldText(shown), alt: [] }
      return { ...base, id, kind, name, name_alt: alt, country, locality: [foldText(town)], region: [foldText(region)], postcodes: [], importance, addresses: 0, display: { locality: town, region, ...(kind === 'street' ? { street: shown } : {}) } }
    }
    const index = new MemoryStreetIndex()
    await index.createRelease('spanish-us')
    await index.import('spanish-us', [
      doc('9961', 'place', 'San Diego', 'San Diego', 'California', 'US', 900_000),
      doc('9962', 'place', 'Albuquerque', 'Albuquerque', 'New Mexico', 'US', 800_000),
      doc('9963', 'street', 'El Camino Real', 'San Diego', 'CA', 'US', 500_000),
      doc('9964', 'street', 'Paseo del Norte', 'Albuquerque', 'NM', 'US', 500_000),
      doc('9965', 'street', 'Camino Real', 'San Diego de la Unión', 'Guanajuato', 'MX', 300_000),
    ])
    await index.activate('spanish-us')
    const towns = (await loadBigTowns(index, ['US', 'MX']))!
    const first = async (q: string) => (await suggest({ q, params: params() }, { index, store: null, attribution, towns }, CONFIG)).body.results[0]?.id
    expect(await first('el camino real san diego')).toBe('mhq:street:9963')
    expect(await first('paseo del norte albuquerque')).toBe('mhq:street:9964')
    // Round-two short-word typo on the secondary US reading must not inherit the Spanish spokenIn country filter.
    expect(await first('el camino rael san diego')).toBe('mhq:street:9963')
  })

  it('a letter apart from the number is the number\'s, or opens the street\'s name (#308)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, name: string, shown: string) => ({ ...base, id, name, name_alt: [], country: 'US', locality: ['jacksonville'], region: ['fl'], postcodes: ['32202'], importance: 500_000, display: { street: shown, locality: 'Jacksonville', region: 'FL', postcode: '32202' } })
    const index = new MemoryStreetIndex()
    await index.createRelease('letters')
    await index.import('letters', [street('9811', 'a philip randolph blvd', 'A Philip Randolph Blvd'), street('9812', 'broad st', 'Broad St')])
    await index.activate('letters')
    const blob = (houseNumber: string) => decodeStreet(encodeStreet([{ houseNumber, unit: null, postcode: null, placement: 'rooftop', sourceId: 0, latE6: fromDegrees(30.3), lngE6: fromDegrees(-81.6) }]), ['register'])
    const numbers = new Map([['9811', blob('100')], ['9812', blob('81 A')]])
    const store = {
      lookupStreets: async (refs: ReadonlyArray<{ id: string | bigint, houseNumber?: string }>) => ({
        status: 'ok',
        release: 'letters',
        streets: refs.map(r => ({ id: String(r.id), found: true, addresses: 1, match: findHouseNumber(numbers.get(String(r.id))!, r.houseNumber!) })),
      }),
    } as unknown as NonNullable<Parameters<typeof suggest>[1]['store']>
    const first = async (q: string) => (await suggest({ q, params: params({ countries: ['US'] }) }, { index, store, attribution }, CONFIG)).body.results[0]?.id
    expect(await first('100 A Philip Randolph Blvd Jacksonville')).toBe('mhq:address:9811:100')
    expect(await first('81 A Broad St Jacksonville')).toBe('mhq:address:9812:81%20A')
  })

  it('chicago il: the city a region\'s code follows, before the streets named after it', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const doc = (id: string, kind: 'street' | 'place', country: string, name: string, town: string, region: string[], importance: number) =>
      ({ ...base, id, kind, name, name_alt: [], country, locality: [town.toLowerCase()], region, postcodes: [], importance, addresses: 0, display: { locality: town, ...(kind === 'street' ? { street: name } : {}) } })
    const index = new MemoryStreetIndex()
    await index.createRelease('codes')
    await index.import('codes', [
      doc('9701', 'place', 'US', 'chicago', 'Chicago', ['illinois'], 900_000),
      doc('9702', 'street', 'US', 'chicago ave', 'Unincorporated', ['il', 'illinois'], 700_000),
      doc('9703', 'place', 'US', 'austin', 'Austin', ['texas'], 850_000),
      doc('9704', 'place', 'US', 'austin', 'Austin', ['minnesota'], 450_000),
      doc('9705', 'street', 'US', 'austin st', 'Alpine', ['tx', 'texas'], 700_000),
      doc('9706', 'place', 'US', 'verona', 'Verona', ['wisconsin'], 300_000),
      doc('9707', 'street', 'US', 'verona rd', 'Fitchburg', ['wi', 'wisconsin'], 700_000),
      doc('9708', 'street', 'US', 'main st', 'Verona', ['wi', 'wisconsin'], 500_000),
      doc('9709', 'place', 'CA', 'toronto', 'Toronto', ['ontario'], 900_000),
      doc('9710', 'street', 'CA', 'toronto st', 'Toronto', ['on', 'ontario'], 700_000),
    ])
    await index.activate('codes')
    const find = async (q: string, country = 'US', extra: Partial<GeoParams> = {}) =>
      (await suggest({ q, params: params({ countries: [country], ...extra }) }, { index, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    for (const [q, first, country] of [
      ['chicago il', 'mhq:place:9701'],
      ['Chicago, IL', 'mhq:place:9701'],
      ['chicago il ', 'mhq:place:9701'],
      ['austin tx', 'mhq:place:9703'],
      ['austin mn', 'mhq:place:9704'],
      ['verona wi', 'mhq:place:9706'],
      ['toronto on', 'mhq:place:9709', 'CA'],
      // A street of the town, and a street named after it, are still streets.
      ['main st verona wi', 'mhq:street:9708'],
      ['verona rd wi', 'mhq:street:9707'],
    ] as const)
      expect([q, (await find(q, country))[0]]).toEqual([q, first])
    // The streets stay in the answer, the town of another state is not lifted, and no place comes when none is wanted.
    expect(await find('chicago il')).toContain('mhq:street:9702')
    expect((await find('chicago tx'))[0]).not.toBe('mhq:place:9701')
    expect(await find('chicago il', 'US', { types: ['street'] })).toEqual(['mhq:street:9702'])
  })

  it('a city that is only a district\'s or a borough\'s: the same streets as without looking in the town (#273)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, name: string, country: string, locality: string[], region: string[]) => ({ ...base, id, name, name_alt: [], country, locality, region, postcodes: [], importance: 600_000, display: { street: name, locality: locality[0]! } })
    const cities = new MemoryStreetIndex()
    await cities.createRelease('cities')
    await cities.import('cities', [
      street('9301', 'invaliden str', 'DE', ['mitte', 'berlin'], ['be']),
      street('9302', 'downing st', 'GB', ['city of westminster'], ['london']),
    ])
    await cities.activate('cities')
    const asked: Array<string | undefined> = []
    const search = cities.search.bind(cities)
    cities.search = (hypotheses, options) => {
      asked.push(...hypotheses.map(h => h.town))
      return search(hypotheses, options)
    }
    const find = async (q: string, country: string) => (await suggest({ q, params: params({ countries: [country] }) }, { index: cities, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect(await find('invalidenstr berlin', 'DE')).toEqual(['mhq:street:9301'])
    // The street is in Berlin itself, so nothing more is asked (#324).
    expect(await find('downing st london', 'GB')).toEqual(['mhq:street:9302'])
    expect(asked.filter(Boolean)).toEqual([])
  })

  it('finds the street of an address that opens with its postcode (#286)', async () => {
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const street = (id: string, raw: string, country: string, locality: string, postcodes: string[], importance = 500_000) => {
      const { name, alt } = canonicalStreet(raw, profileFor(country)!)
      return { ...base, id, name, name_alt: alt, country, locality: [locality], region: [], postcodes, importance, display: { street: raw, locality } }
    }
    const streets = new MemoryStreetIndex()
    await streets.createRelease('postcodes')
    await streets.import('postcodes', [
      street('9401', 'Downing Street', 'GB', 'city of westminster', ['sw1a']),
      street('9402', 'Downing Street', 'GB', 'manchester', ['m1'], 900_000),
      street('9403', 'Via del Corso', 'IT', 'roma', []),
      street('9404', 'Damrak', 'NL', 'amsterdam', ['1012lg', '1012']),
      { ...street('9405', 'street', 'GB', 'somerset', []), kind: 'place' as const },
    ])
    await streets.activate('postcodes')
    const find = async (q: string, country?: string) => (await suggest({ q, params: params(country ? { countries: [country] } : {}) }, { index: streets, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('sw1a 2aa 10 downing street', 'GB'))[0]).toBe('mhq:street:9401')
    expect((await find('10 downing street sw1a 2aa', 'GB'))[0]).toBe('mhq:street:9401')
    expect((await find('10 downing street sw1a 2aa'))[0]).toBe('mhq:street:9401')
    // A postcode no street has: the street all the same.
    expect((await find('m2 5aa 10 downing street manchester', 'GB'))[0]).toBe('mhq:street:9402')
    expect((await find('00186 roma via del corso 10', 'IT'))[0]).toBe('mhq:street:9403')
    expect((await find('1012 lg 1', 'NL'))[0]).toBe('mhq:street:9404')
  })

  it('plein den haag: the square called just Plein, among all that end in plein (#267)', async () => {
    const squares = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const square = (id: string, raw: string, importance: number) => {
      const { name, alt } = canonicalStreet(raw, profileFor('NL')!)
      return { ...base, id, name, name_alt: alt, country: 'NL', region: [], postcodes: [], importance, locality: ['s gravenhage'], display: { street: raw, locality: '\'s-Gravenhage' } }
    }
    await squares.createRelease('squares')
    await squares.import('squares', [
      square('9100', 'Plein', 5),
      ...Array.from({ length: 60 }, (_, i) => square(String(9200 + i), `${'bdfgklmnprst'[i % 12]}a${'dklmnrst'[i % 8]}e${'lnrst'[i % 5]}plein`, 100 + i)),
    ])
    await squares.activate('squares')
    for (const [q, countries] of [['plein den haag', ['NL']], ['plein 2 den haag', undefined], ["plein 's-gravenhage", ['NL']]] as const) {
      const { body } = await suggest({ q, params: params(countries ? { countries: [...countries] } : {}) }, { index: squares, store: null, attribution }, CONFIG)
      expect([q, body.results[0]?.id]).toEqual([q, 'mhq:street:9100'])
    }
  })

  it('75008 rue de: the Paris street by postcode, at street level', async () => {
    const top = (await run('75008 rue de')).body.results[0]!
    expect(top.text).toContain('Rue de Miromesnil')
    expect(top.properties!.confidence).toBe('street')
    expect(top.id).toBe('mhq:street:4001')
  })

  it('returns street-level results when Tier 2 is unavailable', async () => {
    const down = { lookupStreets: async () => ({ status: 'unavailable' as const, reason: 'timeout' as const }) }
    const outcome = await suggest({ q: '1600 pennsy', params: params() }, { index, store: down, attribution }, CONFIG)
    expect(outcome.degraded).toBe(true)
    expect(outcome.body.results.length).toBeGreaterThan(0)
    expect(outcome.body.results.every(r => r.properties!.confidence === 'street')).toBe(true)
  })

  it('marks an answer the engine ran out of time on, so it is never cached (#262)', async () => {
    const partly = { search: (h, o) => { o?.onPartial?.(); return index.search(h) } } as StreetIndex
    const outcome = await suggest({ q: 'pennsy', params: params() }, { index: partly, store: null, attribution }, CONFIG)
    expect(outcome.body.results.length).toBeGreaterThan(0)
    expect(outcome.degraded).toBe(true)
    expect((await run('pennsy')).degraded).toBe(false)
  })

  it('keeps the streets it found when the search for the town runs out of time (#262)', async () => {
    const forever = (signal?: AbortSignal) => new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
    let towns = 0
    const slowTowns = { search: (h, o) => h.every(({ kinds }) => kinds?.length === 1 && kinds[0] === 'place') ? (towns++, forever(o?.signal)) : index.search(h, o) } as StreetIndex
    const outcome = await suggest({ q: 'pennsylvania avenue xqwzv', params: params({ countries: ['US'] }) }, { index: slowTowns, store: null, attribution }, { ...CONFIG, deadlineMs: 300 })
    expect(towns).toBeGreaterThan(0)
    expect(outcome.body.results[0]!.text).toMatch(/^Pennsylvania/)
    expect(outcome.degraded).toBe(true)
  })

  it('answers empty and too-short queries with no results', async () => {
    expect((await run('')).body.results).toEqual([])
    expect((await run(' a ')).body.results).toEqual([])
  })

  it('filters by bbox and types, and honours limit', async () => {
    const dc = await run('pennsy', { bbox: [-77.2, 38.8, -76.9, 39.0] })
    expect(dc.body.results.every(r => r.text.includes('Washington'))).toBe(true)
    expect((await run('pennsy', { types: ['place'] })).body.results).toEqual([])
    expect((await run('pennsy', { limit: 1 })).body.results).toHaveLength(1)
  })

  it('maps an engine timeout to unavailable and passes engine errors on', async () => {
    const slow: StreetIndex = { ...index, engine: 'slow', search: (_h, o) => new Promise((_, reject) => o?.signal?.addEventListener('abort', () => reject(o.signal!.reason))) } as StreetIndex
    const err = await suggest({ q: 'pennsy', params: params() }, { index: slow, attribution }, { ...CONFIG, deadlineMs: 20 }).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('unavailable')
    const none: StreetIndex = { ...index, engine: 'none', search: async () => { throw new IndexUnavailableError() } } as StreetIndex
    expect(await suggest({ q: 'pennsy', params: params() }, { index: none, attribution }, CONFIG).catch(e => e)).toBeInstanceOf(IndexUnavailableError)
  })

  it('deduplicates identical Tier 1 sub-queries within a round and keeps postcodes out of town filters', async () => {
    const rounds: Array<Parameters<StreetIndex['search']>[0]> = []
    const spy: StreetIndex = {
      ...index,
      engine: index.engine,
      get: index.get.bind(index),
      search: (hyps, opts) => {
        rounds.push(hyps)
        return index.search(hyps, opts)
      },
    }
    for (const q of ['12345 Main St, Springfield', 'an d. springlake 59590 geseke', '2800 broadway st mt vernon 62864']) {
      rounds.length = 0
      await suggest({ q, params: params() }, { index: spy, store: null, attribution }, CONFIG)
      for (const batch of rounds) {
        const keys = batch.map(h => JSON.stringify({
          text: h.text,
          fields: h.fields,
          prefix: h.prefix !== false,
          countries: h.countries,
          kinds: h.kinds,
          town: h.town,
          typos: h.typos !== false,
          shortTypos: Boolean(h.shortTypos),
          dropTokens: Boolean(h.dropTokens),
          limit: h.limit,
        }))
        expect(new Set(keys).size, q).toBe(keys.length)
        expect(batch.some(h => h.town && /\b\d{4,}\b/.test(h.town)), q).toBe(false)
      }
    }
  })

  it('finds a Hawaiian street and town with their ʻokina, whichever way they are stored (#485)', async () => {
    const streets = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street')!
    const street = (id: string, display: string, town: string) => {
      const { name, alt } = canonicalStreet(display, profileFor('US')!)
      return { ...base, id, name, name_alt: alt, locality: [foldText(town)], region: ['hi'], country: 'US', postcode: [], display: { street: display, locality: town, region: 'HI' } }
    }
    await streets.createRelease('hawaii')
    await streets.import('hawaii', [street('1', 'Kapiolani Boulevard', 'Honolulu'), street('2', 'Maka\'ala Street', 'Hanapepe'), street('3', 'Ukee Street', 'Waipahu'), street('4', 'Keaahala Road', 'Kaneohe')])
    await streets.activate('hawaii')
    for (const [q, text] of [
      ['kapiʻolani blvd honolulu', 'Kapiolani Boulevard, Honolulu'],
      ['kapi\'olani blvd honolulu', 'Kapiolani Boulevard, Honolulu'],
      ['maka\'ala st hanapepe', 'Maka\'ala Street, Hanapepe'],
      ['94-800 Ukeʻe St, Waipahu', 'Ukee Street, Waipahu'],
      ['keaʻahala rd kāneʻohe', 'Keaahala Road, Kaneohe'],
    ] as const) {
      const { body } = await suggest({ q, params: params({ countries: ['US'] }) }, { index: streets, store: null, attribution }, CONFIG)
      expect([q, body.results[0]?.text]).toEqual([q, expect.stringContaining(text)])
    }
  })

  it('reports per-stage timings for Server-Timing', async () => {
    const { timings } = await run('1600 pennsy')
    expect(Object.keys(timings)).toEqual(['parse', 'tier1', 'tier2', 'rank', 'format'])
    expect(serverTiming({ parse: 0.25, tier1: 3 })).toBe('parse;dur=0.3, tier1;dur=3.0')
  })
})
