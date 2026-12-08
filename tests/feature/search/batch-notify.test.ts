import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, createApiKey } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { configureWebhooks, createWebhookEndpoint, findWebhookDelivery, resetWebhooks } from '@stacksjs/notifications/webhooks'
import { invalidateEntitlements } from '@stacksjs/payments'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs, emailsTo, http, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { resetUsageMeters } from '../../../app/Billing/meter'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { clearProjectTeamCache } from '../../../app/Support/projects'
import { setNoticePreferences } from '../../../app/Support/team-notices'
import { teamOwner } from '../../../app/Webhooks/customer'
import { dashboardGroups } from '../../../resources/data/navigation'
import { activateSampleRelease } from '../../fixtures/release'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../../app/Models/Team.ts' as string) as { default: any }

/**
 * What a batch job tells the team when it ends (#143): one signed webhook to
 * the endpoints that subscribe, one email to the member who created the
 * submitting key (owners and admins when nobody did), each turned off per job
 * with `notify` or per project in its settings; and the dashboard lists every
 * job with the webhook deliveries it caused. The test queue runs a job as it
 * is dispatched (QUEUE_DRIVER sync).
 */

interface Job { id: string, status: string }
interface DashboardBatch { id: string, status: string, notify: { email: boolean, webhook: boolean }, expires_at: string, deliveries: Array<{ event: string, url: string, attempt: number, status: string }> }

type Role = 'owner' | 'admin' | 'member' | 'viewer'

const rows = (n: number) => Array.from({ length: n }, () => ({ q: 'Pennsylvania Ave NW, Washington' }))

async function batchRow(publicId: string): Promise<Record<string, any>> {
  return await db.selectFrom('geocode_batches').where('public_id', '=', publicId).selectAll().executeTakeFirstOrThrow() as Record<string, any>
}

