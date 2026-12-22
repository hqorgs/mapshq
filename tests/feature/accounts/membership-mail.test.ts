import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { actingAs, emailsTo, mailFake, restoreMail, sentEmails } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { mailMembership } from '../../../app/Support/team-mail'
import { setNoticePreferences } from '../../../app/Support/team-notices'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * Membership changes made through the framework's team routes reach the people
 * they concern (#105): a member hears about their own role and removal, the
 * managers hear who left, and both sides of an ownership transfer hear it.
 */
describe('team membership emails (#105)', () => {
  type Name = 'owner' | 'admin' | 'member' | 'leaver' | 'outcast'
  const people = {} as Record<Name, { id: number, email: string, row: number }>
  let teamId: number

  const subjects = (name: Name) => emailsTo(people[name].email).map(mail => String(mail.subject))
  async function settled(check: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !check(); i++)
      await Bun.sleep(10)
  }

  beforeAll(async () => {
    await refreshDatabase()
    await bootAppListeners({ base: process.cwd() })
    const team = await Team.create({ name: 'Mail Co' })
    teamId = Number(team.id)
    const roles: Record<Name, string> = { owner: 'owner', admin: 'admin', member: 'member', leaver: 'member', outcast: 'viewer' }
    for (const name of Object.keys(roles) as Name[]) {
      const user = await User.create({ name: `Mail ${name}`, email: `${name}@membership.test`, password: 'correct horse battery staple' })
      await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
      const row = await TeamMember.create({ team_id: team.id, user_id: user.id, role: roles[name], status: 'active' })
      people[name] = { id: Number(user.id), email: String(user.email), row: Number(row.id) }
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
  }, 60_000)

  beforeEach(() => {
    mailFake()
  })

  afterAll(() => restoreMail())

  it('tells a member their role changed, and nobody else', async () => {
    expect((await actingAs(people.owner).patch(`/api/teams/${teamId}/members/${people.member.row}`, { role: 'viewer' })).status).toBe(200)
    await settled(() => subjects('member').length > 0)
    expect(subjects('member')).toEqual(['Your role in Mail Co is now Viewer'])
    expect(sentEmails()).toHaveLength(1)
  })

  it('tells someone they were removed, not the managers', async () => {
    expect((await actingAs(people.owner).delete(`/api/teams/${teamId}/members/${people.outcast.row}`)).status).toBeLessThan(300)
    await settled(() => subjects('outcast').length > 0)
    expect(subjects('outcast')).toEqual(['You were removed from Mail Co'])
    expect(sentEmails()).toHaveLength(1)
  })

  it('tells the managers someone left, not the person who did', async () => {
    expect((await actingAs(people.leaver).post(`/api/teams/${teamId}/leave`, {})).status).toBeLessThan(300)
    await settled(() => subjects('owner').length > 0 && subjects('admin').length > 0)
    expect(subjects('owner')).toEqual(['Mail leaver left Mail Co'])
    expect(subjects('admin')).toEqual(['Mail leaver left Mail Co'])
    expect(subjects('leaver')).toEqual([])
  })

  it('tells the managers who keep the notice on that someone joined', async () => {
    await setNoticePreferences(people.admin.id, { team_members: false })
    try {
      expect(await mailMembership(teamId, people.member.id, { kind: 'joined', role: 'member' })).toBe(1)
      expect(subjects('owner')).toEqual(['Mail member joined Mail Co'])
      expect(subjects('admin')).toEqual([])
      expect(subjects('member')).toEqual([])
    }
    finally {
      await setNoticePreferences(people.admin.id, { team_members: true })
    }
  })

  it('tells both sides of an ownership transfer', async () => {
    expect((await actingAs(people.owner).post(`/api/teams/${teamId}/transfer-ownership`, { user_id: people.admin.id, password: 'correct horse battery staple' })).status).toBe(200)
    await settled(() => subjects('owner').length > 0 && subjects('admin').length > 0)
    expect(subjects('admin')).toEqual(['You now own Mail Co'])
    expect(subjects('owner')).toEqual(['Mail Co now belongs to Mail admin'])
  })
})
