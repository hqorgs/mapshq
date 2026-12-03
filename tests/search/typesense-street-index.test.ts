import { describe, expect, it } from 'bun:test'
import { useSearchEngine } from '@stacksjs/search-engine'
import { collectionName, TypesenseStreetIndex } from '../../app/Search/TypesenseStreetIndex'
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
      const pick = (f: Record<string, any>) => ({ name: f.name, type: f.type, index: f.index, optional: f.optional, facet: f.facet, infix: f.infix, stem: f.stem, locale: f.locale })
      expect({
        default_sorting_field: live.default_sorting_field,
        token_separators: live.token_separators,
        symbols_to_index: live.symbols_to_index,
        fields: live.fields.map(pick),
      }).toEqual(fixture)
      await adapter.drop('schema-snapshot')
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
