import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SqliteStreetIndex } from '../../app/Search/SqliteStreetIndex'
import { FIXTURE, streetIndexContract } from './street-index.contract'

const root = mkdtempSync(join(tmpdir(), 'mapshq-sqlite-tier1-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let n = 0
streetIndexContract('SqliteStreetIndex', async () => new SqliteStreetIndex({ dir: join(root, String(n++)) }))

describe('SqliteStreetIndex', () => {
  it('matches a prefix with one typo once the exact prefix matches nothing', async () => {
    const index = new SqliteStreetIndex({ dir: join(root, 'typo-prefix') })
    await index.createRelease('r1')
    await index.import('r1', FIXTURE)
    await index.activate('r1')
    const [hits] = await index.search([{ text: 'pennsi' }])
    expect(hits!.map(h => h.document.id).sort()).toEqual(['1', '2', '3'])
    expect(hits!.every(h => h.typos === 1)).toBe(true)
  })

  it('keeps a release readable after the index that wrote it is gone', async () => {
    const dir = join(root, 'reopen')
    const writer = new SqliteStreetIndex({ dir })
    await writer.createRelease('r1')
    await writer.import('r1', FIXTURE)
    writer.close()
    const reader = new SqliteStreetIndex({ dir })
    await reader.activate('r1')
    expect((await reader.get(['7']))[0]?.name).toBe('rue de rivoli')
    expect(await reader.stats()).toMatchObject({ activeRelease: 'r1', documents: FIXTURE.length })
  })
})
