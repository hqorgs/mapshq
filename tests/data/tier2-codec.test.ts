import type { AddressInput, Placement } from '../../app/Search/tier2/codec'
import type { StreetAddresses } from '../../app/Search/tier2/build'
import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canonicalStreetKey, streetId, streetIdOfKey, StreetIdRegistry } from '../../app/Data/StreetKey'
import { assertSameAddresses, buildAddressStore, groupStagedRows } from '../../app/Search/tier2/build'
import { decodeStreet, encodeStreet, entryCount, findHouseNumber, parseHouseNumber, scanHouseNumber, Tier2FormatError, TIER2_FORMAT_VERSION, toAddresses } from '../../app/Search/tier2/codec'

/** Deterministic PRNG (mulberry32) so a failing fuzz case reproduces. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SUFFIXES = ['', '', '', '', '', '', 'bis', 'ter', 'a', 'b', 'A', ' 1/2', '/56', '-45', ' bis']
const ODD_NUMBERS = ['S/N', 'SN', 'N/A', '012', '0', 'A12', '1234567890', '12-14', '7 Bis', 'Lot 4', '', 'Ⅻ', '١٢']
const PLACES: Placement[] = ['rooftop', 'rooftop', 'rooftop', 'entrance', 'parcel']

/** A street that looks like real data: numbers ascending on both sides, a few suffixes, units and odd values. */
function syntheticStreet(r: () => number, sources: number): AddressInput[] {
  const out: AddressInput[] = []
  const n = 1 + Math.floor(r() ** 3 * 400)
  const lat = Math.round((r() * 170 - 85) * 1e6)
  const lng = Math.round((r() * 358 - 179) * 1e6)
  const postcodes = [String(10000 + Math.floor(r() * 89999)), String(10000 + Math.floor(r() * 89999))]
  const source = Math.floor(r() * sources)
  for (let i = 0; i < n; i++) {
    const number = 1 + Math.floor(i * (1 + r()))
    const houseNumber = r() < 0.01 ? ODD_NUMBERS[Math.floor(r() * ODD_NUMBERS.length)]! : `${number}${SUFFIXES[Math.floor(r() * SUFFIXES.length)]}`
    const base: AddressInput = {
      houseNumber,
      latE6: lat + Math.round((r() - 0.5) * 4000) + i * 90,
      lngE6: lng + Math.round((r() - 0.5) * 4000) + (number % 2) * 300,
      postcode: r() < 0.97 ? postcodes[r() < 0.9 ? 0 : 1] : null,
      sourceId: r() < 0.9 ? source : Math.floor(r() * sources),
      placement: PLACES[Math.floor(r() * PLACES.length)]!,
    }
    if (r() < 0.05) {
      const units = 1 + Math.floor(r() * 6)
      const withBase = r() < 0.5
      if (withBase) out.push(base)
      for (let u = 0; u < units; u++) out.push({ ...base, unit: r() < 0.5 ? `Apt ${u + 1}` : `${u + 1}${'ABC'[u % 3]}`, latE6: base.latE6 + (r() < 0.7 ? 0 : Math.round((r() - 0.5) * 40)) })
    }
    else {
      out.push(base)
    }
    if (r() < 0.01) out.push({ ...base }) // an exact duplicate from a second record
  }
  if (r() < 0.05) {
    const from = 1 + 2 * Math.floor(r() * 300)
    out.push({ houseNumber: String(from), latE6: lat, lngE6: lng, postcode: postcodes[0], sourceId: source, placement: 'range', range: { end: from + 98, parity: r() < 0.5 ? 'odd' : 'all', endLatE6: lat + 900, endLngE6: lng - 400 } })
  }
  return out
}

