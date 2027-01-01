import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { listen } from '@stacksjs/events'
import { invalidateEntitlements } from '@stacksjs/payments'
import { emailsTo, mailFake, restoreMail, sentEmails } from '@stacksjs/testing'
import { sendUsageNotices } from '../../../app/Billing/notices'
import { usageThresholdReached } from '../../../app/Notifications/UsageThresholdReached'
import { freshBillingState } from '../../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Usage notices (#81): owners and billing members hear once per threshold
 * per month when a meter reaches 80% and 100% of its allowance.
 */

type Plan = { key: string, limits: Record<string, number | null> }
const plan = (key: string): Plan => (config.saas as unknown as { plans: Plan[] }).plans.find(p => p.key === key)!
const LIMIT = 100

let seq = 0

/** A team with an owner, a billing member, an admin and a viewer. */
async function team(): Promise<{ teamId: number, emails: Record<'owner' | 'billing' | 'admin' | 'viewer', string> }> {
  seq += 1
  const created = await Team.create({ name: `Notice Team ${seq}` })
  const teamId = Number(created.id)
  const emails = {} as Record<'owner' | 'billing' | 'admin' | 'viewer', string>
  for (const role of ['owner', 'billing', 'admin', 'viewer'] as const) {
    const email = `${role}${seq}@example.test`
    const user = await User.create({ name: `${role} ${seq}`, email, password: 'correct horse battery staple' })
    await TeamMember.create({ team_id: teamId, user_id: user.id, role, status: 'active' })
    emails[role] = email
  }
  invalidateEntitlements({ type: 'team', id: teamId })
  return { teamId, emails }
}

/** Set a team's stored monthly total, as the meter's flush would. */
async function used(teamId: number, meter: 'sessions' | 'requests', count: number, period = new Date().toISOString().slice(0, 7)): Promise<void> {
  await db.deleteFrom('usage_counters').where('owner', '=', String(teamId)).where('meter', '=', meter).where('period', '=', period).execute()
  await db.insertInto('usage_counters').values({ owner: String(teamId), meter, period, used: count } as never).execute()
}

const notices = async (teamId: number) => (await db.selectFrom('usage_notices').selectAll().where('team_id', '=', teamId).orderBy('threshold', 'asc').execute()) as Array<{ meter: string, period: string, threshold: number, mailed: unknown, sent_at: unknown }>

