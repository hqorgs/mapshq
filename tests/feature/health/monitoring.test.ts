import type { GoldenHit, GoldenSearch } from '../../../app/Search/golden'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { http } from '@stacksjs/testing'
import { dataFreshness, healthResponse, monitoringRegions, queryAt, searchProbe, tileHealth } from '../../../app/Health/monitoring'
import CountryCoverage from '../../../app/Models/CountryCoverage'
import IndexBuild from '../../../app/Models/IndexBuild'
import TileHealthCheck from '../../../app/Models/TileHealthCheck'
import { freshBillingState } from '../../fixtures/billing'

/**
 * The synthetic checks StatusHQ polls (#107). StatusHQ reads status codes
 * only, so each check must answer 503 whenever what it checks is wrong, even
 * when every request it made returned 200.
 */

const DAY_MS = 86_400_000
const RELEASE = '2026-12-01.0'

const dir = mkdtempSync(join(tmpdir(), 'mapshq-monitoring-'))
const pointerFile = join(dir, 'current.json')
const original = {
  pointer: config.mapshq.release.pointer,
  queries: config.mapshq.monitoring.queries,
  budgetMs: config.mapshq.monitoring.budgetMs,
}

/** SQLite's UTC `YYYY-MM-DD HH:MM:SS`, as the builds store it. */
const sqlTime = (date: Date) => date.toISOString().slice(0, 19).replace('T', ' ')

function pointTo(release: string | null): void {
  if (release === null) {
    config.mapshq.release.pointer = join(dir, 'missing.json')
    return
  }
  writeFileSync(pointerFile, JSON.stringify({ release, dir, activatedAt: new Date().toISOString() }))
  config.mapshq.release.pointer = pointerFile
}

async function liveBuild(finishedAt: Date): Promise<void> {
  await db.deleteFrom('country_coverages').execute()
  await db.deleteFrom('index_builds').execute()
  const build = await IndexBuild.create({ release: RELEASE, status: 'published', finishedAt: sqlTime(finishedAt) })
  await CountryCoverage.create({ indexBuildId: build.id, country: 'FR', level: 'rooftop', sources: '[]', addressPoints: 26_000_000, streets: 900_000, places: 36_000, postcodes: 6_000 })
  await CountryCoverage.create({ indexBuildId: build.id, country: 'US', level: 'rooftop', sources: '[]', addressPoints: 126_000_000, streets: 4_000_000, places: 30_000, postcodes: 41_000 })
  pointTo(RELEASE)
}

/** A search that answers `texts` in order, taking `ms` on the injected clock. */
function fakeSearch(texts: string[], ms = 5): { search: GoldenSearch, clock: () => number } {
  let t = 1000
  return {
    search: async () => {
      t += ms
      return texts.map((text, i) => ({ id: String(i), text }) as GoldenHit)
    },
    clock: () => t,
  }
}

const QUERY = { q: '12 rue jadin paris', countries: ['FR'], expectText: '12 Rue Jadin' }

