import type { AddressInput } from '../../../app/Search/tier2/codec'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddressStore } from '../../../app/Search/AddressStore'
import { encodeFeatureId } from '../../../app/Search/FeatureId'
import { releaseStability } from '../../../app/Search/idStability'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { PROFILE_COUNTRIES, profileFor } from '../../../app/Search/profiles'
import { houseNumberForms, readRegistryNumber } from '../../../app/Search/registryNumber'
import { readStreetDocuments } from '../../../app/Search/release'
import { resolveHouseNumber } from '../../../app/Search/resolveHouseNumber'
import { retrieve } from '../../../app/Search/retrieve'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees, scanHouseNumber, toAddresses } from '../../../app/Search/tier2/codec'

// Real houses of Vodičkova in Prague (ČÚZK via Overture 2026-11-18.0), registry number first.
const HOUSES: Array<[string, number, number]> = [
  ['1/3', 50.078354, 14.4214],
  ['13/7', 50.078857, 14.421731],
  ['677/10', 50.078979, 14.422099],
  ['678/12', 50.079147, 14.422266],
  ['736/17', 50.080265, 14.423453],
  ['1277/19', 50.080475, 14.42371],
  ['2108/39a', 50.081917, 14.424588],
]
const address = ([houseNumber, lat, lng]: [string, number, number]): AddressInput => ({ houseNumber, latE6: fromDegrees(lat), lngE6: fromDegrees(lng), sourceId: 0, placement: 'rooftop', postcode: '11000' })
const street = HOUSES.map(address)

/** Both search paths the reader uses, resolved; they must agree. */
function ask(houseNumber: string, houses = street, registryNumbers = true) {
  const blob = encodeStreet(houses, { registryNumbers })
  const [a, b] = [findHouseNumber(decodeStreet(blob, ['cz']), houseNumber), scanHouseNumber(blob, houseNumber, ['cz'])]
    .map(match => resolveHouseNumber({ match, houseNumber, maxInterpolationGapMeters: 300 }))
  expect(a).toEqual(b!)
  return { number: a!.houseNumber, confidence: a!.confidence, lat: a!.location?.lat }
}

describe('two-part house numbers (#241)', () => {
  it('reads a registry number and a street number', () => {
    expect(readRegistryNumber('677/10')).toEqual({ registry: '677', number: 10, suffix: '' })
    expect(readRegistryNumber('514/22A')).toEqual({ registry: '514', number: 22, suffix: 'A' })
    for (const other of ['677', '10a', '12-14', '0/5', '5/0', 'S/N', '1/2/3', ''])
      expect(readRegistryNumber(other)).toBeNull()
    expect(houseNumberForms('677/10')).toEqual(['677/10', '10', '677'])
    expect(houseNumberForms('57')).toEqual(['57'])
  })

  it('only Czechia and Slovakia have them', () => {
    expect(PROFILE_COUNTRIES.filter(cc => profileFor(cc)!.registryNumbers).sort()).toEqual(['CZ', 'SK'])
  })

  it('stores a street in the order of its street numbers and gives every address back as written', () => {
    const { entries } = decodeStreet(encodeStreet(street, { registryNumbers: true }))
    expect(entries.map(e => e.number)).toEqual([3, 7, 10, 12, 17, 19, 39])
    expect(toAddresses(entries).map(a => a.houseNumber).sort()).toEqual(HOUSES.map(h => h[0]).sort())
  })

  it('finds a house by its street number, by both numbers and by its registry number', () => {
    for (const typed of ['17', '736/17', '736'])
      expect(ask(typed)).toEqual({ number: '736/17', confidence: 'rooftop', lat: 50.080265 })
    for (const typed of ['39a', '39 A', '2108/39a', '2108'])
      expect(ask(typed).number).toBe('2108/39a')
  })

  it('prefers the street number when a registry number is the same', () => {
    // 1/3 has the registry number 1, 13/7 has 13; 12 is a street number here.
    expect(ask('12').number).toBe('678/12')
    expect(ask('13').number).toBe('13/7')
    expect(ask('7').number).toBe('13/7')
  })

  it('never calls two numbers that disagree an exact match', () => {
    expect(ask('999/17')).toEqual({ number: '999/17', confidence: 'interpolated', lat: 50.080265 })
    expect(ask('736/99')).toEqual({ number: '736/99', confidence: 'interpolated', lat: 50.080265 })
  })

  it('estimates a missing number between its neighbours along the street', () => {
    const { confidence, lat } = ask('9')
    expect(confidence).toBe('interpolated')
    expect(lat).toBeGreaterThan(50.078857)
    expect(lat).toBeLessThan(50.080265)
  })

  it('leaves `12/3` alone in other countries, where it is a flat or a fraction', () => {
    const houses = [address(['12/3', 52.1, 21]), address(['3', 52.2, 21])]
    expect(ask('12/3', houses, false).lat).toBe(52.1)
    expect(ask('3', houses, false).lat).toBe(52.2)
    expect(decodeStreet(encodeStreet(houses)).entries.map(e => e.houseNumber)).toEqual(['3', '12/3'])
  })
})

