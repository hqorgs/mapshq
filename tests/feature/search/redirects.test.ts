import type { StreetImportDocument } from '../../../app/Data/StreetDocument'
import type { StreetAddresses } from '../../../app/Search/tier2/build'
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddressStore } from '../../../app/Search/AddressStore'
import { buildRedirects, releaseStability } from '../../../app/Search/idStability'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { readStreetDocuments } from '../../../app/Search/release'
import { retrieve } from '../../../app/Search/retrieve'
import { buildAddressStore } from '../../../app/Search/tier2/build'
import { ApiError } from '../../../app/Support/ApiError'

const root = mkdtempSync(join(tmpdir(), 'mapshq-redirect-releases-'))
const A = join(root, 'a')
const B = join(root, 'b')

interface Street { id: string, name: string, lat: number, lng: number, numbers: string[] }

function street(s: Street): StreetImportDocument {
  return {
    id: s.id,
    name: s.name,
    name_alt: [],
    locality: ['paris'],
    region: ['ile de france'],
    postcodes: ['75002'],
    country: 'FR',
    location: [s.lat, s.lng],
    bbox: [s.lng - 0.001, s.lat - 0.001, s.lng + 0.001, s.lat + 0.001],
    importance: 10,
    n_addr: s.numbers.length,
    d_street: s.name.replace(/\b\w/g, c => c.toUpperCase()),
    d_locality: 'Paris',
    d_region: 'Île-de-France',
    d_postcode: '75002',
    source: 'ban',
  }
}

async function writeRelease(dir: string, release: string, streets: Street[]): Promise<void> {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'streets-fr.jsonl'), `${streets.map(s => JSON.stringify(street(s))).join('\n')}\n`)
  const tier2: StreetAddresses[] = [...streets].sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1)).map(s => ({
    id: BigInt(s.id),
    addresses: s.numbers.map((houseNumber, i) => ({
      houseNumber,
      latE6: Math.round(s.lat * 1e6) + i * 20,
      lngE6: Math.round(s.lng * 1e6),
      postcode: '75002',
      source: 'ban',
      placement: 'rooftop' as const,
    })),
  }))
  await buildAddressStore(tier2, { outDir: dir, shard: 'fr', release })
}

let index: MemoryStreetIndex
let store: AddressStore
const attribution = (sources: readonly string[]): string => sources.join(', ')
const get = (id: string) => retrieve(id, { index, store, attribution }, { maxInterpolationGapMeters: 300 })
const failure = (id: string) => get(id).then(() => null, (e: unknown) => e as ApiError)

beforeAll(async () => {
  // Release a: three streets. Release b: "rue de la paix" re-clustered under a new id
  // (without number 5), "rue disparue" removed, "rue de rivoli" unchanged, one new street.
  await writeRelease(A, 'a', [
    { id: '101', name: 'rue de la paix', lat: 48.8690, lng: 2.3310, numbers: ['1', '3', '5'] },
    { id: '102', name: 'rue de rivoli', lat: 48.8600, lng: 2.3400, numbers: ['10', '12'] },
    { id: '103', name: 'rue disparue', lat: 48.8700, lng: 2.3500, numbers: ['2'] },
  ])
  await writeRelease(B, 'b', [
    { id: '201', name: 'rue de la paix', lat: 48.8693, lng: 2.3313, numbers: ['1', '3'] },
    { id: '102', name: 'rue de rivoli', lat: 48.8600, lng: 2.3400, numbers: ['10', '12'] },
    { id: '204', name: 'rue nouvelle', lat: 48.8650, lng: 2.3450, numbers: ['4'] },
  ])
  expect(await buildRedirects(A, B, { release: 'b', previous: 'a' })).toEqual({ kept: 1, moved: 1, corrected: 0, gone: 1, carried: 0, expired: 0, rows: 2, countries: { FR: { kept: 1, moved: 1, gone: 1 } } })

  index = new MemoryStreetIndex()
  await index.createRelease('b')
  await index.import('b', readStreetDocuments(B))
  await index.activate('b')
  store = await AddressStore.open({ path: B, workers: 1, timeoutMs: 2000 })
})

