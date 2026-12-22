import { beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { Feature } from '@stacksjs/feature-flags'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { flushRequestStats, recordRequest, resetRequestStats } from '../../app/Billing/request-stats'
import Project from '../../app/Models/Project'
import Team from '../../app/Models/Team'
import { teamScope } from '../../app/Support/features'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }

async function verifiedUser(email: string): Promise<{ id: number }> {
  const user = await User.create({ name: email.split('@')[0], email, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return user
}

let staff: { id: number }
let customer: { id: number }
let dogfoodTeam: { id: number }
let dogfoodProject: { id: number }

describe('admin dogfood tracking (#113)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    resetRequestStats()
    staff = await verifiedUser('ops@mapshq.org')
    customer = await verifiedUser('cust@example.test')
    dogfoodTeam = await Team.create({ name: 'Wildloop Internal' })
    await Team.create({ name: 'Ordinary Customer' })
    dogfoodProject = await Project.create({ teamId: dogfoodTeam.id, name: 'wildloop-prod', slug: 'wildloop-prod', uuid: crypto.randomUUID() })
    await Feature.for(teamScope(dogfoodTeam.id)).activate('internal-account')

    const now = new Date()
    for (let i = 0; i < 9; i++) {
      recordRequest({
        teamId: Number(dogfoodTeam.id),
        projectId: Number(dogfoodProject.id),
        keyId: 101,
        endpoint: 'suggest_sessions',
        status: 200,
        durationMs: 20,
        country: 'US',
        at: now,
      })
    }
    recordRequest({
      teamId: Number(dogfoodTeam.id),
      projectId: Number(dogfoodProject.id),
      keyId: 101,
      endpoint: 'suggest_sessions',
      status: 503,
      durationMs: 120,
      country: 'US',
      at: now,
    })
    await flushRequestStats()
  }, 60_000)

  it('requires staff access and returns only internal-account teams with projects and 30-day stats', async () => {
    expect((await http.get('/api/admin/dogfood')).status).toBe(401)
    expect((await actingAs(customer).get('/api/admin/dogfood')).status).toBe(403)

    const res = await actingAs(staff).get('/api/admin/dogfood')
    expect(res.status).toBe(200)
    const body = await res.json() as {
      accounts: Array<{
        teamName: string
        projects: Array<{ name: string }>
        requests30d: number
        errors5xx30d: number
        errorRate: number
        medianLatencyMs: number | null
        p95LatencyMs: number | null
        p95Over: boolean
      }>
    }
    expect(body.accounts).toHaveLength(1)
    expect(body.accounts[0]!.teamName).toBe('Wildloop Internal')
    expect(body.accounts[0]!.projects.map(p => p.name)).toEqual(['wildloop-prod'])
    expect(body.accounts[0]!.requests30d).toBe(10)
    expect(body.accounts[0]!.errors5xx30d).toBe(1)
    expect(body.accounts[0]!.errorRate).toBe(0.1)
    expect(body.accounts[0]!.medianLatencyMs).toBeGreaterThan(10)
    expect(body.accounts[0]!.medianLatencyMs).toBeLessThanOrEqual(25)
    // Nine answers took 20 ms and one 120 ms, so the p95 is in the slow one's bucket.
    expect(body.accounts[0]!.p95LatencyMs).toBeGreaterThan(100)
    expect(body.accounts[0]!.p95Over).toBe(false)
  })
})
