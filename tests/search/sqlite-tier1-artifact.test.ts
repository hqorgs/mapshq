import { afterAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyReleaseFile, verifyRelease } from '../../app/Data/Manifest'
import { MemoryStreetIndex } from '../../app/Search/MemoryStreetIndex'
import { releaseKindsFor } from '../../app/Search/publish'
import { loadRelease, shippedTier1File } from '../../app/Search/release'
import { buildTier1File, readTier1File, SqliteStreetIndex, tier1FileName } from '../../app/Search/SqliteStreetIndex'
import { FIXTURE } from './street-index.contract'

/**
 * Tier 1 shipped as one SQLite file with the release (#224): the builder
 * writes `tier1-<release>.sqlite`, and a host on MAPS_ENGINE=sqlite adopts
 * the file instead of importing the release's documents.
 */

const root = mkdtempSync(join(tmpdir(), 'mapshq-tier1-artifact-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('the tier-1 SQLite release file (#224)', () => {
  it('is written under its name only once finished, and says which release it holds', async () => {
    const dir = join(root, 'built')
    const result = await buildTier1File(dir, 'r1', FIXTURE)
    expect(result).toMatchObject({ imported: FIXTURE.length, failed: 0, file: join(dir, tier1FileName('r1')) })
    expect(existsSync(`${result.file}.part`)).toBe(false)
    expect(readTier1File(result.file)).toEqual({ documents: FIXTURE.length, release: 'r1' })
    expect(() => readTier1File(result.file, 'r2')).toThrow(/holds release r1, not r2/)
    expect(classifyReleaseFile(tier1FileName('2026-12-13.2'))).toEqual({ kind: 'tier1', shard: 'all' })
  })

  it('refuses a file an import did not finish', async () => {
    const dir = join(root, 'unfinished')
    const index = new SqliteStreetIndex({ dir })
    await index.createRelease('r1')
    expect(() => readTier1File(join(dir, tier1FileName('r1')))).toThrow(/not a finished tier-1 index/)
    await expect(new SqliteStreetIndex({ dir: join(root, 'unfinished-host') }).adopt('r1', join(dir, tier1FileName('r1')))).rejects.toThrow(/not a finished tier-1 index/)
  })

  it('is adopted by a host as it is, sharing the file, and dropping it leaves the release directory whole', async () => {
    const release = join(root, 'release-a')
    const { file } = await buildTier1File(release, 'a', FIXTURE)
    const host = new SqliteStreetIndex({ dir: join(root, 'host-a') })
    expect(await host.adopt('a', file)).toEqual({ documents: FIXTURE.length })
    await host.activate('a')
    const [hits] = await host.search([{ text: 'pennsylvania ave' }])
    expect(hits![0]?.document.id).toBe('1')
    expect(await host.stats()).toMatchObject({ activeRelease: 'a', releases: ['a'], documents: FIXTURE.length })
    // A hard link: the release directory and the engine share the blocks.
    expect(statSync(file).nlink).toBe(2)
    await expect(host.adopt('a', file)).rejects.toThrow(/is active/)

    const other = await buildTier1File(join(root, 'release-b'), 'b', FIXTURE.slice(0, 3))
    await host.adopt('b', other.file)
    await expect(host.adopt('b', other.file)).rejects.toThrow(/already exists/)
    await host.drop('b')
    expect(existsSync(other.file)).toBe(true)
    expect((await host.stats()).releases).toEqual(['a'])
  })

  it('is what loadRelease takes on a SQLite host, even without the JSONL shards', async () => {
    const dir = join(root, 'release-c')
    await buildTier1File(dir, 'c', FIXTURE)
    const host = new SqliteStreetIndex({ dir: join(root, 'host-c') })
    expect(shippedTier1File(host, 'c', dir)).toBe(join(dir, tier1FileName('c')))
    expect(await loadRelease(host, 'c', dir)).toEqual({ documents: FIXTURE.length })
    expect((await host.stats()).activeRelease).toBe('c')
    // Any other engine imports the shards, so the file means nothing to it.
    expect(shippedTier1File(new MemoryStreetIndex(), 'c', dir)).toBeNull()
  })

  it('is fetched and checked only by a host whose engine adopts it', async () => {
    expect(releaseKindsFor(new SqliteStreetIndex({ dir: join(root, 'kinds') }))).toContain('tier1')
    expect(releaseKindsFor(new MemoryStreetIndex())).not.toContain('tier1')

    const dir = join(root, 'release-d')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'release.json'), '{}\n')
    const manifest = {
      release: 'd',
      files: [
        { path: 'release.json', kind: 'info', shard: 'all', bytes: 3, sha256: '' },
        { path: tier1FileName('d'), kind: 'tier1', shard: 'all', bytes: 1, sha256: '0'.repeat(64) },
      ],
    } as unknown as Parameters<typeof verifyRelease>[1]
    expect(await verifyRelease(dir, manifest, { checksums: false })).toEqual([`${tier1FileName('d')} is missing`])
    expect(await verifyRelease(dir, manifest, { checksums: false, kinds: releaseKindsFor(new MemoryStreetIndex()) })).toEqual([])
  })
})
