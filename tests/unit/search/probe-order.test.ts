import type { StreetHit } from '../../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * Which streets have the typed house number looked up in Tier 2 (production,
 * "1600 pennsylvania ave washington"): the engine cuts its text match into
 * bands by rank, so the street matching every word came back 10th and 13th,
 * below the five streets probed, and its 1600 was never found.
 */
describe('the streets probed for a house number', () => {
  const DC = '9200'
  const template = sampleDocuments().find(d => d.country === 'US')!
  const street = (id: string, name: string, locality: string, importance: number): StreetHit => ({
    document: { ...template, id, name, name_alt: [], locality: [locality.toLowerCase()], region: [], postcodes: [], importance, kind: 'street', display: { ...template.display, street: name, locality } } as StreetHit['document'],
    textScore: 1,
    typos: 0,
  })

  it('are the ones the ranking puts first, not the engine\'s first', async () => {
    // Ten Pennsylvania Avenues in places listing Washington, as the engine ordered them; DC's last.
    const hits = [
      ...Array.from({ length: 10 }, (_, i) => street(String(9100 + i), 'pennsylvania ave', i % 2 ? 'Fort Washington' : 'Springfield Township', 700000 - i)),
      street(DC, 'pennsylvania ave nw', 'Washington', 882283),
    ]
    const probed: string[] = []
    const index = { search: async (hypotheses: unknown[]) => hypotheses.map(() => hits), get: async () => [] }
    const store = {
      lookupStreets: async (refs: Array<{ id: string }>) => {
        probed.push(...refs.map(r => r.id))
        return { status: 'unavailable' as const, reason: 'closed' as const }
      },
    }
    await suggest({ q: '1600 pennsylvania ave washington', params: { limit: 5 } }, { index, store, attribution: () => '' } as never, { ...DEFAULT_SUGGEST_CONFIG, probeStreets: 3, deadlineMs: 2000 })
    expect(probed).toContain(DC)
    expect(probed.length).toBeLessThanOrEqual(3)
  })

  it('are those of the town also where it is typed in another language (#431)', async () => {
    const italian = sampleDocuments().find(d => d.country === 'IT') ?? template
    const via = (id: string, locality: string, listed: string[], importance: number): StreetHit => {
      const { document, ...rest } = street(id, 'via roma', locality, importance)
      return { ...rest, document: { ...document, ...{ country: 'IT', display: { ...italian.display, street: 'Via Roma', locality } }, locality: listed } }
    }
    const FLORENCE = '9500'
    // The villages of its province list Florence as well.
    const hits = [...Array.from({ length: 6 }, (_, i) => via(String(9400 + i), `Borgo ${i}`, [`borgo ${i}`, 'firenze'], 700000 - i)), via(FLORENCE, 'Firenze', ['firenze'], 600000)]
    const probed: string[] = []
    const index = { search: async (asked: Array<{ text: string }>) => asked.map(({ text }) => text.includes('firenze') ? hits : []), get: async () => [] }
    const store = {
      lookupStreets: async (refs: Array<{ id: string }>) => {
        probed.push(...refs.map(r => r.id))
        return { status: 'unavailable' as const, reason: 'closed' as const }
      },
    }
    for (const q of ['via roma 1 firenze', 'via roma 1 florence', 'via roma 1 florence italy']) {
      probed.length = 0
      await suggest({ q, params: { limit: 5, countries: ['IT'] } }, { index, store, attribution: () => '' } as never, { ...DEFAULT_SUGGEST_CONFIG, probeStreets: 3, deadlineMs: 2000 })
      expect([q, probed[0]]).toEqual([q, FLORENCE])
    }
  })
})
