import type { GeocodeEndpoint, WindowCounts } from '../../../app/Security/enumeration'
import { describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { featuresOf, recordQuery, scoreWindow, windowCounts, windowStart } from '../../../app/Security/enumeration'
import { prefixStreams } from '../../../app/Search/loadtest'
import { houseNumberWalk, prefixSweep, proximitySweep } from '../../../app/Security/simulate'

/**
 * Enumeration scoring (#67): scraper-shaped windows score above the throttle
 * threshold, a shared key's ordinary typeahead traffic stays well below the
 * flag threshold, and what is counted holds no query text.
 */

const AT = Date.UTC(2026, 11, 4, 10, 3)
const { thresholds } = config.mapshq.abuse
let nextKey = 900_000

/** A seeded generator, so the "normal traffic" fixture is the same on every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

interface Sent { q?: string, endpoint?: GeocodeEndpoint, session?: string, proximity?: { lat: number, lng: number } }

async function windowOf(requests: Sent[]): Promise<WindowCounts> {
  const keyId = nextKey++
  for (const r of requests)
    await recordQuery(keyId, featuresOf({ endpoint: r.endpoint ?? 'suggest', q: r.q, sessionToken: r.session, proximity: r.proximity }), AT)
  return windowCounts(keyId, windowStart(AT))
}

const STREETS = [
  'rue de rivoli', 'rue de la paix', 'avenue des champs elysees', 'boulevard saint germain', 'rue du faubourg saint honore', 'rue de miromesnil',
  'rue de vaugirard', 'rue lecourbe', 'avenue de la republique', 'rue oberkampf', 'rue de charonne', 'boulevard voltaire', 'rue saint maur',
  'rue de belleville', 'avenue jean jaures', 'rue de crimee', 'rue des pyrenees', 'rue de bagnolet', 'avenue gambetta', 'rue de menilmontant',
  'quai de valmy', 'rue de la roquette', 'rue de lyon', 'avenue daumesnil', 'rue de picpus', 'boulevard diderot', 'rue de tolbiac',
  'avenue d italie', 'rue de la glaciere', 'boulevard arago', 'rue d alesia', 'avenue du maine', 'rue de la convention', 'rue de javel',
  'avenue de suffren', 'rue cler', 'avenue bosquet', 'rue de grenelle', 'rue du bac', 'rue de sevres', 'rue de rennes', 'rue bonaparte',
]

/**
 * Many people typing on one site's key, interleaved: each picks an address
 * (a number on a Paris street, number first or not), types it out keystroke
 * by keystroke from a fixed proximity with a session, and mostly retrieves.
 */
function normalTraffic(people: number, seed: number): Sent[] {
  const random = rng(seed)
  const streams = Array.from({ length: people }, (_, i) => {
    const street = STREETS[Math.floor(random() * STREETS.length)]!
    const number = 1 + Math.floor(random() * 180)
    const text = random() < 0.8 ? `${number} ${street} paris` : `${street} ${number}`
    const proximity = { lat: 48.8 + random() * 0.1, lng: 2.25 + random() * 0.15 }
    const session = `session-${seed}-${i}`
    const typed: Sent[] = prefixStreams([{ q: text }], { typoRate: 0.07, seed: seed + i }).map(q => ({ q: q.q, session, proximity }))
    if (random() < 0.85)
      typed.push({ endpoint: 'retrieve', session })
    return typed
  })
  const out: Sent[] = []
  while (streams.some(s => s.length)) {
    const open = streams.filter(s => s.length)
    out.push(open[Math.floor(random() * open.length)]!.shift()!)
  }
  return out
}

describe('enumeration features (#67)', () => {
  it('keeps hashes, numbers and cells, never the query text', () => {
    const features = featuresOf({ endpoint: 'suggest', q: '12 Rue de Rivoli', sessionToken: 'abc', proximity: { lat: 48.8566, lng: 2.3522 } })
    expect(features).toMatchObject({ endpoint: 'suggest', session: true, cell: '977:47', houseNumber: { number: 12 } })
    const stored = JSON.stringify(features)
    for (const fragment of ['12 r', 'rue de', 'rivoli', 'Rivoli'])
      expect(stored.includes(fragment)).toBe(false)
    expect(featuresOf({ endpoint: 'suggest', q: 'rivoli 12' }).houseNumber).toMatchObject({ number: 12 })
    // The same street text hashes the same, either side of the number.
    expect(featuresOf({ endpoint: 'suggest', q: 'rivoli 12' }).houseNumber!.street).toBe(featuresOf({ endpoint: 'suggest', q: '13 rivoli' }).houseNumber!.street)
  })

  it('needs a few street characters before a number counts as an address', () => {
    expect(featuresOf({ endpoint: 'suggest', q: '12 r' }).houseNumber).toBeUndefined()
    expect(featuresOf({ endpoint: 'suggest', q: '12 rue d' }).houseNumber).toBeDefined()
    expect(featuresOf({ endpoint: 'suggest', q: 'ab' }).prefix).toBeUndefined()
  })

  it('orders prefixes so a sweep steps forward', () => {
    const [a, b, c] = prefixSweep(3, 'abz').map(q => featuresOf({ endpoint: 'suggest', q }).prefixOrdinal!)
    expect(prefixSweep(3, 'abz')).toEqual(['abz', 'aca', 'acb'])
    expect(b! > a! && c! > b!).toBe(true)
  })
})

describe('enumeration scoring (#67)', () => {
  it('scores an alphabetical prefix sweep above the throttle threshold', async () => {
    const { score, signals } = scoreWindow(await windowOf(prefixSweep(300).map(q => ({ q }))))
    expect(signals.distinctPrefixes).toBe(1)
    expect(signals.prefixSequence).toBe(1)
    expect(score).toBeGreaterThanOrEqual(thresholds.throttle)
  })

  it('scores a house-number walk on one street above the throttle threshold, number first or last, every number or one side', async () => {
    for (const walk of [houseNumberWalk('rue de rivoli', 200), houseNumberWalk('rue de rivoli', 200, { step: 2, numberFirst: false })]) {
      const { score, signals } = scoreWindow(await windowOf(walk.map(q => ({ q }))))
      expect(signals.houseNumberWalk).toBe(1)
      expect(score).toBeGreaterThanOrEqual(thresholds.throttle)
    }
  })

  it('flags a proximity sweep without sessions', async () => {
    const { score, signals } = scoreWindow(await windowOf(proximitySweep(300, { west: -5, south: 42, east: 8, north: 51 }).map(proximity => ({ q: 'rue de la', proximity }))))
    expect(signals.proximitySweep).toBe(1)
    expect(signals.noSession).toBe(1)
    expect(score).toBeGreaterThanOrEqual(thresholds.flag)
  })

  it('leaves a shared key\'s ordinary typeahead traffic well below the flag threshold', async () => {
    for (const seed of [1, 2, 3]) {
      const counts = await windowOf(normalTraffic(150, seed))
      expect(counts.requests).toBeGreaterThan(config.mapshq.abuse.minRequests)
      const { score, signals } = scoreWindow(counts)
      console.log(`normal traffic (seed ${seed}): ${counts.requests} requests, score ${score}, ${JSON.stringify(signals)}, ${JSON.stringify(counts)}`)
      // Enough samples behind every signal for the comparison to mean something.
      expect(Math.min(counts.prefixed, counts.numbered, counts.withProximity, counts.suggests)).toBeGreaterThanOrEqual(20)
      expect(score).toBeLessThan(thresholds.flag / 2)
    }
  })

  it('does not score small windows', () => {
    const tiny: WindowCounts = { requests: 10, suggests: 10, suggestsWithoutSession: 10, retrieves: 0, newPrefixes: 10, prefixed: 10, prefixSteps: 10, walkSteps: 10, numbered: 10, newCells: 10, withProximity: 10 }
    expect(scoreWindow(tiny).score).toBe(0)
  })

  it('counts each window apart', async () => {
    const keyId = nextKey++
    await recordQuery(keyId, featuresOf({ endpoint: 'suggest', q: 'abc' }), AT)
    await recordQuery(keyId, featuresOf({ endpoint: 'suggest', q: 'abd' }), AT + config.mapshq.abuse.windowMinutes * 60_000)
    expect((await windowCounts(keyId, windowStart(AT))).requests).toBe(1)
  })
})
