import type { SuggestDeps } from '../../../app/Search/suggest'
import type { MapsHqResult } from '../../../app/Search/types'
import type { VerifyAddressInput } from '../../../app/Search/verify'
import { describe, expect, it } from 'bun:test'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { profileFor } from '../../../app/Search/profiles'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../../app/Search/tier2/codec'
import { verifyAddress, verifyConflict } from '../../../app/Search/verify'

/**
 * `POST /v1/verify` must not answer with a different address than the one it
 * was given: a candidate the input contradicts is never the result, however
 * well it ranked.
 */

function candidate(properties: Record<string, unknown>): MapsHqResult {
  return { id: 'x', text: 'x', place_name: 'x', center: { lat: 0, lng: 0 }, relevance: 1, properties } as unknown as MapsHqResult
}

const whiteHouse: VerifyAddressInput = { line: '1600 Pennsylvania Ave NW', city: 'Washington', region: 'DC', postalCode: '20500', country: 'US' }
const match = { housenumber: '1600', street: 'Pennsylvania Avenue Northwest', city: 'Washington', postcode: '20500', country_code: 'us' }

describe('verifyConflict', () => {
  it('accepts the same address, however its street type and direction are written', () => {
    expect(verifyConflict(candidate(match), whiteHouse)).toBeNull()
    expect(verifyConflict(candidate({ ...match, street: 'Pennsylvania Ave NW' }), whiteHouse)).toBeNull()
  })

  it('accepts a typo in the street and a wrong postcode or a wrong city, which is what verifying corrects', () => {
    expect(verifyConflict(candidate(match), { ...whiteHouse, line: '1600 Pensylvania Ave NW' })).toBeNull()
    expect(verifyConflict(candidate(match), { ...whiteHouse, postalCode: '20501' })).toBeNull()
    expect(verifyConflict(candidate(match), { ...whiteHouse, city: 'Washingtn DC' })).toBeNull()
  })

  it('accepts a street-level answer when the store has no such number', () => {
    expect(verifyConflict(candidate({ ...match, housenumber: undefined }), whiteHouse)).toBeNull()
  })

  it('refuses another house number on the same street', () => {
    expect(verifyConflict(candidate({ ...match, housenumber: '1601' }), whiteHouse)).toBe('house-number')
    expect(verifyConflict(candidate({ ...match, housenumber: '12', street: 'Hauptstraße', city: 'Berlin', postcode: '10115', country_code: 'de' }), { line: 'Hauptstraße 12a', city: 'Berlin', postalCode: '10115', country: 'DE' })).toBe('house-number')
  })

  it('compares a number written with a dash or a slash as one number', () => {
    const queens = { ...match, housenumber: '37-20', street: 'Main Street', city: 'New York', postcode: '11354' }
    const ask = (line: string) => verifyConflict(candidate(queens), { line, city: 'New York', postalCode: '11354', country: 'US' })
    expect(ask('37-20 Main St')).toBeNull()
    expect(ask('37-21 Main St')).toBe('house-number')
    expect(ask('37 Main St')).toBe('house-number')
  })

  it('accepts a unit written as part of the number, and refuses another one (#277)', () => {
    const house = candidate({ housenumber: '2', unit: 'A', street: 'Plein', city: 'Den Haag', postcode: '2511CR', country_code: 'nl' })
    const ask = (number: string) => verifyConflict(house, { line: `Plein ${number}`, city: 'Den Haag', postalCode: '2511 CR', country: 'NL' })
    expect(ask('2a')).toBeNull()
    expect(ask('2A')).toBeNull()
    expect(ask('2')).toBeNull()
    expect(ask('2b')).toBe('house-number')
    const floor = candidate({ housenumber: '5', unit: '1', street: 'Herengracht', city: 'Amsterdam', postcode: '1015BA', country_code: 'nl' })
    expect(verifyConflict(floor, { line: 'Herengracht 5-1', city: 'Amsterdam', postalCode: '1015 BA', country: 'NL' })).toBeNull()
  })

  it('does not take the day in a street\'s name for the house number (#279)', () => {
    const house = candidate({ housenumber: '10', street: 'Via Quattro Novembre', city: 'Roma', postcode: '00187', country_code: 'it' })
    const ask = (line: string) => verifyConflict(house, { line, city: 'Roma', postalCode: '00187', country: 'IT' })
    expect(ask('Via 4 Novembre 10')).toBeNull()
    expect(ask('Via 4 Novembre 12')).toBe('house-number')
  })

  it('accepts either number of a Czech house, and refuses a third (#241)', () => {
    const house = candidate({ housenumber: '677/10', street: 'Vodičkova', city: 'Praha', postcode: '11000', country_code: 'cz' })
    const ask = (number: string) => verifyConflict(house, { line: `Vodičkova ${number}`, city: 'Praha', postalCode: '110 00', country: 'CZ' })
    expect(ask('10')).toBeNull()
    expect(ask('677/10')).toBeNull()
    expect(ask('677')).toBeNull()
    expect(ask('12')).toBe('house-number')
  })

  it('refuses another street, a place that is not a street, and another country', () => {
    expect(verifyConflict(candidate({ ...match, street: 'Constitution Avenue Northwest' }), whiteHouse)).toBe('street')
    expect(verifyConflict(candidate({ ...match, street: undefined }), whiteHouse)).toBe('not-a-street')
    expect(verifyConflict(candidate({ ...match, country_code: 'ca' }), whiteHouse)).toBe('country')
  })

  it('refuses an address whose postcode and city both disagree', () => {
    expect(verifyConflict(candidate({ ...match, city: 'Philadelphia', postcode: '19106' }), whiteHouse)).toBe('locality')
  })

  it('recognizes shortened town forms and register aliases when correcting a wrong postcode (#411, #406)', () => {
    expect(verifyConflict(
      candidate({ housenumber: '22006', street: 'State Highway 32', city: 'Sainte Genevieve', postcode: '63670', country_code: 'us' }),
      { line: '22006 State Hwy 32', city: 'Ste Genevieve', postalCode: '63671', country: 'US' },
    )).toBeNull()
    expect(verifyConflict(
      candidate({ housenumber: '100', street: 'Market Street', city: 'Saint Louis', postcode: '63101', country_code: 'us' }),
      { line: '100 Market St', city: 'St. Louis', postalCode: '63102', country: 'US' },
    )).toBeNull()
    expect(verifyConflict(
      candidate({ housenumber: '299', street: 'Katipunan Avenue', city: 'Quezon City', postcode: '1108', country_code: 'ph' }),
      { line: '299 Katipunan Ave', city: 'QC', postalCode: '1109', country: 'PH' },
    )).toBeNull()
    expect(verifyConflict(
      candidate({ housenumber: '10', street: 'Plein', city: '\'s-Gravenhage', postcode: '2511 CS', country_code: 'nl' }),
      { line: 'Plein 10', city: 'Den Haag', postalCode: '2512 AA', country: 'NL' },
    )).toBeNull()
  })
})

