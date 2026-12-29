import type { SearchEngineDriver } from '@stacksjs/types'
import type { EngineRound, StreetHypothesis } from '../../../app/Search/StreetIndex'
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { tsCloud } from '../../../config/cloud'
import { PROFILE_COUNTRIES } from '../../../app/Search/profiles'
import { IndexTimeoutError, IndexUnavailableError } from '../../../app/Search/StreetIndex'
import { pruneEngineReleases } from '../../../app/Search/publish'
import { cellsInBbox, collectionName, geoCell, letterHint, onlyCommon, releaseOfCollection, townKey, begunWord, TypesenseStreetIndex, wholeName } from '../../../app/Search/TypesenseStreetIndex'

/** A driver that records multi-searches and answers with no hits, or never (until aborted). */
function fakeDriver(options: { hang?: boolean | ((search: Record<string, unknown>) => boolean), refuse?: boolean, hits?: Array<Record<string, unknown>> | ((search: Record<string, unknown>) => Array<Record<string, unknown>>), found?: number | ((search: Record<string, unknown>) => number), ms?: number } = {}) {
  const calls: Array<Array<Record<string, unknown>>> = []
  const driver = {
    getIndex: async () => ({}),
    multiSearch: async (searches: Array<Record<string, unknown>>, _common: unknown, opts: { signal?: AbortSignal } = {}) => {
      calls.push(searches)
      if (options.refuse)
        throw new Error('Unable to connect. Is the computer able to access the url? (ECONNREFUSED)')
      if (typeof options.hang === 'function' ? options.hang(searches[0]!) : options.hang) {
        await new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(new Error('The operation timed out.'))))
      }
      return { results: searches.map((s) => {
        // As the server does: production answered every search for "plein den haag" with an error (#267).
        if (Number(s.limit) > 50)
          return { index: s.index, hits: [], query: '', processingTimeMs: 0, limit: 0, offset: 0, estimatedTotalHits: 0, error: { status: 422, message: 'Only upto 50 hits can be fetched per page.' } }
        const hits = typeof options.hits === 'function' ? options.hits(s) : options.hits ?? []
        return { index: s.index, hits, query: '', processingTimeMs: options.ms ?? 0, limit: 0, offset: 0, estimatedTotalHits: typeof options.found === 'function' ? options.found(s) : options.found ?? hits.length }
      }) }
    },
  } as unknown as SearchEngineDriver
  return { driver, calls }
}

const saved = { ...config.mapshq.typesense }
afterEach(() => Object.assign(config.mapshq.typesense, saved))

