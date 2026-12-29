import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildManifest, classifyReleaseFile, currentVersions, hashFile, latestPointer, manifestProblems, ManifestError, parseLatestPointer, readManifest, verifyRelease, withFiles, writeManifest } from '../../app/Data/Manifest'

const root = mkdtempSync(join(tmpdir(), 'mapshq-manifest-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const COUNTS = { FR: { addressPoints: 12, interpolated: 1, streets: 2, places: 1, postcodes: 1 } }
const SOURCES = [{ slug: 'overture-fr', version: '2026-11-18.0', licence: 'etalab-2.0', credit: 'BAN' }]
const sha = (bytes: Uint8Array | string) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

let dir: string
const streets = '{"id":"1"}\n{"id":"2"}\n\n'

beforeEach(() => {
  dir = mkdtempSync(join(root, 'release-'))
  writeFileSync(join(dir, 'streets-eu-west.jsonl.zst'), Bun.zstdCompressSync(Buffer.from(streets)))
  writeFileSync(join(dir, 'places-eu-west.jsonl'), '{"id":"p1"}\n')
  writeFileSync(join(dir, 'addr-fr.sqlite'), 'not really sqlite, only bytes to hash')
  writeFileSync(join(dir, 'addr-fr.manifest.json'), JSON.stringify({ addresses: 12 }))
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ release: 'r1', builtAt: '2026-12-01T00:00:00Z', sources: {} }))
})

describe('release manifest (#39)', () => {
  it('lists every file with its sha256, size, rows and content hash', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES, commit: 'abc1234' })
    expect(manifest.files.map(f => f.path)).toEqual(['addr-fr.manifest.json', 'addr-fr.sqlite', 'places-eu-west.jsonl', 'release.json', 'streets-eu-west.jsonl.zst'])
    const shard = manifest.files.find(f => f.path === 'streets-eu-west.jsonl.zst')!
    expect(shard).toMatchObject({ kind: 'streets', shard: 'eu-west', rows: 2 })
    expect(shard.sha256).toBe(sha(Bun.zstdCompressSync(Buffer.from(streets))))
    // Content hash: of the decompressed bytes, so recompressing the same documents keeps it.
    expect(shard.contentHash).toBe(sha(streets))
    expect(manifest.files.find(f => f.path === 'addr-fr.sqlite')).toMatchObject({ kind: 'addr', shard: 'fr', rows: 12 })
    expect(manifest.files.find(f => f.path === 'release.json')).toMatchObject({ kind: 'info', rows: null })
    expect(manifest.versions).toEqual(currentVersions())
    expect(manifest.builder.commit).toBe('abc1234')
    expect(manifest.countries).toEqual(COUNTS)
  })

  it('refuses a release directory holding a file no release contains', async () => {
    writeFileSync(join(dir, 'notes.txt'), 'scratch')
    await expect(buildManifest(dir, { release: 'r1', countries: COUNTS, sources: [] })).rejects.toThrow(/notes\.txt is not a file a release contains/)
  })

  it('writes and reads it back, and verifies the files against it', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES })
    writeManifest(dir, manifest)
    expect(readManifest(dir)).toEqual(manifest)
    expect(await verifyRelease(dir, manifest)).toEqual([])
  })

  it('names a missing file and a wrong checksum', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES })
    rmSync(join(dir, 'places-eu-west.jsonl'))
    writeFileSync(join(dir, 'addr-fr.sqlite'), 'NOT really sqlite, only bytes to hash') // same size, other bytes
    expect(await verifyRelease(dir, manifest)).toEqual([
      expect.stringMatching(/^addr-fr\.sqlite has sha256 .* the manifest says/),
      'places-eu-west.jsonl is missing',
    ])
    // Sizes alone (the fast check at load time) do not see the changed bytes.
    expect(await verifyRelease(dir, manifest, { checksums: false })).toEqual(['places-eu-west.jsonl is missing'])
  })

  it('rejects a manifest of an unknown schema or format version', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES })
    expect(manifestProblems({ ...manifest, versions: { ...manifest.versions, schema: 99 } })).toEqual([expect.stringContaining('schema version 99, this code reads')])
    expect(manifestProblems({ ...manifest, versions: { ...manifest.versions, tier2Format: 0 } })).toEqual([expect.stringContaining('tier2Format version 0')])
    expect(manifestProblems({ ...manifest, manifestVersion: 2 })).toEqual([expect.stringContaining('manifest version 2')])
    // The importance version only describes the build; a reader does not depend on it.
    expect(manifestProblems({ ...manifest, versions: { ...manifest.versions, importance: 7 } })).toEqual([])
  })

  it('rejects files a release cannot contain, duplicates and a Tier 2 store without its manifest', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES })
    const store = manifest.files.find(f => f.kind === 'addr')!
    expect(manifestProblems({ ...manifest, files: [...manifest.files, { ...store, path: '../etc/passwd' }] })).toEqual([expect.stringContaining('../etc/passwd is not a file a release contains')])
    expect(manifestProblems({ ...manifest, files: [...manifest.files, store] })).toEqual(['addr-fr.sqlite is listed twice'])
    expect(manifestProblems({ ...manifest, files: manifest.files.filter(f => f.kind !== 'addr_manifest') })).toEqual(['addr-fr.sqlite has no addr-fr.manifest.json'])
    expect(manifestProblems({ ...manifest, files: manifest.files.filter(f => f.kind !== 'streets') })).toEqual(['the release has no streets-<shard>.jsonl files'])
  })

  it('adds files written after it without hashing the rest again', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES })
    writeFileSync(join(dir, 'gate.json'), '{"passed":true}\n')
    const more = await withFiles(dir, manifest, ['gate.json'])
    expect(more.files.map(f => f.path)).toContain('gate.json')
    expect(more.files.find(f => f.path === 'gate.json')).toMatchObject({ kind: 'gate', shard: 'all' })
    expect(more.files.filter(f => f.path !== 'gate.json')).toEqual(manifest.files)
  })

  it('classifies release file names', () => {
    expect(classifyReleaseFile('streets-us-east.jsonl.zst')).toEqual({ kind: 'streets', shard: 'us-east' })
    expect(classifyReleaseFile('pois.jsonl.zst')).toEqual({ kind: 'pois', shard: 'all' })
    expect(classifyReleaseFile('timezones.sqlite')).toEqual({ kind: 'timezones', shard: 'all' })
    expect(classifyReleaseFile('streets.jsonl')).toBeNull()
    expect(classifyReleaseFile('manifest.json')).toBeNull()
  })
})

