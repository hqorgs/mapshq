import type { SourceCredit } from '../../../app/Search/attribution'
import { describe, expect, it } from 'bun:test'
import { creditLine, groupByCountry } from '../../../app/Search/attribution'

const SOURCES: SourceCredit[] = [
  { slug: 'us-nad', name: 'National Address Database', country: 'US', licenseSpdx: 'CC0-1.0', attributionText: 'U.S. DOT National Address Database' },
  { slug: 'fr-ban', name: 'Base Adresse Nationale', country: 'FR', licenseSpdx: 'etalab-2.0', licenseUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/', attributionText: 'Base Adresse Nationale (BAN)' },
  { slug: 'fr-ban-2', name: 'Base Adresse Nationale', country: 'FR', attributionText: 'Base Adresse Nationale (BAN)' },
  { slug: 'de-nrw', name: 'Geobasis NRW', country: 'de', licenseName: 'Datenlizenz Deutschland Zero' },
]
const CREDITS = new Map(SOURCES.map(s => [s.slug, s]))

describe('attribution (#44)', () => {
  it('builds one sorted, de-duplicated credit line for the returned sources', () => {
    expect(creditLine(['fr-ban', 'us-nad', 'fr-ban-2', 'unknown'], CREDITS)).toBe('Base Adresse Nationale (BAN); U.S. DOT National Address Database')
    expect(creditLine(['de-nrw'], CREDITS)).toBe('Geobasis NRW')
    expect(creditLine([], CREDITS)).toBe('')
  })

  it('groups sources by country, filtered by countries and by the release', () => {
    const all = groupByCountry(SOURCES)
    expect(all.map(c => c.country)).toEqual(['DE', 'FR', 'US'])
    expect(all[1]!.sources[0]).toEqual({ slug: 'fr-ban', name: 'Base Adresse Nationale', license: 'etalab-2.0', licenseUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/', credit: 'Base Adresse Nationale (BAN)' })
    expect(groupByCountry(SOURCES, { countries: ['FR'] }).map(c => c.country)).toEqual(['FR'])
    expect(groupByCountry(SOURCES, { present: new Set(['us-nad']) })).toEqual([{ country: 'US', sources: [{ slug: 'us-nad', name: 'National Address Database', license: 'CC0-1.0', licenseUrl: null, credit: 'U.S. DOT National Address Database' }] }])
  })
})
