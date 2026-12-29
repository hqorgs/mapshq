import type { SettingsRequest } from '../../../resources/components/SettingsApi'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@stacksjs/defaults/app/password-policy'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { setNoticePreferences, TEAM_NOTICE_KEYS, TEAM_NOTICES } from '../../../app/Support/team-notices'
import {
  activeOwners,
  connectProviderUrl,
  deviceLabel,
  fieldError,
  providerLabel,
  responseMessage,
  roleLabel,
  sendSettingsRequest,
  settingsApi,
  teamNameMatches,
  transferCandidates,
} from '../../../resources/components/SettingsApi'
import { clientData } from './client-data'
import { teamHeaders } from '../../fixtures/team'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The dashboard settings pages (#125): team settings, profile, notifications
 * and security, and the sub-navigation they share.
 *
 * What each page renders, read from the page itself; the MapsHQ endpoints it
 * drives (`/api/team`, `/api/team/settings`, `/api/account/notifications`)
 * for every role; and, for the framework's account and team routes that the
 * installed Stacks does not serve yet, the method, path and body of every
 * request the pages send (resources/components/SettingsApi.ts), down to the
 * fetch call.
 */

type Role = 'owner' | 'admin' | 'billing' | 'member' | 'viewer'
const ROLES: Role[] = ['owner', 'admin', 'billing', 'member', 'viewer']
const PASSWORD = 'correct horse battery staple'

const PAGES = {
  team: 'resources/views/dashboard/settings/index.stx',
  profile: 'resources/views/dashboard/settings/profile.stx',
  notifications: 'resources/views/dashboard/settings/notifications.stx',
  security: 'resources/views/dashboard/settings/security.stx',
} as const
type Page = keyof typeof PAGES

const HREFS: Record<Page, string> = {
  team: '/dashboard/settings',
  profile: '/dashboard/settings/profile',
  notifications: '/dashboard/settings/notifications',
  security: '/dashboard/settings/security',
}

const html = {} as Record<Page, string>
const source = {} as Record<Page, string>

/** The settings sub-navigation of a rendered page. */
function settingsNav(page: string): string {
  const start = page.lastIndexOf('<nav', page.indexOf('data-settings-nav'))
  return page.slice(start, page.indexOf('</nav>', start))
}

let seq = 0
async function teamWith(name: string): Promise<{ id: number, people: Record<Role, { id: number, email: string }> }> {
  seq += 1
  const team = await Team.create({ name })
  const people = {} as Record<Role, { id: number, email: string }>
  for (const role of ROLES) {
    const email = `${role}${seq}@settings-pages.test`
    const created = await User.create({ name: `${roleLabel(role)} ${seq}`, email, password: PASSWORD })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
    await TeamMember.create({ team_id: team.id, user_id: created.id, role, status: 'active' })
    people[role] = { id: Number(created.id), email }
  }
  await recordTermsAcceptance(team.id, currentTermsVersion())
  return { id: Number(team.id), people }
}

describe('settings pages (#125): rendering', () => {
  beforeAll(async () => {
    const options = await loadStxConfig(process.cwd())
    for (const page of Object.keys(PAGES) as Page[]) {
      html[page] = await renderTemplate(PAGES[page], { options })
      source[page] = await Bun.file(PAGES[page]).text()
    }
  }, 180_000)

  it('renders every page on the dashboard layout, behind auth, with Settings active in the sidebar', () => {
    for (const page of Object.keys(PAGES) as Page[]) {
      expect(html[page]).toContain('<!-- stx-layout: dashboard -->')
      // The team two-factor requirement holds every page but the one a member enrols on (#125).
      expect(source[page]).toContain(page === 'security' ? 'definePageMeta({ middleware: [\'auth\'] })' : 'definePageMeta({ middleware: [\'auth\', \'twoFactor\'] })')
      expect(source[page]).toContain('const navActive = \'/dashboard/settings\'')
      expect(html[page]).toMatch(/href="\/dashboard\/settings"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/dashboard\/settings"/)
    }
  })

  it('shares one settings sub-navigation, marking the page it is on', () => {
    for (const page of Object.keys(PAGES) as Page[]) {
      const nav = settingsNav(html[page])
      expect(nav).toContain('aria-label="Settings"')
      for (const href of Object.values(HREFS))
        expect(nav).toContain(`href="${href}"`)
      expect(nav.match(/aria-current="page"/g)?.length).toBe(1)
      expect(nav).toContain(`href="${HREFS[page]}" aria-current="page"`)
    }
  })

  it('team settings: name, default project, early warnings, a link to the two-factor rule, transfer, leave and delete', () => {
    for (const marker of ['name', 'default-project', 'usage-warnings', 'security', 'export', 'export-download', 'transfer', 'leave', 'last-owner', 'delete', 'delete-consequences', 'delete-confirm'])
      expect(html.team).toContain(`data-settings="${marker}"`)
    expect(html.team).toContain('href="/dashboard/settings/security"')
    expect(html.team).toContain('role="switch"')
    // The page's own 3, and the team switcher's.
    expect(html.team.match(/data-stx-dialog="/g)?.length).toBe(4)
    // Teams have no slug, so the page never offers one.
    expect(source.team.toLowerCase()).not.toMatch(/<[^>]*slug/)
  })

  it('team settings: shows each control only to the roles that hold it', () => {
    // Owners and admins (`members.manage`) edit; only the owner transfers and deletes;
    // the last owner cannot leave. The API checks each again.
    expect(source.team).toContain('const canManage = () => context().permissions[\'members.manage\'] === true')
    expect(source.team).toContain('const isOwner = () => context().role === \'owner\'')
    expect(source.team).toContain('const lastOwner = () => isOwner() && peopleLoaded() && activeOwners(people()).length <= 1')
    expect(source.team).toContain('<form :if="canManage()" @submit="rename"')
    expect(source.team).toContain('settings().projects.length > 0 && canManage()')
    expect(source.team).toMatch(/<Switch[^>]*:disabled="!canManage\(\) \|\| busy\(\) !== ''"/)
    expect(source.team).toContain('<section :if="isOwner()" class="p-6 bg-panel border border-line rounded-panel" data-settings="transfer"')
    expect(source.team).toMatch(/<section :if="isOwner\(\)"[^>]*data-settings="delete"/)
    // The team export (#112): owners and admins (`data.export`).
    expect(source.team).toContain('const canExport = () => context().permissions[\'data.export\'] === true')
    expect(source.team).toMatch(/<section :if="canExport\(\)"[^>]*data-settings="export"/)
    expect(html.team).toContain('href="/api/team/export" download')
    expect(source.team).toContain(':disabled="lastOwner()" @click="openLeave"')
  })

  it('team settings: spells out what deleting takes, keeps the button disabled until the name matches, and links to billing', () => {
    const ttl = config.auth.apiKeys!.cacheTtlSeconds!
    expect(clientData(html.team).keyCacheSeconds).toBe(ttl)
    for (const consequence of [
      'revokes every API key of every project immediately',
      'erases every project with its key records, usage records, overlays, datasets, styles, tilesets, exports and extracts',
      'removes the team\'s webhook endpoints with their delivery logs, and cancels its batch jobs with their files',
      'removes every member and pending invitation, so everyone, you included, loses access',
      'Invoices are kept for as long as tax law requires',
      'This cannot be undone',
    ])
      expect(html.team).toContain(consequence)
    expect(html.team).toContain('href="/dashboard/billing"')
    expect(source.team).toContain('const deleteReady = () => teamNameMatches(deleteName(), context().team.name) && deletePassword() !== \'\'')
    expect(source.team).toMatch(/<button type="submit" :disabled="!deleteReady\(\) \|\| busy\(\) !== ''"[^>]*data-settings="delete-confirm"/)
    expect(source.team).toContain('deleteNeedsBilling.set(status === 409)')
  })

  it('profile: name, email change confirmed by a link with the old address told, and a password change that signs other sessions out', () => {
    for (const marker of ['name', 'email', 'email-sent', 'password', 'password-changed', 'email-changed', 'data-export', 'data-export-download'])
      expect(html.profile).toContain(`data-profile="${marker}"`)
    expect(html.profile).toContain('href="/me/data-export" download')
    expect(html.profile).toContain('Your address changes only when you open that link')
    expect(html.profile).toContain('we email {{ profile().email }} to let you know')
    expect(html.profile).toContain('signs you out on every other device and browser')
    expect(clientData(html.profile).lengthRule).toEqual({ min: PASSWORD_MIN_LENGTH, max: PASSWORD_MAX_LENGTH })
    expect(html.profile).toContain('autocomplete="current-password"')
    expect(html.profile).toContain('autocomplete="new-password"')
  })

  it('notifications: one switch per notice, locked ones disabled with a reason, the rest greyed out for roles that do not get them', () => {
    for (const marker of ['scope', 'list', 'always'])
      expect(html.notifications).toContain(`data-notifications="${marker}"`)
    expect(html.notifications).toContain('each one applies in every team you belong to')
    expect(source.notifications).toMatch(/<Switch :checked="notice.locked \|\| notice.enabled" :disabled="notice.locked \|\| busy\(\) !== ''"/)
    expect(source.notifications).toContain(':class="notice.applies ? \'\' : \'opacity-60\'"')
    expect(source.notifications).toContain('doesn\'t receive this')
    expect(source.notifications).toContain('so this always reaches you there')
    expect(html.notifications).toContain('Always sent')
    expect(html.notifications).toContain('Security alerts about how you sign in')
    expect(html.notifications).toContain('An API key suspended for abuse')
  })

  it('security: keeps two-factor, passkeys and the team rule, and adds sessions and connected accounts', () => {
    for (const marker of ['two-factor', 'passkeys', 'team', 'sessions', 'social'])
      expect(html.security).toContain(`data-security="${marker}"`)
    // The session in use is marked and never offered for revocation; signing it out says so.
    expect(source.security).toContain('<button :if="!session.current" type="button" :disabled="sessionBusy() !== \'\'" @click="revokeSession(session)"')
    expect(source.security).toContain('This browser')
    expect(source.security).toContain('Signing out of this browser ends the session you are using now')
    expect(source.security).toContain(':href="connectProviderUrl(provider)"')
  })

  it('builds every request from resources/components/SettingsApi.ts, which the pages carry in their client bundle', () => {
    const uses: Record<Page, string[]> = {
      team: ['teamContext()', 'teamSettings()', 'renameTeam(', 'updateTeamSettings(', 'teamPeople(', 'transferOwnership(', 'leaveTeam(', 'deleteTeam(', 'me()'],
      profile: ['me()', 'updateProfile(', 'requestEmailChange(', 'updatePassword('],
      notifications: ['notifications()', 'updateNotifications(', 'teamContext()'],
      security: ['sessions()', 'revokeSession(', 'socialAccounts()', 'unlinkSocialAccount(', 'signOut()'],
    }
    for (const page of Object.keys(uses) as Page[]) {
      for (const call of uses[page])
        expect(source[page]).toContain(`settingsApi.${call}`)
      expect(html[page]).toContain('// resources/components/SettingsApi.ts')
    }
  })
})

describe('settings pages (#125): the requests they send', () => {
  const realFetch = globalThis.fetch
  const realDocument = (globalThis as { document?: unknown }).document

  afterEach(() => {
    globalThis.fetch = realFetch
    ;(globalThis as { document?: unknown }).document = realDocument
  })

  it('names every framework route by its exact method, path and body', () => {
    const expected: Array<[SettingsRequest, SettingsRequest]> = [
      [settingsApi.renameTeam(7, 'Acme'), { method: 'PATCH', path: '/api/teams/7', body: { name: 'Acme' } }],
      [settingsApi.teamPeople(7), { method: 'GET', path: '/api/teams/7/people' }],
      [settingsApi.transferOwnership(7, 12, 'pw'), { method: 'POST', path: '/api/teams/7/transfer-ownership', body: { user_id: 12, password: 'pw' } }],
      [settingsApi.deleteTeam(7, 'Acme', 'pw'), { method: 'DELETE', path: '/api/teams/7', body: { name: 'Acme', password: 'pw' } }],
      [settingsApi.leaveTeam(7), { method: 'POST', path: '/api/teams/7/leave', body: {} }],
      [settingsApi.switchTeam(7), { method: 'POST', path: '/api/teams/7/switch', body: {} }],
      [settingsApi.me(), { method: 'GET', path: '/me' }],
      [settingsApi.updateProfile('Ada Lovelace'), { method: 'PATCH', path: '/me', body: { name: 'Ada Lovelace' } }],
      [settingsApi.requestEmailChange('ada@new.test', 'pw'), { method: 'POST', path: '/me/email', body: { email: 'ada@new.test', password: 'pw' } }],
      [settingsApi.updatePassword('old', 'new password', 'new password'), { method: 'PUT', path: '/me/password', body: { current_password: 'old', password: 'new password', password_confirmation: 'new password' } }],
      [settingsApi.sessions(), { method: 'GET', path: '/me/sessions' }],
      [settingsApi.revokeSession(`bs1:${'a'.repeat(64)}`), { method: 'DELETE', path: `/me/sessions/bs1:${'a'.repeat(64)}` }],
      [settingsApi.revokeSession('access:42'), { method: 'DELETE', path: '/me/sessions/access:42' }],
      [settingsApi.socialAccounts(), { method: 'GET', path: '/me/social-accounts' }],
      [settingsApi.unlinkSocialAccount(3), { method: 'DELETE', path: '/me/social-accounts/3' }],
      [settingsApi.signOut(), { method: 'POST', path: '/logout', body: {} }],
    ]
    for (const [actual, wanted] of expected)
      expect(actual).toEqual(wanted)
  })

  it('names the MapsHQ routes the same way', () => {
    expect(settingsApi.teamContext()).toEqual({ method: 'GET', path: '/api/team' })
    expect(settingsApi.teamSettings()).toEqual({ method: 'GET', path: '/api/team/settings' })
    expect(settingsApi.updateTeamSettings({ default_project: null })).toEqual({ method: 'PATCH', path: '/api/team/settings', body: { default_project: null } })
    expect(settingsApi.updateTeamSettings({ usage_warnings: false })).toEqual({ method: 'PATCH', path: '/api/team/settings', body: { usage_warnings: false } })
    expect(settingsApi.notifications()).toEqual({ method: 'GET', path: '/api/account/notifications' })
    expect(settingsApi.updateNotifications({ usage_warning: false })).toEqual({ method: 'PUT', path: '/api/account/notifications', body: { notices: { usage_warning: false } } })
  })

  it('connects a provider through the link flow and lands back on the security page', () => {
    expect(connectProviderUrl('github')).toBe('/auth/github?intent=link&redirect_to=%2Fdashboard%2Fsettings%2Fsecurity')
  })

  it('sends a write as JSON with the session cookie and the CSRF header, and a read without a body', async () => {
    const calls: Array<{ url: string, init: RequestInit }> = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return Response.json({ id: 1, name: 'Acme' })
    }) as unknown as typeof fetch
    ;(globalThis as { document?: unknown }).document = { cookie: 'X-CSRF-Token=token123' }

    expect(await sendSettingsRequest(settingsApi.renameTeam(7, 'Acme'))).toEqual({ status: 200, data: { id: 1, name: 'Acme' } })
    expect(calls[0]!.url).toBe('/api/teams/7')
    expect(calls[0]!.init).toMatchObject({ method: 'PATCH', credentials: 'same-origin', body: JSON.stringify({ name: 'Acme' }) })
    expect(calls[0]!.init.headers).toEqual({ 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-CSRF-Token': 'token123' })

    await sendSettingsRequest(settingsApi.deleteTeam(7, 'Acme', 'pw'))
    expect(calls[1]!.init).toMatchObject({ method: 'DELETE', body: JSON.stringify({ name: 'Acme', password: 'pw' }) })

    await sendSettingsRequest(settingsApi.sessions())
    expect(calls[2]!.init).toMatchObject({ method: 'GET', headers: { Accept: 'application/json' } })
    expect(calls[2]!.init.body).toBeUndefined()
  })

  it('sends a signed-out person to sign in, and answers a network failure with a message', async () => {
    let redirected = 0
    globalThis.fetch = (async () => Response.json({ message: 'Unauthenticated.' }, { status: 401 })) as unknown as typeof fetch
    expect((await sendSettingsRequest(settingsApi.me(), { onUnauthorized: () => redirected++ })).status).toBe(401)
    expect(redirected).toBe(1)

    globalThis.fetch = (async () => {
      throw new TypeError('offline')
    }) as unknown as typeof fetch
    const failed = await sendSettingsRequest(settingsApi.me())
    expect(failed.status).toBe(0)
    expect(responseMessage(failed.data, '')).toContain('Network error')
  })

  it('reads the framework\'s answers the way the pages show them', () => {
    // UpdatePasswordAction and RequestEmailChangeAction answer 422 with per-field errors.
    expect(fieldError({ message: 'x', errors: { current_password: ['Your current password is not right.'] } }, 'current_password')).toBe('Your current password is not right.')
    expect(fieldError({ message: 'x' }, 'name')).toBe('')
    expect(responseMessage({ message: 'Transfer the team to another member before leaving it.' }, 'fallback')).toBe('Transfer the team to another member before leaving it.')
    expect(responseMessage({}, 'fallback')).toBe('fallback')
    // DeleteTeamAction compares the typed name trimmed.
    expect(teamNameMatches(' Acme Co ', 'Acme Co')).toBe(true)
    expect(teamNameMatches('acme co', 'Acme Co')).toBe(false)
    expect(teamNameMatches('', '')).toBe(false)
  })

  it('knows the last owner, and offers ownership to every other active member', () => {
    const members = [
      { userId: 1, name: 'Owner', email: 'o@x.test', role: 'owner', status: 'active' },
      { userId: 2, name: 'Admin', email: 'a@x.test', role: 'admin', status: 'active' },
      { userId: 3, name: 'Gone', email: 'g@x.test', role: 'member', status: 'inactive' },
    ]
    expect(activeOwners(members).map(m => m.userId)).toEqual([1])
    expect(transferCandidates(members, 1).map(m => m.userId)).toEqual([2])
  })

  it('names devices, providers and roles', () => {
    expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe('Safari on macOS')
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0')).toBe('Edge on Windows')
    expect(deviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0')).toBe('Firefox on Linux')
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1')).toBe('Chrome on iOS')
    expect(deviceLabel(null)).toBe('Unknown device')
    expect(providerLabel('github')).toBe('GitHub')
    expect(providerLabel('someprovider')).toBe('Someprovider')
    expect(ROLES.map(roleLabel)).toEqual(['Owner', 'Admin', 'Billing', 'Member', 'Viewer'])
  })
})

describe('settings pages (#125): the MapsHQ endpoints behind them, per role', () => {
  let acme: Awaited<ReturnType<typeof teamWith>>
  let globex: Awaited<ReturnType<typeof teamWith>>
  let project: string

  beforeAll(async () => {
    await refreshDatabase()
    mailFake()
    acme = await teamWith('Acme Pages')
    globex = await teamWith('Globex Pages')
    const created = await actingAs(acme.people.owner).post('/api/projects', { name: 'Storefront' })
    expect(created.status).toBe(201)
    project = String(((await created.json()) as { data: { uuid: string } }).data.uuid)
  }, 60_000)

  afterAll(() => restoreMail())

  it('tells the team page each role and whether it manages the team', async () => {
    for (const role of ROLES) {
      const res = await actingAs(acme.people[role]).get('/api/team')
      expect(res.status).toBe(200)
      const { data } = await res.json() as { data: any }
      expect(data.team).toMatchObject({ id: acme.id, name: 'Acme Pages' })
      expect(data.role).toBe(role)
      expect(data.permissions['members.manage']).toBe(role === 'owner' || role === 'admin')
    }
  })

  it('lets every role read the team settings, with the projects the default is picked from', async () => {
    for (const role of ROLES) {
      const res = await actingAs(acme.people[role]).get('/api/team/settings')
      expect(res.status).toBe(200)
      const { data } = await res.json() as { data: any }
      expect(data).toMatchObject({ id: acme.id, name: 'Acme Pages', default_project: null, usage_warnings: true, require_two_factor: false })
      expect(data.projects).toEqual([{ uuid: project, name: 'Storefront' }])
    }
  })

  it('lets owners and admins set the default project and the early warnings, and refuses everyone else', async () => {
    for (const role of ['billing', 'member', 'viewer'] as Role[]) {
      expect((await actingAs(acme.people[role]).patch('/api/team/settings', { default_project: project })).status).toBe(403)
      expect((await actingAs(acme.people[role]).patch('/api/team/settings', { usage_warnings: false })).status).toBe(403)
    }
    for (const role of ['owner', 'admin'] as Role[]) {
      const set = await actingAs(acme.people[role]).patch('/api/team/settings', { default_project: project, usage_warnings: false })
      expect(set.status).toBe(200)
      expect(((await set.json()) as { data: any }).data).toMatchObject({ default_project: project, usage_warnings: false })
      const cleared = await actingAs(acme.people[role]).patch('/api/team/settings', { default_project: null, usage_warnings: true })
      expect(((await cleared.json()) as { data: any }).data).toMatchObject({ default_project: null, usage_warnings: true })
    }
  })

  it('answers the default-project picker\'s mistakes with 422', async () => {
    expect((await actingAs(acme.people.owner).patch('/api/team/settings', { default_project: '00000000-0000-0000-0000-000000000000' })).status).toBe(422)
    expect((await actingAs(acme.people.owner).patch('/api/team/settings', { usage_warnings: 'yes' })).status).toBe(422)
  })

  it('gives only owners and admins the people the transfer picker lists', async () => {
    for (const role of ['billing', 'member', 'viewer'] as Role[])
      expect((await actingAs(acme.people[role]).get(`/api/teams/${acme.id}/people`)).status).toBe(403)
    const res = await actingAs(acme.people.owner).get(`/api/teams/${acme.id}/people`)
    expect(res.status).toBe(200)
    const body = await res.json() as { members: any[] }
    // The fields the page reads, in the shape it reads them.
    for (const member of body.members)
      expect(Object.keys(member)).toEqual(expect.arrayContaining(['userId', 'name', 'email', 'role', 'status']))
    expect(activeOwners(body.members).map(m => m.userId)).toEqual([acme.people.owner.id])
    expect(transferCandidates(body.members, acme.people.owner.id).map(m => m.userId).sort()).toEqual(ROLES.filter(r => r !== 'owner').map(r => acme.people[r].id).sort())
  })

  it('lists every notice with label and description, and what applies and is locked for each role', async () => {
    for (const role of ROLES) {
      const res = await actingAs(acme.people[role]).get('/api/account/notifications')
      expect(res.status).toBe(200)
      const { data } = await res.json() as { data: any[] }
      expect(data.map(n => n.notice)).toEqual(TEAM_NOTICE_KEYS)
      for (const notice of data) {
        const definition = TEAM_NOTICES[notice.notice as keyof typeof TEAM_NOTICES]
        expect(notice).toMatchObject({ label: definition.label, description: definition.description, enabled: true })
        expect(notice.applies).toBe((definition.roles as readonly string[]).includes(role))
        expect(notice.locked).toBe(role === 'owner' && definition.ownersAlways)
      }
    }
  })

  it('keeps a choice for the person, so it holds in every team they are in', async () => {
    const both = acme.people.billing
    await TeamMember.create({ team_id: globex.id, user_id: both.id, role: 'owner', status: 'active' })
    const off = await actingAs(both).put('/api/account/notifications', { notices: { usage_warning: false } })
    expect(off.status).toBe(200)
    expect(((await off.json()) as { data: any[] }).data.find(n => n.notice === 'usage_warning')).toMatchObject({ enabled: false, applies: true, locked: false })

    // Seen from the other team, where they own it: the same choice, and the two
    // service-stopping notices locked on.
    const there = await (await actingAs(both).withHeaders(teamHeaders(globex.id)).get('/api/account/notifications')).json() as { data: any[] }
    expect(there.data.find(n => n.notice === 'usage_warning')).toMatchObject({ enabled: false, applies: true, locked: false })
    expect(there.data.find(n => n.notice === 'payment_failed')).toMatchObject({ locked: true })

    await setNoticePreferences(both.id, { usage_warning: true })
    await db.deleteFrom('team_members').where('team_id', '=', globex.id).where('user_id', '=', both.id).execute()
  })

  it('refuses a notice it does not know, or a value that is not a boolean', async () => {
    expect((await actingAs(acme.people.viewer).put('/api/account/notifications', { notices: { usage_warnings: false } })).status).toBe(422)
    expect((await actingAs(acme.people.viewer).put('/api/account/notifications', { notices: { usage_warning: 'off' } })).status).toBe(422)
  })

  it('answers every settings endpoint with 401 when signed out', async () => {
    const { http } = await import('@stacksjs/testing')
    for (const path of ['/api/team', '/api/team/settings', '/api/account/notifications'])
      expect((await http.get(path)).status).toBe(401)
  })
})