const VODICKOVA = {
  id: '7', name: 'vodickova', name_alt: [], locality: ['praha'], region: [], country: 'CZ', postcodes: ['11000'],
  location: [50.0802, 14.4235], bbox: [14.421, 50.078, 14.425, 50.082], importance: 1, n_addr: HOUSES.length,
  d_street: 'Vodičkova', d_locality: 'Praha', d_region: '', d_postcode: '11000', source: 'overture-cz',
}

describe('a store built for a country', () => {
  let root: string
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'registry-number-')) })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const build = async (name: string, houses: AddressInput[]): Promise<string> => {
    const outDir = join(root, name)
    const toStreet = (a: AddressInput) => ({ houseNumber: a.houseNumber, unit: a.unit ?? null, latE6: a.latE6, lngE6: a.lngE6, postcode: a.postcode ?? null, source: 'overture-cz', placement: a.placement })
    await buildAddressStore([{ id: 7n, addresses: houses.map(toStreet) }], { outDir, shard: 'cz', verify: true })
    await Bun.write(join(outDir, 'streets-eu-central.jsonl.zst'), Bun.zstdCompressSync(Buffer.from(`${JSON.stringify(VODICKOVA)}\n`)))
    return outDir
  }

  it('keeps the ids that named only the registry number', async () => {
    const before = await build('before', HOUSES.map(([n, lat, lng]) => {
      const [registry, number] = n.split('/') as [string, string]
      return { ...address([registry, lat, lng]), unit: number }
    }).flatMap(a => [a, { ...a, unit: null }]))
    const after = await build('after', street)
    const { addresses } = await releaseStability(before, after)
    expect(addresses.before).toBe(HOUSES.length)
    expect(addresses.share).toBe(1)
  })

  it('answers old ids with the house and both its numbers', async () => {
    const dir = await build('live', street)
    const index = new MemoryStreetIndex()
    await index.createRelease('live')
    await index.import('live', readStreetDocuments(dir))
    await index.activate('live')
    const store = await AddressStore.open({ path: dir, workers: 1, timeoutMs: 2000 })
    try {
      for (const ref of [{ number: '736/17' }, { number: '736' }, { number: '736', unit: '17' }]) {
        const { body } = await retrieve(encodeFeatureId({ kind: 'address', id: '7', ...ref }), { index, store, attribution: () => '' }, { maxInterpolationGapMeters: 300 })
        const { housenumber, unit, confidence } = body.results[0]!.properties as Record<string, unknown>
        expect({ housenumber, unit, confidence }).toEqual({ housenumber: '736/17', unit: null, confidence: 'rooftop' })
      }
    }
    finally {
      await store.close()
    }
  })
})
