import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { clearApiKeyCache, listApiKeys, verifyApiKeyValue } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { termsStatus } from '../../app/Legal/terms'
import Project from '../../app/Models/Project'
import { KEY_SCOPES, PUBLISHABLE_SCOPES, projectOwner } from '../../app/Support/apiKeys'
import { assertDevelopment, DEV_ACCOUNT_EMAIL, DEV_KEY_NAMES, ensureDevAccount } from '../../app/Support/devAccount'

const app = config.app as { env?: string }
const savedEnv = app.env

describe('development account (#15)', () => {
  beforeAll(async () => {
    await refreshDatabase()
    app.env = 'local'
  }, 60_000)

  afterAll(() => {
    app.env = savedEnv
  })

  it('is refused anywhere but a developer\'s machine', async () => {
    for (const env of ['production', 'staging', 'test', '', null])
      expect(() => assertDevelopment(env)).toThrow('local checkouts only')
    app.env = 'production'
    try {
      expect(ensureDevAccount()).rejects.toThrow('local checkouts only')
    }
    finally {
      app.env = 'local'
    }
    expect(await db.selectFrom('users').select(['id']).where('email', '=', DEV_ACCOUNT_EMAIL).executeTakeFirst()).toBeUndefined()
  })

  it('creates the account as a sign-up would, with working keys', async () => {
    const account = await ensureDevAccount()
    expect(account.password).toBeString()
    expect(account.revokedKeys).toBe(0)

    // The personal team, its default project and its terms record.
    const team = await db.selectFrom('teams').select(['default_project_id', 'terms_version', 'terms_accepted_at']).where('id', '=', account.teamId).executeTakeFirst() as { default_project_id: number, terms_version: string | null, terms_accepted_at: string | null }
    const project = await Project.where('uuid', account.projectUuid).first()
    expect(Number(project!.team_id)).toBe(account.teamId)
    expect(Number(team.default_project_id)).toBe(Number(project!.id))
    expect(termsStatus(team).required).toBe(false)
    const user = await db.selectFrom('users').select(['email_verified_at']).where('email', '=', DEV_ACCOUNT_EMAIL).executeTakeFirst() as { email_verified_at: string | null }
    expect(user.email_verified_at).toBeTruthy()

    const secret = await verifyApiKeyValue(account.secretKey)
    expect(secret.ok).toBe(true)
    expect(account.secretKey.startsWith('mapshq_sk_')).toBe(true)
    expect(account.publishableKey.startsWith('mapshq_pk_')).toBe(true)
    const keys = await listApiKeys(projectOwner(Number(project!.id)))
    const byName = Object.fromEntries(keys.map(key => [key.name, key]))
    expect(byName[DEV_KEY_NAMES.secret]!.scopes.sort()).toEqual([...KEY_SCOPES].sort())
    expect(byName[DEV_KEY_NAMES.publishable]!.scopes.sort()).toEqual([...PUBLISHABLE_SCOPES].sort())
    expect(byName[DEV_KEY_NAMES.publishable]!.allowedOrigins).toContain(`http://localhost:${config.ports.frontend}`)
  })

  it('keeps the account on a rerun and replaces only the development keys', async () => {
    const first = await db.selectFrom('users').select(['id']).where('email', '=', DEV_ACCOUNT_EMAIL).executeTakeFirst() as { id: number }
    const before = await Project.where('team_id', (await ensureDevAccount()).teamId).first()
    const again = await ensureDevAccount()
    expect(again.password).toBeUndefined()
    expect(again.revokedKeys).toBe(2)
    expect((await db.selectFrom('users').select(['id']).where('email', '=', DEV_ACCOUNT_EMAIL).execute()).map(u => u.id)).toEqual([first.id])
    expect(again.projectUuid).toBe(String(before!.uuid))

    clearApiKeyCache()
    const active = (await listApiKeys(projectOwner(Number(before!.id)))).filter(key => !key.revokedAt)
    expect(active).toHaveLength(2)
    expect((await verifyApiKeyValue(again.secretKey)).ok).toBe(true)
  })
})
