import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'bun:test'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { invalidateEntitlements } from '@stacksjs/payments'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, featureTest, http } from '@stacksjs/testing'
import { flushUsage, recordUsage } from '../../../app/Billing/meter'
import { clearUsageCache } from '../../../app/Billing/usage'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import Project from '../../../app/Models/Project'
import { ENDPOINT_OPTIONS } from '../../../app/Billing/labels'
import { ENDPOINT_METERS } from '../../../app/Models/UsageDaily'
import { freshBillingState } from '../../fixtures/billing'
import { clientData } from './client-data'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * The dashboard overview and usage pages (#121): both render on the
 * dashboard layout with every state a member can meet, and every number they
 * show comes from `/api/usage?daily=1`, which must be the same report as
 * `GET /v1/usage` for the same team and period. The checklist's sources
 * (`/me`, the team's projects and keys) answer what each step ticks from.
 */

type Meter = { meter: string, used: number, limit: number | null, state: string, projected: number }
type Report = { plan: string, period: { key: string, start: string, end: string }, meters: Meter[], daily: Array<{ day: string, meter: string, count: number }> }

let seq = 0

async function person(name: string, teamId: number | null, role = 'member', verified = true) {
  seq += 1
  const user = await User.create({ name, email: `${name.toLowerCase()}${seq}@overview.test`, password: 'correct horse battery staple' })
  if (verified)
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  if (teamId !== null)
    await TeamMember.create({ team_id: teamId, user_id: user.id, role, status: 'active' })
  return user
}

async function account(name: string) {
  const team = await Team.create({ name })
  await recordTermsAcceptance(team.id, currentTermsVersion())
  invalidateEntitlements({ type: 'team', id: team.id })
  const owner = await person(`${name.replace(/\W/g, '')}Owner`, team.id, 'owner')
  const project = await Project.create({ team_id: team.id, name: `${name} App`, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-app` })
  return { teamId: Number(team.id), projectId: Number(project.id), projectUuid: String(project.uuid), owner }
}

let html: { overview: string, usage: string }

async function render(view: string): Promise<string> {
  const options = await loadStxConfig(process.cwd())
  return renderTemplate(view, { options })
}

describe('dashboard overview and usage pages (#121)', () => {
  let acme: Awaited<ReturnType<typeof account>>
  let readKey: Record<string, string>
  let keyId: number

  beforeAll(async () => {
    await freshBillingState('dashboard-overview')
    acme = await account('Acme Overview')
    const browser = await createApiKey({ owner: { type: 'Project', id: acme.projectId }, name: 'Web', kind: 'publishable', scopes: ['geocode'], allowedOrigins: ['https://shop.example'] })
    keyId = Number(browser.key.id)
    const read = await createApiKey({ owner: { type: 'Project', id: acme.projectId }, name: 'Usage reader', kind: 'secret', scopes: ['usage:read'] })
    readKey = { 'X-MapsHQ-Key': read.plaintext }
    html = { overview: await render('resources/views/dashboard/index.stx'), usage: await render('resources/views/dashboard/usage.stx') }
  }, 120_000)

  describe('the overview page', () => {
    it('renders on the dashboard layout as the Overview entry', () => {
      expect(html.overview).toContain('<title>Overview · MapsHQ</title>')
      expect(html.overview).toMatch(/href="\/dashboard"[^>]*aria-current="page"/)
      expect(html.overview).toContain('data-overview="loading"')
      expect(html.overview).toContain('aria-busy="true"')
    })

    it('loads the usage panel in one call to the same report as GET /v1/usage', () => {
      expect(html.overview.match(/call\(`\/api\/usage\?daily=1\$\{scopeQuery\}`\)/g)).toHaveLength(1)
      expect(html.overview).not.toMatch(/["']\/api\/usage["']/)
    })

    it('has a state for a member the API turns away, a failure with a retry, and an account with no traffic', () => {
      expect(html.overview).toContain('data-overview="forbidden"')
      expect(html.overview).toContain('Usage is shown to every member of a team.')
      expect(html.overview).toContain('data-overview="error"')
      expect(html.overview).toContain('Usage could not be loaded')
      expect(html.overview).toContain('data-overview="empty"')
      expect(html.overview).toContain('YOUR_PUBLISHABLE_KEY')
      expect(html.overview).toContain('data-overview="checklist"')
      for (const step of ['Verify your email', 'Create an API key', 'Make a first request', 'Add an origin restriction'])
        expect(html.overview).toContain(step)
    })

    it('links the quota banner to billing and says when the numbers were read', () => {
      expect(html.overview).toContain('data-overview-quota')
      expect(html.overview).toContain('href="/dashboard/billing"')
      expect(html.overview).toContain('data-overview="freshness"')
      // One flush interval plus the report cache (config/mapshq.ts).
      expect(clientData(html.overview).lagSeconds).toBe(Number(config.mapshq.metering.flushSeconds) + Number(config.mapshq.usage.cacheSeconds))
    })

    it('charts the period by day only for an account with traffic, from the report it already loaded', () => {
      const activity = html.overview.slice(html.overview.indexOf('data-overview="activity"'))
      expect(html.overview).toContain('data-overview="activity"')
      expect(activity).toContain('data-stx-chart')
      expect(activity).toContain('Requests and sessions per day this period')
      // The chart says what an empty period means rather than the stock text.
      expect(html.overview).not.toContain('No data to show yet')
    })

    it('shows the answers: requests, error rate, median time, by status and by country', () => {
      expect(html.overview.match(/call\(`\/api\/usage\/requests/g)).toHaveLength(1)
      for (const label of ['Requests answered', 'Error rate', 'Median time to answer'])
        expect(html.overview).toContain(label)
      expect(html.overview).toContain('data-overview="by-status"')
      expect(html.overview).toContain('data-overview="by-country"')
      expect(html.overview).toContain('data-overview="stats-unavailable"')
    })

    it('narrows the chart and the answers to one key with ?key=', () => {
      expect(html.overview).toContain('data-overview="key-filter"')
      expect(html.overview).toContain('key_id=${encodeURIComponent(keyFilter)}')
    })
  })

  describe('the usage page', () => {
    it('renders on the dashboard layout as the Usage entry', () => {
      expect(html.usage).toContain('<title>Usage · MapsHQ</title>')
      expect(html.usage).toMatch(/href="\/dashboard\/usage"[^>]*aria-current="page"/)
      expect(html.usage.match(/call\(`\/api\/usage\?daily=1\$\{/g)).toHaveLength(1)
    })

    it('has the range presets, the date range picker and the endpoint, project and key filters', () => {
      for (const preset of ['Today', '7 days', 'This period', 'Last period'])
        expect(html.usage).toContain(preset)
      expect(html.usage).toContain('data-stx-range-picker')
      expect(html.usage).toContain('data-usage="endpoint-filter"')
      expect(html.usage).toContain('<label for="usage-endpoint"')
      expect(html.usage).toContain('data-usage="project-filter"')
      expect(html.usage).toContain('data-usage="key-filter"')
      // "Last period" reads the previous month's report.
      expect(html.usage).toContain('&period=previous')
    })

    it('charts the range and breaks it down by key, by status and by caller country', () => {
      expect(html.usage).toContain('data-usage="chart"')
      expect(html.usage).toContain('data-stx-chart')
      expect(html.usage).toContain('aria-label="Export Usage by key as CSV"')
      expect(html.usage).toContain('call(`/api/usage/keys?')
      expect(html.usage).toContain('call(`/api/usage/requests?')
      expect(html.usage).toContain('data-usage="by-status"')
      expect(html.usage).toContain('data-usage="by-country"')
      expect(html.usage).toContain('data-usage="breakdown-unavailable"')
    })

    it('tables the range by endpoint and by day, with a CSV export of what is shown', () => {
      expect(html.usage).toContain('data-usage="by-endpoint"')
      expect(html.usage).toContain('<caption class="sr-only">Usage by endpoint for the range shown</caption>')
      expect(html.usage).toContain('data-stx-data-grid')
      expect(html.usage).toContain('aria-label="Export Usage by day as CSV"')
      expect(html.usage).toContain('data-usage="empty-range"')
      expect(html.usage).toContain('data-usage="forbidden"')
    })
  })

  describe('both pages', () => {
    it('offer every endpoint meter in their filters, and label the permanent geocoding meter as its own', () => {
      // One labelled list (app/Billing/labels.ts), handed to both pages.
      expect(ENDPOINT_OPTIONS.map(e => e.value)).toEqual([...ENDPOINT_METERS])
      expect(ENDPOINT_OPTIONS.every(e => e.label && e.label !== e.value)).toBe(true)
      expect(ENDPOINT_OPTIONS.find(e => e.value === 'geocode_permanent')).toMatchObject({ billedAs: 'Permanent requests', billing: 'geocode_permanent' })
      expect(ENDPOINT_OPTIONS.find(e => e.value === 'navigation')).toMatchObject({ billedAs: 'Sessions', billing: 'sessions' })
      for (const file of ['resources/views/dashboard/index.stx', 'resources/views/dashboard/usage.stx']) {
        const page = readFileSync(file, 'utf8')
        expect(page).toMatch(/import \{[^}]*ENDPOINT_OPTIONS[^}]*\} from '~\/app\/Billing\/labels'/)
        expect(page).toContain('const ENDPOINTS: readonly EndpointOption[] = endpoints')
        expect(page).not.toMatch(/value: 'suggest_sessions', label:/)
      }
    })
  })

  describe('the data the pages read', () => {
    it('is the same report as GET /v1/usage, and its daily rows add up to the period totals', async () => {
      const key = { teamId: acme.teamId, projectId: acme.projectId, keyId }
      recordUsage(key, 'geocode_requests', 30)
      recordUsage(key, 'reverse_requests', 4)
      recordUsage(key, 'suggest_sessions', 9)
      await flushUsage()
      recordUsage(key, 'verify_requests', 2) // still buffered: counted all the same
      clearUsageCache()

      const page = await (await actingAs(acme.owner).get('/api/usage?daily=1')).json() as Report
      const v1 = await (await http.get('/v1/usage', { query: { daily: '1' }, headers: readKey })).json() as Report
      expect(page.meters).toEqual(v1.meters)
      expect(page.daily).toEqual(v1.daily)
      expect(page.period).toEqual(v1.period)

      const used = Object.fromEntries(page.meters.map(m => [m.meter, m.used]))
      expect(used).toEqual({ sessions: 9, requests: 36, geocode_permanent: 0 })
      // What the usage page shows for "This period": the daily rows, summed per billing meter.
      const sum = (pick: (meter: string) => boolean) => page.daily.filter(r => pick(r.meter)).reduce((n, r) => n + r.count, 0)
      expect(sum(m => m === 'suggest_sessions')).toBe(used.sessions)
      expect(sum(m => m !== 'suggest_sessions' && m !== 'geocode_permanent')).toBe(used.requests)
      expect(sum(m => m === 'geocode_permanent')).toBe(used.geocode_permanent)
      for (const row of page.daily)
        expect(row.day.startsWith(page.period.key)).toBe(true)
    })

    it('reports the previous period with period=previous, the same on the page and GET /v1/usage', async () => {
      const now = new Date()
      const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1)
      const key = `${previous.toISOString().slice(0, 7)}`
      const day = `${key}-15`
      await db.insertInto('usage_daily').values({ team_id: acme.teamId, project_id: acme.projectId, api_key_id: keyId, meter: 'geocode_requests', day, source: 'api', count: 7 } as never).execute()

      const page = await (await actingAs(acme.owner).get('/api/usage?daily=1&period=previous')).json() as Report
      const v1 = await (await http.get('/v1/usage', { query: { daily: '1', period: 'previous' }, headers: readKey })).json() as Report
      expect(page.period.key).toBe(key)
      expect(page.period.end.slice(0, 7)).toBe(now.toISOString().slice(0, 7))
      expect(page.daily).toEqual([{ day, meter: 'geocode_requests', count: 7, playground: 0 }])
      expect(v1.period).toEqual(page.period)
      expect(v1.daily).toEqual(page.daily)
      // A period that is over is projected at what it used.
      for (const meter of page.meters)
        expect(meter.projected).toBe(meter.used)

      // This period is untouched by it.
      const current = await (await actingAs(acme.owner).get('/api/usage?daily=1')).json() as Report
      expect(current.daily.some(row => row.day === day)).toBe(false)

      const refused = await actingAs(acme.owner).get('/api/usage?period=last-year')
      expect(refused.status).toBe(422)
      expect(Object.keys((await refused.json() as { errors: Record<string, unknown> }).errors)).toEqual(['period'])
    })

    it('reports the state the quota banner shows', async () => {
      const report = await (await actingAs(acme.owner).get('/api/usage')).json() as Report
      for (const meter of report.meters)
        expect(['ok', 'warn', 'over']).toContain(meter.state)
    })

    it('shows usage to every role, and tells anyone else why not', async () => {
      const viewer = await person('OverviewViewer', acme.teamId, 'viewer')
      expect((await actingAs(viewer).get('/api/usage?daily=1')).status).toBe(200)
      const billing = await person('OverviewBilling', acme.teamId, 'billing')
      expect((await actingAs(billing).get('/api/usage?daily=1')).status).toBe(200)

      const stranger = await person('OverviewStranger', null)
      const refused = await actingAs(stranger).get('/api/usage?daily=1')
      expect(refused.status).toBe(403)
      const body = await refused.json() as { error?: string, message?: string }
      expect(String(body.error || body.message || '')).not.toBe('')

      expect((await featureTest().get('/api/usage?daily=1')).status).toBe(401)
    })

    it('gives the checklist what each step ticks from', async () => {
      const unverified = await person('OverviewNew', acme.teamId, 'member', false)
      const me = await (await actingAs(unverified).get('/me')).json() as Record<string, unknown>
      expect(me.email_verified_at ?? null).toBeNull()
      const verified = await (await actingAs(acme.owner).get('/me')).json() as Record<string, unknown>
      expect(verified.email_verified_at).toBeTruthy()

      const projects = await (await actingAs(acme.owner).get('/api/projects')).json() as { data: Array<{ uuid: string }> }
      expect(projects.data.map(p => p.uuid)).toContain(acme.projectUuid)
      const keys = await (await actingAs(acme.owner).get(`/api/projects/${acme.projectUuid}/keys`)).json() as { data: Array<Record<string, any>> }
      const web = keys.data.find(k => k.name === 'Web')!
      expect(web).toMatchObject({ kind: 'publishable', allowedOrigins: ['https://shop.example'], revokedAt: null })
      expect(String(web.hint)).toStartWith('mapshq_pk_')
      expect(JSON.stringify(keys)).not.toContain(readKey['X-MapsHQ-Key'])

      // Billing members cannot list keys: the page marks those steps as not known rather than to do.
      const billing = await person('OverviewBillingKeys', acme.teamId, 'billing')
      expect((await actingAs(billing).get('/api/projects')).status).toBe(403)
    })
  })
})
