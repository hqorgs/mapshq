import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { Storage } from '@stacksjs/storage'
import { ARTIFACT_DISK, artifactKey, fetchRelease, publishLatest, pruneReleases, readLatest, readRemoteManifest, uploadRelease, verifyRemoteRelease } from '../../app/Data/Artifacts'
import { buildManifest, readManifest, writeManifest } from '../../app/Data/Manifest'
import { previousStreets } from '../../app/Data/PreviousStreets'

// The bucket is a local disk here: the same Storage adapter contract as S3.
const root = mkdtempSync(join(tmpdir(), 'mapshq-artifacts-'))
const bucket = join(root, 'bucket')
const local = join(root, 'local')
const COUNTS = { FR: { addressPoints: 12, interpolated: 0, streets: 2, places: 0, postcodes: 0 } }
const prefix = config.mapshq.artifacts.prefix

beforeAll(() => {
  mkdirSync(bucket, { recursive: true })
  Storage.configure(ARTIFACT_DISK, { driver: 'local', root: bucket, visibility: 'private' })
})
afterAll(() => {
  Storage.reset()
  rmSync(root, { recursive: true, force: true })
})

async function release(id: string, streets: string, builtAt: string) {
  const dir = join(local, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'streets-eu-west.jsonl'), streets)
  writeFileSync(join(dir, 'addr-fr.sqlite'), `tier 2 of ${id}`)
  writeFileSync(join(dir, 'addr-fr.manifest.json'), JSON.stringify({ addresses: 12 }))
  const manifest = await buildManifest(dir, { release: id, countries: COUNTS, sources: [], builtAt, commit: null })
  writeManifest(dir, manifest)
  return { dir, manifest }
}

