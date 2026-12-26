import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { compareCoverage, replicaReleases } from '../../app/Admin/pipeline'
import BuildArtifact from '../../app/Models/BuildArtifact'
import CountryCoverage from '../../app/Models/CountryCoverage'
import DataSource from '../../app/Models/DataSource'
import IndexBuild from '../../app/Models/IndexBuild'
import SourceRelease from '../../app/Models/SourceRelease'
import { writePointer } from '../../app/Search/release'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

/**
 * The admin area's pipeline views (#126): builds with the source releases
 * that went in and the artifacts that came out, with checksums; sources with
 * their release history; coverage against the previous published build with
 * regressions flagged; the live release from the pointer. Staff only.
 */

interface Build {
  id: number
  release: string
  status: string
  durationSeconds: number | null
  countries: string[]
  live: boolean
  sourceReleases: Array<{ source: string, version: string }>
  artifacts: { count: number, bytes: number }
}

/** A page as the server renders it, and the status its server script set (`notFound()`). */
async function page(view: string, params: Record<string, string> = {}): Promise<{ status: number, html: string }> {
  const context: Record<string, unknown> = { params }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context })
  return { status: Number(context.__stxResponseStatus ?? 200), html }
}

const ADMIN_PAGES = ['admin/index.stx', 'admin/builds/index.stx', 'admin/builds/[id].stx', 'admin/sources/index.stx', 'admin/sources/[id].stx', 'admin/coverage.stx']

async function person(email: string, verified = true) {
  const user = await User.create({ name: email.split('@')[0], email, password: 'correct horse battery staple' })
  if (verified)
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return user
}