const tmp = mkdtempSync(join(tmpdir(), 'mapshq-tier2-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('street key', () => {
  it('pins XXH64 to its reference vectors', () => {
    expect(Bun.hash.xxHash64('abc')).toBe(0x44BC2CF5AD770999n)
    expect(Bun.hash.xxHash64('')).toBe(0xEF46DB3751D8E999n)
  })

  it('folds every part with the shared normalizer', () => {
    expect(canonicalStreetKey({ country: 'fr', region: 'Île-de-France', locality: 'Paris', street: 'Rue de l\'Église' })).toBe('FR|ile de france|paris|rue de l eglise')
    expect(streetId({ country: 'FR', region: 'ILE DE FRANCE', locality: 'paris', street: 'RUE DE L EGLISE' }))
      .toBe(streetId({ country: 'fr', region: 'Île-de-France', locality: 'Paris', street: 'Rue de l\'Église' }))
  })

  it('is a positive 63-bit integer, distinct per street', () => {
    const a = streetIdOfKey('FR|ile de france|paris|rue de rivoli')
    const b = streetIdOfKey('FR|ile de france|paris|rue de rivol')
    expect(a).toBeGreaterThanOrEqual(0n)
    expect(a < (1n << 63n)).toBe(true)
    expect(a).not.toBe(b)
  })

  it('accepts a repeated key and counts distinct streets', () => {
    const registry = new StreetIdRegistry()
    const id = registry.add({ country: 'DE', region: 'Berlin', locality: 'Berlin', street: 'Unter den Linden' })
    expect(registry.add({ country: 'de', region: 'berlin', locality: 'BERLIN', street: 'unter den linden' })).toBe(id)
    registry.add({ country: 'DE', region: 'Berlin', locality: 'Berlin', street: 'Friedrichstraße' })
    expect(registry.size).toBe(2)
  })
})

describe('house number parsing', () => {
  it('splits number and suffix and renders them back exactly', () => {
    expect(parseHouseNumber('12bis')).toEqual({ number: 12, suffix: 'bis' })
    expect(parseHouseNumber('7')).toEqual({ number: 7, suffix: '' })
    expect(parseHouseNumber('12 1/2')).toEqual({ number: 12, suffix: ' 1/2' })
    expect(parseHouseNumber('0')).toEqual({ number: 0, suffix: '' })
    for (const raw of [...ODD_NUMBERS, '12bis', '7', '45/56', '3-45']) {
      const entry = decodeStreet(encodeStreet([{ houseNumber: raw, latE6: 1, lngE6: 2, sourceId: 0, placement: 'rooftop' }])).entries[0]!
      expect(entry.houseNumber).toBe(raw)
    }
  })
})

describe('tier 2 codec', () => {
  it('round-trips a whole synthetic country losslessly', () => {
    const r = rng(35)
    let addresses = 0
    let bytes = 0
    for (let s = 0; s < 3000; s++) {
      const street = syntheticStreet(r, 12)
      const blob = encodeStreet(street)
      const decoded = decodeStreet(blob)
      assertSameAddresses(BigInt(s), street, toAddresses(decoded.entries))
      expect(entryCount(blob)).toBe(decoded.entries.length)
      for (const e of decoded.entries) {
        expect(e.placement).toBeDefined()
        expect(Number.isInteger(e.sourceId)).toBe(true)
      }
      addresses += street.length
      bytes += blob.length
    }
    expect(addresses).toBeGreaterThan(100_000)
    // Synthetic points are scattered far more than real ones; real data is measured in B5.
    expect(bytes / addresses).toBeLessThan(12)
  })

  it('keeps entries sorted by number and suffix', () => {
    const { entries } = decodeStreet(encodeStreet(syntheticStreet(rng(7), 3)))
    for (let i = 1; i < entries.length; i++) {
      const [a, b] = [entries[i - 1]!, entries[i]!]
      expect(a.number < b.number || (a.number === b.number && a.suffix <= b.suffix)).toBe(true)
    }
  })

  it('fuzz: random streets survive the round trip', () => {
    const r = rng(8)
    const chars = 'abz09 /-\'.ÉßЖ漢\u0000'
    const text = (max: number): string => Array.from({ length: Math.floor(r() * max) }, () => chars[Math.floor(r() * chars.length)]).join('')
    for (let i = 0; i < 2000; i++) {
      const n = 1 + Math.floor(r() * 30)
      const street: AddressInput[] = Array.from({ length: n }, () => ({
        houseNumber: r() < 0.7 ? `${Math.floor(r() * 2000)}${r() < 0.3 ? text(4) : ''}` : text(8),
        unit: r() < 0.2 ? text(5) || 'x' : null,
        latE6: Math.round((r() * 2 - 1) * 90e6),
        lngE6: Math.round((r() * 2 - 1) * 180e6),
        postcode: r() < 0.5 ? text(6) || null : null,
        sourceId: Math.floor(r() * 40),
        placement: PLACES[Math.floor(r() * PLACES.length)]!,
      }))
      assertSameAddresses(BigInt(i), street, toAddresses(decodeStreet(encodeStreet(street)).entries))
    }
  })

  it('fuzz: corrupted blobs fail with a format error, never anything else', () => {
    const r = rng(9)
    const blob = encodeStreet(syntheticStreet(rng(10), 9))
    for (let i = 0; i < 3000; i++) {
      const bad = blob.slice(0, Math.max(1, Math.floor(r() * blob.length * 1.1)))
      for (let k = 0; k < 3; k++) bad[1 + Math.floor(r() * (bad.length - 1))] = Math.floor(r() * 256)
      try {
        decodeStreet(bad)
      }
      catch (error) {
        expect(error).toBeInstanceOf(Tier2FormatError)
      }
    }
  })

  it('rejects an unknown format version', () => {
    const blob = encodeStreet([{ houseNumber: '1', latE6: 0, lngE6: 0, sourceId: 0, placement: 'rooftop' }])
    expect(blob[0]).toBe(TIER2_FORMAT_VERSION)
    blob[0] = TIER2_FORMAT_VERSION + 1
    expect(() => decodeStreet(blob)).toThrow(Tier2FormatError)
    expect(() => entryCount(blob)).toThrow(Tier2FormatError)
  })

  it('rejects inputs it cannot store', () => {
    const ok: AddressInput = { houseNumber: '1', latE6: 0, lngE6: 0, sourceId: 0, placement: 'rooftop' }
    expect(() => encodeStreet([{ ...ok, latE6: 91e6 }])).toThrow(Tier2FormatError)
    expect(() => encodeStreet([{ ...ok, latE6: 1.5 }])).toThrow(Tier2FormatError)
    expect(() => encodeStreet([{ ...ok, placement: 'range' }])).toThrow(Tier2FormatError)
    expect(() => encodeStreet([{ ...ok, sourceId: -1 }])).toThrow(Tier2FormatError)
  })

  it('reports a source slug and placement for every entry', () => {
    const blob = encodeStreet(Array.from({ length: 20 }, (_, i) => ({ houseNumber: String(i + 1), latE6: i, lngE6: i, sourceId: i % 10, placement: 'entrance' as const })))
    const sources = Array.from({ length: 10 }, (_, i) => `src-${i}`)
    for (const e of decodeStreet(blob, sources).entries) {
      expect(e.source).toBe(`src-${e.sourceId}`)
      expect(e.placement).toBe('entrance')
    }
  })
})

