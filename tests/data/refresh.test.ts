import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { emailsTo, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { buildReport, reportMail } from '../../app/Data/BuildReport'
import { checkRefreshFreshness, compareReleases, decideRefresh, latestOvertureRelease, startRefresh } from '../../app/Data/Refresh'
import IndexBuild from '../../app/Models/IndexBuild'

const OPS = 'ops@example.test'
const refresh = config.mapshq.refresh as { enabled: boolean, publish: 'auto' | 'approval', reportEmail: string, builderHourlyCost: number }
const saved = { ...refresh }

beforeAll(async () => {
  await refreshDatabase()
  Object.assign(refresh, { reportEmail: OPS })
})
afterAll(() => {
  Object.assign(config.mapshq.refresh, saved)
})

describe('scheduled refresh: Overture releases (#42)', () => {
  it('orders release ids by date, then patch', () => {
    expect(['2026-11-18.1', '2026-10-21.0', '2026-11-18.0', '2026-11-18.10'].sort(compareReleases)).toEqual(['2026-10-21.0', '2026-11-18.0', '2026-11-18.1', '2026-11-18.10'])
  })

  it('takes the newest release whose addresses have landed, ignoring other prefixes', async () => {
    const asked: string[] = []
    const bucket = async (url: string): Promise<Response> => {
      asked.push(url)
      const prefix = new URL(url).searchParams.get('prefix')!
      if (prefix === 'release/')
        return new Response(['release/', 'release/2026-11-18.0/', 'release/2026-12-16.0/', 'release/scratch/'].map(p => `<CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes>`).join(''))
      return new Response(`<KeyCount>${prefix.includes('2026-11-18.0') ? 2 : 0}</KeyCount>`)
    }
    expect(await latestOvertureRelease(bucket, 'https://bucket.test')).toBe('2026-11-18.0')
    expect(asked[1]).toBe('https://bucket.test/?list-type=2&prefix=release/2026-12-16.0/theme=addresses/type=address/&max-keys=1')
    expect(latestOvertureRelease(async () => new Response('denied', { status: 403 }), 'https://bucket.test')).rejects.toThrow('HTTP 403')
  })

  it('does nothing while the schedule is off', async () => {
    Object.assign(refresh, { enabled: false })
    expect(await decideRefresh()).toMatchObject({ action: 'disabled' })
  })
})

describe('scheduled refresh: starting and reporting (#42)', () => {
  it('mails why a refresh was refused before a build existed', async () => {
    mailFake()
    // No DataSource rows: no launch country has an approved source.
    expect(await startRefresh('2026-12-16.0')).toMatchObject({ started: false })
    expect(IndexBuild.where('release', '2026-12-16.0').first()).toBeUndefined()
    const mail = emailsTo(OPS)
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toBe('MapsHQ refresh 2026-12-16.0: refused before it started')
    restoreMail()
  })

  it('reports a refresh that passed in approval mode as waiting, with the command that publishes it, its duration and cost', async () => {
    Object.assign(refresh, { publish: 'approval', builderHourlyCost: 0.5 })
    const gate = {
      release: '2027-01-13.0',
      previous: '2026-12-16.0',
      at: '2027-01-14T10:00:00.000Z',
      passed: true,
      failures: [],
      warnings: [],
      counts: [{ country: 'LU', metric: 'addressPoints', previous: 100, current: 103, change: 0.03, verdict: 'ok' }],
      structure: [],
      golden: { reports: [{ country: 'LU', byClass: { clean: { rows: 10, recallAt1: 1, recallAt5: 1 }, typo: { rows: 10, recallAt1: 0.9, recallAt5: 1 } }, medianKeystrokes: 12, failures: [], pinnedFailures: 0 }], verdict: { ok: true, reasons: [] }, countriesWithoutQueries: [] },
      coverage: null,
    }
    const build = await IndexBuild.create({ release: '2027-01-13.0', status: 'gating', trigger: 'refresh', startedAt: '2027-01-14 07:30:00', gate: JSON.stringify(gate) })
    const report = buildReport(build, new Date('2027-01-14T10:00:00Z'))
    expect(report).toMatchObject({ outcome: 'awaiting_approval', durationMinutes: 150, costUsd: 1.25, previous: '2026-12-16.0' })
    expect(report.countries).toEqual([{ country: 'LU', name: 'Luxembourg (LU)', metrics: [{ metric: 'addressPoints', previous: 100, current: 103, change: 0.03, verdict: 'ok' }], golden: { clean: 1, typo: 0.9 }, coverage: null }])
    const mail = reportMail(report)
    expect(mail.subject).toBe('MapsHQ build 2027-01-13.0: awaiting approval')
    expect(mail.body).toContain('Publish it with: buddy maps:gate --release 2027-01-13.0')
    expect(mail.body).toContain('It ran for 2 h 30 min, about $1.25 of builder time.')
    expect(mail.body).toContain('- Luxembourg (LU): addressPoints 103 (+3.0%); golden 100.0% clean, 90.0% with a typo')

    // The same build started by hand is just kept local.
    await build.update({ trigger: 'manual' })
    expect(buildReport(IndexBuild.find(build.id as number)!).outcome).toBe('gated_locally')
  })

  it('calls data stale when nothing was ever published', async () => {
    mailFake()
    expect(await checkRefreshFreshness()).toMatchObject({ stale: true, lastSuccess: null, ageDays: null, alerted: true })
    expect(String(emailsTo(OPS)[0]!.text ?? emailsTo(OPS)[0]!.html)).toContain('No release has been published yet.')
    restoreMail()
  })
})

describe('scheduled refresh: the lock and the stale alert (#42)', () => {
  it('starts no second refresh while a build holds the lock', async () => {
    // Left gating by the report test above: it holds the lock until it is published or abandoned.
    expect(IndexBuild.where('release', '2027-01-13.0').first()?.status).toBe('gating')
    const bucket = async (url: string): Promise<Response> => new URL(url).searchParams.get('prefix') === 'release/'
      ? new Response('<CommonPrefixes><Prefix>release/2027-02-10.0/</Prefix></CommonPrefixes>')
      : new Response('<KeyCount>1</KeyCount>')
    expect(await decideRefresh({ fetch: bucket, force: true })).toMatchObject({ action: 'busy', overture: '2027-02-10.0' })
    expect(await startRefresh('2027-02-10.0')).toEqual({ started: false, reason: 'build 2027-01-13.0 is gating' })
    expect(IndexBuild.where('release', '2027-02-10.0').first()).toBeUndefined()
  })

  it('reports a refresh refused by its gate as failed, with the gate\'s reasons and nothing published', async () => {
    const gate = { release: '2027-03-10.0', previous: '2026-12-16.0', at: '2027-03-11T09:00:00.000Z', passed: false, failures: ['Germany (DE) lost 50.0% of its address points (2 → 1), more than the 2.0% allowed.'], warnings: [], counts: [], structure: [], golden: null, coverage: null }
    const build = await IndexBuild.create({ release: '2027-03-10.0', status: 'failed', trigger: 'refresh', startedAt: '2027-03-11 07:00:00', finishedAt: '2027-03-11 09:00:00', gate: JSON.stringify(gate) })
    const report = buildReport(build, new Date('2027-03-11T09:00:00Z'))
    expect(report).toMatchObject({ outcome: 'failed', problems: gate.failures })
    const mail = reportMail(report)
    expect(mail.body).toContain(gate.failures[0])
    expect(mail.body).toContain('Fix the cause, then resume it with: buddy maps:build --release 2027-03-10.0 --resume')
    expect(IndexBuild.whereIn('status', ['uploaded', 'published']).where('release', '2027-03-10.0').first()).toBeUndefined()
  })

  it('raises the stale alert once the last published build is older than a shortened threshold', async () => {
    await IndexBuild.create({ release: '2026-12-16.0', status: 'published', trigger: 'refresh', startedAt: '2027-01-01 08:00:00', finishedAt: '2027-01-01 12:00:00' })
    const now = new Date('2027-01-04T12:00:00Z')

    mailFake()
    expect(await checkRefreshFreshness({ now, staleDays: 5 })).toMatchObject({ stale: false, alerted: false, lastSuccess: { release: '2026-12-16.0' } })
    expect(emailsTo(OPS)).toHaveLength(0)
    restoreMail()

    mailFake()
    const check = await checkRefreshFreshness({ now, staleDays: 2 })
    expect(check).toMatchObject({ stale: true, alerted: true, ageDays: 3 })
    const mail = emailsTo(OPS)
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toBe('MapsHQ data is stale: no published build in 2 days')
    const body = String(mail[0]!.text ?? mail[0]!.html)
    expect(body).toContain('The last published release is 2026-12-16.0, finished 2027-01-01, 3 days ago.')
    expect(body).toContain('Build 2027-01-13.0 is gating; if it passed, publish it with buddy maps:gate --release 2027-01-13.0.')
    restoreMail()
  })
})
