import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { configureWebhooks, createWebhookEndpoint, resetWebhooks } from '@stacksjs/notifications/webhooks'
import { invalidateEntitlements } from '@stacksjs/payments'
import { actingAs, http } from '@stacksjs/testing'
import { currentTermsVersion, recordTermsAcceptance } from '../../app/Legal/terms'
import Export from '../../app/Models/Export'
import Extract from '../../app/Models/Extract'
import Style from '../../app/Models/Style'
import StyleVersion from '../../app/Models/StyleVersion'
import { pruneRetainedData } from '@stacksjs/orm'
import { orphanedTeams, pruneConnectCodes, pruneExpiredData } from '../../app/Support/retention'
import { exportRow, SECRET_COLUMN, TEAM_EXPORT_FORMAT } from '../../app/Support/team-export'
import { freshBillingState } from '../fixtures/billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }
const { default: Team } = await import('../../app/Models/Team.ts' as string) as { default: any }

/**
 * Privacy (#112): what the team export hands over, what the retention job
 * deletes and when, and that a deleted team's data is gone a closed-account
 * period later while its invoices and audit trail stay.
 */

const DAY_MS = 86_400_000
const PASSWORD = 'correct horse battery staple'
type Role = 'owner' | 'admin' | 'member'

const dir = mkdtempSync(join(tmpdir(), 'mapshq-privacy-'))
const originalTilesetDir = config.mapshq.tilesets.dir

let seq = 0
async function teamWith(name: string) {
  seq += 1
  const team = await Team.create({ name })
  const people = {} as Record<Role, { id: number, email: string }>
  for (const role of ['owner', 'admin', 'member'] as Role[]) {
    const email = `${role}${seq}@privacy.test`
    const created = await User.create({ name: `${role} ${seq}`, email, password: PASSWORD })
    await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(created.id)).execute()
    await TeamMember.create({ team_id: team.id, user_id: created.id, role, status: 'active' })
    people[role] = { id: Number(created.id), email }
  }
  await recordTermsAcceptance(team.id, currentTermsVersion())
  invalidateEntitlements({ type: 'team', id: team.id })
  return { id: Number(team.id), name, people }
}

interface Seeded {
  project: string
  projectId: number
  key: string
  files: { export: string, extract: string, prebuilt: string, tileset: string }
}

