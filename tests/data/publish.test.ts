import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { Storage } from '@stacksjs/storage'
import { refreshDatabase } from '@stacksjs/testing/database'
import { MANIFEST_FILE_KINDS } from '../../app/Data/ArtifactKinds'
import { ARTIFACT_DISK, fetchRelease, publishLatest, readLatest, readRemoteManifest } from '../../app/Data/Artifacts'
import { shardOf } from '../../app/Data/Clustering'
import { readManifest } from '../../app/Data/Manifest'
import { buildableCountries } from '../../app/Data/Orchestration'
import { canonicalStreet } from '../../app/Search/CountryProfile'
import { profileFor } from '../../app/Search/profiles'
import { buildAddressStore } from '../../app/Search/tier2/build'
import { fromDegrees } from '../../app/Search/tier2/codec'
import { countriesLeftOut, gateAndPublish } from '../../app/Data/Publish'
import BuildArtifact from '../../app/Models/BuildArtifact'
import CountryCoverage from '../../app/Models/CountryCoverage'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'

const root = mkdtempSync(join(tmpdir(), 'mapshq-publish-'))
const bucket = join(root, 'bucket')
const artifacts = config.mapshq.artifacts as { bucket: string }
const savedBucket = artifacts.bucket

beforeAll(async () => {
  await refreshDatabase()
  mkdirSync(bucket, { recursive: true })
  Storage.configure(ARTIFACT_DISK, { driver: 'local', root: bucket, visibility: 'private' })
  artifacts.bucket = 'releases-test'
})
afterAll(() => {
  artifacts.bucket = savedBucket
  Storage.reset()
  rmSync(root, { recursive: true, force: true })
})

/**
 * An assembled release and its build, at `emitting` as the cluster step
 * leaves it. Its documents are placeholders, so the relevance checks
 * (golden queries, coverage round trip) are left to `searchable`.
 */
async function assembled(release: string, addressPoints: number, country = 'LU') {
  const dir = join(root, release)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `streets-${shardOf('LU')}.jsonl`), '{"id":"1"}\n{"id":"2"}\n')
  await buildAddressStore([{ id: 6871826377820123061n, addresses: [{ houseNumber: '10', placement: 'rooftop', latE6: fromDegrees(49.6117), lngE6: fromDegrees(6.13), postcode: 'L-1660', source: 'overture-lu' }] }], { outDir: dir, shard: 'lu', release, verify: true })
  writeFileSync(join(dir, 'addr-lu.manifest.json'), JSON.stringify({ addresses: addressPoints }))
  const build = await IndexBuild.create({ release, status: 'emitting', startedAt: new Date().toISOString() })
  await CountryCoverage.create({ index_build_id: build.id, country, addressPoints, interpolated: 0, streets: 2, places: 0, postcodes: 0, level: 'rooftop', sources: JSON.stringify(['overture-lu']) })
  return { dir, build }
}

