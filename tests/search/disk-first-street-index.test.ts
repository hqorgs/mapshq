import type { SearchOptions, StreetDocument, StreetHit, StreetHypothesis, StreetIndex } from '../../app/Search/StreetIndex'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DiskFirstStreetIndex } from '../../app/Search/DiskFirstStreetIndex'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { buildPrefixIndex, SqlitePrefixStreetIndex } from '../../app/Search/SqlitePrefixStreetIndex'
import { IndexBusyError, IndexUnavailableError } from '../../app/Search/StreetIndex'

const street = (id: string, name: string, locality: string): StreetDocument => ({ id, kind: 'street', name, locality: [locality], country: 'US', location: { lat: 39.8, lng: -89.6 }, importance: Number(id) })
const DOCS = [street('1', 'main street', 'springfield'), street('2', 'maple avenue', 'springfield'), street('3', 'main street', 'boston')]

/** The index with the text of every search it is asked, and optionally a failure. */
function watched(index: StreetIndex, fail?: () => Error): { index: StreetIndex, asked: string[] } {
  const asked: string[] = []
  const search = async (hypotheses: StreetHypothesis[], options?: SearchOptions): Promise<StreetHit[][]> => {
    asked.push(...hypotheses.map(h => h.text))
    if (fail)
      throw fail()
    return await index.search(hypotheses, options)
  }
  return { asked, index: new Proxy(index, { get: (target, key) => key === 'search' ? search : Reflect.get(target, key, target) }) }
}

const ids = (lists: StreetHit[][]): string[][] => lists.map(hits => hits.map(h => h.document.id).sort())

describe('the index on disk first, the main engine for the rest (#224)', () => {
  let dir: string
  let disk: SqlitePrefixStreetIndex
  const main = new MemoryStreetIndex()

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-disk-first-'))
    const file = join(dir, 'prefix-r.sqlite')
    await buildPrefixIndex(file, DOCS, 'r')
    disk = SqlitePrefixStreetIndex.open(file)
    await main.createRelease('r')
    await main.import('r', DOCS)
    await main.activate('r')
  })
  afterAll(() => {
    disk.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('asks the main engine only for the readings the disk finds nothing for', async () => {
    const engine = watched(main)
    const both = new DiskFirstStreetIndex(disk, engine.index)
    expect(ids(await both.search([{ text: 'main street spr' }]))).toEqual([['1']])
    expect(engine.asked).toEqual([])
    // A mistake: the disk has no answer, the main engine corrects it. The reading beside it keeps the disk's.
    expect(ids(await both.search([{ text: 'maple av' }, { text: 'mapel avenue' }]))).toEqual([['2'], ['2']])
    expect(engine.asked).toEqual(['mapel avenue'])
    expect(both.asked).toEqual({ readings: 3, main: 1 })
  })

  it('does not let the disk leave a mistyped word out and call that an answer', async () => {
    const engine = watched(main)
    await new DiskFirstStreetIndex(disk, engine.index).search([{ text: 'main street springfeild', dropTokens: true }])
    expect(engine.asked).toEqual(['main street springfeild'])
  })

  it('takes nothing for an answer where the reading allows no mistake', async () => {
    const engine = watched(main)
    expect(await new DiskFirstStreetIndex(disk, engine.index).search([{ text: 'mapel avenue', typos: false }])).toEqual([[]])
    expect(engine.asked).toEqual([])
  })

  it('keeps what the disk found when the main engine is busy, and says it is not everything', async () => {
    const both = new DiskFirstStreetIndex(disk, watched(main, () => new IndexBusyError()).index)
    let partial = 0
    expect(ids(await both.search([{ text: 'maple av' }, { text: 'mapel avenue' }], { onPartial: () => { partial++ } }))).toEqual([['2'], []])
    expect(partial).toBe(1)
    // With nothing found at all, the failure is the answer.
    await expect(both.search([{ text: 'mapel avenue' }])).rejects.toBeInstanceOf(IndexBusyError)
  })

  it('goes to the main engine for everything when the disk cannot answer', async () => {
    const engine = watched(main)
    const both = new DiskFirstStreetIndex(watched(disk, () => new IndexUnavailableError()).index, engine.index)
    expect(ids(await both.search([{ text: 'maple av' }]))).toEqual([['2']])
    expect(engine.asked).toEqual(['maple av'])
    expect((await both.get(['3'])).map(d => d.locality)).toEqual([['boston']])
    expect(await both.pin('r').search([{ text: 'maple av' }]).then(ids)).toEqual([['2']])
  })
})
