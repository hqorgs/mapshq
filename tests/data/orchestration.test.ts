import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { startBuild } from '../../app/Commands/MapsBuild'
import { alreadyPassed } from '../../app/Data/BuildState'
import { markStep, parseSteps } from '../../app/Data/BuildProgress'
import { duckdbExec } from '../../app/Data/duckdb'
import { readManifest } from '../../app/Data/Manifest'
import { BuildRefused, buildableCountries, countryDone, parseCountries, pendingCountries, unfinishedSummary } from '../../app/Data/Orchestration'
import { stagedFile } from '../../app/Data/Staging'
import { OVERTURE_DATASETS } from '../../app/Data/sources/overture'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'

// Two countries through every step, twice, with DuckDB processes for each.
setDefaultTimeout(240_000)

const root = mkdtempSync(join(tmpdir(), 'mapshq-orchestration-'))
const input = join(root, 'overture.parquet')
const saved = { dir: config.mapshq.build.dir, artifacts: config.mapshq.artifacts.path, bucket: config.mapshq.artifacts.bucket }
const datasets = OVERTURE_DATASETS as Record<string, Array<{ pattern: string, slug: string }>>
const FULL_STEPS = { staging: 'done', conflating: 'done', clustering: 'done', postcodes: 'done', addresses: 'done' }
const WITHOUT = ['places', 'pois', 'timezones', 'boundaries', 'shapes'] as const

/** An Overture-shaped row: one address point. */
function row(id: string, country: string, dataset: string, street: string, number: string, postcode: string, city: string, lon: number, lat: number): string {
  return `('${id}', '${country}', '${street}', '${number}', NULL::VARCHAR, '${postcode}', NULL::VARCHAR, [{'value': '${city}'}], [{'property': '', 'dataset': '${dataset}'}], {'xmin': ${lon}, 'xmax': ${lon}, 'ymin': ${lat}, 'ymax': ${lat}})`
}

beforeAll(async () => {
  await refreshDatabase()
  config.mapshq.build.dir = join(root, 'builds')
  config.mapshq.artifacts.path = join(root, 'artifacts')
  ;(config.mapshq.artifacts as { bucket: string }).bucket = ''
  const rows = [
    row('f1', 'FR', 'fr/75/statewide', 'Rue de la Paix', '1', '75002', 'Paris', 2.3315, 48.869),
    row('f2', 'FR', 'fr/75/statewide', 'Rue de la Paix', '3', '75002', 'Paris', 2.3317, 48.8691),
    row('f3', 'FR', 'fr/75/statewide', 'Rue de la Paix', '5', '75002', 'Paris', 2.3319, 48.8692),
    row('f4', 'FR', 'fr/75/statewide', "Avenue de l''Opéra", '2', '75001', 'Paris', 2.3335, 48.8655),
    row('f5', 'FR', 'fr/75/statewide', "Avenue de l''Opéra", '4', '75001', 'Paris', 2.3333, 48.8658),
    row('l1', 'LU', 'lu/statewide', 'Grand-Rue', '10', 'L-1660', 'Luxembourg', 6.1300, 49.6117),
    row('l2', 'LU', 'lu/statewide', 'Grand-Rue', '12', 'L-1660', 'Luxembourg', 6.1302, 49.6118),
    row('l3', 'LU', 'lu/statewide', 'Rue du Fossé', '3', 'L-1536', 'Luxembourg', 6.1295, 49.6112),
  ]
  await duckdbExec(`COPY (
  SELECT * FROM (VALUES ${rows.join(',\n    ')}) v(id, country, street, number, unit, postcode, postal_city, address_levels, sources, bbox)
) TO '${input}' (FORMAT parquet, KV_METADATA {schema_versions: '{"overture-schema-system": "2.0.0"}'})`)
  await DataSource.create({ slug: 'overture-fr', name: 'Overture addresses: France', country: 'FR', provider: 'overture', tier: 'address', status: 'conditional' })
  await DataSource.create({ slug: 'overture-lu', name: 'Overture addresses: Luxembourg', country: 'LU', provider: 'overture', tier: 'address', status: 'approved' })
  await DataSource.create({ slug: 'overture-pt', name: 'Overture addresses: Portugal', country: 'PT', provider: 'overture', tier: 'address', status: 'blocked' })
})

afterAll(() => {
  config.mapshq.build.dir = saved.dir
  config.mapshq.artifacts.path = saved.artifacts
  ;(config.mapshq.artifacts as { bucket: string }).bucket = saved.bucket
  delete datasets.LU
  rmSync(root, { recursive: true, force: true })
})

