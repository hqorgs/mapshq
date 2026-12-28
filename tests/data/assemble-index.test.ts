import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeIndex } from '../../app/Data/Assemble'
import { prefixIndexFileName } from '../../app/Search/SqlitePrefixStreetIndex'
import { tier1FileName } from '../../app/Search/SqliteStreetIndex'

const RELEASE = '2026-12-16.99'
const documents = Array.from({ length: 300 }, (_, i): StreetImportDocument => ({
  id: String(1000 + i),
  name: `kastanienallee ${i}`,
  name_alt: [],
  locality: ['berlin'],
  region: ['berlin'],
  postcodes: ['10435'],
  country: 'DE',
  location: [52.54, 13.41],
  bbox: [13.40, 52.53, 13.42, 52.55],
  importance: 1000 - i,
  n_addr: 3,
  d_street: `Kastanienallee ${i}`,
  d_locality: 'Berlin',
  d_region: 'Berlin',
  d_postcode: '10435',
  source: 'test',
}))

describe('the search files of a release, written beside each other (#369)', () => {
  let dir: string
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-assemble-index-'))
    await Bun.write(join(dir, 'streets-eu-central.jsonl.zst'), Bun.zstdCompressSync(Buffer.from(`${documents.map(d => JSON.stringify(d)).join('\n')}\n`)))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('writes both at once, each with every street', async () => {
    const file = join(dir, prefixIndexFileName(RELEASE))
    expect(await Promise.all([
      writeIndex({ index: 'prefix', dir, release: RELEASE, file }),
      writeIndex({ index: 'tier1', dir, release: RELEASE, file: '' }),
    ])).toEqual([300, 300])
    const db = new Database(file, { readonly: true })
    try {
      expect(db.query('SELECT count(*) AS n FROM docs').get()).toEqual({ n: 300 })
    }
    finally {
      db.close()
    }
    expect(existsSync(join(dir, tier1FileName(RELEASE)))).toBe(true)
  })

  it('fails the build with the reason when a file cannot be written', async () => {
    const taken = join(dir, 'taken')
    mkdirSync(join(taken, 'full'), { recursive: true })
    await expect(writeIndex({ index: 'prefix', dir, release: RELEASE, file: taken })).rejects.toThrow()
  })
})
