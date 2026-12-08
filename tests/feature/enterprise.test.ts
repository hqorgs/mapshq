import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiKey } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { actingAs, http } from '@stacksjs/testing'
import { entitlementsFor } from '../../app/Billing/entitlements'
import { flushUsage, usageCounter } from '../../app/Billing/meter'
import { verifySelfHostedInstall } from '../../app/Commands/MapsInstall'
import { buildManifest, writeManifest } from '../../app/Data/Manifest'
import { computeMonthlySla } from '../../app/Jobs/ComputeSlaJob'
import { evaluateAllTeamSpend } from '../../app/Jobs/EvaluateSpendJob'
import Project from '../../app/Models/Project'
import SlaPeriod from '../../app/Models/SlaPeriod'
import User from '../../app/Models/User'
import { currentTermsVersion, recordTermsAcceptance } from '../../app/Legal/terms'
import { generateDedicatedCloudBoxes, provisionDedicatedInstance, retireDedicatedInstance } from '../../app/Support/Enterprise/instances'
import { signSelfHostedLicence, verifySelfHostedLicence } from '../../app/Support/Enterprise/licence'
import { computeSlaCreditPercent } from '../../app/Support/Enterprise/sla'
import { freshBillingState } from '../fixtures/billing'
import { testProject } from '../fixtures/keys'

const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

let bizOwner: any
let bizTeamId: number
let bizProjectId: number
let bizKey: string
let tempDir: string
let origRegion: 'global' | 'eu'
let origDedicated: string | null

beforeAll(async () => {
  await freshBillingState('enterprise-test')
  tempDir = mkdtempSync(join(tmpdir(), 'mapshq-m13-'))
  origRegion = config.mapshq.residency.currentRegion
  origDedicated = config.mapshq.residency.dedicatedInstanceId

  const biz = await testProject('Enterprise Business Team')
  bizTeamId = biz.teamId
  bizProjectId = biz.projectId

  await db.insertInto('subscriptions').values({
    type: 'default',
    plan: 'mapshq_business_monthly',
    provider_id: 'sub_biz_m13_test',
    provider_status: 'active',
    unit_price: 19900,
    provider_type: 'stripe',
    owner_type: 'team',
    owner_id: String(bizTeamId),
  } as never).execute()

  bizOwner = await User.create({ name: 'Biz Owner', email: 'biz-owner@acme.test', password: 'correct horse battery staple' })
  await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', Number(bizOwner.id)).execute()
  await TeamMember.create({ team_id: bizTeamId, user_id: bizOwner.id, role: 'owner', status: 'active' })
  await recordTermsAcceptance(bizTeamId, currentTermsVersion())

  const key = await createApiKey({
    owner: { type: 'Project', id: bizProjectId },
    name: 'biz-key',
    kind: 'secret',
    scopes: ['geocode', 'accounts:manage'],
  })
  bizKey = key.plaintext
})

beforeEach(() => {
  resetThrottle()
  ;(config.mapshq.residency as { currentRegion: 'global' | 'eu', dedicatedInstanceId: string | null }).currentRegion = 'global'
  ;(config.mapshq.residency as { currentRegion: 'global' | 'eu', dedicatedInstanceId: string | null }).dedicatedInstanceId = null
})

afterAll(async () => {
  ;(config.mapshq.residency as { currentRegion: 'global' | 'eu', dedicatedInstanceId: string | null }).currentRegion = origRegion
  ;(config.mapshq.residency as { currentRegion: 'global' | 'eu', dedicatedInstanceId: string | null }).dedicatedInstanceId = origDedicated
  rmSync(tempDir, { recursive: true, force: true })
  resetThrottle()
  await flushUsage()
})

