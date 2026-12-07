import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAddressStore, groupStagedRows } from '../../../app/Search/tier2/build'
import { openStoreFile } from '../../../app/Search/tier2/reader'
import { verifyKeyOf } from '../../../app/Search/tier2/verifyKey'

/**
 * The verification key (#141): the builder and `POST /v1/verify` key an
 * address with one function, so every way of writing the same street and
 * postcode is the same key.
 */

describe('verifyKeyOf', () => {
  it('is the same key however the street type and the postcode are written', () => {
    expect(verifyKeyOf('DE', '10117', 'Friedrichstr.')).toEqual(verifyKeyOf('DE', '10117', 'Friedrichstraße'))
    expect(verifyKeyOf('DE', '10117', 'Friedrich-Straße')).toEqual(verifyKeyOf('DE', '10117', 'Friedrichstraße'))
    expect(verifyKeyOf('AT', '2380', 'Hauptpl.')).toEqual(verifyKeyOf('AT', '2380', 'Hauptplatz'))
    expect(verifyKeyOf('US', '20500', 'Pennsylvania Ave NW')).toEqual(verifyKeyOf('US', '20500', 'Pennsylvania Avenue Northwest'))
    expect(verifyKeyOf('GB', 'sw1a2aa', 'Downing St')).toEqual(verifyKeyOf('GB', 'SW1A 2AA', 'Downing Street'))
    expect(verifyKeyOf('PL', '00024', 'Al. Jerozolimskie')).toEqual(verifyKeyOf('PL', '00-024', 'Aleje Jerozolimskie'))
    expect(verifyKeyOf('LU', 'L-1930', 'Av. de la Liberté')).toEqual(verifyKeyOf('LU', '1930', 'Avenue de la Liberté'))
    expect(verifyKeyOf('GB', 'SW1A 2AA', 'Downing Street')).toEqual({ postcode: 'sw1a2aa', name: 'downing st' })
  })

  it('has no key without a full postcode of the country or without a street name', () => {
    expect(verifyKeyOf('GB', 'SW1A', 'Downing Street')).toBeNull()
    expect(verifyKeyOf('DE', '1011', 'Friedrichstraße')).toBeNull()
    expect(verifyKeyOf('DE', '10117', '')).toBeNull()
    expect(verifyKeyOf('DE', null, 'Friedrichstraße')).toBeNull()
    expect(verifyKeyOf('ZZ', '10117', 'Friedrichstraße')).toBeNull()
  })
})

describe('the street_key table', () => {
  it('holds one row per postcode and spelling written on a street, and nothing for addresses without both', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mapshq-street-key-'))
    try {
      const row = (street_id: string, house_number: string, postcode: string | null, street: string | null) => ({
        street_id,
        house_number,
        unit: null,
        postcode,
        lat_e6: 52_517_000,
        lng_e6: 13_388_900,
        placement: 'rooftop' as const,
        source: 'de-register',
        range_end: null,
        range_parity: null,
        range_end_lat_e6: null,
        range_end_lng_e6: null,
        street,
      })
      const { manifest, path } = await buildAddressStore(groupStagedRows([
        row('1', '12', '10117', 'Friedrichstraße'),
        row('1', '14', '10117', 'Friedrichstr.'),
        row('1', '200', '10115', 'Friedrichstraße'),
        row('1', '16', null, 'Friedrichstraße'),
        row('2', '1', '10117', null),
      ]), { outDir: dir, shard: 'de' })
      expect(manifest.streetKeys).toBe(2)
      const file = openStoreFile(path)
      try {
        const ids = (postcode: string, name: string): string[] => (file.streetKey!.all(postcode, name) as Array<{ street_id: bigint }>).map(r => String(r.street_id))
        const key = verifyKeyOf('DE', '10117', 'Friedrichstraße')!
        expect(ids(key.postcode, key.name)).toEqual(['1'])
        expect(ids('10115', key.name)).toEqual(['1'])
        expect(ids('10117', 'x')).toEqual([])
      }
      finally {
        file.close()
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