/** A team with a project, a key, usage, files, a style, a webhook and an ended plan. */
async function seed(team: Awaited<ReturnType<typeof teamWith>>): Promise<Seeded> {
  const made = await actingAs(team.people.owner).post('/api/projects', { name: `Shop ${team.id}` })
  expect(made.status).toBe(201)
  const project = String(((await made.json()) as { data: { uuid: string } }).data.uuid)
  const projectId = Number((await db.selectFrom('projects').select(['id']).where('uuid', '=', project).executeTakeFirst() as { id: number }).id)
  const keyed = await actingAs(team.people.owner).post(`/api/projects/${project}/keys`, { name: 'Server', kind: 'secret' })
  expect(keyed.status).toBe(201)
  const key = ((await keyed.json()) as { data: { key: string } }).data.key

  const stamp = new Date().toISOString()
  await db.insertInto('usage_daily').values({ team_id: team.id, project_id: projectId, api_key_id: 1000 + team.id, meter: 'geocode_requests', day: '2026-12-05', source: 'api', count: 42, created_at: stamp, updated_at: stamp } as never).execute()

  const files = {
    export: join(dir, `export-${team.id}.csv`),
    extract: join(dir, `extract-${team.id}.pmtiles`),
    prebuilt: join(dir, 'prebuilt-FR-z10.pmtiles'),
    tileset: join(dir, 'tilesets', String(team.id), 'ts_1-v1.pmtiles'),
  }
  mkdirSync(join(dir, 'tilesets', String(team.id)), { recursive: true })
  for (const file of Object.values(files))
    writeFileSync(file, 'x')

  await Export.create({ publicId: `exp_privacy_${team.id}`, teamId: team.id, project_id: projectId, type: 'usage_by_day', format: 'csv', status: 'ready', storagePath: files.export } as never)
  await Extract.create({ publicId: `ext_privacy_${team.id}`, teamId: team.id, project_id: projectId, bbox: '[2,48,3,49]', status: 'ready', storagePath: files.extract, prebuilt: false } as never)
  await Extract.create({ publicId: `ext_prebuilt_${team.id}`, teamId: team.id, project_id: projectId, region: 'FR', bbox: '[-5,41,10,51]', status: 'ready', storagePath: files.prebuilt, prebuilt: true } as never)
  const style = await Style.create({ owner: `team:${team.id}`, team_id: team.id, slug: `brand-${team.id}`, name: 'Brand', document: '{"version":8}', contentHash: 'a1b2c3d4e5f6' } as never)
  await StyleVersion.create({ style_id: style.id, version: 1, document: '{"version":8}', contentHash: 'a1b2c3d4e5f6' } as never)
  await createWebhookEndpoint({ type: 'team', id: team.id }, { url: 'http://127.0.0.1:9/hook', events: ['*'] })
  await db.insertInto('subscriptions').values({
    type: 'default', plan: 'mapshq_pro_monthly', provider_id: `sub_privacy_${team.id}`, provider_status: 'canceled', unit_price: 0,
    provider_type: 'stripe', owner_type: 'team', owner_id: String(team.id), user_id: team.people.owner.id, ends_at: new Date(Date.now() - DAY_MS).toISOString(),
  } as never).execute()
  invalidateEntitlements({ type: 'team', id: team.id })
  return { project, projectId, key, files }
}

/** Every key anywhere in a JSON value. */
function keysIn(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) keysIn(item, found)
  }
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.push(key)
      keysIn(inner, found)
    }
  }
  return found
}

async function suggest(key: string) {
  return await http.get('/v1/suggest', { query: { q: '1600 pennsy' }, headers: { 'X-MapsHQ-Key': key } })
}

let acme: Awaited<ReturnType<typeof teamWith>>
let globex: Awaited<ReturnType<typeof teamWith>>
let acmeData: Seeded
let globexData: Seeded

