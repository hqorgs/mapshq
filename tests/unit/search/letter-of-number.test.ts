import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { BigTowns } from '../../../app/Search/BigTowns'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * A letter beside a house number is the number's or the street's (#422). Half
 * of Europe writes `616 S` for house 616s, and read that way an American query
 * finds South Buffalo Street too.
 */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
/** Large towns elsewhere with the name of an American one. */
const base = sampleDocuments().find(d => d.kind === 'street')!
const towns = new BigTowns(([['warszawa', ['warsaw'], 'PL'], ['berlin', [], 'DE'], ['bremen', [], 'DE'], ['milano', ['milan'], 'IT']] as const)
  .map(([name, alt, country], i) => ({ ...base, id: `9${i}`, kind: 'place' as const, name, name_alt: [...alt], locality: [], region: [], postcodes: [], country })))
let deps: SuggestDeps

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const street = (id: string, country: string, name: string, alt: string[], display: string, town: string, postcode: string) => ({
    ...base, id, name, name_alt: alt, locality: [town.toLowerCase()], region: [], postcodes: [postcode.toLowerCase()], country, importance: 1,
    location: { lat: 45, lng: 15 }, display: { street: display, locality: town, postcode },
  })
  await index.createRelease('letters')
  await index.import('letters', [
    street('5', 'US', 'north buffalo st', ['n buffalo st'], 'North Buffalo Street', 'Warsaw', '46580'),
    street('1', 'US', 'south buffalo st', ['s buffalo st'], 'South Buffalo Street', 'Warsaw', '46580'),
    street('2', 'HR', 'branimirova obala', [], 'Branimirova Obala', 'Podgora', '21327'),
    street('3', 'DE', 'lindenweg', ['linden weg'], 'Lindenweg', 'Musterdorf', '01917'),
    street('4', 'CA', 'north church st', ['n church st'], 'North Church Street', 'Paris', 'N3L1A1'),
  ])
  await index.activate('letters')
  const house = (houseNumber: string, postcode: string) => ({ houseNumber, unit: null, postcode, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(45), lngE6: fromDegrees(15) })
  const blobs = new Map([
    ['1', encodeStreet([house('616', '46580')])],
    ['5', encodeStreet([house('616', '46580')])],
    ['2', encodeStreet([house('111', '21327'), house('111A', '21327')])],
    ['3', encodeStreet([house('12', '01917'), house('12s', '01917')])],
    ['4', encodeStreet([house('100', 'N3L1A1')])],
  ])
  deps = {
    index,
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'letters',
          streets: refs.map((r) => {
            const blob = blobs.get(String(r.id))
            if (!blob) return { id: String(r.id), found: false }
            const decoded = decodeStreet(blob, ['register'])
            return { id: String(r.id), found: true, addresses: 1, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
          }),
        }
      },
    },
    attribution: () => '',
    towns,
  } as SuggestDeps
})

describe('a letter beside a house number', () => {
  const answer = async (q: string, params: object = {}) => (await suggest({ q, params: { limit: 5, ...params } as never }, deps, CONFIG)).body.results[0]!.properties as { housenumber?: string, confidence?: string, street?: string }
  const top = async (q: string, params: object = {}) => {
    const { housenumber, confidence } = await answer(q, params)
    return [housenumber, confidence]
  }

  it('is the direction of an American or Canadian street, from wherever it is asked', async () => {
    for (const biasCountry of [undefined, 'US', 'DE', 'HR', 'FR']) {
      expect(await top('616 S Buffalo St, 46580 Warsaw, IN', { biasCountry })).toEqual(['616', 'rooftop'])
      expect(await top('100 N Church St, Paris', { biasCountry })).toEqual(['100', 'rooftop'])
    }
  })

  it('follows the state named after the town, not a large town of that name elsewhere', async () => {
    for (const biasCountry of [undefined, 'DE'])
      expect((await answer('616 S Buffalo St, 46580 Warsaw, IN', { biasCountry })).street).toBe('South Buffalo Street')
    const read = (q: string) => buildHypotheses(q, { towns }).map(h => [h.country, h.houseNumber?.number, h.houseNumber?.suffix])
    expect(read('202 W Main St, 46580 Warsaw, IN')).toEqual([['US', '202', '']])
    expect(read('100 N Church St, 42325 Bremen, KY')).toEqual([['US', '100', '']])
    expect(read('2665 S Moorland Rd, 53151 New Berlin, WI')).toEqual([['US', '2665', '']])
    // Those letters are the country's or a province's here.
    expect(read('Invalidenstr. 43, 10115 Berlin, DE')[0]![0]).toBe('DE')
    expect(read('Via Torino 2, 20123 Milano, MI')[0]![0]).toBe('IT')
  })

  it('stays with the number where the street has it', async () => {
    expect(await top('12 s Lindenweg, Musterdorf', { biasCountry: 'DE' })).toEqual(['12s', 'rooftop'])
    expect(await top('Lindenweg 12 s, Musterdorf', { biasCountry: 'DE' })).toEqual(['12s', 'rooftop'])
  })

  it('is the number\'s when a hyphen ties it to it', async () => {
    for (const biasCountry of [undefined, 'US', 'HR'])
      expect(await top('Branimirova Obala 111-A, 21327 Podgora', { biasCountry })).toEqual(['111A', 'rooftop'])
    expect(buildHypotheses('111-D Main St, Austin')[0]!.houseNumber).toEqual({ number: '111', suffix: 'd' })
  })

  it('stays in the name of a numbered road', () => {
    for (const [q, text] of [['Highway 71-B, Fayetteville', 'hwy 71 b fayetteville'], ['County Road 12-A, Boulder', 'county rd 12 a boulder']] as const)
      expect(buildHypotheses(q)[0]).toMatchObject({ search: { text } })
  })
})