describe('batch notifications (#143)', () => {
  const people = {} as Record<Role, { id: number, email: string }>
  let teamId: number
  let project: { id: number, uuid: string }
  let restoreRelease: () => Promise<void> = async () => {}
  const queued: string[] = []

  async function person(name: string) {
    const user = await User.create({ name, email: `${name.toLowerCase()}@notify.test`, password: 'correct horse battery staple' })
    // Verified, as creating keys needs (#71).
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
    return { id: Number(user.id), email: String(user.email) }
  }

  /** A secret key made in the dashboard by `as`, so the audit log names its creator. */
  async function dashboardKey(as: Role): Promise<string> {
    const res = await actingAs(people[as]).post(`/api/projects/${project.uuid}/keys`, { name: `Batch by ${as}`, kind: 'secret', scopes: ['batch'], allowed_origins: [], allowed_ips: [] })
    expect(res.status).toBe(201)
    return (await res.json() as { data: { key: string } }).data.key
  }

  function submit(key: string, body: Record<string, unknown>): Promise<Response> {
    return http.post('/v1/batch', { headers: { 'X-MapsHQ-Key': key }, body })
  }

  /** Listeners run after the event: wait for the job's mail and webhook to be queued. */
  async function settled(check: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !check(); i++)
      await Bun.sleep(10)
  }

  async function batches(as: Role = 'owner'): Promise<DashboardBatch[]> {
    const res = await actingAs(people[as]).get('/api/batches')
    expect(res.status).toBe(200)
    return (await res.json() as { data: DashboardBatch[] }).data
  }

  beforeAll(async () => {
    await refreshDatabase()
    resetUsageMeters()
    clearApiKeyCache()
    clearProjectTeamCache()
    const index = streetIndex()
    if (!(index instanceof MemoryStreetIndex))
      throw new Error('feature tests run on the memory engine')
    restoreRelease = await activateSampleRelease(index, 'batch-notify-sample')
    await bootAppListeners({ base: process.cwd() })

    const team = await Team.create({ name: 'Notify Co' })
    teamId = Number(team.id)
    for (const role of ['owner', 'admin', 'member', 'viewer'] as Role[]) {
      people[role] = await person(`Notify${role}`)
      await TeamMember.create({ team_id: teamId, user_id: people[role].id, role, status: 'active' })
    }
    await recordTermsAcceptance(teamId, currentTermsVersion())
    // The keys these tests make would mail owners and admins too (#105): only batch mail is under test.
    for (const role of ['owner', 'admin'] as Role[])
      await setNoticePreferences(people[role].id, { key_changes: false })
    await db.insertInto('subscriptions').values({ type: 'default', plan: 'mapshq_business_monthly', provider_id: 'sub_test_notify', provider_status: 'active', unit_price: 0, provider_type: 'stripe', owner_type: 'team', owner_id: String(teamId) } as never).execute()
    invalidateEntitlements({ type: 'team', id: teamId })
    const created = await actingAs(people.owner).post('/api/projects', { name: 'Geocoder' })
    project = (await created.json() as { data: { id: number, uuid: string } }).data
    configureWebhooks({ enqueue: async (id) => { queued.push(id) }, outbound: { allowPrivate: true, allowHttp: true } })
    await createWebhookEndpoint(teamOwner(teamId), { url: 'http://127.0.0.1:9/batches', events: ['batch.completed', 'batch.failed'] })
  }, 60_000)

  beforeEach(() => {
    queued.length = 0
    mailFake()
    configureWebhooks({ enqueue: async (id) => { queued.push(id) }, outbound: { allowPrivate: true, allowHttp: true } })
  })

  afterAll(async () => {
    restoreMail()
    resetWebhooks()
    clearApiKeyCache()
    await restoreRelease()
  })

  it('emails the member who created the submitting key, and sends one signed webhook with the job\'s times', async () => {
    const key = await dashboardKey('member')
    const res = await submit(key, { rows: rows(2) })
    expect(res.status).toBe(202)
    const job = await res.json() as Job
    await settled(() => queued.length > 0 && emailsTo(people.member.email).length > 0)

    const mail = emailsTo(people.member.email)
    expect(mail).toHaveLength(1)
    expect(String(mail[0]!.subject)).toBe(`Batch ${job.id} finished: 2 of 2 rows matched`)
    for (const role of ['owner', 'admin', 'viewer'] as Role[])
      expect(emailsTo(people[role].email)).toHaveLength(0)

    expect(queued).toHaveLength(1)
    const delivery = (await findWebhookDelivery(queued[0]!))!
    const row = await batchRow(job.id)
    expect(row.webhook_message_id).toBe(delivery.messageId)
    const { data } = JSON.parse(delivery.payload) as { data: Record<string, unknown> }
    expect(data).toMatchObject({ id: job.id, status: 'completed', rows: 2, processed: 2, matched: 2 })
    expect(new Date(String(data.finished_at)).getTime()).toBeGreaterThanOrEqual(new Date(String(data.created_at)).getTime())
    expect(new Date(String(data.result_expires_at)).getTime() - new Date(String(data.created_at)).getTime()).toBe(7 * 86_400_000)

    expect(String(mail[0]!.html ?? mail[0]!.text)).toContain(`/dashboard/batches#${job.id}`)

    const download = await actingAs(people.member).get(`/api/batches/${job.id}/results`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toBe(`attachment; filename="${job.id}.ndjson"`)
    expect((await download.text()).trim().split('\n').map(line => JSON.parse(line).status)).toEqual(['matched', 'matched'])
    expect((await actingAs(people.viewer).get(`/api/batches/${job.id}/results`)).status).toBe(403)
    expect((await actingAs(people.owner).get('/api/batches/batch_doesnotexist/results')).status).toBe(404)

    const listed = (await batches()).find(b => b.id === job.id)!
    expect(listed).toMatchObject({ status: 'completed', notify: { email: true, webhook: true } })
    expect(listed.deliveries).toEqual([expect.objectContaining({ event: 'batch.completed', url: 'http://127.0.0.1:9/batches', attempt: 1 })])
  })

  it('sends nothing the job turned off, and refuses a notify it does not understand', async () => {
    const key = await dashboardKey('member')
    const quiet = await (await submit(key, { rows: rows(1), notify: { email: false, webhook: false } })).json() as Job
    await Bun.sleep(100)
    expect(queued).toHaveLength(0)
    expect(emailsTo(people.member.email)).toHaveLength(0)
    expect(await batchRow(quiet.id)).toMatchObject({ webhook_message_id: null })
    expect((await batches()).find(b => b.id === quiet.id)).toMatchObject({ notify: { email: false, webhook: false }, deliveries: [] })

    for (const notify of ['yes', { email: 'no' }, { sms: true }, [true]]) {
      const res = await submit(key, { rows: rows(1), notify })
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_parameter' })
    }
  })

  it('follows the project\'s defaults, which a job\'s own notify overrides, CSV included', async () => {
    const off = await actingAs(people.owner).patch(`/api/projects/${project.uuid}`, { batch_email: false, batch_webhook: false })
    expect(off.status).toBe(200)
    const key = await dashboardKey('member')

    const byDefault = await (await submit(key, { rows: rows(1) })).json() as Job
    await Bun.sleep(100)
    expect(queued).toHaveLength(0)
    expect(emailsTo(people.member.email)).toHaveLength(0)
    expect((await batches()).find(b => b.id === byDefault.id)!.notify).toEqual({ email: false, webhook: false })

    const csv = await http.post('/v1/batch?notify_webhook=true', { headers: { 'X-MapsHQ-Key': key, 'Content-Type': 'text/csv' }, body: 'q\n"Pennsylvania Ave NW, Washington"\n' })
    expect(csv.status).toBe(202)
    const fromCsv = await csv.json() as Job
    await settled(() => queued.length > 0)
    expect(queued).toHaveLength(1)
    expect(emailsTo(people.member.email)).toHaveLength(0)
    expect((await batches()).find(b => b.id === fromCsv.id)!.notify).toEqual({ email: false, webhook: true })
    expect((await http.post('/v1/batch?notify_email=maybe', { headers: { 'X-MapsHQ-Key': key, 'Content-Type': 'text/csv' }, body: 'q\nx\n' })).status).toBe(400)

    expect((await actingAs(people.owner).patch(`/api/projects/${project.uuid}`, { batch_email: 'no' })).status).toBe(422)
    expect((await actingAs(people.owner).patch(`/api/projects/${project.uuid}`, { batch_email: true, batch_webhook: true })).status).toBe(200)
  })

  it('emails owners and admins about a key nobody created in the dashboard, each free to turn it off', async () => {
    const { plaintext } = await createApiKey({ owner: { type: 'Project', id: project.id }, name: 'Connected app', kind: 'secret', scopes: ['batch'] })
    await setNoticePreferences(people.admin.id, { batch_ended: false })
    const job = await (await submit(plaintext, { rows: rows(1) })).json() as Job
    await settled(() => emailsTo(people.owner.email).length > 0)
    expect(emailsTo(people.owner.email)).toHaveLength(1)
    expect(String(emailsTo(people.owner.email)[0]!.subject)).toContain(job.id)
    expect(emailsTo(people.admin.email)).toHaveLength(0)
    expect(emailsTo(people.member.email)).toHaveLength(0)
    await setNoticePreferences(people.admin.id, { batch_ended: true })
  })

  it('keeps the creator\'s own choice when they turned batch emails off', async () => {
    const key = await dashboardKey('member')
    await setNoticePreferences(people.member.id, { batch_ended: false })
    await submit(key, { rows: rows(1) })
    await settled(() => queued.length > 0)
    await Bun.sleep(50)
    for (const role of ['owner', 'admin', 'member'] as Role[])
      expect(emailsTo(people[role].email)).toHaveLength(0)
    await setNoticePreferences(people.member.id, { batch_ended: true })
  })

  it('lists only the team\'s own jobs, for anyone who can see its keys', async () => {
    const other = await Team.create({ name: 'Elsewhere Notify Co' })
    const outsider = await person('NotifyOutsider')
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(other.id, currentTermsVersion())
    const res = await actingAs(outsider).get('/api/batches')
    expect(res.status).toBe(200)
    expect((await res.json() as { data: unknown[] }).data).toEqual([])
    expect((await batches('viewer')).length).toBeGreaterThan(0)
    expect((await actingAs(people.owner).get('/api/batches?limit=0')).status).toBe(422)
    expect((await actingAs(people.owner).get(`/api/batches?project=${project.uuid}&limit=1`)).status).toBe(200)
  })

  it('renders the batches and webhooks pages in the dashboard nav', async () => {
    const project = dashboardGroups.find(group => group.label === 'Project')!.links
    expect(project.some(link => link.href === '/dashboard/batches')).toBe(true)
    const team = dashboardGroups.find(group => group.label === 'Team')!.links
    expect(team.some(link => link.href === '/dashboard/webhooks')).toBe(true)
    const options = await loadStxConfig(process.cwd())
    const batchesHtml = await renderTemplate('resources/views/dashboard/batches.stx', { options })
    expect(batchesHtml).toContain('<title>Batches · MapsHQ</title>')
    expect(batchesHtml).toContain('/api/batches?limit=50')
    const webhooksHtml = await renderTemplate('resources/views/dashboard/webhooks.stx', { options })
    expect(webhooksHtml).toContain('<title>Webhooks · MapsHQ</title>')
    for (const marker of ['ready', 'add', 'empty', 'denied'])
      expect(webhooksHtml).toContain(`data-webhooks="${marker}"`)
  }, 120_000)
})
