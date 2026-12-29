import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { Storage } from '@stacksjs/storage'
import { emailsTo, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { startBuild, tryUnfinishedAgain } from '../../app/Commands/MapsBuild'
import { ARTIFACT_DISK, readLatest } from '../../app/Data/Artifacts'
import { alreadyPassed } from '../../app/Data/BuildState'
import { enterStatus, markStep, parseSteps, stepTimes } from '../../app/Data/BuildProgress'
import { duckdbExec } from '../../app/Data/duckdb'
import { keepBuild, restoreBuild } from '../../app/Data/KeptBuilds'
import { readManifest } from '../../app/Data/Manifest'
import { BuildRefused, buildableCountries, countryDone, longestFirst, parseCountries, pendingCountries, pinSources, stagingVersions, unfinishedSummary } from '../../app/Data/Orchestration'
import { gateAndPublish } from '../../app/Data/Publish'
import { checkRefreshFreshness, decideRefresh, startRefresh } from '../../app/Data/Refresh'
import { stagedFile } from '../../app/Data/Staging'
import { OVERTURE_DATASETS } from '../../app/Data/sources/overture'
import { tier2Dir } from '../../app/Jobs/BuildCountryJob'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'
import SourceRelease from '../../app/Models/SourceRelease'
import { releaseDir } from '../../app/Search/release'

// Two countries through every step, twice, with DuckDB processes for each.
setDefaultTimeout(240_000)

const root = mkdtempSync(join(tmpdir(), 'mapshq-orchestration-'))
const input = join(root, 'overture.parquet')
const saved = { dir: config.mapshq.build.dir, artifacts: config.mapshq.artifacts.path, bucket: config.mapshq.artifacts.bucket }
const datasets = OVERTURE_DATASETS as Record<string, Array<{ pattern: string, slug: string }>>
const savedLU = datasets.LU
const FULL_STEPS = { staging: 'done', conflating: 'done', localities: 'done', clustering: 'done', postcodes: 'done', ranges: 'done', businesses: 'done', addresses: 'done' }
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
  datasets.LU = savedLU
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

  it('pins the US NAD at its configured compile instead of refusing the build (#23)', async () => {
    const nad = await DataSource.create({ slug: 'nad-us', name: 'USDOT National Address Database', country: 'US', provider: 'nad', tier: 'address', status: 'conditional' })
    try {
      const { stages, releaseIds } = await pinSources(['US'], stagingVersions('2026-11-18.0'))
      expect(stages.filter(s => s.country === 'US').map(s => s.mapping)).toContain('us-nad')
      const release = releaseIds.map(id => SourceRelease.find(id)!).find(r => Number(r.dataSourceId) === nad.id)!
      expect(release.version).toBe(config.mapshq.build.usNadVersion)
      expect(release.url).toBe('https://data.transportation.gov/download/fc2s-wawr/application%2Fx-zip-compressed')
    }
    finally {
      await db.deleteFrom('source_releases').where('data_source_id', '=', nad.id as number).execute()
      await nad.delete()
    }
  })

  it('builds a country from a street source alone, pinned to its own release (#26)', async () => {
    const os = await DataSource.create({ slug: 'os-open-names-gb', name: 'OS Open Names', country: 'GB', provider: 'national', tier: 'street', status: 'conditional' })
    // Another national source in the same country is no street source of the OS mapping.
    const other = await DataSource.create({ slug: 'gb-other-register', name: 'Another register', country: 'GB', provider: 'national', tier: 'address', status: 'approved' })
    try {
      expect(buildableCountries(['GB', 'PT'])).toEqual(['GB'])
      const versions = stagingVersions('2026-11-18.0')
      expect(versions).toEqual({ 'overture-addresses': '2026-11-18.0', 'business-streets': '2026-11-18.0', 'os-open-names': config.mapshq.build.osOpenNamesVersion, 'us-nad': config.mapshq.build.usNadVersion, 'us-cities': config.mapshq.build.usCitiesVersion, 'ca-cities': config.mapshq.build.caCitiesVersion, 'ni-streets': config.mapshq.build.niStreetsVersion, 'ie-valuation': config.mapshq.build.irishValuationVersion, 'eu-cities': config.mapshq.build.euCitiesVersion, 'de-by-streets': config.mapshq.build.bavariaStreetsVersion, 'openaddresses': '2026-09-29' })
      const { stages, releaseIds } = await pinSources(['GB'], versions)
      expect(stages.map(s => [s.country, s.mapping])).toEqual([['GB', 'os-open-names']])
      const release = SourceRelease.find(releaseIds[0]!)!
      expect(Number(release.dataSourceId)).toBe(os.id as number)
      expect(release.version).toBe(config.mapshq.build.osOpenNamesVersion)
      expect(release.url).toBe('https://api.os.uk/downloads/v1/products/OpenNames')
    }
    finally {
      await db.deleteFrom('source_releases').where('data_source_id', 'in', [os.id as number, other.id as number]).execute()
      await os.delete()
      await other.delete()
    }
  })

  it('starts the longest countries first and leaves the others in their order (#369)', () => {
    expect(longestFirst(['AT', 'BE', 'DE', 'FR', 'LU', 'US'])).toEqual(['US', 'FR', 'DE', 'BE', 'AT', 'LU'])
  })

  it('never takes a build back when countries move it at the same time (#369)', async () => {
    const build = await IndexBuild.create({ release: 'test-status-race' })
    await enterStatus(build, 'staging')
    await enterStatus(build, 'conflating')
    await enterStatus(build, 'clustering')
    // Other countries' jobs, each still holding the row as it was at the start.
    await Promise.all([enterStatus(build, 'staging'), enterStatus(build, 'emitting'), enterStatus(build, 'conflating'), enterStatus(build, 'staging')])
    const after = IndexBuild.find(build.id as number)!
    expect(after.status).toBe('emitting')
    expect(after.startedAt).toBeTruthy()
    await after.delete()
  })

  it('adds up how long the steps of each country took (#369)', async () => {
    const build = await IndexBuild.create({ release: 'test-step-times' })
    // Two sources of one country are staged one after the other.
    for (const ms of [120, 120]) {
      await markStep(build, 'FR', 'staging', 'running')
      await Bun.sleep(ms)
      await markStep(build, 'FR', 'staging', 'done')
    }
    await markStep(build, 'LU', 'staging', 'running')
    await markStep(build, 'LU', 'staging', 'failed')
    // Recorded as done without ever running here, as a resumed build's steps are.
    await markStep(build, 'AT', 'staging', 'done')
    const times = stepTimes('test-step-times')
    expect(times.map(t => t.country)).toEqual(['FR', 'LU'])
    expect(times[0]!.steps.staging).toBeGreaterThanOrEqual(0.2)
    expect(stepTimes('test-never-built')).toEqual([])
    await build.delete()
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
    expect(error.message).toContain('PT: no approved or conditional address or street source (overture-pt is blocked)')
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
    // On a builder the command does so itself, before its disk is gone (#453); not for a build staff cancelled.
    await build.update({ cancelledAt: new Date().toISOString() })
    expect(await tryUnfinishedAgain(first, options)).toBe(first)
    await IndexBuild.find(first.buildId)!.update({ cancelledAt: null })
    const second = await tryUnfinishedAgain(first, options)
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
      'prefix-test-orchestrated.sqlite',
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
    expect(await tryUnfinishedAgain(third, options)).toBe(third)
    expect(IndexBuild.find(first.buildId)!.status).toBe('gating')

    // Lost in its last step, and gone on with on another machine (#457): every country is looked at, and nothing made again.
    const database = join(root, 'kept.sqlite')
    new Database(database).close()
    mkdirSync(join(root, 'bucket'), { recursive: true })
    Storage.configure(ARTIFACT_DISK, { driver: 'local', root: join(root, 'bucket'), visibility: 'private' })
    try {
      await keepBuild(release, { database })
      const made = [stagedFile(work, 'FR', 'overture-addresses'), join(tier2Dir(work), 'addr-fr.sqlite'), join(tier2Dir(work), 'addr-lu.sqlite')]
      for (const lost of [work, dir]) rmSync(lost, { recursive: true })
      await restoreBuild(release, { database })
      const restored = made.map(file => statSync(file).mtimeMs)
      await IndexBuild.find(first.buildId)!.update({ status: 'failed' })
      const fourth = await startBuild({ ...options, resume: true, recheck: true })
      expect(fourth.dispatched).toEqual(['FR', 'LU'])
      expect(made.map(file => statSync(file).mtimeMs)).toEqual(restored)
      expect(IndexBuild.find(first.buildId)!.status).toBe('gating')
      expect(readManifest(dir).files.map(file => [file.path, file.sha256]).filter(([path]) => path!.startsWith('streets-') || path!.endsWith('fr.sqlite')))
        .toEqual(manifest.files.map(file => [file.path, file.sha256]).filter(([path]) => path!.startsWith('streets-') || path!.endsWith('fr.sqlite')))
    }
    finally {
      Storage.reset()
    }
  })
})