describe('releases in the bucket (#39)', () => {
  it('uploads every file under the release prefix with matching checksums, the manifest last', async () => {
    const { dir, manifest } = await release('2026-10-01.0', '{"id":"1"}\n', '2026-10-01T00:00:00Z')
    const order: string[] = []
    const result = await uploadRelease(dir, manifest, { onFile: path => order.push(path) })
    expect(result.uploaded.sort()).toEqual(manifest.files.map(f => f.path).sort())
    expect(result.copied).toEqual([])
    for (const f of manifest.files)
      expect(existsSync(join(bucket, prefix, '2026-10-01.0', f.path))).toBe(true)
    expect(await readRemoteManifest('2026-10-01.0')).toEqual(manifest)
    expect(await verifyRemoteRelease('2026-10-01.0')).toEqual({ manifest, problems: [] })
    expect(artifactKey('2026-10-01.0', 'manifest.json')).toBe(`${prefix}/2026-10-01.0/manifest.json`)
  })

  it('copies files unchanged since the previous release instead of uploading them again', async () => {
    const previous = (await readRemoteManifest('2026-10-01.0'))!
    const { dir, manifest } = await release('2026-11-01.0', '{"id":"1"}\n', '2026-11-01T00:00:00Z')
    const result = await uploadRelease(dir, manifest, { previous })
    // The streets shard and the store's manifest did not change; the store did.
    expect(result.copied.sort()).toEqual(['addr-fr.manifest.json', 'streets-eu-west.jsonl'])
    expect(result.uploaded).toEqual(['addr-fr.sqlite'])
    expect((await verifyRemoteRelease('2026-11-01.0')).problems).toEqual([])
  })

  it('reports a published file that no longer matches its manifest', async () => {
    writeFileSync(join(bucket, prefix, '2026-11-01.0', 'addr-fr.sqlite'), 'tampered')
    const { problems } = await verifyRemoteRelease('2026-11-01.0')
    expect(problems).toEqual([expect.stringMatching(/^addr-fr\.sqlite has sha256 .*the manifest says/)])
    expect((await verifyRemoteRelease('2099-01-01.0')).problems).toEqual(['release 2099-01-01.0 has no manifest.json in the bucket'])
    // Put it back for the tests that follow.
    writeFileSync(join(bucket, prefix, '2026-11-01.0', 'addr-fr.sqlite'), readFileSync(join(local, '2026-11-01.0', 'addr-fr.sqlite')))
  })

  it('moves latest.json only to a release that passed the gate and is fully uploaded', async () => {
    const { manifest } = await release('2026-12-01.0', '{"id":"1"}\n{"id":"2"}\n', '2026-12-01T00:00:00Z')
    // Not uploaded yet.
    await expect(publishLatest(manifest, { passed: true, at: '2026-12-01T01:00:00Z' })).rejects.toThrow(/is not uploaded/)
    const november = (await readRemoteManifest('2026-11-01.0'))!
    await expect(publishLatest(november, { passed: false, at: '2026-12-01T01:00:00Z' })).rejects.toThrow(/did not pass the release gate/)
    expect(await readLatest()).toBeNull()
    const pointer = await publishLatest(november, { passed: true, at: '2026-12-01T01:00:00Z' })
    expect(await readLatest()).toEqual(pointer)
    expect(pointer.release).toBe('2026-11-01.0')
  })

  it('keeps the latest release, the one before it and one more, and removes older ones', async () => {
    for (const [id, built] of [['2026-07-01.0', '2026-07-01'], ['2026-08-01.0', '2026-08-01'], ['2026-09-01.0', '2026-09-01']] as const) {
      const { dir, manifest } = await release(id, `{"id":"${id}"}\n`, `${built}T00:00:00Z`)
      await uploadRelease(dir, manifest)
    }
    // A release built after the latest one (on its way) and an unfinished upload stay.
    const { dir, manifest } = await release('2026-12-01.0', '{"id":"1"}\n{"id":"2"}\n', '2026-12-01T00:00:00Z')
    await uploadRelease(dir, manifest)
    mkdirSync(join(bucket, prefix, '2026-06-01.0'), { recursive: true })
    writeFileSync(join(bucket, prefix, '2026-06-01.0', 'streets-eu-west.jsonl'), 'half an upload')

    const result = await pruneReleases(3)
    expect(result.kept).toEqual(['2026-09-01.0', '2026-10-01.0', '2026-11-01.0', '2026-12-01.0'])
    expect(result.removed.sort()).toEqual(['2026-07-01.0', '2026-08-01.0'])
    expect(result.incomplete).toEqual(['2026-06-01.0'])
    expect(existsSync(join(bucket, prefix, '2026-07-01.0'))).toBe(false)
    expect(existsSync(join(bucket, prefix, '2026-10-01.0', 'manifest.json'))).toBe(true)
  })

  it('fetches the files of a published release it is asked for, checked against the manifest', async () => {
    const into = join(root, 'fetched', '2026-11-01.0')
    const first = await fetchRelease('2026-11-01.0', into, ['streets', 'redirects'])
    expect(first.fetched).toEqual(['streets-eu-west.jsonl'])
    expect(readFileSync(join(into, 'streets-eu-west.jsonl'), 'utf8')).toBe('{"id":"1"}\n')
    expect(existsSync(join(into, 'addr-fr.sqlite'))).toBe(false)
    expect(readManifest(into)).toEqual(first.manifest)

    // A file already there with the right sha256 is kept; a damaged one is fetched again.
    expect((await fetchRelease('2026-11-01.0', into, ['streets'])).kept).toEqual(['streets-eu-west.jsonl'])
    writeFileSync(join(into, 'streets-eu-west.jsonl'), 'damaged')
    expect((await fetchRelease('2026-11-01.0', into, ['streets'])).fetched).toEqual(['streets-eu-west.jsonl'])

    // An object that no longer matches its manifest is refused and leaves nothing behind.
    writeFileSync(join(bucket, prefix, '2026-11-01.0', 'addr-fr.sqlite'), 'tampered')
    await expect(fetchRelease('2026-11-01.0', into, ['addr'])).rejects.toThrow(/addr-fr\.sqlite: downloaded sha256 .*the manifest says/)
    expect(existsSync(join(into, 'addr-fr.sqlite'))).toBe(false)
    expect(existsSync(join(into, 'addr-fr.sqlite.part'))).toBe(false)
    writeFileSync(join(bucket, prefix, '2026-11-01.0', 'addr-fr.sqlite'), readFileSync(join(local, '2026-11-01.0', 'addr-fr.sqlite')))
    await expect(fetchRelease('2099-01-01.0', into, ['streets'])).rejects.toThrow('release 2099-01-01.0 has no manifest.json in the bucket')
  })

  it('hands a build the previous release\'s street ids, and leaves no copy of it behind (#263)', async () => {
    const street = (id: string, country: string) => `${JSON.stringify({ id, country, name: 'x', bbox: [2.1, 48.1, 2.2, 48.2] })}\n`
    const { dir, manifest } = await release('2026-12-02.0', street('9', 'FR') + street('18446744073709551615', 'FR') + street('5', 'BE'), '2026-12-02T00:00:00Z')
    await uploadRelease(dir, manifest)
    await publishLatest(manifest, { passed: true, at: '2026-12-02T01:00:00Z' })
    const saved = config.mapshq.artifacts.bucket
    config.mapshq.artifacts.bucket = 'here'
    const work = join(root, 'previous')
    try {
      const build = (id: string) => ({ release: id }) as unknown as Parameters<typeof previousStreets>[0]
      const previous = (await previousStreets(build('2026-12-16.1'), 'eu-west', 'FR', work))!
      expect([previous.release, previous.size]).toEqual(['2026-12-02.0', 2])
      expect([...previous.extent(9n)!].map(v => Math.round(v * 10) / 10)).toEqual([2.1, 48.1, 2.2, 48.2])
      expect(previous.extent(18446744073709551615n)).toBeDefined()
      expect(previous.extent(5n)).toBeUndefined()
      expect(existsSync(work)).toBe(false)
      previous.close()
      // Building the published release again has nothing before it to keep.
      expect(await previousStreets(build('2026-12-02.0'), 'eu-west', 'FR', work)).toBeNull()
    }
    finally {
      config.mapshq.artifacts.bucket = saved
    }
  })
})
