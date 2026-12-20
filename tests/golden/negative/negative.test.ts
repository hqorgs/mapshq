import type { SearchEngineDriver } from '@stacksjs/types'
import type { StreetDocument, StreetIndex } from '../../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { useSearchEngine } from '@stacksjs/search-engine'
import { streetId } from '../../../app/Data/StreetKey'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { suggest } from '../../../app/Search/suggest'
import { loadSynonymSets, mergeSynonymMap, phoneticKey, syncSynonyms } from '../../../app/Search/Synonyms'
import { collectionName, TypesenseStreetIndex } from '../../../app/Search/TypesenseStreetIndex'

const driver = useSearchEngine()
// Healthy and accepting our key: /health needs no key, /metrics does.
const typesenseReachable = (await driver.health({ timeoutMs: 1000 }).catch(() => ({ ok: false }))).ok
  && await driver.metrics().then(() => true, () => false)

describe('synonyms, abbreviations and negative golden set (#148)', () => {
  it('loads and validates every versioned per-language synonym set', () => {
    const sets = loadSynonymSets()
    expect(sets.length).toBeGreaterThanOrEqual(6)
    const langs = sets.map(s => s.language)
    expect(langs).toEqual(expect.arrayContaining(['de', 'en', 'es', 'fr', 'it', 'nl']))

    const merged = mergeSynonymMap(sets)
    expect(merged.en_saint).toEqual(['saint', 'st'])
    expect(merged.en_mount).toEqual(['mount', 'mt'])
    expect(merged.en_mlk).toEqual(['mlk', 'martin luther king'])
    expect(merged.de_sankt).toEqual(['sankt', 'st'])
    expect(merged.fr_sainte).toEqual(['sainte', 'ste'])
  })

  it('supports dry-run and applies synonym sets through SearchEngineDriver.updateSynonyms', async () => {
    const dry = await syncSynonyms({ collection: 'streets_2026_12', dryRun: true })
    expect(dry.dryRun).toBe(true)
    expect(dry.totalRules).toBeGreaterThan(30)

    let calledCollection = ''
    let calledRules: Record<string, string[]> = {}
    const fakeDriver = {
      updateSynonyms: async (collection: string, synonyms: Record<string, string[]>) => {
        calledCollection = collection
        calledRules = synonyms
      },
    } as unknown as SearchEngineDriver

    const live = await syncSynonyms({ collection: 'streets_2026_12', driver: fakeDriver })
    expect(live.dryRun).toBe(false)
    expect(calledCollection).toBe('streets_2026_12')
    expect(Object.keys(calledRules).length).toBe(live.totalRules)
    expect(calledRules.en_mount).toEqual(['mount', 'mt'])
  })

  it('computes deterministic phonetic keys for the documented experiment', () => {
    expect(phoneticKey('Smith')).toBe(phoneticKey('Smyth'))
    expect(phoneticKey('Fischer')).toBe(phoneticKey('Fisher'))
    expect(phoneticKey('Schmidt')).not.toBe(phoneticKey('Downing'))
  })

  it('negative golden set: unrelated queries must never return the guarded street', async () => {
    const index = new MemoryStreetIndex()
    await index.createRelease('neg-golden')
    await assertNegativeSet(index, 'neg-golden')
  })

  // Production's engine, when one answers (the local pantry/.bin/typesense-server
  // or the CI service): Typesense dropped words from the left and failed this (#224).
  it.skipIf(!typesenseReachable)('negative golden set on Typesense', async () => {
    const index = new TypesenseStreetIndex(driver)
    for (const existing of (await driver.metrics()).indexes ?? []) {
      if (existing.name === collectionName('neg-golden')) await driver.deleteIndex(existing.name)
    }
    await index.createRelease('neg-golden')
    try {
      await assertNegativeSet(index, 'neg-golden')
    }
    finally {
      await driver.deleteIndex(collectionName('neg-golden')).catch(() => {})
    }
  })
})

/** The guarded streets, and the unrelated queries that must never return them. */
async function assertNegativeSet(index: StreetIndex, release: string): Promise<void> {
  const docs: StreetDocument[] = [
    {
      id: streetId({ country: 'US', region: 'NY', locality: 'Albany', street: 'Mountain Avenue' }).toString(),
      kind: 'street',
      name: 'mountain ave',
      locality: ['albany'],
      country: 'US',
      location: { lat: 42.65, lng: -73.75 },
      importance: 500,
      display: { street: 'Mountain Avenue', locality: 'Albany', region: 'NY' },
      source: 'us-nad',
    },
    {
      id: streetId({ country: 'GB', region: '', locality: 'London', street: 'Point Street' }).toString(),
      kind: 'street',
      name: 'point st',
      locality: ['london'],
      country: 'GB',
      location: { lat: 51.50, lng: -0.12 },
      importance: 500,
      display: { street: 'Point Street', locality: 'London' },
      source: 'os-open-names',
    },
    {
      id: streetId({ country: 'DE', region: '', locality: 'Berlin', street: 'Kaiserstrasse' }).toString(),
      kind: 'street',
      name: 'kaiser str',
      locality: ['berlin'],
      country: 'DE',
      location: { lat: 52.52, lng: 13.40 },
      importance: 500,
      display: { street: 'Kaiserstraße', locality: 'Berlin' },
      source: 'overture-de',
    },
  ]
  await index.import(release, docs)
  await index.activate(release)

  const deps = { index, attribution: () => 'MapsHQ' }
  const cfg = { minLength: 2, deadlineMs: 5_000, candidatesPerHypothesis: 10, probeStreets: 5, maxInterpolationGapMeters: 300 }

  const negativeCases = [
    { q: 'Main Avenue Albany', country: 'US', forbiddenStreet: 'Mountain Avenue' },
    { q: 'Pine Street London', country: 'GB', forbiddenStreet: 'Point Street' },
    { q: 'Friedrichstrasse Berlin', country: 'DE', forbiddenStreet: 'Kaiserstraße' },
    { q: 'Fortress Road Albany', country: 'US', forbiddenStreet: 'Mountain Avenue' },
  ]
  for (const tc of negativeCases) {
    const res = await suggest({ q: tc.q, params: { countries: [tc.country], limit: 5 } }, deps, cfg)
    expect(res.body.results.some(r => r.properties?.street === tc.forbiddenStreet), tc.q).toBe(false)
  }
}