afterAll(async () => {
  await store?.close()
  rmSync(root, { recursive: true, force: true })
})

describe('retrieving ids across releases (#58)', () => {
  it('serves an id the newer release still has, as it is', async () => {
    const outcome = await get('mhq:address:102:12')
    expect(outcome.currentId).toBeUndefined()
    expect(outcome.body.results[0]!.id).toBe('mhq:address:102:12')
  })

  it('answers a merged street with its successor and names the current id', async () => {
    const outcome = await get('mhq:street:101')
    expect(outcome.currentId).toBe('mhq:street:201')
    expect(outcome.body.results[0]!.id).toBe('mhq:street:201')
    expect(outcome.body.results[0]!.text).toContain('Rue De La Paix')
  })

  it('lets an address follow its street and keep its number', async () => {
    const outcome = await get('mhq:address:101:3')
    expect(outcome.currentId).toBe('mhq:address:201:3')
    expect(outcome.body.results[0]!.properties).toMatchObject({ house_number: '3', confidence: 'rooftop' })
  })

  it('answers 410 for a removed street, and for a number the successor lacks', async () => {
    expect((await failure('mhq:street:103'))?.code).toBe('gone')
    expect((await failure('mhq:address:103:2'))?.code).toBe('gone')
    expect((await failure('mhq:address:101:5'))?.code).toBe('gone')
  })

  it('answers 404 for an id no release issued, and for a number never on a kept street', async () => {
    expect((await failure('mhq:street:999'))?.code).toBe('not_found')
    expect((await failure('mhq:address:102:99'))?.code).toBe('not_found')
  })

  it('looks redirects up in the store worker, on the current release', async () => {
    expect(await store.redirect('101')).toEqual({ status: 'ok', release: 'b', found: true, successor: '201' })
    expect(await store.redirect('103')).toEqual({ status: 'ok', release: 'b', found: true, successor: null })
    expect(await store.redirect('999')).toEqual({ status: 'ok', release: 'b', found: false, successor: null })
    // A release without a table knows nothing of old ids.
    const plain = await AddressStore.open({ path: A, workers: 1, timeoutMs: 2000 })
    try {
      expect(await plain.redirect('101')).toEqual({ status: 'ok', release: 'a', found: false, successor: null })
    }
    finally {
      await plain.close()
    }
  })

  it('measures stability following the redirects', async () => {
    const result = await releaseStability(A, B)
    expect(result.streets).toMatchObject({ before: 3, kept: 2 })
    // 101:1 and 101:3 follow to 201; 101:5 and 103:2 are gone; 102's two are kept.
    expect(result.addresses).toMatchObject({ before: 6, kept: 4 })
  })
})

describe('carrying ids forward on a full release (production: build 2026-12-13.0)', () => {
  it('streams the street files instead of decompressing each one whole', async () => {
    // The largest street file of a full release decodes past the longest
    // string the engine holds ("Cannot create a string longer than
    // 2147483647 characters"); whole-file decompression stands in for it here.
    const root = mkdtempSync(join(tmpdir(), 'mapshq-redirects-stream-'))
    const from = join(root, 'a')
    const to = join(root, 'b')
    for (const [dir, id] of [[from, '301'], [to, '302']] as const) {
      mkdirSync(dir, { recursive: true })
      const doc = street({ id, name: 'rue de la paix', lat: 48.869, lng: 2.331, numbers: ['1'] })
      writeFileSync(join(dir, 'streets-fr.jsonl.zst'), Bun.zstdCompressSync(Buffer.from(`${JSON.stringify(doc)}\n`)))
    }
    const whole = spyOn(Bun, 'zstdDecompressSync').mockImplementation(() => {
      throw new RangeError('Cannot create a string longer than 2147483647 characters')
    })
    try {
      expect(await buildRedirects(from, to, { release: 'b', previous: 'a' })).toMatchObject({ kept: 0, moved: 1, gone: 0 })
      expect((await releaseStability(from, to)).streets.kept).toBe(1)
    }
    finally {
      whole.mockRestore()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
