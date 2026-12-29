import type { StreetImportDocument } from '../../app/Data/StreetDocument'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertOwnIds, writeIndex } from '../../app/Data/Assemble'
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

  it('are not begun when two documents share an id, and the error names both (build 2026-12-16.20)', async () => {
    const release = join(dir, 'ids')
    mkdirSync(release)
    const write = (file: string, docs: StreetImportDocument[]) => Bun.write(join(release, file), Bun.zstdCompressSync(Buffer.from(`${docs.map(d => JSON.stringify(d)).join('\n')}\n`)))
    expect(await assertOwnIds(release)).toBe(0)
    await write('streets-eu-central.jsonl.zst', documents)
    // Ids have 63 bits: these two are one number to a program that keeps 53.
    const large = [{ ...documents[0]!, id: '9007199254740993' }, { ...documents[0]!, id: '9007199254740992' }]
    await write('postcodes-de.jsonl.zst', large)
    expect(await assertOwnIds(release)).toBe(302)
    const town = { ...documents[0]!, id: documents[7]!.id, kind: 'place' as const, d_street: 'Tegel', d_locality: 'Tegel' }
    await write('places.jsonl.zst', [town])
    await expect(assertOwnIds(release)).rejects.toThrow('1007 is Kastanienallee 7, Berlin, Berlin, DE (streets-eu-central.jsonl.zst) and Tegel, Tegel, Berlin, DE (places.jsonl.zst)')
  })

  it('fails the build with the reason when a file cannot be written', async () => {
    const taken = join(dir, 'taken')
    mkdirSync(join(taken, 'full'), { recursive: true })
    await expect(writeIndex({ index: 'prefix', dir, release: RELEASE, file: taken })).rejects.toThrow()
  })
})