describe('synthetic checks for StatusHQ (#107)', () => {
  beforeAll(async () => {
    await freshBillingState('sample')
  })

  afterAll(() => {
    config.mapshq.release.pointer = original.pointer
    config.mapshq.monitoring.queries = original.queries
    config.mapshq.monitoring.budgetMs = original.budgetMs
    rmSync(dir, { recursive: true, force: true })
  })

  describe('data freshness', () => {
    it('is fresh with the live release, its build time and its counts', async () => {
      const now = new Date('2026-12-08T12:00:00Z')
      await liveBuild(new Date(now.getTime() - 3 * DAY_MS))
      const report = await dataFreshness(now)
      expect(report).toMatchObject({ ok: true, state: 'fresh', release: RELEASE, ageDays: 3, build: { status: 'published' } })
      expect(report.countries.map(c => c.country)).toEqual(['FR', 'US'])
      expect(report.totals).toEqual({ countries: 2, addressPoints: 152_000_000, streets: 4_900_000, places: 66_000, postcodes: 47_000 })
    })

    it('is stale once the build is older than the refresh grace', async () => {
      const staleAfterDays = Number(config.mapshq.refresh.staleDays)
      const now = new Date('2026-12-08T12:00:00Z')
      await liveBuild(new Date(now.getTime() - (staleAfterDays + 1) * DAY_MS))
      const report = await dataFreshness(now)
      expect(report).toMatchObject({ ok: false, state: 'stale', staleAfterDays, ageDays: staleAfterDays + 1 })
    })

    it('is not ok when no release is live', async () => {
      pointTo(null)
      const report = await dataFreshness()
      expect(report).toMatchObject({ ok: false, state: 'none', release: null, build: null, countries: [] })
    })

    it('answers 200 when fresh and 503 when not', async () => {
      await liveBuild(new Date(Date.now() - DAY_MS))
      const fresh = await http.get('/api/health/data')
      expect(fresh.status).toBe(200)
      expect(fresh.headers.get('cache-control')).toBe('no-store')
      expect((await fresh.json() as { release: string }).release).toBe(RELEASE)

      pointTo(null)
      const none = await http.get('/api/health/data')
      expect(none.status).toBe(503)
      expect((await none.json() as { state: string }).state).toBe('none')
    })
  })

  describe('search probe', () => {
    it('rotates through the region list once a minute', () => {
      const queries = [{ q: 'a' }, { q: 'b' }, { q: 'c' }]
      expect(queryAt(queries, new Date(0)).q).toBe('a')
      expect(queryAt(queries, new Date(60_000)).q).toBe('b')
      expect(queryAt(queries, new Date(119_999)).q).toBe('b')
      expect(queryAt(queries, new Date(180_000)).q).toBe('a')
    })

    it('is ok when the expected result is in the top three within budget', async () => {
      const { search, clock } = fakeSearch(['10 Rue Jadin', '12 Rue Jadin'], 8)
      const report = await searchProbe('eu', { queries: [QUERY], search, clock, budgetMs: 120 })
      expect(report).toMatchObject({ ok: true, region: 'eu', q: QUERY.q, expected: '12 Rue Jadin', rank: 2, maxRank: 3, ms: 8, reason: '' })
    })

    it('fails when the search answers but the expected result is missing', async () => {
      const { search, clock } = fakeSearch(['Rue de Prony', 'Rue Jouffroy'])
      const report = await searchProbe('eu', { queries: [QUERY], search, clock, budgetMs: 120 })
      expect(report.ok).toBe(false)
      expect(report.rank).toBeNull()
      expect(report.reason).toBe('"12 Rue Jadin" is not among the 2 results')
    })

    it('fails when the expected result ranks below the top three', async () => {
      const { search, clock } = fakeSearch(['1 Rue Jadin', '2 Rue Jadin', '4 Rue Jadin', '12 Rue Jadin'])
      const report = await searchProbe('eu', { queries: [QUERY], search, clock, budgetMs: 120 })
      expect(report).toMatchObject({ ok: false, rank: 4 })
      expect(report.reason).toBe('"12 Rue Jadin" came back at rank 4, below the top 3')

      const lenient = await searchProbe('eu', { queries: [{ ...QUERY, maxRank: 5 }], search, clock, budgetMs: 120 })
      expect(lenient.ok).toBe(true)
    })

    it('says when the right answer was slow, which is not an outage (#262)', async () => {
      const { search, clock } = fakeSearch(['12 Rue Jadin'], 250)
      const report = await searchProbe('eu', { queries: [QUERY], search, clock, budgetMs: 120 })
      expect(report).toMatchObject({ ok: true, slow: true, rank: 1, ms: 250, reason: '' })
      expect(healthResponse(report).status).toBe(200)
      expect((await searchProbe('eu', { queries: [QUERY], ...fakeSearch(['12 Rue Jadin'], 120), budgetMs: 120 })).slow).toBe(false)
    })

    it('tries a search that failed once more, and only once (#262)', async () => {
      let asked = 0
      const failing = (times: number): GoldenSearch => async () => {
        if (asked++ < times) throw new Error('Search did not answer in time')
        return [{ id: '1', text: '12 Rue Jadin' }]
      }
      expect(await searchProbe('eu', { queries: [QUERY], search: failing(1) })).toMatchObject({ ok: true, rank: 1 })
      expect(asked).toBe(2)
      asked = 0
      expect(await searchProbe('eu', { queries: [QUERY], search: failing(5) })).toMatchObject({ ok: false, reason: 'search failed: Search did not answer in time' })
      expect(asked).toBe(2)
    })

    it('fails when the search throws, or when the region has no queries', async () => {
      const broken = await searchProbe('eu', { queries: [QUERY], search: async () => { throw new Error('engine down') }, budgetMs: 120 })
      expect(broken).toMatchObject({ ok: false, reason: 'search failed: engine down' })

      const empty = await searchProbe('antarctica', { queries: [] })
      expect(empty).toMatchObject({ ok: false, reason: 'No monitoring queries are configured for antarctica.' })
    })

    it('has one route per configured region, through the real pipeline', async () => {
      expect(monitoringRegions()).toEqual(['na', 'eu'])
      config.mapshq.monitoring.budgetMs = 5000

      config.mapshq.monitoring.queries = { ...original.queries, na: [{ q: '1600 pennsylvania avenue nw washington', countries: ['US'], expectText: 'Pennsylvania Avenue' }] }
      const found = await http.get('/api/health/search/na')
      const body = await found.json() as { ok: boolean, rank: number, reason: string }
      expect(body.reason).toBe('')
      expect(found.status).toBe(200)
      expect(body.rank).toBe(1)

      // The sample release has no such street: a 200 from search, a 503 here.
      config.mapshq.monitoring.queries = { ...original.queries, na: [{ q: '350 5th ave new york', countries: ['US'], expectText: '350 5th Avenue' }] }
      const missing = await http.get('/api/health/search/na')
      expect(missing.status).toBe(503)
      expect((await missing.json() as { rank: number | null }).rank).toBeNull()

      expect((await http.get('/api/health/search/antarctica')).status).toBe(404)
    })
  })

  describe('tile health', () => {
    beforeEach(async () => {
      await db.deleteFrom('tile_health_checks').execute()
    })

    const check = (status: 'ok' | 'degraded' | 'failed', reason: string) => TileHealthCheck.create({ status, planetDate: '2026-12-05', ageDays: 3, tilejsonOk: true, layersOk: true, lowZoomBytes: 1200, highZoomBytes: 4500, buildStatus: 'ok', reason, alertState: 'none' })

    it('is unchecked before any check ran', async () => {
      expect(await tileHealth()).toMatchObject({ ok: false, status: 'unchecked', reason: 'No tile check has run yet.' })
    })

    it('reports the latest check', async () => {
      await check('failed', 'TileJSON HTTP 500')
      await check('ok', 'All tile freshness and sample checks passed')
      expect(await tileHealth()).toMatchObject({ ok: true, status: 'ok', planetDate: '2026-12-05', ageDays: 3 })

      await check('degraded', 'Planet tiles are 12 days old (max 8 days)')
      expect(await tileHealth()).toMatchObject({ ok: false, status: 'degraded', reason: 'Planet tiles are 12 days old (max 8 days)' })
    })

    it('is unchecked when the hourly check stopped running', async () => {
      await check('ok', 'All tile freshness and sample checks passed')
      const later = new Date(Date.now() + (Number(config.mapshq.monitoring.tileCheckMaxAgeMinutes) + 10) * 60_000)
      const report = await tileHealth(later)
      expect(report.ok).toBe(false)
      expect(report.status).toBe('unchecked')
      expect(report.reason).toContain('it runs hourly')
    })

    it('answers 200 when ok and 503 when not', async () => {
      expect((await http.get('/api/health/tiles')).status).toBe(503)
      await check('ok', 'All tile freshness and sample checks passed')
      expect((await http.get('/api/health/tiles')).status).toBe(200)
      await check('failed', 'High-zoom sample tile returned 0 bytes')
      const failed = await http.get('/api/health/tiles')
      expect(failed.status).toBe(503)
      expect((await failed.json() as { reason: string }).reason).toBe('High-zoom sample tile returned 0 bytes')
    })
  })

  it('never lets a check be cached', () => {
    expect(healthResponse({ ok: true }).status).toBe(200)
    expect(healthResponse({ ok: false }).status).toBe(503)
    expect(healthResponse({ ok: false }).headers.get('cache-control')).toBe('no-store')
  })
})