describe('checking a release on a host that answers searches (#41)', () => {
  it('rests between reads, and finds the same', async () => {
    const file = join(dir, 'large.bin')
    writeFileSync(file, Buffer.alloc(300_000, 'maps'))
    const rests: number[] = []
    const gentle = await hashFile(file, { gently: true, readForMs: 0, rest: async (ms) => { rests.push(ms) } })
    expect(gentle).toEqual(await hashFile(file))
    expect(gentle.bytes).toBe(300_000)
    expect(rests.length).toBeGreaterThan(1)
  })

  it('does not rest where nobody waits for the disk', async () => {
    const file = join(dir, 'large.bin')
    writeFileSync(file, Buffer.alloc(300_000, 'maps'))
    await hashFile(file, { readForMs: 0, rest: async () => { throw new Error('rested') } })
  })
})

describe('latest.json (#39)', () => {
  it('is refused for a release that failed the gate, unless overridden with a reason', async () => {
    const manifest = await buildManifest(dir, { release: 'r1', countries: COUNTS, sources: SOURCES })
    expect(() => latestPointer(manifest, { passed: false, at: '2026-12-01T00:00:00Z' })).toThrow(ManifestError)
    expect(() => latestPointer(manifest, { passed: false, at: '2026-12-01T00:00:00Z', override: { reason: '  ' } })).toThrow(/did not pass the release gate/)
    const accepted = latestPointer(manifest, { passed: false, at: '2026-12-01T00:00:00Z', override: { reason: 'Overture dropped a Bavarian source on purpose' } })
    expect(accepted.gate.override?.reason).toContain('Bavarian')
    const passed = latestPointer(manifest, { passed: true, at: '2026-12-01T00:00:00Z' })
    expect(parseLatestPointer(JSON.parse(JSON.stringify(passed)))).toEqual(passed)
    expect(() => parseLatestPointer({ ...passed, gate: { passed: false } })).toThrow(/did not pass/)
  })
})
