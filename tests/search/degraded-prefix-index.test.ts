import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import type { StreetDocument, StreetHit, StreetHypothesis, StreetIndex } from '../../app/Search/StreetIndex'
import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { http } from '@stacksjs/testing'
import { buildManifest, classifyReleaseFile } from '../../app/Data/Manifest'
import { streetIndex } from '../../app/Search/engine'
import { setDegradedPrefixIndex } from '../../app/Search/runtime'
import {
  buildPrefixIndex,
  findPrefixIndexPath,
  prefixIndexFileName,
  SqlitePrefixStreetIndex,
} from '../../app/Search/SqlitePrefixStreetIndex'
import { IndexBusyError, IndexTimeoutError, IndexUnavailableError } from '../../app/Search/StreetIndex'
import { DEFAULT_SUGGEST_CONFIG, suggest } from '../../app/Search/suggest'
import { WorkerPrefixStreetIndex } from '../../app/Search/WorkerPrefixStreetIndex'
import { freshBillingState } from '../fixtures/billing'
import { testKey } from '../fixtures/keys'
import { FIXTURE } from './street-index.contract'

const root = mkdtempSync(join(tmpdir(), 'mapshq-degraded-prefix-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('SqlitePrefixStreetIndex — ADR 0002 degraded mode (#9)', () => {
  let index: SqlitePrefixStreetIndex
  let dbPath: string

  beforeAll(async () => {
    dbPath = join(root, prefixIndexFileName('r1'))
    const built = await buildPrefixIndex(dbPath, FIXTURE, 'r1')
    expect(built.imported).toBe(FIXTURE.length)
    index = SqlitePrefixStreetIndex.open(dbPath, 'r1')
  })

  afterAll(() => {
    index.close()
  })

  const ids = (hits: { document: { id: string } }[]): string[] => hits.map(h => h.document.id)

  it('finds prefix-<release>.sqlite and classifies it for release manifests', async () => {
    expect(findPrefixIndexPath(root, 'r1')).toBe(dbPath)
    expect(classifyReleaseFile('prefix-2026-12-01.sqlite')).toEqual({ kind: 'prefix', shard: 'all' })
    expect(classifyReleaseFile('prefix.sqlite')).toEqual({ kind: 'prefix', shard: 'all' })

    const relDir = mkdtempSync(join(root, 'rel-'))
    writeFileSync(join(relDir, 'streets-eu.jsonl'), '{"id":"1"}\n')
    writeFileSync(join(relDir, 'prefix-r1.sqlite'), 'sqlite-placeholder')
    const manifest = await buildManifest(relDir, {
      release: 'r1',
      countries: { FR: { addressPoints: 1, interpolated: 0, streets: 1, places: 0, postcodes: 0 } },
      sources: [],
    })
    expect(manifest.files.find(f => f.path === 'prefix-r1.sqlite')).toMatchObject({ kind: 'prefix', shard: 'all' })
  })

  it('matches the last token as a prefix and honors prefix: false', async () => {
    expect(ids((await index.search([{ text: 'pennsy' }]))[0]!).sort()).toEqual(['1', '2', '3'])
    expect((await index.search([{ text: 'penn ave' }]))[0]).toEqual([])
    expect((await index.search([{ text: 'pennsy', prefix: false }]))[0]).toEqual([])
  })

  it('drops trailing unmatched tokens when dropTokens is true, with lower score', async () => {
    expect((await index.search([{ text: 'rue de rivoli lyon', prefix: false }]))[0]).toEqual([])
    const [dropped] = await index.search([{ text: 'rue de rivoli lyon', prefix: false, dropTokens: true }])
    expect(ids(dropped!)).toEqual(['7'])
    expect(dropped![0]!.droppedTokens).toBe(1)

    const [full] = await index.search([{ text: 'rue de rivoli paris', prefix: false, dropTokens: true }])
    expect(full![0]!.droppedTokens ?? 0).toBe(0)
    expect(full![0]!.textScore).toBeGreaterThan(dropped![0]!.textScore)

    // Kept tokens after a drop are complete words, never prefix-matched.
    expect((await index.search([{ text: 'penn zzzz', dropTokens: true }]))[0]).toEqual([])
  })

  it('searches across fields and reports matchedFields when explain is true', async () => {
    expect(ids((await index.search([{ text: 'haupt str ber' }]))[0]!)).toEqual(['4'])
    expect(ids((await index.search([{ text: '75008 rue de' }]))[0]!)).toEqual(['8'])

    const [[street]] = await index.search([{ text: 'pennsylvania ave washing' }], { explain: true })
    expect(street?.document.id).toBe('1')
    expect(street?.matchedFields).toEqual(['name', 'locality'])

    const [[byPostcode]] = await index.search([{ text: '75008 rue de' }], { explain: true })
    expect(byPostcode?.matchedFields).toEqual(['name', 'postcodes'])
  })

  it('filters by country, kind, and bbox; orders by proximity or importance', async () => {
    expect(ids((await index.search([{ text: 'pennsylvania', countries: ['DE'] }]))[0]!)).toEqual([])
    expect(ids((await index.search([{ text: 'paris', kinds: ['place'] }]))[0]!)).toEqual(['9'])

    const [proxHits] = await index.search([{ text: 'pennsylvania ave', proximity: { lat: 40.44, lng: -79.99 } }])
    expect(ids(proxHits!)[0]).toBe('2')
    expect(proxHits![0]!.distanceMeters).toBeLessThan(5_000)

    const [impHits] = await index.search([{ text: 'hauptstrasse' }])
    expect(ids(impHits!)).toEqual(['4', '5'])
  })

  it('supports get(), nearest(), health(), and stats()', async () => {
    expect((await index.get(['8', '404', '1'])).map(d => d.id)).toEqual(['8', '1'])
    const near = await index.nearest({ point: { lat: 48.857, lng: 2.352 }, limit: 3 })
    expect(ids(near)).toEqual(['9', '7', '8'])
    expect(ids(await index.nearest({ point: { lat: 48.857, lng: 2.352 }, kinds: ['street'], limit: 1 }))).toEqual(['7'])
    expect(await index.health()).toMatchObject({ ok: true, ready: true })
    expect(await index.stats()).toMatchObject({ activeRelease: 'r1', documents: FIXTURE.length })
  })

  it('finds Downing Street among more than 250 busier London streets in the same cell (#275)', async () => {
    const downing: StreetDocument = {
      id: '5500574983276392794',
      kind: 'street',
      name: 'downing st',
      locality: ['london', 'city of westminster'],
      region: ['london'],
      postcodes: ['sw1a'],
      country: 'GB',
      location: { lat: 51.503196, lng: -0.127032 },
      importance: 194_494,
    }
    const busy: StreetDocument[] = Array.from({ length: 300 }, (_, i) => ({
      ...downing,
      id: String(5_600_000_000_000_000_000n + BigInt(i)),
      name: `busy st ${i}`,
      location: { lat: 51.52 + i / 10_000, lng: -0.1 },
      importance: 600_000 + i,
    }))
    const file = join(root, prefixIndexFileName('london-275'))
    await buildPrefixIndex(file, [downing, ...busy], 'london-275')
    const london = SqlitePrefixStreetIndex.open(file)
    try {
      const near = await london.nearest({ point: { lat: 51.5033, lng: -0.1270 }, kinds: ['street'], maxMeters: 250, limit: 10 })
      expect(ids(near)).toEqual([downing.id])
    }
    finally {
      london.close()
    }
  })

  describe('when far more documents match than are ranked', () => {
    // 3,000 streets called Main Street, the least important ones first.
    const crowd = Array.from({ length: 3000 }, (_, n): StreetDocument => ({
      id: String(n + 1),
      kind: 'street',
      name: 'main street',
      locality: [`town${n}`],
      region: ['ohio'],
      country: n % 2 ? 'US' : 'CA',
      location: { lat: 30 + (n % 100) / 10, lng: -120 + Math.floor(n / 100) },
      importance: n,
    }))
    const poi: StreetDocument = { id: '9001', kind: 'poi', name: 'main street cafe', locality: ['town7'], country: 'US', location: { lat: 30.7, lng: -119.9 }, importance: 0, category: 'cafe', categories: ['coffee', 'food_drink'] }
    const namedMain: StreetDocument = { id: '9002', kind: 'street', name: 'ohio', locality: ['elsewhere'], country: 'US', location: { lat: 10, lng: 10 }, importance: 0 }
    let crowded: SqlitePrefixStreetIndex
    beforeAll(async () => {
      const file = join(root, prefixIndexFileName('crowd'))
      expect((await buildPrefixIndex(file, [...crowd, poi, namedMain], 'crowd')).imported).toBe(3002)
      expect(existsSync(`${file}.staged`)).toBe(false)
      crowded = SqlitePrefixStreetIndex.open(file)
    })
    afterAll(() => crowded.close())
    const first = async (h: StreetHypothesis): Promise<string[]> => ids((await crowded.search([{ limit: 5, ...h }]))[0]!)

    it('ranks the most important ones', async () => {
      expect(await first({ text: 'main st' })).toEqual(['3000', '2999', '2998', '2997', '2996'])
      expect(await first({ text: 'm' })).toEqual(['3000', '2999', '2998', '2997', '2996'])
    })

    it('finds the one a filter leaves, however unimportant', async () => {
      expect(await first({ text: 'main st', countries: ['CA'] })).toEqual(['2999', '2997', '2995', '2993', '2991'])
      expect(await first({ text: 'main', kinds: ['poi'] })).toEqual(['9001'])
      expect(await first({ text: 'main', categories: ['food_drink'] })).toEqual(['9001'])
      expect(await first({ text: '', kinds: ['poi'], categories: ['coffee'], proximity: { lat: 30.7, lng: -119.9 }, radiusMeters: 500 })).toEqual(['9001'])
      expect(await first({ text: 'main st', bbox: [-120.05, 30.05, -119.95, 30.25] })).toEqual(['3', '2'])
      expect(await first({ text: 'main st', town: 'town4' })).toEqual(['5'])
    })

    it('finds the nearest, and the one of that name, among more important ones', async () => {
      expect((await first({ text: 'main st', proximity: { lat: 30.4, lng: -120 } }))[0]).toBe('5')
      expect((await first({ text: 'ohio' }))[0]).toBe('9002')
    })
  })

  it('answers a rare word as a search of every word does, whatever the filters (#224)', async () => {
    // The same documents in a file without the use of its word list: what FTS5 finds for all the words.
    const names = ['omak lake rd', 'north omak rd', 'lake rd', 'north lake st', 'omaha st', 'end rd']
    const docs = Array.from({ length: 1800 }, (_, n): StreetDocument => ({
      id: String(n + 1),
      kind: n % 5 ? 'street' : 'poi',
      name: names[n % 7 < 4 ? 2 + n % 4 : n % 6]!,
      ...(n % 40 === 0 ? { name_alt: ['omak trail'] } : {}),
      locality: [n % 3 ? 'omak' : `town${n % 50}`, 'north county'].slice(0, n % 11 ? 1 : 2),
      region: ['wa'],
      postcodes: [String(98000 + n % 300)],
      country: n % 2 ? 'US' : 'CA',
      location: { lat: 48 + (n % 100) / 25, lng: -120 + (n % 90) / 30 },
      importance: n % 13,
      categories: n % 5 ? [] : ['cafe'],
    }))
    const open = async (name: string, layout: number): Promise<SqlitePrefixStreetIndex> => {
      const file = join(root, prefixIndexFileName(name))
      await buildPrefixIndex(file, docs, name)
      const db = new Database(file)
      db.query(`UPDATE meta SET value = ? WHERE key = 'layout'`).run(String(layout))
      db.close()
      return SqlitePrefixStreetIndex.open(file)
    }
    const [byRare, byAll] = [await open('rare', 3), await open('all', 2)]
    const filters: Array<Partial<StreetHypothesis>> = [
      {}, { countries: ['CA'] }, { kinds: ['poi'] }, { categories: ['cafe'] }, { fields: ['name'] }, { prefix: false },
      { bbox: [-119.5, 48.5, -118.5, 50] }, { proximity: { lat: 49, lng: -119 } }, { proximity: { lat: 49, lng: -119 }, radiusMeters: 40_000 },
      { countries: ['US'], proximity: { lat: 50, lng: -118 } }, { town: 'town7' }, { dropTokens: true },
    ]
    try {
      let found = 0
      for (const text of ['omak', 'lake rd 98012', '98012 north', 'omak trail l', 'trail om', 'north lake town7', 'omaha st town9', 'end rd nowhere', 'rd 98299 omak']) {
        for (const filter of filters) {
          const h = { text, typos: false, limit: 200, ...filter }
          const [[rare], [all]] = [await byRare.search([h]), await byAll.search([h])]
          expect(rare, JSON.stringify(h)).toEqual(all!)
          found += rare!.length
        }
      }
      expect(found).toBeGreaterThan(500)
    }
    finally {
      byRare.close()
      byAll.close()
    }
  }, 30_000)

  describe('typing mistakes (#224)', () => {
    const found = async (h: StreetHypothesis): Promise<Array<[string, number]>> => (await index.search([h]))[0]!.map(hit => [hit.document.id, hit.typos])

    it('corrects one letter wrong, missing, too many or swapped', async () => {
      for (const text of ['downimg st', 'dowing st', 'downning st', 'downign st'])
        expect(await found({ text, prefix: false })).toEqual([['6', 1]])
      expect(await found({ text: 'pensylvania ave pittsbrgh', prefix: false })).toEqual([['2', 2]])
    })

    it('leaves short words, numbers and two mistakes in one word alone', async () => {
      for (const text of ['downing sx', 'dwonign st', '20501'])
        expect(await found({ text, prefix: false })).toEqual([])
    })

    it('corrects nothing where a reading allows no mistake, or the words are found as typed', async () => {
      expect(await found({ text: 'downimg st', prefix: false, typos: false })).toEqual([])
      expect(await found({ text: 'downing st', prefix: false })).toEqual([['6', 0]])
    })

    it('corrects a word still being typed, but not one with a letter too many', async () => {
      expect(await found({ text: 'pennsylvania ave pittsbrg' })).toEqual([['2', 1]])
      expect(await found({ text: 'pennsylvania ave pittdbu' })).toEqual([['2', 1]])
      expect(await found({ text: 'pennsylvania ave pitttsb' })).toEqual([])
    })

    it('reads a word that stands alone as finished when nothing starts so (#224)', async () => {
      const file = join(root, prefixIndexFileName('alone'))
      const town = (id: string, name: string): StreetDocument => ({ ...FIXTURE[0]!, id, kind: 'place', name, locality: [name] })
      await buildPrefixIndex(file, [town('1', 'balzan'), town('2', 'balzers'), town('3', 'mosta')], 'alone')
      const towns = SqlitePrefixStreetIndex.open(file)
      const asked = async (h: StreetHypothesis): Promise<Array<[string, number]>> => (await towns.search([h]))[0]!.map(hit => [hit.document.id, hit.typos])
      try {
        expect(await asked({ text: 'balzakn' })).toEqual([['1', 1]])
        expect(await asked({ text: 'balza' })).toEqual([['1', 0]])
        expect(await asked({ text: 'balzakn', typos: false })).toEqual([])
        expect(await asked({ text: 'balzakkn' })).toEqual([])
      }
      finally {
        towns.close()
      }
    })

    it('reads the last word as finished, and a short one as a mistake, before it gives a word up', async () => {
      const street = (id: string, name: string, town: string): StreetDocument => ({ ...FIXTURE[0]!, id, name, locality: [town] })
      const file = join(root, prefixIndexFileName('given-up'))
      await buildPrefixIndex(file, [street('1', 'trinity pl', 'boston'), street('2', 'trinity pl', 'albany'), street('3', 'rue darcet', 'paris 17e arrondissement')], 'given-up')
      const streets = SqlitePrefixStreetIndex.open(file)
      const asked = async (text: string, dropTokens: boolean): Promise<Array<[string, number, number]>> => (await streets.search([{ text, dropTokens }]))[0]!.map(hit => [hit.document.id, hit.typos, hit.droppedTokens ?? 0])
      try {
        expect(await asked('trinity pl bosjton', true)).toEqual([['1', 1, 0]])
        expect(await asked('trinity pl bosjton', false)).toEqual([])
        expect(await asked('rue darcet pari 17e arrondissement', true)).toEqual([['3', 1, 0]])
        expect(await asked('trinity pl nowhere', true)).toEqual([['1', 0, 1], ['2', 0, 1]])
      }
      finally {
        streets.close()
      }
    })

    it('scores a corrected word below the same word typed right', async () => {
      const [[right], [wrong]] = await index.search([{ text: 'rue de rivoli', prefix: false }, { text: 'rue de rivili', prefix: false }]) as [StreetHit[], StreetHit[]]
      expect(wrong!.document.id).toBe(right!.document.id)
      expect(wrong!.textScore).toBeLessThan(right!.textScore)
    })

    it('corrects a mistake that made another word', async () => {
      const street = (id: string, name: string, town: string): StreetDocument => ({ ...FIXTURE[0]!, id, name, locality: [town] })
      const file = join(root, prefixIndexFileName('words'))
      await buildPrefixIndex(file, [street('1', 'maple st', 'salem'), street('2', 'marple st', 'dover')], 'words')
      const words = SqlitePrefixStreetIndex.open(file)
      try {
        expect((await words.search([{ text: 'marple st salem', prefix: false }]))[0]!.map(hit => [hit.document.id, hit.typos])).toEqual([['1', 1]])
      }
      finally {
        words.close()
      }
    })
  })

  it('puts a street whose whole name was typed before a more important one with a longer name', async () => {
    const file = join(root, 'whole-names.sqlite')
    const street = (id: string, name: string, locality: string, importance: number, over: Partial<StreetDocument> = {}): StreetDocument => ({ ...FIXTURE.find(d => d.kind === 'street')!, id, name, name_alt: [], locality: [locality], region: [], postcodes: [], importance, ...over })
    await buildPrefixIndex(file, [
      street('1', 'west broadway', 'boston', 90),
      street('2', 'broadway', 'boston', 10),
      street('3', 'paseo de la reforma', 'miguel hidalgo ciudad de mexico', 90),
      street('4', 'calle miguel hidalgo', 'ciudad de mexico', 10, { name_alt: ['hidalgo'] }),
      street('5', 'veliapolio k', 'veliapolio k', 1),
      street('6', 'pennsylvania avenue nw', 'washington', 90),
      street('7', 'pennsylvania avenue', 'washington', 10),
      street('8', 'west pennsylvania avenue', 'washington', 95),
    ], 'whole')
    const whole = SqlitePrefixStreetIndex.open(file)
    try {
      expect(ids((await whole.search([{ text: 'broadway boston' }]))[0]!)).toEqual(['2', '1'])
      expect(ids((await whole.search([{ text: 'broadw' }]))[0]!)).toEqual(['2', '1'])
      expect(ids((await whole.search([{ text: 'brodway boston' }]))[0]!)).toEqual(['2', '1'])
      expect(ids((await whole.search([{ text: 'hidalgo ciudad de mexico' }]))[0]!)[0]).toBe('4')
      expect(ids((await whole.search([{ text: 'west broadway boston' }]))[0]!)).toEqual(['1'])
      expect(ids((await whole.search([{ text: 'veliapolio k veliapolio k' }]))[0]!)).toEqual(['5'])
      // A compass word at the end is often left out, one at the start names another street.
      expect(ids((await whole.search([{ text: 'pennsylvania avenue washington' }]))[0]!)).toEqual(['6', '7', '8'])
      // A street without one of the words typed comes a band after any that has them all, whole name or not.
      const [all] = await whole.search([{ text: 'broadway boston' }])
      const [some] = await whole.search([{ text: 'broadway boston zzyzx', dropTokens: true }])
      expect(some!.map(hit => hit.droppedTokens)).toEqual([1, 1])
      const band = (score: number): number => Math.floor(score * 6)
      expect(Math.max(...some!.map(hit => band(hit.textScore)))).toBeLessThan(Math.min(...all!.map(hit => band(hit.textScore))))
    }
    finally {
      whole.close()
    }
  })

  it('takes a lone last letter as the start of another word', async () => {
    expect(ids((await index.search([{ text: 'rue de r' }]))[0]!)).toContain('7')
    expect(ids((await index.search([{ text: 'pennsylvania ave w' }]))[0]!)).toContain('1')
    expect((await index.search([{ text: 'pennsylvania ave q' }]))[0]).toEqual([])
  })

  it('still answers from a file of the first layout', async () => {
    const file = join(root, 'layout1.sqlite')
    const db = new Database(file)
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE docs (rowid INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, country TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
        importance REAL NOT NULL, categories TEXT, name TEXT NOT NULL, name_alt TEXT NOT NULL, locality TEXT NOT NULL, postcodes TEXT NOT NULL, region TEXT NOT NULL, doc_json TEXT NOT NULL);
      CREATE VIRTUAL TABLE docs_fts USING fts5(name, name_alt, locality, postcodes, region, content='docs', content_rowid='rowid', tokenize='unicode61 remove_diacritics 0');
      INSERT INTO meta VALUES ('release', 'old'), ('documents', '${FIXTURE.length}');
    `)
    const text = (values?: string[]): string => (values ?? []).join(' ')
    for (const d of FIXTURE)
      db.query('INSERT INTO docs (id, kind, country, lat, lng, importance, name, name_alt, locality, postcodes, region, doc_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(d.id, d.kind, d.country, d.location.lat, d.location.lng, d.importance, d.name, text(d.name_alt), text(d.locality), text(d.postcodes), text(d.region), JSON.stringify(d))
    db.exec(`INSERT INTO docs_fts(docs_fts) VALUES('rebuild')`)
    db.close()
    const old = SqlitePrefixStreetIndex.open(file)
    const oldInWorker = new WorkerPrefixStreetIndex(file, 'old', 5000)
    try {
      expect(old.boundedReads).toBe(false)
      expect((await oldInWorker.health()).ok).toBe(true)
      expect(oldInWorker.boundedReads).toBe(false)
      expect(ids((await old.search([{ text: 'pennsy' }]))[0]!).sort()).toEqual(['1', '2', '3'])
      expect((await old.search([{ text: 'pennsylvania', countries: ['DE'] }]))[0]).toEqual([])
      expect(ids((await old.search([{ text: 'paris', kinds: ['place'] }]))[0]!)).toEqual(['9'])
      expect((await old.search([{ text: 'downimg st', prefix: false }]))[0]).toEqual([])
      expect(ids((await old.search([{ text: 'pennsylvania ave', proximity: { lat: 40.44, lng: -79.99 } }]))[0]!)[0]).toBe('2')
    }
    finally {
      oldInWorker.close()
      old.close()
    }
  })

  it('does not run a lookup its caller has stopped waiting for', async () => {
    const worker = new Worker(new URL('../../app/Search/prefix-index.worker.ts', import.meta.url).href)
    try {
      const answered: Array<[number, string]> = []
      const done = new Promise<void>((resolve) => {
        worker.onmessage = ({ data }) => {
          answered.push([data.req, data.type])
          if (data.req === 3) resolve()
        }
      })
      worker.postMessage({ type: 'open', req: 1, file: dbPath, release: 'r1' })
      worker.postMessage({ type: 'search', req: 2, hypotheses: [{ text: 'rue' }], deadline: Date.now() - 1 })
      worker.postMessage({ type: 'search', req: 3, hypotheses: [{ text: 'rue' }], deadline: Date.now() + 60_000 })
      await done
      expect(answered).toEqual([[1, 'ok'], [2, 'error'], [3, 'ok']])
    }
    finally {
      worker.terminate()
    }
  })

  it('answers with what it found when its time is up (#41)', async () => {
    const own = SqlitePrefixStreetIndex.open(dbPath, 'r1')
    let now = 1_000
    const clock = spyOn(Date, 'now').mockImplementation(() => now++)
    try {
      let partial = 0
      const lists = await own.search(Array.from({ length: 50 }, () => ({ text: 'rue' })), { deadline: 1_004, onPartial: () => { partial++ } })
      expect(now).toBeLessThan(1_010)
      expect(partial).toBe(1)
      expect(lists).toHaveLength(50)
      expect(lists[0]!.length).toBeGreaterThan(0)
      expect(lists.at(-1)).toEqual([])
      // The next search has a deadline of its own, or none.
      now = 1_000_000
      partial = 0
      expect((await own.search([{ text: 'rue' }, { text: 'rue' }], { onPartial: () => { partial++ } })).every(hits => hits.length > 0)).toBe(true)
      expect(partial).toBe(0)
    }
    finally {
      clock.mockRestore()
      own.close()
    }
  })

  it('keeps the rows it had read when a search runs out of time (#41)', async () => {
    const own = SqlitePrefixStreetIndex.open(dbPath, 'r1')
    const [all] = await own.search([{ text: 'rue', limit: 50 }])
    expect(all!.length).toBeGreaterThan(1)
    let now = 1_000
    const clock = spyOn(Date, 'now').mockImplementation(() => now++)
    try {
      // Every row is a read of its own, and the clock is looked at after each: here it is up at the first.
      let partial = 0
      const [hits] = await own.search([{ text: 'rue', limit: 50 }], { deadline: 1_001, onPartial: () => { partial++ } })
      expect(partial).toBe(1)
      expect(hits!.length).toBeGreaterThan(0)
      expect(hits!.length).toBeLessThan(all!.length)
      expect(all!.map(hit => hit.document.id)).toEqual(expect.arrayContaining(hits!.map(hit => hit.document.id)))
      // Time left for all of them: the same answer as ever, which is no part of one.
      now = 1_000
      partial = 0
      const [whole] = await own.search([{ text: 'rue', limit: 50 }], { deadline: 1_000_000, onPartial: () => { partial++ } })
      expect(whole!.map(hit => hit.document.id)).toEqual(all!.map(hit => hit.document.id))
      expect(partial).toBe(0)
    }
    finally {
      clock.mockRestore()
      own.close()
    }
  })

  it('stops at its share of the time once it has an answer and others wait (#41)', async () => {
    const own = SqlitePrefixStreetIndex.open(dbPath, 'r1')
    let now = 1_000
    const clock = spyOn(Date, 'now').mockImplementation(() => now += 100)
    const ask = async (texts: string[], waiting: boolean): Promise<{ found: number, partial: number }> => {
      let partial = 0
      const lists = await own.search(texts.map(text => ({ text })), { othersWait: () => waiting, onPartial: () => { partial++ } })
      expect(lists).toHaveLength(texts.length)
      return { found: lists.filter(hits => hits.length).length, partial }
    }
    try {
      const many = Array.from({ length: 50 }, () => 'rue')
      expect(await ask(many, true)).toEqual({ found: 1, partial: 1 })
      expect(await ask(many, false)).toEqual({ found: 50, partial: 0 })
      // With nothing found yet it goes on: a share that ends in no answer helps nobody.
      expect(await ask(['zzqxv wwvkj', 'zzqxw wwvkk', 'rue', 'rue'], true)).toEqual({ found: 1, partial: 1 })
    }
    finally {
      clock.mockRestore()
      own.close()
    }
  })

  it('gives a waiting search to the first worker that is free, not to one a slow search holds (#41)', async () => {
    const pool = new WorkerPrefixStreetIndex(dbPath, 'r1', 3000, 2)
    try {
      await Promise.all([pool.search([{ text: 'baker' }]), pool.search([{ text: 'baker' }])])
      const letters = (i: number): string => i.toString(36).replace(/\d/g, digit => 'abcdefghij'[Number(digit)]!)
      let slowIsDone = false
      const slow = pool.search(Array.from({ length: 200_000 }, (_, i) => ({ text: `zzqx${letters(i)} wwvk${letters(i)}` }))).catch(() => {}).finally(() => { slowIsDone = true })
      const quick = await Promise.all(Array.from({ length: 8 }, () => pool.search([{ text: 'rue de riv' }])))
      expect(slowIsDone).toBe(false)
      expect(quick.every(([hits]) => hits!.length > 0)).toBe(true)
      await slow
    }
    finally {
      pool.close()
    }
  })

  it('tells a worker that ran out of time from one that failed (#41)', async () => {
    const late = new WorkerPrefixStreetIndex(dbPath, 'r1', 1000)
    try {
      expect((await late.health()).ok).toBe(true)
      // Misses all the way, so there is nothing to hand over when the time is up.
      const letters = (i: number): string => i.toString(36).replace(/\d/g, digit => 'abcdefghij'[Number(digit)]!)
      const failure = await late.search(Array.from({ length: 50_000 }, (_, i) => ({ text: `zzqx${letters(i)} wwvk${letters(i)}` }))).catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(IndexTimeoutError)
      expect((failure as Error).message).toBe('The degraded prefix index ran out of time')
    }
    finally {
      late.close()
    }
  })

  it('stops a search that is not done and has found nothing when its time is up (#41)', async () => {
    const own = SqlitePrefixStreetIndex.open(dbPath, 'r1')
    let now = 1_000
    const clock = spyOn(Date, 'now').mockImplementation(() => now++)
    try {
      await expect(own.search(Array.from({ length: 50 }, () => ({ text: 'rue' })), { deadline: 999 })).rejects.toThrow(IndexTimeoutError)
      expect(now).toBeLessThan(1_010)
      // The next search has a deadline of its own, or none.
      expect((await own.search([{ text: 'rue' }]))[0]!.length).toBeGreaterThan(0)
    }
    finally {
      clock.mockRestore()
      own.close()
    }
  })

  it('falls back to degradedIndex in suggest() when Tier 1 throws IndexUnavailableError', async () => {
    const failingPrimary = {
      ...index,
      engine: 'typesense',
      search: async () => {
        throw new IndexUnavailableError('Typesense is warming up')
      },
      get: async () => {
        throw new IndexUnavailableError('Typesense is warming up')
      },
    }

    const outcome = await suggest(
      { q: 'rue de riv', params: { limit: 5 } },
      {
        index: failingPrimary,
        degradedIndex: index,
        release: 'r1',
        attribution: () => 'Test attribution',
      },
    )

    expect(outcome.degraded).toBe(true)
    expect(outcome.body.results.length).toBeGreaterThan(0)
    expect(outcome.body.results[0]!.text.toLowerCase()).toContain('rue de rivoli')
  })

  it('answers from a worker of its own, as the main-thread index would (#9, #41)', async () => {
    const inWorker = new WorkerPrefixStreetIndex(dbPath, 'r1', 5000)
    try {
      const hypotheses = [{ text: 'rue de riv' }, { text: 'baker' }]
      expect(ids((await inWorker.search(hypotheses))[0]!)).toEqual(ids((await index.search(hypotheses))[0]!))
      expect(ids((await inWorker.search(hypotheses))[1]!)).toEqual(ids((await index.search(hypotheses))[1]!))
      const first = (await index.search([{ text: 'rue de riv' }]))[0]![0]!.document.id
      expect((await inWorker.get([first])).map(d => d.id)).toEqual([first])
      expect((await inWorker.stats()).activeRelease).toBe('r1')
      expect((await inWorker.health()).ok).toBe(true)
      // What lets it answer for an engine that is only busy (#262).
      expect(index.boundedReads).toBe(true)
      expect(inWorker.boundedReads).toBe(true)
    }
    finally {
      inWorker.close()
    }
    await expect(inWorker.search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
  })

  it('gives a busy moment more workers, up to its limit, and closes them all', async () => {
    const pool = new WorkerPrefixStreetIndex(dbPath, 'r1', 5000, 3)
    const { lanes } = pool as unknown as { lanes: unknown[] }
    try {
      await pool.search([{ text: 'baker' }])
      await pool.search([{ text: 'baker' }])
      expect(lanes.length).toBeLessThanOrEqual(2) // the first may still have been opening the file
      const many = await Promise.all(Array.from({ length: 12 }, () => pool.search([{ text: 'rue de riv' }])))
      expect(lanes).toHaveLength(3)
      expect(new Set(many.map(([hits]) => ids(hits!).join())).size).toBe(1)
      expect(many[0]![0]!.length).toBeGreaterThan(0)
    }
    finally {
      pool.close()
    }
    await expect(pool.search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
  })

  it('is unavailable, not stuck, when its file is missing', async () => {
    const missing = new WorkerPrefixStreetIndex(join(root, 'nope.sqlite'), 'r1', 5000)
    try {
      await expect(missing.search([{ text: 'x' }])).rejects.toBeInstanceOf(IndexUnavailableError)
    }
    finally {
      missing.close()
    }
  })

  it('sheds a request whose engine is up but slow instead of degrading it (#41, #61)', async () => {
    // The search ran until the request's time was up: nothing is left for another.
    let degradedSearches = 0
    const degraded = { ...index, search: async (...args: Parameters<typeof index.search>) => { degradedSearches++; return index.search(...args) } }
    const slowPrimary = {
      ...index,
      engine: 'typesense',
      search: async () => { throw new IndexTimeoutError('Typesense search did not answer within 100 ms') },
      get: async () => { throw new IndexTimeoutError('Typesense get did not answer within 100 ms') },
    }
    const run = suggest({ q: 'rue de riv', params: { limit: 5 } }, { index: slowPrimary, degradedIndex: degraded, release: 'r1', attribution: () => 'Test attribution' })
    await expect(run).rejects.toMatchObject({ code: 'unavailable', retryAfter: 1 })
    expect(degradedSearches).toBe(0)
  })

  it('answers a search the engine had no slot for from a file that bounds its reads (#262)', async () => {
    const busy = { ...index, engine: 'typesense', search: async () => { throw new IndexBusyError() } } as unknown as StreetIndex
    const ask = (boundedReads: boolean, search = index.search.bind(index)) => suggest(
      { q: 'rue de riv', params: { limit: 5 } },
      { index: busy, degradedIndex: { ...index, boundedReads, search } as unknown as StreetIndex, release: 'r1', attribution: () => 'Test attribution' },
    )
    const answered = await ask(true)
    expect(answered.body.results[0]!.text.toLowerCase()).toContain('rue de rivoli')
    // Marked, so it is never cached.
    expect(answered.degraded).toBe(true)
    // An older file can take seconds for one letter, and a file that fails is no worse than none.
    await expect(ask(false)).rejects.toMatchObject({ code: 'unavailable', retryAfter: 1 })
    const both = await ask(true, async () => { throw new IndexUnavailableError('the file is on a busy disk') }).catch(error => error)
    expect(both).toMatchObject({ code: 'unavailable', retryAfter: 1 })
    // The log says that the file was asked too, and what became of it (#41).
    expect(both.cause.message).toBe('The search engine had no slot free; on disk: the file is on a busy disk')
  })

  it('asks a file that bounds its reads beside an engine that is slow, while there is time (#41)', async () => {
    const asked = { disk: 0, finished: 0 }
    /** An engine that answers after `ms`, and a file that answers at once. */
    const ask = (ms: number, options: { boundedReads?: boolean, disk?: StreetIndex['search'] } = {}) => {
      const slow = {
        ...index,
        engine: 'typesense',
        search: async (...args: Parameters<typeof index.search>) => {
          if (ms < 0) {
            await Bun.sleep(-ms)
            throw new IndexTimeoutError()
          }
          await Bun.sleep(ms)
          asked.finished++
          return index.search(...args)
        },
      } as unknown as StreetIndex
      const disk = options.disk ?? (async (...args: Parameters<typeof index.search>) => {
        asked.disk++
        return index.search(...args)
      })
      return suggest(
        { q: 'rue de riv', params: { limit: 5 } },
        { index: slow, degradedIndex: { ...index, boundedReads: options.boundedReads ?? true, search: disk } as unknown as StreetIndex, release: 'r1', attribution: () => 'Test attribution' },
        { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 400 },
      )
    }
    const quick = await ask(1)
    expect([quick.degraded, asked.disk]).toEqual([false, 0])

    // Past half of its time the file answers, marked. The engine still finishes, for the next one who asks.
    asked.finished = 0
    const late = await ask(350)
    expect(late.body.results[0]!.text.toLowerCase()).toContain('rue de rivoli')
    expect([late.degraded, asked.disk > 0, asked.finished]).toEqual([true, true, 0])
    await Bun.sleep(300)
    expect(asked.finished).toBeGreaterThan(0)

    // It is asked sooner, and an engine that still answers in its half of the time is taken first.
    asked.disk = 0
    const inTime = await ask(160)
    expect([inTime.degraded, asked.disk > 0]).toEqual([false, true])
    // One that takes longer than what is left of the other half is in time all the same.
    const costly = await ask(320, { disk: async (...args) => { await Bun.sleep(140); return index.search(...args) } })
    expect([costly.degraded, costly.body.results.length > 0]).toEqual([true, true])

    // A file that fails or finds nothing takes nothing from an engine that answers after all.
    const nothing = async (searches: Parameters<typeof index.search>[0]) => searches.map(() => [])
    for (const disk of [nothing, async () => { throw new IndexUnavailableError() }]) {
      const engine = await ask(250, { disk: disk as StreetIndex['search'] })
      expect([engine.degraded, engine.body.results.length > 0]).toEqual([false, true])
    }
    // Where the engine never does, nothing found is the answer, marked; a file that fails too leaves a busy search.
    const none = await ask(-250, { disk: nothing as StreetIndex['search'] })
    expect([none.degraded, none.body.results.length]).toEqual([true, 0])
    await expect(ask(-250, { disk: async () => { throw new IndexUnavailableError('no room') } })).rejects.toMatchObject({ code: 'unavailable', retryAfter: 1, cause: { message: expect.stringMatching(/; on disk: no room$/) } })
    // An older file is never asked.
    asked.disk = 0
    await expect(ask(-250, { boundedReads: false })).rejects.toMatchObject({ code: 'unavailable', retryAfter: 1 })
    expect(asked.disk).toBe(0)
  })

  it('asks the file for no more searches at once than it can read in time (#41)', async () => {
    const at = { once: 0, most: 0 }
    const slow = { ...index, engine: 'typesense', search: async (...args: Parameters<typeof index.search>) => { await Bun.sleep(300); return index.search(...args) } } as unknown as StreetIndex
    const degradedIndex = {
      ...index,
      boundedReads: true,
      search: async (...args: Parameters<typeof index.search>) => {
        at.most = Math.max(at.most, ++at.once)
        await Bun.sleep(20)
        at.once--
        return index.search(...args)
      },
    } as unknown as StreetIndex
    const outcomes = await Promise.all(Array.from({ length: 40 }, () => suggest({ q: 'rue de riv', params: { limit: 5 } }, { index: slow, degradedIndex, release: 'r1', attribution: () => 'Test attribution' }, { ...DEFAULT_SUGGEST_CONFIG, deadlineMs: 400 })))
    expect(at.most).toBe(16)
    // The others waited for the engine, and everyone has an answer.
    expect(outcomes.every(outcome => outcome.body.results.length > 0)).toBe(true)
    expect(outcomes.some(outcome => !outcome.degraded)).toBe(true)
  })

  it('serves HTTP /v1/suggest and /v1/search with X-MapsHQ-Degraded: 1 during Tier 1 outage', async () => {
    await freshBillingState('sample')
    const { headers } = await testKey()
    setDegradedPrefixIndex(index)

    const searchSpy = spyOn(streetIndex(), 'search').mockRejectedValue(new IndexUnavailableError('Typesense restarting'))
    try {
      const suggestRes = await http.get('/v1/suggest', {
        query: { q: 'rue de riv', limit: '3' },
        headers,
      })
      expect(suggestRes.status).toBe(200)
      expect(suggestRes.headers.get('x-mapshq-degraded')).toBe('1')
      expect(suggestRes.headers.get('cache-control')).toBe('no-store')
      const suggestBody = await suggestRes.json<{ results: Array<{ text: string }> }>()
      expect(suggestBody.results.length).toBeGreaterThan(0)
      expect(suggestBody.results[0]!.text.toLowerCase()).toContain('rue de rivoli')

      const searchRes = await http.get('/v1/search', {
        query: { q: 'hauptstrasse', limit: '3' },
        headers,
      })
      expect(searchRes.status).toBe(200)
      expect(searchRes.headers.get('x-mapshq-degraded')).toBe('1')
      expect(searchRes.headers.get('cache-control')).toBe('no-store')
      const searchBody = await searchRes.json<{ results: Array<{ text: string }> }>()
      expect(searchBody.results.length).toBeGreaterThan(0)
    }
    finally {
      searchSpy.mockRestore()
      setDegradedPrefixIndex(undefined)
    }
  })
})
