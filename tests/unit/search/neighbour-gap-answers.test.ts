import type { AddressInput } from '../../../app/Search/tier2/codec'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddressStore } from '../../../app/Search/AddressStore'
import { canonicalStreet } from '../../../app/Search/CountryProfile'
import { encodeFeatureId } from '../../../app/Search/FeatureId'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { profileFor } from '../../../app/Search/profiles'
import { readStreetDocuments } from '../../../app/Search/release'
import { retrieve } from '../../../app/Search/retrieve'
import { suggest } from '../../../app/Search/suggest'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { fromDegrees } from '../../../app/Search/tier2/codec'
import { verifyAddress } from '../../../app/Search/verify'

const CONFIG = { minLength: 2, deadlineMs: 1500, candidatesPerHypothesis: 20, probeStreets: 10, maxInterpolationGapMeters: 300 }
/** Two houses of one postcode, 445 m apart: more than the general limit, less than Germany's own (#416). Austria has none. */
const houses = (lat: number, postcode: string): AddressInput[] => [['10', lat], ['20', lat + 0.004]].map(([houseNumber, at]) =>
  ({ houseNumber: String(houseNumber), latE6: fromDegrees(Number(at)), lngE6: fromDegrees(14), sourceId: 0, placement: 'rooftop', postcode }))
const STREETS = [
  { id: '1', country: 'DE', shard: 'de', town: 'Musterdorf', postcode: '01917', lat: 51 },
  { id: '2', country: 'AT', shard: 'at', town: 'Beispieldorf', postcode: '3970', lat: 48 },
]

/** As a build writes the name: `linden weg`. */
const spelling = (country: string) => {
  const { name, alt } = canonicalStreet('Lindenweg', profileFor(country)!)
  return { name, name_alt: alt }
}

describe('a house between neighbours 445 m apart (#416)', () => {
  let dir: string
  let store: AddressStore
  const index = new MemoryStreetIndex()

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'neighbour-gap-'))
    for (const s of STREETS) {
      const addresses = houses(s.lat, s.postcode).map(a => ({ houseNumber: a.houseNumber, unit: null, latE6: a.latE6, lngE6: a.lngE6, postcode: s.postcode, source: `overture-${s.shard}`, placement: a.placement, street: 'Lindenweg' }))
      await buildAddressStore([{ id: BigInt(s.id), addresses }], { outDir: dir, shard: s.shard, verify: true })
    }
    const documents = STREETS.map(s => ({
      id: s.id, ...spelling(s.country), locality: [s.town.toLowerCase()], region: [], country: s.country, postcodes: [s.postcode],
      location: [s.lat + 0.002, 14], bbox: [14, s.lat, 14, s.lat + 0.004], importance: 1, n_addr: 2,
      d_street: 'Lindenweg', d_locality: s.town, d_region: '', d_postcode: s.postcode, source: `overture-${s.shard}`,
    }))
    await Bun.write(join(dir, 'streets-eu-central.jsonl.zst'), Bun.zstdCompressSync(Buffer.from(`${documents.map(d => JSON.stringify(d)).join('\n')}\n`)))
    await index.createRelease('live')
    await index.import('live', readStreetDocuments(dir))
    await index.activate('live')
    store = await AddressStore.open({ path: dir, workers: 1, timeoutMs: 2000 })
  })
  afterAll(async () => {
    await store?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const deps = () => ({ index, store, attribution: () => '' })
  const [germany, austria] = STREETS as [typeof STREETS[number], typeof STREETS[number]]

  it('is estimated by search where the country was measured, and nowhere else', async () => {
    const ask = async (s: typeof germany) => {
      const { body } = await suggest({ q: `Lindenweg 14, ${s.postcode} ${s.town}`, params: { countries: [s.country], limit: 3 } } as never, deps() as never, CONFIG as never)
      const { properties, center } = body.results[0]!
      const { confidence, accuracy, housenumber } = properties as Record<string, unknown>
      return { confidence, accuracy, housenumber, lat: Number(center.lat.toFixed(4)) }
    }
    expect(await ask(germany)).toEqual({ confidence: 'interpolated', accuracy: 'interpolated', housenumber: '14', lat: 51.0016 })
    // The street, at number 10 and without the number asked for (#417).
    expect(await ask(austria)).toEqual({ confidence: 'street', accuracy: 'nearest', housenumber: null, lat: 48 })
  })

  it('is the same house to retrieve', async () => {
    const id = (s: typeof germany): string => encodeFeatureId({ kind: 'address', id: s.id, number: '14' })
    const { body } = await retrieve(id(germany), deps() as never, { maxInterpolationGapMeters: 300 })
    expect(body.results[0]!.properties).toMatchObject({ confidence: 'interpolated', accuracy: 'interpolated', housenumber: '14' })
    expect(body.results[0]!.center.lat).toBeCloseTo(51.0016, 5)
    expect(await retrieve(id(austria), deps() as never, { maxInterpolationGapMeters: 300 }).catch((e: unknown) => (e as { code?: string }).code)).toBe('not_found')
  })

  it('is the same to verify, by its key', async () => {
    const verify = (s: typeof germany) => verifyAddress({ line: 'Lindenweg 14', city: s.town, postalCode: s.postcode, country: s.country }, deps() as never, CONFIG as never)
    const [measured, other] = [await verify(germany), await verify(austria)]
    expect([measured.method, measured.result?.confidence]).toEqual(['key', 'interpolated'])
    expect([other.method, other.result?.confidence, other.result?.latitude]).toEqual(['key', 'street', 48])
  })
})
