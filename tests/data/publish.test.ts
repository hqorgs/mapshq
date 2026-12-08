import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { Storage } from '@stacksjs/storage'
import { refreshDatabase } from '@stacksjs/testing/database'
import { ARTIFACT_DISK, readLatest } from '../../app/Data/Artifacts'
import { shardOf } from '../../app/Data/Clustering'
import { readManifest } from '../../app/Data/Manifest'
import { gateAndPublish } from '../../app/Data/Publish'
import BuildArtifact from '../../app/Models/BuildArtifact'
import CountryCoverage from '../../app/Models/CountryCoverage'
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

/** An assembled release and its build, at `emitting` as the cluster step leaves it. */
async function assembled(release: string, addressPoints: number) {
  const dir = join(root, release)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `streets-${shardOf('LU')}.jsonl`), '{"id":"1"}\n{"id":"2"}\n')
  writeFileSync(join(dir, 'addr-lu.sqlite'), `tier 2 of ${release}`)
  writeFileSync(join(dir, 'addr-lu.manifest.json'), JSON.stringify({ addresses: addressPoints }))
  const build = await IndexBuild.create({ release, status: 'emitting', startedAt: new Date().toISOString() })
  await CountryCoverage.create({ index_build_id: build.id, country: 'LU', addressPoints, interpolated: 0, streets: 2, places: 0, postcodes: 0, level: 'rooftop', sources: JSON.stringify(['overture-lu']) })
  return { dir, build }
}

describe('gate and publish (#39, #40)', () => {
  it('publishes a passing release: manifest with the gate report, upload, artifacts, latest.json', async () => {
    const { dir, build } = await assembled('2026-11-01.0', 1_000)
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false })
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
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false })
    expect(report.passed).toBe(false)
    expect(report.previous).toBe('2026-11-01.0')
    expect(uploaded).toBe(false)
    const fresh = IndexBuild.find(build.id as number)!
    expect(fresh.status).toBe('failed')
    expect(String(fresh.error)).toContain('Luxembourg (LU) lost 10.0% of its address points')
    expect(readFileSync(join(dir, 'gate.md'), 'utf8')).toContain('## What failed')
    expect(existsSync(join(bucket, config.mapshq.artifacts.prefix, '2026-12-01.0'))).toBe(false)
    expect((await readLatest())?.release).toBe('2026-11-01.0')
  })

  it('publishes the same release when accepted with a reason, and keeps the reason everywhere', async () => {
    const build = IndexBuild.where('release', '2026-12-01.0').first()!
    const dir = join(root, '2026-12-01.0')
    const reason = 'Luxembourg retired 100 duplicate addresses'
    const { report, uploaded } = await gateAndPublish(build.id as number, { dir, countries: ['LU'], golden: false, override: reason })
    expect(report.override).toEqual({ reason })
    expect(uploaded).toBe(true)
    expect(IndexBuild.find(build.id as number)!.status).toBe('uploaded')
    const latest = await readLatest()
    expect(latest).toMatchObject({ release: '2026-12-01.0', gate: { passed: false, override: { reason } } })
  })
})
