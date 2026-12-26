import type { StreetAddresses } from '../../../app/Search/tier2/build'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddressStore, AddressStoreError, restartDelayMs } from '../../../app/Search/AddressStore'
import { lagMonitor } from '../../../app/Search/EventLoopLag'
import { buildAddressStore, manifestFileName } from '../../../app/Search/tier2/build'
import { openStoreFile } from '../../../app/Search/tier2/reader'

const root = mkdtempSync(join(tmpdir(), 'mapshq-store-'))
const A = join(root, 'release-a')
const B = join(root, 'release-b')

/** 200 streets; in release B every street has one more house number, so results tell the releases apart. */
function streets(extra: boolean): StreetAddresses[] {
  return Array.from({ length: 200 }, (_, s) => ({
    id: BigInt(s + 1) * 1_000_003n,
    addresses: Array.from({ length: 30 + (extra ? 1 : 0) }, (_, i) => ({
      houseNumber: String(i * 2 + 1),
      latE6: 48_850_000 + s * 1000 + i * 30,
      lngE6: 2_350_000 + s * 1000,
      postcode: '75001',
      source: s % 2 ? 'ban' : 'osm',
      placement: 'rooftop' as const,
    })),
  }))
}

const ids = (n: number, from = 0): bigint[] => Array.from({ length: n }, (_, i) => BigInt(from + i + 1) * 1_000_003n)

