import type { GeoParams } from '../../../app/Search/params'
import type { StreetIndex } from '../../../app/Search/StreetIndex'
import { beforeAll, describe, expect, it } from 'bun:test'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { IndexUnavailableError } from '../../../app/Search/StreetIndex'
import { DEFAULT_SUGGEST_CONFIG, serverTiming, suggest } from '../../../app/Search/suggest'
import { ApiError } from '../../../app/Support/ApiError'
import { sampleDocuments, sampleStore } from '../../fixtures/sample'

let index: MemoryStreetIndex
const attribution = (sources: readonly string[]): string => sources.length ? `Data: ${sources.join(', ')}` : ''
const params = (extra: Partial<GeoParams> = {}): GeoParams => ({ limit: 5, ...extra })
// Generous deadline: the in-memory engine is fast, but CI machines are not.
const CONFIG = { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 2000 }

beforeAll(async () => {
  index = new MemoryStreetIndex()
  await index.createRelease('sample')
  await index.import('sample', sampleDocuments())
  await index.activate('sample')
})

const run = (q: string, extra: Partial<GeoParams> = {}, store: ReturnType<typeof sampleStore> | null = sampleStore()) =>
  suggest({ q, params: params(extra) }, { index, store, attribution }, CONFIG)

describe('suggest pipeline (#53)', () => {
  it('1600 pennsy: the Washington street with 1600 first, at rooftop confidence', async () => {
    const { body } = await run('1600 pennsy')
    const top = body.results[0]!
    expect(top.properties).toMatchObject({ house_number: '1600', confidence: 'rooftop', accuracy: 'rooftop', source: 'sample' })
    expect(top.text).toContain('Pennsylvania')
    expect(top.text).toContain('Washington')
    expect(top.id).toBe('mhq:address:1001:1600')
    expect(body.results.map(r => r.text).some(n => n.includes('Pittsburgh'))).toBe(true)
  })

  it('hauptstr 12 ber: Hauptstraße 12 in Berlin', async () => {
    const top = (await run('hauptstr 12 ber')).body.results[0]!
    expect(top.text).toContain('Hauptstraße 12')
    expect(top.properties!.confidence).toBe('rooftop')
  })

  it('10 downing steet london: a typo in the street type still finds the address (#59)', async () => {
    const top = (await run('10 downing steet london')).body.results[0]!
    expect(top.text).toContain('10 Downing Street')
    expect(top.properties!.confidence).toBe('rooftop')
  })

  it('finds a street whose type is too short to be allowed a typo, below one really named that (#59)', async () => {
    const streets = new MemoryStreetIndex()
    const base = sampleDocuments().find(d => d.kind === 'street' && d.country === 'GB')!
    const street = (id: string, name: string, alt: string[], town = 'Marshfield', importance = 1) => ({ ...base, id, name, name_alt: alt, locality: [town.toLowerCase()], postcodes: [], importance, display: { ...base.display, street: alt[0] ?? name, locality: town } })
    await streets.createRelease('typos')
    await streets.import('typos', [street('9001', 'woodfield cl', ['woodfield close']), street('9002', 'cloe walk', []), street('9003', 'woodfield rd', ['woodfield road'], 'Leeds', 9000), street('9004', 'woodfield ave', ['woodfield avenue'], 'Marshfield', 9000)])
    await streets.activate('typos')
    const find = async (q: string) => (await suggest({ q, params: params({ countries: ['GB'] }) }, { index: streets, store: null, attribution }, CONFIG)).body.results.map(r => r.id)
    expect((await find('woodfield cloe marshfield'))[0]).toBe('mhq:street:9001')
    expect((await find('cloe walk marshfield'))[0]).toBe('mhq:street:9002')
  })

  it('10 downing st near London: number 10 at rooftop', async () => {
    const top = (await run('10 downing st', { proximity: { lat: 51.5, lng: -0.12 } })).body.results[0]!
    expect(top.text).toContain('10 Downing Street')
    expect(top.properties!.confidence).toBe('rooftop')
  })

  it('75008 rue de: the Paris street by postcode, at street level', async () => {
    const top = (await run('75008 rue de')).body.results[0]!
    expect(top.text).toContain('Rue de Miromesnil')
    expect(top.properties!.confidence).toBe('street')
    expect(top.id).toBe('mhq:street:4001')
  })

  it('returns street-level results when Tier 2 is unavailable', async () => {
    const down = { lookupStreets: async () => ({ status: 'unavailable' as const, reason: 'timeout' as const }) }
    const outcome = await suggest({ q: '1600 pennsy', params: params() }, { index, store: down, attribution }, CONFIG)
    expect(outcome.degraded).toBe(true)
    expect(outcome.body.results.length).toBeGreaterThan(0)
    expect(outcome.body.results.every(r => r.properties!.confidence === 'street')).toBe(true)
  })

  it('marks an answer the engine ran out of time on, so it is never cached (#262)', async () => {
    const partly = { search: (h, o) => { o?.onPartial?.(); return index.search(h) } } as StreetIndex
    const outcome = await suggest({ q: 'pennsy', params: params() }, { index: partly, store: null, attribution }, CONFIG)
    expect(outcome.body.results.length).toBeGreaterThan(0)
    expect(outcome.degraded).toBe(true)
    expect((await run('pennsy')).degraded).toBe(false)
  })

  it('answers empty and too-short queries with no results', async () => {
    expect((await run('')).body.results).toEqual([])
    expect((await run(' a ')).body.results).toEqual([])
  })

  it('filters by bbox and types, and honours limit', async () => {
    const dc = await run('pennsy', { bbox: [-77.2, 38.8, -76.9, 39.0] })
    expect(dc.body.results.every(r => r.text.includes('Washington'))).toBe(true)
    expect((await run('pennsy', { types: ['place'] })).body.results).toEqual([])
    expect((await run('pennsy', { limit: 1 })).body.results).toHaveLength(1)
  })

  it('maps an engine timeout to unavailable and passes engine errors on', async () => {
    const slow: StreetIndex = { ...index, engine: 'slow', search: (_h, o) => new Promise((_, reject) => o?.signal?.addEventListener('abort', () => reject(o.signal!.reason))) } as StreetIndex
    const err = await suggest({ q: 'pennsy', params: params() }, { index: slow, attribution }, { ...CONFIG, deadlineMs: 20 }).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('unavailable')
    const none: StreetIndex = { ...index, engine: 'none', search: async () => { throw new IndexUnavailableError() } } as StreetIndex
    expect(await suggest({ q: 'pennsy', params: params() }, { index: none, attribution }, CONFIG).catch(e => e)).toBeInstanceOf(IndexUnavailableError)
  })

  it('reports per-stage timings for Server-Timing', async () => {
    const { timings } = await run('1600 pennsy')
    expect(Object.keys(timings)).toEqual(['parse', 'tier1', 'tier2', 'rank', 'format'])
    expect(serverTiming({ parse: 0.25, tier1: 3 })).toBe('parse;dur=0.3, tier1;dur=3.0')
  })
})
