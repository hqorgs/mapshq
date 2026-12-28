import type { SuggestDeps } from '../../../app/Search/suggest'
import { beforeAll, describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { buildHypotheses } from '../../../app/Search/Query/hypotheses'
import { suggest } from '../../../app/Search/suggest'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { assessDeliverability, verifyAddress } from '../../../app/Search/verify'
import { sampleDocuments } from '../../fixtures/sample'

/**
 * House numbers with a part of their own (#292): Switzerland's `4.1`, Latvia's
 * `2 k-1`, Spain's `s/n`. Their last part was once taken for the number.
 */

const read = (country: string, q: string) => {
  const h = buildHypotheses(q, { countries: [country] })[0]!
  return [h.search.text, h.houseNumber ? h.houseNumber.number + h.houseNumber.suffix : null, h.unit?.value ?? null]
}

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
let deps: SuggestDeps

beforeAll(async () => {
  const index = new MemoryStreetIndex()
  const base = sampleDocuments().find(d => d.kind === 'street')!
  const street = (id: string, country: string, name: string, display: string, city: string, folded: string, postcode: string) => ({
    ...base, id, country, name, name_alt: [], locality: [folded], region: [], postcodes: [postcode.toLowerCase()], importance: 1,
    location: { lat: 46.5, lng: 6.6 }, display: { street: display, locality: city, postcode },
  })
  await index.createRelease('parts')
  await index.import('parts', [
    street('1', 'CH', 'ch du stade', 'Chemin du Stade', 'Lausanne', 'lausanne', '1007'),
    street('2', 'LV', 'enkura iela', 'Enkura iela', 'Rīga', 'riga', 'LV-1048'),
    street('3', 'ES', 'calle inazares', 'Calle Inazares', 'Murcia', 'murcia', '30120'),
    street('10', 'MX', 'calle santo nino', 'Calle Santo Niño', 'El Salto', 'el salto', '45694'),
    street('8', 'ES', 'calle bailen', 'Calle Bailen', 'Madrid', 'madrid', '28013'),
    street('9', 'ES', 'calle sanchez madrid', 'Calle Sanchez Madrid', 'Bailén', 'bailen', '23710'),
    street('5', 'MX', 'calle andador 105 a', 'Calle Andador 105-A', 'Iztacalco', 'iztacalco', '08700'),
    street('6', 'AT', 'blumen weg', 'Blumenweg', 'Feldkirchen', 'feldkirchen', '8073'),
    street('7', 'RS', 'dunavska', 'Dunavska', 'Beograd', 'beograd', '11000'),
    street('4', 'CA', 'king st', 'King St', 'Toronto', 'toronto', 'M5V1J2'),
  ])
  await index.activate('parts')
  const blob = (postcode: string, ...numbers: string[]) => encodeStreet(numbers.map((houseNumber, i) => ({ houseNumber, unit: null, postcode, placement: 'rooftop' as const, sourceId: 0, latE6: fromDegrees(46.5) + i * 100, lngE6: fromDegrees(6.6) })))
  const blobs = new Map([
    ['1', blob('1007', '1', '4', '4.1', '41')],
    ['2', blob('LV-1048', '1', '2', '2 k-1', '2 k-12', '5')],
    ['3', blob('30120', 'S-N', '1')],
    ['10', blob('45694', '1', 'SN')],
    ['8', blob('28013', '1', '3')],
    ['9', blob('23710', 'S-N', '1')],
    ['5', blob('08700', 'MZ 5 LOTE 9', 'MZA 7 LOTE 15', 'LOTE 3', '9')],
    ['6', blob('8073', '2 - 8', '8', '2')],
    ['7', blob('11000', '2', '2D', '2Đ', '4Đ', '6D', '24\u0410', '8C', '8Ć')],
    ['4', blob('M5V 1J2', '624', '624.0 A', '345.0 1/2')],
  ])
  deps = {
    index,
    store: {
      async lookupStreets(refs) {
        return {
          status: 'ok',
          release: 'parts',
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

const top = async (q: string, country: string) => (await suggest({ q, params: { limit: 5, countries: [country] } as never }, deps, CONFIG)).body.results[0]!

describe('a house number with a part of its own', () => {
  it('is apart from the name it is written to (#440)', () => {
    expect(read('RS', 'Trg Kralja Milana2 Niš')).toEqual(['trg kralja milana nis', '2', null])
    expect(read('DE', 'Hauptstraße5a 50667 Köln')).toEqual(['haupt str 50667 koln', '5a', null])
    expect(read('BG', 'Гурко5 София')).toEqual(['gurko sofija', '5', null])
    // Words with numbers of their own, and a street beside its house number.
    for (const [country, q] of [['MX', 'calle5 merida'], ['MX', 'avenida hidalgo sector5 monterrey'], ['IT', 'strada statale16 bari'], ['US', 'main5 st boston']] as const)
      expect([q, read(country, q)[1]]).toEqual([q, null])
    expect(read('DE', 'Hof3 Hauptstraße 7 Köln')[1]).toBe('7')
  })

  it('has a point in Switzerland', () => {
    expect(read('CH', 'chemin du stade 4.1 lausanne')).toEqual(['ch du stade lausanne', '4.1', null])
    expect(read('CH', 'Route de Berne 4927a.99, 1010 Lausanne')[1]).toBe('4927a.99')
    // Only there.
    expect(read('AT', 'hauptstrasse 4.1 wien')[1]).not.toBe('4.1')
  })

  it('has a building in Latvia, and may have a flat after it', () => {
    for (const q of ['Enkura iela 2 k-1, Rīga', 'enkura iela 2 k1 riga', 'enkura iela 2 k 1 riga', 'enkura iela 2k-1 riga', 'enkura iela 2 korpuss 1 riga'])
      expect(read('LV', q)).toEqual(['enkura iela riga', '2 k-1', null])
    expect(read('LV', 'enkura iela 9a k-9 riga')[1]).toBe('9a k-9')
    for (const q of ['Enkura iela 2 k-1-5, Rīga', 'Enkura iela 2 k-1 - 5, Rīga'])
      expect(read('LV', q)).toEqual(['enkura iela riga', '2 k-1', '5'])
    // Without a number after it, `k` is a letter of the house.
    expect(read('LV', 'enkura iela 2 riga')[1]).toBe('2')
  })

  it('is no number in Spain', () => {
    for (const q of ['calle inazares s/n murcia', 'Calle Inazares S-N, Murcia', 'calle inazares s/n. murcia', 'calle inazares sn murcia', 'calle inazares sin número murcia'])
      expect(read('ES', q)).toEqual(['calle inazares murcia', 's-n', null])
    // Mexico and Portugal write it too, and a block and lot after it is the number.
    for (const q of ['Calle Santo Niño SN, 45694 El Salto', 'Calle Santo Niño S/N, 45694 El Salto', 'calle santo niño sin número 45694 el salto'])
      expect(read('MX', q)).toEqual(['calle santo nino 45694 el salto', 's-n', null])
    expect(read('MX', 'calle andador sn mz 5 lote 9 iztacalco')[1]).toBe('mz 5 lote 9')
    for (const q of ['Rua da Escola S/N, Silves', 'rua da escola sem número silves'])
      expect(read('PT', q)[1]).toBe('s-n')
    // South and North elsewhere.
    expect(read('US', '100 s n st')[1]).toBe('100')
  })
})

describe('a block and lot, and a range (#294)', () => {
  it('is one number in Mexico, however it is shortened', () => {
    for (const q of ['Calle Andador Mz 5 Lote 9, Iztacalco', 'calle andador mza 5 lt 9 iztacalco', 'calle andador manzana 5 lote 9 iztacalco', 'calle andador mz5 lt9 iztacalco', 'Calle Andador Mz. 5, Lt. 9, Iztacalco'])
      expect(read('MX', q)).toEqual(['calle andador iztacalco', 'mz 5 lote 9', null])
    expect(read('MX', 'calle manzana 5 iztacalco')[1]).toBe('5')
  })

  it('reads two numbers with a spaced hyphen or a dash as a range, not a number and a postcode', () => {
    for (const q of ['Blumenweg 2 - 8, 8073 Feldkirchen', 'blumenweg 2\u20138 8073 feldkirchen', 'blumenweg 2 \u2013 8 8073 feldkirchen'])
      expect(read('AT', q)[1]).toBe('2-8')
    expect(read('AT', 'Hauptstrasse 5 - 1010 Wien')[1]).toBe('5')
    expect(read('AT', 'Hauptstrasse 8 - 2 Wien')[1]).not.toBe('8-2')
  })
})

describe('the address of such a number', () => {
  it('is the one the register has, and its line finds it again', async () => {
    for (const [q, country, id, line] of [
      ['chemin du stade 4.1 lausanne', 'CH', '1:4.1', 'Chemin du Stade 4.1, 1007 Lausanne'],
      ['enkura iela 2 k-1 riga', 'LV', '2:2%20k-1', 'Enkura iela 2 k-1, Rīga, LV-1048'],
      ['calle inazares s/n murcia', 'ES', '3:S-N', 'Calle Inazares s/n, 30120 Murcia'],
      ['calle santo niño s/n el salto', 'MX', '10:SN', undefined],
      ['Calle Santo Niño SN, 45694 El Salto', 'MX', '10:SN', undefined],
      ['calle andador 105-a mz 5 lt 9 iztacalco', 'MX', '5:MZ%205%20LOTE%209', undefined],
      ['calle andador 105-a mz 7 lote 15 iztacalco', 'MX', '5:MZA%207%20LOTE%2015', undefined],
      ['blumenweg 2 - 8 feldkirchen', 'AT', '6:2%20-%208', 'Blumenweg 2 - 8, 8073 Feldkirchen'],
      ['624a king st toronto', 'CA', '4:624.0%20A', undefined],
      ['345 1/2 king st toronto', 'CA', '4:345.0%201%2F2', undefined],
    ] as const) {
      const result = await top(q, country)
      expect(result.id).toBe(`mhq:address:${id}`)
      expect(result.properties).toMatchObject({ confidence: 'rooftop' })
      if (line) {
        expect(result.text).toBe(line)
        expect((await top(line, country)).id).toBe(result.id)
      }
    }
    expect((await top('calle inazares s/n murcia', 'ES')).properties.house_number).toBe('s/n')
  })

  it('without a number is on the street and in the town typed, whether the register lists one there or not (#327)', async () => {
    for (const q of ['calle bailén s/n madrid', 'calle de bailén sn madrid', 'Calle Bailén, sin número, Madrid'])
      expect((await top(q, 'ES')).id).toBe('mhq:street:8')
    expect((await top('calle sanchez madrid s/n bailén', 'ES')).id).toBe('mhq:address:9:S-N')
  })

  it('is never another house when the register lacks it', async () => {
    expect((await top('chemin du stade 4.2 lausanne', 'CH')).text).not.toContain('Stade 2')
    expect((await top('enkura iela 2 k-5 riga', 'LV')).text).not.toContain('iela 5')
    expect((await top('chemin du stade 1.4 lausanne', 'CH')).text).not.toContain('Stade 4,')
  })

  it('verifies as deliverable', async () => {
    for (const [line, city, postalCode, country] of [
      ['Chemin du Stade 4.1', 'Lausanne', '1007', 'CH'],
      ['Enkura iela 2 k-1', 'Rīga', 'LV-1048', 'LV'],
      ['Calle Inazares s/n', 'Murcia', '30120', 'ES'],
      ['Calle Santo Niño SN', 'El Salto', '45694', 'MX'],
      ['Calle Andador 105-A MZA 7 LOTE 15', 'Iztacalco', '08700', 'MX'],
      ['Blumenweg 2 - 8', 'Feldkirchen', '8073', 'AT'],
    ] as const) {
      const input = { line, city, postalCode, country }
      const { result } = await verifyAddress(input, deps)
      expect([line, assessDeliverability(input, result)]).toEqual([line, { verdict: 'deliverable', corrected_fields: [], missing_components: [], unconfirmed_components: [] }] as never)
    }
  })
})

describe('the letter after a number (#295)', () => {
  it('keeps the mark it was typed with, and is found without one', async () => {
    for (const [typed, number] of [['2đ', '2Đ'], ['2 Đ', '2Đ'], ['2d', '2D'], ['4d', '4Đ'], ['24a', '24\u0410'], ['24\u0430', '24\u0410'], ['6\u0434', '6D'], ['8ć', '8Ć'], ['8c', '8C']] as const) {
      const result = await top(`dunavska ${typed} beograd`, 'RS')
      expect([typed, result.properties.house_number, result.properties.confidence]).toEqual([typed, number, 'rooftop'])
    }
    // 6Đ is not 6D.
    expect((await top('dunavska 6đ beograd', 'RS')).properties.confidence).toBe('interpolated')
  })
})