beforeAll(async () => {
  // Release A's shard carries a full unit postcode table (#30).
  await buildAddressStore(streets(false), { outDir: A, shard: 'fr', release: 'a', postcodes: [{ code: '1012AB', lat: 52.37, lon: 4.89, addresses: 12, min_lon: 4.88, min_lat: 52.36, max_lon: 4.9, max_lat: 52.38, locality: 'Amsterdam', region: 'Noord-Holland', source: 'bag' }] })
  await buildAddressStore(streets(true), { outDir: B, shard: 'fr', release: 'b' })
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('address store', () => {
  it('looks up streets and house numbers in a worker', async () => {
    const store = await AddressStore.open({ path: A, workers: 2, timeoutMs: 2000 })
    try {
      const all = await store.lookupStreets([ids(1)[0]!])
      expect(all.status).toBe('ok')
      if (all.status !== 'ok') return
      expect(all.release).toBe('a')
      expect(all.streets[0]!.found).toBe(true)
      expect(all.streets[0]!.entries).toHaveLength(30)
      expect(all.streets[0]!.entries![0]!.source).toBe('osm')

      const hit = await store.lookupStreets([{ id: String(ids(2)[1]), country: 'FR', houseNumber: '7' }, { id: 42n, houseNumber: '7' }])
      if (hit.status !== 'ok') throw new Error('unavailable')
      expect(hit.streets[0]!.match!.exact[0]!.houseNumber).toBe('7')
      expect(hit.streets[0]!.match!.exact[0]!.placement).toBe('rooftop')
      expect(hit.streets[0]!.entries).toBeUndefined()
      expect(hit.streets[1]).toEqual({ id: '42', found: false })

      const between = await store.lookupStreets(ids(1), { houseNumbers: '8' })
      if (between.status !== 'ok') throw new Error('unavailable')
      expect(between.streets[0]!.match!.exact).toEqual([])
    }
    finally {
      await store.close()
    }
  })

  it('sends a request touching 20 streets as one message to one worker', async () => {
    const store = await AddressStore.open({ path: A, workers: 3, timeoutMs: 2000 })
    try {
      const before = store.stats().messages
      const result = await store.lookupStreets(ids(20), { houseNumbers: '5' })
      expect(result.status).toBe('ok')
      const after = store.stats().messages
      const delta = after.map((m, i) => m - before[i]!)
      expect(delta.reduce((a, b) => a + b, 0)).toBe(1)
      expect(delta.filter(d => d === 1)).toHaveLength(1)
    }
    finally {
      await store.close()
    }
  })

  it('opens the file read-only: a write fails', () => {
    const file = openStoreFile(join(A, 'addr-fr.sqlite'))
    try {
      expect(() => file.db.run('INSERT INTO street (id, hn) VALUES (1, x\'00\')')).toThrow()
      expect(() => file.db.run('DELETE FROM street')).toThrow()
    }
    finally {
      file.close()
    }
  })

  it('looks up a full unit postcode without its space', async () => {
    const store = await AddressStore.open({ path: A, workers: 1, timeoutMs: 2000 })
    try {
      const hit = await store.lookupPostcode('1012 ab', 'fr')
      expect(hit.status === 'ok' && hit.hit?.row.locality).toBe('Amsterdam')
      const miss = await store.lookupPostcode('9999 ZZ', 'FR')
      expect(miss.status === 'ok' && miss.hit).toBeNull()
    }
    finally {
      await store.close()
    }
  })

  it('switches the release pointer under load without a failed lookup', async () => {
    const store = await AddressStore.open({ path: A, workers: 2, timeoutMs: 5000 })
    try {
      let failures = 0
      let running = true
      const seen = new Set<number>()
      const load = (async () => {
        while (running) {
          const batch = await Promise.all(Array.from({ length: 8 }, (_, k) => store.lookupStreets(ids(5, k * 5))))
          for (const r of batch) {
            if (r.status !== 'ok' || r.streets.some(s => !s.found)) failures++
            else seen.add(r.streets[0]!.entries!.length)
          }
        }
      })()
      for (const next of [B, A, B]) {
        await Bun.sleep(30)
        await store.switchRelease(next)
      }
      await Bun.sleep(30)
      running = false
      await load
      expect(failures).toBe(0)
      expect(seen).toEqual(new Set([30, 31]))
      const after = await store.lookupStreets(ids(1))
      expect(after.status === 'ok' && after.release).toBe('b')
      expect(after.status === 'ok' && after.streets[0]!.entries!.length).toBe(31)
      await Bun.sleep(20)
      expect(store.stats().draining).toEqual([])
    }
    finally {
      await store.close()
    }
  })

  it('degrades a timed-out request to unavailable instead of failing, then recovers', async () => {
    const store = await AddressStore.open({ path: A, workers: 1, timeoutMs: 40 })
    try {
      const pause = store.pauseWorkers(300)
      const result = await store.lookupStreets(ids(3), { houseNumbers: '1' })
      expect(result).toMatchObject({ status: 'unavailable', reason: 'timeout' })
      await pause
      const later = await store.lookupStreets(ids(3), { houseNumbers: '1' })
      expect(later.status).toBe('ok')
      expect(store.stats().timeouts).toBe(1)
    }
    finally {
      await store.close()
    }
  })

  it('gives a reverse lookup longer than one a keystroke waits for (#240)', async () => {
    const store = await AddressStore.open({ path: A, workers: 1, timeoutMs: 40, reverseTimeoutMs: 5000 })
    try {
      const pause = store.pauseWorkers(300)
      const point = { lat: 48.85, lng: 2.35 }
      const [addresses, nearest] = await Promise.all([
        store.lookupReverseCells(point, { radiusMeters: 75, limit: 1 }),
        store.lookupReverseStreets(point, { radiusMeters: 75, limit: 1 }),
      ])
      expect(addresses).toMatchObject({ status: 'ok', hits: [{ streetId: String(ids(1)[0]), houseNumber: '1' }] })
      expect(nearest).toMatchObject({ status: 'ok', hits: [{ streetId: String(ids(1)[0]) }] })
      await pause
    }
    finally {
      await store.close()
    }
  })

  it('reads the files of the countries around a point first, and the others where those have nothing (#240)', async () => {
    const dir = join(root, 'release-near')
    const street = (id: bigint, lat: number, lng: number): StreetAddresses[] => [{ id, addresses: [{ houseNumber: '1', latE6: Math.round(lat * 1e6), lngE6: Math.round(lng * 1e6), postcode: null, source: 'osm', placement: 'rooftop' }] }]
    const [paris, hierro] = [{ lat: 48.85, lng: 2.35 }, { lat: 27.8, lng: -17.9 }]
    await buildAddressStore(street(11n, paris.lat, paris.lng), { outDir: dir, shard: 'fr', release: 'near' })
    // A Polish file with a house in Paris and one on an island that is near no outline: only the island's is looked for there.
    await buildAddressStore([...street(22n, paris.lat, paris.lng), ...street(33n, hierro.lat, hierro.lng)], { outDir: dir, shard: 'pl', release: 'near' })
    const store = await AddressStore.open({ path: dir, workers: 1, timeoutMs: 5000, reverseTimeoutMs: 5000 })
    try {
      for (const [point, id] of [[paris, '11'], [hierro, '33']] as const) {
        const options = { radiusMeters: 75, limit: 5 }
        expect((await store.lookupReverseCells(point, options) as { hits: Array<{ streetId: string }> }).hits.map(h => h.streetId)).toEqual([id])
        expect((await store.lookupReverseStreets(point, options) as { hits: Array<{ streetId: string }> }).hits.map(h => h.streetId)).toEqual([id])
      }
    }
    finally {
      await store.close()
    }
  })

  it('replaces a crashed worker and keeps serving', async () => {
    const store = await AddressStore.open({ path: A, workers: 1, timeoutMs: 5000 })
    try {
      const inFlight = store.lookupStreets(ids(10))
      store.crashWorker(0)
      expect(await inFlight).toMatchObject({ status: 'unavailable', reason: 'worker-failed' })
      let later = await store.lookupStreets(ids(2))
      for (let i = 0; i < 20 && later.status !== 'ok'; i++) {
        await Bun.sleep(25)
        later = await store.lookupStreets(ids(2))
      }
      expect(later.status).toBe('ok')
      expect(store.stats().workerFailures).toBe(1)
    }
    finally {
      await store.close()
    }
  })

  it('backs off a worker that keeps dying instead of restarting it in a loop', async () => {
    expect([1, 2, 3, 4, 20].map(restartDelayMs)).toEqual([0, 250, 500, 1000, 30_000])
    const store = await AddressStore.open({ path: A, workers: 1, timeoutMs: 5000 })
    try {
      store.crashWorker(0)
      // The replacement dies before it is healthy: the next one waits.
      store.crashWorker(0)
      expect(await store.lookupStreets(ids(2))).toMatchObject({ status: 'unavailable' })
      await Bun.sleep(100)
      expect(await store.lookupStreets(ids(2))).toMatchObject({ status: 'unavailable' })
      let later = await store.lookupStreets(ids(2))
      for (let i = 0; i < 40 && later.status !== 'ok'; i++) {
        await Bun.sleep(25)
        later = await store.lookupStreets(ids(2))
      }
      expect(later.status).toBe('ok')
      expect(store.stats().workerFailures).toBe(2)
      // Healthy again, so the next crash is replaced at once.
      await Bun.sleep(50)
      store.crashWorker(0)
      let recovered = await store.lookupStreets(ids(2))
      for (let i = 0; i < 8 && recovered.status !== 'ok'; i++) {
        await Bun.sleep(25)
        recovered = await store.lookupStreets(ids(2))
      }
      expect(recovered.status).toBe('ok')
    }
    finally {
      await store.close()
    }
  })

  it('refuses a release whose manifest does not match the file', async () => {
    const bad = join(root, 'bad')
    mkdirSync(bad, { recursive: true })
    await buildAddressStore(streets(false).slice(0, 5), { outDir: bad, shard: 'de' })
    const manifestPath = join(bad, manifestFileName('de'))
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, bytes: manifest.bytes + 1 }))
    await expect(AddressStore.open({ path: bad })).rejects.toThrow(AddressStoreError)
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, formatVersion: 99 }))
    await expect(AddressStore.open({ path: bad })).rejects.toThrow(/format/)
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, quickCheck: 'page 3 is never used' }))
    await expect(AddressStore.open({ path: bad })).rejects.toThrow(/quick_check/)
    rmSync(manifestPath)
    await expect(AddressStore.open({ path: bad })).rejects.toThrow(/manifest/)
  })

  it('keeps the event loop free while workers serve a burst of lookups', async () => {
    const store = await AddressStore.open({ path: A, workers: 2, timeoutMs: 5000 })
    try {
      await store.lookupStreets(ids(200))
      const monitor = lagMonitor()
      // Long enough for over a hundred timer samples, so the 99th percentile
      // leaves out a lone pause of the shared runner (a GC, a neighbour).
      for (let round = 0; round < 20 || monitor.snapshot().samples < 120; round++)
        await Promise.all(Array.from({ length: 50 }, (_, k) => store.lookupStreets(ids(5, (k * 5) % 195), { houseNumbers: '9' })))
      const lag = monitor.stop()
      expect(lag.samples).toBeGreaterThanOrEqual(120)
      // #49 asks for no stall over 5 ms under the #61 load profile; a shared
      // test runner adds its own noise, so this only guards against lookups
      // creeping back onto the main thread, which would stall most samples.
      expect(lag.p99Ms).toBeLessThan(25)
      expect(lag.maxMs).toBeLessThan(250)
    }
    finally {
      await store.close()
    }
  })
})
