import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * StatusHQ incidents on the companion app (#137, #106): StatusHQ's webhook
 * notification channel posts each incident opened and resolved to
 * `POST /api/webhooks/statushq` with the shared secret as a bearer token, and
 * every device that takes incident alerts hears it once.
 */

const SECRET = 'statushq-webhook-test-secret'
const monitoring = config.mapshq.monitoring as { webhookSecret: string }
const incident = (event: string, id = 41) => ({
  event,
  severity: 'critical',
  subject: 'MapsHQ suggest (eu) is down',
  message: 'The EU suggest probe failed from 3 regions.',
  monitor: { id: 7, name: 'MapsHQ suggest (eu)', url: 'https://api.mapshq.org/v1/suggest' },
  incident: { id, status: event === 'incident.resolved' ? 'resolved' : 'open', started_at: '2026-12-20T21:00:00Z' },
})
const post = (body: unknown, secret: string | null = SECRET) =>
  http.post('/api/webhooks/statushq', { body: body as Record<string, unknown>, headers: secret === null ? {} : { Authorization: `Bearer ${secret}` } })

describe('StatusHQ incidents pushed to the companion app (#137)', () => {
  const users: Record<string, { id: number }> = {}
  const sent: Array<{ to: string | string[], title?: string, body?: string, driver?: string }> = []
  let spy: { mockRestore: () => void }

  beforeAll(async () => {
    await refreshDatabase()
    const device = async (name: string, platform: 'ios' | 'android', alertsIncidents: boolean) => {
      const team = await Team.create({ name: `${name} Co` })
      const user = await User.create({ name, email: `${name.toLowerCase()}@incident.test`, password: 'correct horse battery staple' })
      await TeamMember.create({ team_id: team.id, user_id: user.id, role: 'owner', status: 'active' })
      users[name] = user
      await db.insertInto('devices').values({ user_id: user.id, team_id: team.id, platform, token: `${name.toLowerCase()}-device-token-0123456789`, alerts_quota: true, alerts_incidents: alertsIncidents, created_at: new Date().toISOString(), updated_at: new Date().toISOString() } as never).execute()
    }
    await device('Ada', 'ios', true)
    await device('Ben', 'android', true)
    await device('Cy', 'ios', false)

    const push = await import('@stacksjs/push')
    spy = spyOn(push, 'send').mockImplementation((async (to: string | string[], notification: { title?: string, body: string }, options?: { driver?: string }) => {
      sent.push({ to, title: notification.title, body: notification.body, driver: options?.driver })
      return { success: true, provider: options?.driver ?? 'expo', message: 'sent' }
    }) as never)
  }, 60_000)

  beforeEach(() => {
    sent.length = 0
    monitoring.webhookSecret = SECRET
  })

  afterAll(() => {
    spy.mockRestore()
    monitoring.webhookSecret = ''
  })

  it('answers 503 until a secret is configured, and 401 to a wrong or missing one', async () => {
    monitoring.webhookSecret = ''
    expect((await post(incident('incident.opened'))).status).toBe(503)
    monitoring.webhookSecret = SECRET
    expect((await post(incident('incident.opened'), null)).status).toBe(401)
    expect((await post(incident('incident.opened'), 'not-the-secret')).status).toBe(401)
    expect(sent).toEqual([])
  })

  it('pushes an opened incident once to every device that takes incident alerts', async () => {
    const response = await post(incident('incident.opened'))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ pushed: 2 })
    expect(sent.map(s => [s.to, s.driver]).sort()).toEqual([
      ['ada-device-token-0123456789', 'apns'],
      ['ben-device-token-0123456789', 'fcm'],
    ])
    expect(sent.every(s => s.title === 'MapsHQ status: open' && s.body === 'MapsHQ suggest (eu) is down')).toBe(true)

    // StatusHQ retrying the same delivery rings nobody twice.
    expect(await (await post(incident('incident.opened'))).json()).toMatchObject({ pushed: 0, duplicate: true })
    expect(sent).toHaveLength(2)
  })

  it('pushes the resolution as its own alert', async () => {
    expect(await (await post(incident('incident.resolved'))).json()).toMatchObject({ pushed: 2 })
    expect(sent.every(s => s.title === 'MapsHQ status: resolved')).toBe(true)
  })

  it('accepts and ignores a notice that is not an incident, such as a certificate warning', async () => {
    const response = await post({ severity: 'warning', subject: 'Certificate expires in 14 days', message: 'api.mapshq.org' })
    expect(response.status).toBe(202)
    expect(sent).toEqual([])
  })

  it('lists each incident on the Alerts screen of those who take incident alerts, unread until marked', async () => {
    type Alert = { id: number, kind: string, title: string, body: string, read: boolean }
    const list = async (who: string) => (await (await actingAs(users[who]!).get('/api/alerts')).json() as { data: Alert[] }).data
    const ada = await list('Ada')
    expect(ada.map(a => [a.kind, a.title, a.read])).toEqual([
      ['status_incident', 'MapsHQ status: resolved', false],
      ['status_incident', 'MapsHQ status: open', false],
    ])
    expect(ada[0]!.body).toBe('MapsHQ suggest (eu) is down')
    expect(await list('Cy')).toEqual([])

    expect((await actingAs(users.Ben!).post(`/api/alerts/${ada[0]!.id}/read`)).status).toBe(404)
    expect((await actingAs(users.Ada!).post(`/api/alerts/${ada[0]!.id}/read`)).status).toBe(200)
    expect((await list('Ada')).map(a => a.read)).toEqual([true, false])
    expect((await http.get('/api/alerts')).status).toBe(401)
  })
})
