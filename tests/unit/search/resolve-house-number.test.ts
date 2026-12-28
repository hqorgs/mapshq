import type { Accuracy, Confidence } from '../../../app/Search/resolveHouseNumber'
import type { AddressInput, HouseNumberEntry, HouseNumberMatch, Placement } from '../../../app/Search/tier2/codec'
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROFILE_COUNTRIES } from '../../../app/Search/profiles'
import { DEFAULT_MAX_INTERPOLATION_GAP_METERS, resolveHouseNumber } from '../../../app/Search/resolveHouseNumber'
import { canonicalSuffix, decodeStreet, encodeStreet, findHouseNumber, fromDegrees, scanHouseNumber } from '../../../app/Search/tier2/codec'

interface Row {
  query: string
  street: { lat: number, lng: number }
  entries: Array<{ houseNumber: string, placement: Placement, lat: number, lng: number }>
  expect: { confidence: Confidence, accuracy: Accuracy }
  note: string
}

const FIXTURES = join(import.meta.dir, '../../fixtures/resolve')
const SOURCES = ['fixture']

function store(entries: Row['entries']): Uint8Array {
  const input: AddressInput[] = entries.map(e => ({ houseNumber: e.houseNumber, latE6: fromDegrees(e.lat), lngE6: fromDegrees(e.lng), sourceId: 0, placement: e.placement }))
  return encodeStreet(input)
}

const rowsOf = (cc: string): Row[] => readFileSync(join(FIXTURES, `${cc}.jsonl`), 'utf8').trim().split('\n').map(l => JSON.parse(l) as Row)

