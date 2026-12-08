import type { NotificationPayload } from '@stacksjs/notifications'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { stripe } from '@stacksjs/payments'
import { http } from '@stacksjs/testing'
import { flushRequestStats, recordRequest, resetRequestStats } from '../../app/Billing/request-stats'
import { computeMonthlySla } from '../../app/Jobs/ComputeSlaJob'
import SlaPeriod from '../../app/Models/SlaPeriod'
import { burnRate, decideAlerts, errorBudget, evaluateSlo, monthlySlo, probeReadiness, pruneSloData, sloSettings, windowBadness, windowStarts } from '../../app/Slo/slo'
import { freshBillingState } from '../fixtures/billing'
import { testKey, testProject } from '../fixtures/keys'
import { startFakeStripe } from '../fixtures/stripe'

/**
 * SLOs and burn-rate alerts (#111): five-minute windows of `/v1` answers by
 * route, a readiness check per window, multi-window burn rates against the
 * 99.5% objective, alert mail once when an alert starts and once when it
 * stops, and the month's measured availability for SLA credits (#197).
 */

const settings = sloSettings()
const budget = errorBudget(settings.availabilityTarget)
const ready = { ready: true, failing: [] as string[] }

/** Window starts from `from` to `to`, recorded as evaluated (ready unless listed) with `count` requests each. */
async function seedWindows(from: string, to: string, options: { notReady?: string[], count?: number, errors?: Record<string, number> } = {}): Promise<void> {
  const starts = windowStarts(from, to, settings.windowMinutes)
  for (let i = 0; i < starts.length; i += 400) {
    const slice = starts.slice(i, i + 400)
    await db.insertInto('slo_checks').values(slice.map(w => ({ window_start: w, ready: options.notReady?.includes(w) ? 0 : 1, failing: '', queue_wait_minutes: 0, firing: '' })) as never).execute()
    if (options.count) {
      await db.insertInto('request_windows').values(slice.map(w => ({
        window_start: w,
        route: '/v1/search',
        count: options.count,
        errors: options.errors?.[w] ?? 0,
        latency_le10: 0,
        latency_le25: options.count,
        latency_le50: 0,
        latency_le100: 0,
        latency_le250: 0,
        latency_le500: 0,
        latency_le1000: 0,
        latency_over: 0,
      })) as never).execute()
    }
  }
}

async function clearSlo(): Promise<void> {
  resetRequestStats()
  await db.deleteFrom('slo_checks').execute()
  await db.deleteFrom('request_windows').execute()
}

describe('SLO arithmetic (#111)', () => {
  it('judges a window by readiness first, then its error share once it has enough requests', () => {
    const w = { windowStart: '2026-12-01T10:00', evaluated: true, ready: true, count: 100, errors: 5 }
    expect(windowBadness(w, 20)).toBe(0.05)
    expect(windowBadness({ ...w, ready: false }, 20)).toBe(1)
    expect(windowBadness({ ...w, evaluated: false }, 20)).toBe(1)
    // Two errors in three requests is not an outage.
    expect(windowBadness({ ...w, count: 3, errors: 2 }, 20)).toBe(0)
  })

  it('pages on a five-minute outage but files no slow-burn ticket for it', () => {
    const healthy = { windowStart: '', evaluated: true, ready: true, count: 100, errors: 0 }
    const down = { ...healthy, ready: false }
    const hour = [...Array.from({ length: 11 }, () => healthy), down]
    const sixHours = [...Array.from({ length: 71 }, () => healthy), down]
    const halfHour = [...Array.from({ length: 5 }, () => healthy), down]
    const burn = {
      fast: { long: burnRate(hour, budget, settings.minRequests), short: burnRate([down], budget, settings.minRequests) },
      slow: { long: burnRate(sixHours, budget, settings.minRequests), short: burnRate(halfHour, budget, settings.minRequests) },
    }
    expect(burn.fast.long).toBeCloseTo(16.67, 1)
    expect(burn.slow.long).toBeCloseTo(2.78, 1)
    const alerts = decideAlerts({ burn, readiness: ready, previouslyNotReady: false, latency: { count: 0, p50Ms: null, p95Ms: null, p95Over: false }, queueWaitMinutes: 0 })
    expect(alerts.map(a => a.name)).toEqual(['fast-burn'])
    expect(alerts[0]!.severity).toBe('page')
  })

  it('needs two not-ready evaluations in a row, and tickets slow suggest and a stuck queue', () => {
    const calm = { fast: { long: 0, short: 0 }, slow: { long: 0, short: 0 } }
    const latency = { count: 500, p50Ms: 18, p95Ms: 90, p95Over: false }
    const notReady = { ready: false, failing: ['typesense'] }
    expect(decideAlerts({ burn: calm, readiness: notReady, previouslyNotReady: false, latency: { ...latency, p95Ms: 40 }, queueWaitMinutes: 0 })).toEqual([])
    const alerts = decideAlerts({ burn: calm, readiness: notReady, previouslyNotReady: true, latency, queueWaitMinutes: 30 })
    expect(alerts.map(a => [a.name, a.severity])).toEqual([['not-ready', 'page'], ['suggest-p95', 'ticket'], ['queue-backlog', 'ticket']])
    expect(alerts[0]!.detail).toContain('typesense')
    // Too few requests to judge a p95.
    expect(decideAlerts({ burn: calm, readiness: ready, previouslyNotReady: false, latency: { ...latency, count: 50 }, queueWaitMinutes: 0 })).toEqual([])
  })
})