describe('orchestration helpers (#37)', () => {
  it('knows which countries are done and says where the others stopped', () => {
    const steps = { FR: FULL_STEPS, LU: { staging: 'failed' }, DE: { staging: 'done', conflating: 'running' } } as const
    expect(countryDone(steps, 'FR')).toBe(true)
    expect(pendingCountries(steps, ['FR', 'LU', 'DE', 'AT'])).toEqual(['LU', 'DE', 'AT'])
    expect(unfinishedSummary(steps, ['FR', 'LU', 'DE', 'AT'])).toEqual(['LU at staging (failed)', 'DE at conflating (running)', 'AT at staging (not started)'])
  })

  it('parses country lists and refuses codes that are not alpha-2', () => {
    expect(parseCountries(' fr, LU,fr ')).toEqual(['FR', 'LU'])
    expect(() => parseCountries('FR,FRA')).toThrow(BuildRefused)
  })

  it('never moves a build back among the working statuses, and never past them silently', () => {
    expect(alreadyPassed('clustering', 'staging')).toBe(true)
    expect(alreadyPassed('staging', 'clustering')).toBe(false)
    expect(alreadyPassed('gating', 'staging')).toBe(false)
    expect(alreadyPassed('failed', 'staging')).toBe(false)
  })

  it('lists the countries that have an approved or conditional address source', () => {
    expect(buildableCountries(['FR', 'LU', 'PT', 'DE'])).toEqual(['FR', 'LU'])
  })

  it('keeps every step when countries record them at the same time', async () => {
    const build = await IndexBuild.create({ release: 'test-steps-race' })
    const countries = ['AT', 'BE', 'CH', 'CZ', 'DE', 'DK', 'ES', 'FI']
    await Promise.all(countries.flatMap(c => ['staging', 'conflating'].map(step => markStep(build, c, step, 'done'))))
    const steps = parseSteps(IndexBuild.find(build.id as number)!.steps)
    for (const c of countries) expect(steps[c]).toEqual({ staging: 'done', conflating: 'done' })
  })
})

describe('maps:build (#37)', () => {
  it('refuses a build with a blocked source before any work', async () => {
    const error = await startBuild({ release: 'test-blocked', countries: ['FR', 'PT'] }).catch(e => e)
    expect(error).toBeInstanceOf(BuildRefused)
    expect(error.message).toContain('PT: no approved or conditional address source (overture-pt is blocked)')
    expect(IndexBuild.where('release', 'test-blocked').first()).toBeUndefined()
    expect(existsSync(join(root, 'builds', 'test-blocked'))).toBe(false)
  })

  it('leaves the build failed when a country fails, keeps the others, and resumes only the rest', async () => {
    const release = 'test-orchestrated'
    const options = { release, countries: ['FR', 'LU'], without: WITHOUT, gate: { golden: false, upload: false }, inputs: { 'overture-addresses': input } }

    // LU's Overture dataset has no licence rule yet, so staging LU stops; FR goes on.
    const first = await startBuild(options)
    expect(first.dispatched).toEqual(['FR', 'LU'])
    let build = IndexBuild.find(first.buildId)!
    expect(build.status).toBe('failed')
    expect(String(build.error)).toContain('1 of 2 countries did not finish: LU at staging (failed)')
    expect(String(build.error)).toContain('lu/statewide')
    const steps = parseSteps(build.steps)
    expect(steps.FR).toEqual(FULL_STEPS)
    expect(steps.LU).toEqual({ staging: 'failed' })
    const pinned = await db.selectFrom('index_build_source_releases').select('source_release_id').where('index_build_id', '=', first.buildId).execute()
    expect(pinned).toHaveLength(2)

    // Rerunning without --resume is refused; a release id names one build.
    expect(startBuild(options)).rejects.toThrow('pass --resume')

    // The rule lands; --resume builds LU alone and FR's outputs are not touched.
    datasets.LU = [{ pattern: 'lu/*', slug: 'overture-lu' }]
    const work = join(root, 'builds', release)
    const frStaged = statSync(stagedFile(work, 'FR', 'overture-addresses')).mtimeMs
    const second = await startBuild({ ...options, resume: true })
    expect(second.dispatched).toEqual(['LU'])
    expect(statSync(stagedFile(work, 'FR', 'overture-addresses')).mtimeMs).toBe(frStaged)

    build = IndexBuild.find(first.buildId)!
    expect(parseSteps(build.steps)).toEqual({ FR: FULL_STEPS, LU: FULL_STEPS })
    // Gated and passed; without a bucket the release stays local at `gating`.
    expect(build.status).toBe('gating')
    expect(JSON.parse(String(build.gate)).passed).toBe(true)

    const dir = join(root, 'artifacts', release)
    expect(readdirSync(dir).sort()).toEqual([
      'addr-fr.manifest.json',
      'addr-fr.sqlite',
      'addr-lu.manifest.json',
      'addr-lu.sqlite',
      'coverage.json',
      'gate.json',
      'gate.md',
      'manifest.json',
      'postcodes-fr.jsonl.zst',
      'postcodes-lu.jsonl.zst',
      'release.json',
      'streets-eu-west.jsonl.zst',
    ])
    const manifest = readManifest(dir)
    expect(Object.keys(manifest.countries).sort()).toEqual(['FR', 'LU'])
    expect(manifest.countries.FR!.addressPoints).toBe(5)
    expect(manifest.countries.LU!.addressPoints).toBe(3)
    expect(manifest.sources.map(s => s.slug).sort()).toEqual(['overture-fr', 'overture-lu'])
    // The coverage round trip ran on the real release: every sampled address found, on the building.
    const coverage = JSON.parse(String(build.gate)).coverage as { countries: Array<{ code: string, roundTrip: { sampled: number, passed: boolean, levelVerified: boolean } }> }
    expect(coverage.countries.map(c => [c.code, c.roundTrip.sampled, c.roundTrip.passed, c.roundTrip.levelVerified])).toEqual([['FR', 2, true, true], ['LU', 2, true, true]])

    // Every country done: a further --resume goes straight to assembly and the gate.
    const third = await startBuild({ ...options, resume: true })
    expect(third.dispatched).toEqual([])
    expect(IndexBuild.find(first.buildId)!.status).toBe('gating')
  })
})
