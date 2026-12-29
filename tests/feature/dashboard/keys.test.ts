import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, verifyApiKey, verifyApiKeyValue } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { actingAs } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { currentTermsVersion, recordTermsAcceptance } from '../../../app/Legal/terms'
import { KEY_SCOPES, PUBLISHABLE_SCOPES } from '../../../app/Support/apiKeys'
import { roleCan } from '../../../app/Support/team-permissions'
import { clientData } from './client-data'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

/**
 * The dashboard API keys page (#122): what the page renders, and every request
 * it makes, sent with the bodies it sends. The page's controls only describe
 * the API's rules; these tests hold the API to them.
 */

interface Key {
  id: string
  name: string
  kind: string
  hint: string
  scopes: string[]
  allowedOrigins: string[]
  allowedIps: string[]
  expiresAt: string | null
  revokedAt: string | null
  key?: string
  previousKeyValidUntil?: string
}

const PAGE = 'resources/views/dashboard/keys.stx'

async function renderPage(): Promise<string> {
  return renderTemplate(PAGE, { options: await loadStxConfig(process.cwd()) })
}

/** A person with a verified email address, which creating and rotating keys need (#71). */
async function person(name: string) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@keys-page.test`, password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(user.id)).execute()
  return user
}

/** A request carrying `key` the way a client sends it. */
const keyed = (key: string, origin?: string) => new Request('http://localhost/v1/suggest', { headers: { 'X-MapsHQ-Key': key, ...(origin ? { Origin: origin } : {}) } })

describe('API keys page (#122): rendering', () => {
  let html: string

  beforeAll(async () => {
    html = await renderPage()
  }, 120_000)

  it('renders on the dashboard layout with the keys nav item active', () => {
    expect(html).toContain('<!-- stx-layout: dashboard -->')
    expect(html).toContain('API keys')
    expect(html).toMatch(/href="\/dashboard\/keys"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/dashboard\/keys"/)
  })

  it('has the project picker, the key list, the create control and the empty states', () => {
    for (const marker of ['project', 'list', 'create', 'empty', 'no-projects', 'forbidden', 'view-only', 'unverified', 'origin-warning', 'snippet', 'trend', 'overlap'])
      expect(html).toContain(`data-keys="${marker}"`)
    expect(html).toContain('data-stx-empty-state')
    expect(html).toContain('data-stx-code-block')
  })

  it('confirms revocation and rotation in dialogs, and shows a new key in the key field', () => {
    // The page's own 4, and the team switcher's.
    expect(html.match(/data-stx-dialog="/g)?.length).toBe(5)
    expect(html).toContain('data-stx-secret-field')
    expect(html).toContain('This cannot be undone')
    expect(html).toContain('Copy this key now. It will not be shown again.')
  })

  it('draws each key\'s last 14 days of requests as a sparkline, and offers the configured rotation overlaps', () => {
    expect(html).toContain('data-stx-sparkline')
    expect(html).toContain(':data="key.usage_14d || []"')
    // The total links to the overview narrowed to the key (#121).
    expect(html).toContain('`/dashboard?key=${encodeURIComponent(key.id)}`')
    expect((clientData(html).keyRules as { overlapChoices: number[] }).overlapChoices).toEqual([...config.mapshq.keys.rotationOverlapChoices])
  })

  it('states the key-cache TTL and rotation overlap from config, and the scopes the API accepts', () => {
    const ttl = config.auth.apiKeys!.cacheTtlSeconds!
    expect(ttl).toBe(30)
    expect(html).toContain('takes effect everywhere within 30 seconds')
    expect(config.mapshq.keys.rotationOverlapSeconds).toBe(86_400)
    expect(clientData(html).overlapText).toBe('24 hours')
    const keyRules = clientData(html).keyRules as { scopes: string[], publishableScopes: string[], maxPerProject: number }
    expect(keyRules.scopes).toEqual([...KEY_SCOPES])
    expect(keyRules.publishableScopes).toEqual([...PUBLISHABLE_SCOPES])
    expect(keyRules.maxPerProject).toBe(config.mapshq.keys.maxPerProject)
  })

  it('is behind the auth middleware', async () => {
    const source = await Bun.file(PAGE).text()
    expect(source).toContain('definePageMeta({ middleware: [\'auth\', \'twoFactor\'] })')
  })
})

describe('API keys page (#122): the flows it drives', () => {
  let owner: { id: number }
  let viewer: { id: number }
  let billing: { id: number }
  let developer: { id: number }
  let outsider: { id: number }
  let teamId: number
  let project: string
  let base: string

  const create = (user: { id: number }, body: Record<string, unknown>) => actingAs(user).post(base, body)
  const listKeys = async (user: { id: number }) => (await (await actingAs(user).get(base)).json() as { data: Key[] }).data

  beforeAll(async () => {
    await refreshDatabase()
    clearApiKeyCache()
    owner = await person('KeysOwner')
    viewer = await person('KeysViewer')
    billing = await person('KeysBilling')
    developer = await person('KeysDeveloper')
    outsider = await person('KeysOutsider')
    const team = await Team.create({ name: 'Keys Page Co' })
    teamId = Number(team.id)
    for (const [user, role] of [[owner, 'owner'], [viewer, 'viewer'], [billing, 'billing'], [developer, 'member']] as const)
      await TeamMember.create({ team_id: team.id, user_id: user.id, role, status: 'active' })
    await recordTermsAcceptance(team.id, currentTermsVersion())
    const other = await Team.create({ name: 'Elsewhere Co' })
    await TeamMember.create({ team_id: other.id, user_id: outsider.id, role: 'owner', status: 'active' })
    await recordTermsAcceptance(other.id, currentTermsVersion())
  }, 60_000)

  afterAll(() => clearApiKeyCache())

  it('starts with no projects, and creates the first one from the empty state', async () => {
    const empty = await actingAs(owner).get('/api/projects')
    expect(empty.status).toBe(200)
    expect((await empty.json() as { data: unknown[] }).data).toEqual([])

    const res = await actingAs(owner).post('/api/projects', { name: 'Storefront' })
    expect(res.status).toBe(201)
    const created = (await res.json() as { data: { uuid: string, name: string } }).data
    expect(created.name).toBe('Storefront')
    project = created.uuid
    base = `/api/projects/${project}/keys`

    const listed = (await (await actingAs(viewer).get('/api/projects')).json() as { data: Array<{ uuid: string, name: string }> }).data
    expect(listed.map(p => p.uuid)).toEqual([project])
  })

  it('refuses a publishable key with no origin, the case the page warns about', async () => {
    const res = await create(owner, { name: 'Web', kind: 'publishable', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })
    expect(res.status).toBe(422)
    expect((await res.json() as { message?: string, error?: string }).message ?? '').toContain('origin')
  })

  it('creates a publishable key restricted to its origins, wildcard subdomains included, and refuses it elsewhere', async () => {
    const res = await create(owner, { name: 'Web', kind: 'publishable', scopes: ['geocode', 'tiles'], allowed_origins: ['https://shop.example', 'https://*.shop.example'], allowed_ips: [] })
    expect(res.status).toBe(201)
    const key = (await res.json() as { data: Key }).data
    expect(key.key!.startsWith('mapshq_pk_')).toBe(true)
    expect(key).toMatchObject({ kind: 'publishable', scopes: ['geocode', 'tiles'], allowedOrigins: ['https://shop.example', 'https://*.shop.example'], allowedIps: [] })

    expect((await verifyApiKey(keyed(key.key!, 'https://shop.example'), { scopes: ['geocode'] })).ok).toBe(true)
    expect((await verifyApiKey(keyed(key.key!, 'https://eu.shop.example'), { scopes: ['tiles'] })).ok).toBe(true)
    expect(await verifyApiKey(keyed(key.key!, 'https://evil.example'), { scopes: ['geocode'] })).toMatchObject({ ok: false, status: 403, reason: 'origin' })
  })

  it('offers a publishable key only the browser scopes', async () => {
    const res = await create(owner, { name: 'Too much', kind: 'publishable', scopes: ['geocode', 'batch'], allowed_origins: ['https://shop.example'], allowed_ips: [] })
    expect(res.status).toBe(422)
  })

  it('shows a secret key in full only in the creation response; the list, the database and the page never have it', async () => {
    const res = await create(owner, { name: 'Server', kind: 'secret', scopes: ['geocode', 'verify'], allowed_origins: [], allowed_ips: ['203.0.113.0/24'] })
    expect(res.status).toBe(201)
    const key = (await res.json() as { data: Key }).data
    expect(key.key!.startsWith('mapshq_sk_')).toBe(true)
    const tail = key.key!.slice('mapshq_sk_'.length)
    expect(key.hint).toBe(`mapshq_sk_${tail.slice(0, 4)}…${tail.slice(-4)}`)

    // What a reload fetches: the page itself and the key list.
    const list = await actingAs(owner).get(base)
    const listText = await list.text()
    expect(listText).not.toContain(key.key!)
    expect(listText).toContain(key.hint)
    expect(await renderPage()).not.toContain(key.key!)
    const rows = await db.unsafe('SELECT * FROM api_keys').execute()
    expect(JSON.stringify(rows)).not.toContain(key.key!)

    expect((await verifyApiKeyValue(key.key!, { ip: '203.0.113.9', scopes: ['verify'] })).ok).toBe(true)
    expect(await verifyApiKeyValue(key.key!, { ip: '198.51.100.1', scopes: ['verify'] })).toMatchObject({ ok: false, reason: 'ip' })
  }, 120_000)

  it('creates a key with the optional expiry date the form sends', async () => {
    const date = new Date(Date.now() + 30 * 86_400_000)
    const expires = new Date(`${date.toISOString().slice(0, 10)}T23:59:59`).toISOString()
    const res = await create(owner, { name: 'Contractor', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [], expires_at: expires })
    expect(res.status).toBe(201)
    const key = (await res.json() as { data: Key }).data
    expect(new Date(key.expiresAt!).getTime()).toBe(new Date(expires).getTime())
  })

  it('edits a key\'s name, scopes and restrictions without changing the key, and audits the change', async () => {
    const created = (await (await create(owner, { name: 'Edit me', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })).json() as { data: Key }).data
    const res = await actingAs(owner).patch(`${base}/${created.id}`, { name: 'Tiles server', scopes: ['tiles'], allowed_origins: [], allowed_ips: ['198.51.100.7'] })
    expect(res.status).toBe(200)
    expect((await res.json() as { data: Key }).data).toMatchObject({ id: created.id, name: 'Tiles server', scopes: ['tiles'], allowedIps: ['198.51.100.7'], hint: created.hint })
    clearApiKeyCache()
    expect((await verifyApiKeyValue(created.key!, { ip: '198.51.100.7', scopes: ['tiles'] })).ok).toBe(true)
    expect(await verifyApiKeyValue(created.key!, { ip: '198.51.100.7', scopes: ['geocode'] })).toMatchObject({ ok: false, reason: 'scope' })

    // An origin on a secret key is the API's to refuse, not the form's alone.
    expect((await actingAs(owner).patch(`${base}/${created.id}`, { allowed_origins: ['https://shop.example'] })).status).toBe(422)

    const audit = await db.selectFrom('activities').select(['type']).where('team_id', '=', teamId).where('type', '=', 'api_key.updated').execute()
    expect(audit.length).toBeGreaterThanOrEqual(1)
  })

  it('rotates: the new key is shown once, both work during the overlap, and only the new one after it', async () => {
    const old = (await (await create(owner, { name: 'Rotating', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })).json() as { data: Key }).data
    const res = await actingAs(owner).post(`${base}/${old.id}/rotate`, {})
    expect(res.status).toBe(201)
    const fresh = (await res.json() as { data: Key }).data
    expect(fresh.key!.startsWith('mapshq_sk_')).toBe(true)
    expect(fresh).toMatchObject({ name: 'Rotating', scopes: ['geocode'] })
    const until = new Date(fresh.previousKeyValidUntil!).getTime()
    expect(Math.abs(until - (Date.now() + config.mapshq.keys.rotationOverlapSeconds * 1000))).toBeLessThan(60_000)

    clearApiKeyCache()
    expect((await verifyApiKey(keyed(old.key!))).ok).toBe(true)
    expect((await verifyApiKey(keyed(fresh.key!))).ok).toBe(true)

    // The list shows the old key valid until the overlap ends, never either value.
    const listed = await listKeys(owner)
    expect(JSON.stringify(listed)).not.toContain(fresh.key!)
    expect(new Date(listed.find(k => k.id === old.id)!.expiresAt!).getTime()).toBeLessThanOrEqual(until + 1000)

    // After the overlap the old key stops on its own.
    await db.updateTable('api_keys').set({ expires_at: '2020-01-01 00:00:00' } as never).where('uuid', '=', old.id).execute()
    clearApiKeyCache()
    expect((await verifyApiKey(keyed(old.key!))).ok).toBe(false)
    expect((await verifyApiKey(keyed(fresh.key!))).ok).toBe(true)

    const audit = await db.selectFrom('activities').select(['type']).where('team_id', '=', teamId).where('type', '=', 'api_key.rotated').execute()
    expect(audit).toHaveLength(1)
  })

  it('revokes at once; the key stops working and the list shows it revoked', async () => {
    const created = (await (await create(owner, { name: 'Doomed', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })).json() as { data: Key }).data
    expect((await verifyApiKey(keyed(created.key!))).ok).toBe(true)
    const res = await actingAs(owner).post(`${base}/${created.id}/revoke`, {})
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { id: created.id, revoked: true } })
    expect(await verifyApiKey(keyed(created.key!))).toMatchObject({ ok: false, status: 401, reason: 'revoked' })
    expect((await listKeys(owner)).find(k => k.id === created.id)!.revokedAt).not.toBeNull()

    // A revoked key cannot be edited or rotated: the page offers neither.
    expect((await actingAs(owner).patch(`${base}/${created.id}`, { name: 'Back' })).status).toBe(409)
    expect((await actingAs(owner).post(`${base}/${created.id}/rotate`, {})).status).toBe(409)

    const audit = await db.selectFrom('activities').select(['type']).where('team_id', '=', teamId).where('type', '=', 'api_key.revoked').execute()
    expect(audit).toHaveLength(1)
  })

  it('answers the active-key limit with 409 and a message the page shows', async () => {
    const before = config.mapshq.keys.maxPerProject
    try {
      const active = (await listKeys(owner)).filter(k => !k.revokedAt && (!k.expiresAt || new Date(k.expiresAt).getTime() > Date.now())).length
      config.mapshq.keys.maxPerProject = active
      const res = await create(owner, { name: 'One too many', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })
      expect(res.status).toBe(409)
      expect(JSON.stringify(await res.json())).toContain(`at most ${active} active keys`)
    }
    finally {
      config.mapshq.keys.maxPerProject = before
    }
  })

  it('lets a viewer see the keys, by hint, and refuses every change', async () => {
    const seen = await actingAs(viewer).get(base)
    expect(seen.status).toBe(200)
    const keys = (await seen.json() as { data: Key[] }).data
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.every(k => !('key' in k))).toBe(true)

    const target = keys.find(k => !k.revokedAt)!
    expect(roleCan('viewer', 'keys.manage')).toBe(false)
    const refused = await create(viewer, { name: 'Sneaky', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })
    expect(refused.status).toBe(403)
    // A role refusal carries no `code`: the page tells it apart from a second
    // factor or terms to accept (which do) and hides its controls.
    const body = await refused.json() as { code?: string, message?: string, error?: string }
    expect(body.code).toBeUndefined()
    expect(String(body.message ?? body.error ?? '')).not.toBe('')
    expect((await actingAs(viewer).patch(`${base}/${target.id}`, { name: 'Renamed' })).status).toBe(403)
    expect((await actingAs(viewer).post(`${base}/${target.id}/rotate`, {})).status).toBe(403)
    expect((await actingAs(viewer).post(`${base}/${target.id}/revoke`, {})).status).toBe(403)
    expect((await actingAs(viewer).post('/api/projects', { name: 'Mine' })).status).toBe(403)
    expect((await listKeys(owner)).find(k => k.id === target.id)).toMatchObject({ name: target.name, revokedAt: null })
  })

  it('keeps a role without keys.view off the page\'s data altogether', async () => {
    expect(roleCan('billing', 'keys.view')).toBe(false)
    expect((await actingAs(billing).get('/api/projects')).status).toBe(403)
    expect((await actingAs(billing).get(base)).status).toBe(403)
  })

  it('lets every role config grants keys.manage create keys', async () => {
    // config/mapshq.ts teamPermissions decides; the page follows the API.
    expect(roleCan('member', 'keys.manage')).toBe(config.mapshq.teamPermissions['keys.manage'].includes('member'))
    const res = await create(developer, { name: 'Developer key', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })
    expect(res.status).toBe(roleCan('member', 'keys.manage') ? 201 : 403)
  })

  it('lists each key with its requests per day over the last 14 days, oldest first, today last', async () => {
    const created = (await (await create(owner, { name: 'Trending', kind: 'secret', scopes: ['geocode'], allowed_origins: [], allowed_ips: [] })).json() as { data: Key }).data
    const key = await db.selectFrom('api_keys').select(['id']).where('uuid', '=', created.id).executeTakeFirstOrThrow() as { id: number }
    const owning = await db.selectFrom('projects').select(['id']).where('uuid', '=', project).executeTakeFirstOrThrow() as { id: number }
    const row = { id: key.id, project_id: owning.id }
    const today = new Date().toISOString().slice(0, 10)
    const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10)
    const longAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [day, meter, count] of [[today, 'geocode_requests', 7], [today, 'suggest_sessions', 3], [fiveDaysAgo, 'geocode_requests', 4], [longAgo, 'geocode_requests', 99]] as const)
      await db.insertInto('usage_daily').values({ team_id: teamId, project_id: row.project_id, api_key_id: row.id, meter, day, source: 'api', count } as never).execute()

    const listed = (await listKeys(owner)) as Array<Key & { usage_14d: number[] }>
    const trend = listed.find(k => k.id === created.id)!.usage_14d
    expect(trend).toHaveLength(14)
    expect(trend[13]).toBe(10)
    expect(trend[8]).toBe(4)
    expect(trend.reduce((a, b) => a + b, 0)).toBe(14)
    // A key with no traffic has a flat line, not a missing one.
    expect(listed.filter(k => k.id !== created.id).every(k => k.usage_14d.length === 14)).toBe(true)
  })

  it('keeps another team out with 404', async () => {
    const target = (await listKeys(owner)).find(k => !k.revokedAt)!
    expect((await actingAs(outsider).get(base)).status).toBe(404)
    expect((await actingAs(outsider).post(`${base}/${target.id}/revoke`, {})).status).toBe(404)
  })
})
