import { beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { actingAs, featureTest } from '@stacksjs/testing'
import { flushUsage } from '../../../app/Billing/meter'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { freshBillingState } from '../../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The billing form's address lookup (#123): MapsHQ's own suggest, answered as
 * the form's fields with each country's own first line, for owners and
 * billing members only, and never metered.
 */

interface Suggestion { text: string, line1: string, line2: string, city: string, postal_code: string, state: string, country: string }

let team: { id: number }
let owner: { id: number }
let developer: { id: number }

async function member(role: string, teamId: number, name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@address-suggest.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  await TeamMember.create({ team_id: teamId, user_id: user.id, role, status: 'active' })
  return user
}

async function lookup(query: Record<string, string>, as: { id: number } = owner): Promise<Suggestion[]> {
  const response = await actingAs(as).get(`/api/billing/address/suggest?${new URLSearchParams(query)}`)
  expect(response.status).toBe(200)
  return (await response.json() as { data: Suggestion[] }).data
}

describe('billing address lookup (#123)', () => {
  beforeAll(async () => {
    await freshBillingState('address-suggest')
    team = await Team.create({ name: 'Address Co' })
    owner = await member('owner', team.id, 'AddressOwner')
    developer = await member('member', team.id, 'AddressDeveloper')
    await recordTermsAcceptance(team.id, currentTermsVersion())
  }, 60_000)

  it('answers with the form\'s fields, the first line in the country\'s own order', async () => {
    const [white] = await lookup({ q: '1600 pennsylvania avenue nw' })
    expect(white).toMatchObject({ line1: '1600 Pennsylvania Avenue NW', line2: '', city: 'Washington', postal_code: '20500', country: 'US' })
    expect(white!.text).toContain('Pennsylvania Avenue NW')

    const [berlin] = await lookup({ q: 'hauptstraße 12', country: 'de' })
    expect(berlin).toMatchObject({ line1: 'Hauptstraße 12', city: 'Berlin', postal_code: '10827', country: 'DE' })

    const [downing] = await lookup({ q: '10 downing street', country: 'GB' })
    expect(downing).toMatchObject({ line1: '10 Downing Street', city: 'London', postal_code: 'SW1A 2AA', country: 'GB' })
  })

  it('keeps to the form\'s country, and ignores one MapsHQ does not cover', async () => {
    expect(await lookup({ q: 'pennsylvania avenue', country: 'GB' })).toEqual([])
    expect((await lookup({ q: 'pennsylvania avenue', country: 'ZZ' })).length).toBeGreaterThan(0)
  })

  it('waits for three characters and refuses a query longer than suggest takes', async () => {
    expect(await lookup({ q: 'pe' })).toEqual([])
    expect(await lookup({ q: '   ' })).toEqual([])
    expect((await actingAs(owner).get(`/api/billing/address/suggest?q=${'a'.repeat(1000)}`)).status).toBe(422)
  })

  it('is never metered', async () => {
    await flushUsage()
    const counted = async () => [
      await db.selectFrom('usage_daily').selectAll().where('team_id', '=', team.id).execute(),
      await db.selectFrom('request_stats').selectAll().where('team_id', '=', team.id).execute(),
    ]
    const before = await counted()
    await lookup({ q: '1600 pennsylvania' })
    await lookup({ q: 'downing street' })
    await flushUsage()
    expect(await counted()).toEqual(before)
  })

  it('answers only the team\'s owners and billing members', async () => {
    expect((await actingAs(developer).get('/api/billing/address/suggest?q=downing')).status).toBe(403)
    expect((await featureTest().get('/api/billing/address/suggest?q=downing')).status).toBe(401)
  })
})
