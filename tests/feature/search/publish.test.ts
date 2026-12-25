import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { actingAs, http } from '@stacksjs/testing'
import { registerTransport } from '@stacksjs/logging'
import { Storage } from '@stacksjs/storage'
import { buildDetail, liveRelease } from '../../../app/Admin/pipeline'
import { ARTIFACT_DISK, uploadRelease } from '../../../app/Data/Artifacts'
import { recordServedBefore } from '../../../app/Data/bench/servedBefore'
import { shardOf } from '../../../app/Data/Clustering'
import { buildManifest, readManifest, writeManifest } from '../../../app/Data/Manifest'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { prepareRelease, pruneEngineReleases, pruneReleaseDirs, publishRelease, PublishError, rollbackRelease } from '../../../app/Search/publish'
import { readPointer, streamStreetDocuments } from '../../../app/Search/release'
import { activeRelease, addressStore, closeRuntime, suggestDeps } from '../../../app/Search/runtime'
import { buildTier1File, tier1FileName } from '../../../app/Search/SqliteStreetIndex'
import { freshBillingState } from '../../fixtures/billing'
import { makeSampleRelease } from '../../fixtures/release'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * The serving-side swap (#41): a release is verified, loaded beside the live
 * one, canaried, and switched by the pointer; every process follows the
 * pointer so a request sees one release's Tier 1 and Tier 2 together;
 * rollback goes back to the release the live one replaced.
 */

const root = mkdtempSync(join(tmpdir(), 'mapshq-publish-'))
const golden = join(root, 'golden')
const originalPointer = config.mapshq.release.pointer
const releaseDirOf = (id: string) => join(root, id)

/** A complete release of the sample's German streets: Tier 1 shard, Tier 2 store and manifest. */
async function makeRelease(id: string): Promise<string> {
  return await makeSampleRelease(releaseDirOf(id), id)
}

const options = { goldenDir: golden }

describe('publishing a release on the serving host (#41)', () => {
  beforeAll(async () => {
    await freshBillingState('sample')
    await closeRuntime()
    mkdirSync(golden, { recursive: true })
    writeFileSync(join(golden, 'de.jsonl'), `${JSON.stringify({ q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectText: 'Hauptstraße 12' })}\n`)
    config.mapshq.release.pointer = join(root, 'current.json')
    for (const id of ['pub-a', 'pub-b', 'pub-c', 'pub-d'])
      await makeRelease(id)
  }, 60_000)

  afterAll(async () => {
    config.mapshq.release.pointer = originalPointer
    await closeRuntime()
    rmSync(root, { recursive: true, force: true })
  })

  it('verifies, loads, canaries and switches every reader of the release together', async () => {
    const first = await publishRelease('pub-a', { ...options, dir: releaseDirOf('pub-a') })
    expect(first).toMatchObject({ release: 'pub-a', previous: null, load: 'imported', confirmed: true, canary: { rows: 1, ok: true } })
    expect(activeRelease()?.id).toBe('pub-a')
    const before = await suggestDeps()
    expect((await before.index.stats()).activeRelease).toBe('pub-a')

    const second = await publishRelease('pub-b', { ...options, dir: releaseDirOf('pub-b') })
    expect(second).toMatchObject({ release: 'pub-b', previous: 'pub-a', load: 'imported', confirmed: true })
    expect(readPointer()).toMatchObject({ release: 'pub-b', previous: { release: 'pub-a', dir: releaseDirOf('pub-a') } })

    // A request that started before the swap keeps reading pub-a, Tier 1 and Tier 2 alike.
    expect((await before.index.stats()).activeRelease).toBe('pub-a')
    const oldLookup = await before.store!.lookupStreets([{ id: '0' }])
    expect(oldLookup).toMatchObject({ status: 'ok', release: 'pub-a' })
    // A request that starts now reads pub-b in both tiers.
    const after = await suggestDeps()
    expect((await after.index.stats()).activeRelease).toBe('pub-b')
    expect(await (await addressStore())!.lookupStreets([{ id: '0' }])).toMatchObject({ status: 'ok', release: 'pub-b' })
    // The replaced release stays loaded for rollback.
    expect((await streetIndex().stats()).releases).toEqual(expect.arrayContaining(['pub-a', 'pub-b']))

    // Publishing the live release again (production: a publish that died after
    // loading) reuses it and keeps pub-a as the rollback target, not itself.
    // Its "is live" line says how long each step took (#102), for the incident log.
    const logged: string[] = []
    const detach = registerTransport({ name: 'publish-test', level: 'info', log: record => logged.push(String(record.args[0])) })
    let again
    try {
      again = await publishRelease('pub-b', { ...options, dir: releaseDirOf('pub-b') })
    }
    finally {
      detach()
    }
    expect(again).toMatchObject({ release: 'pub-b', previous: 'pub-a', load: 'reused' })
    expect(readPointer()?.previous?.release).toBe('pub-a')
    expect(logged.find(line => line.includes('pub-b is live'))).toMatch(/is live in \d+\.\d s \(reused \d+\.\d s, canary \d+\.\d s, switch \d+\.\d s; \d+ documents\); pub-a kept for rollback$/)
  }, 30_000)

  it('aborts on an artifact that does not match its checksum, before anything moves', async () => {
    const shard = join(releaseDirOf('pub-c'), `streets-${shardOf('DE')}.jsonl`)
    writeFileSync(shard, readFileSync(shard, 'utf8').replace('"source":"sample"', '"source":"tampered"'))
    await expect(publishRelease('pub-c', { ...options, dir: releaseDirOf('pub-c') })).rejects.toThrow(/does not match its manifest/)
    expect(readPointer()?.release).toBe('pub-b')
    expect((await streetIndex().stats()).releases).not.toContain('pub-c')
  })

  it('refuses a release that fails the canary and drops what it loaded', async () => {
    const strict = join(root, 'golden-strict')
    mkdirSync(strict, { recursive: true })
    writeFileSync(join(strict, 'de.jsonl'), `${JSON.stringify({ q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectText: 'Nowhere Lane 99' })}\n`)
    const failed = publishRelease('pub-d', { goldenDir: strict, dir: releaseDirOf('pub-d') })
    await expect(failed).rejects.toBeInstanceOf(PublishError)
    await expect(failed).rejects.toThrow(/failed the canary, nothing was switched/)
    expect(readPointer()?.release).toBe('pub-b')
    expect(activeRelease()?.id).toBe('pub-b')
    expect((await streetIndex().stats()).releases).not.toContain('pub-d')
    // The engine holds two releases, the live one and the one loading: pub-a,
    // kept for rollback, made room for pub-d before it loaded.
    expect((await streetIndex().stats()).releases).not.toContain('pub-a')
  })

  it('refuses a release that would fail the status probes it goes live under (#68)', async () => {
    const monitoring = config.mapshq.monitoring as { queries: Record<string, Array<{ q: string, countries?: string[], expectText?: string }>> }
    const saved = monitoring.queries
    // The golden rows pass; the probe StatusHQ would ask right after the switch does not.
    monitoring.queries = { eu: [{ q: 'nowhere lane 99 berlin', countries: ['DE'], expectText: 'Nowhere Lane 99' }], na: [{ q: '350 5th ave new york', countries: ['US'], expectText: '350 5th Avenue' }] }
    try {
      const failed = publishRelease('pub-d', { ...options, dir: releaseDirOf('pub-d') })
      await expect(failed).rejects.toThrow(/failed the canary, nothing was switched: .*Nowhere Lane 99/)
      expect(readPointer()?.release).toBe('pub-b')
      expect((await streetIndex().stats()).releases).not.toContain('pub-d')
    }
    finally {
      monitoring.queries = saved
    }
  })

  it('rolls back to the replaced release, loading it again if a later load made room, then prunes past the grace', async () => {
    const back = await rollbackRelease(options)
    expect(back).toMatchObject({ release: 'pub-a', previous: 'pub-b', load: 'imported', confirmed: true })
    expect(activeRelease()?.id).toBe('pub-a')
    expect(readPointer()?.previous?.release).toBe('pub-b')

    // Within the grace the replaced release stays; after it, it is dropped.
    expect(await pruneEngineReleases(new Date())).toEqual([])
    const later = new Date(Date.now() + (Number(config.mapshq.release.keepPreviousHours) + 1) * 3_600_000)
    expect(await pruneEngineReleases(later)).toEqual(['pub-b'])
    expect((await streetIndex().stats()).releases).toContain('pub-a')
  }, 30_000)

  it('goes back to a release that has served, though it misses queries pinned since (#239)', async () => {
    const newer = join(root, 'golden-newer')
    mkdirSync(newer, { recursive: true })
    writeFileSync(join(newer, 'de.jsonl'), `${[
      { q: 'hauptstraße 12 berlin', class: 'clean', country: 'DE', expectText: 'Hauptstraße 12', pinned: true },
      { q: 'hauptstraße 12 berlin mitte', class: 'clean', country: 'DE', expectText: 'Nowhere Lane 99', pinned: true },
    ].map(row => JSON.stringify(row)).join('\n')}\n`)
    // The live release, published again after the queries grew.
    const again = await publishRelease('pub-a', { goldenDir: newer, dir: releaseDirOf('pub-a') })
    expect(again).toMatchObject({ release: 'pub-a', canary: { ok: false, answered: true } })
    // One that never served is still refused.
    await expect(publishRelease('pub-d', { goldenDir: newer, dir: releaseDirOf('pub-d') })).rejects.toThrow(/failed the canary/)
    // Unless this machine is told it did, as the benchmark tells a rented one.
    await recordServedBefore('pub-d')
    expect(await prepareRelease('pub-d', { goldenDir: newer, dir: releaseDirOf('pub-d') })).toMatchObject({ release: 'pub-d', canary: { ok: false, answered: true } })
    await streetIndex().drop('pub-d')
    await db.deleteFrom('index_builds').where('release', '=', 'pub-d').execute()
    expect(readPointer()?.release).toBe('pub-a')
  }, 30_000)

  it('rolls back from the admin area through the same swap, filed on the build it left (#126)', async () => {
    const staff = await User.create({ name: 'ops', email: 'ops@mapshq.org', password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(staff.id)).execute()
    const left = await db.selectFrom('index_builds').select('id').where('release', '=', 'pub-a').executeTakeFirst() as { id: number }

    // The admin action canaries with the repository's golden files, which the
    // sample release does not answer; with no rows it checks that the release answers.
    const release = config.mapshq.release as { canaryRows: number }
    const rowsBefore = release.canaryRows
    release.canaryRows = 0
    try {
      const res = await actingAs(staff).post('/api/admin/release/rollback', { reason: 'pub-a misplaces Berlin house numbers' })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ release: 'pub-b', previous: 'pub-a' })
      expect(activeRelease()?.id).toBe('pub-b')
      expect(readPointer()?.release).toBe('pub-b')
      // The admin panel's live release is the one the API reports.
      const live = await liveRelease()
      expect(live).toMatchObject({ release: 'pub-b', serving: null })
      const health = await http.get('/api/health/data')
      expect((await health.json() as { release: string }).release).toBe(live.release!)

      // Who rolled back and why is on the page of the build that was rolled back.
      const detail = await buildDetail(Number(left.id))
      expect(detail?.status).toBe('rolled_back')
      expect(detail?.actions).toContainEqual(expect.objectContaining({ type: 'support.release_rolled_back', reason: 'pub-a misplaces Berlin house numbers', by: Number(staff.id), description: 'Rolled back live release from pub-a to pub-b' }))
    }
    finally {
      release.canaryRows = rowsBefore
      // Back to pub-a, where the tests below start.
      if (readPointer()?.release === 'pub-b')
        await rollbackRelease(options)
    }
    expect(activeRelease()?.id).toBe('pub-a')
  }, 30_000)

  it('has nothing to roll back to without a previous release', async () => {
    writeFileSync(config.mapshq.release.pointer, JSON.stringify({ release: 'pub-a', dir: releaseDirOf('pub-a'), activatedAt: new Date().toISOString() }))
    await expect(rollbackRelease(options)).rejects.toThrow(/no previous release/)
  })

  it('fetches every file its manifest lists from the bucket, the gate and coverage reports included', async () => {
    const artifacts = config.mapshq.artifacts as { bucket: string }
    const savedBucket = artifacts.bucket
    Storage.configure(ARTIFACT_DISK, { driver: 'local', root: join(root, 'bucket'), visibility: 'private' })
    artifacts.bucket = 'releases-test'
    try {
      // A release as the builder uploads it: its gate and coverage reports are in the manifest.
      const built = await makeRelease('pub-e')
      writeFileSync(join(built, 'gate.json'), '{"passed":true}\n')
      writeFileSync(join(built, 'gate.md'), '# Release gate: pub-e passed\n')
      writeFileSync(join(built, 'coverage.json'), '{"countries":[]}\n')
      const manifest = await buildManifest(built, { release: 'pub-e', countries: { DE: { addressPoints: 2, interpolated: 0, streets: 1, places: 0, postcodes: 0 } }, sources: [], commit: null })
      expect(manifest.files.map(f => f.kind)).toEqual(expect.arrayContaining(['gate', 'coverage']))
      writeManifest(built, manifest)
      await uploadRelease(built, manifest)

      // The serving host has none of it on disk.
      const dir = join(root, 'fetched', 'pub-e')
      const result = await publishRelease('pub-e', { ...options, dir })
      expect(result).toMatchObject({ release: 'pub-e', load: 'imported', confirmed: true })
      for (const file of ['gate.json', 'gate.md', 'coverage.json'])
        expect(existsSync(join(dir, file))).toBe(true)

      // A directory an earlier fetch left incomplete is completed, not refused.
      rmSync(join(dir, 'gate.md'))
      await expect(publishRelease('pub-e', { ...options, dir })).resolves.toMatchObject({ release: 'pub-e', load: 'reused' })
      expect(existsSync(join(dir, 'gate.md'))).toBe(true)
    }
    finally {
      artifacts.bucket = savedBucket
      Storage.reset()
    }
  }, 30_000)

  it('keeps only the live release on disk beside the one it fetches, and nothing it does not manage', async () => {
    const artifacts = config.mapshq.artifacts as { path: string }
    const savedPath = artifacts.path
    const managed = join(root, 'managed')
    mkdirSync(managed, { recursive: true })
    artifacts.path = managed
    try {
      // Live: pub-f, published from the managed directory.
      await makeRelease('pub-f')
      cpSync(releaseDirOf('pub-f'), join(managed, 'pub-f'), { recursive: true })
      await publishRelease('pub-f', options)
      // An older release still on disk, a new one to publish, and things that are not releases.
      for (const id of ['pub-g', 'pub-h']) {
        await makeRelease(id)
        cpSync(releaseDirOf(id), join(managed, id), { recursive: true })
      }
      mkdirSync(join(managed, 'notes'))
      writeFileSync(join(managed, 'README'), 'not a release\n')

      const result = await publishRelease('pub-h', options)
      expect(result).toMatchObject({ release: 'pub-h', previous: 'pub-f', confirmed: true })
      // The release it replaced stays for rollback; the older one is gone.
      expect(['pub-f', 'pub-g', 'pub-h'].map(id => existsSync(join(managed, id)))).toEqual([true, false, true])
      expect(existsSync(join(managed, 'notes')) && existsSync(join(managed, 'README'))).toBe(true)
      // A directory given by hand is never pruned around: pub-a..pub-e sit beside it in the test root.
      expect(existsSync(releaseDirOf('pub-a'))).toBe(true)
      expect(pruneReleaseDirs(['x'], join(root, 'absent'))).toEqual([])
    }
    finally {
      artifacts.path = savedPath
    }
  }, 60_000)

  it('records a release built elsewhere on this host before the switch: its build and coverage per country', async () => {
    // As the builder machine leaves it: counts in the manifest, level and round trip in coverage.json, no rows here.
    const dir = await makeRelease('pub-j')
    const roundTrip = { country: 'DE', level: 'rooftop', kind: 'address', sampled: 2, variants: { full: { queries: 2, top1: 1, top5: 1 } }, passed: true }
    writeFileSync(join(dir, 'coverage.json'), `${JSON.stringify({ $schema: '/api/coverage-qa.schema.json', version: 1, release: 'pub-j', at: '2026-12-13T00:00:00.000Z', sample: { count: 2, seed: 1 }, countries: [{ code: 'DE', name: 'Germany', level: 'rooftop', counts: { addressPoints: 2, streets: 1, places: 0, postcodes: 0 }, roundTrip, trend: [], regions: [{ code: 'DE-BY', name: 'Bayern', addresses: 0, homes: 6_590_000, ratio: 0 }] }], flagged: [] })}\n`)
    writeFileSync(join(dir, 'gate.json'), '{"passed":true}\n')
    writeManifest(dir, await buildManifest(dir, { release: 'pub-j', countries: { DE: { addressPoints: 2, interpolated: 0, streets: 1, places: 0, postcodes: 0 } }, sources: [], commit: null }))
    const buildOf = async () => await db.selectFrom('index_builds').select(['id', 'status', 'gate']).where('release', '=', 'pub-j').executeTakeFirst() as { id: number, status: string, gate: unknown } | undefined
    expect(await buildOf()).toBeUndefined()

    await publishRelease('pub-j', { ...options, dir })
    const build = (await buildOf())!
    expect(build.status).toBe('published')
    expect(JSON.stringify(build.gate)).toContain('passed')
    const coverage = async () => await db.selectFrom('country_coverages').select(['country', 'level', 'address_points', 'streets', 'round_trip', 'regions']).where('index_build_id', '=', build.id).execute() as Array<{ country: string, level: string, address_points: number, streets: number, round_trip: unknown, regions: unknown }>
    const rows = await coverage()
    expect(rows.map(r => [r.country, r.level, Number(r.address_points), Number(r.streets)])).toEqual([['DE', 'rooftop', 2, 1]])
    expect(JSON.stringify(rows[0]!.round_trip)).toContain('top1')

    expect(JSON.stringify(rows[0]!.regions)).toContain('DE-BY')

    // Publishing it again records nothing twice.
    await publishRelease('pub-j', { ...options, dir })
    expect(await coverage()).toHaveLength(1)
  }, 60_000)

  it('adopts the release\'s shipped SQLite file on a host whose engine is sqlite, instead of importing (#224)', async () => {
    const mapshq = config.mapshq as { engine: string, sqlite: { dir: string } }
    const saved = { engine: mapshq.engine, dir: mapshq.sqlite.dir }
    mapshq.engine = 'sqlite'
    mapshq.sqlite.dir = join(root, 'tier1')
    try {
      const dir = await makeRelease('pub-k')
      const shipped = await buildTier1File(dir, 'pub-k', streamStreetDocuments(dir))
      writeManifest(dir, await buildManifest(dir, { release: 'pub-k', countries: { DE: { addressPoints: 2, interpolated: 0, streets: shipped.imported, places: 0, postcodes: 0 } }, sources: [], commit: null }))
      expect(readManifest(dir).files.map(f => f.kind)).toContain('tier1')

      const result = await publishRelease('pub-k', { ...options, dir, confirm: false })
      expect(result).toMatchObject({ release: 'pub-k', load: 'adopted', documents: shipped.imported, canary: { rows: 1, ok: true } })
      expect(existsSync(join(mapshq.sqlite.dir, tier1FileName('pub-k')))).toBe(true)
      expect(readPointer()?.release).toBe('pub-k')
      // Published again, the engine already holds it.
      expect(await publishRelease('pub-k', { ...options, dir, confirm: false })).toMatchObject({ load: 'reused' })
    }
    finally {
      mapshq.engine = saved.engine
      mapshq.sqlite.dir = saved.dir
      await closeRuntime()
    }
  }, 60_000)

  it('swaps and rolls back between shipped SQLite files without importing, then prunes the replaced file past the grace (#41, #224)', async () => {
    const mapshq = config.mapshq as { engine: string, sqlite: { dir: string } }
    const saved = { engine: mapshq.engine, dir: mapshq.sqlite.dir }
    mapshq.engine = 'sqlite'
    // The process builds its engine once per engine name, so this shares the directory the test above used.
    mapshq.sqlite.dir = join(root, 'tier1')
    await closeRuntime()
    try {
      const ship = async (id: string) => {
        const dir = await makeRelease(id)
        const shipped = await buildTier1File(dir, id, streamStreetDocuments(dir))
        writeManifest(dir, await buildManifest(dir, { release: id, countries: { DE: { addressPoints: 2, interpolated: 0, streets: shipped.imported, places: 0, postcodes: 0 } }, sources: [], commit: null }))
        return dir
      }
      const first = await ship('pub-m')
      const second = await ship('pub-n')

      expect(await publishRelease('pub-m', { ...options, dir: first, confirm: false })).toMatchObject({ load: 'adopted' })
      expect(await publishRelease('pub-n', { ...options, dir: second, confirm: false })).toMatchObject({ release: 'pub-n', previous: 'pub-m', load: 'adopted', canary: { ok: true } })
      // Both files are held: the live one, and the one it replaced for rollback.
      expect((await streetIndex().stats()).releases).toEqual(expect.arrayContaining(['pub-m', 'pub-n']))

      const back = await rollbackRelease({ ...options, confirm: false })
      expect(back).toMatchObject({ release: 'pub-m', previous: 'pub-n', load: 'reused' })
      expect(activeRelease()?.id).toBe('pub-m')
      expect(existsSync(join(mapshq.sqlite.dir, tier1FileName('pub-m')))).toBe(true)

      const later = new Date(Date.now() + (Number(config.mapshq.release.keepPreviousHours) + 1) * 3_600_000)
      expect(await pruneEngineReleases(later)).toEqual(['pub-n'])
      expect((await streetIndex().stats()).releases).not.toContain('pub-n')
      expect(existsSync(join(mapshq.sqlite.dir, tier1FileName('pub-n')))).toBe(false)
    }
    finally {
      mapshq.engine = saved.engine
      mapshq.sqlite.dir = saved.dir
      await closeRuntime()
    }
  }, 60_000)

  it('warms a just-imported release before its canary judges it at the API deadline', async () => {
    // A cold engine answers what it found within the cutoff: nothing, the
    // first time a query reaches it with only the API's deadline to spend.
    const seen = new Set<string>()
    const search = MemoryStreetIndex.prototype.search
    const spy = spyOn(MemoryStreetIndex.prototype, 'search').mockImplementation(async function (this: MemoryStreetIndex, hypotheses, opts = {}) {
      const key = JSON.stringify(hypotheses.map(h => h.text))
      const first = !seen.has(key)
      seen.add(key)
      if (first && (opts.cutoffMs ?? Infinity) < 1000)
        return hypotheses.map(() => [])
      return search.call(this, hypotheses, opts)
    })
    try {
      await makeRelease('pub-i')
      const result = await publishRelease('pub-i', { ...options, dir: releaseDirOf('pub-i') })
      expect(result).toMatchObject({ release: 'pub-i', canary: { rows: 1, ok: true } })
    }
    finally {
      spy.mockRestore()
    }
  }, 60_000)
})
