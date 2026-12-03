import type { SourceCredit } from '../../../app/Search/attribution'
import { describe, expect, it } from 'bun:test'
import { creditLine, fillCredit, groupByCountry } from '../../../app/Search/attribution'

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

  it('fills credit-line dates from the release, and never shows a raw placeholder (#44)', () => {
    const text = 'BAN, last updated {updated}, fetched {downloaded}, © {year}'
    expect(fillCredit(text, { version: '2026-11-18.0', updated: '2026-11-02T12:57:42.618Z', downloaded: '2026-12-03' }))
      .toBe('BAN, last updated 2026-11-02, fetched 2026-12-03, © 2026')
    expect(fillCredit(text, { version: '2026-11-18.0' })).toBe('BAN, last updated 2026-11-18, fetched 2026-11-18, © 2026')
    expect(fillCredit(text)).toBe('BAN, last updated n.d., fetched n.d., © n.d.')
    const dated = new Map([['fr-ban', { updated: '2026-11-02' }]])
    const credits = new Map([['fr-ban', { slug: 'fr-ban', name: 'BAN', country: 'FR', attributionText: 'BAN {updated}' }]])
    expect(creditLine(['fr-ban'], credits, dated)).toBe('BAN 2026-11-02')
    expect(groupByCountry(credits.values(), { dates: dated })[0]!.sources[0]!.credit).toBe('BAN 2026-11-02')
  })
})
