/**
 * Conformance suite every `StreetIndex` adapter must pass (#14).
 * Not a test file itself: an adapter's test calls `streetIndexContract`.
 */
import type { StreetDocument, StreetIndex } from '../../app/Search/StreetIndex'
import { beforeEach, describe, expect, it } from 'bun:test'
import { IndexUnavailableError } from '../../app/Search/StreetIndex'

export const FIXTURE: StreetDocument[] = [
  { id: '1', kind: 'street', name: 'pennsylvania ave nw', locality: ['washington'], region: ['dc'], postcodes: ['20500'], country: 'US', location: { lat: 38.8977, lng: -77.0365 }, importance: 900 },
  { id: '2', kind: 'street', name: 'pennsylvania ave', locality: ['pittsburgh'], region: ['pa'], postcodes: ['15222'], country: 'US', location: { lat: 40.4469, lng: -79.9895 }, importance: 300 },
  { id: '3', kind: 'street', name: 'pennsylvania st', locality: ['denver'], region: ['co'], postcodes: ['80203'], country: 'US', location: { lat: 39.7337, lng: -104.9817 }, importance: 300 },
  { id: '4', kind: 'street', name: 'hauptstrasse', name_alt: ['haupt str'], locality: ['berlin'], region: ['berlin'], postcodes: ['10827'], country: 'DE', location: { lat: 52.4857, lng: 13.3540 }, importance: 500 },
  { id: '5', kind: 'street', name: 'hauptstrasse', name_alt: ['haupt str'], locality: ['heidelberg'], region: ['baden wurttemberg'], postcodes: ['69117'], country: 'DE', location: { lat: 49.4122, lng: 8.7100 }, importance: 400 },
  { id: '6', kind: 'street', name: 'downing st', locality: ['london'], postcodes: ['sw1a'], country: 'GB', location: { lat: 51.5034, lng: -0.1276 }, importance: 800 },
  { id: '7', kind: 'street', name: 'rue de rivoli', locality: ['paris'], postcodes: ['75001'], country: 'FR', location: { lat: 48.8606, lng: 2.3376 }, importance: 700 },
  { id: '8', kind: 'street', name: 'rue de la boetie', locality: ['paris'], postcodes: ['75008'], country: 'FR', location: { lat: 48.8727, lng: 2.3094 }, importance: 500 },
  { id: '9', kind: 'place', name: 'paris', locality: ['paris'], region: ['ile de france'], country: 'FR', location: { lat: 48.8566, lng: 2.3522 }, importance: 1000 },
]

