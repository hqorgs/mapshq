import type { StreetDocument } from '../../../app/Search/StreetIndex'
import type { SuggestDeps } from '../../../app/Search/suggest'
import type { StreetAddresses } from '../../../app/Search/tier2/build'
import type { Placement } from '../../../app/Search/tier2/codec'
import type { VerifiedConfidence, VerifyMethod } from '../../../app/Search/verify'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatPostcode } from '../../../app/Data/PostcodePatterns'
import { AddressStore } from '../../../app/Search/AddressStore'
import { canonicalStreet, formatAddress } from '../../../app/Search/CountryProfile'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { foldText } from '../../../app/Search/normalize'
import { PROFILE_COUNTRIES, profileFor } from '../../../app/Search/profiles'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { fromDegrees } from '../../../app/Search/tier2/codec'
import { verifyAddress } from '../../../app/Search/verify'

/**
 * Address verification against the labelled set (#141): one file per launch
 * country in tests/fixtures/verify, each with the streets it runs against and
 * the answer every case must get. The streets go through the real Tier 2
 * builder and the address store's workers, so the key index is read as
 * production reads it.
 */

interface FixtureStreet {
  id: string
  street: string
  locality: string
  region?: string
  postcode: string
  lat: number
  lng: number
  numbers: Array<[houseNumber: string, placement: Placement, northMeters: number]>
}

interface FixtureCase {
  name: string
  input: { line: string, city: string, postalCode: string, region?: string }
  expect: null | { street: string, houseNumber?: string, confidence: VerifiedConfidence }
}

interface Fixture {
  country: string
  streets: FixtureStreet[]
  cases: FixtureCase[]
}

const dir = join(import.meta.dir, '../../fixtures/verify')
const fixtures: Fixture[] = readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture)

/** The fixtures reuse ids per country; the release needs them unique across countries. */
const releaseId = (country: number, id: string): string => String((country + 1) * 1000 + Number(id))

const root = mkdtempSync(join(tmpdir(), 'mapshq-verify-'))
let store: AddressStore
let deps: SuggestDeps

beforeAll(async () => {
  const docs: StreetDocument[] = []
  for (const [i, fixture] of fixtures.entries()) {
    const profile = profileFor(fixture.country)!
    const streets: StreetAddresses[] = fixture.streets.map(s => ({
      id: BigInt(releaseId(i, s.id)),
      addresses: s.numbers.map(([houseNumber, placement, north]) => ({
        houseNumber,
        placement,
        latE6: fromDegrees(s.lat + north / 111_320),
        lngE6: fromDegrees(s.lng),
        postcode: s.postcode,
        source: `${fixture.country.toLowerCase()}-register`,
        street: s.street,
      })),
    })).sort((a, b) => (a.id < b.id ? -1 : 1))
    await buildAddressStore(streets, { outDir: root, shard: fixture.country.toLowerCase(), release: 'labelled' })
    for (const s of fixture.streets) {
      const { name, alt } = canonicalStreet(s.street, profile)
      docs.push({
        id: releaseId(i, s.id),
        kind: 'street',
        name,
        name_alt: alt,
        locality: [foldText(s.locality)],
        ...(s.region ? { region: [foldText(s.region)] } : {}),
        postcodes: [s.postcode.replace(/[\s-]+/g, '').toLowerCase()],
        country: fixture.country,
        location: { lat: s.lat, lng: s.lng },
        importance: 1000,
        display: { street: s.street, locality: s.locality, ...(s.region ? { region: s.region } : {}), postcode: s.postcode },
        addresses: s.numbers.length,
        source: `${fixture.country.toLowerCase()}-register`,
      })
    }
  }
  const index = new MemoryStreetIndex()
  await index.createRelease('labelled')
  await index.import('labelled', docs)
  await index.activate('labelled')
  store = await AddressStore.open({ path: root, workers: 2, timeoutMs: 5000 })
  deps = { index, store, release: 'labelled', attribution: sources => sources.join('; ') }
}, 60_000)