describe('house number search', () => {
  const street: AddressInput[] = [
    ...[1, 3, 5, 9, 11].map(n => ({ houseNumber: String(n), latE6: n * 100, lngE6: 0, sourceId: 0, placement: 'rooftop' as const })),
    ...[2, 4, 8].map(n => ({ houseNumber: String(n), latE6: n * 100, lngE6: 50, sourceId: 0, placement: 'parcel' as const })),
    { houseNumber: '3bis', latE6: 333, lngE6: 0, sourceId: 0, placement: 'rooftop' },
    { houseNumber: '101', latE6: 10_100, lngE6: 0, sourceId: 1, placement: 'range', range: { end: 199, parity: 'odd', endLatE6: 19_900, endLngE6: 0 } },
  ]
  const blob = encodeStreet(street)
  const decoded = decodeStreet(blob)

  it('finds an exact number, with and without a suffix', () => {
    expect(findHouseNumber(decoded, '5').exact.map(e => e.houseNumber)).toEqual(['5'])
    expect(findHouseNumber(decoded, '3BIS').exact.map(e => e.houseNumber)).toEqual(['3bis'])
    expect(findHouseNumber(decoded, '3').exact.map(e => e.houseNumber)).toEqual(['3'])
  })

  it('brackets a missing number with same-parity neighbours', () => {
    const m = findHouseNumber(decoded, '7')
    expect(m.exact).toEqual([])
    expect(m.below?.houseNumber).toBe('5')
    expect(m.above?.houseNumber).toBe('9')
    const even = findHouseNumber(decoded, '6')
    expect(even.below?.houseNumber).toBe('4')
    expect(even.above?.houseNumber).toBe('8')
  })

  it('finds the block of a number in two parts, by both (#493)', () => {
    const span = (houseNumber: string, end: number) => ({ houseNumber, latE6: end, lngE6: 0, sourceId: 1, placement: 'range' as const, range: { end, parity: 'even' as const, endLatE6: end, endLngE6: 9 } })
    const blob = encodeStreet([span('94-500', 598), span('94-432', 498), span('90-2', 40), span('90', 98)])
    for (const match of [(n: string) => findHouseNumber(decodeStreet(blob), n), (n: string) => scanHouseNumber(blob, n)]) {
      const found = (n: string) => [match(n).range?.houseNumber, match(n).rangeNumber]
      expect(found('94-456')).toEqual(['94-432', 456])
      expect(found('94-600')).toEqual(['90', undefined])
      expect(found('90-30')).toEqual(['90-2', 30])
      // A whole number is on the block of whole numbers, and no other.
      expect(found('94')).toEqual(['90', undefined])
      expect(found('456')).toEqual([undefined, undefined])
      expect(found('93-456')).toEqual([undefined, undefined])
    }
    expect(decodeStreet(blob).entries.map(e => [e.houseNumber, e.range!.end])).toEqual([['90', 98], ['90-2', 40], ['94-432', 498], ['94-500', 598]])
  })

  it('finds a covering range of the right parity', () => {
    expect(findHouseNumber(decoded, '151').range?.range?.end).toBe(199)
    expect(findHouseNumber(decoded, '150').range).toBeUndefined()
    expect(findHouseNumber(decoded, '201').range).toBeUndefined()
  })

  it('scanning the blob agrees with binary search on the decoded street', () => {
    for (let n = 0; n < 220; n++) {
      for (const s of ['', 'bis']) {
        const a = findHouseNumber(decoded, `${n}${s}`)
        const b = scanHouseNumber(blob, `${n}${s}`)
        expect(b.exact.map(e => e.houseNumber)).toEqual(a.exact.map(e => e.houseNumber))
        expect(b.below?.houseNumber).toBe(a.below?.houseNumber)
        expect(b.above?.houseNumber).toBe(a.above?.houseNumber)
        expect(b.range?.houseNumber).toBe(a.range?.houseNumber)
      }
    }
  })
})

