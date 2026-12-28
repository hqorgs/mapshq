import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * A house typed with a street in a village whose houses have none (#403):
 * `Hlavná 149, Tešedíkovo` is Tešedíkovo 149 in Slovakia's register.
 */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps
let searches = 0

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const record = (id: string, street: string, town: string, postcode: string, kind: 'street' | 'place' = 'street') => ({
    ...base, id, kind, country: 'SK', name: foldText(street), name_alt: [], locality: [foldText(town)], region: ['nitriansky kraj'], postcodes: kind === 'place' ? [] : [postcode.replace(' ', '')], importance: 10,
    location: { lat: 48.1, lng: 17.8 }, display: kind === 'place' ? { locality: town } : { street, locality: town, postcode },
  })
  await index.createRelease('villages')
  await index.import('villages', [
    record('1', 'Tešedíkovo', 'Tešedíkovo', '925 82'), record('2', 'Tešedíkovo', 'Tešedíkovo', '', 'place'),
    // No record of the place itself, and the street typed is in other towns.
    record('3', 'Matúškovo', 'Matúškovo', '925 01'), record('4', 'Hlavná', 'Rabča', '029 44'),
    record('5', 'Dolná Streda', 'Dolná Streda', '925 63'), record('6', 'Školská', 'Dolná Streda', '925 63'),
    record('7', 'Rabča', 'Rabča', '029 44'),
  ])
  await index.activate('villages')
  const blob = (...numbers: string[]) => encodeStreet(numbers.map((houseNumber, i) => ({ houseNumber, unit: null, postcode: null, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(48.1) + i * 100, lngE6: fromDegrees(17.8) })))
  const blobs = new Map([['1', blob('148', '149')], ['3', blob('92')], ['4', blob('5', '92', '149')], ['5', blob('311')], ['6', blob('4')], ['7', blob('5', '92')]])
  deps = {
    index: Object.assign(Object.create(index), { search: (list: unknown[], options: never) => { searches += 1; return index.search(list as never, options) } }),
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'villages',
          streets: refs.map((r) => {
            const found = blobs.get(String(r.id))
            if (!found) return { id: String(r.id), found: false }
            const decoded = decodeStreet(found, ['register'])
            return { id: String(r.id), found: true, addresses: decoded.entries.length, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
          }),
        }
      },
    },
    attribution: sources => sources.join('; '),
  } as SuggestDeps
})

const ask = async (q: string, params: Record<string, unknown> = {}) => (await suggest({ q, params: { limit: 5, countries: ['SK'], ...params } as never }, deps, CONFIG)).body.results

describe('a house typed with a street its village does not have (#403)', () => {
  it('is the house of that number in the village', async () => {
    for (const q of ['Hlavná 149, Tešedíkovo', 'hlavna 149 tesedikovo', 'Hlavná 149, 925 82 Tešedíkovo'])
      expect([q, (await ask(q))[0]?.text]).toEqual([q, 'Tešedíkovo 149, 925 82 Tešedíkovo'])
    expect((await ask('Kostolné námestie 311, Dolná Streda'))[0]!.text).toBe('Dolná Streda 311, 925 63 Dolná Streda')
  })

  it('goes before the street and number of another town, which is not shown', async () => {
    expect((await ask('Hlavná 92, Matúškovo')).map(r => r.text)).toEqual(['Matúškovo 92, 925 01 Matúškovo'])
  })

  it('is no answer where the village has no such house, or has the street', async () => {
    expect((await ask('Hlavná 777, Tešedíkovo')).some(r => r.properties.house_number)).toBe(false)
    expect((await ask('Školská 4, Dolná Streda'))[0]!.text).toBe('Školská 4, 925 63 Dolná Streda')
    expect((await ask('Hlavná 5, Rabča'))[0]!.text).toBe('Hlavná 5, 029 44 Rabča')
  })

  it('is not looked for without a number, for a street that is found, or when only streets are wanted', async () => {
    const count = async (q: string, params = {}) => { searches = 0; await ask(q, params); return searches }
    expect(await count('Hlavná 5, Rabča')).toBe(1)
    expect((await ask('Hlavná 149, Tešedíkovo', { types: ['street', 'place'] })).some(r => r.properties.house_number)).toBe(false)
    expect((await ask('Hlavná, Tešedíkovo')).some(r => r.properties.house_number)).toBe(false)
  })
})
