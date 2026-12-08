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