describe('address store builder', () => {
  const r = rng(49)
  const streets: StreetAddresses[] = Array.from({ length: 400 }, (_, i) => ({
    id: BigInt(i) * 7_919_000_000_000n + 5n,
    addresses: syntheticStreet(r, 4).map(a => ({ ...a, source: `src-${a.sourceId}` })),
  }))

  it('writes a store that passes quick_check, with the format version in file and manifest', async () => {
    const result = await buildAddressStore(streets, { outDir: tmp, shard: 'zz', release: 'test-1' })
    expect(result.manifest.quickCheck).toBe('ok')
    expect(result.manifest.formatVersion).toBe(TIER2_FORMAT_VERSION)
    expect(result.manifest.streets).toBe(400)
    // Every entry is verified; a range is an entry, not an address.
    expect(result.manifest.ranges).toBe(streets.flatMap(s => s.addresses).filter(a => a.range).length)
    expect(result.verified).toBe(result.manifest.addresses + result.manifest.ranges)
    const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8'))
    expect(manifest.sha256).toBe(new Bun.CryptoHasher('sha256').update(readFileSync(result.path)).digest('hex'))

    const db = new Database(result.path, { readonly: true, safeIntegers: true })
    const { n, bytes } = db.query('SELECT count(*) AS n, sum(length(hn)) AS bytes FROM street').get() as { n: bigint, bytes: bigint }
    expect(Number(n)).toBe(400)
    expect(Number(bytes)).toBe(result.blobBytes)
    expect(Number((db.query('PRAGMA user_version').get() as { user_version: bigint }).user_version)).toBe(TIER2_FORMAT_VERSION)
    const sources = (db.query('SELECT slug FROM source ORDER BY id').all() as Array<{ slug: string }>).map(s => s.slug)
    const last = streets.at(-1)!
    const row = db.query('SELECT hn FROM street WHERE id = ?').get(last.id) as { hn: Uint8Array }
    const decoded = decodeStreet(row.hn, sources)
    expect(decoded.entries.every(e => e.source === `src-${e.sourceId}` || sources.includes(e.source!))).toBe(true)
    expect(toAddresses(decoded.entries).length).toBe(last.addresses.length)
    db.close()
  })

  it('refuses unsorted or repeated street ids', async () => {
    const repeated = [streets[0]!, { ...streets[1]!, id: streets[0]!.id }]
    await expect(buildAddressStore(repeated, { outDir: tmp, shard: 'dup' })).rejects.toThrow(/strictly ascending/)
  })

  it('groups staged rows into streets', async () => {
    const row = { unit: null, postcode: '75001', lat_e6: 1, lng_e6: 2, placement: 'rooftop' as const, source: 's', range_end: null, range_parity: null, range_end_lat_e6: null, range_end_lng_e6: null }
    const grouped = []
    for await (const s of groupStagedRows([{ ...row, street_id: '9223372036854775807', house_number: '1' }, { ...row, street_id: '9223372036854775807', house_number: '2' }, { ...row, street_id: '10', house_number: '1' }])) grouped.push(s)
    expect(grouped.map(s => [s.id, s.addresses.length])).toEqual([[9223372036854775807n, 2], [10n, 1]])
  })
})
