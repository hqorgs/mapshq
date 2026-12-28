import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { roadClass } from '../../../app/Data/Importance'
import { POSTCODE_PATTERNS } from '../../../app/Data/PostcodePatterns'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { encodeFeatureId } from '../../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../../app/Search/profiles'
import { classify } from '../../../app/Search/Query/classify'
import { parseLocationInput } from '../../../app/Search/Query/LocationInput'
import { encodePlusCode, recoverNearest } from '../../../app/Search/Query/plusCode'
import { tokenize } from '../../../app/Search/Query/tokenize'
import { streetFiles } from '../../../app/Search/release'
import { resolveHouseNumber } from '../../../app/Search/resolveHouseNumber'
import { retrieve } from '../../../app/Search/retrieve'
import { reverse } from '../../../app/Search/reverse'
import { suggest } from '../../../app/Search/suggest'
import { encodeStreet, findHouseNumber, scanHouseNumber } from '../../../app/Search/tier2/codec'

describe('search and data audit regressions', () => {
  it('does not treat US state FL before a full ZIP code as a floor unit designator', () => {
    const classified = classify(tokenize('100 Biscayne Blvd Miami FL 33101'), profileFor('US'))
    const fl = classified.tokens.find(t => t.text === 'fl')!
    const zip = classified.tokens.find(t => t.text === '33101')!
    expect(fl.candidates[0]!.class).toBe('regionCode')
    expect(zip.candidates[0]!.class).toBe('postcode')
  })

  it('never interpolates from a named house (number 0) when searching for an even house number', () => {
    const blob = encodeStreet([
      { houseNumber: 'Villa Rose', latE6: 48856000, lngE6: 2352000, placement: 'rooftop', sourceId: 0 },
      { houseNumber: '6', latE6: 48857000, lngE6: 2353000, placement: 'rooftop', sourceId: 0 },
    ])
    const scanned = scanHouseNumber(blob, '4')
    expect(scanned.below).toBeUndefined()
    const resolved = resolveHouseNumber({
      match: scanned,
      houseNumber: '4',
      street: { lat: 48.8565, lng: 2.3525 },
      maxInterpolationGapMeters: 300,
    })
    expect(resolved.numberHit).toBe('none')
    expect(resolved.confidence).toBe('street')

    const found = findHouseNumber([
      { number: 0, suffix: 'villa rose', houseNumber: 'Villa Rose', latE6: 48856000, lngE6: 2352000, placement: 'rooftop', sourceId: 0, source: 'ban', isAddress: true },
      { number: 6, suffix: '', houseNumber: '6', latE6: 48857000, lngE6: 2353000, placement: 'rooftop', sourceId: 0, source: 'ban', isAddress: true },
    ], '4')
    expect(found.below).toBeUndefined()
  })

  it('does not expand Saint or Doctor into street or drive in canonicalStreet', () => {
    const us = profileFor('US')
    const saint = canonicalStreet('Saint James Street', us)
    expect(saint.name).toBe('st james st')
    expect(saint.alt).toContain('saint james street')
    expect(saint.alt).not.toContain('street james street')

    const doc = canonicalStreet('Doctor Martin Luther King Drive', us)
    expect(doc.alt).toContain('doctor martin luther king drive')
    expect(doc.alt).not.toContain('drive martin luther king drive')
  })

  it('rejects contradictory signed coordinates with hemisphere letters and accepts long plus codes', () => {
    expect(parseLocationInput('-33.8 N, 151.2 E')).toBeNull()
    expect(parseLocationInput('-33.8 S, 151.2 E')).toBeNull()
    expect(parseLocationInput('33.8 N, -151.2 E')).toBeNull()

    const longPlus = parseLocationInput('CWC8+R9 Mountain View, Santa Clara County, California, United States of America')
    expect(longPlus).toMatchObject({ kind: 'plus_code', full: false, code: 'CWC8+R9' })
  })

  it('guards non-finite coordinates in plusCode instead of looping forever', () => {
    expect(() => encodePlusCode({ lat: Number.POSITIVE_INFINITY, lng: 0 })).toThrow(RangeError)
    expect(() => encodePlusCode({ lat: 0, lng: Number.NaN })).toThrow(RangeError)
    expect(() => recoverNearest('V75V+8Q', { lat: 48.8, lng: Number.NEGATIVE_INFINITY })).toThrow(RangeError)
    expect(encodePlusCode({ lat: 48.85837, lng: 2.29448 + 720 })).toBe(encodePlusCode({ lat: 48.85837, lng: 2.29448 }))
  })

  it('rejects invalid Spanish 00xxx partial postcodes and excludes directional streets from route numbers', () => {
    expect(POSTCODE_PATTERNS.ES!.partial.test('00')).toBe(false)
    expect(POSTCODE_PATTERNS.ES!.partial.test('0012')).toBe(false)
    expect(POSTCODE_PATTERNS.ES!.partial.test('01')).toBe(true)
    expect(POSTCODE_PATTERNS.ES!.partial.test('2801')).toBe(true)

    expect(roadClass('n 5 ave')).toBe('major')
    expect(roadClass('e 14 st')).toBe('minor')
    expect(roadClass('via roma')).toBe('minor')
    expect(roadClass('rua direita')).toBe('minor')
    expect(roadClass('d 123')).toBe('route')
  })

  it('includes places.jsonl.zst in streetFiles()', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-release-'))
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'streets-eu-west.jsonl.zst'), '')
      writeFileSync(join(dir, 'places.jsonl.zst'), '')
      const files = streetFiles(dir).map(f => f.split('/').pop())
      expect(files).toEqual(['places.jsonl.zst', 'streets-eu-west.jsonl.zst'])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('respects types=address vs types=street and wires language on retrieve and reverse', async () => {
    const index = new MemoryStreetIndex()
    await index.createRelease('r1')
    await index.import('r1', [
      {
        id: '100',
        kind: 'street',
        name: 'main st',
        locality: ['springfield'],
        country: 'US',
        location: { lat: 39.7817, lng: -89.6501 },
        importance: 1000,
        display: { street: 'Main St', locality: 'Springfield', region: 'IL', postcode: '62701' },
        source: 'us-nad',
      },
      {
        id: '200',
        kind: 'place',
        name: 'springfield',
        locality: ['springfield'],
        country: 'US',
        location: { lat: 39.7817, lng: -89.6501 },
        importance: 5000,
        display: { locality: 'Springfield', region: 'IL' },
        source: 'geonames-us',
      },
    ])
    await index.activate('r1')

    let probed = 0
    const deps = {
      index,
      release: 'r1',
      store: {
        lookupStreets: async (ids: ReadonlyArray<{ id: bigint | string, houseNumber?: string }>) => {
          probed++
          return {
            status: 'ok' as const,
            release: 'r1',
            streets: ids.map(r => ({
              id: String(r.id),
              found: true,
              addresses: 1,
              match: r.houseNumber === '42'
                ? { exact: [{ number: 42, suffix: '', houseNumber: '42', latE6: 39781800, lngE6: -89650200, placement: 'rooftop' as const, sourceId: 0, source: 'us-nad', isAddress: true }], sameNumber: [] }
                : { exact: [], sameNumber: [] },
            })),
          }
        },
      },
      attribution: () => 'MapsHQ',
    }

    // types=street skips Tier 2 and returns street, not address
    const streetOnly = await suggest({ q: '42 Main St', params: { limit: 5, types: ['street'] } }, deps)
    expect(probed).toBe(0)
    expect(streetOnly.release).toBe('r1')
    expect(streetOnly.body.results.every(r => r.properties.type === 'street')).toBe(true)

    // types=address filters out unresolved streets
    const missingAddr = await suggest({ q: '999 Main St', params: { limit: 5, types: ['address'] } }, deps)
    expect(probed).toBe(1)
    expect(missingAddr.body.results).toHaveLength(0)

    // types=address returns resolved address with unit preserved in FeatureId
    const foundAddr = await suggest({ q: '42 Main St Apt 3B', params: { limit: 5, types: ['address'] } }, deps)
    expect(foundAddr.body.results).toHaveLength(1)
    expect(foundAddr.body.results[0]!.properties.housenumber).toBe('42')
    expect(foundAddr.body.results[0]!.properties.unit).toBe('Apt 3B')
    expect(foundAddr.body.results[0]!.id).toBe(encodeFeatureId({ kind: 'address', id: '100', number: '42', unit: 'Apt 3B' }))

    // retrieve & reverse accept language without error
    const ret = await retrieve(foundAddr.body.results[0]!.id!, deps, { maxInterpolationGapMeters: 300, language: 'en-US' })
    expect(ret.body.results[0]!.properties.unit).toBe('Apt 3B')
    expect(ret.release).toBe('r1')

    const rev = await reverse({ lat: 39.7817, lng: -89.6501 }, 3, { index, attribution: () => 'MapsHQ' }, { maxMeters: 25_000, language: 'en' })
    expect(rev.results).toHaveLength(1)

    // Reverse hits backed by a TIGER-style range report interpolated confidence, never rooftop.
    const revRange = await reverse(
      { lat: 39.7817, lng: -89.6501 },
      3,
      {
        index,
        store: {
          lookupReverseCells: async () => ({
            status: 'ok' as const,
            release: 'r1',
            supported: true,
            hits: [{
              streetId: '100',
              houseNumber: '44',
              unit: null,
              latE6: 39781700,
              lngE6: -89650100,
              postcode: '62701',
              placement: 'range' as const,
              source: 'us-tiger',
              distanceMeters: 5,
              shard: 'us',
            }],
          }),
        },
        attribution: () => 'MapsHQ',
      },
      { maxMeters: 25_000 },
    )
    expect(revRange.precision).toBe('address')
    expect(revRange.results[0]!.properties.confidence).toBe('interpolated')
    expect(revRange.results[0]!.properties.accuracy).toBe('range')
  })
})
