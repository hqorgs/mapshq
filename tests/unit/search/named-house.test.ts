import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { profileFor } from '../../../app/Search/profiles'
import { formatAddress } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { retrieve } from '../../../app/Search/retrieve'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { assessDeliverability, verifyAddress } from '../../../app/Search/verify'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * Houses with a name and no number (#293): `Tohvri, Laeva küla`. The register
 * has the name as the house number of a village without streets.
 */

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps
let searches = 0

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const street = (id: string, country: string, name: string, locality: string[], region: string, display: { street: string, locality: string, postcode?: string }, importance = 1) => ({
    ...base, id, country, name, name_alt: [], locality, region: [region], postcodes: display.postcode ? [display.postcode.toLowerCase()] : [], importance,
    location: { lat: 58.4, lng: 26.6 }, display,
  })
  await index.createRelease('named')
  await index.import('named', [
    street('1', 'EE', 'laeva kula', ['laeva kula', 'tartu vald'], 'tartu maakond', { street: 'Laeva küla', locality: 'Laeva küla' }),
    street('2', 'EE', 'masti tee', ['laeva kula', 'tartu vald'], 'tartu maakond', { street: 'Masti tee', locality: 'Laeva küla' }, 50),
    street('3', 'EE', 'maksa kula', ['maksa kula', 'kastre vald'], 'tartu maakond', { street: 'Mäksa küla', locality: 'Mäksa küla' }),
    street('4', 'EE', 'ulase vaikekoht', ['kulitse alevik', 'kambja vald'], 'tartu maakond', { street: 'Ülase väikekoht', locality: 'Külitse alevik' }),
    street('5', 'LV', 'stopinu pag', ['stopinu pag'], 'ropazu nov', { street: 'Stopiņu pag.', locality: 'Stopiņu pag.', postcode: 'LV-2130' }),
    // More streets of the parish than are looked up, each with its name as the region.
    ...Array.from({ length: 30 }, (_, i) => street(`6${i}`, 'LV', `ozolu ${i} iela`, ['ulbroka'], 'stopinu pag', { street: `Ozolu ${i} iela`, locality: 'Ulbroka', postcode: 'LV-2130' }, 60)),
    // Another village of one name, in another parish.
    street('7', 'EE', 'laeva kula', ['laeva kula', 'kastre vald'], 'voru maakond', { street: 'Laeva küla', locality: 'Laeva küla' }, 90),
    street('6', 'LV', 'ezermalas iela', ['ulbroka', 'stopinu pag'], 'ropazu nov', { street: 'Ezermalas iela', locality: 'Ulbroka', postcode: 'LV-2130' }, 50),
  ])
  await index.activate('named')
  const blob = (...numbers: string[]) => encodeStreet(numbers.map((houseNumber, i) => ({ houseNumber, unit: null, postcode: null, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(58.4) + i * 100, lngE6: fromDegrees(26.6) })))
  const blobs = new Map([
    ['1', blob('Tohvri', 'Vana Tohvri', 'Kalda 2', 'Sepa')],
    ['2', blob('1', '2')],
    ['3', blob('Tohvri')],
    ['4', blob('5', 'Kivi')],
    ['5', blob('Ezermalas', 'Vecstārasti')],
    ['6', blob('1', '3')],
    ['7', blob('Lepiku', 'Sepa')],
  ])
  deps = {
    index: Object.assign(Object.create(index), { search: (list: unknown[], options: never) => { searches += list.length; return index.search(list as never, options) } }),
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'named',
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

const ask = async (q: string, country = 'EE', params: Record<string, unknown> = {}) => (await suggest({ q, params: { limit: 5, countries: [country], ...params } as never }, deps, CONFIG)).body.results

describe('a house with a name', () => {
  it('is found by its name and its village, in either order', async () => {
    for (const q of ['Tohvri, Laeva küla', 'tohvri laeva küla', 'laeva küla tohvri', 'Laeva küla, Tohvri', 'Tohvri, Laeva küla, Tartu vald, Tartu maakond', 'tohvri, laeva']) {
      const [first] = await ask(q)
      expect([q, first?.id, first?.text]).toEqual([q, 'mhq:address:1:Tohvri', 'Tohvri, Laeva küla'])
    }
    expect((await ask('Vana Tohvri, Laeva küla'))[0]!.id).toBe('mhq:address:1:Vana%20Tohvri')
    // Two villages of one name: the one that has the house, or the one in the municipality typed.
    expect((await ask('Lepiku, Laeva küla'))[0]!.id).toBe('mhq:address:7:Lepiku')
    expect((await ask('Sepa, Laeva küla, Tartu vald'))[0]!.id).toBe('mhq:address:1:Sepa')
    expect((await ask('Sepa, Laeva küla, Kastre vald'))[0]!.id).toBe('mhq:address:7:Sepa')
    expect((await ask('Tohvri, 60608 Laeva küla'))[0]!.id).toBe('mhq:address:1:Tohvri')
    expect((await ask('Kalda 2, Laeva küla'))[0]!.text).toBe('Kalda 2, Laeva küla')
  })

  it('is found by its parish in Latvia, without its accents', async () => {
    for (const q of ['Ezermalas, Stopiņu pag.', 'Stopiņu pag. Ezermalas', 'ezermalas stopinu pag', 'Ezermalas, Stopiņu pag., LV-2130'])
      expect([q, (await ask(q, 'LV'))[0]?.text]).toEqual([q, 'Ezermalas, Stopiņu pag., LV-2130'])
    expect((await ask('vecstarasti stopinu pag', 'LV'))[0]!.text).toBe('Vecstārasti, Stopiņu pag., LV-2130')
  })

  it('may be in a small place of a village', async () => {
    expect((await ask('Ülase väikekoht 5, Külitse alevik'))[0]!.text).toBe('Ülase väikekoht 5, Külitse alevik')
    expect((await ask('Kivi, Ülase väikekoht, Külitse alevik'))[0]!.text).toBe('Kivi, Ülase väikekoht, Külitse alevik')
  })

  it('is no answer in a village that has no such house, or when addresses are not asked for', async () => {
    expect((await ask('Kuusiku, Laeva küla')).some(r => r.properties.house_number)).toBe(false)
    expect((await ask('Tohvri, Laeva küla', 'EE', { types: ['street'] })).some(r => r.properties.house_number)).toBe(false)
  })

  it('is not looked for when a street is named, or in a country without such houses', async () => {
    const count = async (q: string, country: string) => { searches = 0; await ask(q, country); return searches }
    expect(await count('Masti tee, Laeva küla', 'EE')).toBe(1)
    expect(await count('Tohvri, Laeva küla', 'EE')).toBeGreaterThan(1)
    expect((await ask('Masti tee 2, Laeva küla'))[0]!.text).toBe('Masti tee 2, Laeva küla')
  })

  it('is retrieved by its id', async () => {
    const { body } = await retrieve('mhq:address:1:Tohvri', deps as never, { maxInterpolationGapMeters: 300 } as never)
    expect(body.results[0]!.text).toBe('Tohvri, Laeva küla')
  })

  it('verifies as deliverable, and another name does not', async () => {
    const check = async (line: string, city: string, postalCode: string, country: string) => {
      const input = { line, city, postalCode, country }
      const { result } = await verifyAddress(input, deps)
      return { ...assessDeliverability(input, result), line: result?.line }
    }
    const fine = { verdict: 'deliverable', corrected_fields: [], missing_components: [], unconfirmed_components: [] }
    expect(await check('Tohvri', 'Laeva küla', '', 'EE')).toEqual({ ...fine, line: 'Tohvri' } as never)
    expect(await check('Ezermalas', 'Stopiņu pag.', 'LV-2130', 'LV')).toEqual({ ...fine, line: 'Ezermalas' } as never)
    expect((await check('Kuusiku', 'Laeva küla', '', 'EE')).verdict).not.toBe('deliverable')
  })

  it('is written name first only where houses have names', () => {
    expect(formatAddress({ number: 'Tohvri', street: 'Laeva küla', city: 'Laeva küla', postcode: '60608' }, profileFor('EE')!)).toBe('Tohvri, 60608 Laeva küla')
    expect(formatAddress({ number: '5', street: 'Laeva küla', city: 'Laeva küla' }, profileFor('EE')!)).toBe('Laeva küla 5, Laeva küla')
    expect(formatAddress({ number: 'A', street: 'Pikk tänav', city: 'Tallinn' }, profileFor('EE')!)).toBe('Pikk tänav A, Tallinn')
    expect(formatAddress({ number: 'Obj', street: 'Seestraße', city: 'Wien' }, profileFor('AT')!)).toBe('Seestraße Obj, Wien')
  })
})
