import { beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { recordTermsAcceptance } from '../../app/Legal/terms'
import Team from '../../app/Models/Team'
import { quotaThresholdPush, statusIncidentPush } from '../../app/Notifications/QuotaThreshold'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

let alice: { id: number }
let bob: { id: number }

describe('companion mobile device registration (#137)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    alice = await User.create({ name: 'Alice', email: 'alice@mobile.test', password: 'correct horse battery staple' })
    const teamA = await Team.create({ name: 'Alice Mobile' })
    await TeamMember.create({ team_id: teamA.id, user_id: alice.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(teamA.id, config.mapshq.legal.termsVersion)

    bob = await User.create({ name: 'Bob', email: 'bob@mobile.test', password: 'correct horse battery staple' })
    const teamB = await Team.create({ name: 'Bob Mobile' })
    await TeamMember.create({ team_id: teamB.id, user_id: bob.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(teamB.id, config.mapshq.legal.termsVersion)
  }, 60_000)

  it('requires auth, validates platform/token, upserts idempotently, and scopes deletion to owner', async () => {
    expect((await http.post('/api/devices', { body: { platform: 'ios', token: 'a'.repeat(32) } })).status).toBe(401)
    expect((await actingAs(alice).post('/api/devices', { platform: 'windows', token: 'a'.repeat(32) })).status).toBe(422)
    expect((await actingAs(alice).post('/api/devices', { platform: 'ios', token: 'short' })).status).toBe(422)

    const token = 'apns-device-token-1234567890abcdef'
    const created = await actingAs(alice).post('/api/devices', { platform: 'ios', token, appVersion: '1.0.0', alertsQuota: true, alertsIncidents: false })
    expect(created.status).toBe(201)
    const { data: first } = await created.json() as { data: { id: number, platform: string, alertsIncidents: boolean } }
    expect(first.platform).toBe('ios')
    expect(first.alertsIncidents).toBe(false)

    // Re-registering the same (platform, token) updates preferences without duplicating.
    const updated = await actingAs(alice).post('/api/devices', { platform: 'ios', token, appVersion: '1.0.1', alertsQuota: true, alertsIncidents: true })
    expect(updated.status).toBe(200)
    const { data: second } = await updated.json() as { data: { id: number, alertsIncidents: boolean, appVersion: string } }
    expect(second.id).toBe(first.id)
    expect(second.alertsIncidents).toBe(true)
    expect(second.appVersion).toBe('1.0.1')

    const listed = await (await actingAs(alice).get('/api/devices')).json() as { data: Array<{ id: number }> }
    expect(listed.data).toHaveLength(1)

    // Another user cannot delete Alice's device.
    expect((await actingAs(bob).delete(`/api/devices/${first.id}`)).status).toBe(404)
    expect((await actingAs(alice).delete(`/api/devices/${first.id}`)).status).toBe(200)
  })

  it('formats concise quota-threshold and incident push notification payloads', () => {
    const quota = quotaThresholdPush({
      plan: 'free',
      meter: 'sessions',
      threshold: 100,
      used: 10_000,
      limit: 10_000,
      resetAt: new Date('2027-01-01T00:00:00Z'),
      overage: false,
      overageCentsPerUnit: null,
      projectedOverage: null,
    })
    expect(quota.subject).toContain('limit reached')
    expect(quota.body).toContain('429')

    const inc = statusIncidentPush({ id: 'inc-1', title: 'Elevated latency on EU search', status: 'investigating' })
    expect(inc.subject).toBe('MapsHQ status: investigating')
    expect(inc.body).toContain('Elevated latency')
  })
})
