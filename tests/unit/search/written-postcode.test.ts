import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * Addresses as a business writes them, asked without a country (#367): the
 * way the postcode is written tells where they are. Some countries write
 * theirs alike, and those are searched together.
 */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const document = (kind: string, id: string, country: string, name: string, town: string, folded: string, postcode: string, street: string, importance = 1) => ({
    ...base, id, kind: kind as 'street', country, name, name_alt: [], locality: [folded], region: [], postcodes: [postcode.replace(' ', '')], importance,
    location: { lat: 48.6, lng: 21.3 }, display: { ...(kind === 'street' ? { street } : {}), locality: town, postcode },
  })
  await index.createRelease('written')
  await index.import('written', [
    document('street', '1', 'SK', 'hlavna', 'Galanta', 'galanta', '924 01', 'Hlavná'),
    document('postcode', '2', 'SK', '92401', 'Galanta', 'galanta', '924 01', '', 80),
    document('place', '3', 'SK', 'galanta', 'Galanta', 'galanta', '924 01', '', 90),
    // A village without street names: its name is its only street.
    document('street', '4', 'SK', 'kechnec', 'Kechnec', 'kechnec', '044 58', 'Kechnec'),
    document('postcode', '5', 'SK', '04458', 'Kechnec', 'kechnec', '044 58', '', 80),
    document('place', '6', 'SK', 'kechnec', 'Kechnec', 'kechnec', '044 58', '', 90),
    document('street', '7', 'CZ', 'bublava', 'Bublava', 'bublava', '358 01', 'Bublava'),
    document('postcode', '8', 'CZ', '35801', 'Bublava', 'bublava', '358 01', '', 80),
    // The same digits are a postcode of Sweden and of Greece too.
    document('postcode', '9', 'SE', '35801', 'Växjö', 'vaxjo', '358 01', '', 95),
    document('postcode', '10', 'GR', '35801', 'Lamía', 'lamia', '358 01', '', 95),
    document('street', '11', 'US', 'hlavna st', 'Galanta', 'galanta', '92401', 'Hlavna Street', 99),
  ])
  await index.activate('written')
  const blob = (country: string, ...numbers: string[]) => encodeStreet(numbers.map((houseNumber, i) => ({ houseNumber, unit: null, postcode: null, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(48.6) + i * 100, lngE6: fromDegrees(21.3) })), { registryNumbers: ['CZ', 'SK'].includes(country) })
  const blobs = new Map([['1', blob('SK', '951/21', '952/23')], ['4', blob('SK', '256', '257')], ['7', blob('CZ', '716', '717')], ['11', blob('US', '1')]])
  deps = {
    index,
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'written',
          streets: refs.map((r) => {
            const found = blobs.get(String(r.id))
            if (!found) return { id: String(r.id), found: false }
            const decoded = decodeStreet(found, ['register'])
            return { id: String(r.id), found: true, addresses: 1, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
          }),
        }
      },
    },
    attribution: sources => sources.join('; '),
  } as SuggestDeps
})

const first = async (q: string, countries?: string[]) => (await suggest({ q, params: { limit: 5, ...(countries ? { countries } : {}) } as never }, deps, CONFIG)).body.results[0]?.text

describe('an address without its country (#367)', () => {
  it('is found by the form of its postcode, on a street without a type and in a village without streets', async () => {
    const written = {
      'Hlavná 951/21, 924 01 Galanta': 'Hlavná 951/21, 924 01 Galanta',
      'Hlavná 951/21 924 01 Galanta': 'Hlavná 951/21, 924 01 Galanta',
      'Kechnec 257, 044 58 Kechnec': 'Kechnec 257, 044 58 Kechnec',
      'Bublava 716, 358 01 Bublava': 'Bublava 716, 358 01 Bublava',
    }
    for (const [q, answer] of Object.entries(written))
      expect([q, await first(q)]).toEqual([q, expect.stringContaining(answer)])
  })

  it('is found the same with its country, and never in another one asked for', async () => {
    expect(await first('Kechnec 257, 044 58 Kechnec', ['SK'])).toContain('Kechnec 257, 044 58 Kechnec')
    expect(await first('Hlavná 951/21, 924 01 Galanta', ['US']) ?? '').not.toContain('951/21, 924 01')
  })
})