describe('verifyAddress without the key index', () => {
  /** Two streets of one name on one postcode, in two villages, each with a number 5. */
  async function twinDeps(): Promise<SuggestDeps> {
    const profile = profileFor('DE')!
    const street = (id: string, locality: string, lng: number) => ({ id, locality, lng })
    const streets = [street('11', 'Großbeeren', 13.3093), street('12', 'Diedersdorf', 13.3493)]
    const index = new MemoryStreetIndex()
    await index.createRelease('twins')
    await index.import('twins', streets.map(s => ({
      id: s.id,
      kind: 'street' as const,
      ...canonicalStreet('Lindenstraße', profile),
      locality: [foldText(s.locality)],
      postcodes: ['14979'],
      country: 'DE',
      location: { lat: 52.3555, lng: s.lng },
      importance: 100,
      display: { street: 'Lindenstraße', locality: s.locality, postcode: '14979' },
      addresses: 1,
      source: 'de-register',
    })).map(({ alt, ...doc }) => ({ ...doc, name_alt: alt })))
    await index.activate('twins')
    const blobs = new Map(streets.map(s => [s.id, encodeStreet([{ houseNumber: '5', placement: 'rooftop', sourceId: 0, latE6: fromDegrees(52.3555), lngE6: fromDegrees(s.lng), postcode: '14979' }])]))
    return {
      index,
      store: {
        async lookupStreets(refs) {
          return {
            status: 'ok',
            release: 'twins',
            streets: refs.map((r) => {
              const blob = blobs.get(String(r.id))
              if (!blob) return { id: String(r.id), found: false }
              const decoded = decodeStreet(blob, ['de-register'])
              return { id: String(r.id), found: true, addresses: 1, ...(r.houseNumber ? { match: findHouseNumber(decoded, r.houseNumber) } : { entries: decoded.entries }) }
            }),
          }
        },
      },
      attribution: sources => sources.join('; '),
    }
  }

  it('answers null when two candidates agree with the address equally, and the one the city names otherwise', async () => {
    const deps = await twinDeps()
    const tie = await verifyAddress({ line: 'Lindenstraße 5', city: 'Elsewhere', postalCode: '14979', country: 'DE' }, deps)
    expect(tie.method).toBe('search')
    expect(tie.result).toBeNull()
    const named = await verifyAddress({ line: 'Lindenstraße 5', city: 'Diedersdorf', postalCode: '14979', country: 'DE' }, deps)
    expect(named.result).toMatchObject({ city: 'Diedersdorf', confidence: 'rooftop', line: 'Lindenstraße 5' })
  })

  it('preserves formatted Blk/Lot numbers on street-level Philippine verification (#406)', async () => {
    const profile = profileFor('PH')!
    const index = new MemoryStreetIndex()
    await index.createRelease('ph-verify')
    const { name, alt } = canonicalStreet('Sampaguita Street', profile)
    await index.import('ph-verify', [{
      id: '910',
      kind: 'street' as const,
      name,
      name_alt: alt,
      locality: ['paranaque'],
      postcodes: ['1720'],
      country: 'PH',
      location: { lat: 14.455, lng: 121.025 },
      importance: 100,
      display: { street: 'Sampaguita Street', locality: 'Parañaque', region: 'Metro Manila', postcode: '1720' },
      addresses: 0,
      source: 'overture-business-ph',
    }])
    await index.activate('ph-verify')
    const res = await verifyAddress(
      { line: 'Block 5, Lot 12a Sampaguita St', city: 'Parañaque', postalCode: '1720', country: 'PH' },
      { index, store: null, attribution: sources => sources.join('; ') },
    )
    expect(res.result).toMatchObject({
      line: 'Blk 5 Lot 12A Sampaguita Street',
      city: 'Parañaque',
      postalCode: '1720',
      confidence: 'street',
    })
  })
})