/** An anonymous S3 listing of the Overture bucket: `releases`, of which `withAddresses` have the addresses theme. */
function overtureBucket(releases: string[], withAddresses: string[]) {
  return async (url: string): Promise<Response> => {
    const u = new URL(url)
    const prefix = u.searchParams.get('prefix') ?? ''
    if (prefix === 'release/')
      return new Response(`<ListBucketResult><CommonPrefixes><Prefix>release/</Prefix></CommonPrefixes>${releases.map(r => `<CommonPrefixes><Prefix>release/${r}/</Prefix></CommonPrefixes>`).join('')}</ListBucketResult>`)
    const id = prefix.split('/')[1]!
    return new Response(`<ListBucketResult><KeyCount>${withAddresses.includes(id) ? 1 : 0}</KeyCount></ListBucketResult>`)
  }
}

describe('scheduled refresh (#42)', () => {
  const OPS = 'ops@example.test'
  const savedRefresh = { ...config.mapshq.refresh }
  const savedGoldenDir = config.mapshq.golden.dir
  const refresh = config.mapshq.refresh as { enabled: boolean, publish: 'auto' | 'approval', reportEmail: string }
  const inputs = { 'overture-addresses': input }
  beforeAll(async () => {
    // The markStep race above leaves a build that never ran; queued, it would hold the refresh lock.
    await IndexBuild.where('release', 'test-steps-race').first()!.delete()
    Object.assign(refresh, { enabled: true, publish: 'auto', reportEmail: OPS })
    // Only France has golden queries here: Luxembourg's real ones ask for streets this toy release never had.
    const golden = join(root, 'golden')
    mkdirSync(golden, { recursive: true })
    copyFileSync('tests/golden/fr.jsonl', join(golden, 'fr.jsonl'))
    config.mapshq.golden.dir = golden
    Storage.configure(ARTIFACT_DISK, { driver: 'local', root: join(root, 'bucket'), visibility: 'private' })
    ;(config.mapshq.artifacts as { bucket: string }).bucket = 'refresh-test'
  })
  afterAll(() => {
    Object.assign(config.mapshq.refresh, savedRefresh)
    config.mapshq.golden.dir = savedGoldenDir
    Storage.reset()
  })

  it('waits for a build held for approval, refuses to publish a release that fails the gate, then publishes two releases in a row', async () => {
    mailFake()
    const pinned = config.mapshq.build.overtureRelease
    const december = overtureBucket(['2026-10-21.0', pinned, '2026-12-16.0', '2027-01-13.0'], ['2026-10-21.0', pinned, '2026-12-16.0'])

    // The orchestrated build above passed its gate and was kept local: it holds the lock.
    expect(await decideRefresh({ fetch: december })).toMatchObject({ action: 'busy', overture: '2026-12-16.0', pinned })
    expect(await startRefresh('2026-12-16.0', { inputs, without: WITHOUT })).toEqual({ started: false, reason: 'build test-orchestrated is gating' })

    // Approving it (maps:gate) publishes it and frees the lock.
    const held = IndexBuild.where('release', 'test-orchestrated').first()!
    await gateAndPublish(held.id as number, { dir: releaseDir('test-orchestrated'), countries: ['FR', 'LU'], golden: false })
    expect(IndexBuild.find(held.id as number)!.status).toBe('uploaded')
    expect(await decideRefresh({ fetch: december })).toEqual({ action: 'start', overture: '2026-12-16.0', pinned })

    // FR's golden queries are real Paris addresses this toy release cannot answer: the gate fails it.
    const failed = await startRefresh('2026-12-16.0', { inputs, without: WITHOUT })
    expect(failed).toMatchObject({ started: true, release: '2026-12-16.0', dispatched: ['FR', 'LU'] })
    const failedBuild = IndexBuild.where('release', '2026-12-16.0').first()!
    expect(failedBuild.status).toBe('failed')
    expect(failedBuild.trigger).toBe('refresh')
    expect((await readLatest())?.release).toBe('test-orchestrated')
    const failedReport = JSON.parse(String(failedBuild.report))
    expect(failedReport).toMatchObject({ release: '2026-12-16.0', trigger: 'refresh', outcome: 'failed', previous: 'test-orchestrated' })
    expect(failedReport.problems.join(' ')).toContain('FR: clean recall@1')
    expect(failedReport.times.map((t: { country: string }) => t.country).sort()).toEqual(['FR', 'LU'])
    expect(Object.keys(failedReport.times[0].steps).sort()).toEqual(Object.keys(FULL_STEPS).sort())
    expect(failedReport.countries.find((c: { country: string }) => c.country === 'LU').metrics.find((m: { metric: string }) => m.metric === 'addressPoints')).toMatchObject({ previous: 3, current: 3, change: 0 })
    const failedMail = emailsTo(OPS).find(m => String(m.subject).includes('2026-12-16.0'))!
    expect(String(failedMail.subject)).toBe('MapsHQ build 2026-12-16.0: failed')
    expect(String(failedMail.text ?? failedMail.html)).toContain('FR: clean recall@1')
    expect(String(failedMail.text ?? failedMail.html)).toMatch(/The countries that took longest:\s*(<[^>]+>\s*)*- (France|Luxembourg)/)

    // A failed refresh is not retried by itself: its release counts as built until someone resumes it.
    expect(await decideRefresh({ fetch: december })).toMatchObject({ action: 'none', pinned: '2026-12-16.0' })

    // FR's source is withdrawn; the next two Overture releases build LU alone, and publish without anyone stepping in.
    await DataSource.where('slug', 'overture-fr').first()!.update({ status: 'blocked' })
    for (const [release, previous] of [['2027-01-13.0', 'test-orchestrated'], ['2027-02-10.0', '2027-01-13.0']] as const) {
      const bucket = overtureBucket(['2026-12-16.0', '2027-01-13.0', '2027-02-10.0'], ['2026-12-16.0', '2027-01-13.0', ...(release === '2027-02-10.0' ? ['2027-02-10.0'] : [])])
      const decision = await decideRefresh({ fetch: bucket })
      expect(decision).toMatchObject({ action: 'start', overture: release })
      expect(await startRefresh(release, { inputs, without: WITHOUT })).toMatchObject({ started: true, dispatched: ['LU'] })
      const built = IndexBuild.where('release', release).first()!
      expect(built.status).toBe('uploaded')
      expect((await readLatest())?.release).toBe(release)
      const report = JSON.parse(String(built.report))
      expect(report).toMatchObject({ outcome: 'published', previous, problems: [] })
      expect(report.warnings).toContain('Luxembourg (LU) has no golden queries, so its relevance is not checked.')
      expect(report.countries.map((c: { country: string }) => c.country)).toEqual(['LU'])
      expect(emailsTo(OPS).some(m => String(m.subject) === `MapsHQ build ${release}: published`)).toBe(true)
    }

    // Fresh now; with a shortened threshold, ten days on, the stale alert goes out.
    expect((await checkRefreshFreshness()).stale).toBe(false)
    const later = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000)
    const stale = await checkRefreshFreshness({ now: later, staleDays: 5 })
    expect(stale).toMatchObject({ stale: true, alerted: true, lastSuccess: { release: '2027-02-10.0' } })
    expect(emailsTo(OPS).some(m => String(m.subject) === 'MapsHQ data is stale: no published build in 5 days')).toBe(true)
    restoreMail()
  })
})