describe('admin: builds, sources and coverage (#126)', () => {
  const pointerBefore = config.mapshq.release.pointer
  let staff: { id: number }
  let customer: { id: number }
  let unverifiedStaff: { id: number }
  let published: { id: number }
  let latest: { id: number }
  let source: { id: number }

  beforeAll(async () => {
    await refreshDatabase()
    config.mapshq.release.pointer = join(mkdtempSync(join(tmpdir(), 'admin-builds-')), 'current.json')
    staff = await person('ops@mapshq.org')
    customer = await person('someone@customer.test')
    unverifiedStaff = await person('new@mapshq.org', false)

    source = await DataSource.create({ slug: 'overture-fr', name: 'Base Adresse Nationale', country: 'FR', provider: 'overture', tier: 'address', status: 'approved', licenseSpdx: 'etalab-2.0', licenseUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/', attributionText: 'BAN, Licence Ouverte 2.0', notes: 'Approved in the licence review (S9).' })
    const other = await DataSource.create({ slug: 'overture-de-nrw', name: 'NRW', country: 'DE', provider: 'overture', tier: 'address', status: 'conditional', licenseSpdx: 'DL-DE-ZERO-2.0' })
    const older = await SourceRelease.create({ dataSourceId: source.id, version: '2026-10-21.0', rowCount: 25_900_000, fetchedAt: '2026-10-22 10:00:00', checksum: 'aaa' })
    const newer = await SourceRelease.create({ dataSourceId: source.id, version: '2026-11-18.0', rowCount: 26_000_000, fetchedAt: '2026-11-19 10:00:00', checksum: 'bbb' })
    const nrw = await SourceRelease.create({ dataSourceId: other.id, version: '2026-11-18.0', rowCount: 9_000_000, fetchedAt: '2026-11-19 11:00:00' })

    published = await IndexBuild.create({ release: '2026-10-21.0', status: 'published', startedAt: '2026-10-22 12:00:00', finishedAt: '2026-10-22 15:30:00', steps: JSON.stringify({ FR: { staging: 'done', clustering: 'done' } }) })
    latest = await IndexBuild.create({ release: '2026-11-18.0', status: 'failed', startedAt: '2026-11-19 12:00:00', finishedAt: '2026-11-19 14:00:00', error: 'DE: clustering ran out of disk', steps: JSON.stringify({ FR: { staging: 'done', conflating: 'done', clustering: 'done' }, DE: { staging: 'done', clustering: 'failed' } }) })
    await db.insertInto('index_build_source_releases').values([
      { index_build_id: published.id, source_release_id: older.id },
      { index_build_id: latest.id, source_release_id: newer.id },
      { index_build_id: latest.id, source_release_id: nrw.id },
    ] as never).execute()
    await BuildArtifact.create({ indexBuildId: latest.id, kind: 'streets', shard: 'eu-west', path: 'releases/2026-11-18.0/streets-eu-west.jsonl.zst', bytes: 1_000_000, rows: 1_200_000, sha256: 'a'.repeat(64), contentHash: 'c'.repeat(64) })
    await BuildArtifact.create({ indexBuildId: latest.id, kind: 'addr', shard: 'fr', path: 'releases/2026-11-18.0/addr-fr.sqlite', bytes: 4_000_000, rows: 26_000_000, sha256: 'b'.repeat(64) })

    for (const [build, rows] of [
      [published, [['FR', 'rooftop', 26_000_000, 1_200_000], ['DE', 'street', 0, 800_000]]],
      [latest, [['FR', 'rooftop', 25_000_000, 1_190_000], ['DE', 'place', 0, 0], ['US', 'rooftop', 90_000_000, 9_000_000]]],
    ] as const) {
      for (const [country, level, addressPoints, streets] of rows)
        await CountryCoverage.create({ indexBuildId: build.id, country, level, addressPoints, streets, places: 0, postcodes: 0, sources: '[]' })
    }
    writePointer('2026-10-21.0', join(tmpdir(), 'releases', '2026-10-21.0'))
  }, 60_000)

  afterAll(() => {
    config.mapshq.release.pointer = pointerBefore
  })

  it('refuses everyone but signed-in staff with a verified address, on every route', async () => {
    const routes = ['/api/admin/builds', `/api/admin/builds/${latest.id}`, '/api/admin/sources', `/api/admin/sources/${source.id}`, '/api/admin/coverage', '/api/admin/release']
    for (const path of routes) {
      expect((await http.get(path)).status).toBe(401)
      expect((await actingAs(customer).get(path)).status).toBe(403)
      expect((await actingAs(unverifiedStaff).get(path)).status).toBe(403)
      expect((await actingAs(staff).get(path)).status).toBe(200)
    }
  })

  it('lists builds newest first, with duration, countries, source releases, artifact totals and which is live', async () => {
    const { builds } = await (await actingAs(staff).get('/api/admin/builds')).json() as { builds: Build[] }
    expect(builds.map(b => b.release)).toEqual(['2026-11-18.0', '2026-10-21.0'])
    const [failed, live] = builds as [Build, Build]
    expect(failed).toMatchObject({ status: 'failed', durationSeconds: 7200, countries: ['DE', 'FR'], live: false, artifacts: { count: 2, bytes: 5_000_000 } })
    expect(failed.sourceReleases.map(r => [r.source, r.version])).toEqual([['overture-de-nrw', '2026-11-18.0'], ['overture-fr', '2026-11-18.0']])
    expect(live).toMatchObject({ live: true, durationSeconds: 12_600 })
  })

  it('shows a build with its steps, artifacts and checksums, and coverage against the published build before it', async () => {
    const res = await actingAs(staff).get(`/api/admin/builds/${latest.id}`)
    const { build } = await res.json() as { build: Build & { steps: Record<string, Record<string, string>>, error: string, artifactRows: Array<{ kind: string, sha256: string, contentHash: string | null }>, comparedWith: { release: string }, coverage: Array<{ country: string, change: number | null, regression: boolean, previousLevel: string | null }> } }
    expect(build.steps.DE).toEqual({ staging: 'done', clustering: 'failed' })
    expect(build.error).toContain('out of disk')
    expect(build.artifactRows.map(a => [a.kind, a.sha256])).toEqual([['addr', 'b'.repeat(64)], ['streets', 'a'.repeat(64)]])
    expect(build.comparedWith.release).toBe('2026-10-21.0')
    const byCountry = Object.fromEntries(build.coverage.map(c => [c.country, c]))
    expect(byCountry.FR!.change).toBeCloseTo(-1 / 26, 6)
    expect(byCountry.FR!.regression).toBe(true)
    // Street level to places only: a level that went down is a regression whatever the counts.
    expect(byCountry.DE).toMatchObject({ regression: true, previousLevel: 'street' })
    expect(byCountry.US).toMatchObject({ change: null, regression: false, previousLevel: null })
    expect((await actingAs(staff).get('/api/admin/builds/999999')).status).toBe(404)
    expect((await actingAs(staff).get('/api/admin/builds/nope')).status).toBe(404)
  })

  it('lists sources with licence, credit and latest release, and shows one with its history and review notes', async () => {
    const { sources } = await (await actingAs(staff).get('/api/admin/sources')).json() as { sources: Array<{ slug: string, license: string, credit: string | null, latest: { version: string, rowCount: number } | null, checkedAt: string }> }
    expect(sources.map(s => s.slug)).toEqual(['overture-de-nrw', 'overture-fr'])
    expect(sources[1]).toMatchObject({ license: 'etalab-2.0', credit: 'BAN, Licence Ouverte 2.0', latest: { version: '2026-11-18.0', rowCount: 26_000_000 }, checkedAt: '2026-11-19T10:00:00.000Z' })

    const { source: detail } = await (await actingAs(staff).get(`/api/admin/sources/${source.id}`)).json() as { source: { notes: string, releases: Array<{ version: string, rowCount: number, builds: Array<{ release: string }> }> } }
    expect(detail.notes).toContain('licence review')
    expect(detail.releases.map(r => [r.version, r.rowCount, r.builds.map(b => b.release)])).toEqual([
      ['2026-11-18.0', 26_000_000, ['2026-11-18.0']],
      ['2026-10-21.0', 25_900_000, ['2026-10-21.0']],
    ])
    expect((await actingAs(staff).get('/api/admin/sources/999999')).status).toBe(404)
  })

  it('compares the latest build\'s coverage with the published one before it', async () => {
    const body = await (await actingAs(staff).get('/api/admin/coverage')).json() as { build: { release: string }, comparedWith: { release: string }, countries: Array<{ country: string, regression: boolean }> }
    expect(body.build.release).toBe('2026-11-18.0')
    expect(body.comparedWith.release).toBe('2026-10-21.0')
    expect(body.countries.filter(c => c.regression).map(c => c.country).sort()).toEqual(['DE', 'FR'])
  })

  it('reports the release the pointer names, with its build', async () => {
    const body = await (await actingAs(staff).get('/api/admin/release')).json() as { release: string, build: { status: string } }
    expect(body).toMatchObject({ release: '2026-10-21.0', build: { status: 'published' } })
  })

  it('asks each regional replica which release it serves, and says which did not answer (#99)', async () => {
    const replica = config.mapshq.replica as { urls: string }
    const saved = replica.urls
    replica.urls = 'https://eu.api.mapshq.test/, https://ap.api.mapshq.test'
    const asked: string[] = []
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (url: string | URL) => {
      asked.push(String(url))
      if (String(url).startsWith('https://eu.'))
        return Response.json({ ok: true, state: 'fresh', release: '2026-10-21.0', serving: null, activatedAt: '2026-10-22T16:00:00.000Z' })
      throw new Error('connect ECONNREFUSED')
    }) as never)
    try {
      expect(await replicaReleases()).toEqual([
        { url: 'https://eu.api.mapshq.test', release: '2026-10-21.0', serving: null, activatedAt: '2026-10-22T16:00:00.000Z', state: 'fresh', error: null },
        { url: 'https://ap.api.mapshq.test', release: null, serving: null, activatedAt: null, state: null, error: 'connect ECONNREFUSED' },
      ])
      expect(asked).toEqual(['https://eu.api.mapshq.test/api/health/data', 'https://ap.api.mapshq.test/api/health/data'])
      const { html } = await page('admin/builds/index.stx')
      expect(html).toMatch(/data-admin="replica"[^>]*>[^<]*<span class="font-mono">https:\/\/eu\.api\.mapshq\.test<\/span>[^<]*<span class="font-mono">2026-10-21\.0<\/span>/)
      expect(html).toContain('did not answer: connect ECONNREFUSED')
    }
    finally {
      fetchSpy.mockRestore()
      replica.urls = saved
    }
    expect(await replicaReleases()).toEqual([])
  })

  it('flags only drops beyond the configured threshold', () => {
    const before = [{ country: 'FR', level: 'rooftop', address_points: 1000, streets: 10 }]
    expect(compareCoverage([{ country: 'FR', level: 'rooftop', address_points: 990, streets: 10 }], before, 0.02)[0]!.regression).toBe(false)
    expect(compareCoverage([{ country: 'FR', level: 'rooftop', address_points: 970, streets: 10 }], before, 0.02)[0]!.regression).toBe(true)
    expect(compareCoverage([{ country: 'FR', level: 'rooftop', address_points: 1200, streets: 10 }], before, 0.02)[0]!.change).toBeCloseTo(0.2)
  })

  it('gates every admin page to signed-in staff', async () => {
    for (const view of ADMIN_PAGES)
      expect(await Bun.file(resolve('resources/views', view)).text()).toContain(`definePageMeta({ middleware: ['auth', 'can:access-admin'] })`)
  })

  it('renders the overview with the live release, the latest builds and the regressions', async () => {
    const { status, html } = await page('admin/index.stx')
    expect(status).toBe(200)
    expect(html).toContain('data-admin="live-release">2026-10-21.0<')
    expect(html).toContain(`data-build="${latest.id}"`)
    expect(html).toMatch(/data-admin="regressions">2 in build 2026-11-18\.0: (DE, FR|FR, DE)/)
  })

  it('renders the builds table, newest first, with the live build marked', async () => {
    const { html } = await page('admin/builds/index.stx')
    expect(html.indexOf(`data-build="${latest.id}"`)).toBeLessThan(html.indexOf(`data-build="${published.id}"`))
    expect(html).toContain(`href="/admin/builds/${latest.id}"`)
    expect(html).toMatch(/2026-10-21\.0<\/a>\s*<span[^>]*>live<\/span>/)
    expect(html).toContain('3 h 30 min')
    expect(html).toContain('2 · 4.8 MB')
  })

  it('renders a build with its error, steps, inputs, artifacts with checksums and coverage regressions', async () => {
    const { status, html } = await page('admin/builds/[id].stx', { id: String(latest.id) })
    expect(status).toBe(200)
    expect(html).toContain('DE: clustering ran out of disk')
    expect(html).toContain('data-step="clustering" data-state="failed"')
    // Steps in the order the build runs them, not alphabetically.
    const fr = html.slice(html.indexOf('data-country="FR"'))
    expect(fr.indexOf('data-step="staging"')).toBeLessThan(fr.indexOf('data-step="conflating"'))
    expect(fr.indexOf('data-step="conflating"')).toBeLessThan(fr.indexOf('data-step="clustering"'))
    expect(html).toContain('a'.repeat(64))
    expect(html).toContain('NRW')
    expect(html).toContain('Against published build 2026-10-21.0.')
    expect(html).toContain('data-country="FR" data-regression="yes"')
    expect(html).toContain('data-country="US" data-regression="no"')
    expect(html).toContain('-3.85%')
  })

  it('answers 404 for a build or source that does not exist', async () => {
    for (const id of ['999999', 'nope', '0'])
      expect((await page('admin/builds/[id].stx', { id })).status).toBe(404)
    expect((await page('admin/sources/[id].stx', { id: '999999' })).status).toBe(404)
  })

  it('renders sources with licence and credit, and one source with its notes and release trend', async () => {
    const list = await page('admin/sources/index.stx')
    expect(list.html).toContain('data-source="overture-fr"')
    expect(list.html).toContain('BAN, Licence Ouverte 2.0')
    expect(list.html).toContain('26,000,000')

    const { status, html } = await page('admin/sources/[id].stx', { id: String(source.id) })
    expect(status).toBe(200)
    expect(html).toContain('Approved in the licence review (S9).')
    expect(html).toContain('href="https://www.etalab.gouv.fr/licence-ouverte-open-licence/"')
    // 25.9M to 26M between the two releases.
    expect(html).toContain('+0.39%')
    expect(html).toContain(`href="/admin/builds/${latest.id}"`)
  })

  it('renders the coverage comparison with the configured threshold', async () => {
    const { html } = await page('admin/coverage.stx')
    expect(html).toContain('beyond 2%')
    expect(html).toContain(`href="/admin/builds/${published.id}"`)
    expect(html).toContain('data-country="DE" data-regression="yes"')
    expect(html).toContain('(was street)')
  })

  it('refuses build actions to anyone but staff', async () => {
    for (const path of ['/api/admin/builds', `/api/admin/builds/${latest.id}/resume`, `/api/admin/builds/${latest.id}/cancel`]) {
      expect((await http.post(path, { body: { reason: 'try' } })).status).toBe(401)
      expect((await actingAs(customer).post(path, { reason: 'try' })).status).toBe(403)
    }
  })

  it('cancels a running build with a reason: failed, reported, audited, and not cancelled twice', async () => {
    const running = await IndexBuild.create({ release: '2026-12-16.0', status: 'clustering', startedAt: '2026-12-17 06:00:00', steps: JSON.stringify({ FR: { staging: 'done', conflating: 'done', clustering: 'running' } }) })
    expect((await actingAs(staff).post(`/api/admin/builds/${running.id}/cancel`, {})).status).toBe(422)
    const res = await actingAs(staff).post(`/api/admin/builds/${running.id}/cancel`, { reason: 'Wrong Overture release pinned' })
    expect(res.status).toBe(200)
    const cancelled = IndexBuild.find(running.id as number)!
    expect(cancelled.status).toBe('failed')
    expect(cancelled.cancelledAt).toBeTruthy()
    expect(String(cancelled.error)).toBe('Cancelled by staff: Wrong Overture release pinned')
    expect(JSON.parse(String(cancelled.report))).toMatchObject({ outcome: 'failed', problems: ['Cancelled by staff: Wrong Overture release pinned'] })
    expect((await actingAs(staff).post(`/api/admin/builds/${running.id}/cancel`, { reason: 'again' })).status).toBe(409)
    expect((await actingAs(staff).post(`/api/admin/builds/${published.id}/cancel`, { reason: 'oops' })).status).toBe(409)

    const { build } = await (await actingAs(staff).get(`/api/admin/builds/${running.id}`)).json() as { build: { trigger: string, cancelledAt: string, actions: Array<{ type: string, reason: string, by: number }> } }
    expect(build.trigger).toBe('manual')
    expect(build.cancelledAt).toBeTruthy()
    expect(build.actions).toEqual([expect.objectContaining({ type: 'support.build_cancelled', reason: 'Wrong Overture release pinned', by: Number(staff.id) })])
    const { html } = await page('admin/builds/[id].stx', { id: String(running.id) })
    expect(html).toContain('data-type="support.build_cancelled"')
    expect(html).toContain('data-admin="resume-form"')
    expect(html).not.toContain('data-admin="cancel-form"')
    expect(html).toContain('data-admin="report-problems"')
    expect(html).toContain('data-admin="outcome">Failed.')
  })

  it('resumes only failed builds, one build at a time, and passes a refused resume\'s reasons on', async () => {
    expect((await actingAs(staff).post(`/api/admin/builds/${published.id}/resume`, { reason: 'retry' })).status).toBe(409)
    const holding = await IndexBuild.create({ release: '2027-01-13.0', status: 'gating' })
    const busy = await actingAs(staff).post(`/api/admin/builds/${latest.id}/resume`, { reason: 'disk added' })
    expect(busy.status).toBe(409)
    expect((await busy.json() as { message?: string, error?: string }).message ?? '').toContain('2027-01-13.0 is gating')
    const listed = await (await actingAs(staff).get('/api/admin/builds')).json() as { estimate: { busy: { release: string } | null, basedOn: { release: string, hours: number } | null } }
    expect(listed.estimate).toMatchObject({ busy: { release: '2027-01-13.0' }, basedOn: { release: '2026-10-21.0', hours: 3.5 } })
    expect((await page('admin/builds/index.stx')).html).toContain('data-admin="builder-busy"')
    await holding.delete()

    // The failed build's countries are DE and FR; DE has only a conditional source and FR an approved one, so the
    // resume reaches maps:build. A country without any source is refused with its reason, and nothing is audited.
    const orphan = await IndexBuild.create({ release: '2026-09-16.0', status: 'failed', steps: JSON.stringify({ PT: { staging: 'failed' } }) })
    const refused = await actingAs(staff).post(`/api/admin/builds/${orphan.id}/resume`, { reason: 'try PT again' })
    expect(refused.status).toBe(422)
    expect(JSON.stringify(await refused.json())).toContain('PT: no address or street source in DataSource')
    const { build } = await (await actingAs(staff).get(`/api/admin/builds/${orphan.id}`)).json() as { build: { actions: unknown[] } }
    expect(build.actions).toEqual([])
  })

  it('validates a build start and states its cost before anything runs', async () => {
    expect((await actingAs(staff).post('/api/admin/builds', { release: '2026-12-16.0' })).status).toBe(422)
    expect((await actingAs(staff).post('/api/admin/builds', { release: 'latest', reason: 'monthly' })).status).toBe(422)
    expect((await actingAs(staff).post('/api/admin/builds', { release: '2027-03-10.0', countries: 'FR,FRA', reason: 'monthly' })).status).toBe(422)
    expect((await actingAs(staff).post('/api/admin/builds', { release: '2026-10-21.0', reason: 'again' })).status).toBe(409)
    const saved = config.mapshq.refresh.builderHourlyCost
    ;(config.mapshq.refresh as { builderHourlyCost: number }).builderHourlyCost = 0.4
    const { html } = await page('admin/builds/index.stx')
    expect(html).toContain('About 3.5 hours of builder time, roughly $1.40, going by build 2026-10-21.0.')
    expect(html).toContain('data-admin="start-form"')
    ;(config.mapshq.refresh as { builderHourlyCost: number }).builderHourlyCost = saved
  })

  it('renders a gated build with its gate table and report, waiting for approval', async () => {
    const gate = { release: '2027-02-10.0', previous: '2026-10-21.0', at: '2027-02-11T09:00:00.000Z', passed: true, failures: [], warnings: ['Luxembourg (LU) has no golden queries, so its relevance is not checked.'], counts: [], structure: [], golden: null, coverage: null }
    const report = {
      release: '2027-02-10.0', trigger: 'refresh', outcome: 'awaiting_approval', previous: '2026-10-21.0', at: '2027-02-11T09:00:00.000Z', startedAt: '2027-02-11 06:00:00', durationMinutes: 180, costUsd: 1.2, problems: [], warnings: gate.warnings, override: null,
      countries: [{ country: 'FR', name: 'France (FR)', metrics: [{ metric: 'addressPoints', previous: 26_000_000, current: 26_100_000, change: 100_000 / 26_000_000, verdict: 'ok' }], golden: { clean: 0.97, typo: 0.88 }, coverage: { sampled: 2000, top1: 0.955, top5: 0.99, passed: true } }],
      times: [{ country: 'FR', seconds: 7500, steps: { staging: 1500, clustering: 6000 } }],
    }
    const gated = await IndexBuild.create({ release: '2027-02-10.0', status: 'gating', trigger: 'refresh', startedAt: '2027-02-11 06:00:00', steps: JSON.stringify({ FR: { staging: 'done', clustering: 'done' }, LU: { staging: 'done' } }), gate: JSON.stringify(gate), report: JSON.stringify(report) })
    const { status, html } = await page('admin/builds/[id].stx', { id: String(gated.id) })
    expect(status).toBe(200)
    expect(html).toContain('data-admin="trigger">Scheduled refresh')
    expect(html).toContain('data-admin="outcome">Passed; waiting for approval (buddy maps:gate), compared with 2026-10-21.0. Ran 3 h 0 min, about $1.20.')
    expect(html).toContain('data-admin="gate"')
    // Luxembourg was not built in this run, so it has no time.
    expect(html.match(/data-admin="took">[^<]*/g)).toEqual(['data-admin="took">2 h 5 min'])
    expect(html).toMatch(/data-country="FR">[\s\S]*?95\.5%[\s\S]*?99\.0%/)
    expect(html).toContain('97.0%')
    expect(html).toContain('data-admin="cancel-form"')
    expect(html).not.toContain('data-admin="resume-form"')
    expect((await page('admin/builds/index.stx')).html).toContain('data-trigger="refresh"')
    await gated.delete()
  })

  it('guards live release rollback and links build logs to LogHQ (#126)', async () => {
    expect((await http.post('/api/admin/release/rollback', { body: { reason: 'test' } })).status).toBe(401)
    expect((await actingAs(customer).post('/api/admin/release/rollback', { reason: 'test' })).status).toBe(403)
    expect((await actingAs(staff).post('/api/admin/release/rollback', {})).status).toBe(422)
    // Current test pointer has no previous release, so rollback refuses cleanly with 409.
    expect((await actingAs(staff).post('/api/admin/release/rollback', { reason: 'verify rollback check' })).status).toBe(409)

    const { html } = await page('admin/builds/index.stx')
    expect(html).toContain('data-admin="live-release"')
    expect(html).toContain('data-admin="loghq-link"')
    expect(html).toContain('channel=mapshq')
  })
})
