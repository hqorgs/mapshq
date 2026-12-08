/**
 * The local development account (#15): a user with its personal team, the
 * team's default project and one key of each kind, so a fresh clone can call
 * `/v1` and sign in to the dashboard without going through the sign-up form.
 *
 * It goes through the same pieces as a real sign-up: the framework's
 * `register()` (which creates the personal team), the default project of
 * `CreateDefaultProject` and the terms record of `RecordSignupTerms`; its
 * address is marked verified, since nothing is ever delivered to it. Rerunning
 * keeps the account and replaces its development keys, since a key is only
 * ever shown once.
 */

import { randomBytes } from 'node:crypto'
import type { ApiKeyRecord } from '@stacksjs/auth'
import { createApiKey, listApiKeys, register, revokeApiKey, setEmailVerified } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { currentTermsVersion, recordTermsAcceptance } from '../Legal/terms'
import { ensureDefaultProject } from '../Listeners/Projects/CreateDefaultProject'
import Project from '../Models/Project'
import { isDevelopment } from './environment'
import { isKeyActive, KEY_SCOPES, PUBLISHABLE_SCOPES, projectOwner } from './apiKeys'

export const DEV_ACCOUNT_EMAIL = 'dev@mapshq.test'
export const DEV_KEY_NAMES = { secret: 'Local development (secret)', publishable: 'Local development (publishable)' } as const

export interface DevAccount {
  email: string
  /** Set only when the account was created by this call; it is not stored anywhere readable. */
  password?: string
  teamId: number
  projectUuid: string
  secretKey: string
  publishableKey: string
  publishableOrigins: string[]
  revokedKeys: number
}

/** The browser origins of a local checkout: the dev server and the app's `.localhost` URL. */
export function localOrigins(): string[] {
  const origins = [`http://localhost:${config.ports.frontend}`, `http://127.0.0.1:${config.ports.frontend}`]
  const host = String(config.app.url ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (host.endsWith('.localhost'))
    origins.push(`https://${host}`)
  return origins
}

/** Refuse unless APP_ENV names a developer's machine; an unset APP_ENV is not one. */
export function assertDevelopment(env: unknown = config.app.env): void {
  if (!isDevelopment(env))
    throw new Error(`The development account is for local checkouts only (APP_ENV is ${String(env ?? 'unset')})`)
}

/** Create the development account if needed, and give its project fresh development keys. */
export async function ensureDevAccount(email: string = DEV_ACCOUNT_EMAIL): Promise<DevAccount> {
  assertDevelopment()
  let password: string | undefined
  let user = await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst() as { id: number } | undefined
  if (!user) {
    password = randomBytes(12).toString('base64url')
    await register({ email, password, name: 'MapsHQ Developer' })
    user = await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst() as { id: number } | undefined
    if (!user)
      throw new Error(`register() did not create ${email}`)
  }
  const teamId = await ensureDefaultProject(Number(user.id))
  if (teamId === null)
    throw new Error(`${email} must own exactly one team to be the development account`)
  if (password) {
    // A `.test` address never receives the verification mail, and keys and
    // billing sit behind `verified`.
    await setEmailVerified(Number(user.id), true)
    await recordTermsAcceptance(teamId, currentTermsVersion())
  }

  const team = await db.selectFrom('teams').select(['default_project_id']).where('id', '=', teamId).executeTakeFirst() as { default_project_id: number | null } | undefined
  const project = team?.default_project_id
    ? await Project.find(Number(team.default_project_id))
    : await Project.where('team_id', teamId).first()
  if (!project)
    throw new Error(`The development team ${teamId} has no project`)
  const owner = projectOwner(Number(project.id))

  const names = new Set<string>(Object.values(DEV_KEY_NAMES))
  const stale = (await listApiKeys(owner)).filter((key: ApiKeyRecord) => names.has(key.name) && isKeyActive(key))
  for (const key of stale)
    await revokeApiKey(key.id)

  const publishableOrigins = localOrigins()
  const secret = await createApiKey({ owner, name: DEV_KEY_NAMES.secret, kind: 'secret', scopes: [...KEY_SCOPES] })
  const publishable = await createApiKey({ owner, name: DEV_KEY_NAMES.publishable, kind: 'publishable', scopes: [...PUBLISHABLE_SCOPES], allowedOrigins: publishableOrigins })
  return {
    email,
    ...(password ? { password } : {}),
    teamId,
    projectUuid: String(project.uuid),
    secretKey: secret.plaintext,
    publishableKey: publishable.plaintext,
    publishableOrigins,
    revokedKeys: stale.length,
  }
}