describe('house-number resolution (#50)', () => {
  it('has a labelled sample for every launch country', () => {
    for (const cc of PROFILE_COUNTRIES)
      expect(existsSync(join(FIXTURES, `${cc.toLowerCase()}.jsonl`))).toBe(true)
  })

  for (const cc of PROFILE_COUNTRIES) {
    it(`matches every label in ${cc}`, () => {
      for (const row of rowsOf(cc.toLowerCase())) {
        const blob = store(row.entries)
        // Both search paths the reader uses must resolve the same way.
        for (const match of [findHouseNumber(decodeStreet(blob, SOURCES), row.query), scanHouseNumber(blob, row.query, SOURCES)]) {
          const r = resolveHouseNumber({ match, houseNumber: row.query, street: row.street, maxInterpolationGapMeters: DEFAULT_MAX_INTERPOLATION_GAP_METERS })
          expect({ cc, query: row.query, note: row.note, confidence: r.confidence, accuracy: r.accuracy })
            .toEqual({ cc, query: row.query, note: row.note, ...row.expect })
        }
      }
    })
  }

  const e = (number: number, placement: Placement = 'rooftop', latE6 = 0, extra: Partial<HouseNumberEntry> = {}): HouseNumberEntry =>
    ({ number, suffix: '', houseNumber: String(number), latE6, lngE6: 0, placement, sourceId: 0, source: 's', isAddress: true, ...extra })
  const m = (x: Partial<HouseNumberMatch>): HouseNumberMatch => ({ exact: [], sameNumber: [], ...x })
  const resolve = (match: HouseNumberMatch | null, houseNumber: string | null, gap = 300) =>
    resolveHouseNumber({ match, houseNumber, street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: gap })

  it('answers a number beyond the last house at that house, and still as the street (#417)', () => {
    const near = (match: Partial<HouseNumberMatch>, number: string) => {
      const { confidence, accuracy, numberHit, location, sources } = resolve(m(match), number)
      return { confidence, accuracy, numberHit, lat: location?.lat, sources }
    }
    const nearest = { confidence: 'street', accuracy: 'nearest', numberHit: 'none', lat: 5e-6, sources: ['s'] } as const
    expect(near({ below: e(20, 'rooftop', 5) }, '32')).toEqual(nearest)
    expect(near({ above: e(20, 'rooftop', 5) }, '8')).toEqual(nearest)
    // Between two houses too far apart to estimate, the nearer number.
    expect(near({ below: e(20, 'rooftop', 5), above: e(28, 'rooftop', 90_000) }, '22')).toEqual(nearest)
    // Farther than 12 numbers, the other side of the street, a range's end: the middle of the street.
    const middle = { confidence: 'street', accuracy: 'centroid', numberHit: 'none', lat: 1, sources: [] } as const
    expect(near({ below: e(20, 'rooftop', 5) }, '34')).toEqual(middle)
    expect(near({ below: e(21, 'rooftop', 5) }, '24')).toEqual(middle)
    expect(near({ below: e(20, 'range', 5) }, '24')).toEqual(middle)
  })

  it('never reports a parcel centroid as rooftop, and prefers a rooftop point among exact entries', () => {
    expect(resolve(m({ exact: [e(5, 'parcel')] }), '5').confidence).toBe('interpolated')
    const r = resolve(m({ exact: [e(5, 'parcel'), e(5, 'entrance'), e(5, 'rooftop', 7)] }), '5')
    expect([r.confidence, r.accuracy, r.entry?.latE6]).toEqual(['rooftop', 'rooftop', 7])
    expect(resolve(m({ exact: [e(5, 'parcel'), e(5, 'entrance')] }), '5').accuracy).toBe('entrance')
  })

  it('reads a suffix that is a unit of the plain number as that address (#277)', () => {
    const units = ['A', 'B-A', 'BS', '1', 'H'].map((unit, i) => ({ unit, latE6: 10 + i, lngE6: 0 }))
    const house = e(5, 'rooftop', 1, { units: units as never })
    const ask = (typed: string, over: Partial<HouseNumberMatch> = {}) => resolve(m({ sameNumber: [house], ...over }), typed)
    for (const [typed, unit] of [['5a', 'A'], ['5b-a', 'B-A'], ['5bs', 'BS'], ['5-1', '1'], ['5/1', '1'], ['5h', 'H'], ['5-h', 'H']] as const) {
      const r = ask(typed)
      expect([typed, r.houseNumber, r.unit?.unit, r.numberHit, r.confidence]).toEqual([typed, '5', unit, 'exact', 'rooftop'])
      expect(r.location!.lat).toBeCloseTo(units.find(u => u.unit === unit)!.latE6 / 1e6, 9)
    }
    // A suffix the house does not have is still a guess, under the number as typed.
    const missing = ask('5-9')
    expect([missing.houseNumber, missing.unit, missing.confidence]).toEqual(['5-9', undefined, 'interpolated'])
    // `12-14` is a run of houses, though 12 has a flat 14.
    const run = resolve(m({ sameNumber: [e(12, 'rooftop', 1, { units: [{ unit: '14', latE6: 9, lngE6: 0 }] as never })] }), '12-14')
    expect([run.houseNumber, run.unit]).toEqual(['12-14', undefined])
    // Where a flat always follows a hyphen, it is that flat.
    expect(resolveHouseNumber({ match: m({ sameNumber: [e(12, 'rooftop', 1, { units: [{ unit: '14', latE6: 9, lngE6: 0 }] as never })] }), houseNumber: '12-14', hyphenedFlats: true, maxInterpolationGapMeters: 300 }).unit?.unit).toBe('14')
    // A house registered as 5a wins, a parcel is never a rooftop, and a query with a unit of its own is left alone.
    expect(ask('5a', { exact: [e(5, 'rooftop', 7, { suffix: 'a', houseNumber: '5a' })] }).unit).toBeUndefined()
    expect(resolve(m({ sameNumber: [e(5, 'parcel', 1, { units: units as never })] }), '5a').confidence).toBe('interpolated')
    expect(resolveHouseNumber({ match: m({ sameNumber: [house] }), houseNumber: '5a', hasUnit: true, maxInterpolationGapMeters: 300 }).unit).toBeUndefined()
  })

  it('takes a number inside a run for its building (#321)', () => {
    const run = e(98, 'rooftop', 5, { suffix: '-100', houseNumber: '98-100' })
    const inside = resolve(m({ below: run, above: e(120, 'rooftop', 1000) }), '100')
    expect([inside.houseNumber, inside.confidence, inside.accuracy, inside.location!.lat]).toEqual(['100', 'interpolated', 'rooftop', 5 / 1e6])
    // Behind the run, in a long one, and where the hyphen is a flat's, it is a neighbour like any other.
    expect(resolve(m({ below: run, above: e(120, 'rooftop', 1000) }), '102').accuracy).toBe('interpolated')
    expect(resolve(m({ below: e(37, 'rooftop', 5, { suffix: '-99', houseNumber: '37-99' }), above: e(41, 'rooftop', 1000) }), '39').accuracy).toBe('interpolated')
    expect(resolveHouseNumber({ match: m({ below: run, above: e(120, 'rooftop', 1000) }), houseNumber: '100', hyphenedFlats: true, maxInterpolationGapMeters: 300 }).accuracy).toBe('interpolated')
  })

  it('interpolates linearly by number between same-parity neighbours', () => {
    const r = resolve(m({ below: e(10, 'rooftop', 0), above: e(20, 'rooftop', 1000) }), '14')
    expect(r.numberHit).toBe('interpolated')
    expect(r.location!.lat).toBeCloseTo(0.0004, 7)
    expect(r.sources).toEqual(['s'])
  })

  it('gives an estimated house the postcode its neighbours share, and none when they differ (#251)', () => {
    const between = (below?: string, above?: string) => resolve(m({ below: e(68, 'rooftop', 0, { postcode: below }), above: e(72, 'rooftop', 500, { postcode: above }) }), '70')
    expect(between('1012LP', '1012LP').postcode).toBe('1012LP')
    expect(between('1012LP', '1012LN').postcode).toBeNull()
    // Data without a postcode per house says nothing: the street's stands.
    expect('postcode' in between()).toBe(false)
  })

  it('never interpolates across parity or beyond the gap', () => {
    expect(resolve(m({ below: e(9), above: e(13) }), '12').confidence).toBe('street')
    // 0.001 degrees of latitude is about 111 m.
    expect(resolve(m({ below: e(10, 'rooftop', 0), above: e(20, 'rooftop', 1000) }), '14', 100).confidence).toBe('street')
    expect(resolve(m({ below: e(10, 'rooftop', 0), above: e(20, 'rooftop', 1000) }), '14', 120).confidence).toBe('interpolated')
  })

  it('places a number along a covering range', () => {
    const range = e(100, 'range', 0, { range: { end: 200, parity: 'even', endLatE6: 1000, endLngE6: 0 } })
    const r = resolve(m({ range }), '150')
    expect([r.confidence, r.accuracy]).toEqual(['interpolated', 'range'])
    expect(r.location!.lat).toBeCloseTo(0.0005, 7)
    expect(resolve(m({ range }), '150', 50).confidence).toBe('street')
  })

  it('answers a number the street has only with a letter or as a run, as an estimate (#340)', () => {
    const at = (entries: string[], typed: string) => {
      const blob = store(entries.map((houseNumber, i) => ({ houseNumber, placement: 'rooftop', lat: 1 + i / 1000, lng: 2 })))
      const [found, scanned] = [findHouseNumber(decodeStreet(blob, SOURCES), typed), scanHouseNumber(blob, typed, SOURCES)].map((match) => {
        const r = resolve(match, typed)
        return [r.numberHit, r.houseNumber, r.location && Math.round((r.location.lat - 1) * 1000)]
      })
      expect(scanned).toEqual(found!)
      return found!
    }
    // Before a point between the neighbours 4 and 8.
    expect(at(['4', '6D', '8'], '6')).toEqual(['interpolated', '6', 1])
    expect(at(['81F', '81B'], '81')).toEqual(['interpolated', '81', 1])
    expect(at(['26 - 28'], '26')).toEqual(['interpolated', '26', 0])
    expect(at(['34/36', '38/42', '38/40'], '38-40')).toEqual(['interpolated', '38-40', 2])
    expect(at(['12a'], '12b')).toEqual(['interpolated', '12b', 0])
    // The house itself comes first, and 37-12 is no part of a house 37.
    expect(at(['6', '6D'], '6')).toEqual(['exact', '6', 0])
    expect(at(['37-12', '37-14'], '37')[0]).toBe('none')
  })

  it('falls back to the street point when the store has nothing or no number was typed', () => {
    for (const r of [resolve(null, '5'), resolve(m({}), null), resolve(m({}), '5')]) {
      expect([r.confidence, r.numberHit]).toEqual(['street', 'none'])
      expect(r.location).toEqual({ lat: 1, lng: 2 })
    }
  })

  it('normalizes suffix spellings to one form', () => {
    for (const [a, b] of [['a', ' A'], ['a', '-a'], ['a', '/A'], ['bis', ' BIS'], [' 1/2', '  1 / 2'], ['-14', ' – 14'], ['/3', ' / 3']])
      expect(canonicalSuffix(a!)).toBe(canonicalSuffix(b!))
    expect(canonicalSuffix('a')).not.toBe(canonicalSuffix('-1'))
    expect(canonicalSuffix('/3')).not.toBe(canonicalSuffix('-3'))
    expect(canonicalSuffix(' 1/2')).not.toBe(canonicalSuffix('/2'))
  })
})
