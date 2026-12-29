import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { db } from '@stacksjs/database'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { settingsApi } from '../../../resources/components/SettingsApi'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The team switcher in the dashboard sidebar (#125): it loads the person's
 * teams from `GET /api/team`, marks the current one with their role in each,
 * and switches with `POST /api/teams/{id}/switch` before reloading. The props
 * it took before (`team`, `teams` as { name, href }) still render.
 */

const COMPONENT = 'resources/components/TeamSwitcher.stx'
const PAGE = 'resources/views/dashboard/settings/index.stx'

describe('team switcher (#125): rendering', () => {
  let page: string
  let component: string
  let withProps: string
  const dir = mkdtempSync(join(tmpdir(), 'team-switcher-'))

  beforeAll(async () => {
    const options = await loadStxConfig(process.cwd())
    page = await renderTemplate(PAGE, { options })
    component = await Bun.file(COMPONENT).text()
    const probe = join(dir, 'probe.stx')
    writeFileSync(probe, `<TeamSwitcher team="Acme Co" :teams="[{ name: 'Acme Co', href: '/dashboard?team=1' }, { name: 'Globex', href: '/dashboard?team=2' }]" />\n`)
    withProps = await renderTemplate(probe, { options })
  }, 120_000)

  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('renders in the dashboard layout without any props from the page', () => {
    expect(page).toContain('data-team-switcher')
    expect(page).toContain('data-team-switcher="teams"')
    expect(page).toContain('data-team-switcher="create"')
    expect(page).toContain('Create a team')
  })

  it('loads the teams on the client, switches and creates teams through framework routes, then reloads', () => {
    expect(component).toContain('sendSettingsRequest(settingsApi.teamContext())')
    expect(component).toContain('sendSettingsRequest(settingsApi.switchTeam(item.id))')
    expect(component).toContain('sendSettingsRequest(settingsApi.createTeam(name))')
    expect(component).toContain('location.reload()')
    // The bundle the browser runs carries the request definitions.
    expect(page).toContain('// resources/components/SettingsApi.ts')
    expect(settingsApi.teamContext()).toEqual({ method: 'GET', path: '/api/team' })
    expect(settingsApi.switchTeam(9)).toEqual({ method: 'POST', path: '/api/teams/9/switch', body: {} })
    expect(settingsApi.createTeam('Northstar Maps')).toEqual({ method: 'POST', path: '/api/teams', body: { name: 'Northstar Maps' } })
  })

  it('lists each team with the role held in it and marks the current one', () => {
    expect(component).toContain('<div :for="item in list()" :key="item.id" class="contents">')
    expect(component).toContain('{{ roleLabel(item.role) }}')
    expect(component).toContain('<span :if="item.current" class="shrink-0 size-4 text-accent i-hugeicons-tick-02" aria-label="Current team"></span>')
    expect(component).toContain('if (item.current || switching())')
  })

  it('still renders the team and teams it is given as props', () => {
    expect(withProps).toContain('data-team-switcher')
    expect(withProps).toMatch(/:text="current\(\)\.name \|\| 'Loading\.\.\.'">Acme Co</)
    expect(withProps).toMatch(/:text="badge\(\)"[^>]*>A</)
    expect(withProps).toContain('{"name":"Globex","href":"/dashboard?team=2"}')
  })
})

describe('team switcher (#125): the endpoints behind it', () => {
  let person: { id: number }
  let acme: number
  let globex: number
  let elsewhere: number

  beforeAll(async () => {
    await refreshDatabase()
    person = await User.create({ name: 'Switcher Person', email: 'person@switcher.test', password: 'correct horse battery staple' })
    const other = await User.create({ name: 'Other Person', email: 'other@switcher.test', password: 'correct horse battery staple' })
    acme = Number((await Team.create({ name: 'Acme Switch' })).id)
    globex = Number((await Team.create({ name: 'Globex Switch' })).id)
    elsewhere = Number((await Team.create({ name: 'Elsewhere Switch' })).id)
    await TeamMember.create({ team_id: acme, user_id: person.id, role: 'owner', status: 'active' })
    await TeamMember.create({ team_id: globex, user_id: person.id, role: 'viewer', status: 'active' })
    await TeamMember.create({ team_id: elsewhere, user_id: other.id, role: 'owner', status: 'active' })
  }, 60_000)

  it('lists every team of the person with their role, one of them current', async () => {
    const res = await actingAs(person).get('/api/team')
    expect(res.status).toBe(200)
    const { data } = await res.json() as { data: any }
    expect(data.teams.map((t: any) => [t.name, t.role])).toEqual([['Acme Switch', 'owner'], ['Globex Switch', 'viewer']])
    expect(data.teams.filter((t: any) => t.current)).toHaveLength(1)
    expect(data.teams.find((t: any) => t.current).id).toBe(data.team.id)
  })

  it('switches the current team, and the next GET /api/team follows it with the role held there', async () => {
    const switched = await actingAs(person).post(`/api/teams/${globex}/switch`)
    expect(switched.status).toBe(200)
    expect(await switched.json()).toMatchObject({ teamId: globex, role: 'viewer' })
    const cookie = (switched.headers.get('set-cookie') ?? '').split(';')[0]!
    expect(cookie).toContain(`=${globex}`)

    const { data } = await (await actingAs(person).withHeaders({ cookie }).get('/api/team')).json() as { data: any }
    expect(data.team).toMatchObject({ id: globex, name: 'Globex Switch' })
    expect(data.role).toBe('viewer')
    expect(data.teams.find((t: any) => t.current).id).toBe(globex)
  })

  it('refuses a team the person is not in, without saying whether it exists', async () => {
    expect((await actingAs(person).post(`/api/teams/${elsewhere}/switch`)).status).toBe(403)
    const missing = Number((await db.selectFrom('teams').select(db.fn.max('id').as('id')).executeTakeFirst() as { id: number }).id) + 100
    expect((await actingAs(person).post(`/api/teams/${missing}/switch`)).status).toBe(403)
  })

  it('creates a team through POST /api/teams, assigns the caller as owner, and lands them in it (#444)', async () => {
    const created = await actingAs(person).post('/api/teams', { name: 'Northstar Maps' })
    expect(created.status).toBe(201)
    const body = await created.json() as { id: number, name: string, role: string, current: boolean }
    expect(body).toMatchObject({ name: 'Northstar Maps', role: 'owner', current: true })
    expect(body.id).toBeGreaterThan(0)

    const cookie = (created.headers.get('set-cookie') ?? '').split(';')[0]!
    expect(cookie).toContain(`=${body.id}`)

    const { data } = await (await actingAs(person).withHeaders({ cookie }).get('/api/team')).json() as { data: any }
    expect(data.team).toMatchObject({ id: body.id, name: 'Northstar Maps' })
    expect(data.role).toBe('owner')
    expect(data.teams.find((t: any) => t.id === body.id)).toMatchObject({ name: 'Northstar Maps', role: 'owner', current: true })
  })

  it('refuses an empty team name with 422 on POST /api/teams (#444)', async () => {
    const blank = await actingAs(person).post('/api/teams', { name: '   ' })
    expect(blank.status).toBe(422)
    const body = await blank.json() as { errors?: { name?: string[] } }
    expect(body.errors?.name?.length).toBeGreaterThan(0)
  })
})