afterAll(async () => {
  await store?.close()
  rmSync(root, { recursive: true, force: true })
})

describe('the labelled verification set (#141)', () => {
  it('has a file for every launch country', () => {
    expect(fixtures.map(f => f.country).sort()).toEqual([...PROFILE_COUNTRIES].sort())
  })

  it('writes every address\'s key into the store', async () => {
    const lookup = await store.lookupStreetKey('DE', '10117', canonicalStreet('Friedrichstraße', profileFor('DE')!).name)
    expect(lookup).toMatchObject({ status: 'ok', supported: true })
    expect(lookup.status === 'ok' && lookup.ids).toHaveLength(1)
    // A country without the index in this release would say so.
    expect(await store.lookupStreetKey('ZZ', '10117', 'x')).toMatchObject({ status: 'ok', supported: false, ids: [] })
  })

  for (const fixture of fixtures) {
    it(`${fixture.country}: every case gets its labelled answer`, async () => {
      const failures: string[] = []
      for (const c of fixture.cases) {
        const outcome = await verifyAddress({ ...c.input, country: fixture.country }, deps)
        const got = outcome.result
        const want = c.expect
        if (!want) {
          if (got) failures.push(`${c.name}: expected no answer, got ${JSON.stringify(got)}`)
          continue
        }
        const street = fixture.streets.find(s => s.id === want.street)!
        if (!got) {
          failures.push(`${c.name}: expected ${want.confidence} on ${street.street}, got none (${outcome.method})`)
          continue
        }
        const problems: string[] = []
        if (got.confidence !== want.confidence) problems.push(`confidence ${got.confidence}`)
        if (got.city !== street.locality) problems.push(`city ${got.city}`)
        if (got.postalCode !== formatPostcode(fixture.country, street.postcode)) problems.push(`postcode ${got.postalCode}`)
        // The standard first line: the street as the data writes it, the number in the country's position.
        const line = formatAddress({ number: want.houseNumber ?? null, street: street.street }, profileFor(fixture.country)!)
        if (got.line !== line) problems.push(`line ${JSON.stringify(got.line)}, not ${JSON.stringify(line)}`)
        if (got.country !== fixture.country) problems.push(`country ${got.country}`)
        if (problems.length) failures.push(`${c.name}: ${problems.join(', ')} (${outcome.method})`)
      }
      expect(failures).toEqual([])
    })
  }

  it('answers from the key index first and searches only when the key names nothing', async () => {
    const methods = new Map<string, VerifyMethod>()
    const de = fixtures.find(f => f.country === 'DE')!
    for (const c of de.cases) methods.set(c.name, (await verifyAddress({ ...c.input, country: 'DE' }, deps)).method)
    expect(methods.get('a number on the street, written short')).toBe('key')
    expect(methods.get('a number on both streets with one key')).toBe('key')
    expect(methods.get('a wrong postcode, corrected')).toBe('search')
    expect(methods.get('a street the release does not have')).toBe('search')
  })

  it('is at least 99 percent precise on its rooftop answers', async () => {
    let rooftop = 0
    let correct = 0
    for (const fixture of fixtures) {
      for (const c of fixture.cases) {
        const got = (await verifyAddress({ ...c.input, country: fixture.country }, deps)).result
        if (got?.confidence !== 'rooftop') continue
        rooftop++
        const want = c.expect
        const street = want && fixture.streets.find(s => s.id === want.street)
        const point = street?.numbers.find(([n]) => n === want!.houseNumber)
        if (!want || want.confidence !== 'rooftop' || !street || !point) continue
        const lat = street.lat + point[2] / 111_320
        // The answer is the labelled address, at its own point (Tier 2 keeps coordinates to 1e-6 degrees).
        if (Math.abs(got.latitude - lat) < 2e-6 && Math.abs(got.longitude - street.lng) < 2e-6) correct++
      }
    }
    expect(rooftop).toBeGreaterThan(fixtures.length * 4)
    expect(correct / rooftop).toBeGreaterThanOrEqual(0.99)
  })
})