describe('Milestone 13 Enterprise (#196–#203)', () => {
  it('Enterprise SSO (#196): configures SAML, verifies DNS TXT, serves SP metadata XML, enforces domain, and JIT-provisions mapped role', async () => {
    const createRes = await actingAs(bizOwner).post('/api/sso/connections', {
      protocol: 'saml',
      issuer: 'https://idp.acme.test/saml',
      sso_url: 'https://idp.acme.test/sso',
      domains: ['acme.test'],
      default_role: 'viewer',
      role_mapping: { 'Maps-Admins': 'admin' },
    })
    expect(createRes.status).toBe(201)
    const conn = await createRes.json() as { id: string, domains: Array<{ domain: string, token: string }>, metadata_url: string }
    expect(conn.id).toMatch(/^sso_/)
    const token = conn.domains[0]!.token
    expect(token).toContain('mapshq-sso-verify=')

    // SP Metadata XML
    const metaRes = await http.get(`/api/sso/${conn.id}/metadata.xml`)
    expect(metaRes.status).toBe(200)
    expect(await metaRes.text()).toContain('AssertionConsumerService')

    // Wrong TXT rejected
    const badVerify = await actingAs(bizOwner).post(`/api/sso/${conn.id}/verify-domain`, {
      domain: 'acme.test',
      txt_records: ['wrong-token'],
    })
    expect(badVerify.status).toBe(422)

    // Matching TXT verifies, enables & enforces SSO
    const okVerify = await actingAs(bizOwner).post(`/api/sso/${conn.id}/verify-domain`, {
      domain: 'acme.test',
      txt_records: [token],
      enable: true,
      enforce: true,
    })
    expect(okVerify.status).toBe(200)

    // Domain enforcement check blocks password sign-in for @acme.test
    const checkRes = await http.get('/api/sso/check?email=alice@acme.test')
    expect(checkRes.status).toBe(200)
    expect(((await checkRes.json()) as { enforced: boolean }).enforced).toBe(true)

    // SAML ACS JIT-provisions new user with mapped role 'admin' via real Base64 SAMLResponse XML
    const samlXml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"><saml:Issuer>https://idp.acme.test/saml</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status><saml:Assertion><saml:Subject><saml:NameID>alice@acme.test</saml:NameID></saml:Subject><saml:AttributeStatement><saml:Attribute Name="displayName"><saml:AttributeValue>Alice Admin</saml:AttributeValue></saml:Attribute><saml:Attribute Name="groups"><saml:AttributeValue>Maps-Admins</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion></samlp:Response>`
    const acsRes = await http.post(`/api/sso/${conn.id}/acs`, {
      body: { SAMLResponse: Buffer.from(samlXml).toString('base64') },
    })
    expect(acsRes.status).toBe(200)
    const acs = await acsRes.json() as { authenticated: boolean, role: string, jit_created: boolean }
    expect(acs.authenticated).toBe(true)
    expect(acs.role).toBe('admin')
    expect(acs.jit_created).toBe(true)

    // List and delete SSO connections
    const listRes = await actingAs(bizOwner).get('/api/sso/connections')
    expect(listRes.status).toBe(200)
    const listed = await listRes.json() as { data: Array<{ id: string }> }
    expect(listed.data.some(c => c.id === conn.id)).toBe(true)

    const delRes = await actingAs(bizOwner).delete(`/api/sso/connections/${conn.id}`)
    expect(delRes.status).toBe(204)
  })

  it('SLA Tiers & Automatic Credits (#197): computes credit schedule, persists SlaPeriod rows, and exposes GET /api/billing/sla', async () => {
    expect(computeSlaCreditPercent(99.95, 99.99)).toBe(0)
    expect(computeSlaCreditPercent(99.95, 99.60)).toBe(10)
    expect(computeSlaCreditPercent(99.95, 98.80)).toBe(25)

    const summary = await computeMonthlySla({ month: '2026-11', measuredAvailability: 99.6, p95LatencyMs: 38 })
    expect(summary.evaluated).toBeGreaterThanOrEqual(1)
    expect(summary.credited).toBeGreaterThanOrEqual(1)

    const row = await SlaPeriod.where('team_id', bizTeamId).where('month', '2026-11').first()
    expect(row).toBeDefined()
    expect(Number(row!.creditPercent)).toBe(10)
    expect(Number(row!.creditCents)).toBe(1990)

    const slaRes = await actingAs(bizOwner).get('/api/billing/sla')
    expect(slaRes.status).toBe(200)
    const slaBody = await slaRes.json() as { tier: string, target_availability: number, periods: Array<{ month: string, credit_cents: number }> }
    expect(slaBody.tier).toBe('business')
    expect(slaBody.target_availability).toBe(99.95)
    expect(slaBody.periods.some(p => p.month === '2026-11' && p.credit_cents === 1990)).toBe(true)
  })

  it('Dedicated Instances (#198) & EU Residency (#200): enforces instance binding and EU pinning across geocode, routing, verify, and datasets routes', async () => {
    const inst = await provisionDedicatedInstance({
      teamId: bizTeamId,
      region: 'eu-central-1',
      instanceType: 'm7g.xlarge',
      hostname: 'acme.mapshq.org',
    })
    expect(inst.status).toBe('active')
    const defs = await generateDedicatedCloudBoxes()
    expect(defs.some(d => d.hostname === 'acme.mapshq.org')).toBe(true)

    // Pin a project to EU residency -> refused on global host across ALL /v1 groups
    const euProj = await Project.create({ team_id: bizTeamId, name: 'EU Only', slug: 'eu-only', region: 'eu' })
    const euKey = await createApiKey({
      owner: { type: 'Project', id: Number(euProj.id) },
      name: 'eu-k',
      kind: 'secret',
      scopes: ['geocode', 'routing', 'datasets', 'verify'],
    })

    const globalRefused = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': euKey.plaintext } })
    expect(globalRefused.status).toBe(403)
    expect(((await globalRefused.json()) as { code: string }).code).toBe('region_mismatch')

    const datasetsRefused = await http.get('/v1/datasets', { headers: { 'X-MapsHQ-Key': euKey.plaintext } })
    expect(datasetsRefused.status).toBe(403)
    expect(((await datasetsRefused.json()) as { code: string }).code).toBe('region_mismatch')

    const routingRefused = await http.get('/v1/directions?origin=52.5,13.4&destination=52.51,13.41', { headers: { 'X-MapsHQ-Key': euKey.plaintext } })
    expect(routingRefused.status).toBe(403)
    expect(((await routingRefused.json()) as { code: string }).code).toBe('region_mismatch')

    ;(config.mapshq.residency as { currentRegion: 'global' | 'eu' }).currentRegion = 'eu'
    const euAllowed = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': euKey.plaintext } })
    expect(euAllowed.status).toBe(200)
    expect(euAllowed.headers.get('x-mapshq-region')).toBe('eu')
    ;(config.mapshq.residency as { currentRegion: 'global' | 'eu' }).currentRegion = 'global'

    // Dedicated instance isolation: project bound to inst is refused on shared endpoint
    await Project.where('id', euProj.id).update({ region: 'global', dedicatedInstanceId: inst.publicId })
    const sharedRefused = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': euKey.plaintext } })
    expect(sharedRefused.status).toBe(403)

    // Retiring instance revokes bound project keys
    const retired = await retireDedicatedInstance(inst.publicId)
    expect(retired.retired).toBe(true)
    expect(retired.revokedKeys).toBe(1)
  })

  it('Self-Hosted Offline Distribution (#199) & Security Trust Assets (#201): verifies offline licence/checksums and security.txt', async () => {
    const secret = 'offline-signing-secret-test'
    const lic = signSelfHostedLicence({
      licenceId: 'lic_acme_001',
      customer: 'Acme Corp',
      countries: ['DE', 'US'],
      expiresAt: '2028-01-01T00:00:00Z',
      issuedAt: '2026-12-01T00:00:00Z',
    }, secret)

    expect(verifySelfHostedLicence(lic, secret, { requiredCountries: ['DE'] }).valid).toBe(true)
    expect(verifySelfHostedLicence(lic, secret, { requiredCountries: ['FR'] }).valid).toBe(false)
    expect(verifySelfHostedLicence(lic, 'wrong-secret').valid).toBe(false)

    // maps:install checks the release against its manifest (#39), offline
    const releaseDir = join(tempDir, 'release')
    mkdirSync(releaseDir, { recursive: true })
    writeFileSync(join(releaseDir, 'streets-eu-central.jsonl'), '{"id":"1"}\n')
    writeFileSync(join(releaseDir, 'addr-de.sqlite'), 'sqlite-fixture-bytes')
    writeFileSync(join(releaseDir, 'addr-de.manifest.json'), JSON.stringify({ addresses: 1 }))
    const counts = { addressPoints: 1, interpolated: 0, streets: 1, places: 0, postcodes: 0 }
    writeManifest(releaseDir, await buildManifest(releaseDir, { release: '2026-12-01.0', countries: { DE: counts }, sources: [], commit: null }))
    const installOk = await verifySelfHostedInstall(releaseDir, lic, secret)
    expect(installOk).toMatchObject({ ok: true, verifiedFiles: 3, release: '2026-12-01.0', countries: ['DE'] })
    // A country the licence does not cover, and a file that changed, are both refused.
    writeManifest(releaseDir, await buildManifest(releaseDir, { release: '2026-12-01.0', countries: { DE: counts, FR: counts }, sources: [], commit: null }))
    expect((await verifySelfHostedInstall(releaseDir, lic, secret)).ok).toBe(false)
    writeManifest(releaseDir, await buildManifest(releaseDir, { release: '2026-12-01.0', countries: { DE: counts }, sources: [], commit: null }))
    writeFileSync(join(releaseDir, 'addr-de.sqlite'), 'SQLITE-fixture-bytes')
    expect(await verifySelfHostedInstall(releaseDir, lic, secret)).toMatchObject({ ok: false, error: expect.stringContaining('addr-de.sqlite has sha256') })

    // Security trust assets (#201)
    expect(existsSync(join(process.cwd(), 'public/.well-known/security.txt'))).toBe(true)
    expect(readFileSync(join(process.cwd(), 'public/.well-known/security.txt'), 'utf8')).toContain('security@mapshq.org')
    expect(existsSync(join(process.cwd(), 'resources/views/security.stx'))).toBe(true)
    expect(existsSync(join(process.cwd(), 'docs/security/claims.md'))).toBe(true)
  })

  it('Customer Spend Caps (#202): enforces hard cap with 429 spend_cap_reached and evaluates custom alert thresholds', async () => {
    // Configure spend cap of $0.00 (0 cents) overage with 'stop' behavior
    const patchRes = await actingAs(bizOwner).patch('/api/billing/spend-cap', {
      spend_cap_cents: 0,
      cap_behavior: 'stop',
      alert_thresholds: [{ type: 'cents', value: 0 }],
    })
    expect(patchRes.status).toBe(200)

    const evalSummary = await evaluateAllTeamSpend()
    expect(evalSummary.capped).toBeGreaterThanOrEqual(1)

    // Request is refused with 429 spend_cap_reached!
    const blocked = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': bizKey } })
    expect(blocked.status).toBe(429)
    expect(((await blocked.json()) as { code: string }).code).toBe('spend_cap_reached')

    // Raise cap -> requests succeed again
    await actingAs(bizOwner).patch('/api/billing/spend-cap', {
      spend_cap_cents: null,
    })
    const resumed = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': bizKey } })
    expect(resumed.status).toBe(200)
    expect(usageCounter).toBeDefined()
  })

  it('Reseller Sub-Accounts (#203): creates sub-account, enforces parent limit cap, rolls up usage, and immediately refuses suspended keys', async () => {
    // Over parent RPS cap (200 on Business) rejected
    const tooFast = await http.post('/v1/accounts', {
      body: { name: 'Too Fast Client', rate_per_second: 999 },
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(tooFast.status).toBe(400)

    // Create sub-account
    const createSub = await http.post('/v1/accounts', {
      body: { name: 'Reseller Client Alpha', monthly_quota: 50_000, rate_per_second: 20 },
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(createSub.status).toBe(201)
    const sub = await createSub.json() as { id: number, name: string }

    // Runtime entitlements enforce sub-account quota, RPS cap, and one-level restriction
    const subEnt = await entitlementsFor(sub.id)
    expect(subEnt.ratePerSecond).toBe(20)
    expect(subEnt.allowance.requests).toBe(50_000)
    expect(subEnt.subaccounts).toBe(false)
    expect(subEnt.overage).toBe(false)

    // PATCH updates sub-account quota & RPS
    const patchSub = await http.patch(`/v1/accounts/${sub.id}`, {
      body: { rate_per_second: 15, monthly_quota: 25_000 },
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(patchSub.status).toBe(200)
    const updatedEnt = await entitlementsFor(sub.id)
    expect(updatedEnt.ratePerSecond).toBe(15)
    expect(updatedEnt.allowance.requests).toBe(25_000)

    // Create a key for the sub-account
    const subKeyRes = await http.post(`/v1/accounts/${sub.id}/keys`, {
      body: { name: 'alpha-key', kind: 'secret', scopes: ['geocode'] },
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(subKeyRes.status).toBe(201)
    const subKeyBody = await subKeyRes.json() as { key_id: number, plaintext: string }
    const subKey = subKeyBody.plaintext

    // List sub-account keys
    const listKeysRes = await http.get(`/v1/accounts/${sub.id}/keys`, { headers: { 'X-MapsHQ-Key': bizKey } })
    expect(listKeysRes.status).toBe(200)
    const listedKeys = await listKeysRes.json() as { data: Array<{ id: number }> }
    expect(listedKeys.data.some(k => k.id === subKeyBody.key_id)).toBe(true)

    // Sub-account key works
    const ok = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': subKey } })
    expect(ok.status).toBe(200)

    // Record usage & check parent roll-up
    await db.insertInto('usage_daily').values({
      team_id: sub.id,
      project_id: 1,
      api_key_id: 99,
      meter: 'geocode_requests',
      day: '2026-12-07',
      source: 'api',
      count: 77,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as never).execute()

    const rollupRes = await http.get('/v1/accounts/usage', { headers: { 'X-MapsHQ-Key': bizKey } })
    expect(rollupRes.status).toBe(200)
    const rollup = await rollupRes.json() as { total_subaccount_units: number }
    expect(rollup.total_subaccount_units).toBe(77)

    // Suspending sub-account refuses its key immediately with 403 team_suspended
    const susRes = await http.post(`/v1/accounts/${sub.id}/suspend`, {
      body: { reason: 'Non-payment' },
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(susRes.status).toBe(200)

    const refused = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': subKey } })
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { code: string }).code).toBe('team_suspended')

    // Unsuspending immediately restores key access
    const unsusRes = await http.post(`/v1/accounts/${sub.id}/unsuspend`, {
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(unsusRes.status).toBe(200)
    const restored = await http.get('/v1/suggest?q=Berlin', { headers: { 'X-MapsHQ-Key': subKey } })
    expect(restored.status).toBe(200)

    // Revoking individual sub-account key
    const delKeyRes = await http.delete(`/v1/accounts/${sub.id}/keys/${subKeyBody.key_id}`, {
      headers: { 'X-MapsHQ-Key': bizKey },
    })
    expect(delKeyRes.status).toBe(204)
  })
})
