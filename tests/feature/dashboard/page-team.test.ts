import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { createRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { refreshDatabase } from '@stacksjs/testing/database'
import { pageTeamId } from '../../../app/Support/page-team'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * Dashboard pages name the current team for the browser error reporter (#101);
 * marketing pages never do.
 */

const PAGE = 'resources/views/dashboard/settings/index.stx'
const globals = globalThis as { requestContext?: unknown }

let member: { id: number }
let loner: { id: number }
let first: number
let second: number
let foreign: number

function contextFor(user: { id: number } | null, activeTeam?: number) {
  return createRequestContext(() => ({
    cookies: activeTeam ? { active_team: String(activeTeam) } : {},
    stxContext: { auth: { user, check: user !== null, guest: user === null, id: user?.id ?? null }, csrf: '', errors: {}, old: {}, notice: '', formError: '', env: 'testing' },
  }))
}

async function render(page: string): Promise<string> {
  return await renderTemplate(page, { options: await loadStxConfig(process.cwd()) })
}

beforeAll(async () => {
  await refreshDatabase()
  const user = async (name: string) => await User.create({ name, email: `${name}@page-team.test`, password: 'not-a-real-password' })
  const team = async (name: string) => Number((await Team.create({ name })).id)
  const one = await user('member')
  const two = await user('loner')
  member = { id: Number(one.id) }
  loner = { id: Number(two.id) }
  first = await team('First')
  second = await team('Second')
  foreign = await team('Foreign')
  await TeamMember.create({ team_id: first, user_id: member.id, role: 'owner', status: 'active' })
  await TeamMember.create({ team_id: second, user_id: member.id, role: 'member', status: 'active' })
}, 120_000)

afterEach(() => {
  delete globals.requestContext
})

describe('the team of a dashboard page (#101)', () => {
  it('is the team picked in the switcher', async () => {
    expect(await pageTeamId(contextFor(member, second))).toBe(second)
    expect(await pageTeamId(contextFor(member, first))).toBe(first)
  })

  it('is never a team the person is not a member of', async () => {
    expect(await pageTeamId(contextFor(member, foreign))).toBe(first)
  })

  it('is empty for a visitor, for someone without a team, and without a request', async () => {
    expect(await pageTeamId(contextFor(null, first))).toBeNull()
    expect(await pageTeamId(contextFor(loner, first))).toBeNull()
    expect(await pageTeamId(undefined)).toBeNull()
  })

  it('is on the dashboard page as the tag the reporter reads', async () => {
    globals.requestContext = contextFor(member, second)
    expect(await render(PAGE)).toContain(`<meta name="monitoring:tag:team" content="${second}">`)
  }, 120_000)

  it('is left off for a visitor, and off marketing pages for everyone', async () => {
    globals.requestContext = contextFor(null)
    expect(await render(PAGE)).not.toContain('monitoring:tag')
    globals.requestContext = contextFor(member, second)
    expect(await render('resources/views/pricing.stx')).not.toContain('monitoring:tag')
  }, 120_000)
})