describe('privacy (#112)', () => {
  beforeAll(async () => {
    await freshBillingState('privacy')
    config.mapshq.tilesets.dir = join(dir, 'tilesets')
    configureWebhooks({ enqueue: async () => {}, outbound: { allowPrivate: true, allowHttp: true } })
    acme = await teamWith('Acme Privacy')
    globex = await teamWith('Globex Privacy')
    acmeData = await seed(acme)
    globexData = await seed(globex)
  }, 60_000)

  afterAll(() => {
    config.mapshq.tilesets.dir = originalTilesetDir
    resetWebhooks()
    rmSync(dir, { recursive: true, force: true })
  })

  describe('the team export', () => {
    it('gives owners and admins everything held for the team, without secrets', async () => {
      const res = await actingAs(acme.people.owner).get('/api/team/export')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="mapshq-team-\d+-\d{4}-\d{2}-\d{2}\.json"$/)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const data = await res.json() as any

      expect(data).toMatchObject({ format: TEAM_EXPORT_FORMAT, version: 1, team: { id: acme.id, name: 'Acme Privacy' } })
      expect(data.members.map((m: any) => m.email).sort()).toEqual(Object.values(acme.people).map(p => p.email).sort())
      const project = data.projects.find((p: any) => p.uuid === acmeData.project)
      expect(project.keys).toHaveLength(1)
      expect(project.keys[0]).toMatchObject({ name: 'Server', kind: 'secret' })
      expect(data.usage.daily).toEqual([expect.objectContaining({ meter: 'geocode_requests', count: 42 })])
      expect(data.billing.subscriptions).toEqual([expect.objectContaining({ provider_id: `sub_privacy_${acme.id}` })])
      expect(data.webhooks.endpoints).toEqual([expect.objectContaining({ url: 'http://127.0.0.1:9/hook' })])
      expect(data.content.styles[0]).toMatchObject({ slug: `brand-${acme.id}`, versions: [expect.objectContaining({ version: 1 })] })
      expect(data.content.extracts).toHaveLength(2)
      expect(data.content.exports).toHaveLength(1)
      expect(data.auditLog.length).toBeGreaterThan(0)
      expect(data.retention.closedAccountDays).toBe(config.mapshq.privacy.retention.closedAccountDays)

      // Nothing of another team, and no credential under any name.
      const text = JSON.stringify(data)
      expect(text).not.toContain(globexData.project)
      expect(text).not.toContain(acmeData.key)
      expect(keysIn(data).filter(k => SECRET_COLUMN.test(k))).toEqual([])

      const recorded = await db.selectFrom('activities').select(['type']).where('team_id', '=', acme.id).where('type', '=', 'team.exported').execute()
      expect(recorded).toHaveLength(1)

      expect((await actingAs(acme.people.admin).get('/api/team/export')).status).toBe(200)
    })

    it('is refused to members without data.export', async () => {
      expect((await actingAs(acme.people.member).get('/api/team/export')).status).toBe(403)
      expect((await http.get('/api/team/export')).status).toBe(401)
    })

    it('is limited per person, and signed-out requests do not use the limit up (#106)', async () => {
      for (let i = 0; i < 7; i++)
        expect((await http.get('/api/team/export')).status).toBe(401)
      const statuses: number[] = []
      for (let i = 0; i < 6; i++)
        statuses.push((await actingAs(acme.people.admin).get('/api/team/export')).status)
      expect(statuses[0]).toBe(200)
      expect(statuses.at(-1)).toBe(429)
      expect((await actingAs(acme.people.owner).get('/api/team/export')).status).toBe(200)
    })

    it('drops credential columns and parses JSON text', () => {
      expect(exportRow({ id: 1, key_hash: 'abc', secret: 's', previous_secret: 'p', client_secret: 'c', password: 'x', scopes: '["geocode"]', hint: 'a1b2' }))
        .toEqual({ id: 1, scopes: ['geocode'], hint: 'a1b2' })
    })
  })

  describe('retention', () => {
    it('deletes expired connect codes and keeps live ones', async () => {
      const now = Date.now()
      await db.insertInto('hq_connect_codes').values([
        { code_hash: 'a'.repeat(64), app: 'Old', status: 'pending', expires_at: now - 1000 },
        { code_hash: 'b'.repeat(64), app: 'Live', status: 'pending', expires_at: now + 60_000 },
      ] as never).execute()
      expect(await pruneConnectCodes(new Date(now))).toBe(1)
      const left = await db.selectFrom('hq_connect_codes').select(['app']).execute() as Array<{ app: string }>
      expect(left.map(r => r.app)).toEqual(['Live'])
    })

    it('gives a new connect code the lifetime the privacy policy states', async () => {
      const before = Date.now()
      const res = await http.post('/api/cli/connect', { body: JSON.stringify({ app: 'Lifetime' }), headers: { 'Content-Type': 'application/json' } })
      expect(res.status).toBeLessThan(300)
      const row = await db.selectFrom('hq_connect_codes').select(['expires_at']).where('app', '=', 'Lifetime').executeTakeFirst() as { expires_at: number }
      const minutes = (Number(row.expires_at) - before) / 60_000
      expect(minutes).toBeGreaterThan(config.mapshq.privacy.retention.connectCodesMinutes - 0.1)
      expect(minutes).toBeLessThanOrEqual(config.mapshq.privacy.retention.connectCodesMinutes + 0.1)
    })

    it('lets the framework delete abuse signals past their declared retention', async () => {
      const days = config.mapshq.privacy.retention.abuseSignalsDays
      const at = (d: number) => new Date(Date.now() - d * DAY_MS).toISOString().slice(0, 19).replace('T', ' ')
      for (const [age, requests] of [[days + 5, 111], [days - 5, 222]] as const) {
        await db.insertInto('abuse_signals').values({ api_key_id: 1, team_id: acme.id, window_start: at(age), requests, score: 0.9, breakdown: '{}', action: 'flagged', created_at: at(age), updated_at: at(age) } as never).execute()
      }
      const run = await pruneRetainedData({ actor: 'test' })
      expect(run.changes.find(c => c.model === 'AbuseSignal')).toMatchObject({ action: 'delete', changed: 1 })
      const left = await db.selectFrom('abuse_signals').select(['requests']).where('team_id', '=', acme.id).execute() as Array<{ requests: number }>
      expect(left.map(r => Number(r.requests))).toEqual([222])
    })
  })

  describe('a deleted team', () => {
    it('loses its keys and its data at once, keeping invoices and the audit trail', async () => {
      expect((await suggest(globexData.key)).status).toBe(200)
      const deleted = await actingAs(globex.people.owner).delete(`/api/teams/${globex.id}`, { name: globex.name, password: PASSWORD })
      expect(deleted.status).toBe(200)
      expect(await db.selectFrom('teams').select(['id']).where('id', '=', globex.id).execute()).toEqual([])
      expect((await suggest(globexData.key)).status).toBe(401)

      for (const table of ['projects', 'usage_daily', 'exports', 'extracts', 'styles'])
        expect(await db.selectFrom(table as never).select('id' as never).where('team_id' as never, '=', globex.id).execute()).toEqual([])
      expect(await db.selectFrom('api_keys').select(['id']).where('owner_type', '=', 'Project').where('owner_id', '=', String(globexData.projectId)).execute()).toEqual([])
      expect(await db.selectFrom('style_versions').select(['id']).execute()).toHaveLength(1)

      // The export, the custom extract and the tileset folder go; the shared prebuilt extract stays.
      expect(existsSync(globexData.files.export)).toBe(false)
      expect(existsSync(globexData.files.extract)).toBe(false)
      expect(existsSync(join(dir, 'tilesets', String(globex.id)))).toBe(false)
      expect(existsSync(globexData.files.prebuilt)).toBe(true)

      expect(await db.selectFrom('subscriptions').select(['id']).where('owner_type', '=', 'team').where('owner_id', '=', String(globex.id)).execute()).toHaveLength(1)
      const trail = await db.selectFrom('activities').select(['type', 'properties']).where('team_id', '=', globex.id).execute() as Array<{ type: string, properties: string | null }>
      expect(trail.map(t => t.type)).toEqual(expect.arrayContaining(['api_key.revoked', 'team.wound_down', 'team.deleted']))
      const windDown = JSON.parse(trail.find(t => t.type === 'team.wound_down')!.properties!)
      expect(windDown).toMatchObject({ keys: 1, projects: 1, webhooks: 1, files: 3 })

      // The other team is untouched.
      expect(await db.selectFrom('projects').select(['id']).where('team_id', '=', acme.id).execute()).not.toEqual([])
      expect(existsSync(acmeData.files.export)).toBe(true)
      expect((await suggest(acmeData.key)).status).toBe(200)
    })

    it('has rows that land after the deletion swept by the daily job', async () => {
      // Usage buffered before the deletion and flushed after it.
      const stamp = new Date().toISOString()
      await db.insertInto('usage_daily').values({ team_id: globex.id, project_id: globexData.projectId, api_key_id: 5000, meter: 'geocode_requests', day: '2026-12-08', source: 'api', count: 3, created_at: stamp, updated_at: stamp } as never).execute()
      expect(await orphanedTeams()).toEqual([globex.id])

      const report = await pruneExpiredData()
      expect(report.orphanedTeams).toEqual([{ teamId: globex.id, rows: { usage_daily: 1 }, files: 0 }])
      expect(await orphanedTeams()).toEqual([])
      expect((await pruneExpiredData()).orphanedTeams).toEqual([])
    })
  })
})
