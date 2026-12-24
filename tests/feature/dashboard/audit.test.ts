import { beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { auditBilling } from '../../../app/Support/audit'
import { clientData } from './client-data'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The audit log page (#125): what it renders, and the requests behind each
 * control: the list with its actor, action and date filters and paging, the
 * actors list that names each actor, and the CSV export carrying the same
 * filters. Only roles holding `audit.view` reach any of it.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'
interface Entry { id: number, action: string, description: string, actor: { user_id: number | null, causer: string | null }, target: { type: string | null, id: number | null }, properties: any, changes: any, created_at: string }
interface Page { data: Entry[], next_before: number | null }

const PAGE = 'resources/views/dashboard/audit.stx'

async function renderPage(): Promise<string> {
  return renderTemplate(PAGE, { options: await loadStxConfig(process.cwd()) })
}

/** Every TypeScript source the app and the framework's defaults record actions from. */
async function sources(): Promise<string> {
  let text = ''
  for (const root of ['app', 'storage/framework/defaults/app']) {
    for await (const file of new Bun.Glob('**/*.ts').scan({ cwd: root }))
      text += await Bun.file(`${root}/${file}`).text()
  }
  return text
}

describe('audit log page (#125): rendering', () => {
  let html: string
  let families: Array<{ value: string, label: string }>

  beforeAll(async () => {
    html = await renderPage()
    families = clientData(html).families as Array<{ value: string, label: string }>
  }, 120_000)

  it('renders on the dashboard layout with the audit nav item active, behind auth', async () => {
    expect(html).toContain('<!-- stx-layout: dashboard -->')
    expect(html).toContain('<title>Audit log · MapsHQ</title>')
    expect(html).toMatch(/href="\/dashboard\/audit"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/dashboard\/audit"/)
    expect(await Bun.file(PAGE).text()).toContain('definePageMeta({ middleware: [\'auth\', \'twoFactor\'] })')
  })

  it('has the actor, action and date filters, the export link, the list, paging and its empty and refused states', () => {
    for (const marker of ['filters', 'actor-filter', 'action-filter', 'date-filter', 'export', 'list', 'more', 'empty', 'denied', 'forbidden'])
      expect(html).toContain(`data-audit="${marker}"`)
    expect(html).toContain('data-stx-range-picker')
    expect(html).toContain('data-stx-empty-state')
    expect(html).toMatch(/download[^>]*data-audit="export"/)
  })

  it('reads /api/team first and shows the log only to roles holding audit.view, named from config', () => {
    expect(html).toMatch(/call\(["']\/api\/team["']\)/)
    expect(html).toMatch(/if \(!can\(["']audit\.view["']\)\)/)
    const auditors = config.mapshq.teamPermissions['audit.view'].map(role => `${role}s`).join(' and ')
    expect(auditors).toBe('owners and admins')
    expect(clientData(html).auditors).toBe(auditors)
  })

  it('builds the list and the export from the same filters', () => {
    expect(html).toContain('/api/audit-log/export')
    expect(html).toContain('/api/audit-log?')
    expect(html).toContain('/api/audit-log/actors')
    for (const filter of ['actor', 'action', 'from', 'to'])
      expect(html).toMatch(new RegExp(`${filter}: initial\\.get\\(["']${filter}["']\\)`))
  })

  it('offers action families that the app or the framework actually records', async () => {
    const code = await sources()
    expect(families.map(f => f.value)).toEqual(['api_key.*', 'project.*', 'team.*', 'subscription.*', 'billing.*', 'webhook.*', 'legal.*', 'audit_log.*'])
    for (const { value, label } of families) {
      const prefix = value.slice(0, -2)
      expect(value).toMatch(/^[a-z_]+\.\*$/)
      expect(label.length).toBeGreaterThan(3)
      if (prefix === 'project')
        expect(await Bun.file('app/Models/Project.ts').text()).toContain('useActivityLog: true') // project.created, project.updated, ...
      else
        expect(code).toMatch(new RegExp(`['\`]${prefix}\\.[a-z_$]`))
    }
  })
})

describe('audit log page (#125): the requests it makes', () => {
  let team: { id: number }
  const people = {} as Record<Role, { id: number }>
  let outsider: { id: number }
  let projectUuid: string

  async function user(name: string) {
    const created = await User.create({ name, email: `${name.toLowerCase()}@audit-page.test`, password: 'correct horse battery staple' })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
    return created
  }

  const log = async (query = '', as: { id: number } = people.owner): Promise<Page> => {
    const res = await actingAs(as).get(`/api/audit-log${query}`)
    expect(res.status).toBe(200)
    return await res.json() as Page
  }

  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

  beforeAll(async () => {
    await refreshDatabase()
    team = await Team.create({ name: 'Audit Page Co' })
    for (const role of ['owner', 'admin', 'billing', 'member', 'viewer'] as Role[]) {
      people[role] = await user(`Audit${role[0]!.toUpperCase()}${role.slice(1)}`)
      await TeamMember.create({ team_id: team.id, user_id: people[role].id, role, status: 'active' })
    }
    await recordTermsAcceptance(team.id, currentTermsVersion())
    const other = await Team.create({ name: 'Other Audit Page Co' })
    outsider = await user('AuditOutsider')
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(other.id, currentTermsVersion())

    // What the log shows: a project made by the owner and renamed by an
    // admin, a key, a role change, a change from Stripe, and another team's project.
    const created = await actingAs(people.owner).post('/api/projects', { name: 'Storefront' })
    projectUuid = (await created.json() as { data: { uuid: string } }).data.uuid
    expect((await actingAs(people.admin).patch(`/api/projects/${projectUuid}`, { name: 'Storefront EU' })).status).toBe(200)
    expect((await actingAs(people.owner).post(`/api/projects/${projectUuid}/keys`, { name: 'Server', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })).status).toBe(201)
    const viewer = await db.selectFrom('team_members').select(['id']).where('team_id', '=', team.id).where('user_id', '=', people.viewer.id).executeTakeFirst() as { id: number }
    expect((await actingAs(people.admin).patch(`/api/teams/${team.id}/members/${viewer.id}`, { role: 'member' })).status).toBe(200)
    await auditBilling('subscription.started', team.id, 'Subscribed to pro', { system: true })
    expect((await actingAs(outsider).post('/api/projects', { name: 'Not yours' })).status).toBe(201)
  }, 60_000)

  it('lists the team\'s entries newest first, with what each column of the page reads', async () => {
    const page = await log()
    expect(page.next_before).toBeNull()
    const actions = page.data.map(e => e.action)
    expect(actions).toEqual(expect.arrayContaining(['project.created', 'project.updated', 'api_key.created', 'team.member_updated', 'subscription.started']))
    expect(page.data.map(e => e.id)).toEqual([...page.data.map(e => e.id)].sort((a, b) => b - a))
    for (const entry of page.data) {
      expect(typeof entry.description).toBe('string')
      expect(new Date(entry.created_at).toISOString()).toBe(entry.created_at)
      expect(entry).toHaveProperty('target')
      expect(entry).toHaveProperty('changes')
    }
    // Another team's project never appears.
    expect(JSON.stringify(page)).not.toContain('Not yours')
  })

  it('names actors through /api/audit-log/actors: members who appear in the log, and no one else', async () => {
    const res = await actingAs(people.owner).get('/api/audit-log/actors')
    expect(res.status).toBe(200)
    const actors = (await res.json() as { data: Array<{ id: number, name: string, email: string | null }> }).data
    expect(actors.map(a => a.id).sort()).toEqual([people.owner.id, people.admin.id].sort())
    expect(actors.find(a => a.id === people.admin.id)).toMatchObject({ name: 'AuditAdmin', email: 'auditadmin@audit-page.test' })
    expect(actors.some(a => a.id === outsider.id)).toBe(false)
  })

  it('filters by actor, and by system for Stripe and jobs', async () => {
    const byAdmin = await log(`?actor=${people.admin.id}`)
    expect(byAdmin.data.length).toBeGreaterThanOrEqual(2)
    expect(byAdmin.data.every(e => e.actor.user_id === people.admin.id)).toBe(true)

    const system = await log('?actor=system')
    expect(system.data.map(e => e.action)).toEqual(['subscription.started'])
    expect(system.data[0]!.actor).toEqual({ user_id: null, causer: 'system' })
  })

  it('filters by an action family or one action, and shows a change from and to', async () => {
    const projects = await log('?action=project.*')
    expect(projects.data.length).toBeGreaterThanOrEqual(2)
    expect(projects.data.every(e => e.action.startsWith('project.'))).toBe(true)
    const renamed = projects.data.find(e => e.action === 'project.updated')!
    expect(renamed.changes.name).toEqual({ from: 'Storefront', to: 'Storefront EU' })
    expect(renamed.actor.user_id).toBe(people.admin.id)

    const keys = await log('?action=api_key.*')
    expect(keys.data.map(e => e.action)).toEqual(['api_key.created'])
    expect(keys.data[0]!.properties).toMatchObject({ name: 'Server', kind: 'secret' })

    const roles = await log('?action=team.member_updated')
    expect(roles.data[0]!.changes).toEqual({ role: { from: 'viewer', to: 'member' } })

    // Filters combine.
    const adminProjects = await log(`?action=project.*&actor=${people.admin.id}`)
    expect(adminProjects.data.map(e => e.action)).toEqual(['project.updated'])
  })

  it('filters by date range', async () => {
    const all = (await log()).data.length
    expect((await log(`?from=${day(-1)}&to=${day(1)}`)).data).toHaveLength(all)
    expect((await log(`?from=${day(1)}`)).data).toHaveLength(0)
    expect((await log(`?to=${day(-1)}`)).data).toHaveLength(0)
  })

  // A bare end date means the whole of that day, and a `from` with a time
  // starts at that time: both compare against `created_at` in the format the
  // framework stores it (`sqlDateTime`), not a space-separated one.
  it('includes the entries of the end date itself', async () => {
    const all = (await log()).data.length
    expect((await log(`?from=${day(0)}&to=${day(0)}`)).data).toHaveLength(all)
  })

  it('starts a `from` with a time at that time, not at the start of its day', async () => {
    const later = new Date(Date.now() + 60_000).toISOString()
    expect((await log(`?from=${encodeURIComponent(later)}`)).data).toHaveLength(0)
  })

  it('pages with limit and next_before, the "Load older entries" button', async () => {
    const all = (await log()).data
    const first = await log('?limit=2')
    expect(first.data.map(e => e.id)).toEqual(all.slice(0, 2).map(e => e.id))
    expect(first.next_before).toBe(all[1]!.id)
    const second = await log(`?limit=2&before=${first.next_before}`)
    expect(second.data.map(e => e.id)).toEqual(all.slice(2, 4).map(e => e.id))
  })

  it('answers a malformed filter with 422 and a message the page shows', async () => {
    for (const query of ['?action=DROP TABLE', '?from=yesterday-ish', '?actor=someone'])
      expect((await actingAs(people.owner).get(`/api/audit-log${query}`)).status).toBe(422)
  })

  it('exports the filtered entries as a CSV download, names the actor, and files the export', async () => {
    const filtered = (await log(`?action=project.*&actor=${people.admin.id}`)).data
    const res = await actingAs(people.owner).get(`/api/audit-log/export?action=project.*&actor=${people.admin.id}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="mapshq-audit-log-\d{4}-\d{2}-\d{2}\.csv"$/)
    const lines = (await res.text()).trim().split('\r\n')
    expect(lines[0]).toBe('id,created_at,action,description,actor_id,actor_name,actor_email,causer,target_type,target_id,changes,properties,ip_address,request_id')
    expect(lines).toHaveLength(filtered.length + 1)
    expect(lines[1]).toContain(`${filtered[0]!.id},`)
    expect(lines[1]).toContain('AuditAdmin')

    // Unfiltered, the export holds every entry, not just a page.
    const everything = (await log()).data.length
    const full = (await (await actingAs(people.admin).get('/api/audit-log/export')).text()).trim().split('\r\n')
    expect(full).toHaveLength(everything + 1)

    const [exported] = (await log('?action=audit_log.exported')).data
    expect(exported).toMatchObject({ actor: { user_id: people.admin.id } })
    const [first] = (await log(`?action=audit_log.exported&actor=${people.owner.id}`)).data
    expect(first!.properties.filters).toEqual({ action: 'project.*', actor: String(people.admin.id) })
  })

  it('refuses the list, the actors and the export to every role without audit.view', async () => {
    for (const role of ['billing', 'member', 'viewer'] as Role[]) {
      expect(config.mapshq.teamPermissions['audit.view']).not.toContain(role)
      for (const path of ['/api/audit-log', '/api/audit-log/actors', '/api/audit-log/export']) {
        const res = await actingAs(people[role]).get(path)
        expect(res.status).toBe(403)
        // No `code`: the page shows its "only owners and admins" state.
        expect((await res.json() as { code?: string }).code).toBeUndefined()
      }
    }
    expect((await actingAs(people.admin).get('/api/audit-log/actors')).status).toBe(200)
  })

  it('shows another team\'s owner only their own team\'s log', async () => {
    const theirs = await log('', outsider)
    expect(theirs.data.map(e => e.action)).toEqual(['project.created'])
    expect(theirs.data[0]!.properties.name).toBe('Not yours')
  })
})
