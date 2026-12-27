import type { SearchEngineDriver } from '@stacksjs/types'
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { KeptAnswers } from '../../../app/Search/KeptAnswers'
import { TypesenseStreetIndex } from '../../../app/Search/TypesenseStreetIndex'
import { askFirstWords } from '../../../app/Search/warm'

const dir = mkdtempSync(join(tmpdir(), 'kept-answers-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

let files = 0
const file = (): string => join(dir, `${files++}.sqlite`)
const options = { maxEntries: 3, maxBytes: 1_000, maxAgeMs: 1_000 }
const bytes = (n: number, size = 10): Uint8Array => new Uint8Array(size).fill(n)

async function read(kept: KeptAnswers): Promise<Array<[string, number]>> {
  const out: Array<[string, number]> = []
  await kept.recall((key, answer) => out.push([key, answer[0]!]))
  return out
}

describe('the costly answers of the engine, kept for the next version (#393)', () => {
  it('hands them to the next process, the one used last at the end', async () => {
    const path = file()
    let now = 0
    const first = new KeptAnswers(path, { ...options, now: () => now })
    for (const [i, key] of ['a', 'b', 'c'].entries()) {
      now = i
      first.add(key, bytes(i))
      first.flush()
    }
    now = 10
    first.touch('a')
    first.flush()
    // Two versions have it open while one takes over from the other.
    const second = new KeptAnswers(path, { ...options, now: () => now })
    expect(await read(second)).toEqual([['b', 1], ['c', 2], ['a', 0]])
    second.add('d', bytes(3))
    second.flush()
    // At most three, and `b` was used longest ago.
    expect(await read(first)).toEqual([['c', 2], ['a', 0], ['d', 3]])
    now = 1_005
    expect((await read(first)).map(([key]) => key)).toEqual(['d'])
  })

  it('reads back no more bytes than fit, the latest first', async () => {
    const kept = new KeptAnswers(file(), { ...options, maxEntries: 10, now: () => 0 })
    for (const n of [1, 2, 3]) kept.add(String(n), bytes(n, 400))
    kept.flush()
    expect(await read(kept)).toEqual([['2', 2], ['3', 3]])
  })

  it('begins a damaged file again, and leaves one alone that is only busy', async () => {
    const path = file()
    writeFileSync(path, 'this is no database, whatever it is called. '.repeat(200))
    const kept = new KeptAnswers(path, options)
    kept.add('a', bytes(1))
    kept.flush()
    expect(await read(kept)).toEqual([['a', 1]])

    const { Database } = await import('bun:sqlite')
    const other = new Database(path)
    other.run('BEGIN IMMEDIATE')
    kept.add('b', bytes(2))
    expect(() => kept.flush()).toThrow()
    other.run('COMMIT')
    kept.flush()
    expect(await read(kept)).toEqual([['a', 1], ['b', 2]])
  })

  it('does not fill the memory when the disk takes nothing', async () => {
    const kept = new KeptAnswers(file(), { maxEntries: 5_000, maxBytes: 1e9, maxAgeMs: 1e9 })
    for (let n = 0; n < 3_000; n++) kept.add(String(n), bytes(1))
    kept.flush()
    expect(await read(kept)).toHaveLength(1_000)
  })

  it('saves the next version the search', async () => {
    const path = file()
    let asked = 0
    const driver = {
      getIndex: async () => ({}),
      multiSearch: async (searches: Array<Record<string, unknown>>) => {
        asked++
        return { results: searches.map(s => ({ index: s.index, hits: [{ id: '1', kind: 'street', name: 'Calle Mayor', locality: ['Madrid'], country: 'ES', location: [40.4, -3.7], importance: 0.5, _meta: { textMatch: 100 } }], query: '', processingTimeMs: config.mapshq.typesense.costlyMs, limit: 0, offset: 0, estimatedTotalHits: 1 })) }
      },
    } as unknown as SearchEngineDriver
    const search = (index: TypesenseStreetIndex) => index.search([{ text: 'calle', countries: ['ES'] }])
    const before = new TypesenseStreetIndex(driver, { release: 'r1' })
    expect(await before.rememberIn(path)).toBe(0)
    const answer = await search(before)
    ;(before as unknown as { onDisk: { kept: KeptAnswers } }).onDisk.kept.flush()
    before.stopRemembering()

    const after = new TypesenseStreetIndex(driver, { release: 'r1' })
    expect(await after.rememberIn(path)).toBeGreaterThan(0)
    const was = asked
    expect(await search(after)).toEqual(answer)
    expect(asked).toBe(was)
    // Another release has other answers.
    await search(new TypesenseStreetIndex(driver, { release: 'r2' }))
    expect(asked).toBeGreaterThan(was)
    after.stopRemembering()
  })

  it('goes on asking ahead where the last version was stopped', async () => {
    const asked: string[] = []
    // `calle` is known from before and quick for it, `calle a` is not.
    await askFirstWords([{ country: 'ES', words: ['calle'], after: [] }], { costlyMs: 1e9, sleep: async () => {}, ask: async q => (asked.push(q), q === 'calle') })
    expect(asked).toContain('calle a')
  })
})
