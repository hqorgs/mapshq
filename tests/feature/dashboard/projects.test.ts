import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, verifyApiKeyValue } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { clearProjectTeamCache } from '../../../app/Support/projects'
import { roleCan } from '../../../app/Support/team-permissions'
import { dashboardGroups } from '../../../resources/data/navigation'
import { clientData } from './client-data'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The projects page (#125): what it renders, and every request it makes to
 * `/api/projects`: listing with archived projects flagged, creating,
 * renaming, archiving (which revokes the project's keys) and restoring, and
 * the team's default project from `/api/team`. `keys.view` lists projects;
 * `projects.manage` changes them.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'
interface Project { uuid: string, name: string, slug: string, archived_at: string | null, created_at: string | null }

const PAGE = 'resources/views/dashboard/projects.stx'

async function renderPage(): Promise<string> {
  return renderTemplate(PAGE, { options: await loadStxConfig(process.cwd()) })
}

describe('projects page (#125): rendering', () => {
  let html: string

  beforeAll(async () => {
    html = await renderPage()
  }, 120_000)

  it('renders on the dashboard layout with the projects nav item active, behind auth', async () => {
    expect(html).toContain('<!-- stx-layout: dashboard -->')
    expect(html).toContain('<title>Projects · MapsHQ</title>')
    expect(html).toMatch(/href="\/dashboard\/projects"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/dashboard\/projects"/)
    expect(await Bun.file(PAGE).text()).toContain('definePageMeta({ middleware: [\'auth\', \'twoFactor\'] })')
  })

  it('is in the sidebar\'s Project group, after Overview', () => {
    const links = dashboardGroups.find(group => group.label === 'Project')!.links
    expect(links[0]!.href).toBe('/dashboard')
    expect(links[1]).toEqual({ label: 'Projects', href: '/dashboard/projects', icon: 'i-hugeicons-folder-01' })
  })

  it('has the list, the create form, the per-row actions, the default marker and every state', () => {
    for (const marker of ['list', 'create', 'rename', 'archive', 'restore', 'default', 'default-badge', 'archived-badge', 'toggle-archived', 'empty', 'view-only', 'denied', 'forbidden', 'archive-default'])
      expect(html).toContain(`data-projects="${marker}"`)
    expect(html).toContain('data-stx-empty-state')
    expect(html).toContain('/api/projects?archived=1')
  })

  it('reads /api/team first, lists only for keys.view and changes only for projects.manage', () => {
    expect(html).toMatch(/call\(["']\/api\/team["']\)/)
    expect(html).toMatch(/if \(!can\(["']keys\.view["']\)\)/)
    expect(html).toMatch(/canManage = \(\) => can\(["']projects\.manage["']\)/)
    for (const marker of ['create', 'rename', 'archive', 'restore']) {
      const tag = new RegExp(`<[a-z]+[^>]*data-projects="${marker}"[^>]*>`).exec(html)![0]
      expect(tag).toContain('canManage()')
    }
    const viewers = config.mapshq.teamPermissions['keys.view'].map(r => `${r}s`)
    expect(clientData(html).viewersText).toBe(`${viewers.slice(0, -1).join(', ')} and ${viewers.at(-1)}`)
  })

  it('warns in the archive dialog that every key of the project is revoked, within the key cache TTL', () => {
    // The page's own 2, and the team switcher's.
    expect(html.match(/data-stx-dialog="/g)?.length).toBe(3)
    expect(config.auth.apiKeys!.cacheTtlSeconds).toBe(30)
    expect(html).toContain('Archiving revokes all of this project\'s API keys now: every request with them is refused within 30 seconds.')
    expect(html).toContain('Restoring the project later does not bring those keys back')
  })

  it('marks the default project from /api/team and sends the choice to Settings', () => {
    expect(html).toContain('context()?.team.default_project')
    expect(html).toMatch(/href="\/dashboard\/settings"[^>]*>Choose the default in Settings/)
  })
})

describe('projects page (#125): the flows it drives', () => {
  const people = {} as Record<Role, { id: number }>
  let outsider: { id: number }
  let teamId: number

  /** A person with a verified email address, which creating keys needs (#71). */
  async function person(name: string) {
    const user = await User.create({ name, email: `${name.toLowerCase()}@projects-page.test`, password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
    return user
  }

  const listAll = async (as: { id: number } = people.owner): Promise<Project[]> => {
    const res = await actingAs(as).get('/api/projects?archived=1')
    expect(res.status).toBe(200)
    return (await res.json() as { data: Project[] }).data
  }
  const context = async (as: { id: number } = people.owner) => (await (await actingAs(as).get('/api/team')).json() as { data: { team: { default_project: string | null }, permissions: Record<string, boolean> } }).data

  beforeAll(async () => {
    await refreshDatabase()
    clearApiKeyCache()
    clearProjectTeamCache()
    const team = await Team.create({ name: 'Projects Page Co' })
    teamId = Number(team.id)
    for (const role of ['owner', 'admin', 'billing', 'member', 'viewer'] as Role[]) {
      people[role] = await person(`Projects${role}`)
      await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
    const other = await Team.create({ name: 'Elsewhere Projects Co' })
    outsider = await person('ProjectsOutsider')
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(other.id, currentTermsVersion())
  }, 60_000)

  afterAll(() => clearApiKeyCache())

  it('answers /api/team with what each role may do on this page', async () => {
    for (const role of ['owner', 'admin', 'billing', 'member', 'viewer'] as Role[]) {
      const { permissions } = await context(people[role])
      expect(permissions['keys.view']).toBe(roleCan(role, 'keys.view'))
      expect(permissions['projects.manage']).toBe(roleCan(role, 'projects.manage'))
    }
  })

  it('starts empty, then creates projects for every role holding projects.manage', async () => {
    expect(await listAll()).toEqual([])
    const res = await actingAs(people.owner).post('/api/projects', { name: 'Checkout' })
    expect(res.status).toBe(201)
    expect((await res.json() as { data: Project }).data).toMatchObject({ name: 'Checkout', slug: 'checkout' })
    expect((await actingAs(people.member).post('/api/projects', { name: 'Staging' })).status).toBe(roleCan('member', 'projects.manage') ? 201 : 403)
    expect((await actingAs(people.owner).post('/api/projects', { name: '' })).status).toBe(422)

    const list = await listAll()
    expect(list.map(p => p.name)).toEqual(['Staging', 'Checkout'])
    for (const project of list) {
      expect(project.archived_at).toBeNull()
      expect(typeof project.uuid).toBe('string')
      expect(project.created_at).toBeTruthy()
    }
  })

  it('renames a project; its slug follows and the change is audited', async () => {
    const checkout = (await listAll()).find(p => p.name === 'Checkout')!
    const res = await actingAs(people.admin).patch(`/api/projects/${checkout.uuid}`, { name: 'Checkout EU' })
    expect(res.status).toBe(200)
    expect((await res.json() as { data: Project }).data).toMatchObject({ uuid: checkout.uuid, name: 'Checkout EU', slug: 'checkout-eu' })
    const [entry] = (await (await actingAs(people.owner).get('/api/audit-log?action=project.updated')).json() as { data: Array<{ actor: { user_id: number }, changes: any }> }).data
    expect(entry!.actor.user_id).toBe(people.admin.id)
    expect(entry!.changes.name).toEqual({ from: 'Checkout', to: 'Checkout EU' })
  })

  it('marks the team\'s default project, set on the settings page', async () => {
    const checkout = (await listAll()).find(p => p.name === 'Checkout EU')!
    expect((await context()).team.default_project).toBeNull()
    expect((await actingAs(people.owner).patch('/api/team/settings', { default_project: checkout.uuid })).status).toBe(200)
    expect((await context()).team.default_project).toBe(checkout.uuid)
    expect((await context(people.viewer)).team.default_project).toBe(checkout.uuid)
  })

  it('archives a project: every key of it is revoked, it is flagged archived, and it stops being the default', async () => {
    const checkout = (await listAll()).find(p => p.name === 'Checkout EU')!
    const keys: string[] = []
    for (const name of ['Web', 'Server']) {
      const res = await actingAs(people.owner).post(`/api/projects/${checkout.uuid}/keys`, { name, kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })
      expect(res.status).toBe(201)
      keys.push((await res.json() as { data: { key: string } }).data.key)
    }
    for (const key of keys)
      expect((await verifyApiKeyValue(key, { scopes: ['geocode'] })).ok).toBe(true)

    const res = await actingAs(people.owner).post(`/api/projects/${checkout.uuid}/archive`, {})
    expect(res.status).toBe(200)
    clearApiKeyCache()
    for (const key of keys)
      expect(await verifyApiKeyValue(key, { scopes: ['geocode'] })).toMatchObject({ ok: false, reason: 'revoked' })

    const archived = (await listAll()).find(p => p.uuid === checkout.uuid)!
    expect(archived.archived_at).toBeTruthy()
    // The default list leaves it out; the page asks for archived ones too.
    const active = (await (await actingAs(people.owner).get('/api/projects')).json() as { data: Project[] }).data
    expect(active.map(p => p.uuid)).not.toContain(checkout.uuid)
    expect((await context()).team.default_project).toBeNull()

    const revoked = (await (await actingAs(people.owner).get(`/api/audit-log?action=api_key.revoked`)).json() as { data: Array<{ properties: any }> }).data
    expect(revoked).toHaveLength(2)
    expect(revoked.every(e => e.properties.reason === 'project_archived')).toBe(true)

    // An archived project cannot be renamed: the page offers only Restore.
    expect((await actingAs(people.owner).patch(`/api/projects/${checkout.uuid}`, { name: 'Again' })).status).toBe(409)
  })

  it('restores an archived project; the keys revoked by archiving stay revoked', async () => {
    const checkout = (await listAll()).find(p => p.name === 'Checkout EU')!
    const res = await actingAs(people.owner).post(`/api/projects/${checkout.uuid}/restore`, {})
    expect(res.status).toBe(200)
    expect((await listAll()).find(p => p.uuid === checkout.uuid)!.archived_at).toBeNull()
    const keys = (await (await actingAs(people.owner).get(`/api/projects/${checkout.uuid}/keys`)).json() as { data: Array<{ revokedAt: string | null }> }).data
    expect(keys).toHaveLength(2)
    expect(keys.every(k => k.revokedAt !== null)).toBe(true)
  })

  it('lets a viewer list projects and refuses every change with 403', async () => {
    const target = (await listAll())[0]!
    expect((await listAll(people.viewer)).map(p => p.uuid)).toEqual((await listAll()).map(p => p.uuid))
    for (const [method, path, body] of [
      ['post', '/api/projects', { name: 'Mine' }],
      ['patch', `/api/projects/${target.uuid}`, { name: 'Renamed' }],
      ['post', `/api/projects/${target.uuid}/archive`, {}],
      ['post', `/api/projects/${target.uuid}/restore`, {}],
    ] as const) {
      const res = await (actingAs(people.viewer) as any)[method](path, body)
      expect(res.status).toBe(403)
      // No `code`: the page hides its controls rather than asking for a second factor or terms.
      expect((await res.json() as { code?: string }).code).toBeUndefined()
    }
    expect((await listAll()).find(p => p.uuid === target.uuid)).toMatchObject({ name: target.name, archived_at: target.archived_at })
  })

  it('keeps a role without keys.view off the list, the page\'s "denied" state', async () => {
    expect(roleCan('billing', 'keys.view')).toBe(false)
    expect((await actingAs(people.billing).get('/api/projects?archived=1')).status).toBe(403)
    expect((await actingAs(people.billing).post('/api/projects', { name: 'Billing project' })).status).toBe(403)
  })

  it('keeps another team out with 404 and shows it none of these projects', async () => {
    const target = (await listAll())[0]!
    expect(await listAll(outsider)).toEqual([])
    expect((await actingAs(outsider).patch(`/api/projects/${target.uuid}`, { name: 'Taken' })).status).toBe(404)
    expect((await actingAs(outsider).post(`/api/projects/${target.uuid}/archive`, {})).status).toBe(404)
    expect((await db.selectFrom('projects').select(['name']).where('uuid', '=', target.uuid).executeTakeFirst() as { name: string }).name).toBe(target.name)
    expect(teamId).toBeGreaterThan(0)
  })
})
