import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { retrieve } from '../../../app/Search/retrieve'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { assessDeliverability, verifyAddress } from '../../../app/Search/verify'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * The Dutch register keeps the `A` of `10A` and the `1` of `5-1` beside the
 * number, and the data has them as units. Typed as part of the number they
 * are that very address, and are written back the same way (#277).
 */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const street = (id: string, name: string, display: string, postcode: string, importance: number) => ({
    ...base, id, name, name_alt: [], locality: ['amsterdam'], region: [], postcodes: [postcode.toLowerCase()], country: 'NL', importance,
    location: { lat: 52.37, lng: 4.89 }, display: { street: display, locality: 'Amsterdam', postcode },
  })
  await index.createRelease('nl')
  await index.import('nl', [
    street('1', 'keizersgracht', 'Keizersgracht', '1015CN', 1),
    // More important, and without a 10A.
    street('2', 'nieuwe keizersgracht', 'Nieuwe Keizersgracht', '1018DR', 9),
  ])
  await index.activate('nl')
  const house = (houseNumber: string, unit: string | null, postcode: string) => ({ houseNumber, unit, postcode, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(52.37), lngE6: fromDegrees(4.89) })
  const blobs = new Map([
    ['1', encodeStreet([...['A', 'B', 'B-A', '1', '2'].map(unit => house('10', unit, '1015CN')), house('12', null, '1015CN')])],
    ['2', encodeStreet([house('10', null, '1018DR')])],
  ])
  deps = {
    index,
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'nl',
          streets: refs.map((r) => {
            const blob = blobs.get(String(r.id))
            if (!blob) return { id: String(r.id), found: false }
            const decoded = decodeStreet(blob, ['nl-register'])
            return { id: String(r.id), found: true, addresses: 1, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
          }),
        }
      },
    },
    attribution: sources => sources.join('; '),
  } as SuggestDeps
})

describe('a house number typed with its addition', () => {
  const top = async (q: string) => (await suggest({ q, params: { limit: 5, countries: ['NL'] } as never }, deps, CONFIG)).body.results[0]!

  it('is the address the register has, on the street that has it', async () => {
    for (const [typed, unit, line] of [['10a', 'A', '10A'], ['10 a', 'A', '10A'], ['10b-a', 'B-A', '10B-A'], ['10-1', '1', '10-1']] as const) {
      const result = await top(`keizersgracht ${typed} amsterdam`)
      expect(result.text).toBe(`Keizersgracht ${line}, 1015 CN Amsterdam`)
      expect(result.id).toBe(`mhq:address:1:10:${unit}`)
      expect(result.properties).toMatchObject({ house_number: '10', unit, confidence: 'rooftop' })
      // The line as shown finds the same address again.
      expect((await top(result.text)).id).toBe(result.id)
    }
  })

  it('stays an estimate when the register has no such addition', async () => {
    const result = await top('keizersgracht 10-9 amsterdam')
    expect(result.properties).toMatchObject({ house_number: '10-9', unit: null, confidence: 'interpolated' })
  })

  it('is retrieved by an id from before it was read as a unit', async () => {
    const { body } = await retrieve('mhq:address:1:10a', deps as never, { maxInterpolationGapMeters: 300 } as never)
    expect(body.results[0]!.text).toBe('Keizersgracht 10A, 1015 CN Amsterdam')
    expect(body.results[0]!.properties).toMatchObject({ house_number: '10', unit: 'A', confidence: 'rooftop' })
  })

  it('verifies as deliverable, with nothing corrected', async () => {
    for (const line of ['Keizersgracht 10a', 'Keizersgracht 10 A', 'Keizersgracht 10B-A', 'Keizersgracht 10-1']) {
      const input = { line, city: 'Amsterdam', postalCode: '1015 CN', country: 'NL' }
      const { result } = await verifyAddress(input, deps)
      expect([line, assessDeliverability(input, result)]).toEqual([line, { verdict: 'deliverable', corrected_fields: [], missing_components: [], unconfirmed_components: [] }] as never)
    }
    // 101 is not 10-1.
    const { result } = await verifyAddress({ line: 'Keizersgracht 101', city: 'Amsterdam', postalCode: '1015 CN', country: 'NL' }, deps)
    expect(result?.unit).toBeUndefined()
  })
})