describe('Typesense adapter (#46)', () => {
  it('sends every hypothesis of a keystroke in one request', async () => {
    const { driver, calls } = fakeDriver()
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    await index.search([
      { text: 'pennsy', countries: ['US'] },
      { text: 'penn syl', proximity: { lat: 40, lng: -75 }, dropTokens: true },
      { text: 'paris', kinds: ['place'], proximity: { lat: 48.85, lng: 2.35 } },
    ])
    expect(calls.length).toBe(1)
    // Non-proximity (1) + street-capable proximity (near cell + global = 2) + place-only proximity (native geopoint = 1)
    expect(calls[0]!.length).toBe(4)
    expect(calls[0]![0]).toMatchObject({ index: 'streets_r1', q: 'pennsy', filter_by: 'country:=[`US`]', prefix: 'true,true,true,true,false' })
    expect(String(calls[0]![1]!.filter_by)).toMatch(/^cell:=\[\d+(,\d+){8}\]$/)
    expect(String(calls[0]![1]!.sort_by)).toBe('_text_match(buckets: 6):desc,importance:desc')
    expect(calls[0]![2]!.filter_by).toBeUndefined()
    expect(String(calls[0]![3]!.sort_by)).toBe('_text_match(buckets: 6):desc,location(48.85, 2.35, precision: 3km):asc,importance:desc')
  })

  it('looks for a street in a town by the town alone, not by a filter that every street passes (#343)', async () => {
    const { driver, calls } = fakeDriver()
    Object.assign(driver, { getIndex: async () => ({ fields: [{ name: 'town' }] }) })
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    await index.search([
      { text: 'kong rings gata', prefix: false, countries: ['NO'], town: 'honefoss' },
      { text: 'kong rings gata', prefix: false, countries: ['NO'], kinds: ['street'], town: 'honefoss' },
    ])
    const filter = `town:=[${townKey('NO', 'honefoss')}]`
    expect(calls[0]!.map(s => s.filter_by)).toEqual([filter])

    // Nor the cells round a point; without a country, the town of that name in any.
    await index.search([
      { text: 'kong rings gata', prefix: false, countries: ['NO', 'SE'], town: 'honefoss', proximity: { lat: 60.2, lng: 10.3 } },
      { text: 'main st', prefix: false, town: 'springfield' },
    ])
    expect(calls[1]!.length).toBe(2)
    expect(calls[1]![0]!.filter_by).toBe(`town:=[${townKey('NO', 'honefoss')},${townKey('SE', 'honefoss')}]`)
    expect(String(calls[1]![1]!.filter_by).split(',').length).toBe(PROFILE_COUNTRIES.length)
    expect(townKey('US', 'springfield')).not.toBe(townKey('CA', 'springfield'))
  })

  it('leaves out what is no street itself, for a second filter costs the engine a second (#343)', async () => {
    const at = { country: 'SI', location: [46, 14], importance: 1, locality: ['ljubljana'] }
    const hit = (id: string, kind: string, country = 'SI') => ({ ...at, id, kind, country, name: 'klek' })
    const few = fakeDriver({ hits: [hit('1', 'place'), hit('2', 'street'), hit('3', 'poi')] })
    const index = new TypesenseStreetIndex(few.driver, { release: 'r1' })
    const [streets] = await index.search([{ text: 'klek', countries: ['SI'], kinds: ['street'], limit: 20 }])
    expect(few.calls.map(searches => searches.map(s => [s.filter_by, s.limit]))).toEqual([[['country:=[`SI`]', 50]]])
    expect(streets!.map(h => h.document.id)).toEqual(['2'])
    // One filter alone is free. Of a country's towns, the kind is the one that fits fewer (#262).
    await index.search([{ text: 'klek', kinds: ['street'] }, { text: 'klek', countries: ['SI'], kinds: ['place'] }])
    expect(few.calls[1]!.map(s => s.filter_by)).toEqual(['kind:=[`street`]', 'kind:=[`place`]'])
    const abroad = fakeDriver({ found: 5000, hits: s => Array.from({ length: 50 }, (_, n) => hit(String(n), 'place', String(s.filter_by).includes('country') ? 'SI' : 'AT')) })
    const [towns] = await new TypesenseStreetIndex(abroad.driver, { release: 'r1' }).search([{ text: 'klek', countries: ['SI'], kinds: ['place'] }])
    expect(abroad.calls.map(searches => searches.map(s => s.filter_by))).toEqual([['kind:=[`place`]'], ['kind:=[`place`] && country:=[`SI`]']])
    expect(towns!.every(h => h.document.country === 'SI') && towns!.length > 0).toBe(true)

    // A record of another kind has every word typed, so the engine left none out: the street without `rab` is asked for (#339).
    const other = fakeDriver({ hits: s => [hit('1', String(s.filter_by).includes('kind') ? 'street' : 'postcode')] })
    const alone = new TypesenseStreetIndex(other.driver, { release: 'r1' })
    const [palit] = await alone.search([{ text: 'klek 51280 rab', countries: ['SI'], kinds: ['street'], prefix: false, dropTokens: true }])
    expect(other.calls.map(searches => searches.map(s => s.filter_by))).toEqual([['country:=[`SI`]'], ['country:=[`SI`] && kind:=[`street`]']])
    expect(palit!.map(h => h.document.kind)).toEqual(['street'])
    // Every word as typed, or nothing.
    await alone.search([{ text: 'klek', countries: ['SI'], kinds: ['street'], prefix: false, typos: false }])
    expect(other.calls).toHaveLength(3)

    // A page full of other kinds: the streets are asked for after all.
    const page = (kind: string) => Array.from({ length: 50 }, (_, n) => hit(`${kind}${n}`, kind))
    const many = fakeDriver({ found: 5000, hits: s => page(String(s.filter_by).includes('kind') ? 'street' : 'poi') })
    const [found] = await new TypesenseStreetIndex(many.driver, { release: 'r1' }).search([{ text: 'klek', countries: ['SI'], kinds: ['street'], limit: 20 }])
    expect(many.calls.map(searches => searches.map(s => s.filter_by))).toEqual([['country:=[`SI`]'], ['country:=[`SI`] && kind:=[`street`]']])
    expect(found!.length).toBe(20)
    expect(found!.every(h => h.document.kind === 'street')).toBe(true)
  })

  it('asks near a point by the cells alone, and checks the country and the kind itself (#343)', async () => {
    const hit = (id: string, kind: string, country: string) => ({ id, kind, country, name: 'klek', location: [46, 14], importance: 1, locality: ['ljubljana'] })
    const near = { text: 'klek', countries: ['SI'], kinds: ['street' as const], proximity: { lat: 46, lng: 14 }, limit: 20 }
    const few = fakeDriver({ hits: [hit('1', 'place', 'SI'), hit('2', 'street', 'SI'), hit('3', 'street', 'IT')] })
    const [streets] = await new TypesenseStreetIndex(few.driver, { release: 'r1' }).search([near])
    expect(few.calls.map(searches => searches.map(s => String(s.filter_by).replace(/\[\d.*\]/, '[cells]')))).toEqual([['cell:=[cells]', 'country:=[`SI`]']])
    expect(streets!.map(h => h.document.id)).toEqual(['2'])

    // Across the border there are more: a full page of them, so the country is asked for, and no kind, which all of them fit.
    const page = (country: string) => Array.from({ length: 50 }, (_, n) => hit(`${country}${n}`, 'street', country))
    const border = fakeDriver({ found: 5000, hits: s => page(String(s.filter_by).includes('country') ? 'SI' : 'IT') })
    const [found] = await new TypesenseStreetIndex(border.driver, { release: 'r1' }).search([near])
    expect(border.calls[1]!.map(s => String(s.filter_by).replace(/\[\d.*?\]/, '[cells]'))).toEqual(['cell:=[cells] && country:=[`SI`]'])
    expect(found!.length).toBe(20)
    expect(found!.every(h => h.document.country === 'SI')).toBe(true)
  })

  it('asks for more than a page in pages, within one request (#267)', async () => {
    const at = { country: 'NL', location: [52, 4], importance: 1, locality: ['den haag'], kind: 'street' }
    const { driver, calls } = fakeDriver({ found: 120, hits: s => Array.from({ length: Math.min(Number(s.limit), 120 - Number(s.offset ?? 0)) }, (_, n) => ({ ...at, id: String(Number(s.offset ?? 0) + n), name: 'plein' })) })
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const [deep, usual] = await index.search([{ text: 'plein den haag', prefix: false, limit: 110 }, { text: 'plein den haag', prefix: false, limit: 20 }])
    expect(calls.map(searches => searches.map(s => [s.limit, s.offset]))).toEqual([[[50, 0], [50, 50], [50, 100], [20, undefined]]])
    expect(deep!.length).toBe(110)
    expect(new Set(deep!.map(h => h.document.id)).size).toBe(110)
    expect(usual!.length).toBe(20)

    const wanted = Array.from({ length: 70 }, (_, n) => String(n))
    expect((await index.get(wanted)).map(d => d.id)).toEqual(wanted)
    expect((await index.nearest({ point: { lat: 52, lng: 4 }, kinds: ['place'], maxMeters: 1000, limit: 60 })).length).toBe(60)
  })

  it('knows the page size the server is started with', () => {
    const { typesense } = (tsCloud.infrastructure!.compute!.managedServices ?? {}) as { typesense?: { flags?: Record<string, unknown> } }
    expect(typesense?.flags?.['max-per-page']).toBe(config.mapshq.typesense.maxPerPage)
  })

  it('takes its parameters from config.mapshq.typesense, with no code change', async () => {
    const { driver, calls } = fakeDriver()
    config.mapshq.typesense.queryByWeights = [10, 5, 3, 3, 1]
    config.mapshq.typesense.textMatchType = 'sum_score'
    config.mapshq.typesense.buckets = 4
    await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'downing st', prefix: false, dropTokens: true }])
    expect(calls[0]![0]).toMatchObject({ query_by_weights: '10,5,3,3,1', text_match_type: 'sum_score', prefix: 'false,false,false,false,false', drop_tokens_threshold: 1 })
    expect(String(calls[0]![0]!.sort_by)).toContain('_text_match(buckets: 4)')
  })

  it('reports an engine that does not answer in time as slow, not as down (#41, #61)', async () => {
    const { driver } = fakeDriver({ hang: true })
    config.mapshq.typesense.timeoutMs = 50
    const started = performance.now()
    await expect(new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'pennsy' }])).rejects.toBeInstanceOf(IndexTimeoutError)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('waits for a release to be gone, however long a full one takes to drop (#7, #41)', async () => {
    config.mapshq.typesense.timeoutMs = 20
    // As on a full release: the driver gives up waiting, the engine is too busy to list what it holds, then the collection is gone.
    const listings: Array<string[] | Error> = [new Error('busy'), [collectionName('r1'), collectionName('r2')], [collectionName('r2')]]
    let asked = 0
    const driver = {
      getIndex: async () => ({}),
      deleteIndex: async () => {
        await Bun.sleep(60)
        throw new DOMException('The operation timed out.', 'TimeoutError')
      },
      metrics: async () => {
        const listing = listings[asked++]!
        if (listing instanceof Error) throw listing
        return { indexes: listing.map(name => ({ name, documents: 1 })) }
      },
    } as unknown as SearchEngineDriver
    await new TypesenseStreetIndex(driver, { release: 'r2' }).drop('r1')
    expect(asked).toBe(3)
  })

  it('does not call a release dropped when the engine refused', async () => {
    const driver = { getIndex: async () => ({}), deleteIndex: async () => { throw new Error('401 Forbidden') } } as unknown as SearchEngineDriver
    await expect(new TypesenseStreetIndex(driver, { release: 'r2' }).drop('r1')).rejects.toThrow('401')
  })

  it('reports an engine it cannot reach as unavailable, for degraded mode (ADR 0002)', async () => {
    const { driver } = fakeDriver({ refuse: true })
    await expect(new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'pennsy' }])).rejects.toBeInstanceOf(IndexUnavailableError)
  })

  it('reports an engine that is still loading its index as unavailable too', async () => {
    const loading = async () => { throw Object.assign(new Error('[search/typesense] POST /multi_search failed (503): Not Ready or Lagging'), { status: 503 }) }
    const driver = { multiSearch: loading, metrics: loading } as unknown as SearchEngineDriver
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    await expect(index.search([{ text: 'pennsy' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    await expect(index.stats()).rejects.toBeInstanceOf(IndexUnavailableError)
  })

  it('says a release is missing only when the engine says so, not while it loads (#276)', async () => {
    const failing = (status: number) => ({ getIndex: async () => { throw Object.assign(new Error(`[search/typesense] GET /collections/x failed (${status})`), { status }) } }) as unknown as SearchEngineDriver
    await expect(new TypesenseStreetIndex(failing(404)).activate('r1')).rejects.toThrow('Release r1 does not exist')
    await expect(new TypesenseStreetIndex(failing(503)).activate('r1')).rejects.toBeInstanceOf(IndexUnavailableError)
    await expect(new TypesenseStreetIndex(failing(401)).activate('r1')).rejects.toThrow('(401)')
  })

  it('opens the circuit for an engine it cannot reach, never for timeouts', async () => {
    config.mapshq.typesense.timeoutMs = 20
    config.mapshq.typesense.maxInFlight = 0 // the hanging calls would otherwise hold every slot
    // Timeouts come from a queue of costly queries: each is shed, and the next query is still asked.
    const slow = new TypesenseStreetIndex(fakeDriver({ hang: true }).driver, { release: 'r1' })
    for (let i = 0; i < 6; i++)
      await expect(slow.search([{ text: 'a' }])).rejects.toBeInstanceOf(IndexTimeoutError)
    const answering = fakeDriver()
    Object.assign(slow, { driver: answering.driver })
    await slow.search([{ text: 'a' }])
    expect(answering.calls).toHaveLength(1)

    // Unreachable five times: the circuit opens and fails fast without asking.
    const down = new TypesenseStreetIndex(fakeDriver({ refuse: true }).driver, { release: 'r1' })
    for (let i = 0; i < 5; i++)
      await expect(down.search([{ text: 'a' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    const back = fakeDriver()
    Object.assign(down, { driver: back.driver })
    await expect(down.search([{ text: 'a' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    expect(back.calls).toHaveLength(0)
  })

  it('sends at most maxInFlight calls at once, the rest in order as slots free (#6)', async () => {
    config.mapshq.typesense.maxInFlight = 1
    config.mapshq.typesense.timeoutMs = 1000
    const answers: Array<() => void> = []
    const order: string[] = []
    const driver = {
      multiSearch: async (searches: Array<Record<string, unknown>>) => {
        order.push(String(searches[0]!.q))
        await new Promise<void>(resolve => answers.push(resolve))
        return { results: searches.map(() => ({ hits: [] })) }
      },
    } as unknown as SearchEngineDriver
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const first = index.search([{ text: 'one' }])
    const second = index.search([{ text: 'two' }])
    await Bun.sleep(5)
    expect(order).toEqual(['one'])
    answers.shift()!()
    await first
    await Bun.sleep(5)
    expect(order).toEqual(['one', 'two'])
    answers.shift()!()
    await second
  })

  it('waits for a search already running longer than for a free slot (#115)', async () => {
    config.mapshq.typesense.maxInFlight = 1
    config.mapshq.typesense.queueTimeoutMs = 20
    config.mapshq.typesense.timeoutMs = 2000
    const sent: unknown[] = []
    const driver = {
      multiSearch: async (searches: Array<Record<string, unknown>>) => {
        sent.push(searches[0]!.q)
        await Bun.sleep(150)
        return { results: searches.map(() => ({ hits: [] })) }
      },
    } as unknown as SearchEngineDriver
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const [broad, queued] = await Promise.allSettled([index.search([{ text: 'via' }]), index.search([{ text: 'main' }])])
    expect(broad).toMatchObject({ status: 'fulfilled', value: [[]] })
    expect(queued.status === 'rejected' && queued.reason).toBeInstanceOf(IndexTimeoutError)
    expect(sent).toEqual(['via'])
  })

  it('asks Typesense to keep an answer for as long as the config says', async () => {
    const { driver, calls } = fakeDriver()
    await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'via' }])
    expect(calls[0]![0]).toMatchObject({ use_cache: true, cache_ttl: config.mapshq.typesense.cacheTtlSeconds })
  })

  it('sheds a call that waits past its time for a slot, without sending it (#6)', async () => {
    config.mapshq.typesense.maxInFlight = 1
    config.mapshq.typesense.queueTimeoutMs = 20
    config.mapshq.typesense.timeoutMs = 20
    const slow = fakeDriver({ hang: true })
    const index = new TypesenseStreetIndex(slow.driver, { release: 'r1' })
    const first = index.search([{ text: 'one' }])
    const second = index.search([{ text: 'two' }])
    // Both time out at once. `expect(first).rejects` waits for `first` where it stands,
    // and `second` could reject meanwhile with nothing listening: listen to both first.
    const outcomes = await Promise.allSettled([first, second])
    expect(outcomes.map(o => o.status === 'rejected' && o.reason instanceof IndexTimeoutError)).toEqual([true, true])
    // The first still holds the only slot (Typesense is working on it), so the second was never sent.
    expect(slow.calls.map(c => c[0]!.q)).toEqual(['one'])
  })

  it('asks once for the words before a letter or two, though too many streets have them to read (#343)', async () => {
    const doc = (id: string, town: string) => ({ id, kind: 'street', name: 'Main Street', locality: [town], country: 'US', region: ['MA'], location: [42, -71], importance: 0.5, _meta: { textMatch: 100 } })
    const askedFor = async (found: number | ((s: Record<string, unknown>) => number), hits: Array<ReturnType<typeof doc>>) => {
      const { driver, calls } = fakeDriver({ found: s => s.query_by === 'name,name_alt' ? 0 : typeof found === 'number' ? found : found(s), hits: s => s.query_by === 'name,name_alt' || String(s.filter_by ?? '').includes('*') || (typeof found !== 'number' && !found(s)) ? [] : hits })
      await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'canton oh', countries: ['US'], dropTokens: true }])
      return calls.flat().filter(s => s.query_by !== 'name,name_alt' && !String(s.filter_by).includes('*')).map(s => [s.q, s.num_typos])
    }
    expect(await askedFor(8309, [doc('1', 'Canton')])).toEqual([['canton', 0]])
    // Nothing has the word as typed, so other spellings are looked for, once as well.
    expect(await askedFor(s => s.num_typos ? 8309 : 0, [doc('1', 'Cantor')])).toEqual([['canton', 0], ['canton', 1]])
  })

  it('looks for two letters by their filter alone, and beside the country only where others fill the page (#343)', async () => {
    const doc = (n: number, country: string, town = 'Reno') => ({ id: `${country}${n}`, kind: 'street', name: 'Lake Street', locality: [town], country, region: ['nv'], location: [39.5, -119.8], importance: 0.5, _meta: { textMatch: 100 } })
    const asked = async (text: string, countries: string[] | undefined, alone: Array<ReturnType<typeof doc>>, found = alone.length) => {
      const isAlone = (s: Record<string, unknown>) => String(s.filter_by ?? '').startsWith('(')
      const letters = (s: Record<string, unknown>) => String(s.filter_by ?? '').includes('*')
      const { driver, calls } = fakeDriver({
        found: s => s.query_by === 'name,name_alt' ? 0 : letters(s) ? (isAlone(s) ? found : 1) : 4000,
        hits: s => s.query_by === 'name,name_alt' ? [] : letters(s) ? (isAlone(s) ? alone : [doc(9, 'US')]) : [doc(1, 'US', 'Elko')],
      })
      const [list] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, ...(countries ? { countries } : {}) }])
      return { ids: list!.map(hit => hit.document.id), filters: calls.flat().map(s => String(s.filter_by ?? '')).filter(f => f.includes('*')).map(f => f.startsWith('(') ? 'letters' : 'both') }
    }
    expect(await asked('reno nv', ['US'], [doc(2, 'US'), doc(3, 'MX')])).toEqual({ ids: ['US2'], filters: ['letters'] })
    expect(await asked('reno nv', ['US'], [])).toEqual({ ids: [], filters: ['letters'] })
    // Another country's on the whole page, and more behind it.
    expect(await asked('reno nv', ['US'], Array.from({ length: 50 }, (_, n) => doc(n, 'MX')), 700)).toEqual({ ids: ['US9'], filters: ['letters', 'both'] })
    // Nothing but another country's: other spellings are looked for, unless the town was found as typed.
    expect(await asked('reno nv', ['US'], [doc(3, 'MX')])).toEqual({ ids: ['US9'], filters: ['letters', 'both'] })
    expect(await asked('elko nv', ['US'], [doc(3, 'MX', 'Elko')])).toEqual({ ids: ['US1'], filters: ['letters'] })
    // One letter begins too many words for that.
    expect((await asked('reno n', ['US'], [])).filters).toEqual(['both'])
  })

  it('names the letter a query ends in after whole words (#6)', () => {
    expect(letterHint(['hopeman', 'c'], true)).toBe('c')
    expect(letterHint(['15', 'rue', 'de', 'la', 'baume', 'p'], true)).toBe('p')
    expect(letterHint(['r'], true)).toBeUndefined()
    expect(letterHint(['main', 'st'], true)).toBeUndefined()
    expect(letterHint(['ave', 'franklin', 'ro'], true)).toBe('ro')
    expect(letterHint(['rue', 'de', 'ro'], true)).toBeUndefined()
    expect(letterHint(['franklin', 'roo'], true)).toBeUndefined()
    expect(letterHint(['hopeman', 'c'], false)).toBeUndefined()
  })

  it('searches a trailing letter as the whole words before it, and keeps the hits it starts a word of (#6)', async () => {
    const doc = (id: string, name: string) => ({ id, kind: 'street', name, locality: ['Hopeman'], country: 'GB', location: [57.7, -3.4], importance: 0.5, _meta: { textMatch: 100 } })
    const { driver, calls } = fakeDriver({ hits: [doc('1', 'Hopeman Road'), doc('2', 'Clark Crescent'), doc('3', 'Harbour Street')] })
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const [hits] = await index.search([{ text: 'hopeman c' }])
    expect(calls[1]![0]).toMatchObject({ q: 'hopeman', prefix: 'false,false,false,false,false', limit: config.mapshq.typesense.letterHintDepth })
    expect(hits!.map(h => h.document.name)).toEqual(['Clark Crescent'])

    // As in Typesense, the letter begins a word of the name, alternate names, locality or postcode, never the region.
    const regions = fakeDriver({ hits: [{ ...doc('1', 'Hansard Road'), region: ['MO'] }, { ...doc('2', 'Hansard Lane'), locality: ['Maynardville'] }] })
    const [byLocality] = await new TypesenseStreetIndex(regions.driver, { release: 'r1' }).search([{ text: 'hansard m' }])
    expect(byLocality!.map(h => h.document.name)).toEqual(['Hansard Lane'])

    // With tokens that may be dropped and no hit starting a word with the letter, the rest stay, as dropped.
    const none = fakeDriver({ hits: [doc('1', 'Hopeman Road')] })
    const [kept] = await new TypesenseStreetIndex(none.driver, { release: 'r1' }).search([{ text: 'hopeman z', dropTokens: true }])
    expect(kept!.map(h => [h.document.name, h.droppedTokens])).toEqual([['Hopeman Road', 1]])
    const [strict] = await new TypesenseStreetIndex(none.driver, { release: 'r1' }).search([{ text: 'hopeman z' }])
    expect(strict).toEqual([])

    // Words before the letter that match a few pages: the other pages are fetched and looked through too.
    const pages = fakeDriver({ hits: [doc('1', 'Hopeman Road')], found: 120 })
    await new TypesenseStreetIndex(pages.driver, { release: 'r1' }).search([{ text: 'hopeman c' }])
    expect(pages.calls[2]!.map(c => [c.q, c.offset])).toEqual([['hopeman', 50], ['hopeman', 100]])

    // More than letterHintPages pages: the engine looks for the letter, as a filter beside the others (#262).
    const letterD = '(name: d* || name_alt: d* || locality: d* || postcodes: d*)'
    const filtered = (search: Record<string, unknown>): boolean => String(search.filter_by ?? '').includes(': d*')
    const many = fakeDriver({ hits: s => [{ ...(filtered(s) ? doc('2', 'Westfield Drive') : doc('1', 'Westfield')), country: 'US' }], found: 5031 })
    const [found] = await new TypesenseStreetIndex(many.driver, { release: 'r1' }).search([{ text: 'westfield d', countries: ['US'] }])
    // Before that filter the names alone, for the first page may be the streets of a town called Westfield (#343).
    expect(many.calls.map(c => c.map(s => [s.q, s.query_by === 'name,name_alt', s.filter_by]))).toEqual([
      [['westfield', true, 'country:=[`US`]'], ['westfield', true, 'kind:=[`place`]']], [['westfield', false, 'country:=[`US`]']], [['westfield', false, `country:=[\`US\`] && ${letterD}`]]])
    expect(many.calls[2]![0]).toMatchObject({ prefix: 'false,false,false,false,false', max_filter_by_candidates: config.mapshq.typesense.maxCandidates })
    expect(many.calls[1]![0]!.max_filter_by_candidates).toBeUndefined()
    expect(many.calls.every(c => c[0]!.prioritize_exact_match === false)).toBe(true)
    expect(found!.map(h => h.document.name)).toEqual(['Westfield Drive'])
    const inTown = Array.from({ length: 50 }, (_, n) => ({ ...doc(`t${n}`, 'Elm Street'), locality: ['Westfield'] }))
    const drives = Array.from({ length: 12 }, (_, n) => doc(`d${n}`, 'Westfield Drive'))
    const byName = fakeDriver({ hits: s => s.query_by === 'name,name_alt' ? drives : inTown, found: 5031 })
    const [named] = await new TypesenseStreetIndex(byName.driver, { release: 'r1' }).search([{ text: 'westfield d', limit: 10 }])
    expect(byName.calls).toHaveLength(1)
    expect(new Set(named!.map(h => h.document.name))).toEqual(new Set(['Westfield Drive']))
    // The same few streets on both pages are not counted twice.
    const twice = fakeDriver({ hits: drives.slice(0, 6), found: 5031 })
    await new TypesenseStreetIndex(twice.driver, { release: 'r1' }).search([{ text: 'westfield d', limit: 10 }])
    expect(twice.calls).toHaveLength(4)
    // Three more pages of names, where the first has some, and no filter when they have enough.
    const later = fakeDriver({ hits: s => s.query_by === 'name,name_alt' ? s.offset === 100 ? drives : [...drives.slice(0, 3), ...inTown] : inTown, found: 5031 })
    const [fromLater] = await new TypesenseStreetIndex(later.driver, { release: 'r1' }).search([{ text: 'westfield d', limit: 10 }])
    expect(later.calls.map(c => c.map(s => s.offset))).toEqual([[undefined, undefined], [50, 100, 150]])
    expect(new Set(fromLater!.map(h => h.document.name))).toEqual(new Set(['Westfield Drive']))
    // Only the fields the reading searches, and no filter of its own without another.
    const names = fakeDriver({ hits: [doc('1', 'Westfield')], found: 5031 })
    await new TypesenseStreetIndex(names.driver, { release: 'r1' }).search([{ text: 'westfield d', fields: ['name', 'region'] }])
    expect(names.calls.map(c => c.map(s => [s.query_by, s.filter_by]))).toEqual([[['name', undefined], ['name', 'kind:=[`place`]']], [['name,region', undefined]], [['name,region', '(name: d*)']]])
    // None anywhere: the words without the letter, as dropped, when that is asked for.
    const nowhere = fakeDriver({ hits: s => filtered(s) ? [] : [doc('1', 'Westfield')], found: 5031 })
    const [without] = await new TypesenseStreetIndex(nowhere.driver, { release: 'r1' }).search([{ text: 'westfield d', dropTokens: true }])
    expect(without!.map(h => [h.document.name, h.droppedTokens])).toEqual([['Westfield', 1]])

    // Unless the first page already fills the answer with names it starts a word of (#230):
    // one call, and a street that only borrows the letter from its town is left out.
    const town = { ...doc('0', '28th Court'), locality: ['Seattle'] }
    const streets = Array.from({ length: 6 }, (_, i) => doc(String(i + 1), '28th Street'))
    const filled = fakeDriver({ hits: [town, ...streets, doc('9', '28th Avenue')], found: 4000 })
    const [quick] = await new TypesenseStreetIndex(filled.driver, { release: 'r1' }).search([{ text: '28th s', limit: 6 }])
    expect(filled.calls.map(c => c.map(s => s.q))).toEqual([['28th', '28th']])
    expect(quick!.map(h => h.document.id)).toEqual(['1', '2', '3', '4', '5', '6'])

    // One name short: the letter search fills it, and the town's street stays out.
    const second = fakeDriver({ hits: s => String(s.filter_by ?? '').includes('s*') ? [town, ...streets, doc('7', '28th Street')] : [town, ...streets], found: 4000 })
    const [paged] = await new TypesenseStreetIndex(second.driver, { release: 'r1' }).search([{ text: '28th s', limit: 7 }])
    expect(second.calls.map(c => c.length)).toEqual([2, 3, 1, 1])
    expect(paged!.map(h => h.document.id)).toEqual(['1', '2', '3', '4', '5', '6', '7'])

    // A letter only towns have: their streets are the answer.
    const towns = fakeDriver({ hits: [{ ...town, locality: ['Hull'] }, doc('9', '28th Avenue')], found: 4000 })
    const [byTown] = await new TypesenseStreetIndex(towns.driver, { release: 'r1' }).search([{ text: '28th u', limit: 6 }])
    expect(byTown).toEqual([])
    const [hull] = await new TypesenseStreetIndex(towns.driver, { release: 'r1' }).search([{ text: '28th h', limit: 6 }])
    expect(hull!.map(h => h.document.id)).toEqual(['0', '9'])

    // A sign is no letter: as typed.
    expect(letterHint(['main', '&'], true)).toBeUndefined()

    // Whole words and a lone letter go to the engine as typed.
    await index.search([{ text: 'main str' }, { text: 'r' }])
    expect(calls.at(-1)!.map(c => [c.q, c.prefix])).toEqual([['main str', 'true,true,true,true,false'], ['r', 'true,true,true,true,false']])
  })

  it('asks near the point first for a word that every street has (#343)', async () => {
    for (const [text, words, start] of [['rue', 'rue'], ['calle', 'calle'], ['rue de', 'rue', 'de'], ['rue de la', 'rue de', 'la'], ['via r', 'via', 'r'], ['w m', 'w', 'm'], ['st ma', 'st', 'ma'], ['via v', 'via', 'v']] as Array<[string, string, string?]>)
      expect(onlyCommon(text.split(' '), true)).toEqual({ words: words.split(' '), ...(start ? { start } : {}) })
    // Another word, or the beginning of any.
    for (const text of ['rivoli', 'rue rivoli', 'elm st', 'de', 'n', 'rue 5'])
      expect(onlyCommon(text.split(' '), true)).toBeUndefined()

    const doc = (n: number, name: string, kind = 'street', country = 'FR') => ({ id: `${name}${n}`, kind, name, locality: ['Paris'], country, location: [48.86, 2.35], importance: 0.5, _meta: { textMatch: 100, textMatchInfo: { tokens_matched: 1, typo_prefix_score: 0, num_tokens_dropped: 0 } } })
    const page = (name: string, count: number) => Array.from({ length: count }, (_, n) => doc(n, name))
    const filterOf = (s: Record<string, unknown>) => String(s.filter_by).split(':')[0]
    const asked = async (text: string, near: (s: Record<string, unknown>) => ReturnType<typeof page>, more: Partial<StreetHypothesis> = {}) => {
      const { driver, calls } = fakeDriver({ found: 4000, hits: s => filterOf(s) === 'cell' ? near(s) : filterOf(s) === 'kind' ? [doc(0, 'Rue', 'place')] : page('Rue de Loin', 50) })
      const [list] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, proximity: { lat: 48.86, lng: 2.35 }, dropTokens: true, limit: 12, ...more }])
      return { names: new Set(list!.map(hit => hit.document.name)), calls: calls.map(c => c.map(s => [s.q, s.prefix, filterOf(s)])), all: calls, first: calls[0]! }
    }
    // The streets near, two pages, streets before places: the word itself is not searched for.
    const rue = await asked('rue', s => s.offset ? page('Rue de Rivoli', 12) : page('Avenue Foch', 50))
    expect(rue.calls).toEqual([[['*', 'true,true', 'cell'], ['*', 'true,true', 'cell'], ['rue', 'false,false', 'kind']]])
    expect(rue.first.map(s => s.offset)).toEqual([0, 50, undefined])
    expect(String(rue.first[0]!.sort_by)).toStartWith('_eval(kind:=[place,')
    expect(rue.names).toEqual(new Set(['Rue', 'Rue de Rivoli']))

    // Letters are searched for alone, and never as a filter, which reads the whole index.
    const ma = await asked('rue ma', s => s.offset ? page('Avenue Marceau', 50) : page('Rue Mazarine', 50))
    expect(ma.calls).toEqual([[['ma', 'true,true', 'cell'], ['ma', 'true,true', 'cell'], ['rue', 'false,false', 'kind']]])
    expect(String(ma.first[0]!.filter_by)).not.toContain('name')
    expect(ma.names).toEqual(new Set(['Rue Mazarine']))
    // `de` is a word of millions of names itself.
    const de = await asked('rue de', s => s.offset ? page('Avenue de Paris', 50) : page('Rue de Rivoli', 50))
    expect(de.calls).toEqual([[['*', 'true,true', 'cell'], ['*', 'true,true', 'cell'], ['rue', 'false,false', 'kind']]])
    expect(de.names).toEqual(new Set(['Rue de Rivoli']))

    // Every rue begins with the letter: another word has to, among four pages of them where the first streets have none.
    const mixed = [...page('Rue de Paris', 40), ...page('Rue de Rennes', 10)]
    const r = await asked('rue r', () => mixed)
    expect(r.calls).toEqual([[['*', 'true,true', 'cell'], ['*', 'true,true', 'cell'], ['rue', 'false,false', 'kind']]])
    expect(r.names).toEqual(new Set(['Rue de Rennes']))
    const later = await asked('rue r', s => s.q === 'rue' ? mixed : page('Rue de Paris', 50))
    expect(later.calls.slice(1)).toEqual([Array.from({ length: 2 }, () => ['rue', 'false,false', 'cell'])])
    // Two pages more where those have too few.
    const last = await asked('rue r', s => s.q === 'rue' && Number(s.offset) >= 100 ? mixed : page('Rue de Paris', 50))
    expect(last.calls.slice(1)).toEqual([1, 2].map(() => Array.from({ length: 2 }, () => ['rue', 'false,false', 'cell'])))
    expect(last.names).toEqual(new Set(['Rue de Rennes']))
    expect(later.names).toEqual(new Set(['Rue de Rennes']))
    // The first pages have few or none, for avenues come first there: the word is searched for near the point, the area gathered first.
    for (const first of [[...page('Rue de Lyon', 4), ...page('Cours Vitton', 46)], page('Avenue Foch', 50)]) {
      const lyon = await asked('rue', s => s.q === 'rue' ? page('Rue Garibaldi', 12) : s.offset ? page('Avenue Foch', 50) : first)
      expect(lyon.calls.slice(1)).toEqual([[['rue', 'false,false', 'cell']]])
      expect(lyon.names).toContain('Rue Garibaldi')
      expect(lyon.all[1]![0]).toMatchObject({ enable_lazy_filter: false, prioritize_exact_match: false, num_typos: 0, limit: 50 })
    }
    expect((await asked('rue de', s => s.q === 'rue de' ? page('Rue de Rivoli', 12) : page('Avenue Foch', 50))).calls.slice(1)).toEqual([[['rue de', 'true,true', 'cell']]])
    // Too few near after all, or none of the country asked for: the search as typed, near and everywhere.
    expect((await asked('rue', () => page('Avenue Foch', 50))).calls.slice(1)).toEqual([[['rue', 'false,false', 'cell']], [['rue', 'true,true,true,true,false', 'cell'], ['rue', 'true,true,true,true,false', 'undefined']]])
    expect((await asked('rue', () => page('Rue de Rivoli', 50), { countries: ['BE'] })).calls[2]!.map(s => s[2])).toEqual(['cell', 'country'])
    // Without a point nothing is near.
    const nowhere = await asked('rue', () => [], { proximity: undefined })
    expect(nowhere.calls).toHaveLength(1)
  })

  it('asks once for what two spellings share (#343)', async () => {
    const { driver, calls } = fakeDriver({ hits: s => s.q === 'k' ? Array.from({ length: 10 }, (_, n) => ({ id: String(n), kind: 'street', name: 'Ave Doctor Kelly', country: 'MX', location: [23.1, -97.2], importance: 0.5, _meta: { textMatch: 100 } })) : [], ms: 240 })
    const rounds: EngineRound[] = []
    const near = { limit: 10, proximity: { lat: 23.1, lng: -97.2 }, countries: ['MX'] }
    const [doctor] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'ave doctor k', ...near }, { text: 'ave dr k', ...near }], { onEngineSearches: round => void rounds.push(round) })
    expect(calls[0]!.filter(s => s.q === 'k').map(s => s.offset ?? 0)).toEqual([0, 50])
    expect(rounds[0]!.searches.filter(s => s.q === 'k').map(s => s.ms)).toEqual([240, 240, 0, 0])
    expect(new Set(doctor!.map(hit => hit.document.name))).toEqual(new Set(['Ave Doctor Kelly']))
  })

  it('tells what the engine was asked, where one wants to know (#343)', async () => {
    const { driver } = fakeDriver({ found: 7 })
    const rounds: EngineRound[] = []
    await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'rue rivoli', countries: ['FR'] }], { onEngineSearches: round => void rounds.push(round) })
    expect(rounds[0]!.searches).toEqual([{ q: 'rue rivoli', fields: 'name,name_alt,locality,postcodes,region', prefix: 'true,true,true,true,false', filter: 'country:=[`FR`]', found: 7, ms: 0 }])
    expect(rounds[0]!.ms).toBeGreaterThanOrEqual(0)
  })

  it('reads every street with a name to find the begun town, where they are few (#343)', async () => {
    const doc = (n: number, name: string, town: string) => ({ id: `${name}${town}${n}`, kind: 'street', name, locality: [town], country: 'CA', location: [45.5, -73.6], importance: 0.5, _meta: { textMatch: 100 } })
    const asked = async (text: string, found: number, hits: Array<ReturnType<typeof doc>>, dropTokens = false) => {
      const { driver, calls } = fakeDriver({ found, hits: s => s.q === text ? [] : hits.slice(Number(s.offset ?? 0), Number(s.offset ?? 0) + Number(s.limit)) })
      const [list] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, countries: ['CA'], dropTokens, limit: 10 }])
      return { towns: list!.map(hit => hit.document.locality[0]), queries: calls.flat().map(s => s.q) }
    }
    const clark = [doc(1, 'rue Clark', 'Sherbrooke'), doc(2, 'rue Clark', 'Montréal'), doc(3, 'rue Clark', 'Waterloo')]
    for (const dropTokens of [false, true]) {
      const few = await asked('rue clark mon', 3, clark, dropTokens)
      expect(few.towns).toEqual(['Montréal'])
      expect(few.queries).not.toContain('rue clark mon')
    }
    // More than a page: the others are read too.
    const more = [...Array.from({ length: 60 }, (_, n) => doc(n, 'rue Clark', 'Sherbrooke')), doc(1, 'rue Clark', 'Montréal')]
    expect((await asked('rue clark mon', 61, more)).towns).toEqual(['Montréal'])
    // The name goes on with the word begun, and another reading of it is not searched for as typed either.
    const { driver, calls } = fakeDriver({ hits: s => String(s.q).startsWith('avenue du docteur') ? [doc(1, 'Avenue du Docteur-Penfield', 'Montréal'), doc(2, 'Avenue du Docteur', 'Granby')] : [] })
    const lists = await new TypesenseStreetIndex(driver, { release: 'r1' }).search(['avenue du docteur pen', 'avenue du dr pen'].map(text => ({ text, countries: ['CA'], limit: 10 })))
    expect(lists.map(list => list.map(hit => hit.document.name))).toEqual([['Avenue du Docteur-Penfield'], []])
    expect(calls.flat().filter(s => String(s.q).endsWith(' pen'))).toEqual([])
    // Two letters may go on with one street's name and begin the town of another, called just that: both are answers (#320).
    const dante = [doc(1, 'Piazza Dante Rosati', 'Argegno'), doc(2, 'Piazza Dante', 'Roma'), doc(3, 'Piazza Dante', 'Agosta')]
    const begun = async (streets: typeof dante) => {
      const { driver, calls } = fakeDriver({ hits: s => s.q === 'piazza dante' && !String(s.filter_by).includes('place') ? streets : [] })
      const [list] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'piazza dante ro', countries: ['CA'], limit: 10 }])
      return { towns: list!.map(hit => hit.document.locality[0]).sort(), rounds: calls.length }
    }
    expect(await begun(dante)).toEqual({ towns: ['Argegno', 'Roma'], rounds: 1 })
    expect(await begun([dante[0]!, dante[2]!])).toEqual({ towns: ['Argegno'], rounds: 1 })
    // A misspelt street: none has the name, so those spelled almost like it are read. Four words need no type among them.
    for (const [text, name] of [['rue clarck mon', 'rue Clark'], ['côte du beaber hall mon', 'côte du Beaver Hall']] as const) {
      const near = fakeDriver({ hits: s => Number(s.num_typos) ? [doc(1, name, 'Sherbrooke'), doc(2, name, 'Montréal')] : [] })
      const [streets] = await new TypesenseStreetIndex(near.driver, { release: 'r1' }).search([{ text, countries: ['CA'], limit: 10 }])
      expect(streets!.map(hit => hit.document.locality[0])).toEqual(['Montréal'])
      expect(near.calls.map(c => c.map(s => [s.q === text, s.num_typos]))).toEqual([[[false, 0]], [[false, 1]]])
      // Not where the reading allows no typos.
      const strict = fakeDriver()
      await new TypesenseStreetIndex(strict.driver, { release: 'r1' }).search([{ text, countries: ['CA'], typos: false, limit: 10 }])
      expect(strict.calls.flat().every(s => !s.num_typos)).toBe(true)
    }
    // A misspelt town is the engine's to find.
    expect((await asked('rue clark montreel', 3, clark)).queries).toContain('rue clark montreel')
    // None in such a town, none called just that, too many of them, or no type before the word: asked as typed.
    expect((await asked('rue clark que', 3, clark)).queries).toContain('rue clark que')
    expect((await asked('rue clark mon', 1, [doc(1, 'rue Clark Nord', 'Montréal')])).queries).toContain('rue clark mon')
    expect((await asked('rue clark mon', 5000, clark)).queries).toContain('rue clark mon')
    expect((await asked('wien clark mon', 3, clark)).queries[0]).toBe('wien clark mon')
  })

  it('skips allNamed rounds when the prefix ends in a non-closing word or has no exact match on page 1 (#343)', async () => {
    expect(wholeName(['rue', 'du', 'mont', 'st', 'michel'], true)).toBeUndefined()
    expect(wholeName(['rue', 'principale', 'st', 'an'], true)).toBeUndefined()
    expect(wholeName(['avenue', 'charles', 'de', 'gaulle'], true)).toBeUndefined()
    expect(wholeName(['rue', 'jean', 'de', 'la', 'fontaine'], true)).toBeUndefined()
    expect(wholeName(['calle', 'virgen', 'del', 'pilar'], true)).toBeUndefined()
    // Valid street names ending in `st`, `d`, `dos`, or a non-common word stay eligible.
    expect(wholeName(['main', 'st', 'bo'], true)).toEqual(['main', 'st'])
    expect(wholeName(['park', 'st', 'bo'], true)).toEqual(['park', 'st'])
    expect(wholeName(['grand', 'ave', 'd', 'ny'], true)).toEqual(['grand', 'ave', 'd'])
    expect(wholeName(['calle', 'gran', 'dos', 'ma'], true)).toEqual(['calle', 'gran', 'dos'])
    expect(wholeName(['rue', 'clark', 'mon'], true)).toEqual(['rue', 'clark'])

    // Even when `wholeName` allows a common trailing word (such as `avenue du mont st`), page 1 keeps
    // exact-match priority and skips pages 2..N when no exact match exists on page 1.
    const doc = (n: number, name: string, town: string) => ({ id: `${name}${town}${n}`, kind: 'street', name, locality: [town], country: 'FR', location: [48.625, -1.405], importance: 0.5, _meta: { textMatch: 100 } })
    const longer = Array.from({ length: 89 }, (_, n) => doc(n, 'Avenue du Mont Saint-Michel', `Town ${n}`))
    const noExact = fakeDriver({ found: 89, hits: s => longer.slice(Number(s.offset ?? 0), Number(s.offset ?? 0) + Number(s.limit)) })
    await new TypesenseStreetIndex(noExact.driver, { release: 'r1' }).search([{ text: 'avenue du mont st michel', countries: ['FR'], limit: 20 }])
    const nameCalls = noExact.calls.flat().filter(s => s.query_by === 'name,name_alt')
    expect(nameCalls).toHaveLength(1)
    expect(nameCalls[0]!.prioritize_exact_match).toBeUndefined()

    // When an exact match IS on page 1 (for example `main st`), page 2 is still read so all exact streets are seen.
    const exacts = [...Array.from({ length: 60 }, (_, n) => doc(n, 'Main St', `Town ${n}`)), doc(61, 'Main St', 'Boston')]
    const withExact = fakeDriver({ found: 61, hits: s => exacts.slice(Number(s.offset ?? 0), Number(s.offset ?? 0) + Number(s.limit)) })
    const [boston] = await new TypesenseStreetIndex(withExact.driver, { release: 'r1' }).search([{ text: 'main st bos', countries: ['FR'], limit: 10 }])
    expect(boston!.map(hit => hit.document.locality[0])).toEqual(['Boston'])
    expect(withExact.calls.flat().filter(s => s.query_by === 'name,name_alt').map(s => s.offset ?? 0)).toEqual([0, 50])
  })

  it('takes a half-typed letter for a word not typed yet, or where there is none for any (#343)', async () => {
    const doc = (n: number, name: string) => ({ id: `${name}${n}`, kind: 'street', name, locality: ['Lyon'], country: 'FR', location: [45.76, 4.84], importance: 0.5, _meta: { textMatch: 100 } })
    const page = (name: string, count: number) => Array.from({ length: count }, (_, n) => doc(n, name))
    const names = async (hits: (s: Record<string, unknown>) => ReturnType<typeof page>, text = 'rue de r') => {
      const { driver, calls } = fakeDriver({ found: 4000, hits })
      const [list] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, countries: ['FR'], dropTokens: true, limit: 10 }])
      return { names: new Set(list!.map(hit => hit.document.name)), calls: calls.map(c => c.map(s => [s.q, s.offset])) }
    }
    // The first page is full of others, which all have the r of rue: the next pages are read, for a filter would leave them all.
    const later = await names(s => s.offset === 100 ? page('Rue de la République', 12) : page('Rue de Paris', 50))
    expect(later.calls.slice(1)).toEqual([[['rue de', 50], ['rue de', 100], ['rue de', 150]]])
    expect(later.names).toEqual(new Set(['Rue de la République']))
    expect((await names(() => page('Rue de Paris', 50))).names).toEqual(new Set(['Rue de Paris']))
  })

  it('gathers the streets near the point or in the country first only for words that every street has (#343)', async () => {
    const near = { proximity: { lat: 48.86, lng: 2.35 } }
    const { driver, calls } = fakeDriver()
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const lazy = async (h: StreetHypothesis): Promise<unknown[]> => {
      calls.length = 0
      await index.search([h])
      return calls.find(c => String(c[0]!.query_by).includes('locality'))!.map(s => [String(s.filter_by).split(':')[0], s.enable_lazy_filter])
    }
    expect(await lazy({ text: 'rue', ...near })).toEqual([['cell', false], ['undefined', undefined]])
    expect(await lazy({ text: 'rue', countries: ['FR'] })).toEqual([['country', false]])
    // A word few streets have is found sooner as before.
    expect(await lazy({ text: 'rue rivoli', ...near })).toEqual([['cell', undefined], ['undefined', undefined]])
    expect(await lazy({ text: 'rue rivoli', countries: ['FR'] })).toEqual([['country', undefined]])
  })

  it('reads the names left where they are few, and takes another spelling for its names alone (#343)', async () => {
    const doc = (n: number, name: string) => ({ id: `${name}${n}`, kind: 'street', name, locality: ['Kelowna'], country: 'CA', location: [49.9, -119.5], importance: 0.5, _meta: { textMatch: 100 } })
    const page = (name: string, count: number) => Array.from({ length: count }, (_, n) => doc(n, name))
    // The first page has none of the ten wanted, and the ninth all.
    const few = fakeDriver({ found: 452, hits: s => Number(s.offset ?? 0) === 400 ? page('White Court', 12) : page('White Road', 50) })
    const [white] = await new TypesenseStreetIndex(few.driver, { release: 'r1' }).search([{ text: 'white co', countries: ['CA'], limit: 10 }])
    expect(new Set(white!.map(hit => hit.document.name))).toEqual(new Set(['White Court']))
    expect(few.calls.flat().map(s => s.q)).not.toContain('white co')

    // The names of one spelling fill the answer, and the other has a single one.
    const isTowns = (s: Record<string, unknown>) => String(s.filter_by).startsWith('kind:=')
    const asked = async (harbours: number, name = 'Harbour Street', town?: string) => {
      const { driver, calls } = fakeDriver({ hits: s => isTowns(s) ? town ? [{ ...doc(0, town), kind: 'place' }] : [] : String(s.q).startsWith('harbour') ? page(name, harbours) : page('Harbor Stables', 1) })
      const lists = await new TypesenseStreetIndex(driver, { release: 'r1' }).search(['harbour st', 'harbor st'].map(text => ({ text, countries: ['CA'], limit: 10 })))
      return { found: lists.map(list => list.length), typed: calls.flat().map(s => s.q).filter(q => String(q).endsWith(' st')) }
    }
    expect(await asked(12)).toEqual({ found: [10, 1], typed: [] })
    // All there are, and called just that, or going on so: few are enough.
    expect(await asked(3)).toEqual({ found: [3, 1], typed: [] })
    expect(await asked(3, 'Harbour Stables Road')).toEqual({ found: [3, 1], typed: [] })
    // Where a town is called Harbour its streets may be meant, so every record with the word is read.
    expect(await asked(3, 'Harbour Stables Road', 'Harbour')).toEqual({ found: [3, 1], typed: [] })
    const old = fakeDriver({ hits: s => isTowns(s) ? [] : page('Old Harbour', 3) })
    await new TypesenseStreetIndex(old.driver, { release: 'r1' }).search([{ text: 'harbour st', countries: ['CA'], limit: 10 }])
    expect(old.calls.flat().map(s => s.q)).toContain('harbour st')

    // A name that begins with the letters itself: another word has to.
    const stephanie = fakeDriver({ hits: s => isTowns(s) ? [] : [doc(1, 'Stephanie Street'), doc(2, 'Stephanie Road')] })
    const [stephanies] = await new TypesenseStreetIndex(stephanie.driver, { release: 'r1' }).search([{ text: 'stephanie st', countries: ['CA'], limit: 10 }])
    expect(stephanies!.map(hit => hit.document.name)).toEqual(['Stephanie Street'])
    expect(stephanie.calls).toHaveLength(1)

    // A misspelt name of one word, with its type begun.
    const walton = fakeDriver({ hits: s => Number(s.num_typos) && !isTowns(s) ? [doc(1, 'Walton Street'), doc(2, 'Walton Road')] : [] })
    const [waltons] = await new TypesenseStreetIndex(walton.driver, { release: 'r1' }).search([{ text: 'wialton st', countries: ['CA'], limit: 10 }])
    expect(waltons!.map(hit => hit.document.name)).toEqual(['Walton Street'])
    expect(walton.calls.flat().map(s => s.q)).not.toContain('wialton st')

    // Another spelling whose names take two pages.
    const dundas = fakeDriver({ hits: s => isTowns(s) ? [] : page('Dundas Street', 84).slice(Number(s.offset ?? 0), Number(s.offset ?? 0) + 50), found: 84 })
    await new TypesenseStreetIndex(dundas.driver, { release: 'r1' }).search(['dundas st', 'dunda s st'].map(text => ({ text, countries: ['CA'], limit: 10 })))
    expect(dundas.calls.flat().map(s => s.q)).not.toContain('dunda s st')
  })

  it('reads every record with the words before the last where they are few, instead of trying every word it begins (#343)', async () => {
    const doc = (n: number, name: string, locality: string, country = 'GB') => ({ id: `${name}${n}`, kind: 'street', name, locality: [locality], country, location: [52, -0.7], importance: 0.5, _meta: { textMatch: 100 } })
    const ask = async (hits: (s: Record<string, unknown>) => ReturnType<typeof doc>[], h: { text: string, countries?: string[], dropTokens?: boolean }) => {
      const { driver, calls } = fakeDriver({ hits })
      const [found] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ countries: ['GB'], limit: 10, ...h }])
      return { found: found!.map(hit => [hit.document.name, hit.document.locality[0], ...(hit.droppedTokens ? [hit.droppedTokens] : [])]), asked: calls.flat().map(s => s.q) }
    }
    const inAll = (s: Record<string, unknown>): boolean => String(s.query_by).includes('locality')
    const close = [doc(1, 'Ashdown Close', 'Milton Keynes'), doc(2, 'Ashdown Close', 'Milton Abbot')]
    expect(await ask(s => inAll(s) ? close : [], { text: 'ashdown close milton ke' })).toEqual({ found: [['Ashdown Close', 'Milton Keynes']], asked: expect.not.arrayContaining(['ashdown close milton ke']) })
    // Misspelt: with typos, once none has the words as typed.
    const misspelt = await ask(s => inAll(s) && Number(s.num_typos) ? close : [], { text: 'ashdwn close milton ke' })
    expect(misspelt.found).toEqual([['Ashdown Close', 'Milton Keynes']])
    expect(misspelt.asked).not.toContain('ashdwn close milton ke')
    // None has the letters, and no word is long enough to be misspelt: nothing, or the words without them where that is asked for.
    const gate = [doc(3, 'Elm Gate', 'Hull')]
    expect(await ask(s => inAll(s) ? gate : [], { text: 'elm gate xy' })).toEqual({ found: [], asked: expect.not.arrayContaining(['elm gate xy']) })
    expect(await ask(s => inAll(s) ? gate : [], { text: 'elm gate xy', dropTokens: true })).toEqual({ found: [['Elm Gate', 'Hull', 1]], asked: expect.not.arrayContaining(['elm gate xy']) })
    // A longer last word is quick to look for, except in a small country, whose streets are gathered first.
    expect((await ask(s => inAll(s) ? close : [], { text: 'ashdown close milton keynes' })).asked).toContain('ashdown close milton keynes')
    const berg = fakeDriver({ hits: s => inAll(s) ? [doc(4, 'Auf Berg', 'Mauren', 'LI')] : [] })
    const [mauren] = await new TypesenseStreetIndex(berg.driver, { release: 'r1' }).search([{ text: 'auf berg mauren', countries: ['LI'], limit: 10 }])
    expect(mauren!.map(hit => hit.document.name)).toEqual(['Auf Berg'])
    expect(berg.calls.flat().every(s => s.q === 'auf berg' && s.enable_lazy_filter === false)).toBe(true)
  })

  it('reads all streets of a type near the point for the letter after it, where they are few (#343)', async () => {
    const doc = (n: number, name: string, km = 0) => ({ id: `${name}${n}`, kind: 'street', name, locality: ['Lipce'], country: 'PL', location: [51.1 + km / 111, 19.6], importance: 0.5, _meta: { textMatch: 100 } })
    const near = (s: Record<string, unknown>): boolean => String(s.filter_by).includes('cell')
    const ask = async (streets: ReturnType<typeof doc>[], found = streets.length, text = 'ul k') => {
      const { driver, calls } = fakeDriver({ hits: s => near(s) && s.q === 'ul' ? streets : [], found: found || undefined })
      const [hits] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, limit: 10, proximity: { lat: 51.1, lng: 19.6 } }])
      return { names: hits!.map(hit => hit.document.name), begun: calls.flat().filter(s => s.q === text && near(s)).length }
    }
    const streets = [...Array.from({ length: 11 }, (_, n) => doc(n, 'Ul Kwiatowa')), doc(20, 'Ul Polna')]
    expect(await ask(streets, 90)).toEqual({ names: Array.from({ length: 10 }, () => 'Ul Kwiatowa'), begun: 0 })
    // Also where the letter is short for a type: `f`, `g`, `p`.
    expect((await ask(streets.map(s => ({ ...s, name: s.name.replace('Kwiatowa', 'Gdanska') })), 90, 'ul g')).begun).toBe(0)
    // Too many to read: the engine looks for the letter.
    expect((await ask(streets, 5000)).begun).toBe(1)
    // A few hundred: cell by cell, with the pages after the first of each.
    const { driver, calls } = fakeDriver({ hits: s => near(s) && s.q === 'ul' ? streets : [], found: s => s.q !== 'ul' ? 5000 : /cell:=\[\d+,/.test(String(s.filter_by)) ? 700 : 80 })
    const [hits] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'ul k', limit: 10, proximity: { lat: 51.1, lng: 19.6 } }])
    expect(new Set(hits!.map(hit => hit.document.name))).toEqual(new Set(['Ul Kwiatowa']))
    const cells = calls.flat().filter(s => /cell:=\[\d+\]/.test(String(s.filter_by)))
    expect(new Set(cells.map(s => s.filter_by)).size).toBe(9)
    expect(cells).toHaveLength(18)
    expect(calls.flat().filter(s => s.q === 'ul k')).toEqual([])
  })

  it('knows every record with the words before a letter or two, or that there is none (#343)', async () => {
    const thann = { id: '1', kind: 'street', name: 'Rue de Thann', locality: ['Paris 17e Arrondissement'], country: 'FR', location: [48.9, 2.3], importance: 0.5, _meta: { textMatch: 100 } }
    const paris = fakeDriver({ hits: s => s.q === 'rue de thann paris 17e' && String(s.query_by).includes('locality') ? [thann] : [] })
    const [found] = await new TypesenseStreetIndex(paris.driver, { release: 'r1' }).search([{ text: 'rue de thann paris 17e a', limit: 10, dropTokens: true, proximity: { lat: 45, lng: 3.3 } }])
    expect(found!.map(hit => hit.document.name)).toEqual(['Rue de Thann'])
    // One record in the whole index has the words, so none is asked for near the point.
    expect(paris.calls.flat().filter(s => String(s.query_by).includes('locality') && String(s.filter_by ?? '').includes('cell'))).toEqual([])
    // Nothing has `egga str`: the last word is dropped, not tried.
    const egga = fakeDriver({ hits: [] })
    const none = await new TypesenseStreetIndex(egga.driver, { release: 'r1' }).search([{ text: 'egga str va', countries: ['LI'], limit: 10, dropTokens: true }])
    expect(none).toEqual([[]])
    expect(egga.calls.flat().map(s => s.q)).not.toContain('egga str va')
    // A letter that a word typed before begins with stands for another one, where a record has it.
    const oak = (n: number, name: string) => ({ ...thann, id: String(n), name, locality: ['Hull'], country: 'GB' })
    const oaks = fakeDriver({ hits: s => String(s.filter_by).startsWith('kind') ? [] : [oak(1, 'Oakfield Oxford Road'), oak(2, 'Oakfield Lane')] })
    const [ox] = await new TypesenseStreetIndex(oaks.driver, { release: 'r1' }).search([{ text: 'oakfield o', countries: ['GB'], limit: 10 }])
    expect(ox!.map(hit => hit.document.name)).toEqual(['Oakfield Oxford Road'])
  })

  it('searches the words before two letters near a point too, not every word they begin (#343)', async () => {
    const doc = (name: string, lat: number) => ({ id: `${name}${lat}`, kind: 'street', name, locality: ['Lyon'], country: 'FR', location: [lat, 3.3], importance: 0.5, _meta: { textMatch: 100 } })
    const streets = [doc('Ave Franklin Delacroix', 45), doc('Ave Franklin Roosevelt', 45)]
    const { driver, calls } = fakeDriver({ hits: s => String(s.query_by).includes('locality') ? streets : [], found: s => String(s.query_by).includes('locality') ? 3022 : 0 })
    const [hits] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'ave franklin ro', limit: 10, proximity: { lat: 45, lng: 3.3 } }])
    expect(calls.flat().map(s => s.q)).not.toContain('ave franklin ro')
    expect(hits!.map(hit => hit.document.name)).toEqual(['Ave Franklin Roosevelt'])
  })

  it('looks for the other spellings where one has the letter only in a word typed already (#343)', async () => {
    const doc = (name: string, town: string) => ({ id: `${name}${town}`, kind: 'street', name, locality: [town], country: 'DK', location: [55.7, 12.6], importance: 0.5, _meta: { textMatch: 100 } })
    const { driver } = fakeDriver({ hits: (s) => {
      if (!String(s.query_by).includes('locality')) return []
      if (s.q === 'o farimagsgade kobenhavn') return [doc('Lille Farimagsgade', 'Kobenhavn O')]
      return s.q === 'osterr farimagsgade kobenhavn' && Number(String(s.num_typos).split(',')[0]) > 0 ? [doc('Oster Farimagsgade', 'Kobenhavn K')] : []
    } })
    const query = { countries: ['DK'], limit: 10, dropTokens: true }
    const hits = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'o farimagsgade kobenhavn k', ...query }, { text: 'osterr farimagsgade kobenhavn k', ...query }])
    expect(hits[1]!.map(hit => hit.document.name)).toEqual(['Oster Farimagsgade'])
  })

  it('looks near the point only where the country has more streets with all the words than a page (#343)', async () => {
    const teheran = { id: '1', kind: 'street', name: 'Rue de Teheran', locality: ['Paris 8e Arrondissement'], country: 'FR', location: [48.9, 2.3], importance: 0.5, _meta: { textMatch: 100 } }
    const nearby = async (text: string, found: number) => {
      const { driver, calls } = fakeDriver({ hits: s => String(s.query_by).includes('locality') && String(s.q).endsWith('arro') ? [teheran] : [], found: s => String(s.query_by).includes('locality') ? found : 0 })
      const [hits] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, countries: ['FR'], limit: 10, proximity: { lat: 43.8, lng: 1.4 } }])
      return { names: hits!.map(hit => hit.document.name), near: calls.flat().filter(s => s.q === text && String(s.filter_by).includes('cell')).length }
    }
    expect(await nearby('rue de teheran paris 8e arro', 1)).toEqual({ names: ['Rue de Teheran'], near: 0 })
    expect(await nearby('rue de teheran paris 8e arro', 80)).toEqual({ names: ['Rue de Teheran'], near: 1 })
    // A misspelt word may be a street near by, spelled right.
    expect((await nearby('rue de tehran paris 8e arro', 1)).near).toBe(1)

    // Without a country filter, a 3+ word proximity query with 21..50 global matches still fits on one
    // full page (`maxPerPage = 50`) and skips both the near-cell and beside-cell follow-up rounds.
    const streets38 = Array.from({ length: 38 }, (_, n) => ({
      id: `m${n}`,
      kind: 'street',
      name: 'rue du mont st michel',
      locality: [n === 37 ? 'pontorson' : `town ${n}`],
      country: 'FR',
      location: n === 37 ? [48.625, -1.405] : [48.8, 2.3],
      importance: 100 - n,
      _meta: { textMatch: 100 },
    }))
    const single = fakeDriver({ found: 38, hits: s => streets38.slice(0, Number(s.limit ?? 20)) })
    const [mont] = await new TypesenseStreetIndex(single.driver, { release: 'r1' }).search([{
      text: 'rue du mont st michel',
      proximity: { lat: 48.625, lng: -1.405 },
      limit: 20,
    }])
    expect(single.calls).toHaveLength(1)
    expect(single.calls[0]!.map(s => [s.q, s.limit, s.filter_by])).toEqual([['rue du mont st michel', 50, undefined]])
    expect(mont![0]!.document.locality).toEqual(['pontorson'])
    expect(mont).toHaveLength(20)
  })

  it('reads fewer records for a lone letter than for two (#343)', async () => {
    const pagesFor = async (text: string): Promise<number> => {
      const { driver, calls } = fakeDriver({ hits: s => String(s.query_by).includes('locality') ? [{ id: `${s.offset ?? 0}`, kind: 'street', name: 'Via Villafranca', locality: ['Faenza'], country: 'IT', location: [44.1, 11.4], importance: 0.5, _meta: { textMatch: 100 } }] : [], found: 910 })
      await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text, countries: ['IT'], limit: 10 }])
      return new Set(calls.flat().filter(s => s.q === 'via villafranca' && String(s.query_by).includes('locality')).map(s => s.offset ?? 0)).size
    }
    expect(await pagesFor('via villafranca s')).toBeLessThanOrEqual(4)
    expect(await pagesFor('via villafranca sa')).toBe(19)
  })

  it('searches a number of a digit or two as a whole word first (#343)', async () => {
    const doc = (n: number, name: string) => ({ id: String(n), kind: 'street', name, locality: ['New York'], country: 'US', location: [40.7, -74], importance: 0.5, _meta: { textMatch: 100 } })
    const many = fakeDriver({ hits: Array.from({ length: 10 }, (_, n) => doc(n, '83 Street')), found: 900 })
    await new TypesenseStreetIndex(many.driver, { release: 'r1' }).search([{ text: '83', countries: ['US'], limit: 10 }])
    expect(many.calls.flat().map(s => s.prefix)).toEqual(['false,false,false,false,false'])
    const few = fakeDriver({ hits: s => String(s.prefix).startsWith('true') ? [doc(1, '83 Street'), doc(2, '833 Road')] : [doc(1, '83 Street')] })
    const [found] = await new TypesenseStreetIndex(few.driver, { release: 'r1' }).search([{ text: '83', countries: ['US'], limit: 10 }])
    expect(found!.map(hit => hit.document.name)).toEqual(['83 Street', '833 Road'])
  })

  it('keeps an answer that took the engine long, and asks a quick one again (#343)', async () => {
    for (const [ms, times] of [[config.mapshq.typesense.costlyMs, 1], [1, 2]] as const) {
      const { driver, calls } = fakeDriver({ hits: [{ id: '1', kind: 'street', name: 'Calle Mayor', locality: ['Madrid'], country: 'ES', location: [40.4, -3.7], importance: 0.5, _meta: { textMatch: 100 } }], ms })
      const index = new TypesenseStreetIndex(driver, { release: 'r1' })
      const first = await index.search([{ text: 'calle', countries: ['ES'] }])
      expect(await index.search([{ text: 'calle', countries: ['ES'] }])).toEqual(first)
      expect(calls).toHaveLength(times)
    }
  })

  it('answers two trailing letters from the names with the words before them, when a page has enough (#343)', async () => {
    expect(begunWord(['elm', 'st'], true)).toBe('st')
    for (const [tokens, prefix] of [[['elm', 'st'], false], [['elm', 'str'], true], [['st'], true], [['5', '10'], true]] as Array<[string[], boolean]>)
      expect(begunWord(tokens, prefix)).toBeUndefined()
    expect(begunWord(['elm', 's'], true)).toBe('s')
    expect(begunWord(['main', 'ma'], true)).toBe('ma')
    // Every street has the word.
    expect(begunWord(['st', 'ge'], true)).toBeUndefined()

    const doc = (n: number, name: string) => ({ id: `${name}${n}`, kind: 'street', name, locality: ['Chicago'], country: 'US', location: [41.88, -87.63], importance: 0.5, _meta: { textMatch: 100 } })
    const page = (name: string, count: number) => Array.from({ length: count }, (_, n) => doc(n, name))
    const near = { countries: ['US'], proximity: { lat: 41.88, lng: -87.63 }, dropTokens: true, limit: 10 }
    const full = fakeDriver({ hits: [...page('Elm Avenue', 5), ...page('Elm Street', 12)], found: 4000 })
    const [elms] = await new TypesenseStreetIndex(full.driver, { release: 'r1' }).search([{ text: 'elm st', ...near }])
    expect(full.calls[0]!.map(s => [s.q, s.query_by, s.prefix, String(s.filter_by).split(':')[0]])).toEqual([
      ['elm', 'name,name_alt', 'false,false', 'cell'], ['elm', 'name,name_alt', 'false,false', 'country'], ['elm', 'name,name_alt', 'false,false', 'kind']])
    // 4,000 more of them are around the point than were read, so the names right beside it are read too, five pages at most (#452).
    const cells = (s: Record<string, unknown>): string[] => /^cell:=\[([^\]]+)\]/.exec(String(s.filter_by))![1]!.split(',')
    expect(full.calls.slice(1).map(c => c.map(s => [s.q, s.query_by, s.offset ?? 0]))).toEqual([
      [['elm', 'name,name_alt', 0]], [50, 100, 150, 200].map(offset => ['elm', 'name,name_alt', offset])])
    expect(full.calls.slice(1).flat().every(s => cells(s).length <= 4 && cells(s).every(cell => cells(full.calls[0]![0]!).includes(cell)))).toBe(true)
    // Not the streets called only `Elm` first, which would fill the page.
    expect(full.calls[0]!.every(s => s.prioritize_exact_match === false)).toBe(true)
    expect(new Set(elms!.map(h => h.document.name))).toEqual(new Set(['Elm Street']))
    expect(elms).toHaveLength(10)

    // Few near the point, but all there are, and the rest of the country has enough.
    const isNear = (s: Record<string, unknown>) => String(s.filter_by).startsWith('cell')
    const asked = async (hits: (s: Record<string, unknown>) => ReturnType<typeof page>, found: number | undefined, point = true) => {
      const { driver, calls } = fakeDriver({ hits, found })
      const [list] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'elm st', ...near, ...(point ? {} : { proximity: undefined }) }])
      return { list: list!, calls }
    }
    const allNear = await asked(s => page(isNear(s) ? 'Elm Street' : 'North Elm Street', isNear(s) ? 3 : 14), undefined)
    expect(allNear.calls).toHaveLength(1)
    expect(allNear.list).toHaveLength(10)
    // With more of them near than the page has, the next pages near have the others: Elm Park took the places.
    const moreNear = await asked(s => isNear(s) ? s.offset ? page(`Elm Street ${s.offset}`, 4) : [...page('Elm Park', 47), ...page('Elm Street', 3)] : String(s.filter_by).startsWith('kind') ? [] : page('Elm Street far', 14).map(d => ({ ...d, location: [40.71, -74.01] })), 4000)
    expect(moreNear.calls.map(c => c.map(s => [s.q, isNear(s), s.offset]))).toEqual([
      [['elm', true, undefined], ['elm', false, undefined], ['elm', false, undefined]], [['elm', true, 50], ['elm', true, 100], ['elm', true, 150]],
      // And the names right beside the point (#452).
      [['elm', true, undefined]], [['elm', true, 50], ['elm', true, 100], ['elm', true, 150], ['elm', true, 200]]])
    expect(moreNear.list.filter(hit => /^Elm Street \d/.test(hit.document.name)).length).toBeGreaterThan(0)
    expect(moreNear.list.some(hit => hit.document.name === 'Elm Street far')).toBe(false)
    // Not when those have too few either: the rest of the country does not make up for them.
    const fewNear = await asked(s => page('Elm Street', isNear(s) ? 3 : 14), 4000)
    expect(fewNear.calls.map(c => c[0]!.q)).toEqual(['elm', 'elm', 'elm st'])
    // Enough near are an answer, though the country's page is full of towns called so.
    const towns = await asked(s => isNear(s) ? page('Elm Street', 12) : page('Elm Springs', 50), undefined)
    expect(towns.calls).toHaveLength(1)
    expect(towns.list.every(h => h.document.name === 'Elm Street')).toBe(true)
    // Without a point, the next pages have the rest.
    const later = await asked(s => s.offset ? page(`Elm Street ${s.offset}`, 4) : [...page('Elm Springs', 46), ...page('Elm Street', 4)], 4000, false)
    expect(later.calls.map(c => c.map(s => [s.q, s.offset]))).toEqual([[['elm', undefined], ['elm', undefined]], [['elm', 50], ['elm', 100], ['elm', 150]]])
    expect(later.list).toHaveLength(10)
    // Not when the first has hardly any.
    const rare = await asked(() => [...page('Elm Springs', 48), ...page('Elm Street', 2)], 4000, false)
    expect(rare.calls.map(c => c.map(s => s.q))).toEqual([['elm', 'elm'], ['elm st']])

    // Too few: the search as typed, and nothing of the page before it.
    const few = fakeDriver({ hits: s => String(s.filter_by).startsWith('kind') ? [] : s.q === 'via' ? page('Via Pola', 3) : [doc(0, 'Via Po')] })
    const [via] = await new TypesenseStreetIndex(few.driver, { release: 'r1' }).search([{ text: 'via po' }])
    expect(few.calls.map(c => c.map(s => [s.q, s.query_by]))).toEqual([[['via', 'name,name_alt'], ['via', 'name,name_alt']], [['via po', 'name,name_alt,locality,postcodes,region']]])
    expect(via!.map(h => h.document.name)).toEqual(['Via Po'])
    expect(few.calls[1]![0]!.prioritize_exact_match).toBeUndefined()

    // Beside other readings, each gets its own streets.
    const both = fakeDriver({ hits: s => s.q === 'elm' ? page('Elm Street', 12) : [doc(0, 'Main Road')], found: 4000 })
    const lists = await new TypesenseStreetIndex(both.driver, { release: 'r1' }).search([{ text: 'main road', limit: 10 }, { text: 'elm st', limit: 10 }])
    expect(lists.map(list => list[0]!.document.name)).toEqual(['Main Road', 'Elm Street'])
  })

  it('has the towns begun beside the streets of a query that ends in two letters (#343)', async () => {
    const doc = (id: string, kind: string, name: string, extra: Record<string, unknown> = {}) => ({ id, kind, name, locality: kind === 'street' ? ['los angeles'] : [], country: 'US', location: [34.05, -118.24], importance: 0.5, _meta: { textMatch: 100 }, ...extra })
    const streets = Array.from({ length: 50 }, (_, n) => doc(`s${n}`, 'street', n < 20 ? 'palm springs st' : 'palm st'))
    const places = [doc('coast', 'place', 'palm coast'), doc('springs', 'place', 'palm springs', { location: [33.83, -116.54] }), doc('abroad', 'place', 'palm springs', { country: 'MX' })]
    const isTowns = (s: Record<string, unknown>): boolean => String(s.filter_by).startsWith('kind')
    const search = async (h: Record<string, unknown>) => {
      const { driver, calls } = fakeDriver({ hits: s => isTowns(s) ? places : streets, found: 4000 })
      const [hits] = await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'palm sp', countries: ['US'], limit: 10, ...h }])
      return { ids: hits!.map(hit => hit.document.id), towns: calls.flat().filter(isTowns) }
    }
    // Near a point in Los Angeles as well, where the streets are nearer.
    for (const proximity of [undefined, { lat: 34.05, lng: -118.24 }]) {
      const { ids, towns } = await search({ proximity })
      expect(towns.map(s => [s.q, s.prefix, s.filter_by, s.sort_by])).toEqual([['palm', 'false,false', 'kind:=[`place`]', 'importance:desc']])
      expect(ids).toHaveLength(10)
      expect(ids).toContain('springs')
      expect(ids).not.toContain('coast')
      expect(ids).not.toContain('abroad')
    }
    // Not asked where only streets are wanted.
    expect((await search({ kinds: ['street'] })).towns).toEqual([])
  })

  it('answers with what it has found when the search for a trailing letter runs out of time (#262)', async () => {
    const doc = (id: string, name: string, town = 'Leeds') => ({ id, kind: 'street', name, locality: [town], country: 'GB', location: [53.8, -1.5], importance: 0.5, _meta: { textMatch: 100 } })
    config.mapshq.typesense.timeoutMs = 20
    const hang = (search: Record<string, unknown>): boolean => String(search.filter_by ?? '').includes(': h*')
    const search = async (hits: Array<Record<string, unknown>>, signal?: AbortSignal) => {
      const { driver, calls } = fakeDriver({ hits, found: 4000, hang })
      let partial = 0
      const answer = await new TypesenseStreetIndex(driver, { release: 'r1' })
        .search([{ text: 'west h', dropTokens: true }], { onPartial: () => { partial++ }, ...(signal ? { signal } : {}) })
        .then(lists => lists[0]!.map(h => h.document.name), (error: unknown) => error)
      return { answer, partial, calls: calls.length }
    }

    // A name and a town with the letter, and not West Road, which has it nowhere.
    const found = [doc('1', 'West Hill'), doc('2', 'West Street', 'Halifax'), doc('3', 'West Road')]
    expect(await search(found)).toEqual({ answer: ['West Hill', 'West Street'], partial: 1, calls: 3 })
    // The same when it is the caller's own deadline that passes first.
    config.mapshq.typesense.timeoutMs = 5000
    expect(await search(found, AbortSignal.timeout(20))).toMatchObject({ answer: ['West Hill', 'West Street'], partial: 1 })

    // Nothing found yet: still a timeout, never an empty answer or streets without the letter.
    config.mapshq.typesense.timeoutMs = 20
    const nothing = await search([doc('3', 'West Road')])
    expect(nothing.answer).toBeInstanceOf(IndexTimeoutError)
    expect(nothing.partial).toBe(0)
  })

  it('searches a half-typed last word as a filter when no street has every word', async () => {
    const hit = (id: string, name: string, locality: string) => ({ id, kind: 'street', name, locality: [locality], country: 'PL', location: { lat: 52, lng: 21 }, importance: 1, _meta: { textMatch: 1 } })
    const elsewhere = hit('radom', 'srebrna', 'radom')
    const wanted = hit('warsaw', 'ulica srebrna', 'warszawa')
    const hits = (search: Record<string, unknown>) => String(search.filter_by ?? '').includes('warszaw*') ? [wanted] : [elsewhere]
    const { driver, calls } = fakeDriver({ hits })
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const [found] = await index.search([{ text: 'srebrna warszaw', countries: ['PL'], dropTokens: true }])
    expect(found!.map(h => h.document.id)).toEqual(['warsaw'])
    expect(calls).toHaveLength(2)
    expect(calls[1]![0]).toMatchObject({ q: 'srebrna', prefix: 'false', drop_tokens_threshold: 0, max_filter_by_candidates: config.mapshq.typesense.maxCandidates })
    // The country is checked on the hits: beside this filter it costs the engine half a second (#262).
    const word = '(name: warszaw* || name_alt: warszaw* || locality: warszaw* || postcodes: warszaw* || region: warszaw)'
    expect(calls[1]![0]!.filter_by).toBe(word)

    // Unless other countries have more such streets than a page.
    const crowd = fakeDriver({ found: 900, hits: (s) => {
      const filter = String(s.filter_by ?? '')
      return !filter.includes('warszaw*') ? [elsewhere] : filter.includes('country') ? [wanted] : Array.from({ length: 50 }, (_, n) => ({ ...wanted, id: `us${n}`, country: 'US' }))
    } })
    const [polish] = await new TypesenseStreetIndex(crowd.driver, { release: 'r1' }).search([{ text: 'srebrna warszaw', countries: ['PL'], dropTokens: true }])
    expect(crowd.calls.map(searches => searches.map(s => s.filter_by))).toEqual([['country:=[`PL`]'], [word], [`country:=[\`PL\`] && ${word}`]])
    expect(polish!.map(h => h.document.id)).toEqual(['warsaw'])

    // Every word found, or the last one typed out: one search is enough.
    await index.search([{ text: 'srebrna rad', dropTokens: true }])
    await index.search([{ text: 'srebrna warszaw', prefix: false, dropTokens: true }])
    expect(calls).toHaveLength(4)

    // Nothing has it either: the street without its city, as before.
    const none = new TypesenseStreetIndex(fakeDriver({ hits: s => String(s.filter_by ?? '').includes('*') ? [] : [elsewhere] }).driver, { release: 'r1' })
    expect((await none.search([{ text: 'srebrna warszaw', dropTokens: true }]))[0]!.map(h => h.document.id)).toEqual(['radom'])
  })

  it('narrows a bbox to the cells it overlaps, for streets that have no indexed geopoint', async () => {
    const { driver, calls } = fakeDriver()
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    const bbox: [number, number, number, number] = [2.2, 48.8, 2.45, 48.9]
    await index.search([{ text: 'rivoli', bbox }])
    expect(calls[0]![0]!.filter_by).toBe(`cell:=[${geoCell(48.8, 2.2)}]`)

    // With proximity too, the near sub-query keeps only the 3×3 cells inside the box.
    await index.search([{ text: 'rivoli', bbox: [2, 48, 3, 49.4], proximity: { lat: 48.85, lng: 2.35 } }])
    const [near, global] = calls[1]!
    const nearCells = String(near!.filter_by).match(/\d+/g)!.map(Number)
    const boxCells = cellsInBbox([2, 48, 3, 49.4])!
    expect(nearCells.length).toBeGreaterThan(0)
    expect(nearCells.every(c => boxCells.includes(c))).toBe(true)
    expect(global!.filter_by).toBe(`cell:=[${boxCells.join(',')}]`)
  })

  it('crosses the antimeridian and leaves a continent-sized bbox to the exact filter', () => {
    const cells = cellsInBbox([179.6, -17, -179.6, -16.6])!
    expect(cells).toContain(geoCell(-16.8, 179.8))
    expect(cells).toContain(geoCell(-16.8, -179.8))
    expect(cells).not.toContain(geoCell(-16.8, 0))
    expect(cellsInBbox([-130, 20, -60, 55])).toBeUndefined()
  })

  it('passes the caller\'s remaining time as search_cutoff_ms, never above the configured cutoff', async () => {
    const { driver, calls } = fakeDriver()
    config.mapshq.typesense.searchCutoffMs = 40
    const index = new TypesenseStreetIndex(driver, { release: 'r1' })
    await index.search([{ text: 'pennsy' }], { cutoffMs: 12.3 })
    await index.search([{ text: 'pennsy' }], { cutoffMs: 400 })
    expect(calls[0]![0]!.search_cutoff_ms).toBe(13)
    expect(calls[1]![0]!.search_cutoff_ms).toBe(40)
  })

  it('sends no search_cutoff_ms when none is configured, whatever time is left', async () => {
    // Typesense 30.2 answers a search that reaches its cutoff with 408 and no results.
    const { driver, calls } = fakeDriver()
    config.mapshq.typesense.searchCutoffMs = 0
    await new TypesenseStreetIndex(driver, { release: 'r1' }).search([{ text: 'main st' }], { cutoffMs: 45 })
    expect(calls[0]![0]!.search_cutoff_ms).toBeUndefined()
  })

  it('is unavailable with no active release', async () => {
    await expect(new TypesenseStreetIndex(fakeDriver().driver).search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
  })

  it('names a collection so its release reads back, and lists releases by id (#41)', async () => {
    for (const release of ['2026-11-18.0', '2026-12-10-global', 'r1', 'a_b', 'x-_.y'])
      expect(releaseOfCollection(collectionName(release))).toBe(release)
    expect(collectionName('2026-11-18.0')).toBe('streets_2026_h11_h18_d0')
    expect(collectionName('2026-11-18.0')).not.toBe(collectionName('2026_11_18_0'))
    // Names it did not write: other collections, and the old folded names.
    expect(releaseOfCollection('places')).toBeNull()
    expect(releaseOfCollection('streets_2026_11_18_0')).toBeNull()
  })

  it('prunes old releases and never the live one, whose id has dots and dashes (#41, production)', async () => {
    const collections = new Set([collectionName('2026-11-18.0'), collectionName('2026-11-01.0'), 'streets_2026_12_10_global', 'places'])
    const deleted: string[] = []
    const driver = {
      getIndex: async (name: string) => {
        if (!collections.has(name)) throw Object.assign(new Error('404'), { status: 404 })
        return {}
      },
      metrics: async () => ({ indexes: [...collections].map(name => ({ name, documents: 1 })) }),
      deleteIndex: async (name: string) => {
        deleted.push(name)
        collections.delete(name)
      },
    } as unknown as SearchEngineDriver
    const index = new TypesenseStreetIndex(driver, { release: '2026-11-18.0' })
    expect((await index.stats()).releases).toEqual(['2026-11-01.0', '2026-11-18.0', '2026_12_10_global'])

    const dir = mkdtempSync(join(tmpdir(), 'mapshq-prune-'))
    const pointer = config.mapshq.release.pointer
    try {
      config.mapshq.release.pointer = join(dir, 'current.json')
      // Swapped two days ago, so the release it replaced is past its grace.
      writeFileSync(config.mapshq.release.pointer, JSON.stringify({ release: '2026-11-18.0', dir: '/data/maps/releases/2026-11-18.0', activatedAt: new Date(Date.now() - 48 * 3_600_000).toISOString(), previous: { release: '2026-11-01.0', dir: '/x' } }))
      expect(await pruneEngineReleases(new Date(), index)).toEqual(['2026-11-01.0', '2026_12_10_global'])
      expect(deleted).toEqual([collectionName('2026-11-01.0'), 'streets_2026_12_10_global'])
      expect(collections.has(collectionName('2026-11-18.0'))).toBe(true)
    }
    finally {
      config.mapshq.release.pointer = pointer
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
