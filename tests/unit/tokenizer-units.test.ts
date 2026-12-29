import type { StreetDocument } from '../../app/Search/StreetIndex'
import { describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../app/Search/profiles'
import { classify, topClass } from '../../app/Search/Query/classify'
import { buildHypotheses } from '../../app/Search/Query/hypotheses'
import { tokenize } from '../../app/Search/Query/tokenize'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../app/Search/suggest'
import { encodeStreet, findHouseNumber, fromDegrees, decodeStreet } from '../../app/Search/tier2/codec'
import { verifyAddress } from '../../app/Search/verify'

const US = profileFor('US')!

describe('tokenizer & hypothesis unit classification (#147)', () => {
  it('never mistakes "apt 4b" alone for house number 4', () => {
    const classified = classify(tokenize('apt 4b'), US)
    expect(topClass(classified.tokens[0]!).class).toBe('unit')
    expect(topClass(classified.tokens[1]!).class).toBe('unit')

    const hyps = buildHypotheses('apt 4b', { countries: ['US'] })
    expect(hyps.every(h => h.houseNumber === undefined)).toBe(true)

    const hypsNumeric = buildHypotheses('apt 4', { countries: ['US'] })
    expect(hypsNumeric.every(h => h.houseNumber === undefined)).toBe(true)

    const hypsHash = buildHypotheses('#4b', { countries: ['US'] })
    expect(hypsHash.every(h => h.houseNumber === undefined)).toBe(true)
  })

  it('classifies a trailing unit designator after a base address without losing the house number', () => {
    const hyps = buildHypotheses('1600 Pennsylvania Ave apt', { countries: ['US'] })
    expect(hyps[0]!.houseNumber).toEqual({ number: '1600', suffix: '' })
    expect(hyps[0]!.unit).toEqual({ designator: 'apt', value: '' })
    expect(hyps[0]!.search.text).not.toContain('apt')
  })

  it('extracts both house number and unit value without putting the unit into Tier 1 text', () => {
    const hyps = buildHypotheses('1600 Pennsylvania Ave apt 4b', { countries: ['US'] })
    expect(hyps[0]!.houseNumber).toEqual({ number: '1600', suffix: '' })
    expect(hyps[0]!.unit).toEqual({ designator: 'apt', value: '4b' })
    expect(hyps[0]!.search.text).not.toContain('4b')
    expect(hyps[0]!.search.text).not.toContain('apt')
  })
})

describe('end-to-end suggest and verify with units (#147)', () => {
  const streetDoc: StreetDocument = {
    id: '77001',
    kind: 'street',
    name: 'pennsylvania ave',
    locality: ['washington'],
    region: ['dc'],
    postcodes: ['20500'],
    country: 'US',
    location: { lat: 38.8977, lng: -77.0365 },
    importance: 1000,
    display: { street: 'Pennsylvania Ave', locality: 'Washington', region: 'DC', postcode: '20500' },
    source: 'us-nad',
  }

  const blob = encodeStreet([
    { houseNumber: '1600', latE6: fromDegrees(38.8977), lngE6: fromDegrees(-77.0365), postcode: '20500', sourceId: 0, placement: 'rooftop' },
    { houseNumber: '1600', unit: 'Apt 4A', latE6: fromDegrees(38.89771), lngE6: fromDegrees(-77.03651), postcode: '20500', sourceId: 0, placement: 'rooftop' },
    { houseNumber: '1600', unit: 'Apt 4B', latE6: fromDegrees(38.89772), lngE6: fromDegrees(-77.03652), postcode: '20500', sourceId: 0, placement: 'rooftop' },
    { houseNumber: '1600', unit: 'Ste 200', latE6: fromDegrees(38.89775), lngE6: fromDegrees(-77.03655), postcode: '20500', sourceId: 0, placement: 'rooftop' },
  ])
  const decoded = decodeStreet(blob, ['us-nad'])

  const makeDeps = async () => {
    const index = new MemoryStreetIndex()
    await index.createRelease('units-test')
    await index.import('units-test', [streetDoc])
    await index.activate('units-test')
    return {
      index,
      store: {
        lookupStreets: async (refs: ReadonlyArray<{ id: bigint | string, houseNumber?: string }>) => ({
          status: 'ok' as const,
          release: 'units-test',
          streets: refs.map(r => (String(r.id) === streetDoc.id
            ? { id: String(r.id), found: true, addresses: decoded.entries.length, match: findHouseNumber(decoded, r.houseNumber ?? '') }
            : { id: String(r.id), found: false })),
        }),
        lookupStreetKey: async () => ({ status: 'ok' as const, release: 'units-test', supported: true, ids: [streetDoc.id] }),
      },
      attribution: (s: readonly string[]) => s.join(', '),
    }
  }

  it('returns properties.unit and per-unit coordinate when a query names a known unit', async () => {
    const deps = await makeDeps()
    const out = await suggest({ q: '1600 Pennsylvania Ave apt 4b', params: { countries: ['US'], limit: 5 } }, deps, DEFAULT_SUGGEST_CONFIG)
    expect(out.body.results.length).toBeGreaterThanOrEqual(1)
    expect(out.body.results[0]!.properties?.unit).toBe('Apt 4B')
    expect(out.body.results[0]!.center.lat).toBeCloseTo(38.89772, 5)
    expect(out.body.results[0]!.id).toBe('mhq:address:77001:1600:Apt%204B')
  })

  it('lists units as follow-up suggestions when user types a trailing designator ("apt")', async () => {
    const deps = await makeDeps()
    const out = await suggest({ q: '1600 Pennsylvania Ave apt', params: { countries: ['US'], limit: 5 } }, deps, DEFAULT_SUGGEST_CONFIG)
    expect(out.body.results.map(r => r.properties?.unit)).toEqual(['Apt 4A', 'Apt 4B', 'Ste 200'])
  })

  it('offers units as follow-up suggestions for a building with few units', async () => {
    const deps = await makeDeps()
    const out = await suggest({ q: '1600 Pennsylvania Ave', params: { countries: ['US'], limit: 5 } }, deps, DEFAULT_SUGGEST_CONFIG)
    // Base address + 3 units.
    expect(out.body.results[0]!.properties?.unit).toBeNull()
    expect(out.body.results.slice(1).map(r => r.properties?.unit)).toEqual(['Apt 4A', 'Apt 4B', 'Ste 200'])
  })

  it('answers the building first where only its flats are known, and the house alone where only one is (#448)', async () => {
    const at = { postcode: '20500', sourceId: 0, placement: 'rooftop' as const, lngE6: fromDegrees(-77.0365) }
    const flats = decodeStreet(encodeStreet([
      ...['A', 'B'].map((unit, i) => ({ ...at, houseNumber: '18', unit: `Unit ${unit}`, latE6: fromDegrees(38.8977 + i / 10_000) })),
      { ...at, houseNumber: '531', unit: '1', latE6: fromDegrees(38.8987) },
    ]), ['us-nad'])
    const base = await makeDeps()
    const deps = { ...base, store: { ...base.store, lookupStreets: async (refs: ReadonlyArray<{ id: bigint | string, houseNumber?: string }>) => ({
      status: 'ok' as const,
      release: 'units-test',
      streets: refs.map(r => ({ id: String(r.id), found: true, addresses: flats.entries.length, match: findHouseNumber(flats, r.houseNumber ?? '') })),
    }) } }
    const units = async (q: string): Promise<unknown[]> => (await suggest({ q, params: { countries: ['US'], limit: 5 } }, deps, DEFAULT_SUGGEST_CONFIG)).body.results.map(r => [r.properties?.house_number, r.properties?.unit])
    expect(await units('18 Pennsylvania Ave')).toEqual([['18', null], ['18', 'Unit A'], ['18', 'Unit B']])
    expect(await units('531 Pennsylvania Ave')).toEqual([['531', null]])
    // Typed, the flat is answered.
    expect(await units('531 Pennsylvania Ave # 1')).toEqual([['531', '1']])
  })

  it('validates units in verifyAddress, confirming known units as rooftop and unknown units as interpolated', async () => {
    const deps = await makeDeps()
    const confirmed = await verifyAddress(
      { line: '1600 Pennsylvania Ave Apt 4B', city: 'Washington', postalCode: '20500', country: 'US' },
      deps,
      DEFAULT_SUGGEST_CONFIG,
    )
    expect(confirmed.result).not.toBeNull()
    expect(confirmed.result!.unit).toBe('Apt 4B')
    expect(confirmed.result!.confidence).toBe('rooftop')
    expect(confirmed.result!.latitude).toBeCloseTo(38.89772, 5)

    const unknownUnit = await verifyAddress(
      { line: '1600 Pennsylvania Ave', unit: 'Apt 99Z', city: 'Washington', postalCode: '20500', country: 'US' },
      deps,
      DEFAULT_SUGGEST_CONFIG,
    )
    expect(unknownUnit.result).not.toBeNull()
    expect(unknownUnit.result!.unit).toBe('Apt 99Z')
    expect(unknownUnit.result!.confidence).toBe('interpolated')
  })
})