describe('readiness probe (#111)', () => {
  const answer = (status: number, body?: unknown): typeof fetch => (async () => new Response(body === undefined ? 'not json' : JSON.stringify(body), { status })) as unknown as typeof fetch

  it('reads 200 as ready and names the failing services of a 503', async () => {
    expect(await probeReadiness('http://api.test/api/health/ready', 1000, answer(200, { status: 'ok' }))).toEqual(ready)
    const body = { status: 'failing', services: [{ name: 'search-engine', status: 'failing' }, { name: 'database', status: 'healthy' }, { name: 'address-store', status: 'failing' }] }
    expect(await probeReadiness('http://api.test/api/health/ready', 1000, answer(503, body))).toEqual({ ready: false, failing: ['search-engine', 'address-store'] })
  })

  it('reports an answer it cannot read, and an API that does not answer', async () => {
    expect(await probeReadiness('http://api.test/api/health/ready', 1000, answer(502))).toEqual({ ready: false, failing: ['http 502'] })
    const refused = (async () => {
      throw new TypeError('connection refused')
    }) as unknown as typeof fetch
    expect(await probeReadiness('http://api.test/api/health/ready', 1000, refused)).toEqual({ ready: false, failing: ['unreachable'] })
  })
})

describe('SLO measurement (#111)', () => {
  let headers: Record<string, string>

  beforeAll(async () => {
    await freshBillingState('slo-test')
    headers = (await testKey()).headers
  }, 60_000)

  beforeEach(clearSlo)

  it('counts every /v1 answer into its five-minute window by route, server errors apart', async () => {
    const at = new Date('2026-12-01T10:02:00Z')
    recordRequest({ teamId: 1, projectId: 1, keyId: 1, endpoint: 'geocode_requests', status: 200, durationMs: 12, route: '/v1/suggest', at })
    recordRequest({ teamId: 1, projectId: 1, keyId: 1, endpoint: 'geocode_requests', status: 503, durationMs: 4, route: '/v1/suggest', at })
    recordRequest({ teamId: 1, projectId: 1, keyId: 1, endpoint: 'geocode_requests', status: 404, durationMs: 3, route: '/v1/search', at })
    await flushRequestStats()
    const rows = await db.selectFrom('request_windows').selectAll().orderBy('route').execute() as Array<Record<string, unknown>>
    expect(rows.map(r => [r.window_start, r.route, Number(r.count), Number(r.errors)])).toEqual([
      ['2026-12-01T10:00', '/v1/search', 1, 0],
      ['2026-12-01T10:00', '/v1/suggest', 2, 1],
    ])

    // Through the API: the route is recorded without the id after it.
    const response = await http.get('/v1/suggest', { query: { q: 'Downing Street' }, headers })
    expect(response.status).toBe(200)
    await new Promise(resolve => setTimeout(resolve, 50))
    await flushRequestStats()
    const suggest = await db.selectFrom('request_windows').select(['route', 'count']).where('route', '=', '/v1/suggest').where('window_start', '!=', '2026-12-01T10:00').execute() as Array<{ route: string, count: number }>
    expect(suggest.reduce((n, r) => n + Number(r.count), 0)).toBe(1)
  })

  it('mails a fast-burn page once when a five-minute outage starts it, and once when it stops', async () => {
    // Six healthy hours of history, then the window that closes at 10:00 was not ready.
    await seedWindows('2026-12-01T04:00', '2026-12-01T09:55', { notReady: ['2026-12-01T09:55'], count: 100 })
    const mail: NotificationPayload[] = []
    const options = { probe: async () => ready, queueWait: async () => 0, deliver: async (m: NotificationPayload) => mail.push(m) }

    const first = await evaluateSlo({ ...options, now: new Date('2026-12-01T10:00:20Z') })
    expect(first.windowStart).toBe('2026-12-01T10:00')
    expect(first.burn.fast.long).toBeCloseTo(16.67, 1)
    expect(first.burn.slow.long).toBeLessThan(settings.burn.slow.rate)
    expect(first.raised.map(a => a.name)).toEqual(['fast-burn'])
    expect(mail.map(m => m.subject)).toEqual(['[page] MapsHQ: error budget burning fast'])
    expect(mail[0]!.body).toContain('docs/runbooks/restart.md')

    // A second run in the same window sends nothing new.
    await evaluateSlo({ ...options, now: new Date('2026-12-01T10:03:00Z') })
    expect(mail).toHaveLength(1)

    // The 10:00 window was healthy: the short window clears, the alert resolves.
    await db.insertInto('request_windows').values({ window_start: '2026-12-01T10:00', route: '/v1/search', count: 100, errors: 0, latency_le10: 0, latency_le25: 100, latency_le50: 0, latency_le100: 0, latency_le250: 0, latency_le500: 0, latency_le1000: 0, latency_over: 0 } as never).execute()
    const next = await evaluateSlo({ ...options, now: new Date('2026-12-01T10:05:10Z') })
    expect(next.firing).toEqual([])
    expect(next.resolved.map(a => a.name)).toEqual(['fast-burn'])
    expect(mail.map(m => m.subject)).toEqual(['[page] MapsHQ: error budget burning fast', 'MapsHQ: error budget burning fast resolved'])

    const checks = await db.selectFrom('slo_checks').select(['window_start', 'firing']).where('window_start', '>=', '2026-12-01T10:00').orderBy('window_start').execute()
    expect(checks).toEqual([{ window_start: '2026-12-01T10:00', firing: 'fast-burn' }, { window_start: '2026-12-01T10:05', firing: '' }])
  })

  it('pages when the API stays not ready, naming what failed', async () => {
    const mail: NotificationPayload[] = []
    const options = { probe: async () => ({ ready: false, failing: ['search-engine'] }), queueWait: async () => 0, deliver: async (m: NotificationPayload) => mail.push(m) }
    const first = await evaluateSlo({ ...options, now: new Date('2026-12-02T08:00:05Z') })
    expect(first.firing).toEqual([])
    const second = await evaluateSlo({ ...options, now: new Date('2026-12-02T08:05:05Z') })
    expect(second.raised.map(a => a.name)).toContain('not-ready')
    const page = mail.find(m => m.subject === '[page] MapsHQ: API not ready')
    expect(page?.body).toContain('search-engine')
  })

  it('ignores the time before the first evaluation, and counts unevaluated windows after it as down', async () => {
    expect((await monthlySlo('2026-10', new Date('2026-12-08T00:00:00Z'))).availability).toBeNull()

    // November: every window evaluated, ten not ready.
    const notReady = windowStarts('2026-11-10T00:00', '2026-11-10T00:45', settings.windowMinutes)
    await seedWindows('2026-11-01T00:00', '2026-11-30T23:55', { notReady })
    await db.insertInto('request_windows').values({ window_start: '2026-11-15T12:00', route: '/v1/suggest', count: 400, errors: 0, latency_le10: 100, latency_le25: 280, latency_le50: 20, latency_le100: 0, latency_le250: 0, latency_le500: 0, latency_le1000: 0, latency_over: 0 } as never).execute()
    const november = await monthlySlo('2026-11', new Date('2026-12-08T00:00:00Z'))
    expect(november.windows).toBe(8640)
    expect(november.badWindows).toBe(10)
    expect(november.availability).toBe(99.884)
    expect(november.suggest.count).toBe(400)
    expect(november.suggest.p95Ms).toBeGreaterThan(20)
    expect(november.suggest.p95Ms).toBeLessThanOrEqual(50)

    // A day where the scheduler stopped part-way: the unevaluated windows count as down.
    await clearSlo()
    await seedWindows('2026-11-01T00:00', '2026-11-01T11:55')
    const halfDay = await monthlySlo('2026-11', new Date('2026-11-02T00:00:00Z'))
    expect(halfDay.windows).toBe(288)
    expect(halfDay.badWindows).toBe(144)
    expect(halfDay.availability).toBe(50)
  }, 30_000)

  it('credits SLA periods from the measured month and skips a month with no measurement (#197)', async () => {
    const pro = await testProject('SLO Pro Team', { plan: 'mapshq_pro_monthly' })

    const empty = await computeMonthlySla({ month: '2026-10' })
    expect(empty).toEqual({ month: '2026-10', evaluated: 0, credited: 0, skipped: 'no availability measured' })
    expect(await SlaPeriod.where('month', '2026-10').first()).toBeUndefined()

    const notReady = windowStarts('2026-11-10T00:00', '2026-11-10T00:45', settings.windowMinutes)
    await seedWindows('2026-11-01T00:00', '2026-11-30T23:55', { notReady })
    const result = await computeMonthlySla({ month: '2026-11' })
    expect(result.evaluated).toBeGreaterThanOrEqual(1)

    // 99.884% against Pro's 99.9%: within half a point, so 10% of $29.
    const period = await SlaPeriod.where('team_id', pro.teamId).where('month', '2026-11').first()
    expect(Number(period!.measuredAvailability)).toBe(99.884)
    expect(Number(period!.targetAvailability)).toBe(99.9)
    expect(Number(period!.creditPercent)).toBe(10)
    expect(Number(period!.creditCents)).toBe(290)
    // No suggest request was measured, so no p95 is claimed.
    expect(period!.p95LatencyMs ?? null).toBeNull()
  }, 30_000)

  it('applies each credit to the team\'s Stripe balance once, and corrects it when the month is recomputed (#197)', async () => {
    const fake = startFakeStripe()
    try {
      const pro = await testProject('SLO Pro Team', { plan: 'mapshq_pro_monthly' })
      const customer = await stripe.customers.create({ name: 'SLO Pro Team' })
      await db.updateTable('teams').set({ stripe_id: customer.id } as never).where('id', '=', pro.teamId).execute()
      const balance = () => (fake.customers.get(customer.id)?.balance_transactions ?? []) as Array<{ amount: number, currency: string }>

      // The period was recorded without a customer; now it is applied: 10% of $29 owed to the team.
      await computeMonthlySla({ month: '2026-11', measuredAvailability: 99.884, p95LatencyMs: 30 })
      expect(balance().map(t => [t.amount, t.currency])).toEqual([[-290, 'usd']])
      const period = await SlaPeriod.where('team_id', pro.teamId).where('month', '2026-11').first()
      expect(Number(period!.appliedCents)).toBe(290)
      expect(period!.creditReference).toMatch(/^cbtxn_/)
      expect(period!.appliedAt).toBeTruthy()

      // A rerun owes nothing more.
      await computeMonthlySla({ month: '2026-11', measuredAvailability: 99.884, p95LatencyMs: 30 })
      expect(balance()).toHaveLength(1)

      // An incident review corrects the month to within target: the credit is taken back.
      await computeMonthlySla({ month: '2026-11', measuredAvailability: 99.95, p95LatencyMs: 30 })
      expect(balance().map(t => t.amount)).toEqual([-290, 290])
      expect(Number((await SlaPeriod.where('team_id', pro.teamId).where('month', '2026-11').first())!.appliedCents)).toBe(0)
    }
    finally {
      fake.stop()
    }
  }, 30_000)

  it('prunes windows and checks past the retention', async () => {
    await seedWindows('2026-08-01T00:00', '2026-08-01T00:10', { count: 30 })
    await seedWindows('2026-12-01T00:00', '2026-12-01T00:10', { count: 30 })
    expect(await pruneSloData(new Date('2026-12-08T00:00:00Z'))).toBe(6)
    const left = await db.selectFrom('slo_checks').select(['window_start']).execute()
    expect(left).toHaveLength(3)
  })
})
