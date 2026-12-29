import type { StreetDocument, StreetHypothesis } from '../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { useSearchEngine } from '@stacksjs/search-engine'
import { collectionName, STREET_COLLECTION_SCHEMA, toEngine, TypesenseStreetIndex } from '../../app/Search/TypesenseStreetIndex'
import fixture from './streets.schema.json'
import { streetIndexContract } from './street-index.contract'

/**
 * The StreetIndex contract against a real Typesense (#46): the local one from
 * `pantry/.bin/typesense-server`, or the CI service. Skipped, saying so, when
 * none answers.
 */
const driver = useSearchEngine()
// Healthy and accepting our key: /health needs no key, /metrics does.
const reachable = (await driver.health({ timeoutMs: 1000 }).catch(() => ({ ok: false }))).ok
  && await driver.metrics().then(() => true, () => false)

if (reachable) {
  describe('streets collection schema (#45)', () => {
    it('matches the committed fixture field for field, with no facets and display fields unindexed', async () => {
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('schema-snapshot')) await driver.deleteIndex(index.name)
      }
      const adapter = new TypesenseStreetIndex(driver)
      await adapter.createRelease('schema-snapshot')
      const live = await driver.getIndex(collectionName('schema-snapshot')) as unknown as Record<string, any>
      const pick = (f: Record<string, any>) => ({ name: f.name, type: f.type, index: f.index, optional: f.optional, facet: f.facet, infix: f.infix, stem: f.stem, sort: f.sort, locale: f.locale })
      expect({
        default_sorting_field: live.default_sorting_field,
        token_separators: live.token_separators,
        symbols_to_index: live.symbols_to_index,
        fields: live.fields.map(pick),
      }).toEqual(fixture)
      await adapter.drop('schema-snapshot')
    })

    it('finds nothing by town, and everything else, in a release imported before streets had one (#273)', async () => {
      const name = collectionName('no-towns')
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === name) await driver.deleteIndex(index.name)
      }
      await driver.createIndex(name, { schema: { ...STREET_COLLECTION_SCHEMA, fields: STREET_COLLECTION_SCHEMA.fields.filter(f => f.name !== 'town') } })
      const adapter = new TypesenseStreetIndex(driver, { release: 'no-towns' })
      await driver.importDocuments(name, [toEngine({ id: '1', kind: 'street', name: 'via verdi', locality: ['milano'], country: 'IT', location: { lat: 45.5, lng: 9.2 }, importance: 1 })], { action: 'create' })
      const [plain, town] = await adapter.search([{ text: 'via verdi' }, { text: 'via verdi', town: 'milano' }])
      expect(plain!.map(h => h.document.id)).toEqual(['1'])
      expect(town).toEqual([])
      expect((await adapter.search([{ text: 'via verdi', town: 'milano' }]))).toEqual([[]])
      await driver.deleteIndex(name)
    })

    it('filters by country although country is not a facet', async () => {
      const adapter = new TypesenseStreetIndex(driver)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('country-filter')) await driver.deleteIndex(index.name)
      }
      await adapter.createRelease('country-filter')
      await adapter.import('country-filter', [
        { id: '1', kind: 'street', name: 'main st', locality: ['springfield'], country: 'US', location: { lat: 39.8, lng: -89.6 }, importance: 1 },
        { id: '2', kind: 'street', name: 'main st', locality: ['toronto'], country: 'CA', location: { lat: 43.6, lng: -79.4 }, importance: 1 },
      ])
      await adapter.activate('country-filter')
      const [hits] = await adapter.search([{ text: 'main st', countries: ['CA'], prefix: false }])
      expect(hits!.map(h => h.document.id)).toEqual(['2'])
      await adapter.activate('country-filter')
    })

    it('has the towns begun beside a page full of streets, for two letters after a word (#343)', async () => {
      const adapter = new TypesenseStreetIndex(driver)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('towns-begun')) await driver.deleteIndex(index.name)
      }
      await adapter.createRelease('towns-begun')
      const doc = (id: string, kind: 'street' | 'place', name: string, importance: number): StreetDocument => ({ id, kind, name, locality: kind === 'street' ? ['tampa'] : [], region: ['california'], country: 'US', location: { lat: 33.8, lng: -116.5 }, importance })
      await adapter.import('towns-begun', [
        ...Array.from({ length: 300 }, (_, n) => doc(String(n + 1), 'street', n % 3 ? 'palm st' : 'palm springs dr', 600_000 + n)),
        doc('901', 'place', 'palm springs', 480_000),
        doc('902', 'place', 'palm coast', 500_000),
      ])
      await adapter.activate('towns-begun')
      for (const proximity of [undefined, { lat: 34.05, lng: -118.24 }]) {
        const [hits] = await adapter.search([{ text: 'palm sp', countries: ['US'], limit: 10, ...(proximity ? { proximity } : {}) }])
        expect(hits!.filter(h => h.document.kind === 'place').map(h => h.document.id)).toEqual(['901'])
        expect(hits).toHaveLength(10)
      }
      await adapter.drop('towns-begun').catch(() => {})
    })

    it('answers a word that every street has from the streets near the point alone (#343)', async () => {
      const asked: string[][] = []
      const counting = new Proxy(driver, { get: (target, key) => key === 'multiSearch'
        ? async (searches: Array<{ q: string }>, ...rest: unknown[]) => {
            asked.push(searches.map(s => s.q))
            const answer = await (target.multiSearch as (...args: unknown[]) => Promise<{ results: object[] }>)(searches, ...rest)
            // Every answer is a quick one: a slow one is kept and not asked for again (`costlyMs`), however slow the machine.
            return { ...answer, results: answer.results.map(result => ({ ...result, processingTimeMs: 0 })) }
          }
        : typeof target[key as keyof typeof target] === 'function' ? (target[key as keyof typeof target] as (...args: unknown[]) => unknown).bind(target) : target[key as keyof typeof target] })
      const adapter = new TypesenseStreetIndex(counting)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('common-words')) await driver.deleteIndex(index.name)
      }
      const paris = { lat: 48.86, lng: 2.35 }
      const lyon = { lat: 45.76, lng: 4.84 }
      const doc = (id: number, kind: 'street' | 'place', name: string, importance: number, location = paris): StreetDocument => ({ id: String(id), kind, name, locality: kind === 'street' ? ['paris'] : [], country: 'FR', location, importance })
      await adapter.createRelease('common-words')
      await adapter.import('common-words', [
        // More important than any street, and more than the pages read.
        ...Array.from({ length: 150 }, (_, n) => doc(n + 1, 'place', `quartier ${n}`, 900_000 + n)),
        ...Array.from({ length: 60 }, (_, n) => doc(n + 201, 'street', `${n % 2 ? 'rue' : 'avenue'} ${n % 4 > 1 ? 'de' : 'du'} parc ${n}`, 500_000 + n)),
        ...Array.from({ length: 12 }, (_, n) => doc(n + 301, 'street', `rue rivoli ${n}`, 400_000 + n)),
        ...Array.from({ length: 80 }, (_, n) => doc(n + 401, 'street', 'rue de lyon', 800_000 + n, { lat: 45.76, lng: 4.84 })),
        doc(501, 'place', 'rue', 300_000, { lat: 50.27, lng: 1.67 }),
        ...Array.from({ length: 4 }, (_, n) => doc(n + 601, 'street', `via roma ${n}`, 930_000 + n, lyon)),
        ...Array.from({ length: 160 }, (_, n) => doc(n + 701, 'street', `avenue du lac ${n}`, 950_000 + n, lyon)),
        ...Array.from({ length: 90 }, (_, n) => doc(n + 901, 'street', `via lattea ${n}`, 940_000 + n, lyon)),
      ])
      await adapter.activate('common-words')
      const names = async (text: string): Promise<string[]> => (await adapter.search([{ text, countries: ['FR'], proximity: paris, dropTokens: true, limit: 12 }]))[0]!.map(h => h.document.name)
      const rue = await names('rue')
      expect(rue).toHaveLength(12)
      expect(rue[0]).toBe('rue')
      expect(rue.slice(1).every(name => /^rue d[eu] parc/.test(name))).toBe(true)
      const de = await names('rue de')
      expect(de).toHaveLength(12)
      expect(de.every(name => name.startsWith('rue de parc'))).toBe(true)
      expect((await names('rue ri')).every(name => name.startsWith('rue rivoli'))).toBe(true)
      expect(asked).toEqual([['*', '*', 'rue'], ['*', '*', 'rue'], ['ri', 'ri', 'rue']])
      // Near Lyon the first hundred are avenues: the word is searched for there, and nowhere else.
      asked.length = 0
      const via = (await adapter.search([{ text: 'via', countries: ['FR'], proximity: lyon, dropTokens: true, limit: 12 }]))[0]!.map(h => h.document.name)
      expect(via).toHaveLength(12)
      expect(via.every(name => name.startsWith('via '))).toBe(true)
      expect(asked).toEqual([['*', '*', 'via'], ['via']])
      await adapter.drop('common-words').catch(() => {})
    })

    it('has the street of a small town beside the point, however many more important ones are near (#452)', async () => {
      const adapter = new TypesenseStreetIndex(driver)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('nearest-cut')) await driver.deleteIndex(index.name)
      }
      const point = { lat: 48.35, lng: 9.25 }
      const doc = (id: string, importance: number, location: StreetDocument['location']): StreetDocument => ({ id, kind: 'street', name: 'marktplatz', locality: [`town ${id}`], country: 'DE', location, importance })
      await adapter.createRelease('nearest-cut')
      await adapter.import('nearest-cut', [
        // More of them in the next cell than are ever read, and the one next door the least important of all.
        ...Array.from({ length: 300 }, (_, n) => doc(`far-${n}`, 500_000 + n, { lat: 48.72, lng: 9.3 })),
        doc('next', 1, { lat: 48.33, lng: 9.25 }),
        ...Array.from({ length: 60 }, (_, n) => ({ ...doc(`lane-${n}`, 500_000 + n, { lat: 48.72, lng: 9.3 }), name: 'kirchgasse' })),
        { ...doc('lane-next', 1, { lat: 48.33, lng: 9.25 }), name: 'kirchgasse' },
        ...Array.from({ length: 260 }, (_, n) => ({ ...doc(`water-${n}`, 500_000 + n, { lat: 48.72, lng: 9.3 }), name: 'water st', country: 'US' })),
        { ...doc('water-next', 1, { lat: 48.33, lng: 9.25 }), name: 'water st', country: 'US' },
        { ...doc('water-lane', 2, { lat: 48.34, lng: 9.25 }), name: 'water ln', country: 'US' },
      ])
      await adapter.activate('nearest-cut')
      for (const countries of [undefined, ['DE']]) {
        const [typed] = await adapter.search([{ text: 'marktplatz', prefix: false, proximity: point, ...(countries ? { countries } : {}) }])
        expect(typed![0]!.document.id).toBe('next')
        // The most important ones are still there as well.
        expect(typed!.some(hit => hit.document.id === 'far-299')).toBe(true)
        expect(new Set(typed!.map(hit => hit.document.id)).size).toBe(typed!.length)
      }
      // `6 marktplatz`: the last word may go on, and 301 around the point are too many to read at every key. `6 kirchgasse` has few.
      const [half] = await adapter.search([{ text: 'marktplatz', proximity: point }])
      expect(half!.some(hit => hit.document.id === 'next')).toBe(false)
      const [few] = await adapter.search([{ text: 'kirchgasse', proximity: point }])
      expect(few![0]!.document.id).toBe('lane-next')
      // `5 water st`: two letters may begin a word, and such a name is read another way (`namesFirst`).
      for (const limit of [12, 50]) {
        const [st] = await adapter.search([{ text: 'water st', proximity: point, limit }])
        const ids = st!.map(hit => hit.document.id)
        expect(ids).toContain('water-next')
        expect(ids).toContain('water-259')
        expect(ids).not.toContain('water-lane')
        expect(new Set(ids).size).toBe(ids.length)
      }
      // Not typed out yet: the ones next door may wait for the next key.
      expect((await adapter.search([{ text: 'water s', proximity: point }]))[0]!.length).toBeGreaterThan(0)
      await adapter.drop('nearest-cut').catch(() => {})
    })

    it('keeps exact street matches on page 1 in allNamed and fits 38 proximity hits in one round (#343)', async () => {
      const asked: Array<Array<{ q: string, query_by?: string, filter_by?: string, offset?: number }>> = []
      const counting = new Proxy(driver, { get: (target, key) => key === 'multiSearch'
        ? async (searches: Array<{ q: string, query_by?: string, filter_by?: string, offset?: number }>, ...rest: unknown[]) => {
            asked.push(searches.map(s => ({ q: s.q, query_by: s.query_by, filter_by: s.filter_by, offset: s.offset })))
            return (target.multiSearch as (...args: unknown[]) => Promise<{ results: object[] }>)(searches, ...rest)
          }
        : typeof target[key as keyof typeof target] === 'function' ? (target[key as keyof typeof target] as (...args: unknown[]) => unknown).bind(target) : target[key as keyof typeof target] })
      const adapter = new TypesenseStreetIndex(counting)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('single-round')) await driver.deleteIndex(index.name)
      }
      await adapter.createRelease('single-round')
      await adapter.import('single-round', [
        ...Array.from({ length: 37 }, (_, n) => ({ id: `far-${n}`, kind: 'street' as const, name: 'rue du mont st michel', locality: [`ville ${n}`], country: 'FR', location: { lat: 48.8, lng: 2.3 }, importance: 500_000 + n })),
        { id: 'near', kind: 'street', name: 'rue du mont st michel', locality: ['pontorson'], country: 'FR', location: { lat: 48.625, lng: -1.405 }, importance: 1 },
        ...Array.from({ length: 55 }, (_, n) => ({ id: `ave-${n}`, kind: 'street' as const, name: 'avenue du mont st michel', locality: [`ville ${n}`], country: 'FR', location: { lat: 48.8, lng: 2.3 }, importance: 500_000 + n })),
      ])
      await adapter.activate('single-round')

      asked.length = 0
      const [rue] = await adapter.search([{ text: 'rue du mont st michel', proximity: { lat: 48.625, lng: -1.405 }, limit: 20 }])
      expect(rue![0]!.document.id).toBe('near')
      expect(asked).toHaveLength(1)

      asked.length = 0
      await adapter.search([{ text: 'avenue du mont st michel', countries: ['FR'], limit: 20 }])
      expect(asked.flat().filter(s => s.query_by === 'name,name_alt')).toHaveLength(1)
      await adapter.drop('single-round').catch(() => {})
    })

    it('finds the letter after a word too common to look through, beside a country filter (#262)', async () => {
      const adapter = new TypesenseStreetIndex(driver)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('one-letter')) await driver.deleteIndex(index.name)
      }
      const street = (id: string, name: string, extra: Partial<StreetDocument> = {}): StreetDocument =>
        ({ id, kind: 'street', name, locality: ['troy'], country: 'US', location: { lat: 42.7, lng: -73.7 }, importance: 1, ...extra })
      // More than the pages looked through, all above the streets that are wanted.
      const common = Array.from({ length: 300 }, (_, i) => street(`w${i}`, `w ${['main', 'oak', 'elm'][i % 3]} st`, { importance: 1000 - i }))
      await adapter.createRelease('one-letter')
      await adapter.import('one-letter', [
        ...common,
        street('king', 'w king st'),
        street('kent', 'w pine st', { locality: ['kent'] }),
        street('kane', 'w pine st', { name_alt: ['west kane street'] }),
        street('toronto', 'w king st', { country: 'CA' }),
        // The region is never matched by a prefix (ADR 0001).
        street('kansas', 'w pine st', { region: ['kansas'] }),
        street('postcode', 'w pine st', { postcodes: ['70119'] }),
      ])
      await adapter.activate('one-letter')
      const ids = async (text: string, extra: Partial<StreetHypothesis> = {}): Promise<string[]> =>
        (await adapter.search([{ text, countries: ['US'], ...extra }]))[0]!.map(h => h.document.id).sort()
      expect(await ids('w k')).toEqual(['kane', 'kent', 'king'])
      expect(await ids('w k', { countries: undefined })).toEqual(['kane', 'kent', 'king', 'toronto'])
      expect(await ids('w k', { fields: ['name'] })).toEqual(['king'])
      expect(await ids('w 7')).toEqual(['postcode'])
      expect(await ids('w z')).toEqual([])
    })

    it('finds a street by its half-typed city when many streets start with the same letters', async () => {
      const adapter = new TypesenseStreetIndex(driver)
      for (const index of (await driver.metrics()).indexes ?? []) {
        if (index.name === collectionName('half-city')) await driver.deleteIndex(index.name)
      }
      const street = (id: string, name: string, city: string, importance = 1): StreetDocument =>
        ({ id, kind: 'street', name, locality: [city], country: 'PL', location: { lat: 52, lng: 21 }, importance })
      const others = ['warszawska', 'warszawskie', 'warszawskiego', 'warszawskich', 'warszawianka', 'warszawiakow', 'warszawy', 'warszawiecka', 'warszawka', 'warszawinska']
      await adapter.createRelease('half-city')
      await adapter.import('half-city', [
        ...others.flatMap((name, i) => Array.from({ length: 20 }, (_, n) => street(`${name}${n}`, name, 'radom', 1000 - i))),
        street('radom', 'srebrna', 'radom', 50),
        street('szczecin', 'srebrna', 'szczecin', 50),
        street('warsaw', 'ulica srebrna', 'warszawa'),
        // Above it, so the first search's page need not hold it.
        ...Array.from({ length: 60 }, (_, i) => street(`town${i}`, 'srebrna', `town${i}`, 20)),
      ])
      await adapter.activate('half-city')
      const ids = async (text: string): Promise<string[]> =>
        (await adapter.search([{ text, dropTokens: true }]))[0]!.map(h => h.document.id)
      expect(await ids('srebrna warszaw')).toEqual(['warsaw'])
      expect(await ids('srebrna szcz')).toEqual(['szczecin'])
      expect(await ids('srebrna xyz')).toContain('radom')
    })
  })

  streetIndexContract('TypesenseStreetIndex', async () => {
    // The contract reuses release names; start each case from no collections.
    for (const index of (await driver.metrics()).indexes ?? []) {
      if (index.name.startsWith('streets_'))
        await driver.deleteIndex(index.name)
    }
    return new TypesenseStreetIndex(driver)
  })
}
else {
  describe('TypesenseStreetIndex: StreetIndex contract', () => {
    it.skip('needs a Typesense at config.searchEngine.typesense (start pantry/.bin/typesense-server)', () => {})
  })
}
