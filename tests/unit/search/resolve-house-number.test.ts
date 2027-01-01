import type { Accuracy, Confidence } from '../../../app/Search/resolveHouseNumber'
import type { StreetDocument } from '../../../app/Search/StreetIndex'
import type { AddressInput, HouseNumberEntry, HouseNumberMatch, Placement } from '../../../app/Search/tier2/codec'
import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddressStore } from '../../../app/Search/AddressStore'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { PROFILE_COUNTRIES, profileFor } from '../../../app/Search/profiles'
import { DEFAULT_MAX_INTERPOLATION_GAP_METERS, resolveHouseNumber } from '../../../app/Search/resolveHouseNumber'
import { retrieve } from '../../../app/Search/retrieve'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../../app/Search/suggest'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { canonicalSuffix, decodeStreet, encodeStreet, findHouseNumber, fromDegrees, scanHouseNumber } from '../../../app/Search/tier2/codec'
import { verifyAddress } from '../../../app/Search/verify'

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

  it('shows a number with many points at the one nearest to their middle', () => {
    const at = (metres: number, placement: Placement = 'rooftop'): HouseNumberEntry => e(2801, placement, Math.round(metres * 9))
    const latOf = (...exact: HouseNumberEntry[]) => Math.round(resolve(m({ exact }), '2801').location!.lat * 1e6 / 9)
    expect(latOf(at(300), at(0), at(10), at(20), at(35))).toBe(20)
    // Near enough: the first stays. Of two points nothing says which one strays.
    expect(latOf(at(40), at(0), at(10), at(20), at(30))).toBe(40)
    expect(latOf(at(300), at(0))).toBe(300)
    // Only points placed as well as the best are asked.
    expect(latOf(at(300), at(0, 'parcel'), at(10, 'parcel'), at(20, 'parcel'))).toBe(300)
  })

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

  it('places a number in two parts on its block, not at a house that begins alike (#493)', () => {
    const houses = ['12-34', '12-40', '10-20', '14-20'].map((houseNumber, i) => ({ houseNumber, latE6: 40_750_000, lngE6: -73_900_000 + i, sourceId: 0, placement: 'rooftop' as const }))
    const block = { houseNumber: '12-2', latE6: 40_750_000, lngE6: -73_800_000, sourceId: 0, placement: 'range' as const, range: { end: 98, parity: 'even' as const, endLatE6: 40_751_000, endLngE6: -73_800_000 } }
    const resolve = (addresses: typeof houses, houseNumber: string) => resolveHouseNumber({ match: findHouseNumber(decodeStreet(encodeStreet([...addresses, block])), houseNumber), houseNumber, street: { lat: 0, lng: 0 }, maxInterpolationGapMeters: 300 })
    expect(resolve(houses, '12-50')).toMatchObject({ confidence: 'interpolated', accuracy: 'range', houseNumber: '12-50', location: { lat: 40.7505 } })
    expect(resolve(houses, '12-34')).toMatchObject({ confidence: 'rooftop' })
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

  it('sets measured per-country neighbour interpolation limits in profiles (#416)', () => {
    const gap1000 = ['SE', 'US']
    const gap600 = ['BE', 'CA', 'CH', 'CY', 'DE', 'DK', 'EE', 'FI', 'FR', 'GB', 'GR', 'HR', 'HU', 'IT', 'LT', 'LU', 'LV', 'NL', 'NO', 'PL', 'RS']
    expect(PROFILE_COUNTRIES.filter(cc => profileFor(cc)!.maxInterpolationGapMeters === 1000).sort()).toEqual(gap1000)
    expect(PROFILE_COUNTRIES.filter(cc => profileFor(cc)!.maxInterpolationGapMeters === 600).sort()).toEqual(gap600)
    for (const cc of PROFILE_COUNTRIES) {
      if (!gap1000.includes(cc) && !gap600.includes(cc))
        expect(profileFor(cc)!.maxInterpolationGapMeters, cc).toBeUndefined()
    }
  })

  it('orders close neighbours, then ranges at 300 m, then wider country neighbours (#416)', () => {
    // 1 degree of latitude is ~111,195 m: 200 m ≈ 1800 e6, 500 m ≈ 4500 e6, 800 m ≈ 7200 e6.
    const closeBelow = e(10, 'rooftop', 0)
    const closeAbove = e(20, 'rooftop', 1800) // ~200 m
    const wideAbove = e(20, 'rooftop', 4500) // ~500 m
    const farAbove = e(20, 'rooftop', 7200) // ~800 m
    const closeRange = e(10, 'range', 200, { range: { end: 20, parity: 'even', endLatE6: 2200, endLngE6: 0 } }) // ~222 m
    const wideRange = e(10, 'range', 0, { range: { end: 20, parity: 'even', endLatE6: 4500, endLngE6: 0 } }) // ~500 m

    // 1. Neighbours within 300 m beat a covering range.
    const close = resolveHouseNumber({ match: m({ below: closeBelow, above: closeAbove, range: closeRange }), houseNumber: '14', street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: 300, maxNeighbourGapMeters: 1000 })
    expect([close.confidence, close.accuracy]).toEqual(['interpolated', 'interpolated'])

    // 2. A covering range within 300 m beats neighbours farther than 300 m.
    const rangeWins = resolveHouseNumber({ match: m({ below: closeBelow, above: wideAbove, range: closeRange }), houseNumber: '14', street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: 300, maxNeighbourGapMeters: 1000 })
    expect([rangeWins.confidence, rangeWins.accuracy]).toEqual(['interpolated', 'range'])

    // 3. Ranges keep their 300 m limit even when the country allows 1,000 m between neighbours.
    const wideRangeAlone = resolveHouseNumber({ match: m({ range: wideRange }), houseNumber: '14', street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: 300, maxNeighbourGapMeters: 1000 })
    expect([wideRangeAlone.confidence, wideRangeAlone.accuracy]).toEqual(['street', 'centroid'])

    // 4. With no covering range <= 300 m, neighbours between 300 m and the country limit estimate the house.
    const wideNeighbours = resolveHouseNumber({ match: m({ below: closeBelow, above: wideAbove, range: wideRange }), houseNumber: '14', street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: 300, maxNeighbourGapMeters: 600 })
    expect([wideNeighbours.confidence, wideNeighbours.accuracy]).toEqual(['interpolated', 'interpolated'])
    expect(wideNeighbours.location!.lat).toBeCloseTo(0.0018, 6)

    // 5. At 800 m: 1,000 m country (US/SE) interpolates; 600 m country (DE) falls back to the street, at its nearest house (#417).
    expect(resolveHouseNumber({ match: m({ below: closeBelow, above: farAbove }), houseNumber: '14', street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: 300, maxNeighbourGapMeters: 1000 }).accuracy).toBe('interpolated')
    expect(resolveHouseNumber({ match: m({ below: closeBelow, above: farAbove }), houseNumber: '14', street: { lat: 1, lng: 2 }, maxInterpolationGapMeters: 300, maxNeighbourGapMeters: 600 }).accuracy).toBe('nearest')
  })

  it('answers the same across suggest, search, retrieve and verify with per-country limits (#416)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-gap-416-'))
    let store: AddressStore | undefined
    try {
      const usLat = 38.8977
      const usLng = -77.0365
      const atLat = 48.2082
      const atLng = 16.3738
      // ~500 m between house 10 and house 20 on both streets.
      const stepDeg = 500 / 111_320
      await buildAddressStore([{
        id: 1001n,
        addresses: [
          { houseNumber: '10', placement: 'rooftop', latE6: fromDegrees(usLat), lngE6: fromDegrees(usLng), postcode: '20500', source: 'us-nad', street: 'Rural Lane' },
          { houseNumber: '20', placement: 'rooftop', latE6: fromDegrees(usLat + stepDeg), lngE6: fromDegrees(usLng), postcode: '20500', source: 'us-nad', street: 'Rural Lane' },
        ],
      }], { outDir: dir, shard: 'us', release: 'gap-416' })
      await buildAddressStore([{
        id: 2001n,
        addresses: [
          { houseNumber: '10', placement: 'rooftop', latE6: fromDegrees(atLat), lngE6: fromDegrees(atLng), postcode: '1010', source: 'at-reg', street: 'Dorfweg' },
          { houseNumber: '20', placement: 'rooftop', latE6: fromDegrees(atLat + stepDeg), lngE6: fromDegrees(atLng), postcode: '1010', source: 'at-reg', street: 'Dorfweg' },
        ],
      }], { outDir: dir, shard: 'at', release: 'gap-416' })

      const docs: StreetDocument[] = [
        {
          id: '1001',
          kind: 'street',
          name: canonicalStreet('Rural Lane', profileFor('US')!).name,
          name_alt: [],
          locality: ['washington'],
          region: ['dc'],
          postcodes: ['20500'],
          country: 'US',
          location: { lat: usLat, lng: usLng },
          importance: 1000,
          display: { street: 'Rural Lane', locality: 'Washington', region: 'DC', postcode: '20500' },
          addresses: 2,
          source: 'us-nad',
        },
        {
          id: '2001',
          kind: 'street',
          name: canonicalStreet('Dorfweg', profileFor('AT')!).name,
          name_alt: [],
          locality: ['wien'],
          region: [],
          postcodes: ['1010'],
          country: 'AT',
          location: { lat: atLat, lng: atLng },
          importance: 1000,
          display: { street: 'Dorfweg', locality: 'Wien', postcode: '1010' },
          addresses: 2,
          source: 'at-reg',
        },
      ]
      const index = new MemoryStreetIndex()
      await index.createRelease('gap-416')
      await index.import('gap-416', docs)
      await index.activate('gap-416')
      store = await AddressStore.open({ path: dir, workers: 1, timeoutMs: 5000 })
      const deps = { index, store, release: 'gap-416', attribution: (s: readonly string[]) => s.join('; ') }
      const cfg = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 5_000, maxInterpolationGapMeters: 300 }

      // US (1,000 m limit): 500 m gap interpolates identically across suggest, search, retrieve and verify.
      const usSuggest = (await suggest({ q: '14 Rural Lane, Washington, DC 20500', params: { countries: ['US'], limit: 3 }, complete: false }, deps, cfg)).body.results[0]!
      const usSearch = (await suggest({ q: '14 Rural Lane, Washington, DC 20500', params: { countries: ['US'], limit: 3 }, complete: true }, deps, cfg)).body.results[0]!
      const usRetrieve = (await retrieve(usSuggest.id!, deps, { maxInterpolationGapMeters: 300 })).body.results[0]!
      const usVerify = await verifyAddress({ line: '14 Rural Lane', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' }, deps, cfg)

      expect(usSuggest.properties?.confidence).toBe('interpolated')
      expect(usSearch.properties?.confidence).toBe('interpolated')
      expect(usRetrieve.properties?.confidence).toBe('interpolated')
      expect(usVerify.result?.confidence).toBe('interpolated')
      expect(usSuggest.center.lat).toBeCloseTo(usLat + stepDeg * 0.4, 5)
      expect(usSearch.center).toEqual(usSuggest.center)
      expect(usRetrieve.center).toEqual(usSuggest.center)
      expect(usVerify.result!.latitude).toBeCloseTo(usSuggest.center.lat, 5)
      expect(usVerify.result!.longitude).toBeCloseTo(usSuggest.center.lng, 5)

      // AT (300 m limit): 500 m gap stays street-level across suggest, search, and verify.
      const atSuggest = (await suggest({ q: 'Dorfweg 14, 1010 Wien', params: { countries: ['AT'], limit: 3 }, complete: false }, deps, cfg)).body.results[0]!
      const atSearch = (await suggest({ q: 'Dorfweg 14, 1010 Wien', params: { countries: ['AT'], limit: 3 }, complete: true }, deps, cfg)).body.results[0]!
      const atVerify = await verifyAddress({ line: 'Dorfweg 14', city: 'Wien', postalCode: '1010', country: 'AT' }, deps, cfg)

      expect(atSuggest.properties?.confidence).toBe('street')
      expect(atSearch.properties?.confidence).toBe('street')
      expect(atVerify.result?.confidence).toBe('street')
    }
    finally {
      await store?.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
