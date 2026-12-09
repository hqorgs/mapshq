import { beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { Feature } from '@stacksjs/feature-flags'
import { actingAs, http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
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

describe('admin dogfood tracking (#113)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    staff = await verifiedUser('ops@mapshq.org')
    customer = await verifiedUser('cust@example.test')
    dogfoodTeam = await Team.create({ name: 'Wildloop Internal' })
    await Team.create({ name: 'Ordinary Customer' })
    await Project.create({ teamId: dogfoodTeam.id, name: 'wildloop-prod', slug: 'wildloop-prod', uuid: crypto.randomUUID() })
    await Feature.for(teamScope(dogfoodTeam.id)).activate('internal-account')
  }, 60_000)

  it('requires staff access and returns only internal-account teams with their projects', async () => {
    expect((await http.get('/api/admin/dogfood')).status).toBe(401)
    expect((await actingAs(customer).get('/api/admin/dogfood')).status).toBe(403)

    const res = await actingAs(staff).get('/api/admin/dogfood')
    expect(res.status).toBe(200)
    const body = await res.json() as { accounts: Array<{ teamName: string, projects: Array<{ name: string }> }> }
    expect(body.accounts).toHaveLength(1)
    expect(body.accounts[0]!.teamName).toBe('Wildloop Internal')
    expect(body.accounts[0]!.projects.map(p => p.name)).toEqual(['wildloop-prod'])
  })
})