export function streetIndexContract(name: string, makeIndex: () => Promise<StreetIndex>): void {
  describe(`${name}: StreetIndex contract`, () => {
    let index: StreetIndex

    beforeEach(async () => {
      index = await makeIndex()
      await index.createRelease('r1')
      const result = await index.import('r1', FIXTURE)
      expect(result).toMatchObject({ imported: FIXTURE.length, failed: 0 })
      await index.activate('r1')
    })

    const ids = (hits: { document: { id: string } }[]): string[] => hits.map(h => h.document.id)

    it('matches the last token as a prefix', async () => {
      const [hits] = await index.search([{ text: 'pennsy' }])
      expect(ids(hits).sort()).toEqual(['1', '2', '3'])
    })

    it('does not prefix-match tokens before the last', async () => {
      const [hits] = await index.search([{ text: 'penn ave' }])
      expect(hits).toEqual([])
    })

    it('can switch prefix matching off', async () => {
      const [hits] = await index.search([{ text: 'pennsy', prefix: false }])
      expect(hits).toEqual([])
    })

    it('allows one typo from five characters, never on short tokens or numbers', async () => {
      expect(ids((await index.search([{ text: 'downimg st', prefix: false }]))[0])).toEqual(['6'])
      expect((await index.search([{ text: 'rue de rivili', prefix: false }]))[0].map(h => h.typos)).toEqual([1])
      // Two adjacent letters swapped are one typo (Typesense counts Damerau-Levenshtein distance).
      expect((await index.search([{ text: 'downign st', prefix: false }]))[0].map(h => [h.document.id, h.typos])).toEqual([['6', 1]])
      expect((await index.search([{ text: 'dwonign st', prefix: false }]))[0]).toEqual([])
      expect((await index.search([{ text: 'downing sx', prefix: false }]))[0]).toEqual([])
      expect((await index.search([{ text: '20501', prefix: false }]))[0]).toEqual([])
    })

    it('allows a typo in four letters only where a search asks for it (#326)', async () => {
      const street = (id: string, name: string): StreetDocument =>
        ({ id, kind: 'street', name, locality: ['boston'], country: 'US', location: { lat: 42.36, lng: -71.06 }, importance: 100 })
      await index.createRelease('short')
      await index.import('short', [street('400', 'main st'), street('401', 'park ave'), street('402', 'elm st'), street('403', '1234 rd')])
      await index.activate('short')
      const found = async (text: string, shortTypos: boolean) => (await index.search([{ text, prefix: false, ...(shortTypos ? { shortTypos } : {}) }]))[0]!.map(h => [h.document.id, h.typos])
      expect([await found('mian st boston', false), await found('pakr ave', false)]).toEqual([[], []])
      expect([await found('mian st boston', true), await found('pakr ave', true)]).toEqual([[['400', 1]], [['401', 1]]])
      // Five letters as ever; three and numbers never.
      expect([await found('main st bostn', true), await found('eml st', true), await found('1243 rd', true)]).toEqual([[['400', 1]], [], []])
    })

    it('matches without typos when a reading allows none', async () => {
      expect((await index.search([{ text: 'downimg st', prefix: false, typos: false }]))[0]).toEqual([])
      expect((await index.search([{ text: 'pennsylvania ave pittsbrg', typos: false }]))[0]).toEqual([])
      expect(ids((await index.search([{ text: 'downing st', prefix: false, typos: false }]))[0])).toEqual(['6'])
    })

    it('matches a typed prefix with a letter left out, but not with one too many', async () => {
      // As Typesense's fuzzy prefix search: a letter left out is one typo, as a wrong one is.
      expect((await index.search([{ text: 'pennsylvania ave pittsbrg' }]))[0].map(h => [h.document.id, h.typos])).toEqual([['2', 1]])
      expect((await index.search([{ text: 'pennsylvania ave pittdbu' }]))[0].map(h => [h.document.id, h.typos])).toEqual([['2', 1]])
      expect((await index.search([{ text: 'pennsylvania ave pitttsb' }]))[0]).toEqual([])
    })

    it('still counts the dropped tokens a hit has, as Typesense scores against every word typed', async () => {
      // "xyzzy" matches nothing, so the words from it on are dropped; Pittsburgh's avenue has one of them.
      const [hits] = await index.search([{ text: 'pennsylvania xyzzy pittsburgh', prefix: false, dropTokens: true }])
      expect(ids(hits)).toEqual(['2', '1', '3'])
    })

    it('never drops words from the left, even when dropping from the right finds nothing', async () => {
      // Typesense 30.2 goes on dropping from the left once one word is left
      // that matches nothing, so "main avenue albany" found Mountain Avenue in
      // Albany by "avenue albany" (#224, the negative golden set of #148).
      expect((await index.search([{ text: 'xyzzy st denver', prefix: false, dropTokens: true }]))[0]).toEqual([])
      expect((await index.search([{ text: 'xyzzy ave pittsburgh', dropTokens: true }]))[0]).toEqual([])
      expect((await index.search([{ text: 'zzzz de rivoli', prefix: false, dropTokens: true }]))[0]).toEqual([])
    })

    it('drops trailing tokens that match nothing only when asked, scoring such hits lower', async () => {
      expect((await index.search([{ text: 'rue de rivoli pari', prefix: false }]))[0]).toEqual([])
      const [hits] = await index.search([{ text: 'rue de rivoli pari', prefix: false, dropTokens: true }])
      expect(ids(hits)).toEqual(['7'])
      expect(hits[0]!.droppedTokens).toBe(1)
      const [full] = await index.search([{ text: 'rue de rivoli paris', prefix: false, dropTokens: true }])
      expect(full[0]!.droppedTokens ?? 0).toBe(0)
      expect(full[0]!.textScore).toBeGreaterThan(hits[0]!.textScore)
      // Kept tokens are complete words: no prefix match after a drop.
      expect((await index.search([{ text: 'penn zzzz', dropTokens: true }]))[0]).toEqual([])
    })

    it('never drops down to one word that every street has (#411)', async () => {
      // `rue`, then every street with it: none of them is meant.
      expect((await index.search([{ text: 'rue xyzzy paris', prefix: false, dropTokens: true }]))[0]).toEqual([])
      expect((await index.search([{ text: 'rue xyzzy', dropTokens: true }]))[0]).toEqual([])
      // Two such words are a name, and a word that says something may be the only one left.
      expect(ids((await index.search([{ text: 'pennsylvania xyzzy', prefix: false, dropTokens: true }]))[0]).length).toBe(3)
      for (const text of ['rue de rivoli xyzzy', 'rue de rivoli xyzzy paris', 'rue de rivoli xyzzy zzzz 75001']) {
        for (const countries of [undefined, ['FR']]) {
          const [hits] = await index.search([{ text, prefix: false, dropTokens: true, countries, kinds: ['street'] }])
          expect([text, ids(hits)]).toEqual([text, ['7']])
          expect(hits[0]!.droppedTokens).toBeGreaterThan(0)
        }
      }
      expect((await index.search([{ text: 'rue de rivoli xyzzy', prefix: false, dropTokens: true, countries: ['US'] }]))[0]).toEqual([])
    })

    it('answers the documents nearest a point, closest first, within a distance and kind', async () => {
      const near = await index.nearest({ point: { lat: 48.857, lng: 2.352 }, limit: 3 })
      expect(near[0]!.document.id).toBe('9')
      expect(near[0]!.distanceMeters).toBeLessThan(100)
      // An engine without a location for streets offers none, never one at a made-up distance.
      expect(ids(near).filter(id => id !== '9').slice(0, 2)).toEqual(index.streetsByDistance ? ['7', '8'] : ids(near).slice(1, 3))
      expect(near.some(hit => hit.document.kind === 'street')).toBe(index.streetsByDistance)
      expect(ids(await index.nearest({ point: { lat: 48.857, lng: 2.352 }, kinds: ['street'], limit: 1 }))).toEqual(index.streetsByDistance ? ['7'] : [])
      expect(await index.nearest({ point: { lat: 40.0, lng: -40.0 }, maxMeters: 50_000 })).toEqual([])
    })

    it('finds the nearest street among more than 250 busier ones in the same cell (#275)', async () => {
      if (!index.streetsByDistance)
        return
      const downing: StreetDocument = {
        id: '5500574983276392794',
        kind: 'street',
        name: 'downing st',
        locality: ['london', 'city of westminster'],
        region: ['london'],
        postcodes: ['sw1a'],
        country: 'GB',
        location: { lat: 51.503196, lng: -0.127032 },
        importance: 194_494,
        display: { street: 'Downing Street', locality: 'London', region: 'London', postcode: 'SW1A' },
        source: 'os-open-names-gb',
      }
      const busy: StreetDocument[] = Array.from({ length: 300 }, (_, i) => ({
        ...downing,
        id: String(5_600_000_000_000_000_000n + BigInt(i)),
        name: `busy st ${i}`,
        location: { lat: 51.52 + i / 10_000, lng: -0.1 },
        importance: 600_000 + i,
        display: { ...downing.display!, street: `Busy Street ${i}` },
      }))
      await index.createRelease('london-dense')
      await index.import('london-dense', [downing, ...busy])
      await index.activate('london-dense')
      const near = await index.nearest({ point: { lat: 51.5033, lng: -0.1270 }, kinds: ['street'], maxMeters: 250, limit: 10 })
      expect(ids(near)).toEqual([downing.id])
      expect(near[0]!.distanceMeters).toBeLessThan(25)
    })

    it('finds only streets of the town itself when asked for one, not of the towns that list it (#273)', async () => {
      const verdi = (id: string, name: string, locality: string[], importance: number): StreetDocument =>
        ({ id, kind: 'street', name, locality, country: 'IT', location: { lat: 45.46, lng: 9.19 }, importance })
      await index.createRelease('towns')
      await index.import('towns', [
        ...Array.from({ length: 60 }, (_, i) => verdi(String(100 + i), 'via verdi', [`comune ${i}`, 'milano'], 5000 + i)),
        verdi('200', 'via giuseppe verdi', ['milano'], 10),
        verdi('201', 'via cavour', ['milano'], 9000),
        { ...verdi('202', 'verdi', ['milano'], 9000), kind: 'place' },
      ])
      await index.activate('towns')
      const [found, prefix, nowhere] = await index.search([
        { text: 'via verdi', town: 'milano', fields: ['name', 'name_alt'], prefix: false, typos: false, countries: ['IT'], limit: 20 },
        { text: 'via ver', town: 'milano', limit: 20 },
        { text: 'via verdi', town: 'mila', limit: 20 },
      ])
      expect(ids(found)).toEqual(['200'])
      expect(ids(prefix)).toEqual(['200'])
      expect(nowhere).toEqual([])
    })

    it('finds a street of the United States by its post town and by its municipality (#314)', async () => {
      const main = (id: string, country: string, locality: string[]): StreetDocument =>
        ({ id, kind: 'street', name: 'main st', locality, country, location: { lat: 42.97, lng: -78.8 }, importance: 100 })
      await index.createRelease('towns')
      await index.import('towns', [main('300', 'US', ['buffalo', 'amherst']), main('301', 'US', ['buffalo']), main('302', 'CA', ['buffalo', 'amherst'])])
      await index.activate('towns')
      const [amherst, buffalo, none] = await index.search(['amherst', 'buffalo', 'amher'].map(town => ({ text: 'main st', town, prefix: false, typos: false, limit: 20 })))
      expect(ids(amherst)).toEqual(['300'])
      expect(ids(buffalo).sort()).toEqual(['300', '301', '302'])
      expect(none).toEqual([])
    })

    it('finds a street by the city its town is a district of, and by each spelling of the town (#324)', async () => {
      const sheppard = (id: string, country: string, shown: string, locality: string[]): StreetDocument =>
        ({ id, kind: 'street', name: 'sheppard ave e', locality, country, location: { lat: 43.76, lng: -79.4 }, importance: 100, display: { street: 'Sheppard AVE E', locality: shown } })
      await index.createRelease('towns')
      await index.import('towns', [
        sheppard('310', 'CA', 'North York', ['n york', 'north york', 'toronto']),
        sheppard('311', 'CA', 'Toronto', ['toronto']),
        sheppard('312', 'GB', 'City of Westminster', ['city of westminster', 'london']),
        // A province called after its city is not that city.
        sheppard('313', 'IT', 'Arluno', ['arluno', 'milano']),
      ])
      await index.activate('towns')
      const found = await index.search(['toronto', 'north york', 'n york', 'london', 'milano', 'arluno'].map(town => ({ text: 'sheppard ave e', town, prefix: false, typos: false, limit: 20 })))
      expect(found.map(hits => ids(hits).sort())).toEqual([['310', '311'], ['310'], ['310'], ['312'], [], ['313']])
    })

    it('lists the most important places of each country, where it can (#285)', async () => {
      if (!index.largestTowns) return
      const place = (id: string, country: string, importance: number, kind: 'place' | 'street' = 'place') => ({ ...FIXTURE[0]!, id, kind, name: `town ${id}`, country, importance })
      await index.createRelease('towns')
      await index.import('towns', [place('301', 'FR', 10), place('302', 'FR', 30), place('303', 'FR', 20), place('304', 'PL', 5), place('305', 'FR', 90, 'street')])
      await index.activate('towns')
      expect((await index.largestTowns(['PL', 'FR', 'DE'], 2)).map(town => town.id)).toEqual(['304', '302', '303'])
    })

    it('gets documents by id in the order asked, leaving out ids it does not have', async () => {
      expect((await index.get(['8', '404', '1'])).map(d => d.id)).toEqual(['8', '1'])
      expect((await index.get(['7']))[0]).toMatchObject({ name: 'rue de rivoli', country: 'FR', location: { lat: 48.8606, lng: 2.3376 } })
      expect(await index.get([])).toEqual([])
    })

    it('searches across fields (street plus locality, postcode)', async () => {
      expect(ids((await index.search([{ text: 'haupt str ber' }]))[0])).toEqual(['4'])
      expect(ids((await index.search([{ text: '75008 rue de' }]))[0])).toEqual(['8'])
    })

    it('takes the last word for a region typed in full, though it never begins one (#400)', async () => {
      expect(ids((await index.search([{ text: 'pennsylvania ave pa', countries: ['US'], dropTokens: false }]))[0])).toEqual(['2'])
      expect(ids((await index.search([{ text: 'pennsylvania st co', dropTokens: false }]))[0])).toEqual(['3'])
      expect(ids((await index.search([{ text: 'hauptstrasse bad', dropTokens: false }]))[0])).toEqual([])
    })

    it('reports which fields the query matched in, for the playground inspector', async () => {
      const [[street]] = await index.search([{ text: 'pennsylvania ave washing' }], { explain: true })
      expect(street?.document.id).toBe('1')
      expect(street?.matchedFields).toEqual(['name', 'locality'])
      const [[byPostcode]] = await index.search([{ text: '75008 rue de' }], { explain: true })
      expect(byPostcode?.matchedFields).toEqual(['name', 'postcodes'])
      const [[alternate]] = await index.search([{ text: 'haupt str ber' }], { explain: true })
      expect(alternate?.matchedFields).toContain('locality')
      expect(alternate?.matchedFields?.some(f => f === 'name' || f === 'name_alt')).toBe(true)
    })

    it('filters by country and kind', async () => {
      expect(ids((await index.search([{ text: 'pennsylvania', countries: ['DE'] }]))[0])).toEqual([])
      expect(ids((await index.search([{ text: 'paris', kinds: ['place'] }]))[0])).toEqual(['9'])
    })

    it('orders by distance within a text-match bucket when given a proximity point', async () => {
      const [hits] = await index.search([{ text: 'pennsylvania ave', proximity: { lat: 40.44, lng: -79.99 } }])
      expect(ids(hits)[0]).toBe('2')
      expect(hits[0].distanceMeters).toBeLessThan(5_000)
    })

    it('breaks ties by importance without a proximity point', async () => {
      const [hits] = await index.search([{ text: 'hauptstrasse' }])
      expect(ids(hits)).toEqual(['4', '5'])
    })

    it('answers one result list per hypothesis, in order, and honours limit', async () => {
      const results = await index.search([{ text: 'downing' }, { text: 'pennsy', limit: 2 }])
      expect(results).toHaveLength(2)
      expect(ids(results[0])).toEqual(['6'])
      expect(results[1]).toHaveLength(2)
    })

    it('switches releases atomically and refuses to drop the active one', async () => {
      await index.createRelease('r2')
      await index.import('r2', [{ ...FIXTURE[5], id: '60', name: 'downing street' }])
      expect(ids((await index.search([{ text: 'downing' }]))[0])).toEqual(['6'])
      await index.activate('r2')
      expect(ids((await index.search([{ text: 'downing' }]))[0])).toEqual(['60'])
      await expect(index.drop('r2')).rejects.toThrow()
      await index.drop('r1')
      expect((await index.stats()).releases).toEqual(['r2'])
    })

    it('pins a view to one release that later activations do not move', async () => {
      await index.createRelease('r2')
      await index.import('r2', [{ ...FIXTURE[5], id: '60', name: 'downing street' }])
      const old = index.pin('r1')
      await index.activate('r2')
      expect(ids((await old.search([{ text: 'downing' }]))[0])).toEqual(['6'])
      expect(ids((await index.search([{ text: 'downing' }]))[0])).toEqual(['60'])
      expect(ids((await index.pin('r2').search([{ text: 'downing' }]))[0])).toEqual(['60'])
      await index.activate('r1')
      await index.drop('r2')
    })

    it('rejects importing into the active release', async () => {
      await expect(index.import('r1', [FIXTURE[0]])).rejects.toThrow()
    })

    it('reports health and stats', async () => {
      expect(await index.health()).toMatchObject({ ok: true, ready: true })
      expect(await index.stats()).toMatchObject({ activeRelease: 'r1', documents: FIXTURE.length })
    })

    it('fails clearly with no active release', async () => {
      const empty = await makeIndex()
      expect(await empty.health()).toMatchObject({ ready: false })
      await expect(empty.search([{ text: 'paris' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    })
  })
}