describe('usage notices (#81)', () => {
  let before: Record<string, number | null> = {}
  const events: Array<{ teamId: number, threshold: number }> = []

  beforeAll(async () => {
    await freshBillingState('notices-sample')
    before = { ...plan('free').limits }
    Object.assign(plan('free').limits, { sessions: LIMIT, requests: LIMIT })
    invalidateEntitlements()
    listen('usage:threshold_reached', event => events.push({ teamId: event.teamId, threshold: event.threshold }))
  }, 60_000)

  beforeEach(() => {
    mailFake()
    events.length = 0
  })

  afterAll(() => {
    restoreMail()
    Object.assign(plan('free').limits, before)
    invalidateEntitlements()
  })

  it('mails the owner and billing members once when a meter reaches 80%', async () => {
    const t = await team()
    await used(t.teamId, 'requests', 79)
    expect(await sendUsageNotices()).toEqual([])
    await used(t.teamId, 'requests', 80)
    const sent = await sendUsageNotices()
    expect(sent).toMatchObject([{ teamId: t.teamId, meter: 'requests', threshold: 80, used: 80, limit: LIMIT, recipients: 2 }])
    expect(emailsTo(t.emails.owner)).toHaveLength(1)
    expect(emailsTo(t.emails.billing)).toHaveLength(1)
    expect(emailsTo(t.emails.admin)).toHaveLength(0)
    expect(emailsTo(t.emails.viewer)).toHaveLength(0)
    expect(String(emailsTo(t.emails.owner)[0]!.subject)).toContain('80%')
    expect(events).toEqual([{ teamId: t.teamId, threshold: 80 }])

    // Running again, or past 80% but short of 100%, sends nothing more.
    await used(t.teamId, 'requests', 95)
    expect(await sendUsageNotices()).toEqual([])
    expect(sentEmails()).toHaveLength(2)
  })

  it('sends only the 100% notice when both thresholds were crossed between two scans', async () => {
    const t = await team()
    await used(t.teamId, 'sessions', 120)
    const sent = await sendUsageNotices()
    expect(sent.map(n => n.threshold)).toEqual([100])
    expect(emailsTo(t.emails.owner)).toHaveLength(1)
    expect(String(emailsTo(t.emails.owner)[0]!.subject)).toContain('all your MapsHQ typeahead sessions')
    expect((await notices(t.teamId)).map(n => [n.threshold, Boolean(Number(n.mailed)), Boolean(n.sent_at)])).toEqual([[80, false, false], [100, true, true]])
    expect(await sendUsageNotices()).toEqual([])
  })

  it('decides each meter on its own', async () => {
    const t = await team()
    await used(t.teamId, 'requests', 85)
    await used(t.teamId, 'sessions', 100)
    const sent = await sendUsageNotices()
    expect(sent.map(n => `${n.meter}:${n.threshold}`).sort()).toEqual(['requests:80', 'sessions:100'])
  })

  it('allows notices again in a new month', async () => {
    const t = await team()
    const last = new Date()
    last.setUTCDate(1)
    last.setUTCMonth(last.getUTCMonth() - 1)
    const lastPeriod = last.toISOString().slice(0, 7)
    await used(t.teamId, 'requests', 100, lastPeriod)
    expect((await sendUsageNotices({ now: new Date(`${lastPeriod}-28T12:00:00Z`) })).map(n => n.threshold)).toEqual([100])
    await used(t.teamId, 'requests', 90)
    const sent = await sendUsageNotices()
    expect(sent.map(n => [n.period, n.threshold])).toEqual([[new Date().toISOString().slice(0, 7), 80]])
  })

  it('mails again after longer and longer waits when nobody was reached, and gives up after a day', async () => {
    const t = await team()
    await used(t.teamId, 'requests', 100)
    const start = new Date(`${new Date().toISOString().slice(0, 7)}-10T12:00:00Z`).getTime()
    const attempts: number[] = []
    let minute = 0
    let arrives = false
    const mail = (async () => {
      attempts.push(minute)
      return [arrives ? { channel: 'email', success: true } : { channel: 'email', success: false, error: new Error('user unknown') }]
    }) as never
    const scan = async (at: number) => {
      minute = at
      return (await sendUsageNotices({ now: new Date(start + at * 60_000), mail })).filter(n => n.teamId === t.teamId)
    }
    for (let at = 0; at <= 2 * 24 * 60; at += 5)
      expect(await scan(at)).toEqual([])
    // Two members each time.
    expect([...new Set(attempts)]).toEqual([0, 5, 10, 20, 40, 80, 160, 320, 640, 1280])
    expect(attempts).toHaveLength(20)
    // The webhooks heard of it once, though no mail arrived.
    expect(events.filter(e => e.teamId === t.teamId)).toEqual([{ teamId: t.teamId, threshold: 100 }])

    // A mail server that is back reaches them at the next try, once.
    const later = await team()
    await used(later.teamId, 'requests', 100)
    attempts.length = 0
    const scanLater = async (at: number) => {
      minute = at
      return (await sendUsageNotices({ now: new Date(start + at * 60_000), mail })).filter(n => n.teamId === later.teamId)
    }
    expect(await scanLater(0)).toEqual([])
    arrives = true
    expect(await scanLater(1)).toEqual([])
    expect(await scanLater(5)).toMatchObject([{ teamId: later.teamId, threshold: 100, recipients: 2 }])
    expect(await scanLater(10)).toEqual([])
    expect([...new Set(attempts)]).toEqual([0, 5])
    expect((await notices(later.teamId)).map(n => [n.threshold, Boolean(n.sent_at)])).toEqual([[80, false], [100, true]])
  })

  it('never turns off the 100% notice, only the early warning', async () => {
    const t = await team()
    await db.updateTable('teams').set({ usage_warnings: false } as never).where('id', '=', t.teamId).execute()
    await used(t.teamId, 'requests', 90)
    expect(await sendUsageNotices()).toEqual([])
    expect(sentEmails()).toHaveLength(0)
    await used(t.teamId, 'requests', 100)
    expect((await sendUsageNotices()).map(n => n.threshold)).toEqual([100])
    // The skipped 80% notice is recorded unmailed, so turning warnings back on never sends it late.
    expect((await notices(t.teamId)).map(n => [n.threshold, Boolean(Number(n.mailed))])).toEqual([[80, false], [100, true]])
  })

  it('sends nothing for an unlimited meter or a team without usage', async () => {
    const t = await team()
    const sessions = plan('free').limits.sessions
    try {
      plan('free').limits.sessions = null
      invalidateEntitlements()
      await used(t.teamId, 'sessions', 1_000_000)
      expect(await sendUsageNotices()).toEqual([])
    }
    finally {
      plan('free').limits.sessions = sessions
      invalidateEntitlements()
    }
  })

  it('tells a Free team what happens at the cap, and a paid team the overage rate and projected cost', () => {
    const resetAt = new Date('2027-01-01T00:00:00Z')
    const free = usageThresholdReached({ plan: 'free', meter: 'requests', threshold: 80, used: 8_000, limit: 10_000, resetAt, overage: false, overageCentsPerUnit: null, projectedOverage: null })
    expect(free.body).toContain('refused with HTTP 429')
    expect(free.body).toContain('January 1, 2027')
    expect(free.action?.url).toBe(config.mapshq.quota.upgradeUrl)

    const pro = usageThresholdReached({ plan: 'pro', meter: 'sessions', threshold: 100, used: 100_000, limit: 100_000, resetAt, overage: true, overageCentsPerUnit: 0.15, projectedOverage: 20_000 })
    expect(pro.body).toContain('$1.50 per 1,000 typeahead sessions')
    expect(pro.body).toContain('about 20,000 typeahead sessions over, roughly $30.00')
    expect(pro.action?.url).toBe(config.mapshq.quota.billingUrl)
  })

  it('pushes the notice once to each device of the members it mails that takes quota alerts (#137)', async () => {
    const t = await team()
    const userId = async (role: keyof typeof t.emails) => Number((await db.selectFrom('users').select('id').where('email', '=', t.emails[role]).executeTakeFirst() as { id: number }).id)
    const owner = await userId('owner')
    const billing = await userId('billing')
    const viewer = await userId('viewer')
    const device = (user: number, platform: 'ios' | 'android', token: string, alertsQuota = true) =>
      db.insertInto('devices').values({ user_id: user, team_id: t.teamId, platform, token, alerts_quota: alertsQuota, alerts_incidents: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() } as never).execute()
    await device(owner, 'ios', `owner-phone-${t.teamId}-0123456789`)
    await device(owner, 'android', `owner-tablet-${t.teamId}-0123456789`, false)
    await device(billing, 'android', `billing-phone-${t.teamId}-0123456789`)
    await device(viewer, 'ios', `viewer-phone-${t.teamId}-0123456789`)

    const push = await import('@stacksjs/push')
    const sent: Array<{ to: string | string[], title?: string, driver?: string }> = []
    const spy = spyOn(push, 'send').mockImplementation((async (to: string | string[], notification: { title?: string }, options?: { driver?: string }) => {
      sent.push({ to, title: notification.title, driver: options?.driver })
      return { success: true, provider: options?.driver ?? 'expo', message: 'sent' }
    }) as never)
    try {
      await used(t.teamId, 'requests', 80)
      expect((await sendUsageNotices()).filter(n => n.teamId === t.teamId)).toHaveLength(1)
      expect(sent.map(s => [s.to, s.driver]).sort()).toEqual([
        [`billing-phone-${t.teamId}-0123456789`, 'fcm'],
        [`owner-phone-${t.teamId}-0123456789`, 'apns'],
      ])
      expect(sent.every(s => s.title === 'MapsHQ requests at 80%')).toBe(true)
      // And kept on the Alerts screen of each member it mailed, once, unread.
      const kept = await db.selectFrom('notifications').select(['user_id', 'type', 'read_at']).where('user_id', 'in', [owner, billing, viewer]).execute() as Array<{ user_id: number, type: string, read_at: string | null }>
      expect(kept.map(k => [Number(k.user_id), k.type, k.read_at]).sort()).toEqual([[billing, 'quota_threshold', null], [owner, 'quota_threshold', null]].sort())
      // Nothing more until the next threshold.
      expect((await sendUsageNotices()).filter(n => n.teamId === t.teamId)).toEqual([])
      expect(sent).toHaveLength(2)
      expect(await db.selectFrom('notifications').select('id').where('user_id', 'in', [owner, billing]).execute()).toHaveLength(2)
    }
    finally {
      spy.mockRestore()
    }
  })
})
