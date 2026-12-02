/**
 * A small multi-country sample: Tier 1 documents built with the real
 * index-side normalizer, and a Tier 2 store backed by the real codec. It
 * covers the four reference queries of the architecture ADR.
 */

import type { StreetLookup, StreetRef } from '../../app/Search/AddressStore'
import type { StreetDocument } from '../../app/Search/StreetIndex'
import type { AddressInput, Placement } from '../../app/Search/tier2/codec'
import { canonicalStreet } from '../../app/Search/CountryProfile'
import { foldText } from '../../app/Search/normalize'
import { profileFor } from '../../app/Search/profiles'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees } from '../../app/Search/tier2/codec'

interface SampleStreet {
  id: string
  country: string
  street: string
  locality: string
  region?: string
  postcode: string
  lat: number
  lng: number
  importance: number
  numbers: Array<[houseNumber: string, placement: Placement, northMeters: number]>
}

export const SAMPLE_STREETS: SampleStreet[] = [
  { id: '1001', country: 'US', street: 'Pennsylvania Avenue NW', locality: 'Washington', region: 'DC', postcode: '20500', lat: 38.8977, lng: -77.0365, importance: 3000, numbers: [['1600', 'rooftop', 0], ['1500', 'rooftop', -120], ['1700', 'entrance', 120]] },
  { id: '1002', country: 'US', street: 'Pennsylvania Avenue', locality: 'Pittsburgh', region: 'PA', postcode: '15222', lat: 40.4469, lng: -79.9931, importance: 5000, numbers: [['100', 'rooftop', 0], ['120', 'rooftop', 30]] },
  { id: '2001', country: 'DE', street: 'Hauptstraße', locality: 'Berlin', postcode: '10827', lat: 52.4870, lng: 13.3540, importance: 2000, numbers: [['12', 'rooftop', 0], ['14', 'rooftop', 25]] },
  { id: '3001', country: 'GB', street: 'Downing Street', locality: 'London', postcode: 'SW1A 2AA', lat: 51.5034, lng: -0.1276, importance: 4000, numbers: [['10', 'rooftop', 0], ['11', 'rooftop', 10]] },
  { id: '4001', country: 'FR', street: 'Rue de Miromesnil', locality: 'Paris', postcode: '75008', lat: 48.8737, lng: 2.3170, importance: 2500, numbers: [['8', 'rooftop', 0], ['10', 'parcel', 20]] },
]

export const SAMPLE_SOURCE = 'sample'

export function sampleDocuments(): StreetDocument[] {
  return SAMPLE_STREETS.map((s) => {
    const profile = profileFor(s.country)!
    const { name, alt } = canonicalStreet(s.street, profile)
    return {
      id: s.id,
      kind: 'street',
      name,
      name_alt: alt,
      locality: [foldText(s.locality)],
      ...(s.region ? { region: [foldText(s.region)] } : {}),
      postcodes: [s.postcode.replace(/\s+/g, '').toLowerCase()],
      country: s.country,
      location: { lat: s.lat, lng: s.lng },
      importance: s.importance,
      display: { street: s.street, locality: s.locality, ...(s.region ? { region: s.region } : {}), postcode: s.postcode },
      addresses: s.numbers.length,
      source: SAMPLE_SOURCE,
    }
  })
}

/** An in-process stand-in for `AddressStore.lookupStreets` over the sample. */
export function sampleStore(): { lookupStreets: (refs: ReadonlyArray<StreetRef>) => Promise<StreetLookup> } {
  const blobs = new Map<string, Uint8Array>()
  for (const s of SAMPLE_STREETS) {
    const input: AddressInput[] = s.numbers.map(([houseNumber, placement, north]) => ({
      houseNumber,
      placement,
      sourceId: 0,
      latE6: fromDegrees(s.lat + north / 111_320),
      lngE6: fromDegrees(s.lng),
      postcode: s.postcode,
    }))
    blobs.set(s.id, encodeStreet(input))
  }
  return {
    async lookupStreets(refs) {
      return {
        status: 'ok',
        release: 'sample',
        streets: refs.map((r) => {
          const id = String(r.id)
          const blob = blobs.get(id)
          if (!blob)
            return { id, found: false }
          const street = decodeStreet(blob, [SAMPLE_SOURCE])
          return { id, found: true, addresses: street.entries.length, ...(r.houseNumber ? { match: findHouseNumber(street, r.houseNumber) } : { entries: street.entries }) }
        }),
      }
    },
  }
}