describe('gate and publish (#39, #40)', () => {
  it('publishes a passing release: manifest with the gate report, upload, artifacts, latest.json', async () => {
    const { dir, build } = await assembled('2026-11-01.0', 1_000)
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false, coverage: false })
    expect(report.passed).toBe(true)
    expect(uploaded).toBe(true)

    const fresh = IndexBuild.find(build.id as number)!
    expect(fresh.status).toBe('uploaded')
    expect(JSON.parse(String(fresh.gate)).passed).toBe(true)
    const manifest = readManifest(dir)
    expect(manifest.files.map(f => f.path)).toEqual(['addr-lu.manifest.json', 'addr-lu.sqlite', 'gate.json', 'gate.md', `streets-${shardOf('LU')}.jsonl`])
    expect(manifest.countries.LU!.addressPoints).toBe(1_000)
    const rows = BuildArtifact.where('index_build_id', build.id).get()
    expect(rows.map(r => r.kind).sort()).toEqual(['addr', 'addr_manifest', 'gate', 'gate', 'streets'])
    expect(rows.every(r => String(r.path).startsWith(`${config.mapshq.artifacts.prefix}/2026-11-01.0/`))).toBe(true)
    expect((await readLatest())?.release).toBe('2026-11-01.0')
  })

  it('blocks a release that lost addresses: build failed with the reason, nothing uploaded, latest.json unchanged', async () => {
    const { dir, build } = await assembled('2026-12-01.0', 900)
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false, coverage: false })
    expect(report.passed).toBe(false)
    expect(report.previous).toBe('2026-11-01.0')
    expect(uploaded).toBe(false)
    const fresh = IndexBuild.find(build.id as number)!
    expect(fresh.status).toBe('failed')
    expect(String(fresh.error)).toContain('Luxembourg (LU) lost 10.0% of its address points')
    expect(readFileSync(join(dir, 'gate.md'), 'utf8')).toContain('## What failed')
    expect(existsSync(join(bucket, config.mapshq.artifacts.prefix, '2026-12-01.0'))).toBe(false)
    expect((await readLatest())?.release).toBe('2026-11-01.0')

    // Kept apart to look at, whole and with its gate report, where nothing publishes from.
    const copy = join(root, 'refused-copy')
    const { fetched } = await fetchRelease('2026-12-01.0', copy, MANIFEST_FILE_KINDS, undefined, 'refused')
    expect(fetched).toContain('gate.md')
    expect(readFileSync(join(copy, 'addr-lu.sqlite'))).toEqual(readFileSync(join(dir, 'addr-lu.sqlite')))
    expect(await readRemoteManifest('2026-12-01.0')).toBeNull()
    await expect(publishLatest(readManifest(copy), { passed: true, at: report.at })).rejects.toThrow('is not uploaded')
  })

  it('keeps the release of a build that breaks after it was assembled', async () => {
    const { dir, build } = await assembled('2026-12-02.0', 1_000)
    // No search can be loaded from its placeholder documents, so the coverage round trip throws.
    await expect(gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false })).rejects.toThrow()
    expect(IndexBuild.find(build.id as number)!.status).toBe('failed')
    expect((await readRemoteManifest('2026-12-02.0', 'refused'))?.release).toBe('2026-12-02.0')
    expect(await readRemoteManifest('2026-12-02.0')).toBeNull()
  })

  it('publishes the same release when accepted with a reason, and keeps the reason everywhere', async () => {
    const build = IndexBuild.where('release', '2026-12-01.0').first()!
    const dir = join(root, '2026-12-01.0')
    const reason = 'Luxembourg retired 100 duplicate addresses'
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false, coverage: false, override: reason })
    expect(report.override).toEqual({ reason })
    expect(uploaded).toBe(true)
    expect(IndexBuild.find(build.id as number)!.status).toBe('uploaded')
    const latest = await readLatest()
    expect(latest).toMatchObject({ release: '2026-12-01.0', gate: { passed: false, override: { reason } } })
  })

  it('never publishes a trial of some countries, however good it is', async () => {
    const source = await DataSource.create({ slug: 'overture-lu', name: 'Overture addresses: Luxembourg', country: 'LU', provider: 'overture', tier: 'address', licenseSpdx: 'CC0-1.0', attributionText: 'ACT', status: 'approved' })
    const { dir, build } = await assembled('2026-12-03.0', 1_000, 'BE')
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: [], golden: false, coverage: false })
    expect(report.passed).toBe(true)
    expect(uploaded).toBe(false)
    expect(String(IndexBuild.find(build.id as number)!.error)).toBe('2026-12-03.0 passed the gate and is not published: it is a trial without Luxembourg (LU), which 2026-12-01.0 has')
    expect((await readLatest())?.release).toBe('2026-12-01.0')
    expect((await readRemoteManifest('2026-12-03.0', 'refused'))?.release).toBe('2026-12-03.0')

    // Without a source it could not be built again, so a full build without it may go out.
    await source.update({ status: 'blocked' })
    expect(buildableCountries(['LU'])).toEqual([])

    const some = { addressPoints: 1, interpolated: 0, streets: 1, places: 1, postcodes: 1 }
    const placesOnly = { ...some, addressPoints: 0, streets: 0 }
    expect(countriesLeftOut({ FR: some, LU: placesOnly }, { FR: some, LU: some, HU: placesOnly, XX: some }, ['FR', 'LU', 'HU'])).toEqual(['LU'])
    expect(countriesLeftOut({ FR: some }, null, ['FR', 'LU'])).toEqual([])
  })

  it('runs the coverage round trip on a searchable release: coverage.json in the manifest and the bucket, figures on the coverage row', async () => {
    const release = '2027-01-01.0'
    const dir = join(root, release)
    mkdirSync(dir, { recursive: true })
    const { name, alt } = canonicalStreet('Grand-Rue', profileFor('LU')!)
    writeFileSync(join(dir, `streets-${shardOf('LU')}.jsonl`), `${JSON.stringify({
      id: '7001', name, name_alt: alt, locality: ['luxembourg'], region: [], postcodes: ['l1660'], country: 'LU', location: [49.6117, 6.13], bbox: [6.13, 49.6117, 6.13, 49.6117],
      importance: 1000, n_addr: 2, d_street: 'Grand-Rue', d_locality: 'Luxembourg', d_region: '', d_postcode: 'L-1660', source: 'overture-lu',
    })}\n`)
    await buildAddressStore([{ id: 7001n, addresses: ['10', '12'].map((houseNumber, i) => ({ houseNumber, placement: 'rooftop' as const, latE6: fromDegrees(49.6117 + i * 0.0001), lngE6: fromDegrees(6.13), postcode: 'L-1660', source: 'overture-lu' })) }], { outDir: dir, shard: 'lu', verify: true })
    const build = await IndexBuild.create({ release, status: 'emitting', startedAt: new Date().toISOString() })
    await CountryCoverage.create({ index_build_id: build.id, country: 'LU', addressPoints: 900, interpolated: 0, streets: 2, places: 0, postcodes: 0, level: 'rooftop', sources: JSON.stringify(['overture-lu']) })

    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false })
    expect(report.failures).toEqual([])
    expect(uploaded).toBe(true)
    const lu = report.coverage!.countries[0]!
    expect(lu).toMatchObject({ code: 'LU', level: 'rooftop', roundTrip: { sampled: 1, passed: true, levelVerified: true } })
    expect(report.coverage!.flagged).toEqual([])
    expect(readManifest(dir).files.find(f => f.path === 'coverage.json')).toMatchObject({ kind: 'coverage', shard: 'all' })
    expect(existsSync(join(bucket, config.mapshq.artifacts.prefix, release, 'coverage.json'))).toBe(true)
    expect(BuildArtifact.where('index_build_id', build.id).where('kind', 'coverage').first()).toBeTruthy()
    const row = CountryCoverage.where('index_build_id', build.id).where('country', 'LU').first()!
    expect(JSON.parse(String(row.roundTrip))).toMatchObject({ sampled: 1, variants: { full: { top1: 1, top5: 1 } } })
    expect(readFileSync(join(dir, 'gate.md'), 'utf8')).toContain('## Coverage round trip')
  })
})
